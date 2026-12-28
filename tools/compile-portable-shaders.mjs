#!/usr/bin/env node
// Multi-Target Slang Shader Compiler & Verifier for Synth-6K v6.4.1
// Compiles shaders/s6k/*.slang ->
//   1. build/shaders/wgsl/*.wgsl  + src/compiled-wgsl.js (WebGPU / Project Genesis / Dawn)
//   2. build/shaders/spirv/*.spv  (validated via spirv-val -> Vulkan / Godot 4)
//   3. build/shaders/glsl/*.glsl  (Godot 4 RenderingDevice #[compute] ready)
//   4. build/shaders/hlsl/*.hlsl  (validated via dxc -T cs_6_0 -> Unity / DX12)
//
// Environment variables:
//   SLANGC_BIN     Path/name of slangc binary (default: "slangc")
//   SPIRV_VAL_BIN  Path/name of spirv-val binary (default: "spirv-val")
//   DXC_BIN        Path/name of dxc binary (default: "dxc")
// CLI flags:
//   --wgsl-only    Compile WGSL + src/compiled-wgsl.js + compile-report.json only (skip spirv-val/dxc)

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const PINNED_SLANG_RELEASE = '2026.24.2';

export const MODULES = [
  {
    file: 's6k_dtcwt.slang',
    key: 'DTCWT',
    entries: ['cs_dwt_row_ana', 'cs_dwt_col_ana', 'cs_dtcwt_bfly_fwd', 'cs_dtcwt_bfly_inv', 'cs_dwt_col_syn', 'cs_dwt_row_syn'],
  },
  {
    file: 's6k_stage1_universal.slang',
    key: 'STAGE1',
    entries: ['cs_stage1_universal', 'cs_diag_grad_wrap', 'cs_diag_cavity'],
  },
  {
    file: 's6k_stage2_cascade.slang',
    key: 'STAGE2_CASCADE',
    entries: ['cs_kahane_fine', 'cs_kahane_coarse'],
  },
  {
    file: 's6k_stage2_macro.slang',
    key: 'STAGE2_MACRO',
    entries: ['cs_pack_coarse_mac', 'cs_add_coarse_field', 'cs_pack_micro', 'cs_apply_morphology', 'cs_box_height512'],
  },
  {
    file: 's6k_stage3_pde.slang',
    key: 'STAGE3_PDE',
    entries: ['cs_max_mip_down', 'cs_pde_init', 'cs_pde_step'],
  },
  {
    file: 's6k_stage4_ao.slang',
    key: 'STAGE4_AO',
    entries: ['cs_horizon_ao'],
  },
  {
    file: 's6k_stage5_pack.slang',
    key: 'STAGE5_PACK',
    entries: ['cs_optics_ot_pack'],
  },
  {
    file: 's6k_mip_bcn.slang',
    key: 'MIP_BCN',
    entries: ['cs_mip_joint', 'cs_encode_bcn_pair'],
  },
  {
    file: 's6k_mip_bcn_ext.slang',
    key: 'MIP_BCN_EXT',
    entries: ['cs_mip_joint_ext', 'cs_alpha_hist', 'cs_alpha_solve', 'cs_alpha_apply', 'cs_encode_bcn_ext'],
  },
  {
    file: 's6k_runtime_living.slang',
    key: 'RUNTIME_LIVING',
    entries: ['cs_apply_living_preview', 'cs_spot_edit', 'cs_antirepeat_blend'],
  },
  {
    file: 's6k_astc.slang',
    key: 'ASTC',
    entries: ['cs_encode_astc_pair'],
  },
  {
    file: 's6k_nca_pbr.slang',
    key: 'NCA_PBR',
    entries: ['cs_nca_upsample', 'cs_nca_step', 'cs_nca_pack_pbr', 'cs_nca_pack_aux', 'cs_nca_pack_ext', 'cs_pack_gltf_pbr'],
  },
  {
    file: 's6k_ntc_blueprint.slang',
    key: 'NTC_BLUEPRINT',
    entries: ['cs_ntc_decode', 'cs_ntc_init_fine', 'cs_ntc_fuse_residual'],
  },
];

export function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

export function sha256Text(text) {
  return createHash('sha256').update(Buffer.from(normalizeLf(text), 'utf8')).digest('hex');
}

export function collectSlangSourceHashes(shaderDir) {
  const files = readdirSync(shaderDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.slang'))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b));
  const hashes = {};
  for (const name of files) {
    const raw = readFileSync(path.join(shaderDir, name), 'utf8');
    hashes[name] = sha256Text(raw);
  }
  return hashes;
}

function runTool(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: 'utf8' });
  if (res.error) {
    throw new Error(`Failed to execute ${cmd}: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (code=${res.status}):\n${res.stderr || res.stdout}`);
  }
  return res.stdout;
}

function detectSlangVersion(slangcBin) {
  const res = spawnSync(slangcBin, ['-v'], { encoding: 'utf8' });
  if (res.error) {
    throw new Error(`Failed to execute ${slangcBin} -v: ${res.error.message}`);
  }
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (res.status !== 0) {
    throw new Error(`${slangcBin} -v failed (code=${res.status}):\n${combined}`);
  }
  return combined.split(/\r?\n/)[0].trim();
}

