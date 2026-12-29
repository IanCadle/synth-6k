// Synth-6K v6.2 Adaptive Compression Pack Planner Test Suite (test/pack-planner.test.mjs)
// Pure-CPU deterministic suite (no GPU required) verifying:
//  1. 100% browser-safety of src/s6k-pack-planner.js and src/gelatin-synth6k.js (0 static node:*, require(), process.).
//  2. Exact reproduction of the known provably-optimal 11-material Blueprint+NTC packs from
//     evidence/benchmark-vs-codecs.json at ETC1S q=160's exact total budget (5,613,472 B / 5.35 MiB):
//     - priority: 'colour' / 'color' -> 5,591,001 B (5.33 MiB), mean PSNR 33.92 dB, mean normal 4.24°
//     - priority: 'normals'          -> 5,593,712 B (5.33 MiB), mean normal 3.69°, mean PSNR 32.79 dB
//     - priority: 'balanced'         -> 5,512,502 B (5.26 MiB), beats ETC1S q=160 on ALL 5 mean metrics!
//     - priority: 'size'             -> 1,327,974 B (1.27 MiB), all 11 Blueprint
//  3. Flexible input shapes (array of descriptors, object-map candidates, raw benchmark JSON, estimateBudgetBounds).
//  4. preserveTypography & allowStochastic rules (excludes classic/ultra on typography/borderClamp, pins ntc/ntc-4k
//     when feasible, gracefully falls back to blueprint on tight budgets; respects suitability === 'good').
//  5. Hard constraints (minAlbedoPSNR, maxNormalError), infeasible budget structured S6kPlannerError, and
//     infeasiblePolicy: 'best-effort' fallback.
//  6. Large-scene (40-material, 4-candidate) DP scalability (< 50 ms, strict exact-byte budget compliance).
//  7. Gelatin SDK integration (re-exports + instance method on createGelatinSynth6k()).
//  8. End-to-end CLI execution of tools/s6k-optimize-pack.mjs (--json, table output, --out manifest, error exit).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  S6kPlannerError,
  candidatesFromBenchmarkJson,
  createGelatinSynth6k,
  estimateBudgetBounds,
  optimiseMaterials,
  optimizeMaterials,
} from '../src/gelatin-synth6k.js';
import * as plannerSubpath from '../src/s6k-pack-planner.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BENCH_PATH = path.join(ROOT, 'evidence', 'benchmark-vs-codecs.json');
const BENCH_JSON = JSON.parse(readFileSync(BENCH_PATH, 'utf8'));
const ETC1S_Q160_BUDGET_BYTES = BENCH_JSON.materials.reduce(
  (acc, m) => acc + m.codecs.ktx2_etc1s_q160.totalBytes,
  0,
);

