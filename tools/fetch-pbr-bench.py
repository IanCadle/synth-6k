#!/usr/bin/env python3
"""
Fetch & verify 100%-public photorealistic CC0-1.0 4K PBR scan sets (Diffuse + Normal GL + ARM + optional Cutout/Emissive)
for the Synth-6K Universal Material Benchmark.

- Zero local/private paths: every single scan traces directly to a public Poly Haven or AmbientCG CC0-1.0 asset page,
  direct download URL, and verified SHA-256 (plus upstream MD5 on Poly Haven assets).
- Includes visually-audited Tier-1 Classic (5 KiB stochastic NCA) suitability ratings ("good" | "usable" | "unsuitable")
  and 1-line visual explanations for every benchmark material.
"""
import concurrent.futures
import hashlib
import json
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "datasets" / "pbr-bench"
UA = {"User-Agent": "Synth6K-Benchmark/6.0 (CC0-1.0 reproducible benchmark)"}

# Visually audited Tier-1 Classic (~5.2 KiB stochastic NCA) suitability ratings & honest 1-line visual reasons
TIER1_SUITABILITY = {
    # 17 "good" — stationary stochastic/organic or 1D-corrugated materials that synthesize convincingly at ~5.2 KiB
    "basalt_rock":      ("good",       "Fine dark mineral grain, micro-pits, and roughness match the scan closely with natural seed variation."),
    "volc_cliff":       ("good",       "Stratified rusty volcanic crag texture and surface relief synthesize cleanly without tiling seams."),
    "moss_rock":        ("good",       "Patchy white-green lichen colonies and dark rock crevices reproduce convincing organic clumping."),
    "sand_dry":         ("good",       "Granular coastal sand and scattered shell/pebble grit synthesize naturally at any seed."),
    "sand_wet":         ("good",       "Damp compacted coastal grit and fine pore relief match the scan's tone and roughness well."),
    "jungle_leaf":      ("good",       "Dense stochastic ground litter of small grass blades and twigs suits stationary synthesis well."),
    "reef_coral":       ("good",       "Irregular porous coral rubble and shell fragments reproduce convincing stochastic relief."),
    "oak_bark":         ("good",       "Deep vertical bark fissures and mossy crevices hold crisp directional structure and cavity AO."),
    "cracked_concrete": ("good",       "Weathered concrete flaking and stochastic surface pitting synthesize naturally across seeds."),
    "asphalt":          ("good",       "Aggregate road grit, tar binder, and fine surface cracks synthesize convincingly."),
    "coarse_rust":      ("good",       "Mottled iron-oxide corrosion patches and metallic/dielectric roughness variation read naturally."),
    "corrugated_iron":  ("good",       "Single-axis vertical corrugation ribs lock cleanly to the harmonic carrier with realistic rust streaks."),
    "brown_leather":    ("good",       "Isotropic pebbled leather grain and pore specular highlights match the 4K scan closely."),
    "cracked_mud":      ("good",       "Polygonal desiccation mud plates and dark crack networks form realistic Voronoi-like cells."),
    "snow":             ("good",       "Soft wind-sculpted snow drifts and subtle dark grit specks synthesize cleanly."),
    "grass_turf":       ("good",       "Dense chaotic turf blades and botanical translucency read well at mid/far view distances."),
    "molten_lava":      ("good",       "Ropy pahoehoe basalt crust and glowing HDR magma fissures synthesize convincing cracks with zero cold-crust leak."),

    # 11 "usable" — recognizable at mid-distance, but noticeable Tier-1 scale drift, wavy joints, or softened features up close
    "pebbles":          ("usable",     "Rounded stones and deep cavity AO look plausible, but synthesized pebbles are ~1.5-2x larger than the scan."),
    "pier_wood":        ("usable",     "Vertical plank seams and weathered wood tone hold alignment, though fine wood fibers and knots are softened."),
    "palm_bark":        ("usable",     "Fibrous bark texture is recognizable, but loses the scan's distinct horizontal leaf-scar ring spacing."),
    "red_brick":        ("usable",     "Running-bond brick courses align to the periodic carrier, but individual brick edges wobble slightly."),
    "cobblestone":      ("usable",     "Packed rounded cobbles tile without seams, but lose the scan's curved fan-arc paving pattern and uniform sizing."),
    "clay_roof_tiles":  ("usable",     "Vertical barrel-tile ribs lock to the periodic carrier, but horizontal overlap joints blur into soft dark bands."),
    "terracotta_tiles": ("usable",     "Square tile grid and grout lines lock to the 2D harmonic lattice, though grout intersections wobble up close."),
    "oak_planks":       ("usable",     "Smooth oak tone and sheen work for background floors, but plank joint lines and cathedral grain are overly soft."),
    "damaged_plaster":  ("usable",     "Peeling plaster patches and exposed brick color contrast read at a distance, but exposed bricks lose sharp corners."),
    "denim_fabric":     ("usable",     "Fine diagonal twill micro-weave works as uniform blue cloth, though the scan's macro vertical seam stitch is lost."),
    "brushed_steel":    ("usable",     "Anisotropic metallic grazing highlights work, but 1:1 close-up shows faint wavy ripples instead of straight scratches."),

    # 6 "unsuitable" (+ danger_sign) — 5 KiB Tier-1 NCA visibly breaks the defining geometric motif, long-range vein, or text
    "ornate_mosaic":    ("unsuitable", "Intricate painted Azulejo floral motifs collapse into ink-like blobs; use Tier 2 Blueprint or Tier 3 NTC."),
    "tartan_plaid":     ("unsuitable", "Multi-color Scottish tartan overcheck loses its yellow/black stripe hierarchy; use Tier 2 Blueprint or Tier 3 NTC."),
    "veined_marble":    ("unsuitable", "Loses both the rectilinear cut-stone slab joints and thin long-range calcite veins; use Tier 2 Blueprint or Tier 3 NTC."),
    "herringbone_wood": ("unsuitable", "90-degree interlocking herringbone parquet blocks blur into indistinct diagonal smudges; use Tier 2 Blueprint or Tier 3 NTC."),
    "metal_plate":      ("unsuitable", "Non-stationary welded seam, rivets, and sharp linear scratches dissolve into periodic vertical smudges."),
    "chainlink_fence":  ("unsuitable", "Cutout grid holds at a distance, but over/under woven steel wire crossings blur into wavy bars at 1:1 close-up."),
    "danger_sign":      ("unsuitable", "Non-tiling warning typography, icon, and border frame require Tier 3 NTC with borderMode='clamp'."),

    # Additional uw-v6 material overrides/additions
    "hemp_rope":        ("usable",     "Diagonal rope twist pitch can align to a 1D carrier, but braided strand crispness favors Tier 2 Blueprint."),
    "forest_loam":      ("good",       "Stochastic tropical forest humus, rootlets, and decomposed leaf litter suit stationary synthesis well."),
}

