#!/usr/bin/env node
// Synth-6K v2 Universal Closed-Form Offline Extractor CLI (tools/s6k-pack.mjs)
// - Strictly reads LEFT HALF (x < W/2) of every CC0 4K PBR scan; right half x >= W/2 is untouched!
// - Zero ML frameworks (pure Node 22 + NumPy + live RTX 3060 Dawn WebGPU calibration)
// - Emits BOTH Classic (.s6k <= 6,144 B) and Ultra (.s6k <= 16,384 B) universal presets for all materials!

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createDawnDevice } from '../src/dawn-device.js';
import { Synth6kBaker } from '../src/s6k-baker.js';
import { decodeS6k, encodeS6k } from '../src/s6k-codec.js';
import { GpuResourceLedger } from '../src/s6k-ledger.js';
import { CLASSIC_MAX_BYTES, S6K_PROFILE, ULTRA_MAX_BYTES, W, createDefaultCorePreset } from '../src/s6k-schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BENCH_DIR = path.join(ROOT, 'datasets', 'pbr-bench');
const OUT_CLASSIC = path.join(ROOT, 'presets', 'classic');
const OUT_ULTRA = path.join(ROOT, 'presets', 'ultra');

function createPyWorker() {
  const proc = spawn('python', [path.join(__dirname, 's6k-extract-worker.py')], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const rl = readline.createInterface({ input: proc.stdout });
  const queue = [];
  rl.on('line', (line) => {
    const next = queue.shift();
    if (!next) return;
    try {
      const msg = JSON.parse(line);
      if (msg.ok) next.resolve(msg.res);
      else next.reject(new Error(`${msg.error}\n${msg.trace || ''}`));
    } catch (e) {
      next.reject(e);
    }
  });
  return {
    call(req) {
      return new Promise((resolve, reject) => {
        queue.push({ resolve, reject });
        proc.stdin.write(JSON.stringify(req) + '\n');
      });
    },
    close() {
      try { proc.stdin.write(JSON.stringify({ op: 'quit' }) + '\n'); } catch {}
      proc.kill();
    },
  };
}

function hashSlugSeed(slug) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 60000) + 101;
}

