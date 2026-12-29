// Synth-6K v7.1.4 Pure-CPU Runtime Hardening & Parity Gate Regression Suite
// Tests H1 (tilePaceEvery + Trap R-2 + stage breadcrumbs + device.lost),
// H2 / Kit 2 8B (lockstep ping-pong fuseTarget reuse + Trap R-1 span0==span1 fallback),
// Kit 2 8C2 (Trap S-3 bit3=8u terminal full-scale fuse predicate across all paths),
// H3 (deferred scratch eviction + Trap R-2 safe _uRingBuf rollover),
// H4 (_cacheNtcGrid: false strict lookup bypass + bakeGelatinMaterial forwarding),
// Striped readTextureMipF32 (<=16 MiB at 4096^2 + odd-height tail + mip/layer),
// verify-native-parity --strict / non-masking normalizeNativeCliReport,
// and v7.1.4 version / legacy adapter cleanup hygiene.
// Runs 100% on CPU (zero GPU / zero BrowserStack).

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { createGelatinSynth6k, packLiveUniform } from '../src/gelatin-synth6k.js';
import { S6kBakeError, S6kDeviceLostError, Synth6kBaker } from '../src/s6k-baker.js';
import { decodeS6k, encodeS6k } from '../src/s6k-codec.js';
import { GpuResourceLedger } from '../src/s6k-ledger.js';
import { inferMicroDetailParams, packMicroDetailUniform } from '../src/s6k-micro-detail.js';
import {
  CORE_WORDS,
  S6K_CHANNEL_MASK,
  S6K_SDK_VERSION,
  W,
  createDefaultCorePreset,
  isArrayBuffer,
  isFloat32Array,
  isInt8Array,
  isUint8Array,
} from '../src/s6k-schema.js';
import { S6kVirtualTileCache } from '../src/s6k-virtual-cache.js';
import { decodeS6kAsync, terminateDefaultDecodePool } from '../src/s6k-worker-decode.js';
import {
  computeReadbackStripeRows,
  createDawnReadbackHelper,
  decodeAstc4x4BlockSafe,
} from '../tools/compare-native-vs-webgpu.mjs';
import {
  evaluateParityGates,
  normalizeNativeCliReport,
  parseArgs as parseParityArgs,
} from '../tools/verify-native-parity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Ensure WebGPU global flag bitmasks exist in pure-CPU Node without importing Dawn
if (typeof globalThis.GPUBufferUsage === 'undefined') {
  globalThis.GPUBufferUsage = {
    MAP_READ: 0x0001,
    MAP_WRITE: 0x0002,
    COPY_SRC: 0x0004,
    COPY_DST: 0x0008,
    INDEX: 0x0010,
    VERTEX: 0x0020,
    UNIFORM: 0x0040,
    STORAGE: 0x0080,
    INDIRECT: 0x0100,
    QUERY_RESOLVE: 0x0200,
  };
}
if (typeof globalThis.GPUTextureUsage === 'undefined') {
  globalThis.GPUTextureUsage = {
    COPY_SRC: 0x01,
    COPY_DST: 0x02,
    TEXTURE_BINDING: 0x04,
    STORAGE_BINDING: 0x08,
    RENDER_ATTACHMENT: 0x10,
  };
}
if (typeof globalThis.GPUShaderStage === 'undefined') {
  globalThis.GPUShaderStage = { VERTEX: 0x1, FRAGMENT: 0x2, COMPUTE: 0x4 };
}
if (typeof globalThis.GPUMapMode === 'undefined') {
  globalThis.GPUMapMode = { READ: 0x0001, WRITE: 0x0002 };
}

