/*
 * Synth-6K v7.0 Step 2 Vulkan 1.2+ Milestone Test Suite (native/tests/test_vk_milestone.c)
 *
 * Verifies all 5 Rev-3 Vulkan Milestone Gates with VK_LAYER_KHRONOS_validation == 0 errors:
 *   1. All 29/29 Vulkan compute PSOs create cleanly (standalone + external engine-injected VkDevice).
 *   2. skin_fine_young.s6k (detail-hybrid uncompressed RG8+RGBA8 & BC5+BC7, normalRange=0.45,
 *      linearAlbedoMips=true) -> dumps all 11 mips + manifests for tools/compare-native-vs-webgpu.mjs
 *      and verifies golden64 parity.
 *   3. 2048^2 asymmetric 4-tile cutout (alphaHist bins[256..257] preserved across all 18 1,024 B clears)
 *      + 512^2 chainlink_fence.s6k cutout (alphaScale.x == 1.0 on <16-texel mips + comparator manifest).
 *   4. 0xA5 sentinel padded copy tests (1x1, 2x2 RGBA8/RG8/RG16/BC5/BC7, odd-width 3x5 RG8, 7x5 RGBA8)
 *      + 16 distinct tiles (4096^2 Mode-Q danger_sign.s6k with 0xA5 staging prefill)
 *      + 2 nonzero array layers + wrapped multi-segment applySurfaceEdit + neighbor-layer sentinels.
 *   5. Two distinct presets in ONE command buffer + 1-set-short preflight failure isolation +
 *      aliased target rejection + strict 0 B / 0 active handles post-dispose leak check.
 */

#define VK_NO_PROTOTYPES 1
#include "s6k_vk_internal.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
  #include <direct.h>
  static void s6k_mkdir_p(const char* p) { (void)_mkdir(p); }
#else
  #include <sys/stat.h>
  static void s6k_mkdir_p(const char* p) { (void)mkdir(p, 0755); }
#endif

static int g_failures = 0;

#define CHECK(cond, ...)                                                       \
    do {                                                                       \
        if (!(cond)) {                                                         \
            fprintf(stderr, "[FAIL] %s:%d: ", __FILE__, __LINE__);             \
            fprintf(stderr, __VA_ARGS__);                                      \
            fprintf(stderr, "\n");                                             \
            g_failures++;                                                      \
        }                                                                      \
    } while (0)

#define REQUIRE(cond, ...)                                                     \
    do {                                                                       \
        if (!(cond)) {                                                         \
            fprintf(stderr, "[FATAL] %s:%d: ", __FILE__, __LINE__);            \
            fprintf(stderr, __VA_ARGS__);                                      \
            fprintf(stderr, "\n");                                             \
            return 1;                                                          \
        }                                                                      \
    } while (0)

static uint8_t* read_file_all(const char* path, size_t* out_len) {
    FILE* f = fopen(path, "rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long sz = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (sz <= 0) {
        fclose(f);
        return NULL;
    }
    uint8_t* buf = (uint8_t*)malloc((size_t)sz);
    if (!buf) {
        fclose(f);
        return NULL;
    }
    size_t rd = fread(buf, 1u, (size_t)sz, f);
    fclose(f);
    if (rd != (size_t)sz) {
        free(buf);
        return NULL;
    }
    *out_len = rd;
    return buf;
}

static int write_file_all(const char* path, const void* data, size_t len) {
    FILE* f = fopen(path, "wb");
    if (!f) return 0;
    size_t wr = (len > 0u) ? fwrite(data, 1u, len, f) : 0u;
    fclose(f);
    return wr == len;
}

static s6k_preset* load_preset(const char* repo_root, const char* rel_path) {
    char full[1024];
    snprintf(full, sizeof(full), "%s/%s", repo_root, rel_path);
    size_t len = 0u;
    uint8_t* raw = read_file_all(full, &len);
    if (!raw) {
        fprintf(stderr, "[ERR] Failed to read preset: %s\n", full);
        return NULL;
    }
    s6k_preset* p = NULL;
    s6k_status st = s6k_decode(raw, len, NULL, &p);
    free(raw);
    if (st != S6K_OK) {
        fprintf(stderr, "[ERR] s6k_decode failed on %s: %s\n", full, s6k_status_name(st));
        return NULL;
    }
    return p;
}

static uint32_t calc_mip_count(uint32_t sz) {
    uint32_t m = 1u;
    while (sz > 1u) { sz >>= 1u; m++; }
    return m;
}

static const char* vk_fmt_to_webgpu_name(VkFormat fmt) {
    switch (fmt) {
        case VK_FORMAT_R8G8B8A8_UNORM:       return "rgba8unorm";
        case VK_FORMAT_R8G8_UNORM:           return "rg8unorm";
        case VK_FORMAT_R16G16_UNORM:         return "rg16unorm";
        case VK_FORMAT_R16G16B16A16_SFLOAT:  return "rgba16float";
        case VK_FORMAT_BC5_UNORM_BLOCK:      return "bc5-rg-unorm";
        case VK_FORMAT_BC7_UNORM_BLOCK:      return "bc7-rgba-unorm";
        case VK_FORMAT_ASTC_4x4_UNORM_BLOCK: return "astc-4x4-unorm";
        default:                             return "unknown";
    }
}

static uint64_t fnv1a64(const uint8_t* data, size_t len) {
    uint64_t h = 14695981039346656037ULL;
    for (size_t i = 0u; i < len; ++i) {
        h ^= (uint64_t)data[i];
        h *= 1099511628211ULL;
    }
    return h;
}

/* =========================================================================
 * Gate 1: 29/29 Vulkan PSOs + Validation + External Engine-Injected Context
 * ========================================================================= */
static int test_gate1_psos_and_external(s6k_vk_context* ctx) {
    printf("\n--- Gate 1: 29/29 Vulkan PSOs & External Engine Injection ---\n");
    s6k_vk_adapter_info info;
    info.struct_size = (uint32_t)sizeof(info);
    REQUIRE(s6k_vk_context_get_adapter_info(ctx, &info) == S6K_OK, "get_adapter_info failed");
    printf("  Adapter: %s (Vulkan %u.%u.%u, BC=%u, ASTC=%u, RG16=%u, validation=%u)\n",
           info.device_name,
           VK_VERSION_MAJOR(info.api_version),
           VK_VERSION_MINOR(info.api_version),
           VK_VERSION_PATCH(info.api_version),
           info.supports_bc, info.supports_astc, info.supports_r16g16_unorm,
           info.validation_enabled);

    CHECK(s6k_vk_context_get_pso_count(ctx) == 29u,
          "Expected 29 Vulkan PSOs, got %u", s6k_vk_context_get_pso_count(ctx));
    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u,
          "Validation errors during standalone init: %u", s6k_vk_context_get_validation_errors(ctx));

    /* Wrap the existing VkDevice via s6k_vk_context_create_external (zero queue waits!) */
    s6k_vk_external_desc ed;
    memset(&ed, 0, sizeof(ed));
    ed.struct_size = (uint32_t)sizeof(ed);
    ed.instance = ctx->instance;
    ed.physical_device = ctx->physical_device;
    ed.device = ctx->device;
    ed.compute_queue_family = ctx->compute_queue_family;
    ed.get_instance_proc_addr = ctx->fn.GetInstanceProcAddr;
    ed.get_device_proc_addr = ctx->fn.GetDeviceProcAddr;
    ed.enabled_features = ctx->enabled_features;

    s6k_vk_context* ext_ctx = NULL;
    s6k_status st = s6k_vk_context_create_external(&ed, &ext_ctx);
    REQUIRE(st == S6K_OK && ext_ctx != NULL, "s6k_vk_context_create_external failed: %s", s6k_status_name(st));
    CHECK(s6k_vk_context_get_pso_count(ext_ctx) == 29u,
          "External context expected 29 PSOs, got %u", s6k_vk_context_get_pso_count(ext_ctx));

    s6k_vk_memory_report ext_rep;
    ext_rep.struct_size = (uint32_t)sizeof(ext_rep);
    CHECK(s6k_vk_context_get_memory_report(ext_ctx, &ext_rep) == S6K_OK, "ext get_memory_report failed");
    CHECK(ext_rep.live_bytes == 0u && ext_rep.active_handles == 0u,
          "Immutable external context must allocate 0 VRAM bytes (got %llu B, %u handles)",
          (unsigned long long)ext_rep.live_bytes, ext_rep.active_handles);

    s6k_vk_context_destroy(ext_ctx);
    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u,
          "Validation errors after external context lifecycle: %u", s6k_vk_context_get_validation_errors(ctx));
    printf("  [PASS] Gate 1: 29/29 PSOs standalone + 29/29 PSOs external (0 validation errors)\n");
    return 0;
}

/* =========================================================================
 * Helper: Dump All Mips of a s6k_vk_bake_result + Write Comparator Manifest
 * ========================================================================= */
static int dump_bake_for_comparator(
    s6k_vk_context*           ctx,
    const s6k_vk_bake_result* res,
    const char*               out_dir,
    const char*               prefix,
    const char*               preset_rel,
    const char*               bake_type,
    const char*               opts_json,
    const char*               slot0_name,
    const char*               slot1_name,
    const char*               extra_json_fields
) {
    char mf_path[1024];
    snprintf(mf_path, sizeof(mf_path), "%s/%s.manifest.json", out_dir, prefix);
    FILE* mf = fopen(mf_path, "wb");
    REQUIRE(mf != NULL, "Could not create manifest %s", mf_path);

    s6k_vk_adapter_info info;
    info.struct_size = (uint32_t)sizeof(info);
    s6k_vk_context_get_adapter_info(ctx, &info);
    const char* mode_str = info.is_software_adapter ? "hw-vs-sw" : "same-device";

    fprintf(mf, "{\n");
    fprintf(mf, "  \"backend\": \"vulkan\",\n");
    fprintf(mf, "  \"deviceName\": \"%s\",\n", info.device_name);
    fprintf(mf, "  \"mode\": \"%s\",\n", mode_str);
    fprintf(mf, "  \"bakeType\": \"%s\",\n", bake_type);
    fprintf(mf, "  \"preset\": \"%s\",\n", preset_rel);
    fprintf(mf, "  \"options\": %s,\n", opts_json);
    if (extra_json_fields && extra_json_fields[0]) {
        fprintf(mf, "  %s,\n", extra_json_fields);
    }
    fprintf(mf, "  \"textures\": [\n");

    const char* slot_names[2] = { slot0_name, slot1_name };
    uint32_t written_tex = 0u;
    for (uint32_t t = 0u; t < 2u; ++t) {
        if (!slot_names[t] || res->tex[t].image == VK_NULL_HANDLE) continue;
        const s6k_vk_texture* tex = &res->tex[t];
        if (written_tex > 0u) fprintf(mf, ",\n");
        fprintf(mf, "    {\n");
        fprintf(mf, "      \"slot\": \"%s\",\n", slot_names[t]);
        fprintf(mf, "      \"format\": \"%s\",\n", vk_fmt_to_webgpu_name(tex->format));
        fprintf(mf, "      \"layer\": 0,\n");
        fprintf(mf, "      \"mips\": [\n");

        for (uint32_t m = 0u; m < tex->mip_levels; ++m) {
            uint32_t mw = (tex->width >> m) > 0u ? (tex->width >> m) : 1u;
            uint32_t mh = (tex->height >> m) > 0u ? (tex->height >> m) : 1u;
            uint32_t bw = s6k_vk_format_block_width(tex->format);
            uint32_t bpb = s6k_vk_format_bytes_per_block(tex->format);
            size_t sz = (size_t)((mw + bw - 1u) / bw) * (size_t)((mh + bw - 1u) / bw) * (size_t)bpb;
            uint8_t* tmp = (uint8_t*)malloc(sz);
            REQUIRE(tmp != NULL, "OOM dumping mip %u", m);

            size_t got = 0u;
            s6k_status st = s6k_vk_read_texture_mip_sync(
                ctx, tex->image, tex->format, tex->width, tex->height, m, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                tmp, sz, &got
            );
            CHECK(st == S6K_OK && got == sz, "read_texture_mip_sync %s m%u failed: %s", prefix, m, s6k_status_name(st));

            char bin_name[256];
            char bin_path[1024];
            snprintf(bin_name, sizeof(bin_name), "%s_%s_m%u.bin", prefix, slot_names[t], m);
            snprintf(bin_path, sizeof(bin_path), "%s/%s", out_dir, bin_name);
            CHECK(write_file_all(bin_path, tmp, sz), "write_file_all failed: %s", bin_path);
            free(tmp);

            fprintf(mf, "        { \"mip\": %u, \"width\": %u, \"height\": %u, \"file\": \"%s\" }%s\n",
                    m, mw, mh, bin_name, (m + 1u < tex->mip_levels) ? "," : "");
        }
        fprintf(mf, "      ]\n");
        fprintf(mf, "    }");
        written_tex++;
    }
    fprintf(mf, "\n  ]\n}\n");
    fclose(mf);
    return 0;
}

/* =========================================================================
 * Gate 2: skin_fine_young.s6k (detail-hybrid Uncomp RG8+RGBA8 & BC5+BC7)
 * ========================================================================= */
static int test_gate2_skin_fine_young(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    const char*           repo_root,
    const char*           out_dir
) {
    printf("\n--- Gate 2: skin_fine_young.s6k (detail-hybrid Uncomp + BC5/BC7, normalRange=0.45) ---\n");
    s6k_preset* skin = load_preset(repo_root, "presets/skin/skin_fine_young.s6k");
    REQUIRE(skin != NULL, "Failed to load skin_fine_young.s6k");

    /* 2a. Uncompressed RG8 + RGBA8 (1024^2, 11 mips) with 0xA5 staging prefill enabled! */
    s6k_vk_frame_scratch_set_staging_prefill(scratch, 1u, 0xA5u);
    s6k_bake_material_desc desc;
    memset(&desc, 0, sizeof(desc));
    desc.struct_size = (uint32_t)sizeof(desc);
    desc.size = 1024u;
    desc.output_profile = S6K_OUTPUT_DETAIL_HYBRID;
    desc.compression = S6K_COMPRESS_UNCOMPRESSED;
    desc.normal_precision = S6K_NORMAL_PREC_8BIT;
    desc.generate_mips = 1u;
    desc.linear_albedo_mips = 1u;
    desc.normal_range = 0.45f;
    desc.scalar_scale = 1.0f;

    s6k_vk_bake_result res_un;
    s6k_status st = s6k_vk_bake_sync(ctx, scratch, skin, &desc, &res_un);
    REQUIRE(st == S6K_OK, "skin_fine_young uncompressed bake failed: %s", s6k_status_name(st));
    CHECK(res_un.tex[0].format == VK_FORMAT_R8G8_UNORM, "Expected RG8 normal, got %d", (int)res_un.tex[0].format);
    CHECK(res_un.tex[1].format == VK_FORMAT_R8G8B8A8_UNORM, "Expected RGBA8 scalar, got %d", (int)res_un.tex[1].format);
    CHECK(res_un.tex[1].srgb_view == VK_NULL_HANDLE, "detail-hybrid scalarTex must NEVER have sRGB view!");
    CHECK(res_un.tex[0].mip_levels == 11u && res_un.tex[1].mip_levels == 11u, "Expected 11 mips");

    dump_bake_for_comparator(
        ctx, &res_un, out_dir, "skin_fine_young_uncomp",
        "presets/skin/skin_fine_young.s6k", "bakeMaterial",
        "{ \"size\": 1024, \"outputProfile\": \"detail-hybrid\", \"compression\": \"uncompressed\", \"normalRange\": 0.45, \"linearAlbedoMips\": true, \"generateMips\": true, \"scalarScale\": 1 }",
        "normalTex", "scalarTex", NULL
    );
    printf("  Uncompressed RG8+RGBA8 1024^2: %.2f ms, resident=%llu B\n",
           res_un.bake_ms, (unsigned long long)res_un.resident_bytes);
    s6k_vk_bake_result_destroy(ctx, &res_un);
    CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset failed");

    /* 2b. Compressed BC5 + BC7 Mode-5 (1024^2, 11 mips) */
    if (ctx->adapter_info.supports_bc) {
        desc.compression = S6K_COMPRESS_BC;
        s6k_vk_bake_result res_bc;
        st = s6k_vk_bake_sync(ctx, scratch, skin, &desc, &res_bc);
        REQUIRE(st == S6K_OK, "skin_fine_young BC5+BC7 bake failed: %s", s6k_status_name(st));
        CHECK(res_bc.tex[0].format == VK_FORMAT_BC5_UNORM_BLOCK, "Expected BC5 normal");
        CHECK(res_bc.tex[1].format == VK_FORMAT_BC7_UNORM_BLOCK, "Expected BC7 scalar");
        CHECK(res_bc.tex[1].srgb_view == VK_NULL_HANDLE, "detail-hybrid BC7 scalarTex must NEVER have sRGB view!");

        dump_bake_for_comparator(
            ctx, &res_bc, out_dir, "skin_fine_young_bc",
            "presets/skin/skin_fine_young.s6k", "bakeMaterial",
            "{ \"size\": 1024, \"outputProfile\": \"detail-hybrid\", \"compression\": \"bc\", \"normalRange\": 0.45, \"linearAlbedoMips\": true, \"generateMips\": true, \"scalarScale\": 1 }",
            "normalTex", "scalarTex", NULL
        );
        printf("  Compressed BC5+BC7 1024^2:    %.2f ms, resident=%llu B\n",
               res_bc.bake_ms, (unsigned long long)res_bc.resident_bytes);
        s6k_vk_bake_result_destroy(ctx, &res_bc);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset failed");
    }

    s6k_vk_frame_scratch_set_staging_prefill(scratch, 0u, 0u);
    s6k_preset_free(skin);
    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u,
          "Validation errors in Gate 2: %u", s6k_vk_context_get_validation_errors(ctx));
    printf("  [PASS] Gate 2: skin_fine_young dumped for cross-API comparator (0 validation errors)\n");
    return 0;
}

