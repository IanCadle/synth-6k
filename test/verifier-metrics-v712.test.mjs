// Synth-6K v7.1.2 Pure-CPU Verifier & Metrics Hardening Suite (test/verifier-metrics-v712.test.mjs)
// Covers S4a, S4b, S4c, and S4d with zero GPU requirement and zero hardcoded host paths:
//   - S4a: tools/verify-s6k-worker.py 16-bit PNG float32 decoding + BOX downsample (zero uint16->255 saturation, zero LANCZOS ringing)
//   - S4b: tools/verify-s6k-worker.py tall non-square wrap crossfade vs borderMode="clamp" crop parity with s6k-train-ntc.py
//   - S4c: Unified exact symmetric unit-disk atan2 normal angular error across verify-micro-presets.mjs & verify-s6k-worker.py
//   - S4d: Explicit 4 required named BC7 PSNR keys & raw unrounded float64 gate comparisons in verify-micro-presets.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  REQUIRED_BC7_SCALAR_PSNR_KEYS,
  compareNormalsDeg,
  evaluateCodecFidelityGates,
  psnrChannel,
} from '../tools/verify-micro-presets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findPythonWithPilNumpy() {
  const candidates = [];
  if (process.env.S6K_PYTHON) candidates.push(process.env.S6K_PYTHON);
  candidates.push('python3', 'python');
  for (const bin of candidates) {
    const probe = spawnSync(bin, ['-c', 'import numpy, PIL; print("ok")'], {
      encoding: 'utf8',
      timeout: 15000,
    });
    if (!probe.error && probe.status === 0 && probe.stdout.trim() === 'ok') {
      return bin;
    }
  }
  return null;
}

// =============================================================================
// 1. S4c (JS): Unified exact symmetric physical unit-disk atan2 normal decode
// =============================================================================
test('S4c (CPU/JS): compareNormalsDeg is 0 deg on self-match, symmetric, and catches 45 deg overshoots', () => {
  // Self-match on flat (0.5,0.5), unit-circle (1.0,0.5), and corner overshoot (1.0,1.0)
  const pts = new Float32Array([
    0.5, 0.5,
    1.0, 0.5,
    0.0, 0.5,
    1.0, 1.0,
    0.0, 0.0,
  ]);
  const selfRes = compareNormalsDeg(pts, 1.0, pts, 1.0);
  assert.ok(selfRes.meanDeg <= 1e-12, `Expected 0 deg self-error, got ${selfRes.meanDeg}`);
  assert.ok(selfRes.maxDeg <= 1e-12, `Expected 0 deg max self-error, got ${selfRes.maxDeg}`);

  // Overshoot pair: (1.0, 0.5) -> p=(1,0) -> q=(1,0,0) vs (1.0, 1.0) -> p=(1,1) -> q=(1/sqrt2, 1/sqrt2, 0) => exact 45 deg
  const aOver = new Float32Array([1.0, 0.5]);
  const bOver = new Float32Array([1.0, 1.0]);
  const overAB = compareNormalsDeg(aOver, 1.0, bOver, 1.0);
  const overBA = compareNormalsDeg(bOver, 1.0, aOver, 1.0);
  assert.ok(
    Math.abs(overAB.meanDeg - 45.0) < 1e-9,
    `Expected exact 45.0 deg on (1,0) vs (1,1) overshoot, got ${overAB.meanDeg}`,
  );
  assert.ok(
    Math.abs(overAB.meanDeg - overBA.meanDeg) < 1e-12,
    `compareNormalsDeg must be symmetric (${overAB.meanDeg} vs ${overBA.meanDeg})`,
  );

  // Mixed normalRange symmetry
  const nA = new Float32Array([0.82, 0.31, 0.95, 0.92, 0.14, 0.77]);
  const nB = new Float32Array([0.65, 0.48, 0.88, 0.55, 0.25, 0.62]);
  const ab = compareNormalsDeg(nA, 0.45, nB, 1.0);
  const ba = compareNormalsDeg(nB, 1.0, nA, 0.45);
  assert.ok(Math.abs(ab.meanDeg - ba.meanDeg) < 1e-12, 'Mixed normalRange comparison must be symmetric');
  assert.ok(Math.abs(ab.maxDeg - ba.maxDeg) < 1e-12, 'Mixed normalRange maxDeg must be symmetric');
});

