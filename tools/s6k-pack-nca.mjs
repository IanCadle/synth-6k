#!/usr/bin/env node
// Pack trained Synth-6K v5.0 NCAP & v6.0 NTCB/Blueprint weights (*.s6kraw or *_nca.npz) -> universal .s6k binary presets!
// - Zero-Python-subprocess fast path for flat LE binary *.s6kraw v5 (NCAP) & v6 (NTCB + optional sibling fine NCAP) (< 25 ms!)
// - Supports Classic (<= 6 KiB), Ultra (<= 16 KiB), Blueprint (<= 160 KiB), NTC (<= 1.5 MiB), and NTC-4K (<= 4.5 MiB default / --max-kb up to 16 MiB) with lossless CRC32C round-trip!
// - Supports both single-file CLI (`--in foo.s6kraw --out foo.s6k --profile auto|classic|ultra|blueprint|ntc|ntc-4k [--max-bytes N | --max-kb K]`) and batch `--in-dir`.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeS6k, encodeS6k } from '../src/s6k-codec.js';
import {
  BLUEPRINT_MAX_BYTES,
  CLASSIC_MAX_BYTES,
  NTC_MAX_BYTES,
  S6K_CHANNEL_MASK,
  S6K_CODEC_LIMITS,
  S6K_NTCB_FLAG,
  S6K_PROFILE,
  S6K_RAW_MAGIC,
  ULTRA_MAX_BYTES,
  W,
  resolveChannelSlots,
} from '../src/s6k-schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Default cap for True-4K (`presets/ntc-4k`, v6.4 Sharp-4K G1=1536^2 Q2/Q3 + Fine-NCA envelope: 4.5 MiB = 4608 KiB);
// explicit --max-bytes / --max-kb overrides remain supported up to S6K_CODEC_LIMITS.MAX_FILE_BYTES (16 MiB).
export const NTC_4K_MAX_BYTES = 4608 * 1024;

const PY_EXE = process.env.S6K_PYTHON || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

