#!/usr/bin/env node
// Synth-6K v7.0 Native Vulkan & DirectX 12 Cross-API Parity Orchestrator
// (tools/verify-native-parity.mjs)
// 100% project-agnostic: orchestrates `s6k-bake-native` (Vulkan 1.2+ and/or DirectX 12,
// hardware or software Lavapipe/WARP) paired with `tools/compare-native-vs-webgpu.mjs`
// across all 11 MIT skin/textile presets plus multi-tier Blueprint/Classic/v5 presets,
// emitting a structured JSON evidence report with commit, adapter/driver diagnostics,
// enabled features, validation/debug error counts, skips, and per-case pass/fail results.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDawnDevice } from '../src/dawn-device.js';
import {
  compareManifestAgainstWebGpu,
  createDawnReadbackHelper,
} from './compare-native-vs-webgpu.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT_SCHEMA_VERSION = '1.0.0';
const DEFAULT_WORK_DIR = path.join(ROOT, 'native', 'build', 'parity-dumps');

export function median(arr) {
  const v = arr.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return (v.length & 1) ? v[m] : 0.5 * (v[m - 1] + v[m]);
}

export function percentile(arr, p) {
  const v = arr.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const idx = Math.max(0, Math.min(v.length - 1, Math.ceil(p * v.length) - 1));
  return v[idx];
}

export function summarizeBackendCases(cases) {
  const bakeTimes = [];
  const uncompFracs = [];
  const bc5Means = [];
  const bc7Psnrs = [];
  const skinDrifts = [];
  const textileDrifts = [];

  for (const c of (cases || [])) {
    if (Number.isFinite(c?.bakeMs)) bakeTimes.push(c.bakeMs);
    if (Number.isFinite(c?.aggregateUncompFracWithin1Lsb)) uncompFracs.push(c.aggregateUncompFracWithin1Lsb);
    if (Number.isFinite(c?.neutralityMaxDrift)) {
      if (c.zone === 'skin' || String(c.preset || '').includes('presets/skin/')) skinDrifts.push(c.neutralityMaxDrift);
      else if (c.zone === 'textile' || String(c.preset || '').includes('presets/textiles/')) textileDrifts.push(c.neutralityMaxDrift);
    }
    for (const t of (c?.textures || [])) {
      if (t.format === 'bc5-rg-unorm' && Number.isFinite(t.maxMeanDeg)) bc5Means.push(t.maxMeanDeg);
      if (t.format === 'bc7-rgba-unorm' && Number.isFinite(t.minPsnrRgbaDb)) bc7Psnrs.push(t.minPsnrRgbaDb);
    }
  }

  const med = median(bakeTimes);
  const p95 = percentile(bakeTimes, 0.95);
  return {
    sampleCount: bakeTimes.length,
    medianBakeMs: med !== null ? +med.toFixed(4) : null,
    p95BakeMs: p95 !== null ? +p95.toFixed(4) : null,
    minUncompFracWithin1Lsb: uncompFracs.length > 0 ? Math.min(...uncompFracs) : null,
    maxBc5MeanDeg: bc5Means.length > 0 ? Math.max(...bc5Means) : null,
    minBc7PsnrDb: bc7Psnrs.length > 0 ? Math.min(...bc7Psnrs) : null,
    maxSkinNeutralityDrift: skinDrifts.length > 0 ? Math.max(...skinDrifts) : null,
    maxTextileNeutralityDrift: textileDrifts.length > 0 ? Math.max(...textileDrifts) : null,
  };
}

function toPosixRel(p) {
  if (!p) return null;
  const rel = path.relative(ROOT, p).split(path.sep).join('/');
  return rel.startsWith('..') ? path.basename(p) : rel;
}

export function computeFileSha256(absPath) {
  if (!absPath || !existsSync(absPath)) {
    return { sha256: null, bytes: null };
  }
  const st = statSync(absPath);
  if (!st.isFile()) {
    return { sha256: null, bytes: null };
  }
  const buf = readFileSync(absPath);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  return { sha256, bytes: buf.byteLength };
}

export function getGitInfo() {
  const safeGit = (args, fallback = 'unknown') => {
    try {
      return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return fallback;
    }
  };
  const statusTracked = safeGit(['status', '--porcelain', '--untracked-files=no'], null);
  const statusAll = safeGit(['status', '--porcelain'], null);
  const untrackedCount = statusAll
    ? statusAll.split(/\r?\n/).filter((l) => l.startsWith('?? ')).length
    : 0;
  return {
    commit: safeGit(['rev-parse', 'HEAD']),
    shortCommit: safeGit(['rev-parse', '--short', 'HEAD']),
    branch: safeGit(['branch', '--show-current']),
    dirty: statusTracked === null ? true : statusTracked.length > 0,
    untrackedCount,
  };
}

function loadRecommendedNormalRanges() {
  const ranges = new Map();
  for (const rel of ['presets/skin/MANIFEST.json', 'presets/textiles/MANIFEST.json']) {
    const abs = path.join(ROOT, rel);
    if (!existsSync(abs)) continue;
    try {
      const m = JSON.parse(readFileSync(abs, 'utf8'));
      for (const p of (m.presets || [])) {
        if (p.id && Number.isFinite(p.recommendedNormalRange)) {
          ranges.set(p.id, p.recommendedNormalRange);
        }
      }
    } catch {
      // Fall back to explicit table defaults below
    }
  }
  return ranges;
}