function populateCoreFromAnalysis(an, seed) {
  const p = createDefaultCorePreset(seed);
  p[W.SEED] = seed;
  p[W.CAVITY_BETA] = 0.75;
  p[W.SLOPE_SCALE] = an.slopeScale;
  p[W.HEIGHT_AMP] = 0.08;
  p[W.HEIGHT_PX_SCALE] = 0.25;
  p[W.AO_RADIUS_PX] = 36.0;
  p[W.PDE_STEPS] = 6.0;
  p[W.DTCWT_J] = 3.0;
  p[W.OT_ENABLED] = 0.0; // Enabled after Pass B FOBI-OT

  // Base substrate OKLab + Roughness + Chroma axis
  p.set(an.meanLab, W.BASE_LAB);
  p[W.BASE_RGH] = an.meanRough;
  p[W.CHROMA_COS] = an.chromaAxis[0];
  p[W.CHROMA_SIN] = an.chromaAxis[1];
  p.set(an.meanAlb, W.MEAN_ALB);
  p[W.MEAN_RGH] = an.meanRough;
  p[W.STD_ALB] = an.stdAlb;
  p[W.STD_RGH] = an.stdRough;
  p[W.METAL_BASE] = an.metalBase;

  // Exact physical 4K pixel height conversion: s.height * (0.08 * 0.25 * 4096) = s.height * 81.92 px!
  const H_PX_TO_S1 = 1.0 / 81.92;
  const c = an.cellCfg;
  const maxHarmAmp = an.harmonics.reduce((m, h) => Math.max(m, Math.abs(h[4]) * H_PX_TO_S1, Math.abs(h[5])), 0);
  const strongHarm = an.harmonics.length >= 16 && maxHarmAmp > 0.012;
  const hasStruct = c.cellWeight > 0.25 || strongHarm;
  const macroDamp = 1.0 - 0.58 * Math.max(c.cellWeight, strongHarm ? 0.5 : 0.0);
  p[W.MACRO_AMP] = Math.min(0.28, Math.max(0.0005, an.hStdPx * H_PX_TO_S1 * 0.42)) * macroDamp;
  p[W.MACRO_RIDGE_AMP] = Math.min(0.14, an.hStdPx * H_PX_TO_S1 * 0.20) * macroDamp;
  p[W.MACRO_SHELF_AMP] = Math.min(0.08, an.hStdPx * H_PX_TO_S1 * 0.10) * macroDamp;
  p[W.MACRO_L_AMP] = Math.min(0.14, an.stdAlb * 0.55) * macroDamp;
  p[W.MACRO_C_AMP] = Math.min(0.06, an.stdAlb * 0.25) * macroDamp;
  p[W.MACRO_R_AMP] = Math.min(0.14, an.stdRough * 0.55) * macroDamp;

  // Operator 1A: Cellular / Staggered Bond
  p[W.CELL_WEIGHT] = c.cellWeight;
  p.set(c.M_bond, W.CELL_MBOND);
  p[W.CELL_STAG_NUM] = c.stagNum;
  p[W.CELL_STAG_DEN] = c.stagDen;
  p[W.CELL_PARQUET90] = c.parquet90;
  p[W.CELL_JITTER] = c.jitter;
  p[W.CELL_LP_EXP] = c.lpExp;
  p[W.CELL_FACET_AMP] = c.facetAmp;
  p[W.CELL_GROOVE_W] = c.grooveW;
  p[W.CELL_BEVEL_W] = c.bevelW;
  p[W.CELL_GROOVE_DEP] = c.grooveDep;
  p[W.CELL_DOME_AMP] = c.domeAmp;
  p[W.CELL_DOME_GAMMA] = c.domeGamma;
  p[W.CELL_SLIP_AMP] = c.slipAmp;
  p[W.CELL_TILT_AMP] = c.tiltAmp;
  p[W.CELL_UV_JUMP] = c.uvJump;
  p[W.CELL_ALB_JIT] = c.albJit;
  p[W.CELL_RGH_JIT] = c.rghJit;
  p[W.CELL_WARP_AMP] = c.warpAmp;
  p[W.CELL_RAD_VAR] = c.radVar;
  p[W.CELL_ASPECT] = c.aspect;
  p[W.MORTAR_CAV] = c.mortarCav;
  p[W.MORTAR_WET] = c.mortarWet;
  p[W.CELL_PROB1] = 0.30;
  p[W.CELL_PROB2] = 0.72;
  if (c.mortarRGB) {
    p.set(c.mortarRGB, W.MORTAR_RGB);
    p[W.MORTAR_RGH] = c.mortarRgh;
    p.set(c.cellRGB[0], W.CELL_RGB0); p[W.CELL_RGH0] = c.cellRgh[0];
    p.set(c.cellRGB[1], W.CELL_RGB1); p[W.CELL_RGH1] = c.cellRgh[1];
    p.set(c.cellRGB[2], W.CELL_RGB2); p[W.CELL_RGH2] = c.cellRgh[2];
  } else {
    p.set(an.meanAlb, W.MORTAR_RGB); p[W.MORTAR_RGH] = an.meanRough;
    p.set(an.meanAlb, W.CELL_RGB0);  p[W.CELL_RGH0] = an.meanRough;
    p.set(an.meanAlb, W.CELL_RGB1);  p[W.CELL_RGH1] = an.meanRough;
    p.set(an.meanAlb, W.CELL_RGB2);  p[W.CELL_RGH2] = an.meanRough;
  }

  // Operator 1B: Top 16 Harmonics in Core (+ up to 48 in Ultra HARM section)
  const coreHarms = an.harmonics.slice(0, 16);
  for (let k = 0; k < coreHarms.length; k++) {
    const h = coreHarms[k];
    const b = W.HARM_BASE + k * 8;
    p[b + 0] = h[0]; // mx
    p[b + 1] = h[1]; // my
    p[b + 2] = h[2]; // phase
    p[b + 3] = h[3]; // kappa
    p[b + 4] = Math.max(-0.22, Math.min(0.22, h[4] * H_PX_TO_S1));
    p[b + 5] = Math.max(-0.22, Math.min(0.22, h[5]));
    p[b + 6] = Math.max(-0.14, Math.min(0.14, h[6]));
    p[b + 7] = Math.max(-0.22, Math.min(0.22, h[7]));
  }
  const extraHarms = an.harmonics.slice(16, 64);
  const ultraHarmF32 = new Float32Array(extraHarms.length * 8);
  for (let k = 0; k < extraHarms.length; k++) {
    const h = extraHarms[k];
    const b = k * 8;
    ultraHarmF32[b + 0] = h[0];
    ultraHarmF32[b + 1] = h[1];
    ultraHarmF32[b + 2] = h[2];
    ultraHarmF32[b + 3] = h[3];
    ultraHarmF32[b + 4] = Math.max(-0.22, Math.min(0.22, h[4] * H_PX_TO_S1));
    ultraHarmF32[b + 5] = Math.max(-0.22, Math.min(0.22, h[5]));
    ultraHarmF32[b + 6] = Math.max(-0.14, Math.min(0.14, h[6]));
    ultraHarmF32[b + 7] = Math.max(-0.22, Math.min(0.22, h[7]));
  }

  // Operator 1C: 24 Core Bent-Atom Prototypes (+ 72 Ultra)
  for (let i = 0; i < Math.min(24, an.coreAtoms.length); i++) {
    p.set(an.coreAtoms[i], W.ATOM_BASE + i * 12);
  }
  const ultraAtomF32 = new Float32Array(Math.min(72, an.ultraAtoms.length) * 12);
  for (let i = 0; i < Math.min(72, an.ultraAtoms.length); i++) {
    ultraAtomF32.set(an.ultraAtoms[i], i * 12);
  }

  // Operator 1D: Fractures / Raised Veins
  const f = an.fracCfg;
  p[W.FRAC_WEIGHT] = f.fracWeight;
  p[W.FRAC_SIGN] = f.veinSign;
  p[W.FRAC_F1] = f.f1; p[W.FRAC_F2] = f.f2; p[W.FRAC_F3] = f.f3;
  p[W.FRAC_W1] = f.w1; p[W.FRAC_W2] = f.w2; p[W.FRAC_W3] = f.w3;
  p[W.FRAC_D1] = f.d1; p[W.FRAC_D2] = f.d2; p[W.FRAC_D3] = f.d3;
  p[W.FRAC_LSIG2] = f.lSig2; p[W.FRAC_LSIG3] = f.lSig3;
  p[W.FRAC_BETASIG] = f.betaSig; p[W.FRAC_TAUMIN] = f.tauMin;
  p[W.FRAC_ANGLE1] = f.angle1Deg; p[W.FRAC_WARP_AMP] = f.warpAmp;
  p[W.FRAC_BEVEL_W] = f.bevelW; p[W.FRAC_SLIP] = f.slip; p[W.FRAC_TILT] = f.tilt;
  p.set(f.infillRGB, W.FRAC_RGB);
  p[W.FRAC_RGH] = f.infillRgh;
  p[W.FRAC_BLEND] = f.infillBlend;
  p[W.FRAC_BREAK] = f.breakThresh;
  p[W.FRAC_DA3] = f.da3;
  p[W.FRAC_CAV_GAIN] = f.cavGain;

  // Closed-form 16x4 Height Morphology Regressor
  p.set(an.morphW, W.MORPH_W);
  p[W.MORPH_GAIN] = 0.85;

  // Stage 2: 8-Octave DTCWT + Complex Hilbert Fine Coherence (EXACT 4K Parseval units across j=1..8!)
  // Because s6k_stage2_cascade.slang applies exact Parseval grid scaling (fullSz/4096 and 512/4096),
  // ALL octaves j=1..8 share the SAME physical gain! Note caps scale by 2^j (~64..1600 in 4K Parseval units for j=4..8!).
  const d = an.dtcwt;
  const regStruct = (c.cellWeight > 0.25 && c.jitter < 0.25) ? c.cellWeight : 0.0;
  const fineScaleH = 0.88 * (1.0 - 0.18 * regStruct);
  const fineScaleA = 0.88 * (1.0 - 0.15 * regStruct);
  for (let j = 0; j < 4; j++) {
    const hCap = 24.0 * (1 << j);
    for (let l = 0; l < 6; l++) p[W.RMS_FINE_H + j * 6 + l] = Math.min(hCap, d.rmsFineH[j * 6 + l] * fineScaleH);
    for (let l = 0; l < 6; l++) p[W.VAR_FINE_H + j * 6 + l] = Math.min(1.8, d.varFineH[j * 6 + l]);
  }
  for (let j = 0; j < 3; j++) {
    const aCap = 0.45 * (1 << j);
    for (let l = 0; l < 6; l++) {
      const k = j * 6 + l;
      p[W.RMS_FINE_L + k] = Math.min(aCap, d.rmsFineL[k] * fineScaleA);
      p[W.RMS_FINE_C + k] = Math.min(aCap * 0.7, d.rmsFineC[k] * fineScaleA);
      p[W.RMS_FINE_R + k] = Math.min(aCap, d.rmsFineR[k] * fineScaleA);
    }
  }
  p.set(d.rhoLH, W.RHO_FINE_LH);
  p.set(d.rhoCH, W.RHO_FINE_CH);
  p.set(d.rhoRH, W.RHO_FINE_RH);
  p.set(d.alphaFine, W.ALPHA_FINE);
  p.set(d.dAFine, W.DA_FINE);
  p.set(d.gPhaseFine, W.G_PHASE_FINE);

  // Coarse j=4..7 RMS (96 words = 4 ch x 4 levels x 6 dirs) in exact 4K Parseval units!
  const macroCoarseDamp = 1.0 - 0.62 * Math.max(regStruct, (an.harmonics.length >= 24 && maxHarmAmp > 0.012) ? 0.50 : 0.0);
  const mesoDamp = 1.0 - 0.35 * regStruct;
  for (let ch = 0; ch < 4; ch++) {
    for (let jc = 0; jc < 4; jc++) {
      const pow2 = 1 << (jc + 4); // 16, 32, 64, 128
      const cap = ch === 0 ? (24.0 * pow2) : (0.50 * pow2);
      // jc=0,1 (j=4,5): meso; jc=2,3 (j=6,7): macro (slightly boosted 1.10x for 5x5 B-spline smoothing)
      const sc = jc < 2
        ? 0.88 * mesoDamp
        : 0.96 * macroCoarseDamp;
      for (let l = 0; l < 6; l++) {
        const k = jc * 6 + l;
        p[W.RMS_COARSE + ch * 24 + k] = Math.min(cap, d.rmsCoarse[ch * 24 + k] * sc);
      }
    }
  }
  p[W.RMS_J8 + 0] = Math.min(24.0 * 256, d.rmsJ8[0] * 0.85 * macroCoarseDamp);
  p[W.RMS_J8 + 1] = Math.min(0.50 * 256, d.rmsJ8[1] * 0.85 * macroCoarseDamp);
  p[W.RMS_J8 + 2] = Math.min(0.35 * 256, d.rmsJ8[2] * 0.85 * macroCoarseDamp);
  p[W.RMS_J8 + 3] = Math.min(0.50 * 256, d.rmsJ8[3] * 0.85 * macroCoarseDamp);
  p[W.VAR_COARSE] = 0.35;
  p[W.RHO_COARSE_L] = d.rhoCoarseL;
  p[W.RHO_COARSE_C] = d.rhoCoarseC;
  p[W.SCAF_BLEND_H] = hasStruct ? 1.0 : 0.92;
  p[W.MICRO_STRENGTH] = 1.0;

  return { coreF32: p, ultraHarmF32, ultraAtomF32, extraHarmCount: extraHarms.length, extraAtomCount: ultraAtomF32.length / 12 };
}

