#!/usr/bin/env node
// Synth-6K v7.1.1 Cross-Language Golden Vector Generator (tools/generate-golden-v71.mjs)
// Generates `test/fixtures/golden_v71.json` containing deterministic CRC32C + SHA-256
// verification vectors shared across JS (`test/v711-hardening.test.mjs`) and zero-dep C11
// (`native/tests/test_codec.c`):
//   1. `meso`: RAW + LZ4 embedded synthetic .s6k containers + real shipped MIT skin/textile packs
//   2. `ntcbGridParity`: 3-way lossless rANS32 / LZ4_GRIDS / RAW_GRIDS parity across Q3..Q6 & v5 ext
//   3. `shaderV71`: Live Dawn WebGPU vectors for M01 (Toksvig low roughness), M09 (low hexScale
//      seamless X/Y on blend & flow), M12 (fractional flowStrength=0.5 path-lifted angle), and
//      C5 (chainlink_fence 512^2 cutout tie-break across mips 0..6 in RGBA8 & BC7).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { crc32c, decodeS6k, encodeS6k } from '../src/s6k-codec.js';
import {
  CORE_WORDS,
  S6K_CHANNEL_MASK,
  S6K_MESO_CODEC,
  S6K_PROFILE,
  S6K_SDK_VERSION,
} from '../src/s6k-schema.js';
import { repackS6kBytes } from './s6k-repack.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(ROOT, 'test', 'fixtures', 'golden_v71.json');

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function crc32cHex(bytes) {
  return (crc32c(bytes, 0, bytes.byteLength) >>> 0).toString(16).padStart(8, '0');
}