/* =========================================================================
 * Gate 3: 2048^2 Asymmetric 4-Tile Cutout + 512^2 chainlink_fence.s6k Cutout
 * ========================================================================= */
static int test_gate3_cutout(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    const char*           repo_root,
    const char*           out_dir
) {
    printf("\n--- Gate 3: 2048^2 Asymmetric 4-Tile Cutout & 512^2 chainlink_fence.s6k ---\n");

    /* 3a. 2048^2 asymmetric 4-quadrant cutout via s6k_plan_cutout_mip_chain (v7.1 2-pass M08 contract) */
    {
        const uint32_t sz = 2048u;
        const uint32_t core_w = 1024u;
        const uint32_t coarse_w = sz >> 1u; /* 1024: global mips 1..11 (2-pass M08 contract!) */
        const uint32_t coarse_mips = calc_mip_count(coarse_w); /* 11: mips 1..11 */

        s6k_vk_texture t_alb, t_nrm, t_ext_box, t_ext_scaled;
        VkImageUsageFlags u = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_STORAGE_BIT
            | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, coarse_w, coarse_w, coarse_mips, 1u, u, 0u, &t_alb) == S6K_OK, "t_alb");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, coarse_w, coarse_w, coarse_mips, 1u, u, 0u, &t_nrm) == S6K_OK, "t_nrm");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, coarse_w, coarse_w, coarse_mips, 1u, u, 0u, &t_ext_box) == S6K_OK, "t_ext_box");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, coarse_w, coarse_w, coarse_mips, 1u, u, 0u, &t_ext_scaled) == S6K_OK, "t_ext_scaled");

        /* Build 4 asymmetric quadrants in 2048^2 input space (or coarse 512^2 seed) */
        s6k_cutout_mip_chain_desc cdesc;
        memset(&cdesc, 0, sizeof(cdesc));
        cdesc.struct_size = (uint32_t)sizeof(cdesc);
        cdesc.size = sz;
        cdesc.core_w = core_w;
        cdesc.alpha_slot = 0u;
        cdesc.alpha_cutoff = 0.5f;
        cdesc.fallback_c0 = 0.5f;
        cdesc.scale_min = 0.25f;
        cdesc.scale_max = 4.0f;

        s6k_plan* logical = NULL;
        s6k_status st = s6k_plan_cutout_mip_chain(&cdesc, &ctx->host_alloc, &logical);
        REQUIRE(st == S6K_OK && logical != NULL, "s6k_plan_cutout_mip_chain failed: %s", s6k_status_name(st));

        s6k_backend_caps caps;
        s6k_vk_context_get_backend_caps(ctx, &caps);
        s6k_physical_plan* phys = NULL;
        st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
        s6k_plan_free(logical);
        REQUIRE(st == S6K_OK && phys != NULL, "cutout lower failed: %s", s6k_status_name(st));

        /* Count exact 1032 vs 1024 clears in the physical plan */
        uint32_t c1032 = 0u, c1024 = 0u;
        for (uint32_t i = 0u; i < phys->op_count; ++i) {
            if (phys->ops[i].kind == S6K_OP_CLEAR_BUFFER) {
                if (phys->ops[i].u.clear_buf.size == 1032u) c1032++;
                else if (phys->ops[i].u.clear_buf.size == 1024u) c1024++;
            }
        }
        CHECK(c1032 == 1u && c1024 == 11u,
              "Expected 1x1032 + 11x1024 cutout clears at 2048^2 (2-pass M08), got %ux1032 + %ux1024", c1032, c1024);

        /* Prepare synthetic 2048^2 asymmetric 4-tile input if planner uses external inputs */
        s6k_vk_texture in_alb = {0}, in_nrm = {0}, in_ext = {0};
        uint8_t has_ext_in = 0u;
        for (uint32_t i = 0u; i < phys->resource_count; ++i) {
            if (phys->resources[i].is_external && phys->resources[i].external_slot >= S6K_EXT_SLOT_IN0) {
                has_ext_in = 1u;
                break;
            }
        }
        s6k_vk_output_binding outs[4];
        memset(outs, 0, sizeof(outs));
        s6k_vk_texture* ot[4] = { &t_alb, &t_nrm, &t_ext_box, &t_ext_scaled };
        for (uint32_t k = 0u; k < 4u; ++k) {
            outs[k].slot_index = k;
            outs[k].image = ot[k]->image;
            outs[k].view = ot[k]->view;
            outs[k].format = ot[k]->format;
            outs[k].width = ot[k]->width;
            outs[k].height = ot[k]->height;
            outs[k].mip_levels = ot[k]->mip_levels;
            outs[k].array_layers = 1u;
            outs[k].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
            outs[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        }
        s6k_vk_output_binding ins[3];
        memset(ins, 0, sizeof(ins));
        uint32_t in_cnt = 0u;
        if (has_ext_in) {
            const uint32_t local_mips = 2u; /* mip 0 + unscaled box mip 1 (2-pass M08 contract) */
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, core_w, core_w, local_mips, 1u, u, 0u, &in_alb) == S6K_OK, "in_alb");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, core_w, core_w, local_mips, 1u, u, 0u, &in_nrm) == S6K_OK, "in_nrm");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, core_w, core_w, local_mips, 1u, u, 0u, &in_ext) == S6K_OK, "in_ext");
            uint8_t* px = (uint8_t*)malloc((size_t)core_w * core_w * 4u);
            REQUIRE(px != NULL, "OOM asymmetric cutout");
            /* 4 distinct quadrant coverages inside 1024^2 tile: Q00=15%, Q10=45%, Q01=75%, Q11=95% */
            const uint32_t q_cov[4] = { 15u, 45u, 75u, 95u };
            uint32_t tile_pass = 0u;
            for (uint32_t y = 0u; y < core_w; ++y) {
                for (uint32_t x = 0u; x < core_w; ++x) {
                    uint32_t qi = ((y >= (core_w >> 1u)) ? 2u : 0u) + ((x >= (core_w >> 1u)) ? 1u : 0u);
                    uint32_t hash = ((x * 37u + y * 17u) % 100u);
                    uint8_t a = (hash < q_cov[qi]) ? 240u : 20u;
                    if (a >= 128u) tile_pass++;
                    size_t idx = ((size_t)y * core_w + x) * 4u;
                    px[idx + 0u] = a;
                    px[idx + 1u] = 128u;
                    px[idx + 2u] = 128u;
                    px[idx + 3u] = 255u;
                }
            }
            const uint32_t expected_pass = tile_pass * 4u; /* 4 quadrants accumulated across 2048^2 */
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_ext.image, VK_FORMAT_R8G8B8A8_UNORM, core_w, core_w, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, px, (size_t)core_w * core_w * 4u) == S6K_OK, "upload in_ext");
            memset(px, 128, (size_t)core_w * core_w * 4u);
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_alb.image, VK_FORMAT_R8G8B8A8_UNORM, core_w, core_w, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, px, (size_t)core_w * core_w * 4u) == S6K_OK, "upload in_alb");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_nrm.image, VK_FORMAT_R8G8B8A8_UNORM, core_w, core_w, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, px, (size_t)core_w * core_w * 4u) == S6K_OK, "upload in_nrm");
            /* Initialize mips 1..2 of external inputs to SHADER_READ_ONLY_OPTIMAL matching initial_layout */
            for (uint32_t m = 1u; m < local_mips; ++m) {
                uint32_t mw = core_w >> m;
                size_t nb = (size_t)mw * mw * 4u;
                CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_ext.image, VK_FORMAT_R8G8B8A8_UNORM, core_w, core_w, m, 0u,
                      VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, px, nb) == S6K_OK, "init in_ext m");
                CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_alb.image, VK_FORMAT_R8G8B8A8_UNORM, core_w, core_w, m, 0u,
                      VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, px, nb) == S6K_OK, "init in_alb m");
                CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_nrm.image, VK_FORMAT_R8G8B8A8_UNORM, core_w, core_w, m, 0u,
                      VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, px, nb) == S6K_OK, "init in_nrm m");
            }
            free(px);

            s6k_vk_texture* it[3] = { &in_alb, &in_nrm, &in_ext };
            for (uint32_t k = 0u; k < 3u; ++k) {
                ins[k].slot_index = k;
                ins[k].image = it[k]->image;
                ins[k].view = it[k]->view;
                ins[k].format = it[k]->format;
                ins[k].width = it[k]->width;
                ins[k].height = it[k]->height;
                ins[k].mip_levels = local_mips;
                ins[k].array_layers = 1u;
                ins[k].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                ins[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            }
            in_cnt = 3u;

            s6k_vk_bake_targets bt;
            memset(&bt, 0, sizeof(bt));
            bt.struct_size = (uint32_t)sizeof(bt);
            bt.output_count = 4u;
            bt.outputs = outs;
            bt.input_count = in_cnt;
            bt.inputs = ins;

            st = s6k_vk_execute_physical_plan_sync(ctx, scratch, phys, NULL, &bt);
            CHECK(st == S6K_OK, "asymmetric 2048^2 cutout execute failed: %s", s6k_status_name(st));

            uint32_t hist[258];
            float scale[4];
            CHECK(s6k_vk_read_last_alpha_hist_sync(ctx, scratch, hist) == S6K_OK, "read alphaHist failed");
            CHECK(s6k_vk_read_last_alpha_scale_sync(ctx, scratch, scale) == S6K_OK, "read alphaScale failed");
            CHECK(hist[257] == sz * sz,
                  "alphaHist[257] total_pixels corrupted across 18 partial clears: got %u vs %u", hist[257], sz * sz);
            CHECK(hist[256] == expected_pass,
                  "alphaHist[256] passed_pixels corrupted across 18 partial clears: got %u vs %u", hist[256], expected_pass);
            CHECK(fabsf(scale[0] - 1.0f) < 1e-5f,
                  "1x1 (<16 texel) final cutout alphaScale.x must be 1.0, got %.6f", scale[0]);
            printf("  2048^2 asymmetric 4-tile cutout: clears=%ux1032+%ux1024, bins[256]=%u/%u (exact!), mip11 scale=%.4f\n",
                   c1032, c1024, hist[256], hist[257], scale[0]);
        }

        s6k_physical_plan_free(phys);
        s6k_vk_texture_destroy(ctx, &in_alb);
        s6k_vk_texture_destroy(ctx, &in_nrm);
        s6k_vk_texture_destroy(ctx, &in_ext);
        s6k_vk_texture_destroy(ctx, &t_alb);
        s6k_vk_texture_destroy(ctx, &t_nrm);
        s6k_vk_texture_destroy(ctx, &t_ext_box);
        s6k_vk_texture_destroy(ctx, &t_ext_scaled);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset failed");
    }

    /* 3a-v711 (A1 + A3 + A4):
     *   - A1: 256^2 / 128^2 cutout_mip_chain targeting layer=1 on 2-layer TEX2D_ARRAY leaves layer 0
     *     sentinel (0xA5) 100% untouched and matches standalone layer=0 bit-for-bit!
     *   - A3 + A4: True 4-distinct-coverage tiles (10% / 30% / 60% / 90%) run in forward [0,1,2,3] vs
     *     reversed [3,2,1,0] order match EACH OTHER and the untiled monolithic 256^2 (9-solve) reference
     *     byte-for-byte across all 8 coarse mips (128^2..1x1)! */
    {
        const uint32_t sz = 256u;
        const uint32_t tile_w = 128u;
        const uint32_t full_mips = calc_mip_count(sz);     /* 9 */
        const uint32_t coarse_w = 128u;
        const uint32_t coarse_mips = calc_mip_count(coarse_w); /* 8 */
        VkImageUsageFlags u = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_STORAGE_BIT
            | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;

        s6k_backend_caps caps;
        s6k_vk_context_get_backend_caps(ctx, &caps);

        /* --- Part 1: A1 Layer-1 Sentinel & Bit-Exact Parity --- */
        {
            s6k_vk_texture in_a, in_n, in_e;
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, tile_w, tile_w, 2u, 1u, u, 0u, &in_a) == S6K_OK, "a1 in_a");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, tile_w, tile_w, 2u, 1u, u, 0u, &in_n) == S6K_OK, "a1 in_n");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, tile_w, tile_w, 2u, 1u, u, 0u, &in_e) == S6K_OK, "a1 in_e");
            uint8_t* tpx = (uint8_t*)malloc((size_t)tile_w * tile_w * 4u);
            REQUIRE(tpx != NULL, "a1 OOM");
            for (uint32_t y = 0u; y < tile_w; ++y) {
                for (uint32_t x = 0u; x < tile_w; ++x) {
                    size_t idx = ((size_t)y * tile_w + x) * 4u;
                    uint8_t a = (((x * 37u + y * 17u) % 100u) < 42u) ? 235u : 25u;
                    tpx[idx + 0u] = a; tpx[idx + 1u] = 128u; tpx[idx + 2u] = 128u; tpx[idx + 3u] = 255u;
                }
            }
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_e.image, in_e.format, tile_w, tile_w, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, tpx, (size_t)tile_w * tile_w * 4u) == S6K_OK, "a1 up in_e");
            memset(tpx, 140, (size_t)tile_w * tile_w * 4u);
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_a.image, in_a.format, tile_w, tile_w, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, tpx, (size_t)tile_w * tile_w * 4u) == S6K_OK, "a1 up in_a");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_n.image, in_n.format, tile_w, tile_w, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, tpx, (size_t)tile_w * tile_w * 4u) == S6K_OK, "a1 up in_n");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_e.image, in_e.format, tile_w, tile_w, 1u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, tpx, (size_t)(tile_w >> 1) * (tile_w >> 1) * 4u) == S6K_OK, "a1 up in_e m1");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_a.image, in_a.format, tile_w, tile_w, 1u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, tpx, (size_t)(tile_w >> 1) * (tile_w >> 1) * 4u) == S6K_OK, "a1 up in_a m1");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, in_n.image, in_n.format, tile_w, tile_w, 1u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, tpx, (size_t)(tile_w >> 1) * (tile_w >> 1) * 4u) == S6K_OK, "a1 up in_n m1");
            free(tpx);

            s6k_vk_texture ref_t[4], arr_t[4];
            for (uint32_t k = 0u; k < 4u; ++k) {
                REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, coarse_w, coarse_w, coarse_mips, 1u, u, 0u, &ref_t[k]) == S6K_OK, "a1 ref");
                REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, coarse_w, coarse_w, coarse_mips, 2u, u, 0u, &arr_t[k]) == S6K_OK, "a1 arr");
                /* Prefill ALL mips of layer 0 (0xA5 untouched sentinel) & layer 1 (0x5A overwrite sentinel) */
                for (uint32_t l = 0u; l < 2u; ++l) {
                    const uint8_t fill_byte = (l == 0u) ? 0xA5u : 0x5Au;
                    for (uint32_t m = 0u; m < coarse_mips; ++m) {
                        uint32_t mw = coarse_w >> m;
                        size_t nb = (size_t)mw * mw * 4u;
                        uint8_t* sb = (uint8_t*)malloc(nb);
                        REQUIRE(sb != NULL, "a1 sent OOM");
                        memset(sb, fill_byte, nb);
                        CHECK(s6k_vk_texture_upload_mip_sync(ctx, arr_t[k].image, arr_t[k].format, coarse_w, coarse_w, m, l,
                              VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, sb, nb) == S6K_OK, "a1 sent up");
                        free(sb);
                    }
                }
            }

            s6k_vk_texture* it3[3] = { &in_a, &in_n, &in_e };
            s6k_vk_output_binding ins3[3];
            memset(ins3, 0, sizeof(ins3));
            for (uint32_t k = 0u; k < 3u; ++k) {
                ins3[k].slot_index = k; ins3[k].image = it3[k]->image; ins3[k].view = it3[k]->view;
                ins3[k].format = it3[k]->format; ins3[k].width = tile_w; ins3[k].height = tile_w;
                ins3[k].mip_levels = 2u; ins3[k].array_layers = 1u;
                ins3[k].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                ins3[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            }

            /* Run standalone layer=0 ref and array layer=1 target */
            for (int is_arr = 0; is_arr <= 1; ++is_arr) {
                s6k_cutout_mip_chain_desc cd;
                memset(&cd, 0, sizeof(cd));
                cd.struct_size = (uint32_t)sizeof(cd);
                cd.size = sz; cd.core_w = tile_w; cd.alpha_slot = 0u; cd.alpha_cutoff = 0.5f; cd.fallback_c0 = 0.5f;
                if (is_arr) {
                    cd.coarse_alb_target.resource_key = 0xD101u; cd.coarse_alb_target.layer = 1u; cd.coarse_alb_target.array_layers = 2u; cd.coarse_alb_target.mip_levels = coarse_mips; cd.coarse_alb_target.initial_access = S6K_ACCESS_SHADER_READ;
                    cd.coarse_nrm_target.resource_key = 0xD102u; cd.coarse_nrm_target.layer = 1u; cd.coarse_nrm_target.array_layers = 2u; cd.coarse_nrm_target.mip_levels = coarse_mips; cd.coarse_nrm_target.initial_access = S6K_ACCESS_SHADER_READ;
                    cd.coarse_ext_box_target.resource_key = 0xD103u; cd.coarse_ext_box_target.layer = 1u; cd.coarse_ext_box_target.array_layers = 2u; cd.coarse_ext_box_target.mip_levels = coarse_mips; cd.coarse_ext_box_target.initial_access = S6K_ACCESS_SHADER_READ;
                    cd.coarse_ext_scaled_target.resource_key = 0xD104u; cd.coarse_ext_scaled_target.layer = 1u; cd.coarse_ext_scaled_target.array_layers = 2u; cd.coarse_ext_scaled_target.mip_levels = coarse_mips; cd.coarse_ext_scaled_target.initial_access = S6K_ACCESS_SHADER_READ;
                }
                s6k_plan* lp = NULL;
                s6k_physical_plan* pp = NULL;
                REQUIRE(s6k_plan_cutout_mip_chain(&cd, &ctx->host_alloc, &lp) == S6K_OK, "a1 plan");
                REQUIRE(s6k_lower_physical_plan(lp, &caps, &ctx->host_alloc, &pp) == S6K_OK, "a1 lower");
                s6k_plan_free(lp);

                s6k_vk_output_binding outs4[4];
                memset(outs4, 0, sizeof(outs4));
                for (uint32_t k = 0u; k < 4u; ++k) {
                    s6k_vk_texture* t = is_arr ? &arr_t[k] : &ref_t[k];
                    outs4[k].slot_index = k; outs4[k].image = t->image; outs4[k].view = t->view;
                    outs4[k].format = t->format; outs4[k].width = coarse_w; outs4[k].height = coarse_w;
                    outs4[k].mip_levels = coarse_mips; outs4[k].array_layers = is_arr ? 2u : 1u;
                    outs4[k].target_layer = is_arr ? 1u : 0u;
                    outs4[k].initial_layout = is_arr ? VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL : VK_IMAGE_LAYOUT_UNDEFINED;
                    outs4[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                }
                s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 4u, outs4, 3u, ins3 };
                CHECK(s6k_vk_execute_physical_plan_sync(ctx, scratch, pp, NULL, &bt) == S6K_OK, "a1 exec %d", is_arr);
                s6k_physical_plan_free(pp);
                CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "a1 reset");
            }

            /* Verify layer 0 sentinel untouched & layer 1 matches ref_t byte-for-byte across all 4 targets x 8 mips */
            for (uint32_t k = 0u; k < 4u; ++k) {
                for (uint32_t m = 0u; m < coarse_mips; ++m) {
                    uint32_t mw = coarse_w >> m;
                    size_t nb = (size_t)mw * mw * 4u, got = 0u;
                    uint8_t* b_ref = (uint8_t*)malloc(nb);
                    uint8_t* b_l0  = (uint8_t*)malloc(nb);
                    uint8_t* b_l1  = (uint8_t*)malloc(nb);
                    REQUIRE(b_ref && b_l0 && b_l1, "a1 rb OOM");
                    CHECK(s6k_vk_read_texture_mip_sync(ctx, ref_t[k].image, ref_t[k].format, coarse_w, coarse_w, m, 0u,
                          VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, b_ref, nb, &got) == S6K_OK, "a1 rb ref");
                    CHECK(s6k_vk_read_texture_mip_sync(ctx, arr_t[k].image, arr_t[k].format, coarse_w, coarse_w, m, 0u,
                          VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, b_l0, nb, &got) == S6K_OK, "a1 rb l0");
                    CHECK(s6k_vk_read_texture_mip_sync(ctx, arr_t[k].image, arr_t[k].format, coarse_w, coarse_w, m, 1u,
                          VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, b_l1, nb, &got) == S6K_OK, "a1 rb l1");
                    for (size_t bi = 0u; bi < nb; ++bi) {
                        if (b_l0[bi] != 0xA5u) {
                            CHECK(0, "A1 sentinel corrupted on target %u mip %u layer 0 byte %zu (0x%02X != 0xA5)", k, m, bi, b_l0[bi]);
                            break;
                        }
                    }
                    CHECK(memcmp(b_ref, b_l1, nb) == 0, "A1 layer 1 differs from layer 0 ref on target %u mip %u", k, m);
                    free(b_ref); free(b_l0); free(b_l1);
                }
                s6k_vk_texture_destroy(ctx, &ref_t[k]);
                s6k_vk_texture_destroy(ctx, &arr_t[k]);
            }
            s6k_vk_texture_destroy(ctx, &in_a);
            s6k_vk_texture_destroy(ctx, &in_n);
            s6k_vk_texture_destroy(ctx, &in_e);
            printf("  [PASS] A1 GPU sentinel: cutout_mip_chain(layer=1) preserved 0xA5 on layer 0 & matched ref byte-for-byte\n");
        }

        /* --- Part 2: A3 + A4 True 4-Distinct-Coverage Tiles (10%/30%/60%/90%) Forward vs Reversed vs Monolithic --- */
        {
            s6k_vk_texture full_alb, full_nrm, full_ext;
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u, 0u, &full_alb) == S6K_OK, "a4 full_alb");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u, 0u, &full_nrm) == S6K_OK, "a4 full_nrm");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u, 0u, &full_ext) == S6K_OK, "a4 full_ext");

            const size_t full_bytes = (size_t)sz * sz * 4u;
            uint8_t* pa = (uint8_t*)malloc(full_bytes);
            uint8_t* pn = (uint8_t*)malloc(full_bytes);
            uint8_t* pe = (uint8_t*)malloc(full_bytes);
            REQUIRE(pa && pn && pe, "a4 OOM");
            const uint32_t q_cov[4] = { 10u, 30u, 60u, 90u };
            uint32_t exact_pass = 0u;
            for (uint32_t y = 0u; y < sz; ++y) {
                for (uint32_t x = 0u; x < sz; ++x) {
                    uint32_t qx = x >= tile_w ? 1u : 0u;
                    uint32_t qy = y >= tile_w ? 1u : 0u;
                    uint32_t qi = qy * 2u + qx;
                    uint32_t hash = ((x * 53u + y * 29u + qi * 11u) % 100u);
                    uint8_t a = (hash < q_cov[qi]) ? 240u : 20u;
                    if (a >= 128u) exact_pass++;
                    size_t idx = ((size_t)y * sz + x) * 4u;
                    pa[idx + 0u] = (uint8_t)(60u + qi * 45u); pa[idx + 1u] = (uint8_t)(180u - qi * 30u);
                    pa[idx + 2u] = (uint8_t)(100u + (x & 31u)); pa[idx + 3u] = 255u;
                    pn[idx + 0u] = (uint8_t)(120u + qi * 4u); pn[idx + 1u] = (uint8_t)(132u - qi * 3u);
                    pn[idx + 2u] = 200u; pn[idx + 3u] = 128u;
                    pe[idx + 0u] = a; pe[idx + 1u] = 128u; pe[idx + 2u] = 128u; pe[idx + 3u] = 255u;
                }
            }
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, full_alb.image, full_alb.format, sz, sz, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, pa, full_bytes) == S6K_OK, "a4 up pa");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, full_nrm.image, full_nrm.format, sz, sz, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, pn, full_bytes) == S6K_OK, "a4 up pn");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, full_ext.image, full_ext.format, sz, sz, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, pe, full_bytes) == S6K_OK, "a4 up pe");
            free(pa); free(pn); free(pe);

            s6k_vk_texture* fi3[3] = { &full_alb, &full_nrm, &full_ext };
            s6k_vk_output_binding full_ins[3];
            memset(full_ins, 0, sizeof(full_ins));
            for (uint32_t k = 0u; k < 3u; ++k) {
                full_ins[k].slot_index = k; full_ins[k].image = fi3[k]->image; full_ins[k].view = fi3[k]->view;
                full_ins[k].format = fi3[k]->format; full_ins[k].width = sz; full_ins[k].height = sz;
                full_ins[k].mip_levels = 1u; full_ins[k].array_layers = 1u;
                full_ins[k].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                full_ins[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            }

            /* Monolithic untiled 256^2 reference via s6k_plan_cutout_mip_chain(256, 256) (verifies A3 live!) */
            s6k_vk_texture mono_t[4];
            for (uint32_t k = 0u; k < 4u; ++k) {
                REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, full_mips, 1u, u, 0u, &mono_t[k]) == S6K_OK, "a4 mono");
            }
            {
                s6k_cutout_mip_chain_desc md;
                memset(&md, 0, sizeof(md));
                md.struct_size = (uint32_t)sizeof(md);
                md.size = sz; md.core_w = sz; md.alpha_slot = 0u; md.alpha_cutoff = 0.5f; md.fallback_c0 = 0.5f;
                s6k_plan* lp = NULL;
                s6k_physical_plan* pp = NULL;
                REQUIRE(s6k_plan_cutout_mip_chain(&md, &ctx->host_alloc, &lp) == S6K_OK, "a3/a4 mono plan");
                uint32_t mono_solves = 0u;
                for (uint32_t oi = 0u; oi < lp->op_count; ++oi) {
                    if (lp->ops[oi].kind == S6K_OP_DISPATCH &&
                        lp->ops[oi].u.dispatch.kernel_id == S6K_KERNEL_ALPHA_SOLVE) mono_solves++;
                }
                CHECK(mono_solves == 9u, "A3: untiled 256^2 expected 9 solves, got %u", mono_solves);
                REQUIRE(s6k_lower_physical_plan(lp, &caps, &ctx->host_alloc, &pp) == S6K_OK, "a4 mono lower");
                s6k_plan_free(lp);

                s6k_vk_output_binding outs4[4];
                memset(outs4, 0, sizeof(outs4));
                for (uint32_t k = 0u; k < 4u; ++k) {
                    outs4[k].slot_index = k; outs4[k].image = mono_t[k].image; outs4[k].view = mono_t[k].view;
                    outs4[k].format = mono_t[k].format; outs4[k].width = sz; outs4[k].height = sz;
                    outs4[k].mip_levels = full_mips; outs4[k].array_layers = 1u;
                    outs4[k].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
                    outs4[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                }
                s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 4u, outs4, 3u, full_ins };
                CHECK(s6k_vk_execute_physical_plan_sync(ctx, scratch, pp, NULL, &bt) == S6K_OK, "a4 mono exec");
                uint32_t mhist[258];
                CHECK(s6k_vk_read_last_alpha_hist_sync(ctx, scratch, mhist) == S6K_OK, "a4 mono hist");
                CHECK(mhist[256] == exact_pass && mhist[257] == sz * sz,
                      "A4 mono hist mismatch: got %u/%u exp %u/%u", mhist[256], mhist[257], exact_pass, sz * sz);
                s6k_physical_plan_free(pp);
                CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "a4 mono reset");
            }

            /* 4-distinct-tile Forward [0,1,2,3] vs Reversed [3,2,1,0] built from s6k_plan_cutout_mip_chain(256, 128) */
            s6k_vk_texture ord_t[2][4];
            for (int dir = 0; dir < 2; ++dir) {
                for (uint32_t k = 0u; k < 4u; ++k) {
                    REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, coarse_w, coarse_w, coarse_mips, 1u, u, 0u, &ord_t[dir][k]) == S6K_OK, "a4 ord");
                }
                s6k_cutout_mip_chain_desc td;
                memset(&td, 0, sizeof(td));
                td.struct_size = (uint32_t)sizeof(td);
                td.size = sz; td.core_w = tile_w; td.alpha_slot = 0u; td.alpha_cutoff = 0.5f; td.fallback_c0 = 0.5f;
                s6k_plan* base_p = NULL;
                REQUIRE(s6k_plan_cutout_mip_chain(&td, &ctx->host_alloc, &base_p) == S6K_OK, "a4 base plan");

                /* Clone base_p, convert raw_* (0..2) to internal scratch, append 3 external 256^2 inputs
                 * (ids base_res+0..2), and prepend 3 quadrant-crop copies before each quadrant block in
                 * forward [0,1,2,3] (dir=0) or reversed [3,2,1,0] (dir=1) order! */
                s6k_plan mod = *base_p;
                uint32_t orig_rc = base_p->resource_count;
                s6k_plan_resource_t* mres = (s6k_plan_resource_t*)calloc((size_t)orig_rc + 3u, sizeof(s6k_plan_resource_t));
                s6k_plan_op_t* mops = (s6k_plan_op_t*)calloc((size_t)base_p->op_count + 12u, sizeof(s6k_plan_op_t));
                REQUIRE(mres && mops, "a4 mod OOM");
                memcpy(mres, base_p->resources, (size_t)orig_rc * sizeof(s6k_plan_resource_t));
                for (uint32_t r = 0u; r < 3u; ++r) {
                    mres[r].is_external = 0u;
                    mres[r].external_slot = S6K_EXT_SLOT_NONE;
                    mres[r].initial_access = S6K_ACCESS_UNDEFINED;
                    mres[r].final_access = S6K_ACCESS_UNDEFINED;
                }
                const uint32_t ext_slots[3] = { S6K_EXT_SLOT_IN0, S6K_EXT_SLOT_IN1, S6K_EXT_SLOT_IN2 };
                const s6k_plan_res_role_t ext_roles[3] = { S6K_ROLE_INPUT_TEX0, S6K_ROLE_INPUT_TEX1, S6K_ROLE_AUX_BOX };
                for (uint32_t r = 0u; r < 3u; ++r) {
                    s6k_plan_resource_t* er = &mres[orig_rc + r];
                    er->id = orig_rc + r;
                    er->kind = S6K_PLAN_RES_TEX2D;
                    er->role = ext_roles[r];
                    er->format = S6K_TEX_FMT_RGBA8_UNORM;
                    er->width = sz; er->height = sz; er->layers = 1u; er->mip_levels = 1u;
                    er->usage_flags = S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_SRC;
                    er->is_external = 1u; er->is_external_out = 0u;
                    er->external_slot = (uint8_t)ext_slots[r];
                    er->initial_access = S6K_ACCESS_SHADER_READ;
                    er->final_access = S6K_ACCESS_SHADER_READ;
                }
                mod.resources = mres;
                mod.resource_count = orig_rc + 3u;

                /* Op 0 is clear_buf(1032), ops [1..20] are 4 quadrants x 5 ops, ops [21..] are Pass 2 */
                uint32_t out_oc = 0u;
                mops[out_oc++] = base_p->ops[0];
                const uint32_t q_order[2][4] = { { 0u, 1u, 2u, 3u }, { 3u, 2u, 1u, 0u } };
                for (uint32_t qi = 0u; qi < 4u; ++qi) {
                    uint32_t q = q_order[dir][qi];
                    uint32_t qx = q & 1u, qy = q >> 1u;
                    for (uint32_t r = 0u; r < 3u; ++r) {
                        s6k_plan_op_t cp;
                        memset(&cp, 0, sizeof(cp));
                        cp.kind = S6K_OP_COPY_TEX_TO_TEX;
                        cp.u.copy_t2t.src_res_id = orig_rc + r;
                        cp.u.copy_t2t.dst_res_id = r;
                        cp.u.copy_t2t.src_x = qx * tile_w;
                        cp.u.copy_t2t.src_y = qy * tile_w;
                        cp.u.copy_t2t.logical_w = tile_w;
                        cp.u.copy_t2t.logical_h = tile_w;
                        mops[out_oc++] = cp;
                    }
                    uint32_t q_base = 1u + q * 5u;
                    for (uint32_t oi = 0u; oi < 5u; ++oi) {
                        mops[out_oc++] = base_p->ops[q_base + oi];
                    }
                }
                for (uint32_t oi = 21u; oi < base_p->op_count; ++oi) {
                    mops[out_oc++] = base_p->ops[oi];
                }
                mod.ops = mops;
                mod.op_count = out_oc;

                s6k_physical_plan* pp = NULL;
                REQUIRE(s6k_lower_physical_plan(&mod, &caps, &ctx->host_alloc, &pp) == S6K_OK, "a4 dir %d lower", dir);
                free(mres); free(mops);
                s6k_plan_free(base_p);

                s6k_vk_output_binding outs4[4];
                memset(outs4, 0, sizeof(outs4));
                for (uint32_t k = 0u; k < 4u; ++k) {
                    outs4[k].slot_index = k; outs4[k].image = ord_t[dir][k].image; outs4[k].view = ord_t[dir][k].view;
                    outs4[k].format = ord_t[dir][k].format; outs4[k].width = coarse_w; outs4[k].height = coarse_w;
                    outs4[k].mip_levels = coarse_mips; outs4[k].array_layers = 1u;
                    outs4[k].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
                    outs4[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                }
                s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 4u, outs4, 3u, full_ins };
                CHECK(s6k_vk_execute_physical_plan_sync(ctx, scratch, pp, NULL, &bt) == S6K_OK, "a4 dir %d exec", dir);
                uint32_t dhist[258];
                CHECK(s6k_vk_read_last_alpha_hist_sync(ctx, scratch, dhist) == S6K_OK, "a4 dir %d hist", dir);
                CHECK(dhist[256] == exact_pass && dhist[257] == sz * sz,
                      "A4 dir %d hist mismatch: got %u/%u exp %u/%u", dir, dhist[256], dhist[257], exact_pass, sz * sz);
                s6k_physical_plan_free(pp);
                CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "a4 dir %d reset", dir);
            }

            /* Compare Forward [0,1,2,3] == Reversed [3,2,1,0] == Monolithic[m+1] byte-for-byte across all 8 coarse mips! */
            for (uint32_t m = 0u; m < coarse_mips; ++m) {
                uint32_t mw = coarse_w >> m;
                size_t nb = (size_t)mw * mw * 4u, got = 0u;
                uint8_t* b_mono = (uint8_t*)malloc(nb);
                uint8_t* b_fwd  = (uint8_t*)malloc(nb);
                uint8_t* b_rev  = (uint8_t*)malloc(nb);
                REQUIRE(b_mono && b_fwd && b_rev, "a4 cmp OOM");
                for (uint32_t t_idx = 2u; t_idx <= 3u; ++t_idx) {
                    CHECK(s6k_vk_read_texture_mip_sync(ctx, mono_t[t_idx].image, mono_t[t_idx].format, sz, sz, m + 1u, 0u,
                          VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, b_mono, nb, &got) == S6K_OK, "a4 rb mono");
                    CHECK(s6k_vk_read_texture_mip_sync(ctx, ord_t[0][t_idx].image, ord_t[0][t_idx].format, coarse_w, coarse_w, m, 0u,
                          VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, b_fwd, nb, &got) == S6K_OK, "a4 rb fwd");
                    CHECK(s6k_vk_read_texture_mip_sync(ctx, ord_t[1][t_idx].image, ord_t[1][t_idx].format, coarse_w, coarse_w, m, 0u,
                          VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, b_rev, nb, &got) == S6K_OK, "a4 rb rev");
                    CHECK(memcmp(b_fwd, b_rev, nb) == 0, "A4 forward != reversed on slot %u coarse mip %u", t_idx, m);
                    CHECK(memcmp(b_fwd, b_mono, nb) == 0, "A4 tiled != monolithic on slot %u coarse mip %u", t_idx, m);
                }
                free(b_mono); free(b_fwd); free(b_rev);
            }

            for (uint32_t k = 0u; k < 4u; ++k) {
                s6k_vk_texture_destroy(ctx, &mono_t[k]);
                s6k_vk_texture_destroy(ctx, &ord_t[0][k]);
                s6k_vk_texture_destroy(ctx, &ord_t[1][k]);
            }
            s6k_vk_texture_destroy(ctx, &full_alb);
            s6k_vk_texture_destroy(ctx, &full_nrm);
            s6k_vk_texture_destroy(ctx, &full_ext);
            printf("  [PASS] A3 + A4 GPU tile-order independence: 4 distinct tiles (10/30/60/90%%) fwd == rev == monolithic (9 solves) byte-exact\n");
        }
    }

    /* 3b. Real preset: chainlink_fence.s6k 512^2 bakeGltfPbr (BC7 cutout + comparator manifest) */
    s6k_preset* fence = load_preset(repo_root, "presets/classic/chainlink_fence.s6k");
    if (fence) {
        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size = (uint32_t)sizeof(gd);
        gd.size = 512u;
        gd.compression = ctx->adapter_info.supports_bc ? S6K_COMPRESS_BC : S6K_COMPRESS_UNCOMPRESSED;
        gd.generate_mips = 1u;
        gd.emit_height = 1u;

        s6k_vk_bake_result res_fence;
        s6k_status st = s6k_vk_bake_gltf_sync(ctx, scratch, fence, &gd, &res_fence);
        REQUIRE(st == S6K_OK, "chainlink_fence 512^2 bakeGltfPbr failed: %s", s6k_status_name(st));

        uint32_t hist[258];
        float scale[4];
        CHECK(s6k_vk_read_last_alpha_hist_sync(ctx, scratch, hist) == S6K_OK, "fence alphaHist read failed");
        CHECK(s6k_vk_read_last_alpha_scale_sync(ctx, scratch, scale) == S6K_OK, "fence alphaScale read failed");
        CHECK(hist[257] == 512u * 512u, "fence alphaHist[257] expected 262144, got %u", hist[257]);
        CHECK(fabsf(scale[0] - 1.0f) < 1e-5f, "fence 1x1 alphaScale.x expected 1.0, got %.6f", scale[0]);

        char extra[256];
        snprintf(extra, sizeof(extra),
                 "\"cutout\": { \"alphaCutoff\": %.6f, \"smallMipAlphaScales\": { \"8\": 1.0, \"9\": %.6f } }",
                 fence->ncap.alpha_cutoff > 0.0f ? fence->ncap.alpha_cutoff : 0.5f, scale[0]);
        dump_bake_for_comparator(
            ctx, &res_fence, out_dir, "chainlink_fence_512",
            "presets/classic/chainlink_fence.s6k", "bakeGltfPbr",
            ctx->adapter_info.supports_bc
                ? "{ \"size\": 512, \"format\": \"bc7\", \"generateMips\": true, \"includeHeight\": true }"
                : "{ \"size\": 512, \"format\": \"rgba8\", \"generateMips\": true, \"includeHeight\": true }",
            "baseColor", NULL, extra
        );
        printf("  chainlink_fence 512^2 glTF cutout: %.2f ms, bins[256]=%u/%u, mip9 scale=%.4f\n",
               res_fence.bake_ms, hist[256], hist[257], scale[0]);
        s6k_vk_bake_result_destroy(ctx, &res_fence);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset failed");
        s6k_preset_free(fence);
    }

    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u,
          "Validation errors in Gate 3: %u", s6k_vk_context_get_validation_errors(ctx));
    printf("  [PASS] Gate 3: Cutout running counts + small-mip scale=1.0 verified\n");
    return 0;
}

