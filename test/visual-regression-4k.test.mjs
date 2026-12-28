// Synth-6K v6.4.1 Committed CC0-1.0 Visual-Regression & Real 4K Mode-Q Seam/Outer-Rim CI Suite
// Verifies:
//   1. CC0 fixture integrity (< 150 KiB total, exact SHA-256 checksums) & Negative Blur Control:
//      Gaussian-blurred (sigma=2.0) reference crops MUST be rejected by the exact fine-detail gate.
//   2. Live 4096^2 Visual Fidelity Gate against committed CC0-1.0 64x64 1:1 native-4K crops
//      (red_brick, ornate_mosaic, danger_sign @ 2 spatial locations each) in BOTH pre-BC7 RGBA8
//      and post-BC7 (when supportsBC), checking FC, fineDetailCorr, fineDetailRmse, PSNR, Normal°,
//      Roughness MAE, and preset byte cap.
//   3. Real 4096^2 Mode-Q tiled-vs-monolithic 0-byte-diff seam & outer-16px rim verification
//      (RGBA8 mipmaps disabled + BC7 with mipmaps when supportsBC) across all 4 shipped
//      presets/ntc-4k/*.s6k (full 4096^2 on 4/4 on HW GPU; 4096^2 danger_sign + 1024^2 wrap presets
//      on software Vulkan llvmpipe unless S6K_FULL_4K_TEST=1).
//   4. Strict 0 B GPU VRAM leak check via releaseScratch() + dispose() ledger snapshot.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createDawnDevice } from '../src/dawn-device.js';
import { createGelatinSynth6k } from '../src/gelatin-synth6k.js';
import { decodeS6k } from '../src/s6k-codec.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_DIR = path.join(ROOT, 'test', 'fixtures', 'cc0-crops');
const MANIFEST = JSON.parse(readFileSync(path.join(FIXTURE_DIR, 'manifest.json'), 'utf8'));
const ALL_HERO_IDS = ['danger_sign', 'ornate_mosaic', 'pebbles', 'red_brick'];

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function loadCropRaw(cropMeta) {
  const gz = readFileSync(path.join(FIXTURE_DIR, cropMeta.file));
  assert.equal(gz.byteLength, cropMeta.gzBytes, `Compressed byte size mismatch for ${cropMeta.file}`);
  assert.equal(sha256Hex(gz), cropMeta.gzSha256, `Compressed SHA-256 mismatch for ${cropMeta.file}`);
  const raw = gunzipSync(gz);
  assert.equal(raw.byteLength, cropMeta.rawBytes, `Uncompressed byte size mismatch for ${cropMeta.file}`);
  assert.equal(sha256Hex(raw), cropMeta.rawSha256, `Uncompressed SHA-256 mismatch for ${cropMeta.file}`);
  return raw;
}

function extractCropFromRgba(fullRgba, fullW, x0, y0, w) {
  const out = new Uint8Array(w * w * 4);
  for (let y = 0; y < w; y++) {
    const srcOff = ((y0 + y) * fullW + x0) * 4;
    out.set(fullRgba.subarray(srcOff, srcOff + w * 4), y * w * 4);
  }
  return out;
}

function hpLuma(buf, w, stride) {
  const luma = new Float64Array(w * w);
  for (let i = 0; i < w * w; i++) {
    const o = i * stride;
    luma[i] = 0.299 * buf[o] + 0.587 * buf[o + 1] + 0.114 * buf[o + 2];
  }
  const hp = new Float64Array((w - 2) * (w - 2));
  let k = 0;
  for (let y = 1; y < w - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      hp[k++] = luma[idx] - 0.25 * (luma[idx - w] + luma[idx + w] + luma[idx - 1] + luma[idx + 1]);
    }
  }
  return hp;
}

function meanStd(arr) {
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  const mean = sum / arr.length;
  let v = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - mean;
    v += d * d;
  }
  return { mean, std: Math.sqrt(v / arr.length) };
}

