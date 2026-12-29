#!/usr/bin/env node
// Synth-6K v7.0 Native Codec Parity Fixture Exporter (tools/export-native-codec-fixtures.mjs)
// Exports gitignored binary test corpora to native/build/fixtures/ (or --out-dir):
//   1. presets_corpus.bin: All 143 git-tracked .s6k presets + 4 synthetic .s6k fixtures
//      covering HARM, ATOM, MPDE, and OT3P (RAW_F32, F16_DELTA_TRANSPOSE, ABAC32_F16),
//      each paired with its Version-1 padding-free canonical little-endian decode dump
//      (binary64 harmonic metadata, binary32 GPU weights/latents, micro-detail params).
//   2. fuzz_corpus.bin (v2 compact): Base tier blobs + compact mutation recipes (~2.8 MiB total
//      instead of 1.4 GiB!) reproducing the exact 4,000 seeded valid-CRC32C fuzz cases from
//      test/codec-fuzz.test.mjs + 20 targeted container/NCAP/NTCB/rANS attack cases, each
//      tagged with expected accept/reject and exact JS S6kFormatError.code.

import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  S6kFormatError,
  crc32c,
  decodeS6k,
  encodeS6k,
} from '../src/s6k-codec.js';
import {
  inferMicroDetailParams,
  packMicroDetailUniform,
} from '../src/s6k-micro-detail.js';
import {
  S6K_CODEC,
  S6K_FOURCC,
  S6K_MESO_CODEC,
  S6K_NTCB_FLAG,
  S6K_PROFILE,
  createDefaultCorePreset,
} from '../src/s6k-schema.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FOURCC_BY_NAME = S6K_FOURCC;

class BinaryWriter {
  constructor(initialCap = 4096) {
    this.buf = Buffer.allocUnsafe(initialCap);
    this.len = 0;
  }

  ensure(extra) {
    if (this.len + extra <= this.buf.length) return;
    let next = this.buf.length;
    while (next < this.len + extra) next *= 2;
    const grown = Buffer.allocUnsafe(next);
    this.buf.copy(grown, 0, 0, this.len);
    this.buf = grown;
  }

  u8(v) { this.ensure(1); this.buf.writeUInt8(v & 0xff, this.len); this.len += 1; }
  i8(v) { this.ensure(1); this.buf.writeInt8(v, this.len); this.len += 1; }
  u16(v) { this.ensure(2); this.buf.writeUInt16LE(v & 0xffff, this.len); this.len += 2; }
  u32(v) { this.ensure(4); this.buf.writeUInt32LE(v >>> 0, this.len); this.len += 4; }
  f32(v) { this.ensure(4); this.buf.writeFloatLE(v, this.len); this.len += 4; }
  f64(v) { this.ensure(8); this.buf.writeDoubleLE(v, this.len); this.len += 8; }

  bytes(u8Arr) {
    const n = u8Arr.byteLength;
    this.ensure(n);
    Buffer.from(u8Arr.buffer, u8Arr.byteOffset, n).copy(this.buf, this.len);
    this.len += n;
  }

  f32Array(arr, count = arr.length) {
    for (let i = 0; i < count; i++) this.f32(arr[i]);
  }

  str(s) {
    const b = Buffer.from(String(s), 'utf8');
    this.u32(b.length);
    this.bytes(b);
  }

  finish() {
    return this.buf.subarray(0, this.len);
  }
}

function writeSlots(w, slots) {
  w.u8(slots.channelMask);
  w.u8(slots.extCount);
  w.i8(slots.metallicSlot);
  w.i8(slots.thicknessSlot);
  w.i8(slots.opacitySlot);
  w.i8(slots.emissiveSlot);
  w.u8(slots.emissiveMode);
  w.i8(slots.anisoSlot);
}

/**
 * Version-2 padding-free canonical little-endian decode dump (includes v7.1 MESO).
 * Matches native/tests/test_codec.c::dump_preset_canonical_v2() byte-for-byte.
 */
