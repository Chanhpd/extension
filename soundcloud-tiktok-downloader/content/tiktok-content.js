// Isolated-world content script for tiktok.com
// - Receives intercepted TikTok item metadata (hydration + API + React Fiber) from tiktok-bridge.js
// - Injects clean MP4 (No-Watermark) + MP3 download pill buttons onto TikTok video players
// - Reports active/visible TikTok video + real @username + caption to the Popup

(() => {
  if (window.__TTDL_CONTENT_INITIALIZED__) return;
  window.__TTDL_CONTENT_INITIALIZED__ = true;

  const BRIDGE_SOURCE = 'TTDL_BRIDGE_V1';
  const CONTENT_SOURCE = 'TTDL_CONTENT_V1';
  const localCache = new Map(); // videoId -> normalized TikTok item
  let showPageButtons = true;
  let latestQueue = [];
  let savedHistory = [];
  let scanScheduled = false;

  const DOWNLOAD_SVG = `<svg class="ttdl-btn__icon" viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/></svg>`;
  const MUSIC_SVG = `<svg class="ttdl-btn__icon" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  const SPINNER_SVG = `<svg class="ttdl-btn__icon ttdl-spin" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke-opacity="0.25"/><path d="M21 12a9 9 0 0 0-9-9"/></svg>`;
  const CHECK_SVG = `<svg class="ttdl-btn__icon" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>`;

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
    let container = document.getElementById('ttdl-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'ttdl-toast-container';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = `ttdl-toast ttdl-toast--${variant}`;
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

  function extractIdFromText(str) {
    if (!str || typeof str !== 'string') return '';
    const m1 = str.match(/\/(?:video|photo|v)\/(\d{15,22})/);
    if (m1) return m1[1];
    const m2 = str.match(/xgwrapper-\d+-(\d{15,22})/);
    if (m2) return m2[1];
    return '';
  }

  /**
   * Determine the TikTok video ID, real @username, caption, permalink URL, and direct <video src>.
   */
  function identifyVideoElement(videoEl) {
    if (!videoEl) return null;

    let videoId = '';
    let permalinkUrl = '';
    let username = '';
    let title = '';
    let artworkUrl = videoEl.getAttribute('poster') || '';

    const rawSrc =
      videoEl.currentSrc ||
      videoEl.getAttribute('src') ||
      videoEl.querySelector('source')?.getAttribute('src') ||
      '';
    const fallbackVideoUrl = /^https?:\/\//i.test(rawSrc) ? rawSrc : '';

    // Walk up ancestors for xgwrapper ID, video link, real @username, caption, and cover
    let node = videoEl;
    for (let depth = 0; depth < 14 && node && node !== document.body; depth++) {
      if (!videoId && node.id) {
        const idHit = extractIdFromText(node.id);
        if (idHit) videoId = idHit;
      }
      if (!videoId && node.dataset?.itemId && /^\d{15,22}$/.test(node.dataset.itemId)) {
        videoId = node.dataset.itemId;
      }
      if (node.querySelector) {
        if (!permalinkUrl) {
          const link = node.querySelector('a[href*="/video/"], a[href*="/photo/"]');
          if (link) {
            const href = link.getAttribute('href') || '';
            const idFromLink = extractIdFromText(href);
            if (idFromLink) {
              videoId = videoId || idFromLink;
              try {
                permalinkUrl = new URL(href, window.location.origin).toString().split('?')[0];
              } catch {
                // ignore
              }
            }
          }
        }
        if (!username) {
          const authorLink =
            node.querySelector('a[data-e2e="video-author-uniqueid"], a[data-e2e="browse-username"], a[href^="/@"]');
          if (authorLink) {
            const href = authorLink.getAttribute('href') || '';
            const m = href.match(/\/@([a-zA-Z0-9._]+)/);
            if (m) username = m[1];
          }
        }
        if (!title) {
          const descEl = node.querySelector('[data-e2e="video-desc"], [data-e2e="browse-video-desc"]');
          if (descEl && descEl.textContent?.trim()) {
            title = descEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 120);
          }
        }
        if (!artworkUrl) {
          const img = node.querySelector('img[src*="tiktokcdn"], img[src*="ibytedtos"]');
          if (img && img.src) artworkUrl = img.src;
        }
      }
      if (videoId && permalinkUrl && username) break;
      node = node.parentElement;
    }

    // Check page URL if on a single video page
    const pageVideoId = extractIdFromText(window.location.href);
    if (!videoId && pageVideoId) {
      videoId = pageVideoId;
      permalinkUrl = window.location.href.split('?')[0];
    }

    // Match fallbackVideoUrl against local cache if still unknown
    if (!videoId && fallbackVideoUrl) {
      for (const item of localCache.values()) {
        if (item.videoUrls?.some((u) => u === fallbackVideoUrl)) {
          videoId = item.id;
          permalinkUrl = item.permalinkUrl;
          break;
        }
      }
    }

    const cachedItem = videoId ? localCache.get(videoId) || null : null;
    if (cachedItem) {
      if (!permalinkUrl) permalinkUrl = cachedItem.permalinkUrl;
      if (!username) username = cachedItem.username || '';
      if (!title) title = cachedItem.title || '';
      if (!artworkUrl) artworkUrl = cachedItem.artworkUrl || '';
    }

    if (videoId && !permalinkUrl) {
      const handle = username || 'tiktok';
      permalinkUrl = `https://www.tiktok.com/@${handle}/video/${videoId}`;
    }

    return {
      videoId,
      permalinkUrl,
      fallbackVideoUrl,
      cachedItem,
      domMeta: {
        title,
        artist: username || 'TikTok',
        username,
        artworkUrl,
      },
    };
  }

  function findAnchorContainer(videoEl) {
    let candidate = videoEl.parentElement;
    for (let i = 0; i < 4 && candidate && candidate !== document.body; i++) {
      const rect = candidate.getBoundingClientRect();
      if (rect.width >= 180 && rect.height >= 200) {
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
    const fmt = btn.dataset.ttdlFormat;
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

  function startTikTokDownload(videoEl, format, btn) {
    // Trigger fresh React Fiber inspection right before reading
    requestBridgeInspect();
    setBtnState(btn, 'busy', '...');

    setTimeout(() => {
      const info = identifyVideoElement(videoEl);
      if (!info || (!info.cachedItem && !info.permalinkUrl && !info.fallbackVideoUrl)) {
        setBtnState(btn, 'error', 'Retry');
        showToast('Could not detect TikTok video yet — wait a moment or open the video page.', 'error');
        return;
      }

      const payload = {
        type: 'ENQUEUE_DOWNLOAD',
        formatOverride: format,
        fallbackVideoUrl: info.fallbackVideoUrl,
        domMeta: info.domMeta,
      };

      if (info.cachedItem) {
        payload.track = info.cachedItem;
      } else {
        payload.url = info.permalinkUrl;
      }

      safeSendMessage(payload, (res, err) => {
        if (err) {
          setBtnState(btn, 'error', 'Retry');
          showToast('Extension updated — refresh this TikTok tab.', 'error');
          return;
        }
        if (!res?.ok) {
          setBtnState(btn, 'error', 'Retry');
          showToast(res?.error || `Failed to download TikTok ${format.toUpperCase()}.`, 'error', 4500);
          return;
        }
        showToast(`Downloading TikTok ${format.toUpperCase()}...`, 'info', 2400);
      });
    }, 100);
  }

  function createPill(videoEl, info) {
    const pill = document.createElement('div');
    pill.className = 'ttdl-pill';
    pill.dataset.ttdlVideoId = info?.videoId || '';

    const mp4Btn = document.createElement('button');
    mp4Btn.type = 'button';
    mp4Btn.className = 'ttdl-btn ttdl-btn--mp4';
    mp4Btn.dataset.ttdlFormat = 'mp4';
    mp4Btn.title = 'Download TikTok Video (MP4 No-Watermark)';
    setBtnState(mp4Btn, 'idle', 'MP4');

    const mp3Btn = document.createElement('button');
    mp3Btn.type = 'button';
    mp3Btn.className = 'ttdl-btn ttdl-btn--mp3';
    mp3Btn.dataset.ttdlFormat = 'mp3';
    mp3Btn.title = 'Download TikTok Audio (MP3)';
    setBtnState(mp3Btn, 'idle', 'MP3');

    const stopEvents = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    pill.addEventListener('click', stopEvents);
    pill.addEventListener('mousedown', (e) => e.stopPropagation());

    mp4Btn.addEventListener('click', (e) => {
      stopEvents(e);
      startTikTokDownload(videoEl, 'mp4', mp4Btn);
    });
    mp3Btn.addEventListener('click', (e) => {
      stopEvents(e);
      startTikTokDownload(videoEl, 'mp3', mp3Btn);
    });

    pill.appendChild(mp4Btn);
    pill.appendChild(mp3Btn);
    return pill;
  }

  function isSavedInHistory(videoId, fmt) {
    if (!videoId || !savedHistory.length) return null;
    return (
      savedHistory.find((h) => {
        if (h.platform !== 'tiktok') return false;
        if (String(h.trackId || '') !== videoId) return false;
        const hKey = (h.formatKey || h.formatLabel || '').toLowerCase();
        if (fmt === 'mp3') return hKey === 'mp3';
        return hKey === 'mp4' || hKey === 'zip' || hKey.includes('mp4');
      }) || null
    );
  }

  function syncPillsWithQueue() {
    document.querySelectorAll('.ttdl-pill').forEach((pill) => {
      const videoId = pill.dataset.ttdlVideoId;
      if (!videoId) return;
      pill.querySelectorAll('.ttdl-btn').forEach((btn) => {
        const fmt = btn.dataset.ttdlFormat;
        const job = latestQueue.find(
          (j) =>
            j.platform === 'tiktok' &&
            String(j.track?.id || '') === videoId &&
            (j.formatOverride || 'mp4').toLowerCase() === fmt
        );
        if (!job) {
          const hist = isSavedInHistory(videoId, fmt);
          if (hist) {
            setBtnState(btn, 'done', fmt.toUpperCase());
            btn.title = `Already saved (${hist.formatLabel || fmt.toUpperCase()}) — click to download again`;
          } else if (btn.classList.contains('is-done')) {
            setBtnState(btn, 'idle', fmt.toUpperCase());
            btn.title =
              fmt === 'mp3'
                ? 'Download TikTok Audio (MP3)'
                : 'Download TikTok Video (MP4 No-Watermark)';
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
    document.querySelectorAll('.ttdl-pill').forEach((el) => el.remove());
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
      if (rect.width < 150 || rect.height < 180) return;

      const anchor = findAnchorContainer(videoEl);
      if (!anchor) return;

      const info = identifyVideoElement(videoEl);
      let pill = anchor.querySelector(':scope > .ttdl-pill');
      if (!pill) {
        pill = createPill(videoEl, info);
        anchor.appendChild(pill);
      } else if (info?.videoId && pill.dataset.ttdlVideoId !== info.videoId) {
        pill.dataset.ttdlVideoId = info.videoId;
        pill.querySelectorAll('.ttdl-btn').forEach((b) =>
          setBtnState(b, 'idle', b.dataset.ttdlFormat.toUpperCase())
        );
      }
    });

    syncPillsWithQueue();
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => setTimeout(scanVideos, 200));
  }

  function getActiveViewportVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    const vh = window.innerHeight || 800;
    let best = null;
    let bestScore = -1;

    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width < 140 || r.height < 160) continue;
      const visibleHeight = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const ratio = visibleHeight / Math.max(1, r.height);
      const score = ratio * 100 + (!v.paused ? 50 : 0);
      if (score > bestScore && ratio > 0.35) {
        bestScore = score;
        best = v;
      }
    }

    return best ? identifyVideoElement(best) : null;
  }

  // Receive items from MAIN-world bridge
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== BRIDGE_SOURCE) return;
    if (event.data.type === 'TIKTOK_ITEMS' && Array.isArray(event.data.items)) {
      for (const item of event.data.items) {
        if (item?.id) localCache.set(item.id, item);
      }
      safeSendMessage({ type: 'CACHE_TIKTOK_ITEMS', items: event.data.items });
    }
  });

  // Listen to background updates & popup context queries
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return false;

    if (message.type === 'QUEUE_UPDATED') {
      const prevMap = new Map(latestQueue.map((j) => [j.id, j.status]));
      latestQueue = Array.isArray(message.queue) ? message.queue : [];
      syncPillsWithQueue();

      for (const job of latestQueue) {
        if (job.platform !== 'tiktok') continue;
        const prev = prevMap.get(job.id);
        if (prev && prev !== 'completed' && job.status === 'completed') {
          showToast(`Saved TikTok ${job.formatLabel || 'Media'}: ${job.track?.title || ''}`, 'success', 3400);
        } else if (prev && prev !== 'failed' && job.status === 'failed') {
          showToast(`TikTok download failed: ${job.error || 'Error'}`, 'error', 4500);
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
      // Trigger React Fiber inspection first, wait briefly so localCache gets populated
      requestBridgeInspect();
      setTimeout(() => {
        const active = getActiveViewportVideo();
        const pageUrl = window.location.href.split('?')[0];
        const pageId = extractIdFromText(pageUrl);
        const pageCached = !active?.cachedItem && pageId ? localCache.get(pageId) || null : null;
        sendResponse({
          platform: 'tiktok',
          pageUrl,
          activeVideoUrl: active?.permalinkUrl || (pageId ? pageUrl : ''),
          activeVideoId: active?.videoId || pageId || '',
          fallbackVideoUrl: active?.fallbackVideoUrl || '',
          cachedItem: active?.cachedItem || pageCached,
          domMeta: active?.domMeta || null,
        });
      }, 120);
      return true; // keep async response channel open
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
