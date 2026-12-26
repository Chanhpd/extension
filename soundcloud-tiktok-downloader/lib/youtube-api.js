// YouTube Video, Audio & Subtitle Resolver
// Multi-layer extraction for HD/SD MP4 (Progressive & DASH H.264+AAC mux), MP3, M4A & SRT Subtitles:
// 1. Live YouTube page cache (ytInitialPlayerResponse + movie_player + /youtubei/v1/player via youtube-bridge.js)
// 2. Live webRequest-captured googlevideo.com/videoplayback streams (already signed with active browser session)
// 3. InnerTube player API (ANDROID_VR / IOS / WEB_EMBEDDED) for cold-pasted links & Shorts
// 4. Direct watch HTML fallback for metadata, captions & direct formats

import { extractYouTubeVideoId, normalizeYouTubeUrl } from './utils.js';

const MAX_CACHE_SIZE = 200;
const itemCache = new Map(); // videoId -> normalized YouTube item

// Common YouTube itag metadata table
export const YT_ITAG_MAP = {
  // Progressive (video + audio muxed)
  18: { kind: 'progressive', container: 'mp4', codec: 'h264', height: 360, fps: 30, isQuickTimeCompat: true },
  22: { kind: 'progressive', container: 'mp4', codec: 'h264', height: 720, fps: 30, isQuickTimeCompat: true },
  37: { kind: 'progressive', container: 'mp4', codec: 'h264', height: 1080, fps: 30, isQuickTimeCompat: true },
  // DASH Video — H.264 (AVC1) MP4 (100% QuickTime / Finder / iOS compatible!)
  160: { kind: 'video', container: 'mp4', codec: 'h264', height: 144, fps: 30, isQuickTimeCompat: true },
  133: { kind: 'video', container: 'mp4', codec: 'h264', height: 240, fps: 30, isQuickTimeCompat: true },
  134: { kind: 'video', container: 'mp4', codec: 'h264', height: 360, fps: 30, isQuickTimeCompat: true },
  135: { kind: 'video', container: 'mp4', codec: 'h264', height: 480, fps: 30, isQuickTimeCompat: true },
  136: { kind: 'video', container: 'mp4', codec: 'h264', height: 720, fps: 30, isQuickTimeCompat: true },
  137: { kind: 'video', container: 'mp4', codec: 'h264', height: 1080, fps: 30, isQuickTimeCompat: true },
  298: { kind: 'video', container: 'mp4', codec: 'h264', height: 720, fps: 60, isQuickTimeCompat: true },
  299: { kind: 'video', container: 'mp4', codec: 'h264', height: 1080, fps: 60, isQuickTimeCompat: true },
  // DASH Video — AV1 MP4
  394: { kind: 'video', container: 'mp4', codec: 'av1', height: 144, fps: 30, isQuickTimeCompat: false },
  395: { kind: 'video', container: 'mp4', codec: 'av1', height: 240, fps: 30, isQuickTimeCompat: false },
  396: { kind: 'video', container: 'mp4', codec: 'av1', height: 360, fps: 30, isQuickTimeCompat: false },
  397: { kind: 'video', container: 'mp4', codec: 'av1', height: 480, fps: 30, isQuickTimeCompat: false },
  398: { kind: 'video', container: 'mp4', codec: 'av1', height: 720, fps: 60, isQuickTimeCompat: false },
  399: { kind: 'video', container: 'mp4', codec: 'av1', height: 1080, fps: 60, isQuickTimeCompat: false },
  400: { kind: 'video', container: 'mp4', codec: 'av1', height: 1440, fps: 60, isQuickTimeCompat: false },
  401: { kind: 'video', container: 'mp4', codec: 'av1', height: 2160, fps: 60, isQuickTimeCompat: false },
  // DASH Video — VP9 WebM
  242: { kind: 'video', container: 'webm', codec: 'vp9', height: 240, fps: 30, isQuickTimeCompat: false },
  243: { kind: 'video', container: 'webm', codec: 'vp9', height: 360, fps: 30, isQuickTimeCompat: false },
  244: { kind: 'video', container: 'webm', codec: 'vp9', height: 480, fps: 30, isQuickTimeCompat: false },
  247: { kind: 'video', container: 'webm', codec: 'vp9', height: 720, fps: 30, isQuickTimeCompat: false },
  248: { kind: 'video', container: 'webm', codec: 'vp9', height: 1080, fps: 30, isQuickTimeCompat: false },
  271: { kind: 'video', container: 'webm', codec: 'vp9', height: 1440, fps: 30, isQuickTimeCompat: false },
  302: { kind: 'video', container: 'webm', codec: 'vp9', height: 720, fps: 60, isQuickTimeCompat: false },
  303: { kind: 'video', container: 'webm', codec: 'vp9', height: 1080, fps: 60, isQuickTimeCompat: false },
  308: { kind: 'video', container: 'webm', codec: 'vp9', height: 1440, fps: 60, isQuickTimeCompat: false },
  313: { kind: 'video', container: 'webm', codec: 'vp9', height: 2160, fps: 30, isQuickTimeCompat: false },
  315: { kind: 'video', container: 'webm', codec: 'vp9', height: 2160, fps: 60, isQuickTimeCompat: false },
  // DASH Audio — AAC (M4A) — compatible with MP4 muxer!
  139: { kind: 'audio', container: 'm4a', codec: 'aac', bitrate: 48000, isMp4Audio: true },
  140: { kind: 'audio', container: 'm4a', codec: 'aac', bitrate: 128000, isMp4Audio: true },
  141: { kind: 'audio', container: 'm4a', codec: 'aac', bitrate: 256000, isMp4Audio: true },
  599: { kind: 'audio', container: 'm4a', codec: 'aac', bitrate: 32000, isMp4Audio: true },
  // DASH Audio — Opus (WebM) — Chrome decodes natively for MP3 conversion
  249: { kind: 'audio', container: 'webm', codec: 'opus', bitrate: 50000, isMp4Audio: false },
  250: { kind: 'audio', container: 'webm', codec: 'opus', bitrate: 70000, isMp4Audio: false },
  251: { kind: 'audio', container: 'webm', codec: 'opus', bitrate: 160000, isMp4Audio: false },
  600: { kind: 'audio', container: 'webm', codec: 'opus', bitrate: 35000, isMp4Audio: false },
};