function parseS6kRawV5Buffer(ab, byteOffset, byteLength, label) {
  if (byteLength < 236) {
    throw new Error(`Invalid .s6kraw v5 (${label}): size ${byteLength} B < 236 B header`);
  }
  const dv = new DataView(ab, byteOffset, byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== S6K_RAW_MAGIC) {
    throw new Error(`Invalid .s6kraw v5 magic in ${label}: 0x${magic.toString(16)}`);
  }
  const version = dv.getUint16(4, true);
  if (version !== 5) {
    throw new Error(`Expected .s6kraw version 5 in ${label}, got ${version}`);
  }

  const H = dv.getUint16(6, true);
  const L = dv.getUint8(8);
  const weightBits = dv.getUint8(9);
  const channelMask = dv.getUint8(10);
  const rawFlags = dv.getUint8(11);
  const levelSteps = new Uint8Array(ab, byteOffset + 12, 8);

  const tb_s = dv.getFloat32(20, true);
  const ns_s = dv.getFloat32(24, true);
  const alphaCutoff = dv.getFloat32(28, true);
  const alphaSlope = dv.getFloat32(32, true);
  const alphaCoverage0 = dv.getFloat32(36, true);
  const emissiveIntensity = dv.getFloat32(40, true);

  const harmonicK = new Int8Array(ab, byteOffset + 44, 12);
  const harmonicAmpU8 = new Uint8Array(ab, byteOffset + 56, 6);
  const harmonicPhiU8 = new Uint8Array(ab, byteOffset + 64, 6);

  const readF32 = (rel, n) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = dv.getFloat32(rel + i * 4, true);
    return out;
  };
  const anchorGain = readF32(72, 8);
  const outMean = readF32(104, 8);
  const outStd = readF32(136, 8);
  const extMean = readF32(168, 4);
  const extStd = readF32(184, 4);
  const emissiveRamp = readF32(200, 9);

  const expectedBytes = 236 + (H + 16 + L) * 4 + H * 64 + 16 * H + L * H + H + L * 16;
  if (byteLength < expectedBytes) {
    throw new Error(`Truncated .s6kraw v5 (${label}): ${byteLength} B < expected ${expectedBytes} B (H=${H}, L=${L})`);
  }

  let rel = 236;
  const takeF32 = (n) => { const a = readF32(rel, n); rel += n * 4; return a; };
  const takeI8  = (n) => { const a = new Int8Array(ab, byteOffset + rel, n); rel += n; return a; };
  const takeU8  = (n) => { const a = new Uint8Array(ab, byteOffset + rel, n); rel += n; return a; };

  const w1_s = takeF32(H);
  const w2_s = takeF32(16);
  const e_s  = takeF32(L);
  const w1_q = takeI8(H * 64);
  const w2_q = takeI8(16 * H);
  const e_q  = takeI8(L * H);
  const tb_q = takeI8(H);
  const ns_q = takeU8(L * 16);

  const slots = resolveChannelSlots(channelMask);
  const hasAlphaMeta = Boolean((rawFlags & 2) || (channelMask & S6K_CHANNEL_MASK.OPACITY));
  const hasEmissiveHdr = Boolean((rawFlags & 4) || (channelMask & (S6K_CHANNEL_MASK.EMISSIVE_RAMP | S6K_CHANNEL_MASK.EMISSIVE_RGB)));

  return {
    kind: 'ncap',
    isV5: true,
    version: 5,
    hiddenH: H,
    numLevels: L,
    weightBits,
    channelMask,
    levelSteps,
    harmonicK,
    harmonicAmpU8,
    harmonicPhiU8,
    anchorGain,
    outMean,
    outStd,
    extMean,
    extStd,
    ...(hasAlphaMeta ? { alphaCutoff, alphaSlope, alphaCoverage0 } : null),
    ...(hasEmissiveHdr ? { emissiveIntensity, emissiveRamp } : null),
    w1_q, w1_s, w2_q, w2_s, e_q, e_s, tb_q, tb_s, ns_q, ns_s,
    _slots: slots,
  };
}

/**
 * Fast zero-subprocess reader for Synth-6K v6.0 flat LE binary `.s6kraw` (`version = 6`):
 *   256-byte header:
 *     [0..3]    u32 magic = 0x57523653 ("S6RW")
 *     [4..5]    u16 version = 6
 *     [6]       u8  profile (2=BLUEPRINT_160K, 3=NTC_1536K)
 *     [7]       u8  flags (bit0=borderClamp, bit1=hasFineNca, bit2=hasAlphaMeta, bit3=hasEmissiveHdr)
 *     [8]       u8  channelMask (0x00..0x3F)
 *     [9]       u8  bitsPacked (bits0 | (bits1 << 4))
 *     [10..17]  4x u16 W0, H0, W1, H1
 *     [18..21]  4x u8  C0(16), C1(8), H_mlp(64), numHidden(2)
 *     [22..23]  u16 reserved = 0
 *     [24..43]  5x f32 maxResidual, alphaCutoff, alphaSlope, alphaCoverage0, emissiveIntensity
 *     [44..175] f32 outMean[8], outStd[8], extMean[4], extStd[4], emissiveRamp[9]
 *     [176..179] u32 fineNcaByteLen
 *     [180..255] reserved = 0
 *   [256..]:
 *     g0Min[16], g0Scale[16], g1Min[8], g1Scale[8], w0_s[64], b0[64], w1_s[64], b1[64], w2_s[16], b2[16] (f32)
 *     w0_q[64*56], w1_q[64*64], w2_q[16*64] (i8)
 *     g0_q[16*H0*W0], g1_q[8*H1*W1] (u8)
 *     [if fineNcaByteLen > 0] appended v5 "S6RW" fine-NCA blob
 */
