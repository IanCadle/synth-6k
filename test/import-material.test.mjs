// Synth-6K v6.2 Custom PBR Importer CLI Pure-CPU Test Suite (test/import-material.test.mjs)
// Verifies:
//  1. Slug sanitization
//  2. Industry PBR naming convention auto-detection (Poly Haven, AmbientCG, Substance Painter,
//     Quixel Megascans, glTF) including prefix-collision safety (e.g. metal_plate_diff_4k.jpg)
//  3. Packed ARM vs separate AO + Roughness + Metallic synthesis vs explicit overrides
//  4. Optional opacity, emissive, DirectX->OpenGL normal flip (--normal-dx / auto-DX), border clamp,
//     and --tier auto budget routing (<256 KB blueprint, <=1536 KB ntc, >1536 KB ntc-4k)
//  5. End-to-end --dry-run --json CLI execution on a synthetic temp folder (0 Python/CUDA needed)
//  6. Clear, actionable error messages when albedo or normal map is missing or options are invalid

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ImportValidationError,
  checkImportPrerequisites,
  discoverPbrMaps,
  parseCliArgs,
  preprocessPbrMaps,
  resolveImportPlan,
  resolveTier,
  runImport,
  sanitizeSlug,
} from '../tools/s6k-import-material.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = path.join(ROOT, 'tools', 's6k-import-material.mjs');

test('1. sanitizeSlug normalizes folder names, filenames, punctuation & empty strings', () => {
  assert.equal(sanitizeSlug('My Cool Brick Wall! (4K)'), 'my_cool_brick_wall_4k');
  assert.equal(sanitizeSlug('painted_metal_diff_4k.jpg'), 'painted_metal_diff_4k');
  assert.equal(sanitizeSlug('custom_stone.s6k'), 'custom_stone');
  assert.equal(sanitizeSlug('   ___---___  '), 'custom_material');
  assert.equal(sanitizeSlug(''), 'custom_material');
});

test('2. discoverPbrMaps: Poly Haven + prefix-collision traps (metal_plate_diff_4k / rough_plaster)', () => {
  const polyHavenFiles = [
    '/assets/metal_plate/metal_plate_diff_4k.jpg',
    '/assets/metal_plate/metal_plate_nor_gl_4k.jpg',
    '/assets/metal_plate/metal_plate_arm_4k.jpg',
    '/assets/metal_plate/metal_plate_disp_4k.png',
    '/assets/metal_plate/metal_preview.jpg',
  ];
  const res = discoverPbrMaps(polyHavenFiles);
  assert.equal(res.maps.albedo, '/assets/metal_plate/metal_plate_diff_4k.jpg');
  assert.equal(res.maps.normal, '/assets/metal_plate/metal_plate_nor_gl_4k.jpg');
  assert.equal(res.maps.arm, '/assets/metal_plate/metal_plate_arm_4k.jpg');
  assert.equal(res.maps.height, '/assets/metal_plate/metal_plate_disp_4k.png');
  assert.equal(res.maps.metallic, null, 'metal_plate_diff_4k.jpg must NOT be misclassified as metallic');
  assert.equal(res.detectedNormalConvention, 'gl');
  assert.equal(res.armMode, 'packed');
  assert.deepEqual(res.unmatchedFiles, ['/assets/metal_plate/metal_preview.jpg']);

  const roughPrefixFiles = [
    '/assets/rough_plaster/rough_plaster_diff_4k.jpg',
    '/assets/rough_plaster/rough_plaster_nor_gl_4k.jpg',
    '/assets/rough_plaster/rough_plaster_rough_4k.jpg',
  ];
  const r2 = discoverPbrMaps(roughPrefixFiles);
  assert.equal(r2.maps.albedo, '/assets/rough_plaster/rough_plaster_diff_4k.jpg');
  assert.equal(r2.maps.normal, '/assets/rough_plaster/rough_plaster_nor_gl_4k.jpg');
  assert.equal(r2.maps.roughness, '/assets/rough_plaster/rough_plaster_rough_4k.jpg');
  assert.equal(r2.armMode, 'synthesize-separate');
});

