import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { decodeS6k } from '../src/s6k-codec.js';
import { S6K_CODEC_LIMITS, S6K_PROFILE, S6K_RAW_MAGIC } from '../src/s6k-schema.js';
import { NTC_4K_MAX_BYTES, packSingleNcaFile } from '../tools/s6k-pack-nca.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCHEDULE_SCRIPT = path.join(ROOT, 'tools', 's6k_schedule.py');
const TRAIN_SCRIPT = path.join(ROOT, 'tools', 's6k-train-ntc.py');
const PACKER_SCRIPT = path.join(ROOT, 'tools', 's6k-pack-nca.mjs');

function findPythonExecutable() {
  const candidates = [
    process.env.S6K_PYTHON,
    process.env.PYTHON,
    process.platform === 'win32' ? 'python' : 'python3',
    process.platform === 'win32' ? 'python3' : 'python',
  ].filter(Boolean);

  for (const exe of candidates) {
    const probe = spawnSync(exe, ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim() === '3') return exe;
  }
  throw new Error(`No Python 3 interpreter found (tried: ${candidates.join(', ')})`);
}

function runScheduleStats(pyExe, steps, mode) {
  const res = spawnSync(pyExe, [SCHEDULE_SCRIPT, '--steps', String(steps), '--mode', mode], {
    encoding: 'utf8',
    cwd: ROOT,
  });
  assert.equal(res.status, 0, `s6k_schedule.py failed (mode=${mode}, steps=${steps}):\n${res.stderr || res.stdout}`);
  return JSON.parse(res.stdout);
}

function assertBalancedCounts(counts, label, minRequired = 1) {
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  assert.ok(min >= minRequired, `${label}: expected every bucket >= ${minRequired}, got [${counts.join(', ')}]`);
  assert.ok(max - min <= 1, `${label}: expected balanced counts (max - min <= 1), got [${counts.join(', ')}]`);
}

function buildSyntheticS6kRawV6({ W0 = 16, H0 = 16, bits0 = 5, W1 = 32, H1 = 32, bits1 = 4 } = {}) {
  const C0 = 16;
  const C1 = 8;
  const f32Words = 16 * 2 + 8 * 2 + 64 * 4 + 16 * 2; // 336 floats
  const mlpQBytes = 64 * 56 + 64 * 64 + 16 * 64;     // 8,704 B
  const g0Bytes = C0 * H0 * W0;
  const g1Bytes = C1 * H1 * W1;
  const totalBytes = 256 + f32Words * 4 + mlpQBytes + g0Bytes + g1Bytes;

  const buf = Buffer.alloc(totalBytes);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  dv.setUint32(0, S6K_RAW_MAGIC, true);
  dv.setUint16(4, 6, true);
  dv.setUint8(6, S6K_PROFILE.NTC_1536K);
  dv.setUint8(7, 0); // flags
  dv.setUint8(8, 0); // channelMask
  dv.setUint8(9, (bits0 & 0x0f) | ((bits1 & 0x0f) << 4));
  dv.setUint16(10, W0, true);
  dv.setUint16(12, H0, true);
  dv.setUint16(14, W1, true);
  dv.setUint16(16, H1, true);
  dv.setUint8(18, C0);
  dv.setUint8(19, C1);
  dv.setUint8(20, 64);
  dv.setUint8(21, 2);
  dv.setFloat32(28, 0.5, true); // alphaCutoff
  dv.setFloat32(32, 2.5, true); // alphaSlope
  dv.setFloat32(36, 1.0, true); // alphaCoverage0
  dv.setFloat32(40, 1.0, true); // emissiveIntensity

  // outMean[8], outStd[8]
  for (let i = 0; i < 8; i++) {
    dv.setFloat32(44 + i * 4, 0.5, true);
    dv.setFloat32(76 + i * 4, 0.25, true);
  }
  dv.setUint32(176, 0, true); // fineNcaByteLen

  // Float tables (g0Min/Scale, g1Min/Scale, w0_s, b0, w1_s, b1, w2_s, b2)
  let off = 256;
  for (let i = 0; i < f32Words; i++) {
    dv.setFloat32(off + i * 4, (i % 16 === 0) ? 0.02 : 0.01, true);
  }
  off += f32Words * 4;

  // Deterministic pseudo-random quantized weights & grids (xorshift32)
  let rng = 0x12345678;
  const nextU32 = () => {
    rng ^= rng << 13;
    rng ^= rng >>> 17;
    rng ^= rng << 5;
    return rng >>> 0;
  };
  for (let i = 0; i < mlpQBytes; i++) {
    buf.writeInt8(((nextU32() % 63) | 0) - 31, off + i);
  }
  off += mlpQBytes;

  const q0Max = (1 << bits0) - 1;
  for (let i = 0; i < g0Bytes; i++) buf[off + i] = nextU32() % (q0Max + 1);
  off += g0Bytes;

  const q1Max = (1 << bits1) - 1;
  for (let i = 0; i < g1Bytes; i++) buf[off + i] = nextU32() % (q1Max + 1);

  return buf;
}

