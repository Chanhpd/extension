// Background Service Worker for Media Downloader Pro (SoundCloud, TikTok & Facebook) — Manifest V3
// - SoundCloud: passively captures client_id & OAuth token, resolves tracks/playlists/HLS
// - TikTok: caches live video/music metadata from TikTok tabs, resolves URLs for MP4 (No-WM) & MP3
// - Facebook: caches live video/Reel metadata & fbcdn streams, resolves HD/SD MP4 (Progressive & DASH mux) + MP3
// - Manages concurrent download queue, offscreen Blob assembly, and Chrome Downloads API

import {
  DEFAULT_SETTINGS,
  buildFilename,
  detectPlatform,
  extractFacebookVideoId,
  extractTikTokVideoId,
  extractYouTubeVideoId,
  getHighResArtwork,
  sanitizeFilename,
} from './lib/utils.js';
import {
  ensureClientId,
  getStoredAuth,
  resolveSoundCloudUrl,
  resolveTrackById,
  resolveTrackStream,
  saveClientId,
  saveOAuthToken,
} from './lib/soundcloud-api.js';
import {
  buildTikTokStreamPlan,
  cacheTikTokItems,
  resolveTikTokUrl,
} from './lib/tiktok-api.js';
import {
  buildFacebookStreamPlan,
  cacheFacebookItems,
  classifyFbVideoCodec,
  decodeFbEfgParam,
  resolveFacebookUrl,
  stripFbByteRange,
} from './lib/facebook-api.js';
import {
  buildYouTubeStreamPlan,
  cacheYouTubeItems,
  fetchYouTubeSubtitleText,
  inspectYtPlaybackUrl,
  resolveYouTubeUrl,
} from './lib/youtube-api.js';
import {
  checkDiskManifestForReload,
  checkForRemoteUpdate,
} from './lib/updater.js';

const SETTINGS_KEY = 'sc_settings';
const HISTORY_KEY = 'sc_download_history';
const UPDATE_INFO_KEY = 'mdpro_update_info';
const ALARM_CHECK_UPDATE = 'mdpro-check-update';
const ALARM_CHECK_DISK = 'mdpro-check-disk-reload';
const UPDATE_MIN_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_HISTORY = 250;

let cachedUpdateInfo = null;

const jobs = new Map();
const activeJobIds = new Set();
const blobUrlByDownloadId = new Map();
const liveScMediaByTrackId = new Map(); // trackId -> string[] of recent live media URLs played by SoundCloud
const lastPlayedScByTabId = new Map(); // tabId -> { trackId, timestamp }
let lastPlayedScGlobal = null;
const liveTtVideoByTabId = new Map(); // tabId -> string[] of recent MP4 CDN URLs played on TikTok
const liveTtVideoById = new Map(); // videoId -> string[]
const liveFbMediaByTabId = new Map(); // tabId -> { progressiveHd, progressiveSd, dashVideo, dashAudio }
const liveFbMediaById = new Map(); // videoId/assetId -> { progressiveHd, progressiveSd, dashVideo, dashAudio }
const liveYtMediaByTabId = new Map(); // tabId -> { progressiveStreams, dashVideoStreams, dashAudioStreams }
const liveYtMediaById = new Map(); // videoId -> { progressiveStreams, dashVideoStreams, dashAudioStreams }
const activeYtVideoByTabId = new Map(); // tabId -> videoId
let cachedSettings = null;
let creatingOffscreenPromise = null;

// ---------------------------------------------------------------------------
// 1. Passive SoundCloud Auth & Live Media URL Capture via chrome.webRequest
// ---------------------------------------------------------------------------

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    try {
      const url = new URL(details.url);
      const clientId = url.searchParams.get('client_id');
      if (clientId) {
        saveClientId(clientId).catch(() => {});
      }

      // Passively remember the exact working media stream endpoint SoundCloud's web player uses
      const mediaMatch = url.pathname.match(/\/media\/soundcloud:tracks:(\d+)\//);
      if (mediaMatch && details.tabId >= 0) {
        const trackId = mediaMatch[1];
        const prev = liveScMediaByTrackId.get(trackId) || [];
        const updated = [details.url, ...prev.filter((u) => u !== details.url)].slice(0, 4);
        liveScMediaByTrackId.set(trackId, updated);
        if (liveScMediaByTrackId.size > 120) {
          const oldestKey = liveScMediaByTrackId.keys().next().value;
          liveScMediaByTrackId.delete(oldestKey);
        }

        // Remember the most recently played track per tab (works even if content script wasn't reloaded)
        const rec = { trackId, timestamp: Date.now() };
        lastPlayedScByTabId.set(details.tabId, rec);
        lastPlayedScGlobal = rec;
      }
    } catch {
      // ignore invalid URLs
    }
  },
  { urls: ['*://api-v2.soundcloud.com/*', '*://api.soundcloud.com/*'] }
);

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (!details.requestHeaders) return;
    for (const h of details.requestHeaders) {
      if (h.name.toLowerCase() === 'authorization' && h.value && /^OAuth\s+/i.test(h.value)) {
        saveOAuthToken(h.value).catch(() => {});
        break;
      }
    }
  },
  { urls: ['*://api-v2.soundcloud.com/*', '*://api.soundcloud.com/*'] },
  ['requestHeaders']
);

// Passive TikTok MP4 CDN stream capture (works even when <video src="blob:..."> uses MSE)
chrome.webRequest.onResponseStarted.addListener(
  (details) => {
    if (details.tabId < 0 || details.statusCode < 200 || details.statusCode >= 300) return;
    const urlStr = details.url || '';
    const headers = details.responseHeaders || [];
    let contentType = '';
    let contentLength = 0;
    for (const h of headers) {
      const name = h.name.toLowerCase();
      if (name === 'content-type') contentType = (h.value || '').toLowerCase();
      else if (name === 'content-length') contentLength = parseInt(h.value || '0', 10) || 0;
    }

    const isVideoStream =
      contentType.includes('video/mp4') ||
      contentType.includes('application/octet-stream') && (urlStr.includes('/video/tos/') || urlStr.includes('mime_type=video_mp4')) ||
      urlStr.includes('mime_type=video_mp4');

    if (!isVideoStream) return;
    // Ignore tiny probe/init chunks (< 60 KB)
    if (contentLength > 0 && contentLength < 60000) return;

    const prevTab = liveTtVideoByTabId.get(details.tabId) || [];
    liveTtVideoByTabId.set(
      details.tabId,
      [urlStr, ...prevTab.filter((u) => u !== urlStr)].slice(0, 6)
    );

    const idMatch = urlStr.match(/[?&](?:item_id|video_id)=(\d{15,22})/);
    if (idMatch) {
      const vid = idMatch[1];
      const prevId = liveTtVideoById.get(vid) || [];
      liveTtVideoById.set(vid, [urlStr, ...prevId.filter((u) => u !== urlStr)].slice(0, 4));
      if (liveTtVideoById.size > 120) {
        liveTtVideoById.delete(liveTtVideoById.keys().next().value);
      }
    }
  },
  {
    urls: [
      '*://*.tiktok.com/*',
      '*://*.tiktokcdn.com/*',
      '*://*.tiktokcdn-us.com/*',
      '*://*.tiktokcdn-eu.com/*',
      '*://*.tiktokv.com/*',
      '*://*.byteoversea.com/*',
    ],
  },
  ['responseHeaders']
);

