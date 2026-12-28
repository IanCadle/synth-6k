// Synth-6K v2 Mode-Q Aproned Virtual Tile Cache (S6kVirtualTileCache)
// Holds up to 32 simultaneous 4096^2 PBR materials in <= 82.3 MiB steady resident VRAM!
//   - Tier 0 (Pinned Coarse BC7 Array): [512, 512, maxMaterials], 10 mips -> 21.33 MiB for 32 materials
//   - Tier 1 (Aproned Fine BC7 Pool):   [1032, 1032, poolSlots], 2 mips (1032^2 + 516^2) -> 2.539 MiB/slot
//   - 4-px true halo apron enables seamless 8x anisotropic filtering across virtual quadrant borders!
//   - 64-byte atomic GPU feedback buffer + frame-budgeted async LRU (max 1 quadrant/frame)

import { QUAD_CORE, VIRTUAL_APRON } from './s6k-schema.js';
import { validateBakeSize } from './s6k-baker.js';

export class S6kVirtualTileCache {
  constructor(baker, {
    maxMaterials = 32,
    poolSlots = 24,
    coarseSize = 512,
    virtualSize = 4096,
    bc5Normals = false,
  } = {}) {
    baker._assertNotLost?.();
    validateBakeSize(baker.device, coarseSize, { min: 64, max: 4096, label: 'coarseSize' });
    validateBakeSize(baker.device, virtualSize, { min: 1024, max: 4096, label: 'virtualSize' });
    this.baker = baker;
    this.device = baker.device;
    this.ledger = baker.ledger;
    this.maxMaterials = maxMaterials;
    this.poolSlots = poolSlots;
    this.coarseSize = coarseSize;
    this.virtualSize = virtualSize;
    this.apronW = QUAD_CORE + 2 * VIRTUAL_APRON; // 1032
    this.bc5Normals = bc5Normals;

    this.presets = new Array(maxMaterials).fill(null);
    this.matGen = new Uint32Array(maxMaterials);
    this.materialCount = 0;

    // LRU page table: key = matId * 16 + qy * 4 + qx
    this.pageToSlot = new Map();
    this.slotMeta = Array.from({ length: poolSlots }, (_, i) => ({
      slot: i,
      key: -1,
      lastUsedFrame: -1,
      fade: 0,
      pending: false,
    }));
    this.inFlight = new Map();
    this._activeSlotBakes = new Map();
    this._feedbackBusy = false;
    this._disposed = false;
    this.frameIndex = 0;

    const useBC = baker.supportsBC;
    const useASTC = !useBC && Boolean(baker.supportsASTC);
    const isCompressed = useBC || useASTC;
    const fmt0 = useBC ? 'bc7-rgba-unorm' : (useASTC ? 'astc-4x4-unorm' : 'rgba8unorm');
    const fmt1 = useBC ? (bc5Normals ? 'bc5-rg-unorm' : 'bc7-rgba-unorm') : (useASTC ? 'astc-4x4-unorm' : 'rgba8unorm');
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC
      | (isCompressed ? 0 : GPUTextureUsage.STORAGE_BINDING);
    const mkTex = (desc, cat) => this.ledger ? this.ledger.createTexture(desc, cat) : this.device.createTexture(desc);
    const mkBuf = (desc, cat) => this.ledger ? this.ledger.createBuffer(desc, cat) : this.device.createBuffer(desc);

    const coarseMips = Math.floor(Math.log2(coarseSize)) + 1;
    this.coarseTex0 = mkTex({ label: 's6k-vcache-coarse0', size: [coarseSize, coarseSize, maxMaterials], mipLevelCount: coarseMips, format: fmt0, usage }, 'vcache-coarse');
    this.coarseTex1 = mkTex({ label: 's6k-vcache-coarse1', size: [coarseSize, coarseSize, maxMaterials], mipLevelCount: coarseMips, format: fmt1, usage }, 'vcache-coarse');

    this.poolTex0 = mkTex({ label: 's6k-vcache-pool0', size: [this.apronW, this.apronW, poolSlots], mipLevelCount: 2, format: fmt0, usage }, 'vcache-fine-pool');
    this.poolTex1 = mkTex({ label: 's6k-vcache-pool1', size: [this.apronW, this.apronW, poolSlots], mipLevelCount: 2, format: fmt1, usage }, 'vcache-fine-pool');

    // Page table uniform: maxMaterials * 16 quadrants * 4 bytes (u16 slot|0xFFFF, u8 fade, u8 flags)
    this.pageTableCpu = new Uint32Array(maxMaterials * 16).fill(0x0000ffff);
    this.pageTableBuf = mkBuf({
      label: 's6k-vcache-pagetable',
      size: this.pageTableCpu.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }, 'vcache-meta');
    this.device.queue.writeBuffer(this.pageTableBuf, 0, this.pageTableCpu);

    // 64-byte atomic GPU feedback bitmask (512 bits = 32 materials x 16 quadrants!)
    this.feedbackBytes = Math.max(64, Math.ceil((maxMaterials * 16) / 32) * 4);
    this.feedbackGpuBuf = mkBuf({
      label: 's6k-vcache-feedback-gpu',
      size: this.feedbackBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
    }, 'vcache-meta');
    this.feedbackReadBuf = mkBuf({
      label: 's6k-vcache-feedback-read',
      size: this.feedbackBytes,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    }, 'vcache-meta');
  }

