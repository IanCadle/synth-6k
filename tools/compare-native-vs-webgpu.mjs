#!/usr/bin/env node
// Synth-6K v7.0 Calibrated Cross-API Comparator (tools/compare-native-vs-webgpu.mjs)
// 100% project-agnostic Rev-3 verification harness comparing native Vulkan / DirectX 12 texture dumps
// (RGBA8, RG8, RG16, RGBA16F, BC5, BC7, raw ASTC 4x4 blocks) against a live same-run Dawn WebGPU
// reference bake across ALL locked Rev-3 gates:
//   - Uncompressed: >= 99.8% <= 1 LSB, abs cap <= 1 LSB (same-device) / <= 2 LSB (hw-vs-sw), MAE < 5e-4
//   - BC5 normals:  OpenGL tangent-sphere angular error mean <= 0.05 deg, P99 <= 0.50 deg
//   - BC7 RGBA:     Dawn hardware-decoded PSNR >= 48 dB AND MAE <= 1.5/255
//   - ASTC 4x4:     Independent pure-CPU Khronos Spec C.2 block validation (0 invalid blocks, works
//                   even without GPU sampled ASTC feature!) + decoded PSNR >= 48 dB & MAE <= 1.5/255
//   - Neutrality:   All-mip drift from 0.5 <= 0.004 (skin) / <= 0.006 (textile)
//   - Cutout:       512^2 mips 0..6 coverage drift <= 0.05 AND <16-texel mips alphaScale == 1.0

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import { f16ToF32 as codecF16ToF32, f32ToF16 as codecF32ToF16 } from '../src/s6k-codec.js';
import { S6K_CHANNEL_MASK, resolveChannelSlots } from '../src/s6k-schema.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT_SCHEMA_VERSION = '1.0.0';

// =============================================================================
// 1. IEEE-754 Binary16 (float16) Exact Converter (delegated to src/s6k-codec.js)
//    & Uncompressed Decoders
// =============================================================================
export function f16ToF32(h) {
  return codecF16ToF32(h);
}

export function f32ToF16(v) {
  return codecF32ToF16(v, { nonFinite: 'ieee', overflow: 'inf' });
}

export function decodeUncompressedBytes(bytesInput, format, width, height, {
  exactByteLength = true,
  rowPitchBytes = null,
} = {}) {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RangeError(`Invalid uncompressed dimensions: ${width}x${height}`);
  }
  if (!bytesInput || !ArrayBuffer.isView(bytesInput)) {
    throw new RangeError(`Expected typed byte buffer for ${format}`);
  }
  const srcBytes = bytesInput instanceof Uint8Array
    ? bytesInput
    : new Uint8Array(bytesInput.buffer, bytesInput.byteOffset || 0, bytesInput.byteLength);

  let channels;
  let bytesPerPixel;
  if (format === 'rgba8unorm') { channels = 4; bytesPerPixel = 4; }
  else if (format === 'rg8unorm') { channels = 2; bytesPerPixel = 2; }
  else if (format === 'rg16unorm') { channels = 2; bytesPerPixel = 4; }
  else if (format === 'rg16float') { channels = 2; bytesPerPixel = 4; }
  else if (format === 'rgba16float') { channels = 4; bytesPerPixel = 8; }
  else {
    throw new Error(`Unsupported uncompressed format: ${format}`);
  }

  const pxCount = width * height;
  const tightRowBytes = width * bytesPerPixel;
  const need = tightRowBytes * height;
  let bytes = srcBytes;

  if (rowPitchBytes !== null && rowPitchBytes !== undefined) {
    if (!Number.isInteger(rowPitchBytes) || rowPitchBytes < tightRowBytes) {
      throw new RangeError(`Invalid rowPitchBytes=${rowPitchBytes} for ${format} width=${width} (min ${tightRowBytes})`);
    }
    const minPitchedBytes = (height - 1) * rowPitchBytes + tightRowBytes;
    const fullPitchedBytes = height * rowPitchBytes;
    if (srcBytes.byteLength < minPitchedBytes) {
      throw new RangeError(`${format} pitched buffer too small: ${srcBytes.byteLength} < ${minPitchedBytes}`);
    }
    if (exactByteLength && srcBytes.byteLength !== fullPitchedBytes && srcBytes.byteLength !== minPitchedBytes) {
      throw new RangeError(
        `${format} pitched buffer length mismatch: got ${srcBytes.byteLength}, expected ${fullPitchedBytes} (or ${minPitchedBytes})`,
      );
    }
    if (rowPitchBytes !== tightRowBytes) {
      const tight = new Uint8Array(need);
      for (let y = 0; y < height; y++) {
        tight.set(srcBytes.subarray(y * rowPitchBytes, y * rowPitchBytes + tightRowBytes), y * tightRowBytes);
      }
      bytes = tight;
    } else if (srcBytes.byteLength > need) {
      bytes = srcBytes.subarray(0, need);
    }
  } else {
    if (srcBytes.byteLength < need) {
      throw new RangeError(`${format} buffer too small: ${srcBytes.byteLength} < ${need}`);
    }
    if (exactByteLength && srcBytes.byteLength !== need) {
      throw new RangeError(`${format} buffer length mismatch: got ${srcBytes.byteLength}, expected exact ${need} bytes`);
    }
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (format === 'rgba8unorm') {
    const rawInts = bytes.subarray(0, need);
    const floats = new Float32Array(need);
    const inv = 1.0 / 255.0;
    for (let i = 0; i < need; i++) floats[i] = rawInts[i] * inv;
    return { format, channels: 4, maxInt: 255, isFloat: false, rawInts, floats };
  }
  if (format === 'rg8unorm') {
    const rawInts = bytes.subarray(0, need);
    const floats = new Float32Array(need);
    const inv = 1.0 / 255.0;
    for (let i = 0; i < need; i++) floats[i] = rawInts[i] * inv;
    return { format, channels: 2, maxInt: 255, isFloat: false, rawInts, floats };
  }
  if (format === 'rg16unorm') {
    const count = pxCount * 2;
    const rawInts = new Uint16Array(count);
    const floats = new Float32Array(count);
    const inv = 1.0 / 65535.0;
    for (let i = 0; i < count; i++) {
      const v = dv.getUint16(i * 2, true);
      rawInts[i] = v;
      floats[i] = v * inv;
    }
    return { format, channels: 2, maxInt: 65535, isFloat: false, rawInts, floats };
  }
  if (format === 'rg16float') {
    const count = pxCount * 2;
    const floats = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      floats[i] = f16ToF32(dv.getUint16(i * 2, true));
    }
    return { format, channels: 2, maxInt: 2048, isFloat: true, rawInts: null, floats };
  }
  if (format === 'rgba16float') {
    const count = pxCount * 4;
    const floats = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      floats[i] = f16ToF32(dv.getUint16(i * 2, true));
    }
    return { format, channels: 4, maxInt: 2048, isFloat: true, rawInts: null, floats };
  }
  throw new Error(`Unsupported uncompressed format: ${format}`);
}

// =============================================================================
// 2. Pure-CPU Khronos Data Format Spec BC5 UNORM Decoder (Exact 3-bit Palette)
// =============================================================================
function decodeBc4BlockToChannel(bytes, off, out, stride, chOffset, bx, by, width, height) {
  const e0 = bytes[off];
  const e1 = bytes[off + 1];
  const pal = new Float32Array(8);
  pal[0] = e0 / 255.0;
  pal[1] = e1 / 255.0;
  if (e0 > e1) {
    for (let k = 1; k <= 6; k++) pal[k + 1] = (((7 - k) * e0 + k * e1) / 7.0) / 255.0;
  } else {
    for (let k = 1; k <= 4; k++) pal[k + 1] = (((5 - k) * e0 + k * e1) / 5.0) / 255.0;
    pal[6] = 0.0;
    pal[7] = 1.0;
  }
  // 48-bit index stream across bytes[off+2 .. off+7] little-endian (split into two 24-bit halves to avoid 32-bit overflow)
  const lo24 = bytes[off + 2] | (bytes[off + 3] << 8) | (bytes[off + 4] << 16);
  const hi24 = bytes[off + 5] | (bytes[off + 6] << 8) | (bytes[off + 7] << 16);
  for (let p = 0; p < 16; p++) {
    const px = bx * 4 + (p & 3);
    const py = by * 4 + (p >> 2);
    if (px >= width || py >= height) continue;
    const idx = p < 8 ? ((lo24 >>> (p * 3)) & 7) : ((hi24 >>> ((p - 8) * 3)) & 7);
    out[(py * width + px) * stride + chOffset] = pal[idx];
  }
}

export function decodeBc5UnormImage(blocksInput, width, height) {
  const blocks = blocksInput instanceof Uint8Array
    ? blocksInput
    : new Uint8Array(blocksInput.buffer, blocksInput.byteOffset || 0, blocksInput.byteLength);
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const need = blocksX * blocksY * 16;
  if (blocks.byteLength < need) {
    throw new Error(`BC5 block buffer too small: ${blocks.byteLength} < ${need} for ${width}x${height}`);
  }
  const rgF32 = new Float32Array(width * height * 2);
  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      const off = (by * blocksX + bx) * 16;
      decodeBc4BlockToChannel(blocks, off, rgF32, 2, 0, bx, by, width, height);
      decodeBc4BlockToChannel(blocks, off + 8, rgF32, 2, 1, bx, by, width, height);
    }
  }
  return { width, height, rgF32 };
}

// =============================================================================
// 3. Independent Pure-CPU Khronos Data Format Spec Section C.2 ASTC 4x4 Decoder
// Works on ALL machines even without GPU sampled ASTC feature!
// =============================================================================
const ASTC_TRIT_UNPACK_TABLE = (() => {
  const tbl = new Array(256);
  for (let T = 0; T < 256; T++) {
    let C = 0;
    let t4 = 0;
    let t3 = 0;
    let t2 = 0;
    let t1 = 0;
    let t0 = 0;
    if (((T >> 2) & 0x7) === 0x7) {
      C = (((T >> 5) & 0x7) << 2) | (T & 0x3);
      t4 = 2;
      t3 = 2;
    } else {
      C = T & 0x1F;
      if (((T >> 5) & 0x3) === 0x3) {
        t4 = 2;
        t3 = (T >> 7) & 0x1;
      } else {
        t4 = (T >> 7) & 0x1;
        t3 = (T >> 5) & 0x3;
      }
    }
    if ((C & 0x3) === 0x3) {
      t2 = 2;
      t1 = (C >> 4) & 0x1;
      t0 = (((C >> 3) & 0x1) << 1) | (((C >> 2) & 0x1) & (~((C >> 3) & 0x1) & 0x1));
    } else if (((C >> 2) & 0x3) === 0x3) {
      t2 = 2;
      t1 = 2;
      t0 = C & 0x3;
    } else {
      t2 = (C >> 4) & 0x1;
      t1 = (C >> 2) & 0x3;
      t0 = (((C >> 1) & 0x1) << 1) | ((C & 0x1) & (~((C >> 1) & 0x1) & 0x1));
    }
    tbl[T] = [t0, t1, t2, t3, t4];
  }
  return tbl;
})();

const ASTC_WEIGHT_UNQ_2B = [0, 21, 43, 64];
const ASTC_WEIGHT_UNQ_3B = [0, 9, 18, 27, 37, 46, 55, 64];
const ASTC_WEIGHT_UNQ_4B = [0, 4, 8, 12, 17, 21, 25, 29, 35, 39, 43, 47, 52, 56, 60, 64];

function getBits128(w0, w1, w2, w3, bitPos, count) {
  let out = 0;
  for (let i = 0; i < count; i++) {
    const p = bitPos + i;
    const word = p < 32 ? w0 : (p < 64 ? w1 : (p < 96 ? w2 : w3));
    const bit = (word >>> (p & 31)) & 1;
    out |= (bit << i);
  }
  return out >>> 0;
}

function getBitsRev128(w0, w1, w2, w3, msbPos, count) {
  let out = 0;
  for (let i = 0; i < count; i++) {
    const p = msbPos - i;
    const word = p < 32 ? w0 : (p < 64 ? w1 : (p < 96 ? w2 : w3));
    const bit = (word >>> (p & 31)) & 1;
    out |= (bit << i);
  }
  return out >>> 0;
}

function unpackBiseTritInts(w0, w1, w2, w3, startBit, count, bBits) {
  const out = new Uint32Array(count);
  let pos = startBit;
  let idx = 0;
  const tBitCounts = [2, 2, 1, 2, 1];
  while (idx < count) {
    const grp = Math.min(5, count - idx);
    const m = new Uint32Array(5);
    const tParts = new Uint32Array(5);
    for (let k = 0; k < grp; k++) {
      m[k] = bBits > 0 ? getBits128(w0, w1, w2, w3, pos, bBits) : 0;
      pos += bBits;
      const tb = tBitCounts[k];
      tParts[k] = getBits128(w0, w1, w2, w3, pos, tb);
      pos += tb;
    }
    const T = (tParts[0] & 3)
      | ((tParts[1] & 3) << 2)
      | ((tParts[2] & 1) << 4)
      | ((tParts[3] & 3) << 5)
      | ((tParts[4] & 1) << 7);
    const trits = ASTC_TRIT_UNPACK_TABLE[T];
    for (let k = 0; k < grp; k++) {
      if (trits[k] > 2) return { error: `Illegal ASTC BISE trit ${trits[k]} from T=${T}` };
      out[idx + k] = (trits[k] << bBits) | m[k];
    }
    idx += grp;
  }
  return { values: out, endBit: pos };
}

function unquantizeAstcColor(q, range) {
  if (range === 192) {
    const D = (q >> 6) & 3;
    if (D > 2) return -1;
    const m = q & 63;
    const a = m & 1;
    const A = a ? 0x1FF : 0;
    const fedcb = (m >> 1) & 31;
    const f = (m >> 5) & 1;
    const B = (fedcb << 4) | f;
    const T = ((D * 5 + B) ^ A) & 0x1FF;
    return (A & 0x80) | (T >> 2);
  }
  if (range === 48) {
    const D = (q >> 4) & 3;
    if (D > 2) return -1;
    const m = q & 15;
    const a = m & 1;
    const A = a ? 0x1FF : 0;
    const dcb = (m >> 1) & 7;
    const B = (dcb << 6) | dcb;
    const T = ((D * 22 + B) ^ A) & 0x1FF;
    return (A & 0x80) | (T >> 2);
  }
  return -1;
}