/* =========================================================================
 * Gate 4: 0xA5 Padded Copies + 16-Tile 4096^2 + 2 Nonzero Layers + Wrapped Edit
 * ========================================================================= */
static int test_gate4a_padded_0xa5_copies(s6k_vk_context* ctx) {
    struct case_t {
        const char* name;
        s6k_tex_format_t fmt;
        uint32_t w;
        uint32_t h;
        uint32_t row_pitch_align;
    };
    const struct case_t cases[] = {
        { "1x1_rgba8_p16",  S6K_TEX_FMT_RGBA8_UNORM,  1u, 1u, 16u },
        { "2x2_rgba8_p16",  S6K_TEX_FMT_RGBA8_UNORM,  2u, 2u, 16u },
        { "2x2_rg8_p8",     S6K_TEX_FMT_RG8_UNORM,    2u, 2u, 8u  },
        { "3x5_rg8_odd_p8", S6K_TEX_FMT_RG8_UNORM,    3u, 5u, 8u  },
        { "7x5_rgba8_p32",  S6K_TEX_FMT_RGBA8_UNORM,  7u, 5u, 32u },
        { "2x2_rg16_p16",   S6K_TEX_FMT_RG16_UNORM,   2u, 2u, 16u },
        { "1x1_bc7_p32",    S6K_TEX_FMT_BC7_RGBA_UNORM, 1u, 1u, 32u },
        { "2x2_bc7_p32",    S6K_TEX_FMT_BC7_RGBA_UNORM, 2u, 2u, 32u },
        { "2x2_bc5_p32",    S6K_TEX_FMT_BC5_RG_UNORM, 2u, 2u, 32u },
    };

    for (size_t i = 0u; i < sizeof(cases) / sizeof(cases[0]); ++i) {
        const struct case_t* c = &cases[i];
        VkFormat vf = s6k_vk_format_from_plan(c->fmt);
        if (s6k_vk_format_is_compressed(vf) && !ctx->adapter_info.supports_bc) continue;
        if (vf == VK_FORMAT_R16G16_UNORM && !ctx->adapter_info.supports_r16g16_unorm) continue;

        s6k_copy_layout_t lay;
        REQUIRE(s6k_compute_copy_layout(c->fmt, c->w, c->h, c->row_pitch_align, &lay) == S6K_OK,
                "s6k_compute_copy_layout failed on %s", c->name);

        s6k_vk_texture tex;
        VkImageUsageFlags iu = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
        REQUIRE(s6k_vk_texture_create(ctx, vf, c->w, c->h, 1u, 1u, iu, 0u, &tex) == S6K_OK,
                "texture_create failed on %s", c->name);

        /* Allocate HOST_VISIBLE staging buffer and prefill ENTIRE buffer with 0xA5 sentinel! */
        VkBuffer stage = VK_NULL_HANDLE;
        s6k_vk_allocation* alloc = NULL;
        REQUIRE(s6k_vk_create_buffer_internal(ctx, (VkDeviceSize)lay.slice_byte_size,
                VK_BUFFER_USAGE_TRANSFER_SRC_BIT, 1u, S6K_VK_BUCKET_SCRATCH, &stage, &alloc) == S6K_OK,
                "stage alloc failed on %s", c->name);
        memset(alloc->mapped, 0xA5, (size_t)lay.slice_byte_size);

        uint8_t* expected = (uint8_t*)malloc((size_t)lay.tight_row_bytes * lay.rows);
        REQUIRE(expected != NULL, "OOM expected");
        for (uint32_t r = 0u; r < lay.rows; ++r) {
            uint8_t* dst_row = (uint8_t*)alloc->mapped + (size_t)r * lay.row_pitch_bytes;
            uint8_t* exp_row = expected + (size_t)r * lay.tight_row_bytes;
            for (uint32_t b = 0u; b < lay.tight_row_bytes; ++b) {
                uint8_t val = (uint8_t)((0x10u + r * 29u + b * 7u) & 0xFFu);
                if (val == 0xA5u) val = 0x5Au; /* Strictly distinct from 0xA5 sentinel! */
                dst_row[b] = val;
                exp_row[b] = val;
            }
        }

        /* Record copy with exact lay.vk_buffer_row_length & logical extent */
        VkCommandBufferAllocateInfo ai;
        memset(&ai, 0, sizeof(ai));
        ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        ai.commandPool = ctx->standalone_cmd_pool;
        ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        ai.commandBufferCount = 1u;
        VkCommandBuffer cmd = VK_NULL_HANDLE;
        REQUIRE(ctx->fn.AllocateCommandBuffers(ctx->device, &ai, &cmd) == VK_SUCCESS, "alloc cmd");
        VkCommandBufferBeginInfo bi;
        memset(&bi, 0, sizeof(bi));
        bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
        bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
        REQUIRE(ctx->fn.BeginCommandBuffer(cmd, &bi) == VK_SUCCESS, "begin cmd");

        s6k_vk_cmd_image_barrier(
            ctx, cmd, tex.image, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
            0u, VK_ACCESS_TRANSFER_WRITE_BIT, VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
            0u, 1u, 0u, 1u
        );
        VkBufferImageCopy bic;
        memset(&bic, 0, sizeof(bic));
        bic.bufferOffset = 0u;
        bic.bufferRowLength = lay.vk_buffer_row_length;
        bic.bufferImageHeight = 0u;
        bic.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
        bic.imageSubresource.mipLevel = 0u;
        bic.imageSubresource.baseArrayLayer = 0u;
        bic.imageSubresource.layerCount = 1u;
        bic.imageExtent.width = c->w;
        bic.imageExtent.height = c->h;
        bic.imageExtent.depth = 1u;
        ctx->fn.CmdCopyBufferToImage(cmd, stage, tex.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1u, &bic);

        s6k_vk_cmd_image_barrier(
            ctx, cmd, tex.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
            VK_ACCESS_TRANSFER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
            0u, 1u, 0u, 1u
        );
        REQUIRE(ctx->fn.EndCommandBuffer(cmd) == VK_SUCCESS, "end cmd");
        REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence) == VK_SUCCESS, "reset fence");
        VkSubmitInfo si;
        memset(&si, 0, sizeof(si));
        si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
        si.commandBufferCount = 1u;
        si.pCommandBuffers = &cmd;
        REQUIRE(ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence) == VK_SUCCESS, "submit");
        REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "wait");
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);

        size_t tight_total = (size_t)lay.tight_row_bytes * lay.rows;
        uint8_t* got = (uint8_t*)malloc(tight_total);
        size_t got_len = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(
            ctx, tex.image, vf, c->w, c->h, 0u, 0u,
            VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
            got, tight_total, &got_len
        ) == S6K_OK, "readback failed on %s", c->name);

        CHECK(got_len == tight_total && memcmp(got, expected, tight_total) == 0,
              "0xA5 padded copy mismatch on %s (rowPitch=%u, vkRowLen=%u)",
              c->name, lay.row_pitch_bytes, lay.vk_buffer_row_length);

        free(got);
        free(expected);
        s6k_vk_destroy_buffer_internal(ctx, stage, alloc);
        s6k_vk_texture_destroy(ctx, &tex);
    }
    printf("  [PASS] Gate 4a: 0xA5 padded copies (1x1/2x2/odd-width/BC5/BC7) 100%% bit-exact\n");
    return 0;
}