function createMockGpuDevice({
  features = ['texture-compression-bc'],
  maxStorageBufferBindingSize = 128 * 1024 * 1024,
  maxBufferSize = 256 * 1024 * 1024,
  maxTextureDimension2D = 8192,
  deferQueueDone = false,
  onWorkDoneCall = null,
  onMapAsyncCall = null,
} = {}) {
  let resolveLost;
  const lost = new Promise((r) => { resolveLost = r; });

  const createdTextures = [];
  const createdBuffers = [];
  const destroyedResources = new Set();
  const dispatches = [];
  const queueSubmissions = [];
  const pendingWorkDone = [];
  let workDoneCalls = 0;
  let uRingShadow = new Uint8Array(2 * 1024 * 1024);
  let uRingBuf = null;
  let idSeq = 1;

  const device = {
    features: new Set(features),
    limits: {
      maxStorageBufferBindingSize,
      maxBufferSize,
      maxTextureDimension2D,
      minUniformBufferOffsetAlignment: 256,
    },
    lost,
    pushErrorScope() {},
    async popErrorScope() { return null; },
    createSampler(desc = {}) {
      return { _kind: 'sampler', _id: idSeq++, label: desc.label || '' };
    },
    createShaderModule(desc = {}) {
      return { _kind: 'module', _id: idSeq++, label: desc.label || '', code: desc.code || '' };
    },
    createBindGroupLayout(desc = {}) {
      return { _kind: 'bgl', _id: idSeq++, entries: desc.entries || [] };
    },
    createPipelineLayout(desc = {}) {
      return { _kind: 'pl', _id: idSeq++, bindGroupLayouts: desc.bindGroupLayouts || [] };
    },
    createComputePipeline(desc = {}) {
      const p = {
        _kind: 'pipeline',
        _id: idSeq++,
        entryPoint: desc.compute?.entryPoint || 'unknown',
        getBindGroupLayout: () => ({ _kind: 'bgl-auto' }),
      };
      return p;
    },
    async createComputePipelineAsync(desc = {}) {
      return device.createComputePipeline(desc);
    },
    createBindGroup(desc = {}) {
      return { _kind: 'bg', _id: idSeq++, entries: desc.entries || [] };
    },
    createBuffer(desc = {}) {
      const buf = {
        _kind: 'buffer',
        _id: idSeq++,
        label: desc.label || '',
        size: desc.size || 0,
        usage: desc.usage || 0,
        destroyed: false,
        _mapped: false,
        _data: new ArrayBuffer(Math.min(desc.size || 0, 1024)),
        async mapAsync(mode, offset = 0, size = buf.size) {
          if (onMapAsyncCall) await onMapAsyncCall(buf, mode, offset, size);
          buf._mapped = true;
        },
        getMappedRange(offset = 0, size = buf.size) {
          return new ArrayBuffer(size);
        },
        unmap() { buf._mapped = false; },
        destroy() {
          if (!buf.destroyed) {
            buf.destroyed = true;
            destroyedResources.add(buf);
          }
        },
      };
      createdBuffers.push(buf);
      if (buf.label === 's6k-uring') {
        uRingBuf = buf;
        if (uRingShadow.byteLength < buf.size) uRingShadow = new Uint8Array(buf.size);
      }
      return buf;
    },
    createTexture(desc = {}) {
      const sizeArr = Array.isArray(desc.size)
        ? desc.size
        : [desc.size?.width ?? 1, desc.size?.height ?? 1, desc.size?.depthOrArrayLayers ?? 1];
      const tex = {
        _kind: 'texture',
        _id: idSeq++,
        label: desc.label || '',
        width: sizeArr[0],
        height: sizeArr[1] ?? 1,
        depthOrArrayLayers: sizeArr[2] ?? 1,
        mipLevelCount: desc.mipLevelCount ?? 1,
        format: desc.format || 'rgba8unorm',
        usage: desc.usage || 0,
        destroyed: false,
        createView(vDesc = {}) {
          return { _kind: 'view', tex, desc: vDesc };
        },
        destroy() {
          if (!tex.destroyed) {
            tex.destroyed = true;
            destroyedResources.add(tex);
          }
        },
      };
      createdTextures.push(tex);
      return tex;
    },
    createCommandEncoder() {
      const encDispatches = [];
      return {
        beginComputePass() {
          let curPipe = null;
          let curBg = null;
          let curDyn = [];
          return {
            setPipeline(p) { curPipe = p; },
            setBindGroup(_idx, bg, dyn) {
              curBg = bg;
              curDyn = dyn ? Array.from(dyn) : [];
            },
            dispatchWorkgroups(x, y = 1, z = 1) {
              encDispatches.push({
                entryPoint: curPipe?.entryPoint || 'unknown',
                bg: curBg,
                dynOffsets: curDyn.slice(),
                wg: [x, y, z],
              });
            },
            end() {},
          };
        },
        clearBuffer() {},
        copyBufferToBuffer() {},
        copyBufferToTexture() {},
        copyTextureToBuffer() {},
        copyTextureToTexture() {},
        finish() {
          return { _dispatches: encDispatches };
        },
      };
    },
    queue: {
      writeBuffer(buf, bufOffset, data, dataOffset = 0, size = undefined) {
        if (buf === uRingBuf || buf?.label === 's6k-uring') {
          const isView = ArrayBuffer.isView(data);
          const bpe = isView ? (data.BYTES_PER_ELEMENT || 1) : 1;
          const srcByteOff = (isView ? data.byteOffset : 0) + dataOffset * bpe;
          const totalBytes = isView ? data.byteLength : data.byteLength;
          const copyBytes = size !== undefined ? size * bpe : (totalBytes - dataOffset * bpe);
          const ab = isView ? data.buffer : data;
          uRingShadow.set(new Uint8Array(ab, srcByteOff, copyBytes), bufOffset);
        }
      },
      writeTexture() {},
      submit(cmdBufs) {
        queueSubmissions.push(cmdBufs);
        for (const cb of cmdBufs) {
          for (const d of (cb._dispatches || [])) {
            const uOff = d.dynOffsets[0] ?? 0;
            const uniformU32 = new Uint32Array(uRingShadow.slice(uOff, uOff + 64).buffer);
            dispatches.push({
              entryPoint: d.entryPoint,
              entries: d.bg?.entries || [],
              dynOffsets: d.dynOffsets,
              uniformU32,
              wg: d.wg,
            });
          }
        }
      },
      onSubmittedWorkDone() {
        workDoneCalls++;
        if (onWorkDoneCall) {
          const hookRes = onWorkDoneCall(workDoneCalls);
          if (hookRes && typeof hookRes.then === 'function') return hookRes;
        }
        if (deferQueueDone) {
          let resolve;
          const p = new Promise((r) => { resolve = r; });
          pendingWorkDone.push(resolve);
          return p;
        }
        return Promise.resolve();
      },
    },
  };

  return {
    device,
    triggerLost(reason = 'unknown', message = 'DXGI_ERROR_DEVICE_HUNG') {
      resolveLost({ reason, message });
    },
    flushPendingWorkDone() {
      const list = pendingWorkDone.splice(0, pendingWorkDone.length);
      for (const r of list) r();
    },
    get workDoneCalls() { return workDoneCalls; },
    createdTextures,
    createdBuffers,
    destroyedResources,
    dispatches,
    queueSubmissions,
  };
}

function loadRedBrickDecoded() {
  const bytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets/blueprint/red_brick.s6k')));
  return decodeS6k(bytes);
}

// =============================================================================
// 1. Version & Legacy Adapter Cleanup Hygiene
// =============================================================================
test('v7.1.4+ version sync and legacy adapter directory removal', () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(S6K_SDK_VERSION, pkg.version);
  assert.match(pkg.version, /^7\.1\.\d+$/);
  assert.equal(existsSync(path.join(ROOT, 'adapters')), false, 'legacy adapters/ directory must be deleted');
  const codecSrc = readFileSync(path.join(ROOT, 'src/s6k-codec.js'), 'utf8');
  assert.equal(/surfaces\.js/i.test(codecSrc), false, 'src/s6k-codec.js must not mention removed legacy downstream code');
});

// =============================================================================
// 2. H1: tilePaceEvery (Default 4 on 4K, Trap R-2 wait:false, Invalid, Breadcrumbs)
// =============================================================================
test('H1: 4K NTCB bake defaults to tilePaceEvery=4 under wait:true and stays non-blocking under wait:false (Trap R-2)', async () => {
  const decoded = loadRedBrickDecoded();

  // Default 4K wait:true -> 16 tiles + coarse tail = 17 submits, 4 intermediate paces + 1 final wait = 5 onSubmittedWorkDone calls
  const env1 = createMockGpuDevice();
  const baker1 = new Synth6kBaker(env1.device);
  const mat1 = await baker1.bakeMaterial(decoded, { size: 4096, format: 'bc7', wait: true, _cacheNtcGrid: false });
  assert.equal(env1.queueSubmissions.length, 17, '4K tiled BC7 submits 16 tiles + 1 coarse tail');
  assert.equal(env1.workDoneCalls, 5, 'default tilePaceEvery=4 paces at tiles 4,8,12,16 + final wait');
  mat1.destroy();
  baker1.dispose();

  // tilePaceEvery: 0 disables intermediate pacing -> 1 final wait only
  const env2 = createMockGpuDevice();
  const baker2 = new Synth6kBaker(env2.device);
  const mat2 = await baker2.bakeMaterial(decoded, { size: 4096, format: 'bc7', tilePaceEvery: 0, wait: true, _cacheNtcGrid: false });
  assert.equal(env2.workDoneCalls, 1, 'tilePaceEvery=0 disables intermediate tile pacing');
  mat2.destroy();
  baker2.dispose();

  // Trap R-2: wait:false MUST remain strictly non-blocking even when tilePaceEvery is explicitly set
  const env3 = createMockGpuDevice({ deferQueueDone: true });
  const baker3 = new Synth6kBaker(env3.device);
  const mat3 = await baker3.bakeMaterial(decoded, { size: 4096, format: 'bc7', tilePaceEvery: 2, wait: false, _cacheNtcGrid: false });
  // Only the post-submit transient retirement for uncached texG0/texG1 calls onSubmittedWorkDone (fire-and-forget, never awaited!)
  assert.equal(env3.queueSubmissions.length, 17);
  assert.equal(env3.workDoneCalls, 1, 'wait:false must NOT await tile pacing fences mid-loop');
  mat3.destroy();
  env3.flushPendingWorkDone();
  baker3.dispose();

  // Invalid tilePaceEvery throws S6kBakeError(INVALID_TILE_PACE)
  const env4 = createMockGpuDevice();
  const baker4 = new Synth6kBaker(env4.device);
  await assert.rejects(
    () => baker4.bakeMaterial(decoded, { size: 1024, format: 'bc7', tilePaceEvery: -1 }),
    (err) => err instanceof S6kBakeError && err.code === 'INVALID_TILE_PACE',
  );
  baker4.dispose();
});