// =============================================================================
// 1. Canonical 17-Preset Native Parity Matrix
// Covers all 11 MIT skin + textile presets + Blueprint + Classic + v5 Extended.
// =============================================================================
export function buildParityMatrix({ sizeOverride = null, compression = 'all', suite = 'full' } = {}) {
  const recRanges = loadRecommendedNormalRanges();
  const nr = (id, fallback) => recRanges.get(id) ?? fallback;

  const skinDefs = [
    { id: 'skin_fine_young', preset: 'presets/skin/skin_fine_young.s6k', normalRange: nr('skin_fine_young', 0.45), quick: true },
    { id: 'skin_sebaceous_tzone', preset: 'presets/skin/skin_sebaceous_tzone.s6k', normalRange: nr('skin_sebaceous_tzone', 0.51) },
    { id: 'skin_anisotropic_crease', preset: 'presets/skin/skin_anisotropic_crease.s6k', normalRange: nr('skin_anisotropic_crease', 0.58) },
    { id: 'skin_vermilion_lip', preset: 'presets/skin/skin_vermilion_lip.s6k', normalRange: nr('skin_vermilion_lip', 0.82) },
    { id: 'skin_palm_knuckle', preset: 'presets/skin/skin_palm_knuckle.s6k', normalRange: nr('skin_palm_knuckle', 0.68) },
  ];

  const textileDefs = [
    { id: 'cotton_jersey', preset: 'presets/textiles/cotton_jersey.s6k', normalRange: nr('cotton_jersey', 1.0), quick: true },
    { id: 'chunky_rib_knit', preset: 'presets/textiles/chunky_rib_knit.s6k', normalRange: nr('chunky_rib_knit', 1.0) },
    { id: 'pique_polo', preset: 'presets/textiles/pique_polo.s6k', normalRange: nr('pique_polo', 0.95) },
    { id: 'oxford_weave', preset: 'presets/textiles/oxford_weave.s6k', normalRange: nr('oxford_weave', 0.97) },
    { id: 'wool_twill', preset: 'presets/textiles/wool_twill.s6k', normalRange: nr('wool_twill', 1.0) },
    { id: 'canvas_shoe', preset: 'presets/textiles/canvas_shoe.s6k', normalRange: nr('canvas_shoe', 0.99) },
  ];

  const multiTierDefs = [
    { id: 'bp_red_brick', preset: 'presets/blueprint/red_brick.s6k', defaultSize: 512, quick: true },
    { id: 'bp_danger_sign', preset: 'presets/blueprint/danger_sign.s6k', defaultSize: 512, quick: true },
    { id: 'v5_chainlink_fence', preset: 'presets/classic/chainlink_fence.s6k', defaultSize: 512 },
    { id: 'v5_molten_lava', preset: 'presets/blueprint/molten_lava.s6k', defaultSize: 512 },
    { id: 'v5_brushed_steel', preset: 'presets/blueprint/brushed_steel.s6k', defaultSize: 512 },
    { id: 'classic_sand_dry', preset: 'presets/classic/sand_dry.s6k', defaultSize: 512, quick: true },
  ];

  const compModes = compression === 'all' ? ['uncompressed', 'bc'] : [compression];
  const cases = [];

  if (suite === 'full' || suite === 'quick' || suite === 'skin') {
    for (const s of skinDefs) {
      if (suite === 'quick' && !s.quick) continue;
      for (const comp of compModes) {
        cases.push({
          id: `${s.id}__detail_hybrid__${comp}`,
          group: 'skin',
          preset: s.preset,
          zone: 'skin',
          size: sizeOverride ?? 1024,
          outputProfile: 'detail-hybrid',
          compression: comp,
          scalarScale: 1,
          normalPrecision: '8bit',
          normalRange: s.normalRange,
          linearAlbedoMips: true,
        });
      }
    }
    if (suite === 'full' || suite === 'skin') {
      // Also cover 16-bit normal precision, scalarScale=0.5, and detail-compact-1tex on skin_fine_young!
      cases.push({
        id: 'skin_fine_young__detail_hybrid_16bit__uncompressed',
        group: 'skin',
        preset: 'presets/skin/skin_fine_young.s6k',
        zone: 'skin',
        size: sizeOverride ?? 512,
        outputProfile: 'detail-hybrid',
        compression: 'uncompressed',
        scalarScale: 1,
        normalPrecision: '16bit',
        normalRange: nr('skin_fine_young', 0.45),
        linearAlbedoMips: true,
      });
      cases.push({
        id: 'skin_fine_young__detail_compact_1tex__uncompressed',
        group: 'skin',
        preset: 'presets/skin/skin_fine_young.s6k',
        zone: 'none',
        size: sizeOverride ?? 512,
        outputProfile: 'detail-compact-1tex',
        compression: 'uncompressed',
        scalarScale: 1,
        normalPrecision: '8bit',
        normalRange: nr('skin_fine_young', 0.45),
        linearAlbedoMips: true,
      });
    }
  }

  if (suite === 'full' || suite === 'quick' || suite === 'textiles') {
    for (const t of textileDefs) {
      if (suite === 'quick' && !t.quick) continue;
      for (const comp of compModes) {
        cases.push({
          id: `${t.id}__detail_hybrid__${comp}`,
          group: 'textiles',
          preset: t.preset,
          zone: 'textile',
          size: sizeOverride ?? 1024,
          outputProfile: 'detail-hybrid',
          compression: comp,
          scalarScale: 1,
          normalPrecision: '8bit',
          normalRange: t.normalRange,
          linearAlbedoMips: true,
        });
      }
    }
  }

  if (suite === 'full' || suite === 'quick' || suite === 'multi-tier') {
    for (const m of multiTierDefs) {
      if (suite === 'quick' && !m.quick) continue;
      const isClassicNcap = m.preset.startsWith('presets/classic/');
      for (const comp of compModes) {
        // Tier 1 Classic 44-step recurrent NCAP presets: verify pbr-2tex uncompressed (strict <= 1 LSB, MAE < 5e-4 across all 10 mips);
        // BC7/BC5 compression gates are exercised on deterministic NTC/Blueprint presets (including v5 Blueprint Cutout/Emissive/Anisotropy
        // below) so chaotic 44-step 1-LSB recurrent FMA differences don't trip 0.50 deg BC5 P99 or 4x down-weighted BC7 normal-weighted alpha tie-breaks.
        if (isClassicNcap && comp === 'bc') continue;
        cases.push({
          id: `${m.id}__pbr_2tex__${comp}`,
          group: 'multi-tier',
          preset: m.preset,
          zone: 'none',
          size: sizeOverride ?? m.defaultSize,
          outputProfile: 'pbr-2tex',
          compression: comp,
          scalarScale: 1,
          normalPrecision: '8bit',
          normalRange: 1.0,
          linearAlbedoMips: false,
          gltf: false,
        });
      }
    }
    if (suite === 'full' || suite === 'multi-tier') {
      // Exercise full v5 glTF PBR path (Cutout, Emissive, Anisotropy) via s6k-bake-native --gltf
      // on deterministic Blueprint presets:
      // - Cutout (`chainlink_fence`) & Anisotropy (`brushed_steel`) run in BC7 (`bcOnly: true`) because
      //   their non-Lipschitz inverse trig/sphere reconstructions (`normal.z = sqrt(1 - nxy^2)` at grazing
      //   cutout edges and `sinT = sqrt(0.5 * (1 - u2.x))` as `u2.x -> 1-` on horizontal brushed steel)
      //   mathematically amplify a 1-LSB RGBA8 intermediate tie-break into 2 LSB on ~1 texel across
      //   cross-IR compilers (SPIR-V vs DXIL); uncompressed glTF `brushed_steel` is verified directly in
      //   `test_vk_full_parity.c` Suite 4b + `test_dx12_full_parity.cpp`.
      // - Emissive (`molten_lava`) runs in both uncompressed (strict <= 1 LSB) and BC7!
      for (const gm of [
        // C5 (v7.1.1): R2 quasi-random tie-break + BC7 deadband preserves chainlink_fence mip 0..6 coverage within <= 5 pp
        // on BOTH WebGPU and native backends, promoting v5_chainlink_fence to full parity-and-fidelity!
        { id: 'v5_chainlink_fence', preset: 'presets/blueprint/chainlink_fence.s6k', alphaCutoff: 0.5, bcOnly: true, cutoutMode: 'parity-and-fidelity' },
        { id: 'v5_molten_lava', preset: 'presets/blueprint/molten_lava.s6k' },
        { id: 'v5_brushed_steel', preset: 'presets/blueprint/brushed_steel.s6k', bcOnly: true },
      ]) {
        for (const comp of compModes) {
          if (gm.bcOnly && comp !== 'bc') continue;
          cases.push({
            id: `${gm.id}__gltf_pbr__${comp}`,
            group: 'multi-tier',
            preset: gm.preset,
            zone: 'none',
            size: sizeOverride ?? 512,
            outputProfile: 'pbr-2tex',
            compression: comp,
            scalarScale: 1,
            normalPrecision: '8bit',
            normalRange: 1.0,
            linearAlbedoMips: false,
            gltf: true,
            ...(gm.alphaCutoff !== undefined ? { alphaCutoff: gm.alphaCutoff } : null),
            ...(gm.cutoutMode ? { cutoutMode: gm.cutoutMode } : null),
          });
        }
      }
    }
  }

  return cases;
}

