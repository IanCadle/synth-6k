// Synth-6K v7.1.5 Pure-CPU Field Hardening Regression Suite
// Covers:
//  - Item 1 / Version Sync: 7.1.5 across package.json, package-lock.json, s6k-schema.js & NTC_4K_MAX_BYTES = 4608 KiB
//  - Item 4 (Trap C-1): opt-in bc7ColorAlpha / bcMode: 'color-alpha' (bit12=4096 via cs_encode_bcn_ext,
//    default off uses cs_encode_bcn_pair with bit12=0, lazy v5Ext compile, ASTC bit12 passthrough,
//    encodeRGBA8LayerPair single-dispatch swap + dual color-alpha split)
//  - Item 7: verify-native-parity normalizeNativeCliReport additive transientPeakBytes & totalPeakBytes passthrough
//  - Item 9: exact 4K BC7 mip-chain bytes lock (22,369,648 B / 44,739,296 B) + evidence/f2-4k-grid-sweep.json lock
// Runs 100% on CPU (zero GPU / zero BrowserStack).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { Synth6kBaker, textureMipChainBytes } from '../src/s6k-baker.js';
import { decodeS6k } from '../src/s6k-codec.js';
import { S6K_SDK_VERSION, mipChainBytesBC } from '../src/s6k-schema.js';
import { NTC_4K_MAX_BYTES } from '../tools/s6k-pack-nca.mjs';
import { normalizeNativeCliReport } from '../tools/verify-native-parity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (typeof globalThis.GPUBufferUsage === 'undefined') {
  globalThis.GPUBufferUsage = {
    MAP_READ: 0x0001, MAP_WRITE: 0x0002, COPY_SRC: 0x0004, COPY_DST: 0x0008,
    INDEX: 0x0010, VERTEX: 0x0020, UNIFORM: 0x0040, STORAGE: 0x0080,
    INDIRECT: 0x0100, QUERY_RESOLVE: 0x0200,
  };
}
if (typeof globalThis.GPUTextureUsage === 'undefined') {
  globalThis.GPUTextureUsage = {
    COPY_SRC: 0x01, COPY_DST: 0x02, TEXTURE_BINDING: 0x04, STORAGE_BINDING: 0x08, RENDER_ATTACHMENT: 0x10,
  };
}
if (typeof globalThis.GPUShaderStage === 'undefined') {
  globalThis.GPUShaderStage = { VERTEX: 0x1, FRAGMENT: 0x2, COMPUTE: 0x4 };
}
if (typeof globalThis.GPUMapMode === 'undefined') {
  globalThis.GPUMapMode = { READ: 0x0001, WRITE: 0x0002 };
}

