# Synth-6K v6.6.0 — Comprehensive Honest Benchmark & Verification Report

**Hardware Tested:** Windows 11, NVIDIA GeForce RTX 3060 (12 GB, Dawn WebGPU `bc7-rgba-unorm` + `timestamp-query` / Chromium WebGPU / PyTorch CUDA 12.6).  
**CI Environment:** Linux GitHub Actions `ubuntu-latest` — **Verified Green in CI** (both `unit-types-pack` [incl. pinned Slang `v2026.24.2` `--rebuild` shader + micro-detail WGSL library drift guard, 132-preset AUTO & CPU micro-detail suite, perceptual scorer guard, 4,000-case fuzz suite & `< 5 MB` pack check] and Mesa Lavapipe `gpu-lavapipe` [incl. `test/micro-detail-gpu.test.mjs`, `test/wrapped-paint.test.mjs`, `test/studio-camera.test.mjs`, `test/visual-regression-4k.test.mjs`, BC7 & ASTC 4×4 on `llvmpipe`] pass via `.github/workflows/ci.yml`).  
**Untested Hardware/Runtimes:** AMD, Intel, Apple Silicon, Firefox, Safari, physical Android/iOS phones, and native Vulkan/DX12/Unity/Godot runtimes (41 production compute + 2 micro-detail test SPIR-V/GLSL/HLSL kernels are build-validated only; unfinished Unity/Godot stubs were removed in `v6.1.0`).  
**Date:** 2026-12-28  

**Perceptual Metric Definition (`v6.4.1`):** All VGG-19 perceptual scores reported in this document and across `evidence/*.json` are **Uncalibrated VGG-19 Feature Cosine Distance** (`metricName: "vgg19_uncalibrated_feature_cosine_distance"`, `version: "1.0.0"`, `calibrated: false`, legacy JSON key `lpips`/`vggLpips`, preprocessing `srgb_u8_to_f32_avgpool_le512_imagenet_norm_taps_relu1_2_2_1_3_1_4_1`) — **explicitly NOT** Zhang et al.'s linearly calibrated LPIPS. As of `v6.4.1`, `tools/verify-s6k-worker.py` verifies `tools/s6k_vgg19_feat.pt` against pinned SHA-256 `b341e00f40bb1da47321fb591903d369879a09d95ee2aed4fa82b0deeb964ec0` via `verify_vgg_weights()` before inference and fails loudly (`RuntimeError` / `status: "unavailable"`) if weights are missing or tampered — zero silent random-weight fallback (`test/perceptual-scorer.test.mjs`).

**Timing Honesty Note:** During `v6.1.0` verification, a separate process on this workstation concurrently exercised the RTX 3060. Accordingly, all **deterministic, GPU-load-invariant metrics** (PSNR, Normal Angular Error, Roughness MAE, Wang MS-SSIM, Uncalibrated VGG-19 Feature Cosine Distance, OKLab ΔE, file sizes, VRAM, ASTC/BC7 block validity, 4,000-case fuzz robustness, `0 B` GPU leak) are primary, while any wall-clock GPU times from the `v6.1.0` codec benchmark are reported solely for relative same-session comparison and clearly labeled as collected under shared GPU load. Historical idle `v6.0` bake & Ultra Water timings are labeled explicitly as historical. The `v6.4.1` Native-4K codec benchmark (Section 9) was run sequentially under strict thermal pacing (`maxCpuThreads=4`, `cooldownSec=3`, zero Dawn/CUDA overlap).

---

## 1. Executive Summary (`v6.1.0` Deterministic Verification)

| Area | Verified Result (`v6.1.0`) | Evidence / Test Suite |
|---|---|---|
| **Head-to-Head vs. KTX2 ETC1S q=160 (`1024²` BC7)** | **All-NTC (`522.9 KiB` med / `8.19 MiB` total, `+53.1%` total bytes due to 4 heavy textures) beats ETC1S (`551.5 KiB` med / `5.35 MiB` total) on ALL 5 metrics** (`33.14` vs `28.68 dB` med / `35.18` vs `31.73 dB` mean, `10/11`; `3.53°` vs `5.37°` med / `3.16°` vs `5.81°` mean, `11/11`; `2.67` vs `4.00 MiB` VRAM). **Matched-budget adaptive Blueprint+NTC (`5.26–5.33 MiB` <= `5.35 MiB`)** still beats ETC1S `q=160` on **BOTH mean PSNR (`32.79–33.92` vs `31.73 dB`) and mean Normals (`3.69°–4.24°` vs `5.81°`)** — and on all 5 mean metrics in the balanced & PSNR-priority packs *(retrospective from existing measurements; `v6.2` unseen validation planned)* | `evidence/benchmark-vs-codecs.json` (`tools/bench-vs-codecs.mjs`) |
| **Head-to-Head vs. AVIF Same-Bytes (`1024²` BC7)** | **AVIF wins albedo PSNR (`8/11`, `35.91` vs `33.14 dB` med / `37.65` vs `35.18 dB` mean NTC) & LPIPS (`8/11` NTC, `10/11` BP); Synth-6K wins Normals (`9/11` in both BP `5.78° vs 6.13°` med / `5.14° vs 5.74°` mean & NTC `3.53° vs 4.14°` med / `3.16° vs 3.89°` mean) and NTC Roughness (`7/11`, `0.0088 vs 0.0101` med)**, single-file 12-channel container, direct GPU BC7/ASTC bake (`2.67` vs `16.0 MiB` RGBA8) | `evidence/benchmark-vs-codecs.json` |
| **Multi-Res 1K / 2K / 4K Audit (`presets/ntc/`)** | Standard `presets/ntc/` (`~523 KiB`, `1024²`-trained) scores `33.66 -> 30.11 -> 29.08 dB` RGBA8 (`3/11` beat 1K-bilinear, `0/11` beat 1K-bicubic at `4096²`) — honestly a **1K-targeted** tier | `evidence/verification-v6.json` (`tools/verify-s6k-v6.mjs`) |
| **True-4K (`4096²`) Breakthrough (`presets/ntc-4k/`)** | `--train-4k` + `G1=1024² Q4` (`2.26–3.75 MiB`, `8.5×–14.2×` vs 32 MiB 4K BC7 mip0) **beats 1K-bicubic on 4/4 materials at `4096²`** on Dawn WebGPU (`+0.86` to `+8.92 dB`) | `evidence/f2-4k-grid-sweep.json` |
| **Portable GPU ASTC 4×4 LDR (`astc-4x4-unorm`)** | `131,072/131,072` Khronos C.2 spec-valid blocks on `1024²` `red_brick` (`0` invalid): **`40.39 dB` `tex0`**, **`28.80 dB` `tex1` (beats BC7 `28.72 dB`!)**; `0` aniso collapse pixels *(desktop C.2 decoder verified; physical phone untested)* | `test/astc-worker-living.test.mjs`, `shaders/s6k/s6k_astc.slang` |
| **Codec Fuzzing & Binary Spec (`docs/FORMAT.md`)** | **4,000** seeded valid-CRC32C fuzz cases across all 4 tiers: **`0` raw exceptions**, **`0` slow decodes `> 10×`**, **`132/132`** real presets pass; typed `S6kFormatError` + `S6K_CODEC_LIMITS` | `test/codec-fuzz.test.mjs`, `docs/FORMAT.md` |
| **Baker Robustness, Worker Decode, Anti-Repeat & Spot Edits** | `S6kSizeError` / `S6kBakeError` / `S6kDeviceLostError` (`0 B` leak on invalid sizes & `device.lost`); `0` parallel diff bytes; `decodeS6kAsync` bit-exact across 4/4 tiers; visible `4×4` anti-repeat (`tileMAD 33.4–40.6/255`); `32×32` spot edit (`0/0` untouched pixels outside dirty rect on RGBA8 & BC7) | `test/baker-robustness.test.mjs`, `test/astc-worker-living.test.mjs` |
| **Single-Source Slang Kernels & Packaging** | **41/41** Slang kernels compile & validate across WGSL, SPIR-V, GLSL 450, HLSL (`0` warnings); `npm pack` = **`1.82 MiB`** (`102` files, down from `249.5 MB`); `0` TypeScript errors across 8 typed entry points; `viewer/serve.mjs` EISDIR + traversal fixed | `build/shaders/compile-report.json`, `test/types-exports.test.mjs`, `test/viewer-server.test.mjs` |
| **Normal-Aware BC7 & `v6.2` Quality Ablation** | `FLAG_NORMAL_WEIGHTED` (BC7 Mode 4/5 LS + normal-XY weights) cuts post-BC7 normal error on identical `v6.1.0` `.s6k` files (`red_brick` `5.79° -> 4.37°`, `pebbles` `5.00° -> 4.18°`, `0.00 dB` albedo cost); full `v6.2` lifts 4K `presets/ntc-4k/` by **`+0.32` to `+1.59 dB`** BC7 (`ornate_mosaic` `36.43 dB`, `-56.7%` LPIPS; `pebbles 1280² Q3` `33.26 dB`) | `evidence/v62-ablation.json` |
| **Unseen 10-Material 4K CC0 Holdout Suite (`v6.2.0` 1K + 4K)** | **0 overlap** with `pbr-bench`: 1K NTC sweeps ETC1S `q=160` (`10/10` all 5 metrics) & beats AVIF on Normals (`10/10`, `3.52° vs 4.45°`) & Roughness (`7/10`); AVIF wins 1K Albedo PSNR (`9/10`, `39.53 vs 34.41 dB`) & LPIPS (`8/10`); unseen `optimiseMaterials()` @ `5.15 MiB` validated; `v6.2` `ntc-4k` (`3.10 MiB` med) beat 1K-bicubic on `9/10` (`FC 0.256×` BC7 / `0.248×` RGBA8) | `evidence/benchmark-v62-unseen-10.json`, `datasets/pbr-unseen-4k/manifest.json` |
| **Sharp-4K Hero + 10-Material Unseen 4K (`v6.4.0` / `v6.4.1`)** | `G1=1536² Q2/Q3` + Pillar 2 RDP `HAS_FINE_NCA` (`H=32`) (`3.63–4.49 MiB`, **`9.5×–11.8×`** vs `42.67 MiB` 4K mipped BC7, `0 B` GPU leak) lifts unseen 4K Fine Contrast **`0.26× -> 0.923×`** (`off4 0.909×`) and hero FC **`0.365× -> 0.933×`** (`off4 0.899×`); beats 1K-bicubic on **`4/4` hero** (`30.70 dB` med, `+2.60 dB`, `0.172` VGG-19 Cos) and **`9/10` unseen** (`31.95 dB` med, `+1.49 dB`, **`10/10` vs 1K-bilinear**; `rough_stucco` `-0.34 dB` vs 1K-bicubic); `v6.4.1` `borderClamp` fix achieves **`0` differing bytes across 100% of all `4096²` pixels (including outer 16px rim)** on `4/4` hero & `10/10` unseen in RGBA8 & BC7 | `evidence/v64-sharp-4k-hero.json`, `evidence/benchmark-v64-unseen-10-4k.json`, `test/visual-regression-4k.test.mjs`, `evidence/source-vs-latest-hero-4k.png`, `evidence/source-vs-latest-unseen-10-4k.png` |
| **Native-4K (`4096²`) Matched-Bytes Codec Benchmark & CI Hardening (`v6.4.1`)** | Head-to-head native `4096²` across 4 hero scans: AVIF Shared (`34.06 dB / 5.56° / FC 0.827×`) & AVIF Normal-Tuned `4:4:4` (`32.49 dB / 4.75° / FC 0.728×`) beat Synth-6K (`30.70 dB / 6.07° / FC 0.933×`) on pixel-aligned PSNR/normals at matched `~4 MiB/mat`, while Synth-6K uses **33% less resident BC7 VRAM** than conventional 3-map glTF BC7 (`42.67` vs `64.00 MiB`; `42.67 MiB` if AVIF is custom-repacked to 2-tex BC7, `6×` vs `256.0 MiB` RGBA8), higher 4K micro-contrast (`0.933×`), `2.0×` less wire + better normals than ETC1S (`31.68 MiB / 6.68°`), and `10.4×` less wire + faster load (`760` vs `1239 ms`) than UASTC (`166.15 MiB`); pinned Slang `v2026.24.2` `--rebuild` CI guard, SHA-256 perceptual guard, CC0 4K visual-regression + blur-control test (`6/6` blurred crops rejected), and importer CUDA preflight all green (`98/98` pass) | `evidence/benchmark-v64-native-4k-codecs.json`, `tools/check-shader-freshness.mjs`, `test/shader-freshness.test.mjs`, `test/perceptual-scorer.test.mjs`, `test/visual-regression-4k.test.mjs`, `test/import-material.test.mjs` |
| **Adaptive Budget Optimizer & Custom PBR Importer (`v6.2.0`)** | Browser-safe exact MCKP solver (`synth-6k/planner`, `optimiseMaterials()`, `npm run optimize-pack`) + 1-command custom PBR folder importer (`npm run import-material`, Poly Haven/AmbientCG/Substance/Megascans + ARM synthesis + DX normal flip) | `test/pack-planner.test.mjs`, `test/import-material.test.mjs` |
| **Opt-In Close-Up Procedural Micro-Detail (`v6.6.0`)** | Single-source `s6k_micro_detail_lib.slang` (`43/43` entries across WGSL/SPIR-V/GLSL/HLSL, `0` warnings, byte-exact freshness); `0` extra VRAM / `0` file-size bytes / `0` diff for `M <= 4×`; RTX 3060 `1080p` `timestamp-query` paired delta: **`+0.025 ms`** inactive, **`+0.307 ms`** 50% mixed, **`+0.422 ms`** 100% Fibrous/Glaze, **`+0.569 ms`** 100% Granular (`K=16` amortized); `0` strong-edge flips & `2.4%` worst edge-to-flat RMS on `danger_sign` (`32×..512×`), `14.8%` `ornate_mosaic` glaze ratio, all **4 active negative controls** caught, `0 B` GPU leak | `evidence/benchmark-v66-micro-detail-gpu.json`, `test/micro-detail-gpu.test.mjs`, `test/micro-detail-cpu.test.mjs` |
| **Dataset Provenance & Tier 1 Suitability** | **41/41** bench + **10/10** unseen 4K materials verified public CC0-1.0 Poly Haven / AmbientCG URLs + SHA-256 (`0` `local:` paths); Tier 1 suitability audited (`17 good / 11 usable / 6 unsuitable` + auto trainer warning) | `datasets/pbr-bench/manifest.json`, `datasets/pbr-unseen-4k/manifest.json`, `test/provenance-suitability.test.mjs` |

