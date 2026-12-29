// Synth-6K v6.6.1 Lane 2 Core Regression Suite (D6, D11, D19, D20, D21, D22)
// Pure-CPU (mock GPU device for virtual cache & ledger; runs in `npm run test:unit` and `npm test`)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { decodeS6k, encodeS6k, f16ToF32, f32ToF16 } from '../src/s6k-codec.js';
import { GpuResourceLedger } from '../src/s6k-ledger.js';
import {
  CORE_WORDS,
  S6K_CODEC_LIMITS,
  S6K_PROFILE,
  S6kFormatError,
  createDefaultCorePreset,
  mipChainBytesBC,
} from '../src/s6k-schema.js';
import { S6kVirtualTileCache } from '../src/s6k-virtual-cache.js';
import { S6kDecodeWorkerPool } from '../src/s6k-worker-decode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (typeof globalThis.GPUTextureUsage === 'undefined') {
  globalThis.GPUTextureUsage = {
    COPY_SRC: 0x01,
    COPY_DST: 0x02,
    TEXTURE_BINDING: 0x04,
    STORAGE_BINDING: 0x08,
    RENDER_ATTACHMENT: 0x10,
  };
}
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
if (typeof globalThis.GPUMapMode === 'undefined') {
  globalThis.GPUMapMode = { READ: 0x0001, WRITE: 0x0002 };
}

function makeMockGpuAndBaker({ onBakeTile } = {}) {
  const gpuBuffers = new Map();
  const device = {
    limits: { maxTextureDimension2D: 8192 },
    createTexture(desc) {
      return { ...desc, destroyed: false, destroy() { this.destroyed = true; } };
    },
    createBuffer(desc) {
      const storage = new Uint8Array(desc.size);
      const buf = {
        ...desc,
        _storage: storage,
        destroyed: false,
        mapAsync: async () => {},
        getMappedRange: (off = 0, len = desc.size) => storage.buffer.slice(off, off + len),
        unmap() {},
        destroy() { this.destroyed = true; },
      };
      gpuBuffers.set(desc.label, buf);
      return buf;
    },
    createCommandEncoder() {
      return {
        copyBufferToBuffer() {},
        clearBuffer() {},
        finish() { return {}; },
      };
    },
    queue: {
      writeBuffer(buf, dstOff, data, dataOff = 0, size = undefined) {
        if (!buf?._storage) return;
        let srcU8;
        if (ArrayBuffer.isView(data)) {
          const bpe = data.BYTES_PER_ELEMENT || 1;
          const byteStart = data.byteOffset + dataOff * bpe;
          const byteLen = size !== undefined ? size * bpe : (data.byteLength - dataOff * bpe);
          srcU8 = new Uint8Array(data.buffer, byteStart, byteLen);
        } else {
          const byteLen = size !== undefined ? size : (data.byteLength - dataOff);
          srcU8 = new Uint8Array(data, dataOff, byteLen);
        }
        buf._storage.set(srcU8, dstOff);
      },
      submit() {},
      onSubmittedWorkDone: async () => {},
    },
  };

  const slotPixels = new Map();
  const baker = {
    device,
    ledger: null,
    supportsBC: false,
    supportsASTC: false,
    _assertNotLost() {},
    async bakeMaterial() {
      return { bakeMs: 0.5 };
    },
    async bakeVirtualApronTile(preset, qx, qy, _t0, _t1, slotLayer) {
      if (onBakeTile) {
        await onBakeTile({ preset, qx, qy, slotLayer });
      }
      slotPixels.set(slotLayer, { preset, qx, qy });
      return { bakeMs: 1.0, apronW: 1032, slotLayer };
    },
  };

  return { device, baker, gpuBuffers, slotPixels };
}