function createMockGpuDevice(features = ['texture-compression-bc', 'texture-compression-astc']) {
  const dispatches = [];
  const copyBufToTex = [];
  const compiledEntryPoints = new Set();
  let uRingShadow = new Uint8Array(2 * 1024 * 1024);
  let uRingBuf = null;
  let idSeq = 1;

  const device = {
    features: new Set(features),
    limits: {
      maxStorageBufferBindingSize: 128 * 1024 * 1024,
      maxBufferSize: 256 * 1024 * 1024,
      maxTextureDimension2D: 8192,
      minUniformBufferOffsetAlignment: 256,
    },
    lost: new Promise(() => {}),
    pushErrorScope() {},
    async popErrorScope() { return null; },
    createSampler(desc = {}) { return { _kind: 'sampler', _id: idSeq++, label: desc.label || '' }; },
    createShaderModule(desc = {}) { return { _kind: 'module', _id: idSeq++, label: desc.label || '' }; },
    createBindGroupLayout(desc = {}) { return { _kind: 'bgl', _id: idSeq++, entries: desc.entries || [] }; },
    createPipelineLayout(desc = {}) { return { _kind: 'pl', _id: idSeq++, bindGroupLayouts: desc.bindGroupLayouts || [] }; },
    createComputePipeline(desc = {}) {
      const ep = desc.compute?.entryPoint || 'unknown';
      compiledEntryPoints.add(ep);
      return { _kind: 'pipeline', _id: idSeq++, entryPoint: ep };
    },
    async createComputePipelineAsync(desc = {}) { return device.createComputePipeline(desc); },
    createBindGroup(desc = {}) { return { _kind: 'bg', _id: idSeq++, entries: desc.entries || [] }; },
    createBuffer(desc = {}) {
      const buf = {
        _kind: 'buffer',
        _id: idSeq++,
        label: desc.label || '',
        size: desc.size || 0,
        usage: desc.usage || 0,
        destroyed: false,
        async mapAsync() {},
        getMappedRange(_off, size) { return new ArrayBuffer(size); },
        unmap() {},
        destroy() { buf.destroyed = true; },
      };
      if (buf.label === 's6k-uring') {
        uRingBuf = buf;
        if (uRingShadow.byteLength < buf.size) uRingShadow = new Uint8Array(buf.size);
      }
      return buf;
    },
    createTexture(desc = {}) {
      const sz = Array.isArray(desc.size) ? desc.size : [desc.size?.width ?? 1, desc.size?.height ?? 1, desc.size?.depthOrArrayLayers ?? 1];
      const tex = {
        _kind: 'texture',
        _id: idSeq++,
        label: desc.label || '',
        width: sz[0],
        height: sz[1] ?? 1,
        depthOrArrayLayers: sz[2] ?? 1,
        mipLevelCount: desc.mipLevelCount ?? 1,
        format: desc.format || 'rgba8unorm',
        usage: desc.usage || 0,
        destroyed: false,
        createView(vDesc = {}) { return { _kind: 'view', tex, desc: vDesc }; },
        destroy() { tex.destroyed = true; },
      };
      return tex;
    },
    createCommandEncoder() {
      const encDispatches = [];
      const encCopies = [];
      return {
        beginComputePass() {
          let curPipe = null;
          let curBg = null;
          let curDyn = [];
          return {
            setPipeline(p) { curPipe = p; },
            setBindGroup(_idx, bg, dyn) { curBg = bg; curDyn = dyn ? Array.from(dyn) : []; },
            dispatchWorkgroups(x, y = 1, z = 1) {
              encDispatches.push({ entryPoint: curPipe?.entryPoint || 'unknown', bg: curBg, dynOffsets: curDyn.slice(), wg: [x, y, z] });
            },
            end() {},
          };
        },
        clearBuffer() {},
        copyBufferToBuffer() {},
        copyBufferToTexture(src, dst, size) {
          encCopies.push({ srcLabel: src.buffer?.label, dstTex: dst.texture, dstMip: dst.mipLevel ?? 0, dstOrigin: dst.origin ?? [0, 0, 0], size });
        },
        copyTextureToBuffer() {},
        copyTextureToTexture() {},
        finish() { return { _dispatches: encDispatches, _copies: encCopies }; },
      };
    },
    queue: {
      writeBuffer(buf, bufOffset, data, dataOffset = 0, size = undefined) {
        if (buf === uRingBuf || buf?.label === 's6k-uring') {
          const isView = ArrayBuffer.isView(data);
          const bpe = isView ? (data.BYTES_PER_ELEMENT || 1) : 1;
          const srcByteOff = (isView ? data.byteOffset : 0) + dataOffset * bpe;
          const totalBytes = data.byteLength;
          const copyBytes = size !== undefined ? size * bpe : (totalBytes - dataOffset * bpe);
          const ab = isView ? data.buffer : data;
          uRingShadow.set(new Uint8Array(ab, srcByteOff, copyBytes), bufOffset);
        }
      },
      writeTexture() {},
      submit(cmdBufs) {
        for (const cb of cmdBufs) {
          for (const d of (cb._dispatches || [])) {
            const uOff = d.dynOffsets[0] ?? 0;
            const uniformU32 = new Uint32Array(uRingShadow.slice(uOff, uOff + 64).buffer);
            dispatches.push({ entryPoint: d.entryPoint, entries: d.bg?.entries || [], uniformU32, wg: d.wg });
          }
          for (const c of (cb._copies || [])) copyBufToTex.push(c);
        }
      },
      onSubmittedWorkDone() { return Promise.resolve(); },
    },
  };

  return { device, dispatches, copyBufToTex, compiledEntryPoints };
}