---

## 2. Head-to-Head Benchmark: Synth-6K vs. AVIF vs. KTX2 / Basis Universal (`1024²` — Lane A3)

**Methodology (`tools/bench-vs-codecs.mjs` -> [`evidence/benchmark-vs-codecs.json`](evidence/benchmark-vs-codecs.json)):**
- **Materials:** All 11 v6.0 benchmark materials at **`1024×1024`**, scored against identical ground truth using the exact metric functions from `tools/verify-s6k-worker.py` (Colour PSNR, Normal Angular Error `°`, Roughness MAE, Wang 5-scale MS-SSIM, VGG-19 LPIPS, OKLab ΔE).
- **Map Accounting (Fair / Slightly Favorable to AVIF & KTX2):** AVIF and KTX2 encode standard glTF 2.0 multi-map sets (`BaseColor` [RGBA when `chainlink_fence` opacity is active], `Normal`, `ARM`, plus `Emissive` on `molten_lava` and `Anisotropy` on `brushed_steel` = `3–4` maps). Height/displacement is **not** charged to AVIF or KTX2.
- **Encoders & Transcoders:**
  - **Synth-6K:** Pure-JS `rANS32` decode + RTX 3060 Dawn WebGPU direct BC7 bake (full 11-mip chain).
  - **AVIF:** Pillow 13.0.0 native `libavif` (`libaom-av1` `speed=6` encode, `libdav1d` CPU decode), binary-searched per material to match each Synth-6K Blueprint and NTC byte budget plus fixed `q=80`. Evaluated BOTH as **raw RGBA8** (`16.0 MiB` glTF 3-map VRAM) AND **GPU-encoded BC7** (`4.00 MiB` glTF / `2.67 MiB` packed).
  - **KTX2 / Basis Universal:** Official Binomial LLC `basisu` v1.16.4 (`-ktx2 -mipmap`, `-normal_map` on normals, `-linear` on linear maps, Zstandard lvl 9 for UASTC) at `ETC1S q=24`, `ETC1S q=160`, and `UASTC lvl 2 rdo=2.0`, transcoded in-memory via **`three@0.174.0` `basis_transcoder.wasm`** across all 11 mip levels -> full-mip BC7 `writeTexture` upload.
- **Zero CUDA<->Vulkan Interference:** Phase 2 (Dawn WebGPU timing & BC7 readback) completes and destroys the Dawn device (`liveBytes: 0, activeHandles: 0`) before Phase 3 (PyTorch CUDA VGG-19 scoring) initializes.

### 2A. 11-Material Totals, Means & Medians (`1024×1024` Post-BC7; Plus AVIF Raw RGBA8)

| Codec / Operating Point | Total (11 Mats) | Median / Mean Size | Resident VRAM (glTF / Packed) | PSNR ↑ (dB) *(Med / Mean)* | Normal Err ↓ *(Med / Mean)* | Roughness MAE ↓ *(Med / Mean)* | MS-SSIM ↑ *(Med / Mean)* | VGG LPIPS ↓ *(Med / Mean)* | Time->GPU *(med, shared load)* |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Synth-6K `Classic`** *(10 mats, synthesis)* | `0.05 MiB` (`53,104 B`) | `5.2` / `5.2 KiB` | `2.67 MiB` | `17.33` / `19.01` *(unaligned)* | `11.82°` / `19.15°` | `0.0458` / `0.0491` | `0.2729` / `0.3851` | `0.6065` / `0.5531` | `61.5 ms` |
| **Synth-6K `Blueprint`** (`<=160 KiB`) | `1.27 MiB` (`1,327,974 B`) | `126.2` / `117.9 KiB` | **`2.67 MiB`** | `28.61` / `30.76` | **`5.78°`** / **`5.14°`** | `0.0161` / `0.0160` | `0.9516` / `0.9468` | `0.1166` / `0.1129` | `50.3 ms` |
| **AVIF** *(BP bytes, post-BC7)* | `1.21 MiB` (`1,272,267 B`) | `122.5` / `112.9 KiB` | `4.00` / `2.67 MiB` | `28.18` / `31.91` *(wins `8/11`)* | `6.13°` / `5.74°` | `0.0147` / `0.0155` | **`0.9647`** / `0.9572` | **`0.0659`** / `0.0756` | `100.0 ms` |
| **AVIF** *(BP bytes, raw RGBA8)* | `1.21 MiB` (`1,272,267 B`) | `122.5` / `112.9 KiB` | `16.00 MiB` *(4× VRAM)* | `28.12` / `31.95` | `6.10°` / `5.66°` | `0.0118` / `0.0148` | `0.9650` / `0.9580` | `0.0667` / `0.0760` | `85.3 ms` |
| **KTX2 ETC1S** (`q=24`, BC7) | `3.36 MiB` (`3,525,435 B`) | `347.1` / `313.0 KiB` | `4.00 MiB` | `27.04` / `29.64` | `5.61°` / `6.17°` | `0.0209` / `0.0201` | `0.9532` / `0.9458` | `0.0879` / `0.0798` | `30.8 ms` |
| **Synth-6K `NTC`** (`<=1.5 MiB`) | `8.19 MiB` (`8,592,638 B`) | `522.9` / `762.8 KiB` | **`2.67 MiB`** | `33.14` / `35.18` | **`3.53°`** / **`3.16°`** | **`0.0088`** / **`0.0107`** | `0.9899` / `0.9864` | `0.0182` / `0.0258` | `63.4 ms` |
| **AVIF** *(NTC bytes, post-BC7)* | `7.91 MiB` (`8,298,855 B`) | `501.1` / `736.8 KiB` | `4.00` / `2.67 MiB` | **`35.91`** / **`37.65`** *(wins `8/11`)* | `4.14°` / `3.89°` | `0.0101` / `0.0108` | **`0.9940`** / `0.9890` | **`0.0111`** / `0.0127` | `145.4 ms` |
| **AVIF** *(NTC bytes, raw RGBA8)* | `7.91 MiB` (`8,298,855 B`) | `501.1` / `736.8 KiB` | `16.00 MiB` *(4× VRAM)* | `37.17` / `38.23` | `3.77°` / `3.58°` | `0.0084` / `0.0089` | `0.9946` / `0.9916` | `0.0072` / `0.0100` | `127.8 ms` |
| **KTX2 ETC1S** (`q=160`, BC7) | `5.35 MiB` (`5,613,472 B`) | `551.5` / `498.4 KiB` | `4.00 MiB` | `28.68` / `31.73` | `5.37°` / `5.81°` | `0.0187` / `0.0188` | `0.9688` / `0.9599` | `0.0574` / `0.0535` | `36.2 ms` |
| **AVIF** *(fixed `q=80`, post-BC7)* | `6.62 MiB` (`6,940,160 B`) | `744.2` / `616.1 KiB` | `4.00` / `2.67 MiB` | `36.67` / `37.15` | `4.41°` / `3.92°` | `0.0093` / `0.0108` | `0.9930` / `0.9884` | `0.0114` / `0.0137` | `139.1 ms` |
| **KTX2 UASTC+Zstd** (`rdo=2.0`, BC7) | `27.18 MiB` (`28,504,791 B`) | `2,348.0` / `2,530.6 KiB` | `4.00 MiB` | **`37.93`** / **`38.69`** | **`2.45°`** / **`2.36°`** | `0.0090` / **`0.0085`** | `0.9925` / **`0.9940`** | **`0.0081`** / **`0.0126`** | `126.7 ms` |

*Shared-load timing note: In the same session under concurrent workstation GPU load, KTX2 ETC1S WASM transcode + BC7 upload was fastest (`30.8–36.2 ms`), Synth-6K direct GPU bake was `50.3–63.4 ms`, KTX2 UASTC+Zstd WASM transcode + upload was `126.7 ms`, and AVIF CPU decode + GPU BC7 encode was `100.0–145.4 ms`.*

### 2A-bis. Matched Total-Byte Adaptive Blueprint+NTC Packs vs. KTX2 ETC1S `q=160` (`<= 5.35 MiB`)

While NTC's *median* size (`522.9 KiB`) is `5.2%` smaller than `KTX2 ETC1S q=160` (`551.5 KiB`), all-NTC's **total 11-material size** is **`8.19 MiB` (`8,592,638 B`) vs. `5.35 MiB` (`5,613,472 B`)** — **`+53.1%` (`+2.84 MiB`) more total bytes** — because 4 high-entropy textures (`danger_sign` `1,489.3 KiB`, `red_brick` `1,343.1 KiB`, `molten_lava` `1,184.8 KiB`, `pebbles` `1,112.4 KiB`) consume `5.01 MiB` (`61.1%`) of the all-NTC pack on their own.

To make an apples-to-apples **equal total-byte** comparison, we exhaustively evaluated all `2^11 = 2,048` Blueprint-or-NTC tier assignments against `KTX2 ETC1S q=160`'s exact `5,613,472 B` (`5.35 MiB`) budget directly from [`evidence/benchmark-vs-codecs.json`](evidence/benchmark-vs-codecs.json). Exactly **`1,409`** combinations fit under budget, and **`33`** of them beat `ETC1S q=160` on **all 5 mean metrics simultaneously**:

| 11-Material Pack (`1024²` Post-BC7) | Total Bytes (MiB) | Mean PSNR ↑ *(Med)* | Mean Normal Err ↓ *(Med)* | Mean Roughness ↓ *(Med)* | Mean MS-SSIM ↑ *(Med)* | Mean LPIPS ↓ *(Med)* | Blueprint-Assigned Materials *(rest NTC)* |
|---|---:|---:|---:|---:|---:|---:|---|
| **KTX2 ETC1S `q=160`** *(all 11)* | `5,613,472 B` (`5.35 MiB`) | `31.73 dB` (`28.68`) | `5.81°` (`5.37°`) | `0.0188` (`0.0187`) | `0.9599` (`0.9688`) | `0.0535` (`0.0574`) | *N/A (`11 ETC1S`, `4.00 MiB` BC7 VRAM)* |
| **Adaptive — Prioritize Color PSNR** (`8 NTC + 3 BP`) | **`5,591,001 B` (`5.33 MiB`)** | **`33.92 dB`** (`32.40`, `+2.19`) | **`4.24°`** (`3.53°`, `-27.0%`) | **`0.0120`** (`0.0088`) | **`0.9697`** (`0.9881`) | **`0.0527`** (`0.0186`) | `tartan_plaid`, `molten_lava`, `red_brick` |
| **Adaptive — Balanced (5-metric optimal)** (`7 NTC + 4 BP`) | **`5,512,502 B` (`5.26 MiB`)** | **`33.52 dB`** (`32.22`, `+1.79`) | **`3.80°`** (`3.96°`, `-34.6%`) | **`0.0120`** (`0.0091`) | **`0.9734`** (`0.9875`) | **`0.0510`** (`0.0217`) | `ornate_mosaic`, `molten_lava`, `metal_plate`, `danger_sign` |
| **Adaptive — Prioritize Normal Error** (`5 NTC + 6 BP`) | **`5,593,712 B` (`5.33 MiB`)** | **`32.79 dB`** (`32.22`, `+1.06`) | **`3.69°`** (`4.77°`, `-36.5%`) | **`0.0140`** (`0.0110`) | **`0.9698`** (`0.9791`) | `0.0668` (`0.0337`) | `ornate_mosaic`, `chainlink_fence`, `brushed_steel`, `veined_marble`, `palm_bark`, `danger_sign` |

*Exact solver & unseen validation (`v6.2.0`):* `optimiseMaterials()` (`synth-6k/planner`) reproduces these exact 3 packs automatically via LP-bounded Branch-and-Bound; see **Section 7C** below for held-out validation on 10 brand-new unseen 4K CC0 scans.

### 2B. Per-Material Head-to-Head (`1024²` Post-BC7: `Size KiB | PSNR dB / Normal° / LPIPS`)

| Material | Synth-6K `BP` | AVIF (BP bytes) | Synth-6K `NTC` | AVIF (NTC bytes) | KTX2 `ETC1S q=160` | KTX2 `UASTC+Zstd` |
|---|---:|---:|---:|---:|---:|---:|
| **`ornate_mosaic`** | `130K` **27.28 / 1.67°** / .0156 | `127K` 25.99 / 3.09° / .0165 | `489K` **31.34 / 1.21° / .0025** | `482K` 31.31 / 2.53° / .0030 | `300K` 28.24 / 3.20° / .0059 | `1189K` 38.15 / 0.93° / .0009 |
| **`tartan_plaid`** | `143K` **28.61** / 7.69° / .0505 | `132K` 27.17 / **6.42°** / .0428 | `823K` **32.22** / 4.77° / .0217 | `805K` 30.98 / **4.64°** / .0074 | `505K` 25.72 / 5.37° / .0263 | `2348K` 35.68 / 4.34° / .0056 |
| **`chainlink_fence`** | `93K` 30.45 / **5.78°** / .2200 | `91K` **32.24** / 8.44° / .1208 | `395K` 32.40 / **3.96°** / .0967 | `383K` **35.91** / 5.67° / .0314 | `552K` 34.56 / 12.57° / .0607 | `2047K` 36.74 / 3.38° / .0209 |
| **`molten_lava`** | `126K` **28.69 / 9.57°** / .1758 | `122K` 28.18 / 10.61° / .1595 | `1185K` 33.14 / **5.62°** / .0337 | `1165K` **33.54** / 6.71° / .0114 | `680K` 28.01 / 10.36° / .0625 | `3465K` 36.88 / 3.77° / .0081 |
| **`brushed_steel`** | `101K` 39.67 / **1.19°** / .0413 | `99K` **43.97** / 1.57° / .0210 | `374K` **46.96 / 0.84° / .0078** | `355K` 46.73 / 1.41° / .0111 | `426K` 38.70 / 1.86° / .0807 | `1909K` 42.76 / 1.09° / .0302 |
| **`red_brick`** | `151K` 25.44 / **10.78°** / .1350 | `140K` **26.55** / 12.14° / .1130 | `1343K` 31.29 / **5.79°** / .0101 | `1260K` **35.75** / 7.79° / .0063 | `677K` 28.68 / 11.34° / .0413 | `3576K` 35.92 / 4.06° / .0050 |
| **`veined_marble`** | `77K` 36.95 / **0.35°** / .1624 | `77K` **39.42** / 0.63° / .0559 | `336K` 38.82 / **0.32°** / .0488 | `310K` **43.65** / 0.59° / .0225 | `264K` 37.55 / 0.45° / .0901 | `1603K` 41.76 / 0.43° / .0259 |
| **`metal_plate`** | `74K` 41.65 / **0.54°** / .0701 | `70K` **42.83** / 0.69° / .0384 | `322K` 44.00 / **0.47°** / .0182 | `314K` **45.19** / 0.62° / .0124 | `243K` 38.47 / 0.72° / .0886 | `1583K` 43.97 / 0.49° / .0241 |
| **`pebbles`** | `126K` 27.62 / **9.00°** / .1714 | `121K` **29.73** / 9.60° / .1193 | `1112K` 33.63 / **5.00°** / .0126 | `1072K` **40.36** / 5.59° / .0077 | `662K` 32.33 / 9.07° / .0401 | `3278K` 37.93 / 3.34° / .0084 |
| **`palm_bark`** | `129K` 25.83 / 3.91° / .1166 | `128K` **27.51 / 3.83°** / .0789 | `523K` 29.60 / 3.29° / **.0186** | `501K` **34.19 / 3.13°** / .0219 | `555K` 28.48 / 3.50° / .0574 | `3261K` 37.41 / 1.63° / .0050 |
| **`danger_sign`** | `146K` 26.21 / **6.06°** / .0829 | `135K` **27.45** / 6.13° / .0659 | `1489K` 33.59 / **3.53°** / .0134 | `1455K` **36.51** / 4.14° / .0045 | `619K` 28.27 / 5.49° / .0348 | `3577K` 38.35 / 2.45° / .0042 |

