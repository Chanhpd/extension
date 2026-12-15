// Lightweight MPEG-TS (188-byte packet) audio demuxer.
// Extracts elementary audio stream (ADTS AAC / MP3) from MPEG-TS HLS segments
// so downloaded audio plays cleanly as .aac or .mp3 in every player.

import { concatUint8Arrays } from './utils.js';

const TS_PACKET_SIZE = 188;
const SYNC_BYTE = 0x47;

// Common MPEG-TS audio stream_type values in PMT
const AUDIO_STREAM_TYPES = new Set([
  0x03, // MPEG-1 Audio (MP3)
  0x04, // MPEG-2 Audio (MP3)
  0x0f, // ADTS AAC
  0x11, // LATM AAC
]);

/**
 * Detect whether a buffer looks like an MPEG Transport Stream.
 */
export function isMpegTs(bytes) {
  if (!bytes || bytes.byteLength < TS_PACKET_SIZE * 2) return false;
  return bytes[0] === SYNC_BYTE && bytes[TS_PACKET_SIZE] === SYNC_BYTE;
}

/**
 * Detect whether a buffer looks like fragmented MP4 / MP4 container (ftyp / styp / moov / moof).
 */
export function isMp4Container(bytes) {
  if (!bytes || bytes.byteLength < 8) return false;
  const tag = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  return tag === 'ftyp' || tag === 'styp' || tag === 'moov' || tag === 'moof';
}

/**
 * Detect whether a buffer looks like an Ogg container ("OggS").
 */
export function isOggContainer(bytes) {
  if (!bytes || bytes.byteLength < 4) return false;
  return (
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  );
}

/**
 * Demux an MPEG-TS Uint8Array and return the raw elementary audio stream + detected type.
 * @param {Uint8Array} tsBytes
 * @returns {{ data: Uint8Array, streamType: 'aac' | 'mp3' | 'unknown' }}
 */
export function demuxMpegTsAudio(tsBytes) {
  let pmtPid = -1;
  let audioPid = -1;
  let detectedType = 'aac';
  const audioPayloads = [];

  // Pass 1: find PAT (PID 0) -> PMT PID -> audio elementary PID
  for (let offset = 0; offset + TS_PACKET_SIZE <= tsBytes.byteLength; offset += TS_PACKET_SIZE) {
    if (tsBytes[offset] !== SYNC_BYTE) {
      // Attempt to resync
      let found = -1;
      for (let k = offset + 1; k + TS_PACKET_SIZE <= tsBytes.byteLength; k++) {
        if (tsBytes[k] === SYNC_BYTE && (k + TS_PACKET_SIZE >= tsBytes.byteLength || tsBytes[k + TS_PACKET_SIZE] === SYNC_BYTE)) {
          found = k;
          break;
        }
      }
      if (found === -1) break;
      offset = found;
    }

    const pusi = (tsBytes[offset + 1] & 0x40) !== 0;
    const pid = ((tsBytes[offset + 1] & 0x1f) << 8) | tsBytes[offset + 2];
    const afc = (tsBytes[offset + 3] >> 4) & 0x03;

    if ((afc & 0x01) === 0) continue; // no payload
    let payloadStart = offset + 4;
    if ((afc & 0x02) !== 0) {
      const adaptationLen = tsBytes[payloadStart];
      payloadStart += 1 + adaptationLen;
    }
    const packetEnd = offset + TS_PACKET_SIZE;
    if (payloadStart >= packetEnd) continue;

    // PAT (PID 0x0000)
    if (pid === 0x0000 && pmtPid === -1 && pusi) {
      const pointer = tsBytes[payloadStart];
      const tableStart = payloadStart + 1 + pointer;
      if (tableStart + 12 <= packetEnd && tsBytes[tableStart] === 0x00) {
        const sectionLen = ((tsBytes[tableStart + 1] & 0x0f) << 8) | tsBytes[tableStart + 2];
        const entriesEnd = Math.min(tableStart + 3 + sectionLen - 4, packetEnd);
        for (let p = tableStart + 8; p + 4 <= entriesEnd; p += 4) {
          const programNum = (tsBytes[p] << 8) | tsBytes[p + 1];
          if (programNum !== 0) {
            pmtPid = ((tsBytes[p + 2] & 0x1f) << 8) | tsBytes[p + 3];
            break;
          }
        }
      }
      continue;
    }

    // PMT
    if (pid === pmtPid && audioPid === -1 && pusi) {
      const pointer = tsBytes[payloadStart];
      const tableStart = payloadStart + 1 + pointer;
      if (tableStart + 12 <= packetEnd && tsBytes[tableStart] === 0x02) {
        const sectionLen = ((tsBytes[tableStart + 1] & 0x0f) << 8) | tsBytes[tableStart + 2];
        const progInfoLen = ((tsBytes[tableStart + 10] & 0x0f) << 8) | tsBytes[tableStart + 11];
        const entriesEnd = Math.min(tableStart + 3 + sectionLen - 4, packetEnd);
        let p = tableStart + 12 + progInfoLen;
        while (p + 5 <= entriesEnd) {
          const streamType = tsBytes[p];
          const elemPid = ((tsBytes[p + 1] & 0x1f) << 8) | tsBytes[p + 2];
          const esInfoLen = ((tsBytes[p + 3] & 0x0f) << 8) | tsBytes[p + 4];
          if (AUDIO_STREAM_TYPES.has(streamType)) {
            audioPid = elemPid;
            detectedType = streamType === 0x03 || streamType === 0x04 ? 'mp3' : 'aac';
            break;
          }
          p += 5 + esInfoLen;
        }
      }
      continue;
    }

    // Elementary Audio PES packets
    if (audioPid !== -1 && pid === audioPid) {
      let dataStart = payloadStart;
      if (pusi) {
        // Parse PES header: 0x00 0x00 0x01 <stream_id> <len_hi> <len_lo> <flags1> <flags2> <pes_header_len>
        if (
          dataStart + 9 <= packetEnd &&
          tsBytes[dataStart] === 0x00 &&
          tsBytes[dataStart + 1] === 0x00 &&
          tsBytes[dataStart + 2] === 0x01
        ) {
          const pesHeaderDataLen = tsBytes[dataStart + 8];
          dataStart = dataStart + 9 + pesHeaderDataLen;
        }
      }
      if (dataStart < packetEnd) {
        audioPayloads.push(tsBytes.subarray(dataStart, packetEnd));
      }
    }
  }

  if (audioPayloads.length === 0) {
    return { data: tsBytes, streamType: 'unknown' };
  }

  return {
    data: concatUint8Arrays(audioPayloads),
    streamType: detectedType,
  };
}
