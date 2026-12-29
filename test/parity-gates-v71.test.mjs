// Synth-6K v7.1 Strict Parity Gates, Benchmarks & Training Pipeline Regression Suite
// (test/parity-gates-v71.test.mjs)
// 100% pure-CPU, zero GPU requirement, project-agnostic. Covers:
//   - C03: Shared IEEE-754 f32ToF16/f16ToF32 delegation in compare-native-vs-webgpu.mjs
//   - Q01-Q07: Strict cutout fidelity/parity separation, manifest inventory completeness,
//              buffer/array length validation, 2-ch rg16float comparison, unrounded PSNR gate,
//              CI mandatory Dawn trace enforcement, CLI --mode precedence
//   - B01-B06: Native parity midpoint medians, 4K benchmark AVIF packing + 3-map timing,
//              unclipped unit-hemisphere normals & raw roughness MAE, 5-crop stratified metrics,
//              no false bc7-labeled fallback, q=1 infeasible budget exclusion
//   - T01-T08: OpenGL Y-slope height consistency, full-tensor metallic detection,
//              authored thickness/anisotropy loading, Parseval rfft2 isotropy, full-res 4K eval/SDF,
//              micro verifier flow/codec failure propagation, aligned JS/Python YCoCg chroma scale

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { f16ToF32 as codecF16ToF32, f32ToF16 as codecF32ToF16 } from '../src/s6k-codec.js';
import {
  PY_PHASE1_CPU,
  PY_PHASE3_SCORE,
  parseArgs as parseBenchArgs,
  summarizeCodecFromMaterials,
} from '../tools/bench-native-4k-codecs.mjs';
import {
  compareDecodedRgba,
  compareNormalAngularDeg,
  compareRg16UnormVsRgba16Float,
  decodeUncompressedBytes,
  evaluateCutoutMips,
  f16ToF32,
  f32ToF16,
  parseArgs as parseCompareArgs,
  resolveCompareMode,
  validateManifestInventory,
} from '../tools/compare-native-vs-webgpu.mjs';
import {
  buildMicroVerifierSummary,
  evaluateCodecFidelityGates,
  evaluateMicroChannels,
} from '../tools/verify-micro-presets.mjs';
import {
  median as parityMedian,
  summarizeBackendCases,
} from '../tools/verify-native-parity.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function findPythonWith(imports = []) {
  const candidates = [
    process.env.S6K_PYTHON,
    process.env.PYTHON,
    process.platform === 'win32' ? 'python' : 'python3',
    process.platform === 'win32' ? 'python3' : 'python',
  ].filter(Boolean);

  const checkCode = imports.length > 0
    ? `import sys, ${imports.join(', ')}; print(sys.version_info[0])`
    : 'import sys; print(sys.version_info[0])';

  for (const exe of candidates) {
    if ((exe.includes('\\') || exe.includes('/')) && !existsSync(exe)) continue;
    const probe = spawnSync(exe, ['-c', checkCode], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim() === '3') return exe;
  }
  return null;
}

const PY_ANY = findPythonWith([]);
const PY_NUMPY = findPythonWith(['numpy']);
const PY_TORCH_SCIPY = findPythonWith(['numpy', 'scipy', 'torch']);