**Takeaway (Zero Spin):**
- **Clear Win (Medians & Equal-Byte Adaptive Packs):** All-NTC (`8.19 MiB` total / `522.9 KiB` med) dominates **KTX2 ETC1S q=160** (`5.35 MiB` total / `551.5 KiB` med) on **`10/11`–`11/11`** materials across every quality metric while cutting resident BC7 VRAM by `33%`. Accounting honestly for all-NTC's `+53.1%` higher total pack bytes across the 4 heavy `> 1 MiB` textures, matched-budget adaptive Blueprint+NTC packs (`5.26–5.33 MiB <= 5.35 MiB`) still beat `ETC1S q=160` on BOTH mean PSNR (`+1.06` to `+2.19 dB`) and mean normal error (`-27.0%` to `-36.5%`), and beat it on all 5 mean metrics in the balanced & PSNR-priority configurations.
- **Clear Trade-Off vs. AVIF:** AVIF beats Synth-6K on photographic albedo PSNR (`8/11`) and LPIPS (`8/11`–`10/11`) at identical byte budgets; Synth-6K beats AVIF on joint PBR Normal accuracy (`9/11`), NTC Roughness (`7/11`), single-file 12-channel packaging, and direct GPU BC7/ASTC output without uncompressed RGBA8 VRAM overhead.
- **Clear Loss vs. High-Bitrate UASTC:** At `3.3×` total (`4.5×` median) larger file sizes (`27.18 MiB` total / `2.35 MiB` median), KTX2 UASTC+Zstd wins nearly all fidelity metrics except smooth metals (`brushed_steel`, `metal_plate`) and roughness parity.

---

## 3. Multi-Resolution `1024²` / `2048²` / `4096²` Audit (Lane A2) & True-4K Breakthrough (Lane F2)

### 3A. Standard `presets/` Multi-Resolution Medians (11 Materials, Dawn WebGPU — `evidence/verification-v6.json`)

| Tier (Standard 1K-Trained Presets) | Eval Res | Pre-BC7 RGBA8 PSNR | Post-BC7 PSNR | 1K-Bilinear Baseline | Beats 1K-Bilinear | Fine Contrast Ratio | Same-Res Ratio vs. 2-Tex BC7 |
|---|---:|---:|---:|---:|---:|---:|---:|
| **`classic`** (`5.2 KiB` synthesis) | `1024²` / `2048²` / `4096²` | `17.29` / `17.07` / `16.95 dB` | `17.33` / `17.09` / `16.97 dB` | — / `32.17` / `29.97 dB` | `0/10` | `0.862` / `0.865` / `0.679` | *(synthesis — not a ratio)* |
| **`blueprint`** (`126.2 KiB`) | `1024²` / `2048²` / `4096²` | `28.73` / `26.99` / `25.92 dB` | `28.61` / `26.98` / `25.92 dB` | — / `31.47` / `29.21 dB` | `0/11` | `0.434` / `0.147` / `0.093` | `21.7×` / `86.7×` / `346.8×` |
| **`ntc`** (`522.9 KiB`) | `1024²` / `2048²` / `4096²` | `33.66` / `30.11` / `29.08 dB` | `33.14` / `29.91` / `29.07 dB` | — / `31.47` / `29.21 dB` | `3/11` *(0/11 bicubic)* | `0.669` / `0.427` / `0.237` | `5.2×` / `20.9×` / `83.6×` |

**Per-Material Standard `presets/ntc/` `1024² -> 2048² -> 4096²` RGBA8 Breakdown:**
- `ornate_mosaic`: `32.70 -> 26.64 -> 25.58 dB` (4K 1K-up: `24.63` bil / `26.08` bic) | `tartan_plaid`: `33.66 -> 30.11 -> 29.10 dB` (`27.66` / `29.84`)
- `chainlink_fence`: `33.22 -> 31.19 -> 30.11 dB` (`33.07` / `33.53`) | `molten_lava`: `33.60 -> 29.97 -> 28.21 dB` (`29.21` / `29.70`)
- `brushed_steel`: `47.52 -> 34.40 -> 33.14 dB` (`34.78` / `35.02`) | `red_brick`: `31.74 -> 25.47 -> 24.67 dB` (`26.60` / `27.16`)
- `veined_marble`: `38.92 -> 35.16 -> 33.27 dB` (`34.39` / `34.67`) | `metal_plate`: `44.26 -> 41.26 -> 39.94 dB` (`41.46` / `41.77`)
- `pebbles`: `33.78 -> 30.57 -> 29.08 dB` (`30.73` / `31.32`) | `palm_bark`: `29.68 -> 25.37 -> 23.81 dB` (`25.16` / `25.66`)
- `danger_sign`: `34.02 -> 27.32 -> 25.50 dB` (`25.06` / `25.79`)

### 3B. Lane F2 Root-Cause Fix & True-4K (`4096²`) Rate-Distortion Sweep (`evidence/f2-4k-grid-sweep.json`)

**Root Cause:** Standard `presets/ntc/*.s6k` trained exclusively on `1024²` targets (aliasing `pe2` sub-cell harmonics when `W1 > 256` and never supervising `2K–4K` detail) and capped `G1` at `304²–624²`. Adding anti-aliased `4096²` warm initialization + `4×4` sub-pixel phase-strided `4096²` supervision (`--train-4k` in `tools/s6k-train-ntc.py`) yields dramatic True-4K gains verified live on Dawn WebGPU (`0 px` shift, `0 B` leak):

| Material (`4096²` RGBA8) | 1K-Bicubic Baseline | Std `presets/ntc/` | `--train-4k` `<=1.5 MiB` (`G1=688²–832² Q3`) | **`presets/ntc-4k/` (`G1=1024² Q4`, Dawn Verified)** | `G1=1536² Q4` (RD Ceiling) |
|---|---:|---:|---:|---:|---:|
| **`ornate_mosaic`** | `26.08 dB` (`1.98°`) | `25.58 dB` (`489K`) | **`32.88 dB`** (`1.13 MiB`, **`+6.80`**, `1.68°`) | **`35.00 dB`** (`2.26 MiB`, **`+8.92`**, `1.60°`, `FC 0.79×`, `14.2×` vs 32 MiB) | **`37.13 dB`** (`4.20 MiB`, `+11.05`, `1.26°`) |
| **`danger_sign`** | `25.79 dB` (`11.98°`) | `25.50 dB` (`1.45M`) | **`27.15 dB`** (`1.48 MiB`, **`+1.36`**, `11.23°`) | **`28.18 dB`** (`3.26 MiB`, **`+2.39`**, `10.74°`, `FC 0.35×`, `9.8×` vs 32 MiB) | **`30.42 dB`** (`7.23 MiB`, `+4.64`, `8.43°`) |
| **`red_brick`** | `27.16 dB` (`10.21°`) | `24.67 dB` (`1.31M`) | `26.87 dB` (`1.35 MiB`, `-0.29`, beats 1K-bil) | **`28.62 dB`** (`3.75 MiB`, **`+1.46`**, `7.53°`, `FC 0.30×`, `8.5×` vs 32 MiB) | **`31.73 dB`** (`7.58 MiB`, `+4.57`, `5.73°`) |
| **`pebbles`** | `31.32 dB` (`5.78°`) | `29.08 dB` (`1.09M`) | `31.25 dB` (`1.44 MiB`, `-0.07`, beats 1K-bil) | **`32.18 dB`** (`3.09 MiB`, **`+0.86`**, `4.94°`, `FC 0.25×`, `10.3×` vs 32 MiB) | **`34.30 dB`** (`5.91 MiB`, `+2.98`, `4.21°`) |

*Trade-off summary:* Structured/signage materials (`ornate_mosaic`, `danger_sign`) beat 1K-bicubic at `4096²` inside `<= 1.50 MiB`; beating 1K-bicubic across all **4/4** materials (including high-entropy stochastic `red_brick` & `pebbles`) requires `G1=1024² Q4` (`2.26–3.75 MiB`, still **`8.5×–14.2×` smaller** than a `32.0 MiB` 4K 2-texture BC7 mip0 pair or **`11.4×–18.9×`** vs. `42.67 MiB` mipmapped).

---

## 4. `v6.1.0` Runtime, ASTC 4×4, Security Fuzzing, Anti-Repeat & Spot-Edit Audits (Lanes B, C, D)

### 4A. Portable GPU ASTC 4×4 LDR (`cs_encode_astc_pair`, `astc-4x4-unorm` — Lane B3)
Verified bit-for-bit against an independent Khronos Data Format Spec Section C.2 reference decoder (`test/astc-worker-living.test.mjs`):
- **Block Validity:** `243/243` BISE trit bijection pass; **`131,072 / 131,072` valid blocks** on `1024²` `red_brick` (`0` invalid, `0` blue-contraction inversions); `16/16` Void-Extent blocks with `0` max error on flat `16×16`.
- **`1024²` `red_brick` `tex0` (Albedo + Roughness):** ASTC 4×4 **`RGB=39.41 dB, A=46.57 dB, RGBA=40.39 dB`** vs. BC7 `RGB=40.55 dB, A=46.96 dB, RGBA=41.48 dB`.
- **`1024²` `red_brick` `tex1` (NormalXY + AO + Height, dual-plane `CCS ∈ {0..3}`):** ASTC 4×4 **`RGB=29.01 dB, A=28.21 dB, RGBA=28.80 dB`** — **beats BC7 (`RGB=28.81 dB, A=28.49 dB, RGBA=28.72 dB`)**.
- **`128²` Swirling Anisotropy (`anisoSignAlign: true`):** `0` collapse pixels (`minLen = 0.9693`).
- *Hardware caveat:* Desktop Khronos C.2 decoder validation only; physical Android/iOS GPU sampling remains untested.

### 4B. Codec Fuzzing & Format Specification (`docs/FORMAT.md`, `test/codec-fuzz.test.mjs` — Lane C)
**4,000** seeded valid-CRC32C adversarial mutations (`1,000` per tier) + **132/132** real `.s6k` preset regression tests:

| Tier Under Fuzz (1,000 Valid-CRC32C Mutations Each) | Normal Decode | Max Fuzz Decode | `S6kFormatError` Rejects | Raw Exceptions (`rawErr`) | Slow Decodes (`> 10×`) |
|---|---:|---:|---:|---:|---:|
| **`Classic`** (`basalt_rock`, legacy NCAP) | `0.92 ms` | `7.31 ms` (`7.93×`) | `570` | **`0`** | **`0`** |
| **`Ultra`** (`chainlink_fence`, v5 `H=128 Q8`) | `1.77 ms` | `6.87 ms` (`3.88×`) | `541` | **`0`** | **`0`** |
| **`Blueprint`** (`red_brick`, NTCB + fine NCAP) | `7.62 ms` | `39.01 ms` (`5.12×`) | `766` | **`0`** | **`0`** |
| **`NTC`** (`red_brick`, `1.1 MiB` NTCB) | `41.22 ms` | `264.45 ms` (`6.42×`) | `743` | **`0`** | **`0`** |

### 4C. Baker Hardening, Worker Decode, Anti-Repeat & Localized Spot Edits (Lane B)
- **B1 (Size Validation & GPU Error Scopes):** `validateBakeSize`/`validateRectDimensions` reject invalid sizes (`1000, 16384, 8192, 0, -64, 32, NaN`) with `S6kSizeError` (`0` uncaptured GPU errors, `0 B` leak); `pushErrorScope('out-of-memory')` + `pushErrorScope('validation')` catch GPU validation failures cleanly (`S6kBakeError('GPU_VALIDATION')`, partial outputs freed); parallel `Promise.all` across Classic + Blueprint + NTC has `0` differing bytes vs. sequential.
- **B2 (`device.lost`):** Destroying a Dawn `GPUDevice` mid-`4096²` BC7 bake rejects cleanly with `S6kDeviceLostError` (no hang), sets `isDeviceLost = true`, immediately rejects subsequent calls, and leaves `0 B / 0 activeHandles`.
- **B4 (`synth-6k/worker`):** Zero-dep dual Browser Web Worker + Node `worker_threads` pool (`0` static `node:*`/`require`/`process.`); bit-exact across 4/4 tiers; `maxWorkers` enforced; corrupt payloads reject cleanly without poisoning the pool.
- **B5 (`cs_antirepeat_blend` — `test/astc-worker-living.test.mjs`):** `Tier2-Blueprint red_brick` `tileMAD=33.4/255`, `meanDrift=0.0045`, `stdRatio=0.957`, `wrapBorderRatio=0.97`; `Tier3-NTC pebbles` `tileMAD=40.6/255`, `meanDrift=0.0168`, `stdRatio=0.963`, `wrapBorderRatio=1.03`.
- **B6 (`cs_spot_edit` — `applySurfaceEdit`):** Localized `32×32` tile updates (`16/256` dirty tiles = `6.3%`) with **`0 / 0` untouched pixels outside `dirtyRect` changed** on both `rgba8unorm` and `bc7-rgba-unorm`, inside stamp `dH=-0.119`, `dRough=-0.825`, `dLuma=-0.080`.