export function decodeAstc4x4BlockSafe(bytes, off, stats = null) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset + off, 16);
  const w0 = dv.getUint32(0, true);
  const w1 = dv.getUint32(4, true);
  const w2 = dv.getUint32(8, true);
  const w3 = dv.getUint32(12, true);
  const out = new Uint8Array(64);

  if ((w0 & 0x1FF) === 0x1FC) {
    if (((w0 >>> 9) & 1) !== 0) return { error: 'Non-LDR void-extent block (bit 9 != 0)' };
    if (((w0 >>> 10) & 3) !== 3) return { error: 'Void-extent reserved bits 10..11 != 11' };
    const r = (w2 & 0xFFFF) >>> 8;
    const g = (w2 >>> 16) >>> 8;
    const b = (w3 & 0xFFFF) >>> 8;
    const a = (w3 >>> 16) >>> 8;
    for (let i = 0; i < 16; i++) {
      out[i * 4 + 0] = r;
      out[i * 4 + 1] = g;
      out[i * 4 + 2] = b;
      out[i * 4 + 3] = a;
    }
    if (stats) stats.voidExtent++;
    return { rgba: out };
  }

  // Decode 11-bit block mode per Khronos Data Format Spec Table C.2.7
  const bm = w0 & 0x7FF;
  const r21 = bm & 3;
  const b32 = (bm >>> 2) & 3;
  if (r21 === 0) {
    const row6Grid = ((bm >>> 7) & 3) === 0 ? `12x${((bm >>> 5) & 3) + 2}` : 'non-4x4';
    return { error: `Illegal ASTC 4x4 block mode (Table C.2.7 bits[1:0]==00, ${row6Grid} grid > 4x4, bm=0x${bm.toString(16)})` };
  }
  if (b32 !== 0) {
    return { error: `Unsupported ASTC 4x4 block mode row (Table C.2.7 bits[3:2]=${b32}, bm=0x${bm.toString(16)})` };
  }
  const R = ((bm >>> 4) & 1) | (r21 << 1);
  const A = (bm >>> 5) & 3;
  const B = (bm >>> 7) & 3;
  const H = (bm >>> 9) & 1;
  const D = (bm >>> 10) & 1;
  if (B + 4 !== 4 || A + 2 !== 4) return { error: `Expected 4x4 weight grid, got ${B + 4}x${A + 2}` };

  let wBits = 0;
  let wTable = null;
  if (H === 0 && R === 4) { wBits = 2; wTable = ASTC_WEIGHT_UNQ_2B; }
  else if (H === 0 && R === 7) { wBits = 3; wTable = ASTC_WEIGHT_UNQ_3B; }
  else if (H === 1 && R === 4) { wBits = 4; wTable = ASTC_WEIGHT_UNQ_4B; }
  else return { error: `Unexpected ASTC weight precision (H=${H}, R=${R}, bm=0x${bm.toString(16)})` };

  const part = (w0 >>> 11) & 3;
  if (part !== 0) return { error: `Expected 1-partition ASTC block, got part=${part}` };
  const cem = (w0 >>> 13) & 15;
  if (cem !== 8 && cem !== 12) return { error: `Expected CEM=8 or CEM=12, got ${cem}` };

  const numColorInts = cem === 8 ? 6 : 8;
  const totalWeightBits = 16 * (D ? 2 : 1) * wBits;
  if (totalWeightBits < 24 || totalWeightBits > 96) return { error: `Illegal ASTC weight bits ${totalWeightBits}` };
  const ccsBits = D ? 2 : 0;
  const availColorBits = 128 - 17 - totalWeightBits - ccsBits;

  let colorRange = 0;
  let colorBBits = 0;
  if (numColorInts === 6 && availColorBits >= 46) { colorRange = 192; colorBBits = 6; }
  else if (numColorInts === 8 && availColorBits >= 61) { colorRange = 192; colorBBits = 6; }
  else if (numColorInts === 8 && availColorBits >= 45) { colorRange = 48; colorBBits = 4; }
  else return { error: `Unsupported color bit budget (ints=${numColorInts}, avail=${availColorBits})` };

  const unpacked = unpackBiseTritInts(w0, w1, w2, w3, 17, numColorInts, colorBBits);
  if (unpacked.error) return { error: unpacked.error };
  if (unpacked.endBit > 128 - totalWeightBits - ccsBits) {
    return { error: `ASTC color bits (${unpacked.endBit}) overlap CCS/weights` };
  }

  const v = new Uint32Array(numColorInts);
  for (let i = 0; i < numColorInts; i++) {
    const uq = unquantizeAstcColor(unpacked.values[i], colorRange);
    if (uq < 0) return { error: `Invalid color unquantization at endpoint ${i}` };
    v[i] = uq;
  }

  const s0 = v[0] + v[2] + v[4];
  const s1 = v[1] + v[3] + v[5];
  if (s1 < s0) return { error: `Unintended blue-contraction: s1=${s1} < s0=${s0}` };

  const e0 = [v[0], v[2], v[4], cem === 12 ? v[6] : 255];
  const e1 = [v[1], v[3], v[5], cem === 12 ? v[7] : 255];
  const ccs = D ? getBits128(w0, w1, w2, w3, 128 - totalWeightBits - 2, 2) : -1;

  if (stats) {
    if (D) stats.dualPlane2b++;
    else if (cem === 8 && wBits === 4) stats.rgb4b++;
    else if (cem === 12 && wBits === 3) stats.rgba3b++;
    else if (cem === 12 && wBits === 4) stats.rgba4b++;
  }

  for (let p = 0; p < 16; p++) {
    if (!D) {
      const wi = getBitsRev128(w0, w1, w2, w3, 127 - p * wBits, wBits);
      const w = wTable[wi];
      for (let c = 0; c < 4; c++) out[p * 4 + c] = (e0[c] * (64 - w) + e1[c] * w + 32) >> 6;
    } else {
      const wi0 = getBitsRev128(w0, w1, w2, w3, 127 - (2 * p) * wBits, wBits);
      const wi1 = getBitsRev128(w0, w1, w2, w3, 127 - (2 * p + 1) * wBits, wBits);
      const wP0 = wTable[wi0];
      const wP1 = wTable[wi1];
      for (let c = 0; c < 4; c++) {
        const w = c === ccs ? wP1 : wP0;
        out[p * 4 + c] = (e0[c] * (64 - w) + e1[c] * w + 32) >> 6;
      }
    }
  }
  return { rgba: out };
}

export function decodeAstc4x4Image(blocksInput, width, height) {
  const blocks = blocksInput instanceof Uint8Array
    ? blocksInput
    : new Uint8Array(blocksInput.buffer, blocksInput.byteOffset || 0, blocksInput.byteLength);
  const bxCount = Math.max(1, Math.ceil(width / 4));
  const byCount = Math.max(1, Math.ceil(height / 4));
  const need = bxCount * byCount * 16;
  if (blocks.byteLength < need) {
    throw new Error(`ASTC 4x4 block buffer too small: ${blocks.byteLength} < ${need} for ${width}x${height}`);
  }
  const rgbaU8 = new Uint8Array(width * height * 4);
  const rgbaF32 = new Float32Array(width * height * 4);
  const stats = { voidExtent: 0, rgb4b: 0, rgba3b: 0, rgba4b: 0, dualPlane2b: 0 };
  const errors = [];
  let invalidBlocks = 0;
  const inv255 = 1.0 / 255.0;

  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      const res = decodeAstc4x4BlockSafe(blocks, (by * bxCount + bx) * 16, stats);
      if (res.error) {
        invalidBlocks++;
        if (errors.length < 10) errors.push(`block(${bx},${by}): ${res.error}`);
        continue;
      }
      const blk = res.rgba;
      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const src = (py * 4 + px) * 4;
          const dst = (y * width + x) * 4;
          rgbaU8[dst + 0] = blk[src + 0];
          rgbaU8[dst + 1] = blk[src + 1];
          rgbaU8[dst + 2] = blk[src + 2];
          rgbaU8[dst + 3] = blk[src + 3];
          rgbaF32[dst + 0] = blk[src + 0] * inv255;
          rgbaF32[dst + 1] = blk[src + 1] * inv255;
          rgbaF32[dst + 2] = blk[src + 2] * inv255;
          rgbaF32[dst + 3] = blk[src + 3] * inv255;
        }
      }
    }
  }
  return { width, height, rgbaU8, rgbaF32, stats, invalidBlocks, errors };
}

// =============================================================================
// 4. Calibrated Rev-3 Metric & Gate Evaluators (Pure CPU, Exported)
// =============================================================================
export const REV3_GATES = Object.freeze({
  UNCOMP_WITHIN_1LSB_MIN: 0.998,
  UNCOMP_MAX_LSB_SAME_DEVICE: 1,
  UNCOMP_MAX_LSB_HW_VS_SW: 2,
  UNCOMP_MAE_MAX: 5e-4,
  BC5_MEAN_DEG_MAX: 0.05,
  BC5_P99_DEG_MAX: 0.50,
  BLOCK_CODEC_PSNR_MIN_DB: 48.0,
  BLOCK_CODEC_MAE_MAX: 1.5 / 255.0,
  MIP_NEUTRAL_SKIN_MAX: 0.004,
  MIP_NEUTRAL_TEXTILE_MAX: 0.006,
  CUTOUT_MIP0_6_DRIFT_MAX: 0.05,
  CUTOUT_NAT_VS_REF_MAX: 0.015,
  CUTOUT_SMALL_MIP_SCALE_TOL: 1e-5,
});

export function compareUncompressedBuffers(nativeBytes, refBytes, format, width, height, {
  mode = 'same-device',
  lsbShareMin = REV3_GATES.UNCOMP_WITHIN_1LSB_MIN,
  maeMax = REV3_GATES.UNCOMP_MAE_MAX,
  exactByteLength = true,
  rowPitchBytes = null,
} = {}) {
  const nat = decodeUncompressedBytes(nativeBytes, format, width, height, { exactByteLength, rowPitchBytes });
  const ref = decodeUncompressedBytes(refBytes, format, width, height, { exactByteLength, rowPitchBytes });
  const maxLsbCap = mode === 'hw-vs-sw' ? REV3_GATES.UNCOMP_MAX_LSB_HW_VS_SW : REV3_GATES.UNCOMP_MAX_LSB_SAME_DEVICE;
  const totalValues = nat.floats.length;
  let within1LsbCount = 0;
  let maxAbsLsb = 0;
  let maxAbsFloat = 0;
  let sumAbsFloat = 0;
  let sumSqFloat = 0;
  let nonFiniteCount = 0;

  if (!nat.isFloat) {
    const invMax = 1.0 / nat.maxInt;
    for (let i = 0; i < totalValues; i++) {
      const dInt = Math.abs(nat.rawInts[i] - ref.rawInts[i]);
      if (dInt <= 1) within1LsbCount++;
      if (dInt > maxAbsLsb) maxAbsLsb = dInt;
      const dF = dInt * invMax;
      if (dF > maxAbsFloat) maxAbsFloat = dF;
      sumAbsFloat += dF;
      sumSqFloat += dF * dF;
    }
  } else {
    // rgba16float: 10-bit significand -> 1 effective normalized LSB = 1/2048 at [0.5, 1.0]
    const lsbUnit = 1.0 / 2048.0;
    for (let i = 0; i < totalValues; i++) {
      const a = nat.floats[i];
      const b = ref.floats[i];
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        nonFiniteCount++;
        continue;
      }
      const dF = Math.abs(a - b);
      const dLsb = dF / lsbUnit;
      if (dF <= lsbUnit + 1e-7) within1LsbCount++;
      if (dLsb > maxAbsLsb) maxAbsLsb = dLsb;
      if (dF > maxAbsFloat) maxAbsFloat = dF;
      sumAbsFloat += dF;
      sumSqFloat += dF * dF;
    }
  }

  const fracWithin1Lsb = totalValues > 0 ? within1LsbCount / totalValues : 1.0;
  const mae = totalValues > 0 ? sumAbsFloat / totalValues : 0.0;
  const mse = totalValues > 0 ? sumSqFloat / totalValues : 0.0;
  const psnrDb = mse <= 0 ? 999.0 : +(10.0 * Math.log10(1.0 / mse)).toFixed(2);
  const smallMipExempt = totalValues < 500;
  const absCapOk = nat.isFloat ? (maxAbsLsb <= maxLsbCap + 1e-4) : (maxAbsLsb <= maxLsbCap);
  const shareOk = smallMipExempt || fracWithin1Lsb >= lsbShareMin;
  const maeOk = mae < maeMax;
  const passed = nonFiniteCount === 0 && absCapOk && shareOk && maeOk;

  return {
    format,
    width,
    height,
    mode,
    totalValues,
    within1LsbCount,
    fracWithin1Lsb: +fracWithin1Lsb.toFixed(6),
    maxAbsLsb: nat.isFloat ? +maxAbsLsb.toFixed(4) : maxAbsLsb,
    maxLsbCap,
    maxAbsFloat: +maxAbsFloat.toFixed(6),
    mae: +mae.toFixed(7),
    psnrDb,
    nonFiniteCount,
    smallMipExemptFromQuantile: smallMipExempt,
    gates: {
      finite: nonFiniteCount === 0,
      within1LsbShare: shareOk,
      maxLsbCap: absCapOk,
      mae: maeOk,
    },
    passed,
  };
}

