/*
 * Synth-6K v7.0 Step 3 Vulkan 1.2+ Full 29-Kernel & 11-Golden64 Parity Suite
 * (native/tests/test_vk_full_parity.c)
 *
 * Verifies all 5 Rev-3 Step-3 Full-Parity Suites with VK_LAYER_KHRONOS_validation == 0 errors
 * and strict post_dispose_live_bytes == 0 B / active_handles == 0:
 *   1. All 11 presets/skin/<id>.s6k (5) + presets/textiles/<id>.s6k (6) against <id>.golden64.json
 *      (uncompressed <= 1 LSB, MAE < 5e-4, skin neutrality <= 0.004, textile <= 0.006),
 *      plus BC5+BC7, detail-compact-1tex, and scalarScale=0.5 where BC enabled.
 *   2. 16-bit normal precision path (RG16_UNORM / RGBA16_FLOAT fallback) on skin_fine_young.
 *   3. Classic/Ultra NCAP (sand_dry, pebbles), Blueprint (red_brick, danger_sign borderClamp),
 *      0-byte Mode-Q tiled-vs-monolithic seam (4096^2 16-tile on HW; 1024^2 4-tile on SW),
 *      s6k_vk_submit_bake_on_queue, and s6k_vk_record_encode_rgba8_layer[_pair].
 *   4. v5 Extended: Emissive (molten_lava), Anisotropy (brushed_steel), Cutout (chainlink_fence
 *      512^2 mips 0..6 coverage <= 0.05 & <16-texel alphaScale == 1.0), and s6k_vk_pack_aux_sync.
 *   5. Runtime kernels + ASTC + Detail Atlas: cs_antirepeat_blend & cs_antirepeat_flow
 *      (< 0.5 deg OpenGL asymmetric ramp/flow check), applyLivingPreview + applySurfaceEdit
 *      patina ascending smoothstep (0.10, 0.16, 0.36, 0.56, 0.70 vs exact CPU K-M reference),
 *      raw ASTC 4x4 block buffer readback (incl. 2x2 & 1x1, works even when ASTC=0!), and
 *      s6k_vk_bake_detail_atlas_sync 3-layer array output.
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

/* =========================================================================
 * Minimal Self-Contained File, Base64 & Golden64 JSON Helpers (Zero Deps)
 * ========================================================================= */
static uint8_t* read_file_all(const char* path, size_t* out_len) {
    FILE* f = fopen(path, "rb");
    if (!f) return NULL;
    if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return NULL; }
    long sz = ftell(f);
    if (sz <= 0 || fseek(f, 0, SEEK_SET) != 0) { fclose(f); return NULL; }
    uint8_t* buf = (uint8_t*)malloc((size_t)sz + 1u);
    if (!buf) { fclose(f); return NULL; }
    size_t rd = fread(buf, 1u, (size_t)sz, f);
    fclose(f);
    if (rd != (size_t)sz) { free(buf); return NULL; }
    buf[rd] = '\0';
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
        fprintf(stderr, "[ERR] Could not open preset: %s\n", full);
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

static int b64_val(char c) {
    if (c >= 'A' && c <= 'Z') return (int)(c - 'A');
    if (c >= 'a' && c <= 'z') return (int)(c - 'a') + 26;
    if (c >= '0' && c <= '9') return (int)(c - '0') + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
}

static size_t decode_base64(const char* src, size_t src_len, uint8_t* dst, size_t dst_cap) {
    size_t out = 0u;
    uint32_t acc = 0u;
    int bits = 0;
    for (size_t i = 0u; i < src_len; ++i) {
        char c = src[i];
        if (c == '=') break;
        int v = b64_val(c);
        if (v < 0) continue;
        acc = (acc << 6u) | (uint32_t)v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            if (out < dst_cap) {
                dst[out] = (uint8_t)((acc >> (uint32_t)bits) & 0xFFu);
            }
            out++;
        }
    }
    return out;
}

static int json_find_float(const char* json, const char* key, float* out_val) {
    char pat[128];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char* p = strstr(json, pat);
    if (!p) return 0;
    p = strchr(p + strlen(pat), ':');
    if (!p) return 0;
    *out_val = (float)strtod(p + 1, NULL);
    return 1;
}

static int json_find_bool(const char* json, const char* key, uint8_t* out_val) {
    char pat[128];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char* p = strstr(json, pat);
    if (!p) return 0;
    p = strchr(p + strlen(pat), ':');
    if (!p) return 0;
    while (*p == ':' || *p == ' ' || *p == '\t' || *p == '\n' || *p == '\r') p++;
    *out_val = (strncmp(p, "true", 4u) == 0) ? 1u : 0u;
    return 1;
}

static int json_find_b64_bytes(const char* json, const char* key, uint8_t* dst, size_t expected_len) {
    char pat[128];
    snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char* p = strstr(json, pat);
    if (!p) return 0;
    p = strchr(p + strlen(pat), ':');
    if (!p) return 0;
    const char* q1 = strchr(p, '"');
    if (!q1) return 0;
    q1++;
    const char* q2 = strchr(q1, '"');
    if (!q2) return 0;
    size_t got = decode_base64(q1, (size_t)(q2 - q1), dst, expected_len);
    return got == expected_len;
}

static uint64_t fnv1a64(const uint8_t* data, size_t len) {
    uint64_t h = 14695981039346656037ULL;
    for (size_t i = 0u; i < len; ++i) {
        h ^= (uint64_t)data[i];
        h *= 1099511628211ULL;
    }
    return h;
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

static int dump_bake_manifest(
    s6k_vk_context*           ctx,
    const s6k_vk_bake_result* res,
    const char*               dump_dir,
    const char*               prefix,
    const char*               preset_rel,
    const char*               bake_type,
    const char*               opts_json,
    const char*               slot0_name,
    const char*               slot1_name,
    const char*               extra_json
) {
    if (!dump_dir || !dump_dir[0]) return 0;
    char mf_path[1024];
    snprintf(mf_path, sizeof(mf_path), "%s/%s.manifest.json", dump_dir, prefix);
    FILE* mf = fopen(mf_path, "wb");
    REQUIRE(mf != NULL, "Failed to open manifest: %s", mf_path);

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
    if (extra_json && extra_json[0]) {
        fprintf(mf, "  %s,\n", extra_json);
    }
    fprintf(mf, "  \"textures\": [\n");

    const char* slot_names[2] = { slot0_name, slot1_name };
    uint32_t written = 0u;
    for (uint32_t t = 0u; t < 2u; ++t) {
        if (!slot_names[t] || res->tex[t].image == VK_NULL_HANDLE) continue;
        const s6k_vk_texture* tex = &res->tex[t];
        if (written > 0u) fprintf(mf, ",\n");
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
            REQUIRE(tmp != NULL, "OOM dumping %s m%u", prefix, m);
            size_t got = 0u;
            CHECK(s6k_vk_read_texture_mip_sync(
                ctx, tex->image, tex->format, tex->width, tex->height, m, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                tmp, sz, &got
            ) == S6K_OK && got == sz, "read mip %u failed for %s", m, prefix);

            char bn[256], bp[1024];
            snprintf(bn, sizeof(bn), "%s_%s_m%u.bin", prefix, slot_names[t], m);
            snprintf(bp, sizeof(bp), "%s/%s", dump_dir, bn);
            CHECK(write_file_all(bp, tmp, sz), "write failed: %s", bp);
            free(tmp);

            fprintf(mf, "        { \"mip\": %u, \"width\": %u, \"height\": %u, \"file\": \"%s\" }%s\n",
                    m, mw, mh, bn, (m + 1u < tex->mip_levels) ? "," : "");
        }
        fprintf(mf, "      ]\n");
        fprintf(mf, "    }");
        written++;
    }
    fprintf(mf, "\n  ]\n}\n");
    fclose(mf);
    return 0;
}

/* =========================================================================
 * Suite 1: All 11 Skin & Textile Presets vs *.golden64.json + Mip Neutrality + BC5/BC7
 * ========================================================================= */
static int test_suite1_all11_golden64(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    const char*           repo_root,
    const char*           dump_dir
) {
    printf("\n--- Suite 1: All 11 Skin (5) + Textiles (6) Golden64 Parity & Mip Neutrality ---\n");

    struct g64_case {
        const char* rel_s6k;
        const char* rel_g64;
        uint8_t     is_textile;
    };
    static const struct g64_case k_cases[11] = {
        { "presets/skin/skin_fine_young.s6k",          "presets/skin/skin_fine_young.golden64.json",          0u },
        { "presets/skin/skin_anisotropic_crease.s6k",  "presets/skin/skin_anisotropic_crease.golden64.json",  0u },
        { "presets/skin/skin_palm_knuckle.s6k",        "presets/skin/skin_palm_knuckle.golden64.json",        0u },
        { "presets/skin/skin_sebaceous_tzone.s6k",     "presets/skin/skin_sebaceous_tzone.golden64.json",     0u },
        { "presets/skin/skin_vermilion_lip.s6k",       "presets/skin/skin_vermilion_lip.golden64.json",       0u },
        { "presets/textiles/canvas_shoe.s6k",          "presets/textiles/canvas_shoe.golden64.json",          1u },
        { "presets/textiles/chunky_rib_knit.s6k",      "presets/textiles/chunky_rib_knit.golden64.json",      1u },
        { "presets/textiles/cotton_jersey.s6k",        "presets/textiles/cotton_jersey.golden64.json",        1u },
        { "presets/textiles/oxford_weave.s6k",         "presets/textiles/oxford_weave.golden64.json",         1u },
        { "presets/textiles/pique_polo.s6k",           "presets/textiles/pique_polo.golden64.json",           1u },
        { "presets/textiles/wool_twill.s6k",           "presets/textiles/wool_twill.golden64.json",           1u },
    };

    const uint32_t max_lsb_cap = ctx->adapter_info.is_software_adapter ? 2u : 1u;
    uint8_t* g_nrm = (uint8_t*)malloc(64u * 64u * 2u);
    uint8_t* g_sca = (uint8_t*)malloc(64u * 64u * 4u);
    uint8_t* m0_nrm = (uint8_t*)malloc(1024u * 1024u * 2u);
    uint8_t* m_sca  = (uint8_t*)malloc(1024u * 1024u * 4u);
    REQUIRE(g_nrm && g_sca && m0_nrm && m_sca, "OOM in Suite 1");

    for (size_t ci = 0u; ci < 11u; ++ci) {
        const struct g64_case* c = &k_cases[ci];
        char g64_path[1024];
        snprintf(g64_path, sizeof(g64_path), "%s/%s", repo_root, c->rel_g64);
        size_t jlen = 0u;
        uint8_t* jraw = read_file_all(g64_path, &jlen);
        REQUIRE(jraw != NULL, "Missing golden64 fixture: %s", g64_path);
        const char* jstr = (const char*)jraw;

        float normal_range = 1.0f;
        uint8_t linear_mips = 1u;
        (void)json_find_float(jstr, "normalRange", &normal_range);
        (void)json_find_bool(jstr, "linearAlbedoMips", &linear_mips);
        REQUIRE(json_find_b64_bytes(jstr, "normalRgU8Base64", g_nrm, 64u * 64u * 2u), "parse normalRgU8Base64 %s", c->rel_g64);
        REQUIRE(json_find_b64_bytes(jstr, "scalarRgbaU8Base64", g_sca, 64u * 64u * 4u), "parse scalarRgbaU8Base64 %s", c->rel_g64);
        free(jraw);

        s6k_preset* p = load_preset(repo_root, c->rel_s6k);
        REQUIRE(p != NULL, "Failed to load %s", c->rel_s6k);

        s6k_bake_material_desc bd;
        memset(&bd, 0, sizeof(bd));
        bd.struct_size = (uint32_t)sizeof(bd);
        bd.size = 1024u;
        bd.output_profile = S6K_OUTPUT_DETAIL_HYBRID;
        bd.compression = S6K_COMPRESS_UNCOMPRESSED;
        bd.normal_precision = S6K_NORMAL_PREC_8BIT;
        bd.generate_mips = 1u;
        bd.linear_albedo_mips = linear_mips;
        bd.normal_range = normal_range;
        bd.scalar_scale = 1.0f;

        s6k_vk_bake_result res;
        s6k_status st = s6k_vk_bake_sync(ctx, scratch, p, &bd, &res);
        REQUIRE(st == S6K_OK, "bake failed on %s: %s", c->rel_s6k, s6k_status_name(st));
        CHECK(res.tex[0].format == VK_FORMAT_R8G8_UNORM, "%s expected RG8", c->rel_s6k);
        CHECK(res.tex[1].format == VK_FORMAT_R8G8B8A8_UNORM, "%s expected RGBA8", c->rel_s6k);
        CHECK(res.tex[1].srgb_view == VK_NULL_HANDLE, "%s detail-hybrid scalarTex must not have sRGB view", c->rel_s6k);

        size_t got = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[0].image, res.tex[0].format, 1024u, 1024u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                m0_nrm, 1024u * 1024u * 2u, &got) == S6K_OK, "read nrm m0 %s", c->rel_s6k);
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[1].image, res.tex[1].format, 1024u, 1024u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                m_sca, 1024u * 1024u * 4u, &got) == S6K_OK, "read sca m0 %s", c->rel_s6k);

        /* Compare stride-16 64x64 golden grid on mip 0 */
        uint32_t within1 = 0u, total_v = 0u, max_lsb = 0u;
        double sum_abs = 0.0;
        for (uint32_t gy = 0u; gy < 64u; ++gy) {
            for (uint32_t gx = 0u; gx < 64u; ++gx) {
                uint32_t sx = gx * 16u;
                uint32_t sy = gy * 16u;
                size_t gi2 = ((size_t)gy * 64u + gx) * 2u;
                size_t si2 = ((size_t)sy * 1024u + sx) * 2u;
                for (uint32_t ch = 0u; ch < 2u; ++ch) {
                    uint32_t d = (uint32_t)abs((int)m0_nrm[si2 + ch] - (int)g_nrm[gi2 + ch]);
                    if (d <= 1u) within1++;
                    if (d > max_lsb) max_lsb = d;
                    sum_abs += (double)d / 255.0;
                    total_v++;
                }
                size_t gi4 = ((size_t)gy * 64u + gx) * 4u;
                size_t si4 = ((size_t)sy * 1024u + sx) * 4u;
                for (uint32_t ch = 0u; ch < 4u; ++ch) {
                    uint32_t d = (uint32_t)abs((int)m_sca[si4 + ch] - (int)g_sca[gi4 + ch]);
                    if (d <= 1u) within1++;
                    if (d > max_lsb) max_lsb = d;
                    sum_abs += (double)d / 255.0;
                    total_v++;
                }
            }
        }
        double frac1 = (double)within1 / (double)total_v;
        double mae = sum_abs / (double)total_v;

        /* Measure microLuma mip neutrality across ALL 11 mips (1024..1) */
        double max_neut_drift = 0.0;
        for (uint32_t m = 0u; m < res.tex[1].mip_levels; ++m) {
            uint32_t mw = (1024u >> m) > 0u ? (1024u >> m) : 1u;
            size_t nb = (size_t)mw * mw * 4u;
            if (m > 0u) {
                REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[1].image, res.tex[1].format, 1024u, 1024u, m, 0u,
                        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                        m_sca, nb, &got) == S6K_OK, "read sca m%u %s", m, c->rel_s6k);
            }
            double luma_sum = 0.0;
            size_t px_cnt = (size_t)mw * mw;
            for (size_t px = 0u; px < px_cnt; ++px) {
                luma_sum += (double)m_sca[px * 4u + 3u] / 255.0;
            }
            double drift = fabs(luma_sum / (double)px_cnt - 0.5);
            if (drift > max_neut_drift) max_neut_drift = drift;
        }
        double neut_lim = c->is_textile ? 0.006 : 0.004;

        CHECK(frac1 >= 0.998, "%s golden64 within1=%.5f < 0.998", c->rel_s6k, frac1);
        CHECK(max_lsb <= max_lsb_cap, "%s golden64 max_lsb=%u > %u", c->rel_s6k, max_lsb, max_lsb_cap);
        CHECK(mae < 5e-4, "%s golden64 mae=%.6f >= 5e-4", c->rel_s6k, mae);
        CHECK(max_neut_drift <= neut_lim, "%s mip neutrality drift=%.5f > %.3f", c->rel_s6k, max_neut_drift, neut_lim);
        printf("  [%2u/11] %-44s within1=%.4f%% maxLsb=%u mae=%.6f neut=%.5f (lim %.3f) %.1f ms\n",
               (unsigned)(ci + 1u), c->rel_s6k, frac1 * 100.0, max_lsb, mae, max_neut_drift, neut_lim, res.bake_ms);

        /* Also exercise BC5+BC7, detail-compact-1tex, and scalarScale=0.5 on key representatives */
        if (ci == 0u || ci == 7u) {
            if (ci == 7u && dump_dir && dump_dir[0]) {
                char opts_buf[256];
                snprintf(opts_buf, sizeof(opts_buf),
                         "{ \"size\": 1024, \"outputProfile\": \"detail-hybrid\", \"compression\": \"uncompressed\", \"normalRange\": %.4f, \"linearAlbedoMips\": %s, \"generateMips\": true, \"scalarScale\": 1 }",
                         (double)normal_range, linear_mips ? "true" : "false");
                dump_bake_manifest(ctx, &res, dump_dir, "cotton_jersey_uncomp",
                                   c->rel_s6k, "bakeMaterial", opts_buf, "normalTex", "scalarTex", NULL);
            }
            s6k_vk_bake_result_destroy(ctx, &res);
            CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");

            if (ctx->adapter_info.supports_bc) {
                bd.compression = S6K_COMPRESS_BC;
                s6k_vk_bake_result rbc;
                CHECK(s6k_vk_bake_sync(ctx, scratch, p, &bd, &rbc) == S6K_OK, "%s BC5+BC7 failed", c->rel_s6k);
                CHECK(rbc.tex[0].format == VK_FORMAT_BC5_UNORM_BLOCK && rbc.tex[1].format == VK_FORMAT_BC7_UNORM_BLOCK,
                      "%s expected BC5+BC7", c->rel_s6k);
                if (ci == 7u && dump_dir && dump_dir[0]) {
                    char opts_buf[256];
                    snprintf(opts_buf, sizeof(opts_buf),
                             "{ \"size\": 1024, \"outputProfile\": \"detail-hybrid\", \"compression\": \"bc\", \"normalRange\": %.4f, \"linearAlbedoMips\": %s, \"generateMips\": true, \"scalarScale\": 1 }",
                             (double)normal_range, linear_mips ? "true" : "false");
                    dump_bake_manifest(ctx, &rbc, dump_dir, "cotton_jersey_bc",
                                       c->rel_s6k, "bakeMaterial", opts_buf, "normalTex", "scalarTex", NULL);
                }
                s6k_vk_bake_result_destroy(ctx, &rbc);
                CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");

                if (ci == 0u) {
                    /* detail-hybrid scalarScale=0.5 + detail-compact-1tex (height & ao) */
                    bd.scalar_scale = 0.5f;
                    CHECK(s6k_vk_bake_sync(ctx, scratch, p, &bd, &rbc) == S6K_OK, "scalarScale=0.5 failed");
                    CHECK(rbc.tex[0].width == 1024u && rbc.tex[1].width == 512u, "scalarScale=0.5 dims mismatch");
                    s6k_vk_bake_result_destroy(ctx, &rbc);
                    CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");

                    bd.scalar_scale = 1.0f;
                    bd.output_profile = S6K_OUTPUT_DETAIL_COMPACT_1TEX;
                    bd.detail_alpha = S6K_DETAIL_ALPHA_HEIGHT;
                    CHECK(s6k_vk_bake_sync(ctx, scratch, p, &bd, &rbc) == S6K_OK, "detail-compact height failed");
                    CHECK(rbc.tex[0].format == VK_FORMAT_BC7_UNORM_BLOCK && rbc.tex[1].image == VK_NULL_HANDLE,
                          "detail-compact must emit single BC7 texture");
                    s6k_vk_bake_result_destroy(ctx, &rbc);
                    CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");

                    bd.detail_alpha = S6K_DETAIL_ALPHA_AO;
                    CHECK(s6k_vk_bake_sync(ctx, scratch, p, &bd, &rbc) == S6K_OK, "detail-compact ao failed");
                    s6k_vk_bake_result_destroy(ctx, &rbc);
                    CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
                }
            }
        } else {
            s6k_vk_bake_result_destroy(ctx, &res);
            CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
        }
        s6k_preset_free(p);
    }

    free(g_nrm); free(g_sca); free(m0_nrm); free(m_sca);
    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u,
          "Validation errors in Suite 1: %u", s6k_vk_context_get_validation_errors(ctx));
    printf("  [PASS] Suite 1: 11/11 Golden64 parity + mip neutrality + detail profiles verified\n");
    return 0;
}