### 4D. Packaging, Type Safety, Security & CI (Lane D)
- **`npm pack`:** `synth-6k-6.1.0.tgz` = **`1.820 MiB` packed / `2.499 MiB` unpacked (`102` files)** — down from `249.5 MB` (`469` files); external consumer install + Dawn BC7 bake passes with `0` errors / `0 B` leak.
- **Types & Bundles:** Per-entry `types/{index,baker,codec,schema,ledger,virtual-cache,worker}.d.ts` pass `npm run typecheck` (`0` errors) and `test/types-exports.test.mjs` (`2/2 PASS`, exact 1:1 runtime parity across 8 entry points); Rolldown browser ESM bundles clean (`576.62 kB` main, `46.76 kB` worker, `0` `node:*` imports).
- **Security & CI:** `viewer/serve.mjs` fixed for `EISDIR` and strict `ROOT + path.sep` traversal containment (`test/viewer-server.test.mjs` PASS); `.github/workflows/ci.yml` (`unit-types-pack` with `< 5 MB` guard + `gpu-lavapipe`) verified green on GitHub Actions `ubuntu-latest` (`39 pass / 0 fail / 2 optional @gelatin/engine skipped`, including BC7 & ASTC 4×4 on `llvmpipe`).

---

## 5. Complete 11-Material `1024×1024` Post-BC7 Audit & Physical Channels (RTX 3060 Dawn WebGPU)

Every quality metric below is measured at **`1024×1024`** post-BC7 (`evidence/verification-v6.json`). `vs 1K BC7` compares `.s6k` size against a **same-resolution `1024²`** mipped BC7 pair (`2.67 MiB`, or `4.00 MiB` when emissive/anisotropy adds a 3rd BC7 map). Historical idle `v6.0` warm JS/GPU timings are shown for reference.

| # | Material (`border`, `mask`) | `1K Src->BC7` | Tier | `.s6k` (KiB) | `vs 1K BC7` | Hist. JS / GPU 1K | `Alb PSNR` ↑ | `Relit PSNR` ↑ | `MS-SSIM` ↑ | `VGG LPIPS` ↓ | `Nrm°` ↓ | `dE` ↓ |
|---:|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | **`ornate_mosaic`** (`wrap`, `0x00`) | `36.89 dB` | `BP` | `130.4` | `20.9×` | `7.4 / 27.5 ms` | `27.49` | `27.18` | `0.9937` | `0.0151` | `1.47°` | `2.00` |
| | *Azulejo ceramic medallions* | `0.9994` | `NTC` | `488.7` | `5.6×` | `14.7 / 19.2 ms` | `31.99` | `32.09` | `0.9982` | `0.0019` | `0.98°` | `1.16` |
| 2 | **`tartan_plaid`** (`wrap`, `0x00`) | `35.58 dB` | `BP` | `142.9` | `19.1×` | `6.9 / 27.6 ms` | `28.60` | `28.50` | `0.9582` | `0.0504` | `7.64°` | `2.09` |
| | *Multi-harmonic woven plaid* | `0.9917` | `NTC` | `823.1` | `3.3×` | `19.8 / 19.8 ms` | `32.31` | `32.82` | `0.9800` | `0.0204` | `4.10°` | `1.43` |
| 3 | **`chainlink_fence`** (`wrap`, `0x05`) | `36.48 dB` | `BP` | `93.0` | `29.4×` | `4.3 / 27.8 ms` | `30.36` | `30.09` | `0.9841` | `0.0550` | `5.80°` | `1.90` |
| | *Cutout SDF + Metallic steel* | `0.9912` | `NTC` | `395.1` | `6.9×` | `12.6 / 19.0 ms` | `32.53` | `32.96` | `0.9928` | `0.0245` | `3.75°` | `1.49` |
| 4 | **`molten_lava`** (`wrap`, `0x08`) | `39.52 dB` | `BP` | `126.2` | `32.5×` | `4.5 / 27.0 ms` | `28.69` | `19.52` | `0.8782` | `0.1758` | `9.53°` | `2.74` |
| | *4× HDR emissive + basalt crust* | `0.9926` | `NTC` | `1,184.8` | `3.5×` | `28.3 / 19.7 ms` | `33.13` | `23.72` | `0.9684` | `0.0338` | `5.58°` | `1.71` |
| 5 | **`brushed_steel`** (`wrap`, `0x21`) | `51.89 dB` | `BP` | `100.6` | `40.7×` | `4.2 / 26.6 ms` | `39.67` | `33.97` | `0.9844` | `0.0413` | `0.83°` | `0.71` |
| | *Metallic + Anisotropic GGX* | `0.9989` | `NTC` | `373.7` | `11.0×` | `10.9 / 19.2 ms` | `46.91` | `39.07` | `0.9969` | `0.0080` | `0.53°` | `0.32` |
| 6 | **`red_brick`** (`wrap`, `0x00`) | `38.65 dB` | `BP` | `150.6` | `18.1×` | `6.0 / 26.9 ms` | `25.44` | `22.32` | `0.9174` | `0.1350` | `10.75°` | `3.77` |
| | *Castle brick + rough mortar* | `0.9971` | `NTC` | `1,343.1` | `2.0×` | `34.2 / 20.2 ms` | `31.29` | `28.90` | `0.9898` | `0.0101` | `5.60°` | `1.89` |
| 7 | **`veined_marble`** (`wrap`, `0x00`) | `51.12 dB` | `BP` | `77.5` | `35.2×` | `4.3 / 26.4 ms` | `36.95` | `36.98` | `0.9694` | `0.1622` | `0.34°` | `0.77` |
| | *Polished marble blocks & veins* | `0.9989` | `NTC` | `335.9` | `8.1×` | `12.8 / 19.4 ms` | `38.82` | `38.81` | `0.9871` | `0.0489` | `0.28°` | `0.63` |
| 8 | **`metal_plate`** (`wrap`, `0x01`) | `51.47 dB` | `BP` | `74.2` | `36.8×` | `4.5 / 26.0 ms` | `41.64` | `37.29` | `0.9872` | `0.0710` | `0.52°` | `0.50` |
| | *Painted metal + scraped seams* | `0.9987` | `NTC` | `322.3` | `8.5×` | `13.0 / 19.5 ms` | `43.99` | `38.86` | `0.9945` | `0.0195` | `0.44°` | `0.40` |
| 9 | **`pebbles`** (`wrap`, `0x00`) | `44.74 dB` | `BP` | `126.0` | `21.7×` | `5.0 / 26.3 ms` | `27.62` | `24.69` | `0.9287` | `0.1718` | `8.99°` | `2.77` |
| | *Deep-relief dry river pebbles* | `0.9988` | `NTC` | `1,112.4` | `2.5×` | `28.3 / 19.6 ms` | `33.64` | `30.48` | `0.9913` | `0.0123` | `4.81°` | `1.36` |
| 10 | **`palm_bark`** (`wrap`, `0x00`) | `43.85 dB` | `BP` | `129.1` | `21.2×` | `7.2 / 26.5 ms` | `25.83` | `25.13` | `0.9305` | `0.1167` | `3.89°` | `3.34` |
| | *Fibrous tropical palm bark* | `0.9994` | `NTC` | `522.9` | `5.2×` | `13.5 / 19.5 ms` | `29.60` | `28.71` | `0.9880` | `0.0186` | `3.22°` | `2.09` |
| 11 | **`danger_sign`** (`clamp`, `0x01`) | `40.85 dB` | `BP` | `146.4` | `18.7×` | `7.0 / 25.9 ms` | `26.21` | `24.92` | `0.9515` | `0.0832` | `6.01°` | `2.96` |
| | *`v6-hero` Painted Typography* | `0.9983` | `NTC` | `1,489.3` | `1.8×` | `46.1 / 20.8 ms` | `33.62` | `31.60` | `0.9925` | `0.0133` | `2.94°` | `1.45` |
| | **MEDIAN (11 mats)** | `40.85 dB` | **`BP`** | **`126.2`** | **`21.7×`** | **`5.0 / 26.6 ms`** | **`28.60`** | **`27.18`** | **`0.9582`** | **`0.0832`** | **`5.80°`** | **`2.09`** |
| | **MEDIAN (11 mats)** | `0.9983` | **`NTC`** | **`522.9`** | **`5.2×`** | **`14.7 / 19.5 ms`** | **`33.13`** | **`32.09`** | **`0.9913`** | **`0.0186`** | **`3.22°`** | **`1.43`** |

### 5A. Physical Channel, 4K Mode-Q & Historical Ultra Water Notes
- **Cutout Opacity (`chainlink_fence`):** Foreground IoU `0.9895` (BP) / `0.9935` (NTC); max Castaño BC7 mip drift `0.0086` / `0.0085` across Mips `0..5` (Mip 6 hits period-16 Nyquist fold).
- **HDR Emissive (`molten_lava`, `4.0×`):** Cold-crust P95 post-BC7 leak `0.0` (mean `6.4e-7` BP / `1.1e-7` NTC); dark-room (`EV=-3.5`) PSNR `32.77` / `39.80 dB`.
- **Anisotropy (`brushed_steel`):** Post-BC7 `min ||v|| = 0.9922`, `0` collapse blocks, ortho-relit PSNR `35.75` (BP) / `41.03 dB` (NTC).
- **4K Mode-Q Tiling:** `0/255 (0 px)` tiled-vs-monolithic diff across Classic, Blueprint, and NTC (`42.67 MiB` resident 4K BC7 pair).
- **Tier 2 `detailSeed` (`red_brick`):** `63,458 px (6.05%)`, `0.021/255` mean delta at default `detailStrength = 1.0` (visually subtle — use `antiRepeat` for visible variation).
- **Historical Idle `v6.0` Gelatin Ultra Water Case Study (RTX 3060 Chrome WebGPU, 1080p 4× MSAA, 42 `1024²` BC7 layers):** `14.43 MiB` standalone HTML (down from `31.35 MiB` `512²` RGBA8), `508.47 MiB` desktop peak VRAM (`0 B` leak), harmonic mean **`184.25 FPS` vs. `182.78 FPS`** baseline (`+0.8%`; arithmetic mean `208.43 vs. 196.33` was skewed by `+12.3 FPS` from `Open Ocean` alone while 8 of 16 views were `0.1–0.4 ms` slower sampling `4×`-higher-res terrain). Historical `?mobile=1` (`209.49 MiB`) was measured with desktop BC7 on an RTX 3060, not on a physical phone.

---

## 6. Tier 1 (`5–11 KiB`) Stochastic Synthesis, Provenance & Suitability Audit (Lanes F1 & F3)

All **41/41** benchmark materials (`125/125` files, `0` `local:` paths) in [`datasets/pbr-bench/manifest.json`](datasets/pbr-bench/manifest.json) trace bit-for-bit by SHA-256 & MD5 to public **CC0-1.0** Poly Haven and AmbientCG assets (including all 10 formerly-`local:cc0-4k` scans matched to Poly Haven CC0-1.0 with zero retraining needed).

### 6A. Tier 1 Visual Suitability Summary (`34` Classic `~5.2 KiB` Presets + `danger_sign`)
- **`good` (`17/34`):** `basalt_rock`, `volc_cliff`, `moss_rock`, `sand_dry`, `sand_wet`, `jungle_leaf`, `reef_coral`, `oak_bark`, `cracked_concrete`, `asphalt`, `coarse_rust`, `corrugated_iron`, `brown_leather`, `cracked_mud`, `snow`, `grass_turf`, `molten_lava`.
- **`usable` (`11/34`):** `pebbles`, `pier_wood`, `palm_bark`, `red_brick`, `cobblestone`, `clay_roof_tiles`, `terracotta_tiles`, `oak_planks`, `damaged_plaster`, `denim_fabric`, `brushed_steel`.
- **`unsuitable` (`6/34` + `danger_sign`):** `herringbone_wood`, `metal_plate`, `veined_marble`, `chainlink_fence`, `tartan_plaid`, `ornate_mosaic`, plus `danger_sign` (`clamp` typography) — `tools/s6k-train-nca.py` automatically detects **7/7** via `assess_tier1_suitability()` and recommends Tier 2 Blueprint or Tier 3 NTC.

### 6B. v5.0 Unseen 5-Material Torture Summary (Tier 1 Stochastic NCA, `x >= W/2` Holdout)

| Variant | Profile / Mode | Bytes (Med / Max) | `SWD7D` ↓ (Med) | `Patch SWD` ↓ | `Polar PSD` ↓ |
|---|---|---:|---:|---:|---:|
| **`fast-classic`** | `H=64 Q7` `--mode fast` | `5,300` / `5,379 B` | `0.203` | `0.226` | `0.130` |
| **`fast-ultra`** | `H=128 Q8` `--mode fast` | `11,540` / `11,594 B` | `0.181` | `0.195` | `0.171` |
| **`classic`** | `H=64 Q7` `--mode quality` | `5,291` / `5,314 B` | `0.140` | `0.169` | `0.247` |
| **`ultra`** | `H=128 Q8` `--mode quality` | `11,498` / `11,548 B` | `0.135` | `0.149` | `0.189` |

### 6C. Complete 29-Material `v4-core` Held-Out Right-Half (`x >= W/2`) Table (`Classic`, `1024²`)

