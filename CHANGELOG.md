# Changelog

All notable changes to Synth-6K are documented in this file.

## [7.1.0] - 2026-12-29

### Added
- **Fast `NTCB` Decode (`RAW_GRIDS`, `LZ4_GRIDS` & Multi-Threaded `s6k_decode_parallel()` — `2.1`):**
  - Added optional additive `NTCB` flags `S6K_NTCB_FLAG_RAW_GRIDS = 0x10` and `S6K_NTCB_FLAG_LZ4_GRIDS = 0x20` (mutually exclusive; `0x30` rejected with `INVALID_NTCB_FLAGS`) backed by a zero-dependency, bounds-checked pure-JS and pure-C11 LZ4 block codec (`lz4BlockEncode`/`lz4BlockDecode`, `s6k_lz4_decode_block`) with exact `rANS32` `UNORM8` parity (`docs/FORMAT.md`).
  - Added `s6k_decode_parallel()` in `libsynth6k_core` decoding the 6 independent `rANS32` groups across OS worker threads (Win32 threads / POSIX `pthreads`, linked via `Threads::Threads` on Unix and exported in `Synth6KConfig.cmake`) while keeping all `s6k_allocator` calls on the calling thread (`0 B` leaks, `memcmp == 0` vs `s6k_decode()`).
- **Optional Dual-Scale `"MESO"` FourCC Section (`2.2`):**
  - Added backward-compatible `"MESO"` (`0x4F53454D`, `S6K_CODEC.MESO_TILE = 5`) section (`16..512` POT `RGBA8` `(MesoLuma, MesoRoughVar, MesoNx, MesoNy)` tile in RAW or LZ4 with `mesoTileMm` & `mesoNormalRange`) across JS/C11 codecs, WebGPU (`mesoTex` on `bakeMaterial` / `bakeGelatinMaterial`), Native Vulkan (`meso_tex` on `s6k_vk_bake_result`), Native DirectX 12 (`meso_tex` on `s6k_dx12_material`), and `s6k-bake-native` JSON metadata, leaving single-scale presets 100% unchanged.
- **2-Pass Global Tiled Cutout Mip Chain (`M08`):**
  - Eliminated tile-order dependence and wasted local mip-2 Castaño passes on tiled cutout bakes (`size > coreW`) across both WebGPU (`src/s6k-baker.js`) and Native Planner (`s6k_planner_logical.c`): Pass 1 synthesizes tiles to global mip 0 and accumulates global mip-0 `alphaHist`, then Pass 2 runs exact global Castaño coverage solving across mips `1..N` (`1×1,032 B + 11×1,024 B` clears at `2048²`).

### Fixed
- **Native Vulkan 1.2+, DirectX 12, Shared Planner & CLI (`G01`–`G10`, `N01`–`N04`, `2.3`):**
  - `G01`–`G03` / `N01`–`N04`: Honored per-slot glTF array layers (`TEX2D_ARRAY` + multi-layer DX12 proxy sync), `bc5_normal` (`BC5_RG_UNORM`), `emit_occlusion` (`packMode == 2u` slot 3), caller `bake_mode`/`tile_size` via shared `s6k_resolve_tiling_policy` (rejecting non-POT or non-divisor `tile_size`), legal `seed == 0`, strict finite (`!isfinite`) validation across all native APIs & `s6k-bake-native` CLI args, and `linear_albedo_mips`/`normal_range` propagation in glTF PBR.
  - `G04` / `G10`: Sized each DX12 `STAGE0`/`STAGE1` buffer strictly from `pr.byte_size` (halving 2-buffer staging peak) and added pre/post-wait `UINT64_MAX`/`GetDeviceRemovedReason()` checks returning `S6K_ERR_DEVICE_LOST`.
  - `G05`–`G09` / `2.3`: Finalized touched external inputs to `ext_final_layout`, omitted `VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT` on compute-only queue families (verified on live compute-only queue), made `s6k_vk_submit_bake_on_queue` non-blocking with tracked `cmd` cleanup, enabled `FREE_DESCRIPTOR_SET_BIT` atomic rollback on preflight failure, reset unconfirmed `dummies_initialized` on abandoned recordings, split Vulkan dummy textures into disjoint SRV vs UAV `1×1` images, and documented bind-group aliasing hygiene in `docs/FORMAT.md` §8.4.
- **Single-Source Slang Shaders (`M01`–`M07`, `M10`–`M15`, single-batch `slangc 2026.24.2` + `dxc 1.9.0.5512 -O2` rebuild):**
  - Fixed Toksvig `alpha_sq` (`r^4`) clamp (`0.045^4`..`0.98^4`, removing the `r >= 0.212` mip floor), added exact 1D separable box coverage weights for odd-extent downsamples, added `normalRange`/`linearAlbedoMips` + OpenGL `(-gx, +gy)` slopes + `3×3` periodic capsule wrap + decoupled `roughBias` in spot-edit shaders, fixed BC7/ASTC PCA zero-dot collapse via max-energy sample seeding + restart, fixed anti-repeat height-mod seam jump (`M10`), flow `rotFlags <= 2u` alignment (`M11`), branch-cut-free fractional `flowStrength` (`M12`), raw `uint32` `asuint` seed (`M13`), and legacy SPIR-V descending `SmoothStep` (`80/80` strictly ascending across all 52 `.spv` binaries, `M14`).