test('D6: Reused material slot in S6kVirtualTileCache evicts stale quadrants and discards late in-flight bakes', async () => {
  // 1. Sequential reuse: registerMaterial(0, A) -> ensureQuadrant(0,0,0) -> registerMaterial(0, B) -> ensureQuadrant(0,0,0)
  {
    const bakes = [];
    const { baker, gpuBuffers, slotPixels } = makeMockGpuAndBaker({
      onBakeTile: async ({ preset, qx, qy, slotLayer }) => {
        bakes.push({ preset, qx, qy, slotLayer });
      },
    });
    const cache = new S6kVirtualTileCache(baker, { maxMaterials: 4, poolSlots: 4, coarseSize: 128, virtualSize: 1024 });
    try {
      await cache.registerMaterial(0, 'MAT_A');
      const rA1 = await cache.ensureQuadrant(0, 0, 0);
      assert.equal(rA1.hit, false);
      assert.equal(slotPixels.get(rA1.slot).preset, 'MAT_A');

      const rA2 = await cache.ensureQuadrant(0, 0, 0);
      assert.equal(rA2.hit, true);
      assert.equal(rA2.slot, rA1.slot);

      // Overwrite material slot 0 with MAT_B
      await cache.registerMaterial(0, 'MAT_B');
      assert.equal(cache.pageToSlot.size, 0, 'All resident quadrants for matId=0 must be evicted');
      const ptGpu = new Uint32Array(gpuBuffers.get('s6k-vcache-pagetable')._storage.buffer);
      for (let q = 0; q < 16; q++) {
        assert.equal(cache.pageTableCpu[q], 0x0000ffff, `pageTableCpu[${q}] must be cleared`);
        assert.equal(ptGpu[q], 0x0000ffff, `GPU pageTableBuf[${q}] must be cleared immediately`);
      }

      // Requesting (0, 0, 0) now MUST miss and bake MAT_B (never return stale MAT_A!)
      const rB1 = await cache.ensureQuadrant(0, 0, 0);
      assert.equal(rB1.hit, false, 'Post-reuse ensureQuadrant must NOT hit stale MAT_A');
      assert.equal(slotPixels.get(rB1.slot).preset, 'MAT_B');
      assert.equal(bakes.length, 2);
      assert.equal(bakes[1].preset, 'MAT_B');

      const rB2 = await cache.ensureQuadrant(0, 0, 0);
      assert.equal(rB2.hit, true);
      assert.equal(rB2.slot, rB1.slot);
    } finally {
      cache.dispose();
    }
  }

  // 2. Concurrent in-flight race: MAT_A bake completes AFTER registerMaterial(0, MAT_B) + MAT_B bake
  {
    let releaseA;
    const gateA = new Promise((r) => { releaseA = r; });
    let startedA;
    const aStartedP = new Promise((r) => { startedA = r; });

    const { baker, gpuBuffers, slotPixels } = makeMockGpuAndBaker({
      onBakeTile: async ({ preset }) => {
        if (preset === 'MAT_A') {
          startedA();
          await gateA;
        }
      },
    });
    const cache = new S6kVirtualTileCache(baker, { maxMaterials: 4, poolSlots: 4, coarseSize: 128, virtualSize: 1024 });
    try {
      await cache.registerMaterial(0, 'MAT_A');
      const pA = cache.ensureQuadrant(0, 0, 0);
      await aStartedP; // MAT_A is now mid-bake with a reserved pending slot

      // Swap slot 0 to MAT_B while MAT_A is still baking
      await cache.registerMaterial(0, 'MAT_B');
      const rB = await cache.ensureQuadrant(0, 0, 0);
      assert.equal(rB.hit, false);
      assert.equal(slotPixels.get(rB.slot).preset, 'MAT_B');
      assert.equal(cache.pageToSlot.get(0), rB.slot);

      // Now let the late MAT_A bake complete
      releaseA();
      const rA = await pA;
      assert.equal(rA.stale, true, 'Late MAT_A bake must be discarded as stale');
      assert.equal(rA.slot, -1);

      // MAT_B must still own page 0 in pageToSlot, pageTableCpu, and GPU pageTableBuf
      assert.equal(cache.pageToSlot.get(0), rB.slot);
      assert.equal(cache.pageTableCpu[0] & 0xffff, rB.slot);
      const ptGpu = new Uint32Array(gpuBuffers.get('s6k-vcache-pagetable')._storage.buffer);
      assert.equal(ptGpu[0] & 0xffff, rB.slot);
      assert.equal(slotPixels.get(rB.slot).preset, 'MAT_B');

      // MAT_A's discarded pool slot must be released (no pending/poisoned slot)
      const pendingSlots = cache.slotMeta.filter((s) => s.pending);
      assert.equal(pendingSlots.length, 0);
      const freeSlots = cache.slotMeta.filter((s) => s.key === -1);
      assert.equal(freeSlots.length, 3);
    } finally {
      cache.dispose();
    }
  }
});

