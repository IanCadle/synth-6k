// Synth-6K v6.4.1 Reproducible Perceptual Scorer Verification Suite (test/perceptual-scorer.test.mjs)
// Verifies tools/verify-s6k-worker.py perceptual scoring integrity:
//  1. Pure-Python (runs even on minimal CI without torch, numpy, PIL, or s6k_vgg19_feat.pt!):
//     - Missing weights path -> verify_vgg_weights / compute_vgg19_feature_distance raises RuntimeError
//       in strict mode, and returns status="unavailable" + None distances (NEVER random weights!) with allow_missing=True.
//     - Tampered / wrong-SHA-256 weights file -> raises RuntimeError in strict mode and returns
//       status="unavailable" + None distances with allow_missing=True.
//  2. Deterministic fixed-pair inference test (runs when Python + numpy + torch + verified s6k_vgg19_feat.pt exist;
//     skips cleanly ONLY this inference subtest if torch or weights file is absent in minimal CI):
//     - Identical fixed image pair gives exact 0.0 distance.
//     - Distinct fixed synthetic image pair gives deterministic reproducible score (|run1 - run2| < 1e-6).
//     - Returned metadata explicitly reports metricName, version, calibrated: false, weightsSha256, preprocessing.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_PY = path.join(ROOT, 'tools', 'verify-s6k-worker.py');
const WEIGHTS_PT = path.join(ROOT, 'tools', 's6k_vgg19_feat.pt');
const EXPECTED_SHA256 = 'b341e00f40bb1da47321fb591903d369879a09d95ee2aed4fa82b0deeb964ec0';