// =============================================================================
// 2. S4d (JS): Raw unrounded float64 thresholds & explicit 4 required BC7 keys
// =============================================================================
test('S4d (CPU/JS): psnrChannel & compareNormalsDeg stay unrounded and evaluateCodecFidelityGates enforces all 4 named keys', () => {
  assert.deepEqual(REQUIRED_BC7_SCALAR_PSNR_KEYS, ['roughness', 'poreAo', 'height', 'microLuma']);

  // Construct exact 33.996 dB signal (would round to 34.00 if prematurely rounded to 2 decimals!)
  const epsPsnr = Math.pow(10, -33.996 / 20);
  const ref = new Float32Array(64).fill(0.5);
  const cmp = new Float32Array(64).fill(0.5 + epsPsnr);
  const rawPsnr = psnrChannel(cmp, ref);
  assert.ok(rawPsnr > 33.99 && rawPsnr < 34.0, `Expected raw unrounded ~33.996 dB, got ${rawPsnr}`);

  // Construct exact 0.5004 deg normal error (would round to 0.500 if prematurely rounded to 3 decimals!)
  const rad05004 = (0.5004 * Math.PI) / 180.0;
  const nRef = new Float32Array([0.5, 0.5]);
  const nCmp = new Float32Array([0.5 + 0.5 * Math.sin(rad05004), 0.5]);
  const rawAng = compareNormalsDeg(nCmp, 1.0, nRef, 1.0);
  assert.ok(rawAng.meanDeg > 0.5 && rawAng.meanDeg < 0.501, `Expected raw unrounded ~0.5004 deg, got ${rawAng.meanDeg}`);

  // Sub-threshold unrounded PSNR MUST FAIL
  const failPsnr = evaluateCodecFidelityGates({
    compressedVsUncompressed: {
      bc5NormalAngErr: { meanDeg: 0.2 },
      bc7ScalarPsnrDb: { roughness: 40.0, poreAo: 40.0, height: 40.0, microLuma: rawPsnr },
    },
  });
  assert.equal(failPsnr.checks.bc7MinPsnrDb, false, '33.996 dB must fail >= 34.0 gate');
  assert.equal(failPsnr.passed, false);

  // Above-threshold unrounded normal error MUST FAIL
  const failAng = evaluateCodecFidelityGates({
    compressedVsUncompressed: {
      bc5NormalAngErr: rawAng,
      bc7ScalarPsnrDb: { roughness: 40.0, poreAo: 40.0, height: 40.0, microLuma: 40.0 },
    },
  });
  assert.equal(failAng.checks.bc5MeanDeg, false, '0.5004 deg must fail <= 0.5 gate');
  assert.equal(failAng.passed, false);

  // Wrong / partial / inherited key maps MUST FAIL
  for (const [label, badPsnrObj] of [
    ['wrong key {other:40}', { other: 40.0 }],
    ['missing microLuma', { roughness: 40.0, poreAo: 40.0, height: 40.0 }],
    ['legacy short keys {r,g,b,a}', { r: 42.0, g: 42.0, b: 42.0, a: 42.0 }],
    ['inherited prototype keys', Object.create({ roughness: 40.0, poreAo: 40.0, height: 40.0, microLuma: 40.0 })],
  ]) {
    const res = evaluateCodecFidelityGates({
      compressedVsUncompressed: {
        bc5NormalAngErr: { meanDeg: 0.1 },
        bc7ScalarPsnrDb: badPsnrObj,
      },
    });
    assert.equal(res.checks.bc7MinPsnrDb, false, `${label}: must fail bc7MinPsnrDb`);
    assert.equal(res.passed, false, `${label}: overall gate must fail`);
  }

  // Exact valid 4 named keys (including +Infinity exact match) MUST PASS
  const passAll = evaluateCodecFidelityGates({
    compressedVsUncompressed: {
      bc5NormalAngErr: { meanDeg: 0.5 },
      bc7ScalarPsnrDb: { roughness: Number.POSITIVE_INFINITY, poreAo: 34.0, height: 35.5, microLuma: 38.2 },
    },
  });
  assert.equal(passAll.checks.bc5MeanDeg, true);
  assert.equal(passAll.checks.bc7MinPsnrDb, true);
  assert.equal(passAll.passed, true);
});

