// Synth-6K Codec Hardening & Seeded Fuzz Test Suite (Lane C1)
// Verifies:
//  1. Every invalid container header, directory entry, section codec, NCAP header, NTCB grid/MLP/framing,
//     ABAC32 stream, and rANS32 frequency-table/state/stream error throws a clean `S6kFormatError`
//     (zero raw RangeError / TypeError / DataView OOB crashes).
//  2. All legitimate presets in `presets/` decode cleanly with zero false positives.
//  3. Seeded fuzz suite: >= 1,000 valid-CRC32C mutated payloads per tier (Classic, Ultra, Blueprint, NTC = 4,000+ cases)
//     with 0 raw/unexpected errors and 0 decodes > 10x normal decode time.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  S6K_CODEC_LIMITS,
  S6kFormatError,
  abac32Decode,
  abac32Encode,
  crc32c,
  decodeMesoSection,
  decodeNcapSection,
  decodeNtcbSection,
  decodeS6k,
  encodeMesoSection,
  encodeNtcbSection,
  encodeS6k,
  lz4BlockDecode,
  lz4BlockEncode,
  rans4DecodeRgbaGroup,
  rans4EncodeRgbaGroup,
} from '../src/s6k-codec.js';
import {
  CORE_WORDS,
  S6K_CODEC,
  S6K_FOURCC,
  S6K_MAGIC,
  S6K_MESO_CODEC,
  S6K_NTCB_FLAG,
  S6K_PROFILE,
  createDefaultCorePreset,
} from '../src/s6k-schema.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fixHeaderCrcAndSize(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  dv.setUint32(0x0c, buf.byteLength, true);
  dv.setUint32(0x10, crc32c(buf, 0x14, buf.byteLength), true);
  return buf;
}

function fixCrcOnly(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  dv.setUint32(0x10, crc32c(buf, 0x14, buf.byteLength), true);
  return buf;
}

function findSectionDir(buf, fourcc) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = dv.getUint16(0x1c, true);
  for (let i = 0; i < n; i++) {
    const dirOff = 64 + i * 16;
    if (dv.getUint32(dirOff, true) === fourcc) {
      return {
        index: i,
        dirOff,
        codec: dv.getUint16(dirOff + 4, true),
        words: dv.getUint16(dirOff + 6, true),
        offset: dv.getUint32(dirOff + 8, true),
        length: dv.getUint32(dirOff + 12, true),
      };
    }
  }
  return null;
}

function assertFormatError(fn, codePattern, label) {
  let threw = false;
  try {
    fn();
  } catch (err) {
    threw = true;
    assert.ok(
      err instanceof S6kFormatError,
      `${label}: expected S6kFormatError, got ${err?.constructor?.name}: ${err?.message}`,
    );
    if (codePattern) {
      assert.match(err.code, codePattern, `${label}: unexpected error code ${err.code} (${err.message})`);
    }
  }
  assert.ok(threw, `${label}: expected S6kFormatError but call succeeded`);
}

function makePrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

function loadFirstPreset(subDir, preferred) {
  const dir = path.join(ROOT, 'presets', subDir);
  const p = path.join(dir, preferred);
  if (existsSync(p)) return new Uint8Array(readFileSync(p));
  const files = readdirSync(dir).filter((f) => f.endsWith('.s6k')).sort();
  assert.ok(files.length > 0, `No .s6k presets found in presets/${subDir}`);
  return new Uint8Array(readFileSync(path.join(dir, files[0])));
}

