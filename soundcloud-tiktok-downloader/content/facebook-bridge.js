// MAIN-world passive bridge on facebook.com
// Extracts Facebook Video & Reel HD/SD MP4 + DASH streams & metadata from 3 live sources:
// 1. SSR Relay <script type="application/json" data-sjs> payloads
// 2. Passive cloning of Facebook's own /api/graphql/ fetch & XHR responses (including NDJSON & `for (;;);`)
// 3. Direct React Fiber inspection on rendered <video> elements (works on Feed, Watch, Reels & Groups)

(() => {
  if (window.__FBDL_BRIDGE_INSTALLED__) return;
  window.__FBDL_BRIDGE_INSTALLED__ = true;

  const BRIDGE_SOURCE = 'FBDL_BRIDGE_V1';
  const CONTENT_SOURCE = 'FBDL_CONTENT_V1';

  function cleanUrl(u) {
    if (!u || typeof u !== 'string') return '';
    const s = u.trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function dedupe(arr) {
    const seen = new Set();
    const out = [];
    for (const raw of arr || []) {
      const u = cleanUrl(raw);
      if (u && !seen.has(u)) {
        seen.add(u);
        out.push(u);
      }
    }
    return out;
  }

  function unescapeXml(str) {
    if (!str || typeof str !== 'string') return '';
    return str
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'");
  }

  function stripByteRange(rawUrl) {
    const u = cleanUrl(rawUrl);
    if (!u) return '';
    try {
      const p = new URL(u);
      p.searchParams.delete('bytestart');
      p.searchParams.delete('byteend');
      return p.toString();
    } catch {
      return u;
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

  function decodeEfgParam(rawUrl) {
    try {
      const p = new URL(rawUrl);
      const efg = p.searchParams.get('efg');
      if (!efg) return null;
      return JSON.parse(atob(efg.replace(/-/g, '+').replace(/_/g, '/')));
    } catch {
      return null;
    }
  }

  function classifyVideoCodec(codecs, url) {
    const c = String(codecs || '').toLowerCase();
    if (c.startsWith('vp09') || c.startsWith('vp9') || c.startsWith('vp08') || c.startsWith('vp8')) return 'vp9';
    if (c.startsWith('av01') || c.startsWith('av1')) return 'av1';
    if (c.startsWith('avc') || c.includes('h264')) return 'h264';
    if (c.startsWith('hvc1') || c.startsWith('hev1') || c.includes('hevc') || c.includes('h265')) return 'hevc';
    const tag = String(decodeEfgParam(url)?.vencode_tag || '').toLowerCase();
    if (tag) {
      if (tag.includes('vp9') || tag.includes('vp09') || tag.includes('vp8')) return 'vp9';
      if (tag.includes('av01') || tag.includes('av1')) return 'av1';
      if (tag.includes('hevc') || tag.includes('h265') || tag.includes('hvc1')) return 'hevc';
      if (
        tag.includes('h264') ||
        tag.includes('avc') ||
        tag.includes('baseline') ||
        tag.includes('main') ||
        tag.includes('high') ||
        tag.includes('progressive')
      ) {
        return 'h264';
      }
    }
    return 'unknown';
  }

  function sortDashVideos(list) {
    return [...list].sort((a, b) => {
      const aCompat = a.isAvcMp4 === true ? 1 : 0;
      const bCompat = b.isAvcMp4 === true ? 1 : 0;
      if (aCompat !== bCompat) return bCompat - aCompat;
      const dA = Math.max(a.height || 0, a.width || 0);
      const dB = Math.max(b.height || 0, b.width || 0);
      if (dA !== dB) return dB - dA;
      return (b.bandwidth || 0) - (a.bandwidth || 0);
    });
  }

  function sortDashAudios(list) {
    return [...list].sort((a, b) => {
      const aMp4 = a.isMp4 !== false ? 1 : 0;
      const bMp4 = b.isMp4 !== false ? 1 : 0;
      if (aMp4 !== bMp4) return bMp4 - aMp4;
      return (b.bandwidth || 0) - (a.bandwidth || 0);
    });
  }

  function parseDashXml(xml) {
    const videoStreams = [];
    const audioStreams = [];
    if (!xml || typeof xml !== 'string' || !xml.includes('<Representation')) {
      return { videoStreams, audioStreams };
    }

    const getAttr = (tag, name) => {
      const m = tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'));
      return m ? unescapeXml(m[1]) : '';
    };

    const adaptRe = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi;
    let am;
    while ((am = adaptRe.exec(xml)) !== null) {
      const adaptAttrs = am[1] || '';
      const adaptBody = am[2] || '';
      const adaptMime = getAttr(adaptAttrs, 'mimeType').toLowerCase();
      const adaptType = getAttr(adaptAttrs, 'contentType').toLowerCase();
      const adaptCodecs = getAttr(adaptAttrs, 'codecs').toLowerCase();

      const repRe = /<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/gi;
      let rm;
      while ((rm = repRe.exec(adaptBody)) !== null) {
        const repAttrs = rm[1] || '';
        const repBody = rm[2] || '';
        const baseMatch = repBody.match(/<BaseURL[^>]*>([\s\S]*?)<\/BaseURL>/i);
        if (!baseMatch || !baseMatch[1]) continue;

        const url = stripByteRange(unescapeXml(baseMatch[1].trim()));
        if (!url) continue;

        const mime = (getAttr(repAttrs, 'mimeType') || adaptMime).toLowerCase();
        const codecs = (getAttr(repAttrs, 'codecs') || adaptCodecs).toLowerCase();
        const width = parseInt(getAttr(repAttrs, 'width') || '0', 10) || 0;
        const height = parseInt(getAttr(repAttrs, 'height') || '0', 10) || 0;
        const bandwidth = parseInt(getAttr(repAttrs, 'bandwidth') || '0', 10) || 0;
        const qualityLabel =
          getAttr(repAttrs, 'FBQualityLabel') ||
          getAttr(repAttrs, 'FBQualityClass') ||
          (height > 0 ? `${height}p` : '');

        const isAudio =
          adaptType === 'audio' ||
          mime.startsWith('audio/') ||
          codecs.startsWith('mp4a') ||
          codecs.includes('opus');
        const isVideo =
          !isAudio &&
          (adaptType === 'video' || mime.startsWith('video/') || width > 0 || height > 0);

        if (isAudio) {
          audioStreams.push({
            url,
            mime,
            codecs,
            bandwidth,
            isMp4: mime.includes('mp4') || codecs.startsWith('mp4a'),
          });
        } else if (isVideo) {
          const codec = classifyVideoCodec(codecs, url);
          videoStreams.push({
            url,
            mime,
            codecs,
            codec,
            width,
            height,
            bandwidth,
            qualityLabel,
            isAvcMp4: (mime.includes('mp4') || !mime) && (codec === 'h264' || codec === 'hevc'),
          });
        }
      }
    }

    return {
      videoStreams: sortDashVideos(videoStreams),
      audioStreams: sortDashAudios(audioStreams),
    };
  }

  function extractText(val) {
    if (!val) return '';
    if (typeof val === 'string') return val.replace(/\s+/g, ' ').trim();
    if (typeof val === 'object' && typeof val.text === 'string') {
      return val.text.replace(/\s+/g, ' ').trim();
    }
    return '';
  }

  function extractItems(root) {
    const byId = new Map();
    const visited = new Set();

    function upsert(item) {
      if (!item || !item.id) return;
      const prev = byId.get(item.id);
      if (!prev) {
        byId.set(item.id, item);
        return;
      }
      const mergeStreamList = (a = [], b = []) => {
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
      byId.set(item.id, {
        ...prev,
        ...item,
        title:
          item.title && !/^Facebook Video\b/i.test(item.title)
            ? item.title
            : prev.title || item.title,
        artist:
          item.artist && item.artist !== 'Facebook'
            ? item.artist
            : prev.artist || item.artist || 'Facebook',
        artworkUrl: item.artworkUrl || prev.artworkUrl || '',
        permalinkUrl: item.permalinkUrl || prev.permalinkUrl || '',
        duration: item.duration || prev.duration || 0,
        width: Math.max(item.width || 0, prev.width || 0),
        height: Math.max(item.height || 0, prev.height || 0),
        hdUrls: dedupe([...(item.hdUrls || []), ...(prev.hdUrls || [])]),
        sdUrls: dedupe([...(item.sdUrls || []), ...(prev.sdUrls || [])]),
        dashVideoStreams: sortDashVideos(mergeStreamList(prev.dashVideoStreams, item.dashVideoStreams)),
        dashAudioStreams: sortDashAudios(mergeStreamList(prev.dashAudioStreams, item.dashAudioStreams)),
      });
    }

    function inspect(obj, ctx) {
      const hdCandidates = [];
      const sdCandidates = [];
      const dashVideoStreams = [];
      const dashAudioStreams = [];

      const delivery =
        obj.videoDeliveryResponseFragment?.videoDeliveryResponseResult ||
        obj.videoDeliveryResponseResult ||
        obj.video_delivery_legacy_fields ||
        null;

      if (delivery && typeof delivery === 'object') {
        if (Array.isArray(delivery.progressive_urls)) {
          for (const entry of delivery.progressive_urls) {
            const u = cleanUrl(entry?.progressive_url);
            if (!u) continue;
            const q = String(entry?.metadata?.quality || '').toUpperCase();
            if (q === 'HD') hdCandidates.push(u);
            else sdCandidates.push(u);
          }
        }
        if (Array.isArray(delivery.dash_manifests)) {
          for (const m of delivery.dash_manifests) {
            if (typeof m?.manifest_xml === 'string') {
              const parsed = parseDashXml(m.manifest_xml);
              dashVideoStreams.push(...parsed.videoStreams);
              dashAudioStreams.push(...parsed.audioStreams);
            }
          }
        }
        if (typeof delivery.browser_native_hd_url === 'string') hdCandidates.push(delivery.browser_native_hd_url);
        if (typeof delivery.browser_native_sd_url === 'string') sdCandidates.push(delivery.browser_native_sd_url);
        if (typeof delivery.dash_manifest_xml_string === 'string') {
          const parsed = parseDashXml(delivery.dash_manifest_xml_string);
          dashVideoStreams.push(...parsed.videoStreams);
          dashAudioStreams.push(...parsed.audioStreams);
        }
      }

      if (typeof obj.browser_native_hd_url === 'string') hdCandidates.push(obj.browser_native_hd_url);
      if (typeof obj.playable_url_quality_hd === 'string') hdCandidates.push(obj.playable_url_quality_hd);
      if (typeof obj.hd_src_no_ratelimit === 'string') hdCandidates.push(obj.hd_src_no_ratelimit);
      if (typeof obj.hd_src === 'string') hdCandidates.push(obj.hd_src);

      if (typeof obj.browser_native_sd_url === 'string') sdCandidates.push(obj.browser_native_sd_url);
      if (typeof obj.playable_url === 'string') sdCandidates.push(obj.playable_url);
      if (typeof obj.sd_src_no_ratelimit === 'string') sdCandidates.push(obj.sd_src_no_ratelimit);
      if (typeof obj.sd_src === 'string') sdCandidates.push(obj.sd_src);

      if (typeof obj.dash_manifest === 'string') {
        const parsed = parseDashXml(obj.dash_manifest);
        dashVideoStreams.push(...parsed.videoStreams);
        dashAudioStreams.push(...parsed.audioStreams);
      }
      if (typeof obj.dash_manifest_xml_string === 'string') {
        const parsed = parseDashXml(obj.dash_manifest_xml_string);
        dashVideoStreams.push(...parsed.videoStreams);
        dashAudioStreams.push(...parsed.audioStreams);
      }

      const hdUrls = dedupe(hdCandidates);
      const sdUrls = dedupe(sdCandidates);

      if (
        hdUrls.length === 0 &&
        sdUrls.length === 0 &&
        dashVideoStreams.length === 0 &&
        dashAudioStreams.length === 0
      ) {
        return;
      }

      const rawId = String(
        obj.id ||
          obj.video_id ||
          obj.videoId ||
          obj.videoID ||
          ctx.videoId ||
          extractVideoIdFromUrl(obj.permalink_url || ctx.permalinkUrl || '') ||
          ''
      );
      if (!/^\d{6,22}$/.test(rawId)) return;

      const title =
        extractText(obj.savable_title) ||
        extractText(obj.title) ||
        extractText(obj.name) ||
        extractText(obj.savable_description) ||
        extractText(obj.message) ||
        ctx.title ||
        `Facebook Video ${rawId}`;

      const artist =
        extractText(obj.owner?.name) ||
        extractText(obj.video_owner?.name) ||
        extractText(obj.author?.name) ||
        ctx.artist ||
        'Facebook';

      const artworkUrl =
        cleanUrl(obj.preferred_thumbnail?.image?.uri) ||
        cleanUrl(obj.thumbnailImage?.uri) ||
        cleanUrl(obj.previewImage?.uri) ||
        cleanUrl(obj.first_frame_thumbnail) ||
        ctx.artworkUrl ||
        '';

      const durationMs =
        Number(obj.playable_duration_in_ms || 0) ||
        Number(obj.length_in_second || obj.duration || 0) * 1000;

      const maxDashHeight = dashVideoStreams.reduce((mx, s) => Math.max(mx, s.height || 0), 0);
      const width = Number(obj.original_width || obj.width || 0);
      const height = Math.max(Number(obj.original_height || obj.height || 0), maxDashHeight);

      const permalinkUrl =
        cleanUrl(obj.permalink_url) ||
        cleanUrl(obj.url) ||
        ctx.permalinkUrl ||
        `https://www.facebook.com/watch/?v=${rawId}`;

      const publishTime = Number(obj.publish_time || obj.creation_time || 0);

      upsert({
        id: rawId,
        platform: 'facebook',
        kind: 'facebook_video',
        title: title.slice(0, 140),
        artist,
        album: 'Facebook',
        genre: 'Facebook',
        year:
          publishTime > 0
            ? String(new Date(publishTime * 1000).getUTCFullYear())
            : String(new Date().getFullYear()),
        duration: durationMs,
        width,
        height,
        permalinkUrl,
        artworkUrl,
        hdUrls,
        sdUrls,
        dashVideoStreams: sortDashVideos(dashVideoStreams),
        dashAudioStreams: sortDashAudios(dashAudioStreams),
      });
    }

    function nextContext(node, ctx) {
      let { title, artist, permalinkUrl, artworkUrl, videoId } = ctx;
      const msg =
        extractText(node.message) ||
        extractText(node.creation_story?.message) ||
        extractText(node.savable_description) ||
        extractText(node.title);
      if (msg && (!title || title.length < 4)) title = msg;

      const actor =
        extractText(node.actors?.[0]?.name) ||
        extractText(node.owner?.name) ||
        extractText(node.video_owner?.name) ||
        extractText(node.creation_story?.actors?.[0]?.name);
      if (actor) artist = actor;

      const link = cleanUrl(node.permalink_url) || cleanUrl(node.wwwURL);
      if (link && link.includes('facebook.com')) {
        permalinkUrl = link;
        const vid = extractVideoIdFromUrl(link);
        if (vid) videoId = vid;
      }

      const thumb =
        cleanUrl(node.preferred_thumbnail?.image?.uri) ||
        cleanUrl(node.thumbnailImage?.uri);
      if (thumb) artworkUrl = thumb;

      if (typeof node.id === 'string' && /^\d{6,22}$/.test(node.id) && (node.__typename === 'Video' || node.is_playable)) {
        videoId = node.id;
      }

      return { title, artist, permalinkUrl, artworkUrl, videoId };
    }

    function walk(node, depth, ctx) {
      if (!node || typeof node !== 'object' || depth > 13) return;
      if (visited.has(node)) return;
      visited.add(node);

      if (Array.isArray(node)) {
        const lim = Math.min(node.length, 80);
        for (let i = 0; i < lim; i++) walk(node[i], depth + 1, ctx);
        return;
      }

      const nCtx = nextContext(node, ctx);
      inspect(node, nCtx);

      const keys = Object.keys(node);
      const maxKeys = Math.min(keys.length, 90);
      for (let i = 0; i < maxKeys; i++) {
        const k = keys[i];
        if (
          k === 'window' ||
          k === 'document' ||
          k === 'ownerDocument' ||
          k.startsWith('__react')
        ) {
          continue;
        }
        const val = node[k];
        if (val && typeof val === 'object') {
          walk(val, depth + 1, nCtx);
        }
      }
    }

    walk(root, 0, { title: '', artist: '', permalinkUrl: '', artworkUrl: '', videoId: '' });
    return Array.from(byId.values());
  }

  function emitItems(items) {
    if (!items || items.length === 0) return;
    try {
      window.postMessage({ source: BRIDGE_SOURCE, type: 'FACEBOOK_ITEMS', items }, '*');
    } catch {
      // ignore
    }
  }

  function parseFacebookTextPayload(text) {
    if (!text || typeof text !== 'string') return;
    if (
      !text.includes('playable_url') &&
      !text.includes('browser_native_') &&
      !text.includes('progressive_url') &&
      !text.includes('dash_manifest') &&
      !text.includes('manifest_xml') &&
      !text.includes('hd_src') &&
      !text.includes('sd_src')
    ) {
      return;
    }

    const cleaned = text.replace(/^for\s*\(\s*;\s*;\s*\)\s*;\s*/, '').trim();
    const lines = cleaned.split(/\r?\n/);
    const allItems = [];

    for (const line of lines) {
      const t = line.trim();
      if (!t || (t[0] !== '{' && t[0] !== '[')) continue;
      try {
        const json = JSON.parse(t);
        const items = extractItems(json);
        if (items.length > 0) allItems.push(...items);
      } catch {
        // ignore non-JSON line
      }
    }

    if (allItems.length > 0) emitItems(allItems);
  }

  /**
   * Inspect React Fiber props on rendered <video> elements to extract live Facebook video metadata
   * AND map each <video> element's videoId onto a data attribute so the isolated content script knows exactly which video it is!
   */
  function inspectReactFibers() {
    const found = [];
    const seenIds = new Set();
    const videos = document.querySelectorAll('video');

    for (const v of videos) {
      let detectedId = '';
      let el = v;
      for (let up = 0; up < 10 && el && el !== document.body; up++) {
        const fiberKey = Object.keys(el).find(
          (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
        );
        if (fiberKey) {
          let fiber = el[fiberKey];
          for (let hop = 0; hop < 36 && fiber; hop++) {
            const props = fiber.memoizedProps;
            if (props && typeof props === 'object') {
              const directId =
                props.videoID ||
                props.videoId ||
                props.video?.id ||
                props.media?.id ||
                props.videoData?.id ||
                props.coreVideoPlayerMetaData?.videoFBID ||
                props.implementations?.[0]?.data?.videoFBID ||
                '';
              if (!detectedId && /^\d{6,22}$/.test(String(directId))) {
                detectedId = String(directId);
              }

              const candidates = [
                props.video,
                props.videoData,
                props.media,
                props.story,
                props.attachment,
                props.coreVideoPlayerMetaData,
                props.implementations?.[0]?.data,
              ];
              for (const c of candidates) {
                if (!c || typeof c !== 'object') continue;
                const items = extractItems(c);
                for (const item of items) {
                  if (!detectedId && item.id) detectedId = item.id;
                  if (!seenIds.has(item.id)) {
                    seenIds.add(item.id);
                    found.push(item);
                  }
                }
              }
            }
            fiber = fiber.return;
          }
          break;
        }
        el = el.parentElement;
      }

      if (detectedId) {
        try {
          v.dataset.fbdlVideoId = detectedId;
        } catch {
          // ignore
        }
      }
    }

    if (found.length > 0) emitItems(found);
  }

  function scanEmbeddedScripts() {
    const scripts = document.querySelectorAll('script[type="application/json"]');
    for (const s of scripts) {
      if (s.dataset.fbdlScanned === '1') continue;
      const txt = s.textContent;
      if (!txt || txt.length < 40) continue;
      s.dataset.fbdlScanned = '1';
      parseFacebookTextPayload(txt);
    }
    inspectReactFibers();
  }

  function isFacebookApiUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /\/(?:api\/graphql|graphql|video\/|ajax\/)/i.test(url);
  }

  // Passive fetch observer
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      const promise = origFetch.apply(this, args);
      if (isFacebookApiUrl(reqUrl)) {
        promise
          .then((res) => {
            if (!res || !res.ok) return;
            res
              .clone()
              .text()
              .then((text) => parseFacebookTextPayload(text))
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
    this.__fbdlUrl = typeof url === 'string' ? url : '';
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (isFacebookApiUrl(this.__fbdlUrl)) {
      this.addEventListener('load', () => {
        try {
          if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
            parseFacebookTextPayload(this.responseText);
          }
        } catch {
          // ignore
        }
      });
    }
    return origSend.apply(this, args);
  };

  // On-demand React Fiber + SSR script re-scan triggered by isolated content script
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== CONTENT_SOURCE) return;
    if (event.data.type === 'INSPECT_DOM') {
      scanEmbeddedScripts();
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanEmbeddedScripts, { once: true });
  } else {
    scanEmbeddedScripts();
  }
  window.addEventListener('load', () => setTimeout(scanEmbeddedScripts, 900), { once: true });
})();