function createFbBucket() {
  return { progressiveHd: [], progressiveSd: [], dashVideo: [], dashAudio: [] };
}

function pushUniqueUrl(list, url, max = 6) {
  if (!url) return list;
  return [url, ...list.filter((u) => u !== url)].slice(0, max);
}

function pushUniqueStream(list, entry, max = 8) {
  if (!entry?.url) return list;
  return [entry, ...list.filter((e) => e.url !== entry.url)].slice(0, max);
}

// Passive Facebook fbcdn.net stream capture (progressive + DASH video/audio with byte-range stripped)
chrome.webRequest.onResponseStarted.addListener(
  (details) => {
    if (details.tabId < 0 || details.statusCode < 200 || details.statusCode >= 300) return;
    const urlStr = details.url || '';
    if (!urlStr.includes('.mp4') && !urlStr.includes('efg=')) return;

    const headers = details.responseHeaders || [];
    let contentType = '';
    for (const h of headers) {
      if (h.name.toLowerCase() === 'content-type') {
        contentType = (h.value || '').toLowerCase();
        break;
      }
    }

    const isMedia =
      contentType.includes('video/mp4') ||
      contentType.includes('audio/mp4') ||
      (contentType.includes('application/octet-stream') && urlStr.includes('.mp4'));
    if (!isMedia) return;

    const cleanFullUrl = stripFbByteRange(urlStr);
    if (!cleanFullUrl) return;

    const efg = decodeFbEfgParam(cleanFullUrl);
    const vencodeTag = String(efg?.vencode_tag || '').toLowerCase();
    const assetId = efg?.xpv_asset_id ? String(efg.xpv_asset_id) : '';

    const isAudio =
      contentType.includes('audio/') ||
      vencodeTag.includes('audio') ||
      vencodeTag.includes('aac') ||
      vencodeTag.includes('opus');
    const isDash =
      vencodeTag.includes('dash') ||
      urlStr.includes('bytestart=') ||
      urlStr.includes('byteend=');
    const heightMatch = vencodeTag.match(/(\d{3,4})p/);
    const guessedHeight = heightMatch ? parseInt(heightMatch[1], 10) : 0;
    const detectedCodec = classifyFbVideoCodec('', cleanFullUrl);
    const isAvc = detectedCodec === 'h264' || detectedCodec === 'hevc';

    const recordIntoBucket = (bucket) => {
      if (isAudio) {
        bucket.dashAudio = pushUniqueStream(bucket.dashAudio, {
          url: cleanFullUrl,
          bandwidth: 0,
          isMp4: true,
        });
      } else if (isDash) {
        bucket.dashVideo = pushUniqueStream(bucket.dashVideo, {
          url: cleanFullUrl,
          codec: detectedCodec,
          width: 0,
          height: guessedHeight,
          bandwidth: 0,
          isAvcMp4: isAvc,
        });
        bucket.dashVideo.sort((a, b) => {
          if (a.isAvcMp4 !== b.isAvcMp4) return a.isAvcMp4 ? -1 : 1;
          return (b.height || 0) - (a.height || 0);
        });
      } else if (guessedHeight >= 720 || vencodeTag.includes('_hd')) {
        bucket.progressiveHd = pushUniqueUrl(bucket.progressiveHd, cleanFullUrl);
      } else {
        bucket.progressiveSd = pushUniqueUrl(bucket.progressiveSd, cleanFullUrl);
      }
    };

    const tabBucket = liveFbMediaByTabId.get(details.tabId) || createFbBucket();
    recordIntoBucket(tabBucket);
    liveFbMediaByTabId.set(details.tabId, tabBucket);

    if (assetId && /^\d{6,22}$/.test(assetId)) {
      const idBucket = liveFbMediaById.get(assetId) || createFbBucket();
      recordIntoBucket(idBucket);
      liveFbMediaById.set(assetId, idBucket);
      if (liveFbMediaById.size > 120) {
        liveFbMediaById.delete(liveFbMediaById.keys().next().value);
      }
    }
  },
  {
    urls: ['*://*.fbcdn.net/*'],
  },
  ['responseHeaders']
);

function createYtBucket() {
  return { progressiveStreams: [], dashVideoStreams: [], dashAudioStreams: [] };
}

function pushUniqueYtStream(list, entry, max = 10) {
  if (!entry?.url) return list;
  const filtered = list.filter((e) => !(e.itag && entry.itag && e.itag === entry.itag));
  return [entry, ...filtered].slice(0, max);
}

// Track active YouTube video ID per tab on navigation so captured googlevideo streams map accurately
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    const ytId = extractYouTubeVideoId(changeInfo.url);
    if (ytId) {
      const prev = activeYtVideoByTabId.get(tabId);
      if (prev && prev !== ytId) {
        liveYtMediaByTabId.delete(tabId);
      }
      activeYtVideoByTabId.set(tabId, ytId);
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  activeYtVideoByTabId.delete(tabId);
  liveYtMediaByTabId.delete(tabId);
  liveFbMediaByTabId.delete(tabId);
  liveTtVideoByTabId.delete(tabId);
  lastPlayedScByTabId.delete(tabId);
});

// Passive YouTube googlevideo.com/videoplayback capture (already signed with active browser session!)
chrome.webRequest.onResponseStarted.addListener(
  (details) => {
    if (details.tabId < 0 || details.statusCode < 200 || details.statusCode >= 300) return;
    const info = inspectYtPlaybackUrl(details.url);
    if (!info) return;

    const recordIntoBucket = (bucket) => {
      if (info.kind === 'progressive') {
        bucket.progressiveStreams = pushUniqueYtStream(bucket.progressiveStreams, info, 4);
      } else if (info.kind === 'audio') {
        bucket.dashAudioStreams = pushUniqueYtStream(bucket.dashAudioStreams, info, 8);
      } else if (info.kind === 'video') {
        bucket.dashVideoStreams = pushUniqueYtStream(bucket.dashVideoStreams, info, 10);
      }
    };

    const tabBucket = liveYtMediaByTabId.get(details.tabId) || createYtBucket();
    recordIntoBucket(tabBucket);
    liveYtMediaByTabId.set(details.tabId, tabBucket);

    const activeVid = activeYtVideoByTabId.get(details.tabId);
    if (activeVid) {
      const idBucket = liveYtMediaById.get(activeVid) || createYtBucket();
      recordIntoBucket(idBucket);
      liveYtMediaById.set(activeVid, idBucket);
      if (liveYtMediaById.size > 100) {
        liveYtMediaById.delete(liveYtMediaById.keys().next().value);
      }
    }
  },
  {
    urls: ['*://*.googlevideo.com/videoplayback*'],
  }
);