function parseS6kRawV6Buffer(ab, byteOffset, byteLength, label) {
  if (byteLength < 256) {
    throw new Error(`Invalid .s6kraw v6 (${label}): size ${byteLength} B < 256 B header`);
  }
  const dv = new DataView(ab, byteOffset, byteLength);
  const profile = dv.getUint8(6);
  const flags = dv.getUint8(7);
  const channelMask = dv.getUint8(8);
  const bitsPacked = dv.getUint8(9);
  const bits0 = bitsPacked & 0x0f;
  const bits1 = (bitsPacked >>> 4) & 0x0f;
  const W0 = dv.getUint16(10, true);
  const H0 = dv.getUint16(12, true);
  const W1 = dv.getUint16(14, true);
  const H1 = dv.getUint16(16, true);
  const C0 = dv.getUint8(18);
  const C1 = dv.getUint8(19);
  const H_mlp = dv.getUint8(20);
  const numHidden = dv.getUint8(21);

  const maxResidual = dv.getFloat32(24, true);
  const alphaCutoff = dv.getFloat32(28, true);
  const alphaSlope = dv.getFloat32(32, true);
  const alphaCoverage0 = dv.getFloat32(36, true);
  const emissiveIntensity = dv.getFloat32(40, true);

  const readF32 = (rel, n) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = dv.getFloat32(rel + i * 4, true);
    return out;
  };
  const outMean = readF32(44, 8);
  const outStd = readF32(76, 8);
  const extMean = readF32(108, 4);
  const extStd = readF32(124, 4);
  const emissiveRamp = readF32(140, 9);
  const fineNcaByteLen = dv.getUint32(176, true);

  const f32Words = 16 * 2 + 8 * 2 + 64 * 4 + 16 * 2; // 336 floats = 1,344 B
  const mlpQBytes = 64 * 56 + 64 * 64 + 16 * 64;     // 8,704 B
  const g0Bytes = C0 * H0 * W0;
  const g1Bytes = C1 * H1 * W1;
  const expectedBytes = 256 + f32Words * 4 + mlpQBytes + g0Bytes + g1Bytes + fineNcaByteLen;
  if (byteLength < expectedBytes) {
    throw new Error(`Truncated .s6kraw v6 (${label}): ${byteLength} B < expected ${expectedBytes} B`);
  }

  let rel = 256;
  const takeF32 = (n) => { const a = readF32(rel, n); rel += n * 4; return a; };
  const takeI8  = (n) => { const a = new Int8Array(ab, byteOffset + rel, n); rel += n; return a; };
  const takeU8  = (n) => { const a = new Uint8Array(ab, byteOffset + rel, n); rel += n; return a; };

  const g0Min = takeF32(16);
  const g0Scale = takeF32(16);
  const g1Min = takeF32(8);
  const g1Scale = takeF32(8);
  const w0_s = takeF32(64);
  const b0 = takeF32(64);
  const w1_s = takeF32(64);
  const b1 = takeF32(64);
  const w2_s = takeF32(16);
  const b2 = takeF32(16);

  const w0_q = takeI8(64 * 56);
  const w1_q = takeI8(64 * 64);
  const w2_q = takeI8(16 * 64);
  const g0_q = takeU8(g0Bytes);
  const g1_q = takeU8(g1Bytes);

  let fineNcap = null;
  if (fineNcaByteLen > 0) {
    fineNcap = parseS6kRawV5Buffer(ab, byteOffset + rel, fineNcaByteLen, `${label}:fineNca`);
  }

  const hasAlphaMeta = Boolean((flags & S6K_NTCB_FLAG.ALPHA_META) || (channelMask & S6K_CHANNEL_MASK.OPACITY));
  const hasEmissiveHdr = Boolean((flags & S6K_NTCB_FLAG.EMISSIVE_HDR) || (channelMask & (S6K_CHANNEL_MASK.EMISSIVE_RAMP | S6K_CHANNEL_MASK.EMISSIVE_RGB)));

  return {
    kind: 'ntcb',
    version: 6,
    profile,
    ntcb: {
      flags: flags | (fineNcap ? S6K_NTCB_FLAG.HAS_FINE_NCA : 0),
      borderClamp: (flags & S6K_NTCB_FLAG.BORDER_CLAMP) !== 0,
      hasFineNca: Boolean(fineNcap),
      channelMask,
      W0, H0, C0, bits0,
      W1, H1, C1, bits1,
      H_mlp, numHidden,
      maxResidual,
      outMean, outStd, extMean, extStd,
      ...(hasAlphaMeta ? { alphaCutoff, alphaSlope, alphaCoverage0 } : null),
      ...(hasEmissiveHdr ? { emissiveIntensity, emissiveRamp } : null),
      g0Min, g0Scale, g1Min, g1Scale,
      w0_s, b0, w1_s, b1, w2_s, b2,
      w0_q, w1_q, w2_q,
      g0_q, g1_q,
    },
    fineNcap,
  };
}