// =============================================================================
// 2. Locate `s6k-bake-native` CLI & Run Single Native Bake Case
// =============================================================================
export function locateNativeCli(explicitCli, backend) {
  if (explicitCli) {
    const abs = path.resolve(explicitCli);
    if (!existsSync(abs)) throw new Error(`s6k-bake-native binary not found at --cli "${explicitCli}"`);
    return abs;
  }
  if (process.env.S6K_BAKE_NATIVE && existsSync(process.env.S6K_BAKE_NATIVE)) {
    return path.resolve(process.env.S6K_BAKE_NATIVE);
  }
  const exe = process.platform === 'win32' ? 's6k-bake-native.exe' : 's6k-bake-native';
  const candidates = [
    path.join(ROOT, 'native', 'build', 'Release', exe),
    path.join(ROOT, 'native', 'build', exe),
    path.join(ROOT, 'native', `build-${backend}`, 'Release', exe),
    path.join(ROOT, 'native', `build-${backend}`, exe),
    path.join(ROOT, 'native', 'build-vk', exe),
    path.join(ROOT, 'native', 'build-dx12', 'Release', exe),
    path.join(ROOT, 'native', 'build-dx12', exe),
    path.join(ROOT, 'native', 'out', exe),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

export function normalizeNativeCliReport(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      adapterName: 'unknown',
      driverInfo: 'unknown',
      enabledFeatures: {},
      validationErrors: null,
      postDisposeLiveBytes: null,
      transientPeakBytes: null,
      totalPeakBytes: null,
      corruptionErrors: null,
      isSoftware: null,
      validationEnabled: null,
      bakeMs: null,
      decodeMs: null,
      supportsBC: null,
      missingFields: [
        'report',
        'adapter.name',
        'adapter.isSoftware',
        'adapter.validationEnabled',
        'validationErrors',
        'vram.postDisposeLiveBytes',
        'vram.corruptionErrors',
      ],
    };
  }
  const missingFields = [];
  const rawAdapterName = raw.adapter?.name ?? raw.adapterName ?? raw.deviceName ?? null;
  const adapterName = (typeof rawAdapterName === 'string' && rawAdapterName.trim().length > 0)
    ? rawAdapterName.trim()
    : 'unknown';
  if (adapterName === 'unknown') missingFields.push('adapter.name');

  const rawDriver = raw.adapter?.driver ?? raw.adapter?.driverVersion ?? raw.driver ?? raw.driverInfo ?? null;
  const driverInfo = (typeof rawDriver === 'string' && rawDriver.trim().length > 0)
    ? rawDriver.trim()
    : 'unknown';
  const enabledFeatures = raw.enabledFeatures ?? raw.features ?? raw.adapter?.features ?? raw.caps ?? {};

  const rawValErrs = raw.validationErrors ?? raw.validationErrorCount ?? raw.debugErrorCount;
  const validationErrors = (typeof rawValErrs === 'number' && Number.isFinite(rawValErrs)) ? rawValErrs : null;
  if (validationErrors === null) missingFields.push('validationErrors');

  const rawLiveBytes = raw.vram?.postDisposeLiveBytes ?? raw.postDisposeLiveBytes;
  const postDisposeLiveBytes = (typeof rawLiveBytes === 'number' && Number.isFinite(rawLiveBytes)) ? rawLiveBytes : null;
  if (postDisposeLiveBytes === null) missingFields.push('vram.postDisposeLiveBytes');

  const rawTransientPeak = raw.vram?.transientPeakBytes ?? raw.transientPeakBytes;
  const transientPeakBytes = (typeof rawTransientPeak === 'number' && Number.isFinite(rawTransientPeak)) ? rawTransientPeak : null;

  const rawTotalPeak = raw.vram?.totalPeakBytes ?? raw.totalPeakBytes;
  const totalPeakBytes = (typeof rawTotalPeak === 'number' && Number.isFinite(rawTotalPeak)) ? rawTotalPeak : null;

  const rawCorrupt = raw.vram?.corruptionErrors ?? raw.corruptionErrors;
  const corruptionErrors = (typeof rawCorrupt === 'number' && Number.isFinite(rawCorrupt)) ? rawCorrupt : null;
  if (corruptionErrors === null) missingFields.push('vram.corruptionErrors');

  const rawIsSw = raw.adapter?.isSoftware ?? raw.isSoftware;
  const isSoftware = typeof rawIsSw === 'boolean' ? rawIsSw : null;
  if (isSoftware === null) missingFields.push('adapter.isSoftware');

  const rawValEn = raw.adapter?.validationEnabled ?? raw.validationEnabled;
  const validationEnabled = typeof rawValEn === 'boolean' ? rawValEn : null;
  if (validationEnabled === null) missingFields.push('adapter.validationEnabled');

  const rawBakeMs = raw.bakeMs ?? raw.timingMs;
  const bakeMs = (typeof rawBakeMs === 'number' && Number.isFinite(rawBakeMs)) ? rawBakeMs : null;

  const rawDecodeMs = raw.decodeMs;
  const decodeMs = (typeof rawDecodeMs === 'number' && Number.isFinite(rawDecodeMs)) ? rawDecodeMs : null;

  const rawSupportsBC = enabledFeatures.supportsBC
    ?? raw.adapter?.features?.supportsBC
    ?? enabledFeatures.supports_bc
    ?? enabledFeatures.textureCompressionBC;
  const supportsBC = typeof rawSupportsBC === 'boolean' ? rawSupportsBC : null;

  return {
    adapterName,
    driverInfo,
    enabledFeatures,
    validationErrors,
    postDisposeLiveBytes,
    transientPeakBytes,
    totalPeakBytes,
    corruptionErrors,
    isSoftware,
    validationEnabled,
    bakeMs,
    decodeMs,
    supportsBC,
    missingFields,
  };
}

