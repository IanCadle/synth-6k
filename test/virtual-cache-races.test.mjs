// Synth-6K v6.1.1 Regression Test: Virtual Tile Cache Concurrent Allocation, Coalescing & Feedback Starvation
// Pure-CPU deterministic suite (no GPU required) verifying `src/s6k-virtual-cache.js`:
//  1. Zero static node:*, require(), or process. references (browser-bundler safe).
//  2. Concurrent distinct ensureQuadrant() calls NEVER collide on the same pool slot
//     (including when concurrent misses exceed poolSlots!).
//  3. Concurrent duplicate ensureQuadrant(matId, qx, qy) calls coalesce into a SINGLE bake
//     (including when waiting for an exhausted pool!).
//  4. Failed bakes (async rejection, synchronous throw, and while waiters are parked) cleanly
//     release their reserved slot and never poison the pool or leak into inFlight.
//  5. serviceFeedback({ maxTilesPerFrame: 1 }) skips already-cached lower bits without starvation,
//     refreshes LRU timestamps of ALL visible resident tiles (protecting higher visible bits from
//     eviction), streams missing higher bits within budget, and guards concurrent re-entrancy
//     against double mapAsync crashes.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { S6kVirtualTileCache } from '../src/s6k-virtual-cache.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function ensureWebGpuGlobals() {
  const saved = new Map();
  const defs = {
    GPUTextureUsage: {
      COPY_SRC: 0x01,
      COPY_DST: 0x02,
      TEXTURE_BINDING: 0x04,
      STORAGE_BINDING: 0x08,
      RENDER_ATTACHMENT: 0x10,
    },
    GPUBufferUsage: {
      MAP_READ: 0x0001,
      MAP_WRITE: 0x0002,
      COPY_SRC: 0x0004,
      COPY_DST: 0x0008,
      INDEX: 0x0010,
      VERTEX: 0x0020,
      UNIFORM: 0x0040,
      STORAGE: 0x0080,
    },
    GPUMapMode: {
      READ: 0x0001,
      WRITE: 0x0002,
    },
  };
  for (const [k, v] of Object.entries(defs)) {
    if (globalThis[k] === undefined) {
      saved.set(k, undefined);
      globalThis[k] = v;
    }
  }
  return () => {
    for (const [k] of saved) delete globalThis[k];
  };
}