function cleanUrl(u) {
  if (!u || typeof u !== 'string') return '';
  const s = u.trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

/**
 * Strip transient byte-range / playback buffer params from a googlevideo.com/videoplayback URL
 * so it can be downloaded cleanly as a full file or via controlled range chunks.
 */
export function stripYtByteRange(rawUrl) {
  const u = cleanUrl(rawUrl);
  if (!u) return '';
  try {
    const parsed = new URL(u);
    parsed.searchParams.delete('range');
    parsed.searchParams.delete('rn');
    parsed.searchParams.delete('rbuf');
    parsed.searchParams.delete('ump');
    parsed.searchParams.delete('srfvp');
    return parsed.toString();
  } catch {
    return u;
  }
}

/**
 * Classify a googlevideo.com/videoplayback URL captured by chrome.webRequest.
 */
export function inspectYtPlaybackUrl(rawUrl) {
  const fullUrl = stripYtByteRange(rawUrl);
  if (!fullUrl) return null;
  try {
    const parsed = new URL(fullUrl);
    const itag = parseInt(parsed.searchParams.get('itag') || '0', 10) || 0;
    const mime = decodeURIComponent(parsed.searchParams.get('mime') || '').toLowerCase();
    const clen = parseInt(parsed.searchParams.get('clen') || '0', 10) || 0;
    const info = YT_ITAG_MAP[itag] || null;

    if (info) {
      return {
        url: fullUrl,
        itag,
        mime,
        contentLength: clen,
        kind: info.kind,
        container: info.container,
        codec: info.codec,
        height: info.height || 0,
        fps: info.fps || 0,
        bitrate: info.bitrate || 0,
        isAvcMp4: Boolean(info.isQuickTimeCompat),
        isMp4Audio: Boolean(info.isMp4Audio),
        source: 'live',
      };
    }

    if (mime.startsWith('audio/')) {
      const isMp4Audio = mime.includes('mp4');
      return {
        url: fullUrl,
        itag,
        mime,
        contentLength: clen,
        kind: 'audio',
        container: isMp4Audio ? 'm4a' : 'webm',
        codec: isMp4Audio ? 'aac' : 'opus',
        height: 0,
        fps: 0,
        bitrate: 0,
        isAvcMp4: false,
        isMp4Audio,
        source: 'live',
      };
    }

    if (mime.startsWith('video/')) {
      const isMp4 = mime.includes('mp4');
      return {
        url: fullUrl,
        itag,
        mime,
        contentLength: clen,
        kind: 'video',
        container: isMp4 ? 'mp4' : 'webm',
        codec: isMp4 ? 'h264' : 'vp9',
        height: 0,
        fps: 0,
        bitrate: 0,
        isAvcMp4: isMp4,
        isMp4Audio: false,
        source: 'live',
      };
    }
  } catch {
    return null;
  }
  return null;
}

function classifyMimeAndItag(fmt) {
  const itag = Number(fmt.itag || 0);
  const mimeType = String(fmt.mimeType || '').toLowerCase();
  const known = YT_ITAG_MAP[itag] || null;

  const isAudio = mimeType.startsWith('audio/') || known?.kind === 'audio';
  const isVideo = mimeType.startsWith('video/') || known?.kind === 'video' || known?.kind === 'progressive';
  const hasAudioCodec = /mp4a|opus|vorbis/i.test(mimeType);
  const hasVideoCodec = /avc1|av01|vp9|vp09|vp8|hev1|hvc1/i.test(mimeType);
  const isProgressive =
    known?.kind === 'progressive' ||
    (isVideo && (Boolean(fmt.audioQuality) || (hasVideoCodec && hasAudioCodec)));

  let codec = known?.codec || 'unknown';
  if (mimeType.includes('avc1')) codec = 'h264';
  else if (mimeType.includes('hev1') || mimeType.includes('hvc1')) codec = 'hevc';
  else if (mimeType.includes('av01')) codec = 'av1';
  else if (mimeType.includes('vp09') || mimeType.includes('vp9')) codec = 'vp9';
  else if (mimeType.includes('mp4a')) codec = 'aac';
  else if (mimeType.includes('opus')) codec = 'opus';

  const isMp4 = mimeType.includes('mp4') || known?.container === 'mp4' || known?.container === 'm4a';
  const isAvcMp4 = isMp4 && (codec === 'h264' || codec === 'hevc');
  const isMp4Audio = isAudio && isMp4;

  const height = Number(fmt.height || known?.height || 0);
  const width = Number(fmt.width || 0);
  const fps = Number(fmt.fps || known?.fps || 0);
  const bitrate = Number(fmt.bitrate || fmt.averageBitrate || known?.bitrate || 0);
  const contentLength = parseInt(fmt.contentLength || '0', 10) || 0;

  return {
    itag,
    kind: isProgressive ? 'progressive' : isAudio ? 'audio' : 'video',
    container: isAudio ? (isMp4 ? 'm4a' : 'webm') : isMp4 ? 'mp4' : 'webm',
    codec,
    height,
    width,
    fps,
    bitrate,
    contentLength,
    qualityLabel: fmt.qualityLabel || (height ? `${height}p` : ''),
    isAvcMp4,
    isMp4Audio,
  };
}

function sourceRank(source) {
  if (source === 'api') return 0; // InnerTube ANDROID_VR / IOS direct URLs (no PoToken required)
  if (source === 'live') return 1; // Active webRequest playback URLs
  return 2; // Desktop ytInitialPlayerResponse (bridge) — often 403 without PoToken
}

function dedupeAndSortVideos(streams) {
  const map = new Map();
  for (const s of streams || []) {
    if (!s?.url) continue;
    const key = s.itag ? `${s.source || 'api'}:${s.itag}:${s.url.slice(0, 64)}` : s.url;
    if (!map.has(key)) map.set(key, s);
  }
  return Array.from(map.values()).sort((a, b) => {
    // Prefer H.264 MP4 (QuickTime compatible) first, then highest height, then source priority (api > live > bridge), then bitrate
    if (Boolean(a.isAvcMp4) !== Boolean(b.isAvcMp4)) return a.isAvcMp4 ? -1 : 1;
    if ((b.height || 0) !== (a.height || 0)) return (b.height || 0) - (a.height || 0);
    const rankDiff = sourceRank(a.source) - sourceRank(b.source);
    if (rankDiff !== 0) return rankDiff;
    return (b.bitrate || 0) - (a.bitrate || 0);
  });
}

function dedupeAndSortAudios(streams) {
  const map = new Map();
  for (const s of streams || []) {
    if (!s?.url) continue;
    const key = s.itag ? `${s.source || 'api'}:${s.itag}:${s.url.slice(0, 64)}` : s.url;
    if (!map.has(key)) map.set(key, s);
  }
  return Array.from(map.values()).sort((a, b) => {
    if (Boolean(a.isMp4Audio) !== Boolean(b.isMp4Audio)) return a.isMp4Audio ? -1 : 1;
    const rankDiff = sourceRank(a.source) - sourceRank(b.source);
    if (rankDiff !== 0) return rankDiff;
    return (b.bitrate || 0) - (a.bitrate || 0);
  });
}

function computeAvailableQualities(progressiveStreams, dashVideoStreams, dashAudioStreams) {
  const heights = new Set();
  const hasM4aAudio = (dashAudioStreams || []).some((a) => a.isMp4Audio);
  for (const p of progressiveStreams || []) {
    if (p.height) heights.add(p.height);
  }
  if (hasM4aAudio) {
    for (const v of dashVideoStreams || []) {
      if (v.isAvcMp4 && v.height) heights.add(v.height);
    }
  }
  return Array.from(heights).sort((a, b) => b - a);
}

function computeQualityOptions(progressiveStreams, dashVideoStreams, dashAudioStreams) {
  const byHeight = new Map();
  const bestM4a = (dashAudioStreams || []).find((a) => a.isMp4Audio) || null;
  const audioBytes = bestM4a?.contentLength || 0;

  if (bestM4a) {
    for (const v of dashVideoStreams || []) {
      if (!v.isAvcMp4 || !v.height) continue;
      const prev = byHeight.get(v.height);
      const sizeBytes = v.contentLength ? v.contentLength + audioBytes : 0;
      if (!prev || (v.fps || 0) > (prev.fps || 0) || (v.bitrate || 0) > (prev.bitrate || 0)) {
        byHeight.set(v.height, {
          height: v.height,
          fps: v.fps || 30,
          sizeBytes,
          value: `mp4_${v.height}`,
        });
      }
    }
  }

  for (const p of progressiveStreams || []) {
    if (!p.height) continue;
    if (!byHeight.has(p.height)) {
      byHeight.set(p.height, {
        height: p.height,
        fps: p.fps || 30,
        sizeBytes: p.contentLength || 0,
        value: `mp4_${p.height}`,
      });
    }
  }

  return Array.from(byHeight.values()).sort((a, b) => b.height - a.height);
}

/**
 * Normalize a raw YouTube `playerResponse` object into our unified downloadable item shape.
 */
export function parseYouTubePlayerResponse(playerResponse, fallbackVideoId = '') {
  if (!playerResponse || typeof playerResponse !== 'object') return null;

  const details = playerResponse.videoDetails || {};
  const videoId = String(details.videoId || fallbackVideoId || '');
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;

  const micro = playerResponse.microformat?.playerMicroformatRenderer || {};
  const streaming = playerResponse.streamingData || {};

  const progressiveStreams = [];
  const dashVideoStreams = [];
  const dashAudioStreams = [];

  for (const fmt of streaming.formats || []) {
    const url = cleanUrl(fmt.url);
    if (!url) continue;
    const meta = classifyMimeAndItag(fmt);
    progressiveStreams.push({ ...meta, url, source: 'api' });
  }

  for (const fmt of streaming.adaptiveFormats || []) {
    const url = cleanUrl(fmt.url);
    if (!url) continue;
    const meta = classifyMimeAndItag(fmt);
    if (meta.kind === 'audio') {
      dashAudioStreams.push({ ...meta, url, source: 'api' });
    } else if (meta.kind === 'video') {
      dashVideoStreams.push({ ...meta, url, source: 'api' });
    }
  }

  // Extract caption / subtitle tracks
  const rawTracks =
    playerResponse.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  const captions = rawTracks
    .filter((t) => cleanUrl(t.baseUrl))
    .map((t) => ({
      languageCode: t.languageCode || 'en',
      name:
        t.name?.simpleText ||
        t.name?.runs?.map((r) => r.text).join('') ||
        t.languageCode ||
        'Subtitle',
      baseUrl: cleanUrl(t.baseUrl),
      isAuto: t.kind === 'asr',
    }));

  const thumbs = details.thumbnail?.thumbnails || [];
  const bestThumb = thumbs.length ? thumbs[thumbs.length - 1]?.url : '';
  const artworkUrl = cleanUrl(bestThumb) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  const publishDate = micro.publishDate || micro.uploadDate || '';
  const year = /^\d{4}/.test(publishDate) ? publishDate.slice(0, 4) : '';
  const durationSec = Number(details.lengthSeconds || micro.lengthSeconds || 0);

  const sortedProg = dedupeAndSortVideos(progressiveStreams);
  const sortedDashV = dedupeAndSortVideos(dashVideoStreams);
  const sortedDashA = dedupeAndSortAudios(dashAudioStreams);

  return {
    id: videoId,
    platform: 'youtube',
    kind: 'youtube_video',
    title: (details.title || `YouTube ${videoId}`).replace(/\s+/g, ' ').trim(),
    artist: (details.author || micro.ownerChannelName || 'YouTube').trim(),
    channelId: details.channelId || '',
    album: 'YouTube',
    genre: micro.category || 'YouTube',
    year,
    duration: durationSec > 0 ? durationSec * 1000 : 0,
    isLive: Boolean(details.isLiveContent && details.isLive),
    permalinkUrl: `https://www.youtube.com/watch?v=${videoId}`,
    artworkUrl,
    maxResArtworkUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    progressiveStreams: sortedProg,
    dashVideoStreams: sortedDashV,
    dashAudioStreams: sortedDashA,
    captions,
    availableQualities: computeAvailableQualities(sortedProg, sortedDashV, sortedDashA),
    qualityOptions: computeQualityOptions(sortedProg, sortedDashV, sortedDashA),
    cachedAt: Date.now(),
  };
}

export function mergeYouTubeItems(base, incoming) {
  if (!base) return incoming;
  if (!incoming) return base;
  const progressiveStreams = dedupeAndSortVideos([
    ...(incoming.progressiveStreams || []),
    ...(base.progressiveStreams || []),
  ]);
  const dashVideoStreams = dedupeAndSortVideos([
    ...(incoming.dashVideoStreams || []),
    ...(base.dashVideoStreams || []),
  ]);
  const dashAudioStreams = dedupeAndSortAudios([
    ...(incoming.dashAudioStreams || []),
    ...(base.dashAudioStreams || []),
  ]);
  const captions = incoming.captions?.length ? incoming.captions : base.captions || [];

  return {
    ...base,
    ...incoming,
    title:
      incoming.title && !/^YouTube [A-Za-z0-9_-]{11}$/.test(incoming.title)
        ? incoming.title
        : base.title || incoming.title,
    artist:
      incoming.artist && incoming.artist !== 'YouTube'
        ? incoming.artist
        : base.artist || incoming.artist || 'YouTube',
    duration: incoming.duration || base.duration || 0,
    artworkUrl: incoming.artworkUrl || base.artworkUrl || '',
    progressiveStreams,
    dashVideoStreams,
    dashAudioStreams,
    captions,
    availableQualities: computeAvailableQualities(progressiveStreams, dashVideoStreams, dashAudioStreams),
    qualityOptions: computeQualityOptions(progressiveStreams, dashVideoStreams, dashAudioStreams),
    innerTubeResolved: Boolean(base.innerTubeResolved || incoming.innerTubeResolved),
    cachedAt: Date.now(),
  };
}

export function cacheYouTubeItems(items) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (!item?.id) continue;
    const prev = itemCache.get(item.id);
    itemCache.set(item.id, prev ? mergeYouTubeItems(prev, item) : { ...item, cachedAt: Date.now() });
  }
  if (itemCache.size > MAX_CACHE_SIZE) {
    const entries = [...itemCache.entries()].sort((a, b) => a[1].cachedAt - b[1].cachedAt);
    for (let i = 0; i < entries.length - MAX_CACHE_SIZE; i++) {
      itemCache.delete(entries[i][0]);
    }
  }
}

