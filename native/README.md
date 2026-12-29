# Synth-6K Native C11 / C++20 SDK (`native/`)

Zero-dependency C11 core & planner libraries plus native Vulkan 1.2+ and DirectX 12 GPU backends for Synth-6K `.s6k` ("S6K2") material synthesis.

## CMake Targets

Configure and build with CMake 3.20+:

```bash
cmake -S native -B native/build -DCMAKE_BUILD_TYPE=Release
cmake --build native/build --config Release
ctest --test-dir native/build -C Release --output-on-failure
```

Exported targets (via `find_package(Synth6K 7.0 REQUIRED)`):

| Target | Language | Purpose |
| --- | --- | --- |
| `Synth6K::core` | C11 | `.s6k` container decoder (NCAP v3.1–v5, NTCB v6, MESO v7.1), CRC32C, channel slot resolver, procedural micro-detail helpers. |
| `Synth6K::planner` | C11 | API-agnostic Stage-A logical planner & Stage-B physical lowering (Vulkan & DX12). |
| `Synth6K::vk` | C11 | Native Vulkan 1.2+ compute executor (headers-only, dynamic loader, standalone + engine-injected). |
| `Synth6K::dx12` | C++20 (C11 ABI) | Native DirectX 12 compute executor (Windows; hardware GPU & WARP, standalone + engine-injected). |

## Binary Compatibility & Rebuild Policy

- **Core (`Synth6K::core`):**
  - `S6K_CORE_ABI_VERSION` (`1`) is bumped only on breaking binary layout changes to `s6k_preset`.
  - `s6k_preset` follows an append-only prefix contract across `7.0.x` -> `7.1.1+` (`has_meso` / `meso` live strictly after `allocator`).
  - `s6k_abi_compatible(header_abi_version, header_preset_size)` accepts **only** exact supported layout sizes (`v7.0` prefix size or current `sizeof(s6k_preset)`) and rejects unknown intermediate or oversized structs.
  - **Clean rebuild required for `v7.1.0` consumers:** `v7.1.0` and `v7.1.1+` share `sizeof(s6k_preset) == 10,296 B`, but `allocator` moved from offset `10,264` (`v7.1.0`) to `10,216` (`v7.1.1+`) when `has_meso` / `meso` were relocated behind `allocator` to restore the `v7.0` prefix. Because struct size alone cannot distinguish `v7.1.0` from `v7.1.1+`, `v7.1.0` callers MUST rebuild cleanly against `v7.1.1+` headers.
  - Prefer `S6K_DECODE_CHECKED(data, size, allocator, out_preset)` when dynamically linking `Synth6K::core` so mismatched headers fail fast with `S6K_ERR_ABI_MISMATCH`.
- **Planner, Vulkan, and DX12 (`Synth6K::planner`, `Synth6K::vk`, `Synth6K::dx12`):**
  - Descriptor structs validate `struct_size` at entry.
  - `v7.1.1` -> `v7.1.5` preserves `sizeof(s6k_antirepeat_desc)` (`232 B`, reusing prior tail padding byte 230 `_pad_ar[0]` for `value_mask`), `sizeof(s6k_surface_edit_desc)` (`160 B`), `sizeof(s6k_dx12_detail_atlas_slot)` (`160 B`, with `flow_tex` fixed at offset `120`), and `sizeof(s6k_dx12_vram_stats)` (`56 B`).
  - **`s6k_antirepeat_desc` byte 230 (`value_mask`) zero-init caveat:** Un-recompiled `v7.1.0`/`v7.1.1` callers MUST ensure their `s6k_antirepeat_desc` structs were zero-initialized (`memset(&d, 0, sizeof(d))` or `{0}`); non-zero garbage in byte 230 either switches fields from legacy defaults to explicit-zero mode (bits `0x1F`) or triggers `S6K_ERR_INVALID_ARG` (unknown bits `0xE0`). Rebuilding and calling `s6k_antirepeat_desc_init()` is recommended.
  - `s6k_dx12_antirepeat_desc` grew additively from `88 B` (`v7.1.1`) to `92 B` (`v7.1.2+`, trailing `uint32_t value_mask`); DX12 entry points accept both `88 B` (legacy coercion) and `92 B` (`value_mask` honored).
  - `v7.1.4` / `v7.1.5` dual-`struct_size` descriptors (binary-compatible with `v7.0`–`v7.1.4` callers):
    - `s6k_dx12_context_desc`: accepts both `S6K_DX12_CONTEXT_DESC_SIZE_V70` (`40 B` on 64-bit) and `sizeof` (`56 B`; appends `enable_dred`, `adapter_selector`).
    - `s6k_vk_standalone_desc`: accepts both `S6K_VK_STANDALONE_DESC_SIZE_V70` (`16 B` on 64-bit) and `sizeof` (`32 B`; appends `adapter_selector`, `enable_sync_validation`, `enable_device_fault`).
    - `s6k_dx12_bake_options` (`68 B` / `72 B`), `s6k_dx12_gltf_options` (`88 B` / `92 B`), `s6k_dx12_encode_rgba8_desc` (`40 B` / `44 B`), and `s6k_encode_rgba8_desc` (`S6K_ENCODE_RGBA8_DESC_SIZE_V70` / `sizeof`): append opt-in `bc7_color_alpha` / `bc7_color_alpha_tex0` while accepting prior `struct_size` prefixes verbatim.
    - `s6k_bake_material_desc` & `s6k_bake_gltf_desc`: reuse internal padding byte for `uint8_t bc7_color_alpha` (`0 B` struct-size change).
  - **Clean rebuild required** when upgrading from `v7.0.x` or `v7.1.0` GPU backend binaries (`Synth6K::vk` / `Synth6K::dx12` / `Synth6K::planner`) to `v7.1.1+`, as `v7.1` added `meso` outputs on `s6k_vk_bake_result` / `s6k_dx12_material_info` / `s6k_dx12_gltf_material_info` and `seed_u32` / `seamless` tail fields on runtime descriptors.
  - Use `s6k_antirepeat_desc_init()` (C11/Vulkan) or `s6k_dx12_antirepeat_desc_default()` (DX12) when zero values such as `flow_strength = 0.0f` must be honored verbatim.