test('C1.1: Container header, directory, and section-bounds validation throw clean S6kFormatError', () => {
  // Invalid JS input types
  for (const bad of [null, undefined, 42, 'S6K2', {}, []]) {
    assertFormatError(() => decodeS6k(bad), /INVALID_INPUT/, `bad input ${String(bad)}`);
  }

  // Truncated headers
  assertFormatError(() => decodeS6k(new Uint8Array(0)), /TRUNCATED_HEADER/, 'empty buffer');
  assertFormatError(() => decodeS6k(new Uint8Array(63)), /TRUNCATED_HEADER/, '63-byte buffer');

  const validCore = encodeS6k({
    slug: 'codec_unit',
    profile: S6K_PROFILE.CLASSIC_6K,
    seed: 101,
    coreF32: createDefaultCorePreset(101),
  });

  // Bad magic, major version, profile, size mismatch, CRC mismatch
  {
    const m = new Uint8Array(validCore);
    m[0] ^= 0x01;
    assertFormatError(() => decodeS6k(m), /BAD_MAGIC/, 'bad magic');
  }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint16(0x04, 3, true);
    assertFormatError(() => decodeS6k(m), /UNSUPPORTED_VERSION/, 'major version 3');
  }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint16(0x08, 9, true);
    assertFormatError(() => decodeS6k(m), /INVALID_PROFILE/, 'invalid profile 9');
  }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint32(0x0c, m.byteLength + 1, true);
    assertFormatError(() => decodeS6k(m), /SIZE_MISMATCH/, 'size mismatch');
  }
  {
    const m = new Uint8Array(validCore);
    m[m.byteLength - 1] ^= 0xff;
    assertFormatError(() => decodeS6k(m), /CRC_MISMATCH/, 'CRC mismatch');
  }

  // Invalid sectionCount (0, > MAX_SECTIONS, directory past EOF)
  for (const badCount of [0, S6K_CODEC_LIMITS.MAX_SECTIONS + 1, 5000]) {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint16(0x1c, badCount, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /INVALID_SECTION_COUNT/, `sectionCount=${badCount}`);
  }
  {
    // sectionCount=16 with only 70-byte file -> truncated directory
    const m = new Uint8Array(72);
    m.set(validCore.subarray(0, 64), 0);
    new DataView(m.buffer).setUint16(0x1c, 16, true);
    fixHeaderCrcAndSize(m);
    assertFormatError(() => decodeS6k(m), /TRUNCATED_DIRECTORY/, 'truncated directory');
  }

  // Invalid header metadata fields (coreWords, nativeResLog2, haloPx, NaN physSizeM)
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint16(0x1e, 100, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /INVALID_CORE_WORDS/, 'header coreWords=100');
  }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint16(0x18, 99, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /INVALID_HEADER/, 'nativeResLog2=99');
  }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint16(0x1a, 4096, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /INVALID_HEADER/, 'haloPx=4096');
  }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setFloat32(0x20, Number.NaN, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /NON_FINITE_FLOAT/, 'NaN physSizeM');
  }

  // Section offset / length out-of-bounds attacks (previously silently clamped by subarray!)
  const coreDir = findSectionDir(validCore, S6K_FOURCC.CORE);
  assert.ok(coreDir);
  for (const [label, off, len] of [
    ['offset inside header', 16, coreDir.length],
    ['offset inside directory', 64, coreDir.length],
    ['offset past EOF (0x7f000000)', 0x7f000000, coreDir.length],
    ['zero length section', coreDir.offset, 0],
    ['offset + length past EOF', coreDir.offset, coreDir.length + 1],
    ['uint32 wraparound offset+length', 0xfffffff0, 0x100],
  ]) {
    const m = new Uint8Array(validCore);
    const dv = new DataView(m.buffer);
    dv.setUint32(coreDir.dirOff + 8, off >>> 0, true);
    dv.setUint32(coreDir.dirOff + 12, len >>> 0, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /SECTION_OUT_OF_BOUNDS/, label);
  }

  // Unsupported codec & invalid codec-section combinations
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint16(coreDir.dirOff + 4, 99, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /UNSUPPORTED_CODEC/, 'codec=99');
  }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint16(coreDir.dirOff + 4, S6K_CODEC.ABAC32_NCAP, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /INVALID_SECTION_CODEC/, 'CORE with ABAC32_NCAP');
  }
  {
    // RAW_F32 with unaligned length (would throw raw Float32Array RangeError without check!)
    const m = new Uint8Array(validCore);
    const dv = new DataView(m.buffer);
    dv.setUint16(coreDir.dirOff + 4, S6K_CODEC.RAW_F32, true);
    dv.setUint32(coreDir.dirOff + 12, 7, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /RAW_F32_LENGTH_MISMATCH/, 'RAW_F32 unaligned length');
  }
  {
    // Missing CORE section
    const m = new Uint8Array(validCore);
    const dv = new DataView(m.buffer);
    dv.setUint32(coreDir.dirOff + 0, S6K_FOURCC.HARM, true);
    fixCrcOnly(m);
    assertFormatError(() => decodeS6k(m), /MISSING_CORE/, 'missing CORE');
  }
  {
    // Duplicate CORE section
    const m = new Uint8Array(validCore.byteLength + 16);
    m.set(validCore.subarray(0, 80), 0);
    m.set(validCore.subarray(64, 80), 80); // duplicate directory entry
    m.set(validCore.subarray(80), 96);
    const dv = new DataView(m.buffer);
    dv.setUint16(0x1c, 2, true);
    dv.setUint32(64 + 8, 96, true);
    dv.setUint32(80 + 8, 96, true);
    fixHeaderCrcAndSize(m);
    assertFormatError(() => decodeS6k(m), /DUPLICATE_SECTION/, 'duplicate CORE section');
  }
});

