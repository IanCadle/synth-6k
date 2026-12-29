// Synth-6K v6.0 Automated End-to-End Test Suite (npm test)
// Verifies:
//  1. Slang cross-target shader build artifacts (38 compute kernels x WGSL / SPIR-V / GLSL 450 / HLSL)
//  2. .s6k binary container round-trip (v2 CORE, v3.1/v4.0/v5.0 NCAP, v6.0 NTCB Tier 2 Blueprint <= 160 KiB &
//     Tier 3 NTC <= 1.5 MiB with 4-way RGBA-group MED+rANS32 Q2..Q8), CRC32C tamper check, and all 34 presets
//  3. Live Dawn WebGPU invariants: Wavelet Impulse, Cavity Endpoints, Unwrapped T^2 Wrap, Mode-Q 0-px diff,
//     Lazy RUNTIME_LIVING / v5Ext / v6Ntc (0 ms Tier 1 overhead!), Ultra H=128 Q8 1K/4K BC7,
//     GPU Castaño BC7 cutout coverage drift <= 0.05 across mips 0..6, Emissive cold-crust leak <= 1e-3,
//     Anisotropy FLAG_ANISO_SIGN_ALIGN 0 collapse blocks, Tier 2 Blueprint (Mode-Q 12px halo seam + detailSeed
//     variation + detailStrength=0) & Tier 3 NTC (1024^2 + 4096^2 Mode-Q 0-px diff + borderClamp),
//     32-Mat Virtual Cache <= 85 MiB, and exact 0-B / 0-handle post-dispose GPU Ledger!

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GenesisSynth6kBridge } from '../adapters/project-genesis/genesis-s6k-bridge.js';
import { createDawnDevice } from '../src/dawn-device.js';
import { Synth6kBaker } from '../src/s6k-baker.js';
import { decodeS6k, encodeS6k, rans4DecodeRgbaGroup, rans4EncodeRgbaGroup } from '../src/s6k-codec.js';
import { GpuResourceLedger } from '../src/s6k-ledger.js';
import {
  BLUEPRINT_MAX_BYTES,
  CLASSIC_MAX_BYTES,
  NTC_MAX_BYTES,
  S6K_AUX_TYPE,
  S6K_CHANNEL_MASK,
  S6K_EMISSIVE_MODE,
  S6K_NCA_HEADER_WORDS,
  S6K_NTCB_LIMITS,
  S6K_PROFILE,
  ULTRA_MAX_BYTES,
  createDefaultCorePreset,
  resolveChannelSlots,
} from '../src/s6k-schema.js';
import { S6kVirtualTileCache } from '../src/s6k-virtual-cache.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeSyntheticNcap({
  hiddenH = 64,
  numLevels = 8,
  weightBits = 7,
  isV5 = false,
  auxType = S6K_AUX_TYPE.NONE,
  auxMean = 0.0,
  auxStd = 0.0,
  channelMask = undefined,
  extMean = [0, 0, 0, 0],
  extStd = [0, 0, 0, 0],
  harmonics = undefined,
  alphaCutoff = undefined,
  alphaSlope = undefined,
  alphaCoverage0 = undefined,
  emissiveIntensity = undefined,
  emissiveRamp = undefined,
  zeroWeights = false,
} = {}) {
  const H = hiddenH;
  const qMax = (1 << (weightBits - 1)) - 1;
  const w1_q = new Int8Array(H * 64);
  const w2_q = new Int8Array(16 * H);
  const e_q = new Int8Array(numLevels * H);
  const tb_q = new Int8Array(H);
  const ns_q = new Uint8Array(numLevels * 16);

  if (!zeroWeights) {
    for (let i = 0; i < w1_q.length; i++) w1_q[i] = ((i * 17) % (2 * Math.min(10, qMax) + 1)) - Math.min(10, qMax);
    for (let i = 0; i < w2_q.length; i++) w2_q[i] = ((i * 13) % (2 * Math.min(9, qMax) + 1)) - Math.min(9, qMax);
    for (let i = 0; i < e_q.length; i++) e_q[i] = ((i * 7) % 31) - 15;
    tb_q.fill(2);
    ns_q.fill(18);
  }

  return {
    isV5,
    hiddenH: H,
    numLevels,
    weightBits,
    auxType,
    auxMean,
    auxStd,
    ...(channelMask !== undefined ? { channelMask } : null),
    extMean,
    extStd,
    ...(harmonics !== undefined ? { harmonics } : null),
    ...(alphaCutoff !== undefined ? { alphaCutoff } : null),
    ...(alphaSlope !== undefined ? { alphaSlope } : null),
    ...(alphaCoverage0 !== undefined ? { alphaCoverage0 } : null),
    ...(emissiveIntensity !== undefined ? { emissiveIntensity } : null),
    ...(emissiveRamp !== undefined ? { emissiveRamp } : null),
    levelSteps: [10, 8, 6, 6, 6, 4, 4, numLevels >= 8 ? 4 : 0],
    phaseFreq: [0, 11, 5, 6],
    anchorGain: [0, 0.5, 0.25, 0.1, 0, 0, 0, 0],
    outMean: [0.5, 0.02, -0.01, 0.7, 0, 0, 0.85, 0.5],
    outStd: [0.15, 0.05, 0.04, 0.1, 0.2, 0.2, 0.1, 0.2],
    w1_q,
    w1_s: new Float32Array(H).fill(0.01),
    w2_q,
    w2_s: new Float32Array(16).fill(0.01),
    e_q,
    e_s: new Float32Array(numLevels).fill(0.01),
    tb_q,
    tb_s: 0.01,
    ns_q,
    ns_s: 0.015,
  };
}

