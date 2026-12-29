#!/usr/bin/env node
// Synth-6K Shader Freshness & Pinned-Slang/DXC Determinism Verifier (tools/check-shader-freshness.mjs)
// Default mode (zero external binaries, runs in unit tests):
//   1. Every shaders/s6k/*.slang file (including shared headers) matches compile-report.json sourceHashes.
//   2. Every build/shaders/wgsl/*.wgsl matches wgslHashes AND S6K_WGSL[mod.key] byte-for-byte (LF-normalized).
//   3. src/compiled-wgsl.js matches compiledWgslJsSha256 with exact 1:1 module key parity.
//   4. Every build/shaders/spirv/*.spv, hlsl/*.hlsl (zero host #line paths!), and dxil/*.dxil matches recorded hashes.
//   5. native/generated/s6k_shader_abi.h matches recorded SHA-256 AND independent SPIR-V/HLSL reflection byte-for-byte.
// --rebuild mode (CI / local with pinned Slang v2026.24.2 via SLANGC_BIN and optional pinned dxc 1.9.0.5512 via DXC_BIN):
//   Recompiles every module in compile-report.json using shared SLANG_COMMON_FLAGS from cwd=rootDir:
//   - Asserts byte-for-byte WGSL, S6K_WGSL, and S6K_MICRO_DETAIL_WGSL parity.
//   - Asserts byte-for-byte SPIR-V and HLSL parity across all entries (and spirv-val --target-env vulkan1.2 if available).
//   - On Windows (or when dxc is present), checks dxc == 1.9.0.5512 and asserts byte-for-byte DXIL parity;
//     on Linux CI without dxc, verifies stored dxilHashes against on-disk build/shaders/dxil/*.dxil without requiring dxc.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PINNED_DXC_RELEASE,
  PINNED_SLANG_RELEASE,
  ROOT,
  SHADER_ABI_HEADER_REL,
  SPIRV_VAL_TARGET_ENV,
  buildShaderAbiHeader,
  buildSlangArgs,
  checkHlslForHostPaths,
  collectSlangSourceHashes,
  detectDxcVersion,
  detectSlangVersion,
  extractMicroDetailWgslLibrary,
  formatMicroDetailWgslJs,
  normalizeEntrySpec,
  normalizeLf,
  sha256Bytes,
  sha256Text,
  validateMicroDetailWgslLibrary,
} from './compile-portable-shaders.mjs';

let _importBustSeq = 0;

function firstDiffSummary(expected, actual) {
  const expLines = expected.split('\n');
  const actLines = actual.split('\n');
  const maxLines = Math.max(expLines.length, actLines.length);
  for (let i = 0; i < maxLines; i++) {
    if (expLines[i] !== actLines[i]) {
      const e = expLines[i] === undefined ? '<EOF>' : JSON.stringify(expLines[i].slice(0, 120));
      const a = actLines[i] === undefined ? '<EOF>' : JSON.stringify(actLines[i].slice(0, 120));
      return `first diff at line ${i + 1}: expected=${e}, actual=${a} (len ${expected.length} vs ${actual.length})`;
    }
  }
  return `length mismatch (${expected.length} vs ${actual.length})`;
}

function isBinaryAvailable(bin, versionArgs = ['--version']) {
  const res = spawnSync(bin, versionArgs, { encoding: 'utf8' });
  return !res.error && res.status === 0;
}

