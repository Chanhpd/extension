// Shared utilities for SoundCloud, TikTok & Facebook Downloader Pro

export const DEFAULT_SETTINGS = {
  settingsVersion: 6,
  formatPreference: 'mp3', // SoundCloud: 'mp3' | 'aac' | 'original'
  tiktokFormatPreference: 'mp4', // TikTok: 'mp4' | 'mp3'
  facebookFormatPreference: 'mp4_hd', // Facebook: 'mp4_hd' | 'mp4_sd' | 'mp3'
  youtubeFormatPreference: 'mp4_1080', // YouTube: 'mp4_1080' | 'mp4_720' | 'mp4_480' | 'mp3' | 'm4a'
  embedMetadata: true,
  embedCoverArt: true,
  stripHashtags: true,
  hideCoverPreviews: false,
  filenameTemplate: '{title}',
  downloadFolder: 'MediaDownloader',
  concurrentDownloads: 2,
  showPageButtons: true,
  // YouTube Enhancer settings
  ytEnhancerEnabled: true,
  ytHideAds: true,
  ytAutoMaxQuality: true,
  ytAutoKeepPlaying: true,
  ytRememberSpeed: false,
  ytPreferredSpeed: 1,
  ytHideShorts: false,
  ytRedirectShorts: false,
};

/**
 * Strip #hashtags (including Unicode/Vietnamese tags) from noisy social captions.
 * Falls back to the original text if the caption consisted solely of hashtags.
 */
export function stripHashtagsFromTitle(text) {
  if (!text || typeof text !== 'string') return '';
  const cleaned = text
    .replace(/(^|\s)#[\p{L}\p{N}_-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—|•·,.:;!?]+|[\s\-–—|•·,:;]+$/g, '')
    .trim();
  return cleaned.length >= 2 ? cleaned : text.replace(/\s+/g, ' ').trim();
}

/**
 * Sanitize a string so it is safe as a filename across macOS, Windows, and Linux.
 */
export function sanitizeFilename(name, maxLength = 150) {
  if (!name || typeof name !== 'string') return 'media-download';
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  const truncated = cleaned.slice(0, maxLength).trim();
  return truncated || 'media-download';
}

/**
 * Format a track/video filename from template + extension + platform subfolder.
 */
export function buildFilename(item, ext, settings = DEFAULT_SETTINGS) {
  const template = settings.filenameTemplate || DEFAULT_SETTINGS.filenameTemplate;
  const artist = sanitizeFilename(item.artist || item.user?.username || 'Unknown', 60);
  const rawTitle = item.title || `Media ${item.id || ''}`;
  const processedTitle =
    settings.stripHashtags !== false && !item.customFilenameTitle
      ? stripHashtagsFromTitle(rawTitle) || rawTitle
      : rawTitle;
  const title = sanitizeFilename(processedTitle, 150);
  const id = String(item.id || '');
  const playlist = item.playlistTitle ? sanitizeFilename(item.playlistTitle, 60) : '';

  let base = template
    .replace(/\{artist\}/gi, artist)
    .replace(/\{title\}/gi, title)
    .replace(/\{id\}/gi, id)
    .replace(/\{playlist\}/gi, playlist);

  base = sanitizeFilename(base, 160);
  const cleanExt = (ext || 'mp3').replace(/^\./, '').toLowerCase();

  const rootFolder = sanitizeFilename(settings.downloadFolder || '', 50);
  const platformFolder =
    item.platform === 'youtube'
      ? 'YouTube'
      : item.platform === 'tiktok'
      ? 'TikTok'
      : item.platform === 'facebook'
      ? 'Facebook'
      : 'SoundCloud';

  const parts = [];
  if (rootFolder) parts.push(rootFolder);
  if (rootFolder.toLowerCase() !== platformFolder.toLowerCase()) {
    parts.push(platformFolder);
  }
  if (playlist) parts.push(playlist);
  parts.push(`${base}.${cleanExt}`);

  return parts.join('/');
}

/**
 * Format duration in milliseconds to mm:ss or hh:mm:ss.
 */
export function formatDuration(ms) {
  if (!ms || Number.isNaN(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

/**
 * Format bytes to human-readable string.
 */
export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

/**
 * Upgrade SoundCloud artwork URL from low-res (large 100x100) to high-res (t500x500).
 */
export function getHighResArtwork(url, size = 't500x500') {
  if (!url) return '';
  return url.replace(/-large(\.[a-zA-Z0-9]+)(\?.*)?$/, `-${size}$1$2`);
}

/**
 * Normalize a SoundCloud URL (strip tracking params & hash, handle mobile m.soundcloud.com).
 */
export function normalizeSoundCloudUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  let trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^(www\.|m\.|on\.)?soundcloud\.com\//i.test(trimmed)) {
      trimmed = `https://${trimmed}`;
    } else {
      return '';
    }
  }
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    if (
      host !== 'soundcloud.com' &&
      host !== 'www.soundcloud.com' &&
      host !== 'm.soundcloud.com' &&
      host !== 'on.soundcloud.com'
    ) {
      return '';
    }
    if (host === 'm.soundcloud.com' || host === 'www.soundcloud.com') {
      u.hostname = 'soundcloud.com';
    }
    const keepParams = ['secret_token', 'si'];
    const nextSearch = new URLSearchParams();
    for (const k of keepParams) {
      if (u.searchParams.has(k)) nextSearch.set(k, u.searchParams.get(k));
    }
    u.search = nextSearch.toString() ? `?${nextSearch.toString()}` : '';
    u.hash = '';
    return u.toString();
  } catch {
    return '';
  }
}

