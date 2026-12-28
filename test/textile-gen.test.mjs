// Synth-6K v6.7 MIT Parametric 3D Textile Generator Regression Suite (test/textile-gen.test.mjs)
// Verifies all 6 neutral recolorable textile weaves in tools/s6k-gen-textiles.py:
//   cotton_jersey, chunky_rib_knit, pique_polo, oxford_weave, wool_twill, canvas_shoe
// Checks: 16-bit PNG output, OpenGL normal convention (-dH/du, +dH/dv), exact T^2 wrap (<0.015),
// neutral 0.500-centered recolorable albedo (|mean-0.5|<=0.003, |Co/Cg|<=0.002, P99-P01 in [0.10,0.24]),
// Gate 6 physical coupling (corr(N,-gradH)>=0.85, corr(H,AO)>=0.70), weave-specific 2D FFT peaks,
// ARM channel packing parity, manifest/meta schema, and deterministic reproducibility.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { decodePng } from '../tools/verify-micro-presets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GEN_SCRIPT = path.join(ROOT, 'tools', 's6k-gen-textiles.py');
const VERIFY_SCRIPT = path.join(ROOT, 'tools', 'verify-micro-presets.mjs');

const EXPECTED_PRESETS = {
  cotton_jersey: { tileMm: 20.0, roughMin: 0.78, roughMax: 0.90 },
  chunky_rib_knit: { tileMm: 40.0, roughMin: 0.80, roughMax: 0.94 },
  pique_polo: { tileMm: 25.0, roughMin: 0.76, roughMax: 0.88 },
  oxford_weave: { tileMm: 20.0, roughMin: 0.68, roughMax: 0.82 },
  wool_twill: { tileMm: 25.0, roughMin: 0.72, roughMax: 0.86 },
  canvas_shoe: { tileMm: 30.0, roughMin: 0.82, roughMax: 0.94 },
};

function findTorchPython() {
  const candidates = [
    process.env.S6K_PYTHON,
    process.env.PYTHON,
    process.platform === 'win32' ? 'python' : 'python3',
    process.platform === 'win32' ? 'python3' : 'python',
  ].filter(Boolean);
  for (const py of candidates) {
    if (py.includes('\\') || py.includes('/')) {
      if (!existsSync(py)) continue;
    }
    const probe = spawnSync(py, ['-c', 'import numpy, torch; print("OK")'], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.includes('OK')) return py;
  }
  return null;
}

function findAnyPython() {
  const candidates = [
    process.env.S6K_PYTHON,
    process.env.PYTHON,
    process.platform === 'win32' ? 'python' : 'python3',
    process.platform === 'win32' ? 'python3' : 'python',
  ].filter(Boolean);
  for (const py of candidates) {
    if (py.includes('\\') || py.includes('/')) {
      if (!existsSync(py)) continue;
    }
    const probe = spawnSync(py, ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim() === '3') return py;
  }
  return null;
}

test('1. tools/s6k-gen-textiles.py syntax, MIT/project-agnostic contract & preset catalog', () => {
  assert.ok(existsSync(GEN_SCRIPT), 'tools/s6k-gen-textiles.py must exist');
  const src = readFileSync(GEN_SCRIPT, 'utf8');
  assert.match(src, /MIT/i, 'tools/s6k-gen-textiles.py must declare MIT license');
  for (const id of Object.keys(EXPECTED_PRESETS)) {
    assert.ok(src.includes(`"${id}"`), `Missing textile preset "${id}"`);
  }

  const py = findAnyPython();
  if (!py) return;
  const pyCompile = spawnSync(py, ['-m', 'py_compile', GEN_SCRIPT], { encoding: 'utf8' });
  assert.equal(pyCompile.status, 0, `py_compile failed:\n${pyCompile.stderr}`);
});

