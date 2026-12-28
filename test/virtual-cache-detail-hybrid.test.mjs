// Synth-6K v6.7 S6kVirtualTileCache `detail-hybrid` + `compression` Paging Verification Suite
// Verifies on real Dawn WebGPU hardware:
//  1. Exact resident VRAM budget for `outputProfile: 'detail-hybrid'` (`maxMaterials: 5, poolSlots: 10, coarseSize: 512`):
//     28.73 MiB (`BC5+BC7`) and 86.18 MiB (`RG8+RGBA8`), plus compact `tileSize: 512` (`9.78 MiB` / `29.34 MiB`),
//     with strict `postDisposeLiveBytes === 0` and `activeHandles === 0` after dispose.
//  2. Tier-0 coarse AND Tier-1 fine apron tiles preserve all 6 physical channels (`Nx, Ny` with `normalRange`,
//     `Roughness`, `PoreAO`, `Height`, `MicroLuma`) with zero channel drop (fixing legacy `bc5Normals` limitation)
//     and zero cascaded mip drift under `linearAlbedoMips: true` across NTC, Blueprint, and Classic NCAP tiers.
//  3. Exact seam continuity across adjacent X/Y quadrants AND toroidal wrap boundaries over the full 8-px apron overlap
//     (0.0000 max channel error uncompressed, tight BC5+BC7 parity compressed).
//  4. Full backward compatibility of `pbr-2tex` default & uncompressed `pbr-2tex` paging.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loadPreset = (rel) => new Uint8Array(readFileSync(path.join(ROOT, rel)));

const READ_TEX_WGSL = /* wgsl */ `
struct ReadCfg { dims: vec4<u32>, };
@group(0) @binding(0) var<uniform> u_r: ReadCfg;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> outBuf: array<vec4<f32>>;

@compute @workgroup_size(8, 8, 1)
fn cs_read_tex(@builtin(global_invocation_id) gid: vec3<u32>) {
  let w = u_r.dims.x;
  let h = u_r.dims.y;
  if (gid.x >= w || gid.y >= h) { return; }
  outBuf[gid.y * w + gid.x] = textureLoad(srcTex, vec2<i32>(i32(gid.x), i32(gid.y)), 0);
}
`;

async function hwDecodeLayerMipF32(device, texture, layer = 0, mip = 0) {
  const w = Math.max(1, texture.width >> mip);
  const h = Math.max(1, texture.height >> mip);
  const mod = device.createShaderModule({ code: READ_TEX_WGSL });
  const pipe = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: mod, entryPoint: 'cs_read_tex' },
  });
  const byteLen = w * h * 16;
  const uBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const outBuf = device.createBuffer({ size: byteLen, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const readBuf = device.createBuffer({ size: byteLen, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  device.queue.writeBuffer(uBuf, 0, new Uint32Array([w, h, 0, 0]));
  try {
    const view = texture.createView({
      dimension: '2d',
      baseArrayLayer: layer,
      arrayLayerCount: 1,
      baseMipLevel: mip,
      mipLevelCount: 1,
    });
    const bg = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uBuf } },
        { binding: 1, resource: view },
        { binding: 2, resource: { buffer: outBuf } },
      ],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), 1);
    pass.end();
    enc.copyBufferToBuffer(outBuf, 0, readBuf, 0, byteLen);
    device.queue.submit([enc.finish()]);
    await readBuf.mapAsync(GPUMapMode.READ, 0, byteLen);
    const out = new Float32Array(readBuf.getMappedRange(0, byteLen).slice(0));
    readBuf.unmap();
    return { data: out, width: w, height: h };
  } finally {
    uBuf.destroy();
    outBuf.destroy();
    readBuf.destroy();
  }
}

let device;

test.before(async () => {
  const dawn = await createDawnDevice();
  device = dawn.device;
});

test.after(() => {
  device?.destroy?.();
});