export function compareRg16UnormVsRgba16Float(natBytes, refBytes, width, height, {
  mode = 'same-device',
  lsbShareMin = REV3_GATES.UNCOMP_WITHIN_1LSB_MIN,
  maeMax = REV3_GATES.UNCOMP_MAE_MAX,
  exactByteLength = true,
  rowPitchBytes = null,
} = {}) {
  // Compare ONLY the 2 real channels (R, G) in rg16float space — zero dummy B/A padding!
  const natDec = decodeUncompressedBytes(natBytes, 'rg16unorm', width, height, { exactByteLength, rowPitchBytes });
  const refDec = decodeUncompressedBytes(refBytes, 'rgba16float', width, height, { exactByteLength, rowPitchBytes });
  const px = width * height;
  const natRgF16 = new Uint16Array(px * 2);
  const refRgF16 = new Uint16Array(px * 2);
  for (let i = 0; i < px; i++) {
    natRgF16[i * 2 + 0] = f32ToF16(natDec.floats[i * 2 + 0]);
    natRgF16[i * 2 + 1] = f32ToF16(natDec.floats[i * 2 + 1]);
    refRgF16[i * 2 + 0] = f32ToF16(refDec.floats[i * 4 + 0]);
    refRgF16[i * 2 + 1] = f32ToF16(refDec.floats[i * 4 + 1]);
  }
  return {
    crossFormatFallback: 'rg16unorm_vs_rgba16float',
    ...compareUncompressedBuffers(
      new Uint8Array(natRgF16.buffer),
      new Uint8Array(refRgF16.buffer),
      'rg16float', width, height, { mode, lsbShareMin, maeMax, exactByteLength: true },
    ),
  };
}

export function compareNormalAngularDeg(rgA, rgB, normalRange = 1.0) {
  if (!rgA || !rgB || rgA.length === 0 || rgB.length === 0) {
    throw new RangeError('compareNormalAngularDeg requires non-empty RG arrays');
  }
  if (rgA.length !== rgB.length) {
    throw new RangeError(`compareNormalAngularDeg length mismatch: ${rgA.length} !== ${rgB.length}`);
  }
  if ((rgA.length & 1) !== 0) {
    throw new RangeError(`compareNormalAngularDeg requires even RG tuple length, got ${rgA.length}`);
  }
  const count = rgA.length >> 1;
  const errs = new Float32Array(count);
  let sum = 0;
  let maxDeg = 0;
  const RAD2DEG = 180.0 / Math.PI;
  for (let i = 0; i < count; i++) {
    const rawAx = rgA[i * 2];
    const rawAy = rgA[i * 2 + 1];
    const rawBx = rgB[i * 2];
    const rawBy = rgB[i * 2 + 1];
    if (!Number.isFinite(rawAx) || !Number.isFinite(rawAy) || !Number.isFinite(rawBx) || !Number.isFinite(rawBy)) {
      throw new RangeError(`compareNormalAngularDeg: non-finite normal sample at pixel ${i}`);
    }
    let ax = (rawAx * 2.0 - 1.0) * normalRange;
    let ay = (rawAy * 2.0 - 1.0) * normalRange;
    const ar = Math.hypot(ax, ay);
    let az;
    if (ar > 1.0) { ax /= ar; ay /= ar; az = 0.0; }
    else { az = Math.sqrt(Math.max(0.0, 1.0 - ax * ax - ay * ay)); }

    let bx = (rawBx * 2.0 - 1.0) * normalRange;
    let by = (rawBy * 2.0 - 1.0) * normalRange;
    const br = Math.hypot(bx, by);
    let bz;
    if (br > 1.0) { bx /= br; by /= br; bz = 0.0; }
    else { bz = Math.sqrt(Math.max(0.0, 1.0 - bx * bx - by * by)); }

    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    const dot = ax * bx + ay * by + az * bz;
    const deg = Math.atan2(Math.hypot(cx, cy, cz), dot) * RAD2DEG;
    errs[i] = deg;
    sum += deg;
    if (deg > maxDeg) maxDeg = deg;
  }
  errs.sort();
  const p95Deg = errs[Math.min(count - 1, Math.floor(0.95 * count))];
  const p99Deg = errs[Math.min(count - 1, Math.floor(0.99 * count))];
  const meanDeg = count > 0 ? sum / count : 0;
  const meanOk = meanDeg <= REV3_GATES.BC5_MEAN_DEG_MAX;
  const p99Ok = p99Deg <= REV3_GATES.BC5_P99_DEG_MAX;
  return {
    normalRange,
    pixelCount: count,
    meanDeg: +meanDeg.toFixed(4),
    p95Deg: +p95Deg.toFixed(4),
    p99Deg: +p99Deg.toFixed(4),
    maxDeg: +maxDeg.toFixed(4),
    gates: { meanDeg: meanOk, p99Deg: p99Ok },
    passed: meanOk && p99Ok,
  };
}

export function computeBlockMatchPct(rawA, rawB) {
  if (!rawA || !rawB || rawA.byteLength !== rawB.byteLength || rawA.byteLength === 0) return null;
  const blocks = Math.floor(rawA.byteLength / 16);
  let exact = 0;
  for (let b = 0; b < blocks; b++) {
    let same = true;
    const off = b * 16;
    for (let k = 0; k < 16; k++) {
      if (rawA[off + k] !== rawB[off + k]) { same = false; break; }
    }
    if (same) exact++;
  }
  return +((exact / Math.max(1, blocks)) * 100.0).toFixed(2);
}

export function compareDecodedRgba(natRgbaF32, refRgbaF32, {
  rawNatBlocks = null,
  rawRefBlocks = null,
  psnrMinDb = REV3_GATES.BLOCK_CODEC_PSNR_MIN_DB,
  maeMax = REV3_GATES.BLOCK_CODEC_MAE_MAX,
} = {}) {
  if (!natRgbaF32 || !refRgbaF32 || natRgbaF32.length === 0 || refRgbaF32.length === 0) {
    throw new RangeError('compareDecodedRgba requires non-empty RGBA arrays');
  }
  if (natRgbaF32.length !== refRgbaF32.length) {
    throw new RangeError(`compareDecodedRgba length mismatch: ${natRgbaF32.length} !== ${refRgbaF32.length}`);
  }
  if ((natRgbaF32.length & 3) !== 0) {
    throw new RangeError(`compareDecodedRgba requires multiple-of-4 RGBA length, got ${natRgbaF32.length}`);
  }
  const n = natRgbaF32.length;
  const px = n >> 2;
  const chSq = [0, 0, 0, 0];
  let sumAbs = 0;
  let maxAbsDiff = 0;
  for (let i = 0; i < px; i++) {
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(natRgbaF32[i * 4 + c] - refRgbaF32[i * 4 + c]);
      chSq[c] += d * d;
      sumAbs += d;
      if (d > maxAbsDiff) maxAbsDiff = d;
    }
  }
  const mseAll = (chSq[0] + chSq[1] + chSq[2] + chSq[3]) / n;
  const rawPsnrRgbaDb = mseAll <= 0 ? Infinity : 10.0 * Math.log10(1.0 / mseAll);
  const toDb = (mse) => (mse <= 0 ? 999.0 : +(10.0 * Math.log10(1.0 / mse)).toFixed(2));
  const psnrRgbaDb = toDb(mseAll);
  const psnrChannelsDb = chSq.map((s) => toDb(s / px));
  const mae = sumAbs / n;
  const psnrOk = rawPsnrRgbaDb >= psnrMinDb;
  const maeOk = mae <= maeMax;
  return {
    pixelCount: px,
    exactZeroMse: mseAll === 0,
    psnrRgbaDb,
    rawPsnrRgbaDb: mseAll <= 0 ? 999.0 : +rawPsnrRgbaDb.toFixed(6),
    psnrChannelsDb,
    mae: +mae.toFixed(6),
    maeIn255: +(mae * 255.0).toFixed(4),
    maxAbsDiff: +maxAbsDiff.toFixed(6),
    exactBlockMatchPct: computeBlockMatchPct(rawNatBlocks, rawRefBlocks),
    gates: { psnr: psnrOk, mae: maeOk },
    passed: psnrOk && maeOk,
  };
}

export function evaluateMipNeutrality(mipEntries, { zone = 'skin', channelMode = 'microLuma' } = {}) {
  const limit = zone === 'textile' ? REV3_GATES.MIP_NEUTRAL_TEXTILE_MAX : REV3_GATES.MIP_NEUTRAL_SKIN_MAX;
  let maxMipDriftFromHalf = 0;
  const mipMeans = [];
  for (const entry of mipEntries) {
    const px = entry.rgbaF32.length >> 2;
    if (channelMode === 'microLuma') {
      let s = 0;
      for (let i = 0; i < px; i++) s += entry.rgbaF32[i * 4 + 3];
      const mean = s / Math.max(1, px);
      const drift = Math.abs(mean - 0.5);
      if (drift > maxMipDriftFromHalf) maxMipDriftFromHalf = drift;
      mipMeans.push({ mip: entry.mip, width: entry.width, mean: +mean.toFixed(5), drift: +drift.toFixed(5) });
    } else {
      let sr = 0; let sg = 0; let sb = 0;
      for (let i = 0; i < px; i++) {
        sr += entry.rgbaF32[i * 4 + 0];
        sg += entry.rgbaF32[i * 4 + 1];
        sb += entry.rgbaF32[i * 4 + 2];
      }
      const mr = sr / Math.max(1, px);
      const mg = sg / Math.max(1, px);
      const mb = sb / Math.max(1, px);
      const drift = Math.max(Math.abs(mr - 0.5), Math.abs(mg - 0.5), Math.abs(mb - 0.5));
      if (drift > maxMipDriftFromHalf) maxMipDriftFromHalf = drift;
      mipMeans.push({
        mip: entry.mip, width: entry.width,
        meanRgb: [+mr.toFixed(5), +mg.toFixed(5), +mb.toFixed(5)],
        drift: +drift.toFixed(5),
      });
    }
  }
  return {
    zone,
    channelMode,
    limit,
    maxMipDriftFromHalf: +maxMipDriftFromHalf.toFixed(5),
    mipMeans,
    passed: maxMipDriftFromHalf <= limit,
  };
}

function validateCutoutMipList(mips, label, { allowSparseMips = false } = {}) {
  if (!Array.isArray(mips) || mips.length === 0) {
    throw new RangeError(`evaluateCutoutMips: ${label} must be a non-empty array`);
  }
  const byMip = new Map();
  for (let i = 0; i < mips.length; i++) {
    const m = mips[i];
    if (!m || typeof m !== 'object') {
      throw new RangeError(`evaluateCutoutMips: ${label}[${i}] must be an object`);
    }
    if (typeof m.mip !== 'number' || !Number.isSafeInteger(m.mip) || m.mip < 0) {
      throw new RangeError(`evaluateCutoutMips: ${label}[${i}].mip=${m.mip} must be a non-negative safe integer`);
    }
    if (byMip.has(m.mip)) {
      throw new RangeError(`evaluateCutoutMips: duplicate mip index ${m.mip} in ${label}`);
    }
    if (typeof m.width !== 'number' || !Number.isSafeInteger(m.width) || m.width < 1
      || typeof m.height !== 'number' || !Number.isSafeInteger(m.height) || m.height < 1) {
      throw new RangeError(
        `evaluateCutoutMips: ${label} mip ${m.mip} invalid dimensions ${m.width}x${m.height} (expected safe integers >= 1)`,
      );
    }
    const isFloatBuf = (m.rgbaF32 instanceof Float32Array)
      || (m.rgbaF32 instanceof Float64Array)
      || Array.isArray(m.rgbaF32);
    const expectedLen = m.width * m.height * 4;
    if (!isFloatBuf || m.rgbaF32.length !== expectedLen) {
      throw new RangeError(
        `evaluateCutoutMips: ${label} mip ${m.mip} rgbaF32 length ${m.rgbaF32?.length ?? 'missing'} != expected ${expectedLen} (${m.width}x${m.height}x4)`,
      );
    }
    byMip.set(m.mip, m);
  }
  if (!byMip.has(0)) {
    throw new RangeError(`evaluateCutoutMips: ${label} requires mip 0`);
  }
  if (!allowSparseMips) {
    const sortedMips = [...byMip.keys()].sort((a, b) => a - b);
    for (let k = 0; k < sortedMips.length; k++) {
      if (sortedMips[k] !== k) {
        throw new RangeError(
          `evaluateCutoutMips: ${label} missing contiguous mip ${k} (got [${sortedMips.join(', ')}]; pass allowSparseMips: true for sparse subsets)`,
        );
      }
    }
  }
  return byMip;
}