export function getCachedYouTubeItem(videoId) {
  if (!videoId) return null;
  return itemCache.get(String(videoId)) || null;
}

/**
 * Call YouTube's InnerTube `/youtubei/v1/player` endpoint using mobile/VR client contexts
 * that return direct `url` stream entries without requiring JS signature deciphering.
 */
async function fetchViaInnerTube(videoId) {
  const clients = [
    {
      name: 'ANDROID_VR',
      dnrTag: 'vr',
      credentials: 'omit',
      context: {
        client: {
          clientName: 'ANDROID_VR',
          clientVersion: '1.60.19',
          deviceMake: 'Oculus',
          deviceModel: 'Quest 3',
          osName: 'Android',
          osVersion: '12L',
          androidSdkVersion: 32,
          hl: 'en',
          gl: 'US',
        },
      },
      headers: {
        'Content-Type': 'application/json',
        'X-YouTube-Client-Name': '28',
        'X-YouTube-Client-Version': '1.60.19',
      },
    },
    {
      name: 'IOS',
      dnrTag: 'ios',
      credentials: 'omit',
      context: {
        client: {
          clientName: 'IOS',
          clientVersion: '20.10.4',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          osName: 'iPhone',
          osVersion: '18.3.2.22D82',
          hl: 'en',
          gl: 'US',
        },
      },
      headers: {
        'Content-Type': 'application/json',
        'X-YouTube-Client-Name': '5',
        'X-YouTube-Client-Version': '20.10.4',
      },
    },
    {
      name: 'WEB_EMBEDDED_PLAYER',
      dnrTag: 'web',
      credentials: 'include',
      context: {
        client: {
          clientName: 'WEB_EMBEDDED_PLAYER',
          clientVersion: '1.20250101.01.00',
          hl: 'en',
          gl: 'US',
        },
        thirdParty: {
          embedUrl: 'https://www.youtube.com/',
        },
      },
      headers: {
        'Content-Type': 'application/json',
      },
    },
  ];

  let bestMetaOnly = null;

  for (const client of clients) {
    try {
      const res = await fetch(
        `https://www.youtube.com/youtubei/v1/player?prettyPrint=false&mdpro=${client.dnrTag}`,
        {
          method: 'POST',
          credentials: client.credentials,
          headers: client.headers,
          body: JSON.stringify({
            videoId,
            context: client.context,
            contentCheckOk: true,
            racyCheckOk: true,
          }),
        }
      );
      if (!res.ok) continue;
      const json = await res.json();
      const parsed = parseYouTubePlayerResponse(json, videoId);
      if (!parsed) continue;
      const hasStreams =
        parsed.progressiveStreams.length > 0 ||
        parsed.dashVideoStreams.length > 0 ||
        parsed.dashAudioStreams.length > 0;
      if (hasStreams) {
        parsed.innerTubeResolved = true;
        return parsed;
      }
      if (!bestMetaOnly) bestMetaOnly = parsed;
    } catch {
      // Try next InnerTube client
    }
  }

  return bestMetaOnly;
}