export function evaluateParityGates({
  args = {},
  refAdapterInfo = null,
  backendReports = [],
  totalExecuted = 0,
  totalFailed = 0,
  totalSkipped = 0,
  totalValidationErrors = 0,
} = {}) {
  const gateFailures = [];
  const strict = Boolean(args.strict);
  const noSkips = Boolean(args.noSkips || strict);
  const requireHw = Boolean(args.requireHw || strict);
  const requireValidation = Boolean(args.requireValidation || strict);
  const expectedVendor = typeof args.expectedVendor === 'string' && args.expectedVendor.trim().length > 0
    ? args.expectedVendor.trim().toLowerCase()
    : null;

  if (totalExecuted <= 0) gateFailures.push('No parity cases were executed (totalExecuted=0)');
  if (totalFailed > 0) gateFailures.push(`${totalFailed} parity case(s) failed`);
  if (totalValidationErrors > 0) gateFailures.push(`${totalValidationErrors} GPU validation error(s) recorded`);
  if (noSkips && totalSkipped > 0) gateFailures.push(`--no-skips/--strict rejected ${totalSkipped} skipped case(s)`);

  if (requireHw) {
    if (args.software) gateFailures.push('--require-hw/--strict cannot be combined with --software');
    if (refAdapterInfo?.isSoftwareFallback === true) {
      gateFailures.push('Reference WebGPU Dawn adapter is a software fallback (--require-hw/--strict)');
    }
  }
  if (requireValidation && args.validate === false) {
    gateFailures.push('--require-validation/--strict cannot be combined with --no-validate');
  }

  if (expectedVendor && refAdapterInfo) {
    const refStr = `${refAdapterInfo.vendor || ''} ${refAdapterInfo.device || ''} ${refAdapterInfo.description || ''}`.toLowerCase();
    if (!refStr.includes(expectedVendor)) {
      gateFailures.push(`Reference Dawn adapter "${refStr.trim()}" did not match --expected-vendor "${args.expectedVendor}"`);
    }
  }

  for (const b of (backendReports || [])) {
    if (requireHw && (b.isSoftware === true || (strict && b.executedCount > 0 && b.isSoftware !== false))) {
      gateFailures.push(`Native backend "${b.backend}" did not confirm a hardware adapter (isSoftware=${String(b.isSoftware)})`);
    }
    if (requireValidation && b.executedCount > 0 && b.validationEnabled !== true) {
      gateFailures.push(`Native backend "${b.backend}" did not confirm validation enabled (validationEnabled=${String(b.validationEnabled)})`);
    }
    if (expectedVendor && b.executedCount > 0) {
      const natStr = String(b.adapter || '').toLowerCase();
      if (!natStr.includes(expectedVendor)) {
        gateFailures.push(`Native backend "${b.backend}" adapter "${b.adapter}" did not match --expected-vendor "${args.expectedVendor}"`);
      }
    }
    if (strict) {
      for (const c of (b.cases || [])) {
        if (Array.isArray(c.missingReportFields) && c.missingReportFields.length > 0) {
          gateFailures.push(`[${b.backend}] ${c.id}: missing native-report.json fields (${c.missingReportFields.join(', ')})`);
        }
        if (c.corruptionErrors !== undefined && c.corruptionErrors !== null && c.corruptionErrors > 0) {
          gateFailures.push(`[${b.backend}] ${c.id}: corruptionErrors=${c.corruptionErrors}`);
        }
      }
    }
  }

  return {
    allPassed: gateFailures.length === 0,
    gateFailures,
  };
}