export function evaluateCutoutMips(nativeMips, refMips = null, {
  alphaCutoff = 0.5,
  alphaChannel = 3,
  smallMipAlphaScales = null,
  maxMipCheck = 6,
  driftLimit = REV3_GATES.CUTOUT_MIP0_6_DRIFT_MAX,
  natVsRefLimit = REV3_GATES.CUTOUT_NAT_VS_REF_MAX,
  cutoutMode = 'parity-and-fidelity',
  requireSmallMipScales = false,
  allowSparseMips = false,
} = {}) {
  if (typeof alphaCutoff !== 'number' || !Number.isFinite(alphaCutoff) || !(alphaCutoff > 0 && alphaCutoff < 1)) {
    throw new RangeError(`evaluateCutoutMips: invalid alphaCutoff=${alphaCutoff} (expected finite number strictly in (0, 1))`);
  }
  if (typeof alphaChannel !== 'number' || !Number.isSafeInteger(alphaChannel) || alphaChannel < 0 || alphaChannel > 3) {
    throw new RangeError(`evaluateCutoutMips: invalid alphaChannel=${alphaChannel} (expected integer in 0..3)`);
  }
  if (cutoutMode !== 'parity-and-fidelity' && cutoutMode !== 'parity-only') {
    throw new RangeError(`Invalid cutoutMode="${cutoutMode}" (expected 'parity-and-fidelity' or 'parity-only')`);
  }
  if (cutoutMode === 'parity-only' && (!Array.isArray(refMips) || refMips.length === 0)) {
    throw new RangeError(`evaluateCutoutMips cutoutMode='parity-only' requires non-empty refMips`);
  }
  const byMip = validateCutoutMipList(nativeMips, 'nativeMips', { allowSparseMips });
  let refByMip = null;
  if (refMips !== null && refMips !== undefined) {
    refByMip = validateCutoutMipList(refMips, 'refMips', { allowSparseMips });
    if (byMip.size !== refByMip.size) {
      throw new RangeError(
        `evaluateCutoutMips: nativeMips count (${byMip.size}) != refMips count (${refByMip.size})`,
      );
    }
    for (const [mip, natEntry] of byMip.entries()) {
      const refEntry = refByMip.get(mip);
      if (!refEntry) {
        throw new RangeError(`evaluateCutoutMips: refMips missing mip ${mip}`);
      }
      if (natEntry.width !== refEntry.width || natEntry.height !== refEntry.height) {
        throw new RangeError(
          `evaluateCutoutMips: mip ${mip} dimension mismatch native=${natEntry.width}x${natEntry.height} vs ref=${refEntry.width}x${refEntry.height}`,
        );
      }
    }
  }
  const m0 = byMip.get(0);

  const countPass = (rgbaF32, label, mip) => {
    const px = rgbaF32.length >> 2;
    let pass = 0;
    // Match u8 >= 128 at alphaCutoff=0.5 (128/255 = 0.50196; cutoff-1e-6 catches exact >= cutoff in f32)
    const thresh = alphaCutoff === 0.5 ? (127.5 / 255.0) : (alphaCutoff - 1e-6);
    for (let i = 0; i < px; i++) {
      const v = rgbaF32[i * 4 + alphaChannel];
      if (!Number.isFinite(v)) {
        throw new RangeError(`evaluateCutoutMips: non-finite alpha value ${v} in ${label} mip ${mip} pixel ${i}`);
      }
      if (v >= thresh) pass++;
    }
    return { pass, total: px, cov: pass / Math.max(1, px) };
  };

  const c0 = countPass(m0.rgbaF32, 'nativeMips', 0);
  const refM0 = refByMip?.get(0) || null;
  const refC0 = refM0 ? countPass(refM0.rgbaF32, 'refMips', 0) : null;
  let maxDriftM0To6 = 0;
  let maxRefDriftM0To6 = 0;
  let maxNatVsRefDiffM0To6 = 0;
  let hasSmallMips = false;
  let allSmallScalesMeasured = true;
  let anySmallScaleFailed = false;
  let allSmallPassParityOk = true;
  const mipsReport = [];

  for (const m of [...byMip.values()].sort((a, b) => a.mip - b.mip)) {
    const natC = countPass(m.rgbaF32, 'nativeMips', m.mip);
    const refEntry = refByMip?.get(m.mip) || null;
    const refC = refEntry ? countPass(refEntry.rgbaF32, 'refMips', m.mip) : null;
    const driftFrom0 = Math.abs(natC.cov - c0.cov);
    const refDriftFrom0 = refC ? Math.abs(refC.cov - (refC0 ? refC0.cov : c0.cov)) : null;
    const natVsRefDiff = refC ? Math.abs(natC.cov - refC.cov) : null;

    if (m.mip <= maxMipCheck) {
      if (driftFrom0 > maxDriftM0To6) maxDriftM0To6 = driftFrom0;
      if (refDriftFrom0 !== null && refDriftFrom0 > maxRefDriftM0To6) maxRefDriftM0To6 = refDriftFrom0;
      if (natVsRefDiff !== null && natVsRefDiff > maxNatVsRefDiffM0To6) maxNatVsRefDiffM0To6 = natVsRefDiff;
    }

    const isSmallMip = (m.width * m.height) < 16;
    let scaleVal = null;
    let smallScaleMeasured = false;
    let smallScaleOk = null;
    let smallPassParityOk = true;
    if (isSmallMip) {
      hasSmallMips = true;
      const rawScale = smallMipAlphaScales ? smallMipAlphaScales[String(m.mip)] : undefined;
      if (rawScale !== undefined && rawScale !== null && Number.isFinite(Number(rawScale))) {
        smallScaleMeasured = true;
        scaleVal = Number(rawScale);
        smallScaleOk = Math.abs(scaleVal - 1.0) <= REV3_GATES.CUTOUT_SMALL_MIP_SCALE_TOL;
        if (!smallScaleOk) anySmallScaleFailed = true;
      } else {
        allSmallScalesMeasured = false;
      }
      if (refC) {
        smallPassParityOk = natC.pass === refC.pass;
        if (!smallPassParityOk) allSmallPassParityOk = false;
      }
    }

    mipsReport.push({
      mip: m.mip,
      width: m.width,
      height: m.height,
      nativePass: natC.pass,
      nativeCov: +natC.cov.toFixed(5),
      driftFrom0: +driftFrom0.toFixed(5),
      ...(refC ? {
        refPass: refC.pass,
        refCov: +refC.cov.toFixed(5),
        refDriftFrom0: +refDriftFrom0.toFixed(5),
        natVsRefDiff: +natVsRefDiff.toFixed(5),
      } : null),
      ...(isSmallMip ? {
        isSmallMip: true,
        alphaScale: scaleVal,
        smallScaleMeasured,
        smallScaleOk,
        smallPassParityOk,
      } : null),
    });
  }

  // Never waive absolute coverage drift when reference also drifts; keep absolute & ref-parity separate!
  const mips0To6AbsoluteCoverage = maxDriftM0To6 <= driftLimit;
  const refMips0To6AbsoluteCoverage = refByMip ? (maxRefDriftM0To6 <= driftLimit) : null;
  const mips0To6RefParity = refByMip ? (maxNatVsRefDiffM0To6 <= natVsRefLimit) : null;
  const coverageGatePassed = cutoutMode === 'parity-only'
    ? (mips0To6RefParity === true)
    : (mips0To6AbsoluteCoverage && (mips0To6RefParity ?? true));

  const smallMipsScaleMeasured = !hasSmallMips || allSmallScalesMeasured;
  const smallMipsScaleOne = !hasSmallMips
    ? true
    : (anySmallScaleFailed ? false : (allSmallScalesMeasured ? true : (requireSmallMipScales ? false : null)));
  const smallMipsPassParity = !hasSmallMips || allSmallPassParityOk;
  const smallMipsGatePassed = smallMipsPassParity
    && !anySmallScaleFailed
    && (!requireSmallMipScales || allSmallScalesMeasured);

  return {
    cutoutMode,
    requireSmallMipScales,
    alphaCutoff,
    cov0: +c0.cov.toFixed(5),
    maxDriftM0To6: +maxDriftM0To6.toFixed(5),
    ...(refByMip ? {
      maxRefDriftM0To6: +maxRefDriftM0To6.toFixed(5),
      maxNatVsRefDiffM0To6: +maxNatVsRefDiffM0To6.toFixed(5),
    } : null),
    driftLimit,
    natVsRefLimit,
    absoluteCoverage: {
      maxDriftFromMip0: +maxDriftM0To6.toFixed(5),
      limit: driftLimit,
      passed: mips0To6AbsoluteCoverage,
      ...(refByMip ? {
        refMaxDriftFromMip0: +maxRefDriftM0To6.toFixed(5),
        refPassed: refMips0To6AbsoluteCoverage,
      } : null),
    },
    backendParity: refByMip ? {
      maxNatVsRefDiff: +maxNatVsRefDiffM0To6.toFixed(5),
      limit: natVsRefLimit,
      passed: mips0To6RefParity,
    } : null,
    mips: mipsReport,
    gates: {
      mips0To6AbsoluteCoverage,
      refMips0To6AbsoluteCoverage,
      mips0To6Coverage: coverageGatePassed,
      mips0To6RefParity: mips0To6RefParity ?? true,
      smallMipsScaleMeasured,
      smallMipsScaleOne,
      smallMipsPassParity,
    },
    passed: coverageGatePassed && smallMipsGatePassed,
  };
}

// =============================================================================
// 4b. Strict Manifest Inventory Validator (Q02) & Mode Precedence Resolver (Q07)
// =============================================================================
const VALID_COMPARE_MODES = new Set(['same-device', 'hw-vs-sw']);

export function resolveCompareMode(cliMode, manifestMode) {
  if (cliMode !== null && cliMode !== undefined) {
    if (!VALID_COMPARE_MODES.has(cliMode)) {
      throw new RangeError(`Invalid --mode "${cliMode}" (expected 'same-device' or 'hw-vs-sw')`);
    }
    return cliMode;
  }
  if (manifestMode !== null && manifestMode !== undefined) {
    if (!VALID_COMPARE_MODES.has(manifestMode)) {
      throw new RangeError(`Invalid manifest mode "${manifestMode}" (expected 'same-device' or 'hw-vs-sw')`);
    }
    return manifestMode;
  }
  return 'same-device';
}

export function canonicalizeSlotName(slotName, bakeType = 'bakeMaterial') {
  if (bakeType === 'bakeGltfPbr') {
    if (slotName === 'metallicRoughness') return 'orm';
    return slotName;
  }
  if (slotName === 'tex0' || slotName === 'normalTex' || slotName === 'compactTex' || slotName === 'albedoRoughTex') {
    return 'tex0';
  }
  if (slotName === 'tex1' || slotName === 'scalarTex' || slotName === 'normalAoHeightTex') {
    return 'tex1';
  }
  return slotName;
}

function normalizeFormatForInventory(fmt) {
  if (fmt === 'rgba8unorm-srgb') return 'rgba8unorm';
  if (fmt === 'bc7-rgba-unorm-srgb') return 'bc7-rgba-unorm';
  if (fmt === 'astc-4x4-unorm-srgb') return 'astc-4x4-unorm';
  return fmt;
}

function isInventoryFormatCompatible(actualFmt, expectedFmt, allowAstcFromUncomp = false) {
  const a = normalizeFormatForInventory(actualFmt);
  const e = normalizeFormatForInventory(expectedFmt);
  if (a === e) return true;
  if (a === 'rg16unorm' && e === 'rgba16float') return true;
  if (allowAstcFromUncomp && a === 'astc-4x4-unorm') return true;
  return false;
}

export function buildExpectedInventoryFromRefMat(refMat, bakeType = 'bakeMaterial', opts = {}, {
  astcDesktopFallback = false,
} = {}) {
  if (!refMat) return null;
  const entries = [];
  const pushTex = (slot, tex, { layer = 0, scale = 1 } = {}) => {
    if (!tex) return;
    const w = Math.max(1, Math.round(tex.width * scale));
    const h = Math.max(1, Math.round(tex.height * scale));
    const maxMips = Math.floor(Math.log2(Math.max(w, h))) + 1;
    const mipCount = scale === 1
      ? (tex.mipLevelCount ?? refMat.mipCount ?? 1)
      : ((tex.mipLevelCount ?? 1) > 1 ? maxMips : 1);
    entries.push({
      slot,
      format: tex.format,
      width: w,
      height: h,
      mipCount,
      layer,
    });
  };
  if (bakeType === 'bakeGltfPbr') {
    pushTex('baseColor', refMat.baseColorTexture);
    pushTex('normal', refMat.normalTexture);
    pushTex('orm', refMat.metallicRoughnessTexture);
    if (refMat.occlusionTexture && refMat.occlusionTexture !== refMat.metallicRoughnessTexture) {
      pushTex('occlusion', refMat.occlusionTexture);
    }
    pushTex('height', refMat.heightTexture);
    pushTex('thickness', refMat.thicknessTexture);
    pushTex('emissive', refMat.emissiveTexture);
    pushTex('anisotropy', refMat.anisotropyTexture);
  } else {
    pushTex('tex0', refMat.tex0);
    const isCompactFallback = astcDesktopFallback && opts.outputProfile === 'detail-compact-1tex';
    if (!isCompactFallback && refMat.tex1) {
      const sScale = (astcDesktopFallback && opts.outputProfile === 'detail-hybrid' && opts.scalarScale === 0.5) ? 0.5 : 1;
      pushTex('tex1', refMat.tex1, { scale: sScale });
    }
  }
  return entries;
}

