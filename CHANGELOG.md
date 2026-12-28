# Changelog

All notable changes to Synth-6K are documented in this file.

## [6.4.0] - 2026-12-28

### Added
- **Sharp-4K True-4K Neural Texture Compression (`tools/s6k-train-ntc.py`, `presets/ntc-4k/*.s6k`, `evidence/v64-sharp-4k-hero.json`, `evidence/benchmark-v64-unseen-10-4k.json`):**
  - Upgraded True-4K `ntc-4k` to `G1=1536²` (`Q2`/`Q3`) + **Pillar 2 RDP (`HAS_FINE_NCA` `H=32`, `steps=(2,2)`)** full-resolution `4096²` micro-detail synthesis (`3.63–4.49 MiB`, `9.5×–11.8×` smaller than `42.67 MiB` 4K mipped BC7).
  - Lifted median 4K Fine Contrast Ratio (`FC`) on the 10 brand-new unseen 4K CC0 scans from **`0.26×`** (`0.256×` BC7 / `0.248×` RGBA8 in `v6.2`) to **`0.923×`** (`0.909×` off-center 4-quadrant mean) and on the 4 hero materials from `0.365×` to **`0.933×`** (`0.899×` off-center), beating 1K-bicubic on **`4/4` hero** (`30.70 dB` med BC7, `+2.60 dB` med, `0.172` LPIPS) and **`9/10` unseen** (`31.95 dB` med BC7, `+1.49 dB` med, **`10/10` beating 1K-bilinear**; only ultra-smooth `rough_stucco` trails 1K-bicubic by `-0.34 dB` BC7 while beating 1K-bilinear by `+0.05 dB`).
  - Added **shuffled 100%-coverage contiguous 4K crop** supervision eliminating center-crop overfitting, **scaled deadzone snap** (`< 0.50`) for tighter `Q2`/`Q3` grid quantization, and **thermal pacing flags** (`--duty-cycle`, `--step-sleep-ms`, `--cpu-threads`, `--cooldown-sec`) for sustained multi-hour 4K training runs.
- **WebGPU Material Studio `v6.4.0` Close-Up Inspection Upgrade (`viewer/index.html`, `viewer/presets-manifest.json`, `test/viewer-server.test.mjs`):**
  - Defaulted initial Studio load and the `ntc-4k` tier to native **`4096²`** baking (with automatic safe `2048²` fallback when `device.limits.maxTextureDimension2D < 4096`).
  - Upgraded PBR samplers to **`16×` anisotropic filtering** (`maxAnisotropy: 16`), added **`1×` & `1:1 4K (4×)`** zoom preset controls and a floating 1-click **`Bake 4K Now`** tip bar when inspecting `ntc-4k` below `4096²`, and synced `viewer/presets-manifest.json` (`v6.4.0`) with all 4 refreshed Hero Sharp-4K presets.
- **Refreshed 2-Column Sharp-4K Visual Showcase & 1080p60 Zoom Video (`evidence/`):**
  - Regenerated strictly 2-column Original 4K Source vs. Synth-6K `v6.4` Sharp-4K comparisons (`evidence/source-vs-latest-hero-4k.png`, `evidence/source-vs-latest-unseen-10-4k.png`) and 1080p 60 FPS 1:1 native 4K zoom preview & release MP4 (`evidence/synth6k-vs-real-4k-zoom-preview.webp`, covering `ornate_mosaic`, `red_brick`, `pebbles`, `forest_floor`, and `fine_gravel`).

### Fixed
- **Fine-NCA channel-7 `+0.25` initialization bug (`tools/s6k-train-ntc.py`):** fixed ch7 bias initialization in `HAS_FINE_NCA` so residual 4K micro-detail synthesis starts neutral.
- **CPU device guard in trainer (`tools/s6k-train-ntc.py`):** guarded `torch.cuda.synchronize()` with `if device == "cuda":` so `--device cpu` runs cleanly without CUDA errors.
- **Decoupled `isBlueprint` and `hasFineNca` in GPU baker (`src/s6k-baker.js`):** decoupled Blueprint tier routing from the `HAS_FINE_NCA` feature flag so Tier 3 `NTC` / `NTC-4K` presets execute `cs_ntc_init_fine` and fine-NCA detail passes cleanly with `0/255` Mode-Q tile seam error on `10/10` unseen scans and `4/4` hero interior pixels (`danger_sign` with `borderMode=clamp` + `hasFineNca` retains an outer `<=16 px` canvas rim diff of max `48/255` with `0/984,064` interior diff pixels).

## [6.3.0] - 2026-12-27