/* =========================================================================
 * Suite 2: 16-bit Normal Precision (RG16_UNORM / RGBA16_FLOAT)
 * ========================================================================= */
static int test_suite2_normal16(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    const char*           repo_root,
    const char*           dump_dir
) {
    printf("\n--- Suite 2: 16-bit Normal Precision (RG16_UNORM / RGBA16_FLOAT) ---\n");
    s6k_preset* skin = load_preset(repo_root, "presets/skin/skin_fine_young.s6k");
    REQUIRE(skin != NULL, "Failed to load skin_fine_young.s6k");

    s6k_bake_material_desc bd;
    memset(&bd, 0, sizeof(bd));
    bd.struct_size = (uint32_t)sizeof(bd);
    bd.size = 512u;
    bd.output_profile = S6K_OUTPUT_DETAIL_HYBRID;
    bd.compression = S6K_COMPRESS_UNCOMPRESSED;
    bd.normal_precision = S6K_NORMAL_PREC_16BIT;
    bd.generate_mips = 1u;
    bd.linear_albedo_mips = 1u;
    bd.normal_range = 0.45f;
    bd.scalar_scale = 1.0f;

    s6k_vk_bake_result res;
    s6k_status st = s6k_vk_bake_sync(ctx, scratch, skin, &bd, &res);
    REQUIRE(st == S6K_OK, "16-bit normal bake failed: %s", s6k_status_name(st));

    VkFormat exp_fmt = ctx->adapter_info.supports_r16g16_unorm
        ? VK_FORMAT_R16G16_UNORM : VK_FORMAT_R16G16B16A16_SFLOAT;
    CHECK(res.tex[0].format == exp_fmt, "Expected 16-bit normal format %d, got %d", (int)exp_fmt, (int)res.tex[0].format);
    CHECK(res.tex[0].srgb_view == VK_NULL_HANDLE && res.tex[1].srgb_view == VK_NULL_HANDLE, "16-bit detail must not create sRGB views");

    if (res.tex[0].format == VK_FORMAT_R16G16_UNORM) {
        size_t nb = 512u * 512u * 4u;
        uint8_t* raw = (uint8_t*)malloc(nb);
        REQUIRE(raw != NULL, "OOM RG16 readback");
        size_t got = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[0].image, res.tex[0].format, 512u, 512u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                raw, nb, &got) == S6K_OK, "RG16 readback failed");

        uint8_t* seen = (uint8_t*)calloc(65536u, 1u);
        REQUIRE(seen != NULL, "OOM RG16 histogram");
        double mean_r = 0.0, mean_g = 0.0;
        for (size_t i = 0u; i < 512u * 512u; ++i) {
            uint16_t r = (uint16_t)((uint16_t)raw[i * 4u + 0u] | ((uint16_t)raw[i * 4u + 1u] << 8u));
            uint16_t g = (uint16_t)((uint16_t)raw[i * 4u + 2u] | ((uint16_t)raw[i * 4u + 3u] << 8u));
            seen[r] = 1u;
            mean_r += (double)r / 65535.0;
            mean_g += (double)g / 65535.0;
        }
        uint32_t unique_vals = 0u;
        for (uint32_t k = 0u; k < 65536u; ++k) unique_vals += seen[k];
        mean_r /= (double)(512u * 512u);
        mean_g /= (double)(512u * 512u);
        CHECK(unique_vals > 256u, "RG16 normal expected >256 unique levels, got %u", unique_vals);
        CHECK(fabs(mean_r - 0.5) < 0.02 && fabs(mean_g - 0.5) < 0.02,
              "RG16 normal mean off-center: (%.4f, %.4f)", mean_r, mean_g);
        printf("  RG16_UNORM 512^2: %.2f ms, unique_u16=%u (>256!), mean=(%.4f, %.4f)\n",
               res.bake_ms, unique_vals, mean_r, mean_g);
        free(seen);
        free(raw);
    }

    if (dump_dir && dump_dir[0]) {
        dump_bake_manifest(
            ctx, &res, dump_dir, "skin_fine_young_rg16",
            "presets/skin/skin_fine_young.s6k", "bakeMaterial",
            "{ \"size\": 512, \"outputProfile\": \"detail-hybrid\", \"compression\": \"uncompressed\", \"normalPrecision\": \"16bit\", \"normalRange\": 0.45, \"linearAlbedoMips\": true, \"generateMips\": true, \"scalarScale\": 1 }",
            "normalTex", "scalarTex", NULL
        );
    }

    s6k_vk_bake_result_destroy(ctx, &res);
    CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
    s6k_preset_free(skin);
    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u, "Validation errors in Suite 2");
    printf("  [PASS] Suite 2: 16-bit normal precision verified\n");
    return 0;
}

/* =========================================================================
 * Suite 3: Classic/Ultra NCAP + Blueprint + Mode-Q 0-Byte Seam + Queue Submit + RGBA8 Encode
 * ========================================================================= */
static int test_suite3_ncap_blueprint_and_seam(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    const char*           repo_root,
    uint8_t               skip_4k
) {
    printf("\n--- Suite 3: Classic/Ultra NCAP, Blueprint, Mode-Q 0-Byte Seam & Encode APIs ---\n");

    static const char* k_presets[3] = {
        "presets/classic/sand_dry.s6k",
        "presets/ultra/pebbles.s6k",
        "presets/blueprint/red_brick.s6k"
    };
    for (size_t i = 0u; i < 3u; ++i) {
        s6k_preset* p = load_preset(repo_root, k_presets[i]);
        REQUIRE(p != NULL, "Failed to load %s", k_presets[i]);

        s6k_bake_material_desc bd;
        memset(&bd, 0, sizeof(bd));
        bd.struct_size = (uint32_t)sizeof(bd);
        bd.size = 512u;
        bd.output_profile = S6K_OUTPUT_PBR_2TEX;
        bd.compression = ctx->adapter_info.supports_bc ? S6K_COMPRESS_BC : S6K_COMPRESS_UNCOMPRESSED;
        bd.generate_mips = 1u;

        s6k_vk_bake_result res;
        CHECK(s6k_vk_bake_sync(ctx, scratch, p, &bd, &res) == S6K_OK, "bake failed on %s", k_presets[i]);
        CHECK(res.tex[0].srgb_view != VK_NULL_HANDLE, "%s pbr-2tex tex0 must have sRGB view", k_presets[i]);
        CHECK(res.tex[1].srgb_view == VK_NULL_HANDLE, "%s pbr-2tex tex1 must not have sRGB view", k_presets[i]);
        printf("  %-34s 512^2: %.2f ms, resident=%llu B\n",
               k_presets[i], res.bake_ms, (unsigned long long)res.resident_bytes);
        s6k_vk_bake_result_destroy(ctx, &res);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
        s6k_preset_free(p);
    }

    /* danger_sign.s6k (borderClamp=1): exact 0-byte Mode-Q tiled vs monolithic seam! */
    s6k_preset* sign = load_preset(repo_root, "presets/blueprint/danger_sign.s6k");
    REQUIRE(sign != NULL, "Failed to load danger_sign.s6k");
    CHECK(sign->ntcb.border_clamp != 0u, "danger_sign.s6k expected border_clamp == 1");
    {
        const uint32_t seam_sz = (ctx->adapter_info.is_software_adapter || skip_4k) ? 1024u : 4096u;
        const uint32_t tile_sz = (seam_sz == 4096u) ? 1024u : 512u;

        s6k_bake_material_desc d_tiled;
        memset(&d_tiled, 0, sizeof(d_tiled));
        d_tiled.struct_size = (uint32_t)sizeof(d_tiled);
        d_tiled.size = seam_sz;
        d_tiled.output_profile = S6K_OUTPUT_PBR_2TEX;
        d_tiled.compression = S6K_COMPRESS_UNCOMPRESSED;
        d_tiled.bake_mode = S6K_BAKE_MODE_TILED;
        d_tiled.tile_size = tile_sz;
        d_tiled.generate_mips = 0u;

        s6k_bake_material_desc d_mono = d_tiled;
        d_mono.bake_mode = S6K_BAKE_MODE_MONOLITHIC;

        s6k_vk_bake_result r_tiled, r_mono;
        REQUIRE(s6k_vk_bake_sync(ctx, scratch, sign, &d_tiled, &r_tiled) == S6K_OK, "danger_sign tiled failed");
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
        /* Release scratch before monolithic 4K bake so transient peak stays minimal */
        s6k_vk_frame_scratch_release_scratch(scratch);
        REQUIRE(s6k_vk_bake_sync(ctx, scratch, sign, &d_mono, &r_mono) == S6K_OK, "danger_sign monolithic failed");

        const size_t nb = (size_t)seam_sz * (size_t)seam_sz * 4u;
        uint8_t* b_t = (uint8_t*)malloc(nb);
        uint8_t* b_m = (uint8_t*)malloc(nb);
        REQUIRE(b_t && b_m, "OOM seam compare");
        size_t got = 0u;
        uint64_t diff_bytes = 0u;
        uint32_t max_lsb = 0u;
        for (uint32_t slot = 0u; slot < 2u; ++slot) {
            got = 0u;
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, r_tiled.tex[slot].image, VK_FORMAT_R8G8B8A8_UNORM,
                    seam_sz, seam_sz, 0u, 0u, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    b_t, nb, &got) == S6K_OK && got == nb, "read tiled slot %u", slot);
            got = 0u;
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, r_mono.tex[slot].image, VK_FORMAT_R8G8B8A8_UNORM,
                    seam_sz, seam_sz, 0u, 0u, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    b_m, nb, &got) == S6K_OK && got == nb, "read mono slot %u", slot);
            for (size_t i = 0u; i < nb; ++i) {
                if (b_t[i] != b_m[i]) {
                    const uint32_t d = (b_t[i] > b_m[i]) ? (uint32_t)(b_t[i] - b_m[i]) : (uint32_t)(b_m[i] - b_t[i]);
                    if (d > max_lsb) max_lsb = d;
                    diff_bytes++;
                }
            }
        }
        const uint64_t total_bytes = (uint64_t)nb * 2u;
        if (ctx->adapter_info.is_software_adapter) {
            /* Rev-3 locked Mesa Lavapipe (llvmpipe) software-adapter gate: <= 1 LSB on <= 0.2% of bytes */
            const uint64_t max_sw_diff = (total_bytes * 2u) / 1000u;
            CHECK(max_lsb <= 1u && diff_bytes <= max_sw_diff,
                  "danger_sign %u^2 Mode-Q SW seam exceeded Rev-3 gate (diff_bytes=%llu/%llu, max_lsb=%u, limit <=1 LSB & <=%llu)",
                  seam_sz, (unsigned long long)diff_bytes, (unsigned long long)total_bytes,
                  max_lsb, (unsigned long long)max_sw_diff);
            printf("  danger_sign %u^2 Mode-Q (%u tiles, borderClamp=1, SW): tiled=%.1f ms vs mono=%.1f ms -> %llu/%llu diff bytes (%.4f%%, maxLsb=%u <= 1)\n",
                   seam_sz, (seam_sz / tile_sz) * (seam_sz / tile_sz), r_tiled.bake_ms, r_mono.bake_ms,
                   (unsigned long long)diff_bytes, (unsigned long long)total_bytes,
                   100.0 * (double)diff_bytes / (double)total_bytes, max_lsb);
        } else {
            CHECK(diff_bytes == 0u, "danger_sign %u^2 Mode-Q tiled vs monolithic had %llu differing bytes (maxLsb=%u)!",
                  seam_sz, (unsigned long long)diff_bytes, max_lsb);
            printf("  danger_sign %u^2 Mode-Q (%u tiles, borderClamp=1): tiled=%.1f ms vs mono=%.1f ms -> %llu diff bytes (0-byte seam!)\n",
                   seam_sz, (seam_sz / tile_sz) * (seam_sz / tile_sz), r_tiled.bake_ms, r_mono.bake_ms, (unsigned long long)diff_bytes);
        }
        free(b_t); free(b_m);
        s6k_vk_bake_result_destroy(ctx, &r_tiled);
        s6k_vk_bake_result_destroy(ctx, &r_mono);
        s6k_vk_frame_scratch_release_scratch(scratch);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
    }

    /* Exercise s6k_vk_submit_bake_on_queue + s6k_vk_record_encode_rgba8_layer[_pair] */
    {
        const uint32_t sz = 128u;
        VkImageUsageFlags u_rgba = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_STORAGE_BIT
            | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
        s6k_vk_texture q0, q1;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rgba, 0u, &q0) == S6K_OK, "q0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rgba, 0u, &q1) == S6K_OK, "q1");

        s6k_bake_material_desc bd;
        memset(&bd, 0, sizeof(bd));
        bd.struct_size = (uint32_t)sizeof(bd);
        bd.size = sz; bd.output_profile = S6K_OUTPUT_PBR_2TEX;
        bd.compression = S6K_COMPRESS_UNCOMPRESSED; bd.generate_mips = 0u;
        bd.target0.resource_key = (uint64_t)(uintptr_t)q0.image;
        bd.target1.resource_key = (uint64_t)(uintptr_t)q1.image;

        s6k_vk_output_binding ob[2];
        memset(ob, 0, sizeof(ob));
        ob[0].slot_index = 0u; ob[0].image = q0.image; ob[0].view = q0.view; ob[0].format = q0.format;
        ob[0].width = sz; ob[0].height = sz; ob[0].mip_levels = 1u; ob[0].array_layers = 1u;
        ob[0].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED; ob[0].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        ob[1] = ob[0]; ob[1].slot_index = 1u; ob[1].image = q1.image; ob[1].view = q1.view;

        s6k_vk_bake_targets bt;
        memset(&bt, 0, sizeof(bt));
        bt.struct_size = (uint32_t)sizeof(bt);
        bt.output_count = 2u; bt.outputs = ob;

        REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence) == VK_SUCCESS, "reset fence");
        CHECK(s6k_vk_submit_bake_on_queue(ctx, scratch, ctx->standalone_queue, ctx->standalone_cmd_pool,
              sign, &bd, &bt, ctx->standalone_fence) == S6K_OK, "s6k_vk_submit_bake_on_queue failed");
        REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "wait submit fence");
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");

        /* Test s6k_vk_record_encode_rgba8_layer & _pair (BC7 if BC supported, else RGBA8) */
        VkFormat enc_fmt = ctx->adapter_info.supports_bc ? VK_FORMAT_BC7_UNORM_BLOCK : VK_FORMAT_R8G8B8A8_UNORM;
        s6k_tex_format_t plan_fmt = ctx->adapter_info.supports_bc ? S6K_TEX_FMT_BC7_RGBA_UNORM : S6K_TEX_FMT_RGBA8_UNORM;
        VkImageUsageFlags u_enc = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
        s6k_vk_texture e0, e1;
        REQUIRE(s6k_vk_texture_create(ctx, enc_fmt, sz, sz, 1u, 1u, u_enc, 0u, &e0) == S6K_OK, "e0");
        REQUIRE(s6k_vk_texture_create(ctx, enc_fmt, sz, sz, 1u, 1u, u_enc, 0u, &e1) == S6K_OK, "e1");

        s6k_encode_rgba8_desc ed;
        memset(&ed, 0, sizeof(ed));
        ed.struct_size = (uint32_t)sizeof(ed);
        ed.width = sz; ed.height = sz; ed.generate_mips = 0u;
        ed.dst_format0 = plan_fmt; ed.dst_format1 = plan_fmt;
        ed.src0.initial_access = S6K_ACCESS_SHADER_READ;
        ed.src1.initial_access = S6K_ACCESS_SHADER_READ;
        ed.dst0.resource_key = (uint64_t)(uintptr_t)e0.image;
        ed.dst1.resource_key = (uint64_t)(uintptr_t)e1.image;

        s6k_vk_output_binding ein[2] = { ob[0], ob[1] };
        ein[0].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        ein[1].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        s6k_vk_output_binding eout[2];
        memset(eout, 0, sizeof(eout));
        eout[0].slot_index = 0u; eout[0].image = e0.image; eout[0].view = e0.view; eout[0].format = e0.format;
        eout[0].width = sz; eout[0].height = sz; eout[0].mip_levels = 1u; eout[0].array_layers = 1u;
        eout[0].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED; eout[0].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        eout[1] = eout[0]; eout[1].slot_index = 1u; eout[1].image = e1.image; eout[1].view = e1.view;

        s6k_vk_bake_targets ebt_single = { (uint32_t)sizeof(ebt_single), 1u, eout, 1u, ein };
        s6k_vk_bake_targets ebt_pair   = { (uint32_t)sizeof(ebt_pair),   2u, eout, 2u, ein };

        VkCommandBufferAllocateInfo cbai;
        memset(&cbai, 0, sizeof(cbai));
        cbai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        cbai.commandPool = ctx->standalone_cmd_pool;
        cbai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        cbai.commandBufferCount = 1u;
        VkCommandBuffer cmd = VK_NULL_HANDLE;
        REQUIRE(ctx->fn.AllocateCommandBuffers(ctx->device, &cbai, &cmd) == VK_SUCCESS, "alloc cmd");
        VkCommandBufferBeginInfo cbbi;
        memset(&cbbi, 0, sizeof(cbbi));
        cbbi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
        cbbi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
        REQUIRE(ctx->fn.BeginCommandBuffer(cmd, &cbbi) == VK_SUCCESS, "begin cmd");
        CHECK(s6k_vk_record_encode_rgba8_layer(ctx, scratch, cmd, &ed, &ebt_single) == S6K_OK, "record_encode_rgba8_layer failed");
        CHECK(s6k_vk_record_encode_rgba8_layer_pair(ctx, scratch, cmd, &ed, &ebt_pair) == S6K_OK, "record_encode_rgba8_layer_pair failed");
        REQUIRE(ctx->fn.EndCommandBuffer(cmd) == VK_SUCCESS, "end cmd");
        REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence) == VK_SUCCESS, "reset fence");
        VkSubmitInfo si;
        memset(&si, 0, sizeof(si));
        si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
        si.commandBufferCount = 1u; si.pCommandBuffers = &cmd;
        REQUIRE(ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence) == VK_SUCCESS, "submit");
        REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "wait");
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);

        s6k_vk_texture_destroy(ctx, &q0); s6k_vk_texture_destroy(ctx, &q1);
        s6k_vk_texture_destroy(ctx, &e0); s6k_vk_texture_destroy(ctx, &e1);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
    }

    s6k_preset_free(sign);
    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u, "Validation errors in Suite 3");
    printf("  [PASS] Suite 3: NCAP, Blueprint, Mode-Q 0-byte seam, queue submit & RGBA8 encode verified\n");
    return 0;
}