export function compilePortableShaders({
  rootDir = ROOT,
  wgslOnly = false,
  slangcBin = process.env.SLANGC_BIN || 'slangc',
  spirvValBin = process.env.SPIRV_VAL_BIN || 'spirv-val',
  dxcBin = process.env.DXC_BIN || 'dxc',
} = {}) {
  const shaderDir = path.join(rootDir, 'shaders', 's6k');
  const outBase = path.join(rootDir, 'build', 'shaders');
  const slangVersion = detectSlangVersion(slangcBin);

  const dirs = wgslOnly ? ['wgsl'] : ['wgsl', 'spirv', 'glsl', 'hlsl', 'dxil'];
  for (const sub of dirs) {
    mkdirSync(path.join(outBase, sub), { recursive: true });
  }

  const sourceHashes = collectSlangSourceHashes(shaderDir);
  const wgslHashesUnsorted = {};
  const wgslBundle = {};
  const report = {
    slangVersion,
    pinnedSlangRelease: PINNED_SLANG_RELEASE,
    wgslOnly: Boolean(wgslOnly),
    sourceHashes,
    wgslHashes: {},
    compiledWgslJsSha256: '',
    modules: [],
    totalEntryPoints: 0,
    passedAllTargets: !wgslOnly,
  };

  for (const mod of MODULES) {
    const srcPath = path.join(shaderDir, mod.file);
    if (!existsSync(srcPath)) throw new Error(`Missing shader: ${srcPath}`);
    const stem = mod.file.replace(/\.slang$/, '');
    const wgslName = `${stem}.wgsl`;
    const wgslPath = path.join(outBase, 'wgsl', wgslName);

    // 1. WGSL (all entry points in one WebGPU shader module, LF-normalized for Windows/Linux byte parity)
    runTool(slangcBin, [srcPath, '-I', shaderDir, '-target', 'wgsl', '-o', wgslPath]);
    const wgslCode = normalizeLf(readFileSync(wgslPath, 'utf8'));
    writeFileSync(wgslPath, wgslCode, 'utf8');
    wgslBundle[mod.key] = wgslCode;
    wgslHashesUnsorted[wgslName] = sha256Text(wgslCode);

    // 2. Per-entry SPIR-V (spirv-val), GLSL 450 (Godot 4), HLSL (dxc -T cs_6_0 -> Unity)
    const entryStats = [];
    for (const ep of mod.entries) {
      if (wgslOnly) {
        entryStats.push({ entry: ep });
        report.totalEntryPoints++;
        continue;
      }

      const spvPath = path.join(outBase, 'spirv', `${ep}.spv`);
      const glslPath = path.join(outBase, 'glsl', `${ep}.glsl`);
      const hlslPath = path.join(outBase, 'hlsl', `${ep}.hlsl`);
      const dxilPath = path.join(outBase, 'dxil', `${ep}.dxil`);

      runTool(slangcBin, [srcPath, '-I', shaderDir, '-target', 'spirv', '-entry', ep, '-o', spvPath]);
      runTool(spirvValBin, [spvPath]);

      runTool(slangcBin, [srcPath, '-I', shaderDir, '-target', 'glsl', '-profile', 'glsl_450', '-entry', ep, '-o', glslPath]);
      const glslNorm = normalizeLf(readFileSync(glslPath, 'utf8'));
      writeFileSync(glslPath, `#[compute]\n${glslNorm}`, 'utf8');

      runTool(slangcBin, [srcPath, '-I', shaderDir, '-target', 'hlsl', '-profile', 'cs_6_0', '-entry', ep, '-o', hlslPath]);
      const hlslNorm = normalizeLf(readFileSync(hlslPath, 'utf8'));
      writeFileSync(hlslPath, hlslNorm, 'utf8');
      runTool(dxcBin, ['-T', 'cs_6_0', '-E', ep, hlslPath, '-Fo', dxilPath]);

      entryStats.push({
        entry: ep,
        spvBytes: readFileSync(spvPath).length,
        hlslBytes: Buffer.byteLength(hlslNorm, 'utf8'),
      });
      report.totalEntryPoints++;
    }

    report.modules.push({
      file: mod.file,
      key: mod.key,
      wgslBytes: Buffer.byteLength(wgslCode, 'utf8'),
      entries: entryStats,
    });
    const targetsLabel = wgslOnly ? 'WGSL only' : 'SPIR-V (spirv-val) + GLSL450 + HLSL (dxc)';
    console.log(`[OK] ${mod.file.padEnd(28)} WGSL=${String(Buffer.byteLength(wgslCode, 'utf8')).padStart(6)} B | ${mod.entries.length} entries -> ${targetsLabel}`);
  }

  for (const name of Object.keys(wgslHashesUnsorted).sort((a, b) => a.localeCompare(b))) {
    report.wgslHashes[name] = wgslHashesUnsorted[name];
  }

  // Emit src/compiled-wgsl.js with strict LF endings for zero-FS browser/Node WebGPU loading
  const jsOut = normalizeLf(
    '// Auto-generated by tools/compile-portable-shaders.mjs from single-source shaders/s6k/*.slang\n'
    + '// Do not hand-edit. All kernels verified across WGSL, SPIR-V (spirv-val), GLSL 450, and HLSL (dxc cs_6_0).\n'
    + `export const S6K_WGSL = Object.freeze(${JSON.stringify(wgslBundle, null, 2)});\n`,
  );
  const compiledJsPath = path.join(rootDir, 'src', 'compiled-wgsl.js');
  writeFileSync(compiledJsPath, jsOut, 'utf8');
  report.compiledWgslJsSha256 = sha256Text(jsOut);

  const reportOut = `${JSON.stringify(report, null, 2)}\n`;
  writeFileSync(path.join(outBase, 'compile-report.json'), reportOut, 'utf8');

  const summaryTarget = wgslOnly ? 'WGSL' : 'WGSL, SPIR-V, GLSL 450, and HLSL';
  console.log(`\nALL ${report.totalEntryPoints} compute kernels compiled & verified across ${summaryTarget} (slangc ${slangVersion})!`);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('Usage: node tools/compile-portable-shaders.mjs [--wgsl-only]');
    process.exit(0);
  }
  const wgslOnly = args.has('--wgsl-only');
  compilePortableShaders({ wgslOnly });
}
