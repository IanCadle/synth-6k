// Project Genesis Drop-In Bridge for Synth-6K v2 (adapters/project-genesis/genesis-s6k-bridge.js)
// Replaces Project Genesis's 170.67 MiB RGBA8 per-material footprint with:
//   - Standalone 4K BC7 (42.67 MiB = exact 4.00x VRAM cut), OR
//   - 32-material Mode-Q Virtual Tile Cache (82.28 MiB total = 66.4x VRAM cut vs 5.33 GiB!)
// Zero hand-coded per-material shaders — loads ANY universal .s6k v2.0 file!

import { Synth6kBaker } from '../../src/s6k-baker.js';
import { decodeS6k } from '../../src/s6k-codec.js';
import { GpuResourceLedger } from '../../src/s6k-ledger.js';
import { S6kVirtualTileCache } from '../../src/s6k-virtual-cache.js';

export class GenesisSynth6kBridge {
  constructor(device, { enableVirtualCache = true, maxMaterials = 32, poolSlots = 24, bc5Normals = false } = {}) {
    this.device = device;
    this.ledger = new GpuResourceLedger(device);
    this.baker = new Synth6kBaker(device, { ledger: this.ledger });
    this.vcache = enableVirtualCache
      ? new S6kVirtualTileCache(this.baker, { maxMaterials, poolSlots, bc5Normals })
      : null;
    this.loaded = new Map();
  }

  async init() {
    await this.baker.ensureReady();
  }

  // Load a .s6k ArrayBuffer/Uint8Array (from fetch() or fs.readFileSync) into either Standalone 4K BC7 or Virtual Cache
  async loadPresetBytes(id, bytes, { mode = 'auto', size = 4096, format = 'bc7', matSlot = null } = {}) {
    const decoded = decodeS6k(bytes);
    if (this.vcache && matSlot !== null) {
      const reg = await this.vcache.registerMaterial(matSlot, bytes);
      const entry = { id, decoded, matSlot, mode: 'virtual', coarseBakeMs: reg.coarseBakeMs };
      this.loaded.set(id, entry);
      return entry;
    }
    const baked = await this.baker.bakeMaterial(bytes, { size, mode, format, generateMips: true });
    const entry = {
      id,
      decoded,
      mode: 'standalone',
      albedoRoughTex: baked.tex0,
      normalAoHeightTex: baked.tex1,
      format0: baked.format0,
      format1: baked.format1,
      residentMiB: baked.residentMiB,
      bakeMs: baked.bakeMs,
      destroy: () => baked.destroy(),
    };
    this.loaded.set(id, entry);
    return entry;
  }

  // Pack 64-byte S6kLiveParams uniform for zero-rebake live Wetness, Moss/Patina, Edge-Wear, and Roughness Bias
  static packLiveUniform({
    wetness = 0.0,
    patina = 0.0,
    edgeWear = 0.0,
    roughBias = 0.0,
    coatKc = [0.65, 0.32, 0.78],
    coatSc = [0.12, 0.28, 0.08],
    coatDepth = 1.6,
    meanRough = 0.65,
    meanAlbLin = [0.3, 0.3, 0.3],
    nonTileBlend = 0.0,
  } = {}) {
    return new Float32Array([
      wetness, patina, edgeWear, roughBias,
      coatKc[0], coatKc[1], coatKc[2], coatDepth,
      coatSc[0], coatSc[1], coatSc[2], meanRough,
      meanAlbLin[0], meanAlbLin[1], meanAlbLin[2], nonTileBlend,
    ]);
  }

  vramReport() {
    return {
      ledger: this.ledger.snapshot(),
      vcache: this.vcache ? this.vcache.stats() : null,
    };
  }

  dispose() {
    for (const entry of this.loaded.values()) entry.destroy?.();
    this.loaded.clear();
    this.vcache?.dispose();
    this.baker.dispose();
  }
}