test('C1.2: NCAP, NTCB, ABAC32, and rANS32 targeted bounds/DoS/malformed-table validation', () => {
  // Standalone ABAC32 guards
  assertFormatError(() => abac32Decode(new Uint8Array(3), 16), /TRUNCATED_ABAC32/, 'abac32 < 4B');
  assertFormatError(() => abac32Decode(new Uint8Array(16), -1), /INVALID_ABAC_LEN/, 'abac32 rawLen=-1');
  assertFormatError(
    () => abac32Decode(new Uint8Array(16), S6K_CODEC_LIMITS.MAX_ABAC_RAW_BYTES + 1),
    /INVALID_ABAC_LEN/,
    'abac32 rawLen > max',
  );
  {
    const packed = abac32Encode(Uint8Array.from({ length: 512 }, (_, i) => (i * 37 + 13) & 0xff));
    assertFormatError(() => abac32Decode(packed.subarray(0, 8), 512), /TRUNCATED_ABAC32/, 'abac32 truncated payload');
  }

  // NCAP direct targeted attacks
  const classicPreset = loadFirstPreset('classic', 'basalt_rock.s6k');
  const ncapDir = findSectionDir(classicPreset, S6K_FOURCC.NCAP);
  assert.ok(ncapDir, 'classic preset should contain NCAP');
  const validNcapSlice = classicPreset.slice(ncapDir.offset, ncapDir.offset + ncapDir.length);

  assertFormatError(() => decodeNcapSection(new Uint8Array(12)), /TRUNCATED_NCAP/, 'NCAP < 20B');
  for (const badH of [0, 4, 63, 260, 20000]) {
    const m = new Uint8Array(validNcapSlice);
    new DataView(m.buffer).setUint16(0, badH, true);
    assertFormatError(() => decodeNcapSection(m), /INVALID_NCAP_DIMS/, `NCAP H=${badH}`);
  }
  for (const badL of [0, 9, 255]) {
    const m = new Uint8Array(validNcapSlice);
    m[2] = badL;
    assertFormatError(() => decodeNcapSection(m), /INVALID_NCAP_DIMS/, `NCAP L=${badL}`);
  }
  {
    // Truncated NCAP ABAC32 stream
    const m = validNcapSlice.subarray(0, Math.min(validNcapSlice.byteLength - 1, 260));
    assertFormatError(() => decodeNcapSection(m), /TRUNCATED_(NCAP|ABAC32)/, 'NCAP truncated body');
  }
  {
    // Mutated v5 reserved flags & channelMask mutually exclusive emissive bits
    const m = new Uint8Array(validNcapSlice);
    m[3] = 0x80 | 0x40; // v5 + reserved bit 6
    assertFormatError(() => decodeNcapSection(m), /INVALID_NCAP_FLAGS/, 'NCAP v5 reserved flag');
    m[3] = 0x80 | 0x01; // v5 Q7
    m[16] = 0x08 | 0x10; // EMISSIVE_RAMP | EMISSIVE_RGB
    m[17] = 0;
    assertFormatError(() => decodeNcapSection(m), /INVALID_CHANNEL_MASK/, 'NCAP mutually exclusive emissive');
    m[16] = 0x10 | 0x20; // EMISSIVE_RGB (3) + ANISOTROPY (2) = 5 > 4
    assertFormatError(() => decodeNcapSection(m), /INVALID_CHANNEL_MASK/, 'NCAP > 4 ext channels');
  }

  // NTCB targeted DoS & malformed grid/table attacks (must reject in < 5 ms with S6kFormatError!)
  const bpPreset = loadFirstPreset('blueprint', 'red_brick.s6k');
  const ntcPreset = loadFirstPreset('ntc', 'red_brick.s6k');
  const bpDir = findSectionDir(bpPreset, S6K_FOURCC.NTCB);
  const ntcDir = findSectionDir(ntcPreset, S6K_FOURCC.NTCB);
  assert.ok(bpDir && ntcDir);

  // Attack 1: 1-byte flip making W1 = 33,280 (previously caused 4.1 s decode / 136 MiB alloc!)
  {
    const m = new Uint8Array(ntcPreset);
    m[ntcDir.offset + 9] ^= 0x80; // W1 |= 0x8000
    fixCrcOnly(m);
    const t0 = performance.now();
    assertFormatError(() => decodeS6k(m), /INVALID_NTCB_DIMS/, 'NTCB W1=33280 DoS');
    assert.ok(performance.now() - t0 < 20, 'NTCB huge W1 should reject immediately');
  }

  // Attack 2: Valid-ceiling forged grid W0=2048, H0=2048 on an 80 KiB Blueprint (Shannon preflight guard!)
  {
    const m = new Uint8Array(bpPreset);
    const dv = new DataView(m.buffer);
    dv.setUint16(bpDir.offset + 4, 2048, true);
    dv.setUint16(bpDir.offset + 6, 2048, true);
    fixCrcOnly(m);
    const t0 = performance.now();
    assertFormatError(() => decodeS6k(m), /TRUNCATED_RANS_STREAM|INVALID_NTCB_DIMS/, 'Blueprint forged 2048x2048 G0');
    assert.ok(performance.now() - t0 < 20, 'Shannon preflight must reject forged 2048x2048 before 67 MiB alloc');
  }

  // Attack 3: Invalid NTCB version, flags, bits0/bits1, C0/H_mlp, reserved bytes
  const validNtcbSlice = bpPreset.slice(bpDir.offset, bpDir.offset + bpDir.length);
  assertFormatError(() => decodeNtcbSection(new Uint8Array(10)), /TRUNCATED_NTCB/, 'NTCB < 20B');
  {
    const m = new Uint8Array(validNtcbSlice);
    m[0] = 7;
    assertFormatError(() => decodeNtcbSection(m), /UNSUPPORTED_NTCB_VERSION/, 'NTCB version=7');
  }
  {
    const m = new Uint8Array(validNtcbSlice);
    m[1] |= 0x40;
    assertFormatError(() => decodeNtcbSection(m), /INVALID_NTCB_FLAGS/, 'NTCB reserved flag');
  }
  {
    const m = new Uint8Array(validNtcbSlice);
    m[3] = 0xF5; // bits1=15
    assertFormatError(() => decodeNtcbSection(m), /INVALID_NTCB_BITS/, 'NTCB bits1=15');
  }
  {
    const m = new Uint8Array(validNtcbSlice);
    m[12] = 32; // C0=32
    assertFormatError(() => decodeNtcbSection(m), /INVALID_NTCB_CONFIG/, 'NTCB C0=32');
  }
  {
    const m = new Uint8Array(validNtcbSlice);
    m[18] = 1; // reserved byte
    assertFormatError(() => decodeNtcbSection(m), /INVALID_NTCB_FLAGS/, 'NTCB reserved18!=0');
  }

  // Attack 4: Direct rANS32 frequency table, initial state, odd-length, truncation, and terminal-state attacks
  const p = [
    new Uint8Array(32 * 32).map((_, i) => (i * 5) & 15),
    new Uint8Array(32 * 32).map((_, i) => (i * 7 + 3) & 15),
    new Uint8Array(32 * 32).map((_, i) => (i * 11 + 1) & 15),
    new Uint8Array(32 * 32).map((_, i) => (i * 13 + 2) & 15),
  ];
  const validRans = rans4EncodeRgbaGroup(p, 32, 32, 4);
  const dst = new Uint8Array(32 * 32 * 4);

  // Invalid mode
  {
    const m = new Uint8Array(validRans);
    m[0] = 9;
    assertFormatError(() => rans4DecodeRgbaGroup(m, 32, 32, 4, dst), /INVALID_RANS_MODE/, 'rANS32 mode=9');
  }
  // Sparse n=255 with f=65535 (previously 16.7M loop iterations before failing!)
  {
    const badTbl = new Uint8Array(1024);
    badTbl[0] = 2; // sparse
    badTbl[1] = 16; // n=16
    for (let k = 0; k < 16; k++) {
      badTbl[2 + k * 3] = k;
      badTbl[2 + k * 3 + 1] = 0xff;
      badTbl[2 + k * 3 + 2] = 0xff; // f=65535
    }
    const t0 = performance.now();
    assertFormatError(() => rans4DecodeRgbaGroup(badTbl, 32, 32, 4, dst), /INVALID_RANS_SUM/, 'rANS32 f=65535');
    assert.ok(performance.now() - t0 < 10, 'rANS32 f=65535 should reject in O(1)');
  }
  // Duplicate symbol in sparse table
  {
    const badDup = new Uint8Array(32);
    badDup[0] = 2;
    badDup[1] = 2;
    badDup[2] = 0; badDup[3] = 0; badDup[4] = 8; // sym 0, f=2048
    badDup[5] = 0; badDup[6] = 0; badDup[7] = 8; // dup sym 0, f=2048
    assertFormatError(() => rans4DecodeRgbaGroup(badDup, 32, 32, 4, dst), /INVALID_RANS_TABLE/, 'rANS32 duplicate symbol');
  }
  // Truncated rANS32 stream (1 word short)
  {
    const m = validRans.subarray(0, validRans.byteLength - 2);
    assertFormatError(() => rans4DecodeRgbaGroup(m, 32, 32, 4, dst), /TRUNCATED_RANS_STREAM|INVALID_RANS_TERMINAL/, 'rANS32 truncated 2B');
  }
  // Odd byte length
  {
    const m = validRans.subarray(0, validRans.byteLength - 1);
    assertFormatError(() => rans4DecodeRgbaGroup(m, 32, 32, 4, dst), /INVALID_RANS_STREAM/, 'rANS32 odd byte length');
  }
  // Trailing extra word
  {
    const m = new Uint8Array(validRans.byteLength + 2);
    m.set(validRans, 0);
    assertFormatError(() => rans4DecodeRgbaGroup(m, 32, 32, 4, dst), /RANS_LENGTH_MISMATCH/, 'rANS32 trailing 2B');
  }
  // Negative / bit-31 initial state (0x80000000)
  {
    // Construct a 100% constant-table valid header + corrupt state s0 = 0x80000000
    const m = new Uint8Array(16 + 16);
    for (let i = 0; i < 8; i++) { m[i * 2] = 1; m[i * 2 + 1] = 0; } // 8 constant tables
    const dv = new DataView(m.buffer);
    dv.setUint32(16, 0x80000000, true);
    dv.setUint32(20, 0x8000, true);
    dv.setUint32(24, 0x8000, true);
    dv.setUint32(28, 0x8000, true);
    assertFormatError(() => rans4DecodeRgbaGroup(m, 32, 32, 4, dst), /INVALID_RANS_STATE/, 'rANS32 negative initial state');
  }
});