- **WebGPU Baker, Virtual Tile Cache, Worker, Codec, Pack Planner & Importer (`W01`–`W15`, `C01`–`C03`, `P01`–`P05`, `I01`):**
  - Fixed passthrough `rgba8unorm-srgb` BC darkening & partial source mip resampling (`W01`/`W07`), block-aligned non-4-multiple compressed copy extents (`W02`), partial-mip atlas clamping & `residentBytes` (`W03`), concurrent lazy pipeline warm-up leaks (`W04`), self-retiring `wait: false` transients (`W05`), legacy `normalRange` array-layer overwrite (`W06`), and raw `CORE` aux-channel rejection (`W15`).
  - Extracted browser-safe `src/s6k-decode-worker-entry.js` (`W08`), fixed Node CLI exit hang via `ref()`/`unref()` (`W09`), and honored per-call `fallbackMainThread` (`W10`).
  - Made `S6kVirtualTileCache.registerMaterial` atomic with staging copy (`W11`), prevented static oversubscribed `serviceFeedback` thrashing (`W12`), fixed `stats()` & `dispose()` cleanup (`W13`), and added pre-decoded presets + byte-budgeted LRU `_ntcGridCache` (`W14`).
  - Fixed `f32ToF16` sticky-bit + all 1,024 ±subnormal round-to-even ties (`C01`/`C03`), `encodeS6k` `f32` header finiteness/sign checks (`C02`), exact Pareto Meet-in-the-Middle `optimiseMaterials()` + `optimalProved` + null-metric penalties + strict constraint/budget validation (`P01`–`P05`), and `#`-in-path AO handling in `tools/s6k-import-material.mjs` (`I01`).
- **WebGPU Material Studio (`V01`–`V11`), Training (`T01`–`T08`), Strict Parity Gates (`Q01`–`Q07`) & Benchmarks (`B01`–`B06`):**
  - Fixed Studio paint split layout & `rebakeSideBOnly()` (`V01`), unified clamped split UVs (`V02`), cancellation-free GGX `1e-15` denominator (`V03`), orthonormalized anisotropic tangent frame (`V04`), dropped opacity/cutoff/emission (`V05`), exact `Match KTX2` / feasible slider min / honest `VGG-19 Cos` & `1K` labels (`V06`–`V07`), on-demand `renderDirty` loop & branch-before-sample (`V08`), async drop races (`V09`), ASTC failure cleanup (`V10`), and accurate `'JS'` fallback badge (`V11`).
  - Fixed OpenGL `+dH/dv` Frankot-Chellappa & normal-height loss (`T01`), full-tensor metallic detection (`T02`), authored `thickness`/`aniso` loading (`T03`), Parseval `rfft2` column weights (`T04`), 4K audit roughness/full normals (`T05`), non-zero verifier exit & caught flow failures (`T06`), full-4K cutout SDF (`T07`), and aligned YCoCg scales (`T08`).
  - Hardened `tools/compare-native-vs-webgpu.mjs`, `tools/verify-native-parity.mjs`, `tools/bench-native-4k-codecs.mjs`, and `.github/workflows/ci.yml` (`strictInventory` 1:1 slot/mip verification, full 8-slot DX12 CLI glTF output, separate cutout fidelity vs parity gates, 2-ch `rg16float`, unrounded PSNR gate, `--mode` override precedence, mandatory CI `export-js-bake-traces.mjs` + `--require-traces`, midpoint medians, timed `cpuPackMs` + 3-map BC7, unclipped normals/roughness, 5-crop stratified metrics, and strict BC/budget-feasibility gates).

## [7.0.0] - 2026-12-29

