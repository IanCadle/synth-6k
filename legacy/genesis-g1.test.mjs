// =============================================================================
// Project Genesis 500K — Independent G0/G1 Acceptance Test Suite
// Owned by @genesis-verifier. Run with: node --test test/genesis-g1.test.mjs
//
// Env knobs:
//   GENESIS_STRICT=1        Fail if implementation/dist files are missing (CI/G1 gate)
//   GENESIS_MAT_SIZE=1024   Material audit resolution (default 1024 for fast test; 4096 for full G1)
//   GENESIS_RUN_FLIGHT=1    Run full Chrome G1 decision flight + 3D bidirectional flicker
//   GENESIS_VERIFY_SEED=... Optional explicit seed (otherwise random cryptographic seed)
// =============================================================================

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  auditCc0Integrity,
  auditMaterialsDawn,
  auditStaticPolicyR1AndReleaseContract,
  createPythonWorker,
  DIST_HTML,
  G4_BYTE_CAP,
  GENESIS_MATERIAL_SPECS,
  PROJECT_ROOT,
  runG1DecisionFlight,
  runIndependentRebuild,
  runOfflineLaunchAudit,
} from '../tools/verify-g1.mjs';

const STRICT = process.env.GENESIS_STRICT === '1';
const RUN_FLIGHT = process.env.GENESIS_RUN_FLIGHT === '1' || STRICT;
const MAT_SIZE = Number(process.env.GENESIS_MAT_SIZE || '1024');

test('1. Preserved 4K CC0 reference scans remain completely untouched', () => {
  const cc0 = auditCc0Integrity();
  assert.ok(cc0.exists, 'CC0 sources.json must exist at read-only reference directory');
  assert.equal(cc0.fileCount, 35, 'Expected all 35 CC0 reference JPEGs');
  assert.deepEqual(cc0.mismatches, [], `CC0 reference files were altered: ${JSON.stringify(cc0.mismatches)}`);
});