// ---------------------------------------------------------------------------
// 2. Settings & History Persistence
// ---------------------------------------------------------------------------

async function getSettings() {
  if (cachedSettings) return cachedSettings;
  const data = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = data[SETTINGS_KEY] || {};
  const merged = { ...DEFAULT_SETTINGS, ...stored };

  // Migrate v1/v2 defaults -> v3 (title-only filenames + MP3 default conversion)
  if ((stored.settingsVersion || 1) < 3) {
    if ((stored.settingsVersion || 1) < 2) {
      if (!stored.filenameTemplate || stored.filenameTemplate === '{artist} - {title}') {
        merged.filenameTemplate = '{title}';
      }
    }
    if (!stored.formatPreference || stored.formatPreference === 'auto') {
      merged.formatPreference = 'mp3';
    }
    merged.settingsVersion = 3;
    await chrome.storage.local.set({ [SETTINGS_KEY]: merged });
  }

  cachedSettings = merged;
  return cachedSettings;
}

async function updateSettings(patch) {
  const current = await getSettings();
  cachedSettings = { ...current, ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: cachedSettings });
  broadcastEvent({ type: 'SETTINGS_UPDATED', settings: cachedSettings });
  return cachedSettings;
}

async function getHistory() {
  const data = await chrome.storage.local.get(HISTORY_KEY);
  return Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
}

async function addToHistory(entry) {
  const history = await getHistory();
  const filtered = history.filter((item) => item.id !== entry.id);
  filtered.unshift(entry);
  const trimmed = filtered.slice(0, MAX_HISTORY);
  await chrome.storage.local.set({ [HISTORY_KEY]: trimmed });
  broadcastEvent({ type: 'HISTORY_UPDATED', history: trimmed });
  return trimmed;
}

async function clearHistory() {
  await chrome.storage.local.set({ [HISTORY_KEY]: [] });
  for (const [id, job] of jobs.entries()) {
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      jobs.delete(id);
    }
  }
  broadcastEvent({ type: 'HISTORY_UPDATED', history: [] });
  broadcastQueueState();
}

// ---------------------------------------------------------------------------
// 3. Offscreen Document Lifecycle
// ---------------------------------------------------------------------------

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');

  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) return;
  }

  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return;
  }

  creatingOffscreenPromise = chrome.offscreen
    .createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS'],
      justification:
        'Download SoundCloud & TikTok media streams, embed ID3v2 tags, and create Blob URLs for chrome.downloads.',
    })
    .catch((err) => {
      if (!String(err?.message || '').includes('single offscreen')) {
        throw err;
      }
    })
    .finally(() => {
      creatingOffscreenPromise = null;
    });

  await creatingOffscreenPromise;
}

async function revokeBlobUrl(blobUrl) {
  if (!blobUrl) return;
  try {
    await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'REVOKE_BLOB_URL',
      blobUrl,
    });
  } catch {
    // offscreen may already be closed
  }
}

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta.state) return;
  const state = delta.state.current;
  if (state === 'complete' || state === 'interrupted') {
    const blobUrl = blobUrlByDownloadId.get(delta.id);
    if (blobUrl) {
      blobUrlByDownloadId.delete(delta.id);
      revokeBlobUrl(blobUrl);
    }
  }
});

// ---------------------------------------------------------------------------
// 4. Unified URL Resolver (SoundCloud + TikTok)
// ---------------------------------------------------------------------------

function getLiveTikTokUrls(url, tabId) {
  const urls = [];
  const vid = extractTikTokVideoId(url || '');
  if (vid && liveTtVideoById.has(vid)) {
    urls.push(...liveTtVideoById.get(vid));
  }
  if (typeof tabId === 'number' && tabId >= 0 && liveTtVideoByTabId.has(tabId)) {
    urls.push(...liveTtVideoByTabId.get(tabId));
  }
  return urls;
}

function getLiveFacebookMedia(url, tabId) {
  const merged = createFbBucket();
  const vid = extractFacebookVideoId(url || '');
  const sources = [];
  if (vid && liveFbMediaById.has(vid)) sources.push(liveFbMediaById.get(vid));
  if (typeof tabId === 'number' && tabId >= 0 && liveFbMediaByTabId.has(tabId)) {
    sources.push(liveFbMediaByTabId.get(tabId));
  }
  for (const src of sources) {
    merged.progressiveHd.push(...(src.progressiveHd || []));
    merged.progressiveSd.push(...(src.progressiveSd || []));
    merged.dashVideo.push(...(src.dashVideo || []));
    merged.dashAudio.push(...(src.dashAudio || []));
  }
  return merged;
}

function getLiveYouTubeMedia(url, tabId) {
  const merged = createYtBucket();
  const vid = extractYouTubeVideoId(url || '');
  const sources = [];
  if (vid && liveYtMediaById.has(vid)) sources.push(liveYtMediaById.get(vid));
  if (
    typeof tabId === 'number' &&
    tabId >= 0 &&
    liveYtMediaByTabId.has(tabId) &&
    (!vid || !activeYtVideoByTabId.get(tabId) || activeYtVideoByTabId.get(tabId) === vid)
  ) {
    sources.push(liveYtMediaByTabId.get(tabId));
  }
  for (const src of sources) {
    merged.progressiveStreams.push(...(src.progressiveStreams || []));
    merged.dashVideoStreams.push(...(src.dashVideoStreams || []));
    merged.dashAudioStreams.push(...(src.dashAudioStreams || []));
  }
  return merged;
}

async function resolveAnyUrl(rawUrl, options = {}) {
  const platform = detectPlatform(rawUrl);
  if (platform === 'youtube') {
    const liveMedia = getLiveYouTubeMedia(rawUrl, options.tabId);
    return resolveYouTubeUrl(rawUrl, { ...options, liveMedia });
  }
  if (platform === 'tiktok') {
    const liveMediaUrls = getLiveTikTokUrls(rawUrl, options.tabId);
    return resolveTikTokUrl(rawUrl, { ...options, liveMediaUrls });
  }
  if (platform === 'facebook') {
    const liveMedia = getLiveFacebookMedia(rawUrl, options.tabId);
    return resolveFacebookUrl(rawUrl, { ...options, liveMedia });
  }
  if (platform === 'soundcloud') {
    return resolveSoundCloudUrl(rawUrl);
  }
  throw new Error('Unsupported URL. Please paste a YouTube, SoundCloud, TikTok, or Facebook link.');
}

// ---------------------------------------------------------------------------
// 5. Download Queue Engine
// ---------------------------------------------------------------------------