  _validateMatId(matId) {
    if (!Number.isInteger(matId) || matId < 0 || matId >= this.maxMaterials) {
      throw new RangeError(
        `[S6kVirtualTileCache] matId ${matId} out of range (expected integer 0..${this.maxMaterials - 1})`,
      );
    }
  }

  _validateQuadrant(matId, qx, qy) {
    this._validateMatId(matId);
    if (!Number.isInteger(qx) || qx < 0 || qx > 3) {
      throw new RangeError(`[S6kVirtualTileCache] qx ${qx} out of range (expected integer 0..3)`);
    }
    if (!Number.isInteger(qy) || qy < 0 || qy > 3) {
      throw new RangeError(`[S6kVirtualTileCache] qy ${qy} out of range (expected integer 0..3)`);
    }
  }

  _evictMaterialPages(matId) {
    const baseKey = matId * 16;
    for (let q = 0; q < 16; q++) {
      const key = baseKey + q;
      const slotIdx = this.pageToSlot.get(key);
      if (slotIdx !== undefined) {
        this.pageToSlot.delete(key);
        const sm = this.slotMeta[slotIdx];
        if (sm && !sm.pending && sm.key === key) {
          sm.key = -1;
          sm.lastUsedFrame = -1;
          sm.fade = 0;
        }
      }
      this.pageTableCpu[key] = 0x0000ffff;
      this.inFlight.delete(key);
    }
    this.device.queue.writeBuffer(this.pageTableBuf, baseKey * 4, this.pageTableCpu, baseKey, 16);
  }

  // Register material and immediately populate its pinned 512^2 Tier-0 coarse BC7/ASTC layer
  async registerMaterial(matId, presetInput) {
    this.baker._assertNotLost?.();
    if (this._disposed) throw new Error('S6kVirtualTileCache has been disposed');
    this._validateMatId(matId);
    this.matGen[matId] = (this.matGen[matId] + 1) >>> 0;
    this._evictMaterialPages(matId);
    this.presets[matId] = presetInput;
    this.materialCount = Math.max(this.materialCount, matId + 1);
    const res = await this.baker.bakeMaterial(presetInput, {
      size: this.coarseSize,
      mode: 'monolithic',
      format: this.bc5Normals ? 'bc7+bc5' : 'auto',
      generateMips: true,
      targetTex0: this.coarseTex0,
      targetTex1: this.coarseTex1,
      targetLayer: matId,
    });
    return { matId, coarseBakeMs: res.bakeMs };
  }

  _evictLruSlot(reserveKey = -1) {
    let best = null;
    for (const s of this.slotMeta) {
      if (s.pending) continue;
      if (s.key === -1) {
        best = s;
        break;
      }
      if (!best || s.lastUsedFrame < best.lastUsedFrame) best = s;
    }
    if (!best) return null;

    if (best.key !== -1) {
      const oldKey = best.key;
      this.pageToSlot.delete(oldKey);
      this.pageTableCpu[oldKey] = 0x0000ffff;
      this.device.queue.writeBuffer(this.pageTableBuf, oldKey * 4, this.pageTableCpu, oldKey, 1);
    }

    if (reserveKey !== -1) {
      best.pending = true;
      best.key = reserveKey;
      best.lastUsedFrame = this.frameIndex;
      best.fade = 0;
    }
    return best;
  }