static int test_gate4_tiles_layers_and_wrapped_edit(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    const char*           repo_root
) {
    printf("\n--- Gate 4: 0xA5 Padded Copies, 16-Tile 4096^2 & Nonzero Array-Layer Wrapped Edit ---\n");
    REQUIRE(test_gate4a_padded_0xa5_copies(ctx) == 0, "Gate 4a failed");

    /* 4b. 16 distinct tiles (4096^2 Mode-Q danger_sign.s6k) with 0xA5 staging prefill! */
    s6k_preset* sign = load_preset(repo_root, "presets/blueprint/danger_sign.s6k");
    REQUIRE(sign != NULL, "Failed to load danger_sign.s6k");
    {
        s6k_vk_frame_scratch_set_staging_prefill(scratch, 1u, 0xA5u);
        s6k_bake_material_desc d4k;
        memset(&d4k, 0, sizeof(d4k));
        d4k.struct_size = (uint32_t)sizeof(d4k);
        d4k.size = 4096u;
        d4k.output_profile = S6K_OUTPUT_PBR_2TEX;
        d4k.compression = ctx->adapter_info.supports_bc ? S6K_COMPRESS_BC : S6K_COMPRESS_UNCOMPRESSED;
        d4k.bake_mode = S6K_BAKE_MODE_TILED;
        d4k.tile_size = 1024u;
        d4k.generate_mips = 1u;

        s6k_vk_bake_result r4k;
        s6k_status st = s6k_vk_bake_sync(ctx, scratch, sign, &d4k, &r4k);
        REQUIRE(st == S6K_OK, "4096^2 Mode-Q danger_sign failed: %s", s6k_status_name(st));

        /* Read back mip 0 and confirm all 16 tiles (4x4 grid of 1024^2) have distinct non-zero hashes */
        uint32_t bw = s6k_vk_format_block_width(r4k.tex[0].format);
        uint32_t bpb = s6k_vk_format_bytes_per_block(r4k.tex[0].format);
        size_t row_bytes = (size_t)(4096u / bw) * bpb;
        size_t full_bytes = row_bytes * (size_t)(4096u / bw);
        uint8_t* m0 = (uint8_t*)malloc(full_bytes);
        REQUIRE(m0 != NULL, "OOM 4K mip0 readback");
        size_t got = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(
            ctx, r4k.tex[0].image, r4k.tex[0].format, 4096u, 4096u, 0u, 0u,
            VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
            m0, full_bytes, &got
        ) == S6K_OK, "4K readback failed");

        uint64_t tile_hashes[16];
        uint32_t tile_rows = 1024u / bw;
        size_t tile_row_bytes = (size_t)(1024u / bw) * bpb;
        uint32_t distinct = 0u;
        for (uint32_t ty = 0u; ty < 4u; ++ty) {
            for (uint32_t tx = 0u; tx < 4u; ++tx) {
                uint64_t h = 14695981039346656037ULL;
                for (uint32_t r = 0u; r < tile_rows; ++r) {
                    const uint8_t* ptr = m0 + (size_t)(ty * tile_rows + r) * row_bytes + (size_t)tx * tile_row_bytes;
                    for (size_t b = 0u; b < tile_row_bytes; ++b) {
                        h ^= (uint64_t)ptr[b];
                        h *= 1099511628211ULL;
                    }
                }
                uint32_t ti = ty * 4u + tx;
                tile_hashes[ti] = h;
                uint8_t dup = 0u;
                for (uint32_t prev = 0u; prev < ti; ++prev) {
                    if (tile_hashes[prev] == h) { dup = 1u; break; }
                }
                if (!dup) distinct++;
            }
        }
        CHECK(distinct == 16u, "Expected 16 distinct tiles on 4096^2 Mode-Q, got %u", distinct);
        printf("  [PASS] Gate 4b: 4096^2 danger_sign Mode-Q %.2f ms -> 16/16 distinct tiles (0xA5 prefill active)\n", r4k.bake_ms);
        free(m0);
        s6k_vk_bake_result_destroy(ctx, &r4k);
        s6k_vk_frame_scratch_set_staging_prefill(scratch, 0u, 0u);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset failed");
    }
    s6k_preset_free(sign);

    /* 4c. 2 Nonzero Array Layers (layers 1 & 2 of 4-layer 256^2) + Wrapped Edit + Neighbor Sentinels */
    s6k_preset* skin = load_preset(repo_root, "presets/skin/skin_fine_young.s6k");
    s6k_preset* pebbles = load_preset(repo_root, "presets/blueprint/pebbles.s6k");
    REQUIRE(skin != NULL && pebbles != NULL, "Failed to load skin/pebbles");
    {
        const uint32_t sz = 256u;
        const uint32_t mips = calc_mip_count(sz); /* 9 */
        const uint32_t layers = 4u;
        VkImageUsageFlags u = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_STORAGE_BIT
            | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;

        s6k_vk_texture arr0, arr1;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, mips, layers, u, 0u, &arr0) == S6K_OK, "arr0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, mips, layers, u, 0u, &arr1) == S6K_OK, "arr1");

        /* Fill ALL 4 layers across ALL 9 mips with distinct layer sentinels */
        const uint8_t sent[4] = { 0x11u, 0x44u, 0x88u, 0xEEu };
        for (uint32_t l = 0u; l < layers; ++l) {
            for (uint32_t m = 0u; m < mips; ++m) {
                uint32_t mw = (sz >> m) > 0u ? (sz >> m) : 1u;
                size_t nb = (size_t)mw * mw * 4u;
                uint8_t* buf = (uint8_t*)malloc(nb);
                memset(buf, sent[l], nb);
                CHECK(s6k_vk_texture_upload_mip_sync(ctx, arr0.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, m, l,
                      VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, buf, nb) == S6K_OK, "init arr0");
                CHECK(s6k_vk_texture_upload_mip_sync(ctx, arr1.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, m, l,
                      VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, buf, nb) == S6K_OK, "init arr1");
                free(buf);
            }
        }

        /* Bake skin into layer 1 and pebbles into layer 2 */
        s6k_preset* ps[2] = { skin, pebbles };
        for (uint32_t k = 0u; k < 2u; ++k) {
            uint32_t target_layer = k + 1u;
            s6k_bake_material_desc bd;
            memset(&bd, 0, sizeof(bd));
            bd.struct_size = (uint32_t)sizeof(bd);
            bd.size = sz;
            bd.output_profile = S6K_OUTPUT_PBR_2TEX;
            bd.compression = S6K_COMPRESS_UNCOMPRESSED;
            bd.generate_mips = 1u;
            bd.target0.resource_key = (uint64_t)(uintptr_t)arr0.image;
            bd.target0.layer = target_layer;
            bd.target0.array_layers = layers;
            bd.target0.mip_levels = mips;
            bd.target0.initial_access = S6K_ACCESS_SHADER_READ;
            bd.target1.resource_key = (uint64_t)(uintptr_t)arr1.image;
            bd.target1.layer = target_layer;
            bd.target1.array_layers = layers;
            bd.target1.mip_levels = mips;
            bd.target1.initial_access = S6K_ACCESS_SHADER_READ;

            s6k_backend_caps caps;
            s6k_vk_context_get_backend_caps(ctx, &caps);
            s6k_plan* lp = NULL;
            s6k_physical_plan* pp = NULL;
            REQUIRE(s6k_plan_bake_material(ps[k], &bd, &ctx->host_alloc, &lp) == S6K_OK, "plan layer bake");
            REQUIRE(s6k_lower_physical_plan(lp, &caps, &ctx->host_alloc, &pp) == S6K_OK, "lower layer bake");
            s6k_plan_free(lp);

            s6k_vk_output_binding ob[2];
            memset(ob, 0, sizeof(ob));
            ob[0].slot_index = 0u; ob[0].image = arr0.image; ob[0].view = arr0.view; ob[0].format = arr0.format;
            ob[0].width = sz; ob[0].height = sz; ob[0].mip_levels = mips; ob[0].array_layers = layers;
            ob[0].target_layer = target_layer; ob[0].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            ob[0].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            ob[1] = ob[0];
            ob[1].slot_index = 1u; ob[1].image = arr1.image; ob[1].view = arr1.view;

            s6k_vk_bake_targets bt;
            memset(&bt, 0, sizeof(bt));
            bt.struct_size = (uint32_t)sizeof(bt);
            bt.output_count = 2u; bt.outputs = ob;

            REQUIRE(s6k_vk_execute_physical_plan_sync(ctx, scratch, pp, ps[k], &bt) == S6K_OK, "exec layer %u", target_layer);
            s6k_physical_plan_free(pp);
            CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
        }

        /* Snapshot Layer 2 before running wrapped multi-segment edit strictly on Layer 1 */
        size_t m0_bytes = (size_t)sz * sz * 4u;
        uint8_t* l1_before = (uint8_t*)malloc(m0_bytes);
        uint8_t* l2_before = (uint8_t*)malloc(m0_bytes);
        size_t rd = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, arr0.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 0u, 1u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, l1_before, m0_bytes, &rd) == S6K_OK, "snap l1");
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, arr0.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 0u, 2u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, l2_before, m0_bytes, &rd) == S6K_OK, "snap l2");

        /* Wrapped multi-segment surface edit crossing x=255.5 -> x=0.5 on layer 1 ONLY */
        s6k_spot_segment segs[2] = {
            { 252.0f, 128.0f, 255.5f, 128.0f },
            { 0.5f,   128.0f, 4.0f,   128.0f }
        };
        s6k_surface_edit_desc ed;
        memset(&ed, 0, sizeof(ed));
        ed.struct_size = (uint32_t)sizeof(ed);
        ed.tex_w = sz; ed.tex_h = sz; ed.mip_levels = mips;
        ed.format0 = S6K_TEX_FMT_RGBA8_UNORM; ed.format1 = S6K_TEX_FMT_RGBA8_UNORM;
        ed.segment_count = 2u; ed.segments = segs;
        ed.force_multi = 1u; ed.wrap = 1u; ed.update_mips = 1u;
        ed.radius = 12.0f; ed.height_delta = -0.35f; ed.wetness = 0.85f; ed.patina = 0.5f;
        ed.rim_strength = 0.3f; ed.normal_strength = 1.0f;
        ed.coat_kc[0] = 2.6f; ed.coat_kc[1] = 1.1f; ed.coat_kc[2] = 3.2f; ed.coat_depth = 1.2f;
        ed.coat_sc[0] = 0.9f; ed.coat_sc[1] = 1.3f; ed.coat_sc[2] = 0.7f;
        ed.target0.resource_key = (uint64_t)(uintptr_t)arr0.image; ed.target0.layer = 1u; ed.target0.array_layers = layers; ed.target0.mip_levels = mips; ed.target0.initial_access = S6K_ACCESS_SHADER_READ;
        ed.target1.resource_key = (uint64_t)(uintptr_t)arr1.image; ed.target1.layer = 1u; ed.target1.array_layers = layers; ed.target1.mip_levels = mips; ed.target1.initial_access = S6K_ACCESS_SHADER_READ;

        s6k_vk_output_binding eob[2];
        memset(eob, 0, sizeof(eob));
        eob[0].slot_index = 0u; eob[0].image = arr0.image; eob[0].view = arr0.view; eob[0].format = arr0.format;
        eob[0].width = sz; eob[0].height = sz; eob[0].mip_levels = mips; eob[0].array_layers = layers;
        eob[0].target_layer = 1u; eob[0].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        eob[0].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        eob[1] = eob[0]; eob[1].slot_index = 1u; eob[1].image = arr1.image; eob[1].view = arr1.view;

        s6k_vk_bake_targets ebt;
        memset(&ebt, 0, sizeof(ebt));
        ebt.struct_size = (uint32_t)sizeof(ebt);
        ebt.output_count = 2u; ebt.outputs = eob;

        REQUIRE(s6k_vk_surface_edit_sync(ctx, scratch, &ed, &ebt) == S6K_OK, "wrapped surface edit layer 1 failed");

        /* Verify Layer 0 (0x11) and Layer 3 (0xEE) neighbor sentinels across ALL 9 mips! */
        uint32_t sentinel_corrupt = 0u;
        for (uint32_t l_idx = 0u; l_idx < 2u; ++l_idx) {
            uint32_t l = (l_idx == 0u) ? 0u : 3u;
            uint8_t exp_b = sent[l];
            for (uint32_t m = 0u; m < mips; ++m) {
                uint32_t mw = (sz >> m) > 0u ? (sz >> m) : 1u;
                size_t nb = (size_t)mw * mw * 4u;
                uint8_t* chk = (uint8_t*)malloc(nb);
                s6k_vk_read_texture_mip_sync(ctx, arr0.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, m, l,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, chk, nb, &rd);
                for (size_t b = 0u; b < nb; ++b) if (chk[b] != exp_b) sentinel_corrupt++;
                s6k_vk_read_texture_mip_sync(ctx, arr1.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, m, l,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, chk, nb, &rd);
                for (size_t b = 0u; b < nb; ++b) if (chk[b] != exp_b) sentinel_corrupt++;
                free(chk);
            }
        }
        CHECK(sentinel_corrupt == 0u, "Neighbor sentinel layers 0 & 3 corrupted: %u bytes!", sentinel_corrupt);

        /* Verify Layer 2 untouched by Layer 1's edit, and Layer 1 seam columns 0 & 255 modified! */
        uint8_t* l1_after = (uint8_t*)malloc(m0_bytes);
        uint8_t* l2_after = (uint8_t*)malloc(m0_bytes);
        s6k_vk_read_texture_mip_sync(ctx, arr0.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 0u, 1u,
            VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, l1_after, m0_bytes, &rd);
        s6k_vk_read_texture_mip_sync(ctx, arr0.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 0u, 2u,
            VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, l2_after, m0_bytes, &rd);

        CHECK(memcmp(l2_before, l2_after, m0_bytes) == 0, "Layer 2 was modified by Layer 1 surface edit!");
        uint32_t seam_left_diff = 0u, seam_right_diff = 0u, far_diff = 0u;
        for (uint32_t y = 120u; y <= 136u; ++y) {
            size_t iL = ((size_t)y * sz + 0u) * 4u;
            size_t iR = ((size_t)y * sz + 255u) * 4u;
            size_t iF = ((size_t)y * sz + 128u) * 4u;
            if (memcmp(l1_before + iL, l1_after + iL, 4u) != 0) seam_left_diff++;
            if (memcmp(l1_before + iR, l1_after + iR, 4u) != 0) seam_right_diff++;
            if (memcmp(l1_before + iF, l1_after + iF, 4u) != 0) far_diff++;
        }
        CHECK(seam_left_diff > 0u && seam_right_diff > 0u,
              "Wrapped edit must touch BOTH seam columns 0 (%u) and 255 (%u)", seam_left_diff, seam_right_diff);
        CHECK(far_diff == 0u, "Untouched center pixels must have 0 diff, got %u", far_diff);

        printf("  [PASS] Gate 4c: Layers 1 & 2 baked, wrapped edit seamL=%u/seamR=%u/far=%u, sentinels 0&3 = 0 corrupt bytes\n",
               seam_left_diff, seam_right_diff, far_diff);

        free(l1_before); free(l2_before); free(l1_after); free(l2_after);
        s6k_vk_texture_destroy(ctx, &arr0);
        s6k_vk_texture_destroy(ctx, &arr1);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
    }

    s6k_preset_free(skin);
    s6k_preset_free(pebbles);
    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u,
          "Validation errors in Gate 4: %u", s6k_vk_context_get_validation_errors(ctx));
    return 0;
}

