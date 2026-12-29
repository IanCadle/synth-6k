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
  - `v7.1.1` -> `v7.1.4` preserves `sizeof(s6k_antirepeat_desc)` (`232 B`, reusing prior tail padding byte 230 `_pad_ar[0]` for `value_mask`), `sizeof(s6k_surface_edit_desc)` (`160 B`), and `sizeof(s6k_dx12_detail_atlas_slot)` (`160 B`, with `flow_tex` fixed at offset `120`).
  - **`s6k_antirepeat_desc` byte 230 (`value_mask`) zero-init caveat:** Un-recompiled `v7.1.0`/`v7.1.1` callers MUST ensure their `s6k_antirepeat_desc` structs were zero-initialized (`memset(&d, 0, sizeof(d))` or `{0}`); non-zero garbage in byte 230 either switches fields from legacy defaults to explicit-zero mode (bits `0x1F`) or triggers `S6K_ERR_INVALID_ARG` (unknown bits `0xE0`). Rebuilding and calling `s6k_antirepeat_desc_init()` is recommended.
  - `s6k_dx12_antirepeat_desc` grew additively from `88 B` (`v7.1.1`) to `92 B` (`v7.1.2+`, trailing `uint32_t value_mask`); DX12 entry points accept both `88 B` (legacy coercion) and `92 B` (`value_mask` honored).
  - `v7.1.4` dual-`struct_size` context descriptors (binary-compatible with `v7.0`–`v7.1.3` callers):
    - `s6k_dx12_context_desc`: accepts both `S6K_DX12_CONTEXT_DESC_SIZE_V70` (`40 B` on 64-bit) and current `sizeof(s6k_dx12_context_desc)` (`56 B` on 64-bit; appends `enable_dred`, `adapter_selector`).
    - `s6k_vk_standalone_desc`: accepts both `S6K_VK_STANDALONE_DESC_SIZE_V70` (`16 B` on 64-bit) and current `sizeof(s6k_vk_standalone_desc)` (`32 B` on 64-bit; appends `adapter_selector`, `enable_sync_validation`, `enable_device_fault`).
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

## Cutout Mip Chain Builders

- `s6k_plan_cutout_mip_chain()` expects `core_w x core_w` external inputs (`IN0/IN1/IN2`), repeated across quadrants when `core_w < size`.
- `s6k_plan_cutout_mip_chain_full()` expects full-size `size x size` mip-0 external inputs (`IN0/IN1/IN2`), cropping each quadrant into internal `core_w x core_w` tile work textures automatically when `core_w < size`.