## `v7.1.4` Diagnostics, Adapter Identity & CLI Additions

- **Status Codes (`synth6k.h`):** Added `S6K_ERR_TIMEOUT = 10` (`s6k_status_name(S6K_ERR_TIMEOUT)`). `s6k_dx12_wait_fence()` and standalone DX12 waits now cleanly distinguish `S6K_ERR_DEVICE_LOST` (`GetDeviceRemovedReason()` failed), `S6K_ERR_TIMEOUT` (`WAIT_TIMEOUT` while device is still alive), and `S6K_ERR_API_FAILURE` (calling `GetLastError()` only on `WAIT_FAILED`).
- **DX12 Adapter Identity (`synth6k_dx12.h`):** `s6k_dx12_context_get_adapter_identity(ctx, &id)` fills `s6k_dx12_adapter_identity` (`100 B`) with `vendor_id`, `device_id`, `subsys_id`, `revision`, `luid_low`, `luid_high`, `dred_enabled`, `gbv_enabled`, and the real 4×16-bit WDDM/UMD `driver_version` (`IDXGIAdapter::CheckInterfaceSupport(__uuidof(IDXGIDevice))`, falling back to `"WARP"`/`"WDDM"`).
- **Opt-In GPU Fault Diagnostics (`synth6k_dx12.h`, `synth6k_vk.h`):**
  - **DX12 DRED:** Enabled before `D3D12CreateDevice` when `enable_dred != 0` or `enable_debug_layer != 0` / `gpu_based_validation != 0` (off by default in Release for zero overhead). On device removal, auto-breadcrumbs and page-fault allocations are queried **before** releasing `ID3D12Device` and exposed via `s6k_dx12_context_get_last_fault_info()`.
  - **Vulkan `VK_EXT_device_fault`:** Enabled on standalone devices when advertised/supported and `enable_device_fault != 0` or `enable_validation != 0` (off by default in Release to avoid driver checkpoint overhead). Exposed via `s6k_vk_context_is_device_fault_enabled()` and `s6k_vk_context_get_last_fault_info()` (stack-only query on `VK_ERROR_DEVICE_LOST`).
- **Adapter Selection:** Both `s6k_dx12_context_desc::adapter_selector` and `s6k_vk_standalone_desc::adapter_selector` (and the `S6K_ADAPTER` environment variable fallback) accept a 0-based adapter index, a `VVVV:DDDD` hex vendor:device pair, or a case-insensitive adapter-name substring. Explicit selectors return `S6K_ERR_FEATURE_NOT_ENABLED` if no adapter matches.
- **Standalone CLI (`s6k-bake-native`):**
  - `--threads <N>`: Parallel preset decode worker count (`0` = auto, `1..6`, default `2`) via `s6k_decode_parallel()`, emitting `"decodeMs"` and `"decodeThreads"` in JSON separately from GPU-only `"bakeMs"`.
  - `--adapter <idx|VVVV:DDDD|substr>`: Select standalone GPU adapter (overrides `S6K_ADAPTER`).
  - `--validate`, `--dred`, `--gbv` (DX12 GPU-based validation, implies `--validate`), and `--vk-sync-val` (Vulkan synchronization validation under `--validate`).
  - Additive `adapter: {}` JSON report fields: `vendorId`, `vendorIdHex`, `deviceId`, `deviceIdHex`, plus DX12 `luid` / `dredEnabled` / `gbvEnabled` (with real UMD `driverVersion`) and Vulkan `deviceType` / `deviceFaultEnabled`.