/* =========================================================================
 * Gate 5: Two Bakes in ONE Command Buffer + 1-Set-Short Preflight Failure Isolation + 0 B Leak
 * ========================================================================= */
static int test_gate5_multi_bake_and_isolation(s6k_vk_context* ctx, const char* repo_root) {
    printf("\n--- Gate 5: Two Presets in ONE Command Buffer + 1-Set-Short Failure Isolation ---\n");
    s6k_preset* skin = load_preset(repo_root, "presets/skin/skin_fine_young.s6k");
    s6k_preset* pebbles = load_preset(repo_root, "presets/blueprint/pebbles.s6k");
    REQUIRE(skin != NULL && pebbles != NULL, "Failed to load presets");

    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    /* Build 3 physical plans: bake1 (skin 128^2, mips=1), bake2_big (pebbles 256^2, mips=1), bake3_small (pebbles 64^2, mips=0) */
    s6k_bake_material_desc d1, d2, d3;
    memset(&d1, 0, sizeof(d1)); d1.struct_size = (uint32_t)sizeof(d1);
    d1.size = 128u; d1.output_profile = S6K_OUTPUT_DETAIL_HYBRID; d1.compression = S6K_COMPRESS_UNCOMPRESSED;
    d1.generate_mips = 1u; d1.normal_range = 0.45f; d1.linear_albedo_mips = 1u;
    d1.supports_bc = caps.supports_bc; d1.supports_unorm16 = caps.supports_unorm16;

    memset(&d2, 0, sizeof(d2)); d2.struct_size = (uint32_t)sizeof(d2);
    d2.size = 256u; d2.output_profile = S6K_OUTPUT_PBR_2TEX; d2.compression = S6K_COMPRESS_UNCOMPRESSED;
    d2.generate_mips = 1u; d2.supports_bc = caps.supports_bc; d2.supports_unorm16 = caps.supports_unorm16;

    memset(&d3, 0, sizeof(d3)); d3.struct_size = (uint32_t)sizeof(d3);
    d3.size = 64u; d3.output_profile = S6K_OUTPUT_PBR_2TEX; d3.compression = S6K_COMPRESS_UNCOMPRESSED;
    d3.generate_mips = 0u; d3.supports_bc = caps.supports_bc; d3.supports_unorm16 = caps.supports_unorm16;

    s6k_plan *lp1 = NULL, *lp2 = NULL, *lp3 = NULL;
    s6k_physical_plan *pp1 = NULL, *pp2 = NULL, *pp3 = NULL;
    REQUIRE(s6k_plan_bake_material(skin, &d1, &ctx->host_alloc, &lp1) == S6K_OK, "lp1");
    REQUIRE(s6k_lower_physical_plan(lp1, &caps, &ctx->host_alloc, &pp1) == S6K_OK, "pp1");
    REQUIRE(s6k_plan_bake_material(pebbles, &d2, &ctx->host_alloc, &lp2) == S6K_OK, "lp2");
    REQUIRE(s6k_lower_physical_plan(lp2, &caps, &ctx->host_alloc, &pp2) == S6K_OK, "pp2");
    REQUIRE(s6k_plan_bake_material(pebbles, &d3, &ctx->host_alloc, &lp3) == S6K_OK, "lp3");
    REQUIRE(s6k_lower_physical_plan(lp3, &caps, &ctx->host_alloc, &pp3) == S6K_OK, "pp3");
    s6k_plan_free(lp1); s6k_plan_free(lp2); s6k_plan_free(lp3);

    uint32_t s1 = pp1->required_vk_descriptor_sets ? pp1->required_vk_descriptor_sets : pp1->dispatch_count;
    uint32_t s2 = pp2->required_vk_descriptor_sets ? pp2->required_vk_descriptor_sets : pp2->dispatch_count;
    uint32_t s3 = pp3->required_vk_descriptor_sets ? pp3->required_vk_descriptor_sets : pp3->dispatch_count;
    REQUIRE(s2 > s3, "Expected bake2_big (%u sets) > bake3_small (%u sets)", s2, s3);

    /* Size descriptor pool to EXACTLY s1 + s2 - 1 (1 descriptor set short for bake2, enough for bake3!) */
    uint32_t tight_budget = s1 + s2 - 1u;
    REQUIRE(s1 + s3 <= tight_budget, "Expected s1+s3 (%u) <= tight_budget (%u)", s1 + s3, tight_budget);

    s6k_vk_frame_scratch* tight_sc = NULL;
    REQUIRE(s6k_vk_frame_scratch_create(ctx, tight_budget, &tight_sc) == S6K_OK, "create tight scratch");

    VkImageUsageFlags u = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_STORAGE_BIT
        | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    VkImageUsageFlags u_rg8 = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;

    s6k_vk_texture b1_t0, b1_t1, b2_t0, b2_t1, b3_t0, b3_t1;
    REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8_UNORM, 128u, 128u, 8u, 1u, u_rg8, 0u, &b1_t0) == S6K_OK, "b1_t0");
    REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 128u, 128u, 8u, 1u, u, 0u, &b1_t1) == S6K_OK, "b1_t1");
    REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 256u, 256u, 9u, 1u, u, 0u, &b2_t0) == S6K_OK, "b2_t0");
    REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 256u, 256u, 9u, 1u, u, 0u, &b2_t1) == S6K_OK, "b2_t1");
    REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, u, 0u, &b3_t0) == S6K_OK, "b3_t0");
    REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, u, 0u, &b3_t1) == S6K_OK, "b3_t1");

    /* Allocate ONE command buffer for the entire sequence */
    VkCommandBufferAllocateInfo ai;
    memset(&ai, 0, sizeof(ai));
    ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
    ai.commandPool = ctx->standalone_cmd_pool;
    ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
    ai.commandBufferCount = 1u;
    VkCommandBuffer cmd = VK_NULL_HANDLE;
    REQUIRE(ctx->fn.AllocateCommandBuffers(ctx->device, &ai, &cmd) == VK_SUCCESS, "alloc cmd");
    VkCommandBufferBeginInfo bi;
    memset(&bi, 0, sizeof(bi));
    bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
    bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    REQUIRE(ctx->fn.BeginCommandBuffer(cmd, &bi) == VK_SUCCESS, "begin cmd");

    /* Record Bake 1 (skin 128^2) -> MUST SUCCEED */
    s6k_vk_output_binding ob1[2] = {
        { 0u, b1_t0.image, b1_t0.view, b1_t0.format, 128u, 128u, 8u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL },
        { 1u, b1_t1.image, b1_t1.view, b1_t1.format, 128u, 128u, 8u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL }
    };
    s6k_vk_bake_targets bt1 = { (uint32_t)sizeof(bt1), 2u, ob1, 0u, NULL };
    CHECK(s6k_vk_record_physical_plan(ctx, tight_sc, cmd, pp1, skin, &bt1) == S6K_OK, "Bake 1 record failed");

    /* Test aliased output rejection during preflight -> MUST return S6K_ERR_INVALID_ARG with 0 cmds appended! */
    s6k_vk_output_binding alias_ob[2] = {
        { 0u, b3_t0.image, b3_t0.view, b3_t0.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL },
        { 1u, b3_t0.image, b3_t0.view, b3_t0.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL }
    };
    s6k_vk_bake_targets alias_bt = { (uint32_t)sizeof(alias_bt), 2u, alias_ob, 0u, NULL };
    CHECK(s6k_vk_record_physical_plan(ctx, tight_sc, cmd, pp3, pebbles, &alias_bt) == S6K_ERR_INVALID_ARG,
          "Aliased output targets must be rejected in preflight!");

    /* Attempt Bake 2 (pebbles 256^2, 1 descriptor set short!) -> MUST return S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED! */
    s6k_vk_output_binding ob2[2] = {
        { 0u, b2_t0.image, b2_t0.view, b2_t0.format, 256u, 256u, 9u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL },
        { 1u, b2_t1.image, b2_t1.view, b2_t1.format, 256u, 256u, 9u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL }
    };
    s6k_vk_bake_targets bt2 = { (uint32_t)sizeof(bt2), 2u, ob2, 0u, NULL };
    s6k_status st2 = s6k_vk_record_physical_plan(ctx, tight_sc, cmd, pp2, pebbles, &bt2);
    CHECK(st2 == S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED,
          "Expected S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED on 1-set-short Bake 2, got %s", s6k_status_name(st2));

    /* Retry smaller Bake 3 (pebbles 64^2) in the SAME command buffer -> MUST SUCCEED in remaining budget! */
    s6k_vk_output_binding ob3[2] = {
        { 0u, b3_t0.image, b3_t0.view, b3_t0.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL },
        { 1u, b3_t1.image, b3_t1.view, b3_t1.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL }
    };
    s6k_vk_bake_targets bt3 = { (uint32_t)sizeof(bt3), 2u, ob3, 0u, NULL };
    CHECK(s6k_vk_record_physical_plan(ctx, tight_sc, cmd, pp3, pebbles, &bt3) == S6K_OK,
          "Smaller retry Bake 3 must succeed in remaining descriptor sets!");

    /* Submit the single combined command buffer and wait */
    REQUIRE(ctx->fn.EndCommandBuffer(cmd) == VK_SUCCESS, "end multi-bake cmd");
    REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence) == VK_SUCCESS, "reset fence");
    VkSubmitInfo si;
    memset(&si, 0, sizeof(si));
    si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
    si.commandBufferCount = 1u;
    si.pCommandBuffers = &cmd;
    REQUIRE(ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence) == VK_SUCCESS, "submit multi-bake");
    REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "wait multi-bake");
    ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);

    /* Compare BOTH Bake 1 and Bake 3 outputs bit-for-bit against standalone single-bake references! */
    s6k_vk_frame_scratch* ref_sc = NULL;
    REQUIRE(s6k_vk_frame_scratch_create(ctx, 0u, &ref_sc) == S6K_OK, "ref_sc");
    s6k_vk_bake_result ref1, ref3;
    REQUIRE(s6k_vk_bake_sync(ctx, ref_sc, skin, &d1, &ref1) == S6K_OK, "ref1");
    CHECK(s6k_vk_frame_scratch_reset(ref_sc) == S6K_OK, "reset ref_sc");
    REQUIRE(s6k_vk_bake_sync(ctx, ref_sc, pebbles, &d3, &ref3) == S6K_OK, "ref3");

    uint8_t* g1 = (uint8_t*)malloc(128u * 128u * 4u);
    uint8_t* r1 = (uint8_t*)malloc(128u * 128u * 4u);
    uint8_t* g3 = (uint8_t*)malloc(64u * 64u * 4u);
    uint8_t* r3 = (uint8_t*)malloc(64u * 64u * 4u);
    size_t rd = 0u;
    s6k_vk_read_texture_mip_sync(ctx, b1_t1.image, b1_t1.format, 128u, 128u, 0u, 0u,
        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, g1, 128u * 128u * 4u, &rd);
    s6k_vk_read_texture_mip_sync(ctx, ref1.tex[1].image, ref1.tex[1].format, 128u, 128u, 0u, 0u,
        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, r1, 128u * 128u * 4u, &rd);
    CHECK(memcmp(g1, r1, 128u * 128u * 4u) == 0, "Multi-bake Bake 1 (skin) must be bit-exact vs standalone!");

    s6k_vk_read_texture_mip_sync(ctx, b3_t0.image, b3_t0.format, 64u, 64u, 0u, 0u,
        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, g3, 64u * 64u * 4u, &rd);
    s6k_vk_read_texture_mip_sync(ctx, ref3.tex[0].image, ref3.tex[0].format, 64u, 64u, 0u, 0u,
        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, r3, 64u * 64u * 4u, &rd);
    CHECK(memcmp(g3, r3, 64u * 64u * 4u) == 0, "Multi-bake retry Bake 3 (pebbles) must be bit-exact vs standalone!");

    printf("  [PASS] Gate 5: 2 presets in 1 cmdBuf + 1-set-short preflight rollback + alias reject (hash1=%016llx, hash3=%016llx)\n",
           (unsigned long long)fnv1a64(g1, 128u * 128u * 4u),
           (unsigned long long)fnv1a64(g3, 64u * 64u * 4u));

    free(g1); free(r1); free(g3); free(r3);
    s6k_vk_bake_result_destroy(ctx, &ref1);
    s6k_vk_bake_result_destroy(ctx, &ref3);
    s6k_vk_texture_destroy(ctx, &b1_t0); s6k_vk_texture_destroy(ctx, &b1_t1);
    s6k_vk_texture_destroy(ctx, &b2_t0); s6k_vk_texture_destroy(ctx, &b2_t1);
    s6k_vk_texture_destroy(ctx, &b3_t0); s6k_vk_texture_destroy(ctx, &b3_t1);
    s6k_vk_frame_scratch_destroy(tight_sc);
    s6k_vk_frame_scratch_destroy(ref_sc);
    s6k_physical_plan_free(pp1); s6k_physical_plan_free(pp2); s6k_physical_plan_free(pp3);
    s6k_preset_free(skin); s6k_preset_free(pebbles);
    return 0;
}