function createJobId() {
  return `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function serializeQueue() {
  return Array.from(jobs.values()).sort((a, b) => b.createdAt - a.createdAt);
}

function updateBadge() {
  const activeCount = Array.from(jobs.values()).filter(
    (j) => j.status === 'queued' || j.status === 'resolving' || j.status === 'downloading'
  ).length;
  if (activeCount > 0) {
    chrome.action.setBadgeText({ text: String(activeCount) });
    chrome.action.setBadgeBackgroundColor({ color: '#FF5500' });
  } else if (
    cachedUpdateInfo?.hasUpdate &&
    cachedUpdateInfo.dismissedVersion !== cachedUpdateInfo.latestVersion
  ) {
    chrome.action.setBadgeText({ text: 'NEW' });
    chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}

async function getStoredUpdateInfo() {
  if (cachedUpdateInfo) return cachedUpdateInfo;
  const data = await chrome.storage.local.get(UPDATE_INFO_KEY);
  cachedUpdateInfo = data[UPDATE_INFO_KEY] || null;
  return cachedUpdateInfo;
}

async function saveUpdateInfo(info) {
  cachedUpdateInfo = info;
  await chrome.storage.local.set({ [UPDATE_INFO_KEY]: info });
  updateBadge();
  broadcastEvent({ type: 'UPDATE_INFO_CHANGED', updateInfo: info });
  return info;
}

async function runRemoteUpdateCheck(force = false) {
  const prev = await getStoredUpdateInfo();
  const currentVersion = chrome.runtime.getManifest().version;
  if (
    !force &&
    prev?.checkedAt &&
    prev.currentVersion === currentVersion &&
    Date.now() - prev.checkedAt < UPDATE_MIN_INTERVAL_MS
  ) {
    updateBadge();
    return prev;
  }

  const fresh = await checkForRemoteUpdate(currentVersion);
  // If network check failed offline, keep previous state if it matched currentVersion
  if (fresh.source === 'none' && prev && prev.currentVersion === currentVersion) {
    return prev;
  }

  const merged = {
    ...fresh,
    dismissedVersion:
      prev?.dismissedVersion && prev.dismissedVersion === fresh.latestVersion
        ? prev.dismissedVersion
        : '',
  };
  return saveUpdateInfo(merged);
}

async function maybeAutoReloadFromDisk() {
  const loadedVersion = chrome.runtime.getManifest().version;
  const { needsReload } = await checkDiskManifestForReload(loadedVersion);
  if (needsReload && activeJobIds.size === 0) {
    chrome.runtime.reload();
  }
}

function setupUpdateAlarms() {
  if (!chrome.alarms) return;
  chrome.alarms.create(ALARM_CHECK_UPDATE, { periodInMinutes: 720 });
  chrome.alarms.create(ALARM_CHECK_DISK, { periodInMinutes: 5 });
}

function broadcastEvent(payload) {
  chrome.runtime.sendMessage(payload).catch(() => {});
  chrome.tabs.query(
    {
      url: [
        '*://soundcloud.com/*',
        '*://m.soundcloud.com/*',
        '*://www.tiktok.com/*',
        '*://tiktok.com/*',
        '*://m.tiktok.com/*',
        '*://www.facebook.com/*',
        '*://facebook.com/*',
        '*://m.facebook.com/*',
        '*://web.facebook.com/*',
        '*://www.youtube.com/*',
        '*://m.youtube.com/*',
        '*://music.youtube.com/*',
      ],
    },
    (tabs) => {
      if (chrome.runtime.lastError || !tabs) return;
      for (const tab of tabs) {
        if (tab.id) {
          chrome.tabs.sendMessage(tab.id, payload).catch(() => {});
        }
      }
    }
  );
}

function broadcastQueueState() {
  updateBadge();
  broadcastEvent({
    type: 'QUEUE_UPDATED',
    queue: serializeQueue(),
  });
}

async function enqueueTrackJob(track, formatOverride = null, extra = {}) {
  const normalizedFmt = (formatOverride || '').toLowerCase();
  const existing = Array.from(jobs.values()).find(
    (j) =>
      ((track.id && j.track?.id === track.id) ||
        (track.permalinkUrl && j.track?.permalinkUrl === track.permalinkUrl)) &&
      (j.formatOverride || '').toLowerCase() === normalizedFmt &&
      (j.status === 'queued' || j.status === 'resolving' || j.status === 'downloading')
  );
  if (existing) return existing;

  const job = {
    id: createJobId(),
    platform: track.platform || detectPlatform(track.permalinkUrl) || 'soundcloud',
    track,
    url: track.permalinkUrl || '',
    formatOverride,
    fallbackVideoUrl: extra.fallbackVideoUrl || '',
    status: 'queued',
    progress: 0,
    loadedBytes: 0,
    size: 0,
    formatLabel: '',
    filename: '',
    chromeDownloadId: null,
    snipped: false,
    error: '',
    createdAt: Date.now(),
  };

  jobs.set(job.id, job);
  broadcastQueueState();
  processQueue();
  return job;
}

async function enqueueByUrl(rawUrl, formatOverride = null, extra = {}) {
  const platform = detectPlatform(rawUrl);
  if (!platform) {
    throw new Error('Please provide a valid YouTube, SoundCloud, TikTok, or Facebook URL.');
  }

  const placeholderId = createJobId();
  const placeholder = {
    id: placeholderId,
    platform,
    track: {
      id: null,
      platform,
      title: rawUrl.replace(/^https?:\/\/(www\.|m\.|web\.|music\.|vt\.|vm\.|on\.)?(youtube|youtu|soundcloud|tiktok|facebook)\.(com|be)\//i, ''),
      artist: 'Resolving...',
      permalinkUrl: rawUrl,
      artworkUrl: '',
    },
    url: rawUrl,
    formatOverride,
    fallbackVideoUrl: extra.fallbackVideoUrl || '',
    status: 'resolving',
    progress: 0,
    loadedBytes: 0,
    size: 0,
    formatLabel: '',
    filename: '',
    chromeDownloadId: null,
    snipped: false,
    error: '',
    createdAt: Date.now(),
  };

  jobs.set(placeholderId, placeholder);
  broadcastQueueState();

  try {
    const resolved = await resolveAnyUrl(rawUrl, {
      fallbackVideoUrl: extra.fallbackVideoUrl || '',
      domMeta: extra.domMeta || null,
      tabId: extra.tabId,
    });

    if (
      resolved.kind === 'track' ||
      resolved.kind === 'tiktok_video' ||
      resolved.kind === 'facebook_video' ||
      resolved.kind === 'youtube_video'
    ) {
      placeholder.track = resolved.track;
      placeholder.platform = resolved.track.platform || platform;
      placeholder.url = resolved.track.permalinkUrl || rawUrl;
      placeholder.status = 'queued';
      broadcastQueueState();
      processQueue();
      return { kind: resolved.kind, jobs: [placeholder] };
    }

    if (resolved.kind === 'playlist') {
      jobs.delete(placeholderId);
      const created = [];
      for (const track of resolved.tracks) {
        const j = await enqueueTrackJob(track, formatOverride);
        created.push(j);
      }
      broadcastQueueState();
      return { kind: 'playlist', title: resolved.title, jobs: created };
    }

    throw new Error('Nothing downloadable found at that URL.');
  } catch (err) {
    placeholder.status = 'failed';
    placeholder.error = err?.message || 'Failed to resolve URL.';
    broadcastQueueState();
    throw err;
  }
}

async function processQueue() {
  const settings = await getSettings();
  const maxConcurrent = Math.max(1, Math.min(4, Number(settings.concurrentDownloads) || 2));

  if (activeJobIds.size >= maxConcurrent) return;

  const queuedJobs = Array.from(jobs.values())
    .filter((j) => j.status === 'queued')
    .sort((a, b) => a.createdAt - b.createdAt);

  for (const job of queuedJobs) {
    if (activeJobIds.size >= maxConcurrent) break;
    activeJobIds.add(job.id);
    runDownloadJob(job)
      .catch(() => {})
      .finally(() => {
        activeJobIds.delete(job.id);
        processQueue();
      });
  }
}

async function runDownloadJob(job) {
  const settings = await getSettings();
  const platform = job.platform || job.track?.platform || detectPlatform(job.url) || 'soundcloud';

  try {
    job.status = 'resolving';
    job.error = '';
    broadcastQueueState();

    // Ensure full track/video metadata if we only had a URL, or if a cached item lacks playable streams
    const fbNeedsH264Refresh =
      platform === 'facebook' &&
      job.url &&
      !(job.track?.hdUrls?.length > 0) &&
      !(job.track?.sdUrls?.length > 0) &&
      !(job.track?.dashVideoStreams?.some((s) => s.isAvcMp4 === true));

    const ytNeedsStreamRefresh =
      platform === 'youtube' &&
      job.url &&
      (Boolean(job.retried) ||
        !job.track?.innerTubeResolved ||
        !(
          job.track?.dashVideoStreams?.some((v) => v.isAvcMp4) &&
          job.track?.dashAudioStreams?.some((a) => a.isMp4Audio)
        ));

    if ((!job.track?.id && job.url) || fbNeedsH264Refresh || ytNeedsStreamRefresh) {
      try {
        const resolved = await resolveAnyUrl(job.url, {
          fallbackVideoUrl: job.fallbackVideoUrl || '',
          forceFetch: fbNeedsH264Refresh || ytNeedsStreamRefresh,
        });
        if (
          resolved.kind !== 'track' &&
          resolved.kind !== 'tiktok_video' &&
          resolved.kind !== 'facebook_video' &&
          resolved.kind !== 'youtube_video'
        ) {
          throw new Error('Expected a single track or video URL.');
        }
        job.track = {
          ...resolved.track,
          title: job.track?.customFilenameTitle ? job.track.title : resolved.track.title,
          artist: job.track?.customFilenameTitle ? job.track.artist : resolved.track.artist,
          customFilenameTitle: job.track?.customFilenameTitle || false,
        };
      } catch (refreshErr) {
        if (!job.track?.id) throw refreshErr;
      }
    }

    if (job.status === 'cancelled') return;

    let stream;
    let requestedFormat;
    if (platform === 'youtube') {
      requestedFormat = job.formatOverride || settings.youtubeFormatPreference || 'mp4_1080';
      const liveYt = getLiveYouTubeMedia(job.url || job.track?.permalinkUrl, null);
      // Keep fresh InnerTube (api) streams ahead of live/bridge streams to avoid 403 on PoToken-gated web URLs
      const trackWithLive = {
        ...job.track,
        progressiveStreams: [
          ...(job.track?.progressiveStreams || []),
          ...(liveYt.progressiveStreams || []),
        ],
        dashVideoStreams: [
          ...(job.track?.dashVideoStreams || []),
          ...(liveYt.dashVideoStreams || []),
        ],
        dashAudioStreams: [
          ...(job.track?.dashAudioStreams || []),
          ...(liveYt.dashAudioStreams || []),
        ],
      };
      stream = buildYouTubeStreamPlan(trackWithLive, requestedFormat);
    } else if (platform === 'tiktok') {
      requestedFormat = job.formatOverride || settings.tiktokFormatPreference || 'mp4';
      stream = buildTikTokStreamPlan(job.track, requestedFormat);
    } else if (platform === 'facebook') {
      requestedFormat = job.formatOverride || settings.facebookFormatPreference || 'mp4_hd';
      stream = buildFacebookStreamPlan(job.track, requestedFormat);
    } else {
      requestedFormat = job.formatOverride || settings.formatPreference || 'mp3';
      const liveMediaUrls = job.track?.id
        ? liveScMediaByTrackId.get(String(job.track.id)) || []
        : [];
      stream = await resolveTrackStream(job.track, requestedFormat, {
        liveMediaUrls,
        forceRefresh: Boolean(job.retried),
      });
    }

    if (job.status === 'cancelled') return;

    job.status = 'downloading';
    job.stage = 'downloading';
    job.formatLabel = requestedFormat === 'mp3' ? 'MP3' : stream.label;
    job.snipped = Boolean(stream.snipped);
    job.progress = 2;
    broadcastQueueState();

    await ensureOffscreenDocument();

    const response = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'EXECUTE_DOWNLOAD',
      jobId: job.id,
      stream,
      track: job.track,
      settings,
      requestedFormat,
    });

    if (!response || !response.ok) {
      if (response?.aborted || job.status === 'cancelled') {
        job.status = 'cancelled';
        broadcastQueueState();
        return;
      }
      throw new Error(response?.error || 'Offscreen download engine failed.');
    }

    const filename = buildFilename(job.track, response.ext, settings);
    job.filename = filename;
    job.size = response.size || 0;
    job.formatLabel = (response.ext || stream.expectedExt || 'mp3').toUpperCase();

    const downloadId = await new Promise((resolve, reject) => {
      chrome.downloads.download(
        {
          url: response.blobUrl,
          filename,
          conflictAction: 'uniquify',
          saveAs: false,
        },
        (id) => {
          if (chrome.runtime.lastError || !id) {
            reject(new Error(chrome.runtime.lastError?.message || 'Chrome download rejected.'));
          } else {
            resolve(id);
          }
        }
      );
    });

    blobUrlByDownloadId.set(downloadId, response.blobUrl);
    job.chromeDownloadId = downloadId;
    job.progress = 100;
    job.status = 'completed';
    job.completedAt = Date.now();

    const extKey = (response.ext || stream.expectedExt || 'mp3').toLowerCase();
    await addToHistory({
      id: job.id,
      platform,
      trackId: job.track.id ? String(job.track.id) : '',
      title: job.track.title,
      artist: job.track.artist,
      artworkUrl: job.track.artworkUrl,
      permalinkUrl: job.track.permalinkUrl,
      filename: job.filename,
      formatLabel: job.formatLabel,
      formatKey: extKey,
      size: job.size,
      snipped: job.snipped,
      chromeDownloadId: downloadId,
      completedAt: job.completedAt,
    });

    broadcastQueueState();
  } catch (err) {
    if (job.status === 'cancelled') {
      broadcastQueueState();
      return;
    }
    job.status = 'failed';
    job.error = err?.message || String(err);
    broadcastQueueState();
  }
}

async function cancelJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return;
  job.status = 'cancelled';
  job.error = 'Cancelled by user';
  try {
    await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'ABORT_JOB',
      jobId,
    });
  } catch {
    // ignore if offscreen not open
  }
  broadcastQueueState();
}

async function retryJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return;
  job.status = 'queued';
  job.progress = 0;
  job.loadedBytes = 0;
  job.error = '';
  job.retried = true;
  broadcastQueueState();
  processQueue();
}

async function downloadArtwork(track) {
  if (!track?.artworkUrl) throw new Error('This item has no cover artwork.');
  const settings = await getSettings();

  let finalUrl = track.artworkUrl;
  if (track.platform === 'youtube') {
    const maxRes = track.maxResArtworkUrl || (track.id ? `https://i.ytimg.com/vi/${track.id}/maxresdefault.jpg` : '');
    if (maxRes) {
      try {
        const check = await fetch(maxRes, { method: 'HEAD' });
        if (check.ok) finalUrl = maxRes;
      } catch {
        // Keep artworkUrl fallback
      }
    }
  } else if (track.platform !== 'tiktok' && track.platform !== 'facebook') {
    const originalUrl = getHighResArtwork(track.artworkUrl, 'original');
    const fallbackUrl = getHighResArtwork(track.artworkUrl, 't500x500');
    finalUrl = originalUrl;
    try {
      const check = await fetch(originalUrl, { method: 'HEAD' });
      if (!check.ok) finalUrl = fallbackUrl;
    } catch {
      finalUrl = fallbackUrl;
    }
  }

  const extMatch = finalUrl.match(/\.(jpg|jpeg|png|webp)(?:$|\?)/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const baseName = sanitizeFilename(`${track.title || 'Cover'} (Cover)`, 150);
  const folder = sanitizeFilename(settings.downloadFolder || '', 50);
  const sub =
    track.platform === 'youtube'
      ? 'YouTube/Thumbnails'
      : track.platform === 'tiktok'
      ? 'TikTok/Covers'
      : track.platform === 'facebook'
      ? 'Facebook/Covers'
      : 'SoundCloud/Covers';
  const filename = folder ? `${folder}/${sub}/${baseName}.${ext}` : `${sub}/${baseName}.${ext}`;

  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      {
        url: finalUrl,
        filename,
        conflictAction: 'uniquify',
        saveAs: false,
      },
      (id) => {
        if (chrome.runtime.lastError || !id) {
          reject(new Error(chrome.runtime.lastError?.message || 'Artwork download failed.'));
        } else {
          resolve({ downloadId: id, filename });
        }
      }
    );
  });
}