test('2. Generate all 6 MIT textile weaves (512^2 CPU) & verify 16-bit PNGs, OpenGL normals, T^2 wrap, neutrality, ARM & Gate 6', (t) => {
  const py = findTorchPython();
  if (!py) {
    t.skip('Python with numpy + torch not available in this environment');
    return;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-textiles-test-'));
  try {
    const gen = spawnSync(
      py,
      [GEN_SCRIPT, '--preset', 'all', '--out-dir', tmpDir, '--size', '512', '--device', 'cpu', '--seed', '6801'],
      { encoding: 'utf8', timeout: 120000 },
    );
    assert.equal(gen.status, 0, `s6k-gen-textiles.py failed:\n${gen.stdout}\n${gen.stderr}`);

    for (const [id, spec] of Object.entries(EXPECTED_PRESETS)) {
      const pDir = path.join(tmpDir, id);
      const reqFiles = ['albedo.png', 'normal.png', 'roughness.png', 'ao.png', 'height.png', 'arm.png', 'meta.json', 'manifest.json'];
      for (const f of reqFiles) {
        assert.ok(existsSync(path.join(pDir, f)), `${id}: missing output file ${f}`);
      }

      const meta = JSON.parse(readFileSync(path.join(pDir, 'meta.json'), 'utf8'));
      const manifest = JSON.parse(readFileSync(path.join(pDir, 'manifest.json'), 'utf8'));
      assert.equal(meta.id, id);
      assert.equal(meta.category, 'textile');
      assert.equal(meta.license, 'MIT');
      assert.equal(meta.normalConvention, 'opengl');
      assert.equal(meta.neutralAlbedo, true);
      assert.equal(meta.physicalTileMm, spec.tileMm);
      assert.ok(meta.recommendedNormalRange >= 0.25 && meta.recommendedNormalRange <= 1.0, `${id}: invalid recommendedNormalRange=${meta.recommendedNormalRange}`);
      assert.equal(manifest.materials[0].id, id);
      assert.equal(manifest.materials[0].category, 'textile');
      assert.equal(manifest.materials[0].borderMode, 'wrap');
      assert.equal(manifest.materials[0].normalConvention, 'opengl');

      // Decode 16-bit PNGs and verify exact bitDepth, channels, roughness range & ARM packing parity
      const alb = decodePng(readFileSync(path.join(pDir, 'albedo.png')));
      const nrm = decodePng(readFileSync(path.join(pDir, 'normal.png')));
      const rgh = decodePng(readFileSync(path.join(pDir, 'roughness.png')));
      const ao = decodePng(readFileSync(path.join(pDir, 'ao.png')));
      const hgt = decodePng(readFileSync(path.join(pDir, 'height.png')));
      const arm = decodePng(readFileSync(path.join(pDir, 'arm.png')));

      for (const [name, img, ch] of [
        ['albedo', alb, 3], ['normal', nrm, 3], ['roughness', rgh, 1],
        ['ao', ao, 1], ['height', hgt, 1], ['arm', arm, 3],
      ]) {
        assert.equal(img.bitDepth, 16, `${id}/${name}.png must be 16-bit PNG`);
        assert.equal(img.width, 512, `${id}/${name}.png width mismatch`);
        assert.equal(img.height, 512, `${id}/${name}.png height mismatch`);
        assert.equal(img.channels, ch, `${id}/${name}.png channel count mismatch`);
      }

      // ARM packing parity: R == AO, G == Roughness, B == 0
      let maxArmErr = 0;
      for (let i = 0; i < 512 * 512; i++) {
        maxArmErr = Math.max(
          maxArmErr,
          Math.abs(arm.data[i * 3] - ao.data[i]),
          Math.abs(arm.data[i * 3 + 1] - rgh.data[i]),
          arm.data[i * 3 + 2],
        );
      }
      assert.ok(maxArmErr <= 1e-4, `${id}: arm.png must pack [ao, roughness, 0] exactly, maxErr=${maxArmErr}`);

      // Strict generator sourceStats invariants
      const st = meta.sourceStats;
      assert.ok(st.wrapErrorMax < 0.015, `${id}: wrapErrorMax=${st.wrapErrorMax} >= 0.015`);
      assert.ok(st.corrNxNegDhDu >= 0.85, `${id}: OpenGL corrNxNegDhDu=${st.corrNxNegDhDu} < 0.85`);
      assert.ok(st.corrNyPosDhDv >= 0.85, `${id}: OpenGL corrNyPosDhDv=${st.corrNyPosDhDv} < 0.85`);
      assert.ok(st.corrNxyGradGl >= 0.85, `${id}: corrNxyGradGl=${st.corrNxyGradGl} < 0.85`);
      assert.ok(st.corrHeightAo >= 0.70, `${id}: corrHeightAo=${st.corrHeightAo} < 0.70`);
      for (let c = 0; c < 3; c++) {
        assert.ok(Math.abs(st.albedoMeanSrgb[c] - 0.5) <= 0.003, `${id}: albedoMeanSrgb[${c}]=${st.albedoMeanSrgb[c]}`);
      }
      assert.ok(Math.abs(st.albedoMeanCo) <= 0.002, `${id}: albedoMeanCo=${st.albedoMeanCo}`);
      assert.ok(Math.abs(st.albedoMeanCg) <= 0.002, `${id}: albedoMeanCg=${st.albedoMeanCg}`);
      assert.ok(
        st.microLumaP99MinusP01 >= 0.10 && st.microLumaP99MinusP01 <= 0.24,
        `${id}: P99-P01=${st.microLumaP99MinusP01} outside [0.10, 0.24]`,
      );
      assert.ok(st.maxLinearMipDrift <= 0.006, `${id}: maxLinearMipDrift=${st.maxLinearMipDrift} > 0.006`);
      assert.ok(st.roughMin >= spec.roughMin - 0.005, `${id}: roughMin=${st.roughMin} < ${spec.roughMin}`);
      assert.ok(st.roughMax <= spec.roughMax + 0.005, `${id}: roughMax=${st.roughMax} > ${spec.roughMax}`);

      // Verify full Gate 6 pass directly through tools/verify-micro-presets.mjs (source-only pure CPU!)
      const jsonOut = path.join(pDir, 'verify.json');
      const ver = spawnSync(
        process.execPath,
        [VERIFY_SCRIPT, '--source-dir', pDir, '--zone', 'textile', '--size', '512', '--json-out', jsonOut],
        { encoding: 'utf8', timeout: 30000 },
      );
      assert.equal(ver.status, 0, `${id}: verify-micro-presets Gate 6 failed:\n${ver.stdout}\n${ver.stderr}`);
      const rep = JSON.parse(readFileSync(jsonOut, 'utf8'));
      const audit = rep.sourceAudit || rep.sourceGates;
      assert.equal(audit?.gate6?.passed, true, `${id}: Gate 6 failed: ${JSON.stringify(audit?.gate6?.pass)}`);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('3. Deterministic byte-exact reproducibility across repeated runs with identical seed', (t) => {
  const py = findTorchPython();
  if (!py) {
    t.skip('Python with numpy + torch not available in this environment');
    return;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-textiles-det-'));
  try {
    const dirA = path.join(tmpDir, 'runA');
    const dirB = path.join(tmpDir, 'runB');
    for (const outDir of [dirA, dirB]) {
      const r = spawnSync(
        py,
        [GEN_SCRIPT, '--preset', 'oxford_weave', '--out-dir', outDir, '--size', '128', '--device', 'cpu', '--seed', '4242'],
        { encoding: 'utf8', timeout: 60000 },
      );
      assert.equal(r.status, 0, `oxford_weave deterministic run failed:\n${r.stderr}`);
    }
    const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
    for (const f of ['albedo.png', 'normal.png', 'roughness.png', 'ao.png', 'height.png', 'arm.png']) {
      assert.equal(sha(path.join(dirA, f)), sha(path.join(dirB, f)), `Non-deterministic output in ${f}`);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
