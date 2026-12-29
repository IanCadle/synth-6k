#!/usr/bin/env node
// Synth-6K Lossless Container Section Repacker CLI (tools/s6k-repack.mjs)
// Converts existing `.s6k` containers losslessly between NTCB grid encodings
// (`rans32` <-> `lz4` <-> `raw`) and MESO payload encodings (`lz4` <-> `raw` | `strip`)
// WITHOUT touching or re-quantizing CORE, MLP ABAC32 weights, NCAP, or auxiliary sections.
// Also exports `replaceOrAppendS6kSection()` for lossless container-level section injection.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  S6K_CODEC_LIMITS,
  S6kFormatError,
  crc32c,
  decodeMesoSection,
  decodeNtcbSection,
  decodeS6k,
  encodeMesoSection,
  lz4BlockEncode,
  rans4EncodeRgbaGroup,
} from '../src/s6k-codec.js';
import {
  S6K_CHANNEL_MASK,
  S6K_CODEC,
  S6K_FOURCC,
  S6K_MESO_CODEC,
  S6K_NTCB_FLAG,
} from '../src/s6k-schema.js';

const FOURCC_TO_NAME = Object.fromEntries(Object.entries(S6K_FOURCC).map(([k, v]) => [v, k]));

const DEFAULT_SECTION_CODEC = Object.freeze({
  [S6K_FOURCC.NCAP]: S6K_CODEC.ABAC32_NCAP,
  [S6K_FOURCC.NTCB]: S6K_CODEC.RANS_NTCB,
  [S6K_FOURCC.MESO]: S6K_CODEC.MESO_TILE,
});

function toU8(input, label = '.s6k bytes') {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new S6kFormatError(`Invalid ${label}: expected Uint8Array or ArrayBuffer`, 'INVALID_INPUT');
}

function unorm8ExpandMul(bits) {
  return (bits >= 1 && bits <= 7) ? Math.floor(255 / ((1 << bits) - 1)) : 1;
}

