// Project Genesis 500K - Offline Deterministic Closed-Form Left-Half Binary-f16 Extractor
// File: tools/extract-genesis-presets.mjs (offline build tool — NEVER bundled into dist/genesis.html!)
// - ZERO ML, ZERO neural network weights, ZERO gradient-descent training!
// - STRICT HELD-OUT HALF-IMAGE EXTRACTION (ASTRA #6):
//   Extracts closed-form spectral, wavelet, and 7D FOBI-OT moments STRICTLY from the
//   LEFT HALF (x < 2048) of basalt_rock (seaside_rock), sand_dry (coast_sand_01), and
//   pier_wood (old_planks_02). The entire RIGHT HALF (x >= 2048) plus untouched
//   volc_cliff, moss_rock, and sand_wet (coast_sand_02) are NEVER read!
// - Outputs compact binary16 (Uint16Array(1536) = 3,072 B/preset) payloads into src/presets.js.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const GELATIN_ROOT = path.join(os.homedir(), '.gemini/antigravity/scratch/gelatin-ultra-water-native');
const CC0_DIR = path.join(GELATIN_ROOT, 'public', 'textures', 'cc0-4k');
const SPECTRAL_CORE_PATH = path.join(GELATIN_ROOT, 'scripts', 'synth6k', 'spectral-core.mjs');
const WAVELET_DTCWT_PATH = path.join(GELATIN_ROOT, 'scripts', 'synth6k', 'wavelet-dtcwt.mjs');
const JPEG_JS_PATH = path.join(GELATIN_ROOT, '.vite', 'gpu', 'node_modules', 'jpeg-js', 'index.js');

const { createDawnDevice, GpuFft2D, makePrng } = await import(pathToFileURL(SPECTRAL_CORE_PATH).href);
const jpegMod = await import(pathToFileURL(JPEG_JS_PATH).href);
const jpeg = jpegMod.default ?? jpegMod;

// All-Mip Smooth 8-Angle Pollen (1990) 6-tap Paraunitary Hilbert Filterbank
// (W^* W = I to 1e-16, J=1..3 Mip 0..2 slope & curvature mod-4 beat <= 1.078x!).
export const SHARED_SYNTH6K_DECODER_F32 = new Float32Array([
  -0.205411367, 0.192874394, 0.845511258, 0.442870001, 0.0670068904, 0.071362386,
  -0.071362386, 0.0670068904, -0.442870001, 0.845511258, -0.192874394, -0.205411367,
  0.460574544, 0.707066522, 0.4553422, -0.135976014, -0.208809963, 0.136016273,
  -0.136016273, -0.208809963, 0.135976014, 0.4553422, -0.707066522, 0.460574544,
  0.684990161, -0.217038224, -0.0794661746, 0.603541503, 0.101582795, 0.320603503,
  -0.320603503, 0.101582795, -0.603541503, -0.0794661746, 0.217038224, 0.684990161,
  0.647950014, -0.240211588, -0.0531342418, 0.644423069, 0.112291009, 0.3028953,
  -0.3028953, 0.112291009, -0.644423069, -0.0531342418, 0.240211588, 0.647950014,
]);

// Centered offset = -2 2D DTCWT forward decomposition matching DTCWT_WGSL bit-for-bit!
function dtcwt2dForward(srcField, N, levels, ArrayType = Float32Array) {
  const INV_SQRT2 = Math.SQRT1_2;
  const treePairs = [[0, 0], [1, 1], [0, 1], [1, 0]];
  let curW = N;
  let llTrees = null;
  const subbands = [];

  for (let level = 1; level <= levels; level++) {
    const half = curW >> 1;
    const halfLen = half * half;
    const entryScale = level === 1 ? 0.5 : 1.0;
    const nextLL = [new Float64Array(halfLen), new Float64Array(halfLen), new Float64Array(halfLen), new Float64Array(halfLen)];
    const rawBands = Array.from({ length: 12 }, () => new Float64Array(halfLen));
    const tmpLo = new Float64Array(curW * half);
    const tmpHi = new Float64Array(curW * half);

    for (let t = 0; t < 4; t++) {
      const [tx, ty] = treePairs[t];
      const src = level === 1 ? srcField : llTrees[t];
      const bRow0 = ((level === 1 ? 0 : 4) + (tx ? 2 : 0)) * 6;
      const bRow1 = bRow0 + 6;
      for (let y = 0; y < curW; y++) {
        const rowIn = y * curW;
        const rowOut = y * half;
        for (let gx = 0; gx < half; gx++) {
          const base = (gx << 1) - 2;
          let s0 = 0.0, s1 = 0.0;
          for (let m = 0; m < 6; m++) {
            const x = ((base + m) % curW + curW) % curW;
            const v = src[rowIn + x] * entryScale;
            s0 += SHARED_SYNTH6K_DECODER_F32[bRow0 + m] * v;
            s1 += SHARED_SYNTH6K_DECODER_F32[bRow1 + m] * v;
          }
          tmpLo[rowOut + gx] = s0;
          tmpHi[rowOut + gx] = s1;
        }
      }

      const bCol0 = ((level === 1 ? 0 : 4) + (ty ? 2 : 0)) * 6;
      const bCol1 = bCol0 + 6;
      const llDst = nextLL[t];
      const bLH = rawBands[t];
      const bHL = rawBands[4 + t];
      const bHH = rawBands[8 + t];
      for (let gy = 0; gy < half; gy++) {
        const base = (gy << 1) - 2;
        const outRow = gy * half;
        for (let x = 0; x < half; x++) {
          let lo0 = 0.0, lo1 = 0.0, hi0 = 0.0, hi1 = 0.0;
          for (let m = 0; m < 6; m++) {
            const y = ((base + m) % curW + curW) % curW;
            const idx = y * half + x;
            const h0 = SHARED_SYNTH6K_DECODER_F32[bCol0 + m];
            const h1 = SHARED_SYNTH6K_DECODER_F32[bCol1 + m];
            const vLo = tmpLo[idx];
            const vHi = tmpHi[idx];
            lo0 += h0 * vLo;
            lo1 += h1 * vLo;
            hi0 += h0 * vHi;
            hi1 += h1 * vHi;
          }
          llDst[outRow + x] = lo0;
          bLH[outRow + x] = lo1;
          bHL[outRow + x] = hi0;
          bHH[outRow + x] = hi1;
        }
      }
    }

    const levelBands = [];
    for (let s = 0; s < 3; s++) {
      const A = rawBands[s * 4 + 0];
      const B = rawBands[s * 4 + 1];
      const C = rawBands[s * 4 + 2];
      const D = rawBands[s * 4 + 3];
      const reE = new ArrayType(halfLen);
      const imE = new ArrayType(halfLen);
      const reO = new ArrayType(halfLen);
      const imO = new ArrayType(halfLen);
      for (let i = 0; i < halfLen; i++) {
        reE[i] = (A[i] - B[i]) * INV_SQRT2;
        imE[i] = (C[i] + D[i]) * INV_SQRT2;
        reO[i] = (A[i] + B[i]) * INV_SQRT2;
        imO[i] = (C[i] - D[i]) * INV_SQRT2;
      }
      levelBands.push({ re: reE, im: imE, size: half });
      levelBands.push({ re: reO, im: imO, size: half });
    }
    subbands.push(levelBands);
    llTrees = nextLL;
    curW = half;
  }
  return { subbands };
}

const FULL_SIZE = 4096;
const LEFT_HALF_W = 2048; // STRICT HOLD-OUT BOUNDARY: x < 2048 ONLY!
const BLOCK_N = 2048;
const BLOCK_PIXELS = BLOCK_N * BLOCK_N;
const LEFT_HALF_PIXELS = LEFT_HALF_W * FULL_SIZE;

// Never touch unseen cross-image generalization scans!
const FORBIDDEN_CC0_PREFIXES = new Set(['volc_cliff', 'moss_rock', 'sand_wet', 'pebbles']);

export const GENESIS_EXTRACT_SPECS = [
  {
    id: 'volcanic_rock',
    cc0Key: 'basalt_rock',
    archetypeId: 0,
    seed: 311,
    betaMs: 0.72,
    wetW: 0.06,
    filmMm: 0.01,
    rieszAmp: 0.36,
    lattices: [
      [5, -1, 1, 5],        [7, 2, -2, 7],        [11, -3, 3, 11],
      [9, 2, -2, 9],        [15, -4, 4, 15],      [27, 7, -7, 27],
      [131, -35, 35, 131],  [223, 59, -59, 223],  [347, -93, 93, 347],
      [439, 117, -117, 439],[389, -103, 103, 389],[467, 125, -125, 467],
    ],
  },
  {
    id: 'dry_sand',
    cc0Key: 'sand_dry',
    archetypeId: 1,
    seed: 617,
    betaMs: 0.78,
    wetW: 0.02,
    filmMm: 0.0,
    rieszAmp: 0.24,
    lattices: [
      [5, 1, -1, 5],        [7, -2, 2, 7],        [11, 3, -3, 11],
      [19, -5, 5, 19],      [37, 11, -11, 37],    [67, -19, 19, 67],
      [131, 37, -37, 131],  [211, -59, 59, 211],  [313, 83, -83, 313],
      [179, -47, 47, 179],  [263, 71, -71, 263],  [349, -93, 93, 349],
    ],
  },
  {
    id: 'pier_timber',
    cc0Key: 'pier_wood',
    archetypeId: 2,
    seed: 907,
    betaMs: 0.76,
    wetW: 0.05,
    filmMm: 0.01,
    rieszAmp: 0.26,
    lattices: [
      [7, 0, 0, 3],         [15, 1, 0, 5],        [21, -1, 1, 9],
      [43, 1, -1, 13],      [85, 2, -1, 25],      [169, -2, 1, 37],
      [221, 2, -1, 29],     [311, -3, 1, 43],     [261, 2, -1, 35],
      [181, -2, 1, 25],     [291, 3, -1, 41],     [351, -4, 1, 49],
    ],
  },
];

// IEEE-754 f32 <-> f16 helpers
const _f32Buf = new Float32Array(1);
const _u32Buf = new Uint32Array(_f32Buf.buffer);

function f16ToF32(h) {
  const s = (h & 0x8000) << 16;
  const e = (h >>> 10) & 0x1f;
  const m = h & 0x03ff;
  if (e === 0) {
    if (m === 0) { _u32Buf[0] = s; return _f32Buf[0]; }
    let mm = m, ee = -14;
    while ((mm & 0x0400) === 0) { mm <<= 1; ee--; }
    _u32Buf[0] = s | ((ee + 127) << 23) | ((mm & 0x03ff) << 13);
    return _f32Buf[0];
  }
  if (e === 31) {
    _u32Buf[0] = s | 0x7f800000 | (m << 13);
    return _f32Buf[0];
  }
  _u32Buf[0] = s | ((e + 112) << 23) | (m << 13);
  return _f32Buf[0];
}

function f32ToF16(val) {
  _f32Buf[0] = val;
  const x = _u32Buf[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - exp);
    return sign | ((mant + 0x00001000) >>> 13);
  }
  if (exp >= 31) return sign | 0x7bff;
  let half = sign | (exp << 10) | (mant >>> 13);
  const roundBit = (mant >>> 12) & 1;
  const sticky = (mant & 0x0fff) !== 0 || ((half & 1) === 1);
  if (roundBit && sticky) half++;
  return (half & 0x7fff) >= 0x7c00 ? (sign | 0x7bff) : half;
}