/**
 * Normalize a TikTok URL (supports tiktok.com, www.tiktok.com, m.tiktok.com, vt.tiktok.com, vm.tiktok.com).
 */
export function normalizeTikTokUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  let trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^(www\.|m\.|vt\.|vm\.)?tiktok\.com\//i.test(trimmed)) {
      trimmed = `https://${trimmed}`;
    } else {
      return '';
    }
  }
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    const validHosts = new Set([
      'tiktok.com',
      'www.tiktok.com',
      'm.tiktok.com',
      'vt.tiktok.com',
      'vm.tiktok.com',
    ]);
    if (!validHosts.has(host)) return '';
    if (host === 'tiktok.com') u.hostname = 'www.tiktok.com';
    // Strip tracking query params for standard video URLs; keep shortlink path clean
    if (host === 'www.tiktok.com' || host === 'tiktok.com' || host === 'm.tiktok.com') {
      u.search = '';
    }
    u.hash = '';
    return u.toString();
  } catch {
    return '';
  }
}

/**
 * Extract the numeric TikTok video/photo ID from a TikTok URL.
 */
export function extractTikTokVideoId(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const match = rawUrl.match(/\/(?:video|photo|v)\/(\d{15,22})/);
  if (match) return match[1];
  const itemMatch = rawUrl.match(/[?&]item_id=(\d{15,22})/);
  return itemMatch ? itemMatch[1] : '';
}

/**
 * Normalize a Facebook video / reel / watch / share URL.
 */
export function normalizeFacebookUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  let trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^(www\.|m\.|web\.|mbasic\.)?(facebook\.com|fb\.watch)\//i.test(trimmed)) {
      trimmed = `https://${trimmed}`;
    } else {
      return '';
    }
  }
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    const validHosts = new Set([
      'facebook.com',
      'www.facebook.com',
      'm.facebook.com',
      'web.facebook.com',
      'mbasic.facebook.com',
      'fb.watch',
      'www.fb.watch',
    ]);
    if (!validHosts.has(host)) return '';

    if (host === 'facebook.com' || host === 'web.facebook.com' || host === 'mbasic.facebook.com') {
      u.hostname = 'www.facebook.com';
    } else if (host === 'www.fb.watch') {
      u.hostname = 'fb.watch';
    }

    // Preserve only meaningful video/post query parameters; strip tracking noise
    const keepParams = ['v', 'story_fbid', 'id', 'fbid', 'set', 'multi_permalinks'];
    const nextSearch = new URLSearchParams();
    for (const k of keepParams) {
      if (u.searchParams.has(k)) nextSearch.set(k, u.searchParams.get(k));
    }
    u.search = nextSearch.toString() ? `?${nextSearch.toString()}` : '';
    u.hash = '';
    return u.toString();
  } catch {
    return '';
  }
}

/**
 * Extract the numeric Facebook video/reel ID from a Facebook URL (if present).
 */
