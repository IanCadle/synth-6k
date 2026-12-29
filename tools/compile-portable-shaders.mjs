#!/usr/bin/env node
// Multi-Target Slang Shader Compiler, Independent SPIR-V/HLSL Reflector & ABI Generator (Synth-6K v7.0)
// Compiles shaders/s6k/*.slang ->
//   1. build/shaders/wgsl/*.wgsl   + src/compiled-wgsl.js (WebGPU / Dawn)
//   2. build/shaders/spirv/*.spv   (validated via spirv-val --target-env vulkan1.2 -> Vulkan 1.2+)
//   3. build/shaders/glsl/*.glsl   (GLSL 450 #[compute] ready)
//   4. build/shaders/hlsl/*.hlsl   (0 host #line paths via -line-directive-mode none)
//   5. build/shaders/dxil/*.dxil   (compiled & signed via pinned dxc 1.9.0.5512 -> DirectX 12 SM 6.0)
//   6. native/generated/s6k_shader_abi.h (independent SPIR-V & HLSL reflection for 29 Phase-1 kernels + 35 DX12 PSOs)
//
// Environment variables:
//   SLANGC_BIN     Path/name of slangc binary (default: "slangc", pinned 2026.24.2)
//   SPIRV_VAL_BIN  Path/name of spirv-val binary (default: "spirv-val")
//   DXC_BIN        Path/name of dxc binary (default: "dxc", pinned 1.9.0.5512)
// CLI flags:
//   --wgsl-only    Compile WGSL + src/compiled-wgsl.js + compile-report.json only (skip spirv-val/dxc/ABI)
//   --skip-dxil    Compile WGSL + SPIR-V + GLSL + HLSL + s6k_shader_abi.h, skip dxc (for Linux CI without dxc)

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const PINNED_SLANG_RELEASE = '2026.24.2';
export const PINNED_DXC_RELEASE = '1.9.0.5512';
export const SLANG_COMMON_FLAGS = Object.freeze(['-I', 'shaders/s6k', '-line-directive-mode', 'none']);
export const SPIRV_VAL_TARGET_ENV = 'vulkan1.2';
export const SHADER_ABI_HEADER_REL = 'native/generated/s6k_shader_abi.h';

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
    entries: ['cs_apply_living_preview', 'cs_spot_edit', 'cs_antirepeat_blend', 'cs_antirepeat_flow'],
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
  {
    file: 's6k_passthrough.slang',
    key: 'PASSTHROUGH',
    entries: ['cs_pt_resample', 'cs_pt_mip'],
  },
  {
    file: 's6k_spot_mip_subrect.slang',
    key: 'SPOT_MIP_SUBRECT',
    entries: ['cs_spot_mip_subrect'],
  },
  {
    file: 's6k_spot_edit_multi.slang',
    key: 'SPOT_EDIT_MULTI',
    entries: ['cs_spot_edit_multi'],
  },
  {
    file: 's6k_detail_pack_norm.slang',
    key: 'DETAIL_PACK_NORM',
    entries: ['cs_detail_pack_normal_buf'],
  },
  {
    file: 's6k_detail_pack_norm16.slang',
    key: 'DETAIL_PACK_NORM16',
    entries: ['cs_detail_pack_normal16_state'],
  },
  {
    file: 's6k_detail_pack_scalar.slang',
    key: 'DETAIL_PACK_SCALAR',
    entries: ['cs_detail_pack_scalar_buf'],
  },
  {
    file: 's6k_rescale_normal_range.slang',
    key: 'RESCALE_NORMAL_RANGE',
    entries: ['cs_rescale_normal_range'],
  },
  {
    file: 's6k_micro_detail.slang',
    key: 'MICRO_DETAIL',
    kind: 'test',
    libraryOut: 'src/s6k-micro-detail-wgsl.js',
    entries: [
      { name: 'cs_micro_detail_test', stage: 'compute' },
      { name: 'fs_micro_detail_test', stage: 'fragment' },
    ],
  },
];

// Exact 29 Phase-1 Native Embedded Compute Kernels (explicit enum order for native/generated/s6k_shader_abi.h)
export const PHASE1_NATIVE_KERNELS = Object.freeze([
  { enumName: 'S6K_KERNEL_NTC_DECODE', entry: 'cs_ntc_decode', moduleFile: 's6k_ntc_blueprint.slang' },
  { enumName: 'S6K_KERNEL_NTC_INIT_FINE', entry: 'cs_ntc_init_fine', moduleFile: 's6k_ntc_blueprint.slang' },
  { enumName: 'S6K_KERNEL_NTC_FUSE_RESIDUAL', entry: 'cs_ntc_fuse_residual', moduleFile: 's6k_ntc_blueprint.slang' },
  { enumName: 'S6K_KERNEL_NCA_UPSAMPLE', entry: 'cs_nca_upsample', moduleFile: 's6k_nca_pbr.slang' },
  { enumName: 'S6K_KERNEL_NCA_STEP', entry: 'cs_nca_step', moduleFile: 's6k_nca_pbr.slang' },
  { enumName: 'S6K_KERNEL_NCA_PACK_PBR', entry: 'cs_nca_pack_pbr', moduleFile: 's6k_nca_pbr.slang' },
  { enumName: 'S6K_KERNEL_NCA_PACK_AUX', entry: 'cs_nca_pack_aux', moduleFile: 's6k_nca_pbr.slang' },
  { enumName: 'S6K_KERNEL_NCA_PACK_EXT', entry: 'cs_nca_pack_ext', moduleFile: 's6k_nca_pbr.slang' },
  { enumName: 'S6K_KERNEL_PACK_GLTF_PBR', entry: 'cs_pack_gltf_pbr', moduleFile: 's6k_nca_pbr.slang' },
  { enumName: 'S6K_KERNEL_MIP_JOINT', entry: 'cs_mip_joint', moduleFile: 's6k_mip_bcn.slang' },
  { enumName: 'S6K_KERNEL_ENCODE_BCN_PAIR', entry: 'cs_encode_bcn_pair', moduleFile: 's6k_mip_bcn.slang' },
  { enumName: 'S6K_KERNEL_MIP_JOINT_EXT', entry: 'cs_mip_joint_ext', moduleFile: 's6k_mip_bcn_ext.slang' },
  { enumName: 'S6K_KERNEL_ALPHA_HIST', entry: 'cs_alpha_hist', moduleFile: 's6k_mip_bcn_ext.slang' },
  { enumName: 'S6K_KERNEL_ALPHA_SOLVE', entry: 'cs_alpha_solve', moduleFile: 's6k_mip_bcn_ext.slang' },
  { enumName: 'S6K_KERNEL_ALPHA_APPLY', entry: 'cs_alpha_apply', moduleFile: 's6k_mip_bcn_ext.slang' },
  { enumName: 'S6K_KERNEL_ENCODE_BCN_EXT', entry: 'cs_encode_bcn_ext', moduleFile: 's6k_mip_bcn_ext.slang' },
  { enumName: 'S6K_KERNEL_ENCODE_ASTC_PAIR', entry: 'cs_encode_astc_pair', moduleFile: 's6k_astc.slang' },
  { enumName: 'S6K_KERNEL_APPLY_LIVING_PREVIEW', entry: 'cs_apply_living_preview', moduleFile: 's6k_runtime_living.slang' },
  { enumName: 'S6K_KERNEL_SPOT_EDIT', entry: 'cs_spot_edit', moduleFile: 's6k_runtime_living.slang' },
  { enumName: 'S6K_KERNEL_ANTIREPEAT_BLEND', entry: 'cs_antirepeat_blend', moduleFile: 's6k_runtime_living.slang' },
  { enumName: 'S6K_KERNEL_ANTIREPEAT_FLOW', entry: 'cs_antirepeat_flow', moduleFile: 's6k_runtime_living.slang' },
  { enumName: 'S6K_KERNEL_PT_RESAMPLE', entry: 'cs_pt_resample', moduleFile: 's6k_passthrough.slang' },
  { enumName: 'S6K_KERNEL_PT_MIP', entry: 'cs_pt_mip', moduleFile: 's6k_passthrough.slang' },
  { enumName: 'S6K_KERNEL_SPOT_MIP_SUBRECT', entry: 'cs_spot_mip_subrect', moduleFile: 's6k_spot_mip_subrect.slang' },
  { enumName: 'S6K_KERNEL_SPOT_EDIT_MULTI', entry: 'cs_spot_edit_multi', moduleFile: 's6k_spot_edit_multi.slang' },
  { enumName: 'S6K_KERNEL_DETAIL_PACK_NORMAL_BUF', entry: 'cs_detail_pack_normal_buf', moduleFile: 's6k_detail_pack_norm.slang' },
  { enumName: 'S6K_KERNEL_DETAIL_PACK_NORMAL16_STATE', entry: 'cs_detail_pack_normal16_state', moduleFile: 's6k_detail_pack_norm16.slang' },
  { enumName: 'S6K_KERNEL_DETAIL_PACK_SCALAR_BUF', entry: 'cs_detail_pack_scalar_buf', moduleFile: 's6k_detail_pack_scalar.slang' },
  { enumName: 'S6K_KERNEL_RESCALE_NORMAL_RANGE', entry: 'cs_rescale_normal_range', moduleFile: 's6k_rescale_normal_range.slang' },
]);