test('H1: mid-tile and readback device.lost carry exact stage breadcrumb and leave zero leaked outputs', async () => {
  const decoded = loadRedBrickDecoded();

  // Mid-tile loss at first pacing fence (tile 4/16)
  let triggerTileLost;
  const env = createMockGpuDevice({
    onWorkDoneCall(callNum) {
      if (callNum === 1) {
        queueMicrotask(() => triggerTileLost('unknown', 'DXGI_ERROR_DEVICE_HUNG'));
        return new Promise(() => {}); // Never resolves (simulates hung queue until lost rejects _raceLost)
      }
      return Promise.resolve();
    },
  });
  triggerTileLost = env.triggerLost;
  const ledger = new GpuResourceLedger(env.device);
  const baker = new Synth6kBaker(env.device, { ledger });

  await assert.rejects(
    () => baker.bakeMaterial(decoded, { size: 4096, format: 'bc7', wait: true, _cacheNtcGrid: false }),
    (err) => {
      assert.ok(err instanceof S6kDeviceLostError, `Expected S6kDeviceLostError, got ${err}`);
      assert.equal(err.stage, 'ntcb:pace(4/16)');
      assert.match(err.message, /\[stage=ntcb:pace\(4\/16\)\]/);
      return true;
    },
  );
  // Output textures + internal resources cleaned up on device lost -> 0 B live
  assert.equal(ledger.snapshot().liveBytes, 0, 'Device loss must clean up all owned outputs and internal scratch');

  // Readback loss carries exact readback stage breadcrumb and destroys temp staging buffer
  let triggerReadLost;
  const envR = createMockGpuDevice({
    onMapAsyncCall() {
      queueMicrotask(() => triggerReadLost('unknown', 'DXGI_ERROR_DEVICE_HUNG'));
      return new Promise(() => {});
    },
  });
  triggerReadLost = envR.triggerLost;
  const bakerR = new Synth6kBaker(envR.device);
  const fakeTex = envR.device.createTexture({ label: 'fake-bc', size: [4096, 4096, 1], format: 'bc7-rgba-unorm', usage: GPUTextureUsage.COPY_SRC });
  await assert.rejects(
    () => bakerR.readTextureMipRaw(fakeTex, 0, 4096, 0, true),
    (err) => err instanceof S6kDeviceLostError && err.stage === 'readback(bc:mip=0,layer=0,4096x4096)',
  );
  const stageBuf = envR.createdBuffers.find((b) => b.label === 's6k-read-stage-tmp');
  assert.ok(stageBuf?.destroyed, 'Temp readback staging buffer must be destroyed on device lost');
});

// =============================================================================
// 3. Kit 2 8B + Trap R-1: Ping-Pong Opposite Texture Reuse & span0===span1 Fallback
// =============================================================================
test('8B + Trap R-1: 4K 2-octave NTCB reuses opposite ping-pong slot (0 ntc_state_out, -42.29 MiB) and falls back when span0===span1', async () => {
  const decoded = loadRedBrickDecoded();
  const env = createMockGpuDevice();
  const baker = new Synth6kBaker(env.device);
  const mat = await baker.bakeMaterial(decoded, { size: 4096, format: 'bc7', wait: true, _cacheNtcGrid: false });

  // Zero s6k-ntc-out-* textures should be allocated for 2-octave Blueprint when span0 !== span1
  const outStateTexes = env.createdTextures.filter((t) => t.label.startsWith('s6k-ntc-out-'));
  assert.equal(outStateTexes.length, 0, `Expected 0 s6k-ntc-out-* textures under 8B, got ${outStateTexes.map((t) => t.label)}`);

  // Verify every cs_ntc_fuse_residual dispatch binds 3 strictly distinct textures (base, nca, opposite ping-pong out)
  const fuseDispatches = env.dispatches.filter((d) => d.entryPoint === 'cs_ntc_fuse_residual');
  assert.equal(fuseDispatches.length, 32, '16 tiles x 2 octaves = 32 fuse dispatches');
  for (const d of fuseDispatches) {
    const texBase = d.entries.find((e) => e.binding === 2)?.resource?.tex;
    const texNca = d.entries.find((e) => e.binding === 3)?.resource?.tex;
    const texOut = d.entries.find((e) => e.binding === 5)?.resource?.tex;
    assert.ok(texBase && texNca && texOut, 'fuse dispatch must bind base, nca, out textures');
    assert.notEqual(texBase, texNca);
    assert.notEqual(texBase, texOut);
    assert.notEqual(texNca, texOut);
    assert.match(texOut.label, /^s6k-nca-s[AB]-/, `fuse target must be opposite ping-pong texture, got ${texOut.label}`);
  }
  mat.destroy();

  // Trap R-1: Synthetic schedule where span0 === span1 (useQuads=true, outW=64, steps0=18, steps1=2 -> span0=88 === span1=88)
  const customDecoded = structuredClone(decoded);
  customDecoded.sections.NCAP.levelSteps = [18, 2];
  const ntcRes = baker._prepareNtcResources(customDecoded, { cacheGrid: false });
  const prevCount = env.dispatches.length;
  const enc = env.device.createCommandEncoder();
  baker._encodeNtcTileState(enc, customDecoded, ntcRes, {
    size: 512, outW: 64, orgX: 0, orgY: 0, useQuads: true, seed: 1, detailStrength: 1.0, pbr2texOnly: true,
  });
  baker._flushURing();
  env.device.queue.submit([enc.finish()]);
  const newFuses = env.dispatches.slice(prevCount).filter((d) => d.entryPoint === 'cs_ntc_fuse_residual');
  assert.equal(newFuses.length, 2);
  const halfOutTex = newFuses[0].entries.find((e) => e.binding === 5)?.resource?.tex;
  const fullOutTex = newFuses[1].entries.find((e) => e.binding === 5)?.resource?.tex;
  assert.equal(halfOutTex.label, 's6k-ntc-out-88', 'Trap R-1: when span0 === span1, resHalf MUST fall back to ntc_state_out');
  assert.match(fullOutTex.label, /^s6k-nca-s[AB]-88$/, 'full-scale outFull still reuses opposite ping-pong');
  ntcRes.texG0.destroy();
  ntcRes.texG1.destroy();

  // Case A (!runFine / detailStrength=0): still allocates s6k-ntc-out-* cleanly
  const matNoFine = await baker.bakeMaterial(decoded, { size: 512, format: 'rgba8', detailStrength: 0, wait: true, _cacheNtcGrid: false });
  assert.ok(env.createdTextures.some((t) => t.label === 's6k-ntc-out-512'));
  matNoFine.destroy();
  baker.dispose();
});

