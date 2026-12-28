// Synth-6K v6.4.1 Shader Freshness & Bundle Parity Test Suite (test/shader-freshness.test.mjs)
// Pure-CPU, zero external binaries required:
//  1. Verifies every shaders/s6k/*.slang (including shared headers) matches compile-report.json sourceHashes.
//  2. Verifies every build/shaders/wgsl/*.wgsl matches wgslHashes and S6K_WGSL[key] byte-for-byte.
//  3. Verifies mutating a temporary copy of a .slang entry, a shared .slang header, a .wgsl artifact,
//     or src/compiled-wgsl.js triggers a clean, actionable failure.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkShaderFreshness } from '../tools/check-shader-freshness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function stageTempShaderTree() {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 's6k-freshness-test-'));
  mkdirSync(path.join(tmpRoot, 'shaders'), { recursive: true });
  mkdirSync(path.join(tmpRoot, 'build', 'shaders'), { recursive: true });
  mkdirSync(path.join(tmpRoot, 'src'), { recursive: true });
  cpSync(path.join(ROOT, 'shaders', 's6k'), path.join(tmpRoot, 'shaders', 's6k'), { recursive: true });
  cpSync(path.join(ROOT, 'build', 'shaders', 'wgsl'), path.join(tmpRoot, 'build', 'shaders', 'wgsl'), { recursive: true });
  cpSync(path.join(ROOT, 'build', 'shaders', 'compile-report.json'), path.join(tmpRoot, 'build', 'shaders', 'compile-report.json'));
  cpSync(path.join(ROOT, 'src', 'compiled-wgsl.js'), path.join(tmpRoot, 'src', 'compiled-wgsl.js'));
  return tmpRoot;
}

test('1. Repository shaders/s6k/*.slang, build/shaders/wgsl/*.wgsl & src/compiled-wgsl.js are fresh and byte-identical', async () => {
  const res = await checkShaderFreshness({ rootDir: ROOT });
  assert.equal(res.ok, true, `Shader freshness failed:\n${res.errors.join('\n')}`);
  assert.ok(res.checkedSources >= 15, `Expected >= 15 .slang files (incl. shared headers), got ${res.checkedSources}`);
  assert.equal(res.checkedModules, 13, `Expected 13 shader modules, got ${res.checkedModules}`);
  assert.ok(res.slangVersion, 'Expected compile-report.json to record slangVersion');

  // Verify CLI exits 0 cleanly
  const cliRes = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'check-shader-freshness.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(cliRes.status, 0, `CLI exited ${cliRes.status}:\n${cliRes.stderr}\n${cliRes.stdout}`);
  assert.match(cliRes.stdout, /Shader freshness passed/);
});

test('2. Mutating a .slang entry module, shared .slang header, .wgsl file, or compiled-wgsl.js fails cleanly', async () => {
  const tmpRoot = stageTempShaderTree();
  try {
    // Pristine copy must pass
    const baseline = await checkShaderFreshness({ rootDir: tmpRoot });
    assert.equal(baseline.ok, true, `Baseline temp copy failed:\n${baseline.errors.join('\n')}`);

    // 2a. Mutate an entry .slang module
    const dtcwtPath = path.join(tmpRoot, 'shaders', 's6k', 's6k_dtcwt.slang');
    const origDtcwt = readFileSync(dtcwtPath, 'utf8');
    writeFileSync(dtcwtPath, `${origDtcwt}\n// drift-test\n`, 'utf8');
    const driftEntry = await checkShaderFreshness({ rootDir: tmpRoot });
    assert.equal(driftEntry.ok, false, 'Mutating s6k_dtcwt.slang must fail freshness check');
    assert.ok(driftEntry.errors.some((e) => e.includes('s6k_dtcwt.slang')), driftEntry.errors.join('\n'));
    writeFileSync(dtcwtPath, origDtcwt, 'utf8');

    // 2b. Mutate a shared header .slang file (s6k_common.slang)
    const commonPath = path.join(tmpRoot, 'shaders', 's6k', 's6k_common.slang');
    const origCommon = readFileSync(commonPath, 'utf8');
    writeFileSync(commonPath, `${origCommon}\n// shared-header-drift\n`, 'utf8');
    const driftHeader = await checkShaderFreshness({ rootDir: tmpRoot });
    assert.equal(driftHeader.ok, false, 'Mutating shared header s6k_common.slang must fail freshness check');
    assert.ok(driftHeader.errors.some((e) => e.includes('s6k_common.slang')), driftHeader.errors.join('\n'));
    writeFileSync(commonPath, origCommon, 'utf8');

    // 2c. Mutate a compiled .wgsl artifact
    const astcWgslPath = path.join(tmpRoot, 'build', 'shaders', 'wgsl', 's6k_astc.wgsl');
    const origAstcWgsl = readFileSync(astcWgslPath, 'utf8');
    writeFileSync(astcWgslPath, `${origAstcWgsl}\n// wgsl-drift\n`, 'utf8');
    const driftWgsl = await checkShaderFreshness({ rootDir: tmpRoot });
    assert.equal(driftWgsl.ok, false, 'Mutating build/shaders/wgsl/s6k_astc.wgsl must fail freshness check');
    assert.ok(driftWgsl.errors.some((e) => e.includes('s6k_astc.wgsl')), driftWgsl.errors.join('\n'));
    assert.ok(driftWgsl.errors.some((e) => e.includes('S6K_WGSL.ASTC')), driftWgsl.errors.join('\n'));
    writeFileSync(astcWgslPath, origAstcWgsl, 'utf8');

    // 2d. Mutate src/compiled-wgsl.js directly
    const compiledJsPath = path.join(tmpRoot, 'src', 'compiled-wgsl.js');
    const origCompiledJs = readFileSync(compiledJsPath, 'utf8');
    writeFileSync(compiledJsPath, `${origCompiledJs}\n// js-bundle-drift\n`, 'utf8');
    const driftJs = await checkShaderFreshness({ rootDir: tmpRoot });
    assert.equal(driftJs.ok, false, 'Mutating src/compiled-wgsl.js must fail freshness check');
    assert.ok(driftJs.errors.some((e) => e.includes('compiled-wgsl.js')), driftJs.errors.join('\n'));
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