function bytesEqual(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function typedViewBytes(view) {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

function detectNtcbGridMode(flags) {
  if ((flags & S6K_NTCB_FLAG.RAW_GRIDS) !== 0) return 'raw';
  if ((flags & S6K_NTCB_FLAG.LZ4_GRIDS) !== 0) return 'lz4';
  return 'rans32';
}

function normalizeGridMode(mode) {
  if (mode === undefined || mode === null || mode === 'keep') return 'keep';
  if (mode === 'rans' || mode === 'rans32') return 'rans32';
  if (mode === 'lz4' || mode === 'raw') return mode;
  throw new S6kFormatError(`Invalid --grids mode "${mode}" (expected keep|rans32|lz4|raw)`, 'INVALID_REPACK_OPTION');
}

function normalizeMesoMode(mode) {
  if (mode === undefined || mode === null || mode === 'keep') return 'keep';
  if (mode === 'lz4' || mode === 'raw' || mode === 'strip') return mode;
  throw new S6kFormatError(`Invalid --meso mode "${mode}" (expected keep|lz4|raw|strip)`, 'INVALID_REPACK_OPTION');
}

function resolveFourcc(fourccOrName) {
  if (typeof fourccOrName === 'string') {
    const key = fourccOrName.trim().toUpperCase();
    const val = S6K_FOURCC[key];
    if (!val) {
      throw new S6kFormatError(`Unknown .s6k section fourcc name: "${fourccOrName}"`, 'UNKNOWN_SECTION');
    }
    return { fourcc: val, name: key };
  }
  if (typeof fourccOrName === 'number' && Number.isSafeInteger(fourccOrName) && fourccOrName > 0 && fourccOrName <= 0xffffffff) {
    const name = FOURCC_TO_NAME[fourccOrName];
    if (!name) {
      throw new S6kFormatError(`Unknown .s6k section fourcc: 0x${fourccOrName.toString(16)}`, 'UNKNOWN_SECTION');
    }
    return { fourcc: fourccOrName, name };
  }
  throw new S6kFormatError(`Invalid section identifier: ${fourccOrName}`, 'UNKNOWN_SECTION');
}

/**
 * Parse a validated `.s6k` binary container into its verbatim 64-byte header and raw section slices.
 */
export function parseS6kContainer(inputBytes) {
  const u8 = toU8(inputBytes, '.s6k container');
  const decoded = decodeS6k(u8);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const sectionCount = dv.getUint16(0x1c, true);
  const header64 = new Uint8Array(64);
  header64.set(u8.subarray(0, 64));

  const sections = [];
  for (let i = 0; i < sectionCount; i++) {
    const dirOff = S6K_CODEC_LIMITS.HEADER_BYTES + i * S6K_CODEC_LIMITS.DIR_ENTRY_BYTES;
    const fourcc = dv.getUint32(dirOff + 0, true);
    const codec = dv.getUint16(dirOff + 4, true);
    const words = dv.getUint16(dirOff + 6, true);
    const offset = dv.getUint32(dirOff + 8, true);
    const length = dv.getUint32(dirOff + 12, true);
    const rawBytes = new Uint8Array(length);
    rawBytes.set(u8.subarray(offset, offset + length));
    sections.push({
      fourcc,
      name: FOURCC_TO_NAME[fourcc] || `0x${fourcc.toString(16)}`,
      codec,
      words,
      rawBytes,
    });
  }
  return { header64, sections, decoded };
}

/**
 * Assemble a valid `.s6k` container from a 64-byte header template and raw section entries,
 * updating ONLY `totalBytes` (0x0C), `sectionCount` (0x1C), directory entries, and `crc32c` (0x10).
 */
export function assembleS6kContainer(header64, sections) {
  if (!(header64 instanceof Uint8Array) || header64.byteLength !== S6K_CODEC_LIMITS.HEADER_BYTES) {
    throw new S6kFormatError('Invalid .s6k header64 template', 'INVALID_HEADER');
  }
  if (!Array.isArray(sections) || sections.length < 1 || sections.length > S6K_CODEC_LIMITS.MAX_SECTIONS) {
    throw new S6kFormatError(
      `Invalid .s6k section count: ${sections?.length} (must be 1..${S6K_CODEC_LIMITS.MAX_SECTIONS})`,
      'INVALID_SECTION_COUNT',
    );
  }

  const seen = new Set();
  let hasCore = false;
  let payloadTotal = 0;
  for (const s of sections) {
    if (seen.has(s.fourcc)) {
      throw new S6kFormatError(`Duplicate .s6k section: ${s.name ?? s.fourcc}`, 'DUPLICATE_SECTION');
    }
    seen.add(s.fourcc);
    if (s.fourcc === S6K_FOURCC.CORE) hasCore = true;
    if (!(s.rawBytes instanceof Uint8Array) || s.rawBytes.byteLength === 0) {
      throw new S6kFormatError(`Empty payload for section ${s.name ?? s.fourcc}`, 'INVALID_SECTION_LENGTH');
    }
    payloadTotal += s.rawBytes.byteLength;
  }
  if (!hasCore) {
    throw new S6kFormatError('.s6k container missing mandatory CORE section', 'MISSING_CORE');
  }

  const dirBytes = sections.length * S6K_CODEC_LIMITS.DIR_ENTRY_BYTES;
  const totalBytes = S6K_CODEC_LIMITS.HEADER_BYTES + dirBytes + payloadTotal;
  if (totalBytes > S6K_CODEC_LIMITS.MAX_FILE_BYTES) {
    const estMiB = (totalBytes / 1048576).toFixed(2);
    const limMiB = (S6K_CODEC_LIMITS.MAX_FILE_BYTES / 1048576).toFixed(0);
    throw new S6kFormatError(
      `Repacked .s6k size ${totalBytes} B (${estMiB} MiB) exceeds ${S6K_CODEC_LIMITS.MAX_FILE_BYTES} B (${limMiB} MiB) container limit`,
      'FILE_TOO_LARGE',
    );
  }

  const out = new Uint8Array(totalBytes);
  out.set(header64, 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(0x0c, totalBytes, true);
  dv.setUint32(0x10, 0, true);
  dv.setUint16(0x1c, sections.length, true);

  let dataOff = S6K_CODEC_LIMITS.HEADER_BYTES + dirBytes;
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    const dirOff = S6K_CODEC_LIMITS.HEADER_BYTES + i * S6K_CODEC_LIMITS.DIR_ENTRY_BYTES;
    dv.setUint32(dirOff + 0, s.fourcc, true);
    dv.setUint16(dirOff + 4, s.codec, true);
    dv.setUint16(dirOff + 6, s.words, true);
    dv.setUint32(dirOff + 8, dataOff, true);
    dv.setUint32(dirOff + 12, s.rawBytes.byteLength, true);
    out.set(s.rawBytes, dataOff);
    dataOff += s.rawBytes.byteLength;
  }

  const checksum = crc32c(out, 0x14, totalBytes);
  dv.setUint32(0x10, checksum, true);
  return out;
}

/**
 * Losslessly replace an existing section in-place or append a new section to a `.s6k` container,
 * copying every other section (CORE, NTCB, NCAP, etc.) byte-for-byte verbatim.
 */
export function replaceOrAppendS6kSection(inputBytes, fourccOrName, payloadBytes, { codec = null, words = 0 } = {}) {
  const { fourcc, name } = resolveFourcc(fourccOrName);
  const payload = toU8(payloadBytes, `${name} section payload`);
  if (payload.byteLength === 0) {
    throw new S6kFormatError(`Section ${name} payload cannot be empty`, 'INVALID_SECTION_LENGTH');
  }
  const resolvedCodec = codec ?? DEFAULT_SECTION_CODEC[fourcc];
  if (!Number.isInteger(resolvedCodec) || resolvedCodec < 0 || resolvedCodec > S6K_CODEC.MESO_TILE) {
    throw new S6kFormatError(`Codec required for section ${name}`, 'INVALID_SECTION_CODEC');
  }
  if (!Number.isInteger(words) || words < 0 || words > 0xffff) {
    throw new S6kFormatError(`Invalid section words=${words} for ${name}`, 'INVALID_SECTION_WORDS');
  }

  const { header64, sections } = parseS6kContainer(inputBytes);
  const payloadCopy = new Uint8Array(payload.byteLength);
  payloadCopy.set(payload);

  const nextSections = sections.map((s) => ({ ...s }));
  const existingIdx = nextSections.findIndex((s) => s.fourcc === fourcc);
  const entry = { fourcc, name, codec: resolvedCodec, words, rawBytes: payloadCopy };
  if (existingIdx >= 0) {
    nextSections[existingIdx] = entry;
  } else {
    nextSections.push(entry);
  }

  const out = assembleS6kContainer(header64, nextSections);
  decodeS6k(out);
  return out;
}

function encodeRgbaGroupLosslessToRans(rgba, grp, W, H, bits, gridName) {
  const planeLen = W * H;
  const layerBytes = planeLen * 4;
  const base = grp * layerBytes;
  const mul = unorm8ExpandMul(bits);
  const maxQ = (1 << bits) - 1;
  const p0 = new Uint8Array(planeLen);
  const p1 = new Uint8Array(planeLen);
  const p2 = new Uint8Array(planeLen);
  const p3 = new Uint8Array(planeLen);

  if (mul > 1) {
    for (let px = 0; px < planeLen; px++) {
      const o = base + px * 4;
      const v0 = rgba[o + 0];
      const v1 = rgba[o + 1];
      const v2 = rgba[o + 2];
      const v3 = rgba[o + 3];
      if ((v0 % mul) !== 0 || (v1 % mul) !== 0 || (v2 % mul) !== 0 || (v3 % mul) !== 0) {
        const badIdx = (v0 % mul) !== 0 ? 0 : ((v1 % mul) !== 0 ? 1 : ((v2 % mul) !== 0 ? 2 : 3));
        const badVal = rgba[o + badIdx];
        throw new S6kFormatError(
          `Cannot losslessly repack ${gridName}[${grp}] to rANS32 (${bits}-bit, mul=${mul}): byte ${badVal} at px=${px} ch=${badIdx} is not divisible by ${mul}`,
          'NON_LOSSLESS_REPACK',
        );
      }
      const q0 = v0 / mul;
      const q1 = v1 / mul;
      const q2 = v2 / mul;
      const q3 = v3 / mul;
      if (q0 > maxQ || q1 > maxQ || q2 > maxQ || q3 > maxQ) {
        const badQ = Math.max(q0, q1, q2, q3);
        throw new S6kFormatError(
          `Cannot losslessly repack ${gridName}[${grp}] to rANS32 (${bits}-bit, max=${maxQ}): symbol ${badQ} exceeds ${maxQ}`,
          'NON_LOSSLESS_REPACK',
        );
      }
      p0[px] = q0;
      p1[px] = q1;
      p2[px] = q2;
      p3[px] = q3;
    }
  } else {
    for (let px = 0; px < planeLen; px++) {
      const o = base + px * 4;
      p0[px] = rgba[o + 0];
      p1[px] = rgba[o + 1];
      p2[px] = rgba[o + 2];
      p3[px] = rgba[o + 3];
    }
  }
  return rans4EncodeRgbaGroup([p0, p1, p2, p3], W, H, bits);
}

/**
 * Losslessly repack ONLY the 6 RGBA grid groups of a raw NTCB section, preserving the
 * NTCB header, f16 tables, and ABAC32 MLP payload byte-for-byte verbatim (updating only
 * flag bits 0x10/0x20 at byte 1).
 */
function repackNtcbSectionRaw(rawNtcbBytes, targetGrids, decodedNtcb = null, { containerOverheadBytes = 0 } = {}) {
  const dec = decodedNtcb ?? decodeNtcbSection(rawNtcbBytes);
  const currentGrids = detectNtcbGridMode(dec.flags);
  if (targetGrids === 'keep' || targetGrids === currentGrids) {
    const copy = new Uint8Array(rawNtcbBytes.byteLength);
    copy.set(rawNtcbBytes);
    return { bytes: copy, fromMode: currentGrids, toMode: currentGrids };
  }

  const hasAlphaMeta = (dec.flags & S6K_NTCB_FLAG.ALPHA_META) !== 0;
  const hasEmissiveHdr = (dec.flags & S6K_NTCB_FLAG.EMISSIVE_HDR) !== 0;
  const hasEmissiveRamp = hasEmissiveHdr && ((dec.channelMask & S6K_CHANNEL_MASK.EMISSIVE_RAMP) !== 0);
  const K_ext = dec.slots.extCount;
  const headerBytes = 20
    + (16 + K_ext * 2) * 2
    + (hasAlphaMeta ? 6 : 0)
    + (hasEmissiveHdr ? (2 + (hasEmissiveRamp ? 18 : 0)) : 0)
    + (16 * 2 + 8 * 2) * 2
    + (64 * 4 + 16 * 2) * 2;

  const dvIn = new DataView(rawNtcbBytes.buffer, rawNtcbBytes.byteOffset, rawNtcbBytes.byteLength);
  const mlpLen = dvIn.getUint32(headerBytes, true);
  const prefixLen = headerBytes + 4 + mlpLen;

  const newFlags = (dec.flags & ~(S6K_NTCB_FLAG.RAW_GRIDS | S6K_NTCB_FLAG.LZ4_GRIDS))
    | (targetGrids === 'raw' ? S6K_NTCB_FLAG.RAW_GRIDS : 0)
    | (targetGrids === 'lz4' ? S6K_NTCB_FLAG.LZ4_GRIDS : 0);

  const g0LayerBytes = dec.W0 * dec.H0 * 4;
  const g1LayerBytes = dec.W1 * dec.H1 * 4;

  // Upfront exact size check for RAW grids BEFORE allocating multi-megabyte buffers!
  if (targetGrids === 'raw') {
    const estNtcbBytes = prefixLen + (6 * 4) + (4 * g0LayerBytes) + (2 * g1LayerBytes);
    const estContainerBytes = containerOverheadBytes + estNtcbBytes;
    if (estContainerBytes > S6K_CODEC_LIMITS.MAX_FILE_BYTES) {
      const estMiB = (estContainerBytes / 1048576).toFixed(2);
      const limMiB = (S6K_CODEC_LIMITS.MAX_FILE_BYTES / 1048576).toFixed(0);
      throw new S6kFormatError(
        `Repacked .s6k with --grids raw estimated size ${estContainerBytes} B (${estMiB} MiB) exceeds ${S6K_CODEC_LIMITS.MAX_FILE_BYTES} B (${limMiB} MiB) container limit; try --grids lz4 for fast loading within the ${limMiB} MiB limit`,
        'FILE_TOO_LARGE',
      );
    }
  }
  const groups = [];

  for (let grp = 0; grp < 4; grp++) {
    if (targetGrids === 'raw') {
      groups.push(dec.g0Rgba.subarray(grp * g0LayerBytes, (grp + 1) * g0LayerBytes));
    } else if (targetGrids === 'lz4') {
      groups.push(lz4BlockEncode(dec.g0Rgba.subarray(grp * g0LayerBytes, (grp + 1) * g0LayerBytes)));
    } else {
      groups.push(encodeRgbaGroupLosslessToRans(dec.g0Rgba, grp, dec.W0, dec.H0, dec.bits0, 'G0'));
    }
  }
  for (let grp = 0; grp < 2; grp++) {
    if (targetGrids === 'raw') {
      groups.push(dec.g1Rgba.subarray(grp * g1LayerBytes, (grp + 1) * g1LayerBytes));
    } else if (targetGrids === 'lz4') {
      groups.push(lz4BlockEncode(dec.g1Rgba.subarray(grp * g1LayerBytes, (grp + 1) * g1LayerBytes)));
    } else {
      groups.push(encodeRgbaGroupLosslessToRans(dec.g1Rgba, grp, dec.W1, dec.H1, dec.bits1, 'G1'));
    }
  }

  let gridsTotalBytes = 0;
  for (const g of groups) gridsTotalBytes += 4 + g.byteLength;

  const out = new Uint8Array(prefixLen + gridsTotalBytes);
  out.set(rawNtcbBytes.subarray(0, prefixLen), 0);
  out[1] = newFlags;

  const dvOut = new DataView(out.buffer);
  let pos = prefixLen;
  for (const g of groups) {
    dvOut.setUint32(pos, g.byteLength, true);
    pos += 4;
    out.set(g, pos);
    pos += g.byteLength;
  }
  return { bytes: out, fromMode: currentGrids, toMode: targetGrids };
}

function verifyRepackBitExact(origDec, newDec, mesoMode) {
  if (!bytesEqual(typedViewBytes(origDec.coreF32), typedViewBytes(newDec.coreF32))) {
    throw new S6kFormatError('Post-repack verification failed: CORE f32 mismatch', 'REPACK_VERIFY_FAILED');
  }
  if (origDec.sections.NTCB) {
    const a = origDec.sections.NTCB;
    const b = newDec.sections.NTCB;
    if (!b
      || a.W0 !== b.W0 || a.H0 !== b.H0 || a.W1 !== b.W1 || a.H1 !== b.H1
      || a.bits0 !== b.bits0 || a.bits1 !== b.bits1 || a.channelMask !== b.channelMask
      || !bytesEqual(a.g0Rgba, b.g0Rgba)
      || !bytesEqual(a.g1Rgba, b.g1Rgba)
      || !bytesEqual(typedViewBytes(a.uNtcF32), typedViewBytes(b.uNtcF32))
      || !bytesEqual(typedViewBytes(a.pbrWeightsF32), typedViewBytes(b.pbrWeightsF32))) {
      throw new S6kFormatError('Post-repack verification failed: NTCB decoded payload mismatch', 'REPACK_VERIFY_FAILED');
    }
  }
  if (origDec.sections.NCAP) {
    const a = origDec.sections.NCAP;
    const b = newDec.sections.NCAP;
    if (!b || !bytesEqual(typedViewBytes(a.gpuWeightsF32), typedViewBytes(b.gpuWeightsF32))) {
      throw new S6kFormatError('Post-repack verification failed: NCAP gpuWeightsF32 mismatch', 'REPACK_VERIFY_FAILED');
    }
  }
  if (mesoMode === 'strip') {
    if (newDec.sections.MESO !== undefined) {
      throw new S6kFormatError('Post-repack verification failed: MESO section was not stripped', 'REPACK_VERIFY_FAILED');
    }
  } else if (origDec.sections.MESO) {
    const a = origDec.sections.MESO;
    const b = newDec.sections.MESO;
    if (!b
      || !Object.is(a.mesoTileMm, b.mesoTileMm)
      || !Object.is(a.mesoNormalRange, b.mesoNormalRange)
      || a.width !== b.width || a.height !== b.height
      || !bytesEqual(a.rgba, b.rgba)) {
      throw new S6kFormatError('Post-repack verification failed: MESO decoded payload mismatch', 'REPACK_VERIFY_FAILED');
    }
  }
  for (const [secName, origVal] of Object.entries(origDec.sections)) {
    if (secName === 'NTCB' || secName === 'NCAP' || secName === 'MESO') continue;
    const newVal = newDec.sections[secName];
    if (!(origVal instanceof Float32Array) || !(newVal instanceof Float32Array)
      || !bytesEqual(typedViewBytes(origVal), typedViewBytes(newVal))) {
      throw new S6kFormatError(`Post-repack verification failed: section ${secName} mismatch`, 'REPACK_VERIFY_FAILED');
    }
  }
}

/**
 * Losslessly repack a `.s6k` container in memory.
 */
export function repackS6kBytes(inputBytes, { grids = 'keep', meso = 'keep', verify = true } = {}) {
  const targetGrids = normalizeGridMode(grids);
  const targetMeso = normalizeMesoMode(meso);
  const u8 = toU8(inputBytes, '.s6k file');

  const { header64, sections, decoded: origDec } = parseS6kContainer(u8);
  const outSections = [];
  let gridsFrom = null;
  let gridsTo = null;
  let mesoFrom = null;
  let mesoTo = null;

  let otherBytes = 0;
  let keptSections = 0;
  for (const sec of sections) {
    if (sec.fourcc === S6K_FOURCC.MESO && targetMeso === 'strip') continue;
    keptSections++;
    if (sec.fourcc !== S6K_FOURCC.NTCB) {
      otherBytes += sec.rawBytes.byteLength;
    }
  }
  const ntcbOverheadBytes = S6K_CODEC_LIMITS.HEADER_BYTES
    + keptSections * S6K_CODEC_LIMITS.DIR_ENTRY_BYTES
    + otherBytes;

  for (const sec of sections) {
    if (sec.fourcc === S6K_FOURCC.NTCB) {
      const rep = repackNtcbSectionRaw(sec.rawBytes, targetGrids, origDec.sections.NTCB, {
        containerOverheadBytes: ntcbOverheadBytes,
      });
      gridsFrom = rep.fromMode;
      gridsTo = rep.toMode;
      outSections.push({ ...sec, rawBytes: rep.bytes });
    } else if (sec.fourcc === S6K_FOURCC.MESO) {
      const m = origDec.sections.MESO ?? decodeMesoSection(sec.rawBytes);
      mesoFrom = m.payloadCodec === S6K_MESO_CODEC.LZ4 ? 'lz4' : 'raw';
      if (targetMeso === 'strip') {
        mesoTo = 'stripped';
        continue;
      }
      if (targetMeso === 'keep' || targetMeso === mesoFrom) {
        mesoTo = mesoFrom;
        outSections.push({ ...sec, rawBytes: new Uint8Array(sec.rawBytes) });
      } else {
        const nextCodec = targetMeso === 'lz4' ? S6K_MESO_CODEC.LZ4 : S6K_MESO_CODEC.RAW;
        const { bytes: mesoBytes } = encodeMesoSection({
          mesoTileMm: m.mesoTileMm,
          mesoNormalRange: m.mesoNormalRange,
          width: m.width,
          height: m.height,
          payloadCodec: nextCodec,
          rgba: m.rgba,
        });
        mesoTo = targetMeso;
        outSections.push({ ...sec, rawBytes: mesoBytes });
      }
    } else {
      outSections.push({ ...sec, rawBytes: new Uint8Array(sec.rawBytes) });
    }
  }

  let outBytes;
  try {
    outBytes = assembleS6kContainer(header64, outSections);
  } catch (err) {
    if (err instanceof S6kFormatError && err.code === 'FILE_TOO_LARGE') {
      const hint = targetGrids === 'raw'
        ? '; try --grids lz4 for fast loading within the container limit'
        : (targetMeso === 'raw' ? '; try --meso lz4 to stay within the container limit' : '');
      throw new S6kFormatError(`${err.message}${hint}`, 'FILE_TOO_LARGE');
    }
    throw err;
  }
  if (verify) {
    const newDec = decodeS6k(outBytes);
    verifyRepackBitExact(origDec, newDec, targetMeso);
  }

  const inputLen = u8.byteLength;
  const outputLen = outBytes.byteLength;
  return {
    bytes: outBytes,
    stats: {
      slug: origDec.slug,
      inputBytes: inputLen,
      outputBytes: outputLen,
      deltaBytes: outputLen - inputLen,
      ratio: +(outputLen / Math.max(1, inputLen)).toFixed(4),
      gridsFrom,
      gridsTo,
      mesoFrom,
      mesoTo,
      verified: Boolean(verify),
    },
  };
}

function writeAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.s6k-repack.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmpPath, data);
    renameSync(tmpPath, filePath);
  } catch (err) {
    try { if (existsSync(tmpPath)) unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

function collectS6kFiles(targetPath, recursive) {
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (recursive) walk(full);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.s6k')) {
        out.push(full);
      }
    }
  };
  walk(targetPath);
  return out;
}

