#!/usr/bin/env node
// Synth-6K v6.7 General Micro-Detail Preset Verification Harness (tools/verify-micro-presets.mjs)
// 100% project-agnostic: audits tileable micro-relief .s6k presets (and/or 16-bit source maps)
// across skin zones (fine_young, sebaceous_tzone, anisotropic_crease, vermilion_lip, palm_knuckle)
// and neutral recolorable woven/knitted textiles (Gate 6) on Dawn WebGPU:
//   Gate 1: Source-masked anti-orange-peel & zone morphology (plateau tilt RMS, sulcus/pore/collar areas, cycles/mm PSD)
//   Gate 2: Physical channel coupling (OpenGL -grad_gl(H), H/AO, -div_gl(N), AO/Rough, sebum collar contrast) + decoded BC5/BC7 fidelity
//   Gate 3: Neutrality across every mip level, YCoCg bias, P99-P01 contrast, <0.25 cyc/mm blotch cap, Fitzpatrick/dye CIEDE2000
//   Gate 4: 2D FFT normalized autocorrelation (incl. H/V axes & 2x2 anti-repeat / flow-warp repeats)
//   Gate 5: 4-bucket VRAM report (resident, retainedScratch, transientPeak, postDisposeLiveBytes === 0) + 64x64 golden vector
//   Gate 6 (textile): T^2 seam wrap (< 0.015), 2D FFT weave orientation/period peaks (cyc/mm), coupling, neutral recolorability & codec fidelity

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync, inflateSync, deflateSync } from 'node:zlib';

import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import { decodeS6k } from '../src/s6k-codec.js';