function findPython() {
  const candidates = [];
  if (process.env.S6K_PYTHON) candidates.push(process.env.S6K_PYTHON);
  if (process.env.PYTHON) candidates.push(process.env.PYTHON);
  candidates.push(...(process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']));
  for (const exe of candidates) {
    const res = spawnSync(exe, ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' });
    if (!res.error && res.status === 0 && res.stdout.trim() === '3') return exe;
  }
  return null;
}

const PY_EXE = findPython();

test('1. Pure-Python weight guard: missing or tampered weights NEVER score with random weights', () => {
  assert.ok(PY_EXE, 'Python 3 is required to run tools/verify-s6k-worker.py');

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-vgg-guard-'));
  const missingPath = path.join(tmpDir, 'does_not_exist.pt');
  const tamperedPath = path.join(tmpDir, 'tampered_vgg19.pt');
  writeFileSync(tamperedPath, Buffer.from('not-real-vgg19-weights-tampered-payload'));

  try {
    const script = `
import importlib.util, json, sys

worker_path, missing_p, tampered_p = sys.argv[1], sys.argv[2], sys.argv[3]
spec = importlib.util.spec_from_file_location("verify_s6k_worker", worker_path)
vw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vw)

out = {
    "expectedSha256": vw.EXPECTED_VGG19_SHA256,
    "metricName": vw.PERCEPTUAL_METRIC_NAME,
    "metricVersion": vw.PERCEPTUAL_METRIC_VERSION,
    "preprocessing": vw.PERCEPTUAL_PREPROCESSING,
}

# 1. Missing weights: strict verify_vgg_weights must raise RuntimeError
try:
    vw.verify_vgg_weights(weights_path=missing_p, allow_missing=False)
    out["missingStrictRaised"] = False
except RuntimeError as e:
    out["missingStrictRaised"] = True
    out["missingStrictMsg"] = str(e)

# 2. Missing weights: allow_missing=True returns unavailable (never random weights!)
out["missingAllowVerify"] = vw.verify_vgg_weights(weights_path=missing_p, allow_missing=True)
out["missingAllowDist"] = vw.compute_vgg19_feature_distance(None, None, weights_path=missing_p, allow_missing=True)
out["missingAllowLpips"] = list(vw.compute_vgg19_lpips(None, None, weights_path=missing_p, allow_missing=True))

# 3. Missing weights: strict compute_vgg19_feature_distance & compute_vgg19_lpips must raise RuntimeError
try:
    vw.compute_vgg19_feature_distance(None, None, weights_path=missing_p, allow_missing=False)
    out["missingDistStrictRaised"] = False
except RuntimeError as e:
    out["missingDistStrictRaised"] = True
    out["missingDistStrictMsg"] = str(e)

# 4. Tampered weights: strict must raise RuntimeError with SHA-256 mismatch
try:
    vw.verify_vgg_weights(weights_path=tampered_p, allow_missing=False)
    out["tamperedStrictRaised"] = False
except RuntimeError as e:
    out["tamperedStrictRaised"] = True
    out["tamperedStrictMsg"] = str(e)

# 5. Tampered weights: allow_missing=True returns unavailable + None distances
out["tamperedAllowVerify"] = vw.verify_vgg_weights(weights_path=tampered_p, allow_missing=True)
out["tamperedAllowDist"] = vw.compute_vgg19_feature_distance(None, None, weights_path=tampered_p, allow_missing=True)

print(json.dumps(out))
`;
    const res = spawnSync(PY_EXE, ['-c', script, WORKER_PY, missingPath, tamperedPath], { encoding: 'utf8' });
    assert.equal(res.status, 0, `Python guard test failed (exit=${res.status}):\n${res.stderr}\n${res.stdout}`);
    const data = JSON.parse(res.stdout);

    assert.equal(data.expectedSha256, EXPECTED_SHA256);
    assert.equal(data.metricName, 'vgg19_uncalibrated_feature_cosine_distance');
    assert.equal(data.metricVersion, '1.0.0');
    assert.equal(data.preprocessing, 'srgb_u8_to_f32_avgpool_le512_imagenet_norm_taps_relu1_2_2_1_3_1_4_1');

    // Missing path checks
    assert.equal(data.missingStrictRaised, true);
    assert.match(data.missingStrictMsg, /not found|missing/i);
    assert.match(data.missingStrictMsg, new RegExp(EXPECTED_SHA256));
    assert.equal(data.missingAllowVerify.ok, false);
    assert.equal(data.missingAllowVerify.status, 'unavailable');
    assert.equal(data.missingAllowDist.vgg19FeatureCosine, null);
    assert.equal(data.missingAllowDist.vggL1, null);
    assert.equal(data.missingAllowDist.lpips, null);
    assert.equal(data.missingAllowDist.perceptualMetric.status, 'unavailable');
    assert.equal(data.missingAllowDist.perceptualMetric.calibrated, false);
    assert.equal(data.missingAllowDist.perceptualMetric.metricName, 'vgg19_uncalibrated_feature_cosine_distance');
    assert.deepEqual(data.missingAllowLpips, [null, null]);
    assert.equal(data.missingDistStrictRaised, true);

    // Tampered file checks
    assert.equal(data.tamperedStrictRaised, true);
    assert.match(data.tamperedStrictMsg, /SHA-256 mismatch/i);
    assert.equal(data.tamperedAllowVerify.ok, false);
    assert.equal(data.tamperedAllowVerify.status, 'unavailable');
    assert.notEqual(data.tamperedAllowVerify.actualSha256, EXPECTED_SHA256);
    assert.equal(data.tamperedAllowDist.vgg19FeatureCosine, null);
    assert.equal(data.tamperedAllowDist.perceptualMetric.status, 'unavailable');
    assert.match(data.tamperedAllowDist.perceptualMetric.reason, /SHA-256 mismatch/i);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('2. Verified VGG-19 feature distance: deterministic fixed-pair scoring & metadata contract', (t) => {
  if (!PY_EXE) {
    t.skip('Python 3 unavailable');
    return;
  }
  if (!existsSync(WEIGHTS_PT)) {
    t.skip('tools/s6k_vgg19_feat.pt not present in this environment (expected in minimal CI)');
    return;
  }
  const probe = spawnSync(PY_EXE, ['-c', 'import numpy, torch'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    t.skip('PyTorch/NumPy not installed in this environment (expected in minimal CI)');
    return;
  }

  const script = `
import importlib.util, json, sys
import numpy as np

worker_path = sys.argv[1]
spec = importlib.util.spec_from_file_location("verify_s6k_worker", worker_path)
vw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vw)

# Build deterministic synthetic 64x64 RGB pairs (pure math, zero randomness)
yy, xx = np.mgrid[:64, :64]
img_a = np.stack([
    ((xx * 4) % 256).astype(np.uint8),
    ((yy * 4) % 256).astype(np.uint8),
    (((xx + yy) * 2) % 256).astype(np.uint8),
], axis=-1)
img_b = np.stack([
    (((xx * 4 + 35) ^ (yy * 3)) % 256).astype(np.uint8),
    (((yy * 5 + 20)) % 256).astype(np.uint8),
    (((xx * 3 + 90)) % 256).astype(np.uint8),
], axis=-1)

res_same = vw.compute_vgg19_feature_distance(img_a, img_a, device="cpu")
res_diff_1 = vw.compute_vgg19_feature_distance(img_a, img_b, device="cpu")
res_diff_2 = vw.compute_vgg19_feature_distance(img_a, img_b, device="cpu")
compat_cos, compat_l1 = vw.compute_vgg19_lpips(img_a, img_b, device="cpu")

print(json.dumps({
    "same": res_same,
    "diff1": res_diff_1,
    "diff2": res_diff_2,
    "compat": [compat_cos, compat_l1],
}))
`;

  const res = spawnSync(PY_EXE, ['-c', script, WORKER_PY], { encoding: 'utf8' });
  assert.equal(res.status, 0, `PyTorch scorer test failed (exit=${res.status}):\n${res.stderr}\n${res.stdout}`);
  const data = JSON.parse(res.stdout);

  // Identical pair -> exact 0.0
  assert.equal(data.same.vgg19FeatureCosine, 0.0);
  assert.equal(data.same.vggL1, 0.0);
  assert.equal(data.same.lpips, 0.0);

  // Distinct fixed pair -> strictly positive, deterministic across repeated calls
  assert.ok(data.diff1.vgg19FeatureCosine > 0.01 && data.diff1.vgg19FeatureCosine < 1.0);
  assert.ok(Math.abs(data.diff1.vgg19FeatureCosine - data.diff2.vgg19FeatureCosine) < 1e-6);
  assert.ok(Math.abs(data.diff1.vggL1 - data.diff2.vggL1) < 1e-6);
  assert.equal(data.compat[0], data.diff1.vgg19FeatureCosine);
  assert.equal(data.compat[1], data.diff1.vggL1);

  // Explicit uncalibrated metadata contract
  const meta = data.diff1.perceptualMetric;
  assert.equal(meta.metricName, 'vgg19_uncalibrated_feature_cosine_distance');
  assert.equal(meta.version, '1.0.0');
  assert.equal(meta.calibrated, false);
  assert.equal(meta.legacyKey, 'lpips');
  assert.equal(meta.weightsSha256, EXPECTED_SHA256);
  assert.equal(meta.preprocessing, 'srgb_u8_to_f32_avgpool_le512_imagenet_norm_taps_relu1_2_2_1_3_1_4_1');
  assert.equal(meta.status, 'verified');
});

test('3. bench-vs-codecs-worker.py propagates perceptualMetric metadata alongside legacy vggLpips', (t) => {
  if (!PY_EXE) {
    t.skip('Python 3 unavailable');
    return;
  }
  const probe = spawnSync(PY_EXE, ['-c', 'import numpy, PIL'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    t.skip('NumPy/Pillow not installed in this environment (expected in minimal CI)');
    return;
  }
  const benchWorkerPy = path.join(ROOT, 'tools', 'bench-vs-codecs-worker.py');
  const script = `
import importlib.util, json, sys
import numpy as np

spec = importlib.util.spec_from_file_location("bench_worker", sys.argv[1])
bw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bw)

# Stub compute_vgg19_feature_distance with verified metadata to test propagation without requiring torch in CI
def fake_vgg(a, b, device="cpu"):
    return {
        "vgg19FeatureCosine": 0.0425,
        "vggL1": 0.1234,
        "lpips": 0.0425,
        "perceptualMetric": bw.vw._build_perceptual_metadata(
            status="verified",
            weights_sha256=bw.vw.EXPECTED_VGG19_SHA256,
        ),
    }

bw.vw.compute_vgg19_feature_distance = fake_vgg
alb = np.full((32, 32, 3), 140, dtype=np.uint8)
nrm = np.full((32, 32, 3), [128, 128, 255], dtype=np.uint8)
arm = np.full((32, 32, 3), [255, 128, 0], dtype=np.uint8)
res = bw.score_maps_vs_gt(alb, nrm[..., :2], arm[..., 1], alb, nrm, arm, None, vgg_dev="cpu")
print(json.dumps(res))
`;
  const res = spawnSync(PY_EXE, ['-c', script, benchWorkerPy], { encoding: 'utf8' });
  assert.equal(res.status, 0, `bench-vs-codecs-worker test failed:\n${res.stderr}\n${res.stdout}`);
  const scored = JSON.parse(res.stdout);
  assert.equal(scored.vggLpips, 0.0425);
  assert.equal(scored.vgg19FeatureCosine, 0.0425);
  assert.equal(scored.vggL1, 0.1234);
  assert.equal(scored.perceptualMetric.metricName, 'vgg19_uncalibrated_feature_cosine_distance');
  assert.equal(scored.perceptualMetric.version, '1.0.0');
  assert.equal(scored.perceptualMetric.calibrated, false);
  assert.equal(scored.perceptualMetric.weightsSha256, EXPECTED_SHA256);
});

test('4. Pure-Python VGG-19 tap-index audit: features[:30] indices {3, 6, 11, 20} map to (relu1_2, relu2_1, relu3_1, relu4_1)', () => {
  assert.ok(PY_EXE, 'Python 3 is required to audit VGG-19 tap layer mapping');
  const script = `
import ast, importlib.util, json, sys

worker_path = sys.argv[1]
with open(worker_path, "r", encoding="utf-8") as f:
    tree = ast.parse(f.read(), filename=worker_path)

cfg_val = None
taps_val = None
for node in ast.walk(tree):
    if isinstance(node, ast.FunctionDef) and node.name == "_get_v6_vgg":
        for stmt in ast.walk(node):
            if isinstance(stmt, ast.Assign):
                for target in stmt.targets:
                    if isinstance(target, ast.Name) and target.id == "cfg":
                        cfg_val = ast.literal_eval(stmt.value)
    elif isinstance(node, ast.FunctionDef) and node.name == "compute_vgg19_feature_distance":
        for stmt in ast.walk(node):
            if isinstance(stmt, ast.Assign):
                for target in stmt.targets:
                    if isinstance(target, ast.Name) and target.id == "taps":
                        taps_val = sorted(ast.literal_eval(stmt.value))

assert cfg_val is not None, "Could not locate VGG-19 cfg in _get_v6_vgg"
assert taps_val is not None, "Could not locate taps set in compute_vgg19_feature_distance"

# Reconstruct exact nn.Sequential(*layers[:30]) layer names from cfg (matching _get_v6_vgg)
layer_names = []
block = 1
conv_in_block = 0
for v in cfg_val:
    if v == "A":
        layer_names.append(f"pool{block}")
        block += 1
        conv_in_block = 0
    else:
        conv_in_block += 1
        layer_names.append(f"conv{block}_{conv_in_block}")
        layer_names.append(f"relu{block}_{conv_in_block}")
layer_names = layer_names[:30]

mapped = {str(i): layer_names[i] for i in taps_val}

spec = importlib.util.spec_from_file_location("verify_s6k_worker", worker_path)
vw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vw)

print(json.dumps({
    "taps": taps_val,
    "mapped": mapped,
    "preprocessing": vw.PERCEPTUAL_PREPROCESSING,
}))
`;
  const res = spawnSync(PY_EXE, ['-c', script, WORKER_PY], { encoding: 'utf8' });
  assert.equal(res.status, 0, `VGG-19 tap-index audit failed (exit=${res.status}):\n${res.stderr}\n${res.stdout}`);
  const data = JSON.parse(res.stdout);

  assert.deepEqual(data.taps, [3, 6, 11, 20]);
  assert.deepEqual(data.mapped, {
    '3': 'relu1_2',
    '6': 'relu2_1',
    '11': 'relu3_1',
    '20': 'relu4_1',
  });
  assert.equal(data.preprocessing, 'srgb_u8_to_f32_avgpool_le512_imagenet_norm_taps_relu1_2_2_1_3_1_4_1');
});