function printHelp() {
  console.log([
    'Usage: s6k-repack <input.s6k | inputDir> [options]',
    '',
    'Losslessly repack `.s6k` containers between NTCB grid codecs and MESO codecs',
    'without modifying CORE, ABAC32 MLP weights, NCAP, or auxiliary sections.',
    '',
    'Options:',
    '  --grids <keep|rans32|lz4|raw>  Target NTCB grid encoding (default: keep)',
    '  --meso  <keep|lz4|raw|strip>   Target MESO tile encoding or strip (default: keep)',
    '  -o, --out <path>               Output file (single input) or directory (batch)',
    '  --in-place                     Atomically overwrite input file(s) in place',
    '  --recursive                    Recurse into subdirectories when input is a directory',
    '  --no-verify                    Skip post-repack decodeS6k bit-exact self-check',
    '  --json                         Emit machine-readable JSON summary',
    '  --self-test                    Run built-in pure-CPU lossless repack self-tests',
    '  -h, --help                     Show this help message',
  ].join('\n'));
}

export function parseCliArgs(argv) {
  const opts = {
    inputs: [],
    grids: 'keep',
    meso: 'keep',
    out: null,
    inPlace: false,
    recursive: false,
    verify: true,
    json: false,
    selfTest: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--self-test') {
      opts.selfTest = true;
    } else if (arg === '--in-place') {
      opts.inPlace = true;
    } else if (arg === '--recursive' || arg === '-r') {
      opts.recursive = true;
    } else if (arg === '--no-verify') {
      opts.verify = false;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--grids') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --grids');
      opts.grids = argv[++i];
    } else if (arg.startsWith('--grids=')) {
      opts.grids = arg.slice('--grids='.length);
    } else if (arg === '--meso') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --meso');
      opts.meso = argv[++i];
    } else if (arg.startsWith('--meso=')) {
      opts.meso = arg.slice('--meso='.length);
    } else if (arg === '-o' || arg === '--out') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --out');
      opts.out = argv[++i];
    } else if (arg.startsWith('--out=')) {
      opts.out = arg.slice('--out='.length);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      opts.inputs.push(arg);
    }
  }
  opts.grids = normalizeGridMode(opts.grids);
  opts.meso = normalizeMesoMode(opts.meso);
  return opts;
}