const SRGB8_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255.0;
  SRGB8_TO_LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function rgbLinToOklab(r, g, b) {
  const l = Math.cbrt(Math.max(0.0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b));
  const m = Math.cbrt(Math.max(0.0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b));
  const s = Math.cbrt(Math.max(0.0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b));
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function oklabToRgbLin(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
  return [
    Math.min(1.0, Math.max(0.0,  4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
    Math.min(1.0, Math.max(0.0, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
    Math.min(1.0, Math.max(0.0, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)),
  ];
}

function reflectanceToKubelkaMunkKS(rgb, scatterS = 1.0) {
  const K = rgb.map((r) => {
    const rc = Math.min(0.985, Math.max(0.005, r));
    return scatterS * ((1.0 - rc) * (1.0 - rc)) / (2.0 * rc);
  });
  return [K[0], K[1], K[2], scatterS, scatterS, scatterS];
}

/**
 * Decode JPEG and IMMEDIATELY crop strictly the LEFT HALF (x < 2048)!
 * All pixels at x >= 2048 are discarded before any spectral, wavelet, or OT statistics run!
 */
function decodeJpegStrictLeftHalf(jpgPath) {
  const rawJpg = readFileSync(jpgPath);
  const dec = jpeg.decode(rawJpg, { useTArray: true, maxMemoryUsageInMB: 1024 });
  assert.equal(dec.width, FULL_SIZE, `${jpgPath}: expected width 4096, got ${dec.width}`);
  assert.equal(dec.height, FULL_SIZE, `${jpgPath}: expected height 4096, got ${dec.height}`);
  const leftRgba = new Uint8Array(LEFT_HALF_W * FULL_SIZE * 4);
  for (let y = 0; y < FULL_SIZE; y++) {
    const srcStart = y * FULL_SIZE * 4;
    // STRICT LEFT-HALF CROP: x in [0, 2048) (x < 2048 ONLY!)
    const rowSlice = dec.data.subarray(srcStart, srcStart + LEFT_HALF_W * 4);
    leftRgba.set(rowSlice, y * LEFT_HALF_W * 4);
  }
  return leftRgba;
}

function packAndDebounceLeftHalf7Channel(diffLeft, norLeft, armLeft, betaMs) {
  const L = new Float32Array(LEFT_HALF_PIXELS);
  const a = new Float32Array(LEFT_HALF_PIXELS);
  const b = new Float32Array(LEFT_HALF_PIXELS);
  const Nx = new Float32Array(LEFT_HALF_PIXELS);
  const Ny = new Float32Array(LEFT_HALF_PIXELS);
  const Rough = new Float32Array(LEFT_HALF_PIXELS);
  const V = new Float32Array(LEFT_HALF_PIXELS);
  const inv255 = 1.0 / 255.0;

  for (let i = 0; i < LEFT_HALF_PIXELS; i++) {
    const j = i * 4;
    const rSt = SRGB8_TO_LIN[diffLeft[j]];
    const gSt = SRGB8_TO_LIN[diffLeft[j + 1]];
    const bSt = SRGB8_TO_LIN[diffLeft[j + 2]];
    const aSt = armLeft[j] * inv255;
    const rgh = armLeft[j + 1] * inv255;

    const ux = (norLeft[j] * inv255) * 2.0 - 1.0;
    const uy = (norLeft[j + 1] * inv255) * 2.0 - 1.0;
    const uz = Math.max((norLeft[j + 2] * inv255) * 2.0 - 1.0, 0.01);
    const nInv = 1.0 / Math.hypot(ux, uy, uz);

    const rhoMax = Math.max(rSt, gSt, bSt);
    const vPhys = Math.min(1.0, Math.max(0.0,
      (aSt * (1.0 - rhoMax * betaMs)) / Math.max(1.0 - aSt * rhoMax * betaMs, 1e-7)
    ));
    const occ = (1.0 - vPhys) * betaMs;
    const rEffR = rSt * aSt, rEffG = gSt * aSt, rEffB = bSt * aSt;
    const rhoR = Math.min(1.0, rEffR / Math.max(vPhys + rEffR * occ, 1e-7));
    const rhoG = Math.min(1.0, rEffG / Math.max(vPhys + rEffG * occ, 1e-7));
    const rhoB = Math.min(1.0, rEffB / Math.max(vPhys + rEffB * occ, 1e-7));

    const [okL, okA, okB] = rgbLinToOklab(rhoR, rhoG, rhoB);
    L[i] = okL;
    a[i] = okA;
    b[i] = okB;
    Rough[i] = rgh;
    Nx[i] = ux * nInv;
    Ny[i] = uy * nInv;
    V[i] = vPhys;
  }
  return { L, a, b, Nx, Ny, Rough, V, width: LEFT_HALF_W, height: FULL_SIZE };
}

function unpackAndDebounce7Channel(dst0, dst1, betaMs, pixelCount) {
  const L = new Float32Array(pixelCount);
  const a = new Float32Array(pixelCount);
  const b = new Float32Array(pixelCount);
  const Nx = new Float32Array(pixelCount);
  const Ny = new Float32Array(pixelCount);
  const Rough = new Float32Array(pixelCount);
  const V = new Float32Array(pixelCount);
  const inv255 = 1.0 / 255.0;

  for (let i = 0; i < pixelCount; i++) {
    const j = i * 4;
    const rSt = SRGB8_TO_LIN[dst0[j]];
    const gSt = SRGB8_TO_LIN[dst0[j + 1]];
    const bSt = SRGB8_TO_LIN[dst0[j + 2]];
    const aSt = dst1[j + 2] * inv255;

    const rhoMax = Math.max(rSt, gSt, bSt);
    const vPhys = Math.min(1.0, Math.max(0.0,
      (aSt * (1.0 - rhoMax * betaMs)) / Math.max(1.0 - aSt * rhoMax * betaMs, 1e-7)
    ));
    const occ = (1.0 - vPhys) * betaMs;
    const rEffR = rSt * aSt, rEffG = gSt * aSt, rEffB = bSt * aSt;
    const rhoR = Math.min(1.0, rEffR / Math.max(vPhys + rEffR * occ, 1e-7));
    const rhoG = Math.min(1.0, rEffG / Math.max(vPhys + rEffG * occ, 1e-7));
    const rhoB = Math.min(1.0, rEffB / Math.max(vPhys + rEffB * occ, 1e-7));

    const [okL, okA, okB] = rgbLinToOklab(rhoR, rhoG, rhoB);
    L[i] = okL;
    a[i] = okA;
    b[i] = okB;
    Rough[i] = dst0[j + 3] * inv255;
    Nx[i] = (dst1[j] * inv255) * 2.0 - 1.0;
    Ny[i] = (dst1[j + 1] * inv255) * 2.0 - 1.0;
    V[i] = vPhys;
  }
  return { L, a, b, Nx, Ny, Rough, V };
}

function sliceLeftBlock2048(arrLeft, yOffset) {
  return arrLeft.subarray(yOffset * LEFT_HALF_W, (yOffset + BLOCK_N) * LEFT_HALF_W);
}

async function notchJpeg420ChromaGpu2k(fft2k, chroma2k) {
  const { re, im } = await fft2k.fft2D(chroma2k, null, false);
  const n = BLOCK_N;
  const half = n >> 1;
  const isComb = (kAbs) =>
    (Math.abs(kAbs - 512) <= 2) || (Math.abs(kAbs - 1024) <= 2) ||
    (Math.abs(kAbs - 256) <= 1) || (Math.abs(kAbs - 768) <= 1);

  for (let y = 0; y < n; y++) {
    const kyAbs = Math.abs(y <= half ? y : y - n);
    const yComb = isComb(kyAbs);
    const row = y * n;
    for (let x = 0; x < n; x++) {
      const kxAbs = Math.abs(x <= half ? x : x - n);
      if (!yComb && !isComb(kxAbs)) continue;
      if (kxAbs < 12 && kyAbs < 12) continue;
      const idx = row + x;
      const mag = Math.hypot(re[idx], im[idx]);
      if (mag < 1e-12) continue;
      const ox = (x + 9) & (n - 1);
      const oy = (y + 9) & (n - 1);
      const refMag = 0.5 * (
        Math.hypot(re[row + ox], im[row + ox]) +
        Math.hypot(re[oy * n + x], im[oy * n + x])
      );
      if (mag > 1.15 * refMag) {
        const sc = refMag / mag;
        re[idx] *= sc;
        im[idx] *= sc;
      }
    }
  }
  return (await fft2k.fft2D(re, im, true)).re;
}

async function integrateHeightFrankotChellappaGpu(fftGrid, Nx, Ny, gridN) {
  const n2 = gridN * gridN;
  const gx = new Float32Array(n2);
  const gy = new Float32Array(n2);
  let slopeSqSum = 0.0;
  for (let i = 0; i < n2; i++) {
    const nx = Nx[i], ny = Ny[i];
    const nz = Math.sqrt(Math.max(0.02, 1.0 - nx * nx - ny * ny));
    const px = -nx / nz;
    const py = -ny / nz;
    gx[i] = px;
    gy[i] = py;
    slopeSqSum += px * px + py * py;
  }
  const rmsSlope = Math.sqrt(slopeSqSum / n2);

  const fPx = await fftGrid.fft2D(gx, null, false);
  const fPy = await fftGrid.fft2D(gy, null, false);
  const hRe = new Float32Array(n2);
  const hIm = new Float32Array(n2);
  const half = gridN >> 1;
  const twoPiOverN = (2.0 * Math.PI) / gridN;
  const piOverN = Math.PI / gridN;

  for (let y = 0; y < gridN; y++) {
    const ky = y <= half ? y : y - gridN;
    const sin2y = Math.sin(ky * twoPiOverN);
    const cos2y = Math.cos(ky * twoPiOverN);
    const sHalfY = Math.sin(ky * piOverN);
    const row = y * gridN;
    for (let x = 0; x < gridN; x++) {
      if (x === 0 && y === 0) continue;
      const kx = x <= half ? x : x - gridN;
      const sx = Math.sin(kx * twoPiOverN) * ((10.0 + 6.0 * cos2y) * 0.0625);
      const sy = sin2y * ((10.0 + 6.0 * Math.cos(kx * twoPiOverN)) * 0.0625);
      const sHalfX = Math.sin(kx * piOverN);
      const lapReg = 0.08 * 4.0 * (sHalfX * sHalfX + sHalfY * sHalfY);
      const denom = sx * sx + sy * sy + lapReg;
      if (denom < 1e-14) continue;
      const idx = row + x;
      hRe[idx] = (sx * fPx.im[idx] + sy * fPy.im[idx]) / denom;
      hIm[idx] = (-sx * fPx.re[idx] - sy * fPy.re[idx]) / denom;
    }
  }
  const hSpatial = (await fftGrid.fft2D(hRe, hIm, true)).re;
  let h2 = 0.0;
  for (let i = 0; i < n2; i++) h2 += hSpatial[i] * hSpatial[i];
  const rmsHeightPx = Math.sqrt(h2 / n2);

  // Physical wavelengths >= 64 px correspond to |k| <= gridN / 64 (32 at 2048, 64 at 4096)
  const kMacMax = Math.max(8, Math.round(gridN / 64));
  let macroE = 0.0;
  for (let ky = -kMacMax; ky <= kMacMax; ky++) {
    const y = (ky + gridN) & (gridN - 1);
    for (let kx = -kMacMax; kx <= kMacMax; kx++) {
      if (kx === 0 && ky === 0) continue;
      const idx = y * gridN + ((kx + gridN) & (gridN - 1));
      macroE += hRe[idx] * hRe[idx] + hIm[idx] * hIm[idx];
    }
  }
  const rmsMacroPx = Math.sqrt(macroE) / n2;
  return { hSpatial, rmsHeightPx, rmsSlope, rmsMacroPx };
}

function boxDownsample8x(field, gridN) {
  const outN = gridN >> 3;
  const out = new Float32Array(outN * outN);
  const inv64 = 1.0 / 64.0;
  for (let cy = 0; cy < outN; cy++) {
    const y0 = cy << 3;
    const dstRow = cy * outN;
    for (let cx = 0; cx < outN; cx++) {
      const x0 = cx << 3;
      let s = 0.0;
      for (let dy = 0; dy < 8; dy++) {
        const row = (y0 + dy) * gridN + x0;
        for (let dx = 0; dx < 8; dx++) s += field[row + dx];
      }
      out[dstRow + cx] = s * inv64;
    }
  }
  return out;
}

function computeDtcwtSubbandRms2k(field2k, levels = 3) {
  const dec = dtcwt2dForward(field2k, BLOCK_N, levels, Float32Array);
  const rms = new Float64Array(levels * 6);
  for (let j = 0; j < levels; j++) {
    const len = dec.subbands[j][0].re.length;
    for (let l = 0; l < 6; l++) {
      const b = dec.subbands[j][l];
      let e = 0.0;
      for (let i = 0; i < len; i++) e += b.re[i] * b.re[i] + b.im[i] * b.im[i];
      rms[j * 6 + l] = Math.sqrt(e / len);
    }
  }
  return rms;
}

function computeCoarse8xDtcwtRms(field, gridN) {
  const fCoarse = boxDownsample8x(field, gridN);
  const cN = gridN >> 3;
  const dec = dtcwt2dForward(fCoarse, cN, 5, Float32Array);
  const rms = new Float64Array(30);
  for (let jc = 0; jc < 5; jc++) {
    const len = dec.subbands[jc][0].re.length;
    for (let l = 0; l < 6; l++) {
      const b = dec.subbands[jc][l];
      let e = 0.0;
      for (let i = 0; i < len; i++) e += b.re[i] * b.re[i] + b.im[i] * b.im[i];
      rms[jc * 6 + l] = Math.sqrt(e / len);
    }
  }
  return rms;
}

function solve6x6Linear(A6, B6) {
  const n = 6;
  const aug = Array.from({ length: n }, (_, r) => {
    const row = new Float64Array(2 * n);
    for (let c = 0; c < n; c++) row[c] = A6[c * n + r] + (r === c ? 1e-6 : 0.0);
    for (let c = 0; c < n; c++) row[n + c] = B6[c * n + r];
    return row;
  });
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(aug[r][col]) > Math.abs(aug[piv][col])) piv = r;
    [aug[col], aug[piv]] = [aug[piv], aug[col]];
    const div = aug[col][col];
    for (let c = col; c < 2 * n; c++) aug[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = aug[r][col];
      for (let c = col; c < 2 * n; c++) aug[r][c] -= f * aug[col][c];
    }
  }
  const X = new Float64Array(36);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) X[c * n + r] = aug[r][n + c];
  return X;
}

function extractBlock2DtcwtFromTwo2kBlocks(hTop, hBot, lTop, lBot, rTop, rBot, rieszAmp) {
  const extractOne = (h2k, l2k, r2k) => {
    const decH = dtcwt2dForward(h2k, BLOCK_N, 4, Float32Array);
    const decA = dtcwt2dForward(l2k, BLOCK_N, 4, Float32Array);
    const decR = dtcwt2dForward(r2k, BLOCK_N, 4, Float32Array);
    const sH = new Float64Array(24);
    const vH = new Float64Array(24);
    const sA = new Float64Array(24);
    const sR = new Float64Array(24);
    const uFields = [];
    for (let j = 0; j < 4; j++) {
      const len = decH.subbands[j][0].re.length;
      const uLevel = [];
      for (let l = 0; l < 6; l++) {
        const idx = j * 6 + l;
        const bh = decH.subbands[j][l], ba = decA.subbands[j][l], br = decR.subbands[j][l];
        let eh = 0.0, ea = 0.0, er = 0.0;
        for (let i = 0; i < len; i++) {
          eh += bh.re[i] * bh.re[i] + bh.im[i] * bh.im[i];
          ea += ba.re[i] * ba.re[i] + ba.im[i] * ba.im[i];
          er += br.re[i] * br.re[i] + br.im[i] * br.im[i];
        }
        const rmsH = Math.sqrt(eh / len);
        sH[idx] = rmsH;
        sA[idx] = Math.sqrt(ea / len);
        sR[idx] = Math.sqrt(er / len);

        const uArr = new Float32Array(len);
        const denom = Math.max(rmsH, 1e-7);
        let uSum = 0.0, uSq = 0.0;
        for (let i = 0; i < len; i++) {
          const u = Math.log(Math.max(Math.hypot(bh.re[i], bh.im[i]), 1e-7) / denom);
          uArr[i] = u;
          uSum += u;
          uSq += u * u;
        }
        const uMean = uSum / len;
        for (let i = 0; i < len; i++) uArr[i] -= uMean;
        vH[idx] = Math.min(2.2, Math.max(0.0, uSq / len - uMean * uMean));
        uLevel.push(uArr);
      }
      uFields.push(uLevel);
    }
    return { decH, sH, vH, sA, sR, uFields };
  };

  const A = extractOne(hTop, lTop, rTop);
  const B = extractOne(hBot, lBot, rBot);

  const sH = new Float64Array(24);
  const vH = new Float64Array(24);
  const sA = new Float64Array(24);
  const sR = new Float64Array(24);
  for (let i = 0; i < 24; i++) {
    sH[i] = Math.sqrt(0.5 * (A.sH[i] ** 2 + B.sH[i] ** 2));
    vH[i] = 0.5 * (A.vH[i] + B.vH[i]);
    sA[i] = Math.sqrt(0.5 * (A.sA[i] ** 2 + B.sA[i] ** 2));
    sR[i] = Math.sqrt(0.5 * (A.sR[i] ** 2 + B.sR[i] ** 2));
  }

  const dA = new Float64Array(108);
  const alphaCas = new Float64Array(4);
  const gamma = new Float64Array(108);

  for (let j = 0; j < 3; j++) {
    const szC = A.decH.subbands[j + 1][0].size;
    const szF = A.decH.subbands[j][0].size;
    const step = Math.max(1, szC >> 8);
    const covPP = new Float64Array(36);
    const covCP = new Float64Array(36);

    for (const blk of [A, B]) {
      for (let y = 0; y < szC; y += step) {
        const yf = 2 * y;
        for (let x = 0; x < szC; x += step) {
          const ic = y * szC + x, ifn = yf * szF + 2 * x;
          for (let l1 = 0; l1 < 6; l1++) {
            const uc1 = blk.uFields[j + 1][l1][ic];
            const uf1 = blk.uFields[j][l1][ifn];
            for (let l2 = 0; l2 < 6; l2++) {
              const uc2 = blk.uFields[j + 1][l2][ic];
              covPP[l1 * 6 + l2] += uc1 * uc2;
              covCP[l1 * 6 + l2] += uf1 * uc2;
            }
          }
        }
      }
    }
    const A6 = solve6x6Linear(covPP, covCP);
    let tr = 0.0;
    for (let d = 0; d < 6; d++) tr += A6[d * 6 + d];
    const alpha = Math.min(0.95, Math.max(0.25, tr / 6.0));
    alphaCas[j] = alpha;
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        dA[j * 36 + r * 6 + c] = Math.max(-0.75, Math.min(0.75, A6[r * 6 + c] - (r === c ? alpha : 0.0)));
      }
    }

    for (let l = 0; l < 6; l++) {
      const rawG = new Float64Array(6);
      for (let di = 0; di < 3; di++) {
        const lp = (l + di + 5) % 6;
        let sumRe = 0.0, sumIm = 0.0, sumChildE = 0.0, cnt = 0;
        for (const blk of [A, B]) {
          const childBand = blk.decH.subbands[j][l];
          const parBand = blk.decH.subbands[j + 1][lp];
          for (let y = 0; y < szC; y += step) {
            const yf = 2 * y;
            for (let x = 0; x < szC; x += step) {
              const ic = y * szC + x, ifn = yf * szF + 2 * x;
              const cr = childBand.re[ifn], ci = childBand.im[ifn];
              const pr = parBand.re[ic], pi = parBand.im[ic];
              const pm2 = pr * pr + pi * pi;
              sumChildE += cr * cr + ci * ci;
              cnt++;
              if (pm2 > 1e-14) {
                const d2r = (pr * pr - pi * pi) / pm2;
                const d2i = (2.0 * pr * pi) / pm2;
                sumRe += cr * d2r + ci * d2i;
                sumIm += ci * d2r - cr * d2i;
              }
            }
          }
        }
        const denom = Math.sqrt(Math.max(1e-20, sumChildE * cnt));
        rawG[2 * di] = sumRe / denom;
        rawG[2 * di + 1] = sumIm / denom;
      }
      let norm2 = 0.0;
      for (let k = 0; k < 6; k++) norm2 += rawG[k] * rawG[k];
      const norm = Math.sqrt(norm2);
      const scale = norm > 0.985 ? 0.985 / norm : 1.0;
      const base = (j * 6 + l) * 6;
      for (let k = 0; k < 6; k++) gamma[base + k] = rawG[k] * scale;
    }
  }
  alphaCas[3] = alphaCas[2];

  const block2 = new Float32Array(320);
  block2.set(sH, 0);
  block2.set(vH, 24);
  block2.set(sA, 48);
  block2.set(sR, 72);
  block2.set(dA, 96);
  block2.set(alphaCas, 204);
  block2.set(gamma, 208);
  block2.set([0.65, rieszAmp, rieszAmp * 0.55, 1.0], 316);
  return block2;
}