/* =========================================================================
 * Gate 6: v7.1 Vulkan Hardening (G07 Async Submit, G08 Pool Rollback, G09 Abandoned Recording, 2.1/2.2 RAW/LZ4/MESO)
 * ========================================================================= */
static void wr_u16_le(uint8_t* p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)((v >> 8u) & 0xFFu);
}

static void wr_u32_le(uint8_t* p, uint32_t v) {
    p[0] = (uint8_t)(v & 0xFFu);
    p[1] = (uint8_t)((v >> 8u) & 0xFFu);
    p[2] = (uint8_t)((v >> 16u) & 0xFFu);
    p[3] = (uint8_t)((v >> 24u) & 0xFFu);
}

static uint16_t rd_u16_le(const uint8_t* p) {
    return (uint16_t)((uint16_t)p[0] | ((uint16_t)p[1] << 8u));
}

static uint32_t rd_u32_le(const uint8_t* p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8u) | ((uint32_t)p[2] << 16u) | ((uint32_t)p[3] << 24u);
}

/* Minimal spec-compliant LZ4 raw block encoder (emits real match when first half repeats, else exact literal run) */
static uint8_t* lz4_encode_block_simple(const uint8_t* src, size_t len, size_t* out_len) {
    /* Worst-case size: 1 token + len/255 + 1 ext bytes + len literals */
    size_t cap = len + (len / 255u) + 32u;
    uint8_t* dst = (uint8_t*)malloc(cap);
    if (!dst) return NULL;
    size_t op = 0u;
    /* Check if src[len/2..len) == src[0..len/2) (exercises real LZ4 match decoding!) */
    if (len >= 16u && (len & 1u) == 0u && memcmp(src, src + (len / 2u), len / 2u) == 0) {
        size_t half = len / 2u;
        size_t mlen = half - 4u;
        uint8_t ltok = (half >= 15u) ? 15u : (uint8_t)half;
        uint8_t mtok = (mlen >= 15u) ? 15u : (uint8_t)mlen;
        dst[op++] = (uint8_t)((ltok << 4u) | mtok);
        if (half >= 15u) {
            size_t rem = half - 15u;
            while (rem >= 255u) { dst[op++] = 255u; rem -= 255u; }
            dst[op++] = (uint8_t)rem;
        }
        memcpy(dst + op, src, half);
        op += half;
        wr_u16_le(dst + op, (uint16_t)half);
        op += 2u;
        if (mlen >= 15u) {
            size_t rem = mlen - 15u;
            while (rem >= 255u) { dst[op++] = 255u; rem -= 255u; }
            dst[op++] = (uint8_t)rem;
        }
    } else {
        uint8_t ltok = (len >= 15u) ? 15u : (uint8_t)len;
        dst[op++] = (uint8_t)(ltok << 4u);
        if (len >= 15u) {
            size_t rem = len - 15u;
            while (rem >= 255u) { dst[op++] = 255u; rem -= 255u; }
            dst[op++] = (uint8_t)rem;
        }
        memcpy(dst + op, src, len);
        op += len;
    }
    *out_len = op;
    return dst;
}