// ---------------------------------------------------------------------------
// 6. Runtime Message Router
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target === 'offscreen') return false;

  if (message.type === 'OFFSCREEN_PROGRESS') {
    const job = jobs.get(message.jobId);
    if (job && job.status === 'downloading') {
      job.progress = message.progress;
      job.loadedBytes = message.loadedBytes || 0;
      if (message.stage) job.stage = message.stage;
      broadcastQueueState();
    }
    return false;
  }

  if (message.type === 'CACHE_TIKTOK_ITEMS') {
    cacheTikTokItems(message.items || []);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'CACHE_FACEBOOK_ITEMS') {
    cacheFacebookItems(message.items || []);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'CACHE_YOUTUBE_ITEMS') {
    const items = Array.isArray(message.items) ? message.items : [];
    cacheYouTubeItems(items);
    if (sender?.tab?.id >= 0 && items[0]?.id) {
      activeYtVideoByTabId.set(sender.tab.id, items[0].id);
    }
    sendResponse({ ok: true });
    return false;
  }

  const handleAsync = async () => {
    switch (message.type) {
      case 'GET_STATE': {
        const [settings, history, auth, updateInfo] = await Promise.all([
          getSettings(),
          getHistory(),
          getStoredAuth(),
          getStoredUpdateInfo(),
        ]);
        return {
          ok: true,
          settings,
          queue: serializeQueue(),
          history,
          updateInfo,
          appVersion: chrome.runtime.getManifest().version,
          authStatus: {
            hasClientId: Boolean(auth.clientId),
            hasOAuth: Boolean(auth.oauthToken),
          },
        };
      }

      case 'CHECK_FOR_UPDATES': {
        const updateInfo = await runRemoteUpdateCheck(true);
        return { ok: true, updateInfo };
      }

      case 'DISMISS_UPDATE': {
        const prev = await getStoredUpdateInfo();
        const versionToDismiss = message.version || prev?.latestVersion || '';
        const updated = await saveUpdateInfo({
          ...(prev || {}),
          dismissedVersion: versionToDismiss,
        });
        return { ok: true, updateInfo: updated };
      }

      case 'RELOAD_EXTENSION': {
        setTimeout(() => chrome.runtime.reload(), 120);
        return { ok: true };
      }

      case 'UPDATE_SETTINGS': {
        const settings = await updateSettings(message.settings || {});
        return { ok: true, settings };
      }

      case 'REFRESH_CLIENT_ID': {
        const clientId = await ensureClientId(true);
        return { ok: true, hasClientId: Boolean(clientId) };
      }

      case 'RESOLVE_URL': {
        const tabId = typeof message.tabId === 'number' ? message.tabId : sender?.tab?.id;
        const resolved = await resolveAnyUrl(message.url, {
          fallbackVideoUrl: message.fallbackVideoUrl || '',
          domMeta: message.domMeta || null,
          tabId,
        });
        return { ok: true, resolved };
      }

      case 'RESOLVE_TRACK_ID': {
        const resolved = await resolveTrackById(message.trackId);
        return { ok: true, resolved };
      }

      case 'GET_LAST_PLAYED_SC': {
        const byTab = typeof message.tabId === 'number' ? lastPlayedScByTabId.get(message.tabId) : null;
        const chosen = byTab || lastPlayedScGlobal;
        return { ok: true, trackId: chosen?.trackId || '' };
      }

      case 'ENQUEUE_DOWNLOAD': {
        const tabId = typeof message.tabId === 'number' ? message.tabId : sender?.tab?.id;
        if (Array.isArray(message.tracks) && message.tracks.length > 0) {
          const created = [];
          for (const t of message.tracks) {
            created.push(await enqueueTrackJob(t, message.formatOverride || null));
          }
          return { ok: true, jobs: created };
        }
        if (message.track && message.track.id) {
          const job = await enqueueTrackJob(message.track, message.formatOverride || null, {
            fallbackVideoUrl: message.fallbackVideoUrl || '',
            domMeta: message.domMeta || null,
            tabId,
          });
          return { ok: true, job };
        }
        if (message.url) {
          const res = await enqueueByUrl(message.url, message.formatOverride || null, {
            fallbackVideoUrl: message.fallbackVideoUrl || '',
            domMeta: message.domMeta || null,
            tabId,
          });
          return { ok: true, ...res };
        }
        throw new Error('No track, video, or URL provided.');
      }

      case 'DOWNLOAD_ARTWORK': {
        const res = await downloadArtwork(message.track);
        return { ok: true, ...res };
      }

      case 'DOWNLOAD_SINGLE_IMAGE': {
        const res = await downloadSingleImage(message.imageUrl, message.track, message.index || 1);
        return { ok: true, ...res };
      }

      case 'DOWNLOAD_YOUTUBE_SUBTITLE': {
        const res = await downloadYouTubeSubtitle(
          message.captionTrack,
          message.track,
          message.format || 'srt'
        );
        return { ok: true, ...res };
      }

      case 'ENQUEUE_BATCH': {
        const res = await enqueueBatchUrls(message.urls || [], message.formatMode || 'default');
        return { ok: true, ...res };
      }

      case 'CANCEL_DOWNLOAD': {
        await cancelJob(message.jobId);
        return { ok: true };
      }

      case 'RETRY_DOWNLOAD': {
        await retryJob(message.jobId);
        return { ok: true };
      }

      case 'CLEAR_HISTORY': {
        await clearHistory();
        return { ok: true };
      }

      case 'SHOW_IN_FOLDER': {
        if (message.chromeDownloadId) {
          chrome.downloads.show(message.chromeDownloadId);
        }
        return { ok: true };
      }

      default:
        return { ok: false, error: `Unknown message type: ${message.type}` };
    }
  };

  handleAsync()
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));

  return true;
});