const FOLD_PATH_CASE = process.platform === 'win32' || process.platform === 'darwin';
const MAX_REPORTED_CONFLICTS = 50;
const MAX_SUMMARY_CONFLICTS = 10;

function toPathKey(p) {
  return FOLD_PATH_CASE ? p.toLowerCase() : p;
}

function canonicalizePathIdentity(filePath, cache = null) {
  const abs = path.resolve(filePath);
  const statCache = cache?.stat;
  const realCache = cache?.realpath;
  const cachedStat = (p) => {
    if (statCache && statCache.has(p)) return statCache.get(p);
    let st = null;
    try {
      if (existsSync(p)) st = statSync(p, { bigint: true });
    } catch {
      st = null;
    }
    if (statCache) statCache.set(p, st);
    return st;
  };
  const cachedRealpath = (p) => {
    if (realCache && realCache.has(p)) return realCache.get(p);
    let rp = p;
    try {
      rp = realpathSync(p);
    } catch {
      rp = p;
    }
    if (realCache) realCache.set(p, rp);
    return rp;
  };

  const tail = [];
  let cur = abs;
  let curStat = cachedStat(cur);
  while (curStat === null) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.push(path.basename(cur));
    cur = parent;
    curStat = cachedStat(cur);
  }
  const realBase = curStat !== null ? cachedRealpath(cur) : cur;
  const canonical = tail.length > 0 ? path.join(realBase, ...tail.reverse()) : realBase;
  const pathKey = toPathKey(canonical);
  let inodeKey = null;
  let existingIsDir = false;
  let existingNonDirAncestor = null;
  if (tail.length === 0 && curStat !== null) {
    existingIsDir = curStat.isDirectory();
    if (curStat.ino !== 0n) inodeKey = `${curStat.dev}:${curStat.ino}`;
  } else if (tail.length > 0 && curStat !== null && !curStat.isDirectory()) {
    existingNonDirAncestor = cur;
  }
  return { abs, canonical, pathKey, inodeKey, existingIsDir, existingNonDirAncestor };
}

