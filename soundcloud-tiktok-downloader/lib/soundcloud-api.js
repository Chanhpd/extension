// SoundCloud API v2 Client
// Handles client_id auto-discovery, URL resolution, playlist hydration, and stream URL selection.

import { getHighResArtwork, normalizeSoundCloudUrl } from './utils.js';

const API_BASE = 'https://api-v2.soundcloud.com';
const CLIENT_ID_STORAGE_KEY = 'sc_client_id';
const OAUTH_STORAGE_KEY = 'sc_oauth_token';

/**
 * Retrieve cached client_id / oauth token from chrome.storage.local.
 */
export async function getStoredAuth() {
  const data = await chrome.storage.local.get([CLIENT_ID_STORAGE_KEY, OAUTH_STORAGE_KEY]);
  return {
    clientId: data[CLIENT_ID_STORAGE_KEY] || '',
    oauthToken: data[OAUTH_STORAGE_KEY] || '',
  };
}

export async function saveClientId(clientId) {
  if (!clientId || !/^[a-zA-Z0-9]{20,64}$/.test(clientId)) return;
  await chrome.storage.local.set({ [CLIENT_ID_STORAGE_KEY]: clientId });
}

export async function saveOAuthToken(token) {
  if (!token) return;
  await chrome.storage.local.set({ [OAUTH_STORAGE_KEY]: token });
}

/**
 * Automatically scrape a fresh client_id from SoundCloud's live web app JS bundles.
 */