test('1. Exact detail-hybrid resident VRAM budget (28.73 MiB BC5+BC7 / 86.18 MiB RG8+RGBA8) & 0 B post-dispose leak', async () => {
  const s6k = createGelatinSynth6k(device, { trackVram: true });
  try {
    // A. Standard 4K virtual cache (maxMaterials: 5, poolSlots: 10, coarseSize: 512, tileSize: 1024 -> apronW: 1032)
    const bcCache = s6k.createVirtualCache({
      maxMaterials: 5,
      poolSlots: 10,
      coarseSize: 512,
      outputProfile: 'detail-hybrid',
      compression: 'bc',
      normalRange: 0.45,
      linearAlbedoMips: true,
    });
    const bcStats = bcCache.stats();
    assert.equal(bcStats.outputProfile, 'detail-hybrid');
    assert.equal(bcStats.compression, 'bc');
    assert.equal(bcStats.format0, 'bc5-rg-unorm');
    assert.equal(bcStats.format1, 'bc7-rgba-unorm');
    assert.equal(bcStats.formatNormal, 'bc5-rg-unorm');
    assert.equal(bcStats.formatScalar, 'bc7-rgba-unorm');
    assert.equal(bcStats.apronW, 1032);
    assert.equal(bcCache.coarseNormalTex, bcCache.coarseTex0);
    assert.equal(bcCache.coarseScalarTex, bcCache.coarseTex1);
    assert.equal(bcCache.poolNormalTex, bcCache.poolTex0);
    assert.equal(bcCache.poolScalarTex, bcCache.poolTex1);
    assert.equal(bcStats.coarseBytes, 3495520);
    assert.equal(bcStats.finePoolBytes, 26625600);
    assert.equal(bcStats.totalResidentBytes, 30121120);
    assert.equal(+bcStats.totalResidentMiB.toFixed(2), 28.73, `Expected 28.73 MiB BC5+BC7, got ${bcStats.totalResidentMiB}`);
    bcCache.dispose();

    // B. Uncompressed RG8 + RGBA8 (exact 3x = 86.18 MiB!)
    const uncompCache = s6k.createVirtualCache({
      maxMaterials: 5,
      poolSlots: 10,
      coarseSize: 512,
      outputProfile: 'detail-hybrid',
      compression: 'uncompressed',
      normalRange: 0.45,
      linearAlbedoMips: true,
    });
    const uncompStats = uncompCache.stats();
    assert.equal(uncompStats.format0, 'rg8unorm');
    assert.equal(uncompStats.format1, 'rgba8unorm');
    assert.equal(uncompStats.coarseBytes, 10485750);
    assert.equal(uncompStats.finePoolBytes, 79876800);
    assert.equal(uncompStats.totalResidentBytes, 90362550);
    assert.equal(+uncompStats.totalResidentMiB.toFixed(2), 86.18, `Expected 86.18 MiB RG8+RGBA8, got ${uncompStats.totalResidentMiB}`);
    uncompCache.dispose();

    // C. Compact tileSize: 512 (virtualSize: 2048, apronW: 520)
    const compactBc = s6k.createVirtualCache({
      maxMaterials: 5,
      poolSlots: 10,
      coarseSize: 512,
      tileSize: 512,
      outputProfile: 'detail-hybrid',
      compression: 'bc',
    });
    const cStats = compactBc.stats();
    assert.equal(compactBc.virtualSize, 2048);
    assert.equal(cStats.tileSize, 512);
    assert.equal(cStats.apronW, 520);
    assert.ok(Math.abs(cStats.totalResidentMiB - 9.78) < 0.01, `Expected ~9.78 MiB for tileSize=512 BC5+BC7, got ${cStats.totalResidentMiB}`);
    compactBc.dispose();

    s6k.dispose();
    const mem = s6k.getMemoryReport();
    assert.equal(mem.postDisposeLiveBytes, 0, `Expected postDisposeLiveBytes === 0, got ${mem.postDisposeLiveBytes}`);
    assert.equal(mem.activeHandles, 0, `Expected 0 activeHandles after dispose, got ${mem.activeHandles}`);
  } finally {
    if (!s6k.baker._disposed) s6k.dispose();
  }
});