export async function checkShaderFreshness({
  rootDir = ROOT,
  rebuild = false,
  wgslOnly = false,
  slangcBin = process.env.SLANGC_BIN || 'slangc',
  spirvValBin = process.env.SPIRV_VAL_BIN || 'spirv-val',
  dxcBin = process.env.DXC_BIN || 'dxc',
} = {}) {
  const errors = [];
  const shaderDir = path.join(rootDir, 'shaders', 's6k');
  const outBase = path.join(rootDir, 'build', 'shaders');
  const wgslDir = path.join(outBase, 'wgsl');
  const spvDir = path.join(outBase, 'spirv');
  const hlslDir = path.join(outBase, 'hlsl');
  const dxilDir = path.join(outBase, 'dxil');
  const reportPath = path.join(outBase, 'compile-report.json');
  const compiledJsPath = path.join(rootDir, 'src', 'compiled-wgsl.js');

  if (!existsSync(reportPath)) {
    return { ok: false, errors: [`Missing compile-report.json at ${reportPath}`], checkedModules: 0 };
  }

  let report;
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch (err) {
    return { ok: false, errors: [`Failed to parse ${reportPath}: ${err.message}`], checkedModules: 0 };
  }

  if (!report || typeof report !== 'object' || !Array.isArray(report.modules) || report.modules.length === 0) {
    errors.push('compile-report.json is missing a non-empty "modules" array');
  }
  if (!report.sourceHashes || typeof report.sourceHashes !== 'object') {
    errors.push('compile-report.json is missing "sourceHashes" (re-run npm run compile-shaders)');
  }
  if (!report.wgslHashes || typeof report.wgslHashes !== 'object') {
    errors.push('compile-report.json is missing "wgslHashes" (re-run npm run compile-shaders)');
  }
  if (typeof report.compiledWgslJsSha256 !== 'string' || !report.compiledWgslJsSha256) {
    errors.push('compile-report.json is missing "compiledWgslJsSha256" (re-run npm run compile-shaders)');
  }

  // 1. Verify EVERY shaders/s6k/*.slang file (including shared headers) matches sourceHashes
  const actualSourceHashes = existsSync(shaderDir) ? collectSlangSourceHashes(shaderDir) : {};
  const actualSlangFiles = Object.keys(actualSourceHashes).sort();
  if (actualSlangFiles.length === 0) {
    errors.push(`No .slang files found in ${shaderDir}`);
  }
  if (report.sourceHashes && typeof report.sourceHashes === 'object') {
    const reportedSlangFiles = Object.keys(report.sourceHashes).sort();
    for (const name of actualSlangFiles) {
      if (!(name in report.sourceHashes)) {
        errors.push(`Unrecorded .slang source file in shaders/s6k/: ${name} (re-run npm run compile-shaders)`);
      } else if (report.sourceHashes[name] !== actualSourceHashes[name]) {
        errors.push(
          `Stale shader build: shaders/s6k/${name} SHA-256 changed `
          + `(recorded=${report.sourceHashes[name].slice(0, 12)}, actual=${actualSourceHashes[name].slice(0, 12)})`,
        );
      }
    }
    for (const name of reportedSlangFiles) {
      if (!(name in actualSourceHashes)) {
        errors.push(`compile-report.json references deleted .slang file: ${name}`);
      }
    }
  }

  // 2. Load src/compiled-wgsl.js & check SHA-256 + key parity
  let S6K_WGSL = null;
  if (!existsSync(compiledJsPath)) {
    errors.push(`Missing compiled WGSL bundle: ${compiledJsPath}`);
  } else {
    const compiledJsRaw = readFileSync(compiledJsPath, 'utf8');
    const actualJsHash = sha256Text(compiledJsRaw);
    if (report.compiledWgslJsSha256 && report.compiledWgslJsSha256 !== actualJsHash) {
      errors.push(
        `src/compiled-wgsl.js SHA-256 mismatch `
        + `(recorded=${report.compiledWgslJsSha256.slice(0, 12)}, actual=${actualJsHash.slice(0, 12)})`,
      );
    }
    try {
      const modUrl = `${pathToFileURL(compiledJsPath).href}?freshness=${Date.now()}_${++_importBustSeq}`;
      const loaded = await import(modUrl);
      S6K_WGSL = loaded.S6K_WGSL;
      if (!S6K_WGSL || typeof S6K_WGSL !== 'object') {
        errors.push('src/compiled-wgsl.js did not export S6K_WGSL object');
      }
    } catch (err) {
      errors.push(`Failed to import src/compiled-wgsl.js: ${err.message}`);
    }
  }

  // 3. Verify build/shaders/wgsl/*.wgsl hashes AND byte-for-byte parity with S6K_WGSL[mod.key]
  const expectedWgslFiles = new Set();
  const expectedKeys = new Set();
  const expectedEntries = [];
  if (Array.isArray(report.modules)) {
    for (const mod of report.modules) {
      const stem = mod.file.replace(/\.slang$/, '');
      const wgslName = `${stem}.wgsl`;
      const wgslPath = path.join(wgslDir, wgslName);
      expectedWgslFiles.add(wgslName);
      expectedKeys.add(mod.key);
      if (Array.isArray(mod.entries)) {
        for (const e of mod.entries) {
          expectedEntries.push({ file: mod.file, ...normalizeEntrySpec(e.entry ? { name: e.entry, stage: e.stage } : e) });
        }
      }

      if (!existsSync(wgslPath)) {
        errors.push(`Missing compiled WGSL artifact: build/shaders/wgsl/${wgslName}`);
        continue;
      }
      const wgslDisk = normalizeLf(readFileSync(wgslPath, 'utf8'));
      const wgslHash = sha256Text(wgslDisk);
      if (report.wgslHashes && report.wgslHashes[wgslName] !== wgslHash) {
        errors.push(
          `build/shaders/wgsl/${wgslName} SHA-256 mismatch `
          + `(recorded=${String(report.wgslHashes[wgslName]).slice(0, 12)}, actual=${wgslHash.slice(0, 12)})`,
        );
      }
      if (S6K_WGSL) {
        if (!(mod.key in S6K_WGSL)) {
          errors.push(`src/compiled-wgsl.js is missing key "${mod.key}" for ${mod.file}`);
        } else {
          const bundled = normalizeLf(String(S6K_WGSL[mod.key]));
          if (bundled !== wgslDisk) {
            errors.push(
              `S6K_WGSL.${mod.key} differs from build/shaders/wgsl/${wgslName}: ${firstDiffSummary(wgslDisk, bundled)}`,
            );
          }
        }
      }
    }
  }

  if (existsSync(wgslDir)) {
    const diskWgslFiles = readdirSync(wgslDir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith('.wgsl'))
      .map((d) => d.name)
      .sort();
    for (const name of diskWgslFiles) {
      if (!expectedWgslFiles.has(name)) {
        errors.push(`Unexpected extra WGSL file not listed in compile-report.json: build/shaders/wgsl/${name}`);
      }
    }
  }
  if (report.wgslHashes && typeof report.wgslHashes === 'object') {
    for (const name of Object.keys(report.wgslHashes)) {
      if (!expectedWgslFiles.has(name)) {
        errors.push(`compile-report.json wgslHashes contains unknown module: ${name}`);
      }
    }
  }
  if (S6K_WGSL) {
    for (const k of Object.keys(S6K_WGSL)) {
      if (!expectedKeys.has(k)) {
        errors.push(`src/compiled-wgsl.js exports extra unrecorded key: "${k}"`);
      }
    }
  }

  // 3b. Verify extracted standalone WGSL libraries (e.g. src/s6k-micro-detail-wgsl.js)
  let checkedLibraries = 0;
  const loadedLibraries = new Map();
  if (!report.wgslLibraries || typeof report.wgslLibraries !== 'object' || Object.keys(report.wgslLibraries).length === 0) {
    errors.push('compile-report.json is missing "wgslLibraries" metadata (re-run npm run compile-shaders)');
  } else {
    for (const [relPath, meta] of Object.entries(report.wgslLibraries)) {
      checkedLibraries++;
      const libAbsPath = path.join(rootDir, relPath);
      if (!existsSync(libAbsPath)) {
        errors.push(`Missing generated WGSL library: ${relPath}`);
        continue;
      }
      const libJsRaw = normalizeLf(readFileSync(libAbsPath, 'utf8'));
      const actualJsSha = sha256Text(libJsRaw);
      if (meta.jsSha256 && meta.jsSha256 !== actualJsSha) {
        errors.push(
          `${relPath} SHA-256 mismatch `
          + `(recorded=${String(meta.jsSha256).slice(0, 12)}, actual=${actualJsSha.slice(0, 12)})`,
        );
      }

      let exportedWgsl = null;
      try {
        const modUrl = `${pathToFileURL(libAbsPath).href}?freshness=${Date.now()}_${++_importBustSeq}`;
        const loaded = await import(modUrl);
        exportedWgsl = typeof loaded.S6K_MICRO_DETAIL_WGSL === 'string'
          ? normalizeLf(loaded.S6K_MICRO_DETAIL_WGSL)
          : null;
        if (!exportedWgsl) {
          errors.push(`${relPath} did not export non-empty string S6K_MICRO_DETAIL_WGSL`);
        }
      } catch (err) {
        errors.push(`Failed to import ${relPath}: ${err.message}`);
      }

      if (exportedWgsl) {
        loadedLibraries.set(relPath, { meta, exportedWgsl, libJsRaw });
        const actualWgslSha = sha256Text(exportedWgsl);
        if (meta.wgslSha256 && meta.wgslSha256 !== actualWgslSha) {
          errors.push(
            `${relPath} S6K_MICRO_DETAIL_WGSL SHA-256 mismatch `
            + `(recorded=${String(meta.wgslSha256).slice(0, 12)}, actual=${actualWgslSha.slice(0, 12)})`,
          );
        }

        const val = validateMicroDetailWgslLibrary(exportedWgsl);
        if (!val.ok) {
          for (const verr of val.errors) {
            errors.push(`${relPath} library validation: ${verr}`);
          }
        }

        const srcWgslPath = path.join(wgslDir, meta.sourceWgsl);
        if (existsSync(srcWgslPath)) {
          try {
            const diskSrcWgsl = normalizeLf(readFileSync(srcWgslPath, 'utf8'));
            const reExtracted = extractMicroDetailWgslLibrary(diskSrcWgsl);
            if (reExtracted.wgsl !== exportedWgsl) {
              errors.push(
                `${relPath} S6K_MICRO_DETAIL_WGSL differs from extracted build/shaders/wgsl/${meta.sourceWgsl}: `
                + firstDiffSummary(reExtracted.wgsl, exportedWgsl),
              );
            }
            const expectedJs = formatMicroDetailWgslJs(reExtracted.wgsl);
            if (expectedJs !== libJsRaw) {
              errors.push(
                `${relPath} file content differs from canonical extracted output: `
                + firstDiffSummary(expectedJs, libJsRaw),
              );
            }
          } catch (err) {
            errors.push(`Failed to extract ${relPath} from ${meta.sourceWgsl}: ${err.message}`);
          }
        }
      }
    }
  }

  // 3c. Verify SPIR-V, HLSL (zero host #line paths!), DXIL hashes, and native/generated/s6k_shader_abi.h
  let checkedSpirv = 0;
  let checkedHlsl = 0;
  let checkedDxil = 0;
  if (!wgslOnly && !report.wgslOnly) {
    if (report.spirvHashes && typeof report.spirvHashes === 'object' && Object.keys(report.spirvHashes).length > 0) {
      for (const { name: ep } of expectedEntries) {
        const spvName = `${ep}.spv`;
        const spvPath = path.join(spvDir, spvName);
        if (!existsSync(spvPath)) {
          errors.push(`Missing compiled SPIR-V artifact: build/shaders/spirv/${spvName}`);
          continue;
        }
        const actual = sha256Bytes(readFileSync(spvPath));
        if (report.spirvHashes[spvName] !== actual) {
          errors.push(
            `build/shaders/spirv/${spvName} SHA-256 mismatch `
            + `(recorded=${String(report.spirvHashes[spvName]).slice(0, 12)}, actual=${actual.slice(0, 12)})`,
          );
        }
        checkedSpirv++;
      }
    } else {
      errors.push('compile-report.json is missing "spirvHashes" (re-run npm run compile-shaders)');
    }

    if (report.hlslHashes && typeof report.hlslHashes === 'object' && Object.keys(report.hlslHashes).length > 0) {
      for (const { name: ep } of expectedEntries) {
        const hlslName = `${ep}.hlsl`;
        const hlslPath = path.join(hlslDir, hlslName);
        if (!existsSync(hlslPath)) {
          errors.push(`Missing compiled HLSL artifact: build/shaders/hlsl/${hlslName}`);
          continue;
        }
        const hlslText = normalizeLf(readFileSync(hlslPath, 'utf8'));
        const actual = sha256Text(hlslText);
        if (report.hlslHashes[hlslName] !== actual) {
          errors.push(
            `build/shaders/hlsl/${hlslName} SHA-256 mismatch `
            + `(recorded=${String(report.hlslHashes[hlslName]).slice(0, 12)}, actual=${actual.slice(0, 12)})`,
          );
        }
        const hostHits = checkHlslForHostPaths(hlslText, `build/shaders/hlsl/${hlslName}`);
        for (const h of hostHits) errors.push(h);
        checkedHlsl++;
      }
    } else {
      errors.push('compile-report.json is missing "hlslHashes" (re-run npm run compile-shaders)');
    }

    if (report.dxilHashes && typeof report.dxilHashes === 'object' && Object.keys(report.dxilHashes).length > 0) {
      for (const { name: ep } of expectedEntries) {
        const dxilName = `${ep}.dxil`;
        const dxilPath = path.join(dxilDir, dxilName);
        if (!existsSync(dxilPath)) {
          errors.push(`Missing compiled DXIL artifact: build/shaders/dxil/${dxilName}`);
          continue;
        }
        const actual = sha256Bytes(readFileSync(dxilPath));
        if (report.dxilHashes[dxilName] !== actual) {
          errors.push(
            `build/shaders/dxil/${dxilName} SHA-256 mismatch `
            + `(recorded=${String(report.dxilHashes[dxilName]).slice(0, 12)}, actual=${actual.slice(0, 12)})`,
          );
        }
        checkedDxil++;
      }
    } else {
      errors.push('compile-report.json is missing "dxilHashes" (re-run npm run compile-shaders)');
    }

    // Verify native/generated/s6k_shader_abi.h freshness & deterministic reflection parity
    const abiRel = report.shaderAbiHeaderPath || SHADER_ABI_HEADER_REL;
    const abiAbs = path.join(rootDir, abiRel);
    if (!existsSync(abiAbs)) {
      errors.push(`Missing generated shader ABI header: ${abiRel}`);
    } else {
      const abiDisk = normalizeLf(readFileSync(abiAbs, 'utf8'));
      const abiSha = sha256Text(abiDisk);
      if (!report.shaderAbiHeaderSha256 || report.shaderAbiHeaderSha256 !== abiSha) {
        errors.push(
          `${abiRel} SHA-256 mismatch `
          + `(recorded=${String(report.shaderAbiHeaderSha256).slice(0, 12)}, actual=${abiSha.slice(0, 12)})`,
        );
      }
      if (checkedSpirv === expectedEntries.length && checkedHlsl === expectedEntries.length) {
        try {
          const regenerated = buildShaderAbiHeader({
            rootDir,
            slangVersion: report.slangVersion || PINNED_SLANG_RELEASE,
            dxcVersion: report.dxcVersion || PINNED_DXC_RELEASE,
          });
          if (regenerated.headerText !== abiDisk) {
            errors.push(`${abiRel} differs from live SPIR-V/HLSL reflection: ${firstDiffSummary(regenerated.headerText, abiDisk)}`);
          }
        } catch (err) {
          errors.push(`Independent SPIR-V/HLSL reflection check failed: ${err.message}`);
        }
      }
    }
  }

  // 4. Optional --rebuild verification using pinned Slang compiler (and pinned DXC when available)
  let rebuildSlangVersion = null;
  let rebuildDxcVersion = null;
  if (rebuild && Array.isArray(report.modules)) {
    try {
      rebuildSlangVersion = detectSlangVersion(slangcBin, { enforcePinned: true });
    } catch (err) {
      errors.push(`--rebuild ${err.message}`);
    }

    const canRunSpirvVal = !wgslOnly && isBinaryAvailable(spirvValBin, ['--version']);
    const tryDxc = !wgslOnly && (Boolean(process.env.DXC_BIN) || process.platform === 'win32') && isBinaryAvailable(dxcBin, ['--version']);
    let canRunDxc = false;
    if (tryDxc) {
      try {
        rebuildDxcVersion = detectDxcVersion(dxcBin, { enforcePinned: true });
        canRunDxc = true;
      } catch (err) {
        errors.push(`--rebuild ${err.message}`);
      }
    }

    if (rebuildSlangVersion) {
      const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-shader-freshness-'));
      try {
        for (const mod of report.modules) {
          const stem = mod.file.replace(/\.slang$/, '');
          const wgslName = `${stem}.wgsl`;
          const diskWgslPath = path.join(wgslDir, wgslName);
          const tmpWgslPath = path.join(tmpDir, wgslName);

          const res = spawnSync(slangcBin, buildSlangArgs(mod.file, ['-target', 'wgsl', '-o', tmpWgslPath]), {
            encoding: 'utf8',
            cwd: rootDir,
          });
          if (res.error) {
            errors.push(`--rebuild slangc error on ${mod.file}: ${res.error.message}`);
            continue;
          }
          if (res.status !== 0) {
            errors.push(`--rebuild slangc failed on ${mod.file} (code=${res.status}): ${(res.stderr || res.stdout || '').trim()}`);
            continue;
          }
          const rebuilt = normalizeLf(readFileSync(tmpWgslPath, 'utf8'));
          if (existsSync(diskWgslPath)) {
            const disk = normalizeLf(readFileSync(diskWgslPath, 'utf8'));
            if (rebuilt !== disk) {
              errors.push(
                `--rebuild drift vs build/shaders/wgsl/${wgslName} (slangc=${rebuildSlangVersion}): ${firstDiffSummary(rebuilt, disk)}`,
              );
            }
          }
          if (S6K_WGSL && mod.key in S6K_WGSL) {
            const bundled = normalizeLf(String(S6K_WGSL[mod.key]));
            if (rebuilt !== bundled) {
              errors.push(
                `--rebuild drift vs src/compiled-wgsl.js S6K_WGSL.${mod.key} (slangc=${rebuildSlangVersion}): ${firstDiffSummary(rebuilt, bundled)}`,
              );
            }
          }
          if (mod.libraryOut && loadedLibraries.has(mod.libraryOut)) {
            try {
              const { exportedWgsl, libJsRaw } = loadedLibraries.get(mod.libraryOut);
              const reExtracted = extractMicroDetailWgslLibrary(rebuilt);
              if (reExtracted.wgsl !== exportedWgsl) {
                errors.push(
                  `--rebuild drift vs ${mod.libraryOut} S6K_MICRO_DETAIL_WGSL (slangc=${rebuildSlangVersion}): `
                  + firstDiffSummary(reExtracted.wgsl, exportedWgsl),
                );
              }
              const expectedJs = formatMicroDetailWgslJs(reExtracted.wgsl);
              if (expectedJs !== libJsRaw) {
                errors.push(
                  `--rebuild drift vs ${mod.libraryOut} (slangc=${rebuildSlangVersion}): `
                  + firstDiffSummary(expectedJs, libJsRaw),
                );
              }
            } catch (err) {
              errors.push(`--rebuild library extraction failed for ${mod.libraryOut}: ${err.message}`);
            }
          }

          if (wgslOnly || !Array.isArray(mod.entries)) continue;

          for (const rawEp of mod.entries) {
            const { name: ep, stage } = normalizeEntrySpec(rawEp.entry ? { name: rawEp.entry, stage: rawEp.stage } : rawEp);
            const hlslProfile = stage === 'fragment' ? 'ps_6_0' : 'cs_6_0';

            // Rebuild SPIR-V + byte-exact compare + optional spirv-val --target-env vulkan1.2
            const tmpSpvPath = path.join(tmpDir, `${ep}.spv`);
            const spvRes = spawnSync(slangcBin, buildSlangArgs(mod.file, ['-target', 'spirv', '-entry', ep, '-o', tmpSpvPath]), {
              encoding: 'utf8',
              cwd: rootDir,
            });
            if (spvRes.error || spvRes.status !== 0) {
              errors.push(`--rebuild spirv failed on ${ep}: ${spvRes.error?.message || spvRes.stderr || spvRes.stdout}`);
            } else {
              if (canRunSpirvVal) {
                const valRes = spawnSync(spirvValBin, ['--target-env', SPIRV_VAL_TARGET_ENV, tmpSpvPath], { encoding: 'utf8' });
                if (valRes.status !== 0) {
                  errors.push(`--rebuild spirv-val (${SPIRV_VAL_TARGET_ENV}) failed on ${ep}: ${(valRes.stderr || valRes.stdout || '').trim()}`);
                }
              }
              const diskSpv = path.join(spvDir, `${ep}.spv`);
              if (existsSync(diskSpv)) {
                const a = readFileSync(tmpSpvPath);
                const b = readFileSync(diskSpv);
                if (!a.equals(b)) {
                  errors.push(`--rebuild drift vs build/shaders/spirv/${ep}.spv (${a.byteLength} B vs ${b.byteLength} B)`);
                }
              }
            }

            // Rebuild HLSL + byte-exact compare + optional DXIL rebuild when dxc is installed
            const tmpHlslPath = path.join(tmpDir, `${ep}.hlsl`);
            const hlslRes = spawnSync(
              slangcBin,
              buildSlangArgs(mod.file, ['-target', 'hlsl', '-profile', hlslProfile, '-entry', ep, '-o', tmpHlslPath]),
              { encoding: 'utf8', cwd: rootDir },
            );
            if (hlslRes.error || hlslRes.status !== 0) {
              errors.push(`--rebuild hlsl failed on ${ep}: ${hlslRes.error?.message || hlslRes.stderr || hlslRes.stdout}`);
            } else {
              const rebuiltHlsl = normalizeLf(readFileSync(tmpHlslPath, 'utf8'));
              const hostHits = checkHlslForHostPaths(rebuiltHlsl, `rebuilt ${ep}.hlsl`);
              for (const h of hostHits) errors.push(h);
              const diskHlsl = path.join(hlslDir, `${ep}.hlsl`);
              if (existsSync(diskHlsl)) {
                const disk = normalizeLf(readFileSync(diskHlsl, 'utf8'));
                if (rebuiltHlsl !== disk) {
                  errors.push(`--rebuild drift vs build/shaders/hlsl/${ep}.hlsl: ${firstDiffSummary(rebuiltHlsl, disk)}`);
                }
              }

              if (canRunDxc) {
                const tmpDxilPath = path.join(tmpDir, `${ep}.dxil`);
                const dxcRes = spawnSync(dxcBin, ['-O2', '-T', hlslProfile, '-E', ep, tmpHlslPath, '-Fo', tmpDxilPath], {
                  encoding: 'utf8',
                  cwd: rootDir,
                });
                if (dxcRes.error || dxcRes.status !== 0) {
                  errors.push(`--rebuild dxc failed on ${ep}: ${dxcRes.error?.message || dxcRes.stderr || dxcRes.stdout}`);
                } else {
                  const diskDxil = path.join(dxilDir, `${ep}.dxil`);
                  if (existsSync(diskDxil)) {
                    const a = readFileSync(tmpDxilPath);
                    const b = readFileSync(diskDxil);
                    if (!a.equals(b)) {
                      errors.push(`--rebuild drift vs build/shaders/dxil/${ep}.dxil (${a.byteLength} B vs ${b.byteLength} B)`);
                    }
                  }
                }
              }
            }
          }
        }
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    checkedSources: actualSlangFiles.length,
    checkedModules: Array.isArray(report.modules) ? report.modules.length : 0,
    checkedLibraries,
    checkedSpirv,
    checkedHlsl,
    checkedDxil,
    slangVersion: report.slangVersion ?? null,
    dxcVersion: report.dxcVersion ?? null,
    pinnedSlangRelease: report.pinnedSlangRelease ?? PINNED_SLANG_RELEASE,
    pinnedDxcRelease: report.pinnedDxcRelease ?? PINNED_DXC_RELEASE,
    rebuildSlangVersion,
    rebuildDxcVersion,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('Usage: node tools/check-shader-freshness.mjs [--rebuild] [--wgsl-only]');
    process.exit(0);
  }
  const rebuild = args.has('--rebuild');
  const wgslOnly = args.has('--wgsl-only');
  const result = await checkShaderFreshness({ rebuild, wgslOnly });
  if (!result.ok) {
    console.error(`Shader freshness check FAILED (${result.errors.length} issue(s)):`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  const dxcTag = result.rebuildDxcVersion ? `, dxc ${result.rebuildDxcVersion}` : '';
  const modeLabel = rebuild
    ? `REBUILD BYTE-EXACT (slangc ${result.rebuildSlangVersion}${dxcTag})`
    : `HASH + BUNDLE PARITY (recorded slangc ${result.slangVersion || 'unknown'}, dxc ${result.dxcVersion || 'unknown'})`;
  console.log(
    `[OK] Shader freshness passed [${modeLabel}]: `
    + `${result.checkedSources} .slang sources, ${result.checkedModules} WGSL modules, `
    + `${result.checkedSpirv} SPIR-V, ${result.checkedHlsl} HLSL, ${result.checkedDxil} DXIL, ABI header & src/compiled-wgsl.js in sync.`,
  );
}
