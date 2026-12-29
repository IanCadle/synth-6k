// Synth-6K v7.0 Shader Freshness, Zero-Host-Path HLSL & Native ABI Reflection Test Suite
// Pure-CPU, zero external binaries required:
//  1. Verifies every shaders/s6k/*.slang (including shared headers) matches compile-report.json sourceHashes.
//  2. Verifies all 21 build/shaders/wgsl/*.wgsl match wgslHashes and S6K_WGSL[key] byte-for-byte.
//  3. Verifies all 52 SPIR-V, HLSL (0 host paths / #line directives!), DXIL hashes, and native/generated/s6k_shader_abi.h
//     (29 Phase-1 kernels, 33 DX12 PSO specs, independent SPIR-V & HLSL reflection).
//  4. Verifies 0 inline WGSL shaders remain in src/s6k-baker.js.
//  5. Verifies mutating .slang, shared header, .wgsl, .hlsl, compiled-wgsl.js, micro-detail lib, or s6k_shader_abi.h fails cleanly.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkShaderFreshness } from '../tools/check-shader-freshness.mjs';
import {
  PINNED_DXC_RELEASE,
  PINNED_SLANG_RELEASE,
  SHADER_ABI_HEADER_REL,
  checkHlslForHostPaths,
  validateMicroDetailWgslLibrary,
} from '../tools/compile-portable-shaders.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function stageTempShaderTree() {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 's6k-freshness-test-'));
  mkdirSync(path.join(tmpRoot, 'shaders'), { recursive: true });
  mkdirSync(path.join(tmpRoot, 'build', 'shaders'), { recursive: true });
  mkdirSync(path.join(tmpRoot, 'src'), { recursive: true });
  mkdirSync(path.join(tmpRoot, 'native', 'generated'), { recursive: true });
  cpSync(path.join(ROOT, 'shaders', 's6k'), path.join(tmpRoot, 'shaders', 's6k'), { recursive: true });
  cpSync(path.join(ROOT, 'build', 'shaders', 'wgsl'), path.join(tmpRoot, 'build', 'shaders', 'wgsl'), { recursive: true });
  cpSync(path.join(ROOT, 'build', 'shaders', 'spirv'), path.join(tmpRoot, 'build', 'shaders', 'spirv'), { recursive: true });
  cpSync(path.join(ROOT, 'build', 'shaders', 'hlsl'), path.join(tmpRoot, 'build', 'shaders', 'hlsl'), { recursive: true });
  cpSync(path.join(ROOT, 'build', 'shaders', 'dxil'), path.join(tmpRoot, 'build', 'shaders', 'dxil'), { recursive: true });
  cpSync(path.join(ROOT, 'build', 'shaders', 'compile-report.json'), path.join(tmpRoot, 'build', 'shaders', 'compile-report.json'));
  cpSync(path.join(ROOT, 'src', 'compiled-wgsl.js'), path.join(tmpRoot, 'src', 'compiled-wgsl.js'));
  cpSync(path.join(ROOT, 'src', 's6k-micro-detail-wgsl.js'), path.join(tmpRoot, 'src', 's6k-micro-detail-wgsl.js'));
  cpSync(path.join(ROOT, SHADER_ABI_HEADER_REL), path.join(tmpRoot, SHADER_ABI_HEADER_REL));
  return tmpRoot;
}