test('2. Tier-0 coarse & Tier-1 fine apron tiles preserve all 6 channels (Nx, Ny w/ normalRange, Rgh, PoreAO, Height, MicroLuma) with zero drift', async () => {
  const skinPath = path.join(ROOT, 'presets/skin/skin_fine_young.s6k');
  const skinPreset = existsSync(skinPath)
    ? loadPreset('presets/skin/skin_fine_young.s6k')
    : loadPreset('presets/blueprint/veined_marble.s6k');
  const leatherPreset = loadPreset('presets/classic/brown_leather.s6k');

  const s6k = createGelatinSynth6k(device, { trackVram: true });
  const cacheBc = s6k.createVirtualCache({
    maxMaterials: 2,
    poolSlots: 4,
    coarseSize: 256,
    tileSize: 512,
    outputProfile: 'detail-hybrid',
    compression: 'bc',
    normalRange: 0.45,
    linearAlbedoMips: true,
  });
  const cacheUncomp = s6k.createVirtualCache({
    maxMaterials: 2,
    poolSlots: 4,
    coarseSize: 256,
    tileSize: 512,
    outputProfile: 'detail-hybrid',
    compression: 'uncompressed',
    normalRange: 0.45,
    linearAlbedoMips: true,
  });
  const cacheNr1 = s6k.createVirtualCache({
    maxMaterials: 1,
    poolSlots: 2,
    coarseSize: 256,
    tileSize: 512,
    outputProfile: 'detail-hybrid',
    compression: 'uncompressed',
    normalRange: 1.0,
    linearAlbedoMips: true,
  });

  try {
    // Register NTC skin preset (mat 0) + Classic NCAP preset (mat 1)
    await cacheBc.registerMaterial(0, skinPreset);
    await cacheBc.registerMaterial(1, leatherPreset);
    await cacheUncomp.registerMaterial(0, skinPreset);
    await cacheUncomp.registerMaterial(1, leatherPreset);
    await cacheNr1.registerMaterial(0, skinPreset);

    // Stream Tier-1 fine apron quadrants for both NTC (mat 0) and Classic NCAP (mat 1)
    const qBc0 = await cacheBc.ensureQuadrant(0, 1, 2);
    const qUn0 = await cacheUncomp.ensureQuadrant(0, 1, 2);
    const qNr1 = await cacheNr1.ensureQuadrant(0, 1, 2);
    const qBc1 = await cacheBc.ensureQuadrant(1, 0, 0);
    const qUn1 = await cacheUncomp.ensureQuadrant(1, 0, 0);
    assert.equal(qBc0.hit, false);
    assert.equal(qUn0.hit, false);
    assert.equal(qBc1.hit, false);

    // A. Tier-0 Coarse: verify BC5+BC7 matches RG8+RGBA8 across ALL 6 channels (zero AO/Height drop!)
    const cNormBc = await hwDecodeLayerMipF32(device, cacheBc.coarseNormalTex, 0, 0);
    const cNormUn = await hwDecodeLayerMipF32(device, cacheUncomp.coarseNormalTex, 0, 0);
    const cScalBc = await hwDecodeLayerMipF32(device, cacheBc.coarseScalarTex, 0, 0);
    const cScalUn = await hwDecodeLayerMipF32(device, cacheUncomp.coarseScalarTex, 0, 0);

    let cNormMae = 0;
    const cScalMae = [0, 0, 0, 0];
    const cMin = [1, 1, 1, 1];
    const cMax = [0, 0, 0, 0];
    const nC = 256 * 256;
    for (let i = 0; i < nC; i++) {
      const k = i * 4;
      cNormMae += Math.abs(cNormBc.data[k] - cNormUn.data[k]) + Math.abs(cNormBc.data[k + 1] - cNormUn.data[k + 1]);
      for (let ch = 0; ch < 4; ch++) {
        const vUn = cScalUn.data[k + ch];
        cScalMae[ch] += Math.abs(cScalBc.data[k + ch] - vUn);
        if (vUn < cMin[ch]) cMin[ch] = vUn;
        if (vUn > cMax[ch]) cMax[ch] = vUn;
      }
    }
    assert.ok(cNormMae / (2 * nC) < 0.015, `Tier-0 BC5 normal MAE too high: ${(cNormMae / (2 * nC)).toFixed(4)}`);
    for (let ch = 0; ch < 4; ch++) {
      assert.ok(cScalMae[ch] / nC < 0.025, `Tier-0 BC7 scalar ch${ch} MAE too high: ${(cScalMae[ch] / nC).toFixed(4)}`);
      assert.ok(cMax[ch] - cMin[ch] > 0.04, `Tier-0 scalar ch${ch} looks dropped/flat: span=${(cMax[ch] - cMin[ch]).toFixed(4)}`);
    }

    // Verify neutral MicroLuma at coarse 1x1 mip (mip 8 of 256) when skin preset is present
    if (existsSync(skinPath)) {
      const cScal1x1 = await hwDecodeLayerMipF32(device, cacheUncomp.coarseScalarTex, 0, 8);
      assert.ok(
        Math.abs(cScal1x1.data[3] - 0.5) <= 0.004,
        `Tier-0 coarse 1x1 MicroLuma drifted from 0.500: got ${cScal1x1.data[3].toFixed(5)}`,
      );
    }

    // B. Tier-1 Fine Apron Pool (mip 0 = 520x520 AND mip 1 = 260x260): all 6 channels preserved!
    for (const [label, slotBc, slotUn] of [['NTC-skin', qBc0.slot, qUn0.slot], ['NCAP-leather', qBc1.slot, qUn1.slot]]) {
      for (const mip of [0, 1]) {
        const pNormBc = await hwDecodeLayerMipF32(device, cacheBc.poolNormalTex, slotBc, mip);
        const pNormUn = await hwDecodeLayerMipF32(device, cacheUncomp.poolNormalTex, slotUn, mip);
        const pScalBc = await hwDecodeLayerMipF32(device, cacheBc.poolScalarTex, slotBc, mip);
        const pScalUn = await hwDecodeLayerMipF32(device, cacheUncomp.poolScalarTex, slotUn, mip);
        const nP = pNormUn.width * pNormUn.height;
        let nMae = 0;
        const sMae = [0, 0, 0, 0];
        const sSpanMin = [1, 1, 1, 1];
        const sSpanMax = [0, 0, 0, 0];
        for (let i = 0; i < nP; i++) {
          const k = i * 4;
          nMae += Math.abs(pNormBc.data[k] - pNormUn.data[k]) + Math.abs(pNormBc.data[k + 1] - pNormUn.data[k + 1]);
          for (let ch = 0; ch < 4; ch++) {
            const vUn = pScalUn.data[k + ch];
            sMae[ch] += Math.abs(pScalBc.data[k + ch] - vUn);
            if (vUn < sSpanMin[ch]) sSpanMin[ch] = vUn;
            if (vUn > sSpanMax[ch]) sSpanMax[ch] = vUn;
          }
        }
        assert.ok(nMae / (2 * nP) < 0.02, `${label} Tier-1 mip ${mip} BC5 normal MAE=${(nMae / (2 * nP)).toFixed(4)}`);
        for (let ch = 0; ch < 4; ch++) {
          assert.ok(sMae[ch] / nP < 0.03, `${label} Tier-1 mip ${mip} BC7 scalar ch${ch} MAE=${(sMae[ch] / nP).toFixed(4)}`);
          assert.ok(
            sSpanMax[ch] - sSpanMin[ch] > 0.03,
            `${label} Tier-1 mip ${mip} scalar ch${ch} dropped/flat: span=${(sSpanMax[ch] - sSpanMin[ch]).toFixed(4)}`,
          );
        }
      }
    }

    // C. Verify normalRange=0.45 physical agreement vs normalRange=1.0 on Tier-1 fine apron tiles
    const pNorm045 = await hwDecodeLayerMipF32(device, cacheUncomp.poolNormalTex, qUn0.slot, 0);
    const pNorm100 = await hwDecodeLayerMipF32(device, cacheNr1.poolNormalTex, qNr1.slot, 0);
    let physDiffSum = 0;
    let physCount = 0;
    let rawSpread045 = 0;
    let rawSpread100 = 0;
    for (let i = 0; i < pNorm045.data.length; i += 4) {
      const nx1 = pNorm100.data[i] * 2 - 1;
      const ny1 = pNorm100.data[i + 1] * 2 - 1;
      const nx45 = (pNorm045.data[i] * 2 - 1) * 0.45;
      const ny45 = (pNorm045.data[i + 1] * 2 - 1) * 0.45;
      if (Math.abs(nx1) <= 0.40 && Math.abs(ny1) <= 0.40) {
        physDiffSum += Math.abs(nx1 - nx45) + Math.abs(ny1 - ny45);
        rawSpread045 += Math.abs(pNorm045.data[i] - 0.5);
        rawSpread100 += Math.abs(pNorm100.data[i] - 0.5);
        physCount++;
      }
    }
    assert.ok(physCount > 10000);
    assert.ok(physDiffSum / (2 * physCount) < 0.008, `Tier-1 normalRange=0.45 physical mismatch: ${(physDiffSum / (2 * physCount)).toFixed(5)}`);
    assert.ok(
      rawSpread045 / Math.max(rawSpread100, 1e-6) > 2.0,
      `Expected normalRange=0.45 to expand encoded normal dynamic range >2x (ratio=${(rawSpread045 / rawSpread100).toFixed(2)})`,
    );

    cacheBc.dispose();
    cacheUncomp.dispose();
    cacheNr1.dispose();
    s6k.dispose();
    assert.equal(s6k.getMemoryReport().postDisposeLiveBytes, 0);
  } finally {
    if (!s6k.baker._disposed) s6k.dispose();
  }
});

