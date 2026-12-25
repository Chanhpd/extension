// TikTok Video & Audio Resolver
// Multi-layer extraction for No-Watermark MP4 + MP3 Audio:
// 1. Live TikTok page cache (hydration + API observer + React Fiber via tiktok-bridge.js)
// 2. Direct TikTok page fetch (with browser session cookies) -> __UNIVERSAL_DATA_FOR_REHYDRATION__ / SIGI_STATE
// 3. Public TikWM JSON API fallback (handles cold-pasted links, vt/vm shortlinks, and JS-challenged pages)
// 4. Live webRequest-captured MP4 CDN URL / DOM <video src> fallback

import { extractTikTokVideoId, normalizeTikTokUrl } from './utils.js';

const MAX_CACHE_SIZE = 300;
const itemCache = new Map(); // videoId -> normalized TikTok video item

function cleanUrl(u) {
  if (!u || typeof u !== 'string') return '';
  const trimmed = u.trim();
  if (!/^https?:\/\//i.test(trimmed)) return '';
  return trimmed;
}

function dedupeUrls(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const u = cleanUrl(raw);
    if (u && !seen.has(u)) {
      seen.add(u);
      out.push(u);
    }
  }
  return out;
}

/**
 * Normalize a raw TikTok itemStruct into our unified downloadable item shape.
 */
export function normalizeTikTokItem(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const id = String(raw.id || raw.aweme_id || raw.itemId || '');
  if (!id || !/^\d{10,24}$/.test(id)) return null;

  const authorObj = typeof raw.author === 'object' && raw.author ? raw.author : {};
  const uniqueId =
    authorObj.uniqueId ||
    authorObj.unique_id ||
    (typeof raw.author === 'string' ? raw.author : '') ||
    'tiktok';
  const nickname = authorObj.nickname || uniqueId;

  const video = raw.video || {};
  const music = raw.music || {};

  const videoCandidates = [];

  if (Array.isArray(video.bitrateInfo) && video.bitrateInfo.length > 0) {
    const sorted = [...video.bitrateInfo].sort((a, b) => {
      const codecA = String(a.CodecType || a.codec_type || '').toLowerCase();
      const codecB = String(b.CodecType || b.codec_type || '').toLowerCase();
      const isAvcA = codecA.includes('h264') || codecA.includes('avc') ? 1 : 0;
      const isAvcB = codecB.includes('h264') || codecB.includes('avc') ? 1 : 0;
      if (isAvcA !== isAvcB) return isAvcB - isAvcA;
      return (b.Bitrate || b.bitrate || 0) - (a.Bitrate || a.bitrate || 0);
    });
    for (const info of sorted) {
      const urlList =
        info.PlayAddr?.UrlList ||
        info.playAddr?.urlList ||
        info.play_addr?.url_list ||
        [];
      if (Array.isArray(urlList)) {
        for (const u of urlList) videoCandidates.push(u);
      }
      if (info.PlayAddr?.Uri && info.PlayAddr.Uri.startsWith('http')) {
        videoCandidates.push(info.PlayAddr.Uri);
      }
    }
  }

  if (typeof video.playAddr === 'string') videoCandidates.push(video.playAddr);
  if (Array.isArray(video.playAddr?.urlList)) videoCandidates.push(...video.playAddr.urlList);
  if (Array.isArray(video.play_addr?.url_list)) videoCandidates.push(...video.play_addr.url_list);

  if (typeof video.downloadAddr === 'string') videoCandidates.push(video.downloadAddr);
  if (Array.isArray(video.downloadAddr?.urlList)) videoCandidates.push(...video.downloadAddr.urlList);
  if (Array.isArray(video.download_addr?.url_list)) videoCandidates.push(...video.download_addr.url_list);

  const audioCandidates = [];
  if (typeof music.playUrl === 'string') audioCandidates.push(music.playUrl);
  if (Array.isArray(music.playUrl?.urlList)) audioCandidates.push(...music.playUrl.urlList);
  if (Array.isArray(music.play_url?.url_list)) audioCandidates.push(...music.play_url.url_list);

  const videoUrls = dedupeUrls(videoCandidates);
  const audioUrls = dedupeUrls(audioCandidates);

  const rawImages = raw.imagePost?.images || raw.image_post_info?.images || [];
  const images = Array.isArray(rawImages)
    ? rawImages
        .map((img) => img.imageURL?.urlList?.[0] || img.display_image?.url_list?.[0] || '')
        .filter(Boolean)
    : [];

  const artworkUrl =
    cleanUrl(video.originCover) ||
    cleanUrl(video.cover) ||
    cleanUrl(video.dynamicCover) ||
    cleanUrl(video.origin_cover?.url_list?.[0]) ||
    cleanUrl(images[0]) ||
    cleanUrl(music.coverLarge) ||
    cleanUrl(music.coverMedium) ||
    cleanUrl(authorObj.avatarMedium) ||
    '';

  const durationSec = Number(video.duration || music.duration || 0);
  const rawDesc = (raw.desc || '').replace(/\s+/g, ' ').trim();
  const title = rawDesc ? rawDesc.slice(0, 120) : `TikTok ${id}`;

  const createTime = Number(raw.createTime || raw.create_time || 0);
  const year = createTime > 0 ? String(new Date(createTime * 1000).getUTCFullYear()) : '';

  const permalinkUrl = `https://www.tiktok.com/@${uniqueId}/${images.length > 0 && videoUrls.length === 0 ? 'photo' : 'video'}/${id}`;

  return {
    id,
    platform: 'tiktok',
    kind: 'tiktok_video',
    title,
    artist: nickname || uniqueId,
    username: uniqueId,
    album: music.title || 'TikTok',
    musicTitle: music.title || '',
    musicAuthor: music.authorName || music.author || nickname,
    genre: 'TikTok',
    year,
    duration: durationSec > 10000 ? durationSec : durationSec * 1000,
    width: Number(video.width || 0),
    height: Number(video.height || 0),
    permalinkUrl,
    artworkUrl,
    videoUrls,
    audioUrls,
    isSlideshow: images.length > 0 && videoUrls.length === 0,
    images,
    cachedAt: Date.now(),
  };
}