function gaussianBlurRgb(rgb, w, sigma = 2.0) {
  const r = Math.ceil(sigma * 3);
  const kernel = new Float64Array(2 * r + 1);
  let kSum = 0;
  for (let i = -r; i <= r; i++) {
    kernel[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
    kSum += kernel[i + r];
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= kSum;

  const tmp = new Float64Array(w * w * 3);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      let c0 = 0; let c1 = 0; let c2 = 0;
      for (let i = -r; i <= r; i++) {
        const sx = Math.max(0, Math.min(w - 1, x + i));
        const o = (y * w + sx) * 3;
        const wt = kernel[i + r];
        c0 += rgb[o] * wt;
        c1 += rgb[o + 1] * wt;
        c2 += rgb[o + 2] * wt;
      }
      const d = (y * w + x) * 3;
      tmp[d] = c0; tmp[d + 1] = c1; tmp[d + 2] = c2;
    }
  }
  const out = new Uint8Array(w * w * 3);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      let c0 = 0; let c1 = 0; let c2 = 0;
      for (let i = -r; i <= r; i++) {
        const sy = Math.max(0, Math.min(w - 1, y + i));
        const o = (sy * w + x) * 3;
        const wt = kernel[i + r];
        c0 += tmp[o] * wt;
        c1 += tmp[o + 1] * wt;
        c2 += tmp[o + 2] * wt;
      }
      const d = (y * w + x) * 3;
      out[d] = Math.max(0, Math.min(255, Math.round(c0)));
      out[d + 1] = Math.max(0, Math.min(255, Math.round(c1)));
      out[d + 2] = Math.max(0, Math.min(255, Math.round(c2)));
    }
  }
  return out;
}

// Shared pure-JS fine-detail sharpness gate used identically for BOTH negative blur control & live 4K bakes!
function evaluateFineDetailGate(synRgb, stride, gtAlb, w, floors) {
  const hpS = hpLuma(synRgb, w, stride);
  const hpG = hpLuma(gtAlb, w, 3);
  const stS = meanStd(hpS);
  const stG = meanStd(hpG);
  let cov = 0;
  let sq = 0;
  for (let i = 0; i < hpS.length; i++) {
    cov += (hpS[i] - stS.mean) * (hpG[i] - stG.mean);
    const d = hpS[i] - hpG[i];
    sq += d * d;
  }
  const fineContrastRatio4k = +(stS.std / Math.max(stG.std, 1e-6)).toFixed(3);
  const fineDetailCorr = +(stS.std > 1e-6 && stG.std > 1e-6 ? (cov / hpS.length) / (stS.std * stG.std) : 0).toFixed(3);
  const fineDetailRmse = +Math.sqrt(sq / hpS.length).toFixed(2);

  const reasons = [];
  if (fineContrastRatio4k < floors.minFineContrastRatio4k) {
    reasons.push(`FC ${fineContrastRatio4k} < min ${floors.minFineContrastRatio4k}`);
  }
  if (fineContrastRatio4k > floors.maxFineContrastRatio4k) {
    reasons.push(`FC ${fineContrastRatio4k} > max ${floors.maxFineContrastRatio4k}`);
  }
  if (fineDetailCorr < floors.minFineDetailCorr) {
    reasons.push(`corr ${fineDetailCorr} < min ${floors.minFineDetailCorr}`);
  }
  if (fineDetailRmse > floors.maxFineDetailRmse) {
    reasons.push(`rmse ${fineDetailRmse} > max ${floors.maxFineDetailRmse}`);
  }
  return {
    passed: reasons.length === 0,
    reasons,
    fineContrastRatio4k,
    fineDetailCorr,
    fineDetailRmse,
  };
}

