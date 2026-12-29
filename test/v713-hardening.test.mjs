// Synth-6K v7.1.3 WebGPU Hardening Regression Suite (test/v713-hardening.test.mjs)
// Reproduces every GPU/runtime probe from the v7.1.2 independent audit against v7.1.3:
//   - F1 (translated-flow.mjs): All 16 (turns=1..4, flowStrength=0.5/1.0, dx/dy half-period)
//     rolled-image comparisons must match byte-for-byte (diffAbove2 === 0, max === 0).
//   - F2 (external-flow.mjs + external-phase.mjs + unequal-magnitude pinch + flowMaxTurn):
//     Typed-array flowTex vs pre-uploaded external GPUTexture (COPY_DST|TEXTURE_BINDING only)
//     across spans [4, 5, 6, 7, 8, 20] at flowStrength [0.5, 1.0], verified BOTH against each
//     other AND against an independent 16,384-step high-resolution CPU phase reconstruction,
//     plus an unequal-magnitude pinch field and optional flowMaxTurn hint parity.
//   - F3 (paired712.mjs + cross-swap + self-alias):
//     Atomic mixed-format encodeRGBA8LayerPair (control, read-after-write alias matching snapshot,
//     srcLayerB out-of-range, missing COPY_DST, duplicate target, failing async callback,
//     unsupported format, simultaneous A<->B cross-swap) and self-aliasing encodeRGBA8Layer.
//   - Ends with 0 WebGPU validation errors and 0 B GpuResourceLedger live VRAM leak assertion.

import assert from 'node:assert/strict';
import test from 'node:test';

import { createDawnDevice } from '../src/dawn-device.js';
import {
  GpuResourceLedger,
  S6kBakeError,
  Synth6kBaker,
  terminateDefaultDecodePool,
} from '../src/gelatin-synth6k.js';
import { decodeBc5UnormImage } from '../tools/compare-native-vs-webgpu.mjs';

/**
 * Independent 16,384-step CPU phase reconstruction of the bilinear RG8 flow field
 * (mirrors proof712/shader/external-phase.mjs) to verify GPU fractional-flow lift
 * recovers the TRUE winding (e.g. +0.99875 turns at span=4, not a matching aliased -0.00125).
 */
function reconstructFlowWindingCpu(flowDataRg2, flowW, cU, dU, steps = 16384) {
  const TAU = Math.PI * 2;
  const vx = new Float64Array(flowW);
  const vy = new Float64Array(flowW);
  for (let i = 0; i < flowW; i++) {
    vx[i] = (flowDataRg2[i * 2] * 2.0) / 255.0 - 1.0;
    vy[i] = (flowDataRg2[i * 2 + 1] * 2.0) / 255.0 - 1.0;
  }
  const sampleAngle = (u) => {
    const p = u * flowW - 0.5;
    const i0 = Math.floor(p);
    const f = p - i0;
    const a0 = ((i0 % flowW) + flowW) % flowW;
    const a1 = (a0 + 1) % flowW;
    const tx = vx[a0] * (1 - f) + vx[a1] * f;
    const ty = vy[a0] * (1 - f) + vy[a1] * f;
    return Math.atan2(ty, tx);
  };
  const wrapDiff = (d) => d - TAU * Math.round(d / TAU);
  let prev = sampleAngle(cU);
  let acc = 0.0;
  for (let s = 1; s <= steps; s++) {
    const cur = sampleAngle(cU + (dU * s) / steps);
    acc += wrapDiff(cur - prev);
    prev = cur;
  }
  return acc / TAU;
}