# 28 Public Poly Haven CC0-1.0 4K PBR sets: (local_id, polyhaven_id, category, label, fallback_ids)
# Note: First 10 entries are exact bit-for-bit MD5 matches tracing the original 10 coastal benchmark scans to public Poly Haven URLs!
POLYHAVEN_SETS = [
    ("basalt_rock",      "seaside_rock",          "mineral",       "Seaside Basalt Rock",        []),
    ("volc_cliff",       "rock_face",             "mineral",       "Volcanic Cliff Face",        []),
    ("moss_rock",        "lichen_rock",           "organic",       "Lichen & Moss Rock",         []),
    ("sand_dry",         "coast_sand_01",         "granular",      "Dry Coastal Sand",           []),
    ("sand_wet",         "coast_sand_02",         "granular",      "Wet Coastal Grit",           []),
    ("pebbles",          "dry_river_pebbles",     "granular",      "Dry River Pebbles",          []),
    ("pier_wood",        "old_planks_02",         "wood",          "Weathered Pier Planks",      []),
    ("palm_bark",        "palm_tree_bark",        "organic",       "Fibrous Palm Bark",          []),
    ("jungle_leaf",      "leafy_grass",           "organic",       "Leafy Jungle Ground",        []),
    ("reef_coral",       "coral_ground_02",       "organic",       "Porous Coral Ground",        []),
    ("red_brick",        "castle_brick_02_red",   "masonry",       "Red Castle Brick Wall",      ["brick_wall_001", "brick_4"]),
    ("cobblestone",      "cobblestone_02",        "masonry",       "Cobblestone Pavement",       ["cobblestone_01", "cobblestone_03"]),
    ("clay_roof_tiles",  "clay_roof_tiles",       "masonry",       "Curved Clay Roof Tiles",     ["clay_roof_tiles_02"]),
    ("terracotta_tiles", "terracotta_floor_tiles","masonry",       "Terracotta Floor Tiles",     ["brown_floor_tiles"]),
    ("herringbone_wood", "herringbone_parquet",   "wood",          "Herringbone Parquet Floor",  ["diagonal_parquet", "rectangular_parquet"]),
    ("oak_planks",       "oak_wood_planks",       "wood",          "Architectural Oak Planks",   ["wood_planks"]),
    ("oak_bark",         "bark_brown_02",         "organic",       "Deep-Fissured Tree Bark",    ["bark_brown_01", "bark_willow"]),
    ("cracked_concrete", "cracked_concrete_wall", "architectural", "Cracked Concrete Wall",      ["cracked_concrete", "chipped_concrete"]),
    ("damaged_plaster",  "damaged_plaster",       "architectural", "Damaged Peeling Plaster",    ["blue_plaster_weathered", "grey_plaster"]),
    ("asphalt",          "asphalt_02",            "architectural", "Weathered Asphalt Road",     ["asphalt_01", "asphalt_04"]),
    ("coarse_rust",      "rust_coarse_01",        "metal",         "Coarse Corroded Rust",       ["green_metal_rust"]),
    ("corrugated_iron",  "rusty_corrugated_iron", "metal",         "Rusty Corrugated Iron",      ["corrugated_iron", "worn_corrugated_iron"]),
    ("metal_plate",      "blue_metal_plate",      "metal",         "Painted Scratched Metal",    ["metal_plate", "metal_plate_02"]),
    ("denim_fabric",     "denim_fabric",          "fabric",        "Woven Denim Fabric",         ["denim_fabric_03", "denim_fabric_04"]),
    ("brown_leather",    "brown_leather",         "fabric",        "Pebbled Brown Leather",      ["leather_red_02", "fabric_leather_01"]),
    ("veined_marble",    "marble_01",             "mineral",       "Polished Veined Marble",     ["marble_cliff_01"]),
    ("cracked_mud",      "mud_cracked_dry_03",    "granular",      "Desiccation Cracked Mud",    ["cracked_red_ground"]),
    ("snow",             "snow_02",               "granular",      "Sculpted Snow Surface",      ["snow_03", "snow_01"]),
]

