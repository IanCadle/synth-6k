// Honest GPU Resource Ledger for Synth-6K v2
// Tracks exact allocated, steady, peak, and post-dispose bytes for RGBA8, F32, BC7, BC5, BC4, and ASTC textures & buffers.

function textureBytes(desc) {
  const w = desc.size.width ?? desc.size[0] ?? 1;
  const h = desc.size.height ?? desc.size[1] ?? 1;
  const d = desc.size.depthOrArrayLayers ?? desc.size[2] ?? 1;
  const fmt = desc.format || 'rgba8unorm';
  const mips = desc.mipLevelCount ?? 1;
  let total = 0;

  const astcMatch = /^astc-(\d+)x(\d+)-/.exec(fmt);
  const isBc16 = /^(bc7|bc5|bc3|bc2|bc6h)/.test(fmt);
  const isBc8 = /^(bc4|bc1)/.test(fmt);
  const blockW = astcMatch ? Number(astcMatch[1]) : ((isBc16 || isBc8) ? 4 : 1);
  const blockH = astcMatch ? Number(astcMatch[2]) : ((isBc16 || isBc8) ? 4 : 1);
  const blockBytes = astcMatch ? 16 : (isBc16 ? 16 : (isBc8 ? 8 : 0));
  const bpp = /rgba32/.test(fmt) ? 16
    : /rgba16|rg32/.test(fmt) ? 8
    : /rg16|r32/.test(fmt) ? 4
    : /rg8|r16/.test(fmt) ? 2
    : /r8/.test(fmt) ? 1
    : 4;

  for (let m = 0; m < mips; m++) {
    const mw = Math.max(1, w >> m);
    const mh = Math.max(1, h >> m);
    if (blockBytes > 0) {
      const bw = Math.max(1, Math.ceil(mw / blockW));
      const bh = Math.max(1, Math.ceil(mh / blockH));
      total += bw * bh * d * blockBytes;
    } else {
      total += mw * mh * d * bpp;
    }
  }
  return total;
}

export class GpuResourceLedger {
  constructor(device) {
    this.device = device;
    this.live = new Map();
    this.liveBytes = 0;
    this.peakBytes = 0;
    this.transientPeakBytes = 0;
    this.byCategory = {};
    this.allocCount = 0;
    this.destroyCount = 0;
  }

  _track(handle, bytes, category = 'materials') {
    if (!handle || this.live.has(handle)) return handle;
    this.live.set(handle, { bytes, category });
    this.liveBytes += bytes;
    if (this.liveBytes > this.peakBytes) this.peakBytes = this.liveBytes;
    this.byCategory[category] = (this.byCategory[category] || 0) + bytes;
    const scratchNow = (this.byCategory['materials-scratch'] || 0) + (this.byCategory['materials-staging'] || 0);
    if (scratchNow > this.transientPeakBytes) this.transientPeakBytes = scratchNow;
    this.allocCount++;

    const origDestroy = handle.destroy?.bind(handle);
    if (origDestroy) {
      handle.destroy = () => {
        this._untrack(handle);
        origDestroy();
      };
    }
    return handle;
  }

  _untrack(handle) {
    const rec = this.live.get(handle);
    if (!rec) return;
    this.live.delete(handle);
    this.liveBytes -= rec.bytes;
    this.byCategory[rec.category] = Math.max(0, (this.byCategory[rec.category] || 0) - rec.bytes);
    this.destroyCount++;
  }

  createBuffer(desc, category = 'materials-scratch') {
    return this._track(this.device.createBuffer(desc), desc.size, category);
  }

  createTexture(desc, category = 'materials') {
    return this._track(this.device.createTexture(desc), textureBytes(desc), category);
  }

  snapshot() {
    const byCatMiB = {};
    for (const [k, v] of Object.entries(this.byCategory)) {
      byCatMiB[k] = +(v / 1048576).toFixed(3);
    }
    const residentTextures = this.byCategory.materials || 0;
    const retainedScratch = (this.byCategory['materials-scratch'] || 0) + (this.byCategory['materials-staging'] || 0);
    const transientPeak = Math.max(this.transientPeakBytes, retainedScratch);
    return {
      liveBytes: this.liveBytes,
      peakBytes: this.peakBytes,
      residentTextures,
      retainedScratch,
      transientPeak,
      postDisposeLiveBytes: this.liveBytes,
      steadyMiB: +(this.liveBytes / 1048576).toFixed(3),
      peakMiB: +(this.peakBytes / 1048576).toFixed(3),
      activeHandles: this.live.size,
      allocCount: this.allocCount,
      destroyCount: this.destroyCount,
      byCategoryBytes: { ...this.byCategory },
      byCategoryMiB: byCatMiB,
    };
  }

  getMemoryReport() {
    const snap = this.snapshot();
    return {
      residentTextures: snap.residentTextures,
      retainedScratch: snap.retainedScratch,
      transientPeak: snap.transientPeak,
      postDisposeLiveBytes: snap.postDisposeLiveBytes,
      liveBytes: snap.liveBytes,
      peakBytes: snap.peakBytes,
      activeHandles: snap.activeHandles,
      residentTexturesMiB: +(snap.residentTextures / 1048576).toFixed(3),
      retainedScratchMiB: +(snap.retainedScratch / 1048576).toFixed(3),
      transientPeakMiB: +(snap.transientPeak / 1048576).toFixed(3),
      postDisposeLiveBytesMiB: +(snap.postDisposeLiveBytes / 1048576).toFixed(3),
      byCategoryBytes: snap.byCategoryBytes,
      byCategoryMiB: snap.byCategoryMiB,
      snapshot: snap,
    };
  }
}
