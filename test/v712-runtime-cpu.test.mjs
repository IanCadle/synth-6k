// Synth-6K v7.1.2 Pure-CPU Runtime Hardening Regression Suite
// Covers: R1 (repack batch collisions & source clobber), R2 (self-test accounting,
// single-decode repack parity, RAW >16 MiB hint), R3 (2**32 bitwise wrap & partial
// alpha metadata), W3/Design Q1 (virtual cache atomic live-submission commit),
// S4c/S4e (normal atan2 symmetry & cutout mip contiguity/NaN rejection),
// S2 (f64 seamless tileOffset canonicalization), and S3 (flow max chord turn rate).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  S6kFormatError,
  decodeNcapSection,
  decodeNtcbSection,
  decodeS6k,
  encodeNcapSection,
  encodeNtcbSection,
  encodeS6k,
} from '../src/s6k-codec.js';
import {
  CORE_WORDS,
  S6K_CHANNEL_MASK,
  S6K_NCAP_FLAG,
  S6K_NTCB_FLAG,
  S6K_PROFILE,
  createDefaultCorePreset,
} from '../src/s6k-schema.js';
import {
  S6kBakeError,
  Synth6kBaker,
  resolveAntiRepeatParams,
} from '../src/s6k-baker.js';
import { S6kVirtualTileCache } from '../src/s6k-virtual-cache.js';
import {
  repackS6kBytes,
  runSelfTest as runRepackSelfTest,
  validateRepackJobPlan,
} from '../tools/s6k-repack.mjs';
import {
  compareNormalAngularDeg,
  evaluateCutoutMips,
} from '../tools/compare-native-vs-webgpu.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPACK_CLI = path.join(ROOT, 'tools', 's6k-repack.mjs');

if (typeof globalThis.GPUTextureUsage === 'undefined') {
  globalThis.GPUTextureUsage = {
    COPY_SRC: 0x01,
    COPY_DST: 0x02,
    TEXTURE_BINDING: 0x04,
    STORAGE_BINDING: 0x08,
    RENDER_ATTACHMENT: 0x10,
  };
}
if (typeof globalThis.GPUBufferUsage === 'undefined') {
  globalThis.GPUBufferUsage = {
    MAP_READ: 0x0001,
    MAP_WRITE: 0x0002,
    COPY_SRC: 0x0004,
    COPY_DST: 0x0008,
    INDEX: 0x0010,
    VERTEX: 0x0020,
    UNIFORM: 0x0040,
    STORAGE: 0x0080,
  };
}
if (typeof globalThis.GPUMapMode === 'undefined') {
  globalThis.GPUMapMode = { READ: 0x0001, WRITE: 0x0002 };
}

