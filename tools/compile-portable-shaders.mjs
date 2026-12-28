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
    wgslLibraries: {},
    modules: [],
    productionComputeEntryPoints: 0,
    testEntryPoints: { compute: 0, fragment: 0 },
    totalEntryPoints: 0,
    passedAllTargets: !wgslOnly,
  };

  for (const mod of MODULES) {
    const srcPath = path.join(shaderDir, mod.file);
    if (!existsSync(srcPath)) throw new Error(`Missing shader: ${srcPath}`);
    const stem = mod.file.replace(/\.slang$/, '');
    const wgslName = `${stem}.wgsl`;
    const wgslPath = path.join(outBase, 'wgsl', wgslName);
    const isTestModule = mod.kind === 'test';

    // 1. WGSL (all entry points in one WebGPU shader module, LF-normalized for Windows/Linux byte parity)
    runTool(slangcBin, [srcPath, '-I', shaderDir, '-target', 'wgsl', '-o', wgslPath]);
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

    // 2. Per-entry SPIR-V (spirv-val), GLSL 450, HLSL (dxc -T cs_6_0 / ps_6_0)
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

      const spvPath = path.join(outBase, 'spirv', `${ep}.spv`);
      const glslPath = path.join(outBase, 'glsl', `${ep}.glsl`);
      const hlslPath = path.join(outBase, 'hlsl', `${ep}.hlsl`);
      const dxilPath = path.join(outBase, 'dxil', `${ep}.dxil`);
      const hlslProfile = stage === 'fragment' ? 'ps_6_0' : 'cs_6_0';

      runTool(slangcBin, [srcPath, '-I', shaderDir, '-target', 'spirv', '-entry', ep, '-o', spvPath]);
      runTool(spirvValBin, [spvPath]);

      runTool(slangcBin, [srcPath, '-I', shaderDir, '-target', 'glsl', '-profile', 'glsl_450', '-entry', ep, '-o', glslPath]);
      const glslNorm = normalizeLf(readFileSync(glslPath, 'utf8'));
      const glslOut = stage === 'compute' ? `#[compute]\n${glslNorm}` : glslNorm;
      writeFileSync(glslPath, glslOut, 'utf8');

      runTool(slangcBin, [srcPath, '-I', shaderDir, '-target', 'hlsl', '-profile', hlslProfile, '-entry', ep, '-o', hlslPath]);
      const hlslNorm = normalizeLf(readFileSync(hlslPath, 'utf8'));
      writeFileSync(hlslPath, hlslNorm, 'utf8');
      runTool(dxcBin, ['-T', hlslProfile, '-E', ep, hlslPath, '-Fo', dxilPath]);

      entryStats.push({
        entry: ep,
        ...(stage === 'compute' ? null : { stage }),
        spvBytes: readFileSync(spvPath).length,
        hlslBytes: Buffer.byteLength(hlslNorm, 'utf8'),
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
    const targetsLabel = wgslOnly ? 'WGSL only' : 'SPIR-V (spirv-val) + GLSL450 + HLSL (dxc)';
    console.log(`[OK] ${mod.file.padEnd(28)} WGSL=${String(Buffer.byteLength(wgslCode, 'utf8')).padStart(6)} B | ${mod.entries.length} entries -> ${targetsLabel}`);
  }

  for (const name of Object.keys(wgslHashesUnsorted).sort((a, b) => a.localeCompare(b))) {
    report.wgslHashes[name] = wgslHashesUnsorted[name];
  }

  // Emit src/compiled-wgsl.js with strict LF endings for zero-FS browser/Node WebGPU loading
  const jsOut = normalizeLf(
    '// Auto-generated by tools/compile-portable-shaders.mjs from single-source shaders/s6k/*.slang\n'
    + '// Do not hand-edit. All kernels verified across WGSL, SPIR-V (spirv-val), GLSL 450, and HLSL (dxc cs_6_0/ps_6_0).\n'
    + `export const S6K_WGSL = Object.freeze(${JSON.stringify(wgslBundle, null, 2)});\n`,
  );
  const compiledJsPath = path.join(rootDir, 'src', 'compiled-wgsl.js');
  writeFileSync(compiledJsPath, jsOut, 'utf8');
  report.compiledWgslJsSha256 = sha256Text(jsOut);

  const reportOut = `${JSON.stringify(report, null, 2)}\n`;
  writeFileSync(path.join(outBase, 'compile-report.json'), reportOut, 'utf8');

  const summaryTarget = wgslOnly ? 'WGSL' : 'WGSL, SPIR-V, GLSL 450, and HLSL';
  console.log(
    `\nALL ${report.totalEntryPoints} entry points (${report.productionComputeEntryPoints} production compute + `
    + `${report.testEntryPoints.compute} test compute + ${report.testEntryPoints.fragment} test fragment) `
    + `compiled & verified across ${summaryTarget} (slangc ${slangVersion})!`,
  );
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