// =============================================================================
// 1. Version Sync & Unified 4.5 MiB (4608 KiB) Default Cap
// =============================================================================
test('v7.1.5 version sync and unified NTC_4K_MAX_BYTES (4608 KiB = 4.5 MiB)', () => {
  assert.equal(S6K_SDK_VERSION, '7.1.5');
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  assert.equal(pkg.version, '7.1.5');
  assert.equal(lock.version, '7.1.5');
  assert.equal(lock.packages[''].version, '7.1.5');
  assert.equal(NTC_4K_MAX_BYTES, 4608 * 1024);
});

// =============================================================================
// 2. Item 9: Exact 4K BC7 Mip-Chain Byte Count Lock & Evidence File Check
// =============================================================================
test('Item 9: mipChainBytesBC(4096, 16) === 22,369,648 B (pair === 44,739,296 B) and evidence/f2-4k-grid-sweep.json matches', () => {
  const single4kBc7 = mipChainBytesBC(4096, 16);
  const pair4kBc7 = 2 * single4kBc7;
  assert.equal(single4kBc7, 22369648, '4096^2 13-mip BC7 chain must include 16 B each for 4x4, 2x2, 1x1 mips');
  assert.equal(pair4kBc7, 44739296);
  assert.equal(textureMipChainBytes(4096, 13, 'bc7-rgba-unorm'), 22369648);
  assert.equal(textureMipChainBytes(4096, 13, 'astc-4x4-unorm'), 22369648);

  const sweep = JSON.parse(readFileSync(path.join(ROOT, 'evidence/f2-4k-grid-sweep.json'), 'utf8'));
  assert.equal(
    sweep.baseline4kBc7PairMipBytes,
    44739296,
    'evidence/f2-4k-grid-sweep.json baseline4kBc7PairMipBytes must match exact 2 * mipChainBytesBC(4096, 16)',
  );
});

// =============================================================================
// 3. Item 4 (Trap C-1): Opt-In bc7ColorAlpha / bcMode: 'color-alpha' Routing
// =============================================================================
test('Item 4 (Trap C-1): bakeMaterial default keeps cs_encode_bcn_pair (bit12=0); bc7ColorAlpha=true routes bit12=4096 via cs_encode_bcn_ext', async () => {
  const brickBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets/blueprint/red_brick.s6k')));
  const decoded = decodeS6k(brickBytes);

  // Default (bc7ColorAlpha: false) -> cs_encode_bcn_pair, bit12=0, cs_encode_bcn_ext NOT compiled!
  const envDef = createMockGpuDevice(['texture-compression-bc']);
  const bakerDef = new Synth6kBaker(envDef.device);
  const matDef = await bakerDef.bakeMaterial(decoded, { size: 256, format: 'bc7', generateMips: false, _cacheNtcGrid: false });
  const bcnDef = envDef.dispatches.filter((d) => d.entryPoint.startsWith('cs_encode_'));
  assert.equal(bcnDef.length, 1);
  assert.equal(bcnDef[0].entryPoint, 'cs_encode_bcn_pair');
  assert.equal(bcnDef[0].uniformU32[3] & 4096, 0, 'Default bakeMaterial must leave bit12=0');
  assert.equal(envDef.compiledEntryPoints.has('cs_encode_bcn_ext'), false, 'Default bakeMaterial must not eagerly compile v5Ext');
  matDef.destroy();
  bakerDef.dispose();

  // Opt-in (bc7ColorAlpha: true) -> lazily compiles v5Ext, dispatches cs_encode_bcn_ext with bit12=4096 and bit5(32)=0!
  const envOpt = createMockGpuDevice(['texture-compression-bc']);
  const bakerOpt = new Synth6kBaker(envOpt.device);
  const matOpt = await bakerOpt.bakeMaterial(decoded, { size: 256, format: 'bc7', generateMips: false, bc7ColorAlpha: true, _cacheNtcGrid: false });
  const bcnOpt = envOpt.dispatches.filter((d) => d.entryPoint.startsWith('cs_encode_'));
  assert.equal(bcnOpt.length, 1);
  assert.equal(bcnOpt[0].entryPoint, 'cs_encode_bcn_ext');
  assert.equal(bcnOpt[0].uniformU32[3] & 4096, 4096, 'bc7ColorAlpha=true must set bit12=4096');
  assert.equal(bcnOpt[0].uniformU32[3] & 32, 0, 'bc7ColorAlpha=true must NOT set cutout tex0Mode5Alpha bit5=32');
  matOpt.destroy();
  bakerOpt.dispose();

  // ASTC target with bc7ColorAlpha: true -> dispatches cs_encode_astc_pair with bit12=4096 and does NOT compile v5Ext
  const envAstc = createMockGpuDevice(['texture-compression-astc']);
  const bakerAstc = new Synth6kBaker(envAstc.device);
  const matAstc = await bakerAstc.bakeMaterial(decoded, { size: 256, format: 'astc', generateMips: false, bc7ColorAlpha: true, _cacheNtcGrid: false });
  const astcDisp = envAstc.dispatches.filter((d) => d.entryPoint === 'cs_encode_astc_pair');
  assert.equal(astcDisp.length, 1);
  assert.equal(astcDisp[0].uniformU32[3] & 4096, 4096);
  assert.equal(envAstc.compiledEntryPoints.has('cs_encode_bcn_ext'), false);
  matAstc.destroy();
  bakerAstc.dispose();
});