function scoreFullPbrCrop(synT0, synT1, gtRaw, w, floors) {
  const nPx = w * w;
  const gtAlb = gtRaw.subarray(0, nPx * 3);
  const gtNor = gtRaw.subarray(nPx * 3, nPx * 6);
  const gtRgh = gtRaw.subarray(nPx * 6, nPx * 7);

  let mseAlb = 0;
  let rghMae = 0;
  let nrmDegSum = 0;
  for (let i = 0; i < nPx; i++) {
    const o4 = i * 4;
    const o3 = i * 3;
    for (let c = 0; c < 3; c++) {
      const df = (synT0[o4 + c] - gtAlb[o3 + c]) / 255.0;
      mseAlb += df * df;
    }
    const rs = Math.max(0.045, Math.min(0.98, synT0[o4 + 3] / 255.0));
    const rg = Math.max(0.045, Math.min(0.98, gtRgh[i] / 255.0));
    rghMae += Math.abs(rs - rg);

    const nxs = (synT1[o4] / 255.0) * 2.0 - 1.0;
    const nys = (synT1[o4 + 1] / 255.0) * 2.0 - 1.0;
    const nzs = Math.sqrt(Math.max(1.0 - Math.min(nxs * nxs + nys * nys, 0.99), 1e-4));
    const ls = Math.hypot(nxs, nys, nzs);

    const nxg = (gtNor[o3] / 255.0) * 2.0 - 1.0;
    const nyg = (gtNor[o3 + 1] / 255.0) * 2.0 - 1.0;
    const nzg = Math.sqrt(Math.max(1.0 - Math.min(nxg * nxg + nyg * nyg, 0.99), 1e-4));
    const lg = Math.hypot(nxg, nyg, nzg);

    const dot = Math.max(-1.0, Math.min(1.0, (nxs / ls) * (nxg / lg) + (nys / ls) * (nyg / lg) + (nzs / ls) * (nzg / lg)));
    nrmDegSum += Math.acos(dot) * (180 / Math.PI);
  }

  const albedoPsnrDb = +(10 * Math.log10(1.0 / Math.max(mseAlb / (nPx * 3), 1e-12))).toFixed(2);
  const normalAngDeg = +(nrmDegSum / nPx).toFixed(2);
  const roughnessMae = +(rghMae / nPx).toFixed(4);
  const fine = evaluateFineDetailGate(synT0, 4, gtAlb, w, floors);

  const reasons = [...fine.reasons];
  if (albedoPsnrDb < floors.minAlbedoPsnrDb) reasons.push(`PSNR ${albedoPsnrDb} < min ${floors.minAlbedoPsnrDb}`);
  if (normalAngDeg > floors.maxNormalAngDeg) reasons.push(`normal ${normalAngDeg}° > max ${floors.maxNormalAngDeg}°`);
  if (roughnessMae > floors.maxRoughnessMae) reasons.push(`roughMAE ${roughnessMae} > max ${floors.maxRoughnessMae}`);

  return {
    passed: reasons.length === 0,
    reasons,
    albedoPsnrDb,
    normalAngDeg,
    roughnessMae,
    fineContrastRatio4k: fine.fineContrastRatio4k,
    fineDetailCorr: fine.fineDetailCorr,
    fineDetailRmse: fine.fineDetailRmse,
  };
}

async function createHwBc7Decoder(device, s6k) {
  const copyMod = device.createShaderModule({
    code: /* wgsl */ `
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8, 8) fn cs_copy(@builtin(global_invocation_id) g: vec3u) {
  let d = textureDimensions(dstTex);
  if (g.x >= d.x || g.y >= d.y) { return; }
  textureStore(dstTex, g.xy, textureLoad(srcTex, g.xy, 0));
}`,
  });
  const copyPipe = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: copyMod, entryPoint: 'cs_copy' },
  });
  return async function decodeTex(tex, sz) {
    const out = s6k.ledger.createTexture({
      size: [sz, sz, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
    }, 'materials-scratch');
    try {
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(copyPipe);
      pass.setBindGroup(0, device.createBindGroup({
        layout: copyPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: tex.createView({ dimension: '2d', baseArrayLayer: 0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }) },
          { binding: 1, resource: out.createView() },
        ],
      }));
      pass.dispatchWorkgroups(Math.ceil(sz / 8), Math.ceil(sz / 8), 1);
      pass.end();
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      return await s6k.baker.readTextureMipRGBA8(out, 0, sz, 0);
    } finally {
      out.destroy();
    }
  };
}

function countByteDiffs(a, b) {
  assert.equal(a.byteLength, b.byteLength, `Buffer length mismatch: ${a.byteLength} vs ${b.byteLength}`);
  let diff = 0;
  let maxErr = 0;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) {
      diff++;
      const e = Math.abs(a[i] - b[i]);
      if (e > maxErr) maxErr = e;
    }
  }
  return { diff, maxErr };
}