export function extractFacebookVideoId(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const patterns = [
    /\/reels?\/(\d{6,22})/i,
    /\/videos\/(?:[^/?#]+\/)?(\d{6,22})/i,
    /[?&]v=(\d{6,22})/i,
    /[?&]video_id=(\d{6,22})/i,
    /\/watch\/(?:live\/)?\?.*v=(\d{6,22})/i,
  ];
  for (const re of patterns) {
    const m = rawUrl.match(re);
    if (m) return m[1];
  }
  return '';
}

/**
 * Normalize a YouTube URL (youtube.com/watch, shorts, live, embed, music.youtube.com, youtu.be).
 */
export function normalizeYouTubeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  let trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(trimmed)) {
      trimmed = `https://${trimmed}`;
    } else {
      return '';
    }
  }
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    const validHosts = new Set([
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be',
      'www.youtu.be',
    ]);
    if (!validHosts.has(host)) return '';

    const videoId = extractYouTubeVideoId(u.toString());
    if (videoId) {
      if (u.pathname.startsWith('/shorts/')) {
        return `https://www.youtube.com/shorts/${videoId}`;
      }
      return `https://www.youtube.com/watch?v=${videoId}`;
    }

    if (host === 'youtube.com') u.hostname = 'www.youtube.com';
    u.hash = '';
    return u.toString();
  } catch {
    return '';
  }
}

/**
 * Extract the 11-character YouTube video ID from any YouTube URL.
 */
export function extractYouTubeVideoId(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const u = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const seg = u.pathname.split('/').filter(Boolean)[0] || '';
      if (/^[A-Za-z0-9_-]{11}$/.test(seg)) return seg;
    }
    const vParam = u.searchParams.get('v');
    if (vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) return vParam;
    const pathMatch = u.pathname.match(/\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
    if (pathMatch) return pathMatch[1];
  } catch {
    const m = rawUrl.match(/(?:[?&]v=|youtu\.be\/|\/(?:shorts|embed|live|v)\/)([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
  }
  return '';
}

export function isYouTubeUrl(url) {
  return Boolean(normalizeYouTubeUrl(url));
}

export function isSoundCloudUrl(url) {
  return Boolean(normalizeSoundCloudUrl(url));
}

export function isTikTokUrl(url) {
  return Boolean(normalizeTikTokUrl(url));
}

export function isFacebookUrl(url) {
  return Boolean(normalizeFacebookUrl(url));
}

/**
 * Detect whether a URL belongs to YouTube, SoundCloud, TikTok, or Facebook.
 * @returns {'youtube' | 'soundcloud' | 'tiktok' | 'facebook' | null}
 */
export function detectPlatform(url) {
  if (isYouTubeUrl(url)) return 'youtube';
  if (isTikTokUrl(url)) return 'tiktok';
  if (isFacebookUrl(url)) return 'facebook';
  if (isSoundCloudUrl(url)) return 'soundcloud';
  return null;
}

export function isSupportedUrl(url) {
  return detectPlatform(url) !== null;
}

/**
 * Extract unique, normalized supported URLs (YouTube, SoundCloud, TikTok, Facebook) from arbitrary multiline text.
 * @returns {Array<{ url: string, platform: 'youtube'|'soundcloud'|'tiktok'|'facebook' }>}
 */
export function extractSupportedUrlsFromText(text) {
  if (!text || typeof text !== 'string') return [];
  const tokens = text
    .split(/[\s\r\n,]+/)
    .map((t) => t.replace(/^[<("']+|[>)"';]+$/g, '').trim())
    .filter(Boolean);

  const seen = new Set();
  const out = [];
  for (const token of tokens) {
    const platform = detectPlatform(token);
    if (!platform) continue;
    const normalized =
      platform === 'youtube'
        ? normalizeYouTubeUrl(token)
        : platform === 'tiktok'
        ? normalizeTikTokUrl(token)
        : platform === 'facebook'
        ? normalizeFacebookUrl(token)
        : normalizeSoundCloudUrl(token);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      out.push({ url: normalized, platform });
    }
  }
  return out;
}

/**
 * Concatenate an array of Uint8Arrays into a single Uint8Array.
 */
export function concatUint8Arrays(chunks) {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Sleep helper for retry backoff.
 */
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
