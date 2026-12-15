// In-browser Audio -> MP3 converter using Chrome's native OfflineAudioContext decoder
// + bundled LAME MP3 encoder (lib/vendor/lame.min.js). Zero external servers, 100% offline.

import { concatUint8Arrays } from './utils.js';

function floatToInt16(floatArr) {
  const out = new Int16Array(floatArr.length);
  for (let i = 0; i < floatArr.length; i++) {
    const s = Math.max(-1, Math.min(1, floatArr[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/**
 * Decode any browser-supported audio/video container (M4A, AAC, MP4, OGG, WAV)
 * and encode it into a standard MPEG-1 Layer 3 (.mp3) Uint8Array via LAME.
 */
export async function convertAudioToMp3(
  inputBytes,
  { bitrate = 192, signal, onProgress } = {}
) {
  const lamejs = globalThis.lamejs;
  if (!lamejs || !lamejs.Mp3Encoder) {
    throw new Error('LAME MP3 encoder not loaded.');
  }

  if (signal?.aborted) {
    throw new DOMException('Download cancelled', 'AbortError');
  }

  onProgress?.(5);

  // Use OfflineAudioContext so decoding never touches audio output hardware or autoplay rules
  const arrayBuffer = inputBytes.buffer.slice(
    inputBytes.byteOffset,
    inputBytes.byteOffset + inputBytes.byteLength
  );

  const AudioCtx = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!AudioCtx) {
    throw new Error('OfflineAudioContext is unavailable in this browser.');
  }

  const decodeCtx = new AudioCtx(2, 1, 44100);
  let audioBuffer;
  try {
    audioBuffer = await decodeCtx.decodeAudioData(arrayBuffer);
  } catch (err) {
    throw new Error(`Could not decode audio stream for MP3 conversion: ${err?.message || err}`);
  }

  if (signal?.aborted) {
    throw new DOMException('Download cancelled', 'AbortError');
  }

  onProgress?.(18);

  const numChannels = Math.min(2, Math.max(1, audioBuffer.numberOfChannels || 2));
  const sampleRate = audioBuffer.sampleRate || 44100;
  const totalSamples = audioBuffer.length;

  const leftPcm = floatToInt16(audioBuffer.getChannelData(0));
  const rightPcm =
    numChannels > 1 ? floatToInt16(audioBuffer.getChannelData(1)) : leftPcm;

  const encoder = new lamejs.Mp3Encoder(numChannels, sampleRate, bitrate);
  const mp3Chunks = [];

  const frameSize = 1152;
  // Process ~24 frames (~0.6s of audio) per micro-slice before yielding to keep UI/abort responsive
  const framesPerYield = 24;
  let frameCount = 0;

  for (let offset = 0; offset < totalSamples; offset += frameSize) {
    if (signal?.aborted) {
      throw new DOMException('Download cancelled', 'AbortError');
    }

    const end = Math.min(offset + frameSize, totalSamples);
    const leftSlice = leftPcm.subarray(offset, end);
    const encoded =
      numChannels > 1
        ? encoder.encodeBuffer(leftSlice, rightPcm.subarray(offset, end))
        : encoder.encodeBuffer(leftSlice);

    if (encoded.length > 0) {
      mp3Chunks.push(new Uint8Array(encoded));
    }

    frameCount++;
    if (frameCount % framesPerYield === 0) {
      const pct = Math.min(98, 18 + Math.round((offset / totalSamples) * 80));
      onProgress?.(pct);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Chunks.push(new Uint8Array(flushed));
  }

  onProgress?.(100);
  return concatUint8Arrays(mp3Chunks);
}