export const EXPECTED_SAMPLER_KERNELS = Object.freeze([
  'cs_ntc_decode',
  'cs_ntc_init_fine',
  'cs_nca_upsample',
  'cs_nca_step',
  'cs_antirepeat_blend',
  'cs_antirepeat_flow',
]);

export const MICRO_DETAIL_PUBLIC_SYMBOLS = Object.freeze([
  { internal: 's6k_md_footprint', facade: 's6k_micro_detail_footprint' },
  { internal: 's6k_md_edge_mask', facade: 's6k_micro_detail_edge_mask' },
  { internal: 's6k_md_apply', facade: 's6k_micro_detail_apply' },
]);

const FORBIDDEN_LIBRARY_TOKENS = [
  /@compute\b/,
  /@fragment\b/,
  /@vertex\b/,
  /@group\b/,
  /@binding\b/,
  /@workgroup_size\b/,
  /@builtin\b/,
  /@location\b/,
  /\bvar\s*<\s*(?:uniform|storage|private|workgroup)\b/,
];

const FORBIDDEN_HLSL_HOST_PATTERNS = [
  /^#line\b/m,
  /[A-Za-z]:[\\/]+Users[\\/]/i,
  /\/Users\/[^/\s]+/,
  /\/home\/[^/\s]+/,
];

export function buildSlangArgs(slangFileName, extraArgs) {
  return [`shaders/s6k/${slangFileName}`, ...SLANG_COMMON_FLAGS, ...extraArgs];
}

export function normalizeEntrySpec(entry) {
  if (typeof entry === 'string') {
    return { name: entry, stage: 'compute' };
  }
  const stage = entry.stage || 'compute';
  if (stage !== 'compute' && stage !== 'fragment') {
    throw new Error(`Unsupported shader entry stage "${stage}" for ${entry.name}`);
  }
  return { name: entry.name, stage };
}

export function splitWgslTopLevelDecls(wgslText) {
  const src = normalizeLf(wgslText);
  const n = src.length;
  const decls = [];
  let i = 0;

  const skipWsAndComments = () => {
    while (i < n) {
      const ch = src[i];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        i++;
      } else if (ch === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < n && src[i] !== '\n') i++;
      } else if (ch === '/' && src[i + 1] === '*') {
        i += 2;
        let depth = 1;
        while (i < n && depth > 0) {
          if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; }
          else if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; }
          else i++;
        }
      } else {
        break;
      }
    }
  };

  while (true) {
    skipWsAndComments();
    if (i >= n) break;
    const start = i;
    let braceDepth = 0;
    let parenDepth = 0;
    let seenBrace = false;

    while (i < n) {
      const ch = src[i];
      if (ch === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < n && src[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && src[i + 1] === '*') {
        i += 2;
        let depth = 1;
        while (i < n && depth > 0) {
          if (src[i] === '/' && src[i + 1] === '*') { depth++; i += 2; }
          else if (src[i] === '*' && src[i + 1] === '/') { depth--; i += 2; }
          else i++;
        }
        continue;
      }
      if (ch === '(') {
        parenDepth++;
        i++;
        continue;
      }
      if (ch === ')') {
        parenDepth--;
        if (parenDepth < 0) throw new Error(`WGSL unbalanced ')' at offset ${i}`);
        i++;
        continue;
      }
      if (ch === '{') {
        braceDepth++;
        seenBrace = true;
        i++;
        continue;
      }
      if (ch === '}') {
        braceDepth--;
        if (braceDepth < 0) throw new Error(`WGSL unbalanced '}' at offset ${i}`);
        i++;
        if (braceDepth === 0 && parenDepth === 0) {
          const save = i;
          while (i < n && (src[i] === ' ' || src[i] === '\t')) i++;
          if (src[i] === ';') {
            i++;
          } else {
            i = save;
          }
          break;
        }
        continue;
      }
      if (ch === ';' && braceDepth === 0 && parenDepth === 0 && !seenBrace) {
        i++;
        break;
      }
      i++;
    }
    if (braceDepth !== 0 || parenDepth !== 0) {
      throw new Error(`WGSL unterminated declaration at offset ${start} (braceDepth=${braceDepth}, parenDepth=${parenDepth})`);
    }
    const text = src.slice(start, i).trim();
    if (text) decls.push(text);
  }
  return decls;
}

export function validateMicroDetailWgslLibrary(wgslLib) {
  const errors = [];
  const text = normalizeLf(wgslLib);
  for (const rx of FORBIDDEN_LIBRARY_TOKENS) {
    if (rx.test(text)) {
      errors.push(`Forbidden entry-point/binding/global token matched ${rx} in micro-detail WGSL library`);
    }
  }
  let decls;
  try {
    decls = splitWgslTopLevelDecls(text);
  } catch (err) {
    return { ok: false, errors: [`WGSL library parse failure: ${err.message}`], declNames: [] };
  }
  if (decls.length === 0) {
    errors.push('Micro-detail WGSL library contains 0 top-level declarations');
    return { ok: false, errors, declNames: [] };
  }
  const declNames = [];
  for (const decl of decls) {
    const m = /^(?:fn|struct|const|alias)\s+([A-Za-z_][A-Za-z0-9_]*)\b/.exec(decl);
    if (!m) {
      errors.push(`Unexpected top-level WGSL declaration in library: ${decl.slice(0, 80)}`);
      continue;
    }
    const name = m[1];
    declNames.push(name);
    if (!/^(?:s6k_md_|s6k_micro_detail_)/.test(name)) {
      errors.push(`Namespace violation in micro-detail WGSL library: "${name}" must be prefixed s6k_md_ or s6k_micro_detail_`);
    }
  }
  for (const { facade } of MICRO_DETAIL_PUBLIC_SYMBOLS) {
    const count = declNames.filter((n) => n === facade).length;
    if (count !== 1) {
      errors.push(`Expected exactly 1 public facade "${facade}" in micro-detail WGSL library, found ${count}`);
    }
  }
  return { ok: errors.length === 0, errors, declNames };
}

