#!/usr/bin/env python3
"""
Synth-6K MIT Histological Epidermal Micro-Relief Generator (tools/s6k-gen-skin.py)

Deterministic, 100% project-agnostic, MIT-licensed procedural PBR reference generator for
anatomically faithful T^2-periodic 16-bit micro-skin datasets (albedo, OpenGL normal,
roughness, horizon-traced pore AO, physical height, source masks, meta.json, manifest.json).

Supported presets (all 100% MIT, neutral 0.500-centered MicroLuma, OpenGL n_gl = (-dH/du, +dH/dv)):
  1. skin_fine_young         - Smooth cheek/forehead fine cristae-cutis lattice + subtle pores
  2. skin_sebaceous_tzone    - Larger nose/T-zone ostia (140-280 um) + glossy perifollicular sebum collar
  3. skin_anisotropic_crease - 4:1-5:1 directional Langer's-line elongated rhomboid grooves (eyelids/neck)
  4. skin_vermilion_lip      - Pillowy vertical labial sulci + hydration micro-fissures, zero pores, hydrated sheen
  5. skin_palm_knuckle       - Coherent dorsal hand/knuckle polygonal relief + undulating transverse flexion creases
"""
import argparse
import json
import math
import os
import struct
import time
import zlib
from pathlib import Path

import numpy as np
from scipy.spatial import Delaunay, Voronoi
import torch

try:
    import cv2
except ImportError:
    cv2 = None


# -----------------------------------------------------------------------------
# Preset Specifications (100% Engine- & Project-Agnostic Physical Parameters)
# -----------------------------------------------------------------------------
SKIN_PRESETS = {
    "skin_fine_young": {
        "id": "skin_fine_young",
        "label": "Fine Smooth Epidermal Micro-Relief (Cheek / Forehead)",
        "category": "skin",
        "zone": "fine_young",
        "defaultTileMm": 20.0,
        "heightRangeUm": 52.0,
        "recommendedNormalRange": 0.45,
        "primarySpacingMm": 0.42,
        "secondarySpacingMm": 0.22,
        "anisoX": 1.0,
        "anisoY": 1.0,
        "langerAxis1Deg": 22.0,
        "langerAxis2Deg": -38.0,
        "dirWeightFloor1": 0.42,
        "dirWeightFloor2": 0.35,
        "sechPower": 2.0,
        "primaryWidthMm": 0.040,
        "primaryDepthUm": 6.4,
        "secondaryWidthMm": 0.025,
        "secondaryDepthUm": 2.0,
        "plateauCushionUm": 0.85,
        "microVelvetUm": 0.24,
        "curlAmpMm": 0.040,
        "microMeanderMm": 0.014,
        "poreKeepProb": 0.26,
        "poreMinSpacingMm": 0.54,
        "poreRadiusMinMm": 0.036,
        "poreRadiusMaxMm": 0.060,
        "poreDepthMinUm": 16.0,
        "poreDepthMaxUm": 25.0,
        "poreCollarEnabled": False,
        "plateauRoughBase": 0.455,
        "roughCavityGain": 0.58,
        "roughSulcusGain": 0.026,
        "roughMicroStd": 0.010,
        "roughMin": 0.38,
        "roughMax": 0.78,
        "microLumaRangeP99P01": 0.098,
        "microLumaHighpassCycPerMm": 0.25,
        "microChromaCoAmp": 0.0028,
        "microChromaCgAmp": 0.0013,
        "aoAzimuths": 16,
        "aoMaxRadiusMm": 0.14,
        "aoPower": 0.82,
        "aoFloor": 0.65,
        "poreMaskUm": 2.0,
        "sulcusMaskUm": 2.45,
    },
    "skin_sebaceous_tzone": {
        "id": "skin_sebaceous_tzone",
        "label": "Sebaceous T-Zone Micro-Relief (Larger Ostia & Lipid Collar)",
        "category": "skin",
        "zone": "sebaceous_tzone",
        "defaultTileMm": 20.0,
        "heightRangeUm": 82.0,
        "recommendedNormalRange": 0.65,
        "primarySpacingMm": 0.50,
        "secondarySpacingMm": 0.26,
        "anisoX": 1.0,
        "anisoY": 1.0,
        "langerAxis1Deg": 16.0,
        "langerAxis2Deg": -42.0,
        "dirWeightFloor1": 0.45,
        "dirWeightFloor2": 0.38,
        "sechPower": 2.0,
        "primaryWidthMm": 0.044,
        "primaryDepthUm": 7.2,
        "secondaryWidthMm": 0.026,
        "secondaryDepthUm": 2.2,
        "plateauCushionUm": 1.15,
        "microVelvetUm": 0.26,
        "curlAmpMm": 0.040,
        "microMeanderMm": 0.014,
        # Larger nose/forehead/chin ostia (140-260 um diameter, ~95-115 / cm^2)
        "poreKeepProb": 0.30,
        "poreMinSpacingMm": 0.60,
        "poreRadiusMinMm": 0.068,
        "poreRadiusMaxMm": 0.128,
        "poreDepthMinUm": 30.0,
        "poreDepthMaxUm": 46.0,
        # Physically glossy perifollicular sebum collar (0.28-0.35) vs matte throat (0.66-0.78)
        "poreCollarEnabled": True,
        "poreCollarRimUm": 2.4,
        "collarRoughTarget": 0.295,
        "throatRoughBoost": 0.32,
        "plateauRoughBase": 0.455,
        "roughCavityGain": 0.36,
        "roughSulcusGain": 0.032,
        "roughMicroStd": 0.014,
        "roughMin": 0.26,
        "roughMax": 0.80,
        "microLumaRangeP99P01": 0.114,
        "microLumaHighpassCycPerMm": 0.25,
        "microChromaCoAmp": 0.0034,
        "microChromaCgAmp": 0.0014,
        "aoAzimuths": 16,
        "aoMaxRadiusMm": 0.22,
        "aoPower": 0.88,
        "aoFloor": 0.50,
        "poreMaskUm": 11.0,
        "sulcusMaskUm": 2.6,
    },
    "skin_anisotropic_crease": {
        "id": "skin_anisotropic_crease",
        "label": "Directional Anisotropic Crease Micro-Relief (Eyelid / Neck)",
        "category": "skin",
        "zone": "anisotropic_crease",
        "defaultTileMm": 20.0,
        "heightRangeUm": 48.0,
        "recommendedNormalRange": 0.40,
        # ~3.6:1 elongated horizontal Langer's-line rhomboid micro-grooves aligned with +U
        "primarySpacingMm": 0.26,
        "secondarySpacingMm": 0.16,
        "anisoX": 3.6,
        "anisoY": 1.0,
        "weightRelStd": 0.32,
        "langerAxis1Deg": 0.0,
        "langerAxis2Deg": 16.0,
        "dirWeightFloor1": 0.28,
        "dirWeightFloor2": 0.22,
        "sechPower": 2.0,
        "primaryWidthMm": 0.036,
        "primaryDepthUm": 8.0,
        "secondaryWidthMm": 0.022,
        "secondaryDepthUm": 2.2,
        "plateauCushionUm": 0.85,
        "microVelvetUm": 0.20,
        "curlAmpMm": 0.036,
        "microMeanderMm": 0.014,
        # Sparse tiny pores (~35-50 / cm^2) tucked into crease junctions
        "poreKeepProb": 0.14,
        "poreMinSpacingMm": 0.88,
        "poreRadiusMinMm": 0.024,
        "poreRadiusMaxMm": 0.042,
        "poreDepthMinUm": 10.0,
        "poreDepthMaxUm": 16.0,
        "poreCollarEnabled": False,
        "plateauRoughBase": 0.465,
        "roughCavityGain": 0.52,
        "roughSulcusGain": 0.038,
        "roughMicroStd": 0.011,
        "roughMin": 0.40,
        "roughMax": 0.72,
        "microLumaRangeP99P01": 0.096,
        "microLumaHighpassCycPerMm": 0.25,
        "microChromaCoAmp": 0.0026,
        "microChromaCgAmp": 0.0012,
        "aoAzimuths": 16,
        "aoMaxRadiusMm": 0.14,
        "aoPower": 0.85,
        "aoFloor": 0.66,
        "poreMaskUm": 1.8,
        "sulcusMaskUm": 2.9,
    },
    "skin_vermilion_lip": {
        "id": "skin_vermilion_lip",
        "label": "Vermilion Labial Micro-Relief (Vertical Sulci & Hydrated Sheen)",
        "category": "skin",
        "zone": "vermilion_lip",
        "defaultTileMm": 20.0,
        "heightRangeUm": 68.0,
        "recommendedNormalRange": 0.50,
        # Vertical labial lobes elongated along V (organic branching vertical sulci, zero mechanical stripes!)
        "primarySpacingMm": 0.46,
        "secondarySpacingMm": 0.24,
        "anisoX": 1.0,
        "anisoY": 2.4,
        "weightRelStd": 0.34,
        "langerAxis1Deg": 90.0,
        "langerAxis2Deg": 74.0,
        "dirWeightFloor1": 0.20,
        "dirWeightFloor2": 0.22,
        "sechPower": 2.0,
        "primaryWidthMm": 0.056,
        "primaryDepthUm": 17.5,
        "secondaryWidthMm": 0.032,
        "secondaryDepthUm": 4.8,
        # Pillowy rounded vertical labial cushions + delicate transverse hydration micro-fissures
        "plateauCushionUm": 3.4,
        "microVelvetUm": 0.22,
        "curlAmpMm": 0.044,
        "microMeanderMm": 0.018,
        "transverseFissureDepthUm": 2.8,
        "transverseFissureSpacingMm": 0.36,
        "transverseFissureWidthMm": 0.024,
        # Strictly ZERO follicular pores on vermilion mucosa!
        "poreKeepProb": 0.0,
        "poreMinSpacingMm": 2.0,
        "poreRadiusMinMm": 0.0,
        "poreRadiusMaxMm": 0.0,
        "poreDepthMinUm": 0.0,
        "poreDepthMaxUm": 0.0,
        "poreCollarEnabled": False,
        # Hydrated glossy-satin lip sheen (0.28-0.36 on crests, 0.46-0.58 in vertical sulci)
        "plateauRoughBase": 0.305,
        "roughCavityGain": 0.85,
        "roughSulcusGain": 0.085,
        "roughMicroStd": 0.012,
        "roughMin": 0.25,
        "roughMax": 0.64,
        "microLumaRangeP99P01": 0.104,
        "microLumaHighpassCycPerMm": 0.25,
        "microChromaCoAmp": 0.0036,
        "microChromaCgAmp": 0.0014,
        "aoAzimuths": 16,
        "aoMaxRadiusMm": 0.22,
        "aoPower": 0.74,
        "aoFloor": 0.62,
        "poreMaskUm": 1e9,
        "sulcusMaskUm": 5.2,
    },
    "skin_palm_knuckle": {
        "id": "skin_palm_knuckle",
        "label": "Dorsal Hand & Knuckle Micro-Relief (Polygonal Relief & Flexion Creases)",
        "category": "skin",
        "zone": "palm_knuckle",
        "defaultTileMm": 20.0,
        "heightRangeUm": 84.0,
        "recommendedNormalRange": 0.55,
        # Coarser dorsal hand polygonal lattice gently stretched parallel to transverse flexion creases (+U)
        "primarySpacingMm": 0.45,
        "secondarySpacingMm": 0.24,
        "anisoX": 1.32,
        "anisoY": 1.0,
        "weightRelStd": 0.34,
        "langerAxis1Deg": 2.0,
        "langerAxis2Deg": -36.0,
        "dirWeightFloor1": 0.56,
        "dirWeightFloor2": 0.48,
        "sechPower": 2.1,
        "primaryWidthMm": 0.040,
        "primaryDepthUm": 13.0,
        "secondaryWidthMm": 0.024,
        "secondaryDepthUm": 4.2,
        "plateauCushionUm": 1.85,
        "microVelvetUm": 0.34,
        "curlAmpMm": 0.046,
        "microMeanderMm": 0.022,
        # Organic interlocking staggered dorsal knuckle flexion fold arcs (short chord so zero tiling autocorrelation)
        "knuckleFoldSpacingMm": 0.72,
        "knuckleFoldAnisoX": 1.65,
        "knuckleFoldWidthMm": 0.054,
        "knuckleFoldDepthUm": 14.5,
        # Sparser fine dorsal hand pores (~45-65 / cm^2)
        "poreKeepProb": 0.19,
        "poreMinSpacingMm": 0.78,
        "poreRadiusMinMm": 0.032,
        "poreRadiusMaxMm": 0.052,
        "poreDepthMinUm": 14.0,
        "poreDepthMaxUm": 22.0,
        "poreCollarEnabled": False,
        # Drier satin-matte dorsal hand roughness (0.50-0.62 plateaus, 0.60-0.72 creases)
        "plateauRoughBase": 0.525,
        "roughCavityGain": 0.48,
        "roughSulcusGain": 0.045,
        "roughMicroStd": 0.015,
        "roughMin": 0.46,
        "roughMax": 0.78,
        "microLumaRangeP99P01": 0.112,
        "microLumaHighpassCycPerMm": 0.25,
        "microChromaCoAmp": 0.0030,
        "microChromaCgAmp": 0.0014,
        "aoAzimuths": 16,
        "aoMaxRadiusMm": 0.34,
        "aoPower": 0.84,
        "aoFloor": 0.56,
        "poreMaskUm": 2.2,
        "sulcusMaskUm": 4.8,
    },
}


