// Shared utilities for SoundCloud, TikTok & Facebook Downloader Pro

export const DEFAULT_SETTINGS = {
  settingsVersion: 4,
  formatPreference: 'mp3', // SoundCloud: 'mp3' | 'aac' | 'original'
  tiktokFormatPreference: 'mp4', // TikTok: 'mp4' | 'mp3'
  facebookFormatPreference: 'mp4_hd', // Facebook: 'mp4_hd' | 'mp4_sd' | 'mp3'
  embedMetadata: true,
  embedCoverArt: true,
  hideCoverPreviews: false,
  filenameTemplate: '{title}',
  downloadFolder: 'MediaDownloader',
  concurrentDownloads: 2,
  showPageButtons: true,
};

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
  const title = sanitizeFilename(item.title || `Media ${item.id || ''}`, 150);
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
    item.platform === 'tiktok'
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
 * Detect whether a URL belongs to SoundCloud, TikTok, or Facebook.
 * @returns {'soundcloud' | 'tiktok' | 'facebook' | null}
 */
export function detectPlatform(url) {
  if (isTikTokUrl(url)) return 'tiktok';
  if (isFacebookUrl(url)) return 'facebook';
  if (isSoundCloudUrl(url)) return 'soundcloud';
  return null;
}

export function isSupportedUrl(url) {
  return detectPlatform(url) !== null;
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