test('C1.3: All legitimate presets in presets/ decode cleanly with zero false positives', () => {
  const presetsRoot = path.join(ROOT, 'presets');
  const files = [];
  (function walk(dir) {
    for (const e of readdirSync(dir)) {
      const full = path.join(dir, e);
      if (statSync(full).isDirectory()) walk(full);
      else if (e.endsWith('.s6k')) files.push(full);
    }
  })(presetsRoot);

  assert.ok(files.length >= 100, `Expected >= 100 presets, found ${files.length}`);
  for (const f of files) {
    const dec = decodeS6k(new Uint8Array(readFileSync(f)));
    assert.equal(dec.coreF32.length, CORE_WORDS, `${path.relative(ROOT, f)} CORE length`);
  }
});

test('C1.4: Seeded fuzz suite (>= 1,000 valid-CRC32C mutations per tier: Classic, Ultra, Blueprint, NTC = 4,000 cases)', () => {
  const CASES_PER_TIER = 1000;
  const tiers = [
    { name: 'Classic',   buf: loadFirstPreset('classic', 'basalt_rock.s6k'),      seed: 0x56A10001 },
    { name: 'Ultra',     buf: loadFirstPreset('ultra', 'chainlink_fence.s6k'),    seed: 0x56A10002 },
    { name: 'Blueprint', buf: loadFirstPreset('blueprint', 'red_brick.s6k'),      seed: 0x56A10003 },
    { name: 'NTC',       buf: loadFirstPreset('ntc', 'red_brick.s6k'),            seed: 0x56A10004 },
  ];

  // Warm up UTF-8 TextDecoder on non-ASCII/invalid byte sequences so cold ICU init never triggers a timing spike
  {
    const td = new TextDecoder();
    td.decode(new Uint8Array([0xc3, 0xa9, 0xe2, 0x82, 0xac, 0x80, 0xff]));
  }

  const summary = [];
  for (const tier of tiers) {
    const orig = tier.buf;
    // Warm up JIT cleanly before timing baseline (including a non-ASCII slug path)
    for (let w = 0; w < 5; w++) decodeS6k(orig);
    {
      const nonAscii = new Uint8Array(orig);
      nonAscii[0x28] = 0xc3;
      nonAscii[0x29] = 0xa9;
      nonAscii[0x2a] = 0xff;
      fixCrcOnly(nonAscii);
      decodeS6k(nonAscii);
    }
    const times = [];
    for (let r = 0; r < 11; r++) {
      const t0 = performance.now();
      decodeS6k(orig);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const normalMs = times[5]; // median normal decode time
    // Strict 10x cap on normal decode time with a 15 ms floor so shared-runner GC/preemption never flakes
    const maxAllowedMs = Math.max(normalMs * 10, 15.0);

    // Collect hot structural offsets (directory + section headers) so fuzzing hits real parser branches heavily!
    const dv0 = new DataView(orig.buffer, orig.byteOffset, orig.byteLength);
    const nSec = dv0.getUint16(0x1c, true);
    const dirEnd = 64 + nSec * 16;
    const hotRanges = [[0x14, Math.min(orig.byteLength, dirEnd)]];
    for (let i = 0; i < nSec; i++) {
      const off = dv0.getUint32(64 + i * 16 + 8, true);
      const len = dv0.getUint32(64 + i * 16 + 12, true);
      hotRanges.push([off, Math.min(orig.byteLength, off + Math.min(len, 1600))]);
    }

    const rng = makePrng(tier.seed);
    let okCount = 0;
    let formatErrCount = 0;
    let rawErrCount = 0;
    let slowCount = 0;
    let maxCaseMs = 0;
    const rawSamples = [];
    const slowSamples = [];

    for (let iter = 0; iter < CASES_PER_TIER; iter++) {
      const strategy = iter % 10;
      let mutated;
      if (strategy === 9) {
        // Truncate or extend payload and rewrite header totalBytes + CRC32C
        const mode = rng() % 3;
        if (mode === 0) {
          const cutLen = Math.max(64, dirEnd + (rng() % Math.max(1, orig.byteLength - dirEnd)));
          mutated = orig.slice(0, cutLen);
        } else if (mode === 1) {
          const cutLen = 64 + (rng() % Math.max(1, Math.min(256, orig.byteLength - 64)));
          mutated = orig.slice(0, cutLen);
        } else {
          const extra = 1 + (rng() % 64);
          mutated = new Uint8Array(orig.byteLength + extra);
          mutated.set(orig, 0);
          for (let k = orig.byteLength; k < mutated.byteLength; k++) mutated[k] = rng() & 0xff;
        }
        fixHeaderCrcAndSize(mutated);
      } else {
        mutated = new Uint8Array(orig);
        const nFlips = 1 + (rng() % 3);
        for (let k = 0; k < nFlips; k++) {
          let idx;
          if (strategy < 4) {
            // Container header & directory mutations
            idx = 0x14 + (rng() % Math.max(1, dirEnd - 0x14));
          } else if (strategy < 7) {
            // Section headers, framing lengths, and rANS32 frequency tables
            const [lo, hi] = hotRanges[rng() % hotRanges.length];
            idx = lo + (rng() % Math.max(1, hi - lo));
          } else {
            // Full-file random 1..3 byte mutations
            idx = 0x14 + (rng() % Math.max(1, mutated.byteLength - 0x14));
          }
          mutated[idx] = (mutated[idx] ^ (1 + (rng() % 255))) & 0xff;
        }
        fixCrcOnly(mutated);
      }

      const t0 = performance.now();
      try {
        decodeS6k(mutated);
        okCount++;
      } catch (err) {
        if (err instanceof S6kFormatError) {
          formatErrCount++;
        } else {
          rawErrCount++;
          if (rawSamples.length < 5) {
            rawSamples.push(`iter=${iter}: ${err?.constructor?.name}: ${err?.message}`);
          }
        }
      }
      let dt = performance.now() - t0;
      if (dt > maxAllowedMs) {
        // Re-measure 5x (min) to distinguish genuine algorithmic slow-decode from OS preemption/GC pauses.
        let minDt = dt;
        for (let retry = 0; retry < 5; retry++) {
          const r0 = performance.now();
          try { decodeS6k(mutated); } catch { /* already classified above */ }
          const rdt = performance.now() - r0;
          if (rdt < minDt) minDt = rdt;
        }
        dt = minDt;
      }
      if (dt > maxCaseMs) maxCaseMs = dt;
      if (dt > maxAllowedMs) {
        slowCount++;
        if (slowSamples.length < 5) {
          slowSamples.push(`iter=${iter}: ${dt.toFixed(2)} ms > ${maxAllowedMs.toFixed(2)} ms`);
        }
      }
    }

    summary.push({
      tier: tier.name,
      cases: CASES_PER_TIER,
      normalMs: +normalMs.toFixed(2),
      maxMs: +maxCaseMs.toFixed(2),
      ratio: +(maxCaseMs / Math.max(normalMs, 0.01)).toFixed(2),
      okCount,
      formatErrCount,
      rawErrCount,
      slowCount,
    });

    assert.equal(
      rawErrCount,
      0,
      `[${tier.name}] ${rawErrCount} raw non-S6kFormatError exceptions: ${rawSamples.join('; ')}`,
    );
    assert.equal(
      slowCount,
      0,
      `[${tier.name}] ${slowCount} slow decodes (> ${maxAllowedMs.toFixed(1)} ms, normal=${normalMs.toFixed(2)} ms): ${slowSamples.join('; ')}`,
    );
    assert.ok(formatErrCount > 0, `[${tier.name}] expected fuzzing to trigger S6kFormatError rejections`);
  }

  for (const s of summary) {
    console.log(
      `[C1 Fuzz ${s.tier}] ${s.cases} cases | normal=${s.normalMs}ms max=${s.maxMs}ms (${s.ratio}x) | ok=${s.okCount} S6kFormatError=${s.formatErrCount} rawErr=${s.rawErrCount} slow=${s.slowCount}`,
    );
  }
});

test('C2: docs/FORMAT.md specification check vectors and section coverage', () => {
  // Castagnoli CRC32C standard check vector documented in docs/FORMAT.md Section 3
  const checkBytes = new TextEncoder().encode('123456789');
  assert.equal(crc32c(checkBytes), 0xE3069283);

  const specPath = path.join(ROOT, 'docs', 'FORMAT.md');
  assert.ok(existsSync(specPath), 'docs/FORMAT.md must exist');
  const spec = readFileSync(specPath, 'utf8');
  for (const required of [
    '0x324B3653',
    'CRC32C',
    '0xE3069283',
    'ABAC32_F16',
    'ABAC32_NCAP',
    'RANS_NTCB',
    'NCAP',
    'NTCB',
    'CORE',
    'S6K_CODEC_LIMITS',
    'S6kFormatError',
    '4096',
  ]) {
    assert.ok(spec.includes(required), `docs/FORMAT.md missing required token: ${required}`);
  }
});

test('C3: NTCB UNORM8 full-range grid expansion (Q2 -> {0,85,170,255}, Q3 -> mults of 36) & exact uNtcF32 dequant parity', () => {
  // 1. Real shipped Sharp-4K Q2 preset (red_brick): g1Rgba strictly in {0, 85, 170, 255}, max === 255
  const brickDec = decodeS6k(loadFirstPreset('ntc-4k', 'red_brick.s6k'));
  const brickNtc = brickDec.sections.NTCB;
  assert.equal(brickNtc.bits1, 2, 'Expected red_brick ntc-4k to use Q2');
  const q2Allowed = new Set([0, 85, 170, 255]);
  let q2Max = 0;
  for (let i = 0; i < brickNtc.g1Rgba.length; i++) {
    const v = brickNtc.g1Rgba[i];
    assert.ok(q2Allowed.has(v), `Unexpected Q2 UNORM8 byte ${v} at index ${i}`);
    if (v > q2Max) q2Max = v;
  }
  assert.equal(q2Max, 255, 'Q2 g1Rgba must span full [0..255] UNORM8 range');
  for (let c = 0; c < 8; c++) {
    assert.equal(brickNtc.uNtcF32[32 + c], Math.fround(brickNtc.g1Scale[c] * 3.0), `Q2 scale channel ${c} must be 3 * g1Scale`);
    assert.equal(brickNtc.uNtcF32[40 + c], brickNtc.g1Min[c]);
  }

  // 2. Real shipped Sharp-4K Q3 preset (ornate_mosaic): g1Rgba strictly multiples of 36 in [0..252]
  const mosaicDec = decodeS6k(loadFirstPreset('ntc-4k', 'ornate_mosaic.s6k'));
  const mosaicNtc = mosaicDec.sections.NTCB;
  assert.equal(mosaicNtc.bits1, 3, 'Expected ornate_mosaic ntc-4k to use Q3');
  let q3Max = 0;
  for (let i = 0; i < mosaicNtc.g1Rgba.length; i++) {
    const v = mosaicNtc.g1Rgba[i];
    assert.equal(v % 36, 0, `Unexpected Q3 UNORM8 byte ${v} (not multiple of 36) at index ${i}`);
    assert.ok(v <= 252, `Q3 UNORM8 byte ${v} exceeded 252`);
    if (v > q3Max) q3Max = v;
  }
  assert.equal(q3Max, 252, 'Q3 g1Rgba must reach 252 (7 * 36)');

  // 3. Synthetic round-trip dequantization parity across all valid NTCB bit depths (bits = 2..8) + bits=1 multiplier check
  const mulForBits = (b) => ((b >= 1 && b <= 7) ? Math.floor(255 / ((1 << b) - 1)) : 1);
  assert.equal(mulForBits(1), 255);
  assert.equal(mulForBits(2), 85);
  assert.equal(mulForBits(3), 36);
  assert.equal(mulForBits(4), 17);
  assert.equal(mulForBits(5), 8);
  assert.equal(mulForBits(6), 4);
  assert.equal(mulForBits(7), 2);
  assert.equal(mulForBits(8), 1);

  const W0 = 16;
  const H0 = 16;
  const W1 = 16;
  const H1 = 16;
  const g0Min = Float32Array.from({ length: 16 }, (_, c) => -1.0 + c * 0.05);
  const g0Scale = Float32Array.from({ length: 16 }, (_, c) => 0.02 + c * 0.004);
  const g1Min = Float32Array.from({ length: 8 }, (_, c) => -0.8 + c * 0.07);
  const g1Scale = Float32Array.from({ length: 8 }, (_, c) => 0.03 + c * 0.011);

  for (let bits = 2; bits <= 8; bits++) {
    const qMask = (1 << bits) - 1;
    const mul = mulForBits(bits);
    const g0_q = new Uint8Array(16 * W0 * H0);
    const g1_q = new Uint8Array(8 * W1 * H1);
    for (let i = 0; i < g0_q.length; i++) g0_q[i] = (i * 7 + 3) & qMask;
    for (let i = 0; i < g1_q.length; i++) g1_q[i] = (i * 11 + 5) & qMask;

    const { bytes } = encodeNtcbSection({
      W0, H0, W1, H1,
      bits0: bits,
      bits1: bits,
      outMean: new Float32Array(8),
      outStd: new Float32Array(8).fill(1),
      g0Min, g0Scale, g1Min, g1Scale,
      w0_s: new Float32Array(64).fill(0.01),
      b0: new Float32Array(64),
      w1_s: new Float32Array(64).fill(0.01),
      b1: new Float32Array(64),
      w2_s: new Float32Array(16).fill(0.01),
      b2: new Float32Array(16),
      w0_q: new Int8Array(64 * 56),
      w1_q: new Int8Array(64 * 64),
      w2_q: new Int8Array(16 * 64),
      g0_q,
      g1_q,
    });

    const dec = decodeNtcbSection(bytes);
    const u = dec.uNtcF32;

    // Verify every single G1 texel expands to q * mul AND dequantizes identically to q * g1Scale + g1Min!
    for (let grp = 0; grp < 2; grp++) {
      for (let px = 0; px < W1 * H1; px++) {
        for (let ch = 0; ch < 4; ch++) {
          const c = grp * 4 + ch;
          const q = g1_q[c * W1 * H1 + px];
          const actualByte = dec.g1Rgba[(grp * W1 * H1 + px) * 4 + ch];
          assert.equal(actualByte, q * mul, `bits=${bits} c=${c} px=${px}: expected byte ${q * mul}, got ${actualByte}`);
          const gpuVal = Math.fround(Math.fround(actualByte / 255.0) * u[32 + c] + u[40 + c]);
          const refVal = Math.fround(q * dec.g1Scale[c] + dec.g1Min[c]);
          assert.ok(
            Math.abs(gpuVal - refVal) <= 1e-6,
            `bits=${bits} c=${c} q=${q}: gpuVal=${gpuVal} != refVal=${refVal}`,
          );
        }
      }
    }

    // Verify G0 expansion + dequant parity as well
    for (let c = 0; c < 16; c++) {
      const grp = c >> 2;
      const ch = c & 3;
      const q = g0_q[c * W0 * H0];
      const actualByte = dec.g0Rgba[(grp * W0 * H0) * 4 + ch];
      assert.equal(actualByte, q * mul);
      const gpuVal = Math.fround(Math.fround(actualByte / 255.0) * u[0 + c] + u[16 + c]);
      const refVal = Math.fround(q * dec.g0Scale[c] + dec.g0Min[c]);
      assert.ok(Math.abs(gpuVal - refVal) <= 1e-6, `G0 bits=${bits} c=${c}: ${gpuVal} != ${refVal}`);
    }
  }
});

test('v7.1 Wave 7 (2.1): NTCB RAW_GRIDS (0x10) & LZ4_GRIDS (0x20) bit-exact parity with rANS32 + bounds hardening', () => {
  // 1. Standalone LZ4 block encode/decode round-trip (empty, tiny, repetitive, random)
  for (const raw of [
    new Uint8Array(0),
    Uint8Array.from([42]),
    new Uint8Array(4096).fill(0x55),
    Uint8Array.from({ length: 8192 }, (_, i) => ((i * 73 + (i >> 5) * 19) & 0xff)),
    Uint8Array.from({ length: 1024 }, (_, i) => (i < 512 ? 0xaa : ((i * 37) & 0xff))),
  ]) {
    const enc = lz4BlockEncode(raw);
    const dec = lz4BlockDecode(enc, raw.byteLength);
    assert.deepEqual(dec, raw);
  }
  // Adversarial LZ4 stream rejections
  assertFormatError(() => lz4BlockDecode(new Uint8Array(0), 16), /INVALID_LZ4_STREAM/, 'lz4 empty');
  assertFormatError(() => lz4BlockDecode(Uint8Array.from([0x10, 0x41]), 4096), /INVALID_LZ4_STREAM/, 'lz4 expansion bomb');
  assertFormatError(() => lz4BlockDecode(Uint8Array.from([0x20, 0x41]), 2), /INVALID_LZ4_STREAM/, 'lz4 truncated literal');
  assertFormatError(() => lz4BlockDecode(Uint8Array.from([0x10, 0x41, 0x00, 0x00]), 5), /INVALID_LZ4_STREAM/, 'lz4 zero offset');
  assertFormatError(() => lz4BlockDecode(Uint8Array.from([0x10, 0x41, 0x05, 0x00]), 5), /INVALID_LZ4_STREAM/, 'lz4 OOB offset');
  assertFormatError(() => lz4BlockDecode(Uint8Array.from([0x11, 0x41, 0x01, 0x00]), 4), /INVALID_LZ4_STREAM/, 'lz4 match overrun');

  // 2. Bit-exact NTCB parity across rANS32, RAW_GRIDS, and LZ4_GRIDS
  const W0 = 32, H0 = 32, W1 = 16, H1 = 16;
  const g0_q = Uint8Array.from({ length: 16 * W0 * H0 }, (_, i) => (i * 7 + (i >> 4)) & 15);
  const g1_q = Uint8Array.from({ length: 8 * W1 * H1 }, (_, i) => (i * 5 + (i >> 3)) & 31);
  const baseNtcb = {
    W0, H0, W1, H1, bits0: 4, bits1: 5,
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
    g0_q,
    g1_q,
  };
  const decRans = decodeNtcbSection(encodeNtcbSection({ ...baseNtcb, gridCodec: 'rans' }).bytes);
  const rawEnc = encodeNtcbSection({ ...baseNtcb, gridCodec: 'raw' }).bytes;
  const lz4Enc = encodeNtcbSection({ ...baseNtcb, gridCodec: 'lz4' }).bytes;
  const decRaw = decodeNtcbSection(rawEnc);
  const decLz4 = decodeNtcbSection(lz4Enc);

  assert.equal((decRaw.flags & S6K_NTCB_FLAG.RAW_GRIDS) !== 0, true);
  assert.equal((decLz4.flags & S6K_NTCB_FLAG.LZ4_GRIDS) !== 0, true);
  assert.deepEqual(decRaw.g0Rgba, decRans.g0Rgba);
  assert.deepEqual(decRaw.g1Rgba, decRans.g1Rgba);
  assert.deepEqual(decRaw.uNtcF32, decRans.uNtcF32);
  assert.deepEqual(decRaw.pbrWeightsF32, decRans.pbrWeightsF32);
  assert.deepEqual(decLz4.g0Rgba, decRans.g0Rgba);
  assert.deepEqual(decLz4.g1Rgba, decRans.g1Rgba);
  assert.deepEqual(decLz4.uNtcF32, decRans.uNtcF32);
  assert.deepEqual(decLz4.pbrWeightsF32, decRans.pbrWeightsF32);

  // Mutual exclusion (0x10 | 0x20), RAW length mismatch, and corrupt LZ4 stream rejections
  {
    const badBoth = new Uint8Array(rawEnc);
    badBoth[1] |= S6K_NTCB_FLAG.RAW_GRIDS | S6K_NTCB_FLAG.LZ4_GRIDS;
    assertFormatError(() => decodeNtcbSection(badBoth), /INVALID_NTCB_FLAGS/, 'NTCB RAW|LZ4 mutual exclusion');
  }
  {
    // Corrupt G0[0] LZ4 token byte -> INVALID_LZ4_STREAM
    const dv = new DataView(lz4Enc.buffer, lz4Enc.byteOffset, lz4Enc.byteLength);
    // NTCB header for channelMask=0, no alpha/emissive = 20 + 16*2 + 48*2 + 288*2 = 724 B
    const mlpLen = dv.getUint32(724, true);
    const g0PayloadOff = 724 + 4 + mlpLen + 4;
    const badLz4 = new Uint8Array(lz4Enc);
    badLz4[g0PayloadOff] = 0x00; // 0 literals -> impossible match offset at op==0 -> guaranteed INVALID_LZ4_STREAM
    assertFormatError(() => decodeNtcbSection(badLz4), /INVALID_LZ4_STREAM/, 'NTCB LZ4 corrupt stream');
  }
});

test('v7.1 Wave 7 (2.2): Optional MESO FourCC section (RAW + LZ4) round-trip and strict validation', () => {
  const rgba64 = Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => (128 + ((i * 7 + (i >> 6)) & 31) - 16) & 0xff);
  const core = createDefaultCorePreset(71);

  for (const [label, payloadCodec] of [['RAW', S6K_MESO_CODEC.RAW], ['LZ4', S6K_MESO_CODEC.LZ4]]) {
    const bin = encodeS6k({
      slug: `meso_${label.toLowerCase()}`,
      profile: S6K_PROFILE.BLUEPRINT_160K,
      seed: 71,
      coreF32: core,
      extraSections: {
        MESO: {
          mesoTileMm: 30.5,
          mesoNormalRange: 0.5,
          width: 64,
          height: 64,
          payloadCodec,
          rgba: rgba64,
        },
      },
    });
    const dec = decodeS6k(bin);
    assert.ok(dec.sections.MESO, `${label}: MESO section must decode`);
    assert.equal(dec.sections.MESO.mesoTileMm, 30.5);
    assert.equal(dec.sections.MESO.mesoNormalRange, 0.5);
    assert.equal(dec.sections.MESO.width, 64);
    assert.equal(dec.sections.MESO.height, 64);
    assert.equal(dec.sections.MESO.payloadCodec, payloadCodec);
    assert.deepEqual(dec.sections.MESO.rgba, rgba64);
  }

  // Targeted MESO error guards
  assertFormatError(() => decodeMesoSection(new Uint8Array(12)), /TRUNCATED_MESO/, 'MESO < 16 B');
  assertFormatError(
    () => encodeMesoSection({ mesoTileMm: -1, mesoNormalRange: 0.5, width: 16, height: 16, rgba: new Uint8Array(1024) }),
    /INVALID_MESO_HEADER/,
    'MESO negative tileMm',
  );
  assertFormatError(
    () => encodeMesoSection({ mesoTileMm: 25, mesoNormalRange: 1.5, width: 16, height: 16, rgba: new Uint8Array(1024) }),
    /INVALID_MESO_HEADER/,
    'MESO normalRange > 1',
  );
  assertFormatError(
    () => encodeMesoSection({ mesoTileMm: 25, mesoNormalRange: 0.5, width: 48, height: 48, rgba: new Uint8Array(48 * 48 * 4) }),
    /INVALID_MESO_DIMS/,
    'MESO non-pow2 dims',
  );
  const validRawMeso = encodeMesoSection({
    mesoTileMm: 20, mesoNormalRange: 0.4, width: 16, height: 16, payloadCodec: S6K_MESO_CODEC.RAW, rgba: new Uint8Array(1024),
  }).bytes;
  assertFormatError(() => decodeMesoSection(validRawMeso.subarray(0, validRawMeso.length - 4)), /MESO_LENGTH_MISMATCH/, 'MESO RAW truncated');
  {
    const badCodec = new Uint8Array(validRawMeso);
    new DataView(badCodec.buffer).setUint32(12, 99, true);
    assertFormatError(() => decodeMesoSection(badCodec), /INVALID_MESO_HEADER/, 'MESO unsupported codec');
  }
});
