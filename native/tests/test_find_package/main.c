/*
 * Standalone out-of-tree find_package(Synth6K 7.0 REQUIRED) smoke consumer.
 * Verifies installed headers, static libraries, and exported CMake targets
 * (Synth6K::core, Synth6K::planner, and optionally Synth6K::vk / Synth6K::dx12).
 */

#include <synth6k/synth6k.h>
#include <synth6k/s6k_planner.h>

#if defined(S6K_TEST_HAS_VK) && S6K_TEST_HAS_VK
  #include <synth6k/synth6k_vk.h>
#endif

#if defined(S6K_TEST_HAS_DX12) && S6K_TEST_HAS_DX12
  #include <synth6k/synth6k_dx12.h>
#endif

#include <stddef.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    /* 1. Synth6K::core (version, ABI safety, CRC32C, channel slots) */
    const uint32_t hdr_ver = (S6K_SDK_VERSION_MAJOR << 16)
                           | (S6K_SDK_VERSION_MINOR << 8)
                           | S6K_SDK_VERSION_PATCH;
    if (s6k_sdk_version_packed() != hdr_ver || hdr_ver != 0x070101u) {
        fprintf(stderr, "[FAIL] SDK version mismatch: lib=0x%06X hdr=0x%06X\n",
            s6k_sdk_version_packed(), hdr_ver);
        return 1;
    }
    if (s6k_preset_struct_size() != (uint32_t)sizeof(s6k_preset) ||
        !s6k_abi_compatible(S6K_CORE_ABI_VERSION, sizeof(s6k_preset)) ||
        s6k_abi_compatible(S6K_CORE_ABI_VERSION + 1u, sizeof(s6k_preset)) ||
        s6k_abi_compatible(S6K_CORE_ABI_VERSION, sizeof(s6k_preset) + 8u) ||
        offsetof(s6k_preset, allocator) >= offsetof(s6k_preset, has_meso)) {
        fprintf(stderr, "[FAIL] Core ABI contract check failed\n");
        return 1;
    }
    {
        s6k_preset* p = NULL;
        const uint8_t dummy[4] = { 0u, 0u, 0u, 0u };
        if (s6k_decode_checked(dummy, sizeof(dummy), NULL, S6K_CORE_ABI_VERSION + 1u, sizeof(s6k_preset), &p)
                != S6K_ERR_ABI_MISMATCH || p != NULL) {
            fprintf(stderr, "[FAIL] s6k_decode_checked did not reject mismatched ABI\n");
            return 1;
        }
    }

    const uint8_t check_vec[9] = { '1','2','3','4','5','6','7','8','9' };
    uint32_t crc = s6k_crc32c(check_vec, sizeof(check_vec));
    if (crc != 0xE3069283u) {
        fprintf(stderr, "[FAIL] CRC32C mismatch: 0x%08X\n", crc);
        return 1;
    }

    s6k_channel_slots slots;
    if (s6k_resolve_channel_slots(S6K_CHANNEL_METALLIC | S6K_CHANNEL_OPACITY, &slots) != S6K_OK ||
        slots.metallic_slot != 0 || slots.opacity_slot != 1) {
        fprintf(stderr, "[FAIL] s6k_resolve_channel_slots failed\n");
        return 1;
    }

    /* 2. Synth6K::planner */
    s6k_copy_layout_t lay;
    if (s6k_compute_copy_layout(S6K_TEX_FMT_RG8_UNORM, 3u, 5u, 1u, &lay) != S6K_OK ||
        lay.row_pitch_bytes != 8u || lay.vk_buffer_row_length != 4u) {
        fprintf(stderr, "[FAIL] s6k_compute_copy_layout failed\n");
        return 1;
    }

    uint32_t sub = s6k_dx12_calc_subresource(2u, 1u, 10u, 3u);
    if (sub != 12u) {
        fprintf(stderr, "[FAIL] s6k_dx12_calc_subresource failed\n");
        return 1;
    }

    /* 3. Optional Synth6K::vk */
    int has_vk = 0;
#if defined(S6K_TEST_HAS_VK) && S6K_TEST_HAS_VK
    if (s6k_vk_format_from_plan(S6K_TEX_FMT_BC7_RGBA_UNORM) != VK_FORMAT_BC7_UNORM_BLOCK) {
        fprintf(stderr, "[FAIL] s6k_vk_format_from_plan mismatch\n");
        return 1;
    }
    has_vk = 1;
#endif

    /* 4. Optional Synth6K::dx12 */
    int has_dx12 = 0;
#if defined(S6K_TEST_HAS_DX12) && S6K_TEST_HAS_DX12
    s6k_dx12_bake_options opts;
    s6k_dx12_bake_options_default(&opts);
    if (opts.struct_size != (uint32_t)sizeof(opts) || opts.size != 1024u) {
        fprintf(stderr, "[FAIL] s6k_dx12_bake_options_default mismatch\n");
        return 1;
    }
    has_dx12 = 1;
#endif

    printf("[PASS] find_package(Synth6K 7.0) consumer OK (core=1, planner=1, vk=%d, dx12=%d, crc=0x%08X)\n",
        has_vk, has_dx12, crc);
    return 0;
}