test('3. discoverPbrMaps: AmbientCG (prefers NormalGL over NormalDX + separate AO/Roughness/Metalness)', () => {
  const ambientCgFiles = [
    '/acg/Bricks051_4K-JPG_Color.jpg',
    '/acg/Bricks051_4K-JPG_NormalDX.jpg',
    '/acg/Bricks051_4K-JPG_NormalGL.jpg',
    '/acg/Bricks051_4K-JPG_Roughness.jpg',
    '/acg/Bricks051_4K-JPG_AmbientOcclusion.jpg',
    '/acg/Bricks051_4K-JPG_Metalness.jpg',
    '/acg/Bricks051_4K-JPG_Displacement.jpg',
  ];
  const res = discoverPbrMaps(ambientCgFiles);
  assert.equal(res.maps.albedo, '/acg/Bricks051_4K-JPG_Color.jpg');
  assert.equal(res.maps.normal, '/acg/Bricks051_4K-JPG_NormalGL.jpg', 'NormalGL must beat NormalDX when both exist');
  assert.equal(res.detectedNormalConvention, 'gl');
  assert.equal(res.maps.roughness, '/acg/Bricks051_4K-JPG_Roughness.jpg');
  assert.equal(res.maps.ao, '/acg/Bricks051_4K-JPG_AmbientOcclusion.jpg');
  assert.equal(res.maps.metallic, '/acg/Bricks051_4K-JPG_Metalness.jpg');
  assert.equal(res.maps.height, '/acg/Bricks051_4K-JPG_Displacement.jpg');
  assert.equal(res.maps.arm, null);
  assert.equal(res.armMode, 'synthesize-separate');
});

test('4. discoverPbrMaps: Substance Painter (ORM packed, BaseColor, EmissiveColor, Opacity, Normal_DirectX)', () => {
  const substanceFiles = [
    '/sub/HeroSign_BaseColor.png',
    '/sub/HeroSign_Normal_DirectX.png',
    '/sub/HeroSign_OcclusionRoughnessMetallic.png',
    '/sub/HeroSign_EmissiveColor.png',
    '/sub/HeroSign_Opacity.png',
    '/sub/HeroSign_Height.png',
  ];
  const res = discoverPbrMaps(substanceFiles);
  assert.equal(res.maps.albedo, '/sub/HeroSign_BaseColor.png');
  assert.equal(res.maps.normal, '/sub/HeroSign_Normal_DirectX.png');
  assert.equal(res.detectedNormalConvention, 'dx');
  assert.equal(res.maps.arm, '/sub/HeroSign_OcclusionRoughnessMetallic.png');
  assert.equal(res.maps.emissive, '/sub/HeroSign_EmissiveColor.png');
  assert.equal(res.maps.opacity, '/sub/HeroSign_Opacity.png');
  assert.equal(res.maps.height, '/sub/HeroSign_Height.png');
  assert.equal(res.armMode, 'packed');
});

test('5. discoverPbrMaps: Quixel Megascans (LOD0, AO beats Cavity, Preview ignored)', () => {
  const megascansFiles = [
    '/mega/t_mossy_boulder_Albedo_4K.jpg',
    '/mega/t_mossy_boulder_Normal_LOD0.jpg',
    '/mega/t_mossy_boulder_Roughness_4K.jpg',
    '/mega/t_mossy_boulder_Cavity_4K.jpg',
    '/mega/t_mossy_boulder_AO_4K.jpg',
    '/mega/t_mossy_boulder_Displacement_4K.jpg',
    '/mega/t_mossy_boulder_Preview.jpg',
  ];
  const res = discoverPbrMaps(megascansFiles);
  assert.equal(res.maps.albedo, '/mega/t_mossy_boulder_Albedo_4K.jpg');
  assert.equal(res.maps.normal, '/mega/t_mossy_boulder_Normal_LOD0.jpg');
  assert.equal(res.detectedNormalConvention, 'unknown');
  assert.equal(res.maps.roughness, '/mega/t_mossy_boulder_Roughness_4K.jpg');
  assert.equal(res.maps.ao, '/mega/t_mossy_boulder_AO_4K.jpg', 'AO must beat Cavity');
  assert.equal(res.maps.height, '/mega/t_mossy_boulder_Displacement_4K.jpg');
  assert.equal(res.armMode, 'synthesize-separate');
  assert.deepEqual(res.unmatchedFiles, ['/mega/t_mossy_boulder_Preview.jpg']);
});