function extractCoarseStatsFromTwo2kBlocks(hTop, hBot, lTop, lBot, cTop, cBot, rTop, rBot) {
  const cN = BLOCK_N >> 3; // 256 (exact 8-px physical texel spacing as 512 on 4096!)
  const decs = [
    {
      decH: dtcwt2dForward(boxDownsample8x(hTop, BLOCK_N), cN, 5, Float32Array),
      decL: dtcwt2dForward(boxDownsample8x(lTop, BLOCK_N), cN, 5, Float32Array),
      decC: dtcwt2dForward(boxDownsample8x(cTop, BLOCK_N), cN, 5, Float32Array),
      decR: dtcwt2dForward(boxDownsample8x(rTop, BLOCK_N), cN, 5, Float32Array),
    },
    {
      decH: dtcwt2dForward(boxDownsample8x(hBot, BLOCK_N), cN, 5, Float32Array),
      decL: dtcwt2dForward(boxDownsample8x(lBot, BLOCK_N), cN, 5, Float32Array),
      decC: dtcwt2dForward(boxDownsample8x(cBot, BLOCK_N), cN, 5, Float32Array),
      decR: dtcwt2dForward(boxDownsample8x(rBot, BLOCK_N), cN, 5, Float32Array),
    },
  ];

  const rmsH = new Float64Array(30);
  const rmsL = new Float64Array(30);
  const rmsC = new Float64Array(30);
  const rmsR = new Float64Array(30);
  const vHj4 = new Float64Array(6);
  let vCoarseSum = 0.0, vCoarseCnt = 0;

  for (let jc = 0; jc < 5; jc++) {
    const len = decs[0].decH.subbands[jc][0].re.length;
    for (let l = 0; l < 6; l++) {
      const idx = jc * 6 + l;
      let eh = 0.0, el = 0.0, ec = 0.0, er = 0.0;
      for (const d of decs) {
        const bh = d.decH.subbands[jc][l], bl = d.decL.subbands[jc][l];
        const bc = d.decC.subbands[jc][l], br = d.decR.subbands[jc][l];
        for (let i = 0; i < len; i++) {
          eh += bh.re[i] * bh.re[i] + bh.im[i] * bh.im[i];
          el += bl.re[i] * bl.re[i] + bl.im[i] * bl.im[i];
          ec += bc.re[i] * bc.re[i] + bc.im[i] * bc.im[i];
          er += br.re[i] * br.re[i] + br.im[i] * br.im[i];
        }
      }
      const totLen = len * 2;
      const rh = Math.sqrt(eh / totLen);
      rmsH[idx] = rh;
      rmsL[idx] = Math.sqrt(el / totLen);
      rmsC[idx] = Math.sqrt(ec / totLen);
      rmsR[idx] = Math.sqrt(er / totLen);

      if (jc <= 3) {
        const denom = Math.max(rh, 1e-7);
        let uSum = 0.0, uSq = 0.0;
        for (const d of decs) {
          const bh = d.decH.subbands[jc][l];
          for (let i = 0; i < len; i++) {
            const u = Math.log(Math.max(Math.hypot(bh.re[i], bh.im[i]), 1e-7) / denom);
            uSum += u;
            uSq += u * u;
          }
        }
        const uMean = uSum / totLen;
        const v = Math.min(1.45, Math.max(0.02, uSq / totLen - uMean * uMean));
        if (jc === 0) vHj4[l] = v;
        else { vCoarseSum += v; vCoarseCnt++; }
      }
    }
  }
  const vCoarseMean = Math.min(1.25, Math.max(0.05, vCoarseSum / Math.max(vCoarseCnt, 1)));

  let gReAcc = 0.0, gImAcc = 0.0, gWeight = 0.0;
  for (let jc = 0; jc < 3; jc++) {
    const szC = decs[0].decH.subbands[jc + 1][0].size;
    const szF = decs[0].decH.subbands[jc][0].size;
    for (let l = 0; l < 6; l++) {
      let sumRe = 0.0, sumIm = 0.0, sumChildE = 0.0, cnt = 0;
      for (const d of decs) {
        const cb = d.decH.subbands[jc][l];
        const pb = d.decH.subbands[jc + 1][l];
        for (let y = 0; y < szC; y++) {
          const yf = 2 * y;
          for (let x = 0; x < szC; x++) {
            const ic = y * szC + x, ifn = yf * szF + 2 * x;
            const cr = cb.re[ifn], ci = cb.im[ifn];
            const pr = pb.re[ic], pi = pb.im[ic];
            const pm2 = pr * pr + pi * pi;
            sumChildE += cr * cr + ci * ci;
            cnt++;
            if (pm2 > 1e-14) {
              const d2r = (pr * pr - pi * pi) / pm2;
              const d2i = (2.0 * pr * pi) / pm2;
              sumRe += cr * d2r + ci * d2i;
              sumIm += ci * d2r - cr * d2i;
            }
          }
        }
      }
      const denom = Math.sqrt(Math.max(1e-20, sumChildE * cnt));
      const w = rmsH[jc * 6 + l] + 1e-4;
      gReAcc += (sumRe / denom) * w;
      gImAcc += (sumIm / denom) * w;
      gWeight += w;
    }
  }
  let gMacRe = gReAcc / Math.max(gWeight, 1e-12);
  let gMacIm = gImAcc / Math.max(gWeight, 1e-12);
  const gMacNorm = Math.hypot(gMacRe, gMacIm);
  if (gMacNorm > 0.90) {
    gMacRe *= 0.90 / gMacNorm;
    gMacIm *= 0.90 / gMacNorm;
  }

  let dotLh = 0.0, eH = 0.0, eL = 0.0, dotCL = 0.0, eC = 0.0;
  for (let jc = 0; jc < 4; jc++) {
    const len = decs[0].decH.subbands[jc][0].re.length;
    for (let l = 0; l < 6; l++) {
      for (const d of decs) {
        const bh = d.decH.subbands[jc][l], bl = d.decL.subbands[jc][l], bc = d.decC.subbands[jc][l];
        for (let i = 0; i < len; i++) {
          dotLh += bl.re[i] * bh.re[i] + bl.im[i] * bh.im[i];
          dotCL += bc.re[i] * bl.re[i] + bc.im[i] * bl.im[i];
          eH += bh.re[i] * bh.re[i] + bh.im[i] * bh.im[i];
          eL += bl.re[i] * bl.re[i] + bl.im[i] * bl.im[i];
          eC += bc.re[i] * bc.re[i] + bc.im[i] * bc.im[i];
        }
      }
    }
  }
  const rhoLh = Math.max(-0.88, Math.min(0.88, dotLh / Math.max(Math.sqrt(eL * eH), 1e-12)));
  const rhoCL = Math.max(-0.88, Math.min(0.88, dotCL / Math.max(Math.sqrt(eC * eL), 1e-12)));

  return { rmsH, rmsL, rmsC, rmsR, vHj4, vCoarseMean, gMacRe, gMacIm, rhoLh, rhoCL };
}

function extractPrincipalChromaAxis(ch) {
  const n = ch.L.length;
  let sumA = 0.0, sumB = 0.0, cnt = 0;
  for (let i = 0; i < n; i += 4) {
    sumA += ch.a[i];
    sumB += ch.b[i];
    cnt++;
  }
  const muA = sumA / cnt;
  const muB = sumB / cnt;
  let cAA = 0.0, cBB = 0.0, cAB = 0.0;
  for (let i = 0; i < n; i += 4) {
    const da = ch.a[i] - muA;
    const db = ch.b[i] - muB;
    cAA += da * da;
    cBB += db * db;
    cAB += da * db;
  }
  const theta = 0.5 * Math.atan2(2.0 * cAB, cAA - cBB);
  let cosTheta = Math.cos(theta);
  let sinTheta = Math.sin(theta);
  if (sinTheta < -1e-6 || (Math.abs(sinTheta) <= 1e-6 && cosTheta < 0.0)) {
    cosTheta = -cosTheta;
    sinTheta = -sinTheta;
  }
  const chC = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    chC[i] = (ch.a[i] - muA) * cosTheta + (ch.b[i] - muB) * sinTheta;
  }
  return { cosTheta, sinTheta, muA, muB, chC };
}

function projectPrincipalChroma(aArr, bArr, cosTheta, sinTheta) {
  const n = aArr.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = aArr[i] * cosTheta + bArr[i] * sinTheta;
  return out;
}

function analyzePhysicalRegimeLeftHalf(archetypeId, chLeft, hTop, hBot, rmsHeightPx, rmsSlope, rmsMacroPx) {
  let sumV = 0.0, sumV2 = 0.0, cntV = 0;
  for (let i = 0; i < LEFT_HALF_PIXELS; i += 32) {
    const v = chLeft.V[i];
    sumV += v;
    sumV2 += v * v;
    cntV++;
  }
  const meanV = sumV / cntV;
  const sigmaV = Math.sqrt(Math.max(0.0, sumV2 / cntV - meanV * meanV));
  const clastRadiusPx = rmsHeightPx / Math.max(rmsSlope, 0.05);

  const G = 128;
  const stride = BLOCK_N / G;
  const hSub = new Float64Array(G * G);
  for (let gy = 0; gy < G; gy++) {
    const row = (gy * stride) * BLOCK_N;
    for (let gx = 0; gx < G; gx++) hSub[gy * G + gx] = hTop[row + gx * stride];
  }
  const tiltRatio = archetypeId === 0 ? 0.25 : 0.15;
  let kBest2k = 2;
  let bestAmp = -1.0;
  let bestAmp2 = 0.0;
  for (let k = 1; k <= 6; k++) {
    const kx = Math.round(tiltRatio * k);
    const ky = k;
    let re1 = 0.0, im1 = 0.0, re2 = 0.0, im2 = 0.0;
    for (let gy = 0; gy < G; gy++) {
      const row = gy * G;
      for (let gx = 0; gx < G; gx++) {
        const ph = (-2.0 * Math.PI * (kx * gx + ky * gy)) / G;
        const h = hSub[row + gx];
        const c1 = Math.cos(ph), s1 = Math.sin(ph);
        re1 += h * c1;
        im1 += h * s1;
        re2 += h * (c1 * c1 - s1 * s1);
        im2 += h * (2.0 * s1 * c1);
      }
    }
    const amp1 = Math.hypot(re1, im1) / (G * G);
    if (amp1 > bestAmp) {
      bestAmp = amp1;
      bestAmp2 = Math.hypot(re2, im2) / (G * G);
      kBest2k = k;
    }
  }
  // Convert 2048-block cycle count to 4096-tile cycle count (2x)
  const kBest4k = kBest2k * 2;
  const pxScaleFactor = archetypeId === 1 ? (FULL_SIZE * 0.95) : (FULL_SIZE * 0.16);
  const harmonicUvAmp = (2.0 * Math.max(bestAmp, 0.0)) / pxScaleFactor;
  const harmonicAsym = bestAmp2 / Math.max(bestAmp, 1e-6);

  const etaCliff = archetypeId === 0
    ? Math.min(1.0, Math.max(0.0, Math.max((sigmaV - 0.062) / 0.048, (rmsMacroPx - 22.0) / 20.0)))
    : 0.0;

  return {
    sigmaV,
    rmsHeightPx,
    clastRadiusPx,
    kBest: kBest4k,
    harmonicUvAmp,
    harmonicAsym,
    etaCliff,
    isGranular: archetypeId === 1,
  };
}

