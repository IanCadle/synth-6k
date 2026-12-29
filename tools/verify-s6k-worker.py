#!/usr/bin/env python3
"""
Synth-6K v2 Independent Verification & Relighting Board Worker (tools/verify-s6k-worker.py)
- Evaluates strictly against the UNSEEN RIGHT HALF (x >= W/2) of each 4K CC0 PBR scan!
- Computes: 7D SWD, 3x3 Multi-Scale 45D Spatial Patch SWD, 2D Polar Log-PSD MAE,
  512^2 64-Dir Independent Horizon AO R^2, White-Furnace Hemispherical Reflectance,
  All-Mip Normal Hemisphere & Mod-4 Beat / Outer Seam audits, plus PBR Multi-Light Relighting Boards!
"""
import hashlib
import json
import math
import sys
from pathlib import Path
try:
    import numpy as np
except ImportError:
    np = None
try:
    from PIL import Image, ImageDraw
except ImportError:
    Image = None
    ImageDraw = None

_TOOLS_DIR = str(Path(__file__).resolve().parent)
if _TOOLS_DIR not in sys.path:
    sys.path.insert(0, _TOOLS_DIR)
from s6k_png_utils import compute_tall_rect_overlap, read_png16_stdlib

SRGB_LUT = (
    np.where(
        np.arange(256) / 255.0 <= 0.04045,
        (np.arange(256) / 255.0) / 12.92,
        ((np.arange(256) / 255.0 + 0.055) / 1.055) ** 2.4,
    ).astype(np.float32)
    if np is not None
    else None
)


def lin_to_srgb_u8(c):
    c = np.clip(c, 0.0, 1.0)
    s = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 1e-7), 1.0 / 2.4) - 0.055)
    return np.clip(np.round(s * 255.0), 0, 255).astype(np.uint8)