export function loadS6kRaw(rawPath) {
  const buf = readFileSync(rawPath);
  if (buf.byteLength < 12) {
    throw new Error(`Invalid .s6kraw (${rawPath}): size ${buf.byteLength} B`);
  }
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const dv = new DataView(ab);
  const magic = dv.getUint32(0, true);
  if (magic !== S6K_RAW_MAGIC) {
    throw new Error(`Invalid .s6kraw magic in ${rawPath}: 0x${magic.toString(16)} (expected 0x${S6K_RAW_MAGIC.toString(16)})`);
  }
  const version = dv.getUint16(4, true);
  if (version === 5) return parseS6kRawV5Buffer(ab, 0, ab.byteLength, rawPath);
  if (version === 6) return parseS6kRawV6Buffer(ab, 0, ab.byteLength, rawPath);
  throw new Error(`Unsupported .s6kraw version ${version} in ${rawPath}`);
}

function loadNpzViaPython(npzPath) {
  const pyCode = `
import sys, json, base64, numpy as np
z = np.load(sys.argv[1])
out = {}
for k in z.files:
    a = z[k]
    if a.size <= 32 and a.dtype in (np.int32, np.int8, np.uint8, np.float32, np.float64):
        out[k] = a.tolist()
    else:
        out[k] = {"dtype": str(a.dtype), "shape": list(a.shape), "b64": base64.b64encode(np.ascontiguousarray(a).tobytes()).decode("ascii")}
print(json.dumps(out))
`;
  const res = spawnSync(PY_EXE, ['-c', pyCode, npzPath], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`Failed to read ${npzPath}:\n${res.stderr || res.stdout}`);
  const raw = JSON.parse(res.stdout);
  const unpack = (v) => {
    if (Array.isArray(v)) return v;
    const buf = Buffer.from(v.b64, 'base64');
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    if (v.dtype === 'int8') return new Int8Array(ab);
    if (v.dtype === 'uint8') return new Uint8Array(ab);
    if (v.dtype === 'float32') return new Float32Array(ab);
    if (v.dtype === 'int32') return new Int32Array(ab);
    throw new Error(`Unsupported dtype ${v.dtype}`);
  };
  const isV5 = raw.channelMask !== undefined || raw.harmonicK !== undefined || (raw.weightBits?.[0] === 8);
  return {
    kind: 'ncap',
    isV5,
    hiddenH: raw.hiddenH[0],
    numLevels: raw.numLevels[0],
    weightBits: raw.weightBits ? raw.weightBits[0] : 6,
    auxType: raw.auxType ? raw.auxType[0] : 0,
    auxMean: raw.auxMean ? raw.auxMean[0] : 0,
    auxStd: raw.auxStd ? raw.auxStd[0] : 0,
    ...(raw.channelMask !== undefined ? { channelMask: raw.channelMask[0] } : null),
    ...(raw.extMean ? { extMean: raw.extMean } : null),
    ...(raw.extStd ? { extStd: raw.extStd } : null),
    ...(raw.harmonicK ? { harmonicK: raw.harmonicK, harmonicAmpU8: raw.harmonicAmpU8, harmonicPhiU8: raw.harmonicPhiU8 } : null),
    ...(raw.alphaCutoff ? { alphaCutoff: raw.alphaCutoff[0], alphaSlope: raw.alphaSlope?.[0] ?? 2.5, alphaCoverage0: raw.alphaCoverage0?.[0] ?? 1.0 } : null),
    ...(raw.emissiveIntensity ? { emissiveIntensity: raw.emissiveIntensity[0], emissiveRamp: raw.emissiveRamp } : null),
    levelSteps: raw.levelSteps,
    phaseFreq: raw.phaseFreq ?? [0, 0, 0, 0],
    anchorGain: raw.anchorGain ?? [0, 0, 0, 0, 0, 0, 0, 0],
    outMean: raw.outMean,
    outStd: raw.outStd,
    w1_q: unpack(raw.w1_q),
    w1_s: unpack(raw.w1_s),
    w2_q: unpack(raw.w2_q),
    w2_s: unpack(raw.w2_s),
    e_q: unpack(raw.e_q),
    e_s: unpack(raw.e_s),
    tb_q: unpack(raw.tb_q),
    tb_s: raw.tb_s[0],
    ns_q: unpack(raw.ns_q),
    ns_s: raw.ns_s[0],
  };
}

