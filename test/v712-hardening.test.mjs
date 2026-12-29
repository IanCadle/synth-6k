// Synth-6K v7.1.2 WebGPU & Integration Hardening Regression Suite (test/v712-hardening.test.mjs)
// Reproduces every GPU/runtime probe from the v7.1.1 audit against the v7.1.2 hardened runtime:
//   - S1 (cutout-periodic + 32x32 Feistel16): exact 64/256 (0.00 pp) across all 4 phases + 32x32 & non-16 exact quota
//   - S2 (flow-wrap): 0 differing bytes for [0,0] vs [1,0] & [-1,0] across scales [6,10,12,14] + [0.5,0] smoothness
//   - S3 (flow-local): O(1/W) smooth narrow 2%-wide turns on CPU flowTex & external GPUTexture fallback + RG8 (128,128) deadzone
//   - W1 (bc711 + mixed): BC5+BC7 (slot 0 BC5, explicit & default), BC7+BC5, BC5+BC5, RGBA8+BC7, upfront invalid-B guard
//   - W2 (upload711): rectangular 8x16 encodeRGBA8LayerPair writes all rows 0..15 + rejects mismatched extents upfront
//   - W3 (cache711): live S6kVirtualTileCache atomic post-submit commit on failed supersession + dispose() during flush
//   - W4 (layers711): 2-layer TEX2D_ARRAY per-(texture, layer) convention isolation for 3-arg applySurfaceEdit
//   - W5 (upload711): applyLivingPreview COPY_DST usage + in-place applySurfaceEdit readback

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createDawnDevice } from '../src/dawn-device.js';
import {
  GpuResourceLedger,
  S6kSizeError,
  S6kVirtualTileCache,
  Synth6kBaker,
  decodeS6k,
  terminateDefaultDecodePool,
} from '../src/gelatin-synth6k.js';
import { decodeBc5UnormImage } from '../tools/compare-native-vs-webgpu.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function byteDiffCount(a, b) {
  assert.equal(a.length, b.length, `byteDiffCount length mismatch: ${a.length} !== ${b.length}`);
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) n++;
  }
  return n;
}

async function decodeTexMipToRgba8(device, baker, tex, mip, w, h = w) {
  const outTex = device.createTexture({
    label: 'v712-decode-rgba8',
    size: [w, h, 1],
    mipLevelCount: 1,
    format: 'rgba8unorm',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC,
  });
  try {
    const mod = device.createShaderModule({
      code: /* wgsl */ `
        @group(0) @binding(0) var src: texture_2d<f32>;
        @group(0) @binding(1) var dst: texture_storage_2d<rgba8unorm, write>;
        @compute @workgroup_size(8, 8, 1)
        fn main(@builtin(global_invocation_id) g: vec3u) {
          let d = textureDimensions(dst);
          if (g.x >= d.x || g.y >= d.y) { return; }
          textureStore(dst, vec2i(g.xy), textureLoad(src, vec2i(g.xy), 0));
        }
      `,
    });
    const pipe = device.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
    const bg = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView({ dimension: '2d', baseMipLevel: mip, mipLevelCount: 1 }) },
        { binding: 1, resource: outTex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) },
      ],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipe);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    return await baker.readTextureMipRGBA8(outTex, 0, w, 0, h);
  } finally {
    outTex.destroy();
  }
}