| # | Material | Public CC0 Source | Suitability | `.s6k` (B) | `SWD7D` ↓ | `Patch SWD` ↓ | `Polar PSD` ↓ | `BC7 T0/T1` (dB) | `Mod-4` |
|---:|---|---|---|---:|---:|---:|---:|---|---:|
| 1 | `basalt_rock` | `polyhaven:seaside_rock` | `good` | 5,306 | 0.086 | 0.092 | 0.076 | 45.59 / 29.46 | 1.10× |
| 2 | `volc_cliff` | `polyhaven:rock_face` | `good` | 5,312 | 0.184 | 0.203 | 0.248 | 46.40 / 31.46 | 1.13× |
| 3 | `moss_rock` | `polyhaven:lichen_rock` | `good` | 5,302 | 0.138 | 0.140 | 0.115 | 41.21 / 26.96 | 1.09× |
| 4 | `sand_dry` | `polyhaven:coast_sand_01` | `good` | 5,301 | 0.152 | 0.141 | 0.082 | 45.37 / 29.14 | 1.11× |
| 5 | `sand_wet` | `polyhaven:coast_sand_02` | `good` | 5,312 | 0.189 | 0.199 | 0.120 | 45.61 / 29.94 | 1.27× |
| 6 | `pebbles` | `polyhaven:dry_river_pebbles` | `usable` | 5,355 | 0.178 | 0.125 | 0.177 | 38.86 / 32.04 | 1.11× |
| 7 | `pier_wood` | `polyhaven:old_planks_02` | `usable` | 5,268 | 0.189 | 0.230 | 0.166 | 44.19 / 33.16 | 1.12× |
| 8 | `palm_bark` | `polyhaven:palm_tree_bark` | `usable` | 5,354 | 0.339 | 0.266 | 0.121 | 33.94 / 32.46 | 1.06× |
| 9 | `jungle_leaf` | `polyhaven:leafy_grass` | `good` | 5,314 | 0.173 | 0.084 | 0.079 | 36.22 / 23.25 | 1.12× |
| 10 | `reef_coral` | `polyhaven:coral_ground_02` | `good` | 5,299 | 0.104 | 0.102 | 0.231 | 33.59 / 26.31 | 1.20× |
| 11 | `red_brick` | `polyhaven:castle_brick_02_red` | `usable` | 5,322 | 0.191 | 0.086 | 0.223 | 39.95 / 27.92 | 1.11× |
| 12 | `cobblestone` | `polyhaven:cobblestone_large_01` | `usable` | 5,319 | 0.119 | 0.134 | 0.120 | 43.12 / 32.41 | 1.11× |
| 13 | `clay_roof_tiles` | `polyhaven:clay_roof_tiles` | `usable` | 5,317 | 0.097 | 0.088 | 0.129 | 45.70 / 33.15 | 1.12× |
| 14 | `terracotta_tiles` | `polyhaven:roof_tiles_14` | `usable` | 5,312 | 0.190 | 0.171 | 0.160 | 46.55 / 36.57 | 1.18× |
| 15 | `herringbone_wood` | `polyhaven:herringbone_parquet` | `unsuitable` | 5,349 | 0.117 | 0.140 | 0.144 | 43.72 / 43.71 | 1.08× |
| 16 | `oak_planks` | `polyhaven:weathered_brown_planks` | `usable` | 5,282 | 0.120 | 0.117 | 0.263 | 35.40 / 38.45 | 1.10× |
| 17 | `oak_bark` | `polyhaven:bark_brown_02` | `good` | 5,313 | 0.169 | 0.098 | 0.121 | 42.67 / 28.78 | 1.19× |
| 18 | `cracked_concrete` | `polyhaven:cracked_concrete_wall` | `good` | 5,367 | 0.130 | 0.108 | 0.125 | 39.42 / 32.16 | 1.05× |
| 19 | `damaged_plaster` | `polyhaven:damaged_plaster` | `usable` | 5,351 | 0.192 | 0.156 | 0.219 | 42.22 / 32.56 | 1.09× |
| 20 | `asphalt` | `polyhaven:asphalt_02` | `good` | 5,295 | 0.112 | 0.132 | 0.095 | 36.82 / 26.86 | 1.12× |
| 21 | `coarse_rust` | `polyhaven:rust_coarse_01` | `good` | 5,322 | 0.317 | 0.279 | 0.188 | 35.14 / 31.47 | 1.09× |
| 22 | `corrugated_iron` | `polyhaven:corrugated_iron_02` | `good` | 5,279 | 0.102 | 0.112 | 0.259 | 46.81 / 36.22 | 1.09× |
| 23 | `metal_plate` | `polyhaven:metal_plate` | `unsuitable` | 5,323 | 0.275 | 0.324 | 0.386 | 48.78 / 49.77 | 1.17× |
| 24 | `denim_fabric` | `polyhaven:denim_fabric` | `usable` | 5,292 | 0.184 | 0.200 | 0.281 | 31.38 / 33.43 | 1.10× |
| 25 | `brown_leather` | `polyhaven:brown_leather` | `good` | 5,378 | 0.099 | 0.088 | 0.172 | 39.42 / 30.62 | 1.13× |
| 26 | `veined_marble` | `polyhaven:marble_01` | `unsuitable` | 5,300 | 0.213 | 0.199 | 0.350 | 49.42 / 47.91 | 1.11× |
| 27 | `cracked_mud` | `polyhaven:brown_mud_dry` | `good` | 5,368 | 0.112 | 0.096 | 0.085 | 41.40 / 25.81 | 1.08× |
| 28 | `snow` | `polyhaven:snow_02` | `good` | 5,319 | 0.172 | 0.182 | 0.223 | 48.64 / 30.13 | 1.08× |
| 29 | `grass_turf` | `polyhaven:forrest_ground_01` | `good` | 5,324 | 0.071 | 0.066 | 0.091 | 29.42 / 22.77 | 1.10× |
| | **MEDIAN (29 core)** | **100% Public CC0-1.0** | `16G / 10U / 3X` | **5,314 B** | **0.169** | **0.134** | **0.160** | **42.22 / 31.47** | **1.11×** |

---

## 7. `v6.2.0` Controlled Quality Ablation & 10-Material Unseen 4K CC0 Holdout Suite

### 7A. Phase A (Normal-Aware BC7) & Phase B (RTX-NTC v6.2) Controlled 1K Ablation (`evidence/v62-ablation.json`)

Measured on RTX 3060 Dawn WebGPU (`0 B` GPU leak) at matching grid sizes, isolating `FLAG_NORMAL_WEIGHTED` BC7 Mode 4/5/6 (applied directly to unchanged `v6.1.0` `.s6k` files) and full `v6.2` (fixed Stage 1 schedule + asymmetric zero-aligned `(g_neg, g_pos)` quantization + multi-scale Laplacian/NormalXY HF loss + normal-aware BC7):

| Material (`1024²` Post-BC7) | `v6.1.0` Baseline BC7 | Phase A Only (`v6.1.0` `.s6k` + `v6.2` BC7) | Full `v6.2` (Trained + `v6.2` BC7) | Notes |
|---|---:|---:|---:|---|
| **`red_brick`** (`G1=512² Q5`) | `31.29 dB` / `5.79°` / LPIPS `.0101` (`1,375,337 B`) | `31.29 dB` / **`4.37°`** (`-1.42°`) / `.0101` | **`31.44 dB`** (`+0.15`) / **`4.27°`** (`-1.52°`) / **`.0099`** (`1,396,348 B`) | Pure normal win with `0.00 dB` albedo cost |
| **`pebbles`** (`G1=448² Q6`) | `33.63 dB` / `5.00°` / Rgh `.0110` (`1,139,085 B`) | `33.63 dB` / **`4.18°`** (`-0.82°`) / `.0110` | `33.60 dB` (`-0.03`) / **`4.14°`** (`-0.86°`) / **`.0109`** (`1,156,709 B`) | Normal `-0.86°`, Rgh slightly better |
| **`veined_marble`** (`G1=320² Q6`) | `38.82 dB` / `0.32°` (`343,950 B`) | `38.82 dB` / **`0.30°`** (`-0.02°`) | `38.78 dB` (`-0.04`) / `0.31°` (`335,006 B`, **`-8.7 KiB`**) | Near parity at smaller size |
| **`palm_bark`** (`4096×8192`) | `29.60 dB` / `3.29°` (`535,457 B`) | `29.60 dB` / **`3.24°`** (`-0.05°`) | `27.85 dB`* / `3.27°` (`567,719 B`) | *Full-frame reflects 384-px C¹ vertical wrap cross-fade cutting seam MAE `17.33 -> 9.88` (untouched rows `96..1024`: `29.76` vs `29.42 dB`, `+0.34 dB`)* |

### 7B. Phase B Controlled True-4K (`4096²` Post-BC7) Ablation (`evidence/v62-ablation.json`)

| Material (`4096²` Post-BC7) | 1K-Bicubic | `v6.1.0` `ntc-4k` + `v6.2` BC7 | **`v6.2.0` `presets/ntc-4k/` (Post-BC7)** | `v6.2` Delta (BC7) |
|---|---:|---:|---:|---:|
| **`ornate_mosaic`** (`1024² Q4`) | `26.08 dB` | `34.84 dB` / `1.53°` / Rgh `.0068` / FC `0.826×` / LPIPS `.0571` (`2.26 MiB`) | **`36.43 dB`** (`36.65` RGBA8) / **`1.37°`** / **`.0055`** / **`0.880×`** / **`.0247`** (`2.43 MiB`) | **`+1.59 dB`**, `-0.16°`, `-56.7%` LPIPS |
| **`pebbles`** (`1024² Q4`) | `31.32 dB` | `32.15 dB` / `4.99°` / Rgh `.0121` / LPIPS `.2895` (`3.09 MiB`) | **`32.76 dB`** (`32.80` RGBA8) / **`4.71°`** / **`.0112`** / **`.2639`** (`3.53 MiB`) | **`+0.61 dB`**, `-0.28°` |
| **`pebbles`** (`1280² Q3`, shipped) | `31.32 dB` | *(same baseline above)* | **`33.26 dB`** (`33.32` RGBA8, `+1.94` vs 1K bic) / **`4.55°`** / **`.0109`** / **`.2490`** (`3.66 MiB`) | **`+1.11 dB`**, `-0.44°`, `-14.0%` LPIPS |
| **`red_brick`** (`1024² Q4`) | `27.16 dB` | `28.59 dB` / `7.62°` / Rgh `.0071` / FC `0.316×` / LPIPS `.2516` (`3.75 MiB`) | **`29.05 dB`** (`29.10` RGBA8) / **`7.21°`** / **`.0069`** / **`0.344×`** / **`.2305`** (`3.88 MiB`) | **`+0.46 dB`**, `-0.41°` |
| **`danger_sign`** (`1024² Q4`) | `25.79 dB` | `28.16 dB` / `10.74°` / Rgh `.0181` / FC `0.361×` / LPIPS `.1983` (`3.26 MiB`) | **`28.48 dB`** (`28.50` RGBA8) / **`10.44°`** / `.0185` / **`0.386×`** / **`.1863`** (`3.66 MiB`) | **`+0.32 dB`**, `-0.30°` |

### 7C. Phase C — 10-Material Brand-New Unseen 4K CC0 Holdout Suite (`evidence/benchmark-v62-unseen-10.json`)

**Zero-overlap holdout (`datasets/pbr-unseen-4k/manifest.json`, `0 B` GPU leak, RTX 3060 Dawn WebGPU):** All 10 scans are fresh `4096×4096` Poly Haven CC0-1.0 PBR assets never used in `pbr-bench`. Both Synth-6K and AVIF post-BC7 runs use the exact same `v6.2` normal-aware BC7 encoder.

#### 10-Material Unseen 1K Summary (`1024²` Post-BC7)

| Codec / Operating Point | Total (10 Mats) | Med / Mean Size | Albedo PSNR ↑ *(Med / Mean)* | Normal Err ↓ *(Med / Mean)* | Roughness MAE ↓ *(Med / Mean)* | MS-SSIM ↑ *(Med / Mean)* | VGG LPIPS ↓ *(Med / Mean)* |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Synth-6K `Blueprint`** | `1.35 MiB` (`1,417,646 B`) | `138.2` / `138.4 KiB` | `29.93` / `30.55 dB` | **`4.89°`** / **`6.65°`** | **`0.0083`** / **`0.0092`** | `0.9238` / `0.9172` | `0.1697` / `0.1585` |
| **AVIF** *(BP bytes, post-BC7)* | `1.27 MiB` (`1,336,294 B`) | `130.2` / `130.5 KiB` | `31.64` / `31.81 dB` | `5.17°` / `7.13°` | `0.0099` / `0.0108` | `0.9481` / `0.9524` | `0.1098` / `0.1069` |
| **KTX2 ETC1S `q=160`** | `5.15 MiB` (`5,395,505 B`) | `534.1` / `526.9 KiB` | `31.92` / `32.35 dB` | `4.87°` / `6.45°` | `0.0184` / `0.0197` | `0.9564` / `0.9542` | `0.0820` / `0.0943` |
| **Synth-6K `NTC`** (`1K`) | `9.17 MiB` (`9,613,556 B`) | `1,112.4` / `938.8 KiB` | `34.69` / `34.41 dB` | **`2.73°`** / **`3.52°`** | **`0.0066`** / **`0.0069`** | `0.9827` / `0.9836` | `0.0303` / `0.0281` |
| **AVIF** *(NTC bytes, post-BC7)* | `8.96 MiB` (`9,395,803 B`) | `1,066.1` / `917.6 KiB` | **`39.86`** / **`39.53 dB`** | `3.37°` / `4.45°` | `0.0073` / `0.0083` | **`0.9942`** / **`0.9934`** | **`0.0157`** / **`0.0159`** |
| **AVIF** *(fixed `q=80`, post-BC7)* | `7.49 MiB` (`7,858,775 B`) | `718.0` / `767.5 KiB` | `38.48` / `38.37 dB` | `3.68°` / `4.56°` | `0.0075` / `0.0086` | `0.9924` / `0.9922` | `0.0163` / `0.0191` |
| **KTX2 UASTC+Zstd** | `27.48 MiB` (`28,811,329 B`) | `2,832.6` / `2,813.6 KiB` | **`40.03`** / **`40.42 dB`** | **`1.90°`** / **`2.65°`** | `0.0072` / **`0.0067`** | **`0.9948`** / **`0.9945`** | **`0.0091`** / **`0.0141`** |

#### Unseen `optimiseMaterials()` Validation @ `KTX2 ETC1S q=160` Exact Total Budget (`5.15 MiB` = `5,395,505 B`)