export function validateManifestInventory(manifest, expectedEntries = null, {
  strict = true,
  allowAstcFromUncomp = false,
} = {}) {
  const bakeType = manifest?.bakeType || 'bakeMaterial';
  const textures = Array.isArray(manifest?.textures) ? manifest.textures : [];
  const errors = [];
  const actualSlots = [];
  const duplicateSlots = [];
  const seenKeys = new Set();
  const actualByKey = new Map();

  if (textures.length === 0) {
    errors.push('manifest.textures is empty (must contain at least 1 texture)');
  }

  for (const tex of textures) {
    const canon = canonicalizeSlotName(tex?.slot, bakeType);
    const layer = tex?.layer ?? 0;
    const key = `${canon}@L${layer}`;
    actualSlots.push(canon);
    if (seenKeys.has(key)) {
      duplicateSlots.push(canon);
      errors.push(`Duplicate texture slot "${canon}" (layer ${layer})`);
    } else {
      seenKeys.add(key);
      actualByKey.set(key, { tex, canon, layer });
    }

    const mips = Array.isArray(tex?.mips) ? tex.mips : [];
    if (mips.length === 0) {
      errors.push(`Slot "${canon}" has empty mips array`);
      continue;
    }
    const mipSeen = new Set();
    for (const m of mips) {
      if (!Number.isInteger(m?.mip) || m.mip < 0) {
        errors.push(`Slot "${canon}" has invalid mip index ${m?.mip}`);
        continue;
      }
      if (mipSeen.has(m.mip)) {
        errors.push(`Slot "${canon}" has duplicate mip ${m.mip}`);
      }
      mipSeen.add(m.mip);
    }
  }

  const missingSlots = [];
  const extraSlots = [];
  let expectedSlots = null;

  if (Array.isArray(expectedEntries) && expectedEntries.length > 0) {
    expectedSlots = expectedEntries.map((e) => e.slot);
    const expectedKeys = new Map();
    for (const exp of expectedEntries) {
      const layer = exp.layer ?? 0;
      const key = `${exp.slot}@L${layer}`;
      expectedKeys.set(key, exp);
      const hit = actualByKey.get(key);
      if (!hit) {
        if (strict) {
          missingSlots.push(exp.slot);
          errors.push(`Missing required texture slot "${exp.slot}" (layer ${layer})`);
        }
        continue;
      }
      const { tex, canon } = hit;
      if (exp.format && !isInventoryFormatCompatible(tex.format, exp.format, allowAstcFromUncomp)) {
        errors.push(`Slot "${canon}" format mismatch: got "${tex.format}", expected "${exp.format}"`);
      }
      if (tex.width !== undefined && exp.width !== undefined && tex.width !== exp.width) {
        errors.push(`Slot "${canon}" width mismatch: got ${tex.width}, expected ${exp.width}`);
      }
      if (tex.height !== undefined && exp.height !== undefined && tex.height !== exp.height) {
        errors.push(`Slot "${canon}" height mismatch: got ${tex.height}, expected ${exp.height}`);
      }

      const mips = Array.isArray(tex.mips) ? tex.mips : [];
      const byMip = new Map(mips.map((m) => [m.mip, m]));
      if (strict && Number.isInteger(exp.mipCount) && exp.mipCount > 0) {
        if (mips.length !== exp.mipCount) {
          errors.push(`Slot "${canon}" mip count mismatch: got ${mips.length}, expected ${exp.mipCount}`);
        }
        for (let m = 0; m < exp.mipCount; m++) {
          const entry = byMip.get(m);
          if (!entry) {
            errors.push(`Slot "${canon}" missing mip ${m}`);
            continue;
          }
          const expW = Math.max(1, exp.width >> m);
          const expH = Math.max(1, exp.height >> m);
          const actH = entry.height ?? entry.width;
          if (entry.width !== expW || actH !== expH) {
            errors.push(`Slot "${canon}" mip ${m} extent mismatch: got ${entry.width}x${actH}, expected ${expW}x${expH}`);
          }
        }
      } else {
        for (const entry of mips) {
          if (!Number.isInteger(entry.mip) || entry.mip < 0) continue;
          const expW = Math.max(1, exp.width >> entry.mip);
          const expH = Math.max(1, exp.height >> entry.mip);
          const actH = entry.height ?? entry.width;
          if (entry.width !== expW || actH !== expH) {
            errors.push(`Slot "${canon}" mip ${entry.mip} extent mismatch: got ${entry.width}x${actH}, expected ${expW}x${expH}`);
          }
        }
      }
    }

    for (const [key, { canon }] of actualByKey.entries()) {
      if (!expectedKeys.has(key)) {
        extraSlots.push(canon);
        errors.push(`Unexpected extra texture slot "${canon}" not present in reference bake`);
      }
    }
  } else if (strict) {
    // No reference bake object (e.g. refFile-only manifest): still verify contiguous mips 0..N-1
    for (const { tex, canon } of actualByKey.values()) {
      const mips = Array.isArray(tex.mips) ? tex.mips : [];
      if (mips.length === 0) continue;
      const sorted = [...mips].sort((a, b) => a.mip - b.mip);
      for (let i = 0; i < sorted.length; i++) {
        if (sorted[i].mip !== i) {
          errors.push(`Slot "${canon}" has non-contiguous mip sequence (expected mip ${i}, got ${sorted[i].mip})`);
          break;
        }
      }
    }
  }

  return {
    strict,
    passed: errors.length === 0,
    expectedSlots,
    actualSlots,
    missingSlots,
    extraSlots,
    duplicateSlots,
    errors,
  };
}

// =============================================================================
// 5. Dawn Hardware Decode & Live WebGPU Reference Runners
// =============================================================================
export function computeReadbackStripeRows(width, height, limits = null, maxStripeRows = 256) {
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const maxBind = Number(limits?.maxStorageBufferBindingSize) || (128 * 1024 * 1024);
  const maxBuf = Number(limits?.maxBufferSize) || (256 * 1024 * 1024);
  const rowBytes = w * 16;
  const budgetBytes = Math.min(maxBind, maxBuf);
  if (rowBytes > budgetBytes) {
    throw new RangeError(
      `readTextureMipF32 row (${rowBytes} B for width=${w}) exceeds WebGPU storage binding/buffer limit (${budgetBytes} B)`,
    );
  }
  const limitRows = Math.floor(budgetBytes / rowBytes);
  const capRows = Math.max(1, Number(maxStripeRows) || 256);
  return Math.max(1, Math.min(h, capRows, limitRows));
}

export async function createDawnReadbackHelper(device, { maxStripeRows: defaultMaxStripeRows = 256 } = {}) {
  const mod = device.createShaderModule({
    code: /* wgsl */ `
struct ReadParams {
  width: u32,
  stripeH: u32,
  yBase: u32,
  _pad: u32,
};
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> outBuf: array<vec4<f32>>;
@group(0) @binding(2) var<uniform> params: ReadParams;
@compute @workgroup_size(8, 8) fn cs_read_f32(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= params.width || g.y >= params.stripeH) { return; }
  outBuf[g.y * params.width + g.x] = textureLoad(srcTex, vec2<i32>(i32(g.x), i32(params.yBase + g.y)), 0);
}`,
  });
  const pipe = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: mod, entryPoint: 'cs_read_f32' },
  });

  async function readTextureMipF32(tex, mip = 0, layer = 0, opts = {}) {
    const w = Math.max(1, tex.width >> mip);
    const h = Math.max(1, tex.height >> mip);
    const stripeRows = computeReadbackStripeRows(w, h, device.limits, opts.maxStripeRows ?? defaultMaxStripeRows);
    const maxStripeBytes = w * stripeRows * 16;
    const gpuBuf = device.createBuffer({ size: maxStripeBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const readBuf = device.createBuffer({ size: maxStripeBytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const paramBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    try {
      const view = tex.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: mip, mipLevelCount: 1 });
      const bg = device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: view },
          { binding: 1, resource: { buffer: gpuBuf } },
          { binding: 2, resource: { buffer: paramBuf } },
        ],
      });
      const rgbaF32 = new Float32Array(w * h * 4);
      const paramsCpu = new Uint32Array(4);
      for (let yBase = 0; yBase < h; yBase += stripeRows) {
        const stripeH = Math.min(stripeRows, h - yBase);
        const stripeBytes = w * stripeH * 16;
        paramsCpu[0] = w;
        paramsCpu[1] = stripeH;
        paramsCpu[2] = yBase;
        paramsCpu[3] = 0;
        device.queue.writeBuffer(paramBuf, 0, paramsCpu);

        const enc = device.createCommandEncoder();
        const pass = enc.beginComputePass();
        pass.setPipeline(pipe);
        pass.setBindGroup(0, bg);
        pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(stripeH / 8), 1);
        pass.end();
        enc.copyBufferToBuffer(gpuBuf, 0, readBuf, 0, stripeBytes);
        device.queue.submit([enc.finish()]);
        await readBuf.mapAsync(GPUMapMode.READ, 0, stripeBytes);
        const mapped = new Float32Array(readBuf.getMappedRange(0, stripeBytes));
        rgbaF32.set(mapped.subarray(0, w * stripeH * 4), yBase * w * 4);
        readBuf.unmap();
      }
      return { width: w, height: h, rgbaF32 };
    } finally {
      try { readBuf.unmap(); } catch {}
      gpuBuf.destroy();
      readBuf.destroy();
      paramBuf.destroy();
    }
  }

  async function decodeCompressedBlocksOnDawn(blocks, format, width, height) {
    const blocksX = Math.max(1, Math.ceil(width / 4));
    const blocksY = Math.max(1, Math.ceil(height / 4));
    const physW = blocksX * 4;
    const physH = blocksY * 4;
    const rowBytes = blocksX * 16;
    const tex = device.createTexture({
      size: [physW, physH, 1],
      mipLevelCount: 1,
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    try {
      device.queue.writeTexture(
        { texture: tex, mipLevel: 0 },
        blocks.subarray(0, blocksX * blocksY * 16),
        { bytesPerRow: rowBytes, rowsPerImage: blocksY },
        [physW, physH, 1],
      );
      const full = await readTextureMipF32(tex, 0, 0);
      if (physW === width && physH === height) return full;
      // Crop physical 4x4 block extent back to logical (width, height) for 1x1 / 2x2 mips!
      const cropped = new Float32Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        cropped.set(full.rgbaF32.subarray(y * physW * 4, (y * physW + width) * 4), y * width * 4);
      }
      return { width, height, rgbaF32: cropped };
    } finally {
      tex.destroy();
    }
  }

  return { readTextureMipF32, decodeCompressedBlocksOnDawn };
}

function resolveSlotTexture(mat, slotName, bakeType) {
  if (bakeType === 'bakeGltfPbr') {
    const map = {
      baseColor: mat.baseColorTexture,
      normal: mat.normalTexture,
      orm: mat.metallicRoughnessTexture,
      metallicRoughness: mat.metallicRoughnessTexture,
      height: mat.heightTexture,
      thickness: mat.thicknessTexture,
      emissive: mat.emissiveTexture,
      anisotropy: mat.anisotropyTexture,
    };
    return map[slotName] || null;
  }
  if (slotName === 'tex0' || slotName === 'normalTex' || slotName === 'compactTex' || slotName === 'albedoRoughTex') {
    return mat.tex0;
  }
  if (slotName === 'tex1' || slotName === 'scalarTex' || slotName === 'normalAoHeightTex') {
    return mat.tex1;
  }
  return null;
}

function inferZoneFromPreset(presetRel, explicitZone) {
  if (explicitZone && explicitZone !== 'auto') return explicitZone;
  const p = String(presetRel || '').toLowerCase();
  if (p.includes('presets/skin/') || p.includes('skin_')) return 'skin';
  if (p.includes('presets/textiles/') || /cotton_jersey|chunky_rib|pique_polo|oxford_weave|wool_twill|canvas_shoe/.test(p)) return 'textile';
  return 'none';
}

function extractRgFromRgbaF32(rgbaF32) {
  const px = rgbaF32.length >> 2;
  const rg = new Float32Array(px * 2);
  for (let i = 0; i < px; i++) {
    rg[i * 2 + 0] = rgbaF32[i * 4 + 0];
    rg[i * 2 + 1] = rgbaF32[i * 4 + 1];
  }
  return rg;
}