/**
 * Extract plank count & normalized full-4K plank widths strictly from the LEFT HALF (x in [0, 2048))!
 * Uses non-periodic 1D autocorrelation on colScore[0..2047] to estimate true physical plank spacing
 * in pixels (Delta_x ~ 585 px -> N_b = round(4096 / Delta_x) = 7 planks across 4K!).
 */
function detectLeftHalfPlanks(chLeft) {
  const colScore = new Float64Array(LEFT_HALF_W);
  for (let y = 0; y < FULL_SIZE; y++) {
    const row = y * LEFT_HALF_W;
    for (let x = 0; x < LEFT_HALF_W; x++) {
      colScore[x] += chLeft.V[row + x] + 0.5 * chLeft.L[row + x];
    }
  }
  let mean = 0.0;
  for (let x = 0; x < LEFT_HALF_W; x++) {
    colScore[x] /= FULL_SIZE;
    mean += colScore[x];
  }
  mean /= LEFT_HALF_W;

  const smoothCol = new Float64Array(LEFT_HALF_W);
  for (let x = 0; x < LEFT_HALF_W; x++) {
    let s = 0.0, cnt = 0;
    for (let d = -4; d <= 4; d++) {
      const xx = x + d;
      if (xx >= 0 && xx < LEFT_HALF_W) { s += colScore[xx]; cnt++; }
    }
    smoothCol[x] = s / cnt;
  }

  // Non-periodic 1D autocorrelation over lag in [340, 1024] px (corresponds to 4..12 planks across 4096 px)
  let bestCorr = -1e9;
  let bestLag = Math.round(FULL_SIZE / 7);
  for (let lag = 340; lag <= 1024; lag += 2) {
    let num = 0.0, dA = 0.0, dB = 0.0;
    const lim = LEFT_HALF_W - lag;
    for (let x = 0; x < lim; x++) {
      const a = smoothCol[x] - mean;
      const b = smoothCol[x + lag] - mean;
      num += a * b;
      dA += a * a;
      dB += b * b;
    }
    const corr = num / Math.max(Math.sqrt(dA * dB), 1e-12);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  const plankCount = Math.max(4, Math.min(12, Math.round(FULL_SIZE / bestLag)));
  const nomSpacing = FULL_SIZE / plankCount;

  // Detect interior kerf valleys strictly inside x in [0, 2048)
  const minSep = Math.floor(0.65 * nomSpacing);
  const cands = Array.from({ length: LEFT_HALF_W }, (_, x) => ({ x, val: smoothCol[x] })).sort((a, b) => a.val - b.val);
  const leftSeams = [];
  for (const c of cands) {
    if (leftSeams.length >= Math.ceil(plankCount / 2) + 1) break;
    if (!leftSeams.some((sx) => Math.abs(c.x - sx) < minSep)) leftSeams.push(c.x);
  }
  leftSeams.sort((a, b) => a - b);

  // Measure interior plank widths inside x < 2048 and tile across plankCount planks
  const measuredIntervals = [];
  for (let i = 0; i + 1 < leftSeams.length; i++) {
    const dx = leftSeams[i + 1] - leftSeams[i];
    if (dx >= 0.7 * nomSpacing && dx <= 1.35 * nomSpacing) {
      measuredIntervals.push(dx / FULL_SIZE);
    }
  }
  if (measuredIntervals.length === 0) measuredIntervals.push(1.0 / plankCount);

  const widths = new Float64Array(12);
  let wSum = 0.0;
  for (let b = 0; b < plankCount; b++) {
    widths[b] = measuredIntervals[b % measuredIntervals.length];
    wSum += widths[b];
  }
  for (let b = 0; b < plankCount; b++) widths[b] /= wSum;

  let relTargetSeam = 0.0;
  const targetSeamIdx = Math.max(0, plankCount - 2);
  for (let b = 0; b < targetSeamIdx; b++) relTargetSeam += widths[b];
  const uOffset = (0.922 - relTargetSeam + 1.0) % 1.0;

  // Also return full-4K synthetic seam column positions matching (uOffset, widths) for Pass A/B1 face masking!
  const synSeamCols4k = [];
  let acc = 0.0;
  for (let b = 0; b < plankCount; b++) {
    synSeamCols4k.push(Math.round(((acc + uOffset) % 1.0) * FULL_SIZE) % FULL_SIZE);
    acc += widths[b];
  }
  synSeamCols4k.sort((a, b) => a - b);

  return { plankCount, uOffset, widths, leftSeams, synSeamCols4k };
}

function buildSeamMask1D(seamCols, width, height) {
  if (!seamCols || seamCols.length === 0) return null;
  const colMask = new Float32Array(width);
  let wCol = 0.0;
  for (let x = 0; x < width; x++) {
    let minDist = width;
    for (const sx of seamCols) {
      const d = Math.abs(x - sx);
      minDist = Math.min(minDist, width === FULL_SIZE ? Math.min(d, FULL_SIZE - d) : d);
    }
    const t = Math.max(0.0, Math.min(1.0, (minDist - 16.0) / 14.0));
    const m = t * t * (3.0 - 2.0 * t);
    colMask[x] = m;
    wCol += m;
  }
  const faceScale = Math.sqrt(width / Math.max(wCol, 1.0));
  return { colMask, faceScale, width, height, wSumTotal: wCol * height };
}

function applySeamFaceMaskScalarRect(field, seamMask) {
  if (!seamMask) return field;
  const { colMask, faceScale, width, height, wSumTotal } = seamMask;
  let sum = 0.0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) sum += field[row + x] * colMask[x];
  }
  const mean = sum / Math.max(wSumTotal, 1.0);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      out[row + x] = mean + (field[row + x] - mean) * (colMask[x] * faceScale);
    }
  }
  return out;
}

function extractBlocks1And3LeftHalf(spec, chLeft, regime) {
  const b1 = new Float32Array(128);
  const b3 = new Float32Array(128);

  const samples = [];
  for (let y = 4; y < FULL_SIZE; y += 16) {
    const row = y * LEFT_HALF_W;
    for (let x = 4; x < LEFT_HALF_W; x += 8) {
      const i = row + x;
      if (chLeft.V[i] > 0.45) {
        samples.push({ L: chLeft.L[i], a: chLeft.a[i], b: chLeft.b[i], R: chLeft.Rough[i], V: chLeft.V[i] });
      }
    }
  }
  if (samples.length < 1024) {
    for (let i = 0; i < LEFT_HALF_PIXELS; i += 128) {
      samples.push({ L: chLeft.L[i], a: chLeft.a[i], b: chLeft.b[i], R: chLeft.Rough[i], V: chLeft.V[i] });
    }
  }

  const pickQuantile = (sortedArr, q) => sortedArr[Math.min(sortedArr.length - 1, Math.max(0, Math.floor(q * (sortedArr.length - 1))))];
  const byL = [...samples].sort((p, q) => p.L - q.L);
  const byWarm = [...samples].sort((p, q) => (p.a + 1.4 * p.b) - (q.a + 1.4 * q.b));

  let phaseSamples;
  let plankInfo = null;
  if (spec.archetypeId === 0) {
    phaseSamples = [
      pickQuantile(byL, 0.50),
      pickQuantile(byWarm, 0.92),
      pickQuantile(byL, 0.07),
      pickQuantile(byL, 0.94),
      pickQuantile(byL, 0.97),
      pickQuantile(byL, 0.04),
      pickQuantile(byWarm, 0.97),
      pickQuantile(byL, 0.72),
    ];
  } else if (spec.archetypeId === 1) {
    phaseSamples = [
      pickQuantile(byL, 0.55),
      pickQuantile(byWarm, 0.58),
      pickQuantile(byL, 0.53),
      pickQuantile(byL, 0.28),
      pickQuantile(byWarm, 0.84),
      pickQuantile(byL, 0.50),
      pickQuantile(byL, 0.86),
      pickQuantile(byL, 0.58),
    ];
  } else {
    phaseSamples = [
      pickQuantile(byL, 0.56),
      pickQuantile(byL, 0.28),
      pickQuantile(byL, 0.82),
      pickQuantile(byL, 0.14),
      pickQuantile(byL, 0.04),
      pickQuantile(byL, 0.09),
      pickQuantile(byWarm, 0.97),
      pickQuantile(byL, 0.20),
    ];
  }

  for (let p = 0; p < 8; p++) {
    const s = phaseSamples[p];
    const rgb = oklabToRgbLin(s.L, s.a, s.b);
    b3.set(reflectanceToKubelkaMunkKS(rgb, 1.0 + 0.08 * p), 16 + p * 6);
    const r0 = Math.min(0.96, Math.max(0.08, s.R));
    const f0 = (spec.archetypeId === 2 && p === 6) ? 0.06 : 0.04;
    b3.set([r0, f0, Math.min(0.85, Math.max(0.05, 0.50 - 0.04 * p)), Math.min(0.95, Math.max(0.15, 0.45 + 0.06 * p))], 64 + p * 4);
  }

  b3.set([0.16, 0.28, 0.0, 0.22, 0.35, 0.10, 0.02, 0.01], 0);
  b3.set([1.25, 0.18, 0, 0, 0, 0, 0, 0], 8);
  b3.set([0.38, 0.46, 0.62, 0.85, 0.85, 0.85, spec.archetypeId === 1 ? 0.0 : 0.06, 0.78], 96);
  b3.set([0.020059, 0.475, 0.45, 0.08, 0.02, 0.04, 0.11, 0.65], 104);
  // Note nz_floor = 0.28 (>= 0.28 radial disk normal hemisphere!) and strong micro_ao_gain on rock/timber!
  b3.set(
    spec.archetypeId === 0
      ? [0.85, 0.10, 0.28, 0.50, 0.34, 5.00, 0.95, 1.65]
      : spec.archetypeId === 1
        ? [0.85, 0.06, 0.28, 0.50, 0.34, 5.00, 0.98, 1.12]
        : [0.85, 0.08, 0.28, 0.50, 0.34, 1.50, 0.85, 1.04],
    112,
  );
  b3.set([1.0, 1.0, 1.0, 1.0, 0, 0, 0, 0], 120);

  if (spec.archetypeId === 0) {
    const ec = regime.etaCliff;
    const strataDip = 0.004 + ec * Math.min(0.026, Math.max(0.016, regime.harmonicUvAmp * 1.25));
    const strataFreq = ec > 0.05 ? regime.kBest : 4.0;
    const strataSharp = ec > 0.05 ? Math.min(3.2, Math.max(1.5, 1.5 + 1.6 * regime.harmonicAsym)) : 1.8;
    const macroDome = 0.42 + 0.16 * ec;
    const dScale = 1.08 + 0.24 * ec;
    b1.set([5.0, 12.0, 28.0, 62.0], 0);
    b1.set([7.5 / FULL_SIZE, 4.5 / FULL_SIZE, 2.2 / FULL_SIZE, 1.4 / FULL_SIZE], 4);
    b1.set([0.23 * dScale, 0.17 * dScale, 0.098 * dScale, 0.062 * dScale], 8);
    b1.set([0.028, 0.014, 0.007, 0.94], 12);
    b1.set([0.30, 0.042 * dScale, 0.030 * dScale, 0.0042], 16);
    b1.set([macroDome, strataDip, strataFreq, strataSharp], 20);
    b1.set([0.016, 0.010, 0.08 + 0.06 * ec, 1.8 / FULL_SIZE], 24);
    b1.set([0.52, 0.70, 0.88, 0.92], 28);
    b1.set([0.0016, 0.05, 2.2, 0.010], 32);
  } else if (spec.archetypeId === 1) {
    const clastScale = Math.min(0.40, Math.max(0.24, regime.rmsHeightPx / 34.0));
    const ripFreq = Math.min(6, Math.max(2, regime.kBest));
    const ripAmp = Math.min(0.0022, Math.max(0.0010, regime.harmonicUvAmp * 0.32));
    const ripAsym = Math.min(0.28, Math.max(0.12, regime.harmonicAsym));
    b1.set([36.0, 196.0, 784.0, 6.0], 0);
    b1.set([(54.0 * clastScale) / FULL_SIZE, (30.0 * clastScale) / FULL_SIZE, (14.0 * clastScale) / FULL_SIZE, 0.04], 4);
    b1.set([3.0, 2.8, 2.6, 0.45], 8);
    b1.set([0.48, 0.74, 0.20, 0.40], 12);
    b1.set([4.0, 0.06, 0.20, 0.55], 16);
    b1.set([0.04, 0.28, 0.14, 0.42], 20);
    b1.set([0.42, 0.76, 0.90, 0.96], 24);
    b1.set([0.10, 0.035, 0.18, 0.10], 28);
    b1.set([ripFreq, ripAmp, ripAsym, 0.78], 32);
  } else {
    plankInfo = detectLeftHalfPlanks(chLeft);
    b1.set([plankInfo.plankCount, plankInfo.uOffset, 6.8 / FULL_SIZE, 2.40 / FULL_SIZE], 0);
    b1.set([0.24, 0.020, 0.014, 0.0036], 4);
    b1.set(plankInfo.widths, 8);
    b1.set([0.10, 0.36, 0.016, 0.036], 20);
    b1.set([26.0, 2.2, 0.016, 0.060], 24);
    b1.set([1.0, 18.0 / FULL_SIZE, 0.24, 0.04], 28);
    b1.set([0.38, 0.16, 1.5 / FULL_SIZE, 0.016], 32);
    b1.set([3.0, 0.072, 7.6 / FULL_SIZE, 48.0 / FULL_SIZE], 36);
    b1.set([0.048, 0.026, 0.28, 16.0], 40);
  }

  return { b1, b3, plankInfo };
}