const PY_EXE = findPythonExecutable();

test('1. 4K Stage 1 schedule (stage1_steps=580): full 16/16 phase coverage, 4/4 quadrants, VGG, MS-SSIM, and 8/8 lights', () => {
  const s = runScheduleStats(PY_EXE, 580, '4k');

  assert.equal(s.steps_4k + s.steps_1k, 580);
  assert.equal(s.steps_4k, 508, '7/8 of 580 steps should run 4K strided supervision');
  assert.equal(s.steps_1k, 72, '1/8 of 580 steps should run 1K relight supervision');

  // All 16/16 sub-pixel phases visited and balanced within +-1 (old bug skipped phases 7 and 15!)
  assert.equal(s.phase_counts.length, 16);
  assertBalancedCounts(s.phase_counts, '4K sub-pixel phases');
  assert.equal(s.ssim_4k_count, 254, '4K branch should run crop SSIM on 50% of 4K steps');

  // 1K relight branch visits ALL 4/4 quadrants evenly (old bug locked to quadrant 3!)
  assertBalancedCounts(s.quad_counts, '4K-mode 1K relight quadrants');

  // MS-SSIM visits ALL 4/4 quadrants evenly (old bug never ran MS-SSIM in 4K 1K branch!)
  assertBalancedCounts(s.ssim_quad_counts, '4K-mode MS-SSIM quadrants');

  // VGG runs strictly at/after halfway and visits ALL 4/4 quadrants evenly (old bug never ran VGG in 4K mode!)
  assert.equal(s.vgg_pre_half_count, 0, 'VGG must not fire before stage1_steps // 2');
  assertBalancedCounts(s.vgg_quad_counts, '4K-mode VGG quadrants');

  // Lights cover ALL 8/8 pre-STE evenly AND every (quadrant, light_a) pair (old bug locked to light 7!)
  assertBalancedCounts(s.light_a_counts, '4K-mode pre-STE light_a');
  assertBalancedCounts(s.light_b_counts, '4K-mode pre-STE light_b');
  for (let q = 0; q < 4; q++) {
    assertBalancedCounts(s.quad_light_a_counts[q], `4K-mode pre-STE quad[${q}] x light_a`, 1);
  }
  assert.deepEqual(s.post_ste_light_pairs, [[0, 2]], 'Post-STE canonical relight pair should stay (0, 2)');
});

test('2. 1K Stage 1 schedule (stage1_steps=580 and Blueprint 520): balanced 4/4 VGG, MS-SSIM, quadrants, and 8/8 lights', () => {
  for (const steps of [580, 520]) {
    const s = runScheduleStats(PY_EXE, steps, '1k');

    assert.equal(s.steps_4k, 0);
    assert.equal(s.steps_1k, steps);

    // Relight visits ALL 4/4 quadrants evenly
    assertBalancedCounts(s.quad_counts, `1K(${steps}) relight quadrants`);

    // MS-SSIM visits ALL 4/4 quadrants evenly at ~50% duty cycle (old bug locked to quadrants 0 & 2!)
    assert.equal(s.ssim_1k_total, steps / 2);
    assertBalancedCounts(s.ssim_quad_counts, `1K(${steps}) MS-SSIM quadrants`);

    // VGG fires only at/after halfway and visits ALL 4/4 quadrants evenly (old bug locked to quadrant 0!)
    assert.equal(s.vgg_pre_half_count, 0);
    assertBalancedCounts(s.vgg_quad_counts, `1K(${steps}) VGG quadrants`);

    // Lights cover ALL 8/8 pre-STE evenly AND every (quadrant, light_a) pair
    assertBalancedCounts(s.light_a_counts, `1K(${steps}) pre-STE light_a`);
    assertBalancedCounts(s.light_b_counts, `1K(${steps}) pre-STE light_b`);
    for (let q = 0; q < 4; q++) {
      assertBalancedCounts(s.quad_light_a_counts[q], `1K(${steps}) pre-STE quad[${q}] x light_a`, 1);
    }
    assert.deepEqual(s.post_ste_light_pairs, [[0, 2]]);
  }
});

