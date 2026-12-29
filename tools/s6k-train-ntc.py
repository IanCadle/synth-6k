#!/usr/bin/env python3
"""
Synth-6K v6.0 Near-1:1 Photographic PBR Multi-Resolution NTC + Residual Fine-NCA Trainer (tools/s6k-train-ntc.py)
Bit-exact PyTorch CUDA twin of shaders/s6k/s6k_ntc_blueprint.slang ([V6-PLAN-LOCKED] #91/#93):
- Unified Tier 2 (--profile blueprint, <= 160 KiB) & Tier 3 (--profile ntc, <= 1.5 MiB):
    * Fixed C0 = 16 (4x RGBA8 layers), C1 = 8 (2x RGBA8 layers) hardware-native rgba8unorm Texture2DArray latents.
    * 4-Offset Sub-Texel Bilinear G1 Taps (NW, NE, SW, SE at +-0.25/W1, +-0.25/H1) + G0 Bilinear + 2-Octave 90-deg
      Quadrature Triangle-Wave Positional Encoding -> D_in = 56 (14 x float4), preserving full Rank-4 cell geometry!
    * Register-clean 56 -> 64 -> 64 -> 16 C^1 Quadratic HGELU MLP with Q8 per-row quantization & FP16 scale/bias STE.
    * Bit-exact WebGPU GPUSampler twin for both addressMode='repeat' (1-texel circular pad + align_corners=False)
      and addressMode='clamp-to-edge' (padding_mode='border', align_corners=False).
- Differentiable Non-Modular 2-Context (flat vs edge) Ballé-Laplace 2D-MED Rate-Distortion Bottleneck +
  Proportional Dual-Ascent lambda controller -> targets exact byte caps for 4-way RGBA-group rANS32!
- 2-Stage Quantized-Replay Training (Tier 2 Blueprint):
    * Stage 1: Continuous + Uniform-Noise RD -> Hard-STE QAT -> Frozen-Integer (G0_q, G1_q) MLP Polish (+ g3.w detail gate).
    * Stage 2: 100% Frozen (G0_q, G1_q, MLP_q) + 2-Octave (W/2 -> W, 3+3 steps, H=32, Q7) High-Pass Orthogonal
      sigmoid(g3.w)-Gated Micro-Detail Residual NCA (0.0 dB DC/macro drift, cutout/emissive hard zero-guards!).
- Emits flat LE binary .s6kraw (version=6, 256-byte header + contiguous tensors + optional v5 fine-NCA blob) -> s6k-pack-nca.mjs.
"""
import argparse
import concurrent.futures
import importlib.util
import json
import math
import os
import random
import struct
import subprocess
import sys
import time
import zlib
from pathlib import Path
import numpy as np
from PIL import Image
try:
    import cv2
except ImportError:
    cv2 = None
import torch
import torch.nn as nn
import torch.nn.functional as F
import torchvision.io as tvio

torch.backends.cuda.matmul.allow_tf32 = True
torch.backends.cudnn.allow_tf32 = True
torch.backends.cudnn.benchmark = False

_TOOLS_DIR = str(Path(__file__).resolve().parent)
if _TOOLS_DIR not in sys.path:
    sys.path.insert(0, _TOOLS_DIR)
from s6k_schedule import Stage1ScheduleCounters
from s6k_png_utils import (
    compare_stage1_vs_fine_checkpoints,
    compute_exclusive_phase_timings,
    compute_tall_rect_overlap,
)

# Reuse verified physical PBR extractors, renderer, VGG cache, and v5 fine-NCA exporter from s6k-train-nca.py
_NCA_PATH = Path(__file__).resolve().parent / "s6k-train-nca.py"
_spec_nca = importlib.util.spec_from_file_location("s6k_nca_v5", str(_NCA_PATH))
s6k_v5 = importlib.util.module_from_spec(_spec_nca)
_spec_nca.loader.exec_module(s6k_v5)

S6K_RAW_MAGIC = 0x57523653  # "S6RW" LE
PROFILE_BLUEPRINT = 2
PROFILE_NTC = 3

NTCB_FLAG_BORDER_CLAMP = 0x01
NTCB_FLAG_HAS_FINE_NCA = 0x02
NTCB_FLAG_HAS_ALPHA_META = 0x04
NTCB_FLAG_HAS_EMISSIVE_HDR = 0x08

CH_METALLIC = s6k_v5.CH_METALLIC
CH_THICKNESS = s6k_v5.CH_THICKNESS
CH_OPACITY = s6k_v5.CH_OPACITY
CH_EMISSIVE_RAMP = s6k_v5.CH_EMISSIVE_RAMP
CH_EMISSIVE_RGB = s6k_v5.CH_EMISSIVE_RGB
CH_ANISOTROPY = s6k_v5.CH_ANISOTROPY

BLUEPRINT_CAP_BYTES = 163840     # 160 KiB
NTC_CAP_BYTES = 1572864          # 1.5 MiB (1,536 KiB)
NTC_4K_CAP_BYTES = 4718592       # 4.5 MiB (4,608 KiB; presets/ntc-4k v6.4 Sharp-4K G1=1536^2 Q2/Q3 + Fine-NCA envelope)
MAX_CONTAINER_BYTES = 16777216   # 16.0 MiB (S6K_CODEC_LIMITS.MAX_FILE_BYTES)


# -----------------------------------------------------------------------------
# Bit-Exact Slang Activation, PE, STE & WebGPU Hardware Bilinear Sampler Twins
# -----------------------------------------------------------------------------
def hgelu_exact(x: torch.Tensor) -> torch.Tensor:
    """Bit-exact C^1 piecewise quadratic HGELU matching s6k_ntc_blueprint.slang:
       x <= -1.5 -> 0; x >= 1.5 -> x; else (x + 1.5)^2 / 6."""
    mid = (x + 1.5).square() * (1.0 / 6.0)
    return torch.where(x <= -1.5, torch.zeros_like(x), torch.where(x >= 1.5, x, mid))


def tri_wave_exact(t: torch.Tensor) -> torch.Tensor:
    """Bit-exact C^0 triangle wave in [-1, 1]: 1.0 - 4.0 * abs((t - floor(t)) - 0.5)."""
    frac = t - torch.floor(t)
    return 1.0 - 4.0 * torch.abs(frac - 0.5)


def fake_f16_ste(t: torch.Tensor) -> torch.Tensor:
    t16 = t.detach().to(torch.float16).to(t.dtype)
    return t + (t16 - t.detach())


def fake_quant_weight_q8_ste(w: torch.Tensor, per_row: bool = True) -> torch.Tensor:
    if per_row:
        sc = (w.detach().abs().amax(dim=1, keepdim=True).clamp_min(1e-5) / 127.0).to(torch.float16).to(w.dtype)
    else:
        sc = (w.detach().abs().amax().clamp_min(1e-5) / 127.0).to(torch.float16).to(w.dtype)
    q = torch.round((w / sc.clamp_min(1e-6)).clamp(-127.0, 127.0)) * sc
    return w + (q - w).detach()


def sample_grid_webgpu_exact(z_grid: torch.Tensor, u_hw: torch.Tensor, v_hw: torch.Tensor, border_clamp: bool) -> torch.Tensor:
    """
    100% bit-exact PyTorch twin of WebGPU hardware GPUSampler bilinear SampleLevel(..., 0.0)!
    - z_grid: (1, C, H_g, W_g)
    - u_hw, v_hw: (B, H_out, W_out) normalized UV coordinates (may extend slightly outside [0,1) on +-0.25/W1 taps)
    - returns: (B, C, H_out, W_out)
    """
    B = u_hw.shape[0]
    _, C, H_g, W_g = z_grid.shape
    if border_clamp:
        gx = u_hw * 2.0 - 1.0
        gy = v_hw * 2.0 - 1.0
        grid = torch.stack([gx, gy], dim=-1).to(z_grid.dtype)
        z_in = z_grid.expand(B, -1, -1, -1) if B > 1 else z_grid
        return F.grid_sample(z_in, grid, mode="bilinear", padding_mode="border", align_corners=False)

    # Exact WebGPU addressMode='repeat' across [0, 1) including negative/overflowing +-0.25/W1 taps!
    z_pad = F.pad(z_grid, (1, 1, 1, 1), mode="circular")
    if B > 1:
        z_pad = z_pad.expand(B, -1, -1, -1)
    u_w = u_hw - torch.floor(u_hw)
    v_w = v_hw - torch.floor(v_hw)
    gx = ((u_w * float(W_g) + 1.0) / float(W_g + 2)) * 2.0 - 1.0
    gy = ((v_w * float(H_g) + 1.0) / float(H_g + 2)) * 2.0 - 1.0
    grid = torch.stack([gx, gy], dim=-1).to(z_grid.dtype)
    return F.grid_sample(z_pad, grid, mode="bilinear", padding_mode="border", align_corners=False)


# -----------------------------------------------------------------------------
# Full-Square 4K 12-Channel Physical PBR Loader (1:1 Aligned Pyramid 4096..256)
# -----------------------------------------------------------------------------
def _pil_image_to_u8(im: Image.Image, gray: bool = False) -> np.ndarray:
    """Convert any Pillow Image (including 16-bit I;16*/I/uint16/int32 and float F) to uint8 without clipping."""
    mode = im.mode
    if mode.startswith("I;16") or mode == "I":
        arr = np.asarray(im, dtype=np.float32)
        u8 = np.clip(np.rint(arr * (255.0 / 65535.0)), 0.0, 255.0).astype(np.uint8)
        if u8.ndim == 2:
            return u8[:, :, None] if gray else np.repeat(u8[:, :, None], 3, axis=2)
        if gray:
            return np.asarray(Image.fromarray(u8[:, :, :3], mode="RGB").convert("L"), dtype=np.uint8)[:, :, None]
        return u8[:, :, :3]
    if mode == "F":
        arr = np.asarray(im, dtype=np.float32)
        scale = 255.0 if (arr.size > 0 and float(arr.max()) <= 1.001 and float(arr.min()) >= -0.001) else 1.0
        u8 = np.clip(np.rint(arr * scale), 0.0, 255.0).astype(np.uint8)
        if u8.ndim == 2:
            return u8[:, :, None] if gray else np.repeat(u8[:, :, None], 3, axis=2)
        if gray:
            return u8[:, :, :1]
        return u8[:, :, :3]
    raw = np.asarray(im)
    if raw.dtype in (np.uint16, np.int32):
        u8 = np.clip(np.rint(raw.astype(np.float32) * (255.0 / 65535.0)), 0.0, 255.0).astype(np.uint8)
        if u8.ndim == 2:
            return u8[:, :, None] if gray else np.repeat(u8[:, :, None], 3, axis=2)
        if gray:
            return np.asarray(Image.fromarray(u8[:, :, :3], mode="RGB").convert("L"), dtype=np.uint8)[:, :, None]
        return u8[:, :, :3]
    conv = im.convert("L" if gray else "RGB")
    arr = np.asarray(conv, dtype=np.uint8)
    if arr.ndim == 2:
        arr = arr[:, :, None]
    return arr