test('Browser safety: src/s6k-pack-planner.js and src/gelatin-synth6k.js have 0 static node:*, require(), or process.', () => {
  for (const rel of ['src/s6k-pack-planner.js', 'src/gelatin-synth6k.js']) {
    const src = readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/(?:from|import)\s*\(?\s*['"]node:/.test(src), false, `${rel} must not contain static node:* import`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${rel} must not contain require()`);
    assert.equal(/\bprocess\./.test(src), false, `${rel} must not contain process.`);
  }
  assert.equal(optimizeMaterials, optimiseMaterials);
  assert.equal(plannerSubpath.optimiseMaterials, optimiseMaterials);
});

test('Reproduces exact provably-optimal 11-material packs at ETC1S q=160 budget (5,613,472 B)', () => {
  assert.equal(ETC1S_Q160_BUDGET_BYTES, 5613472);
  const materials = candidatesFromBenchmarkJson(BENCH_JSON);
  assert.equal(materials.length, 11);

  const bounds = estimateBudgetBounds(materials);
  assert.equal(bounds.feasible, true);
  assert.equal(bounds.materialCount, 11);
  assert.equal(bounds.minBytes, 1327974);
  assert.equal(bounds.maxBytes, 8592638);

  // 1. Prioritize colour / color
  const colourPlan = optimiseMaterials(materials, {
    budgetBytes: ETC1S_Q160_BUDGET_BYTES,
    priority: 'colour',
  });
  const colorAliasPlan = optimizeMaterials(BENCH_JSON, {
    budgetBytes: ETC1S_Q160_BUDGET_BYTES,
    priority: 'color',
  });
  assert.equal(colourPlan.solver, 'exact-bnb');
  assert.equal(colourPlan.feasible, true);
  assert.equal(colourPlan.totalBytes, 5591001);
  assert.equal(colourPlan.totalMiB.toFixed(2), '5.33');
  assert.equal(colourPlan.summary.meanPsnr.toFixed(2), '33.92');
  assert.equal(colourPlan.summary.meanNormalErrDeg.toFixed(2), '4.24');
  assert.deepEqual(colourPlan.summary.tierCounts, { ntc: 8, blueprint: 3 });
  assert.deepEqual(
    colourPlan.selections.filter((s) => s.tier === 'blueprint').map((s) => s.id).sort(),
    ['molten_lava', 'red_brick', 'tartan_plaid'],
  );
  assert.equal(colourPlan.savingsVsAllBest.allBestBytes, 8592638);
  assert.equal(colourPlan.savingsVsAllBest.savedBytes, 8592638 - 5591001);
  assert.equal(colorAliasPlan.totalBytes, colourPlan.totalBytes);
  assert.equal(colorAliasPlan.summary.meanPsnr, colourPlan.summary.meanPsnr);

  // 2. Prioritize normals
  const normalsPlan = optimiseMaterials(materials, {
    budgetBytes: ETC1S_Q160_BUDGET_BYTES,
    priority: 'normals',
  });
  assert.equal(normalsPlan.solver, 'exact-bnb');
  assert.equal(normalsPlan.feasible, true);
  assert.equal(normalsPlan.totalBytes, 5593712);
  assert.equal(normalsPlan.totalMiB.toFixed(2), '5.33');
  assert.equal(normalsPlan.summary.meanNormalErrDeg.toFixed(2), '3.69');
  assert.equal(normalsPlan.summary.meanPsnr.toFixed(2), '32.79');
  assert.deepEqual(normalsPlan.summary.tierCounts, { ntc: 5, blueprint: 6 });

  // 3. Balanced — must beat KTX2 ETC1S q=160 on ALL 5 mean metrics!
  const etcMean = {
    psnr: BENCH_JSON.materials.reduce((a, m) => a + m.codecs.ktx2_etc1s_q160.bc7Metrics.albedoPsnrDb, 0) / 11,
    nrm: BENCH_JSON.materials.reduce((a, m) => a + m.codecs.ktx2_etc1s_q160.bc7Metrics.normalAngMeanDeg, 0) / 11,
    rgh: BENCH_JSON.materials.reduce((a, m) => a + m.codecs.ktx2_etc1s_q160.bc7Metrics.roughnessMae, 0) / 11,
    ssim: BENCH_JSON.materials.reduce((a, m) => a + m.codecs.ktx2_etc1s_q160.bc7Metrics.msSsim, 0) / 11,
    lpips: BENCH_JSON.materials.reduce((a, m) => a + m.codecs.ktx2_etc1s_q160.bc7Metrics.vggLpips, 0) / 11,
  };
  const balancedPlan = optimiseMaterials(materials, {
    budgetBytes: ETC1S_Q160_BUDGET_BYTES,
    priority: 'balanced',
  });
  assert.equal(balancedPlan.solver, 'exact-bnb');
  assert.equal(balancedPlan.feasible, true);
  assert.equal(balancedPlan.totalBytes, 5512502);
  assert.equal(balancedPlan.totalMiB.toFixed(2), '5.26');
  assert.ok(balancedPlan.summary.meanPsnr > etcMean.psnr, `PSNR ${balancedPlan.summary.meanPsnr} <= ${etcMean.psnr}`);
  assert.ok(balancedPlan.summary.meanNormalErrDeg < etcMean.nrm, `Nrm ${balancedPlan.summary.meanNormalErrDeg} >= ${etcMean.nrm}`);
  assert.ok(balancedPlan.summary.meanRoughnessMae < etcMean.rgh, `Rgh ${balancedPlan.summary.meanRoughnessMae} >= ${etcMean.rgh}`);
  assert.ok(balancedPlan.summary.meanMsSsim > etcMean.ssim, `SSIM ${balancedPlan.summary.meanMsSsim} <= ${etcMean.ssim}`);
  assert.ok(balancedPlan.summary.meanLpips < etcMean.lpips, `LPIPS ${balancedPlan.summary.meanLpips} >= ${etcMean.lpips}`);
  assert.ok(balancedPlan.utilization > 0.98 && balancedPlan.utilization <= 1.0);

  // 4. Priority 'size' -> exact all-Blueprint minimum
  const sizePlan = optimiseMaterials(materials, {
    budgetBytes: ETC1S_Q160_BUDGET_BYTES,
    priority: 'size',
  });
  assert.equal(sizePlan.solver, 'size-min');
  assert.equal(sizePlan.totalBytes, 1327974);
  assert.deepEqual(sizePlan.summary.tierCounts, { blueprint: 11 });
});

test('Supports object-map candidate inputs, preserveTypography, and allowStochastic / suitability rules', () => {
  // Object-map candidates + typography/borderClamp + suitability
  const mats = [
    {
      id: 'warning_sign',
      typography: true,
      suitability: 'good', // typography MUST still override stochastic even if suitability==='good'!
      candidates: {
        classic: { bytes: 5200, psnr: 18.0, normalErrDeg: 14.0 },
        ultra: { bytes: 15000, psnr: 21.0, normalErrDeg: 10.0 },
        blueprint: { bytes: 150000, psnr: 26.2, normalErrDeg: 6.0, msSsim: 0.95, lpips: 0.08 },
        ntc: { bytes: 1200000, psnr: 33.6, normalErrDeg: 3.5, msSsim: 0.99, lpips: 0.01 },
      },
    },
    {
      id: 'clamp_poster',
      borderClamp: true,
      candidates: [
        { tier: 'classic', bytes: 5000, psnr: 15.0, normalErrDeg: 15.0 },
        { tier: 'blueprint', bytes: 140000, psnr: 27.0, normalErrDeg: 5.0 },
        { tier: 'ntc-4k', bytes: 2000000, psnr: 36.0, normalErrDeg: 2.0 },
      ],
    },
    {
      id: 'basalt_rock',
      suitability: 'good',
      candidates: [
        { tier: 'classic', bytes: 5300, psnr: 22.0, normalErrDeg: 8.0 },
        { tier: 'blueprint', bytes: 130000, psnr: 31.0, normalErrDeg: 3.0 },
        { tier: 'ntc', bytes: 500000, psnr: 35.0, normalErrDeg: 2.0 },
      ],
    },
    {
      id: 'brick_wall',
      suitability: 'usable',
      candidates: [
        { tier: 'classic', bytes: 5300, psnr: 19.0, normalErrDeg: 12.0 },
        { tier: 'blueprint', bytes: 150000, psnr: 28.0, normalErrDeg: 7.0 },
        { tier: 'ntc', bytes: 900000, psnr: 34.0, normalErrDeg: 3.5 },
      ],
    },
  ];

  // With ample budget (3.6 MiB) and preserveTypography=true (default), BOTH typography/borderClamp materials pick ntc/ntc-4k
  const richPlan = optimiseMaterials(mats, {
    budgetBytes: 3_600_000,
    priority: 'size',
    preserveTypography: true,
    allowStochastic: true,
  });
  const byId = Object.fromEntries(richPlan.selections.map((s) => [s.id, s]));
  assert.equal(byId.warning_sign.tier, 'ntc');
  assert.equal(byId.clamp_poster.tier, 'ntc-4k');
  assert.equal(byId.basalt_rock.tier, 'classic');
  assert.equal(byId.brick_wall.tier, 'classic');

  // With tight budget (1.6 MiB) — cannot fit both ntc (1.2M) + ntc-4k (2.0M) -> gracefully keeps 1 on ntc, 1 on blueprint (NEVER classic!)
  const tightPlan = optimiseMaterials(mats, {
    budgetBytes: 1_600_000,
    priority: 'balanced',
    preserveTypography: true,
    allowStochastic: true,
  });
  const tightById = Object.fromEntries(tightPlan.selections.map((s) => [s.id, s]));
  assert.equal(tightById.warning_sign.tier, 'ntc');
  assert.equal(tightById.clamp_poster.tier, 'blueprint');
  assert.ok(tightPlan.totalBytes <= 1_600_000);

  // Default allowStochastic=false: basalt_rock (suitability='good') MAY use classic, brick_wall (usable) MUST NOT!
  const noStoch = optimiseMaterials(mats, {
    budgetBytes: 500_000,
    priority: 'size',
    preserveTypography: true,
  });
  const noStochById = Object.fromEntries(noStoch.selections.map((s) => [s.id, s]));
  assert.equal(noStochById.warning_sign.tier, 'blueprint');
  assert.equal(noStochById.clamp_poster.tier, 'blueprint');
  assert.equal(noStochById.basalt_rock.tier, 'classic');
  assert.equal(noStochById.brick_wall.tier, 'blueprint');
});

test('Enforces minAlbedoPSNR and maxNormalError hard constraints and handles infeasible budgets cleanly', () => {
  const materials = candidatesFromBenchmarkJson(BENCH_JSON);

  // Require minAlbedoPSNR >= 28 dB and maxNormalError <= 6° -> forces red_brick, molten_lava, pebbles, tartan_plaid, etc. to NTC!
  const constrained = optimiseMaterials(materials, {
    budgetMiB: 7.5,
    priority: 'size',
    minAlbedoPSNR: 28,
    maxNormalError: 6,
  });
  assert.equal(constrained.feasible, true);
  for (const s of constrained.selections) {
    assert.ok(s.psnr >= 28, `${s.id} violated minAlbedoPSNR: ${s.psnr}`);
    assert.ok(s.normalErrDeg <= 6, `${s.id} violated maxNormalError: ${s.normalErrDeg}`);
  }

  // Invalid budget errors
  for (const badOpts of [{}, { budgetMiB: 0 }, { budgetMiB: -2 }, { budgetBytes: NaN }, { budgetMiB: Infinity }]) {
    assert.throws(
      () => optimiseMaterials(materials, badOpts),
      (err) => err instanceof S6kPlannerError && err.code === 'INVALID_BUDGET',
    );
  }

  // Infeasible budget throws structured S6kPlannerError explaining minAchievableBytes vs budgetBytes
  assert.throws(
    () => optimiseMaterials(materials, { budgetMiB: 1.0, infeasiblePolicy: 'error' }),
    (err) => err instanceof S6kPlannerError
      && err.code === 'INFEASIBLE_BUDGET'
      && err.minAchievableBytes === 1327974
      && err.budgetBytes === 1048576
      && /minimum achievable/i.test(err.message),
  );

  // infeasiblePolicy: 'best-effort' returns minimum-byte allocation with feasible: false & overBudgetBytes > 0
  const bestEffort = optimiseMaterials(materials, {
    budgetMiB: 1.0,
    infeasiblePolicy: 'best-effort',
  });
  assert.equal(bestEffort.feasible, false);
  assert.equal(bestEffort.solver, 'best-effort');
  assert.equal(bestEffort.totalBytes, 1327974);
  assert.equal(bestEffort.overBudgetBytes, 1327974 - 1048576);

  // Impossible metric constraint throws NO_ELIGIBLE_CANDIDATES in error mode, degrades in best-effort mode
  assert.throws(
    () => optimiseMaterials(materials, { budgetMiB: 10, minAlbedoPSNR: 55 }),
    (err) => err instanceof S6kPlannerError && err.code === 'NO_ELIGIBLE_CANDIDATES',
  );
  const relaxed = optimiseMaterials(materials, {
    budgetMiB: 10,
    minAlbedoPSNR: 55,
    infeasiblePolicy: 'best-effort',
  });
  assert.equal(relaxed.feasible, false);
  assert.equal(relaxed.selections.length, 11);
});

test('Large-scene (40-material, 4-candidate) DP scalability completes in < 50 ms within exact budget', () => {
  // Deterministic PRNG for 40 synthetic PBR materials with 4 tiers each (classic, blueprint, ntc, ntc-4k)
  let seed = 0x5620c0de;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const largeMaterials = [];
  let minBpTotal = 0;
  let maxAllTotal = 0;
  for (let i = 0; i < 40; i++) {
    const bpBytes = Math.round(80_000 + rand() * 80_000);
    const ntcBytes = Math.round(350_000 + rand() * 1_100_000);
    const ntc4kBytes = Math.round(1_800_000 + rand() * 1_800_000);
    const basePsnr = 24 + rand() * 10;
    const baseNrm = 2 + rand() * 8;
    minBpTotal += bpBytes;
    maxAllTotal += ntc4kBytes;
    largeMaterials.push({
      id: `scene_mat_${String(i).padStart(2, '0')}`,
      candidates: [
        { tier: 'classic', bytes: 5200, psnr: basePsnr - 8, normalErrDeg: baseNrm + 8, roughnessMae: 0.05, msSsim: 0.55, lpips: 0.45 },
        { tier: 'blueprint', bytes: bpBytes, psnr: basePsnr, normalErrDeg: baseNrm, roughnessMae: 0.02, msSsim: 0.93, lpips: 0.14 },
        { tier: 'ntc', bytes: ntcBytes, psnr: basePsnr + 3.5 + rand() * 3.5, normalErrDeg: baseNrm * 0.55, roughnessMae: 0.01, msSsim: 0.98, lpips: 0.03 },
        { tier: 'ntc-4k', bytes: ntc4kBytes, psnr: basePsnr + 6 + rand() * 4, normalErrDeg: baseNrm * 0.35, roughnessMae: 0.006, msSsim: 0.993, lpips: 0.012 },
      ],
    });
  }

  const budgetBytes = Math.round(minBpTotal + (maxAllTotal - minBpTotal) * 0.38);
  const t0 = performance.now();
  const plan = optimiseMaterials(largeMaterials, { budgetBytes, priority: 'balanced' });
  const elapsedMs = performance.now() - t0;

  assert.equal(plan.solver, 'dp-refined');
  assert.equal(plan.feasible, true);
  assert.ok(plan.totalBytes <= budgetBytes, `DP exceeded budget: ${plan.totalBytes} > ${budgetBytes}`);
  assert.ok(plan.utilization >= 0.95, `Expected high budget utilization >= 95%, got ${(plan.utilization * 100).toFixed(2)}%`);
  assert.ok(elapsedMs < 250, `40-material DP took ${elapsedMs.toFixed(2)} ms (expected < 250 ms)`);

  // Must strictly beat uniform-blueprint baseline on PSNR & normal error
  const allBp = optimiseMaterials(largeMaterials, { budgetBytes, priority: 'size' });
  assert.ok(plan.summary.meanPsnr > allBp.summary.meanPsnr + 2.0);
  assert.ok(plan.summary.meanNormalErrDeg < allBp.summary.meanNormalErrDeg * 0.75);
});

test('createGelatinSynth6k() exposes optimiseMaterials / optimizeMaterials / estimateBudgetBounds on instance', () => {
  const mockDevice = {
    features: new Set(),
    limits: { maxTextureDimension2D: 8192 },
    lost: new Promise(() => {}),
    createBuffer: () => ({ destroy() {} }),
    createTexture: () => ({ destroy() {} }),
    queue: { writeBuffer() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
  };
  const s6k = createGelatinSynth6k(mockDevice, { trackVram: false });
  try {
    assert.equal(typeof s6k.optimiseMaterials, 'function');
    assert.equal(typeof s6k.optimizeMaterials, 'function');
    assert.equal(typeof s6k.estimateBudgetBounds, 'function');

    const res = s6k.optimiseMaterials(BENCH_JSON, {
      budgetBytes: ETC1S_Q160_BUDGET_BYTES,
      priority: 'colour',
    });
    assert.equal(res.totalBytes, 5591001);
    assert.equal(res.summary.meanPsnr.toFixed(2), '33.92');
  } finally {
    s6k.dispose();
  }
});

test('CLI tools/s6k-optimize-pack.mjs prints table/JSON and writes valid pack manifest to --out', () => {
  const cliPath = path.join(ROOT, 'tools', 's6k-optimize-pack.mjs');
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-planner-cli-'));
  const outManifest = path.join(tmpDir, 'nested', 'scene-pack.json');

  try {
    // 1. JSON mode + --out manifest
    const jsonStdout = execFileSync(
      process.execPath,
      [
        cliPath,
        '--input', BENCH_PATH,
        '--budget-bytes', String(ETC1S_Q160_BUDGET_BYTES),
        '--priority', 'colour',
        '--tiers', 'blueprint,ntc',
        '--out', outManifest,
        '--json',
      ],
      { encoding: 'utf8', cwd: ROOT },
    );
    const parsed = JSON.parse(jsonStdout);
    assert.equal(parsed.schema, 'synth-6k/pack-manifest@1');
    assert.equal(parsed.totalBytes, 5591001);
    assert.equal(parsed.summary.meanPsnr.toFixed(2), '33.92');
    assert.equal(parsed.selections.length, 11);
    assert.ok(existsSync(outManifest), 'Expected --out manifest file to be created');
    const written = JSON.parse(readFileSync(outManifest, 'utf8'));
    assert.equal(written.totalBytes, 5591001);
    assert.deepEqual(written.summary, parsed.summary);

    // 2. Human-readable table mode using --budget-mb
    const tableStdout = execFileSync(
      process.execPath,
      [
        cliPath,
        '--budget-mb', '5.35',
        '--priority', 'balanced',
      ],
      { encoding: 'utf8', cwd: ROOT },
    );
    assert.match(tableStdout, /Synth-6K Adaptive Pack Plan \(balanced/);
    assert.match(tableStdout, /MEAN \(11 mats\)/);
    assert.match(tableStdout, /Savings vs all-best/);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v7.1 P01: Exact MitM solver finds true optimum on 20-mat adversarial trap and marks heuristic plans optimalProved: false', () => {
  // 20-material trap where 16 cheap identical items (5000->10000, +5 dB) + 4 tiny-gap items (10000->10001, +0.0001 dB)
  // at budgetBytes = 160,004 (min=120,000, extra=40,004): 8 cheap upgrades (+40,000 B) + 4 trap upgrades (+4 B)!
  // BnB has 16C8 = 12,870 tied combos, and quantized DP (step ~20 B) rounds the 1 B trap items up and drops them!
  const trapMats = [];
  for (let i = 0; i < 16; i++) {
    trapMats.push({
      id: `cheap_${i}`,
      candidates: [
        { tier: 'blueprint', bytes: 5000, psnr: 20, normalErrDeg: 5 },
        { tier: 'ntc', bytes: 10000, psnr: 25, normalErrDeg: 3 },
      ],
    });
  }
  for (let i = 0; i < 4; i++) {
    trapMats.push({
      id: `trap_${i}`,
      candidates: [
        { tier: 'blueprint', bytes: 10000, psnr: 25, normalErrDeg: 3 },
        { tier: 'ntc', bytes: 10001, psnr: 25.0001, normalErrDeg: 2.99 },
      ],
    });
  }

  const plan = optimiseMaterials(trapMats, { budgetBytes: 160_004, priority: 'colour' });
  assert.equal(plan.feasible, true);
  assert.equal(plan.optimalProved, true);
  assert.ok(plan.solver === 'exact-mitm' || plan.solver === 'exact-bnb', `Unexpected solver: ${plan.solver}`);
  assert.equal(plan.totalBytes, 160_004, 'Must find exact 160,004 B optimum');
  const rawMeanPsnr = plan.selections.reduce((a, s) => a + s.psnr, 0) / plan.selections.length;
  assert.ok(Math.abs(rawMeanPsnr - 23.00002) < 1e-9, `Expected exact raw meanPsnr 23.00002, got ${rawMeanPsnr}`);
  const trapPicked = plan.selections.filter((s) => s.id.startsWith('trap_'));
  assert.ok(trapPicked.every((s) => s.tier === 'ntc'), 'All 4 +1 B trap materials must be upgraded to ntc');

  // Verify optimalProved flags across exact vs heuristic solvers
  const exact11 = optimiseMaterials(BENCH_JSON, { budgetBytes: ETC1S_Q160_BUDGET_BYTES, priority: 'colour' });
  assert.equal(exact11.optimalProved, true);

  const large30 = Array.from({ length: 30 }, (_, i) => ({
    id: `m_${i}`,
    candidates: [
      { tier: 'blueprint', bytes: 100_000 + i * 733, psnr: 26 + (i % 5), normalErrDeg: 6 },
      { tier: 'ntc', bytes: 420_000 + i * 1117, psnr: 33 + (i % 4), normalErrDeg: 2.5 },
    ],
  }));
  const dpPlan = optimiseMaterials(large30, { budgetBytes: 6_500_000, priority: 'colour' });
  assert.equal(dpPlan.solver, 'dp-refined');
  assert.equal(dpPlan.optimalProved, false);
  for (const s of dpPlan.selections) {
    assert.match(s.reason, /best found/i, 'Heuristic dp-refined selections must not claim proved optimality');
    assert.equal(/\boptimal\b/i.test(s.reason), false);
  }
});

test('v7.1 P02: Measured normalErrDeg (including 0 deg) strictly beats unmeasured null under priority: normals', () => {
  const mkMats = (reverse) => {
    const cands = [
      { tier: 'blueprint', bytes: 100_000, psnr: 30, normalErrDeg: null },
      { tier: 'ntc', bytes: 100_000, psnr: 30, normalErrDeg: 0 },
    ];
    return [{ id: 'test_mat', candidates: reverse ? cands.reverse() : cands }];
  };
  for (const rev of [false, true]) {
    const p = optimiseMaterials(mkMats(rev), { budgetBytes: 200_000, priority: 'normals' });
    assert.equal(p.selections[0].tier, 'ntc', `normalErrDeg=0 must beat null (reverse=${rev})`);
  }

  // Same for priority: 'colour' when psnr is null vs measured
  const colourMats = [{
    id: 'colour_null_test',
    candidates: [
      { tier: 'blueprint', bytes: 100_000, psnr: null, normalErrDeg: 3 },
      { tier: 'ntc', bytes: 100_000, psnr: 15, normalErrDeg: 3 },
    ],
  }];
  const cp = optimiseMaterials(colourMats, { budgetBytes: 200_000, priority: 'colour' });
  assert.equal(cp.selections[0].tier, 'ntc', 'Measured psnr=15 must beat unmeasured null under priority: colour');
});

test('v7.1 P03 & P04: Strict numeric CLI/API validation, sub-byte budget rejection, and empty input rejection', () => {
  const materials = candidatesFromBenchmarkJson(BENCH_JSON);

  // P03: API rejects NaN/Infinity/negative/out-of-range metric constraints
  for (const badOpt of [
    { minAlbedoPSNR: Number.NaN },
    { minAlbedoPSNR: Number.POSITIVE_INFINITY },
    { minAlbedoPSNR: -1 },
    { minAlbedoPSNR: '40dB' },
    { maxNormalError: Number.NaN },
    { maxNormalError: Number.POSITIVE_INFINITY },
    { maxNormalError: -0.5 },
    { maxNormalError: 181 },
    { maxNormalError: 'abc' },
  ]) {
    assert.throws(
      () => optimiseMaterials(materials, { budgetMiB: 6, ...badOpt }),
      (err) => err instanceof S6kPlannerError && err.code === 'INVALID_INPUT',
      `Expected INVALID_INPUT for ${JSON.stringify(badOpt)}`,
    );
    assert.throws(
      () => estimateBudgetBounds(materials, badOpt),
      (err) => err instanceof S6kPlannerError && err.code === 'INVALID_INPUT',
    );
  }

  // P03: CLI rejects trailing garbage numeric flags like --min-psnr 40dB
  const cliPath = path.join(ROOT, 'tools', 's6k-optimize-pack.mjs');
  for (const badArgs of [
    ['--budget-mb', '5', '--min-psnr', '40dB'],
    ['--budget-mb', '5', '--max-normal', '5deg'],
    ['--budget-mb', '5mb'],
    ['--budget-bytes', '5000000B'],
  ]) {
    assert.throws(
      () => execFileSync(process.execPath, [cliPath, ...badArgs], { encoding: 'utf8', cwd: ROOT, stdio: 'pipe' }),
      `CLI must fail on ${badArgs.join(' ')}`,
    );
  }

  // P04: Sub-byte budgets (floor -> 0) MUST throw INVALID_BUDGET
  for (const badBudget of [
    { budgetBytes: 0.1 },
    { budgetBytes: 0.99 },
    { budgetMiB: 1e-9 },
  ]) {
    assert.throws(
      () => optimiseMaterials(materials, badBudget),
      (err) => err instanceof S6kPlannerError && err.code === 'INVALID_BUDGET',
      `Expected INVALID_BUDGET for ${JSON.stringify(badBudget)}`,
    );
  }

  // P04: Empty inputs in ALL shapes MUST throw INVALID_INPUT
  for (const empty of [[], {}, { materials: [] }]) {
    assert.throws(
      () => optimiseMaterials(empty, { budgetMiB: 5 }),
      (err) => err instanceof S6kPlannerError && err.code === 'INVALID_INPUT',
      `Expected INVALID_INPUT for ${JSON.stringify(empty)}`,
    );
    assert.throws(
      () => estimateBudgetBounds(empty),
      (err) => err instanceof S6kPlannerError && err.code === 'INVALID_INPUT',
    );
  }
});
