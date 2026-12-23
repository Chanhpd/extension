// Facebook Video & Reels Resolver
// Multi-layer extraction for HD/SD MP4 + MP3 Audio:
// 1. Live Facebook page cache (SSR data-sjs JSON + /api/graphql observer + React Fiber via facebook-bridge.js)
// 2. Direct Facebook page fetch (with browser session cookies -> supports public, Reels, Watch, and logged-in private/group videos)
// 3. Embed/mobile fallback fetch when desktop HTML omits media URLs
// 4. Live webRequest-captured fbcdn.net progressive / DASH video+audio stream fallback

import { extractFacebookVideoId, normalizeFacebookUrl } from './utils.js';

const MAX_CACHE_SIZE = 300;
const itemCache = new Map(); // videoId -> normalized Facebook video item

function cleanUrl(u) {
  if (!u || typeof u !== 'string') return '';
  const trimmed = u.trim();
  if (!/^https?:\/\//i.test(trimmed)) return '';
  return trimmed;
}

function dedupeUrls(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list || []) {
    const u = cleanUrl(raw);
    if (u && !seen.has(u)) {
      seen.add(u);
      out.push(u);
    }
  }
  return out;
}

function unescapeJsonString(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    return JSON.parse(`"${raw.replace(/(^|[^\\])"/g, '$1\\"')}"`);
  } catch {
    return raw
      .replace(/\\\//g, '/')
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\n/g, '\n')
      .replace(/\\"/g, '"');
  }
}