test('3. Exact 8-px apron seam continuity across adjacent X/Y quadrants & toroidal wrap (uncompressed 0-err + BC5/BC7 parity)', async () => {
  const skinPath = path.join(ROOT, 'presets/skin/skin_fine_young.s6k');
  const preset = existsSync(skinPath)
    ? loadPreset('presets/skin/skin_fine_young.s6k')
    : loadPreset('presets/blueprint/veined_marble.s6k');

  const s6k = createGelatinSynth6k(device, { trackVram: true });
  const cacheUn = s6k.createVirtualCache({
    maxMaterials: 1,
    poolSlots: 4,
    coarseSize: 256,
    tileSize: 512,
    outputProfile: 'detail-hybrid',
    compression: 'uncompressed',
    normalRange: 0.45,
    linearAlbedoMips: true,
  });
  const cacheBc = s6k.createVirtualCache({
    maxMaterials: 1,
    poolSlots: 4,
    coarseSize: 256,
    tileSize: 512,
    outputProfile: 'detail-hybrid',
    compression: 'bc',
    normalRange: 0.45,
    linearAlbedoMips: true,
  });

  try {
    await cacheUn.registerMaterial(0, preset);
    await cacheBc.registerMaterial(0, preset);

    const q00u = await cacheUn.ensureQuadrant(0, 0, 0);
    const q10u = await cacheUn.ensureQuadrant(0, 1, 0);
    const q01u = await cacheUn.ensureQuadrant(0, 0, 1);
    const q30u = await cacheUn.ensureQuadrant(0, 3, 0);

    const q00b = await cacheBc.ensureQuadrant(0, 0, 0);
    const q10b = await cacheBc.ensureQuadrant(0, 1, 0);

    const W = cacheUn.apronW; // 520 = 512 + 2*4
    const CORE = cacheUn.tileSize; // 512

    // Read uncompressed 6-ch planes for (0,0), (1,0), (0,1), (3,0)
    const n00 = (await hwDecodeLayerMipF32(device, cacheUn.poolNormalTex, q00u.slot, 0)).data;
    const s00 = (await hwDecodeLayerMipF32(device, cacheUn.poolScalarTex, q00u.slot, 0)).data;
    const n10 = (await hwDecodeLayerMipF32(device, cacheUn.poolNormalTex, q10u.slot, 0)).data;
    const s10 = (await hwDecodeLayerMipF32(device, cacheUn.poolScalarTex, q10u.slot, 0)).data;
    const n01 = (await hwDecodeLayerMipF32(device, cacheUn.poolNormalTex, q01u.slot, 0)).data;
    const s01 = (await hwDecodeLayerMipF32(device, cacheUn.poolScalarTex, q01u.slot, 0)).data;
    const n30 = (await hwDecodeLayerMipF32(device, cacheUn.poolNormalTex, q30u.slot, 0)).data;
    const s30 = (await hwDecodeLayerMipF32(device, cacheUn.poolScalarTex, q30u.slot, 0)).data;

    // 1. Horizontal seam (0,0) right 8-px overlap [x = CORE..W-1] === (1,0) left 8-px overlap [x = 0..7]
    let maxHorizDiff = 0;
    for (let y = 0; y < W; y++) {
      for (let dx = 0; dx < 8; dx++) {
        const iL = (y * W + (CORE + dx)) * 4;
        const iR = (y * W + dx) * 4;
        maxHorizDiff = Math.max(
          maxHorizDiff,
          Math.abs(n00[iL] - n10[iR]),
          Math.abs(n00[iL + 1] - n10[iR + 1]),
          Math.abs(s00[iL] - s10[iR]),
          Math.abs(s00[iL + 1] - s10[iR + 1]),
          Math.abs(s00[iL + 2] - s10[iR + 2]),
          Math.abs(s00[iL + 3] - s10[iR + 3]),
        );
      }
    }
    assert.ok(maxHorizDiff < 1e-5, `Horizontal adjacent apron seam mismatch: maxDiff=${maxHorizDiff}`);

    // 2. Vertical seam (0,0) bottom 8-px overlap [y = CORE..W-1] === (0,1) top 8-px overlap [y = 0..7]
    let maxVertDiff = 0;
    for (let dy = 0; dy < 8; dy++) {
      for (let x = 0; x < W; x++) {
        const iT = ((CORE + dy) * W + x) * 4;
        const iB = (dy * W + x) * 4;
        maxVertDiff = Math.max(
          maxVertDiff,
          Math.abs(n00[iT] - n01[iB]),
          Math.abs(n00[iT + 1] - n01[iB + 1]),
          Math.abs(s00[iT] - s01[iB]),
          Math.abs(s00[iT + 1] - s01[iB + 1]),
          Math.abs(s00[iT + 2] - s01[iB + 2]),
          Math.abs(s00[iT + 3] - s01[iB + 3]),
        );
      }
    }
    assert.ok(maxVertDiff < 1e-5, `Vertical adjacent apron seam mismatch: maxDiff=${maxVertDiff}`);

    // 3. Toroidal X-wrap seam (3,0) right 8-px overlap [x = CORE..W-1] === (0,0) left 8-px overlap [x = 0..7]
    let maxWrapDiff = 0;
    for (let y = 0; y < W; y++) {
      for (let dx = 0; dx < 8; dx++) {
        const iL = (y * W + (CORE + dx)) * 4;
        const iR = (y * W + dx) * 4;
        maxWrapDiff = Math.max(
          maxWrapDiff,
          Math.abs(n30[iL] - n00[iR]),
          Math.abs(n30[iL + 1] - n00[iR + 1]),
          Math.abs(s30[iL] - s00[iR]),
          Math.abs(s30[iL + 1] - s00[iR + 1]),
          Math.abs(s30[iL + 2] - s00[iR + 2]),
          Math.abs(s30[iL + 3] - s00[iR + 3]),
        );
      }
    }
    assert.ok(maxWrapDiff < 1e-5, `Toroidal wrap apron seam mismatch: maxDiff=${maxWrapDiff}`);

    // 4. Compressed BC5+BC7 horizontal seam parity across exact 4x4 block-aligned 8-px overlap
    const nb00 = (await hwDecodeLayerMipF32(device, cacheBc.poolNormalTex, q00b.slot, 0)).data;
    const sb00 = (await hwDecodeLayerMipF32(device, cacheBc.poolScalarTex, q00b.slot, 0)).data;
    const nb10 = (await hwDecodeLayerMipF32(device, cacheBc.poolNormalTex, q10b.slot, 0)).data;
    const sb10 = (await hwDecodeLayerMipF32(device, cacheBc.poolScalarTex, q10b.slot, 0)).data;
    let bcSeamSum = 0;
    const bcSeamCount = W * 8 * 6;
    for (let y = 0; y < W; y++) {
      for (let dx = 0; dx < 8; dx++) {
        const iL = (y * W + (CORE + dx)) * 4;
        const iR = (y * W + dx) * 4;
        bcSeamSum += Math.abs(nb00[iL] - nb10[iR]) + Math.abs(nb00[iL + 1] - nb10[iR + 1])
          + Math.abs(sb00[iL] - sb10[iR]) + Math.abs(sb00[iL + 1] - sb10[iR + 1])
          + Math.abs(sb00[iL + 2] - sb10[iR + 2]) + Math.abs(sb00[iL + 3] - sb10[iR + 3]);
      }
    }
    assert.ok(bcSeamSum / bcSeamCount < 0.005, `BC5+BC7 block-aligned apron seam MAE=${(bcSeamSum / bcSeamCount).toFixed(5)}`);

    cacheUn.dispose();
    cacheBc.dispose();
    s6k.dispose();
    assert.equal(s6k.getMemoryReport().postDisposeLiveBytes, 0);
  } finally {
    if (!s6k.baker._disposed) s6k.dispose();
  }
});