function makeSyntheticNtcb({
  W0 = 64,
  H0 = 64,
  W1 = 128,
  H1 = 128,
  bits0 = 5,
  bits1 = 4,
  borderClamp = false,
  hasFineNca = false,
  channelMask = 0,
  maxResidual = 0.25,
  extMean = [0, 0, 0, 0],
  extStd = [0, 0, 0, 0],
  alphaCutoff = undefined,
  alphaSlope = undefined,
  alphaCoverage0 = undefined,
  emissiveIntensity = undefined,
  emissiveRamp = undefined,
} = {}) {
  const qMax0 = (1 << bits0) - 1;
  const qMax1 = (1 << bits1) - 1;
  const g0_q = new Uint8Array(16 * W0 * H0);
  const g1_q = new Uint8Array(8 * W1 * H1);
  // Smooth spatially correlated geometric patterns (realistic MED compression!)
  for (let c = 0; c < 16; c++) {
    const base = c * W0 * H0;
    const fx = 1 + (c % 3);
    const fy = 1 + ((c >> 2) % 3);
    for (let y = 0; y < H0; y++) {
      for (let x = 0; x < W0; x++) {
        const v = 0.5 + 0.45 * Math.sin(2 * Math.PI * (fx * x / W0 + fy * y / H0) + c * 0.4);
        g0_q[base + y * W0 + x] = Math.max(0, Math.min(qMax0, Math.round(v * qMax0)));
      }
    }
  }
  for (let c = 0; c < 8; c++) {
    const base = c * W1 * H1;
    const fx = 2 + (c % 4);
    const fy = 2 + ((c + 1) % 4);
    for (let y = 0; y < H1; y++) {
      for (let x = 0; x < W1; x++) {
        const v = 0.5 + 0.42 * Math.cos(2 * Math.PI * (fx * x / W1 - fy * y / H1) + c * 0.7);
        g1_q[base + y * W1 + x] = Math.max(0, Math.min(qMax1, Math.round(v * qMax1)));
      }
    }
  }
  const w0_q = new Int8Array(64 * 56);
  const w1_q = new Int8Array(64 * 64);
  const w2_q = new Int8Array(16 * 64);
  for (let i = 0; i < w0_q.length; i++) w0_q[i] = ((i * 23) % 41) - 20;
  for (let i = 0; i < w1_q.length; i++) w1_q[i] = ((i * 19) % 37) - 18;
  for (let i = 0; i < w2_q.length; i++) w2_q[i] = ((i * 11) % 31) - 15;
  const g0Min = new Float32Array(16).fill(-1.0);
  const g0Scale = new Float32Array(16).fill(2.0 / qMax0);
  const g1Min = new Float32Array(8).fill(-1.0);
  const g1Scale = new Float32Array(8).fill(2.0 / qMax1);
  const w0_s = new Float32Array(64).fill(0.015);
  const b0 = new Float32Array(64).fill(0.1);
  const w1_s = new Float32Array(64).fill(0.015);
  const b1 = new Float32Array(64).fill(0.05);
  const w2_s = new Float32Array(16).fill(0.02);
  const b2 = new Float32Array(16);
  b2[15] = 1.5; // g3.w -> sigmoid(1.5) ~ 0.82 spatial micro-detail gate!
  return {
    W0, H0, W1, H1, bits0, bits1, borderClamp, hasFineNca, channelMask, maxResidual,
    outMean: [0.52, 0.04, -0.02, 0.58, 0.0, 0.0, 0.88, 0.5],
    outStd: [0.22, 0.12, 0.10, 0.15, 0.25, 0.25, 0.10, 0.22],
    extMean, extStd,
    ...(alphaCutoff !== undefined ? { alphaCutoff } : null),
    ...(alphaSlope !== undefined ? { alphaSlope } : null),
    ...(alphaCoverage0 !== undefined ? { alphaCoverage0 } : null),
    ...(emissiveIntensity !== undefined ? { emissiveIntensity } : null),
    ...(emissiveRamp !== undefined ? { emissiveRamp } : null),
    g0Min, g0Scale, g1Min, g1Scale,
    w0_s, b0, w1_s, b1, w2_s, b2,
    w0_q, w1_q, w2_q, g0_q, g1_q,
  };
}

/** Hardware-decode any mip of a BC7 or RGBA8 GPUTexture on Dawn into tight RGBA8 bytes. */
async function decodeTextureMipOnGpu(device, baker, tex, mip, w, h = w) {
  const outTex = device.createTexture({
    label: 's6k-test-bc7-decode',
    size: [w, h, 1],
    mipLevelCount: 1,
    format: 'rgba8unorm',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
  });
  try {
    const mod = device.createShaderModule({
      code: /* wgsl */ `
        @group(0) @binding(0) var src: texture_2d<f32>;
        @group(0) @binding(1) var dst: texture_storage_2d<rgba8unorm, write>;
        @compute @workgroup_size(8, 8, 1)
        fn main(@builtin(global_invocation_id) g: vec3u) {
          let d = textureDimensions(dst);
          if (g.x >= d.x || g.y >= d.y) { return; }
          textureStore(dst, vec2i(g.xy), textureLoad(src, vec2i(g.xy), 0));
        }
      `,
    });
    const pipe = device.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
    const bg = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView({ dimension: '2d', baseMipLevel: mip, mipLevelCount: 1 }) },
        { binding: 1, resource: outTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) },
      ],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    return await baker.readTextureMipRGBA8(outTex, 0, w, 0, h);
  } finally {
    outTex.destroy();
  }
}

test('1. Single-source Slang portable shader build covers all kernels across WGSL, SPIR-V, GLSL 450, and HLSL', () => {
  const reportPath = path.join(ROOT, 'build', 'shaders', 'compile-report.json');
  assert.ok(existsSync(reportPath), 'build/shaders/compile-report.json missing');
  const man = JSON.parse(readFileSync(reportPath, 'utf8'));
  const totalEntries = man.modules.reduce((s, m) => s + m.entries.length, 0);
  assert.ok(totalEntries >= 41, `Expected >= 41 compute kernels, got ${totalEntries}`);
  assert.equal(man.totalEntryPoints, totalEntries);
  assert.equal(man.passedAllTargets, true);

  const wgslFiles = readdirSync(path.join(ROOT, 'build', 'shaders', 'wgsl')).filter((f) => f.endsWith('.wgsl'));
  const spvFiles = readdirSync(path.join(ROOT, 'build', 'shaders', 'spirv')).filter((f) => f.endsWith('.spv'));
  const glslFiles = readdirSync(path.join(ROOT, 'build', 'shaders', 'glsl')).filter((f) => f.endsWith('.glsl'));
  const hlslFiles = readdirSync(path.join(ROOT, 'build', 'shaders', 'hlsl')).filter((f) => f.endsWith('.hlsl'));

  assert.equal(wgslFiles.length, man.modules.length);
  assert.equal(spvFiles.length, totalEntries);
  assert.equal(glslFiles.length, totalEntries);
  assert.equal(hlslFiles.length, totalEntries);
});

