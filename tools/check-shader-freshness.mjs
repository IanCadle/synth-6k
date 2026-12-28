#!/usr/bin/env node
// Synth-6K Shader Freshness & Pinned-Slang Determinism Verifier (tools/check-shader-freshness.mjs)
// Default mode (zero external binaries, runs in unit tests):
//   1. Every shaders/s6k/*.slang file (including shared headers) matches compile-report.json sourceHashes.
//   2. Every build/shaders/wgsl/*.wgsl matches wgslHashes AND S6K_WGSL[mod.key] byte-for-byte (LF-normalized).
//   3. src/compiled-wgsl.js matches compiledWgslJsSha256 with exact 1:1 module key parity.
// --rebuild mode (CI / local with pinned Slang v2026.24.2 via SLANGC_BIN):
//   Recompiles every module in compile-report.json to a temp directory via `slangc -I shaders/s6k -target wgsl`
//   and asserts byte-for-byte equality against BOTH build/shaders/wgsl/<stem>.wgsl AND S6K_WGSL[mod.key].

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PINNED_SLANG_RELEASE,
  ROOT,
  collectSlangSourceHashes,
  extractMicroDetailWgslLibrary,
  formatMicroDetailWgslJs,
  normalizeLf,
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

export async function checkShaderFreshness({
  rootDir = ROOT,
  rebuild = false,
  slangcBin = process.env.SLANGC_BIN || 'slangc',
} = {}) {
  const errors = [];
  const shaderDir = path.join(rootDir, 'shaders', 's6k');
  const wgslDir = path.join(rootDir, 'build', 'shaders', 'wgsl');
  const reportPath = path.join(rootDir, 'build', 'shaders', 'compile-report.json');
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
  if (Array.isArray(report.modules)) {
    for (const mod of report.modules) {
      const stem = mod.file.replace(/\.slang$/, '');
      const wgslName = `${stem}.wgsl`;
      const wgslPath = path.join(wgslDir, wgslName);
      expectedWgslFiles.add(wgslName);
      expectedKeys.add(mod.key);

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

        // Strict token / namespace / facade validation
        const val = validateMicroDetailWgslLibrary(exportedWgsl);
        if (!val.ok) {
          for (const verr of val.errors) {
            errors.push(`${relPath} library validation: ${verr}`);
          }
        }

        // Re-extract from disk source WGSL and assert byte-exact parity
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

  // 4. Optional --rebuild verification using pinned Slang compiler
  let rebuildSlangVersion = null;
  if (rebuild && Array.isArray(report.modules)) {
    const verRes = spawnSync(slangcBin, ['-v'], { encoding: 'utf8' });
    if (verRes.error) {
      errors.push(`--rebuild failed to execute ${slangcBin} -v: ${verRes.error.message}`);
    } else if (verRes.status !== 0) {
      errors.push(`--rebuild ${slangcBin} -v failed (code=${verRes.status}): ${(verRes.stderr || verRes.stdout || '').trim()}`);
    } else {
      rebuildSlangVersion = `${verRes.stdout || ''}\n${verRes.stderr || ''}`.trim().split(/\r?\n/)[0].trim();
      const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-shader-freshness-'));
      try {
        for (const mod of report.modules) {
          const srcPath = path.join(shaderDir, mod.file);
          const stem = mod.file.replace(/\.slang$/, '');
          const wgslName = `${stem}.wgsl`;
          const diskWgslPath = path.join(wgslDir, wgslName);
          const tmpWgslPath = path.join(tmpDir, wgslName);

          const res = spawnSync(slangcBin, [srcPath, '-I', shaderDir, '-target', 'wgsl', '-o', tmpWgslPath], {
            encoding: 'utf8',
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
    slangVersion: report.slangVersion ?? null,
    pinnedSlangRelease: report.pinnedSlangRelease ?? PINNED_SLANG_RELEASE,
    rebuildSlangVersion,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('Usage: node tools/check-shader-freshness.mjs [--rebuild]');
    process.exit(0);
  }
  const rebuild = args.has('--rebuild');
  const result = await checkShaderFreshness({ rebuild });
  if (!result.ok) {
    console.error(`Shader freshness check FAILED (${result.errors.length} issue(s)):`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  const modeLabel = rebuild
    ? `REBUILD BYTE-EXACT (slangc ${result.rebuildSlangVersion})`
    : `HASH + BUNDLE PARITY (recorded slangc ${result.slangVersion || 'unknown'})`;
  console.log(
    `[OK] Shader freshness passed [${modeLabel}]: `
    + `${result.checkedSources} .slang sources, ${result.checkedModules} WGSL modules & src/compiled-wgsl.js in sync.`,
  );
}
