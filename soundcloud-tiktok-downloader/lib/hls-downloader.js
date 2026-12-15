// SoundCloud Progressive & HLS (.m3u8) Audio Downloader
// Supports:
// - Direct progressive HTTP audio streams
// - HLS Master & Media playlists
// - HLS MP3 segments, fMP4/M4A (#EXT-X-MAP + .m4s), MPEG-TS (.ts -> demuxed ADTS AAC), raw ADTS AAC, Opus/Ogg
// - Optional AES-128 HLS decryption via Web Crypto API
// - Bounded concurrency, automatic retries, progress reporting, and AbortSignal cancellation

import { concatUint8Arrays, sleep } from './utils.js';
import { demuxMpegTsAudio, isMp4Container, isMpegTs, isOggContainer } from './ts-demuxer.js';

const DEFAULT_CONCURRENCY = 5;
const MAX_RETRIES = 3;

function resolveRelativeUrl(uri, baseUrl) {
  try {
    return new URL(uri, baseUrl).toString();
  } catch {
    return uri;
  }
}

function parseAttributes(line) {
  const attrs = {};
  const idx = line.indexOf(':');
  if (idx === -1) return attrs;
  const rest = line.slice(idx + 1);
  const regex = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/g;
  let match;
  while ((match = regex.exec(rest)) !== null) {
    attrs[match[1]] = match[3] !== undefined ? match[3] : match[4];
  }
  return attrs;
}

function parseByteRange(rangeStr, prevEnd = 0) {
  if (!rangeStr) return null;
  const parts = rangeStr.split('@');
  const length = parseInt(parts[0], 10);
  if (Number.isNaN(length) || length <= 0) return null;
  const start = parts.length > 1 ? parseInt(parts[1], 10) : prevEnd;
  const end = start + length - 1;
  return { start, end, nextOffset: end + 1 };
}

/**
 * Parse an M3U8 playlist text (master or media).
 */
export function parseM3u8(text, playlistUrl) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Check if this is a Master Playlist containing #EXT-X-STREAM-INF
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
      const attrs = parseAttributes(lines[i]);
      const bandwidth = parseInt(attrs.BANDWIDTH || '0', 10) || 0;
      const nextLine = lines[i + 1];
      if (nextLine && !nextLine.startsWith('#')) {
        variants.push({
          bandwidth,
          codecs: attrs.CODECS || '',
          url: resolveRelativeUrl(nextLine, playlistUrl),
        });
      }
    }
  }
  if (variants.length > 0) {
    variants.sort((a, b) => b.bandwidth - a.bandwidth);
    return { isMaster: true, variants };
  }

  // Media Playlist
  let mediaSequence = 0;
  let currentKey = null;
  let initSegment = null;
  let pendingByteRange = null;
  let lastByteRangeEnd = 0;
  const segments = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSequence = parseInt(line.split(':')[1], 10) || 0;
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const attrs = parseAttributes(line);
      if (attrs.METHOD === 'NONE') {
        currentKey = null;
      } else if (attrs.METHOD === 'AES-128' && attrs.URI) {
        currentKey = {
          method: 'AES-128',
          uri: resolveRelativeUrl(attrs.URI, playlistUrl),
          ivHex: attrs.IV || null,
        };
      }
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttributes(line);
      if (attrs.URI) {
        const range = attrs.BYTERANGE ? parseByteRange(attrs.BYTERANGE, 0) : null;
        initSegment = {
          url: resolveRelativeUrl(attrs.URI, playlistUrl),
          byteRange: range,
          key: currentKey ? { ...currentKey } : null,
        };
      }
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      const rangeStr = line.split(':')[1]?.trim();
      pendingByteRange = parseByteRange(rangeStr, lastByteRangeEnd);
      if (pendingByteRange) lastByteRangeEnd = pendingByteRange.nextOffset;
    } else if (!line.startsWith('#')) {
      segments.push({
        url: resolveRelativeUrl(line, playlistUrl),
        sequence: mediaSequence + segments.length,
        byteRange: pendingByteRange,
        key: currentKey ? { ...currentKey } : null,
      });
      pendingByteRange = null;
    }
  }

  return {
    isMaster: false,
    initSegment,
    segments,
  };
}