## `v7.1.5` Unified VRAM Peaks, Channel Semantics & Opt-In BC7 Color-Alpha

- **Unified DX12 / Vulkan VRAM Peak Accounting (`synth6k_dx12.h`, `synth6k_vk.h`, `s6k-bake-native`):**
  - `transient_peak_bytes` / JSON `"transientPeakBytes"` now measures **peak non-resident GPU allocations** (`retained_scratch + transient`) identically on both DX12 and Vulkan (`sizeof(s6k_dx12_vram_stats)` remains locked at `56 B`).
  - **Total live peak** (`resident + retained_scratch + transient`) is exposed via `s6k_vk_memory_report::peak_bytes` (Vulkan), `s6k_dx12_context_get_total_peak_vram_bytes()` / `s6k_dx12_get_global_total_peak_vram_bytes()` (DX12), and JSON `"totalPeakBytes"` on both backends.
- **Opt-In Independent Roughness Indices for BC7 Color (`--bc7-color-alpha` / `bc7_color_alpha`):**
  - Default `0` leaves the lean `cs_encode_bcn_pair` hot path untouched (zero overhead, bit-exact with `v7.1.4`).
  - Setting `bc7_color_alpha = 1` (or CLI `--bc7-color-alpha`) sets `bit12 (4096u)` and routes color+roughness BC7 blocks through `cs_encode_bcn_ext`, evaluating BC7 Mode 5 + Mode 4 (`rot = 0`) alongside Mode 6 with perceptual color weights so alpha/roughness uses independent index bits (e.g. high-contrast albedo + uncorrelated roughness).
- **Per-Channel Transfer Functions & `--linear-albedo-mips` (`dump.json`):**
  - Every `textures[i]` entry in `dump.json` / `--json-out` now emits additive `"colorSpace"`, `"sampleAsSrgb"`, `"channels"`, and `"mipFilterSpace"` metadata alongside its UNORM storage `"format"`.
  - Default mip downsampling (`--linear-albedo-mips` **off**) decodes sRGB albedo to linear before 2×2 box averaging and re-encodes sRGB (`"mipFilterSpace": "srgb-linearized"`). Pass `--linear-albedo-mips` only when albedo RGB is already encoded linearly (e.g. `0.500`-neutral recolorable detail packs).

| Profile / Mode | Slot | Storage Format | Sampling View | Channel Semantics |
| --- | --- | --- | --- | --- |
| `pbr-2tex` | `tex0` | `bc7-rgba-unorm` / `rgba8unorm` | **sRGB** (`sampleAsSrgb: true`) | `albedo_srgb.rgb`, `roughness_linear.a` |
| `pbr-2tex` | `tex1` | `bc7-rgba-unorm` / `bc5-rg-unorm` / `rgba8unorm` | **Linear** (`false`) | `normal_xy_linear.rg`, `ao_linear.b`, `height_linear.a` |
| `detail-hybrid` | `tex0` | `bc5-rg-unorm` / `rg8unorm` / `rg16unorm` | **Linear** (`false`) | `normal_xy_linear.rg` |
| `detail-hybrid` | `tex1` | `bc7-rgba-unorm` / `rgba8unorm` | **Linear** (`false`) | `roughness_linear.r`, `ao_linear.g`, `height_linear.b`, `micro_luma_linear.a` |
| `detail-compact-1tex` | `tex0` | `bc7-rgba-unorm` / `rgba8unorm` | **Linear** (`false`) | `normal_xy_linear.rg`, `roughness_linear.b`, `height_linear.a` (or `ao_linear.a`) |
| `--gltf` | `baseColor` / `emissive` | `bc7-rgba-unorm` / `rgba8unorm` | **sRGB** (`true`) | `albedo_srgb.rgb, opacity_linear.a` / `emissive_srgb.rgb` |
| `--gltf` | `normal` / `orm` / aux | `bc7` / `bc5` / `rgba8unorm` | **Linear** (`false`) | Linear normals, `ao/rough/metal` ORM, height, thickness, anisotropy |

## Cutout Mip Chain Builders

- `s6k_plan_cutout_mip_chain()` expects `core_w x core_w` external inputs (`IN0/IN1/IN2`), repeated across quadrants when `core_w < size`.
- `s6k_plan_cutout_mip_chain_full()` expects full-size `size x size` mip-0 external inputs (`IN0/IN1/IN2`), cropping each quadrant into internal `core_w x core_w` tile work textures automatically when `core_w < size`.
