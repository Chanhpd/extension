// Content script for soundcloud.com & m.soundcloud.com
// Injects native-feeling Download buttons on tracks, playlists, track lists, and the playbar,
// keeps them synced with live download progress, and reports page/playbar context to the popup.

(() => {
  if (window.__SCDL_CONTENT_INITIALIZED__) return;
  window.__SCDL_CONTENT_INITIALIZED__ = true;

  let showPageButtons = true;
  let latestQueue = [];
  let savedHistory = [];
  let scanScheduled = false;

  const DOWNLOAD_SVG = `<svg class="scdl-btn__icon" viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/></svg>`;
  const SPINNER_SVG = `<svg class="scdl-btn__icon scdl-spin" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke-opacity="0.25"/><path d="M21 12a9 9 0 0 0-9-9"/></svg>`;
  const CHECK_SVG = `<svg class="scdl-btn__icon" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>`;
  const RETRY_SVG = `<svg class="scdl-btn__icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`;

  function normalizeTrackUrl(href) {
    if (!href) return '';
    try {
      const u = new URL(href, window.location.origin);
      if (!u.hostname.endsWith('soundcloud.com')) return '';
      u.hostname = 'soundcloud.com';
      const keep = ['secret_token'];
      const next = new URLSearchParams();
      for (const k of keep) {
        if (u.searchParams.has(k)) next.set(k, u.searchParams.get(k));
      }
      u.search = next.toString() ? `?${next.toString()}` : '';
      u.hash = '';
      return u.toString();
    } catch {
      return '';
    }
  }

  function isTrackOrPlaylistPath(urlStr) {
    try {
      const u = new URL(urlStr);
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length < 2) return false;
      const reserved = new Set([
        'discover',
        'feed',
        'stream',
        'library',
        'you',
        'search',
        'charts',
        'upload',
        'messages',
        'notifications',
        'settings',
        'pages',
        'terms-of-use',
        'stations',
        'people',
        'tags',
      ]);
      return !reserved.has(parts[0].toLowerCase());
    } catch {
      return false;
    }
  }

  function isPlaylistUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      return u.pathname.includes('/sets/');
    } catch {
      return false;
    }
  }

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
    let container = document.getElementById('scdl-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'scdl-toast-container';
      document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `scdl-toast scdl-toast--${variant}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      setTimeout(() => toast.remove(), 260);
    }, duration);
  }

  function createDownloadButton({ url, label = 'Download', variant = 'default', iconOnly = false }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'scdl-btn';
    if (variant === 'medium') btn.classList.add('scdl-btn--medium');
    if (variant === 'compact') btn.classList.add('scdl-btn--compact');
    if (iconOnly) btn.classList.add('scdl-btn--icon');

    btn.dataset.scdlUrl = url;
    btn.dataset.scdlBaseLabel = label;
    btn.dataset.scdlIconOnly = iconOnly ? '1' : '0';
    btn.title = iconOnly ? `${label} with SoundCloud Downloader Pro` : label;

    const progressEl = document.createElement('span');
    progressEl.className = 'scdl-btn__progress';

    const contentEl = document.createElement('span');
    contentEl.className = 'scdl-btn__content';
    contentEl.innerHTML = iconOnly ? DOWNLOAD_SVG : `${DOWNLOAD_SVG}<span>${label}</span>`;

    btn.appendChild(progressEl);
    btn.appendChild(contentEl);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const targetUrl = btn.dataset.scdlUrl;
      if (!targetUrl) {
        showToast('Could not detect track URL.', 'error');
        return;
      }
      triggerDownload(targetUrl, btn);
    });

    syncButtonWithQueue(btn);
    return btn;
  }

  function triggerDownload(url, btn) {
    // Immediate optimistic busy feedback
    setButtonVisual(btn, { state: 'busy', text: 'Starting...', progress: 4 });

    safeSendMessage({ type: 'ENQUEUE_DOWNLOAD', url }, (res, err) => {
      if (err) {
        setButtonVisual(btn, { state: 'error', text: 'Retry', progress: 0 });
        showToast('Extension reloaded — please refresh the tab.', 'error');
        return;
      }
      if (!res?.ok) {
        setButtonVisual(btn, { state: 'error', text: 'Retry', progress: 0 });
        showToast(res?.error || 'Failed to start download.', 'error', 4200);
        return;
      }
      if (res.kind === 'playlist') {
        const count = res.jobs?.length || 0;
        showToast(`Queued ${count} tracks from "${res.title || 'Playlist'}"`, 'info', 3800);
        setButtonVisual(btn, { state: 'done', text: `Queued (${count})`, progress: 100 });
      } else {
        const title = res.jobs?.[0]?.track?.title || res.job?.track?.title || 'Track';
        showToast(`Downloading: ${title}`, 'info', 2500);
      }
    });
  }

  function setButtonVisual(btn, { state, text, progress = 0, tooltip = '' }) {
    btn.classList.remove('is-busy', 'is-done', 'is-error');
    const iconOnly = btn.dataset.scdlIconOnly === '1';
    const baseLabel = btn.dataset.scdlBaseLabel || 'Download';
    const progressEl = btn.querySelector('.scdl-btn__progress');
    const contentEl = btn.querySelector('.scdl-btn__content');

    if (progressEl) {
      progressEl.style.width = `${Math.max(0, Math.min(100, progress))}%`;
    }

    let iconSvg = DOWNLOAD_SVG;
    let label = text || baseLabel;

    if (state === 'busy') {
      btn.classList.add('is-busy');
      iconSvg = SPINNER_SVG;
    } else if (state === 'done') {
      btn.classList.add('is-done');
      iconSvg = CHECK_SVG;
    } else if (state === 'error') {
      btn.classList.add('is-error');
      iconSvg = RETRY_SVG;
    }

    if (tooltip) btn.title = tooltip;
    if (contentEl) {
      contentEl.innerHTML = iconOnly ? iconSvg : `${iconSvg}<span>${label}</span>`;
    }
  }

  function isSavedInHistory(url) {
    if (!url || !savedHistory.length) return null;
    return (
      savedHistory.find(
        (h) =>
          (h.platform === 'soundcloud' || !h.platform) &&
          normalizeTrackUrl(h.permalinkUrl) === url
      ) || null
    );
  }

  function syncButtonWithQueue(btn) {
    const url = normalizeTrackUrl(btn.dataset.scdlUrl);
    if (!url) return;

    const job = latestQueue.find(
      (j) =>
        normalizeTrackUrl(j.url) === url ||
        normalizeTrackUrl(j.track?.permalinkUrl) === url
    );
    if (!job) {
      const hist = isSavedInHistory(url);
      if (hist) {
        setButtonVisual(btn, {
          state: 'done',
          text: 'Saved',
          progress: 100,
          tooltip: `Already saved (${hist.formatLabel || 'Audio'}) — click to download again`,
        });
      } else if (btn.classList.contains('is-done')) {
        setButtonVisual(btn, {
          state: 'idle',
          text: btn.dataset.scdlBaseLabel || 'Download',
          progress: 0,
        });
      }
      return;
    }

    if (job.status === 'queued') {
      setButtonVisual(btn, { state: 'busy', text: 'Queued', progress: 0, tooltip: 'Waiting in download queue' });
    } else if (job.status === 'resolving') {
      setButtonVisual(btn, { state: 'busy', text: 'Resolving...', progress: 5, tooltip: 'Fetching audio stream...' });
    } else if (job.status === 'downloading') {
      const pct = Math.max(1, Math.min(99, job.progress || 0));
      setButtonVisual(btn, { state: 'busy', text: `${pct}%`, progress: pct, tooltip: `Downloading (${pct}%)` });
    } else if (job.status === 'completed') {
      setButtonVisual(btn, {
        state: 'done',
        text: 'Saved',
        progress: 100,
        tooltip: `Saved: ${job.filename || job.track?.title || 'Audio'}`,
      });
    } else if (job.status === 'failed') {
      setButtonVisual(btn, {
        state: 'error',
        text: 'Retry',
        progress: 0,
        tooltip: job.error || 'Download failed — click to retry',
      });
    } else if (job.status === 'cancelled') {
      setButtonVisual(btn, {
        state: 'idle',
        text: btn.dataset.scdlBaseLabel || 'Download',
        progress: 0,
      });
    }
  }

  function syncAllButtons() {
    document.querySelectorAll('.scdl-btn').forEach((btn) => syncButtonWithQueue(btn));
  }

  function removeAllInjectedButtons() {
    document.querySelectorAll('.scdl-btn').forEach((el) => el.remove());
  }

  /**
   * Extract the SoundCloud URL associated with a track card or page container.
   */
  function extractUrlFromContainer(container) {
    if (!container) return '';
    const linkSelectors = [
      'a.soundTitle__title',
      'a.trackItem__trackTitle',
      'a.compactTrackListItem__trackTitle',
      'a.playableTile__heading',
      'a[href*="/sets/"]',
      'a.sc-link-primary[href^="/"]',
    ];

    for (const sel of linkSelectors) {
      const a = container.querySelector(sel);
      if (a && a.getAttribute('href')) {
        const normalized = normalizeTrackUrl(a.getAttribute('href'));
        if (isTrackOrPlaylistPath(normalized)) return normalized;
      }
    }
    return '';
  }

  /**
   * Detect the currently playing track from the persistent bottom playbar OR active playing card.
   */
  function getPlayingTrackInfo() {
    // 1. Check persistent bottom playbar links (filter for actual track paths, skip artist profile links)
    const playbarSelectors = [
      '.playbackSoundBadge__titleLink',
      '.playbackSoundBadge a[href^="/"]',
      '.playControls__soundBadge a[href^="/"]',
      '.playControls a[href^="/"]',
    ];
    for (const sel of playbarSelectors) {
      const links = document.querySelectorAll(sel);
      for (const link of links) {
        const url = normalizeTrackUrl(link.getAttribute('href'));
        if (isTrackOrPlaylistPath(url)) {
          const title =
            link.getAttribute('title') ||
            link.textContent?.trim() ||
            'Currently Playing';
          return { url, title };
        }
      }
    }

    // 2. Fallback: find whichever track card/tile currently shows a Pause button (e.g. /you/likes grid)
    const pauseBtn =
      document.querySelector('.playableTile .sc-button-pause, .sound .sc-button-pause') ||
      document.querySelector('button[aria-label="Pause" i], button[title="Pause" i]');
    if (pauseBtn) {
      const card = pauseBtn.closest('.playableTile, .sound, .soundList__item, .trackItem, .searchItem');
      if (card) {
        const cardUrl = extractUrlFromContainer(card);
        if (cardUrl) {
          const titleEl = card.querySelector(
            'a.playableTile__heading, a.soundTitle__title, a.trackItem__trackTitle'
          );
          return {
            url: cardUrl,
            title: titleEl?.textContent?.trim() || 'Currently Playing',
          };
        }
      }
    }

    return null;
  }

  /**
   * Scan DOM and inject Download buttons where appropriate.
   */
  function scanAndInject() {
    scanScheduled = false;
    if (!showPageButtons) {
      removeAllInjectedButtons();
      return;
    }

    const currentUrl = normalizeTrackUrl(window.location.href);

    // 1. Single Track or Playlist Page main engagement toolbar
    const listenActions = document.querySelectorAll(
      '.listenEngagement__actions .sc-button-group, .listenEngagement__footer .sc-button-group'
    );
    listenActions.forEach((group) => {
      if (group.querySelector('.scdl-btn')) return;
      if (!isTrackOrPlaylistPath(currentUrl)) return;
      const isSet = isPlaylistUrl(currentUrl);
      const btn = createDownloadButton({
        url: currentUrl,
        label: isSet ? 'Download Playlist' : 'Download',
        variant: 'medium',
      });
      group.appendChild(btn);
    });

    // 2. Feed / Profile / Search / Likes sound cards
    const soundCards = document.querySelectorAll('.sound, .soundList__item, .searchItem');
    soundCards.forEach((card) => {
      const group =
        card.querySelector('.soundActions .sc-button-group') ||
        card.querySelector('.sound__footer .sc-button-group');
      if (!group || group.querySelector('.scdl-btn')) return;

      const cardUrl = extractUrlFromContainer(card) || (isTrackOrPlaylistPath(currentUrl) ? currentUrl : '');
      if (!cardUrl) return;

      const isSet = isPlaylistUrl(cardUrl);
      const btn = createDownloadButton({
        url: cardUrl,
        label: isSet ? 'Download Set' : 'Download',
        variant: 'default',
      });
      group.appendChild(btn);
    });

    // 3. Playlist / Album individual track rows
    const trackRows = document.querySelectorAll('.trackItem, .compactTrackListItem');
    trackRows.forEach((row) => {
      const actions =
        row.querySelector('.trackItem__actions .sc-button-group') ||
        row.querySelector('.trackItem__actions') ||
        row.querySelector('.compactTrackListItem__actions');
      if (!actions || actions.querySelector('.scdl-btn')) return;

      const rowUrl = extractUrlFromContainer(row);
      if (!rowUrl) return;

      const btn = createDownloadButton({
        url: rowUrl,
        label: 'DL',
        variant: 'compact',
      });
      actions.appendChild(btn);
    });

    // 3b. Likes / Discover / Library grid tiles (.playableTile)
    const tiles = document.querySelectorAll('.playableTile');
    tiles.forEach((tile) => {
      const actions = tile.querySelector('.playableTile__actions');
      if (!actions || actions.querySelector('.scdl-btn')) return;

      const tileUrl = extractUrlFromContainer(tile);
      if (!tileUrl) return;

      const btn = createDownloadButton({
        url: tileUrl,
        label: 'DL',
        variant: 'compact',
      });
      actions.appendChild(btn);
    });

    // 4. Persistent Bottom Playbar button (always tracks what is currently playing!)
    const playbarActions = document.querySelector('.playbackSoundBadge__actions');
    if (playbarActions) {
      const playing = getPlayingTrackInfo();
      let playbarBtn = playbarActions.querySelector('.scdl-btn--playbar');
      if (playing) {
        if (!playbarBtn) {
          playbarBtn = createDownloadButton({
            url: playing.url,
            label: `Download "${playing.title}"`,
            iconOnly: true,
          });
          playbarBtn.classList.add('scdl-btn--playbar');
          playbarActions.appendChild(playbarBtn);
        } else if (playbarBtn.dataset.scdlUrl !== playing.url) {
          playbarBtn.dataset.scdlUrl = playing.url;
          playbarBtn.dataset.scdlBaseLabel = `Download "${playing.title}"`;
          setButtonVisual(playbarBtn, {
            state: 'idle',
            tooltip: `Download "${playing.title}"`,
            progress: 0,
          });
          syncButtonWithQueue(playbarBtn);
        }
      } else if (playbarBtn) {
        playbarBtn.remove();
      }
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      setTimeout(scanAndInject, 120);
    });
  }

  // Listen to updates from background & popup queries
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return false;

    if (message.type === 'QUEUE_UPDATED') {
      const prevMap = new Map(latestQueue.map((j) => [j.id, j.status]));
      latestQueue = Array.isArray(message.queue) ? message.queue : [];
      syncAllButtons();

      // Toast on newly completed or failed downloads initiated on this tab
      for (const job of latestQueue) {
        const prev = prevMap.get(job.id);
        if (prev && prev !== 'completed' && job.status === 'completed') {
          showToast(`Saved: ${job.track?.title || 'Audio'} (${job.formatLabel || 'Audio'})`, 'success', 3400);
        } else if (prev && prev !== 'failed' && job.status === 'failed') {
          showToast(`Failed: ${job.error || 'Download error'}`, 'error', 4500);
        }
      }
      return false;
    }

    if (message.type === 'HISTORY_UPDATED') {
      savedHistory = Array.isArray(message.history) ? message.history : [];
      syncAllButtons();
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
      const playing = getPlayingTrackInfo();
      sendResponse({
        pageUrl: normalizeTrackUrl(window.location.href),
        playingTrackUrl: playing?.url || '',
        playingTrackTitle: playing?.title || '',
      });
      return false;
    }

    return false;
  });

  // Initial hydration from background state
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

  // Observe dynamic SPA updates across SoundCloud
  const observer = new MutationObserver(() => scheduleScan());
  observer.observe(document.documentElement || document.body, {
    childList: true,
    subtree: true,
  });

  // Also watch SPA URL changes cleanly
  let lastHref = window.location.href;
  setInterval(() => {
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      // Remove stale hero engagement button so it re-binds to the new URL
      document.querySelectorAll('.listenEngagement__actions .scdl-btn, .listenEngagement__footer .scdl-btn').forEach((b) => b.remove());
      scheduleScan();
    }
  }, 700);
})();