function typedViewU8(view) {
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

function toBase64(bytes) {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

function bytesEqual(a, b) {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function cornerRgba4(rgba, w, h) {
  const coords = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
  ];
  return coords.map(([x, y]) => {
    const o = (y * w + x) * 4;
    return [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]];
  });
}

function makeMinimalMesoContainer({ slug, seed, width, height, tileMm, normalRange, payloadCodec, rgba }) {
  const coreF32 = new Float32Array(CORE_WORDS);
  coreF32[0] = 0.5;
  coreF32[1] = 0.5;
  coreF32[2] = 0.5;
  coreF32[3] = 0.5;

  return encodeS6k({
    slug,
    profile: S6K_PROFILE.BLUEPRINT_160K,
    seed,
    coreF32,
    extraSections: {
      MESO: {
        mesoTileMm: tileMm,
        mesoNormalRange: normalRange,
        width,
        height,
        payloadCodec,
        rgba,
      },
    },
  });
}

function makeSyntheticNtcbContainer({
  slug,
  seed,
  W0,
  H0,
  W1,
  H1,
  bits0,
  bits1,
  channelMask = 0,
  alphaMeta = null,
  emissiveHdr = null,
  outMean = null,
  outStd = null,
  zeroWeights = false,
}) {
  const coreF32 = new Float32Array(CORE_WORDS);
  for (let i = 0; i < 16; i++) coreF32[i] = ((i + 1) * 0.03125);

  const qMax0 = (1 << bits0) - 1;
  const qMax1 = (1 << bits1) - 1;
  const g0_q = new Uint8Array(16 * W0 * H0);
  const g1_q = new Uint8Array(8 * W1 * H1);
  if (!zeroWeights) {
    for (let i = 0; i < g0_q.length; i++) {
      // Mix repeating blocks and varying patterns so LZ4 + rANS32 both exercise rich codepaths
      const block = (i >> 4) & 3;
      g0_q[i] = block === 0
        ? ((seed + (i >> 6)) % (qMax0 + 1))
        : ((i * 13 + (i >> 5) * 7 + seed) % (qMax0 + 1));
    }
    for (let i = 0; i < g1_q.length; i++) {
      const block = (i >> 3) & 3;
      g1_q[i] = block === 1
        ? ((seed + (i >> 5)) % (qMax1 + 1))
        : ((i * 17 + (i >> 4) * 5 + seed) % (qMax1 + 1));
    }
  }

  const w0_q = new Int8Array(64 * 56);
  const w1_q = new Int8Array(64 * 64);
  const w2_q = new Int8Array(16 * 64);
  if (!zeroWeights) {
    for (let i = 0; i < w0_q.length; i++) w0_q[i] = ((i * 19 + seed) % 21) - 10;
    for (let i = 0; i < w1_q.length; i++) w1_q[i] = ((i * 23 + seed) % 19) - 9;
    for (let i = 0; i < w2_q.length; i++) w2_q[i] = ((i * 29 + seed) % 17) - 8;
  }

  const ntcb = {
    W0,
    H0,
    W1,
    H1,
    bits0,
    bits1,
    channelMask,
    outMean: outMean ?? new Float32Array([0.5, 0.0, 0.0, 0.45, 0.0, 0.0, 0.92, 0.5]),
    outStd: outStd ?? new Float32Array([0.15, 0.08, 0.08, 0.12, 0.25, 0.25, 0.08, 0.15]),
    g0Min: new Float32Array(16).fill(-0.5),
    g0Scale: new Float32Array(16).fill(0.0625),
    g1Min: new Float32Array(8).fill(-0.25),
    g1Scale: new Float32Array(8).fill(0.03125),
    w0_s: new Float32Array(64).fill(zeroWeights ? 0.001 : 0.02),
    b0: new Float32Array(64).map((_, i) => (zeroWeights ? 0 : ((i % 5) - 2) * 0.01)),
    w1_s: new Float32Array(64).fill(zeroWeights ? 0.001 : 0.02),
    b1: new Float32Array(64).map((_, i) => (zeroWeights ? 0 : ((i % 7) - 3) * 0.005)),
    w2_s: new Float32Array(16).fill(zeroWeights ? 0.001 : 0.025),
    b2: new Float32Array(16),
    w0_q,
    w1_q,
    w2_q,
    g0_q,
    g1_q,
    gridCodec: 'rans',
  };

  if (channelMask !== 0) {
    ntcb.extMean = new Float32Array([0.2, 0.5, 0.1, 0.0]);
    ntcb.extStd = new Float32Array([0.1, 0.25, 0.15, 0.1]);
  }
  if (alphaMeta) {
    ntcb.alphaCutoff = alphaMeta.cutoff;
    ntcb.alphaSlope = alphaMeta.slope;
    ntcb.alphaCoverage0 = alphaMeta.coverage0;
  }
  if (emissiveHdr) {
    ntcb.emissiveIntensity = emissiveHdr.intensity;
    if (emissiveHdr.ramp) ntcb.emissiveRamp = emissiveHdr.ramp;
  }

  return encodeS6k({
    slug,
    profile: S6K_PROFILE.NTC_1536K,
    seed,
    coreF32,
    extraSections: { NTCB: ntcb },
  });
}

/**
 * Deterministic synthetic flat-normal low-roughness (r=0.08) NTCB preset used for M01
 * Toksvig alpha_sq = r^4 verification (old floor clamped r >= 0.212 on mip >= 1).
 */
export function makeSyntheticSmoothLowRoughnessNtcb() {
  return makeSyntheticNtcbContainer({
    slug: 'v71_m01_smooth_r008',
    seed: 71101,
    W0: 16,
    H0: 16,
    W1: 16,
    H1: 16,
    bits0: 4,
    bits1: 4,
    outMean: new Float32Array([0.5, 0.0, 0.0, 0.08, 0.0, 0.0, 1.0, 0.5]),
    outStd: new Float32Array([0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05]),
    zeroWeights: true,
  });
}

/**
 * Smooth periodic rotating RG8 flow field (winding k full 2*pi revolutions horizontally)
 * used for M09 / M12 verification (exercising path-lifted fractional flowStrength = 0.5).
 */
export function makeRotatingFlowRg8(size = 64, turnsX = 4) {
  const data = new Uint8Array(size * size * 2);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const theta = 2 * Math.PI * (turnsX * u + 0.5 * Math.sin(2 * Math.PI * v));
      const fx = Math.cos(theta);
      const fy = Math.sin(theta);
      const o = (y * size + x) * 2;
      data[o + 0] = Math.round(127.5 + 127.5 * fx);
      data[o + 1] = Math.round(127.5 + 127.5 * fy);
    }
  }
  return { data, width: size, height: size, channels: 2 };
}

/**
 * Compute toroidal X and Y seam mean absolute differences (normalized [0,1]) for RGBA8 buffer.
 */