function samePathIdentity(a, b) {
  if (a.pathKey === b.pathKey) return true;
  if (a.inodeKey !== null && b.inodeKey !== null && a.inodeKey === b.inodeKey) return true;
  return false;
}

/**
 * Validate a batch of `{ src, dst }` repack jobs upfront BEFORE any disk writes in O(n) time.
 * Rejects destination collisions (multiple inputs resolving to the same output path/inode),
 * path-type conflicts (file vs parent directory across jobs or existing disk entries),
 * and source-overwrite conflicts (any output aliasing another job's source, or its own source
 * when `--in-place` was not explicitly requested).
 */
export function validateRepackJobPlan(jobs, { inPlace = false } = {}) {
  const idCache = { stat: new Map(), realpath: new Map() };
  const entries = jobs.map((job, index) => ({
    index,
    src: job.src,
    dst: job.dst,
    srcId: canonicalizePathIdentity(job.src, idCache),
    dstId: canonicalizePathIdentity(job.dst, idCache),
  }));

  const conflicts = [];
  let totalConflicts = 0;
  let hasSourceConflict = false;
  let hasPathTypeConflict = false;
  const pushConflict = (c) => {
    totalConflicts++;
    if (c.type === 'SOURCE_OVERWRITE_CONFLICT') hasSourceConflict = true;
    else if (c.type === 'PATH_TYPE_CONFLICT') hasPathTypeConflict = true;
    if (conflicts.length < MAX_REPORTED_CONFLICTS) conflicts.push(c);
  };

  // Pass 1: Destination collisions, disk path-type conflicts, required parent directory prefixes,
  // and O(n) source lookup buckets (by canonical pathKey & existing inodeKey).
  const dstByPathKey = new Map();
  const dstByInodeKey = new Map();
  const requiredParentDirs = new Map();
  const srcByPathKey = new Map();
  const srcByInodeKey = new Map();

  for (const e of entries) {
    // Source buckets
    let sp = srcByPathKey.get(e.srcId.pathKey);
    if (!sp) { sp = []; srcByPathKey.set(e.srcId.pathKey, sp); }
    sp.push(e);
    if (e.srcId.inodeKey !== null) {
      let si = srcByInodeKey.get(e.srcId.inodeKey);
      if (!si) { si = []; srcByInodeKey.set(e.srcId.inodeKey, si); }
      si.push(e);
    }

    // Destination collisions
    const prev = dstByPathKey.get(e.dstId.pathKey)
      ?? (e.dstId.inodeKey !== null ? dstByInodeKey.get(e.dstId.inodeKey) : undefined);
    if (prev !== undefined) {
      pushConflict({
        type: 'OUTPUT_COLLISION',
        jobs: [prev.index, e.index],
        srcA: prev.src,
        srcB: e.src,
        dst: e.dst,
        message: `Destination collision: "${prev.src}" and "${e.src}" both target "${e.dst}"`,
      });
    } else {
      dstByPathKey.set(e.dstId.pathKey, e);
      if (e.dstId.inodeKey !== null) dstByInodeKey.set(e.dstId.inodeKey, e);
    }

    // Existing disk path-type conflicts
    if (e.dstId.existingIsDir) {
      pushConflict({
        type: 'PATH_TYPE_CONFLICT',
        job: e.index,
        src: e.src,
        dst: e.dst,
        message: `Destination path-type conflict: "${e.dst}" is an existing directory`,
      });
    } else if (e.dstId.existingNonDirAncestor !== null) {
      pushConflict({
        type: 'PATH_TYPE_CONFLICT',
        job: e.index,
        src: e.src,
        dst: e.dst,
        blockingAncestor: e.dstId.existingNonDirAncestor,
        message: `Destination path-type conflict: "${e.dst}" requires parent directory "${e.dstId.existingNonDirAncestor}", which exists as a non-directory`,
      });
    }

    // Record strict ancestor directories (stops early once an ancestor is already registered -> O(n + uniqueDirs))
    let curDir = path.dirname(e.dstId.canonical);
    while (true) {
      const dk = toPathKey(curDir);
      if (requiredParentDirs.has(dk)) break;
      requiredParentDirs.set(dk, e);
      const parent = path.dirname(curDir);
      if (parent === curDir) break;
      curDir = parent;
    }
  }

  // Pass 2: Batch file-vs-directory ancestor conflicts (catches BOTH file-then-dir and dir-then-file orders)
  // and O(n) source-overwrite checks against matching source buckets only.
  for (const writer of entries) {
    const childJob = requiredParentDirs.get(writer.dstId.pathKey);
    if (childJob !== undefined) {
      pushConflict({
        type: 'PATH_TYPE_CONFLICT',
        fileJob: writer.index,
        dirChildJob: childJob.index,
        src: writer.src,
        dst: writer.dst,
        childDst: childJob.dst,
        message: `Destination path-type conflict: job #${writer.index + 1} ("${writer.dst}") writes a file where job #${childJob.index + 1} ("${childJob.dst}") requires a parent directory`,
      });
    }

    const byPath = srcByPathKey.get(writer.dstId.pathKey);
    const byInode = writer.dstId.inodeKey !== null ? srcByInodeKey.get(writer.dstId.inodeKey) : undefined;
    if (!byPath && !byInode) continue;
    const seenReaders = new Set();
    const checkBucket = (bucket) => {
      if (!bucket) return;
      for (const reader of bucket) {
        if (seenReaders.has(reader.index)) continue;
        seenReaders.add(reader.index);
        if (writer.index === reader.index && inPlace) continue;
        const reason = writer.index === reader.index
          ? `Output "${writer.dst}" aliases input "${reader.src}" without --in-place`
          : `Job #${writer.index + 1} ("${writer.src}" -> "${writer.dst}") would overwrite job #${reader.index + 1}'s input "${reader.src}"`;
        pushConflict({
          type: 'SOURCE_OVERWRITE_CONFLICT',
          writerJob: writer.index,
          readerJob: reader.index,
          src: writer.src,
          dst: writer.dst,
          clobberedSource: reader.src,
          message: reason,
        });
      }
    };
    checkBucket(byPath);
    checkBucket(byInode);
  }

  if (totalConflicts > 0) {
    const code = hasSourceConflict
      ? 'SOURCE_OVERWRITE_CONFLICT'
      : (hasPathTypeConflict ? 'PATH_TYPE_CONFLICT' : 'OUTPUT_COLLISION');
    const summaryParts = conflicts.slice(0, MAX_SUMMARY_CONFLICTS).map((c) => c.message);
    if (totalConflicts > MAX_SUMMARY_CONFLICTS) {
      summaryParts.push(`... (+${totalConflicts - MAX_SUMMARY_CONFLICTS} more)`);
    }
    const err = new S6kFormatError(`Refusing to repack (${totalConflicts} path conflict(s)): ${summaryParts.join('; ')}`, code);
    err.conflicts = conflicts;
    err.totalConflicts = totalConflicts;
    throw err;
  }

  return entries.map((e) => ({
    src: e.src,
    dst: e.dst,
    atomicInPlace: samePathIdentity(e.srcId, e.dstId),
  }));
}

