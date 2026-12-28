// Synth-6K v6.6 Procedural Micro-Detail SDK & CPU Reference (src/s6k-micro-detail.js)
// - 100% browser-safe & Node-safe ES module (zero Node built-ins or globals)
// - Bit-exact shared math & ABI contract with `shaders/s6k/s6k_micro_detail_lib.slang`
// - Pure JS AUTO inference (strictly outMean[3] < 0.25 -> GLAZE, else GRANULAR; no harmonic heuristic)
// - Uniform packer (`Float32Array(8)`), WGSL library accessor, and CPU reference evaluators

import { decodeS6k } from './s6k-codec.js';
import { S6K_MICRO_DETAIL_WGSL } from './s6k-micro-detail-wgsl.js';
import { W } from './s6k-schema.js';

export const S6K_MICRO_DETAIL_MODE = Object.freeze({
  OFF: 0,
  GRANULAR: 1,
  FIBROUS: 2,
  GLAZE: 3,
});

export const S6K_MICRO_DETAIL_DEFAULTS = Object.freeze({
  OFF: Object.freeze({
    mode: 0,
    strength: 0,
    normalScale: 0,
    roughScale: 0,
    albedoScale: 0,
    anisoRatio: 1,
    anisoAngleRad: 0,
    fadeStartMag: 4,
  }),
  GRANULAR: Object.freeze({
    mode: 1,
    strength: 1.0,
    normalScale: 0.35,
    roughScale: 0.05,
    albedoScale: 0,
    anisoRatio: 1,
    anisoAngleRad: 0,
    fadeStartMag: 4,
  }),
  FIBROUS: Object.freeze({
    mode: 2,
    strength: 1.0,
    normalScale: 0.30,
    roughScale: 0.04,
    albedoScale: 0,
    anisoRatio: 4,
    anisoAngleRad: 0,
    fadeStartMag: 4,
  }),
  GLAZE: Object.freeze({
    mode: 3,
    strength: 1.0,
    normalScale: 0.05,
    roughScale: 0.01,
    albedoScale: 0,
    anisoRatio: 1,
    anisoAngleRad: 0,
    fadeStartMag: 4,
  }),
});

const MODE_KEYS = ['OFF', 'GRANULAR', 'FIBROUS', 'GLAZE'];
const HALF_PI = Math.PI * 0.5;
const QUARTER_PI = 0.78539816;
const SQRT2_SCALE = 1.41421356;

// Locked 16-entry unit-circle gradient LUT matching `shaders/s6k/s6k_micro_detail_lib.slang` verbatim
const C0 = 1.0;
const C1 = 0.92387953;
const C2 = 0.70710678;
const C3 = 0.38268343;
const GRAD_LUT_X = new Float32Array([
  C0, C1, C2, C3, 0.0, -C3, -C2, -C1,
  -C0, -C1, -C2, -C3, 0.0, C3, C2, C1,
]);
const GRAD_LUT_Y = new Float32Array([
  0.0, C3, C2, C1, C0, C1, C2, C3,
  0.0, -C3, -C2, -C1, -C0, -C1, -C2, -C3,
]);

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0.0 : 1.0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function pmod(a, m) {
  const r = a % m;
  return r < 0 ? r + m : r;
}

function resolveModeInput(modeInput, allowAuto = false) {
  if (modeInput === undefined || modeInput === null) return null;
  if (typeof modeInput === 'string') {
    const s = modeInput.trim().toLowerCase();
    if (allowAuto && s === 'auto') return 'auto';
    if (s === 'off' || s === '0') return S6K_MICRO_DETAIL_MODE.OFF;
    if (s === 'granular' || s === '1') return S6K_MICRO_DETAIL_MODE.GRANULAR;
    if (s === 'fibrous' || s === '2') return S6K_MICRO_DETAIL_MODE.FIBROUS;
    if (s === 'glaze' || s === '3') return S6K_MICRO_DETAIL_MODE.GLAZE;
    throw new RangeError(`[synth-6k/micro-detail] Unknown micro-detail mode: "${modeInput}"`);
  }
  if (typeof modeInput === 'number' && Number.isFinite(modeInput)) {
    const m = Math.round(modeInput);
    if (m >= 0 && m <= 3) return m;
    throw new RangeError(`[synth-6k/micro-detail] Invalid numeric micro-detail mode: ${modeInput} (expected 0..3)`);
  }
  throw new TypeError(`[synth-6k/micro-detail] Invalid micro-detail mode type: ${typeof modeInput}`);
}