### Added
- **Native C11 / C++20 Vulkan 1.2+ & DirectX 12 SDK (`native/`):**
  - **`libsynth6k_core` (`Synth6K::core`, `native/include/synth6k/synth6k.h`, `native/src/core/`):** Zero-dependency pure C11 binary `.s6k` decoder, Castagnoli CRC32C, IEEE-754 `f16 <-> f32` (rejecting `NaN`/`±Infinity`), channel slot resolver, and micro-detail CPU helpers compiled with `/fp:precise` / `-ffp-contract=off`. Verified `memcmp == 0` on canonical padding-free LE dumps across all **143/143** tracked presets + synthetic `HARM`/`ATOM`/`MPDE`/`OT3P` fixtures (`147/147`), and **4,020/4,020** fuzz & DoS cases with exact `s6k_status` parity, `0` pre-preflight output allocations, `0 B` leaks, and Clang ASan + UBSan clean.
  - **`libsynth6k_planner` (`Synth6K::planner`, `native/include/synth6k/s6k_planner.h`, `native/src/planner/`):** Shared two-stage CPU Bake Planner IR (`s6k_build_logical_plan()` -> `s6k_lower_physical_plan(backend_caps)`) eliminating duplicated baking logic across native backends. Verified **26/26** live Dawn WebGPU traces (**2,659/2,659** ops 1:1 identical), **52/52** Vulkan & DX12 per-subresource barrier schedules, **22/22** padded staging copy layout edge cases (`1×1`, `2×2`, odd-width `RG8`, `8×8 BC7`), 16-tile `4096²` Mode-Q, and nonzero array layers with `0 B` leaks.
  - **`libsynth6k_vk` (`Synth6K::vk`, `native/include/synth6k/synth6k_vk.h`, `native/src/vk/`):** Pure C11 Vulkan 1.2+ compute backend embedding all **29** Phase-1 SPIR-V binaries (`EmbedShaders.cmake`), zero hard link to `vulkan-1` (runtime `dlopen`/`LoadLibrary` loader), explicit caller feature flags, engine-injection `s6k_vk_record_*` command recording + standalone `*_sync` / `s6k_vk_submit_bake_on_queue`, full Rev-3 public C API (`bake`, `bake_gltf_pbr`, `pack_aux`, `encode_rgba8_layer[_pair]`, `encode_astc4x4_blocks_sync`, `anti_repeat` `blend`+`flow`, `surface_edit`, `living_preview`, `bake_detail_atlas_sync`), 3-phase preflight-before-recording failure isolation, 4-bucket VRAM accounting (`post_dispose_live_bytes == 0`), and explicit `COMPUTE -> COMPUTE` `VkMemoryBarrier` synchronization across consecutive compute dispatches. Verified with `VK_LAYER_KHRONOS_validation` (`0` errors) on RTX 3060 (`0`-byte `4096²` Mode-Q seam across `134,217,728 B`) and Linux Mesa Lavapipe CI (`S6K_VK_PREFER_SOFTWARE=1`).
  - **`libsynth6k_dx12` (`Synth6K::dx12`, `native/include/synth6k/synth6k_dx12.h`, `native/src/dx12/`):** C++20 implementation behind a pure C11 flat ABI embedding all **29** Phase-1 signed DXIL (`-O2`) binaries into **33** DX12 compute PSOs (`b0` Root CBV, `s0` static samplers, zero sampler heap, zero `SetDescriptorHeaps()`, zero `WaitForGpu()`, zero second CPU UAV heap — single-heap `CopyBufferRegion` cutout histogram clears), exact `D3D12CalcSubresource` per-slice barriers, symmetric full Rev-3 C11 API, 3-phase preflight-before-recording failure isolation, and 4-bucket VRAM accounting (`post_dispose_live_bytes == 0`). Verified with `ID3D12Debug` + `ID3D12InfoQueue` (`0` errors/corruptions) on both RTX 3060 (`0`-byte `4096²` Mode-Q seam) and Microsoft WARP CI (`100%` 0-LSB bit-exact vs Dawn WARP `RG8+RGBA8`).
  - **`s6k-bake-native` CLI & CMake `find_package(Synth6K 7.0)` Packaging (`native/tools/s6k_bake_native.c`, `native/CMakeLists.txt`, `native/cmake/Synth6KConfig.cmake.in`, `native/tests/test_find_package/`):** Standalone cross-platform C11 CLI baking presets on Vulkan or DirectX 12 (hardware or software Lavapipe/WARP, with optional validation/debug layers and comparator-compatible mip/JSON output) plus clean `cmake --install` / `find_package(Synth6K)` consumer exports (`Synth6K::core`, `Synth6K::planner`, `Synth6K::vk`, `Synth6K::dx12`).
- **Single-Source Slang Promotion, ABI Codegen & Shader Portability Hardening (`shaders/s6k/`, `tools/compile-portable-shaders.mjs`, `tools/check-shader-freshness.mjs`, `native/generated/s6k_shader_abi.h`):**
  - Promoted all **8** remaining inline WGSL kernels out of `src/s6k-baker.js` (`0` inline WGSL left) into **7** single-layout `.slang` files (`s6k_passthrough`, `s6k_spot_mip_subrect`, `s6k_spot_edit_multi`, `s6k_detail_pack_norm`, `s6k_detail_pack_norm16`, `s6k_detail_pack_scalar`, `s6k_rescale_normal_range`), totaling **50** production compute entries across **21** WGSL modules (`29` Phase-1 embedded native + `19` deferred `CORE`-only + `2` diagnostic) plus **2** micro-detail test entries (`52` total).
  - Enforced pinned `slangc 2026.24.2` + Vulkan SDK signed `dxc 1.9.0.5512` (`-O2`, fixing a `-O3` DXIL infinite loop in `cs_encode_bcn_pair` on Microsoft WARP), `-line-directive-mode none` (`0` host paths in generated shaders), `spirv-val --target-env vulkan1.2`, pure 32-bit IEEE-754 `f32 -> f16` bit-packing (`0` `OpCapability Float16`/`Int16` across all 29 Phase-1 `.spv`), fixed SPIR-V descending `smoothstep` UB (`1.0 - smoothstep(...)`, `0` descending `GLSL.std.450 SmoothStep`), and added independent SPIR-V + HLSL reflection generating `native/generated/s6k_shader_abi.h` (`b0` verified on 29/29 kernels).