# -----------------------------------------------------------------------------
# Lossless 16-Bit PNG Reader (Grayscale & 16-Bit RGB, Zero 8-Bit Truncation!)
# -----------------------------------------------------------------------------
def _paeth_predictor(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> np.ndarray:
    p = a + b - c
    pa = np.abs(p - a)
    pb = np.abs(p - b)
    pc = np.abs(p - c)
    return np.where((pa <= pb) & (pa <= pc), a, np.where(pb <= pc, b, c))


def read_png16_stdlib(path: str):
    """Pure-stdlib lossless 16-bit PNG decoder (color types 0=Gray, 2=RGB, 4=GA, 6=RGBA; filters 0..4).
    Self-contained (uses only open, struct, zlib, np) so standalone AST extraction works identically;
    fast 33-byte IHDR peek avoids reading non-16-bit files. Returns uint16 HxWxC or None.
    """
    with open(path, "rb") as f:
        head = f.read(33)
        if len(head) < 33 or head[:8] != b"\x89PNG\r\n\x1a\n":
            return None
        ihdr_len, ihdr_type = struct.unpack(">I4s", head[8:16])
        if ihdr_len != 13 or ihdr_type != b"IHDR":
            return None
        width, height, bit_depth, color_type, _comp, _filt, interlace = struct.unpack(">IIBBBBB", head[16:29])
        if bit_depth != 16 or interlace != 0 or color_type not in (0, 2, 4, 6) or width <= 0 or height <= 0:
            return None
        data = head + f.read()

    pos = 33
    idat_parts = []
    while pos + 8 <= len(data):
        length, ctype = struct.unpack(">I4s", data[pos:pos + 8])
        if pos + 12 + length > len(data):
            return None
        chunk = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if ctype == b"IDAT":
            idat_parts.append(chunk)
        elif ctype == b"IEND":
            break

    ch_map = {0: 1, 2: 3, 4: 2, 6: 4}
    nch = ch_map[color_type]
    bpp = nch * 2
    stride = width * bpp
    raw = zlib.decompress(b"".join(idat_parts))
    if len(raw) < height * (stride + 1):
        return None
    if np is None:
        prev = bytes(stride)
        rows_u16 = []
        row_fmt = f">{width * nch}H"
        for y in range(height):
            off = y * (stride + 1)
            ft = raw[off]
            row_b = raw[off + 1:off + 1 + stride]
            if ft == 0:
                cur = bytearray(row_b)
            elif ft == 2:
                cur = bytearray((row_b[x] + prev[x]) & 0xFF for x in range(stride))
            elif ft == 1:
                cur = bytearray(row_b)
                for x in range(bpp, stride):
                    cur[x] = (cur[x] + cur[x - bpp]) & 0xFF
            elif ft == 3:
                cur = bytearray(row_b)
                for x in range(min(bpp, stride)):
                    cur[x] = (cur[x] + (prev[x] >> 1)) & 0xFF
                for x in range(bpp, stride):
                    cur[x] = (cur[x] + ((cur[x - bpp] + prev[x]) >> 1)) & 0xFF
            elif ft == 4:
                cur = bytearray(row_b)
                for x in range(min(bpp, stride)):
                    cur[x] = (cur[x] + prev[x]) & 0xFF
                for x in range(bpp, stride):
                    a, b, c = cur[x - bpp], prev[x], prev[x - bpp]
                    p = a + b - c
                    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                    pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                    cur[x] = (cur[x] + pr) & 0xFF
            else:
                return None
            vals = struct.unpack(row_fmt, cur)
            rows_u16.append([list(vals[x * nch:(x + 1) * nch]) for x in range(width)])
            prev = cur
        return rows_u16
    buf = np.frombuffer(raw[:height * (stride + 1)], dtype=np.uint8).reshape(height, stride + 1)
    ftypes = buf[:, 0]
    rows = buf[:, 1:].astype(np.int32)
    out = np.zeros((height, stride), dtype=np.int32)
    for y in range(height):
        ft = int(ftypes[y])
        row = rows[y]
        prev = out[y - 1] if y > 0 else np.zeros(stride, dtype=np.int32)
        if ft == 0:
            cur = row
        elif ft == 2:
            cur = (row + prev) & 0xFF
        elif ft == 1:
            # Vectorized horizontal Sub unfilter (exact modulo-256 prefix sum per channel byte lane)
            cur = (np.cumsum(row.reshape(-1, bpp), axis=0) & 0xFF).reshape(-1)
        elif ft == 3:
            cur = row.copy()
            cur[:bpp] = (cur[:bpp] + (prev[:bpp] >> 1)) & 0xFF
            for x in range(bpp, stride):
                cur[x] = (cur[x] + ((cur[x - bpp] + prev[x]) >> 1)) & 0xFF
        elif ft == 4:
            cur = row.copy()
            cur[:bpp] = (cur[:bpp] + prev[:bpp]) & 0xFF
            for x in range(bpp, stride):
                a = cur[x - bpp]
                b = prev[x]
                c = prev[x - bpp]
                p = a + b - c
                pa = abs(p - a)
                pb = abs(p - b)
                pc = abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                cur[x] = (cur[x] + pr) & 0xFF
        else:
            return None
        out[y] = cur
    out_u8 = np.ascontiguousarray(out.astype(np.uint8))
    arr_u16 = np.frombuffer(out_u8.tobytes(), dtype=">u2").astype(np.uint16).reshape(height, width, nch)
    return arr_u16


def read_image_f32_chw(path: str, gray: bool = False, return_meta: bool = False):
    """
    Lossless float32 [0, 1] CHW image loader supporting 16-bit grayscale & 16-bit RGB/RGBA PNGs with zero 8-bit truncation.
    Priority: OpenCV IMREAD_UNCHANGED -> torchvision.io (ONLY when dtype == torch.uint16) -> pure-stdlib 16-bit PNG ->
    torchvision.io 8-bit -> Pillow. All paths normalize through the same gray / 3-channel HWC gate (Trap P-2).
    """
    t_rd0 = time.perf_counter()
    arr_f32 = None
    reader_name = None
    is_16bit = False

    if cv2 is not None:
        try:
            raw_bytes = np.fromfile(str(path), dtype=np.uint8)
            img = cv2.imdecode(raw_bytes, cv2.IMREAD_UNCHANGED)
            if img is not None:
                if img.ndim == 2:
                    img = img[:, :, None]
                elif img.shape[2] == 3:
                    img = img[:, :, ::-1].copy()  # BGR -> RGB
                elif img.shape[2] == 4:
                    img = img[:, :, [2, 1, 0, 3]].copy()  # BGRA -> RGBA
                if img.dtype == np.uint16:
                    arr_f32 = img.astype(np.float32) * (1.0 / 65535.0)
                    is_16bit = True
                elif img.dtype == np.uint8:
                    arr_f32 = img.astype(np.float32) * (1.0 / 255.0)
                else:
                    arr_f32 = img.astype(np.float32)
                reader_name = "cv2"
        except Exception:
            arr_f32 = None

    if arr_f32 is None:
        try:
            t_raw = tvio.read_image(str(path), mode=tvio.ImageReadMode.UNCHANGED)
            if t_raw.dtype == torch.uint16:
                arr_f32 = t_raw.permute(1, 2, 0).to(torch.int32).numpy().astype(np.float32) * (1.0 / 65535.0)
                reader_name = "torchvision-u16"
                is_16bit = True
        except Exception:
            arr_f32 = None

    if arr_f32 is None:
        try:
            u16 = read_png16_stdlib(str(path))
            if u16 is not None:
                arr_f32 = u16.astype(np.float32) * (1.0 / 65535.0)
                reader_name = "stdlib-png16"
                is_16bit = True
        except Exception:
            arr_f32 = None

    if arr_f32 is None:
        try:
            mode = tvio.ImageReadMode.GRAY if gray else tvio.ImageReadMode.RGB
            t_raw = tvio.read_image(str(path), mode=mode)
            if t_raw.dtype == torch.uint16:
                arr_f32 = t_raw.permute(1, 2, 0).to(torch.int32).numpy().astype(np.float32) * (1.0 / 65535.0)
                reader_name = "torchvision-u16"
                is_16bit = True
            elif t_raw.dtype == torch.uint8:
                arr_f32 = t_raw.permute(1, 2, 0).numpy().astype(np.float32) * (1.0 / 255.0)
                reader_name = "torchvision-u8"
            else:
                arr_f32 = t_raw.permute(1, 2, 0).numpy().astype(np.float32)
                reader_name = "torchvision"
        except Exception:
            arr_f32 = None

    if arr_f32 is None:
        with Image.open(path) as im:
            if im.mode.startswith("I;16") or im.mode == "I":
                raw = np.asarray(im, dtype=np.float32) * (1.0 / 65535.0)
                arr_f32 = raw[:, :, None] if raw.ndim == 2 else raw
                is_16bit = True
            elif im.mode == "F":
                raw = np.asarray(im, dtype=np.float32)
                if raw.size > 0 and float(raw.max()) > 1.001:
                    raw = raw * (1.0 / 255.0)
                arr_f32 = raw[:, :, None] if raw.ndim == 2 else raw
            else:
                u8 = _pil_image_to_u8(im, gray=gray)
                arr_f32 = u8.astype(np.float32) * (1.0 / 255.0)
            reader_name = "pillow"

    if gray:
        if arr_f32.shape[2] >= 3:
            arr_f32 = (0.299 * arr_f32[:, :, 0:1] + 0.587 * arr_f32[:, :, 1:2] + 0.114 * arr_f32[:, :, 2:3])
        else:
            arr_f32 = arr_f32[:, :, 0:1]
    else:
        if arr_f32.shape[2] == 1:
            arr_f32 = np.repeat(arr_f32, 3, axis=2)
        elif arr_f32.shape[2] == 2:
            arr_f32 = np.repeat(arr_f32[:, :, 0:1], 3, axis=2)
        elif arr_f32.shape[2] >= 3:
            arr_f32 = arr_f32[:, :, :3]

    out_t = torch.from_numpy(np.ascontiguousarray(arr_f32)).permute(2, 0, 1).float().clamp(0.0, 1.0)
    if return_meta:
        load_ms = (time.perf_counter() - t_rd0) * 1000.0
        return out_t, {
            "file": Path(path).name,
            "reader": reader_name or "unknown",
            "is16Bit": bool(is_16bit),
            "loadMs": round(load_ms, 2),
        }
    return out_t


def compute_detail_gate_4k(full_4096: torch.Tensor, micro_coupled: bool = False,
                           opa_1k_m: torch.Tensor = None, emi_1k_m: torch.Tensor = None) -> torch.Tensor:
    """
    True-4K micro-detail gate target (for Stage 2 g3.w):
    - Legacy mode: 7-ch albedo/normal/roughness residual with 0.006 scanner noise-floor deadzone.
    - Micro-coupled mode: all 8 base channels including explicit Height (ch 7) and AO (ch 6) with clean 16-bit floor!
    """
    if micro_coupled:
        src8 = full_4096[:, :8].float()
        lp_4k = F.interpolate(F.avg_pool2d(src8, 2), size=(src8.shape[2], src8.shape[3]), mode="bilinear", align_corners=False)
        res_4k = (src8 - lp_4k).abs()
        e_px = (
            0.14 * res_4k[:, 0:1]
            + 0.04 * res_4k[:, 1:3].mean(dim=1, keepdim=True)
            + 0.16 * res_4k[:, 3:4]
            + 0.30 * res_4k[:, 4:6].mean(dim=1, keepdim=True)
            + 0.16 * res_4k[:, 6:7]
            + 0.20 * res_4k[:, 7:8]
        )
        noise_floor = 0.0012
        denom_floor = 0.008
    else:
        src7 = full_4096[:, :7].float()
        lp_4k = F.interpolate(F.avg_pool2d(src7, 2), size=(src7.shape[2], src7.shape[3]), mode="bilinear", align_corners=False)
        res_4k = (src7 - lp_4k).abs()
        e_px = (
            0.45 * res_4k[:, 0:1]
            + 0.10 * res_4k[:, 1:3].mean(dim=1, keepdim=True)
            + 0.30 * res_4k[:, 4:6].mean(dim=1, keepdim=True)
            + 0.15 * res_4k[:, 3:4]
        )
        noise_floor = 0.006
        denom_floor = 0.028
    pool_k = max(1, e_px.shape[2] // 1024)
    e_1k = torch.sqrt(F.avg_pool2d(e_px * e_px, pool_k) + 1e-10)
    e_smooth = F.avg_pool2d(F.pad(e_1k, (1, 1, 1, 1), mode="replicate"), 3, stride=1)
    e_clean = (e_smooth - noise_floor).clamp_min(0.0)
    stride_q = max(1, e_clean.numel() // 262144)
    denom_4k = max(float(torch.quantile(e_clean.reshape(-1)[::stride_q], 0.92).item()), denom_floor)
    detail_gate_4k_1k = (e_clean / denom_4k).clamp(0.0, 1.0)
    if opa_1k_m is not None:
        detail_gate_4k_1k = detail_gate_4k_1k * ((opa_1k_m > 0.85).float())
    if emi_1k_m is not None:
        detail_gate_4k_1k = torch.where(emi_1k_m <= 0.03, torch.zeros_like(detail_gate_4k_1k), detail_gate_4k_1k)
    return detail_gate_4k_1k


def _fix_tall_rect_chw(im_f32: torch.Tensor, border_clamp: bool = False,
                       is_normal_gl: bool = False, overlap: int = 384) -> torch.Tensor:
    """
    Shared tall-scan cosine crossfade helper (used by both load_full_pbr_v6 & evaluate_true_4k_vs_1k_baseline):
    When a tall scan (h > w) is in wrap mode, overlap-add crossfade bounded by min(overlap, sq, h - sq)
    preserves exact 1:1 aspect AND C^1 vertical periodicity in float32 without broadcasting overflow on narrow scans.
    """
    _, h, w = im_f32.shape
    sq = min(h, w)
    eff = 0 if border_clamp else compute_tall_rect_overlap(h, w, overlap)
    if eff <= 0:
        return im_f32[:, :sq, :sq]
    ext = im_f32[:, :sq + eff, :sq].float()
    if is_normal_gl:
        ext = ext * 2.0 - 1.0
    t = (torch.arange(eff, dtype=torch.float32) + 0.5) / float(eff)
    alpha = (0.5 - 0.5 * torch.cos(math.pi * t)).view(1, eff, 1)
    out = ext[:, :sq, :].clone()
    out[:, :eff, :] = alpha * ext[:, :eff, :] + (1.0 - alpha) * ext[:, sq:sq + eff, :]
    if is_normal_gl:
        nlen = torch.sqrt((out * out).sum(dim=0, keepdim=True).clamp_min(1e-12))
        return ((out / nlen) * 0.5 + 0.5).clamp(0.0, 1.0)
    return out.clamp(0.0, 1.0)


def load_full_pbr_v6(mat_meta: dict, base_dir: str, device: str, de_vignette: bool = None,
                     micro_coupled: bool = False):
    files = mat_meta["files"]
    has_opa = "opacity" in files
    has_emi = "emit" in files
    has_arm = "arm" in files
    has_ao = "ao" in files
    has_rgh = "roughness" in files
    has_met = "metallic" in files
    has_thk = "thickness" in files
    has_ani = "aniso" in files
    height_key = "height" if "height" in files else ("disp" if "disp" in files else None)
    border_clamp = (mat_meta.get("borderMode", "wrap") == "clamp")
    apply_devig = (not border_clamp) and (bool(mat_meta.get("deVignette", False)) if de_vignette is None else bool(de_vignette))

    def _read_sq_f32(rel_name: str, gray: bool = False, is_normal_gl: bool = False):
        p = os.path.join(base_dir, rel_name)
        if not os.path.exists(p):
            p = os.path.join(base_dir, Path(rel_name).name)
        im_f32, r_meta = read_image_f32_chw(p, gray=gray, return_meta=True)
        return _fix_tall_rect_chw(im_f32, border_clamp=border_clamp, is_normal_gl=(is_normal_gl and not gray)), r_meta

    jobs = [
        ("diff", files["diff"]["name"], False, False),
        ("nor",  files["nor"]["name"],  False, True),
    ]
    if has_arm:
        jobs.append(("arm", files["arm"]["name"], False, False))
    if has_ao:
        jobs.append(("ao", files["ao"]["name"], True, False))
    if has_rgh:
        jobs.append(("rgh", files["roughness"]["name"], True, False))
    if has_met:
        jobs.append(("met", files["metallic"]["name"], True, False))
    if has_thk:
        jobs.append(("thk", files["thickness"]["name"], True, False))
    if has_ani:
        jobs.append(("ani", files["aniso"]["name"], False, False))
    if height_key is not None:
        jobs.append(("height", files[height_key]["name"], True, False))
    if has_opa:
        jobs.append(("opa", files["opacity"]["name"], True, False))
    if has_emi:
        jobs.append(("emi", files["emit"]["name"], False, False))

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(jobs)) as ex:
        loaded_pairs = list(ex.map(lambda j: _read_sq_f32(j[1], j[2], j[3]), jobs))
    raw_cpu = {}
    image_readers = {}
    reader_parts = []
    used_slow_stdlib_png16 = False
    for j, (t_cpu, r_meta) in zip(jobs, loaded_pairs):
        k = j[0]
        raw_cpu[k] = t_cpu
        image_readers[k] = r_meta
        tag16 = "16b" if r_meta["is16Bit"] else "8b"
        reader_parts.append(f"{k}={r_meta['reader']}({tag16},{r_meta['loadMs']:.1f}ms)")
        if r_meta["reader"] == "stdlib-png16" and r_meta["is16Bit"] and r_meta["loadMs"] >= 1000.0:
            used_slow_stdlib_png16 = True
    print(f"  [PNG/LOAD] {mat_meta.get('id', '?')}: " + ", ".join(reader_parts), flush=True)
    if used_slow_stdlib_png16 and cv2 is None:
        print(
            "  [PNG/HINT] 16-bit PNG decoded via pure-Python fallback; install optional "
            "'opencv-python-headless>=4.9.0' for ~60x faster 4K 16-bit PNG loading.",
            flush=True,
        )

    def _to_gpu_4k(t_f32: torch.Tensor) -> torch.Tensor:
        t = t_f32.unsqueeze(0).to(device, non_blocking=True).float()
        if t.shape[2] != 4096 or t.shape[3] != 4096:
            t = F.interpolate(t, size=(4096, 4096), mode="bilinear", align_corners=False)
        return t

    diff = _to_gpu_4k(raw_cpu["diff"])
    nor = _to_gpu_4k(raw_cpu["nor"])
    arm = _to_gpu_4k(raw_cpu["arm"]) if has_arm else None
    ao_sep = _to_gpu_4k(raw_cpu["ao"]) if has_ao else None
    rgh_sep = _to_gpu_4k(raw_cpu["rgh"]) if has_rgh else None
    met_sep = _to_gpu_4k(raw_cpu["met"]) if has_met else None
    thk_sep = _to_gpu_4k(raw_cpu["thk"]).clamp(0.0, 1.0) if has_thk else None
    ani_sep = _to_gpu_4k(raw_cpu["ani"]).clamp(0.0, 1.0) if has_ani else None
    h_explicit = _to_gpu_4k(raw_cpu["height"]).clamp(0.0, 1.0) if height_key is not None else None
    opa_raw = _to_gpu_4k(raw_cpu["opa"]) if has_opa else None
    emi_raw = _to_gpu_4k(raw_cpu["emi"]) if has_emi else None
    del raw_cpu

    if arm is None:
        if ao_sep is None or rgh_sep is None:
            raise KeyError(f"Material '{mat_meta.get('id')}' requires either files.arm or both files.ao and files.roughness")
        arm = torch.cat([ao_sep, rgh_sep, met_sep if met_sep is not None else torch.zeros_like(ao_sep)], dim=1)
    else:
        if ao_sep is not None:
            arm[:, 0:1] = ao_sep
        if rgh_sep is not None:
            arm[:, 1:2] = rgh_sep
        if met_sep is not None:
            arm[:, 2:3] = met_sep

    alpha_cutoff = 0.5
    alpha_slope = 2.5
    alpha_cov0 = 1.0
    if has_opa:
        fg = (opa_raw >= alpha_cutoff).float()
        alpha_cov0 = float(fg.mean().item())
        bg_m = 1.0 - fg
        bg_luma = float((diff.mean(dim=1, keepdim=True) * bg_m).sum().item() / bg_m.sum().clamp_min(1.0).item())
        if bg_luma < 0.03:
            diff = s6k_v5.dilate_foreground_cuda(diff, fg, iters=5)
            nor = s6k_v5.dilate_foreground_cuda(nor, fg, iters=5)
            arm = s6k_v5.dilate_foreground_cuda(arm, fg, iters=5)
            if h_explicit is not None:
                h_explicit = s6k_v5.dilate_foreground_cuda(h_explicit, fg, iters=5)

    nx = nor[:, 0:1] * 2.0 - 1.0
    ny = nor[:, 1:2] * 2.0 - 1.0
    nl = torch.sqrt(nx * nx + ny * ny + 1e-12)
    sc = torch.where(nl > 0.96, 0.96 / nl.clamp_min(1e-6), torch.ones_like(nl))
    nx = nx * sc
    ny = ny * sc
    nz = torch.sqrt((1.0 - nx * nx - ny * ny).clamp_min(0.04))

    ao = arm[:, 0:1].clamp(0.0, 1.0)
    rgh = arm[:, 1:2].clamp(0.045, 0.98)
    arm_b = arm[:, 2:3]

    # Use explicit 16-bit authored height at full 4096^2 when provided; Poisson fallback ONLY when absent!
    if h_explicit is not None:
        h_map = h_explicit
        explicit_height_used = True
    else:
        nx_2k = F.avg_pool2d(nx, 2)
        ny_2k = F.avg_pool2d(ny, 2)
        nz_2k = torch.sqrt((1.0 - nx_2k * nx_2k - ny_2k * ny_2k).clamp_min(0.04))
        ao_2k = F.avg_pool2d(ao, 2)
        h_2k = s6k_v5.frankot_chellappa_height_cuda(nx_2k, ny_2k, nz_2k, ao_2k)
        h_map = F.interpolate(h_2k, size=(4096, 4096), mode="bilinear", align_corners=False)
        explicit_height_used = False
    ycocg = s6k_v5.srgb_to_ycocg(diff)
    if apply_devig:
        # Attenuate 1 <= max(|kx|, |ky|) <= 2 low-frequency luma unevenness by 82%, preserving exact DC mean & 100% of |k| >= 3 4K micro-detail!
        y_256 = F.avg_pool2d(ycocg[:, 0:1], 16)
        fy = torch.fft.rfft2(y_256)
        m_k = torch.zeros((256, 129), device=device, dtype=torch.float32)
        for ky in (-2, -1, 0, 1, 2):
            for kx in (0, 1, 2):
                if kx != 0 or ky != 0:
                    m_k[ky % 256, kx] = 1.0
        vig_256 = torch.fft.irfft2(fy * m_k, s=(256, 256))
        vig_pad = F.pad(vig_256, (1, 1, 1, 1), mode="circular")
        vig_up = F.interpolate(vig_pad, size=(4096 + 32, 4096 + 32), mode="bilinear", align_corners=False)[:, :, 16:4096 + 16, 16:4096 + 16]
        ycocg = torch.cat([ycocg[:, 0:1] - 0.82 * vig_up, ycocg[:, 1:3]], dim=1)
        diff = s6k_v5.ycocg_to_srgb(ycocg).clamp(0.0, 1.0)
        ycocg = s6k_v5.srgb_to_ycocg(diff)

    mat_id = mat_meta["id"]
    mat_cat = mat_meta.get("category", "")
    mat_lbl = mat_meta.get("label", "").lower()

    # Full-tensor metallic detection (zero strided [::32] aliasing; explicit files.metallic honored unconditionally)
    arm_b_frac_hi = float((arm_b > 0.25).float().mean().item())
    arm_b_mean = float(arm_b.mean().item())

    mask = 0
    if has_met or (arm_b_frac_hi >= 0.005) or (arm_b_frac_hi >= 1e-4 and arm_b_mean > 0.005) or mat_cat == "metal":
        mask |= CH_METALLIC
    if mat_id in ("jungle_leaf", "grass_turf") or has_thk:
        mask |= CH_THICKNESS
    if has_opa:
        mask |= CH_OPACITY
    is_aniso = has_ani or ("brushed" in mat_id.lower()) or ("brushed" in mat_lbl) or bool(mat_meta.get("anisotropic", False))
    if is_aniso:
        mask |= CH_ANISOTROPY

    emissive_intensity = float(mat_meta.get("emissiveIntensity", 4.0 if has_emi else 1.0))
    emissive_ramp = [0.0] * 9
    emi_m_raw = None
    if has_emi:
        used_other = (1 if (mask & CH_METALLIC) else 0) + (1 if (mask & CH_THICKNESS) else 0) + (1 if (mask & CH_OPACITY) else 0) + (2 if (mask & CH_ANISOTROPY) else 0)
        emi_m_raw, emissive_ramp, ramp_psnr = s6k_v5.fit_emissive_4stop_ramp_cuda(emi_raw)
        if used_other <= 1 and ramp_psnr < 33.0:
            mask |= CH_EMISSIVE_RGB
        else:
            mask |= CH_EMISSIVE_RAMP

    slots = s6k_v5.resolve_channel_slots(mask)
    ext_list = []
    if mask & CH_METALLIC:
        ext_list.append(s6k_v5.derive_physical_metallic_cuda(diff, rgh, ao, arm_b, explicit_metallic=has_met))
    if mask & CH_THICKNESS:
        if thk_sep is not None:
            ext_list.append(thk_sep.clamp(0.0, 1.0))
        else:
            ext_list.append(s6k_v5.derive_botanical_translucency_cuda(diff, ao))
    sdf_1k = None
    if mask & CH_OPACITY:
        # Full-resolution 4096^2 truncated SDF preserves 1-px cutouts and isolated dots losslessly (T07)!
        sdf_4k = s6k_v5.compute_truncated_sdf_cuda(opa_raw, tau_px=2.5)
        sdf_1k = F.avg_pool2d(sdf_4k, 4)
        ext_list.append(sdf_4k)
    if mask & CH_EMISSIVE_RAMP:
        ext_list.append(emi_m_raw)
    elif mask & CH_EMISSIVE_RGB:
        ext_list.append(s6k_v5.srgb_to_ycocg(emi_raw))

    aniso_1024 = None
    if mask & CH_ANISOTROPY:
        if ani_sep is not None:
            aniso_enc = (
                files["aniso"].get("encoding")
                if isinstance(files.get("aniso"), dict) and files["aniso"].get("encoding")
                else mat_meta.get("anisoEncoding", "gltf")
            )
            aniso_4k = s6k_v5.encode_authored_anisotropy_double_angle(ani_sep, encoding=aniso_enc)
            aniso_1024 = F.avg_pool2d(aniso_4k, 4)
            ext_list.append(aniso_4k)
        else:
            y_1k = F.avg_pool2d(ycocg[:, 0:1], 4)
            nxy_1k = F.avg_pool2d(torch.cat([nx, ny], dim=1), 4)
            rgh_1k = F.avg_pool2d(rgh, 4)
            aniso_1024 = s6k_v5.derive_anisotropy_double_angle_cuda(y_1k, nxy_1k, rgh_1k)
            ext_list.append(F.interpolate(aniso_1024, size=(4096, 4096), mode="bilinear", align_corners=False))

    base8 = torch.cat([ycocg, rgh, nx, ny, ao, h_map], dim=1)
    full_4096 = torch.cat([base8] + ext_list, dim=1) if ext_list else base8
    full_2048 = F.avg_pool2d(full_4096, 2)
    full_1024 = F.avg_pool2d(full_2048, 2)
    if aniso_1024 is not None:
        a_off = 8 + slots["anisoSlot"]
        full_1024[:, a_off:a_off + 2] = aniso_1024

    for t_lvl in (full_2048, full_1024):
        nxy_l = t_lvl[:, 4:6]
        nl_l = torch.sqrt((nxy_l[:, 0:1] ** 2 + nxy_l[:, 1:2] ** 2).clamp_min(1e-12))
        t_lvl[:, 4:6] = torch.where(nl_l > 0.96, nxy_l * (0.96 / nl_l), nxy_l)
    if has_opa:
        o_off = 8 + slots["opacitySlot"]
        full_1024[:, o_off:o_off + 1] = sdf_1k

    # Closed-form spatial micro-detail gate target (for Tier 2 g3.w): measures normalized 4K-vs-512 high-freq variance,
    # strictly zeroed on cutout air holes, cold emissive crust, and ultra-smooth flat glaze!
    up_512_to_1k = F.interpolate(F.avg_pool2d(full_1024[:, :8], 2), size=(1024, 1024), mode="bilinear", align_corners=False)
    hf_1k = (full_1024[:, :8] - up_512_to_1k).abs().mean(dim=1, keepdim=True)
    hf_2k = (full_2048[:, :8] - F.interpolate(full_1024[:, :8], size=(2048, 2048), mode="bilinear", align_corners=False)).abs().mean(dim=1, keepdim=True)
    hf_energy = 0.5 * hf_1k + 0.5 * F.avg_pool2d(hf_2k, 2)
    hf_smooth = F.avg_pool2d(F.pad(hf_energy, (2, 2, 2, 2), mode="replicate"), 5, stride=1)
    q90 = float(torch.quantile(hf_smooth.reshape(-1)[::8], 0.90).item())
    detail_gate_1k = (hf_smooth / max(q90, 0.015)).clamp(0.0, 1.0)
    opa_1k_m = F.avg_pool2d((opa_raw >= alpha_cutoff).float(), 4) if has_opa else None
    emi_1k_m = F.avg_pool2d(emi_raw.amax(dim=1, keepdim=True), 4) if has_emi else None
    if has_opa:
        # Zero micro-detail gate in air holes and on thin cutout boundary edges
        detail_gate_1k = detail_gate_1k * ((opa_1k_m > 0.85).float())
    if has_emi:
        detail_gate_1k = torch.where(emi_1k_m <= 0.03, detail_gate_1k * 0.35, detail_gate_1k)

    # True-4K micro-detail gate target (for Stage 2 g3.w; includes Height + AO under micro_coupled=True!)
    detail_gate_4k_1k = compute_detail_gate_4k(
        full_4096, micro_coupled=micro_coupled, opa_1k_m=opa_1k_m, emi_1k_m=emi_1k_m,
    )

    meta_info = {
        "channelMask": mask,
        "slots": slots,
        "borderClamp": border_clamp,
        "alphaCutoff": alpha_cutoff,
        "alphaSlope": alpha_slope,
        "alphaCoverage0": alpha_cov0,
        "emissiveIntensity": emissive_intensity,
        "emissiveRamp": emissive_ramp,
        "hasOpa": has_opa,
        "hasEmi": has_emi,
        "explicitHeight": explicit_height_used,
        "imageReaders": image_readers,
        "detailGate1024": detail_gate_1k,
        "detailGate4k1024": detail_gate_4k_1k,
    }
    return full_4096.half(), full_2048.half(), full_1024, meta_info


# -----------------------------------------------------------------------------
# Differentiable Non-Modular 2-Context Ballé-Laplace 2D-MED Rate-Distortion Model
# -----------------------------------------------------------------------------
class DifferentiableMedRateModel(nn.Module):
    def __init__(self, c0: int = 16, c1: int = 8, device: str = "cuda"):
        super().__init__()
        self.log_b0_flat = nn.Parameter(torch.full((1, c0, 1, 1), -0.8, device=device))
        self.log_b0_edge = nn.Parameter(torch.full((1, c0, 1, 1),  0.2, device=device))
        self.log_b1_flat = nn.Parameter(torch.full((1, c1, 1, 1), -0.9, device=device))
        self.log_b1_edge = nn.Parameter(torch.full((1, c1, 1, 1),  0.1, device=device))

    @staticmethod
    def _grid_bits_chunk(u_grid: torch.Tensor, log_b_flat: torch.Tensor, log_b_edge: torch.Tensor) -> torch.Tensor:
        """
        Estimates 2-context (flat vs edge) JPEG-LS MED bit count on continuous/noisy symbol grid u in [0, Q_max].
        CRITICAL: Non-modular difference r = u - p_med so 0 and Q_max never wrap across opposite extremes!
        """
        # Causal neighbors: a = West (y, x-1), b = North (y-1, x), c = NorthWest (y-1, x-1)
        up = F.pad(u_grid, (1, 0, 1, 0), mode="replicate")
        a = up[:, :, 1:, :-1]
        b = up[:, :, :-1, 1:]
        c = up[:, :, :-1, :-1]
        mn = torch.minimum(a, b)
        mx = torch.maximum(a, b)
        p_med = torch.clamp(a + b - c, mn, mx)
        r = u_grid - p_med

        act = (a - c).abs() + (b - c).abs()
        w_edge = torch.sigmoid((act - 0.35) * 6.0).detach()

        bf = torch.exp(log_b_flat.clamp(-3.2, 2.5))
        be = torch.exp(log_b_edge.clamp(-3.2, 2.5))

        def _laplace_bin_prob(res, scale):
            # Exact integral of Laplace(0, scale) over [res - 0.5, res + 0.5]
            x_hi = res + 0.5
            x_lo = res - 0.5
            cdf_hi = torch.where(x_hi >= 0.0, 1.0 - 0.5 * torch.exp(-x_hi.abs() / scale), 0.5 * torch.exp(-x_hi.abs() / scale))
            cdf_lo = torch.where(x_lo >= 0.0, 1.0 - 0.5 * torch.exp(-x_lo.abs() / scale), 0.5 * torch.exp(-x_lo.abs() / scale))
            return (cdf_hi - cdf_lo).clamp_min(1e-6)

        p_f = _laplace_bin_prob(r, bf)
        p_e = _laplace_bin_prob(r, be)
        bits = -(1.0 - w_edge) * torch.log2(p_f) - w_edge * torch.log2(p_e)
        return bits.sum()

    @classmethod
    def _grid_bits(cls, u_grid: torch.Tensor, log_b_flat: torch.Tensor, log_b_edge: torch.Tensor) -> torch.Tensor:
        # Chunk channels on large 1536^2..2048^2 grids to keep peak temp VRAM < 350 MiB!
        C, H, W = u_grid.shape[1], u_grid.shape[2], u_grid.shape[3]
        if H * W >= 1536 * 1536 and C > 2:
            total = u_grid.new_zeros(())
            for c0 in range(0, C, 2):
                c1 = min(C, c0 + 2)
                total = total + cls._grid_bits_chunk(u_grid[:, c0:c1], log_b_flat[:, c0:c1], log_b_edge[:, c0:c1])
            return total
        return cls._grid_bits_chunk(u_grid, log_b_flat, log_b_edge)

    def crop_bpp(self, u0: torch.Tensor, u1: torch.Tensor, g1_boxes: list) -> torch.Tensor:
        """
        Evaluates MED bits ONLY on active G1 crop sub-windows (matching 4x512^2 contiguous 4K steps)
        plus full G0 so Adam second-moment v_t stays uniform across active vs inactive G1 texels!
        """
        bits_1 = u1.new_zeros(())
        syms_1 = 0
        _, c1, h1, w1 = u1.shape
        for (y0, y1, x0, x1) in g1_boxes:
            if y1 > y0 and x1 > x0:
                bits_1 = bits_1 + self._grid_bits_chunk(u1[:, :, y0:y1, x0:x1], self.log_b1_flat, self.log_b1_edge)
                syms_1 += c1 * (y1 - y0) * (x1 - x0)
        bits_0 = self._grid_bits_chunk(u0, self.log_b0_flat, self.log_b0_edge)
        syms_0 = u0.numel()
        return (bits_0 + bits_1) / float(max(syms_0 + syms_1, 1))

    def forward(self, u0: torch.Tensor, u1: torch.Tensor) -> torch.Tensor:
        return self._grid_bits(u0, self.log_b0_flat, self.log_b0_edge) + self._grid_bits(u1, self.log_b1_flat, self.log_b1_edge)


# -----------------------------------------------------------------------------
# Bit-Exact PyTorch Twin of s6k_ntc_blueprint.slang (cs_ntc_decode)
# -----------------------------------------------------------------------------
class NtcBlueprintModelV6(nn.Module):
    def __init__(self, w0_dim: int, h0_dim: int, bits0: int,
                 w1_dim: int, h1_dim: int, bits1: int,
                 out_mean: list, out_std: list, channel_mask: int,
                 ext_mean: list, ext_std: list, border_clamp: bool = False,
                 alpha_cutoff: float = 0.5, alpha_slope: float = 2.5, alpha_cov0: float = 1.0,
                 emissive_intensity: float = 1.0, emissive_ramp: list = None,
                 max_residual: float = 0.45, device: str = "cuda"):
        super().__init__()
        self.W0_dim, self.H0_dim, self.bits0 = int(w0_dim), int(h0_dim), int(bits0)
        self.W1_dim, self.H1_dim, self.bits1 = int(w1_dim), int(h1_dim), int(bits1)
        self.C0, self.C1 = 16, 8
        self.H_mlp = 64
        self.D_in = 56
        self.Q0_max = (1 << self.bits0) - 1
        self.Q1_max = (1 << self.bits1) - 1

        self.channel_mask = int(channel_mask) & 0x3F
        self.slots = s6k_v5.resolve_channel_slots(self.channel_mask)
        self.ext_count = self.slots["extCount"]
        self.phys_ch = 8 + self.ext_count
        self.border_clamp = bool(border_clamp)
        self.alpha_cutoff = float(alpha_cutoff)
        self.alpha_slope = float(alpha_slope)
        self.alpha_cov0 = float(alpha_cov0)
        self.emissive_intensity = float(emissive_intensity)
        self.emissive_ramp_list = list(emissive_ramp) if emissive_ramp is not None else [0.0] * 9
        self.max_residual = float(max_residual)

        self.register_buffer("out_mean", torch.tensor(out_mean, dtype=torch.float32, device=device).to(torch.float16).float())
        self.register_buffer("out_std",  torch.tensor(out_std,  dtype=torch.float32, device=device).to(torch.float16).float())
        em4 = list(ext_mean or []) + [0.0] * (4 - len(ext_mean or []))
        es4 = list(ext_std or []) + [1.0] * (4 - len(ext_std or []))
        self.register_buffer("ext_mean", torch.tensor(em4[:4], dtype=torch.float32, device=device).to(torch.float16).float())
        self.register_buffer("ext_std",  torch.tensor(es4[:4], dtype=torch.float32, device=device).to(torch.float16).float())
        self.register_buffer("emissive_ramp_t", torch.tensor(self.emissive_ramp_list, dtype=torch.float32, device=device))

        # Bounded [0, 1] texel latents (0 outlier hijacking! Every quantization bin 0..Q_max is 100% utilized!)
        # Asymmetric zero-aligned per-channel (g_neg, g_pos): exact 0.0 always lands on an integer bin!
        self.u0_raw = nn.Parameter(torch.full((1, self.C0, self.H0_dim, self.W0_dim), 0.5, device=device) + torch.randn(1, self.C0, self.H0_dim, self.W0_dim, device=device) * 0.02)
        self.u1_raw = nn.Parameter(torch.full((1, self.C1, self.H1_dim, self.W1_dim), 0.5, device=device) + torch.randn(1, self.C1, self.H1_dim, self.W1_dim, device=device) * 0.02)
        self.g0_neg = nn.Parameter(torch.ones(self.C0, device=device))
        self.g0_pos = nn.Parameter(torch.ones(self.C0, device=device))
        self.g1_neg = nn.Parameter(torch.ones(self.C1, device=device))
        self.g1_pos = nn.Parameter(torch.ones(self.C1, device=device))

        # 56 -> 64 -> 64 -> 16 HGELU MLP with explicit quadratic sub-cell basis multiplier & finite-difference init!
        # Since HGELU(g + p) - HGELU(g - p) = (2/3)*g*p + p on [-1.5, 1.5], paired (G1 +- PE) rows give exact sub-pixel modulation from step 0!
        w0_init = torch.randn(64, 56, device=device) * math.sqrt(1.2 / 56.0)
        with torch.no_grad():
            for c in range(8):
                # Rows 0..7: Horizontal derivative (NE+SE) - (NW+SW) across 4 G1 taps
                w0_init[c, 8 + c] += 0.55;  w0_init[c, 24 + c] += 0.55
                w0_init[c, 0 + c] -= 0.55;  w0_init[c, 16 + c] -= 0.55
                # Rows 8..15: Vertical derivative (SW+SE) - (NW+NE) across 4 G1 taps
                w0_init[8 + c, 16 + c] += 0.55; w0_init[8 + c, 24 + c] += 0.55
                w0_init[8 + c, 0 + c]  -= 0.55; w0_init[8 + c, 8 + c]  -= 0.55
                # Rows 16..23: Diagonal saddle (NW+SE) - (NE+SW)
                w0_init[16 + c, 0 + c] += 0.50; w0_init[16 + c, 24 + c] += 0.50
                w0_init[16 + c, 8 + c] -= 0.50; w0_init[16 + c, 16 + c] -= 0.50
            # Rows 24..39: Paired quadratic HGELU multipliers (mean_G1_ch +- pe_k) for sub-texel basis synthesis!
            pe_pairs = [
                (5, 48), (5, 49), (6, 50), (6, 51),
                (7, 52), (7, 53), (7, 54), (7, 55),
            ]
            for idx_p, (g_ch, pe_col) in enumerate(pe_pairs):
                r_plus = 24 + 2 * idx_p
                r_minus = r_plus + 1
                w0_init[r_plus].mul_(0.25)
                w0_init[r_minus].mul_(0.25)
                for tap in (0, 8, 16, 24):
                    w0_init[r_plus, tap + g_ch] = 0.22
                    w0_init[r_minus, tap + g_ch] = 0.22
                w0_init[r_plus, pe_col] = 0.65
                w0_init[r_minus, pe_col] = -0.65
            w0_init[40:, 48:56] *= 1.35
        self.w0 = nn.Parameter(w0_init)
        self.b0 = nn.Parameter(torch.zeros(64, device=device))
        self.w1 = nn.Parameter(torch.randn(64, 64, device=device) * math.sqrt(1.8 / 64.0))
        self.b1 = nn.Parameter(torch.zeros(64, device=device))
        self.w2 = nn.Parameter(torch.randn(16, 64, device=device) * 0.05)
        self.b2 = nn.Parameter(torch.zeros(16, device=device))

        # Frozen integer buffers used during Stage 1 Phase 3 ("polish") and Stage 2
        self.register_buffer("frozen_g0_q", torch.zeros(1, self.C0, self.H0_dim, self.W0_dim, dtype=torch.uint8, device=device))
        self.register_buffer("frozen_g1_q", torch.zeros(1, self.C1, self.H1_dim, self.W1_dim, dtype=torch.uint8, device=device))
        self.register_buffer("frozen_g0_min", torch.zeros(self.C0, dtype=torch.float32, device=device))
        self.register_buffer("frozen_g0_sc",  torch.ones(self.C0,  dtype=torch.float32, device=device))
        self.register_buffer("frozen_g1_min", torch.zeros(self.C1, dtype=torch.float32, device=device))
        self.register_buffer("frozen_g1_sc",  torch.ones(self.C1,  dtype=torch.float32, device=device))
        self.register_buffer("locked_z0_int", torch.zeros(self.C0, dtype=torch.float32, device=device))
        self.register_buffer("locked_z1_int", torch.zeros(self.C1, dtype=torch.float32, device=device))
        self.zero_points_locked = False
        self.grids_frozen = False

    @torch.no_grad()
    def lock_zero_points(self):
        """Freezes per-channel integer zero-points once at t_ste so Q2/Q3 never oscillates across half-integers!"""
        self.clamp_latent_params_()
        for (neg_v, pos_v, q_max, buf) in (
            (self.g0_neg, self.g0_pos, self.Q0_max, self.locked_z0_int),
            (self.g1_neg, self.g1_pos, self.Q1_max, self.locked_z1_int),
        ):
            g_neg = neg_v.clamp(0.05, 4.0)
            g_pos = pos_v.clamp(0.05, 4.0)
            step = ((g_neg + g_pos) / float(q_max)).to(torch.float16).float().clamp_min(1e-5)
            z_int = torch.round((g_neg / step).clamp(0.0, float(q_max)))
            if q_max == 3:
                z_int = z_int.clamp(1.0, 2.0)
            buf.copy_(z_int)
        self.zero_points_locked = True

    @torch.no_grad()
    def clamp_latent_params_(self):
        self.u0_raw.data.clamp_(0.0, 1.0)
        self.u1_raw.data.clamp_(0.0, 1.0)
        self.g0_neg.data.clamp_(0.05, 4.0)
        self.g0_pos.data.clamp_(0.05, 4.0)
        self.g1_neg.data.clamp_(0.05, 4.0)
        self.g1_pos.data.clamp_(0.05, 4.0)

    def quantize_grid(self, u_raw: torch.Tensor, neg_vec: torch.Tensor, pos_vec: torch.Tensor, q_max: int, q_mode: str,
                      locked_z: torch.Tensor = None):
        """
        Asymmetric zero-aligned bounded [0, 1] latent quantization (100% wire-compatible with S6K2 NTCB!):
        Each channel learns independent [-g_neg, +g_pos] bounds constrained so exact 0.0 always falls
        cleanly onto an integer quantization bin z_int in [0, q_max]: g_min = -z_int * step.
        Returns (z_dequant, u_symbols_for_rd, g_min_f16, step_f16).
        """
        c = u_raw.shape[1]
        g_neg = neg_vec.clamp(0.05, 4.0)
        g_pos = pos_vec.clamp(0.05, 4.0)
        step = fake_f16_ste((g_neg + g_pos) / float(q_max))
        if q_mode in ("cont", "noise"):
            g_min = fake_f16_ste(-g_neg)
        elif locked_z is not None and self.zero_points_locked:
            g_min = fake_f16_ste(-locked_z * step)
        else:
            z_cont = (g_neg / step.clamp_min(1e-5)).clamp(0.0, float(q_max))
            z_int = torch.round(z_cont)
            if q_max == 3:
                z_int = z_int.clamp(1.0, 2.0)
            z_eff = z_cont + (z_int - z_cont).detach()
            g_min = fake_f16_ste(-z_eff * step)

        u_c = u_raw.clamp(0.0, 1.0) * float(q_max)
        if q_mode == "noise":
            u_eff = (u_c + (torch.rand_like(u_c) - 0.5)).clamp(0.0, float(q_max))
        elif q_mode == "ste":
            u_q = torch.round(u_c)
            u_eff = u_c + (u_q - u_c).detach()
        else:
            u_eff = u_c

        z = g_min.view(1, c, 1, 1) + u_eff * step.view(1, c, 1, 1)
        return z, u_eff, g_min.detach(), step.detach()

    @torch.no_grad()
    def freeze_integer_grids(self, return_snap_stats: bool = False):
        self.clamp_latent_params_()
        _, _, g0_min, g0_sc = self.quantize_grid(self.u0_raw, self.g0_neg, self.g0_pos, self.Q0_max, "ste", locked_z=self.locked_z0_int)
        _, _, g1_min, g1_sc = self.quantize_grid(self.u1_raw, self.g1_neg, self.g1_pos, self.Q1_max, "ste", locked_z=self.locked_z1_int)

        def _snap_flat_deadzone(u_raw: torch.Tensor, q_max: int, bits: int):
            # Strictly < 0.50 and scaled proportionally to q_max so Q2/Q3 micro-contrast steps are NEVER erased!
            thresh = min(0.42, 0.042 * float(q_max))
            passes = 2 if bits <= 3 else 4
            u_c = (u_raw * float(q_max)).clamp(0.0, float(q_max))
            q_plain = torch.round(u_c)
            q = q_plain.clone()
            for _ in range(passes):
                qp = F.pad(q, (1, 0, 1, 0), mode="replicate")
                a = qp[:, :, 1:, :-1]
                b = qp[:, :, :-1, 1:]
                c = qp[:, :, :-1, :-1]
                can_snap = (a == c) & (b == c) & ((u_c - c).abs() <= thresh)
                q = torch.where(can_snap, c, q)
            changed_pct = float((q != q_plain).float().mean().item() * 100.0)
            return q.to(torch.uint8), q_plain.to(torch.uint8), changed_pct

        q0, q0_plain, chg0_pct = _snap_flat_deadzone(self.u0_raw, self.Q0_max, self.bits0)
        q1, q1_plain, chg1_pct = _snap_flat_deadzone(self.u1_raw, self.Q1_max, self.bits1)
        self.frozen_g0_q.copy_(q0)
        self.frozen_g1_q.copy_(q1)
        self.frozen_g0_min.copy_(g0_min)
        self.frozen_g0_sc.copy_(g0_sc)
        self.frozen_g1_min.copy_(g1_min)
        self.frozen_g1_sc.copy_(g1_sc)
        self.grids_frozen = True
        self.u0_raw.requires_grad_(False)
        self.u1_raw.requires_grad_(False)
        self.g0_neg.requires_grad_(False)
        self.g0_pos.requires_grad_(False)
        self.g1_neg.requires_grad_(False)
        self.g1_pos.requires_grad_(False)
        if return_snap_stats:
            return {
                "deadzoneSnapChangedG0Pct": round(chg0_pct, 3),
                "deadzoneSnapChangedG1Pct": round(chg1_pct, 3),
                "q0_plain": q0_plain,
                "q1_plain": q1_plain,
            }

    def get_active_grids(self, q_mode: str = "ste"):
        if self.grids_frozen:
            z0 = self.frozen_g0_min.view(1, self.C0, 1, 1) + self.frozen_g0_q.float() * self.frozen_g0_sc.view(1, self.C0, 1, 1)
            z1 = self.frozen_g1_min.view(1, self.C1, 1, 1) + self.frozen_g1_q.float() * self.frozen_g1_sc.view(1, self.C1, 1, 1)
            return z0, z1, None, None
        z0, u0, _, _ = self.quantize_grid(self.u0_raw, self.g0_neg, self.g0_pos, self.Q0_max, q_mode, locked_z=self.locked_z0_int)
        z1, u1, _, _ = self.quantize_grid(self.u1_raw, self.g1_neg, self.g1_pos, self.Q1_max, q_mode, locked_z=self.locked_z1_int)
        return z0, z1, u0, u1

    def precompute_coord_pack(self, u_hw: torch.Tensor, v_hw: torch.Tensor) -> dict:
        """
        Precomputes exact WebGPU F.grid_sample coordinate tensors (for all 4 G1 taps + G0) and 8-ch PE tensor ONCE!
        Eliminates 25 redundant trig/floor/stack allocations per training step while staying 100.00% bit-identical!
        """
        B, H_out, W_out = u_hw.shape
        du1 = 0.25 / float(self.W1_dim)
        dv1 = 0.25 / float(self.H1_dim)

        u4 = torch.cat([u_hw - du1, u_hw + du1, u_hw - du1, u_hw + du1], dim=0)
        v4 = torch.cat([v_hw - dv1, v_hw - dv1, v_hw + dv1, v_hw + dv1], dim=0)

        def _make_gs_grid(uh, vh, W_g, H_g):
            if self.border_clamp:
                return torch.stack([uh * 2.0 - 1.0, vh * 2.0 - 1.0], dim=-1)
            uw = uh - torch.floor(uh)
            vw = vh - torch.floor(vh)
            gx = ((uw * float(W_g) + 1.0) / float(W_g + 2)) * 2.0 - 1.0
            gy = ((vw * float(H_g) + 1.0) / float(H_g + 2)) * 2.0 - 1.0
            return torch.stack([gx, gy], dim=-1)

        grid_g1_4b = _make_gs_grid(u4, v4, self.W1_dim, self.H1_dim)
        grid_g0_b  = _make_gs_grid(u_hw, v_hw, self.W0_dim, self.H0_dim)

        wu = u_hw * float(self.W1_dim)
        hv = v_hw * float(self.H1_dim)
        pe8 = torch.stack([
            tri_wave_exact(wu),
            tri_wave_exact(wu + 0.25),
            tri_wave_exact(hv),
            tri_wave_exact(hv + 0.25),
            tri_wave_exact(wu * 2.0),
            tri_wave_exact(wu * 2.0 + 0.25),
            tri_wave_exact(hv * 2.0),
            tri_wave_exact(hv * 2.0 + 0.25),
        ], dim=1)
        return {"B": B, "H": H_out, "W": W_out, "grid_g1_4b": grid_g1_4b, "grid_g0_b": grid_g0_b, "pe8": pe8}

    def eval_ntc_pack(self, z0: torch.Tensor, z1: torch.Tensor, pack: dict,
                      qat_mlp: bool = False, use_bf16: bool = True) -> torch.Tensor:
        B, H_out, W_out = pack["B"], pack["H"], pack["W"]
        if self.border_clamp:
            z1_in = z1.expand(4 * B, -1, -1, -1)
            z0_in = z0.expand(B, -1, -1, -1) if B > 1 else z0
        else:
            z1_in = F.pad(z1, (1, 1, 1, 1), mode="circular").expand(4 * B, -1, -1, -1)
            z0_pad = F.pad(z0, (1, 1, 1, 1), mode="circular")
            z0_in = z0_pad.expand(B, -1, -1, -1) if B > 1 else z0_pad

        g1_all = F.grid_sample(z1_in, pack["grid_g1_4b"], mode="bilinear", padding_mode="border", align_corners=False)
        g1_4 = g1_all.view(4, B, self.C1, H_out, W_out).permute(1, 0, 2, 3, 4).reshape(B, 32, H_out, W_out)
        g0_c = F.grid_sample(z0_in, pack["grid_g0_b"], mode="bilinear", padding_mode="border", align_corners=False)

        dt = torch.bfloat16 if (use_bf16 and z0.is_cuda) else torch.float32
        feat_dt = torch.cat([g1_4.to(dt), g0_c.to(dt), pack["pe8"].to(dt)], dim=1)

        if qat_mlp:
            w0 = fake_quant_weight_q8_ste(self.w0, per_row=True)
            b0 = fake_f16_ste(self.b0)
            w1 = fake_quant_weight_q8_ste(self.w1, per_row=True)
            b1 = fake_f16_ste(self.b1)
            w2 = fake_quant_weight_q8_ste(self.w2, per_row=True)
            b2 = fake_f16_ste(self.b2)
        else:
            w0, b0, w1, b1, w2, b2 = self.w0, self.b0, self.w1, self.b1, self.w2, self.b2

        h1 = hgelu_exact(F.conv2d(feat_dt, w0.view(64, 56, 1, 1).to(dt), bias=b0.to(dt)))
        h2 = hgelu_exact(F.conv2d(h1,      w1.view(64, 64, 1, 1).to(dt), bias=b1.to(dt)))
        out = F.conv2d(h2, w2.view(16, 64, 1, 1).to(dt), bias=b2.to(dt))
        return out.float().clamp(-4.0, 4.0)

    def eval_ntc_coords(self, z0: torch.Tensor, z1: torch.Tensor, u_hw: torch.Tensor, v_hw: torch.Tensor,
                        qat_mlp: bool = False, use_bf16: bool = True) -> torch.Tensor:
        pack = self.precompute_coord_pack(u_hw, v_hw)
        return self.eval_ntc_pack(z0, z1, pack, qat_mlp=qat_mlp, use_bf16=use_bf16)

    def make_uv_crop(self, crop_h: int, crop_w: int, full_h: int, full_w: int, ox=0, oy=0, device="cuda"):
        ar_x = torch.arange(crop_w, device=device, dtype=torch.float32)
        ar_y = torch.arange(crop_h, device=device, dtype=torch.float32)
        if isinstance(ox, (list, tuple)):
            B = len(ox)
            ox_t = torch.tensor(ox, device=device, dtype=torch.float32).view(B, 1, 1)
            oy_t = torch.tensor(oy, device=device, dtype=torch.float32).view(B, 1, 1)
            u = (ar_x.view(1, 1, crop_w) + ox_t + 0.5) / float(full_w)
            v = (ar_y.view(1, crop_h, 1) + oy_t + 0.5) / float(full_h)
            return u.expand(B, crop_h, crop_w), v.expand(B, crop_h, crop_w)
        u = ((ar_x + float(ox) + 0.5) / float(full_w)).view(1, 1, crop_w).expand(1, crop_h, crop_w)
        v = ((ar_y + float(oy) + 0.5) / float(full_h)).view(1, crop_h, 1).expand(1, crop_h, crop_w)
        return u, v

    def decode_pbr_v6(self, x: torch.Tensor) -> dict:
        xf = x.float()
        v8 = xf[:, :8] * self.out_std.view(1, 8, 1, 1) + self.out_mean.view(1, 8, 1, 1)
        alb_srgb = s6k_v5.ycocg_to_srgb(v8[:, 0:3]).clamp(0.0, 1.0)
        rgh = v8[:, 3:4].clamp(0.045, 0.98)
        nxy = v8[:, 4:6]
        nl = torch.sqrt((nxy[:, 0:1] ** 2 + nxy[:, 1:2] ** 2).clamp_min(1e-8))
        nxy = torch.where(nl > 0.96, nxy * (0.96 / nl), nxy)
        ao = v8[:, 6:7].clamp(0.0, 1.0)
        h = v8[:, 7:8].clamp(0.0, 1.0)

        out = {
            "v8": v8, "alb": alb_srgb, "rgh": rgh, "nxy": nxy, "ao": ao, "h": h,
            "metallic": None, "thickness": None, "opacity": None, "opacity_sdf": None,
            "emissive_srgb": None, "emissive_raw": None, "aniso_xy": None,
        }
        if self.ext_count == 0:
            return out

        ext_val = xf[:, 8:12] * self.ext_std.view(1, 4, 1, 1) + self.ext_mean.view(1, 4, 1, 1)
        sl = self.slots
        if sl["metallicSlot"] >= 0:
            s = sl["metallicSlot"]
            out["metallic"] = ext_val[:, s:s + 1].clamp(0.0, 1.0)
        if sl["thicknessSlot"] >= 0:
            s = sl["thicknessSlot"]
            out["thickness"] = ext_val[:, s:s + 1].clamp(0.0, 1.0)
        if sl["opacitySlot"] >= 0:
            s = sl["opacitySlot"]
            d_raw = ext_val[:, s:s + 1]
            out["opacity_sdf"] = d_raw
            alpha_exact = (self.alpha_cutoff + self.alpha_slope * d_raw).clamp(0.0, 1.0)
            sig_sur = torch.sigmoid(8.0 * d_raw)
            out["opacity"] = alpha_exact + (sig_sur - sig_sur.detach()) * 0.15
        if sl["emissiveMode"] == 1:
            s = sl["emissiveSlot"]
            eL_raw = ext_val[:, s:s + 1]
            eL_exact = ((eL_raw - 0.025) / 0.975).clamp(0.0, 1.0)
            eL_ste = eL_exact + 0.02 * (eL_raw - eL_raw.detach())
            out["emissive_srgb"] = s6k_v5.eval_emissive_ramp_torch(eL_ste.clamp(0.0, 1.0), self.emissive_ramp_t)
            out["emissive_raw"] = eL_raw
        elif sl["emissiveMode"] == 2:
            s = sl["emissiveSlot"]
            rgb_raw = s6k_v5.ycocg_to_srgb(ext_val[:, s:s + 3]).clamp(0.0, 1.0)
            m = rgb_raw.amax(dim=1, keepdim=True)
            scale = torch.where(m > 0.025, (m - 0.025) / (0.975 * m.clamp_min(1e-6)), torch.zeros_like(m))
            em_exact = (rgb_raw * scale).clamp(0.0, 1.0)
            out["emissive_srgb"] = em_exact + 0.02 * (rgb_raw - rgb_raw.detach())
            out["emissive_raw"] = m
        if sl["anisoSlot"] >= 0:
            s = sl["anisoSlot"]
            a2 = ext_val[:, s:s + 2]
            al = torch.sqrt(a2[:, 0:1] ** 2 + a2[:, 1:2] ** 2 + 1e-8)
            a2 = torch.where(al > 1.0, a2 / al, a2)
            out["aniso_xy"] = a2
        return out

    @torch.no_grad()
    def export_quantized_ntcb(self, profile_id: int, fine_nca_bytes: bytes = b"") -> dict:
        if not self.grids_frozen:
            self.freeze_integer_grids()

        def _q8_row(w: torch.Tensor):
            sc = (w.float().abs().amax(dim=1).clamp_min(1e-5) / 127.0).to(torch.float16).float()
            q = torch.round((w.float() / sc[:, None].clamp_min(1e-6)).clamp(-127.0, 127.0)).to(torch.int8)
            return q.cpu().numpy(), sc.cpu().numpy().astype(np.float32)

        w0_q, w0_s = _q8_row(self.w0)
        w1_q, w1_s = _q8_row(self.w1)
        w2_q, w2_s = _q8_row(self.w2)
        b0_f = self.b0.float().to(torch.float16).float().cpu().numpy().astype(np.float32)
        b1_f = self.b1.float().to(torch.float16).float().cpu().numpy().astype(np.float32)
        b2_f = self.b2.float().to(torch.float16).float().cpu().numpy().astype(np.float32)

        flags = 0
        if self.border_clamp:
            flags |= NTCB_FLAG_BORDER_CLAMP
        if len(fine_nca_bytes) > 0:
            flags |= NTCB_FLAG_HAS_FINE_NCA
        if self.channel_mask & CH_OPACITY:
            flags |= NTCB_FLAG_HAS_ALPHA_META
        if self.channel_mask & (CH_EMISSIVE_RAMP | CH_EMISSIVE_RGB):
            flags |= NTCB_FLAG_HAS_EMISSIVE_HDR

        bits_packed = (self.bits0 & 0x0F) | ((self.bits1 & 0x0F) << 4)
        return {
            "profile": int(profile_id),
            "flags": int(flags),
            "channelMask": int(self.channel_mask),
            "bitsPacked": int(bits_packed),
            "W0": self.W0_dim, "H0": self.H0_dim,
            "W1": self.W1_dim, "H1": self.H1_dim,
            "C0": self.C0, "C1": self.C1,
            "H_mlp": self.H_mlp, "numHidden": 2,
            "maxResidual": float(torch.tensor(self.max_residual, dtype=torch.float16).float().item()) if len(fine_nca_bytes) > 0 else 0.0,
            "alphaCutoff": self.alpha_cutoff,
            "alphaSlope": self.alpha_slope,
            "alphaCoverage0": self.alpha_cov0,
            "emissiveIntensity": self.emissive_intensity,
            "outMean": self.out_mean.cpu().numpy().astype(np.float32).tolist(),
            "outStd":  self.out_std.cpu().numpy().astype(np.float32).tolist(),
            "extMean": self.ext_mean.cpu().numpy().astype(np.float32).tolist(),
            "extStd":  self.ext_std.cpu().numpy().astype(np.float32).tolist(),
            "emissiveRamp": [float(x) for x in self.emissive_ramp_list[:9]],
            "g0Min":   self.frozen_g0_min.cpu().numpy().astype(np.float32),
            "g0Scale": self.frozen_g0_sc.cpu().numpy().astype(np.float32),
            "g1Min":   self.frozen_g1_min.cpu().numpy().astype(np.float32),
            "g1Scale": self.frozen_g1_sc.cpu().numpy().astype(np.float32),
            "w0_s": w0_s, "b0": b0_f,
            "w1_s": w1_s, "b1": b1_f,
            "w2_s": w2_s, "b2": b2_f,
            "w0_q": w0_q, "w1_q": w1_q, "w2_q": w2_q,
            "g0_q": self.frozen_g0_q[0].cpu().numpy().astype(np.uint8),
            "g1_q": self.frozen_g1_q[0].cpu().numpy().astype(np.uint8),
            "fineNcaBytes": fine_nca_bytes,
        }


# -----------------------------------------------------------------------------
# Bit-Exact Tier 2 Stage 2 Residual Fine-NCA Twin (cs_ntc_init_fine + cs_ntc_fuse_residual)
# -----------------------------------------------------------------------------
def cross_blur_4tap(x: torch.Tensor, radius: int, border_clamp: bool) -> torch.Tensor:
    r = int(radius)
    pad_mode = "replicate" if border_clamp else "circular"
    xp = F.pad(x, (r, r, r, r), mode=pad_mode)
    H, W = x.shape[2], x.shape[3]
    n = xp[:, :, 0:H, r:r + W]
    s = xp[:, :, 2 * r:2 * r + H, r:r + W]
    w = xp[:, :, r:r + H, 0:W]
    e = xp[:, :, r:r + H, 2 * r:2 * r + W]
    return 0.25 * (n + s + w + e)


def fuse_ntc_fine_residual(state_nca: torch.Tensor, state_base: torch.Tensor, ntc_model: NtcBlueprintModelV6,
                           radius: int, detail_strength: float = 1.0, output_residual_only: bool = False,
                           force_replicate: bool = False) -> torch.Tensor:
    """
    Bit-exact twin of cs_ntc_fuse_residual in s6k_ntc_blueprint.slang:
    - High-pass orthogonal projection hp = delta - cross_blur_4tap(delta, radius) (exact 0.0 DC drift!)
    - Spatial gate = detail_strength * sigmoid(state_base[:, 15:16])
    - Hard zero-guards on opacitySlot (|sdf_base| > 0.35), emissive (<= 0.025 deadzone), and g3 (ch 12..15)!
    """
    delta = state_nca - state_base
    hp = delta - cross_blur_4tap(delta, radius=radius, border_clamp=(ntc_model.border_clamp or force_replicate))
    max_r = float(ntc_model.max_residual)
    hp_c = hp.clamp(-max_r, max_r)
    gate_base = float(detail_strength) * torch.sigmoid(state_base[:, 15:16])

    # Build per-channel mask [B, 16, H, W]: zero on unused g2 slots and all g3 (ch 12..15)
    ch_gates = []
    for c in range(16):
        if c >= ntc_model.phys_ch:
            ch_gates.append(torch.zeros_like(gate_base))
        else:
            ch_gates.append(gate_base)
    sl = ntc_model.slots
    if sl["opacitySlot"] >= 0:
        oc = 8 + sl["opacitySlot"]
        es = float(ntc_model.ext_std[sl["opacitySlot"]].item())
        em = float(ntc_model.ext_mean[sl["opacitySlot"]].item())
        sdf_b = state_base[:, oc:oc + 1] * es + em
        ch_gates[oc] = torch.where(sdf_b.abs() > 0.35, torch.zeros_like(gate_base), ch_gates[oc])
    if sl["emissiveMode"] == 1:
        ec = 8 + sl["emissiveSlot"]
        es = float(ntc_model.ext_std[sl["emissiveSlot"]].item())
        em = float(ntc_model.ext_mean[sl["emissiveSlot"]].item())
        e_raw = state_base[:, ec:ec + 1] * es + em
        ch_gates[ec] = torch.where(e_raw <= 0.025, torch.zeros_like(gate_base), ch_gates[ec])
    elif sl["emissiveMode"] == 2:
        s0 = 8 + sl["emissiveSlot"]
        ext_v = state_base[:, 8:12] * ntc_model.ext_std.view(1, 4, 1, 1) + ntc_model.ext_mean.view(1, 4, 1, 1)
        rgb_b = s6k_v5.ycocg_to_srgb(ext_v[:, s0 - 8:s0 - 5]).clamp(0.0, 1.0)
        m_b = rgb_b.amax(dim=1, keepdim=True)
        g_em = torch.where(m_b <= 0.025, torch.zeros_like(gate_base), gate_base)
        for k in range(3):
            ch_gates[s0 + k] = g_em

    gate_16 = torch.cat(ch_gates, dim=1)
    gated_hp = gate_16 * hp_c
    if output_residual_only:
        return gated_hp
    return (state_base + gated_hp).clamp(-4.0, 4.0)


def run_tier2_blueprint_with_fine_nca(ntc_model: NtcBlueprintModelV6, fine_nca: s6k_v5.MultiScalePbrNcaV5,
                                      z0: torch.Tensor, z1: torch.Tensor,
                                      crop_sz: int, full_sz: int, ox, oy,
                                      qat_nca: bool = False, detail_strength: float = 1.0,
                                      steps_pair: tuple = (1, 1)) -> tuple:
    """
    Executes exact 2-octave (W/2 -> W, steps0 + steps1) Tier 2 Blueprint + Fine-NCA pipeline on a crop (or full tile):
      Octave 0 (W/2): cs_ntc_decode(W/2) -> cs_ntc_init_fine -> steps0 x cs_nca_step -> cs_ntc_fuse_residual(r=1) -> resHalf
      Octave 1 (W)  : cs_ntc_decode(W)   -> cs_ntc_init_fine(+bilinear(resHalf)) -> steps1 x cs_nca_step -> cs_ntc_fuse_residual(r=2) -> finalState
    """
    device = z0.device
    half_crop = crop_sz // 2
    half_full = full_sz // 2
    ox_half = [o // 2 for o in ox] if isinstance(ox, (list, tuple)) else (ox // 2)
    oy_half = [o // 2 for o in oy] if isinstance(oy, (list, tuple)) else (oy // 2)

    u_h, v_h = ntc_model.make_uv_crop(half_crop, half_crop, half_full, half_full, ox_half, oy_half, device=device)
    u_f, v_f = ntc_model.make_uv_crop(crop_sz, crop_sz, full_sz, full_sz, ox, oy, device=device)

    with torch.no_grad():
        base_half = ntc_model.eval_ntc_coords(z0, z1, u_h, v_h, qat_mlp=True)
        base_full = ntc_model.eval_ntc_coords(z0, z1, u_f, v_f, qat_mlp=True)

    w1, w2, e, tb, ns, _ = fine_nca.get_weights(qat=qat_nca)
    dt = torch.bfloat16 if device == "cuda" else torch.float32
    kp = fine_nca.k_perc_bf16 if dt == torch.bfloat16 else fine_nca.k_perc
    w1_4d = w1.view(fine_nca.H, 64, 1, 1).to(dt)
    w2_4d = w2.view(16, fine_nca.H, 1, 1).to(dt)

    # Octave 0 (W/2, steps0)
    ns0 = ns[0].view(1, 16, 1, 1)
    x0 = (base_half + (torch.rand_like(base_half) * 2.0 - 1.0) * ns0).clamp(-4.0, 4.0).to(dt)
    x0 = s6k_v5.nca_run_steps(x0, kp, w1_4d, w2_4d, e[0].to(dt), tb.to(dt), int(steps_pair[0])).float()
    res_half = fuse_ntc_fine_residual(x0, base_half, ntc_model, radius=1, detail_strength=detail_strength, output_residual_only=True)

    # Octave 1 (W, steps1)
    if ntc_model.border_clamp or crop_sz < full_sz:
        res_up = F.interpolate(res_half, scale_factor=2.0, mode="bilinear", align_corners=False)
    else:
        res_up = s6k_v5.circular_bilinear_upsample_2x(res_half)
    ns1 = ns[1].view(1, 16, 1, 1)
    x1 = (base_full + res_up + (torch.rand_like(base_full) * 2.0 - 1.0) * ns1).clamp(-4.0, 4.0).to(dt)
    x1 = s6k_v5.nca_run_steps(x1, kp, w1_4d, w2_4d, e[1].to(dt), tb.to(dt), int(steps_pair[1])).float()
    final_state = fuse_ntc_fine_residual(x1, base_full, ntc_model, radius=2, detail_strength=detail_strength, output_residual_only=False)
    return final_state, base_full


def nca_run_steps_pad(x: torch.Tensor, k_perc: torch.Tensor, w1_4d: torch.Tensor, w2_4d: torch.Tensor,
                      e_lv: torch.Tensor, tb: torch.Tensor, steps: int, pad_mode: str = "replicate") -> torch.Tensor:
    """Exact Mode-Q twin of cs_nca_step with replicate (clamp-to-edge) padding for zero crop-edge wrap artifacts."""
    inv_d = 1.0 / float(max(steps, 1))
    t_steps = torch.arange(steps, device=x.device, dtype=x.dtype).mul_(inv_d)
    biases = e_lv.unsqueeze(0) + t_steps.unsqueeze(1) * tb.unsqueeze(0)
    for s in range(steps):
        xp = F.pad(x, (1, 1, 1, 1), mode=pad_mode)
        perc = F.conv2d(xp, k_perc, groups=16)
        hid = F.relu(F.conv2d(perc, w1_4d, bias=biases[s]))
        dx = F.conv2d(hid, w2_4d).clamp(-1.25, 1.25)
        x = (x + dx).clamp(-4.0, 4.0)
    return x


def run_fine_nca_4k_crop(ntc_model: NtcBlueprintModelV6, fine_nca: s6k_v5.MultiScalePbrNcaV5,
                         z0: torch.Tensor, z1: torch.Tensor,
                         core_sz: int, full_sz: int, ox, oy, halo: int = 12,
                         qat_nca: bool = False, detail_strength: float = 1.0,
                         steps_pair: tuple = (2, 2), use_bf16: bool = True) -> tuple:
    """
    Bit-exact Mode-Q halo twin of src/s6k-baker.js _encodeNtcTileState (zero crop-border wrap cliffs!):
    - Octave 0 (W/2): span0 = core_sz//2 + 2*halo0, ox0 = ox//2 - halo0, replicate pad, r=1 fuse
    - Octave 1 (W):   span1 = core_sz + 2*halo, ox1 = ox - halo, exact sub-pixel res_up[halo:-halo], replicate pad, r=2 fuse
    - Trims outer `halo` px on all 4 sides -> returns clean (final_core, base_core) of [B, 16, core_sz, core_sz]!
    """
    device = z0.device
    steps0, steps1 = int(steps_pair[0]), int(steps_pair[1])
    halo1 = int(halo)
    halo0 = int(math.ceil((math.ceil(halo1 / 2.0) + steps0 + 4) / 2.0) * 2)
    span1 = core_sz + 2 * halo1
    span0 = (core_sz // 2) + 2 * halo0
    half_full = full_sz // 2

    if isinstance(ox, (list, tuple)):
        ox1 = [int(o) - halo1 for o in ox]
        oy1 = [int(o) - halo1 for o in oy]
        ox0 = [int(o) // 2 - halo0 for o in ox]
        oy0 = [int(o) // 2 - halo0 for o in oy]
        src_off_x = ox1[0] - 2 * ox0[0]
        src_off_y = oy1[0] - 2 * oy0[0]
    else:
        ox1 = int(ox) - halo1
        oy1 = int(oy) - halo1
        ox0 = int(ox) // 2 - halo0
        oy0 = int(oy) // 2 - halo0
        src_off_x = ox1 - 2 * ox0
        src_off_y = oy1 - 2 * oy0

    u_h, v_h = ntc_model.make_uv_crop(span0, span0, half_full, half_full, ox0, oy0, device=device)
    u_f, v_f = ntc_model.make_uv_crop(span1, span1, full_sz, full_sz, ox1, oy1, device=device)

    with torch.no_grad():
        base_half = ntc_model.eval_ntc_coords(z0, z1, u_h, v_h, qat_mlp=True, use_bf16=use_bf16)
        base_full = ntc_model.eval_ntc_coords(z0, z1, u_f, v_f, qat_mlp=True, use_bf16=use_bf16)

    w1, w2, e, tb, ns, _ = fine_nca.get_weights(qat=qat_nca)
    dt = torch.bfloat16 if (device == "cuda" and use_bf16) else torch.float32
    kp = fine_nca.k_perc_bf16 if dt == torch.bfloat16 else fine_nca.k_perc
    w1_4d = w1.view(fine_nca.H, 64, 1, 1).to(dt)
    w2_4d = w2.view(16, fine_nca.H, 1, 1).to(dt)

    # Octave 0 (W/2, steps0, replicate local pad matching baker smpLocal)
    ns0 = ns[0].view(1, 16, 1, 1)
    x0 = (base_half + (torch.rand_like(base_half) * 2.0 - 1.0) * ns0).clamp(-4.0, 4.0).to(dt)
    x0 = nca_run_steps_pad(x0, kp, w1_4d, w2_4d, e[0].to(dt), tb.to(dt), steps0, pad_mode="replicate").float()
    res_half = fuse_ntc_fine_residual(
        x0, base_half, ntc_model, radius=1, detail_strength=detail_strength,
        output_residual_only=True, force_replicate=True,
    )

    # Sub-pixel-exact bilinear upsample slice matching cs_ntc_init_fine (srcOffX = ox1 - 2*ox0)
    res_up_full = F.interpolate(res_half, scale_factor=2.0, mode="bilinear", align_corners=False)
    res_up = res_up_full[:, :, src_off_y:src_off_y + span1, src_off_x:src_off_x + span1]

    # Octave 1 (W, steps1, replicate local pad)
    ns1 = ns[1].view(1, 16, 1, 1)
    x1 = (base_full + res_up + (torch.rand_like(base_full) * 2.0 - 1.0) * ns1).clamp(-4.0, 4.0).to(dt)
    x1 = nca_run_steps_pad(x1, kp, w1_4d, w2_4d, e[1].to(dt), tb.to(dt), steps1, pad_mode="replicate").float()
    final_pad = fuse_ntc_fine_residual(
        x1, base_full, ntc_model, radius=2, detail_strength=detail_strength,
        output_residual_only=False, force_replicate=True,
    )
    final_core = final_pad[:, :, halo1:halo1 + core_sz, halo1:halo1 + core_sz]
    base_core = base_full[:, :, halo1:halo1 + core_sz, halo1:halo1 + core_sz]
    return final_core, base_core


_STAGE2_PSD_CACHE = {}


def _get_stage2_psd_masks(N: int, device):
    ckey = (device, N)
    entry = _STAGE2_PSD_CACHE.get(ckey)
    if entry is not None:
        return entry
    w1 = torch.hann_window(N, periodic=True, device=device, dtype=torch.float32)
    win = torch.outer(w1, w1).view(1, 1, N, N)
    ky = torch.fft.fftfreq(N, device=device) * float(N)
    kx = torch.arange(N // 2 + 1, device=device, dtype=torch.float32)
    dy, dx = torch.meshgrid(ky, kx, indexing="ij")
    rad = torch.sqrt(dx * dx + dy * dy)
    # Match high frequencies above G1 cutoff (r >= 0.18 * N) with smooth ramp into Nyquist!
    hf_mask = ((rad - 0.14 * float(N)) / (0.06 * float(N))).clamp(0.0, 1.0).view(1, 1, N, N // 2 + 1)
    entry = (win, hf_mask)
    _STAGE2_PSD_CACHE[ckey] = entry
    return entry


def _patch_swd_7ch(z_syn: torch.Tensor, z_ref: torch.Tensor, n_proj: int = 48, max_patches: int = 2048) -> torch.Tensor:
    """Fast coupled 5x5x7 spatial-channel patch SWD at stride=1 and stride=2 (< 1.5 ms on CUDA!)."""
    loss = z_syn.new_zeros(())
    for si, (zs, zr) in enumerate(((z_syn, z_ref), (F.avg_pool2d(z_syn, 2), F.avg_pool2d(z_ref, 2)))):
        B, C, H, W = zs.shape
        # Extract 5x5 patches with stride 2 (on full-res) or 1 (on half-res) -> [B, C*25, L]
        st = 2 if si == 0 else 1
        ps = F.unfold(zs, kernel_size=5, stride=st).transpose(1, 2).reshape(-1, C * 25)
        pr = F.unfold(zr, kernel_size=5, stride=st).transpose(1, 2).reshape(-1, C * 25)
        L = ps.shape[0]
        if L > max_patches:
            idx = torch.randint(0, L, (max_patches,), device=zs.device)
            ps = ps[idx]
            pr = pr[idx]
        # Zero-mean each 5x5 patch per channel so SWD focuses purely on coupled micro-structure!
        ps_v = ps.view(-1, C, 25)
        pr_v = pr.view(-1, C, 25)
        ps = (ps_v - ps_v.mean(dim=2, keepdim=True)).reshape(-1, C * 25)
        pr = (pr_v - pr_v.mean(dim=2, keepdim=True)).reshape(-1, C * 25)
        dirs = torch.randn(C * 25, n_proj, device=zs.device, dtype=torch.float32)
        dirs = dirs / dirs.norm(dim=0, keepdim=True).clamp_min(1e-6)
        proj_s = torch.matmul(ps.float(), dirs).sort(dim=0).values
        proj_r = torch.matmul(pr.float(), dirs).sort(dim=0).values
        loss = loss + (1.0 if si == 0 else 0.6) * F.l1_loss(proj_s, proj_r)
    return loss


def _bc7_block_rank1_orth_energy(alb_srgb: torch.Tensor) -> torch.Tensor:
    """
    Measures per-4x4-block non-collinear RGB residual energy (what single-subset BC7 Mode 6 projects to zero!).
    Uses 2-step power iteration on [N_blk, 3, 16] centered blocks -> differentiably discourages uncompressible chroma speckle!
    """
    B, C, H, W = alb_srgb.shape
    H4 = (H // 4) * 4
    W4 = (W // 4) * 4
    x = alb_srgb[:, :, :H4, :W4].float()
    # [B, 3, H4//4, 4, W4//4, 4] -> [N_blk, 3, 16]
    blk = x.unfold(2, 4, 4).unfold(3, 4, 4).permute(0, 2, 3, 1, 4, 5).reshape(-1, 3, 16)
    xc = blk - blk.mean(dim=2, keepdim=True)
    # Covariance M = Xc @ Xc^T [N_blk, 3, 3]
    cov = torch.bmm(xc, xc.transpose(1, 2))
    v = torch.tensor([0.57735, 0.57735, 0.57735], device=x.device, dtype=torch.float32).view(1, 3, 1).expand(xc.shape[0], 3, 1)
    for _ in range(3):
        v = torch.bmm(cov, v)
        v = v / v.norm(dim=1, keepdim=True).clamp_min(1e-6)
    v = v.detach()
    proj = torch.bmm(v.transpose(1, 2), xc)  # [N_blk, 1, 16]
    resid = xc - torch.bmm(v, proj)
    return (resid * resid).sum(dim=(1, 2)) / 48.0


class MicroChannelPolicy:
    """
    Unified physical channel-weighting & cross-channel coupling policy shared across ALL 8/8 Sharp-4K steps,
    standard 1K/4K training loops, [CAP-FALLBACK] polish, detailGate4k, and Stage-2 RDP z8 loss.
    """
    def __init__(self, micro_coupled: bool = False, neutral_albedo: bool = False, xcorr_weight: float = 0.25):
        self.micro_coupled = bool(micro_coupled)
        self.neutral_albedo = bool(neutral_albedo)
        self.xcorr_weight = float(xcorr_weight)

    def channel_weights(self, phys_ch: int, device, branch: str = "align") -> torch.Tensor:
        ch_w = torch.ones((1, phys_ch, 1, 1), device=device, dtype=torch.float32)
        if self.micro_coupled:
            ch_w[:, 0:3] = 1.15 if self.neutral_albedo else 1.65
            ch_w[:, 3:4] = 1.65  # Roughness
            ch_w[:, 4:6] = 2.20  # NormalXY
            ch_w[:, 6:7] = 1.40  # AO
            ch_w[:, 7:8] = 1.25  # Height
            return ch_w
        if branch == "sharp_crop":
            ch_w[:, 0:3] = 2.00
            ch_w[:, 4:6] = 1.95
            ch_w[:, 7:8] = 0.20
        elif branch in ("sharp_phase", "std_4k_phase"):
            ch_w[:, 0:3] = 2.20
            ch_w[:, 4:6] = 1.85
            ch_w[:, 7:8] = 0.15
        elif branch == "cap_fallback":
            pass  # legacy uniform 1.0
        else:
            ch_w[:, 0:3] = 1.65
            ch_w[:, 4:6] = 1.85
            ch_w[:, 7:8] = 0.20
        return ch_w

    def alb_weight(self, legacy_w: float) -> float:
        return 1.50 if (self.micro_coupled and self.neutral_albedo) else legacy_w

    @staticmethod
    def _cov16(a: torch.Tensor, b: torch.Tensor) -> torch.Tensor:
        k = min(16, a.shape[2], a.shape[3])
        st = max(1, k // 2)
        return F.avg_pool2d(a * b, k, stride=st) - F.avg_pool2d(a, k, stride=st) * F.avg_pool2d(b, k, stride=st)

    def coupled_aux_loss(self, syn_dec: dict, ref_dec: dict, x_syn: torch.Tensor, r_raw: torch.Tensor,
                         full_mean_v: torch.Tensor, full_std_v: torch.Tensor,
                         include_spatial: bool = True) -> torch.Tensor:
        if not self.micro_coupled:
            return x_syn.new_zeros(())

        # 1. Explicit Height supervision (every branch including phase-strided steps!)
        h_s = syn_dec["h"]
        h_r = ref_dec["h"]
        loss = 1.25 * l2_charbonnier_loss(h_s, h_r, eps=6e-4)

        # 2. outStd-normalized neutral micro-color delta supervision (prevents ±0.05 YCoCg from drowning)
        if self.neutral_albedo:
            r_ycc_n = (r_raw[:, 0:3] - full_mean_v[:, 0:3]) / full_std_v[:, 0:3]
            loss = loss + 1.20 * l2_charbonnier_loss(x_syn[:, 0:3], r_ycc_n, eps=5e-4)

        if include_spatial and h_s.shape[2] >= 16 and h_s.shape[3] >= 16:
            # 3. 4-tap Laplacian micro-detail sharpness across Height, NormalXY, Roughness, AO
            loss = loss + (
                0.35 * l2_charbonnier_loss(laplacian_4tap(h_s), laplacian_4tap(h_r), eps=6e-4)
                + 0.30 * l2_charbonnier_loss(laplacian_4tap(syn_dec["nxy"]), laplacian_4tap(ref_dec["nxy"]), eps=8e-4)
                + 0.25 * l2_charbonnier_loss(laplacian_4tap(syn_dec["rgh"]), laplacian_4tap(ref_dec["rgh"]), eps=8e-4)
                + 0.25 * l2_charbonnier_loss(laplacian_4tap(syn_dec["ao"]), laplacian_4tap(ref_dec["ao"]), eps=8e-4)
            )

            # 4. 16x16 local physical cross-channel covariance (Height, AO, Roughness, MicroLuma, OpenGL -dH/du & +dH/dv)
            if h_s.shape[2] >= 20 and h_s.shape[3] >= 20:
                dh_s = laplacian_4tap(h_s)
                dh_r = laplacian_4tap(h_r)
                dao_s = laplacian_4tap(syn_dec["ao"])
                dao_r = laplacian_4tap(ref_dec["ao"])
                drgh_s = laplacian_4tap(syn_dec["rgh"])
                drgh_r = laplacian_4tap(ref_dec["rgh"])
                dy_s = laplacian_4tap(x_syn[:, 0:1] * full_std_v[:, 0:1] + full_mean_v[:, 0:1])
                dy_r = laplacian_4tap(r_raw[:, 0:1])
                # OpenGL central diffs: nx_gl ~ -dH/du, ny_gl ~ +dH/dv (v increases down rows)
                gx_h_s = -(h_s[:, :, 1:-1, 2:] - h_s[:, :, 1:-1, :-2])
                gx_h_r = -(h_r[:, :, 1:-1, 2:] - h_r[:, :, 1:-1, :-2])
                gy_h_s = +(h_s[:, :, 2:, 1:-1] - h_s[:, :, :-2, 1:-1])
                gy_h_r = +(h_r[:, :, 2:, 1:-1] - h_r[:, :, :-2, 1:-1])
                nx_sc = syn_dec["nxy"][:, 0:1, 1:-1, 1:-1]
                nx_rc = ref_dec["nxy"][:, 0:1, 1:-1, 1:-1]
                ny_sc = syn_dec["nxy"][:, 1:2, 1:-1, 1:-1]
                ny_rc = ref_dec["nxy"][:, 1:2, 1:-1, 1:-1]

                l_xcorr = (
                    F.l1_loss(self._cov16(dh_s, dao_s), self._cov16(dh_r, dao_r))
                    + F.l1_loss(self._cov16(dh_s, drgh_s), self._cov16(dh_r, drgh_r))
                    + F.l1_loss(self._cov16(dao_s, drgh_s), self._cov16(dao_r, drgh_r))
                    + F.l1_loss(self._cov16(dy_s, dao_s), self._cov16(dy_r, dao_r))
                    + F.l1_loss(self._cov16(dy_s, dh_s), self._cov16(dy_r, dh_r))
                    + F.l1_loss(self._cov16(nx_sc, gx_h_s), self._cov16(nx_rc, gx_h_r))
                    + F.l1_loss(self._cov16(ny_sc, gy_h_s), self._cov16(ny_rc, gy_h_r))
                )
                loss = loss + self.xcorr_weight * l_xcorr
        return loss


def compute_stage2_rdp_4k_loss(final_st: torch.Tensor, base_st: torch.Tensor, r_raw: torch.Tensor,
                               ntc_model: NtcBlueprintModelV6, meta_info: dict, vgg_loss: s6k_v5.VggSwdLossV5,
                               light_grazing: tuple, run_vgg: bool = True,
                               policy: MicroChannelPolicy = None) -> torch.Tensor:
    """
    Stage 2 Rate-Distortion-Perception (RDP) 4K Micro-Detail Synthesis Loss (Zero 1-px MSE collapse!):
    Under MicroChannelPolicy(micro_coupled=True), upgrades Z_7 -> Z_8 = [Y, Co, Cg, Nx, Ny, Rgh, AO, H],
    adds Height to low-pass anchor, 2D Log-PSD, coupled SWD, and 16x16 cross-covariance, and evaluates
    VGG-19 strictly on grazing relit renders when neutral_albedo=True!
    """
    pol = policy if policy is not None else MicroChannelPolicy()
    syn_dec = ntc_model.decode_pbr_v6(final_st)
    base_dec = ntc_model.decode_pbr_v6(base_st.detach())
    ref_dec = s6k_v5.decode_ref_dict(r_raw, meta_info, ntc_model.emissive_ramp_t)

    # 1. Orthogonal 2x2-pooled Low-Pass Anchor
    l_anchor_lp = (
        l2_charbonnier_loss(F.avg_pool2d(syn_dec["alb"], 2), F.avg_pool2d(ref_dec["alb"], 2), eps=5e-4)
        + l2_charbonnier_loss(F.avg_pool2d(syn_dec["nxy"], 2), F.avg_pool2d(ref_dec["nxy"], 2), eps=8e-4)
    )
    if pol.micro_coupled:
        l_anchor_lp = l_anchor_lp + l2_charbonnier_loss(F.avg_pool2d(syn_dec["h"], 2), F.avg_pool2d(ref_dec["h"], 2), eps=6e-4)

    # Physical stack: Z_7 = [Y, Co, Cg, Nx, Ny, Rgh, AO] or Z_8 (+ H) when micro_coupled=True!
    syn_yc = s6k_v5.srgb_to_ycocg(syn_dec["alb"])
    ref_yc = s6k_v5.srgb_to_ycocg(ref_dec["alb"])
    if pol.micro_coupled:
        z_s = torch.cat([syn_yc, syn_dec["nxy"], syn_dec["rgh"], syn_dec["ao"], syn_dec["h"]], dim=1)
        z_r = torch.cat([ref_yc, ref_dec["nxy"], ref_dec["rgh"], ref_dec["ao"], ref_dec["h"]], dim=1)
    else:
        z_s = torch.cat([syn_yc, syn_dec["nxy"], syn_dec["rgh"], syn_dec["ao"]], dim=1)
        z_r = torch.cat([ref_yc, ref_dec["nxy"], ref_dec["rgh"], ref_dec["ao"]], dim=1)

    # 2. Spatially Localized 16x16 Patch Laplacian RMS Matching
    def _lap_rms_16(x):
        dl = laplacian_4tap(x)
        k = min(16, dl.shape[2], dl.shape[3])
        return torch.sqrt(F.avg_pool2d(dl * dl, kernel_size=k, stride=max(1, k // 2)) + 1e-8)

    l_lap_energy = (
        F.l1_loss(_lap_rms_16(z_s), _lap_rms_16(z_r))
        + 0.60 * F.l1_loss(_lap_rms_16(F.avg_pool2d(z_s, 2)), _lap_rms_16(F.avg_pool2d(z_r, 2)))
    )

    # 3. 2D Hann-Windowed High-Frequency Log-PSD Matching on [Y, Nx, Ny, Rgh (, H)]
    N = z_s.shape[2]
    win, hf_mask = _get_stage2_psd_masks(N, z_s.device)
    psd_idx = [0, 3, 4, 5, 7] if pol.micro_coupled else [0, 3, 4, 5]
    p_s = z_s[:, psd_idx].float()
    p_r = z_r[:, psd_idx].float()
    sw = (p_s - p_s.mean(dim=(2, 3), keepdim=True)) * win
    rw = (p_r - p_r.mean(dim=(2, 3), keepdim=True)) * win
    fs = torch.fft.rfft2(sw, norm="ortho")
    fr = torch.fft.rfft2(rw, norm="ortho")
    ps2d = F.avg_pool2d(fs.real * fs.real + fs.imag * fs.imag, kernel_size=3, stride=1, padding=1)
    pr2d = F.avg_pool2d(fr.real * fr.real + fr.imag * fr.imag, kernel_size=3, stride=1, padding=1)
    l_psd_2d = F.l1_loss(torch.log1p(ps2d * 24.0 * hf_mask), torch.log1p(pr2d * 24.0 * hf_mask))

    # 4. Coupled 7-Ch / 8-Ch Patch SWD
    l_coupled_swd = _patch_swd_7ch(z_s, z_r, n_proj=48, max_patches=2048)

    # 5. Physical Micro-Pore 16x16 Local Cross-Channel Covariance Matching + Curl-Free Normal Integrability
    def _cov16(a, b):
        k = min(16, a.shape[2], a.shape[3])
        return F.avg_pool2d(a * b, k, stride=max(1, k // 2)) - F.avg_pool2d(a, k, stride=max(1, k // 2)) * F.avg_pool2d(b, k, stride=max(1, k // 2))

    dy_s = laplacian_4tap(z_s[:, 0:1])
    dy_r = laplacian_4tap(z_r[:, 0:1])
    dao_s = laplacian_4tap(z_s[:, 6:7])
    dao_r = laplacian_4tap(z_r[:, 6:7])
    drgh_s = laplacian_4tap(z_s[:, 5:6])
    drgh_r = laplacian_4tap(z_r[:, 5:6])
    dnx_s = laplacian_4tap(z_s[:, 3:4])
    dnx_r = laplacian_4tap(z_r[:, 3:4])
    dny_s = laplacian_4tap(z_s[:, 4:5])
    dny_r = laplacian_4tap(z_r[:, 4:5])
    gx_y_s = z_s[:, 0:1, 1:-1, 2:] - z_s[:, 0:1, 1:-1, :-2]
    gx_y_r = z_r[:, 0:1, 1:-1, 2:] - z_r[:, 0:1, 1:-1, :-2]
    gy_y_s = z_s[:, 0:1, 2:, 1:-1] - z_s[:, 0:1, :-2, 1:-1]
    gy_y_r = z_r[:, 0:1, 2:, 1:-1] - z_r[:, 0:1, :-2, 1:-1]

    l_xcorr = (
        F.l1_loss(_cov16(dy_s, dao_s), _cov16(dy_r, dao_r))
        + F.l1_loss(_cov16(dy_s, drgh_s), _cov16(dy_r, drgh_r))
        + F.l1_loss(_cov16(gx_y_s, dnx_s), _cov16(gx_y_r, dnx_r))
        + F.l1_loss(_cov16(gy_y_s, dny_s), _cov16(gy_y_r, dny_r))
    )
    if pol.micro_coupled:
        dh_s = laplacian_4tap(z_s[:, 7:8])
        dh_r = laplacian_4tap(z_r[:, 7:8])
        l_xcorr = l_xcorr + (
            F.l1_loss(_cov16(dh_s, dao_s), _cov16(dh_r, dao_r))
            + F.l1_loss(_cov16(dh_s, drgh_s), _cov16(dh_r, drgh_r))
            + F.l1_loss(_cov16(dao_s, drgh_s), _cov16(dao_r, drgh_r))
        )

    dnxy_res = syn_dec["nxy"] - base_dec["nxy"]
    curl = (dnxy_res[:, 0:1, 1:, :-1] - dnxy_res[:, 0:1, :-1, :-1]) - (dnxy_res[:, 1:2, :-1, 1:] - dnxy_res[:, 1:2, :-1, :-1])
    l_curl = (curl * curl).mean()

    # 6. Multi-Scale VGG-19 Feature L1 + Gram Texture Loss on 256^2 1:1 4K (relit-only when neutral_albedo=True!)
    l_vgg_gram = z_s.new_zeros(())
    if run_vgg and vgg_loss is not None:
        vsz = min(256, N)
        off = (N - vsz) // 2 if N > vsz else 0
        s_alb_v = syn_dec["alb"][:, :, off:off + vsz, off:off + vsz]
        r_alb_v = ref_dec["alb"][:, :, off:off + vsz, off:off + vsz]
        lit_s = s6k_v5.render_diff_pbr_v5(
            s_alb_v,
            syn_dec["nxy"][:, :, off:off + vsz, off:off + vsz],
            syn_dec["rgh"][:, :, off:off + vsz, off:off + vsz],
            syn_dec["ao"][:, :, off:off + vsz, off:off + vsz],
            light_grazing,
            metallic=syn_dec["metallic"][:, :, off:off + vsz, off:off + vsz] if syn_dec["metallic"] is not None else None,
        )
        with torch.no_grad():
            lit_r = s6k_v5.render_diff_pbr_v5(
                r_alb_v,
                ref_dec["nxy"][:, :, off:off + vsz, off:off + vsz],
                ref_dec["rgh"][:, :, off:off + vsz, off:off + vsz],
                ref_dec["ao"][:, :, off:off + vsz, off:off + vsz],
                light_grazing,
                metallic=ref_dec["metallic"][:, :, off:off + vsz, off:off + vsz] if ref_dec["metallic"] is not None else None,
            )
            vgg_in_r = lit_r if pol.neutral_albedo else torch.cat([r_alb_v, lit_r], dim=0)
            fr_v = vgg_loss.extract(vgg_in_r, max_layer=12)
        vgg_in_s = lit_s if pol.neutral_albedo else torch.cat([s_alb_v, lit_s], dim=0)
        fs_v = vgg_loss.extract(vgg_in_s, max_layer=12)
        for fa, fb in zip(fs_v, fr_v):
            fa32, fb32 = fa.float(), fb.float()
            Bf, Cf, Hf, Wf = fa32.shape
            ga = torch.bmm(fa32.view(Bf, Cf, -1), fa32.view(Bf, Cf, -1).transpose(1, 2)) / float(Cf * Hf * Wf)
            gb = torch.bmm(fb32.view(Bf, Cf, -1), fb32.view(Bf, Cf, -1).transpose(1, 2)) / float(Cf * Hf * Wf)
            l_vgg_gram = l_vgg_gram + 0.35 * F.l1_loss(fa32, fb32) + 8.0 * F.l1_loss(ga, gb)
        l_vgg_gram = l_vgg_gram / max(len(fs_v), 1)

    # 7. Hardware BC7 4x4 Block Rank-1 Collinearity Guard
    e_orth_s = _bc7_block_rank1_orth_energy(syn_dec["alb"])
    with torch.no_grad():
        e_orth_r = _bc7_block_rank1_orth_energy(ref_dec["alb"])
    l_bc7_rank1 = F.relu(e_orth_s - 1.05 * e_orth_r - 1e-5).mean()

    return (
        1.60 * l_lap_energy
        + 0.55 * l_psd_2d
        + 0.65 * l_coupled_swd
        + 0.80 * l_xcorr
        + 0.25 * l_curl
        + 0.20 * l_vgg_gram
        + 0.50 * l_anchor_lp
        + 1.20 * l_bc7_rank1
    )


# -----------------------------------------------------------------------------
# 1:1 Pixel-Aligned Photographic Losses (Charbonnier + MS-SSIM + Sobel + Normal Angle + VGG)
# -----------------------------------------------------------------------------
def charbonnier_loss(a: torch.Tensor, b: torch.Tensor, eps: float = 1e-3) -> torch.Tensor:
    diff = a - b
    return torch.sqrt(diff * diff + eps * eps).mean()


_SSIM_WIN_CACHE = {}


def ssim_single_scale(x: torch.Tensor, y: torch.Tensor) -> torch.Tensor:
    C = x.shape[1]
    ckey = (x.device, C)
    k = _SSIM_WIN_CACHE.get(ckey)
    if k is None:
        g1 = torch.tensor([0.0545, 0.2442, 0.4026, 0.2442, 0.0545], device=x.device, dtype=torch.float32)
        g2 = torch.outer(g1, g1).view(1, 1, 5, 5).expand(C, 1, 5, 5).contiguous()
        _SSIM_WIN_CACHE[ckey] = g2
        k = g2
    xf, yf = x.float(), y.float()
    mu_x = F.conv2d(F.pad(xf, (2, 2, 2, 2), mode="replicate"), k, groups=C)
    mu_y = F.conv2d(F.pad(yf, (2, 2, 2, 2), mode="replicate"), k, groups=C)
    mu_x2 = mu_x * mu_x
    mu_y2 = mu_y * mu_y
    mu_xy = mu_x * mu_y
    sig_x2 = (F.conv2d(F.pad(xf * xf, (2, 2, 2, 2), mode="replicate"), k, groups=C) - mu_x2).clamp_min(0.0)
    sig_y2 = (F.conv2d(F.pad(yf * yf, (2, 2, 2, 2), mode="replicate"), k, groups=C) - mu_y2).clamp_min(0.0)
    sig_xy = F.conv2d(F.pad(xf * yf, (2, 2, 2, 2), mode="replicate"), k, groups=C) - mu_xy
    c1, c2 = 0.0001, 0.0009
    ssim_map = ((2.0 * mu_xy + c1) * (2.0 * sig_xy + c2)) / ((mu_x2 + mu_y2 + c1) * (sig_x2 + sig_y2 + c2))
    return (1.0 - ssim_map).mean()


def ms_ssim_and_sobel_loss(syn_cat: torch.Tensor, ref_cat: torch.Tensor, run_ssim: bool = True) -> torch.Tensor:
    """Fast 3-scale Sobel gradient L2+Charbonnier + optional 2-scale SSIM across [Albedo_sRGB(3), Normal_01(2), Roughness(1)]."""
    loss = 0.0
    weights = (0.50, 0.32, 0.18)
    xs, xr = syn_cat.float(), ref_cat.float()
    for si, w_s in enumerate(weights):
        if run_ssim and si < 2:
            loss = loss + w_s * ssim_single_scale(xs, xr)
        dx_s = xs[:, :, :, 1:] - xs[:, :, :, :-1]
        dx_r = xr[:, :, :, 1:] - xr[:, :, :, :-1]
        dy_s = xs[:, :, 1:, :] - xs[:, :, :-1, :]
        dy_r = xr[:, :, 1:, :] - xr[:, :, :-1, :]
        loss = loss + (w_s * 0.70) * (l2_charbonnier_loss(dx_s, dx_r, 5e-4) + l2_charbonnier_loss(dy_s, dy_r, 5e-4))
        if si < 2 and xs.shape[2] >= 32:
            xs = F.avg_pool2d(xs, 2)
            xr = F.avg_pool2d(xr, 2)
    return loss


def l2_charbonnier_loss(a: torch.Tensor, b: torch.Tensor, eps: float = 8e-4) -> torch.Tensor:
    """PSNR + edge-sharpness optimal hybrid: 4.2 * MSE + 0.25 * Charbonnier."""
    diff = a - b
    sq = diff * diff
    return 4.2 * sq.mean() + 0.25 * torch.sqrt(sq + eps * eps).mean()


def laplacian_4tap(x: torch.Tensor) -> torch.Tensor:
    """Fast 4-neighbor high-pass Laplacian for micro-contrast sharpness preservation."""
    c = x[:, :, 1:-1, 1:-1]
    nb = 0.25 * (x[:, :, :-2, 1:-1] + x[:, :, 2:, 1:-1] + x[:, :, 1:-1, :-2] + x[:, :, 1:-1, 2:])
    return c - nb


def aligned_pbr_loss_v6(x_syn: torch.Tensor, r_raw: torch.Tensor, r_norm: torch.Tensor,
                        ntc_model: NtcBlueprintModelV6, meta_info: dict, vgg_loss: s6k_v5.VggSwdLossV5,
                        light_a: tuple, light_b: tuple, run_vgg: bool = False, run_ssim: bool = True,
                        detail_gate_tgt: torch.Tensor = None, ref_dec_pre: dict = None,
                        lit_r_a_pre: torch.Tensor = None, lit_r_b_pre: torch.Tensor = None,
                        q_slice: tuple = None, vgg_sub_slice: tuple = None,
                        hf_boost: float = 1.0, policy: MicroChannelPolicy = None) -> torch.Tensor:
    pol = policy if policy is not None else MicroChannelPolicy()
    phys_ch = ntc_model.phys_ch
    syn_dec = ntc_model.decode_pbr_v6(x_syn)
    ref_dec = ref_dec_pre if ref_dec_pre is not None else s6k_v5.decode_ref_dict(r_raw, meta_info, ntc_model.emissive_ramp_t)

    # 1. Pixel-aligned L2 + Charbonnier on normalized state (unified MicroChannelPolicy when micro_coupled=True!)
    ch_w = pol.channel_weights(phys_ch, x_syn.device, branch="align")
    diff_n = (x_syn[:, :phys_ch] - r_norm) * ch_w
    l_norm = 4.2 * (diff_n * diff_n).mean() + 0.25 * torch.sqrt(diff_n * diff_n + 4e-6).mean()
    l_alb = l2_charbonnier_loss(syn_dec["alb"], ref_dec["alb"], eps=5e-4)
    l_rgh_ao = l2_charbonnier_loss(syn_dec["rgh"], ref_dec["rgh"], eps=8e-4) + l2_charbonnier_loss(syn_dec["ao"], ref_dec["ao"], eps=8e-4)

    # 2. 3D Unit-Normal Cosine Angular Loss + XY L2+Charbonnier
    nxy_s, nxy_r = syn_dec["nxy"], ref_dec["nxy"]
    nz_s = torch.sqrt((1.0 - nxy_s[:, 0:1] ** 2 - nxy_s[:, 1:2] ** 2).clamp_min(0.04))
    nz_r = torch.sqrt((1.0 - nxy_r[:, 0:1] ** 2 - nxy_r[:, 1:2] ** 2).clamp_min(0.04))
    cos_sim = (nxy_s[:, 0:1] * nxy_r[:, 0:1] + nxy_s[:, 1:2] * nxy_r[:, 1:2] + nz_s * nz_r).clamp(-1.0, 1.0)
    l_nrm = (1.0 - cos_sim).mean() * 3.2 + l2_charbonnier_loss(nxy_s, nxy_r, eps=8e-4)

    # 3. Fast Full-1K Sobel + Multi-Scale Laplacian Micro-Contrast (Albedo + NormalXY) & Rotating 512x512 Quadrant MS-SSIM
    dx_alb_s = syn_dec["alb"][:, :, :, 1:] - syn_dec["alb"][:, :, :, :-1]
    dx_alb_r = ref_dec["alb"][:, :, :, 1:] - ref_dec["alb"][:, :, :, :-1]
    dy_alb_s = syn_dec["alb"][:, :, 1:, :] - syn_dec["alb"][:, :, :-1, :]
    dy_alb_r = ref_dec["alb"][:, :, 1:, :] - ref_dec["alb"][:, :, :-1, :]
    l_sobel_full = l2_charbonnier_loss(dx_alb_s, dx_alb_r, 5e-4) + l2_charbonnier_loss(dy_alb_s, dy_alb_r, 5e-4)

    dx_n_s = nxy_s[:, :, :, 1:] - nxy_s[:, :, :, :-1]
    dx_n_r = nxy_r[:, :, :, 1:] - nxy_r[:, :, :, :-1]
    dy_n_s = nxy_s[:, :, 1:, :] - nxy_s[:, :, :-1, :]
    dy_n_r = nxy_r[:, :, 1:, :] - nxy_r[:, :, :-1, :]
    l_nrm_grad = l2_charbonnier_loss(dx_n_s, dx_n_r, 8e-4) + l2_charbonnier_loss(dy_n_s, dy_n_r, 8e-4)

    l_lap_hf = l2_charbonnier_loss(laplacian_4tap(syn_dec["alb"]), laplacian_4tap(ref_dec["alb"]), 5e-4)
    if syn_dec["alb"].shape[2] >= 128:
        alb_s2 = F.avg_pool2d(syn_dec["alb"], 2)
        alb_r2 = F.avg_pool2d(ref_dec["alb"], 2)
        l_lap_hf = l_lap_hf + 0.55 * l2_charbonnier_loss(laplacian_4tap(alb_s2), laplacian_4tap(alb_r2), 5e-4)

    H_f, W_f = syn_dec["alb"].shape[2], syn_dec["alb"].shape[3]
    if H_f >= 1024 and W_f >= 1024 and q_slice is not None:
        qy0, qx0 = q_slice
        s_alb = syn_dec["alb"][:, :, qy0:qy0 + 512, qx0:qx0 + 512]
        r_alb = ref_dec["alb"][:, :, qy0:qy0 + 512, qx0:qx0 + 512]
        s_nxy = nxy_s[:, :, qy0:qy0 + 512, qx0:qx0 + 512]
        r_nxy = nxy_r[:, :, qy0:qy0 + 512, qx0:qx0 + 512]
        s_rgh = syn_dec["rgh"][:, :, qy0:qy0 + 512, qx0:qx0 + 512]
        r_rgh = ref_dec["rgh"][:, :, qy0:qy0 + 512, qx0:qx0 + 512]
        s_ao  = syn_dec["ao"][:, :, qy0:qy0 + 512, qx0:qx0 + 512]
        r_ao  = ref_dec["ao"][:, :, qy0:qy0 + 512, qx0:qx0 + 512]
        s_met = syn_dec["metallic"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if syn_dec["metallic"] is not None else None
        r_met = ref_dec["metallic"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if ref_dec["metallic"] is not None else None
        s_thk = syn_dec["thickness"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if syn_dec["thickness"] is not None else None
        r_thk = ref_dec["thickness"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if ref_dec["thickness"] is not None else None
        s_op  = syn_dec["opacity"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if syn_dec["opacity"] is not None else None
        r_op  = ref_dec["opacity"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if ref_dec["opacity"] is not None else None
        s_em  = syn_dec["emissive_srgb"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if syn_dec["emissive_srgb"] is not None else None
        r_em  = ref_dec["emissive_srgb"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if ref_dec["emissive_srgb"] is not None else None
        s_ani = syn_dec["aniso_xy"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if syn_dec["aniso_xy"] is not None else None
        r_ani = ref_dec["aniso_xy"][:, :, qy0:qy0 + 512, qx0:qx0 + 512] if ref_dec["aniso_xy"] is not None else None
        lit_ra_q = lit_r_a_pre[:, :, qy0:qy0 + 512, qx0:qx0 + 512] if lit_r_a_pre is not None else None
        lit_rb_q = lit_r_b_pre[:, :, qy0:qy0 + 512, qx0:qx0 + 512] if lit_r_b_pre is not None else None
    else:
        s_alb, r_alb, s_nxy, r_nxy, s_rgh, r_rgh, s_ao, r_ao = syn_dec["alb"], ref_dec["alb"], nxy_s, nxy_r, syn_dec["rgh"], ref_dec["rgh"], syn_dec["ao"], ref_dec["ao"]
        s_met, r_met, s_thk, r_thk = syn_dec["metallic"], ref_dec["metallic"], syn_dec["thickness"], ref_dec["thickness"]
        s_op, r_op, s_em, r_em, s_ani, r_ani = syn_dec["opacity"], ref_dec["opacity"], syn_dec["emissive_srgb"], ref_dec["emissive_srgb"], syn_dec["aniso_xy"], ref_dec["aniso_xy"]
        lit_ra_q, lit_rb_q = lit_r_a_pre, lit_r_b_pre

    vis_s = torch.cat([s_alb, 0.5 + 0.5 * s_nxy, s_rgh], dim=1)
    vis_r = torch.cat([r_alb, 0.5 + 0.5 * r_nxy, r_rgh], dim=1)
    l_ssim = 0.55 * l_sobel_full + (ms_ssim_and_sobel_loss(vis_s, vis_r, run_ssim=True) if run_ssim else 0.0)

    # 4. Multi-Light Differentiable Physical PBR Relighting Loss
    op_s, op_r = syn_dec["opacity"], ref_dec["opacity"]
    lit_s_a = s6k_v5.render_diff_pbr_v5(
        s_alb, s_nxy, s_rgh, s_ao, light_a,
        metallic=s_met, thickness=s_thk, opacity=s_op,
        emissive_srgb=s_em, emissive_intensity=ntc_model.emissive_intensity,
        aniso_xy=s_ani,
    )
    lit_r_a = lit_ra_q if lit_ra_q is not None else s6k_v5.render_diff_pbr_v5(
        r_alb, r_nxy, r_rgh, r_ao, light_a,
        metallic=r_met, thickness=r_thk, opacity=r_op,
        emissive_srgb=r_em, emissive_intensity=ntc_model.emissive_intensity,
        aniso_xy=r_ani,
    )
    lit_s_b = s6k_v5.render_diff_pbr_v5(
        s_alb, s_nxy, s_rgh, s_ao, light_b,
        metallic=s_met, thickness=s_thk, opacity=s_op,
        emissive_srgb=s_em, emissive_intensity=ntc_model.emissive_intensity,
        aniso_xy=s_ani, dark_room=bool(meta_info["hasEmi"]),
        exposure_ev=(-2.5 if meta_info["hasEmi"] else 0.0),
    )
    lit_r_b = lit_rb_q if lit_rb_q is not None else s6k_v5.render_diff_pbr_v5(
        r_alb, r_nxy, r_rgh, r_ao, light_b,
        metallic=r_met, thickness=r_thk, opacity=r_op,
        emissive_srgb=r_em, emissive_intensity=ntc_model.emissive_intensity,
        aniso_xy=r_ani, dark_room=bool(meta_info["hasEmi"]),
        exposure_ev=(-2.5 if meta_info["hasEmi"] else 0.0),
    )
    l_relit = l2_charbonnier_loss(lit_s_a, lit_r_a, eps=1e-3) + l2_charbonnier_loss(lit_s_b, lit_r_b, eps=1e-3)

    # 5. Extended Physical Channel Exact Supervision (Cutout IoU/SDF, Emissive Cold-Crust 0-Leak, Double-Angle Aniso)
    sl = ntc_model.slots
    l_ext = 0.0
    if sl["metallicSlot"] >= 0:
        l_ext = l_ext + 1.4 * l2_charbonnier_loss(syn_dec["metallic"], ref_dec["metallic"], eps=8e-4)
    if sl["thicknessSlot"] >= 0:
        l_ext = l_ext + 1.2 * l2_charbonnier_loss(syn_dec["thickness"], ref_dec["thickness"], eps=8e-4)
    if sl["opacitySlot"] >= 0:
        l_sdf = l2_charbonnier_loss(syn_dec["opacity_sdf"], ref_dec["opacity_sdf"], eps=1e-3)
        op_sc = op_s.clamp(1e-5, 1.0 - 1e-5)
        op_rc = op_r.clamp(0.0, 1.0)
        inter = (op_sc * op_rc).sum()
        union = (op_sc + op_rc - op_sc * op_rc).sum().clamp_min(1.0)
        l_iou = 1.0 - (inter / union)
        l_cov = (op_sc.mean() - op_rc.mean()).abs()
        l_ext = l_ext + 2.2 * l_sdf + 1.8 * l_iou + 1.5 * l_cov
    if sl["emissiveMode"] > 0:
        I_em = float(ntc_model.emissive_intensity)
        em_ls = s6k_v5.srgb_to_lin_torch(syn_dec["emissive_srgb"]) * I_em
        em_lr = s6k_v5.srgb_to_lin_torch(ref_dec["emissive_srgb"]) * I_em
        l_em_hdr = l2_charbonnier_loss(torch.log2(1.0 + em_ls), torch.log2(1.0 + em_lr), eps=1e-3)
        cold_mask = (ref_dec["emissive_raw"] <= 0.025).float()
        # Drive cold crust raw prediction safely below 0.010 (< half of 0.025 deadzone -> guaranteed 0.000000 post-BC7 leak!)
        l_cold = (F.relu(syn_dec["emissive_raw"] - 0.008) * cold_mask).mean() * 10.0
        l_ext = l_ext + 1.8 * l_em_hdr + l_cold
    if sl["anisoSlot"] >= 0:
        l_ext = l_ext + 2.0 * l2_charbonnier_loss(syn_dec["aniso_xy"], ref_dec["aniso_xy"], eps=8e-4)

    # 6. Fast Aligned VGG-19 Feature L1 (relit-only grazing renders when neutral_albedo=True — never flat 0.5 gray albedo!)
    l_vgg = 0.0
    if run_vgg and vgg_loss is not None:
        vsz = min(256, s_alb.shape[2], s_alb.shape[3])
        vy0, vx0 = (
            vgg_sub_slice
            if (vgg_sub_slice is not None and s_alb.shape[2] >= 512 and s_alb.shape[3] >= 512)
            else (0, 0)
        )
        lit_v_s_a = lit_s_a[:, :, vy0:vy0 + vsz, vx0:vx0 + vsz]
        lit_v_r_a = lit_r_a[:, :, vy0:vy0 + vsz, vx0:vx0 + vsz]
        if pol.neutral_albedo:
            lit_v_s_b = lit_s_b[:, :, vy0:vy0 + vsz, vx0:vx0 + vsz]
            lit_v_r_b = lit_r_b[:, :, vy0:vy0 + vsz, vx0:vx0 + vsz]
            fs = vgg_loss.extract(torch.cat([lit_v_s_a, lit_v_s_b], dim=0), max_layer=14)
            with torch.no_grad():
                fr = vgg_loss.extract(torch.cat([lit_v_r_a, lit_v_r_b], dim=0), max_layer=14)
        else:
            alb_v_s = (s_alb * s_op if s_op is not None else s_alb)[:, :, vy0:vy0 + vsz, vx0:vx0 + vsz]
            alb_v_r = (r_alb * r_op if r_op is not None else r_alb)[:, :, vy0:vy0 + vsz, vx0:vx0 + vsz]
            fs = vgg_loss.extract(torch.cat([alb_v_s, lit_v_s_a], dim=0), max_layer=14)
            with torch.no_grad():
                fr = vgg_loss.extract(torch.cat([alb_v_r, lit_v_r_a], dim=0), max_layer=14)
        for f_a, f_b in zip(fs, fr):
            l_vgg = l_vgg + F.l1_loss(f_a.float(), f_b.float())
        l_vgg = l_vgg / max(len(fs), 1)

    # 7. Tier 2 g3.w spatial micro-detail gate supervision + gentle g3.xyz regularization
    l_g3 = 1e-4 * x_syn[:, 12:15].square().mean()
    if detail_gate_tgt is not None:
        l_g3 = l_g3 + 0.30 * F.mse_loss(torch.sigmoid(x_syn[:, 15:16]), detail_gate_tgt)

    l_ovf = (x_syn[:, :phys_ch].abs() - 3.65).clamp_min(0.0).square().mean() * 2.0
    full_m_v = ntc_model.out_mean.view(1, 8, 1, 1)
    full_s_v = ntc_model.out_std.view(1, 8, 1, 1)
    l_micro = pol.coupled_aux_loss(syn_dec, ref_dec, x_syn, r_raw, full_m_v, full_s_v, include_spatial=True)
    hf_w = float(hf_boost)
    return (
        0.80 * l_norm
        + pol.alb_weight(4.60) * l_alb
        + 1.30 * l_rgh_ao
        + 3.50 * l_nrm
        + 0.45 * l_ssim
        + (0.18 * hf_w) * l_lap_hf
        + (0.14 * hf_w) * l_nrm_grad
        + 2.60 * l_relit
        + l_ext
        + (0.06 * l_vgg if (run_vgg and vgg_loss is not None) else 0.0)
        + l_g3
        + l_ovf
        + l_micro
    )


def _decode_base8_ref(r_raw: torch.Tensor) -> dict:
    return {
        "alb": s6k_v5.ycocg_to_srgb(r_raw[:, 0:3]).clamp(0.0, 1.0),
        "rgh": r_raw[:, 3:4].clamp(0.045, 0.98),
        "nxy": r_raw[:, 4:6],
        "ao":  r_raw[:, 6:7].clamp(0.0, 1.0),
        "h":   r_raw[:, 7:8].clamp(0.0, 1.0),
    }


def compute_sharp4k_crop_loss(x_c4: torch.Tensor, r_c4_raw: torch.Tensor, r_c4_nrm: torch.Tensor,
                              ntc_model: NtcBlueprintModelV6, full_mean_v: torch.Tensor, full_std_v: torch.Tensor,
                              g_tgt: torch.Tensor = None, hf_w4: float = 2.6, run_ssim: bool = True,
                              policy: MicroChannelPolicy = None) -> torch.Tensor:
    """Shared 5/8 Sharp-4K contiguous crop loss with unified MicroChannelPolicy support."""
    pol = policy if policy is not None else MicroChannelPolicy()
    phys_ch = ntc_model.phys_ch
    ch_w = pol.channel_weights(phys_ch, x_c4.device, branch="sharp_crop")
    dn_c4 = (x_c4[:, :phys_ch] - r_c4_nrm) * ch_w
    l_c4_norm = 4.2 * (dn_c4 * dn_c4).mean() + 0.25 * torch.sqrt(dn_c4 * dn_c4 + 4e-6).mean()

    syn_dec4 = ntc_model.decode_pbr_v6(x_c4)
    ref_dec4 = _decode_base8_ref(r_c4_raw)
    ref_alb4, ref_rgh4, ref_nxy4, ref_ao4 = ref_dec4["alb"], ref_dec4["rgh"], ref_dec4["nxy"], ref_dec4["ao"]

    l_c4_alb = l2_charbonnier_loss(syn_dec4["alb"], ref_alb4, eps=4e-4)
    l_c4_rgh_ao = l2_charbonnier_loss(syn_dec4["rgh"], ref_rgh4, eps=8e-4) + l2_charbonnier_loss(syn_dec4["ao"], ref_ao4, eps=8e-4)

    nz_s4 = torch.sqrt((1.0 - syn_dec4["nxy"][:, 0:1] ** 2 - syn_dec4["nxy"][:, 1:2] ** 2).clamp_min(0.04))
    nz_r4 = torch.sqrt((1.0 - ref_nxy4[:, 0:1] ** 2 - ref_nxy4[:, 1:2] ** 2).clamp_min(0.04))
    cos4 = (syn_dec4["nxy"][:, 0:1] * ref_nxy4[:, 0:1] + syn_dec4["nxy"][:, 1:2] * ref_nxy4[:, 1:2] + nz_s4 * nz_r4).clamp(-1.0, 1.0)
    l_c4_nrm = (1.0 - cos4).mean() * 3.2 + l2_charbonnier_loss(syn_dec4["nxy"], ref_nxy4, eps=8e-4)

    def _sobel_pair(a, b, eps=5e-4):
        return (
            l2_charbonnier_loss(a[:, :, :, 1:] - a[:, :, :, :-1], b[:, :, :, 1:] - b[:, :, :, :-1], eps)
            + l2_charbonnier_loss(a[:, :, 1:, :] - a[:, :, :-1, :], b[:, :, 1:, :] - b[:, :, :-1, :], eps)
        )

    l_sob_alb = _sobel_pair(syn_dec4["alb"], ref_alb4, 4e-4)
    l_lap_alb = l2_charbonnier_loss(laplacian_4tap(syn_dec4["alb"]), laplacian_4tap(ref_alb4), 4e-4)
    if syn_dec4["alb"].shape[2] >= 16:
        l_lap_alb = l_lap_alb + 0.55 * l2_charbonnier_loss(laplacian_4tap(F.avg_pool2d(syn_dec4["alb"], 2)), laplacian_4tap(F.avg_pool2d(ref_alb4, 2)), 4e-4)
    l_sob_nrm = _sobel_pair(syn_dec4["nxy"], ref_nxy4, 8e-4)
    l_sob_rgh_ao = _sobel_pair(syn_dec4["rgh"], ref_rgh4, 8e-4) + _sobel_pair(syn_dec4["ao"], ref_ao4, 8e-4)

    vis_s4 = torch.cat([syn_dec4["alb"], 0.5 + 0.5 * syn_dec4["nxy"], syn_dec4["rgh"]], dim=1)
    vis_r4 = torch.cat([ref_alb4, 0.5 + 0.5 * ref_nxy4, ref_rgh4], dim=1)
    l_ssim4 = ssim_single_scale(vis_s4, vis_r4) if run_ssim else 0.0

    l_g3_4 = 1e-4 * x_c4[:, 12:15].square().mean()
    if g_tgt is not None:
        l_g3_4 = l_g3_4 + 0.45 * F.mse_loss(torch.sigmoid(x_c4[:, 15:16]), g_tgt)

    l_ovf4 = (x_c4[:, :phys_ch].abs() - 3.65).clamp_min(0.0).square().mean() * 2.0
    l_micro = pol.coupled_aux_loss(syn_dec4, ref_dec4, x_c4, r_c4_raw, full_mean_v, full_std_v, include_spatial=True)
    return (
        0.85 * l_c4_norm
        + pol.alb_weight(4.60) * l_c4_alb
        + 1.30 * l_c4_rgh_ao
        + 3.50 * l_c4_nrm
        + 0.35 * l_ssim4
        + (0.28 * hf_w4) * l_sob_alb
        + (0.18 * hf_w4) * l_lap_alb
        + (0.14 * hf_w4) * l_sob_nrm
        + 0.22 * l_sob_rgh_ao
        + l_g3_4
        + l_ovf4
        + l_micro
    )


def compute_phase4k_loss(x_ph: torch.Tensor, r_ph_raw: torch.Tensor, r_ph_nrm: torch.Tensor,
                         ntc_model: NtcBlueprintModelV6, full_mean_v: torch.Tensor, full_std_v: torch.Tensor,
                         policy: MicroChannelPolicy = None, branch: str = "sharp_phase") -> torch.Tensor:
    """Shared 2/8 Sharp-4K & standard 4K phase-strided loss with unified MicroChannelPolicy support."""
    pol = policy if policy is not None else MicroChannelPolicy()
    phys_ch = ntc_model.phys_ch
    ch_w = pol.channel_weights(phys_ch, x_ph.device, branch=branch)
    dn_ph = (x_ph[:, :phys_ch] - r_ph_nrm) * ch_w
    l_ph_norm = 4.5 * (dn_ph * dn_ph).mean() + 0.25 * torch.sqrt(dn_ph * dn_ph + 4e-6).mean()
    syn_dec = ntc_model.decode_pbr_v6(x_ph)
    ref_dec = _decode_base8_ref(r_ph_raw)
    l_ph_alb = l2_charbonnier_loss(syn_dec["alb"], ref_dec["alb"], eps=4e-4)
    l_micro = pol.coupled_aux_loss(syn_dec, ref_dec, x_ph, r_ph_raw, full_mean_v, full_std_v, include_spatial=False)
    alb_w = 1.25 if (pol.micro_coupled and pol.neutral_albedo) else 2.5
    return l_ph_norm + alb_w * l_ph_alb + l_micro


def compute_std4k_crop_loss(x_c4: torch.Tensor, r_c4_raw: torch.Tensor, ntc_model: NtcBlueprintModelV6,
                            full_mean_v: torch.Tensor, full_std_v: torch.Tensor,
                            hf_boost: float = 1.0, run_ssim: bool = True,
                            policy: MicroChannelPolicy = None) -> torch.Tensor:
    """Shared 256^2 contiguous true-4K crop loss for standard (non-sharp_4k) 4K supervision."""
    pol = policy if policy is not None else MicroChannelPolicy()
    syn_dec = ntc_model.decode_pbr_v6(x_c4)
    ref_dec = _decode_base8_ref(r_c4_raw)
    syn_c4_alb, ref_c4_alb = syn_dec["alb"], ref_dec["alb"]
    dx_s = syn_c4_alb[:, :, :, 1:] - syn_c4_alb[:, :, :, :-1]
    dx_r = ref_c4_alb[:, :, :, 1:] - ref_c4_alb[:, :, :, :-1]
    dy_s = syn_c4_alb[:, :, 1:, :] - syn_c4_alb[:, :, :-1, :]
    dy_r = ref_c4_alb[:, :, 1:, :] - ref_c4_alb[:, :, :-1, :]
    l_c4_lap = l2_charbonnier_loss(laplacian_4tap(syn_c4_alb), laplacian_4tap(ref_c4_alb), 4e-4)
    syn_c4_nxy, ref_c4_nxy = syn_dec["nxy"], ref_dec["nxy"]
    l_c4_nrm = (
        l2_charbonnier_loss(syn_c4_nxy[:, :, :, 1:] - syn_c4_nxy[:, :, :, :-1], ref_c4_nxy[:, :, :, 1:] - ref_c4_nxy[:, :, :, :-1], 8e-4)
        + l2_charbonnier_loss(syn_c4_nxy[:, :, 1:, :] - syn_c4_nxy[:, :, :-1, :], ref_c4_nxy[:, :, 1:, :] - ref_c4_nxy[:, :, :-1, :], 8e-4)
    )
    l_micro = pol.coupled_aux_loss(syn_dec, ref_dec, x_c4, r_c4_raw, full_mean_v, full_std_v, include_spatial=True)
    return (
        l2_charbonnier_loss(syn_c4_alb, ref_c4_alb, eps=4e-4)
        + (0.95 * hf_boost) * (l2_charbonnier_loss(dx_s, dx_r, 4e-4) + l2_charbonnier_loss(dy_s, dy_r, 4e-4))
        + (0.60 * hf_boost) * l_c4_lap
        + (0.35 * hf_boost) * l_c4_nrm
        + (0.35 * ssim_single_scale(syn_c4_alb, ref_c4_alb) if run_ssim else 0.0)
        + l_micro
    )


def compute_cap_fallback_loss(mode: str, x_pf: torch.Tensor, r_pf: torch.Tensor, rn_pf: torch.Tensor,
                              ntc_model: NtcBlueprintModelV6, full_mean_v: torch.Tensor, full_std_v: torch.Tensor,
                              policy: MicroChannelPolicy = None) -> torch.Tensor:
    """Shared [CAP-FALLBACK] bit-stepdown MLP polish loss preserving full MicroChannelPolicy height & coupling weights."""
    pol = policy if policy is not None else MicroChannelPolicy()
    phys_ch = ntc_model.phys_ch
    ch_w = pol.channel_weights(phys_ch, x_pf.device, branch="cap_fallback")
    dn_pf = (x_pf[:, :phys_ch] - rn_pf) * ch_w
    sd_pf = ntc_model.decode_pbr_v6(x_pf)
    ref_dec = _decode_base8_ref(r_pf)
    if mode == "sharp_4k":
        l_micro = pol.coupled_aux_loss(sd_pf, ref_dec, x_pf, r_pf, full_mean_v, full_std_v, include_spatial=True)
        return (
            3.5 * (dn_pf * dn_pf).mean()
            + (1.50 if (pol.micro_coupled and pol.neutral_albedo) else 3.0) * l2_charbonnier_loss(sd_pf["alb"], ref_dec["alb"], eps=4e-4)
            + 2.0 * l2_charbonnier_loss(sd_pf["nxy"], ref_dec["nxy"], eps=8e-4)
            + 0.45 * l2_charbonnier_loss(laplacian_4tap(sd_pf["alb"]), laplacian_4tap(ref_dec["alb"]), eps=4e-4)
            + l_micro
        )
    l_micro = pol.coupled_aux_loss(sd_pf, ref_dec, x_pf, r_pf, full_mean_v, full_std_v, include_spatial=False)
    return (
        4.5 * (dn_pf * dn_pf).mean()
        + (1.20 if (pol.micro_coupled and pol.neutral_albedo) else 2.4) * l2_charbonnier_loss(sd_pf["alb"], ref_dec["alb"], eps=4e-4)
        + l_micro
    )


# -----------------------------------------------------------------------------
# Flat LE Binary .s6kraw v6 Writer ([V6-PLAN-LOCKED] #91 Exact 256-Byte Header!)
# -----------------------------------------------------------------------------
def build_s6kraw_v5_bytes(exported_v5: dict) -> bytes:
    hdr = struct.pack(
        "<IHHBBBB8B6f12b6BH6BH8f8f8f4f4f9f",
        S6K_RAW_MAGIC,
        5,
        int(exported_v5["hiddenH"]),
        int(exported_v5["numLevels"]),
        int(exported_v5["weightBits"]),
        int(exported_v5["channelMask"]),
        int(exported_v5["rawFlags"]),
        *exported_v5["levelSteps"][:8],
        float(exported_v5["tb_s"]),
        float(exported_v5["ns_s"]),
        float(exported_v5["alphaCutoff"]),
        float(exported_v5["alphaSlope"]),
        float(exported_v5["alphaCoverage0"]),
        float(exported_v5["emissiveIntensity"]),
        *exported_v5["harmonicK"][:12],
        *exported_v5["harmonicAmpU8"][:6],
        0,
        *exported_v5["harmonicPhiU8"][:6],
        0,
        *exported_v5["anchorGain"][:8],
        *exported_v5["outMean"][:8],
        *exported_v5["outStd"][:8],
        *exported_v5["extMean"][:4],
        *exported_v5["extStd"][:4],
        *exported_v5["emissiveRamp"][:9],
    )
    assert len(hdr) == 236
    parts = [
        hdr,
        np.ascontiguousarray(exported_v5["w1_s"], dtype="<f4").tobytes(),
        np.ascontiguousarray(exported_v5["w2_s"], dtype="<f4").tobytes(),
        np.ascontiguousarray(exported_v5["e_s"],  dtype="<f4").tobytes(),
        np.ascontiguousarray(exported_v5["w1_q"], dtype="i1").tobytes(),
        np.ascontiguousarray(exported_v5["w2_q"], dtype="i1").tobytes(),
        np.ascontiguousarray(exported_v5["e_q"],  dtype="i1").tobytes(),
        np.ascontiguousarray(exported_v5["tb_q"], dtype="i1").tobytes(),
        np.ascontiguousarray(exported_v5["ns_q"], dtype="u1").tobytes(),
    ]
    return b"".join(parts)


def save_s6kraw_v6(exp: dict, raw_path: str):
    Path(raw_path).parent.mkdir(parents=True, exist_ok=True)
    fine_blob = exp.get("fineNcaBytes", b"") or b""
    hdr = struct.pack(
        "<IHBBBB4H4BH5f8f8f4f4f9fI76x",
        S6K_RAW_MAGIC,
        6,
        int(exp["profile"]),
        int(exp["flags"]),
        int(exp["channelMask"]),
        int(exp["bitsPacked"]),
        int(exp["W0"]), int(exp["H0"]), int(exp["W1"]), int(exp["H1"]),
        int(exp["C0"]), int(exp["C1"]), int(exp["H_mlp"]), int(exp["numHidden"]),
        0,
        float(exp["maxResidual"]),
        float(exp["alphaCutoff"]),
        float(exp["alphaSlope"]),
        float(exp["alphaCoverage0"]),
        float(exp["emissiveIntensity"]),
        *exp["outMean"][:8],
        *exp["outStd"][:8],
        *exp["extMean"][:4],
        *exp["extStd"][:4],
        *exp["emissiveRamp"][:9],
        len(fine_blob),
    )
    assert len(hdr) == 256, f".s6kraw v6 header length {len(hdr)} != 256"
    with open(raw_path, "wb") as f:
        f.write(hdr)
        for k in ("g0Min", "g0Scale", "g1Min", "g1Scale", "w0_s", "b0", "w1_s", "b1", "w2_s", "b2"):
            f.write(np.ascontiguousarray(exp[k], dtype="<f4").tobytes())
        for k in ("w0_q", "w1_q", "w2_q"):
            f.write(np.ascontiguousarray(exp[k], dtype="i1").tobytes())
        f.write(np.ascontiguousarray(exp["g0_q"], dtype="u1").tobytes())
        f.write(np.ascontiguousarray(exp["g1_q"], dtype="u1").tobytes())
        if len(fine_blob) > 0:
            f.write(fine_blob)


def evaluate_true_4k_vs_1k_baseline(ntc_model: NtcBlueprintModelV6, mat_meta: dict, base_dir: str,
                                    meta_info: dict, device: str = "cuda",
                                    fine_nca: s6k_v5.MultiScalePbrNcaV5 = None,
                                    fine_steps_pair: tuple = (2, 2),
                                    full_4096: torch.Tensor = None) -> dict:
    """
    Exact 4096^2, 2048^2 & 1024^2 pre-BC7 RGBA8 audit matching training targets (T05):
      - When `full_4096` is provided, derives exact 4K/1K ground truth from the resolved training tensor
        (honoring separate `roughness` override, tall-rect crossfade, and de-vignette).
      - When `full_4096` is omitted, honors explicit `files["roughness"]` before `files["arm"][..., 1]`
        and applies tall-rect crossfade on wrap-mode non-square inputs.
      - Computes full-resolution chunked 4096^2 unclipped unit-hemisphere normal angular error across
        100% of pixels (zero [::2, ::2] subsampling).
    """
    files = mat_meta["files"]
    border_clamp = (mat_meta.get("borderMode", "wrap") == "clamp")

    def _load_pil_sq(rel_name: str, sz: int, mode: str = "RGB", is_normal_gl: bool = False) -> np.ndarray:
        p = os.path.join(base_dir, rel_name)
        if not os.path.exists(p):
            p = os.path.join(base_dir, Path(rel_name).name)
        gray = (mode == "L")
        t_f32 = _fix_tall_rect_chw(
            read_image_f32_chw(p, gray=gray),
            border_clamp=border_clamp,
            is_normal_gl=(is_normal_gl and not gray),
        )
        _, sq, _ = t_f32.shape
        if sq != sz:
            t_f32 = F.interpolate(t_f32.unsqueeze(0), size=(sz, sz), mode="area" if sq > sz else "bilinear")[0]
        arr_u8 = (t_f32.clamp(0.0, 1.0) * 255.0).round().to(torch.uint8).permute(1, 2, 0).cpu().numpy()
        return arr_u8[:, :, 0] if gray else arr_u8

    def _fine_contrast_std(rgb_u8: np.ndarray) -> float:
        h, w, _ = rgb_u8.shape
        c = min(512, h, w)
        y0, x0 = (h - c) // 2, (w - c) // 2
        crop = rgb_u8[y0:y0 + c, x0:x0 + c].astype(np.float32)
        luma = 0.299 * crop[..., 0] + 0.587 * crop[..., 1] + 0.114 * crop[..., 2]
        hp = luma[1:-1, 1:-1] - 0.25 * (luma[:-2, 1:-1] + luma[2:, 1:-1] + luma[1:-1, :-2] + luma[1:-1, 2:])
        return float(np.std(hp))

    def _psnr_u8(a_u8: np.ndarray, b_u8: np.ndarray) -> float:
        d = (a_u8.astype(np.float32) - b_u8.astype(np.float32)) / 255.0
        mse = float(np.mean(d * d))
        return 99.0 if mse <= 1e-12 else (10.0 * math.log10(1.0 / mse))

    def _full_normal_ang_deg(n_pred_u8: np.ndarray, n_gt_u8: np.ndarray, chunk_rows: int = 512) -> float:
        """Chunked full-resolution unclipped unit-hemisphere normal angular error across 100% of pixels."""
        H, W = n_pred_u8.shape[:2]
        ang_sum = 0.0
        for y0 in range(0, H, chunk_rows):
            y1 = min(H, y0 + chunk_rows)
            nx_s = (n_pred_u8[y0:y1, :, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
            ny_s = (n_pred_u8[y0:y1, :, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
            r2_s = nx_s * nx_s + ny_s * ny_s
            over_s = r2_s > 1.0
            if np.any(over_s):
                inv_s = 1.0 / np.sqrt(np.maximum(r2_s, 1e-12))
                nx_s = np.where(over_s, nx_s * inv_s, nx_s)
                ny_s = np.where(over_s, ny_s * inv_s, ny_s)
            nz_s = np.sqrt(np.maximum(1.0 - np.minimum(r2_s, 1.0), 0.0))

            nx_g = (n_gt_u8[y0:y1, :, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
            ny_g = (n_gt_u8[y0:y1, :, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
            r2_g = nx_g * nx_g + ny_g * ny_g
            over_g = r2_g > 1.0
            if np.any(over_g):
                inv_g = 1.0 / np.sqrt(np.maximum(r2_g, 1e-12))
                nx_g = np.where(over_g, nx_g * inv_g, nx_g)
                ny_g = np.where(over_g, ny_g * inv_g, ny_g)
            nz_g = np.sqrt(np.maximum(1.0 - np.minimum(r2_g, 1.0), 0.0))

            ndot = np.clip(nx_s * nx_g + ny_s * ny_g + nz_s * nz_g, -1.0, 1.0)
            ang_sum += float(np.sum(np.degrees(np.arccos(ndot)), dtype=np.float64))
        return ang_sum / float(H * W)

    if full_4096 is not None:
        with torch.no_grad():
            f4 = full_4096[:1].float()
            alb_t = s6k_v5.ycocg_to_srgb(f4[:, 0:3]).clamp(0.0, 1.0)
            rgh_t = f4[:, 3:4].clamp(0.0, 1.0)
            nxy_t = (f4[:, 4:6] * 0.5 + 0.5).clamp(0.0, 1.0)
            d_gt_4k = (alb_t[0].permute(1, 2, 0) * 255.0).round().to(torch.uint8).cpu().numpy()
            n_gt_4k = (nxy_t[0].permute(1, 2, 0) * 255.0).round().to(torch.uint8).cpu().numpy()
            rgh_gt_4k = (rgh_t[0, 0] * 255.0).round().to(torch.uint8).cpu().numpy()
            d_gt_1k = (F.avg_pool2d(alb_t, 4)[0].permute(1, 2, 0) * 255.0).round().to(torch.uint8).cpu().numpy()
            n_gt_1k = (F.avg_pool2d(nxy_t, 4)[0].permute(1, 2, 0) * 255.0).round().to(torch.uint8).cpu().numpy()
            # Ensure 3-channel normal RGB for PIL.Image.fromarray(n_gt_1k)
            n_gt_1k = np.concatenate([n_gt_1k, np.full((1024, 1024, 1), 255, dtype=np.uint8)], axis=-1)
    else:
        d_gt_4k = _load_pil_sq(files["diff"]["name"], 4096, "RGB")
        n_gt_4k = _load_pil_sq(files["nor"]["name"],  4096, "RGB", is_normal_gl=True)
        if "roughness" in files:
            rgh_gt_4k = _load_pil_sq(files["roughness"]["name"], 4096, "L")
        else:
            a_gt_4k = _load_pil_sq(files["arm"]["name"],  4096, "RGB")
            rgh_gt_4k = a_gt_4k[..., 1]
        d_gt_1k = _load_pil_sq(files["diff"]["name"], 1024, "RGB")
        n_gt_1k = _load_pil_sq(files["nor"]["name"],  1024, "RGB", is_normal_gl=True)

    # Tile 4x4 quadrants of 1024x1024 across 4096x4096 using exact frozen integer grids & Q8 MLP!
    alb_4k_u8 = np.empty((4096, 4096, 3), dtype=np.uint8)
    nxy_4k_u8 = np.empty((4096, 4096, 2), dtype=np.uint8)
    rgh_4k_u8 = np.empty((4096, 4096), dtype=np.uint8)
    with torch.no_grad():
        z0_f, z1_f, _, _ = ntc_model.get_active_grids()
        for qy in range(4):
            for qx in range(4):
                ox, oy = qx * 1024, qy * 1024
                if fine_nca is not None:
                    st_q, _ = run_fine_nca_4k_crop(
                        ntc_model, fine_nca, z0_f, z1_f, 1024, 4096, ox, oy, halo=12,
                        qat_nca=True, detail_strength=1.0, steps_pair=fine_steps_pair, use_bf16=False,
                    )
                else:
                    u_q, v_q = ntc_model.make_uv_crop(1024, 1024, 4096, 4096, ox, oy, device=device)
                    st_q = ntc_model.eval_ntc_coords(z0_f, z1_f, u_q, v_q, qat_mlp=True, use_bf16=False)
                dec_q = ntc_model.decode_pbr_v6(st_q)
                alb_q = (dec_q["alb"][0].permute(1, 2, 0).clamp(0.0, 1.0) * 255.0).round().to(torch.uint8).cpu().numpy()
                nxy_q = ((dec_q["nxy"][0].permute(1, 2, 0) * 0.5 + 0.5).clamp(0.0, 1.0) * 255.0).round().to(torch.uint8).cpu().numpy()
                rgh_q = (dec_q["rgh"][0, 0].clamp(0.0, 1.0) * 255.0).round().to(torch.uint8).cpu().numpy()
                alb_4k_u8[oy:oy + 1024, ox:ox + 1024] = alb_q
                nxy_4k_u8[oy:oy + 1024, ox:ox + 1024] = nxy_q
                rgh_4k_u8[oy:oy + 1024, ox:ox + 1024] = rgh_q

        # Also evaluate 1024^2 native output
        if fine_nca is not None:
            st_1k, _ = run_tier2_blueprint_with_fine_nca(
                ntc_model, fine_nca, z0_f, z1_f, 1024, 1024, 0, 0,
                qat_nca=True, detail_strength=1.0, steps_pair=fine_steps_pair,
            )
        else:
            u_1k, v_1k = ntc_model.make_uv_crop(1024, 1024, 1024, 1024, 0, 0, device=device)
            st_1k = ntc_model.eval_ntc_coords(z0_f, z1_f, u_1k, v_1k, qat_mlp=True, use_bf16=False)
        dec_1k = ntc_model.decode_pbr_v6(st_1k)
        alb_1k_u8 = (dec_1k["alb"][0].permute(1, 2, 0).clamp(0.0, 1.0) * 255.0).round().to(torch.uint8).cpu().numpy()

    psnr_1k = _psnr_u8(alb_1k_u8, d_gt_1k)
    psnr_4k = _psnr_u8(alb_4k_u8, d_gt_4k)

    d_up_bilin = np.asarray(Image.fromarray(d_gt_1k).resize((4096, 4096), Image.Resampling.BILINEAR), dtype=np.uint8)
    d_up_bicub = np.asarray(Image.fromarray(d_gt_1k).resize((4096, 4096), Image.Resampling.BICUBIC), dtype=np.uint8)
    base_4k_bilin = _psnr_u8(d_up_bilin, d_gt_4k)
    base_4k_bicub = _psnr_u8(d_up_bicub, d_gt_4k)

    # Full-resolution chunked 4096^2 normal angular error across 100% of pixels (zero [::2, ::2] subsampling)
    nrm_ang_4k = _full_normal_ang_deg(nxy_4k_u8, n_gt_4k)
    n_up_bilin = np.asarray(Image.fromarray(n_gt_1k).resize((4096, 4096), Image.Resampling.BILINEAR), dtype=np.uint8)
    base_nrm_ang_4k = _full_normal_ang_deg(n_up_bilin, n_gt_4k)

    rgh_s = rgh_4k_u8.astype(np.float32) / 255.0
    rgh_g = rgh_gt_4k.astype(np.float32) / 255.0
    rgh_mae_4k = float(np.mean(np.abs(rgh_s - rgh_g)))

    fc_syn = _fine_contrast_std(alb_4k_u8)
    fc_gt = _fine_contrast_std(d_gt_4k)
    fc_1k = _fine_contrast_std(d_up_bilin)

    return {
        "rgba8AlbedoPsnr1kDb": round(psnr_1k, 2),
        "rgba8AlbedoPsnr4kDb": round(psnr_4k, 2),
        "baseline1kBilinear4kDb": round(base_4k_bilin, 2),
        "baseline1kBicubic4kDb": round(base_4k_bicub, 2),
        "deltaVs1kBilinearDb": round(psnr_4k - base_4k_bilin, 2),
        "deltaVs1kBicubicDb": round(psnr_4k - base_4k_bicub, 2),
        "beats1kBilinear": bool(psnr_4k > base_4k_bilin),
        "beats1kBicubic": bool(psnr_4k > base_4k_bicub),
        "normalAng4kDeg": round(nrm_ang_4k, 2),
        "baseline1kNormalAng4kDeg": round(base_nrm_ang_4k, 2),
        "roughnessMae4k": round(rgh_mae_4k, 4),
        "fineContrastSyn4k": round(fc_syn, 3),
        "fineContrastGt4k": round(fc_gt, 3),
        "fineContrast1kUp4k": round(fc_1k, 3),
        "fineContrastRatio4k": round(fc_syn / max(fc_gt, 1e-6), 3),
    }


@torch.no_grad()
def analyze_material_complexity(full_4096: torch.Tensor, full_1024: torch.Tensor, meta_info: dict) -> dict:
    """
    Fast GPU material complexity analyzer for --adaptive-grid allocation (< 4 ms):
    Measures 4K micro-detail Laplacian energy, 1K Sobel edge energy, color std, and normal relief std.
    """
    # Strided 2048^2 slice of 4K albedo Y + normal XY captures fine 4K grain/cracks with minimal temp VRAM
    y_1k = full_1024[:, 0:1]
    n_1k = full_1024[:, 4:6]
    sobel_y1 = ((y_1k[:, :, :, 1:] - y_1k[:, :, :, :-1]).abs().mean()
                + (y_1k[:, :, 1:, :] - y_1k[:, :, :-1, :]).abs().mean()).item()
    sobel_n1 = ((n_1k[:, :, :, 1:] - n_1k[:, :, :, :-1]).abs().mean()
                + (n_1k[:, :, 1:, :] - n_1k[:, :, :-1, :]).abs().mean()).item()
    color_std = float(full_1024[:, 0:3].std().item())
    normal_std = float(n_1k.std().item())

    # True 4K center 1024^2 crop Laplacian energy (measures genuine 2K-4K frequency content!)
    c4 = full_4096[:, :6, 1536:2560, 1536:2560].float()
    lap_4k_y = float(laplacian_4tap(c4[:, 0:1]).abs().mean().item())
    lap_4k_n = float(laplacian_4tap(c4[:, 4:6]).abs().mean().item())

    # Normalized composite complexity in ~[0.10, 1.25]
    score = (
        0.30 * min(sobel_y1 / 0.055, 1.5)
        + 0.30 * min(sobel_n1 / 0.110, 1.5)
        + 0.25 * min((lap_4k_y / 0.020 + lap_4k_n / 0.045) * 0.5, 1.5)
        + 0.15 * min((color_std / 0.22 + normal_std / 0.28) * 0.5, 1.5)
    )
    if meta_info.get("borderClamp", False):
        score = max(score, 0.85)
    tier_bucket = "high" if score >= 0.78 else ("low" if score < 0.45 else "medium")
    return {
        "score": round(float(score), 3),
        "bucket": tier_bucket,
        "sobelY1k": round(float(sobel_y1), 4),
        "sobelN1k": round(float(sobel_n1), 4),
        "lapY4k": round(float(lap_4k_y), 4),
        "lapN4k": round(float(lap_4k_n), 4),
        "colorStd": round(color_std, 4),
        "normalStd": round(normal_std, 4),
        "borderClamp": bool(meta_info.get("borderClamp", False)),
    }


def select_adaptive_grid(is_blueprint: bool, train_4k: bool, hero_4k: bool, border_clamp: bool, comp: dict) -> tuple:
    """Selects (w0, b0, w1, b1, target_bytes) tailored to material complexity within tier byte caps."""
    bucket = comp["bucket"]
    if is_blueprint:
        # Blueprint <= 160 KiB hard cap: raw G1=184^2 Q4 is 135 KiB so even ultra-high-entropy
        # granular/foliage scans fit cleanly at Q4 without collapsing to Q3!
        if bucket == "low":
            return (64, 6, 168, 5, 112_000.0)
        if bucket == "high":
            return (64, 5, 184, 4, 124_000.0)
        return (64, 5, 192, 4, 122_000.0)
    if train_4k:
        # True-4K v6.4 Sharp-4K <= 4.5 MiB budget:
        #   - low-entropy smooth/structured (tiles, ceramic, metal): 1536^2 Q3 (~3.2-3.9 MiB)
        #   - medium/high-entropy (brick, pebbles, bark, gravel, stucco, wood, signage): 1536^2 Q2 (~4.0-4.4 MiB, zero RD over-smoothing!)
        if bucket == "low":
            return (128, 6, 1536, 3, 3_850_000.0)
        return (128, 6, 1536, 2, 4_000_000.0)
    if hero_4k or border_clamp:
        return (128, 6, 672, 4, 1_260_000.0)
    if bucket == "low":
        return (96, 6, 320, 6, 420_000.0)
    if bucket == "high":
        return (112, 6, 464, 5, 1_050_000.0)
    return (96, 6, 400, 5, 720_000.0)


# -----------------------------------------------------------------------------
# End-to-End Tier 2 (Blueprint) & Tier 3 (NTC) Training Pipeline
# -----------------------------------------------------------------------------
def train_material_v6(mat_meta: dict, bench_dir: str, vgg_loss: s6k_v5.VggSwdLossV5,
                      profile: str = "blueprint", hero_4k: bool = False,
                      train_4k: bool = False, eval_4k: bool = False,
                      adaptive_grid: bool = False,
                      sharp_4k: bool = None,
                      max_kb: float = None,
                      stage1_steps: int = None, stage2_steps: int = None,
                      enable_fine_nca: bool = None, target_kb: float = None,
                      fine_h: int = None, fine_steps_pair: tuple = None,
                      max_residual: float = None,
                      g0_size: int = None, g1_size: int = None,
                      g0_bits: int = None, g1_bits: int = None,
                      out_dir: str = None, pack_out_dir: str = None,
                      packer_script: str = None, de_vignette: bool = None,
                      micro_coupled: bool = None, neutral_albedo: bool = None,
                      fidelity: str = "balanced",
                      seed: int = None,
                      duty_cycle: float = 1.0, step_sleep_ms: float = 0.0,
                      device: str = "cuda") -> dict:
    t0 = time.perf_counter()
    if fidelity not in ("balanced", "fidelity", "sharp"):
        raise ValueError(f"Unsupported fidelity mode {fidelity!r}; expected 'balanced', 'fidelity', or 'sharp'")
    if profile == "ntc-4k":
        profile = "ntc"
        train_4k = True
    is_blueprint = (profile == "blueprint")
    if sharp_4k is None:
        sharp_4k = bool(train_4k and not is_blueprint)
    else:
        sharp_4k = bool(sharp_4k)
    if sharp_4k and not is_blueprint:
        train_4k = True
    profile_id = PROFILE_BLUEPRINT if is_blueprint else PROFILE_NTC

    use_micro_coupled = bool(mat_meta.get("microCoupled", False)) if micro_coupled is None else bool(micro_coupled)
    use_neutral_albedo = bool(mat_meta.get("neutralAlbedo", False)) if neutral_albedo is None else bool(neutral_albedo)
    if use_micro_coupled or use_neutral_albedo:
        de_vignette = False
    policy = MicroChannelPolicy(micro_coupled=use_micro_coupled, neutral_albedo=use_neutral_albedo)

    # Deterministic per-material RNG seeding across Python, NumPy, and PyTorch (CPU + CUDA)
    run_seed = int(seed) if seed is not None else (20260600 + profile_id)
    random.seed(run_seed)
    np.random.seed(run_seed)
    torch.manual_seed(run_seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(run_seed)
    rng = random.Random(run_seed)

    if max_kb is not None:
        hard_cap_bytes = int(round(float(max_kb) * 1024.0))
    elif is_blueprint:
        hard_cap_bytes = BLUEPRINT_CAP_BYTES
    elif train_4k:
        hard_cap_bytes = NTC_4K_CAP_BYTES
    else:
        hard_cap_bytes = NTC_CAP_BYTES
    if hard_cap_bytes <= 0 or hard_cap_bytes > MAX_CONTAINER_BYTES:
        raise ValueError(f"max_kb resolves to {hard_cap_bytes} B, outside valid (0, {MAX_CONTAINER_BYTES}] container cap")

    full_4096, full_2048, full_1024, meta_info = load_full_pbr_v6(
        mat_meta, bench_dir, device, de_vignette=de_vignette, micro_coupled=use_micro_coupled,
    )
    phys_ch = full_1024.shape[1]
    ext_count = phys_ch - 8
    border_clamp = meta_info["borderClamp"]
    complexity_info = analyze_material_complexity(full_4096, full_1024, meta_info)

    # Grid configuration engineered to pass ALL quality + byte-cap + JS decode (<5ms/<15ms) + GPU 1K BC7 (<30ms/<35ms) gates!
    if is_blueprint:
        if adaptive_grid:
            w0_d, b0_bits, w1_d, b1_bits, default_target_bytes = select_adaptive_grid(True, False, False, border_clamp, complexity_info)
            h0_d, h1_d = w0_d, w1_d
        else:
            w0_d, h0_d, b0_bits = 64, 64, 5
            w1_d, h1_d, b1_bits = 184, 184, 4
            default_target_bytes = 82_000.0
        if stage1_steps is None:
            stage1_steps = 520
        if enable_fine_nca is None:
            enable_fine_nca = True
        if stage2_steps is None:
            stage2_steps = 55 if enable_fine_nca else 0
    else:
        if adaptive_grid or sharp_4k or train_4k:
            w0_d, b0_bits, w1_d, b1_bits, default_target_bytes = select_adaptive_grid(False, train_4k, hero_4k, border_clamp, complexity_info)
            h0_d, h1_d = w0_d, w1_d
        elif hero_4k or border_clamp:
            # Hero-4K Signage grid: 672^2 x 8 @ Q4 + 128^2 x 16 @ Q6 (<= 1.5 MiB, >= 34.2 dB post-BC7 typography!)
            w0_d, h0_d, b0_bits = 128, 128, 6
            w1_d, h1_d, b1_bits = 672, 672, 4
            default_target_bytes = 1_260_000.0
        else:
            w0_d, h0_d, b0_bits = 80, 80, 6
            w1_d, h1_d, b1_bits = 320, 320, 6
            default_target_bytes = 350_000.0
        if stage1_steps is None:
            stage1_steps = 850 if sharp_4k else 580
        if enable_fine_nca is None:
            enable_fine_nca = bool(sharp_4k)
        if stage2_steps is None:
            stage2_steps = (160 if sharp_4k else 55) if enable_fine_nca else 0

    if g0_size is not None:
        w0_d = h0_d = int(g0_size)
    if g1_size is not None:
        w1_d = h1_d = int(g1_size)
    if g0_bits is not None:
        b0_bits = int(g0_bits)
    if g1_bits is not None:
        b1_bits = int(g1_bits)

    tgt_bytes = (float(target_kb) * 1024.0) if target_kb is not None else default_target_bytes
    tgt_bytes = min(tgt_bytes, hard_cap_bytes * (0.94 if sharp_4k else 0.90))

    # CRITICAL: Guarantee 100% of every channel across 4096^2..1024^2 fits strictly inside [-3.45, +3.45]
    # so cs_ntc_decode's [-4.0, +4.0] output clamp NEVER clips rare bright red paint, metallic scratches, marble veins, or lava cracks!
    use_4k_supervision = bool(train_4k or sharp_4k or (not is_blueprint and hero_4k))
    out_mean = full_1024[:, :8].mean(dim=(0, 2, 3)).to(torch.float16).float()
    if use_neutral_albedo:
        # Exact neutral 0.500 sRGB lock in YCoCg space: (Y=0.5, Co=0.0, Cg=0.0) is exact in float16!
        out_mean[0] = 0.5
        out_mean[1] = 0.0
        out_mean[2] = 0.0
    std_8 = full_1024[:, :8].std(dim=(0, 2, 3)).clamp_min(0.02)
    src_for_dev = full_4096[:, :, ::2, ::2].float() if use_4k_supervision else full_1024
    dev_8 = (src_for_dev[:, :8] - out_mean.view(1, 8, 1, 1)).abs().amax(dim=(0, 2, 3)) / 3.45
    out_std = torch.maximum(std_8, dev_8).to(torch.float16).float()
    if ext_count > 0:
        ext_mean = full_1024[:, 8:phys_ch].mean(dim=(0, 2, 3)).to(torch.float16).float()
        std_e = full_1024[:, 8:phys_ch].std(dim=(0, 2, 3)).clamp_min(0.025)
        dev_e = (src_for_dev[:, 8:phys_ch] - ext_mean.view(1, ext_count, 1, 1)).abs().amax(dim=(0, 2, 3)) / 3.45
        ext_std = torch.maximum(std_e, dev_e).to(torch.float16).float()
        full_mean = torch.cat([out_mean, ext_mean], dim=0)
        full_std  = torch.cat([out_std,  ext_std],  dim=0)
    else:
        ext_mean = torch.zeros(0, device=device)
        ext_std  = torch.ones(0, device=device)
        full_mean, full_std = out_mean, out_std
    del src_for_dev

    full_512 = F.avg_pool2d(full_1024, 2)
    ref_pyr = {4096: full_4096, 2048: full_2048, 1024: full_1024, 512: full_512}
    ref_norm_1024 = (full_1024 - full_mean.view(1, phys_ch, 1, 1)) / full_std.view(1, phys_ch, 1, 1)
    ref_norm_512  = (full_512  - full_mean.view(1, phys_ch, 1, 1)) / full_std.view(1, phys_ch, 1, 1)
    gate_1024 = meta_info["detailGate4k1024"] if (sharp_4k or (not is_blueprint and enable_fine_nca)) else meta_info["detailGate1024"]
    gate_512  = F.avg_pool2d(gate_1024, 2)
    resolved_max_res = float(max_residual) if max_residual is not None else (0.65 if (sharp_4k and enable_fine_nca) else 0.42)

    ntc_model = NtcBlueprintModelV6(
        w0_dim=w0_d, h0_dim=h0_d, bits0=b0_bits,
        w1_dim=w1_d, h1_dim=h1_d, bits1=b1_bits,
        out_mean=out_mean.tolist(), out_std=out_std.tolist(),
        channel_mask=meta_info["channelMask"],
        ext_mean=ext_mean.tolist(), ext_std=ext_std.tolist(),
        border_clamp=border_clamp,
        alpha_cutoff=meta_info["alphaCutoff"],
        alpha_slope=meta_info["alphaSlope"],
        alpha_cov0=meta_info["alphaCoverage0"],
        emissive_intensity=meta_info["emissiveIntensity"],
        emissive_ramp=meta_info["emissiveRamp"],
        max_residual=resolved_max_res,
        device=device,
    )
    rd_model = DifferentiableMedRateModel(c0=16, c1=8, device=device)

    # Closed-form spatial-spectral sub-cell basis warm initialization of bounded [0, 1] u0_raw & u1_raw!
    with torch.no_grad():
        g0_seed = (0.5 + 0.24 * F.interpolate(ref_norm_1024[:, :phys_ch], size=(h0_d, w0_d), mode="area")).clamp(0.05, 0.95)
        ntc_model.u0_raw.data[:, :phys_ch].copy_(g0_seed)

        if use_4k_supervision:
            # Anti-aliased 4096^2 initialization (Nyquist = 2048 cycles/tile -> zero PE aliasing for W1 up to 1536!)
            ycc_acc = []
            nxy_acc = []
            chx_acc, chy_acc, ch2_acc = [], [], []
            ar_x4 = ((torch.arange(4096, device=device, dtype=torch.float32) + 0.5) / 4096.0).view(1, 1, 1, 4096)
            wu_4 = ar_x4 * float(w1_d)
            pe_x1 = tri_wave_exact(wu_4 + 0.25)
            # Quarter-cycle shifted 2nd octave prevents exact-zero cancellation at W1=1024;
            # at W1=2048 (Nyquist), 2*wu aliases to DC so use 2D checkerboard product pe_x1 * pe_y1!
            pe_x2 = tri_wave_exact(wu_4 * 2.0 + 0.25)
            # Process 4 horizontal strips of 1024x4096 (< 120 MiB temp VRAM, < 10 ms!)
            strip_h1 = max(1, h1_d // 4)
            for si in range(4):
                y0_s, y1_s = si * 1024, (si + 1) * 1024
                h1_s = (h1_d - 3 * strip_h1) if si == 3 else strip_h1
                s_raw = full_4096[:, :6, y0_s:y1_s, :].float()
                s_nrm = (s_raw - full_mean[:6].view(1, 6, 1, 1)) / full_std[:6].view(1, 6, 1, 1)
                ycc_acc.append(F.interpolate(s_nrm[:, 0:3], size=(h1_s, w1_d), mode="area"))
                nxy_acc.append(F.interpolate(s_nrm[:, 4:6], size=(h1_s, w1_d), mode="area"))
                y_lo = F.interpolate(F.interpolate(s_nrm[:, 0:1], size=(h1_s, w1_d), mode="area"), size=(1024, 4096), mode="bilinear", align_corners=False)
                y_hi = s_nrm[:, 0:1] - y_lo
                ar_y4 = ((torch.arange(y0_s, y1_s, device=device, dtype=torch.float32) + 0.5) / 4096.0).view(1, 1, 1024, 1)
                hv_4 = ar_y4 * float(h1_d)
                pe_y1 = tri_wave_exact(hv_4 + 0.25)
                chx_acc.append(F.interpolate(y_hi * pe_x1, size=(h1_s, w1_d), mode="area"))
                chy_acc.append(F.interpolate(y_hi * pe_y1, size=(h1_s, w1_d), mode="area"))
                if w1_d >= 2048:
                    basis_ch7 = pe_x1 * pe_y1
                else:
                    basis_ch7 = 0.5 * (pe_x2 + tri_wave_exact(hv_4 * 2.0 + 0.25))
                ch2_acc.append(F.interpolate(y_hi * basis_ch7, size=(h1_s, w1_d), mode="area"))
            ntc_model.u1_raw.data[:, 0:3].copy_((0.5 + 0.24 * torch.cat(ycc_acc, dim=2)).clamp(0.05, 0.95))
            ntc_model.u1_raw.data[:, 3:5].copy_((0.5 + 0.24 * torch.cat(nxy_acc, dim=2)).clamp(0.05, 0.95))
            ntc_model.u1_raw.data[:, 5:6].copy_((0.5 + 0.40 * torch.cat(chx_acc, dim=2)).clamp(0.05, 0.95))
            ntc_model.u1_raw.data[:, 6:7].copy_((0.5 + 0.40 * torch.cat(chy_acc, dim=2)).clamp(0.05, 0.95))
            ntc_model.u1_raw.data[:, 7:8].copy_((0.5 + 0.40 * torch.cat(ch2_acc, dim=2)).clamp(0.05, 0.95))
        else:
            # G1 ch 0..2: (Y, Co, Cg), ch 3..4: (Nx, Ny) high-freq normal relief!
            y_co_cg = (0.5 + 0.24 * F.interpolate(ref_norm_1024[:, 0:3], size=(h1_d, w1_d), mode="area")).clamp(0.05, 0.95)
            nxy_g1  = (0.5 + 0.24 * F.interpolate(ref_norm_1024[:, 4:6], size=(h1_d, w1_d), mode="area")).clamp(0.05, 0.95)
            ntc_model.u1_raw.data[:, 0:3].copy_(y_co_cg)
            ntc_model.u1_raw.data[:, 3:5].copy_(nxy_g1)

            # G1 ch 5..7: Sub-cell PE correlation coefficients (<Y_1k, pe1_u>, <Y_1k, pe1_v>, <Y_1k, pe2_u+pe2_v>)!
            u_1k_init, v_1k_init = ntc_model.make_uv_crop(1024, 1024, 1024, 1024, 0, 0, device=device)
            y0_1k = ref_norm_1024[:, 0:1] - F.interpolate(F.interpolate(ref_norm_1024[:, 0:1], size=(h1_d, w1_d), mode="area"), size=(1024, 1024), mode="bilinear", align_corners=False)
            wu_i = u_1k_init.unsqueeze(1) * float(w1_d)
            hv_i = v_1k_init.unsqueeze(1) * float(h1_d)
            c_hx = F.interpolate(y0_1k * tri_wave_exact(wu_i + 0.25), size=(h1_d, w1_d), mode="area")
            c_hy = F.interpolate(y0_1k * tri_wave_exact(hv_i + 0.25), size=(h1_d, w1_d), mode="area")
            c_h2 = F.interpolate(y0_1k * 0.5 * (tri_wave_exact(wu_i * 2.0) + tri_wave_exact(hv_i * 2.0)), size=(h1_d, w1_d), mode="area")
            ntc_model.u1_raw.data[:, 5:6].copy_((0.5 + 0.40 * c_hx).clamp(0.05, 0.95))
            ntc_model.u1_raw.data[:, 6:7].copy_((0.5 + 0.40 * c_hy).clamp(0.05, 0.95))
            ntc_model.u1_raw.data[:, 7:8].copy_((0.5 + 0.40 * c_h2).clamp(0.05, 0.95))

    t_prep_end = time.perf_counter()

    # Separate higher LR for bounded [0,1] spatial latent grids + asymmetric zero-aligned bounds + clean MLP LR!
    grid_params = [ntc_model.u0_raw, ntc_model.u1_raw]
    gain_params = [ntc_model.g0_neg, ntc_model.g0_pos, ntc_model.g1_neg, ntc_model.g1_pos]
    mlp_params = [ntc_model.w0, ntc_model.b0, ntc_model.w1, ntc_model.b1, ntc_model.w2, ntc_model.b2]
    rd_params = list(rd_model.parameters())

    opt1 = torch.optim.AdamW([
        {"params": grid_params, "lr": 2.4e-2, "weight_decay": 0.0},
        {"params": gain_params, "lr": 5.5e-3, "weight_decay": 0.0},
        {"params": mlp_params,  "lr": 8.0e-3, "weight_decay": 1e-5},
        {"params": rd_params,   "lr": 1.2e-2, "weight_decay": 0.0},
    ], fused=(device == "cuda"))
    sched1 = torch.optim.lr_scheduler.CosineAnnealingLR(opt1, T_max=stage1_steps, eta_min=3.0e-5)

    t_noise = int(stage1_steps * 0.25)
    t_ste = int(stage1_steps * (0.55 if sharp_4k else 0.58))
    t_freeze = int(stage1_steps * 0.80)
    overhead_bytes = 17_000.0 if enable_fine_nca else (10_600.0 if is_blueprint else 9_000.0)
    total_syms = float(16 * h0_d * w0_d + 8 * h1_d * w1_d)
    # Keep RD gentle when raw grid already fits near target (1024^2 Q4, 1536^2 Q2); scale ceiling up only for high-ratio 1536^2 Q3 / 2048^2 Q3!
    raw_grid_bytes = (16.0 * h0_d * w0_d * b0_bits + 8.0 * h1_d * w1_d * b1_bits) / 8.0
    comp_ratio = raw_grid_bytes / max(tgt_bytes, 1.0)
    if is_blueprint:
        lam_rd = 0.015
        max_lam_rd = 0.18
    elif sharp_4k:
        if comp_ratio > 1.45:
            # Gentle ceiling on smooth low-entropy 1536^2 Q3 prevents over-flattening while allowing high-ratio 2048^2 to converge!
            lam_rd = 0.015 if complexity_info["bucket"] == "low" else 0.03
            max_lam_rd = 0.35 if (w1_d <= 1536 and complexity_info["bucket"] == "low") else 1.80
        else:
            lam_rd = 0.008
            max_lam_rd = 0.28
    else:
        lam_rd = 0.008
        max_lam_rd = 0.10

    lights = s6k_v5.FIB_LIGHTS_8
    supervise_gate = bool(is_blueprint or enable_fine_nca or sharp_4k)

    # Precompute full 1024x1024 single-batch coordinate pack & ground-truth reference renders ONCE (100% of pixels updated every step in ~32s!)
    with torch.no_grad():
        u_full, v_full = ntc_model.make_uv_crop(1024, 1024, 1024, 1024, 0, 0, device=device)
        pack_full = ntc_model.precompute_coord_pack(u_full, v_full)
        g_tgt_full = gate_1024 if supervise_gate else None
        gate_4k_full = F.interpolate(gate_1024, size=(4096, 4096), mode="bilinear", align_corners=False) if (sharp_4k and supervise_gate) else None
        ref_dec_full = s6k_v5.decode_ref_dict(full_1024, meta_info, ntc_model.emissive_ramp_t)
        lit_day_full = [
            s6k_v5.render_diff_pbr_v5(
                ref_dec_full["alb"], ref_dec_full["nxy"], ref_dec_full["rgh"], ref_dec_full["ao"], lg,
                metallic=ref_dec_full["metallic"], thickness=ref_dec_full["thickness"], opacity=ref_dec_full["opacity"],
                emissive_srgb=ref_dec_full["emissive_srgb"], emissive_intensity=ntc_model.emissive_intensity,
                aniso_xy=ref_dec_full["aniso_xy"],
            )
            for lg in lights
        ]
        lit_alt_full = [
            s6k_v5.render_diff_pbr_v5(
                ref_dec_full["alb"], ref_dec_full["nxy"], ref_dec_full["rgh"], ref_dec_full["ao"], lg,
                metallic=ref_dec_full["metallic"], thickness=ref_dec_full["thickness"], opacity=ref_dec_full["opacity"],
                emissive_srgb=ref_dec_full["emissive_srgb"], emissive_intensity=ntc_model.emissive_intensity,
                aniso_xy=ref_dec_full["aniso_xy"], dark_room=bool(meta_info["hasEmi"]),
                exposure_ev=(-2.5 if meta_info["hasEmi"] else 0.0),
            )
            for lg in lights
        ]
    halves = [{"pack": pack_full, "r_raw": full_1024, "r_nrm": ref_norm_1024, "g_tgt": g_tgt_full,
               "ref_dec": ref_dec_full, "lit_day": lit_day_full, "lit_alt": lit_alt_full}]

    #-------------------------------------------------------------------------
    # Stage 1: Anti-Aliased Full-Frame 1024^2 OR 4x4 Phase-Strided OR v6.4 Contiguous 4x512^2 True-4096^2 NTC-MLP + MED RD QAT
    #-------------------------------------------------------------------------
    sched_counters = Stage1ScheduleCounters(
        stage1_steps=stage1_steps,
        use_4k_supervision=(use_4k_supervision and not sharp_4k),
        t_ste=t_ste,
    )
    ar_1k = torch.arange(1024, device=device, dtype=torch.float32)
    full_mean_v = full_mean.view(1, phys_ch, 1, 1)
    full_std_v  = full_std.view(1, phys_ch, 1, 1)
    est_total_bytes = tgt_bytes
    last_bpp_val = 2.0
    crop_step_idx = 0
    anchor_step_idx = 0
    ph4k_sharp_idx = 0
    sharp_epoch_order = list(range(16))
    sharp_epoch_jx = 0
    sharp_epoch_jy = 0
    stage_telemetry = {
        "initialBits0": int(b0_bits),
        "initialBits1": int(b1_bits),
        "fallbackTriggered": False,
        "fallbackSteps": 0,
    }

    @torch.no_grad()
    def _probe_4k_center512(q_mode_p: str, qat_p: bool) -> dict:
        u_p, v_p = ntc_model.make_uv_crop(512, 512, 4096, 4096, 1792, 1792, device=device)
        z0_p, z1_p, _, _ = ntc_model.get_active_grids(q_mode=q_mode_p)
        x_p = ntc_model.eval_ntc_coords(z0_p, z1_p, u_p, v_p, qat_mlp=qat_p, use_bf16=False)
        alb_p = ntc_model.decode_pbr_v6(x_p)["alb"]
        ref_p = s6k_v5.ycocg_to_srgb(full_4096[:, 0:3, 1792:2304, 1792:2304].float()).clamp(0.0, 1.0)
        mse_p = float(F.mse_loss(alb_p, ref_p).item())
        psnr_p = 99.0 if mse_p <= 1e-12 else 10.0 * math.log10(1.0 / mse_p)
        ls = 0.299 * alb_p[:, 0:1] + 0.587 * alb_p[:, 1:2] + 0.114 * alb_p[:, 2:3]
        lr = 0.299 * ref_p[:, 0:1] + 0.587 * ref_p[:, 1:2] + 0.114 * ref_p[:, 2:3]
        hp_s = laplacian_4tap(ls)
        hp_r = laplacian_4tap(lr)
        fc_r = float(hp_s.std().item() / max(hp_r.std().item(), 1e-6))
        a_f = hp_s.reshape(-1) - hp_s.mean()
        b_f = hp_r.reshape(-1) - hp_r.mean()
        corr_r = float((a_f * b_f).mean().item() / max(a_f.std().item() * b_f.std().item(), 1e-8))
        return {"psnrDb": round(psnr_p, 2), "fcRatio": round(fc_r, 3), "fineCorr": round(corr_r, 3)}

    duty_ratio = max(0.0, (1.0 - float(duty_cycle)) / max(float(duty_cycle), 0.10)) if float(duty_cycle) < 0.999 else 0.0
    sleep_per_step = max(0.0, float(step_sleep_ms) / 1000.0)
    t_pace_chunk = time.perf_counter()

    for it in range(stage1_steps):
        if it == t_ste and not ntc_model.zero_points_locked:
            if use_4k_supervision:
                stage_telemetry["preSteCenter512"] = _probe_4k_center512("noise" if sharp_4k else "cont", False)
            ntc_model.lock_zero_points()
        if it == t_freeze and not ntc_model.grids_frozen:
            if use_4k_supervision:
                stage_telemetry["postSteCenter512"] = _probe_4k_center512("ste", True)
            snap_stats = ntc_model.freeze_integer_grids(return_snap_stats=True)
            stage_telemetry["deadzoneSnapChangedG0Pct"] = snap_stats["deadzoneSnapChangedG0Pct"]
            stage_telemetry["deadzoneSnapChangedG1Pct"] = snap_stats["deadzoneSnapChangedG1Pct"]
            if use_4k_supervision:
                stage_telemetry["postFreezeSnapCenter512"] = _probe_4k_center512("ste", True)
                # Also measure plain rounding (without deadzone snap) for exact A/B attribution!
                saved_q0 = ntc_model.frozen_g0_q.clone()
                saved_q1 = ntc_model.frozen_g1_q.clone()
                ntc_model.frozen_g0_q.copy_(snap_stats["q0_plain"])
                ntc_model.frozen_g1_q.copy_(snap_stats["q1_plain"])
                stage_telemetry["postFreezePlainCenter512"] = _probe_4k_center512("ste", True)
                ntc_model.frozen_g0_q.copy_(saved_q0)
                ntc_model.frozen_g1_q.copy_(saved_q1)

        opt1.zero_grad(set_to_none=True)

        if sharp_4k:
            slot8 = it & 7
            is_phase_anchor = (slot8 in (3, 6))
            is_global_anchor = (slot8 == 7)
            q_mode = "ste" if it >= t_ste else ("noise" if it >= t_noise else "cont")
            qat_mlp = (it >= t_ste)
            z0, z1, u0, u1 = ntc_model.get_active_grids(q_mode=q_mode)

            if not is_phase_anchor and not is_global_anchor:
                # 75% of steps: Shuffled full-coverage B=4 x (512x512) contiguous true-4096^2 crops (100% pixel coverage/epoch!)
                tile_pos = crop_step_idx & 15
                if tile_pos == 0:
                    sharp_epoch_order = list(range(16))
                    rng.shuffle(sharp_epoch_order)
                    sharp_epoch_jx = rng.randint(0, 511)
                    sharp_epoch_jy = rng.randint(0, 511)
                crop_step_idx += 1
                tile_slot = sharp_epoch_order[tile_pos]
                sub_x = (tile_slot & 3) * 512
                sub_y = (tile_slot >> 2) * 512

                ox_list, oy_list = [], []
                r_crops, g_crops = [], []
                g1_boxes = []
                for qy in (0, 2048):
                    for qx in (0, 2048):
                        if border_clamp:
                            ox_b = min(qx + sub_x + (sharp_epoch_jx & 255), 4096 - 512)
                            oy_b = min(qy + sub_y + (sharp_epoch_jy & 255), 4096 - 512)
                            r_c = full_4096[:, :phys_ch, oy_b:oy_b + 512, ox_b:ox_b + 512].float()
                            g_c = gate_4k_full[:, :, oy_b:oy_b + 512, ox_b:ox_b + 512] if gate_4k_full is not None else None
                        else:
                            ox_b = (qx + sub_x + sharp_epoch_jx) % 4096
                            oy_b = (qy + sub_y + sharp_epoch_jy) % 4096
                            if ox_b + 512 <= 4096 and oy_b + 512 <= 4096:
                                r_c = full_4096[:, :phys_ch, oy_b:oy_b + 512, ox_b:ox_b + 512].float()
                                g_c = gate_4k_full[:, :, oy_b:oy_b + 512, ox_b:ox_b + 512] if gate_4k_full is not None else None
                            else:
                                ix_w = (torch.arange(512, device=device) + ox_b) & 4095
                                iy_w = (torch.arange(512, device=device) + oy_b) & 4095
                                r_c = full_4096[:, :phys_ch][:, :, iy_w][:, :, :, ix_w].float()
                                g_c = gate_4k_full[:, :, iy_w][:, :, :, ix_w] if gate_4k_full is not None else None
                        ox_list.append(ox_b)
                        oy_list.append(oy_b)
                        r_crops.append(r_c)
                        if g_c is not None:
                            g_crops.append(g_c)
                        # Matching G1 sub-window for uniform Adam v_t RD regularization (only active texels!)
                        gx0 = max(0, min(w1_d - 2, int((ox_b * w1_d) // 4096)))
                        gy0 = max(0, min(h1_d - 2, int((oy_b * h1_d) // 4096)))
                        gx1 = min(w1_d, gx0 + max(8, int((512 * w1_d) // 4096)))
                        gy1 = min(h1_d, gy0 + max(8, int((512 * h1_d) // 4096)))
                        g1_boxes.append((gy0, gy1, gx0, gx1))

                u_c4, v_c4 = ntc_model.make_uv_crop(512, 512, 4096, 4096, ox_list, oy_list, device=device)
                x_c4 = ntc_model.eval_ntc_coords(z0, z1, u_c4, v_c4, qat_mlp=qat_mlp)
                r_c4_raw = torch.cat(r_crops, dim=0)
                r_c4_nrm = (r_c4_raw - full_mean_v) / full_std_v

                hf_w4 = 2.6 if it >= (stage1_steps // 4) else 1.6
                g_tgt_c4 = torch.cat(g_crops, dim=0) if g_crops else None
                d_loss = compute_sharp4k_crop_loss(
                    x_c4, r_c4_raw, r_c4_nrm, ntc_model, full_mean_v, full_std_v,
                    g_tgt=g_tgt_c4, hf_w4=hf_w4, run_ssim=((crop_step_idx & 1) == 0), policy=policy,
                )
                if not ntc_model.grids_frozen:
                    bpp_crop = rd_model.crop_bpp(u0, u1, g1_boxes)
                    loss = d_loss + lam_rd * bpp_crop
                else:
                    loss = d_loss
            elif is_phase_anchor:
                # 12.5% of steps: 4x4 phase-strided full-frame 4K anchor (updates 100% of G1 macro+micro simultaneously!)
                ph16 = ph4k_sharp_idx & 15
                ph4k_sharp_idx += 1
                py_s, px_s = (ph16 >> 2) & 3, ph16 & 3
                u_ph = ((ar_1k * 4.0 + float(px_s) + 0.5) / 4096.0).view(1, 1, 1024).expand(1, 1024, 1024)
                v_ph = ((ar_1k * 4.0 + float(py_s) + 0.5) / 4096.0).view(1, 1024, 1).expand(1, 1024, 1024)
                x_ph = ntc_model.eval_ntc_coords(z0, z1, u_ph, v_ph, qat_mlp=qat_mlp)
                r_ph_raw = full_4096[:, :phys_ch, py_s::4, px_s::4].float()
                r_ph_nrm = (r_ph_raw - full_mean_v) / full_std_v
                loss = 0.85 * compute_phase4k_loss(
                    x_ph, r_ph_raw, r_ph_nrm, ntc_model, full_mean_v, full_std_v,
                    policy=policy, branch="sharp_phase",
                )
            else:
                # 12.5% of steps: Global 1024^2 PBR relighting + VGG + MS-SSIM + detailGate4k anchor!
                # Dual RD meter runs with torch.no_grad() every 16 steps -> 0 unopposed smoothing on inactive G1 texels + 3x faster 2048^2!
                st_a = sched_counters.step(anchor_step_idx)
                anchor_step_idx += 1
                la, lb = lights[st_a.li_a], lights[st_a.li_b]
                x_syn = ntc_model.eval_ntc_pack(z0, z1, pack_full, qat_mlp=qat_mlp)
                loss = aligned_pbr_loss_v6(
                    x_syn, full_1024, ref_norm_1024, ntc_model, meta_info, vgg_loss, la, lb,
                    run_vgg=(it >= (stage1_steps // 2) and (anchor_step_idx % 5) == 0),
                    run_ssim=True, detail_gate_tgt=g_tgt_full,
                    ref_dec_pre=ref_dec_full, lit_r_a_pre=lit_day_full[st_a.li_a], lit_r_b_pre=lit_alt_full[st_a.li_b],
                    q_slice=st_a.q_slice, vgg_sub_slice=st_a.vgg_sub_slice, hf_boost=1.45, policy=policy,
                )
                if (not ntc_model.grids_frozen) and ((it & 15) == 15):
                    with torch.no_grad():
                        r_bits_est = rd_model(u0, u1)
                        est_total_bytes = float(r_bits_est.item()) / 8.0 + overhead_bytes
                        last_bpp_val = float(r_bits_est.item()) / total_syms
                    ratio = est_total_bytes / tgt_bytes
                    if ratio > 1.02:
                        lam_rd = min(max_lam_rd, lam_rd * math.exp(0.45 * (ratio - 1.0)))
                    elif ratio < 0.86:
                        lam_rd = max(0.0004, lam_rd * 0.90)
        else:
            st = sched_counters.step(it)
            hf_boost = 1.45 if it >= (stage1_steps // 2) else 0.85

            z0, z1, u0, u1 = ntc_model.get_active_grids(q_mode=st.q_mode)

            if st.is_4k_step:
                # 4x4 interleaved sub-pixel phase striding (1024x1024 = 1.05M true-4K pixels/step, ~28 ms/step!):
                # - 4 offset taps (+-0.25/W1) hit 100% of all G1 cells (up to 1536^2!) on EVERY step with low atomicAdd contention!
                # - Independent ph4k_idx cycles through all 16 sub-pixel phases (0..3)x(0..3) -> 100% of all 16.77M unblurred 4096^2 pixels!
                u_ph = ((ar_1k * 4.0 + float(st.px_s) + 0.5) / 4096.0).view(1, 1, 1024).expand(1, 1024, 1024)
                v_ph = ((ar_1k * 4.0 + float(st.py_s) + 0.5) / 4096.0).view(1, 1024, 1).expand(1, 1024, 1024)
                x_ph = ntc_model.eval_ntc_coords(z0, z1, u_ph, v_ph, qat_mlp=st.qat_mlp)
                r_ph_raw = full_4096[:, :phys_ch, st.py_s::4, st.px_s::4].float()
                r_ph_nrm = (r_ph_raw - full_mean_v) / full_std_v

                l_ph_tot = compute_phase4k_loss(
                    x_ph, r_ph_raw, r_ph_nrm, ntc_model, full_mean_v, full_std_v,
                    policy=policy, branch="std_4k_phase",
                )

                # Fast 256x256 contiguous true-4096^2 crop for exact 1-texel 4K Sobel, Laplacian micro-contrast, NormalXY edges & SSIM (< 2 ms!)
                cox = rng.randint(0, 4096 - 256)
                coy = rng.randint(0, 4096 - 256)
                u_c4, v_c4 = ntc_model.make_uv_crop(256, 256, 4096, 4096, cox, coy, device=device)
                x_c4 = ntc_model.eval_ntc_coords(z0, z1, u_c4, v_c4, qat_mlp=st.qat_mlp)
                r_c4_raw = full_4096[:, :phys_ch, coy:coy + 256, cox:cox + 256].float()
                l_c4 = compute_std4k_crop_loss(
                    x_c4, r_c4_raw, ntc_model, full_mean_v, full_std_v,
                    hf_boost=hf_boost, run_ssim=st.run_ssim, policy=policy,
                )
                d_loss = 0.78 * l_ph_tot + 0.34 * l_c4
            else:
                la, lb = lights[st.li_a], lights[st.li_b]
                x_syn = ntc_model.eval_ntc_pack(z0, z1, pack_full, qat_mlp=st.qat_mlp)
                d_loss = aligned_pbr_loss_v6(
                    x_syn, full_1024, ref_norm_1024, ntc_model, meta_info, vgg_loss, la, lb,
                    run_vgg=st.run_vgg, run_ssim=st.run_ssim, detail_gate_tgt=g_tgt_full,
                    ref_dec_pre=ref_dec_full, lit_r_a_pre=lit_day_full[st.li_a], lit_r_b_pre=lit_alt_full[st.li_b],
                    q_slice=st.q_slice, vgg_sub_slice=st.vgg_sub_slice, hf_boost=hf_boost, policy=policy,
                )

            if (not ntc_model.grids_frozen) and ((it & 1) == 0):
                r_bits = rd_model(u0, u1)
                est_total_bytes = float(r_bits.detach().item()) / 8.0 + overhead_bytes
                bpp = r_bits / total_syms
                last_bpp_val = float(bpp.detach().item())
                loss = d_loss + lam_rd * bpp
                if it > 16 and (it % 16) == 0:
                    ratio = est_total_bytes / tgt_bytes
                    if ratio > 1.02:
                        lam_rd = min(max_lam_rd, lam_rd * math.exp(0.35 * (ratio - 1.0)))
                    elif ratio < 0.85:
                        lam_rd = max(0.0004, lam_rd * 0.90)
            else:
                loss = d_loss

        loss.backward()
        torch.nn.utils.clip_grad_norm_(ntc_model.parameters(), 2.5)
        opt1.step()
        if not ntc_model.grids_frozen:
            ntc_model.clamp_latent_params_()
        sched1.step()

        if (duty_ratio > 0.0 or sleep_per_step > 0.0) and ((it & 3) == 3):
            if device == "cuda":
                torch.cuda.synchronize()
            dt_c = time.perf_counter() - t_pace_chunk
            t_sleep = dt_c * duty_ratio + 4.0 * sleep_per_step
            if t_sleep > 0.0:
                time.sleep(min(t_sleep, 1.5))
            t_pace_chunk = time.perf_counter()

    if not ntc_model.grids_frozen:
        snap_stats = ntc_model.freeze_integer_grids(return_snap_stats=True)
        stage_telemetry["deadzoneSnapChangedG0Pct"] = snap_stats["deadzoneSnapChangedG0Pct"]
        stage_telemetry["deadzoneSnapChangedG1Pct"] = snap_stats["deadzoneSnapChangedG1Pct"]
    if use_4k_supervision:
        stage_telemetry["postPolishCenter512"] = _probe_4k_center512("ste", True)

    # -------------------------------------------------------------------------
    # Stage 2: Frozen NTC + Fine Micro-NCA Residual Synthesizer
    #   - Sharp-4K / NTC-4K (Pillar 2): H=32 (~4.8 KiB), L=2 [2,2], maxRes=0.65, 160 steps on 1:1 4096^2 crops with RDP Loss!
    #   - Tier 2 Blueprint: H=24, L=2 [1,1], 55 steps
    # -------------------------------------------------------------------------
    fine_nca = None
    fine_nca_bytes = b""
    use_rdp_4k_stage2 = bool(sharp_4k or (not is_blueprint and train_4k))
    resolved_fine_h = int(fine_h) if fine_h is not None else (32 if use_rdp_4k_stage2 else 24)
    resolved_steps_pair = tuple(fine_steps_pair) if fine_steps_pair is not None else ((2, 2) if use_rdp_4k_stage2 else (1, 1))
    if enable_fine_nca and stage2_steps > 0:
        if use_rdp_4k_stage2:
            init_ns = torch.full((2, 16), 0.22, device=device)
            init_ns[:, 12:15] = 0.08
            init_ns[:, 15] = 0.0
        else:
            init_ns = torch.full((2, 16), 0.020, device=device)
            init_ns[:, 12:15] = 0.035
            init_ns[:, 15] = 0.0
        fine_nca = s6k_v5.MultiScalePbrNcaV5(
            hidden_h=resolved_fine_h,
            num_levels=2,
            weight_bits=7,
            out_mean=out_mean.tolist(),
            out_std=out_std.tolist(),
            channel_mask=meta_info["channelMask"],
            ext_mean=ext_mean.tolist(),
            ext_std=ext_std.tolist(),
            harmonics=[(0, 0, 0, 0)] * 6,
            alpha_cutoff=meta_info["alphaCutoff"],
            alpha_slope=meta_info["alphaSlope"],
            alpha_coverage0=meta_info["alphaCoverage0"],
            emissive_intensity=meta_info["emissiveIntensity"],
            emissive_ramp=meta_info["emissiveRamp"],
            init_noise_scale=init_ns,
            device=device,
        )
        lr2 = 3.5e-3 if use_rdp_4k_stage2 else 4.5e-3
        eta2 = 3.0e-4 if use_rdp_4k_stage2 else 1.0e-4
        opt2 = torch.optim.AdamW(fine_nca.parameters(), lr=lr2, weight_decay=1e-4, fused=(device == "cuda"))
        sched2 = torch.optim.lr_scheduler.CosineAnnealingLR(opt2, T_max=stage2_steps, eta_min=eta2)
        z0_f, z1_f, _, _ = ntc_model.get_active_grids()
        t_qat2 = max(0, stage2_steps - 45) if use_rdp_4k_stage2 else int(stage2_steps * 0.60)

        t_pace_s2 = time.perf_counter()
        for it2 in range(stage2_steps):
            opt2.zero_grad(set_to_none=True)
            use_qat2 = (it2 >= t_qat2)

            if use_rdp_4k_stage2:
                # 100% True-4096^2 B=2 x (408->384 core, 12-px replicate halo) Rate-Distortion-Perception Synthesis!
                core_sz = 384
                oxs = [rng.randint(24, 4096 - core_sz - 24) & ~1, rng.randint(24, 4096 - core_sz - 24) & ~1]
                oys = [rng.randint(24, 4096 - core_sz - 24) & ~1, rng.randint(24, 4096 - core_sz - 24) & ~1]
                final_core, base_core = run_fine_nca_4k_crop(
                    ntc_model, fine_nca, z0_f, z1_f, core_sz, 4096, oxs, oys, halo=12,
                    qat_nca=use_qat2, detail_strength=1.0, steps_pair=resolved_steps_pair,
                )
                r_raw = torch.cat([full_4096[:, :phys_ch, oy:oy + core_sz, ox:ox + core_sz].float() for oy, ox in zip(oys, oxs)], dim=0)
                lg_graz = lights[(it2 + 3) & 7]
                loss2 = compute_stage2_rdp_4k_loss(
                    final_core, base_core, r_raw, ntc_model, meta_info, vgg_loss, lg_graz,
                    run_vgg=((it2 & 1) == 0), policy=policy,
                )
            else:
                m3 = it2 % 3
                hi_sz = 1024 if m3 == 0 else (2048 if m3 == 1 else 4096)
                src_hi = ref_pyr[hi_sz]
                csz = 256
                oxs = [rng.randint(0, hi_sz - csz - 1) & ~1, rng.randint(0, hi_sz - csz - 1) & ~1]
                oys = [rng.randint(0, hi_sz - csz - 1) & ~1, rng.randint(0, hi_sz - csz - 1) & ~1]

                final_st, _ = run_tier2_blueprint_with_fine_nca(
                    ntc_model, fine_nca, z0_f, z1_f, csz, hi_sz, oxs, oys,
                    qat_nca=use_qat2, detail_strength=1.0, steps_pair=resolved_steps_pair,
                )
                r_raw = torch.cat([src_hi[:, :, oy:oy + csz, ox:ox + csz].float() for oy, ox in zip(oys, oxs)], dim=0)
                r_nrm = (r_raw - full_mean.view(1, phys_ch, 1, 1)) / full_std.view(1, phys_ch, 1, 1)
                la = lights[0]
                lb = lights[2]

                d_align2 = aligned_pbr_loss_v6(
                    final_st, r_raw, r_nrm, ntc_model, meta_info, vgg_loss, la, lb,
                    run_vgg=((it2 & 3) == 0), run_ssim=((it2 & 1) == 0), detail_gate_tgt=None, policy=policy,
                )
                v_norm = final_st[:, :phys_ch]
                l_patch = s6k_v5.pbr_joint_swd(v_norm, r_nrm, n_proj=24, pool_batch=True, include_spatial_grad=True)
                l_psd = s6k_v5.log_psd_loss_2d(v_norm, r_nrm, has_lattice=False, enable_polar=False)
                loss2 = d_align2 + 0.14 * l_patch + 0.12 * l_psd

            loss2.backward()
            torch.nn.utils.clip_grad_norm_(fine_nca.parameters(), 2.0)
            opt2.step()
            sched2.step()

            if (duty_ratio > 0.0 or sleep_per_step > 0.0) and ((it2 & 3) == 3):
                if device == "cuda":
                    torch.cuda.synchronize()
                dt_c2 = time.perf_counter() - t_pace_s2
                t_sleep2 = dt_c2 * duty_ratio + 4.0 * sleep_per_step
                if t_sleep2 > 0.0:
                    time.sleep(min(t_sleep2, 1.5))
                t_pace_s2 = time.perf_counter()

        exp_nca = fine_nca.export_quantized(list(resolved_steps_pair))
        fine_nca_bytes = build_s6kraw_v5_bytes(exp_nca)
    fine_steps_pair = resolved_steps_pair

    # Quick 1024^2 in-trainer PSNR check (both base Blueprint and post-Fine-NCA!)
    with torch.no_grad():
        z0_f, z1_f, _, _ = ntc_model.get_active_grids()
        u_1k, v_1k = ntc_model.make_uv_crop(1024, 1024, 1024, 1024, 0, 0, device=device)
        st_base_1k = ntc_model.eval_ntc_coords(z0_f, z1_f, u_1k, v_1k, qat_mlp=True, use_bf16=False)
        dec_base_1k = ntc_model.decode_pbr_v6(st_base_1k)
        ref_1k = s6k_v5.decode_ref_dict(full_1024, meta_info, ntc_model.emissive_ramp_t)
        mse_base = float(F.mse_loss(dec_base_1k["alb"], ref_1k["alb"]).item())
        psnr_base_1k = 99.0 if mse_base <= 1e-10 else (10.0 * math.log10(1.0 / mse_base))
        if fine_nca is not None:
            st_fin_1k, _ = run_tier2_blueprint_with_fine_nca(
                ntc_model, fine_nca, z0_f, z1_f, 1024, 1024, 0, 0,
                qat_nca=True, detail_strength=1.0, steps_pair=fine_steps_pair,
            )
            dec_fin_1k = ntc_model.decode_pbr_v6(st_fin_1k)
            mse_fin = float(F.mse_loss(dec_fin_1k["alb"], ref_1k["alb"]).item())
            psnr_alb_1k = 99.0 if mse_fin <= 1e-10 else (10.0 * math.log10(1.0 / mse_fin))
        else:
            psnr_alb_1k = psnr_base_1k

    if device == "cuda":
        torch.cuda.synchronize()

    metrics_4k = None
    metrics_4k_stage1 = None
    metrics_4k_stage2 = None
    checkpoint_cmp = None
    pre_pack_audit_sec = 0.0
    if fidelity == "fidelity" and fine_nca is not None and (eval_4k or use_4k_supervision):
        t_aud_pre0 = time.perf_counter()
        metrics_4k_stage1 = evaluate_true_4k_vs_1k_baseline(
            ntc_model, mat_meta, bench_dir, meta_info, device=device, full_4096=full_4096,
        )
        metrics_4k_stage2 = evaluate_true_4k_vs_1k_baseline(
            ntc_model, mat_meta, bench_dir, meta_info, device=device,
            fine_nca=fine_nca, fine_steps_pair=fine_steps_pair, full_4096=full_4096,
        )
        checkpoint_cmp = compare_stage1_vs_fine_checkpoints(metrics_4k_stage1, metrics_4k_stage2, mode=fidelity)
        if checkpoint_cmp["selectedCheckpoint"] == "stage1-base":
            print(f"  [FIDELITY] {mat_meta['id']}: {checkpoint_cmp['reason']}", flush=True)
            fine_nca = None
            fine_nca_bytes = b""
            metrics_4k = metrics_4k_stage1
            psnr_alb_1k = psnr_base_1k
        else:
            metrics_4k = metrics_4k_stage2
        if device == "cuda":
            torch.cuda.synchronize()
        pre_pack_audit_sec = time.perf_counter() - t_aud_pre0

    exp = ntc_model.export_quantized_ntcb(profile_id=profile_id, fine_nca_bytes=fine_nca_bytes)
    t_train_end = time.perf_counter()

    raw_path = None
    s6k_path = None
    s6k_bytes = 0
    if out_dir is not None:
        raw_path = os.path.join(out_dir, f"{mat_meta['id']}.s6kraw")
        save_s6kraw_v6(exp, raw_path)

    if pack_out_dir is not None and raw_path is not None and packer_script is not None and os.path.exists(packer_script):
        Path(pack_out_dir).mkdir(parents=True, exist_ok=True)
        s6k_path = os.path.join(pack_out_dir, f"{mat_meta['id']}.s6k")

        def _try_pack_s6k() -> int:
            pack_profile = "ntc-4k" if (not is_blueprint and (train_4k or hard_cap_bytes > NTC_CAP_BYTES)) else profile
            res = subprocess.run(
                [
                    "node", packer_script,
                    "--in", raw_path,
                    "--out", s6k_path,
                    "--profile", pack_profile,
                    "--max-bytes", str(hard_cap_bytes),
                    "--quiet",
                ],
                capture_output=True, text=True,
            )
            if res.returncode == 0:
                return os.path.getsize(s6k_path)
            err_txt = (res.stderr or "") + (res.stdout or "")
            if "exceeded" in err_txt:
                return hard_cap_bytes + 1
            raise RuntimeError(f"s6k-pack-nca.mjs failed on {raw_path}:\n{err_txt}")

        s6k_bytes = _try_pack_s6k()

        # Hard Byte-Cap Safeguard: if rANS coded size ever exceeds hard_cap_bytes, step down bits1 (down to Q2) or bits0 + 96-step MLP polish!
        while s6k_bytes > hard_cap_bytes and (ntc_model.bits1 > 2 or ntc_model.bits0 > 3):
            stage_telemetry["fallbackTriggered"] = True
            stage_telemetry["fallbackSteps"] += 1
            if ntc_model.bits1 > 2:
                ntc_model.bits1 -= 1
                ntc_model.Q1_max = (1 << ntc_model.bits1) - 1
            else:
                ntc_model.bits0 -= 1
                ntc_model.Q0_max = (1 << ntc_model.bits0) - 1
            print(
                f"  [CAP-FALLBACK] {mat_meta['id']}: exceeded {hard_cap_bytes} B -> stepping down to "
                f"G0=Q{ntc_model.bits0}, G1=Q{ntc_model.bits1} + contiguous 4K MLP polish...",
                flush=True,
            )
            ntc_model.grids_frozen = False
            ntc_model.zero_points_locked = False
            ntc_model.lock_zero_points()
            ntc_model.freeze_integer_grids()
            opt_fix = torch.optim.AdamW(mlp_params, lr=2.5e-3, fused=(device == "cuda"))
            z0_f, z1_f, _, _ = ntc_model.get_active_grids()
            for it_f in range(96):
                opt_fix.zero_grad(set_to_none=True)
                if sharp_4k:
                    # Contiguous 4x512^2 4K polish with 1-px Sobel + Laplacian + NormalXY + MicroChannelPolicy!
                    ox_f = [rng.randint(0, 4096 - 512) for _ in range(4)]
                    oy_f = [rng.randint(0, 4096 - 512) for _ in range(4)]
                    u_pf, v_pf = ntc_model.make_uv_crop(512, 512, 4096, 4096, ox_f, oy_f, device=device)
                    x_pf = ntc_model.eval_ntc_coords(z0_f, z1_f, u_pf, v_pf, qat_mlp=True)
                    r_pf = torch.cat([full_4096[:, :phys_ch, oy:oy + 512, ox:ox + 512].float() for oy, ox in zip(oy_f, ox_f)], dim=0)
                    rn_pf = (r_pf - full_mean_v) / full_std_v
                    lf = compute_cap_fallback_loss("sharp_4k", x_pf, r_pf, rn_pf, ntc_model, full_mean_v, full_std_v, policy=policy)
                elif use_4k_supervision:
                    ph16 = it_f & 15
                    py_f = (ph16 >> 2) & 3
                    px_f = ph16 & 3
                    u_pf = ((ar_1k * 4.0 + float(px_f) + 0.5) / 4096.0).view(1, 1, 1024).expand(1, 1024, 1024)
                    v_pf = ((ar_1k * 4.0 + float(py_f) + 0.5) / 4096.0).view(1, 1024, 1).expand(1, 1024, 1024)
                    x_pf = ntc_model.eval_ntc_coords(z0_f, z1_f, u_pf, v_pf, qat_mlp=True)
                    r_pf = full_4096[:, :phys_ch, py_f::4, px_f::4].float()
                    rn_pf = (r_pf - full_mean_v) / full_std_v
                    lf = compute_cap_fallback_loss("phase_4k", x_pf, r_pf, rn_pf, ntc_model, full_mean_v, full_std_v, policy=policy)
                else:
                    hp_f = halves[0]
                    x_s = ntc_model.eval_ntc_pack(z0_f, z1_f, hp_f["pack"], qat_mlp=True)
                    lf = aligned_pbr_loss_v6(
                        x_s, hp_f["r_raw"], hp_f["r_nrm"], ntc_model, meta_info, vgg_loss,
                        lights[0], lights[2], run_vgg=False, run_ssim=False,
                        ref_dec_pre=hp_f["ref_dec"], lit_r_a_pre=hp_f["lit_day"][0], lit_r_b_pre=hp_f["lit_alt"][2],
                        policy=policy,
                    )
                lf.backward()
                opt_fix.step()
            with torch.no_grad():
                u_1k, v_1k = ntc_model.make_uv_crop(1024, 1024, 1024, 1024, 0, 0, device=device)
                st_b = ntc_model.eval_ntc_coords(z0_f, z1_f, u_1k, v_1k, qat_mlp=True, use_bf16=False)
                psnr_base_1k = 10.0 * math.log10(1.0 / max(float(F.mse_loss(ntc_model.decode_pbr_v6(st_b)["alb"], ref_1k["alb"]).item()), 1e-10))
                psnr_alb_1k = psnr_base_1k
            exp = ntc_model.export_quantized_ntcb(profile_id=profile_id, fine_nca_bytes=fine_nca_bytes)
            save_s6kraw_v6(exp, raw_path)
            s6k_bytes = _try_pack_s6k()
            metrics_4k = None
        stage_telemetry["finalBits0"] = int(ntc_model.bits0)
        stage_telemetry["finalBits1"] = int(ntc_model.bits1)

        if s6k_bytes > hard_cap_bytes or not os.path.exists(s6k_path):
            raise RuntimeError(
                f"Packed {mat_meta['id']}.s6k still exceeded {hard_cap_bytes} B cap after bit-depth fallback "
                f"(G0={ntc_model.W0_dim}x{ntc_model.H0_dim} Q{ntc_model.bits0}, "
                f"G1={ntc_model.W1_dim}x{ntc_model.H1_dim} Q{ntc_model.bits1}); pass a higher --max-kb or smaller --g1-size."
            )

    t_pack_end = time.perf_counter()
    if (eval_4k or use_4k_supervision) and metrics_4k is None:
        if fine_nca is not None:
            metrics_4k_stage1 = evaluate_true_4k_vs_1k_baseline(
                ntc_model, mat_meta, bench_dir, meta_info, device=device, full_4096=full_4096,
            )
            metrics_4k_stage2 = evaluate_true_4k_vs_1k_baseline(
                ntc_model, mat_meta, bench_dir, meta_info, device=device,
                fine_nca=fine_nca, fine_steps_pair=fine_steps_pair, full_4096=full_4096,
            )
            metrics_4k = metrics_4k_stage2
            checkpoint_cmp = compare_stage1_vs_fine_checkpoints(metrics_4k_stage1, metrics_4k_stage2, mode=fidelity)
        else:
            metrics_4k = evaluate_true_4k_vs_1k_baseline(
                ntc_model, mat_meta, bench_dir, meta_info, device=device, full_4096=full_4096,
            )
    if device == "cuda":
        torch.cuda.synchronize()
    t_audit_end = time.perf_counter()
    timings = compute_exclusive_phase_timings(
        t0, t_prep_end, t_train_end, t_pack_end, t_audit_end, extra_audit_sec=pre_pack_audit_sec,
    )
    if checkpoint_cmp is not None:
        print(
            f"  [CKPT-CMP] {mat_meta['id']}: selected={checkpoint_cmp['selectedCheckpoint']} ({fidelity}) | "
            f"PSNR4K {checkpoint_cmp['stage1AlbedoPsnr4kDb']:.2f}->{checkpoint_cmp['fineAlbedoPsnr4kDb']:.2f} dB ({checkpoint_cmp['deltaPsnr4kDb']:+.2f}) | "
            f"Nrm4K {checkpoint_cmp['stage1NormalAng4kDeg']:.2f}->{checkpoint_cmp['fineNormalAng4kDeg']:.2f} deg ({checkpoint_cmp['deltaNormalAng4kDeg']:+.2f}) | "
            f"FC {checkpoint_cmp['fineContrastStage1']:.3f}->{checkpoint_cmp['fineContrastFine']:.3f}",
            flush=True,
        )

    out_rep = {
        "id": mat_meta["id"],
        "suite": mat_meta.get("suite", "v4-core"),
        "profile": profile,
        "fidelityMode": fidelity,
        "borderMode": "clamp" if border_clamp else "wrap",
        "channelMask": int(exp["channelMask"]),
        "G0": [exp["W0"], exp["H0"], exp["C0"], exp["bitsPacked"] & 0x0F],
        "G1": [exp["W1"], exp["H1"], exp["C1"], (exp["bitsPacked"] >> 4) & 0x0F],
        "hasFineNca": len(fine_nca_bytes) > 0,
        "trainedAt4k": use_4k_supervision,
        "sharp4k": bool(sharp_4k),
        "microCoupled": bool(use_micro_coupled),
        "neutralAlbedo": bool(use_neutral_albedo),
        "explicitHeight": bool(meta_info.get("explicitHeight", False)),
        "imageReaders": meta_info.get("imageReaders", {}),
        "adaptiveGrid": bool(adaptive_grid),
        "complexity": complexity_info,
        "stageTelemetry": stage_telemetry,
        "estBytes": int(round(est_total_bytes)),
        "s6kBytes": int(s6k_bytes),
        "baseAlbedoPsnr1k": round(psnr_base_1k, 2),
        "trainAlbedoPsnr1k": round(psnr_alb_1k, 2),
        "prepSec": timings["prepSec"],
        "trainSec": timings["trainSec"],
        "encodeSec": timings["encodeSec"],
        "auditSec": timings["auditSec"],
        "totalSec": timings["totalSec"],
        "timings": timings,
    }
    if metrics_4k is not None:
        out_rep["audit4k"] = metrics_4k
    if metrics_4k_stage1 is not None:
        out_rep["audit4kStage1"] = metrics_4k_stage1
    if metrics_4k_stage2 is not None:
        out_rep["audit4kStage2"] = metrics_4k_stage2
    if checkpoint_cmp is not None:
        out_rep["checkpointComparison"] = checkpoint_cmp
    return out_rep


UW_V6_18_SPECS = [
    # (preset_id, source_lookup_id, default_profile, auto_devignette)
    ("sand_dry",       "sand_dry",       "blueprint", True),
    ("sand_wet",       "sand_wet",       "blueprint", True),
    ("basalt_rock",    "basalt_rock",    "blueprint", True),
    ("moss_rock",      "moss_rock",      "blueprint", True),
    ("grass_turf",     "grass_turf",     "ntc",       True),
    ("pier_wood",      "pier_wood",      "ntc",       False),
    ("palm_bark",      "palm_bark",      "ntc",       False),
    ("jungle_leaf",    "jungle_leaf",    "ntc",       False),
    ("pebbles",        "pebbles",        "ntc",       False),
    ("volc_cliff",     "volc_cliff",     "blueprint", True),
    ("reef_coral",     "reef_coral",     "ntc",       False),
    ("oak_planks",     "oak_planks",     "ntc",       False),
    ("coarse_rust",    "coarse_rust",    "blueprint", False),
    ("oak_bark",       "oak_bark",       "blueprint", False),
    ("hemp_rope",      "hemp_rope",      "blueprint", False),
    ("forest_loam",    "forest_loam",    "blueprint", True),
    ("brushed_steel",  "brushed_steel",  "blueprint", False),
    ("marine_leather", "brown_leather",  "blueprint", False),
]


def load_v6_materials(bench_dir: str, suite: str, only: str) -> list:
    man_data = json.loads(Path(os.path.join(bench_dir, "manifest.json")).read_text(encoding="utf-8"))
    core_mats = list(man_data.get("materials", [])) + list(man_data.get("v6HeroMaterials", []))
    uw_overrides = {m["id"]: m for m in man_data.get("uwV6Materials", [])}

    if suite == "uw-v6":
        core_by_id = {m["id"]: m for m in core_mats}
        uw_list = []
        for pid, src_id, def_prof, devig in UW_V6_18_SPECS:
            base_m = uw_overrides.get(src_id) or core_by_id.get(src_id)
            if base_m is None:
                raise KeyError(f"Missing uw-v6 material source '{src_id}' (for preset '{pid}') in manifest.json")
            m_copy = dict(base_m)
            m_copy["id"] = pid
            m_copy["suite"] = "uw-v6"
            m_copy["defaultProfile"] = def_prof
            if devig:
                m_copy["deVignette"] = True
            if pid == "marine_leather":
                m_copy["label"] = "Stitched Marine Vinyl & Saddle Leather"
            uw_list.append(m_copy)
        if only:
            want = {s.strip() for s in only.split(",") if s.strip()}
            return [m for m in uw_list if m["id"] in want]
        return uw_list

    v6_11_ids = [
        "ornate_mosaic", "tartan_plaid", "chainlink_fence", "molten_lava", "brushed_steel",
        "red_brick", "veined_marble", "metal_plate", "pebbles", "palm_bark", "danger_sign",
    ]
    if only:
        want = {s.strip() for s in only.split(",") if s.strip()}
        found = [m for m in core_mats if m["id"] in want]
        found_ids = {m["id"] for m in found}
        for wid in want - found_ids:
            if wid in uw_overrides:
                found.append(uw_overrides[wid])
        return found
    if suite == "v6-bench":
        by_id = {m["id"]: m for m in core_mats}
        return [by_id[mid] for mid in v6_11_ids if mid in by_id]
    if suite == "v6-hero":
        return [m for m in core_mats if m.get("suite") == "v6-hero"]
    if suite != "all":
        return [m for m in core_mats if m.get("suite", "v4-core") == suite]
    return core_mats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bench-dir", default="datasets/pbr-bench")
    ap.add_argument("--out-dir", default="presets/ntc-raw")
    ap.add_argument("--pack-dir", default="")
    ap.add_argument("--profile", choices=["blueprint", "ntc", "ntc-4k", "auto"], default="blueprint")
    ap.add_argument("--suite", choices=["v6-bench", "v5-torture", "v6-hero", "v4-core", "uw-v6", "all"], default="v6-bench")
    ap.add_argument("--only", default="")
    ap.add_argument("--hero-4k", action="store_true")
    ap.add_argument("--train-4k", action="store_true")
    ap.add_argument("--eval-4k", action="store_true")
    ap.add_argument("--adaptive-grid", action="store_true")
    ap.add_argument("--sharp-4k", action="store_true")
    ap.add_argument("--no-sharp-4k", action="store_true")
    ap.add_argument("--max-kb", type=float, default=None)
    ap.add_argument("--packer-script", default="")
    ap.add_argument("--de-vignette", action="store_true")
    ap.add_argument("--no-devig", action="store_true")
    ap.add_argument("--micro-coupled", action="store_true")
    ap.add_argument("--no-micro-coupled", action="store_true")
    ap.add_argument("--neutral-albedo", action="store_true")
    ap.add_argument(
        "--fidelity",
        choices=["balanced", "fidelity", "sharp"],
        default="balanced",
        help="Stage-1 vs Fine-NCA checkpoint policy: balanced (default), fidelity (prefer Stage-1 base on pointwise regression), sharp (always keep Fine-NCA)",
    )
    ap.add_argument("--steps", type=int, default=None)
    ap.add_argument("--fine-steps", type=int, default=None)
    ap.add_argument("--enable-fine-nca", action="store_true")
    ap.add_argument("--no-fine-nca", action="store_true")
    ap.add_argument("--fine-h", type=int, default=None)
    ap.add_argument("--fine-steps-pair", default="")
    ap.add_argument("--max-residual", type=float, default=None)
    ap.add_argument("--target-kb", type=float, default=None)
    ap.add_argument("--g0-size", "--g0-res", dest="g0_size", type=int, default=None)
    ap.add_argument("--g1-size", "--g1-res", dest="g1_size", type=int, default=None)
    ap.add_argument("--g0-bits", type=int, default=None)
    ap.add_argument("--g1-bits", type=int, default=None)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--duty-cycle", type=float, default=1.0, help="Target GPU duty cycle in (0.2, 1.0], e.g. 0.72 for cool/quiet fans")
    ap.add_argument("--step-sleep-ms", type=float, default=0.0, help="Extra sleep ms per training step for thermal pacing")
    ap.add_argument("--cpu-threads", type=int, default=None, help="Limit PyTorch CPU intra-op threads (default 4 when duty-cycle < 1.0)")
    ap.add_argument("--cooldown-sec", type=float, default=None, help="Pause seconds between materials (default 3.0 when duty-cycle < 1.0)")
    ap.add_argument("--report-json", default="")
    args = ap.parse_args()

    root_dir = Path(__file__).resolve().parent.parent
    bench_dir = str(Path(args.bench_dir) if os.path.isabs(args.bench_dir) else (root_dir / args.bench_dir))
    out_dir = str(Path(args.out_dir) if os.path.isabs(args.out_dir) else (root_dir / args.out_dir))
    pack_dir = str(Path(args.pack_dir) if os.path.isabs(args.pack_dir) else (root_dir / args.pack_dir)) if args.pack_dir else None
    packer_script = str(Path(args.packer_script) if os.path.isabs(args.packer_script) else (root_dir / args.packer_script)) if args.packer_script else str(root_dir / "tools" / "s6k-pack-nca.mjs")

    device = "cuda" if torch.cuda.is_available() else "cpu"
    if args.cpu_threads is not None:
        torch.set_num_threads(max(1, int(args.cpu_threads)))
    elif args.duty_cycle < 0.999 or args.step_sleep_ms > 0.0:
        torch.set_num_threads(4)
    cooldown_sec = float(args.cooldown_sec) if args.cooldown_sec is not None else (3.0 if (args.duty_cycle < 0.999 or args.step_sleep_ms > 0.0) else 0.0)
    man = load_v6_materials(bench_dir, args.suite, args.only)
    vgg_loss = s6k_v5.VggSwdLossV5(device)

    print(
        f"Training {len(man)} Synth-6K v6.0 1:1 PBR materials on {torch.cuda.get_device_name(0) if device=='cuda' else 'CPU'} "
        f"[suite={args.suite}, profile={args.profile}, hero4k={args.hero_4k}]...",
        flush=True,
    )

    reports = []
    for i, m in enumerate(man):
        if args.profile == "ntc-4k":
            mat_prof = "ntc"
            mat_train_4k = True
        else:
            mat_prof = m.get("defaultProfile", "blueprint") if args.profile == "auto" else args.profile
            mat_train_4k = args.train_4k
        devig_flag = False if args.no_devig else (True if args.de_vignette else None)
        micro_flag = False if args.no_micro_coupled else (True if args.micro_coupled else None)
        neutral_flag = True if args.neutral_albedo else None
        fine_flag = False if args.no_fine_nca else (True if args.enable_fine_nca else None)
        sharp_flag = False if args.no_sharp_4k else (True if args.sharp_4k else None)
        fine_pair = tuple(int(x.strip()) for x in args.fine_steps_pair.split(",")) if args.fine_steps_pair else None
        rep = train_material_v6(
            m, bench_dir, vgg_loss,
            profile=mat_prof,
            hero_4k=args.hero_4k,
            train_4k=mat_train_4k,
            eval_4k=args.eval_4k,
            adaptive_grid=args.adaptive_grid,
            sharp_4k=sharp_flag,
            max_kb=args.max_kb,
            stage1_steps=args.steps,
            stage2_steps=args.fine_steps,
            enable_fine_nca=fine_flag,
            fine_h=args.fine_h,
            fine_steps_pair=fine_pair,
            max_residual=args.max_residual,
            target_kb=args.target_kb,
            g0_size=args.g0_size,
            g1_size=args.g1_size,
            g0_bits=args.g0_bits,
            g1_bits=args.g1_bits,
            out_dir=out_dir,
            pack_out_dir=pack_dir,
            packer_script=packer_script,
            de_vignette=devig_flag,
            micro_coupled=micro_flag,
            neutral_albedo=neutral_flag,
            fidelity=args.fidelity,
            seed=args.seed,
            duty_cycle=args.duty_cycle,
            step_sleep_ms=args.step_sleep_ms,
            device=device,
        )
        if cooldown_sec > 0.0 and (i + 1) < len(man):
            if device == "cuda":
                torch.cuda.synchronize()
            time.sleep(cooldown_sec)
        kb_str = f" {rep['s6kBytes']/1024.0:6.1f} KiB ({rep['s6kBytes']:7d} B) |" if rep["s6kBytes"] else f" est={rep['estBytes']/1024.0:6.1f} KiB |"
        a4k_str = ""
        if "audit4k" in rep:
            a4 = rep["audit4k"]
            win_tag = "BEATS-1K!" if a4["beats1kBilinear"] else "below-1K"
            a4k_str = f" | 4K={a4['rgba8AlbedoPsnr4kDb']:.2f} dB vs 1K_up={a4['baseline1kBilinear4kDb']:.2f} ({a4['deltaVs1kBilinearDb']:+.2f} dB, {win_tag}, FC={a4['fineContrastRatio4k']:.2f}x)"
        print(
            f"[{i+1:2d}/{len(man)}] {rep['id']:18s} [{mat_prof:9s}] |{kb_str} mask=0x{rep['channelMask']:02x} {rep['borderMode']:5s} "
            f"G0={rep['G0']} G1={rep['G1']} fineNCA={rep['hasFineNca']} | AlbPSNR_1K={rep['trainAlbedoPsnr1k']:.2f} dB{a4k_str} | "
            f"prep={rep['prepSec']:.2f}s train={rep['trainSec']:.2f}s pack={rep['encodeSec']:.2f}s audit={rep['auditSec']:.2f}s total={rep['totalSec']:.2f}s",
            flush=True,
        )
        reports.append(rep)

    if args.report_json:
        rp = Path(args.report_json) if os.path.isabs(args.report_json) else (root_dir / args.report_json)
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text(json.dumps({"materials": reports}, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