async function fetchWithRetry(url, { headers = {}, signal, byteRange } = {}) {
  const reqHeaders = { ...headers };
  if (byteRange) {
    reqHeaders.Range = `bytes=${byteRange.start}-${byteRange.end}`;
  }

  let lastError;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Download cancelled', 'AbortError');
    }
    try {
      const res = await fetch(url, { headers: reqHeaders, signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${url.slice(0, 80)}`);
      }
      return res;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      lastError = err;
      if (attempt < MAX_RETRIES - 1) {
        await sleep(400 * Math.pow(2, attempt));
      }
    }
  }
  throw lastError;
}

function buildAesIv(ivHex, sequenceNumber) {
  const iv = new Uint8Array(16);
  if (ivHex) {
    const clean = ivHex.replace(/^0x/i, '').padStart(32, '0');
    for (let i = 0; i < 16; i++) {
      iv[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
  } else {
    // Default HLS IV is big-endian 128-bit media sequence number
    let seq = sequenceNumber;
    for (let i = 15; i >= 8; i--) {
      iv[i] = seq & 0xff;
      seq = Math.floor(seq / 256);
    }
  }
  return iv;
}

async function decryptAes128(data, keyBytes, iv) {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-CBC' },
    false,
    ['decrypt']
  );
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-CBC', iv },
    cryptoKey,
    data
  );
  return new Uint8Array(decrypted);
}

/**
 * Download a direct progressive HTTP stream with progress reporting.
 */
export async function downloadProgressiveStream(url, { onProgress, signal } = {}) {
  const res = await fetchWithRetry(url, { signal });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const contentLength = parseInt(res.headers.get('content-length') || '0', 10) || 0;

  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress?.(100, buf.byteLength, buf.byteLength);
    return {
      bytes: buf,
      ext: guessExtension(contentType, buf, url),
      mimeType: contentType || 'audio/mpeg',
    };
  }

  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const pct = contentLength > 0 ? Math.min(99, Math.round((loaded / contentLength) * 100)) : 50;
    onProgress?.(pct, loaded, contentLength);
  }

  const bytes = concatUint8Arrays(chunks);
  onProgress?.(100, bytes.byteLength, bytes.byteLength);

  return {
    bytes,
    ext: guessExtension(contentType, bytes, url),
    mimeType: contentType || 'audio/mpeg',
  };
}

/**
 * Download and assemble an HLS (.m3u8) audio stream into a single playable Uint8Array.
 */
export async function downloadHlsStream(
  playlistUrl,
  { expectedExt = '', expectedMime = '', onProgress, signal, concurrency = DEFAULT_CONCURRENCY } = {}
) {
  let currentUrl = playlistUrl;
  let parsed;

  // Follow master playlist redirect up to 2 levels
  for (let depth = 0; depth < 3; depth++) {
    const res = await fetchWithRetry(currentUrl, { signal });
    const text = await res.text();
    parsed = parseM3u8(text, currentUrl);
    if (!parsed.isMaster) break;
    currentUrl = parsed.variants[0].url;
  }

  if (!parsed || parsed.isMaster || parsed.segments.length === 0) {
    throw new Error('HLS playlist contains no downloadable audio segments.');
  }

  // Cache AES-128 keys by URI
  const keyCache = new Map();
  async function getKeyBytes(uri) {
    if (keyCache.has(uri)) return keyCache.get(uri);
    const res = await fetchWithRetry(uri, { signal });
    const keyBuf = new Uint8Array(await res.arrayBuffer());
    keyCache.set(uri, keyBuf);
    return keyBuf;
  }

  const totalUnits = parsed.segments.length + (parsed.initSegment ? 1 : 0);
  let completedUnits = 0;
  let loadedBytes = 0;

  const reportProgress = () => {
    const pct = Math.min(98, Math.round((completedUnits / totalUnits) * 98));
    onProgress?.(pct, loadedBytes, 0);
  };

  // 1. Download init segment if present (#EXT-X-MAP, used by fMP4/M4A)
  let initBytes = null;
  if (parsed.initSegment) {
    const res = await fetchWithRetry(parsed.initSegment.url, {
      signal,
      byteRange: parsed.initSegment.byteRange,
    });
    initBytes = new Uint8Array(await res.arrayBuffer());
    if (parsed.initSegment.key?.method === 'AES-128') {
      const kBytes = await getKeyBytes(parsed.initSegment.key.uri);
      initBytes = await decryptAes128(
        initBytes,
        kBytes,
        buildAesIv(parsed.initSegment.key.ivHex, 0)
      );
    }
    completedUnits++;
    loadedBytes += initBytes.byteLength;
    reportProgress();
  }

  // 2. Download all media segments concurrently in bounded pool
  const segmentBuffers = new Array(parsed.segments.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < parsed.segments.length) {
      if (signal?.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }
      const idx = nextIndex++;
      const seg = parsed.segments[idx];
      const res = await fetchWithRetry(seg.url, {
        signal,
        byteRange: seg.byteRange,
      });
      let buf = new Uint8Array(await res.arrayBuffer());
      if (seg.key?.method === 'AES-128') {
        const kBytes = await getKeyBytes(seg.key.uri);
        buf = await decryptAes128(buf, kBytes, buildAesIv(seg.key.ivHex, seg.sequence));
      }
      segmentBuffers[idx] = buf;
      completedUnits++;
      loadedBytes += buf.byteLength;
      reportProgress();
    }
  }

  const workerCount = Math.min(concurrency, parsed.segments.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  // 3. Assemble & demux if MPEG-TS
  const firstSeg = segmentBuffers[0];
  let finalBytes;
  let ext = expectedExt;
  let mimeType = expectedMime;

  if (initBytes) {
    // Fragmented MP4 (M4A / AAC inside MP4 boxes)
    finalBytes = concatUint8Arrays([initBytes, ...segmentBuffers]);
    ext = 'm4a';
    mimeType = 'audio/mp4';
  } else if (isMpegTs(firstSeg)) {
    // Demux each MPEG-TS segment to raw elementary audio (ADTS AAC or MP3)
    const demuxedParts = [];
    let streamType = 'aac';
    for (const seg of segmentBuffers) {
      const res = demuxMpegTsAudio(seg);
      demuxedParts.push(res.data);
      if (res.streamType !== 'unknown') streamType = res.streamType;
    }
    finalBytes = concatUint8Arrays(demuxedParts);
    ext = streamType === 'mp3' ? 'mp3' : 'aac';
    mimeType = streamType === 'mp3' ? 'audio/mpeg' : 'audio/aac';
  } else {
    finalBytes = concatUint8Arrays(segmentBuffers);
    ext = guessExtension(expectedMime, finalBytes, parsed.segments[0]?.url || playlistUrl, expectedExt);
    mimeType = extToMime(ext, expectedMime);
  }

  onProgress?.(100, finalBytes.byteLength, finalBytes.byteLength);
  return { bytes: finalBytes, ext, mimeType };
}

function guessExtension(mimeType, bytes, url = '', fallback = '') {
  if (isMp4Container(bytes)) return 'm4a';
  if (isOggContainer(bytes)) return 'ogg';

  // ADTS AAC syncword: 0xFF 0xF1 or 0xFF 0xF9
  if (bytes && bytes.byteLength > 2 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) {
    return 'aac';
  }

  // MP3 ID3 or MPEG frame sync (0xFF 0xFB / 0xFF 0xF3 / 0xFF 0xF2 / 0xFF 0xFA)
  if (
    bytes &&
    bytes.byteLength > 3 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))
  ) {
    return 'mp3';
  }

  const m = (mimeType || '').toLowerCase();
  if (m.includes('audio/mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('audio/mp4') || m.includes('mp4a')) return 'm4a';
  if (m.includes('audio/aac')) return 'aac';
  if (m.includes('audio/ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('audio/wav') || m.includes('x-wav')) return 'wav';
  if (m.includes('audio/flac')) return 'flac';

  const urlMatch = url.match(/\.(mp3|m4a|aac|ogg|opus|wav|flac)(?:$|\?)/i);
  if (urlMatch) return urlMatch[1].toLowerCase();

  return fallback || 'mp3';
}

function extToMime(ext, fallback = 'application/octet-stream') {
  switch ((ext || '').toLowerCase()) {
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'ogg':
    case 'opus':
      return 'audio/ogg';
    case 'wav':
      return 'audio/wav';
    case 'flac':
      return 'audio/flac';
    default:
      return fallback || 'audio/mpeg';
  }
}