// =============================================================================
// 4. Kit 2 8C2 + Trap S-3: bit3 = 8u Terminal Fuse Flag Predicate Across All Paths
// =============================================================================
test('8C2 + Trap S-3: bit3=8u is set ONLY on terminal full-scale fuse for pbr-2tex without auxPack/ext/emissive', async () => {
  const decoded = loadRedBrickDecoded();
  const env = createMockGpuDevice();
  const baker = new Synth6kBaker(env.device);

  const runAndReadFuseFlags = async (fn) => {
    const start = env.dispatches.length;
    await fn();
    return env.dispatches
      .slice(start)
      .filter((d) => d.entryPoint === 'cs_ntc_fuse_residual')
      .map((d) => d.uniformU32[3]);
  };

  // 1) bakeMaterial pbr-2tex (BC7 & RGBA8) without auxPack -> half bit3=0, full bit3=8
  const flagsPbrBc = await runAndReadFuseFlags(async () => {
    const m = await baker.bakeMaterial(decoded, { size: 512, format: 'bc7', _cacheNtcGrid: false });
    m.destroy();
  });
  assert.equal(flagsPbrBc.length, 2);
  assert.equal(flagsPbrBc[0] & 8, 0, 'half-scale fuse must NEVER set bit3');
  assert.equal(flagsPbrBc[1] & 8, 8, 'pbr-2tex BC7 full-scale fuse MUST set bit3=8');

  const flagsPbrRgba = await runAndReadFuseFlags(async () => {
    const m = await baker.bakeMaterial(decoded, { size: 512, format: 'rgba8', _cacheNtcGrid: false });
    m.destroy();
  });
  assert.equal(flagsPbrRgba[0] & 8, 0);
  assert.equal(flagsPbrRgba[1] & 8, 8, 'pbr-2tex RGBA8 full-scale fuse MUST set bit3=8');

  // 2) bakeMaterial pbr-2tex WITH auxPack -> Trap S-3 requires bit3=0!
  const auxTex = env.device.createTexture({ label: 'aux-dst', size: [512, 512, 1], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC });
  const flagsWithAux = await runAndReadFuseFlags(async () => {
    const m = await baker.bakeMaterial(decoded, {
      size: 512, format: 'bc7', _cacheNtcGrid: false,
      auxPack: { dstTex: auxTex, channelMode: 1, initZero: true },
    });
    m.destroy();
  });
  assert.equal(flagsWithAux[1] & 8, 0, 'Trap S-3: bakeMaterial with auxPack MUST keep bit3=0');

  // 3) bakeMaterial detail-hybrid -> bit3=0
  const flagsDetail = await runAndReadFuseFlags(async () => {
    const m = await baker.bakeMaterial(decoded, { size: 512, outputProfile: 'detail-hybrid', compression: 'bc', _cacheNtcGrid: false });
    m.destroy();
  });
  assert.equal(flagsDetail[1] & 8, 0, 'detail-hybrid MUST keep bit3=0');

  // 4) bakeGltfPbr without ext/emissive -> bit3=8; WITH metallic/ext -> bit3=0
  const flagsGltfPlain = await runAndReadFuseFlags(async () => {
    const m = await baker.bakeGltfPbr(decoded, { size: 512, format: 'bc7', _cacheNtcGrid: false });
    m.destroy();
  });
  assert.equal(flagsGltfPlain[1] & 8, 8, 'bakeGltfPbr without ext/emissive sets bit3=8');

  const extDecoded = structuredClone(decoded);
  extDecoded.sections.NTCB.channelMask = S6K_CHANNEL_MASK.METALLIC;
  extDecoded.sections.NTCB.slots = { ...extDecoded.sections.NTCB.slots, channelMask: S6K_CHANNEL_MASK.METALLIC, metallicSlot: 0 };
  const flagsGltfExt = await runAndReadFuseFlags(async () => {
    const m = await baker.bakeGltfPbr(extDecoded, { size: 512, format: 'bc7', _cacheNtcGrid: false });
    m.destroy();
  });
  assert.equal(flagsGltfExt[1] & 8, 0, 'Trap S-3: bakeGltfPbr with needExtLinear MUST keep bit3=0');

  // 5) packAuxChannel -> bit3=0
  const flagsPackAux = await runAndReadFuseFlags(async () => {
    await baker.packAuxChannel(decoded, auxTex, 0, { size: 512, initZero: true });
  });
  assert.equal(flagsPackAux[1] & 8, 0, 'packAuxChannel MUST keep bit3=0');

  auxTex.destroy();
  baker.dispose();
});