function requantizeSigned(qArr, sArr, rows, cols, targetBits) {
  const qMax = (1 << (targetBits - 1)) - 1;
  const qOut = new Int8Array(rows * cols);
  const sOut = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    const scIn = sArr[r];
    let maxAbs = 1e-5;
    for (let c = 0; c < cols; c++) {
      const v = Math.abs(qArr[r * cols + c] * scIn);
      if (v > maxAbs) maxAbs = v;
    }
    const scOut = maxAbs / qMax;
    sOut[r] = scOut;
    for (let c = 0; c < cols; c++) {
      const v = (qArr[r * cols + c] * scIn) / scOut;
      qOut[r * cols + c] = Math.max(-qMax, Math.min(qMax, Math.round(v)));
    }
  }
  return { qOut, sOut };
}

function srgbToLin(c) {
  const v = Math.max(0, Math.min(1, c));
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function buildCompactMetaCore(meta, seed, profile) {
  const core = new Float32Array(2176);
  core[W.MAGIC_VER] = 6002.0;
  core[W.PROFILE] = profile;
  core[W.SEED] = seed;
  core[W.PHYS_SIZE_M] = 1.0;
  core[W.HEIGHT_AMP] = 0.08;
  core[W.SLOPE_SCALE] = 0.35;
  core[W.CAVITY_BETA] = 0.75;

  const Y = meta.outMean[0], Co = meta.outMean[1], Cg = meta.outMean[2], rgh = meta.outMean[3];
  const t = Y - 0.5 * Cg;
  const g = t + Cg;
  const b = t - 0.5 * Co;
  const r = b + Co;
  core[W.MEAN_ALB + 0] = srgbToLin(r);
  core[W.MEAN_ALB + 1] = srgbToLin(g);
  core[W.MEAN_ALB + 2] = srgbToLin(b);
  core[W.MEAN_RGH] = Math.max(0.045, Math.min(0.98, rgh));

  const chMask = meta.channelMask ?? (meta.auxType === 1 ? S6K_CHANNEL_MASK.METALLIC : 0);
  if (chMask & S6K_CHANNEL_MASK.METALLIC) {
    const metMean = meta.extMean ? meta.extMean[0] : (meta.auxMean || 0);
    core[W.METAL_BASE] = Math.max(0, Math.min(1, metMean));
  }

  core[W.LIVE_MOSS_KC + 0] = 2.6;
  core[W.LIVE_MOSS_KC + 1] = 1.1;
  core[W.LIVE_MOSS_KC + 2] = 3.2;
  core[W.LIVE_MOSS_SC + 0] = 0.9;
  core[W.LIVE_MOSS_SC + 1] = 1.3;
  core[W.LIVE_MOSS_SC + 2] = 0.7;
  core[W.LIVE_WEAR_RGH] = -0.22;
  core[W.LIVE_WEAR_ALB] = 0.14;
  return core;
}

function slugSeed(slug) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 60000) + 101;
}

