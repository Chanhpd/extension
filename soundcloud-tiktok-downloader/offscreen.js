// Offscreen document engine for Media Downloader Pro (SoundCloud, TikTok & Facebook).
// Performs binary stream/HLS downloads, DASH MP4 video+audio muxing, MPEG-TS & MP4 audio extraction, ID3v2 tagging, and Blob URL lifecycle management.

import { downloadHlsStream, downloadProgressiveStream } from './lib/hls-downloader.js';
import { stripExistingId3v2, writeId3v2Tag } from './lib/id3-writer.js';
import { convertAudioToMp3 } from './lib/mp3-encoder.js';
import { extractAudioFromMp4 } from './lib/mp4-audio-extractor.js';
import { getMp4VideoCodec, isQuickTimeCompatibleCodec, muxMp4VideoAudio } from './lib/mp4-muxer.js';
import { concatUint8Arrays } from './lib/utils.js';
import { isMp4Container } from './lib/ts-demuxer.js';

const activeControllers = new Map();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;

  if (message.type === 'EXECUTE_DOWNLOAD') {
    handleExecuteDownload(message)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((err) => {
        const aborted = err?.name === 'AbortError';
        sendResponse({
          ok: false,
          aborted,
          error: aborted ? 'Download cancelled' : err?.message || String(err),
        });
      });
    return true;
  }

  if (message.type === 'ABORT_JOB') {
    const ctrl = activeControllers.get(message.jobId);
    if (ctrl) {
      ctrl.abort();
      activeControllers.delete(message.jobId);
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'REVOKE_BLOB_URL') {
    if (message.blobUrl) {
      try {
        URL.revokeObjectURL(message.blobUrl);
      } catch {
        // ignore
      }
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

async function fetchCoverArt(artworkUrl, signal) {
  if (!artworkUrl) return null;
  try {
    const res = await fetch(artworkUrl, { signal, credentials: 'include' });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength > 100 ? buf : null;
  } catch {
    return null;
  }
}

/**
 * Fetch a media URL with credentials included (needed for TikTok signed CDN URLs)
 * and report streaming download progress.
 */
async function fetchCandidateMedia(url, { signal, onProgress, minBytes = 2048 }) {
  const res = await fetch(url, {
    credentials: 'include',
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    throw new Error(`Unexpected response type: ${contentType}`);
  }

  const contentLength = parseInt(res.headers.get('content-length') || '0', 10) || 0;

  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength < minBytes) throw new Error('Media response too small');
    onProgress?.(100, bytes.byteLength, bytes.byteLength);
    return { bytes, contentType };
  }

  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const pct = contentLength > 0 ? Math.min(98, Math.round((loaded / contentLength) * 98)) : 50;
    onProgress?.(pct, loaded, contentLength);
  }

  const bytes = concatUint8Arrays(chunks);
  if (bytes.byteLength < minBytes) {
    throw new Error('Media response incomplete or blocked');
  }
  return { bytes, contentType };
}

async function fetchFirstWorkingUrl(urls, opts) {
  let lastErr = new Error('No candidate media URLs available');
  for (const url of urls || []) {
    if (opts.signal?.aborted) {
      throw new DOMException('Download cancelled', 'AbortError');
    }
    try {
      return await fetchCandidateMedia(url, opts);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

function detectAudioExt(contentType, bytes) {
  if (isMp4Container(bytes)) return { ext: 'm4a', mimeType: 'audio/mp4' };
  if (bytes.byteLength > 2 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) {
    return { ext: 'aac', mimeType: 'audio/aac' };
  }
  if (
    (bytes.byteLength > 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes.byteLength > 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) ||
    contentType.includes('mpeg')
  ) {
    return { ext: 'mp3', mimeType: 'audio/mpeg' };
  }
  if (contentType.includes('mp4') || contentType.includes('m4a')) {
    return { ext: 'm4a', mimeType: 'audio/mp4' };
  }
  if (contentType.includes('aac')) {
    return { ext: 'aac', mimeType: 'audio/aac' };
  }
  return { ext: 'mp3', mimeType: 'audio/mpeg' };
}

async function handleExecuteDownload({ jobId, stream, track, settings, requestedFormat }) {
  const controller = new AbortController();
  activeControllers.set(jobId, controller);

  const isVideoMode =
    stream.mode === 'tiktok_mp4' ||
    stream.mode === 'facebook_mp4' ||
    stream.mode === 'facebook_dash_mp4';

  const wantMp3 =
    stream.mode === 'tiktok_mp3' ||
    stream.mode === 'facebook_mp3' ||
    (!isVideoMode &&
      (requestedFormat === 'mp3' || (!requestedFormat && settings?.formatPreference === 'mp3')));

  let lastProgressSent = 0;
  const emitProgress = (progress, loadedBytes, totalBytes, stage = '') => {
    const now = Date.now();
    if (progress < 100 && now - lastProgressSent < 180) return;
    lastProgressSent = now;
    chrome.runtime
      .sendMessage({
        type: 'OFFSCREEN_PROGRESS',
        jobId,
        progress,
        loadedBytes,
        totalBytes,
        stage,
      })
      .catch(() => {});
  };

  // Scale download progress to 0..65% when MP3 transcoding may follow so bar moves smoothly
  const onDownloadProgress = (pct, loaded, total) => {
    const scaled = wantMp3 ? Math.round((pct || 0) * 0.65) : pct;
    emitProgress(scaled, loaded, total, 'downloading');
  };

  try {
    let finalBytes;
    let ext;
    let mimeType;

    if (stream.mode === 'tiktok_mp4' || stream.mode === 'facebook_mp4') {
      const res = await fetchFirstWorkingUrl(stream.videoUrls, {
        signal: controller.signal,
        onProgress: emitProgress,
        minBytes: 4096,
      });
      finalBytes = res.bytes;
      ext = 'mp4';
      mimeType = 'video/mp4';
      emitProgress(100, finalBytes.byteLength, finalBytes.byteLength);
    } else if (stream.mode === 'facebook_dash_mp4') {
      let muxedBytes = null;
      let dashErr = null;
      try {
        // Download first DASH video stream whose actual MP4 stsd codec is QuickTime-compatible (avc1/hvc1),
        // skipping vp09/av01 streams when another H.264 candidate or progressive H.264 fallback exists.
        let videoRes = null;
        let nonCompatFallback = null;
        for (const vUrl of stream.dashVideoUrls || []) {
          if (controller.signal.aborted) {
            throw new DOMException('Download cancelled', 'AbortError');
          }
          try {
            const candidate = await fetchCandidateMedia(vUrl, {
              signal: controller.signal,
              onProgress: (pct, loaded, total) => {
                emitProgress(Math.round((pct || 0) * 0.72), loaded, total, 'downloading');
              },
              minBytes: 4096,
            });
            const codec = getMp4VideoCodec(candidate.bytes);
            if (!codec || isQuickTimeCompatibleCodec(codec)) {
              videoRes = candidate;
              break;
            }
            if (!nonCompatFallback) nonCompatFallback = candidate;
          } catch (err) {
            if (err?.name === 'AbortError') throw err;
            dashErr = err;
          }
        }

        if (!videoRes && nonCompatFallback && !stream.requireQuickTimeCodec) {
          videoRes = nonCompatFallback;
        }
        if (!videoRes) {
          throw dashErr || new Error('No QuickTime-compatible H.264 DASH stream found.');
        }

        const audioRes = await fetchFirstWorkingUrl(stream.dashAudioUrls, {
          signal: controller.signal,
          onProgress: (pct, loaded, total) => {
            emitProgress(
              72 + Math.round((pct || 0) * 0.2),
              videoRes.bytes.byteLength + (loaded || 0),
              total,
              'downloading'
            );
          },
          minBytes: 1024,
        });
        emitProgress(94, videoRes.bytes.byteLength + audioRes.bytes.byteLength, 0, 'muxing');
        muxedBytes = muxMp4VideoAudio(videoRes.bytes, audioRes.bytes);
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        dashErr = err;
      }

      if (muxedBytes) {
        finalBytes = muxedBytes;
      } else if (Array.isArray(stream.fallbackVideoUrls) && stream.fallbackVideoUrls.length > 0) {
        const res = await fetchFirstWorkingUrl(stream.fallbackVideoUrls, {
          signal: controller.signal,
          onProgress: emitProgress,
          minBytes: 4096,
        });
        finalBytes = res.bytes;
      } else {
        throw dashErr || new Error('Facebook DASH video download failed.');
      }

      ext = 'mp4';
      mimeType = 'video/mp4';
      emitProgress(100, finalBytes.byteLength, finalBytes.byteLength);
    } else if (stream.mode === 'tiktok_mp3' || stream.mode === 'facebook_mp3') {
      // 1. Prefer standalone audio stream (TikTok music URL or Facebook DASH audio M4A)
      let audioResult = null;
      if (Array.isArray(stream.audioUrls) && stream.audioUrls.length > 0) {
        try {
          const res = await fetchFirstWorkingUrl(stream.audioUrls, {
            signal: controller.signal,
            onProgress: onDownloadProgress,
            minBytes: 1024,
          });
          const detected = detectAudioExt(res.contentType, res.bytes);
          audioResult = {
            bytes: res.bytes,
            ext: detected.ext,
            mimeType: detected.mimeType,
          };
        } catch (err) {
          if (err?.name === 'AbortError') throw err;
          // Fall back to MP4 video audio below
        }
      }

      // 2. Fallback: download MP4 and extract/decode audio
      if (!audioResult && Array.isArray(stream.videoUrls) && stream.videoUrls.length > 0) {
        const mp4Res = await fetchFirstWorkingUrl(stream.videoUrls, {
          signal: controller.signal,
          onProgress: onDownloadProgress,
          minBytes: 4096,
        });
        const extracted = extractAudioFromMp4(mp4Res.bytes);
        audioResult = extracted || {
          bytes: mp4Res.bytes,
          ext: 'm4a',
          mimeType: 'audio/mp4',
        };
      }

      if (!audioResult) {
        const label = stream.mode === 'facebook_mp3' ? 'Facebook' : 'TikTok';
        throw new Error(`${label} audio stream expired or blocked. Refresh the tab and try again.`);
      }

      finalBytes = audioResult.bytes;
      ext = audioResult.ext;
      mimeType = audioResult.mimeType;
    } else if (stream.mode === 'hls') {
      const result = await downloadHlsStream(stream.url, {
        expectedExt: stream.expectedExt,
        expectedMime: stream.expectedMime,
        signal: controller.signal,
        onProgress: onDownloadProgress,
      });
      finalBytes = result.bytes;
      ext = result.ext || stream.expectedExt || 'mp3';
      mimeType = result.mimeType || stream.expectedMime || 'audio/mpeg';
    } else {
      const result = await downloadProgressiveStream(stream.url, {
        signal: controller.signal,
        onProgress: onDownloadProgress,
      });
      finalBytes = result.bytes;
      ext = result.ext || stream.expectedExt || 'mp3';
      mimeType = result.mimeType || stream.expectedMime || 'audio/mpeg';
    }

    // Convert M4A / AAC / OGG / MP4 audio into genuine 192kbps MP3 when user requested MP3
    if (wantMp3 && ext !== 'mp3') {
      emitProgress(68, finalBytes.byteLength, 0, 'converting');
      finalBytes = await convertAudioToMp3(finalBytes, {
        bitrate: 192,
        signal: controller.signal,
        onProgress: (p) => {
          emitProgress(68 + Math.round((p || 0) * 0.31), finalBytes.byteLength, 0, 'converting');
        },
      });
      ext = 'mp3';
      mimeType = 'audio/mpeg';
    }

    emitProgress(100, finalBytes.byteLength, finalBytes.byteLength);

    // Embed ID3v2.3 metadata & optional cover artwork into MP3 files (SoundCloud & TikTok MP3)
    if (ext === 'mp3') {
      const wantMeta = settings?.embedMetadata !== false;
      const wantCover = settings?.embedCoverArt !== false;

      if (wantMeta || wantCover) {
        const coverBytes = wantCover
          ? await fetchCoverArt(track.artworkUrl, controller.signal)
          : null;
        const defaultPlatformName =
          track.platform === 'tiktok'
            ? 'TikTok'
            : track.platform === 'facebook'
            ? 'Facebook'
            : '';
        finalBytes = writeId3v2Tag(finalBytes, {
          title: wantMeta ? track.musicTitle || track.title : '',
          artist: wantMeta ? track.artist : '',
          album: wantMeta ? track.album || track.playlistTitle || defaultPlatformName : '',
          genre: wantMeta ? track.genre || defaultPlatformName : '',
          year: wantMeta ? track.year || '' : '',
          comment: wantMeta
            ? track.permalinkUrl
              ? `Downloaded from ${track.permalinkUrl}`
              : 'Media Downloader Pro'
            : '',
          coverBytes,
        });
      } else {
        // User opted out of both metadata and cover art: strip any pre-existing ID3v2 cover tag
        finalBytes = stripExistingId3v2(finalBytes);
      }
    }

    // Use application/octet-stream so Chrome strictly honors our exact extension (.m4a, .mp3, .aac, .mp4)
    // instead of rewriting audio/mp4 (.m4a) into .mp4 on macOS/Windows.
    const blob = new Blob([finalBytes], { type: 'application/octet-stream' });
    const blobUrl = URL.createObjectURL(blob);

    return {
      blobUrl,
      ext,
      mimeType,
      size: finalBytes.byteLength,
    };
  } finally {
    activeControllers.delete(jobId);
  }
}