/**
 * Extract `ytInitialPlayerResponse` JSON from YouTube watch page HTML (with browser cookies).
 */
async function fetchViaWatchHtml(videoId) {
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
      credentials: 'include',
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const marker = 'var ytInitialPlayerResponse = ';
    const startIdx = html.indexOf(marker);
    if (startIdx < 0) return null;
    const jsonStart = html.indexOf('{', startIdx);
    if (jsonStart < 0) return null;

    // Balanced brace extraction so we never choke on trailing scripts
    let depth = 0;
    let inString = false;
    let escaped = false;
    let endIdx = -1;
    for (let i = jsonStart; i < html.length; i++) {
      const ch = html[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else {
        if (ch === '"') inString = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            endIdx = i + 1;
            break;
          }
        }
      }
    }
    if (endIdx < 0) return null;
    const parsedJson = JSON.parse(html.slice(jsonStart, endIdx));
    return parseYouTubePlayerResponse(parsedJson, videoId);
  } catch {
    return null;
  }
}

function mergeLiveMediaIntoItem(item, liveMedia) {
  if (!liveMedia) return item;
  const mergedProg = dedupeAndSortVideos([
    ...(liveMedia.progressiveStreams || []),
    ...(item.progressiveStreams || []),
  ]);
  const mergedDashV = dedupeAndSortVideos([
    ...(liveMedia.dashVideoStreams || []),
    ...(item.dashVideoStreams || []),
  ]);
  const mergedDashA = dedupeAndSortAudios([
    ...(liveMedia.dashAudioStreams || []),
    ...(item.dashAudioStreams || []),
  ]);
  return {
    ...item,
    progressiveStreams: mergedProg,
    dashVideoStreams: mergedDashV,
    dashAudioStreams: mergedDashA,
    availableQualities: computeAvailableQualities(mergedProg, mergedDashV, mergedDashA),
    qualityOptions: computeQualityOptions(mergedProg, mergedDashV, mergedDashA),
  };
}

