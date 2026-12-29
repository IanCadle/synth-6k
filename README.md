# Synth-6K v7.1.5

**Hardened Native Vulkan 1.2+, DirectX 12 & Cross-Browser WebGPU / Slang 12-Channel PBR Material Synthesizer & GPU-Native Neural Texture Codec**

**Live Zero-Install WebGPU Studio:** https://iancadle.github.io/synth-6k/

[![Synth-6K v6.4 Sharp-4K vs Original 4K CC0 Source — Click for Full 1080p 60 FPS Video](evidence/synth6k-vs-real-4k-zoom-preview.webp)](https://github.com/IanCadle/synth-6k/releases/download/v6.4.1/synth6k-vs-real-4k-zoom.mp4)

> **Video preview ([1080p 60 FPS MP4](https://github.com/IanCadle/synth-6k/releases/download/v6.4.1/synth6k-vs-real-4k-zoom.mp4)):** Side-by-side zoom from full tile down to **1:1 native 4K pixels** comparing **Original 4K CC0 Source** (left) against **Synth-6K `v6.4` Sharp-4K True-4K hardware BC7** (right) across `ornate_mosaic` (`3.63 MiB`), `red_brick` (`4.28 MiB`), `pebbles` (`3.78 MiB`), `forest_floor` (`4.38 MiB`), and `fine_gravel` (`4.42 MiB`) — **`9.5×–11.8×` smaller** than `42.67 MiB` 4K mipped BC7 (`3.63–4.49 MiB` across all 14 audited Sharp-4K materials). *See [Native-4K Codec Benchmark](#native-4k-4096²-matched-bytes-codec-benchmark-v641) and [Limitations & Support Matrix](#limitations--support-matrix) for every measured win and honest trade-off vs. AVIF and KTX2.*

---

## Deliver a PBR Material Pack Under a Byte Budget

```js
import { createGelatinSynth6k } from 'synth-6k';
import { optimiseMaterials } from 'synth-6k/planner';
import { decodeS6kAsync } from 'synth-6k/worker';

// 1. Choose the exact Blueprint / NTC / NTC-4K tier per material inside a hard download budget
const plan = optimiseMaterials(sceneCandidates, {
  budgetBytes: 5613472,     // exact KTX2 ETC1S q=160 11-material pack budget (5.35 MiB)
  priority: 'balanced',     // 'balanced' | 'colour' | 'normals' | 'size'
  preserveTypography: true, // keeps crisp signage/decals off stochastic Tier 1
});

// 2. Decode off the main thread and bake directly to GPU-resident BC7 -> ASTC -> RGBA8
const s6k = createGelatinSynth6k(renderer);
const baked = await Promise.all(plan.selections.map(async (sel) => {
  const url = sel.url ?? `./presets/${sel.tier}/${sel.id}.s6k`;
  const decoded = await decodeS6kAsync(await fetchBytes(url));
  return s6k.bakeGelatinMaterial(decoded, { size: 1024, format: 'auto', includeHeight: true });
}));
s6k.releaseScratch(); // frees compute scratch; baked GPU textures stay resident
```

> **Three Separate Budgets (Never Conflated):**
> - **Wire / Download Size:** **`3.63–4.49 MiB`** per Sharp-4K `.s6k` (`15.95 MiB` total for 4 hero 4K scans; `74–151 KiB` Blueprint / `322–1,489 KiB` NTC at 1K; `5–11 KiB` Tier 1 stochastic synthesis) — single binary file packing up to 12 aligned PBR channels (including Height).
> - **Resident GPU VRAM:** **`42.67 MiB`** per 2-texture packed mipped 4K BC7 material (`2.67 MiB` at 1K) — **`33%` less** than conventional 3-map glTF mipped BC7 (`64.00 MiB`; `4.00 MiB` at 1K) and **`6×` less** than `256.0 MiB` 3-texture mipped RGBA8 (`192.0 MiB` mip0 / `16.0 MiB` at 1K). *(An engine repacking AVIF into a custom 2-layer packed BC7 layout reaches the same `42.67 MiB`, at the cost of a custom packing pass and dropping metallic/extra maps.)*
> - **One-Time Decode + GPU Bake Time:** **`~760 ms`** median per `4096²` Sharp-4K material (`252 ms` synchronous JS decode `decodeS6k`; `decodeS6kAsync()` offloads to a Web Worker + `507 ms` RTX 3060 Dawn BC7 bake) and **no recurring bake at render time** (standard hardware BC7/ASTC texture sampling).

---

## Visual Evidence (Original 4K Source vs. Synth-6K `v6.4` Sharp-4K Latest)

All showcase panels below compare **Original 4K CC0 Source** directly against **Synth-6K's latest `v6.4` Sharp-4K (`4096²` hardware BC7)** model decoded on an RTX 3060 (Dawn / Chrome WebGPU). All machine-readable audit JSONs live in [`evidence/`](evidence/): [`benchmark-v64-native-4k-codecs.json`](evidence/benchmark-v64-native-4k-codecs.json), [`v64-sharp-4k-hero.json`](evidence/v64-sharp-4k-hero.json), [`benchmark-v64-unseen-10-4k.json`](evidence/benchmark-v64-unseen-10-4k.json), [`benchmark-v62-unseen-10.json`](evidence/benchmark-v62-unseen-10.json), [`v62-ablation.json`](evidence/v62-ablation.json), [`benchmark-vs-codecs.json`](evidence/benchmark-vs-codecs.json), [`verification-v6.json`](evidence/verification-v6.json), [`verification-v5-torture.json`](evidence/verification-v5-torture.json), [`verification-classic.json`](evidence/verification-classic.json), and [`verification-ultra.json`](evidence/verification-ultra.json).

### 1. Hero 4K Materials — Original 4K Source vs. Synth-6K `v6.4` Sharp-4K (Albedo & Normal-Aware BC7)

![Original 4K Source vs Synth-6K v6.4 Sharp-4K Hero Materials](evidence/source-vs-latest-hero-4k.png)

### 2. 10 Brand-New Unseen 4K CC0 Scans — Original 4K Source vs. Synth-6K `v6.4` Sharp-4K

![Original 4K Source vs Synth-6K v6.4 Sharp-4K on 10 Unseen Scans](evidence/source-vs-latest-unseen-10-4k.png)

### 3. Close-Up Procedural Micro-Detail (`v6.6.0` — `1× → 32×`, Zero Extra VRAM)

[![Baked 4K (Micro Off) vs Synth-6K v6.6 (Micro On) — 1x to 32x Continuous Zoom (Click for Full 1080p 60 FPS Video)](evidence/synth6k-v66-micro-detail-zoom-preview.webp)](https://github.com/IanCadle/synth-6k/releases/download/v6.6.0/synth6k-v66-micro-detail-zoom-1x-to-32x.mp4)

> **Close-up zoom video ([1080p 60 FPS MP4](https://github.com/IanCadle/synth-6k/releases/download/v6.6.0/synth6k-v66-micro-detail-zoom-1x-to-32x.mp4)):** Continuous logarithmic zoom (`1× → 32×`, with `32×` split wipe & live sun sweep) comparing **Baked 4K (`Micro Off`, left)** against **Synth-6K `v6.6` (`Micro On`, right)** across `red_brick` (`GRANULAR`), `pebbles` (`GRANULAR`), `palm_bark` (`FIBROUS` vertical `r=4`), `ornate_mosaic` on **3D Sphere** (`GLAZE`), and `danger_sign` (`GRANULAR 0.45×` + 4-tap Edge Guard keeping diagonal lettering crisp).
>
> **Honest Scope:** `synth-6k/micro-detail` is **opt-in** (off by default, zero `.s6k` file-size or VRAM overhead). At `M <= 4×` (normal viewing up to 4 screen pixels per texel), it takes `0` extra texture taps and outputs `0` differing bytes. Past `4×` (`4×` onset → `16×` full strength, tested up to **`512×` on Wall** and **`128×` on Sphere/Cylinder**), it adds surface-locked procedural micro-normals and symmetric micro-roughness so ultra-close surfaces stay tactile — it **does not** restore unseen photographic marks, and `Source`, raw map views, and codec benchmarks remain 100% unenhanced.

### 4. MIT Neutral Micro-Skin & Recolorable Textile Packs (`v6.7.0`, `detail-hybrid` `BC5+BC7 Mode-5`)

![Original 16-bit Source vs Synth-6K v6.7 MIT Micro-Skin & Neutral Textile Packs](evidence/source-vs-latest-v67-skin-textiles.png)

> **11 MIT-Licensed Neutral Presets (`presets/skin/` & `presets/textiles/`, `872–962 KiB` incl. calibrated `128²` `LZ4` `"MESO"` tiles, `G0=128² Q6 / G1=512² Q3`, `11/11` Gates 1–6 PASS):**
> - **5 Histological Epidermal Micro-Skin Zones (`presets/skin/`, `20 mm/tile` = `19.5 µm/texel` @ `1024²`):** `skin_fine_young` (`0.57°` uncomp / `0.65°` BC5 normal err, `0.043 ΔE₀₀` Fitzpatrick I–VI), `skin_sebaceous_tzone` (`0.61°` / `0.69°`, perifollicular sebum collar **`43.57 dB` BC7 Mode-5 `rot=1`** roughness fidelity), `skin_anisotropic_crease` (`5.5×` Langer's-line anisotropy), `skin_vermilion_lip` (`0` pores, `4.1×` vertical labial lobes), and `skin_palm_knuckle` (coarse dorsal polygons + transverse flexion creases). Pure `0.500`-centered zero-chroma (`meanCo = meanCg = 0`, `maxMipDrift = 0.00196` across all 11 mips) so the exact same presets tint cleanly across every skin tone in your renderer.
> - **6 Neutral Recolorable 3D Parametric Textile Weaves (`presets/textiles/`):** `cotton_jersey`, `chunky_rib_knit`, `pique_polo`, `oxford_weave`, `wool_twill`, and `canvas_shoe` (`T²` seam excess `< 0.0012`, OpenGL `n_gl = (-∂H/∂u, +∂H/∂v)` normals, neutral `0.500` tintable yarn shading).
> - Each pack ships an engine-agnostic `MANIFEST.json` (`physicalTileMm`, `heightRangeUm`, `normalConvention: "opengl"`, `recommendedNormalRange`, verified metrics) plus deterministic `64×64` cross-language golden decode vectors (`*.golden64.json`).

### 5. Live Zero-Install WebGPU Studio (`v6.7`)

[![Synth-6K v6.7 Live WebGPU Studio — Click to Launch](evidence/studio-preview.png)](https://iancadle.github.io/synth-6k/)

---

## Native-4K (`4096²`) Matched-Bytes Codec Benchmark (`v6.4.1`)

Measured sequentially on an RTX 3060 (Dawn WebGPU `0 B` GPU leak, strictly separated CPU/Dawn/CUDA phases, `tools/bench-native-4k-codecs.mjs` -> [`evidence/benchmark-v64-native-4k-codecs.json`](evidence/benchmark-v64-native-4k-codecs.json)) across all **4 hero 4K materials** (`ornate_mosaic`, `pebbles`, `red_brick`, `danger_sign`) at native **`4096×4096`**, including **separate AVIF normal-map `4:4:4` quality tuning** at matched wire bytes:

| Codec (Native `4096²` Post-BC7, 4 Hero Mats) | Wire Size *(Total / Med)* | Resident GPU VRAM | Load -> 2-Tex BC7 *(Med)* | Albedo PSNR ↑ | Normal Err ↓ | Rough MAE ↓ | 4K `FC` *(Ctr / Off-4)* | `Fine Corr` *(Ctr 512²)* ↑ | MS-SSIM *(Ctr 512²)* ↑ | Uncalibrated VGG-19 Cos *(Ctr 512²)* ↓ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Synth-6K `v6.4` Sharp-4K** | **`15.95 MiB`** (`4.02`) | **`42.67 MiB`** *(2-tex packed BC7)* | `759.6 ms` | `30.70 dB` | `6.07°` | `0.0096` | **`0.933×`** / `0.899×` | `0.451` | `0.9600` | `0.1725` |
| **AVIF Shared-Q** *(Matched Bytes, `4:2:0`)* | `15.42 MiB` (`3.87`) | `64.00 MiB` *(3-map glTF BC7; `42.67` 2-tex packed / `256.0` RGBA8)* | `773.6 ms`* | **`34.06 dB`** | `5.56°` | **`0.0070`** | `0.827×` / `0.801×` | **`0.714`** | **`0.9816`** | **`0.1279`** |
| **AVIF Normal-Tuned** *(Matched Bytes, `4:4:4` Nor)* | `15.39 MiB` (`3.86`) | `64.00 MiB` *(3-map glTF BC7; `42.67` 2-tex packed / `256.0` RGBA8)* | `721.8 ms`* | `32.49 dB` | **`4.75°`** | `0.0086` | `0.728×` / `0.689×` | `0.619` | `0.9720` | `0.1775` |
| **KTX2 ETC1S `q=160`** *(`4096²` mipped)* | `31.68 MiB` (`9.17`) | `64.00 MiB` *(3-map glTF BC7)* | **`331.3 ms`** | `32.04 dB` | `6.68°` | `0.0110` | `1.028×` / `1.017×` | `0.649` | `0.9764` | `0.1086` |
| **KTX2 UASTC+Zstd `rdo=2.0`** *(`4096²` mipped)* | `166.15 MiB` (`48.95`) | `64.00 MiB` *(3-map glTF BC7)* | `1,238.5 ms` | **`39.21 dB`** | **`2.93°`** | **`0.0056`** | `1.030×` / `1.034×` | **`0.881`** | **`0.9948`** | **`0.0333`** |

> *Benchmark scope notes (`v7.1.0` audit transparency):* `v6.4.1` AVIF timings (`*`) measured CPU AVIF decode + GPU 2-texture packed BC7 (`42.67 MiB` layout) without including CPU RGB->RGBA channel-packing time (`tools/bench-native-4k-codecs.mjs` in `v7.1.0` now times `cpuPackMs` and 3-map `64.00 MiB` BC7 upload/encode separately, and reports unclipped hemisphere normals, raw roughness MAE, and 5-crop stratified MS-SSIM/VGG-19 on fresh runs). In the `v6.4.1` snapshot above, Albedo PSNR, Normal Err, and Rough MAE are full-`4096²` metrics while `Fine Corr`, MS-SSIM, and VGG-19 Cos were evaluated on the center `512²` crop (`Off-4` confirms 4-quadrant `FC` agreement).

**Honest Native-4K Wins & Trade-Offs (Zero Spin):**
- **AVIF Separate Normal-Map Tuning (`4:4:4` normal + boosted `q_nor`, matched bytes):** Giving AVIF's normal map `4:4:4` chroma and higher quality genuinely improves AVIF normal accuracy on `4/4` scans (`5.56° -> 4.75°`, `-0.81°` median; `4:4:4` beat `4:2:0` on `4/4`), at the cost of `-1.57 dB` PSNR (`34.06 -> 32.49 dB`), softer 4K micro-contrast (`FC 0.827× -> 0.728×`), and worse VGG-19 cosine (`0.1279 -> 0.1775`).
- **Where AVIF Wins at Matched `~4 MiB/material`:** Plain AVIF beats Synth-6K `v6.4` on pixel-aligned 4K PSNR (`+1.79` to `+3.36 dB`), normal error (`-0.51°` to `-1.32°`), roughness MAE, `fineDetailCorr`, and MS-SSIM.
- **Where Synth-6K `v6.4` Sharp-4K Wins:** **`33%` less resident BC7 VRAM** than conventional 3-map glTF BC7 (`42.67` vs. `64.00 MiB`, and **`6×` less** than `256.0 MiB` mipped RGBA8 AVIF; note that an engine repacking AVIF into a custom 2-layer packed BC7 layout — as timed in the benchmark's `encodeAvifPairOnGpu` pass — reaches the same `42.67 MiB` at the cost of a custom packing pass and dropping metallic/extra maps), stronger 4K micro-contrast retention (**`0.933×`** vs. AVIF `0.827×` / `0.728×`), **`2.0×` smaller wire** + better normals (`6.07°` vs. `6.68°`) & roughness (`0.0096` vs. `0.0110`) than `KTX2 ETC1S q=160` (avoiding ETC1S's `1.38×` mosaic ringing), **`10.4×` smaller wire** + faster load (`759.6` vs. `1,238.5 ms`) than `KTX2 UASTC`, single-file Height map included, and GPU-native anti-repeat/spot-edit shaders with zero native WASM/`libavif` decoder.

> **Perceptual Metric Transparency (`v6.4.1`):** All VGG-19 perceptual scores in this repository use **Uncalibrated VGG-19 Feature Cosine Distance** (`metricName: "vgg19_uncalibrated_feature_cosine_distance"`, `version: "1.0.0"`, `calibrated: false`, legacy JSON key `lpips`, preprocessing `srgb_u8_to_f32_avgpool_le512_imagenet_norm_taps_relu1_2_2_1_3_1_4_1`) — **explicitly NOT** Zhang et al.'s linearly calibrated LPIPS. Weights (`tools/s6k_vgg19_feat.pt`) are SHA-256 verified (`b341e00f…`) by `verify_vgg_weights()` before inference; missing or tampered weights fail loudly (`RuntimeError` / `status: "unavailable"`) and never silently score with random weights (`test/perceptual-scorer.test.mjs`).

---

## Multi-Device Real-Hardware WebGPU & ASTC 4×4 Matrix (`v7.1.4`)

Verified end-to-end across **7 real hardware targets** spanning **5 GPU families** and **3 browser engines** using the self-contained 11-check hardware probe ([`viewer/probe.html`](viewer/probe.html), [`tools/browserstack/run-matrix.mjs`](tools/browserstack/run-matrix.mjs) -> [`evidence/browserstack-v714.json`](evidence/browserstack-v714.json)). Every verified target passed **11/11 checks** (adapter/limits, real off-main-thread ESM Web Worker decode, full 21-module WGSL compilation, `256²` `detail-hybrid` + `128²` `MESO` mip neutrality, real hardware-sampled `BC7`/`BC5` and/or `ASTC 4×4`, `S1` cutout coverage, `F1` X+Y rolled flow, `F2` narrow-turn external `GPUTexture`, `F3` atomic mixed-format alias, live `<canvas>` + micro-detail WGSL render, `0` validation/uncaptured errors, **`0 B` post-dispose live VRAM**):

| Verified Real-Hardware Target (`evidence/browserstack-v714.json`) | GPU / API & Browser Engine | Checks | Wall *(Probe)* | Real HW `BC7` / `BC5` *(256²)* | Real HW `ASTC 4×4` *(256², Brick / Skin Nrm)* | `S1` Cutout Drift |
|---|---|---:|---:|---|---|---:|
| **macOS Tahoe (`macos-safari`)** | Apple M-series Metal · Safari 26.4 (WebKit) | **11/11** | `11.3 s` (`5.4 s`) | `35.60 dB` / `0.4952°` | **`35.18 dB` / `1.0422°`** *(skin scal `41.36 dB`)* | `0.3342 pp` |
| **macOS Tahoe (`macos-firefox`)** | Apple M-series Metal · Firefox 162 (Gecko/Naga) | **11/11** | `20.5 s` (`12.3 s`) | `35.60 dB` / `0.4952°` | **`35.18 dB` / `1.0421°`** *(skin scal `41.36 dB`)* | `0.3342 pp` |
| **macOS Tahoe (`macos-chrome`)** | Apple M-series Metal · Chrome 159 (Blink/Dawn) | **11/11** | `8.8 s` (`3.9 s`) | `35.60 dB` / `0.4952°` | **`35.18 dB` / `1.0421°`** *(skin scal `41.36 dB`)* | `0.3342 pp` |
| **iPhone 16 Pro Max (`ios-safari`)** | Apple A18 Pro · iOS 27 Safari (WebKit) | **11/11** | `32.2 s` (`15.8 s`) | `35.59 dB` / `0.4953°` | **`35.18 dB` / `1.0428°`** *(skin scal `41.36 dB`)* | `0.3296 pp` |
| **Samsung Galaxy S25 Ultra (`android-adreno`)** | Qualcomm Adreno 8xx · Android 15 Chrome 152 | **11/11** | `15.4 s` (`4.1 s`) | `35.60 dB` / `0.4827°` | **`35.19 dB` / `1.0342°`** *(skin scal `41.36 dB`)* | `0.3433 pp` |
| **Google Pixel 9 Pro XL (`android-mali`)** | ARM Mali Valhall (`ASTC`-only, `BC=false`) · Android 15 Chrome 152 | **11/11** | `17.1 s` (`4.6 s`) | *N/A (`BC=false`)* | **`35.18 dB` / `1.0352°`** *(skin scal `41.35 dB`; `F3` mixed `astc-4x4-unorm`)* | `0.3296 pp` |
| **Windows 11 Local (`win11-local-chrome`)** | NVIDIA RTX 3060 Ampere · Chrome 159 (D3D12/Dawn) | **11/11** | `35.7 s` (`35.0 s`) | `35.60 dB` / `0.4879°` | *Compute fallback (`ASTC=false`, `65,536 B`)* | `0.3357 pp` |

> **Real-Hardware Defects Caught & Fixed in `v7.1.4`:** Running this matrix pre-release caught two real cross-platform bugs that software tests missed: (1) a Khronos ASTC 4×4 Table C.2.7 `block_mode` bit-swap (`0x248`/`0x05C`/`0x448` -> `0x242`/`0x053`/`0x442`) caught on the initial Apple Silicon Safari canary (`5.04 dB` magenta error blocks -> **`35.18–35.19 dB`** across all 6 ASTC hardware targets), and (2) Firefox 162 cross-realm `instanceof` failures on Worker-decoded TypedArrays (fixed across 35 sites via `isFloat32Array`/`isUint8Array`/`isInt8Array`/`isArrayBuffer` -> `11/11 PASS`). *(Cloud Windows 11 VMs expose no GPU adapter to `win11-firefox`, so `macos-chrome` replaced it in `DEFAULT_MATRIX_TARGETS` while Windows Chrome 159 was verified on physical RTX 3060 hardware.)*

---

## Limitations & Support Matrix

1. **AVIF Beats Synth-6K on Pixel-Aligned Albedo (and Native-4K Normals) at Matched Bytes:** At `1024²` same bytes, AVIF wins albedo PSNR (`8/11` v6.0, `9/10` unseen) and VGG-19 cosine (`8/11`–`10/11`), while Synth-6K wins 1K normals (`9/11` v6.0, `10/10` unseen) and roughness (`7/11`–`9/10`). At native `4096²` matched bytes (`~4 MiB/mat`), AVIF wins pixel-aligned PSNR, normals (especially with `4:4:4` normal tuning), and roughness; Synth-6K wins on **33% lower resident BC7 VRAM** vs. conventional 3-map glTF BC7 (`42.67` vs. `64.00 MiB`, `6×` lower than mipped RGBA8 AVIF; an engine repacking AVIF into a custom 2-layer packed BC7 layout reaches the same `42.67 MiB` by adding a custom packing pass and dropping metallic/extra maps), stronger 4K micro-contrast (`0.933×`), single-file 12-channel packaging (including Height), direct GPU BC7/ASTC baking, `5 KiB` stochastic synthesis, anti-repetition, and localized spot edits.
2. **Standard `presets/ntc/` Is 1K-Targeted:** For genuine `4096²` detail surpassing 1K-bicubic on 4/4 hero and 9/10 unseen 4K scans (10/10 vs 1K-bilinear), train with `--train-4k` (`3.63–4.49 MiB`, `presets/ntc-4k/`, `9.5×–11.8×` smaller than `42.67 MiB` 4K mipped BC7).
3. **Remaining Unverified Physical Hardware Hosts (Desktop AMD / Intel & Physical Linux Vulkan):** Real hardware ASTC 4×4 sampling is now **verified across 6 real devices** (Apple M-series, Apple A18 Pro iPhone 16 Pro Max, Qualcomm Adreno 8xx Galaxy S25 Ultra, and ARM Mali Valhall Pixel 9 Pro XL — `35.18–35.19 dB` brick / `1.03°–1.04°` skin normals, closing the pre-`v7.1.4` ASTC hardware caveat). However, **desktop AMD Radeon / Intel iGPU native hardware** (Windows/Linux) and **physical Linux Vulkan GPU hosts** have **not yet been verified on physical hardware** (Linux Vulkan is currently CI-verified on Mesa Lavapipe software Vulkan).
4. **Native Vulkan 1.2+ & DirectX 12 C11/C++20 SDK & 4K Hardening (`v7.1.5`) Scope & Roadmap:** `v7.1.5` ships a production, CI-verified native C11/C++20 SDK (`native/`: `libsynth6k_core`, `libsynth6k_planner`, `libsynth6k_vk`, `libsynth6k_dx12`, `s6k-bake-native` CLI, `find_package(Synth6K)`) covering all **29** Phase-1 compute kernels (**`35`** DX12 PSOs / **`29`** Vulkan PSOs), full `detail-hybrid`/`detail-compact-1tex`/`pbr-2tex`/glTF PBR (`bc5_normal` + `emit_occlusion` + array layers)/Mode-Q/2-pass global tiled cutout (single-solve 2D Bayer + Feistel16 exact-quota tie-breaking: `0.2846 pp` RGBA8 / `0.2792 pp` BC7 on **NTC `chainlink_fence` `512²`**, `0.415 pp` on **Blueprint `chainlink_fence` `512²` glTF BC7**)/emissive/anisotropy/anti-repeat/spot-edit/living-preview/ASTC 4×4 paths, opt-in `bc7ColorAlpha` / `--bc7-color-alpha` independent roughness dual-index BC7 (`bit12` routed to `cs_encode_bcn_ext`, leaving `cs_encode_bcn_pair` 100% untouched by default), unified DX12/VK `transientPeakBytes` (non-resident peak) & `totalPeakBytes` (all-live peak) VRAM accounting, additive per-slot transfer-function metadata in `dump.json`, runtime-dispatched x86_64 SSE4.2 Castagnoli CRC32C, `S6K_ERR_TIMEOUT = 10`, opt-in DX12 DRED + `VK_EXT_device_fault` diagnostics, UMD driver identity & `--adapter`/`S6K_ADAPTER` selection, fast `RAW_GRIDS`/`LZ4_GRIDS` + LPT-sorted `s6k_decode_parallel()` (`--threads`), collision-safe lossless `s6k-repack` CLI, optional dual-scale `"MESO"` section, cross-language `test/fixtures/golden_v71.json` parity vectors, and **76/76 PASS** strict-inventory 3-way hardware parity against Dawn WebGPU (`evidence/benchmark-v70-native-parity.json`).
   - **Measured `v7.1.4` 4K Hardening (Strictly Qualified — Never Conflated with `process-start` or `rANS32`):** On NVIDIA RTX 3060 (D3D12 driver `32.0.16.1088`), `4096²` `pbr-2tex` BC7 (13 mips) with **`device-ready` installed `LZ4`** grids via `s6k_decode_parallel(2)` measures **`18.3–19.1 ms` CPU decode + `359–375 ms` GPU bake = `377–394 ms` total**, peak VRAM **`300.5 MB` (`-47.4 MiB` vs. `v7.1.3`)**, and **`E = 0` differing bytes across 104 subresources (`178,957,184 B`)** against the frozen `v7.1.3` oracle; Dawn WebGPU passes **`20/20` consecutive `4096²` tiled BC7 bakes** with `0` `DeviceLost` and `0 B` leaks.
   - Legacy v4 `CORE`-only synthesis (`19` kernels — returns `S6K_ERR_UNSUPPORTED_LEGACY_CORE`), native `S6kVirtualTileCache`, and Godot 4 GDExtension / Unreal 5 RHI engine plugin wrappers remain on the post-`v7.1` roadmap.
5. **Default `detailSeed` vs. `antiRepeat`:** Tier 2's built-in `detailSeed` micro-perturbation is subtle (`0.021/255` mean delta at `detailStrength = 1.0`). To visibly eliminate tile repetition on large walls and terrain, use `bakeMaterial(bytes, { antiRepeat: { enabled: true, uvRepeat: 4 } })` or `applyAntiRepeat()`.
6. **Hardware & Runtime Support Matrix:**

| Target | Status | Notes |
|---|---|---|
| Windows 11 + NVIDIA RTX 3060 (**Native Vulkan 1.2+**, **Native DirectX 12**, & **WebGPU** Dawn / Chrome 159) | **Verified (`v7.1.4`)** | **76/76 PASS** 3-way cross-API parity ([`evidence/benchmark-v70-native-parity.json`](evidence/benchmark-v70-native-parity.json)), `0`-byte `4096²` Mode-Q seam (`E = 0` across `178,957,184 B`), **`20/20`** consecutive Dawn 4K tiled BC7 bakes, and **11/11** local Chrome 159 probe PASS ([`evidence/browserstack-v714.json`](evidence/browserstack-v714.json)) |
| macOS Tahoe + Apple Silicon (**Safari 26.4 WebKit**, **Firefox 162 Naga**, **Chrome 159 Dawn** WebGPU) | **Verified (`v7.1.4`)** | **11/11 PASS** across all 3 browser engines on real Apple Silicon Metal (`BC7/BC5` + real hardware `ASTC 4×4` `35.18 dB` / `1.04°`, `0` WGSL/Naga/WebKit errors, `0 B` VRAM leak — [`evidence/browserstack-v714.json`](evidence/browserstack-v714.json)) |
| Real Mobile Hardware (**iPhone 16 Pro Max iOS 27 Safari**, **Galaxy S25 Ultra Adreno 8xx Chrome**, **Pixel 9 Pro XL Mali Valhall Chrome**) | **Verified (`v7.1.4`)** | **11/11 PASS** on all 3 physical phones; real hardware `ASTC 4×4` (`35.18–35.19 dB` brick, `41.35–41.36 dB` skin scalar, `1.03°–1.04°` skin normals, incl. ASTC-only `BC=false` Mali — [`evidence/browserstack-v714.json`](evidence/browserstack-v714.json)) |
| Linux CI + Mesa Lavapipe (**Native Vulkan 1.2 + Clang ASan/UBSan** & **WebGPU**) | **Verified Green in CI** | `.github/workflows/ci.yml`: `native-linux-vulkan` (Clang pure-C ASan+UBSan + `VK_LAYER_KHRONOS_validation` on Lavapipe + `s6k-bake-native` + `find_package`), `unit-types-pack` (pinned Slang `v2026.24.2` `--rebuild` guard, `< 5 MiB` pack), and `gpu-lavapipe` (WebGPU suite). *(Physical Linux Vulkan GPUs not yet verified.)* |
| Windows CI + Microsoft WARP (**Native DirectX 12**) | **Verified Green in CI** | `.github/workflows/ci.yml`: `native-windows-dx12` (MSVC Release, all **35** signed DXIL `-O2` PSOs, `ID3D12Debug` + `ID3D12InfoQueue` `0` errors, `100%` 0-LSB WARP parity, `s6k-bake-native`, `find_package`) |
| Desktop AMD Radeon / Intel iGPU Native Hardware (Windows / Linux) & Physical Linux Vulkan GPUs | **Untested on physical hardware** | Spec-compliant Vulkan 1.2+ / DX12 / baseline WGSL 1.0; physical AMD/Intel desktop & Linux Vulkan GPU verification still pending |
| Godot 4 GDExtension & Unreal 5 RHI Engine Plugins | **Planned** | Engine-injection recording APIs (`s6k_vk_record_*` / `s6k_dx12_record_*`) shipped; engine plugin wrappers pending live integration spike |

---

## Architecture: Unified `.s6k` Tiers & `v6.4.1` Hardening

| Tier / Profile | Preset Size | Target Role | Strengths | Honest Limits |
|---|---:|---|---|---|
| **Tier 1 `Classic` / `Ultra`** | `5.2 KiB` / `11.2 KiB` | Stochastic synthesis (non-aligned) | Infinite seed-varied organic/granular lookalikes (`17/34 good`, `11/34 usable`) | Not 1:1 compression; `6/34` geometric/structured materials rated `unsuitable` (trainer warns automatically) |
| **Tier 2 `Blueprint`** | `74–151 KiB` (med `126.2 KiB`, `<= 160 KiB`) | Compact 1K 12-channel PBR | `21.6×` smaller than 1K 2-tex BC7 (`43.2×` vs 4-map glTF); beats `2.75×`-larger KTX2 ETC1S q=24 on PSNR/normals/roughness; beats AVIF normals (`9/11` v6.0, `10/10` unseen) | Lower 1K albedo PSNR & VGG-19 cosine than same-size AVIF; 1K-targeted (does not preserve 4K grain) |
| **Tier 3 `NTC` (1K)** | `322–1,489 KiB` (med `522.9 KiB`, `<= 1.5 MiB`) | High-fidelity 1K 12-channel PBR | `5.2×` smaller than 1K 2-tex BC7 (`10.4×` vs 4-map); **sweeps KTX2 ETC1S q=160 (`10/11–11/11` v6.0, `10/10` unseen)**; beats AVIF 1K normals (`9/11` v6.0, `10/10` unseen) & roughness (`7/11` / `7/10`); handles typography (`danger_sign`) | Standard `presets/ntc/` (`G1=304²..624²`) targets `1024²` and scores below 1K-bicubic at `4096²`; lower 1K albedo PSNR than same-size AVIF (`8/11` / `9/10`) |
| **Tier 3 `NTC-4K` (`v6.4` Sharp-4K)** | `3.63–4.49 MiB` (`presets/ntc-4k/`, `G1=1536² Q2/Q3 + H32` fine-NCA) | True `4096²` PBR + 1:1 grain preservation | **`9.5×–11.8×` smaller** than `42.67 MiB` 4K mipped BC7 (`33%` less resident BC7 VRAM than 3-map glTF); **`0.933×` hero / `0.923×` unseen 4K Fine Contrast** (up from `0.26×` in `v6.2`); **beats 1K-bicubic on 4/4 hero & 9/10 unseen (10/10 vs 1K-bilinear)**; **`0` differing bytes across 100% of `4096²` Mode-Q RGBA8 & BC7 pixels** | Larger files (`3.63–4.49 MiB`) and heavier JS decode (`~202–258 ms` — use `decodeS6kAsync()` worker); lower native-4K pixel PSNR/normals than matched-byte AVIF; ultra-smooth `rough_stucco` trails 1K-bicubic (`-0.34 dB` BC7) |

**Engineering & Verification Guarantees (`v6.4.1`):**
- **Full-`4096²` `0`-Byte Seam & Outer-Rim Parity:** Fixed `danger_sign`'s `borderClamp` halo wrap in `shaders/s6k/s6k_ntc_blueprint.slang` + `src/s6k-baker.js`; **`0` differing bytes across 100% of all `4096×4096` pixels (including outer 16px rim)** in both RGBA8 (`134,217,728` bytes) and mipped BC7 (`33,554,432` bytes) on `4/4` hero and `10/10` unseen scans.
- **Pinned Slang `v2026.24.2` CI Rebuild Drift Guard:** `tools/check-shader-freshness.mjs --rebuild` runs on every PR in [`.github/workflows/ci.yml`](.github/workflows/ci.yml), compiling every `.slang` module with pinned `slangc 2026.24.2` (`-line-directive-mode none`, signed `dxc -O2` DXIL on Windows, `spirv-val --target-env vulkan1.2`) and asserting byte-for-byte parity across all **24** `.slang` sources, **21** WGSL modules (`0` inline WGSL in `src/s6k-baker.js`), `src/compiled-wgsl.js`, `src/s6k-micro-detail-wgsl.js`, and `native/generated/s6k_shader_abi.h` (`test/shader-freshness.test.mjs`).
- **Opt-In Single-Source Slang Close-Up Micro-Detail (`v6.6.0`, `synth-6k/micro-detail`):** Zero-VRAM, zero-wire-byte procedural micro-normals & symmetric micro-roughness compiled from standalone `shaders/s6k/s6k_micro_detail_lib.slang` (`OFF`, `GRANULAR`, `FIBROUS` `0°/90°` `r ∈ {1,2,4,8}`, `GLAZE`; conservative harmonic-free `AUTO` policy verified across all 132 tracked presets; thin-stroke-safe 4-tap mip-0 Edge Guard with `0` strong-edge flips and `2.4%` worst edge-to-flat RMS on `danger_sign`; unified single-eval band-0 persistence; steep-normal-preserving partial-derivative blend; verified by `test/micro-detail-gpu.test.mjs` including 4 active negative controls).
- **Committed CC0-1.0 4K Visual-Regression & Blur-Control CI Test (`test/visual-regression-4k.test.mjs`):** Ships `132.1 KiB` of lossless `64×64` 1:1 native-4K CC0 crops (`test/fixtures/cc0-crops/`: `red_brick`, `ornate_mosaic`, `danger_sign` at 2 spatial locations each) with an active `sigma=2.0` Gaussian blur negative control (rejects `6/6` blurred crops), live `4096²` RGBA8/BC7 visual gates, full-`4096²` seam checks, and `0 B` GPU leak assertions.
- **Contributor Importer Preflight (`tools/s6k-import-material.mjs`):** `checkImportPrerequisites()` verifies Python, Pillow, NumPy, PyTorch, and CUDA availability before preprocessing/training and fails fast with actionable instructions when CUDA is absent unless `--allow-cpu` is explicitly passed (`test/import-material.test.mjs`).
- **WebGPU Material Studio `v6.6` ([Try Live](https://iancadle.github.io/synth-6k/)):** Defaults to native **`4096²` baking on `ntc-4k`** (automatic `2048²` fallback on smaller GPU limits), **`16×` anisotropic filtering**, continuous logarithmic cursor-anchored zoom (**Wall: `Fit → 512×`**, **Sphere & Cylinder: `Fit → 128×`** with visibility-safe off-axis frustum hit locking and analytic `dphi` `textureSampleGrad` seam continuity), zero-VRAM shared-texture **`Micro Detail (Off | On)`** split (`0` rebakes, `0` texture growth, preserves painted stamps), **`Camera Debug`** & **`Micro Debug`** views, screen-pixel-scaled unwrapped `32×32` wrapped spot edits (`dirtyRects` disjoint multi-rect baking across seams & corners), drag-and-drop `.s6k` & PBR images, A|B split shader, off-main-thread `decodeS6kAsync()`, ASTC 4×4 compute preview, anti-repetition, and live `optimiseMaterials()` planner.
- **Fuzz-Hardened Binary Decoder & Robustness:** `S6kFormatError` + `S6K_CODEC_LIMITS` verified across **4,000** seeded valid-CRC32C fuzz cases (`0` raw exceptions, `0` slow decodes `> 10×`, `132/132` real presets pass; [`docs/FORMAT.md`](docs/FORMAT.md)); typed `S6kSizeError`/`S6kBakeError`/`S6kDeviceLostError` with `0 B` GPU leak across invalid sizes and mid-bake `device.lost`.

---

## Quick Start (Fresh Clone)

> **Package availability:** `synth-6k` (`v7.1.5`, clean **`~1.97 MiB`** packed tarball via `npm pack`, keeping `native/`, `tools/browserstack/`, and `build/shaders/` out of the npm tarball) is **not yet published on the public npm registry**. Clone this repo or install from a local tarball (`npm pack && npm install ./synth-6k-7.1.5.tgz`), or consume the native C11/C++20 SDK via CMake `find_package(Synth6K 7.1 REQUIRED)`.

### 1. Zero-Install WebGPU Material Studio (Chrome / Edge / Safari / Firefox WebGPU)

Launch the live hosted Studio right in Chrome / Edge 113+, Safari 26+, or Firefox WebGPU at **https://iancadle.github.io/synth-6k/** — or run it locally with zero build step:

```bash
git clone https://github.com/IanCadle/synth-6k.git
cd synth-6k
npm run viewer
# Open http://127.0.0.1:5179/ in Chrome / Edge 113+, Safari 26+, or Firefox WebGPU
```

### 2. Reproducible Automated Test Suite & Type Check

```bash
npm ci                 # Installs webgpu, @webgpu/types, typescript from package-lock.json
npm run test:unit      # Runs all 23 pure-CPU suites (v7.1.5 trainer/runtime/importer hardening, WGSL portability, BrowserStack probe, v7.1.4/v7.1.2/v6.6.1 regressions, shader freshness, fuzz 4,000 cases, planner, races, types, provenance)
npm run typecheck      # Strict tsc --noEmit across all 10 typed entry points
npm test               # Auto-discovers and runs all test/*.test.mjs (CPU + Dawn WebGPU + 4K visual regression)
```

### 3. 1-Command Custom PBR Import & Adaptive Pack Optimizer

```bash
# Import any folder of Poly Haven / AmbientCG / Substance / Megascans PBR images straight to .s6k
# Auto-discovers & forwards authored 4K --height maps; enforces hard byte caps before writing
# (default ntc-4k cap = 4608 KiB / 4.5 MiB unified across importer, trainer, and packer)
npm run import-material -- --input ./my_brick --tier auto --budget-kb 150 --dry-run
npm run import-material -- --input ./my_brick --tier auto --out ./presets/my_brick.s6k
# Pass --allow-cpu explicitly if running without a CUDA GPU (preflight fails fast by default)

# Select the mathematically optimal Blueprint/NTC tier mix for a scene byte budget
npm run optimize-pack -- --budget-mb 5.35 --priority balanced --out ./scene-pack.json
```

### 4. Train Benchmark Materials (Optional Python + CUDA)

```bash
# Includes optional opencv-python-headless>=4.9.0 (~67x faster 16-bit PNG loading on 4K RGBA16 scans;
# the JS/WebGPU runtime in src/ has ZERO dependencies)
pip install -r requirements.txt
npm run fetch-bench    # 100% public CC0-1.0 Poly Haven / AmbientCG URLs + SHA-256 verification

# Encode Tier 2 Blueprint (<= 160 KiB) or Tier 3 NTC (<= 1.5 MiB, 1K-targeted)
python tools/s6k-train-ntc.py --profile blueprint --only ornate_mosaic --pack-dir presets/blueprint
python tools/s6k-train-ntc.py --profile ntc --only danger_sign --hero-4k --pack-dir presets/ntc

# Encode True-4K (4096²-supervised) NTC preset with adaptive grid allocation & exclusive phase timers
# Optional: --fidelity balanced|fidelity|sharp compares Stage-1 base vs Fine-NCA on contrast, PSNR & normals
python tools/s6k-train-ntc.py --profile ntc-4k --only ornate_mosaic --adaptive-grid --eval-4k --pack-dir presets/ntc-4k
```

---

## Standard WebGPU / `@gelatin/engine` Usage

### 1. Anti-Repetition & Localized `32×32` Spot Edits

```js
// Break up tiling on large walls/terrain (height-modulated integer-periodic hex/tri stochastic blend)
const wall = await s6k.bakeMaterial(redBrickBlueprintBytes, {
  size: 1024,
  format: 'auto',
  antiRepeat: { enabled: true, uvRepeat: 4.0, seed: 7 },
});

// Localized scorch / wet-puddle / wear stamp in-place on BC7, ASTC, or RGBA8 (0 untouched pixels outside dirty tiles)
await s6k.applySurfaceEdit(wall.tex0, wall.tex1, {
  x: 0.5, y: 0.5, normalized: true, radius: 0.08,
  wetness: 0.85, roughBias: -0.5, heightDelta: -0.1,
});
```

### 2. Pipelined Mixed-Tier Atlas Array & 4K Mode-Q / Virtual Tile Cache

```js
const atlas = await s6k.bakeAtlasArray([
  { preset: sandDryClassicBytes,    albedoRoughLayer: 0, normalAoHeightLayer: 1 },
  { preset: redBrickBlueprintBytes, albedoRoughLayer: 2, normalAoHeightLayer: 3 },
  { preset: dangerSignNtcBytes,     albedoRoughLayer: 4, normalAoHeightLayer: 5, auxChannel: 0 },
], { size: 1024, format: 'auto', generateMips: true, totalLayers: 7, auxLayer: 6, pipeline: true });

// 4K Mode-Q tiled bake (42.67 MiB resident BC7, 0 differing bytes across 100% of 4096² vs monolithic)
// Pass opt-in `bc7ColorAlpha: true` for independent roughness indices (BC7 Mode 5 + Mode 4 rot=0 via cs_encode_bcn_ext)
const sign4k = await s6k.bakeMaterial(ntc4kBytes, { size: 4096, mode: 'tiled', format: 'auto' });

// 32-material virtual tile cache (supports both 'pbr-2tex' and 'detail-hybrid' BC5+BC7 / uncompressed)
const vcache = s6k.createVirtualCache({ maxMaterials: 32, poolSlots: 24 });
await vcache.registerMaterial(0, redBrickBlueprintBytes);
await vcache.ensureQuadrant(0, 1, 2);

// Compact detail-only bake (2.67 MiB BC5+BC7 or 8.00 MiB RG8+RGBA8 @ 1024^2, end-to-end normalRange + zero-drift neutral mips)
const skin = await s6k.bakeMaterial(skinFineYoungBytes, {
  size: 1024,
  outputProfile: 'detail-hybrid',   // 'pbr-2tex' | 'detail-hybrid' | 'detail-compact-1tex'
  compression: 'auto',              // 'auto' | 'bc' | 'astc' | 'uncompressed'
  normalRange: 0.45,                // rescales subtle normals end-to-end (unpack: (rg*2-1)*normalRange)
  linearAlbedoMips: true,           // 0.00196 max drift across all 11 mips
  antiRepeat: { enabled: true, uvRepeat: 2, rotateMode: 'flow', flowTex, flowStrength: 1.0 },
});
// skin.normalTex (Nx, Ny) + skin.scalarTex (ToksvigRoughness, PoreAO, Height, MicroLuma)
```

### 3. Output Channel Packing & Transfer-Function Contract (`v7.1.5`)

Synth-6K allocates GPU textures as **UNORM** formats (`bc7-rgba-unorm`, `bc5-rg-unorm`, `astc-4x4-unorm`, `rgba8unorm`, `rg8unorm`, `rg16unorm`) — not `-srgb` — because compute storage writes and packed BC7/ASTC encoding require UNORM textures and `tex0` packs sRGB RGB alongside linear alpha. Decode `srgb_to_linear()` strictly on the sRGB RGB channels below and leave all linear channels unmodified (full spec in [`docs/FORMAT.md` §8.5](docs/FORMAT.md#85-output-channel-packing--transfer-function-contract)):

| Profile & Output Slot | GPU Format(s) | Per-Channel Semantics & Transfer Function | `linearAlbedoMips` / `--linear-albedo-mips` |
|---|---|---|---|
| **`pbr-2tex` `tex0`** | `bc7-rgba-unorm` / `astc-4x4-unorm` / `rgba8unorm` | `RGB` = **sRGB** albedo; `A` = **linear** roughness | Default `false`: sRGB-linearized box mips (`sRGB -> linear -> box -> sRGB`); `true`: direct UNORM averaging |
| **`pbr-2tex` `tex1`** | `bc7-rgba-unorm` / `bc5-rg-unorm` / `astc-4x4-unorm` / `rgba8unorm` | `RG` = **linear** OpenGL normal XY (scaled by `normalRange`); `B` = **linear** AO; `A` = **linear** Height | Always `linear` (+ Toksvig/LEAN normal-variance roughness coupling) |
| **`gltf-pbr` `baseColor` / `emissive`** | `bc7-rgba-unorm` / `astc-4x4-unorm` / `rgba8unorm` | `RGB` = **sRGB** color; `A` = **linear** cutout alpha / `1.0` | Default `false`: sRGB-linearized (+ Castaño cutout coverage); `true`: direct UNORM |
| **`gltf-pbr` `normal`, `metallicRoughness`, `height`, `thickness`, `anisotropy`** | `bc7-rgba-unorm` / `bc5-rg-unorm` / `astc-4x4-unorm` / `rgba8unorm` | Strictly **linear** (`metallicRoughness`: `R=AO, G=Roughness, B=Metallic`) | Always `linear` |
| **`detail-hybrid` `normalTex` + `scalarTex`** | `bc5`/`rg8`/`rg16` + `bc7`/`astc`/`rgba8` | Strictly **linear** (`normalTex`: `Nx, Ny`; `scalarTex`: `R=ToksvigRough, G=PoreAO, B=Height, A=MicroLuma`) | Set `linearAlbedoMips: true` for `0.500`-neutral skin/textile packs |
| **`detail-compact-1tex` `compactTex`** | `bc7-rgba-unorm` / `astc-4x4-unorm` / `rgba8unorm` | Strictly **linear** (`R=Nx, G=Ny, B=ToksvigRoughness, A=Height|PoreAO`) | Always `linear` |

### 4. Opt-In Close-Up Procedural Micro-Detail (`synth-6k/micro-detail`, Zero VRAM)

```js
import { getMicroDetailWgsl, inferMicroDetailParams, packMicroDetailUniform } from 'synth-6k/micro-detail';

// 1. Prepend the single-source Slang-compiled WGSL library to your PBR fragment shader
const shaderCode = `${getMicroDetailWgsl()}\n${myPbrFragmentWgsl}`;

// 2. Pack the 32-byte material record (AUTO returns GLAZE if meanRough < 0.25 else GRANULAR; FIBROUS is explicit)
const microParams = inferMicroDetailParams(decoded); // or { mode: 'fibrous', anisoRatio: 4, anisoAngleRad: Math.PI / 2 }
const microUniform = packMicroDetailUniform(microParams); // Float32Array(8) -> upload to uniform buffer
// Inside WGSL: call s6k_micro_detail_footprint() in uniform control flow, then inside `if (fp.w > 0.0 && surfaceMask > 0.0)`
// sample 4 +/-1-texel mip-0 neighbors -> s6k_micro_detail_edge_mask() -> s6k_micro_detail_apply(..., normalYSign)
// (`normalYSign = +1.0` for +dP/dv Studio/Synth-6K tangent space; `-1.0` ONLY if base normal Y was already flipped).
```

**Hardware GPU Cost (`1920×1080`, RTX 3060 Dawn WebGPU `timestamp-query`, [`evidence/benchmark-v66-micro-detail-gpu.json`](evidence/benchmark-v66-micro-detail-gpu.json)):**

| Coverage Scenario (`1920×1080`, `bc7-rgba-unorm`, `TRIALS=21`) | Amortized `K=16` Median *(p95)* | Paired `Δms` vs. Compiled-Out | Single-Draw `K=1` Median *(Paired `Δms`)* |
|---|---:|---:|---:|
| **Compiled-Out Baseline** *(no micro-detail linked)* | `0.074 ms` (`0.086`) | `—` | `0.066 ms` (`—`) |
| **Enabled, Inactive** *(`M = 2× <= 4×`, fast-exit `gate = 0`)* | `0.098 ms` (`0.127`) | **`+0.025 ms`** | `0.131 ms` (`+0.066 ms`) |
| **Mixed `~50%` Active** *(50% `M=32× GRANULAR` / 50% `M=2×`)* | `0.385 ms` (`0.406`) | **`+0.307 ms`** | `0.393 ms` (`+0.262 ms`) |
| **100% Fullscreen Active — `FIBROUS` (`r=4`) / `GLAZE`** *(`M=32×`)* | `0.496 ms` (`0.524`) | **`+0.422 ms`** | `0.524 ms` (`+0.393–0.459 ms`) |
| **100% Fullscreen Active — `GRANULAR`** *(`M=32×`, 4-tap edge + band-0 anchor)* | `0.655 ms` (`0.700`) | **`+0.569 ms`** | `0.655 ms` (`+0.590 ms`) |

---

## Detailed Benchmarks

### True-4K (`4096²`) Evaluation & Trade-Offs

Multi-resolution verification (`tools/verify-s6k-v6.mjs` -> [`evidence/verification-v6.json`](evidence/verification-v6.json)) and Lane F2 True-4K R&D ([`evidence/f2-4k-grid-sweep.json`](evidence/f2-4k-grid-sweep.json)) evaluated every tier at **`1024²`, `2048²`, and `4096²`** directly against the 4K scan and against a `1024²` copy of the scan upscaled to `4096²`:

1. **Standard `presets/ntc/` (`~523 KiB`, `G1=304²..624²`, trained at `1024²`) is a 1K-targeted tier:** At `4096²` (RGBA8), median PSNR is `29.08 dB` vs. `29.21 dB` 1K-bilinear (`3/11` beat 1K-bilinear, `0/11` beat 1K-bicubic).
2. **Sharp-4K (`presets/ntc-4k/*.s6k`: `G1=1536² Q2/Q3` + `HAS_FINE_NCA` `H=32`, RTX 3060 Dawn WebGPU `0 B` leak; [`evidence/v64-sharp-4k-hero.json`](evidence/v64-sharp-4k-hero.json)) beats 1K-bicubic on 4/4 hero materials while lifting median 4K Fine Contrast Ratio (`FC`) from `0.365×` (`v6.2`) to `0.933×` (`0.899×` off-center 4-quadrant mean) and cutting median uncalibrated VGG-19 cosine from `0.208` to `0.172`:**

| Material (`4096²` Post-BC7 / RGBA8) | 1K-Bicubic | `v6.2.0` `ntc-4k` (BC7) | **`v6.4` Sharp-4K `presets/ntc-4k/` (BC7 / RGBA8)** | 4K `FC` *(Off-4)* & VGG-19 Cos | Size *(vs 42.67 MiB 4K BC7)* |
|---|---:|---:|---:|---:|---:|
| **`ornate_mosaic`** (`1536² Q3 + H32`) | `26.08 dB` | `36.43 dB` (`1.37°`, `FC 0.880×`, VGG `.0247`) | **`37.97` / `38.16 dB`** (**`+11.89 dB`**, **`1.15°`**) | **`0.983×`** (`0.982×`), **`.0203`** | `3.63 MiB` (**`11.77×`**) |
| **`pebbles`** (`1536² Q2 + H32`)* | `31.32 dB` | `33.26 dB` (`4.55°`, `FC 0.252×`, VGG `.2490`) | **`32.00` / `31.99 dB`** (**`+0.68 dB`**, `5.12°`) | **`0.892×`** (`0.876×`), **`.2351`** | `3.78 MiB` (**`11.27×`**) |
| **`red_brick`** (`1536² Q2 + H32`) | `27.16 dB` | `29.05 dB` (`7.21°`, `FC 0.344×`, VGG `.2305`) | **`29.39` / `29.43 dB`** (**`+2.23 dB`**, **`7.03°`**) | **`0.975×`** (`0.921×`), **`.1726`** | `4.28 MiB` (**`9.97×`**) |
| **`danger_sign`** (`1536² Q2 + H32`) | `25.79 dB` | `28.48 dB` (`10.44°`, `FC 0.386×`, VGG `.1863`) | **`28.77` / `28.70 dB`** (**`+2.98 dB`**, **`9.85°`**) | **`0.728×`** (`0.857×`), **`.1724`** | `4.26 MiB` (**`10.02×`**) |
| **Hero Median (4 Mats, `15.95 MiB` total)** | `26.62 dB` | `31.16 dB` (`FC 0.365×`, VGG `.2084`) | **`30.70 dB` BC7** (**`+2.60 dB`** vs 1K-bic, `6.08°`) | **`0.933×`** (`0.899×`), **`.172`** | `4.02 MiB` (**`10.6×`**) |

> *Honest Hero Trade-Off & `v6.4.1` Parity:* \*On `pebbles`, `v6.4` trades `-1.26 dB` pixel-MSE PSNR (`33.26 -> 32.00 dB`) and `+0.57°` normal error vs. `v6.2` (`1280² Q3`) to raise 4K Fine Contrast **`3.54×`** (`0.252× -> 0.892×`) and improve VGG-19 cosine (`0.2490 -> 0.2351`), while still beating 1K-bicubic (`+0.68 dB`). As of `v6.4.1`, **all `4/4` hero presets (including `borderMode=clamp` `danger_sign`) achieve `0` differing bytes across 100% of all `4096×4096` pixels (including outer 16px rim)** between Mode-Q tiled and monolithic RGBA8/BC7 bakes (`test/visual-regression-4k.test.mjs`).

### Unseen 10-Material 4K CC0 Holdout Benchmark (`v6.4` Sharp-4K & `v6.2` 1K Codecs)

Evaluated with **zero overlap** against `datasets/pbr-bench/manifest.json` on **10 brand-new 4K Poly Haven CC0-1.0 scans** ([`datasets/pbr-unseen-4k/manifest.json`](datasets/pbr-unseen-4k/manifest.json): `patterned_tile`, `weathered_wood`, `pine_bark`, `woven_carpet`, `rusted_metal`, `cracked_asphalt`, `grained_leather`, `forest_floor`, `rough_stucco`, `fine_gravel`; `0 B` GPU leak):

- **`v6.4` Sharp-4K (`ntc-4k`, [`evidence/benchmark-v64-unseen-10-4k.json`](evidence/benchmark-v64-unseen-10-4k.json), `43.35 MiB` total / `4.33 MiB` med, `4.18–4.49 MiB`, `9.5×–10.2×` smaller than `42.67 MiB` 4K mipped BC7):**
  - **Sharpness Jump (`FC` `0.26× -> 0.923×`):** Median 4K Fine Contrast Ratio leaps from **`0.256×` BC7 (`0.248×` RGBA8) in `v6.2`** to **`0.923×`** (`0.909×` off-center 4-quadrant mean — confirming zero center-crop bias), with `0/255` Mode-Q tile seam error on **`10/10`** scans.
  - **4K Fidelity (`10/10` vs 1K-bilinear, `9/10` vs 1K-bicubic):** Median post-BC7 PSNR climbs to **`31.95 dB`** (`31.96 dB` RGBA8, **`+1.49 dB`** med vs 1K-bicubic, up to **`+5.36 dB`** BC7 on `woven_carpet`), with `4.25°` med normal error, `0.012` roughness MAE, `0.957` MS-SSIM, and `0.221` uncalibrated VGG-19 cosine.
  - **Honest `rough_stucco` Trade-Off:** Only ultra-smooth `rough_stucco` (`42.58 dB` BC7 / `42.66 dB` RGBA8 vs. `42.92 dB` 1K-bicubic, `-0.34 dB` BC7; beats `42.53 dB` 1K-bilinear by `+0.05 dB`; `FC 0.996×`, VGG-19 cosine `0.1307`) trails 1K-bicubic (`Q2` beat `Q3`'s `41.36 dB / 0.2110`). See [BENCHMARK_REPORT.md Section 8](BENCHMARK_REPORT.md#8-v640-sharp-4k-hero--10-material-unseen-4k-results) for all 10 rows.

| Codec (`1024²` Post-BC7, 10 Unseen Scans — [`benchmark-v62-unseen-10.json`](evidence/benchmark-v62-unseen-10.json)) | Total (10 Mats) | Med / Mean Size | Albedo PSNR ↑ *(Med / Mean)* | Normal Err ↓ *(Med / Mean)* | Roughness MAE ↓ *(Med / Mean)* | MS-SSIM ↑ *(Med / Mean)* | Uncalibrated VGG-19 Cos ↓ *(Med / Mean)* |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Synth-6K `Blueprint`** | `1.35 MiB` | `138.2` / `138.4 KiB` | `29.93` / `30.55 dB` | **`4.89°`** / **`6.65°`** | **`0.0083`** / **`0.0092`** | `0.9238` / `0.9172` | `0.1697` / `0.1585` |
| **AVIF** *(BP bytes, post-BC7)* | `1.27 MiB` | `130.2` / `130.5 KiB` | `31.64` / `31.81 dB` | `5.17°` / `7.13°` | `0.0099` / `0.0108` | `0.9481` / `0.9524` | `0.1098` / `0.1069` |
| **KTX2 ETC1S `q=160`** | `5.15 MiB` | `534.1` / `526.9 KiB` | `31.92` / `32.35 dB` | `4.87°` / `6.45°` | `0.0184` / `0.0197` | `0.9564` / `0.9542` | `0.0820` / `0.0943` |
| **Synth-6K `NTC` (`1K`)** | `9.17 MiB` | `1,112.4` / `938.8 KiB` | `34.69` / `34.41 dB` | **`2.73°`** / **`3.52°`** | **`0.0066`** / **`0.0069`** | `0.9827` / `0.9836` | `0.0303` / `0.0281` |
| **AVIF** *(NTC bytes, post-BC7)* | `8.96 MiB` | `1,066.1` / `917.6 KiB` | **`39.86`** / **`39.53 dB`** | `3.37°` / `4.45°` | `0.0073` / `0.0083` | **`0.9942`** / **`0.9934`** | **`0.0157`** / **`0.0159`** |
| **AVIF** *(fixed `q=80`, post-BC7)* | `7.49 MiB` | `718.0` / `767.5 KiB` | `38.48` / `38.37 dB` | `3.68°` / `4.56°` | `0.0075` / `0.0086` | `0.9924` / `0.9922` | `0.0163` / `0.0191` |
| **KTX2 UASTC+Zstd** | `27.48 MiB` | `2,832.6` / `2,813.6 KiB` | **`40.03`** / **`40.42 dB`** | **`1.90°`** / **`2.65°`** | `0.0072` / **`0.0067`** | **`0.9948`** / **`0.9945`** | **`0.0091`** / **`0.0141`** |

- **Unseen `optimiseMaterials()` Validation @ `ETC1S q=160` `5.15 MiB` (`5,395,505 B`) Budget:**
  - `colour` (`4.94 MiB`, `5 NTC + 5 BP`): **`32.71 dB`** (`+0.36 dB`), **`5.26°`** (`-1.19°`), **`0.0085`** Rgh (`2.31×` better), `0.1015` VGG-19 Cos — beats ETC1S on PSNR, Normals & Roughness at `-4.0%` bytes.
  - `balanced` (`4.99 MiB`, `4 NTC + 6 BP`): `32.13 dB` (`-0.22 dB`), **`4.46°`** (`-1.99°`), **`0.0075`** Rgh (`2.61×` better), **`0.9576`** SSIM, **`0.0830`** VGG-19 Cos — beats ETC1S on 4/5 means at `-3.1%` bytes.
  - `normals` (`4.96 MiB`, `4 NTC + 6 BP`): `31.98 dB` (`-0.37 dB`), **`4.29°`** (`-2.16°`), **`0.0081`** Rgh.

### Head-to-Head Benchmark: Synth-6K vs. AVIF vs. KTX2 / Basis Universal (`1024²` Post-BC7)

Measured deterministically across all **11 v6.0 benchmark materials** at **`1024×1024`** after hardware BC7 compression (`tools/bench-vs-codecs.mjs` -> [`evidence/benchmark-vs-codecs.json`](evidence/benchmark-vs-codecs.json)). AVIF (`Pillow 13` native `libavif`, `speed=6`) and KTX2 (`Basis Universal v1.16.4`, `-ktx2 -mipmap`, Zstd lvl 9) encode standard glTF 2.0 multi-map sets (`3–4` maps; Height is **not** charged to AVIF/KTX2). See [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md) for per-material tables and AVIF raw-RGBA8 metrics.

| Codec / Operating Point (`1024²` Post-BC7) | Total (11 Mats) | Median / Mean Size | Resident BC7 VRAM | Albedo PSNR ↑ *(Med / Mean)* | Normal Err ↓ *(Med / Mean)* | Roughness MAE ↓ *(Med / Mean)* | Wang MS-SSIM ↑ *(Med / Mean)* | Uncalibrated VGG-19 Cos ↓ *(Med / Mean)* |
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
All-NTC uses **`53.1%` more total bytes** than all-`ETC1S q=160` (`8.19` vs. `5.35 MiB`, `+2.84 MiB`) because 4 heavy `> 1 MiB` textures (`danger_sign`, `red_brick`, `molten_lava`, `pebbles`) account for `5.01 MiB` alone. Exact `optimiseMaterials()` (`synth-6k/planner`) adaptive Blueprint + NTC packs inside the **exact same `<= 5.35 MiB` (`5,613,472 B`) total budget** still beat `KTX2 ETC1S q=160` on BOTH mean PSNR and mean normal error (and all 5 mean metrics in the balanced & PSNR-priority packs):

| Matched-Budget 11-Material Pack (`1024²` Post-BC7) | Total Size | Mean PSNR ↑ | Mean Normal Err ↓ | Mean Roughness ↓ | Mean MS-SSIM ↑ | Mean VGG-19 Cos ↓ | Tier Split (`NTC` / `BP`) |
|---|---:|---:|---:|---:|---:|---:|---|
| **KTX2 ETC1S `q=160`** *(baseline)* | `5.35 MiB` | `31.73 dB` | `5.81°` | `0.0188` | `0.9599` | `0.0535` | `11 ETC1S` (`4.00 MiB` BC7 VRAM) |
| **Synth-6K Adaptive — Prioritize Color PSNR** | **`5.33 MiB`** | **`33.92 dB`** (`+2.19`) | **`4.24°`** (`-27.0%`) | **`0.0120`** | **`0.9697`** | **`0.0527`** | `8 NTC + 3 BP` *(BP: `tartan_plaid`, `molten_lava`, `red_brick`)* |
| **Synth-6K Adaptive — Balanced (5-metric optimal)** | **`5.26 MiB`** | **`33.52 dB`** (`+1.79`) | **`3.80°`** (`-34.6%`) | **`0.0120`** | **`0.9734`** | **`0.0510`** | `7 NTC + 4 BP` *(BP: `ornate_mosaic`, `molten_lava`, `metal_plate`, `danger_sign`)* |
| **Synth-6K Adaptive — Prioritize Normal Error** | **`5.33 MiB`** | **`32.79 dB`** (`+1.06`) | **`3.69°`** (`-36.5%`) | **`0.0140`** | **`0.9698`** | `0.0668` | `5 NTC + 6 BP` *(NTC: `tartan_plaid`, `molten_lava`, `red_brick`, `metal_plate`, `pebbles`)* |

---

## Native Vulkan 1.2+ & DirectX 12 C11 / C++20 SDK (`v7.1.5`)

Synth-6K `v7.1.5` compiles the exact same single-source Slang compute shaders into embedded **SPIR-V (`vulkan1.2`)** and **signed DXIL (`cs_6_0 -O2`)** behind a zero-dependency C11 ABI (`native/include/synth6k/`) and shared two-stage CPU Bake Planner (`libsynth6k_planner`), supporting both **standalone synchronous baking** and **zero-stall engine command-buffer injection** (`0` `SetDescriptorHeaps`, `0` GPU waits, `0` hard `vulkan-1` link, compute-only queue support, 3-phase preflight-before-recording failure isolation, `0 B` post-dispose live VRAM, unified DX12/VK `transientPeakBytes` vs. `totalPeakBytes` VRAM accounting, additive per-slot `colorSpace`/`sampleAsSrgb`/`channels`/`mipFilterSpace` JSON metadata, opt-in `--bc7-color-alpha`, `S6K_ERR_TIMEOUT` + opt-in DRED/`VK_EXT_device_fault` diagnostics, UMD driver identity & `--adapter` selection, plus fast `RAW`/`LZ4` & multi-threaded `s6k_decode_parallel()` and optional `"MESO"` dual-scale tiles):

### Build, Install & Consume via CMake (`find_package(Synth6K 7.1 REQUIRED)`)

```bash
# Configure & build native SDK (auto-enables Vulkan on Linux/Windows and DirectX 12 on Windows)
cmake -S native -B native/build -DCMAKE_BUILD_TYPE=Release
cmake --build native/build --config Release --parallel

# Export codec corpus + live Dawn Stage-A planner traces, then run native CTest suites
node tools/export-native-codec-fixtures.mjs
node tools/export-js-bake-traces.mjs --out-dir native/build/traces
ctest --test-dir native/build -C Release --output-on-failure
./native/build/Release/test_planner native/build/traces . --require-traces

# Install and consume from any external C11 / C++20 CMake project
cmake --install native/build --config Release --prefix native/out/install
# In consumer CMakeLists.txt:
#   find_package(Synth6K 7.1 REQUIRED)
#   target_link_libraries(my_app PRIVATE Synth6K::core Synth6K::planner Synth6K::vk) # or Synth6K::dx12
```

### Standalone CLI (`s6k-bake-native`) & 3-Way Cross-API Verification

```bash
# Bake any .s6k preset natively on Vulkan 1.2+ or DirectX 12 (with Validation / Debug Layer enabled)
./native/build/s6k-bake-native --backend vk --preset presets/skin/skin_fine_young.s6k \
  --out-dir ./out-vk --size 1024 --profile detail-hybrid --compression auto \
  --normal-range 0.45 --linear-albedo-mips --validate --json-out ./out-vk/report.json

# Run the full 38-case per-backend 3-way hardware parity suite (Vulkan + DX12 vs. live Dawn WebGPU)
node tools/verify-native-parity.mjs --backend both --suite full --out evidence/benchmark-v70-native-parity.json
```

**Measured 3-Way Hardware Parity (`RTX 3060`, strict slot/mip inventory, `tools/verify-native-parity.mjs` -> [`evidence/benchmark-v70-native-parity.json`](evidence/benchmark-v70-native-parity.json)):**

| Native Backend (`v7.1.3`) | Parity Cases Passed | Validation / Debug Errors | Post-Dispose VRAM | Median Bake Time *(Midpoint)* | Uncomp `<= 1 LSB` Frac | Max BC5 Angular Mean | Min BC7 Decoded PSNR | Max Mip Neutrality Drift *(Skin / Textile)* |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Vulkan 1.2+ (`Synth6K::vk`, 29 PSOs)** | **`38 / 38`** | **`0`** | **`0 B`** | `21.07 ms` | **`100.0000%`** | **`0.0001°`** *(limit `<= 0.05°`)* | **`61.12 dB`** *(limit `>= 48 dB`)* | **`0.00196`** / **`0.00245`** |
| **DirectX 12 (`Synth6K::dx12`, 35 PSOs)** | **`38 / 38`** | **`0`** | **`0 B`** | `21.71 ms` | **`100.0000%`** | **`0.0001°`** *(limit `<= 0.05°`)* | **`57.67 dB`** *(limit `>= 48 dB`)* | **`0.00196`** / **`0.00245`** |

> Both native backends also pass **`0`-byte `4096²` Mode-Q tiled-vs-monolithic seam parity** (`0 / 134,217,728` differing bytes on `danger_sign.s6k`), **`0.415 pp` (`0.00415`) absolute cutout coverage drift (`0.0000` 3-way diff, `parity-and-fidelity`) on Blueprint `chainlink_fence` `512²` glTF BC7** (separate from **NTC `chainlink_fence` `512²`** `0.2846 pp` RGBA8 / `0.2792 pp` BC7 in `golden_v71.json`), **`151/151` `memcmp == 0` C11 codec parity (incl. SSE4.2 CRC32C, `RAW`/`LZ4`/`s6k_decode_parallel()`/`MESO`) + `4,031/4,031` fuzz parity + `golden_v71.json`**, **`26/26` (`2,649` ops, `--require-traces`) planner parity**, and **independent pure-CPU Khronos Spec C.2 raw ASTC 4×4 validation (`0` invalid blocks)** even on desktop GPUs without hardware sampled ASTC. *(Evidence generated on clean committed revision `ae1ee93` with `dirty: false` and `cliSha256: c5dd04cb230b...`.)*

---

## Single-Source Slang Shaders (`shaders/s6k/*.slang`)

All **50** production compute kernels across **21** WGSL modules (`0` inline WGSL remaining in `src/s6k-baker.js` — `29` Phase-1 kernels embedded into `libsynth6k_vk` & `libsynth6k_dx12`, `19` legacy `CORE`-only deferred to `v7.1`, `2` diagnostics) plus the **2** standalone micro-detail test entry points (`cs_micro_detail_test` & `fs_micro_detail_test` generating `src/s6k-micro-detail-wgsl.js`, **52** total) compile via pinned **`slangc 2026.24.2`** + signed Vulkan SDK **`dxc 1.9.0.5512 -O2`** (`npm run compile-shaders`) with `-line-directive-mode none`, `0` host paths, `0` `Float16`/`Int16` capabilities in Phase-1 SPIR-V, independent SPIR-V/HLSL ABI reflection (`native/generated/s6k_shader_abi.h`), and byte-exact CI drift verification (`node tools/check-shader-freshness.mjs --rebuild`):

| Target | Output Directory | Build Validation | Tested Runtime Status |
|---|---|---|---|
| **WGSL** | `build/shaders/wgsl/*.wgsl` + `src/compiled-wgsl.js` + `src/s6k-micro-detail-wgsl.js` | Dawn / Chromium WebGPU + CI `slangc 2026.24.2` `--rebuild` byte parity + `test/wgsl-portability.test.mjs` | **Verified (`v7.1.5`)** (Safari 26.4/27.0 WebKit, Firefox 162 Naga, Chrome 152/159 Dawn across Apple M-series/A18 Pro, Adreno 8xx, Mali Valhall, RTX 3060, & Lavapipe CI) |
| **SPIR-V (`vulkan1.2`)** | `build/shaders/spirv/*.spv` (**50** prod + **2** test; **29** embedded in `Synth6K::vk`) | `spirv-val --target-env vulkan1.2` (`0` errors) + ABI reflection | **Verified (`v7.1.5`)** (`libsynth6k_vk` on RTX 3060 + Linux Mesa Lavapipe CI, `0` validation errors) |
| **HLSL 6.0 / DXIL** | `build/shaders/hlsl/*.hlsl` + `dxil/*.dxil` (**50** `cs_6_0 -O2` + **2** test; **29** embedded in `Synth6K::dx12` / **35** PSOs) | Signed `dxc 1.9.0.5512 -O2` (`0` errors) + ABI reflection | **Verified (`v7.1.5`)** (`libsynth6k_dx12` on RTX 3060 + Windows Microsoft WARP CI, `0` Debug Layer errors) |
| **GLSL 450** | `build/shaders/glsl/*.glsl` (**50** prod + **2** test) | `slangc` (`0` errors) | Build-validated shader artifact |

---

## Repository Layout & Documentation

- **[`docs/FORMAT.md`](docs/FORMAT.md)** — Complete third-party-implementable `"S6K2"` binary format specification (64-byte header, Castagnoli CRC32C check vector, FourCC directory, Codecs `0..4`, `CORE`/`NCAP`/`NTCB` layouts, quantization math, `S6K_CODEC_LIMITS`)
- **[`BENCHMARK_REPORT.md`](BENCHMARK_REPORT.md)** — Full 11-material `1K/2K/4K` multi-resolution audit, head-to-head 1K & native-4K AVIF/KTX2 tables (wins + losses), F2 True-4K Pareto sweep, ASTC 4×4 verification, and 34-material Tier 1 suitability & provenance tables
- **[`CHANGELOG.md`](CHANGELOG.md)** · **[`CONTRIBUTING.md`](CONTRIBUTING.md)** · **[`SECURITY.md`](SECURITY.md)**
- `native/` — Zero-dependency C11/C++20 Native SDK (`include/synth6k/*.h`, `generated/s6k_shader_abi.h`, `src/core/`, `src/planner/`, `src/vk/`, `src/dx12/`, `tools/s6k_bake_native.c`, `cmake/`, `tests/`, `CMakeLists.txt` exporting `Synth6K::core`, `Synth6K::planner`, `Synth6K::vk`, `Synth6K::dx12`)
- `src/` & `types/` — Zero-dependency WebGPU SDK (`gelatin-synth6k.js`, `s6k-baker.js`, `s6k-codec.js`, `s6k-micro-detail.js`, `s6k-micro-detail-wgsl.js`, `s6k-worker-decode.js`, `s6k-pack-planner.js`, `s6k-schema.js`, `s6k-virtual-cache.js`, `s6k-ledger.js`) with exact per-entry TypeScript `.d.ts` declarations (`0` `node:*` imports in browser bundles)
- `shaders/s6k/*.slang` & `build/shaders/` — **50** production compute + **2** micro-detail test Slang entries compiled with pinned `slangc 2026.24.2` + signed `dxc 1.9.0.5512 -O2` to WGSL (+ `src/s6k-micro-detail-wgsl.js`), SPIR-V (`vulkan1.2`), GLSL 450, and HLSL/DXIL (`cs_6_0`/`ps_6_0`)
- `datasets/pbr-bench/manifest.json` & `datasets/pbr-unseen-4k/manifest.json` — 100% public CC0-1.0 provenance (`41` bench + `10` unseen 4K materials with direct HTTPS URLs + SHA-256 + Tier 1 suitability ratings)
- `test/fixtures/cc0-crops/` — Committed `132.1 KiB` CC0-1.0 `64×64` 1:1 native-4K reference crops powering `test/visual-regression-4k.test.mjs`
- `presets/` — Packed `.s6k` presets (`classic/`, `ultra/`, `blueprint/`, `ntc/`, `ntc-4k/`, `skin/`, `textiles/`, `uw-v6/`)
- `viewer/` & `.github/workflows/pages.yml` — Zero-dependency WebGPU Material Studio (`index.html`, static `presets-manifest.json`, hardened `serve.mjs`), 11-check multi-device hardware probe (`probe.html`), and automated GitHub Pages deployment workflow (all 8 tiers incl. `skin` & `textiles`)
- `tools/` — Custom PBR importer (`s6k-import-material.mjs`), adaptive pack optimizer (`s6k-optimize-pack.mjs`), shader compiler & CI freshness guard (`compile-portable-shaders.mjs`, `check-shader-freshness.mjs`), multi-device WebGPU probe runner (`browserstack/run-matrix.mjs`), MIT procedural micro-skin & textile generators (`s6k-gen-skin.py`, `s6k-gen-textiles.py`), micro-preset Gates 1–6 verifier & grazing renderer (`verify-micro-presets.mjs`, `render-pilot-comparison.mjs`), fetcher (`fetch-pbr-bench.py`), trainers (`s6k-train-ntc.py`, `s6k-train-nca.py`), multi-res & native-4K verifiers (`verify-s6k-v6.mjs`, `bench-vs-codecs.mjs`, `bench-v62-unseen.mjs`, `bench-native-4k-codecs.mjs`)

---

## License

Released under the [MIT License](LICENSE). All **41** benchmark training scans (`125` source files) and **10** unseen holdout scans are public-domain **CC0-1.0** photogrammetry assets from [Poly Haven](https://polyhaven.com) and [AmbientCG](https://ambientcg.com), verified by direct URL and SHA-256 in [`datasets/pbr-bench/manifest.json`](datasets/pbr-bench/manifest.json) and [`datasets/pbr-unseen-4k/manifest.json`](datasets/pbr-unseen-4k/manifest.json).