export async function scrapeClientId() {
  const homeRes = await fetch('https://soundcloud.com', { credentials: 'omit' });
  if (!homeRes.ok) throw new Error(`Cannot reach soundcloud.com (${homeRes.status})`);
  const html = await homeRes.text();

  // Find asset script URLs hosted on a-v2.sndcdn.com
  const scriptMatches = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)];
  // Usually the client_id is in one of the last few JS bundles
  const scriptUrls = scriptMatches.map((m) => m[1]).reverse();

  for (const scriptUrl of scriptUrls.slice(0, 12)) {
    try {
      const jsRes = await fetch(scriptUrl, { credentials: 'omit' });
      if (!jsRes.ok) continue;
      const jsText = await jsRes.text();
      const match =
        jsText.match(/client_id\s*:\s*["']([a-zA-Z0-9]{32})["']/) ||
        jsText.match(/client_id=([a-zA-Z0-9]{32})/);
      if (match && match[1]) {
        await saveClientId(match[1]);
        return match[1];
      }
    } catch {
      // Try next bundle
    }
  }
  throw new Error('Unable to discover SoundCloud client_id. Open soundcloud.com and refresh once.');
}

/**
 * Get a valid client_id (uses stored value or scrapes a fresh one).
 */
export async function ensureClientId(forceRefresh = false) {
  if (!forceRefresh) {
    const { clientId } = await getStoredAuth();
    if (clientId) return clientId;
  }
  return scrapeClientId();
}

/**
 * Execute a SoundCloud API v2 JSON GET request with automatic 401/403 client_id refresh.
 */
async function apiGet(pathOrUrl, params = {}, allowRetry = true, skipOAuth = false) {
  const clientId = await ensureClientId(false);
  const { oauthToken } = await getStoredAuth();

  const url = pathOrUrl.startsWith('http')
    ? new URL(pathOrUrl)
    : new URL(`${API_BASE}${pathOrUrl}`);

  if (!url.searchParams.has('client_id') || !allowRetry) {
    url.searchParams.set('client_id', clientId);
  }
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const headers = { Accept: 'application/json' };
  if (oauthToken && !skipOAuth) {
    headers.Authorization = oauthToken.startsWith('OAuth ') ? oauthToken : `OAuth ${oauthToken}`;
  }

  const res = await fetch(url.toString(), { headers });
  if ((res.status === 401 || res.status === 403) && allowRetry) {
    // If OAuth token may be stale, retry once without OAuth after refreshing client_id
    await ensureClientId(true);
    return apiGet(pathOrUrl, params, false, Boolean(oauthToken));
  }
  if (!res.ok) {
    const err = new Error(`SoundCloud API error (${res.status}): ${res.statusText || 'Request failed'}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/**
 * Expand short links like https://on.soundcloud.com/xxxxx to their full soundcloud.com URL.
 */
async function expandShortUrl(url) {
  if (!/^https?:\/\/on\.soundcloud\.com\//i.test(url)) return url;
  try {
    const res = await fetch(url, { redirect: 'follow' });
    if (res.url && res.url.includes('soundcloud.com')) {
      return normalizeSoundCloudUrl(res.url) || res.url;
    }
  } catch {
    // Fall through to original URL
  }
  return url;
}

/**
 * Normalize a raw SoundCloud API track object into a clean internal structure.
 */
export function normalizeTrack(raw, playlistTitle = '') {
  const artwork =
    getHighResArtwork(raw.artwork_url, 't500x500') ||
    getHighResArtwork(raw.user?.avatar_url, 't500x500') ||
    '';

  const transcodings = (raw.media?.transcodings || []).map((t) => ({
    url: t.url,
    protocol: t.format?.protocol || '',
    mimeType: t.format?.mime_type || '',
    quality: t.quality || 'sq',
    snipped: Boolean(t.snipped),
    preset: t.preset || '',
  }));

  return {
    id: raw.id,
    platform: 'soundcloud',
    kind: 'track',
    title: raw.title || `Track ${raw.id}`,
    artist: raw.publisher_metadata?.artist || raw.user?.username || 'Unknown Artist',
    username: raw.user?.username || '',
    album: playlistTitle || raw.publisher_metadata?.album_title || '',
    playlistTitle,
    genre: raw.genre || '',
    year: (raw.release_date || raw.display_date || raw.created_at || '').slice(0, 4),
    duration: raw.duration || raw.full_duration || 0,
    permalinkUrl: raw.permalink_url || '',
    artworkUrl: artwork,
    downloadable: Boolean(raw.downloadable && raw.has_downloads_left),
    policy: raw.policy || '',
    monetizationModel: raw.monetization_model || '',
    trackAuthorization: raw.track_authorization || '',
    transcodings,
  };
}

/**
 * Fetch full track details for a list of track IDs (needed for playlists >5 tracks).
 */
export async function fetchTracksByIds(ids) {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const results = new Map();

  for (let i = 0; i < uniqueIds.length; i += 50) {
    const batch = uniqueIds.slice(i, i + 50);
    const items = await apiGet('/tracks', { ids: batch.join(',') });
    if (Array.isArray(items)) {
      for (const item of items) {
        results.set(item.id, item);
      }
    }
  }
  return results;
}

/**
 * Fetch and normalize a single SoundCloud track directly by its numeric track ID.
 */
export async function resolveTrackById(trackId) {
  if (!trackId) throw new Error('Missing SoundCloud track ID.');
  const map = await fetchTracksByIds([trackId]);
  const raw = map.get(Number(trackId)) || map.get(String(trackId)) || [...map.values()][0];
  if (!raw) {
    throw new Error(`Could not load SoundCloud track #${trackId}.`);
  }
  return {
    kind: 'track',
    track: normalizeTrack(raw),
  };
}

/**
 * Resolve any SoundCloud URL (track, playlist/album, or user profile) into normalized items.
 */
export async function resolveSoundCloudUrl(rawUrl) {
  const normalized = normalizeSoundCloudUrl(rawUrl);
  if (!normalized) {
    throw new Error('Please provide a valid SoundCloud URL (soundcloud.com/...).');
  }

  const expanded = await expandShortUrl(normalized);
  const data = await apiGet('/resolve', { url: expanded });

  if (data.kind === 'track') {
    return {
      kind: 'track',
      track: normalizeTrack(data),
    };
  }

  if (data.kind === 'playlist') {
    const playlistTitle = data.title || 'SoundCloud Playlist';
    const rawTracks = Array.isArray(data.tracks) ? data.tracks : [];
    const missingIds = rawTracks.filter((t) => !t.title || !t.media).map((t) => t.id);

    const hydratedMap = missingIds.length > 0 ? await fetchTracksByIds(missingIds) : new Map();

    const tracks = rawTracks
      .map((t) => {
        const full = t.title && t.media ? t : hydratedMap.get(t.id);
        return full ? normalizeTrack(full, playlistTitle) : null;
      })
      .filter(Boolean);

    return {
      kind: 'playlist',
      id: data.id,
      title: playlistTitle,
      artist: data.user?.username || 'Unknown Artist',
      artworkUrl:
        getHighResArtwork(data.artwork_url, 't500x500') ||
        tracks[0]?.artworkUrl ||
        '',
      permalinkUrl: data.permalink_url || expanded,
      tracks,
    };
  }

  if (data.kind === 'user') {
    const userTracks = await apiGet(`/users/${data.id}/tracks`, { limit: 25 });
    const collection = Array.isArray(userTracks?.collection) ? userTracks.collection : [];
    return {
      kind: 'playlist',
      id: data.id,
      title: `${data.username || 'Artist'} — Latest Tracks`,
      artist: data.username || 'Unknown Artist',
      artworkUrl: getHighResArtwork(data.avatar_url, 't500x500') || '',
      permalinkUrl: data.permalink_url || expanded,
      tracks: collection.map((t) => normalizeTrack(t)),
    };
  }

  throw new Error(`Unsupported SoundCloud resource type: ${data.kind || 'unknown'}`);
}

/**
 * Rank all available transcodings for a track best-first so we can seamlessly fall back
 * if SoundCloud returns 404/403 for a deprecated progressive/legacy/Go+ transcoding.
 */
export function rankTranscodings(track, formatPreference = 'auto') {
  const candidates = (track.transcodings || []).filter((t) => t.url);
  if (candidates.length === 0) return [];

  const score = (t) => {
    const mime = (t.mimeType || '').toLowerCase();
    const proto = (t.protocol || '').toLowerCase();
    const preset = (t.preset || '').toLowerCase();
    const isMp3 = mime.includes('mpeg') || preset.includes('mp3');
    const isAac = mime.includes('mp4') || mime.includes('aac') || preset.includes('aac');
    const isOpus = mime.includes('ogg') || mime.includes('opus') || preset.includes('opus');
    const isProgressive = proto === 'progressive';
    const isEncrypted = proto.includes('encrypted') || proto.includes('ctr') || proto.includes('cbc');
    const isHq = t.quality === 'hq' || preset.includes('256');
    const is160 = preset.includes('160');

    let s = 0;

    // Strongly prefer full-length streams over 30s Go+ previews
    if (!t.snipped) s += 500;

    // Strongly avoid DRM-encrypted HLS streams unless nothing else works
    if (isEncrypted) s -= 200;

    if (formatPreference === 'mp3') {
      if (isMp3 && isProgressive) s += 100;
      else if (isMp3) s += 95;
      else if (isAac) s += 75;
      else if (isOpus) s += 55;
    } else if (formatPreference === 'aac') {
      if (isAac) s += 100;
      else if (isMp3) s += 75;
      else if (isOpus) s += 55;
    } else {
      // 'auto' — prefer MP3 first when a working MP3 transcoding exists, and seamlessly fall back
      // to HLS AAC (.m4a) / Opus (.ogg) via the multi-candidate loop if MP3 is absent or returns 404.
      if (isMp3 && !isProgressive) s += 100;
      else if (isMp3 && isProgressive) s += 96;
      else if (isAac && !isProgressive) s += 85;
      else if (isAac) s += 80;
      else if (isOpus) s += 60;
    }

    if (is160) s += 3;
    // Slight preference for HQ within the same codec tier; auto-fallthrough if non-Go+ returns 403/404
    if (isHq) s += 2;

    return s;
  };

  return [...candidates].sort((a, b) => score(b) - score(a));
}

/**
 * Convenience helper returning the highest-ranked transcoding for a track.
 */
export function selectBestTranscoding(track, formatPreference = 'auto') {
  return rankTranscodings(track, formatPreference)[0] || null;
}

function buildStreamDescriptor(transcoding, streamUrl) {
  const isHls =
    (transcoding?.protocol || '').toLowerCase().includes('hls') ||
    streamUrl.includes('.m3u8');
  const mime = (transcoding?.mimeType || '').toLowerCase();
  let expectedExt = 'mp3';
  if (mime.includes('mp4') || mime.includes('aac') || streamUrl.includes('aac')) {
    expectedExt = 'm4a';
  } else if (mime.includes('ogg') || mime.includes('opus') || streamUrl.includes('opus')) {
    expectedExt = 'ogg';
  } else if (mime.includes('mpeg') || streamUrl.includes('mp3')) {
    expectedExt = 'mp3';
  }

  const label =
    transcoding?.quality === 'hq'
      ? `${expectedExt.toUpperCase()} HQ`
      : expectedExt.toUpperCase();

  return {
    mode: isHls ? 'hls' : 'progressive',
    url: streamUrl,
    expectedExt,
    expectedMime: transcoding?.mimeType || '',
    label,
    snipped: Boolean(transcoding?.snipped),
  };
}

async function refreshTrackMetadata(track) {
  if (track.id) {
    try {
      const map = await fetchTracksByIds([track.id]);
      const refreshed = map.get(track.id);
      if (refreshed) return normalizeTrack(refreshed, track.playlistTitle);
    } catch {
      // Fall back to /resolve below
    }
  }
  if (track.permalinkUrl) {
    try {
      const resolved = await resolveSoundCloudUrl(track.permalinkUrl);
      if (resolved.kind === 'track' && resolved.track) {
        return { ...resolved.track, playlistTitle: track.playlistTitle || '' };
      }
    } catch {
      // ignore
    }
  }
  return null;
}

/**
 * Resolve the actual CDN stream URL (direct file URL or .m3u8 playlist URL) for a track.
 * Automatically falls back across all transcodings, refreshes stale track_authorization on failure,
 * and uses live webRequest-captured media URLs if needed.
 */
export async function resolveTrackStream(
  track,
  formatPreference = 'auto',
  { liveMediaUrls = [], forceRefresh = false } = {}
) {
  // 1. Check for creator-enabled original download if requested or in 'original' / 'auto' mode
  if (track.downloadable && (formatPreference === 'original' || formatPreference === 'auto')) {
    try {
      const dlData = await apiGet(`/tracks/${track.id}/download`);
      if (dlData?.redirectUri) {
        return {
          mode: 'progressive',
          url: dlData.redirectUri,
          expectedExt: '',
          expectedMime: '',
          label: 'Original',
          snipped: false,
        };
      }
    } catch {
      // Original download often requires logged-in session; silently fall back to stream
    }
  }

  let targetTrack = track;
  let didRefresh = false;

  if (forceRefresh || !targetTrack.transcodings || targetTrack.transcodings.length === 0) {
    const fresh = await refreshTrackMetadata(targetTrack);
    if (fresh) {
      targetTrack = fresh;
      didRefresh = true;
    }
  }

  let lastError = null;

  const tryAllCandidates = async (trk) => {
    const ranked = rankTranscodings(trk, formatPreference);
    for (const candidate of ranked) {
      try {
        const streamData = await apiGet(candidate.url, {
          track_authorization: trk.trackAuthorization || '',
        });
        if (streamData?.url) {
          return buildStreamDescriptor(candidate, streamData.url);
        }
      } catch (err) {
        lastError = err;
        // Continue trying remaining transcodings on 404/403/410/etc.
      }
    }
    return null;
  };

  // 2. Try all ranked transcodings on current track metadata
  let resolvedStream = await tryAllCandidates(targetTrack);
  if (resolvedStream) return resolvedStream;

  // 3. If all failed (e.g., expired track_authorization), fetch fresh track metadata and retry
  if (!didRefresh) {
    const fresh = await refreshTrackMetadata(targetTrack);
    if (fresh) {
      targetTrack = fresh;
      resolvedStream = await tryAllCandidates(targetTrack);
      if (resolvedStream) return resolvedStream;
    }
  }

  // 4. Final fallback: use exact live media URL captured from SoundCloud's own player via webRequest
  for (const liveUrl of liveMediaUrls || []) {
    try {
      const streamData = await apiGet(liveUrl, {});
      if (streamData?.url) {
        const isHls = liveUrl.includes('/hls') || streamData.url.includes('.m3u8');
        return buildStreamDescriptor(
          {
            protocol: isHls ? 'hls' : 'progressive',
            mimeType: liveUrl.includes('mp3') ? 'audio/mpeg' : 'audio/mp4',
            quality: 'sq',
            snipped: false,
          },
          streamData.url
        );
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw (
    lastError ||
    new Error('No downloadable audio streams found for this track (it may be geo-blocked or private).')
  );
}