/**
 * Resolve any YouTube URL into a normalized item with Progressive, DASH H.264/Audio & Subtitle tracks.
 */
export async function resolveYouTubeUrl(
  rawUrl,
  { liveMedia = null, domMeta = null, forceFetch = false } = {}
) {
  const normalized = normalizeYouTubeUrl(rawUrl);
  const videoId = extractYouTubeVideoId(normalized || rawUrl);
  if (!videoId) {
    throw new Error('Please provide a valid YouTube video or Shorts URL.');
  }

  let item = !forceFetch ? getCachedYouTubeItem(videoId) : null;

  // Desktop ytInitialPlayerResponse only exposes 360p (itag=18) un-ciphered;
  // require full H.264 DASH video + M4A DASH audio (or prior InnerTube lookup) before skipping InnerTube!
  const hasFullDashQualities = (it) =>
    Boolean(
      it &&
        it.innerTubeResolved &&
        it.dashVideoStreams?.some((v) => v.isAvcMp4) &&
        it.dashAudioStreams?.some((a) => a.isMp4Audio)
    );

  // Merge live webRequest streams first if available
  if (item && liveMedia) {
    item = mergeLiveMediaIntoItem(item, liveMedia);
  }

  // Always fetch ANDROID_VR / IOS InnerTube once per video to unlock all HD qualities (1080p/720p/480p/360p/240p/144p + M4A)
  if (forceFetch || !hasFullDashQualities(item)) {
    const innerTubeItem = await fetchViaInnerTube(videoId);
    if (innerTubeItem) {
      item = item ? mergeYouTubeItems(item, innerTubeItem) : innerTubeItem;
    }
  }

  const hasAnyStreams = (it) =>
    Boolean(
      it &&
        ((it.progressiveStreams?.length || 0) > 0 ||
          (it.dashVideoStreams?.length || 0) > 0 ||
          (it.dashAudioStreams?.length || 0) > 0)
    );

  // If still missing metadata/captions/streams, try watch HTML
  if (!item || (!hasAnyStreams(item) && !liveMedia)) {
    const htmlItem = await fetchViaWatchHtml(videoId);
    if (htmlItem) {
      item = item ? mergeYouTubeItems(item, htmlItem) : htmlItem;
    }
  }

  // Final fallback: construct item from DOM metadata + live webRequest streams
  if (!item && (liveMedia || domMeta)) {
    item = {
      id: videoId,
      platform: 'youtube',
      kind: 'youtube_video',
      title: domMeta?.title || `YouTube ${videoId}`,
      artist: domMeta?.artist || 'YouTube',
      album: 'YouTube',
      genre: 'YouTube',
      year: String(new Date().getFullYear()),
      duration: Number(domMeta?.duration || 0),
      isLive: false,
      permalinkUrl: `https://www.youtube.com/watch?v=${videoId}`,
      artworkUrl: domMeta?.artworkUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      maxResArtworkUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      progressiveStreams: [],
      dashVideoStreams: [],
      dashAudioStreams: [],
      captions: [],
      availableQualities: [],
    };
  }

  if (!item) {
    throw new Error('Could not resolve this YouTube video. Try playing it for 1 second and retrying.');
  }

  if (liveMedia) {
    item = mergeLiveMediaIntoItem(item, liveMedia);
  }

  cacheYouTubeItems([item]);
  return { kind: 'youtube_video', track: item };
}