async function downloadSingleImage(imageUrl, track, index = 1) {
  if (!imageUrl) throw new Error('No image URL provided.');
  const settings = await getSettings();
  const extMatch = imageUrl.match(/\.(jpg|jpeg|png|webp|heic)(?:$|\?)/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const num = String(index).padStart(2, '0');
  const baseName = sanitizeFilename(`${track?.title || 'TikTok Photo'} - ${num}`, 150);
  const folder = sanitizeFilename(settings.downloadFolder || '', 50);
  const sub = 'TikTok/Photos';
  const filename = folder ? `${folder}/${sub}/${baseName}.${ext}` : `${sub}/${baseName}.${ext}`;

  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      {
        url: imageUrl,
        filename,
        conflictAction: 'uniquify',
        saveAs: false,
      },
      (id) => {
        if (chrome.runtime.lastError || !id) {
          reject(new Error(chrome.runtime.lastError?.message || 'Image download failed.'));
        } else {
          resolve({ downloadId: id, filename });
        }
      }
    );
  });
}

async function downloadYouTubeSubtitle(captionTrack, track, format = 'srt') {
  const settings = await getSettings();
  const ext = format === 'txt' ? 'txt' : 'srt';
  const content = await fetchYouTubeSubtitleText(captionTrack, ext);
  const lang = sanitizeFilename(captionTrack?.languageCode || 'sub', 20);
  const baseName = sanitizeFilename(`${track?.title || 'YouTube'} [${lang}]`, 145);
  const folder = sanitizeFilename(settings.downloadFolder || '', 50);
  const sub = 'YouTube/Subtitles';
  const filename = folder ? `${folder}/${sub}/${baseName}.${ext}` : `${sub}/${baseName}.${ext}`;

  const dataUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(content)}`;
  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      {
        url: dataUrl,
        filename,
        conflictAction: 'uniquify',
        saveAs: false,
      },
      (id) => {
        if (chrome.runtime.lastError || !id) {
          reject(new Error(chrome.runtime.lastError?.message || 'Subtitle download failed.'));
        } else {
          resolve({ downloadId: id, filename });
        }
      }
    );
  });
}

function mapFormatForPlatform(platform, formatMode) {
  if (!formatMode || formatMode === 'default') return null;
  if (formatMode === 'mp3') return 'mp3';
  if (formatMode === 'mp4') {
    if (platform === 'youtube') return 'mp4_1080';
    if (platform === 'facebook') return 'mp4_hd';
    if (platform === 'tiktok') return 'mp4';
    return null; // SoundCloud is audio-only
  }
  return formatMode;
}

async function enqueueBatchUrls(urls, formatMode = 'default') {
  const uniqueUrls = Array.from(
    new Set((Array.isArray(urls) ? urls : []).map((u) => String(u || '').trim()).filter(Boolean))
  );
  if (uniqueUrls.length === 0) {
    throw new Error('No valid URLs provided for batch download.');
  }

  let queuedCount = 0;
  let failedCount = 0;
  const errors = [];

  // Process in small batches of 3 so resolution stays responsive and polite to CDNs
  const concurrency = 3;
  let cursor = 0;

  async function worker() {
    while (cursor < uniqueUrls.length) {
      const idx = cursor++;
      const url = uniqueUrls[idx];
      const platform = detectPlatform(url);
      if (!platform) {
        failedCount++;
        errors.push(`Unsupported: ${url}`);
        continue;
      }
      try {
        const fmt = mapFormatForPlatform(platform, formatMode);
        const res = await enqueueByUrl(url, fmt);
        queuedCount += Array.isArray(res?.jobs) ? res.jobs.length : 1;
      } catch (err) {
        failedCount++;
        errors.push(err?.message || `Failed: ${url}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, uniqueUrls.length) }, () => worker()));
  return { queuedCount, failedCount, errors: errors.slice(0, 5) };
}

