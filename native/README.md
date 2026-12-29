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
  - `v7.1.1` -> `v7.1.3` preserves `sizeof(s6k_antirepeat_desc)` (`232 B`, reusing prior tail padding byte 230 `_pad_ar[0]` for `value_mask`), `sizeof(s6k_surface_edit_desc)` (`160 B`), and `sizeof(s6k_dx12_detail_atlas_slot)` (`160 B`, with `flow_tex` fixed at offset `120`).
  - **`s6k_antirepeat_desc` byte 230 (`value_mask`) zero-init caveat:** Un-recompiled `v7.1.0`/`v7.1.1` callers MUST ensure their `s6k_antirepeat_desc` structs were zero-initialized (`memset(&d, 0, sizeof(d))` or `{0}`); non-zero garbage in byte 230 either switches fields from legacy defaults to explicit-zero mode (bits `0x1F`) or triggers `S6K_ERR_INVALID_ARG` (unknown bits `0xE0`). Rebuilding and calling `s6k_antirepeat_desc_init()` is recommended.
  - `s6k_dx12_antirepeat_desc` grew additively from `88 B` (`v7.1.1`) to `92 B` (`v7.1.2+`, trailing `uint32_t value_mask`); DX12 entry points accept both `88 B` (legacy coercion) and `92 B` (`value_mask` honored).
  - **Clean rebuild required** when upgrading from `v7.0.x` or `v7.1.0` GPU backend binaries (`Synth6K::vk` / `Synth6K::dx12` / `Synth6K::planner`) to `v7.1.1+`, as `v7.1` added `meso` outputs on `s6k_vk_bake_result` / `s6k_dx12_material_info` / `s6k_dx12_gltf_material_info` and `seed_u32` / `seamless` tail fields on runtime descriptors.
  - Use `s6k_antirepeat_desc_init()` (C11/Vulkan) or `s6k_dx12_antirepeat_desc_default()` (DX12) when zero values such as `flow_strength = 0.0f` must be honored verbatim.

## Cutout Mip Chain Builders

- `s6k_plan_cutout_mip_chain()` expects `core_w x core_w` external inputs (`IN0/IN1/IN2`), repeated across quadrants when `core_w < size`.
- `s6k_plan_cutout_mip_chain_full()` expects full-size `size x size` mip-0 external inputs (`IN0/IN1/IN2`), cropping each quadrant into internal `core_w x core_w` tile work textures automatically when `core_w < size`.