function buildCanonicalDumpV2(rawBytes, decoded) {
  const w = new BinaryWriter(16384);
  const [majorStr, minorStr] = String(decoded.version).split('.');
  const major = Number(majorStr) | 0;
  const minor = Number(minorStr) | 0;

  w.u32(0x444B3653); // "S6KD"
  w.u32(2);          // version 2

  w.u32(decoded.magic);
  w.u16(major);
  w.u16(minor);
  w.u16(decoded.profile);
  w.u16(decoded.flags);
  w.u32(decoded.totalBytes);
  w.u32(decoded.crc32c);
  w.u32(decoded.seed);
  w.u16(decoded.nativeResLog2);
  w.u16(decoded.haloPx);
  w.u16(decoded.coreWords);
  w.f32(decoded.physSizeM);
  w.f32(decoded.heightScaleM);

  let slen = 0;
  while (slen < 24 && rawBytes[0x28 + slen] !== 0) slen++;
  w.u8(slen);
  w.bytes(rawBytes.subarray(0x28, 0x28 + slen));

  w.f32Array(decoded.coreF32, 2176);

  const ncap = decoded.sections.NCAP ?? null;
  w.u8(ncap ? 1 : 0);
  if (ncap) {
    w.u8(ncap.isV5 ? 1 : 0);
    w.u16(ncap.hiddenH);
    w.u8(ncap.numLevels);
    w.u8(ncap.flags);
    w.u8(ncap.weightBits);
    w.u8(ncap.channelMask);
    w.u8(ncap.auxType);
    writeSlots(w, ncap.slots);
    w.f32(ncap.auxMean);
    w.f32(ncap.auxStd);
    w.f32Array(ncap.extMean, 4);
    w.f32Array(ncap.extStd, 4);
    w.bytes(ncap.levelSteps);
    for (let i = 0; i < 4; i++) w.i8(ncap.phaseFreq[i]);
    for (let i = 0; i < 6; i++) {
      const h = ncap.harmonics[i];
      w.i8(h.kx);
      w.i8(h.ky);
      w.u8(h.ampU8);
      w.u8(h.phiU8);
      w.f64(h.amp);
      w.f64(h.phi);
    }
    w.f32Array(ncap.anchorGain, 8);
    w.f32Array(ncap.outMean, 8);
    w.f32Array(ncap.outStd, 8);
    w.f32(ncap.alphaCutoff);
    w.f32(ncap.alphaSlope);
    w.f32(ncap.alphaCoverage0);
    w.f32(ncap.emissiveIntensity);
    w.f32Array(ncap.emissiveRamp, 9);
    w.u32(ncap.gpuWeightsF32.length);
    w.f32Array(ncap.gpuWeightsF32);
  }

  const ntcb = decoded.sections.NTCB ?? null;
  w.u8(ntcb ? 1 : 0);
  if (ntcb) {
    w.u8(ntcb.version);
    w.u8(ntcb.flags);
    w.u8(ntcb.borderClamp ? 1 : 0);
    w.u8(ntcb.hasFineNca ? 1 : 0);
    w.u8(ntcb.channelMask);
    w.u8(ntcb.auxType);
    writeSlots(w, ntcb.slots);
    w.f32(ntcb.auxMean);
    w.f32(ntcb.auxStd);
    w.u16(ntcb.W0);
    w.u16(ntcb.H0);
    w.u8(ntcb.C0);
    w.u8(ntcb.bits0);
    w.u16(ntcb.W1);
    w.u16(ntcb.H1);
    w.u8(ntcb.C1);
    w.u8(ntcb.bits1);
    w.u8(ntcb.H_mlp);
    w.u8(ntcb.numHidden);
    w.f32(ntcb.maxResidual);
    w.f32Array(ntcb.outMean, 8);
    w.f32Array(ntcb.outStd, 8);
    w.f32Array(ntcb.extMean, 4);
    w.f32Array(ntcb.extStd, 4);
    w.f32(ntcb.alphaCutoff);
    w.f32(ntcb.alphaSlope);
    w.f32(ntcb.alphaCoverage0);
    w.f32(ntcb.emissiveIntensity);
    w.f32Array(ntcb.emissiveRamp, 9);
    w.f32Array(ntcb.g0Min, 16);
    w.f32Array(ntcb.g0Scale, 16);
    w.f32Array(ntcb.g1Min, 8);
    w.f32Array(ntcb.g1Scale, 8);
    w.u32(ntcb.g0Rgba.byteLength);
    w.bytes(ntcb.g0Rgba);
    w.u32(ntcb.g1Rgba.byteLength);
    w.bytes(ntcb.g1Rgba);
    w.u32(ntcb.uNtcF32.length);
    w.f32Array(ntcb.uNtcF32);
    w.u32(ntcb.pbrWeightsF32.length);
    w.f32Array(ntcb.pbrWeightsF32);
    w.u32(ntcb.byteBreakdown.mlpBytes);
    w.u32(ntcb.byteBreakdown.g0Bytes);
    w.u32(ntcb.byteBreakdown.g1Bytes);
    w.u32(ntcb.byteBreakdown.totalBytes);
  }

  const meso = decoded.sections.MESO ?? null;
  w.u8(meso ? 1 : 0);
  if (meso) {
    w.f32(meso.mesoTileMm);
    w.f32(meso.mesoNormalRange);
    w.u16(meso.width);
    w.u16(meso.height);
    w.u32(meso.payloadCodec);
    w.u32(meso.rgba.byteLength);
    w.bytes(meso.rgba);
    w.u32(meso.encodedBytes);
  }

  const floatStats = decoded.sectionStats.filter(
    (s) => s.name !== 'CORE' && s.name !== 'NCAP' && s.name !== 'NTCB' && s.name !== 'MESO',
  );
  w.u32(floatStats.length);
  for (const st of floatStats) {
    const fourcc = FOURCC_BY_NAME[st.name] ?? Number.parseInt(st.name, 16);
    const arr = decoded.sections[st.name];
    w.u32(fourcc);
    w.u16(st.codec);
    w.u16(st.words);
    w.u32(st.encodedBytes);
    w.f32Array(arr, st.words);
  }

  const md = inferMicroDetailParams(decoded);
  const mdUni = packMicroDetailUniform(md);
  w.u32(md.mode);
  w.f32Array(mdUni, 8);

  return w.finish();
}