function unescapeXmlEntities(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

/**
 * Strip bytestart / byteend range query params from an fbcdn.net URL so it fetches the full file.
 */
export function stripFbByteRange(rawUrl) {
  const u = cleanUrl(rawUrl);
  if (!u) return '';
  try {
    const parsed = new URL(u);
    parsed.searchParams.delete('bytestart');
    parsed.searchParams.delete('byteend');
    return parsed.toString();
  } catch {
    return u.replace(/[?&](?:bytestart|byteend)=\d+/gi, '');
  }
}

/**
 * Decode Facebook's base64 `efg` query parameter to inspect vencode_tag & asset ID.
 */
export function decodeFbEfgParam(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const efg = parsed.searchParams.get('efg');
    if (!efg) return null;
    const normalized = efg.replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = atob(normalized);
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

/**
 * Classify a Facebook video stream's codec using both MPD `codecs` and the `efg` vencode_tag.
 * QuickTime / Finder / iOS require H.264 (avc1) or HEVC (hvc1/hev1); VP9 (vp09) & AV1 (av01) will not show video in QuickTime.
 */
export function classifyFbVideoCodec(codecs = '', url = '') {
  const c = String(codecs || '').toLowerCase();
  if (c.startsWith('vp09') || c.startsWith('vp9') || c.startsWith('vp08') || c.startsWith('vp8')) {
    return 'vp9';
  }
  if (c.startsWith('av01') || c.startsWith('av1')) return 'av1';
  if (c.startsWith('avc') || c.includes('h264')) return 'h264';
  if (c.startsWith('hvc1') || c.startsWith('hev1') || c.includes('hevc') || c.includes('h265')) {
    return 'hevc';
  }

  const efg = decodeFbEfgParam(url);
  const tag = String(efg?.vencode_tag || '').toLowerCase();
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

function sortDashVideoStreams(streams) {
  return [...streams].sort((a, b) => {
    const aCompat = a.isAvcMp4 === true ? 1 : 0;
    const bCompat = b.isAvcMp4 === true ? 1 : 0;
    if (aCompat !== bCompat) return bCompat - aCompat;
    const aH264 = a.codec === 'h264' ? 1 : 0;
    const bH264 = b.codec === 'h264' ? 1 : 0;
    if (aH264 !== bH264) return bH264 - aH264;
    const maxDimA = Math.max(a.height || 0, a.width || 0);
    const maxDimB = Math.max(b.height || 0, b.width || 0);
    if (maxDimA !== maxDimB) return maxDimB - maxDimA;
    return (b.bandwidth || 0) - (a.bandwidth || 0);
  });
}

function sortDashAudioStreams(streams) {
  return [...streams].sort((a, b) => {
    const aMp4 = a.isMp4 !== false ? 1 : 0;
    const bMp4 = b.isMp4 !== false ? 1 : 0;
    if (aMp4 !== bMp4) return bMp4 - aMp4;
    return (b.bandwidth || 0) - (a.bandwidth || 0);
  });
}

/**
 * Parse a Facebook DASH MPD XML manifest into sorted video & audio representations.
 */
export function parseDashManifestXml(xml) {
  const videoStreams = [];
  const audioStreams = [];
  if (!xml || typeof xml !== 'string' || !xml.includes('<Representation')) {
    return { videoStreams, audioStreams };
  }

  const getAttr = (tag, name) => {
    const m = tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'));
    return m ? unescapeXmlEntities(m[1]) : '';
  };

  const adaptationRegex = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi;
  let adaptMatch;

  while ((adaptMatch = adaptationRegex.exec(xml)) !== null) {
    const adaptAttrs = adaptMatch[1] || '';
    const adaptBody = adaptMatch[2] || '';
    const adaptMime = getAttr(adaptAttrs, 'mimeType').toLowerCase();
    const adaptType = getAttr(adaptAttrs, 'contentType').toLowerCase();
    const adaptCodecs = getAttr(adaptAttrs, 'codecs').toLowerCase();

    const repRegex = /<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/gi;
    let repMatch;

    while ((repMatch = repRegex.exec(adaptBody)) !== null) {
      const repAttrs = repMatch[1] || '';
      const repBody = repMatch[2] || '';
      const baseUrlMatch = repBody.match(/<BaseURL[^>]*>([\s\S]*?)<\/BaseURL>/i);
      if (!baseUrlMatch || !baseUrlMatch[1]) continue;

      const url = stripFbByteRange(unescapeXmlEntities(baseUrlMatch[1].trim()));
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
        const codec = classifyFbVideoCodec(codecs, url);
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
    videoStreams: sortDashVideoStreams(videoStreams),
    audioStreams: sortDashAudioStreams(audioStreams),
  };
}

function mergeFacebookItems(prev, next) {
  if (!prev) return next;
  if (!next) return prev;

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

  const dashVideoStreams = sortDashVideoStreams(
    mergeStreams(prev.dashVideoStreams, next.dashVideoStreams)
  );
  const dashAudioStreams = sortDashAudioStreams(
    mergeStreams(prev.dashAudioStreams, next.dashAudioStreams)
  );
  const hdUrls = dedupeUrls([...(next.hdUrls || []), ...(prev.hdUrls || [])]);
  const sdUrls = dedupeUrls([...(next.sdUrls || []), ...(prev.sdUrls || [])]);

  const maxDashHeight = dashVideoStreams.reduce(
    (m, s) => Math.max(m, s.height || 0),
    0
  );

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
    duration: next.duration || prev.duration || 0,
    width: Math.max(next.width || 0, prev.width || 0),
    height: Math.max(next.height || 0, prev.height || 0, maxDashHeight),
    hdUrls,
    sdUrls,
    dashVideoStreams,
    dashAudioStreams,
    cachedAt: Date.now(),
  };
}

export function cacheFacebookItems(items) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (!item || !item.id) continue;
    const prev = itemCache.get(item.id);
    itemCache.set(item.id, mergeFacebookItems(prev, { ...item, cachedAt: Date.now() }));
  }
  if (itemCache.size > MAX_CACHE_SIZE) {
    const entries = [...itemCache.entries()].sort((a, b) => a[1].cachedAt - b[1].cachedAt);
    for (let i = 0; i < entries.length - MAX_CACHE_SIZE; i++) {
      itemCache.delete(entries[i][0]);
    }
  }
}

export function getCachedFacebookItem(videoId) {
  if (!videoId) return null;
  return itemCache.get(String(videoId)) || null;
}

function extractText(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.replace(/\s+/g, ' ').trim();
  if (typeof val === 'object' && typeof val.text === 'string') {
    return val.text.replace(/\s+/g, ' ').trim();
  }
  return '';
}

/**
 * Recursively extract Facebook video items from any SSR JSON or GraphQL JSON payload.
 */
export function extractFacebookItemsFromJson(json) {
  const byId = new Map();
  const visited = new Set();

  function addItem(item) {
    if (!item || !item.id) return;
    const prev = byId.get(item.id);
    byId.set(item.id, mergeFacebookItems(prev, item));
  }

  function inspectVideoObject(obj, ctx) {
    if (!obj || typeof obj !== 'object') return;

    const hdCandidates = [];
    const sdCandidates = [];
    let dashVideoStreams = [];
    let dashAudioStreams = [];

    // 1. Modern Relay videoDeliveryResponseFragment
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
            const parsed = parseDashManifestXml(m.manifest_xml);
            dashVideoStreams.push(...parsed.videoStreams);
            dashAudioStreams.push(...parsed.audioStreams);
          }
        }
      }
      if (delivery.browser_native_hd_url) hdCandidates.push(delivery.browser_native_hd_url);
      if (delivery.browser_native_sd_url) sdCandidates.push(delivery.browser_native_sd_url);
      if (delivery.dash_manifest_xml_string) {
        const parsed = parseDashManifestXml(delivery.dash_manifest_xml_string);
        dashVideoStreams.push(...parsed.videoStreams);
        dashAudioStreams.push(...parsed.audioStreams);
      }
    }

    // 2. Classic / direct GraphQL video fields
    const directHdKeys = [
      'browser_native_hd_url',
      'playable_url_quality_hd',
      'hd_src_no_ratelimit',
      'hd_src',
    ];
    const directSdKeys = [
      'browser_native_sd_url',
      'playable_url',
      'sd_src_no_ratelimit',
      'sd_src',
    ];
    for (const k of directHdKeys) {
      if (typeof obj[k] === 'string') hdCandidates.push(obj[k]);
    }
    for (const k of directSdKeys) {
      if (typeof obj[k] === 'string') sdCandidates.push(obj[k]);
    }

    if (typeof obj.dash_manifest === 'string') {
      const parsed = parseDashManifestXml(obj.dash_manifest);
      dashVideoStreams.push(...parsed.videoStreams);
      dashAudioStreams.push(...parsed.audioStreams);
    }
    if (typeof obj.dash_manifest_xml_string === 'string') {
      const parsed = parseDashManifestXml(obj.dash_manifest_xml_string);
      dashVideoStreams.push(...parsed.videoStreams);
      dashAudioStreams.push(...parsed.audioStreams);
    }

    // 3. Direct representations array
    if (Array.isArray(obj.representations)) {
      for (const rep of obj.representations) {
        const u = stripFbByteRange(rep?.base_url || rep?.url || '');
        if (!u) continue;
        const mime = String(rep?.mime_type || '').toLowerCase();
        const codecs = String(rep?.codecs || '').toLowerCase();
        if (mime.startsWith('audio/') || codecs.startsWith('mp4a')) {
          dashAudioStreams.push({
            url: u,
            mime,
            codecs,
            bandwidth: Number(rep?.bandwidth || 0),
            isMp4: mime.includes('mp4') || codecs.startsWith('mp4a'),
          });
        } else if (mime.startsWith('video/') || rep?.height || rep?.width) {
          const codec = classifyFbVideoCodec(codecs, u);
          dashVideoStreams.push({
            url: u,
            mime,
            codecs,
            codec,
            width: Number(rep?.width || 0),
            height: Number(rep?.height || 0),
            bandwidth: Number(rep?.bandwidth || 0),
            qualityLabel: rep?.height ? `${rep.height}p` : '',
            isAvcMp4: (mime.includes('mp4') || !mime) && (codec === 'h264' || codec === 'hevc'),
          });
        }
      }
    }

    const hdUrls = dedupeUrls(hdCandidates);
    const sdUrls = dedupeUrls(sdCandidates);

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
        extractFacebookVideoId(obj.permalink_url || ctx.permalinkUrl || '') ||
        ''
    );
    const id = /^\d{6,22}$/.test(rawId) ? rawId : '';
    if (!id) return;

    const title =
      extractText(obj.savable_title) ||
      extractText(obj.title) ||
      extractText(obj.name) ||
      extractText(obj.savable_description) ||
      extractText(obj.message) ||
      ctx.title ||
      `Facebook Video ${id}`;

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

    const durationMs = Number(obj.playable_duration_in_ms || 0) ||
      (Number(obj.length_in_second || obj.duration || 0) * 1000);

    const maxDashHeight = dashVideoStreams.reduce((m, s) => Math.max(m, s.height || 0), 0);
    const width = Number(obj.original_width || obj.width || 0);
    const height = Math.max(Number(obj.original_height || obj.height || 0), maxDashHeight);

    const permalinkUrl =
      cleanUrl(obj.permalink_url) ||
      cleanUrl(obj.url) ||
      ctx.permalinkUrl ||
      `https://www.facebook.com/watch/?v=${id}`;

    const publishTime = Number(obj.publish_time || obj.creation_time || 0);
    const year =
      publishTime > 0
        ? String(new Date(publishTime * 1000).getUTCFullYear())
        : String(new Date().getFullYear());

    addItem({
      id,
      platform: 'facebook',
      kind: 'facebook_video',
      title: title.slice(0, 140),
      artist,
      album: 'Facebook',
      genre: 'Facebook',
      year,
      duration: durationMs,
      width,
      height,
      permalinkUrl,
      artworkUrl,
      hdUrls,
      sdUrls,
      dashVideoStreams: sortDashVideoStreams(dashVideoStreams),
      dashAudioStreams: sortDashAudioStreams(dashAudioStreams),
    });
  }

  function deriveContext(node, parentCtx) {
    let title = parentCtx.title;
    let artist = parentCtx.artist;
    let permalinkUrl = parentCtx.permalinkUrl;
    let artworkUrl = parentCtx.artworkUrl;
    let videoId = parentCtx.videoId;

    const msgText =
      extractText(node.message) ||
      extractText(node.comet_sections?.content?.story?.message) ||
      extractText(node.creation_story?.message) ||
      extractText(node.savable_description) ||
      extractText(node.title);
    if (msgText && (!title || title.length < 4)) {
      title = msgText;
    }

    const actorName =
      extractText(node.actors?.[0]?.name) ||
      extractText(node.owner?.name) ||
      extractText(node.video_owner?.name) ||
      extractText(node.creation_story?.actors?.[0]?.name);
    if (actorName) artist = actorName;

    const link = cleanUrl(node.permalink_url) || cleanUrl(node.wwwURL);
    if (link && link.includes('facebook.com')) {
      permalinkUrl = link;
      const vid = extractFacebookVideoId(link);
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
    if (!node || typeof node !== 'object' || depth > 14) return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walk(node[i], depth + 1, ctx);
      }
      return;
    }

    const nextCtx = deriveContext(node, ctx);
    inspectVideoObject(node, nextCtx);

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const val = node[keys[i]];
      if (val && typeof val === 'object') {
        walk(val, depth + 1, nextCtx);
      }
    }
  }

  walk(json, 0, { title: '', artist: '', permalinkUrl: '', artworkUrl: '', videoId: '' });
  return Array.from(byId.values());
}

