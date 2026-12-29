// Synth-6K v7.1 Wave 4 WebGPU Baker, Virtual Cache, Shader ABI v7.1 & MESO Hardening Tests
// Covers:
//   - W01: Passthrough rgba8unorm-srgb BC7/RGBA8 color-space & format safety
//   - W02: Non-multiple-of-4 mip block-aligned extents (12x12 BC7, 36x36 spot edit, copyAtlasLayer)
//   - W03: External target texture mipLevelCount clamping & accurate residentBytes
//   - W04: Concurrent lazy initializer deduplication (16x Promise.all ensureReady -> 0 B leak)
//   - W05: wait:false transient resource retirement after onSubmittedWorkDone()
//   - W06: Legacy CORE _encodeRescaleNormalRange array-layer isolation (targetLayer1 > 0)
//   - W07: Partial-mip passthrough source preservation + tail mip generation
//   - W11: Atomic S6kVirtualTileCache.registerMaterial rollback on failure (CPU + GPU)
//   - W12: S6kVirtualTileCache.serviceFeedback visible-page oversubscription churn guard
//   - W13: S6kVirtualTileCache.stats() sparse count, self-derived byte totals, post-dispose zeroing
//   - W14: Virtual cache pre-decode once + baker._ntcGridCache reuse across quadrants & releaseScratch()
//   - W15: Legacy CORE auxChannel rejection with S6kBakeError(code='UNSUPPORTED_AUX_CHANNEL')
//   - M03/M05/M08/M09/M11/M13: Shader ABI v7.1 (spot normalRange/linearAlbedoMips, capsule step cap,
//     2-pass global cutout mip-1 coverage, seamless even-period snap, strict flow kernel gate, raw u32 seed)
//   - Wave 7 2.2: MESO section -> mesoTex GPU upload, readback parity, metadata, and 0 B destroy

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createDawnDevice } from '../src/dawn-device.js';
import {
  CORE_WORDS,
  GpuResourceLedger,
  S6K_PROFILE,
  S6kBakeError,
  S6kVirtualTileCache,
  Synth6kBaker,
  createGelatinSynth6k,
  decodeS6k,
  encodeS6k,
  resolveAntiRepeatParams,
} from '../src/gelatin-synth6k.js';
import { textureMipChainBytes } from '../src/s6k-baker.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (typeof globalThis.GPUTextureUsage === 'undefined') {
  globalThis.GPUTextureUsage = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
}
if (typeof globalThis.GPUBufferUsage === 'undefined') {
  globalThis.GPUBufferUsage = { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 };
}
if (typeof globalThis.GPUMapMode === 'undefined') {
  globalThis.GPUMapMode = { READ: 1, WRITE: 2 };
}

function loadPreset(rel) {
  return new Uint8Array(readFileSync(path.join(ROOT, rel)));
}

