import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function findPythonExecutable() {
  const candidates = [
    process.env.S6K_PYTHON,
    process.env.PYTHON,
    process.platform === 'win32' ? 'python' : 'python3',
    process.platform === 'win32' ? 'python3' : 'python',
  ].filter(Boolean);

  for (const exe of candidates) {
    const probe = spawnSync(exe, ['-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' });
    if (probe.status === 0 && probe.stdout.trim() === '3') return exe;
  }
  throw new Error(`No Python 3 interpreter found (tried: ${candidates.join(', ')})`);
}

const PY_EXE = findPythonExecutable();

function runPyJson(code) {
  const res = spawnSync(PY_EXE, ['-c', code], { encoding: 'utf8', cwd: ROOT });
  assert.equal(res.status, 0, `Python snippet failed:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
  return JSON.parse(res.stdout.trim());
}

test('1. s6k_png_utils.read_png16_stdlib decodes all 4 color types & all 5 PNG filters bit-exactly (stdlib + NumPy)', () => {
  const out = runPyJson(`
import json, os, struct, sys, tempfile, zlib
sys.path.insert(0, os.path.join(os.getcwd(), "tools"))
import s6k_png_utils as pngu

def png_chunk(ctype, payload):
    crc = zlib.crc32(ctype + payload) & 0xFFFFFFFF
    return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", crc)

def paeth(a, b, c):
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    return a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)

def encode_png(width, height, bit_depth, color_type, rows_bytes, filter_types):
    ch_map = {0: 1, 2: 3, 4: 2, 6: 4}
    bpp = ch_map[color_type] * (2 if bit_depth == 16 else 1)
    stride = width * bpp
    raw = bytearray()
    prev = bytes(stride)
    for y in range(height):
        cur = rows_bytes[y]
        ft = filter_types[y % len(filter_types)]
        raw.append(ft)
        if ft == 0:
            raw.extend(cur)
        elif ft == 1:
            for x in range(stride):
                left = cur[x - bpp] if x >= bpp else 0
                raw.append((cur[x] - left) & 0xFF)
        elif ft == 2:
            for x in range(stride):
                raw.append((cur[x] - prev[x]) & 0xFF)
        elif ft == 3:
            for x in range(stride):
                left = cur[x - bpp] if x >= bpp else 0
                raw.append((cur[x] - ((left + prev[x]) >> 1)) & 0xFF)
        elif ft == 4:
            for x in range(stride):
                a = cur[x - bpp] if x >= bpp else 0
                b = prev[x]
                c = prev[x - bpp] if x >= bpp else 0
                raw.append((cur[x] - paeth(a, b, c)) & 0xFF)
        prev = cur
    ihdr = struct.pack(">IIBBBBB", width, height, bit_depth, color_type, 0, 0, 0)
    return b"\\x89PNG\\r\\n\\x1a\\n" + png_chunk(b"IHDR", ihdr) + png_chunk(b"IDAT", zlib.compress(bytes(raw))) + png_chunk(b"IEND", b"")

ch_map = {0: 1, 2: 3, 4: 2, 6: 4}
w, h = 9, 7
has_np = pngu.np is not None
checked = 0
with tempfile.TemporaryDirectory() as td:
    # Fast 8-bit reject check
    p8 = os.path.join(td, "rgb8.png")
    with open(p8, "wb") as f:
        f.write(encode_png(4, 4, 8, 2, [bytes(12) for _ in range(4)], [0]))
    assert pngu.read_png16_stdlib(p8) is None, "8-bit PNG must return None"

    for ctype, nch in ch_map.items():
        # Deterministic edge-wrapping 16-bit pixel grid
        expected = []
        rows_bytes = []
        for y in range(h):
            row_vals = []
            row_b = bytearray()
            for x in range(w):
                px = []
                for c in range(nch):
                    v = ((y * 7919 + x * 4093 + c * 16381 + ((x + y) % 5) * 255) & 0xFFFF)
                    if x == 0 and y == 0 and c == 0:
                        v = 0
                    elif x == w - 1 and y == h - 1 and c == nch - 1:
                        v = 65535
                    elif x == 1 and y == 0 and c == 0:
                        v = 0x00FF
                    elif x == 2 and y == 0 and c == 0:
                        v = 0x0100
                    px.append(v)
                    row_b.extend(struct.pack(">H", v))
                row_vals.append(px)
            expected.append(row_vals)
            rows_bytes.append(bytes(row_b))

        for filt_set in ([0], [1], [2], [3], [4], [0, 1, 2, 3, 4]):
            p = os.path.join(td, f"c{ctype}_f{''.join(map(str, filt_set))}.png")
            with open(p, "wb") as f:
                f.write(encode_png(w, h, 16, ctype, rows_bytes, filt_set))

            # 1) Pure-stdlib fallback (forced np=None, matching stdlib-only GitHub Actions CI)
            saved_np = pngu.np
            try:
                pngu.np = None
                dec_stdlib = pngu.read_png16_stdlib(p)
            finally:
                pngu.np = saved_np
            assert dec_stdlib == expected, f"stdlib mismatch for ctype={ctype}, filt={filt_set}"

            # 2) Vectorized NumPy path (when NumPy is installed)
            if has_np:
                dec_np = pngu.read_png16_stdlib(p)
                assert dec_np is not None and str(dec_np.dtype) == "uint16"
                assert tuple(dec_np.shape) == (h, w, nch)
                assert dec_np.tolist() == expected, f"numpy mismatch for ctype={ctype}, filt={filt_set}"
            checked += 1

print(json.dumps({"ok": True, "checkedCases": checked, "hasNumpy": has_np}))
`);
  assert.equal(out.ok, true);
  assert.equal(out.checkedCases, 24);
});

test('2. Trap P-1: AST-extracted read_png16_stdlib in s6k-train-ntc.py stays self-contained with vectorized Filter-1', () => {
  const out = runPyJson(`
import ast, json, os, struct, tempfile, zlib
try:
    import numpy as np
except ImportError:
    np = None

src = open(os.path.join("tools", "s6k-train-ntc.py"), encoding="utf-8").read()
tree = ast.parse(src)
fn_node = next((n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "read_png16_stdlib"), None)
assert fn_node is not None, "Top-level def read_png16_stdlib missing from tools/s6k-train-ntc.py"
fn_src = ast.get_source_segment(src, fn_node)
assert "np.cumsum" in fn_src, "read_png16_stdlib in tools/s6k-train-ntc.py must vectorize Filter-1 via np.cumsum"

ns = {"struct": struct, "zlib": zlib, "np": np}
exec(compile(ast.Module(body=[fn_node], type_ignores=[]), "s6k-train-ntc.py", "exec"), ns)
fn = ns["read_png16_stdlib"]

def png_chunk(ctype, payload):
    crc = zlib.crc32(ctype + payload) & 0xFFFFFFFF
    return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", crc)

# Build a 6x4 RGBA16 PNG using Filter 1 (Sub) on every row to exercise vectorized np.cumsum
w, h, nch = 6, 4, 4
bpp = nch * 2
stride = w * bpp
expected = []
raw = bytearray()
for y in range(h):
    row_vals = []
    cur = bytearray()
    for x in range(w):
        px = [((y * 1021 + x * 4099 + c * 9001) & 0xFFFF) for c in range(nch)]
        row_vals.append(px)
        for v in px:
            cur.extend(struct.pack(">H", v))
    expected.append(row_vals)
    raw.append(1)  # Filter 1 (Sub)
    for x in range(stride):
        left = cur[x - bpp] if x >= bpp else 0
        raw.append((cur[x] - left) & 0xFF)

ihdr = struct.pack(">IIBBBBB", w, h, 16, 6, 0, 0, 0)
png_bytes = b"\\x89PNG\\r\\n\\x1a\\n" + png_chunk(b"IHDR", ihdr) + png_chunk(b"IDAT", zlib.compress(bytes(raw))) + png_chunk(b"IEND", b"")

with tempfile.TemporaryDirectory() as td:
    p = os.path.join(td, "rgba16_sub.png")
    with open(p, "wb") as f:
        f.write(png_bytes)
    if np is not None:
        arr = fn(p)
        assert arr is not None and str(arr.dtype) == "uint16"
        assert tuple(arr.shape) == (h, w, nch)
        assert arr.tolist() == expected
    # Also confirm stdlib fallback path inside isolated namespace when np=None
    ns["np"] = None
    dec_std = fn(p)
    assert dec_std == expected

print(json.dumps({"ok": True, "hasNumpy": np is not None}))
`);
  assert.equal(out.ok, true);
});

test('3. compare_stage1_vs_fine_checkpoints enforces balanced, sharp, and fidelity fallback semantics', () => {
  const out = runPyJson(`
import json, os, sys
sys.path.insert(0, os.path.join(os.getcwd(), "tools"))
from s6k_png_utils import compare_stage1_vs_fine_checkpoints

# Field-report regression scenario (33.26 -> 31.96 dB, 3.73 -> 4.39 deg, FC 0.455 -> 1.021)
m_stage1 = {
    "rgba8AlbedoPsnr4kDb": 33.26,
    "normalAng4kDeg": 3.73,
    "roughnessMae4k": 0.0120,
    "fineContrastRatio4k": 0.455,
}
m_fine_reg = {
    "rgba8AlbedoPsnr4kDb": 31.96,
    "normalAng4kDeg": 4.39,
    "roughnessMae4k": 0.0160,
    "fineContrastRatio4k": 1.021,
}

c_bal = compare_stage1_vs_fine_checkpoints(m_stage1, m_fine_reg, mode="balanced")
assert c_bal["selectedCheckpoint"] == "stage2-fine"
assert c_bal["psnrRegressed"] is True
assert c_bal["normalRegressed"] is True
assert c_bal["deltaPsnr4kDb"] == -1.3
assert c_bal["deltaNormalAng4kDeg"] == 0.66
assert c_bal["fineContrastStage1"] == 0.455
assert c_bal["fineContrastFine"] == 1.021

c_sharp = compare_stage1_vs_fine_checkpoints(m_stage1, m_fine_reg, mode="sharp")
assert c_sharp["selectedCheckpoint"] == "stage2-fine"

c_fid = compare_stage1_vs_fine_checkpoints(m_stage1, m_fine_reg, mode="fidelity")
assert c_fid["selectedCheckpoint"] == "stage1-base"
assert "fidelity fallback" in c_fid["reason"]

# PSNR-only regression (> 0.5 dB drop) triggers fidelity fallback
m_psnr_only = dict(m_stage1, rgba8AlbedoPsnr4kDb=32.70, normalAng4kDeg=3.80, fineContrastRatio4k=0.88)
assert compare_stage1_vs_fine_checkpoints(m_stage1, m_psnr_only, mode="fidelity")["selectedCheckpoint"] == "stage1-base"

# Normal-only regression (> 0.25 deg rise) triggers fidelity fallback
m_nrm_only = dict(m_stage1, rgba8AlbedoPsnr4kDb=33.20, normalAng4kDeg=4.05, fineContrastRatio4k=0.90)
assert compare_stage1_vs_fine_checkpoints(m_stage1, m_nrm_only, mode="fidelity")["selectedCheckpoint"] == "stage1-base"

# Within tolerance (-0.25 dB, +0.15 deg) keeps stage2-fine even under fidelity mode
m_ok = dict(m_stage1, rgba8AlbedoPsnr4kDb=33.01, normalAng4kDeg=3.88, fineContrastRatio4k=0.95)
c_ok = compare_stage1_vs_fine_checkpoints(m_stage1, m_ok, mode="fidelity")
assert c_ok["selectedCheckpoint"] == "stage2-fine"
assert c_ok["psnrRegressed"] is False and c_ok["normalRegressed"] is False

# Exact threshold boundary (-0.50 dB, +0.25 deg) does not trigger fallback (strict >)
m_edge = dict(m_stage1, rgba8AlbedoPsnr4kDb=32.76, normalAng4kDeg=3.98, fineContrastRatio4k=0.91)
assert compare_stage1_vs_fine_checkpoints(m_stage1, m_edge, mode="fidelity")["selectedCheckpoint"] == "stage2-fine"

# Invalid mode raises ValueError
bad_raised = False
try:
    compare_stage1_vs_fine_checkpoints(m_stage1, m_ok, mode="invalid")
except ValueError:
    bad_raised = True
assert bad_raised, "Invalid mode must raise ValueError"

print(json.dumps({"ok": True, "fidSelected": c_fid["selectedCheckpoint"], "okSelected": c_ok["selectedCheckpoint"]}))
`);
  assert.equal(out.ok, true);
  assert.equal(out.fidSelected, 'stage1-base');
  assert.equal(out.okSelected, 'stage2-fine');
});

test('4. compute_exclusive_phase_timings produces strictly exclusive prep/train/encode/audit summing to totalSec', () => {
  const out = runPyJson(`
import json, os, sys
sys.path.insert(0, os.path.join(os.getcwd(), "tools"))
from s6k_png_utils import compute_exclusive_phase_timings

# Standard NTC pipeline: prep=12.5s, train=87.5s, pack=4.25s, audit=6.5s -> total=110.75s
t1 = compute_exclusive_phase_timings(100.0, 112.5, 200.0, 204.25, 210.75)
assert t1 == {"prepSec": 12.5, "trainSec": 87.5, "encodeSec": 4.25, "auditSec": 6.5, "totalSec": 110.75}, t1
assert abs((t1["prepSec"] + t1["trainSec"] + t1["encodeSec"] + t1["auditSec"]) - t1["totalSec"]) < 1e-6

# Pre-pack fidelity checkpoint audit inside train window (extra_audit_sec=6.25)
t2 = compute_exclusive_phase_timings(100.0, 112.5, 206.25, 210.5, 210.5, extra_audit_sec=6.25)
assert t2 == {"prepSec": 12.5, "trainSec": 87.5, "encodeSec": 4.25, "auditSec": 6.25, "totalSec": 110.5}, t2
assert abs((t2["prepSec"] + t2["trainSec"] + t2["encodeSec"] + t2["auditSec"]) - t2["totalSec"]) < 1e-6

# NCA trainer path (t_audit_end omitted -> auditSec=0)
t3 = compute_exclusive_phase_timings(10.0, 13.25, 43.25, 45.75)
assert t3 == {"prepSec": 3.25, "trainSec": 30.0, "encodeSec": 2.5, "auditSec": 0.0, "totalSec": 35.75}, t3
assert abs((t3["prepSec"] + t3["trainSec"] + t3["encodeSec"] + t3["auditSec"]) - t3["totalSec"]) < 1e-6

print(json.dumps({"ok": True}))
`);
  assert.equal(out.ok, true);
});

test('5. Static locks: exclusive timers (NTC+NCA), torchvision-u16 guard (Trap P-2), --fidelity CLI, and bit12/Trap C-1 shaders', () => {
  const ntcSrc = readFileSync(path.join(ROOT, 'tools', 's6k-train-ntc.py'), 'utf8');
  const ncaSrc = readFileSync(path.join(ROOT, 'tools', 's6k-train-nca.py'), 'utf8');
  const bcnBaseSrc = readFileSync(path.join(ROOT, 'shaders', 's6k', 's6k_mip_bcn.slang'), 'utf8');
  const bcnExtSrc = readFileSync(path.join(ROOT, 'shaders', 's6k', 's6k_mip_bcn_ext.slang'), 'utf8');
  const astcSrc = readFileSync(path.join(ROOT, 'shaders', 's6k', 's6k_astc.slang'), 'utf8');

  // Trap T-1: Neither trainer computes cumulative train_sec/encode_sec from shared t0
  for (const [label, src] of [['s6k-train-ntc.py', ntcSrc], ['s6k-train-nca.py', ncaSrc]]) {
    assert.ok(src.includes('compute_exclusive_phase_timings'), `${label} must use compute_exclusive_phase_timings`);
    assert.equal(/train_sec\s*=\s*time\.perf_counter\(\)\s*-\s*t0\b/.test(src), false, `${label} must not compute cumulative train_sec from t0`);
    assert.equal(/encode_sec\s*=\s*time\.perf_counter\(\)\s*-\s*t0\b/.test(src), false, `${label} must not compute cumulative encode_sec from t0`);
    for (const key of ['"prepSec"', '"trainSec"', '"encodeSec"', '"auditSec"', '"totalSec"', '"timings"']) {
      assert.ok(src.includes(key), `${label} must emit ${key}`);
    }
  }

  // Trap P-2: torchvision-u16 strictly gated on torch.uint16 and flows through HWC gray/[:3] normalization
  const tvMatch = ntcSrc.match(/if arr_f32 is None:\s+try:\s+t_raw = tvio\.read_image\(str\(path\), mode=tvio\.ImageReadMode\.UNCHANGED\)([\s\S]*?)u16 = read_png16_stdlib/);
  assert.ok(tvMatch, 'torchvision-u16 block must precede stdlib-png16 fallback in read_image_f32_chw');
  const tvBlock = tvMatch[1];
  assert.ok(tvBlock.includes('torch.uint16'), 'torchvision-u16 must gate on t_raw.dtype == torch.uint16');
  assert.ok(tvBlock.includes('permute(1, 2, 0)'), 'torchvision-u16 must convert CHW to HWC arr_f32');
  assert.equal(/\breturn\b/.test(tvBlock), false, 'torchvision-u16 must NOT early-return before gray/[:3] channel normalization');

  // Deterministic main-thread PNG loader logging + hint + imageReaders metadata + --fidelity CLI
  assert.ok(ntcSrc.includes('[PNG/LOAD]'), 'load_full_pbr_v6 must emit deterministic [PNG/LOAD] summary');
  assert.ok(ntcSrc.includes('opencv-python-headless'), 'load_full_pbr_v6 must emit optional opencv-python-headless hint');
  assert.ok(ntcSrc.includes('"imageReaders": image_readers'), 'load_full_pbr_v6 must populate meta_info["imageReaders"]');
  assert.ok(ntcSrc.includes('"--fidelity"'), 's6k-train-ntc.py must expose --fidelity CLI flag');
  assert.ok(ntcSrc.includes('checkpointComparison'), 's6k-train-ntc.py must emit checkpointComparison');

  // Trap C-1 + Item 4: bit12=4096u routed exclusively via s6k_mip_bcn_ext.slang & s6k_astc.slang; s6k_mip_bcn.slang untouched
  assert.equal(bcnBaseSrc.includes('4096u'), false, 'Trap C-1: s6k_mip_bcn.slang must NOT branch on bit12 (4096u)');
  assert.equal(bcnBaseSrc.includes('tex0ColorAlpha'), false, 'Trap C-1: s6k_mip_bcn.slang must remain untouched');
  assert.ok(bcnExtSrc.includes('bool tex0ColorAlpha = (flags & 4096u) != 0u;'), 's6k_mip_bcn_ext.slang must read bit12=4096u');
  assert.ok(bcnExtSrc.includes('encode_bc7_rot_m5_m4(px0, 0u, w0, c0)'), 's6k_mip_bcn_ext.slang must call rot=0 M5/M4 for tex0ColorAlpha');
  assert.ok(astcSrc.includes('(flags & 4096u) != 0u'), 's6k_astc.slang must OR bit12=4096u into tex0DualA');
});