test('S1/S2/S3/W1/W2/W3/W4/W5 (GPU): Dawn WebGPU v7.1.2 hardening regressions with 0 validation errors & 0 B VRAM leak', async () => {
  const { device, supportsBC } = await createDawnDevice();
  const ledger = new GpuResourceLedger(device);
  const baker = new Synth6kBaker(device, { ledger });
  const skinRaw = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'skin', 'skin_fine_young.s6k')));
  const skinPreset = decodeS6k(skinRaw);
  const brickRaw = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'ntc', 'red_brick.s6k')));
  const brickPreset = decodeS6k(brickRaw);
  const pebblesPreset = decodeS6k(new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'ntc', 'pebbles.s6k'))));

  try {
    device.pushErrorScope('validation');

    // =========================================================================
    // 1. S1 (cutout-periodic + 32x32 & non-16 Feistel16 exact quota)
    // =========================================================================
    {
      await baker.ensureReady({ v5Ext: true });
      const W = 512;
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
        | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const mkTex = (label, w, h, mips) => ledger.createTexture(
        { label, size: [w, h, 1], mipLevelCount: mips, format: 'rgba8unorm', usage },
        'materials',
      );
      const tex = [
        mkTex('v712-s1-alb', W, W, 7),
        mkTex('v712-s1-nrm', W, W, 7),
        mkTex('v712-s1-box', W, W, 7),
        mkTex('v712-s1-scaled', W, W, 7),
      ];
      try {
        const base = new Uint8Array(4 * W * W).fill(128);
        device.queue.writeTexture({ texture: tex[0] }, base, { bytesPerRow: 4 * W }, [W, W]);
        device.queue.writeTexture({ texture: tex[1] }, base, { bytesPerRow: 4 * W }, [W, W]);

        // 1a. Exact cutout-periodic.mjs pattern across all 4 phases [0, 4, 8, 12]
        for (const shift of [0, 4, 8, 12]) {
          const px = new Uint8Array(4 * W * W);
          let pass0 = 0;
          for (let y = 0; y < W; y++) {
            for (let x = 0; x < W; x++) {
              const cell = (4 * (x >> 5) + 7 * (y >> 5) + shift) % 16;
              if (cell < 8 && (x & 31) < 16) {
                px[4 * (x + y * W)] = 255;
                pass0++;
              }
            }
          }
          assert.equal(pass0, (W * W) / 4, `shift=${shift} mip0 expected 25% coverage`);
          device.queue.writeTexture({ texture: tex[2] }, px, { bytesPerRow: 4 * W }, [W, W]);

          const enc = device.createCommandEncoder();
          baker._beginURingBatch(true);
          enc.clearBuffer(baker._alphaHistBuf, 0, baker._alphaHistBuf.size);
          baker._encodeAlphaRefMip0(enc, tex[2], W, W, 0, 0.5);
          baker._encodeMipChainRGBA8Ext(enc, tex[0], tex[1], tex[2], tex[3], W, 0, 6, {
            alphaSlot: 0,
            alphaCutoff: 0.5,
          });
          baker._flushURing();
          device.queue.submit([enc.finish()]);
          await device.queue.onSubmittedWorkDone();

          const mip5 = await baker.readTextureMipRGBA8(tex[3], 5, 16);
          let pass5 = 0;
          for (let i = 0; i < 16 * 16; i++) {
            if (mip5[i * 4] >= 128) pass5++;
          }
          assert.equal(pass5, 64, `S1 cutout-periodic shift=${shift} mip5 (16x16) must hit exact 64/256 (0.00 pp), got ${pass5}`);

          const mip6 = await baker.readTextureMipRGBA8(tex[3], 6, 8);
          let pass6 = 0;
          for (let i = 0; i < 8 * 8; i++) {
            if (mip6[i * 4] >= 128) pass6++;
          }
          assert.equal(pass6, 16, `S1 cutout-periodic shift=${shift} mip6 (8x8) must hit exact 16/64 (0.00 pp), got ${pass6}`);
        }

        // 1b. Direct 32x32 strided-peer Feistel16 test (rem = 1 out of 4 peers per Bayer bucket) + non-16 (20x20)
        for (const [tw, th, targetPass] of [[32, 32, 333], [20, 20, 137]]) {
          const boxT = mkTex(`v712-s1-box-${tw}x${th}`, tw, th, 1);
          const sclT = mkTex(`v712-s1-scl-${tw}x${th}`, tw, th, 1);
          try {
            const uniform128 = new Uint8Array(tw * th * 4);
            for (let i = 0; i < tw * th; i++) {
              uniform128[i * 4] = 128;
              uniform128[i * 4 + 3] = 255;
            }
            device.queue.writeTexture({ texture: boxT }, uniform128, { bytesPerRow: tw * 4 }, [tw, th]);

            const enc = device.createCommandEncoder();
            baker._beginURingBatch(true);
            // Clear entire alphaHistBuf so [256..257] == 0 and cs_alpha_solve uses exact fallbackC0 = targetPass / (tw*th)
            enc.clearBuffer(baker._alphaHistBuf, 0, baker._alphaHistBuf.size);
            baker._encodeAlphaCastanoMip(enc, boxT, sclT, 0, tw, th, 0, 0.5, targetPass / (tw * th));
            baker._flushURing();
            device.queue.submit([enc.finish()]);
            await device.queue.onSubmittedWorkDone();

            const out = await baker.readTextureMipRGBA8(sclT, 0, tw, 0, th);
            let passed = 0;
            for (let i = 0; i < tw * th; i++) {
              if (out[i * 4] >= 128) passed++;
            }
            assert.equal(
              passed,
              targetPass,
              `S1 Feistel16 ${tw}x${th} must hit exact quota ${targetPass}/${tw * th}, got ${passed}`,
            );
          } finally {
            boxT.destroy();
            sclT.destroy();
          }
        }
      } finally {
        for (const t of tex) t.destroy();
      }
    }

    // =========================================================================
    // 2. S2 (flow-wrap) & S3 (flow-local + external GPUTexture + RG8 deadzone)
    // =========================================================================
    {
      const W = 256;
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
        | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const srcAlb = ledger.createTexture({ label: 'v712-ar-alb', size: [W, W, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
      const srcNrm = ledger.createTexture({ label: 'v712-ar-nrm', size: [W, W, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
      const B = (x) => Math.round(127.5 * (1 + x));
      const TAU = Math.PI * 2;
      const makeFlowBuf = (width, turnsFn) => ({
        width,
        height: 1,
        channels: 2,
        data: Uint8Array.from({ length: width * 2 }, (_, i) => {
          const u = ((i >> 1) + 0.5) / width;
          const a = TAU * turnsFn(u);
          return B((i & 1) ? Math.sin(a) : Math.cos(a));
        }),
      });
      const runAr = async (opts) => {
        const m = await baker.applyAntiRepeat(srcAlb, srcNrm, {
          rotateMode: 'flow',
          flowStrength: 0.5,
          seamless: true,
          scale: 4,
          uvRepeat: 1,
          linearAlbedo: true,
          contrastPreserve: 0,
          ...opts,
        });
        try {
          return await m.readRGBA8(0);
        } finally {
          m.destroy();
        }
      };

      try {
        const albPx = Uint8Array.from({ length: W * W * 4 }, (_, i) => {
          const x = ((i >> 2) % W + 0.5) / W;
          const y = ((i >> 10) + 0.5) / W;
          const ch = i & 3;
          if (ch === 0) return B(Math.cos(TAU * x));
          if (ch === 1) return B(Math.sin(TAU * x));
          if (ch === 2) return B(Math.sin(TAU * y));
          return 128;
        });
        const nrmPx = Uint8Array.from({ length: W * W * 4 }, (_, i) => [128, 128, 255, 128][i & 3]);
        device.queue.writeTexture({ texture: srcAlb }, albPx, { bytesPerRow: W * 4 }, [W, W]);
        device.queue.writeTexture({ texture: srcNrm }, nrmPx, { bytesPerRow: W * 4 }, [W, W]);

        // 2a. S2 (flow-wrap): [0,0] vs [1,0] & [-1,0] across scales [6, 10, 12, 14] at flowStrength [0.5, 1.0]
        for (const [scale, phase] of [[6, 0], [6, 0.01], [10, 0], [12, 0], [14, 0]]) {
          const flowTex = makeFlowBuf(scale * 64, (u) => (u * scale) / 2 + phase);
          for (const flowStrength of [0.5, 1.0]) {
            const p0 = await runAr({ flowTex, tileOffset: [0, 0], flowStrength, scale });
            const pPlus1 = await runAr({ flowTex, tileOffset: [1, 0], flowStrength, scale });
            const pMinus1 = await runAr({ flowTex, tileOffset: [-1, 0], flowStrength, scale });
            assert.equal(
              byteDiffCount(p0, pPlus1),
              0,
              `S2 flow-wrap scale=${scale} phase=${phase} flowStrength=${flowStrength}: [0,0] vs [1,0] must have 0 byte diffs`,
            );
            assert.equal(
              byteDiffCount(p0, pMinus1),
              0,
              `S2 flow-wrap scale=${scale} phase=${phase} flowStrength=${flowStrength}: [0,0] vs [-1,0] must have 0 byte diffs`,
            );
          }
        }

        // 2b. S2 internal [0.5, 0] smoothness across the hex-grid wrap seam
        {
          const flowTex = makeFlowBuf(6 * 64, (u) => u * 3);
          const pHalf = await runAr({ flowTex, tileOffset: [0.5, 0], flowStrength: 0.5, scale: 6 });
          let maxRowStep = 0;
          for (let x = 1; x < W; x++) {
            const idx = (128 * W + x) * 4;
            for (let ch = 0; ch < 3; ch++) {
              const step = Math.abs(pHalf[idx + ch] - pHalf[idx + ch - 4]);
              if (step > maxRowStep) maxRowStep = step;
            }
          }
          assert.ok(maxRowStep <= 24, `S2 [0.5,0] internal wrap row must remain smooth (maxStep=${maxRowStep} > 24)`);
        }

        // 2c. S3 (flow-local): 2%-wide smooth single turn at W=[512, 1024], flowStrength=[0, 0.5, 1.0]
        //     on BOTH CPU-uploaded flowTex (u_live.p5.zw Lipschitz) AND external GPUTexture (texSpan fallback!)
        const maxBandStep = (buf, outW) => {
          let maxD = 0;
          for (let x = Math.ceil(outW * 0.58); x < Math.floor(outW * 0.68); x++) {
            const idx = (128 * outW + x) * 4;
            for (let ch = 0; ch < 3; ch++) {
              const d = Math.abs(buf[idx + ch] - buf[idx + ch - 4]);
              if (d > maxD) maxD = d;
            }
          }
          return maxD;
        };

        for (const bandW of [0.016, 0.020, 0.024]) {
          const flowBuf = makeFlowBuf(1024, (x) => {
            const u = Math.max(0, Math.min(1, (x - 0.55) / bandW));
            return u * u * (3 - 2 * u);
          });
          // Upload external GPUTexture copy to exercise u_live.p5.zw == (0, 0) texSpan fallback!
          const extRgba = new Uint8Array(1024 * 4);
          for (let i = 0; i < 1024; i++) {
            extRgba[i * 4] = flowBuf.data[i * 2];
            extRgba[i * 4 + 1] = flowBuf.data[i * 2 + 1];
            extRgba[i * 4 + 3] = 255;
          }
          const extFlowTex = ledger.createTexture({
            label: `v712-ext-flow-${bandW}`,
            size: [1024, 1, 1],
            mipLevelCount: 1,
            format: 'rgba8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          }, 'materials');
          try {
            device.queue.writeTexture({ texture: extFlowTex }, extRgba, { bytesPerRow: 1024 * 4 }, [1024, 1]);
            for (const [modeName, flowArg] of [['cpu-lipschitz', flowBuf], ['ext-gpu-texSpan', extFlowTex]]) {
              for (const flowStrength of [0.0, 0.5, 1.0]) {
                const p512 = await runAr({ flowTex: flowArg, flowStrength, outW: 512, outH: 256 });
                const p1024 = await runAr({ flowTex: flowArg, flowStrength, outW: 1024, outH: 256 });
                const step512 = maxBandStep(p512, 512);
                const step1024 = maxBandStep(p1024, 1024);
                assert.ok(
                  step512 <= 32,
                  `S3 (${modeName}) bandW=${bandW} W=512 flowStrength=${flowStrength}: step=${step512} > 32 (cliff regression!)`,
                );
                assert.ok(
                  step1024 <= 18,
                  `S3 (${modeName}) bandW=${bandW} W=1024 flowStrength=${flowStrength}: step=${step1024} > 18 (cliff regression!)`,
                );
                assert.ok(
                  step1024 <= step512 + 2,
                  `S3 (${modeName}) bandW=${bandW} flowStrength=${flowStrength}: expected O(1/W) refinement (${step1024} vs ${step512})`,
                );
              }
            }
          } finally {
            extFlowTex.destroy();
          }
        }

        // 2d. S3 RG8 (128, 128) vanishing-vector deadzone must not produce a +45° phantom rotation
        {
          const deadFlow = {
            width: 64,
            height: 1,
            channels: 2,
            data: new Uint8Array(64 * 2).fill(128),
          };
          const pZero = await runAr({ flowTex: deadFlow, flowStrength: 0.0 });
          const pDead = await runAr({ flowTex: deadFlow, flowStrength: 0.5 });
          assert.equal(
            byteDiffCount(pZero, pDead),
            0,
            'S3 RG8 (128,128) vanishing flow deadzone must match flowStrength=0 with 0 differing bytes',
          );
        }
      } finally {
        srcAlb.destroy();
        srcNrm.destroy();
      }
    }

    // =========================================================================
    // 3. W1 (bc711 + mixed formats + upfront Catch W1-A) & W2 (rectangular 8x16)
    // =========================================================================
    {
      const mkDst = (label, fmt, w, h, mips = 1) => ledger.createTexture({
        label,
        size: [w, h, 1],
        mipLevelCount: mips,
        format: fmt,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
      }, 'materials');

      // 3a. W2: Rectangular 8x16 encodeRGBA8LayerPair writes ALL rows 0..15 & mips cleanly
      const tallA = mkDst('v712-w2-tallA', 'rgba8unorm', 8, 16, 4);
      const tallB = mkDst('v712-w2-tallB', 'rgba8unorm', 8, 16, 4);
      const sq8 = mkDst('v712-w2-sq8', 'rgba8unorm', 8, 8, 4);
      try {
        const fillRect = (v, h) => new Uint8Array(8 * h * 4).fill(v);
        await baker.encodeRGBA8Layer(fillRect(33, 16), tallA);
        await baker.encodeRGBA8Layer(fillRect(40, 16), tallB);
        await baker.encodeRGBA8LayerPair(fillRect(210, 16), fillRect(160, 16), tallA, 0, 0, { dstTexB: tallB });

        const readA0 = await baker.readTextureMipRGBA8(tallA, 0, 8, 0, 16);
        const readB0 = await baker.readTextureMipRGBA8(tallB, 0, 8, 0, 16);
        for (let row = 0; row < 16; row++) {
          assert.equal(readA0[row * 8 * 4], 210, `W2 tallA row ${row} must be 210`);
          assert.equal(readB0[row * 8 * 4], 160, `W2 tallB row ${row} must be 160`);
        }
        const readA1 = await baker.readTextureMipRGBA8(tallA, 1, 4, 0, 8);
        const readB1 = await baker.readTextureMipRGBA8(tallB, 1, 4, 0, 8);
        for (let row = 0; row < 8; row++) {
          assert.equal(readA1[row * 4 * 4], 210, `W2 tallA mip1 row ${row} must be 210`);
          assert.equal(readB1[row * 4 * 4], 160, `W2 tallB mip1 row ${row} must be 160`);
        }

        // Mismatched dstTex (8x16) vs dstTexB (8x8) must reject upfront with S6kSizeError
        await assert.rejects(
          () => baker.encodeRGBA8LayerPair(fillRect(99, 16), fillRect(99, 16), tallA, 0, 0, { dstTexB: sq8 }),
          S6kSizeError,
          'W2 mismatched dstTex vs dstTexB extents must reject with S6kSizeError',
        );
      } finally {
        tallA.destroy();
        tallB.destroy();
        sq8.destroy();
      }

      // 3b. W1 (bc711 + mixed RGBA8/BC7 + BC5+BC5 + Catch W1-A invalid-B leaves A untouched)
      if (supportsBC) {
        const n1 = mkDst('v712-w1-bc5-1', 'bc5-rg-unorm', 8, 8, 1);
        const n2 = mkDst('v712-w1-bc5-2', 'bc5-rg-unorm', 8, 8, 1);
        const bc7 = mkDst('v712-w1-bc7', 'bc7-rgba-unorm', 8, 8, 1);
        const rgba = mkDst('v712-w1-rgba', 'rgba8unorm', 8, 8, 1);
        try {
          const normalA = Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) => [128, 191, 255, 255][i & 3]);
          const normalB = Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) => [64, 220, 255, 255][i & 3]);
          const color = Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) => [40, 20, 100, 255][i & 3]);

          const assertBc5 = async (tex, expR, expG, label) => {
            const raw = await baker.readTextureMipRaw(tex, 0, 8, 0, true);
            const rg = decodeBc5UnormImage(raw, 8, 8).rgF32;
            let maxErr = 0;
            for (let i = 0; i < rg.length; i += 2) {
              maxErr = Math.max(maxErr, Math.abs(rg[i] * 255 - expR), Math.abs(rg[i + 1] * 255 - expG));
            }
            assert.ok(maxErr <= 2.5, `W1 ${label}: BC5 max error ${maxErr.toFixed(2)} > 2.5`);
          };
          const assertRgbaClose = async (tex, exp, label) => {
            const px = tex.format === 'rgba8unorm'
              ? await baker.readTextureMipRGBA8(tex, 0, 8, 0)
              : await decodeTexMipToRgba8(device, baker, tex, 0, 8);
            let maxErr = 0;
            for (let i = 0; i < px.length; i += 4) {
              for (let c = 0; c < 4; c++) maxErr = Math.max(maxErr, Math.abs(px[i + c] - exp[c]));
            }
            assert.ok(maxErr <= 6, `W1 ${label}: color/RGBA max error ${maxErr} > 6`);
          };

          // BC7 + BC5
          await baker.encodeRGBA8LayerPair(color, normalA, bc7, 0, 0, { dstTexB: n1, bcModeA: 'color', bcModeB: 'normal' });
          await assertBc5(n1, 128, 191, 'BC7+BC5');
          await assertRgbaClose(bc7, [40, 20, 100, 255], 'BC7+BC5 color');

          // BC5 in slot A + BC7 in slot B (explicit modes)
          await baker.encodeRGBA8LayerPair(normalA, color, n1, 0, 0, { dstTexB: bc7, bcModeA: 'normal', bcModeB: 'color' });
          await assertBc5(n1, 128, 191, 'BC5+BC7 explicit');
          await assertRgbaClose(bc7, [40, 20, 100, 255], 'BC5+BC7 explicit color');

          // BC5 in slot A + BC7 in slot B (default modes: bcModeA='color', bcModeB='data')
          await baker.encodeRGBA8LayerPair(normalA, color, n1, 0, 0, { dstTexB: bc7 });
          await assertBc5(n1, 128, 191, 'BC5+BC7 default');
          await assertRgbaClose(bc7, [40, 20, 100, 255], 'BC5+BC7 default color');

          // BC5 + BC5
          await baker.encodeRGBA8LayerPair(normalA, normalB, n1, 0, 0, { dstTexB: n2 });
          await assertBc5(n1, 128, 191, 'BC5+BC5 A');
          await assertBc5(n2, 64, 220, 'BC5+BC5 B');

          // Mixed RGBA8 + BC7 and BC7 + RGBA8
          const rgbaBytes = Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) => [200, 150, 50, 255][i & 3]);
          await baker.encodeRGBA8LayerPair(rgbaBytes, color, rgba, 0, 0, { dstTexB: bc7 });
          await assertRgbaClose(rgba, [200, 150, 50, 255], 'RGBA8+BC7 rgba');
          await assertRgbaClose(bc7, [40, 20, 100, 255], 'RGBA8+BC7 bc7');

          await baker.encodeRGBA8LayerPair(color, rgbaBytes, bc7, 0, 0, { dstTexB: rgba });
          await assertRgbaClose(bc7, [40, 20, 100, 255], 'BC7+RGBA8 bc7');
          await assertRgbaClose(rgba, [200, 150, 50, 255], 'BC7+RGBA8 rgba');

          // Catch W1-A: invalid sourceB must reject upfront WITHOUT mutating dstTex (rgba)
          const beforeRgba = await baker.readTextureMipRGBA8(rgba, 0, 8, 0);
          await assert.rejects(
            () => baker.encodeRGBA8LayerPair(new Uint8Array(8 * 8 * 4).fill(17), new Uint8Array(4), rgba, 0, 0, { dstTexB: bc7 }),
            /too small/i,
          );
          const afterRgba = await baker.readTextureMipRGBA8(rgba, 0, 8, 0);
          assert.equal(byteDiffCount(beforeRgba, afterRgba), 0, 'Catch W1-A: invalid sourceB must leave dstTex untouched');
        } finally {
          n1.destroy();
          n2.destroy();
          bc7.destroy();
          rgba.destroy();
        }
      }
    }

    // =========================================================================
    // 4. W3 (cache711): Live S6kVirtualTileCache Atomic Commit vs Supersession
    // =========================================================================
    {
      const base = {
        device,
        ledger,
        _assertNotLost: () => baker._assertNotLost(),
        bakeMaterial: (p, o) => baker.bakeMaterial(p, o),
        bakeVirtualApronTile: (...args) => baker.bakeVirtualApronTile(...args),
        evictNtcGridCache: (p) => baker.evictNtcGridCache(p),
      };
      const cache = new S6kVirtualTileCache(base, {
        coarseSize: 64,
        virtualSize: 512,
        poolSlots: 2,
        maxMaterials: 3,
        compression: 'uncompressed',
      });
      try {
        // 4a. Slow raw pre-decode superseded by fast decoded preset before submit -> stale=true
        const slowP = cache.registerMaterial(2, brickRaw);
        await cache.registerMaterial(2, pebblesPreset);
        assert.equal((await slowP).stale, true);
        assert.equal(cache.presets[2].slug, 'pebbles');

        // 4b. Live torn-state repro from cache711.mjs
        await cache.registerMaterial(0, brickPreset);
        await cache.registerMaterial(1, pebblesPreset);
        await cache.ensureQuadrant(0, 0, 0);

        const readCoarse = async (slot) => baker.readTextureMipRGBA8(cache.coarseTex0, 0, 64, slot);
        const origPixels = await readCoarse(0);
        const replPixels = await readCoarse(1);
        assert.ok(byteDiffCount(origPixels, replPixels) > 1000, 'Baseline red_brick vs pebbles coarse pixels must differ');

        const makeLatch = () => {
          let resume;
          let notify;
          const started = new Promise((r) => { notify = r; });
          const wait = new Promise((r) => { resume = r; });
          base._raceLost = async (done) => {
            await done;
            notify();
            await wait;
          };
          return { started, resume };
        };

        const genBefore = cache.matGen[0];
        const barrier = makeLatch();
        const secondP = cache.registerMaterial(0, pebblesPreset);
        await barrier.started;
        // Fire corrupt registration while already-submitted live GPU copy awaits onSubmittedWorkDone
        const thirdP = cache.registerMaterial(0, brickRaw.slice(0, 4)).catch((e) => e.code ?? e.message);
        barrier.resume();
        base._raceLost = (p) => p;

        const secondRes = await secondP;
        const thirdCode = await thirdP;
        assert.notEqual(secondRes.stale, true, 'W3: submitted GPU copy must commit coherently (not stale)');
        assert.equal(thirdCode, 'TRUNCATED_HEADER');

        const afterPixels = await readCoarse(0);
        assert.equal(cache.presets[0].slug, 'pebbles');
        assert.equal(cache.matGen[0], genBefore + 1);
        assert.equal((await cache.ensureQuadrant(0, 0, 0)).hit, false, 'Old red_brick quadrant must be evicted');
        assert.equal(byteDiffCount(replPixels, afterPixels), 0, 'Coarse pixels must match committed pebbles metadata');

        // 4c. dispose() during onSubmittedWorkDone STILL rejects cleanly without resurrecting presets/materialCount
        const disposeGate = makeLatch();
        const disposedP = cache.registerMaterial(0, brickPreset);
        await disposeGate.started;
        cache.dispose();
        disposeGate.resume();
        await assert.rejects(disposedP, /disposed/i);
        assert.equal(cache.presets[0], null);
        assert.equal(cache.materialCount, 0);
      } finally {
        cache.dispose();
      }
    }

    // =========================================================================
    // 5. W4 (layers711): Per-(GPUTexture, layer) Convention Isolation
    // =========================================================================
    {
      const W = 128;
      const conv0 = { normalRange: 0.35, linearAlbedoMips: true };
      const conv1 = { normalRange: 1.0, linearAlbedoMips: false };
      const brush = { x: 24, y: 24, radius: 10, heightDelta: -0.25, wetness: 0.3 };
      const bakeOpts = { size: W, format: 'rgba8', generateMips: true };
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
        | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;

      const ref = await baker.bakeMaterial(skinPreset, { ...bakeOpts, ...conv0 });
      const arrTex0 = ledger.createTexture({ label: 'v712-w4-arr0', size: [W, W, 2], mipLevelCount: 8, format: 'rgba8unorm', usage }, 'materials');
      const arrTex1 = ledger.createTexture({ label: 'v712-w4-arr1', size: [W, W, 2], mipLevelCount: 8, format: 'rgba8unorm', usage }, 'materials');
      try {
        await baker.applySurfaceEdit(ref.tex0, ref.tex1, brush, conv0);

        const res0 = await baker.bakeMaterial(skinPreset, {
          ...bakeOpts,
          ...conv0,
          targetTex0: arrTex0,
          targetTex1: arrTex1,
          targetLayer: 0,
        });
        const res1 = await baker.bakeMaterial(skinPreset, {
          ...bakeOpts,
          ...conv1,
          targetTex0: arrTex0,
          targetTex1: arrTex1,
          targetLayer: 1,
        });
        res0.destroy();
        res1.destroy();

        const layer1Before0 = await baker.readTextureMipRGBA8(arrTex0, 0, W, 1);
        const layer1Before1 = await baker.readTextureMipRGBA8(arrTex1, 0, W, 1);

        // 3-arg applySurfaceEdit on layer 0 MUST recall layer 0's { normalRange: 0.35, linearAlbedoMips: true }
        await baker.applySurfaceEdit(arrTex0, arrTex1, brush);

        for (let m = 0; m < 4; m++) {
          const mw = W >> m;
          const ref0 = await baker.readTextureMipRGBA8(ref.tex0, m, mw, 0);
          const ref1 = await baker.readTextureMipRGBA8(ref.tex1, m, mw, 0);
          const got0 = await baker.readTextureMipRGBA8(arrTex0, m, mw, 0);
          const got1 = await baker.readTextureMipRGBA8(arrTex1, m, mw, 0);
          assert.equal(byteDiffCount(ref0, got0), 0, `W4 mip ${m} tex0 layer 0 must match single-layer reference (0 diffs)`);
          assert.equal(byteDiffCount(ref1, got1), 0, `W4 mip ${m} tex1 layer 0 must match single-layer reference (0 diffs)`);
        }
        const layer1After0 = await baker.readTextureMipRGBA8(arrTex0, 0, W, 1);
        const layer1After1 = await baker.readTextureMipRGBA8(arrTex1, 0, W, 1);
        assert.equal(byteDiffCount(layer1Before0, layer1After0), 0, 'W4 layer 1 tex0 must remain untouched');
        assert.equal(byteDiffCount(layer1Before1, layer1After1), 0, 'W4 layer 1 tex1 must remain untouched');
      } finally {
        ref.destroy();
        arrTex0.destroy();
        arrTex1.destroy();
      }
    }

    // =========================================================================
    // 6. W5 (upload711): applyLivingPreview COPY_DST + In-Place applySurfaceEdit
    // =========================================================================
    {
      const mat = await baker.bakeMaterial(skinPreset, {
        format: 'rgba8',
        size: 128,
        normalRange: 0.35,
        linearAlbedoMips: true,
      });
      let preview = null;
      try {
        preview = await baker.applyLivingPreview(mat.tex0, mat.tex1, 128, { wetness: 0.15 });
        assert.equal(Boolean(preview.tex0.usage & GPUTextureUsage.COPY_DST), true, 'W5 preview.tex0 must have COPY_DST');
        assert.equal(Boolean(preview.tex1.usage & GPUTextureUsage.COPY_DST), true, 'W5 preview.tex1 must have COPY_DST');
        const before0 = await preview.readRGBA8(0);
        await baker.applySurfaceEdit(preview.tex0, preview.tex1, {
          x: 24,
          y: 24,
          radius: 10,
          heightDelta: -0.25,
          wetness: 0.7,
          roughBias: 0.2,
        });
        const after0 = await preview.readRGBA8(0);
        assert.ok(byteDiffCount(before0, after0) > 100, 'W5 in-place applySurfaceEdit on living preview must modify pixels');
      } finally {
        preview?.destroy();
        mat.destroy();
      }
    }

    // =========================================================================
    // 7. Zero GPU Validation Errors & Zero Byte VRAM Leak Assertion
    // =========================================================================
    const valErr = await device.popErrorScope();
    assert.equal(valErr, null, `Expected 0 WebGPU validation errors, got: ${valErr?.message}`);

    baker.releaseScratch();
    baker.dispose();
    const snap = ledger.snapshot();
    assert.equal(snap.liveBytes, 0, `Expected 0 B VRAM leak, got ${snap.liveBytes} B (${JSON.stringify(snap)})`);
  } finally {
    baker.dispose();
    await terminateDefaultDecodePool();
    device.destroy();
  }
});