// Run cs_encode_astc_pair directly on Dawn (works even when texture-compression-astc is NOT supported!)
async function encodeWebGpuAstcBlocksFromTex(device, baker, src0Tex, src1Tex, mip, width, height, {
  detailHybrid = false,
  detailCompact = false,
  detailAlpha = 'height',
  writeSlot = 0,
  enableMode5 = true,
  tex0Mode5Alpha = false,
  anisoSignAlign = false,
  uniformWeights = false,
} = {}) {
  await baker.ensureReady({ astc: true });
  const physW = Math.max(4, Math.ceil(width / 4) * 4);
  const physH = Math.max(4, Math.ceil(height / 4) * 4);
  const blocksX = physW >> 2;
  const blocksY = physH >> 2;
  const bytesPerRow = Math.ceil((blocksX * 16) / 256) * 256;
  const strideVec4 = bytesPerRow >> 4;
  const totalBytes = bytesPerRow * blocksY;
  baker._ensureBcStage(totalBytes);
  baker._beginURingBatch(true);

  const flags = (enableMode5 ? 1 : 0)
    | (writeSlot === 0 ? 8 : 4)
    | (uniformWeights ? 16 : 0)
    | (tex0Mode5Alpha ? 32 : 0)
    | (anisoSignAlign ? 64 : 0)
    | (detailHybrid ? 512 : 0)
    | (detailCompact ? 1024 : 0)
    | (detailCompact && detailAlpha === 'ao' ? 2048 : 0);

  const d1A = baker._dummyTex1x1A.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
  const d1B = baker._dummyTex1x1B.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
  const d1R = baker._dummyTex1x1R.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
  const sv0 = src0Tex ? src0Tex.createView({ dimension: '2d', baseMipLevel: mip, mipLevelCount: 1 }) : d1R;
  const sv1 = src1Tex ? src1Tex.createView({ dimension: '2d', baseMipLevel: mip, mipLevelCount: 1 }) : d1R;

  const readBuf = device.createBuffer({ size: totalBytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(baker._pEncodeAstc);
    pass.setBindGroup(0, baker._bg(baker._mipBgl, [
      baker._uRingBuf, sv0, sv1, d1A, d1B, baker._bcStage0, baker._bcStage1,
    ]), [baker._mkBcnOff(width, height, strideVec4, flags)]);
    pass.dispatchWorkgroups(Math.ceil(blocksX / 8), Math.ceil(blocksY / 8), 1);
    pass.end();
    enc.copyBufferToBuffer(writeSlot === 0 ? baker._bcStage0 : baker._bcStage1, 0, readBuf, 0, totalBytes);
    baker._flushURing();
    device.queue.submit([enc.finish()]);
    await readBuf.mapAsync(GPUMapMode.READ, 0, totalBytes);
    const mapped = new Uint8Array(readBuf.getMappedRange(0, totalBytes));
    const tight = new Uint8Array(blocksX * blocksY * 16);
    const tightRow = blocksX * 16;
    for (let y = 0; y < blocksY; y++) {
      tight.set(mapped.subarray(y * bytesPerRow, y * bytesPerRow + tightRow), y * tightRow);
    }
    readBuf.unmap();
    return tight;
  } finally {
    try { readBuf.unmap(); } catch {}
    readBuf.destroy();
  }
}

// =============================================================================
// 6. Full Manifest Comparator (Native Dump vs Live Same-Run WebGPU Bake)
// =============================================================================
export async function compareManifestAgainstWebGpu(manifest, baseDir, {
  device,
  supportsBC,
  supportsASTC,
  readHelper,
  strictInventory = true,
}) {
  const mode = resolveCompareMode(null, manifest.mode);
  const bakeType = manifest.bakeType || 'bakeMaterial';
  const opts = manifest.options || {};
  const normalRange = opts.normalRange ?? 1.0;
  const zone = inferZoneFromPreset(manifest.preset, manifest.zone);
  const presetBytes = new Uint8Array(readFileSync(path.resolve(ROOT, manifest.preset)));

  const s6k = createGelatinSynth6k(device, { trackVram: true, label: 'compare-ref' });
  let refMat = null;
  let refUncompMat = null;

  try {
    const texturesList = Array.isArray(manifest.textures) ? manifest.textures : [];
    const hasAstcDump = texturesList.some((t) => t.format === 'astc-4x4-unorm');
    const allMipsHaveRefFile = texturesList.length > 0 && texturesList.every(
      (t) => Array.isArray(t.mips) && t.mips.length > 0 && t.mips.every((m) => Boolean(m.refFile)),
    );
    const refOpts = { ...opts };
    const astcDesktopFallback = hasAstcDump && !supportsASTC;
    if (astcDesktopFallback) {
      // Bake uncompressed RGBA8 reference on desktop GPU so we can invoke cs_encode_astc_pair directly!
      refOpts.compression = 'uncompressed';
      refOpts.format = 'rgba8';
      refOpts.outputProfile = 'pbr-2tex';
    }

    if (!allMipsHaveRefFile) {
      if (bakeType === 'bakeGltfPbr') {
        refMat = await s6k.baker.bakeGltfPbr(presetBytes, refOpts);
      } else {
        refMat = await s6k.bakeMaterial(presetBytes, refOpts);
      }
    }

    if (astcDesktopFallback && opts.outputProfile && opts.outputProfile !== 'pbr-2tex') {
      refUncompMat = refMat;
    }

    const expectedInventory = buildExpectedInventoryFromRefMat(refMat, bakeType, opts, { astcDesktopFallback });
    const inventory = validateManifestInventory(manifest, expectedInventory, {
      strict: strictInventory,
      allowAstcFromUncomp: astcDesktopFallback,
    });

    const textureReports = [];
    let aggUncompTotal = 0;
    let aggUncompWithin1 = 0;
    let allTexturesPassed = texturesList.length > 0;
    let neutralityReport = null;
    let cutoutReport = null;

    for (const texSpec of texturesList) {
      const slot = texSpec.slot;
      const fmt = texSpec.format;
      const layer = texSpec.layer ?? 0;
      const refTex = resolveSlotTexture(refMat, slot, bakeType);
      const mipReports = [];
      const neutralMips = [];
      const natCutoutMips = [];
      const refCutoutMips = [];

      if (!refTex && !(texSpec.mips || []).every((m) => Boolean(m.refFile))) {
        allTexturesPassed = false;
        textureReports.push({
          slot,
          format: fmt,
          mipCount: 0,
          passed: false,
          error: `Reference bake has no texture for slot "${slot}"`,
          mips: [],
        });
        continue;
      }

      for (const mSpec of (texSpec.mips || [])) {
        const mip = mSpec.mip;
        const w = mSpec.width;
        const h = mSpec.height ?? w;
        const filePath = path.isAbsolute(mSpec.file) ? mSpec.file : path.resolve(baseDir, mSpec.file);
        const natBytes = new Uint8Array(readFileSync(filePath));
        const explicitRefBytes = mSpec.refFile
          ? new Uint8Array(readFileSync(path.isAbsolute(mSpec.refFile) ? mSpec.refFile : path.resolve(baseDir, mSpec.refFile)))
          : null;

        let mReport;
        if (fmt === 'bc5-rg-unorm') {
          const refRaw = explicitRefBytes ?? await s6k.baker.readTextureMipRaw(refTex, mip, w, layer, true, h);
          const natDec = supportsBC
            ? await readHelper.decodeCompressedBlocksOnDawn(natBytes, 'bc5-rg-unorm', w, h)
            : null;
          const refDec = supportsBC
            ? (explicitRefBytes
              ? await readHelper.decodeCompressedBlocksOnDawn(refRaw, 'bc5-rg-unorm', w, h)
              : await readHelper.readTextureMipF32(refTex, mip, layer))
            : null;
          const natRg = natDec ? extractRgFromRgbaF32(natDec.rgbaF32) : decodeBc5UnormImage(natBytes, w, h).rgF32;
          const refRg = refDec ? extractRgFromRgbaF32(refDec.rgbaF32) : decodeBc5UnormImage(refRaw, w, h).rgF32;
          const ang = compareNormalAngularDeg(natRg, refRg, normalRange);
          mReport = {
            mip, width: w, height: h, format: fmt,
            decodePath: supportsBC ? 'dawn-hw-bc5' : 'cpu-bc5',
            exactBlockMatchPct: computeBlockMatchPct(natBytes, refRaw),
            ...ang,
          };
        } else if (fmt === 'bc7-rgba-unorm') {
          if (!supportsBC) throw new Error('BC7 hardware decode requires Dawn texture-compression-bc');
          const refRaw = explicitRefBytes ?? await s6k.baker.readTextureMipRaw(refTex, mip, w, layer, true, h);
          const natDec = await readHelper.decodeCompressedBlocksOnDawn(natBytes, 'bc7-rgba-unorm', w, h);
          const refDec = explicitRefBytes
            ? await readHelper.decodeCompressedBlocksOnDawn(refRaw, 'bc7-rgba-unorm', w, h)
            : await readHelper.readTextureMipF32(refTex, mip, layer);
          const cmp = compareDecodedRgba(natDec.rgbaF32, refDec.rgbaF32, { rawNatBlocks: natBytes, rawRefBlocks: refRaw });
          mReport = { mip, width: w, height: h, format: fmt, decodePath: 'dawn-hw-bc7', ...cmp };
          neutralMips.push({ mip, width: w, height: h, rgbaF32: natDec.rgbaF32 });
          natCutoutMips.push({ mip, width: w, height: h, rgbaF32: natDec.rgbaF32 });
          refCutoutMips.push({ mip, width: w, height: h, rgbaF32: refDec.rgbaF32 });
        } else if (fmt === 'astc-4x4-unorm') {
          const natAstc = decodeAstc4x4Image(natBytes, w, h);
          let refBlocks;
          if (explicitRefBytes) {
            refBlocks = explicitRefBytes;
          } else if (supportsASTC && refTex && refTex.format === 'astc-4x4-unorm') {
            refBlocks = await s6k.baker.readTextureMipRaw(refTex, mip, w, layer, true, h);
          } else {
            const isHybrid = opts.outputProfile === 'detail-hybrid';
            const isCompact = opts.outputProfile === 'detail-compact-1tex';
            const isScalarSlot = slot === 'tex1' || slot === 'scalarTex';
            const writeSlot = (isScalarSlot || isCompact) ? 1 : 0;
            const srcMip = mip + ((isHybrid && isScalarSlot && opts.scalarScale === 0.5) ? 1 : 0);
            refBlocks = await encodeWebGpuAstcBlocksFromTex(
              device, s6k.baker, refMat.tex0, refMat.tex1, srcMip, w, h,
              {
                detailHybrid: isHybrid,
                detailCompact: isCompact,
                detailAlpha: opts.detailAlpha || 'height',
                writeSlot,
              },
            );
          }
          const refAstc = decodeAstc4x4Image(refBlocks, w, h);
          const cmp = compareDecodedRgba(natAstc.rgbaF32, refAstc.rgbaF32, { rawNatBlocks: natBytes, rawRefBlocks: refBlocks });
          const khronosOk = natAstc.invalidBlocks === 0 && refAstc.invalidBlocks === 0;
          mReport = {
            mip, width: w, height: h, format: fmt,
            decodePath: 'cpu-khronos-c2-astc4x4',
            invalidBlocks: natAstc.invalidBlocks,
            refInvalidBlocks: refAstc.invalidBlocks,
            astcModes: natAstc.stats,
            errors: natAstc.errors,
            ...cmp,
            gates: { khronosSpecValid: khronosOk, ...cmp.gates },
            passed: khronosOk && cmp.passed,
          };
          neutralMips.push({ mip, width: w, height: h, rgbaF32: natAstc.rgbaF32 });
          natCutoutMips.push({ mip, width: w, height: h, rgbaF32: natAstc.rgbaF32 });
          refCutoutMips.push({ mip, width: w, height: h, rgbaF32: refAstc.rgbaF32 });
        } else {
          // Uncompressed: rgba8unorm, rg8unorm, rg16unorm, rgba16float
          const refRaw = explicitRefBytes ?? await s6k.baker.readTextureMipRaw(refTex, mip, w, layer, false, h);
          const refFmt = explicitRefBytes ? fmt : (refTex?.format || fmt);
          if (fmt === 'rg16unorm' && refFmt === 'rgba16float') {
            // Native Vulkan/DX12 emits rg16unorm while Dawn WebGPU without unorm16 feature falls back to rgba16float!
            // Compare ONLY the 2 real (R, G) channels in rg16float space (no dummy B/A padding).
            mReport = { mip, ...compareRg16UnormVsRgba16Float(natBytes, refRaw, w, h, { mode }) };
          } else {
            mReport = { mip, ...compareUncompressedBuffers(natBytes, refRaw, fmt, w, h, { mode }) };
          }
          aggUncompTotal += mReport.totalValues;
          aggUncompWithin1 += mReport.within1LsbCount;
          if (fmt === 'rgba8unorm') {
            const natDec = decodeUncompressedBytes(natBytes, fmt, w, h);
            const refDec = decodeUncompressedBytes(refRaw, fmt, w, h);
            neutralMips.push({ mip, width: w, height: h, rgbaF32: natDec.floats });
            natCutoutMips.push({ mip, width: w, height: h, rgbaF32: natDec.floats });
            refCutoutMips.push({ mip, width: w, height: h, rgbaF32: refDec.floats });
          }
        }

        if (!mReport.passed) allTexturesPassed = false;
        mipReports.push(mReport);
      }

      textureReports.push({
        slot,
        format: fmt,
        mipCount: mipReports.length,
        passed: mipReports.every((m) => m.passed),
        mips: mipReports,
      });

      // Evaluate mip neutrality on detail-hybrid scalarTex (tex1) OR pbr-2tex tex0 when zone is skin/textile
      const isNeutralTarget = (zone === 'skin' || zone === 'textile') && neutralMips.length > 0 && (
        (opts.outputProfile === 'detail-hybrid' && (slot === 'tex1' || slot === 'scalarTex'))
        || ((!opts.outputProfile || opts.outputProfile === 'pbr-2tex') && (slot === 'tex0' || slot === 'albedoRoughTex'))
      );
      if (isNeutralTarget) {
        neutralityReport = evaluateMipNeutrality(neutralMips, {
          zone,
          channelMode: opts.outputProfile === 'detail-hybrid' ? 'microLuma' : 'rgb',
        });
      }

      // Evaluate cutout gate on baseColor (glTF) when cutout config present or preset has opacity
      if ((manifest.cutout || refMat?.hasOpacity) && slot === 'baseColor' && natCutoutMips.length > 0) {
        cutoutReport = evaluateCutoutMips(natCutoutMips, refCutoutMips, {
          alphaCutoff: manifest.cutout?.alphaCutoff ?? refMat?.alphaCutoff ?? 0.5,
          alphaChannel: 3,
          smallMipAlphaScales: manifest.cutout?.smallMipAlphaScales ?? null,
          cutoutMode: manifest.cutoutMode ?? manifest.cutout?.mode ?? 'parity-and-fidelity',
          requireSmallMipScales: Boolean(manifest.cutout?.requireSmallMipScales ?? false),
        });
      }
    }

    const aggUncompShareOk = aggUncompTotal === 0 || (aggUncompWithin1 / aggUncompTotal) >= REV3_GATES.UNCOMP_WITHIN_1LSB_MIN;
    const neutralityOk = neutralityReport ? neutralityReport.passed : true;
    const cutoutOk = cutoutReport ? cutoutReport.passed : true;
    const allPassed = inventory.passed && allTexturesPassed && aggUncompShareOk && neutralityOk && cutoutOk;

    return {
      schemaVersion: REPORT_SCHEMA_VERSION,
      backend: manifest.backend || 'native',
      deviceName: manifest.deviceName || 'unknown',
      mode,
      preset: manifest.preset,
      bakeType,
      zone,
      options: opts,
      inventory,
      aggregateUncompressed: aggUncompTotal > 0 ? {
        totalValues: aggUncompTotal,
        within1LsbCount: aggUncompWithin1,
        fracWithin1Lsb: +(aggUncompWithin1 / aggUncompTotal).toFixed(6),
        passed: aggUncompShareOk,
      } : null,
      neutrality: neutralityReport,
      cutout: cutoutReport,
      textures: textureReports,
      allPassed,
    };
  } finally {
    refMat?.destroy?.();
    if (refUncompMat && refUncompMat !== refMat) refUncompMat.destroy?.();
    s6k.dispose();
  }
}

// =============================================================================
// 7. Live Self-Test & Negative Perturbation Calibration Suite (`--self-test`)
// =============================================================================
async function runSelfTest(outPath) {
  const { device, supportsBC, supportsASTC, isSoftwareFallback } = await createDawnDevice();
  const readHelper = await createDawnReadbackHelper(device);
  const s6k = createGelatinSynth6k(device, { trackVram: true, label: 'comparator-selftest' });
  const checks = [];

  try {
    // --- A. Pure-CPU Negative Perturbation Gate Calibration ---
    const cpuCalib = {};
    {
      // 1. Uncompressed LSB gates (same-device vs hw-vs-sw)
      const ref = new Uint8Array(4096 * 4).fill(128);
      const plus1 = new Uint8Array(ref);
      plus1[0] = 129; // 1 LSB on 1/16384 channels -> pass same-device
      const plus2One = new Uint8Array(ref);
      plus2One[0] = 130; // 2 LSB on 1/16384 (<0.2%) -> FAIL same-device, PASS hw-vs-sw!
      const plus3One = new Uint8Array(ref);
      plus3One[0] = 131; // 3 LSB -> FAIL both!
      const plus2Many = new Uint8Array(ref);
      for (let i = 0; i < 64; i++) plus2Many[i] = 130; // 64/16384 = 0.39% > 0.2% -> FAIL hw-vs-sw 99.8% rule!
      cpuCalib.uncomp1LsbSameDevPass = compareUncompressedBuffers(plus1, ref, 'rgba8unorm', 64, 64, { mode: 'same-device' }).passed === true;
      cpuCalib.uncomp2LsbSameDevFail = compareUncompressedBuffers(plus2One, ref, 'rgba8unorm', 64, 64, { mode: 'same-device' }).passed === false;
      cpuCalib.uncomp2LsbHwVsSwPass = compareUncompressedBuffers(plus2One, ref, 'rgba8unorm', 64, 64, { mode: 'hw-vs-sw' }).passed === true;
      cpuCalib.uncomp3LsbHwVsSwFail = compareUncompressedBuffers(plus3One, ref, 'rgba8unorm', 64, 64, { mode: 'hw-vs-sw' }).passed === false;
      cpuCalib.uncomp998ShareFail = compareUncompressedBuffers(plus2Many, ref, 'rgba8unorm', 64, 64, { mode: 'hw-vs-sw' }).passed === false;

      // 2. rg16unorm + rgba16float roundtrip & NaN rejection
      const rg16 = new Uint16Array(64 * 64 * 2).fill(32768);
      const rg16Plus1 = new Uint16Array(rg16); rg16Plus1[0] = 32769;
      cpuCalib.rg16UnormPass = compareUncompressedBuffers(new Uint8Array(rg16Plus1.buffer), new Uint8Array(rg16.buffer), 'rg16unorm', 64, 64).passed === true;

      const f16Ref = new Uint16Array(64 * 64 * 4).fill(f32ToF16(0.5));
      const f16Nan = new Uint16Array(f16Ref); f16Nan[0] = 0x7e00;
      cpuCalib.rgba16fExactPass = compareUncompressedBuffers(new Uint8Array(f16Ref.buffer), new Uint8Array(f16Ref.buffer), 'rgba16float', 64, 64).passed === true;
      cpuCalib.rgba16fNanFail = compareUncompressedBuffers(new Uint8Array(f16Nan.buffer), new Uint8Array(f16Ref.buffer), 'rgba16float', 64, 64).passed === false;

      // 3. BC5 normal angle gate fail check
      const flatN = new Float32Array(256 * 2).fill(0.5);
      const tiltN = new Float32Array(flatN);
      for (let i = 0; i < 256; i++) tiltN[i * 2] = 0.52; // ~1 deg tilt
      cpuCalib.bc5TiltFail = compareNormalAngularDeg(tiltN, flatN, 0.45).passed === false;

      // 4. BC7/ASTC PSNR < 48 dB fail check
      const aF = new Float32Array(64 * 64 * 4).fill(0.5);
      const bF = new Float32Array(64 * 64 * 4).fill(0.52);
      cpuCalib.blockPsnrFail = compareDecodedRgba(aF, bF).passed === false;

      // 5. Corrupt ASTC block detection (both all-0xFF and legacy swapped-bit Table C.2.7 Row-6 0x248)
      const badAstc = new Uint8Array(16).fill(0xFF); // bits[3:2] == 3 -> unsupported block mode row!
      const badRow6 = new Uint8Array(16);
      new DataView(badRow6.buffer).setUint32(0, (8 << 13) | 0x248, true); // illegal 12x4 grid > 4x4!
      cpuCalib.corruptAstcDetected = decodeAstc4x4Image(badAstc, 4, 4).invalidBlocks === 1
        && decodeAstc4x4Image(badRow6, 4, 4).invalidBlocks === 1;

      // 6. Mip neutrality skin (0.004) vs textile (0.006) boundary
      const drift005 = [{ mip: 0, width: 4, rgbaF32: new Float32Array(4 * 4 * 4).fill(0.505) }];
      cpuCalib.neutralitySkinFailAt005 = evaluateMipNeutrality(drift005, { zone: 'skin' }).passed === false;
      cpuCalib.neutralityTextilePassAt005 = evaluateMipNeutrality(drift005, { zone: 'textile' }).passed === true;

      // 7. Cutout small-mip scale != 1.0 + unmeasured scale + ref-parity + strict absolute fidelity checks (Q01)
      const makeCutMip = (mip, w, passCount) => {
        const buf = new Float32Array(w * w * 4);
        for (let i = 0; i < w * w; i++) buf[i * 4 + 3] = i < passCount ? 0.8 : 0.2;
        return { mip, width: w, height: w, rgbaF32: buf };
      };
      const m0Cut = { mip: 0, width: 4, height: 4, rgbaF32: new Float32Array(16 * 4).fill(0.6) };
      const m8Cut = { mip: 8, width: 2, height: 2, rgbaF32: new Float32Array(4 * 4).fill(0.6) };
      cpuCalib.cutoutSmallScaleFail = evaluateCutoutMips([m0Cut, m8Cut], [m0Cut, m8Cut], { smallMipAlphaScales: { '8': 1.25 } }).passed === false;
      const unmeasCut = evaluateCutoutMips([m0Cut, m8Cut], [m0Cut, m8Cut], { requireSmallMipScales: true });
      cpuCalib.cutoutSmallScaleUnmeasuredFail = unmeasCut.passed === false && unmeasCut.gates.smallMipsScaleMeasured === false;
      // Native vs ref differs by 2/64 = 0.03125 > 0.015 -> MUST FAIL even if both <= 0.05 from cov0!
      cpuCalib.cutoutRefParityFail = evaluateCutoutMips(
        [makeCutMip(0, 8, 32), makeCutMip(5, 8, 30)],
        [makeCutMip(0, 8, 32), makeCutMip(5, 8, 32)],
      ).passed === false;
      // Reference absent & native drifts 8/64 = 0.125 > 0.05 -> MUST FAIL!
      cpuCalib.cutoutDriftFailWithoutRef = evaluateCutoutMips(
        [makeCutMip(0, 8, 32), makeCutMip(5, 8, 24)],
        null,
      ).passed === false;
      // Default parity-and-fidelity MUST FAIL when both nat & ref drift > 0.05; explicit parity-only passes!
      const bothDriftStrict = evaluateCutoutMips(
        [makeCutMip(0, 8, 32), makeCutMip(5, 8, 25)],
        [makeCutMip(0, 8, 32), makeCutMip(5, 8, 25)],
      );
      const bothDriftParityOnly = evaluateCutoutMips(
        [makeCutMip(0, 8, 32), makeCutMip(5, 8, 25)],
        [makeCutMip(0, 8, 32), makeCutMip(5, 8, 25)],
        { cutoutMode: 'parity-only' },
      );
      cpuCalib.cutoutStrictFidelityFailsEvenIfRefDrifts = bothDriftStrict.passed === false
        && bothDriftStrict.gates.mips0To6AbsoluteCoverage === false
        && bothDriftStrict.gates.mips0To6RefParity === true;
      cpuCalib.cutoutParityOnlyPassesWhenNatMatchesRef = bothDriftParityOnly.passed === true
        && bothDriftParityOnly.gates.mips0To6AbsoluteCoverage === false;

      // 8. Q04 rg16unorm vs rgba16float 2-channel accounting (no dummy B/A dilution)
      const rg16Nat = new Uint16Array(16 * 16 * 2).fill(32768);
      const f16Ref16 = new Uint16Array(16 * 16 * 4);
      for (let i = 0; i < 16 * 16; i++) {
        f16Ref16[i * 4 + 0] = f32ToF16(32768 / 65535);
        f16Ref16[i * 4 + 1] = f32ToF16(32768 / 65535);
        f16Ref16[i * 4 + 2] = 0;
        f16Ref16[i * 4 + 3] = f32ToF16(1.0);
      }
      rg16Nat[0] = Math.round((32768 / 65535 + 2 / 2048) * 65535);
      rg16Nat[2] = Math.round((32768 / 65535 + 2 / 2048) * 65535);
      const rg16Cmp = compareRg16UnormVsRgba16Float(
        new Uint8Array(rg16Nat.buffer), new Uint8Array(f16Ref16.buffer), 16, 16, { mode: 'hw-vs-sw' },
      );
      cpuCalib.rg16TwoErrorsFail512 = rg16Cmp.totalValues === 512 && rg16Cmp.passed === false;

      // 9. Q05 unrounded PSNR gate (47.996 dB must fail even though 2-decimal display rounds to 48.00)
      const err47996 = Math.pow(10, -47.996 / 20);
      const a48 = new Float32Array(16 * 4).fill(0.5);
      const b48 = new Float32Array(16 * 4).fill(0.5 + err47996);
      const cmp47996 = compareDecodedRgba(a48, b48);
      cpuCalib.psnrUnrounded47996Fail = cmp47996.gates.psnr === false && cmp47996.passed === false;
    }
    const cpuCalibAllPass = Object.values(cpuCalib).every(Boolean);
    checks.push({ id: 'cpu_negative_perturbation_calibration', passed: cpuCalibAllPass, details: cpuCalib });

    // --- B. Live WebGPU Self-Comparison: skin_fine_young (detail-hybrid BC5+BC7, Uncomp 16-bit, Raw ASTC 4x4) ---
    const skinBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets/skin/skin_fine_young.s6k')));
    if (supportsBC) {
      const matBc = await s6k.bakeMaterial(skinBytes, {
        size: 1024, outputProfile: 'detail-hybrid', compression: 'bc', normalRange: 0.45, linearAlbedoMips: true, generateMips: true,
      });
      try {
        const bc5Mips = [];
        const bc7Mips = [];
        const neutralEntries = [];
        for (let m = 0; m < matBc.mipCount; m++) {
          const mw = Math.max(1, 1024 >> m);
          const rawN = await s6k.baker.readTextureMipRaw(matBc.tex0, m, mw, 0, true);
          const rawS = await s6k.baker.readTextureMipRaw(matBc.tex1, m, mw, 0, true);
          const decN_hw = await readHelper.decodeCompressedBlocksOnDawn(rawN, 'bc5-rg-unorm', mw, mw);
          const refN_hw = await readHelper.readTextureMipF32(matBc.tex0, m, 0);
          const decN_cpu = decodeBc5UnormImage(rawN, mw, mw);
          // Same-decoder HW BC5 upload roundtrip vs direct textureLoad (must be exact 0.0000 deg across all 11 mips incl. 2x2 & 1x1!)
          const angHwRoundtrip = compareNormalAngularDeg(extractRgFromRgbaF32(decN_hw.rgbaF32), extractRgFromRgbaF32(refN_hw.rgbaF32), 0.45);
          // Cross-check exact CPU BC5 decoder against HW TMU within D3D12 6-bit interpolation spec tolerance (<= 0.10 deg mean, <= 1.0 deg max)
          const angCpuVsHw = compareNormalAngularDeg(decN_cpu.rgF32, extractRgFromRgbaF32(decN_hw.rgbaF32), 0.45);
          const cpuSanityOk = angCpuVsHw.meanDeg <= 0.10 && angCpuVsHw.maxDeg <= 1.0;
          bc5Mips.push({
            mip: m, width: mw,
            hwRoundtripMeanDeg: angHwRoundtrip.meanDeg,
            hwRoundtripMaxDeg: angHwRoundtrip.maxDeg,
            cpuVsHwMeanDeg: angCpuVsHw.meanDeg,
            passed: angHwRoundtrip.passed && cpuSanityOk,
          });

          const decS = await readHelper.decodeCompressedBlocksOnDawn(rawS, 'bc7-rgba-unorm', mw, mw);
          const refS = await readHelper.readTextureMipF32(matBc.tex1, m, 0);
          const cmpS = compareDecodedRgba(decS.rgbaF32, refS.rgbaF32, { rawNatBlocks: rawS, rawRefBlocks: rawS });
          bc7Mips.push({ mip: m, width: mw, psnrRgbaDb: cmpS.psnrRgbaDb, mae: cmpS.mae, passed: cmpS.passed });
          neutralEntries.push({ mip: m, width: mw, rgbaF32: decS.rgbaF32 });
        }
        const neut = evaluateMipNeutrality(neutralEntries, { zone: 'skin', channelMode: 'microLuma' });
        checks.push({
          id: 'live_skin_detail_hybrid_bc5_bc7_all11mips',
          passed: bc5Mips.every((x) => x.passed) && bc7Mips.every((x) => x.passed) && neut.passed,
          maxBc5HwRoundtripMeanDeg: Math.max(...bc5Mips.map((x) => x.hwRoundtripMeanDeg)),
          maxBc5CpuVsHwMeanDeg: Math.max(...bc5Mips.map((x) => x.cpuVsHwMeanDeg)),
          minBc7PsnrDb: Math.min(...bc7Mips.map((x) => x.psnrRgbaDb)),
          maxMipDriftFromHalf: neut.maxMipDriftFromHalf,
        });
      } finally {
        matBc.destroy();
      }
    }

    // --- C. Live WebGPU Uncompressed 16-bit normal + Raw ASTC 4x4 CPU Khronos C.2 Check ---
    {
      const mat16 = await s6k.bakeMaterial(skinBytes, {
        size: 256, outputProfile: 'detail-hybrid', compression: 'uncompressed', normalPrecision: '16bit', normalRange: 0.45, linearAlbedoMips: true, generateMips: true,
      });
      const matPbr = await s6k.bakeMaterial(skinBytes, {
        size: 256, outputProfile: 'pbr-2tex', compression: 'uncompressed', normalRange: 0.45, linearAlbedoMips: true, generateMips: true,
      });
      try {
        const rawN16 = await s6k.baker.readTextureMipRaw(mat16.tex0, 0, 256, 0, false);
        const cmp16 = compareUncompressedBuffers(rawN16, rawN16, mat16.formatNormal, 256, 256, { mode: 'same-device' });

        // Test raw ASTC 4x4 blocks on 256x256 AND tiny 2x2 / 1x1 mips without requiring sampled ASTC!
        const astcMipChecks = [];
        for (const mip of [0, 7, 8]) {
          const mw = 256 >> mip; // 256, 2, 1
          const blocks = await encodeWebGpuAstcBlocksFromTex(device, s6k.baker, matPbr.tex0, matPbr.tex1, mip, mw, mw, {
            detailHybrid: true, writeSlot: 1,
          });
          const dec = decodeAstc4x4Image(blocks, mw, mw);
          const selfCmp = compareDecodedRgba(dec.rgbaF32, dec.rgbaF32, { rawNatBlocks: blocks, rawRefBlocks: blocks });
          astcMipChecks.push({ mip, width: mw, invalidBlocks: dec.invalidBlocks, modes: dec.stats, passed: dec.invalidBlocks === 0 && selfCmp.passed });
        }
        checks.push({
          id: 'live_uncomp16_and_cpu_khronos_astc4x4_incl_2x2_1x1',
          passed: cmp16.passed && astcMipChecks.every((x) => x.passed),
          normal16Format: mat16.formatNormal,
          astcMipChecks,
        });
      } finally {
        mat16.destroy();
        matPbr.destroy();
      }
    }

    // --- D. Live WebGPU Textile Mip Neutrality Check (cotton_jersey.s6k <= 0.006) ---
    if (supportsBC) {
      const texBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets/textiles/cotton_jersey.s6k')));
      const matTex = await s6k.bakeMaterial(texBytes, {
        size: 1024, outputProfile: 'detail-hybrid', compression: 'bc', normalRange: 1.0, linearAlbedoMips: true, generateMips: true,
      });
      try {
        const entries = [];
        for (let m = 0; m < matTex.mipCount; m++) {
          const mw = Math.max(1, 1024 >> m);
          const dec = await readHelper.readTextureMipF32(matTex.tex1, m, 0);
          entries.push({ mip: m, width: mw, rgbaF32: dec.rgbaF32 });
        }
        const neut = evaluateMipNeutrality(entries, { zone: 'textile', channelMode: 'microLuma' });
        checks.push({
          id: 'live_textile_cotton_jersey_mip_neutrality',
          passed: neut.passed,
          maxMipDriftFromHalf: neut.maxMipDriftFromHalf,
          limit: neut.limit,
        });
      } finally {
        matTex.destroy();
      }
    }

    // --- E. Live WebGPU 512^2 Synthetic Castaño BC7 Cutout Gate (mips 0..6 <= 0.05 & <16-texel scale == 1.0) ---
    if (supportsBC) {
      await s6k.ensureReady({ v5Ext: true });
      const N = 512;
      const mips = 10;
      const albCpu = new Uint8Array(N * N * 4);
      const nrmCpu = new Uint8Array(N * N * 4);
      const extCpu = new Uint8Array(N * N * 4);
      let passRef = 0;
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const ux = (x + 0.5) / N;
          const vy = (y + 0.5) / N;
          const macro = 0.45 * Math.sin(2 * Math.PI * (ux * 2 + vy * 1) + 0.3)
            + 0.35 * Math.cos(2 * Math.PI * (ux * 3 - vy * 2) + 1.2)
            + 0.25 * Math.sin(2 * Math.PI * (ux * 5 + vy * 4) + 2.1);
          const fine = 0.55 * Math.sin(2 * Math.PI * (ux * 17 + vy * 11) + 0.8)
            + 0.45 * Math.cos(2 * Math.PI * (ux * 23 - vy * 19) + 1.7)
            + 0.35 * Math.sin(2 * Math.PI * (ux * 37 + vy * 29) + 0.2);
          const aU8 = Math.round(Math.max(0, Math.min(1, 0.5 + (0.40 * macro + 0.60 * fine - 0.34) * 6.0)) * 255);
          if (aU8 >= 128) passRef++;
          const o = (y * N + x) * 4;
          albCpu[o] = 65; albCpu[o + 1] = 148; albCpu[o + 2] = 52; albCpu[o + 3] = 110;
          nrmCpu[o] = 128; nrmCpu[o + 1] = 128; nrmCpu[o + 2] = 230; nrmCpu[o + 3] = 128;
          extCpu[o] = 0; extCpu[o + 1] = aU8; extCpu[o + 2] = 0; extCpu[o + 3] = 255;
        }
      }
      const c0True = passRef / (N * N);
      const uTmp = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const tAlb = device.createTexture({ size: [N, N, 1], mipLevelCount: mips, format: 'rgba8unorm', usage: uTmp });
      const tNrm = device.createTexture({ size: [N, N, 1], mipLevelCount: mips, format: 'rgba8unorm', usage: uTmp });
      const tExtBox = device.createTexture({ size: [N, N, 1], mipLevelCount: mips, format: 'rgba8unorm', usage: uTmp });
      const tExtSc = device.createTexture({ size: [N, N, 1], mipLevelCount: mips, format: 'rgba8unorm', usage: uTmp });
      const bcBase = device.createTexture({ size: [N, N, 1], mipLevelCount: mips, format: 'bc7-rgba-unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC });
      const scaleRead = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const gltfTmp = s6k.baker._getGltfWorkTriple(N, 1);

      try {
        device.queue.writeTexture({ texture: tAlb, mipLevel: 0 }, albCpu, { bytesPerRow: N * 4, rowsPerImage: N }, [N, N, 1]);
        device.queue.writeTexture({ texture: tNrm, mipLevel: 0 }, nrmCpu, { bytesPerRow: N * 4, rowsPerImage: N }, [N, N, 1]);
        device.queue.writeTexture({ texture: tExtBox, mipLevel: 0 }, extCpu, { bytesPerRow: N * 4, rowsPerImage: N }, [N, N, 1]);

        const slots = resolveChannelSlots(S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY);
        s6k.baker._resetURing();
        const enc0 = device.createCommandEncoder();
        enc0.clearBuffer(s6k.baker._alphaHistBuf, 0, s6k.baker._alphaHistBuf.size);
        s6k.baker._encodeAlphaRefMip0(enc0, tExtBox, N, N, slots.opacitySlot, 0.5);
        s6k.baker._flushURing();
        device.queue.submit([enc0.finish()]);

        // Step mip-by-mip so we capture exact GPU alphaScale on small mips 8 (2x2) and 9 (1x1)!
        const smallMipAlphaScales = {};
        for (let m = 0; m < mips - 1; m++) {
          const srcW = N >> m;
          const dstW = N >> (m + 1);
          const encM = device.createCommandEncoder();
          s6k.baker._encodeMipChainRGBA8Ext(encM, tAlb, tNrm, tExtBox, tExtSc, srcW, m, 1, {
            alphaSlot: slots.opacitySlot, alphaCutoff: 0.5, fallbackC0: c0True,
          });
          if (dstW * dstW < 16) encM.copyBufferToBuffer(s6k.baker._alphaScaleBuf, 0, scaleRead, 0, 16);
          s6k.baker._flushURing();
          device.queue.submit([encM.finish()]);
          if (dstW * dstW < 16) {
            await scaleRead.mapAsync(GPUMapMode.READ, 0, 16);
            smallMipAlphaScales[String(m + 1)] = new Float32Array(scaleRead.getMappedRange(0, 16).slice(0))[0];
            scaleRead.unmap();
          }
        }

        const encP = device.createCommandEncoder();
        const g0 = gltfTmp.tex0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
        const g1 = gltfTmp.tex1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
        const g2 = gltfTmp.tex2.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
        for (let m = 0; m < mips; m++) {
          const mw = N >> m;
          s6k.baker._encodePackGltfPbr(
            encP,
            tAlb.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }),
            tNrm.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }),
            (m > 0 ? tExtSc : tExtBox).createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }),
            g0, g1, g2,
            { dstW: mw, dstH: mw, slots, packMode: 0 },
          );
          s6k.baker._encodeBcnUpload(encP, g0, null, bcBase, null, {
            srcW: mw, dstMip: m, dstLayer0: 0, dstLayer1: null, tex0Mode5Alpha: true,
          });
        }
        s6k.baker._flushURing();
        device.queue.submit([encP.finish()]);
        await device.queue.onSubmittedWorkDone();

        const cutMips = [];
        for (let m = 0; m < mips; m++) {
          const dec = await readHelper.readTextureMipF32(bcBase, m, 0);
          cutMips.push({ mip: m, width: dec.width, height: dec.height, rgbaF32: dec.rgbaF32 });
        }
        const cutRep = evaluateCutoutMips(cutMips, cutMips, {
          alphaCutoff: 0.5,
          alphaChannel: 3,
          smallMipAlphaScales,
          cutoutMode: 'parity-and-fidelity',
          requireSmallMipScales: true,
        });
        checks.push({
          id: 'live_cutout_512_bc7_mips0_6_and_small_mip_scale_one',
          passed: cutRep.passed,
          cov0: cutRep.cov0,
          maxDriftM0To6: cutRep.maxDriftM0To6,
          smallMipAlphaScales,
        });
      } finally {
        tAlb.destroy();
        tNrm.destroy();
        tExtBox.destroy();
        tExtSc.destroy();
        bcBase.destroy();
        scaleRead.destroy();
      }
    }

    s6k.dispose();
    const postDisposeLiveBytes = s6k.vramSnapshot().liveBytes;
    const allPassed = checks.every((c) => c.passed) && postDisposeLiveBytes === 0;
    const report = {
      schemaVersion: REPORT_SCHEMA_VERSION,
      mode: 'self-test',
      environment: { supportsBC, supportsASTC, isSoftwareFallback },
      postDisposeLiveBytes,
      checks,
      allPassed,
    };
    if (outPath) {
      mkdirSync(path.dirname(outPath), { recursive: true });
      writeFileSync(outPath, JSON.stringify(report, null, 2));
    }
    console.log(JSON.stringify(report, null, 2));
    if (!allPassed) process.exitCode = 1;
  } finally {
    try { s6k.dispose(); } catch {}
    device.destroy();
  }
}