- **Calibrated 3-Way Cross-API Verification Harness, Evidence & Native CI (`.github/workflows/ci.yml`, `tools/compare-native-vs-webgpu.mjs`, `tools/verify-native-parity.mjs`, `evidence/benchmark-v70-native-parity.json`):**
  - Verified **76/76 PASS** (`38/38` Vulkan 1.2+ + `38/38` DirectX 12 vs. live Dawn WebGPU on RTX 3060, `0` validation/debug errors, `0 B` leaks, `100.0000% <= 1 LSB` uncompressed, `0.0001°` max BC5 mean error, `56.12–62.26 dB` min BC7 PSNR, `0.00196` skin / `0.00245` textile mip neutrality, plus pure-CPU Khronos Spec C.2 raw ASTC 4×4 validation with `0` invalid blocks).
  - Added two automated native GitHub Actions CI jobs alongside existing WebGPU jobs: `native-linux-vulkan` (Clang pure-C ASan/UBSan + Mesa Lavapipe + `VK_LAYER_KHRONOS_validation` + `s6k-bake-native` + `test_find_package`) and `native-windows-dx12` (MSVC + Microsoft WARP + D3D12 Debug Layer + `s6k-bake-native` + `test_find_package`).
  - Synchronized `docs/FORMAT.md` §6.3 with `v6.4.1` `UNORM8` expansion while keeping `npm pack` at `~2.0 MiB` (`< 5.00 MiB`, excluding `native/` and `build/shaders/`).

## [6.7.0] - 2026-12-28

### Added
- **Compact Detail-Only Output Profiles, End-to-End `normalRange` & Zero-Drift Neutral Mips (`shaders/s6k/s6k_nca_pbr.slang`, `s6k_mip_bcn.slang`, `s6k_astc.slang`, `src/s6k-baker.js`, `src/gelatin-synth6k.js`, `src/s6k-ledger.js`, `types/baker.d.ts`, `types/index.d.ts`):**
  - Added `outputProfile?: 'pbr-2tex' | 'detail-hybrid' | 'detail-compact-1tex'`, `compression?: 'auto' | 'bc' | 'astc' | 'uncompressed'`, `scalarScale?: 1 | 0.5`, `detailAlpha?: 'height' | 'ao'`, `normalRange?: number`, `normalPrecision?: '8bit' | '16bit'`, and `linearAlbedoMips?: boolean` to `bakeMaterial()` and `bakeDetailAtlas()`.
  - **`detail-hybrid`:** Packs `normalTex` (`bc5-rg-unorm` / `astc-4x4-unorm` / `rg8unorm` / `rg16unorm`, `2.667 MiB` `BC5+BC7` or `8.000 MiB` `RG8+RGBA8` at `1024²`; `1.667` / `4.000 MiB` at `scalarScale: 0.5` -> 5 zones in **`8.33 MiB` BC** or **`20.00 MiB < 32 MiB` uncompressed**) alongside `scalarTex` (`bc7-rgba-unorm` Mode 6 + dual-plane **Mode 5 `rot=1` isolating `R=Roughness`** / `astc-4x4-unorm` / `rgba8unorm`) packing `(ToksvigRoughness, PoreAO, Height, MicroLuma)`, with `> +8 dB` Mode-5 collar accuracy (`43.57 dB`, `MAE = 0.00486` on `skin_sebaceous_tzone` sebum collars).
  - **`detail-compact-1tex`:** Single-texture `(Nx, Ny, ToksvigRoughness, Height | PoreAO)` (`1.333 MiB` `BC7` / `5.333 MiB` `RGBA8` at `1024²`).
  - **End-to-End `normalRange` Scaling:** Rescales subtle float16 decoded normals into `work1.rg` (`0.5 + 0.5 * clamp(n.xy / normalRange, -1, 1)`), unpacks into true physical 3D unit normals inside `cs_mip_joint` before Toksvig variance computation, and rescales symmetrically through `cs_antirepeat_blend` and `cs_antirepeat_flow` (bit-identical when `normalRange = 1.0`).
  - **`FLAG_LINEAR_ALBEDO_MIP` + Unbiased `±0.125 LSB` Half-Tie Breaker + BC7 Coarse Mip Neutrality:** Eliminates both sRGB Jensen mip drift and NVIDIA/D3D12 `rgba8unorm` `-0.125 LSB/mip` truncation drift plus Mode-6 `1×1` p-bit parity bias, holding neutral `0.500`-centered albedo within **`0.00196` (`< 0.5 LSB`) across all 11 mip levels** in uncompressed, `BC5+BC7`, and `pbr-2tex` modes.
  - **4-Bucket GPU Memory Reporting (`getMemoryReport()`):** Separately reports `residentTextures`, `retainedScratch`, `transientPeak`, and `postDisposeLiveBytes` (`=== 0`), with exact `rg8unorm` (`2 bpp`), `rg16*` (`4 bpp`), `r8` (`1 bpp`), and `rgba16*` (`8 bpp`) accounting in `GpuResourceLedger`.
- **Covariant OpenGL Tangent-Flow Anti-Repeat (`cs_antirepeat_flow`, `shaders/s6k/s6k_runtime_living.slang`, `tools/compile-portable-shaders.mjs`):**
  - Added lazy 6-binding `cs_antirepeat_flow` supporting `rotateMode: 'none' | '90' | '180' | 'flip180' | 'free' | 'flow' | 'flow-flip180'`, `flowTex`, and `flowStrength`, rotating around unwrapped hex cell centers with `2π`-periodic `psi(uv)` and exact covariant OpenGL `S J^T S` shear normal transformation (`ar_rot_nxy` preserved untouched at `0.000°`; all 12 ramp/rotate/flow/shear modes verified `< 0.5°` in `test/detail-profile-flow.test.mjs`).
  - Recompiled all **44** portable Slang entry points (`42` production compute + `2` micro-detail test) with pinned `slangc 2026.24.2` (`[REBUILD BYTE-EXACT]`).