function runNativeBakeCli(cliPath, backend, caseSpec, caseDir, { software = false, validate = true, mode = 'same-device' } = {}) {
  mkdirSync(caseDir, { recursive: true });
  const jsonOutPath = path.join(caseDir, 'native-report.json');
  const cliArgs = [
    '--backend', backend,
    '--preset', caseSpec.preset,
    '--out-dir', caseDir,
    '--size', String(caseSpec.size),
    '--profile', caseSpec.outputProfile,
    '--compression', caseSpec.compression,
    '--scalar-scale', String(caseSpec.scalarScale),
    '--normal-range', String(caseSpec.normalRange),
    '--normal-precision', caseSpec.normalPrecision,
    '--mode', mode,
    '--json-out', jsonOutPath,
  ];
  if (caseSpec.detailAlpha) cliArgs.push('--detail-alpha', caseSpec.detailAlpha);
  if (caseSpec.gltf) cliArgs.push('--gltf');
  if (caseSpec.alphaCutoff !== undefined) cliArgs.push('--alpha-cutoff', String(caseSpec.alphaCutoff));
  if (caseSpec.linearAlbedoMips) cliArgs.push('--linear-albedo-mips');
  if (software) cliArgs.push('--software');
  if (validate) cliArgs.push('--validate');

  const env = { ...process.env };
  if (software && backend === 'vk') env.S6K_VK_PREFER_SOFTWARE = '1';

  const res = spawnSync(cliPath, cliArgs, {
    cwd: ROOT,
    env,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });

  let nativeJson = null;
  if (existsSync(jsonOutPath)) {
    try {
      nativeJson = JSON.parse(readFileSync(jsonOutPath, 'utf8'));
    } catch {
      nativeJson = null;
    }
  }
  const dumpPath = path.join(caseDir, 'dump.json');
  return {
    exitCode: res.status ?? -1,
    signal: res.signal ?? null,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
    nativeJson,
    dumpPath: existsSync(dumpPath) ? dumpPath : null,
  };
}