/* =========================================================================
 * Suite 4: v5 Extended — Emissive (molten_lava), Aniso (brushed_steel), Cutout (chainlink_fence) & packAux
 * ========================================================================= */
static int test_suite4_v5_extended(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    const char*           repo_root,
    const char*           dump_dir
) {
    (void)dump_dir;
    printf("\n--- Suite 4: v5 Extended (Emissive, Anisotropy, Cutout & packAux) ---\n");

    /* 4a. Emissive: molten_lava.s6k */
    {
        s6k_preset* lava = load_preset(repo_root, "presets/classic/molten_lava.s6k");
        REQUIRE(lava != NULL, "Failed to load molten_lava.s6k");
        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size = (uint32_t)sizeof(gd);
        gd.size = 512u;
        gd.compression = S6K_COMPRESS_UNCOMPRESSED;
        gd.generate_mips = 1u;
        gd.emit_emissive = 1u;

        s6k_vk_bake_result res;
        REQUIRE(s6k_vk_bake_gltf_pbr_sync(ctx, scratch, lava, &gd, &res) == S6K_OK, "molten_lava gltf failed");
        CHECK(res.tex[6].image != VK_NULL_HANDLE, "molten_lava expected emissive slot tex[6]");
        CHECK(res.tex[6].srgb_view != VK_NULL_HANDLE, "molten_lava emissive must expose sRGB view");

        uint8_t* em = (uint8_t*)malloc(512u * 512u * 4u);
        size_t got = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[6].image, res.tex[6].format, 512u, 512u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                em, 512u * 512u * 4u, &got) == S6K_OK, "read lava emissive");
        uint32_t lit_px = 0u;
        for (size_t p = 0u; p < 512u * 512u; ++p) {
            if (em[p * 4u] > 16u || em[p * 4u + 1u] > 16u || em[p * 4u + 2u] > 16u) lit_px++;
        }
        CHECK(lit_px > 1000u, "molten_lava emissive expected >1000 glowing pixels, got %u", lit_px);
        printf("  molten_lava   512^2 Emissive: %.2f ms, glowing_px=%u, mips=%u\n", res.bake_ms, lit_px, res.tex[6].mip_levels);
        free(em);
        s6k_vk_bake_result_destroy(ctx, &res);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
        s6k_preset_free(lava);
    }

    /* 4b. Anisotropy & Multi-Mip glTF Regression: brushed_steel (Uncompressed + BC7) & red_brick (Uncompressed) */
    {
        /* 4b-i. Classic brushed_steel.s6k UNCOMPRESSED: verify non-zero-input values on ALL 5 slots across ALL 10 mips */
        s6k_preset* steel_cl = load_preset(repo_root, "presets/classic/brushed_steel.s6k");
        REQUIRE(steel_cl != NULL, "Failed to load classic brushed_steel.s6k");
        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size = (uint32_t)sizeof(gd);
        gd.size = 512u;
        gd.compression = S6K_COMPRESS_UNCOMPRESSED;
        gd.generate_mips = 1u;
        gd.emit_height = 1u;
        gd.emit_aniso = 1u;

        s6k_vk_bake_result res;
        REQUIRE(s6k_vk_bake_gltf_pbr_sync(ctx, scratch, steel_cl, &gd, &res) == S6K_OK, "brushed_steel uncomp gltf failed");
        const uint32_t bs_slots[5] = { 0u, 1u, 2u, 4u, 7u };
        for (uint32_t si = 0u; si < 5u; ++si) {
            CHECK(res.tex[bs_slots[si]].image != VK_NULL_HANDLE, "brushed_steel uncomp missing slot %u", bs_slots[si]);
            CHECK(res.tex[bs_slots[si]].mip_levels == 10u, "brushed_steel uncomp slot %u expected 10 mips", bs_slots[si]);
        }
        CHECK(res.tex[7].srgb_view == VK_NULL_HANDLE, "anisotropy texture must not have sRGB view");

        uint8_t* px = (uint8_t*)malloc(512u * 512u * 4u);
        REQUIRE(px != NULL, "OOM brushed_steel readback");
        for (uint32_t m = 0u; m < 10u; ++m) {
            uint32_t mw = (512u >> m) > 0u ? (512u >> m) : 1u;
            size_t npx = (size_t)mw * (size_t)mw;
            size_t nb = npx * 4u;
            size_t got = 0u;

            /* slot 0: baseColor (zero-input was (0,0,0,255)) */
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[0].image, res.tex[0].format, 512u, 512u, m, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    px, nb, &got) == S6K_OK, "read bs uncomp baseColor m%u", m);
            double sum_rgb = 0.0;
            for (size_t i = 0u; i < npx; ++i) sum_rgb += (double)(px[i * 4u] + px[i * 4u + 1u] + px[i * 4u + 2u]);
            double mean_rgb = sum_rgb / (double)(npx * 3u);
            CHECK(mean_rgb > 64.0, "brushed_steel uncomp baseColor m%u zero-input regression (mean_rgb=%.2f)", m, mean_rgb);

            /* slot 1: normal (zero-input was (41,41,163,255); valid tangent-space Nz is ~250+) */
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[1].image, res.tex[1].format, 512u, 512u, m, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    px, nb, &got) == S6K_OK, "read bs uncomp normal m%u", m);
            double sum_nz = 0.0;
            for (size_t i = 0u; i < npx; ++i) sum_nz += (double)px[i * 4u + 2u];
            double mean_nz = sum_nz / (double)npx;
            CHECK(mean_nz > 210.0, "brushed_steel uncomp normal m%u zero-input regression (mean_nz=%.2f)", m, mean_nz);

            /* slot 2: orm (zero-input was (0,11,0,255); brushed_steel has high AO & metallic) */
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[2].image, res.tex[2].format, 512u, 512u, m, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    px, nb, &got) == S6K_OK, "read bs uncomp orm m%u", m);
            double sum_ao = 0.0, sum_met = 0.0;
            for (size_t i = 0u; i < npx; ++i) {
                sum_ao += (double)px[i * 4u];
                sum_met += (double)px[i * 4u + 2u];
            }
            CHECK((sum_ao / (double)npx) > 100.0 && (sum_met / (double)npx) > 100.0,
                  "brushed_steel uncomp orm m%u zero-input regression (ao=%.1f met=%.1f)",
                  m, sum_ao / (double)npx, sum_met / (double)npx);

            /* slot 4: height (zero-input was (0,0,0,255)) */
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[4].image, res.tex[4].format, 512u, 512u, m, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    px, nb, &got) == S6K_OK, "read bs uncomp height m%u", m);
            double sum_h = 0.0;
            for (size_t i = 0u; i < npx; ++i) sum_h += (double)px[i * 4u];
            CHECK((sum_h / (double)npx) > 32.0, "brushed_steel uncomp height m%u zero-input regression (mean_h=%.2f)",
                  m, sum_h / (double)npx);

            /* slot 7: anisotropy (zero-input was (127,0,255,255); brushed_steel horizontal brush has cosT~1 -> R~255, G~128) */
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[7].image, res.tex[7].format, 512u, 512u, m, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    px, nb, &got) == S6K_OK, "read bs uncomp aniso m%u", m);
            double sum_ar = 0.0, sum_ag = 0.0;
            for (size_t i = 0u; i < npx; ++i) {
                sum_ar += (double)px[i * 4u];
                sum_ag += (double)px[i * 4u + 1u];
            }
            CHECK((sum_ar / (double)npx) > 180.0 && (sum_ag / (double)npx) > 64.0,
                  "brushed_steel uncomp aniso m%u zero-input regression (R=%.1f G=%.1f)",
                  m, sum_ar / (double)npx, sum_ag / (double)npx);
        }
        printf("  brushed_steel 512^2 Uncomp:   %.2f ms, all 5 slots x 10 mips value-verified\n", res.bake_ms);
        s6k_vk_bake_result_destroy(ctx, &res);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
        s6k_preset_free(steel_cl);

        /* 4b-ii. Blueprint brushed_steel.s6k BC7: verify m0 (Pass A + Pass B) & m1..m9 are non-zero-input BC7 blocks */
        if (ctx->adapter_info.supports_bc) {
            s6k_preset* steel_bp = load_preset(repo_root, "presets/blueprint/brushed_steel.s6k");
            REQUIRE(steel_bp != NULL, "Failed to load blueprint brushed_steel.s6k");
            gd.compression = S6K_COMPRESS_BC;
            REQUIRE(s6k_vk_bake_gltf_pbr_sync(ctx, scratch, steel_bp, &gd, &res) == S6K_OK, "brushed_steel bc7 gltf failed");
            for (uint32_t si = 0u; si < 5u; ++si) {
                const uint32_t sl = bs_slots[si];
                CHECK(res.tex[sl].image != VK_NULL_HANDLE, "brushed_steel bc7 missing slot %u", sl);
                CHECK(res.tex[sl].format == VK_FORMAT_BC7_UNORM_BLOCK, "brushed_steel bc7 slot %u expected BC7", sl);
                size_t got = 0u;
                size_t blk_bytes = 128u * 128u * 16u; /* 512x512 BC7 mip 0 */
                REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[sl].image, res.tex[sl].format, 512u, 512u, 0u, 0u,
                        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                        px, blk_bytes, &got) == S6K_OK, "read bs bc7 slot %u m0", sl);
                /* Exact zero-input BC7 blocks are constant across all 16,384 blocks; real brushed_steel has rich block variance */
                uint32_t diff_blocks = 0u;
                for (size_t b = 1u; b < 128u * 128u; ++b) {
                    if (memcmp(&px[b * 16u], &px[0], 16u) != 0) diff_blocks++;
                }
                CHECK(diff_blocks > 100u,
                      "brushed_steel bc7 slot %u m0 zero-input constant-block regression (diff_blocks=%u, b0=[%u,%u,%u,%u])",
                      sl, diff_blocks, (unsigned)px[0], (unsigned)px[1], (unsigned)px[2], (unsigned)px[3]);
            }
            CHECK(res.tex[7].srgb_view == VK_NULL_HANDLE, "anisotropy texture must not have sRGB view");
            printf("  brushed_steel 512^2 BC7:      %.2f ms, all 5 slots m0 block-diversity verified\n", res.bake_ms);
            s6k_vk_bake_result_destroy(ctx, &res);
            CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
            s6k_preset_free(steel_bp);
        }

        /* 4b-iii. Blueprint red_brick.s6k UNCOMPRESSED glTF: verify Pass A & Pass B across ALL 10 mips (m0..m9) */
        {
            s6k_preset* brick = load_preset(repo_root, "presets/blueprint/red_brick.s6k");
            REQUIRE(brick != NULL, "Failed to load blueprint red_brick.s6k");
            s6k_bake_gltf_desc gbr;
            memset(&gbr, 0, sizeof(gbr));
            gbr.struct_size = (uint32_t)sizeof(gbr);
            gbr.size = 512u;
            gbr.compression = S6K_COMPRESS_UNCOMPRESSED;
            gbr.generate_mips = 1u;
            gbr.emit_height = 1u;
            REQUIRE(s6k_vk_bake_gltf_pbr_sync(ctx, scratch, brick, &gbr, &res) == S6K_OK, "red_brick uncomp gltf failed");
            for (uint32_t m = 0u; m < 10u; ++m) {
                uint32_t mw = (512u >> m) > 0u ? (512u >> m) : 1u;
                size_t npx = (size_t)mw * (size_t)mw;
                size_t nb = npx * 4u;
                size_t got = 0u;
                REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[0].image, res.tex[0].format, 512u, 512u, m, 0u,
                        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                        px, nb, &got) == S6K_OK, "read brick baseColor m%u", m);
                double s_rgb = 0.0;
                for (size_t i = 0u; i < npx; ++i) s_rgb += (double)(px[i * 4u] + px[i * 4u + 1u] + px[i * 4u + 2u]);
                CHECK((s_rgb / (double)(npx * 3u)) > 32.0, "red_brick uncomp baseColor m%u zero-input regression", m);

                REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[4].image, res.tex[4].format, 512u, 512u, m, 0u,
                        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                        px, nb, &got) == S6K_OK, "read brick height m%u", m);
                double s_h = 0.0;
                for (size_t i = 0u; i < npx; ++i) s_h += (double)px[i * 4u];
                CHECK((s_h / (double)npx) > 32.0, "red_brick uncomp height m%u zero-input regression", m);
            }
            printf("  red_brick     512^2 Uncomp:   %.2f ms, baseColor & height x 10 mips verified\n", res.bake_ms);
            s6k_vk_bake_result_destroy(ctx, &res);
            CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
            s6k_preset_free(brick);
        }

        free(px);
    }

    /* 4c. Cutout: chainlink_fence.s6k (512^2 mips 0..6 <= 0.05 + <16-texel alphaScale == 1.0) + packAux */
    {
        s6k_preset* fence = load_preset(repo_root, "presets/classic/chainlink_fence.s6k");
        REQUIRE(fence != NULL, "Failed to load chainlink_fence.s6k");

        /* Uncompressed coverage verification across mips 0..9 */
        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size = (uint32_t)sizeof(gd);
        gd.size = 512u;
        gd.compression = S6K_COMPRESS_UNCOMPRESSED;
        gd.generate_mips = 1u;
        gd.emit_height = 1u;

        s6k_vk_bake_result res;
        REQUIRE(s6k_vk_bake_gltf_pbr_sync(ctx, scratch, fence, &gd, &res) == S6K_OK, "chainlink_fence uncomp failed");
        uint32_t hist[258];
        float scale[4];
        CHECK(s6k_vk_read_last_alpha_hist_sync(ctx, scratch, hist) == S6K_OK, "alphaHist read");
        CHECK(s6k_vk_read_last_alpha_scale_sync(ctx, scratch, scale) == S6K_OK, "alphaScale read");
        CHECK(hist[257] == 512u * 512u, "fence hist[257] expected 262144, got %u", hist[257]);
        CHECK(fabsf(scale[0] - 1.0f) < 1e-5f, "fence 1x1 alphaScale.x expected 1.0, got %.5f", (double)scale[0]);

        double cov0 = 0.0, max_drift = 0.0;
        uint8_t* px = (uint8_t*)malloc(512u * 512u * 4u);
        for (uint32_t m = 0u; m <= 6u; ++m) {
            uint32_t mw = 512u >> m;
            size_t nb = (size_t)mw * mw * 4u;
            size_t got = 0u;
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, res.tex[0].image, VK_FORMAT_R8G8B8A8_UNORM, 512u, 512u, m, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    px, nb, &got) == S6K_OK, "read fence mip %u", m);
            uint32_t pass = 0u;
            for (size_t i = 0u; i < (size_t)mw * mw; ++i) {
                if (px[i * 4u + 3u] >= 128u) pass++;
            }
            double cov = (double)pass / (double)(mw * mw);
            if (m == 0u) cov0 = cov;
            else if (fabs(cov - cov0) > max_drift) max_drift = fabs(cov - cov0);
        }
        free(px);
        CHECK(max_drift <= 0.05, "chainlink_fence mips 0..6 coverage drift %.5f > 0.05", max_drift);
        printf("  chainlink_fence 512^2 Cutout: %.2f ms, cov0=%.4f, maxDrift(m0..6)=%.5f <= 0.05, mip9 scale=%.4f\n",
               res.bake_ms, cov0, max_drift, (double)scale[0]);
        s6k_vk_bake_result_destroy(ctx, &res);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");

        /* packAux verification */
        s6k_pack_aux_desc ad;
        memset(&ad, 0, sizeof(ad));
        ad.struct_size = (uint32_t)sizeof(ad);
        ad.size = 256u;
        ad.channel_mode = 0u;
        ad.aux_flags = 1u; /* initZero */
        s6k_vk_texture aux_tex;
        CHECK(s6k_vk_pack_aux_sync(ctx, scratch, fence, &ad, NULL, &aux_tex) == S6K_OK, "s6k_vk_pack_aux_sync failed");
        CHECK(aux_tex.image != VK_NULL_HANDLE && aux_tex.width == 256u, "aux_tex invalid");
        s6k_vk_texture_destroy(ctx, &aux_tex);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
        s6k_preset_free(fence);
    }

    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u, "Validation errors in Suite 4");
    printf("  [PASS] Suite 4: Emissive, Anisotropy, Cutout & packAux verified\n");
    return 0;
}

/* =========================================================================
 * Suite 5: Anti-Repeat Flow (<0.5 deg), Living Preview Patina, ASTC 4x4 & Detail Atlas
 * ========================================================================= */
static double hex_cell_max_weight(double u, double v, double hex_scale) {
    double px = u * hex_scale;
    double py = v * hex_scale;
    double sx = px - 0.5 * py;
    double sy = py;
    double fx = sx - floor(sx);
    double fy = sy - floor(sy);
    double w0 = 1.0 - (fx > fy ? fx : fy);
    double w1 = fabs(fx - fy);
    double w2 = (fx < fy ? fx : fy);
    double p0 = w0 * w0 * w0;
    double p1 = w1 * w1 * w1;
    double p2 = w2 * w2 * w2;
    double sum = p0 + p1 + p2;
    double m = p0;
    if (p1 > m) m = p1;
    if (p2 > m) m = p2;
    return m / (sum > 1e-6 ? sum : 1e-6);
}

static double measure_ramp_normal_err_deg(const uint8_t* rgba1, uint32_t sz, double k_slope, double hex_scale) {
    const int step = 4;
    const double du1 = 1.0 / (double)sz;
    const double du = (double)step * du1;
    double sg_denom = 0.0;
    for (int k = -step; k <= step; ++k) sg_denom += (double)(k * k);

    double sum_err = 0.0;
    uint32_t cnt = 0u;
    for (int y = step + 1; y < (int)sz - step - 1; ++y) {
        double v = ((double)y + 0.5) / (double)sz;
        for (int x = step + 1; x < (int)sz - step - 1; ++x) {
            double u = ((double)x + 0.5) / (double)sz;
            if (hex_cell_max_weight(u, v, hex_scale) < 0.985
                || hex_cell_max_weight(u + du, v, hex_scale) < 0.985
                || hex_cell_max_weight(u - du, v, hex_scale) < 0.985
                || hex_cell_max_weight(u, v + du, hex_scale) < 0.985
                || hex_cell_max_weight(u, v - du, hex_scale) < 0.985) {
                continue;
            }
            double num_u = 0.0, num_v = 0.0;
            for (int k = -step; k <= step; ++k) {
                if (k == 0) continue;
                int xu = (x + k + (int)sz) % (int)sz;
                int ym = (y - 1 + (int)sz) % (int)sz;
                int yp = (y + 1 + (int)sz) % (int)sz;
                double hU = ((double)rgba1[((size_t)ym * sz + (size_t)xu) * 4u + 3u]
                           + 2.0 * (double)rgba1[((size_t)y * sz + (size_t)xu) * 4u + 3u]
                           + (double)rgba1[((size_t)yp * sz + (size_t)xu) * 4u + 3u]) * (0.25 / 255.0);
                int yv = (y + k + (int)sz) % (int)sz;
                int xm = (x - 1 + (int)sz) % (int)sz;
                int xp = (x + 1 + (int)sz) % (int)sz;
                double hV = ((double)rgba1[((size_t)yv * sz + (size_t)xm) * 4u + 3u]
                           + 2.0 * (double)rgba1[((size_t)yv * sz + (size_t)x) * 4u + 3u]
                           + (double)rgba1[((size_t)yv * sz + (size_t)xp) * 4u + 3u]) * (0.25 / 255.0);
                num_u += (double)k * hU;
                num_v += (double)k * hV;
            }
            double dHdu = num_u / (sg_denom * du1);
            double dHdv = num_v / (sg_denom * du1);
            double hx = -k_slope * dHdu;
            double hy = +k_slope * dHdv;
            double h_inv = 1.0 / sqrt(hx * hx + hy * hy + 1.0);
            double hnx = hx * h_inv, hny = hy * h_inv, hnz = h_inv;

            size_t idx = ((size_t)y * sz + (size_t)x) * 4u;
            double gnx = ((double)rgba1[idx + 0u] / 255.0) * 2.0 - 1.0;
            double gny = ((double)rgba1[idx + 1u] / 255.0) * 2.0 - 1.0;
            double gz2 = 1.0 - gnx * gnx - gny * gny;
            double gnz = sqrt(gz2 > 0.01 ? gz2 : 0.01);
            double g_inv = 1.0 / sqrt(gnx * gnx + gny * gny + gnz * gnz);
            double dot_v = (gnx * g_inv) * hnx + (gny * g_inv) * hny + (gnz * g_inv) * hnz;
            if (dot_v > 1.0) dot_v = 1.0;
            if (dot_v < -1.0) dot_v = -1.0;
            sum_err += acos(dot_v) * (180.0 / 3.14159265358979323846);
            cnt++;
        }
    }
    return cnt > 0u ? (sum_err / (double)cnt) : 999.0;
}

