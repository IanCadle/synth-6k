#!/usr/bin/env python3
"""
Synth-6K v2 Persistent Vectorized NumPy Extraction Worker (tools/s6k-extract-worker.py)
- Strictly left-half (x < W/2) closed-form extraction — zero bytes read from x >= W/2!
- Zero PyTorch, zero SciPy — pure NumPy + Pillow.
- Communicates over line-delimited JSON stdin/stdout with tools/s6k-pack.mjs.
"""
import json
import math
import sys
from pathlib import Path
import numpy as np
from PIL import Image

# Exact All-Mip Smooth 8-Angle Pollen (1990) 6-tap Paraunitary Hilbert Filterbank
SHARED_FLT = np.array([
    -0.205411367, 0.192874394, 0.845511258, 0.442870001, 0.0670068904, 0.071362386,
    -0.071362386, 0.0670068904, -0.442870001, 0.845511258, -0.192874394, -0.205411367,
    0.460574544, 0.707066522, 0.4553422, -0.135976014, -0.208809963, 0.136016273,
    -0.136016273, -0.208809963, 0.135976014, 0.4553422, -0.707066522, 0.460574544,
    0.684990161, -0.217038224, -0.0794661746, 0.603541503, 0.101582795, 0.320603503,
    -0.320603503, 0.101582795, -0.603541503, -0.0794661746, 0.217038224, 0.684990161,
    0.647950014, -0.240211588, -0.0531342418, 0.644423069, 0.112291009, 0.3028953,
    -0.3028953, 0.112291009, -0.644423069, -0.0531342418, 0.240211588, 0.647950014,
], dtype=np.float64)

SRGB_LUT = np.where(
    np.arange(256) / 255.0 <= 0.04045,
    (np.arange(256) / 255.0) / 12.92,
    ((np.arange(256) / 255.0 + 0.055) / 1.055) ** 2.4,
).astype(np.float32)

# Cache of loaded left-half material arrays for Pass B FOBI-OT within one extraction session
SESSION_CACHE = {}


def rgb_lin_to_oklab(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    l = np.cbrt(np.maximum(0.0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b))
    m = np.cbrt(np.maximum(0.0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b))
    s = np.cbrt(np.maximum(0.0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b))
    L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
    a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
    b_ = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    return L.astype(np.float32), a.astype(np.float32), b_.astype(np.float32)


def oklab_to_rgb_lin(L, a, b):
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l, m, s = l_ ** 3, m_ ** 3, s_ ** 3
    r = np.clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, 0.0, 1.0)
    g = np.clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, 0.0, 1.0)
    b_ = np.clip(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s, 0.0, 1.0)
    return np.stack([r, g, b_], axis=-1).astype(np.float32)


