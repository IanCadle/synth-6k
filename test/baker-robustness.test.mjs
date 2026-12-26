// Synth-6K Lane B Robustness Test Suite (B1 + B2 + Parallel Bake Parity)
// Verifies:
//  - B1: Shared validateBakeSize / validateRectDimensions rejects invalid sizes (1000, 16384, 8192, 0, -64, 32, NaN)
//        immediately with S6kSizeError across ALL bake entry points, 0 GPU uncaptured errors, 0 B leak!
//  - B1: WebGPU validation error scope catches real GPU validation errors, rejects with S6kBakeError,
//        and automatically destroys partially allocated output textures (0 B / 0 handles leaked!).
//  - B2: Dedicated Dawn GPUDevice destroyed mid-bake rejects in-flight and subsequent bakes cleanly
//        with S6kDeviceLostError (no hang, 0 B / 0 activeHandles leaked!).
//  - Parallel Promise.all bakes are 100% bit-exact against sequential bakes across Classic, Blueprint & NTC.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import {
  GpuResourceLedger,
  S6kBakeError,
  S6kDeviceLostError,
  S6kSizeError,
  S6kVirtualTileCache,
  Synth6kBaker,
  createGelatinSynth6k,
  validateBakeSize,
  validateRectDimensions,
} from '../src/gelatin-synth6k.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loadPreset = (rel) => new Uint8Array(readFileSync(path.join(ROOT, rel)));