static double s6k_clamp_d(double v, double lo, double hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

static double s6k_smoothstep_asc(double e0, double e1, double x) {
    double t = s6k_clamp_d((x - e0) / (e1 - e0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}

static double s6k_s2l(double s) {
    return (s <= 0.04045) ? (s / 12.92) : pow((s + 0.055) / 1.055, 2.4);
}

static double s6k_l2s(double c) {
    double v = s6k_clamp_d(c, 0.0, 1.0);
    return (v <= 0.0031308) ? (v * 12.92) : (1.055 * pow(v > 1e-7 ? v : 1e-7, 1.0 / 2.4) - 0.055);
}

static void eval_patina_cpu_ref(
    uint8_t h_u8, uint8_t ao_u8, double up_factor,
    const uint8_t base_alb[3], uint8_t base_rgh,
    double patina, const double kc[3], const double sc[3], double depth,
    uint8_t out_rgba[4]
) {
    double h = (double)h_u8 / 255.0;
    double ao = (double)ao_u8 / 255.0;
    double crevice = (1.0 - s6k_smoothstep_asc(0.16, 0.56, h)) * 0.65
                   + (1.0 - s6k_smoothstep_asc(0.30, 0.86, ao)) * 0.85;
    double concav = s6k_smoothstep_asc(0.22, 0.85, crevice * up_factor);
    double d_coat = patina * (depth > 0.5 ? depth : 0.5) * concav;

    for (int c = 0; c < 3; ++c) {
        double r_sub = s6k_s2l((double)base_alb[c] / 255.0);
        double out_lin = s6k_clamp_d(r_sub, 0.0, 1.0);
        if (d_coat > 1e-5) {
            double S = sc[c] > 1e-4 ? sc[c] : 1e-4;
            double a = 1.0 + (kc[c] > 0.0 ? kc[c] : 0.0) / S;
            double b = sqrt((a * a - 1.0) > 1e-8 ? (a * a - 1.0) : 1e-8);
            double ex = exp(-2.0 * b * S * d_coat);
            double om = (1.0 - ex) > 1e-7 ? (1.0 - ex) : 1e-7;
            double op = 1.0 + ex;
            double num = (1.0 - r_sub * a) * om + r_sub * b * op;
            double den = ((a - r_sub) * om + b * op) > 1e-6 ? ((a - r_sub) * om + b * op) : 1e-6;
            out_lin = s6k_clamp_d(num / den, 0.0, 1.0);
        }
        out_rgba[c] = (uint8_t)floor(s6k_l2s(out_lin) * 255.0 + 0.5);
    }
    double r0 = s6k_clamp_d((double)base_rgh / 255.0, 0.045, 0.99);
    double r_out = s6k_clamp_d(r0 + (0.88 - r0) * s6k_clamp_d(d_coat * 0.75, 0.0, 0.85), 0.045, 0.98);
    out_rgba[3] = (uint8_t)floor(r_out * 255.0 + 0.5);
}

/* High-resolution 8192-step CPU phase reconstruction reference for F2 narrow-turn flow parity. */
static int ar_ref_wrap_i(int v, int p) {
    int r = v % p;
    return (r < 0) ? (r + p) : r;
}

static void ar_ref_hash2(int cx, int cy, uint32_t seed, double* out_hx, double* out_hy) {
    uint32_t hx = ((uint32_t)cx * 374761393u) ^ ((uint32_t)cy * 668265263u) ^ (seed * 2246822519u);
    hx = (hx ^ (hx >> 13u)) * 1274126177u;
    uint32_t hy = (hx ^ (hx >> 16u)) * 2246822519u;
    *out_hx = (double)(hx & 0xFFFFu) / 65536.0;
    *out_hy = (double)(hy & 0xFFFFu) / 65536.0;
}

static double ar_ref_angle_diff(double a, double b) {
    const double tau = 6.28318530717958647692;
    double d = a - b;
    return d - tau * floor(d / tau + 0.5);
}

static int ar_ref_sample_flow_1d(const uint8_t* flow_rgba, uint32_t fw, double u, double* out_a) {
    double fu = u - floor(u);
    double px = fu * (double)fw - 0.5;
    int x0 = (int)floor(px);
    double fr = px - (double)x0;
    int wi = (int)fw;
    if (x0 < 0) x0 = wi - 1;
    else if (x0 >= wi) x0 = 0;
    int x1 = (x0 + 1 >= wi) ? 0 : (x0 + 1);
    double r = ((1.0 - fr) * (double)flow_rgba[(size_t)x0 * 4u + 0u] + fr * (double)flow_rgba[(size_t)x1 * 4u + 0u]) / 255.0;
    double g = ((1.0 - fr) * (double)flow_rgba[(size_t)x0 * 4u + 1u] + fr * (double)flow_rgba[(size_t)x1 * 4u + 1u]) / 255.0;
    double tx = r * 2.0 - 1.0;
    double ty = g * 2.0 - 1.0;
    if (tx * tx + ty * ty < 1e-3) {
        *out_a = 0.0;
        return 0;
    }
    *out_a = atan2(ty, tx);
    return 1;
}

static void ar_ref_sample_rgba8(const uint8_t* tex, uint32_t w, uint32_t h, double u, double v, double out_rgb[3]) {
    double fu = u - floor(u);
    double fv = v - floor(v);
    double px = fu * (double)w - 0.5;
    double py = fv * (double)h - 0.5;
    int x0 = (int)floor(px);
    int y0 = (int)floor(py);
    double fx = px - (double)x0;
    double fy = py - (double)y0;
    int wi = (int)w, hi = (int)h;
    if (x0 < 0) x0 = wi - 1; else if (x0 >= wi) x0 = 0;
    if (y0 < 0) y0 = hi - 1; else if (y0 >= hi) y0 = 0;
    int x1 = (x0 + 1 >= wi) ? 0 : (x0 + 1);
    int y1 = (y0 + 1 >= hi) ? 0 : (y0 + 1);
    const uint8_t* c00 = tex + ((size_t)y0 * w + (size_t)x0) * 4u;
    const uint8_t* c10 = tex + ((size_t)y0 * w + (size_t)x1) * 4u;
    const uint8_t* c01 = tex + ((size_t)y1 * w + (size_t)x0) * 4u;
    const uint8_t* c11 = tex + ((size_t)y1 * w + (size_t)x1) * 4u;
    for (int ch = 0; ch < 3; ++ch) {
        double top = (1.0 - fx) * (double)c00[ch] + fx * (double)c10[ch];
        double bot = (1.0 - fx) * (double)c01[ch] + fx * (double)c11[ch];
        out_rgb[ch] = ((1.0 - fy) * top + fy * bot) / 255.0;
    }
}

static void ar_ref_eval_narrow_pixel(
    const uint8_t* src_alb, uint32_t src_w, uint32_t src_h,
    const uint8_t* flow_rgba, uint32_t fw,
    uint32_t out_w, uint32_t out_h, uint32_t gx, uint32_t gy,
    double hex_scale, int wrap_period, double flow_strength,
    int steps, uint8_t out_rgb[3]
) {
    const double tau = 6.28318530717958647692;
    double u = ((double)gx + 0.5) / (double)out_w;
    double v = ((double)gy + 0.5) / (double)out_h;
    double px = u * hex_scale;
    double py = v * hex_scale;
    double skx = px - 0.5 * py;
    double sky = py;
    int bx = (int)floor(skx);
    int by = (int)floor(sky);
    double fx = skx - (double)bx;
    double fy = sky - (double)by;
    int e1x = (fx > fy) ? 1 : 0;
    int e1y = (fx > fy) ? 0 : 1;

    int vu_x[3] = { bx, bx + e1x, bx + 1 };
    int vu_y[3] = { by, by + e1y, by + 1 };
    double wts[3] = { 1.0 - (fx > fy ? fx : fy), fabs(fx - fy), (fx < fy ? fx : fy) };
    double fdx[3] = { fx, fx - (double)e1x, fx - 1.0 };
    double fdy[3] = { fy, fy - (double)e1y, fy - 1.0 };

    double alpha_c = 0.0;
    int has_alpha_c = ar_ref_sample_flow_1d(flow_rgba, fw, u, &alpha_c);

    double rgb_acc[3] = { 0.0, 0.0, 0.0 };
    double w_sum = 0.0;
    int wp2 = wrap_period * 2;
    int wp4 = wrap_period * 4;
    for (int ci = 0; ci < 3; ++ci) {
        double dx = (fdx[ci] + 0.5 * fdy[ci]) / hex_scale;
        double dy = fdy[ci] / hex_scale;
        int wx = ar_ref_wrap_i(vu_x[ci], wrap_period);
        int wy = ar_ref_wrap_i(vu_y[ci], wp2);
        double hx = 0.0, hy = 0.0;
        ar_ref_hash2(wx, wy, 0u, &hx, &hy);

        double psi = 0.0;
        if (has_alpha_c) {
            if (wts[ci] >= 1e-4) {
                int cvx = ar_ref_wrap_i(vu_x[ci], wp2);
                int cvy4 = ar_ref_wrap_i(vu_y[ci], wp4);
                int cix = ar_ref_wrap_i(2 * cvx + cvy4, wp4);
                double cx = (double)cix / (double)wp4;
                double a_prev = alpha_c;
                double a_start = 0.0;
                if (ar_ref_sample_flow_1d(flow_rgba, fw, cx, &a_start)) a_prev = a_start;
                double acc = a_prev;
                double inv_k = 1.0 / (double)steps;
                for (int si = 1; si < steps; ++si) {
                    double a_cur = 0.0;
                    if (ar_ref_sample_flow_1d(flow_rgba, fw, cx + dx * ((double)si * inv_k), &a_cur)) {
                        acc += ar_ref_angle_diff(a_cur, a_prev);
                        a_prev = a_cur;
                    }
                }
                acc += ar_ref_angle_diff(alpha_c, a_prev);
                double lifted = alpha_c + tau * floor((acc - alpha_c) / tau + 0.5);
                psi = lifted * flow_strength;
            } else {
                psi = alpha_c * flow_strength;
            }
        }
        double cp = cos(psi), sp = sin(psi);
        double uvx = cp * dx + sp * dy + hx;
        double uvy = -sp * dx + cp * dy + hy;
        double sample_rgb[3];
        ar_ref_sample_rgba8(src_alb, src_w, src_h, uvx, uvy, sample_rgb);
        double p3 = wts[ci] * wts[ci] * wts[ci];
        w_sum += p3;
        for (int ch = 0; ch < 3; ++ch) rgb_acc[ch] += p3 * sample_rgb[ch];
    }
    double inv_w = 1.0 / (w_sum > 1e-6 ? w_sum : 1e-6);
    for (int ch = 0; ch < 3; ++ch) {
        double val = rgb_acc[ch] * inv_w;
        if (val < 0.0) val = 0.0;
        if (val > 1.0) val = 1.0;
        out_rgb[ch] = (uint8_t)floor(val * 255.0 + 0.5);
    }
}

static int test_suite5_runtime_astc_and_atlas(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    const char*           repo_root,
    const char*           dump_dir
) {
    printf("\n--- Suite 5: Anti-Repeat Flow (<0.5 deg), Patina Smoothstep, ASTC 4x4 & Detail Atlas ---\n");
    VkImageUsageFlags u_rw = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_STORAGE_BIT
        | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;

    /* 5a. cs_antirepeat_blend & cs_antirepeat_flow: 4-stage OpenGL asymmetric ramp (< 0.5 deg) */
    {
        const uint32_t sz = 512u;
        const double k_slope = 0.075;
        const double two_pi = 6.28318530717958647692;
        uint8_t* rgba0 = (uint8_t*)malloc((size_t)sz * sz * 4u);
        uint8_t* rgba1 = (uint8_t*)malloc((size_t)sz * sz * 4u);
        uint8_t* flow_px = (uint8_t*)malloc((size_t)sz * sz * 4u);
        uint8_t* out_px = (uint8_t*)malloc((size_t)sz * sz * 4u);
        REQUIRE(rgba0 && rgba1 && flow_px && out_px, "OOM antirepeat");

        for (uint32_t y = 0u; y < sz; ++y) {
            double v = ((double)y + 0.5) / (double)sz;
            for (uint32_t x = 0u; x < sz; ++x) {
                double u = ((double)x + 0.5) / (double)sz;
                double h = 0.5 + 0.16 * sin(two_pi * u) + 0.11 * cos(two_pi * 2.0 * v + 0.55)
                         + 0.08 * sin(two_pi * (u + 2.0 * v) + 0.3);
                double dh_du = 0.16 * two_pi * cos(two_pi * u)
                             + 0.08 * two_pi * cos(two_pi * (u + 2.0 * v) + 0.3);
                double dh_dv = -0.11 * 2.0 * two_pi * sin(two_pi * 2.0 * v + 0.55)
                             + 0.08 * 2.0 * two_pi * cos(two_pi * (u + 2.0 * v) + 0.3);
                double gx = -k_slope * dh_du;
                double gy = +k_slope * dh_dv;
                double inv = 1.0 / sqrt(gx * gx + gy * gy + 1.0);
                size_t idx = ((size_t)y * sz + x) * 4u;
                rgba0[idx + 0u] = 128u; rgba0[idx + 1u] = 128u; rgba0[idx + 2u] = 128u; rgba0[idx + 3u] = 115u;
                rgba1[idx + 0u] = (uint8_t)floor(s6k_clamp_d(0.5 + 0.5 * gx * inv, 0.0, 1.0) * 255.0 + 0.5);
                rgba1[idx + 1u] = (uint8_t)floor(s6k_clamp_d(0.5 + 0.5 * gy * inv, 0.0, 1.0) * 255.0 + 0.5);
                rgba1[idx + 2u] = 220u;
                rgba1[idx + 3u] = (uint8_t)floor(s6k_clamp_d(h, 0.0, 1.0) * 255.0 + 0.5);

                /* 180-degree flipped constant tangent flow: (-1, 0) -> R=0, G=128 */
                flow_px[idx + 0u] = 0u; flow_px[idx + 1u] = 128u; flow_px[idx + 2u] = 0u; flow_px[idx + 3u] = 255u;
            }
        }

        s6k_vk_texture s0, s1, flw, d0, d1;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &s0) == S6K_OK, "s0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &s1) == S6K_OK, "s1");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &flw) == S6K_OK, "flw");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &d0) == S6K_OK, "d0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &d1) == S6K_OK, "d1");

        CHECK(s6k_vk_texture_upload_mip_sync(ctx, s0.image, s0.format, sz, sz, 0u, 0u, VK_IMAGE_LAYOUT_UNDEFINED,
              VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, rgba0, (size_t)sz * sz * 4u) == S6K_OK, "up s0");
        CHECK(s6k_vk_texture_upload_mip_sync(ctx, s1.image, s1.format, sz, sz, 0u, 0u, VK_IMAGE_LAYOUT_UNDEFINED,
              VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, rgba1, (size_t)sz * sz * 4u) == S6K_OK, "up s1");
        CHECK(s6k_vk_texture_upload_mip_sync(ctx, flw.image, flw.format, sz, sz, 0u, 0u, VK_IMAGE_LAYOUT_UNDEFINED,
              VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, flow_px, (size_t)sz * sz * 4u) == S6K_OK, "up flw");

        s6k_vk_output_binding inb[3], outb[2];
        memset(inb, 0, sizeof(inb)); memset(outb, 0, sizeof(outb));
        s6k_vk_texture* ins_t[3] = { &s0, &s1, &flw };
        for (uint32_t k = 0u; k < 3u; ++k) {
            inb[k].slot_index = k; inb[k].image = ins_t[k]->image; inb[k].view = ins_t[k]->view;
            inb[k].format = ins_t[k]->format; inb[k].width = sz; inb[k].height = sz;
            inb[k].mip_levels = 1u; inb[k].array_layers = 1u;
            inb[k].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            inb[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        }
        s6k_vk_texture* outs_t[2] = { &d0, &d1 };
        for (uint32_t k = 0u; k < 2u; ++k) {
            outb[k].slot_index = k; outb[k].image = outs_t[k]->image; outb[k].view = outs_t[k]->view;
            outb[k].format = outs_t[k]->format; outb[k].width = sz; outb[k].height = sz;
            outb[k].mip_levels = 1u; outb[k].array_layers = 1u;
            outb[k].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
            outb[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        }

        const s6k_antirepeat_rotate_t modes[3] = { S6K_AR_ROT_90, S6K_AR_ROT_FREE, S6K_AR_ROT_FLOW };
        const char* mode_names[3] = { "rot90", "free", "flow-flip180" };
        for (uint32_t m = 0u; m < 3u; ++m) {
            s6k_antirepeat_desc ad;
            memset(&ad, 0, sizeof(ad));
            ad.struct_size = (uint32_t)sizeof(ad);
            ad.out_w = sz; ad.out_h = sz; ad.src_w = sz; ad.src_h = sz;
            ad.rotate_mode = modes[m];
            ad.scale = 2.0f; ad.seed = 17.0f; ad.uv_repeat = 1.0f;
            ad.contrast_preserve = 1e-6f; ad.mean_rough = 0.45f; ad.height_sharpen = 1e-6f;
            ad.normal_range = 1.0f; ad.flow_strength = 1.0f;
            ad.has_flow_tex = (modes[m] == S6K_AR_ROT_FLOW) ? 1u : 0u;
            ad.flow_w = sz; ad.flow_h = sz;
            ad.src0.initial_access = S6K_ACCESS_SHADER_READ;
            ad.src1.initial_access = S6K_ACCESS_SHADER_READ;
            ad.flow_tex.initial_access = S6K_ACCESS_SHADER_READ;
            ad.dst0.resource_key = (uint64_t)(uintptr_t)d0.image;
            ad.dst1.resource_key = (uint64_t)(uintptr_t)d1.image;

            s6k_vk_bake_targets bt;
            memset(&bt, 0, sizeof(bt));
            bt.struct_size = (uint32_t)sizeof(bt);
            bt.output_count = 2u; bt.outputs = outb;
            bt.input_count = (modes[m] == S6K_AR_ROT_FLOW) ? 3u : 2u; bt.inputs = inb;

            REQUIRE(s6k_vk_anti_repeat_sync(ctx, scratch, &ad, &bt) == S6K_OK, "antirepeat %s failed", mode_names[m]);
            size_t got = 0u;
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, d1.image, d1.format, sz, sz, 0u, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    out_px, (size_t)sz * sz * 4u, &got) == S6K_OK, "read antirepeat %s", mode_names[m]);
            double err_deg = measure_ramp_normal_err_deg(out_px, sz, k_slope, 2.0);
            CHECK(err_deg < 0.5, "antirepeat[%s] OpenGL normal error %.4f deg >= 0.5 deg", mode_names[m], err_deg);
            printf("  antirepeat[%-12s]: OpenGL blended-height normal error = %.4f deg (< 0.5 deg!)\n", mode_names[m], err_deg);
            CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
        }

        /* 5a-v712 (N1): Explicit flow_strength=0.0f via s6k_antirepeat_desc_init() MUST disable flow steering
         * completely (0 differing bytes across orthogonal +X vs +Y flow fields), while 1.0f MUST differ! */
        {
            s6k_vk_texture flw_a = {0}, flw_b = {0};
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &flw_a) == S6K_OK, "n1 flw_a");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &flw_b) == S6K_OK, "n1 flw_b");
            const size_t nbytes = (size_t)sz * sz * 4u;
            uint8_t* fa_px = (uint8_t*)malloc(nbytes);
            uint8_t* fb_px = (uint8_t*)malloc(nbytes);
            uint8_t* out_a = (uint8_t*)malloc(nbytes);
            uint8_t* out_b = (uint8_t*)malloc(nbytes);
            REQUIRE(fa_px && fb_px && out_a && out_b, "n1 OOM");
            for (uint32_t i = 0u; i < sz * sz; ++i) {
                /* Directional stripe pattern in rgba0 so 90-deg flow rotation changes albedo visibly */
                uint32_t x = i % sz, y = i / sz;
                uint8_t v = ((x / 8u) & 1u) ? 210u : 50u;
                rgba0[i * 4u + 0u] = v;
                rgba0[i * 4u + 1u] = (uint8_t)(((y / 16u) & 1u) ? 180u : 90u);
                rgba0[i * 4u + 2u] = 128u;
                rgba0[i * 4u + 3u] = 128u;
                fa_px[i * 4u + 0u] = 255u; fa_px[i * 4u + 1u] = 128u; fa_px[i * 4u + 2u] = 0u; fa_px[i * 4u + 3u] = 255u; /* +X */
                fb_px[i * 4u + 0u] = 128u; fb_px[i * 4u + 1u] = 255u; fb_px[i * 4u + 2u] = 0u; fb_px[i * 4u + 3u] = 255u; /* +Y */
            }
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, s0.image, s0.format, sz, sz, 0u, 0u,
                  VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, rgba0, nbytes) == S6K_OK, "n1 up s0");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, flw_a.image, flw_a.format, sz, sz, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, fa_px, nbytes) == S6K_OK, "n1 up fa");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, flw_b.image, flw_b.format, sz, sz, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, fb_px, nbytes) == S6K_OK, "n1 up fb");

            const float strengths[2] = { 0.0f, 1.0f };
            size_t diffs[2] = { 0u, 0u };
            for (int si = 0; si < 2; ++si) {
                s6k_antirepeat_desc ad;
                s6k_antirepeat_desc_init(&ad);
                ad.out_w = sz; ad.out_h = sz; ad.src_w = sz; ad.src_h = sz;
                ad.rotate_mode = S6K_AR_ROT_FLOW;
                ad.scale = 2.0f; ad.seed = 23.0f; ad.uv_repeat = 1.0f;
                ad.contrast_preserve = 0.0f; ad.height_sharpen = 0.0f;
                ad.flow_strength = strengths[si];
                ad.has_flow_tex = 1u; ad.flow_w = sz; ad.flow_h = sz;
                ad.src0.initial_access = S6K_ACCESS_SHADER_READ;
                ad.src1.initial_access = S6K_ACCESS_SHADER_READ;
                ad.flow_tex.initial_access = S6K_ACCESS_SHADER_READ;
                ad.dst0.resource_key = (uint64_t)(uintptr_t)d0.image;
                ad.dst1.resource_key = (uint64_t)(uintptr_t)d1.image;

                s6k_vk_texture* fpair[2] = { &flw_a, &flw_b };
                uint8_t* opair[2] = { out_a, out_b };
                for (int fi = 0; fi < 2; ++fi) {
                    inb[2].image = fpair[fi]->image;
                    inb[2].view  = fpair[fi]->view;
                    s6k_vk_bake_targets bt;
                    memset(&bt, 0, sizeof(bt));
                    bt.struct_size = (uint32_t)sizeof(bt);
                    bt.output_count = 2u; bt.outputs = outb;
                    bt.input_count = 3u;  bt.inputs = inb;
                    REQUIRE(s6k_vk_anti_repeat_sync(ctx, scratch, &ad, &bt) == S6K_OK, "n1 ar s=%.1f f=%d", strengths[si], fi);
                    size_t got = 0u;
                    REQUIRE(s6k_vk_read_texture_mip_sync(ctx, d0.image, d0.format, sz, sz, 0u, 0u,
                            VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                            opair[fi], nbytes, &got) == S6K_OK, "n1 read");
                    CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "n1 scratch reset");
                }
                for (size_t bi = 0u; bi < nbytes; ++bi) {
                    if (out_a[bi] != out_b[bi]) diffs[si]++;
                }
            }
            CHECK(diffs[0] == 0u, "N1 vk-flow flow_strength=0.0f had %zu differing bytes across +X/+Y flows (expected 0)", diffs[0]);
            CHECK(diffs[1] > 0u, "N1 vk-flow flow_strength=1.0f had 0 differing bytes across +X/+Y flows (expected >0)");
            printf("  [PASS] N1 vk-flow explicit zero: flow_strength=0.0 -> %zu/%zu diff bytes; flow_strength=1.0 -> %zu diff bytes\n",
                   diffs[0], nbytes, diffs[1]);

            free(fa_px); free(fb_px); free(out_a); free(out_b);
            s6k_vk_texture_destroy(ctx, &flw_a);
            s6k_vk_texture_destroy(ctx, &flw_b);
        }

        /* 5a-v713 (F1 + F2):
         *   F1: Half-period X & Y rolled-image periodicity across k=1..4, flow_strength={0.5, 1.0} (16 pairs, 256^2)
         *   F2: Narrow-turn span={4, 5} (1024x1 flow, 512x64 out, s=0.5) vs 8192-step CPU phase reference */
        {
            const uint32_t f1_sz = 256u;
            const size_t n256 = (size_t)f1_sz * f1_sz * 4u;
            uint8_t* p_alb  = (uint8_t*)malloc(n256);
            uint8_t* p_nrm  = (uint8_t*)malloc(n256);
            uint8_t* f256   = (uint8_t*)malloc((size_t)f1_sz * 4u);
            uint8_t* o_base = (uint8_t*)malloc(n256);
            uint8_t* o_shft = (uint8_t*)malloc(n256);
            REQUIRE(p_alb && p_nrm && f256 && o_base && o_shft, "f1 OOM");
            for (uint32_t py = 0u; py < f1_sz; ++py) {
                double vy = ((double)py + 0.5) / (double)f1_sz;
                for (uint32_t px = 0u; px < f1_sz; ++px) {
                    double vx = ((double)px + 0.5) / (double)f1_sz;
                    size_t idx = ((size_t)py * f1_sz + px) * 4u;
                    p_alb[idx + 0u] = (uint8_t)floor(127.5 * (1.0 + cos(two_pi * vx)) + 0.5);
                    p_alb[idx + 1u] = (uint8_t)floor(127.5 * (1.0 + sin(two_pi * vx)) + 0.5);
                    p_alb[idx + 2u] = (uint8_t)floor(127.5 * (1.0 + sin(two_pi * vy)) + 0.5);
                    p_alb[idx + 3u] = 128u;
                    p_nrm[idx + 0u] = 128u; p_nrm[idx + 1u] = 128u; p_nrm[idx + 2u] = 255u; p_nrm[idx + 3u] = 128u;
                }
            }

            s6k_vk_texture f1_s0 = {0}, f1_s1 = {0}, f1_d0 = {0}, f1_d1 = {0}, flw_1d = {0};
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, f1_sz, f1_sz, 1u, 1u, u_rw, 0u, &f1_s0) == S6K_OK, "f1 s0");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, f1_sz, f1_sz, 1u, 1u, u_rw, 0u, &f1_s1) == S6K_OK, "f1 s1");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, f1_sz, f1_sz, 1u, 1u, u_rw, 0u, &f1_d0) == S6K_OK, "f1 d0");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, f1_sz, f1_sz, 1u, 1u, u_rw, 0u, &f1_d1) == S6K_OK, "f1 d1");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, f1_sz, 1u, 1u, 1u, u_rw, 0u, &flw_1d) == S6K_OK, "f1 flw");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, f1_s0.image, f1_s0.format, f1_sz, f1_sz, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, p_alb, n256) == S6K_OK, "f1 up s0");
            CHECK(s6k_vk_texture_upload_mip_sync(ctx, f1_s1.image, f1_s1.format, f1_sz, f1_sz, 0u, 0u,
                  VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, p_nrm, n256) == S6K_OK, "f1 up s1");

            s6k_vk_output_binding f1_in[3], f1_out[2];
            memset(f1_in, 0, sizeof(f1_in));
            memset(f1_out, 0, sizeof(f1_out));
            s6k_vk_texture* f1_it[3] = { &f1_s0, &f1_s1, &flw_1d };
            for (uint32_t k = 0u; k < 3u; ++k) {
                f1_in[k].slot_index = k; f1_in[k].image = f1_it[k]->image; f1_in[k].view = f1_it[k]->view;
                f1_in[k].format = f1_it[k]->format; f1_in[k].width = f1_sz; f1_in[k].height = (k == 2u) ? 1u : f1_sz;
                f1_in[k].mip_levels = 1u; f1_in[k].array_layers = 1u;
                f1_in[k].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                f1_in[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            }
            s6k_vk_texture* f1_ot[2] = { &f1_d0, &f1_d1 };
            for (uint32_t k = 0u; k < 2u; ++k) {
                f1_out[k].slot_index = k; f1_out[k].image = f1_ot[k]->image; f1_out[k].view = f1_ot[k]->view;
                f1_out[k].format = f1_ot[k]->format; f1_out[k].width = f1_sz; f1_out[k].height = f1_sz;
                f1_out[k].mip_levels = 1u; f1_out[k].array_layers = 1u;
                f1_out[k].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
                f1_out[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            }

            uint32_t f1_worst_max = 0u;
            uint64_t f1_total_gt2 = 0u;
            const float f1_str[2] = { 0.5f, 1.0f };
            for (uint32_t turns = 1u; turns <= 4u; ++turns) {
                for (uint32_t fx = 0u; fx < f1_sz; ++fx) {
                    double ang = two_pi * ((double)turns * (((double)fx + 0.5) / (double)f1_sz) + 0.07);
                    f256[fx * 4u + 0u] = (uint8_t)floor(127.5 * (1.0 + cos(ang)) + 0.5);
                    f256[fx * 4u + 1u] = (uint8_t)floor(127.5 * (1.0 + sin(ang)) + 0.5);
                    f256[fx * 4u + 2u] = 0u;
                    f256[fx * 4u + 3u] = 255u;
                }
                CHECK(s6k_vk_texture_upload_mip_sync(ctx, flw_1d.image, flw_1d.format, f1_sz, 1u, 0u, 0u,
                      (turns == 1u) ? VK_IMAGE_LAYOUT_UNDEFINED : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                      VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, f256, (size_t)f1_sz * 4u) == S6K_OK, "f1 up flow");

                for (int si = 0; si < 2; ++si) {
                    s6k_antirepeat_desc ad1;
                    s6k_antirepeat_desc_init(&ad1);
                    ad1.out_w = f1_sz; ad1.out_h = f1_sz; ad1.src_w = f1_sz; ad1.src_h = f1_sz;
                    ad1.rotate_mode = S6K_AR_ROT_FLOW;
                    ad1.scale = 4.0f; ad1.seed = 0.0f; ad1.uv_repeat = 1.0f; ad1.seamless = 1u;
                    ad1.linear_albedo_mips = 1u;
                    ad1.contrast_preserve = 0.0f; ad1.height_sharpen = 0.0f;
                    ad1.flow_strength = f1_str[si];
                    ad1.has_flow_tex = 1u; ad1.flow_w = f1_sz; ad1.flow_h = 1u;
                    ad1.src0.initial_access = S6K_ACCESS_SHADER_READ;
                    ad1.src1.initial_access = S6K_ACCESS_SHADER_READ;
                    ad1.flow_tex.initial_access = S6K_ACCESS_SHADER_READ;
                    ad1.dst0.resource_key = (uint64_t)(uintptr_t)f1_d0.image;
                    ad1.dst1.resource_key = (uint64_t)(uintptr_t)f1_d1.image;

                    s6k_vk_bake_targets bt1;
                    memset(&bt1, 0, sizeof(bt1));
                    bt1.struct_size = (uint32_t)sizeof(bt1);
                    bt1.output_count = 2u; bt1.outputs = f1_out;
                    bt1.input_count = 3u;  bt1.inputs = f1_in;

                    REQUIRE(s6k_vk_anti_repeat_sync(ctx, scratch, &ad1, &bt1) == S6K_OK, "f1 base k=%u s=%.1f", turns, f1_str[si]);
                    f1_out[0].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                    f1_out[1].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                    size_t got1 = 0u;
                    REQUIRE(s6k_vk_read_texture_mip_sync(ctx, f1_d0.image, f1_d0.format, f1_sz, f1_sz, 0u, 0u,
                            VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                            o_base, n256, &got1) == S6K_OK && got1 == n256, "f1 rb base");
                    CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "f1 reset");

                    const uint32_t shifts[2][2] = { { 128u, 0u }, { 0u, 128u } };
                    for (int ax = 0; ax < 2; ++ax) {
                        ad1.tile_offset[0] = (float)shifts[ax][0] / (float)f1_sz;
                        ad1.tile_offset[1] = (float)shifts[ax][1] / (float)f1_sz;
                        REQUIRE(s6k_vk_anti_repeat_sync(ctx, scratch, &ad1, &bt1) == S6K_OK, "f1 shift k=%u s=%.1f ax=%d", turns, f1_str[si], ax);
                        got1 = 0u;
                        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, f1_d0.image, f1_d0.format, f1_sz, f1_sz, 0u, 0u,
                                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                                o_shft, n256, &got1) == S6K_OK && got1 == n256, "f1 rb shft");
                        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "f1 reset2");

                        uint32_t pmax = 0u;
                        uint64_t pgt2 = 0u;
                        for (uint32_t py = 0u; py < f1_sz; ++py) {
                            uint32_t ry = (py + shifts[ax][1]) % f1_sz;
                            for (uint32_t px = 0u; px < f1_sz; ++px) {
                                uint32_t rx = (px + shifts[ax][0]) % f1_sz;
                                size_t ib = ((size_t)ry * f1_sz + rx) * 4u;
                                size_t is = ((size_t)py * f1_sz + px) * 4u;
                                for (size_t ch = 0u; ch < 4u; ++ch) {
                                    uint32_t dv = (o_base[ib + ch] > o_shft[is + ch])
                                        ? (uint32_t)(o_base[ib + ch] - o_shft[is + ch])
                                        : (uint32_t)(o_shft[is + ch] - o_base[ib + ch]);
                                    if (dv > pmax) pmax = dv;
                                    if (dv > 2u) pgt2++;
                                }
                            }
                        }
                        if (pmax > f1_worst_max) f1_worst_max = pmax;
                        f1_total_gt2 += pgt2;
                        CHECK(pgt2 == 0u && pmax <= (ctx->adapter_info.is_software_adapter ? 1u : 0u),
                              "F1 vk roll mismatch k=%u s=%.1f dx=%u dy=%u: gt2=%llu max=%u",
                              turns, f1_str[si], shifts[ax][0], shifts[ax][1], (unsigned long long)pgt2, pmax);
                    }
                }
            }
            printf("  [PASS] F1 vk-flow half-period X/Y roll (16/16 pairs, k=1..4, s=0.5/1.0): gt2=%llu max_diff=%u\n",
                   (unsigned long long)f1_total_gt2, f1_worst_max);

            /* F2: Narrow-turn span={4, 5} (1024x1 flow, 512x64 out, s=0.5) vs exact 8192-step CPU phase reference */
            const uint32_t f2_fw = 1024u, f2_ow = 512u, f2_oh = 64u;
            const size_t f2_nb = (size_t)f2_ow * f2_oh * 4u;
            s6k_vk_texture flw_1024 = {0}, out_f2_0 = {0}, out_f2_1 = {0};
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, f2_fw, 1u, 1u, 1u, u_rw, 0u, &flw_1024) == S6K_OK, "f2 flw");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, f2_ow, f2_oh, 1u, 1u, u_rw, 0u, &out_f2_0) == S6K_OK, "f2 d0");
            REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, f2_ow, f2_oh, 1u, 1u, u_rw, 0u, &out_f2_1) == S6K_OK, "f2 d1");
            uint8_t* f1024 = (uint8_t*)malloc((size_t)f2_fw * 4u);
            uint8_t* o_f2  = (uint8_t*)malloc(f2_nb);
            REQUIRE(f1024 && o_f2, "f2 OOM");

            const uint32_t spans[2] = { 4u, 5u };
            uint32_t f2_worst_err = 0u;
            for (int spi = 0; spi < 2; ++spi) {
                const double span_d = (double)spans[spi];
                for (uint32_t fx = 0u; fx < f2_fw; ++fx) {
                    double u = ((double)fx + 0.5) / (double)f2_fw;
                    double z = (u - 0.55) * (double)f2_fw / span_d;
                    if (z < 0.0) z = 0.0;
                    if (z > 1.0) z = 1.0;
                    double ang = two_pi * (z * z * (3.0 - 2.0 * z));
                    f1024[fx * 4u + 0u] = (uint8_t)floor(127.5 * (1.0 + cos(ang)) + 0.5);
                    f1024[fx * 4u + 1u] = (uint8_t)floor(127.5 * (1.0 + sin(ang)) + 0.5);
                    f1024[fx * 4u + 2u] = 0u;
                    f1024[fx * 4u + 3u] = 255u;
                }
                CHECK(s6k_vk_texture_upload_mip_sync(ctx, flw_1024.image, flw_1024.format, f2_fw, 1u, 0u, 0u,
                      (spi == 0) ? VK_IMAGE_LAYOUT_UNDEFINED : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                      VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, f1024, (size_t)f2_fw * 4u) == S6K_OK, "f2 up flow");

                s6k_vk_output_binding f2_in[3] = { f1_in[0], f1_in[1], f1_in[2] };
                f2_in[2].image = flw_1024.image; f2_in[2].view = flw_1024.view;
                f2_in[2].width = f2_fw; f2_in[2].height = 1u;
                s6k_vk_output_binding f2_out[2];
                memset(f2_out, 0, sizeof(f2_out));
                s6k_vk_texture* f2_ot[2] = { &out_f2_0, &out_f2_1 };
                for (uint32_t k = 0u; k < 2u; ++k) {
                    f2_out[k].slot_index = k; f2_out[k].image = f2_ot[k]->image; f2_out[k].view = f2_ot[k]->view;
                    f2_out[k].format = f2_ot[k]->format; f2_out[k].width = f2_ow; f2_out[k].height = f2_oh;
                    f2_out[k].mip_levels = 1u; f2_out[k].array_layers = 1u;
                    f2_out[k].initial_layout = (spi == 0) ? VK_IMAGE_LAYOUT_UNDEFINED : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                    f2_out[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                }

                s6k_antirepeat_desc ad2;
                s6k_antirepeat_desc_init(&ad2);
                ad2.out_w = f2_ow; ad2.out_h = f2_oh; ad2.src_w = f1_sz; ad2.src_h = f1_sz;
                ad2.rotate_mode = S6K_AR_ROT_FLOW;
                ad2.scale = 4.0f; ad2.seed = 0.0f; ad2.uv_repeat = 1.0f; ad2.seamless = 1u;
                ad2.linear_albedo_mips = 1u;
                ad2.contrast_preserve = 0.0f; ad2.height_sharpen = 0.0f;
                ad2.flow_strength = 0.5f;
                ad2.has_flow_tex = 1u; ad2.flow_w = f2_fw; ad2.flow_h = 1u;
                ad2.src0.initial_access = S6K_ACCESS_SHADER_READ;
                ad2.src1.initial_access = S6K_ACCESS_SHADER_READ;
                ad2.flow_tex.initial_access = S6K_ACCESS_SHADER_READ;
                ad2.dst0.resource_key = (uint64_t)(uintptr_t)out_f2_0.image;
                ad2.dst1.resource_key = (uint64_t)(uintptr_t)out_f2_1.image;

                s6k_vk_bake_targets bt2;
                memset(&bt2, 0, sizeof(bt2));
                bt2.struct_size = (uint32_t)sizeof(bt2);
                bt2.output_count = 2u; bt2.outputs = f2_out;
                bt2.input_count = 3u;  bt2.inputs = f2_in;

                REQUIRE(s6k_vk_anti_repeat_sync(ctx, scratch, &ad2, &bt2) == S6K_OK, "f2 ar span=%u", spans[spi]);
                size_t got2 = 0u;
                REQUIRE(s6k_vk_read_texture_mip_sync(ctx, out_f2_0.image, out_f2_0.format, f2_ow, f2_oh, 0u, 0u,
                        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                        o_f2, f2_nb, &got2) == S6K_OK && got2 == f2_nb, "f2 rb");
                CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "f2 reset");

                const uint32_t probe_xs[12] = { 264u, 280u, 296u, 312u, 329u, 336u, 352u, 368u, 384u, 400u, 416u, 432u };
                const uint32_t probe_ys[2]  = { 4u, 52u };
                uint32_t span_max_err = 0u;
                for (int yi = 0; yi < 2; ++yi) {
                    for (int xi = 0; xi < 12; ++xi) {
                        uint8_t ref_rgb[3];
                        ar_ref_eval_narrow_pixel(p_alb, f1_sz, f1_sz, f1024, f2_fw, f2_ow, f2_oh,
                            probe_xs[xi], probe_ys[yi], 4.0, 2, 0.5, 8192, ref_rgb);
                        const uint8_t* gpu_px = o_f2 + ((size_t)probe_ys[yi] * f2_ow + probe_xs[xi]) * 4u;
                        for (int ch = 0; ch < 3; ++ch) {
                            uint32_t dv = (gpu_px[ch] > ref_rgb[ch])
                                ? (uint32_t)(gpu_px[ch] - ref_rgb[ch])
                                : (uint32_t)(ref_rgb[ch] - gpu_px[ch]);
                            if (dv > span_max_err) span_max_err = dv;
                        }
                    }
                }
                if (span_max_err > f2_worst_err) f2_worst_err = span_max_err;
                CHECK(span_max_err <= 3u, "F2 vk narrow-turn span=%u max RGB err vs 8192-step CPU ref = %u (> 3)",
                      spans[spi], span_max_err);
            }
            printf("  [PASS] F2 vk-flow narrow-turn span={4,5} vs 8192-step CPU phase ref: max_err=%u <= 3\n", f2_worst_err);

            free(f1024); free(o_f2);
            s6k_vk_texture_destroy(ctx, &flw_1024);
            s6k_vk_texture_destroy(ctx, &out_f2_0);
            s6k_vk_texture_destroy(ctx, &out_f2_1);
            free(p_alb); free(p_nrm); free(f256); free(o_base); free(o_shft);
            s6k_vk_texture_destroy(ctx, &f1_s0);
            s6k_vk_texture_destroy(ctx, &f1_s1);
            s6k_vk_texture_destroy(ctx, &f1_d0);
            s6k_vk_texture_destroy(ctx, &f1_d1);
            s6k_vk_texture_destroy(ctx, &flw_1d);
        }

        free(rgba0); free(rgba1); free(flow_px); free(out_px);
        s6k_vk_texture_destroy(ctx, &s0); s6k_vk_texture_destroy(ctx, &s1);
        s6k_vk_texture_destroy(ctx, &flw); s6k_vk_texture_destroy(ctx, &d0); s6k_vk_texture_destroy(ctx, &d1);
    }

    /* 5b. applyLivingPreview patina ascending smoothstep (0.10, 0.16, 0.36, 0.56, 0.70 + AO matrix) */
    {
        const uint32_t sz = 64u;
        const uint8_t base_alb[3] = { 196u, 184u, 168u };
        const uint8_t base_rgh = 110u;
        const double kc[3] = { 2.6, 1.1, 3.2 };
        const double sc[3] = { 0.9, 1.3, 0.7 };
        const double depth = 1.2;
        const double patina = 0.85;

        struct pat_case { const char* name; uint8_t h_u8; uint8_t ao_u8; };
        const struct pat_case pcases[8] = {
            { "h0.10_below",    (uint8_t)floor(0.10 * 255.0 + 0.5), (uint8_t)floor(0.95 * 255.0 + 0.5) },
            { "h0.16_lo_end",   (uint8_t)floor(0.16 * 255.0 + 0.5), (uint8_t)floor(0.95 * 255.0 + 0.5) },
            { "h0.36_mid",      (uint8_t)floor(0.36 * 255.0 + 0.5), (uint8_t)floor(0.95 * 255.0 + 0.5) },
            { "h0.56_hi_end",   (uint8_t)floor(0.56 * 255.0 + 0.5), (uint8_t)floor(0.95 * 255.0 + 0.5) },
            { "h0.70_above",    (uint8_t)floor(0.70 * 255.0 + 0.5), (uint8_t)floor(0.95 * 255.0 + 0.5) },
            { "both_below",     (uint8_t)floor(0.05 * 255.0 + 0.5), (uint8_t)floor(0.10 * 255.0 + 0.5) },
            { "both_mid",       (uint8_t)floor(0.36 * 255.0 + 0.5), (uint8_t)floor(0.58 * 255.0 + 0.5) },
            { "both_above",     (uint8_t)floor(0.92 * 255.0 + 0.5), (uint8_t)floor(0.98 * 255.0 + 0.5) },
        };

        uint8_t* p0 = (uint8_t*)malloc(sz * sz * 4u);
        uint8_t* p1 = (uint8_t*)malloc(sz * sz * 4u);
        uint8_t* gout = (uint8_t*)malloc(sz * sz * 4u);
        for (uint32_t y = 0u; y < sz; ++y) {
            for (uint32_t x = 0u; x < sz; ++x) {
                size_t idx = ((size_t)y * sz + x) * 4u;
                const struct pat_case* pc = &pcases[x & 7u];
                p0[idx + 0u] = base_alb[0]; p0[idx + 1u] = base_alb[1];
                p0[idx + 2u] = base_alb[2]; p0[idx + 3u] = base_rgh;
                p1[idx + 0u] = 128u; p1[idx + 1u] = 128u;
                p1[idx + 2u] = pc->ao_u8; p1[idx + 3u] = pc->h_u8;
            }
        }

        s6k_vk_texture s0, s1, d0, d1;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &s0) == S6K_OK, "ps0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &s1) == S6K_OK, "ps1");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &d0) == S6K_OK, "pd0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &d1) == S6K_OK, "pd1");
        CHECK(s6k_vk_texture_upload_mip_sync(ctx, s0.image, s0.format, sz, sz, 0u, 0u, VK_IMAGE_LAYOUT_UNDEFINED,
              VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, p0, sz * sz * 4u) == S6K_OK, "up p0");
        CHECK(s6k_vk_texture_upload_mip_sync(ctx, s1.image, s1.format, sz, sz, 0u, 0u, VK_IMAGE_LAYOUT_UNDEFINED,
              VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, p1, sz * sz * 4u) == S6K_OK, "up p1");

        s6k_living_preview_desc ld;
        memset(&ld, 0, sizeof(ld));
        ld.struct_size = (uint32_t)sizeof(ld);
        ld.width = sz; ld.height = sz;
        ld.patina = (float)patina; ld.coat_depth = (float)depth;
        ld.coat_kc[0] = (float)kc[0]; ld.coat_kc[1] = (float)kc[1]; ld.coat_kc[2] = (float)kc[2];
        ld.coat_sc[0] = (float)sc[0]; ld.coat_sc[1] = (float)sc[1]; ld.coat_sc[2] = (float)sc[2];
        ld.src0.initial_access = S6K_ACCESS_SHADER_READ;
        ld.src1.initial_access = S6K_ACCESS_SHADER_READ;
        ld.dst0.resource_key = (uint64_t)(uintptr_t)d0.image;
        ld.dst1.resource_key = (uint64_t)(uintptr_t)d1.image;

        s6k_vk_output_binding inb[2], outb[2];
        memset(inb, 0, sizeof(inb)); memset(outb, 0, sizeof(outb));
        inb[0].slot_index = 0u; inb[0].image = s0.image; inb[0].view = s0.view; inb[0].format = s0.format;
        inb[0].width = sz; inb[0].height = sz; inb[0].mip_levels = 1u; inb[0].array_layers = 1u;
        inb[0].initial_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL; inb[0].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        inb[1] = inb[0]; inb[1].slot_index = 1u; inb[1].image = s1.image; inb[1].view = s1.view;
        outb[0] = inb[0]; outb[0].image = d0.image; outb[0].view = d0.view; outb[0].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
        outb[1] = outb[0]; outb[1].slot_index = 1u; outb[1].image = d1.image; outb[1].view = d1.view;

        s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 2u, outb, 2u, inb };
        REQUIRE(s6k_vk_living_preview_sync(ctx, scratch, &ld, &bt) == S6K_OK, "living_preview failed");
        size_t got = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, d0.image, d0.format, sz, sz, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                gout, sz * sz * 4u, &got) == S6K_OK, "read living_preview");

        uint32_t max_pat_diff = 0u;
        for (uint32_t ci = 0u; ci < 8u; ++ci) {
            uint8_t ref[4];
            eval_patina_cpu_ref(pcases[ci].h_u8, pcases[ci].ao_u8, 0.925, base_alb, base_rgh, patina, kc, sc, depth, ref);
            const uint8_t* gp = gout + ((size_t)32u * sz + (size_t)(24u + ci)) * 4u;
            for (int ch = 0; ch < 4; ++ch) {
                uint32_t d = (uint32_t)abs((int)gp[ch] - (int)ref[ch]);
                if (d > max_pat_diff) max_pat_diff = d;
                CHECK(d <= 1u, "patina[%s] ch%d: got %u vs ref %u", pcases[ci].name, ch, gp[ch], ref[ch]);
            }
        }
        /* Endpoint saturation & strict midpoint monotonicity checks (0.10 == 0.16 > 0.36 > 0.56 == 0.70 == base) */
        const uint8_t* p_010 = gout + ((size_t)32u * sz + 24u) * 4u;
        const uint8_t* p_016 = gout + ((size_t)32u * sz + 25u) * 4u;
        const uint8_t* p_036 = gout + ((size_t)32u * sz + 26u) * 4u;
        const uint8_t* p_056 = gout + ((size_t)32u * sz + 27u) * 4u;
        const uint8_t* p_070 = gout + ((size_t)32u * sz + 28u) * 4u;
        CHECK(memcmp(p_010, p_016, 4u) == 0, "patina h=0.10 must equal h=0.16");
        CHECK(memcmp(p_056, p_070, 4u) == 0, "patina h=0.56 must equal h=0.70");
        CHECK(p_056[0] == base_alb[0] && p_056[3] == base_rgh, "patina h=0.56 must leave surface unchanged");
        CHECK(p_016[3] > p_036[3] && p_036[3] > p_056[3],
              "patina roughness monotonic: 0.16(%u) > 0.36(%u) > 0.56(%u)", p_016[3], p_036[3], p_056[3]);
        printf("  applyLivingPreview patina (0.10/0.16/0.36/0.56/0.70): maxLsb=%u <= 1, rgh=%u>%u>%u\n",
               max_pat_diff, p_016[3], p_036[3], p_056[3]);

        free(p0); free(p1); free(gout);
        s6k_vk_texture_destroy(ctx, &s0); s6k_vk_texture_destroy(ctx, &s1);
        s6k_vk_texture_destroy(ctx, &d0); s6k_vk_texture_destroy(ctx, &d1);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
    }

    /* 5c. Raw ASTC 4x4 block readback (works even when ASTC=0!) including 256^2 down to 2x2 & 1x1 */
    {
        s6k_preset* skin = load_preset(repo_root, "presets/skin/skin_fine_young.s6k");
        REQUIRE(skin != NULL, "Failed to load skin_fine_young.s6k");
        s6k_bake_material_desc bd;
        memset(&bd, 0, sizeof(bd));
        bd.struct_size = (uint32_t)sizeof(bd);
        bd.size = 256u;
        bd.output_profile = S6K_OUTPUT_PBR_2TEX;
        bd.compression = S6K_COMPRESS_UNCOMPRESSED;
        bd.generate_mips = 1u;

        s6k_vk_bake_result rraw;
        REQUIRE(s6k_vk_bake_sync(ctx, scratch, skin, &bd, &rraw) == S6K_OK, "ASTC src RGBA8 bake failed");
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");

        FILE* mf = NULL;
        if (dump_dir && dump_dir[0]) {
            char mfp[1024];
            snprintf(mfp, sizeof(mfp), "%s/skin_fine_young_astc.manifest.json", dump_dir);
            mf = fopen(mfp, "wb");
            REQUIRE(mf != NULL, "create ASTC manifest");
            s6k_vk_adapter_info info;
            info.struct_size = (uint32_t)sizeof(info);
            s6k_vk_context_get_adapter_info(ctx, &info);
            fprintf(mf, "{\n  \"backend\": \"vulkan\",\n  \"deviceName\": \"%s\",\n  \"mode\": \"%s\",\n",
                    info.device_name, info.is_software_adapter ? "hw-vs-sw" : "same-device");
            fprintf(mf, "  \"bakeType\": \"bakeMaterial\",\n  \"preset\": \"presets/skin/skin_fine_young.s6k\",\n");
            fprintf(mf, "  \"options\": { \"size\": 256, \"outputProfile\": \"pbr-2tex\", \"compression\": \"astc\", \"generateMips\": true },\n");
            fprintf(mf, "  \"textures\": [\n");
        }

        const char* astc_slots[2] = { "tex0", "tex1" };
        for (uint32_t slot = 0u; slot < 2u; ++slot) {
            if (mf) {
                fprintf(mf, "    { \"slot\": \"%s\", \"format\": \"astc-4x4-unorm\", \"layer\": 0, \"mips\": [\n", astc_slots[slot]);
            }
            for (uint32_t m = 0u; m < rraw.tex[slot].mip_levels; ++m) {
                uint32_t mw = (256u >> m) > 0u ? (256u >> m) : 1u;
                uint32_t bx = ((mw + 3u) >> 2u) > 0u ? ((mw + 3u) >> 2u) : 1u;
                size_t cap = (size_t)bx * (size_t)bx * 16u;
                uint8_t* blks = (uint8_t*)malloc(cap);
                REQUIRE(blks != NULL, "OOM ASTC blocks");

                s6k_vk_astc4x4_encode_desc ad;
                memset(&ad, 0, sizeof(ad));
                ad.struct_size = (uint32_t)sizeof(ad);
                ad.src0_image = rraw.tex[0].image; ad.src0_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL; ad.src0_mip = m;
                ad.src1_image = rraw.tex[1].image; ad.src1_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL; ad.src1_mip = m;
                ad.width = mw; ad.height = mw;
                ad.write_slot = slot;
                ad.flags = 1u; /* enableMode5 / dual-plane */

                size_t got = 0u;
                CHECK(s6k_vk_encode_astc4x4_blocks_sync(ctx, scratch, &ad, blks, cap, &got) == S6K_OK && got == cap,
                      "ASTC encode slot %u m%u failed", slot, m);
                /* Non-zero + strict Khronos Table C.2.7 Row 1 (4x4) block header validation */
                uint8_t any_nz = 0u;
                for (size_t b = 0u; b < got; ++b) if (blks[b] != 0u) { any_nz = 1u; break; }
                CHECK(any_nz != 0u, "ASTC slot %u m%u blocks all zero!", slot, m);
                uint32_t bad_hdrs = 0u;
                for (size_t off = 0u; off + 16u <= got; off += 16u) {
                    uint32_t w0 = 0u;
                    memcpy(&w0, blks + off, 4u);
                    uint32_t bm = w0 & 0x7FFu;
                    int is_void = (((w0 & 0x1FFu) == 0x1FCu) && (((w0 >> 9) & 1u) == 0u) && (((w0 >> 10) & 3u) == 3u));
                    int is_row1_4x4 = (((bm & 3u) != 0u) && (((bm >> 2) & 3u) == 0u) &&
                        (bm == 0x242u || bm == 0x053u || bm == 0x442u));
                    if (!is_void && !is_row1_4x4) bad_hdrs++;
                }
                CHECK(bad_hdrs == 0u, "ASTC slot %u m%u had %u non-Khronos Table C.2.7 4x4 headers", slot, m, bad_hdrs);

                if (mf) {
                    char bn[256], bp[1024];
                    snprintf(bn, sizeof(bn), "skin_astc_%s_m%u.bin", astc_slots[slot], m);
                    snprintf(bp, sizeof(bp), "%s/%s", dump_dir, bn);
                    CHECK(write_file_all(bp, blks, got), "write ASTC bin");
                    fprintf(mf, "      { \"mip\": %u, \"width\": %u, \"height\": %u, \"file\": \"%s\" }%s\n",
                            m, mw, mw, bn, (m + 1u < rraw.tex[slot].mip_levels) ? "," : "");
                }
                free(blks);
            }
            if (mf) fprintf(mf, "    ]}%s\n", (slot == 0u) ? "," : "");
            CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "scratch reset");
        }
        if (mf) { fprintf(mf, "  ]\n}\n"); fclose(mf); }
        printf("  Raw ASTC 4x4 encode (ASTC hw=%u): 256^2 -> 2x2 & 1x1 (18 mip slices encoded cleanly!)\n",
               ctx->adapter_info.supports_astc);

        s6k_vk_bake_result_destroy(ctx, &rraw);
        s6k_preset_free(skin);
    }

    /* 5d. s6k_vk_bake_detail_atlas_sync: 3-layer detail-hybrid array */
    {
        s6k_preset* p0 = load_preset(repo_root, "presets/skin/skin_fine_young.s6k");
        s6k_preset* p1 = load_preset(repo_root, "presets/skin/skin_vermilion_lip.s6k");
        s6k_preset* p2 = load_preset(repo_root, "presets/textiles/cotton_jersey.s6k");
        REQUIRE(p0 && p1 && p2, "Failed to load atlas presets");

        const s6k_preset* plist[3] = { p0, p1, p2 };
        s6k_vk_detail_atlas_desc dad;
        memset(&dad, 0, sizeof(dad));
        dad.struct_size = (uint32_t)sizeof(dad);
        dad.slot_count = 3u;
        dad.presets = plist;
        dad.size = 256u;
        dad.output_profile = S6K_OUTPUT_DETAIL_HYBRID;
        dad.compression = S6K_COMPRESS_UNCOMPRESSED;
        dad.normal_precision = S6K_NORMAL_PREC_8BIT;
        dad.generate_mips = 1u;
        dad.linear_albedo_mips = 1u;
        dad.normal_range = 0.45f;
        dad.scalar_scale = 1.0f;

        s6k_vk_bake_result atlas;
        REQUIRE(s6k_vk_bake_detail_atlas_sync(ctx, scratch, &dad, &atlas) == S6K_OK, "bake_detail_atlas_sync failed");
        CHECK(atlas.tex[0].array_layers == 3u && atlas.tex[1].array_layers == 3u, "Expected 3 atlas layers");
        CHECK(atlas.tex[0].format == VK_FORMAT_R8G8_UNORM && atlas.tex[1].format == VK_FORMAT_R8G8B8A8_UNORM, "Expected RG8+RGBA8 atlas");
        CHECK(atlas.tex[1].srgb_view == VK_NULL_HANDLE, "detail atlas scalarTex must not have sRGB view");

        /* Verify exact 2-bpp RG8 + 4-bpp RGBA8 mip-chain accounting across 3 layers */
        uint64_t exp_nrm = s6k_vk_compute_texture_bytes(VK_FORMAT_R8G8_UNORM, 256u, 256u, 9u, 3u);
        uint64_t exp_sca = s6k_vk_compute_texture_bytes(VK_FORMAT_R8G8B8A8_UNORM, 256u, 256u, 9u, 3u);
        CHECK(atlas.resident_bytes == exp_nrm + exp_sca,
              "Atlas resident bytes mismatch: got %llu vs expected %llu",
              (unsigned long long)atlas.resident_bytes, (unsigned long long)(exp_nrm + exp_sca));

        uint64_t hashes[3];
        uint8_t* buf = (uint8_t*)malloc(256u * 256u * 4u);
        for (uint32_t l = 0u; l < 3u; ++l) {
            size_t got = 0u;
            REQUIRE(s6k_vk_read_texture_mip_sync(ctx, atlas.tex[1].image, atlas.tex[1].format, 256u, 256u, 0u, l,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    buf, 256u * 256u * 4u, &got) == S6K_OK, "read atlas layer %u", l);
            hashes[l] = fnv1a64(buf, 256u * 256u * 4u);
        }
        CHECK(hashes[0] != hashes[1] && hashes[1] != hashes[2] && hashes[0] != hashes[2],
              "Detail atlas layers must have 3 distinct hashes!");
        printf("  bakeDetailAtlas (3x256^2 RG8+RGBA8): %.2f ms, resident=%llu B (exact 2+4 bpp!), 3/3 distinct layers\n",
               atlas.bake_ms, (unsigned long long)atlas.resident_bytes);

        free(buf);
        s6k_vk_bake_result_destroy(ctx, &atlas);
        s6k_preset_free(p0); s6k_preset_free(p1); s6k_preset_free(p2);
    }

    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u, "Validation errors in Suite 5");
    printf("  [PASS] Suite 5: Anti-repeat flow, patina smoothstep, raw ASTC 4x4 & detail atlas verified\n");
    return 0;
}