function runRepackCli(args) {
  try {
    const stdout = execFileSync(process.execPath, [REPACK_CLI, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: String(err.stdout ?? ''),
      stderr: String(err.stderr ?? ''),
    };
  }
}

function makeMinimalNtcb(overrides = {}) {
  const f = (n, v = 0) => new Float32Array(n).fill(v);
  return {
    W0: 16,
    H0: 16,
    W1: 16,
    H1: 16,
    bits0: 3,
    bits1: 3,
    gridCodec: 'raw',
    g0_q: new Uint8Array(16 * 16 * 16),
    g1_q: new Uint8Array(8 * 16 * 16),
    outMean: f(8, 0.25),
    outStd: f(8, 0.5),
    g0Min: f(16, -0.5),
    g0Scale: f(16, 1 / 7),
    g1Min: f(8, -0.5),
    g1Scale: f(8, 1 / 7),
    w0_q: new Int8Array(64 * 56),
    w0_s: f(64, 0.05),
    b0: f(64, 0),
    w1_q: new Int8Array(64 * 64),
    w1_s: f(64, 0.05),
    b1: f(64, 0),
    w2_q: new Int8Array(16 * 64),
    w2_s: f(16, 0.05),
    b2: f(16, 0),
    ...overrides,
  };
}

function makeMinimalNcap(overrides = {}) {
  const H = 16;
  const L = 4;
  return {
    hiddenH: H,
    numLevels: L,
    weightBits: 7,
    levelSteps: [1, 1, 1, 1, 0, 0, 0, 0],
    tb_s: 0.1,
    ns_s: 0.1,
    outMean: new Float32Array(8).fill(0.3),
    outStd: new Float32Array(8).fill(0.2),
    w1_s: new Float32Array(H).fill(0.05),
    w2_s: new Float32Array(16).fill(0.05),
    e_s: new Float32Array(L).fill(0.05),
    w1_q: new Int8Array(H * 64),
    w2_q: new Int8Array(16 * H),
    e_q: new Int8Array(H * L),
    tb_q: new Int8Array(64),
    ns_q: new Uint8Array(64),
    ...overrides,
  };
}

// =============================================================================
// 1. R1 — Repack Batch Destination Collisions & Source-Overwrite Clobber Guard
// =============================================================================
test('R1: s6k-repack rejects multi-file, multi-dir, and source-clobber conflicts upfront with zero disk mutation', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 's6k-r1-collision-'));
  try {
    const bytesA = Buffer.from(encodeS6k({
      slug: 'alpha_mat',
      profile: S6K_PROFILE.CLASSIC_6K,
      seed: 101,
      coreF32: createDefaultCorePreset(),
    }));
    const bytesB = Buffer.from(encodeS6k({
      slug: 'beta_mat',
      profile: S6K_PROFILE.CLASSIC_6K,
      seed: 202,
      coreF32: createDefaultCorePreset(),
    }));

    // 1a. Multi-file basename collision -> --out <dir>
    const dirA = path.join(tmp, 'a');
    const dirB = path.join(tmp, 'b');
    const out1 = path.join(tmp, 'out1');
    mkdirSync(dirA, { recursive: true });
    mkdirSync(dirB, { recursive: true });
    writeFileSync(path.join(dirA, 'item.s6k'), bytesA);
    writeFileSync(path.join(dirB, 'item.s6k'), bytesB);

    const res1 = runRepackCli([path.join(dirA, 'item.s6k'), path.join(dirB, 'item.s6k'), '--out', out1, '--json']);
    assert.equal(res1.status, 1, 'Multi-file basename collision must exit 1');
    const j1 = JSON.parse(res1.stdout);
    assert.equal(j1.ok, false);
    assert.equal(j1.code, 'OUTPUT_COLLISION');
    assert.equal(existsSync(out1), false, 'Zero files/dirs may be created on rejected batch plan');

    // 1b. Multi-dir relative-path collision -> --out <dir> --recursive
    const subA = path.join(tmp, 'treeA', 'sub');
    const subB = path.join(tmp, 'treeB', 'sub');
    const out2 = path.join(tmp, 'out2');
    mkdirSync(subA, { recursive: true });
    mkdirSync(subB, { recursive: true });
    writeFileSync(path.join(subA, 'tile.s6k'), bytesA);
    writeFileSync(path.join(subB, 'tile.s6k'), bytesB);

    const res2 = runRepackCli([path.join(tmp, 'treeA'), path.join(tmp, 'treeB'), '--recursive', '--out', out2, '--json']);
    assert.equal(res2.status, 1, 'Multi-dir relative-path collision must exit 1');
    const j2 = JSON.parse(res2.stdout);
    assert.equal(j2.ok, false);
    assert.equal(j2.code, 'OUTPUT_COLLISION');
    assert.equal(existsSync(out2), false);

    // 1c. Source-as-destination clobber in BOTH argument orders: a2/item.s6k + b2/item.s6k -> --out b2
    const a2 = path.join(tmp, 'a2');
    const b2 = path.join(tmp, 'b2');
    mkdirSync(a2, { recursive: true });
    mkdirSync(b2, { recursive: true });
    const a2File = path.join(a2, 'item.s6k');
    const b2File = path.join(b2, 'item.s6k');
    writeFileSync(a2File, bytesA);
    writeFileSync(b2File, bytesB);

    for (const order of [[a2File, b2File], [b2File, a2File]]) {
      const resClobber = runRepackCli([...order, '--out', b2, '--json']);
      assert.equal(resClobber.status, 1, `Source-clobber order ${order.map((p) => path.basename(path.dirname(p))).join(',')} must exit 1`);
      const jc = JSON.parse(resClobber.stdout);
      assert.equal(jc.ok, false);
      assert.equal(jc.code, 'SOURCE_OVERWRITE_CONFLICT');
      assert.deepEqual(readFileSync(a2File), bytesA, 'a2/item.s6k must remain byte-identical after conflict rejection');
      assert.deepEqual(readFileSync(b2File), bytesB, 'b2/item.s6k must remain byte-identical after conflict rejection');
    }

    // 1d. Single-file --out aliasing its own input without --in-place must reject
    const resSelfAlias = runRepackCli([a2File, '--out', a2, '--json']);
    assert.equal(resSelfAlias.status, 1);
    assert.equal(JSON.parse(resSelfAlias.stdout).code, 'SOURCE_OVERWRITE_CONFLICT');
    assert.deepEqual(readFileSync(a2File), bytesA);

    // 1e. Duplicate input under --in-place must reject cleanly
    const resDupInPlace = runRepackCli([a2File, a2File, '--in-place', '--json']);
    assert.equal(resDupInPlace.status, 1);
    assert.equal(JSON.parse(resDupInPlace.stdout).ok, false);
    assert.deepEqual(readFileSync(a2File), bytesA);

    // 1f. Valid --in-place on distinct files succeeds cleanly
    const resOk = runRepackCli([a2File, b2File, '--in-place', '--json']);
    assert.equal(resOk.status, 0, `Valid --in-place on distinct files must succeed: ${resOk.stderr}`);
    const jok = JSON.parse(resOk.stdout);
    assert.equal(jok.ok, true);
    assert.equal(jok.count, 2);
    assert.deepEqual(readdirSync(a2), ['item.s6k']);
    assert.deepEqual(readdirSync(b2), ['item.s6k']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// =============================================================================
// 2. R2 — Repack Self-Test Accounting, Single-Decode Parity & RAW >16 MiB Hint
// =============================================================================
test('R2: s6k-repack self-test executed/skipped accounting, single-decode parity & RAW >16 MiB hint', async () => {
  // R2a: Present preset -> 4/4 executed, 0 skipped; absent preset -> 3/4 executed, 1 skipped
  const presentRes = await runRepackSelfTest();
  assert.equal(presentRes.passed, true);
  assert.equal(presentRes.executed, 4);
  assert.equal(presentRes.skipped, 0);
  assert.equal(presentRes.total, 4);
  assert.equal(presentRes.checks, 4);
  assert.ok(presentRes.sampleStats !== null);

  const missingRes = await runRepackSelfTest({ samplePreset: path.join(ROOT, 'presets', '__does_not_exist__.s6k') });
  assert.equal(missingRes.passed, true);
  assert.equal(missingRes.executed, 3);
  assert.equal(missingRes.skipped, 1);
  assert.equal(missingRes.total, 4);
  assert.equal(missingRes.checks, 3);
  assert.equal(missingRes.sampleStats, null);

  // R2b: Real preset lossless cycle matches bit-exact
  const skinBytes = new Uint8Array(readFileSync(path.join(ROOT, 'presets', 'skin', 'skin_fine_young.s6k')));
  const toLz4 = repackS6kBytes(skinBytes, { grids: 'lz4' });
  const toRaw = repackS6kBytes(toLz4.bytes, { grids: 'raw' });
  const backRans = repackS6kBytes(toRaw.bytes, { grids: 'rans32' });
  assert.equal(toLz4.stats.verified, true);
  assert.equal(toRaw.stats.verified, true);
  assert.deepEqual(backRans.bytes, skinBytes);

  // R2c: Oversized RAW repack reports estimated MiB and suggests --grids lz4
  const bigNtcb = makeMinimalNtcb({
    W0: 1024,
    H0: 1024,
    W1: 512,
    H1: 512,
    gridCodec: 'lz4',
    g0_q: new Uint8Array(16 * 1024 * 1024), // all zeros -> tiny LZ4, >18 MiB RAW!
    g1_q: new Uint8Array(8 * 512 * 512),
  });
  const bigContainer = encodeS6k({
    slug: 'big_raw_hint_test',
    profile: S6K_PROFILE.NTC_1536K,
    coreF32: createDefaultCorePreset(),
    extraSections: { NTCB: bigNtcb },
  });
  assert.throws(
    () => repackS6kBytes(bigContainer, { grids: 'raw' }),
    (err) => err instanceof S6kFormatError
      && err.code === 'FILE_TOO_LARGE'
      && /MiB/.test(err.message)
      && /--grids lz4/.test(err.message),
    'Oversized --grids raw must throw FILE_TOO_LARGE with estimated MiB and --grids lz4 suggestion',
  );
});

// =============================================================================
// 3. R3 — Codec 2**32 Bitwise Wrap Rejection & Partial Alpha Metadata Round-Trip
// =============================================================================
test('R3a & R3b: codec rejects 2**32 bitwise wraps and preserves partial alpha metadata in NTCB and NCAP', () => {
  const baseNtcb = makeMinimalNtcb();

  // R3a: 2**32 / out-of-range flags and channelMask must NEVER wrap silently
  for (const badFlags of [2 ** 32, 2 ** 32 + 1, 2 ** 32 + S6K_NTCB_FLAG.RAW_GRIDS, 64, 256, -1, 1.5, NaN]) {
    assert.throws(
      () => encodeNtcbSection({ ...baseNtcb, flags: badFlags }),
      (err) => err instanceof S6kFormatError && err.code === 'INVALID_NTCB_FLAGS',
      `NTCB flags=${badFlags} must throw INVALID_NTCB_FLAGS`,
    );
  }
  for (const badMask of [2 ** 32, 2 ** 32 + 1, 0x40, 0x100, -1, 1.5, NaN]) {
    assert.throws(
      () => encodeNtcbSection({ ...baseNtcb, channelMask: badMask }),
      (err) => err instanceof S6kFormatError && err.code === 'INVALID_CHANNEL_MASK',
      `NTCB channelMask=${badMask} must throw INVALID_CHANNEL_MASK`,
    );
  }

  const baseNcap = makeMinimalNcap();
  for (const badMask of [2 ** 32, 0x40, -1, 1.5]) {
    assert.throws(
      () => encodeNcapSection({ ...baseNcap, isV5: true, channelMask: badMask }),
      (err) => err instanceof S6kFormatError && err.code === 'INVALID_CHANNEL_MASK',
      `NCAP channelMask=${badMask} must throw INVALID_CHANNEL_MASK`,
    );
  }
  for (const badFlags of [2 ** 32, 2 ** 32 + S6K_NCAP_FLAG.V5, 256, -1]) {
    assert.throws(
      () => encodeNcapSection({ ...baseNcap, isV5: true, flags: badFlags }),
      (err) => err instanceof S6kFormatError && err.code === 'INVALID_NCAP_FLAGS',
      `NCAP flags=${badFlags} must throw INVALID_NCAP_FLAGS`,
    );
  }
  assert.throws(
    () => encodeNcapSection({ ...baseNcap, hiddenH: 2 ** 32 + 16 }),
    RangeError,
    'NCAP hiddenH=2**32+16 must not truncate via |0',
  );

  // R3b: Partial alpha metadata without alphaCutoff or OPACITY must enable ALPHA_META & round-trip
  const ntcbPartial = decodeNtcbSection(
    encodeNtcbSection({ ...baseNtcb, alphaSlope: 7, alphaCoverage0: 0.125 }).bytes,
  );
  assert.equal((ntcbPartial.flags & S6K_NTCB_FLAG.ALPHA_META) !== 0, true);
  assert.equal(ntcbPartial.alphaCutoff, 0.5);
  assert.equal(ntcbPartial.alphaSlope, 7);
  assert.equal(ntcbPartial.alphaCoverage0, 0.125);

  const ntcbCovOnly = decodeNtcbSection(
    encodeNtcbSection({ ...baseNtcb, alphaCoverage0: 0.25 }).bytes,
  );
  assert.equal((ntcbCovOnly.flags & S6K_NTCB_FLAG.ALPHA_META) !== 0, true);
  assert.equal(ntcbCovOnly.alphaCutoff, 0.5);
  assert.equal(ntcbCovOnly.alphaSlope, 2.5);
  assert.equal(ntcbCovOnly.alphaCoverage0, 0.25);

  const ncapCovOnly = decodeNcapSection(
    encodeNcapSection({ ...baseNcap, alphaCoverage0: 0.25 }).bytes,
  );
  assert.equal(ncapCovOnly.isV5, true);
  assert.equal((ncapCovOnly.flags & S6K_NCAP_FLAG.ALPHA_META) !== 0, true);
  assert.equal(ncapCovOnly.alphaCutoff, 0.5);
  assert.equal(ncapCovOnly.alphaSlope, 2.5);
  assert.equal(ncapCovOnly.alphaCoverage0, 0.25);

  // Invalid alpha metadata ranges/NaN must reject cleanly
  for (const badAlpha of [
    { alphaCutoff: NaN },
    { alphaCutoff: 0 },
    { alphaCutoff: 1 },
    { alphaSlope: 0 },
    { alphaSlope: -2 },
    { alphaCoverage0: -0.1 },
    { alphaCoverage0: 1.5 },
  ]) {
    assert.throws(
      () => encodeNtcbSection({ ...baseNtcb, ...badAlpha }),
      S6kFormatError,
      `Invalid NTCB alpha metadata ${JSON.stringify(badAlpha)} must reject`,
    );
  }
});

// =============================================================================
// 4. W3 / Design Q1 — Virtual Cache Live GPU Submission Is Atomic Commit Point
// =============================================================================
function createMockVirtualCacheEnv({ canStage = true } = {}) {
  let onSubmitHook = null;
  let onDoneDeferred = null;

  const makeTex = (desc) => ({
    label: desc.label,
    width: desc.size[0],
    height: desc.size[1],
    depthOrArrayLayers: desc.size[2] ?? 1,
    mipLevelCount: desc.mipLevelCount ?? 1,
    format: desc.format,
    layers: new Array(desc.size[2] ?? 1).fill(null),
    destroyed: false,
    ...(canStage ? { createView: () => ({}) } : null),
    destroy() { this.destroyed = true; },
  });

  const device = {
    features: new Set(),
    createTexture: (desc) => makeTex(desc),
    createBuffer: (desc) => ({
      label: desc.label,
      size: desc.size,
      destroy() {},
      mapAsync: async () => {},
      getMappedRange: () => new ArrayBuffer(desc.size),
      unmap() {},
    }),
    createCommandEncoder: () => {
      const ops = [];
      return {
        copyTextureToTexture(src, dst) {
          ops.push({ src, dst });
        },
        copyBufferToBuffer() {},
        finish: () => ({ ops }),
      };
    },
    queue: {
      writeBuffer() {},
      submit(cmds) {
        for (const cmd of cmds) {
          for (const op of cmd.ops ?? []) {
            op.dst.texture.layers[op.dst.origin[2]] = op.src.texture.layers[op.src.origin[2]];
          }
        }
        onSubmitHook?.();
      },
      onSubmittedWorkDone() {
        if (onDoneDeferred) {
          const p = onDoneDeferred.promise;
          onDoneDeferred = null;
          return p;
        }
        return Promise.resolve();
      },
    },
  };

  let bakeHook = null;
  const baker = {
    device,
    supportsBC: false,
    supportsASTC: false,
    _assertNotLost() {},
    _raceLost: (p) => p,
    evictNtcGridCache() {},
    async bakeMaterial(preset, opts) {
      if (bakeHook) await bakeHook(preset, opts);
      opts.targetTex0.layers[opts.targetLayer] = preset.slug;
      opts.targetTex1.layers[opts.targetLayer] = preset.slug;
      return { bakeMs: 1.0 };
    },
    async bakeVirtualApronTile(preset) {
      return { bakeMs: 0.5, slug: preset.slug };
    },
  };

  return {
    device,
    baker,
    setNextDoneDeferred() {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      onDoneDeferred = { promise, resolve };
      return { promise, resolve };
    },
    setOnSubmitHook(fn) { onSubmitHook = fn; },
    setBakeHook(fn) { bakeHook = fn; },
  };
}

test('W3 (Design Q1): failed supersession during onSubmittedWorkDone cannot tear coarseTex vs presets/matGen/pages', async () => {
  const env = createMockVirtualCacheEnv({ canStage: true });
  const cache = new S6kVirtualTileCache(env.baker, {
    maxMaterials: 4,
    coarseSize: 64,
    tileCoreSize: 64,
    apronPx: 8,
    poolSlots: 4,
    compression: 'uncompressed',
  });

  const pRed = { slug: 'red_brick', coreF32: createDefaultCorePreset() };
  const pPeb = { slug: 'pebbles', coreF32: createDefaultCorePreset() };
  const pSand = { slug: 'sand_dry', coreF32: createDefaultCorePreset() };

  await cache.registerMaterial(0, pRed);
  assert.equal(cache.presets[0].slug, 'red_brick');
  assert.equal(cache.coarseTex0.layers[0], 'red_brick');
  const gen1 = cache.matGen[0];

  // Populate fine quadrant for red_brick so we verify eviction on commit!
  await cache.ensureQuadrant(0, 0, 0);
  const hitBefore = cache.pageTableCpu[0] & 0xffff;
  assert.notEqual(hitBefore, 0xffff, 'Quadrant (0,0,0) must be resident before replacement');

  // Hold #2's onSubmittedWorkDone AFTER it has already submitted the GPU copy into live coarseTex[0]!
  const gate = env.setNextDoneDeferred();
  let thirdP = null;
  env.setOnSubmitHook(() => {
    env.setOnSubmitHook(null);
    // Fire corrupt #3 (truncated S6K2 header, matching raw.slice(0, 4)) synchronously while #2 awaits onSubmittedWorkDone()!
    thirdP = cache.registerMaterial(0, new Uint8Array([0x53, 0x36, 0x4b, 0x32]));
  });

  const secondP = cache.registerMaterial(0, pPeb);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(thirdP !== null, 'Third corrupt registration should have fired after live submit');
  gate.resolve();

  const [r2, r3] = await Promise.allSettled([secondP, thirdP]);
  assert.equal(r2.status, 'fulfilled');
  assert.notEqual(r2.value.stale, true, 'Committed GPU copy must NOT report stale=true');
  assert.equal(r3.status, 'rejected');
  assert.equal(r3.reason.code, 'TRUNCATED_HEADER');

  // Airtight coherence: coarseTex == pebbles, presets[0] == pebbles, matGen incremented, old fine page evicted!
  assert.equal(cache.coarseTex0.layers[0], 'pebbles');
  assert.equal(cache.presets[0].slug, 'pebbles');
  assert.equal(cache.matGen[0], gen1 + 1);
  assert.equal(cache.pageTableCpu[0] & 0xffff, 0xffff, 'Old red_brick fine page MUST be evicted on pebbles commit');

  // Valid supersession #4 (sand_dry) queued while #3-like valid reg awaits onSubmittedWorkDone:
  const gate2 = env.setNextDoneDeferred();
  let fourthP = null;
  env.setOnSubmitHook(() => {
    env.setOnSubmitHook(null);
    fourthP = cache.registerMaterial(0, pSand);
  });
  const backRedP = cache.registerMaterial(0, pRed);
  await new Promise((r) => setTimeout(r, 10));
  gate2.resolve();
  const [rBack, rSand] = await Promise.all([backRedP, fourthP]);
  assert.notEqual(rBack.stale, true);
  assert.notEqual(rSand.stale, true);
  assert.equal(cache.coarseTex0.layers[0], 'sand_dry');
  assert.equal(cache.presets[0].slug, 'sand_dry');

  // Dispose during onSubmittedWorkDone STILL rejects cleanly and NEVER resurrects presets/materialCount!
  const gate3 = env.setNextDoneDeferred();
  env.setOnSubmitHook(() => {
    env.setOnSubmitHook(null);
    cache.dispose();
  });
  const disposedRegP = cache.registerMaterial(0, pRed);
  await new Promise((r) => setTimeout(r, 10));
  gate3.resolve();
  await assert.rejects(disposedRegP, /disposed/i);
  assert.equal(cache.presets[0], null);
  assert.equal(cache.materialCount, 0);
});

test('W3 (L368 guard): direct-to-coarse (!canStageCoarse) commits coherently if superseded mid-bake', async () => {
  const env = createMockVirtualCacheEnv({ canStage: false });
  const cache = new S6kVirtualTileCache(env.baker, {
    maxMaterials: 2,
    coarseSize: 64,
    tileCoreSize: 64,
    apronPx: 8,
    poolSlots: 2,
    compression: 'uncompressed',
  });
  const pA = { slug: 'mat_a', coreF32: createDefaultCorePreset() };
  let failRegP = null;
  env.setBakeHook(async () => {
    env.setBakeHook(null);
    // Corrupt registration (truncated S6K2 header) bumps _regToken while direct-to-coarse bake is in progress
    failRegP = cache.registerMaterial(0, new Uint8Array([0x53, 0x36, 0x4b, 0x32]));
  });
  const resA = await cache.registerMaterial(0, pA);
  await assert.rejects(failRegP, (err) => err.code === 'TRUNCATED_HEADER');
  assert.notEqual(resA.stale, true);
  assert.equal(cache.coarseTex0.layers[0], 'mat_a');
  assert.equal(cache.presets[0].slug, 'mat_a');
  assert.equal(cache.materialCount, 1);
  cache.dispose();
});

// =============================================================================
// 5. S4c & S4e — Symmetric Normal atan2 Comparator & Cutout Mip Hardening
// =============================================================================
test('S4c & S4e: symmetric unit-disk atan2 normals and strict cutout mip validation', () => {
  // S4c: exact 0° self-error (even outside unit disk), symmetry, exact 45° overshoot, NaN rejection
  const selfOut = compareNormalAngularDeg([1, 1], [1, 1]);
  assert.equal(selfOut.meanDeg, 0);
  const ab = compareNormalAngularDeg([1, 1], [1, 0.5]);
  const ba = compareNormalAngularDeg([1, 0.5], [1, 1]);
  assert.equal(ab.meanDeg, 45);
  assert.equal(ba.meanDeg, 45);
  assert.throws(() => compareNormalAngularDeg([NaN, 0.5], [0.5, 0.5]), RangeError);

  // S4e: reject [0, 2], NaN alpha, NaN/out-of-range alphaCutoff, bad alphaChannel
  const mkLvl = (mip, w, v) => ({ mip, width: w, height: w, rgbaF32: new Float32Array(w * w * 4).fill(v) });
  assert.throws(
    () => evaluateCutoutMips([mkLvl(0, 16, 1), mkLvl(2, 4, 1)], [mkLvl(0, 16, 1), mkLvl(2, 4, 1)]),
    RangeError,
    'Skipping mip 1 ([0, 2]) must throw RangeError by default',
  );
  assert.throws(
    () => evaluateCutoutMips([mkLvl(0, 8, NaN), mkLvl(1, 4, 1)], [mkLvl(0, 8, 1), mkLvl(1, 4, 1)]),
    RangeError,
    'NaN alpha texel must throw RangeError',
  );
  for (const badCutoff of [NaN, Infinity, -0.1, 0, 1, 1.2]) {
    assert.throws(
      () => evaluateCutoutMips([mkLvl(0, 8, 1), mkLvl(1, 4, 1)], null, { alphaCutoff: badCutoff }),
      RangeError,
      `Invalid alphaCutoff=${badCutoff} must throw RangeError`,
    );
  }
  for (const badCh of [-1, 4, 1.5, NaN]) {
    assert.throws(
      () => evaluateCutoutMips([mkLvl(0, 8, 1)], null, { alphaChannel: badCh }),
      RangeError,
      `Invalid alphaChannel=${badCh} must throw RangeError`,
    );
  }
  // Contiguous valid chain passes cleanly
  const ok = evaluateCutoutMips([mkLvl(0, 8, 1), mkLvl(1, 4, 1)], [mkLvl(0, 8, 1), mkLvl(1, 4, 1)]);
  assert.equal(ok.passed, true);
});

// =============================================================================
// 6. S2 & S3 — Seamless f64 tileOffset Canonicalization & Flow Max Turn Rate
// =============================================================================
test('S2 & S3: seamless tileOffset f64 canonicalization and toroidal bilinear chord maxTurn rates', () => {
  // S2: seamless wraps tileOffset mod uvRepeat in f64; non-seamless preserves raw offset
  const sWrap1 = resolveAntiRepeatParams({ rotateMode: 'flow', seamless: true, scale: 6, uvRepeat: 1, tileOffset: [1, -1] });
  assert.deepEqual(sWrap1.tileOffset, [0, 0]);
  const sWrapFrac = resolveAntiRepeatParams({ rotateMode: 'flow', seamless: true, scale: 6, uvRepeat: 1, tileOffset: [1.25, -0.25] });
  assert.ok(Math.abs(sWrapFrac.tileOffset[0] - 0.25) < 1e-12);
  assert.ok(Math.abs(sWrapFrac.tileOffset[1] - 0.75) < 1e-12);
  const sNonSeamless = resolveAntiRepeatParams({ rotateMode: 'flow', seamless: false, scale: 6, uvRepeat: 1, tileOffset: [1.25, -2.5] });
  assert.deepEqual(sNonSeamless.tileOffset, [1.25, -2.5]);

  // S3: Flat flow field -> 1e-4 sentinel
  const computeFlowMaxTurnRates = (rgba, w, h) => Synth6kBaker.prototype._computeFlowMaxTurnRates(rgba, w, h);
  const flatRgba = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) { flatRgba[i * 4] = 255; flatRgba[i * 4 + 1] = 128; flatRgba[i * 4 + 3] = 255; }
  const flatRates = computeFlowMaxTurnRates(flatRgba, 4, 4);
  assert.equal(flatRates.maxTurnU, 1e-4);
  assert.equal(flatRates.maxTurnV, 1e-4);

  // S3: 256x1 4-turn smooth winding (gpu-timing.mjs) -> maxTurnU ~= 25.15 (fast K=1..4!)
  const w256 = 256;
  const ring4 = new Uint8Array(w256 * 4);
  for (let x = 0; x < w256; x++) {
    const a = (4 * 2 * Math.PI * x) / w256;
    ring4[x * 4] = Math.round((Math.cos(a) * 0.5 + 0.5) * 255);
    ring4[x * 4 + 1] = Math.round((Math.sin(a) * 0.5 + 0.5) * 255);
    ring4[x * 4 + 3] = 255;
  }
  const r4 = computeFlowMaxTurnRates(ring4, w256, 1);
  assert.ok(r4.maxTurnU > 24 && r4.maxTurnU < 28, `Expected 4-turn 256x1 maxTurnU in (24,28), got ${r4.maxTurnU}`);
  assert.equal(r4.maxTurnV, 1e-4);

  // S3: 1024x1 localized 2%-wide 2pi turn (flow-local.mjs) -> maxTurnU > 250 (eliminates 90-level cliff!)
  const w1024 = 1024;
  const localTurn = new Uint8Array(w1024 * 4);
  for (let x = 0; x < w1024; x++) {
    const u = x / w1024;
    const t = Math.max(0, Math.min(1, (u - 0.5) / 0.02));
    const a = 2 * Math.PI * (t * t * (3 - 2 * t));
    localTurn[x * 4] = Math.round((Math.cos(a) * 0.5 + 0.5) * 255);
    localTurn[x * 4 + 1] = Math.round((Math.sin(a) * 0.5 + 0.5) * 255);
    localTurn[x * 4 + 3] = 255;
  }
  const rLoc = computeFlowMaxTurnRates(localTurn, w1024, 1);
  assert.ok(rLoc.maxTurnU > 250 && rLoc.maxTurnU < 600, `Expected localized 2% turn maxTurnU in (250,600), got ${rLoc.maxTurnU}`);

  // S3: Deadzone (128,128) ignored safely; 180° reversal clamps cleanly to 32*width (no Infinity/NaN)
  const flipRgba = new Uint8Array([255, 128, 0, 255, 0, 128, 0, 255, 128, 128, 0, 255, 255, 128, 0, 255]);
  const rFlip = computeFlowMaxTurnRates(flipRgba, 4, 1);
  assert.equal(Number.isFinite(rFlip.maxTurnU), true);
  assert.equal(rFlip.maxTurnU, 32 * 4);
});

// =============================================================================
// 7. v7.1.3 F2 (CPU): General Chord Speed (|a| != |b|), Antipodal RG8 & flowMaxTurn
// =============================================================================
test('v7.1.3 F2 (CPU): closed-form bilinear chord speed handles unequal magnitudes, antipodal RG8 zero-cross & flowMaxTurn validation', () => {
  const computeFlowMaxTurnRates = (rgba, w, h) => Synth6kBaker.prototype._computeFlowMaxTurnRates(rgba, w, h);

  // 7a. Unequal endpoint magnitudes: a=(1, 0) [255, 128], b=(0, 0.04) [128, 133] (90° pinch!)
  // Old 2*tan(delta/2) gave 2.0 rad/texel; true closed-form speed is ~25 rad/texel (> 15 rad/texel).
  const pinchRgba = new Uint8Array([
    255, 128, 0, 255,
    128, 133, 0, 255,
    128, 255, 0, 255,
    255, 128, 0, 255,
  ]);
  const rPinch = computeFlowMaxTurnRates(pinchRgba, 4, 1);
  assert.ok(rPinch.maxTurnU / 4 > 15.0, `Expected unequal-magnitude pinch rate > 15 rad/texel, got ${(rPinch.maxTurnU / 4).toFixed(3)}`);
  assert.ok(rPinch.maxTurnU / 4 <= 96.0);

  // 7b. Exact RG8 antipodal zero-crossing: (255, 128) and (0, 127) satisfy b == -a exactly (a x b == 0)!
  const antipodalRgba = new Uint8Array([
    255, 128, 0, 255,
    0, 127, 0, 255,
  ]);
  const rAnti = computeFlowMaxTurnRates(antipodalRgba, 2, 1);
  assert.equal(rAnti.maxTurnU, 32 * 2, `Antipodal RG8 (255,128)/(0,127) must trigger 32 rad/texel guard, got ${rAnti.maxTurnU}`);

  // 7c. Optional flowMaxTurn validation inside resolveAntiRepeatParams
  resolveAntiRepeatParams({ rotateMode: 'flow', flowMaxTurn: [0, 0] });
  resolveAntiRepeatParams({ rotateMode: 'flow', flowMaxTurn: [12.5, 0] });
  for (const bad of [[-1, 0], [0, -0.1], [NaN, 1], [Infinity, 0], [1e40, 0], [1], 'bad']) {
    assert.throws(
      () => resolveAntiRepeatParams({ rotateMode: 'flow', flowMaxTurn: bad }),
      (err) => err instanceof S6kBakeError && err.code === 'INVALID_ARG',
      `Invalid flowMaxTurn=${JSON.stringify(bad)} must throw INVALID_ARG`,
    );
  }
});

// =============================================================================
// 8. v7.1.3 F4b (CPU): JS/Native Anti-Repeat Bounds Parity & Exact IEEE-754 %
// =============================================================================
test('v7.1.3 F4b (CPU): resolveAntiRepeatParams enforces C-aligned bounds, seamless repeat snap & exact 2**56 % 3', () => {
  // Seamless NONE / 90 snap: 0.25, 0.499, 0.5 -> uvRepeat=1, wrapPeriod=2, scale=4
  for (const rotateMode of ['none', '90']) {
    for (const uvRepeat of [0.25, 0.499, 0.5]) {
      const p = resolveAntiRepeatParams({ rotateMode, seamless: true, scale: 4, uvRepeat });
      assert.equal(p.uvRepeat, 1, `${rotateMode} uvRepeat=${uvRepeat} must snap to 1`);
      assert.equal(p.wrapPeriod, 2);
      assert.equal(p.scale, 4);
    }
  }
  // Exact 1e-4 boundary passes in flow mode
  const pMin = resolveAntiRepeatParams({ rotateMode: 'flow', seamless: true, scale: 4, uvRepeat: 1e-4 });
  assert.equal(pMin.uvRepeat, 1e-4);
  assert.equal(pMin.wrapPeriod, 1);

  // Reject out-of-range inputs matching native C planner
  for (const [label, opts] of [
    ['uvRepeat=5e-5', { rotateMode: 'flow', seamless: true, scale: 4, uvRepeat: 5e-5 }],
    ['derived wp=16777218', { rotateMode: 'flow', seamless: true, scale: 33554436, uvRepeat: 1 }],
    ['scale=1e40 f32 inf', { rotateMode: 'flow', seamless: true, scale: 1e40, uvRepeat: 1 }],
    ['non-seamless scale=1e40', { rotateMode: 'flow', seamless: false, scale: 1e40, uvRepeat: 1 }],
    ['negative scale', { rotateMode: 'flow', scale: -1 }],
    ['negative uvRepeat', { rotateMode: 'flow', uvRepeat: -1 }],
    ['NaN tileOffset', { rotateMode: 'flow', seamless: true, tileOffset: [NaN, 0] }],
    ['explicit wp > 2^24', { rotateMode: 'flow', seamless: true, wrapPeriod: 16777217 }],
  ]) {
    assert.throws(
      () => resolveAntiRepeatParams(opts),
      (err) => err instanceof S6kBakeError && err.code === 'INVALID_ARG',
      `${label} must throw INVALID_ARG`,
    );
  }

  // Exact IEEE-754 remainder: 2**56 % 3 === 1, -(2**56) % 3 === 2
  const pBigPos = resolveAntiRepeatParams({ rotateMode: 'flow', seamless: true, scale: 4, uvRepeat: 3, tileOffset: [2 ** 56, -(2 ** 56)] });
  assert.equal(pBigPos.tileOffset[0], 1, `Expected 2**56 % 3 === 1, got ${pBigPos.tileOffset[0]}`);
  assert.equal(pBigPos.tileOffset[1], 2, `Expected -(2**56) % 3 === 2, got ${pBigPos.tileOffset[1]}`);
});

// =============================================================================
// 9. v7.1.3 F4e (CPU): Repack Ancestor File-vs-Dir Conflicts & O(n) Scaling
// =============================================================================
test('v7.1.3 F4e (CPU): s6k-repack rejects file-vs-dir ancestor clashes in both orders with zero writes & scales O(n)', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 's6k-f4e-ancestor-'));
  try {
    const bytesA = Buffer.from(encodeS6k({ slug: 'first_mat', profile: S6K_PROFILE.CLASSIC_6K, seed: 11, coreF32: createDefaultCorePreset() }));
    const bytesB = Buffer.from(encodeS6k({ slug: 'second_mat', profile: S6K_PROFILE.CLASSIC_6K, seed: 22, coreF32: createDefaultCorePreset() }));

    const left = path.join(tmp, 'left');
    const rightNested = path.join(tmp, 'right', 'name.s6k');
    const out1 = path.join(tmp, 'empty1');
    const out2 = path.join(tmp, 'empty2');
    mkdirSync(left, { recursive: true });
    mkdirSync(rightNested, { recursive: true });
    mkdirSync(out1, { recursive: true });
    mkdirSync(out2, { recursive: true });
    writeFileSync(path.join(left, 'name.s6k'), bytesA);
    writeFileSync(path.join(rightNested, 'nested.s6k'), bytesB);

    // 9a. File then parent directory
    const r1 = runRepackCli([left, path.join(tmp, 'right'), '--recursive', '--out', out1, '--json']);
    assert.equal(r1.status, 1, 'file-then-dir must exit 1');
    const j1 = JSON.parse(r1.stdout);
    assert.equal(j1.ok, false);
    assert.equal(j1.code, 'PATH_TYPE_CONFLICT');
    assert.equal(j1.count, 0);
    assert.deepEqual(readdirSync(out1), [], 'out1 must remain completely empty');

    // 9b. Parent directory then file (reversed order)
    const r2 = runRepackCli([path.join(tmp, 'right'), left, '--recursive', '--out', out2, '--json']);
    assert.equal(r2.status, 1, 'dir-then-file must exit 1');
    const j2 = JSON.parse(r2.stdout);
    assert.equal(j2.ok, false);
    assert.equal(j2.code, 'PATH_TYPE_CONFLICT');
    assert.equal(j2.count, 0);
    assert.deepEqual(readdirSync(out2), [], 'out2 must remain completely empty');

    // 9c. Existing regular file on disk blocking required ancestor directory
    const outExistingFile = path.join(tmp, 'existingFileOut');
    mkdirSync(outExistingFile, { recursive: true });
    writeFileSync(path.join(outExistingFile, 'name.s6k'), bytesA);
    const r3 = runRepackCli([path.join(tmp, 'right'), '--recursive', '--out', outExistingFile, '--json']);
    assert.equal(r3.status, 1);
    const j3 = JSON.parse(r3.stdout);
    assert.equal(j3.code, 'PATH_TYPE_CONFLICT');
    assert.deepEqual(readFileSync(path.join(outExistingFile, 'name.s6k')), bytesA);

    // 9d. Existing directory on disk blocking file destination
    const outExistingDir = path.join(tmp, 'existingDirOut');
    mkdirSync(path.join(outExistingDir, 'name.s6k'), { recursive: true });
    const r4 = runRepackCli([left, '--recursive', '--out', outExistingDir, '--json']);
    assert.equal(r4.status, 1);
    assert.equal(JSON.parse(r4.stdout).code, 'PATH_TYPE_CONFLICT');

    // 9e. O(n) linear scaling check + bounded conflict summary cap (2,000 jobs)
    const srcRoot = path.join(tmp, 'scale_src');
    const dstRoot = path.join(tmp, 'scale_dst');
    mkdirSync(srcRoot, { recursive: true });
    mkdirSync(dstRoot, { recursive: true });
    const manyJobs = Array.from({ length: 2000 }, (_, i) => ({
      src: path.join(srcRoot, `mat_${i}.s6k`),
      dst: path.join(dstRoot, `sub_${i & 15}`, `mat_${i}.s6k`),
    }));
    const t0 = performance.now();
    const planned = validateRepackJobPlan(manyJobs, { inPlace: false });
    const elapsedMs = performance.now() - t0;
    assert.equal(planned.length, 2000);
    assert.ok(elapsedMs < 1500, `Expected O(n) preflight for 2,000 jobs < 1500 ms, took ${elapsedMs.toFixed(1)} ms`);

    // Bounded conflicts cap (100 colliding jobs -> err.conflicts capped at 50, totalConflicts accurate)
    const collidingJobs = Array.from({ length: 100 }, (_, i) => ({
      src: path.join(srcRoot, `dup_${i}.s6k`),
      dst: path.join(dstRoot, 'same.s6k'),
    }));
    let caught = null;
    try {
      validateRepackJobPlan(collidingJobs, { inPlace: false });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof S6kFormatError && caught.code === 'OUTPUT_COLLISION');
    assert.equal(caught.conflicts.length, 50);
    assert.equal(caught.totalConflicts, 99);
    assert.match(caught.message, /\(\+89 more\)/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// =============================================================================
// 10. v7.1.3 F3 (CPU): Preflight Validation on encodeRGBA8Layer / Pair
// =============================================================================
test('v7.1.3 F3 (CPU): encodeRGBA8LayerPair & encodeRGBA8Layer preflight catches OVERLAPPING_TARGET, INVALID_LAYER, INVALID_TEXTURE_USAGE & UNSUPPORTED_FORMAT', async () => {
  const mockDev = {
    features: new Set(['texture-compression-bc']),
    limits: { maxTextureDimension2D: 8192 },
  };
  const baker = new Synth6kBaker(mockDev);
  const mkTex = ({ format = 'rgba8unorm', width = 8, height = 8, depth = 1, mips = 1, usage = 7 } = {}) => ({
    format,
    width,
    height,
    depthOrArrayLayers: depth,
    mipLevelCount: mips,
    usage,
    createView() { return {}; },
  });
  const srcBytes = new Uint8Array(8 * 8 * 4);
  const dstA = mkTex({ format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING });
  const dstNoCopyDst = mkTex({ format: 'bc5-rg-unorm', usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING });
  const dstBadFmt = mkTex({ format: 'rg8unorm', usage: GPUTextureUsage.COPY_DST });
  const srcGpu1Layer = mkTex({ format: 'rgba8unorm', depth: 1, usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING });
  const srcGpuNoSample = mkTex({ format: 'rgba8unorm', depth: 1, usage: GPUTextureUsage.COPY_DST });

  // Duplicate destination slice -> OVERLAPPING_TARGET
  await assert.rejects(
    () => baker.encodeRGBA8LayerPair(srcBytes, srcBytes, dstA, 0, 0, { dstTexB: dstA }),
    (err) => err instanceof S6kBakeError && err.code === 'OVERLAPPING_TARGET',
  );
  // Missing COPY_DST on dstTexB -> INVALID_TEXTURE_USAGE
  await assert.rejects(
    () => baker.encodeRGBA8LayerPair(srcBytes, srcGpu1Layer, dstA, 0, 0, { dstTexB: dstNoCopyDst }),
    (err) => err instanceof S6kBakeError && err.code === 'INVALID_TEXTURE_USAGE',
  );
  // Missing COPY_DST on single-layer encodeRGBA8Layer -> INVALID_TEXTURE_USAGE
  await assert.rejects(
    () => baker.encodeRGBA8Layer(srcBytes, dstNoCopyDst, 0),
    (err) => err instanceof S6kBakeError && err.code === 'INVALID_TEXTURE_USAGE',
  );
  // Out-of-range srcLayerB -> INVALID_LAYER
  await assert.rejects(
    () => baker.encodeRGBA8LayerPair(srcBytes, srcGpu1Layer, dstA, 0, 0, {
      dstTexB: mkTex({ format: 'bc5-rg-unorm' }),
      srcLayerB: 1,
    }),
    (err) => err instanceof S6kBakeError && err.code === 'INVALID_LAYER',
  );
  // Missing TEXTURE_BINDING on GPU source feeding BC5 -> INVALID_TEXTURE_USAGE
  await assert.rejects(
    () => baker.encodeRGBA8LayerPair(srcBytes, srcGpuNoSample, dstA, 0, 0, {
      dstTexB: mkTex({ format: 'bc5-rg-unorm' }),
    }),
    (err) => err instanceof S6kBakeError && err.code === 'INVALID_TEXTURE_USAGE',
  );
  // Unsupported destination format (rg8unorm) -> UNSUPPORTED_FORMAT
  await assert.rejects(
    () => baker.encodeRGBA8LayerPair(srcBytes, srcBytes, dstA, 0, 0, { dstTexB: dstBadFmt }),
    (err) => err instanceof S6kBakeError && err.code === 'UNSUPPORTED_FORMAT',
  );
});