// =============================================================================
// 3. S4a / S4b / S4c (Python): tools/verify-s6k-worker.py reference & normal checks
// =============================================================================
test('S4a/S4b/S4c (CPU/Python): verify-s6k-worker.py 16-bit PNG loader, BOX downsample, tall wrap/clamp & symmetric normal angle', (t) => {
  const pyBin = findPythonWithPilNumpy();
  if (!pyBin) {
    t.skip('No Python interpreter with numpy + PIL available in PATH or S6K_PYTHON');
    return;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-v712-worker-'));
  try {
    const workerPath = path.join(ROOT, 'tools', 'verify-s6k-worker.py');
    const pyScript = `
import importlib.util, json, math, os, sys
import numpy as np
from PIL import Image

worker_path = sys.argv[1]
tmp_dir = sys.argv[2]
spec = importlib.util.spec_from_file_location("verify_s6k_worker", worker_path)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

# --- S4a: 16-bit grayscale PNG decoding (32768 -> 128, NOT 255!) + float32 BOX downsample ---
p16_mid = os.path.join(tmp_dir, "mid16.png")
arr16 = np.full((64, 64), 32768, dtype=np.uint16)
Image.fromarray(arr16).save(p16_mid)
with Image.open(p16_mid) as im_chk:
    assert im_chk.mode.startswith("I;16") or im_chk.mode == "I", f"Expected 16-bit PNG mode, got {im_chk.mode}"
u8_mid = mod._load_full_sq_img(p16_mid, 64, "L")
f32_mid = mod._load_full_sq_img_f32(p16_mid, 64, "L")
assert int(u8_mid[0, 0]) == 128, f"S4a: expected 128 for uint16 32768, got {int(u8_mid[0, 0])}"
assert abs(float(f32_mid[0, 0]) - (32768.0 / 65535.0)) < 1e-5, f"S4a f32 drift: {float(f32_mid[0, 0])}"

# Also verify _load_resolved_arm_u8 preserves 16-bit separate roughness/AO/metallic overrides
arm_u8, arm_src = mod._load_resolved_arm_u8({
    "aoPath": p16_mid,
    "roughnessPath": p16_mid,
    "metallicPath": p16_mid,
    "borderMode": "wrap",
}, 64)
assert int(arm_u8[0, 0, 0]) == 128 and int(arm_u8[0, 0, 1]) == 128 and int(arm_u8[0, 0, 2]) == 128, f"S4a ARM override saturated: {arm_u8[0, 0]}"

# Binary step edge 16-bit BOX downsample must stay strictly bounded [0, 1] with exact 0.5 boundary average (no LANCZOS ringing!)
p16_step = os.path.join(tmp_dir, "step16.png")
step16 = np.zeros((64, 64), dtype=np.uint16)
step16[:, 32:] = 65535
Image.fromarray(step16).save(p16_step)
step_ds = mod._load_full_sq_img_f32(p16_step, 32, "L")
assert float(step_ds.min()) == 0.0 and float(step_ds.max()) == 1.0, "S4a BOX step bounds violated"
assert float(step_ds[:, :16].max()) == 0.0 and float(step_ds[:, 16:].min()) == 1.0, "S4a BOX must not ring across binary edge"

# --- S4b: Tall non-square (512x1024) wrap cosine crossfade vs borderMode='clamp' ---
p_tall = os.path.join(tmp_dir, "tall.png")
tall = np.zeros((1024, 512, 3), dtype=np.uint8)
tall[512:, :, :] = 255
Image.fromarray(tall, mode="RGB").save(p_tall)

wrap_f32 = mod._load_full_sq_img_f32(p_tall, 512, "RGB", border_clamp=False)
clamp_f32 = mod._load_full_sq_img_f32(p_tall, 512, "RGB", border_clamp=True)
assert float(clamp_f32.max()) == 0.0, f"S4b clamp must be pure top-left crop (0.0), got max={float(clamp_f32.max())}"

# Check exact cosine crossfade weights matching tools/s6k-train-ntc.py:_fix_tall_rect_f32
overlap = 384
t = (np.arange(overlap, dtype=np.float32) + 0.5) / float(overlap)
expected_top = 1.0 - (0.5 - 0.5 * np.cos(math.pi * t))
max_wrap_err = float(np.max(np.abs(wrap_f32[:overlap, 0, 0] - expected_top)))
assert max_wrap_err < 1e-6, f"S4b wrap crossfade mismatch vs trainer: {max_wrap_err}"
assert float(wrap_f32[overlap:, :, :].max()) == 0.0, "S4b wrap must not modify rows >= overlap"

# Tall GL normal crossfade must renormalize vectors onto unit sphere
p_tall_n = os.path.join(tmp_dir, "tall_n.png")
tall_n = np.zeros((1024, 512, 3), dtype=np.uint8)
tall_n[:512, :, :] = [255, 128, 128]   # (+1, 0, 0)
tall_n[512:, :, :] = [128, 255, 128]   # (0, +1, 0)
Image.fromarray(tall_n, mode="RGB").save(p_tall_n)
wrap_n = mod._load_full_sq_img_f32(p_tall_n, 512, "RGB", border_clamp=False, is_normal_gl=True)
mid_vec = wrap_n[192, 0, :] * 2.0 - 1.0
mid_len = float(np.linalg.norm(mid_vec))
assert abs(mid_len - 1.0) < 0.01, f"S4b GL normal crossfade must stay unit length, got {mid_len}"

# --- S4c: Unified exact symmetric unit-disk atan2 normal angular error ---
# Self-comparison on unit circle & overshoot -> exact 0.0 deg (old bug gave 5.14 deg!)
u_pts = np.array([0.5, 1.0, 0.0, 1.0, 0.0], dtype=np.float64)
v_pts = np.array([0.5, 0.5, 0.5, 1.0, 0.0], dtype=np.float64)
self_deg = mod.compute_normal_angular_deg(u_pts, v_pts, u_pts, v_pts)
assert float(np.max(self_deg)) <= 1e-12, f"S4c self-error must be 0 deg, got {self_deg}"

# Overshoot (1, 0) vs (1, 1) -> exact 45.0 deg & exact symmetry
ab_deg = float(mod.compute_normal_angular_deg(np.array([1.0]), np.array([0.5]), np.array([1.0]), np.array([1.0]))[0])
ba_deg = float(mod.compute_normal_angular_deg(np.array([1.0]), np.array([1.0]), np.array([1.0]), np.array([0.5]))[0])
assert abs(ab_deg - 45.0) < 1e-9, f"S4c overshoot expected 45.0 deg, got {ab_deg}"
assert abs(ab_deg - ba_deg) < 1e-12, f"S4c asymmetry: {ab_deg} vs {ba_deg}"

print(json.dumps({
    "ok": True,
    "u8Mid": int(u8_mid[0, 0]),
    "maxWrapErr": max_wrap_err,
    "selfMaxDeg": float(np.max(self_deg)),
    "overshootDeg": ab_deg,
}))
`;
    const res = spawnSync(pyBin, ['-c', pyScript, workerPath, tmpDir], {
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(res.status, 0, `Python worker check failed:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
    const parsed = JSON.parse(res.stdout.trim());
    assert.equal(parsed.ok, true);
    assert.equal(parsed.u8Mid, 128);
    assert.ok(parsed.selfMaxDeg <= 1e-12);
    assert.ok(Math.abs(parsed.overshootDeg - 45.0) < 1e-9);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =============================================================================
// 4. F4f / F4g (Python): 16-bit multichannel PNG precision & narrow tall-scan overlap
// =============================================================================
test('F4f/F4g (CPU/Python): 16-bit Gray/GA/RGB/RGBA PNG precision, BOX low-byte average, AST/sys.path isolation & bounded tall-scan overlap', (t) => {
  const pyBin = findPythonWithPilNumpy();
  if (!pyBin) {
    t.skip('No Python interpreter with numpy + PIL available in PATH or S6K_PYTHON');
    return;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-v713-f4fg-'));
  try {
    const workerPath = path.join(ROOT, 'tools', 'verify-s6k-worker.py');
    const trainerPath = path.join(ROOT, 'tools', 's6k-train-ntc.py');
    const pyScript = `
import ast, importlib.util, json, math, os, struct, sys, zlib
from pathlib import Path
import numpy as np
from PIL import Image

worker_path = sys.argv[1]
trainer_path = sys.argv[2]
tmp_dir = sys.argv[3]

# Catch F4f-SYSPATH: explicitly remove tools/ from sys.path before loading verify-s6k-worker.py via spec_from_file_location!
tools_dir = str(Path(worker_path).resolve().parent)
sys.path = [p for p in sys.path if os.path.abspath(p or ".") != os.path.abspath(tools_dir)]
spec = importlib.util.spec_from_file_location("verify_s6k_worker_isolated", worker_path)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)

# Catch F4f-AST: extract ONLY def read_png16_stdlib from tools/s6k-train-ntc.py via ast.parse in isolation (references712.py style)!
tree = ast.parse(Path(trainer_path).read_text(encoding="utf-8"))
ns = {"struct": struct, "zlib": zlib, "np": np}
found_read = False
found_fix = False
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name == "read_png16_stdlib":
        exec(compile(ast.Module(body=[node], type_ignores=[]), "<trainer-ast>", "exec"), ns)
        found_read = True
    if isinstance(node, ast.FunctionDef) and node.name == "_fix_tall_rect_chw":
        found_fix = True
assert found_read, "F4f-AST: def read_png16_stdlib must exist at top level of tools/s6k-train-ntc.py"
assert found_fix, "F4g-EVAL: consolidated _fix_tall_rect_chw must exist in tools/s6k-train-ntc.py"
trainer_read_png16 = ns["read_png16_stdlib"]

def _png_chunk(name, data):
    return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data) & 0xFFFFFFFF)

def write_png16(path, arr_u16, color_type, filt=0):
    h, w, c = arr_u16.shape
    raw_rows = np.ascontiguousarray(arr_u16.astype(">u2")).view(np.uint8).reshape(h, w * c * 2)
    bpp = c * 2
    enc = bytearray()
    for y in range(h):
        row = raw_rows[y].astype(np.int32)
        prev = raw_rows[y - 1].astype(np.int32) if y > 0 else np.zeros_like(row)
        enc.append(filt)
        if filt == 0:
            enc.extend(row.astype(np.uint8).tobytes())
        elif filt == 1:
            out = row.copy()
            out[bpp:] = (row[bpp:] - row[:-bpp]) & 0xFF
            enc.extend(out.astype(np.uint8).tobytes())
        elif filt == 2:
            enc.extend(((row - prev) & 0xFF).astype(np.uint8).tobytes())
        else:
            raise ValueError(filt)
    ihdr = struct.pack(">IIBBBBB", w, h, 16, color_type, 0, 0, 0)
    blob = b"\\x89PNG\\r\\n\\x1a\\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", zlib.compress(bytes(enc))) + _png_chunk(b"IEND", b"")
    Path(path).write_bytes(blob)

# --- F4f: Gray16 (ct=0), GA16 (ct=4), RGB16 (ct=2), RGBA16 (ct=6) exact precision + ARM parity ---
for in_rgb, exp_u8 in [
    ((255, 65280, 32768), (1, 254, 128)),
    ((0, 65535, 32768), (0, 255, 128)),
    ((16383, 32767, 49151), (64, 127, 191)),
]:
    p_rgb = os.path.join(tmp_dir, f"rgb16_{in_rgb[0]}.png")
    arr = np.broadcast_to(np.array(in_rgb, dtype=np.uint16), (16, 16, 3)).copy()
    write_png16(p_rgb, arr, color_type=2, filt=1)
    tr_u16 = trainer_read_png16(p_rgb)
    assert tr_u16 is not None and np.array_equal(tr_u16, arr), "Trainer AST read_png16_stdlib mismatch"
    f32_w = worker._load_full_sq_img_f32(p_rgb, 16, "RGB")
    u8_w = worker._load_full_sq_img(p_rgb, 16, "RGB")
    arm_w, _ = worker._load_resolved_arm_u8({"armPath": p_rgb}, 16)
    exp_f32 = arr.astype(np.float32) / 65535.0
    assert float(np.max(np.abs(f32_w - exp_f32))) < 1e-6, f"F4f RGB16 f32 drift for {in_rgb}"
    assert tuple(int(v) for v in u8_w[0, 0]) == exp_u8, f"F4f RGB16 u8 {u8_w[0, 0]} != {exp_u8}"
    assert tuple(int(v) for v in arm_w[0, 0]) == exp_u8, f"F4f ARM RGB16 {arm_w[0, 0]} != {exp_u8}"

# RGBA16 (ct=6) and GA16 (ct=4) & Gray16 (ct=0) with Up filter (filt=2)
p_rgba = os.path.join(tmp_dir, "rgba16.png")
arr_rgba = np.broadcast_to(np.array([255, 16383, 49151, 32768], dtype=np.uint16), (16, 16, 4)).copy()
write_png16(p_rgba, arr_rgba, color_type=6, filt=2)
assert tuple(int(v) for v in worker._load_full_sq_img(p_rgba, 16, "RGB")[0, 0]) == (1, 64, 191)
assert np.array_equal(trainer_read_png16(p_rgba), arr_rgba)

p_ga = os.path.join(tmp_dir, "ga16.png")
arr_ga = np.broadcast_to(np.array([16383, 65535], dtype=np.uint16), (16, 16, 2)).copy()
write_png16(p_ga, arr_ga, color_type=4, filt=0)
assert int(worker._load_full_sq_img(p_ga, 16, "L")[0, 0]) == 64

# Adjacent texels whose BOX average shifts rounded u8 output if low bytes were discarded:
# (128, 255, 0) + (129, 255, 0) -> avg R = 128.5/65535 = 0.0019607843 -> *255 = 0.50000 -> wait: use 129 & 130 -> avg 129.5/65535*255 = 0.50389 -> rounds to 1 (vs 0 if truncated to high byte 0!)
p_avg = os.path.join(tmp_dir, "rgb16_avg.png")
avg_arr = np.zeros((32, 32, 3), dtype=np.uint16)
avg_arr[:, 0::2, 0] = 129
avg_arr[:, 1::2, 0] = 130
avg_arr[:, :, 1] = 255
avg_arr[:, :, 2] = 32768
write_png16(p_avg, avg_arr, color_type=2, filt=0)
ds_f32 = worker._load_full_sq_img_f32(p_avg, 16, "RGB")
ds_u8 = worker._load_full_sq_img(p_avg, 16, "RGB")
assert abs(float(ds_f32[0, 0, 0]) - (129.5 / 65535.0)) < 1e-6, f"F4f BOX avg f32 lost low byte: {ds_f32[0, 0, 0]}"
assert tuple(int(v) for v in ds_u8[0, 0]) == (1, 1, 128), f"F4f BOX avg u8 lost low byte: {ds_u8[0, 0]}"

# --- F4g: Bounded tall-scan overlap across widths 128, 383, 384, 512 + short extension 128x160 in wrap & clamp ---
for w_in, h_in, exp_eff in [
    (128, 512, 128),
    (128, 160, 32),
    (383, 766, 383),
    (384, 768, 384),
    (512, 1024, 384),
]:
    assert worker.compute_tall_rect_overlap(h_in, w_in) == exp_eff, f"F4g overlap({h_in},{w_in}) != {exp_eff}"
    p_tall = os.path.join(tmp_dir, f"tall_{w_in}x{h_in}.png")
    img = np.zeros((h_in, w_in), dtype=np.uint8)
    img[w_in:, :] = 255
    Image.fromarray(img, mode="L").save(p_tall)
    w_wrap = worker._load_full_sq_img_f32(p_tall, w_in, "L", border_clamp=False)
    w_clamp = worker._load_full_sq_img_f32(p_tall, w_in, "L", border_clamp=True)
    assert w_wrap.shape == (w_in, w_in) and w_clamp.shape == (w_in, w_in)
    assert float(w_clamp.max()) == 0.0, f"F4g clamp {w_in}x{h_in} not zero"
    # Analytical wrap mean: sum_{k=0}^{eff-1} (1 - (0.5 - 0.5*cos(pi*(k+0.5)/eff))) / w_in == 0.5 * eff / w_in
    exp_mean = 0.5 * float(exp_eff) / float(w_in)
    assert abs(float(w_wrap.mean()) - exp_mean) < 1e-5, f"F4g wrap {w_in}x{h_in} mean={float(w_wrap.mean())} != {exp_mean}"

# Verify no duplicate _fix_tall_rect_eval remains in tools/s6k-train-ntc.py
trainer_src = Path(trainer_path).read_text(encoding="utf-8")
assert "_fix_tall_rect_eval" not in trainer_src, "F4g-EVAL: duplicate _fix_tall_rect_eval must be consolidated"
assert trainer_src.count("_fix_tall_rect_chw(") >= 3, "F4g-EVAL: both load_full_pbr_v6 and evaluate_true_4k_vs_1k_baseline must call _fix_tall_rect_chw"

print(json.dumps({"ok": True, "boxAvgU8": [int(v) for v in ds_u8[0, 0]], "widthsChecked": [128, 383, 384, 512]}))
`;
    const res = spawnSync(pyBin, ['-c', pyScript, workerPath, trainerPath, tmpDir], {
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(res.status, 0, `F4f/F4g Python check failed:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
    const parsed = JSON.parse(res.stdout.trim());
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.boxAvgU8, [1, 1, 128]);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