function sendTabToast(tabId, message, variant = 'info') {
  if (typeof tabId !== 'number' || tabId < 0) return;
  chrome.tabs.sendMessage(tabId, { type: 'SHOW_TOAST', message, variant }).catch(() => {});
}

async function quickDownloadFromTab(tab, formatMode = null, sourceLabel = 'Quick Save') {
  if (!tab || !tab.id || !tab.url) return;
  const platform = detectPlatform(tab.url);
  if (!platform) return;

  const fmt = mapFormatForPlatform(platform, formatMode);
  const fmtBadge = fmt ? fmt.toUpperCase().replace('MP4_HD', 'MP4 HD') : 'Default';

  try {
    let ctx = null;
    try {
      ctx = await chrome.tabs.sendMessage(tab.id, { type: 'GET_PAGE_CONTEXT' });
    } catch {
      ctx = null;
    }

    if (platform === 'youtube') {
      if (ctx?.cachedItem) {
        await enqueueTrackJob(ctx.cachedItem, fmt);
        sendTabToast(tab.id, `${sourceLabel}: Downloading YouTube (${fmtBadge})...`, 'info');
        return;
      }
      const target = ctx?.activeVideoUrl || tab.url;
      if (extractYouTubeVideoId(target)) {
        await enqueueByUrl(target, fmt, { domMeta: ctx?.domMeta || null, tabId: tab.id });
        sendTabToast(tab.id, `${sourceLabel}: Downloading YouTube (${fmtBadge})...`, 'info');
        return;
      }
      sendTabToast(tab.id, 'Open a YouTube video or Short first.', 'error');
      return;
    }

    if (platform === 'tiktok') {
      if (ctx?.cachedItem) {
        await enqueueTrackJob(ctx.cachedItem, fmt, { fallbackVideoUrl: ctx.fallbackVideoUrl || '' });
        sendTabToast(tab.id, `${sourceLabel}: Downloading TikTok (${fmtBadge})...`, 'info');
        return;
      }
      const target = ctx?.activeVideoUrl || tab.url;
      if (/\/(?:video|photo)\/\d+/.test(target) || ctx?.fallbackVideoUrl) {
        await enqueueByUrl(target, fmt, {
          fallbackVideoUrl: ctx?.fallbackVideoUrl || '',
          domMeta: ctx?.domMeta || null,
          tabId: tab.id,
        });
        sendTabToast(tab.id, `${sourceLabel}: Downloading TikTok (${fmtBadge})...`, 'info');
        return;
      }
      sendTabToast(tab.id, 'No active TikTok video detected on screen.', 'error');
      return;
    }

    if (platform === 'facebook') {
      if (ctx?.cachedItem) {
        await enqueueTrackJob(ctx.cachedItem, fmt, { fallbackVideoUrl: ctx.fallbackVideoUrl || '' });
        sendTabToast(tab.id, `${sourceLabel}: Downloading Facebook (${fmtBadge})...`, 'info');
        return;
      }
      const target = ctx?.activeVideoUrl || tab.url;
      if (
        /\/(?:reels?|videos|share\/[rv])\//i.test(target) ||
        /[?&]v=\d{6,22}/.test(target) ||
        /fb\.watch\//i.test(target) ||
        ctx?.fallbackVideoUrl
      ) {
        await enqueueByUrl(target, fmt, {
          fallbackVideoUrl: ctx?.fallbackVideoUrl || '',
          domMeta: ctx?.domMeta || null,
          tabId: tab.id,
        });
        sendTabToast(tab.id, `${sourceLabel}: Downloading Facebook (${fmtBadge})...`, 'info');
        return;
      }
      sendTabToast(tab.id, 'No active Facebook video detected on screen.', 'error');
      return;
    }

    // SoundCloud
    if (ctx?.playingTrackUrl) {
      await enqueueByUrl(ctx.playingTrackUrl, fmt, { tabId: tab.id });
      sendTabToast(tab.id, `${sourceLabel}: Downloading "${ctx.playingTrackTitle || 'Track'}"...`, 'info');
      return;
    }

    const tabPath = new URL(tab.url).pathname.split('/').filter(Boolean);
    const genericRoots = new Set([
      'discover', 'feed', 'stream', 'library', 'you', 'search', 'charts',
      'stations', 'upload', 'messages', 'notifications', 'settings',
    ]);
    if (tabPath.length >= 2 && !genericRoots.has((tabPath[0] || '').toLowerCase())) {
      await enqueueByUrl(tab.url, fmt, { tabId: tab.id });
      sendTabToast(tab.id, `${sourceLabel}: Downloading SoundCloud (${fmtBadge})...`, 'info');
      return;
    }

    const lastPlayed = lastPlayedScByTabId.get(tab.id) || lastPlayedScGlobal;
    if (lastPlayed?.trackId) {
      const resolved = await resolveTrackById(lastPlayed.trackId);
      if (resolved?.track) {
        await enqueueTrackJob(resolved.track, fmt);
        sendTabToast(tab.id, `${sourceLabel}: Downloading "${resolved.track.title}"...`, 'info');
        return;
      }
    }

    sendTabToast(tab.id, 'Play or open a SoundCloud track first.', 'error');
  } catch (err) {
    sendTabToast(tab.id, err?.message || 'Quick download failed.', 'error');
  }
}

