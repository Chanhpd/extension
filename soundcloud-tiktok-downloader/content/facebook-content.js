// Isolated-world content script for facebook.com
// - Receives intercepted Facebook video/Reel metadata (SSR JSON + GraphQL + React Fiber) from facebook-bridge.js
// - Injects clean MP4 (HD) + MP3 download pill buttons onto Facebook video players (Feed, Reels, Watch, Groups)
// - Reports active/visible Facebook video + metadata to the Popup

(() => {
  if (window.__FBDL_CONTENT_INITIALIZED__) return;
  window.__FBDL_CONTENT_INITIALIZED__ = true;

  const BRIDGE_SOURCE = 'FBDL_BRIDGE_V1';
  const CONTENT_SOURCE = 'FBDL_CONTENT_V1';
  const localCache = new Map(); // videoId -> normalized Facebook video item
  let showPageButtons = true;
  let latestQueue = [];
  let savedHistory = [];
  let scanScheduled = false;

  const DOWNLOAD_SVG = `<svg class="fbdl-btn__icon" viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/></svg>`;
  const MUSIC_SVG = `<svg class="fbdl-btn__icon" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  const SPINNER_SVG = `<svg class="fbdl-btn__icon fbdl-spin" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke-opacity="0.25"/><path d="M21 12a9 9 0 0 0-9-9"/></svg>`;
  const CHECK_SVG = `<svg class="fbdl-btn__icon" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>`;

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

  function showToast(message, variant = 'info', duration = 3400) {
    let container = document.getElementById('fbdl-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'fbdl-toast-container';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = `fbdl-toast fbdl-toast--${variant}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.transition = 'opacity 0.22s ease, transform 0.22s ease';
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      setTimeout(() => toast.remove(), 240);
    }, duration);
  }

  function requestBridgeInspect() {
    try {
      window.postMessage({ source: CONTENT_SOURCE, type: 'INSPECT_DOM' }, '*');
    } catch {
      // ignore
    }
  }

  function extractVideoIdFromUrl(str) {
    if (!str || typeof str !== 'string') return '';
    const patterns = [
      /\/reels?\/(\d{6,22})/i,
      /\/videos\/(?:[^/?#]+\/)?(\d{6,22})/i,
      /[?&]v=(\d{6,22})/i,
      /[?&]video_id=(\d{6,22})/i,
    ];
    for (const re of patterns) {
      const m = str.match(re);
      if (m) return m[1];
    }
    return '';
  }

  function mergeCachedItem(prev, next) {
    if (!prev) return next;
    const dedupe = (a = [], b = []) => Array.from(new Set([...b, ...a].filter(Boolean)));
    const mergeStreams = (a = [], b = []) => {
      const seen = new Set();
      const out = [];
      for (const s of [...b, ...a]) {
        if (s?.url && !seen.has(s.url)) {
          seen.add(s.url);
          out.push(s);
        }
      }
      return out;
    };
    return {
      ...prev,
      ...next,
      title:
        next.title && !/^Facebook Video\b/i.test(next.title)
          ? next.title
          : prev.title || next.title,
      artist:
        next.artist && next.artist !== 'Facebook'
          ? next.artist
          : prev.artist || next.artist || 'Facebook',
      artworkUrl: next.artworkUrl || prev.artworkUrl || '',
      permalinkUrl: next.permalinkUrl || prev.permalinkUrl || '',
      hdUrls: dedupe(prev.hdUrls, next.hdUrls),
      sdUrls: dedupe(prev.sdUrls, next.sdUrls),
      dashVideoStreams: mergeStreams(prev.dashVideoStreams, next.dashVideoStreams).sort((a, b) => {
        const aOk = a.isAvcMp4 === true ? 1 : 0;
        const bOk = b.isAvcMp4 === true ? 1 : 0;
        if (aOk !== bOk) return bOk - aOk;
        return Math.max(b.height || 0, b.width || 0) - Math.max(a.height || 0, a.width || 0);
      }),
      dashAudioStreams: mergeStreams(prev.dashAudioStreams, next.dashAudioStreams),
    };
  }

  /**
   * Identify Facebook video ID, permalink, caption, author, thumbnail, and cached streams for a <video> element.
   */
  function identifyVideoElement(videoEl) {
    if (!videoEl) return null;

    let videoId = videoEl.dataset?.fbdlVideoId || '';
    let permalinkUrl = '';
    let artist = '';
    let title = '';
    let artworkUrl = videoEl.getAttribute('poster') || '';

    const rawSrc =
      videoEl.currentSrc ||
      videoEl.getAttribute('src') ||
      videoEl.querySelector('source')?.getAttribute('src') ||
      '';
    const fallbackVideoUrl = /^https?:\/\//i.test(rawSrc) ? rawSrc : '';

    // Walk up ancestors to discover link, author name, caption, and thumbnail
    let node = videoEl;
    for (let depth = 0; depth < 16 && node && node !== document.body; depth++) {
      if (node.querySelector) {
        if (!permalinkUrl) {
          const link = node.querySelector(
            'a[href*="/videos/"], a[href*="/reel/"], a[href*="/watch/?v="], a[href*="/watch?v="]'
          );
          if (link) {
            const href = link.getAttribute('href') || '';
            const idFromLink = extractVideoIdFromUrl(href);
            if (idFromLink) {
              videoId = videoId || idFromLink;
              try {
                const abs = new URL(href, window.location.origin);
                abs.hash = '';
                permalinkUrl = abs.toString();
              } catch {
                // ignore
              }
            }
          }
        }
        if (!artist) {
          const headingLink = node.querySelector('h2 a, h3 a, h4 a, strong a[role="link"]');
          const txt = headingLink?.textContent?.trim();
          if (txt && txt.length >= 2 && txt.length <= 80) {
            artist = txt;
          }
        }
        if (!title) {
          const msgEl = node.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]');
          const txt = msgEl?.textContent?.replace(/\s+/g, ' ').trim();
          if (txt && txt.length >= 3) {
            title = txt.slice(0, 140);
          }
        }
        if (!artworkUrl) {
          const img = node.querySelector('img[src*="fbcdn.net"]');
          if (img && img.src && (img.naturalWidth === 0 || img.naturalWidth >= 150)) {
            artworkUrl = img.src;
          }
        }
      }
      if (videoId && permalinkUrl && artist && title) break;
      node = node.parentElement;
    }

    // Check current page URL when viewing a dedicated Reel / Watch / Video page
    const pageVideoId = extractVideoIdFromUrl(window.location.href);
    if (!videoId && pageVideoId) {
      videoId = pageVideoId;
      permalinkUrl = window.location.href;
    }

    const cachedItem = videoId ? localCache.get(videoId) || null : null;
    if (cachedItem) {
      if (!permalinkUrl) permalinkUrl = cachedItem.permalinkUrl;
      if (!artist || artist === 'Facebook') artist = cachedItem.artist || artist;
      if (!title) title = cachedItem.title || '';
      if (!artworkUrl) artworkUrl = cachedItem.artworkUrl || '';
    }

    if (videoId && !permalinkUrl) {
      permalinkUrl = `https://www.facebook.com/watch/?v=${videoId}`;
    }

    return {
      videoId,
      permalinkUrl,
      fallbackVideoUrl,
      cachedItem,
      domMeta: {
        title,
        artist: artist || 'Facebook',
        artworkUrl,
      },
    };
  }

  function findAnchorContainer(videoEl) {
    let candidate = videoEl.parentElement;
    for (let i = 0; i < 4 && candidate && candidate !== document.body; i++) {
      const rect = candidate.getBoundingClientRect();
      if (rect.width >= 160 && rect.height >= 140) {
        const style = window.getComputedStyle(candidate);
        if (style.position === 'relative' || style.position === 'absolute') {
          return candidate;
        }
      }
      candidate = candidate.parentElement;
    }
    const parent = videoEl.parentElement;
    if (parent && window.getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative';
    }
    return parent;
  }

  function setBtnState(btn, state, labelText) {
    btn.classList.remove('is-busy', 'is-done', 'is-error');
    const fmt = btn.dataset.fbdlFormat;
    let icon = fmt === 'mp3' ? MUSIC_SVG : DOWNLOAD_SVG;
    let text = labelText || (fmt === 'mp3' ? 'MP3' : 'MP4');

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

  function startFacebookDownload(videoEl, format, btn) {
    requestBridgeInspect();
    setBtnState(btn, 'busy', '...');

    setTimeout(() => {
      const info = identifyVideoElement(videoEl);
      const targetUrl = info?.permalinkUrl || window.location.href;
      if (!info || (!info.cachedItem && !targetUrl && !info.fallbackVideoUrl)) {
        setBtnState(btn, 'error', 'Retry');
        showToast('Could not detect this Facebook video yet — play it for 1 second and retry.', 'error');
        return;
      }

      const payload = {
        type: 'ENQUEUE_DOWNLOAD',
        formatOverride: format === 'mp3' ? 'mp3' : 'mp4_hd',
        fallbackVideoUrl: info.fallbackVideoUrl,
        domMeta: info.domMeta,
      };

      if (info.cachedItem) {
        payload.track = info.cachedItem;
      } else {
        payload.url = targetUrl;
      }

      safeSendMessage(payload, (res, err) => {
        if (err) {
          setBtnState(btn, 'error', 'Retry');
          showToast('Extension updated — refresh this Facebook tab.', 'error');
          return;
        }
        if (!res?.ok) {
          setBtnState(btn, 'error', 'Retry');
          showToast(res?.error || `Failed to download Facebook ${format.toUpperCase()}.`, 'error', 4500);
          return;
        }
        showToast(`Downloading Facebook ${format.toUpperCase()}...`, 'info', 2400);
      });
    }, 120);
  }

  function createPill(videoEl, info) {
    const pill = document.createElement('div');
    pill.className = 'fbdl-pill';
    pill.dataset.fbdlVideoId = info?.videoId || '';

    const mp4Btn = document.createElement('button');
    mp4Btn.type = 'button';
    mp4Btn.className = 'fbdl-btn fbdl-btn--mp4';
    mp4Btn.dataset.fbdlFormat = 'mp4';
    mp4Btn.title = 'Download Facebook Video (HD MP4)';
    setBtnState(mp4Btn, 'idle', 'MP4');

    const mp3Btn = document.createElement('button');
    mp3Btn.type = 'button';
    mp3Btn.className = 'fbdl-btn fbdl-btn--mp3';
    mp3Btn.dataset.fbdlFormat = 'mp3';
    mp3Btn.title = 'Download Facebook Audio (MP3)';
    setBtnState(mp3Btn, 'idle', 'MP3');

    const stopEvents = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    pill.addEventListener('click', stopEvents);
    pill.addEventListener('mousedown', (e) => e.stopPropagation());
    pill.addEventListener('pointerdown', (e) => e.stopPropagation());

    mp4Btn.addEventListener('click', (e) => {
      stopEvents(e);
      startFacebookDownload(videoEl, 'mp4', mp4Btn);
    });
    mp3Btn.addEventListener('click', (e) => {
      stopEvents(e);
      startFacebookDownload(videoEl, 'mp3', mp3Btn);
    });

    pill.appendChild(mp4Btn);
    pill.appendChild(mp3Btn);
    return pill;
  }

  function isSavedInHistory(videoId, fmt) {
    if (!videoId || !savedHistory.length) return null;
    return (
      savedHistory.find((h) => {
        if (h.platform !== 'facebook') return false;
        if (String(h.trackId || '') !== videoId) return false;
        const hKey = (h.formatKey || h.formatLabel || '').toLowerCase();
        return fmt === 'mp3' ? hKey === 'mp3' : hKey !== 'mp3';
      }) || null
    );
  }

  function syncPillsWithQueue() {
    document.querySelectorAll('.fbdl-pill').forEach((pill) => {
      const videoId = pill.dataset.fbdlVideoId;
      if (!videoId) return;
      pill.querySelectorAll('.fbdl-btn').forEach((btn) => {
        const fmt = btn.dataset.fbdlFormat;
        const job = latestQueue.find((j) => {
          if (j.platform !== 'facebook') return false;
          if (String(j.track?.id || '') !== videoId) return false;
          const jobFmt = (j.formatOverride || 'mp4_hd').toLowerCase();
          return fmt === 'mp3' ? jobFmt === 'mp3' : jobFmt !== 'mp3';
        });
        if (!job) {
          const hist = isSavedInHistory(videoId, fmt);
          if (hist) {
            setBtnState(btn, 'done', fmt.toUpperCase());
            btn.title = `Already saved (${hist.formatLabel || fmt.toUpperCase()}) — click to download again`;
          } else if (btn.classList.contains('is-done')) {
            setBtnState(btn, 'idle', fmt.toUpperCase());
            btn.title =
              fmt === 'mp3'
                ? 'Download Facebook Audio (MP3)'
                : 'Download Facebook Video (HD MP4)';
          }
          return;
        }
        if (job.status === 'queued' || job.status === 'resolving') {
          setBtnState(btn, 'busy', '...');
        } else if (job.status === 'downloading') {
          setBtnState(btn, 'busy', `${job.progress || 0}%`);
        } else if (job.status === 'completed') {
          setBtnState(btn, 'done', fmt.toUpperCase());
        } else if (job.status === 'failed') {
          setBtnState(btn, 'error', 'Retry');
        } else if (job.status === 'cancelled') {
          setBtnState(btn, 'idle', fmt.toUpperCase());
        }
      });
    });
  }

  function removeAllPills() {
    document.querySelectorAll('.fbdl-pill').forEach((el) => el.remove());
  }

  function scanVideos() {
    scanScheduled = false;
    if (!showPageButtons) {
      removeAllPills();
      return;
    }

    requestBridgeInspect();

    const videos = document.querySelectorAll('video');
    videos.forEach((videoEl) => {
      const rect = videoEl.getBoundingClientRect();
      if (rect.width < 160 || rect.height < 140) return;

      const anchor = findAnchorContainer(videoEl);
      if (!anchor) return;

      const info = identifyVideoElement(videoEl);
      let pill = anchor.querySelector(':scope > .fbdl-pill');
      if (!pill) {
        pill = createPill(videoEl, info);
        anchor.appendChild(pill);
      } else if (info?.videoId && pill.dataset.fbdlVideoId !== info.videoId) {
        pill.dataset.fbdlVideoId = info.videoId;
        pill.querySelectorAll('.fbdl-btn').forEach((b) =>
          setBtnState(b, 'idle', b.dataset.fbdlFormat.toUpperCase())
        );
      }
    });

    syncPillsWithQueue();
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => setTimeout(scanVideos, 250));
  }

  function getActiveViewportVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    const vh = window.innerHeight || 800;
    let best = null;
    let bestScore = -1;

    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width < 150 || r.height < 130) continue;
      const visibleHeight = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const ratio = visibleHeight / Math.max(1, r.height);
      const score = ratio * 100 + (!v.paused ? 60 : 0);
      if (score > bestScore && ratio > 0.3) {
        bestScore = score;
        best = v;
      }
    }

    return best ? identifyVideoElement(best) : null;
  }

  // Receive extracted Facebook video metadata from MAIN-world bridge
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== BRIDGE_SOURCE) return;
    if (event.data.type === 'FACEBOOK_ITEMS' && Array.isArray(event.data.items)) {
      for (const item of event.data.items) {
        if (item?.id) {
          localCache.set(item.id, mergeCachedItem(localCache.get(item.id), item));
        }
      }
      safeSendMessage({ type: 'CACHE_FACEBOOK_ITEMS', items: event.data.items });
    }
  });

  // Listen to background queue updates & popup context queries
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return false;

    if (message.type === 'QUEUE_UPDATED') {
      const prevMap = new Map(latestQueue.map((j) => [j.id, j.status]));
      latestQueue = Array.isArray(message.queue) ? message.queue : [];
      syncPillsWithQueue();

      for (const job of latestQueue) {
        if (job.platform !== 'facebook') continue;
        const prev = prevMap.get(job.id);
        if (prev && prev !== 'completed' && job.status === 'completed') {
          showToast(
            `Saved Facebook ${job.formatLabel || 'Media'}: ${job.track?.title || ''}`,
            'success',
            3400
          );
        } else if (prev && prev !== 'failed' && job.status === 'failed') {
          showToast(`Facebook download failed: ${job.error || 'Error'}`, 'error', 4500);
        }
      }
      return false;
    }

    if (message.type === 'HISTORY_UPDATED') {
      savedHistory = Array.isArray(message.history) ? message.history : [];
      syncPillsWithQueue();
      return false;
    }

    if (message.type === 'SHOW_TOAST') {
      showToast(message.message || '', message.variant || 'info', 3000);
      return false;
    }

    if (message.type === 'SETTINGS_UPDATED') {
      showPageButtons = message.settings?.showPageButtons !== false;
      scheduleScan();
      return false;
    }

    if (message.type === 'GET_PAGE_CONTEXT') {
      requestBridgeInspect();
      setTimeout(() => {
        const active = getActiveViewportVideo();
        sendResponse({
          platform: 'facebook',
          pageUrl: window.location.href,
          activeVideoUrl: active?.permalinkUrl || '',
          activeVideoId: active?.videoId || '',
          fallbackVideoUrl: active?.fallbackVideoUrl || '',
          cachedItem: active?.cachedItem || null,
          domMeta: active?.domMeta || null,
        });
      }, 140);
      return true;
    }

    return false;
  });

  safeSendMessage({ type: 'GET_STATE' }, (res, err) => {
    if (err || !res?.ok) {
      scheduleScan();
      return;
    }
    showPageButtons = res.settings?.showPageButtons !== false;
    latestQueue = Array.isArray(res.queue) ? res.queue : [];
    savedHistory = Array.isArray(res.history) ? res.history : [];
    scheduleScan();
  });

  const observer = new MutationObserver(() => scheduleScan());
  observer.observe(document.documentElement || document.body, {
    childList: true,
    subtree: true,
  });

  window.addEventListener('scroll', () => scheduleScan(), { passive: true });
})();