function listTrackedPresets() {
  const out = execSync('git ls-files "presets/*.s6k" "presets/**/*.s6k"', {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.endsWith('.s6k'))
    .sort((a, b) => a.localeCompare(b));
}

function buildRawF32Container({ slug, seed, coreF32, extraName, extraFourcc, extraF32 }) {
  const secs = [
    { fourcc: S6K_FOURCC.CORE, codec: S6K_CODEC.RAW_F32, words: coreF32.length, bytes: new Uint8Array(coreF32.buffer, coreF32.byteOffset, coreF32.byteLength) },
    { fourcc: extraFourcc, codec: S6K_CODEC.RAW_F32, words: extraF32.length, bytes: new Uint8Array(extraF32.buffer, extraF32.byteOffset, extraF32.byteLength) },
  ];
  const headerBytes = 64;
  const dirBytes = secs.length * 16;
  const totalBytes = headerBytes + dirBytes + secs[0].bytes.byteLength + secs[1].bytes.byteLength;
  const buf = new ArrayBuffer(totalBytes);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  dv.setUint32(0x00, 0x324B3653, true);
  dv.setUint16(0x04, 2, true);
  dv.setUint16(0x06, 0, true);
  dv.setUint16(0x08, S6K_PROFILE.ULTRA_16K, true);
  dv.setUint16(0x0a, 0, true);
  dv.setUint32(0x0c, totalBytes, true);
  dv.setUint32(0x10, 0, true);
  dv.setUint32(0x14, seed >>> 0, true);
  dv.setUint16(0x18, 12, true);
  dv.setUint16(0x1a, 64, true);
  dv.setUint16(0x1c, secs.length, true);
  dv.setUint16(0x1e, coreF32.length, true);
  dv.setFloat32(0x20, 1.0, true);
  dv.setFloat32(0x24, 0.08, true);
  const sb = new TextEncoder().encode(`${slug}_${extraName}`.slice(0, 23));
  u8.set(sb, 0x28);

  let off = headerBytes + dirBytes;
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    const d = headerBytes + i * 16;
    dv.setUint32(d + 0, s.fourcc, true);
    dv.setUint16(d + 4, s.codec, true);
    dv.setUint16(d + 6, s.words, true);
    dv.setUint32(d + 8, off, true);
    dv.setUint32(d + 12, s.bytes.byteLength, true);
    u8.set(s.bytes, off);
    off += s.bytes.byteLength;
  }
  dv.setUint32(0x10, crc32c(u8, 0x14, totalBytes), true);
  return u8;
}

function buildSyntheticNtcbPayload(gridCodec) {
  const W0 = 32, H0 = 32, W1 = 16, H1 = 16;
  const bits0 = 4, bits1 = 5;
  const g0_q = new Uint8Array(16 * W0 * H0);
  for (let c = 0; c < 16; c++) {
    for (let i = 0; i < W0 * H0; i++) {
      g0_q[c * W0 * H0 + i] = ((i * 7 + c * 3 + (i >> 5)) & 15);
    }
  }
  const g1_q = new Uint8Array(8 * W1 * H1);
  for (let c = 0; c < 8; c++) {
    for (let i = 0; i < W1 * H1; i++) {
      g1_q[c * W1 * H1 + i] = ((i * 5 + c * 9) & 31);
    }
  }
  const fillI8 = (n, bias) => {
    const a = new Int8Array(n);
    for (let i = 0; i < n; i++) a[i] = ((i * 13 + bias) % 21) - 10;
    return a;
  };
  const fillF32 = (n, base, step) => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = base + (i % 7) * step;
    return a;
  };
  return {
    W0, H0, W1, H1, bits0, bits1,
    channelMask: 0,
    maxResidual: 0.25,
    gridCodec,
    outMean: fillF32(8, 0.5, 0.02),
    outStd: fillF32(8, 0.15, 0.01),
    g0Min: fillF32(16, -0.5, 0.05),
    g0Scale: fillF32(16, 0.05, 0.005),
    g1Min: fillF32(8, -0.4, 0.04),
    g1Scale: fillF32(8, 0.03, 0.004),
    w0_s: fillF32(64, 0.02, 0.002),
    b0: fillF32(64, -0.05, 0.01),
    w1_s: fillF32(64, 0.02, 0.002),
    b1: fillF32(64, 0.01, 0.005),
    w2_s: fillF32(16, 0.03, 0.003),
    b2: fillF32(16, 0.0, 0.01),
    w0_q: fillI8(64 * 56, 3),
    w1_q: fillI8(64 * 64, 7),
    w2_q: fillI8(16 * 64, 11),
    g0_q,
    g1_q,
  };
}