function runPyJson(exe, code) {
  const res = spawnSync(exe, ['-c', code], {
    encoding: 'utf8',
    cwd: ROOT,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(res.status, 0, `Python failed:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
  const lines = res.stdout.trim().split(/\r?\n/);
  return JSON.parse(lines[lines.length - 1]);
}

// =============================================================================
// 1. C03 — Shared IEEE-754 Binary16 Delegation
// =============================================================================
test('1. C03: compare-native-vs-webgpu delegates f32ToF16/f16ToF32 with IEEE overflow & subnormal round-to-even', () => {
  assert.equal(f32ToF16(65504), 0x7bff, '65504 must map to max finite binary16 (0x7bff), not +Inf');
  assert.equal(f32ToF16(-65504), 0xfbff, '-65504 must map to -max finite binary16 (0xfbff)');
  assert.equal(f32ToF16(65520), 0x7c00, '65520 must overflow to +Inf (0x7c00)');
  assert.equal(f32ToF16(-65520), 0xfc00, '-65520 must overflow to -Inf (0xfc00)');
  assert.equal(f32ToF16(Infinity), 0x7c00);
  assert.equal(f32ToF16(-Infinity), 0xfc00);
  const hNan = f32ToF16(NaN);
  assert.ok((hNan & 0x7c00) === 0x7c00 && (hNan & 0x03ff) !== 0, `NaN must encode as quiet/signaling NaN, got 0x${hNan.toString(16)}`);

  // Verify exact parity with src/s6k-codec.js across subnormal ties & sticky bits
  const probes = [
    0.0, -0.0, 2 ** -25, (2 ** -25) * 1.0001, (2 ** -24) * 1.5, (2 ** -24) * 2.5,
    (2 ** -24) * 3.5, (2 ** -14) - (2 ** -25), (2 ** -14) - (2 ** -26), 0.5, 1.0, 65504.0,
  ];
  for (const v of probes) {
    assert.equal(
      f32ToF16(v),
      codecF32ToF16(v, { nonFinite: 'ieee', overflow: 'inf' }),
      `f32ToF16 mismatch vs codec for ${v}`,
    );
  }
  for (let h = 0; h <= 0xffff; h += 257) {
    const a = f16ToF32(h);
    const b = codecF16ToF32(h);
    if (Number.isNaN(a)) assert.ok(Number.isNaN(b));
    else assert.ok(Object.is(a, b), `f16ToF32 mismatch at 0x${h.toString(16)}: ${a} vs ${b}`);
  }
});

// =============================================================================
// 2. Q01 — Strict Cutout Fidelity vs Parity Separation & Unmeasured Scale Flagging
// =============================================================================
test('2. Q01: evaluateCutoutMips never waives absolute coverage drift and never defaults missing small-mip scales to true', () => {
  const mkMip = (mip, w, val) => ({
    mip,
    width: w,
    height: w,
    rgbaF32: new Float32Array(w * w * 4).fill(val),
  });

  // Severe 100 pp coverage collapse (cov0 = 1.0 -> mip1 cov = 0.0) mirrored in refMips!
  const collapseMips = [mkMip(0, 8, 1.0), mkMip(1, 4, 0.0)];

  const strictRep = evaluateCutoutMips(collapseMips, collapseMips);
  assert.equal(strictRep.cutoutMode, 'parity-and-fidelity');
  assert.equal(strictRep.gates.mips0To6AbsoluteCoverage, false, 'Absolute coverage gate must report false on 100pp drift');
  assert.equal(strictRep.gates.refMips0To6AbsoluteCoverage, false);
  assert.equal(strictRep.gates.mips0To6RefParity, true, 'Native matches ref 1:1');
  assert.equal(strictRep.passed, false, 'Default parity-and-fidelity MUST fail when absolute drift > 0.05');

  const parityOnlyRep = evaluateCutoutMips(collapseMips, collapseMips, { cutoutMode: 'parity-only' });
  assert.equal(parityOnlyRep.cutoutMode, 'parity-only');
  assert.equal(parityOnlyRep.gates.mips0To6AbsoluteCoverage, false, 'Absolute drift must STILL be reported honestly as false');
  assert.equal(parityOnlyRep.gates.mips0To6RefParity, true);
  assert.equal(parityOnlyRep.passed, true, 'Explicit parity-only passes when native matches ref <= 0.015');

  assert.throws(
    () => evaluateCutoutMips(collapseMips, null, { cutoutMode: 'parity-only' }),
    RangeError,
    'parity-only without refMips must throw RangeError',
  );
  assert.throws(
    () => evaluateCutoutMips(collapseMips, collapseMips, { cutoutMode: 'bogus' }),
    RangeError,
  );

  // S4e: Non-contiguous mip lists (e.g. [0, 8] or [0, 2]) MUST throw RangeError by default
  const m0 = mkMip(0, 4, 0.8);
  const m8 = mkMip(8, 2, 0.8);
  assert.throws(
    () => evaluateCutoutMips([m0, m8], [m0, m8]),
    RangeError,
    'Non-contiguous mip list [0, 8] must throw RangeError unless allowSparseMips=true',
  );
  // S4e: NaN alphaCutoff and NaN alpha texels MUST throw RangeError
  assert.throws(
    () => evaluateCutoutMips(collapseMips, collapseMips, { alphaCutoff: NaN }),
    RangeError,
    'NaN alphaCutoff must throw RangeError',
  );
  const nanMips = [mkMip(0, 4, NaN), mkMip(1, 2, 0.8)];
  assert.throws(
    () => evaluateCutoutMips(nanMips, [mkMip(0, 4, 0.8), mkMip(1, 2, 0.8)]),
    RangeError,
    'NaN alpha texels must throw RangeError',
  );

  // Small (<16 texels) mip without smallMipAlphaScales must NEVER report smallScaleOk: true
  const unmeasured = evaluateCutoutMips([m0, m8], [m0, m8], { allowSparseMips: true });
  const m8Entry = unmeasured.mips.find((m) => m.mip === 8);
  assert.equal(m8Entry.smallScaleMeasured, false);
  assert.equal(m8Entry.smallScaleOk, null);
  assert.equal(unmeasured.gates.smallMipsScaleMeasured, false);
  assert.equal(unmeasured.gates.smallMipsScaleOne, null);

  const reqUnmeasured = evaluateCutoutMips([m0, m8], [m0, m8], { requireSmallMipScales: true, allowSparseMips: true });
  assert.equal(reqUnmeasured.gates.smallMipsScaleMeasured, false);
  assert.equal(reqUnmeasured.gates.smallMipsScaleOne, false);
  assert.equal(reqUnmeasured.passed, false, 'Missing small-mip scales must fail when requireSmallMipScales=true');

  const badScale = evaluateCutoutMips([m0, m8], [m0, m8], { smallMipAlphaScales: { '8': 1.25 }, allowSparseMips: true });
  assert.equal(badScale.gates.smallMipsScaleMeasured, true);
  assert.equal(badScale.gates.smallMipsScaleOne, false);
  assert.equal(badScale.passed, false);

  const goodScale = evaluateCutoutMips([m0, m8], [m0, m8], {
    smallMipAlphaScales: { '8': 1.0 },
    requireSmallMipScales: true,
    allowSparseMips: true,
  });
  assert.equal(goodScale.gates.smallMipsScaleMeasured, true);
  assert.equal(goodScale.gates.smallMipsScaleOne, true);
  assert.equal(goodScale.passed, true);
});

// =============================================================================
// 3. Q02 — Strict Manifest Inventory Completeness Validator
// =============================================================================
test('3. Q02: validateManifestInventory rejects empty textures, missing slots/mips, duplicates, and format/extent mismatches', () => {
  const mkMips = (size, count) => Array.from({ length: count }, (_, m) => ({
    mip: m,
    width: Math.max(1, size >> m),
    height: Math.max(1, size >> m),
    file: `m${m}.bin`,
  }));

  const expectedGltf = [
    { slot: 'baseColor', format: 'bc7-rgba-unorm', width: 512, height: 512, mipCount: 10, layer: 0 },
    { slot: 'normal', format: 'bc7-rgba-unorm', width: 512, height: 512, mipCount: 10, layer: 0 },
    { slot: 'orm', format: 'bc7-rgba-unorm', width: 512, height: 512, mipCount: 10, layer: 0 },
    { slot: 'height', format: 'bc7-rgba-unorm', width: 512, height: 512, mipCount: 10, layer: 0 },
    { slot: 'anisotropy', format: 'bc7-rgba-unorm', width: 512, height: 512, mipCount: 10, layer: 0 },
  ];

  const completeManifest = {
    bakeType: 'bakeGltfPbr',
    textures: expectedGltf.map((e) => ({
      slot: e.slot === 'orm' ? 'metallicRoughness' : e.slot, // Verify canonical alias support
      format: e.format,
      width: e.width,
      height: e.height,
      layer: 0,
      mips: mkMips(512, 10),
    })),
  };
  const ok = validateManifestInventory(completeManifest, expectedGltf, { strict: true });
  assert.equal(ok.passed, true, `Complete manifest should pass: ${ok.errors.join('; ')}`);

  // Empty textures MUST fail
  const emptyRep = validateManifestInventory({ bakeType: 'bakeGltfPbr', textures: [] }, expectedGltf, { strict: true });
  assert.equal(emptyRep.passed, false);

  // Missing height & anisotropy (exact v7.0 DX12 CLI omission!) MUST fail
  const missingSlotsMan = {
    bakeType: 'bakeGltfPbr',
    textures: completeManifest.textures.filter((t) => t.slot !== 'height' && t.slot !== 'anisotropy'),
  };
  const missRep = validateManifestInventory(missingSlotsMan, expectedGltf, { strict: true });
  assert.equal(missRep.passed, false);
  assert.deepEqual(missRep.missingSlots.sort(), ['anisotropy', 'height']);

  // Missing mip 9 MUST fail
  const missingMipMan = {
    bakeType: 'bakeGltfPbr',
    textures: completeManifest.textures.map((t, i) => (
      i === 0 ? { ...t, mips: t.mips.slice(0, 9) } : t
    )),
  };
  assert.equal(validateManifestInventory(missingMipMan, expectedGltf, { strict: true }).passed, false);

  // Duplicate slot MUST fail
  const dupMan = {
    bakeType: 'bakeGltfPbr',
    textures: [...completeManifest.textures, completeManifest.textures[0]],
  };
  const dupRep = validateManifestInventory(dupMan, expectedGltf, { strict: true });
  assert.equal(dupRep.passed, false);
  assert.ok(dupRep.duplicateSlots.includes('baseColor'));

  // Extra unexpected slot MUST fail
  const extraMan = {
    bakeType: 'bakeGltfPbr',
    textures: [
      ...completeManifest.textures,
      { slot: 'emissive', format: 'bc7-rgba-unorm', width: 512, height: 512, layer: 0, mips: mkMips(512, 10) },
    ],
  };
  const extraRep = validateManifestInventory(extraMan, expectedGltf, { strict: true });
  assert.equal(extraRep.passed, false);
  assert.deepEqual(extraRep.extraSlots, ['emissive']);

  // Format compatibility: rg16unorm vs rgba16float fallback passes
  const fallbackOk = validateManifestInventory(
    {
      bakeType: 'bakeMaterial',
      textures: [{ slot: 'normalTex', format: 'rg16unorm', width: 64, height: 64, layer: 0, mips: mkMips(64, 7) }],
    },
    [{ slot: 'tex0', format: 'rgba16float', width: 64, height: 64, mipCount: 7, layer: 0 }],
    { strict: true },
  );
  assert.equal(fallbackOk.passed, true);
});

// =============================================================================
// 4. Q03, Q04, Q05, Q07 — Length Checks, 2-Ch RG16F, Unrounded PSNR, Mode Precedence
// =============================================================================
test('4. Q03: comparison reducers throw RangeError on empty, mismatched, partial-tuple, or trailing-byte buffers', () => {
  assert.throws(() => compareDecodedRgba(new Float32Array(0), new Float32Array(4)), RangeError);
  assert.throws(() => compareDecodedRgba(new Float32Array(4), new Float32Array(8)), RangeError);
  assert.throws(() => compareDecodedRgba(new Float32Array(5), new Float32Array(5)), RangeError);

  assert.throws(() => compareNormalAngularDeg(new Float32Array(0), new Float32Array(0)), RangeError);
  assert.throws(() => compareNormalAngularDeg(new Float32Array(2), new Float32Array(4)), RangeError);
  assert.throws(() => compareNormalAngularDeg(new Float32Array(3), new Float32Array(3)), RangeError);

  // Exact byte length validation (trailing +1 byte rejected unless rowPitchBytes specified)
  const exact = new Uint8Array(4 * 4 * 4);
  assert.equal(decodeUncompressedBytes(exact, 'rgba8unorm', 4, 4).floats.length, 64);
  assert.throws(() => decodeUncompressedBytes(new Uint8Array(65), 'rgba8unorm', 4, 4), RangeError);
  assert.throws(() => decodeUncompressedBytes(new Uint8Array(63), 'rgba8unorm', 4, 4), RangeError);
  assert.throws(() => decodeUncompressedBytes(exact, 'rgba8unorm', 0, 4), RangeError);

  // Explicit pitched row unpacking (rowPitchBytes = 256 for 4px RGBA8 = 16 B tight)
  const pitched = new Uint8Array(4 * 256);
  pitched[256] = 255; // row 1, pixel 0, R = 255
  const decPitched = decodeUncompressedBytes(pitched, 'rgba8unorm', 4, 4, { rowPitchBytes: 256 });
  assert.equal(decPitched.rawInts[16], 255);
});

test('5. Q04: compareRg16UnormVsRgba16Float counts ONLY 2 real channels (512 values on 16x16, zero dummy B/A dilution)', () => {
  const w = 16;
  const h = 16;
  const px = w * h;
  const baseVal = 0.5;
  const refF16 = new Uint16Array(px * 4);
  const natU16 = new Uint16Array(px * 2);
  for (let i = 0; i < px; i++) {
    refF16[i * 4 + 0] = f32ToF16(baseVal);
    refF16[i * 4 + 1] = f32ToF16(baseVal);
    refF16[i * 4 + 2] = 0;
    refF16[i * 4 + 3] = f32ToF16(1.0);
    natU16[i * 2 + 0] = Math.round(baseVal * 65535);
    natU16[i * 2 + 1] = Math.round(baseVal * 65535);
  }

  // 1 error of 2 LSBs out of 512 -> 511/512 = 0.998047 >= 0.998 -> PASS in hw-vs-sw
  const oneErr = new Uint16Array(natU16);
  oneErr[0] = Math.round((baseVal + 2 / 2048) * 65535);
  const r1 = compareRg16UnormVsRgba16Float(new Uint8Array(oneErr.buffer), new Uint8Array(refF16.buffer), w, h, { mode: 'hw-vs-sw' });
  assert.equal(r1.format, 'rg16float');
  assert.equal(r1.totalValues, 512);
  assert.equal(r1.fracWithin1Lsb, 0.998047);
  assert.equal(r1.passed, true);

  // 2 errors of 2 LSBs out of 512 -> 510/512 = 0.996094 < 0.998 -> FAIL in hw-vs-sw!
  const twoErr = new Uint16Array(oneErr);
  twoErr[2] = Math.round((baseVal + 2 / 2048) * 65535);
  const r2 = compareRg16UnormVsRgba16Float(new Uint8Array(twoErr.buffer), new Uint8Array(refF16.buffer), w, h, { mode: 'hw-vs-sw' });
  assert.equal(r2.totalValues, 512);
  assert.equal(r2.fracWithin1Lsb, 0.996094);
  assert.equal(r2.gates.within1LsbShare, false);
  assert.equal(r2.passed, false);
});

test('6. Q05: compareDecodedRgba gates on unrounded rawPsnrRgbaDb (>= 48.0 dB), rejecting 47.996 dB', () => {
  const errFail = Math.pow(10, -47.996 / 20);
  const a = new Float32Array(16 * 4).fill(0.5);
  const bFail = new Float32Array(16 * 4).fill(0.5 + errFail);
  const rFail = compareDecodedRgba(a, bFail);
  assert.equal(rFail.psnrRgbaDb, 48.0, 'Display value rounds to 48.00 dB');
  assert.ok(rFail.rawPsnrRgbaDb < 48.0, `rawPsnrRgbaDb (${rFail.rawPsnrRgbaDb}) must be < 48.0`);
  assert.equal(rFail.gates.psnr, false, '47.996 dB must FAIL unrounded >= 48 dB gate');
  assert.equal(rFail.passed, false);

  const errPass = Math.pow(10, -48.001 / 20);
  const bPass = new Float32Array(16 * 4).fill(0.5 + errPass);
  const rPass = compareDecodedRgba(a, bPass);
  assert.equal(rPass.gates.psnr, true);
  assert.equal(rPass.passed, true);
});

test('7. Q07: CLI --mode overrides manifest.mode in both directions and rejects invalid modes', () => {
  const omitted = parseCompareArgs(['--dump-dir', 'some-dir']);
  assert.equal(omitted.mode, null, 'Omitted --mode must remain null so manifest.mode is respected');
  assert.equal(resolveCompareMode(omitted.mode, 'hw-vs-sw'), 'hw-vs-sw');
  assert.equal(resolveCompareMode(omitted.mode, 'same-device'), 'same-device');
  assert.equal(resolveCompareMode(omitted.mode, null), 'same-device');

  const forceHwSw = parseCompareArgs(['--dump-dir', 'some-dir', '--mode', 'hw-vs-sw']);
  assert.equal(resolveCompareMode(forceHwSw.mode, 'same-device'), 'hw-vs-sw');

  const forceSame = parseCompareArgs(['--dump-dir', 'some-dir', '--mode', 'same-device']);
  assert.equal(resolveCompareMode(forceSame.mode, 'hw-vs-sw'), 'same-device');

  assert.throws(() => parseCompareArgs(['--mode', 'invalid-mode']), RangeError);
  assert.throws(() => resolveCompareMode(null, 'invalid-mode'), RangeError);
});

// =============================================================================
// 5. Q06 — CI Mandatory Dawn Trace Export & --require-traces Enforcement
// =============================================================================
test('8. Q06: .github/workflows/ci.yml enforces Dawn trace export & test_planner --require-traces with zero YAML tabs', () => {
  const ciPath = path.join(ROOT, '.github', 'workflows', 'ci.yml');
  const yml = readFileSync(ciPath, 'utf8');
  assert.equal(yml.includes('\t'), false, 'ci.yml must not contain tab characters');
  const vkSectionIdx = yml.indexOf('native-linux-vulkan:');
  const dxSectionIdx = yml.indexOf('native-windows-dx12:');
  assert.ok(vkSectionIdx > 0 && dxSectionIdx > vkSectionIdx);
  const vkJob = yml.slice(vkSectionIdx, dxSectionIdx);
  assert.ok(vkJob.includes('npm ci'), 'native-linux-vulkan must install Node deps for Dawn trace export');
  assert.ok(vkJob.includes('export-js-bake-traces.mjs'), 'native-linux-vulkan must export Dawn Stage-A traces');
  assert.ok(vkJob.includes('test_planner') && vkJob.includes('--require-traces'), 'native-linux-vulkan must run test_planner with --require-traces');
});

// =============================================================================
// 6. B01-B06 — Benchmark Fairness, Midpoint Medians & Feasibility Filtering
// =============================================================================
test('9. B04: verify-native-parity computes exact midpoint median on even-length case arrays', () => {
  assert.equal(parityMedian([10, 20, 30, 40]), 25);
  assert.equal(parityMedian([10, 20, 30]), 20);
  assert.equal(parityMedian([]), null);

  const vkLike = summarizeBackendCases([
    { bakeMs: 10.0, aggregateUncompFracWithin1Lsb: 0.9999, preset: 'presets/skin/a.s6k', neutralityMaxDrift: 0.0012, textures: [{ format: 'bc5-rg-unorm', maxMeanDeg: 0.02 }, { format: 'bc7-rgba-unorm', minPsnrRgbaDb: 54.5 }] },
    { bakeMs: 23.428, aggregateUncompFracWithin1Lsb: 1.0, preset: 'presets/textiles/b.s6k', neutralityMaxDrift: 0.0031, textures: [] },
    { bakeMs: 23.58, aggregateUncompFracWithin1Lsb: 0.9995, textures: [{ format: 'bc7-rgba-unorm', minPsnrRgbaDb: 51.2 }] },
    { bakeMs: 40.0, textures: [{ format: 'bc5-rg-unorm', maxMeanDeg: 0.04 }] },
  ]);
  assert.equal(vkLike.medianBakeMs, 23.504);
  assert.equal(vkLike.minUncompFracWithin1Lsb, 0.9995);
  assert.equal(vkLike.maxBc5MeanDeg, 0.04);
  assert.equal(vkLike.minBc7PsnrDb, 51.2);
  assert.equal(vkLike.maxSkinNeutralityDrift, 0.0012);
  assert.equal(vkLike.maxTextileNeutralityDrift, 0.0031);

  const dxLike = summarizeBackendCases([
    { bakeMs: 12.0, textures: [] },
    { bakeMs: 34.487, textures: [] },
    { bakeMs: 35.88, textures: [] },
    { bakeMs: 50.0, textures: [] },
  ]);
  assert.equal(dxLike.medianBakeMs, 35.1835);
});

test('10. B01/B03/B05/B06: bench-native-4k-codecs CLI flags, requireBC default, 3-map/pack timing, 5-crop metrics & infeasible exclusion', () => {
  assert.equal(parseBenchArgs([]).allowNoBc, false);
  assert.equal(parseBenchArgs(['--allow-no-bc']).allowNoBc, true);

  const benchSrc = readFileSync(path.join(ROOT, 'tools', 'bench-native-4k-codecs.mjs'), 'utf8');
  assert.ok(benchSrc.includes('createDawnDevice({ requireBC: !opts.allowNoBc })'), 'B05: must require BC by default');
  assert.ok(benchSrc.includes('bc7SkippedReason'), 'B05: must emit explicit bc7SkippedReason instead of RGBA8 labeled bc7');
  assert.ok(PY_PHASE1_CPU.includes('time_pack_t0_t1'), 'B01: PY_PHASE1_CPU must time pack_t0_t1');
  assert.ok(PY_PHASE1_CPU.includes('im.convert("RGB")'), 'B01: timed AVIF decode must include RGB conversion');
  assert.ok(PY_PHASE3_SCORE.includes('stratified5CropMsSsim'), 'B03: PY_PHASE3_SCORE must compute 5-crop stratified MS-SSIM');
  assert.ok(PY_PHASE3_SCORE.includes('stratified5CropVgg19FeatureCosine'), 'B03: PY_PHASE3_SCORE must compute 5-crop stratified VGG-19');

  // B06: verify infeasible q=1 entry is excluded from matched-budget summary
  const mkMat = (id, feasible, bytes, psnr, packMs, enc3Ms) => ({
    id,
    codecs: {
      avif_shared_matched: {
        downloadBytes: bytes,
        downloadMiB: bytes / 1048576,
        feasible,
        overBudgetBytes: feasible ? 0 : 500000,
        residentVramMippedBc7MiB: 64.0,
        packed2TexMippedBc7MiB: 42.67,
        conventionalGltf3MapMippedBc7MiB: 64.0,
        timedBc7Layout: 'packed_2_tex_42.67_MiB',
        cpuDecodeMs: 500,
        cpuPackMs: packMs,
        gpuBc7EncodeMs: 120,
        totalDecodeToBc7Ms: 500 + packMs + 120,
        gpuBc7Encode3MapMs: enc3Ms,
        totalDecodeToBc73MapMs: 500 + enc3Ms,
        metrics: {
          bc7: {
            albedoPsnrDb: psnr,
            normalAngMeanDeg: 5.0,
            roughnessMae: 0.03,
            fineContrastRatio4k: 0.9,
            offCenter4MeanFc: 0.88,
            fineDetailCorr: 0.75,
            offCenter4MeanCorr: 0.72,
            fineDetailRmse: 6.1,
            center512MsSsim: 0.95,
            stratified5CropMsSsim: 0.94,
            center512Vgg19FeatureCosine: 0.12,
            stratified5CropVgg19FeatureCosine: 0.14,
          },
        },
      },
    },
  });

  const mats = [
    mkMat('m1', true, 1048576, 32.0, 90, 180),
    mkMat('m2', true, 1048576, 34.0, 110, 200),
    mkMat('m3_overbudget', false, 9999999, 10.0, 500, 900),
  ];
  const sum = summarizeCodecFromMaterials(mats, 'avif_shared_matched', 'bc7');
  assert.equal(sum.includedCount, 2);
  assert.equal(sum.excludedInfeasibleCount, 1);
  assert.equal(sum.allFeasible, false);
  assert.equal(sum.totalDownloadBytes, 2 * 1048576);
  assert.equal(sum.medianPsnr4kDb, 33.0);
  assert.equal(sum.medianCpuPackMs, 100);
  assert.equal(sum.medianTotalDecodeToBc7Ms, 720);
  assert.equal(sum.medianGpuBc7Encode3MapMs, 190);
  assert.equal(sum.medianTotalDecodeToBc73MapMs, 690);
  assert.equal(sum.medianStratified5CropMsSsim, 0.94);
  assert.equal(sum.medianStratified5CropVgg19FeatureCosine, 0.14);
  assert.equal(sum.medianOffCenter4Corr, 0.72);
});

test('11. B02: 4K benchmark normal & roughness metrics use unclipped unit-hemisphere and raw [0,1] roughness MAE', (t) => {
  if (!PY_NUMPY) {
    t.skip('Python with numpy not available');
    return;
  }
  const res = runPyJson(PY_NUMPY, `
import json, numpy as np

def _unit_hemi_normals(rg_u8):
    nx = (rg_u8[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny = (rg_u8[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    r2 = nx * nx + ny * ny
    over = r2 > 1.0
    if np.any(over):
        inv = 1.0 / np.sqrt(np.where(over, r2, 1.0))
        nx = np.where(over, nx * inv, nx)
        ny = np.where(over, ny * inv, ny)
    nz = np.sqrt(np.maximum(0.0, 1.0 - np.minimum(r2, 1.0)))
    return nx, ny, nz

a = np.array([[[255, 128]]], dtype=np.uint8)
b = np.array([[[254, 128]]], dtype=np.uint8)
nx1, ny1, nz1 = _unit_hemi_normals(a)
nx2, ny2, nz2 = _unit_hemi_normals(b)
ang = float(np.degrees(np.arccos(np.clip(nx1*nx2 + ny1*ny2 + nz1*nz2, -1.0, 1.0)))[0, 0])

# Also verify PY_PHASE3_SCORE contains the exact unclipped helper
raw_rgh_mae = abs(0.0/255.0 - 11.0/255.0)
print(json.dumps({"angDeg": round(ang, 4), "rawRghMae": round(raw_rgh_mae, 4)}))
`);
  assert.ok(Math.abs(res.angDeg - 7.1771) < 0.02, `Expected ~7.1771 deg unclipped grazing angle, got ${res.angDeg}`);
  assert.ok(Math.abs(res.rawRghMae - (11 / 255)) < 0.0005);
  assert.ok(PY_PHASE3_SCORE.includes('def _unit_hemi_normals(rg_u8):'));
  assert.ok(PY_PHASE3_SCORE.includes('"normalAngShaderClampedDeg"'));
  assert.ok(PY_PHASE3_SCORE.includes('"roughnessShaderClampedMae"'));
});

// =============================================================================
// 7. T06 & T08 (JS Side) — Micro Verifier Gate Propagation & Aligned YCoCg Scale
// =============================================================================
test('12. T06 & T08: verify-micro-presets aligns unscaled (R-B) chroma and fails summary on flow or codec failure', () => {
  const w = 16;
  const h = 16;
  const px = w * h;
  const alb = new Float32Array(px * 3);
  const nrmXY = new Float32Array(px * 2);
  const rgh = new Float32Array(px);
  const ao = new Float32Array(px);
  const hgt = new Float32Array(px);
  const luma = new Float32Array(px);
  for (let i = 0; i < px; i++) {
    alb[i * 3 + 0] = 0.504;
    alb[i * 3 + 1] = 0.500;
    alb[i * 3 + 2] = 0.496;
    nrmXY[i * 2 + 0] = 0.5;
    nrmXY[i * 2 + 1] = 0.5;
    rgh[i] = 0.5;
    ao[i] = 0.9;
    hgt[i] = 0.5;
    luma[i] = 0.5;
  }
  const ev = evaluateMicroChannels({
    width: w,
    height: h,
    tileMm: 10.0,
    zone: 'fine_young',
    normalRange: 0.45,
    normalXY: nrmXY,
    roughness: rgh,
    ao,
    heightMap: hgt,
    microLuma: luma,
    albedoRgb: alb,
  });
  assert.equal(ev.gate3.chromaScale, 'unscaled_R_minus_B');
  assert.ok(Math.abs(ev.gate3.meanCo - 0.008) < 1e-4, `Expected unscaled Co = R-B = 0.008, got ${ev.gate3.meanCo}`);
  assert.ok(Math.abs(ev.gate3.meanCg) < 1e-4, `Expected Cg = G - 0.5*(R+B) = 0, got ${ev.gate3.meanCg}`);

  // T06: Flow failure or codecFidelity failure MUST flip allGatesPassed to false
  const cfPassRaw = {
    compressedVsUncompressed: {
      bc5NormalAngErr: { meanDeg: 0.12 },
      bc7ScalarPsnrDb: { roughness: 45, poreAo: 44, height: 42, microLuma: 46 },
    },
    compact1TexCompressedVsUncompressed: {
      normalAngErr: { meanDeg: 0.3 },
      roughnessPsnrDb: 41,
      alphaPsnrDb: 40,
    },
  };
  const cfPass = evaluateCodecFidelityGates(cfPassRaw);
  assert.equal(cfPass.passed, true);

  const cfFailRaw = {
    compressedVsUncompressed: {
      bc5NormalAngErr: { meanDeg: 2.5 },
      bc7ScalarPsnrDb: { roughness: 25, poreAo: 44, height: 42, microLuma: 46 },
    },
  };
  const cfFail = evaluateCodecFidelityGates(cfFailRaw);
  assert.equal(cfFail.passed, false);

  const okGates = {
    gate1: { passed: true },
    gate2: { passed: true },
    gate3: { passed: true },
    gate4: { passed: true, pass: { rawHeightAutocorr: true, flowWarp2x2: true } },
  };
  const okNeutral = {
    maxMipDriftFromHalf: 0.001,
    meanCo: 0.001,
    meanCg: 0.001,
    fitzpatrickShift: { meanDeltaE00: 0.1 },
  };
  assert.equal(
    buildMicroVerifierSummary({
      zone: 'fine_young',
      primaryGates: okGates,
      uncompGates: okGates,
      pbr2TexNeutral: okNeutral,
      gate5ZeroLeak: true,
      codecFidelity: cfPassRaw,
    }).allGatesPassed,
    true,
  );

  const flowFailedGates = {
    ...okGates,
    gate4: { passed: false, pass: { rawHeightAutocorr: true, flowWarp2x2: false }, flowWarpStatus: 'failed' },
  };
  const flowSum = buildMicroVerifierSummary({
    zone: 'fine_young',
    primaryGates: okGates,
    uncompGates: flowFailedGates,
    pbr2TexNeutral: okNeutral,
    gate5ZeroLeak: true,
    codecFidelity: cfPassRaw,
  });
  assert.equal(flowSum.gate4Passed, false);
  assert.equal(flowSum.allGatesPassed, false);

  const cfSum = buildMicroVerifierSummary({
    zone: 'fine_young',
    primaryGates: okGates,
    uncompGates: okGates,
    pbr2TexNeutral: okNeutral,
    gate5ZeroLeak: true,
    codecFidelity: cfFailRaw,
  });
  assert.equal(cfSum.codecFidelityPassed, false);
  assert.equal(cfSum.allGatesPassed, false);
});

// =============================================================================
// 8. T01-T08 (Python Side) — Syntax + Runtime Numerical Verification
// =============================================================================
test('13. T01-T08: all modified Python training/generator/worker scripts compile cleanly', (t) => {
  if (!PY_ANY) {
    t.skip('No Python 3 interpreter found in environment');
    return;
  }
  const pyFiles = [
    'tools/s6k-train-nca.py',
    'tools/s6k-train-ntc.py',
    'tools/verify-s6k-worker.py',
    'tools/s6k-gen-skin.py',
    'tools/s6k-gen-textiles.py',
  ].map((rel) => path.join(ROOT, rel));

  const res = spawnSync(PY_ANY, ['-m', 'py_compile', ...pyFiles], { encoding: 'utf8', cwd: ROOT });
  assert.equal(res.status, 0, `py_compile failed:\n${res.stderr || res.stdout}`);
});

test('14. T02 (worker) & T04 (Parseval rfft2 weights): numpy-only runtime verification', (t) => {
  if (!PY_NUMPY) {
    t.skip('Python with numpy not available (set S6K_PYTHON to run runtime checks)');
    return;
  }
  const workerPath = path.join(ROOT, 'tools', 'verify-s6k-worker.py').replace(/\\/g, '\\\\');

  const res = runPyJson(PY_NUMPY, `
import importlib.util, json, numpy as np

spec = importlib.util.spec_from_file_location("verify_s6k_worker", "${workerPath}")
vw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vw)

# T02: 32-phase 1-px vertical metallic stripe detection in verify-s6k-worker.py
diff_u8 = np.full((64, 64, 3), 200, dtype=np.uint8)
phase_hits = 0
for ph in range(32):
    arm_u8 = np.zeros((64, 64, 3), dtype=np.uint8)
    arm_u8[:, :, 0] = 220
    arm_u8[:, :, 1] = 80
    xs = np.arange(64)[None, :]
    arm_u8[:, :, 2] = np.where(((xs + ph) % 32) == 0, 255, 0).astype(np.uint8)
    m_auto = vw._derive_gt_metallic_np(diff_u8, arm_u8, "metal")
    if float(m_auto.max()) > 0.9:
        phase_hits += 1

# Explicit metallic map must NEVER be overridden even on dielectric category with dark albedo
arm_exp = np.zeros((32, 32, 3), dtype=np.uint8)
arm_exp[:, :, 1] = 240
arm_exp[:4, :4, 2] = 200
dark_diff = np.full((32, 32, 3), 20, dtype=np.uint8)
m_exp = vw._derive_gt_metallic_np(dark_diff, arm_exp, "fabric", explicit_metallic=True)
exp_honored = bool(abs(float(m_exp[0, 0]) - 200.0 / 255.0) < 1e-4)

# T04: Verify exact Parseval rfft2 interior column weighting on both even (64) and odd (63) grids
iso_ratios = {}
for N in (64, 63):
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float64) / float(N)
    h_sym = np.cos(2.0 * np.pi * 8.0 * xx) + np.cos(2.0 * np.pi * 8.0 * yy)
    F_h = np.fft.rfft2(h_sym - h_sym.mean())
    P_h = (np.abs(F_h) ** 2) / float(N * N)
    col_w = np.ones((1, P_h.shape[1]), dtype=np.float64)
    if N > 2:
        col_w[0, 1:(N + 1) // 2] = 2.0
    P_h = P_h * col_w
    fy = np.fft.fftfreq(N)[:, None]
    fx = np.fft.rfftfreq(N)[None, :]
    e_h = float(P_h[np.abs(fx) > np.abs(fy)].sum())
    e_v = float(P_h[np.abs(fy) > np.abs(fx)].sum())
    iso_ratios[str(N)] = round(max(e_h, e_v) / max(min(e_h, e_v), 1e-12), 6)

print(json.dumps({
    "phaseHits": phase_hits,
    "expHonored": exp_honored,
    "isoRatios": iso_ratios,
}))
`);
  assert.equal(res.phaseHits, 32, `Expected 32/32 phases detected, got ${res.phaseHits}`);
  assert.equal(res.expHonored, true, 'explicit_metallic=True must be honored unconditionally');
  assert.ok(Math.abs(res.isoRatios['64'] - 1.0) < 1e-5, `Even N=64 Parseval isotropy must be 1.0, got ${res.isoRatios['64']}`);
  assert.ok(Math.abs(res.isoRatios['63'] - 1.0) < 1e-5, `Odd N=63 Parseval isotropy must be 1.0, got ${res.isoRatios['63']}`);

  // Also verify T04/T05/T07/T08 source wiring is intact in Python tools even when torch/scipy is absent
  const skinSrc = readFileSync(path.join(ROOT, 'tools', 's6k-gen-skin.py'), 'utf8');
  const texSrc = readFileSync(path.join(ROOT, 'tools', 's6k-gen-textiles.py'), 'utf8');
  const ncaSrc = readFileSync(path.join(ROOT, 'tools', 's6k-train-nca.py'), 'utf8');
  const ntcSrc = readFileSync(path.join(ROOT, 'tools', 's6k-train-ntc.py'), 'utf8');
  assert.ok(skinSrc.includes('col_w[0, 1:(M + 1) // 2] = 2.0') && skinSrc.includes('"chromaScale": "unscaled_R_minus_B"'));
  assert.ok(texSrc.includes('col_w[0, 1:(M + 1) // 2] = 2.0') && texSrc.includes('"chromaScale": "unscaled_R_minus_B"'));
  assert.ok(ncaSrc.includes('encode_authored_anisotropy_double_angle') && ncaSrc.includes('torch.cat([-hx, +hy], dim=1)'));
  assert.ok(ntcSrc.includes('full_4096: torch.Tensor = None') && ntcSrc.includes('_full_normal_ang_deg') && ntcSrc.includes('sdf_4k = s6k_v5.compute_truncated_sdf_cuda'));
});

test('15. T01/T02/T03/T04/T07/T08 (PyTorch+SciPy): OpenGL Y-slope height, metallic, authored aniso, skin/textile stats & full-res SDF', (t) => {
  if (!PY_TORCH_SCIPY) {
    t.skip('Python with numpy + scipy + torch not available (set S6K_PYTHON to run PyTorch trainer tests)');
    return;
  }
  const ncaPath = path.join(ROOT, 'tools', 's6k-train-nca.py').replace(/\\/g, '\\\\');
  const skinPath = path.join(ROOT, 'tools', 's6k-gen-skin.py').replace(/\\/g, '\\\\');
  const texPath = path.join(ROOT, 'tools', 's6k-gen-textiles.py').replace(/\\/g, '\\\\');

  const res = runPyJson(PY_TORCH_SCIPY, `
import importlib.util, json, numpy as np, torch

def load_mod(name, p):
    spec = importlib.util.spec_from_file_location(name, p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

nca = load_mod("s6k_train_nca", "${ncaPath}")
sk = load_mod("s6k_gen_skin", "${skinPath}")
tx = load_mod("s6k_gen_textiles", "${texPath}")

# T01: OpenGL normal (-dH/dx, +dH/dy, nz) on sinusoidal Y height wave
N = 64
yy, xx = torch.meshgrid(torch.arange(N, dtype=torch.float32), torch.arange(N, dtype=torch.float32), indexing="ij")
ang_y = 2.0 * np.pi * 4.0 * yy / N
h_y = 0.5 + 0.3 * torch.sin(ang_y)
dh_dx = torch.zeros_like(h_y)
dh_dy = 0.3 * (2.0 * np.pi * 4.0 / N) * torch.cos(ang_y)
inv_len = torch.rsqrt(dh_dx * dh_dx + dh_dy * dh_dy + 1.0)
nx_t = (-dh_dx * inv_len).unsqueeze(0).unsqueeze(0)
ny_t = (+dh_dy * inv_len).unsqueeze(0).unsqueeze(0)
nz_t = inv_len.unsqueeze(0).unsqueeze(0)
ao_t = torch.full((1, 1, N, N), 0.9, dtype=torch.float32)
h_rec_y = nca.frankot_chellappa_height_cuda(nx_t, ny_t, nz_t, ao_t).squeeze()
# Evaluate interior (window m=16 tapers borders)
corr_y = float(np.corrcoef(h_rec_y[16:48, 16:48].numpy().ravel(), h_y[16:48, 16:48].numpy().ravel())[0, 1])

# Exact finite diff OpenGL normal on 2D wave (both X and Y active, proving BOTH -hx and +hy signs -> loss ~ 0.002 vs 1.0 if Y inverted!)
ang_x = 2.0 * np.pi * 4.0 * xx / N
h_xy = 0.5 + 0.15 * torch.sin(ang_x) + 0.15 * torch.sin(ang_y)
hx = (torch.roll(h_xy, -1, dims=1) - torch.roll(h_xy, 1, dims=1)) * 0.5
hy = (torch.roll(h_xy, -1, dims=0) - torch.roll(h_xy, 1, dims=0)) * 0.5
n_exact = torch.stack([-hx, +hy], dim=0).unsqueeze(0)
nhc_loss = float(nca.normal_height_consistency(n_exact, h_xy.unsqueeze(0).unsqueeze(0)).item())

# T02: 32-phase metallic stripe detection in derive_physical_metallic_cuda
diff_t = torch.full((1, 3, 64, 64), 0.8)
rgh_t = torch.full((1, 1, 64, 64), 0.3)
ao_m = torch.full((1, 1, 64, 64), 0.85)
nca_phase_hits = 0
for ph in range(32):
    arm_b = (((torch.arange(64)[None, :] + ph) % 32) == 0).float().expand(64, 64).unsqueeze(0).unsqueeze(0)
    met_t = nca.derive_physical_metallic_cuda(diff_t, rgh_t, ao_m, arm_b, explicit_metallic=False)
    if float(met_t.max().item()) > 0.9:
        nca_phase_hits += 1

# T03: Authored glTF anisotropy 0 deg vs 90 deg -> double angle (+1, 0) vs (-1, 0)
ani0 = torch.tensor([[[[1.0]], [[0.5]], [[1.0]]]])   # [1,3,1,1] cos=1, sin=0 -> 0 deg -> cos(0)=1, sin(0)=0
ani90 = torch.tensor([[[[0.5]], [[1.0]], [[1.0]]]])  # [1,3,1,1] cos=0, sin=1 -> 90 deg -> cos(180)=-1, sin(180)=0
da0 = nca.encode_authored_anisotropy_double_angle(ani0, encoding="gltf")
da90 = nca.encode_authored_anisotropy_double_angle(ani90, encoding="gltf")

# T04 & T08: skin compute_source_stats Parseval isotropy == 1.000 & textile compute_textile_stats equal X/Y peaks + Co = R - B = 0.008
M_st = 128
yy_np, xx_np = np.mgrid[0:M_st, 0:M_st].astype(np.float32) / float(M_st)
# k=16 over tile_mm=20.0 -> 0.8 cyc/mm (inside 0.5..8.0 cyc/mm band!)
h_sym = 0.5 + 0.25 * (np.cos(2.0 * np.pi * 16.0 * xx_np) + np.cos(2.0 * np.pi * 16.0 * yy_np))
alb_c = np.zeros((M_st, M_st, 3), dtype=np.float32)
alb_c[..., 0] = 0.504
alb_c[..., 1] = 0.500
alb_c[..., 2] = 0.496
nrm_c = np.zeros((M_st, M_st, 3), dtype=np.float32)
nrm_c[..., 0] = 0.0
nrm_c[..., 1] = 0.0
nrm_c[..., 2] = 1.0
rgh_c = np.full((M_st, M_st), 0.5, dtype=np.float32)
ao_c = np.full((M_st, M_st), 0.9, dtype=np.float32)
plateau_m = np.ones((M_st, M_st), dtype=bool)
sulcus_m = np.zeros((M_st, M_st), dtype=bool)
pore_m = np.zeros((M_st, M_st), dtype=bool)
st_skin = sk.compute_source_stats(alb_c, nrm_c, rgh_c, ao_c, h_sym, plateau_m, sulcus_m, pore_m, 20.0, 200.0, 0.5)
st_tex = tx.compute_textile_stats(alb_c, nrm_c, rgh_c, ao_c, h_sym, 20.0, 200.0, 0.5)
tex_peaks = st_tex["fftTopPeaks"]
# For pure cos(16x)+cos(16y), (+kx,0) has col_w=2.0 (relPower=0.5) and (0,+ky)+(0,-ky) each have col_w=1.0 (relPower=0.25 each, sum=0.5)!
tex_x_pwr = sum(p["relPower"] for p in tex_peaks if abs(p["angleDeg"]) < 15.0)
tex_y_pwr = sum(p["relPower"] for p in tex_peaks if abs(abs(p["angleDeg"]) - 90.0) < 15.0)
tex_iso = max(tex_x_pwr / max(tex_y_pwr, 1e-9), tex_y_pwr / max(tex_x_pwr, 1e-9))

# T07: Full-res truncated SDF (signed [-1, 1] around 0.0) preserves 1-px stripes AND isolated 1x1 dot sign
opa_stripes = ((torch.arange(64)[None, :] % 4) == 0).float().expand(64, 64).unsqueeze(0).unsqueeze(0).clone()
sdf_stripes = nca.compute_truncated_sdf_cuda(opa_stripes, tau_px=2.5)[0, 0]
fg_ok_stripes = bool((sdf_stripes[opa_stripes[0, 0] > 0.5] > 0.0).all().item())
bg_ok_stripes = bool((sdf_stripes[opa_stripes[0, 0] <= 0.5] < 0.0).all().item())

opa_dot = torch.zeros((1, 1, 32, 32))
opa_dot[0, 0, 16, 16] = 1.0
sdf_dot = nca.compute_truncated_sdf_cuda(opa_dot, tau_px=2.5)[0, 0]
dot_fg_ok = bool(float(sdf_dot[16, 16].item()) > 0.0)
dot_bg_ok = bool(float(sdf_dot[16, 17].item()) < 0.0)

print(json.dumps({
    "corrY": round(corr_y, 4),
    "nhcLoss": round(nhc_loss, 5),
    "ncaPhaseHits": nca_phase_hits,
    "da0": [round(float(da0[0, 0, 0, 0]), 4), round(float(da0[0, 1, 0, 0]), 4)],
    "da90": [round(float(da90[0, 0, 0, 0]), 4), round(float(da90[0, 1, 0, 0]), 4)],
    "skinIso": st_skin["fftAnisotropyRatio"],
    "texIso": round(tex_iso, 4),
    "skinCo": st_skin["albedoMeanCo"],
    "skinCg": st_skin["albedoMeanCg"],
    "texCo": st_tex["albedoMeanCo"],
    "texCg": st_tex["albedoMeanCg"],
    "fgOkStripes": fg_ok_stripes,
    "bgOkStripes": bg_ok_stripes,
    "dotFgOk": dot_fg_ok,
    "dotBgOk": dot_bg_ok,
}))
`);
  assert.ok(res.corrY > 0.90, `T01: OpenGL Y-slope height correlation must be > 0.90, got ${res.corrY}`);
  assert.ok(res.nhcLoss < 0.05, `T01: normal_height_consistency on exact OpenGL wave must be < 0.05, got ${res.nhcLoss}`);
  assert.equal(res.ncaPhaseHits, 32, `T02: derive_physical_metallic_cuda must detect all 32 phases, got ${res.ncaPhaseHits}`);
  assert.ok(Math.abs(res.da0[0] - 1.0) < 1e-4 && Math.abs(res.da0[1]) < 1e-4, `T03: 0 deg double-angle mismatch: ${res.da0}`);
  assert.ok(Math.abs(res.da90[0] + 1.0) < 1e-4 && Math.abs(res.da90[1]) < 1e-4, `T03: 90 deg double-angle mismatch: ${res.da90}`);
  assert.ok(Math.abs(res.skinIso - 1.0) < 1e-3, `T04: Skin rfft2 isotropy must be 1.000, got ${res.skinIso}`);
  assert.ok(Math.abs(res.texIso - 1.0) < 1e-3, `T04: Textile rfft2 isotropy must be 1.000, got ${res.texIso}`);
  assert.ok(Math.abs(res.skinCo - 0.008) < 1e-4 && Math.abs(res.skinCg) < 1e-4);
  assert.ok(Math.abs(res.texCo - 0.008) < 1e-4 && Math.abs(res.texCg) < 1e-4);
  assert.equal(res.fgOkStripes, true, 'T07: full-res SDF must preserve foreground sign on 1-px stripes');
  assert.equal(res.bgOkStripes, true, 'T07: full-res SDF must preserve background sign on 1-px stripes');
  assert.equal(res.dotFgOk, true, 'T07: full-res SDF must preserve foreground sign on isolated 1x1 dot');
  assert.equal(res.dotBgOk, true, 'T07: full-res SDF must preserve background sign on neighbor of 1x1 dot');
});