/**
 * Extract OpenGraph metadata (<meta property="og:...">) from Facebook HTML.
 */
function parseOpenGraphMeta(html) {
  const getMeta = (prop) => {
    const r1 = new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i');
    const r2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${prop}["']`, 'i');
    const m = html.match(r1) || html.match(r2);
    return m ? unescapeXmlEntities(m[1]).trim() : '';
  };

  let title = getMeta('og:title') || getMeta('og:description') || '';
  if (/^(facebook|watch|reels?|log in or sign up)$/i.test(title)) title = '';
  const artworkUrl = cleanUrl(getMeta('og:image'));
  const ogUrl = cleanUrl(getMeta('og:url'));
  return { title, artworkUrl, ogUrl };
}

/**
 * Parse a Facebook HTML page for embedded Relay JSON scripts + inline escaped video URLs.
 */
export function parseFacebookHtml(html, targetVideoId = '', pageUrl = '') {
  if (!html || typeof html !== 'string') return null;

  const og = parseOpenGraphMeta(html);
  const foundItems = [];

  // 1. Parse all <script type="application/json"> Relay data blocks
  const scriptRegex = /<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = scriptRegex.exec(html)) !== null) {
    const body = m[1];
    if (!body || body.length < 40) continue;
    if (
      !body.includes('playable_url') &&
      !body.includes('browser_native_') &&
      !body.includes('progressive_url') &&
      !body.includes('dash_manifest') &&
      !body.includes('manifest_xml') &&
      !body.includes('hd_src') &&
      !body.includes('sd_src')
    ) {
      continue;
    }
    try {
      const json = JSON.parse(body);
      const items = extractFacebookItemsFromJson(json);
      if (items.length > 0) foundItems.push(...items);
    } catch {
      // ignore malformed script chunk
    }
  }

  if (foundItems.length > 0) {
    cacheFacebookItems(foundItems);
    if (targetVideoId) {
      const exact = foundItems.find((it) => it.id === targetVideoId);
      if (exact) {
        if (!exact.artworkUrl && og.artworkUrl) exact.artworkUrl = og.artworkUrl;
        if (/^Facebook Video\b/i.test(exact.title) && og.title) exact.title = og.title;
        return exact;
      }
    }
    const first = foundItems[0];
    if (!first.artworkUrl && og.artworkUrl) first.artworkUrl = og.artworkUrl;
    if (/^Facebook Video\b/i.test(first.title) && og.title) first.title = og.title;
    return first;
  }

  // 2. Regex fallback on raw HTML (handles inline JS/Relay strings outside application/json)
  const extractPatternUrls = (regex) => {
    const out = [];
    let match;
    while ((match = regex.exec(html)) !== null) {
      const u = cleanUrl(unescapeJsonString(match[1]));
      if (u && (u.includes('fbcdn.net') || u.includes('facebook.com'))) {
        out.push(u);
      }
    }
    return dedupeUrls(out);
  };

  const progHdFromObj = [];
  const progSdFromObj = [];
  const progObjRe = /"progressive_url"\s*:\s*"([^"]+)"[\s\S]{0,180}?"quality"\s*:\s*"(HD|SD)"/gi;
  let progMatch;
  while ((progMatch = progObjRe.exec(html)) !== null) {
    const u = cleanUrl(unescapeJsonString(progMatch[1]));
    if (!u || (!u.includes('fbcdn.net') && !u.includes('facebook.com'))) continue;
    if (progMatch[2].toUpperCase() === 'HD') progHdFromObj.push(u);
    else progSdFromObj.push(u);
  }

  const hdUrls = dedupeUrls([
    ...progHdFromObj,
    ...extractPatternUrls(/"browser_native_hd_url"\s*:\s*"([^"]+)"/g),
    ...extractPatternUrls(/"playable_url_quality_hd"\s*:\s*"([^"]+)"/g),
    ...extractPatternUrls(/"hd_src_no_ratelimit"\s*:\s*"([^"]+)"/g),
    ...extractPatternUrls(/"hd_src"\s*:\s*"([^"]+)"/g),
  ]);

  const sdUrls = dedupeUrls([
    ...progSdFromObj,
    ...extractPatternUrls(/"browser_native_sd_url"\s*:\s*"([^"]+)"/g),
    ...extractPatternUrls(/"playable_url"\s*:\s*"([^"]+)"/g),
    ...extractPatternUrls(/"sd_src_no_ratelimit"\s*:\s*"([^"]+)"/g),
    ...extractPatternUrls(/"sd_src"\s*:\s*"([^"]+)"/g),
    ...extractPatternUrls(/"progressive_url"\s*:\s*"([^"]+)"/g).filter((u) => !hdUrls.includes(u)),
  ]);

  const dashVideoStreams = [];
  const dashAudioStreams = [];
  const mpdRegex = /"(?:dash_manifest|dash_manifest_xml_string|manifest_xml)"\s*:\s*"((?:\\.|[^"\\])+)"/g;
  let mpdMatch;
  while ((mpdMatch = mpdRegex.exec(html)) !== null) {
    const xml = unescapeJsonString(mpdMatch[1]);
    const parsed = parseDashManifestXml(xml);
    dashVideoStreams.push(...parsed.videoStreams);
    dashAudioStreams.push(...parsed.audioStreams);
  }

  const sortedDashVideo = sortDashVideoStreams(dashVideoStreams);
  const sortedDashAudio = sortDashAudioStreams(dashAudioStreams);

  if (hdUrls.length === 0 && sdUrls.length === 0 && sortedDashVideo.length === 0) {
    return null;
  }

  const id =
    targetVideoId ||
    extractFacebookVideoId(og.ogUrl || pageUrl) ||
    (html.match(/"video_id"\s*:\s*"(\d{6,22})"/)?.[1] || '') ||
    String(Date.now());

  const maxDashHeight = sortedDashVideo.reduce((mx, s) => Math.max(mx, s.height || 0), 0);

  const item = {
    id,
    platform: 'facebook',
    kind: 'facebook_video',
    title: og.title || `Facebook Video ${id}`,
    artist: 'Facebook',
    album: 'Facebook',
    genre: 'Facebook',
    year: String(new Date().getFullYear()),
    duration: 0,
    width: 0,
    height: maxDashHeight || (hdUrls.length > 0 ? 720 : 480),
    permalinkUrl: og.ogUrl || pageUrl || `https://www.facebook.com/watch/?v=${id}`,
    artworkUrl: og.artworkUrl || '',
    hdUrls,
    sdUrls,
    dashVideoStreams: sortedDashVideo,
    dashAudioStreams: sortedDashAudio,
    cachedAt: Date.now(),
  };

  cacheFacebookItems([item]);
  return item;
}