function createMockEnv({ bakeHandler = null, mapAsyncDelayMs = 0 } = {}) {
  const buffers = [];
  const textures = [];

  class MockGpuBuffer {
    constructor(desc) {
      this.label = desc.label || '';
      this.size = desc.size;
      this.usage = desc.usage;
      this.bytes = new Uint8Array(desc.size);
      this.mapState = 'unmapped';
      this.mapAsyncCalls = 0;
      this.destroyed = false;
      buffers.push(this);
    }

    async mapAsync(_mode, _offset = 0, _size = this.size) {
      if (this.destroyed) throw new Error(`GPUBuffer ${this.label} was destroyed`);
      if (this.mapState !== 'unmapped') {
        throw new Error(`GPUBuffer ${this.label} double mapAsync while state=${this.mapState}`);
      }
      this.mapAsyncCalls++;
      this.mapState = 'pending';
      if (mapAsyncDelayMs > 0) {
        await new Promise((r) => setTimeout(r, mapAsyncDelayMs));
      } else {
        await Promise.resolve();
      }
      if (this.destroyed) {
        this.mapState = 'unmapped';
        throw new Error(`GPUBuffer ${this.label} destroyed during mapAsync`);
      }
      this.mapState = 'mapped';
    }

    getMappedRange(offset = 0, size = this.size - offset) {
      if (this.mapState !== 'mapped') {
        throw new Error(`GPUBuffer ${this.label} getMappedRange while state=${this.mapState}`);
      }
      return this.bytes.buffer.slice(offset, offset + size);
    }

    unmap() {
      this.mapState = 'unmapped';
    }

    destroy() {
      this.destroyed = true;
      this.mapState = 'unmapped';
    }
  }

  const device = {
    limits: { maxTextureDimension2D: 8192 },
    createTexture(desc) {
      const tex = { desc, destroyed: false, destroy() { this.destroyed = true; } };
      textures.push(tex);
      return tex;
    },
    createBuffer(desc) {
      return new MockGpuBuffer(desc);
    },
    createCommandEncoder() {
      const ops = [];
      return {
        copyBufferToBuffer(src, srcOff, dst, dstOff, size) {
          ops.push(() => {
            if (dst.mapState !== 'unmapped') {
              throw new Error(`copyBufferToBuffer into mapped/pending buffer ${dst.label}`);
            }
            dst.bytes.set(src.bytes.subarray(srcOff, srcOff + size), dstOff);
          });
        },
        clearBuffer(buf, offset = 0, size = buf.size - offset) {
          ops.push(() => {
            buf.bytes.fill(0, offset, offset + size);
          });
        },
        finish() {
          return { ops };
        },
      };
    },
    queue: {
      writeBuffer(buf, dstOffset, data, dataOffset = 0, size = undefined) {
        let srcBytes;
        if (ArrayBuffer.isView(data)) {
          const bpe = data.BYTES_PER_ELEMENT || 1;
          const byteStart = data.byteOffset + dataOffset * bpe;
          const byteLen = size !== undefined ? size * bpe : (data.byteLength - dataOffset * bpe);
          srcBytes = new Uint8Array(data.buffer, byteStart, byteLen);
        } else {
          const byteLen = size !== undefined ? size : (data.byteLength - dataOffset);
          srcBytes = new Uint8Array(data, dataOffset, byteLen);
        }
        buf.bytes.set(srcBytes, dstOffset);
      },
      submit(cmds) {
        for (const cmd of cmds) {
          for (const op of cmd.ops) op();
        }
      },
    },
  };

  const activeSlots = new Map();
  const slotCollisions = [];
  const bakeCalls = [];
  let maxConcurrentBakes = 0;
  let lostError = null;

  const baker = {
    device,
    ledger: null,
    supportsBC: true,
    supportsASTC: false,
    _assertNotLost() {
      if (lostError) throw lostError;
    },
    _raceLost(p) {
      return p;
    },
    async bakeMaterial() {
      return { bakeMs: 1 };
    },
    bakeVirtualApronTile(preset, qx, qy, _poolTex0, _poolTex1, slot, opts) {
      const callIdx = bakeCalls.length;
      const record = { callIdx, preset, qx, qy, slot, opts };
      bakeCalls.push(record);

      if (activeSlots.has(slot)) {
        slotCollisions.push({
          slot,
          existing: activeSlots.get(slot),
          incoming: record,
        });
      }
      activeSlots.set(slot, record);
      if (activeSlots.size > maxConcurrentBakes) {
        maxConcurrentBakes = activeSlots.size;
      }

      const release = () => {
        if (activeSlots.get(slot) === record) {
          activeSlots.delete(slot);
        }
      };

      if (bakeHandler) {
        let out;
        try {
          out = bakeHandler(record);
        } catch (syncErr) {
          release();
          throw syncErr;
        }
        return Promise.resolve(out).finally(release);
      }

      return new Promise((resolve) => {
        setTimeout(() => {
          release();
          resolve({ bakeMs: 2 });
        }, 5);
      });
    },
  };

  function setFeedbackBits(cache, pageIds) {
    const words = new Uint32Array(cache.feedbackBytes / 4);
    for (const pageId of pageIds) {
      words[pageId >>> 5] |= (1 << (pageId & 31));
    }
    cache.feedbackGpuBuf.bytes.set(new Uint8Array(words.buffer));
  }

  return {
    device,
    baker,
    buffers,
    textures,
    bakeCalls,
    slotCollisions,
    get maxConcurrentBakes() { return maxConcurrentBakes; },
    setLostError(err) { lostError = err; },
    setFeedbackBits,
  };
}

function assertCacheInvariants(cache) {
  for (const m of cache.slotMeta) {
    assert.equal(m.pending, false, `Slot ${m.slot} left stuck in pending=true`);
    if (m.key !== -1) {
      assert.equal(cache.pageToSlot.get(m.key), m.slot, `pageToSlot mismatch for key=${m.key}`);
      assert.equal(cache.pageTableCpu[m.key] & 0xffff, m.slot, `pageTableCpu slot mismatch for key=${m.key}`);
    }
  }
  for (const [key, slot] of cache.pageToSlot.entries()) {
    assert.equal(cache.slotMeta[slot].key, key, `slotMeta[${slot}].key mismatch for key=${key}`);
  }
  assert.equal(cache.inFlight.size, 0, 'inFlight must be empty when idle');
  assert.equal(cache._activeSlotBakes.size, 0, '_activeSlotBakes must be empty when idle');
}