export function cacheTikTokItems(items) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (!item || !item.id) continue;
    const prev = itemCache.get(item.id);
    if (prev) {
      const mergedVideos = dedupeUrls([...(item.videoUrls || []), ...(prev.videoUrls || [])]);
      const mergedImages = dedupeUrls([...(item.images || []), ...(prev.images || [])]);
      itemCache.set(item.id, {
        ...prev,
        ...item,
        videoUrls: mergedVideos,
        audioUrls: dedupeUrls([...(item.audioUrls || []), ...(prev.audioUrls || [])]),
        images: mergedImages,
        isSlideshow: mergedImages.length > 0 && mergedVideos.length === 0,
        artworkUrl: item.artworkUrl || prev.artworkUrl || mergedImages[0] || '',
        cachedAt: Date.now(),
      });
    } else {
      itemCache.set(item.id, { ...item, cachedAt: Date.now() });
    }
  }
  if (itemCache.size > MAX_CACHE_SIZE) {
    const entries = [...itemCache.entries()].sort((a, b) => a[1].cachedAt - b[1].cachedAt);
    for (let i = 0; i < entries.length - MAX_CACHE_SIZE; i++) {
      itemCache.delete(entries[i][0]);
    }
  }
}

export function getCachedTikTokItem(videoId) {
  if (!videoId) return null;
  return itemCache.get(String(videoId)) || null;
}

/**
 * Recursively extract TikTok video objects from any hydration/API JSON payload.
 */
export function extractTikTokItemsFromJson(json) {
  const found = [];
  const seenIds = new Set();
  const visited = new Set();

  function pushIfValid(obj) {
    if (!obj || typeof obj !== 'object') return;
    if ((obj.id || obj.aweme_id || obj.itemId) && (obj.video || obj.music || obj.imagePost)) {
      const norm = normalizeTikTokItem(obj);
      if (norm && !seenIds.has(norm.id)) {
        seenIds.add(norm.id);
        found.push(norm);
      }
    }
  }

  function walk(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const el of node) walk(el, depth + 1);
      return;
    }

    pushIfValid(node);

    for (const key of Object.keys(node)) {
      const val = node[key];
      if (val && typeof val === 'object') {
        walk(val, depth + 1);
      }
    }
  }

  walk(json, 0);
  return found;
}

/**
 * Parse TikTok HTML page for embedded __UNIVERSAL_DATA_FOR_REHYDRATION__ or SIGI_STATE JSON.
 */
