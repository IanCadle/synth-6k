// Synth-6K v5.0 Standard `@gelatin/engine` (v19-Ready) Integration Test Suite
// Verifies:
//  1. Zero `node:*` / Node-only APIs in all browser-target modules (Vite/Rolldown single-file HTML safe)
//  2. package.json v5.0.0 contract (types, conditional exports, optional @gelatin/engine peerDependency)
//  3. Gelatin GPU context normalization (all 7 context shapes), `Symbol.for('gelatin.gpuVramLedger')` auto-detection,
//     `resolveChannelSlots`, and `packLiveUniform`
//  4. Zero-stall pipelined `bakeAtlasArray` (100% backward compat on real v4.0 island presets + `L37` aux_pack)
//     + pipelined vs serialized bit-exactness + `encodeLayerPairToAtlas`
//  5. Universal 12-ch `bakeGelatinMaterial()` across Cutout+Metallic, Emissive Ramp/RGB (cold-crust leak <= 1e-3),
//     Anisotropy+Metallic (0 BC7 collapse blocks), Thickness, and 2048^2 Mode-Q L7 BC7
//  6. Real `@gelatin/engine` `normalizeMaterial` + `MaterialTextures` drop-in test (when installed nearby)
//  7. 0 WebGPU validation errors & exact 0-byte / 0-handle post-dispose GPU ledger!

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import {
  BLUEPRINT_MAX_BYTES,
  NTC_MAX_BYTES,
  S6K_AUX_TYPE,
  S6K_CHANNEL_MASK,
  S6K_EMISSIVE_MODE,
  S6K_NTCB_FLAG,
  S6K_NTCB_LIMITS,
  S6K_PROFILE,
  S6K_SDK_VERSION,
  W,
  createGelatinSynth6k,
  decodeNtcbSection,
  decodeS6k,
  encodeNtcbSection,
  encodeS6k,
  getGelatinVramLedger,
  mipChainBytesBC,
  mipChainBytesRGBA8,
  packLiveUniform,
  resolveChannelSlots,
  resolveGpuDevice,
} from '../src/gelatin-synth6k.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ISLAND_PRESETS = [
  'sand_dry',
  'sand_wet',
  'basalt_rock',
  'moss_rock',
  'pebbles',
  'volc_cliff',
  'pier_wood',
  'palm_bark',
  'jungle_leaf',
  'reef_coral',
];

function loadPreset(slug) {
  return new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'classic', `${slug}.s6k`)));
}

function makeSyntheticV5Preset(slug, {
  hiddenH = 64,
  numLevels = 8,
  weightBits = 7,
  channelMask = 0,
  extMean = [0, 0, 0, 0],
  extStd = [0, 0, 0, 0],
  alphaCutoff = 0.5,
  alphaSlope = 2.5,
  alphaCoverage0 = 0.35,
  emissiveIntensity = 1.0,
  emissiveRamp = [0.45, 0.06, 0.0, 0.92, 0.35, 0.03, 1.0, 0.92, 0.55],
  harmonics = undefined,
  seed = 42,
  zeroWeights = false,
} = {}) {
  const H = hiddenH;
  const w1_q = new Int8Array(H * 64);
  const w2_q = new Int8Array(16 * H);
  const e_q = new Int8Array(numLevels * H);
  const tb_q = new Int8Array(H);
  const ns_q = new Uint8Array(numLevels * 16);
  if (!zeroWeights) {
    for (let i = 0; i < w1_q.length; i++) w1_q[i] = ((i * 19) % 21) - 10;
    for (let i = 0; i < w2_q.length; i++) w2_q[i] = ((i * 11) % 19) - 9;
    for (let i = 0; i < e_q.length; i++) e_q[i] = ((i * 7) % 25) - 12;
    tb_q.fill(2);
    ns_q.fill(18);
  }
  return encodeS6k({
    slug,
    profile: hiddenH > 64 ? S6K_PROFILE.ULTRA_16K : S6K_PROFILE.CLASSIC_6K,
    seed,
    coreF32: new Float32Array(2176),
    extraSections: {
      NCAP: {
        isV5: true,
        hiddenH: H,
        numLevels,
        weightBits,
        channelMask,
        extMean,
        extStd,
        ...(channelMask & S6K_CHANNEL_MASK.OPACITY ? { alphaCutoff, alphaSlope, alphaCoverage0 } : null),
        ...(channelMask & (S6K_CHANNEL_MASK.EMISSIVE_RAMP | S6K_CHANNEL_MASK.EMISSIVE_RGB) ? { emissiveIntensity, emissiveRamp } : null),
        ...(harmonics ? { harmonics } : null),
        levelSteps: [8, 6, 6, 4, 4, 4, 4, numLevels >= 8 ? 4 : 0],
        anchorGain: [0, 0.4, 0.2, 0.1, 0, 0, 0, 0],
        outMean: [0.46, 0.05, -0.02, 0.62, 0, 0, 0.86, 0.5],
        outStd: [0.14, 0.05, 0.04, 0.12, 0.22, 0.22, 0.10, 0.20],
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
      },
    },
  });
}