// =============================================================================
// 5. H3: Deferred Scratch Eviction & Safe _uRingBuf Rollover (Trap R-2)
// =============================================================================
test('H3: scratch evictions defer destruction until queue completes and _uRingBuf rotates safely on wait:false rollover', async () => {
  const env = createMockGpuDevice({ deferQueueDone: true });
  const ledger = new GpuResourceLedger(env.device);
  const baker = new Synth6kBaker(env.device, { ledger });
  await baker.ensureReady();

  // Check deferred eviction across scratch pools
  const wp1 = baker._getWorkPair(256, 1);
  const wp2 = baker._getWorkPair(512, 1);
  assert.notEqual(wp1, wp2);
  assert.equal(wp1.tex0.destroyed, false, 'Old workPair must NOT be synchronously destroyed while work may be in flight');
  assert.equal(wp1.tex1.destroyed, false);

  const cp1 = baker._getCoarsePair(128, 2);
  baker._getCoarsePair(256, 2);
  assert.equal(cp1.tex0.destroyed, false, 'Old coarsePair must defer destroy');

  const ap1 = baker._getAuxWorkPair(128, 1);
  baker._getAuxWorkPair(256, 1);
  assert.equal(ap1.texA.destroyed, false, 'Old auxWorkPair must defer destroy');

  const em1 = baker._getEmissiveWork(128, 1);
  baker._getEmissiveWork(256, 1);
  assert.equal(em1.destroyed, false, 'Old emissiveWork must defer destroy');

  const gt1 = baker._getGltfWorkTriple(128, 1);
  baker._getGltfWorkTriple(256, 1);
  assert.equal(gt1.tex0.destroyed, false, 'Old gltfWorkTriple must defer destroy');

  const ntc1 = baker._getNtcStateTex('base', 520);
  baker._getNtcStateTex('base', 536);
  assert.equal(ntc1.destroyed, false, 'Old non-pow2 ntcStateTex must defer destroy');

  const nca1 = baker._getNcaStatePair(1040);
  baker._getNcaStatePair(1048);
  assert.equal(nca1[0].destroyed, false, 'Old non-pow2 ncaStatePair must defer destroy');

  const w1 = baker._ensureNcaWeights(4096);
  baker._ensureNcaWeights(16384);
  assert.equal(w1.destroyed, false, 'Old ncaWeightsBuf must defer destroy');

  // Trap R-2: _beginURingBatch(false) rollover > 1536 KiB rotates _uRingBuf without overwriting or sync-destroying old buffer
  const origURing = baker._uRingBuf;
  baker._beginURingBatch(false);
  baker._uRingOff = 1536 * 1024 + 256;
  baker._beginURingBatch(false);
  assert.notEqual(baker._uRingBuf, origURing, 'Rollover must allocate a fresh s6k-uring buffer');
  assert.equal(baker._uRingOff, 0);
  assert.equal(origURing.destroyed, false, 'Retired s6k-uring must NOT be synchronously destroyed while GPU work is pending');

  // Also verify wait:false followed by wait:true does NOT clobber offsets [0..512) before fence
  baker._uRingOff = 512;
  baker._uRingFlushed = 512;
  baker._beginURingBatch(true);
  assert.equal(baker._uRingOff, 512, 'wait:true immediately after wait:false must keep disjoint uniform offsets');

  // Resolving queue completion destroys ALL deferred resources cleanly!
  env.flushPendingWorkDone();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(wp1.tex0.destroyed, true);
  assert.equal(cp1.tex0.destroyed, true);
  assert.equal(ap1.texA.destroyed, true);
  assert.equal(em1.destroyed, true);
  assert.equal(gt1.tex0.destroyed, true);
  assert.equal(ntc1.destroyed, true);
  assert.equal(nca1[0].destroyed, true);
  assert.equal(w1.destroyed, true);
  assert.equal(origURing.destroyed, true);

  baker.dispose();
  assert.equal(ledger.snapshot().liveBytes, 0, '0 B leaked after dispose');
});

// =============================================================================
// 6. H4: _cacheNtcGrid: false Strict Bypass & bakeGelatinMaterial Forwarding
// =============================================================================
test('H4: _cacheNtcGrid: false strictly bypasses existing cache entries in bakeMaterial and bakeGelatinMaterial', async () => {
  const decoded = loadRedBrickDecoded();
  const env = createMockGpuDevice();
  const s6k = createGelatinSynth6k(env.device, { trackVram: true });

  // First bake with caching enabled populates _ntcGridCache
  const m1 = await s6k.bakeMaterial(decoded, { size: 256, format: 'rgba8', _cacheNtcGrid: true });
  const g0AfterCache = env.createdTextures.filter((t) => t.label.startsWith('s6k-ntc-g0-'));
  assert.equal(g0AfterCache.length, 1);
  assert.equal(g0AfterCache[0].destroyed, false, 'Cached G0 stays resident');
  m1.destroy();

  // Second bake with _cacheNtcGrid: true hits cache (0 new G0 allocations)
  const m2 = await s6k.bakeMaterial(decoded, { size: 256, format: 'rgba8', _cacheNtcGrid: true });
  assert.equal(env.createdTextures.filter((t) => t.label.startsWith('s6k-ntc-g0-')).length, 1, 'Cache hit reuses existing G0');
  m2.destroy();

  // Third bake with _cacheNtcGrid: false MUST bypass cache lookup, allocate fresh transient G0, and destroy it after bake
  const m3 = await s6k.bakeMaterial(decoded, { size: 256, format: 'rgba8', _cacheNtcGrid: false });
  const g0AfterBypass = env.createdTextures.filter((t) => t.label.startsWith('s6k-ntc-g0-'));
  assert.equal(g0AfterBypass.length, 2, '_cacheNtcGrid: false must allocate fresh transient grid instead of returning cache hit');
  assert.equal(g0AfterBypass[1].destroyed, true, 'Transient G0 from bypassed bake must be destroyed');
  m3.destroy();

  // bakeGelatinMaterial must also honor _cacheNtcGrid: false!
  const m4 = await s6k.bakeGelatinMaterial(decoded, { size: 256, format: 'rgba8', _cacheNtcGrid: false });
  const g0AfterGltf = env.createdTextures.filter((t) => t.label.startsWith('s6k-ntc-g0-'));
  assert.equal(g0AfterGltf.length, 3, 'bakeGelatinMaterial must forward _cacheNtcGrid: false');
  assert.equal(g0AfterGltf[2].destroyed, true);
  m4.destroy();

  s6k.dispose();
  assert.equal(s6k.vramSnapshot().liveBytes, 0);
});