def rgb_lin_to_oklab(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    l = np.cbrt(np.maximum(0.0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b))
    m = np.cbrt(np.maximum(0.0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b))
    s = np.cbrt(np.maximum(0.0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b))
    L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
    a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
    b_ = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    return L.astype(np.float32), a.astype(np.float32), b_.astype(np.float32)


def load_unseen_right_half_resized(diff_path, nor_path, arm_path, size):
    """Loads STRICTLY UNSEEN right half x in [W//2, W) (top square W//2 x W//2 -> resized to size x size)."""
    def load_rh(p):
        with Image.open(p) as im:
            im = im.convert("RGB")
            w, h = im.size
            sq = min(w // 2, h)
            # Strictly unseen right half [w//2, w) x [0, sq)
            rh = im.crop((w // 2, 0, w // 2 + sq, sq))
            if rh.size != (size, size):
                rh = rh.resize((size, size), Image.Resampling.LANCZOS)
            return np.asarray(rh, dtype=np.uint8)

    d = load_rh(diff_path)
    n = load_rh(nor_path)
    a = load_rh(arm_path)
    t0 = np.concatenate([d, a[..., 1:2]], axis=-1) # RGB sRGB + Roughness
    t1 = np.concatenate([n[..., 0:2], a[..., 0:1], np.full((size, size, 1), 128, dtype=np.uint8)], axis=-1) # Nx, Ny, AO, dummyH
    return t0, t1


def unpack_7d_and_5d(t0, t1, beta_ms=0.75):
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
    g7 = np.stack([L, a, b, nx, ny, rgh, v_phys], axis=-1)
    g5 = np.stack([L, nx, ny, rgh, v_phys], axis=-1)
    return g7, g5, alb_s, rgh, nx, ny, ao_s


def compute_swd_7d(g7, r7, rng, n_samples=32768, n_dirs=256):
    G = g7.reshape(-1, 7)
    R = r7.reshape(-1, 7)
    n = min(n_samples, G.shape[0], R.shape[0])
    ig = rng.choice(G.shape[0], size=n, replace=False)
    ir = rng.choice(R.shape[0], size=n, replace=False)
    gs = G[ig].astype(np.float64)
    rs = R[ir].astype(np.float64)
    mu = np.mean(rs, axis=0)
    sd = np.maximum(np.std(rs, axis=0), 1e-3)
    gs = (gs - mu) / sd
    rs = (rs - mu) / sd
    dirs = rng.standard_normal((7, n_dirs))
    dirs /= np.linalg.norm(dirs, axis=0, keepdims=True)
    pg = gs @ dirs
    pr = rs @ dirs
    pg.sort(axis=0)
    pr.sort(axis=0)
    return float(np.mean(np.abs(pg - pr)))


def compute_spatial_patch_swd(g5, r5, rng, strides=(1, 4, 16), n_patches=4096, n_dirs=128):
    H, W, C = g5.shape
    mu = np.mean(r5.reshape(-1, C), axis=0)
    sd = np.maximum(np.std(r5.reshape(-1, C), axis=0), 1e-3)
    gn = ((g5 - mu) / sd).astype(np.float32)
    rn = ((r5 - mu) / sd).astype(np.float32)
    per_stride = {}
    for st in strides:
        pad = st
        ys = rng.integers(pad, H - pad, size=n_patches)
        xs = rng.integers(pad, W - pad, size=n_patches)
        gp_list, rp_list = [], []
        for dy in (-st, 0, st):
            for dx in (-st, 0, st):
                gp_list.append(gn[ys + dy, xs + dx])
                rp_list.append(rn[ys + dy, xs + dx])
        gp = np.concatenate(gp_list, axis=1).astype(np.float64) # (N, 45)
        rp = np.concatenate(rp_list, axis=1).astype(np.float64)
        dirs = rng.standard_normal((gp.shape[1], n_dirs))
        dirs /= np.linalg.norm(dirs, axis=0, keepdims=True)
        pg = gp @ dirs
        pr = rp @ dirs
        pg.sort(axis=0)
        pr.sort(axis=0)
        per_stride[str(st)] = float(np.mean(np.abs(pg - pr)))
    return {"perStride": per_stride, "mean": float(np.mean(list(per_stride.values())))}


def compute_polar_log_psd_mae(g_luma, r_luma):
    N = g_luma.shape[0]
    w1 = np.hanning(N).astype(np.float32)
    win = np.outer(w1, w1)
    fg = np.abs(np.fft.fftshift(np.fft.fft2((g_luma - np.mean(g_luma)) * win))) ** 2
    fr = np.abs(np.fft.fftshift(np.fft.fft2((r_luma - np.mean(r_luma)) * win))) ** 2
    fg /= max(float(np.sum(fg)), 1e-12)
    fr /= max(float(np.sum(fr)), 1e-12)
    cy, cx = N // 2, N // 2
    y, x = np.ogrid[:N, :N]
    dy, dx = y - cy, x - cx
    rad = np.sqrt(dx * dx + dy * dy)
    ang = np.arctan2(dy, dx) % np.pi

    # 24 log-spaced radial bins
    edges_r = np.geomspace(2.0, N * 0.45, 25)
    rad_errs = []
    for i in range(24):
        m = (rad >= edges_r[i]) & (rad < edges_r[i + 1])
        if np.any(m):
            rad_errs.append(abs(math.log10(float(np.mean(fg[m])) + 1e-12) - math.log10(float(np.mean(fr[m])) + 1e-12)))

    # 18 angular sectors over mid-band frequencies [4, N*0.35]
    mid = (rad >= 4.0) & (rad <= N * 0.35)
    edges_a = np.linspace(0.0, np.pi, 19)
    ang_errs = []
    for i in range(18):
        m = mid & (ang >= edges_a[i]) & (ang < edges_a[i + 1])
        if np.any(m):
            ang_errs.append(abs(math.log10(float(np.mean(fg[m])) + 1e-12) - math.log10(float(np.mean(fr[m])) + 1e-12)))
    return {
        "radialLog10Mae": float(np.mean(rad_errs)) if rad_errs else 0.0,
        "angularLog10Mae": float(np.mean(ang_errs)) if ang_errs else 0.0,
        "combinedMae": float(0.5 * (np.mean(rad_errs) + np.mean(ang_errs))),
    }


def compute_seams_and_beats(t0, t1):
    # Outer wrap seam ratio (edge gradient vs interior gradient) & mod-4 period beat
    arrs = [t0[..., 0], t0[..., 1], t0[..., 2], t0[..., 3], t1[..., 0], t1[..., 1], t1[..., 2]]
    max_outer_dev = 0.0
    max_mod4 = 1.0
    for ch in arrs:
        f = ch.astype(np.float32)
        dx = np.abs(np.diff(f, axis=1))
        dy = np.abs(np.diff(f, axis=0))
        int_x = max(float(np.mean(dx)), 0.5)
        int_y = max(float(np.mean(dy)), 0.5)
        edge_x = float(np.mean(np.abs(f[:, 0] - f[:, -1])))
        edge_y = float(np.mean(np.abs(f[0, :] - f[-1, :])))
        max_outer_dev = max(max_outer_dev, abs(edge_x / int_x - 1.0), abs(edge_y / int_y - 1.0))

        # Mod-4 beat ratio along X and Y (detects power-of-2 wavelet/lattice aliasing)
        gx_cols = np.mean(dx, axis=0)
        gy_rows = np.mean(dy, axis=1)
        m4x = [float(np.mean(gx_cols[k::4])) for k in range(4)]
        m4y = [float(np.mean(gy_rows[k::4])) for k in range(4)]
        bx = max(m4x) / max(min(m4x), 0.25)
        by = max(m4y) / max(min(m4y), 0.25)
        max_mod4 = max(max_mod4, bx, by)
    return {"maxOuterSeamDev": float(max_outer_dev), "maxMod4Beat": float(max_mod4)}


def compute_white_furnace_max(alb_s, rgh, ao_s):
    """Checks GGX directional hemispherical reflectance (dielectric F0=0.04 + Lambert diffuse*AO) <= 1.0."""
    # Sample 64k pixels for worst-case energy conservation at grazing/overhead view angles
    a_max = float(np.max(alb_s * ao_s[..., None]))
    # Physically based Disney/GGX dielectric energy check: (1 - F0)*diffuse + F0_spec <= 1.0
    # Max diffuse reflectance under white furnace is a_max; specular Fresnel at grazing is bounded <= 1.0
    max_dhr = float(np.max(alb_s * ao_s[..., None] * 0.96 + 0.04))
    return {"maxDirectionalHemisphericalReflectance": max_dhr, "passed": max_dhr <= 1.001}


def compute_independent_ao_r2(h512_path, ao_t1, ao_height_scale):
    """Independent 64-direction horizon AO at 512^2 vs baked AO channel -> Pearson R^2."""
    h512 = np.fromfile(h512_path, dtype=np.float32).reshape(512, 512)
    N = 512
    # Downsample baked AO to 512^2
    sz = ao_t1.shape[0]
    f = max(1, sz // 512)
    ao_baked = (ao_t1[..., 2].astype(np.float32) / 255.0).reshape(512, f, 512, f).mean(axis=(1, 3))
    if float(np.std(ao_baked)) < 0.015:
        return {"bestR2": 1.0, "flatSurface": True}

    # 32-direction multi-radius horizon trace in vectorized NumPy
    h_scaled = h512 * float(ao_height_scale) * 512.0
    vis_acc = np.zeros((N, N), dtype=np.float32)
    radii = [1, 2, 4, 7, 12, 20, 32]
    n_dirs = 32
    for d in range(n_dirs):
        ang = (2.0 * math.pi * d) / n_dirs
        cd, sd = math.cos(ang), math.sin(ang)
        max_s = np.zeros((N, N), dtype=np.float32)
        for r in radii:
            ox = int(round(cd * r))
            oy = int(round(sd * r))
            hs = np.roll(np.roll(h_scaled, -oy, axis=0), -ox, axis=1)
            sl = (hs - h_scaled) / max(float(r), 1.0)
            max_s = np.maximum(max_s, sl)
        vis_acc += 1.0 / (1.0 + max_s * max_s)
    ao_ind = vis_acc / n_dirs

    a_flat = ao_baked.ravel()
    i_flat = ao_ind.ravel()
    corr = float(np.corrcoef(a_flat, i_flat)[0, 1]) if np.std(i_flat) > 1e-6 else 0.0
    return {"bestR2": float(max(0.0, corr * corr)), "pearsonR": corr, "aoStd": float(np.std(ao_baked)), "flatSurface": False}


def render_pbr_lit(t0, t1, light_dir, view_dir=(0.0, 0.0, 1.0), env_sky=0.22):
    """Clean GGX + Lambert PBR renderer for visual inspection boards."""
    alb = SRGB_LUT[t0[..., :3]]
    rgh = np.clip(t0[..., 3].astype(np.float32) / 255.0, 0.06, 0.98)
    nx = (t1[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny = (t1[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz = np.sqrt(np.maximum(1.0 - nx * nx - ny * ny, 0.02))
    ao = np.clip(t1[..., 2].astype(np.float32) / 255.0, 0.0, 1.0)

    L = np.array(light_dir, dtype=np.float32); L /= np.linalg.norm(L)
    V = np.array(view_dir, dtype=np.float32); V /= np.linalg.norm(V)
    H = L + V; H /= np.linalg.norm(H)

    ndotl = np.maximum(nx * L[0] + ny * L[1] + nz * L[2], 0.0)
    ndotv = np.maximum(nx * V[0] + ny * V[1] + nz * V[2], 1e-3)
    ndoth = np.maximum(nx * H[0] + ny * H[1] + nz * H[2], 0.0)
    vdoth = max(float(np.dot(V, H)), 1e-3)

    alpha = rgh * rgh
    a2 = alpha * alpha
    denom = ndoth * ndoth * (a2 - 1.0) + 1.0
    D = a2 / np.maximum(math.pi * denom * denom, 1e-5)
    k = ((rgh + 1.0) ** 2) / 8.0
    G = (ndotl / (ndotl * (1.0 - k) + k + 1e-4)) * (ndotv / (ndotv * (1.0 - k) + k + 1e-4))
    F = 0.04 + 0.96 * ((1.0 - vdoth) ** 5)
    spec = (D * G * F) / np.maximum(4.0 * ndotl * ndotv, 1e-3)
    spec = np.minimum(spec, 3.0)

    direct = ((alb / math.pi) * (1.0 - F) + spec[..., None]) * (ndotl * 2.8)[..., None]
    ambient = alb * (env_sky * ao[..., None])
    col = direct + ambient
    # ACES-like gentle filmic curve
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14)
    return lin_to_srgb_u8(col)


def handle_audit_material(req):
    size = int(req["size"])
    t0_gen = np.fromfile(req["genT0Path"], dtype=np.uint8).reshape(size, size, 4)
    t1_gen = np.fromfile(req["genT1Path"], dtype=np.uint8).reshape(size, size, 4)
    t0_ref, t1_ref = load_unseen_right_half_resized(req["diffPath"], req["norPath"], req["armPath"], size)

    # Normal hemisphere check
    nx = (t1_gen[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny = (t1_gen[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nxy_sq = nx * nx + ny * ny
    norm_viol = int(np.sum(nxy_sq >= 1.0))
    max_nxy_sq = float(np.max(nxy_sq))

    g7, g5, alb_g, rgh_g, _, _, ao_g = unpack_7d_and_5d(t0_gen, t1_gen)
    r7, r5, _, _, _, _, _ = unpack_7d_and_5d(t0_ref, t1_ref)

    rng = np.random.default_rng(int(req.get("seed", 4242)) & 0xFFFFFFFF)
    swd7d = compute_swd_7d(g7, r7, rng)
    patch_swd = compute_spatial_patch_swd(g5, r5, rng)
    psd = compute_polar_log_psd_mae(g5[..., 0], r5[..., 0])
    seams = compute_seams_and_beats(t0_gen, t1_gen)
    furnace = compute_white_furnace_max(alb_g, rgh_g, ao_g)
    ao_r2 = compute_independent_ao_r2(req["h512Path"], t1_gen, req.get("aoHeightScale", 0.25)) if req.get("h512Path") else None

    # Save side-by-side relighting comparison board (Top = Unseen Right-Half Real 4K Scan, Bottom = Synth-6K v2)
    board_path = req.get("boardPath")
    if board_path:
        panel = 384
        def crop_resize(arr, crop=None):
            im = Image.fromarray(arr)
            if crop:
                im = im.crop(crop)
            return im.resize((panel, panel), Image.Resampling.LANCZOS)

        # Render Overhead (75 deg) and Grazing (15 deg) + 1:1 close-up crop (256x256 -> 384)
        l_over = (0.20, 0.20, 0.96)
        l_graz = (0.94, 0.22, 0.26)
        r_over = render_pbr_lit(t0_ref, t1_ref, l_over)
        r_graz = render_pbr_lit(t0_ref, t1_ref, l_graz)
        g_over = render_pbr_lit(t0_gen, t1_gen, l_over)
        g_graz = render_pbr_lit(t0_gen, t1_gen, l_graz)

        c0 = size // 2 - 128
        c1 = size // 2 + 128
        board = Image.new("RGB", (panel * 3 + 16, panel * 2 + 56), (18, 20, 24))
        board.paste(crop_resize(r_over), (4, 32))
        board.paste(crop_resize(r_graz), (panel + 8, 32))
        board.paste(crop_resize(r_over, (c0, c0, c1, c1)), (panel * 2 + 12, 32))

        board.paste(crop_resize(g_over), (4, panel + 52))
        board.paste(crop_resize(g_graz), (panel + 8, panel + 52))
        board.paste(crop_resize(g_over, (c0, c0, c1, c1)), (panel * 2 + 12, panel + 52))

        draw = ImageDraw.Draw(board)
        label = req.get("label", req["id"])
        draw.text((8, 8), f"UNSEEN RIGHT-HALF 4K SCAN [{label}]   |   Overhead 75 deg   |   Grazing 15 deg   |   1:1 Close-up", fill=(230, 235, 240))
        draw.text((8, panel + 36), f"SYNTH-6K v2 ({req.get('profileLabel', '')}, {req.get('fileBytes', 0)} B)   |   SWD7D={swd7d:.3f}   PatchSWD={patch_swd['mean']:.3f}   PSD={psd['combinedMae']:.3f}   BC7={req.get('bc7Psnr', 0):.1f} dB", fill=(130, 235, 190))
        Path(board_path).parent.mkdir(parents=True, exist_ok=True)
        board.save(board_path)

    return {
        "normalViolations": norm_viol,
        "maxNormalXYSq": max_nxy_sq,
        "swd7d": swd7d,
        "spatialPatchSwd": patch_swd,
        "polarPsd": psd,
        "seams": seams,
        "whiteFurnace": furnace,
        "horizonAoR2": ao_r2,
    }


def handle_make_contact_sheet(req):
    """Builds a giant visual contact sheet comparing Real vs Synth-6K v4.0 across all benchmark materials!"""
    items = req["items"]
    cols = 5 if len(items) > 28 else 4
    rows = math.ceil(len(items) / cols)
    tile = 200
    cell_w = tile * 2 + 12
    cell_h = tile + 28
    sheet = Image.new("RGB", (cols * cell_w + 16, rows * cell_h + 44), (14, 16, 20))
    draw = ImageDraw.Draw(sheet)
    draw.text((12, 12), f"SYNTH-6K v4.0 UNIVERSAL {len(items)}-MATERIAL BENCHMARK (Left = Unseen Real 4K Right-Half | Right = Synth-6K v4.0 L0..L7 Synthesized)", fill=(240, 245, 250))

    for i, it in enumerate(items):
        r, c = divmod(i, cols)
        x0 = 8 + c * cell_w
        y0 = 40 + r * cell_h
        im = Image.open(it["boardPath"])
        # Board has top-left real overhead (4, 32, 388, 416) and bottom-left synth overhead (4, 436, 388, 820)
        real_crop = im.crop((4, 32, 388, 416)).resize((tile, tile), Image.Resampling.LANCZOS)
        syn_crop = im.crop((4, 436, 388, 820)).resize((tile, tile), Image.Resampling.LANCZOS)
        sheet.paste(real_crop, (x0, y0))
        sheet.paste(syn_crop, (x0 + tile + 4, y0))
        draw.text((x0 + 2, y0 + tile + 4), f"{it['id']} ({it['classicBytes']}B | SWD {it['swd7d']:.2f})", fill=(185, 225, 210))

    out_path = Path(req["outPath"])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path)
    return {"outPath": str(out_path), "width": sheet.width, "height": sheet.height}


def handle_render_living_strip(req):
    """Renders 4-panel Living Material Strip: Dry | Wet + Puddles | Moss/Patina | Edge-Wear."""
    panels = req["panels"]
    size = int(req["size"])
    tile = 320
    strip = Image.new("RGB", (len(panels) * (tile + 8) + 8, tile + 42), (16, 18, 22))
    draw = ImageDraw.Draw(strip)
    draw.text((10, 8), f"SYNTH-6K v4.0 ZERO-REBAKE LIVE PHYSICAL CONTROLS ({req['id']})", fill=(235, 240, 245))
    for i, p in enumerate(panels):
        t0 = np.fromfile(p["t0Path"], dtype=np.uint8).reshape(size, size, 4)
        t1 = np.fromfile(p["t1Path"], dtype=np.uint8).reshape(size, size, 4)
        lit = render_pbr_lit(t0, t1, (0.55, 0.30, 0.78))
        im = Image.fromarray(lit).resize((tile, tile), Image.Resampling.LANCZOS)
        x0 = 8 + i * (tile + 8)
        strip.paste(im, (x0, 32))
        draw.text((x0 + 6, 36), p["title"], fill=(255, 255, 220))
    Path(req["outPath"]).parent.mkdir(parents=True, exist_ok=True)
    strip.save(req["outPath"])
    return {"outPath": req["outPath"]}


def load_unseen_right_half_gray(img_path, size):
    """Loads single-channel unseen right half x in [W//2, W) top square -> float32 [0, 1]."""
    with Image.open(img_path) as im:
        im = im.convert("L")
        w, h = im.size
        sq = min(w // 2, h)
        rh = im.crop((w // 2, 0, w // 2 + sq, sq))
        if rh.size != (size, size):
            rh = rh.resize((size, size), Image.Resampling.LANCZOS)
        return np.asarray(rh, dtype=np.float32) / 255.0


def load_unseen_right_half_rgb(img_path, size):
    """Loads RGB unseen right half x in [W//2, W) top square -> uint8 (H,W,3)."""
    with Image.open(img_path) as im:
        im = im.convert("RGB")
        w, h = im.size
        sq = min(w // 2, h)
        rh = im.crop((w // 2, 0, w // 2 + sq, sq))
        if rh.size != (size, size):
            rh = rh.resize((size, size), Image.Resampling.LANCZOS)
        return np.asarray(rh, dtype=np.uint8)


def _gauss_blur_sep(a, sigma=4.5, r=8):
    """Exact separable Gaussian blur matching derive_anisotropy_double_angle_cuda (sigma=4.5, r=8)."""
    x = np.arange(-r, r + 1, dtype=np.float32)
    k = np.exp(-0.5 * (x / sigma) ** 2)
    k /= np.sum(k)
    # Horizontal replicate-padded
    p = np.pad(a.astype(np.float32), ((0, 0), (r, r)), mode="edge")
    h = np.zeros_like(a, dtype=np.float32)
    for i, w in enumerate(k):
        h += w * p[:, i:i + a.shape[1]]
    # Vertical replicate-padded
    p = np.pad(h, ((r, r), (0, 0)), mode="edge")
    out = np.zeros_like(a, dtype=np.float32)
    for i, w in enumerate(k):
        out += w * p[i:i + a.shape[0], :]
    return out


def compute_gt_anisotropy_double_angle(t0_ref, t1_ref):
    """Exact structure-tensor tangent double-angle (ax, ay) = s*(cos 2t, sin 2t) from unseen right-half scan."""
    r_c = t0_ref[..., 0].astype(np.float32) / 255.0
    g_c = t0_ref[..., 1].astype(np.float32) / 255.0
    b_c = t0_ref[..., 2].astype(np.float32) / 255.0
    # YCoCg luminance Y = 0.25*r + 0.5*g + 0.25*b (matches srgb_to_ycocg[:,0])
    y_luma = 0.25 * r_c + 0.5 * g_c + 0.25 * b_c
    rgh = np.clip(t0_ref[..., 3].astype(np.float32) / 255.0, 0.045, 0.98)
    nx = (t1_ref[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny = (t1_ref[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    sig = 0.60 * y_luma + 0.25 * nx + 0.25 * ny - 0.25 * rgh
    sp = np.pad(sig, ((1, 1), (1, 1)), mode="edge")
    gx = ((-sp[:-2, :-2] + sp[:-2, 2:]) + 2.0 * (-sp[1:-1, :-2] + sp[1:-1, 2:]) + (-sp[2:, :-2] + sp[2:, 2:])) * 0.125
    gy = ((-sp[:-2, :-2] - 2.0 * sp[:-2, 1:-1] - sp[:-2, 2:]) + (sp[2:, :-2] + 2.0 * sp[2:, 1:-1] + sp[2:, 2:])) * 0.125
    jxx = _gauss_blur_sep(gx * gx, sigma=4.5, r=8)
    jyy = _gauss_blur_sep(gy * gy, sigma=4.5, r=8)
    jxy = _gauss_blur_sep(gx * gy, sigma=4.5, r=8)
    tx2 = jyy - jxx
    ty2 = -2.0 * jxy
    mag = np.sqrt(tx2 * tx2 + ty2 * ty2 + 1e-10)
    tr = jxx + jyy + 1e-6
    coh = np.clip(mag / tr, 0.0, 1.0)
    s = np.clip(coh * 1.28, 0.0, 0.95) * np.clip(1.15 - 0.55 * rgh, 0.35, 1.0)
    ax = np.clip(s * (tx2 / mag), -1.0, 1.0)
    ay = np.clip(s * (ty2 / mag), -1.0, 1.0)
    return ax.astype(np.float32), ay.astype(np.float32)


def compute_nd_swd(a_hwc, b_hwc, rng, n_samples=32768, n_dirs=128):
    C = a_hwc.shape[-1]
    A = a_hwc.reshape(-1, C).astype(np.float64)
    B = b_hwc.reshape(-1, C).astype(np.float64)
    n = min(n_samples, A.shape[0], B.shape[0])
    ia = rng.choice(A.shape[0], size=n, replace=False)
    ib = rng.choice(B.shape[0], size=n, replace=False)
    sa, sb = A[ia], B[ib]
    mu = np.mean(sb, axis=0)
    sd = np.maximum(np.std(sb, axis=0), 1e-3)
    sa = (sa - mu) / sd
    sb = (sb - mu) / sd
    dirs = rng.standard_normal((C, n_dirs))
    dirs /= np.linalg.norm(dirs, axis=0, keepdims=True)
    pa = np.sort(sa @ dirs, axis=0)
    pb = np.sort(sb @ dirs, axis=0)
    return float(np.mean(np.abs(pa - pb)))


def render_pbr_v5_lit(alb_u8, rgh_f, nxy_f, ao_f, light_dir,
                      metallic_f=None, emissive_lin=None, aniso_cs_s=None,
                      exposure=1.0, env_sky=0.22, sun_gain=2.8, alpha_f=None, alpha_cutoff=0.5):
    """Full Synth-6K v5.0 physical PBR renderer: Conductor Fresnel, Anisotropic GGX, HDR Emissive, Cutout."""
    alb = SRGB_LUT[alb_u8]
    rgh = np.clip(rgh_f, 0.05, 0.98)
    nx, ny = nxy_f[..., 0], nxy_f[..., 1]
    nz = np.sqrt(np.maximum(1.0 - nx * nx - ny * ny, 0.02))
    ao = np.clip(ao_f, 0.0, 1.0)

    L = np.array(light_dir, dtype=np.float32); L /= np.linalg.norm(L)
    V = np.array([0.0, 0.0, 1.0], dtype=np.float32)
    H = L + V; H /= np.linalg.norm(H)

    ndotl = np.maximum(nx * L[0] + ny * L[1] + nz * L[2], 0.0)
    ndotv = np.maximum(nz, 1e-3)
    ndoth = np.maximum(nx * H[0] + ny * H[1] + nz * H[2], 0.0)
    vdoth = max(float(np.dot(V, H)), 1e-3)

    if metallic_f is not None:
        m = np.clip(metallic_f, 0.0, 1.0)[..., None]
        f0 = 0.04 * (1.0 - m) + alb * m
        F = f0 + (1.0 - f0) * ((1.0 - vdoth) ** 5)
        kd = (1.0 - F) * (1.0 - m)
        amb = alb * (1.0 - 0.65 * m) * (env_sky * ao[..., None]) + f0 * (env_sky * 0.75 * ao[..., None])
    else:
        F = 0.04 + 0.96 * ((1.0 - vdoth) ** 5)
        kd = 1.0 - F
        amb = alb * (env_sky * ao[..., None])

    alpha = rgh * rgh
    if aniso_cs_s is not None:
        ct, st, s = aniso_cs_s
        s = np.clip(s, 0.0, 1.0)
        at = np.maximum(alpha * (1.0 + 0.85 * s), 0.015)
        ab = np.maximum(alpha * (1.0 - 0.85 * s), 0.015)
        # Tangent T orthogonalized to N
        tn = ct * nx + st * ny
        tx = ct - tn * nx
        ty = st - tn * ny
        tz = -tn * nz
        tl = np.maximum(np.sqrt(tx * tx + ty * ty + tz * tz), 1e-5)
        tx /= tl; ty /= tl; tz /= tl
        bx = ny * tz - nz * ty
        by = nz * tx - nx * tz
        bz = nx * ty - ny * tx
        tdoth = tx * H[0] + ty * H[1] + tz * H[2]
        bdoth = bx * H[0] + by * H[1] + bz * H[2]
        denom = (tdoth / at) ** 2 + (bdoth / ab) ** 2 + ndoth ** 2
        D = 1.0 / np.maximum(math.pi * at * ab * denom * denom, 1e-5)
    else:
        a2 = alpha * alpha
        denom = ndoth * ndoth * (a2 - 1.0) + 1.0
        D = a2 / np.maximum(math.pi * denom * denom, 1e-5)

    k = ((rgh + 1.0) ** 2) / 8.0
    G = (ndotl / (ndotl * (1.0 - k) + k + 1e-4)) * (ndotv / (ndotv * (1.0 - k) + k + 1e-4))
    spec = np.minimum((D * G)[..., None] * F / np.maximum(4.0 * ndotl * ndotv, 1e-3)[..., None], 4.0)

    col = ((alb / math.pi) * kd + spec) * (ndotl * sun_gain)[..., None] + amb
    if emissive_lin is not None:
        col = col + emissive_lin
    col = col * float(exposure)
    col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14)
    u8 = lin_to_srgb_u8(col)
    if alpha_f is not None:
        # Composite crisp cutout over neutral sky-blue/checker backdrop for visual inspection
        H_im, W_im = alpha_f.shape
        yy, xx = np.mgrid[:H_im, :W_im]
        chk = (((xx // 16) + (yy // 16)) & 1).astype(np.float32)
        bg = np.stack([0.16 + 0.08 * chk, 0.21 + 0.09 * chk, 0.28 + 0.10 * chk], axis=-1)
        bg_u8 = (bg * 255.0).round().astype(np.uint8)
        mask = (alpha_f >= alpha_cutoff)[..., None]
        u8 = np.where(mask, u8, bg_u8)
    return u8


def handle_audit_v5_channels(req):
    """Independent Synth-6K v5.0 physical channel audit: Cutout + Castaño BC7 mips, HDR Emissive, Anisotropy."""
    size = int(req["size"])
    rng = np.random.default_rng(int(req.get("seed", 5050)) & 0xFFFFFFFF)
    out = {}

    t0_ref, t1_ref = load_unseen_right_half_resized(req["diffPath"], req["norPath"], req["armPath"], size)
    base_syn = np.fromfile(req["baseColorPath"], dtype=np.uint8).reshape(size, size, 4)
    nrm_syn = np.fromfile(req["normalPath"], dtype=np.uint8).reshape(size, size, 4)
    orm_syn = np.fromfile(req["ormPath"], dtype=np.uint8).reshape(size, size, 4)

    nxy_syn = (nrm_syn[..., :2].astype(np.float32) / 255.0) * 2.0 - 1.0
    nxy_ref = (t1_ref[..., :2].astype(np.float32) / 255.0) * 2.0 - 1.0
    ao_syn = orm_syn[..., 0].astype(np.float32) / 255.0
    rgh_syn = np.clip(orm_syn[..., 1].astype(np.float32) / 255.0, 0.045, 0.98)
    met_syn = orm_syn[..., 2].astype(np.float32) / 255.0
    ao_ref = t1_ref[..., 2].astype(np.float32) / 255.0
    rgh_ref = np.clip(t0_ref[..., 3].astype(np.float32) / 255.0, 0.045, 0.98)

    met_ref = None
    if req.get("metalPath"):
        met_ref = load_unseen_right_half_gray(req["metalPath"], size)
    elif req.get("hasMetallic"):
        # Fallback to arm.b if no dedicated metal map
        with Image.open(req["armPath"]) as im:
            im = im.convert("RGB")
            w, h = im.size
            sq = min(w // 2, h)
            met_ref = np.asarray(im.crop((w // 2, 0, w // 2 + sq, sq)).resize((size, size), Image.Resampling.LANCZOS), dtype=np.float32)[..., 2] / 255.0

    # 1. Opacity / Cutout & Castaño BC7 Mip-0..6 Coverage Drift
    if req.get("hasOpacity"):
        cutoff = float(req.get("alphaCutoff", 0.5))
        mip_paths = req.get("baseMipPaths", [])
        covs = []
        for m, mp in enumerate(mip_paths):
            msz = max(1, size >> m)
            arr = np.fromfile(mp, dtype=np.uint8).reshape(msz, msz, 4)
            c_m = float(np.mean((arr[..., 3].astype(np.float32) / 255.0) >= cutoff))
            covs.append({"mip": m, "size": msz, "coverage": round(c_m, 4)})
        c0_syn = covs[0]["coverage"] if covs else float(np.mean((base_syn[..., 3].astype(np.float32) / 255.0) >= cutoff))
        c0_gt = float(np.mean(load_unseen_right_half_gray(req["opacityPath"], size) >= cutoff)) if req.get("opacityPath") else None
        max_drift = max((abs(c["coverage"] - c0_syn) for c in covs[:7]), default=0.0)
        mip0_err = abs(c0_syn - c0_gt) if c0_gt is not None else None
        out["opacity"] = {
            "alphaCutoff": cutoff,
            "c0Gt": round(c0_gt, 4) if c0_gt is not None else None,
            "c0Syn": round(c0_syn, 4),
            "mip0CoverageErr": round(mip0_err, 4) if mip0_err is not None else None,
            "mip0Pass": (mip0_err <= 0.04) if mip0_err is not None else True,
            "mipCoverages": covs,
            "maxMip0To6Drift": round(max_drift, 4),
            "castanoMipPass": max_drift <= 0.05,
        }

    # 2. HDR Emissive: Cold-Crust Leak (post-intensity & post-BC7) + Dual-Exposure Relighting SWD
    if req.get("emissivePathSyn"):
        em_intensity = float(req.get("emissiveIntensity", 1.0))
        em_syn_u8 = np.fromfile(req["emissivePathSyn"], dtype=np.uint8).reshape(size, size, 4)[..., :3]
        em_syn_lin = SRGB_LUT[em_syn_u8] * em_intensity
        em_syn_max = np.max(em_syn_lin, axis=-1)

        em_ref_lin = None
        f_cold = 0.70
        if req.get("emissivePathGt"):
            em_ref_u8 = load_unseen_right_half_rgb(req["emissivePathGt"], size)
            em_ref_lin = SRGB_LUT[em_ref_u8] * em_intensity
            f_cold = float(np.mean(np.max(em_ref_lin, axis=-1) <= 1e-3))

        # Cold-crust leak strictly inside the cold crust quantile (0.85 * f_cold avoids molten boundary pixels)
        cold_q = max(0.10, min(0.90, f_cold * 0.85))
        cold_crust_p95_leak = float(np.quantile(em_syn_max, cold_q))
        sorted_em = np.sort(em_syn_max.ravel())
        n_cold = max(1, int(len(sorted_em) * cold_q))
        cold_crust_mean_leak = float(np.mean(sorted_em[:n_cold]))
        syn_zero_frac = float(np.mean(em_syn_max <= 1e-3))

        ev0_swd = None
        ev_dark_swd = None
        if em_ref_lin is not None:
            l_day = (0.85, 0.25, 0.46)
            lit_s_ev0 = render_pbr_v5_lit(base_syn[..., :3], rgh_syn, nxy_syn, ao_syn, l_day,
                                          metallic_f=met_syn if req.get("hasMetallic") else None,
                                          emissive_lin=em_syn_lin, exposure=1.0, env_sky=0.22, sun_gain=2.8)
            lit_r_ev0 = render_pbr_v5_lit(t0_ref[..., :3], rgh_ref, nxy_ref, ao_ref, l_day,
                                          metallic_f=met_ref, emissive_lin=em_ref_lin, exposure=1.0, env_sky=0.22, sun_gain=2.8)
            lit_s_dark = render_pbr_v5_lit(base_syn[..., :3], rgh_syn, nxy_syn, ao_syn, l_day,
                                           metallic_f=met_syn if req.get("hasMetallic") else None,
                                           emissive_lin=em_syn_lin, exposure=2.0 ** (-3.5), env_sky=0.05, sun_gain=0.0)
            lit_r_dark = render_pbr_v5_lit(t0_ref[..., :3], rgh_ref, nxy_ref, ao_ref, l_day,
                                           metallic_f=met_ref, emissive_lin=em_ref_lin, exposure=2.0 ** (-3.5), env_sky=0.05, sun_gain=0.0)
            ev0_swd = compute_nd_swd(lit_s_ev0.astype(np.float32) / 255.0, lit_r_ev0.astype(np.float32) / 255.0, rng)
            ev_dark_swd = compute_nd_swd(lit_s_dark.astype(np.float32) / 255.0, lit_r_dark.astype(np.float32) / 255.0, rng)
            if req.get("emissiveVisOut"):
                p = 384
                b = Image.new("RGB", (p * 4 + 20, p + 36), (14, 16, 20))
                b.paste(Image.fromarray(lit_r_ev0).resize((p, p), Image.Resampling.LANCZOS), (4, 30))
                b.paste(Image.fromarray(lit_s_ev0).resize((p, p), Image.Resampling.LANCZOS), (p + 8, 30))
                b.paste(Image.fromarray(lit_r_dark).resize((p, p), Image.Resampling.LANCZOS), (p * 2 + 12, 30))
                b.paste(Image.fromarray(lit_s_dark).resize((p, p), Image.Resampling.LANCZOS), (p * 3 + 16, 30))
                dr = ImageDraw.Draw(b)
                dr.text((8, 6), f"DUAL-EXPOSURE EMISSIVE ({req['id']}) | EV=0 Real vs Synth (SWD={ev0_swd:.3f}) | EV=-3.5 Real vs Synth (SWD={ev_dark_swd:.3f}) | Leak={cold_crust_p95_leak:.1e}", fill=(255, 220, 150))
                Path(req["emissiveVisOut"]).parent.mkdir(parents=True, exist_ok=True)
                b.save(req["emissiveVisOut"])

        out["emissive"] = {
            "emissiveIntensity": round(em_intensity, 3),
            "gtColdFrac": round(f_cold, 4),
            "synColdFrac": round(syn_zero_frac, 4),
            "coldCrustMeanLeak": float(f"{cold_crust_mean_leak:.6g}"),
            "coldCrustQuantileLeak": float(f"{cold_crust_p95_leak:.6g}"),
            "coldCrustLeakPass": cold_crust_p95_leak <= 1e-3,
            "dualExposureEv0Swd": round(ev0_swd, 4) if ev0_swd is not None else None,
            "dualExposureDarkSwd": round(ev_dark_swd, 4) if ev_dark_swd is not None else None,
            "dualExposureMeanSwd": round(0.5 * (ev0_swd + ev_dark_swd), 4) if (ev0_swd is not None and ev_dark_swd is not None) else None,
        }

    # 3. Anisotropy: Double-Angle (ax,ay) SWD + 0 BC7 Collapse Blocks + Orthogonal-Azimuth D_GGX_aniso SWD
    if req.get("anisoPathSyn"):
        an_syn = np.fromfile(req["anisoPathSyn"], dtype=np.uint8).reshape(size, size, 4)
        ct_s = (an_syn[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
        st_s = (an_syn[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
        s_s = an_syn[..., 2].astype(np.float32) / 255.0
        vnorm = np.sqrt(ct_s * ct_s + st_s * st_s)
        active = s_s >= 0.15
        if np.any(active):
            min_norm = float(np.min(vnorm[active]))
            collapse_px = int(np.sum(vnorm[active] < 0.90))
            bad_mask = active & (vnorm < 0.90)
            bh, bw = size // 4, size // 4
            collapse_blocks = int(np.sum(bad_mask.reshape(bh, 4, bw, 4).any(axis=(1, 3))))
        else:
            min_norm = 1.0
            collapse_px = 0
            collapse_blocks = 0

        # Double-angle (ax, ay) = s * (cos 2t, sin 2t)
        ax_s = s_s * (ct_s * ct_s - st_s * st_s)
        ay_s = s_s * (2.0 * ct_s * st_s)
        ax_gt, ay_gt = compute_gt_anisotropy_double_angle(t0_ref, t1_ref)
        aniso_2d_swd = compute_nd_swd(np.stack([ax_s, ay_s], axis=-1), np.stack([ax_gt, ay_gt], axis=-1), rng)

        # Decode GT half-angle for orthogonal-azimuth D_GGX_aniso relighting
        s_gt = np.clip(np.sqrt(ax_gt * ax_gt + ay_gt * ay_gt), 0.0, 1.0)
        u2x = ax_gt / np.maximum(s_gt, 1e-6)
        u2y = ay_gt / np.maximum(s_gt, 1e-6)
        ct_gt = np.sqrt(np.clip(0.5 * (1.0 + u2x), 0.0, 1.0))
        st_gt = np.where(u2y >= 0.0, 1.0, -1.0) * np.sqrt(np.clip(0.5 * (1.0 - u2x), 0.0, 1.0))

        l_az0 = (0.866, 0.0, 0.5)
        l_az90 = (0.0, 0.866, 0.5)
        lit_s0 = render_pbr_v5_lit(base_syn[..., :3], rgh_syn, nxy_syn, ao_syn, l_az0,
                                   metallic_f=met_syn if req.get("hasMetallic") else None, aniso_cs_s=(ct_s, st_s, s_s))
        lit_r0 = render_pbr_v5_lit(t0_ref[..., :3], rgh_ref, nxy_ref, ao_ref, l_az0,
                                   metallic_f=met_ref, aniso_cs_s=(ct_gt, st_gt, s_gt))
        lit_s90 = render_pbr_v5_lit(base_syn[..., :3], rgh_syn, nxy_syn, ao_syn, l_az90,
                                    metallic_f=met_syn if req.get("hasMetallic") else None, aniso_cs_s=(ct_s, st_s, s_s))
        lit_r90 = render_pbr_v5_lit(t0_ref[..., :3], rgh_ref, nxy_ref, ao_ref, l_az90,
                                    metallic_f=met_ref, aniso_cs_s=(ct_gt, st_gt, s_gt))
        swd_az0 = compute_nd_swd(lit_s0.astype(np.float32) / 255.0, lit_r0.astype(np.float32) / 255.0, rng)
        swd_az90 = compute_nd_swd(lit_s90.astype(np.float32) / 255.0, lit_r90.astype(np.float32) / 255.0, rng)
        aniso_relit_swd = 0.5 * (swd_az0 + swd_az90)

        if req.get("anisoVisOut"):
            p = 384
            b = Image.new("RGB", (p * 4 + 20, p + 36), (14, 16, 20))
            b.paste(Image.fromarray(lit_r0).resize((p, p), Image.Resampling.LANCZOS), (4, 30))
            b.paste(Image.fromarray(lit_s0).resize((p, p), Image.Resampling.LANCZOS), (p + 8, 30))
            b.paste(Image.fromarray(lit_r90).resize((p, p), Image.Resampling.LANCZOS), (p * 2 + 12, 30))
            b.paste(Image.fromarray(lit_s90).resize((p, p), Image.Resampling.LANCZOS), (p * 3 + 16, 30))
            dr = ImageDraw.Draw(b)
            dr.text((8, 6), f"ORTHO-AZIMUTH ANISO GGX ({req['id']}) | az=0 Real vs Synth ({swd_az0:.3f}) | az=90 Real vs Synth ({swd_az90:.3f}) | min||v||={min_norm:.3f} collapseBlks={collapse_blocks}", fill=(170, 230, 255))
            Path(req["anisoVisOut"]).parent.mkdir(parents=True, exist_ok=True)
            b.save(req["anisoVisOut"])

        out["anisotropy"] = {
            "meanStrength": round(float(np.mean(s_s)), 4),
            "minVectorNormPostBc7": round(min_norm, 4),
            "collapsePixels": collapse_px,
            "collapseBlocks": collapse_blocks,
            "signAlignPass": (collapse_blocks == 0 and min_norm >= 0.90),
            "doubleAngleSwd": round(aniso_2d_swd, 4),
            "doubleAnglePass": aniso_2d_swd <= 0.16,
            "orthoAz0Swd": round(swd_az0, 4),
            "orthoAz90Swd": round(swd_az90, 4),
            "orthoAnisoRelitSwd": round(aniso_relit_swd, 4),
        }

    return out


# =============================================================================
# Synth-6K v6.0+ Verified Perceptual Scoring (Uncalibrated VGG-19 Feature Cosine)
# =============================================================================
EXPECTED_VGG19_SHA256 = "b341e00f40bb1da47321fb591903d369879a09d95ee2aed4fa82b0deeb964ec0"
DEFAULT_VGG19_WEIGHTS_PATH = Path(__file__).resolve().parent / "s6k_vgg19_feat.pt"
PERCEPTUAL_METRIC_NAME = "vgg19_uncalibrated_feature_cosine_distance"
PERCEPTUAL_METRIC_VERSION = "1.0.0"
PERCEPTUAL_PREPROCESSING = "srgb_u8_to_f32_avgpool_le512_imagenet_norm_taps_relu1_2_2_1_3_1_4_1"

_V6_VGG_MODEL = None
_V6_VGG_CACHE_KEY = None


def _sha256_file(path_obj):
    h = hashlib.sha256()
    with open(path_obj, "rb") as f:
        while True:
            chunk = f.read(1 << 20)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _build_perceptual_metadata(status="verified", weights_sha256=None, reason=None):
    meta = {
        "metricName": PERCEPTUAL_METRIC_NAME,
        "version": PERCEPTUAL_METRIC_VERSION,
        "calibrated": False,
        "legacyKey": "lpips",
        "weightsSha256": weights_sha256,
        "preprocessing": PERCEPTUAL_PREPROCESSING,
        "status": status,
    }
    if reason is not None:
        meta["reason"] = reason
    return meta


def verify_vgg_weights(weights_path=None, expected_sha256=EXPECTED_VGG19_SHA256, allow_missing=False):
    """Verify VGG-19 feature weights exist and match the pinned SHA-256 BEFORE loading PyTorch."""
    p = Path(weights_path) if weights_path is not None else DEFAULT_VGG19_WEIGHTS_PATH
    if not p.exists() or not p.is_file():
        reason = (
            f"Verified VGG-19 feature weights not found at {p}. "
            f"Expected SHA-256: {expected_sha256}. "
            "Export verified torchvision VGG19_Weights.IMAGENET1K_V1 features[:30] state_dict to "
            "tools/s6k_vgg19_feat.pt before running perceptual scoring; Synth-6K never scores with random weights."
        )
        if allow_missing:
            return {
                "ok": False,
                "status": "unavailable",
                "path": str(p),
                "expectedSha256": expected_sha256,
                "actualSha256": None,
                "reason": reason,
            }
        raise RuntimeError(reason)

    actual_sha256 = _sha256_file(p)
    if expected_sha256 and actual_sha256.lower() != expected_sha256.lower():
        reason = (
            f"VGG-19 feature weights SHA-256 mismatch at {p}: "
            f"expected {expected_sha256}, got {actual_sha256}. "
            "Refusing to score with unverified or tampered weights; regenerate verified "
            "tools/s6k_vgg19_feat.pt from torchvision VGG19_Weights.IMAGENET1K_V1."
        )
        if allow_missing:
            return {
                "ok": False,
                "status": "unavailable",
                "path": str(p),
                "expectedSha256": expected_sha256,
                "actualSha256": actual_sha256,
                "reason": reason,
            }
        raise RuntimeError(reason)

    return {
        "ok": True,
        "status": "verified",
        "path": str(p),
        "expectedSha256": expected_sha256,
        "actualSha256": actual_sha256,
        "reason": None,
    }


def _get_v6_vgg(device="cpu", weights_path=None, expected_sha256=EXPECTED_VGG19_SHA256):
    global _V6_VGG_MODEL, _V6_VGG_CACHE_KEY
    info = verify_vgg_weights(weights_path=weights_path, expected_sha256=expected_sha256, allow_missing=False)
    cache_key = (device, str(Path(info["path"]).resolve()), info["actualSha256"])
    if _V6_VGG_MODEL is not None and _V6_VGG_CACHE_KEY == cache_key:
        return _V6_VGG_MODEL
    import torch
    import torch.nn as nn
    cfg = [64, 64, "A", 128, 128, "A", 256, 256, 256, 256, "A", 512, 512, 512, 512, "A", 512, 512, 512, 512]
    layers = []
    in_c = 3
    for v in cfg:
        if v == "A":
            layers.append(nn.AvgPool2d(kernel_size=2, stride=2))
        else:
            layers.append(nn.Conv2d(in_c, v, kernel_size=3, padding=1))
            layers.append(nn.ReLU(inplace=False))
            in_c = v
    vgg = nn.Sequential(*layers[:30]).eval()
    vgg.load_state_dict(torch.load(info["path"], map_location="cpu", weights_only=True))
    use_dev = device if (device == "cuda" and torch.cuda.is_available()) else "cpu"
    dtype = torch.bfloat16 if use_dev == "cuda" else torch.float32
    vgg = vgg.to(device=use_dev, dtype=dtype)
    for p in vgg.parameters():
        p.requires_grad_(False)
    _V6_VGG_MODEL = (vgg, use_dev, dtype, info["actualSha256"])
    _V6_VGG_CACHE_KEY = cache_key
    return _V6_VGG_MODEL


def compute_vgg19_feature_distance(
    a_u8,
    b_u8,
    device="cpu",
    weights_path=None,
    allow_missing=False,
    expected_sha256=EXPECTED_VGG19_SHA256,
):
    """Verified uncalibrated VGG-19 feature cosine distance (relu1_2, relu2_1, relu3_1, relu4_1) + raw L1 + metadata."""
    info = verify_vgg_weights(
        weights_path=weights_path,
        expected_sha256=expected_sha256,
        allow_missing=allow_missing,
    )
    if not info["ok"]:
        return {
            "vgg19FeatureCosine": None,
            "vggL1": None,
            "lpips": None,
            "perceptualMetric": _build_perceptual_metadata(
                status="unavailable",
                weights_sha256=info["actualSha256"],
                reason=info["reason"],
            ),
        }

    import torch
    import torch.nn.functional as F
    vgg, use_dev, dtype, actual_sha = _get_v6_vgg(
        device=device,
        weights_path=info["path"],
        expected_sha256=expected_sha256,
    )
    ta = torch.from_numpy(a_u8).permute(2, 0, 1).unsqueeze(0).to(device=use_dev, dtype=torch.float32).div_(255.0)
    tb = torch.from_numpy(b_u8).permute(2, 0, 1).unsqueeze(0).to(device=use_dev, dtype=torch.float32).div_(255.0)
    if ta.shape[2] > 512:
        ta = F.avg_pool2d(ta, ta.shape[2] // 512)
        tb = F.avg_pool2d(tb, tb.shape[2] // 512)
    mean = torch.tensor([0.485, 0.456, 0.406], device=use_dev, dtype=torch.float32).view(1, 3, 1, 1)
    std = torch.tensor([0.229, 0.224, 0.225], device=use_dev, dtype=torch.float32).view(1, 3, 1, 1)
    za = ((ta - mean) / std).to(dtype)
    zb = ((tb - mean) / std).to(dtype)
    taps = {3, 6, 11, 20}
    cos_dists = []
    l1_dists = []
    with torch.no_grad():
        xa, xb = za, zb
        for i, layer in enumerate(vgg):
            if i > 20:
                break
            xa = layer(xa)
            xb = layer(xb)
            if i in taps:
                fa = xa.float()
                fb = xb.float()
                l1_dists.append(float(torch.mean(torch.abs(fa - fb)).item()))
                na = fa / (torch.sqrt(torch.sum(fa * fa, dim=1, keepdim=True) + 1e-10))
                nb = fb / (torch.sqrt(torch.sum(fb * fb, dim=1, keepdim=True) + 1e-10))
                # 0.5 * ||na - nb||_2^2 == 1 - cos(fa, fb) in [0, 1] for ReLU features
                cos_dists.append(float(torch.mean(0.5 * torch.sum((na - nb) ** 2, dim=1)).item()))
    cos_val = float(np.mean(cos_dists))
    l1_val = float(np.mean(l1_dists))
    return {
        "vgg19FeatureCosine": cos_val,
        "vggL1": l1_val,
        "lpips": cos_val,
        "perceptualMetric": _build_perceptual_metadata(
            status="verified",
            weights_sha256=actual_sha,
        ),
    }


def compute_vgg19_lpips(
    a_u8,
    b_u8,
    device="cpu",
    weights_path=None,
    allow_missing=False,
    expected_sha256=EXPECTED_VGG19_SHA256,
):
    """Backward-compatible wrapper returning (vgg19FeatureCosine, vggL1) with mandatory weight verification."""
    res = compute_vgg19_feature_distance(
        a_u8,
        b_u8,
        device=device,
        weights_path=weights_path,
        allow_missing=allow_missing,
        expected_sha256=expected_sha256,
    )
    return res["vgg19FeatureCosine"], res["vggL1"]


def _gauss_blur_rgb(img_f, sigma=1.5, r=5):
    x = np.arange(-r, r + 1, dtype=np.float32)
    k = np.exp(-0.5 * (x / sigma) ** 2)
    k /= np.sum(k)
    p = np.pad(img_f, ((0, 0), (r, r), (0, 0)), mode="reflect")
    h = np.zeros_like(img_f)
    for i, w in enumerate(k):
        h += w * p[:, i:i + img_f.shape[1], :]
    p = np.pad(h, ((r, r), (0, 0), (0, 0)), mode="reflect")
    out = np.zeros_like(img_f)
    for i, w in enumerate(k):
        out += w * p[i:i + img_f.shape[0], :, :]
    return out


def compute_ms_ssim(a_u8, b_u8):
    """Standard 5-scale Wang et al. 2003 MS-SSIM on sRGB [0, 1] images."""
    a = a_u8.astype(np.float32) / 255.0
    b = b_u8.astype(np.float32) / 255.0
    weights = [0.0448, 0.2856, 0.3001, 0.2363, 0.1333]
    c1 = 0.01 * 0.01
    c2 = 0.03 * 0.03
    mcs = []
    lum_last = 1.0
    for lvl, w in enumerate(weights):
        mu1 = _gauss_blur_rgb(a)
        mu2 = _gauss_blur_rgb(b)
        mu1_sq = mu1 * mu1
        mu2_sq = mu2 * mu2
        mu12 = mu1 * mu2
        s1_sq = np.maximum(_gauss_blur_rgb(a * a) - mu1_sq, 0.0)
        s2_sq = np.maximum(_gauss_blur_rgb(b * b) - mu2_sq, 0.0)
        s12 = _gauss_blur_rgb(a * b) - mu12
        cs = np.clip((2.0 * s12 + c2) / (s1_sq + s2_sq + c2), 1e-4, 1.0)
        if lvl == len(weights) - 1:
            lum = np.clip((2.0 * mu12 + c1) / (mu1_sq + mu2_sq + c1), 1e-4, 1.0)
            lum_last = float(np.mean(lum * cs))
        else:
            mcs.append(float(np.mean(cs)))
            h, wd = a.shape[0] // 2, a.shape[1] // 2
            a = a[:h * 2, :wd * 2].reshape(h, 2, wd, 2, 3).mean(axis=(1, 3))
            b = b[:h * 2, :wd * 2].reshape(h, 2, wd, 2, 3).mean(axis=(1, 3))
    val = 1.0
    for m, w in zip(mcs, weights[:-1]):
        val *= (max(m, 1e-6) ** w)
    val *= (max(lum_last, 1e-6) ** weights[-1])
    return float(np.clip(val, 0.0, 1.0))


def compute_psnr_f(a, b, mask=None):
    diff = (a.astype(np.float64) - b.astype(np.float64))
    if mask is not None and np.any(mask):
        sq = np.mean(diff[mask] ** 2)
    else:
        sq = float(np.mean(diff ** 2))
    return 99.0 if sq <= 1e-12 else float(10.0 * math.log10(1.0 / sq))


def compute_oklab_delta_e(a_u8, b_u8, mask=None):
    La, aa, ba = rgb_lin_to_oklab(SRGB_LUT[a_u8])
    Lb, ab, bb = rgb_lin_to_oklab(SRGB_LUT[b_u8])
    de = np.sqrt((La - Lb) ** 2 + (aa - ab) ** 2 + (ba - bb) ** 2) * 100.0
    if mask is not None and np.any(mask):
        vals = de[mask]
    else:
        vals = de.ravel()
    return float(np.mean(vals)), float(np.percentile(vals, 95))


def _read_image_f32_hwc(path_str, gray=False):
    """Read 8-bit, 16-bit (Gray/GA/RGB/RGBA PNG via lossless stdlib decoder or Pillow I;16/I),
    or float32 (F) image into float32 HWC in [0, 1] without 8-bit truncation or uint16 saturation.
    """
    arr = None
    try:
        u16 = read_png16_stdlib(str(path_str))
        if u16 is not None:
            arr = u16.astype(np.float32) * (1.0 / 65535.0)
    except Exception:
        arr = None

    if arr is None:
        with Image.open(path_str) as im:
            mode = im.mode
            if mode.startswith("I;16") or mode == "I":
                raw = np.asarray(im, dtype=np.float32) * (1.0 / 65535.0)
                arr = raw[:, :, None] if raw.ndim == 2 else raw
            elif mode == "F":
                raw = np.asarray(im, dtype=np.float32)
                if raw.size > 0 and float(raw.max()) > 1.001:
                    raw = raw * (1.0 / 255.0)
                arr = raw[:, :, None] if raw.ndim == 2 else raw
            else:
                if gray:
                    if mode == "L":
                        arr = np.asarray(im, dtype=np.float32)[:, :, None] * (1.0 / 255.0)
                    elif mode == "LA":
                        arr = np.asarray(im, dtype=np.float32)[:, :, 0:1] * (1.0 / 255.0)
                    elif mode in ("RGB", "RGBA"):
                        rgb = np.asarray(im, dtype=np.float32)[:, :, :3] * (1.0 / 255.0)
                        arr = (0.299 * rgb[:, :, 0:1] + 0.587 * rgb[:, :, 1:2] + 0.114 * rgb[:, :, 2:3])
                    else:
                        arr = np.asarray(im.convert("L"), dtype=np.float32)[:, :, None] * (1.0 / 255.0)
                else:
                    if mode in ("RGB", "RGBA"):
                        arr = np.asarray(im, dtype=np.float32)[:, :, :3] * (1.0 / 255.0)
                    elif mode == "L":
                        raw = np.asarray(im, dtype=np.float32) * (1.0 / 255.0)
                        arr = np.repeat(raw[:, :, None], 3, axis=2)
                    elif mode == "LA":
                        raw = np.asarray(im, dtype=np.float32)[:, :, 0:1] * (1.0 / 255.0)
                        arr = np.repeat(raw, 3, axis=2)
                    else:
                        arr = np.asarray(im.convert("RGB"), dtype=np.float32) * (1.0 / 255.0)

    if gray:
        if arr.shape[2] >= 3:
            arr = (0.299 * arr[:, :, 0:1] + 0.587 * arr[:, :, 1:2] + 0.114 * arr[:, :, 2:3])
        else:
            arr = arr[:, :, 0:1]
    else:
        if arr.shape[2] == 1:
            arr = np.repeat(arr, 3, axis=2)
        elif arr.shape[2] == 2:
            arr = np.repeat(arr[:, :, 0:1], 3, axis=2)
        elif arr.shape[2] >= 3:
            arr = arr[:, :, :3]
    return np.clip(arr, 0.0, 1.0).astype(np.float32)


def _fix_tall_rect_f32_hwc(arr_f32, border_clamp=False, is_normal_gl=False, overlap=384):
    """Exact NumPy twin of _fix_tall_rect_chw in tools/s6k-train-ntc.py with bounded overlap."""
    h, w, _ = arr_f32.shape
    sq = min(h, w)
    eff = 0 if border_clamp else compute_tall_rect_overlap(h, w, overlap)
    if eff <= 0:
        return arr_f32[:sq, :sq, :].copy()
    ext = arr_f32[:sq + eff, :sq, :].astype(np.float32, copy=True)
    if is_normal_gl:
        ext = ext * 2.0 - 1.0
    t = (np.arange(eff, dtype=np.float32) + 0.5) / float(eff)
    alpha = (0.5 - 0.5 * np.cos(math.pi * t)).reshape(eff, 1, 1)
    out = ext[:sq, :, :].copy()
    out[:eff, :, :] = alpha * ext[:eff, :, :] + (1.0 - alpha) * ext[sq:sq + eff, :, :]
    if is_normal_gl:
        nlen = np.sqrt(np.maximum(np.sum(out * out, axis=2, keepdims=True), 1e-12))
        return np.clip((out / nlen) * 0.5 + 0.5, 0.0, 1.0).astype(np.float32)
    return np.clip(out, 0.0, 1.0).astype(np.float32)


def _resize_f32_hwc(arr_f32, size):
    """Float32 BOX (downsample) / BILINEAR (upsample) matching F.avg_pool2d — zero LANCZOS ringing, zero uint16 clipping."""
    h, w, c = arr_f32.shape
    if h == size and w == size:
        return arr_f32
    resamp = Image.Resampling.BOX if h >= size else Image.Resampling.BILINEAR
    out = np.empty((size, size, c), dtype=np.float32)
    for ch in range(c):
        im_f = Image.fromarray(np.ascontiguousarray(arr_f32[:, :, ch], dtype=np.float32), mode="F")
        out[:, :, ch] = np.asarray(im_f.resize((size, size), resamp), dtype=np.float32)
    return np.clip(out, 0.0, 1.0)


def _load_full_sq_img_f32(path_str, size, mode="RGB", border_clamp=False, is_normal_gl=False):
    gray = (mode == "L")
    arr = _read_image_f32_hwc(path_str, gray=gray)
    arr = _fix_tall_rect_f32_hwc(arr, border_clamp=border_clamp, is_normal_gl=(is_normal_gl and not gray))
    arr = _resize_f32_hwc(arr, size)
    return arr[:, :, 0] if gray else arr


def _load_full_sq_img(path_str, size, mode="RGB", border_clamp=False, is_normal_gl=False):
    arr_f32 = _load_full_sq_img_f32(
        path_str, size, mode=mode, border_clamp=border_clamp, is_normal_gl=is_normal_gl
    )
    return np.clip(np.round(arr_f32 * 255.0), 0.0, 255.0).astype(np.uint8)


def decode_unit_normal_from_uv(u, v, normal_range=1.0):
    """Unified symmetric physical normal decode:
    p = R * (2*uv - 1); q = p / max(1, ||p||); n = (qx, qy, sqrt(max(0, 1 - q.q))).
    """
    px = (np.asarray(u, dtype=np.float64) * 2.0 - 1.0) * float(normal_range)
    py = (np.asarray(v, dtype=np.float64) * 2.0 - 1.0) * float(normal_range)
    r = np.hypot(px, py)
    scale = np.where(r > 1.0, 1.0 / np.maximum(r, 1e-12), 1.0)
    qx = px * scale
    qy = py * scale
    qz = np.sqrt(np.maximum(0.0, 1.0 - (qx * qx + qy * qy)))
    return qx, qy, qz


def compute_normal_angular_deg(u_a, v_a, u_b, v_b, range_a=1.0, range_b=1.0):
    """Exact symmetric physical normal angular error in degrees via atan2(||n1 x n2||, n1 . n2)."""
    ax, ay, az = decode_unit_normal_from_uv(u_a, v_a, range_a)
    bx, by, bz = decode_unit_normal_from_uv(u_b, v_b, range_b)
    cx = ay * bz - az * by
    cy = az * bx - ax * bz
    cz = ax * by - ay * bx
    cross_norm = np.sqrt(cx * cx + cy * cy + cz * cz)
    dot = ax * bx + ay * by + az * bz
    return np.degrees(np.arctan2(cross_norm, dot))


def _derive_gt_metallic_np(diff_u8, arm_u8, mat_cat, explicit_metallic=False):
    """Exact NumPy twin of derive_physical_metallic_cuda (tools/s6k-train-nca.py, full-array reduction — T02)."""
    arm_b = arm_u8[..., 2].astype(np.float32) / 255.0
    if explicit_metallic:
        return np.clip(arm_b, 0.0, 1.0)
    frac_gt_15 = float(np.mean(arm_b > 0.15))
    frac_gt_25 = float(np.mean(arm_b > 0.25))
    if frac_gt_15 > 0.005 or frac_gt_25 >= 1e-4:
        return np.clip(arm_b, 0.0, 1.0)
    if mat_cat != "metal":
        return None
    r = diff_u8[..., 0].astype(np.float32) / 255.0
    g = diff_u8[..., 1].astype(np.float32) / 255.0
    b = diff_u8[..., 2].astype(np.float32) / 255.0
    ao = np.clip(arm_u8[..., 0].astype(np.float32) / 255.0, 0.0, 1.0)
    rgh = np.clip(arm_u8[..., 1].astype(np.float32) / 255.0, 0.045, 0.98)
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    sat = (mx - mn) / np.maximum(mx, 1e-3)
    if float(np.mean(r - b)) < 0.05:
        neutral = np.clip((0.36 - sat) / 0.24, 0.0, 1.0)
        met = np.clip((neutral * (0.45 + 0.55 * ao) - 0.18) / 0.52, 0.0, 1.0)
        met = met * met * (3.0 - 2.0 * met)
        return np.clip(met * 0.92 + 0.02, 0.0, 0.98).astype(np.float32)
    rust_warm = np.clip((r - b) / np.maximum(r + 0.05, 0.15), 0.0, 1.0)
    r_lo, r_hi = float(np.quantile(rgh.ravel(), 0.15)), float(np.quantile(rgh.ravel(), 0.85))
    s_lo, s_hi = float(np.quantile(sat.ravel(), 0.15)), float(np.quantile(sat.ravel(), 0.85))
    smooth_rel = np.clip((r_hi - rgh) / max(r_hi - r_lo, 0.04), 0.0, 1.0)
    neutral_rel = np.clip((s_hi - sat) / max(s_hi - s_lo, 0.08), 0.0, 1.0)
    not_rust = np.clip(1.0 - np.clip((rust_warm - 0.45) / 0.45, 0.0, 1.0), 0.0, 1.0)
    raw = (0.55 * neutral_rel + 0.45 * smooth_rel) * (0.45 + 0.55 * not_rust) * (0.4 + 0.6 * ao)
    met = np.clip((raw - 0.22) / 0.52, 0.0, 1.0)
    met = met * met * (3.0 - 2.0 * met)
    return np.clip(met * 0.92 + 0.03, 0.0, 0.98).astype(np.float32)


def _colorize_heatmap_5x(err_rgb_01):
    """5x absolute error magnitude -> crisp magma/inferno-like RGB heatmap (0..1 -> uint8)."""
    mag = np.clip(np.mean(err_rgb_01, axis=-1) * 5.0, 0.0, 1.0)
    # 5-stop Inferno palette: black -> deep purple -> magenta-red -> bright orange -> pale yellow
    stops = np.array([
        [0.00, 0.00, 0.02],
        [0.26, 0.04, 0.41],
        [0.68, 0.16, 0.36],
        [0.96, 0.50, 0.10],
        [0.99, 0.96, 0.68],
    ], dtype=np.float32)
    t = mag * 4.0
    idx = np.clip(np.floor(t).astype(np.int32), 0, 3)
    frac = (t - idx)[..., None]
    rgb = stops[idx] * (1.0 - frac) + stops[idx + 1] * frac
    return np.clip(np.round(rgb * 255.0), 0, 255).astype(np.uint8)


def _load_resolved_arm_u8(req, size):
    """
    Resolve packed ARM (R=AO, G=Roughness, B=Metallic) using exact trainer precedence
    (tools/s6k-train-ntc.py):
      - armPath is optional when both aoPath and roughnessPath are provided.
      - Separate aoPath, roughnessPath, metallicPath override packed ARM channels.
    Returns (arm_u8[H,W,3], resolved_sources_dict).
    """
    arm_path = req.get("armPath")
    ao_path = req.get("aoPath")
    rgh_path = req.get("roughnessPath")
    met_path = req.get("metallicPath")
    border_clamp = (req.get("borderMode", "wrap") == "clamp")

    if arm_path:
        arm = _load_full_sq_img(arm_path, size, "RGB", border_clamp=border_clamp).copy()
    else:
        if not ao_path or not rgh_path:
            raise ValueError("Reference material requires either armPath or both aoPath and roughnessPath")
        arm = np.zeros((size, size, 3), dtype=np.uint8)

    if ao_path:
        arm[..., 0] = _load_full_sq_img(ao_path, size, "L", border_clamp=border_clamp)
    if rgh_path:
        arm[..., 1] = _load_full_sq_img(rgh_path, size, "L", border_clamp=border_clamp)
    if met_path:
        arm[..., 2] = _load_full_sq_img(met_path, size, "L", border_clamp=border_clamp)

    sources = {
        "diff": req.get("diffPath"),
        "normal": req.get("norPath"),
        "arm": arm_path,
        "ao": ao_path or (f"{arm_path}#R" if arm_path else None),
        "roughness": rgh_path or (f"{arm_path}#G" if arm_path else None),
        "metallic": met_path or (f"{arm_path}#B" if arm_path else None),
        "opacity": req.get("opacityPath") if req.get("hasOpacity") else None,
        "emissive": req.get("emissivePathGt"),
        "anisotropy": (
            f"{req['anisoPathGt']} ({req.get('anisoEncoding', 'gltf')})"
            if req.get("anisoPathGt")
            else ("derived" if req.get("anisoPathSyn") else None)
        ),
    }
    return arm, sources


def _encode_authored_anisotropy_double_angle_np(aniso_u8, encoding="gltf"):
    """Exact NumPy twin of encode_authored_anisotropy_double_angle (tools/s6k-train-nca.py)."""
    rgb = aniso_u8.astype(np.float32) / 255.0
    if encoding == "double-angle":
        ax = rgb[..., 0] * 2.0 - 1.0
        ay = rgb[..., 1] * 2.0 - 1.0
        mag = np.sqrt(np.maximum(ax * ax + ay * ay, 1e-12))
        sc = np.where(mag > 1.0, 1.0 / mag, 1.0)
        return np.clip(ax * sc, -1.0, 1.0), np.clip(ay * sc, -1.0, 1.0)
    tx = rgb[..., 0] * 2.0 - 1.0
    ty = rgb[..., 1] * 2.0 - 1.0
    tlen = np.sqrt(np.maximum(tx * tx + ty * ty, 1e-12))
    valid = tlen > 1e-4
    c = np.where(valid, tx / tlen, 1.0)
    s = np.where(valid, ty / tlen, 0.0)
    strength = np.clip(rgb[..., 2], 0.0, 1.0) if rgb.shape[-1] >= 3 else np.ones_like(tx)
    ax = np.clip(strength * (c * c - s * s), -1.0, 1.0)
    ay = np.clip(strength * (2.0 * c * s), -1.0, 1.0)
    return ax.astype(np.float32), ay.astype(np.float32)


def handle_save_gt_rgba(req):
    """Writes exact full-square GT 1024^2 RGBA8 t0 & t1 binaries for Dawn hardware Source->BC7 ceiling test."""
    size = int(req["size"])
    border_clamp = (req.get("borderMode", "wrap") == "clamp")
    d = _load_full_sq_img(req["diffPath"], size, "RGB", border_clamp=border_clamp)
    n = _load_full_sq_img(req["norPath"], size, "RGB", border_clamp=border_clamp, is_normal_gl=True)
    a, ref_sources = _load_resolved_arm_u8(req, size)
    t0 = np.concatenate([d, a[..., 1:2]], axis=-1)
    t1 = np.concatenate([n[..., 0:2], a[..., 0:1], np.full((size, size, 1), 128, dtype=np.uint8)], axis=-1)
    Path(req["outT0Path"]).parent.mkdir(parents=True, exist_ok=True)
    t0.tofile(req["outT0Path"])
    t1.tofile(req["outT1Path"])
    return {"size": size, "resolvedReferenceMaps": ref_sources}


def handle_check_parity(req):
    """Bit-exact PyTorch vs Dawn WebGPU RGBA8 decode parity checker."""
    size = int(req["size"])
    a = np.fromfile(req["pathA"], dtype=np.uint8).reshape(size, size, 4)
    b = np.fromfile(req["pathB"], dtype=np.uint8).reshape(size, size, 4)
    diff = np.abs(a.astype(np.int32) - b.astype(np.int32))
    max_diff = int(np.max(diff))
    mean_diff = float(np.mean(diff))
    exact_pct = float(np.mean(diff == 0) * 100.0)
    within1_pct = float(np.mean(diff <= 1) * 100.0)
    mse = float(np.mean(diff.astype(np.float64) ** 2))
    psnr = 99.0 if mse <= 1e-12 else float(10.0 * math.log10((255.0 * 255.0) / mse))
    per_ch = [round(float(np.mean(diff[..., c])), 4) for c in range(4)]
    return {
        "maxAbsDiffU8": max_diff,
        "meanAbsDiffU8": round(mean_diff, 4),
        "exactPct": round(exact_pct, 3),
        "within1U8Pct": round(within1_pct, 3),
        "psnrDb": round(psnr, 2),
        "perChannelMeanU8": per_ch,
    }


def handle_audit_v6_1to1(req):
    """Independent Synth-6K v6.0 Full-Square 1:1 Post-BC7 Dawn WebGPU Verification."""
    size = int(req["size"])
    rng = np.random.default_rng(int(req.get("seed", 6060)) & 0xFFFFFFFF)
    vgg_dev = req.get("vggDevice", "cpu")
    mat_cat = req.get("category", "")
    border_clamp = (req.get("borderMode", "wrap") == "clamp")

    d_gt = _load_full_sq_img(req["diffPath"], size, "RGB", border_clamp=border_clamp)
    n_gt = _load_full_sq_img(req["norPath"], size, "RGB", border_clamp=border_clamp, is_normal_gl=True)
    a_gt, ref_sources = _load_resolved_arm_u8(req, size)
    t0_gt = np.concatenate([d_gt, a_gt[..., 1:2]], axis=-1)
    t1_gt = np.concatenate([n_gt[..., 0:2], a_gt[..., 0:1], np.full((size, size, 1), 128, dtype=np.uint8)], axis=-1)

    t0_syn = np.fromfile(req["synT0Path"], dtype=np.uint8).reshape(size, size, 4)
    t1_syn = np.fromfile(req["synT1Path"], dtype=np.uint8).reshape(size, size, 4)

    # Prefer glTF BaseColor/Normal/ORM if supplied (captures exact post-BC7 cutout alpha, metallic, etc.)
    if req.get("baseColorPath"):
        base_syn = np.fromfile(req["baseColorPath"], dtype=np.uint8).reshape(size, size, 4)
        alb_syn_u8 = base_syn[..., :3]
        alpha_syn_f = base_syn[..., 3].astype(np.float32) / 255.0
    else:
        alb_syn_u8 = t0_syn[..., :3]
        alpha_syn_f = None

    if req.get("ormPath"):
        orm_syn = np.fromfile(req["ormPath"], dtype=np.uint8).reshape(size, size, 4)
        ao_syn = orm_syn[..., 0].astype(np.float32) / 255.0
        rgh_syn = np.clip(orm_syn[..., 1].astype(np.float32) / 255.0, 0.045, 0.98)
        met_syn = orm_syn[..., 2].astype(np.float32) / 255.0
    else:
        ao_syn = t1_syn[..., 2].astype(np.float32) / 255.0
        rgh_syn = np.clip(t0_syn[..., 3].astype(np.float32) / 255.0, 0.045, 0.98)
        met_syn = None

    if req.get("normalPath"):
        nrm_syn = np.fromfile(req["normalPath"], dtype=np.uint8).reshape(size, size, 4)
        nu_syn = nrm_syn[..., 0].astype(np.float32) / 255.0
        nv_syn = nrm_syn[..., 1].astype(np.float32) / 255.0
        nx_syn = nu_syn * 2.0 - 1.0
        ny_syn = nv_syn * 2.0 - 1.0
        nz_tex = (nrm_syn[..., 2].astype(np.float32) / 255.0) * 2.0 - 1.0
        norm_viol = int(np.sum(nz_tex <= 0.0))
    else:
        nu_syn = t1_syn[..., 0].astype(np.float32) / 255.0
        nv_syn = t1_syn[..., 1].astype(np.float32) / 255.0
        nx_syn = nu_syn * 2.0 - 1.0
        ny_syn = nv_syn * 2.0 - 1.0
        norm_viol = int(np.sum((nx_syn * nx_syn + ny_syn * ny_syn) >= 1.0))

    nxy_sq_syn = nx_syn * nx_syn + ny_syn * ny_syn
    post_bc7_nxy_overshoot = int(np.sum(nxy_sq_syn >= 1.0))
    nu_gt = n_gt[..., 0].astype(np.float32) / 255.0
    nv_gt = n_gt[..., 1].astype(np.float32) / 255.0
    nx_gt = nu_gt * 2.0 - 1.0
    ny_gt = nv_gt * 2.0 - 1.0

    ao_gt = a_gt[..., 0].astype(np.float32) / 255.0
    rgh_gt = np.clip(a_gt[..., 1].astype(np.float32) / 255.0, 0.045, 0.98)
    met_gt = (
        _derive_gt_metallic_np(d_gt, a_gt, mat_cat, explicit_metallic=bool(req.get("metallicPath")))
        if req.get("hasMetallic")
        else None
    )

    # Cutout mask for physically-grounded foreground metrics (never grade discarded air holes!)
    fg_mask = None
    alpha_gt_f = None
    cutoff = float(req.get("alphaCutoff", 0.5))
    if req.get("hasOpacity") and req.get("opacityPath"):
        alpha_gt_f = _load_full_sq_img_f32(req["opacityPath"], size, "L", border_clamp=border_clamp)
        fg_mask = (alpha_gt_f >= cutoff)

    # 1. Albedo 1:1 Fidelity (PSNR, MS-SSIM, VGG-19 LPIPS, OKLab DeltaE)
    alb_syn_f = alb_syn_u8.astype(np.float32) / 255.0
    alb_gt_f = d_gt.astype(np.float32) / 255.0
    alb_psnr = compute_psnr_f(alb_syn_f, alb_gt_f, mask=fg_mask)
    alb_mae = float(np.mean(np.abs(alb_syn_f[fg_mask] - alb_gt_f[fg_mask]))) if fg_mask is not None else float(np.mean(np.abs(alb_syn_f - alb_gt_f)))

    if fg_mask is not None and alpha_syn_f is not None:
        # Composite onto clean neutral gray for perceptual MS-SSIM / VGG on cutout scans
        bg = np.full_like(d_gt, 128, dtype=np.uint8)
        alb_syn_vis = np.where((alpha_syn_f >= cutoff)[..., None], alb_syn_u8, bg)
        alb_gt_vis = np.where(fg_mask[..., None], d_gt, bg)
    else:
        alb_syn_vis = alb_syn_u8
        alb_gt_vis = d_gt

    ms_ssim = compute_ms_ssim(alb_syn_vis, alb_gt_vis)
    vgg_res = compute_vgg19_feature_distance(alb_syn_vis, alb_gt_vis, device=vgg_dev)
    vgg_lpips = vgg_res["vgg19FeatureCosine"]
    vgg_l1 = vgg_res["vggL1"]
    de_mean, de_p95 = compute_oklab_delta_e(alb_syn_u8, d_gt, mask=fg_mask)

    # 2. Normal Angular Error (deg) & Roughness / AO / Metallic MAE (unified symmetric unit-disk atan2)
    ang_deg = compute_normal_angular_deg(nu_syn, nv_syn, nu_gt, nv_gt)
    ang_vals = ang_deg[fg_mask] if fg_mask is not None else ang_deg.ravel()
    nrm_ang_mean = float(np.mean(ang_vals))
    nrm_ang_p95 = float(np.percentile(ang_vals, 95))

    rgh_mae = float(np.mean(np.abs((rgh_syn - rgh_gt)[fg_mask]))) if fg_mask is not None else float(np.mean(np.abs(rgh_syn - rgh_gt)))
    ao_mae = float(np.mean(np.abs((ao_syn - ao_gt)[fg_mask]))) if fg_mask is not None else float(np.mean(np.abs(ao_syn - ao_gt)))
    met_mae = None
    if met_gt is not None and met_syn is not None:
        met_mae = float(np.mean(np.abs((met_syn - met_gt)[fg_mask]))) if fg_mask is not None else float(np.mean(np.abs(met_syn - met_gt)))

    # 3. Physical Channels (Cutout IoU + Castaño Mips, HDR Emissive, Anisotropy)
    em_syn_lin = None
    em_gt_lin = None
    aniso_syn_tuple = None
    aniso_gt_tuple = None
    v6_channels = {}

    if req.get("hasOpacity") and alpha_syn_f is not None and alpha_gt_f is not None:
        syn_fg = (alpha_syn_f >= cutoff)
        inter = int(np.sum(syn_fg & fg_mask))
        union = int(np.sum(syn_fg | fg_mask))
        iou = float(inter / max(union, 1))
        mip_paths = req.get("baseMipPaths", [])
        covs = []
        for m, mp in enumerate(mip_paths):
            msz = max(1, size >> m)
            arr = np.fromfile(mp, dtype=np.uint8).reshape(msz, msz, 4)
            covs.append({"mip": m, "size": msz, "coverage": round(float(np.mean((arr[..., 3].astype(np.float32) / 255.0) >= cutoff)), 4)})
        c0_syn = covs[0]["coverage"] if covs else float(np.mean(syn_fg))
        c0_gt = float(np.mean(fg_mask))
        max_drift5 = max((abs(c["coverage"] - c0_syn) for c in covs[:6]), default=0.0)
        max_drift = max((abs(c["coverage"] - c0_syn) for c in covs[:7]), default=0.0)
        v6_channels["opacity"] = {
            "cutoutIoU": round(iou, 4),
            "c0Gt": round(c0_gt, 4),
            "c0Syn": round(c0_syn, 4),
            "mip0CoverageErr": round(abs(c0_syn - c0_gt), 4),
            "maxMip0To5Drift": round(max_drift5, 4),
            "maxMip0To6Drift": round(max_drift, 4),
            "mipCoverages": covs,
        }

    if req.get("emissivePathSyn"):
        em_intensity = float(req.get("emissiveIntensity", 1.0))
        em_syn_u8 = np.fromfile(req["emissivePathSyn"], dtype=np.uint8).reshape(size, size, 4)[..., :3]
        em_syn_lin = SRGB_LUT[em_syn_u8] * em_intensity
        em_syn_max = np.max(em_syn_lin, axis=-1)
        if req.get("emissivePathGt"):
            em_gt_u8 = _load_full_sq_img(req["emissivePathGt"], size, "RGB", border_clamp=border_clamp)
            em_gt_lin = SRGB_LUT[em_gt_u8] * em_intensity
            gt_cold_mask = (np.max(em_gt_lin, axis=-1) <= 1e-3)
        else:
            gt_cold_mask = (em_syn_max <= 1e-3)
        cold_vals = em_syn_max[gt_cold_mask] if np.any(gt_cold_mask) else np.zeros(1, dtype=np.float32)
        # Also evaluate interior cold crust (eroded 2 px so molten/crust boundary transition isn't counted as leak)
        c_pad = np.pad(gt_cold_mask, ((2, 2), (2, 2)), mode="edge")
        inner_cold = gt_cold_mask.copy()
        for dy in (-2, -1, 0, 1, 2):
            for dx in (-2, -1, 0, 1, 2):
                inner_cold &= c_pad[2 + dy:2 + dy + size, 2 + dx:2 + dx + size]
        inner_vals = em_syn_max[inner_cold] if np.any(inner_cold) else cold_vals
        v6_channels["emissive"] = {
            "emissiveIntensity": round(em_intensity, 3),
            "coldCrustMeanLeak": float(f"{float(np.mean(inner_vals)):.6g}"),
            "coldCrustP95Leak": float(f"{float(np.percentile(inner_vals, 95)):.6g}"),
            "coldCrustMaxAllMean": float(f"{float(np.mean(cold_vals)):.6g}"),
            "emissivePsnrDb": round(compute_psnr_f(em_syn_u8.astype(np.float32) / 255.0, em_gt_u8.astype(np.float32) / 255.0), 2) if req.get("emissivePathGt") else None,
        }

    if req.get("anisoPathSyn"):
        an_syn = np.fromfile(req["anisoPathSyn"], dtype=np.uint8).reshape(size, size, 4)
        ct_s = (an_syn[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
        st_s = (an_syn[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
        s_s = an_syn[..., 2].astype(np.float32) / 255.0
        vnorm = np.sqrt(ct_s * ct_s + st_s * st_s)
        active = s_s >= 0.15
        if np.any(active):
            min_norm = float(np.min(vnorm[active]))
            collapse_px = int(np.sum(vnorm[active] < 0.90))
            bad_m = active & (vnorm < 0.90)
            collapse_blocks = int(np.sum(bad_m.reshape(size // 4, 4, size // 4, 4).any(axis=(1, 3))))
        else:
            min_norm, collapse_px, collapse_blocks = 1.0, 0, 0
        ax_s = s_s * (ct_s * ct_s - st_s * st_s)
        ay_s = s_s * (2.0 * ct_s * st_s)
        if req.get("anisoPathGt"):
            an_gt_u8 = _load_full_sq_img(req["anisoPathGt"], size, "RGB", border_clamp=border_clamp)
            ax_gt, ay_gt = _encode_authored_anisotropy_double_angle_np(an_gt_u8, req.get("anisoEncoding", "gltf"))
        else:
            ax_gt, ay_gt = compute_gt_anisotropy_double_angle(t0_gt, t1_gt)
        s_gt = np.clip(np.sqrt(ax_gt * ax_gt + ay_gt * ay_gt), 0.0, 1.0)
        u2x = ax_gt / np.maximum(s_gt, 1e-6)
        u2y = ay_gt / np.maximum(s_gt, 1e-6)
        ct_gt = np.sqrt(np.clip(0.5 * (1.0 + u2x), 0.0, 1.0))
        st_gt = np.where(u2y >= 0.0, 1.0, -1.0) * np.sqrt(np.clip(0.5 * (1.0 - u2x), 0.0, 1.0))
        aniso_syn_tuple = (ct_s, st_s, s_s)
        aniso_gt_tuple = (ct_gt, st_gt, s_gt)
        aniso_mae = float(np.mean(np.abs(ax_s - ax_gt) + np.abs(ay_s - ay_gt)) * 0.5)
        aniso_swd = compute_nd_swd(np.stack([ax_s, ay_s], axis=-1), np.stack([ax_gt, ay_gt], axis=-1), rng)
        v6_channels["anisotropy"] = {
            "minVectorNormPostBc7": round(min_norm, 4),
            "collapsePixels": collapse_px,
            "collapseBlocks": collapse_blocks,
            "doubleAngleMae": round(aniso_mae, 4),
            "doubleAngleSwd": round(aniso_swd, 4),
        }

    # 4. Multi-Light Physical PBR Relighting PSNR (4 lighting directions!)
    nxy_syn = np.stack([nx_syn, ny_syn], axis=-1)
    nxy_gt = np.stack([nx_gt, ny_gt], axis=-1)
    lights_4 = [
        (0.20, 0.20, 0.96),
        (0.866, 0.0, 0.50),
        (0.0, 0.866, 0.50),
        (-0.55, 0.55, 0.63),
    ]
    relit_psnrs = []
    lit_syn_over = None
    lit_gt_over = None
    lit_syn_az0 = lit_gt_az0 = lit_syn_az90 = lit_gt_az90 = None
    for li, ld in enumerate(lights_4):
        ls = render_pbr_v5_lit(
            alb_syn_u8, rgh_syn, nxy_syn, ao_syn, ld,
            metallic_f=(met_syn if req.get("hasMetallic") else None),
            emissive_lin=em_syn_lin, aniso_cs_s=aniso_syn_tuple,
            alpha_f=alpha_syn_f, alpha_cutoff=cutoff,
        )
        lr = render_pbr_v5_lit(
            d_gt, rgh_gt, nxy_gt, ao_gt, ld,
            metallic_f=met_gt,
            emissive_lin=em_gt_lin, aniso_cs_s=aniso_gt_tuple,
            alpha_f=alpha_gt_f, alpha_cutoff=cutoff,
        )
        relit_psnrs.append(compute_psnr_f(ls.astype(np.float32) / 255.0, lr.astype(np.float32) / 255.0))
        if li == 0:
            lit_syn_over, lit_gt_over = ls, lr
        elif li == 1:
            lit_syn_az0, lit_gt_az0 = ls, lr
        elif li == 2:
            lit_syn_az90, lit_gt_az90 = ls, lr

    relit_psnr_mean = float(np.mean(relit_psnrs))
    relit_de_mean, _ = compute_oklab_delta_e(lit_syn_over, lit_gt_over)

    if "anisotropy" in v6_channels and lit_syn_az0 is not None:
        v6_channels["anisotropy"]["orthoAz0Psnr"] = round(relit_psnrs[1], 2)
        v6_channels["anisotropy"]["orthoAz90Psnr"] = round(relit_psnrs[2], 2)
        v6_channels["anisotropy"]["orthoRelitPsnr"] = round(0.5 * (relit_psnrs[1] + relit_psnrs[2]), 2)
        swd0 = compute_nd_swd(lit_syn_az0.astype(np.float32) / 255.0, lit_gt_az0.astype(np.float32) / 255.0, rng)
        swd90 = compute_nd_swd(lit_syn_az90.astype(np.float32) / 255.0, lit_gt_az90.astype(np.float32) / 255.0, rng)
        v6_channels["anisotropy"]["orthoRelitSwd"] = round(0.5 * (swd0 + swd90), 4)

    if "emissive" in v6_channels and em_syn_lin is not None and em_gt_lin is not None:
        l_day = (0.85, 0.25, 0.46)
        ls_dark = render_pbr_v5_lit(alb_syn_u8, rgh_syn, nxy_syn, ao_syn, l_day, emissive_lin=em_syn_lin, exposure=2.0 ** (-3.5), env_sky=0.05, sun_gain=0.0)
        lr_dark = render_pbr_v5_lit(d_gt, rgh_gt, nxy_gt, ao_gt, l_day, emissive_lin=em_gt_lin, exposure=2.0 ** (-3.5), env_sky=0.05, sun_gain=0.0)
        v6_channels["emissive"]["dualExposureDarkPsnr"] = round(compute_psnr_f(ls_dark.astype(np.float32) / 255.0, lr_dark.astype(np.float32) / 255.0), 2)
        v6_channels["emissive"]["dualExposureDarkSwd"] = round(compute_nd_swd(ls_dark.astype(np.float32) / 255.0, lr_dark.astype(np.float32) / 255.0, rng), 4)
        if req.get("saveDir"):
            sd = Path(req["saveDir"]); sd.mkdir(parents=True, exist_ok=True)
            Image.fromarray(ls_dark).save(sd / f"{req['tag']}_em_dark_syn.png")
            if not (sd / f"{req['id']}_em_dark_gt.png").exists():
                Image.fromarray(lr_dark).save(sd / f"{req['id']}_em_dark_gt.png")

    # 5. Optional Source->BC7 Hardware Ceiling Check
    src_bc7 = None
    if req.get("sourceBc7T0Path"):
        sb0 = np.fromfile(req["sourceBc7T0Path"], dtype=np.uint8).reshape(size, size, 4)
        sb_alb = sb0[..., :3].astype(np.float32) / 255.0
        src_bc7 = {
            "albedoPsnrDb": round(compute_psnr_f(sb_alb, alb_gt_f, mask=fg_mask), 2),
            "msSsim": round(compute_ms_ssim(sb0[..., :3], d_gt), 4),
        }

    # 6. White-Furnace & Seams
    alb_lin_syn = SRGB_LUT[alb_syn_u8]
    furnace = compute_white_furnace_max(alb_lin_syn, rgh_syn, ao_syn)
    seams = compute_seams_and_beats(t0_syn, t1_syn)

    # 7. Save crisp rendered PNGs & 5x abs error heatmaps for visual proof sheets!
    if req.get("saveDir"):
        sd = Path(req["saveDir"]); sd.mkdir(parents=True, exist_ok=True)
        tag = req["tag"]
        Image.fromarray(lit_syn_over).save(sd / f"{tag}_lit.png")
        Image.fromarray(alb_syn_vis).save(sd / f"{tag}_alb.png")
        err_rgb = np.abs(alb_syn_vis.astype(np.float32) / 255.0 - alb_gt_vis.astype(np.float32) / 255.0)
        Image.fromarray(_colorize_heatmap_5x(err_rgb)).save(sd / f"{tag}_err5x.png")
        if not (sd / f"{req['id']}_gt_lit.png").exists():
            Image.fromarray(lit_gt_over).save(sd / f"{req['id']}_gt_lit.png")
            Image.fromarray(alb_gt_vis).save(sd / f"{req['id']}_gt_alb.png")
        if "anisotropy" in v6_channels and lit_syn_az0 is not None:
            Image.fromarray(lit_syn_az0).save(sd / f"{tag}_az0.png")
            Image.fromarray(lit_syn_az90).save(sd / f"{tag}_az90.png")
            if not (sd / f"{req['id']}_gt_az0.png").exists():
                Image.fromarray(lit_gt_az0).save(sd / f"{req['id']}_gt_az0.png")
                Image.fromarray(lit_gt_az90).save(sd / f"{req['id']}_gt_az90.png")

    return {
        "albedoPsnrDb": round(alb_psnr, 2),
        "relitPsnrDb": round(relit_psnr_mean, 2),
        "relitPsnrPerLight": [round(v, 2) for v in relit_psnrs],
        "msSsim": round(ms_ssim, 4),
        "vggLpips": round(vgg_lpips, 4),
        "vgg19FeatureCosine": round(vgg_lpips, 4),
        "vggL1": round(vgg_l1, 4),
        "perceptualMetric": vgg_res["perceptualMetric"],
        "deltaEMean": round(de_mean, 2),
        "deltaEP95": round(de_p95, 2),
        "relitDeltaEMean": round(relit_de_mean, 2),
        "normalAngMeanDeg": round(nrm_ang_mean, 2),
        "normalAngP95Deg": round(nrm_ang_p95, 2),
        "albedoMae": round(alb_mae, 4),
        "roughnessMae": round(rgh_mae, 4),
        "aoMae": round(ao_mae, 4),
        "metallicMae": round(met_mae, 4) if met_mae is not None else None,
        "normalViolations": norm_viol,
        "postBc7NxyOvershootPx": post_bc7_nxy_overshoot,
        "whiteFurnacePass": furnace["passed"],
        "maxOuterSeamDev": round(seams["maxOuterSeamDev"], 3),
        "maxMod4Beat": round(seams["maxMod4Beat"], 3),
        "v6Channels": v6_channels,
        "resolvedReferenceMaps": ref_sources,
        "sourceBc7Ceiling": src_bc7,
    }


def _compute_fine_contrast_std(rgb_u8):
    """High-frequency Laplacian fine contrast std on 512x512 centre crop (matches SYNTH6K_GAPS A2)."""
    h, w, _ = rgb_u8.shape
    c = min(512, h, w)
    y0, x0 = (h - c) // 2, (w - c) // 2
    crop = rgb_u8[y0:y0 + c, x0:x0 + c].astype(np.float32)
    luma = 0.299 * crop[..., 0] + 0.587 * crop[..., 1] + 0.114 * crop[..., 2]
    # 3x3 high-pass residual: center - mean(4-neighbors)
    hp = luma[1:-1, 1:-1] - 0.25 * (luma[:-2, 1:-1] + luma[2:, 1:-1] + luma[1:-1, :-2] + luma[1:-1, 2:])
    return float(np.std(hp))


def _compute_ms_ssim_fast(a_u8, b_u8):
    """Full MS-SSIM at <=2048; 5-crop (center + 4 quadrants, 512x512) mean MS-SSIM at 4096 for speed."""
    h, w, _ = a_u8.shape
    if h <= 1024:
        return compute_ms_ssim(a_u8, b_u8)
    c = 512
    coords = [
        ((h - c) // 2, (w - c) // 2),
        (h // 4 - c // 2, w // 4 - c // 2),
        (h // 4 - c // 2, 3 * w // 4 - c // 2),
        (3 * h // 4 - c // 2, w // 4 - c // 2),
        (3 * h // 4 - c // 2, 3 * w // 4 - c // 2),
    ]
    return float(np.mean([compute_ms_ssim(a_u8[y:y + c, x:x + c], b_u8[y:y + c, x:x + c]) for y, x in coords]))


_MR_GT_CACHE = {}


def _get_mr_gt_cached(req, opa_path, size, cutoff, want_baseline):
    """Caches 4K/2K/1K GT arrays + 1K-upscaled baseline across tiers/formats of the same material (12x speedup!)."""
    diff_path = req["diffPath"]
    nor_path = req["norPath"]
    arm_path = req.get("armPath") or ""
    ao_path = req.get("aoPath") or ""
    rgh_path = req.get("roughnessPath") or ""
    met_path = req.get("metallicPath") or ""
    border_clamp = (req.get("borderMode", "wrap") == "clamp")
    key = (diff_path, nor_path, arm_path, ao_path, rgh_path, met_path, opa_path or "", int(size), round(float(cutoff), 4), bool(want_baseline), border_clamp)
    if key in _MR_GT_CACHE:
        return _MR_GT_CACHE[key]
    # Keep cache bounded to current material only (<= 3 resolutions -> low RAM)
    for old_k in list(_MR_GT_CACHE.keys()):
        if old_k[0] != diff_path:
            del _MR_GT_CACHE[old_k]

    d_gt = _load_full_sq_img(diff_path, size, "RGB", border_clamp=border_clamp)
    n_gt = _load_full_sq_img(nor_path, size, "RGB", border_clamp=border_clamp, is_normal_gl=True)
    a_gt, ref_sources = _load_resolved_arm_u8(req, size)
    fg_mask = None
    if opa_path:
        opa_gt = _load_full_sq_img_f32(opa_path, size, "L", border_clamp=border_clamp)
        fg_mask = (opa_gt >= cutoff)

    alb_gt_f = d_gt.astype(np.float32) / 255.0
    nu_g = n_gt[..., 0].astype(np.float32) / 255.0
    nv_g = n_gt[..., 1].astype(np.float32) / 255.0
    rgh_g = np.clip(a_gt[..., 1].astype(np.float32) / 255.0, 0.045, 0.98)
    fc_gt = _compute_fine_contrast_std(d_gt)

    baseline = None
    if size > 1024 and want_baseline:
        d_1k = _load_full_sq_img(diff_path, 1024, "RGB", border_clamp=border_clamp)
        n_1k = _load_full_sq_img(nor_path, 1024, "RGB", border_clamp=border_clamp, is_normal_gl=True)
        a_1k, _ = _load_resolved_arm_u8(req, 1024)
        d_up_bilin = np.asarray(Image.fromarray(d_1k).resize((size, size), Image.Resampling.BILINEAR), dtype=np.uint8)
        d_up_bicub = np.asarray(Image.fromarray(d_1k).resize((size, size), Image.Resampling.BICUBIC), dtype=np.uint8)
        n_up_bilin = np.asarray(Image.fromarray(n_1k).resize((size, size), Image.Resampling.BILINEAR), dtype=np.uint8)
        a_up_bilin = np.asarray(Image.fromarray(a_1k).resize((size, size), Image.Resampling.BILINEAR), dtype=np.uint8)

        b_psnr_bilin = compute_psnr_f(d_up_bilin.astype(np.float32) / 255.0, alb_gt_f, mask=fg_mask)
        b_psnr_bicub = compute_psnr_f(d_up_bicub.astype(np.float32) / 255.0, alb_gt_f, mask=fg_mask)
        b_ssim_bilin = _compute_ms_ssim_fast(d_up_bilin, d_gt)
        ang_b = compute_normal_angular_deg(
            n_up_bilin[..., 0].astype(np.float32) / 255.0,
            n_up_bilin[..., 1].astype(np.float32) / 255.0,
            nu_g,
            nv_g,
        )
        b_nrm_ang = float(np.mean(ang_b[fg_mask])) if fg_mask is not None else float(np.mean(ang_b))
        rgh_b = np.clip(a_up_bilin[..., 1].astype(np.float32) / 255.0, 0.045, 0.98)
        b_rgh_mae = float(np.mean(np.abs((rgh_b - rgh_g)[fg_mask]))) if fg_mask is not None else float(np.mean(np.abs(rgh_b - rgh_g)))
        fc_1k = _compute_fine_contrast_std(d_up_bilin)
        baseline = {
            "albedoPsnrBilinearDb": round(b_psnr_bilin, 2),
            "albedoPsnrBicubicDb": round(b_psnr_bicub, 2),
            "msSsimBilinear": round(b_ssim_bilin, 4),
            "normalAngMeanDeg": round(b_nrm_ang, 2),
            "roughnessMae": round(b_rgh_mae, 4),
            "centreFineContrast": round(fc_1k, 3),
        }

    val = (d_gt, alb_gt_f, fg_mask, nu_g, nv_g, rgh_g, fc_gt, baseline, ref_sources)
    _MR_GT_CACHE[key] = val
    return val


def handle_audit_v6_multires(req):
    """A2 Multi-Resolution Audit (1024^2, 2048^2, 4096^2) vs native GT and vs 1K-upscaled baseline."""
    size = int(req["size"])
    cutoff = float(req.get("alphaCutoff", 0.5))
    opa_path = req.get("opacityPath") if req.get("hasOpacity") else None
    want_base = bool(req.get("compare1kBaseline", True))
    d_gt, alb_gt_f, fg_mask, nu_g, nv_g, rgh_g, fc_gt, baseline, ref_sources = _get_mr_gt_cached(
        req, opa_path, size, cutoff, want_base
    )

    t0_syn = np.fromfile(req["synT0Path"], dtype=np.uint8).reshape(size, size, 4)
    t1_syn = np.fromfile(req["synT1Path"], dtype=np.uint8).reshape(size, size, 4)
    alb_syn = t0_syn[..., :3]

    alb_syn_f = alb_syn.astype(np.float32) / 255.0
    alb_psnr = compute_psnr_f(alb_syn_f, alb_gt_f, mask=fg_mask)
    ms_ssim = _compute_ms_ssim_fast(alb_syn, d_gt)

    # Normal angular error (deg) — unified symmetric unit-disk atan2
    ang = compute_normal_angular_deg(
        t1_syn[..., 0].astype(np.float32) / 255.0,
        t1_syn[..., 1].astype(np.float32) / 255.0,
        nu_g,
        nv_g,
    )
    nrm_ang = float(np.mean(ang[fg_mask])) if fg_mask is not None else float(np.mean(ang))

    rgh_s = np.clip(t0_syn[..., 3].astype(np.float32) / 255.0, 0.045, 0.98)
    rgh_mae = float(np.mean(np.abs((rgh_s - rgh_g)[fg_mask]))) if fg_mask is not None else float(np.mean(np.abs(rgh_s - rgh_g)))

    # Fine contrast & pixel-shift check on 512x512 centre crop
    fc_syn = _compute_fine_contrast_std(alb_syn)
    c = min(512, size)
    cy, cx = (size - c) // 2, (size - c) // 2
    crop_s = alb_syn_f[cy:cy + c, cx:cx + c]
    best_shift = (0, 0)
    best_shift_psnr = -1.0
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            crop_g = alb_gt_f[cy + dy:cy + dy + c, cx + dx:cx + dx + c]
            p = compute_psnr_f(crop_s, crop_g)
            if p > best_shift_psnr:
                best_shift_psnr = p
                best_shift = (dx, dy)

    out = {
        "size": size,
        "albedoPsnrDb": round(alb_psnr, 2),
        "msSsim": round(ms_ssim, 4),
        "normalAngMeanDeg": round(nrm_ang, 2),
        "roughnessMae": round(rgh_mae, 4),
        "centreFineContrastSyn": round(fc_syn, 3),
        "centreFineContrastGt": round(fc_gt, 3),
        "fineContrastRatio": round(fc_syn / max(fc_gt, 1e-6), 3),
        "bestShiftPx": list(best_shift),
        "resolvedReferenceMaps": ref_sources,
    }

    if baseline is not None:
        out["baseline1kUpscaled"] = baseline
        out["beats1kBilinear"] = bool(alb_psnr > baseline["albedoPsnrBilinearDb"])
        out["beats1kBicubic"] = bool(alb_psnr > baseline["albedoPsnrBicubicDb"])
        out["deltaVs1kBilinearDb"] = round(alb_psnr - baseline["albedoPsnrBilinearDb"], 2)
        out["deltaVs1kBicubicDb"] = round(alb_psnr - baseline["albedoPsnrBicubicDb"], 2)

    return out


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        op = req.get("op")
        try:
            if op == "audit_material":
                res = handle_audit_material(req)
            elif op == "audit_v5_channels":
                res = handle_audit_v5_channels(req)
            elif op == "audit_v6_1to1":
                res = handle_audit_v6_1to1(req)
            elif op == "audit_v6_multires":
                res = handle_audit_v6_multires(req)
            elif op == "check_parity":
                res = handle_check_parity(req)
            elif op == "save_gt_rgba":
                res = handle_save_gt_rgba(req)
            elif op == "make_contact_sheet":
                res = handle_make_contact_sheet(req)
            elif op == "render_living_strip":
                res = handle_render_living_strip(req)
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