test('6. resolveTier & --tier auto budget routing + explicit overrides + normalDx/border/opacity/emissive', () => {
  assert.equal(resolveTier('auto', 120), 'blueprint');
  assert.equal(resolveTier('auto', 255), 'blueprint');
  assert.equal(resolveTier('auto', 256), 'ntc');
  assert.equal(resolveTier('auto', 1536), 'ntc');
  assert.equal(resolveTier('auto', 1537), 'ntc-4k');
  assert.equal(resolveTier('auto', 3072), 'ntc-4k');
  assert.equal(resolveTier('auto', null), 'ntc');

  // Auto DX normal flip + separate ARM synthesis + opacity + emissive + border clamp + auto -> ntc-4k
  const plan4k = resolveImportPlan({
    inputFiles: [
      '/mat/lava_sign_BaseColor.png',
      '/mat/lava_sign_NormalDX.png',
      '/mat/lava_sign_Roughness.png',
      '/mat/lava_sign_Opacity.png',
      '/mat/lava_sign_Emissive.png',
    ],
    name: 'Lava Sign Hero',
    tier: 'auto',
    budgetKb: 3072,
    border: 'clamp',
    out: '/out/custom_lava.s6k',
    skipFileExistsCheck: true,
  });
  assert.equal(plan4k.slug, 'lava_sign_hero');
  assert.equal(plan4k.tier, 'ntc-4k');
  assert.equal(plan4k.border, 'clamp');
  assert.equal(plan4k.preprocessing.needsNormalFlipY, true);
  assert.equal(plan4k.preprocessing.needsArmSynthesis, true);
  assert.equal(plan4k.manifest.materials[0].borderMode, 'clamp');
  assert.equal(plan4k.manifest.materials[0].files.nor.name, 'lava_sign_hero_nor_gl.png');
  assert.equal(plan4k.manifest.materials[0].files.arm.name, 'lava_sign_hero_arm.png');
  assert.equal(plan4k.manifest.materials[0].files.opacity.name, '/mat/lava_sign_Opacity.png');
  assert.equal(plan4k.manifest.materials[0].files.emit.name, '/mat/lava_sign_Emissive.png');
  assert.ok(plan4k.commands.trainer.args.includes('--train-4k'));
  assert.ok(plan4k.commands.trainer.args.includes('--max-kb'));
  assert.ok(plan4k.commands.trainer.args.includes('3072'));
  assert.ok(plan4k.commands.packer.args.includes('--max-bytes'));
  assert.ok(plan4k.commands.packer.args.includes(String(3072 * 1024)));
  assert.ok(plan4k.usageSnippet.includes('size: 4096'));
  assert.ok(plan4k.usageSnippet.includes("mode: 'tiled'"));

  // Explicit --normal-dx on generic normal map + Tier 1 classic routing to s6k-train-nca.py
  const planClassic = resolveImportPlan({
    inputFiles: ['/m/sand_albedo.png', '/m/sand_normal.png'],
    name: 'desert_sand',
    tier: 'classic',
    mode: 'quality',
    normalDx: true,
    skipFileExistsCheck: true,
  });
  assert.equal(planClassic.tier, 'classic');
  assert.equal(planClassic.armMode, 'synthesize-default');
  assert.equal(planClassic.preprocessing.needsNormalFlipY, true);
  assert.ok(planClassic.warnings.some((w) => w.includes('neutral ARM')));
  assert.ok(planClassic.commands.trainer.args[0].endsWith('s6k-train-nca.py'));
  assert.ok(planClassic.commands.trainer.args.includes('--mode'));
  assert.ok(planClassic.commands.trainer.args.includes('quality'));

  // Explicit --roughness overrides auto-discovered _arm to synthesize-separate
  const planOverride = resolveImportPlan({
    inputFiles: ['/m/wall_diff.jpg', '/m/wall_nor_gl.jpg', '/m/wall_arm.jpg'],
    roughness: '/m/custom_rough.png',
    tier: 'auto',
    budgetKb: 140,
    skipFileExistsCheck: true,
  });
  assert.equal(planOverride.tier, 'blueprint');
  assert.equal(planOverride.armMode, 'synthesize-separate');
  assert.equal(planOverride.preprocessing.needsArmSynthesis, true);
  assert.equal(planOverride.preprocessing.needsNormalFlipY, false);
});

