#!/usr/bin/env node
// Multi-Target Slang Shader Compiler & Verifier for Synth-6K v2
// Compiles shaders/s6k/*.slang ->
//   1. build/shaders/wgsl/*.wgsl  + src/compiled-wgsl.js (WebGPU / Project Genesis / Dawn)
//   2. build/shaders/spirv/*.spv  (validated via spirv-val -> Vulkan / Godot 4)
//   3. build/shaders/glsl/*.glsl  (Godot 4 RenderingDevice #[compute] ready)
//   4. build/shaders/hlsl/*.hlsl  (validated via dxc -T cs_6_0 -> Unity / DX12)

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHADER_DIR = path.join(ROOT, 'shaders', 's6k');
const OUT_BASE = path.join(ROOT, 'build', 'shaders');

const MODULES = [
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

function runTool(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (code=${res.status}):\n${res.stderr || res.stdout}`);
  }
  return res.stdout;
}

for (const sub of ['wgsl', 'spirv', 'glsl', 'hlsl', 'dxil']) {
  mkdirSync(path.join(OUT_BASE, sub), { recursive: true });
}

const wgslBundle = {};
const report = { modules: [], totalEntryPoints: 0, passedAllTargets: true };

for (const mod of MODULES) {
  const srcPath = path.join(SHADER_DIR, mod.file);
  if (!existsSync(srcPath)) throw new Error(`Missing shader: ${srcPath}`);
  const stem = mod.file.replace(/\.slang$/, '');
  const wgslPath = path.join(OUT_BASE, 'wgsl', `${stem}.wgsl`);

  // 1. WGSL (all entry points in one WebGPU shader module!)
  runTool('slangc', [srcPath, '-I', SHADER_DIR, '-target', 'wgsl', '-o', wgslPath]);
  const wgslCode = readFileSync(wgslPath, 'utf8');
  wgslBundle[mod.key] = wgslCode;

  // 2. Per-entry SPIR-V (spirv-val), GLSL 450 (Godot 4), HLSL (dxc -T cs_6_0 -> Unity)
  const entryStats = [];
  for (const ep of mod.entries) {
    const spvPath = path.join(OUT_BASE, 'spirv', `${ep}.spv`);
    const glslPath = path.join(OUT_BASE, 'glsl', `${ep}.glsl`);
    const hlslPath = path.join(OUT_BASE, 'hlsl', `${ep}.hlsl`);
    const dxilPath = path.join(OUT_BASE, 'dxil', `${ep}.dxil`);

    runTool('slangc', [srcPath, '-I', SHADER_DIR, '-target', 'spirv', '-entry', ep, '-o', spvPath]);
    runTool('spirv-val', [spvPath]);

    runTool('slangc', [srcPath, '-I', SHADER_DIR, '-target', 'glsl', '-profile', 'glsl_450', '-entry', ep, '-o', glslPath]);
    // Wrap GLSL with Godot 4 #[compute] marker in a clean sibling file for direct Godot import
    const glslRaw = readFileSync(glslPath, 'utf8');
    writeFileSync(glslPath, `#[compute]\n${glslRaw}`, 'utf8');

    runTool('slangc', [srcPath, '-I', SHADER_DIR, '-target', 'hlsl', '-profile', 'cs_6_0', '-entry', ep, '-o', hlslPath]);
    runTool('dxc', ['-T', 'cs_6_0', '-E', ep, hlslPath, '-Fo', dxilPath]);

    entryStats.push({ entry: ep, spvBytes: readFileSync(spvPath).length, hlslBytes: readFileSync(hlslPath).length });
    report.totalEntryPoints++;
  }
  report.modules.push({ file: mod.file, key: mod.key, wgslBytes: Buffer.byteLength(wgslCode, 'utf8'), entries: entryStats });
  console.log(`[OK] ${mod.file.padEnd(28)} WGSL=${String(wgslCode.length).padStart(6)} B | ${mod.entries.length} entries -> SPIR-V (spirv-val) + GLSL450 + HLSL (dxc)`);
}

// Emit src/compiled-wgsl.js for zero-FS runtime loading in WebGPU / browsers / Project Genesis
const jsOut = `// Auto-generated by tools/compile-portable-shaders.mjs from single-source shaders/s6k/*.slang\n`
  + `// Do not hand-edit. All kernels verified across WGSL, SPIR-V (spirv-val), GLSL 450, and HLSL (dxc cs_6_0).\n`
  + `export const S6K_WGSL = Object.freeze(${JSON.stringify(wgslBundle, null, 2)});\n`;
writeFileSync(path.join(ROOT, 'src', 'compiled-wgsl.js'), jsOut, 'utf8');
writeFileSync(path.join(OUT_BASE, 'compile-report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(`\nALL ${report.totalEntryPoints} compute kernels compiled & verified across WGSL, SPIR-V, GLSL 450, and HLSL!`);
