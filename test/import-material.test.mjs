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
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

test('12. D3: Standard glTF metallicRoughness maps preserve metallic & roughness (plus optional separate AO)', () => {
  // Exact D3 trigger from DEFECTS_v6.6.0.md
  const gltfFiles = [
    '/gltf/Brick_baseColor.png',
    '/gltf/Brick_normal.png',
    '/gltf/Brick_metallicRoughness.png',
  ];
  const disc = discoverPbrMaps(gltfFiles);
  assert.equal(disc.maps.albedo, '/gltf/Brick_baseColor.png');
  assert.equal(disc.maps.normal, '/gltf/Brick_normal.png');
  assert.equal(disc.maps.arm, '/gltf/Brick_metallicRoughness.png');
  assert.equal(disc.maps.roughness, null, 'glTF metallicRoughness must NOT fall back to grayscale roughness');
  assert.equal(disc.maps.metallic, null);
  assert.equal(disc.detectedArmConvention, 'gltf-mr');
  assert.equal(disc.armMode, 'repack-gltf-mr');

  const plan = resolveImportPlan({ inputFiles: gltfFiles, skipFileExistsCheck: true });
  assert.equal(plan.detectedArmConvention, 'gltf-mr');
  assert.equal(plan.armMode, 'repack-gltf-mr');
  assert.equal(plan.preprocessing.needsArmSynthesis, true);
  assert.equal(plan.preprocessing.armChannels.convention, 'gltf-mr');
  assert.equal(plan.preprocessing.armChannels.rAo, 'default:255');
  assert.equal(plan.preprocessing.armChannels.gRoughness, '/gltf/Brick_metallicRoughness.png#G');
  assert.equal(plan.preprocessing.armChannels.bMetallic, '/gltf/Brick_metallicRoughness.png#B');

  // Combining separate AO map with glTF metallicRoughness (auto-discovered AND explicit --ao)
  const gltfWithAo = [
    '/gltf/Steel_baseColor.png',
    '/gltf/Steel_normal.png',
    '/gltf/Steel_metallicRoughness.png',
    '/gltf/Steel_occlusion.png',
  ];
  const planWithAo = resolveImportPlan({ inputFiles: gltfWithAo, skipFileExistsCheck: true });
  assert.equal(planWithAo.armMode, 'repack-gltf-mr');
  assert.equal(planWithAo.preprocessing.armChannels.rAo, '/gltf/Steel_occlusion.png');
  assert.equal(planWithAo.preprocessing.armChannels.gRoughness, '/gltf/Steel_metallicRoughness.png#G');
  assert.equal(planWithAo.preprocessing.armChannels.bMetallic, '/gltf/Steel_metallicRoughness.png#B');

  // Alternate glTF MR naming variants
  for (const mrName of [
    'Mat_metallicroughness.png',
    'Mat_roughnessMetallic.png',
    'Mat_roughnessmetallic.png',
    'Mat_metalRough.png',
    'Mat_metal_rough.png',
    'Mat_metalrough.png',
    'Mat_MR.png',
  ]) {
    const r = discoverPbrMaps([`/v/Mat_baseColor.png`, `/v/Mat_normal.png`, `/v/${mrName}`]);
    assert.equal(r.detectedArmConvention, 'gltf-mr', `${mrName} should detect convention gltf-mr`);
    assert.equal(r.armMode, 'repack-gltf-mr', `${mrName} should use armMode repack-gltf-mr`);
  }
});