test('7. End-to-end CLI --dry-run --json on synthetic temp folder (pure Node, zero Python/CUDA)', () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-import-test-'));
  const matDir = path.join(tmpDir, 'Weathered Red Brick');
  const outDir = path.join(tmpDir, 'out-presets');
  try {
    // Create synthetic placeholder image files (dry-run never decodes pixels)
    const files = [
      'Brick_4K_BaseColor.png',
      'Brick_4K_NormalDX.png',
      'Brick_4K_Roughness.png',
      'Brick_4K_AO.png',
      'Brick_4K_Metallic.png',
      'Brick_4K_Opacity.png',
      'Brick_4K_Emissive.png',
      'Brick_4K_Height.png',
    ];
    spawnSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(matDir)}, { recursive: true })`]);
    for (const f of files) {
      writeFileSync(path.join(matDir, f), Buffer.from('stub'));
    }

    const res = spawnSync(
      process.execPath,
      [
        CLI_PATH,
        '--input', matDir,
        '--tier', 'auto',
        '--budget-kb', '150',
        '--border', 'clamp',
        '--out', outDir,
        '--dry-run',
        '--json',
      ],
      { encoding: 'utf8' },
    );
    assert.equal(res.status, 0, `CLI exited ${res.status}:\n${res.stderr}\n${res.stdout}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.plan.slug, 'weathered_red_brick');
    assert.equal(parsed.plan.tier, 'blueprint');
    assert.equal(parsed.plan.border, 'clamp');
    assert.equal(parsed.plan.outputFile, path.join(outDir, 'weathered_red_brick.s6k'));
    assert.equal(parsed.plan.armMode, 'synthesize-separate');
    assert.equal(parsed.plan.preprocessing.needsArmSynthesis, true);
    assert.equal(parsed.plan.preprocessing.needsNormalFlipY, true);
    assert.equal(parsed.plan.manifest.materials[0].id, 'weathered_red_brick');
    assert.equal(parsed.plan.manifest.materials[0].files.diff.name, path.join(matDir, 'Brick_4K_BaseColor.png'));
    assert.equal(parsed.plan.manifest.materials[0].files.nor.name, 'weathered_red_brick_nor_gl.png');
    assert.equal(parsed.plan.manifest.materials[0].files.arm.name, 'weathered_red_brick_arm.png');
    assert.equal(parsed.plan.manifest.materials[0].files.opacity.name, path.join(matDir, 'Brick_4K_Opacity.png'));
    assert.equal(parsed.plan.manifest.materials[0].files.emit.name, path.join(matDir, 'Brick_4K_Emissive.png'));
    assert.ok(parsed.plan.usageSnippet.includes('bakeGelatinMaterial'));

    // Also verify human-readable --dry-run exits cleanly
    const humanRes = spawnSync(
      process.execPath,
      [CLI_PATH, '--input', matDir, '--normal-dx', '--dry-run'],
      { encoding: 'utf8' },
    );
    assert.equal(humanRes.status, 0, humanRes.stderr);
    assert.ok(humanRes.stdout.includes('DRY RUN'));
    assert.ok(humanRes.stdout.includes('bakeGelatinMaterial'));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('8. Actionable error messages when albedo or normal is missing or flags are invalid', () => {
  // Missing normal
  assert.throws(
    () => resolveImportPlan({ inputFiles: ['/dir/stone_albedo.png', '/dir/stone_roughness.png'], skipFileExistsCheck: true }),
    (err) => {
      assert.ok(err instanceof ImportValidationError);
      assert.match(err.message, /Missing required PBR map\(s\): normal/);
      assert.match(err.message, /--normal/);
      assert.match(err.message, /stone_albedo\.png/);
      return true;
    },
  );

  // Missing albedo
  assert.throws(
    () => resolveImportPlan({ inputFiles: ['/dir/stone_nor_gl.png'], skipFileExistsCheck: true }),
    (err) => {
      assert.ok(err instanceof ImportValidationError);
      assert.match(err.message, /Missing required PBR map\(s\): albedo/);
      assert.match(err.message, /--albedo/);
      return true;
    },
  );

  // Missing both via CLI (--json mode returns structured error & exit code 1)
  const tmpEmpty = mkdtempSync(path.join(os.tmpdir(), 's6k-import-empty-'));
  try {
    writeFileSync(path.join(tmpEmpty, 'random_preview.jpg'), Buffer.from('x'));
    const res = spawnSync(process.execPath, [CLI_PATH, '--input', tmpEmpty, '--dry-run', '--json'], { encoding: 'utf8' });
    assert.equal(res.status, 1);
    const body = JSON.parse(res.stdout);
    assert.equal(body.ok, false);
    assert.match(body.error, /albedo, normal/);
    assert.match(body.error, /--albedo/);
    assert.match(body.error, /--normal/);
  } finally {
    rmSync(tmpEmpty, { recursive: true, force: true });
  }

  // Invalid tier / border / budget / unknown CLI flag
  assert.throws(() => resolveTier('super-ntc', null), ImportValidationError);
  assert.throws(() => resolveTier('auto', -10), ImportValidationError);
  assert.throws(() => resolveTier('auto', 99999), ImportValidationError);
  assert.throws(() => resolveImportPlan({ inputFiles: ['/a/x_diff.png', '/a/x_nor.png'], border: 'mirror', skipFileExistsCheck: true }), ImportValidationError);
  assert.throws(() => parseCliArgs(['--unknown-flag']), ImportValidationError);
});