# -----------------------------------------------------------------------------
# Lossless 16-Bit & 8-Bit PNG Writers (cv2 + pure-stdlib fallback)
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
    png = b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", zlib.compress(payload, level=4)) + _png_chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def write_png8_stdlib(path: str, arr_u8: np.ndarray) -> None:
    """Lossless pure-stdlib 8-bit PNG writer (grayscale HxW or RGB HxWx3)."""
    a = np.ascontiguousarray(arr_u8, dtype=np.uint8)
    if a.ndim == 2:
        h, w = a.shape
        color_type = 0
        raw_rows = a.reshape(h, w)
    elif a.ndim == 3 and a.shape[2] == 3:
        h, w, _ = a.shape
        color_type = 2
        raw_rows = a.reshape(h, w * 3)
    else:
        raise ValueError(f"Expected HxW or HxWx3 uint8 array, got {a.shape}")
    prefix = np.zeros((h, 1), dtype=np.uint8)
    payload = np.concatenate([prefix, raw_rows], axis=1).tobytes()
    ihdr = struct.pack(">IIBBBBB", w, h, 8, color_type, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", zlib.compress(payload, level=4)) + _png_chunk(b"IEND", b"")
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


def save_png8(path: str, arr_u8: np.ndarray) -> None:
    a = np.ascontiguousarray(arr_u8, dtype=np.uint8)
    if cv2 is not None:
        img = a[..., ::-1] if (a.ndim == 3 and a.shape[2] == 3) else a
        ok, buf = cv2.imencode(".png", img, [cv2.IMWRITE_PNG_COMPRESSION, 4])
        if ok:
            with open(path, "wb") as f:
                f.write(buf.tobytes())
            return
    write_png8_stdlib(path, a)


# -----------------------------------------------------------------------------
# T^2-Periodic Organic Laguerre Sites (Isotropic & Anisotropic Metric) + Vertices
# -----------------------------------------------------------------------------
def _generate_organic_laguerre_sites(gx_n: int, gy_n: int, tile_mm: float, rng: np.random.Generator,
                                     relax_iters: int = 2, weight_rel_std: float = 0.24,
                                     aniso_x: float = 1.0, aniso_y: float = 1.0) -> tuple:
    """
    Generates organic non-crystalline periodic Laguerre sites on [0, tile_mm)^2 supporting both
    isotropic (aniso_x == aniso_y == 1) and anisotropic Langer/labial aspect ratios!
    Relaxation and Laguerre weights operate in isotropic scaled space (x / aniso_x, y / aniso_y)
    so elongated polygons stay smooth, organic, and free of slivers.
    Returns 1D arrays (px_mm, py_mm, pw_iso) in physical mm (weights in isotropic scaled mm^2).
    """
    dom_x = tile_mm / float(aniso_x)
    dom_y = tile_mm / float(aniso_y)
    cell_x = dom_x / float(gx_n)
    cell_y = dom_y / float(gy_n)
    cell_iso = math.sqrt(cell_x * cell_y)

    gy, gx = np.meshgrid(np.arange(gy_n, dtype=np.float64), np.arange(gx_n, dtype=np.float64), indexing="ij")
    sx = ((gx + 0.5 + rng.uniform(-0.78, 0.78, size=(gy_n, gx_n))) * cell_x) % dom_x
    sy = ((gy + 0.5 + rng.uniform(-0.78, 0.78, size=(gy_n, gx_n))) * cell_y) % dom_y

    if gx_n * gy_n <= 2800 and relax_iters > 0:
        pts = np.stack([sx.reshape(-1), sy.reshape(-1)], axis=-1)
        n_pts = pts.shape[0]
        offsets = np.array([(ox * dom_x, oy * dom_y) for oy in (-1, 0, 1) for ox in (-1, 0, 1)], dtype=np.float64)
        for _ in range(min(relax_iters, 1)):
            tiled = (pts[None, :, :] + offsets[:, None, :]).reshape(-1, 2)
            vor = Voronoi(tiled)
            base = 4 * n_pts
            new_pts = pts.copy()
            for idx in range(n_pts):
                reg = vor.regions[vor.point_region[base + idx]]
                if len(reg) >= 3 and (-1 not in reg):
                    verts = vor.vertices[reg]
                    x0, y0 = verts[:, 0], verts[:, 1]
                    x1, y1 = np.roll(x0, -1), np.roll(y0, -1)
                    cross = x0 * y1 - x1 * y0
                    area2 = cross.sum()
                    if abs(area2) > 1e-10:
                        cx = ((x0 + x1) * cross).sum() / (3.0 * area2)
                        cy = ((y0 + y1) * cross).sum() / (3.0 * area2)
                        new_pts[idx, 0] = (0.72 * pts[idx, 0] + 0.28 * cx) % dom_x
                        new_pts[idx, 1] = (0.72 * pts[idx, 1] + 0.28 * cy) % dom_y
            pts = new_pts
        px_iso = pts[:, 0] % dom_x
        py_iso = pts[:, 1] % dom_y
    else:
        for _ in range(relax_iters):
            fx = np.zeros_like(sx)
            fy = np.zeros_like(sy)
            for oy in (-1, 0, 1):
                for ox in (-1, 0, 1):
                    if ox == 0 and oy == 0:
                        continue
                    nx = np.roll(np.roll(sx, -oy, axis=0), -ox, axis=1)
                    ny = np.roll(np.roll(sy, -oy, axis=0), -ox, axis=1)
                    dx = sx - nx
                    dy = sy - ny
                    dx -= dom_x * np.round(dx / dom_x)
                    dy -= dom_y * np.round(dy / dom_y)
                    dist = np.sqrt(dx * dx + dy * dy + (0.20 * cell_iso) ** 2)
                    push = np.maximum(0.0, 0.72 * cell_iso - dist) / (dist + 1e-9)
                    fx += dx * push * 0.14
                    fy += dy * push * 0.14
            sx = (sx + fx) % dom_x
            sy = (sy + fy) % dom_y
        px_iso = sx.reshape(-1) % dom_x
        py_iso = sy.reshape(-1) % dom_y

    w_scale = (weight_rel_std * cell_iso) ** 2
    pw_iso = np.clip(rng.normal(0.0, w_scale, size=px_iso.shape[0]), -2.1 * w_scale, 2.1 * w_scale)
    px_mm = (px_iso * float(aniso_x)) % tile_mm
    py_mm = (py_iso * float(aniso_y)) % tile_mm
    return px_mm.astype(np.float32), py_mm.astype(np.float32), pw_iso.astype(np.float32)


def _pack_sites_into_bins(px: np.ndarray, py: np.ndarray, pw: np.ndarray,
                          gx_n: int, gy_n: int, tile_mm: float, max_per_bin: int = 8):
    """Packs periodic sites into a gy_n x gx_n x K spatial hash table for O(1) tiled lookup."""
    cell_x = tile_mm / float(gx_n)
    cell_y = tile_mm / float(gy_n)
    bx = np.floor(px / cell_x).astype(np.int32) % gx_n
    by = np.floor(py / cell_y).astype(np.int32) % gy_n
    bin_x = np.full((gy_n, gx_n, max_per_bin), -1e6, dtype=np.float32)
    bin_y = np.full((gy_n, gx_n, max_per_bin), -1e6, dtype=np.float32)
    bin_w = np.full((gy_n, gx_n, max_per_bin), -1e12, dtype=np.float32)
    counts = np.zeros((gy_n, gx_n), dtype=np.int32)
    for x, y, w, cx, cy in zip(px, py, pw, bx, by):
        c = counts[cy, cx]
        if c < max_per_bin:
            bin_x[cy, cx, c] = x
            bin_y[cy, cx, c] = y
            bin_w[cy, cx, c] = w
            counts[cy, cx] = c + 1
    max_occ = int(max(1, counts.max()))
    return bin_x[:, :, :max_occ].copy(), bin_y[:, :, :max_occ].copy(), bin_w[:, :, :max_occ].copy()


def _extract_laguerre_triple_junctions(px: np.ndarray, py: np.ndarray, pw_iso: np.ndarray,
                                       tile_mm: float, min_spacing_mm: float,
                                       keep_prob: float, rng: np.random.Generator,
                                       aniso_x: float = 1.0, aniso_y: float = 1.0) -> np.ndarray:
    """
    Computes exact Laguerre/power-diagram triple-junction vertices in scaled isotropic coordinates
    (mapped back to physical [0, tile_mm)^2), then selects naturally spaced follicular ostia
    using O(1) spatial-grid Poisson thinning.
    """
    if keep_prob <= 0.0:
        return np.zeros((0, 2), dtype=np.float32)
    dom_x = tile_mm / float(aniso_x)
    dom_y = tile_mm / float(aniso_y)
    pts = np.stack([px.astype(np.float64) / float(aniso_x), py.astype(np.float64) / float(aniso_y)], axis=-1)
    wts = pw_iso.astype(np.float64)
    offsets = np.array([(ox * dom_x, oy * dom_y) for oy in (-1, 0, 1) for ox in (-1, 0, 1)], dtype=np.float64)
    tiled_pts = (pts[None, :, :] + offsets[:, None, :]).reshape(-1, 2)
    tiled_wts = np.tile(wts, 9)

    tri = Delaunay(tiled_pts)
    simps = tri.simplices
    p0 = tiled_pts[simps[:, 0]]
    p1 = tiled_pts[simps[:, 1]]
    p2 = tiled_pts[simps[:, 2]]
    w0 = tiled_wts[simps[:, 0]]
    w1 = tiled_wts[simps[:, 1]]
    w2 = tiled_wts[simps[:, 2]]

    a11 = 2.0 * (p1[:, 0] - p0[:, 0])
    a12 = 2.0 * (p1[:, 1] - p0[:, 1])
    a21 = 2.0 * (p2[:, 0] - p0[:, 0])
    a22 = 2.0 * (p2[:, 1] - p0[:, 1])
    det = a11 * a22 - a12 * a21
    valid = np.abs(det) > 1e-8

    b1 = (p1[:, 0] ** 2 + p1[:, 1] ** 2 - w1) - (p0[:, 0] ** 2 + p0[:, 1] ** 2 - w0)
    b2 = (p2[:, 0] ** 2 + p2[:, 1] ** 2 - w2) - (p0[:, 0] ** 2 + p0[:, 1] ** 2 - w0)
    vx = np.where(valid, (b1 * a22 - b2 * a12) / np.where(valid, det, 1.0), -1.0)
    vy = np.where(valid, (a11 * b2 - a21 * b1) / np.where(valid, det, 1.0), -1.0)

    inside = valid & (vx >= 0.0) & (vx < dom_x) & (vy >= 0.0) & (vy < dom_y)
    cand = np.stack([vx[inside] * float(aniso_x), vy[inside] * float(aniso_y)], axis=-1)
    if cand.shape[0] == 0:
        return np.zeros((0, 2), dtype=np.float32)

    order = rng.permutation(cand.shape[0])
    cand = cand[order]
    cell = max(min_spacing_mm, 1e-3)
    hg = max(4, int(math.floor(tile_mm / cell)))
    hcell = tile_mm / float(hg)
    buckets = [[[] for _ in range(hg)] for _ in range(hg)]
    min_sp2 = float(min_spacing_mm) ** 2
    selected = []
    for pt in cand:
        if rng.random() > keep_prob:
            continue
        x, y = float(pt[0]), float(pt[1])
        cx = int(math.floor(x / hcell)) % hg
        cy = int(math.floor(y / hcell)) % hg
        too_close = False
        for oy in (-1, 0, 1):
            ny = (cy + oy) % hg
            for ox in (-1, 0, 1):
                nx = (cx + ox) % hg
                for oxp, oyp in buckets[ny][nx]:
                    dx = oxp - x
                    dy = oyp - y
                    dx -= tile_mm * round(dx / tile_mm)
                    dy -= tile_mm * round(dy / tile_mm)
                    if dx * dx + dy * dy < min_sp2:
                        too_close = True
                        break
                if too_close:
                    break
            if too_close:
                break
        if not too_close:
            buckets[cy][cx].append((x, y))
            selected.append((x, y))
    return np.asarray(selected, dtype=np.float32) if selected else np.zeros((0, 2), dtype=np.float32)


# -----------------------------------------------------------------------------
# Tiled GPU/CPU Periodic Evaluators (Bijective Curl, Directional Laguerre, Ostia, Creases, AO)
# -----------------------------------------------------------------------------
def _build_periodic_curl_harmonics(tile_mm: float, rng: np.random.Generator, amp_mm: float):
    """
    Mild divergence-free periodic trigonometric stream-function modes on T^2.
    Strictly caps k_hi <= max(3, round(tile_mm / 5.5)) so Jacobian strain |grad u| < 0.08
    (zero sickle-cell folding!).
    """
    k_lo = max(1, int(round(tile_mm / 12.0)))
    k_hi = max(k_lo + 1, min(6, int(round(tile_mm / 5.5))))
    modes = []
    for ky in range(-k_hi, k_hi + 1):
        for kx in range(0, k_hi + 1):
            if kx == 0 and ky <= 0:
                continue
            kmag = math.hypot(kx, ky)
            if k_lo <= kmag <= k_hi:
                modes.append((kx, ky, kmag))
    if not modes:
        modes = [(1, 0, 1.0), (0, 1, 1.0), (1, 1, 1.414)]
    rng.shuffle(modes)
    modes = modes[:12]
    kx_a = np.array([m[0] for m in modes], dtype=np.float32)
    ky_a = np.array([m[1] for m in modes], dtype=np.float32)
    km_a = np.array([m[2] for m in modes], dtype=np.float32)
    phi_a = rng.uniform(0.0, 2.0 * math.pi, size=len(modes)).astype(np.float32)
    w_a = rng.uniform(0.6, 1.3, size=len(modes)).astype(np.float32) / (km_a ** 2.0)
    rms_cur = math.sqrt(0.5 * float(np.sum(((2.0 * math.pi * km_a / tile_mm) * w_a) ** 2)) + 1e-12)
    a_a = (w_a * (amp_mm / rms_cur)).astype(np.float32)
    return kx_a, ky_a, phi_a, a_a


@torch.no_grad()
def _eval_periodic_field_tile(u_tile: torch.Tensor, v_tile: torch.Tensor,
                              modes_t: tuple, tile_mm: float) -> tuple:
    kx, ky, phi, amp = modes_t
    phase = (2.0 * math.pi) * (u_tile.unsqueeze(-1) * kx + v_tile.unsqueeze(-1) * ky) + phi
    c = torch.cos(phase) * amp
    fac = (2.0 * math.pi) / float(tile_mm)
    dx_mm = (c * (ky * fac)).sum(dim=-1)
    dy_mm = -(c * (kx * fac)).sum(dim=-1)
    return dx_mm, dy_mm


@torch.no_grad()
def _eval_periodic_scalar_modes(u_tile: torch.Tensor, v_tile: torch.Tensor,
                                kx: torch.Tensor, ky: torch.Tensor,
                                phi: torch.Tensor, amp: torch.Tensor) -> torch.Tensor:
    phase = (2.0 * math.pi) * (u_tile.unsqueeze(-1) * kx + v_tile.unsqueeze(-1) * ky) + phi
    return (torch.sin(phase) * amp).sum(dim=-1)


def _make_periodic_scalar_modes(tile_mm: float, wl_min_mm: float, wl_max_mm: float,
                                n_modes: int, rng: np.random.Generator, device: str,
                                decay_exp: float = 0.65):
    k_lo = max(1, int(round(tile_mm / wl_max_mm)))
    k_hi = max(k_lo + 1, int(round(tile_mm / wl_min_mm)))
    cands = []
    if k_hi <= 64:
        for ky in range(-k_hi, k_hi + 1):
            for kx in range(0, k_hi + 1):
                if kx == 0 and ky <= 0:
                    continue
                km = math.hypot(kx, ky)
                if k_lo <= km <= k_hi:
                    cands.append((kx, ky, km))
        rng.shuffle(cands)
        cands = cands[:n_modes]
    else:
        seen = set()
        for _ in range(n_modes * 12):
            if len(cands) >= n_modes:
                break
            ang = float(rng.uniform(-0.5 * math.pi, 0.5 * math.pi))
            rad = float(np.exp(rng.uniform(math.log(max(k_lo, 1)), math.log(max(k_hi, 2)))))
            kx = max(0, int(round(rad * math.cos(ang))))
            ky = int(round(rad * math.sin(ang)))
            if (kx == 0 and ky <= 0) or (kx, ky) in seen:
                continue
            km = math.hypot(kx, ky)
            if k_lo <= km <= k_hi:
                seen.add((kx, ky))
                cands.append((kx, ky, km))
    if not cands:
        cands = [(1, 0, 1.0), (0, 1, 1.0), (1, 1, 1.414)]
    kx = np.array([c[0] for c in cands], dtype=np.float32)
    ky = np.array([c[1] for c in cands], dtype=np.float32)
    km = np.array([c[2] for c in cands], dtype=np.float32)
    phi = rng.uniform(0.0, 2.0 * math.pi, size=len(cands)).astype(np.float32)
    amp = rng.uniform(0.6, 1.35, size=len(cands)).astype(np.float32) / (km ** decay_exp)
    rms = math.sqrt(0.5 * float(np.sum(amp * amp)) + 1e-12)
    amp = (amp / rms).astype(np.float32)
    return (
        torch.from_numpy(kx).to(device),
        torch.from_numpy(ky).to(device),
        torch.from_numpy(phi).to(device),
        torch.from_numpy(amp).to(device),
    )


@torch.no_grad()
def _eval_laguerre_edge_dist_tile(xw: torch.Tensor, yw: torch.Tensor,
                                  bin_x: torch.Tensor, bin_y: torch.Tensor, bin_w: torch.Tensor,
                                  gx_n: int, gy_n: int, tile_mm: float,
                                  aniso_x: float = 1.0, aniso_y: float = 1.0,
                                  search_r: int = 2) -> tuple:
    """
    Exact perpendicular Euclidean distance (in physical mm) from every pixel (xw, yw) to its
    nearest periodic Laguerre/power-diagram cell wall under anisotropic metric (aniso_x, aniso_y),
    plus flat-crowned cushion [0, 1] and physical unit edge tangent (edge_tx, edge_ty).
    """
    cell_x = tile_mm / float(gx_n)
    cell_y = tile_mm / float(gy_n)
    inv_ax = 1.0 / float(aniso_x)
    inv_ay = 1.0 / float(aniso_y)
    H, W = xw.shape
    cx = torch.floor(xw / cell_x).to(torch.long) % gx_n
    cy = torch.floor(yw / cell_y).to(torch.long) % gy_n
    K = bin_x.shape[2]

    best1_s = torch.full((H, W), 1e30, device=xw.device, dtype=torch.float32)
    best2_s = torch.full((H, W), 1e30, device=xw.device, dtype=torch.float32)
    best1_dx = torch.zeros((H, W), device=xw.device, dtype=torch.float32)
    best1_dy = torch.zeros((H, W), device=xw.device, dtype=torch.float32)
    best2_dx = torch.zeros((H, W), device=xw.device, dtype=torch.float32)
    best2_dy = torch.zeros((H, W), device=xw.device, dtype=torch.float32)

    half_tile = 0.5 * tile_mm
    for oy in range(-search_r, search_r + 1):
        ny = (cy + oy) % gy_n
        for ox in range(-search_r, search_r + 1):
            nx = (cx + ox) % gx_n
            sx = bin_x[ny, nx]
            sy = bin_y[ny, nx]
            sw = bin_w[ny, nx]
            valid = sw > -1e10
            dx = sx - xw.unsqueeze(-1)
            dy = sy - yw.unsqueeze(-1)
            dx = torch.where(dx > half_tile, dx - tile_mm, torch.where(dx < -half_tile, dx + tile_mm, dx))
            dy = torch.where(dy > half_tile, dy - tile_mm, torch.where(dy < -half_tile, dy + tile_mm, dy))
            dx_s = dx * inv_ax
            dy_s = dy * inv_ay
            sc = torch.where(valid, dx_s * dx_s + dy_s * dy_s - sw, torch.full_like(dx, 1e30))

            for k in range(K):
                s_k = sc[:, :, k]
                dx_k = dx[:, :, k]
                dy_k = dy[:, :, k]
                is1 = s_k < best1_s
                is2 = (~is1) & (s_k < best2_s)
                best2_s = torch.where(is1, best1_s, torch.where(is2, s_k, best2_s))
                best2_dx = torch.where(is1, best1_dx, torch.where(is2, dx_k, best2_dx))
                best2_dy = torch.where(is1, best1_dy, torch.where(is2, dy_k, best2_dy))
                best1_s = torch.where(is1, s_k, best1_s)
                best1_dx = torch.where(is1, dx_k, best1_dx)
                best1_dy = torch.where(is1, dy_k, best1_dy)

    # Exact physical bisector normal & perpendicular Euclidean distance in physical mm:
    # Bisector equation in scaled space: 2*(p2_s - p1_s).(x_s) = const -> physical gradient n_phys = (ddx / ax^2, ddy / ay^2)
    ddx = best2_dx - best1_dx
    ddy = best2_dy - best1_dy
    nx_p = ddx * (inv_ax * inv_ax)
    ny_p = ddy * (inv_ay * inv_ay)
    grad_norm = torch.sqrt(nx_p * nx_p + ny_p * ny_p + 1e-10)
    dist_edge = (0.5 * (best2_s - best1_s) / grad_norm).clamp_min(0.0)
    edge_tx = -ny_p / grad_norm
    edge_ty = nx_p / grad_norm
    cell_min = min(cell_x, cell_y)
    cushion = torch.tanh(dist_edge / max(0.20 * cell_min, 1e-4))
    return dist_edge, cushion, edge_tx, edge_ty


@torch.no_grad()
def _eval_pores_tile(xw: torch.Tensor, yw: torch.Tensor,
                     pbin_x: torch.Tensor, pbin_y: torch.Tensor,
                     pbin_r: torch.Tensor, pbin_d: torch.Tensor,
                     pbin_c: torch.Tensor, pbin_s: torch.Tensor, pbin_a: torch.Tensor,
                     pgrid_n: int, tile_mm: float,
                     collar_enabled: bool = False, collar_rim_um: float = 0.0) -> tuple:
    """
    Evaluates softly-flared bell-funnel pilosebaceous ostium depth (um), optional raised
    perifollicular lipid collar rim (um), and smooth collar mask weight [0, 1] on a [H, W] tile.
    """
    H, W = xw.shape
    depth_um = torch.zeros((H, W), device=xw.device, dtype=torch.float32)
    rim_um = torch.zeros((H, W), device=xw.device, dtype=torch.float32)
    collar_w = torch.zeros((H, W), device=xw.device, dtype=torch.float32)
    if pbin_x.shape[2] == 0 or pgrid_n <= 0:
        return depth_um, rim_um, collar_w

    cell_mm = tile_mm / float(pgrid_n)
    cx = torch.floor(xw / cell_mm).to(torch.long) % pgrid_n
    cy = torch.floor(yw / cell_mm).to(torch.long) % pgrid_n
    half_tile = 0.5 * tile_mm

    for oy in (-1, 0, 1):
        ny = (cy + oy) % pgrid_n
        for ox in (-1, 0, 1):
            nx = (cx + ox) % pgrid_n
            px = pbin_x[ny, nx]
            py = pbin_y[ny, nx]
            pr = pbin_r[ny, nx]
            pd = pbin_d[ny, nx]
            pc = pbin_c[ny, nx]
            ps = pbin_s[ny, nx]
            pa = pbin_a[ny, nx]
            valid = pr > 0.0
            dx = xw.unsqueeze(-1) - px
            dy = yw.unsqueeze(-1) - py
            dx = torch.where(dx > half_tile, dx - tile_mm, torch.where(dx < -half_tile, dx + tile_mm, dx))
            dy = torch.where(dy > half_tile, dy - tile_mm, torch.where(dy < -half_tile, dy + tile_mm, dy))
            rx = (dx * pc + dy * ps) * pa
            ry = (-dx * ps + dy * pc) / pa
            rn = torch.sqrt(rx * rx + ry * ry + 1e-12) / pr.clamp_min(1e-5)
            prof = 0.68 * torch.exp(-(rn.clamp_max(5.0) ** 2.30)) + 0.32 * torch.exp(-((rn / 1.42).clamp_max(5.0) ** 2.0))
            contrib = torch.where(valid & (rn < 4.0), pd * prof, torch.zeros_like(rn))
            depth_um = torch.maximum(depth_um, contrib.amax(dim=-1))

            if collar_enabled:
                # Perifollicular lipid collar ring peaking cleanly at rn = 1.52 (outside deep pore throat, encircling rim)
                ring = torch.exp(-(((rn - 1.52) / 0.42).clamp(-5.0, 5.0) ** 2))
                c_val = torch.where(valid & (rn > 0.92) & (rn < 2.85), ring, torch.zeros_like(rn))
                collar_w = torch.maximum(collar_w, c_val.amax(dim=-1))
                if collar_rim_um > 0.0:
                    r_val = c_val * float(collar_rim_um)
                    rim_um = torch.maximum(rim_um, r_val.amax(dim=-1))
    return depth_um, rim_um, collar_w


@torch.no_grad()
def _eval_flexion_creases_tile(u_tile: torch.Tensor, v_tile: torch.Tensor,
                               creases: list, tile_mm: float,
                               fade_w: torch.Tensor) -> torch.Tensor:
    """Evaluates organic undulating T^2-periodic transverse knuckle flexion creases (um)."""
    if not creases:
        return torch.zeros_like(u_tile)
    x_mm = u_tile * tile_mm
    y_mm = v_tile * tile_mm
    half_tile = 0.5 * tile_mm
    total = torch.zeros_like(u_tile)
    for cr in creases:
        yc = float(cr["yFrac"]) * tile_mm
        amp = float(cr["waveAmpMm"])
        k1, k2 = float(cr["k1"]), float(cr["k2"])
        p1, p2 = float(cr["phase1"]), float(cr["phase2"])
        y_curve = yc + amp * (0.65 * torch.sin(2.0 * math.pi * k1 * u_tile + p1) + 0.35 * torch.sin(2.0 * math.pi * k2 * u_tile + p2))
        dy = y_mm - y_curve
        dy = torch.where(dy > half_tile, dy - tile_mm, torch.where(dy < -half_tile, dy + tile_mm, dy))
        # Subtle organic width/depth modulation along X
        mod = 0.78 + 0.22 * torch.sin(2.0 * math.pi * u_tile * (k1 + 1.0) + p2)
        w_mm = float(cr["widthMm"]) * (0.90 + 0.15 * fade_w)
        d_um = float(cr["depthUm"]) * mod * (0.75 + 0.25 * fade_w)
        prof = torch.pow(1.0 / torch.cosh((dy.abs() / w_mm).clamp_max(8.0)), 1.9)
        total = torch.maximum(total, d_um * prof)
    return total


@torch.no_grad()
def _compute_horizon_ao_t2(h_mm: torch.Tensor, tile_mm: float, n_az: int = 16,
                           max_r_mm: float = 0.14, power: float = 0.82, floor: float = 0.65) -> torch.Tensor:
    """16-azimuth periodic horizon-traced micro-cavity AO directly from physical height H_mm [N, N]."""
    N = h_mm.shape[0]
    dx_mm = tile_mm / float(N)
    max_r_px = max(4.0, max_r_mm / dx_mm)
    n_steps = 12
    radii_px = np.unique(np.maximum(1, np.round(np.geomspace(1.0, max_r_px, n_steps)).astype(np.int32)))

    angles = np.linspace(0.0, 2.0 * math.pi, n_az, endpoint=False)
    dirs = [(math.cos(a), math.sin(a)) for a in angles]
    steps = []
    for c_a, s_a in dirs:
        az_steps = []
        for r in radii_px:
            ox = int(round(c_a * r))
            oy = int(round(s_a * r))
            if ox == 0 and oy == 0:
                continue
            d_mm = math.hypot(ox, oy) * dx_mm
            az_steps.append((ox, oy, 1.0 / d_mm))
        steps.append(az_steps)

    dev = h_mm.device
    ao_out = torch.empty((N, N), device=dev, dtype=torch.float32)
    x_idx = torch.arange(N, device=dev, dtype=torch.long)
    strip_h = 256 if N >= 1024 else N
    for y0 in range(0, N, strip_h):
        y1 = min(N, y0 + strip_h)
        y_idx = torch.arange(y0, y1, device=dev, dtype=torch.long)
        h_c = h_mm[y0:y1, :]
        vis_acc = torch.zeros_like(h_c)
        for az_steps in steps:
            max_tan = torch.zeros_like(h_c)
            for ox, oy, inv_d in az_steps:
                sy = (y_idx + oy) % N
                sx = (x_idx + ox) % N
                h_n = h_mm.index_select(0, sy).index_select(1, sx)
                tan_v = (h_n - h_c) * inv_d
                max_tan = torch.maximum(max_tan, tan_v)
            sin_h = max_tan / torch.sqrt(1.0 + max_tan * max_tan)
            vis_acc = vis_acc + (1.0 - sin_h)
        vis = (vis_acc / float(len(steps))).clamp(0.0, 1.0)
        ao_out[y0:y1, :] = (vis ** power).clamp(floor, 1.0)
    return ao_out


@torch.no_grad()
def _fft_bandpass_noise_t2(size: int, tile_mm: float, f_lo_cmm: float, f_hi_cmm: float,
                           slope: float, rng: np.random.Generator, device: str) -> torch.Tensor:
    """Generates exact T^2-periodic isotropic multi-scale fBm micro-mottling in [f_lo_cmm, f_hi_cmm] cycles/mm."""
    white_np = rng.standard_normal((size, size)).astype(np.float32)
    w_t = torch.from_numpy(white_np).to(device)
    spec = torch.fft.rfft2(w_t)
    ky = torch.fft.fftfreq(size, d=tile_mm / float(size), device=device).view(size, 1)
    kx = torch.fft.rfftfreq(size, d=tile_mm / float(size), device=device).view(1, size // 2 + 1)
    freq = torch.sqrt(kx * kx + ky * ky)
    t_lo = ((freq - f_lo_cmm) / max(0.35 * f_lo_cmm, 0.08)).clamp(0.0, 1.0)
    w_lo = 0.5 - 0.5 * torch.cos(math.pi * t_lo)
    t_hi = ((f_hi_cmm - freq) / max(0.35 * f_hi_cmm, 0.25)).clamp(0.0, 1.0)
    w_hi = 0.5 - 0.5 * torch.cos(math.pi * t_hi)
    amp = (w_lo * w_hi) / (freq.clamp_min(0.25) ** slope)
    amp[0, 0] = 0.0
    out = torch.fft.irfft2(spec * amp, s=(size, size))
    out = out - out.mean()
    return out / out.std().clamp_min(1e-6)


@torch.no_grad()
def _fft_highpass_t2(field: torch.Tensor, tile_mm: float, cutoff_cyc_per_mm: float) -> torch.Tensor:
    """Exact 2D FFT radial high-pass filter on T^2 removing DC and wavelengths > (1 / cutoff_cyc_per_mm)."""
    N = field.shape[0]
    f = field.float()
    spec = torch.fft.rfft2(f)
    ky = torch.fft.fftfreq(N, d=tile_mm / float(N), device=f.device).view(N, 1)
    kx = torch.fft.rfftfreq(N, d=tile_mm / float(N), device=f.device).view(1, N // 2 + 1)
    freq = torch.sqrt(kx * kx + ky * ky)
    f0 = 0.95 * float(cutoff_cyc_per_mm)
    f1 = 1.45 * float(cutoff_cyc_per_mm)
    t = ((freq - f0) / max(f1 - f0, 1e-6)).clamp(0.0, 1.0)
    hp = 0.5 - 0.5 * torch.cos(math.pi * t)
    hp[0, 0] = 0.0
    out = torch.fft.irfft2(spec * hp, s=(N, N))
    return out - out.mean()


# -----------------------------------------------------------------------------
# Ground-Truth Quantitative Self-Audit (Gates 1..4 + Zone-Specific Invariants)
# -----------------------------------------------------------------------------
def compute_source_stats(albedo: np.ndarray, normal_gl: np.ndarray, roughness: np.ndarray,
                         ao: np.ndarray, height01: np.ndarray,
                         plateau_mask: np.ndarray, sulcus_mask: np.ndarray, pore_mask: np.ndarray,
                         tile_mm: float, height_range_um: float, normal_range: float,
                         collar_mask: np.ndarray = None) -> dict:
    N = height01.shape[0]
    stride = max(1, N // 1024)
    h1 = height01[::stride, ::stride].astype(np.float64)
    n1 = normal_gl[::stride, ::stride, :].astype(np.float64)
    r1 = roughness[::stride, ::stride].astype(np.float64)
    a1 = ao[::stride, ::stride].astype(np.float64)
    alb1 = albedo[::stride, ::stride, :].astype(np.float64)
    pm1 = plateau_mask[::stride, ::stride].astype(bool)
    om1 = pore_mask[::stride, ::stride].astype(bool)

    def _pearson(x, y):
        xf = x.reshape(-1) - np.mean(x)
        yf = y.reshape(-1) - np.mean(y)
        den = math.sqrt(float(np.sum(xf * xf) * np.sum(yf * yf))) + 1e-12
        return float(np.sum(xf * yf) / den)

    nxy_mag = np.sqrt(n1[..., 0] ** 2 + n1[..., 1] ** 2)
    abs_nxy = np.maximum(np.abs(n1[..., 0]), np.abs(n1[..., 1]))
    tilt_deg = np.degrees(np.arcsin(np.clip(nxy_mag, 0.0, 1.0)))
    plateau_rms_deg = float(np.sqrt(np.mean(tilt_deg[pm1] ** 2))) if np.any(pm1) else 0.0
    top60_mask = h1 >= np.quantile(h1, 0.40)
    top60_rms_deg = float(np.sqrt(np.mean(tilt_deg[top60_mask] ** 2)))
    p99_nxy = float(np.quantile(nxy_mag, 0.99))
    p999_abs_nxy = float(np.quantile(abs_nxy, 0.999))
    p9995_abs_nxy = float(np.quantile(abs_nxy, 0.9995))
    clip_pct_at_nr = float(np.mean(abs_nxy > normal_range) * 100.0)

    sulcus_pct = float(np.mean(sulcus_mask) * 100.0)
    pore_pct = float(np.mean(pore_mask) * 100.0)
    plateau_pct = float(np.mean(plateau_mask) * 100.0)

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
    k_tile = f_cmm * tile_mm
    tot_e = float(np.sum(P_h)) + 1e-12
    e_mid_cmm_016_048 = float(np.sum(P_h[(f_cmm >= 0.16) & (f_cmm <= 0.48)]) / tot_e)
    e_mid_cmm_050_200 = float(np.sum(P_h[(f_cmm >= 0.50) & (f_cmm <= 2.00)]) / tot_e)
    e_mid_k8_24 = float(np.sum(P_h[(k_tile >= 8.0) & (k_tile <= 24.0)]) / tot_e)

    # 2D FFT directional anisotropy ratio (horizontal-crease energy |ky|>|kx| vs vertical-crease energy |kx|>|ky|)
    band = (f_cmm >= 0.5) & (f_cmm <= 8.0)
    e_horiz_grooves = float(np.sum(P_h[band & (np.abs(ky_c) > 1.5 * np.abs(kx_c))])) + 1e-12
    e_vert_grooves = float(np.sum(P_h[band & (np.abs(kx_c) > 1.5 * np.abs(ky_c))])) + 1e-12
    fft_aniso_ratio = max(e_horiz_grooves / e_vert_grooves, e_vert_grooves / e_horiz_grooves)
    dominant_axis = "horizontal" if e_horiz_grooves >= e_vert_grooves else "vertical"

    dx_mm_full = tile_mm / float(N)
    h_mm_full = height01.astype(np.float64) * (height_range_um * 1e-3)
    dh_du = (np.roll(h_mm_full, -1, axis=1) - np.roll(h_mm_full, 1, axis=1)) / (2.0 * dx_mm_full)
    dh_dv = (np.roll(h_mm_full, -1, axis=0) - np.roll(h_mm_full, 1, axis=0)) / (2.0 * dx_mm_full)
    corr_nx = _pearson(normal_gl[::stride, ::stride, 0], -dh_du[::stride, ::stride])
    corr_ny = _pearson(normal_gl[::stride, ::stride, 1], +dh_dv[::stride, ::stride])
    corr_nxy_grad = 0.5 * (corr_nx + corr_ny)

    corr_h_ao = _pearson(h1, a1)
    corr_ao_rgh = _pearson(a1, r1)
    dnx_du = 0.5 * (np.roll(n1[..., 0], -1, axis=1) - np.roll(n1[..., 0], 1, axis=1))
    dny_dv = 0.5 * (np.roll(n1[..., 1], -1, axis=0) - np.roll(n1[..., 1], 1, axis=0))
    neg_div_n = -(dnx_du - dny_dv)
    h_loc = (
        np.roll(h1, -1, 0) + np.roll(h1, 1, 0) + np.roll(h1, -1, 1) + np.roll(h1, 1, 1)
        + np.roll(np.roll(h1, -1, 0), -1, 1) + np.roll(np.roll(h1, -1, 0), 1, 1)
        + np.roll(np.roll(h1, 1, 0), -1, 1) + np.roll(np.roll(h1, 1, 0), 1, 1)
    ) * 0.125
    corr_concav = _pearson(neg_div_n, h_loc - h1)

    mean_rgb = [float(np.mean(alb1[..., c])) for c in range(3)]
    co = alb1[..., 0] - alb1[..., 2]
    cg = alb1[..., 1] - (alb1[..., 2] + 0.5 * co)
    y_luma = 0.299 * alb1[..., 0] + 0.587 * alb1[..., 1] + 0.114 * alb1[..., 2]
    p99_p01 = float(np.quantile(y_luma, 0.99) - np.quantile(y_luma, 0.01))
    F_y = np.fft.rfft2(y_luma - np.mean(y_luma))
    P_y = (F_y.real ** 2 + F_y.imag ** 2) * col_w
    P_y[0, 0] = 0.0
    lf_blotch_ratio = float(np.sum(P_y[f_cmm < 0.25]) / (float(np.sum(P_y)) + 1e-12))

    F_h_full = np.fft.fft2(hz)
    ac = np.fft.ifft2(F_h_full * np.conj(F_h_full)).real
    ac /= max(float(ac[0, 0]), 1e-12)
    ay = np.minimum(np.arange(M), M - np.arange(M))[:, None]
    ax = np.minimum(np.arange(M), M - np.arange(M))[None, :]
    off_origin = np.maximum(ax, ay) > 32
    max_autocorr = float(np.max(np.abs(ac[off_origin])))

    out = {
        "plateauRmsTiltDeg": round(plateau_rms_deg, 3),
        "top60RmsTiltDeg": round(top60_rms_deg, 3),
        "normalP99Mag": round(p99_nxy, 4),
        "normalP999AbsNxy": round(p999_abs_nxy, 4),
        "normalP9995AbsNxy": round(p9995_abs_nxy, 4),
        "normalClipPctAtNormalRange": round(clip_pct_at_nr, 3),
        "plateauAreaPct": round(plateau_pct, 2),
        "sulcusAreaPct": round(sulcus_pct, 2),
        "poreAreaPct": round(pore_pct, 2),
        "psdMidRatio016To048CycMm": round(e_mid_cmm_016_048, 4),
        "psdMidRatio050To200CycMm": round(e_mid_cmm_050_200, 4),
        "psdMidRatioK8To24": round(e_mid_k8_24, 4),
        "fftAnisotropyRatio": round(fft_aniso_ratio, 3),
        "fftDominantGrooveAxis": dominant_axis,
        "corrNxNegDhDu": round(corr_nx, 4),
        "corrNyPosDhDv": round(corr_ny, 4),
        "corrNxyGradGl": round(corr_nxy_grad, 4),
        "corrHeightPoreAo": round(corr_h_ao, 4),
        "corrNegDivNConcavity": round(corr_concav, 4),
        "corrPoreAoRoughness": round(corr_ao_rgh, 4),
        "plateauRoughMean": round(float(np.mean(r1[pm1])), 4) if np.any(pm1) else 0.0,
        "plateauRoughStd": round(float(np.std(r1[pm1])), 4) if np.any(pm1) else 0.0,
        "albedoMeanSrgb": [round(v, 5) for v in mean_rgb],
        "chromaScale": "unscaled_R_minus_B",
        "albedoMeanCo": round(float(np.mean(co)), 6),
        "albedoMeanCg": round(float(np.mean(cg)), 6),
        "microLumaP99MinusP01": round(p99_p01, 4),
        "microLumaLowFreqBelow025CycMmRatio": round(lf_blotch_ratio, 5),
        "maxOffOriginAutocorr": round(max_autocorr, 4),
    }
    if collar_mask is not None:
        cm1 = collar_mask[::stride, ::stride].astype(bool)
        if np.any(cm1) and np.any(om1):
            c_rgh = float(np.mean(r1[cm1]))
            t_rgh = float(np.mean(r1[om1]))
            out["collarAreaPct"] = round(float(np.mean(collar_mask) * 100.0), 2)
            out["collarRoughMean"] = round(c_rgh, 4)
            out["throatRoughMean"] = round(t_rgh, 4)
            out["collarRoughContrast"] = round(t_rgh - c_rgh, 4)
    return out


# -----------------------------------------------------------------------------
# Main Synthesis Pipeline
# -----------------------------------------------------------------------------
def generate_skin_dataset(preset_name: str, out_dir: str, size: int = 4096,
                          tile_mm: float = None, seed: int = 6701,
                          height_range_um: float = None, normal_range: float = None,
                          device: str = "auto") -> dict:
    if preset_name not in SKIN_PRESETS:
        raise ValueError(f"Unknown preset '{preset_name}'. Available: {list(SKIN_PRESETS.keys())}")
    spec = dict(SKIN_PRESETS[preset_name])
    tile_mm = float(spec["defaultTileMm"] if tile_mm is None else tile_mm)
    height_range_um = float(spec["heightRangeUm"] if height_range_um is None else height_range_um)
    explicit_normal_range = None if normal_range is None else float(normal_range)
    if device == "auto":
        dev = "cuda" if torch.cuda.is_available() else "cpu"
    else:
        dev = device

    t0 = time.perf_counter()
    rng = np.random.default_rng(int(seed))
    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)

    aniso_x = float(spec.get("anisoX", 1.0))
    aniso_y = float(spec.get("anisoY", 1.0))
    collar_enabled = bool(spec.get("poreCollarEnabled", False))
    flexion_creases = spec.get("flexionCreases", [])
    has_transverse_fissures = float(spec.get("transverseFissureDepthUm", 0.0)) > 0.0
    has_knuckle_folds = float(spec.get("knuckleFoldDepthUm", 0.0)) > 0.0
    w_rel_std = float(spec.get("weightRelStd", 0.26))

    # 1. Build 2-tier organic Laguerre site lattices (supports isotropic & elongated Langer/labial geometries!)
    gx1 = max(6, int(round(tile_mm / (spec["primarySpacingMm"] * aniso_x))))
    gy1 = max(6, int(round(tile_mm / (spec["primarySpacingMm"] * aniso_y))))
    gx2 = max(10, int(round(tile_mm / (spec["secondarySpacingMm"] * aniso_x))))
    gy2 = max(10, int(round(tile_mm / (spec["secondarySpacingMm"] * aniso_y))))

    s1x, s1y, s1w = _generate_organic_laguerre_sites(gx1, gy1, tile_mm, rng, relax_iters=2, weight_rel_std=w_rel_std, aniso_x=aniso_x, aniso_y=aniso_y)
    s2x, s2y, s2w = _generate_organic_laguerre_sites(gx2, gy2, tile_mm, rng, relax_iters=1, weight_rel_std=0.22, aniso_x=aniso_x, aniso_y=aniso_y)

    b1x, b1y, b1w = _pack_sites_into_bins(s1x, s1y, s1w, gx1, gy1, tile_mm)
    b2x, b2y, b2w = _pack_sites_into_bins(s2x, s2y, s2w, gx2, gy2, tile_mm)

    # Optional delicate transverse hydration micro-fissures (vermilion lip)
    t_bf = None
    gxf = gyf = 0
    if has_transverse_fissures:
        f_sp = float(spec["transverseFissureSpacingMm"])
        gxf = max(6, int(round(tile_mm / (f_sp * 3.8))))
        gyf = max(12, int(round(tile_mm / f_sp)))
        sfx, sfy, sfw = _generate_organic_laguerre_sites(gxf, gyf, tile_mm, rng, relax_iters=1, weight_rel_std=0.25, aniso_x=3.8, aniso_y=1.0)
        bfx, bfy, bfw = _pack_sites_into_bins(sfx, sfy, sfw, gxf, gyf, tile_mm)
        t_bf = tuple(torch.from_numpy(a).to(dev) for a in (bfx, bfy, bfw))

    # Optional organic staggered dorsal knuckle flexion fold arcs (palm_knuckle)
    t_bk = None
    gxk = gyk = 0
    kf_ax = float(spec.get("knuckleFoldAnisoX", 2.5))
    if has_knuckle_folds:
        k_sp = float(spec["knuckleFoldSpacingMm"])
        gxk = max(5, int(round(tile_mm / (k_sp * kf_ax))))
        gyk = max(8, int(round(tile_mm / k_sp)))
        skx, sky, skw = _generate_organic_laguerre_sites(gxk, gyk, tile_mm, rng, relax_iters=1, weight_rel_std=0.34, aniso_x=kf_ax, aniso_y=1.0)
        bkx, bky, bkw = _pack_sites_into_bins(skx, sky, skw, gxk, gyk, tile_mm)
        t_bk = tuple(torch.from_numpy(a).to(dev) for a in (bkx, bky, bkw))

    # Junction-seated pilosebaceous ostia (zero pores when poreKeepProb == 0)
    junctions = _extract_laguerre_triple_junctions(
        s1x, s1y, s1w,
        tile_mm=tile_mm, min_spacing_mm=spec["poreMinSpacingMm"],
        keep_prob=spec["poreKeepProb"], rng=rng,
        aniso_x=aniso_x, aniso_y=aniso_y,
    )
    n_pores = junctions.shape[0]
    if n_pores > 0:
        p_rad = rng.uniform(spec["poreRadiusMinMm"], spec["poreRadiusMaxMm"], size=n_pores).astype(np.float32)
        p_dep = rng.uniform(spec["poreDepthMinUm"], spec["poreDepthMaxUm"], size=n_pores).astype(np.float32)
        p_ang = rng.uniform(0.0, math.pi, size=n_pores).astype(np.float32)
        p_asp = rng.uniform(0.88, 1.14, size=n_pores).astype(np.float32)

        p_grid = max(8, int(round(tile_mm / max(0.32, 4.2 * max(spec["poreRadiusMaxMm"], 0.05)))))
        p_cell = tile_mm / float(p_grid)
        max_p_bin = 8
        pb_x = np.full((p_grid, p_grid, max_p_bin), -1e6, dtype=np.float32)
        pb_y = np.full((p_grid, p_grid, max_p_bin), -1e6, dtype=np.float32)
        pb_r = np.zeros((p_grid, p_grid, max_p_bin), dtype=np.float32)
        pb_d = np.zeros((p_grid, p_grid, max_p_bin), dtype=np.float32)
        pb_c = np.ones((p_grid, p_grid, max_p_bin), dtype=np.float32)
        pb_s = np.zeros((p_grid, p_grid, max_p_bin), dtype=np.float32)
        pb_a = np.ones((p_grid, p_grid, max_p_bin), dtype=np.float32)
        p_cnt = np.zeros((p_grid, p_grid), dtype=np.int32)
        for i in range(n_pores):
            cx = int(math.floor(junctions[i, 0] / p_cell)) % p_grid
            cy = int(math.floor(junctions[i, 1] / p_cell)) % p_grid
            c = p_cnt[cy, cx]
            if c < max_p_bin:
                pb_x[cy, cx, c] = junctions[i, 0]
                pb_y[cy, cx, c] = junctions[i, 1]
                pb_r[cy, cx, c] = p_rad[i]
                pb_d[cy, cx, c] = p_dep[i]
                pb_c[cy, cx, c] = math.cos(float(p_ang[i]))
                pb_s[cy, cx, c] = math.sin(float(p_ang[i]))
                pb_a[cy, cx, c] = p_asp[i]
                p_cnt[cy, cx] = c + 1
        p_occ = int(max(1, p_cnt.max()))
        t_pb = tuple(torch.from_numpy(a[:, :, :p_occ].copy()).to(dev) for a in (pb_x, pb_y, pb_r, pb_d, pb_c, pb_s, pb_a))
    else:
        p_grid = 0
        empty_p = torch.zeros((1, 1, 0), device=dev, dtype=torch.float32)
        t_pb = (empty_p,) * 7

    t_b1 = tuple(torch.from_numpy(a).to(dev) for a in (b1x, b1y, b1w))
    t_b2 = tuple(torch.from_numpy(a).to(dev) for a in (b2x, b2y, b2w))

    curl_modes = tuple(torch.from_numpy(a).to(dev) for a in _build_periodic_curl_harmonics(tile_mm, rng, spec["curlAmpMm"]))
    meander_x_modes = _make_periodic_scalar_modes(tile_mm, 0.22, 0.55, 16, rng, dev, decay_exp=1.0)
    meander_y_modes = _make_periodic_scalar_modes(tile_mm, 0.22, 0.55, 16, rng, dev, decay_exp=1.0)
    fade_modes = _make_periodic_scalar_modes(tile_mm, 0.65, 2.20, 20, rng, dev)
    rgh_modes = _make_periodic_scalar_modes(tile_mm, 0.18, 1.10, 18, rng, dev)

    velvet_full_t = float(spec["microVelvetUm"]) * _fft_bandpass_noise_t2(
        size, tile_mm, f_lo_cmm=2.6, f_hi_cmm=9.5, slope=0.95, rng=rng, device=dev,
    )

    th1 = math.radians(float(spec["langerAxis1Deg"]))
    th2 = math.radians(float(spec["langerAxis2Deg"]))
    ax1_x, ax1_y = math.cos(th1), math.sin(th1)
    ax2_x, ax2_y = math.cos(th2), math.sin(th2)
    dw_fl1 = float(spec.get("dirWeightFloor1", 0.42))
    dw_fl2 = float(spec.get("dirWeightFloor2", 0.35))

    # 2. Evaluate height (um), soft sulcus depth (um), pore depth (um), and optional collar in 512^2 tiles
    h_um_t = torch.empty((size, size), device=dev, dtype=torch.float32)
    sulcus_um_t = torch.empty((size, size), device=dev, dtype=torch.float32)
    pore_um_t = torch.empty((size, size), device=dev, dtype=torch.float32)
    collar_w_t = torch.empty((size, size), device=dev, dtype=torch.float32) if collar_enabled else None
    rgh_jit_t = torch.empty((size, size), device=dev, dtype=torch.float32)

    tile_sz = min(512, size)
    sech_p = float(spec["sechPower"])
    w1, d1 = float(spec["primaryWidthMm"]), float(spec["primaryDepthUm"])
    w2, d2 = float(spec["secondaryWidthMm"]), float(spec["secondaryDepthUm"])
    base_top_um = 0.85 * height_range_um
    collar_rim_um = float(spec.get("poreCollarRimUm", 0.0))

    with torch.no_grad():
        for y0 in range(0, size, tile_sz):
            y1 = min(size, y0 + tile_sz)
            vy = ((torch.arange(y0, y1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(-1, 1)
            for x0 in range(0, size, tile_sz):
                x1 = min(size, x0 + tile_sz)
                ux = ((torch.arange(x0, x1, device=dev, dtype=torch.float32) + 0.5) / float(size)).view(1, -1)
                u_tile = ux.expand(y1 - y0, x1 - x0)
                v_tile = vy.expand(y1 - y0, x1 - x0)

                dx_c, dy_c = _eval_periodic_field_tile(u_tile, v_tile, curl_modes, tile_mm)
                dx_m = float(spec["microMeanderMm"]) * _eval_periodic_scalar_modes(u_tile, v_tile, *meander_x_modes)
                dy_m = float(spec["microMeanderMm"]) * _eval_periodic_scalar_modes(u_tile, v_tile, *meander_y_modes)
                xw = torch.remainder(u_tile * tile_mm + dx_c + dx_m, tile_mm)
                yw = torch.remainder(v_tile * tile_mm + dy_c + dy_m, tile_mm)

                dist1, cush1, etx1, ety1 = _eval_laguerre_edge_dist_tile(xw, yw, *t_b1, gx1, gy1, tile_mm, aniso_x, aniso_y, search_r=2)
                dist2, _, etx2, ety2 = _eval_laguerre_edge_dist_tile(xw, yw, *t_b2, gx2, gy2, tile_mm, aniso_x, aniso_y, search_r=2)

                align1_a = (etx1 * ax1_x + ety1 * ax1_y) ** 2
                align1_b = (etx1 * ax2_x + ety1 * ax2_y) ** 2
                dir_w1 = dw_fl1 + (1.0 - dw_fl1) * torch.maximum(align1_a, 0.90 * align1_b)

                align2_a = (etx2 * ax1_x + ety2 * ax1_y) ** 2
                align2_b = (etx2 * ax2_x + ety2 * ax2_y) ** 2
                dir_w2 = dw_fl2 + (1.0 - dw_fl2) * torch.maximum(align2_a, 0.90 * align2_b)

                fade_f = _eval_periodic_scalar_modes(u_tile, v_tile, *fade_modes)
                fade_w = (0.68 + 0.32 * torch.tanh(0.85 * fade_f)).clamp(0.28, 1.08)

                p1 = torch.pow(1.0 / torch.cosh((dist1 / w1).clamp_max(8.0)), sech_p)
                p2 = torch.pow(1.0 / torch.cosh((dist2 / w2).clamp_max(8.0)), sech_p)

                s1_um = d1 * dir_w1 * fade_w * p1
                s2_um = d2 * dir_w2 * fade_w * p2 * (1.0 - 0.55 * p1)
                sulc_um = s1_um + s2_um

                # Optional delicate transverse hydration micro-fissures (vermilion lip)
                if t_bf is not None:
                    dist_f, _, etxf, _ = _eval_laguerre_edge_dist_tile(xw, yw, *t_bf, gxf, gyf, tile_mm, 3.8, 1.0, search_r=2)
                    pf = torch.pow(1.0 / torch.cosh((dist_f / float(spec["transverseFissureWidthMm"])).clamp_max(8.0)), 2.2)
                    sulc_um = sulc_um + float(spec["transverseFissureDepthUm"]) * (etxf * etxf) * pf * (1.0 - 0.70 * p1)

                # Optional dominant transverse flexion creases (legacy explicit or organic staggered knuckle fold arcs!)
                flex_um = _eval_flexion_creases_tile(u_tile, v_tile, flexion_creases, tile_mm, fade_w)
                if t_bk is not None:
                    dist_k, _, etxk, _ = _eval_laguerre_edge_dist_tile(xw, yw, *t_bk, gxk, gyk, tile_mm, kf_ax, 1.0, search_r=2)
                    pk = torch.pow(1.0 / torch.cosh((dist_k / float(spec["knuckleFoldWidthMm"])).clamp_max(8.0)), 1.95)
                    # Emphasize horizontal flexion arcs (etxk^2) with organic modulation along X
                    flex_um = torch.maximum(flex_um, float(spec["knuckleFoldDepthUm"]) * (0.20 + 0.80 * (etxk * etxk)) * fade_w * pk)
                if flexion_creases or t_bk is not None:
                    sulc_um = sulc_um + flex_um - 0.35 * torch.minimum(sulc_um, flex_um)

                p_um, rim_um, c_w = _eval_pores_tile(
                    xw, yw, *t_pb, p_grid, tile_mm,
                    collar_enabled=collar_enabled, collar_rim_um=collar_rim_um,
                )
                if flexion_creases or t_bk is not None:
                    p_um = p_um * (1.0 - (flex_um / 22.0).clamp(0.0, 0.85))

                cavity_um = sulc_um + p_um - 0.28 * torch.minimum(sulc_um, p_um)
                h_tile = (
                    base_top_um
                    + float(spec["plateauCushionUm"]) * cush1
                    + rim_um
                    + velvet_full_t[y0:y1, x0:x1]
                    - cavity_um
                ).clamp(1.0, height_range_um - 1.0)

                h_um_t[y0:y1, x0:x1] = h_tile
                sulcus_um_t[y0:y1, x0:x1] = sulc_um
                pore_um_t[y0:y1, x0:x1] = p_um
                if collar_w_t is not None:
                    collar_w_t[y0:y1, x0:x1] = c_w
                rgh_jit_t[y0:y1, x0:x1] = float(spec["roughMicroStd"]) * _eval_periodic_scalar_modes(u_tile, v_tile, *rgh_modes)

        # 3. Physical Height [0, 1], Exact OpenGL Normals, Whisper-Soft 16-Azimuth Horizon AO
        h_mm_t = h_um_t * 1e-3
        h01_t = (h_um_t / height_range_um).clamp(0.0, 1.0)

        dx_mm = tile_mm / float(size)
        dh_du = (torch.roll(h_mm_t, -1, dims=1) - torch.roll(h_mm_t, 1, dims=1)) / (2.0 * dx_mm)
        dh_dv = (torch.roll(h_mm_t, -1, dims=0) - torch.roll(h_mm_t, 1, dims=0)) / (2.0 * dx_mm)
        nx_t = -dh_du
        ny_t = +dh_dv
        inv_len = torch.rsqrt(nx_t * nx_t + ny_t * ny_t + 1.0)
        nx_t = nx_t * inv_len
        ny_t = ny_t * inv_len
        nz_t = inv_len

        ao_t = _compute_horizon_ao_t2(
            h_mm_t, tile_mm=tile_mm,
            n_az=int(spec["aoAzimuths"]), max_r_mm=float(spec["aoMaxRadiusMm"]),
            power=float(spec["aoPower"]), floor=float(spec["aoFloor"]),
        )

        # 4. Physically Coupled Roughness (with non-monotone perifollicular sebum collar on sebaceous_tzone!)
        sulc_norm = (sulcus_um_t / max(d1, 1.0)).clamp(0.0, 1.0)
        pore_norm = (pore_um_t / max(float(spec.get("poreDepthMaxUm", 25.0)), 1.0)).clamp(0.0, 1.0)
        rgh_t = (
            float(spec["plateauRoughBase"])
            + float(spec["roughCavityGain"]) * (1.0 - ao_t)
            + float(spec["roughSulcusGain"]) * sulc_norm
            + rgh_jit_t
        )
        if collar_enabled and collar_w_t is not None:
            # Non-monotone lipid collar: drops cleanly to glossy 0.30-0.36 around rim, jumps to matte 0.68-0.78 inside throat!
            throat_w = (((pore_norm - 0.18) / 0.62).clamp(0.0, 1.0) ** 0.85)
            collar_eff = (collar_w_t * (1.0 - throat_w)).clamp(0.0, 1.0)
            collar_tgt = float(spec.get("collarRoughTarget", 0.295)) + 0.4 * rgh_jit_t
            rgh_t = rgh_t * (1.0 - collar_eff) + collar_tgt * collar_eff
            rgh_t = rgh_t + float(spec.get("throatRoughBoost", 0.32)) * throat_w
        rgh_t = rgh_t.clamp(float(spec.get("roughMin", 0.26)), float(spec.get("roughMax", 0.80)))

        # 5. Realistic 0.500-Centered High-Pass MicroLuma (organic living epidermal mottle + soft pore/crease depth)
        mottle_y = _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.38, f_hi_cmm=3.60, slope=0.85, rng=rng, device=dev)
        mottle_co = _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.40, f_hi_cmm=2.60, slope=0.90, rng=rng, device=dev)
        mottle_cg = _fft_bandpass_noise_t2(size, tile_mm, f_lo_cmm=0.40, f_hi_cmm=2.60, slope=0.90, rng=rng, device=dev)

        raw_luma = -0.040 * pore_norm - 0.011 * sulc_norm + 0.022 * mottle_y + 0.018 * (ao_t - ao_t.mean())
        hp_luma = _fft_highpass_t2(raw_luma, tile_mm=tile_mm, cutoff_cyc_per_mm=float(spec["microLumaHighpassCycPerMm"]))
        q_sub = hp_luma[::2, ::2].reshape(-1)
        p99 = float(torch.quantile(q_sub, 0.99).item())
        p01 = float(torch.quantile(q_sub, 0.01).item())
        cur_span = max(p99 - p01, 1e-5)
        y_delta = hp_luma * (float(spec["microLumaRangeP99P01"]) / cur_span)
        y_srgb = (0.5 + y_delta).clamp(0.10, 0.90)
        y_srgb = (y_srgb - (y_srgb.mean() - 0.5)).clamp(0.0, 1.0)

        co_hp = float(spec["microChromaCoAmp"]) * _fft_highpass_t2(mottle_co + 0.35 * pore_norm, tile_mm=tile_mm, cutoff_cyc_per_mm=0.35)
        cg_hp = float(spec["microChromaCgAmp"]) * _fft_highpass_t2(mottle_cg, tile_mm=tile_mm, cutoff_cyc_per_mm=0.35)
        t_yc = y_srgb - 0.5 * cg_hp
        alb_r = (t_yc + 0.5 * co_hp).clamp(0.0, 1.0)
        alb_g = (y_srgb + 0.5 * cg_hp).clamp(0.0, 1.0)
        alb_b = (t_yc - 0.5 * co_hp).clamp(0.0, 1.0)

        # Source masks for exact source-masked Gate 1 & zone-specific evaluation
        pore_mask_t = (pore_um_t > float(spec.get("poreMaskUm", 2.0)))
        sulcus_mask_t = (sulcus_um_t > float(spec.get("sulcusMaskUm", 2.45))) & (~pore_mask_t)
        plateau_mask_t = (~pore_mask_t) & (~sulcus_mask_t)
        collar_mask_t = (collar_w_t > 0.45) & (~pore_mask_t) if (collar_enabled and collar_w_t is not None) else None

        albedo_np = torch.stack([alb_r, alb_g, alb_b], dim=-1).cpu().numpy()
        normal_gl_np = torch.stack([nx_t, ny_t, nz_t], dim=-1).cpu().numpy()
        normal_enc_np = np.clip(normal_gl_np * 0.5 + 0.5, 0.0, 1.0)
        rough_np = rgh_t.cpu().numpy()
        ao_np = ao_t.cpu().numpy()
        height_np = h01_t.cpu().numpy()
        arm_np = np.stack([ao_np, rough_np, np.zeros_like(ao_np)], axis=-1)

        plateau_u8 = plateau_mask_t.to(torch.uint8).cpu().numpy()
        sulcus_u8 = sulcus_mask_t.to(torch.uint8).cpu().numpy()
        pore_u8 = pore_mask_t.to(torch.uint8).cpu().numpy()
        collar_u8 = collar_mask_t.to(torch.uint8).cpu().numpy() if collar_mask_t is not None else None

    # 6. Write lossless 16-bit PNG PBR maps + masks + meta.json + manifest.json
    save_png16(str(out_path / "albedo.png"), albedo_np)
    save_png16(str(out_path / "normal.png"), normal_enc_np)
    save_png16(str(out_path / "roughness.png"), rough_np)
    save_png16(str(out_path / "ao.png"), ao_np)
    save_png16(str(out_path / "height.png"), height_np)
    save_png16(str(out_path / "arm.png"), arm_np)

    mask_dict = {"plateau": plateau_u8, "sulcus": sulcus_u8, "pore": pore_u8}
    if collar_u8 is not None:
        mask_dict["collar"] = collar_u8
    np.savez_compressed(str(out_path / "masks.npz"), **mask_dict)
    masks_rgb = np.stack([plateau_u8 * 255, sulcus_u8 * 255, pore_u8 * 255], axis=-1)
    save_png8(str(out_path / "masks.png"), masks_rgb)

    if explicit_normal_range is None:
        stride_nr = max(1, size // 1024)
        abs_nxy_sub = np.maximum(
            np.abs(normal_gl_np[::stride_nr, ::stride_nr, 0]),
            np.abs(normal_gl_np[::stride_nr, ::stride_nr, 1]),
        )
        p9995_val = float(np.quantile(abs_nxy_sub, 0.9995))
        normal_range = round(min(1.0, max(0.25, p9995_val * 1.05)), 2)
    else:
        normal_range = explicit_normal_range

    stats = compute_source_stats(
        albedo_np, normal_gl_np, rough_np, ao_np, height_np,
        plateau_u8, sulcus_u8, pore_u8,
        tile_mm=tile_mm, height_range_um=height_range_um, normal_range=normal_range,
        collar_mask=collar_u8,
    )

    elapsed = time.perf_counter() - t0
    meta = {
        "id": spec["id"],
        "label": spec["label"],
        "category": spec["category"],
        "zone": spec["zone"],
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
        "hasSebumCollar": collar_enabled,
        "poreCount": int(n_pores),
        "poreDensityPerCm2": round(float(n_pores) / ((tile_mm / 10.0) ** 2), 1),
        "files": {
            "albedo": "albedo.png",
            "normal": "normal.png",
            "roughness": "roughness.png",
            "ao": "ao.png",
            "height": "height.png",
            "arm": "arm.png",
            "masksNpz": "masks.npz",
            "masksPng": "masks.png",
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
                "suite": "skin",
                "category": "skin",
                "zone": spec["zone"],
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
    ap = argparse.ArgumentParser(description="Synth-6K MIT Histological Epidermal Micro-Relief Generator")
    ap.add_argument("--preset", default="skin_fine_young", choices=sorted(SKIN_PRESETS.keys()))
    ap.add_argument("--out-dir", required=True, help="Output directory for 16-bit PNG maps, masks, meta.json & manifest.json")
    ap.add_argument("--size", type=int, default=4096, help="Output square resolution (default 4096)")
    ap.add_argument("--tile-mm", type=float, default=None, help="Physical tile width in mm (default 20.0)")
    ap.add_argument("--height-range-um", type=float, default=None, help="Physical peak-to-valley height range in micrometers")
    ap.add_argument("--normal-range", type=float, default=None, help="Recommended runtime normalRange metadata")
    ap.add_argument("--seed", type=int, default=6701, help="Deterministic RNG seed")
    ap.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    args = ap.parse_args()

    meta = generate_skin_dataset(
        preset_name=args.preset,
        out_dir=args.out_dir,
        size=args.size,
        tile_mm=args.tile_mm,
        seed=args.seed,
        height_range_um=args.height_range_um,
        normal_range=args.normal_range,
        device=args.device,
    )
    st = meta["sourceStats"]
    collar_str = (
        f" | collar={st['collarAreaPct']}% (collarRgh={st['collarRoughMean']}, throatRgh={st['throatRoughMean']}, delta=+{st['collarRoughContrast']})"
        if "collarRoughMean" in st else ""
    )
    print(
        f"[s6k-gen-skin] {meta['id']} ({meta['resolution']}^2, {meta['physicalTileMm']} mm, "
        f"{meta['poreCount']} pores = {meta['poreDensityPerCm2']}/cm^2) in {meta['generateSec']}s:\n"
        f"  Gate1: plateauRMS={st['plateauRmsTiltDeg']}deg (top60={st['top60RmsTiltDeg']}deg), "
        f"sulcus={st['sulcusAreaPct']}%, pore={st['poreAreaPct']}%, "
        f"PSD[0.50..2.00]={st['psdMidRatio050To200CycMm']}, aniso={st['fftAnisotropyRatio']}x ({st['fftDominantGrooveAxis']})\n"
        f"  Gate2: corr(N,grad_gl)={st['corrNxyGradGl']}, corr(H,AO)={st['corrHeightPoreAo']}, "
        f"corr(-divN,concav)={st['corrNegDivNConcavity']}, corr(AO,Rgh)={st['corrPoreAoRoughness']}, "
        f"plateauRgh={st['plateauRoughMean']}+/-{st['plateauRoughStd']}{collar_str}\n"
        f"  Gate3: meanRGB={st['albedoMeanSrgb']}, meanCo={st['albedoMeanCo']}, meanCg={st['albedoMeanCg']}, "
        f"P99-P01={st['microLumaP99MinusP01']}, LF(<0.25c/mm)={st['microLumaLowFreqBelow025CycMmRatio']}\n"
        f"  Gate4: maxOffOriginAutocorr(H+V incl)={st['maxOffOriginAutocorr']} | p9995={st['normalP9995AbsNxy']} -> NR={meta['recommendedNormalRange']} (clip={st['normalClipPctAtNormalRange']}%)",
        flush=True,
    )


if __name__ == "__main__":
    main()