function snapAnisoRatio(r) {
  if (!Number.isFinite(r) || r < 1.5) return 1;
  if (r < 3.0) return 2;
  if (r < 6.0) return 4;
  return 8;
}

function snapAnisoAngleRad(rad) {
  if (!Number.isFinite(rad)) return 0;
  const a = ((rad % Math.PI) + Math.PI) % Math.PI;
  return (a >= Math.PI * 0.25 && a < Math.PI * 0.75) ? HALF_PI : 0;
}

function normalizeParams(base, overrides = null) {
  const src = overrides && typeof overrides === 'object' ? overrides : {};
  const modeVal = src.mode !== undefined && src.mode !== null && src.mode !== 'auto'
    ? resolveModeInput(src.mode, false)
    : base.mode;
  const modeKey = MODE_KEYS[modeVal] ?? 'OFF';
  const def = S6K_MICRO_DETAIL_DEFAULTS[modeKey];
  const ref = base ?? def;

  const strengthRaw = src.strength !== undefined ? src.strength : ref.strength;
  const normalRaw = src.normalScale !== undefined ? src.normalScale : ref.normalScale;
  const roughRaw = src.roughScale !== undefined ? src.roughScale : ref.roughScale;
  const ratioRaw = src.anisoRatio !== undefined ? src.anisoRatio : ref.anisoRatio;
  const angleRaw = src.anisoAngleRad !== undefined ? src.anisoAngleRad : ref.anisoAngleRad;
  const fadeRaw = src.fadeStartMag !== undefined ? src.fadeStartMag : ref.fadeStartMag;

  return {
    mode: modeVal,
    strength: Number.isFinite(strengthRaw) ? clamp(Number(strengthRaw), 0.0, 2.0) : def.strength,
    normalScale: Number.isFinite(normalRaw) ? Math.max(0.0, Number(normalRaw)) : def.normalScale,
    roughScale: Number.isFinite(roughRaw) ? Math.max(0.0, Number(roughRaw)) : def.roughScale,
    albedoScale: 0,
    anisoRatio: snapAnisoRatio(Number(ratioRaw)),
    anisoAngleRad: snapAnisoAngleRad(Number(angleRaw)),
    fadeStartMag: Math.max(4.0, Number.isFinite(fadeRaw) ? Number(fadeRaw) : def.fadeStartMag),
  };
}