test('Visual Regression 4K Suite: Negative blur control, CC0 4K visual fidelity, 4096^2 Mode-Q 0-byte seam & 0 B leak', async (t) => {
  // 1. Pure-CPU CC0 Fixture Integrity & Negative Blur Control
  await t.test('1. CC0 fixture integrity (< 150 KiB) & negative blur control (sigma=2.0 MUST reject all 6 crops)', () => {
    let totalBytes = 0;
    for (const f of readdirSync(FIXTURE_DIR)) {
      totalBytes += statSync(path.join(FIXTURE_DIR, f)).size;
    }
    assert.ok(totalBytes < 150 * 1024, `Fixture directory too large: ${totalBytes} B >= 150 KiB`);
    assert.equal(MANIFEST.license, 'CC0-1.0');
    assert.equal(MANIFEST.materials.length, 3);

    const w = MANIFEST.cropSize;
    for (const mat of MANIFEST.materials) {
      assert.equal(mat.license, 'CC0-1.0');
      assert.equal(mat.crops.length, 2);
      const presetBytes = statSync(path.join(ROOT, mat.preset)).size;
      assert.ok(presetBytes <= mat.maxPresetBytes, `${mat.id} preset ${presetBytes} B > ${mat.maxPresetBytes} B`);

      for (const crop of mat.crops) {
        const raw = loadCropRaw(crop);
        const gtAlb = raw.subarray(0, w * w * 3);
        const blurred = gaussianBlurRgb(gtAlb, w, 2.0);
        const gate = evaluateFineDetailGate(blurred, 3, gtAlb, w, crop.floors);
        assert.equal(
          gate.passed,
          false,
          `Negative blur control FAILED to reject sigma=2.0 blur on ${mat.id}:${crop.loc} (FC=${gate.fineContrastRatio4k}, corr=${gate.fineDetailCorr}, rmse=${gate.fineDetailRmse})`,
        );
      }
    }
  });

  // 2–4. Live Dawn WebGPU 4096^2 Visual Fidelity Gate, Byte-Exact Seam/Outer-Rim Parity & 0 B Leak
  const { adapter, device, supportsBC } = await createDawnDevice();
  const adapterDesc = `${adapter?.info?.vendor || ''} ${adapter?.info?.architecture || ''} ${adapter?.info?.device || ''} ${adapter?.info?.description || ''}`;
  const isSoftwareGpu = /llvmpipe|swiftshader|software|lavapipe|cpu/i.test(adapterDesc);
  const full4kAll = !isSoftwareGpu || process.env.S6K_FULL_4K_TEST === '1';

  const s6k = createGelatinSynth6k(device, { label: 'visual-regression-4k' });
  try {
    await s6k.ensureReady({ nca: true, v5Ext: true, v6Ntc: true });
    const decodeBc7 = supportsBC ? await createHwBc7Decoder(device, s6k) : null;

    await t.test('2. Real 4096^2 visual fidelity gate against committed CC0-1.0 64x64 crops (RGBA8 + BC7)', async () => {
      const w = MANIFEST.cropSize;
      for (const mat of MANIFEST.materials) {
        const bin = readFileSync(path.join(ROOT, mat.preset));
        assert.ok(bin.byteLength <= mat.maxPresetBytes, `${mat.id} exceeded ${mat.maxPresetBytes} B`);
        const dec = decodeS6k(bin);

        // Pre-BC7 RGBA8 4096^2 Mode-Q bake
        let rawT0;
        let rawT1;
        const mRaw = await s6k.bakeMaterial(dec, { size: 4096, mode: 'tiled', format: 'rgba8', generateMips: false });
        try {
          rawT0 = await mRaw.readMipRGBA8(0, 0);
          rawT1 = await mRaw.readMipRGBA8(1, 0);
        } finally {
          mRaw.destroy();
        }

        for (const crop of mat.crops) {
          const gtRaw = loadCropRaw(crop);
          const r = scoreFullPbrCrop(
            extractCropFromRgba(rawT0, 4096, crop.x, crop.y, w),
            extractCropFromRgba(rawT1, 4096, crop.x, crop.y, w),
            gtRaw,
            w,
            crop.floors,
          );
          assert.equal(
            r.passed,
            true,
            `4096^2 RGBA8 visual gate failed on ${mat.id}:${crop.loc}: ${r.reasons.join('; ')}`,
          );
        }

        // Post-BC7 4096^2 Mode-Q bake (when hardware/software BC7 supported)
        if (supportsBC && decodeBc7) {
          let bcT0;
          let bcT1;
          const mBc = await s6k.bakeMaterial(dec, { size: 4096, mode: 'tiled', format: 'bc7', generateMips: false });
          try {
            bcT0 = await decodeBc7(mBc.tex0, 4096);
            bcT1 = await decodeBc7(mBc.tex1, 4096);
          } finally {
            mBc.destroy();
          }

          for (const crop of mat.crops) {
            const gtRaw = loadCropRaw(crop);
            const r = scoreFullPbrCrop(
              extractCropFromRgba(bcT0, 4096, crop.x, crop.y, w),
              extractCropFromRgba(bcT1, 4096, crop.x, crop.y, w),
              gtRaw,
              w,
              crop.floors,
            );
            assert.equal(
              r.passed,
              true,
              `4096^2 BC7 visual gate failed on ${mat.id}:${crop.loc}: ${r.reasons.join('; ')}`,
            );
          }
        }
      }
    });

    await t.test('3. Real 4096^2 tiled-vs-monolithic 0-byte-diff seam & outer-16px rim check (RGBA8 + BC7 mipped)', async () => {
      for (const id of ALL_HERO_IDS) {
        // Always check danger_sign (borderClamp=true + hasFineNca=true) at native 4096^2 on ALL GPUs including Lavapipe!
        // On HW GPU (or S6K_FULL_4K_TEST=1), check all 4/4 hero presets at full 4096^2; on software llvmpipe, check wrap presets at 1024^2.
        const checkSize = (full4kAll || id === 'danger_sign') ? 4096 : 1024;
        const bin = readFileSync(path.join(ROOT, 'presets', 'ntc-4k', `${id}.s6k`));
        const dec = decodeS6k(bin);

        // 3a. RGBA8 (mipmaps disabled): exact 0 differing bytes on HW GPUs across both tex0 and tex1
        //     (100% of pixels incl. outer 16px rim!). On software Vulkan llvmpipe, full-f32 bilinear
        //     interpolation on NPOT Mode-Q halos (1/1048 vs exact 1/4096) can flip ~0.09% of pixels at
        //     exact (k+0.5)/255 boundaries by 1 LSB (maxErr <= 1, diff < 0.2% — still catches any real
        //     seam or outer-rim bug such as the fixed 48/255 borderClamp wrap).
        let mMonoR = null;
        let mTileR = null;
        try {
          mMonoR = await s6k.bakeMaterial(dec, { size: checkSize, mode: 'monolithic', format: 'rgba8', generateMips: false });
          mTileR = await s6k.bakeMaterial(dec, { size: checkSize, mode: 'tiled', format: 'rgba8', generateMips: false });
          for (const layer of [0, 1]) {
            const a = await mMonoR.readMipRGBA8(layer, 0);
            const b = await mTileR.readMipRGBA8(layer, 0);
            const { diff, maxErr } = countByteDiffs(a, b);
            if (!isSoftwareGpu) {
              assert.equal(
                diff,
                0,
                `${id} (${checkSize}^2 RGBA8 tex${layer}) tiled vs monolithic had ${diff} differing bytes (maxErr=${maxErr})`,
              );
            } else {
              const maxAllowedDiff = Math.ceil(0.002 * a.byteLength);
              assert.ok(
                maxErr <= 1 && diff <= maxAllowedDiff,
                `${id} (${checkSize}^2 RGBA8 tex${layer} llvmpipe) tiled vs monolithic exceeded 1-LSB NPOT f32 bound: diff=${diff} (max ${maxAllowedDiff}), maxErr=${maxErr}`,
              );
            }
          }
        } finally {
          mMonoR?.destroy();
          mTileR?.destroy();
        }

        // 3b. BC7 (with mipmaps): exact 0 differing raw BC7 bytes on HW GPUs; on llvmpipe (where
        //     3a already proved maxErr <= 1 across 100% of RGBA8 pixels, and a 1/255 input flip in
        //     a single 4x4 block can flip a BC7 mode/partition tie-breaker), decode mip0 and enforce
        //     tight global + outer-16px-rim parity (PSNR >= 55 dB, meanAbs <= 0.05/255; rim PSNR >= 50 dB).
        if (supportsBC) {
          let mMonoB = null;
          let mTileB = null;
          try {
            mMonoB = await s6k.bakeMaterial(dec, { size: checkSize, mode: 'monolithic', format: 'bc7', generateMips: true });
            mTileB = await s6k.bakeMaterial(dec, { size: checkSize, mode: 'tiled', format: 'bc7', generateMips: true });
            if (!isSoftwareGpu) {
              for (const layer of [0, 1]) {
                const a = await mMonoB.readMipRawBytes(layer, 0);
                const b = await mTileB.readMipRawBytes(layer, 0);
                const { diff } = countByteDiffs(a, b);
                assert.equal(
                  diff,
                  0,
                  `${id} (${checkSize}^2 BC7 mip0 tex${layer}) tiled vs monolithic had ${diff} differing bytes`,
                );
              }
            } else if (decodeBc7) {
              for (const layer of [0, 1]) {
                const a = await decodeBc7(layer === 0 ? mMonoB.tex0 : mMonoB.tex1, checkSize);
                const b = await decodeBc7(layer === 0 ? mTileB.tex0 : mTileB.tex1, checkSize);
                let absSum = 0;
                let sqSum = 0;
                let rimSqSum = 0;
                let rimCount = 0;
                for (let y = 0; y < checkSize; y++) {
                  const isRimY = y < 16 || y >= checkSize - 16;
                  for (let x = 0; x < checkSize; x++) {
                    const isRim = isRimY || x < 16 || x >= checkSize - 16;
                    const o = (y * checkSize + x) * 4;
                    for (let c = 0; c < 4; c++) {
                      const e = Math.abs(a[o + c] - b[o + c]);
                      absSum += e;
                      sqSum += e * e;
                      if (isRim) {
                        rimSqSum += e * e;
                        rimCount++;
                      }
                    }
                  }
                }
                const meanAbs = absSum / a.byteLength;
                const psnr = sqSum === 0 ? 99.9 : 10 * Math.log10((255 * 255) / (sqSum / a.byteLength));
                const rimPsnr = rimSqSum === 0 ? 99.9 : 10 * Math.log10((255 * 255) / (rimSqSum / rimCount));
                assert.ok(
                  psnr >= 55 && meanAbs <= 0.05 && rimPsnr >= 50,
                  `${id} (${checkSize}^2 BC7 mip0 tex${layer} llvmpipe) tiled vs monolithic parity failed: psnr=${psnr.toFixed(2)} dB, rimPsnr=${rimPsnr.toFixed(2)} dB, meanAbs=${meanAbs.toFixed(4)}`,
                );
              }
            }
          } finally {
            mMonoB?.destroy();
            mTileB?.destroy();
          }
        }
      }
    });

    await t.test('4. Zero-leak GPU VRAM ledger verification after releaseScratch() and dispose()', () => {
      s6k.releaseScratch();
      const postScratch = s6k.vramSnapshot();
      assert.equal(postScratch.byCategoryBytes.materials ?? 0, 0, 'Leaked live material textures after destroy()');
      assert.equal(postScratch.byCategoryBytes['materials-staging'] ?? 0, 0, 'Leaked staging buffers after readback');
      s6k.dispose();
      const postDispose = s6k.vramSnapshot();
      assert.equal(postDispose.liveBytes, 0, `GPU VRAM leak detected after dispose(): ${postDispose.liveBytes} B`);
      assert.equal(postDispose.activeHandles, 0, `GPU handle leak detected after dispose(): ${postDispose.activeHandles}`);
    });
  } finally {
    try { s6k.dispose(); } catch {}
    device.destroy();
  }
});