export function parseTikTokHtml(html, targetVideoId = '') {
  if (!html || typeof html !== 'string') return null;

  const scriptPatterns = [
    /<script[^>]+id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i,
    /<script[^>]+id=["']SIGI_STATE["'][^>]*>([\s\S]*?)<\/script>/i,
    /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i,
  ];

  for (const regex of scriptPatterns) {
    const match = html.match(regex);
    if (!match || !match[1]) continue;
    try {
      const json = JSON.parse(match[1]);
      const items = extractTikTokItemsFromJson(json);
      if (items.length > 0) {
        cacheTikTokItems(items);
        if (targetVideoId) {
          const exact = items.find((it) => it.id === targetVideoId);
          if (exact) return exact;
        }
        return items[0];
      }
    } catch {
      // Try next script tag
    }
  }
  return null;
}

/**
 * Fallback resolver via TikWM public API (handles cold URLs, shortlinks, and anti-bot HTML shells).
 */
async function resolveViaTikWm(url) {
  const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`;
  const res = await fetch(apiUrl, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return null;
  const json = await res.json();
  if (!json || json.code !== 0 || !json.data) return null;

  const d = json.data;
  const id = String(d.id || extractTikTokVideoId(url) || '');
  if (!id) return null;

  const uniqueId = d.author?.unique_id || 'tiktok';
  const nickname = d.author?.nickname || uniqueId;

  const videoUrls = dedupeUrls([d.hdplay, d.play, d.wmplay]);
  const audioUrls = dedupeUrls([d.music, d.music_info?.play]);
  const images = Array.isArray(d.images) ? d.images.filter(Boolean) : [];

  if (videoUrls.length === 0 && audioUrls.length === 0 && images.length === 0) {
    return null;
  }

  const rawTitle = (d.title || '').replace(/\s+/g, ' ').trim();
  const createTime = Number(d.create_time || 0);

  const item = {
    id,
    platform: 'tiktok',
    kind: 'tiktok_video',
    title: rawTitle ? rawTitle.slice(0, 120) : `TikTok ${id}`,
    artist: nickname || uniqueId,
    username: uniqueId,
    album: d.music_info?.title || 'TikTok',
    musicTitle: d.music_info?.title || '',
    musicAuthor: d.music_info?.author || nickname,
    genre: 'TikTok',
    year: createTime > 0 ? String(new Date(createTime * 1000).getUTCFullYear()) : '',
    duration: Number(d.duration || 0) * 1000,
    width: d.hdplay ? 1080 : 720,
    height: d.hdplay ? 1920 : 1280,
    permalinkUrl: `https://www.tiktok.com/@${uniqueId}/${images.length > 0 && videoUrls.length === 0 ? 'photo' : 'video'}/${id}`,
    artworkUrl:
      cleanUrl(d.origin_cover) ||
      cleanUrl(d.cover) ||
      cleanUrl(d.ai_dynamic_cover) ||
      cleanUrl(images[0]) ||
      '',
    videoUrls,
    audioUrls,
    isSlideshow: images.length > 0 && videoUrls.length === 0,
    images,
    cachedAt: Date.now(),
  };

  cacheTikTokItems([item]);
  return item;
}

async function expandTikTokShortUrl(url) {
  const isShort =
    /^https?:\/\/(vt|vm)\.tiktok\.com\//i.test(url) || /tiktok\.com\/t\//i.test(url);
  if (!isShort) return url;
  try {
    const res = await fetch(url, { redirect: 'follow', credentials: 'include' });
    if (res.url && res.url.includes('tiktok.com')) {
      return normalizeTikTokUrl(res.url) || res.url;
    }
  } catch {
    // Fall back to original URL
  }
  return url;
}

/**
 * Resolve any TikTok video URL into a normalized item with MP4 + MP3 stream candidates.
 */