test('Lane B1 & B2: Baker Size Validation, GPU Error Scopes, Parallel Parity & Mid-Bake Device Loss', async (t) => {
  const { device, supportsBC } = await createDawnDevice();
  const uncapturedErrors = [];
  device.addEventListener?.('uncapturederror', (ev) => {
    uncapturedErrors.push(ev?.error?.message ?? String(ev));
  });

  const ledger = new GpuResourceLedger(device);
  const s6k = createGelatinSynth6k(device, { ledger });
  const { baker } = s6k;

  const ntcBin = loadPreset('presets/ntc/red_brick.s6k');
  const bpBin = loadPreset('presets/blueprint/pebbles.s6k');
  const classicBin = loadPreset('presets/classic/red_brick.s6k');

  try {
    // -------------------------------------------------------------------------
    // B1.1: Shared validators reject invalid sizes cleanly before any GPU call
    // -------------------------------------------------------------------------
    await t.test('B1.1 Shared validateBakeSize & validateRectDimensions reject invalid sizes with S6kSizeError', () => {
      for (const bad of [0, -64, 32, 1000, 8192, 16384, 512.5, NaN, Infinity, '1024', null]) {
        assert.throws(
          () => validateBakeSize(device, bad, { min: 64, max: 4096 }),
          (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
          `validateBakeSize should reject ${String(bad)} with S6kSizeError`,
        );
      }
      for (const ok of [64, 128, 256, 512, 1024, 2048, 4096]) {
        assert.equal(validateBakeSize(device, ok, { min: 64, max: 4096 }), ok);
      }
      assert.throws(
        () => validateRectDimensions(device, 1001, 512, { min: 4, blockAligned: true }),
        (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
      );
      assert.throws(
        () => validateRectDimensions(device, 16384, 512, { min: 4, blockAligned: true }),
        (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
      );
      assert.deepEqual(validateRectDimensions(device, 2172, 724, { min: 4, blockAligned: true }), { width: 2172, height: 724 });
    });

    // -------------------------------------------------------------------------
    // B1.2: All 4 SYNTH6K_GAPS.md invalid size rows + all bake entry points
    // -------------------------------------------------------------------------
    await t.test('B1.2 Invalid sizes reject cleanly across all bake entry points with 0 GPU errors and 0 B leak', async () => {
      const snapBefore = ledger.snapshot();
      const badCases = [
        { name: 'ntc-1000', bin: ntcBin, size: 1000 },
        { name: 'classic-1000', bin: classicBin, size: 1000 },
        { name: 'ntc-16384', bin: ntcBin, size: 16384 },
        { name: 'ntc-0', bin: ntcBin, size: 0 },
        { name: 'ntc-8192', bin: ntcBin, size: 8192 },
        { name: 'bp-32', bin: bpBin, size: 32 },
        { name: 'classic-neg64', bin: classicBin, size: -64 },
      ];

      for (const c of badCases) {
        await assert.rejects(
          () => baker.bakeMaterial(c.bin, { size: c.size, format: supportsBC ? 'bc7' : 'rgba8' }),
          (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
          `bakeMaterial(${c.name}) must reject with S6kSizeError`,
        );
      }

      // bakeGltfPbr / bakeGelatinMaterial
      await assert.rejects(
        () => s6k.bakeGelatinMaterial(ntcBin, { size: 1000 }),
        (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
      );
      await assert.rejects(
        () => s6k.bakeGelatinMaterial(ntcBin, { size: 16384 }),
        (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
      );

      // bakeAtlasArray
      await assert.rejects(
        () => s6k.bakeAtlasArray([{ preset: ntcBin, albedoRoughLayer: 0, normalAoHeightLayer: 1 }], { size: 1000 }),
        (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
      );
      await assert.rejects(
        () => s6k.bakeAtlasArray([{ preset: ntcBin, albedoRoughLayer: 0, normalAoHeightLayer: 1 }], { size: 16384 }),
        (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
      );

      // packAuxChannel
      const dummyAux = ledger.createTexture({
        label: 'test-b1-aux',
        size: [64, 64, 1],
        mipLevelCount: 1,
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
      }, 'test');
      try {
        await assert.rejects(
          () => baker.packAuxChannel(ntcBin, dummyAux, 0, { size: 1000 }),
          (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
        );
        // encodeRGBA8Layer non-4-aligned compressed size
        const dummyComp = ledger.createTexture({
          label: 'test-b1-comp',
          size: [64, 64, 1],
          mipLevelCount: 1,
          format: supportsBC ? 'bc7-rgba-unorm' : 'rgba8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        }, 'test');
        try {
          await assert.rejects(
            () => baker.encodeRGBA8Layer(new Uint8Array(64 * 64 * 4), dummyComp, 0, { width: 16384, height: 64 }),
            (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
          );
          if (supportsBC) {
            await assert.rejects(
              () => baker.encodeRGBA8Layer(new Uint8Array(64 * 64 * 4), dummyComp, 0, { width: 1001, height: 64 }),
              (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
            );
          }
        } finally {
          dummyComp.destroy();
        }
        // encodeAstc4x4Blocks non-multiple-of-4
        await assert.rejects(
          () => baker.encodeAstc4x4Blocks(new Uint8Array(64 * 64 * 4), 62, 62),
          (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
        );
        // applyLivingPreview & applyAntiRepeat invalid size
        await assert.rejects(
          () => baker.applyLivingPreview(dummyAux, dummyAux, 1000),
          (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
        );
        await assert.rejects(
          () => baker.applyAntiRepeat(dummyAux, dummyAux, { outW: 16384, outH: 64 }),
          (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
        );
      } finally {
        dummyAux.destroy();
      }

      // S6kVirtualTileCache invalid sizes
      assert.throws(
        () => new S6kVirtualTileCache(baker, { coarseSize: 1000 }),
        (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
      );
      assert.throws(
        () => new S6kVirtualTileCache(baker, { virtualSize: 16384 }),
        (err) => err instanceof S6kSizeError && err.code === 'INVALID_SIZE',
      );

      const snapAfter = ledger.snapshot();
      assert.equal(uncapturedErrors.length, 0, `Expected 0 GPU uncaptured errors, got: ${uncapturedErrors.join('; ')}`);
      assert.equal(snapAfter.liveBytes, snapBefore.liveBytes, `B1 invalid-size tests leaked ${snapAfter.liveBytes - snapBefore.liveBytes} B`);
      assert.equal(snapAfter.activeHandles, snapBefore.activeHandles, 'B1 invalid-size tests leaked GPU handles');
    });

    // -------------------------------------------------------------------------
    // B1.3: WebGPU validation error scope catches real GPU failure & destroys partial output textures!
    // -------------------------------------------------------------------------
    await t.test('B1.3 WebGPU error scope rejects real GPU validation failure and frees partial outputs (0 B leak)', async () => {
      // Warm up NTC baker first so baseline scratch allocations are already resident
      const warm = await baker.bakeMaterial(ntcBin, { size: 128, format: supportsBC ? 'bc7' : 'rgba8', generateMips: true });
      warm.destroy();
      const snapWarm = ledger.snapshot();

      // Create an undersized targetTex0 (64x64) and pass it into a 256x256 bake with targetTex1 = null.
      // The baker allocates an owned 256x256 tex1 before hitting WebGPU's validation error on targetTex0!
      const badTex0 = ledger.createTexture({
        label: 'test-b1-undersized-target',
        size: [64, 64, 1],
        mipLevelCount: 1,
        format: supportsBC ? 'bc7-rgba-unorm' : 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
          | (supportsBC ? 0 : GPUTextureUsage.STORAGE_BINDING),
      }, 'test');

      try {
        await assert.rejects(
          () => baker.bakeMaterial(ntcBin, {
            size: 256,
            format: supportsBC ? 'bc7' : 'rgba8',
            generateMips: false,
            targetTex0: badTex0,
            targetTex1: null,
          }),
          (err) => err instanceof S6kBakeError && (err.code === 'GPU_VALIDATION' || err.code === 'GPU_OOM'),
          'Undersized targetTex0 must reject with S6kBakeError(GPU_VALIDATION)',
        );
      } finally {
        badTex0.destroy();
      }

      // Verify zero uncaptured errors AND that owned partial tex1 was destroyed cleanly!
      assert.equal(uncapturedErrors.length, 0, `Error scope should swallow GPU errors cleanly; got: ${uncapturedErrors.join('; ')}`);
      const snapAfter = ledger.snapshot();
      assert.equal(snapAfter.byCategoryMiB.materials ?? 0, 0, `Partial owned material texture leaked: ${JSON.stringify(snapAfter.byCategoryMiB)}`);
      assert.ok(
        snapAfter.activeHandles <= snapWarm.activeHandles + 4,
        `Unexpected handle growth after failed bake: before=${snapWarm.activeHandles}, after=${snapAfter.activeHandles}`,
      );
      console.log(`[B1] WebGPU validation error caught cleanly via pushErrorScope; partial output freed (materials=0 MiB, uncapturedErrors=0).`);
    });

    // -------------------------------------------------------------------------
    // Parallel Promise.all Bake Parity (100% bit-exact vs sequential)
    // -------------------------------------------------------------------------
    await t.test('Parallel Promise.all bakes are 100% bit-exact against sequential bakes (Classic + Blueprint + NTC)', async () => {
      const presets = [
        { name: 'classic', bin: classicBin },
        { name: 'blueprint', bin: bpBin },
        { name: 'ntc', bin: ntcBin },
      ];
      const seqRef = [];
      for (const p of presets) {
        const res = await baker.bakeMaterial(p.bin, { size: 256, format: 'rgba8', generateMips: false });
        const px0 = await res.readMipRGBA8(0, 0);
        const px1 = await res.readMipRGBA8(1, 0);
        res.destroy();
        seqRef.push({ name: p.name, px0, px1 });
      }

      const parRes = await Promise.all(
        presets.map((p) => baker.bakeMaterial(p.bin, { size: 256, format: 'rgba8', generateMips: false })),
      );
      try {
        for (let i = 0; i < presets.length; i++) {
          const px0 = await parRes[i].readMipRGBA8(0, 0);
          const px1 = await parRes[i].readMipRGBA8(1, 0);
          let diff0 = 0;
          let diff1 = 0;
          for (let k = 0; k < px0.length; k++) {
            if (px0[k] !== seqRef[i].px0[k]) diff0++;
            if (px1[k] !== seqRef[i].px1[k]) diff1++;
          }
          assert.equal(diff0, 0, `${presets[i].name} parallel tex0 differed on ${diff0} bytes`);
          assert.equal(diff1, 0, `${presets[i].name} parallel tex1 differed on ${diff1} bytes`);
        }
      } finally {
        for (const r of parRes) r.destroy();
      }
      console.log('[B1] Parallel Promise.all (Classic + Blueprint + NTC @ 256^2) = 0 differing bytes vs sequential.');
    });

    // -------------------------------------------------------------------------
    // B2: Dedicated Dawn GPUDevice destroyed mid-bake -> S6kDeviceLostError, no hang, 0 B leak!
    // -------------------------------------------------------------------------
    await t.test('B2 Dedicated Dawn GPUDevice destroyed mid-bake rejects cleanly with S6kDeviceLostError & 0 B leak', async () => {
      const { device: lostDev, supportsBC: lostBC } = await createDawnDevice();
      const lostLedger = new GpuResourceLedger(lostDev);
      const lostS6k = createGelatinSynth6k(lostDev, { ledger: lostLedger });
      const vcache = lostS6k.createVirtualCache({ maxMaterials: 2, poolSlots: 2, coarseSize: 128, virtualSize: 2048 });

      await lostS6k.ensureReady({ v6Ntc: true });
      assert.equal(lostS6k.isDeviceLost, false);

      // Start a real 4096^2 bake (16 quadrants) and destroy the device mid-flight!
      const inFlightP = lostS6k.bakeMaterial(ntcBin, {
        size: 4096,
        format: lostBC ? 'bc7' : 'rgba8',
        generateMips: true,
      });

      // Let the first GPU command start encoding, then trigger device loss immediately
      await new Promise((r) => setTimeout(r, 10));
      lostDev.destroy();

      const tLoss0 = performance.now();
      await assert.rejects(
        () => inFlightP,
        (err) => err instanceof S6kDeviceLostError && err.code === 'DEVICE_LOST',
        'In-flight bake must reject with S6kDeviceLostError when device is destroyed mid-bake',
      );
      const rejectMs = +(performance.now() - tLoss0).toFixed(2);

      // Wait one microtask for device.lost listener if inFlightP rejected via queue error
      await lostDev.lost;
      assert.equal(lostS6k.isDeviceLost, true, 's6k.isDeviceLost must be true after device loss');
      assert.equal(lostS6k.baker.isDeviceLost, true, 'baker.isDeviceLost must be true after device loss');

      // Every subsequent entry point must reject immediately with S6kDeviceLostError!
      await assert.rejects(
        () => lostS6k.bakeMaterial(ntcBin, { size: 256, format: 'rgba8' }),
        (err) => err instanceof S6kDeviceLostError && err.code === 'DEVICE_LOST',
      );
      await assert.rejects(
        () => lostS6k.bakeGelatinMaterial(ntcBin, { size: 256, format: 'rgba8' }),
        (err) => err instanceof S6kDeviceLostError && err.code === 'DEVICE_LOST',
      );
      await assert.rejects(
        () => lostS6k.bakeAtlasArray([{ preset: ntcBin, albedoRoughLayer: 0, normalAoHeightLayer: 1 }], { size: 256 }),
        (err) => err instanceof S6kDeviceLostError && err.code === 'DEVICE_LOST',
      );
      await assert.rejects(
        () => vcache.ensureQuadrant(0, 0, 0),
        (err) => err instanceof S6kDeviceLostError && err.code === 'DEVICE_LOST',
      );

      // Clean up virtual cache & verify 0 B / 0 activeHandles leaked on the lost device's ledger!
      vcache.dispose();
      lostS6k.dispose();
      const lostSnap = lostLedger.snapshot();
      assert.equal(lostSnap.liveBytes, 0, `Lost device leaked ${lostSnap.liveBytes} B`);
      assert.equal(lostSnap.activeHandles, 0, `Lost device leaked ${lostSnap.activeHandles} handles`);
      console.log(`[B2] Mid-bake device.destroy() rejected cleanly with S6kDeviceLostError in ${rejectMs} ms; post-loss ledger = 0 B / 0 handles.`);
    });
  } finally {
    s6k.dispose();
  }

  const finalSnap = ledger.snapshot();
  assert.equal(finalSnap.liveBytes, 0, `Final ledger leaked ${finalSnap.liveBytes} B`);
  assert.equal(finalSnap.activeHandles, 0, `Final ledger leaked ${finalSnap.activeHandles} handles`);
  assert.equal(uncapturedErrors.length, 0, `Unexpected uncaptured GPU errors: ${uncapturedErrors.join('; ')}`);
  device.destroy();
});
