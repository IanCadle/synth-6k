#!/usr/bin/env python3
"""
Synth-6K MIT Parametric 3D Textile Weave & Knit Generator (tools/s6k-gen-textiles.py)

Deterministic, 100% project-agnostic, MIT-licensed procedural PBR reference generator for
T^2-periodic 16-bit neutral recolorable textile datasets (albedo, OpenGL normal, roughness,
horizon-traced + inter-yarn aperture AO, physical height, packed ARM, meta.json, manifest.json).

Physical model (true 3D yarn-topology synthesis — zero flat sinusoidal stripes):
  1. Exact integer stitch/yarn repeat counts per tile on T^2 (guaranteed wrap continuity < 0.015).
  2. 3D parametric yarn centerlines (interlocking V-column jersey knit loops, deep 1x1 chunky rib
     knit + recessed purl valleys, staggered honeycomb tuck-stitch piqué cells, twin-warp x single-
     weft 2x2 Oxford basket shirting, C-inf 2/2 45-deg worsted twill floats, and slubbed 1x1 duck
     cotton canvas) with lenticular cross-sections and smooth Z-max interlacing.
  3. True azimuthal multi-ply helical filament twist: theta = P * (2*pi*s/L + dir*arcsin(d/R))
     wrapping naturally around each cylindrical yarn arc, plus secondary micro-fibril grain and
     periodic spun-yarn slub/meander.
  4. Physical height (heightRangeUm) -> 16-bit OpenGL central-difference normals
     n_gl = (-dH/du, +dH/dv, nz), 16-azimuth periodic horizon AO + inter-yarn aperture occlusion,
     physically coupled matte/satin roughness, and exact 0.500-centered achromatic recolorable
     albedo (mean RGB = 0.500, mean Co = mean Cg = 0.000, P99-P01 in [0.10, 0.24]).
"""
import argparse
import json
import math
import struct
import time
import zlib
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

try:
    import cv2
except ImportError:
    cv2 = None


# -----------------------------------------------------------------------------
# Preset Specifications (6 MIT Neutral Recolorable Textile Weaves)
# -----------------------------------------------------------------------------
TEXTILE_PRESETS = {
    "cotton_jersey": {
        "id": "cotton_jersey",
        "label": "Single-Jersey Combed Cotton Knit",
        "weaveType": "single_jersey_knit",
        "category": "textile",
        "defaultTileMm": 20.0,
        "heightRangeUm": 150.0,
        "walesPerTile": 36,     # 1.80 wales/mm
        "coursesPerTile": 48,   # 2.40 courses/mm
        "roughMin": 0.78,
        "roughMax": 0.90,
        "lumaSpanP99P01": 0.165,
        "aoFloor": 0.48,
        "aoPower": 1.12,
        "aoMaxRadiusMm": 0.35,
        "expectedFftPeaksCycPerMm": [1.80, 2.40],
        "recommendedTint": "crimson",
    },
    "chunky_rib_knit": {
        "id": "chunky_rib_knit",
        "label": "Chunky 3-Ply Fisherman Rib Knit",
        "weaveType": "chunky_rib_knit",
        "category": "textile",
        "defaultTileMm": 40.0,
        "heightRangeUm": 620.0,
        "ribsPerTile": 11,      # 3.64 mm rib pitch (0.275 cyc/mm > 0.25)
        "coursesPerTile": 18,   # 2.22 mm course pitch (0.450 cyc/mm)
        "roughMin": 0.80,
        "roughMax": 0.94,
        "lumaSpanP99P01": 0.195,
        "aoFloor": 0.38,
        "aoPower": 1.20,
        "aoMaxRadiusMm": 1.80,
        "expectedFftPeaksCycPerMm": [0.275, 0.45],
        "recommendedTint": "oatmeal",
    },
    "pique_polo": {
        "id": "pique_polo",
        "label": "Honeycomb Waffle Pique Knit (Polo)",
        "weaveType": "pique_honeycomb",
        "category": "textile",
        "defaultTileMm": 25.0,
        "heightRangeUm": 260.0,
        "cellsXPerTile": 20,    # 1.25 mm diamond pitch (0.80 cyc/mm)
        "cellsYPerTile": 20,    # 1.25 mm diamond pitch (0.80 cyc/mm)
        "roughMin": 0.76,
        "roughMax": 0.88,
        "lumaSpanP99P01": 0.185,
        "aoFloor": 0.44,
        "aoPower": 1.15,
        "aoMaxRadiusMm": 0.65,
        "expectedFftPeaksCycPerMm": [0.80, 1.131],
        "recommendedTint": "navy",
    },
    "oxford_weave": {
        "id": "oxford_weave",
        "label": "Crisp 2x2 Basket-Weave Oxford Shirting",
        "weaveType": "oxford_basket_2x2",
        "category": "textile",
        "defaultTileMm": 20.0,
        "heightRangeUm": 175.0,
        "warpPairsPerTile": 24,   # 48 fine warp yarns = 2.40/mm, 12 basket cycles = 0.60 cyc/mm
        "weftYarnsPerTile": 32,   # 32 heavier weft yarns = 1.60/mm, 16 basket cycles = 0.80 cyc/mm
        "roughMin": 0.68,
        "roughMax": 0.82,
        "lumaSpanP99P01": 0.175,
        "aoFloor": 0.50,
        "aoPower": 1.08,
        "aoMaxRadiusMm": 0.40,
        "expectedFftPeaksCycPerMm": [0.80, 1.20, 1.60, 2.40],
        "recommendedTint": "navy",
    },
    "wool_twill": {
        "id": "wool_twill",
        "label": "2/2 Diagonal 45-Deg Tailored Worsted Wool Twill",
        "weaveType": "twill_2_2_45deg",
        "category": "textile",
        "defaultTileMm": 25.0,
        "heightRangeUm": 220.0,
        "yarnsPerTile": 64,     # 2.56 yarns/mm; 16 diagonal twill repeats -> 0.905 cyc/mm @ 45 deg
        "roughMin": 0.72,
        "roughMax": 0.86,
        "lumaSpanP99P01": 0.170,
        "aoFloor": 0.48,
        "aoPower": 1.12,
        "aoMaxRadiusMm": 0.48,
        "expectedFftPeaksCycPerMm": [0.905, 2.56],
        "recommendedTint": "charcoal",
    },
    "canvas_shoe": {
        "id": "canvas_shoe",
        "label": "Heavyweight 1x1 Plain-Weave Duck Cotton Canvas",
        "weaveType": "plain_duck_canvas_1x1",
        "category": "textile",
        "defaultTileMm": 30.0,
        "heightRangeUm": 310.0,
        "warpYarnsPerTile": 44,  # 1.467/mm
        "weftYarnsPerTile": 40,  # 1.333/mm
        "roughMin": 0.82,
        "roughMax": 0.94,
        "lumaSpanP99P01": 0.190,
        "aoFloor": 0.44,
        "aoPower": 1.18,
        "aoMaxRadiusMm": 0.55,
        "expectedFftPeaksCycPerMm": [1.333, 1.467],
        "recommendedTint": "olive",
    },
}


# -----------------------------------------------------------------------------
# Lossless 16-Bit PNG Writer (cv2 + pure-stdlib fallback — matches s6k-gen-skin.py)
# -----------------------------------------------------------------------------
def _png_chunk(ctype: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)


def write_png16_stdlib(path: str, arr_u16: np.ndarray) -> None:
    """Lossless pure-stdlib 16-bit PNG writer (grayscale HxW or RGB HxWx3, filter=0)."""
    a = np.ascontiguousarray(arr_u16, dtype=">u2")
    if a.ndim == 2:
        h, w = a.shape
        color_type = 0
        raw_rows = a.view(np.uint8).reshape(h, w * 2)
    elif a.ndim == 3 and a.shape[2] == 3:
        h, w, _ = a.shape
        color_type = 2
        raw_rows = a.view(np.uint8).reshape(h, w * 6)
    else:
        raise ValueError(f"Expected HxW or HxWx3 uint16 array, got {a.shape}")
    prefix = np.zeros((h, 1), dtype=np.uint8)
    payload = np.concatenate([prefix, raw_rows], axis=1).tobytes()
    ihdr = struct.pack(">IIBBBBB", w, h, 16, color_type, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", zlib.compress(payload, level=4))
        + _png_chunk(b"IEND", b"")
    )
    with open(path, "wb") as f:
        f.write(png)


def save_png16(path: str, arr_f01: np.ndarray) -> None:
    arr_u16 = np.clip(np.rint(np.asarray(arr_f01, dtype=np.float64) * 65535.0), 0.0, 65535.0).astype(np.uint16)
    if cv2 is not None:
        img = arr_u16[..., ::-1] if (arr_u16.ndim == 3 and arr_u16.shape[2] == 3) else arr_u16
        ok, buf = cv2.imencode(".png", img, [cv2.IMWRITE_PNG_COMPRESSION, 3])
        if ok:
            with open(path, "wb") as f:
                f.write(buf.tobytes())
            return
    write_png16_stdlib(path, arr_u16)