test('D19: S6kVirtualTileCache rejects out-of-range matId, qx, qy with RangeError and never overwrites neighbor tiles', async () => {
  const { baker } = makeMockGpuAndBaker();
  const cache = new S6kVirtualTileCache(baker, { maxMaterials: 4, poolSlots: 4, coarseSize: 128, virtualSize: 1024 });
  try {
    await cache.registerMaterial(0, 'M0');
    await cache.registerMaterial(1, 'M1');
    const valid = await cache.ensureQuadrant(1, 1, 1);
    assert.equal(valid.hit, false);

    // Exact defect trigger: ensureQuadrant(1, 5, 0) previously aliased onto key = 1*16 + 0*4 + 5 = 21 = (1, 1, 1)!
    for (const [m, qx, qy] of [
      [1, 5, 0],
      [1, -1, 0],
      [1, 4, 0],
      [1, 0, -1],
      [1, 0, 4],
      [1, 1.5, 0],
      [1, Number.NaN, 0],
      [-1, 0, 0],
      [4, 0, 0],
      [1.2, 0, 0],
    ]) {
      await assert.rejects(
        () => cache.ensureQuadrant(m, qx, qy),
        RangeError,
        `ensureQuadrant(${m}, ${qx}, ${qy}) must reject with RangeError`,
      );
    }

    // Tile (1, 1, 1) must be completely untouched
    assert.equal(cache.pageToSlot.size, 1);
    assert.equal(cache.pageToSlot.get(1 * 16 + 1 * 4 + 1), valid.slot);

    for (const badMat of [-1, 4, 99, 0.5, Number.NaN]) {
      await assert.rejects(
        () => cache.registerMaterial(badMat, 'BAD'),
        RangeError,
        `registerMaterial(${badMat}) must reject with RangeError`,
      );
    }
  } finally {
    cache.dispose();
  }
});

test('D11: encodeS6k enforces decoder limits and never emits truncated or undecodable files', () => {
  const core = createDefaultCorePreset(1);

  // Oversized extra sections: 65,546 (previously wrapped uint16 -> 10!) and 20,000 (> MAX_F32_SECTION_WORDS=4096)
  for (const len of [S6K_CODEC_LIMITS.MAX_F32_SECTION_WORDS + 1, 20000, 65546]) {
    assert.throws(
      () => encodeS6k({ slug: 'too_big', coreF32: core, extraSections: { HARM: new Float32Array(len) } }),
      (err) => err instanceof S6kFormatError && err.code === 'INVALID_SECTION_WORDS',
      `HARM length ${len} must throw S6kFormatError(INVALID_SECTION_WORDS)`,
    );
  }

  // Invalid header physical scales & bounds
  for (const [label, opts, codeRe] of [
    ['physSizeM=NaN', { physSizeM: Number.NaN }, /NON_FINITE_FLOAT/],
    ['physSizeM=Infinity', { physSizeM: Number.POSITIVE_INFINITY }, /NON_FINITE_FLOAT/],
    ['physSizeM=0', { physSizeM: 0 }, /INVALID_HEADER/],
    ['physSizeM=-1', { physSizeM: -1 }, /INVALID_HEADER/],
    ['heightScaleM=NaN', { heightScaleM: Number.NaN }, /NON_FINITE_FLOAT/],
    ['heightScaleM=-0.5', { heightScaleM: -0.5 }, /INVALID_HEADER/],
    ['profile=99', { profile: 99 }, /INVALID_PROFILE/],
    ['nativeResLog2=99', { nativeResLog2: 99 }, /INVALID_HEADER/],
    ['haloPx=4096', { haloPx: 4096 }, /INVALID_HEADER/],
    ['flags=0x10000', { flags: 0x10000 }, /INVALID_HEADER/],
    ['duplicate CORE', { extraSections: { CORE: core } }, /DUPLICATE_SECTION/],
    ['unknown section', { extraSections: { BOGUS: new Float32Array(4) } }, /UNKNOWN_SECTION/],
  ]) {
    assert.throws(
      () => encodeS6k({ slug: 'bad', coreF32: core, ...opts }),
      (err) => err instanceof S6kFormatError && codeRe.test(err.code),
      `${label} must throw S6kFormatError matching ${codeRe}`,
    );
  }

  assert.throws(
    () => encodeS6k({ slug: 'short_core', coreF32: new Float32Array(100) }),
    (err) => err instanceof S6kFormatError && err.code === 'INVALID_CORE_WORDS',
  );

  // Multi-byte UTF-8 slug safely bounded to <= 23 bytes and decodable
  const utf8Bin = encodeS6k({
    slug: 'é'.repeat(23),
    profile: S6K_PROFILE.CLASSIC_6K,
    coreF32: core,
    extraSections: { HARM: new Float32Array(16).fill(0.25) },
  });
  const dec = decodeS6k(utf8Bin);
  assert.equal(dec.coreF32.length, CORE_WORDS);
  assert.equal(dec.sections.HARM.length, 16);
});

