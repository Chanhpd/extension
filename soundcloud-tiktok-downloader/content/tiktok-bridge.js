// MAIN-world passive bridge on tiktok.com
// Extracts signed TikTok video (No-Watermark MP4) & music (MP3) metadata from 3 live sources:
// 1. Page hydration JSON (__UNIVERSAL_DATA_FOR_REHYDRATION__ / SIGI_STATE)
// 2. Passive cloning of TikTok's own /api/ fetch & XHR JSON responses
// 3. Direct React Fiber inspection on rendered <video> cards (works even after extension reload!)

(() => {
  if (window.__TTDL_BRIDGE_INSTALLED__) return;
  window.__TTDL_BRIDGE_INSTALLED__ = true;

  const BRIDGE_SOURCE = 'TTDL_BRIDGE_V1';
  const CONTENT_SOURCE = 'TTDL_CONTENT_V1';

  function cleanUrl(u) {
    if (!u || typeof u !== 'string') return '';
    const s = u.trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function dedupe(arr) {
    const seen = new Set();
    const out = [];
    for (const raw of arr) {
      const u = cleanUrl(raw);
      if (u && !seen.has(u)) {
        seen.add(u);
        out.push(u);
      }
    }
    return out;
  }

  function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || raw.aweme_id || raw.itemId || '');
    if (!id || !/^\d{10,24}$/.test(id)) return null;

    const authorObj = typeof raw.author === 'object' && raw.author ? raw.author : {};
    const uniqueId =
      authorObj.uniqueId ||
      authorObj.unique_id ||
      raw.authorUniqueId ||
      (typeof raw.author === 'string' ? raw.author : '') ||
      'tiktok';
    const nickname = authorObj.nickname || raw.authorName || uniqueId;

    const video = raw.video || {};
    const music = raw.music || {};

    const videoCandidates = [];
    if (Array.isArray(video.bitrateInfo) && video.bitrateInfo.length > 0) {
      const sorted = [...video.bitrateInfo].sort((a, b) => {
        const cA = String(a.CodecType || a.codec_type || '').toLowerCase();
        const cB = String(b.CodecType || b.codec_type || '').toLowerCase();
        const avcA = cA.includes('h264') || cA.includes('avc') ? 1 : 0;
        const avcB = cB.includes('h264') || cB.includes('avc') ? 1 : 0;
        if (avcA !== avcB) return avcB - avcA;
        return (b.Bitrate || b.bitrate || 0) - (a.Bitrate || a.bitrate || 0);
      });
      for (const info of sorted) {
        const list =
          info.PlayAddr?.UrlList ||
          info.playAddr?.urlList ||
          info.play_addr?.url_list ||
          [];
        if (Array.isArray(list)) videoCandidates.push(...list);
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

    const videoUrls = dedupe(videoCandidates);
    const audioUrls = dedupe(audioCandidates);

    const rawImages = raw.imagePost?.images || raw.image_post_info?.images || [];
    const images = Array.isArray(rawImages)
      ? rawImages
          .map((img) => img.imageURL?.urlList?.[0] || img.display_image?.url_list?.[0] || '')
          .filter(Boolean)
      : [];

    if (videoUrls.length === 0 && audioUrls.length === 0 && images.length === 0) return null;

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
    const createTime = Number(raw.createTime || raw.create_time || 0);

    return {
      id,
      platform: 'tiktok',
      kind: 'tiktok_video',
      title: rawDesc ? rawDesc.slice(0, 120) : `TikTok ${id}`,
      artist: nickname || uniqueId,
      username: uniqueId,
      album: music.title || 'TikTok',
      musicTitle: music.title || '',
      musicAuthor: music.authorName || music.author || nickname,
      genre: 'TikTok',
      year: createTime > 0 ? String(new Date(createTime * 1000).getUTCFullYear()) : '',
      duration: durationSec > 10000 ? durationSec : durationSec * 1000,
      width: Number(video.width || 0),
      height: Number(video.height || 0),
      permalinkUrl: `https://www.tiktok.com/@${uniqueId}/${images.length > 0 && videoUrls.length === 0 ? 'photo' : 'video'}/${id}`,
      artworkUrl,
      videoUrls,
      audioUrls,
      isSlideshow: images.length > 0 && videoUrls.length === 0,
      images,
    };
  }

  function extractItems(root) {
    const results = [];
    const seenIds = new Set();
    const visited = new Set();

    function push(obj) {
      if (!obj || typeof obj !== 'object') return;
      if ((obj.id || obj.aweme_id || obj.itemId) && (obj.video || obj.music || obj.imagePost)) {
        const norm = normalizeItem(obj);
        if (norm && !seenIds.has(norm.id)) {
          seenIds.add(norm.id);
          results.push(norm);
        }
      }
    }

    function walk(node, depth) {
      if (!node || typeof node !== 'object' || depth > 7) return;
      if (visited.has(node)) return;
      visited.add(node);

      if (Array.isArray(node)) {
        const lim = Math.min(node.length, 60);
        for (let i = 0; i < lim; i++) walk(node[i], depth + 1);
        return;
      }

      push(node);

      const keys = Object.keys(node);
      const maxKeys = Math.min(keys.length, 80);
      for (let i = 0; i < maxKeys; i++) {
        const k = keys[i];
        if (k === 'window' || k === 'document' || k === 'ownerDocument' || k.startsWith('__react')) {
          continue;
        }
        const val = node[k];
        if (val && typeof val === 'object') {
          walk(val, depth + 1);
        }
      }
    }

    walk(root, 0);
    return results;
  }

  function emitItems(items) {
    if (!items || items.length === 0) return;
    try {
      window.postMessage({ source: BRIDGE_SOURCE, type: 'TIKTOK_ITEMS', items }, '*');
    } catch {
      // ignore
    }
  }

  /**
   * Inspect React Fiber props on every rendered <video> element to pull live itemStruct objects
   * directly from TikTok's React tree (works even on For You feed after extension reload).
   */
  function inspectReactFibers() {
    const found = [];
    const seenIds = new Set();
    const videos = document.querySelectorAll('video');

    for (const v of videos) {
      let el = v;
      for (let up = 0; up < 8 && el && el !== document.body; up++) {
        const fiberKey = Object.keys(el).find(
          (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
        );
        if (fiberKey) {
          let fiber = el[fiberKey];
          for (let hop = 0; hop < 28 && fiber; hop++) {
            const props = fiber.memoizedProps;
            if (props && typeof props === 'object') {
              const candidates = [
                props.data,
                props.item,
                props.itemData,
                props.videoData,
                props.itemStruct,
                props.itemInfo?.itemStruct,
                props.aweme,
                props.awemeInfo,
                props.detail,
                props,
              ];
              for (const c of candidates) {
                const norm = normalizeItem(c);
                if (norm && !seenIds.has(norm.id)) {
                  seenIds.add(norm.id);
                  found.push(norm);
                }
              }
            }
            fiber = fiber.return;
          }
          break;
        }
        el = el.parentElement;
      }
    }

    if (found.length > 0) emitItems(found);
  }

  function scanHydrationScripts() {
    const ids = ['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE', '__NEXT_DATA__'];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || !el.textContent) continue;
      try {
        const data = JSON.parse(el.textContent);
        emitItems(extractItems(data));
      } catch {
        // ignore parse errors
      }
    }
    inspectReactFibers();
  }

  function isTikTokDataEndpoint(url) {
    if (!url || typeof url !== 'string') return false;
    return /\/(api|node|aweme)\//i.test(url);
  }

  // Passive fetch observer
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      const promise = originalFetch.apply(this, args);
      if (isTikTokDataEndpoint(reqUrl)) {
        promise
          .then((res) => {
            if (!res || !res.ok) return;
            const ct = (res.headers?.get('content-type') || '').toLowerCase();
            if (ct && !ct.includes('json') && !ct.includes('text/plain')) return;
            res
              .clone()
              .json()
              .then((json) => emitItems(extractItems(json)))
              .catch(() => {});
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  // Passive XHR observer
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__ttdlUrl = typeof url === 'string' ? url : '';
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (isTikTokDataEndpoint(this.__ttdlUrl)) {
      this.addEventListener('load', () => {
        try {
          if (this.status >= 200 && this.status < 300 && this.responseText) {
            const firstChar = this.responseText.trim()[0];
            if (firstChar === '{' || firstChar === '[') {
              const json = JSON.parse(this.responseText);
              emitItems(extractItems(json));
            }
          }
        } catch {
          // ignore
        }
      });
    }
    return origSend.apply(this, args);
  };

  // Allow isolated content script to trigger on-demand React Fiber inspection
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== CONTENT_SOURCE) return;
    if (event.data.type === 'INSPECT_DOM') {
      scanHydrationScripts();
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanHydrationScripts, { once: true });
  } else {
    scanHydrationScripts();
  }
  window.addEventListener('load', () => setTimeout(scanHydrationScripts, 800), { once: true });
})();