test('Item 4 (Trap C-1): encodeRGBA8Layer & encodeRGBA8LayerPair handle color-alpha single-dispatch swap and dual color-alpha split', async () => {
  const env = createMockGpuDevice(['texture-compression-bc']);
  const baker = new Synth6kBaker(env.device);
  const rgba = new Uint8Array(64 * 64 * 4).fill(128);
  const dstBc7 = env.device.createTexture({
    label: 'dst-bc7',
    size: [64, 64, 4],
    mipLevelCount: 1,
    format: 'bc7-rgba-unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
  });
  const dstBc5 = env.device.createTexture({
    label: 'dst-bc5',
    size: [64, 64, 2],
    mipLevelCount: 1,
    format: 'bc5-rg-unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
  });

  const captureEncodes = async (fn) => {
    const startD = env.dispatches.length;
    const startC = env.copyBufToTex.length;
    await fn();
    return {
      dispatches: env.dispatches.slice(startD).filter((d) => d.entryPoint.startsWith('cs_encode_')),
      copies: env.copyBufToTex.slice(startC),
    };
  };

  // 1) encodeRGBA8Layer with bcMode: 'color-alpha' -> Slot 0 cs_encode_bcn_ext (bit12=4096, skipTex0=0, skipTex1=8)
  const rSingle = await captureEncodes(() => baker.encodeRGBA8Layer(rgba, dstBc7, 0, { generateMips: false, bcMode: 'color-alpha' }));
  assert.equal(rSingle.dispatches.length, 1);
  assert.equal(rSingle.dispatches[0].entryPoint, 'cs_encode_bcn_ext');
  assert.equal(rSingle.dispatches[0].uniformU32[3] & 4096, 4096);
  assert.equal(rSingle.dispatches[0].uniformU32[3] & 4, 0);
  assert.equal(rSingle.dispatches[0].uniformU32[3] & 8, 8);

  // 2) encodeRGBA8LayerPair('color-alpha', 'normal') -> 1 single cs_encode_bcn_ext dispatch (swap=false)
  const rPairAN = await captureEncodes(() => baker.encodeRGBA8LayerPair(rgba, rgba, dstBc7, 0, 1, {
    generateMips: false, bcModeA: 'color-alpha', bcModeB: 'normal',
  }));
  assert.equal(rPairAN.dispatches.length, 1);
  assert.equal(rPairAN.dispatches[0].entryPoint, 'cs_encode_bcn_ext');
  assert.equal(rPairAN.dispatches[0].uniformU32[3] & 4096, 4096);
  assert.equal(rPairAN.dispatches[0].uniformU32[3] & 256, 256);
  assert.equal(rPairAN.copies[0].dstOrigin[2], 0, 'Slot 0 (color-alpha) writes layerA=0');
  assert.equal(rPairAN.copies[1].dstOrigin[2], 1, 'Slot 1 (normal) writes layerB=1');

  // 3) encodeRGBA8LayerPair('normal', 'color-alpha') -> 1 single cs_encode_bcn_ext dispatch (swap=true!)
  const rPairNA = await captureEncodes(() => baker.encodeRGBA8LayerPair(rgba, rgba, dstBc7, 0, 1, {
    generateMips: false, bcModeA: 'normal', bcModeB: 'color-alpha',
  }));
  assert.equal(rPairNA.dispatches.length, 1);
  assert.equal(rPairNA.dispatches[0].entryPoint, 'cs_encode_bcn_ext');
  assert.equal(rPairNA.dispatches[0].uniformU32[3] & 4096, 4096);
  assert.equal(rPairNA.dispatches[0].uniformU32[3] & 256, 256);
  assert.equal(rPairNA.copies[0].dstOrigin[2], 1, 'Swapped Slot 0 (color-alpha) writes layerB=1');
  assert.equal(rPairNA.copies[1].dstOrigin[2], 0, 'Swapped Slot 1 (normal) writes layerA=0');

  // 4) encodeRGBA8LayerPair('color-alpha', BC5) -> 1 single cs_encode_bcn_ext dispatch (bit12=4096 + bit1=2!)
  const rPairBc5 = await captureEncodes(() => baker.encodeRGBA8LayerPair(rgba, rgba, dstBc7, 0, 0, {
    dstTexB: dstBc5, generateMips: false, bcModeA: 'color-alpha', bcModeB: 'normal',
  }));
  assert.equal(rPairBc5.dispatches.length, 1);
  assert.equal(rPairBc5.dispatches[0].entryPoint, 'cs_encode_bcn_ext');
  assert.equal(rPairBc5.dispatches[0].uniformU32[3] & (4096 | 2), 4096 | 2);

  // 5) encodeRGBA8LayerPair('color-alpha', 'color-alpha') -> splits into 2 single-slice cs_encode_bcn_ext dispatches, BOTH bit12=4096 on Slot 0!
  const rPairDual = await captureEncodes(() => baker.encodeRGBA8LayerPair(rgba, rgba, dstBc7, 2, 3, {
    generateMips: false, bcModeA: 'color-alpha', bcModeB: 'color-alpha',
  }));
  assert.equal(rPairDual.dispatches.length, 2);
  for (const d of rPairDual.dispatches) {
    assert.equal(d.entryPoint, 'cs_encode_bcn_ext');
    assert.equal(d.uniformU32[3] & 4096, 4096);
    assert.equal(d.uniformU32[3] & 4, 0, 'Both split slices must write via Slot 0');
    assert.equal(d.uniformU32[3] & 8, 8);
  }

  // 6) encodeRGBA8LayerPair with { bc7ColorAlpha: true } (default bcModeA='color', bcModeB='data') -> 1 single cs_encode_bcn_ext dispatch!
  const rPairOpt = await captureEncodes(() => baker.encodeRGBA8LayerPair(rgba, rgba, dstBc7, 0, 1, {
    generateMips: false, bc7ColorAlpha: true,
  }));
  assert.equal(rPairOpt.dispatches.length, 1);
  assert.equal(rPairOpt.dispatches[0].entryPoint, 'cs_encode_bcn_ext');
  assert.equal(rPairOpt.dispatches[0].uniformU32[3] & (4096 | 1), 4096 | 1);

  dstBc7.destroy();
  dstBc5.destroy();
  baker.dispose();
});