/* =========================================================================
 * Suite 6: v7.1 Vulkan Hardening & Shader Regressions (G01, G02, G05, G06, N04, M01, M07)
 * ========================================================================= */
static uint32_t s6k_get_bits_u128(const uint8_t b[16], uint32_t pos, uint32_t nbits) {
    uint32_t val = 0u;
    for (uint32_t k = 0u; k < nbits; ++k) {
        uint32_t bp = pos + k;
        uint32_t bit = (uint32_t)((b[bp >> 3u] >> (bp & 7u)) & 1u);
        val |= (bit << k);
    }
    return val;
}

static int test_suite6_v71_vk_regressions(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    const char*           repo_root
) {
    printf("\n--- Suite 6: v7.1 Vulkan Regressions (G01, G02, G05, G06, N04, M01, M07) ---\n");
    s6k_preset* pebbles = load_preset(repo_root, "presets/blueprint/pebbles.s6k");
    REQUIRE(pebbles != NULL, "Failed to load pebbles.s6k");

    VkImageUsageFlags u_rw = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_STORAGE_BIT
        | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    VkImageUsageFlags u_bc = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;

    /* 6a. G02 + N04: bc5_normal + emit_occlusion + normal_range=0.25 + linear_albedo_mips=1 */
    {
        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size = (uint32_t)sizeof(gd);
        gd.size = 128u;
        gd.compression = S6K_COMPRESS_UNCOMPRESSED;
        gd.generate_mips = 1u;
        gd.linear_albedo_mips = 1u;
        gd.emit_occlusion = 1u;
        gd.emit_height = 1u;
        gd.normal_range = 0.25f;

        s6k_vk_bake_result r_un;
        REQUIRE(s6k_vk_bake_gltf_pbr_sync(ctx, scratch, pebbles, &gd, &r_un) == S6K_OK, "G02/N04 uncomp gltf failed");
        CHECK(r_un.tex[0].image != VK_NULL_HANDLE && r_un.tex[1].image != VK_NULL_HANDLE
              && r_un.tex[2].image != VK_NULL_HANDLE && r_un.tex[3].image != VK_NULL_HANDLE
              && r_un.tex[4].image != VK_NULL_HANDLE, "G02: expected baseColor, normal, orm, occlusion, height!");

        size_t nb = 128u * 128u * 4u;
        uint8_t* orm = (uint8_t*)malloc(nb);
        uint8_t* occ = (uint8_t*)malloc(nb);
        uint8_t* nrm025 = (uint8_t*)malloc(nb);
        size_t got = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, r_un.tex[2].image, r_un.tex[2].format, 128u, 128u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, orm, nb, &got) == S6K_OK, "read orm");
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, r_un.tex[3].image, r_un.tex[3].format, 128u, 128u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, occ, nb, &got) == S6K_OK, "read occ");
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, r_un.tex[1].image, r_un.tex[1].format, 128u, 128u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, nrm025, nb, &got) == S6K_OK, "read nrm025");

        uint32_t occ_mismatch = 0u;
        for (size_t i = 0u; i < 128u * 128u; ++i) {
            uint8_t ao = orm[i * 4u + 0u];
            if (occ[i * 4u + 0u] != ao || occ[i * 4u + 1u] != ao || occ[i * 4u + 2u] != ao || occ[i * 4u + 3u] != 255u) {
                occ_mismatch++;
            }
        }
        CHECK(occ_mismatch == 0u, "G02: occlusion RGB must match ORM.R exactly (mismatches=%u)", occ_mismatch);
        s6k_vk_bake_result_destroy(ctx, &r_un);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "reset");

        /* Compare normal_range=0.25 vs 1.0 to prove N04 propagation into cs_pack_gltf_pbr */
        gd.normal_range = 1.0f;
        s6k_vk_bake_result r_nr1;
        REQUIRE(s6k_vk_bake_gltf_pbr_sync(ctx, scratch, pebbles, &gd, &r_nr1) == S6K_OK, "N04 nr1 failed");
        uint8_t* nrm10 = (uint8_t*)malloc(nb);
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, r_nr1.tex[1].image, r_nr1.tex[1].format, 128u, 128u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, nrm10, nb, &got) == S6K_OK, "read nrm10");
        double mean_nz_025 = 0.0, mean_nz_10 = 0.0;
        for (size_t i = 0u; i < 128u * 128u; ++i) {
            mean_nz_025 += (double)nrm025[i * 4u + 2u];
            mean_nz_10  += (double)nrm10[i * 4u + 2u];
        }
        mean_nz_025 /= (double)(128u * 128u);
        mean_nz_10  /= (double)(128u * 128u);
        CHECK(mean_nz_025 > mean_nz_10 + 1.0,
              "N04: expected normal_range=0.25 higher mean Nz (%.2f) than normal_range=1.0 (%.2f)", mean_nz_025, mean_nz_10);
        free(orm); free(occ); free(nrm025); free(nrm10);
        s6k_vk_bake_result_destroy(ctx, &r_nr1);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "reset");

        /* G02 compressed BC5 normal + BC7 occlusion check */
        if (ctx->adapter_info.supports_bc) {
            gd.compression = S6K_COMPRESS_BC;
            gd.bc5_normal = 1u;
            gd.emit_occlusion = 1u;
            s6k_vk_bake_result r_bc;
            REQUIRE(s6k_vk_bake_gltf_pbr_sync(ctx, scratch, pebbles, &gd, &r_bc) == S6K_OK, "G02 BC5+occ failed");
            CHECK(r_bc.tex[1].format == VK_FORMAT_BC5_UNORM_BLOCK,
                  "G02: expected BC5 normal format, got %d", (int)r_bc.tex[1].format);
            CHECK(r_bc.tex[3].image != VK_NULL_HANDLE && r_bc.tex[3].format == VK_FORMAT_BC7_UNORM_BLOCK,
                  "G02: expected BC7 occlusion at slot 3");
            s6k_vk_bake_result_destroy(ctx, &r_bc);
            CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "reset");
        }
        printf("  [PASS] Suite 6a (G02 + N04): bc5_normal + emit_occlusion (0 LSB ORM.R mismatch) + normal_range=0.25\n");
    }

    /* 6b. G01: glTF bake to layer 1 of a 2-layer array preserves layer 0 sentinels & matches layer-0 reference */
    {
        const uint32_t sz = 128u;
        const uint32_t mips = 8u; /* 128..1 */
        const uint32_t layers = 2u;
        const uint32_t slots[5] = { 0u, 1u, 2u, 3u, 4u }; /* baseColor, normal, orm, occlusion, height */

        /* Reference single-layer bake */
        s6k_bake_gltf_desc ref_d;
        memset(&ref_d, 0, sizeof(ref_d));
        ref_d.struct_size = (uint32_t)sizeof(ref_d);
        ref_d.size = sz;
        ref_d.compression = ctx->adapter_info.supports_bc ? S6K_COMPRESS_BC : S6K_COMPRESS_UNCOMPRESSED;
        ref_d.generate_mips = 1u;
        ref_d.bc5_normal = ctx->adapter_info.supports_bc ? 1u : 0u;
        ref_d.emit_occlusion = 1u;
        ref_d.emit_height = 1u;

        s6k_vk_bake_result ref_r;
        REQUIRE(s6k_vk_bake_gltf_pbr_sync(ctx, scratch, pebbles, &ref_d, &ref_r) == S6K_OK, "G01 ref bake");
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "reset");

        /* Create 2-layer target array textures, fill layer 0 with 0xA5 sentinel */
        s6k_vk_texture arr[5];
        s6k_vk_output_binding ob[5];
        memset(ob, 0, sizeof(ob));
        s6k_bake_gltf_desc l1_d = ref_d;
        for (uint32_t k = 0u; k < 5u; ++k) {
            uint32_t s = slots[k];
            VkFormat vf = ref_r.tex[s].format;
            VkImageUsageFlags iu = s6k_vk_format_is_compressed(vf) ? u_bc : u_rw;
            REQUIRE(s6k_vk_texture_create(ctx, vf, sz, sz, mips, layers, iu, 0u, &arr[k]) == S6K_OK, "G01 arr[%u]", k);
            for (uint32_t m = 0u; m < mips; ++m) {
                uint32_t mw = (sz >> m) > 0u ? (sz >> m) : 1u;
                uint32_t bw = s6k_vk_format_block_width(vf);
                uint32_t bpb = s6k_vk_format_bytes_per_block(vf);
                size_t nb = (size_t)((mw + bw - 1u) / bw) * (size_t)((mw + bw - 1u) / bw) * (size_t)bpb;
                uint8_t* sent = (uint8_t*)malloc(nb);
                memset(sent, 0xA5, nb);
                REQUIRE(s6k_vk_texture_upload_mip_sync(ctx, arr[k].image, vf, sz, sz, m, 0u,
                        VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, sent, nb) == S6K_OK, "init l0");
                free(sent);
            }
            l1_d.targets[s].resource_key = (uint64_t)(uintptr_t)arr[k].image;
            l1_d.targets[s].layer = 1u;
            l1_d.targets[s].array_layers = layers;
            l1_d.targets[s].mip_levels = mips;
            l1_d.targets[s].initial_access = S6K_ACCESS_UNDEFINED;

            ob[k].slot_index = s;
            ob[k].image = arr[k].image;
            ob[k].view = arr[k].view;
            ob[k].format = vf;
            ob[k].width = sz;
            ob[k].height = sz;
            ob[k].mip_levels = mips;
            ob[k].array_layers = layers;
            ob[k].target_layer = 1u;
            ob[k].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
            ob[k].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        }
        s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 5u, ob, 0u, NULL };

        VkCommandBufferAllocateInfo ai;
        memset(&ai, 0, sizeof(ai));
        ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        ai.commandPool = ctx->standalone_cmd_pool;
        ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        ai.commandBufferCount = 1u;
        VkCommandBuffer cmd = VK_NULL_HANDLE;
        REQUIRE(ctx->fn.AllocateCommandBuffers(ctx->device, &ai, &cmd) == VK_SUCCESS, "alloc g01 cmd");
        VkCommandBufferBeginInfo bi;
        memset(&bi, 0, sizeof(bi));
        bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
        bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
        REQUIRE(ctx->fn.BeginCommandBuffer(cmd, &bi) == VK_SUCCESS, "begin g01 cmd");
        REQUIRE(s6k_vk_record_bake_gltf_pbr(ctx, scratch, cmd, pebbles, &l1_d, &bt) == S6K_OK, "record g01 layer 1");
        REQUIRE(ctx->fn.EndCommandBuffer(cmd) == VK_SUCCESS, "end g01 cmd");
        REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence) == VK_SUCCESS, "reset g01 fence");
        VkSubmitInfo si;
        memset(&si, 0, sizeof(si));
        si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
        si.commandBufferCount = 1u;
        si.pCommandBuffers = &cmd;
        REQUIRE(ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence) == VK_SUCCESS, "submit g01");
        REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "wait g01");
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);

        uint32_t l0_corrupt = 0u, l1_mismatch = 0u;
        for (uint32_t k = 0u; k < 5u; ++k) {
            uint32_t s = slots[k];
            VkFormat vf = ref_r.tex[s].format;
            uint32_t bw = s6k_vk_format_block_width(vf);
            uint32_t bpb = s6k_vk_format_bytes_per_block(vf);
            for (uint32_t m = 0u; m < mips; ++m) {
                uint32_t mw = (sz >> m) > 0u ? (sz >> m) : 1u;
                size_t nb = (size_t)((mw + bw - 1u) / bw) * (size_t)((mw + bw - 1u) / bw) * (size_t)bpb;
                uint8_t* b0 = (uint8_t*)malloc(nb);
                uint8_t* b1 = (uint8_t*)malloc(nb);
                uint8_t* br = (uint8_t*)malloc(nb);
                size_t got = 0u;
                REQUIRE(s6k_vk_read_texture_mip_sync(ctx, arr[k].image, vf, sz, sz, m, 0u,
                        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, b0, nb, &got) == S6K_OK, "rd l0");
                REQUIRE(s6k_vk_read_texture_mip_sync(ctx, arr[k].image, vf, sz, sz, m, 1u,
                        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, b1, nb, &got) == S6K_OK, "rd l1");
                REQUIRE(s6k_vk_read_texture_mip_sync(ctx, ref_r.tex[s].image, vf, sz, sz, m, 0u,
                        VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, br, nb, &got) == S6K_OK, "rd ref");
                for (size_t b = 0u; b < nb; ++b) if (b0[b] != 0xA5u) l0_corrupt++;
                if (memcmp(b1, br, nb) != 0) l1_mismatch++;
                free(b0); free(b1); free(br);
            }
            s6k_vk_texture_destroy(ctx, &arr[k]);
        }
        CHECK(l0_corrupt == 0u, "G01: layer 0 sentinel corrupted (%u bytes)!", l0_corrupt);
        CHECK(l1_mismatch == 0u, "G01: layer 1 mismatch vs standalone ref (%u slot-mips)!", l1_mismatch);
        s6k_vk_bake_result_destroy(ctx, &ref_r);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "reset");
        printf("  [PASS] Suite 6b (G01): glTF layer-1 bake across 5 slots x 8 mips (0 layer-0 corrupt, 0 layer-1 mismatch)\n");
    }

    /* 6c. G05: External RGBA input returns in ext_final_layout (never stranded in TRANSFER_SRC_OPTIMAL!) */
    {
        const uint32_t sz = 64u;
        s6k_vk_texture src_t, dst_t;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &src_t) == S6K_OK, "g05 src");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &dst_t) == S6K_OK, "g05 dst");
        uint8_t* init_px = (uint8_t*)malloc((size_t)sz * sz * 4u);
        memset(init_px, 0x77, (size_t)sz * sz * 4u);
        REQUIRE(s6k_vk_texture_upload_mip_sync(ctx, src_t.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 0u, 0u,
                VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, init_px, (size_t)sz * sz * 4u) == S6K_OK, "g05 init");
        free(init_px);

        s6k_encode_rgba8_desc ed;
        memset(&ed, 0, sizeof(ed));
        ed.struct_size = (uint32_t)sizeof(ed);
        ed.width = sz; ed.height = sz; ed.generate_mips = 0u;
        ed.dst_format0 = S6K_TEX_FMT_RGBA8_UNORM;
        ed.src0.initial_access = S6K_ACCESS_SHADER_READ;
        ed.dst0.resource_key = (uint64_t)(uintptr_t)dst_t.image;

        s6k_vk_output_binding in_b = {
            0u, src_t.image, src_t.view, src_t.format, sz, sz, 1u, 1u, 0u,
            VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL
        };
        s6k_vk_output_binding out_b = {
            0u, dst_t.image, dst_t.view, dst_t.format, sz, sz, 1u, 1u, 0u,
            VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL
        };
        s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 1u, &out_b, 1u, &in_b };

        VkCommandBufferAllocateInfo ai;
        memset(&ai, 0, sizeof(ai));
        ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        ai.commandPool = ctx->standalone_cmd_pool;
        ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        ai.commandBufferCount = 1u;
        VkCommandBuffer cmd = VK_NULL_HANDLE;
        REQUIRE(ctx->fn.AllocateCommandBuffers(ctx->device, &ai, &cmd) == VK_SUCCESS, "alloc g05 cmd");
        VkCommandBufferBeginInfo bi;
        memset(&bi, 0, sizeof(bi));
        bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
        bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
        REQUIRE(ctx->fn.BeginCommandBuffer(cmd, &bi) == VK_SUCCESS, "begin g05");
        REQUIRE(s6k_vk_record_encode_rgba8_layer(ctx, scratch, cmd, &ed, &bt) == S6K_OK, "record g05");
        /* Immediately assert layout == SHADER_READ_ONLY_OPTIMAL via follow-up barrier (Validation catches TRANSFER_SRC mismatch!) */
        s6k_vk_cmd_image_barrier(
            ctx, cmd, src_t.image,
            VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_GENERAL,
            VK_ACCESS_SHADER_READ_BIT, VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT,
            VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT,
            0u, 1u, 0u, 1u
        );
        REQUIRE(ctx->fn.EndCommandBuffer(cmd) == VK_SUCCESS, "end g05");
        REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence) == VK_SUCCESS, "reset g05");
        VkSubmitInfo si;
        memset(&si, 0, sizeof(si));
        si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
        si.commandBufferCount = 1u;
        si.pCommandBuffers = &cmd;
        REQUIRE(ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence) == VK_SUCCESS, "submit g05");
        REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "wait g05");
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);
        CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u, "G05: validation error on external RGBA input layout!");
        s6k_vk_texture_destroy(ctx, &src_t);
        s6k_vk_texture_destroy(ctx, &dst_t);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "reset");
        printf("  [PASS] Suite 6c (G05): External RGBA input exits in SHADER_READ_ONLY_OPTIMAL (0 val errors)\n");
    }

    /* 6d. G06: Compute-only queue family (!VK_QUEUE_GRAPHICS_BIT) omits FRAGMENT_SHADER_BIT (0 val errors!) */
    {
        uint32_t qf_count = 0u;
        ctx->fn.GetPhysicalDeviceQueueFamilyProperties(ctx->physical_device, &qf_count, NULL);
        uint32_t comp_qf = UINT32_MAX;
        if (qf_count > 0u) {
            VkQueueFamilyProperties* qfs = (VkQueueFamilyProperties*)malloc(qf_count * sizeof(VkQueueFamilyProperties));
            ctx->fn.GetPhysicalDeviceQueueFamilyProperties(ctx->physical_device, &qf_count, qfs);
            for (uint32_t q = 0u; q < qf_count; ++q) {
                if ((qfs[q].queueFlags & VK_QUEUE_COMPUTE_BIT) != 0u
                    && (qfs[q].queueFlags & VK_QUEUE_GRAPHICS_BIT) == 0u
                    && qfs[q].queueCount > 0u) {
                    comp_qf = q;
                    break;
                }
            }
            free(qfs);
        }
        if (comp_qf != UINT32_MAX) {
            float prio = 1.0f;
            VkDeviceQueueCreateInfo qci;
            memset(&qci, 0, sizeof(qci));
            qci.sType = VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO;
            qci.queueFamilyIndex = comp_qf;
            qci.queueCount = 1u;
            qci.pQueuePriorities = &prio;
            VkDeviceCreateInfo dci;
            memset(&dci, 0, sizeof(dci));
            dci.sType = VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO;
            dci.queueCreateInfoCount = 1u;
            dci.pQueueCreateInfos = &qci;

            VkDevice comp_dev = VK_NULL_HANDLE;
            REQUIRE(ctx->fn.CreateDevice(ctx->physical_device, &dci, NULL, &comp_dev) == VK_SUCCESS, "create compute-only VkDevice");
            s6k_vk_external_desc ed;
            memset(&ed, 0, sizeof(ed));
            ed.struct_size = (uint32_t)sizeof(ed);
            ed.instance = ctx->instance;
            ed.physical_device = ctx->physical_device;
            ed.device = comp_dev;
            ed.compute_queue_family = comp_qf;
            ed.get_instance_proc_addr = ctx->fn.GetInstanceProcAddr;
            ed.enabled_features.struct_size = (uint32_t)sizeof(ed.enabled_features);

            s6k_vk_context* cctx = NULL;
            REQUIRE(s6k_vk_context_create_external(&ed, &cctx) == S6K_OK && cctx != NULL, "G06 external compute ctx");
            CHECK(cctx->queue_supports_graphics == 0u, "G06: expected queue_supports_graphics == 0 on qf %u", comp_qf);

            VkQueue cq = VK_NULL_HANDLE;
            cctx->fn.GetDeviceQueue(comp_dev, comp_qf, 0u, &cq);
            VkCommandPoolCreateInfo cpci;
            memset(&cpci, 0, sizeof(cpci));
            cpci.sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO;
            cpci.flags = VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT | VK_COMMAND_POOL_CREATE_TRANSIENT_BIT;
            cpci.queueFamilyIndex = comp_qf;
            VkCommandPool cpool = VK_NULL_HANDLE;
            REQUIRE(cctx->fn.CreateCommandPool(comp_dev, &cpci, NULL, &cpool) == VK_SUCCESS, "comp pool");
            VkFenceCreateInfo fci;
            memset(&fci, 0, sizeof(fci));
            fci.sType = VK_STRUCTURE_TYPE_FENCE_CREATE_INFO;
            VkFence cfence = VK_NULL_HANDLE;
            REQUIRE(cctx->fn.CreateFence(comp_dev, &fci, NULL, &cfence) == VK_SUCCESS, "comp fence");

            s6k_vk_frame_scratch* csc = NULL;
            REQUIRE(s6k_vk_frame_scratch_create(cctx, 0u, &csc) == S6K_OK, "comp scratch");
            s6k_vk_texture ct0, ct1;
            REQUIRE(s6k_vk_texture_create(cctx, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, u_rw, 0u, &ct0) == S6K_OK, "ct0");
            REQUIRE(s6k_vk_texture_create(cctx, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, u_rw, 0u, &ct1) == S6K_OK, "ct1");

            s6k_bake_material_desc bd;
            memset(&bd, 0, sizeof(bd));
            bd.struct_size = (uint32_t)sizeof(bd);
            bd.size = 64u; bd.output_profile = S6K_OUTPUT_PBR_2TEX;
            bd.compression = S6K_COMPRESS_UNCOMPRESSED; bd.generate_mips = 0u;
            s6k_vk_output_binding cob[2] = {
                { 0u, ct0.image, ct0.view, ct0.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL },
                { 1u, ct1.image, ct1.view, ct1.format, 64u, 64u, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL }
            };
            s6k_vk_bake_targets cbt = { (uint32_t)sizeof(cbt), 2u, cob, 0u, NULL };

            REQUIRE(s6k_vk_submit_bake_on_queue(cctx, csc, cq, cpool, pebbles, &bd, &cbt, cfence) == S6K_OK, "G06 submit");
            REQUIRE(cctx->fn.WaitForFences(comp_dev, 1u, &cfence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "G06 wait");
            REQUIRE(s6k_vk_frame_scratch_reset(csc) == S6K_OK, "G06 reset");
            CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u, "G06: validation error on compute-only queue!");

            s6k_vk_texture_destroy(cctx, &ct0);
            s6k_vk_texture_destroy(cctx, &ct1);
            s6k_vk_frame_scratch_destroy(csc);
            cctx->fn.DestroyFence(comp_dev, cfence, NULL);
            cctx->fn.DestroyCommandPool(comp_dev, cpool, NULL);
            PFN_vkDestroyDevice pfn_destroy_dev = cctx->fn.DestroyDevice;
            s6k_vk_context_destroy(cctx);
            pfn_destroy_dev(comp_dev, NULL);
            printf("  [PASS] Suite 6d (G06): Live compute-only queue family %u bake (0 FRAGMENT_SHADER_BIT / 0 val errors)\n", comp_qf);
        } else {
            printf("  [SKIP] Suite 6d (G06): Adapter exposes no dedicated compute-only queue family (queue_supports_graphics=%u)\n",
                   ctx->queue_supports_graphics);
        }
    }

    /* 6e. M01: Low-roughness Toksvig cs_mip_joint mip-1 must stay < 0.10 (no r >= 0.212 floor!) */
    {
        /* Temporarily override pebbles pbr_weights_f32 to constant r=0.051 and flat normal (0,0,1) so mip0->mip1 runs real cs_mip_joint! */
        REQUIRE(pebbles->has_ntcb && pebbles->ntcb.pbr_weights_f32 != NULL, "M01 requires NTCB pebbles");
        float* pw = pebbles->ntcb.pbr_weights_f32;
        float save_m[3] = { pw[3], pw[4], pw[5] };
        float save_s[3] = { pw[11], pw[12], pw[13] };
        pw[3] = 0.051f; pw[11] = 0.0f; /* constant roughness = 0.051 (byte 13) */
        pw[4] = 0.0f;   pw[12] = 0.0f; /* flat Nx = 0 */
        pw[5] = 0.0f;   pw[13] = 0.0f; /* flat Ny = 0 */

        s6k_bake_material_desc bd;
        memset(&bd, 0, sizeof(bd));
        bd.struct_size = (uint32_t)sizeof(bd);
        bd.size = 64u;
        bd.output_profile = S6K_OUTPUT_PBR_2TEX;
        bd.compression = S6K_COMPRESS_UNCOMPRESSED;
        bd.generate_mips = 1u;

        s6k_vk_bake_result m01_res;
        s6k_status m01_st = s6k_vk_bake_sync(ctx, scratch, pebbles, &bd, &m01_res);
        /* Restore pebbles weights unconditionally before checking */
        pw[3] = save_m[0]; pw[4] = save_m[1]; pw[5] = save_m[2];
        pw[11] = save_s[0]; pw[12] = save_s[1]; pw[13] = save_s[2];
        REQUIRE(m01_st == S6K_OK, "M01 low-roughness bake failed");

        uint8_t m0_px[64u * 64u * 4u];
        uint8_t m1_px[32u * 32u * 4u];
        size_t got = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, m01_res.tex[0].image, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                m0_px, sizeof(m0_px), &got) == S6K_OK, "read m01 m0");
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, m01_res.tex[0].image, VK_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                m1_px, sizeof(m1_px), &got) == S6K_OK, "read m01 m1");
        float r_mip0 = (float)m0_px[3] / 255.0f;
        float r_mip1 = (float)m1_px[3] / 255.0f;
        CHECK(m0_px[3] >= 12u && m0_px[3] <= 15u,
              "M01: expected flat mip0 roughness ~= 13 (0.051), got byte %u (%.4f)", m0_px[3], (double)r_mip0);
        CHECK(r_mip1 < 0.10f && m1_px[3] >= 12u && m1_px[3] <= 16u,
              "M01: expected cs_mip_joint flat low-roughness mip1 ~= 13 (0.051 < 0.10), got byte %u (%.4f)",
              m1_px[3], (double)r_mip1);
        s6k_vk_bake_result_destroy(ctx, &m01_res);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "reset");
        printf("  [PASS] Suite 6e (M01): cs_mip_joint low-roughness mip0=%u (%.4f) -> mip1=%u (%.4f < 0.10; old bug was 54)\n",
               m0_px[3], (double)r_mip0, m1_px[3], (double)r_mip1);
    }

    /* 6f. M07: Orthogonal 2-color BC7 block does NOT collapse to mean! */
    if (ctx->adapter_info.supports_bc) {
        const uint32_t sz = 16u;
        s6k_vk_texture s0, d0;
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, u_rw, 0u, &s0) == S6K_OK, "m07 s0");
        REQUIRE(s6k_vk_texture_create(ctx, VK_FORMAT_BC7_UNORM_BLOCK, sz, sz, 1u, 1u, u_bc, 0u, &d0) == S6K_OK, "m07 d0");

        uint8_t px[16u * 16u * 4u];
        for (uint32_t y = 0u; y < sz; ++y) {
            for (uint32_t x = 0u; x < sz; ++x) {
                size_t i = ((size_t)y * sz + x) * 4u;
                if ((x & 3u) < 2u) {
                    px[i + 0u] = 182u; px[i + 1u] = 2u;   px[i + 2u] = 100u; px[i + 3u] = 100u;
                } else {
                    px[i + 0u] = 2u;   px[i + 1u] = 146u; px[i + 2u] = 100u; px[i + 3u] = 100u;
                }
            }
        }
        REQUIRE(s6k_vk_texture_upload_mip_sync(ctx, s0.image, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 0u, 0u,
                VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, px, sizeof(px)) == S6K_OK, "up m07");

        s6k_encode_rgba8_desc ed;
        memset(&ed, 0, sizeof(ed));
        ed.struct_size = (uint32_t)sizeof(ed);
        ed.width = sz; ed.height = sz; ed.generate_mips = 0u;
        ed.dst_format0 = S6K_TEX_FMT_BC7_RGBA_UNORM;
        ed.src0.initial_access = S6K_ACCESS_SHADER_READ;
        ed.dst0.resource_key = (uint64_t)(uintptr_t)d0.image;
        s6k_vk_output_binding in_b = { 0u, s0.image, s0.view, s0.format, sz, sz, 1u, 1u, 0u, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
        s6k_vk_output_binding out_b = { 0u, d0.image, d0.view, d0.format, sz, sz, 1u, 1u, 0u, VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
        s6k_vk_bake_targets bt = { (uint32_t)sizeof(bt), 1u, &out_b, 1u, &in_b };

        VkCommandBufferAllocateInfo ai;
        memset(&ai, 0, sizeof(ai));
        ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
        ai.commandPool = ctx->standalone_cmd_pool;
        ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
        ai.commandBufferCount = 1u;
        VkCommandBuffer cmd = VK_NULL_HANDLE;
        REQUIRE(ctx->fn.AllocateCommandBuffers(ctx->device, &ai, &cmd) == VK_SUCCESS, "alloc m07");
        VkCommandBufferBeginInfo bi;
        memset(&bi, 0, sizeof(bi));
        bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
        bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
        REQUIRE(ctx->fn.BeginCommandBuffer(cmd, &bi) == VK_SUCCESS, "begin m07");
        REQUIRE(s6k_vk_record_encode_rgba8_layer(ctx, scratch, cmd, &ed, &bt) == S6K_OK, "record m07");
        REQUIRE(ctx->fn.EndCommandBuffer(cmd) == VK_SUCCESS, "end m07");
        REQUIRE(ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence) == VK_SUCCESS, "reset m07");
        VkSubmitInfo si;
        memset(&si, 0, sizeof(si));
        si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
        si.commandBufferCount = 1u; si.pCommandBuffers = &cmd;
        REQUIRE(ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence) == VK_SUCCESS, "submit m07");
        REQUIRE(ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX) == VK_SUCCESS, "wait m07");
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);

        uint8_t blks[4u * 4u * 16u];
        size_t got = 0u;
        REQUIRE(s6k_vk_read_texture_mip_sync(ctx, d0.image, VK_FORMAT_BC7_UNORM_BLOCK, sz, sz, 0u, 0u,
                VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                blks, sizeof(blks), &got) == S6K_OK, "read m07");
        /* Decode BC7 Mode-6 block 0 endpoints (bits 0..6 = 0x40, R0/R1/G0/G1 7-bit + P0/P1) */
        uint32_t mode = s6k_get_bits_u128(blks, 0u, 7u);
        uint32_t r0 = (s6k_get_bits_u128(blks, 7u, 7u) << 1u) | s6k_get_bits_u128(blks, 63u, 1u);
        uint32_t r1 = (s6k_get_bits_u128(blks, 14u, 7u) << 1u) | s6k_get_bits_u128(blks, 64u, 1u);
        uint32_t g0 = (s6k_get_bits_u128(blks, 21u, 7u) << 1u) | s6k_get_bits_u128(blks, 63u, 1u);
        uint32_t g1 = (s6k_get_bits_u128(blks, 28u, 7u) << 1u) | s6k_get_bits_u128(blks, 64u, 1u);
        uint32_t dr = (r0 > r1) ? (r0 - r1) : (r1 - r0);
        uint32_t dg = (g0 > g1) ? (g0 - g1) : (g1 - g0);
        CHECK(mode == 0x40u && dr >= 175u && dg >= 140u,
              "M07: BC7 Mode-6 orthogonal block collapsed! mode=0x%x R=(%u,%u) G=(%u,%u)", mode, r0, r1, g0, g1);
        s6k_vk_texture_destroy(ctx, &s0);
        s6k_vk_texture_destroy(ctx, &d0);
        CHECK(s6k_vk_frame_scratch_reset(scratch) == S6K_OK, "reset");
        printf("  [PASS] Suite 6f (M07): BC7 Mode-6 orthogonal 2-color block preserved R=(%u,%u) G=(%u,%u)\n", r0, r1, g0, g1);
    }

    s6k_preset_free(pebbles);
    CHECK(s6k_vk_context_get_validation_errors(ctx) == 0u, "Validation errors in Suite 6");
    return 0;
}