function makeSyntheticNcapWithMeso(slug, mesoRgba, {
  mesoWidth = 32,
  mesoHeight = 32,
  mesoTileMm = 4.5,
  mesoNormalRange = 0.35,
  seed = 707,
} = {}) {
  const H = 64;
  const numLevels = 6;
  const w1_q = new Int8Array(H * 64);
  const w2_q = new Int8Array(16 * H);
  const e_q = new Int8Array(numLevels * H);
  const tb_q = new Int8Array(H).fill(1);
  const ns_q = new Uint8Array(numLevels * 16).fill(12);
  for (let i = 0; i < w1_q.length; i++) w1_q[i] = ((i * 17) % 19) - 9;
  for (let i = 0; i < w2_q.length; i++) w2_q[i] = ((i * 13) % 17) - 8;
  for (let i = 0; i < e_q.length; i++) e_q[i] = ((i * 7) % 15) - 7;
  return encodeS6k({
    slug,
    profile: S6K_PROFILE.CLASSIC_6K,
    seed,
    coreF32: new Float32Array(CORE_WORDS),
    extraSections: {
      NCAP: {
        isV5: true,
        hiddenH: H,
        numLevels,
        weightBits: 7,
        channelMask: 0,
        levelSteps: [4, 4, 4, 4, 4, 4, 0, 0],
        anchorGain: [0, 0.3, 0.2, 0.1, 0, 0, 0, 0],
        outMean: [0.5, 0.02, -0.01, 0.6, 0, 0, 0.85, 0.5],
        outStd: [0.12, 0.04, 0.03, 0.1, 0.2, 0.2, 0.08, 0.18],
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
      MESO: {
        mesoTileMm,
        mesoNormalRange,
        width: mesoWidth,
        height: mesoHeight,
        payloadCodec: 1,
        rgba: mesoRgba,
      },
    },
  });
}

function makeMockGpuForVirtualCache({ onBakeMaterial = null, onBakeApron = null, feedbackBits = [] } = {}) {
  const createdTextures = [];
  const createdBuffers = [];
  let fbBits = [...feedbackBits];

  const mkBuf = (desc) => {
    const data = new ArrayBuffer(desc.size);
    const buf = {
      ...desc,
      _data: data,
      destroyed: false,
      mapped: false,
      async mapAsync() { buf.mapped = true; },
      getMappedRange() { return buf._data; },
      unmap() { buf.mapped = false; },
      destroy() { buf.destroyed = true; },
    };
    createdBuffers.push(buf);
    return buf;
  };
  const mkTex = (desc) => {
    const tex = { ...desc, destroyed: false, destroy() { tex.destroyed = true; } };
    createdTextures.push(tex);
    return tex;
  };

  const device = {
    createBuffer: mkBuf,
    createTexture: mkTex,
    createCommandEncoder() {
      const ops = [];
      return {
        copyBufferToBuffer(src, srcOff, dst, dstOff, size) { ops.push({ op: 'copy', src, srcOff, dst, dstOff, size }); },
        clearBuffer(buf, off, size) { ops.push({ op: 'clear', buf, off, size }); },
        finish() { return { ops }; },
      };
    },
    queue: {
      writeBuffer(buf, off, data, dataOffset = 0, size = undefined) {
        const bpe = data.BYTES_PER_ELEMENT || 1;
        const srcOff = (data.byteOffset || 0) + dataOffset * bpe;
        const byteLen = size !== undefined ? size * bpe : (data.byteLength - dataOffset * bpe);
        const dst = new Uint8Array(buf._data, off, byteLen);
        dst.set(new Uint8Array(data.buffer, srcOff, byteLen));
      },
      submit(cmds) {
        for (const cmd of cmds) {
          for (const o of cmd.ops) {
            if (o.op === 'copy') {
              const words = new Uint32Array(o.dst._data, o.dstOff, o.size >> 2);
              words.fill(0);
              for (const bit of fbBits) {
                const w = bit >> 5;
                if (w < words.length) words[w] |= (1 << (bit & 31)) >>> 0;
              }
            } else if (o.op === 'clear') {
              new Uint8Array(o.buf._data, o.off, o.size).fill(0);
            }
          }
        }
      },
      async onSubmittedWorkDone() {},
    },
  };

  const baker = {
    device,
    ledger: null,
    supportsBC: false,
    supportsASTC: false,
    evicted: [],
    _resolveProfileFormats(detailOpts, fmt) {
      return {
        kind: 'rgba8',
        resolvedCompression: 'uncompressed',
        format0: 'rgba8unorm',
        format1: 'rgba8unorm',
        formatNormal: 'rgba8unorm',
        formatScalar: 'rgba8unorm',
        formatCompact: null,
        isBC: false,
        isASTC: false,
        isCompressed: false,
        bc5Normals: false,
      };
    },
    evictNtcGridCache(p) { baker.evicted.push(p); return true; },
    async bakeMaterial(preset, opts) {
      if (onBakeMaterial) return onBakeMaterial(preset, opts);
      return { bakeMs: 1.0 };
    },
    async bakeVirtualApronTile(preset, qx, qy, t0, t1, slotLayer, opts) {
      if (onBakeApron) return onBakeApron(preset, qx, qy, t0, t1, slotLayer, opts);
      return { bakeMs: 1.0, apronW: 136, slotLayer };
    },
  };

  return {
    device,
    baker,
    createdTextures,
    createdBuffers,
    setFeedbackBits(bits) { fbBits = [...bits]; },
  };
}

async function decodeTexMipOnGpu(device, baker, tex, mip, w) {
  const outTex = device.createTexture({
    size: [w, w, 1],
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
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(w / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    return await baker.readTextureMipRGBA8(outTex, 0, w, 0);
  } finally {
    outTex.destroy();
  }
}

// =============================================================================
// 1. Pure-CPU Regression Tests (W11, W12, W13, M09, M11)
// =============================================================================
test('W11 (CPU): Atomic registerMaterial failure leaves existing slot & pages 100% untouched', async () => {
  let shouldFail = false;
  const { baker } = makeMockGpuForVirtualCache({
    onBakeMaterial: async () => {
      if (shouldFail) throw new Error('simulated coarse bake failure');
      return { bakeMs: 0.5 };
    },
  });

  const cache = new S6kVirtualTileCache(baker, {
    maxMaterials: 4,
    poolSlots: 4,
    virtualSize: 512,
    tileSize: 128,
    coarseSize: 128,
    format: 'rgba8',
  });

  const presetA = { slug: 'matA', coreF32: new Float32Array(CORE_WORDS), sections: {} };
  const presetB = { slug: 'matB', coreF32: new Float32Array(CORE_WORDS), sections: {} };

  await cache.registerMaterial(0, presetA);
  const q0 = await cache.ensureQuadrant(0, 0, 0);
  assert.equal(q0.hit, false);
  assert.equal(cache.pageToSlot.get(0), q0.slot);
  const genBefore = cache.matGen[0];

  // Failing replacement must NOT mutate presets[0], matGen[0], or evict resident pages!
  shouldFail = true;
  await assert.rejects(() => cache.registerMaterial(0, presetB), /simulated coarse bake failure/);
  assert.equal(cache.presets[0], presetA);
  assert.equal(cache.matGen[0], genBefore);
  assert.equal(cache.pageToSlot.get(0), q0.slot);
  assert.equal(cache.stats().registeredMaterials, 1);

  // Invalid normalRange must fail before touching anything
  shouldFail = false;
  await assert.rejects(() => cache.registerMaterial(0, presetB, { normalRange: -0.5 }), /normalRange/i);
  assert.equal(cache.presets[0], presetA);
  assert.equal(cache.pageToSlot.get(0), q0.slot);

  // Succeeding replacement commits cleanly, bumps generation, evicts old pages, and evicts NTC cache
  await cache.registerMaterial(0, presetB);
  assert.equal(cache.presets[0], presetB);
  assert.equal(cache.matGen[0], genBefore + 1);
  assert.equal(cache.pageToSlot.get(0), undefined);
  assert.ok(baker.evicted.includes(presetA));

  cache.dispose();
});

test('W12 (CPU): serviceFeedback stops visible-page oversubscription thrashing & still evicts invisible pages', async () => {
  let apronBakeCalls = 0;
  const mock = makeMockGpuForVirtualCache({
    onBakeApron: async (_p, _qx, _qy, _t0, _t1, slotLayer) => {
      apronBakeCalls++;
      return { bakeMs: 0.5, apronW: 136, slotLayer };
    },
  });

  const cache = new S6kVirtualTileCache(mock.baker, {
    maxMaterials: 2,
    poolSlots: 2,
    virtualSize: 512,
    tileSize: 128,
    coarseSize: 128,
    format: 'rgba8',
  });
  const preset = { slug: 'mat0', coreF32: new Float32Array(CORE_WORDS), sections: {} };
  await cache.registerMaterial(0, preset);

  // Frame 1: 4 visible pages requested (0, 1, 2, 3), poolSlots=2 -> streams 2 pages
  mock.setFeedbackBits([0, 1, 2, 3]);
  const f1 = await cache.serviceFeedback({ maxTilesPerFrame: 2 });
  assert.equal(f1.length, 2);
  assert.equal(apronBakeCalls, 2);

  // Frame 2: SAME 4 visible pages requested -> ALL pool slots hold visible pages -> 0 thrashing!
  const f2 = await cache.serviceFeedback({ maxTilesPerFrame: 2 });
  assert.equal(f2.length, 0, 'Must NOT evict visible pages to churn oversubscribed feedback');
  assert.equal(apronBakeCalls, 2, 'Zero redundant bakes during oversubscribed steady camera');

  // Frame 3: Camera moves so pages 0 & 1 are NO LONGER visible; ONLY pages 2 & 3 visible -> evicts 0 & 1 cleanly!
  mock.setFeedbackBits([2, 3]);
  const f3 = await cache.serviceFeedback({ maxTilesPerFrame: 2 });
  assert.equal(f3.length, 2, 'Invisible pages must evict cleanly when camera moves');
  assert.equal(apronBakeCalls, 4);
  assert.notEqual(cache.pageToSlot.get(2), undefined);
  assert.notEqual(cache.pageToSlot.get(3), undefined);
  assert.equal(cache.pageToSlot.get(0), undefined);
  assert.equal(cache.pageToSlot.get(1), undefined);

  cache.dispose();
});

test('W13 (CPU): stats() counts sparse materials, derives accurate bytes without ledger, and zeros on dispose()', async () => {
  const { baker } = makeMockGpuForVirtualCache();
  const cache = new S6kVirtualTileCache(baker, {
    maxMaterials: 8,
    poolSlots: 4,
    virtualSize: 512,
    tileSize: 128,
    coarseSize: 128,
    format: 'rgba8',
  });

  const p0 = { slug: 'a', coreF32: new Float32Array(CORE_WORDS), sections: {} };
  const p1 = { slug: 'b', coreF32: new Float32Array(CORE_WORDS), sections: {} };
  await cache.registerMaterial(5, p0);
  await cache.registerMaterial(2, p1);
  // Overwriting slot 5 must keep count at 2
  await cache.registerMaterial(5, p1);

  const s = cache.stats();
  assert.equal(s.registeredMaterials, 2);
  const expectedCoarse = textureMipChainBytes(128, Math.floor(Math.log2(128)) + 1, 'rgba8unorm') * 8 * 2;
  const expectedFine = textureMipChainBytes(136, 2, 'rgba8unorm') * 4 * 2;
  assert.equal(s.coarseBytes, expectedCoarse);
  assert.equal(s.finePoolBytes, expectedFine);
  assert.equal(s.totalResidentBytes, expectedCoarse + expectedFine);

  cache.dispose();
  const sAfter = cache.stats();
  assert.equal(sAfter.registeredMaterials, 0);
  assert.equal(sAfter.coarseBytes, 0);
  assert.equal(sAfter.finePoolBytes, 0);
  assert.equal(sAfter.totalResidentBytes, 0);
});

test('M09 & M11 (CPU): resolveAntiRepeatParams seamless even-period snap & strict useFlowKernel gate', () => {
  const p1 = resolveAntiRepeatParams({ scale: 3, uvRepeat: 1, seamless: true });
  assert.equal(p1.wrapPeriod, 2);
  assert.equal(p1.uvRepeat, 1);
  assert.equal(p1.scale, 4);
  assert.equal(p1.scale * p1.uvRepeat, 2 * p1.wrapPeriod);
  assert.equal(p1.useFlowKernel, false);

  const p2 = resolveAntiRepeatParams({ scale: 5, uvRepeat: 1.4, rotateMode: '90', seamless: true });
  assert.equal(p2.uvRepeat, 1);
  assert.equal(p2.wrapPeriod, 3);
  assert.equal(p2.scale, 6);
  assert.equal(p2.useFlowKernel, false);

  const p3 = resolveAntiRepeatParams({ scale: 3.2, uvRepeat: 1.5, rotateMode: 'free', seamless: true });
  assert.equal(p3.uvRepeat, 1.5);
  assert.equal(p3.wrapPeriod, 2);
  assert.ok(Math.abs(p3.scale * p3.uvRepeat - 2 * p3.wrapPeriod) < 1e-6);

  // M11: flowTex present with non-flow rotateMode MUST NOT activate flow kernel!
  const p4 = resolveAntiRepeatParams({
    rotateMode: '90',
    flowTex: { data: new Uint8Array(16), width: 2, height: 2 },
  });
  assert.equal(p4.useFlowKernel, false);

  const p5 = resolveAntiRepeatParams({ rotateMode: 'flow' });
  assert.equal(p5.useFlowKernel, true);
  const p6 = resolveAntiRepeatParams({ rotateMode: 'flow-flip180' });
  assert.equal(p6.useFlowKernel, true);
});

// =============================================================================
// 2. Live Dawn WebGPU Hardening Tests (W01-W07, W11, W14, W15, M03/M05/M08/M13, MESO)
// =============================================================================
test('Wave 4 + Shader ABI v7.1 + MESO live WebGPU regression suite (0 validation errors, 0 B VRAM leaks)', async () => {
  const { device, supportsBC } = await createDawnDevice();
  const s6k = createGelatinSynth6k(device, { trackVram: true, label: 'v71-hardening' });
  const { baker, ledger } = s6k;

  try {
    // --- W04: 16x concurrent ensureReady() deduplication ---
    {
      const raceLedger = new GpuResourceLedger(device);
      const raceBaker = new Synth6kBaker(device, { ledger: raceLedger });
      await Promise.all(
        Array.from({ length: 16 }, () => raceBaker.ensureReady({
          living: true,
          v5Ext: true,
          legacy: true,
          nca: true,
          v6Ntc: true,
        })),
      );
      raceBaker.dispose();
      assert.equal(raceLedger.snapshot().liveBytes, 0, 'W04: 16x concurrent ensureReady must leak 0 B on dispose');
      assert.equal(raceLedger.snapshot().activeHandles, 0, 'W04: 16x concurrent ensureReady must leak 0 handles');
    }

    // --- W01 + W07: rgba8unorm-srgb passthrough + partial-mip preservation & tail mip generation ---
    {
      const srcW = 64;
      const srcTex = ledger.createTexture({
        label: 'test-srgb-partial-src',
        size: [srcW, srcW, 1],
        mipLevelCount: 2,
        format: 'rgba8unorm-srgb',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      const m0Data = new Uint8Array(srcW * srcW * 4);
      for (let i = 0; i < srcW * srcW; i++) {
        m0Data[i * 4 + 0] = 180;
        m0Data[i * 4 + 1] = 120;
        m0Data[i * 4 + 2] = 60;
        m0Data[i * 4 + 3] = 255;
      }
      const m1Data = new Uint8Array((srcW >> 1) * (srcW >> 1) * 4);
      for (let i = 0; i < (srcW >> 1) * (srcW >> 1); i++) {
        m1Data[i * 4 + 0] = 60;
        m1Data[i * 4 + 1] = 200;
        m1Data[i * 4 + 2] = 100;
        m1Data[i * 4 + 3] = 255;
      }
      device.queue.writeTexture({ texture: srcTex, mipLevel: 0 }, m0Data, { bytesPerRow: srcW * 4, rowsPerImage: srcW }, [srcW, srcW, 1]);
      device.queue.writeTexture({ texture: srcTex, mipLevel: 1 }, m1Data, { bytesPerRow: (srcW >> 1) * 4, rowsPerImage: srcW >> 1 }, [srcW >> 1, srcW >> 1, 1]);

      const dstRgba = ledger.createTexture({
        label: 'test-w01-dst-rgba',
        size: [srcW, srcW, 1],
        mipLevelCount: 5,
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      await baker.encodeRGBA8Layer(srcTex, dstRgba, 0, { colorSpace: 'srgb', hasMips: true, generateMips: true });

      const outM0 = await baker.readTextureMipRGBA8(dstRgba, 0, 64, 0);
      const outM1 = await baker.readTextureMipRGBA8(dstRgba, 1, 32, 0);
      const outM2 = await baker.readTextureMipRGBA8(dstRgba, 2, 16, 0);
      assert.ok(Math.abs(outM0[0] - 180) <= 1 && Math.abs(outM0[1] - 120) <= 1 && Math.abs(outM0[2] - 60) <= 1, `W01 RGBA8 mip0 sRGB preserved (got ${outM0.slice(0, 3)})`);
      assert.ok(Math.abs(outM1[0] - 60) <= 1 && Math.abs(outM1[1] - 200) <= 1 && Math.abs(outM1[2] - 100) <= 1, `W07 RGBA8 mip1 author data preserved (got ${outM1.slice(0, 3)})`);
      assert.ok(Math.abs(outM2[0] - 60) <= 2 && Math.abs(outM2[1] - 200) <= 2 && Math.abs(outM2[2] - 100) <= 2, `W07 RGBA8 mip2 generated from mip1 (got ${outM2.slice(0, 3)})`);
      dstRgba.destroy();

      if (supportsBC) {
        const dstBc = ledger.createTexture({
          label: 'test-w01-dst-bc7',
          size: [srcW, srcW, 1],
          mipLevelCount: 5,
          format: 'bc7-rgba-unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
        }, 'materials');
        await baker.encodeRGBA8Layer(srcTex, dstBc, 0, { colorSpace: 'srgb', hasMips: true, generateMips: true });
        const bcM0 = await decodeTexMipOnGpu(device, baker, dstBc, 0, 64);
        const bcM1 = await decodeTexMipOnGpu(device, baker, dstBc, 1, 32);
        const bcM2 = await decodeTexMipOnGpu(device, baker, dstBc, 2, 16);
        assert.ok(Math.abs(bcM0[0] - 180) <= 4 && Math.abs(bcM0[1] - 120) <= 4 && Math.abs(bcM0[2] - 60) <= 4, `W01 BC7 mip0 sRGB preserved, not linear (got ${bcM0.slice(0, 3)})`);
        assert.ok(Math.abs(bcM1[0] - 60) <= 4 && Math.abs(bcM1[1] - 200) <= 4 && Math.abs(bcM1[2] - 100) <= 4, `W07 BC7 mip1 preserved (got ${bcM1.slice(0, 3)})`);
        assert.ok(Math.abs(bcM2[0] - 60) <= 4 && Math.abs(bcM2[1] - 200) <= 4 && Math.abs(bcM2[2] - 100) <= 4, `W07 BC7 mip2 generated from mip1 (got ${bcM2.slice(0, 3)})`);
        dstBc.destroy();
      }
      srcTex.destroy();
    }

    // --- W02: Non-multiple-of-4 mip block-aligned extents (12x12 BC7 + 6x6 readback + 36x36 BC7 spot edit + copyAtlasLayer) ---
    if (supportsBC) {
      const bc12 = ledger.createTexture({
        label: 'test-w02-bc12',
        size: [12, 12, 2],
        mipLevelCount: 4, // 12 -> 6 -> 3 -> 1
        format: 'bc7-rgba-unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      const px12 = new Uint8Array(12 * 12 * 4).fill(140);
      await baker.encodeRGBA8Layer(px12, bc12, 0, { width: 12, height: 12, generateMips: true });
      await s6k.copyAtlasLayer(bc12, 0, 1);
      const rawMip1 = await baker.readTextureMipRaw(bc12, 1, 6, 1, true);
      assert.equal(rawMip1.byteLength, 2 * 2 * 16, 'W02: 6x6 BC7 mip 1 must read back 2x2=4 blocks (64 B)');
      bc12.destroy();

      const bc36a = ledger.createTexture({
        label: 'test-w02-bc36a',
        size: [36, 36, 1],
        mipLevelCount: 4, // 36 -> 18 -> 9 -> 4
        format: 'bc7-rgba-unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      const bc36b = ledger.createTexture({
        label: 'test-w02-bc36b',
        size: [36, 36, 1],
        mipLevelCount: 4,
        format: 'bc7-rgba-unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      const px36 = new Uint8Array(36 * 36 * 4).fill(128);
      await baker.encodeRGBA8Layer(px36, bc36a, 0, { width: 36, height: 36, generateMips: true });
      await baker.encodeRGBA8Layer(px36, bc36b, 0, { width: 36, height: 36, generateMips: true });
      const edit36 = await baker.applySurfaceEdit(bc36a, bc36b, { x: 18, y: 18, radius: 8, heightDelta: -0.25 });
      assert.equal(edit36.updatedMips, 4);
      bc36a.destroy();
      bc36b.destroy();
    }

    // --- W03: External targetTexture with truncated mipLevelCount (2 mips on 256^2) ---
    {
      const sandBytes = loadPreset('presets/classic/sand_dry.s6k');
      const fmtStr = supportsBC ? 'bc7-rgba-unorm' : 'rgba8unorm';
      const extAtlas = ledger.createTexture({
        label: 'test-w03-ext-2mip',
        size: [256, 256, 2],
        mipLevelCount: 2,
        format: fmtStr,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC
          | (supportsBC ? 0 : GPUTextureUsage.STORAGE_BINDING),
      }, 'materials');
      const atlas = await s6k.bakeAtlasArray(
        [{ preset: sandBytes, albedoRoughLayer: 0, normalAoHeightLayer: 1 }],
        { size: 256, targetTexture: extAtlas },
      );
      assert.equal(atlas.mipCount, 2);
      assert.equal(atlas.residentBytes, textureMipChainBytes(256, 2, fmtStr) * 2);
      atlas.dispose();
      extAtlas.destroy();
    }

    // --- W05: wait:false transient resource retirement ---
    {
      const skinBytes = loadPreset('presets/skin/skin_fine_young.s6k');
      const ptDst = ledger.createTexture({
        label: 'test-w05-pt-dst',
        size: [32, 32, 1],
        mipLevelCount: 1,
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      const src64 = new Uint8Array(64 * 64 * 4).fill(99);
      const mats = [];
      for (let i = 0; i < 6; i++) {
        await baker.encodeRGBA8Layer(src64, ptDst, 0, {
          width: 32,
          height: 32,
          srcWidth: 64,
          srcHeight: 64,
          generateMips: false,
          wait: false,
        });
        mats.push(await baker.bakeMaterial(skinBytes, { size: 64, format: 'rgba8', generateMips: false, wait: false }));
      }
      await device.queue.onSubmittedWorkDone();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(baker._inFlightTransients.size, 0, 'W05: in-flight transients must self-retire after onSubmittedWorkDone()');
      assert.equal(baker._deferredDestroy.length, 0, 'W05: deferredDestroy must not accumulate under wait:false');
      for (const m of mats) m.destroy();
      ptDst.destroy();
    }

    // --- W06: Legacy CORE _encodeRescaleNormalRange respects targetLayer1 > 0 ---
    {
      const arr0 = ledger.createTexture({
        label: 'test-w06-arr0',
        size: [64, 64, 2],
        mipLevelCount: 1,
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      const arr1 = ledger.createTexture({
        label: 'test-w06-arr1',
        size: [64, 64, 2],
        mipLevelCount: 1,
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      }, 'materials');
      const sentinel = new Uint8Array(64 * 64 * 4);
      for (let i = 0; i < 64 * 64; i++) {
        sentinel[i * 4 + 0] = 11;
        sentinel[i * 4 + 1] = 22;
        sentinel[i * 4 + 2] = 33;
        sentinel[i * 4 + 3] = 44;
      }
      device.queue.writeTexture({ texture: arr1, mipLevel: 0, origin: [0, 0, 0] }, sentinel, { bytesPerRow: 64 * 4, rowsPerImage: 64 }, [64, 64, 1]);

      const rawCore = new Float32Array(CORE_WORDS);
      await baker.bakeMaterial(rawCore, {
        size: 64,
        format: 'rgba8',
        normalRange: 0.5,
        generateMips: false,
        targetTex0: arr0,
        targetTex1: arr1,
        targetLayer0: 1,
        targetLayer1: 1,
      });

      const layer0After = await baker.readTextureMipRGBA8(arr1, 0, 64, 0);
      assert.deepEqual(layer0After.slice(0, 16), sentinel.slice(0, 16), 'W06: Layer 0 must stay untouched when targetLayer1=1 with normalRange<1');
      arr0.destroy();
      arr1.destroy();
    }

    // --- W14 + W11 (GPU): Virtual cache pre-decodes once + baker._ntcGridCache hits across all quadrants ---
    {
      const skinBytes = loadPreset('presets/skin/skin_fine_young.s6k');
      let g0Creates = 0;
      const origCreateTex = baker._createTex.bind(baker);
      baker._createTex = (desc, cat) => {
        if (String(desc?.label || '').startsWith('s6k-ntc-g0-')) g0Creates++;
        return origCreateTex(desc, cat);
      };
      try {
        const vc = s6k.createVirtualCache({
          maxMaterials: 2,
          poolSlots: 4,
          virtualSize: 512,
          tileSize: 128,
          coarseSize: 128,
          format: 'rgba8',
        });
        await vc.registerMaterial(0, skinBytes);
        await vc.ensureQuadrant(0, 0, 0);
        await vc.ensureQuadrant(0, 1, 0);
        await vc.ensureQuadrant(0, 0, 1);
        await vc.ensureQuadrant(0, 1, 1);
        assert.equal(g0Creates, 1, `W14: NTC grid G0 must be uploaded ONCE across coarse + 4 quadrants (got ${g0Creates})`);
        assert.equal(baker._ntcGridCache.size, 1);

        // GPU W11 atomic failure test: snapshot coarse layer 0, attempt failing replacement, verify unchanged
        const coarseBefore = await baker.readTextureMipRGBA8(vc.coarseTex0, 0, 128, 0);
        await assert.rejects(() => vc.registerMaterial(0, new Uint8Array([1, 2, 3, 4])));
        const coarseAfter = await baker.readTextureMipRGBA8(vc.coarseTex0, 0, 128, 0);
        assert.deepEqual(coarseAfter, coarseBefore, 'W11 (GPU): failed replacement must leave coarse layer 0 bit-exact');

        vc.dispose();
        assert.equal(baker._ntcGridCache.size, 0, 'W14: virtual cache dispose must evict cached NTC grids');
      } finally {
        baker._createTex = origCreateTex;
      }

      // Also verify explicit decodeS6k() + releaseScratch() clears cache
      const decSkin = decodeS6k(skinBytes);
      const m = await baker.bakeMaterial(decSkin, { size: 64, format: 'rgba8', generateMips: false });
      assert.equal(baker._ntcGridCache.size, 1);
      m.destroy();
      baker.releaseScratch();
      assert.equal(baker._ntcGridCache.size, 0, 'W14: releaseScratch() must clear _ntcGridCache');
      assert.equal(baker._ntcGridCacheBytes, 0);
    }

    // --- W15: Legacy CORE preset with auxChannel throws S6kBakeError(code='UNSUPPORTED_AUX_CHANNEL') ---
    {
      const rawCore = new Float32Array(CORE_WORDS);
      await assert.rejects(
        () => s6k.bakeAtlasArray(
          [{ preset: rawCore, albedoRoughLayer: 0, normalAoHeightLayer: 1, auxChannel: 0 }],
          { size: 64, format: 'rgba8', auxLayer: 2, layerCount: 3 },
        ),
        (err) => err instanceof S6kBakeError && err.code === 'UNSUPPORTED_AUX_CHANNEL',
      );
    }

    // --- M03 + M05: applySurfaceEdit normalRange + linearAlbedoMips + long wrapped capsule ---
    {
      const mkPair = (w, mips) => {
        const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
        const t0 = ledger.createTexture({ size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials');
        const t1 = ledger.createTexture({ size: [w, w, 1], mipLevelCount: mips, format: 'rgba8unorm', usage }, 'materials');
        const a0 = new Uint8Array(w * w * 4);
        const n0 = new Uint8Array(w * w * 4);
        for (let y = 0; y < w; y++) {
          for (let x = 0; x < w; x++) {
            const o = (y * w + x) * 4;
            const hi = ((x + y) & 1) === 0 ? 220 : 40;
            a0[o] = hi; a0[o + 1] = hi; a0[o + 2] = hi; a0[o + 3] = 160;
            n0[o] = 128; n0[o + 1] = 128; n0[o + 2] = 240; n0[o + 3] = 150;
          }
        }
        for (let m = 0; m < mips; m++) {
          const mw = Math.max(1, w >> m);
          device.queue.writeTexture({ texture: t0, mipLevel: m }, a0.subarray(0, mw * mw * 4), { bytesPerRow: mw * 4, rowsPerImage: mw }, [mw, mw, 1]);
          device.queue.writeTexture({ texture: t1, mipLevel: m }, n0.subarray(0, mw * mw * 4), { bytesPerRow: mw * 4, rowsPerImage: mw }, [mw, mw, 1]);
        }
        return { t0, t1 };
      };

      const pLin = mkPair(128, 3);
      const pSrgb = mkPair(128, 3);
      const edit = { x: 64, y: 64, radius: 14, heightDelta: -0.25, normalStrength: 1.0 };
      await baker.applySurfaceEdit(pLin.t0, pLin.t1, edit, { normalRange: 0.45, linearAlbedoMips: true });
      await baker.applySurfaceEdit(pSrgb.t0, pSrgb.t1, edit, { normalRange: 1.0, linearAlbedoMips: false });

      // Check normal slope magnitude on slope pixel (x=56, y=64): normalRange=0.45 encodes >1.8x larger XY deviation from 128!
      const nLin = await baker.readTextureMipRGBA8(pLin.t1, 0, 128, 0);
      const nSrgb = await baker.readTextureMipRGBA8(pSrgb.t1, 0, 128, 0);
      const idxSlope = (64 * 128 + 56) * 4;
      const devLin = Math.abs(nLin[idxSlope] - 128);
      const devSrgb = Math.abs(nSrgb[idxSlope] - 128);
      assert.ok(devLin > devSrgb * 1.5, `M03: normalRange=0.45 must amplify encoded normal deviation (${devLin} vs ${devSrgb})`);

      // Check mip 1 albedo at center (32, 32): checkerboard (220, 40) linear mean is 130, while sRGB-linear mean is ~161!
      const aLinM1 = await baker.readTextureMipRGBA8(pLin.t0, 1, 64, 0);
      const aSrgbM1 = await baker.readTextureMipRGBA8(pSrgb.t0, 1, 64, 0);
      const idxM1 = (32 * 64 + 32) * 4;
      assert.ok(aSrgbM1[idxM1] - aLinM1[idxM1] >= 15, `M03: linearAlbedoMips mip1 (${aLinM1[idxM1]}) must stay near linear avg vs sRGB avg (${aSrgbM1[idxM1]})`);
      pLin.t0.destroy(); pLin.t1.destroy();
      pSrgb.t0.destroy(); pSrgb.t1.destroy();

      // M05: Long wrapped capsule with large radius (margin > 0.23*dim) must subdivide and depress midpoint cleanly
      const pCap = mkPair(256, 2);
      await baker.applySurfaceEdit(pCap.t0, pCap.t1, {
        shape: 'capsule',
        x: 10,
        y: 128,
        x2: 240,
        y2: 128,
        radius: 36,
        heightDelta: -0.35,
        wrap: true,
      });
      const nCap = await baker.readTextureMipRGBA8(pCap.t1, 0, 256, 0);
      const midH = nCap[(128 * 256 + 125) * 4 + 3];
      assert.ok(midH < 120, `M05: Long wrapped capsule midpoint height must be depressed (<120, got ${midH})`);
      pCap.t0.destroy(); pCap.t1.destroy();
    }

    // --- M08: 2-pass tiled 2048^2 cutout global mip-1 coverage invariance ---
    {
      const fenceBytes = loadPreset('presets/classic/chainlink_fence.s6k');
      const mat = await baker.bakeGltfPbr(fenceBytes, { size: 2048, format: 'rgba8', generateMips: true });
      const m0 = await baker.readTextureMipRGBA8(mat.baseColorTexture, 0, 2048, 0);
      const m1 = await baker.readTextureMipRGBA8(mat.baseColorTexture, 1, 1024, 0);
      const cutoffU8 = Math.round((mat.alphaCutoff ?? 0.5) * 255);
      let c0 = 0;
      for (let i = 0; i < 2048 * 2048; i++) if (m0[i * 4 + 3] >= cutoffU8) c0++;
      let c1 = 0;
      for (let i = 0; i < 1024 * 1024; i++) if (m1[i * 4 + 3] >= cutoffU8) c1++;
      const cov0 = c0 / (2048 * 2048);
      const cov1 = c1 / (1024 * 1024);
      assert.ok(Math.abs(cov1 - cov0) < 0.03, `M08: 2048^2 tiled cutout mip-1 coverage (${cov1.toFixed(4)}) must match global mip-0 (${cov0.toFixed(4)})`);
      mat.dispose();
    }

    // --- M13: applyAntiRepeat raw uint32 seed bits (including >2^24 & IEEE-754 NaN bit patterns!) ---
    {
      const sandBytes = loadPreset('presets/classic/sand_dry.s6k');
      const srcMat = await baker.bakeMaterial(sandBytes, { size: 128, format: 'rgba8', generateMips: false });
      const arNan1 = await baker.applyAntiRepeat(srcMat.tex0, srcMat.tex1, { outW: 64, outH: 64, seed: 0x7F800001 });
      const arNan1Repeat = await baker.applyAntiRepeat(srcMat.tex0, srcMat.tex1, { outW: 64, outH: 64, seed: 0x7F800001 });
      const arNan2 = await baker.applyAntiRepeat(srcMat.tex0, srcMat.tex1, { outW: 64, outH: 64, seed: 0x7F800002 });
      const px1a = await arNan1.readRGBA8(0);
      const px1b = await arNan1Repeat.readRGBA8(0);
      const px2 = await arNan2.readRGBA8(0);
      assert.deepEqual(px1a, px1b, 'M13: NaN-bit-pattern uint32 seed must be 100% deterministic');
      let diffs = 0;
      for (let i = 0; i < px1a.length; i++) if (px1a[i] !== px2[i]) diffs++;
      assert.ok(diffs > 100, `M13: Distinct NaN-bit-pattern uint32 seeds 0x7F800001 vs 0x7F800002 must produce distinct outputs (diffs=${diffs})`);
      arNan1.destroy();
      arNan1Repeat.destroy();
      arNan2.destroy();
      srcMat.destroy();
    }

    // --- Wave 7 2.2: MESO section -> mesoTex upload, readback parity, & 0 B cleanup ---
    {
      const mesoRgba = new Uint8Array(32 * 32 * 4);
      for (let i = 0; i < mesoRgba.length; i++) mesoRgba[i] = (i * 37 + 13) & 0xff;
      const mesoPreset = makeSyntheticNcapWithMeso('meso_test', mesoRgba, {
        mesoWidth: 32,
        mesoHeight: 32,
        mesoTileMm: 4.5,
        mesoNormalRange: 0.35,
      });

      const mat1 = await s6k.bakeMaterial(mesoPreset, { size: 64, format: 'rgba8', generateMips: false });
      assert.ok(mat1.mesoTex, '2.2: bakeMaterial must upload mesoTex when MESO section is present');
      assert.equal(mat1.mesoTex.width, 32);
      assert.equal(mat1.mesoTex.height, 32);
      assert.ok(Math.abs(mat1.mesoTileMm - 4.5) < 1e-3);
      assert.ok(Math.abs(mat1.mesoNormalRange - 0.35) < 1e-3);
      const read1 = await baker.readTextureMipRGBA8(mat1.mesoTex, 0, 32, 0);
      assert.deepEqual(read1, mesoRgba, '2.2: bakeMaterial mesoTex must match encoded MESO RGBA8 bytes 1:1');
      mat1.destroy();

      const mat2 = await s6k.bakeGelatinMaterial(mesoPreset, { size: 64, format: 'rgba8', generateMips: false });
      assert.ok(mat2.mesoTex, '2.2: bakeGelatinMaterial must upload mesoTex when MESO section is present');
      assert.ok(Math.abs(mat2.mesoTileMm - 4.5) < 1e-3);
      assert.ok(Math.abs(mat2.mesoNormalRange - 0.35) < 1e-3);
      const read2 = await baker.readTextureMipRGBA8(mat2.mesoTex, 0, 32, 0);
      assert.deepEqual(read2, mesoRgba, '2.2: bakeGelatinMaterial mesoTex must match encoded MESO RGBA8 bytes 1:1');
      mat2.dispose();
    }
  } finally {
    s6k.dispose();
    const post = ledger.snapshot();
    device.destroy();
    assert.equal(post.liveBytes, 0, `VRAM leak after hardening suite: ${post.liveBytes} B live`);
    assert.equal(post.activeHandles, 0, `GPU handle leak after hardening suite: ${post.activeHandles} handles live`);
  }
});
