// Synth-6K v6.6.1 Baker Defect Regression Suite (test/baker-defects-v661.test.mjs)
// Covers ALL 7 Lane 1 baker defects from DEFECTS_v6.6.0.md:
//   D1  - Mipmapped applySurfaceEdit updates mips 1..N-1 strictly inside edited footprints (RGBA8, BC7, BC5)
//   D2  - Concurrent readMipRGBA8 / readMipRawBytes / encodeAstc4x4Blocks solo & during active bake
//   D7  - dispose() before bake rejects cleanly & dispose() mid-flight during bake leaks 0 B / 0 handles
//   D8  - Repeated applySurfaceEdit(..., { wait: false }) frees transient textures when GPU finishes
//   D17 - Long wrapped capsule strokes have uniform interior/join values (zero double-application blob)
//   D18 - readTextureMipRaw respects height `h` on non-square 512x256 and 256x512 RGBA8 & BC7 textures
//   D25 - antiRepeat: { enabled: false } behaves identically to antiRepeat: null / false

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
  Synth6kBaker,
  createGelatinSynth6k,
} from '../src/gelatin-synth6k.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loadPreset = (rel) => new Uint8Array(readFileSync(path.join(ROOT, rel)));

const NEUTRAL0 = [128, 128, 128, 180];
const NEUTRAL1 = [128, 128, 255, 128];

function makeFlatRgba(w, h, rgba) {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = rgba[0];
    out[i + 1] = rgba[1];
    out[i + 2] = rgba[2];
    out[i + 3] = rgba[3];
  }
  return out;
}

function countDiffBytes(a, b) {
  assert.equal(a.length, b.length, `Length mismatch: ${a.length} vs ${b.length}`);
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

// GPU BC7/BC5 mip decode helper -> RGBA8 Uint8Array
async function decodeMipToRgba(device, baker, tex, mip, w, h = w, layer = 0) {
  const code = `
    @group(0) @binding(0) var srcTex: texture_2d<f32>;
    @group(0) @binding(1) var dstTex: texture_storage_2d<rgba8unorm, write>;
    @compute @workgroup_size(8, 8, 1)
    fn cs_blit(@builtin(global_invocation_id) gid: vec3<u32>) {
      let d = textureDimensions(dstTex);
      if (gid.x >= d.x || gid.y >= d.y) { return; }
      textureStore(dstTex, vec2<i32>(gid.xy), textureLoad(srcTex, vec2<i32>(gid.xy), 0));
    }
  `;
  const mod = device.createShaderModule({ code });
  const pipe = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: mod, entryPoint: 'cs_blit' } });
  const dst = device.createTexture({
    size: [w, h, 1],
    mipLevelCount: 1,
    format: 'rgba8unorm',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
  });
  try {
    const bg = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: mip, mipLevelCount: 1 }) },
        { binding: 1, resource: dst.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) },
      ],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    return await baker.readTextureMipRGBA8(dst, 0, w, 0, h);
  } finally {
    dst.destroy();
  }
}