function buildSyntheticMesoRgba(w, h, seed) {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      rgba[o + 0] = (128 + ((x * 3 + y * 5 + seed) & 31) - 16) & 0xff;
      rgba[o + 1] = (128 + (((x >> 2) * 7 + seed) & 15) - 8) & 0xff;
      rgba[o + 2] = (128 + ((x ^ y) & 15) - 8) & 0xff;
      rgba[o + 3] = (128 + (((x + y) >> 1) & 15) - 8) & 0xff;
    }
  }
  return rgba;
}

function buildSyntheticOptionalSectionFixtures() {
  const mkSeq = (n, scale, offset) => {
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = Math.sin(i * 0.17 + offset) * scale;
    return f;
  };
  const core0 = createDefaultCorePreset(7001);
  const core1 = createDefaultCorePreset(7002);
  core1[2143] = 0.18; // low meanRoughness -> tests GLAZE AUTO micro-detail fallback on CORE-only
  const core2 = createDefaultCorePreset(7003);
  const core3 = createDefaultCorePreset(7004);
  const core4 = createDefaultCorePreset(7005);
  const core5 = createDefaultCorePreset(7006);
  const core6 = createDefaultCorePreset(7007);
  const core7 = createDefaultCorePreset(7008);

  return [
    {
      name: 'synthetic/harm_abac.s6k',
      bytes: encodeS6k({
        slug: 'synth_harm_abac',
        profile: S6K_PROFILE.ULTRA_16K,
        seed: 7001,
        coreF32: core0,
        extraSections: { HARM: mkSeq(48 * 8, 1.5, 0.3) },
        useAbac: true,
      }),
    },
    {
      name: 'synthetic/atom_f16.s6k',
      bytes: encodeS6k({
        slug: 'synth_atom_f16',
        profile: S6K_PROFILE.ULTRA_16K,
        seed: 7002,
        coreF32: core1,
        extraSections: { ATOM: mkSeq(72 * 12, 0.75, 1.1) },
        useAbac: false,
      }),
    },
    {
      name: 'synthetic/mpde_raw_f32.s6k',
      bytes: buildRawF32Container({
        slug: 'synth',
        seed: 7003,
        coreF32: core2,
        extraName: 'mpde_raw',
        extraFourcc: S6K_FOURCC.MPDE,
        extraF32: mkSeq(256, 2.25, 2.7),
      }),
    },
    {
      name: 'synthetic/ot3p_multi_abac.s6k',
      bytes: encodeS6k({
        slug: 'synth_ot3p_multi',
        profile: S6K_PROFILE.ULTRA_16K,
        seed: 7004,
        coreF32: core3,
        extraSections: {
          HARM: mkSeq(16 * 8, 0.5, 0.1),
          ATOM: mkSeq(12 * 12, 0.4, 0.5),
          MPDE: mkSeq(64, 0.9, 0.9),
          OT3P: mkSeq(49 + 7 * 64, 0.85, 1.7),
        },
        useAbac: true,
      }),
    },
    {
      name: 'synthetic/ntcb_raw_grids.s6k',
      bytes: encodeS6k({
        slug: 'synth_ntcb_raw',
        profile: S6K_PROFILE.BLUEPRINT_160K,
        seed: 7005,
        coreF32: core4,
        extraSections: { NTCB: buildSyntheticNtcbPayload('raw') },
      }),
    },
    {
      name: 'synthetic/ntcb_lz4_grids.s6k',
      bytes: encodeS6k({
        slug: 'synth_ntcb_lz4',
        profile: S6K_PROFILE.BLUEPRINT_160K,
        seed: 7006,
        coreF32: core5,
        extraSections: { NTCB: buildSyntheticNtcbPayload('lz4') },
      }),
    },
    {
      name: 'synthetic/meso_raw.s6k',
      bytes: encodeS6k({
        slug: 'synth_meso_raw',
        profile: S6K_PROFILE.BLUEPRINT_160K,
        seed: 7007,
        coreF32: core6,
        extraSections: {
          MESO: {
            mesoTileMm: 35.0,
            mesoNormalRange: 0.45,
            width: 64,
            height: 64,
            payloadCodec: S6K_MESO_CODEC.RAW,
            rgba: buildSyntheticMesoRgba(64, 64, 17),
          },
        },
      }),
    },
    {
      name: 'synthetic/meso_lz4.s6k',
      bytes: encodeS6k({
        slug: 'synth_meso_lz4',
        profile: S6K_PROFILE.BLUEPRINT_160K,
        seed: 7008,
        coreF32: core7,
        extraSections: {
          MESO: {
            mesoTileMm: 22.5,
            mesoNormalRange: 0.65,
            width: 128,
            height: 128,
            payloadCodec: S6K_MESO_CODEC.LZ4,
            rgba: buildSyntheticMesoRgba(128, 128, 41),
          },
        },
      }),
    },
  ];
}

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
  if (files.length === 0) throw new Error(`No .s6k presets found in presets/${subDir}`);
  return new Uint8Array(readFileSync(path.join(dir, files[0])));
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

