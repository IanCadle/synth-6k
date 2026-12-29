// Synth-6K v7.1.1 Hardening & Follow-Ups Regression Suite (test/v711-hardening.test.mjs)
// 100% project-agnostic coverage for every v7.1.1 fix and follow-up:
//   - B1 (W01 + Trap #4): encodeRGBA8Layer / encodeRGBA8LayerPair stale-mip rejection & default mipCount=1
//   - B2 (W11): S6kVirtualTileCache.registerMaterial pre-decode race & post-onSubmittedWorkDone disposal guard
//   - B3/B4: encodeMesoSection & encodeNtcbSection strict integer, tensor, grid source, symbol & TS union guards
//   - B5/C5/D3: evaluateCutoutMips strict mip-set checks, split absoluteCoverage/backendParity, verify-native-parity
//   - C1 (M03): WeakMap convention tracking so 3-arg applySurfaceEdit preserves linearAlbedoMips & normalRange
//   - C2 (M09): MIN_HEX_SCALE=1e-4 & exact seamless X/Y wrap at scale=0.2, uvRepeat=10 across both kernels
//   - C3 (M12): K=16 path-lifted fractional flowStrength=0.5 smoothness on rotating S^1 fields (k=4, k=8)
//   - C5 (Q4): chainlink_fence 512^2 mip 0..6 absolute coverage <= 5 pp on RGBA8 and BC7
//   - C6/C7: verify-micro-presets NaN/missing failure & verify-s6k-v6 reference channel override precedence
//   - E1: All 11 MIT skin/textile packs carry calibrated 128^2 LZ4 MESO tiles + neutral MesoLuma + synced manifests
//   - E2: test/fixtures/golden_v71.json cross-language MESO, NTCB fast-grid & shaderV71 vector verification
//   - E3: tools/s6k-repack.mjs lossless container repacking, replaceOrAppendS6kSection, overflow & CLI

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { createDawnDevice } from '../src/dawn-device.js';
import {
  CORE_WORDS,
  GpuResourceLedger,
  S6K_NTCB_FLAG,
  S6K_PROFILE,
  S6kBakeError,
  S6kFormatError,
  S6kVirtualTileCache,
  Synth6kBaker,
  crc32c,
  decodeNtcbSection,
  decodeS6k,
  encodeNtcbSection,
  encodeS6k,
  resolveAntiRepeatParams,
} from '../src/gelatin-synth6k.js';
import { encodeMesoSection } from '../src/s6k-codec.js';
import { S6K_MESO_CODEC } from '../src/s6k-schema.js';
import { evaluateCutoutMips } from '../tools/compare-native-vs-webgpu.mjs';
import { buildShaderV71Vectors } from '../tools/generate-golden-v71.mjs';
import { repackS6kBytes, replaceOrAppendS6kSection } from '../tools/s6k-repack.mjs';
import { buildMicroVerifierSummary, evaluateCodecFidelityGates } from '../tools/verify-micro-presets.mjs';
import {
  buildParityMatrix,
  getGitInfo,
  parseArgs as parseParityArgs,
} from '../tools/verify-native-parity.mjs';
import { resolveMaterialReferencePaths } from '../tools/verify-s6k-v6.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (typeof globalThis.GPUTextureUsage === 'undefined') {
  globalThis.GPUTextureUsage = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
}
if (typeof globalThis.GPUBufferUsage === 'undefined') {
  globalThis.GPUBufferUsage = { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 };
}
if (typeof globalThis.GPUMapMode === 'undefined') {
  globalThis.GPUMapMode = { READ: 1, WRITE: 2 };
}

function sha256Hex(u8) {
  return createHash('sha256').update(u8).digest('hex');
}

function crc32cHex(u8) {
  return (crc32c(u8, 0, u8.byteLength) >>> 0).toString(16).padStart(8, '0');
}

function viewBytes(typed) {
  return new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
}

function expectFormatCode(fn, code, label) {
  let caught = null;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof S6kFormatError, `${label}: expected S6kFormatError, got ${caught}`);
  assert.equal(caught.code, code, `${label}: expected code "${code}", got "${caught.code}"`);
}

function makeBaseNtcb(W0 = 16, H0 = 16, W1 = 16, H1 = 16) {
  return {
    W0,
    H0,
    W1,
    H1,
    bits0: 4,
    bits1: 5,
    outMean: new Float32Array(8).fill(0.4),
    outStd: new Float32Array(8).fill(0.15),
    g0Min: new Float32Array(16).fill(-0.5),
    g0Scale: new Float32Array(16).fill(0.05),
    g1Min: new Float32Array(8).fill(-0.3),
    g1Scale: new Float32Array(8).fill(0.03),
    w0_s: new Float32Array(64).fill(0.02),
    b0: new Float32Array(64).fill(0.01),
    w1_s: new Float32Array(64).fill(0.02),
    b1: new Float32Array(64).fill(-0.01),
    w2_s: new Float32Array(16).fill(0.03),
    b2: new Float32Array(16).fill(0.0),
    w0_q: new Int8Array(64 * 56).map((_, i) => (i % 17) - 8),
    w1_q: new Int8Array(64 * 64).map((_, i) => (i % 19) - 9),
    w2_q: new Int8Array(16 * 64).map((_, i) => (i % 15) - 7),
    g0_q: Uint8Array.from({ length: 16 * W0 * H0 }, (_, i) => (i * 7 + (i >> 4)) & 15),
    g1_q: Uint8Array.from({ length: 8 * W1 * H1 }, (_, i) => (i * 5 + (i >> 3)) & 31),
  };
}

