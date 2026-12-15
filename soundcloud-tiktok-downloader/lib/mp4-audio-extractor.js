// Pure JavaScript MP4 (ISO BMFF) AAC Audio Track Extractor
// Parses moov -> trak (soun) -> mdia -> minf -> stbl (stsd/esds, stsz, stsc, stco/co64)
// and wraps extracted raw AAC frames with 7-byte ADTS headers so audio plays cleanly
// even when TikTok's standalone music.playUrl is unavailable.

import { concatUint8Arrays } from './utils.js';

function readU32(view, off) {
  return view.getUint32(off, false);
}

function readU16(view, off) {
  return view.getUint16(off, false);
}

function readType(bytes, off) {
  return String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
}

function iterateBoxes(bytes, view, start, end) {
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = readU32(view, offset);
    const type = readType(bytes, offset + 4);
    let headerSize = 8;

    if (size === 1) {
      if (offset + 16 > end) break;
      const hi = readU32(view, offset + 8);
      const lo = readU32(view, offset + 12);
      size = hi * 0x100000000 + lo;
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }

    if (size < headerSize || offset + size > end) break;
    boxes.push({
      type,
      start: offset,
      dataStart: offset + headerSize,
      end: offset + size,
    });
    offset += size;
  }
  return boxes;
}

function findBox(bytes, view, start, end, type) {
  const boxes = iterateBoxes(bytes, view, start, end);
  return boxes.find((b) => b.type === type) || null;
}

/**
 * Parse AudioSpecificConfig inside esds box to get AAC profile, samplingFrequencyIndex, channelConfig.
 */
function parseAudioConfigFromStsd(bytes, view, stsdBox) {
  // stsd fullbox: 4 bytes version/flags + 4 bytes entry_count
  const entryStart = stsdBox.dataStart + 8;
  const entries = iterateBoxes(bytes, view, entryStart, stsdBox.end);
  const mp4a = entries.find((b) => b.type === 'mp4a');
  if (!mp4a) return null;

  // AudioSampleEntry header is 28 bytes after box header
  const childStart = mp4a.dataStart + 28;
  const channelCount = readU16(view, mp4a.dataStart + 16) || 2;
  const sampleRateFixed = readU32(view, mp4a.dataStart + 24) >>> 16;

  // Default AAC-LC config fallback
  let audioObjectType = 2; // AAC-LC
  let freqIdx = sampleRateToIndex(sampleRateFixed || 44100);
  let chanCfg = Math.min(7, Math.max(1, channelCount));

  // Search for esds box inside mp4a (or wave -> esds)
  const children = iterateBoxes(bytes, view, childStart, mp4a.end);
  let esds = children.find((b) => b.type === 'esds');
  if (!esds) {
    const wave = children.find((b) => b.type === 'wave');
    if (wave) {
      esds = findBox(bytes, view, wave.dataStart, wave.end, 'esds');
    }
  }

  if (esds) {
    // Scan descriptor tags for DecoderSpecificInfo (tag 0x05)
    let p = esds.dataStart + 4; // skip fullbox version/flags
    const limit = esds.end;
    while (p + 2 < limit) {
      const tag = bytes[p++];
      let len = 0;
      let b;
      let count = 0;
      do {
        if (p >= limit) break;
        b = bytes[p++];
        len = (len << 7) | (b & 0x7f);
        count++;
      } while ((b & 0x80) !== 0 && count < 4);

      if (tag === 0x03) {
        // ES_DescrTag: ES_ID(2) + flags(1)
        if (p + 3 > limit) break;
        const flags = bytes[p + 2];
        p += 3;
        if (flags & 0x80) p += 2;
        if (flags & 0x40) p += 1 + bytes[p];
        if (flags & 0x20) p += 2;
      } else if (tag === 0x04) {
        // DecoderConfigDescrTag: 13 fixed bytes before nested DecoderSpecificInfo
        p += 13;
      } else if (tag === 0x05 && len >= 2 && p + 2 <= limit) {
        const b0 = bytes[p];
        const b1 = bytes[p + 1];
        audioObjectType = (b0 >> 3) & 0x1f;
        freqIdx = ((b0 & 0x07) << 1) | ((b1 >> 7) & 0x01);
        chanCfg = (b1 >> 3) & 0x0f;
        break;
      } else {
        p += len;
      }
    }
  }

  return { audioObjectType, freqIdx, chanCfg };
}

function sampleRateToIndex(rate) {
  const table = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const idx = table.indexOf(rate);
  return idx !== -1 ? idx : 4; // 44100 Hz default
}

function buildAdtsHeader(frameLength, profile, freqIdx, chanCfg) {
  const fullLen = frameLength + 7;
  const header = new Uint8Array(7);
  const adtsProfile = Math.max(0, (profile || 2) - 1) & 0x03;

  header[0] = 0xff;
  header[1] = 0xf1; // MPEG-4, Layer 0, no CRC
  header[2] = (adtsProfile << 6) | ((freqIdx & 0x0f) << 2) | ((chanCfg >> 2) & 0x01);
  header[3] = ((chanCfg & 0x03) << 6) | ((fullLen >> 11) & 0x03);
  header[4] = (fullLen >> 3) & 0xff;
  header[5] = ((fullLen & 0x07) << 5) | 0x1f;
  header[6] = 0xfc;
  return header;
}