// =============================================================================
// 8. CLI Entrypoint
// =============================================================================
export function parseArgs(argv) {
  const args = {
    dumpDir: null,
    manifest: null,
    nativeFile: null,
    format: null,
    width: null,
    height: null,
    mip: 0,
    layer: 0,
    slot: 'tex0',
    preset: null,
    profile: 'detail-hybrid',
    compression: 'auto',
    scalarScale: 1,
    normalPrecision: '8bit',
    normalRange: 1.0,
    linearAlbedoMips: false,
    size: null,
    bakeType: 'bakeMaterial',
    mode: null,
    zone: 'auto',
    backend: 'native',
    out: null,
    selfTest: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dump-dir') args.dumpDir = path.resolve(argv[++i]);
    else if (a === '--manifest') args.manifest = path.resolve(argv[++i]);
    else if (a === '--native-file') args.nativeFile = path.resolve(argv[++i]);
    else if (a === '--format') args.format = argv[++i];
    else if (a === '--width') args.width = Number(argv[++i]);
    else if (a === '--height') args.height = Number(argv[++i]);
    else if (a === '--mip') args.mip = Number(argv[++i]);
    else if (a === '--layer') args.layer = Number(argv[++i]);
    else if (a === '--slot') args.slot = argv[++i];
    else if (a === '--preset') args.preset = argv[++i];
    else if (a === '--profile') args.profile = argv[++i];
    else if (a === '--compression') args.compression = argv[++i];
    else if (a === '--scalar-scale') args.scalarScale = Number(argv[++i]);
    else if (a === '--normal-precision') args.normalPrecision = argv[++i];
    else if (a === '--normal-range') args.normalRange = Number(argv[++i]);
    else if (a === '--linear-albedo-mips') args.linearAlbedoMips = true;
    else if (a === '--size') args.size = Number(argv[++i]);
    else if (a === '--bake-type') args.bakeType = argv[++i];
    else if (a === '--mode') {
      const m = argv[++i];
      args.mode = resolveCompareMode(m, null);
    }
    else if (a === '--zone') args.zone = argv[++i];
    else if (a === '--backend') args.backend = argv[++i];
    else if (a === '--out') args.out = path.resolve(argv[++i]);
    else if (a === '--self-test') args.selfTest = true;
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage:\n'
        + '  node tools/compare-native-vs-webgpu.mjs --dump-dir <dir> [--mode same-device|hw-vs-sw] [--out <report.json>]\n'
        + '  node tools/compare-native-vs-webgpu.mjs --manifest <dump.json> [--out <report.json>]\n'
        + '  node tools/compare-native-vs-webgpu.mjs --native-file <bin> --format <fmt> --width <w> --preset <s6k> [options]\n'
        + '  node tools/compare-native-vs-webgpu.mjs --self-test [--out <report.json>]',
      );
      process.exit(0);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.selfTest) {
    await runSelfTest(args.out);
    return;
  }

  let manifest;
  let baseDir;
  let strictInventory = true;
  if (args.manifest || args.dumpDir) {
    const manifestPath = args.manifest || path.join(args.dumpDir, 'dump.json');
    if (!existsSync(manifestPath)) throw new Error(`Dump manifest not found: ${manifestPath}`);
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.mode = resolveCompareMode(args.mode, manifest.mode);
    if (args.zone !== 'auto') manifest.zone = args.zone;
    baseDir = path.dirname(manifestPath);
  } else if (args.nativeFile && args.format && args.width && args.preset) {
    strictInventory = false;
    const h = args.height ?? args.width;
    const size = args.size ?? (args.width << args.mip);
    manifest = {
      schemaVersion: '1.0.0',
      backend: args.backend,
      mode: resolveCompareMode(args.mode, null),
      preset: args.preset,
      zone: args.zone,
      bakeType: args.bakeType,
      options: {
        size,
        outputProfile: args.profile,
        compression: args.compression,
        scalarScale: args.scalarScale,
        normalPrecision: args.normalPrecision,
        normalRange: args.normalRange,
        linearAlbedoMips: args.linearAlbedoMips,
        generateMips: args.mip > 0,
      },
      textures: [{
        slot: args.slot,
        format: args.format,
        width: size,
        height: size,
        layer: args.layer,
        mips: [{ mip: args.mip, width: args.width, height: h, file: args.nativeFile }],
      }],
    };
    baseDir = path.dirname(args.nativeFile);
  } else {
    throw new Error('Specify --dump-dir <dir>, --manifest <dump.json>, --native-file ..., or --self-test');
  }

  const { device, supportsBC, supportsASTC } = await createDawnDevice();
  try {
    const readHelper = await createDawnReadbackHelper(device);
    const report = await compareManifestAgainstWebGpu(manifest, baseDir, {
      device, supportsBC, supportsASTC, readHelper, strictInventory,
    });
    if (args.out) {
      mkdirSync(path.dirname(args.out), { recursive: true });
      writeFileSync(args.out, JSON.stringify(report, null, 2));
    }
    console.log(JSON.stringify(report, null, 2));
    if (!report.allPassed) process.exitCode = 1;
  } finally {
    device.destroy();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.stack || err);
    process.exit(1);
  });
}