- **4K `detail-hybrid` Virtual Tile Cache (`src/s6k-virtual-cache.js`, `src/s6k-baker.js`, `types/virtual-cache.d.ts`, `test/virtual-cache-detail-hybrid.test.mjs`):**
  - Wired `outputProfile: 'detail-hybrid'`, `compression`, `normalRange`, `linearAlbedoMips`, and `tileSize` into `S6kVirtualTileCache` and `bakeVirtualApronTile`, preserving all 6 channels across Tier-0 coarse and Tier-1 fine apron tiles (`28.73 MiB` `BC5+BC7` / `86.18 MiB` `RG8+RGBA8` for `5` materials + `10` fine `1024²` tiles; `9.78 MiB` / `29.34 MiB` at `tileSize: 512`, `0`-LSB apron seams, `0 B` post-dispose leak).
- **16-Bit Coupled Micro-Detail Trainer & MIT Generators (`tools/s6k-train-ntc.py`, `tools/s6k-gen-skin.py`, `tools/s6k-gen-textiles.py`, `test/train-micro-coupled.test.mjs`, `test/textile-gen.test.mjs`):**
  - Upgraded `tools/s6k-train-ntc.py` with lossless 16-bit gray & RGB PNG loading (`< 1e-5`), explicit 16-bit `height` loading, and unified `MicroChannelPolicy` (`--micro-coupled --neutral-albedo --no-devig --g0-res --g1-res`) wired across all **8/8** Sharp-4K steps, standard loop, `[CAP-FALLBACK]`, `detailGate4k` (Height + AO), and Stage-2 `z8` with relit-only grazing VGG-19 and `16×16` local cross-channel covariance.
  - Added 100% MIT procedural `4096²` 16-bit OpenGL generators for **5 neutral micro-skin zones** (`presets/skin/`: `skin_fine_young`, `skin_sebaceous_tzone`, `skin_anisotropic_crease`, `skin_vermilion_lip`, `skin_palm_knuckle`; `808.7–844.6 KiB`, `0.57°–1.27°` normal error, `0.043–0.063 ΔE₀₀` Fitzpatrick I–VI neutrality) and **6 neutral recolorable 3D parametric textile weaves** (`presets/textiles/`: `cotton_jersey`, `chunky_rib_knit`, `pique_polo`, `oxford_weave`, `wool_twill`, `canvas_shoe`; `836.7–876.0 KiB`, `T²` seam excess `< 0.0012`), each with checksum-verified `MANIFEST.json`, `64×64` cross-language golden decode vectors, and **11/11** all-gates PASS via `tools/verify-micro-presets.mjs` + `tools/render-pilot-comparison.mjs`.
  - Registered all 11 MIT presets in `viewer/presets-manifest.json` (`123` Studio presets across `8` tiers) while keeping `npm pack` at **`2.0 MB` (`< 5.00 MiB`)**.

## [6.6.1] - 2026-12-28

### Fixed
- **Baker Reliability, Mipmapped Painting & Resource Lifecycle (`src/s6k-baker.js`, `types/baker.d.ts`, `test/baker-defects-v661.test.mjs`):**
  - **D1:** `applySurfaceEdit` now cascades localized Toksvig/LEAN 2×2 mipmap downsamples and BC7/BC5/ASTC re-encodes across all mip levels (`1..mipLevelCount - 1`) strictly within projected dirty rectangles (`0` pixels modified outside dirty mip footprints).
  - **D2:** Replaced shared `_readStageBuf` with per-read temporary staging buffers destroyed in `finally`, eliminating failures during concurrent `readMipRGBA8` / `readTextureMipRaw` / `_readBufferF32` / ASTC encode calls and concurrent bakes.
  - **D7:** `dispose()` now rejects subsequent operations with `S6kBakeError('BAKER_DISPOSED')` and cleans up internal scratch/staging buffers even when called mid-bake (`0 B` / `0` handle leak).
  - **D8:** `applySurfaceEdit(..., { wait: false })` automatically retires transient GPU textures via `onSubmittedWorkDone()` instead of accumulating them across live painting strokes.
  - **D17:** Multi-segment wrapped capsules evaluate exact `min_k spot_signed_dist` once against untouched source pixels (`cs_spot_edit_multi`), eliminating double-application blobs at segment joins.
  - **D18:** `readTextureMipRaw` now honors non-square `h` across both RGBA8 and block-compressed formats.
  - **D25:** `antiRepeat: { enabled: false }` now properly disables anti-repetition (`0` differing bytes vs. `antiRepeat: null`).
- **Custom PBR Importer & Trainer (`tools/s6k-import-material.mjs`, `tools/s6k-train-ntc.py`, `test/import-material.test.mjs`):**
  - **D3:** Added standard glTF `metallicRoughness` detection (`G=Roughness, B=Metallic, R=separate AO or 255`), preventing metallic drop and grayscale channel collapse.
  - **D4:** Added explicit `RMA` (`(B, R, G)`) and `MRA` (`(B, G, R)`) channel swizzling to canonical `ARM` (`(AO, Roughness, Metallic)`).
  - **D9:** Rejected folders mixing auto-discovered maps from different material prefixes with actionable `ImportValidationError` (`MIXED_MATERIAL_PREFIXES`) while preserving explicit CLI overrides.
  - **D10:** Scaled 16-bit grayscale/RGB (`I;16*`/`I`/`uint16`) and float32 images properly (`* 255 / 65535`) in `tools/s6k-train-ntc.py` and `tools/s6k-import-material.mjs` instead of Pillow's clamping `.convert('L')`.
