// Synth-6K v6.0 Universal WebGPU Compute Baker (src/s6k-baker.js)
// - Loads single-source Slang-compiled WGSL kernels (src/compiled-wgsl.js)
// - Supports Tier 1 Classic (<= 6 KiB, H=64 Q7) & Ultra (<= 16 KiB, H=128 Q8),
//   Tier 2 Blueprint (<= 160 KiB, NTC-MLP + 2-octave high-pass residual fine NCA),
//   and Tier 3 NTC (<= 1.5 MiB, 1:1 continuous photographic neural texture compression)!
// - Lazy-compiled Slang modules: _ensureV6NtcReady() compiles S6K_WGSL.NTC_BLUEPRINT strictly on NTCB presets
//   (0.0 ms compile/runtime impact on Tier 1 Classic/Ultra & Ultra Water!)
// - Zero-stall pipelined multi-material baking with pooled scratch textures & Mode-Q 2K/4K tiled quadrants
// - Cutout alpha-weighted mipmapping + exact GPU Castaño (2013) global coverage preservation (0 CPU readbacks!)
// - Real-time On-GPU BC7 (Mode 6 + Adaptive Mode 5 w/ independent alpha + per-block anisotropy sign-align) & BC5
// - Native Gelatin v19 12-ch glTF PBR drop-in texture set baker + 0-B / 0-handle post-dispose GPU ledger!

import { S6K_WGSL } from './compiled-wgsl.js';
import { decodeS6k } from './s6k-codec.js';
import { buildCoarseCascadeSchedule, buildFineCascadeSchedule } from './s6k-schedules.js';
import {
  CORE_UNPACKED_BYTES,
  CORE_WORDS,
  HALO_PX,
  QUAD_CORE,
  S6K_AUX_TYPE,
  S6K_CHANNEL_MASK,
  S6K_EMISSIVE_MODE,
  S6K_NCA_HEADER_WORDS,
  S6K_NTCB_LIMITS,
  S6K_PROFILE,
  SHARED_FILTER_F32,
  VIRTUAL_APRON,
  W,
  isArrayBuffer,
  isFloat32Array,
  isUint8Array,
  mipChainBytesBC,
  mipChainBytesRGBA8,
  resolveChannelSlots,
} from './s6k-schema.js';

const NTC_PACK_META = Object.freeze({ hiddenH: 0, numLevels: 1 });
const isPow2Int = (n) => Number.isSafeInteger(n) && n > 0 && (n & (n - 1)) === 0;
const isAstcGpuFormat = (fmt) => typeof fmt === 'string' && fmt.startsWith('astc-4x4');
const isCompressedGpuFormat = (fmt) => typeof fmt === 'string' && /^(?:bc[1-7]|astc-4x4)/.test(fmt);
const isAntiRepeatEnabled = (ar) => Boolean(ar && (typeof ar !== 'object' || ar.enabled !== false));

function uncompressedFormatBpp(fmt) {
  const f = String(fmt || 'rgba8unorm');
  if (/rgba32/.test(f)) return 16;
  if (/rgba16|rg32/.test(f)) return 8;
  if (/rg16|r32/.test(f)) return 4;
  if (/rg8|r16/.test(f)) return 2;
  if (/r8/.test(f)) return 1;
  return 4;
}

export function textureMipChainBytes(w, mipCount, fmt, h = w) {
  const f = String(fmt || 'rgba8unorm');
  const astcMatch = /^astc-(\d+)x(\d+)-/.exec(f);
  const isBc16 = /^(bc7|bc5|bc3|bc2|bc6h)/.test(f);
  const isBc8 = /^(bc4|bc1)/.test(f);
  const blockW = astcMatch ? Number(astcMatch[1]) : ((isBc16 || isBc8) ? 4 : 1);
  const blockH = astcMatch ? Number(astcMatch[2]) : ((isBc16 || isBc8) ? 4 : 1);
  const blockBytes = astcMatch ? 16 : (isBc16 ? 16 : (isBc8 ? 8 : 0));
  const bpp = blockBytes > 0 ? 0 : uncompressedFormatBpp(f);
  let total = 0;
  for (let m = 0; m < mipCount; m++) {
    const mw = Math.max(1, w >> m);
    const mh = Math.max(1, h >> m);
    if (blockBytes > 0) {
      total += Math.max(1, Math.ceil(mw / blockW)) * Math.max(1, Math.ceil(mh / blockH)) * blockBytes;
    } else {
      total += mw * mh * bpp;
    }
  }
  return total;
}

function normalizeNormalRange(raw) {
  if (raw === undefined || raw === null) return 1.0;
  const v = Number(raw);
  if (!Number.isFinite(v) || v <= 0) {
    throw new S6kBakeError(`Invalid normalRange=${raw}: must be a finite number in (0.05, 1.0]`, { code: 'INVALID_NORMAL_RANGE' });
  }
  return Math.min(1.0, Math.max(0.05, v));
}

export function normalizeDetailOptions(opts = {}) {
  const outputProfile = opts.outputProfile ?? 'pbr-2tex';
  if (outputProfile !== 'pbr-2tex' && outputProfile !== 'detail-hybrid' && outputProfile !== 'detail-compact-1tex') {
    throw new S6kBakeError(
      `Unsupported outputProfile="${outputProfile}" (expected 'pbr-2tex', 'detail-hybrid', or 'detail-compact-1tex')`,
      { code: 'INVALID_OUTPUT_PROFILE' },
    );
  }
  const compression = opts.compression ?? 'auto';
  if (compression !== 'auto' && compression !== 'bc' && compression !== 'astc' && compression !== 'uncompressed') {
    throw new S6kBakeError(
      `Unsupported compression="${compression}" (expected 'auto', 'bc', 'astc', or 'uncompressed')`,
      { code: 'INVALID_COMPRESSION' },
    );
  }
  const scalarScale = opts.scalarScale ?? 1;
  if (scalarScale !== 1 && scalarScale !== 0.5) {
    throw new S6kBakeError(`Unsupported scalarScale=${scalarScale} (expected 1 or 0.5)`, { code: 'INVALID_SCALAR_SCALE' });
  }
  const detailAlpha = opts.detailAlpha ?? 'height';
  if (detailAlpha !== 'height' && detailAlpha !== 'ao') {
    throw new S6kBakeError(`Unsupported detailAlpha="${detailAlpha}" (expected 'height' or 'ao')`, { code: 'INVALID_DETAIL_ALPHA' });
  }
  const normalPrecision = opts.normalPrecision ?? '8bit';
  if (normalPrecision !== '8bit' && normalPrecision !== '16bit') {
    throw new S6kBakeError(`Unsupported normalPrecision="${normalPrecision}" (expected '8bit' or '16bit')`, { code: 'INVALID_NORMAL_PRECISION' });
  }
  const normalRange = normalizeNormalRange(opts.normalRange);
  const linearAlbedoMips = Boolean(opts.linearAlbedoMips);
  return { outputProfile, compression, scalarScale, detailAlpha, normalPrecision, normalRange, linearAlbedoMips };
}

function float32ToU32Bits(v) {
  const f = new Float32Array(1);
  f[0] = v;
  return new Uint32Array(f.buffer)[0] >>> 0;
}

function resolveTargetMipCount(size, generateMips, reqMipCount, targetTex0, targetTex1, { isHybrid = false, isNormal = true } = {}) {
  const maxMips = Math.floor(Math.log2(size)) + 1;
  let mips = generateMips ? maxMips : 1;
  if (reqMipCount !== null && reqMipCount !== undefined) {
    if (!Number.isSafeInteger(reqMipCount) || reqMipCount < 1) {
      throw new S6kBakeError(`Invalid mipCount=${reqMipCount}: must be a positive integer`, { code: 'INVALID_MIP_COUNT' });
    }
    mips = Math.min(reqMipCount, maxMips);
  }
  const t0Mips = targetTex0?.mipLevelCount;
  const t1Mips = targetTex1?.mipLevelCount;
  if (isHybrid) {
    const tMips = isNormal ? t0Mips : t1Mips;
    if (Number.isSafeInteger(tMips) && tMips >= 1) mips = Math.min(mips, tMips);
  } else {
    if (Number.isSafeInteger(t0Mips) && t0Mips >= 1) mips = Math.min(mips, t0Mips);
    if (Number.isSafeInteger(t1Mips) && t1Mips >= 1) mips = Math.min(mips, t1Mips);
  }
  return Math.max(1, mips);
}

function normalizeAntiRepeatRotateMode(ar = {}) {
  const raw = ar.rotateMode !== undefined ? ar.rotateMode : ar.rotate;
  if (raw === false || raw === null || raw === undefined || raw === 'none' || raw === 0) {
    return { mode: 'none', code: 0, needsFlow: false };
  }
  if (raw === '180' || raw === 'flip180' || raw === 1) {
    return { mode: raw === 'flip180' ? 'flip180' : '180', code: 1, needsFlow: false };
  }
  if (raw === true || raw === '90' || raw === 2) {
    return { mode: '90', code: 2, needsFlow: false };
  }
  if (raw === 'free' || raw === 3) {
    return { mode: 'free', code: 3, needsFlow: false };
  }
  if (raw === 'flow' || raw === 4) {
    return { mode: 'flow', code: 4, needsFlow: true };
  }
  if (raw === 'flow-flip180' || raw === 5) {
    return { mode: 'flow-flip180', code: 5, needsFlow: true };
  }
  throw new S6kBakeError(
    `Unsupported antiRepeat rotateMode="${raw}" (expected 'none', '90', '180', 'flip180', 'free', 'flow', or 'flow-flip180')`,
    { code: 'INVALID_ROTATE_MODE' },
  );
}

const MIN_HEX_SCALE = 1e-4;
const MAX_AR_WRAP_PERIOD = 16777216; // 2^24: exact f32 integer limit (keeps 4*wpX <= 2^26 overflow-free)
const FLOW_DEADZONE_SQ = 1e-3;
const FLOW_FLAT_TURN_SENTINEL = 1e-4;
const ALPHA_HIST_BYTES = (264 + 65536) * 4; // 263,200 B: [0..255] bins, [256..257] mip0 ref, [264..65799] 256x256 Bayer sub-hist
const ALPHA_SCALE_BYTES = 32;               // float4[2]: [s_m, c0, a_q, tieActive], [bCut, sCut, rem, 0]
const PASSTHROUGH_DST_FORMATS = new Set([
  'rgba8unorm',
  'rgba8unorm-srgb',
  'bc7-rgba-unorm',
  'bc7-rgba-unorm-srgb',
  'bc5-rg-unorm',
  'astc-4x4-unorm',
  'astc-4x4-unorm-srgb',
]);

function validateFlowMaxTurn(flowMaxTurn) {
  if (flowMaxTurn === undefined || flowMaxTurn === null) return null;
  if (!(Array.isArray(flowMaxTurn) || ArrayBuffer.isView(flowMaxTurn)) || flowMaxTurn.length < 2) {
    throw new S6kBakeError(
      'Invalid antiRepeat flowMaxTurn: expected [maxTurnU, maxTurnV] pair',
      { code: 'INVALID_ARG' },
    );
  }
  const tu = flowMaxTurn[0];
  const tv = flowMaxTurn[1];
  if (typeof tu !== 'number' || typeof tv !== 'number'
    || !Number.isFinite(tu) || !Number.isFinite(tv)
    || tu < 0 || tv < 0
    || !Number.isFinite(Math.fround(tu)) || !Number.isFinite(Math.fround(tv))) {
    throw new S6kBakeError(
      `Invalid antiRepeat flowMaxTurn=[${tu}, ${tv}]: expected finite non-negative float32 values`,
      { code: 'INVALID_ARG' },
    );
  }
  return [tu, tv];
}

/**
 * Compute toroidal adjacent-texel maximum bilinear chord angular rate (rad / UV unit)
 * for an RG8/RGBA8 flow texture (Design Q1 / Catch Q1-B).
 * Along v(t) = (1-t)*a + t*b = a + t*u, |v x v'| = |a x b| is constant, so max angular
 * speed max_{t in [0,1]} |a x b| / ||v(t)||^2 occurs at t* = clamp(-dot(a,u)/dot(u,u), 0, 1).
 * Reduces identically to 2*tan(delta/2) when |a| == |b|, stays exact for |a| != |b|,
 * and explicitly guards antipodal RG8 zero-crossings where b == -a (a x b == 0).
 */
function computeFlowMaxTurnRates(rgba, width, height) {
  if (!rgba || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    return { maxTurnU: 0, maxTurnV: 0 };
  }
  const pxCount = width * height;
  const vx = new Float64Array(pxCount);
  const vy = new Float64Array(pxCount);
  const valid = new Uint8Array(pxCount);
  const inv255 = 2.0 / 255.0;
  for (let i = 0; i < pxCount; i++) {
    const tx = rgba[i * 4] * inv255 - 1.0;
    const ty = rgba[i * 4 + 1] * inv255 - 1.0;
    vx[i] = tx;
    vy[i] = ty;
    if (tx * tx + ty * ty >= FLOW_DEADZONE_SQ) valid[i] = 1;
  }
  const edgeRate = (i0, i1) => {
    if (!valid[i0] && !valid[i1]) return 0.0;
    const ax = vx[i0];
    const ay = vy[i0];
    const bx = vx[i1];
    const by = vy[i1];
    const ux = bx - ax;
    const uy = by - ay;
    const uu = ux * ux + uy * uy;
    const t = uu > 0.0 ? Math.max(0.0, Math.min(1.0, -(ax * ux + ay * uy) / uu)) : 0.0;
    const mx = ax + t * ux;
    const my = ay + t * uy;
    const msq = mx * mx + my * my;
    let rate = Math.min(96.0, Math.abs(ax * by - ay * bx) / Math.max(msq, FLOW_DEADZONE_SQ));
    if (msq < FLOW_DEADZONE_SQ && (ax * bx + ay * by) < 0.0) {
      rate = Math.max(rate, 32.0);
    }
    return rate;
  };
  let maxStepU = 0.0;
  let maxStepV = 0.0;
  if (width > 1) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const rate = edgeRate(row + x, row + (x + 1 < width ? x + 1 : 0));
        if (rate > maxStepU) maxStepU = rate;
      }
    }
  }
  if (height > 1) {
    for (let y = 0; y < height; y++) {
      const row0 = y * width;
      const row1 = (y + 1 < height ? y + 1 : 0) * width;
      for (let x = 0; x < width; x++) {
        const rate = edgeRate(row0 + x, row1 + x);
        if (rate > maxStepV) maxStepV = rate;
      }
    }
  }
  return {
    maxTurnU: Math.max(FLOW_FLAT_TURN_SENTINEL, maxStepU * width),
    maxTurnV: Math.max(FLOW_FLAT_TURN_SENTINEL, maxStepV * height),
  };
}

export function resolveAntiRepeatParams(ar = {}) {
  const opts = ar && typeof ar === 'object' ? ar : {};
  const rot = normalizeAntiRepeatRotateMode(opts);
  validateFlowMaxTurn(opts.flowMaxTurn);

  if (opts.scale !== undefined && opts.scale !== null) {
    if (typeof opts.scale !== 'number' || !Number.isFinite(opts.scale) || opts.scale < 0
      || !Number.isFinite(Math.fround(opts.scale))) {
      throw new S6kBakeError(
        `Invalid antiRepeat scale=${opts.scale}: expected finite non-negative float32`,
        { code: 'INVALID_ARG' },
      );
    }
  }
  if (opts.uvRepeat !== undefined && opts.uvRepeat !== null) {
    if (typeof opts.uvRepeat !== 'number' || !Number.isFinite(opts.uvRepeat) || opts.uvRepeat < 0
      || (opts.uvRepeat > 0 && opts.uvRepeat < MIN_HEX_SCALE)
      || !Number.isFinite(Math.fround(opts.uvRepeat))) {
      throw new S6kBakeError(
        `Invalid antiRepeat uvRepeat=${opts.uvRepeat}: expected 0 or finite float32 >= ${MIN_HEX_SCALE}`,
        { code: 'INVALID_ARG' },
      );
    }
  }
  if (opts.wrapPeriod !== undefined && opts.wrapPeriod !== null) {
    if (typeof opts.wrapPeriod !== 'number' || !Number.isFinite(opts.wrapPeriod) || opts.wrapPeriod < 0
      || opts.wrapPeriod > MAX_AR_WRAP_PERIOD) {
      throw new S6kBakeError(
        `Invalid antiRepeat wrapPeriod=${opts.wrapPeriod}: expected finite value in 0..${MAX_AR_WRAP_PERIOD}`,
        { code: 'INVALID_ARG' },
      );
    }
  }
  if (opts.tileOffset !== undefined && opts.tileOffset !== null) {
    const ox = opts.tileOffset[0];
    const oy = opts.tileOffset[1];
    if ((ox !== undefined && (typeof ox !== 'number' || !Number.isFinite(ox)))
      || (oy !== undefined && (typeof oy !== 'number' || !Number.isFinite(oy)))) {
      throw new S6kBakeError(
        `Invalid antiRepeat tileOffset=[${ox}, ${oy}]: expected finite numbers`,
        { code: 'INVALID_ARG' },
      );
    }
  }

  const rawScale = (opts.scale > 0) ? opts.scale : 4.0;
  const rawUvRepeat = (opts.uvRepeat > 0) ? opts.uvRepeat : 1.0;
  const seamless = Boolean(opts.seamless);
  const hasExplicitWrapPeriod = opts.wrapPeriod > 0;
  let uvRepeat = rawUvRepeat;
  let wrapPeriod = hasExplicitWrapPeriod ? Math.max(1, Math.round(opts.wrapPeriod)) : 0;
  let scale = Math.max(rawScale, MIN_HEX_SCALE);

  if (seamless) {
    uvRepeat = (rot.code <= 2) ? Math.max(1, Math.round(rawUvRepeat)) : rawUvRepeat;
    if (!Number.isFinite(uvRepeat) || uvRepeat > MAX_AR_WRAP_PERIOD || !Number.isFinite(Math.fround(uvRepeat))) {
      throw new S6kBakeError(
        `Invalid seamless antiRepeat uvRepeat=${uvRepeat}: exceeds ${MAX_AR_WRAP_PERIOD}`,
        { code: 'INVALID_ARG' },
      );
    }
    if (hasExplicitWrapPeriod) {
      if (!Number.isFinite(wrapPeriod) || wrapPeriod > MAX_AR_WRAP_PERIOD) {
        throw new S6kBakeError(
          `Invalid seamless antiRepeat wrapPeriod=${wrapPeriod}: exceeds ${MAX_AR_WRAP_PERIOD}`,
          { code: 'INVALID_ARG' },
        );
      }
      const candidateScale = (2.0 * wrapPeriod) / uvRepeat;
      if (!Number.isFinite(candidateScale) || candidateScale < MIN_HEX_SCALE || !Number.isFinite(Math.fround(candidateScale))) {
        throw new S6kBakeError(
          `Invalid seamless antiRepeat wrapPeriod=${wrapPeriod} with uvRepeat=${uvRepeat}: derived hexScale=${candidateScale} out of range`,
          { code: 'INVALID_ARG' },
        );
      }
      scale = candidateScale;
    } else {
      const minWrapPeriod = Math.max(1, Math.ceil(uvRepeat * (MIN_HEX_SCALE * 0.5)));
      wrapPeriod = Math.max(minWrapPeriod, Math.round((rawScale * uvRepeat) * 0.5));
      if (!Number.isFinite(wrapPeriod) || wrapPeriod > MAX_AR_WRAP_PERIOD) {
        throw new S6kBakeError(
          `Invalid seamless antiRepeat derived wrapPeriod=${wrapPeriod}: exceeds ${MAX_AR_WRAP_PERIOD}`,
          { code: 'INVALID_ARG' },
        );
      }
      scale = (2.0 * wrapPeriod) / uvRepeat;
      if (!Number.isFinite(scale) || scale < MIN_HEX_SCALE || !Number.isFinite(Math.fround(scale))) {
        throw new S6kBakeError(
          `Invalid seamless antiRepeat derived hexScale=${scale}: out of float32 range`,
          { code: 'INVALID_ARG' },
        );
      }
    }
  } else {
    if (hasExplicitWrapPeriod && (!Number.isFinite(wrapPeriod) || wrapPeriod > MAX_AR_WRAP_PERIOD)) {
      throw new S6kBakeError(
        `Invalid antiRepeat wrapPeriod=${wrapPeriod}: exceeds ${MAX_AR_WRAP_PERIOD}`,
        { code: 'INVALID_ARG' },
      );
    }
    if (!Number.isFinite(Math.fround(scale)) || !Number.isFinite(Math.fround(uvRepeat))) {
      throw new S6kBakeError(
        `Invalid antiRepeat scale=${scale} / uvRepeat=${uvRepeat}: overflows float32`,
        { code: 'INVALID_ARG' },
      );
    }
  }

  const rawTx = opts.tileOffset?.[0] ?? 0;
  const rawTy = opts.tileOffset?.[1] ?? 0;
  let tileOffset = [rawTx, rawTy];
  if (seamless && wrapPeriod > 0 && Number.isFinite(uvRepeat) && uvRepeat > 0) {
    // Exact IEEE-754 remainder normalized to [0, p) matching C fmod() (handles 2**56 % 3 === 1 exactly).
    const p32 = Math.fround(uvRepeat);
    const wrapMod = (v, p) => {
      let r = v % p;
      if (r < 0) r += p;
      if (r >= p || r === 0) r = 0;
      const f = Math.fround(r);
      if (f >= p32 || f < 0) r = 0;
      return r;
    };
    tileOffset = [wrapMod(rawTx, uvRepeat), wrapMod(rawTy, uvRepeat)];
  }
  return {
    rot,
    scale,
    uvRepeat,
    wrapPeriod,
    tileOffset,
    seamless,
    useFlowKernel: rot.needsFlow,
  };
}

export class S6kBakeError extends Error {
  constructor(message, { code = 'BAKE_ERROR', gpuErrors = null, cause = null, stage = null } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'S6kBakeError';
    this.code = code;
    if (gpuErrors) this.gpuErrors = gpuErrors;
    if (stage) this.stage = stage;
  }
}

export class S6kSizeError extends S6kBakeError {
  constructor(message, { size = null, min = null, max = null } = {}) {
    super(message, { code: 'INVALID_SIZE' });
    this.name = 'S6kSizeError';
    this.size = size;
    this.min = min;
    this.max = max;
  }
}

export class S6kDeviceLostError extends S6kBakeError {
  constructor(info = null, { stage = null } = {}) {
    const reason = info?.reason || 'unknown';
    const lostMessage = info?.message || 'WebGPU GPUDevice was lost';
    const stageSuffix = stage ? ` [stage=${stage}]` : '';
    super(`WebGPU device lost (${reason})${stageSuffix}: ${lostMessage}`, { code: 'DEVICE_LOST', stage });
    this.name = 'S6kDeviceLostError';
    this.reason = reason;
    this.lostMessage = lostMessage;
  }
}

function resolveTilePaceEvery(raw, quadCount, wait) {
  if (raw !== undefined && raw !== null) {
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new S6kBakeError(
        `Invalid tilePaceEvery=${raw}: must be a non-negative integer (0 disables pacing)`,
        { code: 'INVALID_TILE_PACE' },
      );
    }
    if (!wait || quadCount < 2) return 0;
    return n;
  }
  if (!wait || quadCount < 4) return 0;
  return 4;
}

/**
 * Shared bake size validator used across all Synth-6K bake entry points.
 * Rejects non-integer, non-power-of-two, too-small, or > device.limits.maxTextureDimension2D sizes.
 */
export function validateBakeSize(device, size, {
  min = 64,
  max = null,
  requirePow2 = true,
  label = 'size',
} = {}) {
  if (!Number.isSafeInteger(size) || size < min) {
    throw new S6kSizeError(
      `Invalid Synth-6K ${label}=${size}: must be an integer >= ${min}${requirePow2 ? ' and a power of two' : ''}`,
      { size, min, max },
    );
  }
  if (requirePow2 && !isPow2Int(size)) {
    throw new S6kSizeError(
      `Invalid Synth-6K ${label}=${size}: must be a power of two (e.g. 64, 128, 256, 512, 1024, 2048, 4096)`,
      { size, min, max },
    );
  }
  const deviceMax = Number.isFinite(device?.limits?.maxTextureDimension2D)
    ? device.limits.maxTextureDimension2D
    : 8192;
  const effectiveMax = max !== null && max !== undefined ? Math.min(deviceMax, max) : deviceMax;
  if (size > effectiveMax) {
    throw new S6kSizeError(
      `Invalid Synth-6K ${label}=${size}: exceeds limit ${effectiveMax} (device.limits.maxTextureDimension2D=${deviceMax})`,
      { size, min, max: effectiveMax },
    );
  }
  return size;
}

export function validateRectDimensions(device, width, height, {
  min = 4,
  blockAligned = false,
  label = 'dimensions',
} = {}) {
  const deviceMax = Number.isFinite(device?.limits?.maxTextureDimension2D)
    ? device.limits.maxTextureDimension2D
    : 8192;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < min || height < min) {
    throw new S6kSizeError(
      `Invalid Synth-6K ${label}=${width}x${height}: width and height must be integers >= ${min}`,
      { size: Math.min(width || 0, height || 0), min, max: deviceMax },
    );
  }
  if (width > deviceMax || height > deviceMax) {
    throw new S6kSizeError(
      `Invalid Synth-6K ${label}=${width}x${height}: exceeds device.limits.maxTextureDimension2D (${deviceMax})`,
      { size: Math.max(width, height), min, max: deviceMax },
    );
  }
  if (blockAligned && ((width & 3) !== 0 || (height & 3) !== 0)) {
    throw new S6kSizeError(
      `Invalid Synth-6K ${label}=${width}x${height}: compressed BCn/ASTC 4x4 dimensions must be multiples of 4`,
      { size: Math.min(width, height), min, max: deviceMax },
    );
  }
  return { width, height };
}

export function bcnRowStrideVec4(w) {
  const blocksX = Math.max(1, (w + 3) >> 2);
  const bytesPerRow = Math.ceil((blocksX * 16) / 256) * 256;
  return { blocksX, bytesPerRow, strideVec4: bytesPerRow >> 4 };
}

function posMod(v, m) {
  let r = v % m;
  if (r < 0) r += m;
  return r >= m || r === 0 ? 0 : r;
}

/**
 * Split a 1D padded coordinate span [lo, hi] into 0, 1, or 2 strictly disjoint
 * tile-aligned intervals inside [0, dim).
 * - wrap === true: toroidal wrap into [0, dim), collapsing to [0, dim) when span >= dim.
 * - wrap === false: clipped strictly to [0, dim); returns [] if completely outside.
 */
function splitAxisDirtyIntervals(lo, hi, dim, tile, wrap) {
  if (!wrap) {
    if (hi <= 0 || lo >= dim) return [];
    const cLo = Math.max(0, Math.floor(lo));
    const cHi = Math.min(dim, Math.ceil(hi));
    if (cHi <= cLo) return [];
    const start = Math.floor(cLo / tile) * tile;
    const end = Math.min(dim, Math.ceil(cHi / tile) * tile);
    return end > start ? [{ start, len: end - start }] : [];
  }

  const s0 = Math.floor(lo / tile) * tile;
  const s1 = Math.ceil(hi / tile) * tile;
  const span = Math.max(tile, s1 - s0);
  if (span >= dim) return [{ start: 0, len: dim }];

  const start = posMod(s0, dim);
  if (start + span <= dim) {
    return [{ start, len: span }];
  }
  const leftEnd = start + span - dim;
  // Since span < dim, leftEnd < start, so [0, leftEnd) and [start, dim) are strictly disjoint.
  return [
    { start: 0, len: leftEnd },
    { start, len: dim - start },
  ];
}

function buildSpotEditSegments(edit, texW, texH, margin, tile, wrap) {
  const normalized = Boolean(edit.normalized);
  const isCapsule = edit.shape === 'capsule' || (edit.x2 !== undefined && edit.x2 !== null);

  let x0;
  let y0;
  let dx;
  let dy;
  if (normalized) {
    const u0 = edit.x ?? 0.5;
    const v0 = edit.y ?? 0.5;
    const u1 = isCapsule ? (edit.x2 ?? u0) : u0;
    const v1 = isCapsule ? (edit.y2 ?? v0) : v0;
    dx = (u1 - u0) * texW;
    dy = (v1 - v0) * texH;
    x0 = wrap ? posMod(u0, 1) * texW : u0 * texW;
    y0 = wrap ? posMod(v0, 1) * texH : v0 * texH;
  } else {
    const rawX0 = edit.x ?? texW * 0.5;
    const rawY0 = edit.y ?? texH * 0.5;
    const rawX1 = isCapsule ? (edit.x2 ?? rawX0) : rawX0;
    const rawY1 = isCapsule ? (edit.y2 ?? rawY0) : rawY0;
    dx = rawX1 - rawX0;
    dy = rawY1 - rawY0;
    x0 = wrap ? posMod(rawX0, texW) : rawX0;
    y0 = wrap ? posMod(rawY0, texH) : rawY0;
  }

  if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(dx) || !Number.isFinite(dy)) {
    throw new S6kBakeError('applySurfaceEdit coordinates must be finite numbers');
  }

  let segCount = 1;
  if (wrap && isCapsule) {
    // cs_spot_edit wraps pa = p - a and ba = b - a into [-dim/2, +dim/2].
    // Subdivide long capsules so |ba| + margin stays safely < dim/2 per axis (and <= 0.25*dim for steep radii).
    const maxStepX = Math.max(1.0, Math.min(texW * 0.25, texW * 0.48 - margin));
    const maxStepY = Math.max(1.0, Math.min(texH * 0.25, texH * 0.48 - margin));
    if (Math.abs(dx) > maxStepX || Math.abs(dy) > maxStepY) {
      segCount = Math.max(
        1,
        Math.ceil(Math.abs(dx) / maxStepX),
        Math.ceil(Math.abs(dy) / maxStepY),
      );
    }
  }

  const segments = [];
  for (let k = 0; k < segCount; k++) {
    const tA = k / segCount;
    const tB = (k + 1) / segCount;
    const sdx = dx * (tB - tA);
    const sdy = dy * (tB - tA);
    const ax = wrap ? posMod(x0 + dx * tA, texW) : x0 + dx * tA;
    const ay = wrap ? posMod(y0 + dy * tA, texH) : y0 + dy * tA;
    const bx = ax + sdx;
    const by = ay + sdy;

    const xIntervals = splitAxisDirtyIntervals(Math.min(ax, bx) - margin, Math.max(ax, bx) + margin, texW, tile, wrap);
    const yIntervals = splitAxisDirtyIntervals(Math.min(ay, by) - margin, Math.max(ay, by) + margin, texH, tile, wrap);
    const rects = [];
    for (const yi of yIntervals) {
      for (const xi of xIntervals) {
        rects.push({ x: xi.start, y: yi.start, width: xi.len, height: yi.len });
      }
    }
    if (rects.length > 0) {
      segments.push({ ax, ay, bx, by, isCapsule, rects });
    }
  }
  return segments;
}

/**
 * Collapse an arbitrary set of tile-aligned rects into strictly disjoint rectangles
 * via a tile occupancy mask (maximal horizontal runs merged vertically when [x, width] matches).
 */
function mergeDirtyRectsTileRuns(rects, texW, texH, tile) {
  const tilesX = Math.ceil(texW / tile);
  const tilesY = Math.ceil(texH / tile);
  const mask = new Uint8Array(tilesX * tilesY);
  let dirtyTiles = 0;
  let touchedPixels = 0;
  for (const r of rects) {
    const tx0 = Math.max(0, Math.floor(r.x / tile));
    const ty0 = Math.max(0, Math.floor(r.y / tile));
    const tx1 = Math.min(tilesX, Math.ceil((r.x + r.width) / tile));
    const ty1 = Math.min(tilesY, Math.ceil((r.y + r.height) / tile));
    for (let ty = ty0; ty < ty1; ty++) {
      const th = Math.min(tile, texH - ty * tile);
      for (let tx = tx0; tx < tx1; tx++) {
        const idx = ty * tilesX + tx;
        if (!mask[idx]) {
          mask[idx] = 1;
          dirtyTiles++;
          touchedPixels += Math.min(tile, texW - tx * tile) * th;
        }
      }
    }
  }
  if (dirtyTiles === 0) return { rects: [], dirtyTiles: 0, touchedPixels: 0 };
  if (dirtyTiles === tilesX * tilesY) {
    return { rects: [{ x: 0, y: 0, width: texW, height: texH }], dirtyTiles, touchedPixels: texW * texH };
  }

  const out = [];
  let prevRow = new Map();
  for (let ty = 0; ty < tilesY; ty++) {
    const y = ty * tile;
    const h = Math.min(tile, texH - y);
    const curRow = new Map();
    let tx = 0;
    while (tx < tilesX) {
      if (!mask[ty * tilesX + tx]) { tx++; continue; }
      const txStart = tx;
      while (tx < tilesX && mask[ty * tilesX + tx]) tx++;
      const x = txStart * tile;
      const w = Math.min(texW, tx * tile) - x;
      const key = `${x}:${w}`;
      const prev = prevRow.get(key);
      if (prev && prev.y + prev.height === y) {
        prev.height += h;
        curRow.set(key, prev);
      } else {
        const rect = { x, y, width: w, height: h };
        out.push(rect);
        curRow.set(key, rect);
      }
    }
    prevRow = curRow;
  }
  return { rects: out, dirtyTiles, touchedPixels: Math.min(texW * texH, touchedPixels) };
}

/**
 * Project dirty rects from mip (m-1) onto mip m (dstW x dstH), aligned to `alignX`/`alignY`
 * (4 for BC7/BC5/ASTC when dim >= 4, 1 for RGBA8 or tiny < 4 mips), merging overlaps until disjoint.
 */
function projectDirtyRectsToMip(parentRects, dstW, dstH, alignX, alignY) {
  const projected = [];
  for (const r of parentRects) {
    let x0 = r.x >> 1;
    let y0 = r.y >> 1;
    let x1 = Math.min(dstW, Math.max(x0 + 1, (r.x + r.width + 1) >> 1));
    let y1 = Math.min(dstH, Math.max(y0 + 1, (r.y + r.height + 1) >> 1));
    if (alignX > 1) {
      x0 = Math.floor(x0 / alignX) * alignX;
      x1 = Math.min(dstW, Math.ceil(x1 / alignX) * alignX);
    }
    if (alignY > 1) {
      y0 = Math.floor(y0 / alignY) * alignY;
      y1 = Math.min(dstH, Math.ceil(y1 / alignY) * alignY);
    }
    if (dstW < alignX) { x0 = 0; x1 = dstW; }
    if (dstH < alignY) { y0 = 0; y1 = dstH; }
    if (x1 > x0 && y1 > y0) {
      projected.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    }
  }
  if (projected.length <= 1) return projected;
  // Merge any overlapping rects cleanly until strictly disjoint
  const list = projected.map((r) => ({ ...r }));
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.x === 0 && a.y === 0 && a.width === dstW && a.height === dstH) {
        return [{ x: 0, y: 0, width: dstW, height: dstH }];
      }
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const ovX = a.x < b.x + b.width && b.x < a.x + a.width;
        const ovY = a.y < b.y + b.height && b.y < a.y + a.height;
        if (ovX && ovY) {
          const nx0 = Math.min(a.x, b.x);
          const ny0 = Math.min(a.y, b.y);
          const nx1 = Math.max(a.x + a.width, b.x + b.width);
          const ny1 = Math.max(a.y + a.height, b.y + b.height);
          list[i] = { x: nx0, y: ny0, width: nx1 - nx0, height: ny1 - ny0 };
          list.splice(j, 1);
          changed = true;
          break outer;
        }
      }
    }
  }
  return list;
}

export class Synth6kBaker {
  constructor(device, { ledger = null, maxNtcGridCacheBytes = 64 * 1024 * 1024 } = {}) {
    this.device = device;
    this.ledger = ledger;
    this.supportsBC = Boolean(device.features?.has?.('texture-compression-bc'));
    this.supportsASTC = Boolean(device.features?.has?.('texture-compression-astc'));
    this.supportsUnorm16 = Boolean(
      device.features?.has?.('texture-formats-tier1')
      || device.features?.has?.('unorm16-texture-formats'),
    );
    this._ready = false;
    this._commonReady = false;
    this._livingReady = false;
    this._livingFlowReady = false;
    this._detailPackReady = false;
    this._astcReady = false;
    this._ncaReady = false;
    this._v5ExtReady = false;
    this._v6NtcReady = false;
    this._legacyReady = false;
    this._commonP = null;
    this._livingP = null;
    this._livingFlowP = null;
    this._detailPackP = null;
    this._spotMultiP = null;
    this._ncaP = null;
    this._v5ExtP = null;
    this._v6NtcP = null;
    this._legacyP = null;
    this._astcP = null;
    this._modNca = null;
    this.pipelineCompileMs = 0;

    this._maxNtcGridCacheBytes = Math.max(0, Number(maxNtcGridCacheBytes) || 0);
    this._ntcGridCache = new Map();
    this._ntcGridCacheBytes = 0;

    this._deviceLost = false;
    this._deviceLostInfo = null;
    this._activeStage = null;
    this._pendingRejectors = new Set();
    this._opChain = Promise.resolve();
    this._disposed = false;

    if (device?.lost && typeof device.lost.then === 'function') {
      device.lost.then((info) => {
        this._deviceLost = true;
        this._deviceLostInfo = info ?? { reason: 'unknown', message: 'GPUDevice lost' };
        const err = new S6kDeviceLostError(this._deviceLostInfo, { stage: this._activeStage });
        for (const rej of [...this._pendingRejectors]) {
          try { rej(err); } catch {}
        }
        this._pendingRejectors.clear();
        if (!this._disposed) {
          this._cleanupOnDeviceLost();
        }
      }).catch(() => {});
    }

    this._fltBuf = null;
    this._presetBuf = null;
    this._ultraStage1Buf = null;
    this._ultraStage1Cap = 0;
    this._ultraOt3Buf = null;
    this._uRingBuf = null;
    this._uRingCpu = null;
    this._uRingOff = 0;
    this._uRingFlushed = 0;
    this._uRingHasUnwaited = false;
    this._dummyStorageR = null;
    this._dummyStorageW0 = null;
    this._dummyStorageW1 = null;
    this._dummyStorageW2 = null;
    this._dummyTex1x1A = null;
    this._dummyTex1x1B = null;
    this._dummyTex1x1R = null;
    this._alphaHistBuf = null;
    this._alphaScaleBuf = null;
    this._wrapSampler = null;
    this._clampSampler = null;
    this._ntcMlpBuf = null;
    this._ntcPbrBuf = null;
    this._ntcStatePool = new Map();
    this._ncaWeightsBuf = null;
    this._ncaWeightsCap = 0;
    this._ncaDummyState = null;
    this._ncaOctavePool = new Map();
    this._workPairCache = null;
    this._coarsePairCache = null;
    this._auxWorkCache = null;
    this._emissiveWorkCache = null;
    this._gltfWorkCache = null;
    this._deferredDestroy = [];
    this._inFlightTransients = new Set();
    this._bcStage0 = null;
    this._bcStage1 = null;
    this._bcStageCap = 0;
    this._pools = new Map();
    this._disposed = false;
    this._spotMultiReady = false;
    this._pSpotMipSubrect = null;
    this._pSpotEditMulti = null;
    this._spotMultiBgl = null;
    this._modLive = null;
    this._arBlendBgl = null;
    this._liveFlowBgl = null;
    this._pAntiRepeatFlow = null;
    this._neutralFlowTex = null;
    this._texConventions = new WeakMap();
    this._dpNormBgl = null;
    this._dpNormStateBgl = null;
    this._dpScalarBgl = null;
    this._dpRescaleBgl = null;
    this._pDetailPackNorm = null;
    this._pDetailPackNorm16State = null;
    this._pDetailPackScalar = null;
    this._pRescaleNormalRange = null;
  }

  getMemoryReport() {
    return this.ledger ? this.ledger.getMemoryReport() : null;
  }

  get isDeviceLost() {
    return this._deviceLost;
  }

  _assertNotLost() {
    if (this._deviceLost) {
      throw new S6kDeviceLostError(this._deviceLostInfo, { stage: this._activeStage });
    }
    if (this._disposed) {
      throw new S6kBakeError('Synth6kBaker has been disposed', { code: 'BAKER_DISPOSED', stage: this._activeStage });
    }
  }

  _raceLost(promise) {
    if (this._deviceLost) {
      promise?.catch?.(() => {});
      return Promise.reject(new S6kDeviceLostError(this._deviceLostInfo, { stage: this._activeStage }));
    }
    let rejectLost = null;
    const lostP = new Promise((_, reject) => {
      rejectLost = reject;
      this._pendingRejectors.add(reject);
    });
    return Promise.race([promise, lostP]).finally(() => {
      if (rejectLost) this._pendingRejectors.delete(rejectLost);
    });
  }

  _destroyAllInternalResources() {
    try {
      this._clearNtcGridCache();
      this._destroyPool();
      this._destroyNcaPool();
      this._destroyWorkScratch();
      this._bcStage0?.destroy();
      this._bcStage1?.destroy();
      this._ncaWeightsBuf?.destroy();
      this._ncaDummyState?.destroy();
      this._presetBuf?.destroy();
      this._ultraStage1Buf?.destroy();
      this._ultraOt3Buf?.destroy();
      this._uRingBuf?.destroy();
      this._fltBuf?.destroy();
      this._dummyStorageR?.destroy();
      this._dummyStorageW0?.destroy();
      this._dummyStorageW1?.destroy();
      this._dummyStorageW2?.destroy();
      this._dummyTex1x1A?.destroy();
      this._dummyTex1x1B?.destroy();
      this._dummyTex1x1R?.destroy();
      this._alphaHistBuf?.destroy();
      this._alphaScaleBuf?.destroy();
      this._ntcMlpBuf?.destroy();
      this._ntcPbrBuf?.destroy();
      this._neutralFlowTex?.destroy();
    } catch {}
    this._bcStage0 = null;
    this._bcStage1 = null;
    this._bcStageCap = 0;
    this._ncaWeightsBuf = null;
    this._ncaWeightsCap = 0;
    this._ncaDummyState = null;
    this._wrapSampler = null;
    this._clampSampler = null;
    this._ntcMlpBuf = null;
    this._ntcPbrBuf = null;
    this._neutralFlowTex = null;
    this._presetBuf = null;
    this._ultraStage1Buf = null;
    this._ultraOt3Buf = null;
    this._uRingBuf = null;
    this._uRingCpu = null;
    this._fltBuf = null;
    this._dummyStorageR = null;
    this._dummyStorageW0 = null;
    this._dummyStorageW1 = null;
    this._dummyStorageW2 = null;
    this._dummyTex1x1A = null;
    this._dummyTex1x1B = null;
    this._dummyTex1x1R = null;
    this._alphaHistBuf = null;
    this._alphaScaleBuf = null;
    this._pSpotMipSubrect = null;
    this._pSpotEditMulti = null;
    this._spotMultiBgl = null;
    this._modLive = null;
    this._arBlendBgl = null;
    this._liveFlowBgl = null;
    this._pAntiRepeatFlow = null;
    this._dpNormBgl = null;
    this._dpNormStateBgl = null;
    this._dpScalarBgl = null;
    this._dpRescaleBgl = null;
    this._pDetailPackNorm = null;
    this._pDetailPackNorm16State = null;
    this._pDetailPackScalar = null;
    this._pRescaleNormalRange = null;
    this._ready = false;
    this._commonReady = false;
    this._livingReady = false;
    this._livingFlowReady = false;
    this._detailPackReady = false;
    this._spotMultiReady = false;
    this._astcReady = false;
    this._ncaReady = false;
    this._v5ExtReady = false;
    this._v6NtcReady = false;
    this._legacyReady = false;
    this._commonP = null;
    this._livingP = null;
    this._livingFlowP = null;
    this._detailPackP = null;
    this._spotMultiP = null;
    this._ncaP = null;
    this._v5ExtP = null;
    this._v6NtcP = null;
    this._legacyP = null;
    this._astcP = null;
    this._modNca = null;
  }

  _cleanupOnDeviceLost() {
    this._destroyAllInternalResources();
  }

  /**
   * Serializes concurrent GPU operations on this baker (preserving bit-exact parallel bake parity!),
   * wraps work in WebGPU validation + out-of-memory error scopes, races device.lost cleanly,
   * and destroys any partially constructed output textures on failure or mid-flight dispose (0 B leak!).
   */
  _runGuarded(fn, { reentrant = false, wait = true } = {}) {
    const exec = async () => {
      this._assertNotLost();
      const { device } = this;
      const owned = [];
      const useScopes = Boolean(wait && !reentrant && typeof device.pushErrorScope === 'function');
      let scopesOpen = false;

      if (useScopes) {
        device.pushErrorScope('out-of-memory');
        device.pushErrorScope('validation');
        scopesOpen = true;
      }

      const destroyOwned = () => {
        for (const res of owned) {
          try { res?.destroy?.(); } catch {}
        }
        owned.length = 0;
      };

      try {
        const result = await fn(owned);
        if (scopesOpen) {
          scopesOpen = false;
          const [valErr, oomErr] = await this._raceLost(Promise.all([
            device.popErrorScope(),
            device.popErrorScope(),
          ]));
          if (oomErr || valErr) {
            destroyOwned();
            this._flushDeferredDestroy();
            if (this._disposed) {
              this._destroyAllInternalResources();
              throw new S6kBakeError('Synth6kBaker was disposed while operation was in flight', { code: 'BAKER_DISPOSED' });
            }
            const errs = [];
            if (oomErr) errs.push(`out-of-memory: ${oomErr.message || String(oomErr)}`);
            if (valErr) errs.push(`validation: ${valErr.message || String(valErr)}`);
            const stageSuffix = this._activeStage ? ` [stage=${this._activeStage}]` : '';
            throw new S6kBakeError(
              `WebGPU bake failed${stageSuffix} (${errs.join('; ')})`,
              { code: oomErr ? 'GPU_OOM' : 'GPU_VALIDATION', gpuErrors: errs, stage: this._activeStage },
            );
          }
        }
        this._assertNotLost();
        return result;
      } catch (err) {
        destroyOwned();
        if (scopesOpen) {
          scopesOpen = false;
          try {
            await Promise.allSettled([device.popErrorScope(), device.popErrorScope()]);
          } catch {}
        }
        try { this._flushDeferredDestroy(); } catch {}
        if (this._deviceLost && !(err instanceof S6kDeviceLostError)) {
          throw new S6kDeviceLostError(this._deviceLostInfo, { stage: this._activeStage });
        }
        if (err instanceof S6kBakeError && !err.stage && this._activeStage) {
          err.stage = this._activeStage;
        }
        if (this._disposed) {
          this._destroyAllInternalResources();
          if (!(err instanceof S6kBakeError)) {
            throw new S6kBakeError('Synth6kBaker was disposed while operation was in flight', { code: 'BAKER_DISPOSED', cause: err, stage: this._activeStage });
          }
        }
        throw err;
      } finally {
        if (!reentrant) {
          this._activeStage = null;
        }
        if (this._disposed) {
          destroyOwned();
          this._destroyAllInternalResources();
        }
      }
    };

    if (reentrant) return exec();
    const runP = this._opChain.then(exec, exec);
    this._opChain = runP.then(() => {}, () => {});
    return runP;
  }

  /**
   * Resolves requested output format with automatic mobile ASTC 4x4 fallback:
   *   'auto' / 'bc7' / 'bc7-rgba-unorm' -> bc7-rgba-unorm (if supportsBC) -> astc-4x4-unorm (if supportsASTC) -> rgba8unorm
   *   'astc' / 'astc-4x4-unorm'         -> astc-4x4-unorm (if supportsASTC) -> rgba8unorm
   *   'bc7+bc5'                         -> bc7+bc5 (if supportsBC) -> astc-4x4-unorm (if supportsASTC) -> rgba8unorm
   *   'rgba8'                           -> rgba8unorm
   */
  _resolveCompressedFormat(format = 'bc7', { allowBc5 = false } = {}) {
    const f = String(format || 'auto').toLowerCase();
    if (f === 'rgba8' || f === 'rgba8unorm') {
      return { kind: 'rgba8', format0: 'rgba8unorm', format1: 'rgba8unorm', isBC: false, isASTC: false, isCompressed: false, bc5Normals: false };
    }
    if (f === 'astc' || f === 'astc-4x4' || f === 'astc-4x4-unorm') {
      if (this.supportsASTC) {
        return { kind: 'astc', format0: 'astc-4x4-unorm', format1: 'astc-4x4-unorm', isBC: false, isASTC: true, isCompressed: true, bc5Normals: false };
      }
      return { kind: 'rgba8', format0: 'rgba8unorm', format1: 'rgba8unorm', isBC: false, isASTC: false, isCompressed: false, bc5Normals: false };
    }
    if (f === 'bc7+bc5') {
      if (this.supportsBC) {
        return { kind: 'bc7', format0: 'bc7-rgba-unorm', format1: allowBc5 ? 'bc5-rg-unorm' : 'bc7-rgba-unorm', isBC: true, isASTC: false, isCompressed: true, bc5Normals: allowBc5 };
      }
      if (this.supportsASTC) {
        return { kind: 'astc', format0: 'astc-4x4-unorm', format1: 'astc-4x4-unorm', isBC: false, isASTC: true, isCompressed: true, bc5Normals: false };
      }
      return { kind: 'rgba8', format0: 'rgba8unorm', format1: 'rgba8unorm', isBC: false, isASTC: false, isCompressed: false, bc5Normals: false };
    }
    if (f === 'bc7' || f === 'bc7-rgba-unorm' || f === 'auto') {
      if (this.supportsBC) {
        return { kind: 'bc7', format0: 'bc7-rgba-unorm', format1: 'bc7-rgba-unorm', isBC: true, isASTC: false, isCompressed: true, bc5Normals: false };
      }
      if (this.supportsASTC) {
        return { kind: 'astc', format0: 'astc-4x4-unorm', format1: 'astc-4x4-unorm', isBC: false, isASTC: true, isCompressed: true, bc5Normals: false };
      }
      return { kind: 'rgba8', format0: 'rgba8unorm', format1: 'rgba8unorm', isBC: false, isASTC: false, isCompressed: false, bc5Normals: false };
    }
    throw new S6kBakeError(`Unsupported Synth-6K texture format: "${format}" (expected 'auto', 'bc7', 'bc7+bc5', 'astc', or 'rgba8')`, { code: 'INVALID_FORMAT' });
  }

  _resolveProfileFormats(detailOpts, format = 'auto') {
    const { outputProfile, compression, normalPrecision } = detailOpts;
    if (outputProfile === 'pbr-2tex') {
      let reqFormat = format;
      if (compression === 'uncompressed') reqFormat = 'rgba8';
      else if (compression === 'astc') reqFormat = 'astc';
      else if (compression === 'bc') reqFormat = format === 'bc7+bc5' ? 'bc7+bc5' : 'bc7';
      const fmt = this._resolveCompressedFormat(reqFormat, { allowBc5: true });
      return {
        ...fmt,
        resolvedCompression: fmt.isBC ? 'bc' : (fmt.isASTC ? 'astc' : 'uncompressed'),
        formatNormal: fmt.format1,
        formatScalar: null,
        formatCompact: null,
      };
    }

    let resolvedCompression = 'uncompressed';
    if (compression === 'bc') {
      resolvedCompression = this.supportsBC ? 'bc' : 'uncompressed';
    } else if (compression === 'astc') {
      resolvedCompression = this.supportsASTC ? 'astc' : 'uncompressed';
    } else if (compression === 'auto') {
      if (this.supportsBC) resolvedCompression = 'bc';
      else if (this.supportsASTC) resolvedCompression = 'astc';
      else resolvedCompression = 'uncompressed';
    }

    const isBC = resolvedCompression === 'bc';
    const isASTC = resolvedCompression === 'astc';
    const isCompressed = isBC || isASTC;

    if (outputProfile === 'detail-hybrid') {
      const formatNormal = isBC
        ? 'bc5-rg-unorm'
        : (isASTC
          ? 'astc-4x4-unorm'
          : (normalPrecision === '16bit' ? (this.supportsUnorm16 ? 'rg16unorm' : 'rgba16float') : 'rg8unorm'));
      const formatScalar = isBC ? 'bc7-rgba-unorm' : (isASTC ? 'astc-4x4-unorm' : 'rgba8unorm');
      return {
        kind: resolvedCompression,
        resolvedCompression,
        format0: formatNormal,
        format1: formatScalar,
        formatNormal,
        formatScalar,
        formatCompact: null,
        isBC,
        isASTC,
        isCompressed,
        bc5Normals: isBC,
      };
    }

    // detail-compact-1tex
    const formatCompact = isBC ? 'bc7-rgba-unorm' : (isASTC ? 'astc-4x4-unorm' : 'rgba8unorm');
    return {
      kind: resolvedCompression,
      resolvedCompression,
      format0: formatCompact,
      format1: null,
      formatNormal: formatCompact,
      formatScalar: null,
      formatCompact,
      isBC,
      isASTC,
      isCompressed,
      bc5Normals: false,
    };
  }

  _createBuf(desc, cat = 'materials-scratch') {
    return this.ledger ? this.ledger.createBuffer(desc, cat) : this.device.createBuffer(desc);
  }

  _createTex(desc, cat = 'materials') {
    return this.ledger ? this.ledger.createTexture(desc, cat) : this.device.createTexture(desc);
  }

  _resetURing() {
    this._uRingOff = 0;
    this._uRingFlushed = 0;
  }

  _rotateURingBuf() {
    const oldBuf = this._uRingBuf;
    if (oldBuf) {
      this._retireTransientsAfterSubmit([oldBuf], false, true);
    }
    const size = this._uRingCpu ? this._uRingCpu.byteLength : (2 * 1024 * 1024);
    this._uRingBuf = this._createBuf({
      label: 's6k-uring',
      size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }, 'materials-scratch');
    this._resetURing();
  }

  _beginURingBatch(wait = true) {
    if (!wait) {
      this._uRingHasUnwaited = true;
      if (this._uRingOff > 1536 * 1024) {
        this._rotateURingBuf();
      }
      return;
    }
    if (this._uRingHasUnwaited) {
      if (this._uRingOff > 1536 * 1024) {
        this._rotateURingBuf();
      }
      return;
    }
    this._resetURing();
  }

  _pushUniform(data) {
    if (this._uRingOff + 256 > this._uRingCpu.byteLength) {
      throw new Error('Uniform ring overflow');
    }
    const off = this._uRingOff;
    const src = isArrayBuffer(data)
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this._uRingCpu.set(src, off);
    this._uRingOff += 256;
    return off;
  }

  _flushURing() {
    if (this._uRingOff > this._uRingFlushed) {
      const len = this._uRingOff - this._uRingFlushed;
      this.device.queue.writeBuffer(this._uRingBuf, this._uRingFlushed, this._uRingCpu, this._uRingFlushed, len);
      this._uRingFlushed = this._uRingOff;
    }
  }

  _bg(layout, list) {
    return this.device.createBindGroup({
      layout,
      entries: list.map((r, binding) => ({
        binding,
        resource: r === this._uRingBuf
          ? { buffer: r, offset: 0, size: 256 }
          : (r?.mapAsync ? { buffer: r } : r),
      })),
    });
  }

  _bgEntries(layout, pairs) {
    return this.device.createBindGroup({
      layout,
      entries: pairs.map(([binding, r]) => ({
        binding,
        resource: r === this._uRingBuf
          ? { buffer: r, offset: 0, size: 256 }
          : (r?.mapAsync ? { buffer: r } : r),
      })),
    });
  }

  _flushDeferredDestroy() {
    this._uRingHasUnwaited = false;
    if (this._deferredDestroy.length > 0) {
      for (const r of this._deferredDestroy) {
        try { r?.destroy?.(); } catch {}
      }
      this._deferredDestroy.length = 0;
    }
    if (this._inFlightTransients.size > 0) {
      for (const entry of [...this._inFlightTransients]) {
        entry.cleanup();
      }
    }
  }

  _retireTransient(res, wait = true) {
    if (!res) return;
    if (wait) {
      try { res.destroy(); } catch {}
      return;
    }
    this._retireTransientsAfterSubmit([res], false, true);
  }

  _retireTransientsAfterSubmit(resources, wait = true, submitted = true) {
    if (!resources || resources.length === 0) return;
    if (wait || !submitted || this._disposed || this._deviceLost) {
      for (const r of resources) {
        try { r?.destroy?.(); } catch {}
      }
      resources.length = 0;
      return;
    }
    const batch = resources.splice(0, resources.length);
    const entry = {
      destroyed: false,
      cleanup: () => {
        if (entry.destroyed) return;
        entry.destroyed = true;
        this._inFlightTransients.delete(entry);
        for (const r of batch) {
          try { r?.destroy?.(); } catch {}
        }
        batch.length = 0;
      },
    };
    this._inFlightTransients.add(entry);
    try {
      this.device.queue.onSubmittedWorkDone().then(entry.cleanup, entry.cleanup);
    } catch {
      entry.cleanup();
    }
  }

  _destroyWorkScratch() {
    this._flushDeferredDestroy();
    if (this._workPairCache) {
      this._workPairCache.tex0.destroy();
      this._workPairCache.tex1.destroy();
      this._workPairCache = null;
    }
    if (this._coarsePairCache) {
      this._coarsePairCache.tex0.destroy();
      this._coarsePairCache.tex1.destroy();
      this._coarsePairCache = null;
    }
    if (this._auxWorkCache) {
      this._auxWorkCache.texA.destroy();
      this._auxWorkCache.texB.destroy();
      this._auxWorkCache = null;
    }
    if (this._emissiveWorkCache) {
      this._emissiveWorkCache.tex.destroy();
      this._emissiveWorkCache = null;
    }
    if (this._gltfWorkCache) {
      this._gltfWorkCache.tex0.destroy();
      this._gltfWorkCache.tex1.destroy();
      this._gltfWorkCache.tex2.destroy();
      this._gltfWorkCache = null;
    }
  }

  _getWorkPair(w, mips, needRenderAttachment = false) {
    const reqRa = needRenderAttachment ? 1 : 0;
    if (
      this._workPairCache
      && this._workPairCache.w === w
      && this._workPairCache.mips >= mips
      && (this._workPairCache.ra >= reqRa)
    ) {
      return this._workPairCache;
    }
    if (this._workPairCache) {
      this._retireTransientsAfterSubmit([this._workPairCache.tex0, this._workPairCache.tex1], false, true);
    }
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
      | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST
      | (reqRa ? GPUTextureUsage.RENDER_ATTACHMENT : 0);
    this._workPairCache = {
      w,
      mips,
      ra: reqRa,
      tex0: this._createTex({ label: `s6k-work0-${w}`, size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials-scratch'),
      tex1: this._createTex({ label: `s6k-work1-${w}`, size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials-scratch'),
    };
    return this._workPairCache;
  }

  _getCoarsePair(cw, cMips) {
    if (this._coarsePairCache && this._coarsePairCache.w === cw && this._coarsePairCache.mips >= cMips) {
      return this._coarsePairCache;
    }
    if (this._coarsePairCache) {
      this._retireTransientsAfterSubmit([this._coarsePairCache.tex0, this._coarsePairCache.tex1], false, true);
    }
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
      | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
    this._coarsePairCache = {
      w: cw,
      mips: cMips,
      tex0: this._createTex({ label: `s6k-coarse0-${cw}`, size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage }, 'materials-scratch'),
      tex1: this._createTex({ label: `s6k-coarse1-${cw}`, size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage }, 'materials-scratch'),
    };
    return this._coarsePairCache;
  }

  _getAuxWorkPair(w, mips) {
    if (this._auxWorkCache && this._auxWorkCache.w === w && this._auxWorkCache.mips >= mips) {
      return this._auxWorkCache;
    }
    if (this._auxWorkCache) {
      this._retireTransientsAfterSubmit([this._auxWorkCache.texA, this._auxWorkCache.texB], false, true);
    }
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
      | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
    this._auxWorkCache = {
      w,
      mips,
      texA: this._createTex({ label: `s6k-auxA-${w}`, size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials-scratch'),
      texB: this._createTex({ label: `s6k-auxB-${w}`, size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials-scratch'),
    };
    return this._auxWorkCache;
  }

  _getEmissiveWork(w, mips) {
    if (this._emissiveWorkCache && this._emissiveWorkCache.w === w && this._emissiveWorkCache.mips >= mips) {
      return this._emissiveWorkCache.tex;
    }
    if (this._emissiveWorkCache) {
      this._retireTransientsAfterSubmit([this._emissiveWorkCache.tex], false, true);
    }
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
      | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
    const tex = this._createTex({ label: `s6k-emissive-${w}`, size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials-scratch');
    this._emissiveWorkCache = { w, mips, tex };
    return tex;
  }

  _getGltfWorkTriple(w, mips) {
    if (this._gltfWorkCache && this._gltfWorkCache.w === w && this._gltfWorkCache.mips >= mips) {
      return this._gltfWorkCache;
    }
    if (this._gltfWorkCache) {
      this._retireTransientsAfterSubmit([this._gltfWorkCache.tex0, this._gltfWorkCache.tex1, this._gltfWorkCache.tex2], false, true);
    }
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
      | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
    this._gltfWorkCache = {
      w,
      mips,
      tex0: this._createTex({ label: `s6k-gltf0-${w}`, size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials-scratch'),
      tex1: this._createTex({ label: `s6k-gltf1-${w}`, size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials-scratch'),
      tex2: this._createTex({ label: `s6k-gltf2-${w}`, size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials-scratch'),
    };
    return this._gltfWorkCache;
  }

  _ensureBcStage(minBytes) {
    const aligned = Math.max(4096, Math.ceil(minBytes / 256) * 256);
    if (!this._bcStage0 || this._bcStageCap < aligned) {
      const oldStage = [];
      if (this._bcStage0) oldStage.push(this._bcStage0);
      if (this._bcStage1) oldStage.push(this._bcStage1);
      if (oldStage.length > 0) this._retireTransientsAfterSubmit(oldStage, false, true);
      this._bcStageCap = aligned;
      const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC;
      this._bcStage0 = this._createBuf({ label: 's6k-bc-stage0', size: aligned, usage }, 'materials-scratch');
      this._bcStage1 = this._createBuf({ label: 's6k-bc-stage1', size: aligned, usage }, 'materials-scratch');
    }
  }

  _createTempReadStage(minBytes) {
    const aligned = Math.max(256, Math.ceil(minBytes / 256) * 256);
    return this._createBuf({
      label: 's6k-read-stage-tmp',
      size: aligned,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    }, 'materials-staging');
  }

  _getPool(tileW, dtcwtJ) {
    const jMax = Math.max(dtcwtJ, 3);
    const key = `${tileW}:${jMax}`;
    const existing = this._pools.get(key);
    if (existing) return existing;
    // Keep only 1 active scratch pool at a time so switching tile sizes never stacks transient VRAM!
    if (this._pools.size > 0) {
      const oldPoolBufs = [];
      for (const p of this._pools.values()) {
        for (const b of p.bufs) oldPoolBufs.push(b);
      }
      this._pools.clear();
      if (oldPoolBufs.length > 0) this._retireTransientsAfterSubmit(oldPoolBufs, false, true);
    }

    const S = GPUBufferUsage.STORAGE;
    const CS = GPUBufferUsage.COPY_SRC;
    const CD = GPUBufferUsage.COPY_DST;
    const pool = { tileW, dtcwtJ: jMax, bufs: [], bytes: 0 };
    const mk = (bytes, usage = S) => {
      const aligned = Math.max(16, Math.ceil(bytes / 16) * 16);
      const b = this._createBuf({ size: aligned, usage }, 'materials-scratch');
      pool.bufs.push(b);
      pool.bytes += aligned;
      return b;
    };

    const tileLen = tileW * tileW;
    pool.tileH      = mk(tileLen * 4, S | CS);
    pool.tileAlbR0  = mk(tileLen * 4);
    pool.tileAlbR1  = mk(tileLen * 4);
    pool.tileExtra  = mk(tileLen * 4);
    pool.tileAoVar  = mk(tileLen * 4);
    pool.tileMicro4 = mk(tileLen * 16); // float4 (L, C, R, 0) for full 3-channel complex-coherent detail!

    pool.wavTmpLo  = mk((tileLen >> 1) * 4);
    pool.wavTmpHi  = mk((tileLen >> 1) * 4);
    pool.wavZeroLL = mk(4 * ((tileW >> jMax) ** 2) * 4);
    const maxSubLen = Math.max((tileW >> 1) ** 2, 256 * 256);
    pool.uLogA = mk(6 * maxSubLen * 4);
    pool.uLogB = mk(6 * maxSubLen * 4);

    pool.wavLLBufs = [];
    pool.wavScafBands = [];
    pool.wavHeightBands = []; // Retained synthesized fine Height complex subbands for Hilbert coupling!
    pool.wavSynBands = [];
    for (let j = 1; j <= jMax; j++) {
      const wj = tileW >> j;
      pool.wavLLBufs.push(mk(4 * wj * wj * 4));
      pool.wavScafBands.push(mk(12 * wj * wj * 4));
      pool.wavHeightBands.push(mk(12 * wj * wj * 4, S | CS | CD));
      pool.wavSynBands.push(mk(12 * wj * wj * 4, S | CS | CD));
    }

    const macW = 512;
    pool.coarseMacBuf = mk(macW * macW * 16, S | CS);
    pool.cLL = [];
    pool.cA = [];
    pool.cB = [];
    for (let jc = 1; jc <= 5; jc++) {
      const wj = macW >> jc;
      pool.cLL.push(mk(4 * wj * wj * 4));
      pool.cA.push(mk(12 * wj * wj * 4, S | CS | CD));
      pool.cB.push(mk(12 * wj * wj * 4, S | CS | CD));
    }
    pool.cZeroLL16 = mk(4 * 16 * 16 * 4);

    const pyrMax = 1024 * 1024 + 512 * 512 + 256 * 256 + 128 * 128;
    pool.coarseMaxPyr = mk(pyrMax * 4);
    pool.coarseWeathA = mk(512 * 512 * 8);
    pool.coarseWeathB = mk(512 * 512 * 8);
    pool.h512Vec4Buf  = mk(512 * 512 * 16, S | CS);
    pool.cd0 = mk(64);
    pool.cd1 = mk(64);
    pool.cd2 = mk(64);

    this._pools.set(key, pool);
    return pool;
  }

  _destroyPool() {
    for (const p of this._pools.values()) {
      for (const b of p.bufs) b.destroy();
    }
    this._pools.clear();
  }

  _destroyNcaPool() {
    for (const pair of this._ncaOctavePool.values()) {
      pair[0].destroy();
      pair[1].destroy();
    }
    this._ncaOctavePool.clear();
    for (const tex of this._ntcStatePool.values()) {
      tex.destroy();
    }
    this._ntcStatePool.clear();
  }

  _getNtcStateTex(role, w) {
    const key = `${role}:${w}`;
    let tex = this._ntcStatePool.get(key);
    if (tex) return tex;
    // Evict previous non-pow2 tile sizes for the same role so transient VRAM never stacks!
    if ((w & (w - 1)) !== 0) {
      const prefix = `${role}:`;
      const evicted = [];
      for (const [k, oldTex] of [...this._ntcStatePool.entries()]) {
        if (k.startsWith(prefix) && k !== key) {
          const oldW = Number(k.slice(prefix.length));
          if ((oldW & (oldW - 1)) !== 0 && Math.abs(oldW - w) <= 64) {
            evicted.push(oldTex);
            this._ntcStatePool.delete(k);
          }
        }
      }
      if (evicted.length > 0) this._retireTransientsAfterSubmit(evicted, false, true);
    }
    tex = this._createTex({
      label: `s6k-ntc-${role}-${w}`,
      size: [w, w, 4],
      mipLevelCount: 1,
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    }, 'materials-scratch');
    this._ntcStatePool.set(key, tex);
    return tex;
  }

  _getNcaStatePair(w) {
    let pair = this._ncaOctavePool.get(w);
    if (pair) return pair;
    // Evict any previous non-power-of-two high-res tile pair (e.g. 1040 vs 1048) so transient VRAM never stacks!
    if ((w & (w - 1)) !== 0) {
      const evicted = [];
      for (const [k, oldPair] of [...this._ncaOctavePool.entries()]) {
        if ((k & (k - 1)) !== 0 && k !== w && Math.abs(k - w) <= 64) {
          evicted.push(oldPair[0], oldPair[1]);
          this._ncaOctavePool.delete(k);
        }
      }
      if (evicted.length > 0) this._retireTransientsAfterSubmit(evicted, false, true);
    }
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
    const a = this._createTex({ label: `s6k-nca-sA-${w}`, size: [w, w, 4], mipLevelCount: 1, format: 'rgba16float', usage }, 'materials-scratch');
    const b = this._createTex({ label: `s6k-nca-sB-${w}`, size: [w, w, 4], mipLevelCount: 1, format: 'rgba16float', usage }, 'materials-scratch');
    pair = [a, b];
    this._ncaOctavePool.set(w, pair);
    return pair;
  }

  _ensureNcaWeights(minBytes) {
    const aligned = Math.max(4096, Math.ceil(minBytes / 256) * 256);
    if (!this._ncaWeightsBuf || this._ncaWeightsCap < aligned) {
      if (this._ncaWeightsBuf) {
        this._retireTransientsAfterSubmit([this._ncaWeightsBuf], false, true);
      }
      this._ncaWeightsCap = aligned;
      this._ncaWeightsBuf = this._createBuf({
        label: 's6k-nca-weights',
        size: aligned,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      }, 'materials-scratch');
    }
    return this._ncaWeightsBuf;
  }

  _ensureCommonReady() {
    this._assertNotLost();
    if (this._commonReady) return Promise.resolve();
    if (this._commonP) return this._commonP;
    const t0 = performance.now();
    const { device } = this;

    const U = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    const URING_BYTES = 2 * 1024 * 1024;
    this._uRingCpu = new Uint8Array(URING_BYTES);
    this._uRingBuf = this._createBuf({ label: 's6k-uring', size: URING_BYTES, usage: U }, 'materials-scratch');

    this._dummyStorageW0 = this._createBuf({ size: 64, usage: GPUBufferUsage.STORAGE }, 'materials-scratch');
    this._dummyStorageW1 = this._createBuf({ size: 64, usage: GPUBufferUsage.STORAGE }, 'materials-scratch');
    this._dummyTex1x1A = this._createTex({
      size: [1, 1, 1],
      mipLevelCount: 1,
      format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    }, 'materials-scratch');
    this._dummyTex1x1B = this._createTex({
      size: [1, 1, 1],
      mipLevelCount: 1,
      format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    }, 'materials-scratch');
    this._dummyTex1x1R = this._createTex({
      size: [1, 1, 1],
      mipLevelCount: 1,
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING,
    }, 'materials-scratch');
    this._wrapSampler = device.createSampler({
      label: 's6k-wrap-linear',
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      magFilter: 'linear',
      minFilter: 'linear',
    });

    const BMAP = {
      d: { buffer: { type: 'uniform', hasDynamicOffset: true } },
      s: { buffer: { type: 'storage' } },
      t: { texture: { sampleType: 'float', viewDimension: '2d' } },
      w: { storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
    };
    const mkBgl = (spec) => device.createBindGroupLayout({
      entries: [...spec].map((ch, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, ...BMAP[ch] })),
    });

    this._mipBgl = mkBgl('dttwwss');
    this._ptBgl  = mkBgl('dtw');

    const modMip = device.createShaderModule({ label: 's6k-MIP_BCN', code: S6K_WGSL.MIP_BCN });
    const modPt  = device.createShaderModule({ label: 's6k-PASSTHROUGH', code: S6K_WGSL.PASSTHROUGH });

    const mkPipe = (bgl, module, entryPoint) => device.createComputePipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
      compute: { module, entryPoint },
    });

    const p = this._raceLost(Promise.all([
      mkPipe(this._mipBgl, modMip, 'cs_mip_joint'),
      mkPipe(this._mipBgl, modMip, 'cs_encode_bcn_pair'),
      mkPipe(this._ptBgl, modPt, 'cs_pt_resample'),
      mkPipe(this._ptBgl, modPt, 'cs_pt_mip'),
    ])).then(([pMipJoint, pEncodeBcn, pPtResample, pPtMip]) => {
      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this._pMipJoint = pMipJoint;
      this._pEncodeBcn = pEncodeBcn;
      this._pPtResample = pPtResample;
      this._pPtMip = pPtMip;
      this.pipelineCompileMs += performance.now() - t0;
      this._commonReady = true;
      this._ready = true;
    }, (err) => {
      this._commonP = null;
      this._uRingBuf?.destroy?.(); this._uRingBuf = null; this._uRingCpu = null;
      this._dummyStorageW0?.destroy?.(); this._dummyStorageW0 = null;
      this._dummyStorageW1?.destroy?.(); this._dummyStorageW1 = null;
      this._dummyTex1x1A?.destroy?.(); this._dummyTex1x1A = null;
      this._dummyTex1x1B?.destroy?.(); this._dummyTex1x1B = null;
      this._dummyTex1x1R?.destroy?.(); this._dummyTex1x1R = null;
      this._wrapSampler = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._commonP = p;
    return p;
  }

  _ensureLivingReady() {
    this._assertNotLost();
    if (this._livingReady) return Promise.resolve();
    if (this._livingP) return this._livingP;
    const p = (async () => {
      await this._ensureCommonReady();
      this._assertNotLost();
      if (this._livingReady) return;
      const t0 = performance.now();
      const { device } = this;
      this._liveBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
        ],
      });
      this._arBlendBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 6, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        ],
      });
      const modLive = device.createShaderModule({ label: 's6k-RUNTIME_LIVING', code: S6K_WGSL.RUNTIME_LIVING });
      this._modLive = modLive;
      const modSpotMip = device.createShaderModule({ label: 's6k-SPOT_MIP_SUBRECT', code: S6K_WGSL.SPOT_MIP_SUBRECT });
      const layoutLive = device.createPipelineLayout({ bindGroupLayouts: [this._liveBgl] });
      const layoutArBlend = device.createPipelineLayout({ bindGroupLayouts: [this._arBlendBgl] });
      [
        this._pLivingPreview,
        this._pSpotEdit,
        this._pAntiRepeat,
        this._pSpotMipSubrect,
      ] = await this._raceLost(Promise.all([
        device.createComputePipelineAsync({ layout: layoutLive, compute: { module: modLive, entryPoint: 'cs_apply_living_preview' } }),
        device.createComputePipelineAsync({ layout: layoutLive, compute: { module: modLive, entryPoint: 'cs_spot_edit' } }),
        device.createComputePipelineAsync({ layout: layoutArBlend, compute: { module: modLive, entryPoint: 'cs_antirepeat_blend' } }),
        device.createComputePipelineAsync({ layout: layoutLive, compute: { module: modSpotMip, entryPoint: 'cs_spot_mip_subrect' } }),
      ]));
      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this.pipelineCompileMs += performance.now() - t0;
      this._livingReady = true;
    })().catch((err) => {
      this._livingP = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._livingP = p;
    return p;
  }

  _ensureLivingFlowReady() {
    this._assertNotLost();
    if (this._livingFlowReady) return Promise.resolve();
    if (this._livingFlowP) return this._livingFlowP;
    const p = (async () => {
      await this._ensureLivingReady();
      this._assertNotLost();
      if (this._livingFlowReady) return;
      const t0 = performance.now();
      const { device } = this;
      this._liveFlowBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 5, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 6, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        ],
      });
      this._neutralFlowTex = this._createTex({
        label: 's6k-neutral-flow-1x1',
        size: [1, 1, 1],
        mipLevelCount: 1,
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      }, 'materials-scratch');
      device.queue.writeTexture(
        { texture: this._neutralFlowTex, mipLevel: 0 },
        new Uint8Array([255, 128, 0, 255]),
        { bytesPerRow: 4, rowsPerImage: 1 },
        [1, 1, 1],
      );
      const modLive = this._modLive ?? device.createShaderModule({ label: 's6k-RUNTIME_LIVING', code: S6K_WGSL.RUNTIME_LIVING });
      this._modLive = modLive;
      this._pAntiRepeatFlow = await this._raceLost(device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [this._liveFlowBgl] }),
        compute: { module: modLive, entryPoint: 'cs_antirepeat_flow' },
      }));
      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this.pipelineCompileMs += performance.now() - t0;
      this._livingFlowReady = true;
    })().catch((err) => {
      this._livingFlowP = null;
      this._neutralFlowTex?.destroy?.();
      this._neutralFlowTex = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._livingFlowP = p;
    return p;
  }

  _ensureDetailPackReady() {
    this._assertNotLost();
    if (this._detailPackReady) return Promise.resolve();
    if (this._detailPackP) return this._detailPackP;
    const p = (async () => {
      await this._ensureCommonReady();
      this._assertNotLost();
      if (this._detailPackReady) return;
      const t0 = performance.now();
      const { device } = this;
      this._dpNormBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        ],
      });
      this._dpNormStateBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        ],
      });
      this._dpScalarBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        ],
      });
      this._dpRescaleBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
        ],
      });
      const modDpNorm = device.createShaderModule({ label: 's6k-DETAIL_PACK_NORM', code: S6K_WGSL.DETAIL_PACK_NORM });
      const modDpNorm16 = device.createShaderModule({ label: 's6k-DETAIL_PACK_NORM16', code: S6K_WGSL.DETAIL_PACK_NORM16 });
      const modDpScalar = device.createShaderModule({ label: 's6k-DETAIL_PACK_SCALAR', code: S6K_WGSL.DETAIL_PACK_SCALAR });
      const modDpRescale = device.createShaderModule({ label: 's6k-RESCALE_NR', code: S6K_WGSL.RESCALE_NORMAL_RANGE });
      [
        this._pDetailPackNorm,
        this._pDetailPackNorm16State,
        this._pDetailPackScalar,
        this._pRescaleNormalRange,
      ] = await this._raceLost(Promise.all([
        device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [this._dpNormBgl] }), compute: { module: modDpNorm, entryPoint: 'cs_detail_pack_normal_buf' } }),
        device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [this._dpNormStateBgl] }), compute: { module: modDpNorm16, entryPoint: 'cs_detail_pack_normal16_state' } }),
        device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [this._dpScalarBgl] }), compute: { module: modDpScalar, entryPoint: 'cs_detail_pack_scalar_buf' } }),
        device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [this._dpRescaleBgl] }), compute: { module: modDpRescale, entryPoint: 'cs_rescale_normal_range' } }),
      ]));
      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this.pipelineCompileMs += performance.now() - t0;
      this._detailPackReady = true;
    })().catch((err) => {
      this._detailPackP = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._detailPackP = p;
    return p;
  }

  _ensureSpotMultiReady() {
    this._assertNotLost();
    if (this._spotMultiReady) return Promise.resolve();
    if (this._spotMultiP) return this._spotMultiP;
    const p = (async () => {
      await this._ensureLivingReady();
      this._assertNotLost();
      if (this._spotMultiReady) return;
      const t0 = performance.now();
      const { device } = this;
      this._spotMultiBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        ],
      });
      const modMulti = device.createShaderModule({ label: 's6k-SPOT_EDIT_MULTI', code: S6K_WGSL.SPOT_EDIT_MULTI });
      this._pSpotEditMulti = await this._raceLost(device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [this._spotMultiBgl] }),
        compute: { module: modMulti, entryPoint: 'cs_spot_edit_multi' },
      }));
      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this.pipelineCompileMs += performance.now() - t0;
      this._spotMultiReady = true;
    })().catch((err) => {
      this._spotMultiP = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._spotMultiP = p;
    return p;
  }

  _ensureAstcReady() {
    this._assertNotLost();
    if (this._astcReady) return Promise.resolve();
    if (this._astcP) return this._astcP;
    const commonP = this._ensureCommonReady();
    const t0 = performance.now();
    const { device } = this;
    const modAstc = device.createShaderModule({ label: 's6k-ASTC', code: S6K_WGSL.ASTC });
    const p = Promise.all([commonP]).then(() => {
      this._assertNotLost();
      const layoutAstc = device.createPipelineLayout({ bindGroupLayouts: [this._mipBgl] });
      return this._raceLost(device.createComputePipelineAsync({
        layout: layoutAstc,
        compute: { module: modAstc, entryPoint: 'cs_encode_astc_pair' },
      }));
    }).then((pipe) => {
      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this._pEncodeAstc = pipe;
      this.pipelineCompileMs += performance.now() - t0;
      this._astcReady = true;
    }, (err) => {
      this._astcP = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._astcP = p;
    return p;
  }

  _ensureNcaReady() {
    this._assertNotLost();
    if (this._ncaReady) return Promise.resolve();
    if (this._ncaP) return this._ncaP;
    const commonP = this._ensureCommonReady();
    const t0 = performance.now();
    const { device } = this;

    this._ncaDummyState = this._createTex({
      label: 's6k-nca-dummy',
      size: [1, 1, 4],
      mipLevelCount: 1,
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    }, 'materials-scratch');

    this._ncaBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
      ],
    });

    this._ncaAuxBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
      ],
    });

    const modNca = device.createShaderModule({ label: 's6k-NCA_PBR', code: S6K_WGSL.NCA_PBR });
    this._modNca = modNca;
    const layoutNca = device.createPipelineLayout({ bindGroupLayouts: [this._ncaBgl] });
    const layoutAux = device.createPipelineLayout({ bindGroupLayouts: [this._ncaAuxBgl] });
    const p = this._raceLost(Promise.all([
      commonP,
      device.createComputePipelineAsync({ layout: layoutNca, compute: { module: modNca, entryPoint: 'cs_nca_upsample' } }),
      device.createComputePipelineAsync({ layout: layoutNca, compute: { module: modNca, entryPoint: 'cs_nca_step' } }),
      device.createComputePipelineAsync({ layout: layoutNca, compute: { module: modNca, entryPoint: 'cs_nca_pack_pbr' } }),
      device.createComputePipelineAsync({ layout: layoutAux, compute: { module: modNca, entryPoint: 'cs_nca_pack_aux' } }),
    ])).then(([, pUp, pStep, pPack, pAux]) => {
      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this._pNcaUpsample = pUp;
      this._pNcaStep = pStep;
      this._pNcaPackPbr = pPack;
      this._pNcaPackAux = pAux;
      this.pipelineCompileMs += performance.now() - t0;
      this._ncaReady = true;
    }, (err) => {
      this._ncaP = null;
      this._ncaDummyState?.destroy?.();
      this._ncaDummyState = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._ncaP = p;
    return p;
  }

  _ensureV5ExtReady() {
    this._assertNotLost();
    if (this._v5ExtReady) return Promise.resolve();
    if (this._v5ExtP) return this._v5ExtP;
    const p = (async () => {
      await this._ensureNcaReady();
      this._assertNotLost();
      if (this._v5ExtReady) return;
      const t0 = performance.now();
      const { device } = this;

      this._alphaHistBuf = this._createBuf({
        label: 's6k-alpha-hist',
        size: ALPHA_HIST_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      }, 'materials-scratch');
      this._alphaScaleBuf = this._createBuf({
        label: 's6k-alpha-scale',
        size: ALPHA_SCALE_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      }, 'materials-scratch');

      const BMAP = {
        d: { buffer: { type: 'uniform', hasDynamicOffset: true } },
        s: { buffer: { type: 'storage' } },
        t: { texture: { sampleType: 'float', viewDimension: '2d' } },
        w: { storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
      };
      const mkBglMap = (pairs) => device.createBindGroupLayout({
        entries: pairs.map(([binding, ch]) => ({ binding, visibility: GPUShaderStage.COMPUTE, ...BMAP[ch] })),
      });

      this._mipExtBgl     = mkBglMap([[0, 'd'], [1, 't'], [2, 't'], [3, 'w'], [4, 'w'], [7, 't'], [8, 'w']]);
      this._alphaHistBgl  = mkBglMap([[0, 'd'], [7, 't'], [9, 's']]);
      this._alphaSolveBgl = mkBglMap([[0, 'd'], [9, 's'], [10, 's']]);
      this._alphaApplyBgl = mkBglMap([[0, 'd'], [7, 't'], [8, 'w'], [10, 's']]);

      this._ncaExtBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
          { binding: 5, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 6, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
        ],
      });

      this._gltfPackBgl = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
          { binding: 5, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 6, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
          { binding: 7, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 8, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 9, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 10, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
        ],
      });

      const modMipExt = device.createShaderModule({ label: 's6k-MIP_BCN_EXT', code: S6K_WGSL.MIP_BCN_EXT });
      const modNca = this._modNca;
      const mkPipe = (bgl, module, entryPoint) => device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
        compute: { module, entryPoint },
      });

      [
        this._pMipJointExt,
        this._pAlphaHist, this._pAlphaSolve, this._pAlphaApply,
        this._pEncodeBcnExt,
        this._pNcaPackExt,
        this._pPackGltfPbr,
      ] = await this._raceLost(Promise.all([
        mkPipe(this._mipExtBgl, modMipExt, 'cs_mip_joint_ext'),
        mkPipe(this._alphaHistBgl, modMipExt, 'cs_alpha_hist'),
        mkPipe(this._alphaSolveBgl, modMipExt, 'cs_alpha_solve'),
        mkPipe(this._alphaApplyBgl, modMipExt, 'cs_alpha_apply'),
        mkPipe(this._mipBgl, modMipExt, 'cs_encode_bcn_ext'),
        mkPipe(this._ncaExtBgl, modNca, 'cs_nca_pack_ext'),
        mkPipe(this._gltfPackBgl, modNca, 'cs_pack_gltf_pbr'),
      ]));

      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this.pipelineCompileMs += performance.now() - t0;
      this._v5ExtReady = true;
    })().catch((err) => {
      this._v5ExtP = null;
      this._alphaHistBuf?.destroy?.(); this._alphaHistBuf = null;
      this._alphaScaleBuf?.destroy?.(); this._alphaScaleBuf = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._v5ExtP = p;
    return p;
  }

  _ensureV6NtcReady() {
    this._assertNotLost();
    if (this._v6NtcReady) return Promise.resolve();
    if (this._v6NtcP) return this._v6NtcP;
    const ncaP = this._ensureNcaReady();
    const t0 = performance.now();
    const { device } = this;

    this._clampSampler = device.createSampler({
      label: 's6k-clamp-linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
    });

    this._ntcMlpBuf = this._createBuf({
      label: 's6k-ntc-mlp',
      size: S6K_NTCB_LIMITS.GPU_WORDS * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    }, 'materials-scratch');
    this._ntcPbrBuf = this._createBuf({
      label: 's6k-ntc-pbr-header',
      size: S6K_NCA_HEADER_WORDS * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    }, 'materials-scratch');

    this._ntcBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } },
      ],
    });

    const modNtc = device.createShaderModule({ label: 's6k-NTC_BLUEPRINT', code: S6K_WGSL.NTC_BLUEPRINT });
    const layoutNtc = device.createPipelineLayout({ bindGroupLayouts: [this._ntcBgl] });
    const p = this._raceLost(Promise.all([
      ncaP,
      device.createComputePipelineAsync({ layout: layoutNtc, compute: { module: modNtc, entryPoint: 'cs_ntc_decode' } }),
      device.createComputePipelineAsync({ layout: layoutNtc, compute: { module: modNtc, entryPoint: 'cs_ntc_init_fine' } }),
      device.createComputePipelineAsync({ layout: layoutNtc, compute: { module: modNtc, entryPoint: 'cs_ntc_fuse_residual' } }),
    ])).then(([, pDecode, pInitFine, pFuseResidual]) => {
      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this._pNtcDecode = pDecode;
      this._pNtcInitFine = pInitFine;
      this._pNtcFuseResidual = pFuseResidual;
      this.pipelineCompileMs += performance.now() - t0;
      this._v6NtcReady = true;
    }, (err) => {
      this._v6NtcP = null;
      this._ntcMlpBuf?.destroy?.(); this._ntcMlpBuf = null;
      this._ntcPbrBuf?.destroy?.(); this._ntcPbrBuf = null;
      this._clampSampler = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._v6NtcP = p;
    return p;
  }

  _ensureLegacyCoreReady() {
    this._assertNotLost();
    if (this._legacyReady) return Promise.resolve();
    if (this._legacyP) return this._legacyP;
    const p = (async () => {
      await this._ensureCommonReady();
      this._assertNotLost();
      if (this._legacyReady) return;
      const t0 = performance.now();
      const { device } = this;

      const U = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
      this._fltBuf = this._createBuf({ label: 's6k-flt', size: 192, usage: U }, 'materials-scratch');
      device.queue.writeBuffer(this._fltBuf, 0, SHARED_FILTER_F32);
      this._presetBuf = this._createBuf({ label: 's6k-preset', size: CORE_UNPACKED_BYTES, usage: U }, 'materials-scratch');

      this._ultraStage1Cap = (48 * 8 + 72 * 12) * 4; // max 1248 floats = 4992 B
      this._ultraStage1Buf = this._createBuf({
        label: 's6k-ultra-s1',
        size: this._ultraStage1Cap,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      }, 'materials-scratch');
      this._ultraOt3Buf = this._createBuf({
        label: 's6k-ultra-ot3',
        size: (49 + 7 * 64) * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      }, 'materials-scratch');

      this._dummyStorageR = this._createBuf({ size: 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }, 'materials-scratch');
      this._dummyStorageW2 = this._createBuf({ size: 64, usage: GPUBufferUsage.STORAGE }, 'materials-scratch');

      const BMAP = {
        u: { buffer: { type: 'uniform' } },
        d: { buffer: { type: 'uniform', hasDynamicOffset: true } },
        r: { buffer: { type: 'read-only-storage' } },
        s: { buffer: { type: 'storage' } },
        w: { storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } },
      };
      const mkBgl = (spec) => device.createBindGroupLayout({
        entries: [...spec].map((ch, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, ...BMAP[ch] })),
      });

      this._dwtBgl   = mkBgl('udrrss');
      this._s1Bgl    = mkBgl('udrssss');
      this._s2CasBgl = mkBgl('udrrrss');
      this._s2MacBgl = mkBgl('udrssssr');
      this._s3Bgl    = mkBgl('udrsrs');
      this._s4Bgl    = mkBgl('udrrs');
      this._s5Bgl    = mkBgl('udrrrrrrrww');

      const mkMod = (key) => device.createShaderModule({ label: `s6k-${key}`, code: S6K_WGSL[key] });
      const modDwt  = mkMod('DTCWT');
      const modS1   = mkMod('STAGE1');
      const modCas  = mkMod('STAGE2_CASCADE');
      const modMac  = mkMod('STAGE2_MACRO');
      const modS3   = mkMod('STAGE3_PDE');
      const modS4   = mkMod('STAGE4_AO');
      const modS5   = mkMod('STAGE5_PACK');

      const mkPipe = (bgl, module, entryPoint) => device.createComputePipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
        compute: { module, entryPoint },
      });

      [
        this._pDwtRowAna, this._pDwtColAna, this._pDwtColSyn, this._pDwtRowSyn, this._pBflyFwd, this._pBflyInv,
        this._pStage1, this._pDiagGradWrap, this._pDiagCavity,
        this._pKahaneFine, this._pKahaneCoarse,
        this._pPackCoarseMac, this._pAddCoarseField, this._pPackMicro, this._pApplyMorph, this._pBox512,
        this._pMaxMip, this._pPdeInit, this._pPdeStep,
        this._pHorizonAo, this._pStage5Pack,
      ] = await this._raceLost(Promise.all([
        mkPipe(this._dwtBgl, modDwt, 'cs_dwt_row_ana'),
        mkPipe(this._dwtBgl, modDwt, 'cs_dwt_col_ana'),
        mkPipe(this._dwtBgl, modDwt, 'cs_dwt_col_syn'),
        mkPipe(this._dwtBgl, modDwt, 'cs_dwt_row_syn'),
        mkPipe(this._dwtBgl, modDwt, 'cs_dtcwt_bfly_fwd'),
        mkPipe(this._dwtBgl, modDwt, 'cs_dtcwt_bfly_inv'),
        mkPipe(this._s1Bgl, modS1, 'cs_stage1_universal'),
        mkPipe(this._s1Bgl, modS1, 'cs_diag_grad_wrap'),
        mkPipe(this._s1Bgl, modS1, 'cs_diag_cavity'),
        mkPipe(this._s2CasBgl, modCas, 'cs_kahane_fine'),
        mkPipe(this._s2CasBgl, modCas, 'cs_kahane_coarse'),
        mkPipe(this._s2MacBgl, modMac, 'cs_pack_coarse_mac'),
        mkPipe(this._s2MacBgl, modMac, 'cs_add_coarse_field'),
        mkPipe(this._s2MacBgl, modMac, 'cs_pack_micro'),
        mkPipe(this._s2MacBgl, modMac, 'cs_apply_morphology'),
        mkPipe(this._s2MacBgl, modMac, 'cs_box_height512'),
        mkPipe(this._s3Bgl, modS3, 'cs_max_mip_down'),
        mkPipe(this._s3Bgl, modS3, 'cs_pde_init'),
        mkPipe(this._s3Bgl, modS3, 'cs_pde_step'),
        mkPipe(this._s4Bgl, modS4, 'cs_horizon_ao'),
        mkPipe(this._s5Bgl, modS5, 'cs_optics_ot_pack'),
      ]));

      if (this._disposed || this._deviceLost) {
        this._destroyAllInternalResources();
        this._assertNotLost();
      }
      this.pipelineCompileMs += performance.now() - t0;
      this._legacyReady = true;
    })().catch((err) => {
      this._legacyP = null;
      this._fltBuf?.destroy?.(); this._fltBuf = null;
      this._presetBuf?.destroy?.(); this._presetBuf = null;
      this._ultraStage1Buf?.destroy?.(); this._ultraStage1Buf = null;
      this._ultraOt3Buf?.destroy?.(); this._ultraOt3Buf = null;
      this._dummyStorageR?.destroy?.(); this._dummyStorageR = null;
      this._dummyStorageW2?.destroy?.(); this._dummyStorageW2 = null;
      if (this._disposed) this._destroyAllInternalResources();
      throw err;
    });
    this._legacyP = p;
    return p;
  }

  async ensureReady({ legacy = false, nca = false, living = false, v5Ext = false, v6Ntc = false, astc = false } = {}) {
    this._assertNotLost();
    const jobs = [this._ensureCommonReady()];
    if (nca) jobs.push(this._ensureNcaReady());
    if (v6Ntc) jobs.push(this._ensureV6NtcReady());
    if (v5Ext) jobs.push(this._ensureV5ExtReady());
    if (astc) jobs.push(this._ensureAstcReady());
    if (living) jobs.push(this._ensureLivingReady());
    if (legacy) jobs.push(this._ensureLegacyCoreReady());
    await this._raceLost(Promise.all(jobs));
  }

  _resolvePreset(input) {
    if (isUint8Array(input)) return decodeS6k(input);
    if (isArrayBuffer(input)) return decodeS6k(new Uint8Array(input));
    if (isFloat32Array(input)) {
      return { coreF32: input, sections: {}, slug: 'raw', totalBytes: input.byteLength };
    }
    if (ArrayBuffer.isView(input)) {
      return decodeS6k(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
    }
    if (isFloat32Array(input?.coreF32)) return input;
    throw new Error('Invalid Synth-6K v2 preset input (expected Uint8Array/ArrayBuffer .s6k, decoded preset, or Float32Array)');
  }

  _uploadPreset(decoded, { overrideOtEnabled = null, overrideDtcwtJ = null, overrideUnbounded = null } = {}) {
    const pData = (overrideOtEnabled !== null || overrideDtcwtJ !== null || overrideUnbounded !== null)
      ? new Float32Array(decoded.coreF32)
      : decoded.coreF32;
    if (overrideOtEnabled !== null) pData[W.OT_ENABLED] = overrideOtEnabled ? 1.0 : 0.0;
    if (overrideDtcwtJ !== null) pData[W.DTCWT_J] = overrideDtcwtJ;
    if (overrideUnbounded !== null) pData[W.UNBOUNDED] = overrideUnbounded ? 1.0 : 0.0;

    this.device.queue.writeBuffer(this._presetBuf, 0, pData.buffer, pData.byteOffset, CORE_UNPACKED_BYTES);

    let ultraS1Flags = 0;
    const ultraStage1Cpu = new Float32Array(48 * 8 + 72 * 12);
    if (decoded.sections?.HARM?.length) {
      ultraStage1Cpu.set(decoded.sections.HARM.subarray(0, 48 * 8), 0);
      ultraS1Flags |= 1;
    }
    if (decoded.sections?.ATOM?.length) {
      ultraStage1Cpu.set(decoded.sections.ATOM.subarray(0, 72 * 12), 48 * 8);
      ultraS1Flags |= 2;
    }
    if (ultraS1Flags) {
      this.device.queue.writeBuffer(this._ultraStage1Buf, 0, ultraStage1Cpu);
    }

    let ultraOt3Flag = 0;
    if (decoded.sections?.OT3P?.length) {
      const ot3 = new Float32Array(49 + 7 * 64);
      ot3.set(decoded.sections.OT3P.subarray(0, ot3.length));
      this.device.queue.writeBuffer(this._ultraOt3Buf, 0, ot3);
      ultraOt3Flag = 1;
    }
    return { pData, ultraS1Flags, ultraOt3Flag };
  }

  _mkDwtOff(d0, d1, d2, d3, a0, a1, a2, a3, sc = 1.0) {
    const ab = new ArrayBuffer(48);
    new Uint32Array(ab, 0, 8).set([d0, d1, d2, d3, a0, a1, a2, a3]);
    new Float32Array(ab, 32, 4).set([sc, 0, 0, 0]);
    return this._pushUniform(ab);
  }

  _mkCasOff(d0, d1, d2, d3, o0, o1, o2, o3, sched) {
    const ab = new ArrayBuffer(128);
    new Uint32Array(ab, 0, 4).set([d0, d1, d2, d3]);
    new Int32Array(ab, 16, 4).set([o0, o1, o2, o3]);
    if (sched) {
      const f = new Float32Array(ab, 32, 24);
      f.set([sched.sigEta[0], sched.sigEta[1], sched.sigEta[2], sched.sigEta[3]], 0);
      f.set([sched.sigEta[4], sched.sigEta[5], 0, 0], 4);
      f.set([sched.aScale[0], sched.aScale[1], sched.aScale[2], sched.aScale[3]], 8);
      f.set([sched.aScale[4], sched.aScale[5], 0, 0], 12);
      f.set([sched.lam2[0], sched.lam2[1], sched.lam2[2], sched.lam2[3]], 16);
      f.set([sched.lam2[4], sched.lam2[5], 0, 0], 20);
    }
    return this._pushUniform(ab);
  }

  _mkMacOff(o0, o1, o2, o3, p0, p1, p2, p3, f0 = 0, f1 = 0, f2 = 0, f3 = 0) {
    const ab = new ArrayBuffer(48);
    new Int32Array(ab, 0, 4).set([o0, o1, o2, o3]);
    new Uint32Array(ab, 16, 4).set([p0, p1, p2, p3]);
    new Float32Array(ab, 32, 4).set([f0, f1, f2, f3]);
    return this._pushUniform(ab);
  }

  _encodeDtcwtLevelFwd(pass, curW, level, srcTreesBuf, tmpLoBuf, tmpHiBuf, dstLLBuf, dstComplexBandsBuf, entryScale = 1.0) {
    const half = curW >> 1;
    const curLen = curW * curW;
    const halfLen = half * half;
    const treePairs = [[0, 0], [1, 1], [0, 1], [1, 0]];
    const u = this._uRingBuf, f = this._fltBuf, dR = this._dummyStorageR, dW = this._dummyStorageW0;

    const bgRow  = this._bg(this._dwtBgl, [f, u, srcTreesBuf, srcTreesBuf, tmpLoBuf, tmpHiBuf]);
    const bgCol0 = this._bg(this._dwtBgl, [f, u, tmpLoBuf, tmpLoBuf, dstLLBuf, dstComplexBandsBuf]);
    const bgCol1 = this._bg(this._dwtBgl, [f, u, tmpHiBuf, tmpHiBuf, dstComplexBandsBuf, dW]);
    const bgBfly = this._bg(this._dwtBgl, [f, u, dR, dR, dstComplexBandsBuf, dW]);

    for (let t = 0; t < 4; t++) {
      const [tx, ty] = treePairs[t];
      const srcOff = entryScale === 0.5 ? 0 : t * curLen;
      pass.setPipeline(this._pDwtRowAna);
      pass.setBindGroup(0, bgRow, [this._mkDwtOff(curW, curW, level, tx, srcOff, 0, 0, 0, entryScale)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(curW / 16), 1);

      pass.setPipeline(this._pDwtColAna);
      pass.setBindGroup(0, bgCol0, [this._mkDwtOff(half, curW, level, ty, 0, t * halfLen, t * halfLen, 0)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(half / 16), 1);

      pass.setBindGroup(0, bgCol1, [this._mkDwtOff(half, curW, level, ty, 0, 4 * halfLen + t * halfLen, 8 * halfLen + t * halfLen, 1)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(half / 16), 1);
    }

    pass.setPipeline(this._pBflyFwd);
    for (let s = 0; s < 3; s++) {
      const off = s * 4 * halfLen;
      pass.setBindGroup(0, bgBfly, [this._mkDwtOff(halfLen, 0, 0, 0, off, off, 0, 0)]);
      pass.dispatchWorkgroups(Math.ceil(halfLen / 256), 1, 1);
    }
  }

  _encodeDtcwtLevelInv(pass, curW, level, srcLLBuf, srcComplexBandsBuf, tmpLoBuf, tmpHiBuf, dstOutBuf, finalCollapse = false) {
    const half = curW >> 1;
    const curLen = curW * curW;
    const halfLen = half * half;
    const treePairs = [[0, 0], [1, 1], [0, 1], [1, 0]];
    const u = this._uRingBuf, f = this._fltBuf, dR = this._dummyStorageR, dW = this._dummyStorageW0;

    const bgBfly = this._bg(this._dwtBgl, [f, u, dR, dR, srcComplexBandsBuf, dW]);
    const bgCol0 = this._bg(this._dwtBgl, [f, u, srcLLBuf, srcComplexBandsBuf, tmpLoBuf, dW]);
    const bgCol1 = this._bg(this._dwtBgl, [f, u, srcComplexBandsBuf, srcComplexBandsBuf, tmpHiBuf, dW]);
    const bgRow  = this._bg(this._dwtBgl, [f, u, tmpLoBuf, tmpHiBuf, dstOutBuf, dW]);

    pass.setPipeline(this._pBflyInv);
    for (let s = 0; s < 3; s++) {
      const off = s * 4 * halfLen;
      pass.setBindGroup(0, bgBfly, [this._mkDwtOff(halfLen, 0, 0, 0, off, off, 0, 0)]);
      pass.dispatchWorkgroups(Math.ceil(halfLen / 256), 1, 1);
    }

    for (let t = 0; t < 4; t++) {
      const [tx, ty] = treePairs[t];
      pass.setPipeline(this._pDwtColSyn);
      pass.setBindGroup(0, bgCol0, [this._mkDwtOff(half, curW, level, ty, t * halfLen, t * halfLen, 0, 0)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(curW / 16), 1);

      pass.setBindGroup(0, bgCol1, [this._mkDwtOff(half, curW, level, ty, 4 * halfLen + t * halfLen, 8 * halfLen + t * halfLen, 0, 0)]);
      pass.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(curW / 16), 1);

      const dstOff = finalCollapse ? 0 : t * curLen;
      const accumFlag = finalCollapse && t > 0 ? 1 : 0;
      const outScale = finalCollapse ? 0.5 : 1.0;
      pass.setPipeline(this._pDwtRowSyn);
      pass.setBindGroup(0, bgRow, [this._mkDwtOff(curW, curW, level, tx, 0, 0, dstOff, accumFlag, outScale)]);
      pass.dispatchWorkgroups(Math.ceil(curW / 16), Math.ceil(curW / 16), 1);
    }
  }

  _mkBcnOff(d0, d1, d2, d3, m0 = 0, m1 = 0, m2 = 0, m3 = 0) {
    const ab = new ArrayBuffer(32);
    new Uint32Array(ab, 0, 4).set([d0 >>> 0, d1 >>> 0, d2 >>> 0, d3 >>> 0]);
    new Float32Array(ab, 16, 4).set([m0, m1, m2, m3]);
    return this._pushUniform(ab);
  }

  _getTexConventions(tex, layer = 0) {
    if (!tex || typeof tex !== 'object') return undefined;
    const byLayer = this._texConventions.get(tex);
    if (!(byLayer instanceof Map)) return undefined;
    const l = Number.isSafeInteger(layer) && layer >= 0 ? layer : 0;
    return byLayer.get(l);
  }

  _recordTexConventions(tex, layerOrConv = 0, maybeConv = undefined) {
    if (!tex || typeof tex !== 'object') return;
    let layer = 0;
    let conv = maybeConv;
    if (typeof layerOrConv === 'number') {
      layer = Number.isSafeInteger(layerOrConv) && layerOrConv >= 0 ? layerOrConv : 0;
      conv = maybeConv ?? {};
    } else if (layerOrConv && typeof layerOrConv === 'object') {
      conv = layerOrConv;
    } else {
      conv = {};
    }
    let byLayer = this._texConventions.get(tex);
    if (!(byLayer instanceof Map)) {
      byLayer = new Map();
      this._texConventions.set(tex, byLayer);
    }
    const prev = byLayer.get(layer);
    byLayer.set(layer, {
      linearAlbedoMips: conv.linearAlbedoMips !== undefined ? Boolean(conv.linearAlbedoMips) : (prev?.linearAlbedoMips ?? false),
      normalRange: conv.normalRange !== undefined ? normalizeNormalRange(conv.normalRange) : (prev?.normalRange ?? 1.0),
    });
  }

  _encodeMipChainRGBA8(pass, tex0, tex1, layer0, layer1, startW, startMip, mipLevelsToGen, {
    normalRange = 1.0,
    linearAlbedoMips = false,
  } = {}) {
    const vw = (t, l, m) => t.createView({ dimension: '2d', baseArrayLayer: l, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 });
    const m0 = normalRange < 0.9999 ? normalRange : 0.0;
    const m1 = linearAlbedoMips ? 1.0 : 0.0;
    pass.setPipeline(this._pMipJoint);
    for (let k = 0; k < mipLevelsToGen; k++) {
      const m = startMip + k;
      const srcW = Math.max(1, startW >> k);
      const dstW = Math.max(1, srcW >> 1);
      const uOff = this._mkBcnOff(dstW, dstW, srcW, srcW, m0, m1, 0, 0);
      pass.setBindGroup(0, this._bg(this._mipBgl, [
        this._uRingBuf, vw(tex0, layer0, m), vw(tex1, layer1, m), vw(tex0, layer0, m + 1), vw(tex1, layer1, m + 1), this._dummyStorageW0, this._dummyStorageW1,
      ]), [uOff]);
      pass.dispatchWorkgroups(Math.ceil(dstW / 8), Math.ceil(dstW / 8), 1);
    }
  }

  _encodeAlphaRefMip0(enc, extTex, w, h, alphaSlot, alphaCutoff = 0.5) {
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pAlphaHist);
    pass.setBindGroup(0, this._bgEntries(this._alphaHistBgl, [
      [0, this._uRingBuf],
      [7, extTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
      [9, this._alphaHistBuf],
    ]), [this._mkBcnOff(w, h, alphaSlot & 3, 1, alphaCutoff, 0, 0, 0)]);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), 1);
    pass.end();
  }

  _encodeAlphaCastanoMip(enc, extBoxTex, extScaledTex, mip, w, h, alphaSlot, alphaCutoff = 0.5, fallbackC0 = 1.0) {
    // Clear bins 0..255 (1024 B) and 256x256 Bayer sub-hist [264..65799] (262144 B)
    // while preserving [256..257] global mip-0 reference coverage!
    enc.clearBuffer(this._alphaHistBuf, 0, 1024);
    enc.clearBuffer(this._alphaHistBuf, 1056, 262144);
    const srcView = extBoxTex.createView({ dimension: '2d', baseMipLevel: mip, mipLevelCount: 1 });
    const dstView = extScaledTex.createView({ dimension: '2d', baseMipLevel: mip, mipLevelCount: 1 });
    const wgX = Math.ceil(w / 8);
    const wgY = Math.ceil(h / 8);

    const passH = enc.beginComputePass();
    passH.setPipeline(this._pAlphaHist);
    passH.setBindGroup(0, this._bgEntries(this._alphaHistBgl, [
      [0, this._uRingBuf],
      [7, srcView],
      [9, this._alphaHistBuf],
    ]), [this._mkBcnOff(w, h, alphaSlot & 3, 0, alphaCutoff, 0, 0, 0)]);
    passH.dispatchWorkgroups(wgX, wgY, 1);
    passH.end();

    const passS = enc.beginComputePass();
    passS.setPipeline(this._pAlphaSolve);
    passS.setBindGroup(0, this._bgEntries(this._alphaSolveBgl, [
      [0, this._uRingBuf],
      [9, this._alphaHistBuf],
      [10, this._alphaScaleBuf],
    ]), [this._mkBcnOff(w * h, 0, 0, 0, alphaCutoff, 0.5, 4.0, fallbackC0)]);
    passS.dispatchWorkgroups(1, 1, 1);
    passS.end();

    const passA = enc.beginComputePass();
    passA.setPipeline(this._pAlphaApply);
    passA.setBindGroup(0, this._bgEntries(this._alphaApplyBgl, [
      [0, this._uRingBuf],
      [7, srcView],
      [8, dstView],
      [10, this._alphaScaleBuf],
    ]), [this._mkBcnOff(w, h, alphaSlot & 3, 0, alphaCutoff, 0, 0, 0)]);
    passA.dispatchWorkgroups(wgX, wgY, 1);
    passA.end();
  }

  _encodeMipChainRGBA8Ext(enc, tex0, tex1, extBoxTex, extScaledTex, startW, startMip, mipLevelsToGen, {
    alphaSlot = -1,
    alphaCutoff = 0.5,
    fallbackC0 = 1.0,
    normalRange = 1.0,
    linearAlbedoMips = false,
  } = {}) {
    const vw = (t, m) => t.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 });
    const hasAlpha = alphaSlot >= 0 && alphaSlot < 4;
    const nrParam = normalRange < 0.9999 ? normalRange : 0.0;
    const linFlag = linearAlbedoMips ? 1.0 : 0.0;
    for (let k = 0; k < mipLevelsToGen; k++) {
      const m = startMip + k;
      const srcW = Math.max(1, startW >> k);
      const dstW = Math.max(1, srcW >> 1);
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pMipJointExt);
      pass.setBindGroup(0, this._bgEntries(this._mipExtBgl, [
        [0, this._uRingBuf],
        [1, vw(tex0, m)],
        [2, vw(tex1, m)],
        [3, vw(tex0, m + 1)],
        [4, vw(tex1, m + 1)],
        [7, vw(extBoxTex, m)],
        [8, vw(extBoxTex, m + 1)],
      ]), [this._mkBcnOff(dstW, dstW, srcW, srcW, alphaSlot, alphaCutoff, nrParam, linFlag)]);
      pass.dispatchWorkgroups(Math.ceil(dstW / 8), Math.ceil(dstW / 8), 1);
      pass.end();

      if (hasAlpha && extScaledTex) {
        this._encodeAlphaCastanoMip(enc, extBoxTex, extScaledTex, m + 1, dstW, dstW, alphaSlot, alphaCutoff, fallbackC0);
      }
    }
  }

  _encodeBcnUpload(enc, src0View, src1View, dstBc0, dstBc1, {
    srcW,
    srcH = srcW,
    dstX = 0,
    dstY = 0,
    dstLayer = 0,
    dstLayer0 = dstLayer,
    dstLayer1 = dstLayer,
    dstMip = 0,
    dstMip0 = dstMip,
    dstMip1 = dstMip,
    bc5Normals = false,
    enableMode5 = true,
    uniformWeights = false,
    tex0Mode5Alpha = false,
    tex0ColorAlpha = false,
    anisoSignAlign = false,
    anisoSignAlignTex0 = false,
    normalWeighted = false,
    detailHybrid = false,
    detailCompact = false,
    detailAlpha = 'height',
  }) {
    const write0 = Boolean(dstBc0 && dstLayer0 !== null && dstLayer0 !== undefined);
    const write1 = Boolean(dstBc1 && dstLayer1 !== null && dstLayer1 !== undefined);
    if (!write0 && !write1) return;

    const blocksX = Math.max(1, (srcW + 3) >> 2);
    const blocksY = Math.max(1, (srcH + 3) >> 2);
    const physW = blocksX << 2;
    const physH = blocksY << 2;
    const { bytesPerRow, strideVec4 } = bcnRowStrideVec4(physW);
    const neededBytes = bytesPerRow * blocksY;
    this._ensureBcStage(neededBytes);

    const useNormalWeighted = Boolean(normalWeighted && !bc5Normals && !uniformWeights && !anisoSignAlign);
    const useColorAlpha = Boolean(tex0ColorAlpha && write0 && !tex0Mode5Alpha && !anisoSignAlignTex0 && !detailHybrid && !detailCompact);
    const flags = (enableMode5 ? 1 : 0)
      | (bc5Normals ? 2 : 0)
      | (write0 ? 0 : 4)
      | (write1 ? 0 : 8)
      | (uniformWeights ? 16 : 0)
      | (tex0Mode5Alpha ? 32 : 0)
      | (anisoSignAlign ? 64 : 0)
      | (anisoSignAlignTex0 ? 128 : 0)
      | (useNormalWeighted ? 256 : 0)
      | (detailHybrid ? 512 : 0)
      | (detailCompact ? 1024 : 0)
      | (detailCompact && detailAlpha === 'ao' ? 2048 : 0)
      | (useColorAlpha ? 4096 : 0);
    const uOff = this._mkBcnOff(srcW, srcH, strideVec4, flags);
    const d1A = this._dummyTex1x1A.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const d1B = this._dummyTex1x1B.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const d1R = this._dummyTex1x1R.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });

    const useAstc = Boolean(isAstcGpuFormat(dstBc0?.format) || isAstcGpuFormat(dstBc1?.format));
    const useExtBcn = Boolean(!useAstc && !detailHybrid && !detailCompact && (tex0Mode5Alpha || anisoSignAlign || anisoSignAlignTex0 || useColorAlpha));
    if (useAstc && !this._pEncodeAstc) {
      throw new S6kBakeError('_encodeBcnUpload ASTC 4x4 requires await baker.ensureReady({ astc: true })');
    }
    if (useExtBcn && !this._pEncodeBcnExt) {
      throw new S6kBakeError('_encodeBcnUpload v5 extended flags require await baker.ensureReady({ v5Ext: true })');
    }
    const pass = enc.beginComputePass();
    pass.setPipeline(useAstc ? this._pEncodeAstc : (useExtBcn ? this._pEncodeBcnExt : this._pEncodeBcn));
    pass.setBindGroup(0, this._bg(this._mipBgl, [
      this._uRingBuf, src0View ?? d1R, src1View ?? d1R, d1A, d1B, this._bcStage0, this._bcStage1,
    ]), [uOff]);
    pass.dispatchWorkgroups(Math.ceil(blocksX / 8), Math.ceil(blocksY / 8), 1);
    pass.end();

    if (write0) {
      enc.copyBufferToTexture(
        { buffer: this._bcStage0, offset: 0, bytesPerRow, rowsPerImage: blocksY },
        { texture: dstBc0, mipLevel: dstMip0, origin: [dstX, dstY, dstLayer0] },
        [physW, physH, 1],
      );
    }
    if (write1) {
      enc.copyBufferToTexture(
        { buffer: this._bcStage1, offset: 0, bytesPerRow, rowsPerImage: blocksY },
        { texture: dstBc1, mipLevel: dstMip1, origin: [dstX, dstY, dstLayer1] },
        [physW, physH, 1],
      );
    }
  }

  _encodeDetailNormalUncompressed(enc, src1View, dstTex, {
    srcW,
    srcH = srcW,
    dstX = 0,
    dstY = 0,
    dstLayer = 0,
    dstMip = 0,
    formatNormal = 'rg8unorm',
  }) {
    const mode = formatNormal === 'rg16unorm' ? 1 : (formatNormal === 'rgba16float' ? 2 : 0);
    const bpp = mode === 2 ? 8 : (mode === 1 ? 4 : 2);
    const bytesPerRow = Math.ceil((srcW * bpp) / 256) * 256;
    const strideU32 = bytesPerRow >> 2;
    this._ensureBcStage(bytesPerRow * srcH);
    const uOff = this._mkBcnOff(srcW, srcH, strideU32, mode, 0, 0, 0, 0);
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pDetailPackNorm);
    pass.setBindGroup(0, this._bg(this._dpNormBgl, [this._uRingBuf, src1View, this._bcStage0]), [uOff]);
    const dispatchX = mode === 0 ? Math.ceil(((srcW + 1) >> 1) / 8) : Math.ceil(srcW / 8);
    pass.dispatchWorkgroups(dispatchX, Math.ceil(srcH / 8), 1);
    pass.end();
    enc.copyBufferToTexture(
      { buffer: this._bcStage0, offset: 0, bytesPerRow, rowsPerImage: srcH },
      { texture: dstTex, mipLevel: dstMip, origin: [dstX, dstY, dstLayer] },
      [srcW, srcH, 1],
    );
  }

  _encodeDetailNormal16FromState(enc, weightsBuf, stateTex, dstTex, {
    outW,
    srcOffX = 0,
    srcOffY = 0,
    dstX = 0,
    dstY = 0,
    dstLayer = 0,
    dstMip = 0,
    formatNormal = 'rgba16float',
    normalRange = 1.0,
  }) {
    const mode = formatNormal === 'rg16unorm' ? 1 : 2;
    const bpp = mode === 2 ? 8 : 4;
    const bytesPerRow = Math.ceil((outW * bpp) / 256) * 256;
    const strideU32 = bytesPerRow >> 2;
    this._ensureBcStage(bytesPerRow * outW);
    const viewArr = stateTex.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 4, baseMipLevel: 0, mipLevelCount: 1 });
    const nr = normalRange < 0.9999 ? normalRange : 0.0;
    const uOff = this._mkBcnOff(outW, outW, strideU32, mode, nr, srcOffX, srcOffY, 0);
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pDetailPackNorm16State);
    pass.setBindGroup(0, this._bg(this._dpNormStateBgl, [this._uRingBuf, weightsBuf, viewArr, this._bcStage0]), [uOff]);
    pass.dispatchWorkgroups(Math.ceil(outW / 8), Math.ceil(outW / 8), 1);
    pass.end();
    enc.copyBufferToTexture(
      { buffer: this._bcStage0, offset: 0, bytesPerRow, rowsPerImage: outW },
      { texture: dstTex, mipLevel: dstMip, origin: [dstX, dstY, dstLayer] },
      [outW, outW, 1],
    );
  }

  _encodeDetailScalarUncompressed(enc, src0View, src1View, dstTex, {
    srcW,
    srcH = srcW,
    dstX = 0,
    dstY = 0,
    dstLayer = 0,
    dstMip = 0,
    mode = 0, // 0=detail-hybrid scalar, 1=compact height, 2=compact ao
  }) {
    const bytesPerRow = Math.ceil((srcW * 4) / 256) * 256;
    const strideU32 = bytesPerRow >> 2;
    this._ensureBcStage(bytesPerRow * srcH);
    const uOff = this._mkBcnOff(srcW, srcH, strideU32, mode, 0, 0, 0, 0);
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pDetailPackScalar);
    pass.setBindGroup(0, this._bg(this._dpScalarBgl, [this._uRingBuf, src0View, src1View, this._bcStage1]), [uOff]);
    pass.dispatchWorkgroups(Math.ceil(srcW / 8), Math.ceil(srcH / 8), 1);
    pass.end();
    enc.copyBufferToTexture(
      { buffer: this._bcStage1, offset: 0, bytesPerRow, rowsPerImage: srcH },
      { texture: dstTex, mipLevel: dstMip, origin: [dstX, dstY, dstLayer] },
      [srcW, srcH, 1],
    );
  }

  _encodeRescaleNormalRange(enc, srcTex, dstTex, w, normalRange, { srcLayer = 0, dstLayer = 0 } = {}) {
    const uOff = this._mkBcnOff(w, w, 0, 0, normalRange, 0, 0, 0);
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pRescaleNormalRange);
    pass.setBindGroup(0, this._bg(this._dpRescaleBgl, [
      this._uRingBuf,
      srcTex.createView({ dimension: '2d', baseArrayLayer: srcLayer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }),
      dstTex.createView({ dimension: '2d', baseArrayLayer: dstLayer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }),
    ]), [uOff]);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(w / 8), 1);
    pass.end();
  }

  _emitDetailWorkMips(enc, work0, work1, {
    startMip = 0,
    count = 1,
    baseW,
    globalMipOffset = 0,
    qx = 0,
    qy = 0,
    dstTex0 = null,
    dstTex1 = null,
    dstLayer0 = 0,
    dstLayer1 = 0,
    mipCountNormal = 1,
    mipCountScalar = 1,
    detailOpts,
    fmt,
    stateTex = null,
    weightsBuf = null,
    stateOffX = 0,
    stateOffY = 0,
  }) {
    const isHybrid = detailOpts.outputProfile === 'detail-hybrid';
    const isCompact = detailOpts.outputProfile === 'detail-compact-1tex';
    const shift = (isHybrid && detailOpts.scalarScale === 0.5) ? 1 : 0;
    const write0Enabled = Boolean(dstTex0 && dstLayer0 !== null && dstLayer0 !== undefined);
    const write1Enabled = Boolean(dstTex1 && dstLayer1 !== null && dstLayer1 !== undefined);

    for (let k = 0; k < count; k++) {
      const wm = startMip + k;
      const globalMip = globalMipOffset + wm;
      const mw = Math.max(1, baseW >> wm);
      const sv0 = work0.createView({ dimension: '2d', baseMipLevel: wm, mipLevelCount: 1 });
      const sv1 = work1.createView({ dimension: '2d', baseMipLevel: wm, mipLevelCount: 1 });

      if (isHybrid) {
        const writeNormal = write0Enabled && globalMip < mipCountNormal;
        const writeScalar = write1Enabled && globalMip >= shift && (globalMip - shift) < mipCountScalar;
        if (!writeNormal && !writeScalar) continue;
        const dstMip0 = globalMip;
        const dstMip1 = globalMip - shift;

        if (fmt.isCompressed) {
          this._encodeBcnUpload(enc, sv0, sv1, writeNormal ? dstTex0 : null, writeScalar ? dstTex1 : null, {
            srcW: mw,
            dstX: qx * mw,
            dstY: qy * mw,
            dstLayer0: writeNormal ? dstLayer0 : null,
            dstLayer1: writeScalar ? dstLayer1 : null,
            dstMip0,
            dstMip1,
            detailHybrid: true,
            enableMode5: true,
          });
        } else {
          const normBpp = fmt.formatNormal === 'rgba16float' ? 8 : (fmt.formatNormal === 'rg16unorm' ? 4 : 2);
          const needNormB = writeNormal ? (Math.ceil((mw * normBpp) / 256) * 256 * mw) : 0;
          const needScalB = writeScalar ? (Math.ceil((mw * 4) / 256) * 256 * mw) : 0;
          if (needNormB > 0 || needScalB > 0) this._ensureBcStage(Math.max(needNormB, needScalB));
          if (writeNormal) {
            if (globalMip === 0 && detailOpts.normalPrecision === '16bit' && stateTex && weightsBuf) {
              this._encodeDetailNormal16FromState(enc, weightsBuf, stateTex, dstTex0, {
                outW: mw,
                srcOffX: stateOffX,
                srcOffY: stateOffY,
                dstX: qx * mw,
                dstY: qy * mw,
                dstLayer: dstLayer0,
                dstMip: 0,
                formatNormal: fmt.formatNormal,
                normalRange: detailOpts.normalRange,
              });
            } else {
              this._encodeDetailNormalUncompressed(enc, sv1, dstTex0, {
                srcW: mw,
                dstX: qx * mw,
                dstY: qy * mw,
                dstLayer: dstLayer0,
                dstMip: dstMip0,
                formatNormal: fmt.formatNormal,
              });
            }
          }
          if (writeScalar) {
            this._encodeDetailScalarUncompressed(enc, sv0, sv1, dstTex1, {
              srcW: mw,
              dstX: qx * mw,
              dstY: qy * mw,
              dstLayer: dstLayer1,
              dstMip: dstMip1,
              mode: 0,
            });
          }
        }
      } else if (isCompact) {
        if (!write0Enabled || globalMip >= mipCountNormal) continue;
        if (fmt.isCompressed) {
          this._encodeBcnUpload(enc, sv0, sv1, null, dstTex0, {
            srcW: mw,
            dstX: qx * mw,
            dstY: qy * mw,
            dstLayer0: null,
            dstLayer1: dstLayer0,
            dstMip1: globalMip,
            detailCompact: true,
            detailAlpha: detailOpts.detailAlpha,
            enableMode5: true,
            normalWeighted: true,
          });
        } else {
          this._encodeDetailScalarUncompressed(enc, sv0, sv1, dstTex0, {
            srcW: mw,
            dstX: qx * mw,
            dstY: qy * mw,
            dstLayer: dstLayer0,
            dstMip: globalMip,
            mode: detailOpts.detailAlpha === 'ao' ? 2 : 1,
          });
        }
      }
    }
  }

  _computeFlowMaxTurnRates(rgba, width, height) {
    return computeFlowMaxTurnRates(rgba, width, height);
  }

  _uploadFlowTexture(flowTex) {
    if (!flowTex) {
      return {
        tex: this._neutralFlowTex,
        width: 1,
        height: 1,
        maxTurnU: FLOW_FLAT_TURN_SENTINEL,
        maxTurnV: FLOW_FLAT_TURN_SENTINEL,
        transient: null,
      };
    }
    if (typeof flowTex === 'object' && typeof flowTex.createView === 'function') {
      return {
        tex: flowTex,
        width: flowTex.width,
        height: flowTex.height,
        maxTurnU: 0,
        maxTurnV: 0,
        transient: null,
      };
    }
    if (typeof flowTex === 'object' && flowTex.data && Number.isSafeInteger(flowTex.width) && Number.isSafeInteger(flowTex.height)) {
      const { width, height } = flowTex;
      if (width < 1 || height < 1) {
        throw new S6kSizeError(`Invalid flowTex dimensions: ${width}x${height}`);
      }
      const raw = isUint8Array(flowTex.data)
        ? flowTex.data
        : (isArrayBuffer(flowTex.data)
          ? new Uint8Array(flowTex.data)
          : new Uint8Array(flowTex.data.buffer, flowTex.data.byteOffset || 0, flowTex.data.byteLength));
      const pxCount = width * height;
      const channels = flowTex.channels ?? (raw.byteLength === pxCount * 2 ? 2 : 4);
      let rgba;
      if (channels === 2) {
        if (raw.byteLength < pxCount * 2) {
          throw new S6kBakeError(`flowTex 2-channel data too small: ${raw.byteLength} B < ${pxCount * 2} B`);
        }
        rgba = new Uint8Array(pxCount * 4);
        for (let i = 0; i < pxCount; i++) {
          rgba[i * 4] = raw[i * 2];
          rgba[i * 4 + 1] = raw[i * 2 + 1];
          rgba[i * 4 + 2] = 0;
          rgba[i * 4 + 3] = 255;
        }
      } else if (channels === 4) {
        if (raw.byteLength < pxCount * 4) {
          throw new S6kBakeError(`flowTex 4-channel data too small: ${raw.byteLength} B < ${pxCount * 4} B`);
        }
        rgba = raw;
      } else {
        throw new S6kBakeError(`Unsupported flowTex channels=${channels} (expected 2 or 4)`);
      }
      const { maxTurnU, maxTurnV } = computeFlowMaxTurnRates(rgba, width, height);
      const tmp = this._createTex({
        label: `s6k-flow-upload-${width}x${height}`,
        size: [width, height, 1],
        mipLevelCount: 1,
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      }, 'materials-scratch');
      this.device.queue.writeTexture(
        { texture: tmp, mipLevel: 0 },
        rgba,
        { bytesPerRow: width * 4, rowsPerImage: height },
        [width, height, 1],
      );
      return { tex: tmp, width, height, maxTurnU, maxTurnV, transient: tmp };
    }
    throw new S6kBakeError('Invalid flowTex: expected GPUTexture or { data: Uint8Array, width, height, channels?: 2 | 4 }');
  }

  _uploadMesoTexture(decoded, owned = null) {
    const meso = decoded?.sections?.MESO;
    if (!meso || !isUint8Array(meso.rgba) || !Number.isSafeInteger(meso.width) || !Number.isSafeInteger(meso.height) || meso.width < 1 || meso.height < 1) {
      return null;
    }
    const { width, height, rgba } = meso;
    if (rgba.byteLength < width * height * 4) {
      throw new S6kBakeError(`Invalid MESO section payload: ${rgba.byteLength} B < ${width * height * 4} B (${width}x${height})`, { code: 'INVALID_MESO' });
    }
    const mesoTex = this._createTex({
      label: `s6k-meso-${decoded.slug || 'material'}-${width}x${height}`,
      size: [width, height, 1],
      mipLevelCount: 1,
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
    }, 'materials');
    owned?.push(mesoTex);
    this.device.queue.writeTexture(
      { texture: mesoTex, mipLevel: 0, origin: [0, 0, 0] },
      rgba,
      { bytesPerRow: width * 4, rowsPerImage: height },
      [width, height, 1],
    );
    return {
      mesoTex,
      mesoTileMm: meso.mesoTileMm,
      mesoNormalRange: meso.mesoNormalRange,
      mesoBytes: width * height * 4,
    };
  }

  _buildDetailResultMeta({
    detailOpts,
    fmt,
    size,
    mipCountNormal,
    mipCountScalar,
    scalarSize,
    tex0,
    tex1,
    targetTex0,
    targetTex1,
    targetLayer0,
    targetLayer1,
    writeTex0,
    writeTex1,
    mesoInfo = null,
  }) {
    const isHybrid = detailOpts.outputProfile === 'detail-hybrid';
    const isCompact = detailOpts.outputProfile === 'detail-compact-1tex';
    const normalTex = isHybrid ? tex0 : (isCompact ? tex0 : tex1);
    const scalarTex = isHybrid ? tex1 : null;
    const compactTex = isCompact ? tex0 : null;
    const formatNormal = isHybrid ? fmt.formatNormal : (isCompact ? fmt.formatCompact : fmt.format1);
    const formatScalar = isHybrid ? fmt.formatScalar : null;
    const formatCompact = isCompact ? fmt.formatCompact : null;

    let residentBytes = mesoInfo ? mesoInfo.mesoBytes : 0;
    if (isHybrid) {
      if (writeTex0) residentBytes += textureMipChainBytes(size, mipCountNormal, formatNormal);
      if (writeTex1) residentBytes += textureMipChainBytes(scalarSize, mipCountScalar, formatScalar);
    } else if (isCompact) {
      if (writeTex0) residentBytes += textureMipChainBytes(size, mipCountNormal, formatCompact);
    } else {
      if (writeTex0) residentBytes += textureMipChainBytes(size, mipCountNormal, fmt.format0);
      if (writeTex1) residentBytes += textureMipChainBytes(size, mipCountNormal, fmt.format1);
    }

    const resolveReadTarget = (which) => {
      if (isCompact) {
        if (which === 1 || which === '1' || which === 'tex1' || which === 'scalar') {
          throw new Error('detail-compact-1tex has no scalarTex / tex1');
        }
        return { tex: compactTex, layer: targetLayer0, baseSize: size, fmt: formatCompact };
      }
      if (isHybrid) {
        const isScalar = (which === 1 || which === '1' || which === 'tex1' || which === 'scalar');
        if (isScalar) {
          if (!writeTex1 || !scalarTex) throw new Error('scalarTex was not written');
          return { tex: scalarTex, layer: targetLayer1, baseSize: scalarSize, fmt: formatScalar };
        }
        if (!writeTex0 || !normalTex) throw new Error('normalTex was not written');
        return { tex: normalTex, layer: targetLayer0, baseSize: size, fmt: formatNormal };
      }
      const is1 = (which === 1 || which === '1' || which === 'tex1' || which === 'normal');
      if (is1) {
        if (!writeTex1 || !tex1) throw new Error('tex1 was not written (targetLayer1 === null)');
        return { tex: tex1, layer: targetLayer1, baseSize: size, fmt: fmt.format1 };
      }
      if (!writeTex0 || !tex0) throw new Error('tex0 was not written (targetLayer0 === null)');
      return { tex: tex0, layer: targetLayer0, baseSize: size, fmt: fmt.format0 };
    };

    const conv = { linearAlbedoMips: detailOpts.linearAlbedoMips, normalRange: detailOpts.normalRange };
    const outTex0 = isCompact ? compactTex : (isHybrid ? normalTex : tex0);
    const outTex1 = isCompact ? null : (isHybrid ? scalarTex : tex1);
    if (writeTex0 && outTex0) this._recordTexConventions(outTex0, targetLayer0, conv);
    if (writeTex1 && outTex1) this._recordTexConventions(outTex1, targetLayer1, conv);

    return {
      tex0: isCompact ? compactTex : tex0,
      tex1: isCompact ? null : tex1,
      albedoRoughTex: (isHybrid || isCompact) ? null : tex0,
      normalAoHeightTex: (isHybrid || isCompact) ? null : tex1,
      normalTex,
      scalarTex,
      compactTex,
      mesoTex: mesoInfo?.mesoTex ?? null,
      ...(mesoInfo ? {
        mesoTileMm: mesoInfo.mesoTileMm,
        mesoNormalRange: mesoInfo.mesoNormalRange,
      } : null),
      format0: isCompact ? formatCompact : (isHybrid ? formatNormal : fmt.format0),
      format1: isCompact ? null : (isHybrid ? formatScalar : fmt.format1),
      formatNormal,
      formatScalar,
      formatCompact,
      outputProfile: detailOpts.outputProfile,
      compression: fmt.resolvedCompression,
      normalRange: detailOpts.normalRange,
      linearAlbedoMips: detailOpts.linearAlbedoMips,
      ...(isHybrid ? {
        scalarScale: detailOpts.scalarScale,
        normalPrecision: detailOpts.normalPrecision,
        normalSize: size,
        scalarSize,
        mipCountNormal,
        mipCountScalar,
      } : null),
      ...(isCompact ? {
        detailAlpha: detailOpts.detailAlpha,
      } : null),
      layer0: writeTex0 ? targetLayer0 : null,
      layer1: (!isCompact && writeTex1) ? targetLayer1 : null,
      isBC: fmt.isBC,
      isASTC: fmt.isASTC,
      isCompressed: fmt.isCompressed,
      mipCount: mipCountNormal,
      residentBytes,
      residentMiB: +(residentBytes / 1048576).toFixed(3),
      readMipRGBA8: (which = 0, mip = 0) => {
        const tgt = resolveReadTarget(which);
        if (tgt.fmt !== 'rgba8unorm') {
          throw new Error(`Use readMipRawBytes() for non-rgba8unorm format "${tgt.fmt}"`);
        }
        return this.readTextureMipRGBA8(tgt.tex, mip, Math.max(1, tgt.baseSize >> mip), tgt.layer);
      },
      readMipRawBytes: (which = 0, mip = 0) => {
        const tgt = resolveReadTarget(which);
        return this.readTextureMipRaw(tgt.tex, mip, Math.max(1, tgt.baseSize >> mip), tgt.layer, isCompressedGpuFormat(tgt.fmt));
      },
      destroy: () => {
        if (!targetTex0 && tex0) tex0.destroy();
        if (!isCompact && !targetTex1 && tex1 && tex1 !== tex0) tex1.destroy();
        if (mesoInfo?.mesoTex) mesoInfo.mesoTex.destroy();
      },
    };
  }

  // Runs global pre-passes once per material: Coarse 512^2 Mac + 1024^2 Max-Height Pyramid + 512^2 Weathering PDE
  _runGlobalPrepasses(pData, pool, { size, seedOffset = 0, ultraS1Flags = 0 }) {
    const { device } = this;
    const presetBuf = this._presetBuf;
    const u = this._uRingBuf, dR = this._dummyStorageR, dW = this._dummyStorageW0;
    const dtcwtJ = Math.max(0, Math.min(3, Math.round(pData[W.DTCWT_J])));
    const pdeSteps = Math.max(0, Math.min(16, Math.round(pData[W.PDE_STEPS])));
    const coarseSchedule = buildCoarseCascadeSchedule(pData);

    const {
      tileAoVar, tileAlbR0, tileAlbR1, tileExtra, wavTmpLo, wavTmpHi, uLogA, uLogB,
      coarseMacBuf, cLL, cA, cB, cZeroLL16, coarseMaxPyr, coarseWeathA, coarseWeathB, cd0, cd1, cd2,
    } = pool;

    const macW = 512;
    let hasCoarseMac = false;
    if (dtcwtJ >= 3 && size >= macW) {
      for (let i = W.RMS_COARSE; i < W.RMS_COARSE + 96; i++) {
        if (pData[i] > 1e-6) { hasCoarseMac = true; break; }
      }
      if (!hasCoarseMac) {
        for (let i = W.RMS_J8; i < W.RMS_J8 + 4; i++) {
          if (pData[i] > 1e-6) { hasCoarseMac = true; break; }
        }
      }
    }

    if (hasCoarseMac) {
      const encC = device.createCommandEncoder();
      const runCoarseKahane = (passC, ch, dstArr, refArr) => {
        passC.setPipeline(this._pKahaneCoarse);
        let curULogIn = uLogA;
        let curULogOut = uLogB;
        for (let jc = 5; jc >= 1; jc--) {
          const wj = macW >> jc;
          const jGlob = 3 + jc;
          const uOff = this._mkCasOff(wj, size, jGlob, ch, jc < 5 ? 1 : 0, refArr ? 1 : 0, seedOffset, 0, coarseSchedule[jc]);
          passC.setBindGroup(0, this._bg(this._s2CasBgl, [
            presetBuf, u, jc < 5 ? dstArr[jc] : dR, refArr ? refArr[jc - 1] : dR, jc < 5 ? curULogIn : dR, dstArr[jc - 1], curULogOut,
          ]), [uOff]);
          passC.dispatchWorkgroups(Math.ceil(wj / 8), Math.ceil(wj / 8), 1);
          const tmp = curULogIn; curULogIn = curULogOut; curULogOut = tmp;
        }
      };

      const bgPackMac = this._bg(this._s2MacBgl, [presetBuf, u, tileAoVar, coarseMacBuf, dW, tileAlbR0, tileAlbR1, tileExtra]);
      const invertAndPackCoarse = (passC, bandArr, ch) => {
        for (let jc = 5; jc >= 1; jc--) {
          const curW = macW >> (jc - 1);
          const inLL = jc === 5 ? cZeroLL16 : cLL[jc - 1];
          const dstB = jc === 1 ? tileAoVar : cLL[jc - 2];
          this._encodeDtcwtLevelInv(passC, curW, jc, inLL, bandArr[jc - 1], wavTmpLo, wavTmpHi, dstB, jc === 1);
        }
        passC.setPipeline(this._pPackCoarseMac);
        passC.setBindGroup(0, bgPackMac, [this._mkMacOff(0, 0, macW, size, ch, macW, 0, 0)]);
        passC.dispatchWorkgroups(Math.ceil(macW / 8), Math.ceil(macW / 8), 1);
      };

      const pass0 = encC.beginComputePass();
      runCoarseKahane(pass0, 0, cA, null);
      pass0.end();
      for (let jc = 0; jc < 5; jc++) {
        const wj = macW >> (jc + 1);
        encC.copyBufferToBuffer(cA[jc], 0, cB[jc], 0, 12 * wj * wj * 4);
      }
      const pass1 = encC.beginComputePass();
      invertAndPackCoarse(pass1, cB, 0);
      runCoarseKahane(pass1, 1, cB, cA);
      runCoarseKahane(pass1, 2, cA, cB);
      invertAndPackCoarse(pass1, cB, 1);
      invertAndPackCoarse(pass1, cA, 2);
      runCoarseKahane(pass1, 3, cA, null);
      invertAndPackCoarse(pass1, cA, 3);
      pass1.end();
      this._flushURing();
      device.queue.submit([encC.finish()]);
    }

    const coarseW = Math.min(size, 1024);
    const m0Len = coarseW * coarseW;
    const m1Len = (coarseW >> 1) * (coarseW >> 1);
    const m2Len = (coarseW >> 2) * (coarseW >> 2);
    const mOffs = [0, m0Len, m0Len + m1Len, m0Len + m1Len + m2Len];
    const weathW = coarseW >= 1024 ? (coarseW >> 1) : coarseW;
    const weathHOff = coarseW >= 1024 ? mOffs[1] : 0;

    let finalCoarseWeath = coarseWeathA;
    {
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();

      const abTileC = new ArrayBuffer(32);
      new Int32Array(abTileC, 0, 4).set([0, 0, coarseW, coarseW]);
      new Uint32Array(abTileC, 16, 4).set([seedOffset, 1, 0, ultraS1Flags]);
      pass.setPipeline(this._pStage1);
      pass.setBindGroup(0, this._bg(this._s1Bgl, [presetBuf, u, this._ultraStage1Buf, coarseMaxPyr, cd0, cd1, cd2]), [this._pushUniform(abTileC)]);
      pass.dispatchWorkgroups(Math.ceil(coarseW / 8), Math.ceil(coarseW / 8), 1);

      if (hasCoarseMac) {
        pass.setPipeline(this._pAddCoarseField);
        pass.setBindGroup(0, this._bg(this._s2MacBgl, [presetBuf, u, dR, coarseMacBuf, coarseMaxPyr, cd0, cd1, dR]), [
          this._mkMacOff(0, 0, coarseW, size, 1, macW, coarseW, 0),
        ]);
        pass.dispatchWorkgroups(Math.ceil(coarseW / 8), Math.ceil(coarseW / 8), 1);
      }

      const bgMaxMip = this._bg(this._s3Bgl, [presetBuf, u, dR, coarseMaxPyr, coarseWeathA, coarseWeathB]);
      pass.setPipeline(this._pMaxMip);
      for (let m = 0; m < 3; m++) {
        const sW = coarseW >> m;
        const dW2 = coarseW >> (m + 1);
        pass.setBindGroup(0, bgMaxMip, [this._pushUniform(new Uint32Array([sW, dW2, mOffs[m], mOffs[m + 1]]))]);
        pass.dispatchWorkgroups(Math.ceil(dW2 / 8), Math.ceil(dW2 / 8), 1);
      }

      const uPdeOff = this._pushUniform(new Uint32Array([weathW, weathW, weathHOff, 0]));
      const bgPdeBA = this._bg(this._s3Bgl, [presetBuf, u, coarseMaxPyr, cd0, coarseWeathB, coarseWeathA]);
      const bgPdeAB = this._bg(this._s3Bgl, [presetBuf, u, coarseMaxPyr, cd0, coarseWeathA, coarseWeathB]);
      pass.setPipeline(this._pPdeInit);
      pass.setBindGroup(0, bgPdeBA, [uPdeOff]);
      pass.dispatchWorkgroups(Math.ceil(weathW / 8), Math.ceil(weathW / 8), 1);

      pass.setPipeline(this._pPdeStep);
      let flip = false;
      for (let s = 0; s < pdeSteps; s++) {
        pass.setBindGroup(0, flip ? bgPdeBA : bgPdeAB, [uPdeOff]);
        pass.dispatchWorkgroups(Math.ceil(weathW / 8), Math.ceil(weathW / 8), 1);
        flip = !flip;
      }
      pass.end();
      this._flushURing();
      device.queue.submit([enc.finish()]);
      finalCoarseWeath = flip ? coarseWeathB : coarseWeathA;
    }

    return { hasCoarseMac, macW, coarseW, mOffs, weathW, finalCoarseWeath };
  }

  // Encodes Stages 1 -> 2 (Complex Hilbert Cascade + 16x4 Morphology) -> 4 (Horizon AO) -> 5 (Optics + FOBI-OT)
  // for a single tile (either monolithic size^2, Mode-Q 1024^2 core, or 1032^2 aproned virtual tile!).
  _encodeTileStages(enc, pData, pool, pre, fineSchedule, dst0View, dst1View, {
    size,
    tileW,
    outW,          // 1024 (standard Mode-Q), 1032 (virtual apron), or size (monolithic)
    srcStart,      // offset of outW inside tileW (e.g. halo=64 for 1024, or 60 for 1032!)
    originX,
    originY,
    dstOrgX,
    dstOrgY,
    seedOffset = 0,
    unbounded = 0,
    ultraS1Flags = 0,
    ultraOt3Flag = 0,
    captureH512 = false,
    h512CoreW = outW,
    h512Halo = srcStart,
    h512DstX = dstOrgX,
    h512DstY = dstOrgY,
  }) {
    const presetBuf = this._presetBuf;
    const u = this._uRingBuf, dR = this._dummyStorageR, dW = this._dummyStorageW0;
    const dtcwtJ = Math.max(0, Math.min(3, Math.round(pData[W.DTCWT_J])));
    const {
      tileH, tileAlbR0, tileAlbR1, tileExtra, tileAoVar, tileMicro4,
      wavTmpLo, wavTmpHi, wavZeroLL, uLogA, uLogB, wavLLBufs, wavScafBands, wavHeightBands, wavSynBands,
      coarseMacBuf, coarseMaxPyr, h512Vec4Buf,
    } = pool;

    const bgS1Tile    = this._bg(this._s1Bgl, [presetBuf, u, this._ultraStage1Buf, tileH, tileAlbR0, tileAlbR1, tileExtra]);
    const bgAddCoarse = this._bg(this._s2MacBgl, [presetBuf, u, dR, coarseMacBuf, tileH, tileAlbR0, tileAlbR1, tileExtra]);
    const bgPackMicro = this._bg(this._s2MacBgl, [presetBuf, u, tileAoVar, tileMicro4, tileH, tileAlbR0, tileAlbR1, tileExtra]);
    const bgMorph     = this._bg(this._s2MacBgl, [presetBuf, u, dR, tileMicro4, tileH, tileAlbR0, tileAlbR1, tileExtra]);
    const bgAo        = this._bg(this._s4Bgl, [presetBuf, u, tileH, coarseMaxPyr, tileAoVar]);
    const bgS5        = this._bg(this._s5Bgl, [
      presetBuf, u, tileH, tileAlbR0, tileAlbR1, tileExtra, tileAoVar, pre.finalCoarseWeath, this._ultraOt3Buf, dst0View, dst1View,
    ]);

    // Pass 1: Stage 1 + Coarse Macro + Forward DTCWT + Fine Height Cascade
    const pass1 = enc.beginComputePass();
    {
      const abTile = new ArrayBuffer(32);
      new Int32Array(abTile, 0, 4).set([originX, originY, tileW, size]);
      new Uint32Array(abTile, 16, 4).set([seedOffset, 0, unbounded, ultraS1Flags]);
      pass1.setPipeline(this._pStage1);
      pass1.setBindGroup(0, bgS1Tile, [this._pushUniform(abTile)]);
      pass1.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);

      if (pre.hasCoarseMac) {
        pass1.setPipeline(this._pAddCoarseField);
        pass1.setBindGroup(0, bgAddCoarse, [this._mkMacOff(originX, originY, tileW, size, 0, pre.macW, pre.coarseW, 0)]);
        pass1.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);
      }

      if (dtcwtJ > 0) {
        for (let j = 1; j <= dtcwtJ; j++) {
          const curW = tileW >> (j - 1);
          const inB = j === 1 ? tileH : wavLLBufs[j - 2];
          this._encodeDtcwtLevelFwd(pass1, curW, j, inB, wavTmpLo, wavTmpHi, wavLLBufs[j - 1], wavScafBands[j - 1], j === 1 ? 0.5 : 1.0);
        }

        // Synthesize Height (ch = 0) into wavSynBands first!
        pass1.setPipeline(this._pKahaneFine);
        let curUIn = uLogA;
        let curUOut = uLogB;
        for (let j = dtcwtJ; j >= 1; j--) {
          const wj = tileW >> j;
          const uOff = this._mkCasOff(wj, size >> j, j, 0, originX >> j, originY >> j, j < dtcwtJ ? 1 : 0, seedOffset, fineSchedule[j]);
          const parB = j < dtcwtJ ? wavSynBands[j] : wavScafBands[j - 1];
          pass1.setBindGroup(0, this._bg(this._s2CasBgl, [
            presetBuf, u, parB, wavScafBands[j - 1], j < dtcwtJ ? curUIn : dR, wavSynBands[j - 1], curUOut,
          ]), [uOff]);
          pass1.dispatchWorkgroups(Math.ceil(wj / 8), Math.ceil(wj / 8), 1);
          const tmp = curUIn; curUIn = curUOut; curUOut = tmp;
        }
      }
    }
    pass1.end();

    // Preserve synthesized fine Height complex subbands for Hilbert coupling with Luma, Chroma, and Roughness!
    if (dtcwtJ > 0) {
      for (let j = 1; j <= dtcwtJ; j++) {
        const wj = tileW >> j;
        enc.copyBufferToBuffer(wavSynBands[j - 1], 0, wavHeightBands[j - 1], 0, 12 * wj * wj * 4);
      }
    }

    // Pass 2: Invert Height + Complex-Coherent L/C/R + 16x4 Morphology + Horizon AO + Stage 5 Pack
    const pass2 = enc.beginComputePass();
    if (dtcwtJ > 0) {
      for (let j = dtcwtJ; j >= 1; j--) {
        const curW = tileW >> (j - 1);
        const inLL = j === dtcwtJ ? wavLLBufs[dtcwtJ - 1] : wavLLBufs[j - 1];
        const dstB = j === 1 ? tileH : wavLLBufs[j - 2];
        this._encodeDtcwtLevelInv(pass2, curW, j, inLL, wavSynBands[j - 1], wavTmpLo, wavTmpHi, dstB, j === 1);
      }

      // Synthesize Fine Luma (ch=1), Fine Chroma (ch=2), Fine Roughness (ch=3) locked via complex rho_{c,H} to wavHeightBands!
      const runFineCh = (ch, microSlot) => {
        pass2.setPipeline(this._pKahaneFine);
        let curUIn = uLogA;
        let curUOut = uLogB;
        for (let j = dtcwtJ; j >= 1; j--) {
          const wj = tileW >> j;
          const uOff = this._mkCasOff(wj, size >> j, j, ch, originX >> j, originY >> j, j < dtcwtJ ? 1 : 0, seedOffset, fineSchedule[j]);
          const parB = j < dtcwtJ ? wavSynBands[j] : wavHeightBands[j - 1];
          pass2.setBindGroup(0, this._bg(this._s2CasBgl, [
            presetBuf, u, parB, wavHeightBands[j - 1], j < dtcwtJ ? curUIn : dR, wavSynBands[j - 1], curUOut,
          ]), [uOff]);
          pass2.dispatchWorkgroups(Math.ceil(wj / 8), Math.ceil(wj / 8), 1);
          const tmp = curUIn; curUIn = curUOut; curUOut = tmp;
        }
        for (let j = dtcwtJ; j >= 1; j--) {
          const curW = tileW >> (j - 1);
          const inLL = j === dtcwtJ ? wavZeroLL : wavLLBufs[j - 1];
          const dstB = j === 1 ? tileAoVar : wavLLBufs[j - 2];
          this._encodeDtcwtLevelInv(pass2, curW, j, inLL, wavSynBands[j - 1], wavTmpLo, wavTmpHi, dstB, j === 1);
        }
        pass2.setPipeline(this._pPackMicro);
        pass2.setBindGroup(0, bgPackMicro, [this._mkMacOff(0, 0, tileW, size, microSlot, 0, 0, 0)]);
        pass2.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);
      };

      runFineCh(1, 0); // Fine Luma
      runFineCh(2, 1); // Fine Chroma
      runFineCh(3, 2); // Fine Roughness
    } else {
      pass2.setPipeline(this._pPackMicro);
      pass2.setBindGroup(0, bgPackMicro, [this._mkMacOff(0, 0, tileW, size, 3, 0, 0, 0)]);
      pass2.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);
    }

    // Apply fine micro (L, C, R) + Closed-Form 16x4 Height-to-Appearance Morphology Regressor!
    const pxSc = Math.max(pData[W.HEIGHT_PX_SCALE], 0.05) * size;
    const hAmp = Math.max(pData[W.HEIGHT_AMP], 1e-4);
    const invNormH = 1.0 / Math.max(pxSc * hAmp, 1e-4);
    pass2.setPipeline(this._pApplyMorph);
    pass2.setBindGroup(0, bgMorph, [this._mkMacOff(originX, originY, tileW, size, 0, srcStart, 0, 0, 0, invNormH, 0, 0)]);
    pass2.dispatchWorkgroups(Math.ceil(tileW / 8), Math.ceil(tileW / 8), 1);

    // Optional post-Stage-2 512^2 box-average height diagnostic
    if (captureH512 && size >= 512) {
      const step512 = size / 512;
      const subW512 = h512CoreW / step512;
      const hBias = pData[W.H_BIAS];
      const hGain = Math.max(pData[W.H_GAIN], 0.05);
      pass2.setPipeline(this._pBox512);
      pass2.setBindGroup(0, this._bg(this._s2MacBgl, [presetBuf, u, dR, h512Vec4Buf, tileH, tileAlbR0, tileAlbR1, tileExtra]), [
        this._mkMacOff(h512DstX / step512, h512DstY / step512, tileW, size, subW512, step512, h512Halo, 0, hBias, hGain / pxSc, 0, 0),
      ]);
      pass2.dispatchWorkgroups(Math.ceil(subW512 / 8), Math.ceil(subW512 / 8), 1);
    }

    // Stage 4: 32-direction Horizon AO (with +1 border around outW for Stage 5 bilateral 3x3 filter!)
    const padStart = srcStart > 0 ? srcStart - 1 : 0;
    const aoSpan = outW + (srcStart > 0 ? 2 : 0);
    const abAo = new ArrayBuffer(48);
    new Int32Array(abAo, 0, 4).set([originX, originY, tileW, size]);
    new Uint32Array(abAo, 16, 8).set([aoSpan, padStart, pre.coarseW, 32, pre.mOffs[0], pre.mOffs[1], pre.mOffs[2], pre.mOffs[3]]);
    pass2.setPipeline(this._pHorizonAo);
    pass2.setBindGroup(0, bgAo, [this._pushUniform(abAo)]);
    pass2.dispatchWorkgroups(Math.ceil(aoSpan / 8), Math.ceil(aoSpan / 8), 1);

    // Stage 5: Physical Optics + 7D FOBI-OT + Multi-Bounce Cavity Pack -> dst0View, dst1View
    const abPk = new ArrayBuffer(48);
    new Int32Array(abPk, 0, 4).set([originX, originY, tileW, size]);
    new Uint32Array(abPk, 16, 8).set([outW, srcStart, pre.weathW, ultraOt3Flag, dstOrgX, dstOrgY, 0, 0]);
    pass2.setPipeline(this._pStage5Pack);
    pass2.setBindGroup(0, bgS5, [this._pushUniform(abPk)]);
    pass2.dispatchWorkgroups(Math.ceil(outW / 8), Math.ceil(outW / 8), 1);
    pass2.end();
  }

  // ---------------------------------------------------------------------------
  // Synth-6K v3 Full-PBR Multi-Scale NCA GPU Execution (shaders/s6k/s6k_nca_pbr.slang)
  // ---------------------------------------------------------------------------
  _mkNcaOff(w, H, lv, stepIdx, numSteps, seed, hasPrev, numLevels, stepFrac = 0, srcOffX = 0, srcOffY = 0, noiseMult = 1.0, t0 = 0, t1 = 0, t2 = 0, t3 = 0) {
    const ab = new ArrayBuffer(64);
    new Uint32Array(ab, 0, 8).set([w >>> 0, H >>> 0, lv >>> 0, stepIdx >>> 0, numSteps >>> 0, seed >>> 0, hasPrev ? 1 : 0, numLevels >>> 0]);
    new Float32Array(ab, 32, 4).set([stepFrac, srcOffX, srcOffY, noiseMult]);
    new Int32Array(ab, 48, 4).set([t0 | 0, t1 | 0, t2 | 0, t3 | 0]);
    return this._pushUniform(ab);
  }

  _encodeNcaLevel(enc, ncap, weightsBuf, srcTex, dstPair, {
    gridW,
    wLv,
    steps,
    seed,
    hasPrev,
    noiseMult = 1.0,
    originX = 0,
    originY = 0,
    fullW = gridW,
    srcSpanPx = 0,
    srcOffX = 0,
    srcOffY = 0,
  }) {
    const viewArr = (t) => t.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 4, baseMipLevel: 0, mipLevelCount: 1 });
    const dA = this._dummyTex1x1A.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const dB = this._dummyTex1x1B.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const wg = Math.ceil(gridW / 8);
    const H = ncap.hiddenH;
    const nL = ncap.numLevels;

    const bgUp = this._bg(this._ncaBgl, [
      this._uRingBuf, weightsBuf, viewArr(hasPrev ? srcTex : this._ncaDummyState), this._wrapSampler, viewArr(dstPair[0]), dA, dB,
    ]);
    {
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pNcaUpsample);
      pass.setBindGroup(0, bgUp, [
        this._mkNcaOff(gridW, H, wLv, 0, steps, seed, hasPrev, nL, 0.0, srcOffX, srcOffY, noiseMult, originX, originY, fullW, srcSpanPx),
      ]);
      pass.dispatchWorkgroups(wg, wg, 1);
      pass.end();
    }

    const bg01 = this._bg(this._ncaBgl, [this._uRingBuf, weightsBuf, viewArr(dstPair[0]), this._wrapSampler, viewArr(dstPair[1]), dA, dB]);
    const bg10 = this._bg(this._ncaBgl, [this._uRingBuf, weightsBuf, viewArr(dstPair[1]), this._wrapSampler, viewArr(dstPair[0]), dA, dB]);
    for (let s = 0; s < steps; s++) {
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pNcaStep);
      pass.setBindGroup(0, (s & 1) ? bg10 : bg01, [
        this._mkNcaOff(gridW, H, wLv, s, steps, seed, true, nL, s / Math.max(steps, 1), 0, 0, 1.0, 0, 0, gridW, 0),
      ]);
      pass.dispatchWorkgroups(wg, wg, 1);
      pass.end();
    }
    return (steps & 1) ? dstPair[1] : dstPair[0];
  }

  _encodeNcaPack(enc, ncap, weightsBuf, stateTex, out0View, out1View, {
    outW,
    srcOffX = 0,
    srcOffY = 0,
    dstOffX = 0,
    dstOffY = 0,
    normalRange = 1.0,
  }) {
    const viewArr = (t) => t.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 4, baseMipLevel: 0, mipLevelCount: 1 });
    const bg = this._bg(this._ncaBgl, [
      this._uRingBuf, weightsBuf, viewArr(stateTex), this._wrapSampler, viewArr(this._ncaDummyState), out0View, out1View,
    ]);
    const wg = Math.ceil(outW / 8);
    const nr = normalRange < 0.9999 ? normalRange : 0.0;
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pNcaPackPbr);
    pass.setBindGroup(0, bg, [
      this._mkNcaOff(outW, ncap.hiddenH, 0, 0, 0, 0, false, ncap.numLevels, nr, 0, 0, 1.0, srcOffX, srcOffY, dstOffX, dstOffY),
    ]);
    pass.dispatchWorkgroups(wg, wg, 1);
    pass.end();
  }

  _encodeNcaPackAux(enc, ncap, weightsBuf, stateTex, prevAuxView, outAuxView, {
    outW,
    channelMode = 0, // 0=gray(aux,aux,aux,1), 1=R, 2=G, 3=B, 4=A
    initZero = false,
    forceAlphaOne = false,
    srcOffX = 0,
    srcOffY = 0,
    dstOffX = 0,
    dstOffY = 0,
  }) {
    const viewArr = (t) => t.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 4, baseMipLevel: 0, mipLevelCount: 1 });
    const d1R = this._dummyTex1x1R.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const bg = this._bgEntries(this._ncaAuxBgl, [
      [0, this._uRingBuf],
      [1, weightsBuf],
      [2, viewArr(stateTex)],
      [5, outAuxView],
      [7, (!initZero && prevAuxView) ? prevAuxView : d1R],
    ]);
    const auxFlags = (initZero ? 1 : 0) | (forceAlphaOne ? 2 : 0);
    const wg = Math.ceil(outW / 8);
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pNcaPackAux);
    pass.setBindGroup(0, bg, [
      this._mkNcaOff(outW, ncap.hiddenH, 0, 0, channelMode, auxFlags, false, ncap.numLevels, 0, 0, 0, 1.0, srcOffX, srcOffY, dstOffX, dstOffY),
    ]);
    pass.dispatchWorkgroups(wg, wg, 1);
    pass.end();
  }

  _encodeNcaPackExt(enc, ncap, weightsBuf, stateTex, outExtView, outEmissiveView, {
    outW,
    writeExt = true,
    writeEmissive = false,
    srcOffX = 0,
    srcOffY = 0,
    dstOffX = 0,
    dstOffY = 0,
  }) {
    const writeMask = (writeExt ? 1 : 0) | (writeEmissive ? 2 : 0);
    if (!writeMask) return;
    const viewArr = (t) => t.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 4, baseMipLevel: 0, mipLevelCount: 1 });
    const d1A = this._dummyTex1x1A.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const d1B = this._dummyTex1x1B.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const bg = this._bgEntries(this._ncaExtBgl, [
      [0, this._uRingBuf],
      [1, weightsBuf],
      [2, viewArr(stateTex)],
      [5, (writeExt && outExtView) ? outExtView : d1A],
      [6, (writeEmissive && outEmissiveView) ? outEmissiveView : d1B],
    ]);
    const wg = Math.ceil(outW / 8);
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pNcaPackExt);
    pass.setBindGroup(0, bg, [
      this._mkNcaOff(outW, ncap.hiddenH, 0, 0, writeMask, 0, false, ncap.numLevels, 0, 0, 0, 1.0, srcOffX, srcOffY, dstOffX, dstOffY),
    ]);
    pass.dispatchWorkgroups(wg, wg, 1);
    pass.end();
  }

  _encodePackGltfPbr(enc, srcAlbView, srcNrmView, srcAuxView, out0View, out1View, out2View, {
    dstW,
    dstH = dstW,
    auxType = 0,
    slots = null, // v5 resolveChannelSlots() object; when set uses unified v5 12-ch mode!
    packMode = 0, // 0=PBR (baseColor+opacity, normal, ORM), 1=Height+Thickness+Anisotropy
    auxCh = 0,
    fallbackMetallic = 0.0,
    fallbackThickness = 0.0,
    normalRange = 1.0,
    srcOffX = 0,
    srcOffY = 0,
    dstOffX = 0,
    dstOffY = 0,
  }) {
    const d1R = this._dummyTex1x1R.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const bg = this._bgEntries(this._gltfPackBgl, [
      [0, this._uRingBuf],
      [5, out0View],
      [6, out1View],
      [7, srcAlbView],
      [8, srcNrmView],
      [9, srcAuxView ?? d1R],
      [10, out2View],
    ]);
    const ab = new ArrayBuffer(64);
    if (slots) {
      const pk = ((slots.metallicSlot + 1) & 0xf)
        | (((slots.thicknessSlot + 1) & 0xf) << 4)
        | (((slots.opacitySlot + 1) & 0xf) << 8)
        | (((slots.anisoSlot + 1) & 0xf) << 12);
      const f3 = 1 | (((slots.channelMask ?? 0) & 0x3f) << 1);
      new Uint32Array(ab, 0, 8).set([dstW >>> 0, dstH >>> 0, 0, 0, pk >>> 0, packMode >>> 0, 0, f3 >>> 0]);
    } else {
      new Uint32Array(ab, 0, 8).set([dstW >>> 0, dstH >>> 0, 0, 0, auxType >>> 0, packMode >>> 0, auxCh >>> 0, 0]);
    }
    const nrParam = normalRange < 0.9999 ? normalRange : 0.0;
    new Float32Array(ab, 32, 4).set([fallbackMetallic, fallbackThickness, nrParam, 0]);
    new Int32Array(ab, 48, 4).set([srcOffX | 0, srcOffY | 0, dstOffX | 0, dstOffY | 0]);
    const uOff = this._pushUniform(ab);
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pPackGltfPbr);
    pass.setBindGroup(0, bg, [uOff]);
    pass.dispatchWorkgroups(Math.ceil(dstW / 8), Math.ceil(dstH / 8), 1);
    pass.end();
  }

  _encodePtMipChain(enc, tex, startW, mipCount, { isSrgb = false, layer = 0, startH = startW, startMip = 0 } = {}) {
    if (mipCount <= 1 || startMip >= mipCount - 1) return;
    const pass = enc.beginComputePass();
    pass.setPipeline(this._pPtMip);
    for (let m = startMip; m < mipCount - 1; m++) {
      const mwSrc = Math.max(1, startW >> m);
      const mhSrc = Math.max(1, startH >> m);
      const mwDst = Math.max(1, mwSrc >> 1);
      const mhDst = Math.max(1, mhSrc >> 1);
      const uOff = this._pushUniform(new Uint32Array([mwDst, mhDst, mwSrc, mhSrc, isSrgb ? 1 : 0, 0, 0, 0]));
      pass.setBindGroup(0, this._bg(this._ptBgl, [
        this._uRingBuf,
        tex.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 }),
        tex.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: m + 1, mipLevelCount: 1 }),
      ]), [uOff]);
      pass.dispatchWorkgroups(Math.ceil(mwDst / 8), Math.ceil(mhDst / 8), 1);
    }
    pass.end();
  }

  _runNcaGlobalPyramid(ncap, weightsBuf, baseMaxW, seed) {
    const enc = this.device.createCommandEncoder();
    const baseLevels = Math.round(Math.log2(baseMaxW / 16)) + 1;
    let curTex = null;
    for (let lv = 0; lv < baseLevels; lv++) {
      const w = 16 << lv;
      const wLv = Math.min(lv, ncap.numLevels - 1);
      const steps = ncap.levelSteps[wLv] || 4;
      const pair = this._getNcaStatePair(w);
      curTex = this._encodeNcaLevel(enc, ncap, weightsBuf, curTex, pair, {
        gridW: w, wLv, steps, seed, hasPrev: lv > 0, noiseMult: 1.0,
      });
    }
    this._flushURing();
    this.device.queue.submit([enc.finish()]);
    return curTex;
  }

  _encodeNcaHighResTile(enc, ncap, weightsBuf, state1024, out0View, out1View, {
    size,
    coreW = 1024,
    outW = coreW,
    apron = 0,
    qx = 0,
    qy = 0,
    dstOrgX = 0,
    dstOrgY = 0,
    seed = 0,
    normalRange = 1.0,
    onTileState = null,
  }) {
    const hasNativeL7 = ncap.numLevels >= 8;
    const wLv2k = hasNativeL7 ? 7 : (ncap.numLevels - 1);
    const steps2k = hasNativeL7
      ? (ncap.levelSteps[7] || 4)
      : Math.min(ncap.levelSteps[wLv2k] || 4, 4);
    const noise2k = hasNativeL7 ? 1.0 : 0.45;
    const seed2k = hasNativeL7 ? (seed >>> 0) : ((seed + 7919) >>> 0);

    if (size === 2048) {
      const halo = Math.max(8, steps2k + 4);
      const tileW = outW + 2 * halo;
      const pair2k = this._getNcaStatePair(tileW);
      const cur2k = this._encodeNcaLevel(enc, ncap, weightsBuf, state1024, pair2k, {
        gridW: tileW, wLv: wLv2k, steps: steps2k, seed: seed2k, hasPrev: true, noiseMult: noise2k,
        originX: qx * coreW - apron - halo, originY: qy * coreW - apron - halo, fullW: 2048, srcSpanPx: 0,
      });
      if (out0View && out1View) {
        this._encodeNcaPack(enc, ncap, weightsBuf, cur2k, out0View, out1View, {
          outW, srcOffX: halo, srcOffY: halo, dstOffX: dstOrgX, dstOffY: dstOrgY, normalRange,
        });
      }
      if (onTileState) onTileState(cur2k, halo, halo, outW, dstOrgX, dstOrgY);
      return cur2k;
    } else if (size === 4096) {
      const wLv4k = ncap.numLevels - 1;
      const steps4k = Math.min(ncap.levelSteps[wLv4k] || 4, 4);
      const halo4k = Math.max(8, steps4k + 4);
      const halo2k = Math.max(16, steps2k + Math.ceil(halo4k / 2) + 4);
      const span2k = (outW >> 1) + 2 * halo2k;
      const ox2k = qx * (coreW >> 1) - (apron >> 1) - halo2k;
      const oy2k = qy * (coreW >> 1) - (apron >> 1) - halo2k;
      const pair2k = this._getNcaStatePair(span2k);
      const cur2k = this._encodeNcaLevel(enc, ncap, weightsBuf, state1024, pair2k, {
        gridW: span2k, wLv: wLv2k, steps: steps2k, seed: seed2k, hasPrev: true, noiseMult: noise2k,
        originX: ox2k, originY: oy2k, fullW: 2048, srcSpanPx: 0,
      });

      const span4k = outW + 2 * halo4k;
      const ox4k = qx * coreW - apron - halo4k;
      const oy4k = qy * coreW - apron - halo4k;
      const pair4k = this._getNcaStatePair(span4k);
      const cur4k = this._encodeNcaLevel(enc, ncap, weightsBuf, cur2k, pair4k, {
        gridW: span4k, wLv: wLv4k, steps: steps4k, seed: (seed + 15823) >>> 0, hasPrev: true,
        noiseMult: hasNativeL7 ? 0.45 : 0.30,
        originX: ox4k, originY: oy4k, fullW: 4096, srcSpanPx: span2k * 2,
        srcOffX: ox4k - ox2k * 2, srcOffY: oy4k - oy2k * 2,
      });
      if (out0View && out1View) {
        this._encodeNcaPack(enc, ncap, weightsBuf, cur4k, out0View, out1View, {
          outW, srcOffX: halo4k, srcOffY: halo4k, dstOffX: dstOrgX, dstOffY: dstOrgY, normalRange,
        });
      }
      if (onTileState) onTileState(cur4k, halo4k, halo4k, outW, dstOrgX, dstOrgY);
      return cur4k;
    } else {
      throw new RangeError(`Unsupported Synth-6K v4 NCA texture size: ${size}`);
    }
  }

  async _bakeNcaMaterial(decoded, opts = {}) {
    const {
      size = 1024,
      format = 'bc7',
      generateMips = true,
      mipCount: reqMipCount = null,
      seedOffset = 0,
      captureDiagnostics = false,
      targetTex0 = null,
      targetTex1 = null,
      targetLayer = 0,
      targetLayer0 = targetLayer,
      targetLayer1 = targetLayer,
      tilePaceEvery = null,
      bc7ColorAlpha = false,
      wait = true,
      auxPack = null,
      _owned = null,
      _skipMeso = false,
    } = opts;
    const t0 = performance.now();
    const detailOpts = normalizeDetailOptions(opts);
    const isDetailProfile = detailOpts.outputProfile !== 'pbr-2tex';
    const isHybrid = detailOpts.outputProfile === 'detail-hybrid';
    const isCompact = detailOpts.outputProfile === 'detail-compact-1tex';
    const fmt = this._resolveProfileFormats(detailOpts, format);
    const wantColorAlpha = Boolean(bc7ColorAlpha && !isDetailProfile && fmt.isCompressed);
    await this._ensureNcaReady();
    if (fmt.isASTC) await this._ensureAstcReady();
    if (wantColorAlpha && fmt.isBC) await this._ensureV5ExtReady();
    if (isDetailProfile && !fmt.isCompressed) await this._ensureDetailPackReady();
    const { device } = this;

    const writeTex0 = targetLayer0 !== null && targetLayer0 !== undefined;
    const writeTex1 = isCompact ? false : (targetLayer1 !== null && targetLayer1 !== undefined);
    if (!writeTex0 && !writeTex1) {
      throw new S6kBakeError('bakeMaterial requires at least one of targetLayer0 or targetLayer1 to be non-null');
    }
    if (writeTex0 && writeTex1 && targetTex0 && targetTex1 && targetTex0 === targetTex1 && targetLayer0 === targetLayer1) {
      throw new S6kBakeError(`bakeMaterial cannot write both tex0 and tex1 to the same array layer (${targetLayer0}) of the same GPUTexture`);
    }

    const ncap = decoded.sections.NCAP;
    const weightsBuf = this._ensureNcaWeights(ncap.gpuWeightsF32.byteLength);
    device.queue.writeBuffer(weightsBuf, 0, ncap.gpuWeightsF32);
    this._beginURingBatch(wait);

    const useBC = fmt.isCompressed;
    const bc5Normals = fmt.bc5Normals;
    const actualFormat0 = fmt.format0;
    const actualFormat1 = fmt.format1;
    const mipCountNormal = resolveTargetMipCount(size, generateMips, reqMipCount, writeTex0 ? targetTex0 : null, writeTex1 ? targetTex1 : null, { isHybrid, isNormal: true });
    const scalarSize = (isHybrid && detailOpts.scalarScale === 0.5) ? Math.max(4, size >> 1) : size;
    const scalarReqMips = (reqMipCount !== null && reqMipCount !== undefined && detailOpts.scalarScale === 0.5)
      ? Math.max(1, reqMipCount - 1)
      : reqMipCount;
    const mipCountScalar = isHybrid
      ? resolveTargetMipCount(scalarSize, generateMips, scalarReqMips, null, writeTex1 ? targetTex1 : null, { isHybrid: true, isNormal: false })
      : 0;
    const workMipsNeeded = isHybrid && detailOpts.scalarScale === 0.5
      ? Math.max(mipCountNormal, mipCountScalar + 1)
      : mipCountNormal;
    const mipOpts = { normalRange: detailOpts.normalRange, linearAlbedoMips: detailOpts.linearAlbedoMips };
    const seed = (((decoded.seed ?? 311) >>> 0) + (seedOffset >>> 0)) >>> 0;

    const baseMaxW = Math.min(size, 1024);
    const stateGlobal = this._runNcaGlobalPyramid(ncap, weightsBuf, baseMaxW, seed);
    const useQuads = size > 1024;
    const coreW = useQuads ? 1024 : size;
    const quadCount = useQuads ? (size / coreW) : 1;
    const paceEvery = resolveTilePaceEvery(tilePaceEvery, quadCount, wait);
    const totalTiles = quadCount * quadCount;

    const auxDstView = auxPack?.dstTex
      ? auxPack.dstTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })
      : null;
    const auxPrevView = auxPack?.prevTex
      ? auxPack.prevTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })
      : null;
    const packAuxOnEnc = (enc, stateTex, srcOffX, srcOffY, outW, dstOffX, dstOffY) => {
      if (!auxDstView) return;
      this._encodeNcaPackAux(enc, ncap, weightsBuf, stateTex, auxPrevView, auxDstView, {
        outW,
        channelMode: auxPack.channelMode ?? 0,
        initZero: Boolean(auxPack.initZero),
        forceAlphaOne: Boolean(auxPack.forceAlphaOne),
        srcOffX,
        srcOffY,
        dstOffX,
        dstOffY,
      });
    };

    let tex0 = targetTex0;
    let tex1 = isCompact ? null : targetTex1;
    let height512 = null;

    if (!isDetailProfile && !useBC) {
      const texUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      if (writeTex0 && !tex0) {
        tex0 = this._createTex({ label: `s6k-nca-rgba0-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: 'rgba8unorm', usage: texUsage }, 'materials');
        _owned?.push(tex0);
      }
      if (writeTex1 && !tex1) {
        tex1 = this._createTex({ label: `s6k-nca-rgba1-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: 'rgba8unorm', usage: texUsage }, 'materials');
        _owned?.push(tex1);
      }
      const needsTemp0 = !writeTex0 || (tex0.usage !== undefined && (tex0.usage & GPUTextureUsage.STORAGE_BINDING) === 0);
      const needsTemp1 = !writeTex1 || (tex1.usage !== undefined && (tex1.usage & GPUTextureUsage.STORAGE_BINDING) === 0);
      const pooledWork = (needsTemp0 || needsTemp1) ? this._getWorkPair(size, mipCountNormal) : null;
      const temp0 = needsTemp0 ? pooledWork.tex0 : null;
      const temp1 = needsTemp1 ? pooledWork.tex1 : null;

      const bakeDst0 = temp0 ?? tex0;
      const bakeDst1 = temp1 ?? tex1;
      const bakeLayer0 = temp0 ? 0 : targetLayer0;
      const bakeLayer1 = temp1 ? 0 : targetLayer1;

      const v0 = bakeDst0.createView({ dimension: '2d', baseArrayLayer: bakeLayer0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });
      const v1 = bakeDst1.createView({ dimension: '2d', baseArrayLayer: bakeLayer1, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });

      if (!useQuads) {
        const enc = device.createCommandEncoder();
        this._encodeNcaPack(enc, ncap, weightsBuf, stateGlobal, v0, v1, { outW: size, normalRange: detailOpts.normalRange });
        packAuxOnEnc(enc, stateGlobal, 0, 0, size, 0, 0);
        if (generateMips && mipCountNormal > 1) {
          const passM = enc.beginComputePass();
          this._encodeMipChainRGBA8(passM, bakeDst0, bakeDst1, bakeLayer0, bakeLayer1, size, 0, mipCountNormal - 1, mipOpts);
          passM.end();
        }
        this._flushURing();
        device.queue.submit([enc.finish()]);
      } else {
        const hasCoarseTail = Boolean(generateMips && mipCountNormal > 1);
        let tileIdx = 0;
        for (let qy = 0; qy < quadCount; qy++) {
          for (let qx = 0; qx < quadCount; qx++) {
            this._activeStage = `nca:tile(${qx},${qy}/${quadCount}x${quadCount})`;
            const enc = device.createCommandEncoder();
            this._encodeNcaHighResTile(enc, ncap, weightsBuf, stateGlobal, v0, v1, {
              size, coreW, outW: coreW, apron: 0, qx, qy, dstOrgX: qx * coreW, dstOrgY: qy * coreW, seed,
              normalRange: detailOpts.normalRange,
              onTileState: auxDstView
                ? (st, sox, soy, ow, dox, doy) => packAuxOnEnc(enc, st, sox, soy, ow, dox, doy)
                : null,
            });
            this._flushURing();
            device.queue.submit([enc.finish()]);
            tileIdx++;
            if (paceEvery > 0 && (tileIdx % paceEvery === 0) && (tileIdx < totalTiles || hasCoarseTail)) {
              this._activeStage = `nca:pace(${tileIdx}/${totalTiles})`;
              await this._raceLost(device.queue.onSubmittedWorkDone());
            }
          }
        }
        if (generateMips && mipCountNormal > 1) {
          this._activeStage = 'nca:coarse-tail';
          const encM = device.createCommandEncoder();
          const passM = encM.beginComputePass();
          this._encodeMipChainRGBA8(passM, bakeDst0, bakeDst1, bakeLayer0, bakeLayer1, size, 0, mipCountNormal - 1, mipOpts);
          passM.end();
          this._flushURing();
          device.queue.submit([encM.finish()]);
        }
      }

      if ((temp0 && writeTex0) || (temp1 && writeTex1)) {
        const encCp = device.createCommandEncoder();
        for (let m = 0; m < mipCountNormal; m++) {
          const mw = Math.max(1, size >> m);
          if (temp0 && writeTex0) {
            encCp.copyTextureToTexture({ texture: temp0, mipLevel: m, origin: [0, 0, 0] }, { texture: tex0, mipLevel: m, origin: [0, 0, targetLayer0] }, [mw, mw, 1]);
          }
          if (temp1 && writeTex1) {
            encCp.copyTextureToTexture({ texture: temp1, mipLevel: m, origin: [0, 0, 0] }, { texture: tex1, mipLevel: m, origin: [0, 0, targetLayer1] }, [mw, mw, 1]);
          }
        }
        device.queue.submit([encCp.finish()]);
      }

      if (wait || captureDiagnostics) {
        this._activeStage = 'nca:queue-wait';
        await this._raceLost(device.queue.onSubmittedWorkDone());
        this._flushDeferredDestroy();
      }

      if (captureDiagnostics && size >= 512 && generateMips) {
        const m512 = Math.round(Math.log2(size / 512));
        const rgba512 = await this.readTextureMipRGBA8(bakeDst1, m512, 512, bakeLayer1);
        height512 = new Float32Array(512 * 512);
        for (let i = 0; i < 512 * 512; i++) height512[i] = rgba512[i * 4 + 3] / 255.0;
      }
    } else {
      const outUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      if (writeTex0 && !tex0) {
        tex0 = this._createTex({ label: `s6k-nca-0-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: actualFormat0, usage: outUsage }, 'materials');
        _owned?.push(tex0);
      }
      if (writeTex1 && !tex1) {
        tex1 = this._createTex({
          label: `s6k-nca-1-${decoded.slug}`,
          size: [isHybrid ? scalarSize : size, isHybrid ? scalarSize : size, 1],
          mipLevelCount: isHybrid ? mipCountScalar : mipCountNormal,
          format: actualFormat1,
          usage: outUsage,
        }, 'materials');
        _owned?.push(tex1);
      }

      const localMips = useQuads ? Math.min(3, workMipsNeeded) : workMipsNeeded;
      const { tex0: work0, tex1: work1 } = this._getWorkPair(coreW, localMips);

      let coarseTex0 = null;
      let coarseTex1 = null;
      const coarseStartMip = useQuads && workMipsNeeded > 2 ? 2 : -1;
      if (coarseStartMip >= 0) {
        const cw = size >> coarseStartMip;
        const cMips = workMipsNeeded - coarseStartMip;
        const cPair = this._getCoarsePair(cw, cMips);
        coarseTex0 = cPair.tex0;
        coarseTex1 = cPair.tex1;
      }

      const dstOut0 = writeTex0 ? tex0 : null;
      const dstOut1 = writeTex1 ? tex1 : null;
      const wv0 = work0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const wv1 = work1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });

      let tileIdx = 0;
      for (let qy = 0; qy < quadCount; qy++) {
        for (let qx = 0; qx < quadCount; qx++) {
          this._activeStage = `nca:tile(${qx},${qy}/${quadCount}x${quadCount})`;
          const enc = device.createCommandEncoder();
          let tileState = stateGlobal;
          let tileSox = 0;
          let tileSoy = 0;
          if (!useQuads) {
            this._encodeNcaPack(enc, ncap, weightsBuf, stateGlobal, wv0, wv1, { outW: coreW, normalRange: detailOpts.normalRange });
            packAuxOnEnc(enc, stateGlobal, 0, 0, coreW, 0, 0);
          } else {
            this._encodeNcaHighResTile(enc, ncap, weightsBuf, stateGlobal, wv0, wv1, {
              size, coreW, outW: coreW, apron: 0, qx, qy, dstOrgX: 0, dstOrgY: 0, seed,
              normalRange: detailOpts.normalRange,
              onTileState: (st, sox, soy, ow) => {
                tileState = st;
                tileSox = sox;
                tileSoy = soy;
                if (auxDstView) packAuxOnEnc(enc, st, sox, soy, ow, qx * coreW, qy * coreW);
              },
            });
          }

          if (localMips > 1) {
            const passM = enc.beginComputePass();
            this._encodeMipChainRGBA8(passM, work0, work1, 0, 0, coreW, 0, localMips - 1, mipOpts);
            passM.end();
          }

          const encodeLocalCount = coarseStartMip >= 0 ? coarseStartMip : localMips;
          if (isDetailProfile) {
            this._emitDetailWorkMips(enc, work0, work1, {
              startMip: 0, count: encodeLocalCount, baseW: coreW, globalMipOffset: 0, qx, qy,
              dstTex0: dstOut0, dstTex1: dstOut1, dstLayer0: targetLayer0, dstLayer1: targetLayer1,
              mipCountNormal, mipCountScalar, detailOpts, fmt,
              stateTex: tileState, weightsBuf, stateOffX: tileSox, stateOffY: tileSoy,
            });
          } else {
            for (let m = 0; m < encodeLocalCount; m++) {
              const mw = Math.max(1, coreW >> m);
              const sv0 = writeTex0 ? work0.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }) : null;
              const sv1 = writeTex1 ? work1.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }) : null;
              this._encodeBcnUpload(enc, sv0, sv1, dstOut0, dstOut1, {
                srcW: mw, dstX: qx * mw, dstY: qy * mw, dstLayer0: targetLayer0, dstLayer1: targetLayer1, dstMip: m, bc5Normals, normalWeighted: !bc5Normals, tex0ColorAlpha: wantColorAlpha,
              });
            }
          }

          if (coarseStartMip >= 0) {
            const subW = coreW >> coarseStartMip;
            enc.copyTextureToTexture({ texture: work0, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseTex0, mipLevel: 0, origin: [qx * subW, qy * subW, 0] }, [subW, subW, 1]);
            enc.copyTextureToTexture({ texture: work1, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseTex1, mipLevel: 0, origin: [qx * subW, qy * subW, 0] }, [subW, subW, 1]);
          }
          this._flushURing();
          device.queue.submit([enc.finish()]);
          tileIdx++;
          if (paceEvery > 0 && (tileIdx % paceEvery === 0) && (tileIdx < totalTiles || coarseStartMip >= 0)) {
            this._activeStage = `nca:pace(${tileIdx}/${totalTiles})`;
            await this._raceLost(device.queue.onSubmittedWorkDone());
          }
        }
      }

      if (coarseStartMip >= 0) {
        this._activeStage = 'nca:coarse-tail';
        const cw = size >> coarseStartMip;
        const cMips = workMipsNeeded - coarseStartMip;
        const encC = device.createCommandEncoder();
        if (cMips > 1) {
          const passC = encC.beginComputePass();
          this._encodeMipChainRGBA8(passC, coarseTex0, coarseTex1, 0, 0, cw, 0, cMips - 1, mipOpts);
          passC.end();
        }
        if (isDetailProfile) {
          this._emitDetailWorkMips(encC, coarseTex0, coarseTex1, {
            startMip: 0, count: cMips, baseW: cw, globalMipOffset: coarseStartMip, qx: 0, qy: 0,
            dstTex0: dstOut0, dstTex1: dstOut1, dstLayer0: targetLayer0, dstLayer1: targetLayer1,
            mipCountNormal, mipCountScalar, detailOpts, fmt,
          });
        } else {
          for (let cm = 0; cm < cMips; cm++) {
            const mw = Math.max(1, cw >> cm);
            const sv0 = writeTex0 ? coarseTex0.createView({ dimension: '2d', baseMipLevel: cm, mipLevelCount: 1 }) : null;
            const sv1 = writeTex1 ? coarseTex1.createView({ dimension: '2d', baseMipLevel: cm, mipLevelCount: 1 }) : null;
            this._encodeBcnUpload(encC, sv0, sv1, dstOut0, dstOut1, {
              srcW: mw, dstX: 0, dstY: 0, dstLayer0: targetLayer0, dstLayer1: targetLayer1, dstMip: coarseStartMip + cm, bc5Normals, normalWeighted: !bc5Normals, tex0ColorAlpha: wantColorAlpha,
            });
          }
        }
        this._flushURing();
        device.queue.submit([encC.finish()]);
      }
      if (wait) {
        this._activeStage = 'nca:queue-wait';
        await this._raceLost(device.queue.onSubmittedWorkDone());
        this._flushDeferredDestroy();
      }
    }

    const mesoInfo = (!_skipMeso && !targetTex0 && !targetTex1) ? this._uploadMesoTexture(decoded, _owned) : null;
    const detailMeta = this._buildDetailResultMeta({
      detailOpts, fmt, size, mipCountNormal, mipCountScalar, scalarSize,
      tex0, tex1, targetTex0, targetTex1, targetLayer0, targetLayer1, writeTex0, writeTex1, mesoInfo,
    });

    return {
      slug: decoded.slug,
      ...detailMeta,
      isNca: true,
      isV5: Boolean(ncap.isV5),
      hiddenH: ncap.hiddenH,
      channelMask: ncap.channelMask ?? 0,
      auxType: ncap.auxType ?? S6K_AUX_TYPE.NONE,
      numLevels: ncap.numLevels,
      size,
      bakeMs: +(performance.now() - t0).toFixed(2),
      height512,
      aoHeightScale: 0.25,
      ledgerSnapshot: this.ledger ? this.ledger.snapshot() : null,
    };
  }

  async _prepareApronOutputEncode(dstBc0, dstBc1, opts = {}) {
    const detailOpts = normalizeDetailOptions({
      outputProfile: opts.outputProfile ?? 'pbr-2tex',
      compression: opts.compression ?? 'auto',
      scalarScale: 1,
      detailAlpha: 'height',
      normalPrecision: '8bit',
      normalRange: opts.normalRange ?? 1.0,
      linearAlbedoMips: opts.linearAlbedoMips ?? false,
    });
    if (detailOpts.outputProfile === 'detail-compact-1tex') {
      throw new S6kBakeError('bakeVirtualApronTile supports outputProfile "pbr-2tex" or "detail-hybrid"', { code: 'INVALID_OUTPUT_PROFILE' });
    }
    const fmt = this._resolveProfileFormats(detailOpts, opts.bc5Normals ? 'bc7+bc5' : 'auto');
    const hasExplicitFmt = Boolean(dstBc0?.format || dstBc1?.format);
    const useComp = hasExplicitFmt
      ? (isCompressedGpuFormat(dstBc0?.format) || isCompressedGpuFormat(dstBc1?.format))
      : fmt.isCompressed;
    const isAstc = hasExplicitFmt
      ? (isAstcGpuFormat(dstBc0?.format) || isAstcGpuFormat(dstBc1?.format))
      : fmt.isASTC;
    if (isAstc) await this._ensureAstcReady();
    if (detailOpts.outputProfile === 'detail-hybrid' && !useComp) {
      await this._ensureDetailPackReady();
    }
    return {
      detailOpts,
      fmt: {
        ...fmt,
        isCompressed: useComp,
        isASTC: isAstc,
        formatNormal: dstBc0?.format || fmt.formatNormal,
        formatScalar: dstBc1?.format || fmt.formatScalar,
      },
      useComp,
      mipOpts: { normalRange: detailOpts.normalRange, linearAlbedoMips: detailOpts.linearAlbedoMips },
    };
  }

  _emitApronTileToPool(enc, work0, work1, dstBc0, dstBc1, slotLayer, {
    apronW,
    detailOpts,
    fmt,
    useComp,
    bc5Normals = false,
  }) {
    if (detailOpts.outputProfile === 'detail-hybrid') {
      this._emitDetailWorkMips(enc, work0, work1, {
        startMip: 0,
        count: 2,
        baseW: apronW,
        globalMipOffset: 0,
        qx: 0,
        qy: 0,
        dstTex0: dstBc0,
        dstTex1: dstBc1,
        dstLayer0: slotLayer,
        dstLayer1: slotLayer,
        mipCountNormal: 2,
        mipCountScalar: 2,
        detailOpts,
        fmt,
      });
      return;
    }
    if (useComp) {
      const actualBc5 = dstBc1?.format ? dstBc1.format === 'bc5-rg-unorm' : Boolean(bc5Normals);
      for (let m = 0; m < 2; m++) {
        const mw = apronW >> m;
        this._encodeBcnUpload(
          enc,
          work0.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }),
          work1.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }),
          dstBc0, dstBc1,
          { srcW: mw, dstX: 0, dstY: 0, dstLayer: slotLayer, dstMip: m, bc5Normals: actualBc5, normalWeighted: !actualBc5 },
        );
      }
    } else {
      for (let m = 0; m < 2; m++) {
        const mw = apronW >> m;
        enc.copyTextureToTexture({ texture: work0, mipLevel: m }, { texture: dstBc0, mipLevel: m, origin: [0, 0, slotLayer] }, [mw, mw, 1]);
        enc.copyTextureToTexture({ texture: work1, mipLevel: m }, { texture: dstBc1, mipLevel: m, origin: [0, 0, slotLayer] }, [mw, mw, 1]);
      }
    }
  }

  async _bakeNcaVirtualApronTile(decoded, qx, qy, dstBc0, dstBc1, slotLayer, opts = {}) {
    const {
      virtualSize = 4096,
      tileSize = null,
      apron = VIRTUAL_APRON,
      seedOffset = 0,
      bc5Normals = false,
      wait = true,
    } = opts;
    const t0 = performance.now();
    await this._ensureNcaReady();
    const { detailOpts, fmt, useComp, mipOpts } = await this._prepareApronOutputEncode(dstBc0, dstBc1, opts);
    const { device } = this;
    const ncap = decoded.sections.NCAP;
    const weightsBuf = this._ensureNcaWeights(ncap.gpuWeightsF32.byteLength);
    device.queue.writeBuffer(weightsBuf, 0, ncap.gpuWeightsF32);
    this._beginURingBatch(wait);

    const seed = (((decoded.seed ?? 311) >>> 0) + (seedOffset >>> 0)) >>> 0;
    const coreW = tileSize ?? (virtualSize >> 2);
    const apronW = coreW + 2 * apron; // 1032 (1024), 520 (512), 264 (256), 136 (128)
    const { tex0: work0, tex1: work1 } = this._getWorkPair(apronW, 2);

    const enc = device.createCommandEncoder();
    if (virtualSize <= 1024) {
      const stateGlobal = this._runNcaGlobalPyramid(ncap, weightsBuf, virtualSize, seed);
      const { tex0: full0, tex1: full1 } = this._getWorkPair(virtualSize, 1);
      this._encodeNcaPack(
        enc, ncap, weightsBuf, stateGlobal,
        full0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        full1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        { outW: virtualSize, normalRange: detailOpts.normalRange },
      );
      const wrapSegs = (org) => {
        const s = ((org % virtualSize) + virtualSize) % virtualSize;
        if (s + apronW <= virtualSize) return [{ src: s, dst: 0, len: apronW }];
        const first = virtualSize - s;
        return [{ src: s, dst: 0, len: first }, { src: 0, dst: first, len: apronW - first }];
      };
      const xSegs = wrapSegs(qx * coreW - apron);
      const ySegs = wrapSegs(qy * coreW - apron);
      for (const ys of ySegs) {
        for (const xs of xSegs) {
          enc.copyTextureToTexture(
            { texture: full0, mipLevel: 0, origin: [xs.src, ys.src, 0] },
            { texture: work0, mipLevel: 0, origin: [xs.dst, ys.dst, 0] },
            [xs.len, ys.len, 1],
          );
          enc.copyTextureToTexture(
            { texture: full1, mipLevel: 0, origin: [xs.src, ys.src, 0] },
            { texture: work1, mipLevel: 0, origin: [xs.dst, ys.dst, 0] },
            [xs.len, ys.len, 1],
          );
        }
      }
    } else {
      const state1024 = this._runNcaGlobalPyramid(ncap, weightsBuf, 1024, seed);
      this._encodeNcaHighResTile(
        enc, ncap, weightsBuf, state1024,
        work0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        work1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        { size: virtualSize, coreW, outW: apronW, apron, qx, qy, dstOrgX: 0, dstOrgY: 0, seed, normalRange: detailOpts.normalRange },
      );
    }
    const passM = enc.beginComputePass();
    this._encodeMipChainRGBA8(passM, work0, work1, 0, 0, apronW, 0, 1, mipOpts);
    passM.end();

    this._emitApronTileToPool(enc, work0, work1, dstBc0, dstBc1, slotLayer, {
      apronW, detailOpts, fmt, useComp, bc5Normals,
    });
    this._flushURing();
    device.queue.submit([enc.finish()]);
    if (wait) {
      await this._raceLost(device.queue.onSubmittedWorkDone());
      this._flushDeferredDestroy();
    }
    return { bakeMs: +(performance.now() - t0).toFixed(2), apronW, slotLayer };
  }

  // ---------------------------------------------------------------------------
  // Synth-6K v6.0 Neural Texture Compression (Tier 3) & Residual Blueprint (Tier 2)
  // Lazy-compiled S6K_WGSL.NTC_BLUEPRINT -> 0.0 ms impact on Tier 1 & Ultra Water!
  // ---------------------------------------------------------------------------
  _mkNtcOff(d0, d1, d2, d3, f0, f1, f2, f3, a0 = 0, a1 = 0, a2 = 0, a3 = 0, t0 = 0, t1 = 0, t2 = 0, t3 = 0) {
    const ab = new ArrayBuffer(64);
    new Uint32Array(ab, 0, 8).set([d0 >>> 0, d1 >>> 0, d2 >>> 0, d3 >>> 0, f0 >>> 0, f1 >>> 0, f2 >>> 0, f3 >>> 0]);
    new Float32Array(ab, 32, 4).set([a0, a1, a2, a3]);
    new Int32Array(ab, 48, 4).set([t0 | 0, t1 | 0, t2 | 0, t3 | 0]);
    return this._pushUniform(ab);
  }

  _clearNtcGridCache() {
    for (const entry of this._ntcGridCache.values()) {
      try { entry.texG0?.destroy?.(); } catch {}
      try { entry.texG1?.destroy?.(); } catch {}
    }
    this._ntcGridCache.clear();
    this._ntcGridCacheBytes = 0;
  }

  evictNtcGridCache(decodedOrNtcb) {
    const ntcb = decodedOrNtcb?.sections?.NTCB ?? decodedOrNtcb;
    if (!ntcb || typeof ntcb !== 'object') return false;
    const entry = this._ntcGridCache.get(ntcb);
    if (!entry) return false;
    this._ntcGridCache.delete(ntcb);
    this._ntcGridCacheBytes = Math.max(0, this._ntcGridCacheBytes - entry.bytes);
    try { entry.texG0?.destroy?.(); } catch {}
    try { entry.texG1?.destroy?.(); } catch {}
    return true;
  }

  _prepareNtcResources(decoded, { cacheGrid = false } = {}) {
    const { device } = this;
    const ntcb = decoded.sections.NTCB;
    const fineNcap = (ntcb.hasFineNca && decoded.sections.NCAP) ? decoded.sections.NCAP : null;

    device.queue.writeBuffer(this._ntcMlpBuf, 0, ntcb.uNtcF32);
    device.queue.writeBuffer(this._ntcPbrBuf, 0, ntcb.pbrWeightsF32);

    let fineWeightsBuf = null;
    if (fineNcap) {
      fineWeightsBuf = this._ensureNcaWeights(fineNcap.gpuWeightsF32.byteLength);
      device.queue.writeBuffer(fineWeightsBuf, 0, fineNcap.gpuWeightsF32);
    }

    const cachedEntry = cacheGrid ? this._ntcGridCache.get(ntcb) : null;
    if (cachedEntry) {
      this._ntcGridCache.delete(ntcb);
      this._ntcGridCache.set(ntcb, cachedEntry);
      return {
        ntcb,
        fineNcap,
        fineWeightsBuf,
        texG0: cachedEntry.texG0,
        texG1: cachedEntry.texG1,
        vG0: cachedEntry.vG0,
        vG1: cachedEntry.vG1,
        cached: true,
      };
    }

    const gridUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST;
    const texG0 = this._createTex({
      label: `s6k-ntc-g0-${ntcb.W0}x${ntcb.H0}`,
      size: [ntcb.W0, ntcb.H0, 4],
      mipLevelCount: 1,
      format: 'rgba8unorm',
      usage: gridUsage,
    }, 'materials-scratch');
    const texG1 = this._createTex({
      label: `s6k-ntc-g1-${ntcb.W1}x${ntcb.H1}`,
      size: [ntcb.W1, ntcb.H1, 2],
      mipLevelCount: 1,
      format: 'rgba8unorm',
      usage: gridUsage,
    }, 'materials-scratch');

    device.queue.writeTexture(
      { texture: texG0, mipLevel: 0, origin: [0, 0, 0] },
      ntcb.g0Rgba,
      { bytesPerRow: ntcb.W0 * 4, rowsPerImage: ntcb.H0 },
      [ntcb.W0, ntcb.H0, 4],
    );
    device.queue.writeTexture(
      { texture: texG1, mipLevel: 0, origin: [0, 0, 0] },
      ntcb.g1Rgba,
      { bytesPerRow: ntcb.W1 * 4, rowsPerImage: ntcb.H1 },
      [ntcb.W1, ntcb.H1, 2],
    );

    const vG0 = texG0.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 4, baseMipLevel: 0, mipLevelCount: 1 });
    const vG1 = texG1.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 2, baseMipLevel: 0, mipLevelCount: 1 });
    const gridBytes = (ntcb.W0 * ntcb.H0 * 4 + ntcb.W1 * ntcb.H1 * 2) * 4;

    let cached = false;
    if (cacheGrid && this._maxNtcGridCacheBytes >= gridBytes) {
      while (this._ntcGridCache.size > 0 && this._ntcGridCacheBytes + gridBytes > this._maxNtcGridCacheBytes) {
        const oldestKey = this._ntcGridCache.keys().next().value;
        this.evictNtcGridCache(oldestKey);
      }
      this._ntcGridCache.set(ntcb, { texG0, texG1, vG0, vG1, bytes: gridBytes });
      this._ntcGridCacheBytes += gridBytes;
      cached = true;
    }

    return {
      ntcb,
      fineNcap,
      fineWeightsBuf,
      texG0,
      texG1,
      vG0,
      vG1,
      cached,
    };
  }

  _encodeNcaStepsOnly(enc, ncap, weightsBuf, pair, { gridW, wLv, steps, seed, sampler }) {
    const viewArr = (t) => t.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 4, baseMipLevel: 0, mipLevelCount: 1 });
    const dA = this._dummyTex1x1A.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const dB = this._dummyTex1x1B.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    const wg = Math.ceil(gridW / 8);
    const H = ncap.hiddenH;
    const nL = ncap.numLevels;
    const bg01 = this._bg(this._ncaBgl, [this._uRingBuf, weightsBuf, viewArr(pair[0]), sampler, viewArr(pair[1]), dA, dB]);
    const bg10 = this._bg(this._ncaBgl, [this._uRingBuf, weightsBuf, viewArr(pair[1]), sampler, viewArr(pair[0]), dA, dB]);
    for (let s = 0; s < steps; s++) {
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pNcaStep);
      pass.setBindGroup(0, (s & 1) ? bg10 : bg01, [
        this._mkNcaOff(gridW, H, wLv, s, steps, seed, true, nL, s / Math.max(steps, 1), 0, 0, 1.0, 0, 0, gridW, 0),
      ]);
      pass.dispatchWorkgroups(wg, wg, 1);
      pass.end();
    }
    return (steps & 1) ? pair[1] : pair[0];
  }

  _encodeNtcTileState(enc, decoded, ntcRes, {
    size,
    outW,
    orgX = 0,
    orgY = 0,
    useQuads = false,
    seed = 0,
    detailSeed = null,
    detailStrength = 1.0,
    maxResidual = null,
    pbr2texOnly = false,
  }) {
    const { ntcb, fineNcap, fineWeightsBuf, vG0, vG1 } = ntcRes;
    const viewArr = (t) => t.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 4, baseMipLevel: 0, mipLevelCount: 1 });
    const smpGrid = ntcb.borderClamp ? this._clampSampler : this._wrapSampler;
    const runFine = Boolean(fineNcap && fineWeightsBuf && detailStrength > 0);

    const borderClampFlag = ntcb.borderClamp ? 1 : 0;
    const borderClampF = ntcb.borderClamp ? 1.0 : 0.0;

    // Case A: Tier 3 NTC (or Tier 2 with detailStrength == 0) -> single continuous cs_ntc_decode, 0-px halo!
    if (!runFine) {
      const stateOut = this._getNtcStateTex('out', outW);
      const wg = Math.ceil(outW / 8);
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pNtcDecode);
      pass.setBindGroup(0, this._bg(this._ntcBgl, [
        this._uRingBuf, this._ntcMlpBuf, vG0, vG1, smpGrid, viewArr(stateOut),
      ]), [this._mkNtcOff(outW, outW, size, size, ntcb.W0, ntcb.H0, ntcb.W1, ntcb.H1, borderClampF, 0, 0, 0, orgX, orgY, 0, 0)]);
      pass.dispatchWorkgroups(wg, wg, 1);
      pass.end();
      return { stateTex: stateOut, srcOffX: 0, srcOffY: 0 };
    }

    // Case B: Tier 2 Blueprint / v6.4 Sharp-4K -> Continuous NTC-MLP + 2-Octave (W/2 -> W) High-Pass Orthogonal Fine NCA!
    const dSeed = (detailSeed !== undefined && detailSeed !== null) ? (detailSeed >>> 0) : (seed >>> 0);
    const maxRes = (maxResidual !== undefined && maxResidual !== null) ? maxResidual : (ntcb.maxResidual || 0.25);
    const steps0 = fineNcap.levelSteps[0] || 0;
    const steps1 = fineNcap.numLevels >= 2 ? (fineNcap.levelSteps[1] || 3) : (steps0 || 3);
    const hasTwoOctaves = fineNcap.numLevels >= 2 && steps0 > 0 && size >= 64;

    const halo1 = useQuads ? Math.max(S6K_NTCB_LIMITS.MODE_Q_HALO_TIER2, steps1 + 6) : 0;
    const span1 = outW + 2 * halo1;
    // For borderClamp tiles whose output core lies inside [0, size], keep the padded tile domain
    // strictly inside [0, size] so outer-edge NCA stencils & high-pass taps clamp at 0 / size-1
    // identically to monolithic baking (0-byte diff across 100% of pixels including outer 16px rim!).
    const clampTileDomain = Boolean(
      useQuads && ntcb.borderClamp && orgX >= 0 && orgY >= 0 && (orgX + outW) <= size && (orgY + outW) <= size && span1 <= size,
    );
    const ox1 = useQuads
      ? (clampTileDomain ? Math.max(0, Math.min(size - span1, orgX - halo1)) : (orgX - halo1))
      : 0;
    const oy1 = useQuads
      ? (clampTileDomain ? Math.max(0, Math.min(size - span1, orgY - halo1)) : (orgY - halo1))
      : 0;

    const smpLocal = (useQuads || ntcb.borderClamp) ? this._clampSampler : this._wrapSampler;
    const fuseClampBits = (ntcb.borderClamp ? 2 : 0) | (useQuads ? 4 : 0);

    let resHalf = null;
    let srcOffX1 = 0;
    let srcOffY1 = 0;
    let srcSpanPx1 = 0;

    if (hasTwoOctaves) {
      const halfFull = size >> 1;
      const halo0 = useQuads ? Math.ceil((Math.ceil(halo1 / 2) + steps0 + 4) / 2) * 2 : 0;
      const span0 = (outW >> 1) + 2 * halo0;
      const clampHalfDomain = Boolean(clampTileDomain && span0 <= halfFull);
      const ox0 = useQuads
        ? (clampHalfDomain ? Math.max(0, Math.min(halfFull - span0, Math.floor(orgX / 2) - halo0)) : (Math.floor(orgX / 2) - halo0))
        : 0;
      const oy0 = useQuads
        ? (clampHalfDomain ? Math.max(0, Math.min(halfFull - span0, Math.floor(orgY / 2) - halo0)) : (Math.floor(orgY / 2) - halo0))
        : 0;
      if (useQuads) {
        srcOffX1 = ox1 - 2 * ox0;
        srcOffY1 = oy1 - 2 * oy0;
        srcSpanPx1 = 2 * span0;
      }

      const baseHalf = this._getNtcStateTex('base', span0);
      const pairHalf = this._getNcaStatePair(span0);
      const wg0 = Math.ceil(span0 / 8);

      // 1. Decode continuous NTC blueprint at W/2
      {
        const pass = enc.beginComputePass();
        pass.setPipeline(this._pNtcDecode);
        pass.setBindGroup(0, this._bg(this._ntcBgl, [
          this._uRingBuf, this._ntcMlpBuf, vG0, vG1, smpGrid, viewArr(baseHalf),
        ]), [this._mkNtcOff(span0, span0, halfFull, halfFull, ntcb.W0, ntcb.H0, ntcb.W1, ntcb.H1, borderClampF, 0, 0, 0, ox0, oy0, 0, 0)]);
        pass.dispatchWorkgroups(wg0, wg0, 1);
        pass.end();
      }

      // 2. Seed Octave 0 fine NCA from baseHalf + seeded periodic noise
      {
        const pass = enc.beginComputePass();
        pass.setPipeline(this._pNtcInitFine);
        pass.setBindGroup(0, this._bg(this._ntcBgl, [
          this._uRingBuf, fineWeightsBuf, viewArr(baseHalf), viewArr(this._ncaDummyState), smpLocal, viewArr(pairHalf[0]),
        ]), [this._mkNtcOff(span0, span0, 0, dSeed, 0, borderClampFlag, halfFull, halfFull, 1.0, 0, 0, 0, ox0, oy0, 0, 0)]);
        pass.dispatchWorkgroups(wg0, wg0, 1);
        pass.end();
      }

      // 3. Run steps0 fine NCA steps
      const ncaHalf = this._encodeNcaStepsOnly(enc, fineNcap, fineWeightsBuf, pairHalf, {
        gridW: span0, wLv: 0, steps: steps0, seed: dSeed, sampler: smpLocal,
      });

      // 4. High-pass orthogonal projection (r=1) + sigmoid(g3.w) gate -> resHalf (outResOnly = 1)
      // Kit 2 8B + Trap R-1: reuse inactive ping-pong slot when span0 !== span1 (0-byte diff, -9.19 MiB at 4K)
      resHalf = (span0 !== span1) ? pairHalf[1 - (steps0 & 1)] : this._getNtcStateTex('out', span0);
      {
        const pass = enc.beginComputePass();
        pass.setPipeline(this._pNtcFuseResidual);
        pass.setBindGroup(0, this._bg(this._ntcBgl, [
          this._uRingBuf, this._ntcPbrBuf, viewArr(baseHalf), viewArr(ncaHalf), smpLocal, viewArr(resHalf),
        ]), [this._mkNtcOff(span0, span0, 1, 1 | fuseClampBits, halfFull, halfFull, 0, 0, detailStrength, maxRes, 0, 0, 0, 0, 0, 0)]);
        pass.dispatchWorkgroups(wg0, wg0, 1);
        pass.end();
      }
    }

    const baseFull = this._getNtcStateTex('base', span1);
    const pairFull = this._getNcaStatePair(span1);
    const wg1 = Math.ceil(span1 / 8);
    const lv1 = hasTwoOctaves ? 1 : 0;

    // 5. Decode crisp continuous full-res NTC blueprint at W
    {
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pNtcDecode);
      pass.setBindGroup(0, this._bg(this._ntcBgl, [
        this._uRingBuf, this._ntcMlpBuf, vG0, vG1, smpGrid, viewArr(baseFull),
      ]), [this._mkNtcOff(span1, span1, size, size, ntcb.W0, ntcb.H0, ntcb.W1, ntcb.H1, borderClampF, 0, 0, 0, ox1, oy1, 0, 0)]);
      pass.dispatchWorkgroups(wg1, wg1, 1);
      pass.end();
    }

    // 6. Initialize Octave 1 fine NCA = baseFull + bilinear(resHalf) + seeded noise
    {
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pNtcInitFine);
      pass.setBindGroup(0, this._bg(this._ntcBgl, [
        this._uRingBuf, fineWeightsBuf, viewArr(baseFull), viewArr(hasTwoOctaves ? resHalf : this._ncaDummyState), smpLocal, viewArr(pairFull[0]),
      ]), [this._mkNtcOff(span1, span1, lv1, dSeed, hasTwoOctaves ? 1 : 0, borderClampFlag, size, size, 1.0, srcOffX1, srcOffY1, srcSpanPx1, ox1, oy1, 0, 0)]);
      pass.dispatchWorkgroups(wg1, wg1, 1);
      pass.end();
    }

    // 7. Run steps1 fine NCA steps
    const ncaFull = this._encodeNcaStepsOnly(enc, fineNcap, fineWeightsBuf, pairFull, {
      gridW: span1, wLv: lv1, steps: steps1, seed: dSeed, sampler: smpLocal,
    });

    // 8. High-pass orthogonal projection (r=2 at W, r=1 if single-octave) + gate -> outFull = baseFull + gatedHp
    // Kit 2 8B: reuse inactive ping-pong slot (-35.15 MiB at 4K; 3 distinct GPUTexture bindings)
    // Kit 2 8C2 + Trap S-3: bit3 (8) skips dead g=2,3 writes ONLY when pbr2texOnly is true
    const outFull = pairFull[1 - (steps1 & 1)];
    const terminalFuseFlags = fuseClampBits | (pbr2texOnly ? 8 : 0);
    {
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pNtcFuseResidual);
      pass.setBindGroup(0, this._bg(this._ntcBgl, [
        this._uRingBuf, this._ntcPbrBuf, viewArr(baseFull), viewArr(ncaFull), smpLocal, viewArr(outFull),
      ]), [this._mkNtcOff(span1, span1, hasTwoOctaves ? 2 : 1, terminalFuseFlags, size, size, 0, 0, detailStrength, maxRes, 0, 0, 0, 0, 0, 0)]);
      pass.dispatchWorkgroups(wg1, wg1, 1);
      pass.end();
    }

    return { stateTex: outFull, srcOffX: useQuads ? (orgX - ox1) : 0, srcOffY: useQuads ? (orgY - oy1) : 0 };
  }

  async _bakeNtcbMaterial(decoded, opts = {}) {
    const {
      size = 1024,
      mode = 'auto',        // 'auto' | 'tiled' | 'monolithic'
      format = 'bc7',
      generateMips = true,
      mipCount: reqMipCount = null,
      seedOffset = 0,
      detailSeed = null,
      detailStrength = 1.0,
      maxResidual = null,
      captureDiagnostics = false,
      targetTex0 = null,
      targetTex1 = null,
      targetLayer = 0,
      targetLayer0 = targetLayer,
      targetLayer1 = targetLayer,
      tilePaceEvery = null,
      bc7ColorAlpha = false,
      wait = true,
      auxPack = null,
      _owned = null,
      _cacheNtcGrid = false,
      _skipMeso = false,
    } = opts;
    const t0 = performance.now();
    const detailOpts = normalizeDetailOptions(opts);
    const isDetailProfile = detailOpts.outputProfile !== 'pbr-2tex';
    const isHybrid = detailOpts.outputProfile === 'detail-hybrid';
    const isCompact = detailOpts.outputProfile === 'detail-compact-1tex';
    const fmt = this._resolveProfileFormats(detailOpts, format);
    const wantColorAlpha = Boolean(bc7ColorAlpha && !isDetailProfile && fmt.isCompressed);
    await this._ensureV6NtcReady();
    if (fmt.isASTC) await this._ensureAstcReady();
    if (wantColorAlpha && fmt.isBC) await this._ensureV5ExtReady();
    if (isDetailProfile && !fmt.isCompressed) await this._ensureDetailPackReady();
    const { device } = this;

    const writeTex0 = targetLayer0 !== null && targetLayer0 !== undefined;
    const writeTex1 = isCompact ? false : (targetLayer1 !== null && targetLayer1 !== undefined);
    if (!writeTex0 && !writeTex1) {
      throw new S6kBakeError('bakeMaterial requires at least one of targetLayer0 or targetLayer1 to be non-null');
    }
    if (writeTex0 && writeTex1 && targetTex0 && targetTex1 && targetTex0 === targetTex1 && targetLayer0 === targetLayer1) {
      throw new S6kBakeError(`bakeMaterial cannot write both tex0 and tex1 to the same array layer (${targetLayer0}) of the same GPUTexture`);
    }

    const ntcb = decoded.sections.NTCB;
    this._activeStage = 'ntcb:prepare';
    this._beginURingBatch(wait);
    const ntcRes = this._prepareNtcResources(decoded, { cacheGrid: Boolean(_cacheNtcGrid) });

    const useBC = fmt.isCompressed;
    const bc5Normals = fmt.bc5Normals;
    const actualFormat0 = fmt.format0;
    const actualFormat1 = fmt.format1;
    const mipCountNormal = resolveTargetMipCount(size, generateMips, reqMipCount, writeTex0 ? targetTex0 : null, writeTex1 ? targetTex1 : null, { isHybrid, isNormal: true });
    const scalarSize = (isHybrid && detailOpts.scalarScale === 0.5) ? Math.max(4, size >> 1) : size;
    const scalarReqMips = (reqMipCount !== null && reqMipCount !== undefined && detailOpts.scalarScale === 0.5)
      ? Math.max(1, reqMipCount - 1)
      : reqMipCount;
    const mipCountScalar = isHybrid
      ? resolveTargetMipCount(scalarSize, generateMips, scalarReqMips, null, writeTex1 ? targetTex1 : null, { isHybrid: true, isNormal: false })
      : 0;
    const workMipsNeeded = isHybrid && detailOpts.scalarScale === 0.5
      ? Math.max(mipCountNormal, mipCountScalar + 1)
      : mipCountNormal;
    const mipOpts = { normalRange: detailOpts.normalRange, linearAlbedoMips: detailOpts.linearAlbedoMips };
    const seed = (((decoded.seed ?? 311) >>> 0) + (seedOffset >>> 0)) >>> 0;

    const useQuads = mode === 'tiled' ? (size >= 512) : (mode === 'monolithic' ? false : (size > QUAD_CORE));
    const coreW = useQuads ? Math.min(QUAD_CORE, size >> 1) : size;
    const quadCount = useQuads ? (size / coreW) : 1;
    const paceEvery = resolveTilePaceEvery(tilePaceEvery, quadCount, wait);
    const totalTiles = quadCount * quadCount;

    const auxDstView = auxPack?.dstTex
      ? auxPack.dstTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })
      : null;
    const auxPrevView = auxPack?.prevTex
      ? auxPack.prevTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })
      : null;

    let tex0 = targetTex0;
    let tex1 = isCompact ? null : targetTex1;
    let height512 = null;
    let submitted = false;

    try {
      if (!isDetailProfile && !useBC) {
        const texUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
        if (writeTex0 && !tex0) {
          tex0 = this._createTex({ label: `s6k-ntc-rgba0-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: 'rgba8unorm', usage: texUsage }, 'materials');
          _owned?.push(tex0);
        }
        if (writeTex1 && !tex1) {
          tex1 = this._createTex({ label: `s6k-ntc-rgba1-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: 'rgba8unorm', usage: texUsage }, 'materials');
          _owned?.push(tex1);
        }
        const needsTemp0 = !writeTex0 || (tex0.usage !== undefined && (tex0.usage & GPUTextureUsage.STORAGE_BINDING) === 0);
        const needsTemp1 = !writeTex1 || (tex1.usage !== undefined && (tex1.usage & GPUTextureUsage.STORAGE_BINDING) === 0);
        const pooledWork = (needsTemp0 || needsTemp1) ? this._getWorkPair(size, mipCountNormal) : null;
        const temp0 = needsTemp0 ? pooledWork.tex0 : null;
        const temp1 = needsTemp1 ? pooledWork.tex1 : null;

        const bakeDst0 = temp0 ?? tex0;
        const bakeDst1 = temp1 ?? tex1;
        const bakeLayer0 = temp0 ? 0 : targetLayer0;
        const bakeLayer1 = temp1 ? 0 : targetLayer1;

        const v0 = bakeDst0.createView({ dimension: '2d', baseArrayLayer: bakeLayer0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });
        const v1 = bakeDst1.createView({ dimension: '2d', baseArrayLayer: bakeLayer1, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });

        const hasCoarseTail = Boolean(generateMips && mipCountNormal > 1);
        let tileIdx = 0;
        for (let qy = 0; qy < quadCount; qy++) {
          for (let qx = 0; qx < quadCount; qx++) {
            this._activeStage = `ntcb:tile(${qx},${qy}/${quadCount}x${quadCount})`;
            const enc = device.createCommandEncoder();
            const dstX = qx * coreW;
            const dstY = qy * coreW;
            const { stateTex, srcOffX, srcOffY } = this._encodeNtcTileState(enc, decoded, ntcRes, {
              size, outW: coreW, orgX: dstX, orgY: dstY, useQuads, seed, detailSeed, detailStrength, maxResidual,
              pbr2texOnly: !auxDstView,
            });
            this._encodeNcaPack(enc, NTC_PACK_META, this._ntcPbrBuf, stateTex, v0, v1, {
              outW: coreW, srcOffX, srcOffY, dstOffX: dstX, dstOffY: dstY, normalRange: detailOpts.normalRange,
            });
            if (auxDstView) {
              this._encodeNcaPackAux(enc, NTC_PACK_META, this._ntcPbrBuf, stateTex, auxPrevView, auxDstView, {
                outW: coreW,
                channelMode: auxPack.channelMode ?? 0,
                initZero: Boolean(auxPack.initZero),
                forceAlphaOne: Boolean(auxPack.forceAlphaOne),
                srcOffX, srcOffY, dstOffX: dstX, dstOffY: dstY,
              });
            }
            this._flushURing();
            device.queue.submit([enc.finish()]);
            submitted = true;
            tileIdx++;
            if (paceEvery > 0 && (tileIdx % paceEvery === 0) && (tileIdx < totalTiles || hasCoarseTail)) {
              this._activeStage = `ntcb:pace(${tileIdx}/${totalTiles})`;
              await this._raceLost(device.queue.onSubmittedWorkDone());
            }
          }
        }

        if (generateMips && mipCountNormal > 1) {
          this._activeStage = 'ntcb:coarse-tail';
          const encM = device.createCommandEncoder();
          const passM = encM.beginComputePass();
          this._encodeMipChainRGBA8(passM, bakeDst0, bakeDst1, bakeLayer0, bakeLayer1, size, 0, mipCountNormal - 1, mipOpts);
          passM.end();
          this._flushURing();
          device.queue.submit([encM.finish()]);
        }

        if ((temp0 && writeTex0) || (temp1 && writeTex1)) {
          const encCp = device.createCommandEncoder();
          for (let m = 0; m < mipCountNormal; m++) {
            const mw = Math.max(1, size >> m);
            if (temp0 && writeTex0) {
              encCp.copyTextureToTexture({ texture: temp0, mipLevel: m, origin: [0, 0, 0] }, { texture: tex0, mipLevel: m, origin: [0, 0, targetLayer0] }, [mw, mw, 1]);
            }
            if (temp1 && writeTex1) {
              encCp.copyTextureToTexture({ texture: temp1, mipLevel: m, origin: [0, 0, 0] }, { texture: tex1, mipLevel: m, origin: [0, 0, targetLayer1] }, [mw, mw, 1]);
            }
          }
          device.queue.submit([encCp.finish()]);
        }

        if (wait || captureDiagnostics) {
          this._activeStage = 'ntcb:queue-wait';
          await this._raceLost(device.queue.onSubmittedWorkDone());
          this._flushDeferredDestroy();
        }
        if (captureDiagnostics && size >= 512 && generateMips) {
          const m512 = Math.round(Math.log2(size / 512));
          const rgba512 = await this.readTextureMipRGBA8(bakeDst1, m512, 512, bakeLayer1);
          height512 = new Float32Array(512 * 512);
          for (let i = 0; i < 512 * 512; i++) height512[i] = rgba512[i * 4 + 3] / 255.0;
        }
      } else {
        const outUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
        if (writeTex0 && !tex0) {
          tex0 = this._createTex({ label: `s6k-ntc-0-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: actualFormat0, usage: outUsage }, 'materials');
          _owned?.push(tex0);
        }
        if (writeTex1 && !tex1) {
          tex1 = this._createTex({
            label: `s6k-ntc-1-${decoded.slug}`,
            size: [isHybrid ? scalarSize : size, isHybrid ? scalarSize : size, 1],
            mipLevelCount: isHybrid ? mipCountScalar : mipCountNormal,
            format: actualFormat1,
            usage: outUsage,
          }, 'materials');
          _owned?.push(tex1);
        }

        const localMips = useQuads ? Math.min(3, workMipsNeeded) : workMipsNeeded;
        const { tex0: work0, tex1: work1 } = this._getWorkPair(coreW, localMips);

        let coarseTex0 = null;
        let coarseTex1 = null;
        const coarseStartMip = useQuads && workMipsNeeded > 2 ? 2 : -1;
        if (coarseStartMip >= 0) {
          const cw = size >> coarseStartMip;
          const cMips = workMipsNeeded - coarseStartMip;
          const cPair = this._getCoarsePair(cw, cMips);
          coarseTex0 = cPair.tex0;
          coarseTex1 = cPair.tex1;
        }

        const dstOut0 = writeTex0 ? tex0 : null;
        const dstOut1 = writeTex1 ? tex1 : null;
        const wv0 = work0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
        const wv1 = work1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });

        let tileIdx = 0;
        for (let qy = 0; qy < quadCount; qy++) {
          for (let qx = 0; qx < quadCount; qx++) {
            this._activeStage = `ntcb:tile(${qx},${qy}/${quadCount}x${quadCount})`;
            const enc = device.createCommandEncoder();
            const dstX = qx * coreW;
            const dstY = qy * coreW;
            const { stateTex, srcOffX, srcOffY } = this._encodeNtcTileState(enc, decoded, ntcRes, {
              size, outW: coreW, orgX: dstX, orgY: dstY, useQuads, seed, detailSeed, detailStrength, maxResidual,
              pbr2texOnly: !isDetailProfile && !auxDstView,
            });
            this._encodeNcaPack(enc, NTC_PACK_META, this._ntcPbrBuf, stateTex, wv0, wv1, {
              outW: coreW, srcOffX, srcOffY, dstOffX: 0, dstOffY: 0, normalRange: detailOpts.normalRange,
            });
            if (auxDstView) {
              this._encodeNcaPackAux(enc, NTC_PACK_META, this._ntcPbrBuf, stateTex, auxPrevView, auxDstView, {
                outW: coreW,
                channelMode: auxPack.channelMode ?? 0,
                initZero: Boolean(auxPack.initZero),
                forceAlphaOne: Boolean(auxPack.forceAlphaOne),
                srcOffX, srcOffY, dstOffX: dstX, dstOffY: dstY,
              });
            }

            if (localMips > 1) {
              const passM = enc.beginComputePass();
              this._encodeMipChainRGBA8(passM, work0, work1, 0, 0, coreW, 0, localMips - 1, mipOpts);
              passM.end();
            }

            const encodeLocalCount = coarseStartMip >= 0 ? coarseStartMip : localMips;
            if (isDetailProfile) {
              this._emitDetailWorkMips(enc, work0, work1, {
                startMip: 0, count: encodeLocalCount, baseW: coreW, globalMipOffset: 0, qx, qy,
                dstTex0: dstOut0, dstTex1: dstOut1, dstLayer0: targetLayer0, dstLayer1: targetLayer1,
                mipCountNormal, mipCountScalar, detailOpts, fmt,
                stateTex, weightsBuf: this._ntcPbrBuf, stateOffX: srcOffX, stateOffY: srcOffY,
              });
            } else {
              for (let m = 0; m < encodeLocalCount; m++) {
                const mw = Math.max(1, coreW >> m);
                const sv0 = writeTex0 ? work0.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }) : null;
                const sv1 = writeTex1 ? work1.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }) : null;
                this._encodeBcnUpload(enc, sv0, sv1, dstOut0, dstOut1, {
                  srcW: mw, dstX: qx * mw, dstY: qy * mw, dstLayer0: targetLayer0, dstLayer1: targetLayer1, dstMip: m, bc5Normals, normalWeighted: !bc5Normals, tex0ColorAlpha: wantColorAlpha,
                });
              }
            }

            if (coarseStartMip >= 0) {
              const subW = coreW >> coarseStartMip;
              enc.copyTextureToTexture({ texture: work0, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseTex0, mipLevel: 0, origin: [qx * subW, qy * subW, 0] }, [subW, subW, 1]);
              enc.copyTextureToTexture({ texture: work1, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseTex1, mipLevel: 0, origin: [qx * subW, qy * subW, 0] }, [subW, subW, 1]);
            }
            this._flushURing();
            device.queue.submit([enc.finish()]);
            submitted = true;
            tileIdx++;
            if (paceEvery > 0 && (tileIdx % paceEvery === 0) && (tileIdx < totalTiles || coarseStartMip >= 0)) {
              this._activeStage = `ntcb:pace(${tileIdx}/${totalTiles})`;
              await this._raceLost(device.queue.onSubmittedWorkDone());
            }
          }
        }

        if (coarseStartMip >= 0) {
          this._activeStage = 'ntcb:coarse-tail';
          const cw = size >> coarseStartMip;
          const cMips = workMipsNeeded - coarseStartMip;
          const encC = device.createCommandEncoder();
          if (cMips > 1) {
            const passC = encC.beginComputePass();
            this._encodeMipChainRGBA8(passC, coarseTex0, coarseTex1, 0, 0, cw, 0, cMips - 1, mipOpts);
            passC.end();
          }
          if (isDetailProfile) {
            this._emitDetailWorkMips(encC, coarseTex0, coarseTex1, {
              startMip: 0, count: cMips, baseW: cw, globalMipOffset: coarseStartMip, qx: 0, qy: 0,
              dstTex0: dstOut0, dstTex1: dstOut1, dstLayer0: targetLayer0, dstLayer1: targetLayer1,
              mipCountNormal, mipCountScalar, detailOpts, fmt,
            });
          } else {
            for (let cm = 0; cm < cMips; cm++) {
              const mw = Math.max(1, cw >> cm);
              const sv0 = writeTex0 ? coarseTex0.createView({ dimension: '2d', baseMipLevel: cm, mipLevelCount: 1 }) : null;
              const sv1 = writeTex1 ? coarseTex1.createView({ dimension: '2d', baseMipLevel: cm, mipLevelCount: 1 }) : null;
              this._encodeBcnUpload(encC, sv0, sv1, dstOut0, dstOut1, {
                srcW: mw, dstX: 0, dstY: 0, dstLayer0: targetLayer0, dstLayer1: targetLayer1, dstMip: coarseStartMip + cm, bc5Normals, normalWeighted: !bc5Normals, tex0ColorAlpha: wantColorAlpha,
              });
            }
          }
          this._flushURing();
          device.queue.submit([encC.finish()]);
        }
        if (wait) {
          this._activeStage = 'ntcb:queue-wait';
          await this._raceLost(device.queue.onSubmittedWorkDone());
          this._flushDeferredDestroy();
        }
      }
    } finally {
      if (!ntcRes.cached) {
        this._retireTransientsAfterSubmit([ntcRes.texG0, ntcRes.texG1], wait, submitted);
      }
    }

    const mesoInfo = (!_skipMeso && !targetTex0 && !targetTex1) ? this._uploadMesoTexture(decoded, _owned) : null;
    const detailMeta = this._buildDetailResultMeta({
      detailOpts, fmt, size, mipCountNormal, mipCountScalar, scalarSize,
      tex0, tex1, targetTex0, targetTex1, targetLayer0, targetLayer1, writeTex0, writeTex1, mesoInfo,
    });

    return {
      slug: decoded.slug,
      ...detailMeta,
      isNca: Boolean(ntcb.hasFineNca),
      isNtc: true,
      isBlueprint: decoded.profile === S6K_PROFILE.BLUEPRINT_160K,
      hasFineNca: Boolean(ntcb.hasFineNca),
      isV5: true,
      isV6: true,
      borderClamp: ntcb.borderClamp,
      profile: decoded.profile,
      hiddenH: ntcRes.fineNcap?.hiddenH ?? ntcb.H_mlp,
      channelMask: ntcb.channelMask ?? 0,
      auxType: ntcb.auxType ?? S6K_AUX_TYPE.NONE,
      numLevels: ntcRes.fineNcap?.numLevels ?? 2,
      size,
      bakeMs: +(performance.now() - t0).toFixed(2),
      height512,
      aoHeightScale: 0.25,
      ledgerSnapshot: this.ledger ? this.ledger.snapshot() : null,
    };
  }

  async _bakeNtcbVirtualApronTile(decoded, qx, qy, dstBc0, dstBc1, slotLayer, opts = {}) {
    const {
      virtualSize = 4096,
      tileSize = null,
      apron = VIRTUAL_APRON,
      seedOffset = 0,
      detailSeed = null,
      detailStrength = 1.0,
      maxResidual = null,
      bc5Normals = false,
      wait = true,
      _cacheNtcGrid = false,
    } = opts;
    const t0 = performance.now();
    await this._ensureV6NtcReady();
    const { detailOpts, fmt, useComp, mipOpts } = await this._prepareApronOutputEncode(dstBc0, dstBc1, opts);
    const { device } = this;
    this._beginURingBatch(wait);
    const ntcRes = this._prepareNtcResources(decoded, { cacheGrid: Boolean(_cacheNtcGrid) });

    const seed = (((decoded.seed ?? 311) >>> 0) + (seedOffset >>> 0)) >>> 0;
    const coreW = tileSize ?? (virtualSize >> 2);
    const apronW = coreW + 2 * apron; // 1032 (1024), 520 (512), 264 (256), 136 (128)
    const { tex0: work0, tex1: work1 } = this._getWorkPair(apronW, 2);
    let submitted = false;

    try {
      const enc = device.createCommandEncoder();
      const { stateTex, srcOffX, srcOffY } = this._encodeNtcTileState(enc, decoded, ntcRes, {
        size: virtualSize,
        outW: apronW,
        orgX: qx * coreW - apron,
        orgY: qy * coreW - apron,
        useQuads: true,
        seed,
        detailSeed,
        detailStrength,
        maxResidual,
        pbr2texOnly: detailOpts.outputProfile === 'pbr-2tex',
      });
      this._encodeNcaPack(
        enc, NTC_PACK_META, this._ntcPbrBuf, stateTex,
        work0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        work1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        { outW: apronW, srcOffX, srcOffY, dstOffX: 0, dstOffY: 0, normalRange: detailOpts.normalRange },
      );
      const passM = enc.beginComputePass();
      this._encodeMipChainRGBA8(passM, work0, work1, 0, 0, apronW, 0, 1, mipOpts);
      passM.end();

      this._emitApronTileToPool(enc, work0, work1, dstBc0, dstBc1, slotLayer, {
        apronW, detailOpts, fmt, useComp, bc5Normals,
      });
      this._flushURing();
      device.queue.submit([enc.finish()]);
      submitted = true;
      if (wait) {
        await this._raceLost(device.queue.onSubmittedWorkDone());
        this._flushDeferredDestroy();
      }
    } finally {
      if (!ntcRes.cached) {
        this._retireTransientsAfterSubmit([ntcRes.texG0, ntcRes.texG1], wait, submitted);
      }
    }
    return { bakeMs: +(performance.now() - t0).toFixed(2), apronW, slotLayer };
  }

  // ---------------------------------------------------------------------------
  // Synth-6K v4.0 Aux Channel Packer (Metallic / Translucency -> R/G/B/A or Grayscale)
  // Packs NCA state ch 8 (g2.x) directly into an RGBA8 staging texture or BC7/RGBA8 atlas slice.
  // ---------------------------------------------------------------------------
  static normalizeAuxChannelMode(channelIdx) {
    if (channelIdx === null || channelIdx === undefined || channelIdx === 'gray' || channelIdx === 'grayscale') return 0;
    if (channelIdx === 0 || channelIdx === 'r' || channelIdx === 'R') return 1;
    if (channelIdx === 1 || channelIdx === 'g' || channelIdx === 'G') return 2;
    if (channelIdx === 2 || channelIdx === 'b' || channelIdx === 'B') return 3;
    if (channelIdx === 3 || channelIdx === 'a' || channelIdx === 'A') return 4;
    throw new RangeError(`Invalid aux channelIdx: ${channelIdx} (expected 0..3, 'r'|'g'|'b'|'a', or 'gray'/null)`);
  }

  async packAuxChannel(presetInput, dstAuxTex, channelIdx = 0, {
    size = null,
    dstLayer = 0,
    initZero = false,
    forceAlphaOne = false,
    generateMips = false,
    seedOffset = 0,
    detailSeed = null,
    detailStrength = 1.0,
    maxResidual = null,
    wait = true,
    _reentrant = false,
  } = {}) {
    this._assertNotLost();
    const decoded = this._resolvePreset(presetInput);
    const ntcb = decoded.sections?.NTCB ?? null;
    const ncap = ntcb ? null : (decoded.sections?.NCAP ?? null);
    if (!ntcb && !ncap) {
      throw new S6kBakeError(`packAuxChannel requires an NCAP or NTCB preset (${decoded.slug} has neither)`);
    }
    const targetSize = size ?? dstAuxTex.width;
    validateBakeSize(this.device, targetSize, { min: 64, max: 4096, label: 'size' });
    const channelMode = Synth6kBaker.normalizeAuxChannelMode(channelIdx);

    return this._runGuarded(async () => {
      const t0 = performance.now();
      if (ntcb) await this._ensureV6NtcReady();
      else await this._ensureNcaReady();
      const { device } = this;

      const dstFormat = dstAuxTex.format ?? 'rgba8unorm';
      const isBC = isCompressedGpuFormat(dstFormat);
      if (isAstcGpuFormat(dstFormat)) await this._ensureAstcReady();
      const maxMips = dstAuxTex.mipLevelCount ?? (Math.floor(Math.log2(targetSize)) + 1);
      const mipCount = generateMips ? maxMips : 1;

    this._beginURingBatch(wait);
    const seed = (((decoded.seed ?? 311) >>> 0) + (seedOffset >>> 0)) >>> 0;
    const useQuads = targetSize > 1024;
    const coreW = useQuads ? 1024 : targetSize;
    const quadCount = useQuads ? (targetSize / coreW) : 1;

    const dstHasStorage = !isBC && (dstAuxTex.usage === undefined || (dstAuxTex.usage & GPUTextureUsage.STORAGE_BINDING) !== 0);
    const dstHasCopySrc = dstAuxTex.usage === undefined || (dstAuxTex.usage & GPUTextureUsage.COPY_SRC) !== 0;
    const auxPair = this._getAuxWorkPair(targetSize, mipCount);
    const writeDirect = dstHasStorage && !isBC && (initZero || channelMode === 0 || dstHasCopySrc);
    const writeTex = writeDirect ? dstAuxTex : auxPair.texA;
    const writeLayer = writeDirect ? dstLayer : 0;
    const outView = writeTex.createView({ dimension: '2d', baseArrayLayer: writeLayer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });

    // Preserve previous RGBA8 channels without read+write texture aliasing in the same compute pass
    let prevView = null;
    if (!initZero && channelMode > 0 && !isBC) {
      if (writeDirect) {
        const encCp = device.createCommandEncoder();
        encCp.copyTextureToTexture(
          { texture: dstAuxTex, mipLevel: 0, origin: [0, 0, dstLayer] },
          { texture: auxPair.texB, mipLevel: 0, origin: [0, 0, 0] },
          [targetSize, targetSize, 1],
        );
        device.queue.submit([encCp.finish()]);
        prevView = auxPair.texB.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      } else {
        prevView = dstAuxTex.createView({ dimension: '2d', baseArrayLayer: dstLayer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });
      }
    }

    const isReusableDecoded = Boolean(presetInput && typeof presetInput === 'object' && presetInput.sections?.NTCB);
    let ntcRes = null;
    let submitted = false;
    try {
      if (ntcb) {
        ntcRes = this._prepareNtcResources(decoded, { cacheGrid: isReusableDecoded });
        for (let qy = 0; qy < quadCount; qy++) {
          for (let qx = 0; qx < quadCount; qx++) {
            const enc = device.createCommandEncoder();
            const dstX = qx * coreW;
            const dstY = qy * coreW;
            const { stateTex, srcOffX, srcOffY } = this._encodeNtcTileState(enc, decoded, ntcRes, {
              size: targetSize, outW: coreW, orgX: dstX, orgY: dstY, useQuads, seed, detailSeed, detailStrength, maxResidual,
              pbr2texOnly: false,
            });
            this._encodeNcaPackAux(enc, NTC_PACK_META, this._ntcPbrBuf, stateTex, prevView, outView, {
              outW: coreW,
              channelMode,
              initZero: initZero || !prevView,
              forceAlphaOne,
              srcOffX, srcOffY, dstOffX: dstX, dstOffY: dstY,
            });
            this._flushURing();
            device.queue.submit([enc.finish()]);
            submitted = true;
          }
        }
      } else {
        const weightsBuf = this._ensureNcaWeights(ncap.gpuWeightsF32.byteLength);
        device.queue.writeBuffer(weightsBuf, 0, ncap.gpuWeightsF32);
        const baseMaxW = Math.min(targetSize, 1024);
        const stateGlobal = this._runNcaGlobalPyramid(ncap, weightsBuf, baseMaxW, seed);
        if (!useQuads) {
          const enc = device.createCommandEncoder();
          this._encodeNcaPackAux(enc, ncap, weightsBuf, stateGlobal, prevView, outView, {
            outW: targetSize,
            channelMode,
            initZero: initZero || !prevView,
            forceAlphaOne,
          });
          this._flushURing();
          device.queue.submit([enc.finish()]);
        } else {
          for (let qy = 0; qy < quadCount; qy++) {
            for (let qx = 0; qx < quadCount; qx++) {
              const enc = device.createCommandEncoder();
              this._encodeNcaHighResTile(enc, ncap, weightsBuf, stateGlobal, null, null, {
                size: targetSize, coreW, outW: coreW, apron: 0, qx, qy, dstOrgX: qx * coreW, dstOrgY: qy * coreW, seed,
                onTileState: (st, sox, soy, ow, dox, doy) => {
                  this._encodeNcaPackAux(enc, ncap, weightsBuf, st, prevView, outView, {
                    outW: ow,
                    channelMode,
                    initZero: initZero || !prevView,
                    forceAlphaOne,
                    srcOffX: sox,
                    srcOffY: soy,
                    dstOffX: dox,
                    dstOffY: doy,
                  });
                },
              });
              this._flushURing();
              device.queue.submit([enc.finish()]);
            }
          }
        }
      }

      const encFin = device.createCommandEncoder();
      if (generateMips && mipCount > 1) {
        this._encodePtMipChain(encFin, writeTex, targetSize, mipCount, { isSrgb: false, layer: writeLayer });
      }
      if (!writeDirect) {
        for (let m = 0; m < mipCount; m++) {
          const mw = Math.max(1, targetSize >> m);
          if (isBC) {
            const sv = writeTex.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 });
            this._encodeBcnUpload(encFin, null, sv, null, dstAuxTex, {
              srcW: mw, dstX: 0, dstY: 0, dstLayer0: null, dstLayer1: dstLayer, dstMip: m,
              bc5Normals: false, enableMode5: true, uniformWeights: true,
            });
          } else {
            encFin.copyTextureToTexture(
              { texture: writeTex, mipLevel: m, origin: [0, 0, 0] },
              { texture: dstAuxTex, mipLevel: m, origin: [0, 0, dstLayer] },
              [mw, mw, 1],
            );
          }
        }
      }
      this._flushURing();
      device.queue.submit([encFin.finish()]);
      submitted = true;
      if (wait) {
        await this._raceLost(device.queue.onSubmittedWorkDone());
        this._flushDeferredDestroy();
      }
    } finally {
      if (ntcRes && !ntcRes.cached) {
        this._retireTransientsAfterSubmit([ntcRes.texG0, ntcRes.texG1], wait, submitted);
      }
    }
    return {
      slug: decoded.slug,
      auxType: (ntcb ?? ncap).auxType ?? S6K_AUX_TYPE.NONE,
      channelMode,
      size: targetSize,
      mipCount,
      layer: dstLayer,
      bakeMs: +(performance.now() - t0).toFixed(2),
    };
    }, { reentrant: Boolean(_reentrant), wait });
  }

  _finalizeAuxToAtlas(srcAuxTex, dstTex, dstLayer, { size, mipCount, generateMips = true } = {}) {
    const { device } = this;
    const dstFormat = dstTex.format ?? (this.supportsBC ? 'bc7-rgba-unorm' : (this.supportsASTC ? 'astc-4x4-unorm' : 'rgba8unorm'));
    const isBC = isCompressedGpuFormat(dstFormat);
    this._beginURingBatch(false);
    const enc = device.createCommandEncoder();
    if (generateMips && mipCount > 1) {
      this._encodePtMipChain(enc, srcAuxTex, size, mipCount, { isSrgb: false, layer: 0 });
    }
    for (let m = 0; m < mipCount; m++) {
      const mw = Math.max(1, size >> m);
      if (isBC) {
        const sv = srcAuxTex.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 });
        this._encodeBcnUpload(enc, null, sv, null, dstTex, {
          srcW: mw, dstX: 0, dstY: 0, dstLayer0: null, dstLayer1: dstLayer, dstMip: m,
          bc5Normals: false, enableMode5: true, uniformWeights: true,
        });
      } else {
        enc.copyTextureToTexture(
          { texture: srcAuxTex, mipLevel: m, origin: [0, 0, 0] },
          { texture: dstTex, mipLevel: m, origin: [0, 0, dstLayer] },
          [mw, mw, 1],
        );
      }
    }
    this._flushURing();
    device.queue.submit([enc.finish()]);
  }

  // ---------------------------------------------------------------------------
  // Synth-6K v5.0 Universal 12-Ch glTF 2.0 / Gelatin v19 PBR Texture Set Baker
  // - Alpha-weighted Toksvig/LEAN mips + exact GPU Castaño cutout coverage preservation
  // - BC7 Adaptive Mode 5 alpha (FLAG_TEX0_MODE5_ALPHA) + Anisotropy half-angle block sign-align (FLAG_ANISO_SIGN_ALIGN)
  // - Emits ONLY active native Gelatin v19 slots (`null` when absent -> 0 wasted VRAM!):
  //   baseColorTexture, normalTexture, metallicRoughnessTexture (& aliased occlusionTexture),
  //   emissiveTexture, anisotropyTexture, thicknessTexture, heightTexture + ready-to-pass `.materialProps`!
  // ---------------------------------------------------------------------------
  // Universal glTF 2.0 / Gelatin 12-Channel PBR Baker
  // Channel transfer functions: `baseColorTexture` & `emissiveTexture` store sRGB RGB + linear A
  // in UNORM GPU formats (`bc7-rgba-unorm`/`astc-4x4-unorm`/`rgba8unorm`); `normalTexture`,
  // `metallicRoughnessTexture`, `heightTexture`, `thicknessTexture`, and `anisotropyTexture` are linear.
  // `linearAlbedoMips = false` (default) performs sRGB-linearized box mip averaging on `baseColorTexture`.
  // ---------------------------------------------------------------------------
  async bakeGltfPbr(presetInput, opts = {}) {
    this._assertNotLost();
    const {
      size = 1024,
      format = 'auto',
      generateMips = true,
      includeHeight = true,
      includeAux = true,
      seedOffset = 0,
      detailSeed = null,
      detailStrength = 1.0,
      maxResidual = null,
      fallbackMetallic = 0.0,
      fallbackThickness = 0.0,
      normalRange = 1.0,
      linearAlbedoMips = false,
      bc7ColorAlpha = false,
      label = null,
      tilePaceEvery = null,
      wait = true,
      _cacheNtcGrid = undefined,
    } = opts;
    validateBakeSize(this.device, size, { min: 64, max: 4096, label: 'size' });
    const clampedNr = normalizeNormalRange(normalRange);
    const linAlbMips = Boolean(linearAlbedoMips);
    const mipOpts = { normalRange: clampedNr, linearAlbedoMips: linAlbMips };
    const cacheNtcGrid = _cacheNtcGrid !== undefined
      ? Boolean(_cacheNtcGrid)
      : Boolean(presetInput && typeof presetInput === 'object' && presetInput.sections?.NTCB);
    const fmt = this._resolveCompressedFormat(format, { allowBc5: false });
    const decoded = this._resolvePreset(presetInput);

    return this._runGuarded(async (owned) => {
      const t0 = performance.now();
      const ntcb = decoded.sections?.NTCB ?? null;
      const ncap = ntcb ? null : (decoded.sections?.NCAP ?? null);
      const meta = ntcb ?? ncap;
      await this._ensureV5ExtReady();
      if (ntcb) await this._ensureV6NtcReady();
      else if (!ncap) {
        await this._ensureLegacyCoreReady();
        if (clampedNr < 0.9999) await this._ensureDetailPackReady();
      }
      if (fmt.isASTC) await this._ensureAstcReady();
      const { device } = this;

      const slots = meta?.slots ?? resolveChannelSlots(meta?.channelMask ?? 0);
      const channelMask = slots.channelMask ?? 0;
      const auxType = meta ? (meta.auxType ?? S6K_AUX_TYPE.NONE) : S6K_AUX_TYPE.NONE;
      const hasMetallic = slots.metallicSlot >= 0;
      const hasThickness = slots.thicknessSlot >= 0;
      const hasOpacity = slots.opacitySlot >= 0;
      const hasEmissive = slots.emissiveMode !== S6K_EMISSIVE_MODE.NONE && slots.emissiveSlot >= 0;
      const hasAnisotropy = slots.anisoSlot >= 0;

      const wantHeight = Boolean(includeHeight);
      const wantThickness = Boolean(includeAux && hasThickness);
      const wantEmissive = Boolean(includeAux && hasEmissive);
      const wantAniso = Boolean(includeAux && hasAnisotropy);
      const needExtLinear = Boolean(meta && (hasMetallic || hasThickness || hasOpacity || hasAnisotropy));

      const alphaCutoff = meta?.alphaCutoff ?? 0.5;
      const alphaCoverage0 = meta?.alphaCoverage0 ?? 1.0;
      const emissiveIntensity = hasEmissive ? (meta?.emissiveIntensity ?? 1.0) : 0.0;

      const useBC = fmt.isCompressed;
      const gpuFormat = fmt.format0;
      const mipCount = generateMips ? (Math.floor(Math.log2(size)) + 1) : 1;
      const tag = label || decoded.slug || 'material';
      const texUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC
        | (useBC ? 0 : GPUTextureUsage.STORAGE_BINDING);

      const mkOut = (suffix) => {
        const tex = this._createTex({
          label: `s6k-gltf-${tag}-${suffix}`,
          size: [size, size, 1],
          mipLevelCount: mipCount,
          format: gpuFormat,
          usage: texUsage,
        }, 'materials');
        owned.push(tex);
        return tex;
      };

    const baseColorTexture = mkOut('baseColor');
    const normalTexture = mkOut('normal');
    const metallicRoughnessTexture = mkOut('orm');
    const heightTexture = wantHeight ? mkOut('height') : null;
    const thicknessTexture = wantThickness ? mkOut('thickness') : null;
    const emissiveTexture = wantEmissive ? mkOut('emissive') : null;
    const anisotropyTexture = wantAniso ? mkOut('anisotropy') : null;

    const seed = (((decoded.seed ?? 311) >>> 0) + (seedOffset >>> 0)) >>> 0;
    const useQuads = size > 1024;
    const coreW = useQuads ? 1024 : size;
    const quadCount = useQuads ? (size / coreW) : 1;
    const paceEvery = resolveTilePaceEvery(tilePaceEvery, quadCount, wait);
    const totalTiles = quadCount * quadCount;
    // M08 [m08-cutout-contract]: for tiled cutout bakes, run Pass 1 box-only 0->1 (no local Castano),
    // assemble global mip 1 across all tiles into coarse*, then run global Castano on mips 1..N!
    const tiledCutout = Boolean(useQuads && generateMips && hasOpacity && mipCount > 1);
    const localMips = tiledCutout ? 2 : (useQuads ? (generateMips ? Math.min(3, mipCount) : 1) : mipCount);
    const coarseStartMip = tiledCutout ? 1 : (useQuads && generateMips && mipCount > 2 ? 2 : -1);

    const { tex0: rawAlb, tex1: rawNrm } = this._getWorkPair(coreW, localMips);
    const auxPair = needExtLinear ? this._getAuxWorkPair(coreW, localMips) : null;
    const rawExtBox = auxPair ? auxPair.texA : null;
    const rawExtScaled = (auxPair && hasOpacity && !tiledCutout) ? auxPair.texB : null;
    const rawEmissive = wantEmissive ? this._getEmissiveWork(coreW, localMips) : null;
    const gltfWorkW = coarseStartMip >= 0 ? Math.max(coreW, size >> coarseStartMip) : coreW;
    const gltfWork = this._getGltfWorkTriple(gltfWorkW, 1);

    let coarseAlb = null;
    let coarseNrm = null;
    let coarseExtBox = null;
    let coarseExtScaled = null;
    let coarseEmissive = null;
    const coarseTmpUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
      | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
    if (coarseStartMip >= 0) {
      const cw = size >> coarseStartMip;
      const cMips = mipCount - coarseStartMip;
      const cPair = this._getCoarsePair(cw, cMips);
      coarseAlb = cPair.tex0;
      coarseNrm = cPair.tex1;
      if (needExtLinear) {
        coarseExtBox = this._createTex({ label: `s6k-gltf-cext-${cw}`, size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage: coarseTmpUsage }, 'materials-scratch');
        if (hasOpacity) {
          coarseExtScaled = this._createTex({ label: `s6k-gltf-cext-sc-${cw}`, size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage: coarseTmpUsage }, 'materials-scratch');
        }
      }
      if (wantEmissive) {
        coarseEmissive = this._createTex({ label: `s6k-gltf-cem-${cw}`, size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage: coarseTmpUsage }, 'materials-scratch');
      }
    }

    const emitGltfMip = (enc, srcAlbTex, srcNrmTex, srcExtTex, srcEmTex, srcMip, mw, dstX, dstY, dstMip) => {
      const sAlb = srcAlbTex.createView({ dimension: '2d', baseMipLevel: srcMip, mipLevelCount: 1 });
      const sNrm = srcNrmTex.createView({ dimension: '2d', baseMipLevel: srcMip, mipLevelCount: 1 });
      const sExt = srcExtTex ? srcExtTex.createView({ dimension: '2d', baseMipLevel: srcMip, mipLevelCount: 1 }) : null;
      const packSlots = meta ? slots : null;

      if (!useBC) {
        const dBase = baseColorTexture.createView({ dimension: '2d', baseMipLevel: dstMip, mipLevelCount: 1 });
        const dNrm = normalTexture.createView({ dimension: '2d', baseMipLevel: dstMip, mipLevelCount: 1 });
        const dOrm = metallicRoughnessTexture.createView({ dimension: '2d', baseMipLevel: dstMip, mipLevelCount: 1 });
        this._encodePackGltfPbr(enc, sAlb, sNrm, sExt, dBase, dNrm, dOrm, {
          dstW: mw, dstH: mw, auxType, slots: packSlots, packMode: 0, auxCh: 0, fallbackMetallic, fallbackThickness,
          normalRange: clampedNr, dstOffX: dstX, dstOffY: dstY,
        });
        if (wantHeight || wantThickness || wantAniso) {
          const allAuxPresent = Boolean(heightTexture && thicknessTexture && anisotropyTexture);
          if ((dstX === 0 && dstY === 0) || allAuxPresent) {
            const dH = heightTexture
              ? heightTexture.createView({ dimension: '2d', baseMipLevel: dstMip, mipLevelCount: 1 })
              : gltfWork.tex0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
            const dT = thicknessTexture
              ? thicknessTexture.createView({ dimension: '2d', baseMipLevel: dstMip, mipLevelCount: 1 })
              : gltfWork.tex1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
            const dA = anisotropyTexture
              ? anisotropyTexture.createView({ dimension: '2d', baseMipLevel: dstMip, mipLevelCount: 1 })
              : gltfWork.tex2.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
            this._encodePackGltfPbr(enc, sAlb, sNrm, sExt, dH, dT, dA, {
              dstW: mw, dstH: mw, auxType, slots: packSlots, packMode: 1, auxCh: 0, fallbackMetallic, fallbackThickness,
              dstOffX: dstX, dstOffY: dstY,
            });
          } else {
            const dH = gltfWork.tex0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
            const dT = gltfWork.tex1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
            const dA = gltfWork.tex2.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
            this._encodePackGltfPbr(enc, sAlb, sNrm, sExt, dH, dT, dA, {
              dstW: mw, dstH: mw, auxType, slots: packSlots, packMode: 1, auxCh: 0, fallbackMetallic, fallbackThickness,
            });
            if (heightTexture) {
              enc.copyTextureToTexture({ texture: gltfWork.tex0, mipLevel: 0 }, { texture: heightTexture, mipLevel: dstMip, origin: [dstX, dstY, 0] }, [mw, mw, 1]);
            }
            if (thicknessTexture) {
              enc.copyTextureToTexture({ texture: gltfWork.tex1, mipLevel: 0 }, { texture: thicknessTexture, mipLevel: dstMip, origin: [dstX, dstY, 0] }, [mw, mw, 1]);
            }
            if (anisotropyTexture) {
              enc.copyTextureToTexture({ texture: gltfWork.tex2, mipLevel: 0 }, { texture: anisotropyTexture, mipLevel: dstMip, origin: [dstX, dstY, 0] }, [mw, mw, 1]);
            }
          }
        }
        if (emissiveTexture && srcEmTex) {
          enc.copyTextureToTexture(
            { texture: srcEmTex, mipLevel: srcMip, origin: [0, 0, 0] },
            { texture: emissiveTexture, mipLevel: dstMip, origin: [dstX, dstY, 0] },
            [mw, mw, 1],
          );
        }
        return;
      }

      // BC7 mode: pack mip into gltfWork (mw x mw sub-rect at 0,0), then hardware BC7-encode into target textures!
      const g0 = gltfWork.tex0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const g1 = gltfWork.tex1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const g2 = gltfWork.tex2.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });

      // Pass A: baseColor (g0, with cutout opacity in .a) + normal (g1) + ORM (g2)
      this._encodePackGltfPbr(enc, sAlb, sNrm, sExt, g0, g1, g2, {
        dstW: mw, dstH: mw, auxType, slots: packSlots, packMode: 0, auxCh: 0, fallbackMetallic, fallbackThickness,
        normalRange: clampedNr,
      });
      // Encode baseColor (Mode 6, Adaptive Mode 5 alpha when cutout, or opt-in bc7ColorAlpha!) + normal (Normal-weighted Mode 4+5+6) in ONE dispatch!
      this._encodeBcnUpload(enc, g0, g1, baseColorTexture, normalTexture, {
        srcW: mw, dstX, dstY, dstLayer0: 0, dstLayer1: 0, dstMip,
        bc5Normals: false, enableMode5: true, uniformWeights: false, tex0Mode5Alpha: hasOpacity, tex0ColorAlpha: Boolean(bc7ColorAlpha && !hasOpacity), normalWeighted: true,
      });

      // Encode ORM (uniformWeights + Mode 5/6) — pair with Emissive (Mode 6 perceptual) in ONE dispatch when emissive is active!
      if (emissiveTexture && srcEmTex) {
        const sEm = srcEmTex.createView({ dimension: '2d', baseMipLevel: srcMip, mipLevelCount: 1 });
        this._encodeBcnUpload(enc, sEm, g2, emissiveTexture, metallicRoughnessTexture, {
          srcW: mw, dstX, dstY, dstLayer0: 0, dstLayer1: 0, dstMip,
          bc5Normals: false, enableMode5: true, uniformWeights: true,
        });
      } else {
        this._encodeBcnUpload(enc, null, g2, null, metallicRoughnessTexture, {
          srcW: mw, dstX, dstY, dstLayer0: null, dstLayer1: 0, dstMip,
          bc5Normals: false, enableMode5: true, uniformWeights: true,
        });
      }

      // Pass B: optional Height (g0) + Thickness (g1) + Anisotropy (g2, w/ per-block half-angle sign alignment!)
      if (wantHeight || wantThickness || wantAniso) {
        this._encodePackGltfPbr(enc, sAlb, sNrm, sExt, g0, g1, g2, {
          dstW: mw, dstH: mw, auxType, slots: packSlots, packMode: 1, auxCh: 0, fallbackMetallic, fallbackThickness,
        });
        if (wantHeight && !wantThickness && wantAniso) {
          // Pair height (Tex0) + anisotropy (Tex1 w/ FLAG_ANISO_SIGN_ALIGN) in ONE single BC7 dispatch!
          this._encodeBcnUpload(enc, g0, g2, heightTexture, anisotropyTexture, {
            srcW: mw, dstX, dstY, dstLayer0: 0, dstLayer1: 0, dstMip,
            bc5Normals: false, enableMode5: true, uniformWeights: true, anisoSignAlign: true,
          });
        } else {
          if (wantHeight || wantThickness) {
            this._encodeBcnUpload(enc, wantHeight ? g0 : null, wantThickness ? g1 : null, heightTexture, thicknessTexture, {
              srcW: mw, dstX, dstY,
              dstLayer0: wantHeight ? 0 : null,
              dstLayer1: wantThickness ? 0 : null,
              dstMip, bc5Normals: false, enableMode5: false, uniformWeights: true,
            });
          }
          if (wantAniso) {
            this._encodeBcnUpload(enc, null, g2, null, anisotropyTexture, {
              srcW: mw, dstX, dstY, dstLayer0: null, dstLayer1: 0, dstMip,
              bc5Normals: false, enableMode5: true, uniformWeights: true, anisoSignAlign: true,
            });
          }
        }
      }
    };

    let ntcRes = null;
    let legacyRescaleTmp = null;
    let submitted = false;
    try {
      this._activeStage = 'gltf:prepare';
      this._beginURingBatch(wait);
      let weightsBuf = null;
      let stateGlobal = null;
      let legacyState = null;

      if (ntcb) {
        ntcRes = this._prepareNtcResources(decoded, { cacheGrid: cacheNtcGrid });
      } else if (ncap) {
        weightsBuf = this._ensureNcaWeights(ncap.gpuWeightsF32.byteLength);
        device.queue.writeBuffer(weightsBuf, 0, ncap.gpuWeightsF32);
        stateGlobal = this._runNcaGlobalPyramid(ncap, weightsBuf, Math.min(size, 1024), seed);
      } else {
        const { pData, ultraS1Flags, ultraOt3Flag } = this._uploadPreset(decoded);
        const dtcwtJ = Math.max(0, Math.min(3, Math.round(pData[W.DTCWT_J])));
        const halo = useQuads ? HALO_PX : 0;
        const tileW = coreW + 2 * halo;
        const fineSchedule = buildFineCascadeSchedule(pData);
        const pool = this._getPool(tileW, dtcwtJ);
        const pre = this._runGlobalPrepasses(pData, pool, { size, seedOffset, ultraS1Flags });
        legacyState = { pData, ultraS1Flags, ultraOt3Flag, halo, tileW, fineSchedule, pool, pre };
        if (clampedNr < 0.9999) {
          legacyRescaleTmp = this._createTex({ label: 's6k-gltf-nr-tmp', size: [coreW, coreW, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: coarseTmpUsage }, 'materials-scratch');
        }
      }

      if (hasOpacity) {
        const encClr = device.createCommandEncoder();
        encClr.clearBuffer(this._alphaHistBuf, 0, ALPHA_HIST_BYTES);
        device.queue.submit([encClr.finish()]);
        submitted = true;
      }

      const wv0 = rawAlb.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const wv1 = rawNrm.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const wvExt = rawExtBox ? rawExtBox.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) : null;
      const wvEm = rawEmissive ? rawEmissive.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) : null;

      let tileIdx = 0;
      for (let qy = 0; qy < quadCount; qy++) {
        for (let qx = 0; qx < quadCount; qx++) {
          this._activeStage = `gltf:tile(${qx},${qy}/${quadCount}x${quadCount})`;
          const enc = device.createCommandEncoder();
          if (ntcb) {
            const { stateTex, srcOffX, srcOffY } = this._encodeNtcTileState(enc, decoded, ntcRes, {
              size, outW: coreW, orgX: qx * coreW, orgY: qy * coreW, useQuads, seed, detailSeed, detailStrength, maxResidual,
              pbr2texOnly: !needExtLinear && !wantEmissive,
            });
            this._encodeNcaPack(enc, NTC_PACK_META, this._ntcPbrBuf, stateTex, wv0, wv1, {
              outW: coreW, srcOffX, srcOffY, dstOffX: 0, dstOffY: 0, normalRange: clampedNr,
            });
            if (needExtLinear || wantEmissive) {
              this._encodeNcaPackExt(enc, NTC_PACK_META, this._ntcPbrBuf, stateTex, wvExt, wvEm, {
                outW: coreW, writeExt: needExtLinear, writeEmissive: wantEmissive,
                srcOffX, srcOffY, dstOffX: 0, dstOffY: 0,
              });
            }
          } else if (ncap) {
            if (!useQuads) {
              this._encodeNcaPack(enc, ncap, weightsBuf, stateGlobal, wv0, wv1, { outW: coreW, normalRange: clampedNr });
              if (needExtLinear || wantEmissive) {
                this._encodeNcaPackExt(enc, ncap, weightsBuf, stateGlobal, wvExt, wvEm, {
                  outW: coreW, writeExt: needExtLinear, writeEmissive: wantEmissive,
                });
              }
            } else {
              this._encodeNcaHighResTile(enc, ncap, weightsBuf, stateGlobal, wv0, wv1, {
                size, coreW, outW: coreW, apron: 0, qx, qy, dstOrgX: 0, dstOrgY: 0, seed,
                normalRange: clampedNr,
                onTileState: (needExtLinear || wantEmissive)
                  ? (st, sox, soy, ow) => this._encodeNcaPackExt(enc, ncap, weightsBuf, st, wvExt, wvEm, {
                    outW: ow, writeExt: needExtLinear, writeEmissive: wantEmissive,
                    srcOffX: sox, srcOffY: soy, dstOffX: 0, dstOffY: 0,
                  })
                  : null,
              });
            }
          } else {
            const { pData, ultraS1Flags, ultraOt3Flag, halo, tileW, fineSchedule, pool, pre } = legacyState;
            this._encodeTileStages(enc, pData, pool, pre, fineSchedule, wv0, wv1, {
              size, tileW, outW: coreW, srcStart: halo,
              originX: qx * coreW - halo, originY: qy * coreW - halo,
              dstOrgX: 0, dstOrgY: 0,
              seedOffset, unbounded: 0, ultraS1Flags, ultraOt3Flag,
            });
            if (legacyRescaleTmp) {
              enc.copyTextureToTexture({ texture: rawNrm, mipLevel: 0, origin: [0, 0, 0] }, { texture: legacyRescaleTmp, mipLevel: 0, origin: [0, 0, 0] }, [coreW, coreW, 1]);
              this._encodeRescaleNormalRange(enc, legacyRescaleTmp, rawNrm, coreW, clampedNr);
            }
          }

          // Accumulate exact global mip-0 cutout coverage C_0 before downsampling mips >= 1!
          if (hasOpacity && rawExtBox) {
            this._encodeAlphaRefMip0(enc, rawExtBox, coreW, coreW, slots.opacitySlot, alphaCutoff);
          }

          if (localMips > 1) {
            if (rawExtBox) {
              this._encodeMipChainRGBA8Ext(enc, rawAlb, rawNrm, rawExtBox, rawExtScaled, coreW, 0, localMips - 1, {
                alphaSlot: slots.opacitySlot, alphaCutoff, fallbackC0: alphaCoverage0,
                normalRange: clampedNr, linearAlbedoMips: linAlbMips,
              });
            } else {
              const passM = enc.beginComputePass();
              this._encodeMipChainRGBA8(passM, rawAlb, rawNrm, 0, 0, coreW, 0, localMips - 1, mipOpts);
              passM.end();
            }
            if (rawEmissive) this._encodePtMipChain(enc, rawEmissive, coreW, localMips, { isSrgb: true });
          }

          const encodeLocalCount = coarseStartMip >= 0 ? coarseStartMip : localMips;
          for (let m = 0; m < encodeLocalCount; m++) {
            const mw = Math.max(1, coreW >> m);
            const extSrcForMip = (hasOpacity && m > 0 && rawExtScaled) ? rawExtScaled : rawExtBox;
            emitGltfMip(enc, rawAlb, rawNrm, extSrcForMip, rawEmissive, m, mw, qx * mw, qy * mw, m);
          }

          if (coarseStartMip >= 0) {
            const subW = coreW >> coarseStartMip;
            enc.copyTextureToTexture({ texture: rawAlb, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseAlb, mipLevel: 0, origin: [qx * subW, qy * subW, 0] }, [subW, subW, 1]);
            enc.copyTextureToTexture({ texture: rawNrm, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseNrm, mipLevel: 0, origin: [qx * subW, qy * subW, 0] }, [subW, subW, 1]);
            if (coarseExtBox && rawExtBox) {
              // Copy UNSCALED linear box-filtered coarseStartMip so global Castaño solver has exact distribution across all quadrants!
              enc.copyTextureToTexture({ texture: rawExtBox, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseExtBox, mipLevel: 0, origin: [qx * subW, qy * subW, 0] }, [subW, subW, 1]);
            }
            if (coarseEmissive && rawEmissive) {
              enc.copyTextureToTexture({ texture: rawEmissive, mipLevel: coarseStartMip, origin: [0, 0, 0] }, { texture: coarseEmissive, mipLevel: 0, origin: [qx * subW, qy * subW, 0] }, [subW, subW, 1]);
            }
          }
          this._flushURing();
          device.queue.submit([enc.finish()]);
          submitted = true;
          tileIdx++;
          if (paceEvery > 0 && (tileIdx % paceEvery === 0) && (tileIdx < totalTiles || coarseStartMip >= 0)) {
            this._activeStage = `gltf:pace(${tileIdx}/${totalTiles})`;
            await this._raceLost(device.queue.onSubmittedWorkDone());
          }
        }
      }

      if (coarseStartMip >= 0) {
        this._activeStage = 'gltf:coarse-tail';
        const cw = size >> coarseStartMip;
        const cMips = mipCount - coarseStartMip;
        const encC = device.createCommandEncoder();
        if (hasOpacity && coarseExtBox && coarseExtScaled) {
          this._encodeAlphaCastanoMip(encC, coarseExtBox, coarseExtScaled, 0, cw, cw, slots.opacitySlot, alphaCutoff, alphaCoverage0);
        }
        if (cMips > 1) {
          if (coarseExtBox) {
            this._encodeMipChainRGBA8Ext(encC, coarseAlb, coarseNrm, coarseExtBox, coarseExtScaled, cw, 0, cMips - 1, {
              alphaSlot: slots.opacitySlot, alphaCutoff, fallbackC0: alphaCoverage0,
              normalRange: clampedNr, linearAlbedoMips: linAlbMips,
            });
          } else {
            const passC = encC.beginComputePass();
            this._encodeMipChainRGBA8(passC, coarseAlb, coarseNrm, 0, 0, cw, 0, cMips - 1, mipOpts);
            passC.end();
          }
          if (coarseEmissive) this._encodePtMipChain(encC, coarseEmissive, cw, cMips, { isSrgb: true });
        }
        for (let cm = 0; cm < cMips; cm++) {
          const mw = Math.max(1, cw >> cm);
          const extSrcForMip = (hasOpacity && coarseExtScaled) ? coarseExtScaled : coarseExtBox;
          emitGltfMip(encC, coarseAlb, coarseNrm, extSrcForMip, coarseEmissive, cm, mw, 0, 0, coarseStartMip + cm);
        }
        this._flushURing();
        device.queue.submit([encC.finish()]);
        submitted = true;
      }

      if (wait) {
        this._activeStage = 'gltf:queue-wait';
        await this._raceLost(device.queue.onSubmittedWorkDone());
        this._flushDeferredDestroy();
      }
    } finally {
      const transients = [];
      if (ntcRes && !ntcRes.cached) transients.push(ntcRes.texG0, ntcRes.texG1);
      if (coarseExtBox) transients.push(coarseExtBox);
      if (coarseExtScaled) transients.push(coarseExtScaled);
      if (coarseEmissive) transients.push(coarseEmissive);
      if (legacyRescaleTmp) transients.push(legacyRescaleTmp);
      this._retireTransientsAfterSubmit(transients, wait, submitted);
    }

    const mesoInfo = this._uploadMesoTexture(decoded, owned);
    const texCount = 3
      + (heightTexture ? 1 : 0)
      + (thicknessTexture ? 1 : 0)
      + (emissiveTexture ? 1 : 0)
      + (anisotropyTexture ? 1 : 0);
    const residentBytes = textureMipChainBytes(size, mipCount, gpuFormat) * texCount + (mesoInfo ? mesoInfo.mesoBytes : 0);

    const materialProps = {
      color: [1, 1, 1],
      roughness: 1.0,
      metallic: (hasMetallic || fallbackMetallic > 0) ? 1.0 : 0.0,
      normalStrength: 1.0,
      aoStrength: 1.0,
      baseColorTexture,
      normalTexture,
      metallicRoughnessTexture,
      occlusionTexture: metallicRoughnessTexture,
      ...(hasOpacity ? {
        alphaMode: 'MASK',
        alphaCutoff,
        doubleSided: true,
      } : null),
      ...(emissiveTexture ? {
        emissiveTexture,
        emissive: [1, 1, 1],
        emissiveIntensity,
      } : null),
      ...(anisotropyTexture ? {
        anisotropyTexture,
        anisotropy: 1.0,
        anisoAngle: 0.0,
      } : null),
      ...(thicknessTexture ? {
        thicknessTexture,
        thickness: 1.0,
      } : null),
    };

    this._recordTexConventions(baseColorTexture, 0, { linearAlbedoMips: linAlbMips, normalRange: clampedNr });
    this._recordTexConventions(normalTexture, 0, { linearAlbedoMips: linAlbMips, normalRange: clampedNr });

    const dispose = () => {
      baseColorTexture.destroy();
      normalTexture.destroy();
      metallicRoughnessTexture.destroy();
      heightTexture?.destroy();
      thicknessTexture?.destroy();
      emissiveTexture?.destroy();
      anisotropyTexture?.destroy();
      mesoInfo?.mesoTex?.destroy();
    };

    return {
      slug: decoded.slug,
      baseColorTexture,
      normalTexture,
      metallicRoughnessTexture,
      occlusionTexture: metallicRoughnessTexture,
      heightTexture,
      thicknessTexture,
      emissiveTexture,
      anisotropyTexture,
      mesoTex: mesoInfo?.mesoTex ?? null,
      ...(mesoInfo ? {
        mesoTileMm: mesoInfo.mesoTileMm,
        mesoNormalRange: mesoInfo.mesoNormalRange,
      } : null),
      materialProps,
      channelMask,
      slots,
      auxType,
      hasMetallic,
      hasThickness,
      hasTranslucency: hasThickness,
      hasOpacity,
      hasEmissive,
      hasAnisotropy,
      isNtc: Boolean(ntcb),
      isBlueprint: decoded.profile === S6K_PROFILE.BLUEPRINT_160K,
      hasFineNca: Boolean(ntcb?.hasFineNca),
      borderClamp: Boolean(ntcb?.borderClamp),
      alphaCutoff: hasOpacity ? alphaCutoff : null,
      emissiveIntensity: hasEmissive ? emissiveIntensity : 0.0,
      format: gpuFormat,
      isBC: fmt.isBC,
      isASTC: fmt.isASTC,
      isCompressed: fmt.isCompressed,
      size,
      mipCount,
      bakeMs: +(performance.now() - t0).toFixed(2),
      residentBytes,
      residentMiB: +(residentBytes / 1048576).toFixed(3),
      dispose,
      destroy: dispose,
    };
    }, { wait });
  }

  _extractPresetMeans(decoded) {
    const meta = decoded.sections?.NTCB ?? decoded.sections?.NCAP ?? null;
    if (meta?.outMean && meta.outMean.length >= 4) {
      const Y = meta.outMean[0];
      const Co = meta.outMean[1];
      const Cg = meta.outMean[2];
      const t = Y - 0.5 * Cg;
      const g = Math.max(0, Math.min(1, t + Cg));
      const b = Math.max(0, Math.min(1, t - 0.5 * Co));
      const r = Math.max(0, Math.min(1, b + Co));
      const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
      return {
        meanAlbLin: [s2l(r), s2l(g), s2l(b)],
        meanAlbEnc: [r, g, b],
        meanRough: Math.max(0.045, Math.min(0.98, meta.outMean[3])),
      };
    }
    const core = decoded.coreF32;
    if (core && core.length >= W.MEAN_RGH + 1 && core[W.MEAN_RGH] > 0) {
      const l2s = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055);
      const ml = [core[W.MEAN_ALB], core[W.MEAN_ALB + 1], core[W.MEAN_ALB + 2]];
      return {
        meanAlbLin: ml,
        meanAlbEnc: [l2s(ml[0]), l2s(ml[1]), l2s(ml[2])],
        meanRough: Math.max(0.045, Math.min(0.98, core[W.MEAN_RGH])),
      };
    }
    return { meanAlbLin: [0.25, 0.25, 0.25], meanAlbEnc: [0.5, 0.5, 0.5], meanRough: 0.65 };
  }

  // ---------------------------------------------------------------------------
  // Public API: Bake Complete Material (auto [BC7 -> ASTC 4x4 -> RGBA8], BC7, BC7+BC5, ASTC, or RGBA8)
  // Channel transfer functions (`pbr-2tex`):
  //   - `tex0`: sRGB Albedo (RGB) + linear Roughness (A) in UNORM GPU format (decode `srgb_to_linear(tex0.rgb)` in shader; keep `tex0.a` linear)
  //   - `tex1`: linear Normal XY (RG) + linear AO (B) + linear Height (A)
  //   - `linearAlbedoMips`: `false` (default) = sRGB-linearized box mip averaging; `true` = direct linear UNORM averaging
  //   - `bc7ColorAlpha`: `false` (default) = BC7 Mode 6 on `tex0`; `true` = opt-in BC7 Mode 5+4 (`rot=0`, `bit12`) via `cs_encode_bcn_ext`
  // Validated via shared validateBakeSize(), wrapped in validation + OOM error scopes & device.lost guards,
  // with optional B5 stochastic hexagonal anti-repetition (`antiRepeat: true | { seed, scale, tileOffset, ... }`)!
  // ---------------------------------------------------------------------------
  async bakeMaterial(presetInput, opts = {}) {
    this._assertNotLost();
    const isReusableDecoded = opts._cacheNtcGrid !== undefined
      ? Boolean(opts._cacheNtcGrid)
      : Boolean(presetInput && typeof presetInput === 'object' && presetInput.sections?.NTCB);
    const decoded = this._resolvePreset(presetInput);
    const hasNtcb = Boolean(decoded.sections?.NTCB);
    const hasNcap = Boolean(decoded.sections?.NCAP);
    const defaultSize = (hasNtcb || hasNcap) ? 1024 : 4096;
    const reqSize = opts.size ?? defaultSize;
    validateBakeSize(this.device, reqSize, { min: 64, max: 4096, label: 'size' });

    const {
      antiRepeat = null,
      _reentrant = false,
      wait = true,
    } = opts;

    // B5: Optional height-modulated variance-preserving stochastic hexagonal anti-repetition
    if (isAntiRepeatEnabled(antiRepeat) && !opts.auxPack) {
      return this._bakeWithAntiRepeat(decoded, { ...opts, size: reqSize, antiRepeat, wait, _reentrant, _cacheNtcGrid: isReusableDecoded });
    }

    return this._runGuarded(async (owned) => {
      if (hasNtcb) {
        return this._bakeNtcbMaterial(decoded, { ...opts, size: reqSize, _owned: owned, _cacheNtcGrid: isReusableDecoded });
      }
      if (hasNcap) {
        return this._bakeNcaMaterial(decoded, { ...opts, size: reqSize, _owned: owned });
      }
      return this._bakeLegacyCoreMaterial(decoded, { ...opts, size: reqSize, _owned: owned });
    }, { reentrant: Boolean(_reentrant), wait });
  }

  async _bakeWithAntiRepeat(decoded, opts) {
    const {
      size = 1024,
      format = 'auto',
      generateMips = true,
      mipCount: reqMipCount = null,
      seedOffset = 0,
      targetTex0 = null,
      targetTex1 = null,
      targetLayer = 0,
      targetLayer0 = targetLayer,
      targetLayer1 = targetLayer,
      bc7ColorAlpha = false,
      wait = true,
      antiRepeat = true,
      _reentrant = false,
      _skipMeso = false,
    } = opts;
    const ar = typeof antiRepeat === 'object' ? antiRepeat : {};
    const detailOpts = normalizeDetailOptions(opts);
    const isDetailProfile = detailOpts.outputProfile !== 'pbr-2tex';
    const isHybrid = detailOpts.outputProfile === 'detail-hybrid';
    const isCompact = detailOpts.outputProfile === 'detail-compact-1tex';
    const arParams = resolveAntiRepeatParams(ar);
    const { rot, scale, uvRepeat, wrapPeriod, useFlowKernel } = arParams;
    const fmt = this._resolveProfileFormats(detailOpts, format);
    const means = this._extractPresetMeans(decoded);

    return this._runGuarded(async (owned) => {
      const t0 = performance.now();
      const base = await this.bakeMaterial(decoded, {
        ...opts,
        size,
        outputProfile: 'pbr-2tex',
        compression: 'uncompressed',
        format: 'rgba8',
        normalRange: detailOpts.normalRange,
        linearAlbedoMips: detailOpts.linearAlbedoMips,
        generateMips: false,
        mipCount: 1,
        targetTex0: null,
        targetTex1: null,
        targetLayer: 0,
        targetLayer0: 0,
        targetLayer1: 0,
        antiRepeat: null,
        wait: false,
        _reentrant: true,
        _skipMeso: true,
      });

      const writeTex0 = targetLayer0 !== null && targetLayer0 !== undefined;
      const writeTex1 = isCompact ? false : (targetLayer1 !== null && targetLayer1 !== undefined);
      const mipCountNormal = resolveTargetMipCount(size, generateMips, reqMipCount, writeTex0 ? targetTex0 : null, writeTex1 ? targetTex1 : null, { isHybrid, isNormal: true });
      const scalarSize = (isHybrid && detailOpts.scalarScale === 0.5) ? Math.max(4, size >> 1) : size;
      const scalarReqMips = (reqMipCount !== null && reqMipCount !== undefined && detailOpts.scalarScale === 0.5)
        ? Math.max(1, reqMipCount - 1)
        : reqMipCount;
      const mipCountScalar = isHybrid
        ? resolveTargetMipCount(scalarSize, generateMips, scalarReqMips, null, writeTex1 ? targetTex1 : null, { isHybrid: true, isNormal: false })
        : 0;
      const workMipsNeeded = isHybrid && detailOpts.scalarScale === 0.5
        ? Math.max(mipCountNormal, mipCountScalar + 1)
        : mipCountNormal;
      const mipOpts = { normalRange: detailOpts.normalRange, linearAlbedoMips: detailOpts.linearAlbedoMips };
      const useComp = fmt.isCompressed;
      let tex0 = targetTex0;
      let tex1 = isCompact ? null : targetTex1;
      let flowRes = null;
      let submitted = false;

      try {
        const wantColorAlpha = Boolean(bc7ColorAlpha && !isDetailProfile && useComp);
        if (useFlowKernel) await this._ensureLivingFlowReady();
        else await this._ensureLivingReady();
        if (fmt.isASTC) await this._ensureAstcReady();
        if (wantColorAlpha && fmt.isBC) await this._ensureV5ExtReady();
        if (isDetailProfile && !useComp) await this._ensureDetailPackReady();
        const { device } = this;

        if (!writeTex0 && !writeTex1) {
          throw new S6kBakeError('bakeMaterial requires at least one of targetLayer0 or targetLayer1 to be non-null');
        }

        const needsWork = isDetailProfile || useComp || !writeTex0 || !writeTex1
          || (targetTex0 && targetTex0.usage !== undefined && (targetTex0.usage & GPUTextureUsage.STORAGE_BINDING) === 0)
          || (targetTex1 && targetTex1.usage !== undefined && (targetTex1.usage & GPUTextureUsage.STORAGE_BINDING) === 0);
        const workPair = needsWork ? this._getWorkPair(size, workMipsNeeded) : null;

        const texUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC
          | ((!isDetailProfile && !useComp) ? GPUTextureUsage.STORAGE_BINDING : 0);
        if (writeTex0 && !tex0) {
          tex0 = this._createTex({ label: `s6k-ar0-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: fmt.format0, usage: texUsage }, 'materials');
          owned.push(tex0);
        }
        if (writeTex1 && !tex1) {
          tex1 = this._createTex({
            label: `s6k-ar1-${decoded.slug}`,
            size: [isHybrid ? scalarSize : size, isHybrid ? scalarSize : size, 1],
            mipLevelCount: isHybrid ? mipCountScalar : mipCountNormal,
            format: fmt.format1,
            usage: texUsage,
          }, 'materials');
          owned.push(tex1);
        }

        const dst0 = needsWork ? workPair.tex0 : tex0;
        const dst1 = needsWork ? workPair.tex1 : tex1;
        const dstL0 = needsWork ? 0 : targetLayer0;
        const dstL1 = needsWork ? 0 : targetLayer1;

        const seed = ((ar.seed ?? ((decoded.seed ?? 311) + seedOffset)) >>> 0);
        const tileOff = arParams.tileOffset;
        const contrastPreserve = ar.contrastPreserve ?? 0.85;
        const heightSharpen = ar.heightSharpen ?? 0.85;
        const flowStrength = ar.flowStrength ?? 1.0;
        const useLinearAlb = Boolean(ar.linearAlbedo ?? detailOpts.linearAlbedoMips);
        const mAlb = useLinearAlb
          ? (ar.meanAlb ?? means.meanAlbEnc)
          : (ar.meanAlbLin ?? means.meanAlbLin);
        const mRgh = ar.meanRough ?? means.meanRough;
        const nrParam = detailOpts.normalRange < 0.9999 ? detailOpts.normalRange : 0.0;

        const flowMaxTurnOverride = validateFlowMaxTurn(ar.flowMaxTurn);
        if (useFlowKernel) {
          flowRes = this._uploadFlowTexture(ar.flowTex ?? null);
        }

        const uAb = new ArrayBuffer(128);
        const u = new Float32Array(uAb);
        const u32 = new Uint32Array(uAb);
        u.set([size, size, size, size], 0);
        u.set([scale, 0, tileOff[0] || 0, tileOff[1] || 0], 4);
        u32[5] = seed >>> 0;
        u.set([mAlb[0], mAlb[1], mAlb[2], contrastPreserve], 8);
        u.set([mRgh, rot.code, wrapPeriod, heightSharpen], 12);
        u.set([uvRepeat, nrParam, flowStrength, useLinearAlb ? 1.0 : 0.0], 16);
        if (flowRes) {
          const mtU = flowMaxTurnOverride !== null ? Math.max(FLOW_FLAT_TURN_SENTINEL, flowMaxTurnOverride[0]) : (flowRes.maxTurnU ?? 0);
          const mtV = flowMaxTurnOverride !== null ? Math.max(FLOW_FLAT_TURN_SENTINEL, flowMaxTurnOverride[1]) : (flowRes.maxTurnV ?? 0);
          u.set([flowRes.width, flowRes.height, mtU, mtV], 20);
        }

        this._beginURingBatch(wait);
        const enc = device.createCommandEncoder();
        const pass = enc.beginComputePass();
        if (useFlowKernel) {
          pass.setPipeline(this._pAntiRepeatFlow);
          pass.setBindGroup(0, this._bgEntries(this._liveFlowBgl, [
            [0, this._uRingBuf],
            [1, base.tex0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [2, base.tex1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [3, dst0.createView({ dimension: '2d', baseArrayLayer: dstL0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 })],
            [4, dst1.createView({ dimension: '2d', baseArrayLayer: dstL1, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 })],
            [5, flowRes.tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [6, this._wrapSampler],
          ]), [this._pushUniform(uAb)]);
        } else {
          pass.setPipeline(this._pAntiRepeat);
          pass.setBindGroup(0, this._bgEntries(this._arBlendBgl, [
            [0, this._uRingBuf],
            [1, base.tex0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [2, base.tex1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [3, dst0.createView({ dimension: '2d', baseArrayLayer: dstL0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 })],
            [4, dst1.createView({ dimension: '2d', baseArrayLayer: dstL1, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 })],
            [6, this._wrapSampler],
          ]), [this._pushUniform(uAb)]);
        }
        pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8), 1);
        pass.end();

        if (workMipsNeeded > 1) {
          const passM = enc.beginComputePass();
          this._encodeMipChainRGBA8(passM, dst0, dst1, dstL0, dstL1, size, 0, workMipsNeeded - 1, mipOpts);
          passM.end();
        }
        if (isDetailProfile) {
          this._emitDetailWorkMips(enc, dst0, dst1, {
            startMip: 0, count: workMipsNeeded, baseW: size, globalMipOffset: 0, qx: 0, qy: 0,
            dstTex0: writeTex0 ? tex0 : null, dstTex1: writeTex1 ? tex1 : null,
            dstLayer0: targetLayer0, dstLayer1: targetLayer1,
            mipCountNormal, mipCountScalar, detailOpts, fmt,
          });
        } else if (useComp) {
          for (let m = 0; m < mipCountNormal; m++) {
            const mw = Math.max(1, size >> m);
            const sv0 = writeTex0 ? dst0.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }) : null;
            const sv1 = writeTex1 ? dst1.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }) : null;
            this._encodeBcnUpload(enc, sv0, sv1, writeTex0 ? tex0 : null, writeTex1 ? tex1 : null, {
              srcW: mw, dstX: 0, dstY: 0, dstLayer0: targetLayer0, dstLayer1: targetLayer1, dstMip: m, bc5Normals: fmt.bc5Normals, normalWeighted: !fmt.bc5Normals, tex0ColorAlpha: wantColorAlpha,
            });
          }
        } else if (needsWork) {
          for (let m = 0; m < mipCountNormal; m++) {
            const mw = Math.max(1, size >> m);
            if (writeTex0 && tex0) {
              enc.copyTextureToTexture({ texture: dst0, mipLevel: m, origin: [0, 0, 0] }, { texture: tex0, mipLevel: m, origin: [0, 0, targetLayer0] }, [mw, mw, 1]);
            }
            if (writeTex1 && tex1) {
              enc.copyTextureToTexture({ texture: dst1, mipLevel: m, origin: [0, 0, 0] }, { texture: tex1, mipLevel: m, origin: [0, 0, targetLayer1] }, [mw, mw, 1]);
            }
          }
        }
        this._flushURing();
        device.queue.submit([enc.finish()]);
        submitted = true;
        if (wait) {
          await this._raceLost(device.queue.onSubmittedWorkDone());
          this._flushDeferredDestroy();
        }
      } finally {
        const transients = [base.tex0, base.tex1];
        if (flowRes?.transient) transients.push(flowRes.transient);
        this._retireTransientsAfterSubmit(transients, wait, submitted);
      }

      const mesoInfo = (!_skipMeso && !targetTex0 && !targetTex1) ? this._uploadMesoTexture(decoded, owned) : null;
      const detailMeta = this._buildDetailResultMeta({
        detailOpts, fmt, size, mipCountNormal, mipCountScalar, scalarSize,
        tex0, tex1, targetTex0, targetTex1, targetLayer0, targetLayer1, writeTex0, writeTex1, mesoInfo,
      });

      return {
        ...base,
        ...detailMeta,
        antiRepeat: true,
        rotateMode: rot.mode,
        bakeMs: +(performance.now() - t0).toFixed(2),
        ledgerSnapshot: this.ledger ? this.ledger.snapshot() : null,
      };
    }, { reentrant: Boolean(_reentrant), wait });
  }

  async _bakeLegacyCoreMaterial(decoded, opts = {}) {
    if (opts.auxPack) {
      throw new S6kBakeError(
        `Aux channel packing requires an NCAP or NTCB preset (${decoded.slug || 'legacy-core'} is a legacy CORE preset)`,
        { code: 'UNSUPPORTED_AUX_CHANNEL' },
      );
    }
    const {
      size = 4096,
      mode = 'auto',        // 'auto' | 'tiled' | 'monolithic'
      format = 'auto',      // 'auto' | 'bc7' | 'bc7+bc5' | 'astc' | 'rgba8'
      generateMips = true,
      mipCount: reqMipCount = null,
      seedOffset = 0,
      unbounded = false,
      overrideOtEnabled = null,
      overrideDtcwtJ = null,
      captureDiagnostics = false,
      targetTex0 = null,
      targetTex1 = null,
      targetLayer = 0,
      targetLayer0 = targetLayer,
      targetLayer1 = targetLayer,
      tilePaceEvery = null,
      bc7ColorAlpha = false,
      wait = true,
      _owned = null,
      _skipMeso = false,
    } = opts;
    const t0 = performance.now();
    const detailOpts = normalizeDetailOptions(opts);
    const isDetailProfile = detailOpts.outputProfile !== 'pbr-2tex';
    const isHybrid = detailOpts.outputProfile === 'detail-hybrid';
    const isCompact = detailOpts.outputProfile === 'detail-compact-1tex';
    const fmt = this._resolveProfileFormats(detailOpts, format);
    const wantColorAlpha = Boolean(bc7ColorAlpha && !isDetailProfile && fmt.isCompressed);
    await this._ensureLegacyCoreReady();
    if (fmt.isASTC) await this._ensureAstcReady();
    if (wantColorAlpha && fmt.isBC) await this._ensureV5ExtReady();
    if ((isDetailProfile && !fmt.isCompressed) || detailOpts.normalRange < 0.9999) {
      await this._ensureDetailPackReady();
    }
    const { device } = this;

    const writeTex0 = targetLayer0 !== null && targetLayer0 !== undefined;
    const writeTex1 = isCompact ? false : (targetLayer1 !== null && targetLayer1 !== undefined);
    if (!writeTex0 && !writeTex1) {
      throw new S6kBakeError('bakeMaterial requires at least one of targetLayer0 or targetLayer1 to be non-null');
    }
    if (writeTex0 && writeTex1 && targetTex0 && targetTex1 && targetTex0 === targetTex1 && targetLayer0 === targetLayer1) {
      throw new S6kBakeError(`bakeMaterial cannot write both tex0 and tex1 to the same array layer (${targetLayer0}) of the same GPUTexture`);
    }

    const { pData, ultraS1Flags, ultraOt3Flag } = this._uploadPreset(decoded, {
      overrideOtEnabled,
      overrideDtcwtJ,
      overrideUnbounded: unbounded ? true : null,
    });
    this._beginURingBatch(wait);

    const useBC = fmt.isCompressed;
    const bc5Normals = fmt.bc5Normals;
    const actualFormat0 = fmt.format0;
    const actualFormat1 = fmt.format1;

    const mipCountNormal = resolveTargetMipCount(size, generateMips, reqMipCount, writeTex0 ? targetTex0 : null, writeTex1 ? targetTex1 : null, { isHybrid, isNormal: true });
    const scalarSize = (isHybrid && detailOpts.scalarScale === 0.5) ? Math.max(4, size >> 1) : size;
    const scalarReqMips = (reqMipCount !== null && reqMipCount !== undefined && detailOpts.scalarScale === 0.5)
      ? Math.max(1, reqMipCount - 1)
      : reqMipCount;
    const mipCountScalar = isHybrid
      ? resolveTargetMipCount(scalarSize, generateMips, scalarReqMips, null, writeTex1 ? targetTex1 : null, { isHybrid: true, isNormal: false })
      : 0;
    const workMipsNeeded = isHybrid && detailOpts.scalarScale === 0.5
      ? Math.max(mipCountNormal, mipCountScalar + 1)
      : mipCountNormal;
    const mipOpts = { normalRange: detailOpts.normalRange, linearAlbedoMips: detailOpts.linearAlbedoMips };
    const dtcwtJ = Math.max(0, Math.min(3, Math.round(pData[W.DTCWT_J])));
    const useQuads = mode === 'tiled' ? (size >= 512) : (mode === 'monolithic' ? false : (size > QUAD_CORE));
    const coreW = useQuads ? Math.min(QUAD_CORE, size >> 1) : size;
    const halo = useQuads ? HALO_PX : 0;
    const tileW = coreW + 2 * halo;
    const quadCount = useQuads ? (size / coreW) : 1;
    const paceEvery = resolveTilePaceEvery(tilePaceEvery, quadCount, wait);
    const totalTiles = quadCount * quadCount;

    this._activeStage = 'legacy:prepare';
    const fineSchedule = buildFineCascadeSchedule(pData);
    const pool = this._getPool(tileW, dtcwtJ);
    const pre = this._runGlobalPrepasses(pData, pool, { size, seedOffset, ultraS1Flags });

    let tex0 = targetTex0;
    let tex1 = isCompact ? null : targetTex1;

    if (!isDetailProfile && !useBC) {
      const texUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      if (writeTex0 && !tex0) {
        tex0 = this._createTex({ label: `s6k-rgba0-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: 'rgba8unorm', usage: texUsage }, 'materials');
        _owned?.push(tex0);
      }
      if (writeTex1 && !tex1) {
        tex1 = this._createTex({ label: `s6k-rgba1-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: 'rgba8unorm', usage: texUsage }, 'materials');
        _owned?.push(tex1);
      }

      const needsTemp0 = !writeTex0 || (tex0.usage !== undefined && (tex0.usage & GPUTextureUsage.STORAGE_BINDING) === 0);
      const needsTemp1 = !writeTex1 || (tex1.usage !== undefined && (tex1.usage & GPUTextureUsage.STORAGE_BINDING) === 0);
      const tmpUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const temp0 = needsTemp0 ? this._createTex({ label: 's6k-rgba-tmp0', size: [size, size, 1], mipLevelCount: mipCountNormal, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch') : null;
      const temp1 = needsTemp1 ? this._createTex({ label: 's6k-rgba-tmp1', size: [size, size, 1], mipLevelCount: mipCountNormal, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch') : null;
      const rescaleTmp = detailOpts.normalRange < 0.9999
        ? this._createTex({ label: 's6k-nr-tmp', size: [size, size, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch')
        : null;

      const bakeDst0 = temp0 ?? tex0;
      const bakeDst1 = temp1 ?? tex1;
      const bakeLayer0 = temp0 ? 0 : targetLayer0;
      const bakeLayer1 = temp1 ? 0 : targetLayer1;
      let submitted = false;

      try {
        const v0 = bakeDst0.createView({ dimension: '2d', baseArrayLayer: bakeLayer0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });
        const v1 = bakeDst1.createView({ dimension: '2d', baseArrayLayer: bakeLayer1, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });

        const hasCoarseTail = Boolean(generateMips && mipCountNormal > 1);
        let tileIdx = 0;
        for (let qy = 0; qy < quadCount; qy++) {
          for (let qx = 0; qx < quadCount; qx++) {
            this._activeStage = `legacy:tile(${qx},${qy}/${quadCount}x${quadCount})`;
            const enc = device.createCommandEncoder();
            this._encodeTileStages(enc, pData, pool, pre, fineSchedule, v0, v1, {
              size, tileW, outW: coreW, srcStart: halo,
              originX: qx * coreW - halo, originY: qy * coreW - halo,
              dstOrgX: qx * coreW, dstOrgY: qy * coreW,
              seedOffset, unbounded: unbounded ? 1 : 0, ultraS1Flags, ultraOt3Flag,
              captureH512: captureDiagnostics,
            });
            this._flushURing();
            device.queue.submit([enc.finish()]);
            submitted = true;
            tileIdx++;
            if (paceEvery > 0 && (tileIdx % paceEvery === 0) && (tileIdx < totalTiles || hasCoarseTail)) {
              this._activeStage = `legacy:pace(${tileIdx}/${totalTiles})`;
              await this._raceLost(device.queue.onSubmittedWorkDone());
            }
          }
        }

        if (rescaleTmp) {
          const encR = device.createCommandEncoder();
          encR.copyTextureToTexture({ texture: bakeDst1, mipLevel: 0, origin: [0, 0, bakeLayer1] }, { texture: rescaleTmp, mipLevel: 0, origin: [0, 0, 0] }, [size, size, 1]);
          this._encodeRescaleNormalRange(encR, rescaleTmp, bakeDst1, size, detailOpts.normalRange, { srcLayer: 0, dstLayer: bakeLayer1 });
          this._flushURing();
          device.queue.submit([encR.finish()]);
          submitted = true;
        }

        if (generateMips && mipCountNormal > 1) {
          const encM = device.createCommandEncoder();
          const passM = encM.beginComputePass();
          this._encodeMipChainRGBA8(passM, bakeDst0, bakeDst1, bakeLayer0, bakeLayer1, size, 0, mipCountNormal - 1, mipOpts);
          passM.end();
          this._flushURing();
          device.queue.submit([encM.finish()]);
          submitted = true;
        }

        if ((temp0 && writeTex0) || (temp1 && writeTex1)) {
          const encCp = device.createCommandEncoder();
          for (let m = 0; m < mipCountNormal; m++) {
            const mw = Math.max(1, size >> m);
            if (temp0 && writeTex0) {
              encCp.copyTextureToTexture(
                { texture: temp0, mipLevel: m, origin: [0, 0, 0] },
                { texture: tex0, mipLevel: m, origin: [0, 0, targetLayer0] },
                [mw, mw, 1],
              );
            }
            if (temp1 && writeTex1) {
              encCp.copyTextureToTexture(
                { texture: temp1, mipLevel: m, origin: [0, 0, 0] },
                { texture: tex1, mipLevel: m, origin: [0, 0, targetLayer1] },
                [mw, mw, 1],
              );
            }
          }
          device.queue.submit([encCp.finish()]);
          submitted = true;
        }
        if (wait || captureDiagnostics) {
          this._activeStage = 'legacy:queue-wait';
          await this._raceLost(device.queue.onSubmittedWorkDone());
          this._flushDeferredDestroy();
        }
      } finally {
        const transients = [];
        if (temp0) transients.push(temp0);
        if (temp1) transients.push(temp1);
        if (rescaleTmp) transients.push(rescaleTmp);
        this._retireTransientsAfterSubmit(transients, Boolean(wait || captureDiagnostics), submitted);
      }
    } else {
      const outUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      if (writeTex0 && !tex0) {
        tex0 = this._createTex({ label: `s6k-0-${decoded.slug}`, size: [size, size, 1], mipLevelCount: mipCountNormal, format: actualFormat0, usage: outUsage }, 'materials');
        _owned?.push(tex0);
      }
      if (writeTex1 && !tex1) {
        tex1 = this._createTex({
          label: `s6k-1-${decoded.slug}`,
          size: [isHybrid ? scalarSize : size, isHybrid ? scalarSize : size, 1],
          mipLevelCount: isHybrid ? mipCountScalar : mipCountNormal,
          format: actualFormat1,
          usage: outUsage,
        }, 'materials');
        _owned?.push(tex1);
      }

      const tmpUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const localMips = useQuads ? Math.min(3, workMipsNeeded) : workMipsNeeded;
      const work0 = this._createTex({ label: 's6k-quad-work0', size: [coreW, coreW, 1], mipLevelCount: localMips, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
      const work1 = this._createTex({ label: 's6k-quad-work1', size: [coreW, coreW, 1], mipLevelCount: localMips, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
      const rescaleTmp = detailOpts.normalRange < 0.9999
        ? this._createTex({ label: 's6k-quad-nr-tmp', size: [coreW, coreW, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch')
        : null;

      let coarseTex0 = null;
      let coarseTex1 = null;
      const coarseStartMip = useQuads && workMipsNeeded > 2 ? 2 : -1;
      if (coarseStartMip >= 0) {
        const cw = size >> coarseStartMip;
        const cMips = workMipsNeeded - coarseStartMip;
        coarseTex0 = this._createTex({ label: 's6k-coarse-asm0', size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
        coarseTex1 = this._createTex({ label: 's6k-coarse-asm1', size: [cw, cw, 1], mipLevelCount: cMips, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
      }

      const dstOut0 = writeTex0 ? tex0 : null;
      const dstOut1 = writeTex1 ? tex1 : null;
      let submitted = false;

      try {
        const wv0 = work0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
        const wv1 = work1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });

        let tileIdx = 0;
        for (let qy = 0; qy < quadCount; qy++) {
          for (let qx = 0; qx < quadCount; qx++) {
            this._activeStage = `legacy:tile(${qx},${qy}/${quadCount}x${quadCount})`;
            const enc = device.createCommandEncoder();
            this._encodeTileStages(enc, pData, pool, pre, fineSchedule, wv0, wv1, {
              size, tileW, outW: coreW, srcStart: halo,
              originX: qx * coreW - halo, originY: qy * coreW - halo,
              dstOrgX: 0, dstOrgY: 0,
              seedOffset, unbounded: unbounded ? 1 : 0, ultraS1Flags, ultraOt3Flag,
              captureH512: captureDiagnostics,
              h512DstX: qx * coreW, h512DstY: qy * coreW,
            });
            if (rescaleTmp) {
              enc.copyTextureToTexture({ texture: work1, mipLevel: 0, origin: [0, 0, 0] }, { texture: rescaleTmp, mipLevel: 0, origin: [0, 0, 0] }, [coreW, coreW, 1]);
              this._encodeRescaleNormalRange(enc, rescaleTmp, work1, coreW, detailOpts.normalRange);
            }

            if (localMips > 1) {
              const passM = enc.beginComputePass();
              this._encodeMipChainRGBA8(passM, work0, work1, 0, 0, coreW, 0, localMips - 1, mipOpts);
              passM.end();
            }

            const encodeLocalCount = coarseStartMip >= 0 ? coarseStartMip : localMips;
            if (isDetailProfile) {
              this._emitDetailWorkMips(enc, work0, work1, {
                startMip: 0, count: encodeLocalCount, baseW: coreW, globalMipOffset: 0, qx, qy,
                dstTex0: dstOut0, dstTex1: dstOut1, dstLayer0: targetLayer0, dstLayer1: targetLayer1,
                mipCountNormal, mipCountScalar, detailOpts, fmt,
              });
            } else {
              for (let m = 0; m < encodeLocalCount; m++) {
                const mw = Math.max(1, coreW >> m);
                const sv0 = work0.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 });
                const sv1 = work1.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 });
                this._encodeBcnUpload(enc, sv0, sv1, dstOut0, dstOut1, {
                  srcW: mw, dstX: qx * mw, dstY: qy * mw, dstLayer0: targetLayer0, dstLayer1: targetLayer1, dstMip: m, bc5Normals, normalWeighted: !bc5Normals, tex0ColorAlpha: wantColorAlpha,
                });
              }
            }

            if (coarseStartMip >= 0) {
              const subW = coreW >> coarseStartMip;
              enc.copyTextureToTexture(
                { texture: work0, mipLevel: coarseStartMip, origin: [0, 0, 0] },
                { texture: coarseTex0, mipLevel: 0, origin: [qx * subW, qy * subW, 0] },
                [subW, subW, 1],
              );
              enc.copyTextureToTexture(
                { texture: work1, mipLevel: coarseStartMip, origin: [0, 0, 0] },
                { texture: coarseTex1, mipLevel: 0, origin: [qx * subW, qy * subW, 0] },
                [subW, subW, 1],
              );
            }

            this._flushURing();
            device.queue.submit([enc.finish()]);
            submitted = true;
            tileIdx++;
            if (paceEvery > 0 && (tileIdx % paceEvery === 0) && (tileIdx < totalTiles || coarseStartMip >= 0)) {
              this._activeStage = `legacy:pace(${tileIdx}/${totalTiles})`;
              await this._raceLost(device.queue.onSubmittedWorkDone());
            }
          }
        }

        if (coarseStartMip >= 0) {
          this._activeStage = 'legacy:coarse-tail';
          const cw = size >> coarseStartMip;
          const cMips = workMipsNeeded - coarseStartMip;
          const encC = device.createCommandEncoder();
          if (cMips > 1) {
            const passC = encC.beginComputePass();
            this._encodeMipChainRGBA8(passC, coarseTex0, coarseTex1, 0, 0, cw, 0, cMips - 1, mipOpts);
            passC.end();
          }
          if (isDetailProfile) {
            this._emitDetailWorkMips(encC, coarseTex0, coarseTex1, {
              startMip: 0, count: cMips, baseW: cw, globalMipOffset: coarseStartMip, qx: 0, qy: 0,
              dstTex0: dstOut0, dstTex1: dstOut1, dstLayer0: targetLayer0, dstLayer1: targetLayer1,
              mipCountNormal, mipCountScalar, detailOpts, fmt,
            });
          } else {
            for (let cm = 0; cm < cMips; cm++) {
              const mw = Math.max(1, cw >> cm);
              const sv0 = coarseTex0.createView({ dimension: '2d', baseMipLevel: cm, mipLevelCount: 1 });
              const sv1 = coarseTex1.createView({ dimension: '2d', baseMipLevel: cm, mipLevelCount: 1 });
              this._encodeBcnUpload(encC, sv0, sv1, dstOut0, dstOut1, {
                srcW: mw, dstX: 0, dstY: 0, dstLayer0: targetLayer0, dstLayer1: targetLayer1, dstMip: coarseStartMip + cm, bc5Normals, normalWeighted: !bc5Normals, tex0ColorAlpha: wantColorAlpha,
              });
            }
          }
          this._flushURing();
          device.queue.submit([encC.finish()]);
          submitted = true;
        }
        if (wait || captureDiagnostics) {
          this._activeStage = 'legacy:queue-wait';
          await this._raceLost(device.queue.onSubmittedWorkDone());
          this._flushDeferredDestroy();
        }
      } finally {
        const transients = [work0, work1];
        if (rescaleTmp) transients.push(rescaleTmp);
        if (coarseTex0) transients.push(coarseTex0);
        if (coarseTex1) transients.push(coarseTex1);
        this._retireTransientsAfterSubmit(transients, Boolean(wait || captureDiagnostics), submitted);
      }
    }

    let height512 = null;
    if (captureDiagnostics && size >= 512) {
      const vec4Raw = await this._readBufferF32(pool.h512Vec4Buf, 512 * 512 * 16);
      height512 = new Float32Array(512 * 512);
      for (let i = 0; i < 512 * 512; i++) height512[i] = vec4Raw[i * 4];
    }

    const mesoInfo = (!_skipMeso && !targetTex0 && !targetTex1) ? this._uploadMesoTexture(decoded, _owned) : null;
    const detailMeta = this._buildDetailResultMeta({
      detailOpts, fmt, size, mipCountNormal, mipCountScalar, scalarSize,
      tex0, tex1, targetTex0, targetTex1, targetLayer0, targetLayer1, writeTex0, writeTex1, mesoInfo,
    });
    const pxSc = Math.max(pData[W.HEIGHT_PX_SCALE], 0.05);
    const slopeSc = Math.max(pData[W.SLOPE_SCALE], 0.05);
    const hGain = Math.max(pData[W.H_GAIN], 0.05);

    return {
      slug: decoded.slug,
      ...detailMeta,
      size,
      bakeMs: +(performance.now() - t0).toFixed(2),
      height512,
      aoHeightScale: (pxSc * slopeSc) / hGain,
      ledgerSnapshot: this.ledger ? this.ledger.snapshot() : null,
    };
  }

  // ---------------------------------------------------------------------------
  // Passthrough Layer Encoder: Resample, Mipmap, & BC7/RGBA8-Encode any custom
  // RGBA8 source (GPUTexture, Uint8Array, ImageBitmap/Canvas, or compute callback)
  // directly into a target array slice with ZERO full-atlas RGBA8 allocation!
  // ---------------------------------------------------------------------------
  _canPassthroughFast(source, targetW, targetH, mipCount, hasMips, colorSpace, dstFormat, isBC, allowFast = true) {
    if (!allowFast) return false;
    const isGpuTex = Boolean(source && typeof source === 'object' && typeof source.createView === 'function');
    if (!isGpuTex || !hasMips) return false;
    if (source.width !== targetW || source.height !== targetH) return false;
    if ((source.mipLevelCount ?? 1) < mipCount) return false;
    const srcFmt = typeof source.format === 'string' ? source.format : 'rgba8unorm';
    const srcIsHwSrgb = srcFmt.endsWith('-srgb');
    const isSrgb = colorSpace === 'srgb';
    if (isBC) {
      if (source.usage !== undefined && (source.usage & GPUTextureUsage.TEXTURE_BINDING) === 0) return false;
      if (srcIsHwSrgb && isSrgb) return false;
      return true;
    }
    const canFastCopy = source.usage === undefined || (source.usage & GPUTextureUsage.COPY_SRC) !== 0;
    if (!canFastCopy) return false;
    if (srcFmt !== dstFormat) return false;
    if (srcIsHwSrgb && !isSrgb) return false;
    return true;
  }

  _canStageDirectCopy(source, sw, sh, targetW, targetH, colorSpace) {
    const isGpuTex = Boolean(source && typeof source === 'object' && typeof source.createView === 'function');
    if (!isGpuTex) return false;
    if (sw !== targetW || sh !== targetH || source.width !== targetW || source.height !== targetH) return false;
    const srcFmt = typeof source.format === 'string' ? source.format : 'rgba8unorm';
    if (srcFmt !== 'rgba8unorm') return false;
    if (colorSpace === 'srgb') return false;
    return source.usage === undefined || (source.usage & GPUTextureUsage.COPY_SRC) !== 0;
  }

  _validatePassthroughTarget(dstTex, layer, targetW, targetH, label) {
    if (!dstTex || typeof dstTex !== 'object') {
      throw new S6kBakeError(`${label}: destination GPUTexture is required`, { code: 'INVALID_ARG' });
    }
    const dstFormat = dstTex.format ?? (this.supportsBC ? 'bc7-rgba-unorm' : (this.supportsASTC ? 'astc-4x4-unorm' : 'rgba8unorm'));
    if (!PASSTHROUGH_DST_FORMATS.has(dstFormat)) {
      throw new S6kBakeError(
        `${label}: unsupported destination format "${dstFormat}"`,
        { code: 'UNSUPPORTED_FORMAT' },
      );
    }
    const isAstc = isAstcGpuFormat(dstFormat);
    const isBc = !isAstc && isCompressedGpuFormat(dstFormat);
    if (isBc && !this.supportsBC) {
      throw new S6kBakeError(
        `${label}: destination format "${dstFormat}" requires texture-compression-bc`,
        { code: 'UNSUPPORTED_FORMAT' },
      );
    }
    if (isAstc && !this.supportsASTC) {
      throw new S6kBakeError(
        `${label}: destination format "${dstFormat}" requires texture-compression-astc`,
        { code: 'UNSUPPORTED_FORMAT' },
      );
    }
    if (dstTex.usage !== undefined && (dstTex.usage & GPUTextureUsage.COPY_DST) === 0) {
      throw new S6kBakeError(
        `${label}: destination texture requires GPUTextureUsage.COPY_DST`,
        { code: 'INVALID_TEXTURE_USAGE' },
      );
    }
    if (targetW > dstTex.width || targetH > dstTex.height) {
      throw new S6kSizeError(`${label}: target ${targetW}x${targetH} exceeds destination ${dstTex.width}x${dstTex.height}`);
    }
    const maxLayers = dstTex.depthOrArrayLayers ?? 1;
    if (!Number.isSafeInteger(layer) || layer < 0 || layer >= maxLayers) {
      throw new S6kBakeError(`${label}: layer=${layer} out of range 0..${maxLayers - 1}`, { code: 'INVALID_LAYER' });
    }
    return {
      dstFormat,
      isComp: isBc || isAstc,
      isAstc,
      isBc5: dstFormat === 'bc5-rg-unorm',
    };
  }

  async _stagePassthroughSource(source, workTex, dstLayer, {
    targetSize,
    targetWidth = targetSize,
    targetHeight = targetSize,
    mipCount,
    generateMips,
    srcLayer = 0,
    srcWidth = null,
    srcHeight = null,
    hasMips = false,
    colorSpace = 'linear',
    wrap = true,
    isBC = false,
    dstFormat = 'rgba8unorm',
    allowFast = true,
  }) {
    const { device } = this;
    const isSrgb = colorSpace === 'srgb';
    const isGpuTex = Boolean(source && typeof source === 'object' && typeof source.createView === 'function');
    if (this._canPassthroughFast(source, targetWidth, targetHeight, mipCount, hasMips, colorSpace, dstFormat, isBC, allowFast)) {
      return { readyTex: source, readyLayer: srcLayer, directCopy: null, resample: null, needsMips: false, mipStart: 0, isSrgb, uploadTex: null };
    }

    let uploadTex = null;
    let directCopy = null;
    let resampleSrc = null;
    let resampleLayer = 0;
    let sw = targetWidth;
    let sh = targetHeight;
    let srcIsHwSrgb = false;
    let stagedMips = 1;

    if (typeof source === 'function') {
      const view0 = workTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      await source({ device, texture: workTex, view: view0, size: targetWidth, width: targetWidth, height: targetHeight, layer: dstLayer });
    } else if (isGpuTex) {
      sw = srcWidth ?? source.width;
      sh = srcHeight ?? source.height;
      srcIsHwSrgb = typeof source.format === 'string' && source.format.endsWith('-srgb');
      if (hasMips) {
        stagedMips = Math.max(1, Math.min(mipCount, source.mipLevelCount ?? 1));
      }
      if (this._canStageDirectCopy(source, sw, sh, targetWidth, targetHeight, colorSpace)) {
        directCopy = { src: source, layer: srcLayer, mipLevels: stagedMips };
      } else {
        resampleSrc = source;
        resampleLayer = srcLayer;
      }
    } else if (ArrayBuffer.isView(source) || isArrayBuffer(source)) {
      const bytes = isUint8Array(source)
        ? source
        : (isArrayBuffer(source) ? new Uint8Array(source) : new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
      sw = srcWidth ?? targetWidth;
      sh = srcHeight ?? targetHeight;
      if (bytes.byteLength < sw * sh * 4) {
        throw new Error(`Passthrough RGBA8 buffer too small: ${bytes.byteLength} B < ${sw * sh * 4} B (${sw}x${sh})`);
      }
      if (sw === targetWidth && sh === targetHeight) {
        device.queue.writeTexture(
          { texture: workTex, mipLevel: 0 },
          bytes,
          { bytesPerRow: sw * 4, rowsPerImage: sh },
          [sw, sh, 1],
        );
      } else {
        uploadTex = this._createTex({
          label: 's6k-pt-upload',
          size: [sw, sh, 1],
          mipLevelCount: 1,
          format: 'rgba8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        }, 'materials-scratch');
        device.queue.writeTexture(
          { texture: uploadTex, mipLevel: 0 },
          bytes,
          { bytesPerRow: sw * 4, rowsPerImage: sh },
          [sw, sh, 1],
        );
        resampleSrc = uploadTex;
      }
    } else if (source && typeof source === 'object' && ('width' in source || 'naturalWidth' in source)) {
      sw = srcWidth ?? source.naturalWidth ?? source.width;
      sh = srcHeight ?? source.naturalHeight ?? source.height;
      if (sw === targetWidth && sh === targetHeight) {
        device.queue.copyExternalImageToTexture({ source }, { texture: workTex, mipLevel: 0 }, [sw, sh]);
      } else {
        uploadTex = this._createTex({
          label: 's6k-pt-ext-upload',
          size: [sw, sh, 1],
          mipLevelCount: 1,
          format: 'rgba8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        }, 'materials-scratch');
        device.queue.copyExternalImageToTexture({ source }, { texture: uploadTex, mipLevel: 0 }, [sw, sh]);
        resampleSrc = uploadTex;
      }
    } else {
      throw new Error('Unsupported passthrough layer source (expected GPUTexture, Uint8Array, ImageBitmap/Canvas, or callback)');
    }

    const needsMips = Boolean(stagedMips < mipCount && generateMips);
    const producedMips = needsMips ? mipCount : stagedMips;
    if (producedMips < mipCount) {
      throw new S6kBakeError(
        `Passthrough staging produced only ${producedMips} of ${mipCount} requested mip(s) with generateMips=false`,
        { code: 'INSUFFICIENT_SOURCE_MIPS' },
      );
    }
    return {
      readyTex: workTex,
      readyLayer: 0,
      directCopy,
      resample: resampleSrc ? { src: resampleSrc, layer: resampleLayer, sw, sh, isSrgb, wrap, srcIsHwSrgb, mipLevels: stagedMips } : null,
      needsMips,
      mipStart: Math.max(0, stagedMips - 1),
      isSrgb,
      uploadTex,
    };
  }

  _getPassthroughAvailMips(source, hasMips, mipCount) {
    const isGpuTex = Boolean(source && typeof source === 'object' && typeof source.createView === 'function');
    return (isGpuTex && hasMips) ? Math.max(1, Math.min(mipCount, source.mipLevelCount ?? 1)) : 1;
  }

  _resolvePassthroughMipCount(reqMips, generateMips, maxMips, label) {
    if (reqMips === null || reqMips === undefined) {
      return generateMips ? maxMips : 1;
    }
    if (typeof reqMips !== 'number' || !Number.isSafeInteger(reqMips) || reqMips < 1 || reqMips > maxMips) {
      throw new S6kBakeError(
        `${label}: invalid mipCount=${reqMips} (expected integer in 1..${maxMips})`,
        { code: 'INVALID_MIP_COUNT' },
      );
    }
    return reqMips;
  }

  _encodeStagedPassthroughPrep(enc, staged, targetWidth, mipCount, targetHeight = targetWidth) {
    if (staged.directCopy) {
      const { src, layer, mipLevels = 1 } = staged.directCopy;
      for (let m = 0; m < mipLevels; m++) {
        const mw = Math.max(1, targetWidth >> m);
        const mh = Math.max(1, targetHeight >> m);
        enc.copyTextureToTexture(
          { texture: src, mipLevel: m, origin: [0, 0, layer] },
          { texture: staged.readyTex, mipLevel: m, origin: [0, 0, 0] },
          [mw, mh, 1],
        );
      }
    }
    if (staged.resample) {
      const { src, layer, sw, sh, isSrgb, wrap, srcIsHwSrgb, mipLevels = 1 } = staged.resample;
      const passR = enc.beginComputePass();
      passR.setPipeline(this._pPtResample);
      for (let m = 0; m < mipLevels; m++) {
        const dstW = Math.max(1, targetWidth >> m);
        const dstH = Math.max(1, targetHeight >> m);
        const srcW = Math.max(1, sw >> m);
        const srcH = Math.max(1, sh >> m);
        const uOff = this._pushUniform(new Uint32Array([
          dstW, dstH, srcW, srcH,
          isSrgb ? 1 : 0, wrap ? 1 : 0, (isSrgb && !srcIsHwSrgb) ? 1 : 0, 0,
        ]));
        passR.setBindGroup(0, this._bg(this._ptBgl, [
          this._uRingBuf,
          src.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 }),
          staged.readyTex.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }),
        ]), [uOff]);
        passR.dispatchWorkgroups(Math.ceil(dstW / 8), Math.ceil(dstH / 8), 1);
      }
      passR.end();
    }
    if (staged.needsMips) {
      this._encodePtMipChain(enc, staged.readyTex, targetWidth, mipCount, {
        isSrgb: staged.isSrgb,
        layer: 0,
        startH: targetHeight,
        startMip: staged.mipStart ?? 0,
      });
    }
  }

  async encodeRGBA8Layer(source, dstTex, dstLayer = 0, {
    size = null,
    width = null,
    height = null,
    generateMips = true,
    mipCount: reqMips = null,
    srcLayer = 0,
    srcWidth = null,
    srcHeight = null,
    hasMips = false,
    colorSpace = 'linear', // 'linear' | 'srgb'
    bcMode = null,         // 'color' (BC7 Mode 6) | 'color-alpha' (opt-in Mode 5+4 rot=0) | 'data' | 'normal' | 'uniform'
    bc7ColorAlpha = false,
    enableMode5 = false,
    uniformWeights = false,
    wrap = true,
    wait = true,
    _reentrant = false,
  } = {}) {
    this._assertNotLost();
    if (!dstTex || typeof dstTex !== 'object') {
      throw new S6kBakeError('encodeRGBA8Layer requires a valid dstTex', { code: 'INVALID_ARG' });
    }
    const targetW = width ?? size ?? dstTex.width;
    const targetH = height ?? size ?? dstTex.height;
    const { dstFormat, isComp: isBC, isAstc, isBc5: bc5 } = this._validatePassthroughTarget(
      dstTex, dstLayer, targetW, targetH, 'encodeRGBA8Layer',
    );
    validateRectDimensions(this.device, targetW, targetH, { min: 4, blockAligned: isBC, label: 'encodeRGBA8Layer' });

    const maxMips = dstTex.mipLevelCount ?? (Math.floor(Math.log2(Math.max(targetW, targetH))) + 1);
    const mipCount = this._resolvePassthroughMipCount(reqMips, generateMips, maxMips, 'encodeRGBA8Layer');
    const availMips = this._getPassthroughAvailMips(source, hasMips, mipCount);
    if (!generateMips && availMips < mipCount) {
      throw new S6kBakeError(
        `encodeRGBA8Layer: generateMips=false requested ${mipCount} mips, but source only provides ${availMips} mip(s)`,
        { code: 'INSUFFICIENT_SOURCE_MIPS' },
      );
    }
    const isGpuSrc = Boolean(source && typeof source === 'object' && typeof source.createView === 'function');
    const overlapsDst = isGpuSrc && source === dstTex && srcLayer === dstLayer;
    const allowFast = !overlapsDst;
    this._validatePassthroughSource(source, targetW, targetH, {
      srcLayer, srcWidth, srcHeight, hasMips, mipCount, colorSpace, dstFormat, isBC, allowFast,
    }, 'encodeRGBA8Layer');

    const wantsColorAlpha = !bc5 && (
      bcMode === 'color-alpha'
      || Boolean(bc7ColorAlpha && (bcMode === null || bcMode === 'color') && !enableMode5)
    );

    return this._runGuarded(async () => {
      const t0 = performance.now();
      await this.ensureReady({ astc: isAstc, v5Ext: Boolean(isBC && !isAstc && wantsColorAlpha) });
      const { device } = this;
      this._beginURingBatch(wait);

      const isSquare = targetW === targetH;
      const useMode5Slot = !wantsColorAlpha && (bcMode !== null
        ? (bcMode === 'data' || bcMode === 'normal' || bcMode === 'uniform' || bc5)
        : (Boolean(enableMode5) || bc5));
      const useUniformW = Boolean(uniformWeights || bcMode === 'uniform');

      const isFast = this._canPassthroughFast(source, targetW, targetH, mipCount, hasMips, colorSpace, dstFormat, isBC, allowFast);
      let tempWorkTex = null;
      let workTex = null;
      if (!isFast) {
        if (isSquare) {
          workTex = this._getWorkPair(targetW, mipCount, true).tex0;
        } else {
          tempWorkTex = this._createTex({
            label: `s6k-pt-rect-${targetW}x${targetH}`,
            size: [targetW, targetH, 1],
            mipLevelCount: mipCount,
            format: 'rgba8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
              | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
          }, 'materials-scratch');
          workTex = tempWorkTex;
        }
      }

      let staged = null;
      let submitted = false;
      try {
        staged = await this._stagePassthroughSource(source, workTex, dstLayer, {
          targetSize: targetW, targetWidth: targetW, targetHeight: targetH,
          mipCount, generateMips, srcLayer, srcWidth, srcHeight, hasMips, colorSpace, wrap, isBC, dstFormat, allowFast,
        });

        // Pre-size BC/ASTC staging buffers upfront BEFORE recording passes into enc (Catch Q2-B).
        if (isBC) {
          const blocksX0 = Math.max(1, (targetW + 3) >> 2);
          const blocksY0 = Math.max(1, (targetH + 3) >> 2);
          const { bytesPerRow: bpr0 } = bcnRowStrideVec4(blocksX0 << 2);
          this._ensureBcStage(bpr0 * blocksY0);
        }

        const enc = device.createCommandEncoder();
        this._encodeStagedPassthroughPrep(enc, staged, targetW, mipCount, targetH);
        for (let m = 0; m < mipCount; m++) {
          const mw = Math.max(1, targetW >> m);
          const mh = Math.max(1, targetH >> m);
          if (isBC) {
            const sv = staged.readyTex.createView({ dimension: '2d', baseArrayLayer: staged.readyLayer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 });
            this._encodeBcnUpload(
              enc,
              useMode5Slot ? null : sv,
              useMode5Slot ? sv : null,
              useMode5Slot ? null : dstTex,
              useMode5Slot ? dstTex : null,
              {
                srcW: mw,
                srcH: mh,
                dstX: 0,
                dstY: 0,
                dstLayer0: useMode5Slot ? null : dstLayer,
                dstLayer1: useMode5Slot ? dstLayer : null,
                dstMip: m,
                bc5Normals: bc5,
                enableMode5: true,
                uniformWeights: useUniformW,
                tex0ColorAlpha: wantsColorAlpha,
                normalWeighted: bcMode === 'normal' && !bc5 && !useUniformW,
              },
            );
          } else {
            enc.copyTextureToTexture(
              { texture: staged.readyTex, mipLevel: m, origin: [0, 0, staged.readyLayer] },
              { texture: dstTex, mipLevel: m, origin: [0, 0, dstLayer] },
              [mw, mh, 1],
            );
          }
        }
        this._flushURing();
        device.queue.submit([enc.finish()]);
        submitted = true;
        if (wait) {
          await this._raceLost(device.queue.onSubmittedWorkDone());
          this._flushDeferredDestroy();
        }
      } finally {
        const transients = [];
        if (staged?.uploadTex) transients.push(staged.uploadTex);
        if (tempWorkTex) transients.push(tempWorkTex);
        this._retireTransientsAfterSubmit(transients, wait, submitted);
      }

      return { bakeMs: +(performance.now() - t0).toFixed(2), layer: dstLayer, size: targetW, width: targetW, height: targetH, mipCount, format: dstFormat };
    }, { reentrant: Boolean(_reentrant), wait });
  }

  _validatePassthroughSource(source, targetWidth, targetHeight, {
    srcLayer = 0,
    srcWidth = null,
    srcHeight = null,
    hasMips = false,
    mipCount = 1,
    colorSpace = 'linear',
    dstFormat = 'rgba8unorm',
    isBC = false,
    allowFast = true,
  } = {}, label = 'encodeRGBA8Layer') {
    if (typeof source === 'function') return;
    if (source && typeof source === 'object' && typeof source.createView === 'function') {
      const maxSrcLayers = source.depthOrArrayLayers ?? 1;
      if (!Number.isSafeInteger(srcLayer) || srcLayer < 0 || srcLayer >= maxSrcLayers) {
        throw new S6kBakeError(
          `${label}: srcLayer=${srcLayer} out of range 0..${maxSrcLayers - 1}`,
          { code: 'INVALID_LAYER' },
        );
      }
      const sw = srcWidth ?? source.width;
      const sh = srcHeight ?? source.height;
      if (!Number.isSafeInteger(sw) || sw < 1 || sw > source.width
        || !Number.isSafeInteger(sh) || sh < 1 || sh > source.height) {
        throw new S6kSizeError(`${label}: invalid source texture dimensions ${sw}x${sh} (source is ${source.width}x${source.height})`);
      }
      if (source.usage !== undefined) {
        const willFastUncompCopy = !isBC && this._canPassthroughFast(
          source, targetWidth, targetHeight, mipCount, hasMips, colorSpace, dstFormat, false, allowFast,
        );
        const willDirectCopyToWork = !willFastUncompCopy && this._canStageDirectCopy(
          source, sw, sh, targetWidth, targetHeight, colorSpace,
        );
        if (!willFastUncompCopy && !willDirectCopyToWork && (source.usage & GPUTextureUsage.TEXTURE_BINDING) === 0) {
          throw new S6kBakeError(
            `${label}: GPU source texture requires GPUTextureUsage.TEXTURE_BINDING`,
            { code: 'INVALID_TEXTURE_USAGE' },
          );
        }
      }
      return;
    }
    if (ArrayBuffer.isView(source) || isArrayBuffer(source)) {
      const sw = srcWidth ?? targetWidth;
      const sh = srcHeight ?? targetHeight;
      if (!Number.isSafeInteger(sw) || sw < 1 || !Number.isSafeInteger(sh) || sh < 1) {
        throw new S6kSizeError(`${label}: invalid source buffer dimensions ${sw}x${sh}`);
      }
      if (source.byteLength < sw * sh * 4) {
        throw new Error(`Passthrough RGBA8 buffer too small: ${source.byteLength} B < ${sw * sh * 4} B (${sw}x${sh})`);
      }
      return;
    }
    if (source && typeof source === 'object' && ('width' in source || 'naturalWidth' in source)) {
      const sw = srcWidth ?? source.naturalWidth ?? source.width;
      const sh = srcHeight ?? source.naturalHeight ?? source.height;
      if (!Number.isSafeInteger(sw) || sw < 1 || !Number.isSafeInteger(sh) || sh < 1) {
        throw new S6kSizeError(`${label}: invalid external image dimensions ${sw}x${sh}`);
      }
      return;
    }
    throw new Error('Unsupported passthrough layer source (expected GPUTexture, Uint8Array, ImageBitmap/Canvas, or callback)');
  }

  // ---------------------------------------------------------------------------
  // Dual Passthrough Layer Encoder: Encodes TWO RGBA8 slices atomically inside
  // ONE command encoder (paired cs_encode_bcn_pair / cs_encode_bcn_ext dispatch when compatible,
  // or snapshot-first split writes into the SAME encoder for mixed formats!).
  // Defaults: `generateMips = true`, `hasMips = false`, `colorSpace = 'linear'`,
  // `bcModeA = 'color'`, `bcModeB = 'data'`. Set `bcModeA/B = 'color-alpha'` or `bc7ColorAlpha = true`
  // to opt into BC7 Mode 5+4 (`rot = 0`, `bit12`) independent alpha/roughness indices.
  // ---------------------------------------------------------------------------
  async encodeRGBA8LayerPair(sourceA, sourceB, dstTex, layerA, layerB, {
    dstTexB = dstTex,
    size = null,
    width = null,
    height = null,
    generateMips = true,
    mipCount: reqMips = null,
    srcLayerA = 0,
    srcLayerB = 0,
    srcWidthA = null,
    srcHeightA = null,
    srcWidthB = null,
    srcHeightB = null,
    hasMips = false,
    hasMipsA = hasMips,
    hasMipsB = hasMips,
    colorSpace = 'linear',
    colorSpaceA = colorSpace,
    colorSpaceB = colorSpace,
    bcModeA = 'color', // 'color' (Mode 6) | 'color-alpha' (opt-in Mode 5+4 rot=0) | 'data' | 'normal' | 'uniform'
    bcModeB = 'data',  // 'data' (Adaptive Mode 5+6) | 'color' | 'color-alpha' | 'normal' | 'uniform'
    bc7ColorAlpha = false,
    bc7ColorAlphaA = undefined,
    bc7ColorAlphaB = undefined,
    enableMode5 = true,
    uniformWeights = false,
    wrap = true,
    wrapA = wrap,
    wrapB = wrap,
    wait = true,
    _reentrant = false,
  } = {}) {
    this._assertNotLost();
    if (!dstTex || !dstTexB) {
      throw new S6kBakeError('encodeRGBA8LayerPair requires valid dstTex and dstTexB', { code: 'INVALID_ARG' });
    }
    if (dstTexB !== dstTex && width === null && height === null && size === null
      && (dstTexB.width !== dstTex.width || dstTexB.height !== dstTex.height)) {
      throw new S6kSizeError(
        `encodeRGBA8LayerPair: dstTex (${dstTex.width}x${dstTex.height}) and dstTexB (${dstTexB.width}x${dstTexB.height}) dimensions must match`,
      );
    }
    const targetW = width ?? size ?? dstTex.width;
    const targetH = height ?? size ?? dstTex.height;

    const tgtA = this._validatePassthroughTarget(dstTex, layerA, targetW, targetH, 'encodeRGBA8LayerPair(dstTex)');
    const tgtB = this._validatePassthroughTarget(dstTexB, layerB, targetW, targetH, 'encodeRGBA8LayerPair(dstTexB)');
    const { dstFormat: dstFormatA, isComp: isCompA, isAstc: isAstcA, isBc5: isBc5A } = tgtA;
    const { dstFormat: dstFormatB, isComp: isCompB, isAstc: isAstcB, isBc5: isBc5B } = tgtB;

    if (dstTex === dstTexB && layerA === layerB) {
      throw new S6kBakeError(
        `encodeRGBA8LayerPair: overlapping destination slice (layer ${layerA} on the same texture)`,
        { code: 'OVERLAPPING_TARGET' },
      );
    }

    validateRectDimensions(this.device, targetW, targetH, { min: 4, blockAligned: isCompA || isCompB, label: 'encodeRGBA8LayerPair' });

    const fullMips = Math.floor(Math.log2(Math.max(targetW, targetH))) + 1;
    const maxMipsA = dstTex.mipLevelCount ?? fullMips;
    const maxMipsB = dstTexB.mipLevelCount ?? maxMipsA;
    const maxMips = Math.min(maxMipsA, maxMipsB);
    const mipCount = this._resolvePassthroughMipCount(reqMips, generateMips, maxMips, 'encodeRGBA8LayerPair');
    const availMipsA = this._getPassthroughAvailMips(sourceA, hasMipsA, mipCount);
    const availMipsB = this._getPassthroughAvailMips(sourceB, hasMipsB, mipCount);
    if (!generateMips && (availMipsA < mipCount || availMipsB < mipCount)) {
      throw new S6kBakeError(
        `encodeRGBA8LayerPair: generateMips=false requested ${mipCount} mips, but sources provide A=${availMipsA}, B=${availMipsB} mip(s)`,
        { code: 'INSUFFICIENT_SOURCE_MIPS' },
      );
    }

    const isGpuA = Boolean(sourceA && typeof sourceA === 'object' && typeof sourceA.createView === 'function');
    const isGpuB = Boolean(sourceB && typeof sourceB === 'object' && typeof sourceB.createView === 'function');
    const aOverlapsAnyDst = isGpuA && ((sourceA === dstTex && srcLayerA === layerA) || (sourceA === dstTexB && srcLayerA === layerB));
    const bOverlapsAnyDst = isGpuB && ((sourceB === dstTex && srcLayerB === layerA) || (sourceB === dstTexB && srcLayerB === layerB));
    const allowFastA = !aOverlapsAnyDst;
    const allowFastB = !bOverlapsAnyDst;

    // Upfront dual-source validation BEFORE any GPU mutation (Design Q2).
    this._validatePassthroughSource(sourceA, targetW, targetH, {
      srcLayer: srcLayerA, srcWidth: srcWidthA, srcHeight: srcHeightA,
      hasMips: hasMipsA, mipCount, colorSpace: colorSpaceA, dstFormat: dstFormatA, isBC: isCompA, allowFast: allowFastA,
    }, 'encodeRGBA8LayerPair(sourceA)');
    this._validatePassthroughSource(sourceB, targetW, targetH, {
      srcLayer: srcLayerB, srcWidth: srcWidthB, srcHeight: srcHeightB,
      hasMips: hasMipsB, mipCount, colorSpace: colorSpaceB, dstFormat: dstFormatB, isBC: isCompB, allowFast: allowFastB,
    }, 'encodeRGBA8LayerPair(sourceB)');

    const aWantsColorAlpha = !isBc5A && (
      bcModeA === 'color-alpha'
      || Boolean(bc7ColorAlphaA !== undefined ? bc7ColorAlphaA : (bc7ColorAlpha && bcModeA === 'color'))
    );
    const bWantsColorAlpha = !isBc5B && (
      bcModeB === 'color-alpha'
      || Boolean(bc7ColorAlphaB !== undefined ? bc7ColorAlphaB : (bc7ColorAlpha && bcModeB === 'color'))
    );
    const aWantsM5 = !aWantsColorAlpha && (bcModeA === 'data' || bcModeA === 'normal');
    const bWantsM5 = !bWantsColorAlpha && (bcModeB === 'data' || bcModeB === 'normal');
    const bc5Count = (isBc5A ? 1 : 0) + (isBc5B ? 1 : 0);
    // Use separate single-slice writes inside the SAME command encoder whenever formats
    // cannot share one cs_encode_bcn_pair / cs_encode_bcn_ext dispatch (mixed comp/uncomp,
    // ASTC+BC, BC5+BC5, BC5 paired with a Mode-5-preferred BC7 slice, or two color-alpha slices).
    const needSplit = (isCompA !== isCompB)
      || (isAstcA !== isAstcB)
      || (bc5Count === 2)
      || (isBc5A && bWantsM5 && Boolean(enableMode5))
      || (isBc5B && aWantsM5 && Boolean(enableMode5))
      || (aWantsColorAlpha && bWantsColorAlpha);

    return this._runGuarded(async () => {
      const t0 = performance.now();
      await this.ensureReady({
        astc: isAstcA || isAstcB,
        v5Ext: Boolean((isCompA && !isAstcA && aWantsColorAlpha) || (isCompB && !isAstcB && bWantsColorAlpha)),
      });
      const { device } = this;
      this._beginURingBatch(wait);

      const isSquare = targetW === targetH;
      const needWorkA = !this._canPassthroughFast(sourceA, targetW, targetH, mipCount, hasMipsA, colorSpaceA, dstFormatA, isCompA, allowFastA);
      const needWorkB = !this._canPassthroughFast(sourceB, targetW, targetH, mipCount, hasMipsB, colorSpaceB, dstFormatB, isCompB, allowFastB);

      let workTexA = null;
      let workTexB = null;
      let tempWorkA = null;
      let tempWorkB = null;
      if (needWorkA || needWorkB) {
        if (isSquare) {
          const workPair = this._getWorkPair(targetW, mipCount, true);
          workTexA = workPair.tex0;
          workTexB = workPair.tex1;
        } else {
          const rectUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
            | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT;
          if (needWorkA) {
            tempWorkA = this._createTex({
              label: `s6k-pt-pair-rectA-${targetW}x${targetH}`,
              size: [targetW, targetH, 1],
              mipLevelCount: mipCount,
              format: 'rgba8unorm',
              usage: rectUsage,
            }, 'materials-scratch');
            workTexA = tempWorkA;
          }
          if (needWorkB) {
            tempWorkB = this._createTex({
              label: `s6k-pt-pair-rectB-${targetW}x${targetH}`,
              size: [targetW, targetH, 1],
              mipLevelCount: mipCount,
              format: 'rgba8unorm',
              usage: rectUsage,
            }, 'materials-scratch');
            workTexB = tempWorkB;
          }
        }
      }

      let stagedA = null;
      let stagedB = null;
      let submitted = false;
      try {
        stagedA = await this._stagePassthroughSource(sourceA, workTexA, layerA, {
          targetSize: targetW, targetWidth: targetW, targetHeight: targetH,
          mipCount, generateMips, srcLayer: srcLayerA, srcWidth: srcWidthA, srcHeight: srcHeightA,
          hasMips: hasMipsA, colorSpace: colorSpaceA, wrap: wrapA, isBC: isCompA, dstFormat: dstFormatA, allowFast: allowFastA,
        });
        stagedB = await this._stagePassthroughSource(sourceB, workTexB, layerB, {
          targetSize: targetW, targetWidth: targetW, targetHeight: targetH,
          mipCount, generateMips, srcLayer: srcLayerB, srcWidth: srcWidthB, srcHeight: srcHeightB,
          hasMips: hasMipsB, colorSpace: colorSpaceB, wrap: wrapB, isBC: isCompB, dstFormat: dstFormatB, allowFast: allowFastB,
        });

        // Pre-size BC/ASTC staging buffers upfront BEFORE recording passes into enc (Catch Q2-B).
        if (isCompA || isCompB) {
          const blocksX0 = Math.max(1, (targetW + 3) >> 2);
          const blocksY0 = Math.max(1, (targetH + 3) >> 2);
          const { bytesPerRow: bpr0 } = bcnRowStrideVec4(blocksX0 << 2);
          this._ensureBcStage(bpr0 * blocksY0);
        }

        const enc = device.createCommandEncoder();
        // Stage/snapshot BOTH sources into workTexA/workTexB BEFORE either destination is written!
        this._encodeStagedPassthroughPrep(enc, stagedA, targetW, mipCount, targetH);
        this._encodeStagedPassthroughPrep(enc, stagedB, targetW, mipCount, targetH);

        if (!needSplit) {
          const isBC = isCompA;
          const bc5 = isBc5A || isBc5B;
          // Format constraint overrides mode hints: BC5 MUST always land on slot 1;
          // opt-in color-alpha (bit12) MUST land on slot 0!
          const swap = isBc5A
            ? true
            : (isBc5B ? false : ((aWantsM5 && !bWantsM5) || (!aWantsColorAlpha && bWantsColorAlpha)));
          const useUniformW = Boolean(uniformWeights || bcModeA === 'uniform' || bcModeB === 'uniform');
          const slot0ColorAlpha = swap ? bWantsColorAlpha : aWantsColorAlpha;

          for (let m = 0; m < mipCount; m++) {
            const mw = Math.max(1, targetW >> m);
            const mh = Math.max(1, targetH >> m);
            if (isBC) {
              const svA = stagedA.readyTex.createView({ dimension: '2d', baseArrayLayer: stagedA.readyLayer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 });
              const svB = stagedB.readyTex.createView({ dimension: '2d', baseArrayLayer: stagedB.readyLayer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 });
              this._encodeBcnUpload(
                enc,
                swap ? svB : svA,
                swap ? svA : svB,
                swap ? dstTexB : dstTex,
                swap ? dstTex : dstTexB,
                {
                  srcW: mw,
                  srcH: mh,
                  dstX: 0,
                  dstY: 0,
                  dstLayer0: swap ? layerB : layerA,
                  dstLayer1: swap ? layerA : layerB,
                  dstMip: m,
                  bc5Normals: bc5,
                  enableMode5: Boolean(enableMode5 && !bc5 && (aWantsM5 || bWantsM5)),
                  uniformWeights: useUniformW,
                  tex0ColorAlpha: slot0ColorAlpha,
                  normalWeighted: (swap ? bcModeA === 'normal' : bcModeB === 'normal') && !bc5 && !useUniformW,
                },
              );
            } else {
              enc.copyTextureToTexture(
                { texture: stagedA.readyTex, mipLevel: m, origin: [0, 0, stagedA.readyLayer] },
                { texture: dstTex, mipLevel: m, origin: [0, 0, layerA] },
                [mw, mh, 1],
              );
              enc.copyTextureToTexture(
                { texture: stagedB.readyTex, mipLevel: m, origin: [0, 0, stagedB.readyLayer] },
                { texture: dstTexB, mipLevel: m, origin: [0, 0, layerB] },
                [mw, mh, 1],
              );
            }
          }
        } else {
          // Unified single-encoder split: both sources are already snapshotted above; now emit A and B cleanly.
          const useUniformA = Boolean(uniformWeights || bcModeA === 'uniform');
          const useUniformB = Boolean(uniformWeights || bcModeB === 'uniform');
          const useMode5SlotA = !aWantsColorAlpha && (isBc5A || useUniformA || (Boolean(enableMode5) && aWantsM5));
          const useMode5SlotB = !bWantsColorAlpha && (isBc5B || useUniformB || (Boolean(enableMode5) && bWantsM5));

          for (let m = 0; m < mipCount; m++) {
            const mw = Math.max(1, targetW >> m);
            const mh = Math.max(1, targetH >> m);
            if (isCompA) {
              const svA = stagedA.readyTex.createView({ dimension: '2d', baseArrayLayer: stagedA.readyLayer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 });
              this._encodeBcnUpload(
                enc,
                useMode5SlotA ? null : svA,
                useMode5SlotA ? svA : null,
                useMode5SlotA ? null : dstTex,
                useMode5SlotA ? dstTex : null,
                {
                  srcW: mw,
                  srcH: mh,
                  dstX: 0,
                  dstY: 0,
                  dstLayer0: useMode5SlotA ? null : layerA,
                  dstLayer1: useMode5SlotA ? layerA : null,
                  dstMip: m,
                  bc5Normals: isBc5A,
                  enableMode5: Boolean(enableMode5),
                  uniformWeights: useUniformA,
                  tex0ColorAlpha: aWantsColorAlpha,
                  normalWeighted: bcModeA === 'normal' && !isBc5A && !useUniformA,
                },
              );
            } else {
              enc.copyTextureToTexture(
                { texture: stagedA.readyTex, mipLevel: m, origin: [0, 0, stagedA.readyLayer] },
                { texture: dstTex, mipLevel: m, origin: [0, 0, layerA] },
                [mw, mh, 1],
              );
            }
            if (isCompB) {
              const svB = stagedB.readyTex.createView({ dimension: '2d', baseArrayLayer: stagedB.readyLayer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 });
              this._encodeBcnUpload(
                enc,
                useMode5SlotB ? null : svB,
                useMode5SlotB ? svB : null,
                useMode5SlotB ? null : dstTexB,
                useMode5SlotB ? dstTexB : null,
                {
                  srcW: mw,
                  srcH: mh,
                  dstX: 0,
                  dstY: 0,
                  dstLayer0: useMode5SlotB ? null : layerB,
                  dstLayer1: useMode5SlotB ? layerB : null,
                  dstMip: m,
                  bc5Normals: isBc5B,
                  enableMode5: Boolean(enableMode5),
                  uniformWeights: useUniformB,
                  tex0ColorAlpha: bWantsColorAlpha,
                  normalWeighted: bcModeB === 'normal' && !isBc5B && !useUniformB,
                },
              );
            } else {
              enc.copyTextureToTexture(
                { texture: stagedB.readyTex, mipLevel: m, origin: [0, 0, stagedB.readyLayer] },
                { texture: dstTexB, mipLevel: m, origin: [0, 0, layerB] },
                [mw, mh, 1],
              );
            }
          }
        }

        this._flushURing();
        device.queue.submit([enc.finish()]);
        submitted = true;
        if (wait) {
          await this._raceLost(device.queue.onSubmittedWorkDone());
          this._flushDeferredDestroy();
        }
      } finally {
        const transients = [];
        if (stagedA?.uploadTex) transients.push(stagedA.uploadTex);
        if (stagedB?.uploadTex) transients.push(stagedB.uploadTex);
        if (tempWorkA) transients.push(tempWorkA);
        if (tempWorkB) transients.push(tempWorkB);
        this._retireTransientsAfterSubmit(transients, wait, submitted);
      }

      return {
        bakeMs: +(performance.now() - t0).toFixed(2),
        layers: [layerA, layerB],
        size: targetW,
        width: targetW,
        height: targetH,
        mipCount,
        format: dstFormatA,
        formatB: dstFormatB,
      };
    }, { reentrant: Boolean(_reentrant), wait });
  }

  releaseScratch() {
    this._clearNtcGridCache();
    this._destroyPool();
    this._destroyNcaPool();
    this._destroyWorkScratch();
    this._bcStage0?.destroy();
    this._bcStage1?.destroy();
    this._readStageBuf?.destroy();
    this._bcStage0 = null;
    this._bcStage1 = null;
    this._bcStageCap = 0;
    this._readStageBuf = null;
    this._readStageCap = 0;
  }

  // ---------------------------------------------------------------------------
  // Mode-Q Virtual Tile Cache Helper: Bake ONE Aproned 1032x1032 Quadrant (+Mip 1 516x516) into BC7 Pool Slot!
  // ---------------------------------------------------------------------------
  async bakeVirtualApronTile(presetInput, qx, qy, dstBc0, dstBc1, slotLayer, opts = {}) {
    this._assertNotLost();
    const isReusableDecoded = opts._cacheNtcGrid !== undefined
      ? Boolean(opts._cacheNtcGrid)
      : Boolean(presetInput && typeof presetInput === 'object' && presetInput.sections?.NTCB);
    const decoded = this._resolvePreset(presetInput);
    const virtualSize = opts.virtualSize ?? (opts.tileSize ? opts.tileSize * 4 : 4096);
    validateBakeSize(this.device, virtualSize, { min: 512, max: 4096, label: 'virtualSize' });
    const resolvedOpts = { ...opts, virtualSize, _cacheNtcGrid: isReusableDecoded };
    return this._runGuarded(async () => {
      if (decoded.sections?.NTCB) {
        return this._bakeNtcbVirtualApronTile(decoded, qx, qy, dstBc0, dstBc1, slotLayer, resolvedOpts);
      }
      if (decoded.sections?.NCAP) {
        return this._bakeNcaVirtualApronTile(decoded, qx, qy, dstBc0, dstBc1, slotLayer, resolvedOpts);
      }
      const {
        tileSize = null,
        apron = VIRTUAL_APRON,
        seedOffset = 0,
        bc5Normals = false,
      } = opts;
      const t0 = performance.now();
      await this._ensureLegacyCoreReady();
      const { detailOpts, fmt, useComp, mipOpts } = await this._prepareApronOutputEncode(dstBc0, dstBc1, opts);
      if (detailOpts.normalRange < 0.9999) await this._ensureDetailPackReady();
      const { device } = this;
      const { pData, ultraS1Flags, ultraOt3Flag } = this._uploadPreset(decoded);
      this._resetURing();

      const coreW = tileSize ?? (virtualSize >> 2);
      const apronW = coreW + 2 * apron; // 1032 (1024), 520 (512), 264 (256), 136 (128)
      const halo = HALO_PX;             // 64
      const tileW = coreW + 2 * halo;   // 1152 (or 640)
      const srcStart = halo - apron;    // 60
      const dtcwtJ = Math.max(0, Math.min(3, Math.round(pData[W.DTCWT_J])));

      const fineSchedule = buildFineCascadeSchedule(pData);
      const pool = this._getPool(tileW, dtcwtJ);
      const pre = this._runGlobalPrepasses(pData, pool, { size: virtualSize, seedOffset, ultraS1Flags });

      const tmpUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const work0 = this._createTex({ label: 's6k-virt-work0', size: [apronW, apronW, 1], mipLevelCount: 2, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
      const work1 = this._createTex({ label: 's6k-virt-work1', size: [apronW, apronW, 1], mipLevelCount: 2, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
      const rescaleTmp = detailOpts.normalRange < 0.9999
        ? this._createTex({ label: 's6k-virt-nr-tmp', size: [apronW, apronW, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch')
        : null;

      try {
        const enc = device.createCommandEncoder();
        this._encodeTileStages(
          enc, pData, pool, pre, fineSchedule,
          work0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
          work1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
          {
            size: virtualSize, tileW, outW: apronW, srcStart,
            originX: qx * coreW - halo, originY: qy * coreW - halo,
            dstOrgX: 0, dstOrgY: 0,
            seedOffset, ultraS1Flags, ultraOt3Flag,
          },
        );
        if (rescaleTmp) {
          enc.copyTextureToTexture({ texture: work1, mipLevel: 0, origin: [0, 0, 0] }, { texture: rescaleTmp, mipLevel: 0, origin: [0, 0, 0] }, [apronW, apronW, 1]);
          this._encodeRescaleNormalRange(enc, rescaleTmp, work1, apronW, detailOpts.normalRange);
        }
        const passM = enc.beginComputePass();
        this._encodeMipChainRGBA8(passM, work0, work1, 0, 0, apronW, 0, 1, mipOpts);
        passM.end();

        this._emitApronTileToPool(enc, work0, work1, dstBc0, dstBc1, slotLayer, {
          apronW, detailOpts, fmt, useComp, bc5Normals,
        });
        this._flushURing();
        device.queue.submit([enc.finish()]);
        await this._raceLost(device.queue.onSubmittedWorkDone());
        this._flushDeferredDestroy();
      } finally {
        work0.destroy();
        work1.destroy();
        rescaleTmp?.destroy();
      }
      return { bakeMs: +(performance.now() - t0).toFixed(2), apronW, slotLayer };
    });
  }

  // ---------------------------------------------------------------------------
  // B3: Direct Portable GPU ASTC 4x4 LDR Block Encoder (works on ANY WebGPU device!)
  // Runs cs_encode_astc_pair (Slang -> WGSL/SPIR-V/GLSL/HLSL) and returns raw 16-byte ASTC 4x4 blocks.
  // ---------------------------------------------------------------------------
  async encodeAstc4x4Blocks(srcRgbaOrTex, width, height = width, {
    uniformWeights = false,
    enableDualPlane = false,
    dualPlaneAlpha = false,
    anisoSignAlign = false,
  } = {}) {
    this._assertNotLost();
    validateRectDimensions(this.device, width, height, { min: 4, blockAligned: true, label: 'ASTC 4x4' });
    return this._runGuarded(async () => {
      const t0 = performance.now();
      await this._ensureAstcReady();
      const { device } = this;
      this._beginURingBatch(true);

      const isGpuTex = Boolean(srcRgbaOrTex && typeof srcRgbaOrTex === 'object' && typeof srcRgbaOrTex.createView === 'function');
      let uploadTex = null;
      let srcTex = srcRgbaOrTex;
      if (!isGpuTex) {
        const bytes = isUint8Array(srcRgbaOrTex)
          ? srcRgbaOrTex
          : (isArrayBuffer(srcRgbaOrTex)
            ? new Uint8Array(srcRgbaOrTex)
            : new Uint8Array(srcRgbaOrTex.buffer, srcRgbaOrTex.byteOffset || 0, srcRgbaOrTex.byteLength));
        if (bytes.byteLength < width * height * 4) {
          throw new S6kBakeError(`ASTC source buffer too small: ${bytes.byteLength} B < ${width * height * 4} B`);
        }
        uploadTex = this._createTex({
          label: `s6k-astc-src-${width}x${height}`,
          size: [width, height, 1],
          mipLevelCount: 1,
          format: 'rgba8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        }, 'materials-scratch');
        device.queue.writeTexture(
          { texture: uploadTex, mipLevel: 0 },
          bytes,
          { bytesPerRow: width * 4, rowsPerImage: height },
          [width, height, 1],
        );
        srcTex = uploadTex;
      }

      const blocksX = width >> 2;
      const blocksY = height >> 2;
      const { bytesPerRow, strideVec4 } = bcnRowStrideVec4(width);
      const totalStage = bytesPerRow * blocksY;
      this._ensureBcStage(totalStage);

      const useSlot1 = Boolean(enableDualPlane);
      const flags = (enableDualPlane ? 1 : 0)
        | (useSlot1 ? 4 : 8)
        | (uniformWeights ? 16 : 0)
        | ((!useSlot1 && dualPlaneAlpha) ? 32 : 0)
        | ((useSlot1 && anisoSignAlign) ? 64 : 0)
        | ((!useSlot1 && anisoSignAlign) ? 128 : 0);

      const d1A = this._dummyTex1x1A.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const d1B = this._dummyTex1x1B.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const d1R = this._dummyTex1x1R.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const sv = srcTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });

      let stage = null;
      try {
        const enc = device.createCommandEncoder();
        const pass = enc.beginComputePass();
        pass.setPipeline(this._pEncodeAstc);
        pass.setBindGroup(0, this._bg(this._mipBgl, [
          this._uRingBuf,
          useSlot1 ? d1R : sv,
          useSlot1 ? sv : d1R,
          d1A, d1B, this._bcStage0, this._bcStage1,
        ]), [this._mkBcnOff(width, height, strideVec4, flags)]);
        pass.dispatchWorkgroups(Math.ceil(blocksX / 8), Math.ceil(blocksY / 8), 1);
        pass.end();

        stage = this._createTempReadStage(totalStage);
        enc.copyBufferToBuffer(useSlot1 ? this._bcStage1 : this._bcStage0, 0, stage, 0, totalStage);
        this._flushURing();
        device.queue.submit([enc.finish()]);

        await this._raceLost(stage.mapAsync(GPUMapMode.READ, 0, totalStage));
        const mapped = new Uint8Array(stage.getMappedRange(0, totalStage));
        const tight = new Uint8Array(blocksX * blocksY * 16);
        const rowBytes = blocksX * 16;
        for (let by = 0; by < blocksY; by++) {
          tight.set(mapped.subarray(by * bytesPerRow, by * bytesPerRow + rowBytes), by * rowBytes);
        }
        stage.unmap();
        return {
          blocks: tight,
          blocksX,
          blocksY,
          width,
          height,
          encodeMs: +(performance.now() - t0).toFixed(2),
        };
      } finally {
        if (stage) {
          try { stage.unmap(); } catch {}
          stage.destroy();
        }
        uploadTex?.destroy();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Live Physical Controls Preview (Zero-Rebake Wetness / Puddles / KM Patina / Edge Wear)
  // ---------------------------------------------------------------------------
  async applyLivingPreview(src0Tex, src1Tex, size, {
    wetness = 0.0,
    patina = 0.0,
    wear = 0.0,
    roughBias = 0.0,
    coatKc = [2.6, 1.1, 3.2],
    coatSc = [0.9, 1.3, 0.7],
    coatDepth = 1.2,
  } = {}) {
    this._assertNotLost();
    validateBakeSize(this.device, size, { min: 64, label: 'size' });
    return this._runGuarded(async (owned) => {
      await this._ensureLivingReady();
      const { device } = this;
      this._resetURing();
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const out0 = this._createTex({ label: 's6k-live0', size: [size, size, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
      const out1 = this._createTex({ label: 's6k-live1', size: [size, size, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
      owned.push(out0, out1);

      const lp = new Float32Array(32);
      lp.set([
        wetness, patina, wear, roughBias,
        coatKc[0], coatKc[1], coatKc[2], coatDepth,
        coatSc[0], coatSc[1], coatSc[2], 0.5,
        0.5, 0.5, 0.5, 0.0,
      ], 0);
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pLivingPreview);
      pass.setBindGroup(0, this._bg(this._liveBgl, [
        this._uRingBuf,
        src0Tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        src1Tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        out0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        out1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
      ]), [this._pushUniform(lp)]);
      pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8), 1);
      pass.end();
      this._flushURing();
      device.queue.submit([enc.finish()]);
      await this._raceLost(device.queue.onSubmittedWorkDone());
      const srcConv0 = this._getTexConventions(src0Tex, 0);
      const srcConv1 = this._getTexConventions(src1Tex, 0);
      if (srcConv0 || srcConv1) {
        const inherited = {
          linearAlbedoMips: srcConv0?.linearAlbedoMips ?? srcConv1?.linearAlbedoMips ?? false,
          normalRange: srcConv1?.normalRange ?? srcConv0?.normalRange ?? 1.0,
        };
        this._recordTexConventions(out0, 0, inherited);
        this._recordTexConventions(out1, 0, inherited);
      }
      return {
        tex0: out0,
        tex1: out1,
        readRGBA8: (which) => this.readTextureMipRGBA8(which === 1 ? out1 : out0, 0, size, 0),
        destroy: () => { out0.destroy(); out1.destroy(); },
      };
    });
  }

  // ---------------------------------------------------------------------------
  // B5: Height-Modulated Variance-Preserving Stochastic Hexagonal Anti-Repetition
  // Synthesizes a non-repeating wall/tile (arbitrary outW x outH) from any Tier 1/2/3 PBR texture pair!
  // ---------------------------------------------------------------------------
  async applyAntiRepeat(src0Tex, src1Tex, opts = {}) {
    const {
      outW = src0Tex.width,
      outH = src0Tex.height,
      seed = 42,
      tileOffset = [0, 0],
      meanAlb = null,
      meanAlbLin = [0.25, 0.25, 0.25],
      meanRough = 0.65,
      contrastPreserve = 0.85,
      flowTex = null,
      flowStrength = 1.0,
      normalRange = 1.0,
      linearAlbedoMips = false,
      linearAlbedo = linearAlbedoMips,
      heightSharpen = 0.85,
    } = opts;
    this._assertNotLost();
    validateRectDimensions(this.device, outW, outH, { min: 64, label: 'antiRepeat' });
    const { rot, scale, uvRepeat, wrapPeriod, tileOffset: canonTileOff, useFlowKernel } = resolveAntiRepeatParams(opts);
    const clampedNr = normalizeNormalRange(normalRange);
    const useLinearAlb = Boolean(linearAlbedo);
    const mAlb = meanAlb ?? (useLinearAlb ? [0.5, 0.5, 0.5] : meanAlbLin);

    return this._runGuarded(async (owned) => {
      const t0 = performance.now();
      if (useFlowKernel) await this._ensureLivingFlowReady();
      else await this._ensureLivingReady();
      const { device } = this;
      this._resetURing();

      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const out0 = this._createTex({ label: `s6k-ar0-${outW}x${outH}`, size: [outW, outH, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
      const out1 = this._createTex({ label: `s6k-ar1-${outW}x${outH}`, size: [outW, outH, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
      owned.push(out0, out1);

      let flowRes = null;
      const flowMaxTurnOverride = validateFlowMaxTurn(opts.flowMaxTurn);
      try {
        if (useFlowKernel) {
          flowRes = this._uploadFlowTexture(flowTex);
        }

        const nrParam = clampedNr < 0.9999 ? clampedNr : 0.0;
        const uAb = new ArrayBuffer(128);
        const u = new Float32Array(uAb);
        const u32 = new Uint32Array(uAb);
        u.set([outW, outH, src0Tex.width, src0Tex.height], 0);
        u.set([scale, 0, canonTileOff[0] || 0, canonTileOff[1] || 0], 4);
        u32[5] = seed >>> 0;
        u.set([mAlb[0], mAlb[1], mAlb[2], contrastPreserve], 8);
        u.set([meanRough, rot.code, wrapPeriod, heightSharpen], 12);
        u.set([uvRepeat, nrParam, flowStrength, useLinearAlb ? 1.0 : 0.0], 16);
        if (flowRes) {
          const mtU = flowMaxTurnOverride !== null ? Math.max(FLOW_FLAT_TURN_SENTINEL, flowMaxTurnOverride[0]) : (flowRes.maxTurnU ?? 0);
          const mtV = flowMaxTurnOverride !== null ? Math.max(FLOW_FLAT_TURN_SENTINEL, flowMaxTurnOverride[1]) : (flowRes.maxTurnV ?? 0);
          u.set([flowRes.width, flowRes.height, mtU, mtV], 20);
        }

        const enc = device.createCommandEncoder();
        const pass = enc.beginComputePass();
        if (useFlowKernel) {
          pass.setPipeline(this._pAntiRepeatFlow);
          pass.setBindGroup(0, this._bgEntries(this._liveFlowBgl, [
            [0, this._uRingBuf],
            [1, src0Tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [2, src1Tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [3, out0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [4, out1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [5, flowRes.tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [6, this._wrapSampler],
          ]), [this._pushUniform(uAb)]);
        } else {
          pass.setPipeline(this._pAntiRepeat);
          pass.setBindGroup(0, this._bgEntries(this._arBlendBgl, [
            [0, this._uRingBuf],
            [1, src0Tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [2, src1Tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [3, out0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [4, out1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })],
            [6, this._wrapSampler],
          ]), [this._pushUniform(uAb)]);
        }
        pass.dispatchWorkgroups(Math.ceil(outW / 8), Math.ceil(outH / 8), 1);
        pass.end();
        this._flushURing();
        device.queue.submit([enc.finish()]);
        await this._raceLost(device.queue.onSubmittedWorkDone());
      } finally {
        this._retireTransient(flowRes?.transient, true);
      }
      this._recordTexConventions(out0, 0, { linearAlbedoMips: useLinearAlb, normalRange: clampedNr });
      this._recordTexConventions(out1, 0, { linearAlbedoMips: useLinearAlb, normalRange: clampedNr });
      return {
        tex0: out0,
        tex1: out1,
        width: outW,
        height: outH,
        rotateMode: rot.mode,
        normalRange: clampedNr,
        bakeMs: +(performance.now() - t0).toFixed(2),
        readRGBA8: (which) => this.readTextureMipRGBA8(which === 1 ? out1 : out0, 0, outW, 0, outH),
        destroy: () => { out0.destroy(); out1.destroy(); },
      };
    });
  }

  // ---------------------------------------------------------------------------
  // B6: Localized 32x32 Dirty-Tile Surface Spot Edit (footprint / tyre rut / puddle)
  // Modifies ONLY the touched 32x32 texel tiles in-place on live RGBA8, BC7, OR ASTC 4x4 textures!
  // Zero full-texture copy, zero full-texture rebake, exact 0 untouched pixels outside dirtyRect!
  // ---------------------------------------------------------------------------
  async applySurfaceEdit(tex0, tex1, edit = {}, {
    layer = 0,
    wait = true,
    normalRange = undefined,
    linearAlbedoMips = undefined,
  } = {}) {
    this._assertNotLost();
    if (!tex0 || !tex1) throw new S6kBakeError('applySurfaceEdit requires both tex0 and tex1 GPUTextures');
    const texW = tex0.width;
    const texH = tex0.height;
    if (tex1.width !== texW || tex1.height !== texH) {
      throw new S6kSizeError(`applySurfaceEdit texture mismatch: tex0=${texW}x${texH} vs tex1=${tex1.width}x${tex1.height}`);
    }
    validateRectDimensions(this.device, texW, texH, { min: 32, label: 'applySurfaceEdit' });
    const conv0 = this._getTexConventions(tex0, layer);
    const conv1 = this._getTexConventions(tex1, layer);
    const resolvedNormalRange = normalRange !== undefined
      ? normalRange
      : (edit.normalRange !== undefined
        ? edit.normalRange
        : (conv1?.normalRange ?? conv0?.normalRange ?? 1.0));
    const resolvedLinearAlbedoMips = linearAlbedoMips !== undefined
      ? linearAlbedoMips
      : (edit.linearAlbedoMips !== undefined
        ? edit.linearAlbedoMips
        : (conv0?.linearAlbedoMips ?? conv1?.linearAlbedoMips ?? false));
    const clampedNr = normalizeNormalRange(resolvedNormalRange);
    const nrParam = clampedNr < 0.9999 ? clampedNr : 0.0;
    const nrBits = clampedNr < 0.9999 ? float32ToU32Bits(clampedNr) : 0;
    const linAlb = Boolean(resolvedLinearAlbedoMips);

    return this._runGuarded(async () => {
      const t0 = performance.now();
      await this._ensureLivingReady();
      const fmt0 = tex0.format || 'rgba8unorm';
      const fmt1 = tex1.format || 'rgba8unorm';
      const isComp0 = isCompressedGpuFormat(fmt0);
      const isComp1 = isCompressedGpuFormat(fmt1);
      if (isAstcGpuFormat(fmt0) || isAstcGpuFormat(fmt1)) await this._ensureAstcReady();
      const { device } = this;

      const normalized = Boolean(edit.normalized);
      const radius = Math.max(1.0, normalized ? (edit.radius ?? 0.05) * Math.min(texW, texH) : (edit.radius ?? 24));
      const heightDelta = edit.heightDelta ?? -0.30;
      const wetness = edit.wetness ?? 0.0;
      const patina = edit.patina ?? 0.0;
      const wear = edit.wear ?? 0.0;
      const rimStrength = edit.rimStrength ?? 0.25;
      const normalStrength = edit.normalStrength ?? 1.0;
      const wrap = edit.wrap !== undefined ? Boolean(edit.wrap) : false;
      const coatKc = edit.coatKc ?? [2.6, 1.1, 3.2];
      const coatSc = edit.coatSc ?? [0.9, 1.3, 0.7];
      const coatDepth = edit.coatDepth ?? 1.2;
      const roughBias = edit.roughBias ?? 0.0;

      // Compute exact touched pixel bounding box(es) snapped to 32x32 texel tiles.
      // When wrap === true, each axis splits into 1 or 2 strictly disjoint wrapped
      // intervals inside [0, dim) (up to 4 local rects for a corner stamp, zero double-edits).
      const TILE = 32;
      const margin = Math.ceil(radius * 1.42) + 2;
      const segments = buildSpotEditSegments(edit, texW, texH, margin, TILE, wrap);
      const totalTilesX = Math.ceil(texW / TILE);
      const totalTilesY = Math.ceil(texH / TILE);
      const totalTiles = totalTilesX * totalTilesY;
      const mips0 = Math.max(1, tex0.mipLevelCount || 1);
      const mips1 = Math.max(1, tex1.mipLevelCount || 1);
      const maxMips = Math.max(mips0, mips1);

      if (segments.length === 0) {
        return {
          editMs: +(performance.now() - t0).toFixed(2),
          dirtyRect: { x: 0, y: 0, width: 0, height: 0 },
          dirtyRects: [],
          dirtyTiles: 0,
          totalTiles,
          touchedFraction: 0,
          updatedMips: 0,
        };
      }

      const useMultiSeg = segments.length > 1;
      if (useMultiSeg) await this._ensureSpotMultiReady();

      // Build strictly disjoint mip-0 dirty rects (single pass for 1 segment, tile-run merged for >1 segments
      // so overlapping joins evaluate once against original untouched texels with exact min capsule distance!).
      let dirtyRects;
      let dirtyTiles = 0;
      let touchedPixels = 0;
      if (!useMultiSeg) {
        dirtyRects = segments[0].rects;
        for (const r of dirtyRects) {
          dirtyTiles += Math.ceil(r.width / TILE) * Math.ceil(r.height / TILE);
          touchedPixels += r.width * r.height;
        }
      } else {
        const allRects = [];
        for (const seg of segments) {
          for (const r of seg.rects) allRects.push(r);
        }
        const merged = mergeDirtyRectsTileRuns(allRects, texW, texH, TILE);
        dirtyRects = merged.rects;
        dirtyTiles = merged.dirtyTiles;
        touchedPixels = merged.touchedPixels;
      }

      // Pre-compute localized dirty rects for mips 1 .. maxMips - 1 (D1)
      const mipRectLevels = [dirtyRects];
      if (maxMips > 1) {
        let cur = dirtyRects;
        for (let m = 1; m < maxMips; m++) {
          const dstW = Math.max(1, texW >> m);
          const dstH = Math.max(1, texH >> m);
          const alignX = (isComp0 || isComp1) && dstW >= 4 ? 4 : 1;
          const alignY = (isComp0 || isComp1) && dstH >= 4 ? 4 : 1;
          cur = projectDirtyRectsToMip(cur, dstW, dstH, alignX, alignY);
          mipRectLevels.push(cur);
        }
      }

      const spotUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC;
      const transients = [];
      let submitted = false;

      try {
        if (isComp0 || isComp1) {
          let maxBcBytes = 0;
          for (const levelRects of mipRectLevels) {
            for (const r of levelRects) {
              const blocksX = Math.max(1, (r.width + 3) >> 2);
              const blocksY = Math.max(1, (r.height + 3) >> 2);
              const physW = blocksX << 2;
              const { bytesPerRow } = bcnRowStrideVec4(physW);
              const needed = bytesPerRow * blocksY;
              if (needed > maxBcBytes) maxBcBytes = needed;
            }
          }
          if (maxBcBytes > 0) this._ensureBcStage(maxBcBytes);
        }

        this._beginURingBatch(wait);
        const enc = device.createCommandEncoder();
        const inView0 = tex0.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });
        const inView1 = tex1.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });

        const u = new Float32Array(32);
        u.set([radius, heightDelta, wetness, patina], 4);
        u.set([wear, rimStrength, normalStrength, 0.0], 8);
        u.set([texW, texH, wrap ? 1.0 : 0.0, nrParam], 16);
        u.set([coatKc[0], coatKc[1], coatKc[2], coatDepth], 20);
        u.set([coatSc[0], coatSc[1], coatSc[2], roughBias], 24);
        u.set([linAlb ? 1.0 : 0.0, 0.0, 0.0, 0.0], 28);

        let segBuf = null;
        if (useMultiSeg) {
          const segData = new Float32Array(segments.length * 4);
          for (let k = 0; k < segments.length; k++) {
            const s = segments[k];
            segData.set([s.ax, s.ay, s.bx, s.by], k * 4);
          }
          segBuf = this._createBuf({
            label: `s6k-spot-segs-${segments.length}`,
            size: Math.max(16, segData.byteLength),
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
          }, 'materials-scratch');
          transients.push(segBuf);
          device.queue.writeBuffer(segBuf, 0, segData);
          u.set([segments.length, 0.0, 0.0, 0.0], 0);
          u[11] = 1.0;
        } else {
          const seg = segments[0];
          u.set([seg.ax, seg.ay, seg.bx, seg.by], 0);
          u[11] = seg.isCapsule ? 1.0 : 0.0;
        }

        // Phase 1 (mip 0): dispatch cs_spot_edit / cs_spot_edit_multi strictly over every disjoint dirty rect
        // while tex0/tex1 remain read-only across the entire edit.
        const rectScratch = [];
        for (const r of dirtyRects) {
          const spotOut0 = this._createTex({ label: `s6k-spot0-${r.width}x${r.height}`, size: [r.width, r.height, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: spotUsage }, 'materials-scratch');
          const spotOut1 = this._createTex({ label: `s6k-spot1-${r.width}x${r.height}`, size: [r.width, r.height, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: spotUsage }, 'materials-scratch');
          transients.push(spotOut0, spotOut1);
          rectScratch.push({ r, spotOut0, spotOut1 });

          u.set([r.x, r.y, r.width, r.height], 12);
          const pass = enc.beginComputePass();
          if (useMultiSeg) {
            pass.setPipeline(this._pSpotEditMulti);
            pass.setBindGroup(0, this._bg(this._spotMultiBgl, [
              this._uRingBuf,
              inView0,
              inView1,
              spotOut0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
              spotOut1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
              segBuf,
            ]), [this._pushUniform(u)]);
          } else {
            pass.setPipeline(this._pSpotEdit);
            pass.setBindGroup(0, this._bg(this._liveBgl, [
              this._uRingBuf,
              inView0,
              inView1,
              spotOut0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
              spotOut1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
            ]), [this._pushUniform(u)]);
          }
          pass.dispatchWorkgroups(Math.ceil(r.width / 8), Math.ceil(r.height / 8), 1);
          pass.end();
        }

        // Phase 2 (mip 0): copy back or BC7/BC5/ASTC re-encode every disjoint dirty rect in place.
        for (const { r, spotOut0, spotOut1 } of rectScratch) {
          if (isComp0 || isComp1) {
            const sv0 = isComp0 ? spotOut0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) : null;
            const sv1 = isComp1 ? spotOut1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) : null;
            this._encodeBcnUpload(enc, sv0, sv1, isComp0 ? tex0 : null, isComp1 ? tex1 : null, {
              srcW: r.width, srcH: r.height, dstX: r.x, dstY: r.y,
              dstLayer0: isComp0 ? layer : null,
              dstLayer1: isComp1 ? layer : null,
              dstMip: 0,
              bc5Normals: fmt1 === 'bc5-rg-unorm',
              normalWeighted: fmt1 !== 'bc5-rg-unorm',
            });
          }
          if (!isComp0) {
            enc.copyTextureToTexture(
              { texture: spotOut0, mipLevel: 0, origin: [0, 0, 0] },
              { texture: tex0, mipLevel: 0, origin: [r.x, r.y, layer] },
              [r.width, r.height, 1],
            );
          }
          if (!isComp1) {
            enc.copyTextureToTexture(
              { texture: spotOut1, mipLevel: 0, origin: [0, 0, 0] },
              { texture: tex1, mipLevel: 0, origin: [r.x, r.y, layer] },
              [r.width, r.height, 1],
            );
          }
        }

        // Phase 3 (D1): localized mip cascade across mips 1 .. maxMips - 1 touching ONLY the dirty mip rectangles!
        for (let m = 1; m < maxMips; m++) {
          const levelRects = mipRectLevels[m];
          if (!levelRects || levelRects.length === 0) continue;
          const srcMipW = Math.max(1, texW >> (m - 1));
          const srcMipH = Math.max(1, texH >> (m - 1));
          const write0 = m < mips0;
          const write1 = m < mips1;
          const srcView0 = tex0.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: Math.min(m - 1, mips0 - 1), mipLevelCount: 1 });
          const srcView1 = tex1.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: Math.min(m - 1, mips1 - 1), mipLevelCount: 1 });

          const mipScratch = [];
          for (const mr of levelRects) {
            const mipOut0 = this._createTex({ label: `s6k-spot-m${m}-0-${mr.width}x${mr.height}`, size: [mr.width, mr.height, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: spotUsage }, 'materials-scratch');
            const mipOut1 = this._createTex({ label: `s6k-spot-m${m}-1-${mr.width}x${mr.height}`, size: [mr.width, mr.height, 1], mipLevelCount: 1, format: 'rgba8unorm', usage: spotUsage }, 'materials-scratch');
            transients.push(mipOut0, mipOut1);
            mipScratch.push({ mr, mipOut0, mipOut1 });

            const uMip = new Uint32Array([mr.width, mr.height, mr.x * 2, mr.y * 2, srcMipW, srcMipH, linAlb ? 1 : 0, nrBits]);
            const passM = enc.beginComputePass();
            passM.setPipeline(this._pSpotMipSubrect);
            passM.setBindGroup(0, this._bg(this._liveBgl, [
              this._uRingBuf,
              srcView0,
              srcView1,
              mipOut0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
              mipOut1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
            ]), [this._pushUniform(uMip)]);
            passM.dispatchWorkgroups(Math.ceil(mr.width / 8), Math.ceil(mr.height / 8), 1);
            passM.end();
          }

          for (const { mr, mipOut0, mipOut1 } of mipScratch) {
            const compWrite0 = write0 && isComp0;
            const compWrite1 = write1 && isComp1;
            if (compWrite0 || compWrite1) {
              const sv0 = compWrite0 ? mipOut0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) : null;
              const sv1 = compWrite1 ? mipOut1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) : null;
              this._encodeBcnUpload(enc, sv0, sv1, compWrite0 ? tex0 : null, compWrite1 ? tex1 : null, {
                srcW: mr.width, srcH: mr.height, dstX: mr.x, dstY: mr.y,
                dstLayer0: compWrite0 ? layer : null,
                dstLayer1: compWrite1 ? layer : null,
                dstMip: m,
                bc5Normals: fmt1 === 'bc5-rg-unorm',
                normalWeighted: fmt1 !== 'bc5-rg-unorm',
              });
            }
            if (write0 && !isComp0) {
              enc.copyTextureToTexture(
                { texture: mipOut0, mipLevel: 0, origin: [0, 0, 0] },
                { texture: tex0, mipLevel: m, origin: [mr.x, mr.y, layer] },
                [mr.width, mr.height, 1],
              );
            }
            if (write1 && !isComp1) {
              enc.copyTextureToTexture(
                { texture: mipOut1, mipLevel: 0, origin: [0, 0, 0] },
                { texture: tex1, mipLevel: m, origin: [mr.x, mr.y, layer] },
                [mr.width, mr.height, 1],
              );
            }
          }
        }

        this._flushURing();
        device.queue.submit([enc.finish()]);
        submitted = true;
        if (wait) {
          await this._raceLost(device.queue.onSubmittedWorkDone());
        }
      } finally {
        this._retireTransientsAfterSubmit(transients, wait, submitted);
      }

      const clampedPixels = Math.min(texW * texH, touchedPixels);
      return {
        editMs: +(performance.now() - t0).toFixed(2),
        dirtyRect: dirtyRects[0],
        dirtyRects,
        dirtyTiles,
        totalTiles,
        touchedFraction: +(clampedPixels / (texW * texH)).toFixed(6),
        updatedMips: maxMips,
      };
    }, { wait });
  }

  // ---------------------------------------------------------------------------
  // Readback & Math Diagnostics (D2: dedicated per-read staging buffers; D18: non-square height)
  // ---------------------------------------------------------------------------
  async _readBufferF32(buf, byteLen = buf.size) {
    this._assertNotLost();
    const stage = this._createTempReadStage(byteLen);
    try {
      const enc = this.device.createCommandEncoder();
      enc.copyBufferToBuffer(buf, 0, stage, 0, byteLen);
      this.device.queue.submit([enc.finish()]);
      await this._raceLost(stage.mapAsync(GPUMapMode.READ, 0, byteLen));
      const out = new Float32Array(stage.getMappedRange(0, byteLen).slice(0));
      stage.unmap();
      return out;
    } finally {
      try { stage.unmap(); } catch {}
      stage.destroy();
    }
  }

  async readTextureMipRGBA8(texture, mip, w, layer = 0, h = w) {
    this._assertNotLost();
    const prevStage = this._activeStage;
    this._activeStage = `readback(rgba8:mip=${mip},layer=${layer},${w}x${h})`;
    const bpr = Math.ceil((w * 4) / 256) * 256;
    const total = bpr * h;
    const stage = this._createTempReadStage(total);
    try {
      const enc = this.device.createCommandEncoder();
      enc.copyTextureToBuffer(
        { texture, mipLevel: mip, origin: [0, 0, layer] },
        { buffer: stage, bytesPerRow: bpr, rowsPerImage: h },
        [w, h, 1],
      );
      this.device.queue.submit([enc.finish()]);
      await this._raceLost(stage.mapAsync(GPUMapMode.READ, 0, total));
      const mapped = new Uint8Array(stage.getMappedRange(0, total));
      const tight = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        tight.set(mapped.subarray(y * bpr, y * bpr + w * 4), y * w * 4);
      }
      stage.unmap();
      return tight;
    } finally {
      this._activeStage = prevStage;
      try { stage.unmap(); } catch {}
      stage.destroy();
    }
  }

  async readTextureMipRaw(texture, mip, w, layer = 0, isBC = false, h = w) {
    this._assertNotLost();
    if (!isBC) {
      const bpp = uncompressedFormatBpp(texture?.format);
      if (bpp === 4 && (!texture?.format || texture.format === 'rgba8unorm')) {
        return this.readTextureMipRGBA8(texture, mip, w, layer, h);
      }
      const prevStage = this._activeStage;
      this._activeStage = `readback(raw:mip=${mip},layer=${layer},${w}x${h})`;
      const rowBytes = w * bpp;
      const bpr = Math.ceil(rowBytes / 256) * 256;
      const total = bpr * h;
      const stage = this._createTempReadStage(total);
      try {
        const enc = this.device.createCommandEncoder();
        enc.copyTextureToBuffer(
          { texture, mipLevel: mip, origin: [0, 0, layer] },
          { buffer: stage, bytesPerRow: bpr, rowsPerImage: h },
          [w, h, 1],
        );
        this.device.queue.submit([enc.finish()]);
        await this._raceLost(stage.mapAsync(GPUMapMode.READ, 0, total));
        const mapped = new Uint8Array(stage.getMappedRange(0, total));
        const tight = new Uint8Array(rowBytes * h);
        for (let y = 0; y < h; y++) {
          tight.set(mapped.subarray(y * bpr, y * bpr + rowBytes), y * rowBytes);
        }
        stage.unmap();
        return tight;
      } finally {
        this._activeStage = prevStage;
        try { stage.unmap(); } catch {}
        stage.destroy();
      }
    }
    const prevStage = this._activeStage;
    this._activeStage = `readback(bc:mip=${mip},layer=${layer},${w}x${h})`;
    const blocksX = Math.max(1, (w + 3) >> 2);
    const blocksY = Math.max(1, (h + 3) >> 2);
    const physW = blocksX << 2;
    const physH = blocksY << 2;
    const bpr = Math.ceil((blocksX * 16) / 256) * 256;
    const total = bpr * blocksY;
    const stage = this._createTempReadStage(total);
    try {
      const enc = this.device.createCommandEncoder();
      enc.copyTextureToBuffer(
        { texture, mipLevel: mip, origin: [0, 0, layer] },
        { buffer: stage, bytesPerRow: bpr, rowsPerImage: blocksY },
        [physW, physH, 1],
      );
      this.device.queue.submit([enc.finish()]);
      await this._raceLost(stage.mapAsync(GPUMapMode.READ, 0, total));
      const mapped = new Uint8Array(stage.getMappedRange(0, total));
      const tight = new Uint8Array(blocksX * blocksY * 16);
      const rowBytes = blocksX * 16;
      for (let y = 0; y < blocksY; y++) {
        tight.set(mapped.subarray(y * bpr, y * bpr + rowBytes), y * rowBytes);
      }
      stage.unmap();
      return tight;
    } finally {
      this._activeStage = prevStage;
      try { stage.unmap(); } catch {}
      stage.destroy();
    }
  }

  async verifyWaveletImpulse(size = 256, levels = 3) {
    await this._ensureLegacyCoreReady();
    const { device } = this;
    this._resetURing();
    const len = size * size;
    const srcCpu = new Float32Array(len);
    srcCpu[(size >> 1) * size + (size >> 1)] = 1.0;

    const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const bufs = [];
    const mk = (bytes) => { const b = this._createBuf({ size: bytes, usage: S }, 'materials-scratch'); bufs.push(b); return b; };
    const srcBuf = mk(len * 4);
    const recBuf = mk(len * 4);
    const tmpLo = mk((len >> 1) * 4);
    const tmpHi = mk((len >> 1) * 4);
    const llBufs = [];
    const bandBufs = [];
    for (let j = 1; j <= levels; j++) {
      const wj = size >> j;
      llBufs.push(mk(4 * wj * wj * 4));
      bandBufs.push(mk(12 * wj * wj * 4));
    }
    device.queue.writeBuffer(srcBuf, 0, srcCpu);

    try {
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      for (let j = 1; j <= levels; j++) {
        this._encodeDtcwtLevelFwd(pass, size >> (j - 1), j, j === 1 ? srcBuf : llBufs[j - 2], tmpLo, tmpHi, llBufs[j - 1], bandBufs[j - 1], j === 1 ? 0.5 : 1.0);
      }
      for (let j = levels; j >= 1; j--) {
        this._encodeDtcwtLevelInv(pass, size >> (j - 1), j, llBufs[j - 1], bandBufs[j - 1], tmpLo, tmpHi, j === 1 ? recBuf : llBufs[j - 2], j === 1);
      }
      pass.end();
      this._flushURing();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();

      const rec = await this._readBufferF32(recBuf, len * 4);
      let maxAbsErr = 0;
      let eRec = 0;
      for (let i = 0; i < len; i++) {
        maxAbsErr = Math.max(maxAbsErr, Math.abs(rec[i] - srcCpu[i]));
        eRec += rec[i] * rec[i];
      }
      return {
        size,
        levels,
        maxAbsErr,
        energyRatio: eRec,
        passed: maxAbsErr < 1e-6 && Math.abs(eRec - 1.0) < 1e-4,
      };
    } finally {
      for (const b of bufs) b.destroy();
    }
  }

  async verifyCavityEndpoints() {
    await this._ensureLegacyCoreReady();
    const { device } = this;
    this._resetURing();
    const cases = [];
    const rhos = [[0, 0, 0], [0.2, 0.5, 0.8], [1, 1, 1], [0, 1, 1], [0.95, 0.3, 0.1]];
    const vs = [0.0, 1e-8, 1e-5, 0.05, 0.5, 1.0];
    const betas = [0.0, 0.75, 0.98];
    for (const rho of rhos) {
      for (const v of vs) {
        for (const beta of betas) {
          if (cases.length < 128) cases.push({ rho, v, beta });
        }
      }
    }
    const inCpu = new Float32Array(128 * 8);
    for (let i = 0; i < cases.length; i++) {
      inCpu.set([...cases[i].rho, cases[i].v, cases[i].beta, 0, 0, 0], i * 8);
    }
    const inBuf = this._createBuf({ size: inCpu.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }, 'materials-scratch');
    const outBuf = this._createBuf({ size: 128 * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }, 'materials-scratch');
    device.queue.writeBuffer(inBuf, 0, inCpu);
    try {
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pDiagCavity);
      pass.setBindGroup(0, this._bg(this._s1Bgl, [
        this._presetBuf, this._uRingBuf, inBuf, outBuf, this._dummyStorageW0, this._dummyStorageW1, this._dummyStorageW2,
      ]), [this._pushUniform(new Uint32Array(8))]);
      pass.dispatchWorkgroups(2, 1, 1);
      pass.end();
      this._flushURing();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();

      const out = await this._readBufferF32(outBuf, 128 * 16);
      let violations = 0;
      for (let i = 0; i < cases.length; i++) {
        const { rho, v } = cases[i];
        const a0 = out[i * 4 + 0], a1 = out[i * 4 + 1], a2 = out[i * 4 + 2], ao = out[i * 4 + 3];
        if (!Number.isFinite(a0) || !Number.isFinite(a1) || !Number.isFinite(a2) || !Number.isFinite(ao)) violations++;
        if (ao < v - 1e-6 || ao > 1.0 + 1e-6) violations++;
        if (v === 0.0 && (Math.abs(ao) > 1e-6 || Math.abs(a0 - rho[0]) > 1e-5)) violations++;
        if (a0 > rho[0] + 1e-5 || a1 > rho[1] + 1e-5 || a2 > rho[2] + 1e-5) violations++;
      }
      return { tested: cases.length, violations, passed: violations === 0 };
    } finally {
      inBuf.destroy();
      outBuf.destroy();
    }
  }

  async verifyGradWrap(presetInput, { size = 4096 } = {}) {
    await this._ensureLegacyCoreReady();
    const { device } = this;
    const decoded = this._resolvePreset(presetInput);
    this._uploadPreset(decoded);
    this._resetURing();

    const outBuf = this._createBuf({ size: 1024 * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }, 'materials-scratch');
    try {
      const ab = new ArrayBuffer(32);
      new Int32Array(ab, 0, 4).set([0, 0, 1024, size]);
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(this._pDiagGradWrap);
      pass.setBindGroup(0, this._bg(this._s1Bgl, [
        this._presetBuf, this._uRingBuf, this._ultraStage1Buf, outBuf, this._dummyStorageW0, this._dummyStorageW1, this._dummyStorageW2,
      ]), [this._pushUniform(ab)]);
      pass.dispatchWorkgroups(16, 1, 1);
      pass.end();
      this._flushURing();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();

      const out = await this._readBufferF32(outBuf, 1024 * 32);
      let maxWrapErrU = 0, maxWrapErrV = 0, maxWrapErrUV = 0, maxEdgeErr = 0, maxGradErr = 0, nonFinite = 0;
      for (let i = 0; i < 1024; i++) {
        for (let c = 0; c < 8; c++) if (!Number.isFinite(out[i * 8 + c])) nonFinite++;
        maxWrapErrU  = Math.max(maxWrapErrU,  out[i * 8 + 0]);
        maxWrapErrV  = Math.max(maxWrapErrV,  out[i * 8 + 1]);
        maxWrapErrUV = Math.max(maxWrapErrUV, out[i * 8 + 2]);
        maxEdgeErr   = Math.max(maxEdgeErr,   out[i * 8 + 3]);
        maxGradErr   = Math.max(maxGradErr,   out[i * 8 + 4]);
      }
      return {
        nonFinite,
        maxWrapErrU,
        maxWrapErrV,
        maxWrapErrUV,
        maxEdgeErr,
        maxGradErr,
        passed: nonFinite === 0 && maxWrapErrU < 1e-4 && maxWrapErrV < 1e-4 && maxWrapErrUV < 1e-4,
      };
    } finally {
      outBuf.destroy();
    }
  }

  dispose() {
    this._disposed = true;
    this._destroyAllInternalResources();
  }
}