export async function resolveTikTokUrl(
  rawUrl,
  { fallbackVideoUrl = '', liveMediaUrls = [], domMeta = null, forceFetch = false } = {}
) {
  const normalized = normalizeTikTokUrl(rawUrl);
  if (!normalized) {
    throw new Error('Please provide a valid TikTok URL (tiktok.com / vt.tiktok.com / vm.tiktok.com).');
  }

  const expanded = await expandTikTokShortUrl(normalized);
  const videoId = extractTikTokVideoId(expanded);

  // 1. Live cache captured from TikTok tab (hydration + API + React Fiber)
  if (!forceFetch && videoId) {
    const cached = getCachedTikTokItem(videoId);
    if (
      cached &&
      (cached.videoUrls?.length > 0 || cached.audioUrls?.length > 0 || cached.images?.length > 0)
    ) {
      return { kind: 'tiktok_video', track: cached };
    }
  }

  // 2. Direct TikTok HTML fetch with browser cookies
  try {
    const res = await fetch(expanded, {
      credentials: 'include',
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (res.ok) {
      const html = await res.text();
      const parsed = parseTikTokHtml(html, videoId);
      if (
        parsed &&
        (parsed.videoUrls.length > 0 || parsed.audioUrls.length > 0 || parsed.images?.length > 0)
      ) {
        return { kind: 'tiktok_video', track: parsed };
      }
    }
  } catch {
    // Fall through to TikWM fallback
  }

  // 3. Public TikWM JSON API fallback (works for cold links, shortlinks & @tiktok/video/ID)
  try {
    const tikwmItem = await resolveViaTikWm(expanded);
    if (tikwmItem) {
      return { kind: 'tiktok_video', track: tikwmItem };
    }
  } catch {
    // Fall through to live webRequest / DOM fallback
  }

  // 4. Live webRequest-captured MP4 CDN URL or direct <video src> from DOM
  const combinedLive = dedupeUrls([fallbackVideoUrl, ...(liveMediaUrls || [])]);
  if (combinedLive.length > 0) {
    const item = {
      id: videoId || String(Date.now()),
      platform: 'tiktok',
      kind: 'tiktok_video',
      title: domMeta?.title || `TikTok Video ${videoId || ''}`.trim(),
      artist: domMeta?.artist || domMeta?.username || 'TikTok',
      username: domMeta?.username || 'tiktok',
      album: 'TikTok',
      genre: 'TikTok',
      year: String(new Date().getFullYear()),
      duration: 0,
      permalinkUrl: expanded,
      artworkUrl: cleanUrl(domMeta?.artworkUrl || ''),
      videoUrls: combinedLive,
      audioUrls: [],
      isSlideshow: false,
      images: [],
    };
    return { kind: 'tiktok_video', track: item };
  }

  throw new Error(
    'Could not extract TikTok video. Try refreshing the TikTok tab once or pasting the full video Share link.'
  );
}

/**
 * Prepare stream instructions for downloading a TikTok video as MP4 or MP3.
 */
export function buildTikTokStreamPlan(item, requestedFormat = 'mp4') {
  const fmt = (requestedFormat || 'mp4').toLowerCase();

  if (fmt === 'zip' || fmt === 'slideshow' || fmt === 'photos') {
    if (item.images?.length > 0) {
      return {
        platform: 'tiktok',
        mode: 'tiktok_slideshow_zip',
        imageUrls: item.images,
        expectedExt: 'zip',
        expectedMime: 'application/zip',
        label: `ZIP (${item.images.length} Photos)`,
        snipped: false,
      };
    }
    throw new Error('This TikTok post has no slideshow photos.');
  }

  if (fmt === 'mp3') {
    if (item.audioUrls?.length > 0 || item.videoUrls?.length > 0) {
      return {
        platform: 'tiktok',
        mode: 'tiktok_mp3',
        audioUrls: item.audioUrls || [],
        videoUrls: item.videoUrls || [],
        expectedExt: 'mp3',
        expectedMime: 'audio/mpeg',
        label: 'MP3',
        snipped: false,
      };
    }
    throw new Error('No audio stream found for this TikTok post.');
  }

  if (item.videoUrls?.length > 0) {
    return {
      platform: 'tiktok',
      mode: 'tiktok_mp4',
      videoUrls: item.videoUrls,
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: item.height >= 1080 ? 'MP4 HD' : 'MP4',
      snipped: false,
    };
  }

  // Auto-fallback to photo slideshow ZIP when user clicked default/MP4 on a Photo Post
  if (item.images?.length > 0) {
    return {
      platform: 'tiktok',
      mode: 'tiktok_slideshow_zip',
      imageUrls: item.images,
      expectedExt: 'zip',
      expectedMime: 'application/zip',
      label: `ZIP (${item.images.length} Photos)`,
      snipped: false,
    };
  }

  throw new Error('No downloadable MP4 stream or slideshow found for this TikTok post.');
}