- **Virtual Tile Cache, Codec, Ledger & Worker (`src/s6k-virtual-cache.js`, `src/s6k-codec.js`, `src/s6k-ledger.js`, `src/s6k-worker-decode.js`, `test/core-defects-v661.test.mjs`):**
  - **D6 & D19:** `registerMaterial()` now evicts cached quadrants and bumps a per-material generation counter to discard late in-flight tiles; `ensureQuadrant()` rejects out-of-range `matId`/`qx`/`qy` with `RangeError`.
  - **D11 & D21:** `encodeS6k()` now enforces all `S6K_CODEC_LIMITS` bounds (preventing `u16` truncation or invalid headers) and rejects `NaN` / `±Infinity` in F16 sections with `S6kFormatError('NON_FINITE_FLOAT')`.
  - **D20:** `GpuResourceLedger` (`src/s6k-ledger.js`) now accounts for `astc-*` 16-byte compressed blocks accurately (`1 MiB` for `1024²` `astc-4x4-unorm` instead of `4 MiB`).
  - **D22:** `s6k-worker-decode.js` reconstructs real `S6kFormatError` instances (`err instanceof S6kFormatError === true`) across browser `Worker` and Node `worker_threads`.
- **WebGPU Material Studio & Documentation (`viewer/index.html`, `README.md`, `evidence/v64-sharp-4k-hero.json`, `test/readme-examples.test.mjs`, `test/viewer-server.test.mjs`, `test/codec-fuzz.test.mjs`, `test/pack-planner.test.mjs`):**
  - **D5:** Fixed the `README.md` `applySurfaceEdit` snippet and added executable `test/readme-examples.test.mjs`.
  - **D12–D16:** Fixed Studio mid-bake split mode cancellation, `Clear Source` bind-group-before-dispose ordering, starting `requestAnimationFrame` before initial bake, disposing uncommitted Side A on Side B error, and rolling back broken dropped `.s6k` files + clearing the custom label on preset switch.
  - **D23:** Made timing ceilings in `test/codec-fuzz.test.mjs` and `test/pack-planner.test.mjs` resilient to shared-runner CPU load while still catching real algorithmic slowdowns.
  - **D24:** Re-verified `4096²` Mode-Q tiled-vs-monolithic parity (`0` differing bytes across 100% of RGBA8 & BC7 pixels including `danger_sign` outer 16px rim) and refreshed `evidence/v64-sharp-4k-hero.json`.

## [6.6.0] - 2026-12-28

### Added
- **Opt-In Single-Source Slang Procedural Close-Up Micro-Detail (`synth-6k/micro-detail`, `shaders/s6k/s6k_micro_detail_lib.slang`, `src/s6k-micro-detail.js`, `src/s6k-micro-detail-wgsl.js`, `types/micro-detail.d.ts`):**
  - Zero-VRAM, zero-file-size opt-in shader library compiled from standalone Slang (`slangc 2026.24.2`) with strict `s6k_md_*`/`s6k_micro_detail_*` namespacing and stable unmangled WGSL facades (`s6k_micro_detail_footprint`, `s6k_micro_detail_edge_mask`, `s6k_micro_detail_apply`).
  - Strictly inactive (`0` extra texture fetches, `0` differing output bytes) for `M <= 4×`, `Off`, `Source`, and raw inspector views; smoothly fades from `4×` onset to `16×` full strength across `OFF`, `GRANULAR`, `FIBROUS` (`0°/90°`, `r ∈ {1, 2, 4, 8}`), and `GLAZE` modes with `albedoScale` locked to `0.0`.
  - Thin-stroke-safe 4-tap mip-0 sRGB+Opacity Edge Guard (`0` strong-edge flips and `2.4%` worst edge-to-flat normal-slope RMS on `danger_sign` across `{32, 45, 128, 180, 256, 360, 512}×` in RGBA8 & BC7; ignores `packed2Tex` roughness-in-alpha), unified single-eval band-0 `GRANULAR` persistence (`k >= 2`), steep-normal-preserving partial-derivative normal blend with explicit `normalYSign` contract, and symmetric roughness `[0.045, 0.98]` preserving Studio's `0.025` wet puddle floor.
  - Conservative harmonic-free `inferMicroDetailParams()` `AUTO` policy (`outMean[3] < 0.25 ? GLAZE : GRANULAR`; `FIBROUS` explicit) attached as optional `mat.microDetailDefault` on baked materials (`src/gelatin-synth6k.js`), verified across all **132** tracked presets (`test/micro-detail-cpu.test.mjs`).
- **Studio `v6.6` `272-Byte FrameU`, Shared-Texture `Micro Off | On` Split & `Micro Debug` View (`viewer/studio-camera.mjs`, `viewer/index.html`, `test/studio-camera.test.mjs`):**
  - Upgraded `FrameU` to `272 B` (`17 × vec4` single `ArrayBuffer` with signed `Int32Array` texel anchors & unsigned `Uint32Array` seeds, verified via GPU uniform readback with `-7` and `0xf1234567`).
  - Added Explore Micro-Detail controls (`Auto`, `Off`, `Granular`, `Fibrous (H/V)`, `Glaze`, `0..2×` strength), `Micro Debug` (`viewMode = 11`), and non-owning zero-VRAM **`Micro Detail (Off | On)`** split sharing `slotA` across both halves (`0` rebakes, `0` texture growth, preserves live `32×32` painted edits).