// =============================================================================
// 1. B2 (CPU): W11 S6kVirtualTileCache registerMaterial races
// =============================================================================
test('B2 (CPU): W11 registerMaterial pre-decode token race & post-onSubmittedWorkDone disposal resurrection guard', async () => {
  const makeMockDev = () => {
    const createdTextures = [];
    return {
      createdTextures,
      createBuffer: (d) => ({ ...d, _data: new ArrayBuffer(d.size), destroy() {} }),
      createTexture: (d) => {
        const t = { ...d, destroyed: false, createView() { return {}; }, destroy() { this.destroyed = true; } };
        createdTextures.push(t);
        return t;
      },
      createCommandEncoder: () => ({ copyTextureToTexture() {}, finish() { return {}; } }),
      queue: { writeBuffer() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
    };
  };

  // Race A: Slow pre-decode launched first, fast pre-decoded preset launched second -> fast MUST win!
  {
    const dev = makeMockDev();
    const baker = { device: dev, ledger: null, supportsBC: false, supportsASTC: false, async bakeMaterial() { return { bakeMs: 0.5 }; } };
    const cache = new S6kVirtualTileCache(baker, {
      maxMaterials: 4, poolSlots: 2, virtualSize: 512, tileSize: 128, coarseSize: 128, compression: 'uncompressed',
    });
    let releaseSlow = null;
    const origPredecode = cache._predecodePreset.bind(cache);
    cache._predecodePreset = async (inp) => {
      if (inp.slow) {
        await new Promise((r) => { releaseSlow = r; });
        return { slug: 'red_brick_old' };
      }
      return origPredecode(inp);
    };

    const pSlow = cache.registerMaterial(0, { slow: true });
    const pFast = cache.registerMaterial(0, { slug: 'pebbles_new' });
    const fastRes = await pFast;
    assert.equal(fastRes.stale, undefined);
    assert.equal(cache.presets[0].slug, 'pebbles_new');

    releaseSlow();
    const slowRes = await pSlow;
    assert.equal(slowRes.stale, true, 'Superseded pre-decode must bail with stale: true');
    assert.equal(cache.presets[0].slug, 'pebbles_new', 'Newer preset must never be overwritten by older slow pre-decode');
    cache.dispose();
  }

  // Race B: dispose() called while suspended on queue.onSubmittedWorkDone() MUST NOT resurrect slot!
  {
    let releaseDone = null;
    let notifyEntered = null;
    const doneEntered = new Promise((r) => { notifyEntered = r; });
    let holdDone = false;
    const dev = makeMockDev();
    dev.queue.onSubmittedWorkDone = () => (holdDone
      ? new Promise((r) => { notifyEntered(); releaseDone = r; })
      : Promise.resolve());
    const baker = { device: dev, ledger: null, supportsBC: false, supportsASTC: false, async bakeMaterial() { return { bakeMs: 0.5 }; } };
    const cache = new S6kVirtualTileCache(baker, {
      maxMaterials: 4, poolSlots: 2, virtualSize: 512, tileSize: 128, coarseSize: 128, compression: 'uncompressed',
    });

    await cache.registerMaterial(0, { slug: 'initial' });
    holdDone = true;
    const pReplace = cache.registerMaterial(0, { slug: 'replacement' });
    await doneEntered;
    cache.dispose();
    releaseDone();

    await assert.rejects(() => pReplace, /disposed/);
    assert.equal(cache.presets[0], null, 'presets[0] must remain null after dispose');
    assert.equal(cache.materialCount, 0, 'materialCount must remain 0 after dispose');
    assert.equal(cache.stats().registeredMaterials, 0);
    assert.equal(cache.stats().totalResidentBytes, 0);
    // All staging textures created for replacement must be destroyed in finally
    for (const tex of dev.createdTextures) {
      assert.equal(tex.destroyed, true, `Texture ${tex.label} leaked after dispose race`);
    }
  }
});

// =============================================================================
// 2. B3 / B4 (CPU): Strict MESO & NTCB encoder validation + TS discriminated union
// =============================================================================
test('B3/B4 (CPU): encodeMesoSection & encodeNtcbSection reject float/wrapped dims, bad tensors, ambiguous/short grids, OOB symbols & RGBA-only rans', () => {
  // B3: MESO dims
  expectFormatCode(() => encodeMesoSection({ mesoTileMm: 50, width: 16.9, height: 16, rgba: new Uint8Array(16 * 16 * 4) }), 'INVALID_MESO_DIMS', 'meso float width');
  expectFormatCode(() => encodeMesoSection({ mesoTileMm: 50, width: 2 ** 32 + 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) }), 'INVALID_MESO_DIMS', 'meso wrapped width');
  expectFormatCode(() => encodeMesoSection({ mesoTileMm: 50, width: 16, height: NaN, rgba: new Uint8Array(16 * 16 * 4) }), 'INVALID_MESO_DIMS', 'meso NaN height');

  // B4: NTCB config/dims/bits/flags
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), W0: 16.9 }), 'INVALID_NTCB_DIMS', 'ntcb float W0');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), H0: 2 ** 32 + 16 }), 'INVALID_NTCB_DIMS', 'ntcb wrapped H0');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), bits0: 4.5 }), 'INVALID_NTCB_BITS', 'ntcb float bits0');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), C0: 16.2 }), 'INVALID_NTCB_CONFIG', 'ntcb float C0');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), flags: S6K_NTCB_FLAG.RAW_GRIDS, gridCodec: 'lz4' }), 'INVALID_NTCB_FLAGS', 'conflicting flags & gridCodec');

  // B4: Grid source exclusivity, exact lengths, symbol range [0, (1<<bits)-1]
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), g0_q: undefined, g0Rgba: new Uint8Array(16 * 16 * 16), gridCodec: 'rans' }), 'INVALID_NTCB_GRID_INPUT', 'rans rgba-only');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), g0_q: undefined, gridCodec: 'raw' }), 'INVALID_NTCB_GRID_INPUT', 'raw missing g0');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), g0Rgba: new Uint8Array(16 * 16 * 16), gridCodec: 'raw' }), 'AMBIGUOUS_NTCB_GRID_INPUT', 'raw ambiguous g0_q + g0Rgba');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), g0_q: new Uint8Array(16 * 16 * 16 - 1) }), 'NTCB_LENGTH_MISMATCH', 'short g0_q');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), g0_q: new Uint8Array(16 * 16 * 16 + 1) }), 'NTCB_LENGTH_MISMATCH', 'oversized g0_q');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), g0_q: undefined, g0Rgba: new Uint8Array(16 * 16 * 16 - 4), gridCodec: 'lz4' }), 'NTCB_LENGTH_MISMATCH', 'short g0Rgba');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), g0_q: new Uint8Array(16 * 16 * 16).fill(16) }), 'NTCB_SYMBOL_OUT_OF_RANGE', 'g0 symbol 16 for 4-bit');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), g1_q: new Uint8Array(8 * 16 * 16).fill(32), gridCodec: 'raw' }), 'NTCB_SYMBOL_OUT_OF_RANGE', 'g1 symbol 32 for 5-bit');

  // B4: MLP & scale/bias tensor shape checks
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), w0_q: new Int8Array(100) }), 'INVALID_NTCB_TENSOR', 'short w0_q');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), w1_q: new Uint8Array(64 * 64) }), 'INVALID_NTCB_TENSOR', 'wrong typed array w1_q');
  expectFormatCode(() => encodeNtcbSection({ ...makeBaseNtcb(), outMean: new Float32Array(4) }), 'INVALID_NTCB_TENSOR', 'short outMean');

  // Valid explicit RGBA-only fast grid round-trip
  const rgbaLz4 = encodeNtcbSection({
    ...makeBaseNtcb(),
    g0_q: undefined,
    g1_q: undefined,
    g0Rgba: new Uint8Array(16 * 16 * 16).fill(51),
    g1Rgba: new Uint8Array(8 * 16 * 16).fill(56),
    gridCodec: 'lz4',
  });
  const decRgba = decodeNtcbSection(rgbaLz4.bytes);
  assert.equal(decRgba.g0Rgba[0], 51);
  assert.equal(decRgba.g1Rgba[0], 56);

  // TypeScript discriminated union: RGBA-only with gridCodec:'rans' MUST fail tsc; valid rans & lz4 MUST pass
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-b4-dts-'));
  try {
    const codecRel = path.relative(tmpDir, path.join(ROOT, 'types/codec.js')).replace(/\\/g, '/');
    const badFile = path.join(tmpDir, 'bad-rans.ts');
    writeFileSync(badFile, [
      `import { encodeNtcbSection } from '${codecRel}';`,
      'declare const f: Float32Array; declare const i8: Int8Array; declare const u8: Uint8Array;',
      'encodeNtcbSection({ W0: 16, H0: 16, W1: 16, H1: 16, bits0: 4, bits1: 5,',
      '  outMean: f, outStd: f, g0Min: f, g0Scale: f, g1Min: f, g1Scale: f,',
      '  w0_s: f, b0: f, w1_s: f, b1: f, w2_s: f, b2: f, w0_q: i8, w1_q: i8, w2_q: i8,',
      "  g0Rgba: u8, g1Rgba: u8, gridCodec: 'rans' });",
    ].join('\n'));
    const goodFile = path.join(tmpDir, 'good-ntcb.ts');
    writeFileSync(goodFile, [
      `import { encodeNtcbSection } from '${codecRel}';`,
      'declare const f: Float32Array; declare const i8: Int8Array; declare const u8: Uint8Array;',
      'const a = encodeNtcbSection({ W0: 16, H0: 16, W1: 16, H1: 16, bits0: 4, bits1: 5,',
      '  outMean: f, outStd: f, g0Min: f, g0Scale: f, g1Min: f, g1Scale: f,',
      '  w0_s: f, b0: f, w1_s: f, b1: f, w2_s: f, b2: f, w0_q: i8, w1_q: i8, w2_q: i8,',
      '  g0_q: u8, g1_q: u8 });',
      'const b = encodeNtcbSection({ W0: 16, H0: 16, W1: 16, H1: 16, bits0: 4, bits1: 5,',
      '  outMean: f, outStd: f, g0Min: f, g0Scale: f, g1Min: f, g1Scale: f,',
      '  w0_s: f, b0: f, w1_s: f, b1: f, w2_s: f, b2: f, w0_q: i8, w1_q: i8, w2_q: i8,',
      "  g0Rgba: u8, g1_q: u8, gridCodec: 'lz4' });",
      'void [a.stats.totalBytes, b.bytes];',
    ].join('\n'));
    const tsOpts = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      strict: true,
      noEmit: true,
      types: ['@webgpu/types'],
    };
    const badDiags = ts.getPreEmitDiagnostics(ts.createProgram([badFile], tsOpts));
    assert.ok(badDiags.length > 0, 'types/codec.d.ts must reject RGBA-only input for gridCodec="rans"');
    const goodDiags = ts.getPreEmitDiagnostics(ts.createProgram([goodFile], tsOpts));
    assert.deepEqual(goodDiags.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')), []);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =============================================================================
// 3. B5 / C5 / D3 (CPU): Cutout validator, split fields & parity matrix upgrades
// =============================================================================
test('B5/C5/D3 (CPU): evaluateCutoutMips rejects missing/duplicate mips, emits absoluteCoverage & backendParity, and parity harness promotes chainlink_fence', () => {
  const mk = (mip, w, val) => ({ mip, width: w, height: w, rgbaF32: new Float32Array(w * w * 4).fill(val) });
  const ms = [mk(0, 8, 1.0), mk(1, 4, 0.0)];

  assert.throws(() => evaluateCutoutMips(ms, ms.slice(0, 1), { cutoutMode: 'parity-only' }), RangeError, 'missing ref mip must throw');
  assert.throws(() => evaluateCutoutMips([mk(0, 8, 1.0), mk(0, 8, 1.0)], [mk(0, 8, 1.0), mk(1, 4, 1.0)]), RangeError, 'duplicate native mip must throw');
  assert.throws(() => evaluateCutoutMips([mk(0, 8, 1.0), mk(1, 4, 1.0)], [mk(0, 8, 1.0), mk(2, 4, 1.0)]), RangeError, 'mismatched mip set must throw');
  assert.throws(() => evaluateCutoutMips([mk(0, 8, 1.0)], [mk(0, 4, 1.0)]), RangeError, 'mismatched dimensions must throw');
  assert.throws(() => evaluateCutoutMips([{ mip: 0, width: 4, height: 4, rgbaF32: new Float32Array(8) }]), RangeError, 'wrong rgbaF32 length must throw');

  const rep = evaluateCutoutMips(ms, ms, { cutoutMode: 'parity-only' });
  assert.equal(rep.absoluteCoverage.passed, false);
  assert.equal(rep.absoluteCoverage.maxDriftFromMip0, 1);
  assert.equal(rep.backendParity.passed, true);
  assert.equal(rep.backendParity.maxNatVsRefDiff, 0);

  // Verify chainlink_fence is promoted to parity-and-fidelity in verify-native-parity matrix
  const matrix = buildParityMatrix({ suite: 'full', compression: 'all' });
  const fenceCase = matrix.find((c) => c.id === 'v5_chainlink_fence__gltf_pbr__bc');
  assert.ok(fenceCase, 'v5_chainlink_fence__gltf_pbr__bc must exist in full parity matrix');
  assert.equal(fenceCase.cutoutMode, 'parity-and-fidelity');
  assert.equal(matrix.some((c) => c.cutoutMode === 'parity-only'), false, 'No parity matrix case should remain parity-only');

  // Verify D3 getGitInfo exposes boolean dirty & --require-clean CLI option parses cleanly
  const git = getGitInfo();
  assert.equal(typeof git.dirty, 'boolean');
  assert.equal(parseParityArgs(['--require-clean']).requireClean, true);
  assert.equal(parseParityArgs([]).requireClean, false);
});

// =============================================================================
// 4. C2 (CPU): M09 resolveAntiRepeatParams MIN_HEX_SCALE=1e-4
// =============================================================================
test('C2 (CPU): M09 resolveAntiRepeatParams preserves scale=0.2, uvRepeat=10, wrapPeriod=1 and enforces MIN_HEX_SCALE=1e-4', () => {
  const p = resolveAntiRepeatParams({ scale: 0.2, uvRepeat: 10, seamless: true });
  assert.equal(p.wrapPeriod, 1);
  assert.ok(Math.abs(p.scale - 0.2) < 1e-9, `Expected scale=0.2, got ${p.scale}`);

  // Auto-derived wrapPeriod at huge uvRepeat stays >= 1e-4
  const pAuto = resolveAntiRepeatParams({ scale: 0.00001, uvRepeat: 50000, seamless: true });
  assert.ok(pAuto.scale >= 1e-4, `Auto seamless scale must stay >= 1e-4, got ${pAuto.scale}`);

  // Explicit wrapPeriod violating MIN_HEX_SCALE=1e-4 must throw INVALID_ARG
  assert.throws(
    () => resolveAntiRepeatParams({ uvRepeat: 50000, wrapPeriod: 1, seamless: true }),
    (err) => err instanceof S6kBakeError && err.code === 'INVALID_ARG',
  );
});

// =============================================================================
// 5. C6 / C7 (CPU): Verifier NaN/missing gate + separate channel override precedence
// =============================================================================
test('C6/C7 (CPU): verify-micro-presets rejects NaN/missing codec metrics & verify-s6k-v6 honors separate map overrides', () => {
  const nanGate = evaluateCodecFidelityGates({
    compressedVsUncompressed: {
      bc5NormalAngErr: { meanDeg: Number.NaN },
      bc7ScalarPsnrDb: { r: 42.0, g: 41.5, b: 40.2, a: 39.8 },
    },
  });
  assert.equal(nanGate.checks.bc5MeanDeg, false);
  assert.equal(nanGate.passed, false, 'NaN bc5NormalAngErr must NEVER pass');

  const infGate = evaluateCodecFidelityGates({
    compressedVsUncompressed: {
      bc5NormalAngErr: { meanDeg: 0.0 },
      bc7ScalarPsnrDb: { roughness: Number.POSITIVE_INFINITY, poreAo: 45.0, height: 45.0, microLuma: 45.0 },
    },
  });
  assert.equal(infGate.checks.bc7MinPsnrDb, true, '+Infinity exact-match PSNR must pass');
  assert.equal(infGate.passed, true);

  const negInfGate = evaluateCodecFidelityGates({
    compressedVsUncompressed: {
      bc5NormalAngErr: { meanDeg: 0.1 },
      bc7ScalarPsnrDb: { r: Number.NEGATIVE_INFINITY },
    },
  });
  assert.equal(negInfGate.passed, false, '-Infinity PSNR must fail');

  const summary = buildMicroVerifierSummary({
    zone: 'textile',
    primaryGates: { gate2: { passed: true }, gate3: { passed: true }, gate6: { passed: true } },
    uncompGates: {},
    pbr2TexNeutral: { maxMipDriftFromHalf: 0.001, meanCo: 0.0, meanCg: 0.0 },
    gate5ZeroLeak: true,
    codecFidelity: {
      compressedVsUncompressed: {
        bc5NormalAngErr: { meanDeg: Number.NaN },
        bc7ScalarPsnrDb: { r: 40.0 },
      },
    },
  });
  assert.equal(summary.codecFidelityPassed, false);

  // C7: separate overrides take precedence over arm; optional arm allowed when ao + roughness exist
  const rOverride = resolveMaterialReferencePaths({
    id: 'override_mat',
    files: {
      diff: { name: 'diff.png' },
      nor: { name: 'nor.png' },
      arm: { name: 'packed_arm.png' },
      roughness: { name: 'sep_rough.png' },
      aniso: { name: 'sep_aniso.png', encoding: 'gltf' },
    },
  });
  assert.equal(rOverride.armPath, 'packed_arm.png');
  assert.equal(rOverride.roughnessPath, 'sep_rough.png');
  assert.equal(rOverride.anisoPathGt, 'sep_aniso.png');
  assert.equal(rOverride.resolvedReferenceMaps.roughness, 'sep_rough.png');
  assert.equal(rOverride.resolvedReferenceMaps.ao, 'packed_arm.png#R');

  const rNoArm = resolveMaterialReferencePaths({
    id: 'sep_only',
    files: {
      diff: { name: 'diff.png' },
      nor: { name: 'nor.png' },
      ao: { name: 'ao.png' },
      roughness: { name: 'rough.png' },
    },
  });
  assert.equal(rNoArm.armPath, null);
  assert.equal(rNoArm.aoPath, 'ao.png');
  assert.equal(rNoArm.roughnessPath, 'rough.png');
});

// =============================================================================
// 6. E3 (CPU): s6k-repack lossless container repacking, section injector & CLI
// =============================================================================
test('E3 (CPU): s6k-repack lossless rans32<->lz4<->raw, MESO strip/inject, NON_LOSSLESS_REPACK, FILE_TOO_LARGE & CLI', () => {
  const mesoRgba = Uint8Array.from({ length: 32 * 32 * 4 }, (_, i) => (i * 29 + 17) & 0xff);
  const orig = encodeS6k({
    slug: 'repack_unit',
    profile: S6K_PROFILE.NTC_1536K,
    seed: 909,
    coreF32: new Float32Array(CORE_WORDS).map((_, i) => (i === 0 ? 0.5 : (i % 5) * 0.1)),
    extraSections: {
      NTCB: { ...makeBaseNtcb(32, 32, 16, 16), gridCodec: 'rans' },
      MESO: { mesoTileMm: 100, mesoNormalRange: 0.25, width: 32, height: 32, payloadCodec: S6K_MESO_CODEC.LZ4, rgba: mesoRgba },
    },
  });

  const toLz4 = repackS6kBytes(orig, { grids: 'lz4', meso: 'raw' });
  const toRaw = repackS6kBytes(toLz4.bytes, { grids: 'raw', meso: 'lz4' });
  const back = repackS6kBytes(toRaw.bytes, { grids: 'rans32', meso: 'lz4' });
  assert.deepEqual(back.bytes, orig, 'rans32 -> lz4 -> raw -> rans32 must round-trip identically');

  // MESO strip + replaceOrAppendS6kSection exact restore + in-place replacement
  const stripped = repackS6kBytes(orig, { meso: 'strip' });
  assert.equal(decodeS6k(stripped.bytes).sections.MESO, undefined);
  const { bytes: mesoSec } = encodeMesoSection({
    mesoTileMm: 100, mesoNormalRange: 0.25, width: 32, height: 32, payloadCodec: S6K_MESO_CODEC.LZ4, rgba: mesoRgba,
  });
  const injected = replaceOrAppendS6kSection(stripped.bytes, 'MESO', mesoSec);
  assert.deepEqual(injected, orig);
  assert.deepEqual(replaceOrAppendS6kSection(injected, 'MESO', mesoSec), orig);

  // Reject non-quantized RAW bytes -> rans32 (NON_LOSSLESS_REPACK)
  const rawBad = encodeS6k({
    slug: 'raw_non_quant',
    profile: S6K_PROFILE.NTC_1536K,
    coreF32: new Float32Array(CORE_WORDS),
    extraSections: {
      NTCB: { ...makeBaseNtcb(), g0_q: undefined, g0Rgba: new Uint8Array(16 * 16 * 16).fill(5), gridCodec: 'raw' },
    },
  });
  expectFormatCode(() => repackS6kBytes(rawBad, { grids: 'rans32' }), 'NON_LOSSLESS_REPACK', 'non-quantized -> rans32');

  // Reject Sharp-4K RAW overflow (> 16 MiB)
  const bigLz4 = encodeS6k({
    slug: 'sharp_4k_overflow',
    profile: S6K_PROFILE.NTC_1536K,
    coreF32: new Float32Array(CORE_WORDS),
    extraSections: {
      NTCB: {
        ...makeBaseNtcb(1024, 1024, 512, 512),
        g0_q: new Uint8Array(16 * 1024 * 1024).fill(4),
        g1_q: new Uint8Array(8 * 512 * 512).fill(9),
        gridCodec: 'lz4',
      },
    },
  });
  expectFormatCode(() => repackS6kBytes(bigLz4, { grids: 'raw' }), 'FILE_TOO_LARGE', 'Sharp-4K raw > 16 MiB');

  // CLI --out / --in-place / --json round-trip on live preset
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-repack-e3-'));
  try {
    const outFile = path.join(tmpDir, 'skin_lz4.s6k');
    const r1 = spawnSync(
      process.execPath,
      [path.join(ROOT, 'tools/s6k-repack.mjs'), path.join(ROOT, 'presets/skin/skin_fine_young.s6k'), '--grids', 'lz4', '--out', outFile, '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(r1.status, 0, r1.stderr);
    const j1 = JSON.parse(r1.stdout);
    assert.equal(j1.ok, true);
    assert.equal(j1.results[0].gridsTo, 'lz4');

    const r2 = spawnSync(
      process.execPath,
      [path.join(ROOT, 'tools/s6k-repack.mjs'), outFile, '--grids', 'rans32', '--in-place', '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(JSON.parse(r2.stdout).ok, true);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =============================================================================
// 7. E1 (CPU): All 11 MIT skin & textile packs embed calibrated 128^2 LZ4 MESO
// =============================================================================
test('E1 (CPU): All 11 MIT skin & textile packs embed 128x128 LZ4 MESO with neutral MesoLuma across mips and synced manifests', () => {
  const viewerManifest = JSON.parse(readFileSync(path.join(ROOT, 'viewer/presets-manifest.json'), 'utf8'));
  const flatViewerPresets = Array.isArray(viewerManifest.presets)
    ? viewerManifest.presets
    : Object.values(viewerManifest.tiers || {}).flatMap((t) => t?.presets || []);
  const viewerByPath = new Map(
    flatViewerPresets.map((p) => [String(p.path || '').replace(/^(?:\.\.\/)+/, ''), p]),
  );
  let totalChecked = 0;

  for (const dirRel of ['presets/skin', 'presets/textiles']) {
    const manifest = JSON.parse(readFileSync(path.join(ROOT, dirRel, 'MANIFEST.json'), 'utf8'));
    assert.ok(Array.isArray(manifest.presets) && manifest.presets.length >= 5);
    for (const entry of manifest.presets) {
      const fileRel = `${dirRel}/${entry.file || `${entry.id}.s6k`}`;
      const absPath = path.join(ROOT, fileRel);
      const raw = new Uint8Array(readFileSync(absPath));
      const dec = decodeS6k(raw);
      const meso = dec.sections.MESO;
      assert.ok(meso, `${fileRel} missing MESO section`);
      assert.equal(meso.width, 128, `${fileRel} expected MESO width=128`);
      assert.equal(meso.height, 128, `${fileRel} expected MESO height=128`);
      assert.equal(meso.payloadCodec, S6K_MESO_CODEC.LZ4, `${fileRel} expected LZ4 MESO payload`);

      // Verify manifest byte/sha256/MESO metadata sync
      assert.equal(entry.bytes, raw.byteLength, `${fileRel} MANIFEST bytes mismatch`);
      assert.equal(entry.sha256, sha256Hex(raw), `${fileRel} MANIFEST sha256 mismatch`);
      assert.equal(entry.hasMeso, true, `${fileRel} MANIFEST hasMeso must be true`);

      const vEntry = viewerByPath.get(fileRel);
      assert.ok(vEntry, `viewer/presets-manifest.json missing ${fileRel}`);
      assert.equal(vEntry.bytes, raw.byteLength, `viewer manifest bytes mismatch for ${fileRel}`);
      assert.equal(vEntry.hasMeso, true, `viewer manifest hasMeso must be true for ${fileRel}`);

      // Verify MesoLuma (R) & MesoNx/MesoNy (B/A) neutrality across entire 128 -> 1 box-mip pyramid!
      let w = meso.width;
      let cur = Float32Array.from(meso.rgba, (v) => v / 255.0);
      while (w >= 1) {
        const px = w * w;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumA = 0;
        for (let i = 0; i < px; i++) {
          sumR += cur[i * 4 + 0];
          sumG += cur[i * 4 + 1];
          sumB += cur[i * 4 + 2];
          sumA += cur[i * 4 + 3];
        }
        assert.ok(Math.abs(sumR / px - 0.5) <= 0.004, `${fileRel} mip ${w}x${w} MesoLuma mean=${(sumR / px).toFixed(5)} drifts > 0.004 from 0.5`);
        assert.ok(Math.abs(sumG / px - 0.5) <= 0.006, `${fileRel} mip ${w}x${w} MesoRoughVar mean=${(sumG / px).toFixed(5)} drifts > 0.006 from 0.5`);
        assert.ok(Math.abs(sumB / px - 0.5) <= 0.004, `${fileRel} mip ${w}x${w} MesoNx mean=${(sumB / px).toFixed(5)} drifts > 0.004 from 0.5`);
        assert.ok(Math.abs(sumA / px - 0.5) <= 0.004, `${fileRel} mip ${w}x${w} MesoNy mean=${(sumA / px).toFixed(5)} drifts > 0.004 from 0.5`);
        if (w === 1) break;
        const nw = w >> 1;
        const next = new Float32Array(nw * nw * 4);
        for (let y = 0; y < nw; y++) {
          for (let x = 0; x < nw; x++) {
            const dst = (y * nw + x) * 4;
            for (let c = 0; c < 4; c++) {
              next[dst + c] = 0.25 * (
                cur[((y * 2) * w + (x * 2)) * 4 + c]
                + cur[((y * 2) * w + (x * 2 + 1)) * 4 + c]
                + cur[((y * 2 + 1) * w + (x * 2)) * 4 + c]
                + cur[((y * 2 + 1) * w + (x * 2 + 1)) * 4 + c]
              );
            }
          }
        }
        cur = next;
        w = nw;
      }
      totalChecked++;
    }
  }
  assert.equal(totalChecked, 11, `Expected 11 MIT skin+textile packs, checked ${totalChecked}`);
});

function assertHexDigest(val, expectedLen, label) {
  assert.equal(typeof val, 'string', `${label}: expected hex string`);
  assert.equal(val.length, expectedLen, `${label}: expected ${expectedLen}-char hex, got len=${val.length}`);
  assert.match(val, /^[0-9a-f]+$/i, `${label}: invalid hex "${val}"`);
}

/**
 * Verify stored `golden_v71.json` `shaderV71` invariants and (when `live` is provided)
 * live GPU parity across M01, M09, M12, and C5 vectors (S4f).
 */
export function verifyShaderV71Fixture(fixtureShaderV71, live = null, { supportsBC = true } = {}) {
  assert.ok(fixtureShaderV71 && typeof fixtureShaderV71 === 'object', 'shaderV71 must be an object');

  // --- M01: Toksvig low roughness ---
  const m01 = fixtureShaderV71.m01ToksvigLowRoughness;
  assert.ok(m01 && typeof m01 === 'object', 'shaderV71.m01ToksvigLowRoughness missing');
  assert.equal(m01.size, 64);
  assert.equal(m01.sourceRoughness, 0.08);
  assert.ok(Array.isArray(m01.mipRoughnessMeans0To4) && m01.mipRoughnessMeans0To4.length === 5);
  for (let i = 0; i < 5; i++) {
    const v = m01.mipRoughnessMeans0To4[i];
    assert.ok(Number.isFinite(v) && v >= 0.06 && v <= 0.12, `m01 mip${i} roughness=${v} outside [0.06, 0.12]`);
  }
  for (const m of [0, 1, 3]) {
    assertHexDigest(m01[`mip${m}Tex0Crc32cHex`], 8, `m01.mip${m}Tex0Crc32cHex`);
    assertHexDigest(m01[`mip${m}Tex0Sha256`], 64, `m01.mip${m}Tex0Sha256`);
  }
  if (live) {
    const lm01 = live.m01ToksvigLowRoughness;
    assert.ok(lm01 && Array.isArray(lm01.mipRoughnessMeans0To4) && lm01.mipRoughnessMeans0To4.length === 5);
    for (let i = 0; i < 5; i++) {
      assert.ok(
        Math.abs(lm01.mipRoughnessMeans0To4[i] - m01.mipRoughnessMeans0To4[i]) <= 0.004,
        `m01 mip${i} live roughness ${lm01.mipRoughnessMeans0To4[i]} vs fixture ${m01.mipRoughnessMeans0To4[i]}`,
      );
    }
  }

  // --- M09: Low hexScale seamless wrap ---
  const m09 = fixtureShaderV71.m09AntiRepeatLowHexScale;
  assert.ok(m09 && typeof m09 === 'object', 'shaderV71.m09AntiRepeatLowHexScale missing');
  assert.equal(m09.scale, 0.2);
  assert.equal(m09.uvRepeat, 10);
  assert.equal(m09.seamless, true);
  assert.equal(m09.seed, 42);
  for (const mode of ['blend', 'flow']) {
    const entry = m09[mode];
    assert.ok(entry && typeof entry === 'object', `m09.${mode} missing`);
    assertHexDigest(entry.tex0Crc32cHex, 8, `m09.${mode}.tex0Crc32cHex`);
    assertHexDigest(entry.tex0Sha256, 64, `m09.${mode}.tex0Sha256`);
    assertHexDigest(entry.tex1Crc32cHex, 8, `m09.${mode}.tex1Crc32cHex`);
    assertHexDigest(entry.tex1Sha256, 64, `m09.${mode}.tex1Sha256`);
    assert.ok(Number.isFinite(entry.seamXMeanDiff) && entry.seamXMeanDiff >= 0 && entry.seamXMeanDiff <= 0.15,
      `m09.${mode}.seamXMeanDiff=${entry.seamXMeanDiff} out of bounds`);
    assert.ok(Number.isFinite(entry.seamYMeanDiff) && entry.seamYMeanDiff >= 0 && entry.seamYMeanDiff <= 0.15,
      `m09.${mode}.seamYMeanDiff=${entry.seamYMeanDiff} out of bounds`);
    if (live) {
      const le = live.m09AntiRepeatLowHexScale?.[mode];
      assert.ok(le, `live m09.${mode} missing`);
      assert.ok(Math.abs(le.seamXMeanDiff - entry.seamXMeanDiff) <= 0.01,
        `m09.${mode} seamX live=${le.seamXMeanDiff} vs fixture=${entry.seamXMeanDiff}`);
      assert.ok(Math.abs(le.seamYMeanDiff - entry.seamYMeanDiff) <= 0.01,
        `m09.${mode} seamY live=${le.seamYMeanDiff} vs fixture=${entry.seamYMeanDiff}`);
    }
  }

  // --- M12: Fractional flowStrength=0.5 ---
  const m12 = fixtureShaderV71.m12FractionalFlowStrength;
  assert.ok(m12 && typeof m12 === 'object', 'shaderV71.m12FractionalFlowStrength missing');
  assert.equal(m12.scale, 4);
  assert.equal(m12.uvRepeat, 1);
  assert.equal(m12.flowTurnsX, 4);
  assert.equal(m12.flowStrength, 0.5);
  assert.equal(m12.seed, 42);
  assertHexDigest(m12.tex0Crc32cHex, 8, 'm12.tex0Crc32cHex');
  assertHexDigest(m12.tex0Sha256, 64, 'm12.tex0Sha256');
  assertHexDigest(m12.tex1Crc32cHex, 8, 'm12.tex1Crc32cHex');
  assertHexDigest(m12.tex1Sha256, 64, 'm12.tex1Sha256');
  assert.ok(Number.isFinite(m12.maxAdjLumaStep) && m12.maxAdjLumaStep >= 0 && m12.maxAdjLumaStep <= 0.40,
    `m12.maxAdjLumaStep=${m12.maxAdjLumaStep} out of bounds`);
  assert.ok(Number.isFinite(m12.seamXMeanDiff) && m12.seamXMeanDiff >= 0 && m12.seamXMeanDiff <= 0.15);
  assert.ok(Number.isFinite(m12.seamYMeanDiff) && m12.seamYMeanDiff >= 0 && m12.seamYMeanDiff <= 0.15);
  if (live) {
    const lm12 = live.m12FractionalFlowStrength;
    assert.ok(lm12, 'live m12FractionalFlowStrength missing');
    assert.ok(Math.abs(lm12.maxAdjLumaStep - m12.maxAdjLumaStep) <= 0.03,
      `m12 maxAdjLumaStep live=${lm12.maxAdjLumaStep} vs fixture=${m12.maxAdjLumaStep}`);
    assert.ok(Math.abs(lm12.seamXMeanDiff - m12.seamXMeanDiff) <= 0.01,
      `m12 seamX live=${lm12.seamXMeanDiff} vs fixture=${m12.seamXMeanDiff}`);
    assert.ok(Math.abs(lm12.seamYMeanDiff - m12.seamYMeanDiff) <= 0.01,
      `m12 seamY live=${lm12.seamYMeanDiff} vs fixture=${m12.seamYMeanDiff}`);
  }

  // --- C5: Cutout tie-break (RGBA8 & BC7) ---
  const c5 = fixtureShaderV71.c5CutoutTieBreak;
  assert.ok(c5 && typeof c5 === 'object', 'shaderV71.c5CutoutTieBreak missing');
  assert.equal(c5.size, 512);
  assert.ok(c5.rgba8 && typeof c5.rgba8 === 'object', 'c5.rgba8 missing');
  const fmtEntries = [['rgba8', c5.rgba8]];
  if (c5.bc7) fmtEntries.push(['bc7', c5.bc7]);
  else if (live && supportsBC) assert.fail('c5.bc7 missing from fixture when BC7 is supported');

  for (const [fmt, entry] of fmtEntries) {
    assert.equal(entry.format, fmt);
    assert.ok(Number.isFinite(entry.alphaCutoff) && entry.alphaCutoff > 0 && entry.alphaCutoff < 1);
    assert.ok(Array.isArray(entry.mipCoverage0To6) && entry.mipCoverage0To6.length === 7, `c5.${fmt}.mipCoverage0To6 length !== 7`);
    for (let m = 0; m < 7; m++) {
      const c = entry.mipCoverage0To6[m];
      assert.ok(Number.isFinite(c) && c > 0 && c < 1, `c5.${fmt}.mipCoverage0To6[${m}]=${c} out of (0,1)`);
    }
    let expectedDriftPp = 0;
    for (let m = 1; m < 7; m++) {
      expectedDriftPp = Math.max(expectedDriftPp, Math.abs(entry.mipCoverage0To6[m] - entry.mipCoverage0To6[0]) * 100.0);
    }
    assert.ok(Number.isFinite(entry.maxAbsDriftPp) && entry.maxAbsDriftPp >= 0 && entry.maxAbsDriftPp < 5.0,
      `c5.${fmt}.maxAbsDriftPp=${entry.maxAbsDriftPp} violates < 5.0 pp gate`);
    assert.ok(Math.abs(entry.maxAbsDriftPp - expectedDriftPp) <= 0.01,
      `c5.${fmt}.maxAbsDriftPp=${entry.maxAbsDriftPp} inconsistent with mipCoverage0To6 drift=${expectedDriftPp.toFixed(4)}`);
    for (const m of [0, 3, 6]) {
      assertHexDigest(entry[`mip${m}AlphaCrc32cHex`], 8, `c5.${fmt}.mip${m}AlphaCrc32cHex`);
      assertHexDigest(entry[`mip${m}AlphaSha256`], 64, `c5.${fmt}.mip${m}AlphaSha256`);
    }
    if (live && (fmt === 'rgba8' || supportsBC)) {
      const le = live.c5CutoutTieBreak?.[fmt];
      assert.ok(le, `live c5.${fmt} missing`);
      assert.ok(le.maxAbsDriftPp < 5.0, `live c5.${fmt}.maxAbsDriftPp=${le.maxAbsDriftPp} >= 5.0`);
      for (let m = 0; m < 7; m++) {
        assert.ok(
          Math.abs(le.mipCoverage0To6[m] - entry.mipCoverage0To6[m]) <= 0.02,
          `c5.${fmt} mip${m} live cov=${le.mipCoverage0To6[m]} vs fixture=${entry.mipCoverage0To6[m]}`,
        );
      }
      const driftTolPp = fmt === 'rgba8' ? 0.5 : 1.5;
      assert.ok(
        Math.abs(le.maxAbsDriftPp - entry.maxAbsDriftPp) <= driftTolPp,
        `c5.${fmt} maxAbsDriftPp live=${le.maxAbsDriftPp} vs fixture=${entry.maxAbsDriftPp} (tol=${driftTolPp})`,
      );
    }
  }
}

// =============================================================================
// 8. E2 (CPU): Cross-language test/fixtures/golden_v71.json verifier (+ S4f negative control)
// =============================================================================
test('E2 (CPU): test/fixtures/golden_v71.json MESO (RAW/LZ4), NTCB fast-grid parity & S4f shaderV71 fixture integrity', () => {
  const goldenPath = path.join(ROOT, 'test/fixtures/golden_v71.json');
  assert.ok(existsSync(goldenPath), 'test/fixtures/golden_v71.json must exist');
  const golden = JSON.parse(readFileSync(goldenPath, 'utf8'));
  assert.ok(Array.isArray(golden.meso) && golden.meso.length >= 2, 'golden_v71.json must include RAW & LZ4 meso entries');
  assert.ok(Array.isArray(golden.ntcbGridParity) && golden.ntcbGridParity.length >= 1, 'golden_v71.json must include ntcbGridParity entries');
  assert.ok(golden.shaderV71 && typeof golden.shaderV71 === 'object', 'golden_v71.json must include shaderV71');

  for (const m of golden.meso) {
    const raw = m.s6kBase64
      ? new Uint8Array(Buffer.from(m.s6kBase64, 'base64'))
      : new Uint8Array(readFileSync(path.join(ROOT, m.relPath)));
    const dec = decodeS6k(raw);
    assert.ok(dec.sections.MESO, `golden meso "${m.name}" missing MESO section`);
    const sec = dec.sections.MESO;
    assert.equal(sec.width, m.width);
    assert.equal(sec.height, m.height);
    assert.equal(sec.payloadCodec, m.payloadCodec);
    assert.ok(Math.abs(sec.mesoTileMm - m.tileMm) < 1e-4);
    assert.ok(Math.abs(sec.mesoNormalRange - m.normalRange) < 1e-4);
    assert.equal(crc32cHex(sec.rgba), m.rgbaCrc32cHex.toLowerCase(), `golden meso "${m.name}" CRC32C mismatch`);
    if (m.rgbaSha256) {
      assert.equal(sha256Hex(sec.rgba), m.rgbaSha256.toLowerCase(), `golden meso "${m.name}" SHA-256 mismatch`);
    }
  }

  for (const g of golden.ntcbGridParity) {
    const dRans = decodeS6k(new Uint8Array(Buffer.from(g.ransBase64, 'base64'))).sections.NTCB;
    const dLz4 = decodeS6k(new Uint8Array(Buffer.from(g.lz4Base64, 'base64'))).sections.NTCB;
    const dRaw = decodeS6k(new Uint8Array(Buffer.from(g.rawBase64, 'base64'))).sections.NTCB;
    for (const [tag, d] of [['rans', dRans], ['lz4', dLz4], ['raw', dRaw]]) {
      assert.equal(crc32cHex(d.g0Rgba), g.g0Crc32cHex.toLowerCase(), `${g.name} (${tag}) G0 CRC32C mismatch`);
      assert.equal(crc32cHex(d.g1Rgba), g.g1Crc32cHex.toLowerCase(), `${g.name} (${tag}) G1 CRC32C mismatch`);
      assert.equal(crc32cHex(viewBytes(d.uNtcF32)), g.uNtcCrc32cHex.toLowerCase(), `${g.name} (${tag}) uNtc CRC32C mismatch`);
      assert.equal(crc32cHex(viewBytes(d.pbrWeightsF32)), g.pbrCrc32cHex.toLowerCase(), `${g.name} (${tag}) pbr CRC32C mismatch`);
      if (g.g0Sha256) assert.equal(sha256Hex(d.g0Rgba), g.g0Sha256.toLowerCase());
      if (g.g1Sha256) assert.equal(sha256Hex(d.g1Rgba), g.g1Sha256.toLowerCase());
    }
    assert.deepEqual(dLz4.g0Rgba, dRans.g0Rgba);
    assert.deepEqual(dRaw.g0Rgba, dRans.g0Rgba);
    assert.deepEqual(dLz4.g1Rgba, dRans.g1Rgba);
    assert.deepEqual(dRaw.g1Rgba, dRans.g1Rgba);
  }

  // S4f: Stored shaderV71 structural & invariant verification + negative-control mutations
  verifyShaderV71Fixture(golden.shaderV71);

  const mutatedDrift = structuredClone(golden.shaderV71);
  mutatedDrift.c5CutoutTieBreak.rgba8.maxAbsDriftPp = 99.9;
  assert.throws(
    () => verifyShaderV71Fixture(mutatedDrift),
    /maxAbsDriftPp/,
    'S4f negative control: mutating c5CutoutTieBreak.rgba8.maxAbsDriftPp to 99.9 MUST fail',
  );

  const mutatedLiveMismatch = structuredClone(golden.shaderV71);
  mutatedLiveMismatch.c5CutoutTieBreak.rgba8.mipCoverage0To6[5] = +(mutatedLiveMismatch.c5CutoutTieBreak.rgba8.mipCoverage0To6[0] + 0.035).toFixed(6);
  let recomputedMutDrift = 0;
  for (let m = 1; m < 7; m++) {
    recomputedMutDrift = Math.max(
      recomputedMutDrift,
      Math.abs(mutatedLiveMismatch.c5CutoutTieBreak.rgba8.mipCoverage0To6[m] - mutatedLiveMismatch.c5CutoutTieBreak.rgba8.mipCoverage0To6[0]) * 100.0,
    );
  }
  mutatedLiveMismatch.c5CutoutTieBreak.rgba8.maxAbsDriftPp = +recomputedMutDrift.toFixed(4);
  // Passes stored < 5 pp self-check, MUST fail live-vs-fixture comparison!
  verifyShaderV71Fixture(mutatedLiveMismatch);
  assert.throws(
    () => verifyShaderV71Fixture(mutatedLiveMismatch, golden.shaderV71, { supportsBC: true }),
    /live cov/,
    'S4f negative control: subtle 3.5 pp fixture-vs-live divergence MUST fail live parity check',
  );

  const mutatedM01 = structuredClone(golden.shaderV71);
  mutatedM01.m01ToksvigLowRoughness.mipRoughnessMeans0To4[1] = 0.25;
  assert.throws(
    () => verifyShaderV71Fixture(mutatedM01),
    /roughness/,
    'S4f negative control: mutating m01 mip1 roughness to 0.25 MUST fail',
  );

  const mutatedM12 = structuredClone(golden.shaderV71);
  mutatedM12.m12FractionalFlowStrength.maxAdjLumaStep = 0.9;
  assert.throws(
    () => verifyShaderV71Fixture(mutatedM12),
    /maxAdjLumaStep/,
    'S4f negative control: mutating m12 maxAdjLumaStep to 0.9 MUST fail',
  );
});

// =============================================================================
// 9. Live Dawn GPU Hardening Suite (B1, C1, C2, C3, C5, E2 shaderV71)
// =============================================================================
async function decodeTexMipToRgba8(device, baker, tex, mip, w) {
  const outTex = device.createTexture({
    size: [w, w, 1],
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
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(w / 8), 1);
    pass.end();
    device.queue.submit([enc.finish()]);
    await device.queue.onSubmittedWorkDone();
    return await baker.readTextureMipRGBA8(outTex, 0, w, 0);
  } finally {
    outTex.destroy();
  }
}

test('B1/C1/C2/C3/C5/E2 (GPU): Dawn WebGPU v7.1.1 hardening regressions with 0 validation errors & 0 B VRAM leak', async () => {
  const { device, supportsBC } = await createDawnDevice();
  const ledger = new GpuResourceLedger(device);
  const baker = new Synth6kBaker(device, { ledger });
  const validationErrors = [];

  try {
    device.pushErrorScope('validation');

    // --- B1 (W01 + Trap #4): Stale scratch mips prevented on encodeRGBA8Layer & encodeRGBA8LayerPair ---
    {
      const W = 64;
      const poison = new Uint8Array(W * W * 4);
      for (let i = 0; i < W * W; i++) { poison[i * 4] = 33; poison[i * 4 + 1] = 33; poison[i * 4 + 2] = 33; poison[i * 4 + 3] = 255; }
      const fresh = new Uint8Array(W * W * 4);
      for (let i = 0; i < W * W; i++) { fresh[i * 4] = 210; fresh[i * 4 + 1] = 210; fresh[i * 4 + 2] = 210; fresh[i * 4 + 3] = 255; }

      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      const dstTex = ledger.createTexture({ label: 'v711-b1-dst', size: [W, W, 2], mipLevelCount: 4, format: 'rgba8unorm', usage }, 'materials');
      // Poison pooled workTex mips 0..3 with [33]
      await baker.encodeRGBA8Layer(poison, dstTex, 0, { generateMips: true, mipCount: 4 });
      // Write sentinel [77] into dstTex layer 1 mips 0..3
      for (let m = 0; m < 4; m++) {
        const mw = W >> m;
        const sent = new Uint8Array(mw * mw * 4).fill(77);
        device.queue.writeTexture({ texture: dstTex, mipLevel: m, origin: [0, 0, 1] }, sent, { bytesPerRow: mw * 4, rowsPerImage: mw }, [mw, mw, 1]);
      }
      await device.queue.onSubmittedWorkDone();

      // Explicit mipCount:4 + generateMips:false on 1-mip CPU source MUST fail BEFORE touching dstTex!
      await assert.rejects(
        () => baker.encodeRGBA8Layer(fresh, dstTex, 1, { generateMips: false, mipCount: 4 }),
        (err) => err instanceof S6kBakeError && err.code === 'INSUFFICIENT_SOURCE_MIPS',
      );
      await assert.rejects(
        () => baker.encodeRGBA8LayerPair(fresh, fresh, dstTex, 0, 1, { generateMips: false, mipCount: 4 }),
        (err) => err instanceof S6kBakeError && err.code === 'INSUFFICIENT_SOURCE_MIPS',
      );
      // Verify dstTex layer 1 mips 0..3 remain untouched sentinel [77] (no stale [33] leaked!)
      for (let m = 0; m < 4; m++) {
        const mw = W >> m;
        const read = await baker.readTextureMipRGBA8(dstTex, m, mw, 1);
        assert.equal(read[0], 77, `B1: dstTex mip ${m} must remain untouched after INSUFFICIENT_SOURCE_MIPS rejection`);
      }

      // Invalid mipCount values MUST fail with INVALID_MIP_COUNT
      for (const badMips of [0, -1, 2.5, 99]) {
        await assert.rejects(
          () => baker.encodeRGBA8Layer(fresh, dstTex, 1, { mipCount: badMips }),
          (err) => err instanceof S6kBakeError && err.code === 'INVALID_MIP_COUNT',
        );
      }

      // Trap #4: Omitted mipCount with generateMips:false defaults cleanly to mipCount=1
      const ok1 = await baker.encodeRGBA8Layer(fresh, dstTex, 1, { generateMips: false });
      assert.equal(ok1.mipCount, 1);
      const m0 = await baker.readTextureMipRGBA8(dstTex, 0, W, 1);
      assert.equal(m0[0], 210);
      dstTex.destroy();
    }

    // --- C1 (M03): 3-arg applySurfaceEdit preserves linearAlbedoMips & normalRange via WeakMap ---
    {
      const skinBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets/skin/skin_fine_young.s6k')));
      const matA = await baker.bakeMaterial(skinBytes, {
        size: 128, format: 'rgba8', generateMips: true, linearAlbedoMips: true, normalRange: 0.35,
      });
      const matB = await baker.bakeMaterial(skinBytes, {
        size: 128, format: 'rgba8', generateMips: true, linearAlbedoMips: true, normalRange: 0.35,
      });
      const brush = { x: 24, y: 24, radius: 10, heightDelta: -0.25, wetness: 0.3 };
      // 3-arg call (omits 4th options arg!) vs explicit 4-arg call
      await baker.applySurfaceEdit(matA.tex0, matA.tex1, brush);
      await baker.applySurfaceEdit(matB.tex0, matB.tex1, brush, { linearAlbedoMips: true, normalRange: 0.35 });

      for (let m = 0; m < 4; m++) {
        const mw = 128 >> m;
        assert.deepEqual(
          await baker.readTextureMipRGBA8(matA.tex0, m, mw, 0),
          await baker.readTextureMipRGBA8(matB.tex0, m, mw, 0),
          `C1: 3-arg applySurfaceEdit tex0 mip ${m} must match explicit linearAlbedoMips/normalRange`,
        );
        assert.deepEqual(
          await baker.readTextureMipRGBA8(matA.tex1, m, mw, 0),
          await baker.readTextureMipRGBA8(matB.tex1, m, mw, 0),
          `C1: 3-arg applySurfaceEdit tex1 mip ${m} must match explicit linearAlbedoMips/normalRange`,
        );
      }
      matA.destroy();
      matB.destroy();
    }

    // --- C2 (M09): Seamless X & Y wrap at scale=0.2, uvRepeat=10 across BOTH blend & flow kernels ---
    {
      const skinBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets/skin/skin_fine_young.s6k')));
      const base = await baker.bakeMaterial(skinBytes, { size: 128, format: 'rgba8', generateMips: false });
      const flowBytes = new Uint8Array(64 * 64 * 4);
      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          const ang = 2 * Math.PI * (x / 64);
          const o = (y * 64 + x) * 4;
          flowBytes[o + 0] = Math.round((Math.cos(ang) * 0.5 + 0.5) * 255);
          flowBytes[o + 1] = Math.round((Math.sin(ang) * 0.5 + 0.5) * 255);
          flowBytes[o + 2] = 0;
          flowBytes[o + 3] = 255;
        }
      }
      const flowTex = { width: 64, height: 64, data: flowBytes };

      for (const cfg of [
        { label: 'blend', rotateMode: 'free' },
        { label: 'flow', rotateMode: 'flow', flowTex, flowStrength: 1.0 },
      ]) {
        const common = { outW: 128, outH: 128, scale: 0.2, uvRepeat: 10, seamless: true, seed: 42, ...cfg };
        const r0 = await baker.applyAntiRepeat(base.tex0, base.tex1, { ...common, tileOffset: [0, 0] });
        const rX = await baker.applyAntiRepeat(base.tex0, base.tex1, { ...common, tileOffset: [10, 0] });
        const rY = await baker.applyAntiRepeat(base.tex0, base.tex1, { ...common, tileOffset: [0, 10] });
        assert.deepEqual(await rX.readRGBA8(0), await r0.readRGBA8(0), `C2 (${cfg.label}): X wrap [10,0] must match [0,0]`);
        assert.deepEqual(await rY.readRGBA8(0), await r0.readRGBA8(0), `C2 (${cfg.label}): Y wrap [0,10] must match [0,0]`);
        r0.destroy();
        rX.destroy();
        rY.destroy();
      }
      base.destroy();
    }

    // --- C3 (M12): Exact 71-flow.mjs continuity test — fractional flowStrength=0.5 on rotating S^1 fields (k=4, k=8) ---
    // Proves zero branch-cut cliffs: at W=256 k=4 the old 85-level cliff at row 128 x=159->160 drops to <= 8,
    // and doubling resolution 128->256 halves max adjacent channel step (true O(1/W) C^0 continuity).
    {
      const B = (t) => Math.round(127.5 * (1 + t));
      const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC;
      for (const kWind of [4, 8]) {
        const flowData = new Uint8Array(256 * 1 * 4);
        for (let x = 0; x < 256; x++) {
          const u = (x + 0.5) / 256;
          const ang = 2 * Math.PI * kWind * u;
          flowData[x * 4 + 0] = B(Math.cos(ang));
          flowData[x * 4 + 1] = B(Math.sin(ang));
          flowData[x * 4 + 2] = 0;
          flowData[x * 4 + 3] = 255;
        }
        const stepsByW = new Map();
        for (const W of [128, 256]) {
          const src0 = ledger.createTexture({ label: `v711-m12-src0-${kWind}-${W}`, size: [W, W, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
          const src1 = ledger.createTexture({ label: `v711-m12-src1-${kWind}-${W}`, size: [W, W, 1], mipLevelCount: 1, format: 'rgba8unorm', usage }, 'materials');
          const buf0 = new Uint8Array(W * W * 4);
          const buf1 = new Uint8Array(W * W * 4);
          for (let y = 0; y < W; y++) {
            const v = (y + 0.5) / W;
            const bVal = B(Math.sin(2 * Math.PI * v));
            for (let x = 0; x < W; x++) {
              const u = (x + 0.5) / W;
              const o = (y * W + x) * 4;
              buf0[o + 0] = B(Math.cos(2 * Math.PI * u));
              buf0[o + 1] = B(Math.sin(2 * Math.PI * u));
              buf0[o + 2] = bVal;
              buf0[o + 3] = 128;
              buf1[o + 0] = 128; buf1[o + 1] = 128; buf1[o + 2] = 255; buf1[o + 3] = 128;
            }
          }
          device.queue.writeTexture({ texture: src0, mipLevel: 0 }, buf0, { bytesPerRow: W * 4, rowsPerImage: W }, [W, W, 1]);
          device.queue.writeTexture({ texture: src1, mipLevel: 0 }, buf1, { bytesPerRow: W * 4, rowsPerImage: W }, [W, W, 1]);

          const ar = await baker.applyAntiRepeat(src0, src1, {
            outW: W,
            outH: W,
            rotateMode: 'flow',
            flowTex: { width: 256, height: 1, data: flowData },
            flowStrength: 0.5,
            scale: 4.0,
            uvRepeat: 1.0,
            seamless: true,
            contrastPreserve: 0.0,
            heightSharpen: 0.0,
            linearAlbedo: true,
          });
          const px = await ar.readRGBA8(0);
          let maxBlueStep = 0;
          for (let y = 0; y < W; y++) {
            for (let x = 1; x < W; x++) {
              const d = Math.abs(px[(y * W + x) * 4 + 2] - px[(y * W + x - 1) * 4 + 2]);
              if (d > maxBlueStep) maxBlueStep = d;
            }
          }
          stepsByW.set(W, maxBlueStep);
          if (kWind === 4 && W === 256) {
            const midJump = Math.abs(px[(128 * W + 160) * 4 + 2] - px[(128 * W + 159) * 4 + 2]);
            assert.ok(midJump <= 8, `C3 (M12 k=4 W=256): row128 x=159->160 jump=${midJump} > 8 (old cliff was 85)`);
          }
          ar.destroy();
          src0.destroy();
          src1.destroy();
        }
        const s128 = stepsByW.get(128);
        const s256 = stepsByW.get(256);
        assert.ok(
          s256 <= Math.ceil(s128 * 0.65) + 1,
          `C3 (M12 k=${kWind}): step did not halve with resolution (128px=${s128}, 256px=${s256})`,
        );
      }
    }

    // --- C5 (Q4): chainlink_fence 512^2 mip 0..6 absolute coverage <= 5 pp on RGBA8 and BC7 ---
    {
      const fenceBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets/blueprint/chainlink_fence.s6k')));
      const fmts = supportsBC ? ['rgba8', 'bc7'] : ['rgba8'];
      for (const fmt of fmts) {
        const mat = await baker.bakeGltfPbr(fenceBytes, { size: 512, format: fmt, generateMips: true });
        const mips = [];
        for (let m = 0; m <= 6; m++) {
          const mw = 512 >> m;
          const u8 = fmt === 'bc7'
            ? await decodeTexMipToRgba8(device, baker, mat.baseColorTexture, m, mw)
            : await baker.readTextureMipRGBA8(mat.baseColorTexture, m, mw, 0);
          mips.push({ mip: m, width: mw, height: mw, rgbaF32: Float32Array.from(u8, (v) => v / 255.0) });
        }
        const rep = evaluateCutoutMips(mips, null, { alphaCutoff: 0.5, cutoutMode: 'parity-and-fidelity' });
        const mipSummary = rep.mips
          .map((e) => `m${e.mip}=${e.nativeCov.toFixed(4)}(d=${e.driftFrom0.toFixed(4)})`)
          .join(', ');
        assert.equal(
          rep.absoluteCoverage.passed,
          true,
          `C5 chainlink_fence (${fmt}) mip 0..6 maxDrift=${rep.absoluteCoverage.maxDriftFromMip0} exceeded 0.05 [cov0=${rep.cov0.toFixed(4)}; ${mipSummary}]`,
        );
        assert.equal(rep.passed, true, `C5 chainlink_fence (${fmt}) failed [cov0=${rep.cov0.toFixed(4)}; ${mipSummary}]`);
        mat.destroy();
      }
    }

    // --- E2 / S4f: Live Dawn GPU verification of stored test/fixtures/golden_v71.json shaderV71 vectors ---
    {
      const goldenPath = path.join(ROOT, 'test/fixtures/golden_v71.json');
      const golden = JSON.parse(readFileSync(goldenPath, 'utf8'));
      const liveShaderV71 = await buildShaderV71Vectors(device, supportsBC);
      verifyShaderV71Fixture(golden.shaderV71, liveShaderV71, { supportsBC });
    }

    const err = await device.popErrorScope();
    if (err) validationErrors.push(err.message);
    assert.deepEqual(validationErrors, [], `WebGPU validation errors: ${validationErrors.join('; ')}`);

    baker.dispose();
    assert.equal(ledger.snapshot().liveBytes, 0, `VRAM leak detected: ${ledger.snapshot().liveBytes} B still live`);
  } finally {
    try { baker.dispose(); } catch {}
    device.destroy();
  }
});