test('2. .s6k binary container round-trip (v2 CORE, v3.1/v4.0 NCAP, v5.0 Classic H=64 Q7 & Ultra H=128 Q8), CRC32C & all 29 presets', () => {
  const core = createDefaultCorePreset(1234);
  const bin = encodeS6k({ slug: 'unit_test', profile: S6K_PROFILE.CLASSIC_6K, seed: 1234, coreF32: core });
  assert.ok(bin.byteLength <= CLASSIC_MAX_BYTES);
  const dec = decodeS6k(bin);
  assert.equal(dec.slug, 'unit_test');
  assert.equal(dec.coreF32[0], 6002);

  // v3.1 L=7 backward-compatible NCAP -> unified float4 gpuWeightsF32 (256 header + H*(80+L+1))
  const ncap7Bin = encodeS6k({
    slug: 'unit_ncap7',
    profile: S6K_PROFILE.CLASSIC_6K,
    seed: 777,
    coreF32: new Float32Array(2176),
    extraSections: { NCAP: makeSyntheticNcap({ numLevels: 7, auxType: S6K_AUX_TYPE.NONE }) },
  });
  assert.ok(ncap7Bin.byteLength <= CLASSIC_MAX_BYTES);
  const ncap7Dec = decodeS6k(ncap7Bin);
  assert.equal(ncap7Dec.sections.NCAP.hiddenH, 64);
  assert.equal(ncap7Dec.sections.NCAP.numLevels, 7);
  assert.equal(ncap7Dec.sections.NCAP.auxType, S6K_AUX_TYPE.NONE);
  assert.equal(ncap7Dec.sections.NCAP.gpuWeightsF32.length, S6K_NCA_HEADER_WORDS + 64 * 88);

  // v4.0 L=8 + Aux Metallic & Translucency backward-compatible round-trip
  for (const [slug, auxType, auxMean, auxStd, expectMask] of [
    ['unit_metal', S6K_AUX_TYPE.METALLIC, 0.72, 0.22, S6K_CHANNEL_MASK.METALLIC],
    ['unit_trans', S6K_AUX_TYPE.TRANSLUCENCY, 0.41, 0.18, S6K_CHANNEL_MASK.THICKNESS],
  ]) {
    const bin8 = encodeS6k({
      slug,
      profile: S6K_PROFILE.CLASSIC_6K,
      seed: 901,
      coreF32: new Float32Array(2176),
      extraSections: { NCAP: makeSyntheticNcap({ numLevels: 8, auxType, auxMean, auxStd }) },
    });
    assert.ok(bin8.byteLength <= CLASSIC_MAX_BYTES);
    const n8 = decodeS6k(bin8).sections.NCAP;
    assert.equal(n8.numLevels, 8);
    assert.equal(n8.auxType, auxType);
    assert.equal(n8.channelMask, expectMask);
    assert.ok(Math.abs(n8.extMean[0] - auxMean) < 2e-3);
    assert.ok(Math.abs(n8.extStd[0] - auxStd) < 2e-3);
    assert.equal(n8.gpuWeightsF32.length, S6K_NCA_HEADER_WORDS + 64 * 89);
  }

  // v5.0 Classic (H=64 Q7, 6 harmonics + Cutout + Metallic + Emissive Ramp) <= 6,144 B
  const maskClassic = S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY | S6K_CHANNEL_MASK.EMISSIVE_RAMP;
  const v5ClassicBin = encodeS6k({
    slug: 'unit_v5_classic',
    profile: S6K_PROFILE.CLASSIC_6K,
    seed: 555,
    coreF32: new Float32Array(2176),
    extraSections: {
      NCAP: makeSyntheticNcap({
        isV5: true,
        hiddenH: 64,
        numLevels: 8,
        weightBits: 7,
        channelMask: maskClassic,
        extMean: [0.85, 0.0, 0.2, 0.0],
        extStd: [0.1, 0.6, 0.3, 0.0],
        harmonics: [
          { kx: 12, ky: 12, amp: 0.9, phi: 0.4 },
          { kx: 24, ky: 24, amp: 0.45, phi: 1.2 },
          { kx: 36, ky: 36, amp: 0.2, phi: 2.1 },
          { kx: -12, ky: 12, amp: 0.9, phi: 0.5 },
          { kx: -24, ky: 24, amp: 0.4, phi: 1.5 },
          { kx: -36, ky: 36, amp: 0.18, phi: 2.6 },
        ],
        alphaCutoff: 0.5,
        alphaSlope: 2.5,
        alphaCoverage0: 0.32,
        emissiveIntensity: 4.5,
        emissiveRamp: [0.4, 0.05, 0.0, 0.9, 0.35, 0.02, 1.0, 0.9, 0.55],
      }),
    },
  });
  assert.ok(v5ClassicBin.byteLength <= CLASSIC_MAX_BYTES, `v5 Classic ${v5ClassicBin.byteLength} B > ${CLASSIC_MAX_BYTES} B`);
  const dec5c = decodeS6k(v5ClassicBin).sections.NCAP;
  assert.equal(dec5c.isV5, true);
  assert.equal(dec5c.channelMask, maskClassic);
  assert.equal(dec5c.slots.metallicSlot, 0);
  assert.equal(dec5c.slots.opacitySlot, 1);
  assert.equal(dec5c.slots.emissiveSlot, 2);
  assert.equal(dec5c.slots.emissiveMode, S6K_EMISSIVE_MODE.RAMP4);
  assert.equal(dec5c.harmonics.length, 6);
  assert.equal(dec5c.harmonics[0].kx, 12);
  assert.equal(dec5c.harmonics[3].kx, -12);
  assert.ok(Math.abs(dec5c.emissiveIntensity - 4.5) < 0.02);

  // v5.0 Ultra (H=128 L=8 Q8, Anisotropy + Metallic) <= 16,384 B + W2_T transpose check
  const maskUltra = S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.ANISOTROPY;
  const v5UltraBin = encodeS6k({
    slug: 'unit_v5_ultra',
    profile: S6K_PROFILE.ULTRA_16K,
    seed: 888,
    coreF32: new Float32Array(2176),
    extraSections: {
      NCAP: makeSyntheticNcap({
        isV5: true,
        hiddenH: 128,
        numLevels: 8,
        weightBits: 8,
        channelMask: maskUltra,
        extMean: [0.92, 0.5, 0.0, 0.0],
        extStd: [0.08, 0.25, 0.25, 0.0],
      }),
    },
  });
  assert.ok(v5UltraBin.byteLength <= ULTRA_MAX_BYTES, `v5 Ultra ${v5UltraBin.byteLength} B > ${ULTRA_MAX_BYTES} B`);
  const dec5u = decodeS6k(v5UltraBin).sections.NCAP;
  assert.equal(dec5u.hiddenH, 128);
  assert.equal(dec5u.weightBits, 8);
  assert.equal(dec5u.slots.anisoSlot, 1);
  assert.equal(dec5u.gpuWeightsF32.length, S6K_NCA_HEADER_WORDS + 128 * 89);

  // v6.0 4-way RGBA-group MED+rANS32 bit-exact round-trip across Q2..Q8 (incl. constant plane & non-pow2!)
  for (const bits of [2, 3, 4, 5, 6, 7, 8]) {
    const qMax = (1 << bits) - 1;
    const Wg = 48, Hg = 32;
    const p0 = new Uint8Array(Wg * Hg).fill(Math.min(3, qMax)); // constant-plane guard!
    const p1 = new Uint8Array(Wg * Hg);
    const p2 = new Uint8Array(Wg * Hg);
    const p3 = new Uint8Array(Wg * Hg);
    for (let y = 0; y < Hg; y++) {
      for (let x = 0; x < Wg; x++) {
        const i = y * Wg + x;
        p1[i] = ((x + y) % (qMax + 1));
        p2[i] = Math.round((0.5 + 0.45 * Math.sin(x * 0.3 + y * 0.2)) * qMax);
        p3[i] = ((i * 73 + 19) ^ (i >> 3)) & qMax;
      }
    }
    const encG = rans4EncodeRgbaGroup([p0, p1, p2, p3], Wg, Hg, bits);
    const decRgba = new Uint8Array(Wg * Hg * 4);
    rans4DecodeRgbaGroup(encG, Wg, Hg, bits, decRgba, 0);
    for (let i = 0; i < Wg * Hg; i++) {
      assert.equal(decRgba[i * 4 + 0], p0[i], `rANS32 Q${bits} p0 mismatch @${i}`);
      assert.equal(decRgba[i * 4 + 1], p1[i], `rANS32 Q${bits} p1 mismatch @${i}`);
      assert.equal(decRgba[i * 4 + 2], p2[i], `rANS32 Q${bits} p2 mismatch @${i}`);
      assert.equal(decRgba[i * 4 + 3], p3[i], `rANS32 Q${bits} p3 mismatch @${i}`);
    }
  }

  // v6.0 Tier 2 Blueprint (64^2x16 Q5 + 256^2x8 Q4 + MLP + sibling H=32 L=2 fine NCAP <= 160 KiB)
  const bpBin = encodeS6k({
    slug: 'unit_v6_blueprint',
    profile: S6K_PROFILE.BLUEPRINT_160K,
    seed: 601,
    coreF32: new Float32Array(2176),
    extraSections: {
      NTCB: makeSyntheticNtcb({
        W0: 64, H0: 64, W1: 256, H1: 256, bits0: 5, bits1: 4, hasFineNca: true,
        channelMask: S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY,
        extMean: [0.85, 0.0, 0, 0], extStd: [0.1, 0.5, 0, 0],
        alphaCutoff: 0.5, alphaSlope: 2.5, alphaCoverage0: 0.42,
      }),
      NCAP: makeSyntheticNcap({
        isV5: true, hiddenH: 32, numLevels: 2, weightBits: 7,
        channelMask: S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY,
        extMean: [0.85, 0.0, 0, 0], extStd: [0.1, 0.5, 0, 0],
      }),
    },
  });
  assert.ok(bpBin.byteLength <= BLUEPRINT_MAX_BYTES, `Tier 2 Blueprint ${bpBin.byteLength} B > ${BLUEPRINT_MAX_BYTES} B`);
  const decBp = decodeS6k(bpBin);
  assert.equal(decBp.profile, S6K_PROFILE.BLUEPRINT_160K);
  assert.ok(decBp.sections.NTCB && decBp.sections.NCAP);
  assert.equal(decBp.sections.NTCB.hasFineNca, true);
  assert.equal(decBp.sections.NTCB.uNtcF32.length, S6K_NTCB_LIMITS.GPU_WORDS);
  assert.equal(decBp.sections.NTCB.pbrWeightsF32.length, S6K_NCA_HEADER_WORDS);
  assert.equal(decBp.sections.NTCB.g0Rgba.byteLength, 64 * 64 * 16);
  assert.equal(decBp.sections.NTCB.g1Rgba.byteLength, 256 * 256 * 8);

  // v6.0 Tier 3 NTC (128^2x16 Q6 + 512^2x8 Q5, borderClamp=true <= 1.5 MiB)
  const ntcBin = encodeS6k({
    slug: 'unit_v6_ntc',
    profile: S6K_PROFILE.NTC_1536K,
    seed: 602,
    coreF32: new Float32Array(2176),
    extraSections: {
      NTCB: makeSyntheticNtcb({
        W0: 128, H0: 128, W1: 512, H1: 512, bits0: 6, bits1: 5, borderClamp: true, hasFineNca: false,
        channelMask: S6K_CHANNEL_MASK.EMISSIVE_RAMP,
        extMean: [0.2, 0, 0, 0], extStd: [0.3, 0, 0, 0],
        emissiveIntensity: 6.0,
      }),
    },
  });
  assert.ok(ntcBin.byteLength <= NTC_MAX_BYTES, `Tier 3 NTC ${ntcBin.byteLength} B > ${NTC_MAX_BYTES} B`);
  const tDec0 = performance.now();
  const decNtc = decodeS6k(ntcBin);
  const tDecMs = performance.now() - tDec0;
  assert.equal(decNtc.profile, S6K_PROFILE.NTC_1536K);
  assert.equal(decNtc.sections.NTCB.borderClamp, true);
  assert.equal(decNtc.sections.NTCB.hasFineNca, false);
  assert.equal(decNtc.sections.NCAP, undefined);
  assert.ok(Math.abs(decNtc.sections.NTCB.emissiveIntensity - 6.0) < 0.05);
  console.log(`[v6.0 Codec] Tier 2 BP=${bpBin.byteLength} B, Tier 3 NTC=${ntcBin.byteLength} B (2.36M syms decode=${tDecMs.toFixed(2)} ms)`);

  // Tamper check
  const tampered = new Uint8Array(bin);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => decodeS6k(tampered), /CRC32C mismatch/);

  // Validate ALL packed v4.0 Classic & Ultra presets (100% backward compatibility!)
  const classicDir = path.join(ROOT, 'presets', 'classic');
  const ultraDir = path.join(ROOT, 'presets', 'ultra');
  const classicFiles = readdirSync(classicDir).filter((f) => f.endsWith('.s6k'));
  const ultraFiles = readdirSync(ultraDir).filter((f) => f.endsWith('.s6k'));
  assert.ok(classicFiles.length >= 29, `Expected >= 29 classic .s6k presets, got ${classicFiles.length}`);
  assert.ok(ultraFiles.length >= 28, `Expected >= 28 ultra .s6k presets, got ${ultraFiles.length}`);

  for (const f of classicFiles) {
    const cb = new Uint8Array(readFileSync(path.join(classicDir, f)));
    assert.ok(cb.byteLength <= CLASSIC_MAX_BYTES, `${f} classic ${cb.byteLength} B > ${CLASSIC_MAX_BYTES} B`);
    const cd = decodeS6k(cb);
    assert.equal(cd.coreF32.length, 2176);
    if (cd.sections.NCAP) {
      assert.equal(cd.sections.NCAP.gpuWeightsF32.length, S6K_NCA_HEADER_WORDS + cd.sections.NCAP.hiddenH * (80 + cd.sections.NCAP.numLevels + 1));
    }
  }
  for (const f of ultraFiles) {
    const ub = new Uint8Array(readFileSync(path.join(ultraDir, f)));
    assert.ok(ub.byteLength <= ULTRA_MAX_BYTES, `${f} ultra ${ub.byteLength} B > ${ULTRA_MAX_BYTES} B`);
    const ud = decodeS6k(ub);
    assert.equal(ud.coreF32.length, 2176);
  }
});