async function expandFacebookShortUrl(url) {
  const isShort =
    /^https?:\/\/(?:www\.)?fb\.watch\//i.test(url) ||
    /facebook\.com\/share\/[rvp]\//i.test(url);
  if (!isShort) return url;
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      credentials: 'include',
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (res.url && res.url.includes('facebook.com')) {
      return normalizeFacebookUrl(res.url) || res.url;
    }
  } catch {
    // Fall back to original URL
  }
  return url;
}

function buildItemFromLiveCaptured(liveMedia, videoId, permalinkUrl, domMeta) {
  const hdUrls = dedupeUrls(liveMedia?.progressiveHd || []);
  const sdUrls = dedupeUrls(liveMedia?.progressiveSd || []);
  const dashVideoStreams = (liveMedia?.dashVideo || []).map((entry) =>
    typeof entry === 'string'
      ? { url: entry, width: 0, height: 0, bandwidth: 0, isAvcMp4: true }
      : entry
  );
  const dashAudioStreams = (liveMedia?.dashAudio || []).map((entry) =>
    typeof entry === 'string'
      ? { url: entry, bandwidth: 0, isMp4: true }
      : entry
  );

  if (
    hdUrls.length === 0 &&
    sdUrls.length === 0 &&
    dashVideoStreams.length === 0 &&
    dashAudioStreams.length === 0
  ) {
    return null;
  }

  const maxDashHeight = dashVideoStreams.reduce((mx, s) => Math.max(mx, s.height || 0), 0);
  return {
    id: videoId || String(Date.now()),
    platform: 'facebook',
    kind: 'facebook_video',
    title: domMeta?.title || `Facebook Video ${videoId || ''}`.trim(),
    artist: domMeta?.artist || 'Facebook',
    album: 'Facebook',
    genre: 'Facebook',
    year: String(new Date().getFullYear()),
    duration: 0,
    width: 0,
    height: maxDashHeight || (hdUrls.length > 0 ? 720 : 480),
    permalinkUrl: permalinkUrl || (videoId ? `https://www.facebook.com/watch/?v=${videoId}` : ''),
    artworkUrl: cleanUrl(domMeta?.artworkUrl || ''),
    hdUrls,
    sdUrls,
    dashVideoStreams,
    dashAudioStreams,
    cachedAt: Date.now(),
  };
}