export function planRepackJobs(opts) {
  const jobs = [];
  for (const rawIn of opts.inputs) {
    const absIn = path.resolve(rawIn);
    if (!existsSync(absIn)) {
      throw new S6kFormatError(`Input not found: ${rawIn}`, 'INPUT_NOT_FOUND');
    }
    const st = statSync(absIn);
    if (st.isDirectory()) {
      const files = collectS6kFiles(absIn, opts.recursive);
      for (const f of files) {
        const rel = path.relative(absIn, f);
        const dest = opts.inPlace ? f : path.join(path.resolve(opts.out), rel);
        jobs.push({ src: f, dst: dest });
      }
    } else if (st.isFile()) {
      let dest;
      if (opts.inPlace) {
        dest = absIn;
      } else {
        const absOut = path.resolve(opts.out);
        const treatAsDir = opts.inputs.length > 1 || (existsSync(absOut) && statSync(absOut).isDirectory());
        dest = treatAsDir ? path.join(absOut, path.basename(absIn)) : absOut;
      }
      jobs.push({ src: absIn, dst: dest });
    }
  }

  if (jobs.length === 0) {
    throw new S6kFormatError('No .s6k files found.', 'NO_INPUT_FILES');
  }

  return validateRepackJobPlan(jobs, { inPlace: Boolean(opts.inPlace) });
}