function validateMaxBytesOverride(maxBytesOverride) {
  if (maxBytesOverride === null || maxBytesOverride === undefined) return null;
  if (!Number.isInteger(maxBytesOverride) || maxBytesOverride <= 0 || maxBytesOverride > S6K_CODEC_LIMITS.MAX_FILE_BYTES) {
    throw new RangeError(
      `Invalid maxBytes override (${maxBytesOverride}): must be a positive integer <= ${S6K_CODEC_LIMITS.MAX_FILE_BYTES} B (16 MiB container limit)`,
    );
  }
  return maxBytesOverride;
}

function resolveProfileSpec(profileName, loaded, maxBytesOverride = null) {
  let name = profileName;
  if (name === 'auto') {
    if (loaded.kind === 'ntcb') {
      name = loaded.profile === S6K_PROFILE.BLUEPRINT_160K ? 'blueprint' : 'ntc';
    } else {
      name = (loaded.hiddenH > 64 || loaded.weightBits >= 8) ? 'ultra' : 'classic';
    }
  }
  let spec;
  if (name === 'blueprint') spec = { name, profile: S6K_PROFILE.BLUEPRINT_160K, maxBytes: BLUEPRINT_MAX_BYTES };
  else if (name === 'ntc-4k') spec = { name, profile: S6K_PROFILE.NTC_1536K, maxBytes: NTC_4K_MAX_BYTES };
  else if (name === 'ntc') spec = { name, profile: S6K_PROFILE.NTC_1536K, maxBytes: NTC_MAX_BYTES };
  else if (name === 'ultra') spec = { name, profile: S6K_PROFILE.ULTRA_16K, maxBytes: ULTRA_MAX_BYTES };
  else spec = { name: 'classic', profile: S6K_PROFILE.CLASSIC_6K, maxBytes: CLASSIC_MAX_BYTES };

  const validated = validateMaxBytesOverride(maxBytesOverride);
  if (validated !== null) spec.maxBytes = validated;
  return spec;
}

