// Synth-6K v2 Mode-Q Aproned Virtual Tile Cache (S6kVirtualTileCache)
// Holds up to 32 simultaneous 4096^2 PBR materials in <= 82.3 MiB steady resident VRAM!
//   - Tier 0 (Pinned Coarse BC7 Array): [512, 512, maxMaterials], 10 mips -> 21.33 MiB for 32 materials
//   - Tier 1 (Aproned Fine BC7 Pool):   [1032, 1032, poolSlots], 2 mips (1032^2 + 516^2) -> 2.539 MiB/slot
//   - 4-px true halo apron enables seamless 8x anisotropic filtering across virtual quadrant borders!
//   - 64-byte atomic GPU feedback buffer + frame-budgeted async LRU (max 1 quadrant/frame)

import { QUAD_CORE, VIRTUAL_APRON } from './s6k-schema.js';
import { S6kBakeError, textureMipChainBytes, validateBakeSize } from './s6k-baker.js';
import { decodeS6kAsync } from './s6k-worker-decode.js';

function normalizeCacheNormalRange(raw) {
  if (raw === undefined || raw === null) return 1.0;
  const v = Number(raw);
  if (!Number.isFinite(v) || v <= 0) {
    throw new S6kBakeError(`[S6kVirtualTileCache] Invalid normalRange=${raw}: must be a finite number in (0.05, 1.0]`, { code: 'INVALID_NORMAL_RANGE' });
  }
  return Math.min(1.0, Math.max(0.05, v));
}

function resolveCacheFormats(baker, { outputProfile, compression, bc5Normals }) {
  if (outputProfile !== 'pbr-2tex' && outputProfile !== 'detail-hybrid') {
    throw new S6kBakeError(
      `[S6kVirtualTileCache] Unsupported outputProfile="${outputProfile}" (expected 'pbr-2tex' or 'detail-hybrid')`,
      { code: 'INVALID_OUTPUT_PROFILE' },
    );
  }
  if (compression !== 'auto' && compression !== 'bc' && compression !== 'astc' && compression !== 'uncompressed') {
    throw new S6kBakeError(
      `[S6kVirtualTileCache] Unsupported compression="${compression}" (expected 'auto', 'bc', 'astc', or 'uncompressed')`,
      { code: 'INVALID_COMPRESSION' },
    );
  }

  let resolvedCompression = 'uncompressed';
  if (compression === 'bc') {
    resolvedCompression = baker.supportsBC ? 'bc' : 'uncompressed';
  } else if (compression === 'astc') {
    resolvedCompression = baker.supportsASTC ? 'astc' : 'uncompressed';
  } else if (compression === 'auto') {
    if (baker.supportsBC) resolvedCompression = 'bc';
    else if (baker.supportsASTC) resolvedCompression = 'astc';
    else resolvedCompression = 'uncompressed';
  }

  const isBC = resolvedCompression === 'bc';
  const isASTC = resolvedCompression === 'astc';
  const isCompressed = isBC || isASTC;

  if (outputProfile === 'detail-hybrid') {
    const fmt0 = isBC ? 'bc5-rg-unorm' : (isASTC ? 'astc-4x4-unorm' : 'rg8unorm');
    const fmt1 = isBC ? 'bc7-rgba-unorm' : (isASTC ? 'astc-4x4-unorm' : 'rgba8unorm');
    return {
      resolvedCompression,
      isBC,
      isASTC,
      isCompressed,
      fmt0,
      fmt1,
      formatNormal: fmt0,
      formatScalar: fmt1,
    };
  }

  const fmt0 = isBC ? 'bc7-rgba-unorm' : (isASTC ? 'astc-4x4-unorm' : 'rgba8unorm');
  const fmt1 = isBC ? (bc5Normals ? 'bc5-rg-unorm' : 'bc7-rgba-unorm') : (isASTC ? 'astc-4x4-unorm' : 'rgba8unorm');
  return {
    resolvedCompression,
    isBC,
    isASTC,
    isCompressed,
    fmt0,
    fmt1,
    formatNormal: fmt1,
    formatScalar: null,
  };
}