function buildTargetedCases(baseBuffers) {
  const cases = [];
  const pushRaw = (label, bytes) => cases.push({ label, kind: 0, bytes });
  const pushDelta = (label, baseIdx, targetLen, patches, extraBytes, rewriteHeaderSize, rewriteCrc, verifyBytes) => {
    cases.push({ label, kind: 1, baseIdx, targetLen, patches, extraBytes, rewriteHeaderSize, rewriteCrc, bytes: verifyBytes });
  };

  pushRaw('empty', new Uint8Array(0));
  pushRaw('trunc63', new Uint8Array(63));

  const validCore = encodeS6k({
    slug: 'codec_unit',
    profile: S6K_PROFILE.CLASSIC_6K,
    seed: 101,
    coreF32: createDefaultCorePreset(101),
  });
  const coreDir = findSectionDir(validCore, S6K_FOURCC.CORE);

  { const m = new Uint8Array(validCore); m[0] ^= 1; pushRaw('bad_magic', m); }
  { const m = new Uint8Array(validCore); new DataView(m.buffer).setUint16(0x04, 3, true); pushRaw('bad_major', m); }
  { const m = new Uint8Array(validCore); new DataView(m.buffer).setUint16(0x08, 9, true); pushRaw('bad_profile', m); }
  { const m = new Uint8Array(validCore); new DataView(m.buffer).setUint32(0x0c, m.byteLength + 1, true); pushRaw('size_mismatch', m); }
  { const m = new Uint8Array(validCore); m[m.byteLength - 1] ^= 0xff; pushRaw('crc_mismatch', m); }
  { const m = new Uint8Array(validCore); new DataView(m.buffer).setUint16(0x1c, 0, true); fixCrcOnly(m); pushRaw('sec_count_0', m); }
  { const m = new Uint8Array(validCore); new DataView(m.buffer).setUint16(0x1c, 17, true); fixCrcOnly(m); pushRaw('sec_count_17', m); }
  {
    const m = new Uint8Array(72);
    m.set(validCore.subarray(0, 64), 0);
    new DataView(m.buffer).setUint16(0x1c, 16, true);
    fixHeaderCrcAndSize(m);
    pushRaw('trunc_dir', m);
  }
  { const m = new Uint8Array(validCore); new DataView(m.buffer).setUint16(0x1e, 100, true); fixCrcOnly(m); pushRaw('bad_core_words', m); }
  { const m = new Uint8Array(validCore); new DataView(m.buffer).setUint16(0x18, 99, true); fixCrcOnly(m); pushRaw('bad_log2', m); }
  { const m = new Uint8Array(validCore); new DataView(m.buffer).setUint16(0x1a, 4096, true); fixCrcOnly(m); pushRaw('bad_halo', m); }
  { const m = new Uint8Array(validCore); new DataView(m.buffer).setFloat32(0x20, Number.NaN, true); fixCrcOnly(m); pushRaw('nan_phys', m); }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint32(coreDir.dirOff + 8, 0xfffffff0, true);
    new DataView(m.buffer).setUint32(coreDir.dirOff + 12, 0x100, true);
    fixCrcOnly(m);
    pushRaw('u32_wrap_oob', m);
  }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint16(coreDir.dirOff + 4, 99, true);
    fixCrcOnly(m);
    pushRaw('bad_codec', m);
  }
  {
    const m = new Uint8Array(validCore);
    new DataView(m.buffer).setUint32(coreDir.dirOff, S6K_FOURCC.HARM, true);
    fixCrcOnly(m);
    pushRaw('missing_core', m);
  }
  {
    const m = new Uint8Array(validCore.byteLength + 16);
    m.set(validCore.subarray(0, 80), 0);
    m.set(validCore.subarray(64, 80), 80);
    m.set(validCore.subarray(80), 96);
    const dv = new DataView(m.buffer);
    dv.setUint16(0x1c, 2, true);
    dv.setUint32(64 + 8, 96, true);
    dv.setUint32(80 + 8, 96, true);
    fixHeaderCrcAndSize(m);
    pushRaw('dup_core', m);
  }

  // Targeted NTCB DoS attacks encoded compactly as deltas against base[3] (NTC) and base[2] (Blueprint)
  const bpPreset = baseBuffers[2];
  const ntcPreset = baseBuffers[3];
  const bpDir = findSectionDir(bpPreset, S6K_FOURCC.NTCB);
  const ntcDir = findSectionDir(ntcPreset, S6K_FOURCC.NTCB);
  {
    const m = new Uint8Array(ntcPreset);
    const off = ntcDir.offset + 9;
    m[off] ^= 0x80;
    fixCrcOnly(m);
    pushDelta('ntcb_dos_w1_33280', 3, m.byteLength, [[off, m[off]]], new Uint8Array(0), 0, 1, m);
  }
  {
    const m = new Uint8Array(bpPreset);
    const dv = new DataView(m.buffer);
    dv.setUint16(bpDir.offset + 4, 2048, true);
    dv.setUint16(bpDir.offset + 6, 2048, true);
    fixCrcOnly(m);
    const o = bpDir.offset + 4;
    pushDelta('ntcb_dos_shannon_2048', 2, m.byteLength, [
      [o + 0, m[o + 0]], [o + 1, m[o + 1]], [o + 2, m[o + 2]], [o + 3, m[o + 3]],
    ], new Uint8Array(0), 0, 1, m);
  }

  // Targeted v7.1 NTCB RAW/LZ4 & MESO attack cases
  const synthRawNtcb = encodeS6k({
    slug: 'atk_ntcb_raw',
    profile: S6K_PROFILE.BLUEPRINT_160K,
    seed: 901,
    coreF32: createDefaultCorePreset(901),
    extraSections: { NTCB: buildSyntheticNtcbPayload('raw') },
  });
  const synthLz4Ntcb = encodeS6k({
    slug: 'atk_ntcb_lz4',
    profile: S6K_PROFILE.BLUEPRINT_160K,
    seed: 902,
    coreF32: createDefaultCorePreset(902),
    extraSections: { NTCB: buildSyntheticNtcbPayload('lz4') },
  });
  const synthMesoRaw = encodeS6k({
    slug: 'atk_meso_raw',
    profile: S6K_PROFILE.BLUEPRINT_160K,
    seed: 903,
    coreF32: createDefaultCorePreset(903),
    extraSections: {
      MESO: {
        mesoTileMm: 25.0,
        mesoNormalRange: 0.5,
        width: 16,
        height: 16,
        payloadCodec: S6K_MESO_CODEC.RAW,
        rgba: buildSyntheticMesoRgba(16, 16, 3),
      },
    },
  });
  const synthMesoLz4 = encodeS6k({
    slug: 'atk_meso_lz4',
    profile: S6K_PROFILE.BLUEPRINT_160K,
    seed: 904,
    coreF32: createDefaultCorePreset(904),
    extraSections: {
      MESO: {
        mesoTileMm: 25.0,
        mesoNormalRange: 0.5,
        width: 32,
        height: 32,
        payloadCodec: S6K_MESO_CODEC.LZ4,
        rgba: buildSyntheticMesoRgba(32, 32, 9),
      },
    },
  });

  const rawNtcbDir = findSectionDir(synthRawNtcb, S6K_FOURCC.NTCB);
  {
    const m = new Uint8Array(synthRawNtcb);
    m[rawNtcbDir.offset + 1] |= S6K_NTCB_FLAG.RAW_GRIDS | S6K_NTCB_FLAG.LZ4_GRIDS;
    fixCrcOnly(m);
    pushRaw('ntcb_raw_and_lz4_both', m);
  }
  const lz4NtcbDir = findSectionDir(synthLz4Ntcb, S6K_FOURCC.NTCB);
  {
    const m = new Uint8Array(synthLz4Ntcb);
    // Corrupt first token byte of G0[0] LZ4 payload to 0x00 (0 literals -> impossible match at op==0)
    const mlpLen = new DataView(m.buffer, m.byteOffset + lz4NtcbDir.offset).getUint32(724, true);
    const g0FirstByte = lz4NtcbDir.offset + 724 + 4 + mlpLen + 4;
    m[g0FirstByte] = 0x00;
    fixCrcOnly(m);
    pushRaw('ntcb_lz4_corrupt_token', m);
  }
  const mesoRawDir = findSectionDir(synthMesoRaw, S6K_FOURCC.MESO);
  {
    const m = new Uint8Array(synthMesoRaw);
    new DataView(m.buffer).setUint32(mesoRawDir.dirOff + 12, 8, true);
    fixCrcOnly(m);
    pushRaw('meso_truncated_hdr', m);
  }
  {
    const m = new Uint8Array(synthMesoRaw);
    new DataView(m.buffer).setFloat32(mesoRawDir.offset + 0, -5.0, true);
    fixCrcOnly(m);
    pushRaw('meso_neg_tile_mm', m);
  }
  {
    const m = new Uint8Array(synthMesoRaw);
    new DataView(m.buffer).setFloat32(mesoRawDir.offset + 4, Number.NaN, true);
    fixCrcOnly(m);
    pushRaw('meso_nan_normal_range', m);
  }
  {
    const m = new Uint8Array(synthMesoRaw);
    new DataView(m.buffer).setUint16(mesoRawDir.offset + 8, 48, true);
    fixCrcOnly(m);
    pushRaw('meso_non_pow2_dim', m);
  }
  {
    const m = new Uint8Array(synthMesoRaw);
    new DataView(m.buffer).setUint32(mesoRawDir.offset + 12, 99, true);
    fixCrcOnly(m);
    pushRaw('meso_bad_payload_codec', m);
  }
  {
    const m = new Uint8Array(synthMesoRaw);
    new DataView(m.buffer).setUint32(mesoRawDir.dirOff + 12, mesoRawDir.length - 4, true);
    fixCrcOnly(m);
    pushRaw('meso_raw_len_mismatch', m);
  }
  {
    const m = new Uint8Array(synthMesoRaw);
    new DataView(m.buffer).setUint16(mesoRawDir.dirOff + 6, 1, true);
    fixCrcOnly(m);
    pushRaw('meso_nonzero_words', m);
  }
  {
    const m = new Uint8Array(synthMesoRaw);
    new DataView(m.buffer).setUint32(mesoRawDir.dirOff, S6K_FOURCC.HARM, true);
    fixCrcOnly(m);
    pushRaw('meso_codec_wrong_fourcc', m);
  }
  const mesoLz4Dir = findSectionDir(synthMesoLz4, S6K_FOURCC.MESO);
  {
    const m = new Uint8Array(synthMesoLz4);
    m[mesoLz4Dir.offset + 16] = 0xff; // huge literal len -> INVALID_LZ4_STREAM
    fixCrcOnly(m);
    pushRaw('meso_lz4_corrupt_token', m);
  }

  return cases;
}

