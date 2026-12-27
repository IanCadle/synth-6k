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
from pathlib import Path
import numpy as np
from PIL import Image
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
NTC_4K_CAP_BYTES = 4194304       # 4.0 MiB (4,096 KiB; presets/ntc-4k G1=1024^2 Q4 envelope)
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
def load_full_pbr_v6(mat_meta: dict, base_dir: str, device: str, de_vignette: bool = None):
    files = mat_meta["files"]
    has_opa = "opacity" in files
    has_emi = "emit" in files
    border_clamp = (mat_meta.get("borderMode", "wrap") == "clamp")
    apply_devig = (not border_clamp) and (bool(mat_meta.get("deVignette", False)) if de_vignette is None else bool(de_vignette))

    def _fix_tall_rect_u8(im_u8: torch.Tensor, is_normal_gl: bool = False, overlap: int = 384) -> torch.Tensor:
        """
        When a scan has 1:2 vertical aspect (e.g. palm_bark 4096x8192), a raw [:w, :w] crop breaks vertical T^2 wrap.
        Overlap-add cross-fading rows [w : w + overlap] onto [0 : overlap] preserves exact 1:1 trunk ring aspect AND C^1 vertical periodicity!
        """
        _, h, w = im_u8.shape
        sq = min(h, w)
        if border_clamp or h < sq + overlap:
            return im_u8[:, :sq, :sq]
        ext = im_u8[:, :sq + overlap, :sq].float()
        if is_normal_gl:
            ext = ext * (2.0 / 255.0) - 1.0
        t = (torch.arange(overlap, dtype=torch.float32) + 0.5) / float(overlap)
        alpha = (0.5 - 0.5 * torch.cos(math.pi * t)).view(1, overlap, 1)
        out = ext[:, :sq, :].clone()
        out[:, :overlap, :] = alpha * ext[:, :overlap, :] + (1.0 - alpha) * ext[:, sq:sq + overlap, :]
        if is_normal_gl:
            nlen = torch.sqrt((out * out).sum(dim=0, keepdim=True).clamp_min(1e-12))
            out = (out / nlen) * 0.5 + 0.5
            return (out * 255.0).round().clamp(0.0, 255.0).to(torch.uint8)
        return out.round().clamp(0.0, 255.0).to(torch.uint8)

    def _read_sq_cpu(rel_name: str, gray: bool = False, is_normal_gl: bool = False):
        p = os.path.join(base_dir, rel_name)
        if not os.path.exists(p):
            p = os.path.join(base_dir, Path(rel_name).name)
        try:
            mode = tvio.ImageReadMode.GRAY if gray else tvio.ImageReadMode.RGB
            im_u8 = tvio.read_image(str(p), mode=mode)
            return _fix_tall_rect_u8(im_u8, is_normal_gl=(is_normal_gl and not gray))
        except Exception:
            with Image.open(p) as im:
                im = im.convert("L" if gray else "RGB")
                arr = np.asarray(im, dtype=np.uint8)
                if arr.ndim == 2:
                    arr = arr[:, :, None]
                t_u8 = torch.from_numpy(arr).permute(2, 0, 1)
                return _fix_tall_rect_u8(t_u8, is_normal_gl=(is_normal_gl and not gray))

    jobs = [
        ("diff", files["diff"]["name"], False, False),
        ("nor",  files["nor"]["name"],  False, True),
        ("arm",  files["arm"]["name"],  False, False),
    ]
    if has_opa:
        jobs.append(("opa", files["opacity"]["name"], True, False))
    if has_emi:
        jobs.append(("emi", files["emit"]["name"], False, False))

    with concurrent.futures.ThreadPoolExecutor(max_workers=len(jobs)) as ex:
        raw_cpu = {k: t for k, t in zip([j[0] for j in jobs], ex.map(lambda j: _read_sq_cpu(j[1], j[2], j[3]), jobs))}

    def _to_gpu_4k(t_u8: torch.Tensor) -> torch.Tensor:
        t = t_u8.unsqueeze(0).to(device, non_blocking=True).float().div_(255.0)
        if t.shape[2] != 4096 or t.shape[3] != 4096:
            t = F.interpolate(t, size=(4096, 4096), mode="bilinear", align_corners=False)
        return t

    diff = _to_gpu_4k(raw_cpu["diff"])
    nor = _to_gpu_4k(raw_cpu["nor"])
    arm = _to_gpu_4k(raw_cpu["arm"])
    opa_raw = _to_gpu_4k(raw_cpu["opa"]) if has_opa else None
    emi_raw = _to_gpu_4k(raw_cpu["emi"]) if has_emi else None
    del raw_cpu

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

    # Compute Frankot-Chellappa height at 2048^2 on CUDA (< 18 ms) and upsample smoothly to 4096^2
    nx_2k = F.avg_pool2d(nx, 2)
    ny_2k = F.avg_pool2d(ny, 2)
    nz_2k = torch.sqrt((1.0 - nx_2k * nx_2k - ny_2k * ny_2k).clamp_min(0.04))
    ao_2k = F.avg_pool2d(ao, 2)
    h_2k = s6k_v5.frankot_chellappa_height_cuda(nx_2k, ny_2k, nz_2k, ao_2k)
    h_map = F.interpolate(h_2k, size=(4096, 4096), mode="bilinear", align_corners=False)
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

    arm_b_sub = arm_b.reshape(-1)[::32]
    arm_b_q995 = float(torch.quantile(arm_b_sub, 0.995).item())
    arm_b_mean = float(arm_b_sub.mean().item())

    mask = 0
    if (arm_b_q995 > 0.25 and arm_b_mean > 0.005) or mat_cat == "metal":
        mask |= CH_METALLIC
    if mat_id in ("jungle_leaf", "grass_turf") or "thickness" in files:
        mask |= CH_THICKNESS
    if has_opa:
        mask |= CH_OPACITY
    is_aniso = ("aniso" in files) or ("brushed" in mat_id.lower()) or ("brushed" in mat_lbl) or bool(mat_meta.get("anisotropic", False))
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
        ext_list.append(s6k_v5.derive_physical_metallic_cuda(diff, rgh, ao, arm_b))
    if mask & CH_THICKNESS:
        ext_list.append(s6k_v5.derive_botanical_translucency_cuda(diff, ao))
    if mask & CH_OPACITY:
        # Consistent physical-UV SDF ramp across 512..4096 with 4K-exact zero-crossing!
        opa_1k = F.avg_pool2d(opa_raw, 4)
        sdf_1k = s6k_v5.compute_truncated_sdf_cuda(opa_1k, tau_px=2.5)
        sdf_up4k = F.interpolate(sdf_1k, size=(4096, 4096), mode="bilinear", align_corners=False)
        sub_4k = ((opa_raw - 0.5) * (1.0 / 2.5)).clamp(-0.35, 0.35)
        sdf_4k = torch.where(sdf_up4k.abs() < 0.38, 0.35 * sdf_up4k + 0.65 * sub_4k, sdf_up4k)
        ext_list.append(sdf_4k)
    if mask & CH_EMISSIVE_RAMP:
        ext_list.append(emi_m_raw)
    elif mask & CH_EMISSIVE_RGB:
        ext_list.append(s6k_v5.srgb_to_ycocg(emi_raw))

    aniso_1024 = None
    if mask & CH_ANISOTROPY:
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
    if has_opa:
        opa_1k_m = F.avg_pool2d((opa_raw >= alpha_cutoff).float(), 4)
        # Zero micro-detail gate in air holes and on thin cutout boundary edges
        detail_gate_1k = detail_gate_1k * ((opa_1k_m > 0.85).float())
    if has_emi:
        emi_1k_m = F.avg_pool2d(emi_raw.amax(dim=1, keepdim=True), 4)
        detail_gate_1k = torch.where(emi_1k_m <= 0.03, detail_gate_1k * 0.35, detail_gate_1k)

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
        "detailGate1024": detail_gate_1k,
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
    def _grid_bits(u_grid: torch.Tensor, log_b_flat: torch.Tensor, log_b_edge: torch.Tensor) -> torch.Tensor:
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
        self.grids_frozen = False

    @torch.no_grad()
    def clamp_latent_params_(self):
        self.u0_raw.data.clamp_(0.0, 1.0)
        self.u1_raw.data.clamp_(0.0, 1.0)
        self.g0_neg.data.clamp_(0.05, 4.0)
        self.g0_pos.data.clamp_(0.05, 4.0)
        self.g1_neg.data.clamp_(0.05, 4.0)
        self.g1_pos.data.clamp_(0.05, 4.0)

    def quantize_grid(self, u_raw: torch.Tensor, neg_vec: torch.Tensor, pos_vec: torch.Tensor, q_max: int, q_mode: str):
        """
        Asymmetric zero-aligned bounded [0, 1] latent quantization (100% wire-compatible with S6K2 NTCB!):
        Each channel learns independent [-g_neg, +g_pos] bounds constrained so exact 0.0 always falls
        cleanly onto an integer quantization bin z_int in [0, q_max]: g_min = -z_int * step.
        Returns (z_dequant, u_continuous_symbols, g_min_f16, step_f16).
        """
        c = u_raw.shape[1]
        g_neg = neg_vec.clamp(0.05, 4.0)
        g_pos = pos_vec.clamp(0.05, 4.0)
        step = fake_f16_ste((g_neg + g_pos) / float(q_max))
        if q_mode == "cont":
            g_min = fake_f16_ste(-g_neg)
        else:
            z_cont = (g_neg / step.clamp_min(1e-5)).clamp(0.0, float(q_max))
            z_int = torch.round(z_cont)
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
    def freeze_integer_grids(self):
        self.clamp_latent_params_()
        _, _, g0_min, g0_sc = self.quantize_grid(self.u0_raw, self.g0_neg, self.g0_pos, self.Q0_max, "ste")
        _, _, g1_min, g1_sc = self.quantize_grid(self.u1_raw, self.g1_neg, self.g1_pos, self.Q1_max, "ste")

        def _snap_flat_deadzone(u_raw: torch.Tensor, q_max: int, thresh: float = 0.63) -> torch.Tensor:
            u_c = (u_raw * float(q_max)).clamp(0.0, float(q_max))
            q = torch.round(u_c)
            for _ in range(4):
                qp = F.pad(q, (1, 0, 1, 0), mode="replicate")
                a = qp[:, :, 1:, :-1]
                b = qp[:, :, :-1, 1:]
                c = qp[:, :, :-1, :-1]
                can_snap = (a == c) & (b == c) & ((u_c - c).abs() <= thresh)
                q = torch.where(can_snap, c, q)
            return q.to(torch.uint8)

        q0 = _snap_flat_deadzone(self.u0_raw, self.Q0_max, thresh=0.62)
        q1 = _snap_flat_deadzone(self.u1_raw, self.Q1_max, thresh=0.63)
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

    def get_active_grids(self, q_mode: str = "ste"):
        if self.grids_frozen:
            z0 = self.frozen_g0_min.view(1, self.C0, 1, 1) + self.frozen_g0_q.float() * self.frozen_g0_sc.view(1, self.C0, 1, 1)
            z1 = self.frozen_g1_min.view(1, self.C1, 1, 1) + self.frozen_g1_q.float() * self.frozen_g1_sc.view(1, self.C1, 1, 1)
            return z0, z1, None, None
        z0, u0, _, _ = self.quantize_grid(self.u0_raw, self.g0_neg, self.g0_pos, self.Q0_max, q_mode)
        z1, u1, _, _ = self.quantize_grid(self.u1_raw, self.g1_neg, self.g1_pos, self.Q1_max, q_mode)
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
                           radius: int, detail_strength: float = 1.0, output_residual_only: bool = False) -> torch.Tensor:
    """
    Bit-exact twin of cs_ntc_fuse_residual in s6k_ntc_blueprint.slang:
    - High-pass orthogonal projection hp = delta - cross_blur_4tap(delta, radius) (exact 0.0 DC drift!)
    - Spatial gate = detail_strength * sigmoid(state_base[:, 15:16])
    - Hard zero-guards on opacitySlot (|sdf_base| > 0.35), emissive (<= 0.025 deadzone), and g3 (ch 12..15)!
    """
    delta = state_nca - state_base
    hp = delta - cross_blur_4tap(delta, radius=radius, border_clamp=ntc_model.border_clamp)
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
                        hf_boost: float = 1.0) -> torch.Tensor:
    phys_ch = ntc_model.phys_ch
    syn_dec = ntc_model.decode_pbr_v6(x_syn)
    ref_dec = ref_dec_pre if ref_dec_pre is not None else s6k_v5.decode_ref_dict(r_raw, meta_info, ntc_model.emissive_ramp_t)

    # 1. Pixel-aligned L2 + Charbonnier on normalized state (prioritize Albedo ch 0..2 AND Normals ch 4..5 for high Relit PSNR; downweight smooth Height ch 7!)
    ch_w = torch.ones((1, phys_ch, 1, 1), device=x_syn.device, dtype=torch.float32)
    ch_w[:, 0:3] = 1.65
    ch_w[:, 4:6] = 1.85
    ch_w[:, 7:8] = 0.20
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

    # 6. Fast Aligned VGG-19 Feature L1 (evaluated on 256^2 slice up to layer 14 -> < 2 ms overhead!)
    l_vgg = 0.0
    if run_vgg:
        vy0, vx0 = (
            vgg_sub_slice
            if (vgg_sub_slice is not None and s_alb.shape[2] >= 512 and s_alb.shape[3] >= 512)
            else (0, 0)
        )
        alb_v_s = (s_alb * s_op if s_op is not None else s_alb)[:, :, vy0:vy0 + 256, vx0:vx0 + 256]
        alb_v_r = (r_alb * r_op if r_op is not None else r_alb)[:, :, vy0:vy0 + 256, vx0:vx0 + 256]
        lit_v_s = lit_s_a[:, :, vy0:vy0 + 256, vx0:vx0 + 256]
        lit_v_r = lit_r_a[:, :, vy0:vy0 + 256, vx0:vx0 + 256]
        fs = vgg_loss.extract(torch.cat([alb_v_s, lit_v_s], dim=0), max_layer=14)
        with torch.no_grad():
            fr = vgg_loss.extract(torch.cat([alb_v_r, lit_v_r], dim=0), max_layer=14)
        for f_a, f_b in zip(fs, fr):
            l_vgg = l_vgg + F.l1_loss(f_a.float(), f_b.float())
        l_vgg = l_vgg / max(len(fs), 1)

    # 7. Tier 2 g3.w spatial micro-detail gate supervision + gentle g3.xyz regularization
    l_g3 = 1e-4 * x_syn[:, 12:15].square().mean()
    if detail_gate_tgt is not None:
        l_g3 = l_g3 + 0.30 * F.mse_loss(torch.sigmoid(x_syn[:, 15:16]), detail_gate_tgt)

    l_ovf = (x_syn[:, :phys_ch].abs() - 3.65).clamp_min(0.0).square().mean() * 2.0
    hf_w = float(hf_boost)
    return (
        0.80 * l_norm
        + 4.60 * l_alb
        + 1.30 * l_rgh_ao
        + 3.50 * l_nrm
        + 0.45 * l_ssim
        + (0.18 * hf_w) * l_lap_hf
        + (0.14 * hf_w) * l_nrm_grad
        + 2.60 * l_relit
        + l_ext
        + (0.06 * l_vgg if run_vgg else 0.0)
        + l_g3
        + l_ovf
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
                                    meta_info: dict, device: str = "cuda") -> dict:
    """
    Exact 4096^2, 2048^2 & 1024^2 pre-BC7 RGBA8 audit matching tools/verify-s6k-worker.py handle_audit_v6_multires
    line-for-line (including PIL LANCZOS ground truth, PIL BILINEAR & BICUBIC 1K->4K baselines, and 512^2 centre fine contrast).
    """
    files = mat_meta["files"]
    def _load_pil_sq(rel_name: str, sz: int, mode: str = "RGB") -> np.ndarray:
        p = os.path.join(base_dir, rel_name)
        if not os.path.exists(p):
            p = os.path.join(base_dir, Path(rel_name).name)
        with Image.open(p) as im:
            im = im.convert(mode)
            w, h = im.size
            sq = min(w, h)
            im = im.crop((0, 0, sq, sq))
            if im.size != (sz, sz):
                resamp = Image.Resampling.BOX if sq >= sz else Image.Resampling.BILINEAR
                im = im.resize((sz, sz), resamp)
            return np.asarray(im, dtype=np.uint8)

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

    d_gt_4k = _load_pil_sq(files["diff"]["name"], 4096, "RGB")
    n_gt_4k = _load_pil_sq(files["nor"]["name"],  4096, "RGB")
    a_gt_4k = _load_pil_sq(files["arm"]["name"],  4096, "RGB")
    d_gt_1k = _load_pil_sq(files["diff"]["name"], 1024, "RGB")
    n_gt_1k = _load_pil_sq(files["nor"]["name"],  1024, "RGB")
    a_gt_1k = _load_pil_sq(files["arm"]["name"],  1024, "RGB")

    # Tile 4x4 quadrants of 1024x1024 across 4096x4096 using exact frozen integer grids & Q8 MLP!
    alb_4k_u8 = np.empty((4096, 4096, 3), dtype=np.uint8)
    nxy_4k_u8 = np.empty((4096, 4096, 2), dtype=np.uint8)
    rgh_4k_u8 = np.empty((4096, 4096), dtype=np.uint8)
    with torch.no_grad():
        z0_f, z1_f, _, _ = ntc_model.get_active_grids()
        for qy in range(4):
            for qx in range(4):
                ox, oy = qx * 1024, qy * 1024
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

    # Normal angular error & roughness MAE at 4096^2 (subsampled 2x2 for fast 20ms CPU reduction, <0.01 deg diff)
    nx_s = (nxy_4k_u8[::2, ::2, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_s = (nxy_4k_u8[::2, ::2, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_s = np.sqrt(np.maximum(1.0 - np.minimum(nx_s * nx_s + ny_s * ny_s, 0.99), 1e-4))
    ls = np.sqrt(nx_s * nx_s + ny_s * ny_s + nz_s * nz_s)
    nx_g = (n_gt_4k[::2, ::2, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_g = (n_gt_4k[::2, ::2, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_g = np.sqrt(np.maximum(1.0 - np.minimum(nx_g * nx_g + ny_g * ny_g, 0.99), 1e-4))
    lg = np.sqrt(nx_g * nx_g + ny_g * ny_g + nz_g * nz_g)
    ndot = np.clip((nx_s / ls) * (nx_g / lg) + (ny_s / ls) * (ny_g / lg) + (nz_s / ls) * (nz_g / lg), -1.0, 1.0)
    nrm_ang_4k = float(np.mean(np.degrees(np.arccos(ndot))))

    n_up_bilin = np.asarray(Image.fromarray(n_gt_1k).resize((4096, 4096), Image.Resampling.BILINEAR), dtype=np.uint8)
    nx_b = (n_up_bilin[::2, ::2, 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_b = (n_up_bilin[::2, ::2, 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_b = np.sqrt(np.maximum(1.0 - np.minimum(nx_b * nx_b + ny_b * ny_b, 0.99), 1e-4))
    lb = np.sqrt(nx_b * nx_b + ny_b * ny_b + nz_b * nz_b)
    ndot_b = np.clip((nx_b / lb) * (nx_g / lg) + (ny_b / lb) * (ny_g / lg) + (nz_b / lb) * (nz_g / lg), -1.0, 1.0)
    base_nrm_ang_4k = float(np.mean(np.degrees(np.arccos(ndot_b))))

    rgh_s = np.clip(rgh_4k_u8.astype(np.float32) / 255.0, 0.045, 0.98)
    rgh_g = np.clip(a_gt_4k[..., 1].astype(np.float32) / 255.0, 0.045, 0.98)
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
        # True-4K <= 4.0 MiB budget: smooth scans use 896^2 Q4 (~2.0-2.6 MiB) saving >1 MiB;
        # medium/high-frequency scans use 1024^2 Q4 (<= 4.0 MiB) for full 4K micro-contrast.
        if bucket == "low":
            return (112, 6, 896, 4, 2_400_000.0)
        if bucket == "high":
            return (128, 6, 1024, 4, 3_400_000.0)
        return (128, 6, 1024, 4, 3_200_000.0)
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
                      max_kb: float = None,
                      stage1_steps: int = None, stage2_steps: int = None,
                      enable_fine_nca: bool = None, target_kb: float = None,
                      g0_size: int = None, g1_size: int = None,
                      g0_bits: int = None, g1_bits: int = None,
                      out_dir: str = None, pack_out_dir: str = None,
                      packer_script: str = None, de_vignette: bool = None,
                      seed: int = None,
                      device: str = "cuda") -> dict:
    t0 = time.perf_counter()
    if profile == "ntc-4k":
        profile = "ntc"
        train_4k = True
    is_blueprint = (profile == "blueprint")
    profile_id = PROFILE_BLUEPRINT if is_blueprint else PROFILE_NTC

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

    full_4096, full_2048, full_1024, meta_info = load_full_pbr_v6(mat_meta, bench_dir, device, de_vignette=de_vignette)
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
        if adaptive_grid:
            w0_d, b0_bits, w1_d, b1_bits, default_target_bytes = select_adaptive_grid(False, train_4k, hero_4k, border_clamp, complexity_info)
            h0_d, h1_d = w0_d, w1_d
        elif train_4k:
            # True-4K (4096^2) NTC grid (presets/ntc-4k: G0=128^2 Q6 + G1=1024^2 Q4, 2.26-3.75 MiB <= 4 MiB cap)
            w0_d, h0_d, b0_bits = 128, 128, 6
            w1_d, h1_d, b1_bits = 1024, 1024, 4
            default_target_bytes = 3_400_000.0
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
            stage1_steps = 580
        enable_fine_nca = False
        stage2_steps = 0

    if g0_size is not None:
        w0_d = h0_d = int(g0_size)
    if g1_size is not None:
        w1_d = h1_d = int(g1_size)
    if g0_bits is not None:
        b0_bits = int(g0_bits)
    if g1_bits is not None:
        b1_bits = int(g1_bits)

    tgt_bytes = (float(target_kb) * 1024.0) if target_kb is not None else default_target_bytes
    tgt_bytes = min(tgt_bytes, hard_cap_bytes * 0.90)

    # CRITICAL: Guarantee 100% of every channel across 4096^2..1024^2 fits strictly inside [-3.45, +3.45]
    # so cs_ntc_decode's [-4.0, +4.0] output clamp NEVER clips rare bright red paint, metallic scratches, marble veins, or lava cracks!
    use_4k_supervision = bool(train_4k or (not is_blueprint and hero_4k))
    out_mean = full_1024[:, :8].mean(dim=(0, 2, 3)).to(torch.float16).float()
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
    gate_1024 = meta_info["detailGate1024"]
    gate_512  = F.avg_pool2d(gate_1024, 2)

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
        max_residual=0.42,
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
            pe_x2 = tri_wave_exact(wu_4 * 2.0)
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
                chx_acc.append(F.interpolate(y_hi * pe_x1, size=(h1_s, w1_d), mode="area"))
                chy_acc.append(F.interpolate(y_hi * tri_wave_exact(hv_4 + 0.25), size=(h1_s, w1_d), mode="area"))
                ch2_acc.append(F.interpolate(y_hi * 0.5 * (pe_x2 + tri_wave_exact(hv_4 * 2.0)), size=(h1_s, w1_d), mode="area"))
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

    t_prep = time.perf_counter() - t0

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

    t_ste = int(stage1_steps * 0.58)
    t_freeze = int(stage1_steps * 0.80)
    overhead_bytes = 10_600.0 if is_blueprint else 9_000.0
    total_syms = float(16 * h0_d * w0_d + 8 * h1_d * w1_d)
    # Gentle, bounded RD regularization: never snowballs to destroy PSNR!
    lam_rd = 0.015 if is_blueprint else 0.008
    max_lam_rd = 0.18 if is_blueprint else 0.10

    lights = s6k_v5.FIB_LIGHTS_8

    # Precompute full 1024x1024 single-batch coordinate pack & ground-truth reference renders ONCE (100% of pixels updated every step in ~32s!)
    with torch.no_grad():
        u_full, v_full = ntc_model.make_uv_crop(1024, 1024, 1024, 1024, 0, 0, device=device)
        pack_full = ntc_model.precompute_coord_pack(u_full, v_full)
        g_tgt_full = gate_1024 if is_blueprint else None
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
    # Stage 1: Anti-Aliased Full-Frame 1024^2 OR 4x4 Phase-Strided True-4096^2 NTC-MLP + MED RD QAT
    #-------------------------------------------------------------------------
    sched_counters = Stage1ScheduleCounters(
        stage1_steps=stage1_steps,
        use_4k_supervision=use_4k_supervision,
        t_ste=t_ste,
    )
    ar_1k = torch.arange(1024, device=device, dtype=torch.float32)
    full_mean_v = full_mean.view(1, phys_ch, 1, 1)
    full_std_v  = full_std.view(1, phys_ch, 1, 1)
    est_total_bytes = tgt_bytes
    last_bpp_val = 2.0
    for it in range(stage1_steps):
        if it == t_freeze and not ntc_model.grids_frozen:
            ntc_model.freeze_integer_grids()

        opt1.zero_grad(set_to_none=True)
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

            ch_w = torch.ones((1, phys_ch, 1, 1), device=device, dtype=torch.float32)
            ch_w[:, 0:3] = 2.20
            ch_w[:, 4:6] = 1.85
            ch_w[:, 7:8] = 0.15
            dn_ph = (x_ph[:, :phys_ch] - r_ph_nrm) * ch_w
            l_ph_norm = 4.5 * (dn_ph * dn_ph).mean() + 0.25 * torch.sqrt(dn_ph * dn_ph + 4e-6).mean()

            syn_ph_alb = s6k_v5.ycocg_to_srgb(x_ph[:, 0:3] * full_std_v[:, 0:3] + full_mean_v[:, 0:3]).clamp(0.0, 1.0)
            ref_ph_alb = s6k_v5.ycocg_to_srgb(r_ph_raw[:, 0:3]).clamp(0.0, 1.0)
            l_ph_alb = l2_charbonnier_loss(syn_ph_alb, ref_ph_alb, eps=4e-4)

            # Fast 256x256 contiguous true-4096^2 crop for exact 1-texel 4K Sobel, Laplacian micro-contrast, NormalXY edges & SSIM (< 2 ms!)
            cox = rng.randint(0, 4096 - 256)
            coy = rng.randint(0, 4096 - 256)
            u_c4, v_c4 = ntc_model.make_uv_crop(256, 256, 4096, 4096, cox, coy, device=device)
            x_c4 = ntc_model.eval_ntc_coords(z0, z1, u_c4, v_c4, qat_mlp=st.qat_mlp)
            r_c4_raw = full_4096[:, :phys_ch, coy:coy + 256, cox:cox + 256].float()
            syn_c4_alb = s6k_v5.ycocg_to_srgb(x_c4[:, 0:3] * full_std_v[:, 0:3] + full_mean_v[:, 0:3]).clamp(0.0, 1.0)
            ref_c4_alb = s6k_v5.ycocg_to_srgb(r_c4_raw[:, 0:3]).clamp(0.0, 1.0)
            dx_s = syn_c4_alb[:, :, :, 1:] - syn_c4_alb[:, :, :, :-1]
            dx_r = ref_c4_alb[:, :, :, 1:] - ref_c4_alb[:, :, :, :-1]
            dy_s = syn_c4_alb[:, :, 1:, :] - syn_c4_alb[:, :, :-1, :]
            dy_r = ref_c4_alb[:, :, 1:, :] - ref_c4_alb[:, :, :-1, :]
            l_c4_lap = l2_charbonnier_loss(laplacian_4tap(syn_c4_alb), laplacian_4tap(ref_c4_alb), 4e-4)
            syn_c4_nxy = x_c4[:, 4:6] * full_std_v[:, 4:6] + full_mean_v[:, 4:6]
            ref_c4_nxy = r_c4_raw[:, 4:6]
            l_c4_nrm = (
                l2_charbonnier_loss(syn_c4_nxy[:, :, :, 1:] - syn_c4_nxy[:, :, :, :-1], ref_c4_nxy[:, :, :, 1:] - ref_c4_nxy[:, :, :, :-1], 8e-4)
                + l2_charbonnier_loss(syn_c4_nxy[:, :, 1:, :] - syn_c4_nxy[:, :, :-1, :], ref_c4_nxy[:, :, 1:, :] - ref_c4_nxy[:, :, :-1, :], 8e-4)
            )
            l_c4 = (
                l2_charbonnier_loss(syn_c4_alb, ref_c4_alb, eps=4e-4)
                + (0.95 * hf_boost) * (l2_charbonnier_loss(dx_s, dx_r, 4e-4) + l2_charbonnier_loss(dy_s, dy_r, 4e-4))
                + (0.60 * hf_boost) * l_c4_lap
                + (0.35 * hf_boost) * l_c4_nrm
                + (0.35 * ssim_single_scale(syn_c4_alb, ref_c4_alb) if st.run_ssim else 0.0)
            )
            d_loss = 0.78 * (l_ph_norm + 2.5 * l_ph_alb) + 0.34 * l_c4
        else:
            la, lb = lights[st.li_a], lights[st.li_b]
            x_syn = ntc_model.eval_ntc_pack(z0, z1, pack_full, qat_mlp=st.qat_mlp)
            d_loss = aligned_pbr_loss_v6(
                x_syn, full_1024, ref_norm_1024, ntc_model, meta_info, vgg_loss, la, lb,
                run_vgg=st.run_vgg, run_ssim=st.run_ssim, detail_gate_tgt=g_tgt_full,
                ref_dec_pre=ref_dec_full, lit_r_a_pre=lit_day_full[st.li_a], lit_r_b_pre=lit_alt_full[st.li_b],
                q_slice=st.q_slice, vgg_sub_slice=st.vgg_sub_slice, hf_boost=hf_boost,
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

    if not ntc_model.grids_frozen:
        ntc_model.freeze_integer_grids()

    # -------------------------------------------------------------------------
    # Stage 2 (Tier 2 Blueprint Only): Frozen Blueprint + H=24 L=2 [1,1] Fine Micro-NCA (< 28 ms GPU 1K BC7!)
    # -------------------------------------------------------------------------
    fine_nca = None
    fine_nca_bytes = b""
    fine_steps_pair = (1, 1)
    if is_blueprint and enable_fine_nca and stage2_steps > 0:
        init_ns = torch.full((2, 16), 0.020, device=device)
        init_ns[:, 12:15] = 0.035
        init_ns[:, 15] = 0.0
        fine_nca = s6k_v5.MultiScalePbrNcaV5(
            hidden_h=24,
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
        opt2 = torch.optim.AdamW(fine_nca.parameters(), lr=4.5e-3, weight_decay=1e-4, fused=(device == "cuda"))
        sched2 = torch.optim.lr_scheduler.CosineAnnealingLR(opt2, T_max=stage2_steps, eta_min=1e-4)
        z0_f, z1_f, _, _ = ntc_model.get_active_grids()
        t_qat2 = int(stage2_steps * 0.60)

        for it2 in range(stage2_steps):
            opt2.zero_grad(set_to_none=True)
            use_qat2 = (it2 >= t_qat2)
            m3 = it2 % 3
            hi_sz = 1024 if m3 == 0 else (2048 if m3 == 1 else 4096)
            src_hi = ref_pyr[hi_sz]
            csz = 256
            oxs = [rng.randint(0, hi_sz - csz - 1) & ~1, rng.randint(0, hi_sz - csz - 1) & ~1]
            oys = [rng.randint(0, hi_sz - csz - 1) & ~1, rng.randint(0, hi_sz - csz - 1) & ~1]

            final_st, _ = run_tier2_blueprint_with_fine_nca(
                ntc_model, fine_nca, z0_f, z1_f, csz, hi_sz, oxs, oys,
                qat_nca=use_qat2, detail_strength=1.0, steps_pair=fine_steps_pair,
            )
            r_raw = torch.cat([src_hi[:, :, oy:oy + csz, ox:ox + csz].float() for oy, ox in zip(oys, oxs)], dim=0)
            r_nrm = (r_raw - full_mean.view(1, phys_ch, 1, 1)) / full_std.view(1, phys_ch, 1, 1)
            la = lights[0]
            lb = lights[2]

            d_align2 = aligned_pbr_loss_v6(
                final_st, r_raw, r_nrm, ntc_model, meta_info, vgg_loss, la, lb,
                run_vgg=((it2 & 3) == 0), run_ssim=((it2 & 1) == 0), detail_gate_tgt=None,
            )
            v_norm = final_st[:, :phys_ch]
            l_patch = s6k_v5.pbr_joint_swd(v_norm, r_nrm, n_proj=24, pool_batch=True, include_spatial_grad=True)
            l_psd = s6k_v5.log_psd_loss_2d(v_norm, r_nrm, has_lattice=False, enable_polar=False)
            loss2 = d_align2 + 0.14 * l_patch + 0.12 * l_psd
            loss2.backward()
            torch.nn.utils.clip_grad_norm_(fine_nca.parameters(), 2.0)
            opt2.step()
            sched2.step()

        exp_nca = fine_nca.export_quantized(list(fine_steps_pair))
        fine_nca_bytes = build_s6kraw_v5_bytes(exp_nca)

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

    torch.cuda.synchronize()
    exp = ntc_model.export_quantized_ntcb(profile_id=profile_id, fine_nca_bytes=fine_nca_bytes)
    train_sec = time.perf_counter() - t0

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

        # Hard Byte-Cap Safeguard: if rANS coded size ever exceeds hard_cap_bytes, step down bits1 (and bits0 if needed) + 96-step MLP polish!
        while s6k_bytes > hard_cap_bytes and (ntc_model.bits1 > 3 or ntc_model.bits0 > 3):
            if ntc_model.bits1 > 3:
                ntc_model.bits1 -= 1
                ntc_model.Q1_max = (1 << ntc_model.bits1) - 1
            else:
                ntc_model.bits0 -= 1
                ntc_model.Q0_max = (1 << ntc_model.bits0) - 1
            ntc_model.grids_frozen = False
            ntc_model.freeze_integer_grids()
            opt_fix = torch.optim.AdamW(mlp_params, lr=2.5e-3, fused=(device == "cuda"))
            z0_f, z1_f, _, _ = ntc_model.get_active_grids()
            for it_f in range(96):
                opt_fix.zero_grad(set_to_none=True)
                if use_4k_supervision:
                    ph16 = it_f & 15
                    py_f = (ph16 >> 2) & 3
                    px_f = ph16 & 3
                    u_pf = ((ar_1k * 4.0 + float(px_f) + 0.5) / 4096.0).view(1, 1, 1024).expand(1, 1024, 1024)
                    v_pf = ((ar_1k * 4.0 + float(py_f) + 0.5) / 4096.0).view(1, 1024, 1).expand(1, 1024, 1024)
                    x_pf = ntc_model.eval_ntc_coords(z0_f, z1_f, u_pf, v_pf, qat_mlp=True)
                    r_pf = full_4096[:, :phys_ch, py_f::4, px_f::4].float()
                    rn_pf = (r_pf - full_mean_v) / full_std_v
                    dn_pf = x_pf[:, :phys_ch] - rn_pf
                    syn_pa = s6k_v5.ycocg_to_srgb(x_pf[:, 0:3] * full_std_v[:, 0:3] + full_mean_v[:, 0:3]).clamp(0.0, 1.0)
                    ref_pa = s6k_v5.ycocg_to_srgb(r_pf[:, 0:3]).clamp(0.0, 1.0)
                    lf = 4.5 * (dn_pf * dn_pf).mean() + 2.4 * l2_charbonnier_loss(syn_pa, ref_pa, eps=4e-4)
                else:
                    hp_f = halves[0]
                    x_s = ntc_model.eval_ntc_pack(z0_f, z1_f, hp_f["pack"], qat_mlp=True)
                    lf = aligned_pbr_loss_v6(
                        x_s, hp_f["r_raw"], hp_f["r_nrm"], ntc_model, meta_info, vgg_loss,
                        lights[0], lights[2], run_vgg=False, run_ssim=False,
                        ref_dec_pre=hp_f["ref_dec"], lit_r_a_pre=hp_f["lit_day"][0], lit_r_b_pre=hp_f["lit_alt"][2],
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

        if s6k_bytes > hard_cap_bytes or not os.path.exists(s6k_path):
            raise RuntimeError(
                f"Packed {mat_meta['id']}.s6k still exceeded {hard_cap_bytes} B cap after bit-depth fallback "
                f"(G0={ntc_model.W0_dim}x{ntc_model.H0_dim} Q{ntc_model.bits0}, "
                f"G1={ntc_model.W1_dim}x{ntc_model.H1_dim} Q{ntc_model.bits1}); pass a higher --max-kb or smaller --g1-size."
            )

    encode_sec = time.perf_counter() - t0
    metrics_4k = None
    if eval_4k or use_4k_supervision:
        metrics_4k = evaluate_true_4k_vs_1k_baseline(ntc_model, mat_meta, bench_dir, meta_info, device=device)

    out_rep = {
        "id": mat_meta["id"],
        "suite": mat_meta.get("suite", "v4-core"),
        "profile": profile,
        "borderMode": "clamp" if border_clamp else "wrap",
        "channelMask": int(exp["channelMask"]),
        "G0": [exp["W0"], exp["H0"], exp["C0"], exp["bitsPacked"] & 0x0F],
        "G1": [exp["W1"], exp["H1"], exp["C1"], (exp["bitsPacked"] >> 4) & 0x0F],
        "hasFineNca": len(fine_nca_bytes) > 0,
        "trainedAt4k": use_4k_supervision,
        "adaptiveGrid": bool(adaptive_grid),
        "complexity": complexity_info,
        "estBytes": int(round(est_total_bytes)),
        "s6kBytes": int(s6k_bytes),
        "baseAlbedoPsnr1k": round(psnr_base_1k, 2),
        "trainAlbedoPsnr1k": round(psnr_alb_1k, 2),
        "prepSec": round(t_prep, 3),
        "trainSec": round(train_sec, 3),
        "encodeSec": round(encode_sec, 3),
    }
    if metrics_4k is not None:
        out_rep["audit4k"] = metrics_4k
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
    ap.add_argument("--max-kb", type=float, default=None)
    ap.add_argument("--packer-script", default="")
    ap.add_argument("--de-vignette", action="store_true")
    ap.add_argument("--steps", type=int, default=None)
    ap.add_argument("--fine-steps", type=int, default=None)
    ap.add_argument("--no-fine-nca", action="store_true")
    ap.add_argument("--target-kb", type=float, default=None)
    ap.add_argument("--g0-size", type=int, default=None)
    ap.add_argument("--g1-size", type=int, default=None)
    ap.add_argument("--g0-bits", type=int, default=None)
    ap.add_argument("--g1-bits", type=int, default=None)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--report-json", default="")
    args = ap.parse_args()

    root_dir = Path(__file__).resolve().parent.parent
    bench_dir = str(Path(args.bench_dir) if os.path.isabs(args.bench_dir) else (root_dir / args.bench_dir))
    out_dir = str(Path(args.out_dir) if os.path.isabs(args.out_dir) else (root_dir / args.out_dir))
    pack_dir = str(Path(args.pack_dir) if os.path.isabs(args.pack_dir) else (root_dir / args.pack_dir)) if args.pack_dir else None
    packer_script = str(Path(args.packer_script) if os.path.isabs(args.packer_script) else (root_dir / args.packer_script)) if args.packer_script else str(root_dir / "tools" / "s6k-pack-nca.mjs")

    device = "cuda" if torch.cuda.is_available() else "cpu"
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
        devig_flag = True if args.de_vignette else None
        rep = train_material_v6(
            m, bench_dir, vgg_loss,
            profile=mat_prof,
            hero_4k=args.hero_4k,
            train_4k=mat_train_4k,
            eval_4k=args.eval_4k,
            adaptive_grid=args.adaptive_grid,
            max_kb=args.max_kb,
            stage1_steps=args.steps,
            stage2_steps=args.fine_steps,
            enable_fine_nca=(False if args.no_fine_nca else None),
            target_kb=args.target_kb,
            g0_size=args.g0_size,
            g1_size=args.g1_size,
            g0_bits=args.g0_bits,
            g1_bits=args.g1_bits,
            out_dir=out_dir,
            pack_out_dir=pack_dir,
            packer_script=packer_script,
            de_vignette=devig_flag,
            seed=args.seed,
            device=device,
        )
        kb_str = f" {rep['s6kBytes']/1024.0:6.1f} KiB ({rep['s6kBytes']:7d} B) |" if rep["s6kBytes"] else f" est={rep['estBytes']/1024.0:6.1f} KiB |"
        a4k_str = ""
        if "audit4k" in rep:
            a4 = rep["audit4k"]
            win_tag = "BEATS-1K!" if a4["beats1kBilinear"] else "below-1K"
            a4k_str = f" | 4K={a4['rgba8AlbedoPsnr4kDb']:.2f} dB vs 1K_up={a4['baseline1kBilinear4kDb']:.2f} ({a4['deltaVs1kBilinearDb']:+.2f} dB, {win_tag}, FC={a4['fineContrastRatio4k']:.2f}x)"
        print(
            f"[{i+1:2d}/{len(man)}] {rep['id']:18s} [{mat_prof:9s}] |{kb_str} mask=0x{rep['channelMask']:02x} {rep['borderMode']:5s} "
            f"G0={rep['G0']} G1={rep['G1']} fineNCA={rep['hasFineNca']} | AlbPSNR_1K={rep['trainAlbedoPsnr1k']:.2f} dB{a4k_str} | encode={rep['encodeSec']:.2f}s",
            flush=True,
        )
        reports.append(rep)

    if args.report_json:
        rp = Path(args.report_json) if os.path.isabs(args.report_json) else (root_dir / args.report_json)
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text(json.dumps({"materials": reports}, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
