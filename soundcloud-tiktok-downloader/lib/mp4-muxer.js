// Pure-JavaScript ISO BMFF (MP4 / fMP4) Video + Audio Muxer
// Combines a video-only MP4 stream and an audio-only M4A/MP4 stream (such as Facebook DASH HD)
// into a single playable MP4 with both video (track 1) and audio (track 2) tracks.
// Supports both Fragmented MP4 (moov+mvex + moof/mdat pairs) and Standard MP4 (moov+stco + mdat).

import { concatUint8Arrays } from './utils.js';

function readU32(view, off) {
  return view.getUint32(off, false);
}

function writeU32(view, off, val) {
  view.setUint32(off, val >>> 0, false);
}

function readU64(view, off) {
  const hi = view.getUint32(off, false);
  const lo = view.getUint32(off + 4, false);
  return hi * 0x100000000 + lo;
}

function writeU64(view, off, val) {
  const hi = Math.floor(val / 0x100000000) >>> 0;
  const lo = (val % 0x100000000) >>> 0;
  view.setUint32(off, hi, false);
  view.setUint32(off + 4, lo, false);
}

function readType(bytes, off) {
  return String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
}

function parseBoxes(bytes, start = 0, end = bytes.byteLength) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes = [];
  let offset = start;

  while (offset + 8 <= end) {
    let size = readU32(view, offset);
    const type = readType(bytes, offset + 4);
    let headerSize = 8;

    if (size === 1) {
      if (offset + 16 > end) break;
      size = readU64(view, offset + 8);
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
      size,
      headerSize,
    });
    offset += size;
  }

  return boxes;
}

function sliceBox(bytes, box) {
  return bytes.slice(box.start, box.end);
}

