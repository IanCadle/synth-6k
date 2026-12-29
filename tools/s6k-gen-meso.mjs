#!/usr/bin/env node
// Synth-6K v7.1.1 Calibrated Dual-Scale "MESO" Tile Generator (tools/s6k-gen-meso.mjs)
// Deterministically synthesizes periodic toroidal Fourier 128x128 RGBA8 LZ4 "MESO" tiles
// (R=MesoLuma, G=MesoRoughVar, B=MesoNx, A=MesoNy) and embeds them losslessly into all 11
// MIT skin (5) and textile (6) `.s6k` presets via `replaceOrAppendS6kSection`, keeping CORE
// and NTCB payloads 100% bit-identical while synchronizing MANIFEST.json, *.golden64.json
// (`presetSha256` only), and viewer/presets-manifest.json.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { crc32c, decodeS6k, encodeMesoSection } from '../src/s6k-codec.js';
import { S6K_CODEC, S6K_FOURCC, S6K_MESO_CODEC } from '../src/s6k-schema.js';
import { parseS6kContainer, replaceOrAppendS6kSection } from './s6k-repack.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TWO_PI = Math.PI * 2;

export const MESO_PRESET_SPECS = Object.freeze([
  // 5 MIT Skin Zones (micro tile = 20 mm; meso tile = 80..120 mm, mesoNormalRange = 0.18..0.28)
  {
    pack: 'skin',
    id: 'skin_fine_young',
    width: 128,
    height: 128,
    mesoTileMm: 100,
    mesoNormalRange: 0.18,
    seed: 7101,
    anisoRatio: 1.15,
    angleDeg: 18,
    lumaAmp: 0.042,
    roughAmp: 0.052,
    normalPeakFrac: 0.86,
    minK: 1,
    maxK: 7,
    decayExp: 1.65,
    heightRoughCoupling: -0.25,
    heightLumaCoupling: 0.20,
  },
  {
    pack: 'skin',
    id: 'skin_sebaceous_tzone',
    width: 128,
    height: 128,
    mesoTileMm: 90,
    mesoNormalRange: 0.22,
    seed: 7102,
    anisoRatio: 1.10,
    angleDeg: 72,
    lumaAmp: 0.048,
    roughAmp: 0.082,
    normalPeakFrac: 0.86,
    minK: 1,
    maxK: 8,
    decayExp: 1.55,
    heightRoughCoupling: -0.35,
    heightLumaCoupling: 0.18,
  },
  {
    pack: 'skin',
    id: 'skin_anisotropic_crease',
    width: 128,
    height: 128,
    mesoTileMm: 110,
    mesoNormalRange: 0.24,
    seed: 7103,
    anisoRatio: 2.60,
    angleDeg: 8,
    lumaAmp: 0.046,
    roughAmp: 0.058,
    normalPeakFrac: 0.88,
    minK: 1,
    maxK: 8,
    decayExp: 1.55,
    heightRoughCoupling: -0.30,
    heightLumaCoupling: 0.22,
  },
  {
    pack: 'skin',
    id: 'skin_vermilion_lip',
    width: 128,
    height: 128,
    mesoTileMm: 80,
    mesoNormalRange: 0.26,
    seed: 7104,
    anisoRatio: 2.40,
    angleDeg: 90,
    lumaAmp: 0.050,
    roughAmp: 0.072,
    normalPeakFrac: 0.88,
    minK: 1,
    maxK: 8,
    decayExp: 1.50,
    heightRoughCoupling: -0.28,
    heightLumaCoupling: 0.24,
  },
  {
    pack: 'skin',
    id: 'skin_palm_knuckle',
    width: 128,
    height: 128,
    mesoTileMm: 120,
    mesoNormalRange: 0.28,
    seed: 7105,
    anisoRatio: 1.70,
    angleDeg: 14,
    lumaAmp: 0.052,
    roughAmp: 0.068,
    normalPeakFrac: 0.88,
    minK: 1,
    maxK: 8,
    decayExp: 1.50,
    heightRoughCoupling: -0.32,
    heightLumaCoupling: 0.22,
  },
  // 6 MIT Textile Weaves (micro tile = 20..40 mm; meso tile = 150..220 mm, mesoNormalRange = 0.22..0.35)
  {
    pack: 'textiles',
    id: 'cotton_jersey',
    width: 128,
    height: 128,
    mesoTileMm: 160,
    mesoNormalRange: 0.26,
    seed: 7201,
    anisoRatio: 1.35,
    angleDeg: 22,
    lumaAmp: 0.044,
    roughAmp: 0.054,
    normalPeakFrac: 0.86,
    minK: 1,
    maxK: 7,
    decayExp: 1.60,
    heightRoughCoupling: -0.22,
    heightLumaCoupling: 0.25,
  },
  {
    pack: 'textiles',
    id: 'chunky_rib_knit',
    width: 128,
    height: 128,
    mesoTileMm: 220,
    mesoNormalRange: 0.35,
    seed: 7202,
    anisoRatio: 1.85,
    angleDeg: 88,
    lumaAmp: 0.054,
    roughAmp: 0.064,
    normalPeakFrac: 0.88,
    minK: 1,
    maxK: 7,
    decayExp: 1.50,
    heightRoughCoupling: -0.26,
    heightLumaCoupling: 0.26,
  },
  {
    pack: 'textiles',
    id: 'pique_polo',
    width: 128,
    height: 128,
    mesoTileMm: 170,
    mesoNormalRange: 0.24,
    seed: 7203,
    anisoRatio: 1.25,
    angleDeg: 45,
    lumaAmp: 0.040,
    roughAmp: 0.048,
    normalPeakFrac: 0.86,
    minK: 1,
    maxK: 7,
    decayExp: 1.65,
    heightRoughCoupling: -0.20,
    heightLumaCoupling: 0.22,
  },
  {
    pack: 'textiles',
    id: 'oxford_weave',
    width: 128,
    height: 128,
    mesoTileMm: 150,
    mesoNormalRange: 0.22,
    seed: 7204,
    anisoRatio: 1.40,
    angleDeg: 5,
    lumaAmp: 0.038,
    roughAmp: 0.046,
    normalPeakFrac: 0.86,
    minK: 1,
    maxK: 7,
    decayExp: 1.65,
    heightRoughCoupling: -0.18,
    heightLumaCoupling: 0.20,
  },
  {
    pack: 'textiles',
    id: 'wool_twill',
    width: 128,
    height: 128,
    mesoTileMm: 190,
    mesoNormalRange: 0.28,
    seed: 7205,
    anisoRatio: 1.65,
    angleDeg: 135,
    lumaAmp: 0.046,
    roughAmp: 0.056,
    normalPeakFrac: 0.88,
    minK: 1,
    maxK: 8,
    decayExp: 1.55,
    heightRoughCoupling: -0.24,
    heightLumaCoupling: 0.24,
  },
  {
    pack: 'textiles',
    id: 'canvas_shoe',
    width: 128,
    height: 128,
    mesoTileMm: 200,
    mesoNormalRange: 0.32,
    seed: 7206,
    anisoRatio: 1.45,
    angleDeg: 32,
    lumaAmp: 0.056,
    roughAmp: 0.070,
    normalPeakFrac: 0.88,
    minK: 1,
    maxK: 8,
    decayExp: 1.50,
    heightRoughCoupling: -0.28,
    heightLumaCoupling: 0.26,
  },
]);

function makeMulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function crc32cHex(bytes) {
  return (crc32c(bytes, 0, bytes.byteLength) >>> 0).toString(16).padStart(8, '0');
}

function bytesEqual(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function writeAtomic(filePath, data) {
  const tmpPath = `${filePath}.s6k-gen-meso.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmpPath, data);
    renameSync(tmpPath, filePath);
  } catch (err) {
    try { if (existsSync(tmpPath)) unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

/**
 * Build an integer-harmonic periodic Fourier mode list on the 2D torus T^2 = [0,1)^2.
 * Every wavevector (kx, ky) is non-zero integer in the upper half-plane (to avoid duplicate
 * conjugate pairs), giving exact analytical periodicity across x=0/W and y=0/H and exact
 * zero continuous DC mean.
 */
function buildPeriodicModes({ seed, minK, maxK, decayExp, anisoRatio, angleDeg }) {
  const rng = makeMulberry32(seed);
  const rad = (angleDeg * Math.PI) / 180;
  const ca = Math.cos(rad);
  const sa = Math.sin(rad);
  const modes = [];

  for (let ky = -maxK; ky <= maxK; ky++) {
    for (let kx = 0; kx <= maxK; kx++) {
      if (kx === 0 && ky <= 0) continue; // upper half-plane uniqueness, excludes (0,0) DC
      const kNorm = Math.hypot(kx, ky);
      if (kNorm < minK || kNorm > maxK) continue;

      // Rotate wavevector into material feature frame:
      // Features elongated along angleDeg have LOWER frequency parallel to angleDeg and
      // HIGHER frequency perpendicular to angleDeg, so stretch parallel wavevector component.
      const kPar = kx * ca + ky * sa;
      const kPerp = -kx * sa + ky * ca;
      const kEff = Math.hypot(kPar * anisoRatio, kPerp / Math.sqrt(anisoRatio));

      // Rayleigh-like random amplitude envelope with smooth spectral decay
      const u1 = Math.max(1e-6, rng());
      const u2 = rng();
      const rayleigh = Math.sqrt(-2.0 * Math.log(u1)) * 0.5 + 0.5;
      const amp = (rayleigh / Math.pow(Math.max(0.5, kEff), decayExp));
      const phase = u2 * TWO_PI;
      modes.push({ kx, ky, amp, phase });
    }
  }
  return modes;
}

/**
 * Evaluate a periodic Fourier height field H(u,v) and its exact OpenGL tangent slopes:
 *   gx = -dH/du,  gy = +dH/dv  (image row v increasing downward -> OpenGL +Y up)
 */
function evaluatePeriodicHeightAndSlopes(modes, width, height) {
  const N = width * height;
  const H = new Float64Array(N);
  const gx = new Float64Array(N);
  const gy = new Float64Array(N);

  for (let m = 0; m < modes.length; m++) {
    const { kx, ky, amp, phase } = modes[m];
    const wx = TWO_PI * kx;
    const wy = TWO_PI * ky;
    for (let y = 0; y < height; y++) {
      const v = y / height;
      const rowOff = y * width;
      const baseTheta = wy * v + phase;
      for (let x = 0; x < width; x++) {
        const theta = wx * (x / width) + baseTheta;
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        const idx = rowOff + x;
        H[idx] += amp * c;
        // d/du (amp * cos(wx*u + wy*v + phi)) = -amp * wx * sin(...)
        // => -dH/du = +amp * wx * sin(...)
        // d/dv (amp * cos(...)) = -amp * wy * sin(...)
        // => +dH/dv = -amp * wy * sin(...)
        gx[idx] += amp * wx * s;
        gy[idx] -= amp * wy * s;
      }
    }
  }
  return { H, gx, gy };
}

function evaluatePeriodicScalar(modes, width, height) {
  const N = width * height;
  const out = new Float64Array(N);
  for (let m = 0; m < modes.length; m++) {
    const { kx, ky, amp, phase } = modes[m];
    const wx = TWO_PI * kx;
    const wy = TWO_PI * ky;
    for (let y = 0; y < height; y++) {
      const v = y / height;
      const rowOff = y * width;
      const baseTheta = wy * v + phase;
      for (let x = 0; x < width; x++) {
        out[rowOff + x] += amp * Math.cos(wx * (x / width) + baseTheta);
      }
    }
  }
  return out;
}

function normalizeZeroMeanUnitRms(arr) {
  const N = arr.length;
  let sum = 0;
  for (let i = 0; i < N; i++) sum += arr[i];
  const mean = sum / N;
  let varSum = 0;
  for (let i = 0; i < N; i++) {
    const d = arr[i] - mean;
    arr[i] = d;
    varSum += d * d;
  }
  const rms = Math.sqrt(varSum / N) || 1.0;
  for (let i = 0; i < N; i++) arr[i] /= rms;
  return arr;
}

/**
 * Quantize a zero-mean float delta field centered at 0.5 (127.5 / 255) into uint8 bytes
 * with EXACT integer sum == N * 127.5 (mean === 0.50000000 exact across ALL float mips),
 * spreading any ±1 rounding balance deterministically by largest quantization residual.
 */
function quantizeCenteredExactHalf(deltaField, width, height, { minByte = 1, maxByte = 254 } = {}) {
  const N = width * height;
  const targetSum = Math.round(N * 127.5);
  if (Math.abs(targetSum - N * 127.5) > 1e-9) {
    throw new Error(`Exact 0.5000 uint8 mean requires even pixel count N (got ${N})`);
  }

  let mean = 0;
  for (let i = 0; i < N; i++) mean += deltaField[i];
  mean /= N;

  const target = new Float64Array(N);
  const q = new Uint8Array(N);
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const t = Math.min(maxByte, Math.max(minByte, 127.5 + (deltaField[i] - mean) * 255.0));
    target[i] = t;
    const rounded = Math.round(t);
    q[i] = rounded;
    sum += rounded;
  }

  const diff = sum - targetSum;
  if (diff !== 0) {
    const need = Math.abs(diff);
    const step = diff > 0 ? -1 : 1;
    const candidates = [];
    for (let i = 0; i < N; i++) {
      if ((step < 0 && q[i] > minByte) || (step > 0 && q[i] < maxByte)) {
        // Residual = target - quantized.
        // When diff > 0 (must decrement), pick most negative residual first.
        // When diff < 0 (must increment), pick most positive residual first.
        candidates.push(i);
      }
    }
    candidates.sort((a, b) => {
      const ra = target[a] - q[a];
      const rb = target[b] - q[b];
      const cmp = step < 0 ? (ra - rb) : (rb - ra);
      if (Math.abs(cmp) > 1e-12) return cmp;
      const ha = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
      const hb = Math.imul(b ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
      return ha - hb;
    });
    for (let k = 0; k < need; k++) {
      q[candidates[k]] += step;
    }
  }
  return q;
}

/**
 * Synthesize a deterministic 128x128 RGBA8 calibrated MESO tile from a spec.
 * Channels (docs/FORMAT.md §6.5):
 *   R = MesoLuma     (centered at 0.5000 exact)
 *   G = MesoRoughVar (centered at 0.5000 exact)
 *   B = MesoNx       (0.5 + 0.5 * clamp(nx / mesoNormalRange, -1, 1), exact 0.5000 mean)
 *   A = MesoNy       (0.5 + 0.5 * clamp(ny / mesoNormalRange, -1, 1), exact 0.5000 mean)
 */
export function synthesizeMesoTile(spec) {
  const {
    width = 128,
    height = 128,
    mesoTileMm,
    mesoNormalRange,
    seed,
    anisoRatio = 1.25,
    angleDeg = 0,
    lumaAmp = 0.045,
    roughAmp = 0.055,
    normalPeakFrac = 0.86,
    minK = 1,
    maxK = 8,
    decayExp = 1.55,
    heightRoughCoupling = -0.25,
    heightLumaCoupling = 0.22,
  } = spec;

  const N = width * height;

  // 1. Periodic toroidal height field & exact analytical OpenGL slopes (-dH/du, +dH/dv)
  const hModes = buildPeriodicModes({
    seed: seed >>> 0,
    minK,
    maxK,
    decayExp,
    anisoRatio,
    angleDeg,
  });
  const { H, gx, gy } = evaluatePeriodicHeightAndSlopes(hModes, width, height);
  const Hnorm = normalizeZeroMeanUnitRms(new Float64Array(H));

  // Scale slopes so peak |n_xy| == normalPeakFrac * mesoNormalRange (zero clipping, full precision)
  let maxSlopeMag = 0;
  for (let i = 0; i < N; i++) {
    const m = Math.hypot(gx[i], gy[i]);
    if (m > maxSlopeMag) maxSlopeMag = m;
  }
  const slopeScale = maxSlopeMag > 1e-12 ? (normalPeakFrac * mesoNormalRange) / maxSlopeMag : 0;
  const nxDelta = new Float64Array(N);
  const nyDelta = new Float64Array(N);
  const invRangeHalf = 0.5 / mesoNormalRange;
  for (let i = 0; i < N; i++) {
    nxDelta[i] = (gx[i] * slopeScale) * invRangeHalf;
    nyDelta[i] = (gy[i] * slopeScale) * invRangeHalf;
  }

  // 2. Periodic MesoLuma (broad tonal modulation, subtly coupled to broad relief)
  const lumaModes = buildPeriodicModes({
    seed: (seed + 1009) >>> 0,
    minK,
    maxK: Math.max(minK + 2, maxK - 1),
    decayExp: decayExp + 0.15,
    anisoRatio: 1.0 + (anisoRatio - 1.0) * 0.45,
    angleDeg: (angleDeg + 17) % 180,
  });
  const lumaIndep = normalizeZeroMeanUnitRms(evaluatePeriodicScalar(lumaModes, width, height));
  const lumaField = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    lumaField[i] = lumaIndep[i] + heightLumaCoupling * Hnorm[i];
  }
  normalizeZeroMeanUnitRms(lumaField);
  // Scale so RMS = lumaAmp / 2.2 (P99-P01 ~ 2 * lumaAmp, soft natural meso modulation)
  const lumaRms = lumaAmp / 2.2;
  for (let i = 0; i < N; i++) {
    lumaField[i] = Math.max(-0.22, Math.min(0.22, lumaField[i] * lumaRms));
  }

  // 3. Periodic MesoRoughVar (broad hydration / lipid / loom-tension roughness undulation)
  const roughModes = buildPeriodicModes({
    seed: (seed + 2027) >>> 0,
    minK,
    maxK,
    decayExp: decayExp + 0.05,
    anisoRatio: 1.0 + (anisoRatio - 1.0) * 0.55,
    angleDeg: (angleDeg + 53) % 180,
  });
  const roughIndep = normalizeZeroMeanUnitRms(evaluatePeriodicScalar(roughModes, width, height));
  const roughField = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    roughField[i] = roughIndep[i] + heightRoughCoupling * Hnorm[i];
  }
  normalizeZeroMeanUnitRms(roughField);
  const roughRms = roughAmp / 2.2;
  for (let i = 0; i < N; i++) {
    roughField[i] = Math.max(-0.28, Math.min(0.28, roughField[i] * roughRms));
  }

  // 4. Quantize all 4 channels with exact 0.500000 mean
  const qR = quantizeCenteredExactHalf(lumaField, width, height);
  const qG = quantizeCenteredExactHalf(roughField, width, height);
  const qB = quantizeCenteredExactHalf(nxDelta, width, height);
  const qA = quantizeCenteredExactHalf(nyDelta, width, height);

  const rgba = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    rgba[o + 0] = qR[i];
    rgba[o + 1] = qG[i];
    rgba[o + 2] = qB[i];
    rgba[o + 3] = qA[i];
  }

  return {
    rgba,
    width,
    height,
    mesoTileMm,
    mesoNormalRange,
  };
}

/**
 * Audit a decoded MESO RGBA8 tile across:
 *   - Per-channel float mip pyramid down to 1x1 (exact box-average)
 *   - Per-channel uint8 rounded box-filter mip pyramid down to 2x2 and 1x1
 *   - Toroidal seam wrap excess along X and Y borders
 *   - Per-channel std, min, max
 */
function roundHalfEven(x) {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return (f & 1) === 0 ? f : f + 1;
}

export function analyzeMesoTile(rgba, width, height) {
  const N = width * height;
  const chNames = ['mesoLuma', 'mesoRoughVar', 'mesoNx', 'mesoNy'];
  const channels = {};

  for (let c = 0; c < 4; c++) {
    // 1. Float mip pyramid down to 1x1
    let curF = new Float64Array(N);
    let minVal = 1;
    let maxVal = 0;
    let sum = 0;
    for (let i = 0; i < N; i++) {
      const v = rgba[i * 4 + c] / 255.0;
      curF[i] = v;
      sum += v;
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
    const mean = sum / N;
    let varSum = 0;
    for (let i = 0; i < N; i++) {
      const d = curF[i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / N);

    let w = width;
    let h = height;
    const floatMipMeans = [];
    let maxFloatMipDrift = 0;
    while (true) {
      let ms = 0;
      for (let i = 0; i < curF.length; i++) ms += curF[i];
      const mm = ms / curF.length;
      floatMipMeans.push(+mm.toFixed(6));
      maxFloatMipDrift = Math.max(maxFloatMipDrift, Math.abs(mm - 0.5));
      if (w === 1 && h === 1) break;
      const nw = Math.max(1, w >> 1);
      const nh = Math.max(1, h >> 1);
      const nextF = new Float64Array(nw * nh);
      for (let y = 0; y < nh; y++) {
        const y0 = y * 2;
        const y1 = Math.min(h - 1, y0 + 1);
        for (let x = 0; x < nw; x++) {
          const x0 = x * 2;
          const x1 = Math.min(w - 1, x0 + 1);
          nextF[y * nw + x] = 0.25 * (
            curF[y0 * w + x0] + curF[y0 * w + x1]
            + curF[y1 * w + x0] + curF[y1 * w + x1]
          );
        }
      }
      curF = nextF;
      w = nw;
      h = nh;
    }

    // 2. Uint8 unbiased (round-half-even) box-filter mip pyramid
    let curU = new Uint8Array(N);
    for (let i = 0; i < N; i++) curU[i] = rgba[i * 4 + c];
    w = width;
    h = height;
    let maxU8MipDriftGt1 = 0;
    let u8Mip1x1Drift = 0;
    while (true) {
      let ms = 0;
      for (let i = 0; i < curU.length; i++) ms += curU[i] / 255.0;
      const mm = ms / curU.length;
      if (w === 1 && h === 1) {
        u8Mip1x1Drift = Math.abs(mm - 0.5);
        break;
      }
      maxU8MipDriftGt1 = Math.max(maxU8MipDriftGt1, Math.abs(mm - 0.5));
      const nw = Math.max(1, w >> 1);
      const nh = Math.max(1, h >> 1);
      const nextU = new Uint8Array(nw * nh);
      for (let y = 0; y < nh; y++) {
        const y0 = y * 2;
        const y1 = Math.min(h - 1, y0 + 1);
        for (let x = 0; x < nw; x++) {
          const x0 = x * 2;
          const x1 = Math.min(w - 1, x0 + 1);
          nextU[y * nw + x] = roundHalfEven(
            0.25 * (curU[y0 * w + x0] + curU[y0 * w + x1] + curU[y1 * w + x0] + curU[y1 * w + x1]),
          );
        }
      }
      curU = nextU;
      w = nw;
      h = nh;
    }

    // 3. Toroidal seam wrap excess (global vs interior mean AND local vs boundary-adjacent step)
    let intX = 0;
    let intXCnt = 0;
    let edgeX = 0;
    let adjX = 0;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width - 1; x++) {
        intX += Math.abs(rgba[(row + x + 1) * 4 + c] - rgba[(row + x) * 4 + c]) / 255.0;
        intXCnt++;
      }
      edgeX += Math.abs(rgba[(row + 0) * 4 + c] - rgba[(row + width - 1) * 4 + c]) / 255.0;
      adjX += 0.5 * (
        Math.abs(rgba[(row + 1) * 4 + c] - rgba[(row + 0) * 4 + c])
        + Math.abs(rgba[(row + width - 1) * 4 + c] - rgba[(row + width - 2) * 4 + c])
      ) / 255.0;
    }
    const seamWrapExcessX = Math.max(0, (edgeX / height) - (intX / intXCnt));
    const localSeamExcessX = Math.max(0, (edgeX - adjX) / height);

    let intY = 0;
    let intYCnt = 0;
    let edgeY = 0;
    let adjY = 0;
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height - 1; y++) {
        intY += Math.abs(rgba[((y + 1) * width + x) * 4 + c] - rgba[(y * width + x) * 4 + c]) / 255.0;
        intYCnt++;
      }
      edgeY += Math.abs(rgba[x * 4 + c] - rgba[((height - 1) * width + x) * 4 + c]) / 255.0;
      adjY += 0.5 * (
        Math.abs(rgba[(width + x) * 4 + c] - rgba[x * 4 + c])
        + Math.abs(rgba[((height - 1) * width + x) * 4 + c] - rgba[((height - 2) * width + x) * 4 + c])
      ) / 255.0;
    }
    const seamWrapExcessY = Math.max(0, (edgeY / width) - (intY / intYCnt));
    const localSeamExcessY = Math.max(0, (edgeY - adjY) / width);

    channels[chNames[c]] = {
      mean: +mean.toFixed(6),
      std: +std.toFixed(5),
      min: +minVal.toFixed(5),
      max: +maxVal.toFixed(5),
      floatMipLevels: floatMipMeans.length,
      maxFloatMipDrift: +maxFloatMipDrift.toFixed(6),
      maxU8MipDriftGt1: +maxU8MipDriftGt1.toFixed(6),
      u8Mip1x1Drift: +u8Mip1x1Drift.toFixed(6),
      seamWrapExcessX: +seamWrapExcessX.toFixed(6),
      seamWrapExcessY: +seamWrapExcessY.toFixed(6),
      seamWrapExcessMax: +Math.max(seamWrapExcessX, seamWrapExcessY).toFixed(6),
      localSeamExcessMax: +Math.max(localSeamExcessX, localSeamExcessY).toFixed(6),
    };
  }

  return {
    channels,
    gates: {
      lumaMipNeutral: channels.mesoLuma.maxFloatMipDrift <= 0.001,
      roughCentered: channels.mesoRoughVar.maxFloatMipDrift <= 0.002,
      normalCentered: channels.mesoNx.maxFloatMipDrift <= 0.0005 && channels.mesoNy.maxFloatMipDrift <= 0.0005,
      zeroSeamExcess:
        channels.mesoLuma.seamWrapExcessMax <= 0.008
        && channels.mesoRoughVar.seamWrapExcessMax <= 0.008
        && channels.mesoNx.seamWrapExcessMax <= 0.008
        && channels.mesoNy.seamWrapExcessMax <= 0.008
        && channels.mesoLuma.localSeamExcessMax <= 0.0015
        && channels.mesoRoughVar.localSeamExcessMax <= 0.0015
        && channels.mesoNx.localSeamExcessMax <= 0.0015
        && channels.mesoNy.localSeamExcessMax <= 0.0015,
      nonTrivialRelief: channels.mesoNx.std >= 0.04 && channels.mesoNy.std >= 0.04,
    },
  };
}

function findSectionRaw(parsed, fourcc) {
  const sec = parsed.sections.find((s) => s.fourcc === fourcc);
  return sec ? sec.rawBytes : null;
}

export function embedMesoIntoAllPacks({ apply = false } = {}) {
  const results = [];
  const updatedByKey = new Map();

  for (const spec of MESO_PRESET_SPECS) {
    const s6kRel = `presets/${spec.pack}/${spec.id}.s6k`;
    const s6kAbs = path.join(ROOT, s6kRel);
    if (!existsSync(s6kAbs)) {
      throw new Error(`Missing preset file: ${s6kRel}`);
    }

    const origBytes = new Uint8Array(readFileSync(s6kAbs));
    const origParsed = parseS6kContainer(origBytes);
    const origCoreRaw = findSectionRaw(origParsed, S6K_FOURCC.CORE);
    const origNtcbRaw = findSectionRaw(origParsed, S6K_FOURCC.NTCB);
    if (!origCoreRaw || !origNtcbRaw) {
      throw new Error(`${s6kRel} missing mandatory CORE or NTCB section`);
    }

    const tile = synthesizeMesoTile(spec);
    const analysis = analyzeMesoTile(tile.rgba, tile.width, tile.height);
    if (!Object.values(analysis.gates).every(Boolean)) {
      throw new Error(
        `MESO calibration gate failed for ${spec.id}: ${JSON.stringify(analysis.gates)} | ${JSON.stringify(analysis.channels)}`,
      );
    }

    const { bytes: mesoPayload } = encodeMesoSection({
      mesoTileMm: tile.mesoTileMm,
      mesoNormalRange: tile.mesoNormalRange,
      width: tile.width,
      height: tile.height,
      payloadCodec: S6K_MESO_CODEC.LZ4,
      rgba: tile.rgba,
    });

    const nextBytes = replaceOrAppendS6kSection(origBytes, 'MESO', mesoPayload, {
      codec: S6K_CODEC.MESO_TILE,
      words: 0,
    });

    if (nextBytes.byteLength > 1048576) {
      throw new Error(`${s6kRel} exceeded 1 MiB cap after MESO embed: ${nextBytes.byteLength} B`);
    }

    // Verify CORE + NTCB raw section payloads are 100% bit-identical!
    const nextParsed = parseS6kContainer(nextBytes);
    const nextCoreRaw = findSectionRaw(nextParsed, S6K_FOURCC.CORE);
    const nextNtcbRaw = findSectionRaw(nextParsed, S6K_FOURCC.NTCB);
    if (!bytesEqual(origCoreRaw, nextCoreRaw)) {
      throw new Error(`${s6kRel}: CORE raw section bytes drifted after MESO embed!`);
    }
    if (!bytesEqual(origNtcbRaw, nextNtcbRaw)) {
      throw new Error(`${s6kRel}: NTCB raw section bytes drifted after MESO embed!`);
    }

    // Verify decoded MESO matches synthesized RGBA8 bit-for-bit!
    const dec = decodeS6k(nextBytes);
    if (!dec.sections.MESO || !bytesEqual(dec.sections.MESO.rgba, tile.rgba)) {
      throw new Error(`${s6kRel}: decoded MESO RGBA8 mismatch!`);
    }

    const newSha256 = sha256Hex(nextBytes);
    if (apply) {
      writeAtomic(s6kAbs, nextBytes);
    }

    const entry = {
      pack: spec.pack,
      id: spec.id,
      relPath: s6kRel,
      origBytes: origBytes.byteLength,
      newBytes: nextBytes.byteLength,
      mesoSectionBytes: mesoPayload.byteLength,
      sha256: newSha256,
      mesoWidth: tile.width,
      mesoHeight: tile.height,
      mesoTileMm: tile.mesoTileMm,
      mesoNormalRange: tile.mesoNormalRange,
      mesoRgbaCrc32cHex: crc32cHex(tile.rgba),
      mesoRgbaSha256: sha256Hex(tile.rgba),
      coreNtcbBitIdentical: true,
      analysis,
    };
    results.push(entry);
    updatedByKey.set(`${spec.pack}/${spec.id}`, entry);
  }

  if (apply) {
    // 1. Update *.golden64.json (`presetSha256` ONLY — never touch normalRgU8Base64 / scalarRgbaU8Base64 / sha256!)
    const goldenShaByKey = new Map();
    for (const entry of results) {
      const goldenAbs = path.join(ROOT, 'presets', entry.pack, `${entry.id}.golden64.json`);
      if (!existsSync(goldenAbs)) {
        throw new Error(`Missing golden64 file: ${goldenAbs}`);
      }
      const golden = JSON.parse(readFileSync(goldenAbs, 'utf8'));
      const prevNormB64 = golden.normalRgU8Base64;
      const prevScalB64 = golden.scalarRgbaU8Base64;
      const prevCombined = golden.sha256?.combined;
      golden.presetSha256 = entry.sha256;
      if (golden.normalRgU8Base64 !== prevNormB64 || golden.scalarRgbaU8Base64 !== prevScalB64 || golden.sha256?.combined !== prevCombined) {
        throw new Error(`Refusing to mutate decoded golden samples in ${goldenAbs}`);
      }
      const goldenText = `${JSON.stringify(golden, null, 2)}\n`;
      writeAtomic(goldenAbs, goldenText);
      goldenShaByKey.set(`${entry.pack}/${entry.id}`, sha256Hex(Buffer.from(goldenText, 'utf8')));
    }

    // 2. Update presets/skin/MANIFEST.json and presets/textiles/MANIFEST.json
    for (const pack of ['skin', 'textiles']) {
      const manAbs = path.join(ROOT, 'presets', pack, 'MANIFEST.json');
      const man = JSON.parse(readFileSync(manAbs, 'utf8'));
      for (const p of man.presets) {
        const key = `${pack}/${p.id}`;
        const upd = updatedByKey.get(key);
        if (!upd) throw new Error(`No MESO spec found for manifest preset ${key}`);
        p.bytes = upd.newBytes;
        p.sha256 = upd.sha256;
        p.hasMeso = true;
        p.mesoWidth = upd.mesoWidth;
        p.mesoHeight = upd.mesoHeight;
        p.mesoTileMm = upd.mesoTileMm;
        p.mesoNormalRange = upd.mesoNormalRange;
        p.mesoCodec = 'lz4';
        if (p.goldenDecodeVector) {
          p.goldenDecodeVector.sha256 = goldenShaByKey.get(key);
        }
      }
      writeAtomic(manAbs, `${JSON.stringify(man, null, 2)}\n`);
    }

    // 3. Update viewer/presets-manifest.json (`bytes`, `totalBytes`, `hasMeso`, `mesoTileMm`, `mesoNormalRange`)
    const viewerManAbs = path.join(ROOT, 'viewer', 'presets-manifest.json');
    const viewerMan = JSON.parse(readFileSync(viewerManAbs, 'utf8'));
    for (const pack of ['skin', 'textiles']) {
      const tier = viewerMan.tiers?.[pack];
      if (!tier || !Array.isArray(tier.presets)) {
        throw new Error(`viewer/presets-manifest.json missing tier "${pack}"`);
      }
      for (const p of tier.presets) {
        const key = `${pack}/${p.id}`;
        const upd = updatedByKey.get(key);
        if (!upd) throw new Error(`No MESO spec for viewer manifest preset ${key}`);
        p.bytes = upd.newBytes;
        p.hasMeso = true;
        p.mesoTileMm = upd.mesoTileMm;
        p.mesoNormalRange = upd.mesoNormalRange;
      }
    }
    let totalBytes = 0;
    let totalPresets = 0;
    for (const tierName of viewerMan.tierOrder) {
      const tier = viewerMan.tiers[tierName];
      for (const p of tier.presets) {
        const abs = path.resolve(path.join(ROOT, 'viewer'), p.path);
        const actual = statSync(abs).size;
        if (p.bytes !== actual) {
          throw new Error(`viewer/presets-manifest.json byte mismatch on ${p.path}: manifest=${p.bytes}, disk=${actual}`);
        }
        totalBytes += actual;
        totalPresets++;
      }
    }
    viewerMan.totalPresets = totalPresets;
    viewerMan.totalBytes = totalBytes;
    writeAtomic(viewerManAbs, `${JSON.stringify(viewerMan, null, 2)}\n`);
  }

  return results;
}

export function verifyDiskMesoPacks() {
  const checks = [];
  for (const spec of MESO_PRESET_SPECS) {
    const rel = `presets/${spec.pack}/${spec.id}.s6k`;
    const abs = path.join(ROOT, rel);
    const bytes = new Uint8Array(readFileSync(abs));
    const dec = decodeS6k(bytes);
    if (!dec.sections.MESO) {
      throw new Error(`${rel} missing MESO section`);
    }
    const m = dec.sections.MESO;
    if (m.width !== spec.width || m.height !== spec.height) {
      throw new Error(`${rel} MESO dims ${m.width}x${m.height} != ${spec.width}x${spec.height}`);
    }
    if (m.payloadCodec !== S6K_MESO_CODEC.LZ4) {
      throw new Error(`${rel} MESO payloadCodec=${m.payloadCodec} != LZ4 (${S6K_MESO_CODEC.LZ4})`);
    }
    if (Math.abs(m.mesoTileMm - spec.mesoTileMm) > 1e-4 || Math.abs(m.mesoNormalRange - spec.mesoNormalRange) > 1e-4) {
      throw new Error(`${rel} MESO header mismatch: tileMm=${m.mesoTileMm}, normalRange=${m.mesoNormalRange}`);
    }
    const analysis = analyzeMesoTile(m.rgba, m.width, m.height);
    if (!Object.values(analysis.gates).every(Boolean)) {
      throw new Error(`${rel} failed MESO quality gates: ${JSON.stringify(analysis.gates)}`);
    }
    checks.push({
      id: spec.id,
      pack: spec.pack,
      bytes: bytes.byteLength,
      sha256: sha256Hex(bytes),
      mesoEncodedBytes: m.encodedBytes,
      mesoTileMm: m.mesoTileMm,
      mesoNormalRange: m.mesoNormalRange,
      lumaFloatMipDrift: analysis.channels.mesoLuma.maxFloatMipDrift,
      lumaU8MipDriftGt1: analysis.channels.mesoLuma.maxU8MipDriftGt1,
      roughFloatMipDrift: analysis.channels.mesoRoughVar.maxFloatMipDrift,
      nxMean: analysis.channels.mesoNx.mean,
      nyMean: analysis.channels.mesoNy.mean,
      seamWrapMax: Math.max(
        analysis.channels.mesoLuma.seamWrapExcessMax,
        analysis.channels.mesoRoughVar.seamWrapExcessMax,
        analysis.channels.mesoNx.seamWrapExcessMax,
        analysis.channels.mesoNy.seamWrapExcessMax,
      ),
    });
  }
  return checks;
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const checkOnly = args.includes('--check');
  const apply = args.includes('--apply') || (!checkOnly && !args.includes('--dry-run'));

  if (args.includes('-h') || args.includes('--help')) {
    console.log([
      'Usage: node tools/s6k-gen-meso.mjs [--apply | --dry-run | --check] [--json]',
      '',
      '  --apply    Synthesize & embed calibrated 128x128 LZ4 MESO tiles into all 11 MIT',
      '             skin/textiles presets and synchronize manifests & golden64 presetSha256.',
      '  --dry-run  Synthesize and validate in memory without writing files.',
      '  --check    Verify all 11 on-disk skin/textile presets already contain calibrated MESO.',
      '  --json     Print machine-readable JSON summary.',
    ].join('\n'));
    process.exit(0);
  }

  if (checkOnly) {
    const checks = verifyDiskMesoPacks();
    if (asJson) {
      console.log(JSON.stringify({ ok: true, count: checks.length, checks }, null, 2));
    } else {
      console.log(`[s6k-gen-meso] CHECK PASS (${checks.length}/11 MIT presets calibrated with 128^2 LZ4 MESO):`);
      for (const c of checks) {
        console.log(
          `  ${c.pack}/${c.id}: ${(c.bytes / 1024).toFixed(1)} KiB (MESO=${c.mesoEncodedBytes} B, `
          + `tile=${c.mesoTileMm}mm, nrm=${c.mesoNormalRange}, lumaDrift=${c.lumaFloatMipDrift}, `
          + `u8MipGt1=${c.lumaU8MipDriftGt1}, seam=${c.seamWrapMax})`,
        );
      }
    }
    return;
  }

  const results = embedMesoIntoAllPacks({ apply });
  if (asJson) {
    console.log(JSON.stringify({ ok: true, applied: apply, count: results.length, results }, null, 2));
  } else {
    console.log(`[s6k-gen-meso] ${apply ? 'APPLIED' : 'DRY-RUN'} (${results.length}/11 MIT presets, CORE+NTCB 100% bit-identical):`);
    for (const r of results) {
      const ch = r.analysis.channels;
      console.log(
        `  ${r.pack}/${r.id}: ${r.origBytes} -> ${r.newBytes} B (+${r.newBytes - r.origBytes} B, `
        + `MESO LZ4=${r.mesoSectionBytes} B, tile=${r.mesoTileMm}mm, nrm=${r.mesoNormalRange}, `
        + `lumaMipDrift=${ch.mesoLuma.maxFloatMipDrift}, u8MipGt1=${ch.mesoLuma.maxU8MipDriftGt1}, `
        + `roughDrift=${ch.mesoRoughVar.maxFloatMipDrift}, seamMax=${Math.max(ch.mesoLuma.seamWrapExcessMax, ch.mesoRoughVar.seamWrapExcessMax, ch.mesoNx.seamWrapExcessMax, ch.mesoNy.seamWrapExcessMax)})`,
      );
    }
  }
}

const isEntrypoint = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(`[s6k-gen-meso] FAIL: ${err?.message || err}`);
    process.exit(1);
  }
}
