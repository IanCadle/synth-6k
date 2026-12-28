// Synth-6K v6.6 Procedural Micro-Detail CPU Reference, AUTO Policy & Uniform Contract Suite
// Pure-CPU (zero GPU needed; runs in `unit-types-pack` CI and `npm test`)

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { decodeS6k } from '../src/s6k-codec.js';
import {
  S6K_MICRO_DETAIL_DEFAULTS,
  S6K_MICRO_DETAIL_MODE,
  evalMicroDetailApplyCpu,
  evalMicroDetailCpu,
  evalMicroDetailEdgeMaskCpu,
  evalMicroDetailFootprintCpu,
  getMicroDetailWgsl,
  inferMicroDetailParams,
  packMicroDetailUniform,
} from '../src/s6k-micro-detail.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walkS6kFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkS6kFiles(full));
    else if (ent.isFile() && ent.name.endsWith('.s6k')) out.push(full);
  }
  return out.sort();
}

function makeRng(seed = 0x9e3779b9) {
  let s = seed >>> 0;
  return () => {
    s ^= (s << 13) >>> 0;
    s ^= s >>> 17;
    s ^= (s << 5) >>> 0;
    return (s >>> 0) / 4294967296;
  };
}

test('1. Browser safety & WGSL library contract (zero node:* / require / process)', () => {
  const files = [
    path.join(ROOT, 'src', 's6k-micro-detail.js'),
    path.join(ROOT, 'src', 's6k-micro-detail-wgsl.js'),
  ];
  for (const fp of files) {
    assert.ok(existsSync(fp), `Missing required module: ${fp}`);
    const src = readFileSync(fp, 'utf8');
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `${fp} must have zero node:* imports`);
    assert.equal(/\brequire\s*\(/.test(src), false, `${fp} must have zero require() calls`);
    assert.equal(/\bprocess\./.test(src), false, `${fp} must have zero process.* references`);
  }

  const wgsl = getMicroDetailWgsl();
  assert.equal(typeof wgsl, 'string');
  assert.ok(wgsl.length > 500, 'Expected non-empty Slang-compiled WGSL micro-detail library');
  assert.match(wgsl, /\bfn\s+s6k_micro_detail_footprint\s*\(/);
  assert.match(wgsl, /\bfn\s+s6k_micro_detail_edge_mask\s*\(/);
  assert.match(wgsl, /\bfn\s+s6k_micro_detail_apply\s*\(/);
  assert.equal(/@(compute|fragment|vertex|group|binding)\b/.test(wgsl), false, 'WGSL library must contain no entry points or bindings');
});

test('2. AUTO policy sweep across all 132 tracked presets (harmonic-free, glaze vs granular)', () => {
  const presetFiles = walkS6kFiles(path.join(ROOT, 'presets'));
  assert.ok(presetFiles.length >= 132, `Expected >= 132 tracked presets under presets/, found ${presetFiles.length}`);

  const tierDirs = new Set(presetFiles.map((fp) => path.relative(path.join(ROOT, 'presets'), fp).split(path.sep)[0]));
  for (const expectedDir of ['classic', 'ultra', 'blueprint', 'ntc', 'ntc-4k', 'uw-v6']) {
    assert.ok(tierDirs.has(expectedDir), `Missing expected preset tier directory: presets/${expectedDir}`);
  }

  let redBrickCount = 0;
  let ornateMosaicCount = 0;
  let pebblesCount = 0;
  let dangerSignCount = 0;
  let pierWoodCount = 0;
  let palmBarkCount = 0;

  for (const fp of presetFiles) {
    const rel = path.relative(path.join(ROOT, 'presets'), fp).replace(/\\/g, '/');
    const baseName = path.basename(fp, '.s6k');
    const decoded = decodeS6k(readFileSync(fp));
    const params = inferMicroDetailParams(decoded);

    assert.ok(
      params.mode === S6K_MICRO_DETAIL_MODE.GRANULAR || params.mode === S6K_MICRO_DETAIL_MODE.GLAZE,
      `${rel}: AUTO must only select GRANULAR (1) or GLAZE (3), got ${params.mode}`,
    );
    assert.notEqual(params.mode, S6K_MICRO_DETAIL_MODE.FIBROUS, `${rel}: AUTO must NEVER select FIBROUS`);
    assert.equal(params.albedoScale, 0, `${rel}: albedoScale must be locked 0`);
    assert.ok(params.fadeStartMag >= 4.0, `${rel}: fadeStartMag must be >= 4.0`);
    for (const [k, v] of Object.entries(params)) {
      assert.ok(typeof v === 'number' && Number.isFinite(v), `${rel}: param ${k} must be finite number, got ${v}`);
    }

    if (baseName === 'red_brick') {
      redBrickCount++;
      assert.equal(params.mode, S6K_MICRO_DETAIL_MODE.GRANULAR, `${rel}: red_brick must be GRANULAR in every tier`);
    } else if (baseName === 'ornate_mosaic') {
      ornateMosaicCount++;
      const outMeanRgh = decoded.sections?.NTCB?.outMean?.[3] ?? decoded.sections?.NCAP?.outMean?.[3];
      assert.ok(outMeanRgh !== undefined && outMeanRgh < 0.25, `${rel}: ornate_mosaic expected outMean[3] < 0.25, got ${outMeanRgh}`);
      assert.equal(params.mode, S6K_MICRO_DETAIL_MODE.GLAZE, `${rel}: ornate_mosaic must be GLAZE in every tier`);
    } else if (baseName === 'pebbles') {
      pebblesCount++;
      assert.equal(params.mode, S6K_MICRO_DETAIL_MODE.GRANULAR, `${rel}: pebbles must be GRANULAR in AUTO`);
    } else if (baseName === 'danger_sign') {
      dangerSignCount++;
      assert.equal(params.mode, S6K_MICRO_DETAIL_MODE.GRANULAR, `${rel}: danger_sign must be GRANULAR in AUTO`);
    } else if (baseName === 'pier_wood') {
      pierWoodCount++;
      assert.equal(params.mode, S6K_MICRO_DETAIL_MODE.GRANULAR, `${rel}: pier_wood must be GRANULAR in AUTO`);
    } else if (baseName === 'palm_bark') {
      palmBarkCount++;
      assert.equal(params.mode, S6K_MICRO_DETAIL_MODE.GRANULAR, `${rel}: palm_bark must be GRANULAR in AUTO`);
    }
  }

  assert.ok(redBrickCount >= 5, `Expected red_brick across >=5 tiers, saw ${redBrickCount}`);
  assert.ok(ornateMosaicCount >= 5, `Expected ornate_mosaic across >=5 tiers, saw ${ornateMosaicCount}`);
  assert.ok(pebblesCount >= 5, `Expected pebbles across >=5 tiers, saw ${pebblesCount}`);
  assert.ok(dangerSignCount >= 3, `Expected danger_sign across >=3 tiers, saw ${dangerSignCount}`);
  assert.ok(pierWoodCount >= 3, `Expected pier_wood across >=3 tiers, saw ${pierWoodCount}`);
  assert.ok(palmBarkCount >= 5, `Expected palm_bark across >=5 tiers, saw ${palmBarkCount}`);

  // Explicit overrides
  const sampleDecoded = decodeS6k(readFileSync(path.join(ROOT, 'presets', 'blueprint', 'red_brick.s6k')));
  const fib = inferMicroDetailParams(sampleDecoded, { mode: 'fibrous', anisoRatio: 8, anisoAngleRad: Math.PI / 2 });
  assert.equal(fib.mode, S6K_MICRO_DETAIL_MODE.FIBROUS);
  assert.equal(fib.normalScale, S6K_MICRO_DETAIL_DEFAULTS.FIBROUS.normalScale);
  assert.equal(fib.anisoRatio, 8);
  assert.ok(Math.abs(fib.anisoAngleRad - Math.PI / 2) < 1e-6);

  const off = inferMicroDetailParams(sampleDecoded, { mode: 'off' });
  assert.equal(off.mode, S6K_MICRO_DETAIL_MODE.OFF);
  assert.equal(off.strength, 0);
  assert.equal(off.normalScale, 0);
  assert.equal(off.roughScale, 0);
});

test('3. packMicroDetailUniform clamping, snapping, and buffer byteOffset contract', () => {
  // Clamping fadeStartMag >= 4.0 and locking albedoScale === 0.0
  for (const badFade of [-10, 0, 1, 2.5, 3.999]) {
    const u = packMicroDetailUniform({
      mode: S6K_MICRO_DETAIL_MODE.GRANULAR,
      fadeStartMag: badFade,
      albedoScale: 0.9,
      strength: 5.0,
      normalScale: -0.2,
      roughScale: -0.1,
    });
    assert.equal(u.length, 8);
    assert.equal(u[0], 1);
    assert.equal(u[1], 2.0); // strength clamped [0, 2]
    assert.equal(u[2], 0.0); // normalScale >= 0
    assert.equal(u[3], 0.0); // roughScale >= 0
    assert.equal(u[4], 0.0); // albedoScale strictly locked 0
    assert.equal(u[7], 4.0); // fadeStartMag >= 4.0
  }

  // anisoRatio snapping strictly to {1, 2, 4, 8}
  const ratioCases = [
    [-2, 1], [0, 1], [0.5, 1], [1.0, 1], [1.49, 1],
    [1.5, 2], [2.0, 2], [2.99, 2],
    [3.0, 4], [4.0, 4], [5.99, 4],
    [6.0, 8], [8.0, 8], [32.0, 8],
  ];
  for (const [raw, expected] of ratioCases) {
    const u = packMicroDetailUniform({ mode: 'fibrous', anisoRatio: raw });
    assert.equal(u[5], expected, `anisoRatio ${raw} should snap to ${expected}, got ${u[5]}`);
  }

  // anisoAngleRad snapping strictly to {0, PI/2}
  const halfPiF32 = Math.fround(Math.PI / 2);
  const angleCases = [
    [0, 0],
    [0.2, 0],
    [-0.2, 0],
    [Math.PI, 0],
    [Math.PI / 4, halfPiF32],
    [Math.PI / 2, halfPiF32],
    [-Math.PI / 2, halfPiF32],
    [3 * Math.PI / 2, halfPiF32],
  ];
  for (const [raw, expected] of angleCases) {
    const u = packMicroDetailUniform({ mode: 'fibrous', anisoAngleRad: raw });
    assert.ok(Math.abs(u[6] - expected) < 1e-6, `anisoAngleRad ${raw} should snap to ${expected}, got ${u[6]}`);
  }

  // Writing into ArrayBuffer / Uint8Array at byteOffset without disturbing neighbors
  const ab = new ArrayBuffer(96);
  const sentinel = new Float32Array(ab);
  sentinel.fill(123.5);
  const view = packMicroDetailUniform({ mode: 'glaze', fadeStartMag: 6.0 }, ab, 32);
  assert.equal(view.byteOffset, 32);
  assert.equal(view.length, 8);
  assert.equal(sentinel[7], 123.5);
  assert.equal(sentinel[8], 3);
  assert.equal(sentinel[12], 0);
  assert.equal(sentinel[15], 6.0);
  assert.equal(sentinel[16], 123.5);

  assert.throws(() => packMicroDetailUniform({ mode: 'granular' }, ab, 34), RangeError);
  assert.throws(() => packMicroDetailUniform({ mode: 'granular' }, ab, 80), RangeError);
});

test('4. CPU combined RMS curve, unified band-0 persistence (incl. k=2 at 32x), and fast-exit', () => {
  const uGran = packMicroDetailUniform(S6K_MICRO_DETAIL_DEFAULTS.GRANULAR);
  const evalAtM = (M, uniform = uGran) => {
    const step = 1.0 / M;
    return evalMicroDetailCpu({
      cTex: [17, 29],
      fTex: [0.37, 0.61],
      dTexDx: [step, 0],
      dTexDy: [0, step],
      bakedSize: [4096, 4096],
      isClamp: 0,
      seed: 1337,
      baseNrmTS: [0, 0, 1],
      baseRough: 0.75,
      surfaceMask: 1.0,
      edgeMask: 1.0,
      normalYSign: 1.0,
      params: uniform,
    });
  };

  // M <= 4: exact 0.000 contribution & zero mutation
  for (const M of [1, 2, 4]) {
    const r = evalAtM(M);
    assert.equal(r.combinedRms, 0.0, `M=${M} must have 0.000 combinedRms`);
    assert.deepEqual(r.normalTS, [0, 0, 1]);
    assert.equal(r.roughness, 0.75);
    assert.equal(r.bandWeights.length, 0);
  }

  // M = 8 (~0.738) and M = 12 (~0.994)
  const r8 = evalAtM(8);
  assert.ok(Math.abs(r8.combinedRms - 0.738241) < 0.002, `M=8 expected ~0.738, got ${r8.combinedRms}`);
  assert.equal(r8.bandWeights.filter((b) => b.band === 0).length, 1, 'Band 0 must be evaluated once at M=8');

  const r12 = evalAtM(12);
  assert.ok(Math.abs(r12.combinedRms - 0.994247) < 0.002, `M=12 expected ~0.994, got ${r12.combinedRms}`);
  assert.equal(r12.bandWeights.filter((b) => b.band === 0).length, 1, 'Band 0 must be evaluated once at M=12');

  // M = 16, 32 (k = 2!), 64, 128, 256, 512: exact 1.000 combined RMS
  for (const M of [16, 32, 64, 128, 256, 512]) {
    const r = evalAtM(M);
    assert.ok(Math.abs(r.combinedRms - 1.0) < 1e-5, `M=${M} expected combinedRms 1.000, got ${r.combinedRms}`);
    const band0Entries = r.bandWeights.filter((b) => b.band === 0);
    if (M < 256) {
      assert.equal(band0Entries.length, 1, `M=${M} must evaluate band 0 exactly once`);
    } else {
      assert.equal(band0Entries.length, 0, `M=${M} (>=256) must fade out band-0 anchor`);
    }
  }

  // Specifically verify k = 2 at M = 32 triggers the anchor with weight 0.30 (not M > 32 bug!)
  const r32 = evalAtM(32);
  const b0At32 = r32.bandWeights.find((b) => b.band === 0);
  assert.ok(b0At32 && Math.abs(b0At32.weight - 0.30) < 1e-6, `M=32 (k=2) must anchor band 0 at 0.30, got ${b0At32?.weight}`);

  // Collapsed footprint (det = 0) must cleanly zero-gate
  const collapsedFp = evalMicroDetailFootprintCpu([1 / 64, 0], [1 / 64, 0], uGran);
  assert.equal(collapsedFp.validFootprint, false);
  assert.equal(collapsedFp.gate, 0);
});

test('5. Thin-stroke edge-mask phase sweep across {0, 0.25, 0.5, 0.75} for contrast {0.4, 0.6, 0.8}', () => {
  const sampleBilinear = (grid, x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const at = (ix, iy) => grid[Math.max(0, Math.min(grid.length - 1, iy))][Math.max(0, Math.min(grid[0].length - 1, ix))];
    const c00 = at(x0, y0);
    const c10 = at(x0 + 1, y0);
    const c01 = at(x0, y0 + 1);
    const c11 = at(x0 + 1, y0 + 1);
    const lerp = (a, b, t) => a + (b - a) * t;
    return [0, 1, 2, 3].map((ch) =>
      lerp(lerp(c00[ch], c10[ch], fx), lerp(c01[ch], c11[ch], fx), fy),
    );
  };

  const phases = [0, 0.25, 0.5, 0.75];
  const contrasts = [0.4, 0.6, 0.8];
  const N = 16;

  for (const contrast of contrasts) {
    // 1-px vertical stroke at x = 8 (RGB contrast = contrast, alpha = 0)
    const bg = [0.1, 0.1, 0.1, 0.0];
    const fg = [0.1 + contrast / Math.sqrt(3), 0.1 + contrast / Math.sqrt(3), 0.1 + contrast / Math.sqrt(3), 0.0];
    const grid = Array.from({ length: N }, () => Array.from({ length: N }, (_, x) => (x === 8 ? fg : bg)));

    for (const ph of phases) {
      // Sample on the stroke peak (8 + ph, 8) and 1-texel neighbors
      const sx = 8 + ph;
      const sy = 8;
      const c0 = sampleBilinear(grid, sx, sy);
      const cE = sampleBilinear(grid, sx + 1, sy);
      const cW = sampleBilinear(grid, sx - 1, sy);
      const cS = sampleBilinear(grid, sx, sy + 1);
      const cN = sampleBilinear(grid, sx, sy - 1);
      const onStrokeMask = evalMicroDetailEdgeMaskCpu(c0, cE, cW, cS, cN);

      if (contrast >= 0.6) {
        assert.ok(onStrokeMask < 0.05, `contrast=${contrast} phase=${ph}: on-stroke edgeMask must stay closed (<0.05), got ${onStrokeMask}`);
      } else if (ph === 0.5) {
        // Bilinear 0.5 attenuation of contrast 0.4 gives eu=0.20 (midpoint of smoothstep(0.10, 0.30) -> 0.50; never 1.0!)
        assert.ok(Math.abs(onStrokeMask - 0.5) < 1e-6, `contrast=0.4 phase=0.5 expected exact 0.50 suppression, got ${onStrokeMask}`);
      } else {
        assert.ok(onStrokeMask < 0.05, `contrast=${contrast} phase=${ph}: on-stroke edgeMask must close (<0.05), got ${onStrokeMask}`);
      }

      // Immediately beside stroke (x = 7 + ph): must not reopen on high-contrast strokes
      const bx = 7 + ph;
      const besideMask = evalMicroDetailEdgeMaskCpu(
        sampleBilinear(grid, bx, sy),
        sampleBilinear(grid, bx + 1, sy),
        sampleBilinear(grid, bx - 1, sy),
        sampleBilinear(grid, bx, sy + 1),
        sampleBilinear(grid, bx, sy - 1),
      );
      if (contrast >= 0.6) {
        assert.ok(besideMask < 0.10, `contrast=${contrast} phase=${ph}: beside-stroke edgeMask must not reopen (<0.10), got ${besideMask}`);
      }

      // Flat interior far from stroke (x = 2 + ph): must stay fully open (1.0)
      const fx = 2 + ph;
      const flatMask = evalMicroDetailEdgeMaskCpu(
        sampleBilinear(grid, fx, sy),
        sampleBilinear(grid, fx + 1, sy),
        sampleBilinear(grid, fx - 1, sy),
        sampleBilinear(grid, fx, sy + 1),
        sampleBilinear(grid, fx, sy - 1),
      );
      assert.equal(flatMask, 1.0, `contrast=${contrast} phase=${ph}: flat interior must pass through at 1.0`);
    }
  }
});

test('6. Steep normal (z = 0.02) zero-rotation guard, normalYSign symmetry, and symmetric roughness bounds', () => {
  const uGran = packMicroDetailUniform(S6K_MICRO_DETAIL_DEFAULTS.GRANULAR);
  const fp64 = evalMicroDetailFootprintCpu([1 / 64, 0], [0, 1 / 64], uGran);
  const rng = makeRng(0x12345678);

  // Steep normal z = 0.02: partial-derivative blend scales microSlope by zSafe=0.02 -> minimal angular rotation!
  const zSteep = 0.02;
  const xSteep = Math.sqrt(1.0 - zSteep * zSteep);
  const steepNrm = [xSteep, 0.0, zSteep];
  let maxAngleDeg = 0;

  for (let i = 0; i < 1000; i++) {
    const cx = Math.floor((rng() - 0.5) * 4096);
    const cy = Math.floor((rng() - 0.5) * 4096);
    const res = evalMicroDetailApplyCpu(
      [cx, cy], [rng(), rng()], [4096, 4096], 0, 777, fp64,
      steepNrm, 0.75, 1.0, 1.0, 1.0, uGran,
    );
    const len = Math.hypot(res.normalTS[0], res.normalTS[1], res.normalTS[2]);
    assert.ok(Math.abs(len - 1.0) < 1e-6, 'Output normal must remain unit-length');
    assert.ok(res.normalTS[2] > 0.0, 'Steep normal Z must never flip negative');
    const dot = Math.max(-1, Math.min(1,
      res.normalTS[0] * steepNrm[0] + res.normalTS[1] * steepNrm[1] + res.normalTS[2] * steepNrm[2],
    ));
    const deg = (Math.acos(dot) * 180) / Math.PI;
    if (deg > maxAngleDeg) maxAngleDeg = deg;
  }
  assert.ok(maxAngleDeg < 1.5, `Steep z=0.02 normal rotated too much: max ${maxAngleDeg.toFixed(3)} deg`);

  // normalYSign +1 vs -1 symmetry on flat [0, 0, 1]
  const rPos = evalMicroDetailApplyCpu([11, 23], [0.3, 0.7], [4096, 4096], 0, 42, fp64, [0, 0, 1], 0.75, 1, 1, +1.0, uGran);
  const rNeg = evalMicroDetailApplyCpu([11, 23], [0.3, 0.7], [4096, 4096], 0, 42, fp64, [0, 0, 1], 0.75, 1, 1, -1.0, uGran);
  assert.ok(Math.abs(rPos.normalTS[0] - rNeg.normalTS[0]) < 1e-12);
  assert.ok(Math.abs(rPos.normalTS[1] + rNeg.normalTS[1]) < 1e-12);
  assert.ok(Math.abs(rPos.normalTS[2] - rNeg.normalTS[2]) < 1e-12);
  assert.equal(rPos.roughness, rNeg.roughness);

  // Symmetric roughness bounds: exact 0 delta at wet puddle floor (<= 0.045) & ceiling (>= 0.98), zero clipping bias
  for (const edgeRough of [0.025, 0.045, 0.98, 0.995]) {
    const r = evalMicroDetailApplyCpu([5, 9], [0.4, 0.6], [4096, 4096], 0, 99, fp64, [0, 0, 1], edgeRough, 1, 1, 1, uGran);
    assert.equal(r.roughness, edgeRough, `baseRough=${edgeRough} must receive exact 0 roughness delta`);
  }

  let sumDelta = 0;
  const N = 2000;
  const baseMid = 0.08; // close to 0.045 floor: symMax = 0.035 < roughScale (0.05), so symmetric clamp active!
  const uGlazeWide = packMicroDetailUniform({ mode: 'glaze', roughScale: 0.05 });
  const fpGlaze = evalMicroDetailFootprintCpu([1 / 64, 0], [0, 1 / 64], uGlazeWide);
  for (let i = 0; i < N; i++) {
    const r = evalMicroDetailApplyCpu(
      [i * 3 - 500, i * 7 - 1200], [rng(), rng()], [4096, 4096], 0, 2026, fpGlaze,
      [0, 0, 1], baseMid, 1, 1, 1, uGlazeWide,
    );
    assert.ok(r.roughness >= 0.045 - 1e-12 && r.roughness <= 0.98 + 1e-12, `roughness out of [0.045, 0.98]: ${r.roughness}`);
    assert.ok(Math.abs(r.roughness - baseMid) <= (baseMid - 0.045) + 1e-12, 'roughness delta exceeded symmetric symMax');
    sumDelta += (r.roughness - baseMid);
  }
  assert.ok(Math.abs(sumDelta / N) < 0.004, `Symmetric roughness showed clipping bias: mean delta=${sumDelta / N}`);
});

test('7. Exact negative cTex stepping parity vs f64 across 20,000 samples & wrap invariance', () => {
  const rng = makeRng(0xCAFEBABE);
  const SAMPLES = 20000;

  // Verify integer stepping formula for sh in [-3..10] against exact f64 (cTex + fTex) * 2^sh
  for (let i = 0; i < SAMPLES; i++) {
    const cTex = Math.floor(rng() * 100001) - 50000; // [-50000, +50000] incl. negative coords
    // Keep away from exact dyadic integer boundaries by 1e-5 so naive (cTex + fTex) * 2^sh doesn't flip floor via mantissa loss
    const fTex = 1e-4 + rng() * (1.0 - 2e-4);
    const sh = Math.floor(rng() * 14) - 3; // [-3, +10]

    const naive = (cTex + fTex) * (2 ** sh);
    const naiveCell = Math.floor(naive);
    const naiveFrac = naive - naiveCell;

    let cell;
    let frac;
    let exactCell;
    let exactFrac;
    if (sh >= 0) {
      const scale = 1 << sh;
      const fScaled = fTex * scale;
      const iSub = Math.floor(fScaled);
      cell = ((cTex | 0) << sh) + iSub;
      frac = fScaled - iSub;
      exactCell = cTex * scale + Math.floor(fTex * scale);
      exactFrac = (fTex * scale) - Math.floor(fTex * scale);
    } else {
      const k = -sh;
      const div = 1 << k;
      const rem = (((cTex | 0) & (div - 1)) + fTex) / div;
      const iAdd = Math.floor(rem);
      cell = ((cTex | 0) >> k) + iAdd;
      frac = rem - iAdd;
      const q = Math.floor(cTex / div);
      const r = cTex - q * div;
      const fracPart = (r + fTex) / div;
      exactCell = q + Math.floor(fracPart);
      exactFrac = fracPart - Math.floor(fracPart);
    }

    assert.equal(cell, exactCell, `sample ${i}: cTex=${cTex}, fTex=${fTex}, sh=${sh}: cell ${cell} !== exact ${exactCell}`);
    assert.ok(Math.abs(frac - exactFrac) < 1e-14, `sample ${i}: exact frac mismatch ${frac} vs ${exactFrac}`);
    // Also check parity with naive f64 (cTex + fTex) * 2^sh (within 50000 * 1024 * eps_f64 ~ 1.2e-8)
    if (naiveFrac > 1e-6 && naiveFrac < 1.0 - 1e-6) {
      assert.equal(cell, naiveCell, `sample ${i}: naive f64 cell ${cell} !== ${naiveCell}`);
      assert.ok(Math.abs(frac - naiveFrac) < 1e-7, `sample ${i}: naive f64 frac ${frac} vs ${naiveFrac}`);
    }
  }

  // Verify end-to-end wrap invariance for FIBROUS (sh < 0 at j=0,1!) and GRANULAR across negative & tile-128 offsets
  for (const modeName of ['granular', 'fibrous']) {
    const u = packMicroDetailUniform({ mode: modeName, anisoRatio: modeName === 'fibrous' ? 8 : 1 });
    const fp = evalMicroDetailFootprintCpu([1 / 32, 0], [0, 1 / 32], u);
    const ref = evalMicroDetailApplyCpu([17, 4091], [0.23, 0.87], [4096, 4096], 0, 9001, fp, [0.1, -0.05, 0.9937], 0.72, 1, 1, 1, u);
    for (const tileShift of [-128, -3, -1, 1, 7, 128]) {
      const shifted = evalMicroDetailApplyCpu(
        [17 + tileShift * 4096, 4091 - tileShift * 4096],
        [0.23, 0.87], [4096, 4096], 0, 9001, fp, [0.1, -0.05, 0.9937], 0.72, 1, 1, 1, u,
      );
      assert.deepEqual(shifted.normalTS, ref.normalTS, `${modeName} tileShift=${tileShift} broke wrap invariance on normalTS`);
      assert.equal(shifted.roughness, ref.roughness, `${modeName} tileShift=${tileShift} broke wrap invariance on roughness`);
    }
  }
});