function buildSeededFuzzCases(tiers) {
  const CASES_PER_TIER = 1000;
  const allCases = [];

  for (let tIdx = 0; tIdx < tiers.length; tIdx++) {
    const tier = tiers[tIdx];
    const orig = tier.buf;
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
    for (let iter = 0; iter < CASES_PER_TIER; iter++) {
      const strategy = iter % 10;
      let mutated;
      const patches = [];
      let extraBytes = new Uint8Array(0);
      let rewriteHeaderSize = 0;

      if (strategy === 9) {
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
          extraBytes = new Uint8Array(extra);
          for (let k = 0; k < extra; k++) {
            const b = rng() & 0xff;
            mutated[orig.byteLength + k] = b;
            extraBytes[k] = b;
          }
        }
        fixHeaderCrcAndSize(mutated);
        rewriteHeaderSize = 1;
      } else {
        mutated = new Uint8Array(orig);
        const nFlips = 1 + (rng() % 3);
        for (let k = 0; k < nFlips; k++) {
          let idx;
          if (strategy < 4) {
            idx = 0x14 + (rng() % Math.max(1, dirEnd - 0x14));
          } else if (strategy < 7) {
            const [lo, hi] = hotRanges[rng() % hotRanges.length];
            idx = lo + (rng() % Math.max(1, hi - lo));
          } else {
            idx = 0x14 + (rng() % Math.max(1, mutated.byteLength - 0x14));
          }
          mutated[idx] = (mutated[idx] ^ (1 + (rng() % 255))) & 0xff;
          patches.push([idx, mutated[idx]]);
        }
        fixCrcOnly(mutated);
      }

      allCases.push({
        label: `${tier.name}#${iter}`,
        kind: 1,
        baseIdx: tIdx,
        targetLen: mutated.byteLength,
        patches,
        extraBytes,
        rewriteHeaderSize,
        rewriteCrc: 1,
        bytes: mutated,
      });
    }
  }
  return allCases;
}

