import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TRAIN_SCRIPT = path.join(ROOT, 'tools', 's6k-train-ntc.py');
const GEN_SCRIPT = path.join(ROOT, 'tools', 's6k-gen-skin.py');

function findPython(requireTorch = false) {
  const candidates = [
    process.env.S6K_PYTHON,
    process.env.PYTHON,
    process.platform === 'win32' ? 'python' : 'python3',
    process.platform === 'win32' ? 'python3' : 'python',
  ].filter(Boolean);

  const checkCode = requireTorch
    ? 'import sys, torch, numpy, scipy; print(sys.version_info[0])'
    : 'import sys; print(sys.version_info[0])';

  for (const exe of candidates) {
    const probe = spawnSync(exe, ['-c', checkCode], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim() === '3') return exe;
  }
  return null;
}

const PY_ANY = findPython(false);
const PY_TORCH = findPython(true);

function runPyJson(exe, code, extraEnv = {}) {
  const res = spawnSync(exe, ['-c', code], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...process.env, ...extraEnv },
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(res.status, 0, `Python snippet failed:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
  const lines = res.stdout.trim().split(/\r?\n/);
  return JSON.parse(lines[lines.length - 1]);
}

test('1. tools/s6k-train-ntc.py and tools/s6k-gen-skin.py compile cleanly and expose unified MicroChannelPolicy wiring', (t) => {
  const trainSrc = readFileSync(TRAIN_SCRIPT, 'utf8');
  const genSrc = readFileSync(GEN_SCRIPT, 'utf8');

  assert.ok(trainSrc.includes('class MicroChannelPolicy:'), 'Missing MicroChannelPolicy in s6k-train-ntc.py');
  assert.ok(trainSrc.includes('def read_image_f32_chw('), 'Missing 16-bit read_image_f32_chw loader');
  assert.ok(trainSrc.includes('def read_png16_stdlib('), 'Missing pure-stdlib 16-bit PNG decoder fallback');
  assert.ok(trainSrc.includes('def compute_detail_gate_4k('), 'Missing compute_detail_gate_4k helper');
  assert.ok(trainSrc.includes('def compute_sharp4k_crop_loss('), 'Missing compute_sharp4k_crop_loss helper');
  assert.ok(trainSrc.includes('def compute_phase4k_loss('), 'Missing compute_phase4k_loss helper');
  assert.ok(trainSrc.includes('def compute_cap_fallback_loss('), 'Missing compute_cap_fallback_loss helper');
  assert.ok(trainSrc.includes('--micro-coupled'), 'Missing --micro-coupled CLI flag');
  assert.ok(trainSrc.includes('--neutral-albedo'), 'Missing --neutral-albedo CLI flag');
  assert.ok(trainSrc.includes('--no-devig'), 'Missing --no-devig CLI flag');
  assert.ok(trainSrc.includes('--g0-res') && trainSrc.includes('--g1-res'), 'Missing --g0-res / --g1-res CLI flags');
  assert.ok(genSrc.includes('SKIN_PRESETS'), 'Missing SKIN_PRESETS in s6k-gen-skin.py');

  if (!PY_ANY) {
    t.skip('No Python 3 interpreter found in environment');
    return;
  }
  const pyc = spawnSync(PY_ANY, ['-m', 'py_compile', TRAIN_SCRIPT, GEN_SCRIPT], { encoding: 'utf8', cwd: ROOT });
  assert.equal(pyc.status, 0, `py_compile failed:\n${pyc.stderr || pyc.stdout}`);
});

test('2. Lossless 16-bit grayscale AND 16-bit RGB PNG loading (< 1e-5 error, zero 8-bit truncation)', (t) => {
  if (!PY_TORCH) {
    t.skip('PyTorch/SciPy venv not available (set S6K_PYTHON to run runtime trainer tests)');
    return;
  }

  const out = runPyJson(PY_TORCH, `
import importlib.util, json, os, tempfile
import numpy as np

spec_t = importlib.util.spec_from_file_location("s6k_ntc", r"${TRAIN_SCRIPT.replace(/\\/g, '\\\\')}")
ntc = importlib.util.module_from_spec(spec_t)
spec_t.loader.exec_module(ntc)

spec_g = importlib.util.spec_from_file_location("s6k_gen", r"${GEN_SCRIPT.replace(/\\/g, '\\\\')}")
gen = importlib.util.module_from_spec(spec_g)
spec_g.loader.exec_module(gen)

# Values specifically chosen between 8-bit quantization levels (e.g., 32769, 32801, 12345, 54321)
rng = np.random.default_rng(1234)
u16_gray = rng.integers(0, 65536, size=(32, 32), dtype=np.uint16)
u16_gray[0, 0] = 32768
u16_gray[0, 1] = 32769
u16_gray[0, 2] = 32801

u16_rgb = rng.integers(0, 65536, size=(32, 32, 3), dtype=np.uint16)
u16_rgb[0, 0] = [32768, 32769, 65535]
u16_rgb[0, 1] = [12345, 54321, 1]
u16_rgb[0, 2] = [32801, 32735, 65500]

with tempfile.TemporaryDirectory() as td:
    p_gr_cv = os.path.join(td, "gr_cv.png")
    p_rgb_cv = os.path.join(td, "rgb_cv.png")
    p_gr_std = os.path.join(td, "gr_std.png")
    p_rgb_std = os.path.join(td, "rgb_std.png")

    gen.save_png16(p_gr_cv, u16_gray.astype(np.float64) / 65535.0)
    gen.save_png16(p_rgb_cv, u16_rgb.astype(np.float64) / 65535.0)
    gen.write_png16_stdlib(p_gr_std, u16_gray)
    gen.write_png16_stdlib(p_rgb_std, u16_rgb)

    ref_gr = u16_gray.astype(np.float32) / 65535.0
    ref_rgb = u16_rgb.astype(np.float32) / 65535.0

    # Test full read_image_f32_chw loader on both cv2-written and stdlib-written 16-bit PNGs
    t_gr = ntc.read_image_f32_chw(p_gr_cv, gray=True)[0].numpy()
    t_rgb = ntc.read_image_f32_chw(p_rgb_cv, gray=False).permute(1, 2, 0).numpy()
    # Test pure-stdlib PNG16 decoder directly on both cv2-written (Paeth/filtered) and stdlib-written PNGs
    s_gr_cv = ntc.read_png16_stdlib(p_gr_cv)[:, :, 0].astype(np.float32) / 65535.0
    s_rgb_cv = ntc.read_png16_stdlib(p_rgb_cv).astype(np.float32) / 65535.0
    s_gr_std = ntc.read_png16_stdlib(p_gr_std)[:, :, 0].astype(np.float32) / 65535.0
    s_rgb_std = ntc.read_png16_stdlib(p_rgb_std).astype(np.float32) / 65535.0

    # Verify 8-bit truncation WOULD have failed (> 1e-3 error)
    u8_trunc_err = float(np.max(np.abs(np.round(ref_rgb * 255.0) / 255.0 - ref_rgb)))

    print(json.dumps({
        "errGray": float(np.max(np.abs(t_gr - ref_gr))),
        "errRgb": float(np.max(np.abs(t_rgb - ref_rgb))),
        "errStdlibGrayCv": float(np.max(np.abs(s_gr_cv - ref_gr))),
        "errStdlibRgbCv": float(np.max(np.abs(s_rgb_cv - ref_rgb))),
        "errStdlibGray": float(np.max(np.abs(s_gr_std - ref_gr))),
        "errStdlibRgb": float(np.max(np.abs(s_rgb_std - ref_rgb))),
        "u8TruncErr": u8_trunc_err,
    }))
`);

  assert.ok(out.u8TruncErr > 1.5e-3, `Expected synthetic test values to expose 8-bit error, got ${out.u8TruncErr}`);
  assert.ok(out.errGray < 1e-5, `16-bit grayscale load error ${out.errGray} >= 1e-5`);
  assert.ok(out.errRgb < 1e-5, `16-bit RGB load error ${out.errRgb} >= 1e-5`);
  assert.ok(out.errStdlibGrayCv < 1e-5, `stdlib PNG16 gray (cv2-filtered) error ${out.errStdlibGrayCv} >= 1e-5`);
  assert.ok(out.errStdlibRgbCv < 1e-5, `stdlib PNG16 RGB (cv2-filtered) error ${out.errStdlibRgbCv} >= 1e-5`);
  assert.ok(out.errStdlibGray < 1e-5, `stdlib PNG16 gray error ${out.errStdlibGray} >= 1e-5`);
  assert.ok(out.errStdlibRgb < 1e-5, `stdlib PNG16 RGB error ${out.errStdlibRgb} >= 1e-5`);
});

test('3. Explicit 16-bit height loads directly in load_full_pbr_v6 (no Poisson overwrite) and falls back cleanly when omitted', (t) => {
  if (!PY_TORCH) {
    t.skip('PyTorch/SciPy venv not available (set S6K_PYTHON to run runtime trainer tests)');
    return;
  }

  const out = runPyJson(PY_TORCH, `
import importlib.util, json, os, tempfile
import numpy as np
import torch

spec_t = importlib.util.spec_from_file_location("s6k_ntc", r"${TRAIN_SCRIPT.replace(/\\/g, '\\\\')}")
ntc = importlib.util.module_from_spec(spec_t)
spec_t.loader.exec_module(ntc)

spec_g = importlib.util.spec_from_file_location("s6k_gen", r"${GEN_SCRIPT.replace(/\\/g, '\\\\')}")
gen = importlib.util.module_from_spec(spec_g)
spec_g.loader.exec_module(gen)

N = 256
yy, xx = np.meshgrid(np.linspace(0.0, 1.0, N, endpoint=False), np.linspace(0.0, 1.0, N, endpoint=False), indexing="ij")
# Flat neutral normal (Poisson height would be flat ~0.5!) vs explicit authored stepped-wave height [0.15..0.85]!
albedo = np.full((N, N, 3), 0.5, dtype=np.float32)
normal = np.zeros((N, N, 3), dtype=np.float32)
normal[..., 0] = 0.5
normal[..., 1] = 0.5
normal[..., 2] = 1.0
ao = np.full((N, N), 0.9, dtype=np.float32)
rgh = np.full((N, N), 0.48, dtype=np.float32)
arm = np.stack([ao, rgh, np.zeros_like(ao)], axis=-1)
authored_h = (0.5 + 0.35 * np.sin(2.0 * np.pi * 3.0 * xx) * np.cos(2.0 * np.pi * 2.0 * yy)).astype(np.float32)

with tempfile.TemporaryDirectory() as td:
    gen.save_png16(os.path.join(td, "albedo.png"), albedo)
    gen.save_png16(os.path.join(td, "normal.png"), normal)
    gen.save_png16(os.path.join(td, "arm.png"), arm)
    gen.save_png16(os.path.join(td, "height.png"), authored_h)

    meta_with_h = {
        "id": "explicit_h_test",
        "borderMode": "wrap",
        "deVignette": False,
        "files": {
            "diff": {"name": "albedo.png"},
            "nor": {"name": "normal.png"},
            "arm": {"name": "arm.png"},
            "height": {"name": "height.png"},
        },
    }
    meta_no_h = {
        "id": "fallback_h_test",
        "borderMode": "wrap",
        "deVignette": False,
        "files": {
            "diff": {"name": "albedo.png"},
            "nor": {"name": "normal.png"},
            "arm": {"name": "arm.png"},
        },
    }
    dev = "cpu"
    f4_w, _, f1_w, info_w = ntc.load_full_pbr_v6(meta_with_h, td, dev, de_vignette=False, micro_coupled=True)
    f4_n, _, f1_n, info_n = ntc.load_full_pbr_v6(meta_no_h, td, dev, de_vignette=False, micro_coupled=False)

    # Compare loaded height against authored_h downsampled/upsampled to 1024^2
    h_loaded = f1_w[0, 7].float().cpu().numpy()
    h_ref_1k = torch.nn.functional.interpolate(
        torch.from_numpy(authored_h)[None, None], size=(1024, 1024), mode="bilinear", align_corners=False
    )[0, 0].numpy()
    mae_explicit = float(np.mean(np.abs(h_loaded - h_ref_1k)))
    std_explicit = float(np.std(h_loaded))
    std_fallback = float(np.std(f1_n[0, 7].float().cpu().numpy()))

    print(json.dumps({
        "explicitFlagWithH": bool(info_w["explicitHeight"]),
        "explicitFlagNoH": bool(info_n["explicitHeight"]),
        "maeExplicit": mae_explicit,
        "stdExplicit": std_explicit,
        "stdFallback": std_fallback,
    }))
`);

  assert.equal(out.explicitFlagWithH, true, 'explicitHeight must be true when files.height is supplied');
  assert.equal(out.explicitFlagNoH, false, 'explicitHeight must be false when files.height is absent');
  assert.ok(out.maeExplicit < 2e-3, `Loaded explicit height diverged from authored map (MAE=${out.maeExplicit})`);
  assert.ok(out.stdExplicit > 0.15, `Loaded explicit height lost variance (std=${out.stdExplicit})`);
  assert.ok(out.stdFallback < 1e-3, `Flat-normal Poisson fallback should be near-flat, got std=${out.stdFallback}`);
});

test('4. Height-only perturbation affects EVERY MicroChannelPolicy loss branch (8/8 Sharp-4K, std 4K, fallback, detailGate4k, Stage-2 z8)', (t) => {
  if (!PY_TORCH) {
    t.skip('PyTorch/SciPy venv not available (set S6K_PYTHON to run runtime trainer tests)');
    return;
  }

  const out = runPyJson(PY_TORCH, `
import importlib.util, json
import torch

spec_t = importlib.util.spec_from_file_location("s6k_ntc", r"${TRAIN_SCRIPT.replace(/\\/g, '\\\\')}")
ntc = importlib.util.module_from_spec(spec_t)
spec_t.loader.exec_module(ntc)

torch.manual_seed(42)
dev = "cpu"
B, H, W = 1, 64, 64

out_mean = [0.5, 0.0, 0.0, 0.48, 0.0, 0.0, 0.88, 0.72]
out_std  = [0.04, 0.02, 0.02, 0.08, 0.08, 0.08, 0.12, 0.14]
model = ntc.NtcBlueprintModelV6(
    w0_dim=16, h0_dim=16, bits0=6, w1_dim=32, h1_dim=32, bits1=3,
    out_mean=out_mean, out_std=out_std, channel_mask=0, ext_mean=[], ext_std=[],
    border_clamp=False, device=dev,
)
meta_info = {
    "channelMask": 0,
    "slots": ntc.s6k_v5.resolve_channel_slots(0),
    "borderClamp": False,
    "alphaCutoff": 0.5,
    "alphaSlope": 2.5,
    "alphaCoverage0": 1.0,
    "emissiveIntensity": 1.0,
    "emissiveRamp": [0.0] * 9,
    "hasOpa": False,
    "hasEmi": False,
}
full_m_v = torch.tensor(out_mean, dtype=torch.float32, device=dev).view(1, 8, 1, 1)
full_s_v = torch.tensor(out_std, dtype=torch.float32, device=dev).view(1, 8, 1, 1)

# Construct clean reference PBR tensor and identical predicted state x_base, then perturb ONLY ch 7 (Height)!
yy = torch.linspace(0, 6.28318, H, device=dev).view(1, 1, H, 1).expand(1, 1, H, W)
xx = torch.linspace(0, 6.28318, W, device=dev).view(1, 1, 1, W).expand(1, 1, H, W)
r_raw = torch.zeros((B, 8, H, W), device=dev, dtype=torch.float32)
r_raw[:, 0:1] = 0.5 + 0.03 * torch.sin(xx * 3.0) * torch.cos(yy * 3.0)
r_raw[:, 3:4] = 0.48 + 0.06 * torch.sin(xx * 2.0)
r_raw[:, 4:5] = 0.05 * torch.cos(xx * 3.0)
r_raw[:, 5:6] = 0.05 * torch.sin(yy * 3.0)
r_raw[:, 6:7] = 0.85 - 0.10 * (torch.sin(xx * 3.0) ** 2)
r_raw[:, 7:8] = 0.72 - 0.14 * (torch.sin(xx * 3.0) ** 2)
r_nrm = (r_raw - full_m_v) / full_s_v

x_base = torch.zeros((B, 16, H, W), device=dev, dtype=torch.float32)
x_base[:, :8] = r_nrm
x_pert = x_base.clone()
# High-frequency height-only perturbation (strictly ch 7!)
h_bump = 0.65 * torch.sin(xx * 7.0) * torch.cos(yy * 7.0)
x_pert[:, 7:8] = x_pert[:, 7:8] + h_bump

pol = ntc.MicroChannelPolicy(micro_coupled=True, neutral_albedo=True)
pol_legacy = ntc.MicroChannelPolicy(micro_coupled=False, neutral_albedo=False)
la = ntc.s6k_v5.FIB_LIGHTS_8[0]
lb = ntc.s6k_v5.FIB_LIGHTS_8[2]

def delta(fn):
    return float(abs(fn(x_pert).item() - fn(x_base).item()))

d_align = delta(lambda x: ntc.aligned_pbr_loss_v6(x, r_raw, r_nrm, model, meta_info, None, la, lb, run_vgg=False, run_ssim=True, policy=pol))
d_sharp_crop = delta(lambda x: ntc.compute_sharp4k_crop_loss(x, r_raw, r_nrm, model, full_m_v, full_s_v, g_tgt=None, hf_w4=2.6, run_ssim=True, policy=pol))
d_sharp_phase = delta(lambda x: ntc.compute_phase4k_loss(x, r_raw, r_nrm, model, full_m_v, full_s_v, policy=pol, branch="sharp_phase"))
d_std_phase = delta(lambda x: ntc.compute_phase4k_loss(x, r_raw, r_nrm, model, full_m_v, full_s_v, policy=pol, branch="std_4k_phase"))
d_std_crop = delta(lambda x: ntc.compute_std4k_crop_loss(x, r_raw, model, full_m_v, full_s_v, hf_boost=1.4, run_ssim=True, policy=pol))
d_fb_sharp = delta(lambda x: ntc.compute_cap_fallback_loss("sharp_4k", x, r_raw, r_nrm, model, full_m_v, full_s_v, policy=pol))
d_fb_phase = delta(lambda x: ntc.compute_cap_fallback_loss("phase_4k", x, r_raw, r_nrm, model, full_m_v, full_s_v, policy=pol))

# Stage-2 z8 vs legacy z7 (height-only perturbation must move z8 and NOT move legacy z7!)
torch.manual_seed(99)
s2_pol_base = ntc.compute_stage2_rdp_4k_loss(x_base, x_base, r_raw, model, meta_info, None, la, run_vgg=False, policy=pol).item()
torch.manual_seed(99)
s2_pol_pert = ntc.compute_stage2_rdp_4k_loss(x_pert, x_base, r_raw, model, meta_info, None, la, run_vgg=False, policy=pol).item()
torch.manual_seed(99)
s2_leg_base = ntc.compute_stage2_rdp_4k_loss(x_base, x_base, r_raw, model, meta_info, None, la, run_vgg=False, policy=pol_legacy).item()
torch.manual_seed(99)
s2_leg_pert = ntc.compute_stage2_rdp_4k_loss(x_pert, x_base, r_raw, model, meta_info, None, la, run_vgg=False, policy=pol_legacy).item()

# detailGate4k height-only & AO-only sensitivity
flat8 = torch.full((1, 8, 128, 128), 0.5, device=dev, dtype=torch.float32)
chk = ((torch.arange(128, device=dev).view(1, 1, 128, 1) + torch.arange(128, device=dev).view(1, 1, 1, 128)) & 1).float() * 0.25
flat8_h = flat8.clone(); flat8_h[:, 7:8] = flat8_h[:, 7:8] + chk
flat8_ao = flat8.clone(); flat8_ao[:, 6:7] = flat8_ao[:, 6:7] + chk

g_mc_flat = ntc.compute_detail_gate_4k(flat8, micro_coupled=True).mean().item()
g_mc_h = ntc.compute_detail_gate_4k(flat8_h, micro_coupled=True).mean().item()
g_mc_ao = ntc.compute_detail_gate_4k(flat8_ao, micro_coupled=True).mean().item()
g_leg_h = ntc.compute_detail_gate_4k(flat8_h, micro_coupled=False).mean().item()

# Check sharp_phase and std_crop height gradient gain vs legacy
d_sharp_phase_leg = delta(lambda x: ntc.compute_phase4k_loss(x, r_raw, r_nrm, model, full_m_v, full_s_v, policy=pol_legacy, branch="sharp_phase"))
d_std_crop_leg = delta(lambda x: ntc.compute_std4k_crop_loss(x, r_raw, model, full_m_v, full_s_v, hf_boost=1.4, run_ssim=True, policy=pol_legacy))

print(json.dumps({
    "align": d_align,
    "sharpCrop": d_sharp_crop,
    "sharpPhase": d_sharp_phase,
    "sharpPhaseLegacy": d_sharp_phase_leg,
    "stdPhase": d_std_phase,
    "stdCrop": d_std_crop,
    "stdCropLegacy": d_std_crop_leg,
    "fallbackSharp": d_fb_sharp,
    "fallbackPhase": d_fb_phase,
    "stage2Micro": abs(s2_pol_pert - s2_pol_base),
    "stage2Legacy": abs(s2_leg_pert - s2_leg_base),
    "gateMicroFlat": g_mc_flat,
    "gateMicroHeight": g_mc_h,
    "gateMicroAo": g_mc_ao,
    "gateLegacyHeight": g_leg_h,
}))
`);

  for (const key of ['align', 'sharpCrop', 'sharpPhase', 'stdPhase', 'fallbackSharp', 'fallbackPhase']) {
    assert.ok(out[key] > 0.05, `Branch '${key}' height-only perturbation delta too small: ${out[key]}`);
  }
  assert.ok(out.stdCrop > 0.015, `Branch 'stdCrop' height-only perturbation delta too small: ${out.stdCrop}`);
  assert.ok(out.stdCropLegacy < 1e-6, `Legacy 'stdCrop' should ignore height, got ${out.stdCropLegacy}`);
  assert.ok(out.stage2Micro > 0.01, `Branch 'stage2Micro' height-only perturbation delta too small: ${out.stage2Micro}`);
  assert.ok(out.sharpPhase > out.sharpPhaseLegacy * 10.0, `Expected MicroChannelPolicy sharp_phase height weight >> legacy (${out.sharpPhase} vs ${out.sharpPhaseLegacy})`);
  assert.ok(out.stage2Legacy < 1e-6, `Legacy Stage-2 z7 should ignore height, got ${out.stage2Legacy}`);
  assert.ok(out.gateMicroFlat < 1e-5, `Flat micro_coupled detailGate4k should be ~0, got ${out.gateMicroFlat}`);
  assert.ok(out.gateMicroHeight > 0.5, `micro_coupled detailGate4k must activate on height-only micro-detail (${out.gateMicroHeight})`);
  assert.ok(out.gateMicroAo > 0.5, `micro_coupled detailGate4k must activate on AO-only micro-detail (${out.gateMicroAo})`);
  assert.ok(out.gateLegacyHeight < 1e-5, `Legacy detailGate4k ignores height (${out.gateLegacyHeight})`);
});

test('5. tools/s6k-gen-skin.py emits 16-bit T^2-periodic OpenGL skin dataset passing core source invariants', (t) => {
  if (!PY_TORCH) {
    t.skip('PyTorch/SciPy venv not available (set S6K_PYTHON to run generator smoke test)');
    return;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 's6k-gen-skin-test-'));
  try {
    const res = spawnSync(
      PY_TORCH,
      [GEN_SCRIPT, '--preset', 'skin_fine_young', '--tile-mm', '20.0', '--size', '512', '--seed', '6701', '--device', 'cpu', '--out-dir', tmpDir],
      { encoding: 'utf8', cwd: ROOT, maxBuffer: 8 * 1024 * 1024 },
    );
    assert.equal(res.status, 0, `s6k-gen-skin.py failed:\n${res.stdout}\n${res.stderr}`);

    for (const f of ['albedo.png', 'normal.png', 'roughness.png', 'ao.png', 'height.png', 'arm.png', 'masks.npz', 'masks.png', 'meta.json', 'manifest.json']) {
      assert.ok(existsSync(path.join(tmpDir, f)), `Missing expected output file: ${f}`);
    }

    const meta = JSON.parse(readFileSync(path.join(tmpDir, 'meta.json'), 'utf8'));
    assert.equal(meta.id, 'skin_fine_young');
    assert.equal(meta.license, 'MIT');
    assert.equal(meta.normalConvention, 'opengl');
    assert.equal(meta.physicalTileMm, 20.0);
    assert.ok(meta.recommendedNormalRange >= 0.25 && meta.recommendedNormalRange <= 1.0, `Unexpected recommendedNormalRange: ${meta.recommendedNormalRange}`);

    const st = meta.sourceStats;
    assert.ok(st.normalClipPctAtNormalRange < 0.25, `Auto normalRange clipped too many pixels: ${st.normalClipPctAtNormalRange}%`);
    // OpenGL normal sign verification (nx = -dH/du, ny = +dH/dv)
    assert.ok(st.corrNxNegDhDu > 0.90, `OpenGL corr(Nx, -dH/du) too low: ${st.corrNxNegDhDu}`);
    assert.ok(st.corrNyPosDhDv > 0.90, `OpenGL corr(Ny, +dH/dv) too low: ${st.corrNyPosDhDv}`);
    // Physical coupling
    assert.ok(st.corrHeightPoreAo >= 0.72, `corr(H, PoreAO) below 0.72: ${st.corrHeightPoreAo}`);
    assert.ok(st.corrPoreAoRoughness <= -0.45, `corr(PoreAO, Roughness) above -0.45: ${st.corrPoreAoRoughness}`);
    // Anti-orange-peel plateaus & neutral albedo
    assert.ok(st.plateauRmsTiltDeg <= 2.5, `Plateau RMS tilt too high: ${st.plateauRmsTiltDeg}`);
    assert.ok(st.sulcusAreaPct >= 10.0 && st.sulcusAreaPct <= 30.0, `Sulcus area % out of bounds: ${st.sulcusAreaPct}`);
    assert.ok(st.poreAreaPct >= 1.5 && st.poreAreaPct <= 6.5, `Pore area % out of bounds: ${st.poreAreaPct}`);
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(st.albedoMeanSrgb[c] - 0.5) <= 0.002, `Albedo ch ${c} mean drift: ${st.albedoMeanSrgb[c]}`);
    }
    assert.ok(Math.abs(st.albedoMeanCo) <= 0.001, `Mean Co drift: ${st.albedoMeanCo}`);
    assert.ok(Math.abs(st.albedoMeanCg) <= 0.001, `Mean Cg drift: ${st.albedoMeanCg}`);
    assert.ok(st.microLumaP99MinusP01 >= 0.08 && st.microLumaP99MinusP01 <= 0.16, `MicroLuma span out of [0.08, 0.16]: ${st.microLumaP99MinusP01}`);
    assert.ok(st.microLumaLowFreqBelow025CycMmRatio < 0.02, `Low-freq MicroLuma blotch energy too high: ${st.microLumaLowFreqBelow025CycMmRatio}`);
    assert.ok(st.maxOffOriginAutocorr < 0.07, `Autocorrelation too high: ${st.maxOffOriginAutocorr}`);

    // Verify PNG IHDR bit depth === 16 on all 6 PBR PNGs
    for (const f of ['albedo.png', 'normal.png', 'roughness.png', 'ao.png', 'height.png', 'arm.png']) {
      const buf = readFileSync(path.join(tmpDir, f));
      assert.equal(buf.readUInt8(24), 16, `${f} must be 16-bit PNG, got ${buf.readUInt8(24)}-bit`);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('6. tools/s6k-gen-skin.py Phase-2 anatomical skin zones (sebaceous_tzone, anisotropic_crease, vermilion_lip, palm_knuckle)', (t) => {
  if (!PY_TORCH) {
    t.skip('PyTorch/SciPy venv not available (set S6K_PYTHON to run Phase-2 skin zone tests)');
    return;
  }

  const zones = [
    { id: 'skin_sebaceous_tzone', zone: 'sebaceous_tzone', seed: '6702' },
    { id: 'skin_anisotropic_crease', zone: 'anisotropic_crease', seed: '6703' },
    { id: 'skin_vermilion_lip', zone: 'vermilion_lip', seed: '6704' },
    { id: 'skin_palm_knuckle', zone: 'palm_knuckle', seed: '6705' },
  ];

  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 's6k-gen-skin-p2-'));
  try {
    for (const z of zones) {
      const outDir = path.join(tmpRoot, z.id);
      const res = spawnSync(
        PY_TORCH,
        [GEN_SCRIPT, '--preset', z.id, '--tile-mm', '20.0', '--size', '512', '--seed', z.seed, '--device', 'cpu', '--out-dir', outDir],
        { encoding: 'utf8', cwd: ROOT, maxBuffer: 8 * 1024 * 1024 },
      );
      assert.equal(res.status, 0, `s6k-gen-skin.py failed for ${z.id}:\n${res.stdout}\n${res.stderr}`);

      for (const f of ['albedo.png', 'normal.png', 'roughness.png', 'ao.png', 'height.png', 'arm.png', 'masks.npz', 'masks.png', 'meta.json', 'manifest.json']) {
        assert.ok(existsSync(path.join(outDir, f)), `${z.id}: missing ${f}`);
      }
      for (const f of ['albedo.png', 'normal.png', 'roughness.png', 'ao.png', 'height.png', 'arm.png']) {
        const buf = readFileSync(path.join(outDir, f));
        assert.equal(buf.readUInt8(24), 16, `${z.id}/${f} must be 16-bit PNG, got ${buf.readUInt8(24)}-bit`);
      }

      const meta = JSON.parse(readFileSync(path.join(outDir, 'meta.json'), 'utf8'));
      assert.equal(meta.id, z.id);
      assert.equal(meta.zone, z.zone);
      assert.equal(meta.license, 'MIT');
      assert.equal(meta.normalConvention, 'opengl');
      assert.equal(meta.physicalTileMm, 20.0);
      assert.ok(meta.recommendedNormalRange >= 0.25 && meta.recommendedNormalRange <= 1.0, `${z.id}: bad recommendedNormalRange=${meta.recommendedNormalRange}`);

      const st = meta.sourceStats;
      // Universal OpenGL normal coupling & 0.500 neutral recolorability
      assert.ok(st.corrNxNegDhDu > 0.90, `${z.id}: corrNxNegDhDu=${st.corrNxNegDhDu}`);
      assert.ok(st.corrNyPosDhDv > 0.90, `${z.id}: corrNyPosDhDv=${st.corrNyPosDhDv}`);
      assert.ok(st.corrHeightPoreAo >= 0.72, `${z.id}: corrHeightPoreAo=${st.corrHeightPoreAo}`);
      for (let c = 0; c < 3; c++) {
        assert.ok(Math.abs(st.albedoMeanSrgb[c] - 0.5) <= 0.002, `${z.id}: albedo ch ${c} mean=${st.albedoMeanSrgb[c]}`);
      }
      assert.ok(Math.abs(st.albedoMeanCo) <= 0.0015, `${z.id}: meanCo=${st.albedoMeanCo}`);
      assert.ok(Math.abs(st.albedoMeanCg) <= 0.0015, `${z.id}: meanCg=${st.albedoMeanCg}`);
      assert.ok(st.microLumaLowFreqBelow025CycMmRatio < 0.02, `${z.id}: LF blotch=${st.microLumaLowFreqBelow025CycMmRatio}`);
      assert.ok(st.maxOffOriginAutocorr < 0.07, `${z.id}: autocorr=${st.maxOffOriginAutocorr}`);

      // Zone-specific anatomical invariants
      if (z.id === 'skin_sebaceous_tzone') {
        assert.ok(meta.poreCount >= 300, `sebaceous_tzone poreCount=${meta.poreCount}`);
        assert.ok(st.collarAreaPct >= 1.5, `sebaceous_tzone collarAreaPct=${st.collarAreaPct}`);
        assert.ok(st.collarRoughMean >= 0.25 && st.collarRoughMean <= 0.40, `sebaceous_tzone glossy collarRgh=${st.collarRoughMean}`);
        assert.ok(st.throatRoughMean >= 0.58, `sebaceous_tzone matte throatRgh=${st.throatRoughMean}`);
        assert.ok(st.collarRoughContrast >= 0.20, `sebaceous_tzone collarRoughContrast=${st.collarRoughContrast}`);
        // Confirm explicit 'collar' mask array exists inside masks.npz
        const npzInfo = runPyJson(PY_TORCH, `
import json, numpy as np
z = np.load(r"${path.join(outDir, 'masks.npz').replace(/\\/g, '\\\\')}")
print(json.dumps({"keys": sorted(list(z.keys())), "collarSum": int(z["collar"].sum())}))
`);
        assert.ok(npzInfo.keys.includes('collar'), `masks.npz missing collar key: ${npzInfo.keys}`);
        assert.ok(npzInfo.collarSum > 1000, `collar mask empty: ${npzInfo.collarSum}`);
      } else if (z.id === 'skin_anisotropic_crease') {
        assert.equal(st.fftDominantGrooveAxis, 'horizontal', `anisotropic_crease must align along +U, got ${st.fftDominantGrooveAxis}`);
        assert.ok(st.fftAnisotropyRatio >= 3.0, `anisotropic_crease fftAnisotropyRatio=${st.fftAnisotropyRatio}`);
        assert.ok(st.poreAreaPct <= 3.0, `anisotropic_crease poreAreaPct=${st.poreAreaPct}`);
        assert.ok(st.plateauRoughMean >= 0.42 && st.plateauRoughMean <= 0.55, `anisotropic_crease plateauRoughMean=${st.plateauRoughMean}`);
      } else if (z.id === 'skin_vermilion_lip') {
        assert.equal(meta.poreCount, 0, `vermilion_lip must have ZERO follicular pores, got ${meta.poreCount}`);
        assert.equal(st.poreAreaPct, 0, `vermilion_lip poreAreaPct must be 0, got ${st.poreAreaPct}`);
        assert.equal(st.fftDominantGrooveAxis, 'vertical', `vermilion_lip must have vertical labial sulci, got ${st.fftDominantGrooveAxis}`);
        assert.ok(st.fftAnisotropyRatio >= 2.5, `vermilion_lip fftAnisotropyRatio=${st.fftAnisotropyRatio}`);
        assert.ok(st.plateauRoughMean >= 0.25 && st.plateauRoughMean <= 0.40, `vermilion_lip hydrated plateauRoughMean=${st.plateauRoughMean}`);
      } else if (z.id === 'skin_palm_knuckle') {
        assert.equal(st.fftDominantGrooveAxis, 'horizontal', `palm_knuckle flexion folds must be horizontal, got ${st.fftDominantGrooveAxis}`);
        assert.ok(st.sulcusAreaPct >= 15.0 && st.sulcusAreaPct <= 45.0, `palm_knuckle sulcusAreaPct=${st.sulcusAreaPct}`);
        assert.ok(st.plateauRoughMean >= 0.48 && st.plateauRoughMean <= 0.64, `palm_knuckle dry satin plateauRoughMean=${st.plateauRoughMean}`);
        assert.ok(st.corrPoreAoRoughness <= -0.50, `palm_knuckle corr(AO,Rgh)=${st.corrPoreAoRoughness}`);
      }
    }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