// =============================================================================
// 7. Striped readTextureMipF32 (<=16 MiB at 4096^2, Odd-Height Tail, Layer/Mip)
// =============================================================================
test('Striped readTextureMipF32 stays <= 16 MiB at 4096^2 and reconstructs odd-height tails with exact layer/mip views', async () => {
  // Limits helper tests
  assert.equal(computeReadbackStripeRows(4096, 4096, { maxStorageBufferBindingSize: 128 * 1024 * 1024 }), 256);
  assert.equal(computeReadbackStripeRows(4096, 4096, { maxStorageBufferBindingSize: 4 * 1024 * 1024 }), 64);
  assert.throws(
    () => computeReadbackStripeRows(4096, 4096, { maxStorageBufferBindingSize: 1024 }),
    RangeError,
  );

  // Descriptor probe at 4096x4096 with WebGPU default 128 MiB storage binding limit
  const allocatedSizes = [];
  const destroyedFlags = [];
  const writeParamsLog = [];
  const viewDescs = [];
  const maxBind = 128 * 1024 * 1024;
  let lastStripeParams = [0, 0, 0, 0];

  const createReadbackMockDevice = (pixelEval) => {
    const bufs = [];
    return {
      limits: { maxStorageBufferBindingSize: maxBind, maxBufferSize: 256 * 1024 * 1024 },
      createShaderModule: () => ({}),
      createComputePipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
      createBindGroup: (desc) => desc,
      createBuffer(desc) {
        allocatedSizes.push({ size: desc.size, usage: desc.usage });
        const b = {
          size: desc.size,
          usage: desc.usage,
          destroyed: false,
          _storage: null,
          async mapAsync() {},
          getMappedRange(_off, size) {
            if (pixelEval) {
              const [w, stripeH, yBase] = lastStripeParams;
              const arr = new Float32Array(w * stripeH * 4);
              for (let ly = 0; ly < stripeH; ly++) {
                const y = yBase + ly;
                for (let x = 0; x < w; x++) {
                  const o = (ly * w + x) * 4;
                  const px = pixelEval(x, y);
                  arr[o] = px[0]; arr[o + 1] = px[1]; arr[o + 2] = px[2]; arr[o + 3] = px[3];
                }
              }
              return arr.buffer;
            }
            return new ArrayBuffer(size);
          },
          unmap() {},
          destroy() { b.destroyed = true; destroyedFlags.push(true); },
        };
        bufs.push(b);
        return b;
      },
      createCommandEncoder() {
        return {
          beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }),
          copyBufferToBuffer() {},
          finish: () => ({}),
        };
      },
      queue: {
        writeBuffer(_buf, _off, data) {
          const u = new Uint32Array(data.buffer, data.byteOffset, 4);
          lastStripeParams = [u[0], u[1], u[2], u[3]];
          writeParamsLog.push([...lastStripeParams]);
        },
        submit() {},
      },
      _bufs: bufs,
    };
  };

  // 7a: 4096x4096 descriptor check
  const dev4k = createReadbackMockDevice(null);
  const helper4k = await createDawnReadbackHelper(dev4k);
  const tex4k = {
    width: 4096,
    height: 4096,
    createView(d) { viewDescs.push(d); return { d }; },
  };
  const out4k = await helper4k.readTextureMipF32(tex4k, 0, 2);
  assert.equal(out4k.width, 4096);
  assert.equal(out4k.height, 4096);
  assert.equal(out4k.rgbaF32.length, 4096 * 4096 * 4);
  const maxAllocated = Math.max(...allocatedSizes.map((a) => a.size));
  assert.equal(maxAllocated, 16 * 1024 * 1024, '4096^2 striped storage/readback buffer must be exactly 16 MiB');
  assert.ok(maxAllocated <= maxBind, 'Storage binding must stay strictly <= 128 MiB default limit');
  assert.equal(writeParamsLog.length, 16, '4096 / 256 = 16 stripes');
  assert.deepEqual(viewDescs[0], { dimension: '2d', baseArrayLayer: 2, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 });
  assert.ok(dev4k._bufs.every((b) => b.destroyed), 'All 3 temporary buffers (gpuBuf, readBuf, paramBuf) must be destroyed');

  // 7b: Odd-height tail 13x17 with maxStripeRows=5 at mip=0, layer=3 -> bit-exact reconstruction
  writeParamsLog.length = 0;
  viewDescs.length = 0;
  const devOdd = createReadbackMockDevice((x, y) => [x + 0.25, y + 0.5, x * 100 + y, 1.0]);
  const helperOdd = await createDawnReadbackHelper(devOdd, { maxStripeRows: 5 });
  const texOdd = {
    width: 26,
    height: 34,
    createView(d) { viewDescs.push(d); return { d }; },
  };
  const outOdd = await helperOdd.readTextureMipF32(texOdd, 1, 3);
  assert.equal(outOdd.width, 13);
  assert.equal(outOdd.height, 17);
  assert.deepEqual(writeParamsLog, [
    [13, 5, 0, 0],
    [13, 5, 5, 0],
    [13, 5, 10, 0],
    [13, 2, 15, 0],
  ]);
  assert.deepEqual(viewDescs[0], { dimension: '2d', baseArrayLayer: 3, arrayLayerCount: 1, baseMipLevel: 1, mipLevelCount: 1 });
  for (let y = 0; y < 17; y++) {
    for (let x = 0; x < 13; x++) {
      const o = (y * 13 + x) * 4;
      assert.equal(outOdd.rgbaF32[o], x + 0.25);
      assert.equal(outOdd.rgbaF32[o + 1], y + 0.5);
      assert.equal(outOdd.rgbaF32[o + 2], x * 100 + y);
      assert.equal(outOdd.rgbaF32[o + 3], 1.0);
    }
  }
  assert.ok(devOdd._bufs.every((b) => b.destroyed));
});

// =============================================================================
// 8. verify-native-parity.mjs --strict & Non-Masking Telemetry Normalization
// =============================================================================
test('verify-native-parity.mjs --strict rejects skips, software adapters, disabled validation, vendor mismatch, and missing fields', () => {
  const strictArgs = parseParityArgs(['--strict', '--expected-vendor', 'NVIDIA']);
  assert.equal(strictArgs.strict, true);
  assert.equal(strictArgs.noSkips, true);
  assert.equal(strictArgs.requireHw, true);
  assert.equal(strictArgs.requireValidation, true);
  assert.equal(strictArgs.expectedVendor, 'NVIDIA');

  // Missing telemetry fields MUST NOT silently default to 0 or true
  const emptyNorm = normalizeNativeCliReport({});
  assert.equal(emptyNorm.validationErrors, null);
  assert.equal(emptyNorm.postDisposeLiveBytes, null);
  assert.equal(emptyNorm.corruptionErrors, null);
  assert.equal(emptyNorm.isSoftware, null);
  assert.equal(emptyNorm.validationEnabled, null);
  assert.equal(emptyNorm.supportsBC, null);
  assert.ok(emptyNorm.missingFields.includes('validationErrors'));
  assert.ok(emptyNorm.missingFields.includes('vram.postDisposeLiveBytes'));
  assert.ok(emptyNorm.missingFields.includes('vram.corruptionErrors'));
  assert.ok(emptyNorm.missingFields.includes('adapter.isSoftware'));
  assert.ok(emptyNorm.missingFields.includes('adapter.validationEnabled'));

  // Complete native report normalizes with 0 missing fields
  const validNorm = normalizeNativeCliReport({
    adapter: { name: 'NVIDIA GeForce RTX 3060', driver: '32.0.15.6636', isSoftware: false, validationEnabled: true },
    enabledFeatures: { supportsBC: true },
    validationErrors: 0,
    bakeMs: 12.5,
    decodeMs: 1.4,
    vram: { postDisposeLiveBytes: 0, corruptionErrors: 0 },
  });
  assert.deepEqual(validNorm.missingFields, []);
  assert.equal(validNorm.validationErrors, 0);
  assert.equal(validNorm.postDisposeLiveBytes, 0);
  assert.equal(validNorm.corruptionErrors, 0);
  assert.equal(validNorm.isSoftware, false);
  assert.equal(validNorm.validationEnabled, true);
  assert.equal(validNorm.supportsBC, true);
  assert.equal(validNorm.decodeMs, 1.4);

  const goodBase = {
    args: strictArgs,
    refAdapterInfo: { vendor: 'nvidia', device: 'RTX 3060', description: 'NVIDIA GeForce RTX 3060', isSoftwareFallback: false },
    backendReports: [{
      backend: 'dx12',
      adapter: 'NVIDIA GeForce RTX 3060',
      isSoftware: false,
      validationEnabled: true,
      executedCount: 4,
      cases: [{ id: 'c1', missingReportFields: [], corruptionErrors: 0 }],
    }],
    totalExecuted: 4,
    totalFailed: 0,
    totalSkipped: 0,
    totalValidationErrors: 0,
  };

  assert.equal(evaluateParityGates(goodBase).allPassed, true);

  // Rejects skips under --strict
  const skipRes = evaluateParityGates({ ...goodBase, totalSkipped: 1 });
  assert.equal(skipRes.allPassed, false);
  assert.ok(skipRes.gateFailures.some((f) => /skipped/i.test(f)));

  // Rejects Dawn software fallback
  const swRefRes = evaluateParityGates({ ...goodBase, refAdapterInfo: { ...goodBase.refAdapterInfo, isSoftwareFallback: true } });
  assert.equal(swRefRes.allPassed, false);

  // Rejects native software adapter
  const swNatRes = evaluateParityGates({
    ...goodBase,
    backendReports: [{ ...goodBase.backendReports[0], isSoftware: true }],
  });
  assert.equal(swNatRes.allPassed, false);

  // Rejects disabled validation
  const noValRes = evaluateParityGates({
    ...goodBase,
    backendReports: [{ ...goodBase.backendReports[0], validationEnabled: false }],
  });
  assert.equal(noValRes.allPassed, false);

  // Rejects missing raw report fields under --strict
  const missingFieldRes = evaluateParityGates({
    ...goodBase,
    backendReports: [{
      ...goodBase.backendReports[0],
      cases: [{ id: 'c1', missingReportFields: ['vram.postDisposeLiveBytes'], corruptionErrors: 0 }],
    }],
  });
  assert.equal(missingFieldRes.allPassed, false);
  assert.ok(missingFieldRes.gateFailures.some((f) => /missing native-report\.json/i.test(f)));

  // Rejects vendor mismatch
  const vendorRes = evaluateParityGates({
    ...goodBase,
    args: parseParityArgs(['--strict', '--expected-vendor', 'AMD']),
  });
  assert.equal(vendorRes.allPassed, false);
  assert.ok(vendorRes.gateFailures.some((f) => /expected-vendor/i.test(f)));
});