### Added
- **Synth-6K v6.3 WebGPU Material Studio (`viewer/index.html`, `viewer/presets-manifest.json`, `viewer/serve.mjs`):**
  - Zero-dependency browser ESM studio powered by a static `viewer/presets-manifest.json` catalog covering all 6 tiers (`ntc-4k` True-4K `4096²`, `ntc`, `blueprint`, `uw-v6`, `classic`, `ultra`) with no backend API required.
  - Off-main-thread `.s6k` decoding via `decodeS6kAsync()` (`src/s6k-worker-decode.js`) with live worker decode ms, GPU bake ms, resident VRAM MiB, `.s6k` KiB, and FPS telemetry.
  - Drag-and-drop loader for custom `.s6k` binaries and source PBR image maps (PNG/JPG/WebP) for direct side-by-side evaluation.
  - Interactive draggable A|B split comparison slider inside the PBR shader (tier-vs-tier, `BC7`/`ASTC`/`RGBA8` format comparisons, and dropped source-vs-baked `.s6k`).
  - Live format selection (`auto`, `bc7`, `astc`, `rgba8`) with hardware capability indicators and on-GPU `encodeAstc4x4Blocks()` preview when native ASTC sampling is unavailable.
  - Interactive stochastic anti-repetition (`applyAntiRepeat`) with UV repeat control, click-to-paint `32×32` dirty-tile surface edits (`applySurfaceEdit`: Wet Puddle, Impact Dent, Moss/Patina, Scorch + Reset Surface), and a live Adaptive Budget Planner drawer powered by `optimiseMaterials()` (`src/s6k-pack-planner.js`) over `evidence/benchmark-vs-codecs.json` and `evidence/benchmark-v62-unseen-10.json`.
- **Automated GitHub Pages Deployment (`.github/workflows/pages.yml`):**
  - Stages a lean `_site/` artifact (`index.html` redirect to `./viewer/index.html`, `.nojekyll`, `viewer/`, `src/`, `.s6k` binaries across the 6 showcase tiers, and the 2 planner benchmark JSONs) via official `actions/configure-pages@v5`, `actions/upload-pages-artifact@v3`, and `actions/deploy-pages@v4` on pushes to `main` and `workflow_dispatch` without affecting PR CI.

## [6.2.0] - 2026-12-27

### Added
- **Adaptive Compression Budget Optimizer (`src/s6k-pack-planner.js`, `synth-6k/planner`, `types/planner.d.ts`, `tools/s6k-optimize-pack.mjs`):**
  - Browser-safe exact MCKP solver (`optimiseMaterials` / `optimizeMaterials`, `estimateBudgetBounds`, `candidatesFromBenchmarkJson`, `S6kPlannerError`) exposed both as subpath `synth-6k/planner` and on `createGelatinSynth6k()` instances.
  - Supports `priority: 'balanced' | 'colour' | 'color' | 'normals' | 'size'`, `minAlbedoPSNR`, `maxNormalError`, `preserveTypography`, `allowStochastic`, and `infeasiblePolicy: 'error' | 'best-effort'`, using exact LP-bounded branch-and-bound (`<= 24` active materials) and quantized-byte DP (`~8 ms` on 40-material scenes).
  - Added CLI (`npm run optimize-pack`) and pure-CPU regression tests (`test/pack-planner.test.mjs`).
- **1-Command Custom PBR Importer CLI (`tools/s6k-import-material.mjs`, `npm run import-material`):**
  - Auto-detects industry PBR folder conventions (Poly Haven, AmbientCG, Substance Painter, Quixel Megascans, glTF), packs separate AO/Roughness/Metallic into ARM (with 16-bit grayscale downscaling), auto-flips DirectX normal Y (`--normal-dx` / `NormalDX`), routes `--tier auto` by `--budget-kb` (`<256 KB` Blueprint, `<=1536 KB` NTC, `>1536 KB` NTC-4K), supports pure-Node `--dry-run --json`, and prints a copy-paste WebGPU `bakeGelatinMaterial()` snippet (`test/import-material.test.mjs`).
- **Normal-Aware BC7 Encoding (`FLAG_NORMAL_WEIGHTED`, bit 8 in `shaders/s6k/s6k_bcn_common.slang` / `s6k_mip_bcn*.slang` + `src/s6k-baker.js`):**
  - Adds BC7 Mode 4 (`rot=1..2`, `idxMode=0..1`, LS endpoint refinement) + Mode 5 LS refinement + normal-XY weighting (`wN=(2.8, 2.8, 0.75, 0.90)`) on PBR `tex1` & glTF normal bakes with 0 dB albedo cost and 0 warnings across all 41 Slang kernels (WGSL, SPIR-V, GLSL 450, HLSL).
  - Cuts post-BC7 normal angular error on identical `v6.1.0` `.s6k` presets by `-1.42°` on `red_brick` (`5.79° -> 4.37°`) and `-0.82°` on `pebbles` (`5.00° -> 4.18°`).