test('v6.6.1 Baker Defect Fixes (D1, D2, D7, D8, D17, D18, D25) + 0 B VRAM leak', async (t) => {
  const { device, supportsBC } = await createDawnDevice();
  const ledger = new GpuResourceLedger(device, { label: 'test-baker-defects-v661' });
  const s6k = createGelatinSynth6k(device, { ledger });
  const { baker } = s6k;
  const redBrickBin = loadPreset('presets/ntc/red_brick.s6k');
  const pebblesBin = loadPreset('presets/ntc/pebbles.s6k');
  let disposed = false;

  try {
    await s6k.ensureReady({ living: true });

    // -----------------------------------------------------------------------
    // D1: Mipmapped applySurfaceEdit rebuilds ONLY edited rects across mips 1..N-1
    // -----------------------------------------------------------------------
    await t.test('D1: Mipmapped applySurfaceEdit updates mips 1..N-1 inside edited footprint & leaves outside untouched (RGBA8, BC7, BC5)', async () => {
      const checkMipEdit = async (format) => {
        const SIZE = 256;
        const mat = await baker.bakeMaterial(redBrickBin, { size: SIZE, format, generateMips: true });
        const isComp = mat.isCompressed;
        const readMip = async (which, mip) => {
          const mw = Math.max(1, SIZE >> mip);
          return isComp
            ? decodeMipToRgba(device, baker, which === 1 ? mat.tex1 : mat.tex0, mip, mw, mw, 0)
            : mat.readMipRGBA8(which, mip);
        };

        try {
          assert.equal(mat.mipCount, 9);
          const pre = {};
          for (const m of [0, 1, 2, 3]) {
            pre[m] = [await readMip(0, m), await readMip(1, m)];
          }

          const res = await s6k.applySurfaceEdit(mat.tex0, mat.tex1, {
            x: 128,
            y: 128,
            radius: 24,
            heightDelta: -0.38,
            wetness: 0.90,
            rimStrength: 0.25,
            wrap: false,
          });
          assert.equal(res.updatedMips, 9, `[${format}] Expected all 9 mips updated`);

          // Check mips 0, 1, 2, 3: edited INSIDE projected dirty footprint, EXACT 0 diff OUTSIDE!
          const { x: dx0, y: dy0, width: dw0, height: dh0 } = res.dirtyRect;
          for (const m of [0, 1, 2, 3]) {
            const mw = SIZE >> m;
            const align = isComp && mw >= 4 ? 4 : 1;
            const mx0 = Math.floor((dx0 >> m) / align) * align;
            const my0 = Math.floor((dy0 >> m) / align) * align;
            const mx1 = Math.min(mw, Math.ceil(((dx0 + dw0) >> m) / align) * align);
            const my1 = Math.min(mw, Math.ceil(((dy0 + dh0) >> m) / align) * align);

            const [post0, post1] = [await readMip(0, m), await readMip(1, m)];
            const [pre0, pre1] = pre[m];
            let insideDiff0 = 0;
            let insideDiff1 = 0;
            let outsideDiff0 = 0;
            let outsideDiff1 = 0;
            for (let y = 0; y < mw; y++) {
              for (let x = 0; x < mw; x++) {
                const i = (y * mw + x) * 4;
                const d0 = post0[i] !== pre0[i] || post0[i + 1] !== pre0[i + 1] || post0[i + 2] !== pre0[i + 2] || post0[i + 3] !== pre0[i + 3];
                const d1 = post1[i] !== pre1[i] || post1[i + 1] !== pre1[i + 1] || post1[i + 2] !== pre1[i + 2] || post1[i + 3] !== pre1[i + 3];
                const inside = x >= mx0 && x < mx1 && y >= my0 && y < my1;
                if (inside) {
                  if (d0) insideDiff0++;
                  if (d1) insideDiff1++;
                } else {
                  if (d0) outsideDiff0++;
                  if (d1) outsideDiff1++;
                }
              }
            }
            assert.equal(outsideDiff0, 0, `[${format} mip=${m}] tex0 modified ${outsideDiff0} pixels outside dirty mip footprint`);
            assert.equal(outsideDiff1, 0, `[${format} mip=${m}] tex1 modified ${outsideDiff1} pixels outside dirty mip footprint`);
            assert.ok(insideDiff0 > 0, `[${format} mip=${m}] tex0 edit vanished at mip ${m}!`);
            assert.ok(insideDiff1 > 0, `[${format} mip=${m}] tex1 edit vanished at mip ${m}!`);
          }

          // Also verify wrapped seam edit propagates to BOTH wrapped edges of mip 1 while center stays untouched!
          const preM1Tex0 = await readMip(0, 1);
          const wrapRes = await s6k.applySurfaceEdit(mat.tex0, mat.tex1, {
            shape: 'capsule',
            x: 255.5, y: 64,
            x2: 256.5, y2: 64,
            normalized: false,
            radius: 6,
            heightDelta: -0.35,
            wetness: 0.90,
            wrap: true,
          });
          assert.equal(wrapRes.dirtyRects.length, 2);
          const postM1Tex0 = await readMip(0, 1);
          const mw1 = SIZE >> 1; // 128
          let leftEdgeChanged = 0;
          let rightEdgeChanged = 0;
          let centerChanged = 0;
          for (let y = 16; y < 48; y++) {
            for (let x = 0; x < 16; x++) {
              const i = (y * mw1 + x) * 4;
              if (postM1Tex0[i] !== preM1Tex0[i] || postM1Tex0[i + 3] !== preM1Tex0[i + 3]) leftEdgeChanged++;
            }
            for (let x = mw1 - 16; x < mw1; x++) {
              const i = (y * mw1 + x) * 4;
              if (postM1Tex0[i] !== preM1Tex0[i] || postM1Tex0[i + 3] !== preM1Tex0[i + 3]) rightEdgeChanged++;
            }
            for (let x = 48; x < 80; x++) {
              const i = (y * mw1 + x) * 4;
              if (postM1Tex0[i] !== preM1Tex0[i] || postM1Tex0[i + 3] !== preM1Tex0[i + 3]) centerChanged++;
            }
          }
          assert.ok(leftEdgeChanged > 0, `[${format}] Wrapped seam edit did not reach left edge of mip 1`);
          assert.ok(rightEdgeChanged > 0, `[${format}] Wrapped seam edit did not reach right edge of mip 1`);
          assert.equal(centerChanged, 0, `[${format}] Wrapped seam edit touched center of mip 1`);
        } finally {
          mat.destroy();
        }
      };

      await checkMipEdit('rgba8');
      if (supportsBC) {
        await checkMipEdit('bc7');
        await checkMipEdit('bc7+bc5');
      }
    });

    // -----------------------------------------------------------------------
    // D2: Concurrent texture/buffer reads solo & concurrently with active bake
    // -----------------------------------------------------------------------
    await t.test('D2: Parallel readMipRGBA8 / readMipRawBytes / encodeAstc4x4Blocks succeed solo and during an active bake', async () => {
      const mat = await baker.bakeMaterial(redBrickBin, { size: 256, format: 'rgba8', generateMips: true });
      try {
        const seq0 = await mat.readMipRGBA8(0, 0);
        const seq1 = await mat.readMipRGBA8(1, 0);
        const seqM1 = await mat.readMipRGBA8(0, 1);

        // Parallel reads solo (previously rejected with empty error on shared _readStageBuf!)
        const [p0, p1, p0Raw, p1Raw, pM1] = await Promise.all([
          mat.readMipRGBA8(0, 0),
          mat.readMipRGBA8(1, 0),
          mat.readMipRawBytes(0, 0),
          mat.readMipRawBytes(1, 0),
          mat.readMipRGBA8(0, 1),
        ]);
        assert.equal(countDiffBytes(p0, seq0), 0);
        assert.equal(countDiffBytes(p1, seq1), 0);
        assert.equal(countDiffBytes(p0Raw, seq0), 0);
        assert.equal(countDiffBytes(p1Raw, seq1), 0);
        assert.equal(countDiffBytes(pM1, seqM1), 0);

        // Parallel reads WHILE another bake is running concurrently!
        const [concurrentMat, c0, c1, astcRes] = await Promise.all([
          baker.bakeMaterial(pebblesBin, { size: 512, format: 'rgba8', generateMips: true }),
          mat.readMipRGBA8(0, 0),
          mat.readMipRGBA8(1, 0),
          baker.encodeAstc4x4Blocks(seq0, 256, 256),
        ]);
        try {
          assert.equal(concurrentMat.size, 512);
          assert.equal(countDiffBytes(c0, seq0), 0);
          assert.equal(countDiffBytes(c1, seq1), 0);
          assert.equal(astcRes.blocks.length, (256 >> 2) * (256 >> 2) * 16);
        } finally {
          concurrentMat.destroy();
        }
      } finally {
        mat.destroy();
      }
    });

    // -----------------------------------------------------------------------
    // D7: dispose() before bake rejects cleanly & mid-flight dispose() leaks 0 B
    // -----------------------------------------------------------------------
    await t.test('D7: dispose() before and mid-flight during bake rejects with BAKER_DISPOSED and leaves 0 B / 0 handles', async () => {
      // 7a. Bake after dispose() rejects immediately with S6kBakeError (not S6kDeviceLostError) and allocates 0 B
      {
        const ledA = new GpuResourceLedger(device, { label: 'test-d7-after' });
        const bakerA = new Synth6kBaker(device, { ledger: ledA });
        bakerA.dispose();
        assert.equal(bakerA.isDeviceLost, false);
        await assert.rejects(
          () => bakerA.bakeMaterial(redBrickBin, { size: 256, format: 'rgba8' }),
          (err) => err instanceof S6kBakeError && !(err instanceof S6kDeviceLostError) && err.code === 'BAKER_DISPOSED',
        );
        const snapA = ledA.snapshot();
        assert.equal(snapA.liveBytes, 0, `Bake after dispose leaked ${snapA.liveBytes} B`);
        assert.equal(snapA.activeHandles, 0, `Bake after dispose leaked ${snapA.activeHandles} handles`);
      }

      // 7b. dispose() called mid-flight during a COLD 512^2 bake
      {
        const ledB = new GpuResourceLedger(device, { label: 'test-d7-mid-cold' });
        const bakerB = new Synth6kBaker(device, { ledger: ledB });
        const bakeP = bakerB.bakeMaterial(redBrickBin, { size: 512, format: 'rgba8', generateMips: true });
        bakerB.dispose();
        await assert.rejects(
          () => bakeP,
          (err) => err instanceof S6kBakeError && err.code === 'BAKER_DISPOSED',
        );
        const snapB = ledB.snapshot();
        assert.equal(snapB.liveBytes, 0, `Mid-flight cold dispose leaked ${snapB.liveBytes} B`);
        assert.equal(snapB.activeHandles, 0, `Mid-flight cold dispose leaked ${snapB.activeHandles} handles`);
      }

      // 7c. dispose() called mid-flight during a WARM antiRepeat 512^2 bake
      {
        const ledC = new GpuResourceLedger(device, { label: 'test-d7-mid-warm' });
        const bakerC = new Synth6kBaker(device, { ledger: ledC });
        await bakerC.ensureReady({ v6Ntc: true, living: true });
        const bakeP = bakerC.bakeMaterial(pebblesBin, {
          size: 512,
          format: 'rgba8',
          generateMips: true,
          antiRepeat: { scale: 3, seed: 7 },
        });
        bakerC.dispose();
        await assert.rejects(
          () => bakeP,
          (err) => err instanceof S6kBakeError && err.code === 'BAKER_DISPOSED',
        );
        const snapC = ledC.snapshot();
        assert.equal(snapC.liveBytes, 0, `Mid-flight warm dispose leaked ${snapC.liveBytes} B`);
        assert.equal(snapC.activeHandles, 0, `Mid-flight warm dispose leaked ${snapC.activeHandles} handles`);
      }
    });

    // -----------------------------------------------------------------------
    // D8: Repeated applySurfaceEdit(..., { wait: false }) frees transients after GPU finishes
    // -----------------------------------------------------------------------
    await t.test('D8: Repeated applySurfaceEdit(..., { wait: false }) frees transient textures automatically', async () => {
      const led8 = new GpuResourceLedger(device, { label: 'test-d8-nowait' });
      const baker8 = new Synth6kBaker(device, { ledger: led8 });
      const SIZE = 256;
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const tex0 = device.createTexture({ size: [SIZE, SIZE, 1], mipLevelCount: 1, format: 'rgba8unorm', usage });
      const tex1 = device.createTexture({ size: [SIZE, SIZE, 1], mipLevelCount: 1, format: 'rgba8unorm', usage });
      try {
        device.queue.writeTexture({ texture: tex0 }, makeFlatRgba(SIZE, SIZE, NEUTRAL0), { bytesPerRow: SIZE * 4, rowsPerImage: SIZE }, [SIZE, SIZE, 1]);
        device.queue.writeTexture({ texture: tex1 }, makeFlatRgba(SIZE, SIZE, NEUTRAL1), { bytesPerRow: SIZE * 4, rowsPerImage: SIZE }, [SIZE, SIZE, 1]);

        // Warm 1 wait:true call to establish steady-state pipeline/ring baseline
        await baker8.applySurfaceEdit(tex0, tex1, { x: 64, y: 64, radius: 12, wetness: 0.7 }, { wait: true });
        const baseline = led8.snapshot();

        // Fire 24 rapid wait:false live-paint calls (previously piled up 48 leaked transient textures!)
        const pending = [];
        for (let i = 0; i < 24; i++) {
          pending.push(baker8.applySurfaceEdit(
            tex0,
            tex1,
            { x: 48 + (i * 7) % 160, y: 48 + (i * 11) % 160, radius: 10, heightDelta: -0.1, wetness: 0.6 },
            { wait: false },
          ));
        }
        await Promise.all(pending);
        await device.queue.onSubmittedWorkDone();
        // Yield to microtasks/timers so onSubmittedWorkDone().then(cleanup) runs
        await new Promise((r) => setTimeout(r, 25));

        const after = led8.snapshot();
        assert.equal(
          after.activeHandles,
          baseline.activeHandles,
          `wait:false edits piled up transient handles: baseline=${baseline.activeHandles}, after=${after.activeHandles}`,
        );
        assert.equal(
          after.liveBytes,
          baseline.liveBytes,
          `wait:false edits piled up transient VRAM: baseline=${baseline.liveBytes}, after=${after.liveBytes}`,
        );
      } finally {
        tex0.destroy();
        tex1.destroy();
        baker8.dispose();
        const finalSnap = led8.snapshot();
        assert.equal(finalSnap.liveBytes, 0);
        assert.equal(finalSnap.activeHandles, 0);
      }
    });

    // -----------------------------------------------------------------------
    // D17: Long wrapped capsule stroke has zero double-application blob at segment joins
    // -----------------------------------------------------------------------
    await t.test('D17: Long wrapped capsule stroke has uniform height/roughness/normal across segment joins (zero blob spike)', async () => {
      const SIZE = 512;
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const tex0 = device.createTexture({ size: [SIZE, SIZE, 1], mipLevelCount: 2, format: 'rgba8unorm', usage });
      const tex1 = device.createTexture({ size: [SIZE, SIZE, 1], mipLevelCount: 2, format: 'rgba8unorm', usage });
      try {
        const flat0 = makeFlatRgba(SIZE, SIZE, NEUTRAL0);
        const flat1 = makeFlatRgba(SIZE, SIZE, NEUTRAL1);
        device.queue.writeTexture({ texture: tex0, mipLevel: 0 }, flat0, { bytesPerRow: SIZE * 4, rowsPerImage: SIZE }, [SIZE, SIZE, 1]);
        device.queue.writeTexture({ texture: tex1, mipLevel: 0 }, flat1, { bytesPerRow: SIZE * 4, rowsPerImage: SIZE }, [SIZE, SIZE, 1]);
        device.queue.writeTexture({ texture: tex0, mipLevel: 1 }, makeFlatRgba(SIZE >> 1, SIZE >> 1, NEUTRAL0), { bytesPerRow: (SIZE >> 1) * 4, rowsPerImage: SIZE >> 1 }, [SIZE >> 1, SIZE >> 1, 1]);
        device.queue.writeTexture({ texture: tex1, mipLevel: 1 }, makeFlatRgba(SIZE >> 1, SIZE >> 1, NEUTRAL1), { bytesPerRow: (SIZE >> 1) * 4, rowsPerImage: SIZE >> 1 }, [SIZE >> 1, SIZE >> 1, 1]);

        // Long wrapped horizontal capsule: x = 400 -> 720 (dx = 320 > W/2), joins at x = 560 -> wrapped x = 48
        const res = await s6k.applySurfaceEdit(tex0, tex1, {
          shape: 'capsule',
          x: 400, y: 256,
          x2: 720, y2: 256,
          normalized: false,
          radius: 8,
          heightDelta: -0.30,
          wetness: 0.75,
          rimStrength: 0.25,
          wrap: true,
        });
        assert.equal(res.updatedMips, 2);

        const [img0, img1] = await Promise.all([
          baker.readTextureMipRGBA8(tex0, 0, SIZE),
          baker.readTextureMipRGBA8(tex1, 0, SIZE),
        ]);

        // Compare segment join region (x = 44..52) against interior shaft (x = 120) on BOTH centerline (y=256) and rim (y=263)!
        for (const rowY of [256, 260, 263]) {
          const refOff = (rowY * SIZE + 120) * 4;
          for (let x = 42; x <= 54; x++) {
            const off = (rowY * SIZE + x) * 4;
            for (let c = 0; c < 4; c++) {
              assert.ok(
                Math.abs(img0[off + c] - img0[refOff + c]) <= 1,
                `D17 tex0 blob/kink at join (x=${x}, y=${rowY}, ch=${c}): join=${img0[off + c]} vs shaft=${img0[refOff + c]}`,
              );
              assert.ok(
                Math.abs(img1[off + c] - img1[refOff + c]) <= 1,
                `D17 tex1 blob/kink at join (x=${x}, y=${rowY}, ch=${c}): join=${img1[off + c]} vs shaft=${img1[refOff + c]}`,
              );
            }
          }
        }
        // Verify stroke actually edited the shaft AND left opposite arc untouched
        const shaftH = img1[(256 * SIZE + 120) * 4 + 3];
        const gapH = img1[(256 * SIZE + 304) * 4 + 3];
        assert.ok(shaftH < NEUTRAL1[3] - 40, `Long wrapped stroke shaft height not depressed: ${shaftH}`);
        assert.equal(gapH, NEUTRAL1[3], `Opposite gap x=304 must stay untouched: ${gapH}`);
      } finally {
        tex0.destroy();
        tex1.destroy();
      }
    });

    // -----------------------------------------------------------------------
    // D18: readTextureMipRaw respects height `h` on non-square textures
    // -----------------------------------------------------------------------
    await t.test('D18: readTextureMipRaw respects height h on non-square 512x256 and 256x512 textures (RGBA8 + BC7)', async () => {
      for (const [w, h] of [[512, 256], [256, 512]]) {
        const expected = new Uint8Array(w * h * 4);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            expected[i] = x & 255;
            expected[i + 1] = y & 255;
            expected[i + 2] = (y >> 8) & 255;
            expected[i + 3] = 255;
          }
        }
        const tex = device.createTexture({
          size: [w, h, 1],
          mipLevelCount: 1,
          format: 'rgba8unorm',
          usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
        });
        try {
          device.queue.writeTexture({ texture: tex }, expected, { bytesPerRow: w * 4, rowsPerImage: h }, [w, h, 1]);
          const got = await baker.readTextureMipRaw(tex, 0, w, 0, false, h);
          assert.equal(got.length, w * h * 4, `RGBA8 ${w}x${h} byte length mismatch`);
          assert.equal(countDiffBytes(got, expected), 0, `RGBA8 ${w}x${h} content mismatch`);
        } finally {
          tex.destroy();
        }

        if (supportsBC) {
          const blocksX = w >> 2;
          const blocksY = h >> 2;
          const rawBlocks = new Uint8Array(blocksX * blocksY * 16);
          for (let by = 0; by < blocksY; by++) {
            for (let bx = 0; bx < blocksX; bx++) {
              const off = (by * blocksX + bx) * 16;
              rawBlocks[off] = bx & 255;
              rawBlocks[off + 1] = by & 255;
              rawBlocks[off + 2] = (bx ^ by) & 255;
              rawBlocks[off + 15] = 0xAA;
            }
          }
          const bcTex = device.createTexture({
            size: [w, h, 1],
            mipLevelCount: 1,
            format: 'bc7-rgba-unorm',
            usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
          });
          try {
            device.queue.writeTexture(
              { texture: bcTex },
              rawBlocks,
              { bytesPerRow: blocksX * 16, rowsPerImage: blocksY },
              [w, h, 1],
            );
            const gotBc = await baker.readTextureMipRaw(bcTex, 0, w, 0, true, h);
            assert.equal(gotBc.length, blocksX * blocksY * 16, `BC7 ${w}x${h} raw length mismatch`);
            assert.equal(countDiffBytes(gotBc, rawBlocks), 0, `BC7 ${w}x${h} raw block mismatch`);
          } finally {
            bcTex.destroy();
          }
        }
      }
    });

    // -----------------------------------------------------------------------
    // D25: antiRepeat: { enabled: false } behaves identically to antiRepeat: null
    // -----------------------------------------------------------------------
    await t.test('D25: antiRepeat: { enabled: false } behaves identically to antiRepeat: null (0 differing bytes)', async () => {
      const mNull = await baker.bakeMaterial(redBrickBin, { size: 256, format: 'rgba8', generateMips: false, antiRepeat: null });
      const mOff = await baker.bakeMaterial(redBrickBin, {
        size: 256,
        format: 'rgba8',
        generateMips: false,
        antiRepeat: { enabled: false, scale: 4, seed: 99, rotate: '90' },
      });
      const mOn = await baker.bakeMaterial(redBrickBin, {
        size: 256,
        format: 'rgba8',
        generateMips: false,
        antiRepeat: { enabled: true, scale: 4, seed: 99, rotate: '90' },
      });
      try {
        assert.notEqual(mOff.antiRepeat, true, 'antiRepeat: { enabled: false } must not mark antiRepeat=true');
        assert.equal(mOn.antiRepeat, true, 'antiRepeat: { enabled: true } must enable antiRepeat');
        const [n0, n1, f0, f1, on0] = await Promise.all([
          mNull.readMipRGBA8(0, 0),
          mNull.readMipRGBA8(1, 0),
          mOff.readMipRGBA8(0, 0),
          mOff.readMipRGBA8(1, 0),
          mOn.readMipRGBA8(0, 0),
        ]);
        assert.equal(countDiffBytes(n0, f0), 0, 'antiRepeat: { enabled: false } tex0 must match antiRepeat: null byte-for-byte');
        assert.equal(countDiffBytes(n1, f1), 0, 'antiRepeat: { enabled: false } tex1 must match antiRepeat: null byte-for-byte');
        assert.ok(countDiffBytes(n0, on0) > 10000, 'antiRepeat: { enabled: true } must modify pixels vs plain bake');
      } finally {
        mNull.destroy();
        mOff.destroy();
        mOn.destroy();
      }
    });

    // -----------------------------------------------------------------------
    // Final Strict 0 B / 0-handle GPU VRAM leak check
    // -----------------------------------------------------------------------
    await t.test('Final strict 0 B / 0-handle GPU VRAM leak check after dispose()', () => {
      s6k.releaseScratch();
      s6k.dispose();
      disposed = true;
      const snap = ledger.snapshot();
      assert.equal(snap.liveBytes, 0, `Expected 0 B live VRAM after dispose, got ${snap.liveBytes}`);
      assert.equal(snap.activeHandles, 0, `Expected 0 active GPU handles after dispose, got ${snap.activeHandles}`);
    });
  } finally {
    if (!disposed) {
      s6k.releaseScratch();
      s6k.dispose();
    }
    device.destroy();
  }
});
