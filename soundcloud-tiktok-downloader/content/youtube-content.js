// Isolated-world content script for youtube.com / m.youtube.com / music.youtube.com
// - Receives live playerResponse metadata & streams from youtube-bridge.js
// - Injects clean MP4 / MP3 Download bar + YouTube Enhancer Toolkit:
//   * Speed Control (0.25x - 4.0x)
//   * A-B Loop (repeat any segment)
//   * Volume Booster (100% - 300% via Web Audio GainNode)
//   * Native HD Frame Screenshot (.png)
//   * Picture-in-Picture (PiP)
//   * Focus Mode (hide sidebar & comments)
//   * Auto-Skip "Continue watching?" idle pause dialog
//   * Auto Best Quality (1080p/HD) + Optional Hide/Redirect Shorts

(() => {
  if (window.__YTDL_CONTENT_INITIALIZED__) return;
  window.__YTDL_CONTENT_INITIALIZED__ = true;

  const BRIDGE_SOURCE = 'YTDL_BRIDGE_V1';
  const CONTENT_SOURCE = 'YTDL_CONTENT_V1';

  const localCache = new Map(); // videoId -> normalized YouTube item
  let settings = {
    showPageButtons: true,
    ytEnhancerEnabled: true,
    ytHideAds: true,
    ytAutoMaxQuality: true,
    ytAutoKeepPlaying: true,
    ytRememberSpeed: false,
    ytPreferredSpeed: 1,
    ytHideShorts: false,
    ytRedirectShorts: false,
  };
  let latestQueue = [];
  let savedHistory = [];
  let scanScheduled = false;

  // Ad auto-skip restore state
  let wasAdShowing = false;
  let preAdState = null;

  // Speed sync state
  let isApplyingSpeed = false;
  let lastVideoChangeAt = 0;

  // Enhancer state per video
  let currentVideoId = '';
  let loopA = null;
  let loopB = null;
  let loopActive = false;
  let focusMode = false;
  let volumeGainLevel = 1; // 1.0 - 3.0 (100% - 300%)
  let limiterEnabled = true;
  let audioEqMode = 'flat'; // 'flat' | 'voice' | 'bass' | 'night'
  let audioCtx = null;
  let gainNode = null;
  let lowFilterNode = null;
  let midFilterNode = null;
  let compressorNode = null;
  let connectedVideoEl = null;
  let openPopover = null; // 'speed' | 'audio' | null

  const DOWNLOAD_SVG = `<svg class="ytdl-btn__icon" viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/></svg>`;
  const MUSIC_SVG = `<svg class="ytdl-btn__icon" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  const SPINNER_SVG = `<svg class="ytdl-btn__icon ytdl-spin" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke-opacity="0.25"/><path d="M21 12a9 9 0 0 0-9-9"/></svg>`;
  const CHECK_SVG = `<svg class="ytdl-btn__icon" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>`;
  const LOOP_SVG = `<svg class="ytdl-btn__icon" viewBox="0 0 24 24"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>`;
  const VOL_SVG = `<svg class="ytdl-btn__icon" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
  const CAM_SVG = `<svg class="ytdl-btn__icon" viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>`;
  const PIP_SVG = `<svg class="ytdl-btn__icon" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="11" width="8" height="6" rx="1"/></svg>`;
  const FOCUS_SVG = `<svg class="ytdl-btn__icon" viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;

  function safeSendMessage(payload, callback) {
    try {
      if (!chrome?.runtime?.id) {
        if (callback) callback(null, new Error('Extension context invalidated'));
        return;
      }
      if (callback) {
        chrome.runtime.sendMessage(payload, (res) => {
          const err = chrome.runtime.lastError || null;
          callback(res, err);
        });
      } else {
        const p = chrome.runtime.sendMessage(payload);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch (err) {
      if (callback) callback(null, err);
    }
  }

  function showToast(message, variant = 'info', duration = 3200) {
    let container = document.getElementById('ytdl-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'ytdl-toast-container';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = `ytdl-toast ytdl-toast--${variant}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.transition = 'opacity 0.22s ease, transform 0.22s ease';
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      setTimeout(() => toast.remove(), 240);
    }, duration);
  }

  function formatTimeShort(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function extractVideoId(urlStr = window.location.href) {
    try {
      const u = new URL(urlStr, window.location.origin);
      const v = u.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const m = u.pathname.match(/\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
      if (m) return m[1];
    } catch {
      // ignore
    }
    return '';
  }

  function getActiveVideoElement() {
    if (window.location.pathname.startsWith('/shorts/')) {
      const activeReel =
        document.querySelector('ytd-reel-video-renderer[is-active] video') ||
        document.querySelector('#shorts-player video');
      if (activeReel) return activeReel;
    }
    return (
      document.querySelector('#movie_player video.html5-main-video') ||
      document.querySelector('video.html5-main-video') ||
      document.querySelector('video')
    );
  }

  function getDomMeta(videoId) {
    const titleEl =
      document.querySelector('ytd-watch-metadata h1 yt-formatted-string') ||
      document.querySelector('#title h1 yt-formatted-string') ||
      document.querySelector('ytd-reel-video-renderer[is-active] h2') ||
      document.querySelector('ytmusic-player-bar .title');
    const artistEl =
      document.querySelector('ytd-watch-metadata ytd-channel-name a') ||
      document.querySelector('#owner #channel-name a') ||
      document.querySelector('ytd-reel-video-renderer[is-active] ytd-channel-name a') ||
      document.querySelector('ytmusic-player-bar .byline');
    const v = getActiveVideoElement();
    const rawTitle = titleEl?.textContent?.trim() || document.title.replace(/\s*-\s*YouTube$/i, '').trim();
    return {
      title: rawTitle || `YouTube ${videoId || ''}`.trim(),
      artist: artistEl?.textContent?.trim() || 'YouTube',
      duration: v && Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : 0,
      artworkUrl: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '',
    };
  }

  function requestBridge(type, extra = {}) {
    try {
      window.postMessage({ source: CONTENT_SOURCE, type, ...extra }, '*');
    } catch {
      // ignore
    }
  }

  function applyHtmlFlags() {
    const hideAds = settings.ytHideAds !== false;
    document.documentElement.classList.toggle('ytdl-hide-ads', hideAds);
    document.documentElement.classList.toggle('ytdl-hide-shorts', Boolean(settings.ytHideShorts));
    document.documentElement.classList.toggle('ytdl-focus-mode', Boolean(focusMode));
    requestBridge('SET_HIDE_ADS', { enabled: hideAds });
  }

  // Smart YouTube video ad skipper: mute -> click Skip button -> fast-skip unskippable ad -> restore audio/speed
  function handleYouTubeAds() {
    if (settings.ytHideAds === false) {
      if (wasAdShowing && preAdState) {
        const v = getActiveVideoElement();
        if (v) {
          v.muted = Boolean(preAdState.muted);
          v.playbackRate = Math.max(0.2, Math.min(6, preAdState.playbackRate || 1));
        }
        wasAdShowing = false;
        preAdState = null;
        updateEnhancerBarUi();
      }
      return;
    }

    // Dismiss visible YouTube promo / Premium mealbar dialogs
    const dismissBtns = document.querySelectorAll('yt-mealbar-promo-renderer #dismiss-button button');
    dismissBtns.forEach((btn) => {
      if (btn.offsetParent) btn.click();
    });

    const player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    const isAdShowing = Boolean(
      player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))
    );
    const v = getActiveVideoElement();

    if (isAdShowing) {
      if (!wasAdShowing) {
        const safeRate = v && Number.isFinite(v.playbackRate) && v.playbackRate <= 6 ? v.playbackRate : 1;
        preAdState = v ? { muted: v.muted, playbackRate: safeRate } : null;
        wasAdShowing = true;
      }

      if (v && !v.muted) v.muted = true;

      // Click any visible Skip button
      const skipSelectors = [
        '.ytp-skip-ad-button',
        '.ytp-ad-skip-button',
        '.ytp-ad-skip-button-modern',
        '.ytp-skip-ad-button-slot button',
        'button[id^="skip-button"]',
      ];
      for (const sel of skipSelectors) {
        const btn = document.querySelector(sel);
        if (btn && btn.offsetParent) {
          btn.click();
          break;
        }
      }

      // Fast-skip unskippable ad
      if (v && Number.isFinite(v.duration) && v.duration > 0.3 && v.currentTime < v.duration - 0.15) {
        try {
          v.currentTime = v.duration - 0.05;
        } catch {
          v.playbackRate = 16;
        }
        if (v.paused) v.play().catch(() => {});
      }
    } else if (wasAdShowing) {
      if (v) {
        v.muted = Boolean(preAdState?.muted);
        v.playbackRate = Math.max(0.2, Math.min(6, preAdState?.playbackRate || 1));
      }
      wasAdShowing = false;
      preAdState = null;
      updateEnhancerBarUi();
    }
  }

  function maybeRedirectShorts() {
    if (!settings.ytRedirectShorts) return false;
    const m = window.location.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{11})/);
    if (m) {
      window.location.replace(`https://www.youtube.com/watch?v=${m[1]}`);
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Download Button Sync & Triggering
  // ---------------------------------------------------------------------------

  function isSavedInHistory(videoId, fmt) {
    if (!videoId || !savedHistory.length) return null;
    return (
      savedHistory.find((h) => {
        if (h.platform !== 'youtube') return false;
        if (String(h.trackId || '') !== videoId) return false;
        const hKey = (h.formatKey || h.formatLabel || '').toLowerCase();
        return fmt === 'mp3' ? hKey === 'mp3' : hKey !== 'mp3';
      }) || null
    );
  }

  function setDownloadBtnState(btn, state, label) {
    btn.classList.remove('is-busy', 'is-done', 'is-error');
    const fmt = btn.dataset.ytdlFormat;
    let icon = fmt === 'mp3' ? MUSIC_SVG : DOWNLOAD_SVG;
    const text = label || (fmt === 'mp3' ? 'MP3' : 'MP4');

    if (state === 'busy') {
      btn.classList.add('is-busy');
      icon = SPINNER_SVG;
    } else if (state === 'done') {
      btn.classList.add('is-done');
      icon = CHECK_SVG;
    } else if (state === 'error') {
      btn.classList.add('is-error');
    }
    btn.innerHTML = `${icon}<span>${text}</span>`;
  }

  function startYouTubeDownload(videoId, format, btn) {
    requestBridge('INSPECT_PLAYER');
    setDownloadBtnState(btn, 'busy', '...');

    setTimeout(() => {
      const vid = videoId || extractVideoId();
      if (!vid) {
        setDownloadBtnState(btn, 'error', 'Retry');
        showToast('Could not detect YouTube video ID.', 'error');
        return;
      }

      const cached = localCache.get(vid) || null;
      const payload = {
        type: 'ENQUEUE_DOWNLOAD',
        formatOverride: format === 'mp3' ? 'mp3' : null,
        domMeta: getDomMeta(vid),
      };
      if (cached) {
        payload.track = cached;
      } else {
        payload.url = `https://www.youtube.com/watch?v=${vid}`;
      }

      safeSendMessage(payload, (res, err) => {
        if (err) {
          setDownloadBtnState(btn, 'error', 'Retry');
          showToast('Extension updated — refresh this YouTube tab.', 'error');
          return;
        }
        if (!res?.ok) {
          setDownloadBtnState(btn, 'error', 'Retry');
          showToast(res?.error || `Failed to download YouTube ${format.toUpperCase()}.`, 'error', 4200);
          return;
        }
        showToast(`Downloading YouTube ${format.toUpperCase()}...`, 'info', 2400);
      });
    }, 100);
  }

  function syncDownloadButtons() {
    document.querySelectorAll('[data-ytdl-dl-btn]').forEach((btn) => {
      const vid = btn.dataset.ytdlVideoId || extractVideoId();
      const fmt = btn.dataset.ytdlFormat;
      if (!vid) return;

      const job = latestQueue.find((j) => {
        if (j.platform !== 'youtube') return false;
        if (String(j.track?.id || '') !== vid) return false;
        const jobFmt = (j.formatOverride || 'mp4_1080').toLowerCase();
        return fmt === 'mp3' ? jobFmt === 'mp3' : jobFmt !== 'mp3';
      });

      if (!job) {
        const hist = isSavedInHistory(vid, fmt);
        if (hist) {
          setDownloadBtnState(btn, 'done', fmt.toUpperCase());
          btn.title = `Already saved (${hist.formatLabel || fmt.toUpperCase()}) — click to download again`;
        } else if (btn.classList.contains('is-done')) {
          setDownloadBtnState(btn, 'idle', fmt.toUpperCase());
          btn.title = fmt === 'mp3' ? 'Download YouTube Audio (MP3)' : 'Download YouTube Video (MP4 HD)';
        }
        return;
      }

      if (job.status === 'queued' || job.status === 'resolving') {
        setDownloadBtnState(btn, 'busy', '...');
      } else if (job.status === 'downloading') {
        setDownloadBtnState(btn, 'busy', `${job.progress || 0}%`);
      } else if (job.status === 'completed') {
        setDownloadBtnState(btn, 'done', fmt.toUpperCase());
      } else if (job.status === 'failed') {
        setDownloadBtnState(btn, 'error', 'Retry');
      } else if (job.status === 'cancelled') {
        setDownloadBtnState(btn, 'idle', fmt.toUpperCase());
      }
    });
  }

  // ---------------------------------------------------------------------------
  // YouTube Enhancer Actions (Speed 0.2x-6.0x, Audio Boost + Limiter + EQ, Loop, Snap, PiP, Focus)
  // ---------------------------------------------------------------------------

  function formatSpeedLabel(rate) {
    const r = Math.round((Number(rate) || 1) * 100) / 100;
    return `${r.toFixed(r % 1 === 0 ? 1 : r * 10 % 1 === 0 ? 1 : 2)}x`;
  }

  function setPlaybackSpeed(rate, persist = true) {
    const v = getActiveVideoElement();
    if (!v) return;
    const clamped = Math.max(0.2, Math.min(6, Math.round((Number(rate) || 1) * 100) / 100));
    isApplyingSpeed = true;
    v.playbackRate = clamped;
    requestBridge('SET_PLAYBACK_RATE', { rate: clamped });
    setTimeout(() => {
      isApplyingSpeed = false;
    }, 150);
    updateEnhancerBarUi();
    if (persist && settings.ytRememberSpeed) {
      settings.ytPreferredSpeed = clamped;
      safeSendMessage({ type: 'UPDATE_SETTINGS', settings: { ytPreferredSpeed: clamped } });
    }
  }

  function ensureAudioChain(v) {
    if (!v) return false;
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      if (connectedVideoEl !== v) {
        const src = audioCtx.createMediaElementSource(v);

        lowFilterNode = audioCtx.createBiquadFilter();
        lowFilterNode.type = 'lowshelf';
        lowFilterNode.frequency.value = 110;

        midFilterNode = audioCtx.createBiquadFilter();
        midFilterNode.type = 'peaking';
        midFilterNode.frequency.value = 2400;
        midFilterNode.Q.value = 1.0;

        gainNode = audioCtx.createGain();

        compressorNode = audioCtx.createDynamicsCompressor();

        src.connect(lowFilterNode);
        lowFilterNode.connect(midFilterNode);
        midFilterNode.connect(gainNode);
        gainNode.connect(compressorNode);
        compressorNode.connect(audioCtx.destination);

        connectedVideoEl = v;
      }
      return true;
    } catch {
      return false;
    }
  }

  function applyAudioProcessing() {
    const v = getActiveVideoElement();
    const needsChain = volumeGainLevel > 1.001 || audioEqMode !== 'flat' || connectedVideoEl === v;
    if (!needsChain) {
      updateEnhancerBarUi();
      return;
    }

    if (!ensureAudioChain(v)) {
      volumeGainLevel = 1;
      audioEqMode = 'flat';
      showToast('Audio booster unavailable on this player.', 'error', 2400);
      updateEnhancerBarUi();
      return;
    }

    // 1. Gain (100% - 300%)
    if (gainNode) {
      gainNode.gain.value = volumeGainLevel;
    }

    // 2. EQ filters
    if (lowFilterNode && midFilterNode) {
      if (audioEqMode === 'voice') {
        lowFilterNode.gain.value = -4;
        midFilterNode.gain.value = 6;
      } else if (audioEqMode === 'bass') {
        lowFilterNode.gain.value = 7.5;
        midFilterNode.gain.value = 0;
      } else if (audioEqMode === 'night') {
        lowFilterNode.gain.value = -2;
        midFilterNode.gain.value = 3.5;
      } else {
        lowFilterNode.gain.value = 0;
        midFilterNode.gain.value = 0;
      }
    }

    // 3. DynamicsCompressor anti-clipping limiter
    if (compressorNode) {
      if (audioEqMode === 'night') {
        compressorNode.threshold.value = -20;
        compressorNode.knee.value = 24;
        compressorNode.ratio.value = 8;
        compressorNode.attack.value = 0.005;
        compressorNode.release.value = 0.25;
      } else if (limiterEnabled) {
        compressorNode.threshold.value = -5;
        compressorNode.knee.value = 12;
        compressorNode.ratio.value = 12;
        compressorNode.attack.value = 0.003;
        compressorNode.release.value = 0.15;
      } else {
        // Bypass compression cleanly
        compressorNode.threshold.value = 0;
        compressorNode.knee.value = 0;
        compressorNode.ratio.value = 1;
        compressorNode.attack.value = 0.003;
        compressorNode.release.value = 0.1;
      }
    }

    updateEnhancerBarUi();
  }

  function setVolumeBoostPercent(pct) {
    const clampedPct = Math.max(100, Math.min(300, Math.round(pct / 10) * 10));
    volumeGainLevel = clampedPct / 100;
    applyAudioProcessing();
  }

  function setAudioEqMode(mode) {
    audioEqMode = mode || 'flat';
    applyAudioProcessing();
  }

  function positionPopover(popEl, anchorEl) {
    if (!popEl || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const popWidth = 286;
    const margin = 12;
    let left = rect.left + rect.width / 2 - popWidth / 2;
    left = Math.max(margin, Math.min(window.innerWidth - popWidth - margin, left));

    // Measure height (popover is visible when called)
    const popHeight = popEl.offsetHeight || 240;
    let top = rect.bottom + 8;
    if (top + popHeight > window.innerHeight - margin && rect.top - popHeight - 8 > margin) {
      top = rect.top - popHeight - 8;
    }

    popEl.style.left = `${Math.round(left)}px`;
    popEl.style.top = `${Math.round(top)}px`;
  }

  function ensurePopoverPortals() {
    let host = document.getElementById('ytdl-popover-host');
    if (host) return host;
    host = document.createElement('div');
    host.id = 'ytdl-popover-host';

    // Speed Popover (portaled in document.body so YouTube stacking contexts never overlap it!)
    const speedPop = document.createElement('div');
    speedPop.id = 'ytdl-speed-popover';
    speedPop.className = 'ytdl-popover';
    speedPop.addEventListener('click', (e) => e.stopPropagation());
    speedPop.addEventListener('mousedown', (e) => e.stopPropagation());

    speedPop.innerHTML = `
      <div class="ytdl-pop__header">
        <span class="ytdl-pop__title">Tốc độ phát (0.2x – 6.0x)</span>
        <button type="button" class="ytdl-pop__reset" id="ytdl-speed-reset">Chuẩn 1.0x</button>
      </div>
      <div class="ytdl-pop__readout" id="ytdl-speed-readout">1.00x</div>
      <div class="ytdl-pop__slider-row">
        <button type="button" class="ytdl-pop__step" id="ytdl-speed-pop-minus" title="-0.1x">−</button>
        <input type="range" id="ytdl-speed-slider" class="ytdl-pop__slider" min="0.2" max="6.0" step="0.1" value="1.0" />
        <button type="button" class="ytdl-pop__step" id="ytdl-speed-pop-plus" title="+0.1x">+</button>
      </div>
      <div class="ytdl-pop__presets">
        ${[0.5, 1.0, 1.25, 1.5, 2.0, 3.0, 4.0, 6.0]
          .map(
            (r) =>
              `<button type="button" class="ytdl-preset-pill" data-rate="${r}">${r.toFixed(
                r % 1 === 0 ? 1 : (r * 10) % 1 === 0 ? 1 : 2
              )}x</button>`
          )
          .join('')}
      </div>
      <div class="ytdl-pop__note ytdl-hidden" id="ytdl-speed-mute-hint">
        Lưu ý: Trình duyệt có thể tự tắt tiếng khi phát trên 4.0x
      </div>
    `;

    speedPop.querySelector('#ytdl-speed-reset').addEventListener('click', () => setPlaybackSpeed(1));
    speedPop.querySelector('#ytdl-speed-pop-minus').addEventListener('click', () => {
      const v = getActiveVideoElement();
      if (v) setPlaybackSpeed(v.playbackRate - 0.1);
    });
    speedPop.querySelector('#ytdl-speed-pop-plus').addEventListener('click', () => {
      const v = getActiveVideoElement();
      if (v) setPlaybackSpeed(v.playbackRate + 0.1);
    });
    speedPop.querySelector('#ytdl-speed-slider').addEventListener('input', (e) => {
      setPlaybackSpeed(parseFloat(e.target.value));
    });
    speedPop.querySelectorAll('.ytdl-preset-pill').forEach((btn) => {
      btn.addEventListener('click', () => setPlaybackSpeed(parseFloat(btn.dataset.rate)));
    });

    // Audio Popover (portaled in document.body!)
    const audioPop = document.createElement('div');
    audioPop.id = 'ytdl-audio-popover';
    audioPop.className = 'ytdl-popover';
    audioPop.addEventListener('click', (e) => e.stopPropagation());
    audioPop.addEventListener('mousedown', (e) => e.stopPropagation());

    audioPop.innerHTML = `
      <div class="ytdl-pop__header">
        <span class="ytdl-pop__title">Khuếch đại &amp; EQ</span>
        <button type="button" class="ytdl-pop__reset" id="ytdl-vol-reset">Reset</button>
      </div>
      <div class="ytdl-pop__readout" id="ytdl-vol-readout">100%</div>
      <div class="ytdl-pop__slider-row">
        <button type="button" class="ytdl-pop__step" id="ytdl-vol-minus" title="-10%">−</button>
        <input type="range" id="ytdl-vol-slider" class="ytdl-pop__slider" min="100" max="300" step="10" value="100" />
        <button type="button" class="ytdl-pop__step" id="ytdl-vol-plus" title="+10%">+</button>
      </div>
      <div class="ytdl-pop__presets ytdl-pop__presets--4">
        ${[100, 150, 200, 300]
          .map((p) => `<button type="button" class="ytdl-preset-pill ytdl-vol-preset" data-pct="${p}">${p}%</button>`)
          .join('')}
      </div>
      <div class="ytdl-pop__divider"></div>
      <label class="ytdl-pop__toggle">
        <div>
          <div class="ytdl-pop__toggle-title">Anti-Clip Limiter</div>
          <div class="ytdl-pop__toggle-sub">Chống rè / vỡ tiếng khi tăng âm lượng</div>
        </div>
        <input type="checkbox" id="ytdl-limiter-toggle" class="ytdl-pop__switch" checked />
      </label>
      <div class="ytdl-pop__sublabel">Chế độ âm thanh (EQ)</div>
      <div class="ytdl-pop__presets ytdl-pop__presets--4">
        <button type="button" class="ytdl-preset-pill ytdl-eq-pill" data-eq="flat">Flat</button>
        <button type="button" class="ytdl-preset-pill ytdl-eq-pill" data-eq="voice">Voice</button>
        <button type="button" class="ytdl-preset-pill ytdl-eq-pill" data-eq="bass">Bass+</button>
        <button type="button" class="ytdl-preset-pill ytdl-eq-pill" data-eq="night">Night</button>
      </div>
    `;

    audioPop.querySelector('#ytdl-vol-reset').addEventListener('click', () => {
      volumeGainLevel = 1;
      audioEqMode = 'flat';
      limiterEnabled = true;
      applyAudioProcessing();
    });
    audioPop.querySelector('#ytdl-vol-minus').addEventListener('click', () => {
      setVolumeBoostPercent(Math.round(volumeGainLevel * 100) - 10);
    });
    audioPop.querySelector('#ytdl-vol-plus').addEventListener('click', () => {
      setVolumeBoostPercent(Math.round(volumeGainLevel * 100) + 10);
    });
    audioPop.querySelector('#ytdl-vol-slider').addEventListener('input', (e) => {
      setVolumeBoostPercent(Number(e.target.value));
    });
    audioPop.querySelectorAll('.ytdl-vol-preset').forEach((btn) => {
      btn.addEventListener('click', () => setVolumeBoostPercent(Number(btn.dataset.pct)));
    });
    audioPop.querySelector('#ytdl-limiter-toggle').addEventListener('change', (e) => {
      limiterEnabled = Boolean(e.target.checked);
      applyAudioProcessing();
    });
    audioPop.querySelectorAll('.ytdl-eq-pill').forEach((btn) => {
      btn.addEventListener('click', () => setAudioEqMode(btn.dataset.eq));
    });

    host.appendChild(speedPop);
    host.appendChild(audioPop);
    document.body.appendChild(host);
    return host;
  }

  function setOpenPopover(name) {
    ensurePopoverPortals();
    openPopover = openPopover === name ? null : name;
    updateEnhancerBarUi();
  }

  function handleAbLoopClick() {
    const v = getActiveVideoElement();
    if (!v) return;

    if (loopA === null) {
      loopA = v.currentTime;
      loopB = null;
      loopActive = false;
      showToast(`Loop point A set at ${formatTimeShort(loopA)} — click again to set B`, 'info', 2500);
    } else if (loopB === null) {
      if (v.currentTime <= loopA + 0.3) {
        showToast('Point B must be after point A.', 'error', 2200);
        return;
      }
      loopB = v.currentTime;
      loopActive = true;
      v.currentTime = loopA;
      if (v.paused) v.play().catch(() => {});
      showToast(`Looping ${formatTimeShort(loopA)} → ${formatTimeShort(loopB)}`, 'success', 2600);
    } else {
      loopA = null;
      loopB = null;
      loopActive = false;
      showToast('A-B Loop cleared', 'info', 1800);
    }
    updateEnhancerBarUi();
  }

  function attachLoopWatcher(videoEl) {
    if (!videoEl || videoEl.dataset.ytdlLoopBound) return;
    videoEl.dataset.ytdlLoopBound = '1';
    videoEl.addEventListener('timeupdate', () => {
      if (loopActive && loopA !== null && loopB !== null) {
        if (videoEl.currentTime >= loopB || videoEl.currentTime < loopA - 0.5) {
          videoEl.currentTime = loopA;
        }
      }
    });
    videoEl.addEventListener('ratechange', () => {
      updateEnhancerBarUi();
      if (
        !isApplyingSpeed &&
        !wasAdShowing &&
        settings.ytRememberSpeed &&
        Date.now() - lastVideoChangeAt > 2000 &&
        Number.isFinite(videoEl.playbackRate) &&
        videoEl.playbackRate >= 0.2 &&
        videoEl.playbackRate <= 6
      ) {
        const nextRate = Math.round(videoEl.playbackRate * 100) / 100;
        if (Math.abs((settings.ytPreferredSpeed || 1) - nextRate) > 0.01) {
          settings.ytPreferredSpeed = nextRate;
          safeSendMessage({ type: 'UPDATE_SETTINGS', settings: { ytPreferredSpeed: nextRate } });
        }
      }
    });
  }

  function captureVideoScreenshot() {
    const v = getActiveVideoElement();
    if (!v || !v.videoWidth || !v.videoHeight) {
      showToast('Video frame not ready yet.', 'error');
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);

      const meta = getDomMeta(extractVideoId());
      const safeTitle = (meta.title || 'youtube-frame')
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
        .slice(0, 80)
        .trim();
      const stamp = formatTimeShort(v.currentTime).replace(':', '-');
      const a = document.createElement('a');
      a.download = `${safeTitle}_${stamp}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
      showToast(`Saved ${v.videoWidth}×${v.videoHeight} screenshot!`, 'success', 2400);
    } catch {
      showToast('Could not capture frame (DRM-protected video).', 'error');
    }
  }

  async function togglePip() {
    const v = getActiveVideoElement();
    if (!v) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled && v.requestPictureInPicture) {
        await v.requestPictureInPicture();
      } else {
        showToast('Picture-in-Picture is not supported on this video.', 'error');
      }
    } catch (err) {
      showToast(err?.message || 'Could not toggle Picture-in-Picture.', 'error');
    }
  }

  function toggleFocusMode() {
    focusMode = !focusMode;
    applyHtmlFlags();
    updateEnhancerBarUi();
    showToast(focusMode ? 'Focus Mode ON (sidebar & comments hidden)' : 'Focus Mode OFF', 'info', 2000);
  }

  function updateEnhancerBarUi() {
    const bar = document.getElementById('ytdl-enhancer-bar');
    if (!bar) return;

    const v = getActiveVideoElement();
    const rate = v ? v.playbackRate : 1;

    const speedVal = bar.querySelector('#ytdl-speed-val');
    if (speedVal) {
      speedVal.textContent = formatSpeedLabel(rate);
      speedVal.classList.toggle('is-modified', Math.abs(rate - 1) > 0.01);
    }

    const speedPop = document.getElementById('ytdl-speed-popover');
    if (speedPop) {
      const isOpen = openPopover === 'speed';
      speedPop.classList.toggle('is-open', isOpen);
      const readout = speedPop.querySelector('#ytdl-speed-readout');
      if (readout) readout.textContent = `${Number(rate).toFixed(2)}x`;
      const slider = speedPop.querySelector('#ytdl-speed-slider');
      if (slider) slider.value = String(Math.max(0.2, Math.min(6, Math.round(rate * 10) / 10)));
      const muteHint = speedPop.querySelector('#ytdl-speed-mute-hint');
      if (muteHint) muteHint.classList.toggle('ytdl-hidden', rate <= 4.01);
      speedPop.querySelectorAll('.ytdl-preset-pill').forEach((p) => {
        p.classList.toggle('is-active', Math.abs(parseFloat(p.dataset.rate) - rate) < 0.02);
      });
      if (isOpen) positionPopover(speedPop, bar.querySelector('#ytdl-speed-box') || speedVal);
    }

    const loopBtn = bar.querySelector('#ytdl-loop-btn');
    if (loopBtn) {
      loopBtn.classList.toggle('is-active', loopA !== null);
      if (loopActive && loopA !== null && loopB !== null) {
        loopBtn.innerHTML = `${LOOP_SVG}<span>${formatTimeShort(loopA)}–${formatTimeShort(loopB)} ✕</span>`;
      } else if (loopA !== null) {
        loopBtn.innerHTML = `${LOOP_SVG}<span>A ${formatTimeShort(loopA)} → Set B</span>`;
      } else {
        loopBtn.innerHTML = `${LOOP_SVG}<span>A-B Loop</span>`;
      }
    }

    const volBtn = bar.querySelector('#ytdl-vol-btn');
    const pct = Math.round(volumeGainLevel * 100);
    const eqLabels = { flat: '', voice: 'Voice', bass: 'Bass+', night: 'Night' };
    if (volBtn) {
      volBtn.classList.toggle('is-active', volumeGainLevel > 1 || audioEqMode !== 'flat' || openPopover === 'audio');
      const eqTag = eqLabels[audioEqMode] ? ` · ${eqLabels[audioEqMode]}` : '';
      volBtn.innerHTML = `${VOL_SVG}<span>${pct}%${eqTag}</span>`;
    }

    const audioPop = document.getElementById('ytdl-audio-popover');
    if (audioPop) {
      const isOpen = openPopover === 'audio';
      audioPop.classList.toggle('is-open', isOpen);
      const readout = audioPop.querySelector('#ytdl-vol-readout');
      if (readout) readout.textContent = `${pct}%`;
      const slider = audioPop.querySelector('#ytdl-vol-slider');
      if (slider) slider.value = String(pct);
      const limToggle = audioPop.querySelector('#ytdl-limiter-toggle');
      if (limToggle) limToggle.checked = limiterEnabled;
      audioPop.querySelectorAll('.ytdl-vol-preset').forEach((p) => {
        p.classList.toggle('is-active', Number(p.dataset.pct) === pct);
      });
      audioPop.querySelectorAll('.ytdl-eq-pill').forEach((p) => {
        p.classList.toggle('is-active', p.dataset.eq === audioEqMode);
      });
      if (isOpen) positionPopover(audioPop, volBtn);
    }

    const focusBtn = bar.querySelector('#ytdl-focus-btn');
    if (focusBtn) {
      focusBtn.classList.toggle('is-active', focusMode);
    }
  }

  function buildEnhancerBar(videoId) {
    const bar = document.createElement('div');
    bar.id = 'ytdl-enhancer-bar';

    const left = document.createElement('div');
    left.className = 'ytdl-group';

    if (settings.showPageButtons !== false) {
      const mp4Btn = document.createElement('button');
      mp4Btn.type = 'button';
      mp4Btn.className = 'ytdl-btn ytdl-btn--mp4';
      mp4Btn.dataset.ytdlDlBtn = '1';
      mp4Btn.dataset.ytdlFormat = 'mp4';
      mp4Btn.dataset.ytdlVideoId = videoId;
      mp4Btn.title = 'Download YouTube Video (MP4 HD)';
      setDownloadBtnState(mp4Btn, 'idle', 'MP4');
      mp4Btn.addEventListener('click', () => startYouTubeDownload(extractVideoId(), 'mp4', mp4Btn));

      const mp3Btn = document.createElement('button');
      mp3Btn.type = 'button';
      mp3Btn.className = 'ytdl-btn ytdl-btn--mp3';
      mp3Btn.dataset.ytdlDlBtn = '1';
      mp3Btn.dataset.ytdlFormat = 'mp3';
      mp3Btn.dataset.ytdlVideoId = videoId;
      mp3Btn.title = 'Download YouTube Audio (MP3)';
      setDownloadBtnState(mp3Btn, 'idle', 'MP3');
      mp3Btn.addEventListener('click', () => startYouTubeDownload(extractVideoId(), 'mp3', mp3Btn));

      left.appendChild(mp4Btn);
      left.appendChild(mp3Btn);
    }

    const right = document.createElement('div');
    right.className = 'ytdl-group';

    if (settings.ytEnhancerEnabled !== false) {
      ensurePopoverPortals();

      // Speed Control (0.2x - 6.0x, 0.1x steps + portaled slider popover)
      const speedBox = document.createElement('div');
      speedBox.id = 'ytdl-speed-box';
      speedBox.className = 'ytdl-speed-box';
      speedBox.title = 'Playback speed (0.2x – 6.0x, step 0.1x)';

      const minusBtn = document.createElement('button');
      minusBtn.type = 'button';
      minusBtn.className = 'ytdl-btn ytdl-btn--icon-sm';
      minusBtn.textContent = '−';
      minusBtn.title = 'Slower (-0.1x)';
      minusBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const v = getActiveVideoElement();
        if (v) setPlaybackSpeed(v.playbackRate - 0.1);
      });

      const speedVal = document.createElement('button');
      speedVal.type = 'button';
      speedVal.id = 'ytdl-speed-val';
      speedVal.className = 'ytdl-speed-val';
      speedVal.textContent = '1.0x';
      speedVal.title = 'Click for slider & presets (double-click to reset 1.0x)';
      speedVal.addEventListener('click', (e) => {
        e.stopPropagation();
        setOpenPopover('speed');
      });
      speedVal.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        setPlaybackSpeed(1);
        openPopover = null;
        updateEnhancerBarUi();
      });

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'ytdl-btn ytdl-btn--icon-sm';
      plusBtn.textContent = '+';
      plusBtn.title = 'Faster (+0.1x)';
      plusBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const v = getActiveVideoElement();
        if (v) setPlaybackSpeed(v.playbackRate + 0.1);
      });

      speedBox.appendChild(minusBtn);
      speedBox.appendChild(speedVal);
      speedBox.appendChild(plusBtn);
      right.appendChild(speedBox);

      // A-B Loop
      const loopBtn = document.createElement('button');
      loopBtn.type = 'button';
      loopBtn.id = 'ytdl-loop-btn';
      loopBtn.className = 'ytdl-btn';
      loopBtn.title = 'Repeat a section of this video (A → B)';
      loopBtn.innerHTML = `${LOOP_SVG}<span>A-B Loop</span>`;
      loopBtn.addEventListener('click', handleAbLoopClick);
      right.appendChild(loopBtn);

      // Audio Booster + Anti-Clip Limiter + EQ Popover
      const volBtn = document.createElement('button');
      volBtn.type = 'button';
      volBtn.id = 'ytdl-vol-btn';
      volBtn.className = 'ytdl-btn';
      volBtn.title = 'Audio Booster (up to 300%), Anti-Clip Limiter & EQ';
      volBtn.innerHTML = `${VOL_SVG}<span>100%</span>`;
      volBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setOpenPopover('audio');
      });
      right.appendChild(volBtn);

      // Screenshot
      const shotBtn = document.createElement('button');
      shotBtn.type = 'button';
      shotBtn.className = 'ytdl-btn';
      shotBtn.title = 'Save full-resolution video frame as PNG';
      shotBtn.innerHTML = `${CAM_SVG}<span>Snap</span>`;
      shotBtn.addEventListener('click', captureVideoScreenshot);
      right.appendChild(shotBtn);

      // Picture-in-Picture
      const pipBtn = document.createElement('button');
      pipBtn.type = 'button';
      pipBtn.className = 'ytdl-btn';
      pipBtn.title = 'Picture-in-Picture floating player';
      pipBtn.innerHTML = `${PIP_SVG}<span>PiP</span>`;
      pipBtn.addEventListener('click', togglePip);
      right.appendChild(pipBtn);

      // Focus Mode
      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.id = 'ytdl-focus-btn';
      focusBtn.className = 'ytdl-btn';
      focusBtn.title = 'Hide sidebar recommendations & comments';
      focusBtn.innerHTML = `${FOCUS_SVG}<span>Focus</span>`;
      focusBtn.addEventListener('click', toggleFocusMode);
      right.appendChild(focusBtn);
    }

    if (left.childElementCount > 0) bar.appendChild(left);
    if (right.childElementCount > 0) bar.appendChild(right);
    return bar;
  }

  function injectWatchBar(videoId) {
    const shouldShow = settings.showPageButtons !== false || settings.ytEnhancerEnabled !== false;
    const existing = document.getElementById('ytdl-enhancer-bar');
    if (!shouldShow || !videoId || !window.location.pathname.startsWith('/watch')) {
      if (existing) existing.remove();
      return;
    }

    const anchor =
      document.querySelector('ytd-watch-metadata #above-the-fold') ||
      document.querySelector('ytd-watch-metadata') ||
      document.querySelector('#below #above-the-fold');
    if (!anchor) return;

    if (!existing) {
      const bar = buildEnhancerBar(videoId);
      anchor.parentElement.insertBefore(bar, anchor);
    } else {
      existing.querySelectorAll('[data-ytdl-dl-btn]').forEach((b) => {
        if (b.dataset.ytdlVideoId !== videoId) {
          b.dataset.ytdlVideoId = videoId;
          setDownloadBtnState(b, 'idle', b.dataset.ytdlFormat.toUpperCase());
        }
      });
    }

    updateEnhancerBarUi();
    syncDownloadButtons();
  }

  function injectShortsPill(videoId) {
    if (settings.showPageButtons === false || !window.location.pathname.startsWith('/shorts/')) {
      document.querySelectorAll('.ytdl-shorts-pill').forEach((el) => el.remove());
      return;
    }

    const activeReel = document.querySelector('ytd-reel-video-renderer[is-active] #player-container') ||
      document.querySelector('ytd-reel-video-renderer[is-active]');
    if (!activeReel || !videoId) return;

    let pill = activeReel.querySelector(':scope > .ytdl-shorts-pill');
    if (!pill) {
      if (window.getComputedStyle(activeReel).position === 'static') {
        activeReel.style.position = 'relative';
      }
      pill = document.createElement('div');
      pill.className = 'ytdl-shorts-pill';

      const mp4Btn = document.createElement('button');
      mp4Btn.type = 'button';
      mp4Btn.className = 'ytdl-btn ytdl-btn--mp4';
      mp4Btn.dataset.ytdlDlBtn = '1';
      mp4Btn.dataset.ytdlFormat = 'mp4';
      mp4Btn.dataset.ytdlVideoId = videoId;
      setDownloadBtnState(mp4Btn, 'idle', 'MP4');
      mp4Btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        startYouTubeDownload(videoId, 'mp4', mp4Btn);
      });

      const mp3Btn = document.createElement('button');
      mp3Btn.type = 'button';
      mp3Btn.className = 'ytdl-btn ytdl-btn--mp3';
      mp3Btn.dataset.ytdlDlBtn = '1';
      mp3Btn.dataset.ytdlFormat = 'mp3';
      mp3Btn.dataset.ytdlVideoId = videoId;
      setDownloadBtnState(mp3Btn, 'idle', 'MP3');
      mp3Btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        startYouTubeDownload(videoId, 'mp3', mp3Btn);
      });

      pill.appendChild(mp4Btn);
      pill.appendChild(mp3Btn);
      activeReel.appendChild(pill);
    } else {
      pill.querySelectorAll('[data-ytdl-dl-btn]').forEach((b) => {
        b.dataset.ytdlVideoId = videoId;
      });
    }
    syncDownloadButtons();
  }

  // Auto-skip YouTube's "Video paused. Continue watching?" idle dialog
  function checkContinueWatchingDialog() {
    if (settings.ytAutoKeepPlaying === false) return;
    const dialogs = document.querySelectorAll('yt-confirm-dialog-renderer, tp-yt-paper-dialog');
    for (const dlg of dialogs) {
      if (!dlg.offsetParent) continue;
      const text = (dlg.textContent || '').toLowerCase();
      if (
        text.includes('continue watching') ||
        text.includes('video paused') ||
        text.includes('tiếp tục xem') ||
        text.includes('video đã tạm dừng')
      ) {
        const confirmBtn =
          dlg.querySelector('#confirm-button button, #confirm-button, yt-button-renderer#confirm-button');
        if (confirmBtn) {
          confirmBtn.click();
          const v = getActiveVideoElement();
          if (v && v.paused) v.play().catch(() => {});
          showToast('Auto-resumed playback', 'info', 2000);
        }
      }
    }
  }

  function onVideoChanged(newId) {
    currentVideoId = newId;
    lastVideoChangeAt = Date.now();
    loopA = null;
    loopB = null;
    loopActive = false;

    if (newId) {
      requestBridge('INSPECT_PLAYER');
      if (settings.ytAutoMaxQuality !== false) {
        setTimeout(() => requestBridge('SET_MAX_QUALITY', { preferred: 'hd1080' }), 900);
      }
      if (settings.ytRememberSpeed) {
        const targetSpeed = Math.max(0.2, Math.min(6, Number(settings.ytPreferredSpeed) || 1));
        setTimeout(() => setPlaybackSpeed(targetSpeed, false), 400);
        setTimeout(() => setPlaybackSpeed(targetSpeed, false), 1100);
      }
    }
  }

  function scanPage() {
    scanScheduled = false;
    if (maybeRedirectShorts()) return;
    applyHtmlFlags();

    const vid = extractVideoId();
    if (vid && vid !== currentVideoId) {
      onVideoChanged(vid);
    }

    const v = getActiveVideoElement();
    if (v) attachLoopWatcher(v);

    injectWatchBar(vid);
    injectShortsPill(vid);
    checkContinueWatchingDialog();
    handleYouTubeAds();
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => setTimeout(scanPage, 220));
  }

  // Receive playerResponse items from MAIN-world bridge
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== BRIDGE_SOURCE) return;
    if (event.data.type === 'YOUTUBE_ITEMS' && Array.isArray(event.data.items)) {
      for (const item of event.data.items) {
        if (item?.id) localCache.set(item.id, item);
      }
      safeSendMessage({ type: 'CACHE_YOUTUBE_ITEMS', items: event.data.items });
    }
  });

  // Listen to background messages & popup context queries
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return false;

    if (message.type === 'QUEUE_UPDATED') {
      const prevMap = new Map(latestQueue.map((j) => [j.id, j.status]));
      latestQueue = Array.isArray(message.queue) ? message.queue : [];
      syncDownloadButtons();

      for (const job of latestQueue) {
        if (job.platform !== 'youtube') continue;
        const prev = prevMap.get(job.id);
        if (prev && prev !== 'completed' && job.status === 'completed') {
          showToast(`Saved YouTube ${job.formatLabel || 'Media'}: ${job.track?.title || ''}`, 'success', 3400);
        } else if (prev && prev !== 'failed' && job.status === 'failed') {
          showToast(`YouTube download failed: ${job.error || 'Error'}`, 'error', 4500);
        }
      }
      return false;
    }

    if (message.type === 'HISTORY_UPDATED') {
      savedHistory = Array.isArray(message.history) ? message.history : [];
      syncDownloadButtons();
      return false;
    }

    if (message.type === 'SHOW_TOAST') {
      showToast(message.message || '', message.variant || 'info', 3000);
      return false;
    }

    if (message.type === 'SETTINGS_UPDATED') {
      const prevBarFlags = `${settings.showPageButtons}:${settings.ytEnhancerEnabled}`;
      settings = { ...settings, ...(message.settings || {}) };
      const nextBarFlags = `${settings.showPageButtons}:${settings.ytEnhancerEnabled}`;
      if (prevBarFlags !== nextBarFlags) {
        document.getElementById('ytdl-enhancer-bar')?.remove();
      }
      scheduleScan();
      return false;
    }

    if (message.type === 'GET_PAGE_CONTEXT') {
      requestBridge('INSPECT_PLAYER');
      setTimeout(() => {
        const vid = extractVideoId();
        const cachedItem = vid ? localCache.get(vid) || null : null;
        sendResponse({
          platform: 'youtube',
          pageUrl: window.location.href,
          activeVideoId: vid,
          activeVideoUrl: vid ? `https://www.youtube.com/watch?v=${vid}` : '',
          cachedItem,
          domMeta: getDomMeta(vid),
        });
      }, 120);
      return true;
    }

    return false;
  });

  // Initial state hydration
  safeSendMessage({ type: 'GET_STATE' }, (res, err) => {
    if (!err && res?.ok) {
      settings = { ...settings, ...(res.settings || {}) };
      latestQueue = Array.isArray(res.queue) ? res.queue : [];
      savedHistory = Array.isArray(res.history) ? res.history : [];
    }
    scheduleScan();
  });

  // Close/reposition popovers cleanly on outside click, Escape, scroll, or resize
  document.addEventListener('click', () => {
    if (openPopover) {
      openPopover = null;
      updateEnhancerBarUi();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openPopover) {
      openPopover = null;
      updateEnhancerBarUi();
    }
  });
  window.addEventListener(
    'scroll',
    () => {
      if (openPopover) updateEnhancerBarUi();
    },
    { passive: true }
  );
  window.addEventListener('resize', () => {
    if (openPopover) updateEnhancerBarUi();
  });

  window.addEventListener('yt-navigate-finish', () => {
    openPopover = null;
    scheduleScan();
  });
  const observer = new MutationObserver(() => scheduleScan());
  observer.observe(document.documentElement || document.body, {
    childList: true,
    subtree: true,
  });

  // Light periodic checks for idle "Continue watching?" prompt and active video ads
  setInterval(checkContinueWatchingDialog, 4000);
  setInterval(handleYouTubeAds, 350);
})();