export function packSingleNcaFile(inPath, outPath, { slug = null, profileName = 'auto', maxBytes = null, quiet = false } = {}) {
  const t0 = performance.now();
  const isRaw = inPath.endsWith('.s6kraw');
  const loaded = isRaw ? loadS6kRaw(inPath) : loadNpzViaPython(inPath);

  const baseName = path.basename(inPath).replace(/(_nca|_ntc|_bp)?\.(s6kraw|npz)$/, '');
  const resolvedSlug = slug || baseName;
  const spec = resolveProfileSpec(profileName, loaded, maxBytes);
  const seed = slugSeed(resolvedSlug);

  if (loaded.kind === 'ntcb') {
    const { ntcb, fineNcap } = loaded;
    const coreF32 = buildCompactMetaCore(ntcb, seed, spec.profile);
    const extraSections = { NTCB: ntcb };
    if (fineNcap) extraSections.NCAP = fineNcap;

    const bin = encodeS6k({
      slug: resolvedSlug,
      profile: spec.profile,
      seed,
      coreF32,
      extraSections,
      useAbac: true,
    });

    if (bin.byteLength > spec.maxBytes) {
      throw new Error(`${resolvedSlug}.s6k (${bin.byteLength} B) exceeded ${spec.name} cap (${spec.maxBytes} B)!`);
    }

    const tDec0 = performance.now();
    const dec = decodeS6k(bin);
    const decodeMs = +(performance.now() - tDec0).toFixed(2);
    const dNtcb = dec.sections?.NTCB;
    if (!dNtcb || dNtcb.W0 !== ntcb.W0 || dNtcb.W1 !== ntcb.W1 || dNtcb.channelMask !== (ntcb.channelMask & 0x3f)) {
      throw new Error(`Round-trip NTCB decode verification failed for ${resolvedSlug}`);
    }

    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, bin);
    const packMs = +(performance.now() - t0).toFixed(2);

    if (!quiet) {
      const bb = dNtcb.byteBreakdown;
      const ncapStat = dec.sectionStats.find((s) => s.name === 'NCAP');
      const fineStr = ncapStat ? `, fineNCA=${ncapStat.encodedBytes} B` : '';
      console.log(
        `[PACK-V6] ${resolvedSlug.padEnd(20)} ${String(bin.byteLength).padStart(7)} B (${(bin.byteLength / 1024).toFixed(1).padStart(6)} KiB / ${(spec.maxBytes / 1024).toFixed(0)} KiB | G0=${dNtcb.W0}x${dNtcb.H0} Q${dNtcb.bits0}=${bb.g0Bytes} B, G1=${dNtcb.W1}x${dNtcb.H1} Q${dNtcb.bits1}=${bb.g1Bytes} B, MLP=${bb.mlpBytes} B${fineStr}, mask=0x${dNtcb.channelMask.toString(16).padStart(2, '0')}, clamp=${dNtcb.borderClamp ? 1 : 0}, pack=${packMs} ms, dec=${decodeMs} ms)`,
      );
    }
    return { bytes: bin.byteLength, maxBytes: spec.maxBytes, profile: spec.name, packMs, decodeMs, decoded: dec };
  }

  // Tier 1 NCAP path (Classic <= 6 KiB, Ultra <= 16 KiB)
  let ncap = loaded;
  const coreF32 = buildCompactMetaCore(ncap, seed, spec.profile);
  let bin = encodeS6k({
    slug: resolvedSlug,
    profile: spec.profile,
    seed,
    coreF32,
    extraSections: { NCAP: ncap },
    useAbac: true,
  });

  while (bin.byteLength > spec.maxBytes && ncap.weightBits > 6) {
    const nextBits = ncap.weightBits - 1;
    const r1 = requantizeSigned(ncap.w1_q, ncap.w1_s, ncap.hiddenH, 64, nextBits);
    const r2 = requantizeSigned(ncap.w2_q, ncap.w2_s, 16, ncap.hiddenH, nextBits);
    ncap = { ...ncap, weightBits: nextBits, w1_q: r1.qOut, w1_s: r1.sOut, w2_q: r2.qOut, w2_s: r2.sOut };
    bin = encodeS6k({
      slug: resolvedSlug,
      profile: spec.profile,
      seed,
      coreF32,
      extraSections: { NCAP: ncap },
      useAbac: true,
    });
  }

  if (bin.byteLength > spec.maxBytes) {
    throw new Error(`${resolvedSlug}.s6k (${bin.byteLength} B) exceeded ${spec.name} cap (${spec.maxBytes} B)!`);
  }

  const dec = decodeS6k(bin);
  const dNcap = dec.sections?.NCAP;
  if (!dNcap || dNcap.hiddenH !== ncap.hiddenH || dNcap.numLevels !== ncap.numLevels) {
    throw new Error(`Round-trip decode verification failed for ${resolvedSlug}`);
  }
  if (ncap.channelMask !== undefined && dNcap.channelMask !== (ncap.channelMask & 0x3f)) {
    throw new Error(`Round-trip channelMask mismatch for ${resolvedSlug}: got 0x${dNcap.channelMask.toString(16)}`);
  }

  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, bin);
  const packMs = +(performance.now() - t0).toFixed(2);

  if (!quiet) {
    const coreStat = dec.sectionStats.find((s) => s.name === 'CORE');
    const ncapStat = dec.sectionStats.find((s) => s.name === 'NCAP');
    const activeK = dNcap.harmonics.filter((h) => h.amp > 0 && (h.kx !== 0 || h.ky !== 0)).length;
    console.log(
      `[PACK] ${resolvedSlug.padEnd(20)} ${String(bin.byteLength).padStart(5)} B (CORE=${coreStat.encodedBytes} B, NCAP=${ncapStat.encodedBytes} B, L=${dNcap.numLevels}, H=${dNcap.hiddenH}, Q${dNcap.weightBits}, mask=0x${dNcap.channelMask.toString(16).padStart(2, '0')}, K=${activeK}, ${packMs} ms)`,
    );
  }
  return { bytes: bin.byteLength, maxBytes: spec.maxBytes, profile: spec.name, packMs, decoded: dec };
}