// =============================================================================
// 9. Khronos ASTC 4x4 Table C.2.7 Block-Mode Bit Layout Regression Check
// =============================================================================
test('ASTC 4x4 decoder enforces Khronos Table C.2.7 Row 1 (accepts 0x242/0x053/0x442, rejects illegal 12x4 0x248/0x05C/0x448)', () => {
  const makeBlock = (w0, w1 = 0, w2 = 0, w3 = 0) => {
    const u8 = new Uint8Array(16);
    const dv = new DataView(u8.buffer);
    dv.setUint32(0, w0 >>> 0, true);
    dv.setUint32(4, w1 >>> 0, true);
    dv.setUint32(8, w2 >>> 0, true);
    dv.setUint32(12, w3 >>> 0, true);
    return u8;
  };

  // 1) Old swapped-bit Row-6 (12x4 grid > 4x4) headers MUST be rejected!
  for (const [label, w0] of [
    ['buggy rgb_4b_192 (0x248)', (8 << 13) | 0x248],
    ['buggy rgba_3b_192 (0x05C)', (12 << 13) | 0x05C],
    ['buggy rgba_4b_48 (0x248)', (12 << 13) | 0x248],
    ['buggy dual_2b_48 (0x448)', (12 << 13) | 0x448],
  ]) {
    const res = decodeAstc4x4BlockSafe(makeBlock(w0, 0, 0, 0), 0);
    assert.ok(res.error, `${label} MUST be rejected as illegal 12x4 grid`);
    assert.match(res.error, /12x4/, `${label} error should identify Table C.2.7 12x4 grid`);
  }

  // 2) Fixed Khronos Table C.2.7 Row-1 (4x4 grid) headers MUST decode cleanly!
  // Mode 1: rgb_4b_192 (bm=0x242, CEM=8, 6 color ints all 0 -> black opaque (0,0,0,255))
  {
    const stats = { voidExtent: 0, rgb4b: 0, rgba3b: 0, rgba4b: 0, dualPlane2b: 0 };
    const res = decodeAstc4x4BlockSafe(makeBlock((8 << 13) | 0x242, 0, 0, 0), 0, stats);
    assert.equal(res.error, undefined, `Mode 1 (0x242) failed: ${res.error}`);
    assert.equal(stats.rgb4b, 1);
    assert.deepEqual(Array.from(res.rgba.subarray(0, 4)), [0, 0, 0, 255]);
  }

  // Mode 2: rgba_3b_192 (bm=0x053, CEM=12, 8 color ints all 0 -> (0,0,0,0))
  {
    const stats = { voidExtent: 0, rgb4b: 0, rgba3b: 0, rgba4b: 0, dualPlane2b: 0 };
    const res = decodeAstc4x4BlockSafe(makeBlock((12 << 13) | 0x053, 0, 0, 0), 0, stats);
    assert.equal(res.error, undefined, `Mode 2 (0x053) failed: ${res.error}`);
    assert.equal(stats.rgba3b, 1);
    assert.deepEqual(Array.from(res.rgba.subarray(0, 4)), [0, 0, 0, 0]);
  }

  // Mode 3: rgba_4b_48 (bm=0x242, CEM=12, 8 color ints all 0 -> (0,0,0,0))
  {
    const stats = { voidExtent: 0, rgb4b: 0, rgba3b: 0, rgba4b: 0, dualPlane2b: 0 };
    const res = decodeAstc4x4BlockSafe(makeBlock((12 << 13) | 0x242, 0, 0, 0), 0, stats);
    assert.equal(res.error, undefined, `Mode 3 (0x242) failed: ${res.error}`);
    assert.equal(stats.rgba4b, 1);
    assert.deepEqual(Array.from(res.rgba.subarray(0, 4)), [0, 0, 0, 0]);
  }

  // Mode 4: dual_2b_48 (bm=0x442, CEM=12, D=1, CCS=1 at bits[63:62], all weights max=3 -> interpolates cleanly)
  {
    const stats = { voidExtent: 0, rgb4b: 0, rgba3b: 0, rgba4b: 0, dualPlane2b: 0 };
    // Set endpoint q[1]=1 (red1=255) at bit offset 17 + 4 (m0=0 [4b], T[1:0]=0 [2b], m1=1 -> bit 17+6 = bit 23)
    const w0 = ((12 << 13) | 0x442) | (1 << 23);
    const w1 = (1 << 30); // CCS = 1 (green plane)
    // Plane 0 weights = 3 (0b11), Plane 1 weights = 0 (0b00) -> bit pattern 0b0011 per texel -> reversed = 0xCCCCCCCC
    const res = decodeAstc4x4BlockSafe(makeBlock(w0, w1, 0xCCCCCCCC, 0xCCCCCCCC), 0, stats);
    assert.equal(res.error, undefined, `Mode 4 (0x442) failed: ${res.error}`);
    assert.equal(stats.dualPlane2b, 1);
    assert.deepEqual(Array.from(res.rgba.subarray(0, 4)), [255, 0, 0, 0]);
  }

  // Void-Extent LDR block remains valid
  {
    const stats = { voidExtent: 0, rgb4b: 0, rgba3b: 0, rgba4b: 0, dualPlane2b: 0 };
    const res = decodeAstc4x4BlockSafe(makeBlock(0xFFFFFDFC, 0xFFFFFFFF, (102 << 24) | (134 << 8), (255 << 24) | (80 << 8)), 0, stats);
    assert.equal(res.error, undefined);
    assert.equal(stats.voidExtent, 1);
    assert.deepEqual(Array.from(res.rgba.subarray(0, 4)), [134, 102, 80, 255]);
  }
});

