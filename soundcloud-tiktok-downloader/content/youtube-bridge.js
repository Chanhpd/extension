// MAIN-world passive bridge on youtube.com / m.youtube.com / music.youtube.com
// - Extracts live playerResponse metadata, direct streams & caption tracks from:
//   1. window.ytInitialPlayerResponse
//   2. movie_player.getPlayerResponse() on SPA navigation
//   3. Passive fetch/XHR interception of /youtubei/v1/player
// - Exposes Auto Best Quality control via YouTube's native player API

(() => {
  if (window.__YTDL_BRIDGE_INSTALLED__) return;
  window.__YTDL_BRIDGE_INSTALLED__ = true;

  const BRIDGE_SOURCE = 'YTDL_BRIDGE_V1';
  const CONTENT_SOURCE = 'YTDL_CONTENT_V1';
  const AD_STORAGE_KEY = '__ytdl_hide_ads';

  let hideAdsEnabled = true;
  try {
    const saved = window.localStorage?.getItem(AD_STORAGE_KEY);
    if (saved === '0') hideAdsEnabled = false;
  } catch {
    // ignore storage errors
  }

  function stripAdFields(obj) {
    if (!obj || typeof obj !== 'object') return false;
    let changed = false;
    const keys = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams'];
    for (const k of keys) {
      if (k in obj) {
        delete obj[k];
        changed = true;
      }
    }
    if (obj.playerResponse && typeof obj.playerResponse === 'object') {
      if (stripAdFields(obj.playerResponse)) changed = true;
    }
    return changed;
  }

  function cleanUrl(u) {
    if (!u || typeof u !== 'string') return '';
    const s = u.trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function classifyFormat(fmt, isProgressive) {
    const itag = Number(fmt.itag || 0);
    const mime = String(fmt.mimeType || '').toLowerCase();
    const isAudio = mime.startsWith('audio/');
    const isMp4 = mime.includes('mp4');
    let codec = 'unknown';
    if (mime.includes('avc1')) codec = 'h264';
    else if (mime.includes('hev1') || mime.includes('hvc1')) codec = 'hevc';
    else if (mime.includes('av01')) codec = 'av1';
    else if (mime.includes('vp09') || mime.includes('vp9')) codec = 'vp9';
    else if (mime.includes('mp4a')) codec = 'aac';
    else if (mime.includes('opus')) codec = 'opus';

    return {
      url: cleanUrl(fmt.url),
      itag,
      kind: isProgressive ? 'progressive' : isAudio ? 'audio' : 'video',
      container: isAudio ? (isMp4 ? 'm4a' : 'webm') : isMp4 ? 'mp4' : 'webm',
      codec,
      height: Number(fmt.height || 0),
      width: Number(fmt.width || 0),
      fps: Number(fmt.fps || 0),
      bitrate: Number(fmt.bitrate || fmt.averageBitrate || 0),
      contentLength: parseInt(fmt.contentLength || '0', 10) || 0,
      qualityLabel: fmt.qualityLabel || (fmt.height ? `${fmt.height}p` : ''),
      isAvcMp4: !isAudio && isMp4 && (codec === 'h264' || codec === 'hevc'),
      isMp4Audio: isAudio && isMp4,
      source: 'bridge',
    };
  }

  function normalizePlayerResponse(pr) {
    if (!pr || typeof pr !== 'object') return null;
    const details = pr.videoDetails || {};
    const videoId = String(details.videoId || '');
    if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;

    const micro = pr.microformat?.playerMicroformatRenderer || {};
    const streaming = pr.streamingData || {};

    const progressiveStreams = [];
    const dashVideoStreams = [];
    const dashAudioStreams = [];

    for (const fmt of streaming.formats || []) {
      const entry = classifyFormat(fmt, true);
      if (entry.url) progressiveStreams.push(entry);
    }
    for (const fmt of streaming.adaptiveFormats || []) {
      const entry = classifyFormat(fmt, false);
      if (!entry.url) continue;
      if (entry.kind === 'audio') dashAudioStreams.push(entry);
      else dashVideoStreams.push(entry);
    }

    const rawTracks = pr.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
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
    const publishDate = micro.publishDate || micro.uploadDate || '';
    const durationSec = Number(details.lengthSeconds || micro.lengthSeconds || 0);

    return {
      id: videoId,
      platform: 'youtube',
      kind: 'youtube_video',
      title: (details.title || `YouTube ${videoId}`).replace(/\s+/g, ' ').trim(),
      artist: (details.author || micro.ownerChannelName || 'YouTube').trim(),
      channelId: details.channelId || '',
      album: 'YouTube',
      genre: micro.category || 'YouTube',
      year: /^\d{4}/.test(publishDate) ? publishDate.slice(0, 4) : '',
      duration: durationSec > 0 ? durationSec * 1000 : 0,
      isLive: Boolean(details.isLiveContent && details.isLive),
      permalinkUrl: `https://www.youtube.com/watch?v=${videoId}`,
      artworkUrl: cleanUrl(bestThumb) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      maxResArtworkUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      progressiveStreams,
      dashVideoStreams,
      dashAudioStreams,
      captions,
    };
  }

  function emitPlayerItem(pr) {
    const item = normalizePlayerResponse(pr);
    if (!item) return;
    try {
      window.postMessage({ source: BRIDGE_SOURCE, type: 'YOUTUBE_ITEMS', items: [item] }, '*');
    } catch {
      // ignore
    }
  }

  function inspectActivePlayer() {
    try {
      const player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
      if (player && typeof player.getPlayerResponse === 'function') {
        const pr = player.getPlayerResponse();
        if (pr) emitPlayerItem(pr);
      }
      if (window.ytInitialPlayerResponse) {
        if (hideAdsEnabled) {
          stripAdFields(window.ytInitialPlayerResponse);
        }
        emitPlayerItem(window.ytInitialPlayerResponse);
      }
    } catch {
      // ignore
    }
  }

  function applyMaxQuality(preferred = 'hd1080') {
    try {
      const player = document.getElementById('movie_player');
      if (!player || typeof player.getAvailableQualityLevels !== 'function') return;
      const levels = player.getAvailableQualityLevels();
      if (!Array.isArray(levels) || levels.length === 0) return;

      // Priority order: pick highest available up to 4K (or preferred cap)
      const order = ['highres', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium'];
      const startIdx = Math.max(0, order.indexOf(preferred));
      let chosen = levels.find((lvl) => lvl !== 'auto') || '';
      for (let i = startIdx; i < order.length; i++) {
        if (levels.includes(order[i])) {
          chosen = order[i];
          break;
        }
      }
      if (!chosen || chosen === 'auto') return;

      const current = typeof player.getPlaybackQuality === 'function' ? player.getPlaybackQuality() : '';
      if (current === chosen) return;

      if (typeof player.setPlaybackQualityRange === 'function') {
        player.setPlaybackQualityRange(chosen, chosen);
      }
      if (typeof player.setPlaybackQuality === 'function') {
        player.setPlaybackQuality(chosen);
      }
    } catch {
      // ignore player API quirks
    }
  }

  function applyPlaybackRate(rate) {
    const clamped = Math.max(0.2, Math.min(6, Math.round((Number(rate) || 1) * 100) / 100));
    const nativeRate = Math.min(2, Math.max(0.25, clamped));

    // Sync YouTube's own sessionStorage so changing videos doesn't snap back to a stale 2.0x
    try {
      window.sessionStorage?.setItem(
        'yt-player-playback-rate',
        JSON.stringify({ data: String(nativeRate), creation: Date.now() })
      );
    } catch {
      // ignore storage errors
    }

    // Sync YouTube's native player API when within native range (0.25x..2.0x)
    try {
      const player = document.getElementById('movie_player');
      if (clamped <= 2 && player && typeof player.setPlaybackRate === 'function') {
        player.setPlaybackRate(clamped);
      }
    } catch {
      // ignore player API quirks
    }

    // Always apply exact rate directly to the active <video> element (supports 0.1 steps & >2.0x)
    try {
      const v =
        document.querySelector('ytd-reel-video-renderer[is-active] video') ||
        document.querySelector('#movie_player video.html5-main-video') ||
        document.querySelector('video.html5-main-video') ||
        document.querySelector('video');
      if (v) v.playbackRate = clamped;
    } catch {
      // ignore
    }
  }

  // Passive fetch hook for /youtubei/v1/player (+ optional ad-slot stripping when ytHideAds is ON)
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      const isPlayerEndpoint = reqUrl.includes('/youtubei/v1/player');
      const isNextEndpoint = reqUrl.includes('/youtubei/v1/next');
      const p = origFetch.apply(this, args);

      if (!isPlayerEndpoint && !isNextEndpoint) return p;

      return p
        .then(async (res) => {
          try {
            if (!res || !res.ok) return res;
            const json = await res.clone().json();
            if (json?.videoDetails) emitPlayerItem(json);
            else if (json?.playerResponse?.videoDetails) emitPlayerItem(json.playerResponse);

            if (hideAdsEnabled && isPlayerEndpoint && stripAdFields(json)) {
              const headers = new Headers(res.headers);
              headers.delete('content-length');
              headers.delete('content-encoding');
              return new Response(JSON.stringify(json), {
                status: res.status,
                statusText: res.statusText,
                headers,
              });
            }
          } catch {
            // Transparently return original response on any parse error
          }
          return res;
        })
        .catch((err) => {
          throw err;
        });
    };
  }

  // Listen for requests from isolated content script
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== CONTENT_SOURCE) return;
    if (event.data.type === 'INSPECT_PLAYER') {
      inspectActivePlayer();
    } else if (event.data.type === 'SET_MAX_QUALITY') {
      applyMaxQuality(event.data.preferred || 'hd1080');
    } else if (event.data.type === 'SET_PLAYBACK_RATE') {
      applyPlaybackRate(event.data.rate);
    } else if (event.data.type === 'SET_HIDE_ADS') {
      hideAdsEnabled = Boolean(event.data.enabled);
      try {
        window.localStorage?.setItem(AD_STORAGE_KEY, hideAdsEnabled ? '1' : '0');
      } catch {
        // ignore
      }
      if (hideAdsEnabled && window.ytInitialPlayerResponse) {
        stripAdFields(window.ytInitialPlayerResponse);
      }
    }
  });

  // Initial + SPA navigation hooks
  window.addEventListener('yt-navigate-finish', () => setTimeout(inspectActivePlayer, 180));
  window.addEventListener('DOMContentLoaded', () => setTimeout(inspectActivePlayer, 200));
  setTimeout(inspectActivePlayer, 400);
})();