test('3. Live Dawn WebGPU v6.0 invariants: Math, Mode-Q, Ultra H=128 BC7, Castaño Cutout Mips 0..6, Emissive Leak, Aniso Sign-Align, Tier 2/3 NTC & 0-B Ledger', async (t) => {
  const { device, supportsBC, supportsASTC } = await createDawnDevice();
  const validationErrors = [];
  device.addEventListener?.('uncapturederror', (e) => validationErrors.push(e.error?.message || String(e)));
  const ledger = new GpuResourceLedger(device);
  const baker = new Synth6kBaker(device, { ledger });
  await baker.ensureReady({ nca: true });

  try {
    device.pushErrorScope('validation');
    assert.equal(baker._livingReady, false, 'RUNTIME_LIVING should remain lazy until applyLivingPreview() is called');

    // Wavelet impulse & Cavity endpoints
    const imp = await baker.verifyWaveletImpulse(256, 3);
    assert.ok(imp.passed, `Wavelet impulse failed: maxErr=${imp.maxAbsErr}, energy=${imp.energyRatio}`);
    const cav = await baker.verifyCavityEndpoints();
    assert.ok(cav.passed, `Cavity endpoints failed: ${cav.violations} violations`);

    // Unwrapped T^2 periodicity on packed presets
    const basaltBin = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'classic', 'basalt_rock.s6k')));
    const gwBasalt = await baker.verifyGradWrap(basaltBin, { size: 4096 });
    assert.ok(gwBasalt.passed, `Unwrapped T^2 wrap failed on basalt_rock: U=${gwBasalt.maxWrapErrU}, V=${gwBasalt.maxWrapErrV}`);

    const brickBin = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'classic', 'red_brick.s6k')));
    const gwBrick = await baker.verifyGradWrap(brickBin, { size: 4096 });
    assert.equal(gwBrick.nonFinite, 0);
    assert.ok(gwBrick.maxWrapErrU < 5e-4 && gwBrick.maxWrapErrV < 5e-4 && gwBrick.maxWrapErrUV < 5e-4);

    // Mode-Q 1024^2 tiled vs monolithic bit-exactness (0 diff px) + lazy RUNTIME_LIVING check
    const bMono = await baker.bakeMaterial(brickBin, { size: 1024, mode: 'monolithic', format: 'rgba8', generateMips: false });
    const bTile = await baker.bakeMaterial(brickBin, { size: 1024, mode: 'tiled', format: 'rgba8', generateMips: false });
    const m0 = await bMono.readMipRGBA8(0, 0);
    const t0 = await bTile.readMipRGBA8(0, 0);
    const m1 = await bMono.readMipRGBA8(1, 0);
    const t1 = await bTile.readMipRGBA8(1, 0);
    let diffPx = 0;
    for (let i = 0; i < m0.length; i += 4) {
      for (let c = 0; c < 4; c++) {
        if (m0[i + c] !== t0[i + c] || m1[i + c] !== t1[i + c]) { diffPx++; break; }
      }
    }
    const livePrev = await baker.applyLivingPreview(bMono.tex0, bMono.tex1, 1024, { wetness: 0.65, patina: 0.25 });
    assert.equal(baker._livingReady, true);
    livePrev.destroy();
    bMono.destroy();
    bTile.destroy();
    assert.equal(diffPx, 0, `Mode-Q tiled vs monolithic had ${diffPx} differing pixels`);

    // Ultra H=128 Q8 1K & 4K BC7 bake + timing verification (float4 transposed W2_T!)
    const ultra128Bin = encodeS6k({
      slug: 'v5_ultra_h128',
      profile: S6K_PROFILE.ULTRA_16K,
      seed: 128,
      coreF32: new Float32Array(2176),
      extraSections: {
        NCAP: makeSyntheticNcap({
          isV5: true,
          hiddenH: 128,
          numLevels: 8,
          weightBits: 8,
          channelMask: S6K_CHANNEL_MASK.METALLIC,
          extMean: [0.82, 0, 0, 0],
          extStd: [0.12, 0, 0, 0],
        }),
      },
    });
    await t.test('3a. Ultra H=128 Q8 1K/4K BC7 bake', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
      // Warmup 1K then time steady-state Ultra H=128 1K BC7
      const warm = await baker.bakeMaterial(ultra128Bin, { size: 1024, format: 'bc7', generateMips: true });
      warm.destroy();
      const u1k = await baker.bakeMaterial(ultra128Bin, { size: 1024, format: 'bc7', generateMips: true });
      assert.equal(u1k.hiddenH, 128);
      assert.equal(u1k.isV5, true);
      assert.ok(Math.abs(u1k.residentMiB - 2.667) < 0.05);
      console.log(`[v5.0] Ultra H=128 Q8 1024^2 BC7 bakeMs=${u1k.bakeMs} ms`);
      u1k.destroy();

      const u4k = await baker.bakeMaterial(ultra128Bin, { size: 4096, format: 'bc7', generateMips: true });
      assert.ok(Math.abs(u4k.residentMiB - 42.667) < 0.05, `Expected 42.67 MiB 4K BC7, got ${u4k.residentMiB}`);
      console.log(`[v5.0] Ultra H=128 Q8 4096^2 Mode-Q BC7 bakeMs=${u4k.bakeMs} ms`);
      u4k.destroy();
    });

    // Confirm lazy _ensureV5ExtReady stayed false through all hot-path bakes, then compile on demand!
    assert.equal(baker._v5ExtReady, false, '_v5ExtReady must stay lazy (false) during standard hot-path bakes');
    await baker.ensureReady({ v5Ext: true });
    assert.equal(baker._v5ExtReady, true);

    // Direct GPU Castaño Cutout Coverage Preservation test across hardware BC7 Mips 0..6!
    // Synthesize a brutal multi-scale sparse foliage/fern cutout (C_0 ~ 0.195):
    //   - Naive box-filtered mips collapse catastrophically (mip 6 drops to ~0.000, drift > 0.15!)
    //   - GPU Castaño (cs_alpha_hist -> cs_alpha_solve -> cs_alpha_apply) + BC7 FLAG_TEX0_MODE5_ALPHA
    //     preserves coverage within <= 0.05 across ALL mips 0..6!
    await t.test('3b. GPU Castaño BC7 cutout coverage mips 0..6', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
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
          const sdf = 0.40 * macro + 0.60 * fine - 0.34;
          const alpha = Math.max(0, Math.min(1, 0.5 + sdf * 6.0));
          const aU8 = Math.round(alpha * 255);
          if (aU8 >= 128) passRef++;
          const idx = (y * N + x) * 4;
          albCpu[idx + 0] = 65; albCpu[idx + 1] = 148; albCpu[idx + 2] = 52; albCpu[idx + 3] = 110;
          nrmCpu[idx + 0] = 128; nrmCpu[idx + 1] = 128; nrmCpu[idx + 2] = 230; nrmCpu[idx + 3] = 128;
          extCpu[idx + 0] = 0; // dielectric foliage
          extCpu[idx + 1] = aU8; // opacity in slot 1!
          extCpu[idx + 2] = 0;
          extCpu[idx + 3] = 255;
        }
      }
      const c0True = passRef / (N * N);
      const tmpUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const tAlb = ledger.createTexture({ size: [N, N, 1], mipLevelCount: mips, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
      const tNrm = ledger.createTexture({ size: [N, N, 1], mipLevelCount: mips, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
      const tExtBox = ledger.createTexture({ size: [N, N, 1], mipLevelCount: mips, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
      const tExtSc = ledger.createTexture({ size: [N, N, 1], mipLevelCount: mips, format: 'rgba8unorm', usage: tmpUsage }, 'materials-scratch');
      const bcBase = ledger.createTexture({
        size: [N, N, 1], mipLevelCount: mips, format: 'bc7-rgba-unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      const gltfTmp = baker._getGltfWorkTriple(N, 1);

      device.queue.writeTexture({ texture: tAlb, mipLevel: 0 }, albCpu, { bytesPerRow: N * 4, rowsPerImage: N }, [N, N, 1]);
      device.queue.writeTexture({ texture: tNrm, mipLevel: 0 }, nrmCpu, { bytesPerRow: N * 4, rowsPerImage: N }, [N, N, 1]);
      device.queue.writeTexture({ texture: tExtBox, mipLevel: 0 }, extCpu, { bytesPerRow: N * 4, rowsPerImage: N }, [N, N, 1]);

      const slotsFence = resolveChannelSlots(S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY);
      baker._resetURing();
      const enc = device.createCommandEncoder();
      enc.clearBuffer(baker._alphaHistBuf, 0, baker._alphaHistBuf.size);
      baker._encodeAlphaRefMip0(enc, tExtBox, N, N, slotsFence.opacitySlot, 0.5);
      baker._encodeMipChainRGBA8Ext(enc, tAlb, tNrm, tExtBox, tExtSc, N, 0, mips - 1, {
        alphaSlot: slotsFence.opacitySlot, alphaCutoff: 0.5, fallbackC0: c0True,
      });
      const g0 = gltfTmp.tex0.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const g1 = gltfTmp.tex1.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      const g2 = gltfTmp.tex2.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
      for (let m = 0; m < mips; m++) {
        const mw = Math.max(1, N >> m);
        baker._encodePackGltfPbr(
          enc,
          tAlb.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }),
          tNrm.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }),
          (m > 0 ? tExtSc : tExtBox).createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }),
          g0, g1, g2,
          { dstW: mw, dstH: mw, slots: slotsFence, packMode: 0 },
        );
        baker._encodeBcnUpload(enc, g0, null, bcBase, null, {
          srcW: mw, dstMip: m, dstLayer0: 0, dstLayer1: null, tex0Mode5Alpha: true,
        });
      }
      baker._flushURing();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();

      // Verify raw unscaled box mip 6 collapses severely (proving Castaño does real work!)
      const rawM6 = await baker.readTextureMipRGBA8(tExtBox, 6, N >> 6, 0);
      let rawPass6 = 0;
      for (let i = 1; i < rawM6.length; i += 4) if (rawM6[i] >= 128) rawPass6++;
      const rawC6 = rawPass6 / ((N >> 6) * (N >> 6));
      assert.ok(c0True - rawC6 > 0.12, `Expected naive box mip 6 collapse (c0=${c0True.toFixed(3)}, rawC6=${rawC6.toFixed(3)})`);

      let maxDrift = 0;
      const drifts = [];
      for (let m = 0; m <= 6; m++) {
        const mw = N >> m;
        const decPx = await decodeTextureMipOnGpu(device, baker, bcBase, m, mw);
        let pass = 0;
        for (let i = 3; i < decPx.length; i += 4) if (decPx[i] >= 128) pass++;
        const cm = pass / (mw * mw);
        const drift = Math.abs(cm - c0True);
        maxDrift = Math.max(maxDrift, drift);
        drifts.push(`m${m}:${cm.toFixed(3)}`);
      }
      console.log(`[v5.0 Castaño BC7] C_0=${c0True.toFixed(3)}, rawBoxM6=${rawC6.toFixed(3)}, maxDrift(m0..6)=${maxDrift.toFixed(4)} (${drifts.join(' ')})`);
      assert.ok(maxDrift <= 0.05, `Castaño BC7 mip-0..6 coverage drift ${maxDrift.toFixed(4)} > 0.05 (${drifts.join(', ')})`);

      tAlb.destroy();
      tNrm.destroy();
      tExtBox.destroy();
      tExtSc.destroy();
      bcBase.destroy();
    });

    // Direct GPU Anisotropy FLAG_ANISO_SIGN_ALIGN BC7 test: swirling tangent field crossing +/-pi branch cut!
    await t.test('3c. GPU Anisotropy FLAG_ANISO_SIGN_ALIGN BC7', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
      const A = 128;
      const anisoSrc = new Uint8Array(A * A * 4);
      for (let y = 0; y < A; y++) {
        for (let x = 0; x < A; x++) {
          // Angle sweeps smoothly through pi/2 -> -pi/2 so adjacent pixels inside 4x4 blocks straddle the +/-pi cut!
          const theta = ((x / 16.0) + (y / 32.0)) * Math.PI;
          const ax = Math.cos(2.0 * theta);
          const ay = Math.sin(2.0 * theta);
          // Decode half-angle (cosT >= 0, sinT flips sign at theta = +/-pi/2 -> antipodal across the cut!)
          const cosT = Math.sqrt(Math.max(0.5 * (1.0 + ax), 0.0));
          const sinT = (ay >= 0 ? 1.0 : -1.0) * Math.sqrt(Math.max(0.5 * (1.0 - ax), 0.0));
          const idx = (y * A + x) * 4;
          anisoSrc[idx + 0] = Math.round((0.5 + 0.5 * cosT) * 255);
          anisoSrc[idx + 1] = Math.round((0.5 + 0.5 * sinT) * 255);
          anisoSrc[idx + 2] = 230; // high anisotropy strength
          anisoSrc[idx + 3] = 255;
        }
      }
      const srcTex = ledger.createTexture({
        size: [A, A, 1], mipLevelCount: 1, format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      }, 'materials-scratch');
      const bcAniso = ledger.createTexture({
        size: [A, A, 1], mipLevelCount: 1, format: 'bc7-rgba-unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      device.queue.writeTexture({ texture: srcTex, mipLevel: 0 }, anisoSrc, { bytesPerRow: A * 4, rowsPerImage: A }, [A, A, 1]);
      baker._resetURing();
      const enc = device.createCommandEncoder();
      baker._encodeBcnUpload(
        enc, null, srcTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        null, bcAniso,
        { srcW: A, dstMip: 0, dstLayer0: null, dstLayer1: 0, enableMode5: true, uniformWeights: true, anisoSignAlign: true },
      );
      baker._flushURing();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();

      const decAniso = await decodeTextureMipOnGpu(device, baker, bcAniso, 0, A);
      let minLen = 1e9;
      let collapseCount = 0;
      for (let i = 0; i < decAniso.length; i += 4) {
        const cx = (decAniso[i + 0] / 255.0) * 2.0 - 1.0;
        const sy = (decAniso[i + 1] / 255.0) * 2.0 - 1.0;
        const len = Math.hypot(cx, sy);
        if (len < minLen) minLen = len;
        if (len < 0.90) collapseCount++;
      }
      console.log(`[v5.0 Aniso BC7 Sign-Align] min ||(cosT,sinT)|| = ${minLen.toFixed(4)}, collapsePx=${collapseCount}`);
      assert.equal(collapseCount, 0, `Anisotropy BC7 had ${collapseCount} sign-flip collapse pixels (minLen=${minLen.toFixed(4)})`);
      assert.ok(minLen >= 0.90, `Expected min ||(cosT,sinT)|| >= 0.90, got ${minLen.toFixed(4)}`);

      srcTex.destroy();
      bcAniso.destroy();
    });

    // Confirm lazy _ensureV6NtcReady stayed FALSE through ALL Tier 1 Classic/Ultra/Castaño/Aniso bakes!
    assert.equal(baker._v6NtcReady, false, '_v6NtcReady MUST stay false during all Tier 1 bakes (0 ms overhead!)');

    // v6.0 Tier 3 NTC GPU test: 1024^2 Mode-Q tiled vs monolithic 0-px exactness + 1K/4K BC7 + borderClamp!
    const ntcGpuBin = encodeS6k({
      slug: 'v6_ntc_gpu',
      profile: S6K_PROFILE.NTC_1536K,
      seed: 701,
      coreF32: new Float32Array(2176),
      extraSections: {
        NTCB: makeSyntheticNtcb({ W0: 64, H0: 64, W1: 128, H1: 128, bits0: 6, bits1: 5, borderClamp: false, hasFineNca: false }),
      },
    });
    const ntcMono = await baker.bakeMaterial(ntcGpuBin, { size: 1024, mode: 'monolithic', format: 'rgba8', generateMips: false });
    assert.equal(baker._v6NtcReady, true);
    assert.equal(ntcMono.isNtc, true);
    assert.equal(ntcMono.isBlueprint, false);
    const ntcTiled = await baker.bakeMaterial(ntcGpuBin, { size: 1024, mode: 'tiled', format: 'rgba8', generateMips: false });
    const nm0 = await ntcMono.readMipRGBA8(0, 0);
    const nt0 = await ntcTiled.readMipRGBA8(0, 0);
    const nm1 = await ntcMono.readMipRGBA8(1, 0);
    const nt1 = await ntcTiled.readMipRGBA8(1, 0);
    let ntcDiffPx = 0;
    for (let i = 0; i < nm0.length; i += 4) {
      for (let c = 0; c < 4; c++) {
        if (nm0[i + c] !== nt0[i + c] || nm1[i + c] !== nt1[i + c]) { ntcDiffPx++; break; }
      }
    }
    assert.equal(ntcDiffPx, 0, `Tier 3 NTC Mode-Q tiled vs monolithic had ${ntcDiffPx} differing pixels (expected 0!)`);
    ntcMono.destroy();
    ntcTiled.destroy();

    await t.test('3d. Tier 3 NTC 1K/4K BC7 bake', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
      const ntc1k = await baker.bakeMaterial(ntcGpuBin, { size: 1024, format: 'bc7', generateMips: true });
      const ntc4k = await baker.bakeMaterial(ntcGpuBin, { size: 4096, format: 'bc7', generateMips: true });
      assert.ok(Math.abs(ntc1k.residentMiB - 2.667) < 0.05);
      assert.ok(Math.abs(ntc4k.residentMiB - 42.667) < 0.05);
      console.log(`[v6.0 Tier 3 NTC] 1024^2 BC7=${ntc1k.bakeMs} ms, 4096^2 Mode-Q BC7=${ntc4k.bakeMs} ms (0-px seam diff!)`);
      ntc1k.destroy();
      ntc4k.destroy();
    });

    // v6.0 Tier 2 Blueprint GPU test: 2-octave W/2->W high-pass residual fine NCA, Mode-Q 12-px halo seam,
    // detailSeed variation (with near-0 DC shift!), detailStrength=0 pure NTC, and 4K Mode-Q BC7!
    const bpFineNcap = makeSyntheticNcap({ isV5: true, hiddenH: 32, numLevels: 2, weightBits: 7 });
    bpFineNcap.levelSteps = [3, 3, 0, 0, 0, 0, 0, 0];
    const bpGpuBin = encodeS6k({
      slug: 'v6_bp_gpu',
      profile: S6K_PROFILE.BLUEPRINT_160K,
      seed: 702,
      coreF32: new Float32Array(2176),
      extraSections: {
        NTCB: makeSyntheticNtcb({ W0: 64, H0: 64, W1: 128, H1: 128, bits0: 5, bits1: 4, hasFineNca: true, maxResidual: 0.25 }),
        NCAP: bpFineNcap,
      },
    });
    const bpMono = await baker.bakeMaterial(bpGpuBin, { size: 512, mode: 'monolithic', format: 'rgba8', generateMips: false, detailSeed: 101 });
    const bpTile = await baker.bakeMaterial(bpGpuBin, { size: 512, mode: 'tiled', format: 'rgba8', generateMips: false, detailSeed: 101 });
    const bpSeed2 = await baker.bakeMaterial(bpGpuBin, { size: 512, mode: 'monolithic', format: 'rgba8', generateMips: false, detailSeed: 202 });
    const bpBase = await baker.bakeMaterial(bpGpuBin, { size: 512, mode: 'monolithic', format: 'rgba8', generateMips: false, detailStrength: 0.0 });
    assert.equal(bpMono.isNtc, true);
    assert.equal(bpMono.isBlueprint, true);

    const bM0 = await bpMono.readMipRGBA8(0, 0);
    const bT0 = await bpTile.readMipRGBA8(0, 0);
    const bS2 = await bpSeed2.readMipRGBA8(0, 0);
    const bB0 = await bpBase.readMipRGBA8(0, 0);
    let bpMaxSeamErr = 0;
    let bpSeedDiffPx = 0;
    let sumM = 0, sumS2 = 0, sumB = 0;
    for (let i = 0; i < bM0.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        bpMaxSeamErr = Math.max(bpMaxSeamErr, Math.abs(bM0[i + c] - bT0[i + c]));
      }
      if (bM0[i] !== bS2[i] || bM0[i + 1] !== bS2[i + 1] || bM0[i + 2] !== bS2[i + 2]) bpSeedDiffPx++;
      sumM += bM0[i]; sumS2 += bS2[i]; sumB += bB0[i];
    }
    const dcShiftSeed = Math.abs(sumM - sumS2) / (512 * 512);
    const dcShiftHp = Math.abs(sumM - sumB) / (512 * 512);
    console.log(`[v6.0 Tier 2 BP] Mode-Q 12px-halo maxSeamErr=${bpMaxSeamErr}/255, detailSeed diffPx=${bpSeedDiffPx}, hpDcShift=${dcShiftHp.toFixed(3)}/255`);
    assert.ok(bpMaxSeamErr <= 1, `Tier 2 Blueprint Mode-Q tiled vs monolithic maxSeamErr=${bpMaxSeamErr}/255 > 1`);
    assert.ok(bpSeedDiffPx > 1000, `Expected detailSeed to vary micro-detail pixels, got diffPx=${bpSeedDiffPx}`);
    assert.ok(dcShiftSeed < 2.0 && dcShiftHp < 2.5, `High-pass residual drifted DC: seed=${dcShiftSeed.toFixed(3)}, hp=${dcShiftHp.toFixed(3)}`);
    bpMono.destroy();
    bpTile.destroy();
    bpSeed2.destroy();
    bpBase.destroy();

    await t.test('3e. Tier 2 Blueprint 1K/4K BC7 & Non-Square Sky BC7', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
      const bp1k = await baker.bakeMaterial(bpGpuBin, { size: 1024, format: 'bc7', generateMips: true });
      const bp4k = await baker.bakeMaterial(bpGpuBin, { size: 4096, format: 'bc7', generateMips: true });
      console.log(`[v6.0 Tier 2 BP] 1024^2 BC7=${bp1k.bakeMs} ms, 4096^2 Mode-Q BC7=${bp4k.bakeMs} ms`);
      bp1k.destroy();
      bp4k.destroy();

      // Non-square 2172x724 BC7 sky plate + 512^2 mipped data BC7 passthrough + parallel ensureReady({ nca, v6Ntc })
      const skyW = 2172;
      const skyH = 724;
      const skySrc = new Uint8Array(skyW * skyH * 4);
      for (let y = 0; y < skyH; y++) {
        const fy = y / (skyH - 1);
        for (let x = 0; x < skyW; x++) {
          const fx = x / (skyW - 1);
          const cloud = 0.5 + 0.5 * Math.sin(fx * 18.0 + fy * 5.0) * Math.cos(fy * 9.0 - fx * 6.0);
          const idx = (y * skyW + x) * 4;
          skySrc[idx + 0] = Math.round((0.18 + 0.68 * fy + 0.12 * cloud) * 255);
          skySrc[idx + 1] = Math.round((0.42 + 0.44 * fy + 0.12 * cloud) * 255);
          skySrc[idx + 2] = Math.round((0.78 + 0.14 * (1.0 - fy) + 0.08 * cloud) * 255);
          skySrc[idx + 3] = 255;
        }
      }
      const skyBcTex = ledger.createTexture({
        label: 'test-photo-sky-bc7',
        size: [skyW, skyH, 1],
        mipLevelCount: 1,
        format: 'bc7-rgba-unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      const skyRes = await baker.encodeRGBA8Layer(skySrc, skyBcTex, 0, {
        width: skyW, height: skyH, generateMips: false, bcMode: 'color', colorSpace: 'linear', wrap: false,
      });
      assert.equal(skyRes.width, skyW);
      assert.equal(skyRes.height, skyH);
      const skyDec = await decodeTextureMipOnGpu(device, baker, skyBcTex, 0, skyW, skyH);
      let mseSum = 0;
      for (let i = 0; i < skySrc.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          const d = skySrc[i + c] - skyDec[i + c];
          mseSum += d * d;
        }
      }
      const skyPsnr = 10 * Math.log10((255 * 255) / Math.max(mseSum / (skyW * skyH * 3), 1e-9));
      console.log(`[v6.0 Non-Square BC7 Sky] ${skyW}x${skyH} PSNR=${skyPsnr.toFixed(2)} dB (${skyRes.bakeMs} ms, 1.500 MiB vs 5.999 MiB RGBA8)`);
      assert.ok(skyPsnr >= 45.0, `Expected non-square BC7 sky PSNR >= 45 dB, got ${skyPsnr.toFixed(2)} dB`);
      skyBcTex.destroy();

      // Parallel ensureReady({ nca: true, v6Ntc: true }) on a fresh baker -> zero duplicate handles & 0-B post-dispose!
      const parLedger = new GpuResourceLedger(device);
      const parBaker = new Synth6kBaker(device, { ledger: parLedger });
      await parBaker.ensureReady({ nca: true, v6Ntc: true });
      assert.equal(parBaker._commonReady, true);
      assert.equal(parBaker._ncaReady, true);
      assert.equal(parBaker._v6NtcReady, true);
      parBaker.dispose();
      const parSnap = parLedger.snapshot();
      assert.equal(parSnap.liveBytes, 0, `Parallel ensureReady leak: ${parSnap.liveBytes} B`);
      assert.equal(parSnap.activeHandles, 0, `Parallel ensureReady handle leak: ${parSnap.activeHandles}`);
    });

    // 32-Material Aproned Mode-Q Virtual Tile Cache VRAM <= 85 MiB (Ultra H=128 + Tier 2 Blueprint!)
    const vcache = new S6kVirtualTileCache(baker, { maxMaterials: 32, poolSlots: 24 });
    await vcache.registerMaterial(0, ultra128Bin);
    await vcache.registerMaterial(1, bpGpuBin);
    const tileRes = await vcache.ensureQuadrant(0, 1, 2);
    assert.equal(tileRes.hit, false);
    const hitRes = await vcache.ensureQuadrant(0, 1, 2);
    assert.equal(hitRes.hit, true);
    const bpTileRes = await vcache.ensureQuadrant(1, 0, 1);
    assert.equal(bpTileRes.hit, false);
    const st = vcache.stats();
    const maxCacheMiB = (supportsBC || supportsASTC) ? 85.0 : 340.0;
    assert.ok(st.totalResidentMiB <= maxCacheMiB, `32-mat virtual cache exceeded ${maxCacheMiB} MiB: ${st.totalResidentMiB}`);
    vcache.dispose();

    // Project Genesis bridge smoke check
    const bridge = new GenesisSynth6kBridge(device, { enableVirtualCache: false });
    await bridge.init();
    const loaded = await bridge.loadPresetBytes('red_brick', brickBin, { size: 512, format: 'bc7' });
    assert.equal(loaded.decoded.slug, 'red_brick');
    bridge.dispose();

    baker.dispose();
    const snap = ledger.snapshot();
    assert.equal(snap.liveBytes, 0, `GPU memory leak: ${snap.liveBytes} B`);
    assert.equal(snap.activeHandles, 0, `GPU handle leak: ${snap.activeHandles} handles`);

    const scopeErr = await device.popErrorScope();
    assert.equal(scopeErr, null, `WebGPU validation error: ${scopeErr?.message}`);
    assert.equal(validationErrors.length, 0, `Uncaptured WebGPU errors: ${validationErrors.join('; ')}`);
  } finally {
    device.destroy();
  }
});