  // Request one quadrant (matId, qx, qy) into the 1032^2 aproned BC7 pool (LRU-managed)
  async ensureQuadrant(matId, qx, qy) {
    this.baker._assertNotLost?.();
    if (this._disposed) throw new Error('S6kVirtualTileCache has been disposed');
    this._validateQuadrant(matId, qx, qy);
    this.frameIndex++;
    const key = matId * 16 + qy * 4 + qx;
    const gen = this.matGen[matId];

    const hitSlot = this.pageToSlot.get(key);
    if (hitSlot !== undefined) {
      const m = this.slotMeta[hitSlot];
      m.lastUsedFrame = this.frameIndex;
      m.fade = 255;
      this.pageTableCpu[key] = (hitSlot & 0xffff) | (255 << 16);
      this.device.queue.writeBuffer(this.pageTableBuf, key * 4, this.pageTableCpu, key, 1);
      return { hit: true, slot: hitSlot, bakeMs: 0 };
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const preset = this.presets[matId];
    if (!preset) throw new Error(`Material ${matId} not registered in S6kVirtualTileCache`);

    let settled = false;
    let taskP = null;
    taskP = (async () => {
      let victim = null;
      let slotDoneP = null;
      let releaseSlotWaiters = null;
      try {
        while (!victim) {
          this.baker._assertNotLost?.();
          if (this._disposed) throw new Error('S6kVirtualTileCache has been disposed');
          if (this.matGen[matId] !== gen) {
            return { hit: false, slot: -1, stale: true, bakeMs: 0 };
          }

          const nowSlot = this.pageToSlot.get(key);
          if (nowSlot !== undefined) {
            const m = this.slotMeta[nowSlot];
            m.lastUsedFrame = ++this.frameIndex;
            m.fade = 255;
            this.pageTableCpu[key] = (nowSlot & 0xffff) | (255 << 16);
            this.device.queue.writeBuffer(this.pageTableBuf, key * 4, this.pageTableCpu, key, 1);
            return { hit: true, slot: nowSlot, bakeMs: 0 };
          }

          victim = this._evictLruSlot(key);
          if (!victim) {
            if (this._activeSlotBakes.size === 0) {
              throw new Error('S6kVirtualTileCache has no available pool slots');
            }
            await Promise.race(this._activeSlotBakes.keys());
          }
        }

        slotDoneP = new Promise((resolve) => { releaseSlotWaiters = resolve; });
        this._activeSlotBakes.set(slotDoneP, releaseSlotWaiters);

        const res = await this.baker.bakeVirtualApronTile(preset, qx, qy, this.poolTex0, this.poolTex1, victim.slot, {
          virtualSize: this.virtualSize,
          bc5Normals: this.bc5Normals,
        });

        if (this._disposed) {
          throw new Error('S6kVirtualTileCache has been disposed');
        }

        if (this.matGen[matId] !== gen) {
          victim.pending = false;
          victim.key = -1;
          victim.lastUsedFrame = -1;
          victim.fade = 0;
          return { hit: false, slot: -1, stale: true, bakeMs: res.bakeMs };
        }

        victim.pending = false;
        victim.key = key;
        victim.lastUsedFrame = ++this.frameIndex;
        victim.fade = 255;
        this.pageToSlot.set(key, victim.slot);
        this.pageTableCpu[key] = (victim.slot & 0xffff) | (255 << 16);
        this.device.queue.writeBuffer(this.pageTableBuf, 0, this.pageTableCpu);
        return { hit: false, slot: victim.slot, bakeMs: res.bakeMs };
      } catch (err) {
        if (victim) {
          victim.pending = false;
          victim.key = -1;
          victim.lastUsedFrame = -1;
          victim.fade = 0;
        }
        throw err;
      } finally {
        settled = true;
        if (slotDoneP) {
          this._activeSlotBakes.delete(slotDoneP);
          releaseSlotWaiters();
        }
        if (taskP && this.inFlight.get(key) === taskP) {
          this.inFlight.delete(key);
        }
      }
    })();

    if (!settled) {
      this.inFlight.set(key, taskP);
    }
    return taskP;
  }

  // Poll 64-byte atomic feedback buffer and stream up to maxTilesPerFrame missing quadrants
  async serviceFeedback({ maxTilesPerFrame = 1 } = {}) {
    this.baker._assertNotLost?.();
    if (this._disposed) throw new Error('S6kVirtualTileCache has been disposed');
    if (this._feedbackBusy) return [];
    this._feedbackBusy = true;

    try {
      const enc = this.device.createCommandEncoder();
      enc.copyBufferToBuffer(this.feedbackGpuBuf, 0, this.feedbackReadBuf, 0, this.feedbackBytes);
      enc.clearBuffer(this.feedbackGpuBuf, 0, this.feedbackBytes);
      this.device.queue.submit([enc.finish()]);

      const mapP = this.feedbackReadBuf.mapAsync(GPUMapMode.READ, 0, this.feedbackBytes);
      await (this.baker._raceLost ? this.baker._raceLost(mapP) : mapP);
      let words;
      try {
        words = new Uint32Array(this.feedbackReadBuf.getMappedRange(0, this.feedbackBytes).slice(0));
      } finally {
        try { this.feedbackReadBuf.unmap(); } catch {}
      }

      if (this._disposed) return [];

      // Pass 1: Warm LRU timestamps for ALL visible resident tiles first so they stay hot
      // and cannot be evicted while streaming newly missed tiles from the same frame.
      const missingPages = [];
      for (let w = 0; w < words.length; w++) {
        let mask = words[w];
        while (mask !== 0) {
          const bit = 31 - Math.clz32(mask & -mask);
          mask &= mask - 1;
          const pageId = w * 32 + bit;
          const matId = pageId >> 4;
          if (matId >= this.maxMaterials || !this.presets[matId]) continue;

          const hitSlot = this.pageToSlot.get(pageId);
          if (hitSlot !== undefined) {
            const m = this.slotMeta[hitSlot];
            m.lastUsedFrame = ++this.frameIndex;
            m.fade = 255;
            const packed = (hitSlot & 0xffff) | (255 << 16);
            if (this.pageTableCpu[pageId] !== packed) {
              this.pageTableCpu[pageId] = packed;
              this.device.queue.writeBuffer(this.pageTableBuf, pageId * 4, this.pageTableCpu, pageId, 1);
            }
            continue;
          }
          missingPages.push(pageId);
        }
      }

      // Pass 2: Stream up to maxTilesPerFrame actual misses (never counting cache hits).
      const streamed = [];
      for (let i = 0; i < missingPages.length && streamed.length < maxTilesPerFrame; i++) {
        const pageId = missingPages[i];
        const matId = pageId >> 4;
        const q = pageId & 15;
        const res = await this.ensureQuadrant(matId, q & 3, q >> 2);
        if (!res.hit && !res.stale) {
          streamed.push(res);
        }
      }
      return streamed;
    } finally {
      this._feedbackBusy = false;
    }
  }

  stats() {
    const snap = this.ledger ? this.ledger.snapshot() : null;
    return {
      maxMaterials: this.maxMaterials,
      registeredMaterials: this.materialCount,
      poolSlots: this.poolSlots,
      occupiedSlots: this.pageToSlot.size,
      coarseMiB: snap?.byCategoryMiB?.['vcache-coarse'] ?? null,
      finePoolMiB: snap?.byCategoryMiB?.['vcache-fine-pool'] ?? null,
      totalResidentMiB: snap ? +((snap.byCategoryMiB['vcache-coarse'] || 0) + (snap.byCategoryMiB['vcache-fine-pool'] || 0)).toFixed(3) : null,
    };
  }

  dispose() {
    this._disposed = true;
    this.coarseTex0?.destroy();
    this.coarseTex1?.destroy();
    this.poolTex0?.destroy();
    this.poolTex1?.destroy();
    this.pageTableBuf?.destroy();
    this.feedbackGpuBuf?.destroy();
    this.feedbackReadBuf?.destroy();
    this.pageToSlot.clear();
    this.inFlight.clear();
    for (const release of this._activeSlotBakes.values()) {
      release();
    }
    this._activeSlotBakes.clear();
    for (const s of this.slotMeta) {
      s.pending = false;
      s.key = -1;
      s.lastUsedFrame = -1;
      s.fade = 0;
    }
  }
}