test('13. D4: RMA, MRA & glTF metallicRoughness swizzle to identical (AO, Roughness, Metallic) ARM output', (t) => {
  // Pure-CPU discovery & plan verification for RMA and MRA
  const rmaDisc = discoverPbrMaps(['/m/Rock_BaseColor.png', '/m/Rock_Normal.png', '/m/Rock_RMA.png']);
  assert.equal(rmaDisc.detectedArmConvention, 'rma');
  assert.equal(rmaDisc.armMode, 'repack-rma');
  const rmaPlan = resolveImportPlan({
    inputFiles: ['/m/Rock_BaseColor.png', '/m/Rock_Normal.png', '/m/Rock_RMA.png'],
    skipFileExistsCheck: true,
  });
  assert.equal(rmaPlan.preprocessing.needsArmSynthesis, true);
  assert.equal(rmaPlan.preprocessing.armChannels.convention, 'rma');
  assert.equal(rmaPlan.preprocessing.armChannels.rAo, '/m/Rock_RMA.png#B');
  assert.equal(rmaPlan.preprocessing.armChannels.gRoughness, '/m/Rock_RMA.png#R');
  assert.equal(rmaPlan.preprocessing.armChannels.bMetallic, '/m/Rock_RMA.png#G');

  const mraDisc = discoverPbrMaps(['/m/Rock_BaseColor.png', '/m/Rock_Normal.png', '/m/Rock_MRA.png']);
  assert.equal(mraDisc.detectedArmConvention, 'mra');
  assert.equal(mraDisc.armMode, 'repack-mra');
  const mraPlan = resolveImportPlan({
    inputFiles: ['/m/Rock_BaseColor.png', '/m/Rock_Normal.png', '/m/Rock_MRA.png'],
    skipFileExistsCheck: true,
  });
  assert.equal(mraPlan.preprocessing.needsArmSynthesis, true);
  assert.equal(mraPlan.preprocessing.armChannels.convention, 'mra');
  assert.equal(mraPlan.preprocessing.armChannels.rAo, '/m/Rock_MRA.png#B');
  assert.equal(mraPlan.preprocessing.armChannels.gRoughness, '/m/Rock_MRA.png#G');
  assert.equal(mraPlan.preprocessing.armChannels.bMetallic, '/m/Rock_MRA.png#R');

  // Real Python Pillow pixel-swizzle equivalence check across ARM, RMA, MRA, and glTF metallicRoughness
  const pyExe = process.env.S6K_PYTHON || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const probe = spawnSync(pyExe, ['-c', 'import PIL, numpy'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    t.skip('Python Pillow/NumPy not installed in this environment (pure-CPU metadata assertions already passed)');
    return;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-import-d3d4-'));
  try {
    const genScript = `
import os, sys, numpy as np
from PIL import Image
root = sys.argv[1]
AO, RGH, MET = 210, 128, 64
cases = {
    "arm":     ("Rock_ARM.png",               [AO, RGH, MET], None),
    "rma":     ("Rock_RMA.png",               [RGH, MET, AO], None),
    "mra":     ("Rock_MRA.png",               [MET, RGH, AO], None),
    "gltf_ao": ("Rock_metallicRoughness.png", [0, RGH, MET],  ("Rock_AO.png", AO)),
    "gltf_no": ("Rock_metallicRoughness.png", [0, RGH, MET],  None),
}
for name, (packed_name, rgb, extra_ao) in cases.items():
    d = os.path.join(root, name)
    w = os.path.join(root, "work_" + name)
    os.makedirs(d, exist_ok=True)
    os.makedirs(w, exist_ok=True)
    Image.fromarray(np.full((4, 4, 3), [180, 90, 45], dtype=np.uint8)).save(os.path.join(d, "Rock_BaseColor.png"))
    Image.fromarray(np.full((4, 4, 3), [128, 128, 255], dtype=np.uint8)).save(os.path.join(d, "Rock_Normal.png"))
    Image.fromarray(np.full((4, 4, 3), rgb, dtype=np.uint8)).save(os.path.join(d, packed_name))
    if extra_ao is not None:
        Image.fromarray(np.full((4, 4), extra_ao[1], dtype=np.uint8)).save(os.path.join(d, extra_ao[0]))
`;
    const gRes = spawnSync(pyExe, ['-c', genScript, tmpDir], { encoding: 'utf8' });
    assert.equal(gRes.status, 0, gRes.stderr);

    const readRgb = (imgPath) => {
      const r = spawnSync(
        pyExe,
        ['-c', 'import json, sys, numpy as np; from PIL import Image; print(json.dumps(np.asarray(Image.open(sys.argv[1]).convert("RGB"))[0,0].tolist()))', imgPath],
        { encoding: 'utf8' },
      );
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    };

    // 1. ARM directly used (no repack)
    const pArm = resolveImportPlan({ input: path.join(tmpDir, 'arm'), workDir: path.join(tmpDir, 'work_arm'), pythonExe: pyExe });
    assert.equal(pArm.preprocessing.needsArmSynthesis, false);
    const pxArm = readRgb(pArm.maps.arm);
    assert.deepEqual(pxArm, [210, 128, 64]);

    // 2. RMA -> swizzled to exact ARM [210, 128, 64]
    const pRma = resolveImportPlan({ input: path.join(tmpDir, 'rma'), workDir: path.join(tmpDir, 'work_rma'), pythonExe: pyExe });
    const outRma = preprocessPbrMaps(pRma, path.join(tmpDir, 'work_rma'));
    assert.deepEqual(readRgb(outRma.armPath), pxArm, 'RMA swizzle must match ARM bit-for-bit');

    // 3. MRA -> swizzled to exact ARM [210, 128, 64]
    const pMra = resolveImportPlan({ input: path.join(tmpDir, 'mra'), workDir: path.join(tmpDir, 'work_mra'), pythonExe: pyExe });
    const outMra = preprocessPbrMaps(pMra, path.join(tmpDir, 'work_mra'));
    assert.deepEqual(readRgb(outMra.armPath), pxArm, 'MRA swizzle must match ARM bit-for-bit');

    // 4. glTF metallicRoughness (R=0 black) + separate AO (210) -> exact ARM [210, 128, 64]
    const pGltfAo = resolveImportPlan({ input: path.join(tmpDir, 'gltf_ao'), workDir: path.join(tmpDir, 'work_gltf_ao'), pythonExe: pyExe });
    const outGltfAo = preprocessPbrMaps(pGltfAo, path.join(tmpDir, 'work_gltf_ao'));
    assert.deepEqual(readRgb(outGltfAo.armPath), pxArm, 'glTF metallicRoughness + AO must match ARM bit-for-bit');

    // 5. glTF metallicRoughness alone (R=0 black) -> neutral AO 255 + exact G=128, B=64!
    const pGltfNo = resolveImportPlan({ input: path.join(tmpDir, 'gltf_no'), workDir: path.join(tmpDir, 'work_gltf_no'), pythonExe: pyExe });
    const outGltfNo = preprocessPbrMaps(pGltfNo, path.join(tmpDir, 'work_gltf_no'));
    assert.deepEqual(readRgb(outGltfNo.armPath), [255, 128, 64], 'glTF metallicRoughness without AO must default R=255 and preserve G=roughness, B=metallic');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('14. D9: Rejects mixed material prefixes in one folder while allowing explicit overrides & resolution variants', () => {
  // Exact D9 trigger from DEFECTS_v6.6.0.md
  const mixedFiles = [
    '/mixed/brick_diff.png',
    '/mixed/brick_rough.png',
    '/mixed/wood_diff.png',
    '/mixed/wood_nor_gl.png',
  ];
  assert.throws(
    () => discoverPbrMaps(mixedFiles),
    (err) => {
      assert.ok(err instanceof ImportValidationError);
      assert.equal(err.details.code, 'MIXED_MATERIAL_PREFIXES');
      assert.deepEqual(err.details.prefixes, ['brick', 'wood']);
      assert.match(err.message, /brick/i);
      assert.match(err.message, /wood/i);
      assert.match(err.message, /--albedo/);
      return true;
    },
  );
  assert.throws(
    () => resolveImportPlan({ inputFiles: mixedFiles, skipFileExistsCheck: true }),
    (err) => err instanceof ImportValidationError && err.details.code === 'MIXED_MATERIAL_PREFIXES',
  );

  // Mixed ARM prefix vs albedo/normal must also reject
  assert.throws(
    () => discoverPbrMaps(['/mixed/brick_diff.png', '/mixed/brick_nor_gl.png', '/mixed/wood_arm.png']),
    (err) => err instanceof ImportValidationError && err.details.code === 'MIXED_MATERIAL_PREFIXES',
  );

  // Explicit CLI override bypasses the prefix mismatch check cleanly
  const overridden = resolveImportPlan({
    inputFiles: mixedFiles,
    normal: '/mixed/wood_nor_gl.png',
    skipFileExistsCheck: true,
  });
  assert.equal(overridden.maps.albedo, '/mixed/brick_diff.png');
  assert.equal(overridden.maps.normal, path.resolve('/mixed/wood_nor_gl.png'));

  // Same material with differing resolution/format meta tokens before suffix must PASS
  const multiResSameMat = discoverPbrMaps([
    '/same/Bricks051_4K-JPG_Color.jpg',
    '/same/Bricks051_2K-PNG_NormalGL.png',
    '/same/Bricks051_4K-JPG_Roughness.jpg',
  ]);
  assert.equal(multiResSameMat.maps.albedo, '/same/Bricks051_4K-JPG_Color.jpg');
  assert.equal(multiResSameMat.maps.normal, '/same/Bricks051_2K-PNG_NormalGL.png');

  // Bare unprefixed filenames (albedo.png, normal.png, roughness.png) must PASS
  const bare = discoverPbrMaps(['/bare/albedo.png', '/bare/normal.png', '/bare/roughness.png']);
  assert.equal(bare.maps.albedo, '/bare/albedo.png');
  assert.equal(bare.maps.normal, '/bare/normal.png');
});

test('15. D10: 16-bit grayscale opacity/roughness maps scale 0..65535 -> 0..255 instead of clipping to 255', (t) => {
  const pyExe = process.env.S6K_PYTHON || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const probe = spawnSync(pyExe, ['-c', 'import PIL, numpy'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    t.skip('Python Pillow/NumPy not installed in this environment');
    return;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-import-d10-'));
  try {
    const trainNtcPath = path.join(ROOT, 'tools', 's6k-train-ntc.py');
    // Extract and execute _pil_image_to_u8 from tools/s6k-train-ntc.py using ONLY Python AST + Pillow + NumPy
    // (works in minimal CI even without PyTorch installed, AND tests the exact shipped function verbatim!).
    const pyCheck = `
import ast, json, os, sys
import numpy as np
from PIL import Image

src_path, tmp_dir = sys.argv[1], sys.argv[2]
src = open(src_path, "r", encoding="utf-8").read()
tree = ast.parse(src)
fn_node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "_pil_image_to_u8")
mod_ast = ast.Module(body=[fn_node], type_ignores=[])
ns = {"np": np, "Image": Image}
exec(compile(mod_ast, src_path, "exec"), ns)
_pil_image_to_u8 = ns["_pil_image_to_u8"]

# 1. 16-bit grayscale TIFF at 20% opacity (13107 / 65535 -> 51), 0.3% dark (200 -> 1), and 100% (65535 -> 255)
tif_20 = os.path.join(tmp_dir, "opa20.tif")
tif_dark = os.path.join(tmp_dir, "opa_dark.tif")
png_20 = os.path.join(tmp_dir, "opa20.png")
tif_f32 = os.path.join(tmp_dir, "opa_f32.tif")

Image.fromarray(np.full((4, 4), 13107, dtype=np.uint16)).save(tif_20)
Image.fromarray(np.full((4, 4), 200, dtype=np.uint16)).save(tif_dark)
Image.fromarray(np.full((4, 4), 13107, dtype=np.uint16)).save(png_20)
Image.fromarray(np.full((4, 4), 0.20, dtype=np.float32), mode="F").save(tif_f32)

out = {}
for label, p in [("tif_20", tif_20), ("tif_dark", tif_dark), ("png_20", png_20), ("tif_f32", tif_f32)]:
    with Image.open(p) as im:
        u8 = _pil_image_to_u8(im, gray=True)
        out[label] = {"mode": im.mode, "shape": list(u8.shape), "val": int(u8[0, 0, 0])}
print(json.dumps(out))
`;
    const res = spawnSync(pyExe, ['-c', pyCheck, trainNtcPath, tmpDir], { encoding: 'utf8' });
    assert.equal(res.status, 0, `D10 Pillow helper test failed:\n${res.stderr}\n${res.stdout}`);
    const out = JSON.parse(res.stdout);
    assert.ok(Math.abs(out.tif_20.val - 51) <= 1, `16-bit TIFF 20% opacity clipped/mis-scaled: got ${out.tif_20.val}, expected ~51 (mode=${out.tif_20.mode})`);
    assert.ok(Math.abs(out.png_20.val - 51) <= 1, `16-bit PNG 20% opacity clipped/mis-scaled: got ${out.png_20.val}, expected ~51 (mode=${out.png_20.mode})`);
    assert.ok(out.tif_dark.val <= 2, `16-bit dark TIFF (200/65535) must scale to ~1, got ${out.tif_dark.val}`);
    assert.ok(Math.abs(out.tif_f32.val - 51) <= 1, `Float32 TIFF 0.20 opacity must scale to ~51, got ${out.tif_f32.val}`);

    // Also verify s6k-import-material.mjs preprocessPbrMaps handles 16-bit TIFFs (both 20% and dark 200/65535) without clipping!
    const workDir = path.join(tmpDir, 'work');
    const matDir = path.join(tmpDir, 'mat');
    const genImp = `
import os, sys, numpy as np
from PIL import Image
d, w = sys.argv[1], sys.argv[2]
os.makedirs(d, exist_ok=True); os.makedirs(w, exist_ok=True)
Image.fromarray(np.full((4, 4, 3), [128, 128, 128], dtype=np.uint8)).save(os.path.join(d, "m_Albedo.png"))
Image.fromarray(np.full((4, 4, 3), [128, 128, 255], dtype=np.uint8)).save(os.path.join(d, "m_Normal.png"))
Image.fromarray(np.full((4, 4), 13107, dtype=np.uint16)).save(os.path.join(d, "m_Roughness.tif"))
Image.fromarray(np.full((4, 4), 200, dtype=np.uint16)).save(os.path.join(d, "m_Metallic.tif"))
`;
    const gRes = spawnSync(pyExe, ['-c', genImp, matDir, workDir], { encoding: 'utf8' });
    assert.equal(gRes.status, 0, gRes.stderr);
    const plan = resolveImportPlan({ input: matDir, workDir, pythonExe: pyExe });
    const prep = preprocessPbrMaps(plan, workDir);
    const r = spawnSync(
      pyExe,
      ['-c', 'import json, sys, numpy as np; from PIL import Image; print(json.dumps(np.asarray(Image.open(sys.argv[1]).convert("RGB"))[0,0].tolist()))', prep.armPath],
      { encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
    const armPx = JSON.parse(r.stdout);
    assert.equal(armPx[0], 255);
    assert.ok(Math.abs(armPx[1] - 51) <= 1, `Importer 16-bit TIFF 20% roughness got ${armPx[1]}, expected ~51`);
    assert.ok(armPx[2] <= 2, `Importer 16-bit dark TIFF (200/65535) metallic got ${armPx[2]}, expected ~1 (not 200)`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('16. v7.1 I01: Paths containing "#" in BOTH directory and filename resolve & preprocess cleanly across all ARM modes', (t) => {
  // 1. Pure JS resolveImportPlan check across gltf-mr, rma, mra, arm-ao (always runs even without Pillow)
  const dirHash = '/assets/dir#1/stone#2';
  for (const [label, opts, expectedConv, expectedAo] of [
    ['gltf-mr', { inputFiles: [`${dirHash}/Mat#1_Color.png`, `${dirHash}/Mat#1_Normal.png`, `${dirHash}/Mat#1_MetallicRoughness.png`, `${dirHash}/Mat#1_AO.png`] }, 'gltf-mr', `${dirHash}/Mat#1_AO.png`],
    ['rma', { inputFiles: [`${dirHash}/Mat#1_Color.png`, `${dirHash}/Mat#1_Normal.png`, `${dirHash}/Mat#1_RMA.png`] }, 'rma', null],
    ['mra', { inputFiles: [`${dirHash}/Mat#1_Color.png`, `${dirHash}/Mat#1_Normal.png`, `${dirHash}/Mat#1_MRA.png`] }, 'mra', null],
    ['arm-ao', { inputFiles: [`${dirHash}/Mat#1_Color.png`, `${dirHash}/Mat#1_Normal.png`, `${dirHash}/Mat#1_ORM.png`], ao: `${dirHash}/Mat#1_AO.png` }, 'arm-ao', path.resolve(`${dirHash}/Mat#1_AO.png`)],
  ]) {
    const plan = resolveImportPlan({ ...opts, skipFileExistsCheck: true });
    assert.equal(plan.preprocessing.armChannels.convention, expectedConv, `${label} convention mismatch`);
    assert.equal(plan.preprocessing.armChannels.aoPath, expectedAo, `${label} must carry explicit aoPath`);
  }

  // 2. End-to-end Pillow preprocessing when Pillow/NumPy are available
  const pyExe = process.env.S6K_PYTHON || process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const probe = spawnSync(pyExe, ['-c', 'import PIL, numpy'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    t.skip('Python Pillow/NumPy not installed in this environment');
    return;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-import-i01#hash-'));
  try {
    const matDir = path.join(tmpDir, 'dir#2', 'rock#set');
    const workDir = path.join(tmpDir, 'work#dir');
    const gen = `
import os, sys, numpy as np
from PIL import Image
d, w = sys.argv[1], sys.argv[2]
os.makedirs(d, exist_ok=True); os.makedirs(w, exist_ok=True)
Image.fromarray(np.full((4, 4, 3), [128, 128, 128], dtype=np.uint8)).save(os.path.join(d, "Rock#1_BaseColor.png"))
Image.fromarray(np.full((4, 4, 3), [128, 128, 255], dtype=np.uint8)).save(os.path.join(d, "Rock#1_Normal.png"))
# glTF MetallicRoughness: R=ignored, G=Roughness(128), B=Metallic(64); separate AO(210) with # in filename!
Image.fromarray(np.full((4, 4, 3), [10, 128, 64], dtype=np.uint8)).save(os.path.join(d, "Rock#1_MetallicRoughness.png"))
Image.fromarray(np.full((4, 4), 210, dtype=np.uint8)).save(os.path.join(d, "Rock#1_AO.png"))
`;
    const gRes = spawnSync(pyExe, ['-c', gen, matDir, workDir], { encoding: 'utf8' });
    assert.equal(gRes.status, 0, gRes.stderr);

    const plan = resolveImportPlan({ input: matDir, workDir, pythonExe: pyExe });
    assert.equal(plan.preprocessing.armChannels.convention, 'gltf-mr');
    assert.equal(plan.preprocessing.armChannels.aoPath, path.join(matDir, 'Rock#1_AO.png'));

    const prep = preprocessPbrMaps(plan, workDir);
    const readPx = spawnSync(
      pyExe,
      ['-c', 'import json, sys, numpy as np; from PIL import Image; print(json.dumps(np.asarray(Image.open(sys.argv[1]).convert("RGB"))[0,0].tolist()))', prep.armPath],
      { encoding: 'utf8' },
    );
    assert.equal(readPx.status, 0, readPx.stderr);
    assert.deepEqual(JSON.parse(readPx.stdout), [210, 128, 64], 'I01: AO/Roughness/Metallic must all be read despite "#" in dir & filename');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('17. v7.1.5 Item 1 & Trap B-1: Unified 4608 KiB ntc-4k cap, always-forwarded --max-kb without default --target-kb, and strict pre-move BUDGET_EXCEEDED gate', () => {
  // Default ntc-4k plan advertises 4608 KiB (4.5 MiB), passes --max-kb 4608, and does NOT pass --target-kb (Trap B-1!)
  const plan4k = resolveImportPlan({
    inputFiles: ['/m/linen_diff_4k.png', '/m/linen_nor_gl_4k.png', '/m/linen_arm_4k.png', '/m/linen_disp_4k.png'],
    tier: 'ntc-4k',
    skipFileExistsCheck: true,
  });
  assert.equal(plan4k.effectiveCapKb, 4608);
  assert.equal(plan4k.effectiveCapBytes, 4608 * 1024);
  assert.equal(plan4k.explicitHeight, true);
  assert.equal(plan4k.manifest.materials[0].files.height.name, '/m/linen_disp_4k.png');
  const maxKbIdx = plan4k.commands.trainer.args.indexOf('--max-kb');
  assert.ok(maxKbIdx >= 0, 'ntc-4k trainer command must always forward --max-kb');
  assert.equal(plan4k.commands.trainer.args[maxKbIdx + 1], '4608');
  assert.equal(plan4k.commands.trainer.args.includes('--target-kb'), false, 'Trap B-1: must NOT pass --target-kb on default runs without --budget-kb');

  // Default 1K ntc plan also forwards --max-kb 1536 and omits --target-kb (Trap B-1!)
  const planNtc = resolveImportPlan({
    inputFiles: ['/m/brick_diff.png', '/m/brick_nor_gl.png', '/m/brick_arm.png'],
    tier: 'ntc',
    skipFileExistsCheck: true,
  });
  assert.equal(planNtc.effectiveCapKb, 1536);
  assert.equal(planNtc.explicitHeight, false);
  assert.equal(planNtc.commands.trainer.args[planNtc.commands.trainer.args.indexOf('--max-kb') + 1], '1536');
  assert.equal(planNtc.commands.trainer.args.includes('--target-kb'), false);

  // Explicit --budget-kb forwards BOTH --max-kb AND --target-kb (0.85 * budgetKb)
  const planExplicit = resolveImportPlan({
    inputFiles: ['/m/brick_diff.png', '/m/brick_nor_gl.png', '/m/brick_arm.png'],
    tier: 'ntc-4k',
    budgetKb: 3000,
    skipFileExistsCheck: true,
  });
  assert.equal(planExplicit.effectiveCapKb, 3000);
  assert.equal(planExplicit.commands.trainer.args[planExplicit.commands.trainer.args.indexOf('--max-kb') + 1], '3000');
  assert.equal(planExplicit.commands.trainer.args[planExplicit.commands.trainer.args.indexOf('--target-kb') + 1], '2550');

  // Tier 1 classic still includes height in discovery, sets explicitHeight=false, and documents Frankot-Chellappa
  const planClassic = resolveImportPlan({
    inputFiles: ['/m/sand_diff.png', '/m/sand_nor_gl.png', '/m/sand_arm.png', '/m/sand_height.png'],
    tier: 'classic',
    skipFileExistsCheck: true,
  });
  assert.equal(planClassic.explicitHeight, false);
  assert.ok(planClassic.notes.some((n) => /Frankot-Chellappa/i.test(n)));

  // Pre-move strict byte-cap check rejects cap + 1 B BEFORE creating/moving final outputFile, and returns exclusive timings on pass!
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-import-budget-'));
  try {
    const matDir = path.join(tmpDir, 'linen');
    const outFileFail = path.join(tmpDir, 'out-fail', 'linen.s6k');
    const outFilePass = path.join(tmpDir, 'out-pass', 'linen.s6k');
    spawnSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(matDir)}, { recursive: true })`]);
    writeFileSync(path.join(matDir, 'linen_diff.png'), Buffer.from('stub'));
    writeFileSync(path.join(matDir, 'linen_nor_gl.png'), Buffer.from('stub'));
    writeFileSync(path.join(matDir, 'linen_arm.png'), Buffer.from('stub'));
    writeFileSync(path.join(matDir, 'linen_height.png'), Buffer.from('stub'));

    const mockPrereq = () => ({
      status: 0,
      stdout: JSON.stringify({ python: '3.12.0', missing: [], cudaAvailable: true, torchVersion: '2.6.0', cudaDevice: 'MockGPU', cv2Available: false }),
      stderr: '',
    });

    // Advisory cv2 warning emitted when cv2Available === false (non-fatal!)
    const prereqCheck = checkImportPrerequisites({ runner: mockPrereq });
    assert.equal(prereqCheck.ok, true);
    assert.equal(prereqCheck.cv2Available, false);
    assert.ok(prereqCheck.warnings.some((w) => /opencv-python-headless/i.test(w)));

    // Oversized by 1 byte -> throws BUDGET_EXCEEDED and never writes outputFileFail!
    const capBytes = 100 * 1024;
    assert.throws(
      () => runImport({
        input: matDir,
        tier: 'blueprint',
        budgetKb: 100,
        out: outFileFail,
        json: true,
        prereqRunner: mockPrereq,
        trainerRunner: (_exe, args) => {
          const packDir = args[args.indexOf('--pack-dir') + 1];
          writeFileSync(path.join(packDir, 'linen.s6k'), Buffer.alloc(capBytes + 1, 0xAB));
          return { status: 0, stdout: '', stderr: '' };
        },
      }),
      (err) => {
        assert.ok(err instanceof ImportValidationError);
        assert.equal(err.details.code, 'BUDGET_EXCEEDED');
        assert.equal(err.details.actualBytes, capBytes + 1);
        assert.equal(err.details.maxBytes, capBytes);
        return true;
      },
    );
    assert.equal(existsSync(outFileFail), false, 'Oversized preset must NEVER be moved to outputFile');

    // Exact cap bytes -> succeeds, writes outputFilePass, and reports exclusive timings + explicitHeight
    const okRes = runImport({
      input: matDir,
      tier: 'blueprint',
      budgetKb: 100,
      out: outFilePass,
      json: true,
      prereqRunner: mockPrereq,
      trainerRunner: (_exe, args) => {
        const packDir = args[args.indexOf('--pack-dir') + 1];
        writeFileSync(path.join(packDir, 'linen.s6k'), Buffer.alloc(capBytes, 0xCD));
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.outputBytes, capBytes);
    assert.equal(okRes.plan.explicitHeight, true);
    assert.equal(existsSync(outFilePass), true);
    assert.equal(typeof okRes.timings.preprocessSec, 'number');
    assert.equal(typeof okRes.timings.trainSec, 'number');
    assert.equal(typeof okRes.timings.stageSec, 'number');
    assert.equal(typeof okRes.timings.totalSec, 'number');
    assert.ok(okRes.timings.totalSec >= 0);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