async function decodeTexMipOnGpu(device, baker, tex, mip, w) {
  const outTex = device.createTexture({
    size: [w, w, 1], mipLevelCount: 1, format: 'rgba8unorm',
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
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(w / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    return await baker.readTextureMipRGBA8(outTex, 0, w, 0);
  } finally {
    outTex.destroy();
  }
}

function srgbToLin(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function makeSyntheticV6NtcbPreset(slug, {
  profile = S6K_PROFILE.NTC_1536K,
  W0 = 64,
  H0 = 64,
  W1 = 128,
  H1 = 128,
  bits0 = 5,
  bits1 = 4,
  borderClamp = false,
  hasFineNca = false,
  channelMask = 0,
  extMean = [0, 0, 0, 0],
  extStd = [0, 0, 0, 0],
  alphaCutoff = 0.5,
  alphaSlope = 2.5,
  alphaCoverage0 = 0.5,
  emissiveIntensity = 1.0,
  zeroWeights = false,
  seed = 611,
} = {}) {
  const qMax0 = (1 << bits0) - 1;
  const qMax1 = (1 << bits1) - 1;
  const g0_q = new Uint8Array(16 * W0 * H0);
  const g1_q = new Uint8Array(8 * W1 * H1);
  for (let c = 0; c < 16; c++) {
    const base = c * W0 * H0;
    for (let y = 0; y < H0; y++) {
      for (let x = 0; x < W0; x++) {
        const v = 0.5 + 0.45 * Math.sin(2 * Math.PI * ((1 + (c % 3)) * x / W0 + (1 + ((c >> 2) % 3)) * y / H0) + c * 0.5);
        g0_q[base + y * W0 + x] = Math.round(v * qMax0);
      }
    }
  }
  for (let c = 0; c < 8; c++) {
    const base = c * W1 * H1;
    for (let y = 0; y < H1; y++) {
      for (let x = 0; x < W1; x++) {
        const v = 0.5 + 0.42 * Math.cos(2 * Math.PI * ((3 + (c % 4)) * x / W1 - (2 + (c % 3)) * y / H1) + c * 0.7);
        g1_q[base + y * W1 + x] = Math.round(v * qMax1);
      }
    }
  }
  const w0_q = new Int8Array(64 * 56);
  const w1_q = new Int8Array(64 * 64);
  const w2_q = new Int8Array(16 * 64);
  if (!zeroWeights) {
    for (let i = 0; i < w0_q.length; i++) w0_q[i] = ((i * 23) % 41) - 20;
    for (let i = 0; i < w1_q.length; i++) w1_q[i] = ((i * 19) % 37) - 18;
    for (let i = 0; i < w2_q.length; i++) w2_q[i] = ((i * 11) % 31) - 15;
  }
  const b2 = new Float32Array(16);
  b2[15] = 1.2;
  const ntcb = {
    W0, H0, W1, H1, bits0, bits1, borderClamp, hasFineNca, channelMask, maxResidual: 0.25,
    outMean: [0.5, 0.03, -0.02, 0.62, 0, 0, 0.88, 0.5],
    outStd: [0.2, 0.1, 0.08, 0.14, 0.22, 0.22, 0.09, 0.2],
    extMean, extStd,
    alphaCutoff, alphaSlope, alphaCoverage0, emissiveIntensity,
    emissiveRamp: [0.4, 0.05, 0.0, 0.9, 0.35, 0.02, 1.0, 0.92, 0.65],
    g0Min: new Float32Array(16).fill(-1.0),
    g0Scale: new Float32Array(16).fill(2.0 / qMax0),
    g1Min: new Float32Array(8).fill(-1.0),
    g1Scale: new Float32Array(8).fill(2.0 / qMax1),
    w0_s: new Float32Array(64).fill(0.015),
    b0: new Float32Array(64).fill(0.1),
    w1_s: new Float32Array(64).fill(0.015),
    b1: new Float32Array(64).fill(0.05),
    w2_s: new Float32Array(16).fill(0.03),
    b2, w0_q, w1_q, w2_q, g0_q, g1_q,
  };
  const extraSections = { NTCB: ntcb };
  if (hasFineNca) {
    const H = 32;
    const w1n = new Int8Array(H * 64);
    const w2n = new Int8Array(16 * H);
    const en = new Int8Array(2 * H);
    const tbn = new Int8Array(H).fill(2);
    const nsn = new Uint8Array(2 * 16).fill(18);
    if (!zeroWeights) {
      for (let i = 0; i < w1n.length; i++) w1n[i] = ((i * 17) % 19) - 9;
      for (let i = 0; i < w2n.length; i++) w2n[i] = ((i * 13) % 17) - 8;
      for (let i = 0; i < en.length; i++) en[i] = ((i * 7) % 21) - 10;
    }
    extraSections.NCAP = {
      isV5: true, hiddenH: H, numLevels: 2, weightBits: 7, channelMask, extMean, extStd,
      alphaCutoff, alphaSlope, alphaCoverage0, emissiveIntensity,
      levelSteps: [3, 3, 0, 0, 0, 0, 0, 0],
      outMean: ntcb.outMean, outStd: ntcb.outStd,
      w1_q: w1n, w1_s: new Float32Array(H).fill(0.01),
      w2_q: w2n, w2_s: new Float32Array(16).fill(0.01),
      e_q: en, e_s: new Float32Array(2).fill(0.01),
      tb_q: tbn, tb_s: 0.01, ns_q: nsn, ns_s: 0.015,
    };
  }
  return encodeS6k({ slug, profile, seed, coreF32: new Float32Array(2176), extraSections });
}

test('1. Browser-safety audit (ZERO node:* imports), package.json v6.1.0 exports & TypeScript declarations', () => {
  const browserFiles = [
    'src/gelatin-synth6k.js',
    'src/s6k-baker.js',
    'src/s6k-codec.js',
    'src/s6k-schema.js',
    'src/s6k-schedules.js',
    'src/s6k-ledger.js',
    'src/s6k-virtual-cache.js',
    'src/s6k-worker-decode.js',
    'src/s6k-decode-worker-entry.js',
    'src/compiled-wgsl.js',
  ];
  for (const rel of browserFiles) {
    const src = readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/(?:from|import)\s*\(?\s*['"]node:/.test(src), false, `${rel} must not contain node:* imports`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${rel} must not call require()`);
    assert.equal(/\bprocess\./.test(src), false, `${rel} must not reference process.*`);
  }

  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, S6K_SDK_VERSION);
  assert.equal(pkg.types, './types/index.d.ts');
  assert.ok(Array.isArray(pkg.files) && pkg.files.length > 0, 'package.json must declare a strict files whitelist');
  assert.equal(pkg.exports['.'].import, './src/gelatin-synth6k.js');
  assert.equal(pkg.exports['.'].types, './types/index.d.ts');
  assert.equal(pkg.exports['./gelatin'].import, './src/gelatin-synth6k.js');
  assert.equal(pkg.exports['./baker'].import, './src/s6k-baker.js');
  assert.equal(pkg.exports['./baker'].types, './types/baker.d.ts');
  assert.equal(pkg.exports['./codec'].import, './src/s6k-codec.js');
  assert.equal(pkg.exports['./codec'].types, './types/codec.d.ts');
  assert.equal(pkg.exports['./schema'].types, './types/schema.d.ts');
  assert.equal(pkg.exports['./ledger'].types, './types/ledger.d.ts');
  assert.equal(pkg.exports['./virtual-cache'].types, './types/virtual-cache.d.ts');
  assert.equal(pkg.exports['./worker'].import, './src/s6k-worker-decode.js');
  assert.equal(pkg.exports['./worker'].types, './types/worker.d.ts');
  assert.equal(pkg.exports['./planner'].import, './src/s6k-pack-planner.js');
  assert.equal(pkg.exports['./planner'].types, './types/planner.d.ts');
  assert.equal(pkg.exports['./presets/*'], './presets/*');
  assert.equal(pkg.peerDependencies['@gelatin/engine'], '>=1.7.0');
  assert.equal(pkg.peerDependenciesMeta['@gelatin/engine'].optional, true);
  assert.ok(pkg.peerDependencies['@webgpu/types'], 'package.json must declare @webgpu/types');

  const dtsBundle = ['index.d.ts', 'baker.d.ts', 'codec.d.ts', 'schema.d.ts', 'ledger.d.ts', 'virtual-cache.d.ts', 'worker.d.ts', 'planner.d.ts']
    .map((f) => {
      const p = path.join(ROOT, 'types', f);
      assert.ok(existsSync(p), `types/${f} missing`);
      return readFileSync(p, 'utf8');
    })
    .join('\n');
  for (const sym of [
    'createGelatinSynth6k',
    'optimiseMaterials',
    'optimizeMaterials',
    'estimateBudgetBounds',
    'bakeGelatinMaterial',
    'bakeAtlasArray',
    'encodeLayerPairToAtlas',
    'packAuxChannel',
    'resolveGpuDevice',
    'resolveChannelSlots',
    'S6K_AUX_TYPE',
    'S6K_CHANNEL_MASK',
    'S6K_EMISSIVE_MODE',
    'S6K_NTCB_FLAG',
    'S6K_NTCB_LIMITS',
    'S6K_SDK_VERSION',
    'BLUEPRINT_MAX_BYTES',
    'NTC_MAX_BYTES',
    'encodeNtcbSection',
    'decodeNtcbSection',
    'detailSeed',
    'detailStrength',
    'emissiveTexture',
    'anisotropyTexture',
    'alphaCutoff',
    'emissiveIntensity',
  ]) {
    assert.ok(dtsBundle.includes(sym), `types/*.d.ts missing declaration for ${sym}`);
  }
});

test('2. Gelatin v19 device context resolution, VRAM ledger auto-detection, resolveChannelSlots & packLiveUniform', () => {
  const fakeDev = { createBuffer() {}, createTexture() {} };
  assert.equal(resolveGpuDevice(fakeDev), fakeDev);
  assert.equal(resolveGpuDevice({ device: fakeDev }), fakeDev);
  assert.equal(resolveGpuDevice({ renderer: { device: fakeDev } }), fakeDev);
  assert.equal(resolveGpuDevice({ gpu: { device: fakeDev } }), fakeDev);
  assert.equal(resolveGpuDevice({ getDevice: () => fakeDev }), fakeDev);
  assert.equal(resolveGpuDevice({ renderer: { getDevice: () => fakeDev } }), fakeDev);
  assert.equal(resolveGpuDevice({ gpu: { getDevice: () => fakeDev } }), fakeDev);
  assert.throws(() => resolveGpuDevice(null), TypeError);
  assert.throws(() => resolveGpuDevice({}), TypeError);

  const slots = resolveChannelSlots(S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY | S6K_CHANNEL_MASK.ANISOTROPY);
  assert.equal(slots.extCount, 4);
  assert.equal(slots.metallicSlot, 0);
  assert.equal(slots.opacitySlot, 1);
  assert.equal(slots.anisoSlot, 2);
  assert.throws(() => resolveChannelSlots(S6K_CHANNEL_MASK.EMISSIVE_RAMP | S6K_CHANNEL_MASK.EMISSIVE_RGB), RangeError);

  const mockGelatinLedger = {
    snapshot: () => ({ liveBytes: 2097152, peakBytes: 4194304, liveMB: 2.0, peakMB: 4.0, liveTextures: 2, liveBuffers: 1 }),
  };
  const fakeGelatinDev = {
    createBuffer() {},
    createTexture() {},
    [Symbol.for('gelatin.gpuVramLedger')]: mockGelatinLedger,
  };
  assert.equal(getGelatinVramLedger(fakeGelatinDev), mockGelatinLedger);
  const s6kAuto = createGelatinSynth6k({ gpu: { device: fakeGelatinDev } });
  assert.equal(s6kAuto.hasGelatinLedger, true);
  assert.equal(s6kAuto.ledger, null);
  const gSnap = s6kAuto.vramSnapshot();
  assert.equal(gSnap.source, 'gelatin');
  assert.equal(gSnap.steadyMiB, 2.0);
  assert.equal(gSnap.activeHandles, 3);

  const basalt = decodeS6k(loadPreset('basalt_rock'));
  const reuse = new Float32Array(16);
  const u = packLiveUniform({ wetness: 0.72, patina: 0.35, edgeWear: 0.15, roughBias: -0.08, preset: basalt }, reuse);
  assert.equal(u, reuse);
  assert.equal(u.byteLength, 64);
  assert.ok(Math.abs(u[0] - 0.72) < 1e-6);
  assert.ok(Math.abs(u[4] - basalt.coreF32[W.LIVE_MOSS_KC]) < 1e-6);
});

test('3. Live Dawn WebGPU: v6.0 12-ch bakeGelatinMaterial, Tier 1/2/3 atlas compat, optional @gelatin/engine drop-in & 0-B leak', async (t) => {
  const { device, supportsBC } = await createDawnDevice();
  const validationErrors = [];
  device.addEventListener?.('uncapturederror', (e) => {
    validationErrors.push(e.error?.message || String(e));
  });

  const s6k = createGelatinSynth6k({ getDevice: () => device }, { label: 'uw-island-v5-test' });
  assert.equal(s6k.supportsBC, supportsBC);
  assert.ok(s6k.ledger);

  try {
    device.pushErrorScope('validation');

    const bins = Object.fromEntries(ISLAND_PRESETS.map((slug) => [slug, loadPreset(slug)]));
    const realRust = loadPreset('coarse_rust');
    const realLeaf = loadPreset('jungle_leaf');
    const realGrass = loadPreset('grass_turf');

    // 1. Backward-compat pipelined 23-layer 1024^2 BC7 atlas using REAL v4.0 island presets + L22 aux_pack!
    const proc512 = new Uint8Array(512 * 512 * 4);
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const i = (y * 512 + x) * 4;
        proc512[i + 0] = (128 + Math.round(48 * Math.sin((x / 512) * Math.PI * 8))) & 0xff;
        proc512[i + 1] = (128 + Math.round(48 * Math.cos((y / 512) * Math.PI * 8))) & 0xff;
        proc512[i + 2] = 140;
        proc512[i + 3] = ((x + y) & 255);
      }
    }
    const slots = [
      { layer: 0, source: proc512, srcWidth: 512, srcHeight: 512, colorSpace: 'linear', bcMode: 'data', name: 'proc_sand' },
      { layer: 1, source: proc512, srcWidth: 512, srcHeight: 512, colorSpace: 'linear', bcMode: 'color', name: 'swash_foam' },
      { preset: bins.sand_dry,    albedoRoughLayer: 2,  normalAoHeightLayer: 3 },
      { preset: bins.sand_wet,    albedoRoughLayer: 4,  normalAoHeightLayer: 5 },
      { preset: bins.basalt_rock, albedoRoughLayer: 6,  normalAoHeightLayer: 7 },
      { preset: bins.moss_rock,   albedoRoughLayer: 8,  normalAoHeightLayer: 9 },
      { preset: realGrass,        albedoRoughLayer: 10, normalAoHeightLayer: 11, auxChannel: 2, name: 'grass_turf' },
      { preset: realRust,         albedoRoughLayer: 12, normalAoHeightLayer: 13, auxChannel: 0, name: 'coarse_rust' },
      { preset: bins.pier_wood,   albedoRoughLayer: 14, normalAoHeightLayer: 15 },
      { preset: bins.palm_bark,   albedoRoughLayer: 16, normalAoHeightLayer: 17 },
      { preset: realLeaf,         albedoRoughLayer: 18, auxChannel: 1, name: 'jungle_leaf' },
      { preset: bins.reef_coral,  albedoRoughLayer: 19, normalAoHeightLayer: null },
      { preset: bins.pebbles,     albedoRoughLayer: 20, seedOffset: 7 },
      { preset: bins.volc_cliff,  albedoRoughLayer: 21, seedOffset: 13 },
    ];
    const atlas = await s6k.bakeAtlasArray(slots, {
      size: 1024, format: 'bc7', generateMips: true, layerCount: 23, auxLayer: 22, label: 'uw-v5-compat-bc7',
    });
    assert.equal(atlas.layerCount, 23);
    assert.equal(atlas.auxLayer, 22);
    assert.equal(atlas.residentBytes, (supportsBC ? mipChainBytesBC(1024, 16) : mipChainBytesRGBA8(1024)) * 23);
    for (const lyr of [0, 1, 2, 10, 12, 18, 22]) {
      const m0 = await s6k.baker.readTextureMipRaw(atlas.texture, 0, 1024, lyr, atlas.isBC);
      assert.ok(m0.some((b) => b !== 0), `Layer ${lyr} mip 0 unexpectedly all-zero`);
    }
    const solidA = new Uint8Array(64 * 64 * 4).fill(200);
    const solidB = new Uint8Array(64 * 64 * 4).fill(80);
    const pairRes = await s6k.encodeLayerPairToAtlas(solidA, 0, solidB, 0, atlas, 0, 1, {
      srcWidthA: 64, srcHeightA: 64, srcWidthB: 64, srcHeightB: 64, colorSpace: 'linear', bcModeA: 'color', bcModeB: 'data',
    });
    assert.deepEqual(pairRes.layers, [0, 1]);
    console.log(`[gelatin-integration v6.0] 23-layer 1024^2 v4.0 compat atlas (float4 W2_T): totalBakeMs=${atlas.totalBakeMs} ms`);
    assert.equal(s6k.baker._v5ExtReady, false, 'bakeAtlasArray must NOT eagerly compile lazy v5 extended pipelines');
    assert.equal(s6k.baker._v6NtcReady, false, 'bakeAtlasArray Tier 1 must NOT compile lazy v6 NTC_BLUEPRINT pipelines');
    atlas.dispose();

    // 2. Real trained v4.0 Aux presets bit-exact pipelined vs serialized + means check
    const auxSlots = [
      { preset: realRust,  albedoRoughLayer: 0, normalAoHeightLayer: 1, auxChannel: 0 },
      { preset: realLeaf,  albedoRoughLayer: 2, normalAoHeightLayer: 3, auxChannel: 1 },
      { preset: realGrass, albedoRoughLayer: 4, normalAoHeightLayer: 5, auxChannel: 2 },
    ];
    const pAtlas = await s6k.bakeAtlasArray(auxSlots, { size: 256, format: 'rgba8', layerCount: 7, auxLayer: 6, pipeline: true });
    const sAtlas = await s6k.bakeAtlasArray(auxSlots, { size: 256, format: 'rgba8', layerCount: 7, auxLayer: 6, pipeline: false });
    for (const lyr of [0, 1, 2, 3, 4, 5, 6]) {
      assert.deepEqual(
        await s6k.baker.readTextureMipRGBA8(pAtlas.texture, 0, 256, lyr),
        await s6k.baker.readTextureMipRGBA8(sAtlas.texture, 0, 256, lyr),
        `Pipelined vs serialized mismatch on layer ${lyr}`,
      );
    }
    const nPx = 256 * 256 * 255;
    const auxPx = await s6k.baker.readTextureMipRGBA8(pAtlas.texture, 0, 256, 6);
    let rR = 0, gL = 0, bG = 0;
    for (let i = 0; i < auxPx.length; i += 4) { rR += auxPx[i]; gL += auxPx[i + 1]; bG += auxPx[i + 2]; }
    assert.ok(rR / nPx > 0.15 && rR / nPx < 0.75, `v4.0 compat coarse_rust.r=${(rR / nPx).toFixed(3)}`);
    assert.ok(gL / nPx > 0.45 && gL / nPx < 0.90, `v4.0 compat jungle_leaf.g=${(gL / nPx).toFixed(3)}`);
    assert.ok(bG / nPx > 0.40 && bG / nPx < 0.88, `v4.0 compat grass_turf.b=${(bG / nPx).toFixed(3)}`);
    pAtlas.dispose();
    sAtlas.dispose();

    // 3. Universal 12-Ch v5.0 bakeGelatinMaterial() verification across ALL new physical channels!
    const VALID_GELATIN_KEYS = new Set([
      'color', 'roughness', 'metallic', 'normalStrength', 'aoStrength',
      'baseColorTexture', 'normalTexture', 'metallicRoughnessTexture', 'occlusionTexture',
      'alphaMode', 'alphaCutoff', 'doubleSided',
      'emissiveTexture', 'emissive', 'emissiveIntensity',
      'anisotropyTexture', 'anisotropy', 'anisoAngle',
      'thicknessTexture', 'thickness',
    ]);

    // 3a. Cutout + Metallic (chainlink fence archetype) -> Castaño BC7 mips + ONLY active slots allocated!
    const fencePreset = makeSyntheticV5Preset('v5_fence_test', {
      channelMask: S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY,
      extMean: [0.88, -0.05, 0, 0],
      extStd: [0.08, 0.55, 0, 0],
      alphaCutoff: 0.5,
      alphaSlope: 2.5,
      alphaCoverage0: 0.45,
      seed: 401,
    });
    const matFence = await s6k.bakeGelatinMaterial(fencePreset, { size: 256, format: 'bc7', includeHeight: false });
    assert.equal(s6k.baker._v5ExtReady, true);
    assert.equal(matFence.hasMetallic, true);
    assert.equal(matFence.hasOpacity, true);
    assert.equal(matFence.hasEmissive, false);
    assert.equal(matFence.hasAnisotropy, false);
    assert.equal(matFence.hasThickness, false);
    assert.equal(matFence.heightTexture, null);
    assert.equal(matFence.emissiveTexture, null);
    assert.equal(matFence.anisotropyTexture, null);
    assert.equal(matFence.thicknessTexture, null);
    assert.equal(matFence.materialProps.alphaMode, 'MASK');
    assert.equal(matFence.materialProps.alphaCutoff, 0.5);
    assert.equal(matFence.materialProps.doubleSided, true);
    for (const k of Object.keys(matFence.materialProps)) assert.ok(VALID_GELATIN_KEYS.has(k), `Invalid Gelatin key: ${k}`);
    await t.test('3a. Tier 1 Fence Cutout BC7 Castaño mips 0..5', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
      const m0Px = await decodeTexMipOnGpu(device, s6k.baker, matFence.baseColorTexture, 0, 256);
      let pass0 = 0;
      for (let i = 3; i < m0Px.length; i += 4) if (m0Px[i] >= 128) pass0++;
      const c0 = pass0 / (256 * 256);
      assert.ok(c0 > 0.05 && c0 < 0.95, `Expected partial cutout coverage on synthetic fence, got ${c0.toFixed(3)}`);
      for (let m = 1; m <= 5; m++) {
        const mw = 256 >> m;
        const mp = await decodeTexMipOnGpu(device, s6k.baker, matFence.baseColorTexture, m, mw);
        let pm = 0;
        for (let i = 3; i < mp.length; i += 4) if (mp[i] >= 128) pm++;
        const drift = Math.abs(pm / (mw * mw) - c0);
        assert.ok(drift <= 0.05, `bakeGelatinMaterial cutout BC7 mip ${m} drift ${drift.toFixed(4)} > 0.05`);
      }
    });

    // 3b. HDR Emissive Ramp (0x08) with cold crust (zeroWeights + extMean <= 0.01 -> exact 0.0 leak post-emissiveIntensity & post-BC7!)
    const coldCrustPreset = makeSyntheticV5Preset('v5_lava_cold', {
      channelMask: S6K_CHANNEL_MASK.EMISSIVE_RAMP,
      extMean: [0.01, 0, 0, 0], // strictly below 0.025 deadzone!
      extStd: [0.0, 0, 0, 0],
      emissiveIntensity: 8.0,
      zeroWeights: true,
      seed: 402,
    });
    const matCold = await s6k.bakeGelatinMaterial(coldCrustPreset, { size: 128, format: 'bc7', includeHeight: false });
    assert.equal(matCold.hasEmissive, true);
    assert.ok(matCold.emissiveTexture);
    assert.deepEqual(matCold.materialProps.emissive, [1, 1, 1]);
    assert.ok(Math.abs(matCold.materialProps.emissiveIntensity - 8.0) < 0.05);
    assert.equal(matCold.anisotropyTexture, null);
    assert.equal(matCold.thicknessTexture, null);
    const coldPx = await decodeTexMipOnGpu(device, s6k.baker, matCold.emissiveTexture, 0, 128);
    let maxLeakLin = 0;
    for (let i = 0; i < coldPx.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const lin = srgbToLin(coldPx[i + c] / 255.0) * matCold.emissiveIntensity;
        if (lin > maxLeakLin) maxLeakLin = lin;
      }
    }
    assert.ok(maxLeakLin <= 1e-3, `Emissive cold-crust leak ${maxLeakLin} > 1e-3 linear post-BC7`);
    console.log(`[gelatin-integration v5.0] Cold-crust emissive leak post-BC7 & post-8x HDR = ${maxLeakLin.toFixed(6)}`);
    matCold.dispose();

    // 3c. HDR Emissive RGB (0x10) glowing + hue-preserving radial deadzone check
    const emRgbPreset = makeSyntheticV5Preset('v5_em_rgb', {
      channelMask: S6K_CHANNEL_MASK.EMISSIVE_RGB,
      extMean: [0.65, 0.35, -0.15, 0],
      extStd: [0.15, 0.10, 0.08, 0],
      emissiveIntensity: 5.0,
      seed: 403,
    });
    const matEmRgb = await s6k.bakeGelatinMaterial(emRgbPreset, { size: 128, format: 'rgba8', includeHeight: false });
    assert.equal(matEmRgb.hasEmissive, true);
    const emPx = await s6k.baker.readTextureMipRGBA8(matEmRgb.emissiveTexture, 0, 128, 0);
    let emMax = 0;
    for (let i = 0; i < emPx.length; i += 4) emMax = Math.max(emMax, emPx[i], emPx[i + 1], emPx[i + 2]);
    assert.ok(emMax > 120, `Expected bright HDR emissive RGB output, got max=${emMax}`);

    // 3d. Anisotropy + Metallic (0x01 | 0x20, Ultra H=128 Q8) -> BC7 FLAG_ANISO_SIGN_ALIGN 0 collapse blocks!
    const anisoPreset = makeSyntheticV5Preset('v5_brushed_steel', {
      hiddenH: 128,
      weightBits: 8,
      channelMask: S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.ANISOTROPY,
      extMean: [0.95, 0.72, 0.25, 0],
      extStd: [0.04, 0.35, 0.35, 0],
      seed: 404,
    });
    const matAniso = await s6k.bakeGelatinMaterial(anisoPreset, { size: 256, format: 'bc7', includeHeight: true });
    assert.equal(matAniso.hasMetallic, true);
    assert.equal(matAniso.hasAnisotropy, true);
    assert.ok(matAniso.anisotropyTexture);
    assert.ok(matAniso.heightTexture);
    assert.equal(matAniso.emissiveTexture, null);
    assert.equal(matAniso.thicknessTexture, null);
    assert.equal(matAniso.materialProps.anisotropy, 1.0);
    assert.equal(matAniso.materialProps.anisoAngle, 0.0);
    for (const k of Object.keys(matAniso.materialProps)) assert.ok(VALID_GELATIN_KEYS.has(k), `Invalid Gelatin key: ${k}`);
    await t.test('3b. Tier 1 Anisotropy BC7 sign-align', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
      const decAniso = await decodeTexMipOnGpu(device, s6k.baker, matAniso.anisotropyTexture, 0, 256);
      let minLen = 1e9;
      let collapse = 0;
      for (let i = 0; i < decAniso.length; i += 4) {
        const cx = (decAniso[i] / 255.0) * 2.0 - 1.0;
        const sy = (decAniso[i + 1] / 255.0) * 2.0 - 1.0;
        const len = Math.hypot(cx, sy);
        if (len < minLen) minLen = len;
        if (len < 0.90) collapse++;
      }
      assert.equal(collapse, 0, `Anisotropy bakeGelatinMaterial BC7 had ${collapse} collapse pixels (minLen=${minLen.toFixed(4)})`);
    });

    // 3c. Real `@gelatin/engine` `normalizeMaterial` + `MaterialTextures` drop-in test (explicitly skipped if absent!)
    const gelatinRoot = process.env.GELATIN_ENGINE_DIR
      || path.resolve(ROOT, '..', 'Gelatin-ultrawater with synth-6k', 'node_modules', '@gelatin', 'engine');
    const hasGelatinEngine = existsSync(path.join(gelatinRoot, 'src', 'gpu', 'material-textures.mjs'));
    await t.test('3c. Real @gelatin/engine MaterialTextures drop-in (Tier 1 Cutout+Emissive+Aniso)', async (st) => {
      if (!hasGelatinEngine) {
        st.skip('@gelatin/engine optional peer not installed locally (set GELATIN_ENGINE_DIR to run)');
        return;
      }
      const { normalizeMaterial } = await import(pathToFileURL(path.join(gelatinRoot, 'src', 'core', 'index.mjs')).href);
      const { MaterialTextures } = await import(pathToFileURL(path.join(gelatinRoot, 'src', 'gpu', 'material-textures.mjs')).href);
      const mt = new MaterialTextures(device, { layerCount: 0, customLayerMap: null, size: 256, ensureLayers: async () => {} }, {
        lazyBase: false,
        oneSet: false,
        onReady: () => {},
      });
      const mats = [
        { label: 'fence', look: normalizeMaterial(matFence.materialProps) },
        { label: 'emRgb', look: normalizeMaterial(matEmRgb.materialProps) },
        { label: 'aniso', look: normalizeMaterial(matAniso.materialProps) },
      ];
      for (const m of mats) mt.attach(m, {});
      mt.place(mats);
      await mt.ready;
      mt.place(mats);
      await device.queue.onSubmittedWorkDone();

      assert.equal(mt.errors.length, 0, `Gelatin MaterialTextures errors: ${JSON.stringify(mt.errors)}`);
      assert.ok(mats[0].images && mats[0].images.layer >= 0, 'Fence material failed Gelatin MaterialTextures placement');
      assert.ok((mats[1].images.flags & 2) !== 0, 'Emissive material missing Gelatin hasEmissive flag (bit 1)');
      assert.ok((mats[2].images.flags & 1048576) !== 0, 'Anisotropy material missing Gelatin aniso flag (1048576)');
      assert.equal(mats[0].look.alphaCutoff, 0.5);
      assert.equal(mats[0].look.doubleSided, true);
      mt.dispose();
      console.log('[gelatin-integration v6.0] Real @gelatin/engine MaterialTextures drop-in verified (0 errors, Cutout+Emissive+Aniso!)');
    });

    matFence.dispose();
    matEmRgb.dispose();
    matAniso.dispose();

    // 4. Verify 2048^2 Mode-Q L7 BC7 bakeGelatinMaterial with Cutout + Metallic!
    await t.test('3d. 2048^2 Mode-Q L7 BC7 bakeGelatinMaterial', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
      const mat2k = await s6k.bakeGelatinMaterial(fencePreset, { size: 2048, format: 'bc7', includeHeight: true });
      assert.equal(mat2k.mipCount, 12);
      const ormM11 = await s6k.baker.readTextureMipRaw(mat2k.metallicRoughnessTexture, 11, 1, 0, true);
      assert.equal(ormM11.byteLength, 16);
      assert.ok(ormM11.some((b) => b !== 0));
      mat2k.dispose();
    });

    // Confirm lazy _v6NtcReady STILL false after all Tier 1 bakeGelatinMaterial calls!
    assert.equal(s6k.baker._v6NtcReady, false, '_v6NtcReady must stay false until an NTCB preset is baked');

    // 5. Synth-6K v6.0 Tier 2 Blueprint & Tier 3 NTC Gelatin v19 12-Ch Drop-In & Mixed-Tier Atlas!
    const bpCutoutBin = makeSyntheticV6NtcbPreset('v6_bp_fence', {
      profile: S6K_PROFILE.BLUEPRINT_160K,
      hasFineNca: true,
      channelMask: S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.OPACITY,
      extMean: [0.9, -0.02, 0, 0],
      extStd: [0.06, 0.55, 0, 0],
      alphaCutoff: 0.5,
      alphaCoverage0: 0.45,
      seed: 620,
    });
    const ntcHeroBin = makeSyntheticV6NtcbPreset('v6_ntc_hero_sign', {
      profile: S6K_PROFILE.NTC_1536K,
      borderClamp: true,
      hasFineNca: false,
      channelMask: S6K_CHANNEL_MASK.METALLIC | S6K_CHANNEL_MASK.EMISSIVE_RAMP,
      extMean: [0.8, 0.01, 0, 0], // cold-crust emissive <= 0.025!
      extStd: [0.0, 0.0, 0, 0],
      emissiveIntensity: 8.0,
      zeroWeights: true,
      seed: 621,
    });
    assert.ok(bpCutoutBin.byteLength <= BLUEPRINT_MAX_BYTES);
    assert.ok(ntcHeroBin.byteLength <= NTC_MAX_BYTES);

    const matBp = await s6k.bakeGelatinMaterial(bpCutoutBin, { size: 256, format: 'bc7', includeHeight: false, detailSeed: 77 });
    assert.equal(s6k.baker._v6NtcReady, true);
    assert.equal(matBp.isNtc, true);
    assert.equal(matBp.isBlueprint, true);
    assert.equal(matBp.hasMetallic, true);
    assert.equal(matBp.hasOpacity, true);
    assert.equal(matBp.materialProps.alphaMode, 'MASK');
    assert.equal(matBp.materialProps.doubleSided, true);
    await t.test('3e. Tier 2 Blueprint Cutout BC7 Castaño mips 0..5', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
      const m0 = await decodeTexMipOnGpu(device, s6k.baker, matBp.baseColorTexture, 0, 256);
      let p0 = 0;
      for (let i = 3; i < m0.length; i += 4) if (m0[i] >= 128) p0++;
      const c0 = p0 / (256 * 256);
      assert.ok(c0 > 0.05 && c0 < 0.95, `Tier 2 Blueprint cutout expected partial coverage, got ${c0.toFixed(3)}`);
      for (let m = 1; m <= 5; m++) {
        const mw = 256 >> m;
        const mp = await decodeTexMipOnGpu(device, s6k.baker, matBp.baseColorTexture, m, mw);
        let pm = 0;
        for (let i = 3; i < mp.length; i += 4) if (mp[i] >= 128) pm++;
        assert.ok(Math.abs(pm / (mw * mw) - c0) <= 0.05, `Tier 2 Blueprint Castaño mip ${m} drift > 0.05`);
      }
    });

    const matNtc = await s6k.bakeGelatinMaterial(ntcHeroBin, { size: 256, format: 'bc7', includeHeight: true });
    assert.equal(matNtc.isNtc, true);
    assert.equal(matNtc.isBlueprint, false);
    assert.equal(matNtc.borderClamp, true);
    assert.equal(matNtc.hasEmissive, true);
    assert.ok(matNtc.emissiveTexture && matNtc.heightTexture);
    await t.test('3f. Tier 3 NTC borderClamp cold-crust emissive BC7 leak', async (st) => {
      if (!supportsBC) { st.skip('GPU adapter does not support texture-compression-bc'); return; }
      const emCold = await decodeTexMipOnGpu(device, s6k.baker, matNtc.emissiveTexture, 0, 256);
      let maxLeak = 0;
      for (let i = 0; i < emCold.length; i += 4) {
        for (let c = 0; c < 3; c++) maxLeak = Math.max(maxLeak, srgbToLin(emCold[i + c] / 255) * matNtc.emissiveIntensity);
      }
      assert.ok(maxLeak <= 1e-3, `Tier 3 NTC cold-crust emissive leak ${maxLeak} > 1e-3`);
    });

    // Real `@gelatin/engine` MaterialTextures drop-in check on v6.0 Tier 2 Blueprint + Tier 3 NTC!
    await t.test('3g. Real @gelatin/engine MaterialTextures drop-in (Tier 2 Blueprint + Tier 3 NTC)', async (st) => {
      if (!hasGelatinEngine) {
        st.skip('@gelatin/engine optional peer not installed locally (set GELATIN_ENGINE_DIR to run)');
        return;
      }
      const { normalizeMaterial } = await import(pathToFileURL(path.join(gelatinRoot, 'src', 'core', 'index.mjs')).href);
      const { MaterialTextures } = await import(pathToFileURL(path.join(gelatinRoot, 'src', 'gpu', 'material-textures.mjs')).href);
      const mt6 = new MaterialTextures(device, { layerCount: 0, customLayerMap: null, size: 256, ensureLayers: async () => {} }, {
        lazyBase: false, oneSet: false, onReady: () => {},
      });
      const mats6 = [
        { label: 'bpCutout', look: normalizeMaterial(matBp.materialProps) },
        { label: 'ntcHero', look: normalizeMaterial(matNtc.materialProps) },
      ];
      for (const m of mats6) mt6.attach(m, {});
      mt6.place(mats6);
      await mt6.ready;
      mt6.place(mats6);
      await device.queue.onSubmittedWorkDone();
      assert.equal(mt6.errors.length, 0, `Gelatin v6 MaterialTextures errors: ${JSON.stringify(mt6.errors)}`);
      assert.equal(mats6[0].look.alphaCutoff, 0.5);
      assert.ok((mats6[1].images.flags & 2) !== 0, 'Tier 3 NTC missing Gelatin hasEmissive flag');
      mt6.dispose();
    });
    matBp.dispose();
    matNtc.dispose();

    // Mixed-tier pipelined bakeAtlasArray (Tier 1 + Tier 2 Blueprint + Tier 3 NTC + auxLayer!)
    const mixedAtlas = await s6k.bakeAtlasArray([
      { preset: realRust,    albedoRoughLayer: 0, normalAoHeightLayer: 1, auxChannel: 0 },
      { preset: bpCutoutBin, albedoRoughLayer: 2, normalAoHeightLayer: 3, auxChannel: 1, detailSeed: 99 },
      { preset: ntcHeroBin,  albedoRoughLayer: 4, normalAoHeightLayer: 5, auxChannel: 2 },
    ], { size: 256, format: 'bc7', layerCount: 7, auxLayer: 6, pipeline: true });
    assert.equal(mixedAtlas.layerCount, 7);
    assert.equal(mixedAtlas.auxLayer, 6);
    for (let l = 0; l < 7; l++) {
      const raw = await s6k.baker.readTextureMipRaw(mixedAtlas.texture, 0, 256, l, mixedAtlas.isBC);
      assert.ok(raw.some((b) => b !== 0), `Mixed-tier atlas layer ${l} unexpectedly all-zero`);
    }
    mixedAtlas.dispose();

    // 6. Dispose Synth-6K and verify EXACT 0-byte / 0-handle post-dispose GPU ledger!
    s6k.dispose();
    const postDispose = s6k.vramSnapshot();
    assert.equal(postDispose.liveBytes, 0, `GPU memory leak after dispose: ${postDispose.liveBytes} B`);
    assert.equal(postDispose.activeHandles, 0, `GPU handle leak after dispose: ${postDispose.activeHandles} handles`);

    const scopeErr = await device.popErrorScope();
    assert.equal(scopeErr, null, `WebGPU validation error: ${scopeErr?.message}`);
    assert.equal(validationErrors.length, 0, `Uncaptured WebGPU errors: ${validationErrors.join('; ')}`);
  } finally {
    device.destroy();
  }
});