- **RTX-NTC v6.2 Trainer Quality Upgrades (`tools/s6k-train-ntc.py`):**
  - Asymmetric zero-aligned per-channel `(g_neg, g_pos)` grid quantization (100% `"S6K2"` wire-compatible), `--adaptive-grid` GPU complexity analyzer, multi-scale 4-tap Laplacian + NormalXY Sobel HF loss, and improved True-4K `presets/ntc-4k/*.s6k` (`ornate_mosaic +1.59 dB`, `pebbles 1280² Q3 +1.11 dB`, `red_brick +0.46 dB`, `danger_sign +0.32 dB` post-BC7; `evidence/v62-ablation.json`).
- **10-Material Brand-New Unseen 4K CC0 Holdout Benchmark (`datasets/pbr-unseen-4k/manifest.json`, `tools/bench-v62-unseen.mjs`, `evidence/benchmark-v62-unseen-10.json`):**
  - Zero overlap with `datasets/pbr-bench/manifest.json`; evaluates Blueprint, NTC-1K, True-4K NTC (`9/10` beat 1K-bicubic on RGBA8 & BC7, `+1.37 dB` median), AVIF, KTX2 ETC1S/UASTC+Zstd, and unseen `optimiseMaterials()` budget validation (`evidence/v62-unseen-10-4k-crops.png`, `evidence/v62-before-after-ablation.png`).

## [6.1.1] - 2026-12-27

### Fixed
- **Browser Web Worker startup race (`src/s6k-worker-decode.js`):** fixed browser `Worker` initialization/ready race where early decode jobs could race worker script startup, covered by a simulated browser `Worker` regression test (`test/worker-browser-race.test.mjs`).
- **`S6kVirtualTileCache` concurrency & starvation races (`src/s6k-virtual-cache.js`):** fixed concurrent slot-collision races, added in-flight duplicate-request coalescing, and fixed `serviceFeedback` cache-hit starvation, covered by a pure-CPU regression test (`test/virtual-cache-races.test.mjs`).
- **Training schedule modulo-aliasing bug (`tools/s6k-train-ntc.py`):** replaced shared-iteration bitmask scheduling with independent phase, quadrant, VGG, MS-SSIM, and light counters so all 16/16 4K sub-pixel phases, 4/4 quadrants, and 8/8 lights receive balanced coverage in both 1K and 4K modes, verified by a deterministic CI schedule coverage test (`test/train-schedule.test.mjs`).
- **GitHub Actions Mesa Lavapipe CI (`.github/workflows/ci.yml`):** added `lvp_icd*.json` auto-detection so `gpu-lavapipe` passes cleanly on `ubuntu-latest` (including BC7 & ASTC 4×4 on `llvmpipe`), and wired `unit-types-pack` directly to `npm run test:unit` so all pure-CPU regression tests run on every PR.

### Changed
- **Benchmark transparency (`README.md`, `BENCHMARK_REPORT.md`):** added 11-material total bytes and arithmetic means right alongside medians, explicitly noting all-NTC's `+53.1%` total-byte footprint vs. `KTX2 ETC1S q=160` (`8.19` vs. `5.35 MiB`), added matched-budget adaptive Blueprint+NTC tables (`5.26–5.33 MiB <= 5.35 MiB`), and updated Linux CI Mesa Lavapipe status to Verified Green in CI.

## [6.1.0] - 2026-12-26

