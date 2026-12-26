# Synth-6K v6.0

**Unified 3-Tier Near-1:1 Photographic 12-Channel PBR Synthesis & Neural Texture Compression Engine (WebGPU / Slang / Gelatin v19-Ready)**

[![Synth-6K v6.0 vs Real 4K CC0 Textures — Click for Full 1080p 60 FPS Video](evidence/synth6k-vs-real-4k-zoom-preview.webp)](https://github.com/IanCadle/synth-6k/releases/download/v6.0.0/synth6k-vs-real-4k-zoom.mp4)

> **Click the preview above (or [download the full 1080p 60 FPS MP4](https://github.com/IanCadle/synth-6k/releases/download/v6.0.0/synth6k-vs-real-4k-zoom.mp4))** to watch 5 real 4K CC0 PBR materials (`danger_sign`, `ornate_mosaic`, `tartan_plaid`, `molten_lava`, `chainlink_fence`) side-by-side — **Real 4K CC0 Source (`24–78 MB`)** vs. **Synth-6K v6.0 Hardware BC7 (`395 KiB – 1.45 MiB`)** — zooming from `1.0×` full texture to `4.4×` 1:1 macro detail.

---

## Why Synth-6K? Performance & Compression Benefits

Traditional 4K PBR texture sets weigh **`30–80 MB` per material** on disk/network and force a painful trade-off between huge downloads, blurry low-res fallbacks, or proprietary vendor-locked SDKs. **Synth-6K v6.0** solves this with a single zero-dependency WebGPU/Slang runtime:

- **43× to 8,000× Smaller Downloads & Disk Footprint:** Pick the exact tier each surface needs inside one `.s6k` container — **`5–11 KiB`** infinite non-repeating terrain (`34` 4K scans = `1.28 GB -> 176.5 KiB`, `7,061×` cut), **`~126 KiB`** 1:1 architectural Blueprint (`348×` cut), or **`~523 KiB`** pixel-exact Hero NTC (`43×–91×` smaller than 4K scans, `12.8×–55×` smaller than 4K BC7).
- **`0.00 ms / Frame` In-Game Runtime Overhead:** Synth-6K does **not** run a neural network every frame. It decodes **once at load time** directly into native hardware **BC7 (`bc7-rgba-unorm`)** textures with full mip chains — during gameplay, the GPU samples standard hardware BC7 textures at full native speed.
- **Fast One-Time Load-Time GPU Baking (`~20 ms` / material):** Pure-JS `rANS32` decode (`5–15 ms`) + RTX 3060 GPU BC7 bake (`19.5 ms` at `1024²`, `66–88 ms` at `2048²`, `254 ms` at `4096²` Mode-Q). Baking **all 18 4K-trained Ultra Water PBR materials (42 `1024²` BC7 layers)** takes **`768 ms` total** once at startup — far faster than downloading megabytes of textures over the web.
- **Proven Faster FPS & Lower VRAM in a Real WebGPU Game:** Upgrading **Gelatin Ultra Water** from `512²` RGBA8 plates (`31.35 MiB` HTML) to **42 layers of `1024²` BC7 Synth-6K v6.0** (`14.43 MiB` HTML, **`2.17×` smaller** with **`4×` higher texture resolution**) boosted performance to **`184.25 FPS` harmonic / `208.43 FPS` arithmetic** (`+12.1 FPS` / `+6.16%` faster than untouched baseline at 1080p 4× MSAA), while cutting VRAM to **`508.47 MiB` desktop / `209.49 MiB` mobile** (`0 B` leak).
- **12 Physical PBR Channels & Zero Vendor Lock-In:** Albedo, Roughness, Normals (Toksvig AA), Horizon AO, Height, Metallic, Thickness, Cutout Opacity (GPU Castaño BC7 mips), HDR Emissive (`0.000000` cold-crust leak), and Double-Angle Anisotropy (`0` BC7 collapse blocks) — powered by **38 single-source Slang compute kernels** compiled across **WGSL (WebGPU), SPIR-V (Vulkan/Godot), GLSL 450, and HLSL CS 6.0 (DX12/Unity)** with **zero runtime ML frameworks, zero WASM, and zero Tensor Core extensions**.

---

## Architecture: 3 Unified Tiers in One `.s6k` Container

Synth-6K v6.0 unifies **infinite noise-seeded 5 KiB neural PBR synthesis** and **near-1:1 photographic RTX-NTC-style neural texture compression** inside one single `.s6k` binary container (`"S6K2"`), one physical 12-channel PBR pipeline, and one zero-dependency, browser-safe WebGPU/Slang runtime — with **100% backward compatibility** across v2–v5 presets:

- **Tier 1 — Infinite Noise-Seeded NCA (`classic <= 6 KiB`, `ultra <= 16 KiB`):** Compresses 34 real 4K CC0 PBR scans (`1.28 GB`) into `176.5 KiB` (**`7,061×`** cut), supports `<= 10 s` fast encoding (`--mode fast`), and synthesizes infinite non-repeating surfaces with **0.0 ms overhead** from lazy v6 shader compilation.
- **Tier 2 — `v6 Blueprint` (`<= 160 KiB`, median `126.2 KiB`, `348×` cut vs 4K scans):** Continuous full-resolution multi-resolution NTC-MLP (`4`-offset sub-texel bilinear `G1` + `G0` + quadrature triangle-wave PE -> `56->64->64->16` `HGELU`) fused with a 2-octave high-pass orthogonal `sigmoid(g3.w)`-gated residual fine NCA (`H=24`), delivering **28.60 dB Albedo PSNR**, **0.9582 MS-SSIM**, **`5.80°` Normal error**, **`4.97 ms` pure-JS `rANS32` decode**, **`26.56 ms` RTX 3060 1K BC7 bake**, and optional **`detailSeed`** micro-detail anti-repetition with `0` macro edge blur!
- **Tier 3 — `v6 NTC` (`<= 1.5 MiB`, median `522.9 KiB`, `12.8×–55×` smaller than 4K BC7):** Near-1:1 photographic compression straight into Synth-6K's 12-channel physical PBR state (`repeat` for tiling PBR or `clamp` for unique 4K hero signage/typography!), delivering **33.13 dB Albedo PSNR** (up to **`46.91 dB`** on `brushed_steel`, **`43.99 dB`** on `metal_plate`, **`33.62 dB`** / **`0.9925` MS-SSIM** on 4K `danger_sign` typography!), **`0.9913` MS-SSIM**, **`0.0186` VGG-19 LPIPS**, **`3.22°` Normal error**, **`14.65 ms` pure-JS decode**, **`19.54 ms` 1K BC7 bake** (**2.3× faster than Classic!**), and **`254 ms` `4096²` Mode-Q BC7 (`0 px` seam diff)**!
- **Universal 12-Channel Physical PBR (`channelMask`, `0x00..0x3F`):** Jointly encodes Albedo, Roughness, Normals, AO, Height **plus** Metallic (`0x01`), Thickness (`0x02`), Cutout SDF Opacity (`0x04` + exact GPU Castaño BC7 mips), HDR Emissive (`0x08`/`0x10` + `0.000000` cold-crust leak), and Double-Angle Anisotropy (`0x20` + sign-aligned BC7 `0` collapse blocks).
- **Engine-Agnostic Single-Source Slang Core (`shaders/s6k/*.slang`):** **38** compute kernels across 12 modules (including lazy `s6k_ntc_blueprint.slang`, `0` local arrays, `0` spills) compiled and validated with **0 errors** across **WGSL**, **SPIR-V (`spirv-val`)**, **GLSL 450**, and **HLSL (`dxc cs_6_0` & `fxc cs_5_0`)**.

---

## Verified Headline Numbers (11-Material v6.0 Suite + 34-Mat Tier 1, RTX 3060 Dawn WebGPU)

See [BENCHMARK_REPORT.md](BENCHMARK_REPORT.md) and the full [Visual Evidence Gallery](#visual-evidence-synth-6k-vs-real-4k-textures) below.

| Metric | Tier 1 `Classic` (`<= 6 KiB`) | **Tier 2 `Blueprint` (`<= 160 KiB`)** | **Tier 3 `NTC` (`<= 1.5 MiB`)** |
|---|---:|---:|---:|
| Median / Max Preset Size (11 mats) | `5.2` / `5.2 KiB` | **`126.2` / `150.6 KiB`** (`348×` cut) | **`522.9` / `1,489.3 KiB`** (`53.8×` cut) |
| Pure-JS `decodeS6k()` Warm Median | `0.63 ms` | **`4.97 ms`** (`rANS32` + 2D-MED) | **`14.65 ms`** (`rANS32` + 2D-MED) |
| RTX 3060 `1024²` BC7 Bake (Warm Med) | `44.87 ms` | **`26.56 ms`** | **`19.54 ms`** (**2.3× faster than Classic**) |
| RTX 3060 `4096²` Mode-Q BC7 (`42.67 MiB`) | `687.3 ms` (`0 px`) | **`378.0 ms`** (`0 px` seam) | **`254.5 ms`** (`0 px` seam) |
| Post-BC7 1:1 Albedo PSNR (Med, ↑) | — *(unaligned)* | **`28.60 dB`** (up to `41.64 dB`) | **`33.13 dB`** (up to **`46.91 dB`**) |
| Post-BC7 Multi-Light Relit PSNR (Med, ↑) | — *(unaligned)* | **`27.18 dB`** (up to `37.29 dB`) | **`32.09 dB`** (up to **`39.07 dB`**) |
| Post-BC7 Wang 5-Scale MS-SSIM (Med, ↑) | — *(unaligned)* | **`0.9582`** | **`0.9913`** (`danger_sign` **`0.9925`**) |
| Post-BC7 VGG-19 LPIPS (Med, ↓) | — *(unaligned)* | **`0.0832`** | **`0.0186`** (`ornate_mosaic` **`0.0019`**) |
| Post-BC7 Normal Angular Error (Med, ↓) | — *(unaligned)* | **`5.80°`** (`0.34°` marble) | **`3.22°`** (`0.28°` marble, `2.94°` sign) |
| Cutout IoU / Emissive P95 Leak / Aniso ColBlk | — | **`0.9895` / `0.0` / `0`** | **`0.9935` / `0.0` / `0`** |
| Ultra Water Chrome WebGPU (`42L 1K BC7`) | `s6kBake 1,171.7 ms` (v5) | **`768.1 ms` v6 bake (`-44%` vs v4)** | **`184.25 FPS` harm / `208.43` arith / `508.47 MiB`** |
| Slang Kernels (× 4 Targets) / GPU Leak | `38/38` / `0 B` | **`38/38` / `0 B (0 handles)`** | **`38/38` / `0 B (0 handles)`** |

---

## Visual Evidence: Synth-6K vs. Real 4K Textures

All comparisons below are decoded directly from **hardware BC7 (`bc7-rgba-unorm`)** textures baked on an RTX 3060 (Dawn / Chrome WebGPU) against the original CC0-1.0 4K PBR photogrammetry scans. Machine-readable audit JSONs live in [`evidence/`](evidence/): [`verification-v6.json`](evidence/verification-v6.json), [`verification-v5-torture.json`](evidence/verification-v5-torture.json), [`verification-classic.json`](evidence/verification-classic.json), and [`verification-ultra.json`](evidence/verification-ultra.json).

> **1080p 60 FPS Side-by-Side Zoom Video (5 Real 4K CC0 Textures vs. Synth-6K v6.0 Hardware BC7):** [`evidence/synth6k-vs-real-4k-zoom.mp4`](evidence/synth6k-vs-real-4k-zoom.mp4) (`34.1 MB` — `danger_sign`, `ornate_mosaic`, `tartan_plaid`, `molten_lava`, `chainlink_fence`, zooming smoothly from `1.0×` full texture to `4.4×` 1:1 macro!)

### 1. v6.0 11-Material 1:1 Photographic PBR Comparison (Real 4K vs. Classic `5 KiB` vs. Blueprint `<=160 KiB` vs. NTC `<=1.5 MiB`)

![Synth-6K v6.0 11-Material 1:1 Photographic PBR Comparison](evidence/v6-1to1-photographic-comparison.png)

### 2. Native `1:1 2048×2048` Micro-Detail Crops & 4K Hero Typography (`danger_sign`, `65.9 MB -> 1.45 MiB`)

![Synth-6K v6.0 2048px Micro-Detail Crops and 4K Hero Signage](evidence/v6-zoom-2048-and-hero-signage.png)

### 3. Physical PBR Channels: Castaño BC7 Cutout Mips (`0..6`), Dual-Exposure HDR Lava (`0.0` Cold-Crust Leak), Anisotropic Steel GGX & `detailSeed`

![Synth-6K v6.0 Physical Channels and detailSeed](evidence/v6-physical-channels-and-detailseed.png)

### 4. Tier 1 (`5–11 KiB`) Infinite Noise-Seeded Held-Out Benchmark (29 Core Materials + 5 Unseen Torture Scans)

Strictly trained on the left half (`x < W/2`) and scored against the unseen right half (`x >= W/2`):

![Synth-6K 29-Material Classic Contact Sheet](evidence/contact-sheet-classic.png)

![Synth-6K v5.0 Unseen 5-Material Torture Showcase](evidence/v5-torture-showcase.png)

![Synth-6K v5.0 Fast vs Quality Classic vs Ultra](evidence/v5-fast-vs-quality-vs-ultra.png)

- Additional Tier 1 proofs: [`contact-sheet-ultra.png`](evidence/contact-sheet-ultra.png) · [`v4-l7-aux-gltf-proof.png`](evidence/v4-l7-aux-gltf-proof.png) · [`v5-castano-mips-and-aniso.png`](evidence/v5-castano-mips-and-aniso.png) · Living weathering ([`living-basalt_rock.png`](evidence/living-basalt_rock.png), [`living-cobblestone.png`](evidence/living-cobblestone.png), [`living-red_brick.png`](evidence/living-red_brick.png)) · All **76** individual per-material Classic & Ultra comparison boards in [`evidence/boards/`](evidence/boards/).

### 5. Real-World Production Game Proof: Gelatin Ultra Water × Synth-6K v6.0 (`184.25 FPS` Harmonic / `208.43 FPS` Arith, 1080p 4× MSAA)

18 curated 4K CC0 PBR materials (`7` Hero NTC + `11` Blueprint) baked into a 42-layer `1024²` BC7 atlas in **`768.1 ms`** (`508.47 MiB` peak desktop VRAM, `209.49 MiB` mobile VRAM, `3.00%` 100× dry-sand zoom invariance, `14.43 MiB` self-contained HTML vs `31.35 MiB` legacy):

![18-Material Source vs Baked Post-BC7 Texture Sheet](presets/uw-v6/uw-v6-18mat-sheet.png)

![Ultra Water v6.0 Opening Coastline](evidence/showcase/uw-v6-opening.png)

![Ultra Water v6.0 Macro Close-Ups 1/2 — Sand, Pier, Bark, Leaves, Grass](evidence/showcase/uw-v6-zoom-sheet-1-coast-pier-flora.png)

![Ultra Water v6.0 Macro Close-Ups 2/2 — Basalt, Waterfall, Cave, Coral, Props, Jet Ski, Aerial](evidence/showcase/uw-v6-zoom-sheet-2-rock-coral-props-aerial.png)

- 100× Dry Beach Sand Zoom Invariance (`30m -> 0.30m`, `3.00%` spread): [`evidence/showcase/uw-v6-zoom-sheet-3-sand-invariance.png`](evidence/showcase/uw-v6-zoom-sheet-3-sand-invariance.png)

---

## Quick Start (Fresh Clone)

### 1. Zero-Dependency Browser Studio (Try All 3 Tiers Live in Chrome / Edge WebGPU!)

```bash
git clone https://github.com/IanCadle/synth-6k.git
cd synth-6k
npm run viewer
# Open http://127.0.0.1:5179/ in Chrome / Edge 113+
```

Explore `danger_sign`, `ornate_mosaic`, `tartan_plaid`, `molten_lava`, `chainlink_fence`, `brushed_steel`, and all 18 Ultra Water v6.0 materials across **Tier 3 NTC**, **Tier 2 Blueprint**, and **Tier 1 Classic/Ultra** with real-time zoom, 12-channel inspection, and zero-rebake physical weathering.

### 2. Node.js Automated Test Suite (Dawn WebGPU)

```bash
npm i -D webgpu   # Native Dawn WebGPU backend for Node 22+
npm test          # Runs all 6 suites (38 Slang kernels, Tier 1/2/3 BC7, Mode-Q 4K, Gelatin v19, 0-B leak)
```

### 3. Train Your Own 4K PBR Material (Optional Python + CUDA)

```bash
pip install -r requirements.txt

# Download the CC0-1.0 4K benchmark scans referenced in datasets/pbr-bench/manifest.json
npm run fetch-bench

# Encode Tier 2 Blueprint (<= 160 KiB) or Tier 3 NTC (<= 1.5 MiB)
python tools/s6k-train-ntc.py --profile blueprint --only ornate_mosaic --pack-dir presets/blueprint
python tools/s6k-train-ntc.py --profile ntc --only danger_sign --hero-4k --pack-dir presets/ntc
```

---

## Performance Clarification: Load-Time Bake vs. In-Game Runtime

- **Load-time (ONE TIME per material):** Pure-JS `rANS32` decode (`5–15 ms`) + GPU bake directly to hardware **BC7 (`bc7-rgba-unorm`)** (`~19.5 ms` at `1024²`, `~66–88 ms` at `2048²`, `~255 ms` at `4096²` on an RTX 3060). Baking all 18 4K-trained Ultra Water PBR materials into 42 BC7 layers takes **`768 ms` total** once at startup.
- **In-game runtime (EVERY FRAME):** **`0.00 ms / frame` overhead.** Once baked, Synth-6K outputs standard hardware BC7 textures sampled natively by the GPU TMU at full native FPS (`184–208 FPS` in Ultra Water at 1080p 4× MSAA).

---

## Standard `@gelatin/engine` (v1.7 / v1.8 / v19) Usage

### 1. Drop-In 12-Channel glTF 2.0 / Gelatin v19 Material (All 3 Tiers!)

```js
import { createGelatinSynth6k } from 'synth-6k';

// Accepts GPUDevice, { device }, { renderer: { device } }, { gpu: { device } }, or { getDevice() }
// Automatically detects Gelatin's Symbol.for('gelatin.gpuVramLedger') (trackVram: 'auto')
const s6k = createGelatinSynth6k(renderer);

// Works transparently on Tier 1 (Classic/Ultra), Tier 2 (Blueprint), and Tier 3 (NTC / Hero-4K)!
// Lazy-compiles v6 NTC_BLUEPRINT shaders ONLY when baking NTCB presets (0 ms overhead on Tier 1).
const mat = await s6k.bakeGelatinMaterial(presetBytes, {
  size: 1024,          // 512 / 1024 / 2048 / 4096 (automatic Mode-Q 0-px seam tiling!)
  format: 'bc7',       // auto-falls back to 'rgba8' if BC7 unavailable
  includeHeight: true,
  includeAux: true,
  detailSeed: 101,     // Tier 2 Blueprint optional micro-detail anti-repetition seed
  detailStrength: 1.0, // Tier 2 Blueprint fine residual gain (0.0 = pure base NTC-MLP)
});

// Ready to pass straight into Gelatin Material(...):
// - mat.baseColorTexture (A = Castaño mip-preserved cutout alpha when CH_OPACITY is set)
// - mat.normalTexture (+Z reconstructed)
// - mat.metallicRoughnessTexture (R=AO, G=Roughness, B=Metallic)
// - mat.occlusionTexture (shared with ORM -> 0 extra VRAM)
// - mat.emissiveTexture (+ mat.materialProps.emissiveIntensity when CH_EMISSIVE_* is set)
// - mat.anisotropyTexture (+ mat.materialProps.anisotropy when CH_ANISOTROPY is set)
// - mat.thicknessTexture / mat.heightTexture
const material = new Material(mat.materialProps);

s6k.releaseScratch(); // free compute scratch; baked textures stay alive
// later: mat.dispose(); s6k.dispose();
```

### 2. Zero-Stall Mixed-Tier `texture_2d_array` Atlas + In-Pass `Aux` Layer (`bakeAtlasArray`)

```js
import { createGelatinSynth6k, packLiveUniform } from 'synth-6k';

const s6k = createGelatinSynth6k(device, { label: 'scene-s6k' });

// Freely mix Tier 1 Classic, Tier 2 Blueprint, and Tier 3 NTC presets inside one BC7 atlas!
const atlas = await s6k.bakeAtlasArray([
  { preset: sandDryClassicBytes,   albedoRoughLayer: 0, normalAoHeightLayer: 1 },
  { preset: redBrickBlueprintBytes, albedoRoughLayer: 2, normalAoHeightLayer: 3, detailSeed: 42 },
  { preset: dangerSignNtcBytes,    albedoRoughLayer: 4, normalAoHeightLayer: 5, auxChannel: 0 },
], {
  size: 1024,
  format: 'bc7',
  generateMips: true,
  totalLayers: 7,
  auxLayer: 6,
  pipeline: true,
});

s6k.dispose(); // frees all transient scratch (0 B leak); atlas.texture stays alive!
const liveUbo = packLiveUniform({ wetness: 0.85, patina: 0.35, edgeWear: 0.20 });
```

### 3. Standalone 4K Mode-Q Material or 32-Material Virtual Tile Cache

```js
const sign4k = await s6k.bakeMaterial(dangerSignNtcBytes, { size: 4096, mode: 'tiled', format: 'bc7' });
// 42.67 MiB resident VRAM (4.00x cut vs 170.67 MiB RGBA8), ~254 ms on RTX 3060, 0-px seam diff!

const vcache = s6k.createVirtualCache({ maxMaterials: 32, poolSlots: 24 });
await vcache.registerMaterial(0, redBrickBlueprintBytes);
await vcache.ensureQuadrant(0, 1, 2);
```

---

## Engine-Agnostic Portability (Single-Source Slang)

All **38** compute kernels across 12 modules live in `shaders/s6k/*.slang` (`0` GPU extensions, `0` spills) and compile cleanly via `npm run compile-shaders`:

| Target | Output Directory | Verified By | Engine / Runtime |
|---|---|---|---|
| **WGSL** | `build/shaders/wgsl/*.wgsl` + `src/compiled-wgsl.js` | Dawn / Chrome WebGPU | `@gelatin/engine`, Browser WebGPU, Node Dawn |
| **SPIR-V** | `build/shaders/spirv/*.spv` (**38** kernels) | `spirv-val` | Vulkan, Godot 4 `RenderingDevice` (`adapters/godot4/`) |
| **GLSL 450** | `build/shaders/glsl/*.glsl` (**38** kernels, `#[compute]`) | `slangc` | Godot 4 compute shader direct import |
| **HLSL CS 6.0** | `build/shaders/hlsl/*.hlsl` + `dxil/*.dxil` (**38** kernels) | `dxc -T cs_6_0` & `fxc` | DirectX 12, Unity (`adapters/unity/`) |

---

## CLI Commands & Repository Layout

```bash
# Run full automated test suite (38 Slang kernels, Tier 1/2/3 presets, Mode-Q 4K, Gelatin v19, 0-B leak)
npm test

# Recompile & validate all 38 Slang shaders across WGSL, SPIR-V, GLSL 450, and HLSL
npm run compile-shaders

# Train Tier 2 Blueprint (<= 160 KiB) or Tier 3 NTC (<= 1.5 MiB) & pack via pure-JS rANS32
python tools/s6k-train-ntc.py --profile blueprint --only ornate_mosaic --pack-dir presets/blueprint
python tools/s6k-train-ntc.py --profile ntc --only danger_sign --hero-4k --pack-dir presets/ntc

# Train Tier 1 Classic (<= 6 KiB, <= 10 s --mode fast) or Ultra (<= 16 KiB)
python tools/s6k-train-nca.py --suite v5-torture --profile classic --mode fast --pack-dir presets/v5-torture/fast-classic

# Pack any .s6kraw (v5 NCA or v6 NTCB) into .s6k with lossless rANS32/ABAC32 + CRC32C verification
node tools/s6k-pack-nca.mjs --in presets/ntc-raw/ntc/danger_sign.s6kraw --out presets/ntc/danger_sign.s6k --profile ntc

# Run independent v6.0 11-material post-BC7 1:1 Dawn WebGPU verification suite
node --import ./tools/dawn-pacing.mjs tools/verify-s6k-v6.mjs --size 1024

# Run legacy Tier 1 held-out right-half (x >= W/2) verification
npm run verify -- --profile classic --size 1024
```

### Key Paths
- `src/gelatin-synth6k.js` & `types/index.d.ts` — Gelatin v19-ready standard 3-tier SDK (`package.json` `6.0.0`, `0` `node:*` imports)
- `src/s6k-baker.js`, `src/s6k-codec.js`, `src/s6k-schema.js`, `src/s6k-virtual-cache.js`, `src/s6k-ledger.js` — Lazy-compiled 3-tier GPU baker + pure-JS 4-way RGBA-group `rANS32` / `ABAC32` codec
- `shaders/s6k/*.slang` & `build/shaders/` — Single-source Slang shaders (38 kernels across 12 modules, including lazy `s6k_ntc_blueprint.slang`)
- `presets/blueprint/*.s6k` (11), `presets/ntc/*.s6k` (11), `presets/classic/*.s6k` (34), `presets/ultra/*.s6k` (34) — Packed v6.0 / v5.0 / v4.0 presets
- `tools/` — Fetcher (`fetch-pbr-bench.py`), v6.0 NTC+Blueprint trainer (`s6k-train-ntc.py`), v5.0 NCA trainer (`s6k-train-nca.py`, `s6k-train-meta-prior.py`), `.s6kraw` packer (`s6k-pack-nca.mjs`), v6.0 1:1 verifier (`verify-s6k-v6.mjs`, `verify-s6k-worker.py`), Slang compiler (`compile-portable-shaders.mjs`)
- `evidence/` — `verification-v6.json`, `v6-1to1-photographic-comparison.png`, `v6-zoom-2048-and-hero-signage.png`, `v6-physical-channels-and-detailseed.png`, `v5-*` & `v4-*` proofs, `boards/` (76 per-material boards), and `showcase/` (Gelatin Ultra Water 184 FPS WebGPU captures)

---

## License

Released under the [MIT License](LICENSE). Benchmark training scans are CC0-1.0 public-domain photogrammetry assets from [AmbientCG](https://ambientcg.com) and [Poly Haven](https://polyhaven.com) (see `datasets/pbr-bench/manifest.json` and `npm run fetch-bench`).