test('s6k-virtual-cache browser safety: zero static node:*, require(), or process. references', () => {
  const src = readFileSync(path.join(ROOT, 'src/s6k-virtual-cache.js'), 'utf8');
  assert.equal(/(?:from|import)\s*\(?\s*['"]node:/.test(src), false, 'Must not contain static node:* import');
  assert.equal(/\brequire\s*\(/.test(src), false, 'Must not contain require()');
  assert.equal(/\bprocess\./.test(src), false, 'Must not contain process.');
});

test('Virtual cache concurrent distinct ensureQuadrant calls never collide on the same slot (<= and > poolSlots)', async (t) => {
  const restoreGlobals = ensureWebGpuGlobals();
  try {
    await t.test('4 concurrent misses across poolSlots=4 allocate 4 distinct slots', async () => {
      const delays = [20, 5, 15, 2];
      const env = createMockEnv({
        bakeHandler: (rec) => new Promise((resolve) => {
          setTimeout(() => resolve({ bakeMs: delays[rec.callIdx] }), delays[rec.callIdx]);
        }),
      });
      const cache = new S6kVirtualTileCache(env.baker, { maxMaterials: 4, poolSlots: 4 });
      try {
        await cache.registerMaterial(0, { slug: 'mat0' });
        const results = await Promise.all([
          cache.ensureQuadrant(0, 0, 0),
          cache.ensureQuadrant(0, 1, 0),
          cache.ensureQuadrant(0, 2, 0),
          cache.ensureQuadrant(0, 3, 0),
        ]);

        assert.deepEqual(env.slotCollisions, [], 'Must have zero concurrent slot collisions');
        assert.equal(env.bakeCalls.length, 4);
        assert.equal(env.maxConcurrentBakes, 4);
        assert.equal(new Set(results.map((r) => r.slot)).size, 4, 'All 4 distinct quadrants must own distinct slots');
        for (const r of results) assert.equal(r.hit, false);
        assert.equal(cache.stats().occupiedSlots, 4);
        assertCacheInvariants(cache);
      } finally {
        cache.dispose();
      }
    });

    await t.test('8 concurrent distinct misses across poolSlots=2 serialize cleanly without clobbering active slots', async () => {
      const delays = [18, 4, 14, 3, 12, 2, 8, 1];
      const env = createMockEnv({
        bakeHandler: (rec) => new Promise((resolve) => {
          setTimeout(() => resolve({ bakeMs: 1 + rec.callIdx }), delays[rec.callIdx % delays.length]);
        }),
      });
      const cache = new S6kVirtualTileCache(env.baker, { maxMaterials: 4, poolSlots: 2 });
      try {
        await cache.registerMaterial(0, { slug: 'mat0' });
        const reqs = [
          [0, 0], [1, 0], [2, 0], [3, 0],
          [0, 1], [1, 1], [2, 1], [3, 1],
        ];
        const results = await Promise.all(reqs.map(([qx, qy]) => cache.ensureQuadrant(0, qx, qy)));

        assert.deepEqual(env.slotCollisions, [], 'Must have ZERO slot collisions even when misses > poolSlots');
        assert.equal(env.maxConcurrentBakes, 2, 'Active concurrent bakes must never exceed poolSlots=2');
        assert.equal(env.bakeCalls.length, 8);
        for (const r of results) {
          assert.equal(r.hit, false);
          assert.ok(r.slot === 0 || r.slot === 1);
        }
        assert.equal(cache.stats().occupiedSlots, 2);
        assertCacheInvariants(cache);
      } finally {
        cache.dispose();
      }
    });
  } finally {
    restoreGlobals();
  }
});

test('Virtual cache coalesces concurrent duplicate ensureQuadrant(0, 1, 2) calls into a single bake', async (t) => {
  const restoreGlobals = ensureWebGpuGlobals();
  try {
    await t.test('5 concurrent calls for same quadrant trigger exactly 1 bake', async () => {
      const gate = deferred();
      const env = createMockEnv({
        bakeHandler: async () => {
          await gate.promise;
          return { bakeMs: 7.5 };
        },
      });
      const cache = new S6kVirtualTileCache(env.baker, { maxMaterials: 4, poolSlots: 4 });
      try {
        await cache.registerMaterial(0, { slug: 'mat0' });
        const promises = Array.from({ length: 5 }, () => cache.ensureQuadrant(0, 1, 2));

        // Let microtasks start the single bake
        await Promise.resolve();
        assert.equal(env.bakeCalls.length, 1, 'Duplicate concurrent requests must coalesce into 1 bake');

        gate.resolve();
        const results = await Promise.all(promises);
        assert.equal(env.bakeCalls.length, 1);
        assert.deepEqual(env.slotCollisions, []);

        const firstSlot = results[0].slot;
        for (const r of results) {
          assert.equal(r.slot, firstSlot);
          assert.equal(r.hit, false);
          assert.equal(r.bakeMs, 7.5);
        }

        // Subsequent request is a cache hit (0 new bakes)
        const hit = await cache.ensureQuadrant(0, 1, 2);
        assert.deepEqual(hit, { hit: true, slot: firstSlot, bakeMs: 0 });
        assert.equal(env.bakeCalls.length, 1);
        assertCacheInvariants(cache);
      } finally {
        cache.dispose();
      }
    });

    await t.test('duplicate requests queued while all poolSlots are pending also coalesce into 1 bake', async () => {
      const gate0 = deferred();
      const gate1 = deferred();
      const env = createMockEnv({
        bakeHandler: async (rec) => {
          if (rec.qx === 0 && rec.qy === 0) await gate0.promise;
          else await gate1.promise;
          return { bakeMs: 3 };
        },
      });
      const cache = new S6kVirtualTileCache(env.baker, { maxMaterials: 4, poolSlots: 1 });
      try {
        await cache.registerMaterial(0, { slug: 'mat0' });
        const pBusy = cache.ensureQuadrant(0, 0, 0);
        // Both duplicate requests arrive while the only slot is pending!
        const pDupA = cache.ensureQuadrant(0, 1, 2);
        const pDupB = cache.ensureQuadrant(0, 1, 2);

        gate0.resolve();
        await pBusy;
        gate1.resolve();
        const [rA, rB] = await Promise.all([pDupA, pDupB]);

        assert.deepEqual(env.slotCollisions, []);
        assert.equal(env.bakeCalls.length, 2, 'Expected 1 bake for (0,0) + 1 coalesced bake for (1,2)');
        assert.equal(rA.slot, rB.slot);
        assertCacheInvariants(cache);
      } finally {
        cache.dispose();
      }
    });
  } finally {
    restoreGlobals();
  }
});

test('Virtual cache releases reserved slot cleanly on failed bakes (no poisoned slots or leaked inFlight)', async (t) => {
  const restoreGlobals = ensureWebGpuGlobals();
  try {
    await t.test('async bake rejection releases slot and allows clean retry without evicting healthy siblings', async () => {
      let failFirst = true;
      const env = createMockEnv({
        bakeHandler: async (rec) => {
          await new Promise((r) => setTimeout(r, 5));
          if (rec.qx === 0 && rec.qy === 0 && failFirst) {
            failFirst = false;
            throw new Error('Simulated GPU bake failure');
          }
          return { bakeMs: 4 };
        },
      });
      const cache = new S6kVirtualTileCache(env.baker, { maxMaterials: 4, poolSlots: 2 });
      try {
        await cache.registerMaterial(0, { slug: 'mat0' });
        const [rFail1, rFail2, rOk] = await Promise.allSettled([
          cache.ensureQuadrant(0, 0, 0),
          cache.ensureQuadrant(0, 0, 0), // coalesced duplicate should also reject
          cache.ensureQuadrant(0, 1, 0), // sibling succeeds in slot 1
        ]);

        assert.equal(rFail1.status, 'rejected');
        assert.match(rFail1.reason.message, /Simulated GPU bake failure/);
        assert.equal(rFail2.status, 'rejected');
        assert.match(rFail2.reason.message, /Simulated GPU bake failure/);
        assert.equal(rOk.status, 'fulfilled');

        assert.equal(cache.stats().occupiedSlots, 1);
        assert.equal(cache.pageToSlot.has(0), false);
        assert.equal(cache.pageTableCpu[0], 0x0000ffff);
        assertCacheInvariants(cache);

        // Retry (0,0,0): must reuse the released free slot instead of evicting (0,1,0)!
        const retryRes = await cache.ensureQuadrant(0, 0, 0);
        assert.equal(retryRes.hit, false);
        assert.notEqual(retryRes.slot, rOk.value.slot);
        assert.equal(cache.stats().occupiedSlots, 2);
        assert.equal(cache.pageToSlot.has(0), true);
        assert.equal(cache.pageToSlot.has(1), true);
        assertCacheInvariants(cache);
      } finally {
        cache.dispose();
      }
    });

    await t.test('failed bake wakes parked waiters when poolSlots=1 and synchronous throw never leaks inFlight', async () => {
      let mode = 'async-fail';
      const env = createMockEnv({
        bakeHandler: (rec) => {
          if (rec.qx === 0 && rec.qy === 0 && mode === 'async-fail') {
            return Promise.reject(new Error('Transient bake fault'));
          }
          if (rec.qx === 2 && rec.qy === 2 && mode === 'sync-throw') {
            mode = 'ok';
            throw new Error('Synchronous baker error');
          }
          return Promise.resolve({ bakeMs: 2 });
        },
      });
      const cache = new S6kVirtualTileCache(env.baker, { maxMaterials: 4, poolSlots: 1 });
      try {
        await cache.registerMaterial(0, { slug: 'mat0' });
        const [rA, rB] = await Promise.allSettled([
          cache.ensureQuadrant(0, 0, 0),
          cache.ensureQuadrant(0, 1, 0),
        ]);
        assert.equal(rA.status, 'rejected');
        assert.match(rA.reason.message, /Transient bake fault/);
        assert.equal(rB.status, 'fulfilled');
        assert.equal(rB.value.slot, 0);
        assertCacheInvariants(cache);

        mode = 'sync-throw';
        await assert.rejects(() => cache.ensureQuadrant(0, 2, 2), /Synchronous baker error/);
        assert.equal(cache.inFlight.size, 0, 'Synchronous throw must not leak entry in inFlight');
        assertCacheInvariants(cache);

        // Retry after synchronous throw must succeed cleanly
        const recovered = await cache.ensureQuadrant(0, 2, 2);
        assert.equal(recovered.hit, false);
        assert.equal(recovered.slot, 0);
        assertCacheInvariants(cache);
      } finally {
        cache.dispose();
      }
    });
  } finally {
    restoreGlobals();
  }
});

test('Virtual cache serviceFeedback avoids starvation, warms LRU of resident tiles & guards re-entrancy', async (t) => {
  const restoreGlobals = ensureWebGpuGlobals();
  try {
    await t.test('serviceFeedback({ maxTilesPerFrame: 1 }) skips cached lower bits 0,1,2, refreshes LRU & streams missing bit 5', async () => {
      const env = createMockEnv();
      const cache = new S6kVirtualTileCache(env.baker, { maxMaterials: 4, poolSlots: 8 });
      try {
        await cache.registerMaterial(0, { slug: 'mat0' });

        // Pre-populate bits 0 (0,0), 1 (1,0), 2 (2,0)
        await cache.ensureQuadrant(0, 0, 0);
        await cache.ensureQuadrant(0, 1, 0);
        await cache.ensureQuadrant(0, 2, 0);
        assert.equal(env.bakeCalls.length, 3);

        const preFrames = [0, 1, 2].map((k) => cache.slotMeta[cache.pageToSlot.get(k)].lastUsedFrame);

        // Feedback reports bits 0, 1, 2 (cached) AND bits 5 (1,1), 6 (2,1) (missing)
        env.setFeedbackBits(cache, [0, 1, 2, 5, 6]);
        const streamed1 = await cache.serviceFeedback({ maxTilesPerFrame: 1 });

        assert.equal(streamed1.length, 1, 'Must stream exactly 1 missing tile despite cached lower bits 0..2');
        assert.equal(streamed1[0].hit, false);
        assert.equal(cache.pageToSlot.has(5), true, 'Missing bit 5 must have been streamed');
        assert.equal(cache.pageToSlot.has(6), false, 'Bit 6 must wait for next frame budget');
        assert.equal(env.bakeCalls.length, 4);

        // Every cached visible bit (0, 1, 2) must have had its LRU lastUsedFrame refreshed!
        for (const k of [0, 1, 2]) {
          const postFrame = cache.slotMeta[cache.pageToSlot.get(k)].lastUsedFrame;
          assert.ok(
            postFrame > preFrames[k],
            `Resident bit ${k} LRU lastUsedFrame did not advance (${preFrames[k]} -> ${postFrame})`,
          );
        }

        // Next frame: feedback still includes 0, 1, 2, 5 (cached) and 6 (missing) -> streams bit 6!
        env.setFeedbackBits(cache, [0, 1, 2, 5, 6]);
        const streamed2 = await cache.serviceFeedback({ maxTilesPerFrame: 1 });
        assert.equal(streamed2.length, 1);
        assert.equal(streamed2[0].hit, false);
        assert.equal(cache.pageToSlot.has(6), true, 'Missing bit 6 must stream on second frame');
        assert.equal(env.bakeCalls.length, 5);

        // Third frame: all bits cached -> returns [] and performs 0 bakes!
        env.setFeedbackBits(cache, [0, 1, 2, 5, 6]);
        const streamed3 = await cache.serviceFeedback({ maxTilesPerFrame: 1 });
        assert.equal(streamed3.length, 0);
        assert.equal(env.bakeCalls.length, 5);
        assertCacheInvariants(cache);
      } finally {
        cache.dispose();
      }
    });

    await t.test('serviceFeedback warms higher visible resident bits before evicting LRU for a lower missing bit', async () => {
      const env = createMockEnv();
      const cache = new S6kVirtualTileCache(env.baker, { maxMaterials: 4, poolSlots: 4 });
      try {
        await cache.registerMaterial(0, { slug: 'mat0' });
        // Fill poolSlots=4: bit 10 is oldest, bit 3 is newest (not visible this frame)
        await cache.ensureQuadrant(0, 2, 2); // key 10 (oldest)
        await cache.ensureQuadrant(0, 0, 0); // key 0
        await cache.ensureQuadrant(0, 1, 0); // key 1
        await cache.ensureQuadrant(0, 3, 0); // key 3 (will NOT be in feedback mask)

        // Frame feedback: bits 0, 1, 10 are visible & resident; bit 5 is visible & missing; bit 3 is NOT visible!
        env.setFeedbackBits(cache, [0, 1, 5, 10]);
        const streamed = await cache.serviceFeedback({ maxTilesPerFrame: 1 });
        assert.equal(streamed.length, 1);
        assert.equal(cache.pageToSlot.has(5), true, 'Missing bit 5 must stream');
        assert.equal(cache.pageToSlot.has(10), true, 'Visible bit 10 must NOT be evicted');
        assert.equal(cache.pageToSlot.has(3), false, 'Invisible bit 3 should be evicted as LRU');
        assertCacheInvariants(cache);
      } finally {
        cache.dispose();
      }
    });

    await t.test('concurrent serviceFeedback() calls are guarded against double mapAsync crash', async () => {
      const env = createMockEnv({ mapAsyncDelayMs: 8 });
      const cache = new S6kVirtualTileCache(env.baker, { maxMaterials: 4, poolSlots: 4 });
      try {
        await cache.registerMaterial(0, { slug: 'mat0' });
        env.setFeedbackBits(cache, [7]);

        const [s1, s2, s3] = await Promise.all([
          cache.serviceFeedback({ maxTilesPerFrame: 1 }),
          cache.serviceFeedback({ maxTilesPerFrame: 1 }),
          cache.serviceFeedback({ maxTilesPerFrame: 1 }),
        ]);

        assert.equal(s1.length, 1);
        assert.equal(s2.length, 0);
        assert.equal(s3.length, 0);
        assert.equal(cache.feedbackReadBuf.mapAsyncCalls, 1, 'Must never overlap mapAsync calls');
        assert.equal(cache.pageToSlot.has(7), true);

        // Lock releases cleanly for next frame
        env.setFeedbackBits(cache, [8]);
        const sNext = await cache.serviceFeedback({ maxTilesPerFrame: 1 });
        assert.equal(sNext.length, 1);
        assert.equal(cache.pageToSlot.has(8), true);
        assertCacheInvariants(cache);
      } finally {
        cache.dispose();
      }
    });
  } finally {
    restoreGlobals();
  }
});
