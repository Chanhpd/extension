// Pure JavaScript ID3v2.3 tag writer with UTF-16LE (full Unicode/Vietnamese support)
// and embedded APIC cover artwork for MP3 files.

import { concatUint8Arrays } from './utils.js';

function encodeSynchsafe(value) {
  return new Uint8Array([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ]);
}

function encodeUint32BE(value) {
  return new Uint8Array([
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

function encodeAscii(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0x7f;
  }
  return out;
}

/**
 * Encode string as UTF-16LE with BOM (0xFF 0xFE), used by ID3v2.3 text encoding 0x01.
 */
function encodeUtf16LEWithBom(str) {
  const out = new Uint8Array(2 + str.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[2 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  return out;
}

function buildFrame(frameId, payload) {
  const idBytes = encodeAscii(frameId.slice(0, 4));
  const sizeBytes = encodeUint32BE(payload.byteLength);
  const flags = new Uint8Array([0x00, 0x00]);
  return concatUint8Arrays([idBytes, sizeBytes, flags, payload]);
}

function buildTextFrame(frameId, text) {
  if (!text) return null;
  const encodingByte = new Uint8Array([0x01]); // UTF-16 with BOM
  const encoded = encodeUtf16LEWithBom(String(text));
  return buildFrame(frameId, concatUint8Arrays([encodingByte, encoded]));
}

function buildCommentFrame(text) {
  if (!text) return null;
  // Encoding (1 byte) + Language "eng" (3 bytes) + Short desc UTF-16 BOM + null (4 bytes) + Text
  const header = new Uint8Array([0x01, 0x65, 0x6e, 0x67, 0xff, 0xfe, 0x00, 0x00]);
  const body = encodeUtf16LEWithBom(String(text));
  return buildFrame('COMM', concatUint8Arrays([header, body]));
}

function detectImageMime(bytes) {
  if (bytes.byteLength >= 4) {
    // PNG magic: 89 50 4E 47
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return 'image/png';
    }
    // JPEG magic: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    // WebP magic: RIFF....WEBP
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes.byteLength >= 12 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45
    ) {
      return 'image/webp';
    }
  }
  return 'image/jpeg';
}

function buildApicFrame(imageBytes) {
  if (!imageBytes || imageBytes.byteLength < 16) return null;
  const mime = detectImageMime(imageBytes);
  const mimeBytes = encodeAscii(mime);
  // [encoding=0x00 (latin1)] [mime\0] [pictureType=0x03 Front Cover] [description\0] [imageBytes]
  const payload = concatUint8Arrays([
    new Uint8Array([0x00]),
    mimeBytes,
    new Uint8Array([0x00, 0x03, 0x00]),
    imageBytes,
  ]);
  return buildFrame('APIC', payload);
}

/**
 * Strip any existing ID3v2 header at the beginning of an MP3 buffer so we don't duplicate tags.
 */
export function stripExistingId3v2(mp3Bytes) {
  if (
    mp3Bytes.byteLength >= 10 &&
    mp3Bytes[0] === 0x49 && // 'I'
    mp3Bytes[1] === 0x44 && // 'D'
    mp3Bytes[2] === 0x33    // '3'
  ) {
    const flags = mp3Bytes[5];
    const tagSize =
      ((mp3Bytes[6] & 0x7f) << 21) |
      ((mp3Bytes[7] & 0x7f) << 14) |
      ((mp3Bytes[8] & 0x7f) << 7) |
      (mp3Bytes[9] & 0x7f);
    const hasFooter = (flags & 0x10) !== 0;
    const totalHeaderSize = 10 + tagSize + (hasFooter ? 10 : 0);
    if (totalHeaderSize > 10 && totalHeaderSize < mp3Bytes.byteLength) {
      return mp3Bytes.subarray(totalHeaderSize);
    }
  }
  return mp3Bytes;
}

/**
 * Attach an ID3v2.3 tag block to an MP3 Uint8Array.
 * @param {Uint8Array} mp3Bytes
 * @param {{ title?: string, artist?: string, album?: string, genre?: string, year?: string, comment?: string, coverBytes?: Uint8Array }} meta
 * @returns {Uint8Array}
 */
export function writeId3v2Tag(mp3Bytes, meta = {}) {
  const frames = [];

  const add = (frame) => {
    if (frame) frames.push(frame);
  };

  add(buildTextFrame('TIT2', meta.title));
  add(buildTextFrame('TPE1', meta.artist));
  add(buildTextFrame('TALB', meta.album));
  add(buildTextFrame('TCON', meta.genre));
  if (meta.year) {
    const yearStr = String(meta.year).slice(0, 4);
    if (/^\d{4}$/.test(yearStr)) {
      add(buildTextFrame('TYER', yearStr));
    }
  }
  add(buildCommentFrame(meta.comment));
  if (meta.coverBytes instanceof Uint8Array && meta.coverBytes.byteLength > 0) {
    add(buildApicFrame(meta.coverBytes));
  }

  if (frames.length === 0) return mp3Bytes;

  const framesData = concatUint8Arrays(frames);
  const header = new Uint8Array(10);
  // "ID3" version 2.3.0, flags 0
  header[0] = 0x49;
  header[1] = 0x44;
  header[2] = 0x33;
  header[3] = 0x03;
  header[4] = 0x00;
  header[5] = 0x00;
  header.set(encodeSynchsafe(framesData.byteLength), 6);

  const cleanAudio = stripExistingId3v2(mp3Bytes);
  return concatUint8Arrays([header, framesData, cleanAudio]);
}