function extractMeanRoughness(decodedOrMeta) {
  if (decodedOrMeta === null || decodedOrMeta === undefined) return null;
  if (typeof decodedOrMeta === 'number') {
    return Number.isFinite(decodedOrMeta) ? decodedOrMeta : null;
  }
  if (decodedOrMeta instanceof Float32Array) {
    const v = decodedOrMeta.length > W.MEAN_RGH ? decodedOrMeta[W.MEAN_RGH] : NaN;
    return Number.isFinite(v) ? v : null;
  }
  if (decodedOrMeta instanceof Uint8Array || decodedOrMeta instanceof ArrayBuffer || ArrayBuffer.isView(decodedOrMeta)) {
    const decoded = decodeS6k(decodedOrMeta);
    return extractMeanRoughness(decoded);
  }
  if (typeof decodedOrMeta !== 'object') return null;

  const ntcbMean = decodedOrMeta.sections?.NTCB?.outMean;
  if (ntcbMean && ntcbMean.length > 3 && Number.isFinite(ntcbMean[3])) {
    return ntcbMean[3];
  }
  const ncapMean = decodedOrMeta.sections?.NCAP?.outMean;
  if (ncapMean && ncapMean.length > 3 && Number.isFinite(ncapMean[3])) {
    return ncapMean[3];
  }
  const directOutMean = decodedOrMeta.outMean;
  if (directOutMean && directOutMean.length > 3 && Number.isFinite(directOutMean[3])) {
    return directOutMean[3];
  }
  const core = decodedOrMeta.coreF32;
  if (core && core.length > W.MEAN_RGH && Number.isFinite(core[W.MEAN_RGH])) {
    return core[W.MEAN_RGH];
  }
  for (const k of ['meanRough', 'meanRoughness', 'roughness']) {
    const v = decodedOrMeta[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

/**
 * Infer deterministic procedural micro-detail parameters for a decoded `.s6k` preset or metadata object.
 *
 * AUTO policy (intentionally simple & harmonic-free):
 *  - `outMean[3] < 0.25` -> `GLAZE`
 *  - otherwise           -> `GRANULAR`
 *
 * Explicit `opts.mode` (`'off' | 'granular' | 'fibrous' | 'glaze'` or `0..3`) overrides AUTO.
 * `albedoScale` is always locked to `0`.
 */
export function inferMicroDetailParams(decodedOrMeta = null, opts = null) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const explicitMode = resolveModeInput(o.mode, true);

  let mode;
  if (explicitMode !== null && explicitMode !== 'auto') {
    mode = explicitMode;
  } else {
    const meanRough = extractMeanRoughness(decodedOrMeta);
    mode = (meanRough !== null && meanRough < 0.25)
      ? S6K_MICRO_DETAIL_MODE.GLAZE
      : S6K_MICRO_DETAIL_MODE.GRANULAR;
  }

  const base = S6K_MICRO_DETAIL_DEFAULTS[MODE_KEYS[mode]] ?? S6K_MICRO_DETAIL_DEFAULTS.GRANULAR;
  return normalizeParams(base, { ...o, mode });
}

/**
 * Pack micro-detail parameters into an 8-float (32-byte) uniform matching the WGSL ABI:
 *  - `params0` (`[0..3]`): `(mode, strength, normalScale, roughScale)`
 *  - `params1` (`[4..7]`): `(0.0, anisoRatio in {1,2,4,8}, anisoAngleRad in {0, PI/2}, fadeStartMag >= 4.0)`
 */
export function packMicroDetailUniform(params = null, out = null, byteOffset = 0) {
  let resolved;
  if (params === null || params === undefined) {
    resolved = S6K_MICRO_DETAIL_DEFAULTS.OFF;
  } else if (typeof params === 'string' || typeof params === 'number') {
    const m = resolveModeInput(params, false);
    resolved = S6K_MICRO_DETAIL_DEFAULTS[MODE_KEYS[m]];
  } else {
    const m = params.mode !== undefined && params.mode !== null
      ? resolveModeInput(params.mode, false)
      : S6K_MICRO_DETAIL_MODE.OFF;
    const base = S6K_MICRO_DETAIL_DEFAULTS[MODE_KEYS[m]] ?? S6K_MICRO_DETAIL_DEFAULTS.OFF;
    resolved = normalizeParams(base, { ...params, mode: m });
  }

  const off = byteOffset | 0;
  if (off < 0 || (off & 3) !== 0) {
    throw new RangeError(`[synth-6k/micro-detail] byteOffset must be a non-negative multiple of 4, got ${byteOffset}`);
  }

  let view;
  if (out === null || out === undefined) {
    view = new Float32Array(8);
  } else if (out instanceof Float32Array && off === 0 && out.length === 8) {
    view = out;
  } else if (out instanceof ArrayBuffer) {
    if (off + 32 > out.byteLength) {
      throw new RangeError(`[synth-6k/micro-detail] Output ArrayBuffer too small (${out.byteLength} B for offset ${off} + 32 B)`);
    }
    view = new Float32Array(out, off, 8);
  } else if (ArrayBuffer.isView(out)) {
    if (off + 32 > out.byteLength) {
      throw new RangeError(`[synth-6k/micro-detail] Output buffer view too small (${out.byteLength} B for offset ${off} + 32 B)`);
    }
    view = new Float32Array(out.buffer, out.byteOffset + off, 8);
  } else {
    throw new TypeError('[synth-6k/micro-detail] out must be a Float32Array, ArrayBuffer, or ArrayBufferView');
  }

  view[0] = resolved.mode;
  view[1] = resolved.strength;
  view[2] = resolved.normalScale;
  view[3] = resolved.roughScale;
  view[4] = 0.0; // albedoScale strictly locked to 0.0
  view[5] = resolved.anisoRatio;
  view[6] = resolved.anisoAngleRad;
  view[7] = resolved.fadeStartMag;
  return view;
}

/** Return the Slang-compiled WGSL micro-detail shader library source string. */
export function getMicroDetailWgsl() {
  return S6K_MICRO_DETAIL_WGSL;
}

// -----------------------------------------------------------------------------
// CPU Reference Implementation (bit-exact match with s6k_micro_detail_lib.slang)
// -----------------------------------------------------------------------------
function unpackParamsPair(params0OrUniform, params1Opt = null) {
  if (params1Opt !== null && params1Opt !== undefined) {
    return [params0OrUniform, params1Opt];
  }
  if (params0OrUniform instanceof Float32Array || Array.isArray(params0OrUniform)) {
    if (params0OrUniform.length >= 8) {
      return [
        [params0OrUniform[0], params0OrUniform[1], params0OrUniform[2], params0OrUniform[3]],
        [params0OrUniform[4], params0OrUniform[5], params0OrUniform[6], params0OrUniform[7]],
      ];
    }
  }
  const u = packMicroDetailUniform(params0OrUniform);
  return [
    [u[0], u[1], u[2], u[3]],
    [u[4], u[5], u[6], u[7]],
  ];
}

function resolveAnisoShifts(mode, params1) {
  const r = params1[1];
  const rShift = mode === S6K_MICRO_DETAIL_MODE.FIBROUS
    ? (r >= 6.0 ? 3 : r >= 3.0 ? 2 : r >= 1.5 ? 1 : 0)
    : 0;
  const horiz = params1[2] < QUARTER_PI;
  const rShiftX = horiz ? rShift : 0;
  const rShiftY = horiz ? 0 : rShift;
  return {
    rShift,
    horiz,
    rShiftX,
    rShiftY,
    rx: 1 << rShiftX,
    ry: 1 << rShiftY,
  };
}

function sigmaMax2x2(ax, ay, bx, by) {
  const g00 = ax * ax + ay * ay;
  const g11 = bx * bx + by * by;
  const g01 = ax * bx + ay * by;
  const trace = g00 + g11;
  const diff = g00 - g11;
  const disc = Math.sqrt(Math.max(0.0, diff * diff + 4.0 * g01 * g01));
  const lambdaMax = 0.5 * (trace + disc);
  const sigmaMax = Math.sqrt(Math.max(0.0, lambdaMax));
  const det = ax * by - ay * bx;
  return { sigmaMax, trace, det };
}

function mdHash3(x, y, z) {
  let h = (
    Math.imul(x >>> 0, 374761393)
    + Math.imul(y >>> 0, 668265263)
    + Math.imul(z >>> 0, 2246822519)
    + 3266489917
  ) >>> 0;
  h = Math.imul((h ^ (h >>> 13)) >>> 0, 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function stepAxis(cTex, fTex, bakedDim, isClamp, sh) {
  const cIn = isClamp ? (cTex | 0) : pmod(cTex | 0, bakedDim);
  if (sh >= 0) {
    const scale = 1 << sh;
    const fScaled = fTex * scale;
    const iSub = Math.floor(fScaled);
    return {
      cell: ((cIn << sh) + iSub) | 0,
      frac: fScaled - iSub,
      period: Math.max((bakedDim << sh) >>> 0, 1) >>> 0,
    };
  }
  const k = -sh;
  const div = 1 << k;
  const rem = ((cIn & (div - 1)) + fTex) / div;
  const iAdd = Math.floor(rem);
  const period = Math.max(bakedDim >>> k, 1) >>> 0;
  return {
    cell: ((cIn >> k) + iAdd) | 0,
    frac: rem - iAdd,
    period,
  };
}

function evalGradNoiseBandCpu(cTexX, cTexY, fTexX, fTexY, bakedW, bakedH, isClamp, seed, j, rShiftX, rShiftY) {
  const sx = stepAxis(cTexX, fTexX, bakedW, isClamp, j - rShiftX);
  const sy = stepAxis(cTexY, fTexY, bakedH, isClamp, j - rShiftY);

  const x0 = isClamp ? (sx.cell >>> 0) : (pmod(sx.cell, sx.period) >>> 0);
  const x1 = isClamp ? ((sx.cell + 1) >>> 0) : (pmod(sx.cell + 1, sx.period) >>> 0);
  const y0 = isClamp ? (sy.cell >>> 0) : (pmod(sy.cell, sy.period) >>> 0);
  const y1 = isClamp ? ((sy.cell + 1) >>> 0) : (pmod(sy.cell + 1, sy.period) >>> 0);

  const bandSeed = ((seed >>> 0) ^ Math.imul((j + 1) >>> 0, 2654435761)) >>> 0;

  const idx00 = mdHash3(x0, y0, bandSeed) & 15;
  const idx10 = mdHash3(x1, y0, bandSeed) & 15;
  const idx01 = mdHash3(x0, y1, bandSeed) & 15;
  const idx11 = mdHash3(x1, y1, bandSeed) & 15;

  const gx00 = GRAD_LUT_X[idx00];
  const gy00 = GRAD_LUT_Y[idx00];
  const gx10 = GRAD_LUT_X[idx10];
  const gy10 = GRAD_LUT_Y[idx10];
  const gx01 = GRAD_LUT_X[idx01];
  const gy01 = GRAD_LUT_Y[idx01];
  const gx11 = GRAD_LUT_X[idx11];
  const gy11 = GRAD_LUT_Y[idx11];

  const fx = sx.frac;
  const fy = sy.frac;

  const n00 = gx00 * fx + gy00 * fy;
  const n10 = gx10 * (fx - 1.0) + gy10 * fy;
  const n01 = gx01 * fx + gy01 * (fy - 1.0);
  const n11 = gx11 * (fx - 1.0) + gy11 * (fy - 1.0);

  const ux = fx * fx * fx * (fx * (6.0 * fx - 15.0) + 10.0);
  const uy = fy * fy * fy * (fy * (6.0 * fy - 15.0) + 10.0);
  const dux = 30.0 * fx * fx * (fx - 1.0) * (fx - 1.0);
  const duy = 30.0 * fy * fy * (fy - 1.0) * (fy - 1.0);

  const b = n10 - n00;
  const c = n01 - n00;
  const d = n00 - n10 - n01 + n11;

  const val = (n00 + b * ux + c * uy + d * ux * uy) * SQRT2_SCALE;
  const dvx = (
    gx00 + (gx10 - gx00) * ux + (gx01 - gx00) * uy
    + (gx00 - gx10 - gx01 + gx11) * ux * uy
    + dux * (b + d * uy)
  ) * SQRT2_SCALE;
  const dvy = (
    gy00 + (gy10 - gy00) * ux + (gy01 - gy00) * uy
    + (gy00 - gy10 - gy01 + gy11) * ux * uy
    + duy * (c + d * ux)
  ) * SQRT2_SCALE;

  return { val, dvx, dvy };
}

/**
 * CPU mirror of WGSL `s6k_micro_detail_footprint(a, b, params0, params1) -> vec4f(M, rhoJ, rhoAJ, gate)`.
 * `a = dTexel/dx`, `b = dTexel/dy`.
 */
export function evalMicroDetailFootprintCpu(a, b, params0OrUniform, params1Opt = null) {
  const [params0, params1] = unpackParamsPair(params0OrUniform, params1Opt);
  const ax = a[0];
  const ay = a[1];
  const bx = b[0];
  const by = b[1];

  const mode = Math.round(params0[0]) | 0;
  const strength = params0[1];
  const fadeStart = Math.max(params1[3], 4.0);

  const jInfo = sigmaMax2x2(ax, ay, bx, by);
  const rhoJ = jInfo.sigmaMax;
  const { rx, ry } = resolveAnisoShifts(mode, params1);
  const rhoAJ = sigmaMax2x2(ax / rx, ay / ry, bx / rx, by / ry).sigmaMax;

  const validFootprint = (rhoJ > 1e-5) && (jInfo.trace > 1e-10) && (Math.abs(jInfo.det) > 1e-4 * jInfo.trace);
  const M = validFootprint ? (1.0 / Math.max(rhoJ, 1e-5)) : 0.0;
  const gate = (validFootprint && mode !== 0 && strength > 0.0 && M > fadeStart)
    ? smoothstep(fadeStart, 2.0 * fadeStart, M)
    : 0.0;

  return {
    M,
    rhoJ,
    rhoAJ,
    gate,
    validFootprint,
    vec4: new Float32Array([M, rhoJ, rhoAJ, gate]),
  };
}

/**
 * CPU mirror of WGSL `s6k_micro_detail_edge_mask(c0, cE, cW, cS, cN) -> f32`.
 * Thin-stroke-safe per-axis max across center-to-neighbor and opposite-neighbor differences.
 */
export function evalMicroDetailEdgeMaskCpu(c0, cE, cW, cS, cN) {
  const dist4 = (p, q) => {
    const dr = (p[0] ?? 0.0) - (q[0] ?? 0.0);
    const dg = (p[1] ?? 0.0) - (q[1] ?? 0.0);
    const db = (p[2] ?? 0.0) - (q[2] ?? 0.0);
    const da = (p[3] ?? 0.0) - (q[3] ?? 0.0);
    return Math.sqrt(dr * dr + dg * dg + db * db + da * da);
  };
  const eu = Math.max(Math.max(dist4(cE, c0), dist4(c0, cW)), dist4(cE, cW));
  const ev = Math.max(Math.max(dist4(cS, c0), dist4(c0, cN)), dist4(cS, cN));
  return 1.0 - smoothstep(0.10, 0.30, Math.sqrt(eu * eu + ev * ev));
}

function normalizeFpVec4(fp) {
  if (fp instanceof Float32Array || Array.isArray(fp)) {
    return [fp[0], fp[1], fp[2], fp[3]];
  }
  if (fp && typeof fp === 'object') {
    if (fp.vec4) return [fp.vec4[0], fp.vec4[1], fp.vec4[2], fp.vec4[3]];
    return [fp.M ?? 0, fp.rhoJ ?? 0, fp.rhoAJ ?? 0, fp.gate ?? 0];
  }
  return [0, 0, 0, 0];
}

/**
 * CPU mirror of WGSL `s6k_micro_detail_apply(...) -> vec4f(outNrmTS.xyz, outRough)`.
 *
 * Accepts either the exact 13 positional WGSL arguments OR a single options object:
 * `{ cTex, fTex, bakedSize, isClamp, seed, fp, baseNrmTS, baseRough, surfaceMask, edgeMask, normalYSign, params0, params1, params }`.
 */
export function evalMicroDetailApplyCpu(
  cTexOrOpts,
  fTex,
  bakedSize,
  isClamp,
  seed,
  fp,
  baseNrmTS,
  baseRough,
  surfaceMask,
  edgeMask,
  normalYSign,
  params0,
  params1,
) {
  let _cTex;
  let _fTex;
  let _bakedSize;
  let _isClamp;
  let _seed;
  let _fp;
  let _baseNrmTS;
  let _baseRough;
  let _surfaceMask;
  let _edgeMask;
  let _normalYSign;
  let _p0;
  let _p1;

  if (
    cTexOrOpts && typeof cTexOrOpts === 'object'
    && !Array.isArray(cTexOrOpts) && !ArrayBuffer.isView(cTexOrOpts)
  ) {
    const o = cTexOrOpts;
    _cTex = o.cTex ?? [0, 0];
    _fTex = o.fTex ?? [0, 0];
    _bakedSize = o.bakedSize ?? [1024, 1024];
    _isClamp = o.isClamp ? 1 : 0;
    _seed = o.seed ?? 0;
    _fp = normalizeFpVec4(o.fp);
    _baseNrmTS = o.baseNrmTS ?? [0, 0, 1];
    _baseRough = o.baseRough ?? 0.5;
    _surfaceMask = o.surfaceMask ?? 1.0;
    _edgeMask = o.edgeMask ?? 1.0;
    _normalYSign = o.normalYSign ?? 1.0;
    [_p0, _p1] = unpackParamsPair(o.params0 ?? o.params, o.params1 ?? null);
  } else {
    _cTex = cTexOrOpts;
    _fTex = fTex;
    _bakedSize = bakedSize;
    _isClamp = isClamp ? 1 : 0;
    _seed = seed >>> 0;
    _fp = normalizeFpVec4(fp);
    _baseNrmTS = baseNrmTS;
    _baseRough = baseRough;
    _surfaceMask = surfaceMask;
    _edgeMask = edgeMask;
    _normalYSign = normalYSign;
    [_p0, _p1] = unpackParamsPair(params0, params1 ?? null);
  }

  const mode = Math.round(Math.max(_p0[0], 0.0)) | 0;
  const strength = clamp(_p0[1], 0.0, 2.0);
  const normalScale = Math.max(_p0[2], 0.0);
  const roughScale = Math.max(_p0[3], 0.0);

  const M = _fp[0];
  const rhoAJ = _fp[2];
  const gate = _fp[3];

  const surfClamped = clamp(_surfaceMask, 0.0, 1.0);
  const edgeClamped = clamp(_edgeMask, 0.0, 1.0);
  const rghMask = mode === S6K_MICRO_DETAIL_MODE.GLAZE
    ? 1.0
    : smoothstep(0.14, 0.45, _baseRough);
  const finalMask = gate * surfClamped * edgeClamped * rghMask * strength;

  const bn0 = _baseNrmTS[0];
  const bn1 = _baseNrmTS[1];
  const bn2 = _baseNrmTS[2];

  if (
    mode === 0
    || gate <= 0.0
    || strength <= 0.0
    || _surfaceMask <= 0.0
    || _edgeMask <= 0.0
    || rghMask <= 0.0
    || finalMask <= 1e-6
  ) {
    return {
      normalTS: [bn0, bn1, bn2],
      roughness: _baseRough,
      vec4: new Float32Array([bn0, bn1, bn2, _baseRough]),
      gradH: [0.0, 0.0],
      microVal: 0.0,
      finalMask: 0.0,
      combinedRms: 0.0,
      bandWeights: [],
    };
  }

  const { rShiftX, rShiftY, rx, ry } = resolveAnisoShifts(mode, _p1);
  const bakedW = (Array.isArray(_bakedSize) || ArrayBuffer.isView(_bakedSize) ? _bakedSize[0] : _bakedSize) >>> 0;
  const bakedH = (Array.isArray(_bakedSize) || ArrayBuffer.isView(_bakedSize) ? _bakedSize[1] : _bakedSize) >>> 0;

  const s = Math.min(Math.log2(0.125 / Math.max(rhoAJ, 1e-6)), 9.0);
  const k = Math.floor(s);
  const t = s - k;

  const w0 = 0.5 * (1.0 - t) * (1.0 - t);
  const w1 = 0.5 + t - t * t;
  const w2 = 0.5 * t * t;
  const wLen = Math.sqrt(w0 * w0 + w1 * w1 + w2 * w2);
  const wn0 = w0 / wLen;
  const wn1 = w1 / wLen;
  const wn2 = w2 / wLen;

  const bands = [k - 1, k, k + 1];
  const bs = [
    bands[0] >= 0 ? wn0 : 0.0,
    bands[1] >= 0 ? wn1 : 0.0,
    bands[2] >= 0 ? wn2 : 0.0,
  ];

  const a = mode === S6K_MICRO_DETAIL_MODE.GRANULAR
    ? 0.30 * (1.0 - smoothstep(128.0, 256.0, M))
    : 0.0;
  const rem = Math.sqrt(Math.max(1.0 - a * a, 0.0));

  let hasBand0 = false;
  let gradHx = 0.0;
  let gradHy = 0.0;
  let microVal = 0.0;
  let sumSq = 0.0;
  const bandWeights = [];

  const cTexX = _cTex[0] | 0;
  const cTexY = _cTex[1] | 0;
  const fTexX = _fTex[0];
  const fTexY = _fTex[1];

  const accumBand = (j, weight, threshold = 1e-5) => {
    if (weight <= threshold) return;
    sumSq += weight * weight;
    bandWeights.push({ band: j, weight });
    const n = evalGradNoiseBandCpu(
      cTexX, cTexY, fTexX, fTexY,
      bakedW, bakedH, _isClamp, _seed, j, rShiftX, rShiftY,
    );
    microVal += weight * n.val;
    gradHx += weight * (n.dvx / rx);
    gradHy += weight * (n.dvy / ry);
  };

  for (let i = 0; i < 3; i++) {
    const j = bands[i];
    if (j < 0) continue;
    if (j === 0) {
      hasBand0 = true;
      const c0 = Math.sqrt(a * a + (1.0 - a * a) * bs[i] * bs[i]);
      accumBand(0, c0, 1e-5);
    } else {
      accumBand(j, rem * bs[i], 1e-5);
    }
  }
  if (!hasBand0 && k >= 2 && a > 1e-4) {
    accumBand(0, a, 1e-4);
  }

  // Steep-normal-preserving partial-derivative blend
  const zRaw = bn2;
  const zSafe = Math.max(zRaw, 1e-4);
  const scaleN = finalMask * normalScale;
  const microSlopeX = -gradHx * scaleN;
  const microSlopeY = -gradHy * _normalYSign * scaleN;
  const nxRaw = bn0 + microSlopeX * zSafe;
  const nyRaw = bn1 + microSlopeY * zSafe;
  const nzRaw = zRaw;
  const invLen = 1.0 / Math.max(Math.sqrt(nxRaw * nxRaw + nyRaw * nyRaw + nzRaw * nzRaw), 1e-20);
  const outNx = nxRaw * invLen;
  const outNy = nyRaw * invLen;
  const outNz = nzRaw * invLen;

  // Symmetric clipping-free roughness modulation
  const symMax = Math.max(0.0, Math.min(_baseRough - 0.045, 0.98 - _baseRough));
  const outRough = _baseRough + clamp(microVal, -1.0, 1.0) * Math.min(roughScale * finalMask, symMax);

  return {
    normalTS: [outNx, outNy, outNz],
    roughness: outRough,
    vec4: new Float32Array([outNx, outNy, outNz, outRough]),
    gradH: [gradHx, gradHy],
    microVal,
    finalMask,
    combinedRms: gate * Math.sqrt(sumSq),
    bandWeights,
  };
}

/**
 * Convenience end-to-end CPU evaluator combining footprint, optional 5-tap edge mask, and apply.
 */
export function evalMicroDetailCpu({
  cTex = [0, 0],
  fTex = [0, 0],
  dTexDx,
  dTexDy,
  bakedSize = [1024, 1024],
  isClamp = 0,
  seed = 0,
  baseNrmTS = [0, 0, 1],
  baseRough = 0.5,
  surfaceMask = 1.0,
  edgeMask = null,
  edgeSamples = null,
  normalYSign = 1.0,
  params = null,
  params0 = null,
  params1 = null,
} = {}) {
  const [p0, p1] = unpackParamsPair(params0 ?? params, params1 ?? null);
  const fp = evalMicroDetailFootprintCpu(dTexDx, dTexDy, p0, p1);
  const resolvedEdgeMask = edgeSamples
    ? evalMicroDetailEdgeMaskCpu(edgeSamples.c0, edgeSamples.cE, edgeSamples.cW, edgeSamples.cS, edgeSamples.cN)
    : (edgeMask ?? 1.0);
  const res = evalMicroDetailApplyCpu(
    cTex, fTex, bakedSize, isClamp, seed, fp.vec4,
    baseNrmTS, baseRough, surfaceMask, resolvedEdgeMask, normalYSign, p0, p1,
  );
  return { fp, edgeMask: resolvedEdgeMask, ...res };
}