| 10-Material Unseen Pack (`exact-bnb`) | Total Bytes (MiB) | Mean PSNR ↑ | Mean Normal Err ↓ | Mean Roughness ↓ | Mean MS-SSIM ↑ | Mean LPIPS ↓ | Tier Split (`NTC` / `BP`) |
|---|---:|---:|---:|---:|---:|---:|---|
| **KTX2 ETC1S `q=160`** *(baseline)* | `5,395,505 B` (`5.15 MiB`) | `32.35 dB` | `6.45°` | `0.0197` | `0.9542` | `0.0943` | `10 ETC1S` |
| **`optimiseMaterials(priority: 'colour')`** | **`5,179,537 B` (`4.94 MiB`)** | **`32.71 dB`** (`+0.36`) | **`5.26°`** (`-1.19°`) | **`0.0085`** (`2.31×`) | `0.9471` | `0.1015` | `5 NTC + 5 BP` *(NTC: `patterned_tile`, `weathered_wood`, `woven_carpet`, `rusted_metal`, `fine_gravel`)* |
| **`optimiseMaterials(priority: 'balanced')`** | **`5,227,357 B` (`4.99 MiB`)** | `32.13 dB` (`-0.22`) | **`4.46°`** (`-1.99°`) | **`0.0075`** (`2.61×`) | **`0.9576`** | **`0.0830`** | `4 NTC + 6 BP` *(NTC: `pine_bark`, `grained_leather`, `forest_floor`, `fine_gravel`)* |
| **`optimiseMaterials(priority: 'normals')`** | **`5,202,079 B` (`4.96 MiB`)** | `31.98 dB` (`-0.37`) | **`4.29°`** (`-2.16°`) | **`0.0081`** (`2.44×`) | `0.9529` | `0.0968` | `4 NTC + 6 BP` *(NTC: `pine_bark`, `forest_floor`, `rough_stucco`, `fine_gravel`)* |

#### Per-Material Unseen 4K (`ntc-4k`) & 1K Results (`9/10` Beat 1K-Bicubic on RGBA8 & BC7; `32.15 MiB` Total / `3.10 MiB` Med)

| Material (`polyhaven` CC0-1.0) | 1K `BP` (`PSNR/Nrm°`) | 1K `NTC` (`PSNR/Nrm°`) | 1K `AVIF-NTC` | 1K `ETC1S q160` | 4K `ntc-4k` Grid & Size | 4K `RGBA8` / `BC7` PSNR | 1K-Bicubic 4K | Δ vs 1K-Bic (RGBA8) | 4K BC7 Nrm° |
|---|---:|---:|---:|---:|---|---:|---:|---:|---:|
| **`patterned_tile`** (`floor_tiles_06`) | `36.56` / `1.09°` | `38.83` / `1.08°` | `42.42` / `1.09°` | `37.25` / `1.14°` | `G1=896² Q4` (`2.52 MiB`) | **`37.39` / `37.32 dB`** | `36.21 dB` | **`+1.18 dB`** | `1.79°` |
| **`weathered_wood`** (`rough_wood`) | `29.73` / `4.30°` | `35.69` / `2.28°` | `41.25` / `3.14°` | `32.76` / `4.64°` | `G1=1024² Q4` (`3.63 MiB`) | **`31.41` / `31.39 dB`** | `29.04 dB` | **`+2.37 dB`** | `1.84°` |
| **`pine_bark`** (`pine_bark`) | `30.13` / `8.12°` | `34.06` / `3.91°` | `38.75` / `4.81°` | `32.12` / `7.47°` | `G1=1024² Q4` (`3.71 MiB`) | **`32.18` / `32.16 dB`** | `31.83 dB` | **`+0.35 dB`** | `5.74°` |
| **`woven_carpet`** (`dirty_carpet`) | `27.60` / `6.35°` | `34.15` / `3.81°` | `39.16` / `4.04°` | `30.53` / `6.40°` | `G1=1024² Q3` (`3.07 MiB`) | **`30.58` / `30.54 dB`** | `27.09 dB` | **`+3.49 dB`** | `5.08°` |
| **`rusted_metal`** (`rusty_metal_02`) | `33.09` / `1.94°` | `35.23` / `1.44°` | `37.99` / `1.59°` | `31.73` / `1.88°` | `G1=896² Q4` (`2.50 MiB`) | **`33.35` / `33.32 dB`** | `32.91 dB` | **`+0.44 dB`** | `0.65°` |
| **`cracked_asphalt`** (`asphalt_04`) | `27.43` / `5.38°` | `31.65` / `3.18°` | `42.67` / `3.49°` | `30.28` / `4.92°` | `G1=1024² Q3` (`3.07 MiB`) | **`24.14` / `24.13 dB`** | `22.58 dB` | **`+1.56 dB`** | `5.89°` |
| **`grained_leather`** (`leather_white`) | `32.40` / `2.36°` | `35.57` / `1.93°` | `40.56` / `2.07°` | `33.99` / `2.45°` | `G1=1024² Q4` (`3.99 MiB`) | **`27.84` / `27.82 dB`** | `26.73 dB` | **`+1.11 dB`** | `2.25°` |
| **`forest_floor`** (`forest_leaves_02`) | `22.07` / `16.74°` | `26.11` / `8.33°` | `31.75` / `10.63°` | `25.66` / `15.99°` | `G1=1024² Q3` (`3.08 MiB`) | **`25.81` / `25.75 dB`** | `24.14 dB` | **`+1.67 dB`** | `11.68°` |
| **`rough_stucco`** (`plastered_wall_02`) | `43.28` / `4.40°` | `44.95` / `2.28°` | `44.90` / `3.25°` | `41.71` / `4.82°` | `G1=1024² Q4` (`3.46 MiB`) | `42.51` / `42.36 dB` | `42.92 dB` | `-0.41 dB` *(loss)* | `3.13°` |
| **`fine_gravel`** (`gravel_embedded_concrete`) | `23.25` / `15.84°` | `27.87` / `7.00°` | `35.84` / `10.37°` | `27.44` / `14.78°` | `G1=1024² Q3` (`3.13 MiB`) | **`25.62` / `25.60 dB`** | `23.92 dB` | **`+1.70 dB`** | `7.95°` |

**Unseen Holdout Win Tallies (`1024²` Post-BC7):**
- **NTC (`9.17 MiB`) vs. KTX2 ETC1S `q=160` (`5.15 MiB`):** NTC wins **`10/10`** PSNR, **`10/10`** Normal°, **`10/10`** Roughness, **`10/10`** MS-SSIM, **`10/10`** LPIPS.
- **NTC (`9.17 MiB`) vs. AVIF same-bytes (`8.96 MiB`):** **NTC wins `10/10` Normal° (`3.52° vs 4.45°`) and `7/10` Roughness (`0.0069 vs 0.0083`)**; **AVIF wins `9/10` Albedo PSNR (`39.53 vs 34.41 dB`), `10/10` MS-SSIM, `8/10` LPIPS (`0.0159 vs 0.0281`)**.
- **Blueprint (`1.35 MiB`) vs. AVIF same-bytes (`1.27 MiB`):** **Blueprint wins `10/10` Normal° (`6.65° vs 7.13°`) and `9/10` Roughness (`0.0092 vs 0.0108`)**; **AVIF wins `9/10` PSNR (`31.81 vs 30.55 dB`), `9/10` MS-SSIM, `9/10` LPIPS**.
- **NTC (`9.17 MiB`) vs. KTX2 UASTC+Zstd (`27.48 MiB`, `3.0×` larger):** UASTC wins 1K PSNR (`40.42 dB`) and Normals (`2.65°`) at `3.0×` total bytes; NTC matches Roughness (`0.0069 vs 0.0067` mean).

---

## 8. `v6.4.0` Sharp-4K Hero + 10-Material Unseen 4K Results

**Architecture & Training Summary (`tools/s6k-train-ntc.py`, `src/s6k-baker.js`, RTX 3060 Dawn WebGPU `4096²` Mode-Q BC7 & RGBA8, `0 B` GPU leak / `0` active handles):**
`v6.4.0` pairs a higher-density **`G1=1536²` (`Q2`/`Q3`)** feature grid with **Pillar 2 RDP (`HAS_FINE_NCA` `H=32`, `steps=(2,2)`)** micro-detail synthesis directly at `4096²`, trained with **shuffled 100%-coverage contiguous 4K crops**, fixed ch7 `+0.25` initialization, scaled deadzone snap (`< 0.50`), and decoupled `isBlueprint`/`hasFineNca` baker routing. Across all 14 audited Sharp-4K materials (`4` hero + `10` unseen), `.s6k` file sizes span **`3.63–4.49 MiB`** (**`9.5×–11.8×` smaller** than a `42.67 MiB` 4K mipmapped BC7 texture pair, or `7.1×–8.8×` vs `32.0 MiB` mip0) with JS decode times of `210.8–254.2 ms` (run off the main thread via `decodeS6kAsync()`).

### 8A. Hero 4 Sharp-4K Results (`presets/ntc-4k/`, `evidence/v64-sharp-4k-hero.json`)

| Material (`border`, Grid + Fine-NCA) | Size *(vs 42.67 MiB 4K BC7)* | `1K-Bic` 4K | `4K BC7` / `RGBA8` PSNR | `Δ vs 1K-Bic` *(BC7)* | `Nrm°` *(BC7)* | `Rgh MAE` | `FC` *(Off-4)* | `Fine Corr` | `MS-SSIM` / `LPIPS` | `Mode-Q Seam` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`ornate_mosaic`** (`wrap`, `1536² Q3 + H32`) | `3.63 MiB` (`11.77×`) | `26.08 dB` | **`37.97` / `38.16 dB`** | **`+11.89 dB`** | **`1.15°`** | `0.0041` | **`0.983×`** (`0.982×`) | `0.882` | `0.9972` / **`.0203`** | **`0`** |
| **`pebbles`** (`wrap`, `1536² Q2 + H32`)* | `3.78 MiB` (`11.27×`) | `31.32 dB` | **`32.00` / `31.99 dB`** | **`+0.68 dB`** | `5.12°` | `0.0122` | **`0.892×`** (`0.876×`) | `0.137` | `0.9522` / **`.2351`** | **`0`** |
| **`red_brick`** (`wrap`, `1536² Q2 + H32`) | `4.28 MiB` (`9.97×`) | `27.16 dB` | **`29.39` / `29.43 dB`** | **`+2.23 dB`** | **`7.03°`** | `0.0070` | **`0.975×`** (`0.921×`) | `0.355` | `0.9584` / **`.1726`** | **`0`** |
| **`danger_sign`** (`clamp`, `1536² Q2 + H32`)† | `4.26 MiB` (`10.02×`) | `25.79 dB` | **`28.77` / `28.70 dB`** | **`+2.98 dB`** | **`9.85°`** | `0.0201` | **`0.728×`** (`0.857×`) | `0.547` | `0.9616` / **`.1724`** | **`0` (`v6.4.1`)†** |
| **Hero Median / Total (`15.95 MiB`, `16,723,939 B`)** | **`4.02 MiB` med** | `26.62 dB` | **`30.70 dB` BC7** (`4/4` win) | **`+2.60 dB`** | **`6.08°`** | **`0.010`** | **`0.933×`** (`0.899×`) | **`0.451`** | **`0.960`** / **`.172`** | **`0` (`4/4`)** |

*Honest Hero Notes:*
- \*`pebbles` MSE-vs-perceptual trade-off: relative to `v6.2`'s `1280² Q3` (`33.26 dB`, `4.55°`, `FC 0.252×`, VGG-19 Cos `0.2490`), `v6.4` trades `-1.26 dB` pixel-MSE PSNR and `+0.57°` normal error to raise 4K Fine Contrast **`3.54×`** (`0.252× -> 0.892×`) and reduce VGG-19 cosine (`0.2490 -> 0.2351`), while still beating 1K-bicubic (`+0.68 dB`). On the other 3 hero materials (`ornate_mosaic`, `red_brick`, `danger_sign`), `v6.4` improves **PSNR, Normals, Fine Contrast, AND VGG-19 cosine simultaneously**.
- †`danger_sign` Mode-Q seam audit (`v6.4.1` fix): In `v6.4.0` (`evidence/v64-sharp-4k-hero.json`), `danger_sign` (`borderMode=clamp` + `hasFineNca=true`) had `0/255` interior seam error (`0 / 984,064` interior pixels) but an outer `<=16 px` canvas rim diff (max `48/255`) because `cs_ntc_init_fine` wrapped negative apron halos. **`v6.4.1` fixed `borderClamp` handling in `shaders/s6k/s6k_ntc_blueprint.slang` (`cs_ntc_decode` & `cs_ntc_init_fine`) and `src/s6k-baker.js`**: `danger_sign` (and all 3 wrap hero presets) now achieve **`0` differing bytes across 100% of all `4096×4096` pixels (including outer 16px rim)** in BOTH RGBA8 (`134,217,728` bytes) and mipped BC7 (`33,554,432` bytes), enforced in CI by `test/visual-regression-4k.test.mjs`.

### 8B. 10-Material Brand-New Unseen 4K CC0 Holdout Suite (`evidence/benchmark-v64-unseen-10-4k.json`)

Evaluated on the exact same **zero-overlap** 10-material Poly Haven CC0-1.0 holdout (`datasets/pbr-unseen-4k/manifest.json`, `0 B` GPU leak, RTX 3060 Dawn WebGPU):
- **Sharpness Jump (`v6.2 -> v6.4`):** Median 4K Fine Contrast Ratio leaps from **`0.256×` BC7 (`0.248×` RGBA8)** in `v6.2` to **`0.923×`** (`offCenter4MeanFc = 0.909×`, radial HF PSD log error `0.001`), eliminating `v6.2`'s softened 4K micro-grain across all 4 quadrants.
- **Fidelity & Seam Audit:** **`10/10`** beat 1K-bilinear and **`9/10`** beat 1K-bicubic on BOTH BC7 (`31.95 dB` med, **`+1.49 dB`** med vs 1K-bicubic; up to **`+5.36 dB`** on `woven_carpet`) and RGBA8 (`31.96 dB` med, `+1.43 dB` med), with **`0/255` Mode-Q seam error on `10/10`**.