// =============================================================================
// 4. Item 7: verify-native-parity normalizeNativeCliReport totalPeakBytes Passthrough
// =============================================================================
test('Item 7: normalizeNativeCliReport passes through additive transientPeakBytes and totalPeakBytes cleanly', () => {
  const full = normalizeNativeCliReport({
    adapter: { name: 'Mock GPU', driver: '1.0.0', isSoftware: false, validationEnabled: true },
    enabledFeatures: { supportsBC: true },
    validationErrors: 0,
    bakeMs: 10.5,
    vram: {
      postDisposeLiveBytes: 0,
      transientPeakBytes: 256_000_000,
      totalPeakBytes: 300_739_296,
      corruptionErrors: 0,
    },
  });
  assert.deepEqual(full.missingFields, []);
  assert.equal(full.transientPeakBytes, 256_000_000);
  assert.equal(full.totalPeakBytes, 300_739_296);

  const partial = normalizeNativeCliReport({
    adapter: { name: 'Mock GPU', driver: '1.0.0', isSoftware: false, validationEnabled: true },
    validationErrors: 0,
    vram: { postDisposeLiveBytes: 0, corruptionErrors: 0 },
  });
  assert.deepEqual(partial.missingFields, []);
  assert.equal(partial.transientPeakBytes, null);
  assert.equal(partial.totalPeakBytes, null);
});