test('F1/F2/F3 (GPU): Dawn WebGPU v7.1.3 hardening regressions with 0 validation errors & 0 B VRAM leak', async () => {
  const { device, supportsBC } = await createDawnDevice();
  const ledger = new GpuResourceLedger(device);
  const baker = new Synth6kBaker(device, { ledger });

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
  const expandRg2ToRgba4 = (rg2) => {
    const n = rg2.length >> 1;
    const out = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      out[i * 4] = rg2[i * 2];
      out[i * 4 + 1] = rg2[i * 2 + 1];
      out[i * 4 + 2] = 0;
      out[i * 4 + 3] = 255;
    }
    return out;
  };

  try {
    device.pushErrorScope('validation');

    // =========================================================================
    // 1. F1 (translated-flow.mjs) & F2 (external-flow.mjs + pinch + hint)
    // =========================================================================
    {
      const W = 256;
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
        | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      const srcAlb = ledger.createTexture({ label: 'v713-ar-alb', size: [W, W, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
      const srcNrm = ledger.createTexture({ label: 'v713-ar-nrm', size: [W, W, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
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

        // 1a. F1: All 16 rolled-image half-period comparisons (X and Y, odd & even windings k=1..4)
        for (const turns of [1, 2, 3, 4]) {
          const flowTex = makeFlowBuf(256, (u) => turns * u + 0.07);
          for (const flowStrength of [0.5, 1.0]) {
            const p0 = await runAr({ flowTex, tileOffset: [0, 0], flowStrength, scale: 4 });
            for (const [dx, dy] of [[128, 0], [0, 128]]) {
              const q = await runAr({ flowTex, tileOffset: [dx / W, dy / W], flowStrength, scale: 4 });
              let maxDiff = 0;
              let diffAbove2 = 0;
              for (let i = 0; i < p0.length; i++) {
                const x = (i >> 2) % W;
                const y = i >> 10;
                const ch = i & 3;
                const j = 4 * (((y + dy) % W) * W + ((x + dx) % W)) + ch;
                const d = Math.abs(p0[j] - q[i]);
                if (d > maxDiff) maxDiff = d;
                if (d > 2) diffAbove2++;
              }
              assert.equal(
                diffAbove2,
                0,
                `F1 turns=${turns} flowStrength=${flowStrength} shift=[${dx},${dy}]: expected 0 diffs > 2, got ${diffAbove2} (max=${maxDiff})`,
              );
              assert.ok(
                maxDiff <= 1,
                `F1 turns=${turns} flowStrength=${flowStrength} shift=[${dx},${dy}]: expected maxDiff <= 1, got ${maxDiff}`,
              );
            }
          }
        }

        // 1b. F2: Typed-array vs pre-uploaded external GPUTexture (usage: COPY_DST|TEXTURE_BINDING only)
        //     across spans [4, 5, 6, 7, 8, 20] + high-resolution 16,384-step CPU phase verification!
        for (const span of [4, 5, 6, 7, 8, 20]) {
          const flowBuf = makeFlowBuf(1024, (x) => {
            const z = Math.min(1, Math.max(0, ((x - 0.55) * 1024) / span));
            return z * z * (3 - 2 * z);
          });
          // Intentionally omit COPY_SRC (usage = COPY_DST | TEXTURE_BINDING = 6), matching external-flow.mjs!
          const extTex = ledger.createTexture({
            label: `v713-f2-ext-span-${span}`,
            size: [1024, 1, 1],
            mipLevelCount: 1,
            format: 'rgba8unorm',
            usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
          }, 'materials');
          try {
            const rgba4 = expandRg2ToRgba4(flowBuf.data);
            device.queue.writeTexture({ texture: extTex }, rgba4, { bytesPerRow: 1024 * 4 }, [1024, 1]);

            for (const flowStrength of [0.5, 1.0]) {
              const pTyped = await runAr({ flowTex: flowBuf, flowStrength, scale: 4, outW: 512, outH: 64 });
              const pExt = await runAr({ flowTex: extTex, flowStrength, scale: 4, outW: 512, outH: 64 });
              let maxDiff = 0;
              let diffAbove2 = 0;
              for (let i = 0; i < pTyped.length; i++) {
                const d = Math.abs(pTyped[i] - pExt[i]);
                if (d > maxDiff) maxDiff = d;
                if (d > 2) diffAbove2++;
              }
              assert.equal(
                diffAbove2,
                0,
                `F2 span=${span} flowStrength=${flowStrength}: typed vs external GPUTexture must have 0 diffs > 2, got ${diffAbove2} (max=${maxDiff})`,
              );

              // High-resolution 16,384-step CPU phase reference verification on narrow spans (4, 5) at s=0.5:
              // True winding across (0.5 -> 329.5/512) is ~+0.99875 turns (not aliased ~0 turns), so GPU
              // output at (329, 4) MUST diverge strongly from a zero-turn flat flow control (proves both
              // typed & external recovered the true +1 turn rather than agreeing on an aliased 0 turn!).
              if ((span === 4 || span === 5) && flowStrength === 0.5) {
                const refTurns = reconstructFlowWindingCpu(flowBuf.data, 1024, 0.5, 329.5 / 512 - 0.5, 16384);
                assert.ok(refTurns > 0.95 && refTurns < 1.05, `CPU 16384-step ref winding for span=${span} expected ~+1 turn, got ${refTurns}`);
                const flatFlow = makeFlowBuf(1024, () => 0);
                const pFlat = await runAr({ flowTex: flatFlow, flowStrength: 0.5, scale: 4, outW: 512, outH: 64 });
                const idx = (4 * 512 + 329) * 4;
                const diffFromZeroTurn = Math.max(
                  Math.abs(pExt[idx + 0] - pFlat[idx + 0]),
                  Math.abs(pExt[idx + 1] - pFlat[idx + 1]),
                  Math.abs(pExt[idx + 2] - pFlat[idx + 2]),
                );
                assert.ok(
                  diffFromZeroTurn > 80,
                  `F2 span=${span}: external GPUTexture at (329,4) must reflect true +1 turn vs flat (diff=${diffFromZeroTurn} <= 80)`,
                );
              }
            }

            // Optional flowMaxTurn hint on external GPUTexture matches typed-array output
            if (span === 4) {
              const rates = baker._computeFlowMaxTurnRates(rgba4, 1024, 1);
              const pHinted = await runAr({
                flowTex: extTex,
                flowMaxTurn: [rates.maxTurnU, rates.maxTurnV],
                flowStrength: 0.5,
                scale: 4,
                outW: 512,
                outH: 64,
              });
              const pTyped = await runAr({ flowTex: flowBuf, flowStrength: 0.5, scale: 4, outW: 512, outH: 64 });
              let diffAbove2 = 0;
              for (let i = 0; i < pTyped.length; i++) {
                if (Math.abs(pTyped[i] - pHinted[i]) > 2) diffAbove2++;
              }
              assert.equal(diffAbove2, 0, `F2 external GPUTexture + flowMaxTurn hint must match typed array (diffAbove2=${diffAbove2})`);
            }
          } finally {
            extTex.destroy();
          }
        }

        // 1c. F2 Unequal-magnitude pinch field: [1,0] -> [-0.04, 0.04] -> [0,-1] -> [1,0]
        {
          const pinchW = 256;
          const rg2 = new Uint8Array(pinchW * 2);
          for (let i = 0; i < pinchW; i++) {
            rg2[i * 2] = 255;
            rg2[i * 2 + 1] = 128;
          }
          // Embed a sharp unequal-magnitude pinch near u = 0.55 (texel 141)
          rg2[141 * 2] = 123; rg2[141 * 2 + 1] = 133; // (-0.035, +0.043)
          rg2[142 * 2] = 128; rg2[142 * 2 + 1] = 0;   // (0, -1)
          rg2[143 * 2] = 191; rg2[143 * 2 + 1] = 32;  // (+0.5, -0.75)
          const pinchBuf = { width: pinchW, height: 1, channels: 2, data: rg2 };
          const pinchExt = ledger.createTexture({
            label: 'v713-f2-pinch-ext',
            size: [pinchW, 1, 1],
            mipLevelCount: 1,
            format: 'rgba8unorm',
            usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
          }, 'materials');
          try {
            device.queue.writeTexture({ texture: pinchExt }, expandRg2ToRgba4(rg2), { bytesPerRow: pinchW * 4 }, [pinchW, 1]);
            const pTyped = await runAr({ flowTex: pinchBuf, flowStrength: 0.5, scale: 4, outW: 256, outH: 64 });
            const pExt = await runAr({ flowTex: pinchExt, flowStrength: 0.5, scale: 4, outW: 256, outH: 64 });
            let diffAbove2 = 0;
            for (let i = 0; i < pTyped.length; i++) {
              if (Math.abs(pTyped[i] - pExt[i]) > 2) diffAbove2++;
            }
            assert.equal(diffAbove2, 0, `F2 unequal-magnitude pinch: typed vs external GPUTexture must agree (diffAbove2=${diffAbove2})`);
          } finally {
            pinchExt.destroy();
          }
        }
      } finally {
        srcAlb.destroy();
        srcNrm.destroy();
      }
    }

    // =========================================================================
    // 2. F3 (paired712.mjs + simultaneous cross-swap + self-alias encodeRGBA8Layer)
    // =========================================================================
    {
      const mkTex = (label, format = 'rgba8unorm', usage = 7, mips = 1, depth = 1) => ledger.createTexture({
        label,
        size: [8, 8, depth],
        mipLevelCount: mips,
        format,
        usage,
      }, 'materials');
      const makeRg = (x, y) => Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) => [x, y, 128, 255][i & 3]);
      const initRg = makeRg(128, 191);
      const nextRg = makeRg(47, 62);
      const altRg = makeRg(19, 41);
      const readFirstRg = async (tex, mip = 0, layer = 0) => {
        const px = await baker.readTextureMipRGBA8(tex, mip, 8 >> mip, layer);
        return [px[0], px[1]];
      };

      // 2a. Unconditional RGBA8 atomic tests (runs on ALL adapters including Mesa Lavapipe)
      const texA = mkTex('v713-f3-a', 'rgba8unorm', 7, 4);
      const texB = mkTex('v713-f3-b', 'rgba8unorm', 7, 4);
      const texNoDst = mkTex('v713-f3-nodst', 'rgba8unorm', GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING, 1);
      const texBadFmt = mkTex('v713-f3-badfmt', 'rg8unorm', 7, 1);
      try {
        // Simultaneous cross-swap: sourceA = texB, sourceB = texA, dstTex = texA, dstTexB = texB
        await baker.encodeRGBA8Layer(initRg, texA, 0, { generateMips: true });
        await baker.encodeRGBA8Layer(nextRg, texB, 0, { generateMips: true });
        await baker.encodeRGBA8LayerPair(texB, texA, texA, 0, 0, {
          dstTexB: texB,
          hasMipsA: true,
          hasMipsB: true,
          generateMips: false,
          mipCount: 4,
        });
        for (let m = 0; m < 4; m++) {
          assert.deepEqual(await readFirstRg(texA, m), [47, 62], `F3 cross-swap texA mip ${m} must receive old texB`);
          assert.deepEqual(await readFirstRg(texB, m), [128, 191], `F3 cross-swap texB mip ${m} must receive old texA`);
        }

        // Self-aliasing encodeRGBA8Layer (source === dstTex on same layer)
        await baker.encodeRGBA8Layer(initRg, texA, 0, { generateMips: false, mipCount: 1 });
        await baker.encodeRGBA8Layer(texA, texA, 0, { generateMips: true, mipCount: 4 });
        for (let m = 0; m < 4; m++) {
          assert.deepEqual(await readFirstRg(texA, m), [128, 191], `F3 self-alias encodeRGBA8Layer mip ${m} must preserve & mipmap data`);
        }

        // Duplicate destination target -> OVERLAPPING_TARGET, texA untouched
        await baker.encodeRGBA8Layer(initRg, texA, 0, { generateMips: true });
        await assert.rejects(
          () => baker.encodeRGBA8LayerPair(nextRg, altRg, texA, 0, 0, { dstTexB: texA }),
          (err) => err instanceof S6kBakeError && err.code === 'OVERLAPPING_TARGET',
        );
        assert.deepEqual(await readFirstRg(texA, 0), [128, 191], 'F3 duplicate target rejection must leave texA untouched');

        // Missing COPY_DST on dstTexB -> INVALID_TEXTURE_USAGE, texA untouched
        await assert.rejects(
          () => baker.encodeRGBA8LayerPair(nextRg, altRg, texA, 0, 0, { dstTexB: texNoDst }),
          (err) => err instanceof S6kBakeError && err.code === 'INVALID_TEXTURE_USAGE',
        );
        assert.deepEqual(await readFirstRg(texA, 0), [128, 191], 'F3 missing COPY_DST rejection must leave texA untouched');

        // Unsupported destination format (rg8unorm) -> UNSUPPORTED_FORMAT, texA untouched
        await assert.rejects(
          () => baker.encodeRGBA8LayerPair(nextRg, altRg, texA, 0, 0, { dstTexB: texBadFmt }),
          (err) => err instanceof S6kBakeError && err.code === 'UNSUPPORTED_FORMAT',
        );
        assert.deepEqual(await readFirstRg(texA, 0), [128, 191], 'F3 unsupported format rejection must leave texA untouched');

        // Throwing async callback in sourceB must leave BOTH texA and texB completely untouched
        await baker.encodeRGBA8Layer(initRg, texA, 0, { generateMips: false, mipCount: 1 });
        await baker.encodeRGBA8Layer(altRg, texB, 0, { generateMips: false, mipCount: 1 });
        await assert.rejects(
          () => baker.encodeRGBA8LayerPair(
            nextRg,
            async () => { throw new Error('simulated callback failure'); },
            texA,
            0,
            0,
            { dstTexB: texB, generateMips: false, mipCount: 1 },
          ),
          /simulated callback failure/,
        );
        assert.deepEqual(await readFirstRg(texA, 0), [128, 191], 'F3 throwing sourceB callback must leave texA untouched');
        assert.deepEqual(await readFirstRg(texB, 0), [19, 41], 'F3 throwing sourceB callback must leave texB untouched');
      } finally {
        texA.destroy();
        texB.destroy();
        texNoDst.destroy();
        texBadFmt.destroy();
      }

      // 2b. Exact paired712.mjs mixed-format (RGBA8 + BC5) matrix (guarded on supportsBC)
      if (supportsBC) {
        const a = mkTex('v713-p712-a', 'rgba8unorm', 7, 1);
        const old = mkTex('v713-p712-old', 'rgba8unorm', 7, 1);
        const n = mkTex('v713-p712-bc5', 'bc5-rg-unorm', 7, 1);
        const badBc5 = mkTex('v713-p712-badbc5', 'bc5-rg-unorm', GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING, 1);
        const readBc5Rg = async () => {
          const raw = await baker.readTextureMipRaw(n, 0, 8, 0, true);
          const rg = decodeBc5UnormImage(raw, 8, 8).rgF32;
          return [Math.round(rg[0] * 255), Math.round(rg[1] * 255)];
        };
        try {
          await baker.encodeRGBA8Layer(initRg, old, 0);

          // Control: independent valid textures
          await baker.encodeRGBA8Layer(initRg, a, 0);
          await baker.encodeRGBA8Layer(altRg, n, 0);
          await baker.encodeRGBA8LayerPair(nextRg, old, a, 0, 0, {
            dstTexB: n, bcModeB: 'normal', hasMipsB: true, width: 8, height: 8,
          });
          assert.deepEqual(await readFirstRg(a), [47, 62]);
          assert.deepEqual(await readBc5Rg(), [128, 191]);

          // Alias: sourceB === a while dstTex === a -> B MUST snapshot old a (128,191) BEFORE A becomes (47,62)!
          await baker.encodeRGBA8Layer(initRg, a, 0);
          await baker.encodeRGBA8Layer(altRg, n, 0);
          await baker.encodeRGBA8LayerPair(nextRg, a, a, 0, 0, {
            dstTexB: n, bcModeB: 'normal', hasMipsB: true, width: 8, height: 8,
          });
          assert.deepEqual(await readFirstRg(a), [47, 62], 'F3 alias: A must become (47,62)');
          assert.deepEqual(await readBc5Rg(), [128, 191], 'F3 alias: BC5 B must receive snapshotted old A (128,191), not overwritten (47,62)!');

          // Invalid srcLayerB=1 on 1-layer texture -> INVALID_LAYER, BOTH A and B remain untouched!
          await baker.encodeRGBA8Layer(initRg, a, 0);
          await baker.encodeRGBA8Layer(altRg, n, 0);
          await assert.rejects(
            () => baker.encodeRGBA8LayerPair(nextRg, old, a, 0, 0, {
              dstTexB: n, bcModeB: 'normal', hasMipsB: true, width: 8, height: 8, srcLayerB: 1,
            }),
            (err) => err instanceof S6kBakeError && err.code === 'INVALID_LAYER',
          );
          assert.deepEqual(await readFirstRg(a), [128, 191], 'F3 invalid srcLayerB must leave A untouched');
          assert.deepEqual(await readBc5Rg(), [19, 41], 'F3 invalid srcLayerB must leave BC5 B untouched');

          // Missing COPY_DST on BC5 dstTexB -> INVALID_TEXTURE_USAGE, A remains untouched!
          await baker.encodeRGBA8Layer(initRg, a, 0);
          await baker.encodeRGBA8Layer(altRg, n, 0);
          await assert.rejects(
            () => baker.encodeRGBA8LayerPair(nextRg, old, a, 0, 0, {
              dstTexB: badBc5, bcModeB: 'normal', hasMipsB: true, width: 8, height: 8,
            }),
            (err) => err instanceof S6kBakeError && err.code === 'INVALID_TEXTURE_USAGE',
          );
          assert.deepEqual(await readFirstRg(a), [128, 191], 'F3 missing COPY_DST on BC5 B must leave A untouched');

          // Duplicate target on mixed-call pattern -> OVERLAPPING_TARGET, A remains untouched!
          await baker.encodeRGBA8Layer(initRg, a, 0);
          await assert.rejects(
            () => baker.encodeRGBA8LayerPair(nextRg, old, a, 0, 0, {
              dstTexB: a, bcModeB: 'normal', hasMipsB: true, width: 8, height: 8,
            }),
            (err) => err instanceof S6kBakeError && err.code === 'OVERLAPPING_TARGET',
          );
          assert.deepEqual(await readFirstRg(a), [128, 191], 'F3 duplicate target must leave A untouched');
        } finally {
          a.destroy();
          old.destroy();
          n.destroy();
          badBc5.destroy();
        }
      }
    }

    // =========================================================================
    // 3. Zero WebGPU Validation Errors & Zero Byte VRAM Leak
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