- **Multi-Stage Slang Compiler, Freshness CI, Dawn `timestamp-query` Benchmarks & 4-Negative-Control GPU Suite (`tools/compile-portable-shaders.mjs`, `tools/check-shader-freshness.mjs`, `src/dawn-device.js`, `tools/bench-micro-detail-gpu.mjs`, `evidence/benchmark-v66-micro-detail-gpu.json`, `test/micro-detail-gpu.test.mjs`):**
  - Extended Slang compilation & freshness guard to cover `stage: 'fragment'` (`dxc -T ps_6_0`), `41` production compute + `2` micro-detail test entries, and byte-exact `src/s6k-micro-detail-wgsl.js` rebuild & drift detection.
  - Added optional Dawn `'timestamp-query'` support and published paired RTX 3060 `1920×1080` single-draw (`K=1`) & amortized (`K=16`) timings (`+0.025 ms` inactive, `+0.307 ms` 50% mixed, `+0.422 ms` 100% Fibrous/Glaze, `+0.569 ms` 100% Granular).
  - Added `test/micro-detail-gpu.test.mjs` covering compute/fragment <-> CPU parity, non-POT & full-texel edge-mask phase sweeps, `normalYSign = ±1` finite-diff ramps, curved seam continuity, supersampled aliasing, `0 B` GPU leak, and all **4 active negative controls** (screen-locked, reseeded octave, unfiltered HF, dead/no-op).
- **1080p 60 FPS Continuous `1× → 32×` Zoom-In Comparison Video & Inline WebP Preview (`evidence/synth6k-v66-micro-detail-zoom-preview.webp`):**
  - Rendered with the exact production Studio WGSL shader & `StudioCamera` across `red_brick`, `pebbles`, `palm_bark`, `ornate_mosaic` (3D Sphere), and `danger_sign`.

## [6.5.0] - 2026-12-28

### Added
- **Continuous Logarithmic Studio Camera & `Camera Debug` View (`viewer/studio-camera.mjs`, `viewer/index.html`, `test/studio-camera.test.mjs`):**
  - Replaced clamped linear zoom with high-precision logarithmic zoom `z = log2(M)` (`M = 1 / σ_max(J)` backing framebuffer pixels per baked texel) supporting smooth continuous wheel/trackpad zooming (**Wall: `Fit → 512×`**, **Sphere & Cylinder: `Fit → 128×`**) alongside `Fit / 1:1 / 4× / 16× / 32×` presets and live per-slot `M` readout.
  - Added visibility-safe curved-surface dolly stop (`signed N·V > 0.10`), closed-form optical `tanHalfFov` from measured `M`, off-axis pinhole frustum hit locking `(frustumX, frustumY)` (`< 0.5` fb px drift on off-center Sphere/Cylinder points), analytic `dphi` `textureSampleGrad` eliminating curved longitude seam mip glitches, CPU `f64` whole-tile pan reduction preventing `512×` `f32` UV derivative collapse, and a `Camera Debug` (`viewMode = 10`) footprint/magnification overlay.
  - Replaced UV-space paint radius with a screen-pixel brush (`8..96 px`) displaying the baker's 1-texel floor honestly in the cursor ring, plus coalesced unwrapped `f64` stroke subdivision.

### Fixed
- **Wrapped `applySurfaceEdit` Disjoint Multi-Rect Baking (`src/s6k-baker.js`, `types/baker.d.ts`, `test/wrapped-paint.test.mjs`):** fixed repeating surface edits crossing tile seams or corners by preserving unwrapped `(dx, dy)` in `f64`, subdividing long wrapped arcs, and dispatching `1..4` strictly disjoint 32-px-aligned wrapped rectangles (`dirtyRects`) so every pixel across all 4 edges and all 4 corners is edited exactly once with zero global-strip fallback and `0 B` GPU leak.
- **Route-Safe Studio Static Serving (`viewer/serve.mjs`, `test/viewer-server.test.mjs`):** canonicalized `/` and `/viewer` via `302 -> /viewer/` so relative `./studio-camera.mjs` and `../src/*` imports resolve cleanly across all routes.
- **Perceptual Label, BC7 VRAM Layout & Decode Attribution Accuracy (`tools/verify-s6k-worker.py`, `tools/bench-native-4k-codecs.mjs`, `evidence/benchmark-v64-native-4k-codecs.json`, `README.md`, `BENCHMARK_REPORT.md`):** aligned VGG-19 preprocessing label to `relu1_2_2_1_3_1_4_1` matching actual indices `{3, 6, 11, 20}` (all scores unchanged), explicitly separated `42.67 MiB` packed 2-layer BC7 vs. `64.00 MiB` conventional 3-map glTF BC7, tagged synchronous JS decode `decodeMode: "sync_main_thread"`, and replaced `"0.00 ms/frame"` with `"no recurring bake at render time"`.

## [6.4.1] - 2026-12-28