test('2. Verifier self-test: 3D depth-reprojected bidirectional flicker, mod-4 beat detector & 3x3 spatial patch SWD', async () => {
  const py = createPythonWorker();
  const tmp = path.join(os.tmpdir(), `genesis-verifier-selftest-${Date.now()}`);
  mkdirSync(tmp, { recursive: true });
  try {
    // (a) Synthetic 3D Infinite Reversed-Z camera-relative test:
    // Camera A at (0, 2, 10) looking -Z toward textured wall at z=0 (dist=10m);
    // Camera B moves forward 1m to (0, 2, 9) looking -Z, with a foreground occluder moving across part of frame + water strip!
    const W = 96;
    const H = 64;
    const near = 0.15;
    const fovY = Math.PI / 3;
    const aspect = W / H;
    const f = 1 / Math.tan(fovY * 0.5);

    // Infinite Reversed-Z RH look down -Z (x right, y up, z backward; camera-relative view = Identity!)
    // clip = [f/aspect * x, f * y, near, -z]  =>  ndc.z = near / (-z) in (0, 1]
    // Column-major mat4x4f:
    const vpRel = [
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, 0, -1,
      0, 0, near, 0,
    ];
    // Exact inverse (column-major):
    // inv * [ndc_x, ndc_y, ndc_z, 1] = [ndc_x * aspect/f, ndc_y / f, -1, ndc_z / near]
    // Dividing by w = ndc_z / near gives rel = [ndc_x*(aspect/f)*(near/ndc_z), ndc_y*(1/f)*(near/ndc_z), -near/ndc_z]
    const invVpRel = [
      aspect / f, 0, 0, 0,
      0, 1 / f, 0, 0,
      0, 0, 0, 1 / near,
      0, 0, -1, 0,
    ];

    const renderSyntheticFrame = (camZ, { popOffset = 0, waterWavePhase = 0 } = {}) => {
      const rgba = new Uint8Array(W * H * 4);
      const depthSolid = new Float32Array(W * H);
      const depthFull = new Float32Array(W * H);
      const camY = 2.0;

      for (let pyIdx = 0; pyIdx < H; pyIdx++) {
        const ndcY = 1 - 2 * ((pyIdx + 0.5) / H);
        for (let pxIdx = 0; pxIdx < W; pxIdx++) {
          const ndcX = 2 * ((pxIdx + 0.5) / W) - 1;
          const dirX = ndcX * (aspect / f);
          const dirY = ndcY / f;
          const dirZ = -1.0;

          // Wall at world z = 0 => t_wall = camZ (since ray z = camZ - t)
          const tWall = camZ;
          const wx = dirX * tWall;
          const wy = camY + dirY * tWall;

          // Small foreground pillar at world z = 4, x in [-0.6, 0.6] (creates real disocclusion!)
          const tPillar = camZ - 4.0;
          const pxW = dirX * tPillar;
          const hitPillar = tPillar > near && pxW >= -0.6 && pxW <= 0.6 && pyIdx > 10;

          const tSolid = hitPillar ? tPillar : tWall;
          const zSolid = near / tSolid;
          depthSolid[pyIdx * W + pxIdx] = zSolid;

          // Bottom water plane at world y = 0.0 (closer than wall for lower rows)
          const tWater = dirY < -1e-4 ? (0.0 - camY) / dirY : 1e9;
          const isWater = tWater > near && tWater < tSolid;
          depthFull[pyIdx * W + pxIdx] = isWater ? (near / tWater) : zSolid;

          let r, g, b;
          if (isWater) {
            const glint = 0.5 + 0.4 * Math.sin(pxIdx * 0.6 + waterWavePhase);
            r = Math.round(glint * 255);
            g = Math.round(glint * 240);
            b = 220;
          } else if (hitPillar) {
            r = 90; g = 75; b = 65;
          } else {
            // Smooth world-anchored surface albedo on wall z=0 (identical world point in A and B!)
            const pat = 0.45 + 0.25 * Math.sin(wx * 1.1) * Math.cos(wy * 1.1) + popOffset;
            const v = Math.max(0, Math.min(255, Math.round(pat * 255)));
            r = v; g = v; b = v;
          }
          const off = (pyIdx * W + pxIdx) * 4;
          rgba[off] = r; rgba[off + 1] = g; rgba[off + 2] = b; rgba[off + 3] = 255;
        }
      }
      return { rgba, depthSolid, depthFull, cam: { viewProjRel: vpRel, invViewProjRel: invVpRel, camPos: [0, camY, camZ], width: W, height: H, near } };
    };

    const fA = renderSyntheticFrame(10.0, { popOffset: 0.0, waterWavePhase: 0.0 });
    const fB_clean = renderSyntheticFrame(9.0, { popOffset: 0.0, waterWavePhase: 2.4 });
    const fB_pop = renderSyntheticFrame(9.0, { popOffset: 0.20, waterWavePhase: 2.4 });

    const saveF = (name, fr) => {
      const rp = path.join(tmp, `${name}.rgba`);
      const df = path.join(tmp, `${name}.df`);
      const ds = path.join(tmp, `${name}.ds`);
      writeFileSync(rp, fr.rgba);
      writeFileSync(df, Buffer.from(fr.depthFull.buffer));
      writeFileSync(ds, Buffer.from(fr.depthSolid.buffer));
      return { label: name, width: W, height: H, camera: fr.cam, rgbaPath: rp, depthFullPath: df, depthSolidPath: ds };
    };

    const bA = saveF('A', fA);
    const bBclean = saveF('B_clean', fB_clean);
    const bBpop = saveF('B_pop', fB_pop);

    const resClean = await py.call({ op: 'flicker_3d', frames: [bA, bBclean] });
    const resPop = await py.call({ op: 'flicker_3d', frames: [bA, bBpop] });

    assert.ok(resClean.pairs[0].matrixInvErrMax < 1e-10, `Matrix inverse error too high: ${resClean.pairs[0].matrixInvErrMax}`);
    assert.ok(resClean.summary.staticSolidMeanBidirRms < 0.008, `Clean static 3D reprojection RMS too high: ${resClean.summary.staticSolidMeanBidirRms}`);
    assert.ok(resClean.summary.waterMeanBidirRms > 0.05, `Moving water should be isolated with high RMS, got ${resClean.summary.waterMeanBidirRms}`);
    assert.ok(resPop.summary.staticSolidMeanBidirRms > 0.08, `Injected 0.20 pop MUST be caught by 3D flicker detector, got ${resPop.summary.staticSolidMeanBidirRms}`);

    // (b) Synthetic period-4 beat & 3x3 Spatial Patch SWD pixel-shuffle discrimination test!
    const sz = 64;
    const makeTex = (mode) => {
      const t0 = new Uint8Array(sz * sz * 4);
      const t1 = new Uint8Array(sz * sz * 4);
      for (let y = 0; y < sz; y++) {
        for (let x = 0; x < sz; x++) {
          let val;
          if (mode === 'beat4') val = ((x & 3) === 3) ? 210 : 110;
          else if (mode === 'stripe') val = ((x >> 3) & 1) ? 210 : 70;
          else val = Math.round(128 + 40 * Math.sin((2 * Math.PI * x) / sz) * Math.cos((2 * Math.PI * y) / sz));
          const o = (y * sz + x) * 4;
          t0[o] = val; t0[o + 1] = val; t0[o + 2] = val; t0[o + 3] = 180;
          t1[o] = 128; t1[o + 1] = 128; t1[o + 2] = 220; t1[o + 3] = val;
        }
      }
      if (mode === 'shuffled_stripe') {
        // Exact same pixel multiset as 'stripe', randomly permuted!
        let seed = 1337;
        for (let i = sz * sz - 1; i > 0; i--) {
          seed = (seed * 1664525 + 1013904223) >>> 0;
          const j = seed % (i + 1);
          for (let c = 0; c < 4; c++) {
            const tmp0 = t0[i * 4 + c]; t0[i * 4 + c] = t0[j * 4 + c]; t0[j * 4 + c] = tmp0;
          }
        }
      }
      const p0 = path.join(tmp, `${mode}_t0.raw`);
      const p1 = path.join(tmp, `${mode}_t1.raw`);
      writeFileSync(p0, t0);
      writeFileSync(p1, t1);
      return { p0, p1 };
    };
    const beat = makeTex('beat4');
    const clean = makeTex('clean');
    const stripe = makeTex('stripe');
    // Build shuffled version from stripe bytes directly
    const s0 = new Uint8Array(sz * sz * 4);
    const s1 = new Uint8Array(sz * sz * 4);
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        const val = ((x >> 3) & 1) ? 210 : 70;
        const o = (y * sz + x) * 4;
        s0[o] = val; s0[o + 1] = val; s0[o + 2] = val; s0[o + 3] = 180;
        s1[o] = 128; s1[o + 1] = 128; s1[o + 2] = 220; s1[o + 3] = val;
      }
    }
    let st = 4242;
    for (let i = sz * sz - 1; i > 0; i--) {
      st = (st * 1664525 + 1013904223) >>> 0;
      const j = st % (i + 1);
      for (let c = 0; c < 4; c++) {
        const t = s0[i * 4 + c]; s0[i * 4 + c] = s0[j * 4 + c]; s0[j * 4 + c] = t;
      }
    }
    const shufP0 = path.join(tmp, 'shuf_t0.raw');
    const shufP1 = path.join(tmp, 'shuf_t1.raw');
    writeFileSync(shufP0, s0);
    writeFileSync(shufP1, s1);

    const aBeat = await py.call({ op: 'audit_mip', mip: 0, w: sz, genT0: beat.p0, genT1: beat.p1 });
    const aClean = await py.call({ op: 'audit_mip', mip: 0, w: sz, genT0: clean.p0, genT1: clean.p1 });
    assert.ok(aBeat.seams.maxMod4Beat > 10.0, `Period-4 beat detector failed to flag mod-4 artifact: ${aBeat.seams.maxMod4Beat}`);
    assert.ok(aClean.seams.maxMod4Beat < 1.05, `Clean torus triggered false mod-4 beat: ${aClean.seams.maxMod4Beat}`);

    const aSame = await py.call({ op: 'audit_mip', mip: 0, w: sz, genT0: stripe.p0, genT1: stripe.p1, refT0: stripe.p0, refT1: stripe.p1, refH: sz, refW: sz, seed: 99 });
    const aShuf = await py.call({ op: 'audit_mip', mip: 0, w: sz, genT0: shufP0, genT1: shufP1, refT0: stripe.p0, refT1: stripe.p1, refH: sz, refW: sz, seed: 99 });
    assert.ok(aShuf.swd7d < 0.05, `Expected 1-px SWD to be shuffle-invariant (~0), got ${aShuf.swd7d}`);
    assert.ok(aShuf.spatialPatchSwd.mean > aSame.spatialPatchSwd.mean + 0.15,
      `3x3 Spatial Patch SWD MUST detect pixel shuffling (same=${aSame.spatialPatchSwd.mean}, shuf=${aShuf.spatialPatchSwd.mean})`);
  } finally {
    py.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('3. Release Contract, Policy R1, Byte Ledger (650 KB hard limit), Independent Rebuild & Offline file:/// Launch', async (t) => {
  if (!existsSync(DIST_HTML)) {
    if (STRICT) assert.fail(`Missing ${DIST_HTML} under GENESIS_STRICT=1`);
    t.skip('dist/genesis.html not built yet');
    return;
  }

  const py = createPythonWorker();
  const tmpScratch = path.join(os.tmpdir(), `genesis-rebuild-test-${Date.now()}`);
  mkdirSync(tmpScratch, { recursive: true });
  try {
    const contract = auditStaticPolicyR1AndReleaseContract(DIST_HTML);
    assert.ok(contract.policyR1.passed, `Policy R1 violations: ${JSON.stringify(contract.policyR1.findings)}`);
    assert.ok(contract.html.underG4Cap, `dist/genesis.html (${contract.html.exactDecimalBytes} B) exceeds 650,000 B hard cap!`);
    assert.ok(contract.html.cleanOfflinePayload, `Release HTML failed clean offline payload scan: urls=${JSON.stringify(contract.html.externalUrlMatches)}, tags=${JSON.stringify(contract.html.forbiddenTags)}`);

    const rebuild = runIndependentRebuild(tmpScratch);
    if (rebuild.ran) {
      assert.equal(rebuild.exitCode, 0, `Independent source rebuild failed: ${rebuild.stderr}`);
      assert.ok(rebuild.rebuiltBytes <= G4_BYTE_CAP, `Independent rebuild exceeds ${G4_BYTE_CAP} B`);
      assert.ok(
        rebuild.matchesDist,
        `Stale dist/genesis.html detected! Rebuilt SHA-256 (${rebuild.rebuiltSha256}, ${rebuild.rebuiltBytes} B) != dist/genesis.html (${contract.html.sha256}, ${contract.html.exactDecimalBytes} B). Run npm run build.`,
      );
    }

    const offline = await runOfflineLaunchAudit({ htmlPath: DIST_HTML, outDir: tmpScratch, py });
    assert.ok(offline.directFileLaunch, 'Direct file:/// launch audit must run');
    assert.ok(!offline.directFileLaunch.error,'Offline browser launch failed: '+offline.directFileLaunch.error);
    assert.equal(offline.directFileLaunch.network?.nonDocumentRequestCount, 0,
      `Direct offline launch made non-document network requests: ${JSON.stringify(offline.directFileLaunch.network?.nonDocumentRequests)}`);
    assert.equal(offline.directFileLaunch.network?.subresourceTransferBytes, 0,
      `Direct offline launch transferred ${offline.directFileLaunch.network?.subresourceTransferBytes} B`);
    assert.equal(offline.directFileLaunch.consoleErrorCount, 0,
      `Direct offline launch produced console/WebGPU errors: ${JSON.stringify(offline.directFileLaunch.errors)}`);
    assert.ok(offline.directFileLaunch.passed, `Direct offline file:/// launch failed: ${JSON.stringify(offline.directFileLaunch)}`);
  } finally {
    py.close();
    rmSync(tmpScratch, { recursive: true, force: true });
  }
});

test('4. Bug-Fixed Synth-6K Material & Math Audit on RTX 3060 Dawn WebGPU (ASTRA #2-#6)', async (t) => {
  const hasMat = existsSync(path.join(PROJECT_ROOT, 'src', 'materials.js')) && existsSync(path.join(PROJECT_ROOT, 'src', 'presets.js'));
  if (!hasMat) {
    if (STRICT) assert.fail('src/materials.js or src/presets.js missing under GENESIS_STRICT=1');
    t.skip('src/materials.js / src/presets.js not landed yet');
    return;
  }

  const tmpScratch = path.join(os.tmpdir(), `genesis-mat-test-${Date.now()}`);
  mkdirSync(tmpScratch, { recursive: true });
  try {
    const rep = await auditMaterialsDawn({ size: MAT_SIZE, outDir: tmpScratch, scratchDir: tmpScratch, py: null });
    assert.ok(!rep.skipped, `Material audit skipped: ${rep.reason}`);

    // Preset schema & left-half holdout check
    for (const spec of GENESIS_MATERIAL_SPECS) {
      assert.ok(rep.presetSchemaAudit[spec.id]?.passed, `Preset schema audit failed for ${spec.id}: ${JSON.stringify(rep.presetSchemaAudit[spec.id])}`);
    }
    if (rep.extractorHoldoutCheck.exists) {
      assert.ok(rep.extractorHoldoutCheck.restrictsLeftHalf, 'tools/extract-genesis-presets.mjs must strictly train on left half (x < 2048)');
    }

    // Wavelet impulse reconstruction (<1e-6)
    assert.ok(rep.impulse, 'verifyWaveletImpulse() must be implemented');
    assert.ok(rep.impulse.maxAbsErr < 1e-6, `Wavelet impulse error ${rep.impulse.maxAbsErr} >= 1e-6`);
    assert.ok(Math.abs(rep.impulse.energyRatio - 1.0) < 1e-4, `Wavelet energyRatio ${rep.impulse.energyRatio} drifted`);

    // Exact cavity endpoints (#5: V=0, V=1e-8, (0,1,1))
    assert.ok(rep.cavityEndpoints?.passed, `Cavity endpoint check failed: ${JSON.stringify(rep.cavityEndpoints)}`);

    // Real GpuResourceLedger zero-leak verification
    assert.equal(rep.finalLedgerAfterDispose.liveBytes, 0, `Baker leaked GPU memory: ${rep.finalLedgerAfterDispose.liveBytes} B`);
    assert.equal(rep.finalLedgerAfterDispose.activeHandles, 0, `Baker leaked GPU handles: ${rep.finalLedgerAfterDispose.activeHandles}`);

    for (const spec of GENESIS_MATERIAL_SPECS) {
      const mr = rep.materials[spec.id];
      assert.ok(mr, `Missing material audit for ${spec.id}`);

      // Mode-Q bit-exact 0-pixel mismatch vs monolithic (NEW-M2)
      assert.ok(mr.modeQDiff?.bitExact, `${spec.id}: Mode-Q quadrant join mismatch (${mr.modeQDiff?.diffPixelCount} px, maxDiff=${mr.modeQDiff?.maxChannelAbsDiff})`);

      // All-mip normal hemisphere (Nx^2 + Ny^2 < 1.0) & zero non-finite
      assert.equal(mr.summary.totalNormalHemisphereViolations, 0, `${spec.id}: Nx^2+Ny^2 >= 1.0 violation across mips (max=${mr.summary.maxNormalXYNormSqAllMips})`);
      assert.equal(mr.summary.totalNonFinite, 0, `${spec.id}: non-finite texels detected`);

      // Unwrapped U/V wrap + Stage-1 central-FD gradients (#2)
      if (mr.gradWrap) {
        assert.equal(mr.gradWrap.nonFinite ?? 0, 0, `${spec.id}: non-finite gradients`);
        assert.ok((mr.gradWrap.maxWrapErrU ?? mr.gradWrap.maxWrapErr ?? 0) < 1e-4, `${spec.id}: unwrapped U wrap error too high`);
        assert.ok((mr.gradWrap.maxWrapErrV ?? mr.gradWrap.maxWrapErr ?? 0) < 1e-4, `${spec.id}: unwrapped V wrap error too high`);
      }

      // Real 2D-Newton T-junction active intersections (volcanic_rock, #3 / NEW-M1)
      if (spec.id === 'volcanic_rock') {
        assert.ok(mr.tJunction, 'verifyTJunctionIntersections() required for volcanic_rock');
        assert.ok(mr.tJunction.intersectionCount >= 32, `Too few active T-junction intersections: ${mr.tJunction.intersectionCount}`);
        assert.equal(mr.tJunction.nanCount, 0, 'T-junction NaN detected');
        assert.ok(mr.tJunction.parallelGuardPass, 'T-junction parallel-normal guard failed');
        assert.ok(mr.tJunction.medianDeg >= 70 && mr.tJunction.medianDeg <= 105,
          `T-junction median angle ${mr.tJunction.medianDeg} deg outside [70, 105] deg (sign inversion bug if ~27 deg!)`);
      }

      // Per-channel seams & period-4 beat elimination at hi-res mips (w >= 512) + border variance (#2)
      // (Note: pier_timber has 7 vertical plank kerfs along U, so gate V grain axis on pier_timber and both axes on isotropic rock/sand!)
      if (spec.id === 'pier_timber') {
        const s0 = mr.mips[0].seams;
        const maxMod4V = Math.max(...Object.values(s0.mod4BeatRatioV));
        assert.ok(maxMod4V <= 1.20, `${spec.id}: mip-0 vertical V period-4 beat detected (${maxMod4V.toFixed(3)}x > 1.20x)`);
      } else {
        assert.ok((mr.summary.maxMod4BeatHiRes ?? mr.summary.mip0MaxMod4Beat) <= 1.20,
          `${spec.id}: hi-res period-4 beat artifact detected (${mr.summary.maxMod4BeatHiRes}x > 1.20x)`);
        assert.ok((mr.summary.mip0MaxQuadDev ?? 0) <= 0.20,
          `${spec.id}: mip-0 quadrant join deviation ${mr.summary.mip0MaxQuadDev} > 0.20`);
      }
      assert.ok(Math.abs(mr.summary.mip0BorderVarRatioMean - 1.0) <= 0.08, `${spec.id}: border variance ratio ${mr.summary.mip0BorderVarRatioMean} drifted`);

      // Pre-pack radiance parity & white-furnace hemispherical quadrature <= 1.0 (#5)
      if (mr.furnaceAndParity.prePackParity) {
        assert.ok(mr.furnaceAndParity.prePackParity.passed, `${spec.id}: pre-pack radiance parity failed: ${JSON.stringify(mr.furnaceAndParity.prePackParity)}`);
      }
      assert.ok(mr.furnaceAndParity.whiteFurnace.passed, `${spec.id}: white-furnace directional reflectance > 1.0: ${JSON.stringify(mr.furnaceAndParity.whiteFurnace)}`);

      // Independent 512^2 64-dir Horizon-AO R^2 (#6)
      if (mr.horizonAoR2) {
        assert.ok(mr.horizonAoR2.bestR2 >= 0.50, `${spec.id}: 512^2 64-dir AO R^2 too low (${mr.horizonAoR2.bestR2.toFixed(3)})`);
      }
    }
  } finally {
    rmSync(tmpScratch, { recursive: true, force: true });
  }
});

test('5. G1 Decision Flight, Determinism & True 3D Depth-Reprojected Bidirectional Flicker', async (t) => {
  if (!RUN_FLIGHT || !existsSync(DIST_HTML)) {
    if (STRICT) assert.fail('Cannot run G1 flight: dist/genesis.html missing under GENESIS_STRICT=1');
    t.skip('Set GENESIS_RUN_FLIGHT=1 once dist/genesis.html is built');
    return;
  }

  const py = createPythonWorker();
  const tmpScratch = path.join(os.tmpdir(), `genesis-flight-test-${Date.now()}`);
  mkdirSync(tmpScratch, { recursive: true });
  try {
    const fl = await runG1DecisionFlight({ htmlPath: DIST_HTML, outDir: tmpScratch, scratchDir: tmpScratch, width: 960, height: 540, py });
    assert.equal(fl.consoleErrorCount, 0, `Flight produced console/WebGPU errors: ${JSON.stringify(fl.errors)}`);
    assert.ok(fl.determinism.bitIdenticalAfterReverse, 'World object IDs/transforms MUST be bit-identical after fast reverse to origin');
    assert.ok(fl.determinism.bitIdenticalAfterUnplanned, 'World object IDs/transforms MUST be bit-identical after unplanned direction approach');

    const fs = fl.flickerFrozen180_150.summary;
    assert.ok(fs.staticSolidMeanBidirRms != null && fs.staticSolidMeanBidirRms < 0.04,
      `Static 180m->150m 3D bidir flicker RMS too high: ${fs.staticSolidMeanBidirRms}`);
    if (fs.transition170SpikeRatio != null) {
      assert.ok(fs.transition170SpikeRatio <= 2.2, `170m transition spike ratio ${fs.transition170SpikeRatio}x > 2.2x`);
    }
    if (fs.transition160SpikeRatio != null) {
      assert.ok(fs.transition160SpikeRatio <= 2.2, `160m transition spike ratio ${fs.transition160SpikeRatio}x > 2.2x`);
    }
  } finally {
    py.close();
    rmSync(tmpScratch, { recursive: true, force: true });
  }
});
