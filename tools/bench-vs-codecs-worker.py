#!/usr/bin/env python3
"""
Synth-6K A3 Head-to-Head Codec Benchmark Worker (tools/bench-vs-codecs-worker.py)
Encodes, decodes, times, and scores AVIF (Pillow 13 libavif/aom/dav1d) and KTX2 / Basis Universal
(ETC1S + BasisLZ and UASTC + Zstd via native `basisu`) against Synth-6K v6.0 at 1024x1024!
Zero shortcuts: includes ALL active channels per material (diff + nor + arm + optional opacity/emit/aniso)
and evaluates both raw uploaded quality AND post-BC7 GPU quality on identical metrics.
Supports clean separation of Phase 1 (CPU encode/decode) and Phase 3 (CUDA/CPU VGG-19 & metric scoring)
so Dawn WebGPU timing in Phase 2 has zero CUDA<->Vulkan WDDM context-switch noise.
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path
import numpy as np
from PIL import Image

# Reuse exact metric functions from verify-s6k-worker.py so numbers are 100% consistent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import importlib.util
_VW_PATH = Path(__file__).resolve().parent / "verify-s6k-worker.py"
_vw_spec = importlib.util.spec_from_file_location("verify_s6k_worker", str(_VW_PATH))
vw = importlib.util.module_from_spec(_vw_spec)
_vw_spec.loader.exec_module(vw)

_GT_CACHE = {}


def load_gt_maps(req):
    key = (
        int(req["size"]),
        req["diffPath"],
        req["norPath"],
        req["armPath"],
        req.get("opacityPath"),
        req.get("emissivePath"),
        bool(req.get("hasAniso")),
    )
    if key in _GT_CACHE:
        return _GT_CACHE[key]
    size = int(req["size"])
    d = vw._load_full_sq_img(req["diffPath"], size, "RGB")
    n = vw._load_full_sq_img(req["norPath"], size, "RGB")
    a = vw._load_full_sq_img(req["armPath"], size, "RGB")
    opa = vw._load_full_sq_img(req["opacityPath"], size, "L") if req.get("opacityPath") else None
    emi = vw._load_full_sq_img(req["emissivePath"], size, "RGB") if req.get("emissivePath") else None
    aniso_rgb = None
    if req.get("hasAniso"):
        t0 = np.concatenate([d, a[..., 1:2]], axis=-1)
        t1 = np.concatenate([n[..., 0:2], a[..., 0:1], np.full((size, size, 1), 128, dtype=np.uint8)], axis=-1)
        ax, ay = vw.compute_gt_anisotropy_double_angle(t0, t1)
        s = np.clip(np.sqrt(ax * ax + ay * ay), 0.0, 1.0)
        u2x = ax / np.maximum(s, 1e-6)
        u2y = ay / np.maximum(s, 1e-6)
        ct = np.sqrt(np.clip(0.5 * (1.0 + u2x), 0.0, 1.0))
        st = np.where(u2y >= 0.0, 1.0, -1.0) * np.sqrt(np.clip(0.5 * (1.0 - u2x), 0.0, 1.0))
        aniso_rgb = np.stack([
            np.clip(np.round((ct * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8),
            np.clip(np.round((st * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8),
            np.clip(np.round(s * 255.0), 0, 255).astype(np.uint8),
        ], axis=-1)
    # Keep cache bounded to 1 material (or small) to cap RAM
    if len(_GT_CACHE) > 12:
        _GT_CACHE.clear()
    _GT_CACHE[key] = (d, n, a, opa, emi, aniso_rgb)
    return _GT_CACHE[key]


def build_map_specs(d, n, a, opa, emi, aniso_rgb):
    """Standard glTF 2.0 map layout for fair comparison:
       - BaseColor (RGBA if opacity active else RGB)
       - Normal (RGB)
       - ARM (RGB: R=AO, G=Roughness, B=Metallic)
       - Optional Emissive (RGB)
       - Optional Anisotropy (RGB: cosT, sinT, strength)
       Note: Height/displacement is NOT charged to AVIF/KTX2 (giving AVIF/KTX2 a slight byte-budget advantage).
    """
    specs = []
    if opa is not None:
        specs.append(("base", np.concatenate([d, opa[..., None]], axis=-1), "RGBA", False, False))
    else:
        specs.append(("base", d, "RGB", False, False))
    specs.append(("nor", n, "RGB", True, False))
    specs.append(("arm", a, "RGB", False, True))
    if emi is not None:
        specs.append(("emi", emi, "RGB", False, False))
    if aniso_rgb is not None:
        specs.append(("aniso", aniso_rgb, "RGB", False, True))
    return specs


def encode_avif_set(specs, quality, out_dir, prefix):
    """Encodes all active PBR maps to .avif at shared quality using Pillow libavif."""
    total_bytes = 0
    paths = {}
    for name, arr, mode, _is_nrm, _is_lin in specs:
        p = Path(out_dir) / f"{prefix}_{name}.avif"
        im = Image.fromarray(arr, mode=mode)
        im.save(p, format="AVIF", quality=int(quality), speed=6)
        total_bytes += p.stat().st_size
        paths[name] = str(p)
    return total_bytes, paths


def binary_search_avif_budget(specs, budget_bytes, out_dir, prefix):
    """Finds highest AVIF quality in [1..98] whose total bytes across all active maps <= budget_bytes."""
    lo, hi = 1, 98
    best_q = 1
    best_bytes, best_paths = encode_avif_set(specs, 1, out_dir, f"{prefix}_lo")
    if best_bytes > budget_bytes:
        return best_q, best_bytes, best_paths
    while lo <= hi:
        mid = (lo + hi) // 2
        b, p = encode_avif_set(specs, mid, out_dir, f"{prefix}_q{mid}")
        if b <= budget_bytes:
            best_q, best_bytes, best_paths = mid, b, p
            lo = mid + 1
        else:
            hi = mid - 1
    win_set = set(best_paths.values())
    for fp in Path(out_dir).glob(f"{prefix}_*.avif"):
        if str(fp) not in win_set:
            try:
                fp.unlink()
            except Exception:
                pass
    return best_q, best_bytes, best_paths


def decode_and_time_avif(paths, iters=3):
    """Measures warm native libavif/dav1d CPU decode time across all active maps."""
    decoded = {}
    for name, p in paths.items():
        with Image.open(p) as im:
            im.load()
            decoded[name] = np.asarray(im)
    times = []
    for _ in range(iters):
        t0 = time.perf_counter()
        for name, p in paths.items():
            with Image.open(p) as im:
                im.load()
                _ = np.asarray(im)
        times.append((time.perf_counter() - t0) * 1000.0)
    times.sort()
    return decoded, float(times[len(times) // 2])


def pack_rgba_pair_from_maps(decoded, size):
    """Packs Synth-6K-equivalent t0 (Albedo RGB + Roughness) and t1 (Nx, Ny, AO, 128) RGBA8 for GPU BC7 encode."""
    base = decoded["base"]
    nor = decoded["nor"]
    arm = decoded["arm"]
    if base.ndim == 2:
        base = np.stack([base, base, base], axis=-1)
    t0 = np.concatenate([base[..., :3], arm[..., 1:2]], axis=-1).astype(np.uint8)
    t1 = np.concatenate([nor[..., 0:2], arm[..., 0:1], np.full((size, size, 1), 128, dtype=np.uint8)], axis=-1).astype(np.uint8)
    return t0, t1


def score_maps_vs_gt(alb_u8, nxy_u8, rgh_u8, d_gt, n_gt, a_gt, opa_gt, vgg_dev="cuda"):
    fg_mask = (opa_gt.astype(np.float32) / 255.0 >= 0.5) if opa_gt is not None else None
    alb_c = np.ascontiguousarray(alb_u8)
    d_c = np.ascontiguousarray(d_gt)
    alb_f = alb_c.astype(np.float32) / 255.0
    gt_f = d_c.astype(np.float32) / 255.0
    psnr = vw.compute_psnr_f(alb_f, gt_f, mask=fg_mask)
    ms_ssim = vw.compute_ms_ssim(alb_c, d_c)
    vgg_res = vw.compute_vgg19_feature_distance(alb_c, d_c, device=vgg_dev)
    vgg_lpips = vgg_res["vgg19FeatureCosine"]
    vgg_l1 = vgg_res["vggL1"]
    de_mean, _ = vw.compute_oklab_delta_e(alb_c, d_c, mask=fg_mask)

    nx_s = (nxy_u8[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_s = (nxy_u8[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_s = np.sqrt(np.maximum(1.0 - np.minimum(nx_s * nx_s + ny_s * ny_s, 0.99), 1e-4))
    ls = np.sqrt(nx_s * nx_s + ny_s * ny_s + nz_s * nz_s)
    nx_g = (n_gt[..., 0].astype(np.float32) / 255.0) * 2.0 - 1.0
    ny_g = (n_gt[..., 1].astype(np.float32) / 255.0) * 2.0 - 1.0
    nz_g = np.sqrt(np.maximum(1.0 - np.minimum(nx_g * nx_g + ny_g * ny_g, 0.99), 1e-4))
    lg = np.sqrt(nx_g * nx_g + ny_g * ny_g + nz_g * nz_g)
    ndot = np.clip((nx_s / ls) * (nx_g / lg) + (ny_s / ls) * (ny_g / lg) + (nz_s / ls) * (nz_g / lg), -1.0, 1.0)
    ang = np.degrees(np.arccos(ndot))
    nrm_deg = float(np.mean(ang[fg_mask])) if fg_mask is not None else float(np.mean(ang))

    rgh_s = np.clip(rgh_u8.astype(np.float32) / 255.0, 0.045, 0.98)
    rgh_g = np.clip(a_gt[..., 1].astype(np.float32) / 255.0, 0.045, 0.98)
    rgh_mae = float(np.mean(np.abs((rgh_s - rgh_g)[fg_mask]))) if fg_mask is not None else float(np.mean(np.abs(rgh_s - rgh_g)))

    return {
        "albedoPsnrDb": round(psnr, 2),
        "normalAngMeanDeg": round(nrm_deg, 2),
        "roughnessMae": round(rgh_mae, 4),
        "msSsim": round(ms_ssim, 4),
        "vggLpips": round(vgg_lpips, 4),
        "vgg19FeatureCosine": round(vgg_lpips, 4),
        "vggL1": round(vgg_l1, 4),
        "perceptualMetric": vgg_res["perceptualMetric"],
        "deltaEMean": round(de_mean, 2),
    }


def handle_prep_avif(req):
    """Phase 1 (CPU-only): encodes AVIF set (at target budget or fixed quality), measures warm libdav1d CPU decode,
       and saves raw RGBA8 t0/t1 pairs to workDir. Zero GPU/CUDA touched!"""
    size = int(req["size"])
    out_dir = Path(req["workDir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    d, n, a, opa, emi, aniso_rgb = load_gt_maps(req)
    specs = build_map_specs(d, n, a, opa, emi, aniso_rgb)

    if req.get("fixedQuality") is not None:
        q = int(req["fixedQuality"])
        total_bytes, paths = encode_avif_set(specs, q, out_dir, req["tag"])
    else:
        q, total_bytes, paths = binary_search_avif_budget(specs, int(req["budgetBytes"]), out_dir, req["tag"])

    decoded, decode_ms = decode_and_time_avif(paths, iters=3)
    t0, t1 = pack_rgba_pair_from_maps(decoded, size)
    raw_t0_path = str(out_dir / f"{req['tag']}_raw_t0.raw")
    raw_t1_path = str(out_dir / f"{req['tag']}_raw_t1.raw")
    t0.tofile(raw_t0_path)
    t1.tofile(raw_t1_path)

    return {
        "quality": q,
        "totalBytes": total_bytes,
        "mapCount": len(specs),
        "cpuDecodeMs": round(decode_ms, 2),
        "rawT0Path": raw_t0_path,
        "rawT1Path": raw_t1_path,
    }


def handle_prep_ktx2(req):
    """Phase 1 (CPU-only): encodes all active PBR maps to KTX2 (ETC1S or UASTC+Zstd) with 11 mipmaps via basisu,
       unpacks mip-0 BC7 decoded PNGs -> raw t0/t1 for exact post-BC7 quality scoring, and returns .ktx2 file paths
       so Phase 2 can time real in-memory basis_transcoder.wasm -> full-mip BC7 GPU upload! Zero GPU/CUDA touched!"""
    size = int(req["size"])
    basisu = req["basisuExe"]
    mode = req["mode"]  # 'etc1s' | 'uastc'
    out_dir = Path(req["workDir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    d, n, a, opa, emi, aniso_rgb = load_gt_maps(req)
    specs = build_map_specs(d, n, a, opa, emi, aniso_rgb)

    total_bytes = 0
    ktx2_files = []
    for name, arr, img_mode, is_nrm, is_lin in specs:
        png_p = out_dir / f"{req['tag']}_{name}.png"
        Image.fromarray(arr, mode=img_mode).save(png_p)
        cmd = [basisu, "-ktx2", "-mipmap", "-output_path", str(out_dir)]
        if mode == "uastc":
            cmd += ["-uastc", "-uastc_level", str(req.get("uastcLevel", 2)), "-uastc_rdo_l", str(req.get("uastcRdoL", 2.0)), "-ktx2_zstandard_level", "9"]
        else:
            cmd += ["-q", str(req.get("etc1sQuality", 64))]
        if is_nrm:
            cmd.append("-normal_map")
        elif is_lin:
            cmd.append("-linear")
        cmd.append(str(png_p))
        r = subprocess.run(cmd, cwd=str(out_dir), capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError(f"basisu encode failed ({r.returncode}): {r.stdout}\n{r.stderr}")
        ktx2_p = out_dir / f"{req['tag']}_{name}.ktx2"
        total_bytes += ktx2_p.stat().st_size
        ktx2_files.append((name, ktx2_p))
        try:
            png_p.unlink()
        except Exception:
            pass

    all_ktx2_args = [str(p) for _, p in ktx2_files]

    # Measure fallback CLI transcode time only if requested; always unpack mip-0 BC7 PNG for exact post-BC7 quality
    t_sp0 = time.perf_counter()
    subprocess.run([basisu, "-version"], cwd=str(out_dir), capture_output=True, text=True)
    spawn_ms = (time.perf_counter() - t_sp0) * 1000.0

    t0 = time.perf_counter()
    r = subprocess.run(
        [basisu, "-unpack", "-ktx_only", "-format_only", "6", *all_ktx2_args],
        cwd=str(out_dir), capture_output=True, text=True,
    )
    if r.returncode != 0:
        raise RuntimeError(f"basisu unpack ktx_only failed: {r.stderr}")
    cli_ms = (time.perf_counter() - t0) * 1000.0
    net_cli_ms = max(0.5, cli_ms - spawn_ms)

    r = subprocess.run(
        [basisu, "-unpack", "-no_ktx", "-format_only", "6", *all_ktx2_args],
        cwd=str(out_dir), capture_output=True, text=True,
    )
    if r.returncode != 0:
        raise RuntimeError(f"basisu unpack png failed: {r.stderr}")

    decoded_bc7 = {}
    for name, ktx2_p in ktx2_files:
        stem = ktx2_p.stem
        cand_rgba = out_dir / f"{stem}_unpacked_rgba_BC7_RGBA_0_0000.png"
        cand_rgb = out_dir / f"{stem}_unpacked_rgb_BC7_RGBA_0_0000.png"
        im_p = cand_rgba if cand_rgba.exists() else cand_rgb
        with Image.open(im_p) as im:
            decoded_bc7[name] = np.asarray(im.convert("RGBA" if name == "base" and opa is not None else "RGB"), dtype=np.uint8)

    bc7_t0, bc7_t1 = pack_rgba_pair_from_maps(decoded_bc7, size)
    bc7_t0_path = str(out_dir / f"{req['tag']}_bc7_t0.raw")
    bc7_t1_path = str(out_dir / f"{req['tag']}_bc7_t1.raw")
    bc7_t0.tofile(bc7_t0_path)
    bc7_t1.tofile(bc7_t1_path)

    # Clean up bulky intermediate mip PNGs and KTX1s (keep the small .ktx2 files for Phase 2 WASM transcode!)
    for fp in out_dir.glob(f"{req['tag']}_*unpacked*.png"):
        try: fp.unlink()
        except Exception: pass
    for fp in out_dir.glob(f"{req['tag']}_*transcoded*.ktx"):
        try: fp.unlink()
        except Exception: pass

    return {
        "mode": mode,
        "totalBytes": total_bytes,
        "mapCount": len(specs),
        "transcodeCliMs": round(cli_ms, 2),
        "transcodeCliNetMs": round(net_cli_ms, 2),
        "ktx2Paths": [str(p) for _, p in ktx2_files],
        "bc7T0Path": bc7_t0_path,
        "bc7T1Path": bc7_t1_path,
    }


def handle_score_pair(req):
    """Phase 3 (CUDA or CPU): scores any saved raw RGBA8 (t0, t1) pair against exact GT."""
    size = int(req["size"])
    vgg_dev = req.get("vggDevice", "cuda")
    d, n, a, opa, _, _ = load_gt_maps(req)
    t0 = np.fromfile(req["t0Path"], dtype=np.uint8).reshape(size, size, 4)
    t1 = np.fromfile(req["t1Path"], dtype=np.uint8).reshape(size, size, 4)
    return score_maps_vs_gt(t0[..., :3], t1[..., :2], t0[..., 3], d, n, a, opa, vgg_dev=vgg_dev)


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        op = req.get("op")
        try:
            if op == "prep_avif":
                res = handle_prep_avif(req)
            elif op == "prep_ktx2":
                res = handle_prep_ktx2(req)
            elif op == "score_pair":
                res = handle_score_pair(req)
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