# -----------------------------------------------------------------------------
# T^2-Periodic Procedural Utilities (Slub, Bandpass Fuzz, Horizon AO)
# -----------------------------------------------------------------------------
@torch.no_grad()
def _fft_bandpass_noise_t2(size: int, tile_mm: float, f_lo_cmm: float, f_hi_cmm: float,
                           slope: float, rng: np.random.Generator, device: str,
                           aniso_angle_deg: float = None, aniso_power: float = 0.0) -> torch.Tensor:
    """Exact T^2-periodic isotropic or directional bandpass micro-noise in cycles/mm."""
    white = torch.from_numpy(rng.standard_normal((size, size)).astype(np.float32)).to(device)
    spec = torch.fft.rfft2(white)
    ky = torch.fft.fftfreq(size, d=tile_mm / float(size), device=device).view(size, 1)
    kx = torch.fft.rfftfreq(size, d=tile_mm / float(size), device=device).view(1, size // 2 + 1)
    freq = torch.sqrt(kx * kx + ky * ky)
    t_lo = ((freq - f_lo_cmm) / max(0.35 * f_lo_cmm, 0.12)).clamp(0.0, 1.0)
    w_lo = 0.5 - 0.5 * torch.cos(math.pi * t_lo)
    t_hi = ((f_hi_cmm - freq) / max(0.35 * f_hi_cmm, 0.35)).clamp(0.0, 1.0)
    w_hi = 0.5 - 0.5 * torch.cos(math.pi * t_hi)
    amp = (w_lo * w_hi) / (freq.clamp_min(0.35) ** slope)
    if aniso_angle_deg is not None and aniso_power > 0.0:
        # Attenuate frequencies along the fiber direction so streaks align with aniso_angle_deg
        th = math.radians(aniso_angle_deg)
        dir_dot = (kx * math.cos(th) + ky * math.sin(th)).abs() / freq.clamp_min(1e-6)
        amp = amp * ((1.0 - 0.85 * dir_dot * dir_dot).clamp_min(0.08) ** aniso_power)
    amp[0, 0] = 0.0
    out = torch.fft.irfft2(spec * amp, s=(size, size))
    out = out - out.mean()
    return out / out.std().clamp_min(1e-6)


def _make_strand_slub_table(n_strands: int, n_samples: int, rng: np.random.Generator,
                            n_harmonics: int = 5, device: str = "cpu") -> torch.Tensor:
    """
    Deterministic per-yarn T^2-periodic slub profile [n_strands, n_samples], zero-mean unit-std.
    Index with [strand_idx % n_strands, sample_idx % n_samples] for exact T^2 wrapping!
    """
    t = np.linspace(0.0, 2.0 * math.pi, n_samples, endpoint=False, dtype=np.float32)[None, :]
    out = np.zeros((n_strands, n_samples), dtype=np.float32)
    # Per-strand subtle DC bias (zero-sum across strands so global mean stays neutral!)
    dc = rng.normal(0.0, 0.45, size=(n_strands, 1)).astype(np.float32)
    dc -= dc.mean()
    out += dc
    for k in range(1, n_harmonics + 1):
        ph = rng.uniform(0.0, 2.0 * math.pi, size=(n_strands, 1)).astype(np.float32)
        amp = (rng.uniform(0.4, 1.0, size=(n_strands, 1)) / (k ** 0.85)).astype(np.float32)
        out += amp * np.sin(k * t + ph)
    out -= out.mean()
    out /= max(float(out.std()), 1e-6)
    return torch.from_numpy(out).to(device)


@torch.no_grad()
def _sample_strand_table(table: torch.Tensor, strand_idx: torch.Tensor, coord01: torch.Tensor) -> torch.Tensor:
    """Bilinearly samples [n_strands, M] periodic strand table along coord01 in [0, 1)."""
    n_s, M = table.shape
    si = torch.remainder(strand_idx, n_s)
    pos = torch.remainder(coord01, 1.0) * float(M)
    i0 = torch.floor(pos).to(torch.long) % M
    i1 = (i0 + 1) % M
    fr = pos - torch.floor(pos)
    return table[si, i0] * (1.0 - fr) + table[si, i1] * fr


@torch.no_grad()
def _smooth_max_pair(a: torch.Tensor, b: torch.Tensor, tau: float) -> tuple:
    """Smooth maximum and ownership weight w_b = sigmoid((b - a) / tau) with zero overflow."""
    m = torch.maximum(a, b)
    ea = torch.exp(((a - m) / tau).clamp_min(-30.0))
    eb = torch.exp(((b - m) / tau).clamp_min(-30.0))
    s = ea + eb
    z = m + tau * torch.log(s)
    wb = eb / s
    return z, wb


@torch.no_grad()
def _yarn_dome(d_norm: torch.Tensor) -> torch.Tensor:
    """C^1-smooth lenticular yarn cross-section (1 - d^2)^1.5 with bounded derivative everywhere."""
    t = (1.0 - d_norm * d_norm).clamp_min(0.0)
    return t * torch.sqrt(t + 1e-12)


@torch.no_grad()
def _yarn_envelope(d_norm: torch.Tensor, edge_band: float = 0.28) -> torch.Tensor:
    """C^1 smoothstep pedestal roll-off: 1.0 across core |d| <= 1-edge_band, smoothly 0.0 at |d| = 1."""
    s = ((1.0 - d_norm.abs()) / edge_band).clamp(0.0, 1.0)
    return s * s * (3.0 - 2.0 * s)


@torch.no_grad()
def _yarn_ply_relief(d_norm: torch.Tensor, s_coord: torch.Tensor, n_plies: int,
                     twist_cycles: float, twist_dir: float = 1.0,
                     fibril_gain: float = 0.24) -> tuple:
    """
    True 3D cylindrical helical ply twist along a yarn of normalized cross-section d_norm in [-1, 1].
    Uses bounded-derivative asin(0.86 * d) and C^1 (1 - d^2)^2 edge taper so 4096^2 gradients stay
    strictly smooth with zero singular edge spikes.
    Returns (ply_height_delta in [-1, 1], ply_luma_delta in [-1, 1]).
    """
    dc = d_norm.clamp(-1.0, 1.0)
    phi = torch.asin(0.86 * dc)
    edge_taper = (1.0 - dc * dc).clamp_min(0.0)
    taper2 = edge_taper * edge_taper
    theta = float(n_plies) * (2.0 * math.pi * twist_cycles * s_coord + twist_dir * phi)
    c1 = torch.cos(theta)
    c2 = torch.cos(2.0 * theta)
    ply_lobe = 0.80 * c1 + 0.20 * c2
    fibril = torch.cos(3.0 * theta + 0.7) * 0.70 + torch.cos(4.0 * theta - 0.4) * 0.30
    h_delta = (ply_lobe + fibril_gain * fibril) * taper2
    luma_delta = (0.74 * c1 + 0.26 * fibril) * edge_taper
    return h_delta, luma_delta


@torch.no_grad()
def _compute_horizon_ao_t2(h_mm: torch.Tensor, tile_mm: float, n_az: int = 16,
                           max_r_mm: float = 0.40, power: float = 1.15, floor: float = 0.42) -> torch.Tensor:
    """
    16-azimuth T^2-periodic horizon-traced AO from physical height H_mm [N, N].
    When N > 2048 on CPU, traces macro horizon occlusion at 2048^2 (circular-padded bilinear
    upsample back to N) and fuses with full-resolution local crevice occlusion for exact 4K detail
    and fast deterministic execution.
    """
    N = h_mm.shape[0]
    dev = h_mm.device
    trace_n = min(N, 2048) if dev.type == "cpu" else N
    if trace_n < N:
        factor = N // trace_n
        h_tr = F.avg_pool2d(h_mm.view(1, 1, N, N), kernel_size=factor, stride=factor).view(trace_n, trace_n)
    else:
        h_tr = h_mm

    dx_mm = tile_mm / float(trace_n)
    max_r_px = max(4.0, max_r_mm / dx_mm)
    n_steps = 10
    radii_px = np.unique(np.maximum(1, np.round(np.geomspace(1.0, max_r_px, n_steps)).astype(np.int32)))

    angles = np.linspace(0.0, 2.0 * math.pi, n_az, endpoint=False)
    steps = []
    for a in angles:
        ca, sa = math.cos(a), math.sin(a)
        az_steps = []
        for r in radii_px:
            ox = int(round(ca * r))
            oy = int(round(sa * r))
            if ox == 0 and oy == 0:
                continue
            az_steps.append((ox, oy, 1.0 / (math.hypot(ox, oy) * dx_mm)))
        steps.append(az_steps)

    ao_tr = torch.empty((trace_n, trace_n), device=dev, dtype=torch.float32)
    x_idx = torch.arange(trace_n, device=dev, dtype=torch.long)
    strip_h = 256 if trace_n >= 1024 else trace_n
    for y0 in range(0, trace_n, strip_h):
        y1 = min(trace_n, y0 + strip_h)
        y_idx = torch.arange(y0, y1, device=dev, dtype=torch.long)
        h_c = h_tr[y0:y1, :]
        vis_acc = torch.zeros_like(h_c)
        for az_steps in steps:
            max_tan = torch.zeros_like(h_c)
            for ox, oy, inv_d in az_steps:
                sy = (y_idx + oy) % trace_n
                sx = (x_idx + ox) % trace_n
                h_n = h_tr.index_select(0, sy).index_select(1, sx)
                max_tan = torch.maximum(max_tan, (h_n - h_c) * inv_d)
            sin_h = max_tan / torch.sqrt(1.0 + max_tan * max_tan)
            vis_acc = vis_acc + (1.0 - sin_h)
        vis = (vis_acc / float(len(steps))).clamp(0.0, 1.0)
        ao_tr[y0:y1, :] = (vis ** power).clamp(floor, 1.0)

    if trace_n < N:
        # Exact T^2 circular-padded bilinear upsample (zero seam error!)
        pad = 2
        ao_4d = ao_tr.view(1, 1, trace_n, trace_n)
        ao_pad = F.pad(ao_4d, (pad, pad, pad, pad), mode="circular")
        scale = N // trace_n
        up_full = F.interpolate(ao_pad, scale_factor=scale, mode="bilinear", align_corners=False)
        ao_out = up_full[0, 0, pad * scale : pad * scale + N, pad * scale : pad * scale + N].contiguous()
        # Local 4K fine ply-crevice micro-AO modulation from full-res height Laplacian
        h_blur = 0.25 * (
            torch.roll(h_mm, 1, 0) + torch.roll(h_mm, -1, 0)
            + torch.roll(h_mm, 1, 1) + torch.roll(h_mm, -1, 1)
        )
        local_dep = (h_blur - h_mm).clamp_min(0.0) / max(dx_mm * 0.85, 1e-5)
        micro_occ = (1.0 - 0.14 * torch.tanh(local_dep)).clamp(0.84, 1.0)
        return (ao_out * micro_occ).clamp(floor, 1.0)
    return ao_tr


# -----------------------------------------------------------------------------
# Parametric 3D Knit Loop Evaluator (Exact Closest-Point to Curved Yarn Arcs)
# -----------------------------------------------------------------------------
@torch.no_grad()
def _eval_knit_loop_segment_closest(px: torch.Tensor, py: torch.Tensor,
                                    pts_x: np.ndarray, pts_y: np.ndarray,
                                    pts_z: np.ndarray, pts_s: np.ndarray,
                                    pts_r: np.ndarray,
                                    n_plies: int, twist_cycles: float, twist_dir: float,
                                    ply_amp: float, z_scale: float, fibril_gain: float = 0.24):
    """
    Computes the exact continuous closest-point distance field (d_signed, arc-length s, elevation z)
    to a non-self-intersecting 3D yarn curve first, then evaluates cross-section & helical ply twist
    ONCE cleanly along the curve (zero segment end-cap bumps or creases!).
    """
    H, W = px.shape
    dev = px.device
    px_min = float(px.min().item())
    px_max = float(px.max().item())
    py_min = float(py.min().item())
    py_max = float(py.max().item())

    best_dn_abs = torch.full((H, W), 1e6, device=dev, dtype=torch.float32)
    best_dn_sgn = torch.zeros((H, W), device=dev, dtype=torch.float32)
    best_s = torch.zeros((H, W), device=dev, dtype=torch.float32)
    best_zb = torch.zeros((H, W), device=dev, dtype=torch.float32)
    any_hit = False

    n_seg = len(pts_x) - 1
    for k in range(n_seg):
        ax, ay, az, as0, ar0 = float(pts_x[k]), float(pts_y[k]), float(pts_z[k]), float(pts_s[k]), float(pts_r[k])
        bx, by, bz, bs1, br1 = float(pts_x[k + 1]), float(pts_y[k + 1]), float(pts_z[k + 1]), float(pts_s[k + 1]), float(pts_r[k + 1])
        rmax = max(ar0, br1)
        if max(ax, bx) + rmax < px_min or min(ax, bx) - rmax > px_max or max(ay, by) + rmax < py_min or min(ay, by) - rmax > py_max:
            continue
        ex, ey = bx - ax, by - ay
        el2 = ex * ex + ey * ey + 1e-12
        dx = px - ax
        dy = py - ay
        t = ((dx * ex + dy * ey) / el2).clamp(0.0, 1.0)
        rx = dx - t * ex
        ry = dy - t * ey
        dist_mag = torch.sqrt(rx * rx + ry * ry + 1e-12)
        rad = ar0 + t * (br1 - ar0)
        dn_abs = dist_mag / rad.clamp_min(1e-5)
        closer = (dn_abs < 1.0) & (dn_abs < best_dn_abs)
        if not bool(closer.any()):
            continue
        any_hit = True
        cross_sign = torch.where((ex * ry - ey * rx) >= 0.0, 1.0, -1.0)
        best_dn_abs = torch.where(closer, dn_abs, best_dn_abs)
        best_dn_sgn = torch.where(closer, dn_abs * cross_sign, best_dn_sgn)
        best_s = torch.where(closer, as0 + t * (bs1 - as0), best_s)
        best_zb = torch.where(closer, az + t * (bz - az), best_zb)

    if not any_hit:
        z0 = torch.zeros((H, W), device=dev, dtype=torch.float32)
        return z0, z0, z0

    inside = best_dn_abs < 1.0
    d_n = best_dn_sgn.clamp(-1.0, 1.0)
    prof = torch.where(inside, _yarn_dome(d_n), torch.zeros_like(d_n))
    env = torch.where(inside, _yarn_envelope(d_n, edge_band=0.34), torch.zeros_like(d_n))
    ply_h, ply_l = _yarn_ply_relief(d_n, best_s, n_plies=n_plies, twist_cycles=twist_cycles,
                                    twist_dir=twist_dir, fibril_gain=fibril_gain)
    z_out = (best_zb + z_scale * (prof + ply_amp * ply_h)) * env
    luma_out = ply_l + 0.35 * (prof - 0.5)
    cov_out = prof * env
    return z_out, luma_out, cov_out


def _build_knit_v_loop_polyline(w_bot: float, w_top: float, y_bot: float, y_head: float,
                                r_leg: float, r_head: float, z_leg: float, z_head: float,
                                z_pinch: float, n_pts: int = 25):
    """
    Constructs one complete interlocking knit stitch loop in local cell coordinates (u in [0,1), v in [0,1)):
      - Rises from bottom-left pinch (0.5 - w_bot, y_bot) up-left leg to (0.5 - w_top, y_head - 0.25)
      - Arches smoothly over the crown/head (0.5, y_head) where it tucks UNDER the course above
      - Descends down-right leg to bottom-right pinch (0.5 + w_bot, y_bot)
    """
    ts = np.linspace(0.0, 1.0, n_pts, dtype=np.float64)
    xs = np.zeros(n_pts, dtype=np.float64)
    ys = np.zeros(n_pts, dtype=np.float64)
    zs = np.zeros(n_pts, dtype=np.float64)
    rs = np.zeros(n_pts, dtype=np.float64)
    for idx, t in enumerate(ts):
        # Symmetric phase u in [-1, +1] around loop apex (t = 0.5)
        s = (t - 0.5) * 2.0  # -1 at left foot, 0 at crown apex, +1 at right foot
        a = abs(s)
        sgn = -1.0 if s < 0.0 else (1.0 if s > 0.0 else 0.0)
        if a <= 0.34:
            # Rounded semicircular crown/head arc passing behind next course's V-legs
            ang = (s / 0.34) * (0.5 * math.pi)
            xs[idx] = 0.5 + w_top * math.sin(ang)
            ys[idx] = (y_head - 0.26) + 0.26 * math.cos(ang)
            # Crown dips behind next course at very top
            zs[idx] = z_head + (z_leg - z_head) * (math.sin(abs(ang)) ** 1.5)
            rs[idx] = r_head + (r_leg - r_head) * abs(math.sin(ang))
        else:
            # Characteristic slanted knit V-leg tapering smoothly inward toward bottom pinch
            u_leg = (a - 0.34) / 0.66  # 0 at shoulder, 1 at bottom foot
            xs[idx] = 0.5 + sgn * (w_top * (1.0 - u_leg) + w_bot * u_leg + 0.03 * math.sin(math.pi * u_leg))
            ys[idx] = (y_head - 0.26) * (1.0 - u_leg) + y_bot * u_leg
            # Bold proud front V-leg arching highest in mid-leg, dipping smoothly into bottom pinch
            arch = math.sin(math.pi * (0.12 + 0.78 * u_leg))
            zs[idx] = z_pinch + (z_leg - z_pinch) * (0.35 + 0.65 * arch) * (1.0 - 0.45 * (u_leg ** 2.6))
            rs[idx] = r_leg * (1.0 - 0.08 * u_leg)

    ds = np.hypot(np.diff(xs), np.diff(ys))
    ss = np.concatenate([[0.0], np.cumsum(ds)])
    return xs, ys, zs, ss, rs


def _build_sinker_bridge_polyline(x0: float, x1: float, y_base: float, y_dip: float,
                                  r_sink: float, z_sink: float, n_pts: int = 9):
    """Recessed sinker arc bridging adjacent wales behind the knit face."""
    ts = np.linspace(0.0, 1.0, n_pts, dtype=np.float64)
    xs = x0 + (x1 - x0) * ts
    ys = y_base - y_dip * np.sin(math.pi * ts)
    zs = z_sink - 0.06 * np.sin(math.pi * ts)
    rs = np.full(n_pts, r_sink, dtype=np.float64)
    ds = np.hypot(np.diff(xs), np.diff(ys))
    ss = np.concatenate([[0.0], np.cumsum(ds)])
    return xs, ys, zs, ss, rs


# -----------------------------------------------------------------------------
# Individual Textile Weave Field Synthesizers
# Each returns dict(h01, raw_luma, rough_f, cov_mask) as float32 tensors [N, N]
# -----------------------------------------------------------------------------
@torch.no_grad()
def _synth_cotton_jersey(spec: dict, size: int, tile_mm: float, rng: np.random.Generator, dev: str) -> dict:
    """Fine interlocking V-column single-jersey combed cotton knit."""
    nw = int(spec["walesPerTile"])
    nc = int(spec["coursesPerTile"])
    # Gentle T^2-periodic knit tension meander (organic hand, never robotic!)
    wob_x = 0.032 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.35, f_hi_cmm=1.8, slope=1.1, rng=rng, device=dev)
    wob_y = 0.028 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.35, f_hi_cmm=1.8, slope=1.1, rng=rng, device=dev)
    fuzz = _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=4.0, f_hi_cmm=14.0, slope=0.85, rng=rng, device=dev)
    slub_course = _make_strand_slub_table(nc, 128, rng, n_harmonics=5, device=dev)

    # Canonical interlocking single-jersey loop + back sinker bridge
    lx, ly, lz, ls, lr = _build_knit_v_loop_polyline(
        w_bot=0.145, w_top=0.335, y_bot=-0.16, y_head=1.14,
        r_leg=0.245, r_head=0.220, z_leg=0.64, z_head=0.34, z_pinch=0.44, n_pts=15,
    )
    sx, sy, sz, ss, sr = _build_sinker_bridge_polyline(
        x0=0.645, x1=1.355, y_base=-0.14, y_dip=0.16, r_sink=0.20, z_sink=0.20, n_pts=5,
    )

    h_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    luma_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    cov_out = torch.empty((size, size), device=dev, dtype=torch.float32)

    tile_sz = min(512, size)
    for y0 in range(0, size, tile_sz):
        y1 = min(size, y0 + tile_sz)
        v_lin = ((torch.arange(y0, y1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(-1, 1)
        for x0 in range(0, size, tile_sz):
            x1 = min(size, x0 + tile_sz)
            u_lin = ((torch.arange(x0, x1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(1, -1)

            wx = u_lin * float(nw) + 0.5 + wob_x[y0:y1, x0:x1]
            wy = v_lin * float(nc) + 0.5 + wob_y[y0:y1, x0:x1]
            ci = torch.floor(wx).to(torch.long)
            cj = torch.floor(wy).to(torch.long)
            fx = wx - torch.floor(wx)
            fy = wy - torch.floor(wy)

            best_z = torch.full_like(fx, 0.04)
            best_l = torch.full_like(fx, -0.55)
            best_c = torch.zeros_like(fx)

            # Evaluate overlapping loops across vertical courses dj in {-1, 0, +1} & horizontal wales di in {-1, 0, +1}
            for dj in (-1, 0, 1):
                py_loc = fy - float(dj)
                for di in (-1, 0, 1):
                    px_loc = fx - float(di)
                    z_lp, l_lp, c_lp = _eval_knit_loop_segment_closest(
                        px_loc, py_loc, lx, ly, lz, ls, lr,
                        n_plies=2, twist_cycles=2.2, twist_dir=1.0,
                        ply_amp=0.145, z_scale=0.34, fibril_gain=0.32,
                    )
                    # Subtle per-course spun-cotton yarn slub modulation
                    sl = _sample_strand_table(slub_course, cj + dj, u_lin.expand_as(fx))
                    z_lp = z_lp + 0.022 * sl * c_lp
                    best_z, wb = _smooth_max_pair(best_z, z_lp, tau=0.024)
                    best_l = best_l * (1.0 - wb) + (l_lp + 0.16 * sl) * wb
                    best_c = torch.maximum(best_c, c_lp)

                # Recessed sinker bridge connecting wale 0 -> wale 1 (check di in {-1, 0})
                for di in (-1, 0):
                    px_loc = fx - float(di)
                    z_sk, l_sk, c_sk = _eval_knit_loop_segment_closest(
                        px_loc, py_loc, sx, sy, sz, ss, sr,
                        n_plies=2, twist_cycles=1.8, twist_dir=-1.0,
                        ply_amp=0.10, z_scale=0.22, fibril_gain=0.25,
                    )
                    best_z, wb = _smooth_max_pair(best_z, z_sk, tau=0.026)
                    best_l = best_l * (1.0 - wb) + (l_sk - 0.18) * wb
                    best_c = torch.maximum(best_c, 0.7 * c_sk)

            fz = fuzz[y0:y1, x0:x1]
            h_tile = (best_z + 0.010 * fz * (0.35 + 0.65 * best_c)).clamp(0.02, 0.99)
            h_out[y0:y1, x0:x1] = h_tile
            luma_out[y0:y1, x0:x1] = 0.58 * (h_tile - 0.5) + 0.24 * best_l + 0.040 * fz
            cov_out[y0:y1, x0:x1] = best_c.clamp(0.0, 1.0)

    r_min, r_max = float(spec["roughMin"]), float(spec["roughMax"])
    rough = (r_max - (r_max - r_min) * (0.65 * h_out + 0.35 * cov_out) + 0.012 * fuzz).clamp(r_min, r_max)
    return {"h01": h_out, "raw_luma": luma_out, "rough_f": rough, "cov_mask": cov_out}


@torch.no_grad()
def _synth_chunky_rib_knit(spec: dict, size: int, tile_mm: float, rng: np.random.Generator, dev: str) -> dict:
    """
    Bold vertical 1x1 chunky fisherman rib knit using exact analytic C-inf interlocking V-knit
    loop legs + crown arcs and tightly packed recessed horizontal purl arches — zero polyline
    faceting, crisp diagonal 3-ply twisted wool strands, subtle spun-wool micro-fuzz, and exact
    bilateral symmetry at u = 0 / v = 0 (seamExcess ~ 0.000).
    """
    n_ribs = int(spec["ribsPerTile"])
    nc = int(spec["coursesPerTile"])

    # Gentle hand-knit tension drift + fine velvety spun-wool micro-fuzz (zero lumpy coarse bumps!)
    wob_x = 0.014 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.28, f_hi_cmm=0.95, slope=1.2, rng=rng, device=dev)
    wob_y = 0.014 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.28, f_hi_cmm=0.95, slope=1.2, rng=rng, device=dev)
    fuzz = _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=5.5, f_hi_cmm=16.0, slope=0.90, rng=rng, device=dev)
    slub_course = _make_strand_slub_table(nc, 128, rng, n_harmonics=5, device=dev)
    slub_rib = _make_strand_slub_table(n_ribs * 2, 128, rng, n_harmonics=5, device=dev)

    h_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    luma_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    cov_out = torch.empty((size, size), device=dev, dtype=torch.float32)

    # Analytic interlocking V-knit leg curve x_off(y) and exact derivative dx_off/dy for y in [-0.26, 1.08]
    # Tight bottom V-pinch (0.042) flaring cleanly outward to top shoulder (0.168) -> snug closed knit V braid!
    def _v_leg_curve(y_loc: torch.Tensor) -> tuple:
        t = ((y_loc + 0.24) / 1.32).clamp(0.0, 1.0)
        # Smooth monotonic V-flare peaking near upper shoulder t=0.80, gently rounding into crown tuck
        s_v = 0.5 - 0.5 * torch.cos(math.pi * (t / 0.85).clamp(0.0, 1.0))
        tuck = ((t - 0.82) / 0.18).clamp(0.0, 1.0)
        x_off = 0.042 + 0.128 * s_v - 0.022 * (tuck * tuck)
        ds_dt = 0.5 * (math.pi / 0.85) * torch.sin(math.pi * (t / 0.85).clamp(0.0, 1.0)) * (t < 0.85).float()
        dx_dy = (0.128 * ds_dt - 0.044 * tuck * (t > 0.82).float() / 0.18) / 1.32
        fade_bot = ((y_loc + 0.28) / 0.20).clamp(0.0, 1.0)
        fade_bot = fade_bot * fade_bot * (3.0 - 2.0 * fade_bot)
        fade_top = ((1.14 - y_loc) / 0.22).clamp(0.0, 1.0)
        fade_top = fade_top * fade_top * (3.0 - 2.0 * fade_top)
        end_mask = fade_bot * fade_top
        # Proud arched 3D V-leg elevation: rises out of course below, swells in mid-V, tucks cleanly under course above
        arch_z = 0.40 + 0.30 * torch.sin(math.pi * t) * (1.0 - 0.38 * (t ** 2.0))
        return x_off, dx_dy, arch_z, end_mask

    tile_sz = min(512, size)
    for y0 in range(0, size, tile_sz):
        y1 = min(size, y0 + tile_sz)
        v_lin = ((torch.arange(y0, y1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(-1, 1)
        for x0 in range(0, size, tile_sz):
            x1 = min(size, x0 + tile_sz)
            u_lin = ((torch.arange(x0, x1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(1, -1)

            # Bilateral symmetry at u=0 (purl valley center fx=0) & v=0 (purl crest fy=0.25) -> seamExcess ~ 0.000!
            wx = u_lin * float(n_ribs) + wob_x[y0:y1, x0:x1]
            wy = v_lin * float(nc) + 0.25 + wob_y[y0:y1, x0:x1]
            ci = torch.floor(wx).to(torch.long)
            cj = torch.floor(wy).to(torch.long)
            fx = wx - torch.floor(wx)
            fy = wy - torch.floor(wy)

            best_z = torch.full_like(fx, 0.04)
            best_l = torch.full_like(fx, -0.56)
            best_c = torch.zeros_like(fx)

            # 1. Tightly packed recessed horizontal 3-ply purl arches centered at fx = 0.0 / 1.0
            #    Wrapped dx_p in [-0.5, 0.5): extends +/-0.44 so ends tuck cleanly beneath knit columns at fx=0.5!
            dx_p = torch.remainder(fx + 0.5, 1.0) - 0.5
            x_env_p = ((0.46 - dx_p.abs()) / 0.12).clamp(0.0, 1.0)
            x_env_p = x_env_p * x_env_p * (3.0 - 2.0 * x_env_p)
            p_arch_cos = torch.cos((math.pi * dx_p / 0.46).clamp(-math.pi, math.pi))
            p_arch_sin = torch.sin((math.pi * dx_p / 0.46).clamp(-math.pi, math.pi))
            dy_p_dx = -0.055 * (math.pi / 0.46) * p_arch_sin
            inv_sec_p = torch.rsqrt(1.0 + dy_p_dx * dy_p_dx)
            z_p_base = 0.17 + 0.17 * (0.5 + 0.5 * p_arch_cos)

            for dj in (-1, 0, 1):
                py_c = fy - float(dj)
                sl_c = _sample_strand_table(slub_course, cj + dj, u_lin.expand_as(fx))
                for y_row, tdir in ((0.25, -1.0), (0.75, 1.0)):
                    y_center = y_row + 0.055 * p_arch_cos
                    r_purl = (0.255 * (1.0 + 0.04 * sl_c)).clamp(0.22, 0.28)
                    d_p = ((py_c - y_center) * inv_sec_p / r_purl).clamp(-1.0, 1.0)
                    prof_p = _yarn_dome(d_p)
                    env_p = _yarn_envelope(d_p, edge_band=0.34) * x_env_p
                    ply_hp, ply_lp = _yarn_ply_relief(
                        d_p, dx_p, n_plies=3, twist_cycles=2.2, twist_dir=tdir, fibril_gain=0.30,
                    )
                    z_pr = (z_p_base + 0.20 * (prof_p + 0.20 * ply_hp) + 0.012 * sl_c * prof_p) * env_p
                    best_z, wb = _smooth_max_pair(best_z, z_pr, tau=0.026)
                    best_l = best_l * (1.0 - wb) + (ply_lp + 0.30 * (prof_p - 0.5) - 0.26 + 0.10 * sl_c) * wb
                    best_c = torch.maximum(best_c, 0.72 * prof_p * env_p)

            # 2. Crisp raised 3-ply interlocking V-knit columns centered at fx = 0.50 (snug V-braid, zero hollow window!)
            x_rel = fx - 0.50
            sl_L = _sample_strand_table(slub_rib, ci * 2, v_lin.expand_as(fx))
            sl_R = _sample_strand_table(slub_rib, ci * 2 + 1, v_lin.expand_as(fx))

            for dj in (-1, 0, 1):
                y_loc = fy - float(dj)
                x_off, dx_dy, arch_z, end_mask = _v_leg_curve(y_loc)
                inv_sec_leg = torch.rsqrt(1.0 + dx_dy * dx_dy)

                # Left V-leg (centered at x_rel = -x_off, crisp diagonal 3-ply wool twist)
                r_L = (0.140 * (1.0 + 0.045 * sl_L)).clamp(0.120, 0.158)
                d_L = ((x_rel + x_off) * inv_sec_leg / r_L).clamp(-1.0, 1.0)
                prof_L = _yarn_dome(d_L)
                env_L = _yarn_envelope(d_L, edge_band=0.34) * end_mask
                ply_hL, ply_lL = _yarn_ply_relief(
                    d_L, y_loc * 1.12, n_plies=3, twist_cycles=1.9, twist_dir=1.0, fibril_gain=0.32,
                )
                z_L = (arch_z + 0.29 * (prof_L + 0.20 * ply_hL) + 0.015 * sl_L * prof_L) * env_L
                best_z, wb = _smooth_max_pair(best_z, z_L, tau=0.024)
                best_l = best_l * (1.0 - wb) + (ply_lL + 0.35 * (prof_L - 0.5) + 0.16 + 0.12 * sl_L) * wb
                best_c = torch.maximum(best_c, prof_L * env_L)

                # Right V-leg (centered at x_rel = +x_off, exact mirror diagonal 3-ply wool twist!)
                r_R = (0.140 * (1.0 + 0.045 * sl_R)).clamp(0.120, 0.158)
                d_R = ((x_rel - x_off) * inv_sec_leg / r_R).clamp(-1.0, 1.0)
                prof_R = _yarn_dome(d_R)
                env_R = _yarn_envelope(d_R, edge_band=0.34) * end_mask
                ply_hR, ply_lR = _yarn_ply_relief(
                    d_R, y_loc * 1.12, n_plies=3, twist_cycles=1.9, twist_dir=-1.0, fibril_gain=0.32,
                )
                z_R = (arch_z + 0.29 * (prof_R + 0.20 * ply_hR) + 0.015 * sl_R * prof_R) * env_R
                best_z, wb = _smooth_max_pair(best_z, z_R, tau=0.024)
                best_l = best_l * (1.0 - wb) + (ply_lR + 0.35 * (prof_R - 0.5) + 0.16 + 0.12 * sl_R) * wb
                best_c = torch.maximum(best_c, prof_R * env_R)

                # Smooth semicircular tucked crown arc connecting top shoulders behind course dj+1
                cy_c = (y_loc - 0.80) / 0.22
                cx_c = x_rel / 0.145
                r_el = torch.sqrt(cx_c * cx_c + cy_c * cy_c + 1e-12)
                d_crown = ((r_el - 1.0) / 0.72).clamp(-1.0, 1.0)
                top_half = ((y_loc - 0.68) / 0.16).clamp(0.0, 1.0)
                top_half = top_half * top_half * (3.0 - 2.0 * top_half)
                prof_C = _yarn_dome(d_crown)
                env_C = _yarn_envelope(d_crown, edge_band=0.36) * top_half
                ang_C = torch.atan2(cx_c, cy_c.clamp_min(1e-4))
                ply_hC, ply_lC = _yarn_ply_relief(
                    d_crown, ang_C / math.pi, n_plies=3, twist_cycles=1.8, twist_dir=1.0, fibril_gain=0.28,
                )
                z_C = (0.36 + 0.22 * (prof_C + 0.18 * ply_hC)) * env_C
                best_z, wb = _smooth_max_pair(best_z, z_C, tau=0.028)
                best_l = best_l * (1.0 - wb) + (ply_lC + 0.25 * (prof_C - 0.5) - 0.04) * wb
                best_c = torch.maximum(best_c, 0.85 * prof_C * env_C)

            fz = fuzz[y0:y1, x0:x1]
            h_tile = (best_z + 0.004 * fz * (0.30 + 0.70 * best_c)).clamp(0.02, 0.99)
            h_out[y0:y1, x0:x1] = h_tile
            luma_out[y0:y1, x0:x1] = 0.62 * (h_tile - 0.5) + 0.30 * best_l + 0.030 * fz
            cov_out[y0:y1, x0:x1] = best_c.clamp(0.0, 1.0)

    r_min, r_max = float(spec["roughMin"]), float(spec["roughMax"])
    rough = (r_max - (r_max - r_min) * (0.72 * h_out + 0.28 * cov_out) + 0.010 * fuzz).clamp(r_min, r_max)
    return {"h01": h_out, "raw_luma": luma_out, "rough_f": rough, "cov_mask": cov_out}


@torch.no_grad()
def _synth_pique_polo(spec: dict, size: int, tile_mm: float, rng: np.random.Generator, dev: str) -> dict:
    """Classic staggered diamond/honeycomb waffle piqué tuck-stitch knit with breathable micro-pores."""
    nx_c = int(spec["cellsXPerTile"])
    ny_c = int(spec["cellsYPerTile"])

    wob_x = 0.020 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.35, f_hi_cmm=1.6, slope=1.1, rng=rng, device=dev)
    wob_y = 0.020 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.35, f_hi_cmm=1.6, slope=1.1, rng=rng, device=dev)
    fuzz = _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=3.5, f_hi_cmm=13.5, slope=0.85, rng=rng, device=dev)
    slub = _make_strand_slub_table(ny_c * 2, 128, rng, n_harmonics=5, device=dev)

    # Diagonal honeycomb tuck-stitch bridges (4 arched yarn ribs framing each diamond pit)
    # In cell [0,1)^2, diamond pits sit at (0,0) and (0.5,0.5); bridges run diagonally along |x-y|=0.5 and x+y=0.5/1.5
    ts = np.linspace(0.0, 1.0, 7, dtype=np.float64)
    # 4 raised tuck-bridge yarn arches around the diamond cell
    bridge_defs = [
        # (x0, y0, x1, y1, twist_dir)
        (0.00, 0.50, 0.50, 0.00,  1.0),
        (0.50, 0.00, 1.00, 0.50, -1.0),
        (1.00, 0.50, 0.50, 1.00,  1.0),
        (0.50, 1.00, 0.00, 0.50, -1.0),
    ]
    bridges = []
    for x0b, y0b, x1b, y1b, tdir in bridge_defs:
        bx = x0b + (x1b - x0b) * ts
        by = y0b + (y1b - y0b) * ts
        # Slight knit-tuck double-arch elevation peaking at nodes (0.5,0) & (0,0.5) and mid-rib
        bz = 0.48 + 0.17 * np.sin(math.pi * ts) + 0.08 * np.cos(2.0 * math.pi * ts)
        br = 0.165 + 0.025 * np.sin(math.pi * ts)
        bs = np.concatenate([[0.0], np.cumsum(np.hypot(np.diff(bx), np.diff(by)))])
        bridges.append((bx, by, bz, bs, br, tdir))

    # Recessed fine knit-floor strands crossing inside the diamond pits (leaving tiny breathable pores!)
    back_defs = [
        (0.18, 0.18, 0.82, 0.82,  1.0),
        (0.18, 0.82, 0.82, 0.18, -1.0),
    ]
    backs = []
    for x0b, y0b, x1b, y1b, tdir in back_defs:
        bx = x0b + (x1b - x0b) * ts
        by = y0b + (y1b - y0b) * ts
        bz = 0.18 + 0.08 * np.cos(math.pi * (ts - 0.5))
        br = np.full_like(ts, 0.105)
        bs = np.concatenate([[0.0], np.cumsum(np.hypot(np.diff(bx), np.diff(by)))])
        backs.append((bx, by, bz, bs, br, tdir))

    h_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    luma_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    cov_out = torch.empty((size, size), device=dev, dtype=torch.float32)

    tile_sz = min(512, size)
    for y0 in range(0, size, tile_sz):
        y1 = min(size, y0 + tile_sz)
        v_lin = ((torch.arange(y0, y1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(-1, 1)
        for x0 in range(0, size, tile_sz):
            x1 = min(size, x0 + tile_sz)
            u_lin = ((torch.arange(x0, x1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(1, -1)

            wx = u_lin * float(nx_c) + 0.5 + wob_x[y0:y1, x0:x1]
            wy = v_lin * float(ny_c) + 0.5 + wob_y[y0:y1, x0:x1]
            cj = torch.floor(wy * 2.0).to(torch.long)
            fx = wx - torch.floor(wx)
            fy = wy - torch.floor(wy)
            sl = _sample_strand_table(slub, cj, u_lin.expand_as(fx))

            best_z = torch.full_like(fx, 0.03)
            best_l = torch.full_like(fx, -0.68)
            best_c = torch.zeros_like(fx)

            # Evaluate recessed pit crossing strands first (centered in both (0,0) and (0.5,0.5) diamond cells)
            for ox, oy in ((0.0, 0.0), (-0.5, -0.5), (0.5, -0.5), (-0.5, 0.5), (0.5, 0.5)):
                px_b = fx - ox
                py_b = fy - oy
                for bx, by, bz, bs, br, tdir in backs:
                    z_bk, l_bk, c_bk = _eval_knit_loop_segment_closest(
                        px_b, py_b, bx, by, bz, bs, br,
                        n_plies=2, twist_cycles=2.2, twist_dir=tdir,
                        ply_amp=0.12, z_scale=0.14, fibril_gain=0.25,
                    )
                    best_z, wb = _smooth_max_pair(best_z, z_bk, tau=0.022)
                    best_l = best_l * (1.0 - wb) + (l_bk - 0.34) * wb
                    best_c = torch.maximum(best_c, 0.6 * c_bk)

            # Raised tuck-stitch honeycomb bridge ribs (wrap-safe across boundary neighbor cells!)
            for ox_b, oy_b in ((0.0, 0.0), (-1.0, 0.0), (1.0, 0.0), (0.0, -1.0), (0.0, 1.0)):
                px_br = fx - ox_b
                py_br = fy - oy_b
                for bx, by, bz, bs, br, tdir in bridges:
                    z_br, l_br, c_br = _eval_knit_loop_segment_closest(
                        px_br, py_br, bx, by, bz, bs, br,
                        n_plies=2, twist_cycles=2.5, twist_dir=tdir,
                        ply_amp=0.16, z_scale=0.30, fibril_gain=0.28,
                    )
                    z_br = z_br + 0.018 * sl * c_br
                    best_z, wb = _smooth_max_pair(best_z, z_br, tau=0.022)
                    best_l = best_l * (1.0 - wb) + (l_br + 0.14 * sl + 0.14) * wb
                    best_c = torch.maximum(best_c, c_br)

            # Vertical knit tuck-stitch crown knobs at bridge junctions (0.5, 0) & (0, 0.5)
            for nx_n, ny_n in ((0.5, 0.0), (0.5, 1.0), (0.0, 0.5), (1.0, 0.5)):
                dxn = (fx - nx_n) / 0.20
                dyn = (fy - ny_n) / 0.26
                rn = torch.sqrt(dxn * dxn + dyn * dyn + 1e-12).clamp_max(1.0)
                if bool((rn < 1.0).any()):
                    prof_n = _yarn_dome(rn)
                    env_n = _yarn_envelope(rn, edge_band=0.35)
                    _, ply_ln = _yarn_ply_relief(dxn.clamp(-1.0, 1.0), dyn, 2, 1.5, 1.0, 0.22)
                    z_kn = (0.56 + 0.34 * prof_n) * env_n
                    best_z, wb = _smooth_max_pair(best_z, z_kn, tau=0.032)
                    best_l = best_l * (1.0 - wb) + (ply_ln + 0.22) * wb
                    best_c = torch.maximum(best_c, prof_n * env_n)

            fz = fuzz[y0:y1, x0:x1]
            h_tile = (best_z + 0.009 * fz * (0.3 + 0.7 * best_c)).clamp(0.015, 0.99)
            h_out[y0:y1, x0:x1] = h_tile
            luma_out[y0:y1, x0:x1] = 0.62 * (h_tile - 0.5) + 0.26 * best_l + 0.038 * fz
            cov_out[y0:y1, x0:x1] = best_c.clamp(0.0, 1.0)

    r_min, r_max = float(spec["roughMin"]), float(spec["roughMax"])
    rough = (r_max - (r_max - r_min) * (0.68 * h_out + 0.32 * cov_out) + 0.012 * fuzz).clamp(r_min, r_max)
    return {"h01": h_out, "raw_luma": luma_out, "rough_f": rough, "cov_mask": cov_out}


@torch.no_grad()
def _synth_oxford_weave(spec: dict, size: int, tile_mm: float, rng: np.random.Generator, dev: str) -> dict:
    """
    Classic 2x2 Oxford basket-weave shirting:
    Paired fine vertical mercerized warp yarns crossing a single heavier horizontal spun weft yarn,
    with authentic subtle neutral contrast & roughness separation between warp and weft!
    """
    n_wp_pairs = int(spec["warpPairsPerTile"])   # 24 pairs (= 48 fine vertical warps)
    n_wf = int(spec["weftYarnsPerTile"])         # 32 heavier horizontal wefts

    wob_x = 0.018 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.40, f_hi_cmm=2.0, slope=1.1, rng=rng, device=dev)
    wob_y = 0.018 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.40, f_hi_cmm=2.0, slope=1.1, rng=rng, device=dev)
    fuzz = _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=5.0, f_hi_cmm=16.0, slope=0.90, rng=rng, device=dev)
    slub_wp = _make_strand_slub_table(n_wp_pairs * 2, 128, rng, n_harmonics=5, device=dev)
    slub_wf = _make_strand_slub_table(n_wf, 128, rng, n_harmonics=5, device=dev)

    h_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    luma_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    rough_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    cov_out = torch.empty((size, size), device=dev, dtype=torch.float32)

    r_min, r_max = float(spec["roughMin"]), float(spec["roughMax"])
    tile_sz = min(512, size)
    for y0 in range(0, size, tile_sz):
        y1 = min(size, y0 + tile_sz)
        v_lin = ((torch.arange(y0, y1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(-1, 1)
        for x0 in range(0, size, tile_sz):
            x1 = min(size, x0 + tile_sz)
            u_lin = ((torch.arange(x0, x1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(1, -1)

            gx_f = u_lin * float(n_wp_pairs) + 0.265 + wob_x[y0:y1, x0:x1]
            gy_f = v_lin * float(n_wf) + 0.5 + wob_y[y0:y1, x0:x1]

            # 1. Twin fine vertical warp yarns per basket column (centered at local u = 0.265 and 0.735)
            wp_pair_i = torch.floor(gx_f).to(torch.long)
            wp_loc = gx_f - torch.floor(gx_f)
            # Pick nearest of the twin threads in the pair (0 -> center 0.265, 1 -> center 0.735)
            is_right_twin = wp_loc >= 0.5
            wp_strand = wp_pair_i * 2 + is_right_twin.to(torch.long)
            wp_ctr = torch.where(is_right_twin, 0.735, 0.265)
            sl_wp = _sample_strand_table(slub_wp, wp_strand, v_lin.expand_as(gx_f))
            rad_wp = (0.230 * (1.0 + 0.045 * sl_wp)).clamp(0.19, 0.248)
            d_wp = ((wp_loc - wp_ctr) / rad_wp).clamp(-1.0, 1.0)
            prof_wp = _yarn_dome(d_wp)
            env_wp = _yarn_envelope(d_wp, edge_band=0.34)
            # Over-under basket interlacing: pair i rides OVER weft j when (i + j) is even!
            phase_wp = math.pi * (gy_f - wp_pair_i.float() - 0.5)
            undul_wp = 0.5 + 0.5 * torch.cos(phase_wp)
            # Exact integer ply cycles on T^2: 2 * 1.5 * 32 = 96
            ply_h_wp, ply_l_wp = _yarn_ply_relief(d_wp, gy_f, n_plies=2, twist_cycles=1.5, twist_dir=1.0, fibril_gain=0.26)
            z_wp = (0.24 + 0.36 * undul_wp + 0.30 * prof_wp + 0.036 * ply_h_wp + 0.015 * sl_wp * prof_wp) * env_wp

            # 2. Heavier single horizontal weft yarn per row (slightly plumper, softer spun cotton)
            wf_j = torch.floor(gy_f).to(torch.long)
            wf_loc = gy_f - torch.floor(gy_f)
            sl_wf = _sample_strand_table(slub_wf, wf_j, u_lin.expand_as(gx_f))
            rad_wf = (0.455 * (1.0 + 0.055 * sl_wf)).clamp(0.39, 0.495)
            d_wf = ((wf_loc - 0.5) / rad_wf).clamp(-1.0, 1.0)
            prof_wf = _yarn_dome(d_wf)
            env_wf = _yarn_envelope(d_wf, edge_band=0.34)
            # Weft rides OVER warp pair i when (i + j) is odd -> exact opposite phase!
            phase_wf = math.pi * (gx_f - wf_j.float() - 0.5)
            undul_wf = 0.5 - 0.5 * torch.cos(phase_wf)
            # Exact integer ply cycles on T^2: 2 * 1.5 * 24 = 72
            ply_h_wf, ply_l_wf = _yarn_ply_relief(d_wf, gx_f, n_plies=2, twist_cycles=1.5, twist_dir=-1.0, fibril_gain=0.24)
            z_wf = (0.20 + 0.40 * undul_wf + 0.35 * prof_wf + 0.044 * ply_h_wf + 0.020 * sl_wf * prof_wf) * env_wf

            # Smooth 3D intersection between paired warp, heavier weft, and dark inter-yarn crossing pinhole
            z_yarns, w_wf = _smooth_max_pair(z_wp, z_wf, tau=0.030)
            z_bg = torch.full_like(gx_f, 0.04)
            z_final, w_fg = _smooth_max_pair(z_bg, z_yarns, tau=0.030)

            fz = fuzz[y0:y1, x0:x1]
            h_tile = (z_final + 0.007 * fz * w_fg).clamp(0.02, 0.99)
            cov = (torch.maximum(prof_wp, prof_wf) * w_fg).clamp(0.0, 1.0)

            # Signature Oxford neutral value contrast: slightly brighter heavier weft (+0.26) vs deeper fine warp (-0.26)
            luma_wp = -0.26 + 0.24 * ply_l_wp + 0.14 * sl_wp
            luma_wf = +0.26 + 0.24 * ply_l_wf + 0.14 * sl_wf
            yarn_luma = luma_wp * (1.0 - w_wf) + luma_wf * w_wf
            luma_tile = (0.50 * (h_tile - 0.5) + 0.38 * yarn_luma * w_fg - 0.48 * (1.0 - w_fg) + 0.028 * fz)

            # Slight mercerized sheen on fine warp (r_min ~0.68), softer spun weft (~0.74), matte gaps (~0.82)
            r_wp = r_min + 0.03 * (1.0 - prof_wp)
            r_wf = (r_min + 0.055) + 0.035 * (1.0 - prof_wf)
            r_yarn = r_wp * (1.0 - w_wf) + r_wf * w_wf
            r_tile = (r_yarn * w_fg + r_max * (1.0 - w_fg) + 0.010 * fz).clamp(r_min, r_max)

            h_out[y0:y1, x0:x1] = h_tile
            luma_out[y0:y1, x0:x1] = luma_tile
            rough_out[y0:y1, x0:x1] = r_tile
            cov_out[y0:y1, x0:x1] = cov

    return {"h01": h_out, "raw_luma": luma_out, "rough_f": rough_out, "cov_mask": cov_out}


@torch.no_grad()
def _synth_wool_twill(spec: dict, size: int, tile_mm: float, rng: np.random.Generator, dev: str) -> dict:
    """Crisp 2/2 diagonal 45-deg tailored worsted wool suiting twill with brushed directional nap."""
    ny = int(spec["yarnsPerTile"])  # 64 (multiple of 4 -> exact 45-deg 2/2 twill wrap!)

    wob_x = 0.015 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.35, f_hi_cmm=1.8, slope=1.1, rng=rng, device=dev)
    wob_y = 0.015 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.35, f_hi_cmm=1.8, slope=1.1, rng=rng, device=dev)
    # Gentle directional worsted wool brushed nap along 45-deg twill wale
    nap = _fft_bandpass_noise_t2(
        size, tile_mm, f_lo_cmm=3.5, f_hi_cmm=14.0, slope=0.88, rng=rng, device=dev,
        aniso_angle_deg=-45.0, aniso_power=1.6,
    )
    slub_wp = _make_strand_slub_table(ny, 128, rng, n_harmonics=5, device=dev)
    slub_wf = _make_strand_slub_table(ny, 128, rng, n_harmonics=5, device=dev)

    h_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    luma_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    rough_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    cov_out = torch.empty((size, size), device=dev, dtype=torch.float32)

    r_min, r_max = float(spec["roughMin"]), float(spec["roughMax"])
    tile_sz = min(512, size)
    for y0 in range(0, size, tile_sz):
        y1 = min(size, y0 + tile_sz)
        v_lin = ((torch.arange(y0, y1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(-1, 1)
        for x0 in range(0, size, tile_sz):
            x1 = min(size, x0 + tile_sz)
            u_lin = ((torch.arange(x0, x1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(1, -1)

            gx = u_lin * float(ny) + 0.5 + wob_x[y0:y1, x0:x1]
            gy = v_lin * float(ny) + 0.5 + wob_y[y0:y1, x0:x1]

            wp_i = torch.floor(gx).to(torch.long)
            wf_j = torch.floor(gy).to(torch.long)
            fx = gx - torch.floor(gx)
            fy = gy - torch.floor(gy)

            sl_wp = _sample_strand_table(slub_wp, wp_i, v_lin.expand_as(gx))
            sl_wf = _sample_strand_table(slub_wf, wf_j, u_lin.expand_as(gx))

            # Tight tailored worsted yarns (slight lateral packing)
            rad_wp = (0.470 * (1.0 + 0.04 * sl_wp)).clamp(0.41, 0.498)
            rad_wf = (0.470 * (1.0 + 0.04 * sl_wf)).clamp(0.41, 0.498)
            d_wp = ((fx - 0.5) / rad_wp).clamp(-1.0, 1.0)
            d_wf = ((fy - 0.5) / rad_wf).clamp(-1.0, 1.0)
            prof_wp = _yarn_dome(d_wp)
            prof_wf = _yarn_dome(d_wf)
            env_wp = _yarn_envelope(d_wp, edge_band=0.34)
            env_wf = _yarn_envelope(d_wf, edge_band=0.34)

            # Exact C-inf 2/2 diagonal 45-deg twill interlacing (warp floats 2 over, 2 under)
            phi_wp = (0.5 * math.pi) * (wp_i.float() - gy - 0.5)
            phi_wf = (0.5 * math.pi) * (gx - wf_j.float() - 0.5)
            undul_wp = 0.5 + 0.5 * torch.cos(phi_wp)
            undul_wf = 0.5 - 0.5 * torch.cos(phi_wf)

            # Exact integer ply cycles on T^2: 2 * 1.25 * 64 = 160
            ply_h_wp, ply_l_wp = _yarn_ply_relief(d_wp, gy, n_plies=2, twist_cycles=1.25, twist_dir=1.0, fibril_gain=0.26)
            ply_h_wf, ply_l_wf = _yarn_ply_relief(d_wf, gx, n_plies=2, twist_cycles=1.25, twist_dir=-1.0, fibril_gain=0.26)

            # Slight warp-face prominence typical of tailored worsted twill suiting
            z_wp = (0.22 + 0.42 * undul_wp + 0.30 * prof_wp + 0.042 * ply_h_wp + 0.016 * sl_wp * prof_wp) * env_wp
            z_wf = (0.19 + 0.39 * undul_wf + 0.28 * prof_wf + 0.040 * ply_h_wf + 0.016 * sl_wf * prof_wf) * env_wf

            z_yarns, w_wf = _smooth_max_pair(z_wp, z_wf, tau=0.030)
            z_bg = torch.full_like(gx, 0.04)
            z_final, w_fg = _smooth_max_pair(z_bg, z_yarns, tau=0.030)

            np_t = nap[y0:y1, x0:x1]
            h_tile = (z_final + 0.009 * np_t * (0.35 + 0.65 * w_fg)).clamp(0.02, 0.99)
            cov = (torch.maximum(prof_wp, prof_wf) * w_fg).clamp(0.0, 1.0)

            ply_l = ply_l_wp * (1.0 - w_wf) + ply_l_wf * w_wf
            sl_mix = sl_wp * (1.0 - w_wf) + sl_wf * w_wf
            # Subtle twill rib shading (warp floats slightly prouder/brighter than recessed weft transitions)
            luma_tile = (
                0.62 * (h_tile - 0.5)
                + 0.24 * ply_l * w_fg
                + 0.08 * (1.0 - 2.0 * w_wf) * w_fg
                + 0.10 * sl_mix * w_fg
                + 0.042 * np_t
            )
            r_tile = (r_max - (r_max - r_min) * (0.68 * h_tile + 0.32 * cov) + 0.014 * np_t).clamp(r_min, r_max)

            h_out[y0:y1, x0:x1] = h_tile
            luma_out[y0:y1, x0:x1] = luma_tile
            rough_out[y0:y1, x0:x1] = r_tile
            cov_out[y0:y1, x0:x1] = cov

    return {"h01": h_out, "raw_luma": luma_out, "rough_f": rough_out, "cov_mask": cov_out}


@torch.no_grad()
def _synth_canvas_shoe(spec: dict, size: int, tile_mm: float, rng: np.random.Generator, dev: str) -> dict:
    """Heavyweight 1x1 plain-weave duck cotton canvas with authentic yarn slub, 3-ply twist & tight gaps."""
    n_wp = int(spec["warpYarnsPerTile"])  # 44 (even -> exact 1x1 wrap!)
    n_wf = int(spec["weftYarnsPerTile"])  # 40 (even -> exact 1x1 wrap!)

    wob_x = 0.036 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.30, f_hi_cmm=1.6, slope=1.05, rng=rng, device=dev)
    wob_y = 0.036 * _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.30, f_hi_cmm=1.6, slope=1.05, rng=rng, device=dev)
    fuzz = _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=3.0, f_hi_cmm=13.0, slope=0.85, rng=rng, device=dev)
    slub_wp = _make_strand_slub_table(n_wp, 128, rng, n_harmonics=6, device=dev)
    slub_wf = _make_strand_slub_table(n_wf, 128, rng, n_harmonics=6, device=dev)

    h_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    luma_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    rough_out = torch.empty((size, size), device=dev, dtype=torch.float32)
    cov_out = torch.empty((size, size), device=dev, dtype=torch.float32)

    r_min, r_max = float(spec["roughMin"]), float(spec["roughMax"])
    tile_sz = min(512, size)
    for y0 in range(0, size, tile_sz):
        y1 = min(size, y0 + tile_sz)
        v_lin = ((torch.arange(y0, y1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(-1, 1)
        for x0 in range(0, size, tile_sz):
            x1 = min(size, x0 + tile_sz)
            u_lin = ((torch.arange(x0, x1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(1, -1)

            gx = u_lin * float(n_wp) + 0.5 + wob_x[y0:y1, x0:x1]
            gy = v_lin * float(n_wf) + 0.5 + wob_y[y0:y1, x0:x1]

            wp_i = torch.floor(gx).to(torch.long)
            wf_j = torch.floor(gy).to(torch.long)
            fx = gx - torch.floor(gx)
            fy = gy - torch.floor(gy)

            sl_wp = _sample_strand_table(slub_wp, wp_i, v_lin.expand_as(gx))
            sl_wf = _sample_strand_table(slub_wf, wf_j, u_lin.expand_as(gx))

            # Authentic heavy cotton duck slub diameter variation (+/- 10%) with tight recessed crossing gaps
            rad_wp = (0.445 * (1.0 + 0.095 * sl_wp)).clamp(0.36, 0.495)
            rad_wf = (0.445 * (1.0 + 0.095 * sl_wf)).clamp(0.36, 0.495)
            d_wp = ((fx - 0.5) / rad_wp).clamp(-1.0, 1.0)
            d_wf = ((fy - 0.5) / rad_wf).clamp(-1.0, 1.0)
            prof_wp = _yarn_dome(d_wp)
            prof_wf = _yarn_dome(d_wf)
            env_wp = _yarn_envelope(d_wp, edge_band=0.34)
            env_wf = _yarn_envelope(d_wf, edge_band=0.34)

            # Classic 1x1 plain-weave over-under alternation
            undul_wp = 0.5 + 0.5 * torch.cos(math.pi * (gy - wp_i.float() - 0.5))
            undul_wf = 0.5 - 0.5 * torch.cos(math.pi * (gx - wf_j.float() - 0.5))

            # Exact integer ply cycles on T^2: 3 * 1.5 * 44 = 198, 3 * 1.5 * 40 = 180
            ply_h_wp, ply_l_wp = _yarn_ply_relief(d_wp, gy, n_plies=3, twist_cycles=1.5, twist_dir=1.0, fibril_gain=0.24)
            ply_h_wf, ply_l_wf = _yarn_ply_relief(d_wf, gx, n_plies=3, twist_cycles=1.5, twist_dir=-1.0, fibril_gain=0.24)

            z_wp = (0.20 + 0.40 * undul_wp + 0.31 * prof_wp + 0.050 * ply_h_wp + 0.030 * sl_wp * prof_wp) * env_wp
            z_wf = (0.20 + 0.40 * undul_wf + 0.31 * prof_wf + 0.050 * ply_h_wf + 0.030 * sl_wf * prof_wf) * env_wf

            z_yarns, w_wf = _smooth_max_pair(z_wp, z_wf, tau=0.030)
            z_bg = torch.full_like(gx, 0.025)
            z_final, w_fg = _smooth_max_pair(z_bg, z_yarns, tau=0.030)

            fz = fuzz[y0:y1, x0:x1]
            h_tile = (z_final + 0.011 * fz * (0.25 + 0.75 * w_fg)).clamp(0.015, 0.99)
            cov = (torch.maximum(prof_wp, prof_wf) * w_fg).clamp(0.0, 1.0)

            ply_l = ply_l_wp * (1.0 - w_wf) + ply_l_wf * w_wf
            sl_mix = sl_wp * (1.0 - w_wf) + sl_wf * w_wf
            luma_tile = (
                0.60 * (h_tile - 0.5)
                + 0.28 * ply_l * w_fg
                + 0.14 * sl_mix * w_fg
                - 0.42 * (1.0 - w_fg)
                + 0.045 * fz
            )
            r_tile = (r_max - (r_max - r_min) * (0.64 * h_tile + 0.36 * cov) + 0.014 * fz).clamp(r_min, r_max)

            h_out[y0:y1, x0:x1] = h_tile
            luma_out[y0:y1, x0:x1] = luma_tile
            rough_out[y0:y1, x0:x1] = r_tile
            cov_out[y0:y1, x0:x1] = cov

    return {"h01": h_out, "raw_luma": luma_out, "rough_f": rough_out, "cov_mask": cov_out}


_SYNTH_DISPATCH = {
    "cotton_jersey": _synth_cotton_jersey,
    "chunky_rib_knit": _synth_chunky_rib_knit,
    "pique_polo": _synth_pique_polo,
    "oxford_weave": _synth_oxford_weave,
    "wool_twill": _synth_wool_twill,
    "canvas_shoe": _synth_canvas_shoe,
}


# -----------------------------------------------------------------------------
# Quantitative Ground-Truth Textile Self-Audit (Gate 6 Invariants)
# -----------------------------------------------------------------------------
def compute_textile_stats(albedo: np.ndarray, normal_gl: np.ndarray, roughness: np.ndarray,
                          ao: np.ndarray, height01: np.ndarray,
                          tile_mm: float, height_range_um: float, normal_range: float) -> dict:
    N = height01.shape[0]
    stride = max(1, N // 1024)
    h1 = height01[::stride, ::stride].astype(np.float64)
    n1 = normal_gl[::stride, ::stride, :].astype(np.float64)
    r1 = roughness[::stride, ::stride].astype(np.float64)
    a1 = ao[::stride, ::stride].astype(np.float64)
    alb1 = albedo[::stride, ::stride, :].astype(np.float64)

    def _pearson(x, y):
        xf = x.reshape(-1) - np.mean(x)
        yf = y.reshape(-1) - np.mean(y)
        den = math.sqrt(float(np.sum(xf * xf) * np.sum(yf * yf))) + 1e-12
        return float(np.sum(xf * yf) / den)

    # T^2 seam wrap excess matching tools/verify-micro-presets.mjs (max(0, seamMAE - interiorMAE))
    def _wrap_excess(arr):
        a = arr.astype(np.float64)
        seam_y = float(np.mean(np.abs(a[0] - a[-1])))
        seam_x = float(np.mean(np.abs(a[:, 0] - a[:, -1])))
        int_y = float(np.mean(np.abs(a[1:] - a[:-1])))
        int_x = float(np.mean(np.abs(a[:, 1:] - a[:, :-1])))
        return max(0.0, seam_y - int_y, seam_x - int_x), max(seam_y, seam_x)

    wrap_h, raw_h = _wrap_excess(height01)
    wrap_alb, raw_alb = _wrap_excess(albedo)
    wrap_nrm, raw_nrm = _wrap_excess(normal_gl * 0.5 + 0.5)
    wrap_rgh, _ = _wrap_excess(roughness)
    wrap_ao, _ = _wrap_excess(ao)
    wrap_max = max(wrap_h, wrap_alb, wrap_rgh, wrap_ao)
    raw_edge_max = max(raw_h, raw_alb, raw_nrm)

    # OpenGL normal-height coupling: n_gl = (-dH/du, +dH/dv)
    dx_mm_full = tile_mm / float(N)
    h_mm_full = height01.astype(np.float64) * (height_range_um * 1e-3)
    dh_du = (np.roll(h_mm_full, -1, axis=1) - np.roll(h_mm_full, 1, axis=1)) / (2.0 * dx_mm_full)
    dh_dv = (np.roll(h_mm_full, -1, axis=0) - np.roll(h_mm_full, 1, axis=0)) / (2.0 * dx_mm_full)
    corr_nx = _pearson(normal_gl[::stride, ::stride, 0], -dh_du[::stride, ::stride])
    corr_ny = _pearson(normal_gl[::stride, ::stride, 1], +dh_dv[::stride, ::stride])
    corr_nxy_grad = 0.5 * (corr_nx + corr_ny)
    corr_h_ao = _pearson(h1, a1)
    corr_ao_rgh = _pearson(a1, r1)

    abs_nxy = np.maximum(np.abs(n1[..., 0]), np.abs(n1[..., 1]))
    nxy_mag = np.sqrt(n1[..., 0] ** 2 + n1[..., 1] ** 2)
    p9995_abs_nxy = float(np.quantile(abs_nxy, 0.9995))
    clip_pct = float(np.mean(abs_nxy > normal_range) * 100.0)

    # Neutrality + every-mip linear-sRGB drift audit
    mean_rgb = [float(np.mean(alb1[..., c])) for c in range(3)]
    co = alb1[..., 0] - alb1[..., 2]
    cg = alb1[..., 1] - (alb1[..., 2] + 0.5 * co)
    y_luma = 0.299 * alb1[..., 0] + 0.587 * alb1[..., 1] + 0.114 * alb1[..., 2]
    p99_p01 = float(np.quantile(y_luma, 0.99) - np.quantile(y_luma, 0.01))

    # Simulate linear-space mip chain drift from 1024 -> 1
    def _srgb_to_lin(x):
        return np.where(x <= 0.04045, x / 12.92, np.power((x + 0.055) / 1.055, 2.4))

    def _lin_to_srgb(x):
        x = np.clip(x, 0.0, 1.0)
        return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(np.maximum(x, 1e-12), 1.0 / 2.4) - 0.055)

    mip_lin = _srgb_to_lin(y_luma)
    max_mip_drift = abs(float(np.mean(y_luma)) - 0.5)
    cur = mip_lin
    while cur.shape[0] >= 2:
        cur = 0.25 * (cur[0::2, 0::2] + cur[0::2, 1::2] + cur[1::2, 0::2] + cur[1::2, 1::2])
        mip_srgb = _lin_to_srgb(cur)
        max_mip_drift = max(max_mip_drift, abs(float(np.mean(mip_srgb)) - 0.5))

    # Dominant 2D FFT weave peak in cycles/mm + angle (deg)
    M = h1.shape[0]
    hz = h1 - np.mean(h1)
    F_h = np.fft.rfft2(hz)
    # Parseval column multiplicity for rfft2: interior columns 1..(M+1)//2-1 represent conjugate pairs (+/-kx) (T04).
    col_w = np.ones((1, F_h.shape[1]), dtype=np.float64)
    col_w[0, 1:(M + 1) // 2] = 2.0
    P_h = (F_h.real ** 2 + F_h.imag ** 2) * col_w
    P_h[0, 0] = 0.0
    ky_c = np.fft.fftfreq(M, d=tile_mm / float(M))[:, None]
    kx_c = np.fft.rfftfreq(M, d=tile_mm / float(M))[None, :]
    f_cmm = np.sqrt(kx_c * kx_c + ky_c * ky_c)
    flat_top = np.argsort(P_h.ravel())[::-1][:6]
    top_peaks = []
    for idx in flat_top:
        iy, ix = divmod(int(idx), P_h.shape[1])
        fx_v = float(kx_c[0, ix])
        fy_v = float(ky_c[iy, 0])
        fm = math.hypot(fx_v, fy_v)
        if fm < 0.05:
            continue
        ang = math.degrees(math.atan2(fy_v, fx_v))
        top_peaks.append({
            "freqCycPerMm": round(fm, 3),
            "angleDeg": round(ang, 1),
            "relPower": round(float(P_h[iy, ix] / (float(np.sum(P_h)) + 1e-12)), 4),
        })

    return {
        "wrapErrorMax": round(wrap_max, 5),
        "wrapRawEdgeMax": round(raw_edge_max, 5),
        "wrapErrorHeight": round(wrap_h, 5),
        "wrapErrorAlbedo": round(wrap_alb, 5),
        "wrapErrorNormal": round(wrap_nrm, 5),
        "corrNxNegDhDu": round(corr_nx, 4),
        "corrNyPosDhDv": round(corr_ny, 4),
        "corrNxyGradGl": round(corr_nxy_grad, 4),
        "corrHeightAo": round(corr_h_ao, 4),
        "corrAoRoughness": round(corr_ao_rgh, 4),
        "normalP99Mag": round(float(np.quantile(nxy_mag, 0.99)), 4),
        "normalP9995AbsNxy": round(p9995_abs_nxy, 4),
        "normalClipPctAtNormalRange": round(clip_pct, 3),
        "roughMin": round(float(np.min(r1)), 4),
        "roughMean": round(float(np.mean(r1)), 4),
        "roughMax": round(float(np.max(r1)), 4),
        "aoMin": round(float(np.min(a1)), 4),
        "aoMean": round(float(np.mean(a1)), 4),
        "albedoMeanSrgb": [round(v, 5) for v in mean_rgb],
        "chromaScale": "unscaled_R_minus_B",
        "albedoMeanCo": round(float(np.mean(co)), 6),
        "albedoMeanCg": round(float(np.mean(cg)), 6),
        "microLumaP99MinusP01": round(p99_p01, 4),
        "maxLinearMipDrift": round(max_mip_drift, 5),
        "fftTopPeaks": top_peaks[:4],
    }


# -----------------------------------------------------------------------------
# Main Textile Dataset Generation Pipeline
# -----------------------------------------------------------------------------
def generate_textile_dataset(preset_name: str, out_dir: str, size: int = 4096,
                             tile_mm: float = None, seed: int = 6801,
                             height_range_um: float = None, normal_range: float = None,
                             device: str = "auto") -> dict:
    if preset_name not in TEXTILE_PRESETS:
        raise ValueError(f"Unknown textile preset '{preset_name}'. Available: {list(TEXTILE_PRESETS.keys())}")
    spec = dict(TEXTILE_PRESETS[preset_name])
    tile_mm = float(spec["defaultTileMm"] if tile_mm is None else tile_mm)
    height_range_um = float(spec["heightRangeUm"] if height_range_um is None else height_range_um)
    explicit_normal_range = None if normal_range is None else float(normal_range)
    dev = ("cuda" if torch.cuda.is_available() else "cpu") if device == "auto" else device

    t0 = time.perf_counter()
    # Deterministic per-preset seed offset so `--preset all` gives distinct yarn slubs per fabric
    preset_offset = sorted(TEXTILE_PRESETS.keys()).index(preset_name) * 137
    rng = np.random.default_rng(int(seed) + preset_offset)
    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)

    with torch.no_grad():
        fields = _SYNTH_DISPATCH[preset_name](spec, size=size, tile_mm=tile_mm, rng=rng, dev=dev)
        h01_t = fields["h01"].clamp(0.0, 1.0)
        # Gentle T^2-periodic [1, 2, 1]/4 micro-antialias pass at >=2048^2 (removes sub-fiber polyline joint kinks)
        if size >= 2048:
            h_row = 0.25 * torch.roll(h01_t, -1, dims=1) + 0.5 * h01_t + 0.25 * torch.roll(h01_t, 1, dims=1)
            h01_t = (0.25 * torch.roll(h_row, -1, dims=0) + 0.5 * h_row + 0.25 * torch.roll(h_row, 1, dims=0)).clamp(0.0, 1.0)
        raw_luma_t = fields["raw_luma"]
        rgh_t = fields["rough_f"]
        cov_t = fields["cov_mask"]

        # Physical height (mm) -> Exact OpenGL central-difference normal n_gl = (-dH/du, +dH/dv, nz)
        h_mm_t = h01_t * (height_range_um * 1e-3)
        dx_mm = tile_mm / float(size)
        dh_du = (torch.roll(h_mm_t, -1, dims=1) - torch.roll(h_mm_t, 1, dims=1)) / (2.0 * dx_mm)
        dh_dv = (torch.roll(h_mm_t, -1, dims=0) - torch.roll(h_mm_t, 1, dims=0)) / (2.0 * dx_mm)
        nx_t = -dh_du
        ny_t = +dh_dv
        inv_len = torch.rsqrt(nx_t * nx_t + ny_t * ny_t + 1.0)
        nx_t = nx_t * inv_len
        ny_t = ny_t * inv_len
        nz_t = inv_len

        # 16-azimuth periodic horizon AO + physical inter-yarn aperture occlusion
        ao_hor_t = _compute_horizon_ao_t2(
            h_mm_t, tile_mm=tile_mm, n_az=16,
            max_r_mm=float(spec["aoMaxRadiusMm"]),
            power=float(spec["aoPower"]),
            floor=float(spec["aoFloor"]),
        )
        # Inter-yarn aperture & micro-fiber cavity trapping AO reinforces physical depth in gaps/valleys
        aperture_occ = (0.58 + 0.42 * h01_t) * (0.92 + 0.08 * cov_t)
        ao_t = (ao_hor_t * aperture_occ).clamp(float(spec["aoFloor"]), 1.0)

        # Couple subtle AO cavity roughness lift without violating preset roughness band
        r_min, r_max = float(spec["roughMin"]), float(spec["roughMax"])
        rgh_t = (rgh_t + 0.04 * (1.0 - ao_t)).clamp(r_min, r_max)

        # Exact 0.500-centered achromatic recolorable albedo (mean=0.50000, Co=Cg=0.00000, P99-P01 in [0.10, 0.24])
        luma_mix = raw_luma_t + 0.35 * (ao_t - ao_t.mean())
        luma_mix = luma_mix - luma_mix.mean()
        q_sub = luma_mix[::max(1, size // 1024), ::max(1, size // 1024)].reshape(-1)
        p99 = float(torch.quantile(q_sub, 0.99).item())
        p01 = float(torch.quantile(q_sub, 0.01).item())
        span = max(p99 - p01, 1e-5)
        y_srgb = (0.5 + luma_mix * (float(spec["lumaSpanP99P01"]) / span)).clamp(0.12, 0.88)
        y_srgb = (y_srgb - (y_srgb.mean() - 0.5)).clamp(0.0, 1.0)

        albedo_np = torch.stack([y_srgb, y_srgb, y_srgb], dim=-1).cpu().numpy()
        normal_gl_np = torch.stack([nx_t, ny_t, nz_t], dim=-1).cpu().numpy()
        normal_enc_np = np.clip(normal_gl_np * 0.5 + 0.5, 0.0, 1.0)
        rough_np = rgh_t.cpu().numpy()
        ao_np = ao_t.cpu().numpy()
        height_np = h01_t.cpu().numpy()
        arm_np = np.stack([ao_np, rough_np, np.zeros_like(ao_np)], axis=-1)

    # Write lossless 16-bit PNG maps
    save_png16(str(out_path / "albedo.png"), albedo_np)
    save_png16(str(out_path / "normal.png"), normal_enc_np)
    save_png16(str(out_path / "roughness.png"), rough_np)
    save_png16(str(out_path / "ao.png"), ao_np)
    save_png16(str(out_path / "height.png"), height_np)
    save_png16(str(out_path / "arm.png"), arm_np)

    # Auto-calibrate recommendedNormalRange (keeps >= 99.95% of normal XY unclipped)
    if explicit_normal_range is None:
        st_nr = max(1, size // 1024)
        abs_nxy_sub = np.maximum(
            np.abs(normal_gl_np[::st_nr, ::st_nr, 0]),
            np.abs(normal_gl_np[::st_nr, ::st_nr, 1]),
        )
        p9995_val = float(np.quantile(abs_nxy_sub, 0.9995))
        normal_range = round(min(1.0, max(0.25, p9995_val * 1.05)), 2)
    else:
        normal_range = explicit_normal_range

    stats = compute_textile_stats(
        albedo_np, normal_gl_np, rough_np, ao_np, height_np,
        tile_mm=tile_mm, height_range_um=height_range_um, normal_range=normal_range,
    )

    stitch_counts = {
        k: spec[k] for k in (
            "walesPerTile", "coursesPerTile", "ribsPerTile",
            "cellsXPerTile", "cellsYPerTile", "warpPairsPerTile",
            "weftYarnsPerTile", "yarnsPerTile", "warpYarnsPerTile",
        ) if k in spec
    }

    elapsed = time.perf_counter() - t0
    meta = {
        "id": spec["id"],
        "label": spec["label"],
        "category": "textile",
        "weaveType": spec["weaveType"],
        "license": "MIT",
        "seed": int(seed),
        "resolution": int(size),
        "physicalTileMm": round(tile_mm, 4),
        "heightRangeUm": round(height_range_um, 4),
        "mmPerTexelSource": tile_mm / float(size),
        "recommendedMmPerTexel": tile_mm / 1024.0,
        "normalConvention": "opengl",
        "recommendedNormalRange": round(normal_range, 4),
        "neutralAlbedo": True,
        "neutralAlbedoMean": 0.5,
        "recommendedTint": spec["recommendedTint"],
        "stitchCounts": stitch_counts,
        "expectedFftPeaksCycPerMm": spec["expectedFftPeaksCycPerMm"],
        "files": {
            "albedo": "albedo.png",
            "normal": "normal.png",
            "roughness": "roughness.png",
            "ao": "ao.png",
            "height": "height.png",
            "arm": "arm.png",
        },
        "sourceStats": stats,
        "generateSec": round(elapsed, 2),
    }
    (out_path / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")

    manifest = {
        "materials": [
            {
                "id": spec["id"],
                "label": spec["label"],
                "suite": "textiles",
                "category": "textile",
                "weaveType": spec["weaveType"],
                "license": "MIT",
                "borderMode": "wrap",
                "deVignette": False,
                "microCoupled": True,
                "neutralAlbedo": True,
                "physicalTileMm": round(tile_mm, 4),
                "heightRangeUm": round(height_range_um, 4),
                "normalConvention": "opengl",
                "recommendedNormalRange": round(normal_range, 4),
                "files": {
                    "diff": {"name": "albedo.png"},
                    "nor": {"name": "normal.png"},
                    "arm": {"name": "arm.png"},
                    "roughness": {"name": "roughness.png"},
                    "ao": {"name": "ao.png"},
                    "height": {"name": "height.png"},
                },
            }
        ]
    }
    (out_path / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return meta


def main():
    ap = argparse.ArgumentParser(description="Synth-6K MIT Parametric 3D Neutral Recolorable Textile Generator")
    ap.add_argument("--preset", default="all", choices=["all"] + sorted(TEXTILE_PRESETS.keys()))
    ap.add_argument("--out-dir", required=True, help="Output directory (or parent dir when --preset all)")
    ap.add_argument("--size", type=int, default=4096, help="Output square resolution (default 4096)")
    ap.add_argument("--tile-mm", type=float, default=None, help="Physical tile width in mm override")
    ap.add_argument("--height-range-um", type=float, default=None, help="Physical height range in um override")
    ap.add_argument("--normal-range", type=float, default=None, help="Recommended normalRange override")
    ap.add_argument("--seed", type=int, default=6801, help="Deterministic RNG seed")
    ap.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    args = ap.parse_args()

    targets = sorted(TEXTILE_PRESETS.keys()) if args.preset == "all" else [args.preset]
    for tid in targets:
        target_dir = str(Path(args.out_dir) / tid) if args.preset == "all" else args.out_dir
        meta = generate_textile_dataset(
            preset_name=tid,
            out_dir=target_dir,
            size=args.size,
            tile_mm=args.tile_mm,
            seed=args.seed,
            height_range_um=args.height_range_um,
            normal_range=args.normal_range,
            device=args.device,
        )
        st = meta["sourceStats"]
        peaks = ", ".join(f"{p['freqCycPerMm']}@{p['angleDeg']}deg" for p in st["fftTopPeaks"][:3])
        print(
            f"[s6k-gen-textiles] {meta['id']} ({meta['resolution']}^2, {meta['physicalTileMm']} mm, "
            f"H={meta['heightRangeUm']}um) in {meta['generateSec']}s:\n"
            f"  Wrap: maxMAE={st['wrapErrorMax']} (H={st['wrapErrorHeight']}, alb={st['wrapErrorAlbedo']}, nrm={st['wrapErrorNormal']})\n"
            f"  Coupling: corr(N,grad_gl)={st['corrNxyGradGl']} (nx={st['corrNxNegDhDu']}, ny={st['corrNyPosDhDv']}), "
            f"corr(H,AO)={st['corrHeightAo']}, corr(AO,Rgh)={st['corrAoRoughness']}\n"
            f"  Neutral: meanRGB={st['albedoMeanSrgb']}, Co={st['albedoMeanCo']}, Cg={st['albedoMeanCg']}, "
            f"P99-P01={st['microLumaP99MinusP01']}, maxLinMipDrift={st['maxLinearMipDrift']}\n"
            f"  PBR: rgh=[{st['roughMin']}..{st['roughMax']}] (mean={st['roughMean']}), ao=[{st['aoMin']}..1.0] (mean={st['aoMean']}), "
            f"NR={meta['recommendedNormalRange']} (clip={st['normalClipPctAtNormalRange']}%), FFT=[{peaks}]",
            flush=True,
        )


if __name__ == "__main__":
    main()