export function computeRgbaEdgeSeamDiffs(rgba, w, h) {
  let sx = 0;
  for (let y = 0; y < h; y++) {
    const oL = (y * w + 0) * 4;
    const oR = (y * w + (w - 1)) * 4;
    for (let c = 0; c < 4; c++) sx += Math.abs(rgba[oL + c] - rgba[oR + c]) / 255.0;
  }
  let sy = 0;
  for (let x = 0; x < w; x++) {
    const oT = x * 4;
    const oB = ((h - 1) * w + x) * 4;
    for (let c = 0; c < 4; c++) sy += Math.abs(rgba[oT + c] - rgba[oB + c]) / 255.0;
  }
  return {
    seamXMeanDiff: +(sx / (h * 4)).toFixed(6),
    seamYMeanDiff: +(sy / (w * 4)).toFixed(6),
  };
}

/**
 * Build pure-CPU `meso` and `ntcbGridParity` vectors (self-verified bit-exact).
 */
export function buildCpuGoldenVectors() {
  // 1. MESO vectors: synthetic RAW + synthetic LZ4 + real MIT skin & textile presets
  const rawRgba16 = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < rawRgba16.length; i++) {
    rawRgba16[i] = (i * 41 + ((i >> 2) * 13) + 19) & 0xff;
  }
  const rawS6k = makeMinimalMesoContainer({
    slug: 'golden_meso_raw16',
    seed: 71001,
    width: 16,
    height: 16,
    tileMm: 35.0,
    normalRange: 0.45,
    payloadCodec: S6K_MESO_CODEC.RAW,
    rgba: rawRgba16,
  });
  const decRaw = decodeS6k(rawS6k);
  if (!decRaw.sections.MESO || !bytesEqual(decRaw.sections.MESO.rgba, rawRgba16)) {
    throw new Error('Synthetic MESO RAW16 decode verification failed');
  }

  const lz4Rgba32 = new Uint8Array(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const o = (y * 32 + x) * 4;
      // Smooth periodic pattern with repeated plateaus so LZ4 uses both matches and literals
      lz4Rgba32[o + 0] = (128 + ((x >> 2) * 3 - (y >> 2) * 2)) & 0xff;
      lz4Rgba32[o + 1] = (128 + (((x + y) >> 2) * 2)) & 0xff;
      lz4Rgba32[o + 2] = Math.round(127.5 + 48 * Math.sin((2 * Math.PI * x) / 32));
      lz4Rgba32[o + 3] = Math.round(127.5 + 48 * Math.cos((2 * Math.PI * y) / 32));
    }
  }
  const lz4S6k = makeMinimalMesoContainer({
    slug: 'golden_meso_lz432',
    seed: 71002,
    width: 32,
    height: 32,
    tileMm: 80.0,
    normalRange: 0.25,
    payloadCodec: S6K_MESO_CODEC.LZ4,
    rgba: lz4Rgba32,
  });
  const decLz4 = decodeS6k(lz4S6k);
  if (!decLz4.sections.MESO || !bytesEqual(decLz4.sections.MESO.rgba, lz4Rgba32)) {
    throw new Error('Synthetic MESO LZ4_32 decode verification failed');
  }

  const meso = [
    {
      name: 'meso_synthetic_raw_16x16',
      s6kBase64: toBase64(rawS6k),
      width: 16,
      height: 16,
      tileMm: 35.0,
      normalRange: 0.45,
      payloadCodec: S6K_MESO_CODEC.RAW,
      rgbaCrc32cHex: crc32cHex(decRaw.sections.MESO.rgba),
      rgbaSha256: sha256Hex(decRaw.sections.MESO.rgba),
      cornerRgba: cornerRgba4(decRaw.sections.MESO.rgba, 16, 16),
    },
    {
      name: 'meso_synthetic_lz4_32x32',
      s6kBase64: toBase64(lz4S6k),
      width: 32,
      height: 32,
      tileMm: 80.0,
      normalRange: 0.25,
      payloadCodec: S6K_MESO_CODEC.LZ4,
      rgbaCrc32cHex: crc32cHex(decLz4.sections.MESO.rgba),
      rgbaSha256: sha256Hex(decLz4.sections.MESO.rgba),
      cornerRgba: cornerRgba4(decLz4.sections.MESO.rgba, 32, 32),
    },
  ];

  for (const [name, relPath] of [
    ['skin_fine_young_meso_128x128', 'presets/skin/skin_fine_young.s6k'],
    ['cotton_jersey_meso_128x128', 'presets/textiles/cotton_jersey.s6k'],
  ]) {
    const abs = path.join(ROOT, relPath);
    if (!existsSync(abs)) {
      throw new Error(`Missing shipped MESO preset: ${relPath}`);
    }
    const bytes = new Uint8Array(readFileSync(abs));
    const dec = decodeS6k(bytes);
    const m = dec.sections.MESO;
    if (!m) {
      throw new Error(`Shipped preset ${relPath} is missing MESO section (run tools/s6k-gen-meso.mjs --apply first)`);
    }
    meso.push({
      name,
      relPath,
      width: m.width,
      height: m.height,
      tileMm: Number(m.mesoTileMm.toFixed(6)),
      normalRange: Number(m.mesoNormalRange.toFixed(6)),
      payloadCodec: m.payloadCodec,
      rgbaCrc32cHex: crc32cHex(m.rgba),
      rgbaSha256: sha256Hex(m.rgba),
      cornerRgba: cornerRgba4(m.rgba, m.width, m.height),
    });
  }

  // 2. NTCB 3-way grid parity vectors (rANS32 / LZ4_GRIDS / RAW_GRIDS)
  const ntcbSpecs = [
    {
      name: 'ntcb_pbr_q4_q5_32x16',
      slug: 'golden_ntcb_q4q5',
      seed: 71111,
      W0: 32,
      H0: 32,
      W1: 16,
      H1: 16,
      bits0: 4,
      bits1: 5,
      channelMask: 0,
    },
    {
      name: 'ntcb_v5_ext_q6_q3_16x32',
      slug: 'golden_ntcb_ext_q6q3',
      seed: 71112,
      W0: 16,
      H0: 16,
      W1: 32,
      H1: 32,
      bits0: 6,
      bits1: 3,
      channelMask: S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY | S6K_CHANNEL_MASK.EMISSIVE_RAMP,
      alphaMeta: { cutoff: 0.45, slope: 3.0, coverage0: 0.62 },
      emissiveHdr: {
        intensity: 4.5,
        ramp: new Float32Array([0.1, 0.02, 0.0, 0.6, 0.25, 0.05, 1.0, 0.85, 0.4]),
      },
    },
  ];

  const ntcbGridParity = [];
  for (const spec of ntcbSpecs) {
    const ransBytes = makeSyntheticNtcbContainer(spec);
    const lz4Bytes = repackS6kBytes(ransBytes, { grids: 'lz4' }).bytes;
    const rawBytes = repackS6kBytes(ransBytes, { grids: 'raw' }).bytes;

    const dRans = decodeS6k(ransBytes).sections.NTCB;
    const dLz4 = decodeS6k(lz4Bytes).sections.NTCB;
    const dRaw = decodeS6k(rawBytes).sections.NTCB;

    const uNtcBytes = typedViewU8(dRans.uNtcF32);
    const pbrBytes = typedViewU8(dRans.pbrWeightsF32);

    for (const [label, d] of [['lz4', dLz4], ['raw', dRaw]]) {
      if (!bytesEqual(dRans.g0Rgba, d.g0Rgba)
        || !bytesEqual(dRans.g1Rgba, d.g1Rgba)
        || !bytesEqual(uNtcBytes, typedViewU8(d.uNtcF32))
        || !bytesEqual(pbrBytes, typedViewU8(d.pbrWeightsF32))) {
        throw new Error(`NTCB grid parity mismatch (${spec.name}: rans32 vs ${label})`);
      }
    }

    ntcbGridParity.push({
      name: spec.name,
      ransBase64: toBase64(ransBytes),
      lz4Base64: toBase64(lz4Bytes),
      rawBase64: toBase64(rawBytes),
      g0Crc32cHex: crc32cHex(dRans.g0Rgba),
      g1Crc32cHex: crc32cHex(dRans.g1Rgba),
      uNtcCrc32cHex: crc32cHex(uNtcBytes),
      pbrCrc32cHex: crc32cHex(pbrBytes),
      g0Sha256: sha256Hex(dRans.g0Rgba),
      g1Sha256: sha256Hex(dRans.g1Rgba),
    });
  }

  return { meso, ntcbGridParity };
}