test('3. tools/s6k-train-ntc.py wires Stage1ScheduleCounters cleanly (no legacy it & aliasing) and compiles', () => {
  const src = readFileSync(TRAIN_SCRIPT, 'utf8');
  assert.ok(src.includes('from s6k_schedule import Stage1ScheduleCounters'), 's6k-train-ntc.py must import Stage1ScheduleCounters');
  assert.ok(src.includes('sched_counters = Stage1ScheduleCounters('), 'Stage 1 loop must instantiate Stage1ScheduleCounters');
  assert.ok(src.includes('st = sched_counters.step(it)'), 'Stage 1 loop must drive step decisions from sched_counters.step(it)');
  assert.ok(!src.includes('quad_slices[it & 3]'), 'Legacy modulo-aliased quad_slices[it & 3] must be removed');
  assert.ok(!src.includes('(it & 31) == 0'), 'Legacy modulo-aliased (it & 31) == 0 VGG trigger must be removed');
  assert.ok(src.includes('"--max-bytes", str(hard_cap_bytes)'), 's6k-train-ntc.py must forward --max-bytes to s6k-pack-nca.mjs');
  assert.ok(src.includes('torch.manual_seed(run_seed)'), 's6k-train-ntc.py must deterministically seed PyTorch RNG');

  const pyc = spawnSync(PY_EXE, ['-m', 'py_compile', SCHEDULE_SCRIPT, TRAIN_SCRIPT], {
    encoding: 'utf8',
    cwd: ROOT,
  });
  assert.equal(pyc.status, 0, `py_compile failed:\n${pyc.stderr || pyc.stdout}`);
});

test('4. Reproducible 4K packing in tools/s6k-pack-nca.mjs: deterministic bytes, ntc-4k cap, and --max-bytes / --max-kb overrides', () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-pack-audit-'));
  try {
    const rawPath = path.join(tmpDir, 'synthetic_4k.s6kraw');
    const outA = path.join(tmpDir, 'nested', 'a', 'synthetic_4k.s6k');
    const outB = path.join(tmpDir, 'nested', 'b', 'synthetic_4k.s6k');
    writeFileSync(rawPath, buildSyntheticS6kRawV6());

    // 1. Direct API pack under ntc-4k profile creates nested output dirs and exposes 8 MiB cap
    const rA = packSingleNcaFile(rawPath, outA, { profileName: 'ntc-4k', quiet: true });
    assert.equal(rA.profile, 'ntc-4k');
    assert.equal(rA.maxBytes, NTC_4K_MAX_BYTES);
    assert.equal(rA.decoded.profile, S6K_PROFILE.NTC_1536K);

    // 2. CLI pack with --profile ntc-4k --max-kb 4096 produces bit-exact identical output
    const cli = spawnSync(
      process.execPath,
      [PACKER_SCRIPT, '--in', rawPath, '--out', outB, '--profile', 'ntc-4k', '--max-kb', '4096', '--quiet'],
      { encoding: 'utf8', cwd: ROOT },
    );
    assert.equal(cli.status, 0, `CLI ntc-4k pack failed:\n${cli.stderr || cli.stdout}`);

    const binA = readFileSync(outA);
    const binB = readFileSync(outB);
    assert.ok(binA.equals(binB), 'Packing the same .s6kraw twice must produce byte-identical .s6k output');

    const dec = decodeS6k(binB);
    assert.equal(dec.profile, S6K_PROFILE.NTC_1536K);
    assert.equal(dec.sections.NTCB.W0, 16);
    assert.equal(dec.sections.NTCB.W1, 32);

    // 3. Explicit --max-bytes cap strictly enforces smaller limits and rejects > 16 MiB container cap
    assert.throws(
      () => packSingleNcaFile(rawPath, outA, { profileName: 'ntc-4k', maxBytes: rA.bytes - 1, quiet: true }),
      /exceeded ntc-4k cap/,
    );
    assert.throws(
      () => packSingleNcaFile(rawPath, outA, { profileName: 'ntc-4k', maxBytes: S6K_CODEC_LIMITS.MAX_FILE_BYTES + 1, quiet: true }),
      /16 MiB container limit/,
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