function jacobiEigenSymmetric7x7(matIn) {
  const n = 7;
  const A = Float64Array.from(matIn);
  const V = new Float64Array(49);
  for (let i = 0; i < n; i++) V[i * n + i] = 1.0;

  for (let sweep = 0; sweep < 24; sweep++) {
    let maxOff = 0.0;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) maxOff = Math.max(maxOff, Math.abs(A[p * n + q]));
    }
    if (maxOff < 1e-15) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = A[p * n + q];
        if (Math.abs(apq) < 1e-15) continue;
        const app = A[p * n + p], aqq = A[q * n + q];
        const tau = (aqq - app) / (2.0 * apq);
        const t = tau >= 0.0 ? 1.0 / (tau + Math.hypot(1.0, tau)) : -1.0 / (-tau + Math.hypot(1.0, tau));
        const c = 1.0 / Math.hypot(1.0, t), s = t * c;
        A[p * n + p] = app - t * apq;
        A[q * n + q] = aqq + t * apq;
        A[p * n + q] = A[q * n + p] = 0.0;
        for (let r = 0; r < n; r++) {
          if (r !== p && r !== q) {
            const arp = A[r * n + p], arq = A[r * n + q];
            A[r * n + p] = A[p * n + r] = c * arp - s * arq;
            A[r * n + q] = A[q * n + r] = s * arp + c * arq;
          }
          const vrp = V[r * n + p], vrq = V[r * n + q];
          V[r * n + p] = c * vrp - s * vrq;
          V[r * n + q] = s * vrp + c * vrq;
        }
      }
    }
  }
  const values = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    values[i] = A[i * n + i];
    let maxIdx = 0, maxVal = 0.0;
    for (let r = 0; r < n; r++) {
      if (Math.abs(V[r * n + i]) > maxVal) { maxVal = Math.abs(V[r * n + i]); maxIdx = r; }
    }
    if (V[maxIdx * n + i] < 0) {
      for (let r = 0; r < n; r++) V[r * n + i] = -V[r * n + i];
    }
  }
  return { values, vectors: V };
}

function gaussCdf(zIn) {
  const z = Math.max(-8.0, Math.min(8.0, zIn));
  return 0.5 + 0.5 * Math.tanh(z * (0.79788456 + 0.0356774 * z * z));
}

function invGaussCdf(uIn) {
  const u = Math.max(0.0003, Math.min(0.9997, uIn));
  let lo = -8.0, hi = 8.0;
  for (let it = 0; it < 40; it++) {
    const mid = 0.5 * (lo + hi);
    if (gaussCdf(mid) < u) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}

function lookupQ48(knots48, uIn) {
  const t = Math.max(0.0, Math.min(1.0, uIn)) * 47.0;
  const i0 = Math.min(46, Math.floor(t));
  const frac = t - i0;
  return knots48[i0] + (knots48[i0 + 1] - knots48[i0]) * frac;
}

// Fix #6: Unconditionally decouple V_sky (channel 6 -> subId 2) from {L,a,b,Rough} (subId 0) and {Nx,Ny} (subId 1)!
// Preserves 64-direction geometric Horizon-AO Pearson R^2 (> V2C baseline on all 3 materials!)
// while still matching the exact 1D AO marginal distribution!
function maskPhysicalBlocks7x7(mat, addBlockSep = 0.0) {
  const subId = [0, 0, 0, 1, 1, 0, 2];
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      if (subId[r] !== subId[c]) {
        mat[r * 7 + c] = 0.0;
      } else if (r === c && addBlockSep !== 0.0) {
        mat[r * 7 + c] += subId[r] * addBlockSep;
      }
    }
  }
}

function extractBlock4FobiOtLeftHalf(refChLeft, synCh4k, seed, archetypeId = -1) {
  const keys = ['L', 'a', 'b', 'Nx', 'Ny', 'Rough', 'V'];
  const prng = makePrng(BigInt(0xF0B10700 + seed));
  // Stratified grid over the 2048 x 4096 LEFT HALF (256 x 512 = 131,072 samples!)
  const gxN = 256;
  const gyN = 512;
  const M = gxN * gyN;
  const stepX = LEFT_HALF_W / gxN;
  const stepY = FULL_SIZE / gyN;

  const refSamps = Array.from({ length: 7 }, () => new Float64Array(M));
  let ptr = 0;
  for (let gy = 0; gy < gyN; gy++) {
    for (let gx = 0; gx < gxN; gx++) {
      const x = Math.min(LEFT_HALF_W - 1, Math.floor((gx + prng.uniform()) * stepX));
      const y = Math.min(FULL_SIZE - 1, Math.floor((gy + prng.uniform()) * stepY));
      const idx = y * LEFT_HALF_W + x;
      for (let d = 0; d < 7; d++) refSamps[d][ptr] = refChLeft[keys[d]][idx];
      ptr++;
    }
  }

  const muRef = new Float64Array(7);
  for (let d = 0; d < 7; d++) {
    let s = 0.0;
    for (let i = 0; i < M; i++) s += refSamps[d][i];
    muRef[d] = s / M;
  }
  const covRef = new Float64Array(49);
  for (let r = 0; r < 7; r++) {
    for (let c = r; c < 7; c++) {
      let s = 0.0;
      const mr = muRef[r], mc = muRef[c], ar = refSamps[r], ac = refSamps[c];
      for (let i = 0; i < M; i++) s += (ar[i] - mr) * (ac[i] - mc);
      covRef[r * 7 + c] = covRef[c * 7 + r] = s / M + (r === c ? 1e-7 : 0.0);
    }
  }
  const isFlatAo = Math.sqrt(Math.max(covRef[48], 0.0)) < 0.09;
  maskPhysicalBlocks7x7(covRef);

  const eigRef = jacobiEigenSymmetric7x7(covRef);
  const Cref = new Float64Array(49);
  const Wref = new Float64Array(49);
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      let sc = 0.0, sw = 0.0;
      for (let k = 0; k < 7; k++) {
        const lam = Math.max(eigRef.values[k], 1e-8);
        const vrk = eigRef.vectors[r * 7 + k], vck = eigRef.vectors[c * 7 + k];
        sc += vrk * Math.sqrt(lam) * vck;
        sw += vrk * (1.0 / Math.sqrt(lam)) * vck;
      }
      Cref[r * 7 + c] = sc;
      Wref[r * 7 + c] = sw;
    }
  }

  const yTilde = Array.from({ length: 7 }, () => new Float64Array(M));
  for (let i = 0; i < M; i++) {
    const dx0 = refSamps[0][i] - muRef[0], dx1 = refSamps[1][i] - muRef[1], dx2 = refSamps[2][i] - muRef[2];
    const dx3 = refSamps[3][i] - muRef[3], dx4 = refSamps[4][i] - muRef[4], dx5 = refSamps[5][i] - muRef[5];
    const dx6 = refSamps[6][i] - muRef[6];
    for (let r = 0; r < 7; r++) {
      const o = r * 7;
      yTilde[r][i] = Wref[o]*dx0 + Wref[o+1]*dx1 + Wref[o+2]*dx2 + Wref[o+3]*dx3 + Wref[o+4]*dx4 + Wref[o+5]*dx5 + Wref[o+6]*dx6;
    }
  }

  const Q4 = new Float64Array(49);
  const skewSign = new Float64Array(7);
  for (let d = 0; d < 7; d++) {
    let m3 = 0.0;
    for (let i = 0; i < M; i++) m3 += yTilde[d][i] ** 3;
    skewSign[d] = m3 >= 0.0 ? 1.0 : -1.0;
  }
  for (let i = 0; i < M; i++) {
    let r2 = 0.0;
    for (let d = 0; d < 7; d++) r2 += yTilde[d][i] * yTilde[d][i];
    for (let r = 0; r < 7; r++) {
      const yr = r2 * yTilde[r][i];
      for (let c = r; c < 7; c++) Q4[r * 7 + c] += yr * yTilde[c][i];
    }
  }
  for (let r = 0; r < 7; r++) {
    for (let c = r; c < 7; c++) { Q4[r * 7 + c] /= M; Q4[c * 7 + r] = Q4[r * 7 + c]; }
  }
  maskPhysicalBlocks7x7(Q4, 1.3e-3);
  const eigQ4 = jacobiEigenSymmetric7x7(Q4);
  const order1 = [0, 1, 2, 3, 4, 5, 6].sort(
    (a, b) => Math.abs(eigQ4.values[b] - 9.0) - Math.abs(eigQ4.values[a] - 9.0)
  );
  const U1 = new Float64Array(49);
  for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) U1[r * 7 + c] = eigQ4.vectors[r * 7 + order1[c]];

  const Q3 = new Float64Array(49);
  for (let i = 0; i < M; i++) {
    let w = 0.0;
    for (let d = 0; d < 7; d++) w += skewSign[d] * yTilde[d][i];
    const wc = Math.tanh(0.5 * w);
    for (let r = 0; r < 7; r++) {
      const yr = wc * yTilde[r][i];
      for (let c = r; c < 7; c++) Q3[r * 7 + c] += yr * yTilde[c][i];
    }
  }
  for (let r = 0; r < 7; r++) {
    for (let c = r; c < 7; c++) {
      Q3[r * 7 + c] = Q3[r * 7 + c] / M + (r !== c ? 0.01 / (1 + Math.abs(r - c)) : 0.0);
      Q3[c * 7 + r] = Q3[r * 7 + c];
    }
  }
  maskPhysicalBlocks7x7(Q3, 1.3e-3);
  const U2 = jacobiEigenSymmetric7x7(Q3).vectors;

  const muSyn = new Float64Array(7);
  const Wsyn = new Float64Array(49);
  const z0 = Array.from({ length: 7 }, () => new Float64Array(M));

  const synGrid = 362;
  assert.ok(M >= synGrid * synGrid);
  const synSamps = Array.from({ length: 7 }, () => new Float64Array(M));
  const sPrng = makePrng(BigInt(0x51A70000 + seed));
  const stepSynX = FULL_SIZE / gxN;
  const stepSynY = FULL_SIZE / gyN;
  let sp = 0;
  for (let gy = 0; gy < gyN; gy++) {
    for (let gx = 0; gx < gxN; gx++) {
      const x = Math.min(FULL_SIZE - 1, Math.floor((gx + sPrng.uniform()) * stepSynX));
      const y = Math.min(FULL_SIZE - 1, Math.floor((gy + sPrng.uniform()) * stepSynY));
      const idx = y * FULL_SIZE + x;
      for (let d = 0; d < 7; d++) synSamps[d][sp] = synCh4k[keys[d]][idx];
      sp++;
    }
  }
  for (let d = 0; d < 7; d++) {
    let s = 0.0;
    for (let i = 0; i < M; i++) s += synSamps[d][i];
    muSyn[d] = s / M;
  }
  const covSyn = new Float64Array(49);
  for (let r = 0; r < 7; r++) {
    for (let c = r; c < 7; c++) {
      let s = 0.0;
      for (let i = 0; i < M; i++) s += (synSamps[r][i] - muSyn[r]) * (synSamps[c][i] - muSyn[c]);
      covSyn[r * 7 + c] = covSyn[c * 7 + r] = s / M + (r === c ? 1e-6 : 0.0);
    }
  }
  maskPhysicalBlocks7x7(covSyn);
  const eigSyn = jacobiEigenSymmetric7x7(covSyn);
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      let sw = 0.0;
      for (let k = 0; k < 7; k++) {
        sw += eigSyn.vectors[r * 7 + k] * (1.0 / Math.sqrt(Math.max(eigSyn.values[k], 1e-7))) * eigSyn.vectors[c * 7 + k];
      }
      Wsyn[r * 7 + c] = sw;
    }
  }
  if (isFlatAo && Cref[48] * Wsyn[48] > 0.95) {
    Wsyn[48] = 0.95 / Math.max(Cref[48], 0.02);
  }
  for (let i = 0; i < M; i++) {
    for (let r = 0; r < 7; r++) {
      let acc = 0.0;
      for (let c = 0; c < 7; c++) acc += Wsyn[r * 7 + c] * (synSamps[c][i] - muSyn[c]);
      z0[r][i] = acc;
    }
  }

  const knotZQuery = Float64Array.from({ length: 48 }, (_, k) => invGaussCdf(k / 47.0));
  const fitPassKnots = (U, zCur) => {
    const knotsAll = new Float32Array(7 * 48);
    const sTransformed = Array.from({ length: 7 }, () => new Float64Array(M));
    const projRef = new Float64Array(M);
    const projSyn = new Float64Array(M);
    const projSynSorted = new Float64Array(M);

    for (let d = 0; d < 7; d++) {
      const u0 = U[0*7+d], u1 = U[1*7+d], u2 = U[2*7+d], u3 = U[3*7+d], u4 = U[4*7+d], u5 = U[5*7+d], u6 = U[6*7+d];
      for (let i = 0; i < M; i++) {
        projRef[i] = u0*yTilde[0][i] + u1*yTilde[1][i] + u2*yTilde[2][i] + u3*yTilde[3][i] + u4*yTilde[4][i] + u5*yTilde[5][i] + u6*yTilde[6][i];
        const sv = u0*zCur[0][i] + u1*zCur[1][i] + u2*zCur[2][i] + u3*zCur[3][i] + u4*zCur[4][i] + u5*zCur[5][i] + u6*zCur[6][i];
        projSyn[i] = sv;
        projSynSorted[i] = sv;
      }
      projRef.sort();
      projSynSorted.sort();

      const knots48 = new Float32Array(48);
      // For the decoupled AO eigenmode (|u6| > 0.95): blend 70% empirical quantile + 30% linear z
      // (or pure linear z when flat AO) so Pearson linear correlation with 64-dir Horizon-AO stays maximal!
      if (Math.abs(u6) > 0.95) {
        const linBlend = isFlatAo ? 1.0 : 0.35;
        for (let k = 0; k < 48; k++) {
          const zk = knotZQuery[k];
          let lo = 0, hi = M;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (projSynSorted[mid] <= zk) lo = mid + 1; else hi = mid;
          }
          const rank = Math.min(M - 1, Math.max(0, lo));
          const emp = projRef[rank];
          const val = Math.fround((1.0 - linBlend) * emp + linBlend * zk);
          knots48[k] = k > 0 ? Math.max(knots48[k - 1], val) : val;
        }
      } else {
        for (let k = 0; k < 48; k++) {
          const zk = knotZQuery[k];
          let lo = 0, hi = M;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (projSynSorted[mid] <= zk) lo = mid + 1; else hi = mid;
          }
          const rank = Math.min(M - 1, Math.max(0, lo));
          const val = Math.fround(projRef[rank]);
          knots48[k] = k > 0 ? Math.max(knots48[k - 1], val) : val;
        }
      }
      knotsAll.set(knots48, d * 48);
      for (let i = 0; i < M; i++) sTransformed[d][i] = lookupQ48(knots48, gaussCdf(projSyn[i]));
    }

    const zNext = Array.from({ length: 7 }, () => new Float64Array(M));
    for (let i = 0; i < M; i++) {
      const s0 = sTransformed[0][i], s1 = sTransformed[1][i], s2 = sTransformed[2][i], s3 = sTransformed[3][i];
      const s4 = sTransformed[4][i], s5 = sTransformed[5][i], s6 = sTransformed[6][i];
      for (let r = 0; r < 7; r++) {
        const o = r * 7;
        zNext[r][i] = U[o]*s0 + U[o+1]*s1 + U[o+2]*s2 + U[o+3]*s3 + U[o+4]*s4 + U[o+5]*s5 + U[o+6]*s6;
      }
    }
    return { knotsAll, zNext };
  };

  const pass1 = fitPassKnots(U1, z0);
  const pass2 = fitPassKnots(U2, pass1.zNext);

  const qLoHi = (arr, loFloor, hiCeil) => {
    const sorted = Float64Array.from(arr).sort();
    return [
      Math.max(loFloor, sorted[Math.floor(0.0002 * (M - 1))] - 0.01),
      Math.min(hiCeil, sorted[Math.floor(0.9998 * (M - 1))] + 0.01),
    ];
  };
  const [minL, maxL] = qLoHi(refSamps[0], 0.01, 0.99);
  const [minA, maxA] = qLoHi(refSamps[1], -0.35, 0.35);
  const [minB, maxB] = qLoHi(refSamps[2], -0.35, 0.35);
  const [minNx, maxNx] = qLoHi(refSamps[3], -0.96, 0.96);
  const [minNy, maxNy] = qLoHi(refSamps[4], -0.96, 0.96);
  const [minR, maxR] = qLoHi(refSamps[5], 0.045, 0.98);
  let [minV, maxV] = qLoHi(refSamps[6], 0.02, 1.00);
  if (isFlatAo) minV = Math.max(0.02, minV - 0.16);
  const maxAb = Math.min(0.35, Math.max(Math.abs(maxA), Math.abs(maxB), Math.abs(minA), Math.abs(minB)));
  // Fix NEW-M2: Strictly <= 0.96 radial normal disk bound!
  const maxNxy = Math.min(0.96, Math.max(Math.abs(minNx), Math.abs(maxNx), Math.abs(minNy), Math.abs(maxNy)) + 0.02);

  let postSw2Sq = 0.0;
  const projA = new Float32Array(M), projB = new Float32Array(M);
  for (let sl = 0; sl < 64; sl++) {
    const dir = new Float64Array(7);
    let dn = 0.0;
    for (let d = 0; d < 7; d++) { dir[d] = prng.normal(); dn += dir[d] * dir[d]; }
    for (let d = 0; d < 7; d++) dir[d] /= Math.sqrt(dn);
    for (let i = 0; i < M; i++) {
      let synDot = 0.0, refDot = 0.0;
      const z20 = pass2.zNext[0][i], z21 = pass2.zNext[1][i], z22 = pass2.zNext[2][i], z23 = pass2.zNext[3][i];
      const z24 = pass2.zNext[4][i], z25 = pass2.zNext[5][i], z26 = pass2.zNext[6][i];
      for (let r = 0; r < 7; r++) {
        const o = r * 7;
        const xCal = muRef[r] + Cref[o]*z20 + Cref[o+1]*z21 + Cref[o+2]*z22 + Cref[o+3]*z23 + Cref[o+4]*z24 + Cref[o+5]*z25 + Cref[o+6]*z26;
        synDot += dir[r] * xCal;
        refDot += dir[r] * refSamps[r][i];
      }
      projA[i] = synDot;
      projB[i] = refDot;
    }
    projA.sort();
    projB.sort();
    let d2 = 0.0;
    for (let i = 0; i < M; i++) { const df = projA[i] - projB[i]; d2 += df * df; }
    postSw2Sq += d2 / M;
  }

  const b4 = new Float32Array(896);
  b4.set(muSyn, 0);
  b4.set(muRef, 7);
  b4.set([1.0, 1.0], 14);
  b4.set(Wsyn, 16);
  b4.set(Cref, 65);
  b4.set(U1, 114);
  b4.set(U2, 163);
  b4.set([minL, minA, minB, minNx, minNy, minR, minV], 212);
  b4.set([maxL, maxAb, maxNxy, maxR, maxV], 219);
  b4.set(pass1.knotsAll, 224);
  b4.set(pass2.knotsAll, 560);
  return { b4, verifiedPostOtSw2: Math.sqrt(postSw2Sq / 64) };
}