test('D21: f32ToF16 and encodeS6k throw S6kFormatError on NaN and +/-Infinity instead of silently writing 0', () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(
      () => f32ToF16(bad),
      (err) => err instanceof S6kFormatError && err.code === 'NON_FINITE_FLOAT',
      `f32ToF16(${bad}) must throw S6kFormatError(NON_FINITE_FLOAT)`,
    );

    const core = createDefaultCorePreset(1);
    core[12] = bad;
    assert.throws(
      () => encodeS6k({ slug: 'nonfinite_core', coreF32: core }),
      (err) => err instanceof S6kFormatError && err.code === 'NON_FINITE_FLOAT',
      `encodeS6k with coreF32[12]=${bad} must throw S6kFormatError`,
    );

    const harm = new Float32Array(8);
    harm[3] = bad;
    assert.throws(
      () => encodeS6k({ slug: 'nonfinite_harm', coreF32: createDefaultCorePreset(1), extraSections: { HARM: harm } }),
      (err) => err instanceof S6kFormatError && err.code === 'NON_FINITE_FLOAT',
      `encodeS6k with HARM[3]=${bad} must throw S6kFormatError`,
    );
  }

  // Finite overflow saturates cleanly to f16 finite max (65504), never f16 Inf
  assert.equal(f16ToF32(f32ToF16(1_000_000)), 65504);
  assert.equal(f16ToF32(f32ToF16(-1_000_000)), -65504);
});

test('D20: GpuResourceLedger counts ASTC textures accurately (1024^2 astc-4x4 = 1 MiB, not 4 MiB)', () => {
  const mockDevice = {
    createTexture(desc) { return { ...desc, destroy() {} }; },
    createBuffer(desc) { return { ...desc, destroy() {} }; },
  };
  const ledger = new GpuResourceLedger(mockDevice);

  const astcMip0 = ledger.createTexture({
    size: [1024, 1024, 1],
    mipLevelCount: 1,
    format: 'astc-4x4-unorm',
  }, 'astc-single');
  assert.equal(ledger.liveBytes, 1024 * 1024, '1024^2 astc-4x4-unorm mip0 must be exactly 1,048,576 B (1 MiB)');
  assert.equal(ledger.snapshot().steadyMiB, 1);

  const astcMipped = ledger.createTexture({
    size: [1024, 1024, 1],
    mipLevelCount: 11,
    format: 'astc-4x4-unorm-srgb',
  }, 'astc-mipped');
  const expectedMipped = mipChainBytesBC(1024, 16);
  assert.equal(ledger.snapshot().byCategoryBytes['astc-mipped'], expectedMipped);

  const astc8x8 = ledger.createTexture({
    size: [1024, 1024, 1],
    mipLevelCount: 1,
    format: 'astc-8x8-unorm',
  }, 'astc-8x8');
  assert.equal(ledger.snapshot().byCategoryBytes['astc-8x8'], 128 * 128 * 16);

  // Compare non-pow2 array (virtual tile pool 1032x1032x24, 2 mips) against bc7-rgba-unorm
  const astcPool = ledger.createTexture({
    size: [1032, 1032, 24],
    mipLevelCount: 2,
    format: 'astc-4x4-unorm',
  }, 'pool-astc');
  const bc7Pool = ledger.createTexture({
    size: [1032, 1032, 24],
    mipLevelCount: 2,
    format: 'bc7-rgba-unorm',
  }, 'pool-bc7');
  assert.equal(
    ledger.snapshot().byCategoryBytes['pool-astc'],
    ledger.snapshot().byCategoryBytes['pool-bc7'],
    'astc-4x4-unorm and bc7-rgba-unorm must report identical byte totals',
  );

  astcMip0.destroy();
  astcMipped.destroy();
  astc8x8.destroy();
  astcPool.destroy();
  bc7Pool.destroy();
  assert.equal(ledger.liveBytes, 0);
  assert.equal(ledger.snapshot().activeHandles, 0);
});