| Material (`polyhaven` CC0-1.0, Grid + H32) | Size *(vs 42.67 MiB 4K BC7)* | `1K-Bic` 4K | `4K BC7` / `RGBA8` PSNR | `Δ vs 1K-Bic` *(BC7)* | `Nrm°` *(BC7)* | `Rgh MAE` | `FC` *(Off-4)* | `Fine Corr` | `MS-SSIM` / `LPIPS` | `Seam` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`patterned_tile`** (`floor_tiles_06`, `1536² Q3`) | `4.18 MiB` (`10.21×`) | `36.21 dB` | **`36.74` / `36.71 dB`** | **`+0.53 dB`** | `1.88°` | `0.0058` | `1.257×` (`0.600×`) | `0.051` | `0.9564` / `.2743` | **`0`** |
| **`weathered_wood`** (`rough_wood`, `1536² Q2`) | `4.21 MiB` (`10.13×`) | `29.04 dB` | **`31.85` / `31.86 dB`** | **`+2.81 dB`** | `1.92°` | `0.0092` | `0.926×` (`0.878×`) | `0.312` | `0.9683` / `.1542` | **`0`** |
| **`pine_bark`** (`pine_bark`, `1536² Q2`) | `4.26 MiB` (`10.01×`) | `31.83 dB` | **`32.04` / `32.06 dB`** | **`+0.21 dB`** | `6.32°` | `0.0110` | `0.802×` (`0.850×`) | `0.115` | `0.9513` / `.2323` | **`0`** |
| **`woven_carpet`** (`dirty_carpet`, `1536² Q2`) | `4.43 MiB` (`9.63×`) | `27.09 dB` | **`32.45` / `32.64 dB`** | **`+5.36 dB`** | `4.89°` | `0.0180` | `0.942×` (`0.984×`) | `0.572` | `0.9773` / `.1099` | **`0`** |
| **`rusted_metal`** (`rusty_metal_02`, `1536² Q3`) | `4.27 MiB` (`10.00×`) | `32.91 dB` | **`33.63` / `33.60 dB`** | **`+0.72 dB`** | `0.73°` | `0.0151` | `0.791×` (`0.858×`) | `0.145` | `0.9727` / `.1588` | **`0`** |
| **`cracked_asphalt`** (`asphalt_04`, `1536² Q2`) | `4.49 MiB` (`9.50×`) | `22.58 dB` | **`24.20` / `24.22 dB`** | **`+1.62 dB`** | `5.38°` | `0.0115` | `0.917×` (`0.972×`) | `0.340` | `0.9321` / `.2371` | **`0`** |
| **`grained_leather`** (`leather_white`, `1536² Q2`) | `4.45 MiB` (`9.60×`) | `26.73 dB` | **`28.09` / `27.94 dB`** | **`+1.36 dB`** | `2.00°` | `0.0235` | `0.920×` (`0.930×`) | `0.278` | `0.9259` / `.2322` | **`0`** |
| **`forest_floor`** (`forest_leaves_02`, `1536² Q2`) | `4.38 MiB` (`9.74×`) | `24.14 dB` | **`26.14` / `26.20 dB`** | **`+2.00 dB`** | `11.15°` | `0.0164` | `0.884×` (`0.887×`) | `0.283` | `0.9409` / `.2094` | **`0`** |
| **`rough_stucco`** (`plastered_wall_02`, `1536² Q2`)* | `4.26 MiB` (`10.02×`) | `42.92 dB` | `42.58` / `42.66 dB` | `-0.34 dB` *(loss)* | `3.61°` | `0.0053` | `0.996×` (`1.003×`) | `0.071` | `0.9868` / `.1307` | **`0`** |
| **`fine_gravel`** (`gravel_embedded_concrete`, `1536² Q2`) | `4.42 MiB` (`9.65×`) | `23.92 dB` | **`25.71` / `25.73 dB`** | **`+1.79 dB`** | `7.48°` | `0.0127` | `0.958×` (`0.931×`) | `0.224` | `0.9566` / `.2425` | **`0`** |
| **Unseen Median / Total (`43.35 MiB`, `45,451,587 B`)** | **`4.33 MiB` med** | `28.06 dB` | **`31.95 dB` BC7** (`9/10` bic, `10/10` bil) | **`+1.49 dB`** | **`4.25°`** | **`0.012`** | **`0.923×`** (`0.909×`) | **`0.251`** | **`0.957`** / **`.221`** | **`0` (`10/10`)** |

*Honest `rough_stucco` Selection Note:* \*On ultra-smooth `rough_stucco`, `1536² Q2` (`4.26 MiB`, `42.58 dB` BC7 / `42.66 dB` RGBA8, `3.61°`, `FC 0.996×`, LPIPS `0.1307`) outperformed `1536² Q3` (`4.21 MiB`, `41.36 dB` BC7, `4.24°`, LPIPS `0.2110`) and was selected (`roughStuccoSelection.chosen = "q2"`). It beats `42.53 dB` 1K-bilinear (`+0.05 dB` BC7 / `+0.13 dB` RGBA8) while trailing `42.92 dB` 1K-bicubic by `-0.34 dB` BC7 (`-0.26 dB` RGBA8).

---

## 9. `v6.4.1` Native-4K (`4096²`) Matched-Bytes Codec Benchmark (`evidence/benchmark-v64-native-4k-codecs.json`)