test('9. Substance Normal_OpenGL, --no-normal-dx override & --help CLI exit 0', () => {
  const glRes = discoverPbrMaps(['/s/Mat_BaseColor.png', '/s/Mat_Normal_OpenGL.png', '/s/Mat_ORM.png']);
  assert.equal(glRes.detectedNormalConvention, 'gl');
  assert.equal(glRes.armMode, 'packed');

  const noFlipPlan = resolveImportPlan({
    inputFiles: ['/s/Mat_BaseColor.png', '/s/Mat_NormalDX.png', '/s/Mat_ORM.png'],
    normalDx: false,
    skipFileExistsCheck: true,
  });
  assert.equal(noFlipPlan.detectedNormalConvention, 'dx');
  assert.equal(noFlipPlan.preprocessing.needsNormalFlipY, false);

  const helpRes = spawnSync(process.execPath, [CLI_PATH, '--help'], { encoding: 'utf8' });
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /--dry-run/);
  assert.match(helpRes.stdout, /--normal-dx/);
  assert.match(helpRes.stdout, /--allow-cpu/);

  assert.equal(parseCliArgs(['--input', './mat']).allowCpu, false);
  assert.equal(parseCliArgs(['--input', './mat', '--allow-cpu']).allowCpu, true);
});

test('11. checkImportPrerequisites: missing Python, missing packages, CUDA guard & --allow-cpu', () => {
  // 11a. Missing Python executable
  assert.throws(
    () => checkImportPrerequisites({
      pythonExe: 'nonexistent-python-bin',
      runner: () => ({ error: new Error('spawn ENOENT'), status: null, stdout: '', stderr: '' }),
    }),
    (err) => {
      assert.ok(err instanceof ImportValidationError);
      assert.equal(err.details.code, 'MISSING_PYTHON');
      assert.match(err.message, /requirements\.txt/);
      return true;
    },
  );

  // 11b. Missing Pillow / torch packages
  assert.throws(
    () => checkImportPrerequisites({
      pythonExe: 'python3',
      runner: () => ({
        status: 0,
        stdout: JSON.stringify({ python: '3.12.0', missing: ['Pillow', 'torch'], cudaAvailable: false, torchVersion: null }),
        stderr: '',
      }),
    }),
    (err) => {
      assert.ok(err instanceof ImportValidationError);
      assert.equal(err.details.code, 'MISSING_PACKAGES');
      assert.deepEqual(err.details.missing, ['Pillow', 'torch']);
      assert.match(err.message, /Pillow, torch/);
      assert.match(err.message, /pip install -r requirements\.txt/);
      return true;
    },
  );

  // 11c. CUDA unavailable without --allow-cpu -> fails immediately!
  const cpuOnlyRunner = () => ({
    status: 0,
    stdout: JSON.stringify({ python: '3.12.0', missing: [], cudaAvailable: false, torchVersion: '2.5.0+cpu' }),
    stderr: '',
  });
  assert.throws(
    () => checkImportPrerequisites({ pythonExe: 'python3', allowCpu: false, runner: cpuOnlyRunner }),
    (err) => {
      assert.ok(err instanceof ImportValidationError);
      assert.equal(err.details.code, 'CUDA_UNAVAILABLE');
      assert.match(err.message, /CUDA/i);
      assert.match(err.message, /--allow-cpu/);
      assert.match(err.message, /hours/i);
      return true;
    },
  );

  // 11d. CUDA unavailable WITH --allow-cpu -> succeeds with explicit warning!
  const cpuOk = checkImportPrerequisites({ pythonExe: 'python3', allowCpu: true, runner: cpuOnlyRunner });
  assert.equal(cpuOk.ok, true);
  assert.equal(cpuOk.cudaAvailable, false);
  assert.equal(cpuOk.allowCpu, true);
  assert.equal(cpuOk.warnings.length, 1);
  assert.match(cpuOk.warnings[0], /--allow-cpu/);

  // 11e. CUDA available -> succeeds cleanly with 0 warnings
  const cudaOk = checkImportPrerequisites({
    pythonExe: 'python3',
    allowCpu: false,
    runner: () => ({
      status: 0,
      stdout: JSON.stringify({ python: '3.12.0', missing: [], cudaAvailable: true, torchVersion: '2.5.0+cu124', cudaDevice: 'RTX 3060' }),
      stderr: '',
    }),
  });
  assert.equal(cudaOk.ok, true);
  assert.equal(cudaOk.cudaAvailable, true);
  assert.equal(cudaOk.cudaDevice, 'RTX 3060');
  assert.deepEqual(cudaOk.warnings, []);

  // 11f. runImport (non-dry-run) fails immediately via prereq check BEFORE preprocessing or spawning trainer
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-import-prereq-'));
  try {
    writeFileSync(path.join(tmpDir, 'stone_albedo.png'), Buffer.from('not-a-real-png'));
    writeFileSync(path.join(tmpDir, 'stone_NormalDX.png'), Buffer.from('not-a-real-png'));
    assert.throws(
      () => runImport({ input: tmpDir, allowCpu: false, prereqRunner: cpuOnlyRunner }),
      (err) => {
        assert.ok(err instanceof ImportValidationError);
        assert.equal(err.details.code, 'CUDA_UNAVAILABLE');
        return true;
      },
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('10. Real Pillow preprocessing: separate AO+Roughness+Metallic ARM synthesis & DX normal Y-flip', (t) => {
  const pyExe = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const probe = spawnSync(pyExe, ['-c', 'import PIL, numpy'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    t.skip('Python Pillow/NumPy not installed in this environment');
    return;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-import-prep-'));
  const workDir = path.join(tmpDir, 'work');
  try {
    // Generate synthetic 4x4 PNGs via Pillow (including 16-bit roughness!)
    const genScript = `
import os, sys, numpy as np
from PIL import Image
d, w = sys.argv[1], sys.argv[2]
os.makedirs(w, exist_ok=True)
Image.fromarray(np.full((4, 4, 3), [200, 100, 50], dtype=np.uint8)).save(os.path.join(d, 'mat_Albedo.png'))
Image.fromarray(np.full((4, 4, 3), [128, 60, 255], dtype=np.uint8)).save(os.path.join(d, 'mat_NormalDX.png'))
Image.fromarray(np.full((4, 4), 210, dtype=np.uint8)).save(os.path.join(d, 'mat_AO.png'))
Image.fromarray(np.full((4, 4), 32896, dtype=np.uint16)).save(os.path.join(d, 'mat_Roughness.png'))
Image.fromarray(np.full((4, 4), 255, dtype=np.uint8)).save(os.path.join(d, 'mat_Metallic.png'))
`;
    const gRes = spawnSync(pyExe, ['-c', genScript, tmpDir, workDir], { encoding: 'utf8' });
    assert.equal(gRes.status, 0, gRes.stderr);

    const plan = resolveImportPlan({ input: tmpDir, name: 'prep_test', workDir, pythonExe: pyExe });
    assert.equal(plan.preprocessing.needsArmSynthesis, true);
    assert.equal(plan.preprocessing.needsNormalFlipY, true);

    const { armPath, normalPath } = preprocessPbrMaps(plan, workDir);
    assert.ok(armPath && normalPath);

    // Read back exact RGB pixels of synthesized ARM and flipped GL normal
    const checkScript = `
import json, sys, numpy as np
from PIL import Image
arm = np.asarray(Image.open(sys.argv[1]).convert('RGB'))
nor = np.asarray(Image.open(sys.argv[2]).convert('RGB'))
print(json.dumps({"arm": arm[0, 0].tolist(), "nor": nor[0, 0].tolist(), "armShape": list(arm.shape)}))
`;
    const cRes = spawnSync(pyExe, ['-c', checkScript, armPath, normalPath], { encoding: 'utf8' });
    assert.equal(cRes.status, 0, cRes.stderr);
    const px = JSON.parse(cRes.stdout);
    assert.deepEqual(px.armShape, [4, 4, 3]);
    assert.deepEqual(px.arm, [210, 128, 255], 'Packed ARM must be R=AO(210), G=Roughness16->8(128), B=Metallic(255)');
    assert.deepEqual(px.nor, [128, 195, 255], 'DirectX normal green channel 60 must flip to 255-60=195');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