/**
 * Prepare stream instructions for downloading a YouTube video as MP4 (1080p/720p/480p/360p), MP3, or M4A.
 */
export function buildYouTubeStreamPlan(item, requestedFormat = 'mp4_1080') {
  const fmt = (requestedFormat || 'mp4_1080').toLowerCase();
  const prog = item.progressiveStreams || [];
  const dashV = item.dashVideoStreams || [];
  const dashA = item.dashAudioStreams || [];

  const m4aAudios = dashA.filter((a) => a.isMp4Audio);
  const allAudioUrls = dashA.map((a) => a.url);
  const progUrls = prog.map((p) => p.url);

  if (fmt === 'mp3') {
    if (allAudioUrls.length > 0 || progUrls.length > 0) {
      return {
        platform: 'youtube',
        mode: 'youtube_mp3',
        audioUrls: allAudioUrls,
        videoUrls: progUrls,
        expectedExt: 'mp3',
        expectedMime: 'audio/mpeg',
        label: 'MP3',
        snipped: false,
      };
    }
    throw new Error('No audio stream found for this YouTube video. Play the video briefly and retry.');
  }

  if (fmt === 'm4a' || fmt === 'aac') {
    const m4aUrls = m4aAudios.map((a) => a.url);
    if (m4aUrls.length > 0) {
      return {
        platform: 'youtube',
        mode: 'youtube_m4a',
        audioUrls: m4aUrls,
        expectedExt: 'm4a',
        expectedMime: 'audio/mp4',
        label: 'M4A',
        snipped: false,
      };
    }
    if (allAudioUrls.length > 0 || progUrls.length > 0) {
      return {
        platform: 'youtube',
        mode: 'youtube_mp3',
        audioUrls: allAudioUrls,
        videoUrls: progUrls,
        expectedExt: 'mp3',
        expectedMime: 'audio/mpeg',
        label: 'MP3',
        snipped: false,
      };
    }
    throw new Error('No M4A audio stream available for this YouTube video.');
  }

  // Video MP4 modes: mp4_1080, mp4_720, mp4_480, mp4_360, mp4_best, mp4
  const heightMatch = fmt.match(/(\d{3,4})/);
  const maxHeight = heightMatch ? parseInt(heightMatch[1], 10) : 1080;

  // Prefer QuickTime-compatible H.264 DASH MP4 + M4A AAC audio
  const avcVideos = dashV.filter((v) => v.isAvcMp4);
  const matchingAvc = avcVideos.filter((v) => !v.height || v.height <= maxHeight);
  const orderedAvc = matchingAvc.length > 0 ? matchingAvc : avcVideos;

  // If user specifically asked for <= 360p and progressive 360p exists, direct download is instant
  const matchingProg = prog.filter((p) => !p.height || p.height <= maxHeight);
  if (maxHeight <= 360 && matchingProg.length > 0) {
    return {
      platform: 'youtube',
      mode: 'youtube_mp4',
      videoUrls: matchingProg.map((p) => p.url),
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: `MP4 ${matchingProg[0].height || 360}p`,
      snipped: false,
    };
  }

  if (orderedAvc.length > 0 && m4aAudios.length > 0) {
    const pickedHeight = orderedAvc[0].height || maxHeight;
    return {
      platform: 'youtube',
      mode: 'youtube_dash_mp4',
      dashVideoUrls: orderedAvc.map((v) => v.url),
      dashAudioUrls: m4aAudios.map((a) => a.url),
      fallbackVideoUrls: progUrls,
      requireQuickTimeCodec: progUrls.length > 0,
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: pickedHeight >= 720 ? `MP4 ${pickedHeight}p HD` : `MP4 ${pickedHeight}p`,
      snipped: false,
    };
  }

  if (progUrls.length > 0) {
    const pickedHeight = prog[0].height || 360;
    return {
      platform: 'youtube',
      mode: 'youtube_mp4',
      videoUrls: progUrls,
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: `MP4 ${pickedHeight}p`,
      snipped: false,
    };
  }

  throw new Error(
    'No downloadable MP4 stream found yet. Play the YouTube video for 2 seconds and click Retry.'
  );
}