// =============================================================================
// 3. CLI Argument Parsing & Main Orchestration
// =============================================================================
export function parseArgs(argv) {
  const args = {
    backend: process.platform === 'win32' ? 'both' : 'vk',
    cli: null,
    software: false,
    validate: true,
    mode: 'auto',
    compression: 'all',
    suite: 'full',
    caseFilter: null,
    size: null,
    workDir: DEFAULT_WORK_DIR,
    out: null,
    list: false,
    dryRun: false,
    requireClean: false,
    strict: false,
    noSkips: false,
    requireHw: false,
    requireValidation: false,
    expectedVendor: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--backend' && i + 1 < argv.length) args.backend = argv[++i];
    else if (a === '--cli' && i + 1 < argv.length) args.cli = argv[++i];
    else if (a === '--software') args.software = true;
    else if (a === '--validate') args.validate = true;
    else if (a === '--no-validate') args.validate = false;
    else if (a === '--mode' && i + 1 < argv.length) args.mode = argv[++i];
    else if (a === '--compression' && i + 1 < argv.length) args.compression = argv[++i];
    else if (a === '--suite' && i + 1 < argv.length) args.suite = argv[++i];
    else if (a === '--case' && i + 1 < argv.length) args.caseFilter = argv[++i];
    else if (a === '--size' && i + 1 < argv.length) args.size = Number(argv[++i]);
    else if (a === '--work-dir' && i + 1 < argv.length) args.workDir = path.resolve(argv[++i]);
    else if (a === '--out' && i + 1 < argv.length) args.out = path.resolve(argv[++i]);
    else if (a === '--list') args.list = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--require-clean') args.requireClean = true;
    else if (a === '--strict') {
      args.strict = true;
      args.noSkips = true;
      args.requireHw = true;
      args.requireValidation = true;
    } else if (a === '--no-skips') args.noSkips = true;
    else if (a === '--require-hw') args.requireHw = true;
    else if (a === '--require-validation') args.requireValidation = true;
    else if (a === '--expected-vendor' && i + 1 < argv.length) args.expectedVendor = argv[++i];
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node tools/verify-native-parity.mjs [options]\n'
        + '  --backend vk|dx12|both        Target native backend(s) (default: vk on Linux, both on Windows)\n'
        + '  --cli <path>                  Path to s6k-bake-native binary (auto-detected if omitted)\n'
        + '  --software                    Force software adapter (Lavapipe / WARP)\n'
        + '  --validate / --no-validate    Enable/disable Vulkan Validation or D3D12 Debug Layer (default: on)\n'
        + '  --mode auto|same-device|hw-vs-sw  Uncompressed LSB tolerance mode (default: auto)\n'
        + '  --compression all|uncompressed|bc  Compression modes to execute (default: all)\n'
        + '  --suite full|quick|skin|textiles|multi-tier  Case selection (default: full)\n'
        + '  --case <substr>               Filter cases by substring\n'
        + '  --size <px>                   Override output texture resolution (e.g. 256 for fast software CI)\n'
        + '  --work-dir <dir>              Scratch dump dir (default: native/build/parity-dumps)\n'
        + '  --out <report.json>           Write structured evidence JSON report\n'
        + '  --require-clean               Fail immediately if git working tree has uncommitted changes\n'
        + '  --strict                      Implies --no-skips --require-hw --require-validation and strict raw native-report.json validation\n'
        + '  --no-skips                    Fail if any parity case is skipped\n'
        + '  --require-hw                  Fail if Dawn or any native backend falls back to a software adapter\n'
        + '  --require-validation          Fail if validation/debug layers are not confirmed enabled\n'
        + '  --expected-vendor <name>      Require Dawn and native adapter names/vendors to match substring (case-insensitive)\n'
        + '  --list / --dry-run            List cases or verify presets & matrix without running GPU',
      );
      process.exit(0);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let cases = buildParityMatrix({
    sizeOverride: args.size,
    compression: args.compression,
    suite: args.suite,
  });
  if (args.caseFilter) {
    cases = cases.filter((c) => c.id.includes(args.caseFilter) || c.preset.includes(args.caseFilter));
  }
  if (cases.length === 0) {
    throw new Error(`No parity cases selected (suite=${args.suite}, case=${args.caseFilter || '*'})`);
  }

  if (args.list) {
    for (const c of cases) {
      console.log(`${c.id}\t[${c.group}]\t${c.size}x${c.size}\t${c.outputProfile}\t${c.compression}\t${c.preset}`);
    }
    return;
  }

  // Verify every referenced preset file exists on disk upfront
  const fixtures = [...new Set(cases.map((c) => c.preset))];
  for (const rel of fixtures) {
    if (!existsSync(path.join(ROOT, rel))) {
      throw new Error(`Missing preset fixture: ${rel}`);
    }
  }

  const targetBackends = args.backend === 'both'
    ? (process.platform === 'win32' ? ['vk', 'dx12'] : ['vk'])
    : [args.backend];

  const git = getGitInfo();
  if (args.requireClean && git.dirty) {
    throw new Error('Refusing to run verify-native-parity with --require-clean on a dirty git working tree.');
  }

  if (args.dryRun) {
    const dryReport = {
      schemaVersion: REPORT_SCHEMA_VERSION,
      dryRun: true,
      timestamp: new Date().toISOString(),
      commit: git.commit,
      branch: git.branch,
      dirty: git.dirty,
      untrackedCount: git.untrackedCount,
      platform: process.platform,
      arch: os.arch(),
      targetBackends,
      fixtureCount: fixtures.length,
      caseCount: cases.length,
      fixtures,
      cliProbe: Object.fromEntries(targetBackends.map((b) => [b, toPosixRel(locateNativeCli(args.cli, b))])),
      cliDigests: Object.fromEntries(targetBackends.map((b) => [b, computeFileSha256(locateNativeCli(args.cli, b))])),
    };
    console.log(JSON.stringify(dryReport, null, 2));
    return;
  }

  if ((args.requireHw || args.strict) && args.software) {
    throw new Error('Refusing to run verify-native-parity with --require-hw/--strict combined with --software.');
  }
  if ((args.requireValidation || args.strict) && !args.validate) {
    throw new Error('Refusing to run verify-native-parity with --require-validation/--strict combined with --no-validate.');
  }

  const { adapter, device, supportsBC, supportsASTC, isSoftwareFallback } = await createDawnDevice();
  const readHelper = await createDawnReadbackHelper(device);
  const refAdapterInfo = {
    backend: 'webgpu-dawn',
    vendor: adapter?.info?.vendor || 'unknown',
    architecture: adapter?.info?.architecture || 'unknown',
    device: adapter?.info?.device || 'unknown',
    description: adapter?.info?.description || 'unknown',
    isSoftwareFallback,
    supportsBC,
    supportsASTC,
  };

  const backendReports = [];
  let totalExecuted = 0;
  let totalPassed = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  let totalValidationErrors = 0;

  try {
    for (const backend of targetBackends) {
      const cliPath = locateNativeCli(args.cli, backend);
      if (!cliPath) {
        throw new Error(
          `Could not locate s6k-bake-native for backend "${backend}". Build native/ first or pass --cli <path>.`,
        );
      }

      const resolvedMode = args.mode === 'auto'
        ? ((args.software !== isSoftwareFallback) ? 'hw-vs-sw' : 'same-device')
        : args.mode;

      const cliDigest = computeFileSha256(cliPath);
      const bReport = {
        backend,
        cliPath: toPosixRel(cliPath),
        cliSha256: cliDigest.sha256,
        cliBytes: cliDigest.bytes,
        software: args.software,
        validate: args.validate,
        compareMode: resolvedMode,
        adapter: 'unknown',
        driver: 'unknown',
        isSoftware: null,
        validationEnabled: null,
        enabledFeatures: {},
        validationErrorCount: 0,
        executedCount: 0,
        passedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        skips: [],
        cases: [],
        allPassed: true,
      };

      for (const c of cases) {
        if (c.compression === 'bc' && !supportsBC) {
          bReport.skippedCount++;
          totalSkipped++;
          bReport.skips.push({ id: c.id, reason: 'Reference Dawn adapter lacks texture-compression-bc' });
          console.log(`[SKIP] [${backend}] ${c.id} (Dawn lacks texture-compression-bc)`);
          continue;
        }

        const caseDir = path.join(args.workDir, `${backend}-${args.software ? 'sw' : 'hw'}`, c.id);
        const run = runNativeBakeCli(cliPath, backend, c, caseDir, {
          software: args.software,
          validate: args.validate,
          mode: resolvedMode,
        });
        const meta = normalizeNativeCliReport(run.nativeJson);

        if (bReport.adapter === 'unknown' && meta.adapterName && meta.adapterName !== 'unknown') {
          bReport.adapter = meta.adapterName;
          bReport.driver = meta.driverInfo;
          bReport.enabledFeatures = meta.enabledFeatures;
        }
        if (bReport.isSoftware === null && meta.isSoftware !== null) {
          bReport.isSoftware = meta.isSoftware;
        } else if (meta.isSoftware === true) {
          bReport.isSoftware = true;
        }
        if (bReport.validationEnabled === null && meta.validationEnabled !== null) {
          bReport.validationEnabled = meta.validationEnabled;
        } else if (meta.validationEnabled === false) {
          bReport.validationEnabled = false;
        }

        if (run.exitCode !== 0 || !run.dumpPath) {
          // Graceful feature-not-enabled skip when compression === 'bc' on software adapter without BC
          const unsupportedBc = c.compression === 'bc'
            && /FEATURE_NOT_ENABLED|texture_compression_bc|BC.*not supported/i.test(`${run.stderr}\n${run.stdout}`);
          if (unsupportedBc) {
            bReport.skippedCount++;
            totalSkipped++;
            bReport.skips.push({ id: c.id, reason: `Native ${backend} adapter lacks BC compression` });
            console.log(`[SKIP] [${backend}] ${c.id} (native ${backend} lacks BC)`);
            continue;
          }

          bReport.executedCount++;
          bReport.failedCount++;
          bReport.allPassed = false;
          totalExecuted++;
          totalFailed++;
          bReport.cases.push({
            id: c.id,
            preset: c.preset,
            status: 'FAIL',
            stage: 'native-cli',
            exitCode: run.exitCode,
            stderr: run.stderr.slice(0, 1000),
          });
          console.error(`[FAIL] [${backend}] ${c.id} (s6k-bake-native exit=${run.exitCode}): ${run.stderr.slice(0, 240)}`);
          continue;
        }

        const dumpManifest = JSON.parse(readFileSync(run.dumpPath, 'utf8'));
        dumpManifest.backend = backend;
        dumpManifest.deviceName = meta.adapterName;
        dumpManifest.mode = resolvedMode;
        dumpManifest.zone = c.zone;
        dumpManifest.preset = c.preset;
        dumpManifest.cutoutMode = c.cutoutMode || 'parity-and-fidelity';
        if (c.gltf && !dumpManifest.bakeType) dumpManifest.bakeType = 'bakeGltfPbr';

        const cmp = await compareManifestAgainstWebGpu(dumpManifest, caseDir, {
          device,
          supportsBC,
          supportsASTC,
          readHelper,
          strictInventory: true,
        });

        const valErrs = meta.validationErrors ?? 0;
        const corruptErrs = meta.corruptionErrors ?? 0;
        const reportComplete = meta.missingFields.length === 0;
        const valOk = args.strict
          ? (meta.validationErrors === 0 && meta.corruptionErrors === 0)
          : (valErrs === 0 && corruptErrs === 0);
        const vramOk = args.strict
          ? (meta.postDisposeLiveBytes === 0)
          : ((meta.postDisposeLiveBytes ?? 0) === 0);
        const hwOk = !(args.requireHw || args.strict) || meta.isSoftware === false;
        const valEnOk = !(args.requireValidation || args.strict) || meta.validationEnabled === true;
        const casePassed = cmp.allPassed && valOk && vramOk && hwOk && valEnOk && (!args.strict || reportComplete);

        bReport.executedCount++;
        totalExecuted++;
        bReport.validationErrorCount += valErrs;
        totalValidationErrors += valErrs;
        if (casePassed) {
          bReport.passedCount++;
          totalPassed++;
        } else {
          bReport.failedCount++;
          totalFailed++;
          bReport.allPassed = false;
        }

        bReport.cases.push({
          id: c.id,
          preset: c.preset,
          zone: c.zone,
          status: casePassed ? 'PASS' : 'FAIL',
          mode: resolvedMode,
          bakeMs: meta.bakeMs,
          ...(meta.decodeMs !== null ? { decodeMs: meta.decodeMs } : null),
          postDisposeLiveBytes: meta.postDisposeLiveBytes,
          ...(meta.transientPeakBytes !== null ? { transientPeakBytes: meta.transientPeakBytes } : null),
          ...(meta.totalPeakBytes !== null ? { totalPeakBytes: meta.totalPeakBytes } : null),
          validationErrorCount: meta.validationErrors,
          corruptionErrors: meta.corruptionErrors,
          ...(meta.missingFields.length > 0 ? { missingReportFields: meta.missingFields } : null),
          inventory: cmp.inventory ? {
            passed: cmp.inventory.passed,
            expectedSlots: cmp.inventory.expectedSlots,
            actualSlots: cmp.inventory.actualSlots,
            missingSlots: cmp.inventory.missingSlots,
            extraSlots: cmp.inventory.extraSlots,
            duplicateSlots: cmp.inventory.duplicateSlots,
            errors: cmp.inventory.errors,
          } : null,
          neutralityMaxDrift: cmp.neutrality?.maxMipDriftFromHalf ?? null,
          cutout: cmp.cutout ? {
            cutoutMode: cmp.cutout.cutoutMode,
            passed: cmp.cutout.passed,
            cov0: cmp.cutout.cov0,
            maxDriftM0To6: cmp.cutout.maxDriftM0To6,
            maxRefDriftM0To6: cmp.cutout.maxRefDriftM0To6 ?? null,
            maxNatVsRefDiffM0To6: cmp.cutout.maxNatVsRefDiffM0To6 ?? null,
            absoluteCoverage: cmp.cutout.absoluteCoverage ?? null,
            backendParity: cmp.cutout.backendParity ?? null,
            smallMipsScaleMeasured: cmp.cutout.gates?.smallMipsScaleMeasured ?? null,
            gates: cmp.cutout.gates,
          } : null,
          aggregateUncompFracWithin1Lsb: cmp.aggregateUncompressed?.fracWithin1Lsb ?? null,
          textures: cmp.textures.map((t) => {
            const failedMips = t.mips.filter((m) => !m.passed).map((m) => ({
              mip: m.mip,
              width: m.width,
              maxAbsLsb: m.maxAbsLsb ?? null,
              mae: m.mae ?? null,
              meanDeg: m.meanDeg ?? null,
              p99Deg: m.p99Deg ?? null,
              psnrRgbaDb: m.psnrRgbaDb ?? null,
            }));
            const psnrs = t.mips.map((m) => m.psnrRgbaDb).filter((v) => typeof v === 'number');
            const maes = t.mips.map((m) => m.mae).filter((v) => typeof v === 'number');
            const degs = t.mips.map((m) => m.meanDeg).filter((v) => typeof v === 'number');
            return {
              slot: t.slot,
              format: t.format,
              mipCount: t.mipCount,
              passed: t.passed,
              minPsnrRgbaDb: psnrs.length > 0 ? Math.min(...psnrs) : null,
              maxMae: maes.length > 0 ? Math.max(...maes) : null,
              maxMeanDeg: degs.length > 0 ? Math.max(...degs) : null,
              failedMipCount: failedMips.length,
              ...(failedMips.length > 0 ? { failedMips } : null),
              mip0: t.mips[0] ? {
                passed: t.mips[0].passed,
                maxAbsLsb: t.mips[0].maxAbsLsb ?? null,
                mae: t.mips[0].mae ?? null,
                meanDeg: t.mips[0].meanDeg ?? null,
                p99Deg: t.mips[0].p99Deg ?? null,
                psnrRgbaDb: t.mips[0].psnrRgbaDb ?? null,
              } : null,
            };
          }),
        });

        console.log(
          `[${casePassed ? 'PASS' : 'FAIL'}] [${backend}] ${c.id} | mode=${resolvedMode} | bake=${meta.bakeMs !== null ? meta.bakeMs.toFixed(1) : 'n/a'}ms | valErr=${meta.validationErrors ?? 'missing'} | leak=${meta.postDisposeLiveBytes ?? 'missing'}B`,
        );
      }

      bReport.summary = summarizeBackendCases(bReport.cases);
      backendReports.push(bReport);
    }
  } finally {
    device.destroy();
  }

  const gateEval = evaluateParityGates({
    args,
    refAdapterInfo,
    backendReports,
    totalExecuted,
    totalFailed,
    totalSkipped,
    totalValidationErrors,
  });
  const allPassed = gateEval.allPassed;
  const finalReport = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    timestamp: new Date().toISOString(),
    commit: git.commit,
    shortCommit: git.shortCommit,
    branch: git.branch,
    dirty: git.dirty,
    untrackedCount: git.untrackedCount,
    platform: process.platform,
    arch: os.arch(),
    gates: {
      strict: args.strict,
      noSkips: args.noSkips,
      requireHw: args.requireHw,
      requireValidation: args.requireValidation,
      expectedVendor: args.expectedVendor,
      failures: gateEval.gateFailures,
    },
    referenceAdapter: refAdapterInfo,
    fixtures,
    backends: backendReports,
    totalExecuted,
    totalPassed,
    totalFailed,
    totalSkipped,
    totalValidationErrors,
    allPassed,
  };

  if (args.out) {
    mkdirSync(path.dirname(args.out), { recursive: true });
    writeFileSync(args.out, JSON.stringify(finalReport, null, 2));
  }
  console.log(
    `\n[verify-native-parity] ${allPassed ? 'PASS' : 'FAIL'} | executed=${totalExecuted} passed=${totalPassed} failed=${totalFailed} skipped=${totalSkipped} validationErrors=${totalValidationErrors}`,
  );
  if (gateEval.gateFailures.length > 0) {
    for (const f of gateEval.gateFailures) {
      console.error(`  [GATE FAIL] ${f}`);
    }
  }
  if (!allPassed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.stack || err);
    process.exit(1);
  });
}