# AmbientCG CC0-1.0 4K PBR sets: (local_id, ambientcg_id, category, label, suite, fallbacks)
AMBIENTCG_SETS = [
    ("grass_turf",       "Grass004",  "organic", "Lush Coastal Grass Turf",              "v4-core",    []),
    # Synth-6K v5.0 Unseen Real CC0-1.0 4K Torture-Test Suite (strictly held out from s6k_meta_prior.pt!)
    ("chainlink_fence",  "Fence007A", "cutout",  "Woven Steel Chain-Link & Grate Fence", "v5-torture", ["Fence005", "MetalWalkway010"]),
    ("molten_lava",      "Lava002",   "emissive","Glowing Volcanic Basalt & Magma",      "v5-torture", ["Lava001", "Lava004"]),
    ("tartan_plaid",     "Fabric052", "fabric",  "Multi-Harmonic Scottish Tartan Plaid", "v5-torture", ["Fabric054", "Fabric050"]),
    ("ornate_mosaic",    "Tiles103",  "masonry", "Ornate Glazed Azulejo Ceramic Mosaic", "v5-torture", ["Tiles099", "Tiles131"]),
    ("brushed_steel",    "Metal009",  "metal",   "Directional Brushed Stainless Steel",  "v5-torture", ["Metal011", "Metal012"]),
]

# Synth-6K v6.0 Non-Tiling 4K Hero Typography / Signage PBR Suite (saved in datasets/pbr-bench/v6-hero/, borderMode="clamp")
V6_HERO_SETS = [
    ("danger_sign",      "PaintedMetal017", "metal", "Weathered Painted Metal Danger Sign (4K Typography)", "v6-hero", ["ManholeCover009", "ManholeCover001"]),
]

# Ultra Water v6.0 Photorealism Overhaul — 6 Visually-Verified Real 4K CC0 Replacement/New Scans (saved in datasets/pbr-bench/uw-v6/)
UW_V6_POLYHAVEN_SETS = [
    ("sand_wet",         "damp_beach_sand", "granular", "Damp Wet Coastal Beach Sand",                      ["coast_sand_01", "beach_sand_02"]),
]

UW_V6_AMBIENTCG_SETS = [
    ("sand_dry",         "Ground054",       "granular", "Macro Golden Coastal Quartz Beach Sand",           "uw-v6", ["Ground093A"]),
    ("reef_coral",       "Sponge002",       "organic",  "Porous Marine Coral & Sponge Colony",              "uw-v6", ["Rock035"]),
    ("jungle_leaf",      "Leaf001",         "organic",  "Tropical Broadleaf Lamina & Veins (Midrib T2)",    "uw-v6", ["LeafSet023"]),
    ("hemp_rope",        "Rope001",         "fabric",   "Twisted Natural Nautical Hemp Rope",               "uw-v6", ["Fabric030"]),
    ("forest_loam",      "Ground048",       "organic",  "Tropical Jungle Forest Floor Loam & Roots",        "uw-v6", ["Ground037"]),
]

UW_V6_DEVIGNETTE_IDS = {"sand_dry", "sand_wet", "forest_loam"}