def load_strict_left_half(diff_path, nor_path, arm_path, beta_ms=0.75):
    """STRICT HOLDOUT: Crops x in [0, W//2) immediately. Right half x >= W//2 is NEVER touched."""
    def load_half(p):
        with Image.open(p) as im:
            im = im.convert("RGB")
            w, h = im.size
            # Strictly crop left half [0, w//2) x [0, min(h, w)) so non-square (e.g. 4096x8192) stays 1:2 aspect
            crop_h = min(h, w)
            left = im.crop((0, 0, w // 2, crop_h))
            # Normalize to canonical 2048 x 4096 left-half grid
            if left.size != (2048, 4096):
                left = left.resize((2048, 4096), Image.Resampling.LANCZOS)
            return np.asarray(left, dtype=np.uint8)

    d_u8 = load_half(diff_path)
    n_u8 = load_half(nor_path)
    a_u8 = load_half(arm_path)

    alb_stored = SRGB_LUT[d_u8] # (4096, 2048, 3) linear
    ao_stored = np.clip(a_u8[..., 0].astype(np.float32) / 255.0, 0.0, 1.0)
    rough = np.clip(a_u8[..., 1].astype(np.float32) / 255.0, 0.045, 0.98)
    metal = np.clip(a_u8[..., 2].astype(np.float32) / 255.0, 0.0, 1.0)

    # Exact algebraic inversion of multi-bounce cavity pack:
    # V_phys = ao_stored * (1 - beta * rho_max) / (1 - beta * rho_max * ao_stored)
    rho_max = np.maximum(alb_stored[..., 0], np.maximum(alb_stored[..., 1], alb_stored[..., 2]))
    v_phys = np.clip(
        ao_stored * (1.0 - beta_ms * rho_max) / np.maximum(1.0 - beta_ms * rho_max * ao_stored, 1e-4),
        0.0, 1.0,
    )
    occ = (1.0 - v_phys) * beta_ms
    d_max = np.maximum(1.0 - rho_max * occ, np.maximum(v_phys, 1e-4))
    # Approximate inverse albedo bounce recovery (safe bounded)
    alb_phys = np.clip(alb_stored * (1.0 / np.maximum(d_max[..., None], 0.25)) * np.maximum(1.0 - alb_stored * occ[..., None], 0.25), 0.0, 1.0)
    alb_phys = np.where(ao_stored[..., None] > 0.02, np.clip(alb_phys, 0.0, 1.0), alb_stored)

    nx = (n_u8[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny = (n_u8[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    n_len = np.sqrt(nx * nx + ny * ny)
    scale_n = np.where(n_len > 0.96, 0.96 / np.maximum(n_len, 1e-6), 1.0)
    nx *= scale_n
    ny *= scale_n
    nz = np.sqrt(np.maximum(1.0 - nx * nx - ny * ny, 0.04))

    L, a, b = rgb_lin_to_oklab(alb_phys)
    return {
        "alb_lin": alb_phys,
        "L": L, "a": a, "b": b,
        "nx": nx, "ny": ny, "nz": nz,
        "rough": rough, "v_phys": v_phys, "metal": metal,
    }


def frankot_chellappa_tapered(nx, ny, nz, v_phys):
    """Border-cliff-free Neumann-tapered Frankot-Chellappa height + inverse-AO macro fusion on 2048x2048 block."""
    N = nx.shape[0]
    p = -nx / np.maximum(nz, 0.28)
    q = -ny / np.maximum(nz, 0.28)
    # 16-px cosine margin taper -> eliminates crop boundary discontinuity cliffs!
    t = np.ones(N, dtype=np.float32)
    m = 16
    ramp = 0.5 * (1.0 - np.cos(np.pi * (np.arange(m, dtype=np.float32) + 0.5) / m))
    t[:m] = ramp
    t[-m:] = ramp[::-1]
    win = np.outer(t, t)
    p = (p - np.mean(p)) * win
    q = (q - np.mean(q)) * win

    fp = np.fft.rfft2(p)
    fq = np.fft.rfft2(q)
    wy = 2.0 * np.pi * np.fft.fftfreq(N)[:, None]
    wx = 2.0 * np.pi * np.fft.rfftfreq(N)[None, :]
    k2 = wx * wx + wy * wy
    # Standard Frankot-Chellappa Fourier integrator: dH/dx = p => i*wx*H = fp => H = (-i*wx*fp - i*wy*fq) / k^2
    fh = (-1j * wx * fp - 1j * wy * fq) / np.maximum(k2, 1e-12)
    fh[0, 0] = 0.0
    # Slight high-pass regularization at DC/ultra-low freqs where gradient integration drifts
    h_fc = np.fft.irfft2(fh, s=(N, N)).astype(np.float32)

    # Fuse macro relief (wavelength > 256 px) with AO when positively correlated
    fv = np.fft.rfft2((v_phys - np.mean(v_phys)) * win)
    k_cut = 2.0 * np.pi / 256.0
    lp = np.exp(-0.5 * (k2 / (k_cut * k_cut)))
    h_fc_lp = np.fft.irfft2(fh * lp, s=(N, N)).astype(np.float32)
    v_lp = np.fft.irfft2(fv * lp, s=(N, N)).astype(np.float32)
    corr = float(np.corrcoef(h_fc_lp.ravel()[::64], v_lp.ravel()[::64])[0, 1]) if np.std(v_lp) > 1e-5 and np.std(h_fc_lp) > 1e-5 else 0.0
    if corr > 0.15:
        gain = min(0.5, corr * 0.5) * (np.std(h_fc_lp) / max(np.std(v_lp), 1e-5))
        h_fc = h_fc + gain * v_lp
    h_fc -= np.mean(h_fc)
    return h_fc


SHARED_FLT32 = SHARED_FLT.astype(np.float32)

def dtcwt_forward_vec(field, levels=3):
    """Exact vectorized centered offset=-2 6-tap Pollen 2D DTCWT matching s6k_dtcwt.slang (float32 zero-copy slice!)."""
    INV_SQRT2 = np.float32(math.sqrt(0.5))
    tree_pairs = [(0, 0), (1, 1), (0, 1), (1, 0)]
    ll_trees = None
    subbands = []
    cur = field.astype(np.float32, copy=False)

    for level in range(1, levels + 1):
        entry_scale = np.float32(0.5 if level == 1 else 1.0)
        next_ll = []
        raw_bands = [None] * 12

        for t, (tx, ty) in enumerate(tree_pairs):
            src = (cur * entry_scale) if level == 1 else ll_trees[t]
            H, W = src.shape
            b_row0 = ((0 if level == 1 else 4) + (2 if tx else 0)) * 6
            h0r = SHARED_FLT32[b_row0:b_row0 + 6]
            h1r = SHARED_FLT32[b_row0 + 6:b_row0 + 12]

            # Exact wrap-pad: for gx in 0..W/2-1, tap m reads x = (2*gx - 2 + m) mod W
            # With pad_left=2, pad_right=3, index (2*gx + m) in padded array === (2*gx - 2 + m) mod W!
            sp_x = np.pad(src, ((0, 0), (2, 3)), mode="wrap")
            tmp_lo = h0r[0] * sp_x[:, 0:W:2]
            tmp_hi = h1r[0] * sp_x[:, 0:W:2]
            for m in range(1, 6):
                sl = sp_x[:, m:W + m:2]
                tmp_lo += h0r[m] * sl
                tmp_hi += h1r[m] * sl

            b_col0 = ((0 if level == 1 else 4) + (2 if ty else 0)) * 6
            h0c = SHARED_FLT32[b_col0:b_col0 + 6]
            h1c = SHARED_FLT32[b_col0 + 6:b_col0 + 12]

            p_lo = np.pad(tmp_lo, ((2, 3), (0, 0)), mode="wrap")
            p_hi = np.pad(tmp_hi, ((2, 3), (0, 0)), mode="wrap")
            ll = h0c[0] * p_lo[0:H:2, :]
            lh = h1c[0] * p_lo[0:H:2, :]
            hl = h0c[0] * p_hi[0:H:2, :]
            hh = h1c[0] * p_hi[0:H:2, :]
            for m in range(1, 6):
                sl_lo = p_lo[m:H + m:2, :]
                sl_hi = p_hi[m:H + m:2, :]
                ll += h0c[m] * sl_lo
                lh += h1c[m] * sl_lo
                hl += h0c[m] * sl_hi
                hh += h1c[m] * sl_hi

            next_ll.append(ll)
            raw_bands[t] = lh
            raw_bands[4 + t] = hl
            raw_bands[8 + t] = hh

        level_bands = []
        for s in range(3):
            A, B, C, D = raw_bands[s * 4:s * 4 + 4]
            zE = ((A - B) + 1j * (C + D)) * INV_SQRT2
            zO = ((A + B) + 1j * (C - D)) * INV_SQRT2
            level_bands.append(zE)
            level_bands.append(zO)
        subbands.append(level_bands)
        ll_trees = next_ll
    return subbands


def box_down(arr, factor):
    h, w = arr.shape
    return arr.reshape(h // factor, factor, w // factor, factor).mean(axis=(1, 3)).astype(np.float32)


def find_true_ac_peak(curve, min_lag=12, max_lag=230):
    """Find true fundamental periodicity peak strictly AFTER the central DC autocorrelation lobe decays."""
    n = min(len(curve), max_lag + 4)
    # 1. Walk past the central DC monotonic decay until first local minimum or value <= 0.15
    start = min_lag
    for k in range(3, n - 4):
        if curve[k] <= 0.15 or (curve[k] <= curve[k - 1] and curve[k] < curve[k + 1] and curve[k] < 0.45):
            start = max(min_lag, k + 2)
            break
    else:
        return None, 0.0, 0.0

    # 2. Collect all true local maxima in [start, max_lag) with clear prominence above preceding trough
    cands = []
    running_min = float(np.min(curve[max(3, start - 4):start + 1]))
    for k in range(start, min(max_lag, n - 3)):
        v = float(curve[k])
        if v < running_min:
            running_min = v
        # Local maximum over +-3 window
        if v >= float(np.max(curve[k - 3:k + 4])) and v > 0.14:
            # Measure local trough on left side
            left_min = float(np.min(curve[max(start - 4, k - max(10, k // 2)):k]))
            prom = v - left_min
            if prom > 0.08:
                cands.append((k, v, prom))
    if not cands:
        return None, 0.0, 0.0
    max_prom = max(c[2] for c in cands)
    # Prefer the FIRST fundamental period whose prominence is >= 68% of the strongest peak (avoids 2x/3x harmonics)
    for k, v, prom in cands:
        if prom >= 0.68 * max_prom:
            return k, v, prom
    best = max(cands, key=lambda c: c[2])
    return best


def discover_structure_and_harmonics(h_top, h_bot, L_top, L_bot, C_top, C_bot, R_top, R_bot, v_top, v_bot, alb_top, n_harm_max=64):
    """Automatic 2D FFT spectral lattice discovery (1A) + phase-locked Fourier-Gabor harmonics (1B)."""
    # Exact 4K Stage-1 height unit: s.height * (0.08 * 0.25 * 4096) = s.height * 81.92 px!
    H_PX_TO_STAGE1 = 1.0 / 81.92

    # Downsample 2048x2048 -> 512x512 (covers full 4K frequencies up to 512 cycles/tile!)
    hs = [box_down(h_top, 4), box_down(h_bot, 4)]
    Ls = [box_down(L_top, 4), box_down(L_bot, 4)]
    Cs = [box_down(C_top, 4), box_down(C_bot, 4)]
    Rs = [box_down(R_top, 4), box_down(R_bot, 4)]
    Vs = [box_down(v_top, 4), box_down(v_bot, 4)]

    N = 512
    h_std = max(float(np.std(hs[0])), 1e-5)
    L_std = max(float(np.std(Ls[0])), 1e-5)
    V_std = max(float(np.std(Vs[0])), 1e-5)

    win1 = np.hanning(N).astype(np.float32)
    win2 = np.outer(win1, win1)
    win_norm = float(np.sum(win2))

    # Full 2D FFT (512x512) -> each integer bin (ky, kx) in 2048^2 block = (2*ky, 2*kx) cycles per 4096^2 full tile!
    psd_joint = np.zeros((N, N), dtype=np.float64)
    for b in range(2):
        hn = (hs[b] - np.mean(hs[b])) / h_std
        Ln = (Ls[b] - np.mean(Ls[b])) / L_std
        Vn = (Vs[b] - np.mean(Vs[b])) / V_std
        fh = np.fft.fft2(hn * win2) / win_norm
        fl = np.fft.fft2(Ln * win2) / win_norm
        fv = np.fft.fft2(Vn * win2) / win_norm
        psd_joint += (np.abs(fh) ** 2 + np.abs(fl) ** 2 + 0.8 * np.abs(fv) ** 2) * 0.5

    # Exact complex phase on block 0 for coherent multi-channel projection
    fH_acc = np.fft.fft2((hs[0] - np.mean(hs[0])) * win2) * (2.0 / win_norm)
    fL_acc = np.fft.fft2((Ls[0] - np.mean(Ls[0])) * win2) * (2.0 / win_norm)
    fC_acc = np.fft.fft2((Cs[0] - np.mean(Cs[0])) * win2) * (2.0 / win_norm)
    fR_acc = np.fft.fft2((Rs[0] - np.mean(Rs[0])) * win2) * (2.0 / win_norm)

    freqs = np.fft.fftfreq(N, d=1.0 / N)
    fy_g, fx_g = np.meshgrid(freqs, freqs, indexing="ij")
    rad = np.sqrt(fx_g ** 2 + fy_g ** 2)
    rad_i = np.round(rad).astype(np.int32)

    # Radial median annulus baseline for peak SNR
    r_med = np.full(N, 1e-12, dtype=np.float64)
    for r in range(1, N // 2):
        ring = psd_joint[rad_i == r]
        if ring.size > 0:
            r_med[r] = max(float(np.median(ring)), 1e-12)
    snr = psd_joint / r_med[np.clip(rad_i, 0, N - 1)]

    half_mask = (fx_g > 0) | ((fx_g == 0) & (fy_g > 0))
    valid = half_mask & (rad >= 1.5) & (rad <= 210.0)

    # --- 1B: Extract ONLY statistically significant narrowband phase-locked harmonics! ---
    # Strict SNR >= 9.0 (Bonferroni-safe against random chi-sq noise on rocks/sand/snow!)
    # plus relaxed SNR >= 5.5 for integer multiples/sums of accepted fundamental modes (bricks/weaves/planks).
    score = np.where(valid, psd_joint * np.log1p(np.maximum(snr - 4.0, 0.0)), 0.0)
    flat_order = np.argsort(score.ravel())[::-1]
    harmonics = []
    chosen_xy = []
    high_freq_weave_snr = float(np.max(snr[half_mask & (rad >= 28.0) & (rad <= 210.0)])) if np.any(half_mask & (rad >= 28.0)) else 1.0
    low_mid_snr = float(np.max(snr[half_mask & (rad >= 2.0) & (rad <= 28.0)])) if np.any(half_mask & (rad >= 2.0) & (rad <= 28.0)) else 1.0

    for idx in flat_order[:6000]:
        if len(harmonics) >= n_harm_max:
            break
        iy, ix = divmod(int(idx), N)
        if score[iy, ix] <= 0.0:
            break
        kx = int(round(fx_g[iy, ix]))
        ky = int(round(fy_g[iy, ix]))
        s_val = float(snr[iy, ix])
        # Check if harmonic multiple of an already chosen fundamental peak
        is_mult = False
        for px, py in chosen_xy[:12]:
            for mult in (2, 3, 4):
                if abs(kx - mult * px) <= 1 and abs(ky - mult * py) <= 1:
                    is_mult = True
                    break
            if is_mult:
                break
        if s_val < (5.5 if is_mult else 9.0):
            continue
        if any((kx - px) ** 2 + (ky - py) ** 2 < 4 for px, py in chosen_xy):
            continue
        chosen_xy.append((kx, ky))

        mx = float(kx * 2)
        my = float(ky * 2)
        cH, cL, cC, cR = fH_acc[iy, ix], fL_acc[iy, ix], fC_acc[iy, ix], fR_acc[iy, ix]
        mags = [abs(cH) / h_std, abs(cL) / L_std, abs(cC) / max(float(np.std(Cs[0])), 1e-4), abs(cR) / max(float(np.std(Rs[0])), 1e-4)]
        c_dom = [cH, cL, cC, cR][int(np.argmax(mags))]
        ph = float(np.angle(c_dom))
        rot = np.exp(-1j * ph)
        ampH = float(np.real(cH * rot)) * 0.75
        ampL = float(np.real(cL * rot)) * 0.75
        ampC = float(np.real(cC * rot)) * 0.75
        ampR = float(np.real(cR * rot)) * 0.75

        ix3, iy3 = (ix * 3) % N, (iy * 3) % N
        ratio3 = float(np.sqrt(psd_joint[iy3, ix3] / max(psd_joint[iy, ix], 1e-12)))
        kappa = float(np.clip((ratio3 - 0.12) * 3.0, 0.0, 2.2)) if (abs(kx) * 3 < 210 and abs(ky) * 3 < 210) else 0.0
        harmonics.append([mx, my, ph, kappa, ampH, ampL, ampC, ampR])

    # --- 1A: True Post-DC-Lobe Autocorrelation Lattice & Cellular Discovery ---
    f_ac = np.zeros((N, N), dtype=np.float64)
    for b in range(2):
        f_ac += (np.abs(np.fft.fft2((hs[b] - np.mean(hs[b])) / h_std)) ** 2
                 + 1.4 * np.abs(np.fft.fft2((Vs[b] - np.mean(Vs[b])) / V_std)) ** 2
                 + 0.7 * np.abs(np.fft.fft2((Ls[b] - np.mean(Ls[b])) / L_std)) ** 2) * 0.5
    ac = np.fft.ifft2(f_ac).real
    ac /= max(float(ac[0, 0]), 1e-8)

    px_lag, ac_x_pk, ac_x_prom = find_true_ac_peak(ac[0, :245], min_lag=14, max_lag=230)
    py_lag, ac_y_pk, ac_y_prom = find_true_ac_peak(ac[:245, 0], min_lag=14, max_lag=230)

    # Check staggered running-bond peak TWO ways:
    # (A) Given px_lag along X, scan Y at x = px_lag // 2
    # (B) Given py_lag along Y (e.g. handmade bricks with strong horizontal mortar courses!), scan X at y = py_lag
    #     Skip (B) when both X and Y peaks exist and the aligned grid peak ac[py,0] dominates the staggered peak!
    best_stag_px, best_stag_py, best_stag_pk, best_stag_prom = None, None, 0.0, 0.0
    is_aligned_grid = (px_lag is not None and py_lag is not None
                       and float(ac[py_lag, 0]) >= float(ac[py_lag, px_lag // 2]) + 0.05)
    if px_lag is not None and px_lag >= 20 and not is_aligned_grid:
        hx_off = px_lag // 2
        sy, spk, sprom = find_true_ac_peak(ac[:245, hx_off], min_lag=12, max_lag=200)
        if sy is not None and spk >= float(ac[sy, 0]) + 0.04:
            best_stag_px, best_stag_py, best_stag_pk, best_stag_prom = px_lag, sy, spk, sprom
    if py_lag is not None and py_lag >= 14 and not is_aligned_grid:
        # Horizontal-mortar-immune vertical head-joint autocorrelation + 2D gradient isotropy check!
        dvx = np.abs(np.roll(Vs[0], -1, axis=1) - np.roll(Vs[0], 1, axis=1)) / max(V_std, 1e-4)
        dhx = np.abs(np.roll(hs[0], -1, axis=1) - np.roll(hs[0], 1, axis=1)) / max(h_std, 1e-4)
        vedge = (dvx + 0.8 * dhx)
        vedge = vedge - np.mean(vedge, axis=1, keepdims=True)
        ac_ve = np.fft.ifft2(np.abs(np.fft.fft2(vedge)) ** 2).real
        ac_ve /= max(float(ac_ve[0, 0]), 1e-8)

        # True 2D normal/height gradient balance: bricks/blocks have strong horizontal gradient (dhx/dhy > 0.45),
        # whereas 1D horizontal corrugated ribs or horizontal boards have dhx/dhy < 0.30!
        hx_e = float(np.mean(np.abs(np.diff(hs[0], axis=1))))
        hy_e = float(np.mean(np.abs(np.diff(hs[0], axis=0))))
        h_xy_ratio = hx_e / max(hy_e, 1e-5)

        if h_xy_ratio > 0.42:
            dx_lo = max(24, int(py_lag * 1.1))
            dx_hi = min(190, int(py_lag * 3.8))
            if dx_hi > dx_lo + 10:
                sub_stag = ac_ve[py_lag, dx_lo:dx_hi]
                rel_s = int(np.argmax(sub_stag))
                dx_half = dx_lo + rel_s
                pk_stag = float(sub_stag[rel_s])
                pk_same_at_half = float(ac_ve[0, dx_half])
                # Running-bond brick courses: staggered row has higher head-joint correlation at half-brick shift
                # than same row, OR strong 2D mortar contrast with standard brick aspect (~2.4..3.5x course height)!
                if pk_stag > pk_same_at_half + 0.012:
                    full_px = min(220, max(int(py_lag * 2.0), dx_half * 2))
                    best_stag_px, best_stag_py, best_stag_pk, best_stag_prom = full_px, py_lag, max(ac_y_pk, 0.28), max(ac_y_prom, 0.16)
                elif h_xy_ratio > 0.55 and ac_y_pk > 0.24:
                    # Irregular handmade brick wall (strong courses + strong vertical joints): estimate width via ac_ve or ~2.8x height
                    full_px = min(220, max(48, int(round(py_lag * 2.8))))
                    best_stag_px, best_stag_py, best_stag_pk, best_stag_prom = full_px, py_lag, max(ac_y_pk, 0.28), max(ac_y_prom, 0.16)

    # Check if strong diagonal / chevron / herringbone spectral peaks dominate over pure-axis peaks!
    gx_e = float(np.mean(np.abs(np.diff(hs[0], axis=1)))) + float(np.mean(np.abs(np.diff(Ls[0], axis=1)))) * 12.0
    gy_e = float(np.mean(np.abs(np.diff(hs[0], axis=0)))) + float(np.mean(np.abs(np.diff(Ls[0], axis=0)))) * 12.0
    g_bal = min(gx_e, gy_e) / max(gx_e, gy_e, 1e-5)
    diag_mask = half_mask & (rad >= 3.0) & (rad <= 45.0) & (np.abs(fx_g) >= 2.0) & (np.abs(fy_g) >= 2.0)
    axis_mask = half_mask & (rad >= 2.0) & (rad <= 45.0) & ((np.abs(fx_g) <= 1.5) | (np.abs(fy_g) <= 1.5))
    diag_snr = float(np.max(snr[diag_mask])) if np.any(diag_mask) else 1.0
    axis_snr = float(np.max(snr[axis_mask])) if np.any(axis_mask) else 1.0
    is_diag_herringbone = (diag_snr > 18.0) and (diag_snr > axis_snr * 0.85) and (g_bal > 0.58)

    # Organic discrete cellular relief detector (pebbles, cobbles, cracked mud, coral):
    v_q08 = float(np.quantile(Vs[0], 0.08))
    v_q50 = float(np.quantile(Vs[0], 0.50))
    v_q90 = float(np.quantile(Vs[0], 0.90))
    valley_contrast = v_q50 - v_q08
    h_norm = (hs[0] - np.mean(hs[0])) / h_std
    h_skew = float(np.mean(h_norm ** 3))

    cell_cfg = {
        "cellWeight": 0.0,
        "M_bond": [8, 0, 0, 8],
        "stagNum": 0.0, "stagDen": 1.0,
        "parquet90": 0.0,
        "jitter": 0.5, "lpExp": 2.5, "facetAmp": 0.1,
        "grooveW": 0.05, "bevelW": 0.08, "grooveDep": 0.05,
        "domeAmp": 0.03, "domeGamma": 1.5,
        "slipAmp": 0.008, "tiltAmp": 0.008, "uvJump": 0.35,
        "albJit": 0.10, "rghJit": 0.04, "warpAmp": 0.10, "radVar": 0.15,
        "aspect": 1.0, "mortarCav": 0.65, "mortarWet": 0.50,
    }

    is_staggered = (best_stag_py is not None) and (best_stag_pk > 0.16) and (best_stag_prom > 0.08) and (not is_diag_herringbone)
    # Require genuine 1D anisotropy and strong prominence before activating pure 1D planks/ribs!
    is_axis_x = (px_lag is not None) and (ac_x_pk > 0.22) and (ac_x_prom > 0.10) and (not is_diag_herringbone)
    is_axis_y = (py_lag is not None) and (ac_y_pk > 0.22) and (ac_y_prom > 0.10) and (not is_diag_herringbone)
    # Prevent weak single-axis false positives on organic bark/stone/marble
    if is_axis_x and not is_axis_y and ((g_bal > 0.42 and ac_x_prom < 0.28) or ac_x_prom < 0.16):
        is_axis_x = False
    if is_axis_y and not is_axis_x and ((g_bal > 0.42 and ac_y_prom < 0.28) or ac_y_prom < 0.16):
        is_axis_y = False
    is_weave_only = (high_freq_weave_snr > 22.0) and (not is_staggered) and (not is_axis_x) and (not is_axis_y)
    is_organic_cells = (not is_weave_only) and (not is_diag_herringbone) and (
        ((valley_contrast > 0.19) and (v_q08 < 0.62) and (h_skew < -0.15 or valley_contrast > 0.28))
        or ((valley_contrast > 0.145) and (v_q08 < 0.72) and (h_skew < -0.18) and (g_bal > 0.85))
    )

    if is_diag_herringbone:
        # Diagonal / 45-deg Herringbone Parquet: Use 45-deg rotated M_bond = [k, k, -k, k] + parquet90 = 1.0!
        # Let 1B 64-harmonic Fourier-Gabor carry the crisp chevron geometry, complemented by soft 45-deg wood plank cells!
        d_idx = int(np.argmax(np.where(diag_mask, psd_joint * snr, 0.0)))
        dy_i, dx_i = divmod(d_idx, N)
        k_diag = max(3, min(14, int(round(max(abs(fx_g[dy_i, dx_i]), abs(fy_g[dy_i, dx_i]))))))
        cell_cfg["M_bond"] = [k_diag, k_diag, -k_diag, k_diag]
        cell_cfg["parquet90"] = 1.0
        cell_cfg["lpExp"] = 9.0
        cell_cfg["jitter"] = 0.02
        cell_cfg["warpAmp"] = 0.02
        cell_cfg["cellWeight"] = 0.35
        cell_cfg["aspect"] = 1.0
    elif is_staggered or is_axis_x or is_axis_y or is_organic_cells:
        if is_staggered:
            nx_cells = int(np.clip(round(1024.0 / best_stag_px), 3, 28))
            ny_cells = int(np.clip(round(1024.0 / best_stag_py), 4, 36))
            ny_cells = max(4, (ny_cells + 1) & ~1) # Even rows => exact T^2 periodic 1/2 running-bond!
            cell_cfg["stagNum"] = 1.0
            cell_cfg["stagDen"] = 2.0
            # Handmade/weathered masonry has slightly softer edges & warp when AC peak is moderate
            is_rough_masonry = best_stag_pk < 0.42
            cell_cfg["lpExp"] = 5.5 if is_rough_masonry else 9.0
            cell_cfg["jitter"] = 0.11 if is_rough_masonry else 0.03
            cell_cfg["warpAmp"] = 0.16 if is_rough_masonry else 0.05
            cell_cfg["cellWeight"] = float(np.clip(0.50 + best_stag_prom * 1.2, 0.55, 0.88))
        elif is_axis_x and not is_axis_y:
            # Vertical planks / boards / continuous vertical ribs!
            nx_cells = int(np.clip(round(1024.0 / px_lag), 2, 36))
            # Pure 1D ribs (g_bal < 0.15, e.g. corrugated iron) must stay continuous vertically (ny=1, no horizontal cuts!)
            if g_bal < 0.15:
                ny_cells = 1
                cell_cfg["stagNum"] = 0.0
                cell_cfg["stagDen"] = 1.0
            else:
                ny_cells = max(1, min(3, nx_cells // 4))
                cell_cfg["stagNum"] = 1.0 if ny_cells >= 2 else 0.0
                cell_cfg["stagDen"] = 2.0 if ny_cells >= 2 else 1.0
                if ny_cells >= 2 and (ny_cells & 1):
                    ny_cells += 1
            cell_cfg["lpExp"] = 10.0
            cell_cfg["jitter"] = 0.015
            cell_cfg["warpAmp"] = 0.03
            cell_cfg["cellWeight"] = float(np.clip(0.45 + ac_x_prom * 1.4, 0.50, 0.88))
        elif is_axis_y and not is_axis_x:
            # Horizontal planks / courses / corrugated sheets!
            ny_cells = int(np.clip(round(1024.0 / py_lag), 2, 36))
            nx_cells = max(1, min(3, ny_cells // 4))
            cell_cfg["lpExp"] = 10.0
            cell_cfg["jitter"] = 0.015
            cell_cfg["warpAmp"] = 0.03
            cell_cfg["cellWeight"] = float(np.clip(0.45 + ac_y_prom * 1.4, 0.50, 0.88))
        elif is_axis_x and is_axis_y:
            # Regular 2D tile / cobble / parquet grid
            nx_cells = int(np.clip(round(1024.0 / px_lag), 2, 36))
            ny_cells = int(np.clip(round(1024.0 / py_lag), 2, 36))
            is_sharp = max(ac_x_prom, ac_y_prom) > 0.22 or low_mid_snr > 25.0
            cell_cfg["lpExp"] = 8.5 if is_sharp else 3.2
            cell_cfg["jitter"] = 0.04 if is_sharp else 0.35
            cell_cfg["parquet90"] = 1.0 if (is_sharp and g_bal > 0.82 and abs(nx_cells - ny_cells) <= 2 and low_mid_snr > 18.0) else 0.0
            cell_cfg["warpAmp"] = 0.05 if is_sharp else 0.18
            cell_cfg["cellWeight"] = float(np.clip(0.42 + max(ac_x_prom, ac_y_prom) * 1.3, 0.45, 0.88))
        else:
            # Organic cellular relief (rounded 3D pebbles, cobbles, cracked mud, coral)
            mid_mask = half_mask & (rad >= 3.0) & (rad <= 26.0)
            mid_idx = int(np.argmax(np.where(mid_mask, psd_joint, 0.0)))
            my_i, mx_i = divmod(mid_idx, N)
            dom_f = max(4, min(28, int(round(2.0 * math.hypot(fx_g[my_i, mx_i], fy_g[my_i, mx_i])))))
            nx_cells = dom_f
            ny_cells = dom_f
            cell_cfg["lpExp"] = 2.0
            cell_cfg["jitter"] = 0.78
            cell_cfg["facetAmp"] = 0.02
            cell_cfg["radVar"] = 0.42
            cell_cfg["warpAmp"] = 0.56
            cell_cfg["domeGamma"] = 0.48  # Rounded convex 3D pebble/cobble domes!
            cell_cfg["cellWeight"] = float(np.clip((valley_contrast - 0.10) * 2.2, 0.35, 0.76))

        cell_cfg["M_bond"] = [nx_cells, 0, 0, ny_cells]
        cell_cfg["aspect"] = float(np.clip(nx_cells / max(float(ny_cells), 1.0), 0.25, 4.0))

    if cell_cfg["cellWeight"] > 0.0:
        # Extract mortar vs cell-body colors, roughness & EXACT physical 4K groove depth!
        alb_s = np.stack([box_down(alb_top[..., c], 4) for c in range(3)], axis=-1)
        v_low_mask = Vs[0] <= np.quantile(Vs[0], 0.14)
        v_hi_mask = Vs[0] >= np.quantile(Vs[0], 0.35)
        mortar_rgb = np.median(alb_s[v_low_mask], axis=0) if np.any(v_low_mask) else np.median(alb_s.reshape(-1, 3), axis=0)
        mortar_rgh = float(np.median(Rs[0][v_low_mask])) if np.any(v_low_mask) else float(np.median(Rs[0]))

        hi_L = Ls[0][v_hi_mask]
        hi_rgb = alb_s[v_hi_mask]
        hi_rgh = Rs[0][v_hi_mask]
        q25, q75 = np.quantile(hi_L, [0.25, 0.75])
        m0 = hi_L <= q25
        m1 = (hi_L > q25) & (hi_L <= q75)
        m2 = hi_L > q75
        c0 = np.median(hi_rgb[m0], axis=0) if np.any(m0) else mortar_rgb
        c1 = np.median(hi_rgb[m1], axis=0) if np.any(m1) else mortar_rgb
        c2 = np.median(hi_rgb[m2], axis=0) if np.any(m2) else mortar_rgb
        r0 = float(np.median(hi_rgh[m0])) if np.any(m0) else mortar_rgh
        r1 = float(np.median(hi_rgh[m1])) if np.any(m1) else mortar_rgh
        r2 = float(np.median(hi_rgh[m2])) if np.any(m2) else mortar_rgh

        h_body = float(np.median(hs[0][v_hi_mask])) if np.any(v_hi_mask) else 0.0
        h_grv = float(np.median(hs[0][v_low_mask])) if np.any(v_low_mask) else 0.0
        h_peak = float(np.quantile(hs[0][v_hi_mask], 0.90)) if np.any(v_hi_mask) else h_body
        is_org_domed = cell_cfg["jitter"] > 0.50
        real_grv_px = max(h_body - h_grv, float(np.std(hs[0])) * 0.45 if is_org_domed else 0.0, 1.5)
        real_dome_px = max(h_peak - h_body, 0.8)

        v_thresh = v_q08 + 0.24 * max(v_q50 - v_q08, 0.02)
        g_frac = float(np.mean(Vs[0] < v_thresh))
        cell_cfg["grooveW"] = float(np.clip(g_frac * (0.26 if is_org_domed else 0.24), 0.015, 0.105))
        cell_cfg["bevelW"] = float(np.clip(0.42 if is_org_domed else cell_cfg["grooveW"] * 1.8, 0.04, 0.44))
        cell_cfg["grooveDep"] = float(np.clip(real_grv_px * H_PX_TO_STAGE1, 0.025, 0.36))
        cell_cfg["domeAmp"] = float(np.clip(real_dome_px * H_PX_TO_STAGE1 * (1.45 if is_org_domed else 0.85), 0.015, 0.32))
        cell_cfg["slipAmp"] = float(np.clip(real_dome_px * H_PX_TO_STAGE1 * 0.25, 0.004, 0.06))
        cell_cfg["tiltAmp"] = float(np.clip(real_dome_px * H_PX_TO_STAGE1 * 0.25, 0.004, 0.06))
        cell_cfg["mortarRGB"] = mortar_rgb.tolist()
        cell_cfg["mortarRgh"] = mortar_rgh
        cell_cfg["cellRGB"] = [c0.tolist(), c1.tolist(), c2.tolist()]
        cell_cfg["cellRgh"] = [r0, r1, r2]
        cell_cfg["albJit"] = float(np.clip(np.std(hi_L) * 0.90, 0.03, 0.28))
        cell_cfg["rghJit"] = float(np.clip(np.std(hi_rgh) * 0.65, 0.01, 0.16))

    return cell_cfg, harmonics, high_freq_weave_snr


def extract_fractures_and_atoms(h_top, L_top, C_top, R_top, alb_top, cell_cfg, weave_snr=1.0, n_atoms_per_scale=24):
    """Extract Operator 1D (coarse sparse Hessian fractures/veins) & Operator 1C (4-scale bent-atom codebook)."""
    H_PX_TO_STAGE1 = 1.0 / 81.92

    # 1D: Coarse-scale (256x256, 8px/cell) sparse Hessian ridge/valley detector -> ignores fine weaves & grain!
    h256 = box_down(h_top, 8)
    L256 = box_down(L_top, 8)
    R256 = box_down(R_top, 8)
    alb256 = np.stack([box_down(alb_top[..., c], 8) for c in range(3)], axis=-1)

    h_std = max(float(np.std(h256)), 1e-5)
    hn = (h256 - np.mean(h256)) / h_std
    Ln = (L256 - np.mean(L256)) / max(float(np.std(L256)), 1e-5)

    hxx = np.roll(hn, -1, axis=1) - 2.0 * hn + np.roll(hn, 1, axis=1)
    hyy = np.roll(hn, -1, axis=0) - 2.0 * hn + np.roll(hn, 1, axis=0)
    hxy = 0.25 * (np.roll(np.roll(hn, -1, axis=0), -1, axis=1) - np.roll(np.roll(hn, -1, axis=0), 1, axis=1)
                  - np.roll(np.roll(hn, 1, axis=0), -1, axis=1) + np.roll(np.roll(hn, 1, axis=0), 1, axis=1))
    tr = hxx + hyy
    disc = np.sqrt(np.maximum((hxx - hyy) ** 2 + 4.0 * hxy * hxy, 0.0))
    lam1 = 0.5 * (tr + disc)
    lam2 = 0.5 * (tr - disc)

    crack_resp = np.maximum(lam1, 0.0) / (1.0 + np.abs(lam2) * 2.0)
    c_q97 = float(np.quantile(crack_resp, 0.97))
    c_q60 = max(float(np.quantile(crack_resp, 0.60)), 1e-4)
    crack_sparsity = c_q97 / c_q60 # True cracks are sparse sharp creases (high ratio > 4.5)!
    crack_mask = crack_resp > np.quantile(crack_resp, 0.95)
    crack_strength = float(np.mean(crack_resp[crack_mask])) if crack_sparsity > 4.2 else 0.0

    # Sparse bright/dark mineral veins in Luma (e.g. veined marble!)
    lxx = np.roll(Ln, -1, axis=1) - 2.0 * Ln + np.roll(Ln, 1, axis=1)
    lyy = np.roll(Ln, -1, axis=0) - 2.0 * Ln + np.roll(Ln, 1, axis=0)
    lxy = 0.25 * (np.roll(np.roll(Ln, -1, axis=0), -1, axis=1) - np.roll(np.roll(Ln, -1, axis=0), 1, axis=1)
                  - np.roll(np.roll(Ln, 1, axis=0), -1, axis=1) + np.roll(np.roll(Ln, 1, axis=0), 1, axis=1))
    ldisc = np.sqrt(np.maximum((lxx - lyy) ** 2 + 4.0 * lxy * lxy, 0.0))
    llam_pos = 0.5 * ((lxx + lyy) + ldisc)
    llam_neg = 0.5 * ((lxx + lyy) - ldisc)
    vein_resp = np.maximum(np.maximum(-llam_neg, llam_pos), 0.0) / (1.0 + np.minimum(np.abs(llam_pos), np.abs(llam_neg)) * 2.0)
    v_q97 = float(np.quantile(vein_resp, 0.97))
    v_q60 = max(float(np.quantile(vein_resp, 0.60)), 1e-4)
    vein_sparsity = v_q97 / v_q60
    vein_mask = vein_resp > np.quantile(vein_resp, 0.95)
    vein_strength = float(np.mean(vein_resp[vein_mask])) if vein_sparsity > 4.5 else 0.0

    # Suppress macro rock fractures on regular grids (bricks/planks/tiles) and fine weaves (denim)!
    suppress_1d = (cell_cfg["cellWeight"] > 0.45 and cell_cfg["jitter"] < 0.20) or (weave_snr > 22.0)
    is_vein = (vein_strength > crack_strength * 1.25) and (h_std < 3.5)
    use_mask = vein_mask if is_vein else crack_mask
    ang_rad = 0.5 * math.atan2(float(np.mean(2.0 * hxy[use_mask])), float(np.mean(hxx[use_mask] - hyy[use_mask]) + 1e-8))
    ang_deg = (math.degrees(ang_rad) + 180.0) % 180.0

    infill_rgb = np.median(alb256[use_mask], axis=0).tolist()
    infill_rgh = float(np.median(R256[use_mask]))
    raw_fw = float(np.clip((max(crack_strength, vein_strength) - 0.85) * 0.48, 0.0, 0.68))
    frac_weight = 0.0 if suppress_1d else raw_fw

    real_crk_px = max(float(np.median(h256) - np.median(h256[use_mask])), 1.2)
    d1_val = float(np.clip(real_crk_px * H_PX_TO_STAGE1, 0.02, 0.22)) if not is_vein else 0.008

    frac_cfg = {
        "fracWeight": frac_weight,
        "veinSign": 1.0 if is_vein else -1.0,
        "f1": 3.0 if is_vein else 4.0, "f2": 6.0 if is_vein else 7.0, "f3": 11.0 if is_vein else 13.0,
        "w1": 0.006 if is_vein else 0.0045, "w2": 0.004 if is_vein else 0.0030, "w3": 0.0025 if is_vein else 0.0020,
        "d1": d1_val,
        "d2": d1_val * 0.62,
        "d3": d1_val * 0.35,
        "lSig2": 0.04, "lSig3": 0.02, "betaSig": 0.95, "tauMin": 0.24,
        "angle1Deg": ang_deg,
        "warpAmp": 0.85 if is_vein else 0.45,
        "bevelW": 0.009, "slip": 0.015 if not is_vein else 0.0, "tilt": 0.012 if not is_vein else 0.0,
        "infillRGB": infill_rgb, "infillRgh": infill_rgh,
        "infillBlend": 0.65 if is_vein else 0.40,
        "breakThresh": 0.34, "da3": 0.06, "cavGain": 0.55,
    }

    # 1C: 4-Scale Bent-Atom Prototype Codebook (6 Core + up to 18 Ultra per scale -> 24 Core / 96 Ultra)
    # Grids: 64, 128, 256, 512 matching rotated T^2 atom lattices M[8..11]
    grids = [64, 128, 256, 512]
    lat_cells_4k = [13 * 13 + 25, 29 * 29 + 121, 67 * 67 + 625, 149 * 149 + 2809]
    core_atoms = []   # 24 x 12
    ultra_atoms = []  # 72 x 12

    prev_h, prev_L, prev_C, prev_R = None, None, None, None
    pyr_h = [box_down(h_top, 2048 // g) for g in grids]
    pyr_L = [box_down(L_top, 2048 // g) for g in grids]
    pyr_C = [box_down(C_top, 2048 // g) for g in grids]
    pyr_R = [box_down(R_top, 2048 // g) for g in grids]

    for s, g in enumerate(grids):
        if s == 0:
            dh = pyr_h[s] - np.mean(pyr_h[s])
            dL = pyr_L[s] - np.mean(pyr_L[s])
            dC = pyr_C[s] - np.mean(pyr_C[s])
            dR = pyr_R[s] - np.mean(pyr_R[s])
        else:
            # Bandpass residual = current level - bilinear-upsampled coarser level
            up_h = np.repeat(np.repeat(pyr_h[s - 1], 2, axis=0), 2, axis=1)
            up_L = np.repeat(np.repeat(pyr_L[s - 1], 2, axis=0), 2, axis=1)
            up_C = np.repeat(np.repeat(pyr_C[s - 1], 2, axis=0), 2, axis=1)
            up_R = np.repeat(np.repeat(pyr_R[s - 1], 2, axis=0), 2, axis=1)
            dh = pyr_h[s] - up_h
            dL = pyr_L[s] - up_L
            dC = pyr_C[s] - up_C
            dR = pyr_R[s] - up_R

        # Detect local energy peaks via 3x3 max filter on combined normalized salience
        sal = (np.abs(dh) / max(float(np.std(dh)), 1e-5)
               + np.abs(dL) / max(float(np.std(dL)), 1e-5)
               + 0.5 * np.abs(dR) / max(float(np.std(dR)), 1e-5))
        # Gate 1C bent atoms by bandpass sparsity (q99 / q50): prevents stamping fake worms onto smooth weaves/marble!
        sal_sparsity = float(np.quantile(sal, 0.99)) / max(float(np.quantile(sal, 0.50)), 1e-4)
        atom_gate = float(np.clip((sal_sparsity - 3.8) / 3.0, 0.0, 1.0))
        if weave_snr > 22.0:
            atom_gate *= 0.15
        if atom_gate < 0.08:
            for _ in range(6):
                core_atoms.append([0.0, 2.5, 2.5, 0.0, 2.5, 0.0, 3.14, 0.0, 0.0, 0.0, 0.0, 0.0])
            for _ in range(18):
                ultra_atoms.append([0.0, 2.5, 2.5, 0.0, 2.5, 0.0, 3.14, 0.0, 0.0, 0.0, 0.0, 0.0])
            continue

        nb_max = sal.copy()
        for oy in (-1, 0, 1):
            for ox in (-1, 0, 1):
                if ox == 0 and oy == 0:
                    continue
                nb_max = np.maximum(nb_max, np.roll(np.roll(sal, oy, axis=0), ox, axis=1))
        is_pk = (sal >= nb_max) & (sal > np.quantile(sal, 0.90))
        # Avoid 2-px border
        is_pk[:2, :] = False; is_pk[-2:, :] = False; is_pk[:, :2] = False; is_pk[:, -2:] = False
        ys, xs = np.nonzero(is_pk)

        # Gradients for local orientation & antisymmetric ledge step
        gx = 0.5 * (np.roll(dh, -1, axis=1) - np.roll(dh, 1, axis=1))
        gy = 0.5 * (np.roll(dh, -1, axis=0) - np.roll(dh, 1, axis=0))
        gxx = gx * gx; gyy = gy * gy; gxy = gx * gy

        if ys.size < 6:
            for _ in range(6):
                core_atoms.append([0.0, 2.5, 2.5, 0.0, 2.5, 0.0, 3.14, 0.0, 0.0, 0.0, 0.0, 0.0])
            for _ in range(18):
                ultra_atoms.append([0.0, 2.5, 2.5, 0.0, 2.5, 0.0, 3.14, 0.0, 0.0, 0.0, 0.0, 0.0])
            continue

        # Take up to 350 strongest feature peaks for fast deterministic clustering
        if ys.size > 350:
            top_i = np.argsort(sal[ys, xs])[::-1][:350]
            ys, xs = ys[top_i], xs[top_i]

        # Build feature descriptors for each peak
        ang = 0.5 * np.arctan2(2.0 * gxy[ys, xs], gxx[ys, xs] - gyy[ys, xs] + 1e-8)
        coher = np.sqrt((gxx[ys, xs] - gyy[ys, xs]) ** 2 + 4.0 * gxy[ys, xs] ** 2) / np.maximum(gxx[ys, xs] + gyy[ys, xs], 1e-6)
        aniso = 1.0 + 1.5 * np.clip(coher, 0.0, 0.90)
        invW = np.clip(2.4 * aniso, 1.8, 6.5)
        invL = np.clip(2.2 / np.sqrt(aniso), 1.4, 4.0)
        # Exact physical 4K height scale -> Stage-1 canonical range, gated by sparsity
        vh_sym = np.clip(dh[ys, xs] * H_PX_TO_STAGE1 * 0.35 * atom_gate, -0.14, 0.14)
        vh_step = np.clip(np.hypot(gx[ys, xs], gy[ys, xs]) * H_PX_TO_STAGE1 * 0.20 * atom_gate, -0.07, 0.07) * np.sign(dh[ys, xs] + 1e-9)
        vL = np.clip(dL[ys, xs] * 0.28 * atom_gate, -0.10, 0.10)
        vC = np.clip(dC[ys, xs] * 0.25 * atom_gate, -0.06, 0.06)
        vR = np.clip(dR[ys, xs] * 0.28 * atom_gate, -0.10, 0.10)

        feats = np.stack([invW, invL, np.cos(2 * ang), np.sin(2 * ang), vh_sym * 20.0, vh_step * 20.0, vL * 5.0, vC * 5.0, vR * 5.0], axis=1)

        def cluster_protos(k_count):
            # Deterministic farthest-point + 5 Lloyd steps
            n_pts = feats.shape[0]
            k_eff = min(k_count, n_pts)
            centers = np.zeros((k_eff, feats.shape[1]), dtype=np.float64)
            centers[0] = feats[0]
            min_d = np.sum((feats - centers[0]) ** 2, axis=1)
            for c in range(1, k_eff):
                nxt = int(np.argmax(min_d))
                centers[c] = feats[nxt]
                d_new = np.sum((feats - centers[c]) ** 2, axis=1)
                min_d = np.minimum(min_d, d_new)
            for _ in range(5):
                dists = np.sum((feats[:, None, :] - centers[None, :, :]) ** 2, axis=2)
                labels = np.argmin(dists, axis=1)
                for c in range(k_eff):
                    sel = labels == c
                    if np.any(sel):
                        centers[c] = np.mean(feats[sel], axis=0)
            dists = np.sum((feats[:, None, :] - centers[None, :, :]) ** 2, axis=2)
            labels = np.argmin(dists, axis=1)
            out = []
            # Scale cell density proportional to peak density in 4K tile (capped cleanly for O(1) sparsity)
            base_dens = float(np.clip(ys.size / max(lat_cells_4k[s] * 0.35, 16.0), 0.12, 0.65))
            for c in range(k_count):
                if c >= k_eff:
                    out.append([0.0, 2.5, 2.5, 0.0, 2.5, 0.0, 3.14, 0.0, 0.0, 0.0, 0.0, 0.0])
                    continue
                sel = labels == c
                cnt = int(np.sum(sel))
                if cnt == 0:
                    out.append([0.0, 2.5, 2.5, 0.0, 2.5, 0.0, 3.14, 0.0, 0.0, 0.0, 0.0, 0.0])
                    continue
                dens = float(np.clip(base_dens * (cnt / max(n_pts / k_eff, 1.0)), 0.08, 0.75))
                mu_ang = 0.5 * math.atan2(float(np.mean(np.sin(2 * ang[sel]))), float(np.mean(np.cos(2 * ang[sel]))))
                r_vec = math.hypot(float(np.mean(np.cos(2 * ang[sel]))), float(np.mean(np.sin(2 * ang[sel]))))
                ang_spr = float(np.clip((1.0 - r_vec) * math.pi, 0.25, math.pi))
                bend = float(np.clip(0.35 * (float(np.std(ang[sel])) - 0.3), -0.4, 0.4))
                out.append([
                    dens,
                    float(np.mean(invW[sel])),
                    float(np.mean(invL[sel])),
                    bend,
                    2.6,
                    mu_ang,
                    ang_spr,
                    float(np.mean(vh_sym[sel])),
                    float(np.mean(vh_step[sel])),
                    float(np.mean(vL[sel])),
                    float(np.mean(vC[sel])),
                    float(np.mean(vR[sel])),
                ])
            return out

        core_atoms.extend(cluster_protos(6))
        ultra_atoms.extend(cluster_protos(18))

    return frac_cfg, core_atoms, ultra_atoms


def solve_morphology_16x4(h_block, L_block, a_block, b_block, R_block, v_block, slope_sc):
    """Closed-form 16x4 NumPy Cholesky Ridge Regression for Height-to-Appearance Morphology Regressor!"""
    # Work on 1024x1024 interior (exclude 32 px border)
    h = box_down(h_block, 2)
    L = box_down(L_block, 2)
    a = box_down(a_block, 2)
    b = box_down(b_block, 2)
    R = box_down(R_block, 2)
    V = box_down(v_block, 2)

    h_std = max(float(np.std(h)), 1e-5)
    hc = (h - np.mean(h)) / h_std

    hl1 = np.roll(hc, 1, axis=1); hr1 = np.roll(hc, -1, axis=1)
    hu1 = np.roll(hc, 1, axis=0); hd1 = np.roll(hc, -1, axis=0)
    hl4 = np.roll(hc, 4, axis=1); hr4 = np.roll(hc, -4, axis=1)
    hu4 = np.roll(hc, 4, axis=0); hd4 = np.roll(hc, -4, axis=0)

    hx = np.clip((hr1 - hl1) * 0.5 * slope_sc * 6.0, -3.0, 3.0)
    hy = np.clip((hd1 - hu1) * 0.5 * slope_sc * 6.0, -3.0, 3.0)
    gmag = np.sqrt(hx * hx + hy * hy + 1e-6)
    lap1 = np.clip((0.25 * (hl1 + hr1 + hu1 + hd1) - hc) * slope_sc * 12.0, -3.0, 3.0)
    lap4 = np.clip((0.25 * (hl4 + hr4 + hu4 + hd4) - hc) * slope_sc * 6.0, -3.0, 3.0)
    hNorm = np.clip(hc, -3.0, 3.0)
    cav = np.clip(1.0 - V, 0.0, 1.0)
    grv = (V < np.quantile(V, 0.15)).astype(np.float32)

    # Subsample interior cleanly (stride 4 -> ~57k samples)
    sl = (slice(32, -32, 4), slice(32, -32, 4))
    phi = np.stack([
        np.ones_like(hNorm[sl]),
        hNorm[sl], gmag[sl], lap1[sl], lap4[sl],
        np.maximum(lap1[sl], 0.0), np.maximum(-lap1[sl], 0.0),
        np.maximum(lap4[sl], 0.0), np.maximum(-lap4[sl], 0.0),
        hx[sl], hy[sl], hx[sl] ** 2 - hy[sl] ** 2, 2.0 * hx[sl] * hy[sl],
        np.tanh(2.0 * hNorm[sl]), cav[sl], grv[sl],
    ], axis=-1).reshape(-1, 16).astype(np.float64)

    Y = np.stack([
        L[sl] - np.mean(L[sl]),
        a[sl] - np.mean(a[sl]),
        b[sl] - np.mean(b[sl]),
        R[sl] - np.mean(R[sl]),
    ], axis=-1).reshape(-1, 4).astype(np.float64)

    # Ridge regularization prevents overfitting and keeps weights well-behaved in f16
    A_mat = phi.T @ phi + (phi.shape[0] * 0.06) * np.eye(16)
    B_mat = phi.T @ Y
    W_mat = np.linalg.solve(A_mat, B_mat)
    # Damp slightly (0.55x) so it complements Stage 1 + Stage 2 without saturating
    W_mat = np.clip(W_mat * 0.55, -0.30, 0.30).astype(np.float32)
    return W_mat.ravel().tolist()


def extract_dtcwt_and_coherence(h_top, h_bot, L_top, L_bot, C_top, C_bot, R_top, R_bot):
    """Exact centered 6-tap Pollen DTCWT moments + Complex Hilbert Fine Coherence rho_{c,H} (excluding 64-px border!)."""
    rms_fine_H = np.zeros((4, 6), dtype=np.float64)
    var_fine_H = np.zeros((4, 6), dtype=np.float64)
    rms_fine_L = np.zeros((3, 6), dtype=np.float64)
    rms_fine_C = np.zeros((3, 6), dtype=np.float64)
    rms_fine_R = np.zeros((3, 6), dtype=np.float64)
    rho_LH = np.zeros((3, 6), dtype=np.complex128)
    rho_CH = np.zeros((3, 6), dtype=np.complex128)
    rho_RH = np.zeros((3, 6), dtype=np.complex128)
    dA_fine = np.zeros((3, 6, 6), dtype=np.float64)
    G_phase = np.zeros((3, 6, 3), dtype=np.complex128)

    # Compute on both 2048^2 blocks (top & bot of 2048x4096 left half)
    for (hb, Lb, Cb, Rb) in [(h_top, L_top, C_top, R_top), (h_bot, L_bot, C_bot, R_bot)]:
        decH = dtcwt_forward_vec(hb, levels=4)
        decL = dtcwt_forward_vec(Lb, levels=3)
        decC = dtcwt_forward_vec(Cb, levels=3)
        decR = dtcwt_forward_vec(Rb, levels=3)

        for j in range(4):
            pad = max(4, 64 >> (j + 1))
            for l in range(6):
                zH = decH[j][l][pad:-pad, pad:-pad]
                mH = np.abs(zH)
                rms_fine_H[j, l] += 0.5 * math.sqrt(float(np.mean(mH * mH)))
                log_m = np.log(np.maximum(mH, 1e-6))
                var_fine_H[j, l] += 0.5 * float(np.clip(np.var(log_m), 0.02, 1.4))

                if j < 3:
                    zL = decL[j][l][pad:-pad, pad:-pad]
                    zC = decC[j][l][pad:-pad, pad:-pad]
                    zR = decR[j][l][pad:-pad, pad:-pad]
                    sH = max(math.sqrt(float(np.mean(np.abs(zH) ** 2))), 1e-8)
                    sL = max(math.sqrt(float(np.mean(np.abs(zL) ** 2))), 1e-8)
                    sC = max(math.sqrt(float(np.mean(np.abs(zC) ** 2))), 1e-8)
                    sR = max(math.sqrt(float(np.mean(np.abs(zR) ** 2))), 1e-8)
                    rms_fine_L[j, l] += 0.5 * sL
                    rms_fine_C[j, l] += 0.5 * sC
                    rms_fine_R[j, l] += 0.5 * sR
                    # Complex Hilbert correlation <w_c * conj(w_H)> / (s_c * s_H)
                    rho_LH[j, l] += 0.5 * complex(np.mean(zL * np.conj(zH))) / (sL * sH)
                    rho_CH[j, l] += 0.5 * complex(np.mean(zC * np.conj(zH))) / (sC * sH)
                    rho_RH[j, l] += 0.5 * complex(np.mean(zR * np.conj(zH))) / (sR * sH)

        # Inter-scale log-amplitude dA & complex phase-doubling G on block 0
        for j in range(3):
            pad = max(4, 64 >> (j + 1))
            # Upsample parent j+1 by 2x to match child j
            par_logs = []
            par_dp = []
            for lp in range(6):
                zp = np.repeat(np.repeat(decH[j + 1][lp], 2, axis=0), 2, axis=1)[pad:-pad, pad:-pad]
                mp = np.abs(zp)
                lm = np.log(np.maximum(mp, 1e-6))
                par_logs.append((lm - np.mean(lm)) / max(float(np.std(lm)), 1e-4))
                par_dp.append((zp * zp) / np.maximum(mp * mp, 1e-12))

            for l in range(6):
                zc = decH[j][l][pad:-pad, pad:-pad]
                mc = np.abs(zc)
                lc = np.log(np.maximum(mc, 1e-6))
                lc = (lc - np.mean(lc)) / max(float(np.std(lc)), 1e-4)
                zc_u = zc / np.maximum(mc, 1e-8)
                for lp in range(6):
                    corr_a = float(np.mean(lc * par_logs[lp]))
                    dA_fine[j, l, lp] += 0.5 * float(np.clip(corr_a * 0.35, -0.35, 0.35))
                for d in range(3):
                    lp = (l + 5 + d) % 6
                    g_c = complex(np.mean(zc_u * np.conj(par_dp[lp])))
                    G_phase[j, l, d] += 0.5 * g_c

    # Clamp complex coherences safely inside unit disk (|rho| <= 0.90)
    def pack_complex_rho(arr):
        out = []
        for j in range(3):
            for l in range(6):
                z = arr[j, l]
                mag = abs(z)
                if mag > 0.90:
                    z *= 0.90 / mag
                out.extend([float(z.real), float(z.imag)])
        return out

    # Coarse 4x-downsampled DTCWT (512x512 blocks -> 6 levels; jc=1..4 => global j=4..7; jc=5 => j=8!)
    # Multiply by EXACT Parseval factor 4.0 so ALL stored RMS (j=1..8) are in uniform 4K (4096^2) Parseval units!
    rms_coarse = np.zeros((4, 4, 6), dtype=np.float64) # [ch=H,L,C,R][j=4..7][l=0..5]
    rms_j8 = np.zeros(4, dtype=np.float64)
    rho_cL, rho_cC = 0.0, 0.0
    for (hb, Lb, Cb, Rb) in [(h_top, L_top, C_top, R_top), (h_bot, L_bot, C_bot, R_bot)]:
        ch_fields = [box_down(hb, 4), box_down(Lb, 4), box_down(Cb, 4), box_down(Rb, 4)]
        decs = [dtcwt_forward_vec(f, levels=6) for f in ch_fields]
        for ch in range(4):
            for jc in range(4):
                # Level jc+1 of 512x512 (4x downsampled) === global octave j = 4 + jc (4, 5, 6, 7), *4.0 -> exact 4K Parseval!
                for l in range(6):
                    rms_coarse[ch, jc, l] += 0.5 * 4.0 * math.sqrt(float(np.mean(np.abs(decs[ch][jc + 1][l]) ** 2)))
            e8 = np.mean([float(np.mean(np.abs(decs[ch][5][l]) ** 2)) for l in range(6)])
            rms_j8[ch] += 0.5 * 4.0 * math.sqrt(e8)
        # Coarse cross-channel real coherence at j=5 (level index 2 on 512x512)
        zh = decs[0][2][0].ravel(); zl = decs[1][2][0].ravel(); zc_ = decs[2][2][0].ravel()
        rho_cL += 0.5 * float(np.real(np.vdot(zh, zl)) / max(np.linalg.norm(zh) * np.linalg.norm(zl), 1e-8))
        rho_cC += 0.5 * float(np.real(np.vdot(zl, zc_)) / max(np.linalg.norm(zl) * np.linalg.norm(zc_), 1e-8))

    # Build clean diagonal-removed dA (alphaFine handles diagonal)
    alpha_fine = [0.42, 0.42, 0.42]
    for j in range(3):
        diag_mean = float(np.clip(np.mean(np.diag(dA_fine[j])), 0.15, 0.72))
        alpha_fine[j] = diag_mean
        for l in range(6):
            dA_fine[j, l, l] -= diag_mean

    g_flat = []
    for j in range(3):
        for l in range(6):
            for d in range(3):
                g_c = G_phase[j, l, d]
                if abs(g_c) > 0.55:
                    g_c *= 0.55 / abs(g_c)
                g_flat.extend([float(g_c.real), float(g_c.imag)])

    return {
        "rmsFineH": rms_fine_H.ravel().tolist(),
        "varFineH": var_fine_H.ravel().tolist(),
        "rmsFineL": rms_fine_L.ravel().tolist(),
        "rmsFineC": rms_fine_C.ravel().tolist(),
        "rmsFineR": rms_fine_R.ravel().tolist(),
        "rhoLH": pack_complex_rho(rho_LH),
        "rhoCH": pack_complex_rho(rho_CH),
        "rhoRH": pack_complex_rho(rho_RH),
        "alphaFine": alpha_fine,
        "dAFine": dA_fine.ravel().tolist(),
        "gPhaseFine": g_flat,
        "rmsCoarse": rms_coarse.ravel().tolist(),
        "rmsJ8": rms_j8.tolist(),
        "rhoCoarseL": float(np.clip(rho_cL, -0.88, 0.88)),
        "rhoCoarseC": float(np.clip(rho_cC, -0.88, 0.88)),
    }


def fit_decoupled_ao_fobi_ot(ref7, syn7, seed=311, n_passes=2):
    """
    2-Pass (Classic, 48 knots) or 3-Pass (Ultra, +64 knots) Decoupled-AO 7D Whitened-FOBI Optimal Transport.
    Decouples AO (ch 6) from (L,a,b,Nx,Ny,R) in whitening/coloring so baked AO stays geometrically bound to height!
    """
    rng = np.random.default_rng(int(seed) & 0xFFFFFFFF)
    n_samp = min(131072, ref7.shape[0], syn7.shape[0])
    idx_r = rng.choice(ref7.shape[0], size=n_samp, replace=False)
    idx_s = rng.choice(syn7.shape[0], size=n_samp, replace=False)
    X_ref = ref7[idx_r].astype(np.float64)
    X_syn = syn7[idx_s].astype(np.float64)

    mu_ref = np.mean(X_ref, axis=0)
    mu_syn = np.mean(X_syn, axis=0)
    Rc = X_ref - mu_ref
    Sc = X_syn - mu_syn

    # Block-diagonal whitening/coloring: [0..5] jointly coupled, [6] AO decoupled whenever synthetic AO has
    # real height-derived variance (>= 2e-5); on flat polished surfaces (var_syn_ao < 2e-5), couple all 7 channels
    # so micro-crevice AO tracks luminance/roughness instead of collapsing to a dead constant!
    # Eigenvalue floor 1e-6 => max(W_whiten) <= 1000, min(C_color) >= 0.001 (exact normal IEEE-754 f16, preserves OKLab a/b!).
    ev_floor = 1e-6
    var_syn_ao = float(np.var(Sc[:, 6]))
    decouple_ao = var_syn_ao >= 2e-5

    def block_cov_sqrt_inv(C, inv=False):
        if not decouple_ao:
            C7 = 0.5 * (C + C.T)
            ev, U = np.linalg.eigh(C7)
            ev = np.maximum(ev, ev_floor)
            d = (1.0 / np.sqrt(ev)) if inv else np.sqrt(ev)
            return (U * d[None, :]) @ U.T
        out = np.eye(7, dtype=np.float64)
        C6 = 0.5 * (C[:6, :6] + C[:6, :6].T)
        ev, U = np.linalg.eigh(C6)
        ev = np.maximum(ev, ev_floor)
        d = (1.0 / np.sqrt(ev)) if inv else np.sqrt(ev)
        out[:6, :6] = (U * d[None, :]) @ U.T
        v6 = max(float(C[6, 6]), ev_floor)
        out[6, 6] = (1.0 / math.sqrt(v6)) if inv else math.sqrt(v6)
        return out

    cov_syn = (Sc.T @ Sc) / n_samp + ev_floor * np.eye(7)
    cov_ref = (Rc.T @ Rc) / n_samp + ev_floor * np.eye(7)
    W_whiten = block_cov_sqrt_inv(cov_syn, inv=True)
    C_color = block_cov_sqrt_inv(cov_ref, inv=False)
    W_ref_inv = block_cov_sqrt_inv(cov_ref, inv=True)

    Z_syn = Sc @ W_whiten.T
    Z_ref = Rc @ W_ref_inv.T

    # Compute FOBI orthogonal basis (4th-moment radial-weighted covariance eigenvectors)
    def fobi_basis(Z, salt):
        dim = 6 if decouple_ao else 7
        Zd = Z[:, :dim]
        r2 = np.sum(Zd * Zd, axis=1)
        r2 = np.minimum(r2, np.quantile(r2, 0.98))
        C4 = ((Zd * r2[:, None]).T @ Zd) / Zd.shape[0]
        C4 = 0.5 * (C4 + C4.T)
        _, Ud = np.linalg.eigh(C4)
        for col in range(dim):
            if Ud[np.argmax(np.abs(Ud[:, col])), col] < 0:
                Ud[:, col] = -Ud[:, col]
        U = np.eye(7, dtype=np.float64)
        U[:dim, :dim] = Ud
        if salt > 0:
            Q, _ = np.linalg.qr(rng.standard_normal((dim, dim)))
            U[:dim, :dim] = Q
        return U

    def gauss_cdf_vec(z):
        zc = np.clip(z, -8.0, 8.0)
        return 0.5 + 0.5 * np.tanh(zc * (0.79788456 + 0.0356774 * zc * zc))

    def fit_pass(Z_s, Z_r, U, n_knots, w_blend=1.0):
        S_s = Z_s @ U
        S_r = Z_r @ U
        # Inverse Gaussian CDF knot grid u in [0, 1] -> matches shader eval_ot_knot(gauss_cdf(s))
        knots = np.zeros((7, n_knots), dtype=np.float64)
        u_grid = np.linspace(0.0, 1.0, n_knots)
        S_out = np.empty_like(S_s)
        for d in range(7):
            us = gauss_cdf_vec(S_s[:, d])
            # Quantile mapping at empirical CDF of us -> matching quantile of S_r[:, d]
            # Sort S_s and S_r to build exact monotone transport T(s)
            qs = np.quantile(S_s[:, d], np.linspace(0.001, 0.999, 256))
            qr = np.quantile(S_r[:, d], np.linspace(0.001, 0.999, 256))
            us_q = gauss_cdf_vec(qs)
            # Interpolate target quantile values onto uniform u_grid [0..1]
            k_vals = np.interp(u_grid, us_q, qr)
            # Enforce strict non-decreasing monotonicity for delta-f16 coding!
            k_vals = np.maximum.accumulate(np.clip(k_vals, -6.0, 6.0))
            knots[d] = k_vals
            mapped = np.interp(us, u_grid, k_vals)
            S_out[:, d] = (1.0 - w_blend) * S_s[:, d] + w_blend * mapped
        return S_out @ U.T, knots

    U1 = fobi_basis(Z_ref, 0)
    Z_s1, knots1 = fit_pass(Z_syn, Z_ref, U1, 48, 1.0)
    U2 = fobi_basis(Z_ref, 1)
    Z_s2, knots2 = fit_pass(Z_s1, Z_ref, U2, 48, 0.90)

    ot3 = None
    if n_passes >= 3:
        U3 = fobi_basis(Z_ref, 2)
        Z_s3, knots3 = fit_pass(Z_s2, Z_ref, U3, 64, 0.85)
        ot3 = {
            "U3": U3.ravel().astype(np.float32).tolist(),
            "knots3": knots3.ravel().astype(np.float32).tolist(),
        }
        Z_final = Z_s3
    else:
        Z_final = Z_s2

    X_cal = mu_ref + Z_final @ C_color.T
    # Safe reference quantiles for final clamp bounds
    lo = np.quantile(X_ref, 0.001, axis=0)
    hi = np.quantile(X_ref, 0.999, axis=0)
    rad_lim = float(np.clip(np.quantile(np.hypot(X_ref[:, 3], X_ref[:, 4]), 0.999), 0.30, 0.95))
    bounds = [
        float(np.clip(lo[0], 0.005, 0.95)),
        float(np.clip(lo[1], -0.38, 0.38)),
        float(np.clip(lo[2], -0.38, 0.38)),
        -rad_lim, -rad_lim,
        float(np.clip(lo[5], 0.045, 0.96)),
        float(np.clip(lo[6], 0.0, 0.95)),
        float(np.clip(hi[0], 0.05, 0.995)),
        float(np.clip(max(abs(lo[1]), abs(hi[1]), abs(lo[2]), abs(hi[2])), 0.04, 0.38)),
        rad_lim,
        float(np.clip(hi[5], 0.08, 0.98)),
        float(np.clip(hi[6], 0.05, 1.0)),
    ]

    # Measure post-OT 7D SWD on left half as internal convergence check
    swd_dirs = rng.standard_normal((7, 64))
    swd_dirs /= np.linalg.norm(swd_dirs, axis=0, keepdims=True)
    ref_std = np.maximum(np.std(X_ref, axis=0), 1e-4)
    p_ref = ((X_ref[:16384] - mu_ref) / ref_std) @ swd_dirs
    p_cal = ((X_cal[:16384] - mu_ref) / ref_std) @ swd_dirs
    p_ref.sort(axis=0)
    p_cal.sort(axis=0)
    swd_train = float(np.mean(np.abs(p_ref - p_cal)))

    return {
        "muSyn": mu_syn.astype(np.float32).tolist(),
        "muRef": mu_ref.astype(np.float32).tolist(),
        "W_whiten": W_whiten.ravel().astype(np.float32).tolist(),
        "C_color": C_color.ravel().astype(np.float32).tolist(),
        "U1": U1.ravel().astype(np.float32).tolist(),
        "U2": U2.ravel().astype(np.float32).tolist(),
        "knots1": knots1.ravel().astype(np.float32).tolist(),
        "knots2": knots2.ravel().astype(np.float32).tolist(),
        "bounds": bounds,
        "ot3": ot3,
        "trainSwd7d": swd_train,
    }


def unpack_gpu_rgba8_to_7d(raw0_path, raw1_path, size, beta_ms=0.75):
    t0 = np.fromfile(raw0_path, dtype=np.uint8).reshape(size, size, 4)
    t1 = np.fromfile(raw1_path, dtype=np.uint8).reshape(size, size, 4)
    alb_s = SRGB_LUT[t0[..., :3]]
    rgh = np.clip(t0[..., 3].astype(np.float32) / 255.0, 0.045, 0.98)
    nx = (t1[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny = (t1[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    ao_s = np.clip(t1[..., 2].astype(np.float32) / 255.0, 0.0, 1.0)
    rho_max = np.maximum(alb_s[..., 0], np.maximum(alb_s[..., 1], alb_s[..., 2]))
    v_phys = np.clip(ao_s * (1.0 - beta_ms * rho_max) / np.maximum(1.0 - beta_ms * rho_max * ao_s, 1e-4), 0.0, 1.0)
    occ = (1.0 - v_phys) * beta_ms
    d_max = np.maximum(1.0 - rho_max * occ, np.maximum(v_phys, 1e-4))
    alb_p = np.where(ao_s[..., None] > 0.02, np.clip(alb_s * (1.0 / np.maximum(d_max[..., None], 0.25)) * np.maximum(1.0 - alb_s * occ[..., None], 0.25), 0.0, 1.0), alb_s)
    L, a, b = rgb_lin_to_oklab(alb_p)
    return np.stack([L, a, b, nx, ny, rgh, v_phys], axis=-1).reshape(-1, 7)


def handle_analyze_left_half(req):
    mat_id = req["id"]
    beta_ms = float(req.get("betaMs", 0.75))
    lh = load_strict_left_half(req["diffPath"], req["norPath"], req["armPath"], beta_ms)

    # Primary chroma axis (cosTh, sinTh) from 2x2 (a, b) covariance
    a_flat = lh["a"][::4, ::4].ravel().astype(np.float64)
    b_flat = lh["b"][::4, ::4].ravel().astype(np.float64)
    ac = a_flat - np.mean(a_flat)
    bc = b_flat - np.mean(b_flat)
    cov_ab = np.array([[np.mean(ac * ac), np.mean(ac * bc)], [np.mean(ac * bc), np.mean(bc * bc)]])
    evals, evecs = np.linalg.eigh(cov_ab)
    c_axis = evecs[:, 1]
    c_cos, c_sin = float(c_axis[0]), float(c_axis[1])
    C_proj = (lh["a"] * c_cos + lh["b"] * c_sin).astype(np.float32)

    # Split 4096x2048 left half into two 2048x2048 blocks (top & bottom)
    h_top = frankot_chellappa_tapered(lh["nx"][:2048], lh["ny"][:2048], lh["nz"][:2048], lh["v_phys"][:2048])
    h_bot = frankot_chellappa_tapered(lh["nx"][2048:], lh["ny"][2048:], lh["nz"][2048:], lh["v_phys"][2048:])
    L_top, L_bot = lh["L"][:2048], lh["L"][2048:]
    C_top, C_bot = C_proj[:2048], C_proj[2048:]
    R_top, R_bot = lh["rough"][:2048], lh["rough"][2048:]
    v_top, v_bot = lh["v_phys"][:2048], lh["v_phys"][2048:]
    alb_top = lh["alb_lin"][:2048]

    # Calibrate canonical height scale: normal RMS from height vs reference normal RMS
    gx_h = 0.5 * (np.roll(h_top, -1, axis=1) - np.roll(h_top, 1, axis=1))
    gy_h = 0.5 * (np.roll(h_top, -1, axis=0) - np.roll(h_top, 1, axis=0))
    n_rms_ref = float(math.sqrt(np.mean(lh["nx"] ** 2 + lh["ny"] ** 2)))
    g_rms_h = max(float(math.sqrt(np.mean(gx_h ** 2 + gy_h ** 2))), 1e-4)
    slope_sc = float(np.clip(n_rms_ref / g_rms_h, 0.008, 3.50))
    h_std_px = max(float(np.std(h_top)), 0.01)

    cell_cfg, harmonics, weave_snr = discover_structure_and_harmonics(
        h_top, h_bot, L_top, L_bot, C_top, C_bot, R_top, R_bot, v_top, v_bot, alb_top, n_harm_max=64
    )
    frac_cfg, core_atoms, ultra_atoms = extract_fractures_and_atoms(h_top, L_top, C_top, R_top, alb_top, cell_cfg, weave_snr)
    morph_w = solve_morphology_16x4(h_top, L_top, lh["a"][:2048], lh["b"][:2048], R_top, v_top, slope_sc)
    dtcwt = extract_dtcwt_and_coherence(h_top, h_bot, L_top, L_bot, C_top, C_bot, R_top, R_bot)

    # Cache subsampled 7D left-half reference (262k interior pixels) for Pass B FOBI-OT
    sl = (slice(32, -32, 4), slice(32, -32, 4))
    ref7 = np.stack([
        lh["L"][sl], lh["a"][sl], lh["b"][sl],
        lh["nx"][sl], lh["ny"][sl], lh["rough"][sl], lh["v_phys"][sl],
    ], axis=-1).reshape(-1, 7).astype(np.float32)
    SESSION_CACHE[mat_id] = {
        "ref7": ref7,
        "nRmsRef": n_rms_ref,
        "hStdPx": h_std_px,
        "dtcwtRefH": dtcwt["rmsFineH"],
        "dtcwtRefL": dtcwt["rmsFineL"],
        "dtcwtRefC": dtcwt["rmsFineC"],
        "dtcwtRefR": dtcwt["rmsFineR"],
    }

    mean_alb = np.mean(lh["alb_lin"][::4, ::4], axis=(0, 1)).tolist()
    mean_lab = [float(np.mean(lh["L"][::4, ::4])), float(np.mean(lh["a"][::4, ::4])), float(np.mean(lh["b"][::4, ::4]))]
    mean_rgh = float(np.mean(lh["rough"][::4, ::4]))
    std_alb = float(np.std(lh["L"][::4, ::4]))
    std_rgh = float(np.std(lh["rough"][::4, ::4]))
    metal_base = float(np.median(lh["metal"][::4, ::4]))

    return {
        "id": mat_id,
        "chromaAxis": [c_cos, c_sin],
        "meanLab": mean_lab,
        "meanAlb": mean_alb,
        "meanRough": mean_rgh,
        "stdAlb": std_alb,
        "stdRough": std_rgh,
        "metalBase": metal_base,
        "nRmsRef": n_rms_ref,
        "hStdPx": h_std_px,
        "slopeScale": slope_sc,
        "cellCfg": cell_cfg,
        "harmonics": harmonics,
        "fracCfg": frac_cfg,
        "coreAtoms": core_atoms,
        "ultraAtoms": ultra_atoms,
        "morphW": morph_w,
        "dtcwt": dtcwt,
    }


def handle_calibrate_pass_a(req):
    """Measure Stage-1+2 realized normal RMS & height range vs left-half reference for exact pre-OT scaling."""
    mat_id = req["id"]
    size = int(req["size"])
    cached = SESSION_CACHE[mat_id]
    syn7 = unpack_gpu_rgba8_to_7d(req["raw0Path"], req["raw1Path"], size, float(req.get("betaMs", 0.75)))
    n_rms_syn = float(math.sqrt(np.mean(syn7[:, 3] ** 2 + syn7[:, 4] ** 2)))
    slope_ratio = float(np.clip(cached["nRmsRef"] / max(n_rms_syn, 1e-4), 0.25, 6.0))

    # Read packed height stats from raw1 alpha
    t1 = np.fromfile(req["raw1Path"], dtype=np.uint8).reshape(size, size, 4)
    h_u8 = t1[..., 3].astype(np.float32) / 255.0
    h_q05, h_q50, h_q95 = [float(x) for x in np.quantile(h_u8, [0.05, 0.50, 0.95])]
    return {
        "nRmsSyn": n_rms_syn,
        "nRmsRef": cached["nRmsRef"],
        "slopeRatio": slope_ratio,
        "hQuantiles": [h_q05, h_q50, h_q95],
    }


def handle_fit_fobi_ot(req):
    mat_id = req["id"]
    size = int(req["size"])
    seed = int(req.get("seed", 311))
    n_passes = int(req.get("nPasses", 2))
    cached = SESSION_CACHE[mat_id]
    syn7 = unpack_gpu_rgba8_to_7d(req["raw0Path"], req["raw1Path"], size, float(req.get("betaMs", 0.75)))
    ot = fit_decoupled_ao_fobi_ot(cached["ref7"], syn7, seed=seed, n_passes=n_passes)
    if req.get("evict", False):
        SESSION_CACHE.pop(mat_id, None)
    return ot


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        op = req.get("op")
        try:
            if op == "analyze_left_half":
                res = handle_analyze_left_half(req)
            elif op == "calibrate_pass_a":
                res = handle_calibrate_pass_a(req)
            elif op == "fit_fobi_ot":
                res = handle_fit_fobi_ot(req)
            elif op == "quit":
                break
            else:
                raise ValueError(f"Unknown op: {op}")
            sys.stdout.write(json.dumps({"ok": True, "res": res}) + "\n")
            sys.stdout.flush()
        except Exception as e:
            import traceback
            sys.stdout.write(json.dumps({"ok": False, "error": str(e), "trace": traceback.format_exc()}) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