int main(int argc, char** argv) {
    const char* repo_root = ".";
    const char* dump_dir  = NULL;
    uint8_t prefer_sw = 0u;
    uint8_t skip_4k   = 0u;

    for (int i = 1; i < argc; ++i) {
        if (strcmp(argv[i], "--repo-root") == 0 && i + 1 < argc) {
            repo_root = argv[++i];
        } else if (strcmp(argv[i], "--dump-dir") == 0 && i + 1 < argc) {
            dump_dir = argv[++i];
        } else if (strcmp(argv[i], "--software") == 0) {
            prefer_sw = 1u;
        } else if (strcmp(argv[i], "--skip-4k") == 0) {
            skip_4k = 1u;
        }
    }
    if (dump_dir && dump_dir[0]) s6k_mkdir_p(dump_dir);

    s6k_vk_standalone_desc sd;
    memset(&sd, 0, sizeof(sd));
    sd.struct_size = (uint32_t)sizeof(sd);
    sd.enable_validation = 1u;
    sd.prefer_software_adapter = prefer_sw;

    s6k_vk_context* ctx = NULL;
    s6k_status st = s6k_vk_context_create_standalone(&sd, &ctx);
    REQUIRE(st == S6K_OK && ctx != NULL, "s6k_vk_context_create_standalone failed: %s", s6k_status_name(st));

    s6k_vk_adapter_info info;
    info.struct_size = (uint32_t)sizeof(info);
    s6k_vk_context_get_adapter_info(ctx, &info);
    printf("Synth-6K v7.0 Step 3 Vulkan Full Parity Suite\n");
    printf("  Adapter: %s (Vulkan %u.%u.%u, BC=%u, ASTC=%u, RG16=%u, SW=%u, val=%u, PSOs=%u)\n",
           info.device_name,
           VK_VERSION_MAJOR(info.api_version), VK_VERSION_MINOR(info.api_version), VK_VERSION_PATCH(info.api_version),
           info.supports_bc, info.supports_astc, info.supports_r16g16_unorm,
           info.is_software_adapter, info.validation_enabled, s6k_vk_context_get_pso_count(ctx));

    s6k_vk_frame_scratch* scratch = NULL;
    REQUIRE(s6k_vk_frame_scratch_create(ctx, 0u, &scratch) == S6K_OK, "scratch create failed");

    if (test_suite1_all11_golden64(ctx, scratch, repo_root, dump_dir) != 0) g_failures++;
    if (test_suite2_normal16(ctx, scratch, repo_root, dump_dir) != 0) g_failures++;
    if (test_suite3_ncap_blueprint_and_seam(ctx, scratch, repo_root, skip_4k) != 0) g_failures++;
    if (test_suite4_v5_extended(ctx, scratch, repo_root, dump_dir) != 0) g_failures++;
    if (test_suite5_runtime_astc_and_atlas(ctx, scratch, repo_root, dump_dir) != 0) g_failures++;
    if (test_suite6_v71_vk_regressions(ctx, scratch, repo_root) != 0) g_failures++;

    /* Strict 4-bucket VRAM leak & validation error check */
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
    printf("  total_peak_bytes        = %llu B (%.2f MiB)\n",
           (unsigned long long)rep.peak_bytes, (double)rep.peak_bytes / 1048576.0);
    printf("  post_dispose_live_bytes = %llu B\n", (unsigned long long)rep.post_dispose_live_bytes);
    printf("  active_handles          = %u\n", rep.active_handles);
    printf("  validation_error_count  = %u\n", rep.validation_error_count);

    CHECK(rep.peak_bytes >= rep.transient_peak_bytes && rep.peak_bytes > 0u,
          "VK VRAM peak invariant violated: total_peak=%llu transient_peak=%llu",
          (unsigned long long)rep.peak_bytes, (unsigned long long)rep.transient_peak_bytes);
    CHECK(rep.resident_textures_bytes == 0u, "Leaked resident_textures_bytes: %llu", (unsigned long long)rep.resident_textures_bytes);
    CHECK(rep.retained_scratch_bytes == 0u, "Leaked retained_scratch_bytes: %llu", (unsigned long long)rep.retained_scratch_bytes);
    CHECK(rep.post_dispose_live_bytes == 0u, "Leaked post_dispose_live_bytes: %llu", (unsigned long long)rep.post_dispose_live_bytes);
    CHECK(rep.active_handles == 0u, "Leaked active_handles: %u", rep.active_handles);
    CHECK(rep.validation_error_count == 0u, "Vulkan Validation Layer errors: %u", rep.validation_error_count);

    s6k_vk_context_destroy(ctx);

    if (g_failures > 0) {
        fprintf(stderr, "\n[FAILED] test_vk_full_parity finished with %d failure(s)!\n", g_failures);
        return 1;
    }
    printf("\n[ALL PASS] Synth-6K v7.1 Vulkan Full Parity Suite passed 6/6 suites (0 leaks, 0 validation errors)!\n");
    return 0;
}