function hasQuickTimeCompatibleVideo(item) {
  if (!item) return false;
  if ((item.hdUrls?.length || 0) > 0 || (item.sdUrls?.length || 0) > 0) return true;
  return Boolean(item.dashVideoStreams?.some((s) => s.isAvcMp4 === true));
}

/**
 * Resolve any Facebook video / Reel / Watch / Share URL into downloadable HD/SD/DASH/MP3 streams.
 */
export async function resolveFacebookUrl(
  rawUrl,
  { fallbackVideoUrl = '', liveMedia = null, domMeta = null, forceFetch = false } = {}
) {
  const normalized = normalizeFacebookUrl(rawUrl);
  if (!normalized) {
    throw new Error('Please provide a valid Facebook URL (facebook.com / fb.watch).');
  }

  const expanded = await expandFacebookShortUrl(normalized);
  const videoId = extractFacebookVideoId(expanded);

  // 1. Live cache captured from Facebook tab (SSR JSON + /api/graphql + React Fiber)
  let bestCandidate = null;
  if (!forceFetch && videoId) {
    const cached = getCachedFacebookItem(videoId);
    if (cached && hasQuickTimeCompatibleVideo(cached)) {
      return { kind: 'facebook_video', track: cached };
    }
    if (cached) bestCandidate = cached;
  }

  // 2. Direct Facebook HTML fetch with browser session cookies
  const urlsToTry = [expanded];
  if (videoId && !expanded.includes('/watch/')) {
    urlsToTry.push(`https://www.facebook.com/watch/?v=${videoId}`);
  }
  if (expanded.includes('facebook.com')) {
    urlsToTry.push(
      `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(expanded)}`
    );
  }

  for (const targetUrl of dedupeUrls(urlsToTry)) {
    try {
      const res = await fetch(targetUrl, {
        credentials: 'include',
        headers: {
          Accept:
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none',
        },
      });
      if (!res.ok) continue;
      const html = await res.text();
      const parsed = parseFacebookHtml(html, videoId, expanded);
      if (
        parsed &&
        (parsed.hdUrls.length > 0 ||
          parsed.sdUrls.length > 0 ||
          parsed.dashVideoStreams.length > 0)
      ) {
        if (domMeta?.title && /^Facebook Video\b/i.test(parsed.title)) {
          parsed.title = domMeta.title;
        }
        if (domMeta?.artist && parsed.artist === 'Facebook') {
          parsed.artist = domMeta.artist;
        }
        if (domMeta?.artworkUrl && !parsed.artworkUrl) {
          parsed.artworkUrl = cleanUrl(domMeta.artworkUrl);
        }
        bestCandidate = bestCandidate ? mergeFacebookItems(bestCandidate, parsed) : parsed;
        if (hasQuickTimeCompatibleVideo(bestCandidate)) {
          return { kind: 'facebook_video', track: bestCandidate };
        }
      }
    } catch {
      // Try next candidate URL
    }
  }

  // 3. Live webRequest-captured fbcdn.net streams or direct DOM <video src>
  const combinedLive = {
    progressiveHd: [...(liveMedia?.progressiveHd || [])],
    progressiveSd: [
      ...(fallbackVideoUrl ? [fallbackVideoUrl] : []),
      ...(liveMedia?.progressiveSd || []),
    ],
    dashVideo: sortDashVideoStreams(liveMedia?.dashVideo || []),
    dashAudio: sortDashAudioStreams(liveMedia?.dashAudio || []),
  };

  const liveItem = buildItemFromLiveCaptured(combinedLive, videoId, expanded, domMeta);
  if (liveItem) {
    bestCandidate = bestCandidate ? mergeFacebookItems(bestCandidate, liveItem) : liveItem;
  }

  if (
    bestCandidate &&
    (bestCandidate.hdUrls?.length > 0 ||
      bestCandidate.sdUrls?.length > 0 ||
      bestCandidate.dashVideoStreams?.length > 0)
  ) {
    return { kind: 'facebook_video', track: bestCandidate };
  }

  throw new Error(
    'Could not extract Facebook video. Make sure the video is accessible in your browser, play it for 1 second, or paste a direct Reel / Watch link.'
  );
}