// =============================================================================
// 1. Self-Contained 8-bit & 16-bit PNG Decoder / Encoder (Zero External Deps)
// =============================================================================
const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32Png(buf, start = 0, end = buf.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode an 8-bit or 16-bit non-interlaced PNG (Gray, RGB, GrayA, RGBA) into Float32Array normalized [0, 1].
 * Preserves full 16-bit precision (`u16 / 65535.0`) without 8-bit truncation.
 */
export function decodePng(bufInput) {
  const buf = bufInput instanceof Uint8Array ? bufInput : new Uint8Array(bufInput);
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== PNG_SIG[i]) throw new Error('Invalid PNG signature');
  }
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks = [];

  while (pos + 12 <= buf.byteLength) {
    const len = dv.getUint32(pos, false);
    const type = String.fromCharCode(buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]);
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.byteLength) throw new Error(`Truncated PNG chunk ${type}`);
    if (type === 'IHDR') {
      width = dv.getUint32(dataStart, false);
      height = dv.getUint32(dataStart + 4, false);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  if (interlace !== 0) throw new Error('Interlaced PNG is not supported');
  if (bitDepth !== 8 && bitDepth !== 16) throw new Error(`Unsupported PNG bitDepth=${bitDepth}`);
  const chMap = { 0: 1, 2: 3, 4: 2, 6: 4 };
  const channels = chMap[colorType];
  if (!channels) throw new Error(`Unsupported PNG colorType=${colorType}`);

  let idatLen = 0;
  for (const c of idatChunks) idatLen += c.byteLength;
  const idat = new Uint8Array(idatLen);
  let off = 0;
  for (const c of idatChunks) { idat.set(c, off); off += c.byteLength; }

  const raw = inflateSync(idat);
  const bytesPerSample = bitDepth >> 3;
  const bpp = channels * bytesPerSample;
  const rowBytes = width * bpp;
  const expectedRaw = height * (1 + rowBytes);
  if (raw.byteLength < expectedRaw) {
    throw new Error(`Decompressed PNG too short: ${raw.byteLength} < ${expectedRaw}`);
  }

  const recon = new Uint8Array(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (1 + rowBytes)];
    const srcOff = y * (1 + rowBytes) + 1;
    const dstOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const xVal = raw[srcOff + x];
      const a = x >= bpp ? recon[dstOff + x - bpp] : 0;
      const b = y > 0 ? recon[prevOff + x] : 0;
      const c = (x >= bpp && y > 0) ? recon[prevOff + x - bpp] : 0;
      let v;
      if (filter === 0) v = xVal;
      else if (filter === 1) v = (xVal + a) & 0xff;
      else if (filter === 2) v = (xVal + b) & 0xff;
      else if (filter === 3) v = (xVal + ((a + b) >>> 1)) & 0xff;
      else if (filter === 4) v = (xVal + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unknown PNG filter=${filter}`);
      recon[dstOff + x] = v;
    }
  }

  const count = width * height * channels;
  const data = new Float32Array(count);
  if (bitDepth === 16) {
    const inv = 1.0 / 65535.0;
    for (let i = 0; i < count; i++) {
      const p = i * 2;
      data[i] = ((recon[p] << 8) | recon[p + 1]) * inv;
    }
  } else {
    const inv = 1.0 / 255.0;
    for (let i = 0; i < count; i++) data[i] = recon[i] * inv;
  }
  return { width, height, bitDepth, channels, data };
}

/** Encode an RGBA8 Uint8Array into a lossless PNG Buffer. */
export function encodePngRgba8(rgbaU8, width, height) {
  const rowBytes = width * 4;
  const raw = new Uint8Array(height * (1 + rowBytes));
  for (let y = 0; y < height; y++) {
    const dst = y * (1 + rowBytes);
    raw[dst] = 0; // Filter None
    raw.set(rgbaU8.subarray(y * rowBytes, (y + 1) * rowBytes), dst + 1);
  }
  const idat = deflateSync(raw, { level: 6 });

  const makeChunk = (typeStr, payload) => {
    const chunk = new Uint8Array(12 + payload.byteLength);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, payload.byteLength, false);
    for (let i = 0; i < 4; i++) chunk[4 + i] = typeStr.charCodeAt(i);
    chunk.set(payload, 8);
    dv.setUint32(8 + payload.byteLength, crc32Png(chunk, 4, 8 + payload.byteLength), false);
    return chunk;
  };

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const chunks = [PNG_SIG, makeChunk('IHDR', ihdr), makeChunk('IDAT', idat), makeChunk('IEND', new Uint8Array(0))];
  const total = chunks.reduce((a, c) => a + c.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

// =============================================================================
// 2. Pure-Node .npz (ZIP of .npy) Reader
// =============================================================================
function parseNpy(buf) {
  if (buf[0] !== 0x93 || buf[1] !== 0x4e || buf[2] !== 0x55 || buf[3] !== 0x4d || buf[4] !== 0x50 || buf[5] !== 0x59) {
    throw new Error('Invalid .npy magic');
  }
  const major = buf[6];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const headerLen = major === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true);
  const headerStart = major === 1 ? 10 : 12;
  const headerStr = new TextDecoder().decode(buf.subarray(headerStart, headerStart + headerLen));
  const descrM = /'descr'\s*:\s*'([^']+)'/.exec(headerStr);
  const shapeM = /'shape'\s*:\s*\(([^)]*)\)/.exec(headerStr);
  if (!descrM || !shapeM) throw new Error(`Malformed .npy header: ${headerStr}`);
  const descr = descrM[1];
  const shape = shapeM[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  const count = shape.reduce((a, b) => a * b, 1);
  const dataOff = headerStart + headerLen;
  const payload = buf.subarray(dataOff);
  const pdv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const out = new Float32Array(count);

  if (descr === '|u1' || descr === '|b1') {
    for (let i = 0; i < count; i++) out[i] = payload[i];
  } else if (descr === '<u2') {
    for (let i = 0; i < count; i++) out[i] = pdv.getUint16(i * 2, true);
  } else if (descr === '<i4') {
    for (let i = 0; i < count; i++) out[i] = pdv.getInt32(i * 4, true);
  } else if (descr === '<f4') {
    for (let i = 0; i < count; i++) out[i] = pdv.getFloat32(i * 4, true);
  } else if (descr === '<f8') {
    for (let i = 0; i < count; i++) out[i] = pdv.getFloat64(i * 8, true);
  } else {
    throw new Error(`Unsupported .npy dtype: ${descr}`);
  }
  return { descr, shape, data: out };
}

export function readNpz(filePath) {
  const buf = new Uint8Array(readFileSync(filePath));
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // Locate End of Central Directory (0x06054b50)
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(`Invalid .npz ZIP archive: ${filePath}`);
  const numEntries = dv.getUint16(eocd + 10, true);
  let cdOff = dv.getUint32(eocd + 16, true);
  const map = new Map();

  for (let e = 0; e < numEntries; e++) {
    if (dv.getUint32(cdOff, true) !== 0x02014b50) break;
    const method = dv.getUint16(cdOff + 10, true);
    const compSize = dv.getUint32(cdOff + 20, true);
    const nameLen = dv.getUint16(cdOff + 28, true);
    const extraLen = dv.getUint16(cdOff + 30, true);
    const commentLen = dv.getUint16(cdOff + 32, true);
    const localOff = dv.getUint32(cdOff + 42, true);
    const name = new TextDecoder().decode(buf.subarray(cdOff + 46, cdOff + 46 + nameLen));
    cdOff += 46 + nameLen + extraLen + commentLen;

    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);
    const npyBuf = method === 0 ? compData : (method === 8 ? new Uint8Array(inflateRawSync(compData)) : null);
    if (!npyBuf) throw new Error(`Unsupported ZIP method ${method} in ${filePath}`);
    const key = name.replace(/\.npy$/i, '');
    map.set(key, parseNpy(npyBuf));
  }
  return map;
}

// =============================================================================
// 3. Source Directory Loader & Exact Box-Average Resampler
// =============================================================================
export function resampleMap(src, srcW, srcH, dstW, dstH, channels, { isNormal = false, isBinaryMask = false } = {}) {
  if (srcW === dstW && srcH === dstH) return new Float32Array(src);
  const out = new Float32Array(dstW * dstH * channels);

  // Integer power-of-2 area box filter when cleanly divisible
  if (srcW % dstW === 0 && srcH % dstH === 0 && srcW >= dstW && srcH >= dstH) {
    const sx = srcW / dstW;
    const sy = srcH / dstH;
    const inv = 1.0 / (sx * sy);
    for (let y = 0; y < dstH; y++) {
      for (let x = 0; x < dstW; x++) {
        const dstBase = (y * dstW + x) * channels;
        if (isNormal && channels >= 2) {
          let ax = 0; let ay = 0; let az = 0;
          for (let dy = 0; dy < sy; dy++) {
            for (let dx = 0; dx < sx; dx++) {
              const p = ((y * sy + dy) * srcW + (x * sx + dx)) * channels;
              const nx = src[p] * 2.0 - 1.0;
              const ny = src[p + 1] * 2.0 - 1.0;
              const nz = channels >= 3 ? (src[p + 2] * 2.0 - 1.0) : Math.sqrt(Math.max(0.0, 1.0 - nx * nx - ny * ny));
              ax += nx; ay += ny; az += nz;
            }
          }
          const len = Math.hypot(ax, ay, az) || 1.0;
          out[dstBase] = (ax / len) * 0.5 + 0.5;
          out[dstBase + 1] = (ay / len) * 0.5 + 0.5;
          if (channels >= 3) out[dstBase + 2] = (az / len) * 0.5 + 0.5;
        } else {
          for (let c = 0; c < channels; c++) {
            let acc = 0;
            for (let dy = 0; dy < sy; dy++) {
              for (let dx = 0; dx < sx; dx++) {
                acc += src[((y * sy + dy) * srcW + (x * sx + dx)) * channels + c];
              }
            }
            const v = acc * inv;
            out[dstBase + c] = isBinaryMask ? (v >= 0.5 ? 1.0 : 0.0) : v;
          }
        }
      }
    }
    return out;
  }

  // General bilinear fallback
  for (let y = 0; y < dstH; y++) {
    const fy = ((y + 0.5) * srcH) / dstH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const ty = Math.max(0, Math.min(1, fy - y0));
    for (let x = 0; x < dstW; x++) {
      const fx = ((x + 0.5) * srcW) / dstW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const tx = Math.max(0, Math.min(1, fx - x0));
      const dstBase = (y * dstW + x) * channels;
      for (let c = 0; c < channels; c++) {
        const c00 = src[(y0 * srcW + x0) * channels + c];
        const c10 = src[(y0 * srcW + x1) * channels + c];
        const c01 = src[(y1 * srcW + x0) * channels + c];
        const c11 = src[(y1 * srcW + x1) * channels + c];
        const v = (c00 * (1 - tx) + c10 * tx) * (1 - ty) + (c01 * (1 - tx) + c11 * tx) * ty;
        out[dstBase + c] = isBinaryMask ? (v >= 0.5 ? 1.0 : 0.0) : v;
      }
    }
  }
  return out;
}

function extractChannel(interleaved, count, channels, idx) {
  if (channels === 1 && idx === 0) return interleaved;
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = interleaved[i * channels + idx];
  return out;
}

/**
 * Load 16-bit PNG ground-truth maps, source masks (masks.npz / masks.png), and meta.json from `sourceDir`.
 */
export function loadSourceDir(sourceDir, targetSize = null) {
  const metaPath = path.join(sourceDir, 'meta.json');
  const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {};
  const files = meta.files || {};
  const resolveFile = (key, fallback) => {
    const candidate = files[key] ? path.join(sourceDir, files[key]) : path.join(sourceDir, fallback);
    return existsSync(candidate) ? candidate : (existsSync(path.join(sourceDir, fallback)) ? path.join(sourceDir, fallback) : null);
  };

  const albPath = resolveFile('albedo', 'albedo.png');
  const nrmPath = resolveFile('normal', 'normal.png');
  const rghPath = resolveFile('roughness', 'roughness.png');
  const aoPath = resolveFile('ao', 'ao.png');
  const hgtPath = resolveFile('height', 'height.png');
  const armPath = resolveFile('arm', 'arm.png');

  if (!nrmPath || !hgtPath) {
    throw new Error(`Source directory ${sourceDir} must contain normal.png and height.png`);
  }

  const nrmRaw = decodePng(readFileSync(nrmPath));
  const srcW = nrmRaw.width;
  const srcH = nrmRaw.height;
  const outW = targetSize ?? srcW;
  const outH = targetSize ?? srcH;
  const count = outW * outH;

  const normalRgb = resampleMap(nrmRaw.data, srcW, srcH, outW, outH, nrmRaw.channels, { isNormal: true });
  const normalXY = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    normalXY[i * 2] = normalRgb[i * nrmRaw.channels];
    normalXY[i * 2 + 1] = normalRgb[i * nrmRaw.channels + 1];
  }

  const hgtRaw = decodePng(readFileSync(hgtPath));
  const height = resampleMap(extractChannel(hgtRaw.data, hgtRaw.width * hgtRaw.height, hgtRaw.channels, 0), hgtRaw.width, hgtRaw.height, outW, outH, 1);

  let albedoRgb;
  if (albPath) {
    const albRaw = decodePng(readFileSync(albPath));
    const res = resampleMap(albRaw.data, albRaw.width, albRaw.height, outW, outH, albRaw.channels);
    albedoRgb = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      albedoRgb[i * 3] = res[i * albRaw.channels];
      albedoRgb[i * 3 + 1] = albRaw.channels >= 3 ? res[i * albRaw.channels + 1] : res[i * albRaw.channels];
      albedoRgb[i * 3 + 2] = albRaw.channels >= 3 ? res[i * albRaw.channels + 2] : res[i * albRaw.channels];
    }
  } else {
    albedoRgb = new Float32Array(count * 3).fill(0.5);
  }

  const microLuma = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    microLuma[i] = 0.299 * albedoRgb[i * 3] + 0.587 * albedoRgb[i * 3 + 1] + 0.114 * albedoRgb[i * 3 + 2];
  }

  let roughness;
  let ao;
  if (rghPath && aoPath) {
    const rRaw = decodePng(readFileSync(rghPath));
    const aRaw = decodePng(readFileSync(aoPath));
    roughness = resampleMap(extractChannel(rRaw.data, rRaw.width * rRaw.height, rRaw.channels, 0), rRaw.width, rRaw.height, outW, outH, 1);
    ao = resampleMap(extractChannel(aRaw.data, aRaw.width * aRaw.height, aRaw.channels, 0), aRaw.width, aRaw.height, outW, outH, 1);
  } else if (armPath) {
    const armRaw = decodePng(readFileSync(armPath));
    const res = resampleMap(armRaw.data, armRaw.width, armRaw.height, outW, outH, armRaw.channels);
    ao = extractChannel(res, count, armRaw.channels, 0);
    roughness = extractChannel(res, count, armRaw.channels, 1);
  } else {
    throw new Error(`Source directory ${sourceDir} needs roughness.png + ao.png or arm.png`);
  }

  // Load ground-truth source masks (prefer masks.npz, fallback to masks.png)
  let masks = null;
  let maskSource = 'height-fallback';
  const npzPath = path.join(sourceDir, 'masks.npz');
  const masksPngPath = path.join(sourceDir, 'masks.png');
  if (existsSync(npzPath)) {
    const npz = readNpz(npzPath);
    const getMask = (...keys) => {
      for (const k of keys) {
        if (npz.has(k)) return npz.get(k);
      }
      return null;
    };
    const pM = getMask('plateau', 'plateau_mask');
    const sM = getMask('sulcus', 'sulcus_mask');
    const oM = getMask('pore', 'pore_mask');
    const cM = getMask('collar', 'collar_mask');
    if (pM && sM && oM) {
      const mH = pM.shape[0];
      const mW = pM.shape[1] ?? mH;
      const normBinary = (arr) => {
        const out = new Float32Array(arr.length);
        let maxV = 0;
        for (let i = 0; i < arr.length; i++) if (arr[i] > maxV) maxV = arr[i];
        const thr = maxV > 1.5 ? 127.5 : 0.5;
        for (let i = 0; i < arr.length; i++) out[i] = arr[i] >= thr ? 1.0 : 0.0;
        return out;
      };
      masks = {
        plateau: resampleMap(normBinary(pM.data), mW, mH, outW, outH, 1, { isBinaryMask: true }),
        sulcus: resampleMap(normBinary(sM.data), mW, mH, outW, outH, 1, { isBinaryMask: true }),
        pore: resampleMap(normBinary(oM.data), mW, mH, outW, outH, 1, { isBinaryMask: true }),
        collar: cM ? resampleMap(normBinary(cM.data), cM.shape[1] ?? cM.shape[0], cM.shape[0], outW, outH, 1, { isBinaryMask: true }) : null,
      };
      maskSource = 'masks.npz';
    }
  } else if (existsSync(masksPngPath)) {
    const mp = decodePng(readFileSync(masksPngPath));
    const res = resampleMap(mp.data, mp.width, mp.height, outW, outH, mp.channels, { isBinaryMask: true });
    masks = {
      plateau: extractChannel(res, count, mp.channels, 0),
      sulcus: extractChannel(res, count, mp.channels, 1),
      pore: extractChannel(res, count, mp.channels, 2),
      collar: mp.channels >= 4 ? extractChannel(res, count, mp.channels, 3) : null,
    };
    maskSource = 'masks.png';
  }

  return {
    width: outW,
    height: outH,
    sourceWidth: srcW,
    sourceHeight: srcH,
    meta,
    albedoRgb,
    microLuma,
    normalXY, // encoded 0.5 + 0.5 * n_gl (normalRange = 1.0)
    roughness,
    ao,
    heightMap: height,
    masks,
    maskSource,
  };
}

// =============================================================================
// 4. Math, 2D Radix-2 FFT, CIEDE2000 & Physical Metrics (Gates 1-4)
// =============================================================================
const clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));

function pearsonCorr(a, b) {
  const n = a.length;
  let sa = 0; let sb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
  const ma = sa / n;
  const mb = sb / n;
  let num = 0; let da = 0; let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-18 ? num / den : 0;
}

export function psnrChannel(a, b) {
  const n = a.length;
  let mse = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    mse += d * d;
  }
  mse /= n;
  return mse <= 1e-12 ? 99.99 : (10.0 * Math.log10(1.0 / mse));
}

function psnrChannelMasked(a, b, mask) {
  let mse = 0;
  let mae = 0;
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (mask && mask[i] < 0.5) continue;
    const d = a[i] - b[i];
    mse += d * d;
    mae += Math.abs(d);
    n++;
  }
  if (n === 0) return { count: 0, psnrDb: null, mae: null };
  mse /= n;
  return {
    count: n,
    psnrDb: mse <= 1e-12 ? 99.99 : (10.0 * Math.log10(1.0 / mse)),
    mae: mae / n,
  };
}

function computeSeamWrapError(field, w, h) {
  let seamX = 0; let seamY = 0;
  let intX = 0; let intY = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    seamX += Math.abs(field[row + w - 1] - field[row]);
    for (let x = 0; x < w - 1; x++) intX += Math.abs(field[row + x + 1] - field[row + x]);
  }
  for (let x = 0; x < w; x++) {
    seamY += Math.abs(field[(h - 1) * w + x] - field[x]);
    for (let y = 0; y < h - 1; y++) intY += Math.abs(field[(y + 1) * w + x] - field[y * w + x]);
  }
  const meanSeamX = seamX / h;
  const meanSeamY = seamY / w;
  const meanIntX = intX / (h * (w - 1));
  const meanIntY = intY / (w * (h - 1));
  const excessX = Math.max(0, meanSeamX - meanIntX);
  const excessY = Math.max(0, meanSeamY - meanIntY);
  return {
    meanSeamX: +meanSeamX.toFixed(5),
    meanSeamY: +meanSeamY.toFixed(5),
    meanInteriorX: +meanIntX.toFixed(5),
    meanInteriorY: +meanIntY.toFixed(5),
    seamExcessX: +excessX.toFixed(5),
    seamExcessY: +excessY.toFixed(5),
    seamExcessMax: +Math.max(excessX, excessY).toFixed(5),
    ratioX: +(meanSeamX / Math.max(meanIntX, 1e-6)).toFixed(3),
    ratioY: +(meanSeamY / Math.max(meanIntY, 1e-6)).toFixed(3),
  };
}

function percentile(arr, p) {
  const sorted = Float32Array.from(arr).sort();
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
}

// Radix-2 1D in-place FFT on Float64Array(re, im) of power-of-2 length n
const _fftCache = new Map();
function getFftPlan(n) {
  if (_fftCache.has(n)) return _fftCache.get(n);
  const bits = Math.round(Math.log2(n));
  if ((1 << bits) !== n) throw new Error(`FFT length must be power of 2, got ${n}`);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i; let r = 0;
    for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>>= 1; }
    rev[i] = r;
  }
  const cos = new Float64Array(n >> 1);
  const sin = new Float64Array(n >> 1);
  for (let i = 0; i < (n >> 1); i++) {
    const ang = (-2.0 * Math.PI * i) / n;
    cos[i] = Math.cos(ang);
    sin[i] = Math.sin(ang);
  }
  const plan = { n, rev, cos, sin };
  _fftCache.set(n, plan);
  return plan;
}

function fft1d(re, im, inverse = false) {
  const n = re.length;
  const { rev, cos, sin } = getFftPlan(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
      tmp = im[i]; im[i] = im[j]; im[j] = tmp;
    }
  }
  const sign = inverse ? -1.0 : 1.0;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0; j < half; j++) {
        const tw = j * step;
        const wr = cos[tw];
        const wi = sign * sin[tw];
        const u = i + j;
        const v = u + half;
        const tr = wr * re[v] - wi * im[v];
        const ti = wr * im[v] + wi * re[v];
        re[v] = re[u] - tr;
        im[v] = im[u] - ti;
        re[u] += tr;
        im[u] += ti;
      }
    }
  }
  if (inverse) {
    const inv = 1.0 / n;
    for (let i = 0; i < n; i++) { re[i] *= inv; im[i] *= inv; }
  }
}

function fft2dReal(field, w, h) {
  const re = new Float64Array(w * h);
  const im = new Float64Array(w * h);
  let mean = 0;
  for (let i = 0; i < w * h; i++) mean += field[i];
  mean /= (w * h);
  for (let i = 0; i < w * h; i++) re[i] = field[i] - mean;

  const rowRe = new Float64Array(w);
  const rowIm = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let x = 0; x < w; x++) { rowRe[x] = re[base + x]; rowIm[x] = 0; }
    fft1d(rowRe, rowIm, false);
    for (let x = 0; x < w; x++) { re[base + x] = rowRe[x]; im[base + x] = rowIm[x]; }
  }
  const colRe = new Float64Array(h);
  const colIm = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) { colRe[y] = re[y * w + x]; colIm[y] = im[y * w + x]; }
    fft1d(colRe, colIm, false);
    for (let y = 0; y < h; y++) { re[y * w + x] = colRe[y]; im[y * w + x] = colIm[y]; }
  }
  return { re, im, mean };
}

function ifft2dPower(re, im, w, h) {
  // Power spectrum |F|^2 -> inverse 2D FFT gives circular autocorrelation!
  const pRe = new Float64Array(w * h);
  const pIm = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    pRe[i] = re[i] * re[i] + im[i] * im[i];
  }
  const rowRe = new Float64Array(w);
  const rowIm = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let x = 0; x < w; x++) { rowRe[x] = pRe[base + x]; rowIm[x] = 0; }
    fft1d(rowRe, rowIm, true);
    for (let x = 0; x < w; x++) { pRe[base + x] = rowRe[x]; pIm[base + x] = rowIm[x]; }
  }
  const colRe = new Float64Array(h);
  const colIm = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) { colRe[y] = pRe[y * w + x]; colIm[y] = pIm[y * w + x]; }
    fft1d(colRe, colIm, true);
    for (let y = 0; y < h; y++) { pRe[y * w + x] = colRe[y]; }
  }
  return pRe;
}

/**
 * Compute radial PSD in physical cycles/mm, 2D directional anisotropy / weave peaks,
 * and 2D normalized autocorrelation (incl. H/V axes!).
 */
function analyzeSpectrumAndAutocorr(field, w, h, tileMm, { midMinCycMm = 0.5, midMaxCycMm = 2.0, lfMaxCycMm = 0.25, exclRadiusPx = 32 } = {}) {
  const { re, im } = fft2dReal(field, w, h);
  let eTotal = 0;
  let eMid = 0;
  let eLf = 0;
  let eHorizFreq = 0; // |fx| >= |fy| -> vertical grooves / ribs / wales
  let eVertFreq = 0;  // |fy| > |fx| -> horizontal creases / courses
  let mXX = 0; let mYY = 0; let mXY = 0; // orientation structure tensor of 2D power spectrum
  const binEdges = [0, 0.25, 0.5, 1.0, 2.0, 4.0, 8.0, 16.0, 32.0, Infinity];
  const bins = new Float64Array(binEdges.length - 1);
  const power = new Float64Array(w * h);

  for (let ky = 0; ky < h; ky++) {
    const fy = ky <= (h >> 1) ? ky : ky - h;
    for (let kx = 0; kx < w; kx++) {
      const fx = kx <= (w >> 1) ? kx : kx - w;
      if (fx === 0 && fy === 0) continue;
      const idx = ky * w + kx;
      const p = re[idx] * re[idx] + im[idx] * im[idx];
      power[idx] = p;
      const rFreq = Math.hypot(fx, fy);
      const fMm = rFreq / tileMm;
      eTotal += p;
      if (fMm >= midMinCycMm && fMm < midMaxCycMm) eMid += p;
      if (fMm < lfMaxCycMm) eLf += p;
      if (fMm >= 0.25) {
        if (Math.abs(fx) >= Math.abs(fy)) eHorizFreq += p;
        else eVertFreq += p;
        const ux = fx / rFreq;
        const uy = fy / rFreq;
        mXX += p * ux * ux;
        mYY += p * uy * uy;
        mXY += p * ux * uy;
      }
      for (let b = 0; b < bins.length; b++) {
        if (fMm >= binEdges[b] && fMm < binEdges[b + 1]) { bins[b] += p; break; }
      }
    }
  }

  // Eigenvalues & dominant orientation of 2D power spectrum (rotation-invariant anisotropy!)
  const tr = mXX + mYY;
  const df = mXX - mYY;
  const disc = Math.sqrt(Math.max(0, df * df + 4 * mXY * mXY));
  const lamMax = 0.5 * (tr + disc);
  const lamMin = Math.max(0, 0.5 * (tr - disc));
  const orientationAnisotropyRatio = +(lamMin > 1e-18 ? lamMax / lamMin : 1.0).toFixed(3);
  const waveAngRad = 0.5 * Math.atan2(2 * mXY, df);
  const dominantWaveAngleDeg = +((((waveAngRad * 180) / Math.PI) % 180 + 180) % 180).toFixed(1);
  const dominantFeatureAngleDeg = +((dominantWaveAngleDeg + 90) % 180).toFixed(1);
  const freqRatioHV = +(eVertFreq > 1e-18 ? eHorizFreq / eVertFreq : 1.0).toFixed(3);

  // Top-5 non-conjugate spectral peaks in physical cycles/mm (weave period & orientation detector)
  const peaks = [];
  const halfH = h >> 1;
  const halfW = w >> 1;
  for (let ky = 0; ky <= halfH; ky++) {
    const fy = ky;
    for (let kx = 0; kx < w; kx++) {
      if (ky === 0 && (kx === 0 || kx > halfW)) continue;
      if (ky === halfH && kx > halfW) continue;
      const fx = kx <= halfW ? kx : kx - w;
      const fMm = Math.hypot(fx, fy) / tileMm;
      if (fMm < 0.15) continue;
      const idx = ky * w + kx;
      const p = power[idx];
      if (p <= 0) continue;
      // 3x3 local maximum check in wrapped FFT grid
      let isMax = true;
      for (let dy = -1; dy <= 1 && isMax; dy++) {
        const ny = (ky + dy + h) % h;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = (kx + dx + w) % w;
          if (power[ny * w + nx] > p) { isMax = false; break; }
        }
      }
      if (!isMax) continue;
      if (peaks.length < 5 || p > peaks[peaks.length - 1].p) {
        peaks.push({ fx, fy, fMm, p });
        peaks.sort((a, b) => b.p - a.p);
        if (peaks.length > 5) peaks.length = 5;
      }
    }
  }
  const topPeaks = peaks.map((pk) => ({
    fx: pk.fx,
    fy: pk.fy,
    cyclesPerMm: +pk.fMm.toFixed(3),
    periodMm: +(1.0 / pk.fMm).toFixed(3),
    waveAngleDeg: +((((Math.atan2(pk.fy, pk.fx) * 180) / Math.PI) % 180 + 180) % 180).toFixed(1),
    powerShare: +(eTotal > 0 ? (2.0 * pk.p) / eTotal : 0).toFixed(5),
  }));

  const acRaw = ifft2dPower(re, im, w, h);
  const r0 = acRaw[0] > 1e-18 ? acRaw[0] : 1.0;
  let maxOffOrigin = 0;
  let maxOffOriginLag = [0, 0];
  let maxHvAxis = 0;
  let maxHvLag = [0, 0];

  for (let y = 0; y < h; y++) {
    const dy = y <= (h >> 1) ? y : y - h;
    const ady = Math.abs(dy);
    for (let x = 0; x < w; x++) {
      const dx = x <= (w >> 1) ? x : x - w;
      const adx = Math.abs(dx);
      if (Math.max(adx, ady) <= exclRadiusPx) continue; // Chebyshev > 32 includes pure H (dy=0) and pure V (dx=0)!
      const r = Math.abs(acRaw[y * w + x] / r0);
      if (r > maxOffOrigin) { maxOffOrigin = r; maxOffOriginLag = [dx, dy]; }
      if ((dy === 0 || dx === 0) && r > maxHvAxis) { maxHvAxis = r; maxHvLag = [dx, dy]; }
    }
  }

  const radialBins = {};
  for (let b = 0; b < bins.length; b++) {
    const hi = Number.isFinite(binEdges[b + 1]) ? binEdges[b + 1] : 'nyq';
    radialBins[`${binEdges[b]}..${hi}_cyc_mm`] = +(eTotal > 0 ? bins[b] / eTotal : 0).toFixed(4);
  }

  return {
    eMidRatio: +(eTotal > 0 ? eMid / eTotal : 0).toFixed(4),
    eLfRatio: +(eTotal > 0 ? eLf / eTotal : 0).toFixed(4),
    midBandCycMm: [midMinCycMm, midMaxCycMm],
    lfBandCycMm: [0, lfMaxCycMm],
    radialBins,
    orientationAnisotropyRatio,
    freqRatioHV,
    dominantWaveAngleDeg,
    dominantFeatureAngleDeg,
    topPeaks,
    autocorrMaxOffOrigin: +maxOffOrigin.toFixed(4),
    autocorrMaxLag: maxOffOriginLag,
    autocorrMaxHvAxis: +maxHvAxis.toFixed(4),
    autocorrMaxHvLag: maxHvLag,
  };
}

// sRGB <-> Linear <-> XYZ (D65) <-> CIE Lab & exact CIEDE2000
function srgbToLin(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linToSrgb(c) {
  const x = clamp01(c);
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1.0 / 2.4) - 0.055;
}
function linRgbToLab(r, g, b) {
  const X = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const Y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b) / 1.00000;
  const Z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883;
  const f = (t) => (t > 0.008856451679 ? Math.cbrt(t) : 7.787037037 * t + 16.0 / 116.0);
  const fx = f(X); const fy = f(Y); const fz = f(Z);
  return [116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)];
}

export function deltaE00(lab1, lab2) {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = 0.5 * (C1 + C2);
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1.0 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25.0, 7))));
  const a1p = (1.0 + G) * a1;
  const a2p = (1.0 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hdeg = (bp, ap) => {
    if (Math.abs(bp) < 1e-12 && Math.abs(ap) < 1e-12) return 0;
    const h = (Math.atan2(bp, ap) * 180.0) / Math.PI;
    return h < 0 ? h + 360.0 : h;
  };
  const h1p = hdeg(b1, a1p);
  const h2p = hdeg(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p > 1e-12) {
    const dh = h2p - h1p;
    if (Math.abs(dh) <= 180) dhp = dh;
    else if (dh > 180) dhp = dh - 360;
    else dhp = dh + 360;
  }
  const dHp = 2.0 * Math.sqrt(C1p * C2p) * Math.sin(((dhp * 0.5) * Math.PI) / 180.0);
  const Lbarp = 0.5 * (L1 + L2);
  const Cbarp = 0.5 * (C1p + C2p);
  let Hbarp = h1p + h2p;
  if (C1p * C2p > 1e-12) {
    if (Math.abs(h1p - h2p) <= 180) Hbarp *= 0.5;
    else if (h1p + h2p < 360) Hbarp = 0.5 * (h1p + h2p + 360);
    else Hbarp = 0.5 * (h1p + h2p - 360);
  }
  const rad = Math.PI / 180.0;
  const T = 1.0
    - 0.17 * Math.cos((Hbarp - 30) * rad)
    + 0.24 * Math.cos((2 * Hbarp) * rad)
    + 0.32 * Math.cos((3 * Hbarp + 6) * rad)
    - 0.20 * Math.cos((4 * Hbarp - 63) * rad);
  const dTheta = 30.0 * Math.exp(-Math.pow((Hbarp - 275.0) / 25.0, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const RC = 2.0 * Math.sqrt(Cbarp7 / (Cbarp7 + Math.pow(25.0, 7)));
  const L50sq = Math.pow(Lbarp - 50.0, 2);
  const SL = 1.0 + (0.015 * L50sq) / Math.sqrt(20.0 + L50sq);
  const SC = 1.0 + 0.045 * Cbarp;
  const SH = 1.0 + 0.015 * Cbarp * T;
  const RT = -Math.sin(2.0 * dTheta * rad) * RC;
  return Math.sqrt(
    Math.pow(dLp / SL, 2)
    + Math.pow(dCp / SC, 2)
    + Math.pow(dHp / SH, 2)
    + RT * (dCp / SC) * (dHp / SH),
  );
}

const FITZPATRICK_SWATCHES = [
  { id: 'Fitzpatrick_I', srgb: [0.953, 0.847, 0.776] },
  { id: 'Fitzpatrick_II', srgb: [0.914, 0.769, 0.671] },
  { id: 'Fitzpatrick_III', srgb: [0.831, 0.647, 0.522] },
  { id: 'Fitzpatrick_IV', srgb: [0.718, 0.514, 0.376] },
  { id: 'Fitzpatrick_V', srgb: [0.541, 0.353, 0.239] },
  { id: 'Fitzpatrick_VI', srgb: [0.329, 0.204, 0.145] },
];

const TEXTILE_DYE_SWATCHES = [
  { id: 'Dye_Navy', srgb: [0.118, 0.176, 0.314] },
  { id: 'Dye_Crimson', srgb: [0.569, 0.145, 0.176] },
  { id: 'Dye_Olive', srgb: [0.294, 0.349, 0.220] },
  { id: 'Dye_Oatmeal', srgb: [0.788, 0.745, 0.667] },
  { id: 'Dye_Charcoal', srgb: [0.204, 0.216, 0.235] },
];

function evaluateSwatchShift(detailRgbOrLuma, isRgb, swatches = FITZPATRICK_SWATCHES) {
  const count = isRgb ? (detailRgbOrLuma.length / 3) : detailRgbOrLuma.length;
  const perSwatch = {};
  let maxDeltaE00 = 0;
  let sumDeltaE00 = 0;

  for (const sw of swatches) {
    const baseLin = sw.srgb.map(srgbToLin);
    const baseLab = linRgbToLab(baseLin[0], baseLin[1], baseLin[2]);
    let mr = 0; let mg = 0; let mb = 0;
    for (let i = 0; i < count; i++) {
      const dr = (isRgb ? detailRgbOrLuma[i * 3] : detailRgbOrLuma[i]) - 0.5;
      const dg = (isRgb ? detailRgbOrLuma[i * 3 + 1] : detailRgbOrLuma[i]) - 0.5;
      const db = (isRgb ? detailRgbOrLuma[i * 3 + 2] : detailRgbOrLuma[i]) - 0.5;
      mr += srgbToLin(clamp01(sw.srgb[0] + dr));
      mg += srgbToLin(clamp01(sw.srgb[1] + dg));
      mb += srgbToLin(clamp01(sw.srgb[2] + db));
    }
    const modLab = linRgbToLab(mr / count, mg / count, mb / count);
    const dE = deltaE00(baseLab, modLab);
    perSwatch[sw.id] = +dE.toFixed(4);
    if (dE > maxDeltaE00) maxDeltaE00 = dE;
    sumDeltaE00 += dE;
  }
  return {
    meanDeltaE00: +(sumDeltaE00 / swatches.length).toFixed(4),
    maxDeltaE00: +maxDeltaE00.toFixed(4),
    perSwatch,
  };
}

function evaluateFitzpatrickShift(detailRgbOrLuma, isRgb) {
  return evaluateSwatchShift(detailRgbOrLuma, isRgb, FITZPATRICK_SWATCHES);
}

function boxBlurWrap(field, w, h, radius = 3) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const diam = 2 * radius + 1;
  const inv = 1.0 / diam;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let dx = -radius; dx <= radius; dx++) acc += field[row + ((dx + w) % w)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * inv;
      acc += field[row + ((x + radius + 1) % w)] - field[row + ((x - radius + w) % w)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let dy = -radius; dy <= radius; dy++) acc += tmp[((dy + h) % h) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc * inv;
      acc += tmp[((y + radius + 1) % h) * w + x] - tmp[((y - radius + h) % h) * w + x];
    }
  }
  return out;
}

const VALID_ZONES = new Set([
  'fine_young',
  'sebaceous_tzone',
  'anisotropic_crease',
  'vermilion_lip',
  'palm_knuckle',
  'textile',
]);

function inferZoneFromMeta(meta) {
  if (!meta || typeof meta !== 'object') return 'fine_young';
  const cat = String(meta.category || '').toLowerCase();
  const id = String(meta.id || '').toLowerCase();
  if (cat === 'textile' || cat === 'textiles') return 'textile';
  if (id.includes('sebaceous') || id.includes('tzone')) return 'sebaceous_tzone';
  if (id.includes('anisotropic') || id.includes('crease')) return 'anisotropic_crease';
  if (id.includes('vermilion') || id.includes('lip')) return 'vermilion_lip';
  if (id.includes('palm') || id.includes('knuckle')) return 'palm_knuckle';
  return 'fine_young';
}

/**
 * Evaluate zone-aware micro-detail gates (Gates 1-4 for skin zones, Gate 6 for textiles) on unpacked channels.
 */
export function evaluateMicroChannels({
  width,
  height,
  tileMm,
  zone = 'fine_young',
  normalRange = 1.0,
  normalXY,
  roughness,
  ao,
  heightMap,
  microLuma,
  albedoRgb = null,
  masks = null,
  maskSource = 'height-fallback',
  mipLumaMeans = null,
  mipRgbMeans = null,
}) {
  const count = width * height;
  const isTextile = zone === 'textile';

  // Unpack OpenGL normals: n_gl = ((enc * 2 - 1) * normalRange, nz)
  const nx = new Float32Array(count);
  const ny = new Float32Array(count);
  const nz = new Float32Array(count);
  const absNxy = new Float32Array(count);
  const tiltDeg = new Float32Array(count);
  const RAD2DEG = 180.0 / Math.PI;
  let clippedNormalCount = 0;
  let sumRough = 0;
  for (let i = 0; i < count; i++) {
    const encX = normalXY[i * 2];
    const encY = normalXY[i * 2 + 1];
    if (encX <= 0.002 || encX >= 0.998 || encY <= 0.002 || encY >= 0.998) clippedNormalCount++;
    const x = (encX * 2.0 - 1.0) * normalRange;
    const y = (encY * 2.0 - 1.0) * normalRange;
    const r2 = x * x + y * y;
    const z = Math.sqrt(Math.max(0.0, 1.0 - Math.min(1.0, r2)));
    const inv = r2 > 1.0 ? 1.0 / Math.sqrt(r2) : 1.0;
    nx[i] = x * inv;
    ny[i] = y * inv;
    nz[i] = z;
    absNxy[i] = Math.max(Math.abs(nx[i]), Math.abs(ny[i]));
    tiltDeg[i] = Math.acos(Math.max(-1.0, Math.min(1.0, z))) * RAD2DEG;
    sumRough += roughness[i];
  }
  const p999AbsNxy = +percentile(absNxy, 0.999).toFixed(4);
  const normalClippedFrac = +(clippedNormalCount / count).toFixed(5);
  const meanRoughness = +(sumRough / count).toFixed(4);

  // Gate 1: Source-masked anti-orange-peel & zone morphology
  let plateauMask = masks?.plateau ?? null;
  let sulcusMask = masks?.sulcus ?? null;
  let poreMask = masks?.pore ?? null;
  const collarMask = masks?.collar ?? null;
  if (!plateauMask) {
    const p40 = percentile(heightMap, 0.40);
    const p20 = percentile(heightMap, 0.20);
    const p04 = percentile(heightMap, 0.04);
    plateauMask = new Float32Array(count);
    sulcusMask = new Float32Array(count);
    poreMask = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      plateauMask[i] = heightMap[i] >= p40 ? 1.0 : 0.0;
      sulcusMask[i] = heightMap[i] <= p20 ? 1.0 : 0.0;
      poreMask[i] = heightMap[i] <= p04 ? 1.0 : 0.0;
    }
  }

  let platSumSq = 0; let platN = 0; let platRghSum = 0;
  let sulcN = 0; let sulcRghSum = 0;
  let poreN = 0; let poreRghSum = 0;
  let collarN = 0; let collarRghSum = 0;
  for (let i = 0; i < count; i++) {
    if (plateauMask[i] >= 0.5) { platSumSq += tiltDeg[i] * tiltDeg[i]; platRghSum += roughness[i]; platN++; }
    if (sulcusMask[i] >= 0.5) { sulcRghSum += roughness[i]; sulcN++; }
    if (poreMask[i] >= 0.5) { poreRghSum += roughness[i]; poreN++; }
    if (collarMask && collarMask[i] >= 0.5) { collarRghSum += roughness[i]; collarN++; }
  }
  const plateauTiltRmsDeg = +(platN > 0 ? Math.sqrt(platSumSq / platN) : 0).toFixed(3);
  const plateauMeanRoughness = platN > 0 ? +(platRghSum / platN).toFixed(4) : null;
  const sulcusMeanRoughness = sulcN > 0 ? +(sulcRghSum / sulcN).toFixed(4) : null;
  const throatMeanRoughness = poreN > 0 ? +(poreRghSum / poreN).toFixed(4) : null;
  const collarMeanRoughness = collarN > 0 ? +(collarRghSum / collarN).toFixed(4) : null;
  const sulcusAreaFrac = +(sulcN / count).toFixed(4);
  const poreAreaFrac = +(poreN / count).toFixed(4);
  const collarAreaFrac = collarMask ? +(collarN / count).toFixed(4) : null;
  const heightSpec = analyzeSpectrumAndAutocorr(heightMap, width, height, tileMm);
  const lumaSpec = analyzeSpectrumAndAutocorr(microLuma, width, height, tileMm);

  const sebumCollar = collarMask ? {
    collarAreaFrac,
    collarMeanRoughness,
    throatMeanRoughness,
    plateauMeanRoughness,
    throatMinusCollarRoughness: (throatMeanRoughness !== null && collarMeanRoughness !== null)
      ? +(throatMeanRoughness - collarMeanRoughness).toFixed(4)
      : null,
    plateauMinusCollarRoughness: (plateauMeanRoughness !== null && collarMeanRoughness !== null)
      ? +(plateauMeanRoughness - collarMeanRoughness).toFixed(4)
      : null,
  } : null;

  let gate1Pass;
  if (zone === 'fine_young') {
    gate1Pass = {
      plateauTiltRms: plateauTiltRmsDeg <= 3.2,
      sulcusArea: sulcusAreaFrac >= 0.12 && sulcusAreaFrac <= 0.28,
      poreArea: poreAreaFrac >= 0.015 && poreAreaFrac <= 0.060,
      psdMid: heightSpec.eMidRatio <= 0.28,
    };
  } else if (zone === 'sebaceous_tzone') {
    gate1Pass = {
      plateauTiltRms: plateauTiltRmsDeg <= 4.0,
      poreArea: poreAreaFrac >= 0.015 && poreAreaFrac <= 0.22,
      collarPresent: collarMask ? collarAreaFrac >= 0.01 : true,
      collarContrast: sebumCollar?.throatMinusCollarRoughness !== null && sebumCollar?.throatMinusCollarRoughness !== undefined
        ? sebumCollar.throatMinusCollarRoughness >= 0.15
        : true,
    };
  } else if (zone === 'anisotropic_crease') {
    gate1Pass = {
      plateauTiltRms: plateauTiltRmsDeg <= 3.8,
      anisotropyRatio: heightSpec.orientationAnisotropyRatio >= 2.0,
      poreArea: poreAreaFrac <= 0.06,
    };
  } else if (zone === 'vermilion_lip') {
    gate1Pass = {
      zeroPores: poreAreaFrac <= 0.005,
      verticalDominance: heightSpec.freqRatioHV >= 1.5,
      anisotropyRatio: heightSpec.orientationAnisotropyRatio >= 1.5,
    };
  } else if (zone === 'palm_knuckle') {
    gate1Pass = {
      plateauTiltRms: plateauTiltRmsDeg <= 5.0,
      sulcusOrCreaseArea: sulcusAreaFrac >= 0.12 && sulcusAreaFrac <= 0.45,
      poreArea: poreAreaFrac <= 0.08,
      dryRoughness: meanRoughness >= 0.45 && meanRoughness <= 0.72,
    };
  } else {
    // textile (Gate 6 handles weave-specific checks)
    gate1Pass = { textileEvaluatedInGate6: true };
  }

  const gate1 = {
    zone,
    maskSource,
    plateauTiltRmsDeg,
    sulcusAreaFrac,
    poreAreaFrac,
    collarAreaFrac,
    meanRoughness,
    plateauMeanRoughness,
    sulcusMeanRoughness,
    eMidOverTotal: heightSpec.eMidRatio,
    midBandCycMm: heightSpec.midBandCycMm,
    radialPsdBins: heightSpec.radialBins,
    orientationAnisotropyRatio: heightSpec.orientationAnisotropyRatio,
    freqRatioHV: heightSpec.freqRatioHV,
    dominantFeatureAngleDeg: heightSpec.dominantFeatureAngleDeg,
    sebumCollar,
    pass: gate1Pass,
  };
  gate1.passed = Object.values(gate1.pass).every(Boolean);

  // Gate 2: Physical channel coupling (OpenGL: n_gl = (-dH/du, +dH/dv), -div_gl(N) = dny/dv - dnx/du)
  const nVec = new Float32Array(count * 2);
  const gVec = new Float32Array(count * 2);
  const gxArr = new Float32Array(count);
  const gyArr = new Float32Array(count);
  const negDivN = new Float32Array(count);

  for (let y = 0; y < height; y++) {
    const ym = (y - 1 + height) % height;
    const yp = (y + 1) % height;
    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;
      const idx = y * width + x;
      const gx = -(heightMap[y * width + xp] - heightMap[y * width + xm]) * 0.5;
      const gy = +(heightMap[yp * width + x] - heightMap[ym * width + x]) * 0.5;
      gxArr[idx] = gx;
      gyArr[idx] = gy;
      nVec[idx * 2] = nx[idx];
      nVec[idx * 2 + 1] = ny[idx];
      gVec[idx * 2] = gx;
      gVec[idx * 2 + 1] = gy;

      const dnxDu = (nx[y * width + xp] - nx[y * width + xm]) * 0.5;
      const dnyDv = (ny[yp * width + x] - ny[ym * width + x]) * 0.5;
      negDivN[idx] = dnyDv - dnxDu;
    }
  }

  const corrNxyNegGradH = +pearsonCorr(nVec, gVec).toFixed(4);
  const corrNxGx = +pearsonCorr(nx, gxArr).toFixed(4);
  const corrNyGy = +pearsonCorr(ny, gyArr).toFixed(4);
  const corrPixelHAo = +pearsonCorr(heightMap, ao).toFixed(4);

  // 32x32 patch corr(H, PoreAO)
  const pSize = Math.min(32, width, height);
  const pxCount = Math.floor(width / pSize);
  const pyCount = Math.floor(height / pSize);
  const patchH = new Float32Array(pxCount * pyCount);
  const patchAO = new Float32Array(pxCount * pyCount);
  const pInv = 1.0 / (pSize * pSize);
  for (let py = 0; py < pyCount; py++) {
    for (let px = 0; px < pxCount; px++) {
      let sh = 0; let sa = 0;
      for (let dy = 0; dy < pSize; dy++) {
        const row = (py * pSize + dy) * width + px * pSize;
        for (let dx = 0; dx < pSize; dx++) { sh += heightMap[row + dx]; sa += ao[row + dx]; }
      }
      const pi = py * pxCount + px;
      patchH[pi] = sh * pInv;
      patchAO[pi] = sa * pInv;
    }
  }
  const corrPatchHAo = +pearsonCorr(patchH, patchAO).toFixed(4);

  // High-pass corr(-div_gl(N), local_mean(H) - H)
  const localH = boxBlurWrap(heightMap, width, height, 3);
  const hpH = new Float32Array(count);
  for (let i = 0; i < count; i++) hpH[i] = localH[i] - heightMap[i];
  const corrNegDivNHpH = +pearsonCorr(negDivN, hpH).toFixed(4);

  // Dry corr(PoreAO, Roughness)
  const corrAoRough = +pearsonCorr(ao, roughness).toFixed(4);

  let gate2Pass;
  if (isTextile) {
    gate2Pass = {
      normalHeight: corrNxyNegGradH >= 0.85,
      heightAo: Math.max(corrPixelHAo, corrPatchHAo) >= 0.70,
    };
  } else if (zone === 'sebaceous_tzone') {
    gate2Pass = {
      normalHeight: corrNxyNegGradH >= 0.85,
      patchHAo: corrPatchHAo >= 0.72,
      highPassDivH: corrNegDivNHpH >= 0.65,
      sebumCollarContrast: sebumCollar?.throatMinusCollarRoughness !== null && sebumCollar?.throatMinusCollarRoughness !== undefined
        ? sebumCollar.throatMinusCollarRoughness >= 0.15
        : corrAoRough <= -0.25,
    };
  } else {
    const aoRghThreshold = zone === 'fine_young' ? -0.45 : -0.35;
    gate2Pass = {
      normalHeight: corrNxyNegGradH >= 0.85,
      patchHAo: corrPatchHAo >= 0.72,
      highPassDivH: corrNegDivNHpH >= 0.65,
      aoRoughness: corrAoRough <= aoRghThreshold,
    };
  }

  const gate2 = {
    corrNxyNegGradH,
    corrNxGx,
    corrNyGy,
    corrPixelHAo,
    corrPatch32HAo: corrPatchHAo,
    corrNegDivNHpH,
    corrAoRoughness: corrAoRough,
    p999AbsNxy,
    normalClippedFrac,
    sebumCollar,
    pass: gate2Pass,
  };
  gate2.passed = Object.values(gate2.pass).every(Boolean);

  // Gate 3: Neutrality, Low-Frequency Blotch Cap & Mip Invariance
  let sumLuma = 0;
  for (let i = 0; i < count; i++) sumLuma += microLuma[i];
  const meanLuma = sumLuma / count;
  const p01 = percentile(microLuma, 0.01);
  const p99 = percentile(microLuma, 0.99);
  const contrastP99P01 = +(p99 - p01).toFixed(4);

  let meanCo = 0;
  let meanCg = 0;
  let meanRgb = null;
  if (albedoRgb) {
    let sr = 0; let sg = 0; let sb = 0;
    for (let i = 0; i < count; i++) {
      const r = albedoRgb[i * 3];
      const g = albedoRgb[i * 3 + 1];
      const b = albedoRgb[i * 3 + 2];
      sr += r; sg += g; sb += b;
      // Aligned with Python s6k-gen-skin.py / s6k-gen-textiles.py / s6k-train-nca.py unscaled YCoCg (T08):
      // Co = R - B in [-1, 1], Cg = G - 0.5 * (R + B) in [-1, 1].
      meanCo += (r - b);
      meanCg += g - 0.5 * (r + b);
    }
    meanRgb = [+(sr / count).toFixed(5), +(sg / count).toFixed(5), +(sb / count).toFixed(5)];
    meanCo /= count;
    meanCg /= count;
  }

  const fitz = evaluateSwatchShift(albedoRgb || microLuma, Boolean(albedoRgb), isTextile ? TEXTILE_DYE_SWATCHES : FITZPATRICK_SWATCHES);

  let maxMipDrift = Math.abs(meanLuma - 0.5);
  if (mipLumaMeans) {
    for (const m of mipLumaMeans) maxMipDrift = Math.max(maxMipDrift, Math.abs(m - 0.5));
  }
  if (mipRgbMeans) {
    for (const rgb of mipRgbMeans) {
      for (const ch of rgb) maxMipDrift = Math.max(maxMipDrift, Math.abs(ch - 0.5));
    }
  }

  const maxMipLimit = isTextile ? 0.006 : 0.004;
  const meanNeutralLimit = isTextile ? 0.008 : 0.004;
  // Unscaled Co/Cg limits (2x the legacy half-scale 0.005/0.003 -> same physical RGB neutrality bound, matching Python T08).
  const chromaLimit = isTextile ? 0.010 : 0.006;
  const contrastLo = isTextile ? 0.08 : 0.06;
  const contrastHi = isTextile ? 0.28 : 0.20;
  const gate3Pass = isTextile
    ? {
      meanNeutrality: Math.abs(meanLuma - 0.5) <= meanNeutralLimit,
      mipNeutrality: maxMipDrift <= maxMipLimit,
      chromaCoCg: Math.abs(meanCo) <= chromaLimit && Math.abs(meanCg) <= chromaLimit,
      contrastRange: contrastP99P01 >= contrastLo && contrastP99P01 <= contrastHi,
    }
    : {
      mipNeutrality: maxMipDrift <= maxMipLimit,
      chromaCoCg: Math.abs(meanCo) <= chromaLimit && Math.abs(meanCg) <= chromaLimit,
      contrastRange: zone === 'fine_young'
        ? (contrastP99P01 >= 0.08 && contrastP99P01 <= 0.16)
        : (contrastP99P01 >= 0.06 && contrastP99P01 <= 0.20),
      lfBlotchCap: lumaSpec.eLfRatio <= 0.15,
      fitzpatrickDeltaE00: fitz.meanDeltaE00 < 0.4,
    };

  const gate3 = {
    meanMicroLuma: +meanLuma.toFixed(5),
    meanRgb,
    maxMipDriftFromHalf: +maxMipDrift.toFixed(5),
    mipLumaMeans: mipLumaMeans ? mipLumaMeans.map((v) => +v.toFixed(5)) : null,
    mipRgbMeans: mipRgbMeans ? mipRgbMeans.map((rgb) => rgb.map((v) => +v.toFixed(5))) : null,
    chromaScale: 'unscaled_R_minus_B',
    meanCo: +meanCo.toFixed(5),
    meanCg: +meanCg.toFixed(5),
    p01: +p01.toFixed(4),
    p99: +p99.toFixed(4),
    contrastP99P01,
    lumaLfBlotchRatio: lumaSpec.eLfRatio,
    fitzpatrickShift: fitz,
    pass: gate3Pass,
  };
  gate3.passed = Object.values(gate3.pass).every(Boolean);

  // Gate 4: Single-tile 2D normalized autocorrelation (incl. H/V axes)
  const heightSeamWrap = computeSeamWrapError(heightMap, width, height);
  const lumaSeamWrap = computeSeamWrapError(microLuma, width, height);
  const gate4 = {
    rawTileHeightAutocorrMax: heightSpec.autocorrMaxOffOrigin,
    rawTileHeightAutocorrLag: heightSpec.autocorrMaxLag,
    rawTileHeightHvMax: heightSpec.autocorrMaxHvAxis,
    rawTileLumaAutocorrMax: lumaSpec.autocorrMaxOffOrigin,
    rawTileLumaHvMax: lumaSpec.autocorrMaxHvAxis,
    heightSeamWrap,
    lumaSeamWrap,
    pass: isTextile
      ? { seamWrap: Math.max(heightSeamWrap.seamExcessMax, lumaSeamWrap.seamExcessMax) < 0.015 }
      : { rawHeightAutocorr: heightSpec.autocorrMaxOffOrigin < 0.07 },
  };
  gate4.passed = Object.values(gate4.pass).every(Boolean);

  // Gate 6 (Textile weave verification block)
  let gate6 = null;
  if (isTextile) {
    const seamExcessMax = +Math.max(heightSeamWrap.seamExcessMax, lumaSeamWrap.seamExcessMax).toFixed(5);
    const hasWeavePeaks = heightSpec.topPeaks.length > 0 && heightSpec.topPeaks[0].cyclesPerMm >= 0.15;
    gate6 = {
      seamExcessMax,
      heightSeamWrap,
      lumaSeamWrap,
      orientationAnisotropyRatio: heightSpec.orientationAnisotropyRatio,
      freqRatioHV: heightSpec.freqRatioHV,
      dominantFeatureAngleDeg: heightSpec.dominantFeatureAngleDeg,
      weavePeriodPeaks: heightSpec.topPeaks,
      corrNxyNegGradH,
      corrPixelHAo,
      corrPatch32HAo: corrPatchHAo,
      meanMicroLuma: gate3.meanMicroLuma,
      maxMipDriftFromHalf: gate3.maxMipDriftFromHalf,
      meanCo: gate3.meanCo,
      meanCg: gate3.meanCg,
      dyeSwatchShift: fitz,
      pass: {
        seamWrap: seamExcessMax < 0.015,
        weaveSpectralPeaks: hasWeavePeaks,
        normalHeight: corrNxyNegGradH >= 0.85,
        heightAo: Math.max(corrPixelHAo, corrPatchHAo) >= 0.70,
        neutralRecolorability: gate3.passed,
      },
    };
    gate6.passed = Object.values(gate6.pass).every(Boolean);
  }

  return { zone, gate1, gate2, gate3, gate4, ...(gate6 ? { gate6 } : {}) };
}

export function compareNormalsDeg(nxyA, rangeA, nxyB, rangeB) {
  const count = nxyA.length >> 1;
  const errs = new Float64Array(count);
  let sum = 0;
  let maxErr = 0;
  const RAD2DEG = 180.0 / Math.PI;
  for (let i = 0; i < count; i++) {
    let ax = (nxyA[i * 2] * 2.0 - 1.0) * rangeA;
    let ay = (nxyA[i * 2 + 1] * 2.0 - 1.0) * rangeA;
    const ar = Math.hypot(ax, ay);
    if (ar > 1.0) {
      ax /= ar;
      ay /= ar;
    }
    const az = Math.sqrt(Math.max(0.0, 1.0 - (ax * ax + ay * ay)));

    let bx = (nxyB[i * 2] * 2.0 - 1.0) * rangeB;
    let by = (nxyB[i * 2 + 1] * 2.0 - 1.0) * rangeB;
    const br = Math.hypot(bx, by);
    if (br > 1.0) {
      bx /= br;
      by /= br;
    }
    const bz = Math.sqrt(Math.max(0.0, 1.0 - (bx * bx + by * by)));

    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    const crossNorm = Math.sqrt(cx * cx + cy * cy + cz * cz);
    const dot = ax * bx + ay * by + az * bz;
    const deg = Math.atan2(crossNorm, dot) * RAD2DEG;
    errs[i] = deg;
    sum += deg;
    if (deg > maxErr) maxErr = deg;
  }
  errs.sort();
  const p95 = count > 0 ? errs[Math.min(count - 1, Math.floor(0.95 * count))] : 0;
  return {
    meanDeg: count > 0 ? (sum / count) : 0,
    p95Deg: p95,
    maxDeg: maxErr,
  };
}

// =============================================================================
// 5. Dawn WebGPU Hardware-Decoded Texture Readback (BC5, BC7, ASTC, RG8/16, RGBA8)
// =============================================================================
export async function createTexReadbackHelper(device) {
  const mod = device.createShaderModule({
    code: /* wgsl */ `
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> outBuf: array<vec4<f32>>;
@compute @workgroup_size(8, 8) fn cs_read_f32(@builtin(global_invocation_id) g: vec3<u32>) {
  let d = textureDimensions(srcTex);
  if (g.x >= d.x || g.y >= d.y) { return; }
  outBuf[g.y * d.x + g.x] = textureLoad(srcTex, vec2<i32>(g.xy), 0);
}`,
  });
  const pipe = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: mod, entryPoint: 'cs_read_f32' },
  });

  return async function readTextureMipF32(tex, mip = 0, layer = 0) {
    const w = Math.max(1, tex.width >> mip);
    const h = Math.max(1, tex.height >> mip);
    const byteSize = w * h * 16;
    const gpuBuf = device.createBuffer({
      size: byteSize,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const readBuf = device.createBuffer({
      size: byteSize,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    try {
      const view = tex.createView({
        dimension: '2d',
        baseArrayLayer: layer,
        arrayLayerCount: 1,
        baseMipLevel: mip,
        mipLevelCount: 1,
      });
      const bg = device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: view },
          { binding: 1, resource: { buffer: gpuBuf } },
        ],
      });
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), 1);
      pass.end();
      enc.copyBufferToBuffer(gpuBuf, 0, readBuf, 0, byteSize);
      device.queue.submit([enc.finish()]);
      await readBuf.mapAsync(GPUMapMode.READ, 0, byteSize);
      const out = new Float32Array(readBuf.getMappedRange(0, byteSize).slice(0));
      readBuf.unmap();
      return { width: w, height: h, rgbaF32: out };
    } finally {
      gpuBuf.destroy();
      readBuf.destroy();
    }
  };
}

function splitDetailHybridChannels(nrmF32, sclF32, count) {
  const normalXY = new Float32Array(count * 2);
  const roughness = new Float32Array(count);
  const ao = new Float32Array(count);
  const heightMap = new Float32Array(count);
  const microLuma = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    normalXY[i * 2] = nrmF32[i * 4];
    normalXY[i * 2 + 1] = nrmF32[i * 4 + 1];
    roughness[i] = sclF32[i * 4];
    ao[i] = sclF32[i * 4 + 1];
    heightMap[i] = sclF32[i * 4 + 2];
    microLuma[i] = sclF32[i * 4 + 3];
  }
  return { normalXY, roughness, ao, heightMap, microLuma };
}

function buildGoldenVector64(nrmF32, sclF32, width, height, meta) {
  const stepX = Math.max(1, Math.floor(width / 64));
  const stepY = Math.max(1, Math.floor(height / 64));
  const sampleN = 64 * 64;
  const nrmSample = new Float32Array(sampleN * 2);
  const sclSample = new Float32Array(sampleN * 4);
  for (let y = 0; y < 64; y++) {
    const sy = Math.min(height - 1, y * stepY);
    for (let x = 0; x < 64; x++) {
      const sx = Math.min(width - 1, x * stepX);
      const src = (sy * width + sx) * 4;
      const dst = y * 64 + x;
      nrmSample[dst * 2] = Math.round(nrmF32[src] * 65535) / 65535;
      nrmSample[dst * 2 + 1] = Math.round(nrmF32[src + 1] * 65535) / 65535;
      sclSample[dst * 4] = Math.round(sclF32[src] * 65535) / 65535;
      sclSample[dst * 4 + 1] = Math.round(sclF32[src + 1] * 65535) / 65535;
      sclSample[dst * 4 + 2] = Math.round(sclF32[src + 2] * 65535) / 65535;
      sclSample[dst * 4 + 3] = Math.round(sclF32[src + 3] * 65535) / 65535;
    }
  }
  const nrmU8 = new Uint8Array(sampleN * 2);
  const sclU8 = new Uint8Array(sampleN * 4);
  for (let i = 0; i < nrmSample.length; i++) nrmU8[i] = Math.round(clamp01(nrmSample[i]) * 255);
  for (let i = 0; i < sclSample.length; i++) sclU8[i] = Math.round(clamp01(sclSample[i]) * 255);
  const sha256Normal = createHash('sha256').update(nrmU8).digest('hex');
  const sha256Scalar = createHash('sha256').update(sclU8).digest('hex');
  const sha256Combined = createHash('sha256').update(nrmU8).update(sclU8).digest('hex');

  return {
    version: '1.0.0',
    grid: [64, 64],
    stride: [stepX, stepY],
    sourceResolution: [width, height],
    ...meta,
    sha256: {
      normalRg8: sha256Normal,
      scalarRgba8: sha256Scalar,
      combined: sha256Combined,
    },
    cornerSamples: [0, 21, 42, 63].map((p) => {
      const i = p * 64 + p;
      return {
        coord: [p * stepX, p * stepY],
        normalRg: [+nrmSample[i * 2].toFixed(5), +nrmSample[i * 2 + 1].toFixed(5)],
        scalarRgba: [
          +sclSample[i * 4].toFixed(5),
          +sclSample[i * 4 + 1].toFixed(5),
          +sclSample[i * 4 + 2].toFixed(5),
          +sclSample[i * 4 + 3].toFixed(5),
        ],
      };
    }),
    normalRgU8Base64: Buffer.from(nrmU8).toString('base64'),
    scalarRgbaU8Base64: Buffer.from(sclU8).toString('base64'),
  };
}

function createSmoothSwirlFlowRg8(size = 128) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      // Smooth 2pi-periodic tangent flow direction field
      const ang = 0.65 * Math.sin(2.0 * Math.PI * u) * Math.cos(2.0 * Math.PI * v)
        + 0.35 * Math.cos(2.0 * Math.PI * (u - v));
      const fx = Math.cos(ang);
      const fy = Math.sin(ang);
      const o = (y * size + x) * 4;
      data[o] = Math.round((fx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((fy * 0.5 + 0.5) * 255);
      data[o + 2] = 0;
      data[o + 3] = 255;
    }
  }
  return { data, width: size, height: size, channels: 4 };
}

// =============================================================================
// 6. Bake & Audit One Compression Mode (with Strict 4-Bucket VRAM Accounting)
// =============================================================================
async function bakeAndAuditProfile(device, presetBytes, {
  size,
  outputProfile,
  compression,
  normalRange,
  linearAlbedoMips = true,
  scalarScale = 1,
  detailAlpha = 'height',
  tileMm,
  zone = 'fine_young',
  source,
  readTextureMipF32,
  includeAntiRepeatCheck = false,
}) {
  const s6k = createGelatinSynth6k(device, { trackVram: true, label: `verify-${outputProfile}-${compression}` });
  let mat = null;
  let arMat = null;
  let flowMat = null;
  try {
    const t0 = performance.now();
    mat = await s6k.bakeMaterial(presetBytes, {
      size,
      outputProfile,
      compression,
      normalRange,
      linearAlbedoMips,
      scalarScale,
      detailAlpha,
      generateMips: true,
    });
    const bakeMs = +(performance.now() - t0).toFixed(2);

    const snapBeforeRelease = s6k.vramSnapshot();
    const customReportBefore = s6k.getMemoryReport?.() ?? s6k.baker.getMemoryReport?.() ?? null;
    const residentTexturesBytes = customReportBefore?.residentTextures
      ?? snapBeforeRelease.byCategoryBytes?.materials
      ?? mat.residentBytes;
    const retainedScratchBeforeReleaseBytes = customReportBefore?.retainedScratch
      ?? Math.max(0, snapBeforeRelease.liveBytes - residentTexturesBytes);
    const transientPeakBytes = customReportBefore?.transientPeak ?? snapBeforeRelease.peakBytes;

    s6k.releaseScratch();
    const snapAfterRelease = s6k.vramSnapshot();
    const customReportAfterRelease = s6k.getMemoryReport?.() ?? s6k.baker.getMemoryReport?.() ?? null;
    const retainedScratchAfterReleaseBytes = customReportAfterRelease?.retainedScratch
      ?? Math.max(0, snapAfterRelease.liveBytes - residentTexturesBytes);

    const nrmTex = mat.normalTex ?? mat.tex0;
    const sclTex = mat.scalarTex ?? mat.tex1;
    const m0Nrm = await readTextureMipF32(nrmTex, 0, 0);

    let result = {
      outputProfile,
      compression,
      size,
      normalRange: mat.normalRange ?? normalRange,
      formatNormal: mat.formatNormal ?? mat.format0 ?? nrmTex?.format,
      formatScalar: mat.formatScalar ?? mat.format1 ?? sclTex?.format ?? null,
      bakeMs,
    };

    if (outputProfile === 'detail-hybrid' && sclTex) {
      const m0Scl = await readTextureMipF32(sclTex, 0, 0);
      const mipCount = sclTex.mipLevelCount ?? 1;
      const mipLumaMeans = [];
      for (let m = 0; m < mipCount; m++) {
        const ms = m === 0 ? m0Scl : await readTextureMipF32(sclTex, m, 0);
        const cnt = ms.width * ms.height;
        let acc = 0;
        for (let i = 0; i < cnt; i++) acc += ms.rgbaF32[i * 4 + 3];
        mipLumaMeans.push(acc / cnt);
      }

      const channels = splitDetailHybridChannels(m0Nrm.rgbaF32, m0Scl.rgbaF32, size * size);
      const gates = evaluateMicroChannels({
        width: size,
        height: size,
        tileMm,
        zone,
        normalRange: result.normalRange,
        ...channels,
        masks: source?.masks ?? null,
        maskSource: source?.maskSource ?? 'height-fallback',
        mipLumaMeans,
      });

      // Optional Gate 4 anti-repeat & flow-warp 2x2 repeat checks (skin zones)
      if (includeAntiRepeatCheck && zone !== 'textile') {
        arMat = await s6k.bakeMaterial(presetBytes, {
          size,
          outputProfile: 'pbr-2tex',
          compression: 'uncompressed',
          normalRange: result.normalRange,
          linearAlbedoMips,
          generateMips: false,
          antiRepeat: { enabled: true, uvRepeat: 2.0, rotate: 'free', seed: 17 },
        });
        const arT1 = await readTextureMipF32(arMat.tex1, 0, 0);
        const arH = new Float32Array(size * size);
        for (let i = 0; i < size * size; i++) arH[i] = arT1.rgbaF32[i * 4 + 3];
        const arSpec = analyzeSpectrumAndAutocorr(arH, size, size, tileMm * 2.0);
        gates.gate4.antiRepeat2x2AutocorrMax = arSpec.autocorrMaxOffOrigin;
        gates.gate4.antiRepeat2x2HvMax = arSpec.autocorrMaxHvAxis;
        gates.gate4.pass.antiRepeat2x2 = arSpec.autocorrMaxOffOrigin < 0.07;

        try {
          flowMat = await s6k.bakeMaterial(presetBytes, {
            size,
            outputProfile: 'pbr-2tex',
            compression: 'uncompressed',
            normalRange: result.normalRange,
            linearAlbedoMips,
            generateMips: false,
            antiRepeat: {
              enabled: true,
              uvRepeat: 2.0,
              rotateMode: 'flow',
              flowTex: createSmoothSwirlFlowRg8(128),
              flowStrength: 1.0,
              seed: 17,
            },
          });
          const flT1 = await readTextureMipF32(flowMat.tex1, 0, 0);
          const flH = new Float32Array(size * size);
          for (let i = 0; i < size * size; i++) flH[i] = flT1.rgbaF32[i * 4 + 3];
          const flSpec = analyzeSpectrumAndAutocorr(flH, size, size, tileMm * 2.0);
          gates.gate4.flowWarp2x2AutocorrMax = flSpec.autocorrMaxOffOrigin;
          gates.gate4.flowWarp2x2HvMax = flSpec.autocorrMaxHvAxis;
          gates.gate4.pass.flowWarp2x2 = flSpec.autocorrMaxOffOrigin < 0.07;
          gates.gate4.flowWarpStatus = gates.gate4.pass.flowWarp2x2 ? 'passed' : 'failed';
        } catch (err) {
          // Never silently pass Gate 4 when the flow-warp check throws (T06).
          gates.gate4.pass.flowWarp2x2 = false;
          gates.gate4.flowWarpStatus = 'failed';
          gates.gate4.flowWarpError = err.message;
          gates.gate4.flowWarpNote = `flow-warp check failed: ${err.message}`;
        }
        gates.gate4.passed = Object.values(gates.gate4.pass).every(Boolean);
      }

      result = {
        ...result,
        gates,
        _channels: channels,
        _m0Nrm: m0Nrm.rgbaF32,
        _m0Scl: m0Scl.rgbaF32,
      };
    } else if (outputProfile === 'detail-compact-1tex') {
      const cnt = size * size;
      const normalXY = new Float32Array(cnt * 2);
      const roughness = new Float32Array(cnt);
      const alphaCh = new Float32Array(cnt);
      for (let i = 0; i < cnt; i++) {
        normalXY[i * 2] = m0Nrm.rgbaF32[i * 4];
        normalXY[i * 2 + 1] = m0Nrm.rgbaF32[i * 4 + 1];
        roughness[i] = m0Nrm.rgbaF32[i * 4 + 2];
        alphaCh[i] = m0Nrm.rgbaF32[i * 4 + 3];
      }
      result = { ...result, _compact: { normalXY, roughness, alphaCh } };
    }

    // Destroy materials & dispose baker -> verify exact 0 B post-dispose VRAM
    arMat?.destroy(); arMat = null;
    flowMat?.destroy(); flowMat = null;
    mat.destroy(); mat = null;
    s6k.dispose();
    const snapFinal = s6k.vramSnapshot();
    const reportFinal = s6k.getMemoryReport?.() ?? s6k.baker.getMemoryReport?.() ?? null;
    const postDisposeLiveBytes = reportFinal?.postDisposeLiveBytes ?? snapFinal.liveBytes;

    result.vram = {
      residentTexturesBytes,
      residentTexturesMiB: +(residentTexturesBytes / 1048576).toFixed(3),
      retainedScratchBytes: retainedScratchBeforeReleaseBytes,
      retainedScratchMiB: +(retainedScratchBeforeReleaseBytes / 1048576).toFixed(3),
      retainedScratchAfterReleaseBytes,
      transientPeakBytes,
      transientPeakMiB: +(transientPeakBytes / 1048576).toFixed(3),
      postDisposeLiveBytes,
      postDisposeActiveHandles: snapFinal.activeHandles,
      zeroLeakPassed: postDisposeLiveBytes === 0 && snapFinal.activeHandles === 0,
    };
    return result;
  } catch (err) {
    arMat?.destroy();
    flowMat?.destroy();
    mat?.destroy();
    s6k.dispose();
    throw err;
  }
}

async function auditPbr2TexMipNeutrality(device, presetBytes, { size, normalRange, linearAlbedoMips, readTextureMipF32 }) {
  const s6k = createGelatinSynth6k(device, { trackVram: true, label: 'verify-pbr2tex-neutral' });
  let mat = null;
  try {
    mat = await s6k.bakeMaterial(presetBytes, {
      size,
      outputProfile: 'pbr-2tex',
      compression: 'uncompressed',
      normalRange,
      linearAlbedoMips,
      generateMips: true,
    });
    const mipCount = mat.tex0.mipLevelCount ?? 1;
    const mipRgbMeans = [];
    let albedoM0 = null;
    for (let m = 0; m < mipCount; m++) {
      const mData = await readTextureMipF32(mat.tex0, m, 0);
      const cnt = mData.width * mData.height;
      let sr = 0; let sg = 0; let sb = 0;
      for (let i = 0; i < cnt; i++) {
        sr += mData.rgbaF32[i * 4];
        sg += mData.rgbaF32[i * 4 + 1];
        sb += mData.rgbaF32[i * 4 + 2];
      }
      mipRgbMeans.push([sr / cnt, sg / cnt, sb / cnt]);
      if (m === 0) {
        albedoM0 = new Float32Array(cnt * 3);
        for (let i = 0; i < cnt; i++) {
          albedoM0[i * 3] = mData.rgbaF32[i * 4];
          albedoM0[i * 3 + 1] = mData.rgbaF32[i * 4 + 1];
          albedoM0[i * 3 + 2] = mData.rgbaF32[i * 4 + 2];
        }
      }
    }
    const fitz = evaluateFitzpatrickShift(albedoM0, true);
    let meanCo = 0; let meanCg = 0;
    for (let i = 0; i < size * size; i++) {
      const r = albedoM0[i * 3]; const g = albedoM0[i * 3 + 1]; const b = albedoM0[i * 3 + 2];
      // Aligned with Python unscaled YCoCg (T08): Co = R - B, Cg = G - 0.5*(R + B)
      meanCo += (r - b);
      meanCg += g - 0.5 * (r + b);
    }
    meanCo /= (size * size);
    meanCg /= (size * size);
    let maxMipDrift = 0;
    for (const rgb of mipRgbMeans) {
      for (const ch of rgb) maxMipDrift = Math.max(maxMipDrift, Math.abs(ch - 0.5));
    }
    mat.destroy(); mat = null;
    s6k.dispose();
    const snap = s6k.vramSnapshot();
    return {
      mipRgbMeans: mipRgbMeans.map((rgb) => rgb.map((v) => +v.toFixed(5))),
      maxMipDriftFromHalf: +maxMipDrift.toFixed(5),
      chromaScale: 'unscaled_R_minus_B',
      meanCo: +meanCo.toFixed(5),
      meanCg: +meanCg.toFixed(5),
      fitzpatrickShift: fitz,
      postDisposeLiveBytes: snap.liveBytes,
    };
  } finally {
    mat?.destroy();
    s6k.dispose();
  }
}

// =============================================================================
// 7. CLI Entry Point
// =============================================================================
function parseArgs(argv) {
  const opts = {
    preset: null,
    sourceDir: null,
    tileMm: null,
    normalRange: null,
    zone: null,
    size: 1024,
    goldenOut: null,
    jsonOut: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--preset' && argv[i + 1]) opts.preset = path.resolve(argv[++i]);
    else if (a === '--source-dir' && argv[i + 1]) opts.sourceDir = path.resolve(argv[++i]);
    else if (a === '--tile-mm' && argv[i + 1]) opts.tileMm = Number(argv[++i]);
    else if (a === '--normal-range' && argv[i + 1]) opts.normalRange = Number(argv[++i]);
    else if (a === '--zone' && argv[i + 1]) opts.zone = String(argv[++i]).trim().toLowerCase();
    else if (a === '--size' && argv[i + 1]) opts.size = Number(argv[++i]);
    else if (a === '--golden-out' && argv[i + 1]) opts.goldenOut = path.resolve(argv[++i]);
    else if (a === '--json-out' && argv[i + 1]) opts.jsonOut = path.resolve(argv[++i]);
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown CLI option: ${a}`);
  }
  if (opts.zone !== null && !VALID_ZONES.has(opts.zone)) {
    throw new Error(`Invalid --zone "${opts.zone}". Expected one of: ${[...VALID_ZONES].join(', ')}`);
  }
  return opts;
}