### Added
- **On-GPU ASTC 4x4 block encoder (`encodeAstc4x4Blocks`)** with automatic `format: 'auto'` selection (`BC7` -> `ASTC 4x4` -> `RGBA8`) and `supportsASTC` capability exposure.
- **Background decode worker pool (`synth-6k/worker`):** `decodeS6kAsync`, `S6kDecodeWorkerPool`, `createDecodeWorkerPool`, and `terminateDefaultDecodePool` (zero main-thread stalls on Tier 2/3 `.s6k` decoding; browser Web Worker + Node `worker_threads` safe).
- **Living-surface GPU operators:** `antiRepeat` / `applyAntiRepeat` (tile-seam-free macro variation) and `applySurfaceEdit` (procedural spot edits).
- **Codec hardening & wire specification:** `S6kFormatError`, `S6K_CODEC_LIMITS`, wire-level binary spec in `docs/FORMAT.md`, and 4,000-case seeded fuzz suite (`test/codec-fuzz.test.mjs`).
- **Typed baker errors & device-loss guards:** `S6kBakeError`, `S6kSizeError`, `S6kDeviceLostError`, `validateBakeSize`, `validateRectDimensions`, `isDeviceLost`, and zero-leak cleanup on mid-bake failures (`test/baker-robustness.test.mjs`).
- **Per-entry-point TypeScript declarations (`types/*.d.ts`):** split declarations for all 8 `package.json` entry points, `@webgpu/types` support, `npm run typecheck`, and automated 1:1 runtime-vs-`.d.ts` parity tests (`test/types-exports.test.mjs`).
- **Clean packaging & CI:** strict `files` whitelist in `package.json` (`< 5 MB` installable `.tgz` tarball), `webgpu` + `typescript` + `@webgpu/types` in `devDependencies`, committed `package-lock.json`, automatic `test/*.test.mjs` test discovery, GitHub Actions CI (`.github/workflows/ci.yml`), `CONTRIBUTING.md`, `SECURITY.md`, and bug report template.
- **Hardened local viewer server (`viewer/serve.mjs`):** serves `index.html` for directories or clean `404` (eliminating `EISDIR` crashes) and enforces strict `ROOT + path.sep` containment against sibling-prefix path traversal (`test/viewer-server.test.mjs`).
- **Public CC0-1.0 benchmark provenance & honest multi-res / codec audits:** all benchmark PBR scans linked to public Poly Haven / ambientCG CC0-1.0 URLs with SHA-256 checksums, Tier-1 suitability warnings, same-resolution 1K/2K/4K vs 1K-upscaled baselines, and Synth-6K vs AVIF vs KTX2 (ETC1S/UASTC+Zstd) benchmarks.

### Changed
- Removed private machine fallback paths from `src/dawn-device.js`, added software Vulkan/Lavapipe fallback adapter support, and switched optional `@gelatin/engine` & BC7 test checks to explicit TAP `skip()` reporting.
- Removed unfinished non-functional Unity (`adapters/unity/`) and Godot (`adapters/godot4/`) stub directories; compiled SPIR-V, GLSL 450, and HLSL shader artifacts remain in `build/shaders/` for future native runtimes.

## [6.0.0] - 2026-12-25

### Added
- **Unified 3-tier `.s6k` container (`S6K2`):**
  - Tier 1 (`classic` `<= 6 KiB`, `ultra` `<= 16 KiB`): noise-seeded neural texture synthesis (`NCAP`).
  - Tier 2 (`blueprint`, `<= 160 KiB`): continuous multi-resolution NTC-MLP + 2-octave high-pass residual fine NCA (`NTCB` + `NCAP`).
  - Tier 3 (`ntc`, `<= 1.5 MiB`): continuous 2-grid latent pyramid + `56 -> 64 -> 64 -> 16` HGELU MLP (`NTCB`, `rANS32` + 2D MED entropy coding).
- Lazy-compiled `S6K_WGSL.NTC_BLUEPRINT` module (`_ensureV6NtcReady()`) with zero compile or runtime overhead on Tier 1 bakes.
- Mode-Q tiled 2K/4K quadrant baking (`0 px` seam error on Tier 3, `12 px` halo on Tier 2), `borderClamp` support for non-tiling hero assets, and `detailSeed` / `detailStrength` controls.

## [5.0.0] - 2026-12-24

### Added
- Universal 12-channel PBR state (`channelMask`: Metallic, Thickness, Cutout Opacity, 4-stop HDR Emissive Ramp, HDR Emissive RGB, Double-Angle Anisotropy).
- On-GPU Castaño (2013) global cutout coverage preservation across mips (`cs_alpha_hist` -> `cs_alpha_solve` -> `cs_alpha_apply`) and BC7 `FLAG_TEX0_MODE5_ALPHA` + `FLAG_ANISO_SIGN_ALIGN`.
- `Ultra` (`H = 128`, `Q8`, `<= 16 KiB`) profile and `float4`-aligned transposed `W2_T` weights.
- Split lazy `S6K_WGSL.MIP_BCN_EXT` module to eliminate Chrome D3D12 cold-boot compile spikes.

## [4.0.0] - 2026-12-24

### Added
- Native `L0..L7` (`16 -> 2048`) octave pyramid, 9th physical auxiliary channel (`Metallic` / `Translucency`), zero-stall pipelined `bakeAtlasArray()`, and Gelatin v19 `bakeGelatinMaterial()`.