/**
 * Build live Dawn WebGPU `shaderV71` vectors (M01 / M09 / M12 / C5).
 */
export async function buildShaderV71Vectors(device, supportsBC) {
  const { createGelatinSynth6k } = await import('../src/gelatin-synth6k.js');
  const { createDawnReadbackHelper } = await import('./compare-native-vs-webgpu.mjs');

  const s6k = createGelatinSynth6k(device, { trackVram: true, label: 'golden-v71' });
  const baker = s6k.baker;
  const readHelper = await createDawnReadbackHelper(device);

  try {
    // -------------------------------------------------------------------------
    // 1. M01: Toksvig low-roughness mip preservation (r=0.08 stays ~0.08, not >= 0.212)
    // -------------------------------------------------------------------------
    const m01Preset = makeSyntheticSmoothLowRoughnessNtcb();
    const m01Mat = await baker.bakeMaterial(m01Preset, {
      size: 64,
      format: 'rgba8',
      generateMips: true,
    });
    const m01Mips = {};
    const m01MipRoughMeans = [];
    try {
      for (let mip = 0; mip <= 4; mip++) {
        const dim = 64 >> mip;
        const rgba = await baker.readTextureMipRGBA8(m01Mat.tex0, mip, dim, 0);
        let rSum = 0;
        for (let i = 0; i < dim * dim; i++) rSum += rgba[i * 4 + 3] / 255.0;
        const meanR = +(rSum / (dim * dim)).toFixed(6);
        m01MipRoughMeans.push(meanR);
        if (mip === 0 || mip === 1 || mip === 3) {
          m01Mips[`mip${mip}Tex0Crc32cHex`] = crc32cHex(rgba);
          m01Mips[`mip${mip}Tex0Sha256`] = sha256Hex(rgba);
        }
      }
      if (m01MipRoughMeans[1] > 0.12 || m01MipRoughMeans[3] > 0.12) {
        throw new Error(`M01 gate failed: smooth roughness jumped to mip1=${m01MipRoughMeans[1]}, mip3=${m01MipRoughMeans[3]}`);
      }
    } finally {
      m01Mat.destroy();
    }

    // -------------------------------------------------------------------------
    // 2. M09 & M12: Anti-repeat low hexScale (0.2 x 10 seamless) & fractional flowStrength=0.5
    // -------------------------------------------------------------------------
    const sandBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'classic', 'sand_dry.s6k')));
    const sandMat = await baker.bakeMaterial(sandBytes, {
      size: 128,
      format: 'rgba8',
      generateMips: false,
    });

    let m09AntiRepeatLowHexScale;
    let m12FractionalFlowStrength;
    try {
      const flowRg8 = makeRotatingFlowRg8(64, 4);

      const arBlend = await baker.applyAntiRepeat(sandMat.tex0, sandMat.tex1, {
        outW: 64,
        outH: 64,
        scale: 0.2,
        uvRepeat: 10,
        seamless: true,
        rotateMode: 'free',
        seed: 42,
      });
      const arFlow = await baker.applyAntiRepeat(sandMat.tex0, sandMat.tex1, {
        outW: 64,
        outH: 64,
        scale: 0.2,
        uvRepeat: 10,
        seamless: true,
        rotateMode: 'flow',
        flowTex: flowRg8,
        flowStrength: 1.0,
        seed: 42,
      });
      try {
        const b0 = await arBlend.readRGBA8(0);
        const b1 = await arBlend.readRGBA8(1);
        const f0 = await arFlow.readRGBA8(0);
        const f1 = await arFlow.readRGBA8(1);
        m09AntiRepeatLowHexScale = {
          preset: 'presets/classic/sand_dry.s6k',
          srcSize: 128,
          outW: 64,
          outH: 64,
          scale: 0.2,
          uvRepeat: 10,
          seamless: true,
          seed: 42,
          blend: {
            tex0Crc32cHex: crc32cHex(b0),
            tex0Sha256: sha256Hex(b0),
            tex1Crc32cHex: crc32cHex(b1),
            tex1Sha256: sha256Hex(b1),
            ...computeRgbaEdgeSeamDiffs(b0, 64, 64),
          },
          flow: {
            tex0Crc32cHex: crc32cHex(f0),
            tex0Sha256: sha256Hex(f0),
            tex1Crc32cHex: crc32cHex(f1),
            tex1Sha256: sha256Hex(f1),
            ...computeRgbaEdgeSeamDiffs(f0, 64, 64),
          },
        };
      } finally {
        arBlend.destroy();
        arFlow.destroy();
      }

      // M12: fractional flowStrength = 0.5 over k = 4 full 2*pi wrap
      const arFrac = await baker.applyAntiRepeat(sandMat.tex0, sandMat.tex1, {
        outW: 64,
        outH: 64,
        scale: 4,
        uvRepeat: 1,
        seamless: true,
        rotateMode: 'flow',
        flowTex: flowRg8,
        flowStrength: 0.5,
        seed: 42,
      });
      try {
        const p0 = await arFrac.readRGBA8(0);
        const p1 = await arFrac.readRGBA8(1);
        let maxAdjStep = 0;
        for (let y = 0; y < 64; y++) {
          for (let x = 0; x < 64; x++) {
            const x2 = (x + 1) & 63;
            const oA = (y * 64 + x) * 4;
            const oB = (y * 64 + x2) * 4;
            const d = (Math.abs(p0[oA] - p0[oB]) + Math.abs(p0[oA + 1] - p0[oB + 1]) + Math.abs(p0[oA + 2] - p0[oB + 2])) / (3 * 255);
            if (d > maxAdjStep) maxAdjStep = d;
          }
        }
        m12FractionalFlowStrength = {
          preset: 'presets/classic/sand_dry.s6k',
          srcSize: 128,
          outW: 64,
          outH: 64,
          scale: 4,
          uvRepeat: 1,
          flowTurnsX: 4,
          flowStrength: 0.5,
          seed: 42,
          tex0Crc32cHex: crc32cHex(p0),
          tex0Sha256: sha256Hex(p0),
          tex1Crc32cHex: crc32cHex(p1),
          tex1Sha256: sha256Hex(p1),
          maxAdjLumaStep: +maxAdjStep.toFixed(6),
          ...computeRgbaEdgeSeamDiffs(p0, 64, 64),
        };
      } finally {
        arFrac.destroy();
      }
    } finally {
      sandMat.destroy();
    }

    // -------------------------------------------------------------------------
    // 3. C5: Cutout mip coverage tie-break on chainlink_fence 512^2 (mips 0..6, RGBA8 & BC7)
    // -------------------------------------------------------------------------
    const fenceBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'ntc', 'chainlink_fence.s6k')));
    const measureCutoutMips = async (format) => {
      const gmat = await s6k.bakeGelatinMaterial(fenceBytes, {
        size: 512,
        format,
        generateMips: true,
        includeAux: false,
        includeHeight: false,
      });
      try {
        const cutoff = gmat.materialProps?.alphaCutoff ?? gmat.alphaCutoff ?? 0.5;
        const cutoffU8 = Math.round(cutoff * 255);
        const mipCoverage0To6 = [];
        const mipAlphaDigests = {};
        for (let mip = 0; mip <= 6; mip++) {
          const dim = 512 >> mip;
          const alphaU8 = new Uint8Array(dim * dim);
          let passCnt = 0;
          if (format === 'rgba8') {
            const rgba = await baker.readTextureMipRGBA8(gmat.baseColorTexture, mip, dim, 0);
            for (let i = 0; i < dim * dim; i++) {
              const a = rgba[i * 4 + 3];
              alphaU8[i] = a;
              if (a >= cutoffU8) passCnt++;
            }
          } else {
            const { rgbaF32 } = await readHelper.readTextureMipF32(gmat.baseColorTexture, mip, 0);
            for (let i = 0; i < dim * dim; i++) {
              const a = Math.max(0, Math.min(255, Math.round(rgbaF32[i * 4 + 3] * 255)));
              alphaU8[i] = a;
              if (rgbaF32[i * 4 + 3] >= cutoff) passCnt++;
            }
          }
          mipCoverage0To6.push(+(passCnt / (dim * dim)).toFixed(6));
          if (mip === 0 || mip === 3 || mip === 6) {
            mipAlphaDigests[`mip${mip}AlphaCrc32cHex`] = crc32cHex(alphaU8);
            mipAlphaDigests[`mip${mip}AlphaSha256`] = sha256Hex(alphaU8);
          }
        }
        const cov0 = mipCoverage0To6[0];
        let maxAbsDriftPp = 0;
        for (let m = 1; m < mipCoverage0To6.length; m++) {
          maxAbsDriftPp = Math.max(maxAbsDriftPp, Math.abs(mipCoverage0To6[m] - cov0) * 100.0);
        }
        if (maxAbsDriftPp >= 5.0) {
          throw new Error(`C5 cutout drift gate failed (${format}): maxAbsDriftPp=${maxAbsDriftPp.toFixed(3)} >= 5.0`);
        }
        return {
          format,
          alphaCutoff: +cutoff.toFixed(6),
          mipCoverage0To6,
          maxAbsDriftPp: +maxAbsDriftPp.toFixed(4),
          ...mipAlphaDigests,
        };
      } finally {
        gmat.dispose();
      }
    };

    const c5Rgba8 = await measureCutoutMips('rgba8');
    const c5Bc7 = supportsBC ? await measureCutoutMips('bc7') : null;

    return {
      m01ToksvigLowRoughness: {
        size: 64,
        sourceRoughness: 0.08,
        mipRoughnessMeans0To4: m01MipRoughMeans,
        ...m01Mips,
      },
      m09AntiRepeatLowHexScale,
      m12FractionalFlowStrength,
      c5CutoutTieBreak: {
        preset: 'presets/ntc/chainlink_fence.s6k',
        size: 512,
        rgba8: c5Rgba8,
        ...(c5Bc7 ? { bc7: c5Bc7 } : {}),
      },
    };
  } finally {
    s6k.dispose();
    const mem = s6k.getMemoryReport();
    if (mem.postDisposeLiveBytes !== 0) {
      throw new Error(`generate-golden-v71 VRAM leak: ${mem.postDisposeLiveBytes} B live`);
    }
  }
}