export async function runSelfTest({ samplePreset: samplePresetOverride = null } = {}) {
  const { default: assert } = await import('node:assert/strict');
  const { encodeS6k } = await import('../src/s6k-codec.js');
  const { CORE_WORDS, S6K_PROFILE } = await import('../src/s6k-schema.js');

  const W0 = 32;
  const H0 = 32;
  const W1 = 16;
  const H1 = 16;
  const g0_q = Uint8Array.from({ length: 16 * W0 * H0 }, (_, i) => (i * 7 + (i >> 4)) & 15);
  const g1_q = Uint8Array.from({ length: 8 * W1 * H1 }, (_, i) => (i * 5 + (i >> 3)) & 31);
  const mesoRgba = Uint8Array.from({ length: 32 * 32 * 4 }, (_, i) => (i * 29 + 17) & 0xff);

  const orig = encodeS6k({
    slug: 'repack_self_test',
    profile: S6K_PROFILE.NTC_1536K,
    seed: 1234,
    coreF32: new Float32Array(CORE_WORDS).map((_, i) => (i === 0 ? 0.5 : (i % 7) * 0.1)),
    extraSections: {
      NTCB: {
        W0, H0, W1, H1, bits0: 4, bits1: 5,
        outMean: new Float32Array(8).fill(0.4),
        outStd: new Float32Array(8).fill(0.15),
        g0Min: new Float32Array(16).fill(-0.5),
        g0Scale: new Float32Array(16).fill(0.05),
        g1Min: new Float32Array(8).fill(-0.3),
        g1Scale: new Float32Array(8).fill(0.03),
        w0_s: new Float32Array(64).fill(0.02),
        b0: new Float32Array(64).fill(0.01),
        w1_s: new Float32Array(64).fill(0.02),
        b1: new Float32Array(64).fill(-0.01),
        w2_s: new Float32Array(16).fill(0.03),
        b2: new Float32Array(16).fill(0.0),
        w0_q: new Int8Array(64 * 56).map((_, i) => (i % 17) - 8),
        w1_q: new Int8Array(64 * 64).map((_, i) => (i % 19) - 9),
        w2_q: new Int8Array(16 * 64).map((_, i) => (i % 15) - 7),
        g0_q,
        g1_q,
        gridCodec: 'rans',
      },
      MESO: {
        mesoTileMm: 120.0,
        mesoNormalRange: 0.25,
        width: 32,
        height: 32,
        payloadCodec: S6K_MESO_CODEC.LZ4,
        rgba: mesoRgba,
      },
    },
  });

  // 1. Full 3-way lossless cycle: rans32 -> lz4 -> raw -> rans32 + MESO lz4 -> raw -> lz4
  const rLz4 = repackS6kBytes(orig, { grids: 'lz4', meso: 'raw' });
  const rRaw = repackS6kBytes(rLz4.bytes, { grids: 'raw', meso: 'lz4' });
  const rBack = repackS6kBytes(rRaw.bytes, { grids: 'rans32', meso: 'lz4' });
  assert.equal(rLz4.stats.gridsTo, 'lz4');
  assert.equal(rLz4.stats.mesoTo, 'raw');
  assert.equal(rRaw.stats.gridsTo, 'raw');
  assert.equal(rBack.stats.gridsTo, 'rans32');
  assert.deepEqual(rBack.bytes, orig, 'rans32 -> lz4 -> raw -> rans32 must round-trip container bytes identically');

  // 2. MESO strip + lossless replaceOrAppendS6kSection re-injection leaves CORE & NTCB byte-identical
  const stripped = repackS6kBytes(orig, { meso: 'strip' });
  assert.equal(decodeS6k(stripped.bytes).sections.MESO, undefined);
  const { bytes: mesoPayload } = encodeMesoSection({
    mesoTileMm: 120.0,
    mesoNormalRange: 0.25,
    width: 32,
    height: 32,
    payloadCodec: S6K_MESO_CODEC.LZ4,
    rgba: mesoRgba,
  });
  const reinjected = replaceOrAppendS6kSection(stripped.bytes, 'MESO', mesoPayload);
  assert.deepEqual(reinjected, orig, 'strip + replaceOrAppendS6kSection must restore exact original container bytes');
  // Replacing existing MESO in-place must NOT duplicate section
  const replaced = replaceOrAppendS6kSection(reinjected, 'MESO', mesoPayload);
  assert.deepEqual(replaced, orig, 'replaceOrAppendS6kSection must replace existing section in-place without duplication');

  // 3. Reject non-quantized RAW bytes when repacking -> rans32 (NON_LOSSLESS_REPACK)
  const nonQuantRgba = new Uint8Array(16 * W0 * H0).fill(5); // 5 % 17 !== 0 for 4-bit G0!
  const rawNonQuant = encodeS6k({
    slug: 'non_quant_raw',
    profile: S6K_PROFILE.NTC_1536K,
    coreF32: new Float32Array(CORE_WORDS),
    extraSections: {
      NTCB: {
        W0, H0, W1, H1, bits0: 4, bits1: 5,
        outMean: new Float32Array(8),
        outStd: new Float32Array(8).fill(1),
        g0Min: new Float32Array(16),
        g0Scale: new Float32Array(16).fill(0.05),
        g1Min: new Float32Array(8),
        g1Scale: new Float32Array(8).fill(0.05),
        w0_s: new Float32Array(64).fill(0.01),
        b0: new Float32Array(64),
        w1_s: new Float32Array(64).fill(0.01),
        b1: new Float32Array(64),
        w2_s: new Float32Array(16).fill(0.01),
        b2: new Float32Array(16),
        w0_q: new Int8Array(64 * 56),
        w1_q: new Int8Array(64 * 64),
        w2_q: new Int8Array(16 * 64),
        g0Rgba: nonQuantRgba,
        g1_q,
        gridCodec: 'raw',
      },
    },
  });
  assert.throws(
    () => repackS6kBytes(rawNonQuant, { grids: 'rans32' }),
    (err) => err instanceof S6kFormatError && err.code === 'NON_LOSSLESS_REPACK',
    'Non-quantized RAW grid must reject lossless -> rans32 with NON_LOSSLESS_REPACK',
  );

  // 4. Real shipped NTCB preset round-trip (if present in repo)
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const samplePreset = samplePresetOverride !== null
    ? samplePresetOverride
    : path.join(repoRoot, 'presets', 'skin', 'skin_fine_young.s6k');
  const total = 4;
  let executed = 3;
  let skipped = 0;
  let sampleStats = null;
  if (samplePreset && existsSync(samplePreset)) {
    const skinBytes = new Uint8Array(readFileSync(samplePreset));
    const toLz4 = repackS6kBytes(skinBytes, { grids: 'lz4' });
    const toRaw = repackS6kBytes(toLz4.bytes, { grids: 'raw' });
    const backRans = repackS6kBytes(toRaw.bytes, { grids: 'rans32' });
    assert.deepEqual(
      decodeS6k(backRans.bytes).sections.NTCB.g0Rgba,
      decodeS6k(skinBytes).sections.NTCB.g0Rgba,
    );
    executed++;
    sampleStats = {
      preset: 'presets/skin/skin_fine_young.s6k',
      ransBytes: skinBytes.byteLength,
      lz4Bytes: toLz4.bytes.byteLength,
      rawBytes: toRaw.bytes.byteLength,
      reencodedRansBytes: backRans.bytes.byteLength,
    };
  } else {
    skipped++;
  }

  return { passed: true, checks: executed, executed, skipped, total, sampleStats };
}