/**
 * Extract the AAC audio track from an MP4 Uint8Array into a playable ADTS AAC Uint8Array.
 * Returns null if the MP4 has no standard AAC audio track.
 */
export function extractAudioFromMp4(mp4Bytes) {
  if (!mp4Bytes || mp4Bytes.byteLength < 64) return null;
  const view = new DataView(mp4Bytes.buffer, mp4Bytes.byteOffset, mp4Bytes.byteLength);

  const moov = findBox(mp4Bytes, view, 0, mp4Bytes.byteLength, 'moov');
  if (!moov) return null;

  const traks = iterateBoxes(mp4Bytes, view, moov.dataStart, moov.end).filter(
    (b) => b.type === 'trak'
  );

  for (const trak of traks) {
    const mdia = findBox(mp4Bytes, view, trak.dataStart, trak.end, 'mdia');
    if (!mdia) continue;

    const hdlr = findBox(mp4Bytes, view, mdia.dataStart, mdia.end, 'hdlr');
    if (!hdlr || hdlr.dataStart + 12 > hdlr.end) continue;
    const handlerType = readType(mp4Bytes, hdlr.dataStart + 8);
    if (handlerType !== 'soun') continue;

    const minf = findBox(mp4Bytes, view, mdia.dataStart, mdia.end, 'minf');
    if (!minf) continue;
    const stbl = findBox(mp4Bytes, view, minf.dataStart, minf.end, 'stbl');
    if (!stbl) continue;

    const stsd = findBox(mp4Bytes, view, stbl.dataStart, stbl.end, 'stsd');
    const stsz = findBox(mp4Bytes, view, stbl.dataStart, stbl.end, 'stsz');
    const stsc = findBox(mp4Bytes, view, stbl.dataStart, stbl.end, 'stsc');
    const stco = findBox(mp4Bytes, view, stbl.dataStart, stbl.end, 'stco');
    const co64 = findBox(mp4Bytes, view, stbl.dataStart, stbl.end, 'co64');

    if (!stsd || !stsz || !stsc || (!stco && !co64)) continue;

    const audioCfg = parseAudioConfigFromStsd(mp4Bytes, view, stsd);
    if (!audioCfg) continue;

    // 1. Sample sizes (stsz)
    const defaultSize = readU32(view, stsz.dataStart + 4);
    const sampleCount = readU32(view, stsz.dataStart + 8);
    if (sampleCount === 0) continue;

    const sampleSizes = new Uint32Array(sampleCount);
    if (defaultSize > 0) {
      sampleSizes.fill(defaultSize);
    } else {
      for (let i = 0; i < sampleCount; i++) {
        sampleSizes[i] = readU32(view, stsz.dataStart + 12 + i * 4);
      }
    }

    // 2. Chunk offsets (stco / co64)
    const chunkOffsets = [];
    if (stco) {
      const count = readU32(view, stco.dataStart + 4);
      for (let i = 0; i < count; i++) {
        chunkOffsets.push(readU32(view, stco.dataStart + 8 + i * 4));
      }
    } else if (co64) {
      const count = readU32(view, co64.dataStart + 4);
      for (let i = 0; i < count; i++) {
        const hi = readU32(view, co64.dataStart + 8 + i * 8);
        const lo = readU32(view, co64.dataStart + 12 + i * 8);
        chunkOffsets.push(hi * 0x100000000 + lo);
      }
    }

    // 3. Sample-to-chunk map (stsc)
    const stscCount = readU32(view, stsc.dataStart + 4);
    const stscEntries = [];
    for (let i = 0; i < stscCount; i++) {
      const base = stsc.dataStart + 8 + i * 12;
      stscEntries.push({
        firstChunk: readU32(view, base),
        samplesPerChunk: readU32(view, base + 4),
      });
    }

    // 4. Reassemble AAC frames wrapped in ADTS headers
    const outParts = [];
    let sampleIdx = 0;

    for (let chunkIdx = 0; chunkIdx < chunkOffsets.length && sampleIdx < sampleCount; chunkIdx++) {
      const chunkNum = chunkIdx + 1;
      let samplesInChunk = 1;
      for (let e = stscEntries.length - 1; e >= 0; e--) {
        if (chunkNum >= stscEntries[e].firstChunk) {
          samplesInChunk = stscEntries[e].samplesPerChunk;
          break;
        }
      }

      let cursor = chunkOffsets[chunkIdx];
      for (let s = 0; s < samplesInChunk && sampleIdx < sampleCount; s++) {
        const sz = sampleSizes[sampleIdx++];
        if (sz > 0 && cursor + sz <= mp4Bytes.byteLength) {
          outParts.push(
            buildAdtsHeader(sz, audioCfg.audioObjectType, audioCfg.freqIdx, audioCfg.chanCfg)
          );
          outParts.push(mp4Bytes.subarray(cursor, cursor + sz));
        }
        cursor += sz;
      }
    }

    if (outParts.length > 0) {
      return {
        bytes: concatUint8Arrays(outParts),
        ext: 'aac',
        mimeType: 'audio/aac',
      };
    }
  }

  return null;
}