// ---------------------------------------------------------------------------
// YouTube Subtitle / Transcript (.srt / .txt) Converter
// ---------------------------------------------------------------------------

function formatSrtTime(ms) {
  const safe = Math.max(0, Math.round(ms));
  const hrs = Math.floor(safe / 3600000);
  const mins = Math.floor((safe % 3600000) / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  const pad2 = (n) => String(n).padStart(2, '0');
  const pad3 = (n) => String(n).padStart(3, '0');
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)},${pad3(millis)}`;
}

export function convertJson3ToSubtitles(json3, format = 'srt') {
  const events = Array.isArray(json3?.events) ? json3.events : [];
  const cues = [];

  for (const ev of events) {
    if (!Array.isArray(ev.segs) || ev.segs.length === 0) continue;
    const text = ev.segs
      .map((s) => s.utf8 || '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    const startMs = Number(ev.tStartMs || 0);
    const durMs = Math.max(500, Number(ev.dDurationMs || 2500));
    cues.push({ startMs, endMs: startMs + durMs, text });
  }

  if (format === 'txt') {
    return cues.map((c) => c.text).join('\n');
  }

  return cues
    .map((c, idx) => `${idx + 1}\n${formatSrtTime(c.startMs)} --> ${formatSrtTime(c.endMs)}\n${c.text}\n`)
    .join('\n');
}

export async function fetchYouTubeSubtitleText(captionTrack, format = 'srt') {
  if (!captionTrack?.baseUrl) {
    throw new Error('No subtitle track URL available.');
  }
  const url = new URL(captionTrack.baseUrl);
  url.searchParams.set('fmt', 'json3');

  const res = await fetch(url.toString(), { credentials: 'include' });
  if (!res.ok) {
    throw new Error(`Could not fetch subtitles (HTTP ${res.status}).`);
  }
  const text = await res.text();
  try {
    const json3 = JSON.parse(text);
    const out = convertJson3ToSubtitles(json3, format);
    if (out.trim()) return out;
  } catch {
    // Fall back to XML parsing below if YouTube returned XML
  }

  // Basic XML <text start="..." dur="..."> fallback
  const regex = /<text[^>]*start="([^"]+)"(?:[^>]*dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/gi;
  const cues = [];
  let m;
  while ((m = regex.exec(text)) !== null) {
    const startMs = parseFloat(m[1]) * 1000;
    const durMs = (parseFloat(m[2]) || 2.5) * 1000;
    const decoded = m[3]
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (decoded) cues.push({ startMs, endMs: startMs + durMs, text: decoded });
  }

  if (cues.length === 0) {
    throw new Error('Subtitle track was empty.');
  }

  if (format === 'txt') {
    return cues.map((c) => c.text).join('\n');
  }
  return cues
    .map((c, idx) => `${idx + 1}\n${formatSrtTime(c.startMs)} --> ${formatSrtTime(c.endMs)}\n${c.text}\n`)
    .join('\n');
}