### Fixed
- **Cross-GPU `UNORM8` bilinear precision fix (`src/s6k-codec.js`, `test/codec-fuzz.test.mjs`):** caught directly by the new CC0 4K visual-regression CI test on Mesa Lavapipe (`llvmpipe`) — expanded decoded NTCB `g0Rgba`/`g1Rgba` symbols to full `[0..255]` `UNORM8` range (`Q2 -> {0,85,170,255}`, `Q3 -> {0..252}`, `Q4 -> {0..255}`, `Q6 -> {0..252}`) with matching `255.0 / mul` GPU dequant scale (eliminating `-2.8 dB` 8-bit integer bilinear staircase rounding on Mesa Lavapipe & mobile `UNORM8` TMUs with zero `.s6k` wire-format change and `0` ULP change on desktop GPUs).
- **Full-`4096²` `danger_sign` `borderClamp` Mode-Q outer-rim parity (`shaders/s6k/s6k_ntc_blueprint.slang`, `src/s6k-baker.js`):** fixed negative-halo modulo wrap in `cs_ntc_init_fine` (`u_cfg.flags.y != 0u`) and border clamping in `cs_ntc_decode` + padded Mode-Q tile domains so `borderClamp=true` + `hasFineNca=true` achieves **`0` differing bytes across 100% of all `4096×4096` pixels (including outer 16px rim)** in both RGBA8 (`134,217,728` bytes) and mipped BC7 (`33,554,432` bytes) on `4/4` hero and `10/10` unseen scans; recompiled all 41/41 Slang kernels with pinned `slangc 2026.24.2` (`0` errors/warnings across WGSL, SPIR-V, GLSL 450, and HLSL).
- **Reproducible, SHA-256-verified perceptual scoring (`tools/verify-s6k-worker.py`, `tools/bench-vs-codecs-worker.py`, `test/perceptual-scorer.test.mjs`):** pinned `tools/s6k_vgg19_feat.pt` SHA-256 (`b341e00f40bb1da47321fb591903d369879a09d95ee2aed4fa82b0deeb964ec0`), eliminated silent random-weight fallback (`verify_vgg_weights()` raises `RuntimeError` in strict mode or returns `status: "unavailable"` when `allow_missing=True`), and added `compute_vgg19_feature_distance()` emitting explicit metadata (`metricName: "vgg19_uncalibrated_feature_cosine_distance"`, `version: "1.0.0"`, `calibrated: false`, `legacyKey: "lpips"`, `weightsSha256`, `preprocessing`).

### Added
- **Pinned Slang `v2026.24.2` Shader Freshness & Rebuild CI Guard (`tools/compile-portable-shaders.mjs`, `tools/check-shader-freshness.mjs`, `test/shader-freshness.test.mjs`, `.github/workflows/ci.yml`):** added `SLANGC_BIN`/`SPIRV_VAL_BIN`/`DXC_BIN`, `--wgsl-only`, LF (`\r\n -> \n`) normalization, `slangVersion`/`pinnedSlangRelease`/`sourceHashes`/`wgslHashes`/`compiledWgslJsSha256` in `build/shaders/compile-report.json`, and automated CI `--rebuild` byte-exact verification across all 15 `.slang` sources, 13 WGSL modules, and `src/compiled-wgsl.js`.
- **Committed CC0-1.0 4K Visual-Regression & Blur-Control CI Suite (`test/fixtures/cc0-crops/`, `test/visual-regression-4k.test.mjs`):** added `132.1 KiB` of committed lossless `64×64` 1:1 native-4K CC0 crops (`red_brick`, `ornate_mosaic`, `danger_sign` at 2 spatial locations each) with an active `sigma=2.0` Gaussian blur negative control (rejects `6/6` blurred crops), live `4096²` RGBA8/BC7 visual gates, full-`4096²` tiled-vs-monolithic 0-byte seam verification, and `0 B` GPU leak assertions.
- **Paced Native-4K (`4096²`) Matched-Bytes Codec Benchmark (`tools/bench-native-4k-codecs.mjs`, `evidence/benchmark-v64-native-4k-codecs.json`):** benchmarks all 4 hero materials at native `4096²` comparing Synth-6K `v6.4` Sharp-4K against AVIF Shared-Q, AVIF Normal-Tuned (`4:4:4` normal map), KTX2 ETC1S `q=160`, and KTX2 UASTC+Zstd `rdo=2.0` with strictly separated wire size, resident GPU VRAM, load-to-BC7 time, and verified uncalibrated VGG-19 feature cosine metadata.
- **Contributor Importer Preflight & `--allow-cpu` Opt-In (`tools/s6k-import-material.mjs`, `test/import-material.test.mjs`):** added `checkImportPrerequisites()` probing Python, Pillow, NumPy, PyTorch, and CUDA availability before preprocessing/training, failing fast with actionable instructions when CUDA is absent unless `--allow-cpu` is explicitly passed.

### Changed
- **Trust-First `README.md`, `BENCHMARK_REPORT.md` & `package.json` `test:unit`:** refactored `README.md` to lead with a budget-bounded PBR pack example, strict Wire/VRAM/Bake separation, Visual Evidence, Native-4K Codec Benchmark, and Hardware Support Matrix up front; wired `test/shader-freshness.test.mjs` and `test/perceptual-scorer.test.mjs` into `npm run test:unit`.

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