export class S6kVirtualTileCache {
  constructor(baker, {
    maxMaterials = 32,
    poolSlots = 24,
    coarseSize = 512,
    virtualSize = null,
    tileSize = null,
    outputProfile = 'pbr-2tex',
    compression = 'auto',
    normalRange = 1.0,
    linearAlbedoMips = false,
    bc5Normals = false,
  } = {}) {
    baker._assertNotLost?.();
    validateBakeSize(baker.device, coarseSize, { min: 64, max: 4096, label: 'coarseSize' });

    let resolvedTileSize;
    let resolvedVirtualSize;
    if (tileSize !== null && tileSize !== undefined) {
      validateBakeSize(baker.device, tileSize, { min: 128, max: 1024, label: 'tileSize' });
      resolvedTileSize = tileSize;
      resolvedVirtualSize = virtualSize ?? (tileSize * 4);
      validateBakeSize(baker.device, resolvedVirtualSize, { min: 512, max: 4096, label: 'virtualSize' });
      if (resolvedTileSize * 4 !== resolvedVirtualSize) {
        throw new S6kBakeError(
          `[S6kVirtualTileCache] tileSize (${resolvedTileSize}) * 4 must equal virtualSize (${resolvedVirtualSize}) for 4x4 quadrant paging`,
          { code: 'INVALID_SIZE' },
        );
      }
    } else {
      resolvedVirtualSize = virtualSize ?? 4096;
      validateBakeSize(baker.device, resolvedVirtualSize, { min: 512, max: 4096, label: 'virtualSize' });
      resolvedTileSize = resolvedVirtualSize >> 2;
    }

    const clampedNormalRange = normalizeCacheNormalRange(normalRange);
    const fmtInfo = resolveCacheFormats(baker, { outputProfile, compression, bc5Normals });

    this.baker = baker;
    this.device = baker.device;
    this.ledger = baker.ledger;
    this.maxMaterials = maxMaterials;
    this.poolSlots = poolSlots;
    this.coarseSize = coarseSize;
    this.virtualSize = resolvedVirtualSize;
    this.tileSize = resolvedTileSize;
    this.apronW = resolvedTileSize + 2 * VIRTUAL_APRON; // 1032 (tileSize=1024) or 520 (tileSize=512)
    this.outputProfile = outputProfile;
    this.compression = fmtInfo.resolvedCompression;
    this.isBC = fmtInfo.isBC;
    this.isASTC = fmtInfo.isASTC;
    this.isCompressed = fmtInfo.isCompressed;
    this.format0 = fmtInfo.fmt0;
    this.format1 = fmtInfo.fmt1;
    this.formatNormal = fmtInfo.formatNormal;
    this.formatScalar = fmtInfo.formatScalar;
    this.normalRange = clampedNormalRange;
    this.linearAlbedoMips = Boolean(linearAlbedoMips);
    this.bc5Normals = Boolean(bc5Normals);

    this.presets = new Array(maxMaterials).fill(null);
    this._matOpts = new Array(maxMaterials).fill(null);
    this.matGen = new Uint32Array(maxMaterials);
    this._regToken = new Uint32Array(maxMaterials);
    this._regChain = Array.from({ length: maxMaterials }, () => Promise.resolve());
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

    const { fmt0, fmt1 } = fmtInfo;
    const baseUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
    const usage0 = baseUsage | (fmt0 === 'rgba8unorm' ? GPUTextureUsage.STORAGE_BINDING : 0);
    const usage1 = baseUsage | (fmt1 === 'rgba8unorm' ? GPUTextureUsage.STORAGE_BINDING : 0);
    const mkTex = (desc, cat) => this.ledger ? this.ledger.createTexture(desc, cat) : this.device.createTexture(desc);
    const mkBuf = (desc, cat) => this.ledger ? this.ledger.createBuffer(desc, cat) : this.device.createBuffer(desc);

    const coarseMips = Math.floor(Math.log2(coarseSize)) + 1;
    this.coarseMips = coarseMips;
    this._usage0 = usage0;
    this._usage1 = usage1;
    this.coarseTex0 = mkTex({ label: 's6k-vcache-coarse0', size: [coarseSize, coarseSize, maxMaterials], mipLevelCount: coarseMips, format: fmt0, usage: usage0 }, 'vcache-coarse');
    this.coarseTex1 = mkTex({ label: 's6k-vcache-coarse1', size: [coarseSize, coarseSize, maxMaterials], mipLevelCount: coarseMips, format: fmt1, usage: usage1 }, 'vcache-coarse');

    this.poolTex0 = mkTex({ label: 's6k-vcache-pool0', size: [this.apronW, this.apronW, poolSlots], mipLevelCount: 2, format: fmt0, usage: usage0 }, 'vcache-fine-pool');
    this.poolTex1 = mkTex({ label: 's6k-vcache-pool1', size: [this.apronW, this.apronW, poolSlots], mipLevelCount: 2, format: fmt1, usage: usage1 }, 'vcache-fine-pool');

    // Semantic aliases for detail-hybrid consumers (0 extra allocations)
    this.coarseNormalTex = outputProfile === 'detail-hybrid' ? this.coarseTex0 : this.coarseTex1;
    this.coarseScalarTex = outputProfile === 'detail-hybrid' ? this.coarseTex1 : null;
    this.poolNormalTex = outputProfile === 'detail-hybrid' ? this.poolTex0 : this.poolTex1;
    this.poolScalarTex = outputProfile === 'detail-hybrid' ? this.poolTex1 : null;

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

  _countRegisteredMaterials() {
    let n = 0;
    for (let i = 0; i < this.presets.length; i++) {
      if (this.presets[i] !== null) n++;
    }
    return n;
  }

  async _predecodePreset(presetInput) {
    // W14: Decode raw binary .s6k containers ONCE per registration so coarse bake and all
    // 16 virtual quadrants share the decoded object (and hit Synth6kBaker._ntcGridCache!).
    const isRawBinary = (presetInput instanceof Uint8Array)
      || (presetInput instanceof ArrayBuffer)
      || (ArrayBuffer.isView(presetInput) && !(presetInput instanceof Float32Array));
    if (!isRawBinary) return presetInput;
    const u8 = presetInput instanceof Uint8Array
      ? presetInput
      : (presetInput instanceof ArrayBuffer
        ? new Uint8Array(presetInput)
        : new Uint8Array(presetInput.buffer, presetInput.byteOffset, presetInput.byteLength));
    // Only pre-decode valid S6K2 binary containers; pass synthetic/mock buffers through untouched.
    if (u8.byteLength >= 4 && u8[0] === 0x53 && u8[1] === 0x36 && u8[2] === 0x4b && u8[3] === 0x32) {
      return decodeS6kAsync(u8);
    }
    if (typeof this.baker._resolvePreset === 'function') {
      return this.baker._resolvePreset(presetInput);
    }
    return presetInput;
  }

  // Register material atomically (W11): allocate supersession token synchronously BEFORE
  // async pre-decode, serialize per-slot GPU commit via _regChain[matId], and re-check
  // disposal/token at EVERY await boundary (including after queue.onSubmittedWorkDone()).
  async registerMaterial(matId, presetInput, matOpts = {}) {
    this.baker._assertNotLost?.();
    if (this._disposed) throw new Error('S6kVirtualTileCache has been disposed');
    this._validateMatId(matId);
    if (presetInput === null || presetInput === undefined) {
      throw new S6kBakeError('[S6kVirtualTileCache] presetInput is required', { code: 'INVALID_PRESET' });
    }
    const matNormalRange = matOpts.normalRange !== undefined ? normalizeCacheNormalRange(matOpts.normalRange) : this.normalRange;
    const matLinearAlbedoMips = matOpts.linearAlbedoMips !== undefined ? Boolean(matOpts.linearAlbedoMips) : this.linearAlbedoMips;

    // Reserve supersession token synchronously BEFORE any await so a newer fast call
    // always invalidates an older slow raw-.s6k pre-decode targeting the same matId!
    const myToken = (this._regToken[matId] = (this._regToken[matId] + 1) >>> 0);

    // Pre-decode concurrently off-lock; bail cleanly if disposed or superseded during decode.
    const decodedPreset = await this._predecodePreset(presetInput);
    this.baker._assertNotLost?.();
    if (this._disposed) throw new Error('S6kVirtualTileCache has been disposed');
    if (this._regToken[matId] !== myToken) {
      return { matId, coarseBakeMs: 0, stale: true };
    }

    // Serialize GPU bake + staged copy + metadata commit per matId slot.
    const prevChain = this._regChain[matId];
    const runCommit = async () => {
      await prevChain;
      this.baker._assertNotLost?.();
      if (this._disposed) throw new Error('S6kVirtualTileCache has been disposed');
      if (this._regToken[matId] !== myToken) {
        return { matId, coarseBakeMs: 0, stale: true };
      }

      const prevPreset = this.presets[matId];
      const hadExisting = prevPreset !== null;

      // When replacing an already-registered material on a real WebGPU device, bake into temp
      // staging coarse textures so a mid-bake failure leaves the existing coarse layer untouched!
      const canStageCoarse = hadExisting
        && typeof this.coarseTex0?.createView === 'function'
        && typeof this.device?.createTexture === 'function'
        && typeof this.device?.createCommandEncoder === 'function';

      let stage0 = null;
      let stage1 = null;
      const mkTex = (desc, cat) => this.ledger ? this.ledger.createTexture(desc, cat) : this.device.createTexture(desc);
      try {
        if (canStageCoarse) {
          stage0 = mkTex({
            label: `s6k-vcache-stage0-${matId}`,
            size: [this.coarseSize, this.coarseSize, 1],
            mipLevelCount: this.coarseMips,
            format: this.format0,
            usage: this._usage0,
          }, 'materials-scratch');
          stage1 = mkTex({
            label: `s6k-vcache-stage1-${matId}`,
            size: [this.coarseSize, this.coarseSize, 1],
            mipLevelCount: this.coarseMips,
            format: this.format1,
            usage: this._usage1,
          }, 'materials-scratch');
        }

        const targetTex0 = canStageCoarse ? stage0 : this.coarseTex0;
        const targetTex1 = canStageCoarse ? stage1 : this.coarseTex1;
        const targetLayer = canStageCoarse ? 0 : matId;

        const bakeOpts = this.outputProfile === 'detail-hybrid'
          ? {
            size: this.coarseSize,
            mode: 'monolithic',
            outputProfile: 'detail-hybrid',
            compression: this.compression,
            scalarScale: 1,
            normalPrecision: '8bit',
            normalRange: matNormalRange,
            linearAlbedoMips: matLinearAlbedoMips,
            generateMips: true,
            targetTex0,
            targetTex1,
            targetLayer,
          }
          : {
            size: this.coarseSize,
            mode: 'monolithic',
            format: this.compression === 'uncompressed'
              ? 'rgba8'
              : (this.compression === 'astc' ? 'astc' : (this.bc5Normals ? 'bc7+bc5' : 'auto')),
            outputProfile: 'pbr-2tex',
            compression: this.compression,
            normalRange: matNormalRange,
            linearAlbedoMips: matLinearAlbedoMips,
            generateMips: true,
            targetTex0,
            targetTex1,
            targetLayer,
          };
        const res = await this.baker.bakeMaterial(decodedPreset, bakeOpts);

        this.baker._assertNotLost?.();
        if (this._disposed) throw new Error('S6kVirtualTileCache has been disposed');
        // Only abort for supersession BEFORE live coarseTex[matId] has been written!
        // When !canStageCoarse, bakeMaterial already wrote directly to live coarseTex[matId],
        // so live GPU submission is the atomic commit point (Design Q1 / W3).
        if (canStageCoarse && this._regToken[matId] !== myToken) {
          return { matId, coarseBakeMs: res.bakeMs, stale: true };
        }

        if (canStageCoarse) {
          const enc = this.device.createCommandEncoder();
          const isComp0 = /^(?:bc[1-7]|astc-4x4)/.test(this.format0);
          const isComp1 = /^(?:bc[1-7]|astc-4x4)/.test(this.format1);
          for (let m = 0; m < this.coarseMips; m++) {
            const rawW = Math.max(1, this.coarseSize >> m);
            const w0 = isComp0 ? ((rawW + 3) & ~3) : rawW;
            const w1 = isComp1 ? ((rawW + 3) & ~3) : rawW;
            enc.copyTextureToTexture(
              { texture: stage0, mipLevel: m, origin: [0, 0, 0] },
              { texture: this.coarseTex0, mipLevel: m, origin: [0, 0, matId] },
              [w0, w0, 1],
            );
            enc.copyTextureToTexture(
              { texture: stage1, mipLevel: m, origin: [0, 0, 0] },
              { texture: this.coarseTex1, mipLevel: m, origin: [0, 0, matId] },
              [w1, w1, 1],
            );
          }
          this.device.queue.submit([enc.finish()]);
          if (typeof this.device.queue.onSubmittedWorkDone === 'function') {
            const doneP = this.device.queue.onSubmittedWorkDone();
            await (this.baker._raceLost ? this.baker._raceLost(doneP) : doneP);
          }
          // Re-check device loss and disposal IMMEDIATELY after onSubmittedWorkDone()
          // so dispose() during queue flush can NEVER resurrect presets[matId] or materialCount.
          // Do NOT bail on _regToken mismatch here: the GPU copy to live coarseTex[matId] was
          // already submitted, so we MUST commit metadata/matGen/page-eviction atomically before
          // releasing _regChain[matId] to any newer queued registration (prevents torn coarse pixels).
          this.baker._assertNotLost?.();
          if (this._disposed) throw new Error('S6kVirtualTileCache has been disposed');
        }

        // Commit atomically ONLY after coarse bake (and staged copy) succeeded and cache is still live!
        this.matGen[matId] = (this.matGen[matId] + 1) >>> 0;
        this._evictMaterialPages(matId);
        if (prevPreset && prevPreset !== decodedPreset) {
          this.baker.evictNtcGridCache?.(prevPreset);
        }
        this.presets[matId] = decodedPreset;
        this._matOpts[matId] = { normalRange: matNormalRange, linearAlbedoMips: matLinearAlbedoMips };
        this.materialCount = this._countRegisteredMaterials();
        return { matId, coarseBakeMs: res.bakeMs };
      } finally {
        stage0?.destroy();
        stage1?.destroy();
      }
    };

    const runP = runCommit();
    this._regChain[matId] = runP.catch(() => {});
    return runP;
  }

  _evictLruSlot(reserveKey = -1, avoidPages = null) {
    let best = null;
    for (const s of this.slotMeta) {
      if (s.pending) continue;
      if (s.key === -1) {
        best = s;
        break;
      }
      if (avoidPages && avoidPages.has(s.key)) continue;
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

  // Request one quadrant (matId, qx, qy) into the aproned fine tile pool (LRU-managed)
  async ensureQuadrant(matId, qx, qy, { _avoidEvictPages = null } = {}) {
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
    const matCfg = this._matOpts[matId] || { normalRange: this.normalRange, linearAlbedoMips: this.linearAlbedoMips };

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

          victim = this._evictLruSlot(key, _avoidEvictPages);
          if (!victim) {
            if (_avoidEvictPages && this._activeSlotBakes.size === 0) {
              return { hit: false, slot: -1, deferred: true, bakeMs: 0 };
            }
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
          tileSize: this.tileSize,
          outputProfile: this.outputProfile,
          compression: this.compression,
          normalRange: matCfg.normalRange,
          linearAlbedoMips: matCfg.linearAlbedoMips,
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

      // Pass 1: Collect ALL visible pages and warm LRU timestamps for visible resident tiles first
      // so visible pages stay hot and cannot be evicted while streaming misses (W12 churn guard!).
      const visiblePages = new Set();
      const missingPages = [];
      for (let w = 0; w < words.length; w++) {
        let mask = words[w];
        while (mask !== 0) {
          const bit = 31 - Math.clz32(mask & -mask);
          mask &= mask - 1;
          const pageId = w * 32 + bit;
          const matId = pageId >> 4;
          if (matId >= this.maxMaterials || !this.presets[matId]) continue;
          visiblePages.add(pageId);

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

      // W12: Never thrash by evicting a currently visible page when visible pages oversubscribe poolSlots!
      let evictableSlots = 0;
      for (const s of this.slotMeta) {
        if (!s.pending && (s.key === -1 || !visiblePages.has(s.key))) {
          evictableSlots++;
        }
      }
      const streamBudget = Math.min(maxTilesPerFrame, evictableSlots);

      // Pass 2: Stream up to streamBudget actual misses without evicting currently visible pages.
      const streamed = [];
      for (let i = 0; i < missingPages.length && streamed.length < streamBudget; i++) {
        const pageId = missingPages[i];
        const matId = pageId >> 4;
        const q = pageId & 15;
        const res = await this.ensureQuadrant(matId, q & 3, q >> 2, { _avoidEvictPages: visiblePages });
        if (!res.hit && !res.stale && !res.deferred) {
          streamed.push(res);
        }
      }
      return streamed;
    } finally {
      this._feedbackBusy = false;
    }
  }

  stats() {
    // W13: Count non-null presets directly and derive coarse/finePool bytes from THIS cache's descriptors
    // (accurate even when ledger is null or multiple caches share one ledger, and 0 after dispose!).
    const registeredMaterials = this._disposed ? 0 : this._countRegisteredMaterials();
    const coarseBytes = this._disposed
      ? 0
      : (textureMipChainBytes(this.coarseSize, this.coarseMips, this.format0)
        + textureMipChainBytes(this.coarseSize, this.coarseMips, this.format1)) * this.maxMaterials;
    const finePoolBytes = this._disposed
      ? 0
      : (textureMipChainBytes(this.apronW, 2, this.format0)
        + textureMipChainBytes(this.apronW, 2, this.format1)) * this.poolSlots;
    const totalResidentBytes = coarseBytes + finePoolBytes;
    return {
      maxMaterials: this.maxMaterials,
      registeredMaterials,
      poolSlots: this.poolSlots,
      occupiedSlots: this.pageToSlot.size,
      outputProfile: this.outputProfile,
      compression: this.compression,
      format0: this.format0,
      format1: this.format1,
      formatNormal: this.formatNormal,
      formatScalar: this.formatScalar,
      normalRange: this.normalRange,
      linearAlbedoMips: this.linearAlbedoMips,
      coarseSize: this.coarseSize,
      tileSize: this.tileSize,
      apronW: this.apronW,
      coarseBytes,
      finePoolBytes,
      totalResidentBytes,
      coarseMiB: +(coarseBytes / 1048576).toFixed(3),
      finePoolMiB: +(finePoolBytes / 1048576).toFixed(3),
      totalResidentMiB: +(totalResidentBytes / 1048576).toFixed(3),
    };
  }

  dispose() {
    this._disposed = true;
    for (let i = 0; i < this._regToken.length; i++) {
      this._regToken[i] = (this._regToken[i] + 1) >>> 0;
    }
    for (let i = 0; i < this.presets.length; i++) {
      if (this.presets[i]) {
        this.baker.evictNtcGridCache?.(this.presets[i]);
        this.presets[i] = null;
      }
      this._matOpts[i] = null;
    }
    this.materialCount = 0;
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