function makeBox(type, payloads) {
  let payloadLen = 0;
  for (const p of payloads) payloadLen += p.byteLength;
  const totalSize = 8 + payloadLen;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  writeU32(view, 0, totalSize);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  let pos = 8;
  for (const p of payloads) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

function makeDefaultFtyp() {
  const payload = new Uint8Array(20);
  const setStr = (off, s) => {
    for (let i = 0; i < 4; i++) payload[off + i] = s.charCodeAt(i);
  };
  setStr(0, 'isom'); // major_brand
  // minor_version = 512 (0x00000200)
  payload[6] = 0x02;
  setStr(8, 'isom');
  setStr(12, 'iso5');
  setStr(16, 'mp41');
  return makeBox('ftyp', [payload]);
}

function makeDefaultTrex(trackId) {
  const payload = new Uint8Array(24);
  const view = new DataView(payload.buffer);
  // version(1) + flags(3) = 0
  writeU32(view, 4, trackId);
  writeU32(view, 8, 1); // default_sample_description_index
  return makeBox('trex', [payload]);
}

function getTrakHandlerType(trakBytes) {
  const top = parseBoxes(trakBytes, 8, trakBytes.byteLength);
  const mdia = top.find((b) => b.type === 'mdia');
  if (!mdia) return '';
  const mdiaChildren = parseBoxes(trakBytes, mdia.dataStart, mdia.end);
  const hdlr = mdiaChildren.find((b) => b.type === 'hdlr');
  if (!hdlr || hdlr.dataStart + 12 > hdlr.end) return '';
  return readType(trakBytes, hdlr.dataStart + 8);
}

function getTrakTimescale(trakBytes) {
  const top = parseBoxes(trakBytes, 8, trakBytes.byteLength);
  const mdia = top.find((b) => b.type === 'mdia');
  if (!mdia) return 1000;
  const mdiaChildren = parseBoxes(trakBytes, mdia.dataStart, mdia.end);
  const mdhd = mdiaChildren.find((b) => b.type === 'mdhd');
  if (!mdhd) return 1000;
  const view = new DataView(trakBytes.buffer, trakBytes.byteOffset, trakBytes.byteLength);
  const version = trakBytes[mdhd.dataStart];
  const scaleOff = version === 1 ? mdhd.dataStart + 20 : mdhd.dataStart + 12;
  if (scaleOff + 4 > mdhd.end) return 1000;
  return readU32(view, scaleOff) || 1000;
}

function rewriteTkhdTrackId(trakBytes, newTrackId) {
  const cloned = new Uint8Array(trakBytes);
  const view = new DataView(cloned.buffer);
  const children = parseBoxes(cloned, 8, cloned.byteLength);
  const tkhd = children.find((b) => b.type === 'tkhd');
  if (tkhd) {
    const version = cloned[tkhd.dataStart];
    const idOff = version === 1 ? tkhd.dataStart + 20 : tkhd.dataStart + 12;
    if (idOff + 4 <= tkhd.end) {
      writeU32(view, idOff, newTrackId);
    }
  }
  return cloned;
}

function rewriteMvhd(mvhdBytes, nextTrackId) {
  const cloned = new Uint8Array(mvhdBytes);
  const view = new DataView(cloned.buffer);
  const box = parseBoxes(cloned, 0, cloned.byteLength)[0];
  if (!box) return cloned;
  const version = cloned[box.dataStart];
  const nextIdOff = version === 1 ? box.dataStart + 108 : box.dataStart + 96;
  if (nextIdOff + 4 <= box.end) {
    writeU32(view, nextIdOff, nextTrackId);
  }
  return cloned;
}

function rewriteTrexTrackId(trexBytes, newTrackId) {
  const cloned = new Uint8Array(trexBytes);
  const view = new DataView(cloned.buffer);
  const box = parseBoxes(cloned, 0, cloned.byteLength)[0];
  if (box && box.dataStart + 8 <= box.end) {
    writeU32(view, box.dataStart + 4, newTrackId);
  }
  return cloned;
}

function findPrimaryTrak(moovBytes, preferredHandler) {
  const moov = parseBoxes(moovBytes, 0, moovBytes.byteLength)[0];
  if (!moov) return null;
  const traks = parseBoxes(moovBytes, moov.dataStart, moov.end)
    .filter((b) => b.type === 'trak')
    .map((b) => sliceBox(moovBytes, b));
  if (traks.length === 0) return null;
  if (preferredHandler) {
    const exact = traks.find((t) => getTrakHandlerType(t) === preferredHandler);
    if (exact) return exact;
  }
  return traks[0];
}

function extractFragments(bytes, trackId, timescale) {
  const topBoxes = parseBoxes(bytes, 0, bytes.byteLength);
  const fragments = [];
  let seqIdx = 0;

  for (let i = 0; i < topBoxes.length; i++) {
    const box = topBoxes[i];
    if (box.type !== 'moof') continue;

    // Pair with the immediately following mdat (skipping optional free/skip)
    let mdatBox = null;
    for (let j = i + 1; j < topBoxes.length; j++) {
      const next = topBoxes[j];
      if (next.type === 'mdat') {
        mdatBox = next;
        i = j;
        break;
      }
      if (next.type === 'moof') break;
    }
    if (!mdatBox) continue;

    const moofBytes = sliceBox(bytes, box);
    const mdatBytes = sliceBox(bytes, mdatBox);
    const moofView = new DataView(moofBytes.buffer);
    const moofHeader = parseBoxes(moofBytes, 0, moofBytes.byteLength)[0];
    const moofChildren = parseBoxes(moofBytes, moofHeader.dataStart, moofHeader.end);

    let mfhdSeqOff = -1;
    const baseDataOffsetPatches = [];
    let decodeTimeSec = seqIdx * 0.001; // fallback if tfdt is absent
    let foundTfdt = false;

    for (const child of moofChildren) {
      if (child.type === 'mfhd' && child.dataStart + 8 <= child.end) {
        mfhdSeqOff = child.dataStart + 4;
      } else if (child.type === 'traf') {
        const trafChildren = parseBoxes(moofBytes, child.dataStart, child.end);
        for (const tc of trafChildren) {
          if (tc.type === 'tfhd' && tc.dataStart + 8 <= tc.end) {
            const flags =
              (moofBytes[tc.dataStart + 1] << 16) |
              (moofBytes[tc.dataStart + 2] << 8) |
              moofBytes[tc.dataStart + 3];
            writeU32(moofView, tc.dataStart + 4, trackId);
            if ((flags & 0x000001) !== 0 && tc.dataStart + 16 <= tc.end) {
              baseDataOffsetPatches.push(tc.dataStart + 8);
            }
          } else if (tc.type === 'tfdt' && !foundTfdt) {
            const version = moofBytes[tc.dataStart];
            if (version === 1 && tc.dataStart + 12 <= tc.end) {
              decodeTimeSec = readU64(moofView, tc.dataStart + 4) / timescale;
              foundTfdt = true;
            } else if (version === 0 && tc.dataStart + 8 <= tc.end) {
              decodeTimeSec = readU32(moofView, tc.dataStart + 4) / timescale;
              foundTfdt = true;
            }
          }
        }
      }
    }

    fragments.push({
      trackId,
      seqIdx: seqIdx++,
      decodeTimeSec,
      moofBytes,
      mdatBytes,
      mfhdSeqOff,
      baseDataOffsetPatches,
    });
  }

  return fragments;
}

function muxFragmentedMp4(videoBytes, audioBytes) {
  const vTop = parseBoxes(videoBytes);
  const aTop = parseBoxes(audioBytes);

  const vFtypBox = vTop.find((b) => b.type === 'ftyp');
  const vMoovBox = vTop.find((b) => b.type === 'moov');
  const aMoovBox = aTop.find((b) => b.type === 'moov');

  if (!vMoovBox || !aMoovBox) {
    throw new Error('Missing moov box in DASH stream.');
  }

  const ftyp = vFtypBox ? sliceBox(videoBytes, vFtypBox) : makeDefaultFtyp();
  const vMoovBytes = sliceBox(videoBytes, vMoovBox);
  const aMoovBytes = sliceBox(audioBytes, aMoovBox);

  const vMoovChildren = parseBoxes(vMoovBytes, 8, vMoovBytes.byteLength);
  const aMoovChildren = parseBoxes(aMoovBytes, 8, aMoovBytes.byteLength);

  const vMvhdBox = vMoovChildren.find((b) => b.type === 'mvhd');
  if (!vMvhdBox) throw new Error('Missing mvhd box in video stream.');
  const mergedMvhd = rewriteMvhd(sliceBox(vMoovBytes, vMvhdBox), 3);

  const rawVideoTrak = findPrimaryTrak(vMoovBytes, 'vide');
  const rawAudioTrak = findPrimaryTrak(aMoovBytes, 'soun');
  if (!rawVideoTrak || !rawAudioTrak) {
    throw new Error('Could not locate video or audio track in DASH streams.');
  }

  const vTimescale = getTrakTimescale(rawVideoTrak);
  const aTimescale = getTrakTimescale(rawAudioTrak);
  const videoTrak = rewriteTkhdTrackId(rawVideoTrak, 1);
  const audioTrak = rewriteTkhdTrackId(rawAudioTrak, 2);

  // Merge mvex (mehd + video trex + audio trex)
  const vMvexBox = vMoovChildren.find((b) => b.type === 'mvex');
  const aMvexBox = aMoovChildren.find((b) => b.type === 'mvex');

  const mvexParts = [];
  let vTrex = null;
  let aTrex = null;

  if (vMvexBox) {
    const vMvexChildren = parseBoxes(vMoovBytes, vMvexBox.dataStart, vMvexBox.end);
    const mehd = vMvexChildren.find((b) => b.type === 'mehd');
    if (mehd) mvexParts.push(sliceBox(vMoovBytes, mehd));
    const trex = vMvexChildren.find((b) => b.type === 'trex');
    if (trex) vTrex = rewriteTrexTrackId(sliceBox(vMoovBytes, trex), 1);
  }
  if (aMvexBox) {
    const aMvexChildren = parseBoxes(aMoovBytes, aMvexBox.dataStart, aMvexBox.end);
    const trex = aMvexChildren.find((b) => b.type === 'trex');
    if (trex) aTrex = rewriteTrexTrackId(sliceBox(aMoovBytes, trex), 2);
  }

  mvexParts.push(vTrex || makeDefaultTrex(1));
  mvexParts.push(aTrex || makeDefaultTrex(2));
  const mergedMvex = makeBox('mvex', mvexParts);

  const mergedMoov = makeBox('moov', [mergedMvhd, videoTrak, audioTrak, mergedMvex]);

  // Extract & interleave all video and audio moof+mdat fragments in decode-time order
  const vFrags = extractFragments(videoBytes, 1, vTimescale);
  const aFrags = extractFragments(audioBytes, 2, aTimescale);
  if (vFrags.length === 0 || aFrags.length === 0) {
    throw new Error('No media fragments found in DASH streams.');
  }

  const allFrags = [...vFrags, ...aFrags].sort((x, y) => {
    if (Math.abs(x.decodeTimeSec - y.decodeTimeSec) > 1e-6) {
      return x.decodeTimeSec - y.decodeTimeSec;
    }
    if (x.trackId !== y.trackId) return x.trackId - y.trackId;
    return x.seqIdx - y.seqIdx;
  });

  const parts = [ftyp, mergedMoov];
  let currentOffset = ftyp.byteLength + mergedMoov.byteLength;

  for (let i = 0; i < allFrags.length; i++) {
    const frag = allFrags[i];
    const moofView = new DataView(frag.moofBytes.buffer);
    if (frag.mfhdSeqOff >= 0) {
      writeU32(moofView, frag.mfhdSeqOff, i + 1);
    }
    for (const offPos of frag.baseDataOffsetPatches) {
      writeU64(moofView, offPos, currentOffset);
    }
    parts.push(frag.moofBytes, frag.mdatBytes);
    currentOffset += frag.moofBytes.byteLength + frag.mdatBytes.byteLength;
  }

  return concatUint8Arrays(parts);
}

function shiftChunkOffsetsInPlace(trakBytes, delta) {
  const view = new DataView(trakBytes.buffer, trakBytes.byteOffset, trakBytes.byteLength);

  function walk(start, end) {
    const boxes = parseBoxes(trakBytes, start, end);
    for (const b of boxes) {
      if (b.type === 'mdia' || b.type === 'minf' || b.type === 'stbl') {
        walk(b.dataStart, b.end);
      } else if (b.type === 'stco' && b.dataStart + 8 <= b.end) {
        const count = readU32(view, b.dataStart + 4);
        for (let i = 0; i < count; i++) {
          const pos = b.dataStart + 8 + i * 4;
          if (pos + 4 > b.end) break;
          const nextVal = readU32(view, pos) + delta;
          if (nextVal < 0 || nextVal > 0xffffffff) {
            throw new Error('MP4 offset overflow during muxing.');
          }
          writeU32(view, pos, nextVal);
        }
      } else if (b.type === 'co64' && b.dataStart + 8 <= b.end) {
        const count = readU32(view, b.dataStart + 4);
        for (let i = 0; i < count; i++) {
          const pos = b.dataStart + 8 + i * 8;
          if (pos + 8 > b.end) break;
          const nextVal = readU64(view, pos) + delta;
          if (nextVal < 0) {
            throw new Error('MP4 64-bit offset underflow during muxing.');
          }
          writeU64(view, pos, nextVal);
        }
      }
    }
  }

  walk(8, trakBytes.byteLength);
}

function muxStandardMp4(videoBytes, audioBytes) {
  const vTop = parseBoxes(videoBytes);
  const aTop = parseBoxes(audioBytes);

  const vFtypBox = vTop.find((b) => b.type === 'ftyp');
  const vMoovBox = vTop.find((b) => b.type === 'moov');
  const aMoovBox = aTop.find((b) => b.type === 'moov');
  const vMdatBox = vTop.find((b) => b.type === 'mdat');
  const aMdatBox = aTop.find((b) => b.type === 'mdat');

  if (!vMoovBox || !aMoovBox || !vMdatBox || !aMdatBox) {
    throw new Error('Missing moov/mdat boxes in MP4 streams.');
  }

  const ftyp = vFtypBox ? sliceBox(videoBytes, vFtypBox) : makeDefaultFtyp();
  const vMoovBytes = sliceBox(videoBytes, vMoovBox);
  const aMoovBytes = sliceBox(audioBytes, aMoovBox);

  const vMoovChildren = parseBoxes(vMoovBytes, 8, vMoovBytes.byteLength);
  const vMvhdBox = vMoovChildren.find((b) => b.type === 'mvhd');
  if (!vMvhdBox) throw new Error('Missing mvhd box in video stream.');
  const mergedMvhd = rewriteMvhd(sliceBox(vMoovBytes, vMvhdBox), 3);

  const rawVideoTrak = findPrimaryTrak(vMoovBytes, 'vide');
  const rawAudioTrak = findPrimaryTrak(aMoovBytes, 'soun');
  if (!rawVideoTrak || !rawAudioTrak) {
    throw new Error('Could not locate video or audio track in MP4 streams.');
  }

  const videoTrak = rewriteTkhdTrackId(rawVideoTrak, 1);
  const audioTrak = rewriteTkhdTrackId(rawAudioTrak, 2);

  // Measure exact moov size before shifting stco/co64 (in-place patching preserves exact length)
  const mergedMoovSize = 8 + mergedMvhd.byteLength + videoTrak.byteLength + audioTrak.byteLength;
  const newVideoMdatStart = ftyp.byteLength + mergedMoovSize;
  const newAudioMdatStart = newVideoMdatStart + vMdatBox.size;

  shiftChunkOffsetsInPlace(videoTrak, newVideoMdatStart - vMdatBox.start);
  shiftChunkOffsetsInPlace(audioTrak, newAudioMdatStart - aMdatBox.start);

  const mergedMoov = makeBox('moov', [mergedMvhd, videoTrak, audioTrak]);
  const vMdat = sliceBox(videoBytes, vMdatBox);
  const aMdat = sliceBox(audioBytes, aMdatBox);

  return concatUint8Arrays([ftyp, mergedMoov, vMdat, aMdat]);
}

/**
 * Inspect the 4-char video sample entry codec (e.g. 'avc1', 'avc3', 'hvc1', 'hev1', 'vp09', 'av01')
 * from an MP4 buffer's moov -> trak (vide) -> mdia -> minf -> stbl -> stsd box.
 */
export function getMp4VideoCodec(bytes) {
  if (!bytes || bytes.byteLength < 64) return '';
  const top = parseBoxes(bytes, 0, bytes.byteLength);
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) return '';
  const moovBytes = sliceBox(bytes, moov);
  const videTrak = findPrimaryTrak(moovBytes, 'vide');
  if (!videTrak) return '';

  const trakChildren = parseBoxes(videTrak, 8, videTrak.byteLength);
  const mdia = trakChildren.find((b) => b.type === 'mdia');
  if (!mdia) return '';
  const minf = parseBoxes(videTrak, mdia.dataStart, mdia.end).find((b) => b.type === 'minf');
  if (!minf) return '';
  const stbl = parseBoxes(videTrak, minf.dataStart, minf.end).find((b) => b.type === 'stbl');
  if (!stbl) return '';
  const stsd = parseBoxes(videTrak, stbl.dataStart, stbl.end).find((b) => b.type === 'stsd');
  if (!stsd || stsd.dataStart + 16 > stsd.end) return '';

  // stsd fullbox: version/flags (4) + entry_count (4) + first entry size (4) + codec FourCC (4)
  return readType(videTrak, stsd.dataStart + 12).toLowerCase();
}

export function isQuickTimeCompatibleCodec(codec) {
  const c = String(codec || '').toLowerCase();
  return c === 'avc1' || c === 'avc3' || c === 'hvc1' || c === 'hev1' || c === 'mp4v';
}

/**
 * Mux a video-only MP4 and an audio-only MP4/M4A into a single valid MP4 Uint8Array.
 */
export function muxMp4VideoAudio(videoBytes, audioBytes) {
  if (!videoBytes || videoBytes.byteLength < 64 || !audioBytes || audioBytes.byteLength < 64) {
    throw new Error('Invalid video or audio buffer for MP4 muxing.');
  }

  const vTop = parseBoxes(videoBytes);
  const aTop = parseBoxes(audioBytes);
  const vHasMoof = vTop.some((b) => b.type === 'moof');
  const aHasMoof = aTop.some((b) => b.type === 'moof');

  if (vHasMoof && aHasMoof) {
    return muxFragmentedMp4(videoBytes, audioBytes);
  }
  if (!vHasMoof && !aHasMoof) {
    return muxStandardMp4(videoBytes, audioBytes);
  }

  throw new Error('Mixed fragmented and non-fragmented MP4 streams cannot be muxed directly.');
}