test('D22: S6kDecodeWorkerPool preserves instanceof S6kFormatError across both browser Worker and Node worker_threads', async () => {
  // 1. Mock Browser Worker boundary
  const origWorker = globalThis.Worker;
  class FakeErrorWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
    }
    postMessage({ id, bytes }) {
      queueMicrotask(() => {
        try {
          const decoded = decodeS6k(bytes);
          this.onmessage?.({ data: { id, ok: true, decoded } });
        } catch (err) {
          this.onmessage?.({
            data: { id, ok: false, error: { name: err.name, message: err.message, code: err.code ?? null } },
          });
        }
      });
    }
    terminate() {}
  }

  globalThis.Worker = FakeErrorWorker;
  const browserPool = new S6kDecodeWorkerPool({ maxWorkers: 1, fallbackMainThread: false });
  try {
    await assert.rejects(
      () => browserPool.decode(new Uint8Array(12)),
      (err) => err instanceof S6kFormatError && err.name === 'S6kFormatError' && err.code === 'TRUNCATED_HEADER',
      'Browser worker error must preserve instanceof S6kFormatError',
    );
    const badMagic = new Uint8Array(64);
    await assert.rejects(
      () => browserPool.decode(badMagic),
      (err) => err instanceof S6kFormatError && err.code === 'BAD_MAGIC',
    );
  } finally {
    browserPool.terminate();
    globalThis.Worker = origWorker;
  }

  // 2. Real Node worker_threads boundary
  const nodePool = new S6kDecodeWorkerPool({ maxWorkers: 1, fallbackMainThread: false });
  try {
    await assert.rejects(
      () => nodePool.decode(new Uint8Array(12)),
      (err) => err instanceof S6kFormatError && err.name === 'S6kFormatError' && err.code === 'TRUNCATED_HEADER',
      'Node worker_threads error must preserve instanceof S6kFormatError',
    );
    const badMagic = new Uint8Array(64);
    await assert.rejects(
      () => nodePool.decode(badMagic),
      (err) => err instanceof S6kFormatError && err.code === 'BAD_MAGIC',
    );
    // Pool must remain healthy after S6kFormatError rejections
    const validBytes = encodeS6k({ slug: 'healthy_after_err', coreF32: createDefaultCorePreset(1) });
    const dec = await nodePool.decode(validBytes);
    assert.equal(dec.slug, 'healthy_after_err');
  } finally {
    nodePool.terminate();
  }
});