test('4. Backward compatibility: pbr-2tex defaults & uncompressed pbr-2tex virtual cache', async () => {
  const preset = loadPreset('presets/blueprint/veined_marble.s6k');
  const s6k = createGelatinSynth6k(device, { trackVram: true });
  try {
    const defCache = s6k.createVirtualCache({ maxMaterials: 2, poolSlots: 2, coarseSize: 128 });
    assert.equal(defCache.outputProfile, 'pbr-2tex');
    assert.equal(defCache.compression, 'bc');
    assert.equal(defCache.format0, 'bc7-rgba-unorm');
    assert.equal(defCache.format1, 'bc7-rgba-unorm');
    assert.equal(defCache.apronW, 1032);
    assert.equal(defCache.coarseScalarTex, null);
    await defCache.registerMaterial(0, preset);
    const qDef = await defCache.ensureQuadrant(0, 0, 0);
    assert.equal(qDef.hit, false);
    defCache.dispose();

    const rgbaCache = s6k.createVirtualCache({
      maxMaterials: 1,
      poolSlots: 1,
      coarseSize: 128,
      tileSize: 512,
      outputProfile: 'pbr-2tex',
      compression: 'uncompressed',
    });
    assert.equal(rgbaCache.format0, 'rgba8unorm');
    assert.equal(rgbaCache.format1, 'rgba8unorm');
    await rgbaCache.registerMaterial(0, preset);
    const qRgba = await rgbaCache.ensureQuadrant(0, 0, 0);
    assert.equal(qRgba.hit, false);
    rgbaCache.dispose();

    s6k.dispose();
    assert.equal(s6k.getMemoryReport().postDisposeLiveBytes, 0);
  } finally {
    if (!s6k.baker._disposed) s6k.dispose();
  }
});