def make_leaf001_t2_lamina_4k(arr: np.ndarray, is_normal_gl: bool = False, out_n: int = 4096, overlap: int = 384) -> np.ndarray:
    """
    Extracts the 100%-opaque 1:1 square interior leaf lamina (x=542..1582, y=1780..2820, aspect=1.000) from AmbientCG Leaf001,
    rotates 90 deg CW so the unbroken central midrib runs dead-horizontally along v = 0.500 from stem (u=0) to tip (u=1)
    matching Ultra Water leaves.mjs, rotates OpenGL tangent-space normals (nx', ny') = (+ny, -nx), and applies an exact
    overlap-add sinusoidal T^2 cross-fade rolled to the outer margins for both single-blade UV mapping and canopy tiling.
    """
    h0, w0 = arr.shape[:2]
    sx, sy = w0 / 4096.0, h0 / 4096.0
    x0, x1 = int(round(542 * sx)), int(round(1582 * sx))
    y0, y1 = int(round(1780 * sy)), int(round(2820 * sy))
    crop = arr[y0:y1, x0:x1]
    rot = np.rot90(crop, k=3)
    ext_n = out_n + overlap
    if rot.ndim == 2:
        pil_im = Image.fromarray(rot, mode="L").resize((ext_n, ext_n), Image.Resampling.LANCZOS)
        ext = np.asarray(pil_im, dtype=np.float32)
    else:
        pil_im = Image.fromarray(rot, mode="RGB").resize((ext_n, ext_n), Image.Resampling.LANCZOS)
        ext = np.asarray(pil_im, dtype=np.float32)

    if is_normal_gl:
        n = ext * (2.0 / 255.0) - 1.0
        ext = np.stack([n[:, :, 1], -n[:, :, 0], n[:, :, 2]], axis=-1)

    t = (np.arange(overlap, dtype=np.float32) + 0.5) / float(overlap)
    alpha = 0.5 - 0.5 * np.cos(np.pi * t)

    ay = alpha[:, None, None] if ext.ndim == 3 else alpha[:, None]
    y_fold = ext[:out_n].copy()
    y_fold[:overlap] = ay * ext[:overlap] + (1.0 - ay) * ext[out_n:out_n + overlap]

    ax = alpha[None, :, None] if ext.ndim == 3 else alpha[None, :]
    xy_fold = y_fold[:, :out_n].copy()
    xy_fold[:, :overlap] = ax * y_fold[:, :overlap] + (1.0 - ax) * y_fold[:, out_n:out_n + overlap]

    half_b = overlap // 2
    fine_midrib_shift_y = -int(round(23 * (out_n / 4096.0)))
    out = np.roll(np.roll(xy_fold, shift=-half_b + fine_midrib_shift_y, axis=0), shift=-half_b, axis=1)

    if is_normal_gl:
        nlen = np.sqrt(np.maximum(np.sum(out * out, axis=-1, keepdims=True), 1e-12))
        out = out / nlen
        return np.clip(np.round((out * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
    return np.clip(np.round(out), 0, 255).astype(np.uint8)


def balance_sponge002_reef_ivory_4k(d_arr: np.ndarray) -> np.ndarray:
    """Color-balances Sponge002 porous skeletal albedo into warm bleached calcareous reef ivory/limestone (lin ≈ [0.34, 0.30, 0.23])."""
    s = np.clip(d_arr.astype(np.float32) / 255.0, 0.0, 1.0)
    lin = np.where(s <= 0.04045, s / 12.92, np.power((s + 0.055) / 1.055, 2.4))
    lum = 0.56 * lin[:, :, 0] + 0.44 * lin[:, :, 1]
    h, w = lum.shape
    lum_small = lum.reshape(256, h // 256, 256, w // 256).mean(axis=(1, 3))
    fy = np.fft.rfft2(lum_small)
    mk = np.zeros_like(fy, dtype=np.float32)
    for ky in (-2, -1, 0, 1, 2):
        for kx in (0, 1, 2):
            if kx != 0 or ky != 0:
                mk[ky % 256, kx] = 1.0
    vig_small = np.fft.irfft2(fy * mk, s=(256, 256)).astype(np.float32)
    vig_pad = np.pad(vig_small, ((1, 1), (1, 1)), mode="wrap")
    vig_4k = np.asarray(Image.fromarray(vig_pad, mode="F").resize((w + 32, h + 32), Image.Resampling.BILINEAR), dtype=np.float32)[16:h + 16, 16:w + 16]
    lum_clean = np.maximum(lum - 0.75 * vig_4k, 0.015)
    rel = lum_clean / float(lum_clean.mean())
    target_lin = np.array([0.340, 0.300, 0.230], dtype=np.float32)
    gammas = np.array([0.92, 0.98, 1.08], dtype=np.float32)
    out_lin = np.empty_like(lin)
    for c in range(3):
        ch = np.power(np.clip(rel, 0.15, 3.0), gammas[c])
        out_lin[:, :, c] = np.clip(ch * (target_lin[c] / float(ch.mean())), 0.0, 0.98)
    rg_delta = (lin[:, :, 0] / np.maximum(lum, 1e-4)) - float((lin[:, :, 0] / np.maximum(lum, 1e-4)).mean())
    out_lin[:, :, 0] = np.clip(out_lin[:, :, 0] * (1.0 + 0.12 * rg_delta), 0.0, 0.98)
    out_lin[:, :, 2] = np.clip(out_lin[:, :, 2] * (1.0 - 0.10 * rg_delta), 0.0, 0.98)
    for c in range(3):
        out_lin[:, :, c] *= (target_lin[c] / float(out_lin[:, :, c].mean()))
    out_srgb = np.where(out_lin <= 0.0031308, 12.92 * out_lin, 1.055 * np.power(np.maximum(out_lin, 1e-8), 1.0 / 2.4) - 0.055)
    return np.clip(np.round(out_srgb * 255.0), 0, 255).astype(np.uint8)


def hashes_file(p: Path) -> tuple[str, str]:
    h_sha = hashlib.sha256()
    h_md5 = hashlib.md5()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h_sha.update(chunk)
            h_md5.update(chunk)
    return h_sha.hexdigest(), h_md5.hexdigest()


def fetch_json(url: str):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def download_file(url: str, dest: Path):
    if dest.exists() and dest.stat().st_size > 10_000:
        return
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f)
    tmp.replace(dest)


def pick_channel_url(files_json: dict, keys: list[str], preferred_res=("4k", "2k")):
    for k in keys:
        if k in files_json and isinstance(files_json[k], dict):
            for res in preferred_res:
                if res in files_json[k]:
                    formats = files_json[k][res]
                    for fmt in ("jpg", "png"):
                        if fmt in formats and "url" in formats[fmt]:
                            return formats[fmt]["url"], res, fmt, formats[fmt].get("md5")
    return None, None, None, None


def attach_suitability(ent: dict) -> dict:
    rating, reason = TIER1_SUITABILITY.get(
        ent["id"],
        ("usable", "General stochastic PBR scan; verify close-up structural fidelity on Tier 1 vs Tier 2 Blueprint."),
    )
    ent["suitability"] = rating
    ent["suitabilityReason"] = reason
    return ent


def process_polyhaven_item(item, dest_dir: Path = None, rel_prefix: str = "", suite: str = "v4-core"):
    if dest_dir is None:
        dest_dir = OUT_DIR
    dest_dir.mkdir(parents=True, exist_ok=True)
    local_id, ph_id, category, label, fallbacks = item
    candidates = [ph_id] + list(fallbacks)
    for cid in candidates:
        api_url = f"https://api.polyhaven.com/files/{cid}"
        try:
            meta = fetch_json(api_url)
        except Exception as e:
            print(f"[WARN] Failed metadata for {cid}: {e}", flush=True)
            continue

        diff_url, diff_res, _, diff_md5 = pick_channel_url(meta, ["Diffuse", "diff", "col"])
        nor_url, nor_res, _, nor_md5 = pick_channel_url(meta, ["nor_gl", "Normal"])
        arm_url, arm_res, _, arm_md5 = pick_channel_url(meta, ["arm"])
        if not (diff_url and nor_url and arm_url):
            print(f"[SKIP] {cid} missing diff/nor_gl/arm ({bool(diff_url)},{bool(nor_url)},{bool(arm_url)})", flush=True)
            continue

        paths = {
            "diff": dest_dir / f"{local_id}_diff.jpg",
            "nor":  dest_dir / f"{local_id}_nor.jpg",
            "arm":  dest_dir / f"{local_id}_arm.jpg",
        }
        urls = {"diff": diff_url, "nor": nor_url, "arm": arm_url}
        upstream_md5s = {"diff": diff_md5, "nor": nor_md5, "arm": arm_md5}
        file_entries = {}
        for ch, url in urls.items():
            download_file(url, paths[ch])
            is_png_transcoded = url.lower().endswith(".png")
            if is_png_transcoded:
                im = Image.open(paths[ch]).convert("RGB")
                im.save(paths[ch], "JPEG", quality=96)
            sha256_hex, md5_hex = hashes_file(paths[ch])
            # If upstream served native JPG, verify exact MD5 match against Poly Haven API!
            if (not is_png_transcoded) and upstream_md5s[ch] and md5_hex != upstream_md5s[ch]:
                # Re-download cleanly if local file ever drifted
                paths[ch].unlink(missing_ok=True)
                download_file(url, paths[ch])
                sha256_hex, md5_hex = hashes_file(paths[ch])
                if md5_hex != upstream_md5s[ch]:
                    raise RuntimeError(f"Checksum mismatch for {local_id}:{ch} from {url} (got md5={md5_hex}, expected {upstream_md5s[ch]})")
            file_entries[ch] = {
                "name": f"{rel_prefix}{paths[ch].name}",
                "bytes": paths[ch].stat().st_size,
                "sha256": sha256_hex,
                "md5": md5_hex,
                "url": url,
            }

        with Image.open(paths["diff"]) as im:
            w, h = im.size
        total_bytes = sum(v["bytes"] for v in file_entries.values())
        print(f"[OK] {local_id:18s} (polyhaven:{cid:22s}) {w}x{h} [{diff_res}] {total_bytes/1e6:5.1f} MB [{suite}]", flush=True)
        ent = {
            "id": local_id,
            "source": f"polyhaven:{cid}",
            "sourcePageUrl": f"https://polyhaven.com/a/{cid}",
            "downloadUrl": api_url,
            "license": "CC0-1.0",
            "suite": suite,
            "category": category,
            "label": label,
            "borderMode": "wrap",
            "width": w,
            "height": h,
            "files": file_entries,
            "totalBytes": total_bytes,
        }
        if suite == "uw-v6" and local_id in UW_V6_DEVIGNETTE_IDS:
            ent["deVignette"] = True
        return attach_suitability(ent)
    raise RuntimeError(f"Could not download any candidate for {local_id}: {candidates}")


def process_ambientcg_item(item, dest_dir: Path = None, rel_prefix: str = "", border_mode: str = "wrap"):
    if dest_dir is None:
        dest_dir = OUT_DIR
    dest_dir.mkdir(parents=True, exist_ok=True)
    local_id, acg_primary, category, label, suite, fallbacks = item
    candidates = [acg_primary] + list(fallbacks)
    last_err = None

    for acg_id in candidates:
        url = f"https://ambientcg.com/get?file={acg_id}_4K-JPG.zip"
        page_url = f"https://ambientcg.com/view?id={acg_id}"
        paths = {
            "diff": dest_dir / f"{local_id}_diff.jpg",
            "nor":  dest_dir / f"{local_id}_nor.jpg",
            "arm":  dest_dir / f"{local_id}_arm.jpg",
        }
        opa_path = dest_dir / f"{local_id}_opa.jpg"
        emi_path = dest_dir / f"{local_id}_emi.jpg"

        need_opa = (category == "cutout")
        need_emi = (category == "emissive")
        cached_ok = (
            all(p.exists() and p.stat().st_size > 100_000 for p in paths.values())
            and (not need_opa or (opa_path.exists() and opa_path.stat().st_size > 10_000))
            and (not need_emi or (emi_path.exists() and emi_path.stat().st_size > 10_000))
        )

        if not cached_ok:
            zip_path = dest_dir / f".{acg_id}_4K-JPG.zip"
            try:
                download_file(url, zip_path)
                with zipfile.ZipFile(zip_path) as zf:
                    names = zf.namelist()
                    def find_map(suffixes):
                        for suf in suffixes:
                            hit = next((n for n in names if n.lower().endswith(suf.lower())), None)
                            if hit:
                                return hit
                        return None

                    n_col = find_map(["_Color.jpg", "_Color.png"])
                    n_nor = find_map(["_NormalGL.jpg", "_NormalGL.png"])
                    n_ao  = find_map(["_AmbientOcclusion.jpg", "_AmbientOcclusion.png"])
                    n_rgh = find_map(["_Roughness.jpg", "_Roughness.png"])
                    n_met = find_map(["_Metalness.jpg", "_Metalness.png"])
                    n_opa = find_map(["_Opacity.jpg", "_Opacity.png"])
                    n_emi = find_map(["_Emission.jpg", "_Emission.png"])

                    if not (n_col and n_nor and n_rgh):
                        raise RuntimeError(f"AmbientCG {acg_id} missing required Color/NormalGL/Roughness maps: {names}")
                    if need_opa and not n_opa:
                        raise RuntimeError(f"AmbientCG {acg_id} missing required _Opacity map: {names}")
                    if need_emi and not n_emi:
                        raise RuntimeError(f"AmbientCG {acg_id} missing required _Emission map: {names}")

                    def save_rgb_jpg(member_name, dest_path, q=96):
                        if member_name.lower().endswith(".jpg"):
                            with zf.open(member_name) as s, open(dest_path, "wb") as d:
                                shutil.copyfileobj(s, d)
                        else:
                            with zf.open(member_name) as s:
                                Image.open(s).convert("RGB").save(dest_path, "JPEG", quality=q)

                    is_leaf001_lamina = (suite == "uw-v6" and local_id == "jungle_leaf" and acg_id == "Leaf001")
                    is_sponge002_ivory = (suite == "uw-v6" and local_id == "reef_coral" and acg_id == "Sponge002")
                    if is_leaf001_lamina:
                        with zf.open(n_col) as s:
                            col_arr = np.asarray(Image.open(s).convert("RGB"), dtype=np.uint8)
                        with zf.open(n_nor) as s:
                            nor_arr = np.asarray(Image.open(s).convert("RGB"), dtype=np.uint8)
                        Image.fromarray(make_leaf001_t2_lamina_4k(col_arr, is_normal_gl=False), mode="RGB").save(paths["diff"], "JPEG", quality=96)
                        Image.fromarray(make_leaf001_t2_lamina_4k(nor_arr, is_normal_gl=True), mode="RGB").save(paths["nor"], "JPEG", quality=96)
                    elif is_sponge002_ivory:
                        with zf.open(n_col) as s:
                            col_arr = np.asarray(Image.open(s).convert("RGB"), dtype=np.uint8)
                        Image.fromarray(balance_sponge002_reef_ivory_4k(col_arr), mode="RGB").save(paths["diff"], "JPEG", quality=96)
                        save_rgb_jpg(n_nor, paths["nor"], q=96)
                    else:
                        save_rgb_jpg(n_col, paths["diff"], q=96)
                        save_rgb_jpg(n_nor, paths["nor"], q=96)

                    with zf.open(n_rgh) as s:
                        rgh_arr = np.asarray(Image.open(s).convert("L"), dtype=np.uint8)
                    if local_id == "grass_turf" and float(rgh_arr.mean()) < 90.0:
                        rgh_arr = (255 - rgh_arr).astype(np.uint8)
                    h, w = rgh_arr.shape

                    if n_ao:
                        with zf.open(n_ao) as s:
                            ao_im = Image.open(s).convert("L")
                            if ao_im.size != (w, h):
                                ao_im = ao_im.resize((w, h), Image.Resampling.LANCZOS)
                            ao_arr = np.asarray(ao_im, dtype=np.uint8)
                    else:
                        ao_arr = np.full((h, w), 232, dtype=np.uint8)

                    if n_met:
                        with zf.open(n_met) as s:
                            met_im = Image.open(s).convert("L")
                            if met_im.size != (w, h):
                                met_im = met_im.resize((w, h), Image.Resampling.LANCZOS)
                            met_arr = np.asarray(met_im, dtype=np.uint8)
                    else:
                        met_arr = np.zeros((h, w), dtype=np.uint8)

                    if is_leaf001_lamina:
                        rgh_arr = make_leaf001_t2_lamina_4k(rgh_arr, is_normal_gl=False)
                        ao_arr = make_leaf001_t2_lamina_4k(ao_arr, is_normal_gl=False)
                        met_arr = np.zeros_like(rgh_arr)

                    Image.fromarray(np.stack([ao_arr, rgh_arr, met_arr], axis=-1), mode="RGB").save(paths["arm"], "JPEG", quality=96)

                    if n_opa and not is_leaf001_lamina:
                        with zf.open(n_opa) as s:
                            opa_im = Image.open(s).convert("L")
                            if opa_im.size != (w, h):
                                opa_im = opa_im.resize((w, h), Image.Resampling.LANCZOS)
                            opa_im.save(opa_path, "JPEG", quality=98)
                    if n_emi:
                        save_rgb_jpg(n_emi, emi_path, q=98)
            except Exception as e:
                last_err = e
                print(f"[WARN] AmbientCG candidate {acg_id} failed for {local_id}: {e}", flush=True)
                zip_path.unlink(missing_ok=True)
                continue
            finally:
                zip_path.unlink(missing_ok=True)

        with Image.open(paths["diff"]) as im:
            w, h = im.size
        file_dict = {}
        for ch in ("diff", "nor", "arm"):
            sha_hex, md5_hex = hashes_file(paths[ch])
            file_dict[ch] = {
                "name": f"{rel_prefix}{paths[ch].name}",
                "bytes": paths[ch].stat().st_size,
                "sha256": sha_hex,
                "md5": md5_hex,
                "url": url,
            }
        if opa_path.exists():
            sha_hex, md5_hex = hashes_file(opa_path)
            file_dict["opacity"] = {"name": f"{rel_prefix}{opa_path.name}", "bytes": opa_path.stat().st_size, "sha256": sha_hex, "md5": md5_hex, "url": url}
        if emi_path.exists():
            sha_hex, md5_hex = hashes_file(emi_path)
            file_dict["emit"] = {"name": f"{rel_prefix}{emi_path.name}", "bytes": emi_path.stat().st_size, "sha256": sha_hex, "md5": md5_hex, "url": url}

        total_bytes = sum(v["bytes"] for v in file_dict.values())
        extras = [k for k in ("opacity", "emit") if k in file_dict]
        ext_tag = f" +{','.join(extras)}" if extras else ""
        print(f"[OK] {local_id:18s} (ambientcg:{acg_id:15s}) {w}x{h} [4k] {total_bytes/1e6:5.1f} MB [{suite}{ext_tag}]", flush=True)
        entry = {
            "id": local_id,
            "source": f"ambientcg:{acg_id}",
            "sourcePageUrl": page_url,
            "downloadUrl": url,
            "license": "CC0-1.0",
            "suite": suite,
            "category": category,
            "label": label,
            "borderMode": border_mode,
            "width": w,
            "height": h,
            "files": file_dict,
            "totalBytes": total_bytes,
        }
        if suite == "uw-v6" and local_id in UW_V6_DEVIGNETTE_IDS:
            entry["deVignette"] = True
        return attach_suitability(entry)
    raise RuntimeError(f"All AmbientCG candidates failed for {local_id}: {last_err}")


def fetch_uw_v6_suite() -> list[dict]:
    print("\n=== Verifying / Downloading Ultra Water v6.0 4K CC0 Replacement & New PBR sets ===", flush=True)
    uw_dir = OUT_DIR / "uw-v6"
    uw_dir.mkdir(parents=True, exist_ok=True)
    uw_entries = []
    for p_item in UW_V6_POLYHAVEN_SETS:
        uw_entries.append(process_polyhaven_item(p_item, dest_dir=uw_dir, rel_prefix="uw-v6/", suite="uw-v6"))
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        futs = [ex.submit(process_ambientcg_item, item, uw_dir, "uw-v6/", "wrap") for item in UW_V6_AMBIENTCG_SETS]
        for fut in futs:
            uw_entries.append(fut.result())

    uw_manifest = {
        "name": "Ultra Water v6.0 Visually-Verified 4K CC0 PBR Scan Overrides & Additions",
        "count": len(uw_entries),
        "totalSourceBytes": sum(e["totalBytes"] for e in uw_entries),
        "materials": uw_entries,
    }
    (uw_dir / "manifest.json").write_text(json.dumps(uw_manifest, indent=2), encoding="utf-8")
    return uw_entries


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest_path = OUT_DIR / "manifest.json"
    uw_only = ("--uw-v6-only" in sys.argv)

    if uw_only and manifest_path.exists():
        existing = json.loads(manifest_path.read_text(encoding="utf-8"))
        entries = [attach_suitability(e) for e in existing["materials"]]
        hero_entries = [attach_suitability(e) for e in existing.get("v6HeroMaterials", [])]
        uw_entries = fetch_uw_v6_suite()
    else:
        entries = []
        print("=== Verifying / Downloading 28 public Poly Haven CC0-1.0 4K PBR sets ===", flush=True)
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
            futs = [ex.submit(process_polyhaven_item, item) for item in POLYHAVEN_SETS]
            for fut in futs:
                entries.append(fut.result())

        print("\n=== Verifying / Downloading 6 public AmbientCG CC0-1.0 4K PBR + v5.0 Torture-Test sets ===", flush=True)
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
            futs = [ex.submit(process_ambientcg_item, item) for item in AMBIENTCG_SETS]
            for fut in futs:
                entries.append(fut.result())

        print("\n=== Verifying / Downloading AmbientCG CC0-1.0 4K v6.0 Hero Signage/Typography sets ===", flush=True)
        hero_dir = OUT_DIR / "v6-hero"
        hero_entries = []
        for h_item in V6_HERO_SETS:
            h_ent = process_ambientcg_item(h_item, dest_dir=hero_dir, rel_prefix="v6-hero/", border_mode="clamp")
            hero_entries.append(h_ent)

        hero_manifest = {
            "name": "Synth-6K v6.0 Non-Tiling 4K Hero Typography & Signage Suite",
            "count": len(hero_entries),
            "totalSourceBytes": sum(e["totalBytes"] for e in hero_entries),
            "materials": [
                {
                    **e,
                    "files": {ch: {**fd, "name": Path(fd["name"]).name} for ch, fd in e["files"].items()},
                }
                for e in hero_entries
            ],
        }
        (hero_dir / "manifest.json").write_text(json.dumps(hero_manifest, indent=2), encoding="utf-8")
        uw_entries = fetch_uw_v6_suite()

    v4_count = sum(1 for e in entries if e.get("suite") == "v4-core")
    v5_count = sum(1 for e in entries if e.get("suite") == "v5-torture")
    suitability_summary = {
        k: sum(1 for e in entries if e.get("suitability") == k)
        for k in ("good", "usable", "unsuitable")
    }
    manifest = {
        "name": "Synth-6K v6.0 Universal Photorealistic 12-Channel PBR Benchmark",
        "count": len(entries),
        "v4CoreCount": v4_count,
        "v5TortureCount": v5_count,
        "v6HeroCount": len(hero_entries),
        "uwV6Count": len(uw_entries),
        "tier1SuitabilitySummary": suitability_summary,
        "totalSourceBytes": sum(e["totalBytes"] for e in entries),
        "v6HeroSourceBytes": sum(e["totalBytes"] for e in hero_entries),
        "uwV6SourceBytes": sum(e["totalBytes"] for e in uw_entries),
        "holdoutProtocol": "Tier 1 meta-prior trained strictly on v4-core (29 sets, 0 overlap with v5-torture) with left/right-half holdout; Tier 2/3 v6.0 1:1 photographic compression evaluated against public CC0-1.0 4K/2K/1K PBR scans + v6-hero non-tiling clamp signage.",
        "materials": entries,
        "v6HeroMaterials": hero_entries,
        "uwV6Materials": uw_entries,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(
        f"\nDONE: {len(entries)} tiling PBR materials (Tier-1 suitability: {suitability_summary}) + "
        f"{len(hero_entries)} v6-hero + {len(uw_entries)} uw-v6 sets ready -> {manifest_path}",
        flush=True,
    )


if __name__ == "__main__":
    main()