function main() {
  const args = process.argv.slice(2);
  let outDir = path.join(ROOT, 'native', 'build', 'fixtures');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out-dir' && args[i + 1]) outDir = path.resolve(args[++i]);
  }
  mkdirSync(outDir, { recursive: true });

  // 1. Export all 143 git-tracked presets + 4 synthetic optional-section fixtures
  const tracked = listTrackedPresets();
  const synthetics = buildSyntheticOptionalSectionFixtures();
  const presetWriter = new BinaryWriter(64 * 1024 * 1024);
  presetWriter.u32(0x50433653); // "S6CP"
  presetWriter.u32(1);          // corpus version 1
  presetWriter.u32(tracked.length + synthetics.length);

  for (const rel of tracked) {
    const raw = new Uint8Array(readFileSync(path.join(ROOT, rel)));
    const dec = decodeS6k(raw);
    const dump = buildCanonicalDumpV2(raw, dec);
    presetWriter.str(rel);
    presetWriter.u32(raw.byteLength);
    presetWriter.bytes(raw);
    presetWriter.u32(dump.byteLength);
    presetWriter.bytes(dump);
  }
  for (const syn of synthetics) {
    const dec = decodeS6k(syn.bytes);
    const dump = buildCanonicalDumpV2(syn.bytes, dec);
    presetWriter.str(syn.name);
    presetWriter.u32(syn.bytes.byteLength);
    presetWriter.bytes(syn.bytes);
    presetWriter.u32(dump.byteLength);
    presetWriter.bytes(dump);
  }

  const presetsPath = path.join(outDir, 'presets_corpus.bin');
  const presetsBuf = presetWriter.finish();
  writeFileSync(presetsPath, presetsBuf);

  // 2. Export compact v2 fuzz_corpus.bin (4 base presets + delta recipes -> ~2 MiB total!)
  const tiers = [
    { name: 'Classic',   buf: loadFirstPreset('classic', 'basalt_rock.s6k'),   seed: 0x56A10001 },
    { name: 'Ultra',     buf: loadFirstPreset('ultra', 'chainlink_fence.s6k'), seed: 0x56A10002 },
    { name: 'Blueprint', buf: loadFirstPreset('blueprint', 'red_brick.s6k'),   seed: 0x56A10003 },
    { name: 'NTC',       buf: loadFirstPreset('ntc', 'red_brick.s6k'),         seed: 0x56A10004 },
  ];
  const baseBuffers = tiers.map((t) => t.buf);
  const targeted = buildTargetedCases(baseBuffers);
  const fuzz = buildSeededFuzzCases(tiers);
  const allFuzz = [...targeted, ...fuzz];

  const fuzzWriter = new BinaryWriter(4 * 1024 * 1024);
  fuzzWriter.u32(0x46433653); // "S6CF"
  fuzzWriter.u32(2);          // version 2 (base blobs + delta recipes)
  fuzzWriter.u32(baseBuffers.length);
  for (const b of baseBuffers) {
    fuzzWriter.u32(b.byteLength);
    fuzzWriter.bytes(b);
  }
  fuzzWriter.u32(allFuzz.length);

  let okCount = 0;
  let rejectCount = 0;
  const codeCounts = new Map();
  for (const c of allFuzz) {
    let ok = 1;
    let code = 'OK';
    try {
      decodeS6k(c.bytes);
      okCount++;
    } catch (err) {
      if (!(err instanceof S6kFormatError)) {
        throw new Error(`Unexpected non-S6kFormatError on ${c.label}: ${err}`);
      }
      ok = 0;
      code = err.code;
      rejectCount++;
      codeCounts.set(code, (codeCounts.get(code) || 0) + 1);
    }
    fuzzWriter.str(c.label);
    fuzzWriter.u8(ok);
    fuzzWriter.str(code);
    fuzzWriter.u8(c.kind);
    if (c.kind === 0) {
      fuzzWriter.u32(c.bytes.byteLength);
      fuzzWriter.bytes(c.bytes);
    } else {
      fuzzWriter.u8(c.baseIdx);
      fuzzWriter.u32(c.targetLen);
      fuzzWriter.u8(c.rewriteHeaderSize);
      fuzzWriter.u8(c.rewriteCrc);
      fuzzWriter.u16(c.patches.length);
      for (const [off, val] of c.patches) {
        fuzzWriter.u32(off);
        fuzzWriter.u8(val);
      }
      fuzzWriter.u16(c.extraBytes.byteLength);
      if (c.extraBytes.byteLength > 0) fuzzWriter.bytes(c.extraBytes);
    }
  }

  const fuzzPath = path.join(outDir, 'fuzz_corpus.bin');
  const fuzzBuf = fuzzWriter.finish();
  writeFileSync(fuzzPath, fuzzBuf);

  console.log(JSON.stringify({
    outDir,
    trackedPresets: tracked.length,
    syntheticPresets: synthetics.length,
    presetsCorpusMiB: +(presetsBuf.byteLength / 1048576).toFixed(2),
    targetedAttackCases: targeted.length,
    seededFuzzCases: fuzz.length,
    totalFuzzCases: allFuzz.length,
    fuzzAccepted: okCount,
    fuzzRejected: rejectCount,
    distinctRejectCodes: codeCounts.size,
    fuzzCorpusMiB: +(fuzzBuf.byteLength / 1048576).toFixed(2),
  }, null, 2));
}

main();