// =============================================================================
// 10. Cross-Realm TypedArray / ArrayBuffer Safety (Firefox 162 Structured-Clone Fix)
// =============================================================================
test('Cross-realm TypedArray & ArrayBuffer guards work across decodeS6k, baker._resolvePreset, micro-detail, virtual-cache & decodeS6kAsync', async () => {
  const ctx = vm.createContext({});
  const makeCrossRealmU8 = (src) => {
    ctx.__src = Array.from(src);
    return vm.runInContext('new Uint8Array(__src)', ctx);
  };
  const makeCrossRealmAB = (src) => {
    ctx.__src = Array.from(src);
    return vm.runInContext('new Uint8Array(__src).buffer', ctx);
  };
  const makeCrossRealmF32 = (src) => {
    ctx.__src = Array.from(src);
    return vm.runInContext('new Float32Array(__src)', ctx);
  };
  const makeCrossRealmI8 = (src) => {
    ctx.__src = Array.from(src);
    return vm.runInContext('new Int8Array(__src)', ctx);
  };

  const brickBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets/blueprint/red_brick.s6k')));
  const xrU8 = makeCrossRealmU8(brickBytes);
  const xrAB = makeCrossRealmAB(brickBytes);
  const defaultCore = createDefaultCorePreset(42);
  defaultCore[W.MEAN_RGH] = 0.12;
  const xrCoreF32 = makeCrossRealmF32(defaultCore);
  const xrI8 = makeCrossRealmI8([-5, 0, 7, 12]);

  // Confirm genuine cross-realm prototypes (native instanceof MUST be false!)
  assert.equal(xrU8 instanceof Uint8Array, false);
  assert.equal(xrAB instanceof ArrayBuffer, false);
  assert.equal(xrCoreF32 instanceof Float32Array, false);
  assert.equal(xrI8 instanceof Int8Array, false);

  // Guard helpers return true for both cross-realm and same-realm, false for wrong types
  assert.equal(isUint8Array(xrU8), true);
  assert.equal(isUint8Array(xrI8), false);
  assert.equal(isArrayBuffer(xrAB), true);
  assert.equal(isArrayBuffer(xrU8), false);
  assert.equal(isFloat32Array(xrCoreF32), true);
  assert.equal(isFloat32Array(xrU8), false);
  assert.equal(isInt8Array(xrI8), true);
  assert.equal(isInt8Array(xrU8), false);

  // decodeS6k + encodeS6k accept cross-realm Uint8Array, ArrayBuffer & Float32Array
  const decFromU8 = decodeS6k(xrU8);
  const decFromAB = decodeS6k(xrAB);
  assert.equal(decFromU8.slug, 'red_brick');
  assert.equal(decFromAB.slug, 'red_brick');
  const encodedCore = encodeS6k({ slug: 'xr_core', coreF32: xrCoreF32 });
  assert.equal(decodeS6k(encodedCore).slug, 'xr_core');

  // Synth6kBaker._resolvePreset accepts all 4 cross-realm forms including Firefox structured-cloned decoded preset!
  const env = createMockGpuDevice();
  const baker = new Synth6kBaker(env.device);
  assert.equal(baker._resolvePreset(xrU8).slug, 'red_brick');
  assert.equal(baker._resolvePreset(xrAB).slug, 'red_brick');
  const rawResolved = baker._resolvePreset(xrCoreF32);
  assert.equal(rawResolved.coreF32.length, CORE_WORDS);
  const clonedDecoded = {
    ...decFromU8,
    coreF32: makeCrossRealmF32(decFromU8.coreF32),
  };
  assert.equal(clonedDecoded.coreF32 instanceof Float32Array, false);
  assert.equal(baker._resolvePreset(clonedDecoded), clonedDecoded);

  // _uploadMesoTexture accepts cross-realm Uint8Array meso.rgba
  const xrMeso = makeCrossRealmU8(new Uint8Array(4 * 4 * 4));
  const mesoInfo = baker._uploadMesoTexture({
    slug: 'xr_meso',
    sections: { MESO: { width: 4, height: 4, rgba: xrMeso, mesoTileMm: 10, mesoNormalRange: 0.45 } },
  });
  assert.ok(mesoInfo?.mesoTex);
  mesoInfo.mesoTex.destroy();

  // packLiveUniform accepts cross-realm Float32Array preset
  const liveU = packLiveUniform({ preset: clonedDecoded });
  assert.equal(liveU.length, 16);

  // Micro-detail inference & uniform packer accept cross-realm Float32Array, Uint8Array, ArrayBuffer
  const mdGlaze = inferMicroDetailParams(xrCoreF32);
  assert.equal(mdGlaze.mode, 3, 'outMean/MEAN_RGH=0.12 < 0.25 infers GLAZE from cross-realm Float32Array');
  assert.equal(inferMicroDetailParams(xrU8).mode, 1);
  assert.equal(inferMicroDetailParams(xrAB).mode, 1);
  const xrOutF32 = makeCrossRealmF32(new Float32Array(8));
  const packedF32 = packMicroDetailUniform(mdGlaze, xrOutF32);
  assert.equal(packedF32, xrOutF32);
  assert.equal(packedF32[0], 3);
  const xrOutAB = makeCrossRealmAB(new Uint8Array(32));
  const packedAB = packMicroDetailUniform(mdGlaze, xrOutAB);
  assert.equal(packedAB[0], 3);

  // S6kVirtualTileCache._predecodePreset accepts cross-realm Uint8Array, ArrayBuffer, and passes cross-realm Float32Array cleanly
  const vcache = new S6kVirtualTileCache(baker, { maxMaterials: 2, poolSlots: 2 });
  const preU8 = await vcache._predecodePreset(xrU8);
  assert.equal(preU8.slug, 'red_brick');
  const preAB = await vcache._predecodePreset(xrAB);
  assert.equal(preAB.slug, 'red_brick');
  const preF32 = await vcache._predecodePreset(xrCoreF32);
  assert.equal(preF32, xrCoreF32);
  vcache.dispose();

  // decodeS6kAsync accepts cross-realm Uint8Array and ArrayBuffer
  const asyncU8 = await decodeS6kAsync(xrU8);
  assert.equal(asyncU8.slug, 'red_brick');
  const asyncAB = await decodeS6kAsync(xrAB);
  assert.equal(asyncAB.slug, 'red_brick');
  await terminateDefaultDecodePool();
  baker.dispose();
});