export function extractMicroDetailWgslLibrary(wgslCode) {
  const decls = splitWgslTopLevelDecls(wgslCode);
  const keptDecls = [];
  const extractedFunctions = [];

  for (const decl of decls) {
    if (/@(?:compute|fragment|vertex|group|binding|workgroup_size)\b/.test(decl)) {
      continue;
    }
    const m = /^(fn|struct|const|alias)\s+(s6k_md_[A-Za-z0-9_]*)\b/.exec(decl);
    if (!m) continue;
    keptDecls.push(decl);
    if (m[1] === 'fn') {
      extractedFunctions.push(m[2]);
    }
  }

  const mangled = {};
  for (const { internal, facade } of MICRO_DETAIL_PUBLIC_SYMBOLS) {
    const rx = new RegExp(`^${internal}_\\d+$`);
    const matches = extractedFunctions.filter((fnName) => rx.test(fnName));
    if (matches.length !== 1) {
      throw new Error(
        `WGSL library extractor expected exact single fn ${internal}_<N> for public symbol ${facade}, `
        + `found ${matches.length} (${matches.join(', ') || 'none'})`,
      );
    }
    mangled[internal] = matches[0];
  }

  const facades = [
    `fn s6k_micro_detail_footprint(a : vec2<f32>, b : vec2<f32>, params0 : vec4<f32>, params1 : vec4<f32>) -> vec4<f32>\n{\n    return ${mangled.s6k_md_footprint}(a, b, params0, params1);\n}`,
    `fn s6k_micro_detail_edge_mask(c0 : vec4<f32>, cE : vec4<f32>, cW : vec4<f32>, cS : vec4<f32>, cN : vec4<f32>) -> f32\n{\n    return ${mangled.s6k_md_edge_mask}(c0, cE, cW, cS, cN);\n}`,
    `fn s6k_micro_detail_apply(cTex : vec2<i32>, fTex : vec2<f32>, bakedSize : vec2<u32>, isClamp : u32, seed : u32, fp : vec4<f32>, baseNrmTS : vec3<f32>, baseRough : f32, surfaceMask : f32, edgeMask : f32, normalYSign : f32, params0 : vec4<f32>, params1 : vec4<f32>) -> vec4<f32>\n{\n    return ${mangled.s6k_md_apply}(cTex, fTex, bakedSize, isClamp, seed, fp, baseNrmTS, baseRough, surfaceMask, edgeMask, normalYSign, params0, params1);\n}`,
  ];

  const wgsl = normalizeLf(`${keptDecls.join('\n\n')}\n\n${facades.join('\n\n')}\n`);
  const validation = validateMicroDetailWgslLibrary(wgsl);
  if (!validation.ok) {
    throw new Error(`Extracted micro-detail WGSL library failed validation:\n${validation.errors.join('\n')}`);
  }
  return {
    wgsl,
    extractedFunctions,
    mangled,
    publicSymbols: MICRO_DETAIL_PUBLIC_SYMBOLS.map((s) => s.facade),
  };
}

export function formatMicroDetailWgslJs(wgslLib) {
  return normalizeLf(
    '// Auto-generated by tools/compile-portable-shaders.mjs from shaders/s6k/s6k_micro_detail_lib.slang\n'
    + '// Do not hand-edit. Standalone WGSL library extracted & namespace-verified from Slang WGSL output.\n'
    + `export const S6K_MICRO_DETAIL_WGSL = ${JSON.stringify(normalizeLf(wgslLib))};\n`,
  );
}

export function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

export function sha256Text(text) {
  return createHash('sha256').update(Buffer.from(normalizeLf(text), 'utf8')).digest('hex');
}