test('1. Repository shaders/s6k/*.slang, 21 WGSL modules, 52 SPIR-V/HLSL/DXIL, compiled-wgsl.js & s6k_shader_abi.h are fresh and byte-identical', async () => {
  const res = await checkShaderFreshness({ rootDir: ROOT });
  assert.equal(res.ok, true, `Shader freshness failed:\n${res.errors.join('\n')}`);
  assert.ok(res.checkedSources >= 24, `Expected >= 24 .slang files (17 existing + 7 promoted single-layout), got ${res.checkedSources}`);
  assert.equal(res.checkedModules, 21, `Expected 21 shader modules, got ${res.checkedModules}`);
  assert.equal(res.checkedLibraries, 1, `Expected 1 extracted WGSL library, got ${res.checkedLibraries}`);
  assert.equal(res.checkedSpirv, 52, `Expected 52 SPIR-V artifacts, got ${res.checkedSpirv}`);
  assert.equal(res.checkedHlsl, 52, `Expected 52 HLSL artifacts, got ${res.checkedHlsl}`);
  assert.equal(res.checkedDxil, 52, `Expected 52 DXIL artifacts, got ${res.checkedDxil}`);
  assert.equal(res.slangVersion, PINNED_SLANG_RELEASE);
  assert.equal(res.dxcVersion, PINNED_DXC_RELEASE);

  // Verify compile-report.json tracks exact v7.0 entry counts, native ABI header, and wgslLibraries
  const report = JSON.parse(readFileSync(path.join(ROOT, 'build', 'shaders', 'compile-report.json'), 'utf8'));
  assert.equal(report.productionComputeEntryPoints, 50);
  assert.deepEqual(report.testEntryPoints, { compute: 1, fragment: 1 });
  assert.equal(report.totalEntryPoints, 52);
  assert.equal(report.phase1NativeKernels.length, 29);
  assert.equal(report.dx12PsoCount, 33);
  assert.ok(report.wgslLibraries['src/s6k-micro-detail-wgsl.js'], 'Expected wgslLibraries entry for src/s6k-micro-detail-wgsl.js');

  // Verify 0 host-path / #line leaks across ALL build/shaders/hlsl/*.hlsl files
  const hlslDir = path.join(ROOT, 'build', 'shaders', 'hlsl');
  const hlslFiles = readdirSync(hlslDir).filter((f) => f.endsWith('.hlsl')).sort();
  assert.equal(hlslFiles.length, 52, `Expected 52 .hlsl files, got ${hlslFiles.length}`);
  for (const f of hlslFiles) {
    const text = readFileSync(path.join(hlslDir, f), 'utf8');
    const hits = checkHlslForHostPaths(text, f);
    assert.equal(hits.length, 0, `Host path / #line leak in ${f}:\n${hits.join('\n')}`);
    assert.equal(text.includes('C:/Users'), false, `Unexpected C:/Users in ${f}`);
  }

  // Verify native/generated/s6k_shader_abi.h has all 29 kernels, 33 DX12 PSO specs & separate "main" SPIR-V entry
  const abiText = readFileSync(path.join(ROOT, SHADER_ABI_HEADER_REL), 'utf8');
  assert.match(abiText, /#define S6K_PHASE1_KERNEL_COUNT 29u/);
  assert.match(abiText, /#define S6K_DX12_PSO_COUNT 33u/);
  assert.match(abiText, /"main", "cs_alpha_hist"/);

  // Verify 0 inline WGSL shaders remain in src/s6k-baker.js
  const bakerSrc = readFileSync(path.join(ROOT, 'src', 's6k-baker.js'), 'utf8');
  assert.equal(bakerSrc.includes('/* wgsl */'), false, 'src/s6k-baker.js must not contain inline /* wgsl */ strings');
  assert.equal(/@compute\s+@workgroup_size/.test(bakerSrc), false, 'src/s6k-baker.js must not contain inline @compute WGSL');

  // Verify CLI exits 0 cleanly
  const cliRes = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'check-shader-freshness.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(cliRes.status, 0, `CLI exited ${cliRes.status}:\n${cliRes.stderr}\n${cliRes.stdout}`);
  assert.match(cliRes.stdout, /Shader freshness passed/);
});

test('2. Mutating a .slang entry module, shared header, .wgsl, .hlsl, compiled-wgsl.js, or s6k_shader_abi.h fails cleanly', async () => {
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
    writeFileSync(compiledJsPath, origCompiledJs, 'utf8');

    // 2e. Mutate shaders/s6k/s6k_micro_detail_lib.slang directly
    const mdLibPath = path.join(tmpRoot, 'shaders', 's6k', 's6k_micro_detail_lib.slang');
    const origMdLib = readFileSync(mdLibPath, 'utf8');
    writeFileSync(mdLibPath, `${origMdLib}\n// md-lib-drift\n`, 'utf8');
    const driftMdLib = await checkShaderFreshness({ rootDir: tmpRoot });
    assert.equal(driftMdLib.ok, false, 'Mutating s6k_micro_detail_lib.slang must fail freshness check');
    assert.ok(driftMdLib.errors.some((e) => e.includes('s6k_micro_detail_lib.slang')), driftMdLib.errors.join('\n'));
    writeFileSync(mdLibPath, origMdLib, 'utf8');

    // 2f. Mutate src/s6k-micro-detail-wgsl.js directly
    const mdWgslJsPath = path.join(tmpRoot, 'src', 's6k-micro-detail-wgsl.js');
    const origMdWgslJs = readFileSync(mdWgslJsPath, 'utf8');
    writeFileSync(mdWgslJsPath, `${origMdWgslJs}\n// md-wgsl-js-drift\n`, 'utf8');
    const driftMdWgslJs = await checkShaderFreshness({ rootDir: tmpRoot });
    assert.equal(driftMdWgslJs.ok, false, 'Mutating src/s6k-micro-detail-wgsl.js must fail freshness check');
    assert.ok(driftMdWgslJs.errors.some((e) => e.includes('s6k-micro-detail-wgsl.js')), driftMdWgslJs.errors.join('\n'));
    writeFileSync(mdWgslJsPath, origMdWgslJs, 'utf8');

    // 2g. Mutate HLSL to inject a forbidden #line / C:/Users path
    const alphaHlslPath = path.join(tmpRoot, 'build', 'shaders', 'hlsl', 'cs_alpha_hist.hlsl');
    const origAlphaHlsl = readFileSync(alphaHlslPath, 'utf8');
    writeFileSync(alphaHlslPath, `#line 1 "C:/Users/example/test.slang"\n${origAlphaHlsl}`, 'utf8');
    const driftHlsl = await checkShaderFreshness({ rootDir: tmpRoot });
    assert.equal(driftHlsl.ok, false, 'Injecting #line / host path into HLSL must fail freshness check');
    assert.ok(driftHlsl.errors.some((e) => e.includes('cs_alpha_hist.hlsl')), driftHlsl.errors.join('\n'));
    writeFileSync(alphaHlslPath, origAlphaHlsl, 'utf8');

    // 2h. Mutate native/generated/s6k_shader_abi.h
    const abiPath = path.join(tmpRoot, SHADER_ABI_HEADER_REL);
    const origAbi = readFileSync(abiPath, 'utf8');
    writeFileSync(abiPath, `${origAbi}\n// abi-drift\n`, 'utf8');
    const driftAbi = await checkShaderFreshness({ rootDir: tmpRoot });
    assert.equal(driftAbi.ok, false, 'Mutating native/generated/s6k_shader_abi.h must fail freshness check');
    assert.ok(driftAbi.errors.some((e) => e.includes('s6k_shader_abi.h')), driftAbi.errors.join('\n'));
    writeFileSync(abiPath, origAbi, 'utf8');

    // 2i. Validator rejects entry-point/binding tokens & namespace leaks in WGSL library
    const badBinding = validateMicroDetailWgslLibrary('@group(0) @binding(0) var<uniform> u: vec4<f32>;');
    assert.equal(badBinding.ok, false);
    const badNs = validateMicroDetailWgslLibrary('fn helper_leak() -> f32 { return 0.0; }');
    assert.equal(badNs.ok, false);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
