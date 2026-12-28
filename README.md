# Synth-6K v6.4.0

**WebGPU / Slang 12-Channel PBR Material Synthesizer & GPU-Native Neural Texture Codec**

**Live Zero-Install WebGPU Studio:** https://iancadle.github.io/synth-6k/

[![Synth-6K v6.4 Sharp-4K vs Original 4K CC0 Source — Click for Full 1080p 60 FPS Video](evidence/synth6k-vs-real-4k-zoom-preview.webp)](https://github.com/IanCadle/synth-6k/releases/download/v6.4.0/synth6k-vs-real-4k-zoom.mp4)

> **Video preview ([1080p 60 FPS MP4](https://github.com/IanCadle/synth-6k/releases/download/v6.4.0/synth6k-vs-real-4k-zoom.mp4)):** Side-by-side zoom from full tile down to **1:1 native 4K pixels** comparing **Original 4K CC0 Source** (left) against **Synth-6K `v6.4` Sharp-4K True-4K hardware BC7** (right) across `ornate_mosaic` (`3.63 MiB`), `red_brick` (`4.28 MiB`), `pebbles` (`3.78 MiB`), `forest_floor` (`4.38 MiB`), and `fine_gravel` (`4.42 MiB`) — **`9.5×–11.8×` smaller** than `42.67 MiB` 4K mipped BC7 (`3.63–4.49 MiB` across all 14 audited Sharp-4K materials). *See [Head-to-Head Codec Benchmark](#head-to-head-benchmark-synth-6k-vs-avif-vs-ktx2--basis-universal-1024²-post-bc7) and [True-4K (`4096²`) Evaluation](#true-4k-4096²-evaluation--trade-offs) for all measured wins and honest trade-offs vs. AVIF and KTX2.*

---

## What Synth-6K Does (and Where It Wins)

Synth-6K packages two distinct GPU-native PBR workflows inside one zero-dependency WebGPU runtime, **41 single-source Slang compute kernels**, and one documented, fuzz-hardened binary `.s6k` container ([`docs/FORMAT.md`](docs/FORMAT.md)):

1. **Beats KTX2 / Basis Universal ETC1S on Both Per-Material Medians & Matched Total Bytes (`1024²` Post-BC7):**
   - **All-NTC (`522.9 KiB` median, `8.19 MiB` total across 11 materials) vs. KTX2 ETC1S `q=160` (`551.5 KiB` median, `5.35 MiB` total):** All-NTC wins **every measured quality metric** — **`+4.46 dB`** higher median albedo PSNR (`33.14` vs. `28.68 dB`, mean `35.18` vs. `31.73 dB`, `10/11` wins), **`34%`** lower median normal angular error (`3.53°` vs. `5.37°`, mean `3.16°` vs. `5.81°`, `11/11` wins), **`2.1×`** lower median roughness MAE (`0.0088` vs. `0.0187`, `10/11`), **`0.9899` vs. `0.9688`** Wang MS-SSIM (`10/11`), and **`3.2×`** lower median VGG-19 LPIPS (`0.0182` vs. `0.0574`, `10/11`) — while using **`33%` less resident BC7 VRAM** (`2.67` vs. `4.00 MiB` glTF 3-map) and packing up to **12 aligned PBR channels** (including Height, Cutout SDF Opacity, HDR Emissive, and Double-Angle Anisotropy) into a single file.
   - **Honest Total-Byte Caveat & Matched-Budget Adaptive Optimizer (`v6.2.0`):** Although NTC's *median* file size is `5.2%` smaller than `ETC1S q=160`, all-NTC uses **`53.1%` more total bytes** across the 11-material pack (`8.19` vs. `5.35 MiB`) due to 4 heavy `> 1 MiB` textures (`danger_sign`, `red_brick`, `molten_lava`, `pebbles`). Our exact browser-safe adaptive budget optimizer (`optimiseMaterials()` / `synth-6k/planner` / `npm run optimize-pack`) selects Blueprint vs. NTC inside the **exact same `<= 5.35 MiB` total budget** (`5.26–5.33 MiB`) to beat `KTX2 ETC1S q=160` on **BOTH mean PSNR (`32.79–33.92` vs. `31.73 dB`) and mean normal error (`3.69°–4.24°` vs. `5.81°`)** — and on **all 5 mean metrics simultaneously** in the balanced & PSNR-priority packs. Validated on **10 brand-new unseen 4K CC0 scans** (`evidence/benchmark-v62-unseen-10.json`): at `ETC1S q=160`'s `5.15 MiB` unseen budget, `colour` (`4.94 MiB`, `-4.0%` bytes) beats ETC1S on PSNR (`32.71` vs. `32.35 dB`), Normals (`5.26°` vs. `6.45°`), and Roughness (`0.0085` vs. `0.0197`), while `balanced` (`4.99 MiB`) beats ETC1S on Normals (`4.46°`), Roughness (`0.0075`), MS-SSIM (`0.9576`), and LPIPS (`0.0830`) while trading `0.22 dB` PSNR (`32.13` vs. `32.35 dB`).
2. **Honest Trade-Off vs. AVIF & KTX2 UASTC:**
   - **vs. AVIF at the same total byte budget (`1.27 vs. 1.21 MiB` / `126.2 vs. 122.5 KiB` med Blueprint; `8.19 vs. 7.91 MiB` / `522.9 vs. 501.1 KiB` med NTC):** Plain AVIF images win **albedo PSNR (`8/11` v6.0, `9/10` unseen)** and **albedo LPIPS (`8/11` NTC, `10/11` Blueprint; `8/10` unseen NTC)**. **Synth-6K wins PBR normal accuracy (`9/11` v6.0, `10/10` unseen in both Blueprint `6.65° vs. 7.13°` & NTC `3.52° vs. 4.45°`) and roughness MAE (`7/11` v6.0 NTC; `7/10` unseen NTC & `9/10` unseen BP)**, packs 12 channels in one file (without charging AVIF for Height), and bakes directly to hardware **`bc7-rgba-unorm`** or **`astc-4x4-unorm`** on the GPU instead of leaving `16.0 MiB` uncompressed RGBA8 textures or adding a CPU-decode + GPU-reencode pass.
   - **vs. KTX2 UASTC+Zstd (`27.18 MiB` total / `2,348.0 KiB` median, `3.3×` total / `4.5×` median larger than NTC):** UASTC wins image fidelity (`37.93 dB` med / `38.69 dB` mean, `2.45°` med / `2.36°` mean, `0.0081` med LPIPS; unseen `40.42 dB / 2.65°` at `27.48 MiB`) at `3.0×–3.3×` the total pack size; NTC matches roughness (`0.0088 vs. 0.0090` med; unseen `0.0069 vs. 0.0067` mean) and outperforms UASTC on smooth metals like `brushed_steel` (`46.96 dB / 0.84°` at `374 KiB` vs. `42.76 dB / 1.09°` at `1,909 KiB`).
3. **`5–11 KiB` Stochastic Neural Texture Synthesis (Tier 1 `Classic` / `Ultra`):** Trains an 8-octave Neural Cellular Automaton (`5–11 KiB`) that synthesizes **new, non-repeating statistical lookalikes** from any seed directly on the GPU — an operating point where AVIF and KTX2 cannot represent a 3-map PBR material. It is **stochastic synthesis, not lossless or 1:1 image compression**: ideal for organic/granular surfaces (`17/34` rated `good`, `11/34` `usable`), unsuitable for crisp geometry or typography (`6/34` rated `unsuitable` in `datasets/pbr-bench/manifest.json`).
4. **Production WebGPU Runtime, Studio & Tooling (`v6.4.0`):**
   - **Sharp-4K (`v6.4.0`) Full-Resolution `4096²` Micro-Detail Synthesis:** Upgrading `ntc-4k` to `G1=1536² Q2/Q3` + **Pillar 2 RDP (`HAS_FINE_NCA` `H=32`)** with shuffled 100%-coverage contiguous 4K crops, fixed ch7 `+0.25` init, scaled deadzone snap, and decoupled `isBlueprint`/`hasFineNca` baker routing lifts 4K Fine Contrast Ratio (`FC`) on the 10 unseen 4K CC0 scans from **`0.26×` (`0.256×` BC7 / `0.248×` RGBA8 in `v6.2`) to `0.923×`** (`0.909×` off-center 4-quadrant mean) and on the 4 hero scans from `0.365×` to **`0.933×`** (`0.899×` off-center) — beating 1K-bicubic on **`4/4` hero** (`30.70 dB` med BC7, `+2.60 dB` med, `0.172` LPIPS) and **`9/10` unseen** (`31.95 dB` med BC7, `+1.49 dB` med; **`10/10`** vs 1K-bilinear) at `3.63–4.49 MiB` (`9.5×–11.8×` smaller than `42.67 MiB` 4K mipped BC7; [`evidence/v64-sharp-4k-hero.json`](evidence/v64-sharp-4k-hero.json), [`evidence/benchmark-v64-unseen-10-4k.json`](evidence/benchmark-v64-unseen-10-4k.json)).
   - **Zero-Install WebGPU Material Studio `v6.4.0` ([Try Live](https://iancadle.github.io/synth-6k/)):** Zero-dependency browser ESM studio supporting all 6 tiers with native **`4096²` default baking on `ntc-4k`** (automatic `2048²` fallback on smaller GPU limits), **`16×` anisotropic filtering**, **`1×` / `1:1 4K (4×)` zoom presets**, 1-click **`Bake 4K Now`** tip bar, drag-and-drop `.s6k` files & source PBR maps (PNG/JPG/WebP), interactive A|B split comparison slider, off-main-thread `decodeS6kAsync()` worker decode with live BC7/ASTC/RGBA8 telemetry, anti-repetition toggle, click-to-paint `32×32` spot edits, and a live `optimiseMaterials()` planner, deployed via [`.github/workflows/pages.yml`](.github/workflows/pages.yml).
   - **Normal-Aware BC7 (`FLAG_NORMAL_WEIGHTED`) + RTX-NTC v6.2 Upgrades:** BC7 Mode 4/5 LS refinement weighted for `tex1` Normal XY slashes post-BC7 normal error on existing `.s6k` files (`red_brick` `5.79° -> 4.37°`, `pebbles` `5.00° -> 4.18°` at `0.00 dB` albedo cost), while asymmetric zero-aligned quantization + multi-scale HF loss lift 1K/4K fidelity ([`evidence/v62-ablation.json`](evidence/v62-ablation.json)).
   - **Adaptive Compression Budget Optimizer (`synth-6k/planner` / `npm run optimize-pack`):** Exact browser-safe MCKP solver (`optimiseMaterials()`) selecting per-material Blueprint/NTC/NTC-4K tiers inside an exact byte budget (`colour`, `normals`, `balanced`, `size`) with typography protection and hard PSNR/normal constraints.
   - **1-Command Custom PBR Importer (`npm run import-material`):** Auto-detects Poly Haven, AmbientCG, Substance Painter, Quixel Megascans, and glTF folders, packs separate AO/Roughness/Metallic into ARM, flips DirectX normal Y (`--normal-dx`), routes `--tier auto` by `--budget-kb`, and outputs a ready-to-use `.s6k` + WebGPU snippet.
   - **Portable GPU ASTC 4×4 LDR (`astc-4x4-unorm`)** with automatic `bc7 -> astc -> rgba8` fallback (`131,072/131,072` valid Khronos Data Format Spec Section C.2 blocks on `1024²` `red_brick`: `40.39 dB` `tex0` / **`28.80 dB` `tex1` beating BC7 `28.72 dB`**; *not yet hardware-sampled on a physical phone*).
   - **Fuzz-Hardened Binary Decoder (`docs/FORMAT.md`):** `S6kFormatError` + `S6K_CODEC_LIMITS` verified across **4,000** seeded valid-CRC32C fuzz cases spanning all 4 tiers (`0` raw exceptions, `0` slow decodes `> 10×`, `132/132` real presets pass).
   - **Zero-Dependency Off-Main-Thread Worker Decode (`synth-6k/worker`):** `decodeS6kAsync()` runs across Browser Web Workers and Node `worker_threads` with bit-exact parity.
   - **Visible Anti-Repetition (`bakeMaterial({ antiRepeat })` / `applyAntiRepeat`)** and **Localized `32×32` Spot Edits (`applySurfaceEdit`, `0/0` untouched pixels outside dirty rect)** on both RGBA8 and compressed BC7/ASTC surfaces.
   - **Strict Robustness:** `S6kSizeError`, `S6kBakeError`, `S6kDeviceLostError`, GPU `validation` & `out-of-memory` error scopes, `0 B` GPU leak across invalid sizes and mid-bake `device.lost`, and bit-exact parallel `Promise.all` baking.

---

## Architecture: Unified `.s6k` Tiers

| Tier / Profile | Preset Size | Target Role | Strengths | Honest Limits |
|---|---:|---|---|---|
| **Tier 1 `Classic` / `Ultra`** | `5.2 KiB` / `11.2 KiB` | Stochastic synthesis (non-aligned) | Infinite seed-varied organic/granular lookalikes (`17/34 good`, `11/34 usable`) | Not 1:1 compression; `6/34` geometric/structured materials rated `unsuitable` (trainer warns automatically) |
| **Tier 2 `Blueprint`** | `74–151 KiB` (med `126.2 KiB`, `<= 160 KiB`) | Compact 1K 12-channel PBR | `21.6×` smaller than 1K 2-tex BC7 (`43.2×` vs 4-map glTF); beats `2.75×`-larger KTX2 ETC1S q=24 on PSNR/normals/roughness; beats AVIF normals (`9/11`) | Lower 1K albedo PSNR & LPIPS than same-size AVIF; 1K-targeted (does not preserve 4K grain) |
| **Tier 3 `NTC` (1K)** | `322–1,489 KiB` (med `522.9 KiB`, `<= 1.5 MiB`) | High-fidelity 1K 12-channel PBR | `5.2×` smaller than 1K 2-tex BC7 (`10.4×` vs 4-map); **sweeps KTX2 ETC1S q=160 (`10/11–11/11`)** at same size; beats AVIF normals (`9/11`) & roughness (`7/11`); handles typography (`danger_sign`) | Standard `presets/ntc/` (`G1=304²..624²`) targets `1024²` and scores below 1K-bicubic at `4096²`; lower 1K albedo PSNR than same-size AVIF (`8/11`) |
| **Tier 3 `NTC-4K` (`v6.4` Sharp-4K)** | `3.63–4.49 MiB` (`presets/ntc-4k/`, `G1=1536² Q2/Q3 + H32` fine-NCA) | True `4096²` PBR + 1:1 grain preservation | **`9.5×–11.8×` smaller** than `42.67 MiB` 4K mipped BC7 (`7.1×–8.8×` vs `32.0 MiB` mip0); **`0.933×` hero / `0.923×` unseen 4K Fine Contrast** (up from `0.26×` in `v6.2`); **beats 1K-bicubic on 4/4 hero (`+0.68` to `+11.89 dB` BC7) and 9/10 unseen 4K scans (`+1.49 dB` med; 10/10 vs 1K-bilinear)** | Larger files (`3.63–4.49 MiB`) and heavier JS decode (`~211–254 ms` — use `decodeS6kAsync()` worker); ultra-smooth `rough_stucco` trails 1K-bicubic (`-0.34 dB` BC7); `borderMode=clamp` + `hasFineNca` has a `<=16 px` outer canvas rim diff (`0` interior seam pixels) in Mode-Q tiled bake |

---

## Head-to-Head Benchmark: Synth-6K vs. AVIF vs. KTX2 / Basis Universal (`1024²` Post-BC7)

Measured deterministically across all **11 v6.0 benchmark materials** at **`1024×1024`** after hardware BC7 compression (`tools/bench-vs-codecs.mjs` -> [`evidence/benchmark-vs-codecs.json`](evidence/benchmark-vs-codecs.json)). AVIF (`Pillow 13` native `libavif`, `speed=6`) and KTX2 (`Basis Universal v1.16.4`, `-ktx2 -mipmap`, Zstd lvl 9) encode standard glTF 2.0 multi-map sets (`BaseColor` [RGBA if cutout], `Normal`, `ARM`, + optional `Emissive`/`Anisotropy` = `3–4` maps; Height is **not** charged to AVIF/KTX2). See [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md) for per-material tables, AVIF raw-RGBA8 metrics, and shared-GPU-load timing notes.

| Codec / Operating Point (`1024²` Post-BC7) | Total (11 Mats) | Median / Mean Size | Resident BC7 VRAM | Albedo PSNR ↑ *(Med / Mean)* | Normal Err ↓ *(Med / Mean)* | Roughness MAE ↓ *(Med / Mean)* | Wang MS-SSIM ↑ *(Med / Mean)* | VGG-19 LPIPS ↓ *(Med / Mean)* |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Synth-6K `Classic`** *(10 mats, synthesis)* | `0.05 MiB` | `5.2` / `5.2 KiB` | **`2.67 MiB`** | `17.33` / `19.01 dB` | `11.82°` / `19.15°` | `0.0458` / `0.0491` | `0.2729` / `0.3851` | `0.6065` / `0.5531` |
| **Synth-6K `Blueprint`** (`<= 160 KiB`) | `1.27 MiB` | `126.2` / `117.9 KiB` | **`2.67 MiB`** | `28.61` / `30.76 dB` | **`5.78°`** / **`5.14°`** | `0.0161` / `0.0160` | `0.9516` / `0.9468` | `0.1166` / `0.1129` |
| **AVIF** *(matched to Blueprint bytes)* | `1.21 MiB` | `122.5` / `112.9 KiB` | `4.00 MiB` *(or `16.0` RGBA8)* | `28.18` / `31.91 dB` *(wins `8/11`)* | `6.13°` / `5.74°` | **`0.0147`** / `0.0155` | **`0.9647`** / `0.9572` | **`0.0659`** / `0.0756` |
| **KTX2 ETC1S** (`q=24`, mipped) | `3.36 MiB` | `347.1` / `313.0 KiB` | `4.00 MiB` | `27.04` / `29.64 dB` | `5.61°` / `6.17°` | `0.0209` / `0.0201` | `0.9532` / `0.9458` | `0.0879` / `0.0798` |
| **Synth-6K `NTC`** (`<= 1.5 MiB`) | `8.19 MiB` | `522.9` / `762.8 KiB` | **`2.67 MiB`** | `33.14` / `35.18 dB` | **`3.53°`** / **`3.16°`** | **`0.0088`** / **`0.0107`** | `0.9899` / `0.9864` | `0.0182` / `0.0258` |
| **AVIF** *(matched to NTC bytes)* | `7.91 MiB` | `501.1` / `736.8 KiB` | `4.00 MiB` *(or `16.0` RGBA8)* | **`35.91`** / **`37.65 dB`** *(wins `8/11`)* | `4.14°` / `3.89°` | `0.0101` / `0.0108` | **`0.9940`** / `0.9890` | **`0.0111`** / `0.0127` |
| **KTX2 ETC1S** (`q=160`, mipped) | `5.35 MiB` | `551.5` / `498.4 KiB` | `4.00 MiB` | `28.68` / `31.73 dB` | `5.37°` / `5.81°` | `0.0187` / `0.0188` | `0.9688` / `0.9599` | `0.0574` / `0.0535` |
| **AVIF** *(fixed `q=80`)* | `6.62 MiB` | `744.2` / `616.1 KiB` | `4.00 MiB` *(or `16.0` RGBA8)* | `36.67` / `37.15 dB` | `4.41°` / `3.92°` | `0.0093` / `0.0108` | `0.9930` / `0.9884` | `0.0114` / `0.0137` |
| **KTX2 UASTC+Zstd** (`rdo=2.0`, mipped) | `27.18 MiB` | `2,348.0` / `2,530.6 KiB` | `4.00 MiB` | **`37.93`** / **`38.69 dB`** | **`2.45°`** / **`2.36°`** | `0.0090` / **`0.0085`** | `0.9925` / **`0.9940`** | **`0.0081`** / **`0.0126`** |

**Matched Total-Byte Comparison vs. KTX2 ETC1S `q=160` (`<= 5.35 MiB` across all 11 materials):**
All-NTC uses **`53.1%` more total bytes** than all-`ETC1S q=160` (`8.19` vs. `5.35 MiB`, `+2.84 MiB`) because 4 heavy `> 1 MiB` textures (`danger_sign` `1,489 KiB`, `red_brick` `1,343 KiB`, `molten_lava` `1,185 KiB`, `pebbles` `1,112 KiB`) account for `5.01 MiB` alone. Exhaustive 2,048-combination evaluation of adaptive Blueprint + NTC packs under the **exact same `<= 5.35 MiB` (`5,613,472 B`) total byte budget** (`1,409` valid combinations; `33` beat `ETC1S q=160` on all 5 mean metrics) confirms Synth-6K still wins cleanly at matched total bytes:

| Matched-Budget 11-Material Pack (`1024²` Post-BC7) | Total Size | Mean PSNR ↑ | Mean Normal Err ↓ | Mean Roughness ↓ | Mean MS-SSIM ↑ | Mean LPIPS ↓ | Tier Split (`NTC` / `BP`) |
|---|---:|---:|---:|---:|---:|---:|---|
| **KTX2 ETC1S `q=160`** *(baseline)* | `5.35 MiB` | `31.73 dB` | `5.81°` | `0.0188` | `0.9599` | `0.0535` | `11 ETC1S` (`4.00 MiB` BC7 VRAM) |
| **Synth-6K Adaptive — Prioritize Color PSNR** | **`5.33 MiB`** | **`33.92 dB`** (`+2.19`) | **`4.24°`** (`-27.0%`) | **`0.0120`** | **`0.9697`** | **`0.0527`** | `8 NTC + 3 BP` *(BP: `tartan_plaid`, `molten_lava`, `red_brick`)* |
| **Synth-6K Adaptive — Balanced (5-metric optimal)** | **`5.26 MiB`** | **`33.52 dB`** (`+1.79`) | **`3.80°`** (`-34.6%`) | **`0.0120`** | **`0.9734`** | **`0.0510`** | `7 NTC + 4 BP` *(BP: `ornate_mosaic`, `molten_lava`, `metal_plate`, `danger_sign`)* |
| **Synth-6K Adaptive — Prioritize Normal Error** | **`5.33 MiB`** | **`32.79 dB`** (`+1.06`) | **`3.69°`** (`-36.5%`) | **`0.0140`** | **`0.9698`** | `0.0668` | `5 NTC + 6 BP` *(NTC: `tartan_plaid`, `molten_lava`, `red_brick`, `metal_plate`, `pebbles`)* |

> *Reproduced automatically in `v6.2.0`:* `optimiseMaterials()` (`synth-6k/planner`) reproduces these exact 3 packs via exact LP-bounded Branch-and-Bound; see the **10-Material Unseen 4K Holdout Suite** below for held-out validation on 10 brand-new Poly Haven CC0 scans.

**Head-to-Head Win Tallies (11 Materials, Post-BC7):**
- **All-NTC (`8.19 MiB` total / `522.9 KiB` med) vs. KTX2 ETC1S q=160 (`5.35 MiB` total / `551.5 KiB` med):** NTC wins **`10/11`** PSNR, **`11/11`** Normal°, **`10/11`** Roughness, **`10/11`** MS-SSIM, **`10/11`** LPIPS *(note `+53.1%` total bytes; see matched-budget `5.26–5.33 MiB` adaptive table above)*.
- **Blueprint (`1.27 MiB` total / `126.2 KiB` med) vs. KTX2 ETC1S q=24 (`3.36 MiB` total / `347.1 KiB` med):** Blueprint wins **`7/11`** PSNR, **`8/11`** Normal°, **`9/11`** Roughness at `2.65×` smaller total (`2.75×` smaller median) size.
- **NTC (`8.19 MiB` / `522.9 KiB` med) vs. AVIF same-bytes (`7.91 MiB` / `501.1 KiB` med):** AVIF wins **`8/11`** PSNR, **`8/11`** MS-SSIM, **`8/11`** LPIPS; **NTC wins `9/11` Normal° and `7/11` Roughness**.
- **Blueprint (`1.27 MiB` / `126.2 KiB` med) vs. AVIF same-bytes (`1.21 MiB` / `122.5 KiB` med):** AVIF wins **`8/11`** PSNR, **`8/11`** MS-SSIM, **`10/11`** LPIPS; **Blueprint wins `9/11` Normal°**.

---

## True-4K (`4096²`) Evaluation & Trade-Offs

Multi-resolution verification (`tools/verify-s6k-v6.mjs` -> [`evidence/verification-v6.json`](evidence/verification-v6.json)) and Lane F2 True-4K R&D ([`evidence/f2-4k-grid-sweep.json`](evidence/f2-4k-grid-sweep.json)) evaluated every tier at **`1024²`, `2048²`, and `4096²`** directly against the 4K scan and against a `1024²` copy of the scan upscaled to `4096²`:

1. **Standard `presets/ntc/` (`~523 KiB`, `G1=304²..624²`, trained at `1024²`) is a 1K-targeted tier:** At `4096²` (RGBA8), median PSNR is `29.08 dB` vs. `29.21 dB` 1K-bilinear (`3/11` beat 1K-bilinear, `0/11` beat 1K-bicubic).
2. **Sharp-4K (`v6.4.0` `presets/ntc-4k/*.s6k`: `G1=1536² Q2/Q3` + `HAS_FINE_NCA` `H=32`, RTX 3060 Dawn WebGPU `0 B` leak; [`evidence/v64-sharp-4k-hero.json`](evidence/v64-sharp-4k-hero.json)) beats 1K-bicubic on 4/4 hero materials while lifting median 4K Fine Contrast Ratio (`FC`) from `0.365×` (`v6.2`) to `0.933×` (`0.899×` off-center 4-quadrant mean) and cutting median LPIPS from `0.208` to `0.172`:**

| Material (`4096²` Post-BC7 / RGBA8) | 1K-Bicubic | `v6.2.0` `ntc-4k` (BC7) | **`v6.4.0` Sharp-4K `presets/ntc-4k/` (BC7 / RGBA8)** | 4K `FC` *(Off-4)* & LPIPS | Size *(vs 42.67 MiB 4K BC7)* |
|---|---:|---:|---:|---:|---:|
| **`ornate_mosaic`** (`1536² Q3 + H32`) | `26.08 dB` | `36.43 dB` (`1.37°`, `FC 0.880×`, LPIPS `.0247`) | **`37.97` / `38.16 dB`** (**`+11.89 dB`**, **`1.15°`**) | **`0.983×`** (`0.982×`), **`.0203`** | `3.63 MiB` (**`11.77×`**) |
| **`pebbles`** (`1536² Q2 + H32`)* | `31.32 dB` | `33.26 dB` (`4.55°`, `FC 0.252×`, LPIPS `.2490`) | **`32.00` / `31.99 dB`** (**`+0.68 dB`**, `5.12°`) | **`0.892×`** (`0.876×`), **`.2351`** | `3.78 MiB` (**`11.27×`**) |
| **`red_brick`** (`1536² Q2 + H32`) | `27.16 dB` | `29.05 dB` (`7.21°`, `FC 0.344×`, LPIPS `.2305`) | **`29.39` / `29.43 dB`** (**`+2.23 dB`**, **`7.03°`**) | **`0.975×`** (`0.921×`), **`.1726`** | `4.28 MiB` (**`9.97×`**) |
| **`danger_sign`** (`1536² Q2 + H32`)† | `25.79 dB` | `28.48 dB` (`10.44°`, `FC 0.386×`, LPIPS `.1863`) | **`28.77` / `28.70 dB`** (**`+2.98 dB`**, **`9.85°`**) | **`0.728×`** (`0.857×`), **`.1724`** | `4.26 MiB` (**`10.02×`**) |
| **Hero Median (4 Mats, `15.95 MiB` total)** | `26.62 dB` | `31.16 dB` (`FC 0.365×`, LPIPS `.2084`) | **`30.70 dB` BC7** (**`+2.60 dB`** vs 1K-bic, `6.08°`) | **`0.933×`** (`0.899×`), **`.172`** | `4.02 MiB` (**`10.6×`**) |

> *Honest Hero Trade-Offs:* \*On `pebbles`, `v6.4` trades `-1.26 dB` pixel-MSE PSNR (`33.26 -> 32.00 dB`) and `+0.57°` normal error vs. `v6.2` (`1280² Q3`) to raise 4K Fine Contrast **`3.54×`** (`0.252× -> 0.892×`) and improve VGG LPIPS (`0.2490 -> 0.2351`), while still beating 1K-bicubic (`+0.68 dB`). †All `4/4` hero presets have **`0/255` interior Mode-Q tile seam error** (`0/984,064` interior pixels differ on `danger_sign`), while `danger_sign` (`borderMode=clamp` + `hasFineNca=true`) exhibits an outer `<=16 px` canvas rim diff (max `48/255`) between tiled Mode-Q and monolithic bake because `cs_ntc_init_fine` wraps negative apron halos.

---

## Unseen 10-Material 4K CC0 Holdout Benchmark (`v6.2.0` 1K Codecs & `v6.4.0` Sharp-4K)

To test generalization with **zero overlap** against `datasets/pbr-bench/manifest.json`, we evaluated **10 brand-new 4K Poly Haven CC0-1.0 scans** ([`datasets/pbr-unseen-4k/manifest.json`](datasets/pbr-unseen-4k/manifest.json): `patterned_tile`, `weathered_wood`, `pine_bark`, `woven_carpet`, `rusted_metal`, `cracked_asphalt`, `grained_leather`, `forest_floor`, `rough_stucco`, `fine_gravel`) on Dawn WebGPU (`0 B` leak; 1K codec baselines in [`evidence/benchmark-v62-unseen-10.json`](evidence/benchmark-v62-unseen-10.json), `v6.4.0` Sharp-4K True-4K results in [`evidence/benchmark-v64-unseen-10-4k.json`](evidence/benchmark-v64-unseen-10-4k.json)):

| Codec (`1024²` Post-BC7, 10 Unseen Scans) | Total (10 Mats) | Med / Mean Size | Albedo PSNR ↑ *(Med / Mean)* | Normal Err ↓ *(Med / Mean)* | Roughness MAE ↓ *(Med / Mean)* | MS-SSIM ↑ *(Med / Mean)* | VGG LPIPS ↓ *(Med / Mean)* |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Synth-6K `Blueprint`** | `1.35 MiB` | `138.2` / `138.4 KiB` | `29.93` / `30.55 dB` | **`4.89°`** / **`6.65°`** | **`0.0083`** / **`0.0092`** | `0.9238` / `0.9172` | `0.1697` / `0.1585` |
| **AVIF** *(BP bytes, post-BC7)* | `1.27 MiB` | `130.2` / `130.5 KiB` | `31.64` / `31.81 dB` | `5.17°` / `7.13°` | `0.0099` / `0.0108` | `0.9481` / `0.9524` | `0.1098` / `0.1069` |
| **KTX2 ETC1S `q=160`** | `5.15 MiB` | `534.1` / `526.9 KiB` | `31.92` / `32.35 dB` | `4.87°` / `6.45°` | `0.0184` / `0.0197` | `0.9564` / `0.9542` | `0.0820` / `0.0943` |
| **Synth-6K `NTC` (`1K`)** | `9.17 MiB` | `1,112.4` / `938.8 KiB` | `34.69` / `34.41 dB` | **`2.73°`** / **`3.52°`** | **`0.0066`** / **`0.0069`** | `0.9827` / `0.9836` | `0.0303` / `0.0281` |
| **AVIF** *(NTC bytes, post-BC7)* | `8.96 MiB` | `1,066.1` / `917.6 KiB` | **`39.86`** / **`39.53 dB`** | `3.37°` / `4.45°` | `0.0073` / `0.0083` | **`0.9942`** / **`0.9934`** | **`0.0157`** / **`0.0159`** |
| **AVIF** *(fixed `q=80`, post-BC7)* | `7.49 MiB` | `718.0` / `767.5 KiB` | `38.48` / `38.37 dB` | `3.68°` / `4.56°` | `0.0075` / `0.0086` | `0.9924` / `0.9922` | `0.0163` / `0.0191` |
| **KTX2 UASTC+Zstd** | `27.48 MiB` | `2,832.6` / `2,813.6 KiB` | **`40.03`** / **`40.42 dB`** | **`1.90°`** / **`2.65°`** | `0.0072` / **`0.0067`** | **`0.9948`** / **`0.9945`** | **`0.0091`** / **`0.0141`** |

- **`v6.4.0` Sharp-4K (`ntc-4k`, [`evidence/benchmark-v64-unseen-10-4k.json`](evidence/benchmark-v64-unseen-10-4k.json), `43.35 MiB` total / `4.33 MiB` med, `4.18–4.49 MiB`, `9.5×–10.2×` smaller than `42.67 MiB` 4K mipped BC7):**
  - **Sharpness Jump (`FC` `0.26× -> 0.923×`):** Median 4K Fine Contrast Ratio leaps from **`0.256×` BC7 (`0.248×` RGBA8) in `v6.2`** to **`0.923×`** (`0.909×` off-center 4-quadrant mean — confirming zero center-crop bias), with `0/255` Mode-Q tile seam error on **`10/10`** scans.
  - **4K Fidelity (`10/10` vs 1K-bilinear, `9/10` vs 1K-bicubic):** Median post-BC7 PSNR climbs to **`31.95 dB`** (`31.96 dB` RGBA8, **`+1.49 dB`** med vs 1K-bicubic, up to **`+5.36 dB`** BC7 on `woven_carpet`), with `4.25°` med normal error, `0.012` roughness MAE, `0.957` MS-SSIM, and `0.221` VGG LPIPS.
  - **Honest `rough_stucco` Trade-Off:** Only ultra-smooth `rough_stucco` (`42.58 dB` BC7 / `42.66 dB` RGBA8 vs. `42.92 dB` 1K-bicubic, `-0.34 dB` BC7; beats `42.53 dB` 1K-bilinear by `+0.05 dB`; `FC 0.996×`, LPIPS `0.1307`) trails 1K-bicubic (`Q2` was selected over `Q3`'s `41.36 dB / LPIPS 0.2110`). See [BENCHMARK_REPORT.md Section 8](BENCHMARK_REPORT.md#8-v640-sharp-4k-hero--10-material-unseen-4k-results) for the complete 10-material `v6.4.0` table.
- **Unseen `optimiseMaterials()` Validation @ `ETC1S q=160` `5.15 MiB` (`5,395,505 B`) Budget:**
  - `colour` (`4.94 MiB`, `5 NTC + 5 BP`): **`32.71 dB`** (`+0.36 dB`), **`5.26°`** (`-1.19°`), **`0.0085`** Rgh (`2.31×` better), `0.1015` LPIPS — beats ETC1S on PSNR, Normals & Roughness at `-4.0%` bytes.
  - `balanced` (`4.99 MiB`, `4 NTC + 6 BP`): `32.13 dB` (`-0.22 dB`), **`4.46°`** (`-1.99°`), **`0.0075`** Rgh (`2.61×` better), **`0.9576`** SSIM, **`0.0830`** LPIPS — beats ETC1S on 4/5 means at `-3.1%` bytes.
  - `normals` (`4.96 MiB`, `4 NTC + 6 BP`): `31.98 dB` (`-0.37 dB`), **`4.29°`** (`-2.16°`), **`0.0081`** Rgh.
- **Honest Unseen Takeaway:** NTC beats AVIF matched-bytes on Normals (`10/10`, `3.52° vs. 4.45°`) and Roughness (`7/10`, `0.0069 vs. 0.0083`) and sweeps ETC1S `q=160` (`10/10` on all 5 metrics); AVIF still beats NTC on 1K albedo PSNR (`9/10`, `39.53 vs. 34.41 dB`) and LPIPS (`8/10`, `0.0159 vs. 0.0281`), and UASTC beats NTC on 1K PSNR (`40.42 dB`) and Normals (`2.65°`) at `3.0×` the total bytes.

---

## Limitations & Support Matrix

1. **AVIF Beats Synth-6K on Albedo PSNR/LPIPS at Same Bytes:** Use plain AVIF if you only need 2D colour photographs and can afford uncompressed RGBA8 VRAM or a separate GPU transcode pass. Use Synth-6K when you want joint multi-channel PBR normal accuracy, single-file 12-channel packaging, direct GPU BC7/ASTC baking, `5 KiB` stochastic synthesis, anti-repetition, or localized spot edits.
2. **Standard `presets/ntc/` Is 1K-Targeted:** For genuine `4096²` detail surpassing 1K-bicubic on 4/4 hero and 9/10 unseen 4K scans (10/10 vs 1K-bilinear), train with `--train-4k` (`3.63–4.49 MiB`, `presets/ntc-4k/`, `9.5×–11.8×` smaller than `42.67 MiB` 4K mipped BC7).
3. **ASTC 4×4 Mobile Hardware Untested:** `cs_encode_astc_pair` produces `131,072/131,072` Khronos C.2 spec-valid `astc-4x4-unorm` blocks (`40.39 dB` `tex0`, `28.80 dB` `tex1`), verified bit-for-bit by an independent reference decoder on desktop — **it has not yet been hardware-sampled on a physical Android or iOS device**.
4. **WebGPU-Only Runtime:** Only **WebGPU** (Dawn in Node.js and Chromium) has a working, tested runtime today. Unfinished Unity and Godot placeholder adapters were removed in `v6.1.0`. Precompiled SPIR-V (`spirv-val`), GLSL 450, and HLSL (`dxc`/`fxc`) kernels in `build/shaders/` are build-validated shader artifacts for future native engines.
5. **Default `detailSeed` vs. `antiRepeat`:** Tier 2's built-in `detailSeed` micro-perturbation is subtle (`0.021/255` mean delta at `detailStrength = 1.0`). To visibly eliminate tile repetition on large walls and terrain, use `bakeMaterial(bytes, { antiRepeat: { enabled: true, uvRepeat: 4 } })` or `applyAntiRepeat()`.
6. **Hardware & Browser Support Matrix:**

| Target | Status | Notes |
|---|---|---|
| Windows 11 + NVIDIA RTX 3060 (Dawn Node.js & Chromium WebGPU) | **Tested** | Full automated GPU test & verification suites |
| Linux CI + Mesa Lavapipe (Software Vulkan via Dawn) | **Verified Green in CI** | `.github/workflows/ci.yml` (`unit-types-pack` + `gpu-lavapipe` both green on GitHub Actions `ubuntu-latest`: `39 pass / 0 fail / 2 optional @gelatin/engine skipped`, including BC7 & ASTC 4×4 on `llvmpipe`) |
| AMD / Intel GPUs (Windows / Linux) | **Untested** | — |
| Apple Silicon / macOS / Safari WebGPU / Firefox WebGPU | **Untested** | — |
| Physical Android & iOS phones | **Untested** | ASTC 4×4 validated by Khronos C.2 decoder on desktop only |
| Vulkan / DirectX 12 / Unity / Godot runtimes | **Not implemented** | 41 precompiled SPIR-V/GLSL/HLSL kernels validated at build time only |

---

## Visual Evidence (Original 4K Source vs. Synth-6K Latest)

All showcase images below compare **Original 4K CC0 Source** directly against **Synth-6K's latest `v6.4` Sharp-4K (`4096²` hardware BC7)** model decoded on an RTX 3060 (Dawn / Chrome WebGPU). All machine-readable audit JSONs live in [`evidence/`](evidence/): [`v64-sharp-4k-hero.json`](evidence/v64-sharp-4k-hero.json), [`benchmark-v64-unseen-10-4k.json`](evidence/benchmark-v64-unseen-10-4k.json), [`benchmark-v62-unseen-10.json`](evidence/benchmark-v62-unseen-10.json), [`v62-ablation.json`](evidence/v62-ablation.json), [`benchmark-vs-codecs.json`](evidence/benchmark-vs-codecs.json), [`verification-v6.json`](evidence/verification-v6.json), [`verification-v5-torture.json`](evidence/verification-v5-torture.json), [`verification-classic.json`](evidence/verification-classic.json), and [`verification-ultra.json`](evidence/verification-ultra.json).

### 1. Hero 4K Materials — Original 4K Source vs. Synth-6K `v6.4` Sharp-4K (Albedo & Normal-Aware BC7)

![Original 4K Source vs Synth-6K v6.4 Sharp-4K Hero Materials](evidence/source-vs-latest-hero-4k.png)

### 2. 10 Brand-New Unseen 4K CC0 Scans — Original 4K Source vs. Synth-6K `v6.4` Sharp-4K

![Original 4K Source vs Synth-6K v6.4 Sharp-4K on 10 Unseen Scans](evidence/source-vs-latest-unseen-10-4k.png)

### 3. Live Zero-Install WebGPU Studio (`v6.4.0`)

[![Synth-6K v6.4 Live WebGPU Studio — Click to Launch](evidence/studio-preview.png)](https://iancadle.github.io/synth-6k/)

---

## Quick Start (Fresh Clone)

> **Package availability:** `synth-6k` (`v6.4.0`, clean **`1.85 MiB`** packed tarball via `npm pack`, down from `249.5 MB`) is **not yet published on the public npm registry**. Clone this repo or install from a local tarball (`npm pack && npm install ./synth-6k-6.4.0.tgz`).

### 1. Zero-Install WebGPU Material Studio (Chrome / Edge WebGPU)

Launch the live hosted Studio right in Chrome / Edge WebGPU at **https://iancadle.github.io/synth-6k/** — or run it locally with zero build step:

```bash
git clone https://github.com/IanCadle/synth-6k.git
cd synth-6k
npm run viewer
# Open http://127.0.0.1:5179/ in Chrome / Edge 113+
```

Studio `v6.4.0` runs directly from static ESM (`viewer/index.html` + `viewer/presets-manifest.json` + `src/`): defaults to native **`4096²` baking on `ntc-4k`** (with safe `2048²` fallback on smaller GPU limits), samples with **`16×` anisotropic filtering**, provides **`1×` & `1:1 4K (4×)` zoom presets** plus a 1-click **`Bake 4K Now`** tip bar, browses all 6 tiers, supports drag-and-drop `.s6k` files or custom source PBR maps, scrubs an interactive A|B split comparison slider, inspects live worker-decode/bake/VRAM/FPS telemetry, toggles stochastic anti-repetition, paints live `32×32` spot edits, and explores interactive scene budgets with the built-in `optimiseMaterials()` planner drawer.

### 2. Reproducible Automated Test Suite & Type Check

```bash
npm ci                 # Installs webgpu, @webgpu/types, typescript from package-lock.json
npm run test:unit      # Runs pure-CPU unit, race, schedule, planner, importer, fuzz (4,000 cases), security, types & provenance tests
npm run typecheck      # Strict tsc --noEmit across all 9 typed entry points
npm test               # Auto-discovers and runs all test/*.test.mjs (CPU + Dawn WebGPU)
```

### 3. 1-Command Custom PBR Import & Adaptive Pack Optimizer (`v6.2.0`)

```bash
# Import any folder of Poly Haven / AmbientCG / Substance / Megascans PBR images straight to .s6k
npm run import-material -- --input ./my_brick --tier auto --budget-kb 150 --dry-run
npm run import-material -- --input ./my_brick --tier auto --out ./presets/my_brick.s6k

# Select the mathematically optimal Blueprint/NTC tier mix for a scene byte budget
npm run optimize-pack -- --budget-mb 5.35 --priority balanced --out ./scene-pack.json
```

### 4. Train Benchmark Materials (Optional Python + CUDA)

```bash
pip install -r requirements.txt
npm run fetch-bench    # 100% public CC0-1.0 Poly Haven / AmbientCG URLs + SHA-256 verification

# Encode Tier 2 Blueprint (<= 160 KiB) or Tier 3 NTC (<= 1.5 MiB, 1K-targeted)
python tools/s6k-train-ntc.py --profile blueprint --only ornate_mosaic --pack-dir presets/blueprint
python tools/s6k-train-ntc.py --profile ntc --only danger_sign --hero-4k --pack-dir presets/ntc

# Encode True-4K (4096²-supervised) NTC preset with adaptive grid allocation
python tools/s6k-train-ntc.py --profile ntc-4k --only ornate_mosaic --adaptive-grid --eval-4k --pack-dir presets/ntc-4k
```

---

## Standard WebGPU / `@gelatin/engine` Usage

### 1. Off-Main-Thread Worker Decode + Drop-In 12-Channel PBR Material (Auto BC7 -> ASTC -> RGBA8)

```js
import { createGelatinSynth6k } from 'synth-6k';
import { decodeS6kAsync } from 'synth-6k/worker';

// Decode off the main thread (Browser Web Worker or Node worker_threads; rejects bad inputs with S6kFormatError)
const decoded = await decodeS6kAsync(presetBytes);

const s6k = createGelatinSynth6k(renderer); // GPUDevice or { device / renderer / gpu / getDevice() }
const mat = await s6k.bakeGelatinMaterial(decoded, {
  size: 1024,          // validated power-of-2 in [64..4096] (throws S6kSizeError otherwise)
  format: 'auto',      // bc7-rgba-unorm -> astc-4x4-unorm -> rgba8unorm
  includeHeight: true,
  includeAux: true,
});

const material = new Material(mat.materialProps);
s6k.releaseScratch();  // frees compute scratch; baked textures remain alive
```

### 2. Anti-Repetition & Localized `32×32` Spot Edits

```js
// Break up tiling on large walls/terrain (height-modulated integer-periodic hex/tri stochastic blend)
const wall = await s6k.bakeMaterial(redBrickBlueprintBytes, {
  size: 1024,
  format: 'auto',
  antiRepeat: { enabled: true, uvRepeat: 4.0, seed: 7 },
});

// Localized scorch / wet-puddle / wear stamp in-place on BC7, ASTC, or RGBA8 (0 untouched pixels outside dirty tiles)
await s6k.applySurfaceEdit(wall, {
  centerU: 0.5, centerV: 0.5, radius: 0.08,
  wetness: 0.85, roughnessDelta: -0.5, heightDelta: -0.1,
});
```

### 3. Pipelined Mixed-Tier Atlas Array & 4K Mode-Q / Virtual Tile Cache

```js
const atlas = await s6k.bakeAtlasArray([
  { preset: sandDryClassicBytes,    albedoRoughLayer: 0, normalAoHeightLayer: 1 },
  { preset: redBrickBlueprintBytes, albedoRoughLayer: 2, normalAoHeightLayer: 3 },
  { preset: dangerSignNtcBytes,     albedoRoughLayer: 4, normalAoHeightLayer: 5, auxChannel: 0 },
], { size: 1024, format: 'auto', generateMips: true, totalLayers: 7, auxLayer: 6, pipeline: true });

// 4K Mode-Q tiled bake (42.67 MiB resident BC7, 0-px seam diff)
const sign4k = await s6k.bakeMaterial(ntc4kBytes, { size: 4096, mode: 'tiled', format: 'auto' });

// 32-material virtual tile cache
const vcache = s6k.createVirtualCache({ maxMaterials: 32, poolSlots: 24 });
await vcache.registerMaterial(0, redBrickBlueprintBytes);
await vcache.ensureQuadrant(0, 1, 2);
```

### 4. Adaptive Compression Budget Optimizer (`synth-6k/planner`)

```js
import { optimiseMaterials, candidatesFromBenchmarkJson } from 'synth-6k/planner';

const plan = optimiseMaterials(materials, {
  budgetMiB: 5.35,
  priority: 'balanced',     // 'balanced' | 'colour' | 'normals' | 'size'
  minAlbedoPSNR: 28,
  maxNormalError: 6,
  preserveTypography: true, // excludes stochastic Classic/Ultra on typography/clamp materials
});
console.log(plan.totalMiB, plan.summary, plan.selections);
```

---

## Single-Source Slang Shaders (`shaders/s6k/*.slang`)

All **41** compute kernels across 13 modules (including `cs_encode_astc_pair`, `cs_antirepeat_blend`, and `cs_spot_edit`) compile via `npm run compile-shaders` with `0` warnings and `0` register spills. **Only WGSL (WebGPU) has a tested runtime today**; SPIR-V, GLSL 450, and HLSL outputs are precompiled and validator-checked only:

| Target | Output Directory | Build Validation | Tested Runtime Status |
|---|---|---|---|
| **WGSL** | `build/shaders/wgsl/*.wgsl` + `src/compiled-wgsl.js` | Dawn / Chromium WebGPU | **Tested** (Node Dawn + Chromium on RTX 3060) |
| **SPIR-V** | `build/shaders/spirv/*.spv` (**41** kernels) | `spirv-val` (`0` errors) | **No runtime yet** (shader artifact only) |
| **GLSL 450** | `build/shaders/glsl/*.glsl` (**41** kernels) | `slangc` (`0` errors) | **No runtime yet** (shader artifact only) |
| **HLSL CS 6.0** | `build/shaders/hlsl/*.hlsl` + `dxil/*.dxil` (**41** kernels) | `dxc -T cs_6_0` & `fxc` (`0` errors) | **No runtime yet** (shader artifact only) |

---

## Repository Layout & Documentation

- **[`docs/FORMAT.md`](docs/FORMAT.md)** — Complete third-party-implementable `"S6K2"` binary format specification (64-byte header, Castagnoli CRC32C check vector, FourCC directory, Codecs `0..4`, `CORE`/`NCAP`/`NTCB` layouts, quantization math, `S6K_CODEC_LIMITS`)
- **[`BENCHMARK_REPORT.md`](BENCHMARK_REPORT.md)** — Full 11-material `1K/2K/4K` multi-resolution audit, head-to-head AVIF & KTX2/Basis tables (wins + losses), F2 True-4K Pareto sweep, ASTC 4×4 verification, and 34-material Tier 1 suitability & provenance tables
- **[`CHANGELOG.md`](CHANGELOG.md)** · **[`CONTRIBUTING.md`](CONTRIBUTING.md)** · **[`SECURITY.md`](SECURITY.md)**
- `src/` & `types/` — Zero-dependency WebGPU SDK (`gelatin-synth6k.js`, `s6k-baker.js`, `s6k-codec.js`, `s6k-worker-decode.js`, `s6k-pack-planner.js`, `s6k-schema.js`, `s6k-virtual-cache.js`, `s6k-ledger.js`) with exact per-entry TypeScript `.d.ts` declarations (`0` `node:*` imports in browser bundles)
- `shaders/s6k/*.slang` & `build/shaders/` — 41 single-source Slang kernels compiled to WGSL, SPIR-V, GLSL 450, and HLSL
- `datasets/pbr-bench/manifest.json` & `datasets/pbr-unseen-4k/manifest.json` — 100% public CC0-1.0 provenance (`41` bench + `10` unseen 4K materials with direct HTTPS URLs + SHA-256 + Tier 1 suitability ratings)
- `presets/` — Packed `.s6k` presets (`classic/`, `ultra/`, `blueprint/`, `ntc/`, `ntc-4k/`, `uw-v6/`)
- `viewer/` & `.github/workflows/pages.yml` — Zero-dependency WebGPU Material Studio (`index.html`, static `presets-manifest.json`, hardened `serve.mjs`) + automated GitHub Pages deployment workflow
- `tools/` — Custom PBR importer (`s6k-import-material.mjs`), adaptive pack optimizer (`s6k-optimize-pack.mjs`), fetcher (`fetch-pbr-bench.py`), trainers (`s6k-train-ntc.py`, `s6k-train-nca.py`), multi-res & unseen verifiers (`verify-s6k-v6.mjs`, `bench-vs-codecs.mjs`, `bench-v62-unseen.mjs`), Slang compiler (`compile-portable-shaders.mjs`)

---

## License

Released under the [MIT License](LICENSE). All **41** benchmark training scans (`125` source files) are public-domain **CC0-1.0** photogrammetry assets from [Poly Haven](https://polyhaven.com) and [AmbientCG](https://ambientcg.com), verified by direct URL and SHA-256 in [`datasets/pbr-bench/manifest.json`](datasets/pbr-bench/manifest.json).