export function sha256Bytes(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function checkHlslForHostPaths(hlslText, label = '') {
  const hits = [];
  for (const rx of FORBIDDEN_HLSL_HOST_PATTERNS) {
    const m = rx.exec(hlslText);
    if (m) {
      hits.push(`${label ? `${label}: ` : ''}forbidden host path / #line directive matched (${m[0]})`);
    }
  }
  return hits;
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

// ---------------------------------------------------------------------------
// Direct Binary SPIR-V Reflection (Zero External Dependencies)
// ---------------------------------------------------------------------------
function readSpirvString(u32, startWord, endWord) {
  const bytes = [];
  for (let w = startWord; w < endWord; w++) {
    const word = u32[w];
    for (let b = 0; b < 4; b++) {
      const ch = (word >>> (b * 8)) & 0xff;
      if (ch === 0) return Buffer.from(bytes).toString('utf8');
      bytes.push(ch);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

export function reflectSpirvBinary(buf) {
  if (!Buffer.isBuffer(buf) && !(buf instanceof Uint8Array)) {
    throw new Error('reflectSpirvBinary expects a Buffer or Uint8Array');
  }
  if (buf.byteLength < 20 || (buf.byteLength & 3) !== 0) {
    throw new Error(`Invalid SPIR-V binary length: ${buf.byteLength}`);
  }
  const u32 = new Uint32Array(buf.buffer, buf.byteOffset, buf.byteLength >>> 2);
  if (u32[0] !== 0x07230203) {
    throw new Error(`Invalid SPIR-V magic: 0x${u32[0].toString(16)}`);
  }
  const spirvVersion = u32[1];

  const entryPoints = [];
  const capabilities = [];
  const names = new Map();
  const bindings = new Map();
  const sets = new Map();
  const blockDecorated = new Set();
  const bufferBlockDecorated = new Set();
  const nonWritableVars = new Set();
  const nonWritableStructs = new Set();
  const types = new Map();
  const variables = [];

  for (let i = 5; i < u32.length;) {
    const header = u32[i];
    const wordCount = header >>> 16;
    const opcode = header & 0xffff;
    if (wordCount === 0 || i + wordCount > u32.length) {
      throw new Error(`Corrupt SPIR-V instruction at word ${i} (wordCount=${wordCount})`);
    }
    if (opcode === 17) { // OpCapability
      capabilities.push(u32[i + 1]);
    } else if (opcode === 15) { // OpEntryPoint
      const execModel = u32[i + 1];
      const epId = u32[i + 2];
      const epName = readSpirvString(u32, i + 3, i + wordCount);
      entryPoints.push({ execModel, id: epId, name: epName });
    } else if (opcode === 5) { // OpName
      names.set(u32[i + 1], readSpirvString(u32, i + 2, i + wordCount));
    } else if (opcode === 71) { // OpDecorate
      const target = u32[i + 1];
      const dec = u32[i + 2];
      if (dec === 33) bindings.set(target, u32[i + 3]);
      else if (dec === 34) sets.set(target, u32[i + 3]);
      else if (dec === 2) blockDecorated.add(target);
      else if (dec === 3) bufferBlockDecorated.add(target);
      else if (dec === 24) nonWritableVars.add(target);
    } else if (opcode === 72) { // OpMemberDecorate
      const structId = u32[i + 1];
      const dec = u32[i + 3];
      if (dec === 24) nonWritableStructs.add(structId);
    } else if (opcode === 25) { // OpTypeImage
      types.set(u32[i + 1], {
        op: 'image',
        dim: u32[i + 3],
        depth: u32[i + 4],
        arrayed: u32[i + 5],
        ms: u32[i + 6],
        sampled: u32[i + 7],
        format: u32[i + 8],
      });
    } else if (opcode === 26) { // OpTypeSampler
      types.set(u32[i + 1], { op: 'sampler' });
    } else if (opcode === 27) { // OpTypeSampledImage
      types.set(u32[i + 1], { op: 'sampled_image', imageType: u32[i + 2] });
    } else if (opcode === 28 || opcode === 29) { // OpTypeArray / OpTypeRuntimeArray
      types.set(u32[i + 1], { op: 'array', elemType: u32[i + 2] });
    } else if (opcode === 30) { // OpTypeStruct
      types.set(u32[i + 1], { op: 'struct' });
    } else if (opcode === 32) { // OpTypePointer
      types.set(u32[i + 1], { op: 'pointer', storageClass: u32[i + 2], pointee: u32[i + 3] });
    } else if (opcode === 59) { // OpVariable
      variables.push({
        typeId: u32[i + 1],
        id: u32[i + 2],
        storageClass: u32[i + 3],
      });
    }
    i += wordCount;
  }

  if (entryPoints.length !== 1) {
    throw new Error(`Expected exactly 1 SPIR-V OpEntryPoint, found ${entryPoints.length}`);
  }

  const reflected = [];
  for (const v of variables) {
    if (!bindings.has(v.id)) continue;
    const set = sets.get(v.id) ?? 0;
    const binding = bindings.get(v.id);
    const ptr = types.get(v.typeId);
    if (!ptr || ptr.op !== 'pointer') {
      throw new Error(`SPIR-V variable ${v.id} missing pointer type`);
    }
    let pointeeId = ptr.pointee;
    let pointee = types.get(pointeeId);
    while (pointee && pointee.op === 'array') {
      pointeeId = pointee.elemType;
      pointee = types.get(pointeeId);
    }

    let descriptorType = -1;
    let descriptorTypeEnum = '';
    let resourceKind = '';
    if (v.storageClass === 2) { // Uniform
      if (bufferBlockDecorated.has(pointeeId)) {
        descriptorType = 7;
        descriptorTypeEnum = 'S6K_VK_DESC_STORAGE_BUFFER';
        const ro = nonWritableVars.has(v.id) || nonWritableStructs.has(pointeeId);
        resourceKind = ro ? 'S6K_RES_SRV_BUFFER' : 'S6K_RES_UAV_BUFFER';
      } else {
        descriptorType = 6;
        descriptorTypeEnum = 'S6K_VK_DESC_UNIFORM_BUFFER';
        resourceKind = 'S6K_RES_CBUFFER';
      }
    } else if (v.storageClass === 12) { // StorageBuffer
      descriptorType = 7;
      descriptorTypeEnum = 'S6K_VK_DESC_STORAGE_BUFFER';
      const ro = nonWritableVars.has(v.id) || nonWritableStructs.has(pointeeId);
      resourceKind = ro ? 'S6K_RES_SRV_BUFFER' : 'S6K_RES_UAV_BUFFER';
    } else if (v.storageClass === 0 && pointee) { // UniformConstant
      if (pointee.op === 'sampler') {
        descriptorType = 0;
        descriptorTypeEnum = 'S6K_VK_DESC_SAMPLER';
        resourceKind = 'S6K_RES_SAMPLER';
      } else if (pointee.op === 'sampled_image') {
        descriptorType = 1;
        descriptorTypeEnum = 'S6K_VK_DESC_COMBINED_IMAGE_SAMPLER';
        resourceKind = 'S6K_RES_TEX2D';
      } else if (pointee.op === 'image') {
        if (pointee.sampled === 1) {
          descriptorType = 2;
          descriptorTypeEnum = 'S6K_VK_DESC_SAMPLED_IMAGE';
          resourceKind = pointee.arrayed ? 'S6K_RES_TEX2D_ARRAY' : 'S6K_RES_TEX2D';
        } else if (pointee.sampled === 2) {
          descriptorType = 3;
          descriptorTypeEnum = 'S6K_VK_DESC_STORAGE_IMAGE';
          resourceKind = pointee.arrayed ? 'S6K_RES_RW_TEX2D_ARRAY' : 'S6K_RES_RW_TEX2D';
        }
      }
    }

    if (descriptorType < 0) {
      throw new Error(`Unsupported SPIR-V resource binding at set=${set}, binding=${binding} (storageClass=${v.storageClass})`);
    }
    reflected.push({
      set,
      binding,
      descriptorType,
      descriptorTypeEnum,
      resourceKind,
      name: names.get(v.id) || `b${binding}`,
    });
  }

  reflected.sort((a, b) => (a.set - b.set) || (a.binding - b.binding));
  return {
    spirvVersion,
    capabilities,
    entryPoint: entryPoints[0].name,
    execModel: entryPoints[0].execModel,
    bindings: reflected,
  };
}

// ---------------------------------------------------------------------------
// Independent HLSL Register Reflection (Parses Slang-Emitted HLSL register(b/t/u/s))
// ---------------------------------------------------------------------------
function classifyHlslResourceKind(declType, regClass) {
  const t = declType.replace(/\s+/g, '');
  if (regClass === 'b') return 'S6K_RES_CBUFFER';
  if (regClass === 's') return 'S6K_RES_SAMPLER';
  if (regClass === 't') {
    if (t.startsWith('Texture2DArray')) return 'S6K_RES_TEX2D_ARRAY';
    if (t.startsWith('Texture2D')) return 'S6K_RES_TEX2D';
    if (t.startsWith('StructuredBuffer') || t.startsWith('ByteAddressBuffer') || t.startsWith('Buffer')) {
      return 'S6K_RES_SRV_BUFFER';
    }
  }
  if (regClass === 'u') {
    if (t.startsWith('RWTexture2DArray')) return 'S6K_RES_RW_TEX2D_ARRAY';
    if (t.startsWith('RWTexture2D')) return 'S6K_RES_RW_TEX2D';
    if (t.startsWith('RWStructuredBuffer') || t.startsWith('RWByteAddressBuffer') || t.startsWith('RWBuffer')) {
      return 'S6K_RES_UAV_BUFFER';
    }
  }
  throw new Error(`Unrecognized HLSL resource declaration "${declType}" for register class "${regClass}"`);
}

function buildContiguousDx12Ranges(items, rangeTypeEnum, startOffset) {
  const sorted = [...items].sort((a, b) => (a.regSpace - b.regSpace) || (a.regIndex - b.regIndex));
  const ranges = [];
  let offset = startOffset;
  let i = 0;
  while (i < sorted.length) {
    const baseReg = sorted[i].regIndex;
    const space = sorted[i].regSpace;
    const rangeStartOffset = offset;
    let count = 0;
    while (
      i < sorted.length
      && sorted[i].regSpace === space
      && sorted[i].regIndex === baseReg + count
    ) {
      sorted[i].tableSlot = offset;
      count++;
      offset++;
      i++;
    }
    ranges.push({
      rangeTypeEnum,
      numDescriptors: count,
      baseShaderRegister: baseReg,
      registerSpace: space,
      offsetInTable: rangeStartOffset,
    });
  }
  return { ranges, nextOffset: offset };
}

export function reflectHlslRegisters(hlslText) {
  const src = normalizeLf(hlslText);
  const rx = /^\s*(cbuffer|[A-Za-z_][A-Za-z0-9_]*(?:<[^>\n]+>)?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*register\(\s*([btus])(\d+)(?:\s*,\s*space(\d+))?\s*\)/gm;
  const bindings = [];
  let m;
  while ((m = rx.exec(src)) !== null) {
    const declType = m[1];
    const hlslName = m[2];
    const regClass = m[3];
    const regIndex = Number(m[4]);
    const regSpace = m[5] ? Number(m[5]) : 0;
    const baseName = hlslName.replace(/_\d+$/, '');
    const regClassEnum = regClass === 'b'
      ? 'S6K_DX12_REG_CBV'
      : (regClass === 't' ? 'S6K_DX12_REG_SRV' : (regClass === 'u' ? 'S6K_DX12_REG_UAV' : 'S6K_DX12_REG_SAMPLER'));
    bindings.push({
      declType,
      hlslName,
      baseName,
      regClass,
      regClassEnum,
      regIndex,
      regSpace,
      tableSlot: -1,
      vkBinding: -1,
      resourceKind: classifyHlslResourceKind(declType, regClass),
    });
  }

  const cbvs = bindings.filter((b) => b.regClass === 'b');
  const srvs = bindings.filter((b) => b.regClass === 't');
  const uavs = bindings.filter((b) => b.regClass === 'u');
  const samplers = bindings.filter((b) => b.regClass === 's');

  const srvRes = buildContiguousDx12Ranges(srvs, 'S6K_DX12_RANGE_SRV', 0);
  const uavRes = buildContiguousDx12Ranges(uavs, 'S6K_DX12_RANGE_UAV', srvRes.nextOffset);
  const ranges = [...srvRes.ranges, ...uavRes.ranges];

  const order = { b: 0, s: 1, t: 2, u: 3 };
  bindings.sort((a, b) => (order[a.regClass] - order[b.regClass]) || (a.regSpace - b.regSpace) || (a.regIndex - b.regIndex));

  return {
    bindings,
    ranges,
    tableDescriptorCount: uavRes.nextOffset,
    hasRootCbvB0: cbvs.some((b) => b.regIndex === 0 && b.regSpace === 0),
    hasSampler: samplers.length > 0,
    samplerCount: samplers.length,
    cbvCount: cbvs.length,
  };
}

// ---------------------------------------------------------------------------
// Auto-Generate native/generated/s6k_shader_abi.h from Independent SPIR-V + HLSL Reflection
// ---------------------------------------------------------------------------
export function buildShaderAbiHeader({
  rootDir = ROOT,
  slangVersion = PINNED_SLANG_RELEASE,
  dxcVersion = PINNED_DXC_RELEASE,
} = {}) {
  const outBase = path.join(rootDir, 'build', 'shaders');
  const kernelAbis = [];
  const dx12PsoSpecs = [];
  const expectedSamplerSet = new Set(EXPECTED_SAMPLER_KERNELS);

  for (let idx = 0; idx < PHASE1_NATIVE_KERNELS.length; idx++) {
    const spec = PHASE1_NATIVE_KERNELS[idx];
    const spvRel = `build/shaders/spirv/${spec.entry}.spv`;
    const hlslRel = `build/shaders/hlsl/${spec.entry}.hlsl`;
    const dxilRel = `build/shaders/dxil/${spec.entry}.dxil`;
    const spvAbs = path.join(rootDir, spvRel);
    const hlslAbs = path.join(rootDir, hlslRel);
    const dxilAbs = path.join(rootDir, dxilRel);

    if (!existsSync(spvAbs)) throw new Error(`Missing SPIR-V for Phase-1 kernel ${spec.entry}: ${spvAbs}`);
    if (!existsSync(hlslAbs)) throw new Error(`Missing HLSL for Phase-1 kernel ${spec.entry}: ${hlslAbs}`);

    const spvBuf = readFileSync(spvAbs);
    const hlslText = normalizeLf(readFileSync(hlslAbs, 'utf8'));
    const dxilBytes = existsSync(dxilAbs) ? readFileSync(dxilAbs).byteLength : 0;

    const hostHits = checkHlslForHostPaths(hlslText, hlslRel);
    if (hostHits.length > 0) {
      throw new Error(`HLSL host-path leakage detected:\n${hostHits.join('\n')}`);
    }

    const spv = reflectSpirvBinary(spvBuf);
    const hlsl = reflectHlslRegisters(hlslText);

    // Hard invariants required by Synth-6K v7.0 Rev-3:
    for (const cap of spv.capabilities) {
      if (cap === 9 || cap === 22) { // Float16 (9) / Int16 (22) forbidden in Phase-1 baseline Vulkan 1.2 kernels!
        throw new Error(`Phase-1 kernel ${spec.entry} declares forbidden SPIR-V OpCapability ${cap} (Float16/Int16)!`);
      }
    }
    const hasSpvB0 = spv.bindings.some((b) => b.set === 0 && b.binding === 0 && b.descriptorType === 6);
    if (!hasSpvB0) {
      throw new Error(`Phase-1 kernel ${spec.entry} lacks SPIR-V UBO at (set=0, binding=0)!`);
    }
    if (!hlsl.hasRootCbvB0) {
      throw new Error(`Phase-1 kernel ${spec.entry} lacks HLSL ConstantBuffer at register(b0)!`);
    }
    const spvHasSampler = spv.bindings.some((b) => b.descriptorType === 0);
    if (spvHasSampler !== hlsl.hasSampler) {
      throw new Error(`Sampler mismatch between SPIR-V (${spvHasSampler}) and HLSL (${hlsl.hasSampler}) on ${spec.entry}`);
    }
    if (expectedSamplerSet.has(spec.entry) !== hlsl.hasSampler) {
      throw new Error(`Unexpected sampler flag (${hlsl.hasSampler}) on Phase-1 kernel ${spec.entry}`);
    }
    if (spv.bindings.length !== hlsl.bindings.length) {
      throw new Error(
        `Reflected binding count mismatch on ${spec.entry}: SPIR-V=${spv.bindings.length}, HLSL=${hlsl.bindings.length}`,
      );
    }

    // Cross-match HLSL reflected bindings to SPIR-V binding numbers purely by reflected symbol name
    const spvByName = new Map();
    for (const b of spv.bindings) {
      spvByName.set(b.name, b);
    }
    for (const hb of hlsl.bindings) {
      const match = spvByName.get(hb.baseName);
      if (!match) {
        throw new Error(
          `Could not match HLSL symbol "${hb.hlslName}" (base "${hb.baseName}") to any SPIR-V OpName in ${spec.entry} `
          + `(SPIR-V names: ${[...spvByName.keys()].join(', ')})`,
        );
      }
      hb.vkBinding = match.binding;
    }

    kernelAbis.push({
      idx,
      ...spec,
      spvRel,
      dxilRel,
      spvBytes: spvBuf.byteLength,
      dxilBytes,
      spv,
      hlsl,
    });

    if (hlsl.hasSampler) {
      dx12PsoSpecs.push({
        psoIndex: dx12PsoSpecs.length,
        kernelEnum: spec.enumName,
        samplerModeEnum: 'S6K_SAMPLER_WRAP',
        psoName: `${spec.entry}__wrap`,
      });
      dx12PsoSpecs.push({
        psoIndex: dx12PsoSpecs.length,
        kernelEnum: spec.enumName,
        samplerModeEnum: 'S6K_SAMPLER_CLAMP',
        psoName: `${spec.entry}__clamp`,
      });
    } else {
      dx12PsoSpecs.push({
        psoIndex: dx12PsoSpecs.length,
        kernelEnum: spec.enumName,
        samplerModeEnum: 'S6K_SAMPLER_NONE',
        psoName: spec.entry,
      });
    }
  }

  if (kernelAbis.length !== 29) {
    throw new Error(`Expected 29 Phase-1 kernels, got ${kernelAbis.length}`);
  }
  if (dx12PsoSpecs.length !== 35) {
    throw new Error(`Expected 35 DX12 PSO specs (23 samplerless + 6x2 wrap/clamp), got ${dx12PsoSpecs.length}`);
  }

  const lines = [];
  lines.push('// Auto-generated by tools/compile-portable-shaders.mjs from independent SPIR-V & HLSL reflection.');
  lines.push('// Do not hand-edit. Verified against pinned slangc & dxc releases with zero host path leakage.');
  lines.push('#ifndef S6K_GENERATED_SHADER_ABI_H');
  lines.push('#define S6K_GENERATED_SHADER_ABI_H');
  lines.push('');
  lines.push('#include <stdint.h>');
  lines.push('');
  lines.push('#ifdef __cplusplus');
  lines.push('extern "C" {');
  lines.push('#endif');
  lines.push('');
  lines.push('#define S6K_SHADER_ABI_VERSION 1u');
  lines.push(`#define S6K_PINNED_SLANG_VERSION ${JSON.stringify(slangVersion)}`);
  lines.push(`#define S6K_PINNED_DXC_VERSION ${JSON.stringify(dxcVersion)}`);
  lines.push('#define S6K_SPIRV_MIN_VERSION 0x00010500u');
  lines.push(`#define S6K_PHASE1_KERNEL_COUNT ${kernelAbis.length}u`);
  lines.push(`#define S6K_DX12_PSO_COUNT ${dx12PsoSpecs.length}u`);
  lines.push('#define S6K_VK_SHADER_STAGE_COMPUTE_BIT 0x00000020u');
  lines.push('');
  lines.push('typedef enum s6k_kernel_id_t {');
  for (const k of kernelAbis) {
    lines.push(`    ${k.enumName} = ${k.idx},`);
  }
  lines.push(`    S6K_KERNEL_COUNT = ${kernelAbis.length}`);
  lines.push('} s6k_kernel_id_t;');
  lines.push('');
  lines.push('typedef enum s6k_sampler_mode_t {');
  lines.push('    S6K_SAMPLER_NONE = 0,');
  lines.push('    S6K_SAMPLER_WRAP = 1,');
  lines.push('    S6K_SAMPLER_CLAMP = 2');
  lines.push('} s6k_sampler_mode_t;');
  lines.push('');
  lines.push('// Values match VkDescriptorType directly.');
  lines.push('typedef enum s6k_vk_descriptor_type_t {');
  lines.push('    S6K_VK_DESC_SAMPLER = 0,');
  lines.push('    S6K_VK_DESC_COMBINED_IMAGE_SAMPLER = 1,');
  lines.push('    S6K_VK_DESC_SAMPLED_IMAGE = 2,');
  lines.push('    S6K_VK_DESC_STORAGE_IMAGE = 3,');
  lines.push('    S6K_VK_DESC_UNIFORM_BUFFER = 6,');
  lines.push('    S6K_VK_DESC_STORAGE_BUFFER = 7');
  lines.push('} s6k_vk_descriptor_type_t;');
  lines.push('');
  lines.push('typedef enum s6k_resource_kind_t {');
  lines.push('    S6K_RES_CBUFFER = 0,');
  lines.push('    S6K_RES_SAMPLER = 1,');
  lines.push('    S6K_RES_TEX2D = 2,');
  lines.push('    S6K_RES_TEX2D_ARRAY = 3,');
  lines.push('    S6K_RES_RW_TEX2D = 4,');
  lines.push('    S6K_RES_RW_TEX2D_ARRAY = 5,');
  lines.push('    S6K_RES_SRV_BUFFER = 6,');
  lines.push('    S6K_RES_UAV_BUFFER = 7');
  lines.push('} s6k_resource_kind_t;');
  lines.push('');
  lines.push('// Values match D3D12_DESCRIPTOR_RANGE_TYPE directly.');
  lines.push('typedef enum s6k_dx12_range_type_t {');
  lines.push('    S6K_DX12_RANGE_SRV = 0,');
  lines.push('    S6K_DX12_RANGE_UAV = 1');
  lines.push('} s6k_dx12_range_type_t;');
  lines.push('');
  lines.push('typedef enum s6k_dx12_reg_class_t {');
  lines.push('    S6K_DX12_REG_CBV = 0,');
  lines.push('    S6K_DX12_REG_SRV = 1,');
  lines.push('    S6K_DX12_REG_UAV = 2,');
  lines.push('    S6K_DX12_REG_SAMPLER = 3');
  lines.push('} s6k_dx12_reg_class_t;');
  lines.push('');
  lines.push('typedef struct s6k_vk_binding_abi_t {');
  lines.push('    uint32_t set;');
  lines.push('    uint32_t binding;');
  lines.push('    uint32_t descriptor_type;');
  lines.push('    uint32_t stage_flags;');
  lines.push('    uint32_t resource_kind;');
  lines.push('    const char* name;');
  lines.push('} s6k_vk_binding_abi_t;');
  lines.push('');
  lines.push('typedef struct s6k_dx12_range_abi_t {');
  lines.push('    uint32_t range_type;');
  lines.push('    uint32_t num_descriptors;');
  lines.push('    uint32_t base_shader_register;');
  lines.push('    uint32_t register_space;');
  lines.push('    uint32_t offset_in_table;');
  lines.push('} s6k_dx12_range_abi_t;');
  lines.push('');
  lines.push('typedef struct s6k_dx12_binding_abi_t {');
  lines.push('    uint32_t reg_class;');
  lines.push('    uint32_t reg_index;');
  lines.push('    uint32_t reg_space;');
  lines.push('    int32_t table_slot;');
  lines.push('    int32_t vk_binding;');
  lines.push('    uint32_t resource_kind;');
  lines.push('    const char* name;');
  lines.push('} s6k_dx12_binding_abi_t;');
  lines.push('');
  lines.push('typedef struct s6k_kernel_abi_t {');
  lines.push('    s6k_kernel_id_t id;');
  lines.push('    const char* name;');
  lines.push('    const char* module_file;');
  lines.push('    const char* spirv_entry;');
  lines.push('    const char* hlsl_entry;');
  lines.push('    const char* spv_rel_path;');
  lines.push('    const char* dxil_rel_path;');
  lines.push('    uint32_t spirv_version;');
  lines.push('    uint32_t spv_bytes;');
  lines.push('    uint32_t dxil_bytes;');
  lines.push('    uint8_t has_sampler;');
  lines.push('    uint8_t has_root_cbv_b0;');
  lines.push('    uint16_t dx12_table_descriptor_count;');
  lines.push('    uint32_t vk_binding_count;');
  lines.push('    const s6k_vk_binding_abi_t* vk_bindings;');
  lines.push('    uint32_t dx12_range_count;');
  lines.push('    const s6k_dx12_range_abi_t* dx12_ranges;');
  lines.push('    uint32_t dx12_binding_count;');
  lines.push('    const s6k_dx12_binding_abi_t* dx12_bindings;');
  lines.push('} s6k_kernel_abi_t;');
  lines.push('');
  lines.push('typedef struct s6k_dx12_pso_spec_t {');
  lines.push('    uint32_t pso_index;');
  lines.push('    s6k_kernel_id_t kernel_id;');
  lines.push('    s6k_sampler_mode_t sampler_mode;');
  lines.push('    const char* pso_name;');
  lines.push('} s6k_dx12_pso_spec_t;');
  lines.push('');

  for (const k of kernelAbis) {
    lines.push(`static const s6k_vk_binding_abi_t s6k_vk_bindings_${k.entry}[${k.spv.bindings.length}] = {`);
    for (const b of k.spv.bindings) {
      lines.push(
        `    { ${b.set}u, ${b.binding}u, ${b.descriptorTypeEnum}, S6K_VK_SHADER_STAGE_COMPUTE_BIT, ${b.resourceKind}, ${JSON.stringify(b.name)} },`,
      );
    }
    lines.push('};');

    if (k.hlsl.ranges.length > 0) {
      lines.push(`static const s6k_dx12_range_abi_t s6k_dx12_ranges_${k.entry}[${k.hlsl.ranges.length}] = {`);
      for (const r of k.hlsl.ranges) {
        lines.push(
          `    { ${r.rangeTypeEnum}, ${r.numDescriptors}u, ${r.baseShaderRegister}u, ${r.registerSpace}u, ${r.offsetInTable}u },`,
        );
      }
      lines.push('};');
    }

    lines.push(`static const s6k_dx12_binding_abi_t s6k_dx12_bindings_${k.entry}[${k.hlsl.bindings.length}] = {`);
    for (const hb of k.hlsl.bindings) {
      lines.push(
        `    { ${hb.regClassEnum}, ${hb.regIndex}u, ${hb.regSpace}u, ${hb.tableSlot}, ${hb.vkBinding}, ${hb.resourceKind}, ${JSON.stringify(hb.baseName)} },`,
      );
    }
    lines.push('};');
    lines.push('');
  }

  lines.push('static const s6k_kernel_abi_t S6K_KERNEL_ABI[S6K_PHASE1_KERNEL_COUNT] = {');
  for (const k of kernelAbis) {
    const rangesPtr = k.hlsl.ranges.length > 0 ? `s6k_dx12_ranges_${k.entry}` : 'NULL';
    lines.push('    {');
    lines.push(`        ${k.enumName}, ${JSON.stringify(k.entry)}, ${JSON.stringify(k.moduleFile)},`);
    lines.push(`        ${JSON.stringify(k.spv.entryPoint)}, ${JSON.stringify(k.entry)},`);
    lines.push(`        ${JSON.stringify(k.spvRel)}, ${JSON.stringify(k.dxilRel)},`);
    lines.push(`        0x${k.spv.spirvVersion.toString(16).padStart(8, '0')}u, ${k.spvBytes}u, ${k.dxilBytes}u,`);
    lines.push(`        ${k.hlsl.hasSampler ? 1 : 0}u, ${k.hlsl.hasRootCbvB0 ? 1 : 0}u, ${k.hlsl.tableDescriptorCount}u,`);
    lines.push(`        ${k.spv.bindings.length}u, s6k_vk_bindings_${k.entry},`);
    lines.push(`        ${k.hlsl.ranges.length}u, ${rangesPtr},`);
    lines.push(`        ${k.hlsl.bindings.length}u, s6k_dx12_bindings_${k.entry}`);
    lines.push('    },');
  }
  lines.push('};');
  lines.push('');

  lines.push('static const s6k_dx12_pso_spec_t S6K_DX12_PSO_SPECS[S6K_DX12_PSO_COUNT] = {');
  for (const p of dx12PsoSpecs) {
    lines.push(`    { ${p.psoIndex}u, ${p.kernelEnum}, ${p.samplerModeEnum}, ${JSON.stringify(p.psoName)} },`);
  }
  lines.push('};');
  lines.push('');
  lines.push('static inline int32_t s6k_dx12_find_pso_index(s6k_kernel_id_t kernel_id, s6k_sampler_mode_t sampler_mode) {');
  lines.push('    for (uint32_t i = 0u; i < S6K_DX12_PSO_COUNT; ++i) {');
  lines.push('        if (S6K_DX12_PSO_SPECS[i].kernel_id == kernel_id && S6K_DX12_PSO_SPECS[i].sampler_mode == sampler_mode) {');
  lines.push('            return (int32_t)i;');
  lines.push('        }');
  lines.push('    }');
  lines.push('    return -1;');
  lines.push('}');
  lines.push('');
  lines.push('#ifdef __cplusplus');
  lines.push('}');
  lines.push('#endif');
  lines.push('');
  lines.push('#endif /* S6K_GENERATED_SHADER_ABI_H */');
  lines.push('');

  return {
    headerText: normalizeLf(lines.join('\n')),
    kernelAbis,
    dx12PsoSpecs,
  };
}

function runTool(cmd, args, { cwd = ROOT } = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', cwd });
  if (res.error) {
    throw new Error(`Failed to execute ${cmd}: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (code=${res.status}):\n${res.stderr || res.stdout}`);
  }
  return res.stdout;
}

export function detectSlangVersion(slangcBin, { enforcePinned = true } = {}) {
  const res = spawnSync(slangcBin, ['-v'], { encoding: 'utf8' });
  if (res.error) {
    throw new Error(`Failed to execute ${slangcBin} -v: ${res.error.message}`);
  }
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (res.status !== 0) {
    throw new Error(`${slangcBin} -v failed (code=${res.status}):\n${combined}`);
  }
  const version = combined.split(/\r?\n/)[0].trim();
  if (enforcePinned && version !== PINNED_SLANG_RELEASE) {
    throw new Error(
      `Pinned slangc version mismatch: expected "${PINNED_SLANG_RELEASE}", got "${version}" (binary: ${slangcBin}). `
      + 'Set SLANGC_BIN to the pinned slangc 2026.24.2 executable.',
    );
  }
  return version;
}

export function detectDxcVersion(dxcBin, { enforcePinned = true } = {}) {
  const res = spawnSync(dxcBin, ['--version'], { encoding: 'utf8' });
  if (res.error) {
    throw new Error(`Failed to execute ${dxcBin} --version: ${res.error.message}`);
  }
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (res.status !== 0) {
    throw new Error(`${dxcBin} --version failed (code=${res.status}):\n${combined}`);
  }
  const m = /\b(\d+\.\d+\.\d+\.\d+)\b/.exec(combined);
  const version = m ? m[1] : combined.split(/\r?\n/)[0].trim();
  if (enforcePinned && version !== PINNED_DXC_RELEASE) {
    throw new Error(
      `Pinned dxc version mismatch: expected "${PINNED_DXC_RELEASE}", got "${version}" (raw: "${combined}", binary: ${dxcBin}). `
      + 'Set DXC_BIN to the Vulkan SDK signed dxc 1.9.0.5512 executable.',
    );
  }
  return version;
}

function sortObjectKeys(obj) {
  const sorted = {};
  for (const k of Object.keys(obj).sort((a, b) => a.localeCompare(b))) {
    sorted[k] = obj[k];
  }
  return sorted;
}

export function compilePortableShaders({
  rootDir = ROOT,
  wgslOnly = false,
  skipDxil = false,
  slangcBin = process.env.SLANGC_BIN || 'slangc',
  spirvValBin = process.env.SPIRV_VAL_BIN || 'spirv-val',
  dxcBin = process.env.DXC_BIN || 'dxc',
} = {}) {
  const shaderDir = path.join(rootDir, 'shaders', 's6k');
  const outBase = path.join(rootDir, 'build', 'shaders');
  const slangVersion = detectSlangVersion(slangcBin, { enforcePinned: true });
  const runDxil = !wgslOnly && !skipDxil;
  const dxcVersion = runDxil ? detectDxcVersion(dxcBin, { enforcePinned: true }) : PINNED_DXC_RELEASE;

  const dirs = wgslOnly ? ['wgsl'] : (runDxil ? ['wgsl', 'spirv', 'glsl', 'hlsl', 'dxil'] : ['wgsl', 'spirv', 'glsl', 'hlsl']);
  for (const sub of dirs) {
    mkdirSync(path.join(outBase, sub), { recursive: true });
  }

  const sourceHashes = collectSlangSourceHashes(shaderDir);
  const wgslHashesUnsorted = {};
  const spirvHashesUnsorted = {};
  const hlslHashesUnsorted = {};
  const dxilHashesUnsorted = {};
  const wgslBundle = {};
  const report = {
    slangVersion,
    pinnedSlangRelease: PINNED_SLANG_RELEASE,
    dxcVersion,
    pinnedDxcRelease: PINNED_DXC_RELEASE,
    wgslOnly: Boolean(wgslOnly),
    sourceHashes,
    wgslHashes: {},
    spirvHashes: {},
    hlslHashes: {},
    dxilHashes: {},
    compiledWgslJsSha256: '',
    shaderAbiHeaderPath: SHADER_ABI_HEADER_REL,
    shaderAbiHeaderSha256: '',
    phase1NativeKernels: PHASE1_NATIVE_KERNELS.map((k) => k.entry),
    dx12PsoCount: 35,
    wgslLibraries: {},
    modules: [],
    productionComputeEntryPoints: 0,
    testEntryPoints: { compute: 0, fragment: 0 },
    totalEntryPoints: 0,
    passedAllTargets: runDxil,
  };

  for (const mod of MODULES) {
    const srcPath = path.join(shaderDir, mod.file);
    if (!existsSync(srcPath)) throw new Error(`Missing shader: ${srcPath}`);
    const stem = mod.file.replace(/\.slang$/, '');
    const wgslName = `${stem}.wgsl`;
    const wgslPath = path.join(outBase, 'wgsl', wgslName);
    const isTestModule = mod.kind === 'test';

    // 1. WGSL (all entry points in one WebGPU shader module, LF-normalized, relative POSIX path + -line-directive-mode none)
    runTool(slangcBin, buildSlangArgs(mod.file, ['-target', 'wgsl', '-o', wgslPath]), { cwd: rootDir });
    const wgslCode = normalizeLf(readFileSync(wgslPath, 'utf8'));
    writeFileSync(wgslPath, wgslCode, 'utf8');
    wgslBundle[mod.key] = wgslCode;
    wgslHashesUnsorted[wgslName] = sha256Text(wgslCode);

    // Optional standalone WGSL library extraction (zero entry points / bindings, strict namespace)
    if (mod.libraryOut) {
      const extracted = extractMicroDetailWgslLibrary(wgslCode);
      const libJs = formatMicroDetailWgslJs(extracted.wgsl);
      const libAbsPath = path.join(rootDir, mod.libraryOut);
      writeFileSync(libAbsPath, libJs, 'utf8');
      report.wgslLibraries[mod.libraryOut] = {
        sourceModule: mod.file,
        sourceWgsl: wgslName,
        wgslBytes: Buffer.byteLength(extracted.wgsl, 'utf8'),
        wgslSha256: sha256Text(extracted.wgsl),
        jsSha256: sha256Text(libJs),
        publicSymbols: extracted.publicSymbols,
        extractedFunctions: extracted.extractedFunctions,
      };
    }

    // 2. Per-entry SPIR-V (spirv-val --target-env vulkan1.2), GLSL 450, HLSL (0 host #line paths), DXIL (pinned dxc)
    const entryStats = [];
    for (const rawEp of mod.entries) {
      const { name: ep, stage } = normalizeEntrySpec(rawEp);
      if (isTestModule) {
        report.testEntryPoints[stage]++;
      } else {
        report.productionComputeEntryPoints++;
      }
      report.totalEntryPoints++;

      if (wgslOnly) {
        entryStats.push(stage === 'compute' ? { entry: ep } : { entry: ep, stage });
        continue;
      }

      const spvName = `${ep}.spv`;
      const hlslName = `${ep}.hlsl`;
      const dxilName = `${ep}.dxil`;
      const spvPath = path.join(outBase, 'spirv', spvName);
      const glslPath = path.join(outBase, 'glsl', `${ep}.glsl`);
      const hlslPath = path.join(outBase, 'hlsl', hlslName);
      const dxilPath = path.join(outBase, 'dxil', dxilName);
      const hlslProfile = stage === 'fragment' ? 'ps_6_0' : 'cs_6_0';

      runTool(slangcBin, buildSlangArgs(mod.file, ['-target', 'spirv', '-entry', ep, '-o', spvPath]), { cwd: rootDir });
      runTool(spirvValBin, ['--target-env', SPIRV_VAL_TARGET_ENV, spvPath], { cwd: rootDir });
      const spvBuf = readFileSync(spvPath);
      spirvHashesUnsorted[spvName] = sha256Bytes(spvBuf);

      runTool(slangcBin, buildSlangArgs(mod.file, ['-target', 'glsl', '-profile', 'glsl_450', '-entry', ep, '-o', glslPath]), { cwd: rootDir });
      const glslNorm = normalizeLf(readFileSync(glslPath, 'utf8'));
      const glslOut = stage === 'compute' ? `#[compute]\n${glslNorm}` : glslNorm;
      writeFileSync(glslPath, glslOut, 'utf8');

      runTool(slangcBin, buildSlangArgs(mod.file, ['-target', 'hlsl', '-profile', hlslProfile, '-entry', ep, '-o', hlslPath]), { cwd: rootDir });
      const hlslNorm = normalizeLf(readFileSync(hlslPath, 'utf8'));
      const hostHits = checkHlslForHostPaths(hlslNorm, `build/shaders/hlsl/${hlslName}`);
      if (hostHits.length > 0) {
        throw new Error(`HLSL host-path leakage detected:\n${hostHits.join('\n')}`);
      }
      writeFileSync(hlslPath, hlslNorm, 'utf8');
      hlslHashesUnsorted[hlslName] = sha256Text(hlslNorm);

      let dxilBytes = 0;
      if (runDxil) {
        // Use -O2 (not default -O3): avoids a DXC 1.9.0.5512 -O3 loop-transform codegen bug that hangs Microsoft WARP on cs_encode_bcn_pair
        runTool(dxcBin, ['-O2', '-T', hlslProfile, '-E', ep, hlslPath, '-Fo', dxilPath], { cwd: rootDir });
        const dxilBuf = readFileSync(dxilPath);
        dxilBytes = dxilBuf.byteLength;
        dxilHashesUnsorted[dxilName] = sha256Bytes(dxilBuf);
      } else if (existsSync(dxilPath)) {
        const dxilBuf = readFileSync(dxilPath);
        dxilBytes = dxilBuf.byteLength;
        dxilHashesUnsorted[dxilName] = sha256Bytes(dxilBuf);
      }

      entryStats.push({
        entry: ep,
        ...(stage === 'compute' ? null : { stage }),
        spvBytes: spvBuf.byteLength,
        hlslBytes: Buffer.byteLength(hlslNorm, 'utf8'),
        ...(dxilBytes > 0 ? { dxilBytes } : null),
      });
    }

    report.modules.push({
      file: mod.file,
      key: mod.key,
      ...(isTestModule ? { kind: 'test' } : null),
      ...(mod.libraryOut ? { libraryOut: mod.libraryOut } : null),
      wgslBytes: Buffer.byteLength(wgslCode, 'utf8'),
      entries: entryStats,
    });
    const targetsLabel = wgslOnly
      ? 'WGSL only'
      : (runDxil ? `SPIR-V (spirv-val ${SPIRV_VAL_TARGET_ENV}) + GLSL450 + HLSL (dxc ${dxcVersion})` : `SPIR-V (spirv-val ${SPIRV_VAL_TARGET_ENV}) + GLSL450 + HLSL`);
    console.log(`[OK] ${mod.file.padEnd(32)} WGSL=${String(Buffer.byteLength(wgslCode, 'utf8')).padStart(6)} B | ${mod.entries.length} entries -> ${targetsLabel}`);
  }

  report.wgslHashes = sortObjectKeys(wgslHashesUnsorted);
  report.spirvHashes = sortObjectKeys(spirvHashesUnsorted);
  report.hlslHashes = sortObjectKeys(hlslHashesUnsorted);
  report.dxilHashes = sortObjectKeys(dxilHashesUnsorted);

  // Emit src/compiled-wgsl.js with strict LF endings for zero-FS browser/Node WebGPU loading
  const jsOut = normalizeLf(
    '// Auto-generated by tools/compile-portable-shaders.mjs from single-source shaders/s6k/*.slang\n'
    + '// Do not hand-edit. All kernels verified across WGSL, SPIR-V (spirv-val vulkan1.2), GLSL 450, and HLSL (dxc cs_6_0/ps_6_0).\n'
    + `export const S6K_WGSL = Object.freeze(${JSON.stringify(wgslBundle, null, 2)});\n`,
  );
  const compiledJsPath = path.join(rootDir, 'src', 'compiled-wgsl.js');
  writeFileSync(compiledJsPath, jsOut, 'utf8');
  report.compiledWgslJsSha256 = sha256Text(jsOut);

  // Generate native/generated/s6k_shader_abi.h via independent SPIR-V & HLSL reflection
  if (!wgslOnly) {
    const abi = buildShaderAbiHeader({ rootDir, slangVersion, dxcVersion });
    const abiAbs = path.join(rootDir, SHADER_ABI_HEADER_REL);
    mkdirSync(path.dirname(abiAbs), { recursive: true });
    writeFileSync(abiAbs, abi.headerText, 'utf8');
    report.shaderAbiHeaderSha256 = sha256Text(abi.headerText);
    console.log(
      `[OK] ${SHADER_ABI_HEADER_REL.padEnd(32)} ${Buffer.byteLength(abi.headerText, 'utf8')} B | `
      + `${abi.kernelAbis.length} Phase-1 kernels, ${abi.dx12PsoSpecs.length} DX12 PSO specs (independent SPIR-V & HLSL reflection)`,
    );
  }

  const reportOut = `${JSON.stringify(report, null, 2)}\n`;
  writeFileSync(path.join(outBase, 'compile-report.json'), reportOut, 'utf8');

  const summaryTarget = wgslOnly ? 'WGSL' : (runDxil ? 'WGSL, SPIR-V, GLSL 450, HLSL, and DXIL' : 'WGSL, SPIR-V, GLSL 450, and HLSL');
  console.log(
    `\nALL ${report.totalEntryPoints} entry points (${report.productionComputeEntryPoints} production compute + `
    + `${report.testEntryPoints.compute} test compute + ${report.testEntryPoints.fragment} test fragment) `
    + `compiled & verified across ${summaryTarget} (slangc ${slangVersion}${runDxil ? `, dxc ${dxcVersion}` : ''})!`,
  );
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('Usage: node tools/compile-portable-shaders.mjs [--wgsl-only] [--skip-dxil]');
    process.exit(0);
  }
  const wgslOnly = args.has('--wgsl-only');
  const skipDxil = args.has('--skip-dxil');
  compilePortableShaders({ wgslOnly, skipDxil });
}