**Methodology (`tools/bench-native-4k-codecs.mjs`, RTX 3060 Dawn WebGPU `0 B` GPU leak / `0` active handles, thermal pacing `maxCpuThreads=4`, `cooldownSec=3`, strictly separated CPU / Dawn GPU / PyTorch CUDA phases):**
Evaluates all **4 hero 4K materials** (`ornate_mosaic`, `pebbles`, `red_brick`, `danger_sign`) at native **`4096×4096`** comparing:
1. **`Synth-6K v6.4 Sharp-4K`** (`presets/ntc-4k/*.s6k`, `15.95 MiB` total — 2-texture packed mipped BC7 = `42.67 MiB` VRAM, Height included; `jsDecodeMs` measured via synchronous main-thread `decodeS6k`, `decodeMode: "sync_main_thread"`, while `decodeS6kAsync()` offloads to a Web Worker).
2. **`AVIF Shared-Q (Matched Bytes)`** (Pillow 13 native `libavif`, `4:2:0`, single shared `q` searched per material to fit `<= s6kBytes`, 3-texture glTF `BaseColor` + `Normal` + `ARM`, Height not charged; `64.00 MiB` conventional 3-map glTF mipped BC7 / `256.0 MiB` mipped RGBA8 / `192.0 MiB` mip0 RGBA8; GPU BC7 encode timed via `encodeAvifPairOnGpu` using Synth-6K's 2-layer packed BC7 layout `timedBc7Layout: "packed_2_tex_42.67_MiB"`).
3. **`AVIF Normal-Tuned (Matched Bytes, 4:4:4 Nor)`** — sweeps normal-weighted `(qBase, qNor, qArm)` with `4:4:4` normal-map subsampling vs `4:2:0` under the exact `<= s6kBytes` budget (`4:4:4` beat `4:2:0` on normal accuracy across `4/4` sweeps; same `timedBc7Layout: "packed_2_tex_42.67_MiB"`).
4. **`KTX2 ETC1S q=160`** (`4096²` mipped, 3-texture glTF, `basisu -threads 4`, `64.00 MiB` BC7 VRAM) and **`KTX2 UASTC+Zstd rdo=2.0`** (`4096²` mipped, `64.00 MiB` BC7 VRAM).

Perceptual column uses verified **Uncalibrated VGG-19 Feature Cosine Distance** (`metricName: "vgg19_uncalibrated_feature_cosine_distance"`, `version: "1.0.0"`, `calibrated: false`, `preprocessing: "srgb_u8_to_f32_avgpool_le512_imagenet_norm_taps_relu1_2_2_1_3_1_4_1"`, `weightsSha256: b341e00f40bb1da47321fb591903d369879a09d95ee2aed4fa82b0deeb964ec0`, `status: "verified"`).

### 9A. Native-4K (`4096²`) 4-Hero Summary (Post-BC7 & Pre-BC7 RGBA8)

| Codec (Native `4096²`, 4 Hero Materials) | Stage | Wire Size *(Total / Med)* | Resident VRAM *(BC7 3-map / 2-tex / RGBA8)* | Load -> BC7 *(Med)* | Med PSNR ↑ | Med Normal ↓ | Med Rgh MAE ↓ | Med `FC` *(Ctr / Off-4)* | `Fine Corr` ↑ | `Fine RMSE` ↓ | Med MS-SSIM ↑ | Med VGG-19 Cos ↓ |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Synth-6K `v6.4` Sharp-4K** | **BC7** | **`15.95 MiB`** (`4.02`) | **`42.67 MiB`** *(2-tex packed)* | `759.6 ms` | `30.70 dB` | `6.07°` | `0.0096` | **`0.933×`** / `0.899×` | `0.451` | `5.28` | `0.9600` | `0.1725` |
| **AVIF Shared-Q** *(Matched, `4:2:0`)* | **BC7** | `15.42 MiB` (`3.87`) | `64.00` / `42.67`† / `256.0 MiB` | `773.6 ms`† | **`34.06 dB`** | `5.56°` | **`0.0070`** | `0.827×` / `0.801×` | **`0.714`** | **`3.86`** | **`0.9816`** | **`0.1279`** |
| **AVIF Normal-Tuned** *(Matched, `4:4:4`)* | **BC7** | `15.39 MiB` (`3.86`) | `64.00` / `42.67`† / `256.0 MiB` | `721.8 ms`† | `32.49 dB` | **`4.75°`** | `0.0086` | `0.728×` / `0.689×` | `0.619` | `4.16` | `0.9720` | `0.1775` |
| **KTX2 ETC1S `q=160`** | **BC7** | `31.68 MiB` (`9.17`) | `64.00 MiB` *(3-map glTF)* | **`331.3 ms`** | `32.04 dB` | `6.68°` | `0.0110` | `1.028×` / `1.017×` | `0.649` | `4.93` | `0.9764` | `0.1086` |
| **KTX2 UASTC+Zstd `rdo=2.0`** | **BC7** | `166.15 MiB` (`48.95`) | `64.00 MiB` *(3-map glTF)* | `1,238.5 ms` | **`39.21 dB`** | **`2.93°`** | **`0.0056`** | `1.030×` / `1.034×` | **`0.881`** | **`2.31`** | **`0.9948`** | **`0.0333`** |
| *Synth-6K `v6.4` Sharp-4K* | *RGBA8* | *`15.95 MiB` (`4.02`)* | *`42.67 MiB` (BC7 target)* | *`759.6 ms`* | *`30.71 dB`* | *`5.93°`* | *`0.0100`* | *`0.931×` / `0.901×`* | *`0.455`* | *`5.29`* | *`0.9603`* | *`0.1713`* |
| *AVIF Shared-Q (Matched)* | *RGBA8* | *`15.42 MiB` (`3.87`)* | *`256.0` mipped / `192.0` mip0* | *`636.2 ms` CPU* | *`34.13 dB`* | *`5.29°`* | *`0.0066`* | *`0.829×` / `0.802×`* | *`0.723`* | *`3.80`* | *`0.9820`* | *`0.1284`* |
| *AVIF Normal-Tuned (`4:4:4`)* | *RGBA8* | *`15.39 MiB` (`3.86`)* | *`256.0` mipped / `192.0` mip0* | *`623.9 ms` CPU* | *`32.52 dB`* | *`4.34°`* | *`0.0085`* | *`0.725×` / `0.685×`* | *`0.629`* | *`4.12`* | *`0.9724`* | *`0.1792`* |

*†Layout & decode-mode note: `evidence/benchmark-v64-native-4k-codecs.json` explicitly records `packed2TexMippedBc7MiB: 42.67` and `conventionalGltf3MapMippedBc7MiB: 64.0` alongside `residentVramMippedBc7MiB`. On AVIF BC7 entries, `gpuBc7EncodeMs` timed repacking AVIF into Synth-6K's 2-layer packed BC7 layout (`timedBc7Layout: "packed_2_tex_42.67_MiB"`); an engine repacking AVIF into that custom 2-layer layout reaches `42.67 MiB` at the cost of a custom packing pass and dropping metallic/extra maps, whereas standard 3-map glTF BC7 uses `64.00 MiB`. On Synth-6K entries, `jsDecodeMs` (`252.38 ms` med) timed synchronous main-thread `decodeS6k` (`decodeMode: "sync_main_thread"`); applications use `decodeS6kAsync()` to offload decoding to a Web Worker.*

### 9B. Complete Per-Material Native-4K (`4096²`) Post-BC7 Breakdown

| Material | Codec (Settings) | Wire MiB | Load -> BC7 | PSNR ↑ | Normal ↓ | Rgh MAE ↓ | `FC` *(Off-4)* | `Fine Corr` ↑ | MS-SSIM ↑ | VGG-19 Cos ↓ |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **`ornate_mosaic`** | **Synth-6K `v6.4` Sharp-4K** | `3.63` | `710.4 ms` | `37.97 dB` | `1.16°` | `0.0042` | `0.983×` (`0.982×`) | `0.882` | `0.9972` | `0.0203` |
| | AVIF Shared (`q=85`, `4:2:0`) | `3.49` | `751.8 ms` | `39.30 dB` | `1.33°` | `0.0026` | `1.027×` (`1.019×`) | `0.938` | `0.9970` | `0.0091` |
| | AVIF Normal-Tuned (`q71/91/63`, `4:4:4`) | `3.61` | `732.5 ms` | `38.57 dB` | **`0.90°`** | `0.0029` | `1.029×` (`1.023×`) | `0.925` | `0.9965` | `0.0122` |
| | KTX2 ETC1S `q=160` | `3.46` | `210.4 ms` | `32.61 dB` | `2.13°` | `0.0075` | `1.383×` (`1.387×`) | `0.707` | `0.9894` | `0.0253` |
| | KTX2 UASTC+Zstd `rdo=2.0` | `16.96` | `1,017.8 ms` | **`40.11 dB`** | **`0.71°`** | **`0.0020`** | `1.049×` (`1.052×`) | `0.902` | **`0.9988`** | **`0.0063`** |
| **`pebbles`** | **Synth-6K `v6.4` Sharp-4K** | `3.78` | `858.2 ms` | `32.00 dB` | `5.12°` | `0.0122` | **`0.892×`** (`0.876×`) | `0.137` | `0.9522` | `0.2351` |
| | AVIF Shared (`q=54`, `4:2:0`) | `3.61` | `786.5 ms` | `35.35 dB` | `3.91°` | `0.0093` | `0.611×` (`0.675×`) | `0.448` | `0.9795` | `0.1693` |
| | AVIF Normal-Tuned (`q44/64/36`, `4:4:4`) | `3.68` | `723.1 ms` | `33.80 dB` | **`3.27°`** | `0.0112` | `0.427×` (`0.494×`) | `0.319` | `0.9680` | `0.2442` |
| | KTX2 ETC1S `q=160` | `8.89` | `338.8 ms` | `34.68 dB` | `4.95°` | `0.0145` | `0.856×` (`0.884×`) | `0.530` | `0.9707` | `0.1529` |
| | KTX2 UASTC+Zstd `rdo=2.0` | `46.72` | `1,270.9 ms` | **`40.33 dB`** | **`2.26°`** | **`0.0077`** | `0.986×` (`1.006×`) | **`0.811`** | **`0.9921`** | **`0.0617`** |
| **`red_brick`** | **Synth-6K `v6.4` Sharp-4K** | `4.28` | `761.9 ms` | `29.39 dB` | `7.02°` | `0.0070` | **`0.975×`** (`0.921×`) | `0.355` | `0.9584` | `0.1726` |
| | AVIF Shared (`q=49`, `4:2:0`) | `4.20` | `767.0 ms` | `32.33 dB` | `7.21°` | `0.0048` | `0.821×` (`0.806×`) | `0.645` | `0.9771` | `0.1337` |
| | AVIF Normal-Tuned (`q41/55/35`, `4:4:4`) | `4.07` | `705.4 ms` | `30.70 dB` | **`6.23°`** | `0.0059` | `0.688×` (`0.675×`) | `0.533` | `0.9646` | `0.1881` |
| | KTX2 ETC1S `q=160` | `9.88` | `341.8 ms` | `31.45 dB` | `8.40°` | `0.0067` | `1.056×` (`1.048×`) | `0.596` | `0.9713` | `0.1268` |
| | KTX2 UASTC+Zstd `rdo=2.0` | `51.30` | `1,227.3 ms` | **`36.91 dB`** | **`3.61°`** | **`0.0034`** | `1.055×` (`1.057×`) | **`0.860`** | **`0.9948`** | **`0.0298`** |
| **`danger_sign`** | **Synth-6K `v6.4` Sharp-4K** | `4.26` | `757.3 ms` | `28.77 dB` | `9.87°` | `0.0201` | `0.728×` (`0.857×`) | `0.547` | `0.9616` | `0.1724` |
| | AVIF Shared (`q=48`, `4:2:0`) | `4.13` | `780.1 ms` | `32.78 dB` | `9.51°` | `0.0143` | `0.834×` (`0.796×`) | `0.782` | `0.9836` | `0.1220` |
| | AVIF Normal-Tuned (`q39/53/33`, `4:4:4`) | `4.03` | `720.4 ms` | `31.18 dB` | **`8.28°`** | `0.0167` | `0.768×` (`0.703×`) | `0.705` | `0.9761` | `0.1670` |
| | KTX2 ETC1S `q=160` | `9.45` | `323.9 ms` | `31.47 dB` | `10.05°` | `0.0232` | `1.000×` (`0.986×`) | `0.703` | `0.9814` | `0.0904` |
| | KTX2 UASTC+Zstd `rdo=2.0` | `51.17` | `1,249.7 ms` | **`38.31 dB`** | **`3.87°`** | **`0.0094`** | `1.012×` (`1.015×`) | **`0.943`** | **`0.9947`** | **`0.0368`** |

### 9C. Honest Native-4K Takeaways
- **AVIF separate normal-map tuning (`4:4:4` normal + boosted `qNor`, matched bytes)** genuinely cuts AVIF normal error on `4/4` scans (`5.56° -> 4.75°`, `-0.81°` median; `4:4:4` outperformed `4:2:0` on `4/4`), trading `-1.57 dB` PSNR (`34.06 -> 32.49 dB`), softer 4K micro-contrast (`FC 0.827× -> 0.728×`), and worse VGG-19 cosine (`0.1279 -> 0.1775`).
- **At matched `~4 MiB/material`**, plain AVIF beats Synth-6K `v6.4` on pixel-aligned 4K PSNR (`+1.79` to `+3.36 dB`), normal error (`-0.51°` to `-1.32°`), roughness MAE, `fineDetailCorr`, and MS-SSIM.
- **Where Synth-6K `v6.4` Sharp-4K wins**: **`33%` less resident BC7 VRAM** than conventional 3-map glTF BC7 (`42.67` vs. `64.00 MiB`, and **`6×` less** than `256.0 MiB` mipped RGBA8 AVIF; an engine repacking AVIF into a custom 2-layer packed BC7 layout — as timed in the benchmark's `encodeAvifPairOnGpu` pass — reaches the same `42.67 MiB` at the cost of a custom packing pass and dropping metallic/extra maps), stronger 4K micro-contrast retention (**`0.933×`** vs. AVIF `0.827×` / `0.728×`), **`2.0×` smaller wire** + better normals (`6.07°` vs. `6.68°`) & roughness (`0.0096` vs. `0.0110`) than `KTX2 ETC1S q=160` (avoiding ETC1S's `1.38×` mosaic ringing), **`10.4×` smaller wire** + faster load (`759.6` vs. `1,238.5 ms`) than `KTX2 UASTC`, single-file Height map included, and GPU-native anti-repeat/spot-edit shaders with zero native WASM/`libavif` decoder.

---

## 10. `v6.6.0` Opt-In Procedural Micro-Detail GPU Timings & Verification

Measured on NVIDIA GeForce RTX 3060 (`D3D12` via Dawn WebGPU with native `timestamp-query` pass timestamps, `1920×1080`, `1024²` `bc7-rgba-unorm` `red_brick`, `4` warmup + `21` paired alternating trials, `0 B` GPU VRAM leak; `tools/bench-micro-detail-gpu.mjs` -> [`evidence/benchmark-v66-micro-detail-gpu.json`](evidence/benchmark-v66-micro-detail-gpu.json)):

### 10A. Paired `1920×1080` GPU Render-Pass Timings (`K=1` Single-Draw & `K=16` Amortized)

| Scenario (`1920×1080`, `bc7-rgba-unorm`) | `K=16` Amortized Median *(p95)* | `K=16` Paired `Δms` | `K=1` Single-Draw Median *(p95)* | `K=1` Paired `Δms` |
|---|---:|---:|---:|---:|
| **Compiled-Out Baseline** *(no micro-detail linked)* | `0.0737 ms` (`0.0860`) | `0.0000 ms` | `0.0655 ms` (`0.1311`) | `0.0000 ms` |
| **Enabled, Inactive** *(`M = 2× <= 4×`, `gate = 0`)* | `0.0983 ms` (`0.1270`) | **`+0.0246 ms`** | `0.1311 ms` (`0.3277`) | `+0.0655 ms` |
| **Mixed `~50%` Active** *(50% `M=32× GRANULAR` / 50% `M=2×`)* | `0.3850 ms` (`0.4055`) | **`+0.3072 ms`** | `0.3932 ms` (`0.5898`) | `+0.2621 ms` |
| **100% Active — `FIBROUS` (`r=4`)** *(`M=32×`)* | `0.4956 ms` (`0.5243`) | **`+0.4219 ms`** | `0.5243 ms` (`0.5243`) | `+0.3932 ms` |
| **100% Active — `GLAZE`** *(`M=32×`)* | `0.4956 ms` (`0.5284`) | **`+0.4219 ms`** | `0.5243 ms` (`0.7209`) | `+0.4588 ms` |
| **100% Active — `GRANULAR`** *(`M=32×`, 4-tap edge + band-0 anchor)* | `0.6554 ms` (`0.7004`) | **`+0.5693 ms`** | `0.6554 ms` (`0.6554`) | `+0.5898 ms` |

### 10B. Deterministic Quality, Stability & Negative-Control Gates (`test/micro-detail-gpu.test.mjs`, `test/micro-detail-cpu.test.mjs`)
- **CPU <-> GPU Parity:** `24` compute & fragment test vectors (`k=2` at `32×`, `8×..512×`, negative `cTex` wrap/clamp `sh < 0`, seam identity `4095 === -1 === 128*4096+4095`, `GLAZE`/`GRANULAR`/`FIBROUS`, steep normal `z=0.02` `0.00°` rotation, collapsed `det=0`, `normalYSign = ±1`) match `evalMicroDetailCpu`.
- **4-Tap Mip-0 Thin-Stroke Edge Guard (`{32, 45, 128, 180, 256, 360, 512}×` subpixel + `{0, 1/4, 1/2, 3/4}` full-texel sweep):**
  - `danger_sign` (`Tier3-NTC, 512²`, RGBA8 & BC7): **`0`** subpixel flips, **`0/606`** full-texel strong-edge flips (`lo < 0.1 && hi > 0.5`), **`2.4%`** worst edge-to-flat normal-slope RMS (gate `< 30%`), **`98.1%–98.4%`** flat-interior pass-through (gate `> 80%`).
  - Synthetic 1-px H/V/diagonal strokes (`0.4 / 0.6 / 0.8` contrast): `0` flips, `0` reopening beside `0.6`/`0.8` strokes; cutout alpha suppresses `< 0.05`; `packed2Tex` roughness-in-alpha remains `1.0`.
- **Material & Stability Checks:** `ornate_mosaic` `GLAZE` vs. rough `red_brick` = **`14.8%`** (`< 15%`), `red_brick` symmetric roughness bias = **`-0.00005`**, curved `FIBROUS` longitude seam `<= 1e-6`, `4×4` supersampled aliasing retention = **`0.992`**, `AUTO` verified across all **132** tracked presets (`red_brick = GRANULAR` in every tier, `ornate_mosaic = GLAZE` in every tier).
- **All 4 Active Negative Controls Caught & Failed:** (1) screen-locked noise (`0.00000` vs `0.520`), (2) reseeded octave (`0.00129` vs `0.530`), (3) unfiltered HF aliasing (`0.991` vs `0.364`), (4) dead/no-op shader (`0.397` vs `0.00000`).

---

## 11. Machine-Readable Artifacts & Latest Showcase Media

- **`v6.6.0` Close-Up Procedural Micro-Detail (`1× → 32×`) Video & Inline Preview:** [`evidence/synth6k-v66-micro-detail-zoom-preview.webp`](evidence/synth6k-v66-micro-detail-zoom-preview.webp) · [Full 1080p 60 FPS MP4 (`v6.6.0` Release Asset)](https://github.com/IanCadle/synth-6k/releases/download/v6.6.0/synth6k-v66-micro-detail-zoom-1x-to-32x.mp4)
- **`v6.6.0` Micro-Detail `1920×1080` `timestamp-query` GPU Timings JSON:** [`evidence/benchmark-v66-micro-detail-gpu.json`](evidence/benchmark-v66-micro-detail-gpu.json)
- **Hero 4K Original Source vs. Synth-6K `v6.4` Sharp-4K (Albedo + Normal-Aware BC7):** [`evidence/source-vs-latest-hero-4k.png`](evidence/source-vs-latest-hero-4k.png)
- **10 Unseen 4K CC0 Scans — Original Source vs. Synth-6K `v6.4` Sharp-4K:** [`evidence/source-vs-latest-unseen-10-4k.png`](evidence/source-vs-latest-unseen-10-4k.png)
- **Live Zero-Install WebGPU Studio (`v6.6`) Preview:** [`evidence/studio-preview.png`](evidence/studio-preview.png) · [Live Studio](https://iancadle.github.io/synth-6k/)
- **1080p 60 FPS Sharp-4K Zoom Video & Inline Preview:** [`evidence/synth6k-vs-real-4k-zoom-preview.webp`](evidence/synth6k-vs-real-4k-zoom-preview.webp) · [Full 1080p 60 FPS MP4 (`v6.4.1` Release Asset)](https://github.com/IanCadle/synth-6k/releases/download/v6.4.1/synth6k-vs-real-4k-zoom.mp4)
- **`v6.4.1` Native-4K (`4096²`) Matched-Bytes Codec Benchmark JSON:** [`evidence/benchmark-v64-native-4k-codecs.json`](evidence/benchmark-v64-native-4k-codecs.json)
- **`v6.4.1` Committed CC0-1.0 4K Visual-Regression Crops Manifest:** [`test/fixtures/cc0-crops/manifest.json`](test/fixtures/cc0-crops/manifest.json)
- **`v6.4.0` Sharp-4K Hero Audit JSON:** [`evidence/v64-sharp-4k-hero.json`](evidence/v64-sharp-4k-hero.json)
- **`v6.4.0` Sharp-4K 10-Material Unseen 4K CC0 Holdout JSON:** [`evidence/benchmark-v64-unseen-10-4k.json`](evidence/benchmark-v64-unseen-10-4k.json)
- **`v6.2.0` Controlled Before-vs-After Ablation JSON:** [`evidence/v62-ablation.json`](evidence/v62-ablation.json)
- **`v6.2.0` Unseen 10-Material 1K/4K Holdout JSON & Manifest:** [`evidence/benchmark-v62-unseen-10.json`](evidence/benchmark-v62-unseen-10.json) · [`datasets/pbr-unseen-4k/manifest.json`](datasets/pbr-unseen-4k/manifest.json)
- **Head-to-Head Codec Benchmark JSON (Lane A3):** [`evidence/benchmark-vs-codecs.json`](evidence/benchmark-vs-codecs.json)
- **Multi-Resolution `1K/2K/4K` Verification JSON (Lane A2):** [`evidence/verification-v6.json`](evidence/verification-v6.json)
- **True-4K RD Sweep & Dawn Verification JSON (Lane F2):** [`evidence/f2-4k-grid-sweep.json`](evidence/f2-4k-grid-sweep.json)
- **Tier 1 Classic / Ultra / Torture Verification JSONs:** [`evidence/verification-classic.json`](evidence/verification-classic.json) · [`evidence/verification-ultra.json`](evidence/verification-ultra.json) · [`evidence/verification-v5-torture.json`](evidence/verification-v5-torture.json)
- **Complete `"S6K2"` Binary Format Specification (Lane C2):** [`docs/FORMAT.md`](docs/FORMAT.md)
- **Multi-Target Slang Compilation Manifest (`41` prod + `2` micro-detail test × `4` targets + WGSL lib, pinned `slangc 2026.24.2`):** [`build/shaders/compile-report.json`](build/shaders/compile-report.json)
- **Dataset Provenance & Suitability Manifest (`41` materials / `125` files):** [`datasets/pbr-bench/manifest.json`](datasets/pbr-bench/manifest.json)