function applyFobiOtToCore(p, ot) {
  p.set(ot.muSyn, W.OT_MU_SYN);
  p.set(ot.muRef, W.OT_MU_REF);
  p[W.OT_W1] = 1.0;
  p[W.OT_W2] = 0.90;
  p.set(ot.W_whiten, W.OT_W_WHITEN);
  p.set(ot.C_color, W.OT_C_COLOR);
  p.set(ot.U1, W.OT_U1);
  p.set(ot.U2, W.OT_U2);
  p.set(ot.bounds, W.OT_BOUNDS);
  p.set(ot.knots1, W.OT_KNOTS1);
  p.set(ot.knots2, W.OT_KNOTS2);
  p[W.OT_ENABLED] = 1.0;
}

async function main() {
  const args = process.argv.slice(2);
  let filterIds = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--only' && args[i + 1]) {
      filterIds = new Set(args[++i].split(',').map((s) => s.trim()));
    }
  }

  const manifestPath = path.join(BENCH_DIR, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing benchmark manifest: ${manifestPath}. Run npm run fetch-bench first.`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const materials = filterIds
    ? manifest.materials.filter((m) => filterIds.has(m.id))
    : manifest.materials;

  mkdirSync(OUT_CLASSIC, { recursive: true });
  mkdirSync(OUT_ULTRA, { recursive: true });
  const scratchDir = path.join(os.tmpdir(), `s6k-pack-${Date.now()}`);
  mkdirSync(scratchDir, { recursive: true });

  const { device } = await createDawnDevice();
  const ledger = new GpuResourceLedger(device);
  const baker = new Synth6kBaker(device, { ledger });
  await baker.ensureReady();
  const py = createPyWorker();

  const summary = [];
  const tAll0 = performance.now();

  try {
    for (let i = 0; i < materials.length; i++) {
      const m = materials[i];
      const t0 = performance.now();
      const seed = hashSlugSeed(m.id);

      // Step 1: Left-half (x < W/2) closed-form NumPy spectral + structural + DTCWT + morphology extraction
      const an = await py.call({
        op: 'analyze_left_half',
        id: m.id,
        diffPath: path.join(BENCH_DIR, m.files.diff.name),
        norPath: path.join(BENCH_DIR, m.files.nor.name),
        armPath: path.join(BENCH_DIR, m.files.arm.name),
        betaMs: 0.75,
      });

      const built = populateCoreFromAnalysis(an, seed);
      const pClassic = new Float32Array(built.coreF32);

      // Step 2: Live Dawn GPU Pass A calibration (1024^2 pre-OT -> lock exact realized normal RMS & height range!)
      const raw0A = path.join(scratchDir, `${m.id}_pA_0.raw`);
      const raw1A = path.join(scratchDir, `${m.id}_pA_1.raw`);
      const bakeA = await baker.bakeMaterial(pClassic, { size: 1024, mode: 'monolithic', format: 'rgba8', generateMips: false, overrideOtEnabled: false });
      writeFileSync(raw0A, await bakeA.readMipRGBA8(0, 0));
      writeFileSync(raw1A, await bakeA.readMipRGBA8(1, 0));
      bakeA.destroy();

      const calA = await py.call({ op: 'calibrate_pass_a', id: m.id, size: 1024, raw0Path: raw0A, raw1Path: raw1A, betaMs: 0.75 });
      pClassic[W.SLOPE_SCALE] = Math.max(0.008, Math.min(8.0, pClassic[W.SLOPE_SCALE] * calA.slopeRatio));
      // Center packed height cleanly inside [0.1, 0.9]
      const hSpan = Math.max(calA.hQuantiles[2] - calA.hQuantiles[0], 0.05);
      pClassic[W.H_GAIN] = Math.max(0.10, Math.min(4.0, pClassic[W.H_GAIN] * (0.76 / hSpan)));
      pClassic[W.H_BIAS] = Math.max(0.15, Math.min(0.85, 0.50 + (0.50 - calA.hQuantiles[1]) * 0.65));

      // Step 3: Live Dawn GPU Pass B pre-OT -> Fit 2-Pass Classic 7D Decoupled-AO FOBI-OT
      const bakeB = await baker.bakeMaterial(pClassic, { size: 1024, mode: 'monolithic', format: 'rgba8', generateMips: false, overrideOtEnabled: false });
      writeFileSync(raw0A, await bakeB.readMipRGBA8(0, 0));
      writeFileSync(raw1A, await bakeB.readMipRGBA8(1, 0));
      bakeB.destroy();

      const otClassic = await py.call({ op: 'fit_fobi_ot', id: m.id, size: 1024, seed, nPasses: 2, raw0Path: raw0A, raw1Path: raw1A, betaMs: 0.75, evict: false });
      applyFobiOtToCore(pClassic, otClassic);

      const classicBin = encodeS6k({
        slug: m.id,
        profile: S6K_PROFILE.CLASSIC_6K,
        seed,
        physSizeM: 1.0,
        heightScaleM: 0.08,
        coreF32: pClassic,
        useAbac: true,
      });
      // Verify round-trip & strict <= 6 KiB cap
      const decC = decodeS6k(classicBin);
      if (classicBin.byteLength > CLASSIC_MAX_BYTES) {
        throw new Error(`${m.id}: Classic .s6k (${classicBin.byteLength} B) exceeded ${CLASSIC_MAX_BYTES} B!`);
      }
      writeFileSync(path.join(OUT_CLASSIC, `${m.id}.s6k`), classicBin);

      // Step 4: Ultra Profile (<= 16 KiB: +extra Harmonics, +extra 72 Bent-Atoms, +Pass-3 64-knot FOBI-OT!)
      const pUltra = new Float32Array(pClassic);
      pUltra[W.PROFILE] = S6K_PROFILE.ULTRA_16K;
      pUltra[W.ULTRA_HARM_EXTRA] = built.extraHarmCount;
      pUltra[W.ULTRA_ATOM_EXTRA] = built.extraAtomCount;
      pUltra[W.ULTRA_OT3_W] = 0.85;
      pUltra[W.OT_ENABLED] = 0.0;

      const bakeBU = await baker.bakeMaterial(
        { slug: m.id, coreF32: pUltra, sections: { HARM: built.ultraHarmF32, ATOM: built.ultraAtomF32 } },
        { size: 1024, mode: 'monolithic', format: 'rgba8', generateMips: false, overrideOtEnabled: false },
      );
      writeFileSync(raw0A, await bakeBU.readMipRGBA8(0, 0));
      writeFileSync(raw1A, await bakeBU.readMipRGBA8(1, 0));
      bakeBU.destroy();

      const otUltra = await py.call({ op: 'fit_fobi_ot', id: m.id, size: 1024, seed: seed + 17, nPasses: 3, raw0Path: raw0A, raw1Path: raw1A, betaMs: 0.75, evict: true });
      applyFobiOtToCore(pUltra, otUltra);
      const ot3F32 = new Float32Array([...otUltra.ot3.U3, ...otUltra.ot3.knots3]);

      const ultraBin = encodeS6k({
        slug: m.id,
        profile: S6K_PROFILE.ULTRA_16K,
        flags: 0x07,
        seed,
        physSizeM: 1.0,
        heightScaleM: 0.08,
        coreF32: pUltra,
        extraSections: {
          HARM: built.ultraHarmF32,
          ATOM: built.ultraAtomF32,
          OT3P: ot3F32,
        },
        useAbac: true,
      });
      decodeS6k(ultraBin);
      if (ultraBin.byteLength > ULTRA_MAX_BYTES) {
        throw new Error(`${m.id}: Ultra .s6k (${ultraBin.byteLength} B) exceeded ${ULTRA_MAX_BYTES} B!`);
      }
      writeFileSync(path.join(OUT_ULTRA, `${m.id}.s6k`), ultraBin);

      const elapsedS = (performance.now() - t0) / 1000;
      const ratioC = Math.round(m.totalBytes / classicBin.byteLength);
      const row = {
        id: m.id,
        category: m.category,
        label: m.label,
        sourceBytes: m.totalBytes,
        classicBytes: classicBin.byteLength,
        ultraBytes: ultraBin.byteLength,
        classicRatio: ratioC,
        cellWeight: +an.cellCfg.cellWeight.toFixed(2),
        cellBond: an.cellCfg.M_bond,
        stagger: `${an.cellCfg.stagNum}/${an.cellCfg.stagDen}`,
        harmCount: an.harmonics.length,
        fracWeight: +an.fracCfg.fracWeight.toFixed(2),
        trainSwdC: +otClassic.trainSwd7d.toFixed(4),
        trainSwdU: +otUltra.trainSwd7d.toFixed(4),
        extractSec: +elapsedS.toFixed(2),
      };
      summary.push(row);
      console.log(
        `[${String(i + 1).padStart(2)}/${materials.length}] ${m.id.padEnd(18)} (${m.category.padEnd(13)}) `
        + `Classic=${String(classicBin.byteLength).padStart(4)} B (${String(ratioC).padStart(5)}x) `
        + `Ultra=${String(ultraBin.byteLength).padStart(5)} B | `
        + `1A=${row.cellWeight.toFixed(2)} [${row.cellBond[0]}x${row.cellBond[3]} s=${row.stagger}] 1B=${String(row.harmCount).padStart(2)} 1D=${row.fracWeight.toFixed(2)} | `
        + `trainSWD=${row.trainSwdC.toFixed(3)}/${row.trainSwdU.toFixed(3)} (${elapsedS.toFixed(1)}s)`,
      );
    }

    const totalSec = (performance.now() - tAll0) / 1000;
    const summaryPath = path.join(ROOT, 'presets', 'pack-summary.json');
    let mergedSummary = summary;
    if (filterIds && existsSync(summaryPath)) {
      const prev = JSON.parse(readFileSync(summaryPath, 'utf8'));
      const byId = new Map(summary.map((r) => [r.id, r]));
      mergedSummary = prev.materials.map((r) => byId.get(r.id) || r);
    }
    const totalSrc = mergedSummary.reduce((s, r) => s + r.sourceBytes, 0);
    const totalClassic = mergedSummary.reduce((s, r) => s + r.classicBytes, 0);
    const totalUltra = mergedSummary.reduce((s, r) => s + r.ultraBytes, 0);
    const outSummary = {
      timestamp: new Date().toISOString(),
      materialCount: mergedSummary.length,
      totalSourceBytes: totalSrc,
      totalClassicBytes: totalClassic,
      totalUltraBytes: totalUltra,
      aggregateClassicRatio: +(totalSrc / totalClassic).toFixed(1),
      aggregateUltraRatio: +(totalSrc / totalUltra).toFixed(1),
      totalExtractSec: +totalSec.toFixed(1),
      materials: mergedSummary,
    };
    writeFileSync(summaryPath, JSON.stringify(outSummary, null, 2), 'utf8');
    console.log(
      `\nPACKED ${summary.length} MATERIALS in ${totalSec.toFixed(1)}s | `
      + `Source=${(totalSrc / 1e6).toFixed(1)} MB -> Classic=${(totalClassic / 1024).toFixed(1)} KiB (${outSummary.aggregateClassicRatio}x) `
      + `| Ultra=${(totalUltra / 1024).toFixed(1)} KiB (${outSummary.aggregateUltraRatio}x)`,
    );
  } finally {
    py.close();
    baker.dispose();
    device.destroy();
    rmSync(scratchDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