export async function generateGoldenV71({ cpuOnly = false } = {}) {
  const { meso, ntcbGridParity } = buildCpuGoldenVectors();
  let shaderV71 = null;

  if (!cpuOnly) {
    const { createDawnDevice } = await import('../src/dawn-device.js');
    const { device, supportsBC } = await createDawnDevice();
    try {
      shaderV71 = await buildShaderV71Vectors(device, supportsBC);
    } finally {
      device.destroy();
    }
  }

  return {
    version: S6K_SDK_VERSION,
    meso,
    ntcbGridParity,
    shaderV71,
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) {
    console.log([
      'Usage: node tools/generate-golden-v71.mjs [options]',
      '',
      '  --out <path>   Output JSON path (default: test/fixtures/golden_v71.json)',
      '  --cpu-only     Generate only CPU vectors (meso + ntcbGridParity; shaderV71 = null)',
      '  --dry-run      Generate and self-verify in memory without writing to disk',
    ].join('\n'));
    process.exit(0);
  }

  const cpuOnly = args.includes('--cpu-only');
  const dryRun = args.includes('--dry-run');
  let outPath = DEFAULT_OUT;
  const outIdx = args.indexOf('--out');
  if (outIdx >= 0 && args[outIdx + 1]) {
    outPath = path.resolve(args[outIdx + 1]);
  }

  const payload = await generateGoldenV71({ cpuOnly });
  const text = `${JSON.stringify(payload, null, 2)}\n`;

  if (!dryRun) {
    const dir = path.dirname(outPath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(outPath, text, 'utf8');
  }

  console.log(
    `[generate-golden-v71] ${dryRun ? 'DRY-RUN' : 'WROTE'} ${dryRun ? '(in-memory)' : path.relative(ROOT, outPath)} `
    + `(${Buffer.byteLength(text, 'utf8')} B | version=${payload.version} | meso=${payload.meso.length} `
    + `| ntcbGridParity=${payload.ntcbGridParity.length} | shaderV71=${payload.shaderV71 ? Object.keys(payload.shaderV71).join(',') : 'skipped(--cpu-only)'})`,
  );
}

const isEntrypoint = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((err) => {
    console.error(`[generate-golden-v71] FAIL: ${err?.stack || err}`);
    process.exit(1);
  });
}