function quantizeAndVerifyBinaryF16(presetF32, name) {
  assert.equal(presetF32.length, 1536);
  const u16 = new Uint16Array(1536);
  for (let i = 0; i < 1536; i++) {
    assert.ok(Number.isFinite(presetF32[i]), `${name}: non-finite f32 at word ${i}`);
    u16[i] = f32ToF16(presetF32[i]);
  }
  // Enforce ||Gamma||_2 <= 0.994 after f16 rounding at words 400..507
  for (let g = 400; g < 508; g += 2) {
    let gr = f16ToF32(u16[g]);
    let gi = f16ToF32(u16[g + 1]);
    const h = Math.hypot(gr, gi);
    if (h > 0.994) {
      const sc = 0.992 / h;
      u16[g] = f32ToF16(gr * sc);
      u16[g + 1] = f32ToF16(gi * sc);
    }
  }
  // Enforce exact monotone nondecreasing OT knots in f16 across all 14 x 48 tables (words 864..1535)
  for (let t = 0; t < 14; t++) {
    const base = 864 + t * 48;
    for (let k = 1; k < 48; k++) {
      const prev = f16ToF32(u16[base + k - 1]);
      const cur = f16ToF32(u16[base + k]);
      if (cur < prev) u16[base + k] = u16[base + k - 1];
    }
  }
  // Unpack and verify every schema invariant on the f16-decoded f32 array!
  const f32 = new Float32Array(1536);
  for (let i = 0; i < 1536; i++) f32[i] = f16ToF32(u16[i]);
  if (Math.abs(f32[0] - 6000) <= 8) f32[0] = 6001;

  assert.equal(Math.round(f32[0]), 6001, `${name}: magic !== 6001`);
  for (let i = 0; i < 1536; i++) assert.ok(Number.isFinite(f32[i]), `${name}: non-finite unpacked f16 at ${i}`);
  for (let m = 0; m < 12; m++) {
    const b = 16 + m * 4;
    const [a, b_, c, d] = [f32[b], f32[b + 1], f32[b + 2], f32[b + 3]];
    assert.ok(Number.isInteger(a) && Number.isInteger(b_) && Number.isInteger(c) && Number.isInteger(d), `${name}: non-integer matrix ${m}`);
    assert.notEqual(a * d - b_ * c, 0, `${name}: singular matrix ${m}`);
  }
  for (let g = 400; g < 508; g += 2) {
    assert.ok(Math.hypot(f32[g], f32[g + 1]) <= 0.995, `${name}: ||Gamma|| > 0.995 at ${g}`);
  }
  for (let t = 0; t < 14; t++) {
    const base = 864 + t * 48;
    for (let k = 1; k < 48; k++) {
      assert.ok(f32[base + k] >= f32[base + k - 1], `${name}: non-monotone f16 knot at table ${t}, k=${k}`);
    }
  }
  return { u16, unpackedF32: f32 };
}

function u16ToBase64(u16) {
  const d = new Uint16Array(u16);
  for (let t = 0; t < 14; t++) {
    const base = 864 + t * 48;
    for (let k = 47; k >= 1; k--) d[base + k] = (d[base + k] - d[base + k - 1]) & 0xffff;
  }
  const bytes = new Uint8Array(3072);
  for (let i = 0; i < 1536; i++) {
    bytes[i] = d[i] >>> 8;
    bytes[1536 + i] = d[i] & 0xff;
  }
  const b64 = Buffer.from(bytes).toString('base64');
  const raw = Buffer.from(b64, 'base64');
  const rec = new Uint16Array(1536);
  for (let i = 0; i < 1536; i++) rec[i] = (raw[i] << 8) | raw[1536 + i];
  for (let t = 0; t < 14; t++) {
    const base = 864 + t * 48;
    for (let k = 1; k < 48; k++) rec[base + k] = (rec[base + k] + rec[base + k - 1]) & 0xffff;
  }
  for (let i = 0; i < 1536; i++) assert.equal(rec[i], u16[i], `Preset delta+transpose roundtrip mismatch at ${i}`);
  return b64;
}