async function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[s6k-repack] ${err.message}`);
    process.exit(2);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (opts.selfTest) {
    try {
      const res = await runSelfTest();
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        const skipNote = res.skipped > 0 ? `, ${res.skipped} skipped` : '';
        console.log(`[s6k-repack] self-test PASS (${res.executed}/${res.total} checks${skipNote})${res.sampleStats ? ` | skin_fine_young: rans=${res.sampleStats.ransBytes} B, lz4=${res.sampleStats.lz4Bytes} B, raw=${res.sampleStats.rawBytes} B` : ''}`);
      }
      process.exit(0);
    } catch (err) {
      console.error(`[s6k-repack] self-test FAIL: ${err.message}`);
      process.exit(1);
    }
  }

  if (opts.inputs.length === 0) {
    console.error('[s6k-repack] Missing input file or directory. Use --help for usage.');
    process.exit(2);
  }
  if (!opts.inPlace && !opts.out) {
    console.error('[s6k-repack] Must specify either --out <path> or --in-place.');
    process.exit(2);
  }
  if (opts.inPlace && opts.out) {
    console.error('[s6k-repack] --in-place and --out are mutually exclusive.');
    process.exit(2);
  }

  let jobs;
  try {
    jobs = planRepackJobs(opts);
  } catch (err) {
    const code = err?.code ?? 'ERROR';
    if (opts.json) {
      console.log(JSON.stringify({
        ok: false,
        code,
        error: err?.message ?? String(err),
        ...(err?.conflicts ? { conflicts: err.conflicts } : null),
        ...(err?.totalConflicts !== undefined ? { totalConflicts: err.totalConflicts } : null),
        count: 0,
        results: [],
      }, null, 2));
    } else {
      console.error(`[s6k-repack] FAIL [${code}] ${err?.message ?? String(err)}`);
    }
    process.exit(1);
  }

  const results = [];
  let hadError = false;
  for (const job of jobs) {
    try {
      const srcBytes = new Uint8Array(readFileSync(job.src));
      const { bytes, stats } = repackS6kBytes(srcBytes, {
        grids: opts.grids,
        meso: opts.meso,
        verify: opts.verify,
      });
      if (job.atomicInPlace) {
        writeAtomic(job.dst, bytes);
      } else {
        const dstDir = path.dirname(job.dst);
        if (!existsSync(dstDir)) mkdirSync(dstDir, { recursive: true });
        writeFileSync(job.dst, bytes);
      }
      results.push({ file: job.src, outFile: job.dst, ok: true, ...stats });
      if (!opts.json) {
        console.log(
          `[s6k-repack] OK ${path.basename(job.src)}: ${stats.inputBytes} B -> ${stats.outputBytes} B (${stats.deltaBytes >= 0 ? '+' : ''}${stats.deltaBytes} B, ${stats.ratio}x) grids=${stats.gridsFrom ?? 'none'}->${stats.gridsTo ?? 'none'} meso=${stats.mesoFrom ?? 'none'}->${stats.mesoTo ?? 'none'}`,
        );
      }
    } catch (err) {
      hadError = true;
      results.push({
        file: job.src,
        outFile: job.dst,
        ok: false,
        code: err?.code ?? 'ERROR',
        error: err?.message ?? String(err),
      });
      if (!opts.json) {
        console.error(`[s6k-repack] FAIL ${job.src}: ${err?.code ? `[${err.code}] ` : ''}${err.message}`);
      }
    }
  }

  if (opts.json) {
    console.log(JSON.stringify({ ok: !hadError, count: results.length, results }, null, 2));
  }
  process.exit(hadError ? 1 : 0);
}

function isDirectCliEntry() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isDirectCliEntry()) {
  await main();
}