/**
 * Prepare stream instructions for downloading a Facebook video as MP4 (HD/SD) or MP3.
 */
export function buildFacebookStreamPlan(item, requestedFormat = 'mp4_hd') {
  const fmt = (requestedFormat || 'mp4_hd').toLowerCase();
  const hdUrls = item.hdUrls || [];
  const sdUrls = item.sdUrls || [];
  const dashVideo = item.dashVideoStreams || [];
  const dashAudio = item.dashAudioStreams || [];

  // MP3 Audio Only
  if (fmt === 'mp3') {
    const audioUrls = dashAudio.map((s) => s.url).filter(Boolean);
    const fallbackVideoUrls = dedupeUrls([...sdUrls, ...hdUrls]);
    if (audioUrls.length > 0 || fallbackVideoUrls.length > 0) {
      return {
        platform: 'facebook',
        mode: 'facebook_mp3',
        audioUrls,
        videoUrls: fallbackVideoUrls,
        expectedExt: 'mp3',
        expectedMime: 'audio/mpeg',
        label: 'MP3',
        snipped: false,
      };
    }
    throw new Error('No audio stream found for this Facebook video.');
  }

  // SD MP4
  if (fmt === 'mp4_sd') {
    const progressiveSd = dedupeUrls([...sdUrls, ...hdUrls]);
    if (progressiveSd.length > 0) {
      return {
        platform: 'facebook',
        mode: 'facebook_mp4',
        videoUrls: progressiveSd,
        expectedExt: 'mp4',
        expectedMime: 'video/mp4',
        label: 'MP4 SD',
        snipped: false,
      };
    }
    if (dashVideo.length > 0 && dashAudio.length > 0) {
      // Pick smaller AVC MP4 DASH stream for SD
      const avcStreams = dashVideo.filter((s) => s.isAvcMp4 !== false);
      const pool = avcStreams.length > 0 ? avcStreams : dashVideo;
      const lowest = [...pool].reverse();
      return {
        platform: 'facebook',
        mode: 'facebook_dash_mp4',
        dashVideoUrls: lowest.map((s) => s.url),
        dashAudioUrls: dashAudio.map((s) => s.url),
        fallbackVideoUrls: [],
        expectedExt: 'mp4',
        expectedMime: 'video/mp4',
        label: 'MP4 SD',
        snipped: false,
      };
    }
    throw new Error('No SD video stream found for this Facebook video.');
  }

  // HD MP4 (default: 'mp4' or 'mp4_hd')
  // IMPORTANT: macOS QuickTime / Finder / iOS ONLY play H.264 (avc1) & HEVC (hvc1) inside MP4.
  // Never prefer VP9 (vp09) or AV1 (av01) DASH over progressive H.264 MP4!
  const compatibleDash = sortDashVideoStreams(dashVideo.filter((s) => s.isAvcMp4 === true));
  const bestCompatDash = compatibleDash[0] || null;
  const bestCompatHeight = bestCompatDash?.height || 0;
  const progressiveFallback = dedupeUrls([...hdUrls, ...sdUrls]);

  // 1. Prefer H.264/HEVC DASH mux when it provides 1080p+ (with progressive H.264 as automatic fallback)
  if (bestCompatDash && dashAudio.length > 0 && bestCompatHeight >= 1080) {
    return {
      platform: 'facebook',
      mode: 'facebook_dash_mp4',
      dashVideoUrls: compatibleDash.map((s) => s.url),
      dashAudioUrls: dashAudio.map((s) => s.url),
      fallbackVideoUrls: progressiveFallback,
      requireQuickTimeCodec: progressiveFallback.length > 0,
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: `MP4 ${bestCompatHeight}p`,
      snipped: false,
    };
  }

  // 2. Prefer direct Progressive HD MP4 (always H.264 + AAC, fastest, 100% compatible everywhere)
  if (hdUrls.length > 0) {
    return {
      platform: 'facebook',
      mode: 'facebook_mp4',
      videoUrls: progressiveFallback,
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: 'MP4 HD',
      snipped: false,
    };
  }

  // 3. Use H.264/HEVC DASH mux when no progressive HD exists (e.g. 720p H.264 DASH > 480p SD)
  if (bestCompatDash && dashAudio.length > 0) {
    return {
      platform: 'facebook',
      mode: 'facebook_dash_mp4',
      dashVideoUrls: compatibleDash.map((s) => s.url),
      dashAudioUrls: dashAudio.map((s) => s.url),
      fallbackVideoUrls: sdUrls,
      requireQuickTimeCodec: sdUrls.length > 0,
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: bestCompatHeight >= 720 ? `MP4 ${bestCompatHeight}p` : 'MP4 HD',
      snipped: false,
    };
  }

  // 4. Use Progressive SD MP4 (H.264 + AAC) rather than VP9/AV1 DASH so QuickTime/Finder plays video!
  if (sdUrls.length > 0) {
    return {
      platform: 'facebook',
      mode: 'facebook_mp4',
      videoUrls: sdUrls,
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: 'MP4',
      snipped: false,
    };
  }

  // 5. Last resort: mux non-H.264 DASH (VP9/AV1) + audio if Facebook provided zero H.264 streams
  if (dashVideo.length > 0 && dashAudio.length > 0) {
    return {
      platform: 'facebook',
      mode: 'facebook_dash_mp4',
      dashVideoUrls: dashVideo.map((s) => s.url),
      dashAudioUrls: dashAudio.map((s) => s.url),
      fallbackVideoUrls: [],
      requireQuickTimeCodec: false,
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: 'MP4',
      snipped: false,
    };
  }

  // Absolute fallback: single stream
  if (dashVideo.length > 0) {
    return {
      platform: 'facebook',
      mode: 'facebook_mp4',
      videoUrls: dashVideo.map((s) => s.url),
      expectedExt: 'mp4',
      expectedMime: 'video/mp4',
      label: 'MP4',
      snipped: false,
    };
  }

  throw new Error('No downloadable MP4 stream found for this Facebook video.');
}