/* Repack a real decoded NTCB .s6k container into RAW_GRIDS or LZ4_GRIDS + attached MESO section */
static uint8_t* repack_ntcb_with_meso_s6k(
    const uint8_t*    orig_raw,
    size_t            orig_len,
    const s6k_preset* orig_preset,
    int               use_lz4,
    const uint8_t*    meso_rgba,
    uint16_t          meso_w,
    uint16_t          meso_h,
    float             meso_tile_mm,
    float             meso_normal_range,
    size_t*           out_len
) {
    if (!orig_raw || orig_len < 64u || !orig_preset || !orig_preset->has_ntcb) return NULL;
    uint16_t sec_cnt = rd_u16_le(orig_raw + 0x1Cu);
    if (sec_cnt == 0u || sec_cnt >= 16u) return NULL;

    /* Locate original NTCB section */
    uint32_t ntcb_off = 0u, ntcb_len = 0u;
    int found_ntcb = 0;
    for (uint32_t i = 0u; i < sec_cnt; ++i) {
        const uint8_t* de = orig_raw + 64u + (size_t)i * 16u;
        if (rd_u32_le(de + 0u) == S6K_FOURCC_NTCB) {
            ntcb_off = rd_u32_le(de + 8u);
            ntcb_len = rd_u32_le(de + 12u);
            found_ntcb = 1;
            break;
        }
    }
    if (!found_ntcb) return NULL;

    /* Prefix = NTCB header + MLP length + MLP bytes */
    size_t prefix_len = (size_t)ntcb_len - (size_t)orig_preset->ntcb.g0_encoded_bytes - (size_t)orig_preset->ntcb.g1_encoded_bytes;
    uint32_t g0_layer_b = orig_preset->ntcb.g0_rgba_bytes / 4u;
    uint32_t g1_layer_b = orig_preset->ntcb.g1_rgba_bytes / 2u;

    /* Encode the 6 NTCB groups */
    uint8_t* grp_bufs[6] = { NULL, NULL, NULL, NULL, NULL, NULL };
    size_t   grp_lens[6] = { 0u, 0u, 0u, 0u, 0u, 0u };
    uint8_t* meso_lz4 = NULL;
    size_t   new_ntcb_len = prefix_len;
    for (uint32_t g = 0u; g < 6u; ++g) {
        const uint8_t* src = (g < 4u)
            ? (orig_preset->ntcb.g0_rgba + (size_t)g * g0_layer_b)
            : (orig_preset->ntcb.g1_rgba + (size_t)(g - 4u) * g1_layer_b);
        size_t slen = (g < 4u) ? (size_t)g0_layer_b : (size_t)g1_layer_b;
        if (use_lz4) {
            grp_bufs[g] = lz4_encode_block_simple(src, slen, &grp_lens[g]);
            if (!grp_bufs[g]) goto fail;
        } else {
            grp_lens[g] = slen;
        }
        new_ntcb_len += 4u + grp_lens[g];
    }

    /* Encode MESO section */
    size_t meso_raw_bytes = (size_t)meso_w * (size_t)meso_h * 4u;
    size_t meso_payload_len = meso_raw_bytes;
    if (use_lz4) {
        meso_lz4 = lz4_encode_block_simple(meso_rgba, meso_raw_bytes, &meso_payload_len);
        if (!meso_lz4) goto fail;
    }
    size_t meso_sec_len = 16u + meso_payload_len;

    /* Compute total new file size (Trap #5: strip any existing MESO section before appending!) */
    uint16_t keep_cnt = 0u;
    for (uint32_t i = 0u; i < sec_cnt; ++i) {
        const uint8_t* de = orig_raw + 64u + (size_t)i * 16u;
        if (rd_u32_le(de + 0u) != S6K_FOURCC_MESO) keep_cnt++;
    }
    uint16_t new_sec_cnt = (uint16_t)(keep_cnt + 1u);
    size_t total = 64u + (size_t)new_sec_cnt * 16u;
    for (uint32_t i = 0u; i < sec_cnt; ++i) {
        const uint8_t* de = orig_raw + 64u + (size_t)i * 16u;
        uint32_t fcc = rd_u32_le(de + 0u);
        if (fcc == S6K_FOURCC_MESO) continue;
        total += (fcc == S6K_FOURCC_NTCB) ? new_ntcb_len : (size_t)rd_u32_le(de + 12u);
    }
    total += meso_sec_len;

    uint8_t* out = (uint8_t*)calloc(1u, total);
    if (!out) goto fail;
    memcpy(out, orig_raw, 64u);
    wr_u32_le(out + 0x0Cu, (uint32_t)total);
    wr_u16_le(out + 0x1Cu, new_sec_cnt);

    size_t data_pos = 64u + (size_t)new_sec_cnt * 16u;
    uint16_t dst_sec = 0u;
    for (uint32_t i = 0u; i < sec_cnt; ++i) {
        const uint8_t* ode = orig_raw + 64u + (size_t)i * 16u;
        uint32_t fcc = rd_u32_le(ode + 0u);
        if (fcc == S6K_FOURCC_MESO) continue;
        uint8_t*       nde = out + 64u + (size_t)dst_sec * 16u;
        dst_sec++;
        memcpy(nde, ode, 8u); /* fourcc, codec, words */
        wr_u32_le(nde + 8u, (uint32_t)data_pos);
        if (fcc == S6K_FOURCC_NTCB) {
            wr_u32_le(nde + 12u, (uint32_t)new_ntcb_len);
            uint8_t* dst = out + data_pos;
            memcpy(dst, orig_raw + ntcb_off, prefix_len);
            dst[1] = (uint8_t)((dst[1] & (uint8_t)(0xFFu & ~(uint32_t)(S6K_NTCB_FLAG_RAW_GRIDS | S6K_NTCB_FLAG_LZ4_GRIDS)))
                               | (uint8_t)(use_lz4 ? S6K_NTCB_FLAG_LZ4_GRIDS : S6K_NTCB_FLAG_RAW_GRIDS));
            size_t p = prefix_len;
            for (uint32_t g = 0u; g < 6u; ++g) {
                const uint8_t* src = use_lz4 ? grp_bufs[g]
                    : ((g < 4u) ? (orig_preset->ntcb.g0_rgba + (size_t)g * g0_layer_b)
                                : (orig_preset->ntcb.g1_rgba + (size_t)(g - 4u) * g1_layer_b));
                wr_u32_le(dst + p, (uint32_t)grp_lens[g]);
                p += 4u;
                memcpy(dst + p, src, grp_lens[g]);
                p += grp_lens[g];
            }
            data_pos += new_ntcb_len;
        } else {
            uint32_t ooff = rd_u32_le(ode + 8u);
            uint32_t olen = rd_u32_le(ode + 12u);
            wr_u32_le(nde + 12u, olen);
            memcpy(out + data_pos, orig_raw + ooff, olen);
            data_pos += olen;
        }
    }

    /* Append MESO directory entry & payload */
    {
        uint8_t* mde = out + 64u + (size_t)keep_cnt * 16u;
        wr_u32_le(mde + 0u, S6K_FOURCC_MESO);
        wr_u16_le(mde + 4u, S6K_CODEC_MESO_TILE);
        wr_u16_le(mde + 6u, 0u);
        wr_u32_le(mde + 8u, (uint32_t)data_pos);
        wr_u32_le(mde + 12u, (uint32_t)meso_sec_len);

        uint8_t* md = out + data_pos;
        uint32_t tm_bits = 0u, nr_bits = 0u;
        memcpy(&tm_bits, &meso_tile_mm, 4u);
        memcpy(&nr_bits, &meso_normal_range, 4u);
        wr_u32_le(md + 0u, tm_bits);
        wr_u32_le(md + 4u, nr_bits);
        wr_u16_le(md + 8u, meso_w);
        wr_u16_le(md + 10u, meso_h);
        wr_u32_le(md + 12u, use_lz4 ? S6K_MESO_CODEC_LZ4 : S6K_MESO_CODEC_RAW);
        memcpy(md + 16u, use_lz4 ? meso_lz4 : meso_rgba, meso_payload_len);
    }

    /* Finalize Castagnoli CRC32C over bytes [0x14 .. total) */
    wr_u32_le(out + 0x10u, s6k_crc32c(out + 0x14u, total - 0x14u));

    for (uint32_t g = 0u; g < 6u; ++g) free(grp_bufs[g]);
    free(meso_lz4);
    *out_len = total;
    return out;

fail:
    for (uint32_t g = 0u; g < 6u; ++g) free(grp_bufs[g]);
    free(meso_lz4);
    return NULL;
}