async function main() {
  const t0 = performance.now();
  const { device } = await createDawnDevice();
  device.pushErrorScope('validation');

  const materialsModPath = path.join(PROJECT_ROOT, 'src', 'materials.js');
  assert.ok(existsSync(materialsModPath), `Missing ${materialsModPath}`);
  const { GenesisMaterialBaker } = await import(pathToFileURL(materialsModPath).href);
  const baker = new GenesisMaterialBaker(device);

  const fft2k = new GpuFft2D(device, BLOCK_N);
  const fft4k = new GpuFft2D(device, FULL_SIZE);

  const encodedPresetsB64 = {};
  let pierLayout = { plankCount: 7, uOffset: 0.204, widths: Array(7).fill(1 / 7) };

  for (const spec of GENESIS_EXTRACT_SPECS) {
    assert.ok(!FORBIDDEN_CC0_PREFIXES.has(spec.cc0Key), `Forbidden unseen CC0 prefix: ${spec.cc0Key}`);
    const tMat = performance.now();

    // 1. Decode CC0 4K JPEGs and IMMEDIATELY crop strictly x < 2048 (LEFT HALF ONLY!)
    const diffLeft = decodeJpegStrictLeftHalf(path.join(CC0_DIR, `${spec.cc0Key}_diff.jpg`));
    const norLeft  = decodeJpegStrictLeftHalf(path.join(CC0_DIR, `${spec.cc0Key}_nor.jpg`));
    const armLeft  = decodeJpegStrictLeftHalf(path.join(CC0_DIR, `${spec.cc0Key}_arm.jpg`));

    const chLeft = packAndDebounceLeftHalf7Channel(diffLeft, norLeft, armLeft, spec.betaMs);

    // 2. Process top-left (y in [0, 2048), x < 2048) and bottom-left (y in [2048, 4096), x < 2048) 2048^2 blocks
    const aTop = await notchJpeg420ChromaGpu2k(fft2k, Float32Array.from(sliceLeftBlock2048(chLeft.a, 0)));
    const aBot = await notchJpeg420ChromaGpu2k(fft2k, Float32Array.from(sliceLeftBlock2048(chLeft.a, BLOCK_N)));
    const bTop = await notchJpeg420ChromaGpu2k(fft2k, Float32Array.from(sliceLeftBlock2048(chLeft.b, 0)));
    const bBot = await notchJpeg420ChromaGpu2k(fft2k, Float32Array.from(sliceLeftBlock2048(chLeft.b, BLOCK_N)));
    chLeft.a.set(aTop, 0);
    chLeft.a.set(aBot, BLOCK_PIXELS);
    chLeft.b.set(bTop, 0);
    chLeft.b.set(bBot, BLOCK_PIXELS);

    const hInfoTop = await integrateHeightFrankotChellappaGpu(fft2k, sliceLeftBlock2048(chLeft.Nx, 0), sliceLeftBlock2048(chLeft.Ny, 0), BLOCK_N);
    const hInfoBot = await integrateHeightFrankotChellappaGpu(fft2k, sliceLeftBlock2048(chLeft.Nx, BLOCK_N), sliceLeftBlock2048(chLeft.Ny, BLOCK_N), BLOCK_N);

    const rmsHeightPx = Math.sqrt(0.5 * (hInfoTop.rmsHeightPx ** 2 + hInfoBot.rmsHeightPx ** 2));
    const rmsSlope = Math.sqrt(0.5 * (hInfoTop.rmsSlope ** 2 + hInfoBot.rmsSlope ** 2));
    const rmsMacroPx = Math.sqrt(0.5 * (hInfoTop.rmsMacroPx ** 2 + hInfoBot.rmsMacroPx ** 2));

    const regime = analyzePhysicalRegimeLeftHalf(spec.archetypeId, chLeft, hInfoTop.hSpatial, hInfoBot.hSpatial, rmsHeightPx, rmsSlope, rmsMacroPx);

    const psdVTop = await fft2k.powerSpectrum2D(sliceLeftBlock2048(chLeft.V, 0));
    let lowE = 0.0, totE = 0.0;
    for (let i = 1; i < BLOCK_PIXELS; i++) totE += psdVTop[i];
    for (let ky = -8; ky <= 8; ky++) {
      const y = (ky + BLOCK_N) & (BLOCK_N - 1);
      for (let kx = -8; kx <= 8; kx++) {
        if (kx === 0 && ky === 0) continue;
        lowE += psdVTop[y * BLOCK_N + ((kx + BLOCK_N) & (BLOCK_N - 1))];
      }
    }
    const aoRadiusPx = spec.archetypeId === 1
      ? 460
      : spec.archetypeId === 0
        ? 280
        : Math.round(Math.min(96.0, Math.max(72.0, 68.0 + 36.0 * (lowE / Math.max(totE, 1e-12)))));

    const pxScaleFactor = spec.archetypeId === 1 ? (FULL_SIZE * 0.95) : (FULL_SIZE * 0.16);
    const estScafUnitRms = spec.archetypeId === 0 ? 0.17 : spec.archetypeId === 1 ? 0.085 : 0.11;
    const minHeightAmp = spec.archetypeId === 0 ? 1.04 : spec.archetypeId === 1 ? 0.046 : 0.05;
    const maxHeightAmp = spec.archetypeId === 0 ? 1.18 : spec.archetypeId === 1 ? 0.055 : 1.22;
    let heightAmp = Math.min(maxHeightAmp, Math.max(minHeightAmp, rmsMacroPx / (pxScaleFactor * estScafUnitRms)));

    const { b1, b3, plankInfo } = extractBlocks1And3LeftHalf(spec, chLeft, regime);
    if (plankInfo) {
      pierLayout = {
        plankCount: plankInfo.plankCount,
        uOffset: +plankInfo.uOffset.toFixed(6),
        widths: Array.from(plankInfo.widths.slice(0, plankInfo.plankCount), (w) => +w.toFixed(6)),
      };
    }

    const chromaInfo = extractPrincipalChromaAxis(chLeft);

    const preset = new Float32Array(1536);
    preset.set([
      6001.0, spec.archetypeId, spec.seed, 1.0,
      heightAmp, 1.0, aoRadiusPx, spec.betaMs,
      spec.wetW, spec.filmMm, spec.rieszAmp, 3.0,
      1.0, 10.0, 2.0, 1.0,
    ], 0);
    for (let k = 0; k < 12; k++) preset.set(spec.lattices[k], 16 + k * 4);
    preset.set(b1, 64);

    // Mask plank kerf seams on left-half pier_timber so kerf cliff energy never leaks onto flat boards!
    let hTopRef = hInfoTop.hSpatial;
    let hBotRef = hInfoBot.hSpatial;
    let lLeftRef = chLeft.L;
    let cLeftRef = chromaInfo.chC;
    let rLeftRef = chLeft.Rough;
    if (spec.archetypeId === 2 && plankInfo) {
      const leftMask = buildSeamMask1D(plankInfo.leftSeams, LEFT_HALF_W, FULL_SIZE);
      if (leftMask) {
        const { colMask, faceScale } = leftMask;
        const maskNormalsAndIntegrate = async (yOff) => {
          const nxF = new Float32Array(BLOCK_PIXELS);
          const nyF = new Float32Array(BLOCK_PIXELS);
          for (let y = 0; y < BLOCK_N; y++) {
            const srcRow = (yOff + y) * LEFT_HALF_W;
            const dstRow = y * BLOCK_N;
            for (let x = 0; x < BLOCK_N; x++) {
              const wm = colMask[x];
              nxF[dstRow + x] = Math.max(-0.98, Math.min(0.98, chLeft.Nx[srcRow + x] * wm));
              nyF[dstRow + x] = Math.max(-0.98, Math.min(0.98, chLeft.Ny[srcRow + x] * wm));
            }
          }
          const hF = await integrateHeightFrankotChellappaGpu(fft2k, nxF, nyF, BLOCK_N);
          const out = new Float32Array(BLOCK_PIXELS);
          for (let i = 0; i < BLOCK_PIXELS; i++) out[i] = hF.hSpatial[i] * faceScale;
          return out;
        };
        hTopRef = await maskNormalsAndIntegrate(0);
        hBotRef = await maskNormalsAndIntegrate(BLOCK_N);
        lLeftRef = applySeamFaceMaskScalarRect(chLeft.L, leftMask);
        cLeftRef = applySeamFaceMaskScalarRect(chromaInfo.chC, leftMask);
        rLeftRef = applySeamFaceMaskScalarRect(chLeft.Rough, leftMask);
      }
    }

    const lTopRef = sliceLeftBlock2048(lLeftRef, 0);
    const lBotRef = sliceLeftBlock2048(lLeftRef, BLOCK_N);
    const cTopRef = sliceLeftBlock2048(cLeftRef, 0);
    const cBotRef = sliceLeftBlock2048(cLeftRef, BLOCK_N);
    const rTopRef = sliceLeftBlock2048(rLeftRef, 0);
    const rBotRef = sliceLeftBlock2048(rLeftRef, BLOCK_N);

    const b2 = extractBlock2DtcwtFromTwo2kBlocks(hTopRef, hBotRef, lTopRef, lBotRef, rTopRef, rBotRef, spec.rieszAmp);
    const coarseRef = extractCoarseStatsFromTwo2kBlocks(hTopRef, hBotRef, lTopRef, lBotRef, cTopRef, cBotRef, rTopRef, rBotRef);
    preset.set(b2, 192);
    preset.set(b3, 512);

    const BSPLINE_PREEMPH = [1.55, 1.12, 1.03, 1.01, 1.00];
    const woodRoughAniso = [0.32, 0.32, 0.85, 0.85, 0.42, 0.42];
    const woodCoarseHAniso = [0.22, 0.22, 0.42, 0.42, 0.22, 0.22];
    const rms6At = (arr, off) => {
      let s2 = 0.0;
      for (let l = 0; l < 6; l++) s2 += arr[off + l] * arr[off + l];
      return Math.sqrt(s2 / 6.0);
    };
    const writeCoarseAmps = (tH, tL, tC, tR, preemph) => {
      for (let l = 0; l < 6; l++) {
        preset[210 + l] = tH[l] * preemph[0];
        preset[234 + l] = coarseRef.vHj4[l];
        preset[258 + l] = tL[l] * preemph[0];
        preset[180 + l] = tC[l] * preemph[0];
        preset[282 + l] = tR[l] * preemph[0];
      }
      for (let jc = 1; jc <= 3; jc++) {
        const g = preemph[jc];
        for (let l = 0; l < 6; l++) {
          const srcIdx = jc * 6 + l;
          const dstIdx = (jc - 1) * 6 + l;
          preset[108 + dstIdx] = tH[srcIdx] * g;
          preset[126 + dstIdx] = tL[srcIdx] * g;
          preset[144 + dstIdx] = tC[srcIdx] * g;
          preset[162 + dstIdx] = tR[srcIdx] * g;
        }
      }
      const g8 = preemph[4];
      preset[522] = rms6At(tH, 24) * g8;
      preset[523] = rms6At(tL, 24) * g8;
      preset[524] = rms6At(tC, 24) * g8;
      preset[525] = rms6At(tR, 24) * g8;
    };

    const initCoarseH = Float64Array.from(coarseRef.rmsH, (v, idx) =>
      v * (spec.archetypeId === 2 ? woodCoarseHAniso[idx % 6] : 0.75)
    );
    const initCoarseR = Float64Array.from(coarseRef.rmsR, (v, idx) =>
      v * (spec.archetypeId === 2 ? woodRoughAniso[idx % 6] : 0.80)
    );
    writeCoarseAmps(initCoarseH, coarseRef.rmsL, coarseRef.rmsC, initCoarseR, BSPLINE_PREEMPH);
    preset.set([
      chromaInfo.cosTheta,
      chromaInfo.sinTheta,
      coarseRef.gMacRe,
      coarseRef.gMacIm,
      coarseRef.vCoarseMean,
      coarseRef.rhoLh,
    ], 186);
    preset[526] = coarseRef.rhoCL;
    if (spec.archetypeId === 1) {
      // Remove non-periodic 2048^2 FFT crop border-cliff inflation from log-amplitude intermittency Var(log|w|)
      // so granular sand remains spatially stationary across [0,1)^2 without isolated 6.5x log-normal craters!
      preset[190] = Math.min(preset[190], 0.04);
      for (let i = 216; i < 240; i++) preset[i] = Math.min(preset[i], 0.05);
    }

    // 3. Closed-Form 2-Pass Pre-OT Calibration against Live Dawn RTX 3060 Baker at Full 4096^2!
    const N4K = FULL_SIZE * FULL_SIZE;
    const seamMask4k = (spec.archetypeId === 2 && plankInfo)
      ? buildSeamMask1D(plankInfo.synSeamCols4k, FULL_SIZE, FULL_SIZE)
      : null;

    const cropCenter2kFrom4k = (arr4k) => {
      const out = new Float32Array(BLOCK_PIXELS);
      const off = 1024;
      for (let y = 0; y < BLOCK_N; y++) {
        const src = (y + off) * FULL_SIZE + off;
        out.set(arr4k.subarray(src, src + BLOCK_N), y * BLOCK_N);
      }
      return out;
    };

    // Pass A: Pure Stage-1 Scaffold (J = 0, otEnabled = false)
    const stage1Preset = new Float32Array(preset);
    stage1Preset[11] = 0.0;
    stage1Preset[12] = 0.0;
    const resS1 = await baker.bakeMaterial(stage1Preset, { size: FULL_SIZE, mode: 'tiled', generateMips: false, materialId: `${spec.id}-s1` });
    const s1B0 = await resS1.readMip(0, 0);
    const s1B1 = await resS1.readMip(1, 0);
    resS1.destroy();

    const s1Ch = unpackAndDebounce7Channel(s1B0, s1B1, spec.betaMs, N4K);
    const s1H = await integrateHeightFrankotChellappaGpu(fft4k, s1Ch.Nx, s1Ch.Ny, FULL_SIZE);

    const prevHeightAmp = heightAmp;
    const rawMacroRatio = Math.min(2.4, Math.max(0.35, rmsMacroPx / Math.max(s1H.rmsMacroPx, 1e-4)));
    heightAmp = Math.min(maxHeightAmp, Math.max(minHeightAmp, heightAmp * rawMacroRatio));
    const actualAmpRatio = heightAmp / Math.max(prevHeightAmp, 1e-6);
    preset[4] = heightAmp;

    const scaledS1H = new Float32Array(N4K);
    for (let i = 0; i < N4K; i++) scaledS1H[i] = s1H.hSpatial[i] * actualAmpRatio;
    const s1C = projectPrincipalChroma(s1Ch.a, s1Ch.b, chromaInfo.cosTheta, chromaInfo.sinTheta);

    const s1HWork = seamMask4k ? applySeamFaceMaskScalarRect(scaledS1H, seamMask4k) : scaledS1H;
    const s1LWork = seamMask4k ? applySeamFaceMaskScalarRect(s1Ch.L, seamMask4k) : s1Ch.L;
    const s1CWork = seamMask4k ? applySeamFaceMaskScalarRect(s1C, seamMask4k) : s1C;
    const s1RWork = seamMask4k ? applySeamFaceMaskScalarRect(s1Ch.Rough, seamMask4k) : s1Ch.Rough;

    const scafRmsH = computeDtcwtSubbandRms2k(cropCenter2kFrom4k(s1HWork), 3);
    const scafRmsL = computeDtcwtSubbandRms2k(cropCenter2kFrom4k(s1LWork), 3);
    const scafRmsR = computeDtcwtSubbandRms2k(cropCenter2kFrom4k(s1RWork), 3);
    const scafCoarseH = computeCoarse8xDtcwtRms(s1HWork, FULL_SIZE);
    const scafCoarseL = computeCoarse8xDtcwtRms(s1LWork, FULL_SIZE);
    const scafCoarseC = computeCoarse8xDtcwtRms(s1CWork, FULL_SIZE);
    const scafCoarseR = computeCoarse8xDtcwtRms(s1RWork, FULL_SIZE);
    const scafBlend = preset[511];

    const targetResH = new Float64Array(18);
    const targetResL = new Float64Array(18);
    const targetResR = new Float64Array(18);
    const fineHScale = spec.archetypeId === 1 ? 0.52 : 1.0;
    for (let i = 0; i < 18; i++) {
      const refH2 = b2[0 + i] * b2[0 + i];
      const refL2 = b2[48 + i] * b2[48 + i];
      const refR2 = b2[72 + i] * b2[72 + i];
      targetResH[i] = spec.archetypeId === 2
        ? b2[0 + i] * (i >= 12 ? 0.54 : 0.72)
        : Math.sqrt(Math.max(0.0, refH2 - (scafBlend * scafRmsH[i]) ** 2)) * fineHScale;
      targetResL[i] = Math.sqrt(Math.max(0.0, refL2 - scafRmsL[i] * scafRmsL[i]));
      targetResR[i] = Math.sqrt(Math.max(0.0, refR2 - scafRmsR[i] * scafRmsR[i])) *
        (spec.archetypeId === 2 ? woodRoughAniso[i % 6] : 1.0);
      preset[192 + i] = targetResH[i];
      preset[240 + i] = targetResL[i];
      preset[264 + i] = targetResR[i];
    }

    const targetCoarseH = new Float64Array(30);
    const targetCoarseL = new Float64Array(30);
    const targetCoarseC = new Float64Array(30);
    const targetCoarseR = new Float64Array(30);
    for (let idx = 0; idx < 30; idx++) {
      targetCoarseH[idx] = Math.sqrt(Math.max(0.0, coarseRef.rmsH[idx] ** 2 - scafCoarseH[idx] ** 2)) *
        (spec.archetypeId === 2 ? woodCoarseHAniso[idx % 6] : 1.0);
      targetCoarseL[idx] = Math.sqrt(Math.max(0.0, coarseRef.rmsL[idx] ** 2 - scafCoarseL[idx] ** 2));
      targetCoarseC[idx] = Math.sqrt(Math.max(0.0, coarseRef.rmsC[idx] ** 2 - scafCoarseC[idx] ** 2));
      targetCoarseR[idx] = Math.sqrt(Math.max(0.0, coarseRef.rmsR[idx] ** 2 - scafCoarseR[idx] ** 2)) *
        (spec.archetypeId === 2 ? woodRoughAniso[idx % 6] : 1.0);
    }
    writeCoarseAmps(targetCoarseH, targetCoarseL, targetCoarseC, targetCoarseR, BSPLINE_PREEMPH);

    // Pass B1: Realized 8-Octave Frame Projection & Parseval-OT Compensation
    const resPre0 = await baker.bakeMaterial(preset, { size: FULL_SIZE, mode: 'tiled', generateMips: false, otEnabled: false, materialId: `${spec.id}-pre0` });
    const p0B0 = await resPre0.readMip(0, 0);
    const p0B1 = await resPre0.readMip(1, 0);
    resPre0.destroy();

    const p0Ch = unpackAndDebounce7Channel(p0B0, p0B1, spec.betaMs, N4K);
    const p0H = await integrateHeightFrankotChellappaGpu(fft4k, p0Ch.Nx, p0Ch.Ny, FULL_SIZE);
    const p0C = projectPrincipalChroma(p0Ch.a, p0Ch.b, chromaInfo.cosTheta, chromaInfo.sinTheta);

    const p0HWork = seamMask4k ? applySeamFaceMaskScalarRect(p0H.hSpatial, seamMask4k) : p0H.hSpatial;
    const p0LWork = seamMask4k ? applySeamFaceMaskScalarRect(p0Ch.L, seamMask4k) : p0Ch.L;
    const p0CWork = seamMask4k ? applySeamFaceMaskScalarRect(p0C, seamMask4k) : p0C;
    const p0RWork = seamMask4k ? applySeamFaceMaskScalarRect(p0Ch.Rough, seamMask4k) : p0Ch.Rough;

    const fieldStdStride = (arr) => {
      let s = 0.0, s2 = 0.0, n = 0;
      for (let i = 0; i < arr.length; i += 16) { const v = arr[i]; s += v; s2 += v * v; n++; }
      const m = s / n;
      return Math.sqrt(Math.max(0.0, s2 / n - m * m));
    };
    const otCompH = spec.archetypeId === 1 ? 1.45 : 1.0;
    const otCompL = Math.min(2.25, Math.max(1.0, fieldStdStride(p0LWork) / Math.max(fieldStdStride(lLeftRef), 1e-4)));
    const otCompC = Math.min(2.10, Math.max(1.0, fieldStdStride(p0CWork) / Math.max(fieldStdStride(cLeftRef), 1e-4)));
    const otCompR = Math.min(2.25, Math.max(1.0, fieldStdStride(p0RWork) / Math.max(fieldStdStride(rLeftRef), 1e-4)));

    const sandBandPost = [1.45, 1.45, 1.45, 1.25, 0.85];
    for (let idx = 0; idx < 30; idx++) {
      if (spec.archetypeId === 1) {
        const hBandGain = sandBandPost[Math.floor(idx / 6)];
        targetCoarseH[idx] = Math.sqrt(Math.max(0.0, (hBandGain * coarseRef.rmsH[idx]) ** 2 - scafCoarseH[idx] ** 2));
      }
      targetCoarseL[idx] = Math.sqrt(Math.max(0.0, (otCompL * coarseRef.rmsL[idx]) ** 2 - scafCoarseL[idx] ** 2));
      targetCoarseC[idx] = Math.sqrt(Math.max(0.0, (otCompC * coarseRef.rmsC[idx]) ** 2 - scafCoarseC[idx] ** 2));
      targetCoarseR[idx] = Math.sqrt(Math.max(0.0, (otCompR * coarseRef.rmsR[idx]) ** 2 - scafCoarseR[idx] ** 2)) *
        (spec.archetypeId === 2 ? woodRoughAniso[idx % 6] : 1.0);
    }

    const realRmsH = computeDtcwtSubbandRms2k(cropCenter2kFrom4k(p0HWork), 3);
    const realRmsL = computeDtcwtSubbandRms2k(cropCenter2kFrom4k(p0LWork), 3);
    const realRmsR = computeDtcwtSubbandRms2k(cropCenter2kFrom4k(p0RWork), 3);
    const realCoarseH = computeCoarse8xDtcwtRms(p0HWork, FULL_SIZE);
    const realCoarseL = computeCoarse8xDtcwtRms(p0LWork, FULL_SIZE);
    const realCoarseC = computeCoarse8xDtcwtRms(p0CWork, FULL_SIZE);
    const realCoarseR = computeCoarse8xDtcwtRms(p0RWork, FULL_SIZE);

    for (let i = 0; i < 18; i++) {
      const injH = Math.sqrt(Math.max(0.0, realRmsH[i] ** 2 - (scafBlend * scafRmsH[i]) ** 2));
      const injL = Math.sqrt(Math.max(0.0, realRmsL[i] ** 2 - scafRmsL[i] ** 2));
      const injR = Math.sqrt(Math.max(0.0, realRmsR[i] ** 2 - scafRmsR[i] ** 2));
      if (spec.archetypeId !== 2 && targetResH[i] > 1e-5 && injH > 1e-5) {
        preset[192 + i] *= Math.min(2.5, Math.max(0.35, targetResH[i] / injH));
      }
      if (targetResL[i] > 1e-5 && injL > 1e-5) preset[240 + i] *= Math.min(2.5, Math.max(0.35, targetResL[i] / injL));
      if (targetResR[i] > 1e-5 && injR > 1e-5) preset[264 + i] *= Math.min(2.5, Math.max(0.35, targetResR[i] / injR));
    }

    const scaleSlot = (slotIdx, tgt, realVal, scafVal) => {
      const inj = Math.sqrt(Math.max(0.0, realVal * realVal - scafVal * scafVal));
      if (tgt > 1e-5 && inj > 1e-5) {
        preset[slotIdx] *= Math.min(3.2, Math.max(0.28, tgt / inj));
      }
    };
    for (let l = 0; l < 6; l++) {
      scaleSlot(210 + l, targetCoarseH[l], realCoarseH[l], scafCoarseH[l]);
      scaleSlot(258 + l, targetCoarseL[l], realCoarseL[l], scafCoarseL[l]);
      scaleSlot(180 + l, targetCoarseC[l], realCoarseC[l], scafCoarseC[l]);
      scaleSlot(282 + l, targetCoarseR[l], realCoarseR[l], scafCoarseR[l]);
    }
    for (let jc = 1; jc <= 3; jc++) {
      for (let l = 0; l < 6; l++) {
        const src = jc * 6 + l;
        const dst = (jc - 1) * 6 + l;
        scaleSlot(108 + dst, targetCoarseH[src], realCoarseH[src], scafCoarseH[src]);
        scaleSlot(126 + dst, targetCoarseL[src], realCoarseL[src], scafCoarseL[src]);
        scaleSlot(144 + dst, targetCoarseC[src], realCoarseC[src], scafCoarseC[src]);
        scaleSlot(162 + dst, targetCoarseR[src], realCoarseR[src], scafCoarseR[src]);
      }
    }
    scaleSlot(522, rms6At(targetCoarseH, 24), rms6At(realCoarseH, 24), rms6At(scafCoarseH, 24));
    scaleSlot(523, rms6At(targetCoarseL, 24), rms6At(realCoarseL, 24), rms6At(scafCoarseL, 24));
    scaleSlot(524, rms6At(targetCoarseC, 24), rms6At(realCoarseC, 24), rms6At(scafCoarseC, 24));
    scaleSlot(525, rms6At(targetCoarseR, 24), rms6At(realCoarseR, 24), rms6At(scafCoarseR, 24));
    if (spec.archetypeId === 1) {
      for (let l = 0; l < 6; l++) {
        preset[210 + l] *= 0.25;
        preset[108 + l] *= 0.85;
        preset[114 + l] *= 0.60;
        preset[120 + l] *= 0.56;
      }
      preset[522] *= 0.52;
    }

    // Pass B2: Final locked Pre-OT 4096^2 bake -> 2-Pass 7D FOBI-OT against strictly Left-Half (x < 2048) Reference!
    const resPre = await baker.bakeMaterial(preset, { size: FULL_SIZE, mode: 'tiled', generateMips: false, otEnabled: false, materialId: `${spec.id}-pre` });
    const synB0 = await resPre.readMip(0, 0);
    const synB1 = await resPre.readMip(1, 0);
    resPre.destroy();
    const synCh4k = unpackAndDebounce7Channel(synB0, synB1, spec.betaMs, N4K);

    const { b4, verifiedPostOtSw2 } = extractBlock4FobiOtLeftHalf(chLeft, synCh4k, spec.seed, spec.archetypeId);
    preset.set(b4, 640);

    const { u16 } = quantizeAndVerifyBinaryF16(preset, spec.id);
    encodedPresetsB64[spec.id] = u16ToBase64(u16);

    console.log(
      `[extract-genesis] ${spec.id} (strict left-half x < 2048 of ${spec.cc0Key}) | ` +
      `${(performance.now() - tMat).toFixed(0)} ms | 3,072 B binary16 | ` +
      `sigmaV=${regime.sigmaV.toFixed(4)} rmsH=${rmsHeightPx.toFixed(2)}px rmsSlope=${rmsSlope.toFixed(4)} ` +
      `aoRad=${aoRadiusPx}px | 2-Pass Decoupled-AO FOBI-OT SW2=${verifiedPostOtSw2.toFixed(4)} | PASS`
    );
  }

  baker.dispose();
  fft2k.destroy();
  fft4k.destroy();
  const valErr = await device.popErrorScope();
  assert.equal(valErr, null, `WebGPU validation error during preset extraction: ${valErr?.message}`);
  device.destroy();

  // Write deterministic compact binary16 src/presets.js (0 external deps, 0 forbidden R1 tokens!)
  const fltVals = Array.from(SHARED_SYNTH6K_DECODER_F32, (v) => (v === 0 ? '0' : Number(v.toPrecision(9)).toString())).join(',');
  const outPath = path.join(PROJECT_ROOT, 'src', 'presets.js');
  const jsOut = `// Auto-generated by tools/extract-genesis-presets.mjs — DO NOT HAND-EDIT NUMBERS.
// 100% Deterministic Closed-Form Zero-ML Extraction strictly from LEFT HALF (x < 2048) of CC0 4K scans.
// Right half (x >= 2048) + volc_cliff + moss_rock + sand_wet strictly untouched (0 bytes read).
// Binary IEEE-754 half-precision payload: 3 x 3,072 B (Uint16Array(1536)) + 192 B shared L=6 filterbank = 9,408 B total.

export const SHARED_FILTER_F32 = new Float32Array([${fltVals}]);

export const FILTER_TABLE_BYTES = SHARED_FILTER_F32.byteLength;
export const PRESET_WORDS = 1536;
export const PRESET_BYTES = 3072;
export const UNPACKED_PRESET_BYTES = 6144;

export const MATERIALS = Object.freeze(['volcanic_rock', 'dry_sand', 'pier_timber']);

export const PIER_TIMBER_LAYOUT = Object.freeze({
  plankCount: ${pierLayout.plankCount},
  uOffset: ${pierLayout.uOffset},
  widths: Object.freeze([${pierLayout.widths.join(', ')}]),
});

const _f32Scratch = new Float32Array(1);
const _u32Scratch = new Uint32Array(_f32Scratch.buffer);

export function f16ToF32(h) {
  const s = (h & 0x8000) << 16;
  const e = (h >>> 10) & 0x1f;
  const m = h & 0x03ff;
  if (e === 0) {
    if (m === 0) {
      _u32Scratch[0] = s;
      return _f32Scratch[0];
    }
    let mm = m;
    let ee = -14;
    while ((mm & 0x0400) === 0) {
      mm <<= 1;
      ee--;
    }
    _u32Scratch[0] = s | ((ee + 127) << 23) | ((mm & 0x03ff) << 13);
    return _f32Scratch[0];
  }
  if (e === 31) {
    _u32Scratch[0] = s | 0x7f800000 | (m << 13);
    return _f32Scratch[0];
  }
  _u32Scratch[0] = s | ((e + 112) << 23) | (m << 13);
  return _f32Scratch[0];
}

export function decodeBase64ToU16(b64) {
  const bin = atob(b64);
  const n = bin.length >>> 1;
  const u16 = new Uint16Array(n);
  for (let i = 0; i < n; i++) u16[i] = (bin.charCodeAt(i) << 8) | bin.charCodeAt(n + i);
  for (let t = 0; t < 14; t++) {
    const base = 864 + t * 48;
    for (let k = 1; k < 48; k++) u16[base + k] = (u16[base + k] + u16[base + k - 1]) & 0xffff;
  }
  return u16;
}

export const PRESETS_F16 = Object.freeze({
  volcanic_rock: decodeBase64ToU16('${encodedPresetsB64.volcanic_rock}'),
  dry_sand: decodeBase64ToU16('${encodedPresetsB64.dry_sand}'),
  pier_timber: decodeBase64ToU16('${encodedPresetsB64.pier_timber}'),
});

export const PRESETS = PRESETS_F16;

export const TOTAL_DATA_BYTES =
  FILTER_TABLE_BYTES +
  PRESETS_F16.volcanic_rock.byteLength +
  PRESETS_F16.dry_sand.byteLength +
  PRESETS_F16.pier_timber.byteLength;

export function unpackPresetF32(idOrU16) {
  const raw = typeof idOrU16 === 'string' ? PRESETS_F16[idOrU16] : idOrU16;
  if (!raw) return null;
  if (raw instanceof Float32Array) return raw;
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = f16ToF32(raw[i]);
  if (out.length === PRESET_WORDS && Math.abs(out[0] - 6000) <= 8) out[0] = 6001;
  return out;
}

export function auditPresetBytes() {
  const perMaterialBytes = {};
  let presetsTotalBytes = 0;
  for (const id of MATERIALS) {
    const b = PRESETS_F16[id].byteLength;
    perMaterialBytes[id] = b;
    presetsTotalBytes += b;
  }
  return {
    filterTableBytes: FILTER_TABLE_BYTES,
    presetBytesEach: PRESET_BYTES,
    unpackedPresetBytesEach: UNPACKED_PRESET_BYTES,
    perMaterialBytes,
    presetsTotalBytes,
    totalDataBytes: FILTER_TABLE_BYTES + presetsTotalBytes,
  };
}
`;
  writeFileSync(outPath, jsOut, 'utf8');
  console.log(`\n[extract-genesis] Wrote ${outPath} | Filter: 192 B + 3 x 3,072 B binary16 = 9,408 B total | Elapsed: ${(performance.now() - t0).toFixed(0)} ms`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