function main() {
  const args = process.argv.slice(2);
  let inFile = null;
  let outFile = null;
  let slug = null;
  let inDir = path.join(ROOT, 'presets', 'nca-raw');
  let outDir = path.join(ROOT, 'presets', 'classic');
  let profileName = 'auto';
  let maxBytes = null;
  let only = null;
  let quiet = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--in' && args[i + 1]) inFile = path.resolve(args[++i]);
    else if (args[i] === '--out' && args[i + 1]) outFile = path.resolve(args[++i]);
    else if (args[i] === '--slug' && args[i + 1]) slug = args[++i];
    else if (args[i] === '--in-dir' && args[i + 1]) inDir = path.resolve(args[++i]);
    else if (args[i] === '--out-dir' && args[i + 1]) outDir = path.resolve(args[++i]);
    else if (args[i] === '--profile' && args[i + 1]) profileName = args[++i];
    else if (args[i] === '--max-bytes' && args[i + 1]) {
      const rawVal = Number(args[++i]);
      maxBytes = validateMaxBytesOverride(Number.isFinite(rawVal) ? Math.round(rawVal) : NaN);
    } else if (args[i] === '--max-kb' && args[i + 1]) {
      const rawKb = Number(args[++i]);
      maxBytes = validateMaxBytesOverride(Number.isFinite(rawKb) ? Math.round(rawKb * 1024) : NaN);
    } else if (args[i] === '--only' && args[i + 1]) only = new Set(args[++i].split(',').map((s) => s.trim()));
    else if (args[i] === '--quiet') quiet = true;
  }

  if (inFile) {
    const resolvedOut = outFile || inFile.replace(/(_nca|_ntc|_bp)?\.(s6kraw|npz)$/, '.s6k');
    packSingleNcaFile(inFile, resolvedOut, { slug, profileName, maxBytes, quiet });
    return;
  }

  mkdirSync(outDir, { recursive: true });
  const entries = readdirSync(inDir).sort();
  const bySlug = new Map();
  for (const f of entries) {
    if (f.endsWith('.s6kraw')) {
      const s = f.replace(/(_nca|_ntc|_bp)?\.s6kraw$/, '');
      bySlug.set(s, path.join(inDir, f));
    } else if (f.endsWith('_nca.npz')) {
      const s = f.replace(/_nca\.npz$/, '');
      if (!bySlug.has(s)) bySlug.set(s, path.join(inDir, f));
    }
  }

  let totalBytes = 0;
  let maxFile = 0;
  let count = 0;
  let capBytes = CLASSIC_MAX_BYTES;
  if (profileName === 'ultra') capBytes = ULTRA_MAX_BYTES;
  else if (profileName === 'blueprint') capBytes = BLUEPRINT_MAX_BYTES;
  else if (profileName === 'ntc-4k') capBytes = NTC_4K_MAX_BYTES;
  else if (profileName === 'ntc') capBytes = NTC_MAX_BYTES;
  if (maxBytes !== null) capBytes = maxBytes;

  for (const [s, filePath] of [...bySlug.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (only && !only.has(s)) continue;
    const res = packSingleNcaFile(filePath, path.join(outDir, `${s}.s6k`), { slug: s, profileName, maxBytes, quiet });
    totalBytes += res.bytes;
    maxFile = Math.max(maxFile, res.bytes);
    capBytes = res.maxBytes;
    count++;
  }
  console.log(`\nPacked ${count} Synth-6K (${profileName}) presets -> avg ${(totalBytes / Math.max(count, 1)).toFixed(0)} B, max ${maxFile} B / ${capBytes} B cap.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