// ---------------------------------------------------------------------------
// 7. Context Menus & Keyboard Shortcuts
// ---------------------------------------------------------------------------

function setupContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    const contexts = ['link', 'page', 'video', 'audio'];
    chrome.contextMenus.create({
      id: 'mdpro-root',
      title: 'Media Downloader Pro',
      contexts,
    });
    chrome.contextMenus.create({
      id: 'mdpro-default',
      parentId: 'mdpro-root',
      title: 'Download (Default Format)',
      contexts,
    });
    chrome.contextMenus.create({
      id: 'mdpro-mp4',
      parentId: 'mdpro-root',
      title: 'Download Video (MP4)',
      contexts,
    });
    chrome.contextMenus.create({
      id: 'mdpro-mp3',
      parentId: 'mdpro-root',
      title: 'Download Audio (MP3)',
      contexts,
    });
  });
}

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    const modeMap = {
      'mdpro-default': 'default',
      'mdpro-mp4': 'mp4',
      'mdpro-mp3': 'mp3',
    };
    const formatMode = modeMap[info.menuItemId];
    if (!formatMode) return;

    // 1. If right-clicked directly on a supported link (works from ANY website!)
    if (info.linkUrl && detectPlatform(info.linkUrl)) {
      const platform = detectPlatform(info.linkUrl);
      const fmt = mapFormatForPlatform(platform, formatMode);
      try {
        await enqueueByUrl(info.linkUrl, fmt, { tabId: tab?.id });
        sendTabToast(tab?.id, `Queued ${platform.toUpperCase()} download...`, 'info');
      } catch (err) {
        sendTabToast(tab?.id, err?.message || 'Download failed.', 'error');
      }
      return;
    }

    // 2. Otherwise download the active media on the current SoundCloud/TikTok/Facebook tab
    if (tab && detectPlatform(tab.url)) {
      await quickDownloadFromTab(tab, formatMode === 'default' ? null : formatMode, 'Menu');
    }
  });
}

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener(async (command) => {
    if (command !== 'quick-download' && command !== 'quick-download-mp3') return;
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    if (!tab) return;
    const formatMode = command === 'quick-download-mp3' ? 'mp3' : null;
    await quickDownloadFromTab(tab, formatMode, 'Shortcut');
  });
}

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_CHECK_UPDATE) {
      runRemoteUpdateCheck(false).catch(() => {});
    } else if (alarm.name === ALARM_CHECK_DISK) {
      maybeAutoReloadFromDisk().catch(() => {});
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureClientId(false).catch(() => {});
  setupContextMenus();
  setupUpdateAlarms();
  runRemoteUpdateCheck(false).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenus();
  setupUpdateAlarms();
  runRemoteUpdateCheck(false).catch(() => {});
  maybeAutoReloadFromDisk().catch(() => {});
});

// Keep badge accurate across Service Worker wakeups
getStoredUpdateInfo().then(() => updateBadge()).catch(() => {});
setupUpdateAlarms();
