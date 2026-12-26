# Changelog

All notable changes to Synth-6K are documented in this file.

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