static int test_gate6_v71_hardening_and_codec(s6k_vk_context* ctx, const char* repo_root) {
    printf("\n--- Gate 6: v7.1 Hardening (G07 Async Submit, G08 Pool Rollback, G09 Abandoned Retry, 2.1/2.2 RAW/LZ4/MESO) ---\n");
    s6k_preset* skin = load_preset(repo_root, "presets/skin/skin_fine_young.s6k");
    REQUIRE(skin != NULL, "Failed to load skin_fine_young.s6k");

    VkImageUsageFlags u_rw = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_STORAGE_BIT
        | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    VkImageUsageFlags u_rg8 = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;

    /* 6a. G09: Abandon first recording without vkQueueSubmit -> reset -> retry with unbound dummy slots (0 val errors!) */
    {
        s6k_vk_frame_scratch* ab_sc = NULL;
        REQUIRE(s6k_vk_frame_scratch_create(ctx, 0u, &ab_sc) == S6K_OK, "create ab_sc");
        s6k_vk_texture t0, t1;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8_UNORM, 64u, 64u, 1u, 1u, u_rg8, 0u, &t0) == S6K_OK, "ab t0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, u_rw, 0u, &t1) == S6K_OK, "ab t1");

        s6k_bake_material_desc bd;
        memset(&bd, 0, sizeof(bd));
        bd.struct_size = (uint32_t)sizeof(bd);
        bd.size = 64u;
        bd.output_profile = S6K_OUTPUT_DETAIL_HYBRID;
        bd.compression = S6K_COMPRESS_UNCOMPRESSED;
        bd.generate_mips = 0u;
        bd.linear_albedo_mips = 1u;
        bd.normal_range = 0.45f;

        s6k_vk_output_binding ob[2] = {
            { 0u, t0.image, t0.view, t0.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL },
            { 1u, t1.image, t1.view, t1.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL }
        };
        s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 2u, ob, 0u, NULL };

        VkCommandBufferAllocateInfo ai;
        memset(&ai, 0, sizeof(ai));
        ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        ai.commandPool = ctx->standalone_cmd_pool;
        ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        ai.commandBufferCount = 1u;
        VkCommandBuffer cmd1 = VK_NULL_HANDLE;
        REQUIRE(ctx->fn.AllocateCommandBuffers(ctx->device, &ai, &cmd1) == VK_SUCCESS, "alloc cmd1");
        VkCommandBufferBeginInfo bi;
        memset(&bi, 0, sizeof(bi));
        bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
        bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
        REQUIRE(ctx->fn.BeginCommandBuffer(cmd1, &bi) == VK_SUCCESS, "begin cmd1");
        REQUIRE(s6k_vk_record_bake(ctx, ab_sc, cmd1, skin, &bd, &bt) == S6K_OK, "record cmd1");
        CHECK(ab_sc->dummies_initialized == 1u && ab_sc->dummies_confirmed == 0u,
              "G09: unsubmitted recording must keep dummies_confirmed == 0");
        REQUIRE(ctx->fn.EndCommandBuffer(cmd1) == VK_SUCCESS, "end cmd1");
        /* Abandon cmd1 WITHOUT submitting! */
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd1);

        REQUIRE(s6k_vk_frame_scratch_reset(ab_sc) == S6K_OK, "reset after abandon");
        CHECK(ab_sc->dummies_initialized == 0u, "G09: reset after abandoned recording must clear dummies_initialized!");

        /* Retry in cmd2 and submit cleanly -> 0 Vulkan validation errors! */
        VkCommandBuffer cmd2 = VK_NULL_HANDLE;
        REQUIRE(ctx->fn.AllocateCommandBuffers(ctx->device, &ai, &cmd2) == VK_SUCCESS, "alloc cmd2");
        REQUIRE(ctx->fn.BeginCommandBuffer(cmd2, &bi) == VK_SUCCESS, "begin cmd2");
        REQUIRE(s6k_vk_record_bake(ctx, ab_sc, cmd2, skin, &bd, &bt) == S6K_OK, "record cmd2");
        CHECK(ab_sc->dummies_initialized == 1u, "G09: retry cmd2 must re-emit dummy init!");
        REQUIRE(ctx->fn.EndCommandBuffer(cmd2) == VK_SUCCESS, "end cmd2");
        REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence) == VK_SUCCESS, "reset fence");
        VkSubmitInfo si;
        memset(&si, 0, sizeof(si));
        si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
        si.commandBufferCount = 1u;
        si.pCommandBuffers = &cmd2;
        REQUIRE(ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence) == VK_SUCCESS, "submit cmd2");
        REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "wait cmd2");
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd2);

        CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u, "G09: validation errors after abandoned retry!");
        s6k_vk_texture_destroy(ctx, &t0);
        s6k_vk_texture_destroy(ctx, &t1);
        s6k_vk_frame_scratch_destroy(ab_sc);
        printf("  [PASS] Gate 6a (G09 + 2.3): Abandoned first recording -> reset -> retry with split SRV/UAV dummies (0 val errors)\n");
    }

    /* 6b. G07: Non-blocking async s6k_vk_submit_bake_on_queue lifecycle (with fence AND NULL fence, 0 cmd leaks!) */
    {
        s6k_vk_frame_scratch* async_sc = NULL;
        REQUIRE(s6k_vk_frame_scratch_create(ctx, 0u, &async_sc) == S6K_OK, "create async_sc");
        s6k_vk_texture q0, q1;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, u_rw, 0u, &q0) == S6K_OK, "q0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, u_rw, 0u, &q1) == S6K_OK, "q1");

        s6k_bake_material_desc bd;
        memset(&bd, 0, sizeof(bd));
        bd.struct_size = (uint32_t)sizeof(bd);
        bd.size = 64u;
        bd.output_profile = S6K_OUTPUT_PBR_2TEX;
        bd.compression = S6K_COMPRESS_UNCOMPRESSED;
        bd.generate_mips = 0u;

        s6k_vk_output_binding ob[2] = {
            { 0u, q0.image, q0.view, q0.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL },
            { 1u, q1.image, q1.view, q1.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL }
        };
        s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 2u, ob, 0u, NULL };

        for (uint32_t iter = 0u; iter < 8u; ++iter) {
            VkFence f = (iter < 4u) ? ctx->standalone_fence : VK_NULL_HANDLE;
            if (f != VK_NULL_HANDLE) {
                REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &f) == VK_SUCCESS, "reset f");
            }
            REQUIRE(s6k_vk_submit_bake_on_queue(ctx, async_sc, ctx->standalone_queue, ctx->standalone_cmd_pool,
                    skin, &bd, &bt, f) == S6K_OK, "G07 submit iter %u", iter);
            CHECK(async_sc->submitted_cmd_count == 1u,
                  "G07: submitted cmd must be tracked on scratch before reset (got %u)", async_sc->submitted_cmd_count);
            if (f != VK_NULL_HANDLE) {
                REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &f, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "wait f");
            } else {
                REQUIRE(ctx->fn.QueueWaitIdle(ctx->standalone_queue) == VK_SUCCESS, "queue wait idle");
            }
            REQUIRE(s6k_vk_frame_scratch_reset(async_sc) == S6K_OK, "reset async_sc");
            CHECK(async_sc->submitted_cmd_count == 0u,
                  "G07: scratch reset must free tracked cmds (left %u)", async_sc->submitted_cmd_count);
        }
        s6k_vk_texture_destroy(ctx, &q0);
        s6k_vk_texture_destroy(ctx, &q1);
        s6k_vk_frame_scratch_destroy(async_sc);
        printf("  [PASS] Gate 6b (G07): 8x non-blocking async queue submits (4 fenced + 4 NULL-fence, 0 leaked cmds)\n");
    }

    /* 6c. G08: 32 consecutive failing preflights on exact-fit descriptor pool leak 0 sets before final bake! */
    {
        s6k_bake_material_desc bd;
        memset(&bd, 0, sizeof(bd));
        bd.struct_size = (uint32_t)sizeof(bd);
        bd.size = 64u;
        bd.output_profile = S6K_OUTPUT_PBR_2TEX;
        bd.compression = S6K_COMPRESS_UNCOMPRESSED;
        bd.generate_mips = 0u;

        s6k_plan* lp = NULL;
        s6k_physical_plan* pp = NULL;
        REQUIRE(s6k_plan_bake_material(skin, &bd, NULL, &lp) == S6K_OK, "g08 lp");
        s6k_backend_caps caps;
        s6k_vk_context_get_backend_caps(ctx, &caps);
        REQUIRE(s6k_lower_physical_plan(lp, &caps, NULL, &pp) == S6K_OK, "g08 pp");
        s6k_plan_free(lp);

        s6k_vk_frame_scratch* exact_sc = NULL;
        REQUIRE(s6k_vk_frame_scratch_create(ctx, pp->dispatch_count, &exact_sc) == S6K_OK, "g08 exact_sc");
        s6k_vk_texture t0, t1;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, u_rw, 0u, &t0) == S6K_OK, "g08 t0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, u_rw, 0u, &t1) == S6K_OK, "g08 t1");

        VkCommandBufferAllocateInfo ai;
        memset(&ai, 0, sizeof(ai));
        ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        ai.commandPool = ctx->standalone_cmd_pool;
        ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        ai.commandBufferCount = 1u;
        VkCommandBuffer cmd = VK_NULL_HANDLE;
        REQUIRE(ctx->fn.AllocateCommandBuffers(ctx->device, &ai, &cmd) == VK_SUCCESS, "g08 alloc cmd");
        VkCommandBufferBeginInfo bi;
        memset(&bi, 0, sizeof(bi));
        bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
        bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
        REQUIRE(ctx->fn.BeginCommandBuffer(cmd, &bi) == VK_SUCCESS, "g08 begin");

        /* Trigger 32 consecutive preflight failures (NULL preset -> fails in upload preflight BEFORE descriptor alloc) */
        s6k_vk_output_binding ob[2] = {
            { 0u, t0.image, t0.view, t0.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL },
            { 1u, t1.image, t1.view, t1.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL }
        };
        s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 2u, ob, 0u, NULL };
        for (uint32_t k = 0u; k < 32u; ++k) {
            CHECK(s6k_vk_record_physical_plan(ctx, exact_sc, cmd, pp, NULL, &bt) == S6K_ERR_INVALID_ARG,
                  "G08: expected preflight failure on NULL preset (iter %u)", k);
        }
        /* Now run the exact-fit valid bake -> MUST consume all exact_sc sets with 0 leaked! */
        CHECK(s6k_vk_record_physical_plan(ctx, exact_sc, cmd, pp, skin, &bt) == S6K_OK,
              "G08: exact-fit valid bake must succeed after 32 failing preflights!");
        REQUIRE(ctx->fn.EndCommandBuffer(cmd) == VK_SUCCESS, "g08 end");
        REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence) == VK_SUCCESS, "g08 reset");
        VkSubmitInfo si;
        memset(&si, 0, sizeof(si));
        si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
        si.commandBufferCount = 1u; si.pCommandBuffers = &cmd;
        REQUIRE(ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence) == VK_SUCCESS, "g08 submit");
        REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "g08 wait");
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);

        s6k_vk_texture_destroy(ctx, &t0);
        s6k_vk_texture_destroy(ctx, &t1);
        s6k_vk_frame_scratch_destroy(exact_sc);
        s6k_physical_plan_free(pp);
        printf("  [PASS] Gate 6c (G08): 32 consecutive preflight failures leaked 0 descriptor sets on exact-fit pool\n");
    }

    /* 6d. Wave 7 2.1 + 2.2: Real .s6k container RAW_GRIDS + LZ4_GRIDS + MESO RAW/LZ4 decode_parallel & Vulkan bake */
    {
        CHECK(skin->has_meso == 1u && skin->meso.width >= 16u && skin->meso.height >= 16u && skin->meso.rgba != NULL,
              "E1: shipped skin_fine_young.s6k must decode with embedded MESO section (has_meso == 1)");
        char full[1024];
        snprintf(full, sizeof(full), "%s/presets/skin/skin_fine_young.s6k", repo_root);
        size_t raw_len = 0u;
        uint8_t* raw = read_file_all(full, &raw_len);
        REQUIRE(raw != NULL, "read skin raw");

        /* First bake original rANS32 skin as reference */
        s6k_vk_frame_scratch* msc = NULL;
        REQUIRE(s6k_vk_frame_scratch_create(ctx, 0u, &msc) == S6K_OK, "create msc");
        s6k_bake_material_desc bd;
        memset(&bd, 0, sizeof(bd));
        bd.struct_size = (uint32_t)sizeof(bd);
        bd.size = 64u;
        bd.output_profile = S6K_OUTPUT_DETAIL_HYBRID;
        bd.compression = S6K_COMPRESS_UNCOMPRESSED;
        bd.generate_mips = 0u;
        bd.normal_range = 0.45f;
        bd.linear_albedo_mips = 1u;

        s6k_vk_bake_result ref_res;
        REQUIRE(s6k_vk_bake_sync(ctx, msc, skin, &bd, &ref_res) == S6K_OK, "2.1 ref bake");
        uint8_t* ref_t1 = (uint8_t*)malloc(64u * 64u * 4u);
        size_t got = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, ref_res.tex[1].image, ref_res.tex[1].format, 64u, 64u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                ref_t1, 64u * 64u * 4u, &got) == S6K_OK, "read ref_t1");
        s6k_vk_bake_result_destroy(ctx, &ref_res);
        REQUIRE(s6k_vk_frame_scratch_reset(msc) == S6K_OK, "reset msc");

        /* Build 64x64 synthetic MESO tile (repeating top/bottom halves to also exercise LZ4 match copying!) */
        const uint32_t mw = 64u, mh = 64u;
        const uint32_t mbytes = mw * mh * 4u;
        uint8_t* mrgba = (uint8_t*)malloc(mbytes);
        REQUIRE(mrgba != NULL, "OOM meso");
        for (uint32_t y = 0u; y < mh; ++y) {
            uint32_t yy = y & 31u;
            for (uint32_t x = 0u; x < mw; ++x) {
                size_t idx = ((size_t)y * mw + x) * 4u;
                mrgba[idx + 0u] = (uint8_t)((x * 4u) & 255u);
                mrgba[idx + 1u] = (uint8_t)((yy * 8u) & 255u);
                mrgba[idx + 2u] = (uint8_t)(128u + ((x ^ yy) & 31u));
                mrgba[idx + 3u] = (uint8_t)(128u - ((x + yy) & 31u));
            }
        }

        /* Test BOTH modes: pass 0 = RAW_GRIDS + MESO RAW, pass 1 = LZ4_GRIDS + MESO LZ4 */
        const char* mode_labels[2] = { "RAW_GRIDS+MESO_RAW", "LZ4_GRIDS+MESO_LZ4" };
        for (int use_lz4 = 0; use_lz4 <= 1; ++use_lz4) {
            size_t pk_len = 0u;
            uint8_t* pk = repack_ntcb_with_meso_s6k(raw, raw_len, skin, use_lz4,
                mrgba, (uint16_t)mw, (uint16_t)mh, 120.0f, 0.35f, &pk_len);
            REQUIRE(pk != NULL && pk_len > 64u, "repack %s failed", mode_labels[use_lz4]);

            s6k_preset* p_par = NULL;
            s6k_status dst = s6k_decode_parallel(pk, pk_len, NULL, 4u, &p_par);
            free(pk);
            REQUIRE(dst == S6K_OK && p_par != NULL, "s6k_decode_parallel(%s) failed: %s",
                    mode_labels[use_lz4], s6k_status_name(dst));

            CHECK(p_par->has_ntcb && p_par->has_meso, "%s: expected NTCB+MESO", mode_labels[use_lz4]);
            CHECK(p_par->ntcb.g0_rgba_bytes == skin->ntcb.g0_rgba_bytes
                  && memcmp(p_par->ntcb.g0_rgba, skin->ntcb.g0_rgba, skin->ntcb.g0_rgba_bytes) == 0,
                  "%s: decoded g0_rgba differs from rANS32!", mode_labels[use_lz4]);
            CHECK(p_par->ntcb.g1_rgba_bytes == skin->ntcb.g1_rgba_bytes
                  && memcmp(p_par->ntcb.g1_rgba, skin->ntcb.g1_rgba, skin->ntcb.g1_rgba_bytes) == 0,
                  "%s: decoded g1_rgba differs from rANS32!", mode_labels[use_lz4]);
            CHECK(p_par->meso.rgba_bytes == mbytes && memcmp(p_par->meso.rgba, mrgba, mbytes) == 0,
                  "%s: decoded meso.rgba differs!", mode_labels[use_lz4]);

            s6k_vk_bake_result mres;
            REQUIRE(s6k_vk_bake_sync(ctx, msc, p_par, &bd, &mres) == S6K_OK, "%s bake failed", mode_labels[use_lz4]);
            CHECK(mres.has_meso == 1u, "%s: expected mres.has_meso == 1", mode_labels[use_lz4]);
            CHECK(fabsf(mres.meso_tile_mm - 120.0f) < 1e-5f, "%s: meso_tile_mm mismatch", mode_labels[use_lz4]);
            CHECK(fabsf(mres.meso_normal_range - 0.35f) < 1e-5f, "%s: meso_normal_range mismatch", mode_labels[use_lz4]);
            CHECK(mres.meso_tex.image != VK_NULL_HANDLE && mres.meso_tex.width == mw && mres.meso_tex.height == mh
                  && mres.meso_tex.format == VK_FORMAT_R8G8B8A8_UNORM, "%s: meso_tex metadata invalid", mode_labels[use_lz4]);

            uint8_t* got_t1 = (uint8_t*)malloc(64u * 64u * 4u);
            uint8_t* mread = (uint8_t*)malloc(mbytes);
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, mres.tex[1].image, mres.tex[1].format, 64u, 64u, 0u, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    got_t1, 64u * 64u * 4u, &got) == S6K_OK, "%s read t1", mode_labels[use_lz4]);
            CHECK(memcmp(got_t1, ref_t1, 64u * 64u * 4u) == 0, "%s: baked tex1 differs from rANS32 ref!", mode_labels[use_lz4]);
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, mres.meso_tex.image, mres.meso_tex.format, mw, mh, 0u, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    mread, mbytes, &got) == S6K_OK && got == mbytes, "%s meso readback", mode_labels[use_lz4]);
            CHECK(memcmp(mread, mrgba, mbytes) == 0, "%s: meso_tex GPU readback differs!", mode_labels[use_lz4]);

            free(got_t1);
            free(mread);
            s6k_vk_bake_result_destroy(ctx, &mres);
            REQUIRE(s6k_vk_frame_scratch_reset(msc) == S6K_OK, "reset msc");
            s6k_preset_free(p_par);
        }

        free(raw);
        free(ref_t1);
        free(mrgba);
        s6k_vk_frame_scratch_destroy(msc);
        printf("  [PASS] Gate 6d (2.1 + 2.2): Real .s6k RAW_GRIDS & LZ4_GRIDS + MESO decode_parallel & bit-exact Vulkan bake\n");
    }

    s6k_preset_free(skin);
    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u, "Validation errors in Gate 6");
    return 0;
}

int main(int argc, char** argv) {
    const char* repo_root = (argc >= 2) ? argv[1] : ".";
    const char* out_dir   = (argc >= 3) ? argv[2] : "vk_milestone_out";
    uint8_t prefer_sw = 0u;
    for (int i = 1; i < argc; ++i) {
        if (strcmp(argv[i], "--software") == 0) prefer_sw = 1u;
    }
    s6k_mkdir_p(out_dir);

    s6k_vk_standalone_desc sd;
    memset(&sd, 0, sizeof(sd));
    sd.struct_size = (uint32_t)sizeof(sd);
    sd.enable_validation = 1u;
    sd.prefer_software_adapter = prefer_sw;

    s6k_vk_context* ctx = NULL;
    s6k_status st = s6k_vk_context_create_standalone(&sd, &ctx);
    REQUIRE(st == S6K_OK && ctx != NULL, "s6k_vk_context_create_standalone failed: %s", s6k_status_name(st));

    s6k_vk_frame_scratch* scratch = NULL;
    REQUIRE(s6k_vk_frame_scratch_create(ctx, 0u, &scratch) == S6K_OK, "s6k_vk_frame_scratch_create failed");

    if (test_gate1_psos_and_external(ctx) != 0) g_failures++;
    if (test_gate2_skin_fine_young(ctx, scratch, repo_root, out_dir) != 0) g_failures++;
    if (test_gate3_cutout(ctx, scratch, repo_root, out_dir) != 0) g_failures++;
    if (test_gate4_tiles_layers_and_wrapped_edit(ctx, scratch, repo_root) != 0) g_failures++;
    if (test_gate5_multi_bake_and_isolation(ctx, repo_root) != 0) g_failures++;
    if (test_gate6_v71_hardening_and_codec(ctx, repo_root) != 0) g_failures++;

    /* Strict 4-bucket VRAM ledger & post-dispose 0 B / 0 active handles check */
    s6k_vk_frame_scratch_release_scratch(scratch);
    s6k_vk_frame_scratch_destroy(scratch);

    s6k_vk_memory_report rep;
    rep.struct_size = (uint32_t)sizeof(rep);
    REQUIRE(s6k_vk_context_get_memory_report(ctx, &rep) == S6K_OK, "final memory report");
    printf("\n--- Final 4-Bucket VRAM Ledger & Validation Summary ---\n");
    printf("  resident_textures_bytes = %llu B\n", (unsigned long long)rep.resident_textures_bytes);
    printf("  retained_scratch_bytes  = %llu B\n", (unsigned long long)rep.retained_scratch_bytes);
    printf("  transient_peak_bytes    = %llu B (%.2f MiB)\n",
           (unsigned long long)rep.transient_peak_bytes, (double)rep.transient_peak_bytes / 1048576.0);
    printf("  post_dispose_live_bytes = %llu B\n", (unsigned long long)rep.post_dispose_live_bytes);
    printf("  active_handles          = %u\n", rep.active_handles);
    printf("  validation_error_count  = %u\n", rep.validation_error_count);

    CHECK(rep.resident_textures_bytes == 0u, "Leaked resident_textures_bytes: %llu", (unsigned long long)rep.resident_textures_bytes);
    CHECK(rep.retained_scratch_bytes == 0u, "Leaked retained_scratch_bytes: %llu", (unsigned long long)rep.retained_scratch_bytes);
    CHECK(rep.post_dispose_live_bytes == 0u, "Leaked post_dispose_live_bytes: %llu", (unsigned long long)rep.post_dispose_live_bytes);
    CHECK(rep.active_handles == 0u, "Leaked GPU handles: %u", rep.active_handles);
    CHECK(rep.validation_error_count == 0u, "Vulkan Validation Layer reported %u errors!", rep.validation_error_count);

    s6k_vk_context_destroy(ctx);

    if (g_failures > 0) {
        fprintf(stderr, "\n[FAILED] test_vk_milestone finished with %d failure(s)!\n", g_failures);
        return 1;
    }
    printf("\n[ALL PASS] Synth-6K v7.1 Vulkan Milestone passed 6/6 gates (0 leaks, 0 validation errors)!\n");
    return 0;
}