test('v7.1 C01 & C03: f32ToF16 exact subnormal round-to-nearest-even (all 1024 ties + sticky bit) and IEEE option', () => {
  // 1. Exhaustive check of all 1,024 positive & negative subnormal half-way ties: (k + 0.5) * 2^-24
  //    Even k rounds down to k; odd k rounds up to k + 1 (including k=1023 -> 0x0400 = smallest normal 2^-14!)
  const TWO_NEG_24 = Math.pow(2, -24);
  for (let k = 0; k < 1024; k++) {
    const tie = (k + 0.5) * TWO_NEG_24;
    const expectedMag = (k & 1) === 0 ? k : (k + 1);
    assert.equal(f32ToF16(tie), expectedMag, `Positive subnormal tie k=${k} failed`);
    assert.equal(f32ToF16(-tie), 0x8000 | expectedMag, `Negative subnormal tie k=${k} failed`);

    // Strictly above tie by a tiny f32 ULP must ALWAYS round UP to k + 1 (sticky-bit preservation!)
    const above = Math.fround(tie * (1 + Math.pow(2, -22)));
    assert.ok(above > tie);
    assert.equal(f32ToF16(above), k + 1, `Positive subnormal sticky above tie k=${k} failed`);
    assert.equal(f32ToF16(-above), 0x8000 | (k + 1), `Negative subnormal sticky above tie k=${k} failed`);

    // Strictly below tie (when k >= 1 or > 0) must ALWAYS round DOWN to k
    const below = Math.fround(tie * (1 - Math.pow(2, -22)));
    assert.ok(below < tie);
    assert.equal(f32ToF16(below), k, `Positive subnormal below tie k=${k} failed`);
    assert.equal(f32ToF16(-below), 0x8000 | k, `Negative subnormal below tie k=${k} failed`);
  }

  // Exact boundary: 2^-25 * (1 + 2^-23) -> sticky bit lifts 0.5*2^-24 above tie -> 0x0001
  const tinyAboveHalf = Math.fround(Math.pow(2, -25) * (1 + Math.pow(2, -23)));
  assert.equal(f32ToF16(tinyAboveHalf), 0x0001);
  assert.equal(f32ToF16(-tinyAboveHalf), 0x8001);
  assert.equal(f32ToF16(Math.pow(2, -25)), 0x0000);
  assert.equal(f32ToF16(-Math.pow(2, -25)), 0x8000);
  // Subnormal-to-normal carry: 1023.5 * 2^-24 -> 0x0400 (2^-14)
  assert.equal(f32ToF16(1023.5 * TWO_NEG_24), 0x0400);
  assert.equal(f32ToF16(-1023.5 * TWO_NEG_24), 0x8400);

  // C03: IEEE non-finite / Inf-overflow opt-in mode for GPU float16 readback parity
  assert.equal(f32ToF16(Number.NaN, { nonFinite: 'ieee' }), 0x7e00);
  assert.equal(f32ToF16(Number.POSITIVE_INFINITY, { nonFinite: 'ieee' }), 0x7c00);
  assert.equal(f32ToF16(Number.NEGATIVE_INFINITY, { nonFinite: 'ieee' }), 0xfc00);
  assert.equal(f32ToF16(70000, { overflow: 'inf' }), 0x7c00);
  assert.equal(f32ToF16(-70000, { overflow: 'inf' }), 0xfc00);
  assert.equal(f32ToF16(70000, { overflow: 'clamp' }), 0x7bff);
  assert.equal(f32ToF16(-70000, { overflow: 'clamp' }), 0xfbff);
});

test('v7.1 C02: encodeS6k validates float32-narrowed physSizeM and heightScaleM bounds', () => {
  const core = createDefaultCorePreset(42);
  // Overflow f32 -> Infinity: must throw NON_FINITE_FLOAT (never write Infinity to header!)
  assert.throws(
    () => encodeS6k({ slug: 'ovf_phys', coreF32: core, physSizeM: 1e40 }),
    (err) => err instanceof S6kFormatError && err.code === 'NON_FINITE_FLOAT',
  );
  assert.throws(
    () => encodeS6k({ slug: 'ovf_height', coreF32: core, heightScaleM: 1e40 }),
    (err) => err instanceof S6kFormatError && err.code === 'NON_FINITE_FLOAT',
  );
  // Underflow physSizeM to 0 in f32: must throw INVALID_HEADER
  assert.throws(
    () => encodeS6k({ slug: 'unf_phys', coreF32: core, physSizeM: 1e-50 }),
    (err) => err instanceof S6kFormatError && err.code === 'INVALID_HEADER',
  );
  // Negative sub-f32 heightScaleM: must throw INVALID_HEADER
  assert.throws(
    () => encodeS6k({ slug: 'neg_height', coreF32: core, heightScaleM: -1e-50 }),
    (err) => err instanceof S6kFormatError && err.code === 'INVALID_HEADER',
  );
  // Positive tiny heightScaleM underflows cleanly to +0.0f and decodes cleanly
  const okBin = encodeS6k({ slug: 'tiny_height', coreF32: core, heightScaleM: 1e-50 });
  const dec = decodeS6k(okBin);
  assert.equal(Object.is(dec.heightScaleM, 0), true);
});

test('Browser safety: all 5 Lane-2 runtime modules remain 100% browser-safe (zero node:*, require, process.)', () => {
  for (const rel of [
    'src/s6k-virtual-cache.js',
    'src/s6k-codec.js',
    'src/s6k-ledger.js',
    'src/s6k-worker-decode.js',
    'src/s6k-decode-worker-entry.js',
  ]) {
    const src = readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `${rel} must have zero static node:* imports`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${rel} must have zero require() calls`);
    assert.equal(/\bprocess\./.test(src), false, `${rel} must have zero process.* references`);
  }
});