function printHelp() {
  console.log(`Usage: node tools/verify-micro-presets.mjs [options]

Options:
  --preset <path.s6k>       Path to encoded .s6k micro-detail preset (omit to audit --source-dir only)
  --source-dir <dir>        Directory with 16-bit PNG source maps (albedo/normal/roughness/ao/height), masks.npz, meta.json
  --zone <zone>             Zone profile: fine_young | sebaceous_tzone | anisotropic_crease | vermilion_lip | palm_knuckle | textile
                            (defaults to auto-detect from meta.json or fine_young)
  --tile-mm <mm>            Physical tile width in mm (defaults to meta.json physicalTileMm or 20.0)
  --normal-range <float>    Normal XY range in (0.05, 1.0] (defaults to meta.json recommendedNormalRange or 0.25)
  --size <px>               Bake evaluation size (default: 1024)
  --golden-out <path.json>  Optional output path for deterministic 64x64 cross-language golden decode vector
  --json-out <path.json>    Optional output path for full Gate 1-6 JSON verification report
  -h, --help                Show this help
`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.preset && !opts.sourceDir)) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }

  const source = opts.sourceDir ? loadSourceDir(opts.sourceDir, opts.size) : null;
  const zone = opts.zone ?? inferZoneFromMeta(source?.meta);
  const tileMm = opts.tileMm ?? source?.meta?.physicalTileMm ?? 20.0;
  const normalRange = opts.normalRange ?? source?.meta?.recommendedNormalRange ?? 0.25;

  const report = {
    timestamp: new Date().toISOString(),
    zone,
    size: opts.size,
    tileMm,
    mmPerTexel: +(tileMm / opts.size).toFixed(4),
    normalRange,
    normalConvention: source?.meta?.normalConvention ?? 'opengl',
    presetPath: opts.preset,
    sourceDir: opts.sourceDir,
  };

  if (source) {
    report.sourceAudit = evaluateMicroChannels({
      width: source.width,
      height: source.height,
      tileMm,
      zone,
      normalRange: 1.0, // 16-bit source normal.png encodes full [-1, 1]
      normalXY: source.normalXY,
      roughness: source.roughness,
      ao: source.ao,
      heightMap: source.heightMap,
      microLuma: source.microLuma,
      albedoRgb: source.albedoRgb,
      masks: source.masks,
      maskSource: source.maskSource,
    });
  }

  if (opts.preset) {
    const presetBytes = new Uint8Array(readFileSync(opts.preset));
    const decoded = decodeS6k(presetBytes);
    report.presetInfo = {
      slug: decoded.slug,
      bytes: presetBytes.byteLength,
      kiB: +(presetBytes.byteLength / 1024).toFixed(2),
      profile: decoded.profile,
      ntcb: decoded.sections?.NTCB ? {
        W0: decoded.sections.NTCB.W0,
        H0: decoded.sections.NTCB.H0,
        bits0: decoded.sections.NTCB.bits0,
        W1: decoded.sections.NTCB.W1,
        H1: decoded.sections.NTCB.H1,
        bits1: decoded.sections.NTCB.bits1,
        hasFineNca: decoded.sections.NTCB.hasFineNca,
      } : null,
    };

    const { device, supportsBC, supportsASTC, isSoftwareFallback } = await createDawnDevice();
    try {
      const readTextureMipF32 = await createTexReadbackHelper(device);
      report.gpu = { supportsBC, supportsASTC, isSoftwareFallback };

      // 1. Uncompressed detail-hybrid (RG8 + RGBA8) + anti-repeat & flow-warp Gate 4 checks
      const uncomp = await bakeAndAuditProfile(device, presetBytes, {
        size: opts.size,
        outputProfile: 'detail-hybrid',
        compression: 'uncompressed',
        normalRange,
        linearAlbedoMips: true,
        tileMm,
        zone,
        source,
        readTextureMipF32,
        includeAntiRepeatCheck: zone !== 'textile',
      });

      // 2. Compressed detail-hybrid (BC5 + BC7 Mode-5 when supportsBC, else ASTC/fallback)
      let comp = null;
      if (supportsBC || supportsASTC) {
        comp = await bakeAndAuditProfile(device, presetBytes, {
          size: opts.size,
          outputProfile: 'detail-hybrid',
          compression: supportsBC ? 'bc' : 'astc',
          normalRange,
          linearAlbedoMips: true,
          tileMm,
          zone,
          source,
          readTextureMipF32,
          includeAntiRepeatCheck: false,
        });
      }

      // 3. Compact 1-tex profile (uncompressed + compressed)
      const compactUncomp = await bakeAndAuditProfile(device, presetBytes, {
        size: opts.size,
        outputProfile: 'detail-compact-1tex',
        compression: 'uncompressed',
        normalRange,
        linearAlbedoMips: true,
        detailAlpha: 'height',
        tileMm,
        zone,
        source,
        readTextureMipF32,
      });
      const compactComp = (supportsBC || supportsASTC)
        ? await bakeAndAuditProfile(device, presetBytes, {
          size: opts.size,
          outputProfile: 'detail-compact-1tex',
          compression: supportsBC ? 'bc' : 'astc',
          normalRange,
          linearAlbedoMips: true,
          detailAlpha: 'height',
          tileMm,
          zone,
          source,
          readTextureMipF32,
        })
        : null;

      // 4. Full RGB pbr-2tex mip neutrality & Fitzpatrick I-VI chromatic shift check
      const pbr2TexNeutral = await auditPbr2TexMipNeutrality(device, presetBytes, {
        size: opts.size,
        normalRange,
        linearAlbedoMips: true,
        readTextureMipF32,
      });

      // Codec fidelity comparisons (Gate 2 extension)
      const codecFidelity = {};
      if (source) {
        codecFidelity.uncompressedVsSource = {
          normalAngErr: compareNormalsDeg(uncomp._channels.normalXY, uncomp.normalRange, source.normalXY, 1.0),
          roughnessPsnrDb: psnrChannel(uncomp._channels.roughness, source.roughness),
          poreAoPsnrDb: psnrChannel(uncomp._channels.ao, source.ao),
          heightPsnrDb: psnrChannel(uncomp._channels.heightMap, source.heightMap),
          microLumaPsnrDb: psnrChannel(uncomp._channels.microLuma, source.microLuma),
        };
      }
      if (comp) {
        const collarMask = source?.masks?.collar ?? null;
        codecFidelity.compressedVsUncompressed = {
          bc5NormalAngErr: compareNormalsDeg(comp._channels.normalXY, comp.normalRange, uncomp._channels.normalXY, uncomp.normalRange),
          bc7ScalarPsnrDb: {
            roughness: psnrChannel(comp._channels.roughness, uncomp._channels.roughness),
            poreAo: psnrChannel(comp._channels.ao, uncomp._channels.ao),
            height: psnrChannel(comp._channels.heightMap, uncomp._channels.heightMap),
            microLuma: psnrChannel(comp._channels.microLuma, uncomp._channels.microLuma),
          },
          ...(collarMask ? {
            bc7CollarRoughness: psnrChannelMasked(comp._channels.roughness, uncomp._channels.roughness, collarMask),
          } : {}),
        };
        if (source) {
          codecFidelity.compressedVsSource = {
            bc5NormalAngErr: compareNormalsDeg(comp._channels.normalXY, comp.normalRange, source.normalXY, 1.0),
            bc7ScalarPsnrDb: {
              roughness: psnrChannel(comp._channels.roughness, source.roughness),
              poreAo: psnrChannel(comp._channels.ao, source.ao),
              height: psnrChannel(comp._channels.heightMap, source.heightMap),
              microLuma: psnrChannel(comp._channels.microLuma, source.microLuma),
            },
            ...(collarMask ? {
              bc7CollarRoughness: psnrChannelMasked(comp._channels.roughness, source.roughness, collarMask),
            } : {}),
          };
        }
      }
      if (compactComp) {
        codecFidelity.compact1TexCompressedVsUncompressed = {
          normalAngErr: compareNormalsDeg(
            compactComp._compact.normalXY, compactComp.normalRange,
            compactUncomp._compact.normalXY, compactUncomp.normalRange,
          ),
          roughnessPsnrDb: psnrChannel(compactComp._compact.roughness, compactUncomp._compact.roughness),
          alphaPsnrDb: psnrChannel(compactComp._compact.alphaCh, compactUncomp._compact.alphaCh),
        };
      }

      // Golden 64x64 cross-language decode vector
      if (opts.goldenOut) {
        const golden = buildGoldenVector64(uncomp._m0Nrm, uncomp._m0Scl, opts.size, opts.size, {
          slug: decoded.slug,
          presetSha256: createHash('sha256').update(presetBytes).digest('hex'),
          outputProfile: 'detail-hybrid',
          compression: 'uncompressed',
          normalRange: uncomp.normalRange,
          linearAlbedoMips: true,
        });
        mkdirSync(path.dirname(opts.goldenOut), { recursive: true });
        writeFileSync(opts.goldenOut, `${JSON.stringify(golden, null, 2)}\n`, 'utf8');
        report.goldenVector = { path: opts.goldenOut, sha256: golden.sha256 };
      }

      // Strip internal buffers before serializing JSON report
      const strip = ({ _channels, _m0Nrm, _m0Scl, _compact, ...pub }) => pub;
      report.detailHybridUncompressed = strip(uncomp);
      if (comp) report.detailHybridCompressed = strip(comp);
      report.detailCompact1TexUncompressed = strip(compactUncomp);
      if (compactComp) report.detailCompact1TexCompressed = strip(compactComp);
      report.pbr2TexMipNeutrality = pbr2TexNeutral;

      const gate5ZeroLeak = uncomp.vram.zeroLeakPassed
        && (!comp || comp.vram.zeroLeakPassed)
        && compactUncomp.vram.zeroLeakPassed
        && (!compactComp || compactComp.vram.zeroLeakPassed)
        && pbr2TexNeutral.postDisposeLiveBytes === 0;

      const primaryGates = comp ? comp.gates : uncomp.gates;
      // Evaluate gates strictly on raw unrounded float64 values; round only for display JSON.
      report.summary = buildMicroVerifierSummary({
        zone,
        primaryGates,
        uncompGates: uncomp.gates,
        pbr2TexNeutral,
        gate5ZeroLeak,
        codecFidelity,
        requireCompressed: Boolean(comp),
        requireCompact: Boolean(compactComp),
      });
      report.codecFidelity = roundCodecFidelityForDisplay(codecFidelity);
    } finally {
      device.destroy();
    }
  }

  let overallPassed = true;
  if (report.summary) {
    overallPassed = Boolean(report.summary.allGatesPassed);
  } else if (report.sourceAudit) {
    const srcOk = zone === 'textile'
      ? Boolean(report.sourceAudit.gate6?.passed)
      : Boolean(
        report.sourceAudit.gate1?.passed
        && report.sourceAudit.gate2?.passed
        && report.sourceAudit.gate3?.passed
        && report.sourceAudit.gate4?.passed,
      );
    report.sourceAuditPassed = srcOk;
    overallPassed = srcOk;
  }

  if (opts.jsonOut) {
    mkdirSync(path.dirname(opts.jsonOut), { recursive: true });
    writeFileSync(opts.jsonOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  console.log(JSON.stringify(report, null, 2));
  if (!overallPassed) {
    process.exitCode = 1;
  }
}

export const REQUIRED_BC7_SCALAR_PSNR_KEYS = Object.freeze(['roughness', 'poreAo', 'height', 'microLuma']);

function roundOpt(v, digits) {
  return typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(digits) : v;
}

function roundAngErr(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  return {
    meanDeg: roundOpt(obj.meanDeg, 3),
    p95Deg: roundOpt(obj.p95Deg, 3),
    maxDeg: roundOpt(obj.maxDeg, 3),
  };
}

function roundPsnrMap(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = roundOpt(v, 2);
  return out;
}

function roundMaskedPsnr(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  return {
    count: obj.count,
    psnrDb: roundOpt(obj.psnrDb, 2),
    mae: roundOpt(obj.mae, 5),
  };
}

function roundCodecFidelityForDisplay(cf) {
  if (!cf || typeof cf !== 'object') return cf;
  const out = { ...cf };
  if (cf.uncompressedVsSource) {
    out.uncompressedVsSource = {
      normalAngErr: roundAngErr(cf.uncompressedVsSource.normalAngErr),
      roughnessPsnrDb: roundOpt(cf.uncompressedVsSource.roughnessPsnrDb, 2),
      poreAoPsnrDb: roundOpt(cf.uncompressedVsSource.poreAoPsnrDb, 2),
      heightPsnrDb: roundOpt(cf.uncompressedVsSource.heightPsnrDb, 2),
      microLumaPsnrDb: roundOpt(cf.uncompressedVsSource.microLumaPsnrDb, 2),
    };
  }
  if (cf.compressedVsUncompressed) {
    out.compressedVsUncompressed = {
      bc5NormalAngErr: roundAngErr(cf.compressedVsUncompressed.bc5NormalAngErr),
      bc7ScalarPsnrDb: roundPsnrMap(cf.compressedVsUncompressed.bc7ScalarPsnrDb),
      ...(cf.compressedVsUncompressed.bc7CollarRoughness
        ? { bc7CollarRoughness: roundMaskedPsnr(cf.compressedVsUncompressed.bc7CollarRoughness) }
        : {}),
    };
  }
  if (cf.compressedVsSource) {
    out.compressedVsSource = {
      bc5NormalAngErr: roundAngErr(cf.compressedVsSource.bc5NormalAngErr),
      bc7ScalarPsnrDb: roundPsnrMap(cf.compressedVsSource.bc7ScalarPsnrDb),
      ...(cf.compressedVsSource.bc7CollarRoughness
        ? { bc7CollarRoughness: roundMaskedPsnr(cf.compressedVsSource.bc7CollarRoughness) }
        : {}),
    };
  }
  if (cf.compact1TexCompressedVsUncompressed) {
    out.compact1TexCompressedVsUncompressed = {
      normalAngErr: roundAngErr(cf.compact1TexCompressedVsUncompressed.normalAngErr),
      roughnessPsnrDb: roundOpt(cf.compact1TexCompressedVsUncompressed.roughnessPsnrDb, 2),
      alphaPsnrDb: roundOpt(cf.compact1TexCompressedVsUncompressed.alphaPsnrDb, 2),
    };
  }
  return out;
}

function isValidPsnrValue(v) {
  return typeof v === 'number' && !Number.isNaN(v) && (Number.isFinite(v) || v === Infinity);
}

function isValidNonNegFinite(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

export function evaluateCodecFidelityGates(codecFidelity, {
  requireCompressed = false,
  requireCompact = false,
} = {}) {
  if (!codecFidelity || typeof codecFidelity !== 'object') {
    if (!requireCompressed && !requireCompact) return null;
    const checks = {};
    if (requireCompressed) {
      checks.bc5MeanDeg = false;
      checks.bc7MinPsnrDb = false;
    }
    if (requireCompact) {
      checks.compactNormalMeanDeg = false;
      checks.compactRoughnessPsnrDb = false;
      checks.compactAlphaPsnrDb = false;
    }
    return { checks, passed: false };
  }
  if (codecFidelity.skipped === true && !requireCompressed && !requireCompact) return null;

  const checks = {};
  const hasCmp = requireCompressed || Object.prototype.hasOwnProperty.call(codecFidelity, 'compressedVsUncompressed');
  if (hasCmp) {
    const cmp = codecFidelity.compressedVsUncompressed;
    const meanDeg = cmp && typeof cmp === 'object' ? cmp.bc5NormalAngErr?.meanDeg : undefined;
    checks.bc5MeanDeg = isValidNonNegFinite(meanDeg) && meanDeg <= 0.5;

    const psnrObj = cmp && typeof cmp === 'object' ? cmp.bc7ScalarPsnrDb : null;
    if (psnrObj && typeof psnrObj === 'object' && !Array.isArray(psnrObj)) {
      checks.bc7MinPsnrDb = REQUIRED_BC7_SCALAR_PSNR_KEYS.every((k) => {
        if (!Object.prototype.hasOwnProperty.call(psnrObj, k)) return false;
        const v = psnrObj[k];
        return isValidPsnrValue(v) && v >= 34.0;
      });
    } else {
      checks.bc7MinPsnrDb = false;
    }
  }

  const hasCompact = requireCompact
    || Object.prototype.hasOwnProperty.call(codecFidelity, 'compact1TexCompressedVsUncompressed');
  if (hasCompact) {
    const compact = codecFidelity.compact1TexCompressedVsUncompressed;
    const meanDeg = compact && typeof compact === 'object' ? compact.normalAngErr?.meanDeg : undefined;
    checks.compactNormalMeanDeg = isValidNonNegFinite(meanDeg) && meanDeg <= 1.0;

    const rghPsnr = compact && typeof compact === 'object' ? compact.roughnessPsnrDb : undefined;
    checks.compactRoughnessPsnrDb = isValidPsnrValue(rghPsnr) && rghPsnr >= 32.0;

    const alphaPsnr = compact && typeof compact === 'object' ? compact.alphaPsnrDb : undefined;
    checks.compactAlphaPsnrDb = isValidPsnrValue(alphaPsnr) && alphaPsnr >= 32.0;
  }

  const keys = Object.keys(checks);
  if (keys.length === 0) return null;
  return {
    checks,
    passed: keys.every((k) => checks[k]),
  };
}

export function buildMicroVerifierSummary({
  zone,
  primaryGates,
  uncompGates,
  pbr2TexNeutral,
  gate5ZeroLeak,
  codecFidelity = null,
  requireCompressed = false,
  requireCompact = false,
}) {
  const cfGate = evaluateCodecFidelityGates(codecFidelity, { requireCompressed, requireCompact });
  let summary;
  if (zone === 'textile') {
    const pbrNeutralOk = pbr2TexNeutral.maxMipDriftFromHalf <= 0.006
      && Math.abs(pbr2TexNeutral.meanCo) <= 0.010
      && Math.abs(pbr2TexNeutral.meanCg) <= 0.010;
    summary = {
      zone,
      gate6Passed: Boolean(primaryGates.gate6?.passed && pbrNeutralOk),
      gate2Passed: Boolean(primaryGates.gate2?.passed),
      gate3Passed: Boolean(primaryGates.gate3?.passed && pbrNeutralOk),
      gate5ZeroLeakPassed: Boolean(gate5ZeroLeak),
      ...(cfGate ? { codecFidelityPassed: cfGate.passed, codecFidelityChecks: cfGate.checks } : {}),
    };
  } else {
    summary = {
      zone,
      gate1Passed: Boolean(primaryGates.gate1?.passed),
      gate2Passed: Boolean(primaryGates.gate2?.passed),
      gate3Passed: Boolean(
        primaryGates.gate3?.passed
        && pbr2TexNeutral.maxMipDriftFromHalf <= 0.004
        && Math.abs(pbr2TexNeutral.meanCo) <= 0.006
        && Math.abs(pbr2TexNeutral.meanCg) <= 0.006
        && pbr2TexNeutral.fitzpatrickShift.meanDeltaE00 < 0.4,
      ),
      gate4Passed: Boolean(uncompGates.gate4?.passed),
      gate5ZeroLeakPassed: Boolean(gate5ZeroLeak),
      ...(cfGate ? { codecFidelityPassed: cfGate.passed, codecFidelityChecks: cfGate.checks } : {}),
    };
  }
  summary.allGatesPassed = Object.entries(summary)
    .filter(([k]) => k !== 'zone' && k !== 'codecFidelityChecks')
    .every(([, v]) => Boolean(v));
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`[verify-micro-presets] ERROR: ${err?.stack || err}`);
    process.exit(1);
  });
}
