/*
 * Synth-6K v7.0 Native SDK — Standalone Multi-Backend Compute CLI (native/tools/s6k_bake_native.c)
 *
 * Pure C11 CLI linked against Synth6K::core, Synth6K::planner, and enabled GPU backends
 * (Synth6K::vk and/or Synth6K::dx12).
 *
 * Emits tightly packed raw mip dumps (<slot>_m<mip>.bin) + dump.json manifest directly
 * consumable by tools/compare-native-vs-webgpu.mjs --dump-dir <dir>, plus structured
 * adapter/driver/feature/timing/4-bucket-VRAM JSON via --json-out <path>.
 */

#if !defined(_WIN32)
  #ifndef _POSIX_C_SOURCE
    #define _POSIX_C_SOURCE 200809L
  #endif
#endif

#include "synth6k/synth6k.h"
#include "synth6k/s6k_planner.h"

#if defined(S6K_CLI_HAS_VK) && S6K_CLI_HAS_VK
  #include "synth6k/synth6k_vk.h"
#endif

#if defined(S6K_CLI_HAS_DX12) && S6K_CLI_HAS_DX12
  #include "synth6k/synth6k_dx12.h"
#endif

#include <errno.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
  #ifndef WIN32_LEAN_AND_MEAN
    #define WIN32_LEAN_AND_MEAN
  #endif
  #include <direct.h>
  #include <windows.h>
#else
  #include <sys/stat.h>
  #include <sys/types.h>
  #include <time.h>
#endif

/* =========================================================================
 * Cross-Platform Helpers (Timing, Directory Creation, File I/O, JSON Escape)
 * ========================================================================= */
static double cli_now_ms(void) {
#if defined(_WIN32)
    LARGE_INTEGER freq, ctr;
    QueryPerformanceFrequency(&freq);
    QueryPerformanceCounter(&ctr);
    return (freq.QuadPart > 0) ? ((double)ctr.QuadPart * 1000.0 / (double)freq.QuadPart) : 0.0;
#else
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) return 0.0;
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec * 1e-6;
#endif
}

static int cli_mkdir_one(const char* path) {
#if defined(_WIN32)
    int r = _mkdir(path);
#else
    int r = mkdir(path, 0755);
#endif
    return (r == 0 || errno == EEXIST) ? 1 : 0;
}

static int cli_mkdir_p(const char* dir_path) {
    if (!dir_path || dir_path[0] == '\0') return 0;
    char tmp[1024];
    size_t len = strlen(dir_path);
    if (len >= sizeof(tmp)) return 0;
    memcpy(tmp, dir_path, len + 1u);

    for (size_t i = 1u; i < len; ++i) {
        if (tmp[i] == '/' || tmp[i] == '\\') {
            if (i == 2u && tmp[1] == ':') continue; /* Windows drive root C:\ */
            char saved = tmp[i];
            tmp[i] = '\0';
            if (!cli_mkdir_one(tmp)) return 0;
            tmp[i] = saved;
        }
    }
    return cli_mkdir_one(tmp);
}

static int cli_ensure_parent_dir(const char* file_path) {
    if (!file_path) return 1;
    const char* last_sep = NULL;
    for (const char* p = file_path; *p; ++p) {
        if (*p == '/' || *p == '\\') last_sep = p;
    }
    if (!last_sep || last_sep == file_path) return 1;
    size_t dir_len = (size_t)(last_sep - file_path);
    if (dir_len == 2u && file_path[1] == ':') return 1;
    char dir[1024];
    if (dir_len >= sizeof(dir)) return 0;
    memcpy(dir, file_path, dir_len);
    dir[dir_len] = '\0';
    return cli_mkdir_p(dir);
}

static uint8_t* cli_read_file(const char* path, size_t* out_size) {
    FILE* f = fopen(path, "rb");
    if (!f) return NULL;
    if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return NULL; }
    long sz = ftell(f);
    if (sz <= 0) { fclose(f); return NULL; }
    rewind(f);
    uint8_t* buf = (uint8_t*)malloc((size_t)sz);
    if (!buf) { fclose(f); return NULL; }
    size_t got = fread(buf, 1u, (size_t)sz, f);
    fclose(f);
    if (got != (size_t)sz) { free(buf); return NULL; }
    *out_size = (size_t)sz;
    return buf;
}

static int cli_write_file(const char* path, const void* data, size_t size) {
    FILE* f = fopen(path, "wb");
    if (!f) return 0;
    size_t wrote = (size > 0u) ? fwrite(data, 1u, size, f) : 0u;
    int close_ok = (fclose(f) == 0);
    return (wrote == size && close_ok) ? 1 : 0;
}

static void cli_write_json_str(FILE* f, const char* s) {
    fputc('"', f);
    if (s) {
        for (const unsigned char* p = (const unsigned char*)s; *p; ++p) {
            unsigned char c = *p;
            if (c == '"')       fputs("\\\"", f);
            else if (c == '\\') fputs("\\\\", f);
            else if (c == '\n') fputs("\\n", f);
            else if (c == '\r') fputs("\\r", f);
            else if (c == '\t') fputs("\\t", f);
            else if (c < 0x20u) fprintf(f, "\\u%04x", (unsigned int)c);
            else                fputc((int)c, f);
        }
    }
    fputc('"', f);
}

/* =========================================================================
 * CLI Options & Report Data Structures
 * ========================================================================= */
typedef struct cli_options {
    const char*            backend;       /* "vk" | "dx12" */
    const char*            preset_path;
    const char*            out_dir;
    const char*            json_out;
    const char*            mode_override; /* NULL => auto */
    const char*            adapter_sel;   /* NULL => default or S6K_ADAPTER env */
    uint32_t               size;
    uint32_t               decode_threads;/* 0 = auto, 1..6 (default 2u per Kit 2) */
    s6k_output_profile_t   profile;
    s6k_compression_mode_t compression;
    s6k_detail_alpha_t     detail_alpha;
    s6k_normal_precision_t normal_precision;
    float                  scalar_scale;
    float                  normal_range;
    float                  alpha_cutoff;
    uint8_t                linear_albedo_mips;
    uint8_t                generate_mips;
    uint8_t                gltf_mode;
    uint8_t                bc5_normal;
    uint8_t                bc7_color_alpha;
    uint8_t                emit_occlusion;
    uint8_t                software;
    uint8_t                validate;
    uint8_t                dred;
    uint8_t                gbv;
    uint8_t                vk_sync_val;
} cli_options;

static int cli_parse_u32(const char* s, uint32_t* out) {
    if (!s || !out || s[0] < '0' || s[0] > '9') return 0;
    errno = 0;
    char* end = NULL;
    unsigned long long v = strtoull(s, &end, 10);
    if (errno == ERANGE || !end || *end != '\0' || v > 0xFFFFFFFFULL) return 0;
    *out = (uint32_t)v;
    return 1;
}

static int cli_parse_f32(const char* s, float* out) {
    if (!s || !out || s[0] == '\0' || s[0] == ' ' || s[0] == '\t' || s[0] == '\r' || s[0] == '\n') {
        return 0;
    }
    errno = 0;
    char* end = NULL;
    float v = strtof(s, &end);
    if (errno == ERANGE || !end || *end != '\0' || !isfinite(v)) return 0;
    *out = v;
    return 1;
}

static int cli_is_pow2_u32(uint32_t v) {
    return v != 0u && (v & (v - 1u)) == 0u;
}

static double cli_safe_json_num(double v) {
    return isfinite(v) ? v : 0.0;
}

#define CLI_MAX_MIPS 16u
#define CLI_MAX_TEX  8u

typedef struct cli_mip_record {
    uint32_t mip;
    uint32_t width;
    uint32_t height;
    size_t   bytes;
    char     file_name[64];
} cli_mip_record;

typedef struct cli_tex_record {
    char           slot_name[32];
    char           format_name[32];
    char           color_space[32];
    char           channels[96];
    char           mip_filter_space[32];
    uint8_t        sample_as_srgb;
    uint32_t       width;
    uint32_t       height;
    uint32_t       layer;
    uint32_t       mip_count;
    cli_mip_record mips[CLI_MAX_MIPS];
} cli_tex_record;

typedef struct cli_run_report {
    char           backend[16];
    char           adapter_name[256];
    char           api_version[64];
    char           driver_version[64];
    char           device_type[32];
    uint32_t       vendor_id;
    uint32_t       device_id;
    uint32_t       luid_low;
    int32_t        luid_high;
    uint8_t        has_luid;
    uint8_t        dred_enabled;
    uint8_t        gbv_enabled;
    uint8_t        device_fault_enabled;
    uint8_t        is_software;
    uint8_t        validation_enabled;
    uint8_t        supports_bc;
    uint8_t        supports_astc;
    uint8_t        supports_unorm16;
    uint32_t       pso_count;
    double         decode_ms;
    uint32_t       decode_threads;
    double         bake_ms;
    uint64_t       resident_textures_bytes;
    uint64_t       retained_scratch_bytes;
    uint64_t       transient_peak_bytes;
    uint64_t       total_peak_bytes;
    uint64_t       post_dispose_live_bytes;
    uint32_t       validation_errors;
    uint32_t       corruption_errors;
    uint8_t        has_cutout;
    uint8_t        has_small_mip_scale;
    uint32_t       small_mip_index;
    float          cutout_alpha_cutoff;
    float          small_mip_scale;
    uint8_t        has_meso;
    uint32_t       meso_codec;
    uint32_t       meso_width;
    uint32_t       meso_height;
    float          meso_tile_mm;
    float          meso_normal_range;
    uint32_t       texture_count;
    cli_tex_record textures[CLI_MAX_TEX];
} cli_run_report;

static const char* cli_profile_str(s6k_output_profile_t p) {
    if (p == S6K_OUTPUT_DETAIL_HYBRID)       return "detail-hybrid";
    if (p == S6K_OUTPUT_DETAIL_COMPACT_1TEX) return "detail-compact-1tex";
    return "pbr-2tex";
}

static const char* cli_comp_str(s6k_compression_mode_t c) {
    if (c == S6K_COMPRESS_BC)           return "bc";
    if (c == S6K_COMPRESS_ASTC)         return "astc";
    if (c == S6K_COMPRESS_UNCOMPRESSED) return "uncompressed";
    return "auto";
}

static const char* cli_comparator_fmt_name(s6k_tex_format_t f) {
    switch (f) {
        case S6K_TEX_FMT_RGBA8_UNORM:
        case S6K_TEX_FMT_RGBA8_SRGB:     return "rgba8unorm";
        case S6K_TEX_FMT_RGBA16_FLOAT:   return "rgba16float";
        case S6K_TEX_FMT_RG8_UNORM:      return "rg8unorm";
        case S6K_TEX_FMT_RG16_UNORM:     return "rg16unorm";
        case S6K_TEX_FMT_BC5_RG_UNORM:   return "bc5-rg-unorm";
        case S6K_TEX_FMT_BC7_RGBA_UNORM:
        case S6K_TEX_FMT_BC7_RGBA_SRGB:  return "bc7-rgba-unorm";
        case S6K_TEX_FMT_ASTC_4X4_UNORM:
        case S6K_TEX_FMT_ASTC_4X4_SRGB:  return "astc-4x4-unorm";
        default:                         return s6k_tex_format_name(f);
    }
}

static const char* cli_gltf_slot_name(uint32_t slot) {
    switch (slot) {
        case 0u: return "baseColor";
        case 1u: return "normal";
        case 2u: return "orm";
        case 3u: return "occlusion";
        case 4u: return "height";
        case 5u: return "thickness";
        case 6u: return "emissive";
        case 7u: return "anisotropy";
        default: return "tex0";
    }
}

static void cli_fill_tex_semantics(
    const cli_options* opts,
    uint32_t           slot,
    s6k_tex_format_t   pfmt,
    cli_tex_record*    tr
) {
    const char* cs  = "linear";
    const char* ch  = "linear_rgba";
    const char* mfs = "linear";
    uint8_t srgb    = 0u;
    const int is_rg = (pfmt == S6K_TEX_FMT_RG8_UNORM ||
                       pfmt == S6K_TEX_FMT_RG16_UNORM ||
                       pfmt == S6K_TEX_FMT_BC5_RG_UNORM);

    if (opts->gltf_mode) {
        switch (slot) {
            case 0u:
                cs   = "srgb-rgb-linear-a";
                ch   = "albedo_srgb.rgb, opacity_linear.a";
                mfs  = opts->linear_albedo_mips ? "linear-direct" : "srgb-linearized";
                srgb = 1u;
                break;
            case 1u:
                ch = is_rg ? "normal_xy_linear.rg" : "normal_xyz_linear.rgb";
                break;
            case 2u:
                ch = "occlusion_linear.r, roughness_linear.g, metallic_linear.b";
                break;
            case 3u:
                ch = "occlusion_linear.r";
                break;
            case 4u:
                ch = "height_linear.r";
                break;
            case 5u:
                ch = "thickness_linear.g";
                break;
            case 6u:
                cs   = "srgb-rgb-linear-a";
                ch   = "emissive_srgb.rgb, pad.a";
                mfs  = "srgb-linearized";
                srgb = 1u;
                break;
            case 7u:
                ch = "aniso_dir_linear.rg, aniso_strength_linear.b";
                break;
            default:
                break;
        }
    } else if (opts->profile == S6K_OUTPUT_DETAIL_HYBRID) {
        if (slot == 0u) {
            ch = "normal_xy_linear.rg";
        } else {
            ch  = "roughness_linear.r, ao_linear.g, height_linear.b, micro_luma_linear.a";
            mfs = opts->linear_albedo_mips ? "linear-direct" : "srgb-linearized";
        }
    } else if (opts->profile == S6K_OUTPUT_DETAIL_COMPACT_1TEX) {
        ch = (opts->detail_alpha == S6K_DETAIL_ALPHA_AO)
            ? "normal_xy_linear.rg, roughness_linear.b, ao_linear.a"
            : "normal_xy_linear.rg, roughness_linear.b, height_linear.a";
    } else {
        if (slot == 0u) {
            cs   = "srgb-rgb-linear-a";
            ch   = "albedo_srgb.rgb, roughness_linear.a";
            mfs  = opts->linear_albedo_mips ? "linear-direct" : "srgb-linearized";
            srgb = 1u;
        } else {
            ch = is_rg
                ? "normal_xy_linear.rg"
                : "normal_xy_linear.rg, ao_linear.b, height_linear.a";
        }
    }

    snprintf(tr->color_space, sizeof(tr->color_space), "%s", cs);
    snprintf(tr->channels, sizeof(tr->channels), "%s", ch);
    snprintf(tr->mip_filter_space, sizeof(tr->mip_filter_space), "%s", mfs);
    tr->sample_as_srgb = srgb;
}

static int cli_preset_has_opacity(const s6k_preset* preset, float* out_cutoff) {
    if (!preset) return 0;
    uint8_t cm = 0u;
    float co = 0.5f;
    if (preset->has_ntcb) {
        cm = preset->ntcb.channel_mask;
        if (preset->ntcb.alpha_cutoff > 0.0f) co = preset->ntcb.alpha_cutoff;
    } else if (preset->has_ncap) {
        cm = preset->ncap.channel_mask;
        if (preset->ncap.alpha_cutoff > 0.0f) co = preset->ncap.alpha_cutoff;
    }
    if (out_cutoff) *out_cutoff = co;
    return (cm & S6K_CHANNEL_OPACITY) != 0u ? 1 : 0;
}

static int cli_write_report_json(
    const char*           path,
    const cli_options*    opts,
    const cli_run_report* rep
) {
    if (!cli_ensure_parent_dir(path)) return 0;
    FILE* f = fopen(path, "wb");
    if (!f) return 0;

    const char* mode_str = opts->mode_override
        ? opts->mode_override
        : (rep->is_software ? "hw-vs-sw" : "same-device");

    fputs("{\n", f);
    fputs("  \"schemaVersion\": \"1.0.0\",\n", f);
    fputs("  \"backend\": ", f); cli_write_json_str(f, rep->backend); fputs(",\n", f);
    fputs("  \"deviceName\": ", f); cli_write_json_str(f, rep->adapter_name); fputs(",\n", f);
    fputs("  \"mode\": ", f); cli_write_json_str(f, mode_str); fputs(",\n", f);
    fputs("  \"preset\": ", f); cli_write_json_str(f, opts->preset_path); fputs(",\n", f);
    fputs("  \"bakeType\": ", f); cli_write_json_str(f, opts->gltf_mode ? "bakeGltfPbr" : "bakeMaterial"); fputs(",\n", f);

    fputs("  \"adapter\": {\n", f);
    fputs("    \"name\": ", f); cli_write_json_str(f, rep->adapter_name); fputs(",\n", f);
    fputs("    \"apiVersion\": ", f); cli_write_json_str(f, rep->api_version); fputs(",\n", f);
    fputs("    \"driver\": ", f); cli_write_json_str(f, rep->driver_version); fputs(",\n", f);
    fputs("    \"driverVersion\": ", f); cli_write_json_str(f, rep->driver_version); fputs(",\n", f);
    fprintf(f, "    \"vendorId\": %u,\n", rep->vendor_id);
    fprintf(f, "    \"vendorIdHex\": \"0x%04x\",\n", rep->vendor_id);
    fprintf(f, "    \"deviceId\": %u,\n", rep->device_id);
    fprintf(f, "    \"deviceIdHex\": \"0x%04x\",\n", rep->device_id);
    if (rep->has_luid) {
        fprintf(f, "    \"luid\": \"%08x:%08x\",\n",
            (unsigned int)(uint32_t)rep->luid_high, (unsigned int)rep->luid_low);
        fprintf(f, "    \"dredEnabled\": %s,\n", rep->dred_enabled ? "true" : "false");
        fprintf(f, "    \"gbvEnabled\": %s,\n", rep->gbv_enabled ? "true" : "false");
    }
    if (rep->device_type[0] != '\0') {
        fputs("    \"deviceType\": ", f); cli_write_json_str(f, rep->device_type); fputs(",\n", f);
        fprintf(f, "    \"deviceFaultEnabled\": %s,\n", rep->device_fault_enabled ? "true" : "false");
    }
    fprintf(f, "    \"isSoftware\": %s,\n", rep->is_software ? "true" : "false");
    fprintf(f, "    \"validationEnabled\": %s,\n", rep->validation_enabled ? "true" : "false");
    fprintf(f, "    \"psoCount\": %u,\n", rep->pso_count);
    fputs("    \"features\": {\n", f);
    fprintf(f, "      \"supportsBC\": %s,\n", rep->supports_bc ? "true" : "false");
    fprintf(f, "      \"supportsASTC\": %s,\n", rep->supports_astc ? "true" : "false");
    fprintf(f, "      \"supportsUnorm16\": %s\n", rep->supports_unorm16 ? "true" : "false");
    fputs("    }\n", f);
    fputs("  },\n", f);

    fputs("  \"enabledFeatures\": {\n", f);
    fprintf(f, "    \"supportsBC\": %s,\n", rep->supports_bc ? "true" : "false");
    fprintf(f, "    \"supportsASTC\": %s,\n", rep->supports_astc ? "true" : "false");
    fprintf(f, "    \"supportsUnorm16\": %s\n", rep->supports_unorm16 ? "true" : "false");
    fputs("  },\n", f);

    fprintf(f, "  \"validationErrors\": %u,\n", rep->validation_errors + rep->corruption_errors);
    fprintf(f, "  \"decodeMs\": %.3f,\n", cli_safe_json_num(rep->decode_ms));
    fprintf(f, "  \"decodeThreads\": %u,\n", rep->decode_threads);
    fprintf(f, "  \"bakeMs\": %.3f,\n", cli_safe_json_num(rep->bake_ms));

    fputs("  \"vram\": {\n", f);
    fprintf(f, "    \"residentTexturesBytes\": %llu,\n", (unsigned long long)rep->resident_textures_bytes);
    fprintf(f, "    \"retainedScratchBytes\": %llu,\n", (unsigned long long)rep->retained_scratch_bytes);
    fprintf(f, "    \"transientPeakBytes\": %llu,\n", (unsigned long long)rep->transient_peak_bytes);
    fprintf(f, "    \"totalPeakBytes\": %llu,\n", (unsigned long long)rep->total_peak_bytes);
    fprintf(f, "    \"postDisposeLiveBytes\": %llu,\n", (unsigned long long)rep->post_dispose_live_bytes);
    fprintf(f, "    \"validationErrors\": %u,\n", rep->validation_errors);
    fprintf(f, "    \"corruptionErrors\": %u\n", rep->corruption_errors);
    fputs("  },\n", f);

    fputs("  \"options\": {\n", f);
    fprintf(f, "    \"size\": %u,\n", opts->size);
    fputs("    \"outputProfile\": ", f); cli_write_json_str(f, cli_profile_str(opts->profile)); fputs(",\n", f);
    fputs("    \"compression\": ", f); cli_write_json_str(f, cli_comp_str(opts->compression)); fputs(",\n", f);
    if (opts->gltf_mode) {
        const char* gfmt = "auto";
        if (opts->compression == S6K_COMPRESS_UNCOMPRESSED) gfmt = "rgba8";
        else if (opts->compression == S6K_COMPRESS_BC)      gfmt = "bc7";
        else if (opts->compression == S6K_COMPRESS_ASTC)    gfmt = "astc";
        fputs("    \"format\": ", f); cli_write_json_str(f, gfmt); fputs(",\n", f);
    }
    fputs("    \"detailAlpha\": ", f); cli_write_json_str(f, opts->detail_alpha == S6K_DETAIL_ALPHA_AO ? "ao" : "height"); fputs(",\n", f);
    fprintf(f, "    \"scalarScale\": %.6g,\n", cli_safe_json_num((double)opts->scalar_scale));
    fputs("    \"normalPrecision\": ", f); cli_write_json_str(f, opts->normal_precision == S6K_NORMAL_PREC_16BIT ? "16bit" : "8bit"); fputs(",\n", f);
    fprintf(f, "    \"normalRange\": %.6g,\n", cli_safe_json_num((double)opts->normal_range));
    if (opts->alpha_cutoff > 0.0f) {
        fprintf(f, "    \"alphaCutoff\": %.6g,\n", cli_safe_json_num((double)opts->alpha_cutoff));
    }
    if (opts->bc5_normal) {
        fputs("    \"bc5Normal\": true,\n", f);
    }
    if (opts->bc7_color_alpha) {
        fputs("    \"bc7ColorAlpha\": true,\n", f);
    }
    if (opts->emit_occlusion) {
        fputs("    \"emitOcclusion\": true,\n", f);
    }
    fprintf(f, "    \"linearAlbedoMips\": %s,\n", opts->linear_albedo_mips ? "true" : "false");
    fprintf(f, "    \"generateMips\": %s\n", opts->generate_mips ? "true" : "false");
    fputs("  },\n", f);

    if (rep->has_meso) {
        fputs("  \"meso\": {\n", f);
        fprintf(f, "    \"width\": %u,\n", rep->meso_width);
        fprintf(f, "    \"height\": %u,\n", rep->meso_height);
        fprintf(f, "    \"mesoTileMm\": %.6g,\n", cli_safe_json_num((double)rep->meso_tile_mm));
        fprintf(f, "    \"mesoNormalRange\": %.6g,\n", cli_safe_json_num((double)rep->meso_normal_range));
        fprintf(f, "    \"payloadCodec\": %u\n", (unsigned int)rep->meso_codec);
        fputs("  },\n", f);
    }

    if (rep->has_cutout) {
        fputs("  \"cutout\": {\n", f);
        fprintf(f, "    \"alphaCutoff\": %.6g", cli_safe_json_num((double)rep->cutout_alpha_cutoff));
        if (rep->has_small_mip_scale) {
            fprintf(f, ",\n    \"smallMipAlphaScales\": { \"%u\": %.6g }\n",
                rep->small_mip_index, cli_safe_json_num((double)rep->small_mip_scale));
        } else {
            fputs("\n", f);
        }
        fputs("  },\n", f);
    }

    fputs("  \"textures\": [\n", f);
    for (uint32_t ti = 0u; ti < rep->texture_count; ++ti) {
        const cli_tex_record* t = &rep->textures[ti];
        fputs("    {\n", f);
        fputs("      \"slot\": ", f); cli_write_json_str(f, t->slot_name); fputs(",\n", f);
        fputs("      \"format\": ", f); cli_write_json_str(f, t->format_name); fputs(",\n", f);
        fputs("      \"colorSpace\": ", f); cli_write_json_str(f, t->color_space); fputs(",\n", f);
        fprintf(f, "      \"sampleAsSrgb\": %s,\n", t->sample_as_srgb ? "true" : "false");
        fputs("      \"channels\": ", f); cli_write_json_str(f, t->channels); fputs(",\n", f);
        fputs("      \"mipFilterSpace\": ", f); cli_write_json_str(f, t->mip_filter_space); fputs(",\n", f);
        fprintf(f, "      \"width\": %u,\n", t->width);
        fprintf(f, "      \"height\": %u,\n", t->height);
        fprintf(f, "      \"layer\": %u,\n", t->layer);
        fputs("      \"mips\": [\n", f);
        for (uint32_t mi = 0u; mi < t->mip_count; ++mi) {
            const cli_mip_record* m = &t->mips[mi];
            fprintf(f, "        { \"mip\": %u, \"width\": %u, \"height\": %u, \"bytes\": %zu, \"file\": ",
                m->mip, m->width, m->height, m->bytes);
            cli_write_json_str(f, m->file_name);
            fprintf(f, " }%s\n", (mi + 1u < t->mip_count) ? "," : "");
        }
        fputs("      ]\n", f);
        fprintf(f, "    }%s\n", (ti + 1u < rep->texture_count) ? "," : "");
    }
    fputs("  ]\n", f);
    fputs("}\n", f);

    return fclose(f) == 0 ? 1 : 0;
}

/* =========================================================================
 * Vulkan Backend Runner
 * ========================================================================= */
#if defined(S6K_CLI_HAS_VK) && S6K_CLI_HAS_VK
static s6k_tex_format_t cli_plan_fmt_from_vk(VkFormat vf) {
    switch (vf) {
        case VK_FORMAT_R8G8B8A8_UNORM:       return S6K_TEX_FMT_RGBA8_UNORM;
        case VK_FORMAT_R8G8B8A8_SRGB:        return S6K_TEX_FMT_RGBA8_SRGB;
        case VK_FORMAT_R16G16B16A16_SFLOAT:  return S6K_TEX_FMT_RGBA16_FLOAT;
        case VK_FORMAT_R8G8_UNORM:           return S6K_TEX_FMT_RG8_UNORM;
        case VK_FORMAT_R16G16_UNORM:         return S6K_TEX_FMT_RG16_UNORM;
        case VK_FORMAT_BC5_UNORM_BLOCK:      return S6K_TEX_FMT_BC5_RG_UNORM;
        case VK_FORMAT_BC7_UNORM_BLOCK:      return S6K_TEX_FMT_BC7_RGBA_UNORM;
        case VK_FORMAT_BC7_SRGB_BLOCK:       return S6K_TEX_FMT_BC7_RGBA_SRGB;
        case VK_FORMAT_ASTC_4x4_UNORM_BLOCK: return S6K_TEX_FMT_ASTC_4X4_UNORM;
        case VK_FORMAT_ASTC_4x4_SRGB_BLOCK:  return S6K_TEX_FMT_ASTC_4X4_SRGB;
        default:                             return S6K_TEX_FMT_RGBA8_UNORM;
    }
}

static int cli_run_vk(const cli_options* opts, const s6k_preset* preset, cli_run_report* rep) {
    snprintf(rep->backend, sizeof(rep->backend), "vk");

    const char* env_sw = getenv("S6K_VK_PREFER_SOFTWARE");
    uint8_t prefer_sw = (opts->software || (env_sw && strcmp(env_sw, "1") == 0)) ? 1u : 0u;

    s6k_vk_standalone_desc sdesc;
    memset(&sdesc, 0, sizeof(sdesc));
    sdesc.struct_size             = (uint32_t)sizeof(sdesc);
    sdesc.enable_validation       = opts->validate;
    sdesc.prefer_software_adapter = prefer_sw;
    sdesc.adapter_selector        = opts->adapter_sel;
    sdesc.enable_sync_validation  = opts->vk_sync_val;
    sdesc.enable_device_fault     = (opts->dred || opts->validate) ? 1u : 0u;

    s6k_vk_context* ctx = NULL;
    s6k_status st = s6k_vk_context_create_standalone(&sdesc, &ctx);
    if (st != S6K_OK || !ctx) {
        fprintf(stderr, "[s6k-bake-native] s6k_vk_context_create_standalone failed: %s\n", s6k_status_name(st));
        return 1;
    }

    s6k_vk_adapter_info ainfo;
    memset(&ainfo, 0, sizeof(ainfo));
    ainfo.struct_size = (uint32_t)sizeof(ainfo);
    s6k_vk_context_get_adapter_info(ctx, &ainfo);

    snprintf(rep->adapter_name, sizeof(rep->adapter_name), "%s", ainfo.device_name);
    snprintf(rep->api_version, sizeof(rep->api_version), "%u.%u.%u",
        VK_API_VERSION_MAJOR(ainfo.api_version),
        VK_API_VERSION_MINOR(ainfo.api_version),
        VK_API_VERSION_PATCH(ainfo.api_version));
    snprintf(rep->driver_version, sizeof(rep->driver_version), "0x%08x", ainfo.driver_version);
    rep->vendor_id            = ainfo.vendor_id;
    rep->device_id            = ainfo.device_id;
    rep->device_fault_enabled = s6k_vk_context_is_device_fault_enabled(ctx);
    {
        const char* dt = "other";
        if (ainfo.device_type == (uint32_t)VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU)        dt = "discrete";
        else if (ainfo.device_type == (uint32_t)VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU) dt = "integrated";
        else if (ainfo.device_type == (uint32_t)VK_PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU)    dt = "virtual";
        else if (ainfo.device_type == (uint32_t)VK_PHYSICAL_DEVICE_TYPE_CPU)            dt = "cpu";
        snprintf(rep->device_type, sizeof(rep->device_type), "%s", dt);
    }
    rep->is_software        = ainfo.is_software_adapter;
    rep->validation_enabled = ainfo.validation_enabled;
    rep->supports_bc        = ainfo.supports_bc;
    rep->supports_astc      = ainfo.supports_astc;
    rep->supports_unorm16   = ainfo.supports_r16g16_unorm;
    rep->pso_count          = s6k_vk_context_get_pso_count(ctx);

    s6k_vk_frame_scratch* scratch = NULL;
    st = s6k_vk_frame_scratch_create(ctx, 0u, &scratch);
    if (st != S6K_OK || !scratch) {
        fprintf(stderr, "[s6k-bake-native] s6k_vk_frame_scratch_create failed: %s\n", s6k_status_name(st));
        s6k_vk_context_destroy(ctx);
        return 1;
    }

    s6k_vk_bake_result bres;
    memset(&bres, 0, sizeof(bres));
    bres.struct_size = (uint32_t)sizeof(bres);

    if (opts->gltf_mode) {
        s6k_bake_gltf_desc gd;
        memset(&gd, 0, sizeof(gd));
        gd.struct_size           = (uint32_t)sizeof(gd);
        gd.size                  = opts->size;
        gd.compression           = opts->compression;
        gd.generate_mips         = opts->generate_mips;
        gd.linear_albedo_mips    = opts->linear_albedo_mips;
        gd.bc5_normal            = opts->bc5_normal;
        gd.emit_occlusion        = opts->emit_occlusion;
        gd.supports_bc           = ainfo.supports_bc;
        gd.supports_astc         = ainfo.supports_astc;
        gd.emit_height           = 1u;
        gd.emit_thickness        = 1u;
        gd.emit_emissive         = 1u;
        gd.emit_aniso            = 1u;
        gd.bc7_color_alpha       = opts->bc7_color_alpha;
        gd.normal_range          = opts->normal_range;
        gd.alpha_cutoff_override = opts->alpha_cutoff;
        st = s6k_vk_bake_gltf_sync(ctx, scratch, preset, &gd, &bres);
    } else {
        s6k_bake_material_desc md;
        memset(&md, 0, sizeof(md));
        md.struct_size        = (uint32_t)sizeof(md);
        md.size               = opts->size;
        md.output_profile     = opts->profile;
        md.compression        = opts->compression;
        md.detail_alpha       = opts->detail_alpha;
        md.normal_precision   = opts->normal_precision;
        md.generate_mips      = opts->generate_mips;
        md.linear_albedo_mips = opts->linear_albedo_mips;
        md.bc5_normal         = opts->bc5_normal;
        md.supports_bc        = ainfo.supports_bc;
        md.supports_astc      = ainfo.supports_astc;
        md.supports_unorm16   = ainfo.supports_r16g16_unorm;
        md.bc7_color_alpha    = opts->bc7_color_alpha;
        md.normal_range       = opts->normal_range;
        md.scalar_scale       = opts->scalar_scale;
        st = s6k_vk_bake_sync(ctx, scratch, preset, &md, &bres);
    }

    if (st != S6K_OK) {
        char fault_buf[1024];
        fault_buf[0] = '\0';
        (void)s6k_vk_context_get_last_fault_info(ctx, fault_buf, sizeof(fault_buf));
        fprintf(stderr, "[s6k-bake-native] Vulkan bake failed: %s%s%s\n",
            s6k_status_name(st),
            fault_buf[0] ? " | " : "",
            fault_buf);
        s6k_vk_frame_scratch_destroy(scratch);
        s6k_vk_context_destroy(ctx);
        return 1;
    }

    rep->bake_ms = bres.bake_ms;

    /* Snapshot live VRAM while outputs are resident */
    s6k_vk_memory_report mem_mid;
    memset(&mem_mid, 0, sizeof(mem_mid));
    mem_mid.struct_size = (uint32_t)sizeof(mem_mid);
    s6k_vk_context_get_memory_report(ctx, &mem_mid);
    rep->resident_textures_bytes = mem_mid.resident_textures_bytes;
    rep->retained_scratch_bytes  = mem_mid.retained_scratch_bytes;

    int io_ok = 1;
    if (opts->out_dir) {
        if (!cli_mkdir_p(opts->out_dir)) {
            fprintf(stderr, "[s6k-bake-native] Failed to create out-dir: %s\n", opts->out_dir);
            io_ok = 0;
        }
    }

    for (uint32_t slot = 0u; slot < S6K_PLAN_GLTF_MAX_OUTS && io_ok; ++slot) {
        const s6k_vk_texture* t = &bres.tex[slot];
        if (t->image == VK_NULL_HANDLE) continue;
        if (rep->texture_count >= CLI_MAX_TEX) break;

        cli_tex_record* tr = &rep->textures[rep->texture_count++];
        memset(tr, 0, sizeof(*tr));
        if (opts->gltf_mode) {
            snprintf(tr->slot_name, sizeof(tr->slot_name), "%s", cli_gltf_slot_name(slot));
        } else {
            snprintf(tr->slot_name, sizeof(tr->slot_name), "tex%u", slot);
        }
        s6k_tex_format_t pfmt = cli_plan_fmt_from_vk(t->format);
        snprintf(tr->format_name, sizeof(tr->format_name), "%s", cli_comparator_fmt_name(pfmt));
        cli_fill_tex_semantics(opts, slot, pfmt, tr);
        tr->width     = t->width;
        tr->height    = t->height;
        tr->layer     = 0u;
        tr->mip_count = (t->mip_levels <= CLI_MAX_MIPS) ? t->mip_levels : CLI_MAX_MIPS;

        for (uint32_t m = 0u; m < tr->mip_count; ++m) {
            uint32_t mw = (t->width >> m) > 0u ? (t->width >> m) : 1u;
            uint32_t mh = (t->height >> m) > 0u ? (t->height >> m) : 1u;
            s6k_copy_layout_t lay;
            s6k_compute_copy_layout(pfmt, mw, mh, 1u, &lay);
            size_t tight_sz = (size_t)lay.tight_row_bytes * (size_t)lay.rows;

            cli_mip_record* mr = &tr->mips[m];
            mr->mip    = m;
            mr->width  = mw;
            mr->height = mh;
            mr->bytes  = tight_sz;
            snprintf(mr->file_name, sizeof(mr->file_name), "%s_m%u.bin", tr->slot_name, m);

            if (opts->out_dir) {
                uint8_t* buf = (uint8_t*)malloc(tight_sz > 0u ? tight_sz : 1u);
                if (!buf) { io_ok = 0; break; }
                size_t written = 0u;
                s6k_status rst = s6k_vk_read_texture_mip_sync(
                    ctx, t->image, t->format, t->width, t->height, m, 0u,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                    buf, tight_sz, &written);
                if (rst != S6K_OK || written != tight_sz) {
                    fprintf(stderr, "[s6k-bake-native] VK readback failed (%s m%u): %s\n",
                        tr->slot_name, m, s6k_status_name(rst));
                    free(buf);
                    io_ok = 0;
                    break;
                }
                char fpath[1024];
                snprintf(fpath, sizeof(fpath), "%s/%s", opts->out_dir, mr->file_name);
                if (!cli_write_file(fpath, buf, written)) {
                    fprintf(stderr, "[s6k-bake-native] Failed writing %s\n", fpath);
                    free(buf);
                    io_ok = 0;
                    break;
                }
                free(buf);
            }
        }
    }

    if (opts->gltf_mode) {
        float default_co = 0.5f;
        if (cli_preset_has_opacity(preset, &default_co)) {
            rep->has_cutout = 1u;
            rep->cutout_alpha_cutoff = (opts->alpha_cutoff > 0.0f) ? opts->alpha_cutoff : default_co;
            if (opts->generate_mips && rep->texture_count > 0u && rep->textures[0].mip_count > 0u) {
                float sc[4] = { 0.0f, 0.0f, 0.0f, 0.0f };
                if (s6k_vk_read_last_alpha_scale_sync(ctx, scratch, sc) == S6K_OK) {
                    rep->has_small_mip_scale = 1u;
                    rep->small_mip_index = rep->textures[0].mip_count - 1u;
                    rep->small_mip_scale = sc[0];
                }
            }
        }
    }

    s6k_vk_bake_result_destroy(ctx, &bres);
    s6k_vk_frame_scratch_destroy(scratch);

    s6k_vk_memory_report mem_end;
    memset(&mem_end, 0, sizeof(mem_end));
    mem_end.struct_size = (uint32_t)sizeof(mem_end);
    s6k_vk_context_get_memory_report(ctx, &mem_end);
    rep->transient_peak_bytes    = mem_end.transient_peak_bytes;
    rep->total_peak_bytes        = mem_end.peak_bytes;
    rep->post_dispose_live_bytes = mem_end.post_dispose_live_bytes;
    rep->validation_errors       = s6k_vk_context_get_validation_errors(ctx);
    rep->corruption_errors       = 0u;

    s6k_vk_context_destroy(ctx);

    if (!io_ok) return 1;
    if (rep->validation_errors != 0u || rep->post_dispose_live_bytes != 0u) {
        fprintf(stderr, "[s6k-bake-native] Vulkan post-check failed: validation_errors=%u, post_dispose_live_bytes=%llu\n",
            rep->validation_errors, (unsigned long long)rep->post_dispose_live_bytes);
        return 1;
    }
    return 0;
}
#endif

/* =========================================================================
 * DirectX 12 Backend Runner
 * ========================================================================= */
#if defined(S6K_CLI_HAS_DX12) && S6K_CLI_HAS_DX12
static s6k_tex_format_t cli_plan_fmt_from_dxgi(DXGI_FORMAT df) {
    switch (df) {
        case DXGI_FORMAT_R8G8B8A8_UNORM:
        case DXGI_FORMAT_R8G8B8A8_TYPELESS:   return S6K_TEX_FMT_RGBA8_UNORM;
        case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB: return S6K_TEX_FMT_RGBA8_SRGB;
        case DXGI_FORMAT_R16G16B16A16_FLOAT:  return S6K_TEX_FMT_RGBA16_FLOAT;
        case DXGI_FORMAT_R8G8_UNORM:          return S6K_TEX_FMT_RG8_UNORM;
        case DXGI_FORMAT_R16G16_UNORM:        return S6K_TEX_FMT_RG16_UNORM;
        case DXGI_FORMAT_BC5_UNORM:           return S6K_TEX_FMT_BC5_RG_UNORM;
        case DXGI_FORMAT_BC7_UNORM:
        case DXGI_FORMAT_BC7_TYPELESS:        return S6K_TEX_FMT_BC7_RGBA_UNORM;
        case DXGI_FORMAT_BC7_UNORM_SRGB:      return S6K_TEX_FMT_BC7_RGBA_SRGB;
        default:                              return S6K_TEX_FMT_RGBA8_UNORM;
    }
}

static int cli_run_dx12(const cli_options* opts, const s6k_preset* preset, cli_run_report* rep) {
    snprintf(rep->backend, sizeof(rep->backend), "dx12");

    s6k_dx12_context_desc cdesc;
    memset(&cdesc, 0, sizeof(cdesc));
    cdesc.struct_size          = (uint32_t)sizeof(cdesc);
    cdesc.enable_debug_layer   = (opts->validate || opts->gbv) ? 1u : 0u;
    cdesc.gpu_based_validation = opts->gbv ? 1u : 0u;
    cdesc.prefer_warp          = opts->software ? 1u : 0u;
    cdesc.enable_dred          = (opts->dred || opts->validate || opts->gbv) ? 1u : 0u;
    cdesc.adapter_selector     = opts->adapter_sel;

    s6k_dx12_context* ctx = NULL;
    s6k_status st = s6k_dx12_context_create(&cdesc, &ctx);
    if (st != S6K_OK || !ctx) {
        fprintf(stderr, "[s6k-bake-native] s6k_dx12_context_create failed: %s\n", s6k_status_name(st));
        return 1;
    }

    s6k_dx12_caps caps;
    memset(&caps, 0, sizeof(caps));
    caps.struct_size = (uint32_t)sizeof(caps);
    s6k_dx12_context_get_caps(ctx, &caps);

    s6k_dx12_adapter_identity aid;
    memset(&aid, 0, sizeof(aid));
    aid.struct_size = (uint32_t)sizeof(aid);
    (void)s6k_dx12_context_get_adapter_identity(ctx, &aid);

    snprintf(rep->adapter_name, sizeof(rep->adapter_name), "%s", caps.adapter_name);
    snprintf(rep->api_version, sizeof(rep->api_version), "D3D12 SM 6.0");
    snprintf(rep->driver_version, sizeof(rep->driver_version), "%s",
        aid.driver_version[0] ? aid.driver_version : (caps.is_warp ? "WARP" : "WDDM"));
    rep->vendor_id          = aid.vendor_id;
    rep->device_id          = aid.device_id;
    rep->luid_low           = aid.luid_low;
    rep->luid_high          = aid.luid_high;
    rep->has_luid           = 1u;
    rep->dred_enabled       = aid.dred_enabled ? 1u : 0u;
    rep->gbv_enabled        = aid.gbv_enabled ? 1u : 0u;
    rep->is_software        = caps.is_warp ? 1u : 0u;
    rep->validation_enabled = caps.debug_layer_active ? 1u : 0u;
    rep->supports_bc        = caps.supports_bc ? 1u : 0u;
    rep->supports_astc      = caps.supports_astc ? 1u : 0u;
    rep->supports_unorm16   = caps.supports_unorm16 ? 1u : 0u;
    rep->pso_count          = caps.pso_count;

    s6k_dx12_frame_scratch_desc sdesc;
    memset(&sdesc, 0, sizeof(sdesc));
    sdesc.struct_size   = (uint32_t)sizeof(sdesc);
    sdesc.enable_v5_ext = opts->gltf_mode ? 1u : 0u;

    s6k_dx12_frame_scratch* scratch = NULL;
    st = s6k_dx12_frame_scratch_create(ctx, &sdesc, &scratch);
    if (st != S6K_OK || !scratch) {
        fprintf(stderr, "[s6k-bake-native] s6k_dx12_frame_scratch_create failed: %s\n", s6k_status_name(st));
        s6k_dx12_context_destroy(ctx);
        return 1;
    }

    s6k_dx12_compression dx_comp = S6K_DX12_COMPRESSION_AUTO;
    if (opts->compression == S6K_COMPRESS_BC)                dx_comp = S6K_DX12_COMPRESSION_BC;
    else if (opts->compression == S6K_COMPRESS_ASTC)         dx_comp = S6K_DX12_COMPRESSION_ASTC;
    else if (opts->compression == S6K_COMPRESS_UNCOMPRESSED) dx_comp = S6K_DX12_COMPRESSION_UNCOMPRESSED;

    s6k_dx12_material* mat = NULL;
    double t0 = cli_now_ms();
    if (opts->gltf_mode) {
        s6k_dx12_gltf_options gopt;
        s6k_dx12_gltf_options_default(&gopt);
        gopt.size                  = opts->size;
        gopt.compression           = dx_comp;
        gopt.generate_mips         = opts->generate_mips ? 1u : 0u;
        gopt.linear_albedo_mips    = opts->linear_albedo_mips ? 1u : 0u;
        gopt.bc5_normal            = opts->bc5_normal ? 1u : 0u;
        gopt.emit_occlusion        = opts->emit_occlusion ? 1u : 0u;
        gopt.emit_height           = 1u;
        gopt.emit_thickness        = 1u;
        gopt.emit_emissive         = 1u;
        gopt.emit_aniso            = 1u;
        gopt.bc7_color_alpha       = opts->bc7_color_alpha ? 1u : 0u;
        gopt.normal_range          = opts->normal_range;
        gopt.alpha_cutoff_override = opts->alpha_cutoff;
        st = s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, preset, &gopt, &mat);
    } else {
        s6k_dx12_bake_options bopt;
        s6k_dx12_bake_options_default(&bopt);
        bopt.size               = opts->size;
        bopt.compression        = dx_comp;
        bopt.scalar_scale       = opts->scalar_scale;
        bopt.normal_range       = opts->normal_range;
        bopt.linear_albedo_mips = opts->linear_albedo_mips ? 1u : 0u;
        bopt.generate_mips      = opts->generate_mips ? 1u : 0u;
        bopt.bake_gltf_pbr      = 0u;
        bopt.alpha_cutoff       = opts->alpha_cutoff;
        bopt.normal_precision   = (opts->normal_precision == S6K_NORMAL_PREC_16BIT) ? S6K_DX12_NORMAL_16BIT : S6K_DX12_NORMAL_8BIT;
        bopt.detail_alpha       = (opts->detail_alpha == S6K_DETAIL_ALPHA_AO) ? S6K_DX12_DETAIL_ALPHA_AO : S6K_DX12_DETAIL_ALPHA_HEIGHT;
        bopt.bc7_color_alpha    = opts->bc7_color_alpha ? 1u : 0u;

        if (opts->profile == S6K_OUTPUT_DETAIL_HYBRID)            bopt.output_profile = S6K_DX12_PROFILE_DETAIL_HYBRID;
        else if (opts->profile == S6K_OUTPUT_DETAIL_COMPACT_1TEX) bopt.output_profile = S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX;
        else                                                      bopt.output_profile = S6K_DX12_PROFILE_PBR_2TEX;

        st = s6k_dx12_submit_bake(ctx, scratch, preset, &bopt, &mat);
    }
    rep->bake_ms = cli_now_ms() - t0;

    if (st != S6K_OK || !mat) {
        char fault_buf[1024];
        uint32_t rem_hr = 0u;
        fault_buf[0] = '\0';
        (void)s6k_dx12_context_get_last_fault_info(ctx, fault_buf, sizeof(fault_buf), &rem_hr);
        fprintf(stderr, "[s6k-bake-native] DX12 bake failed: %s%s%s\n",
            s6k_status_name(st),
            fault_buf[0] ? " | " : "",
            fault_buf);
        s6k_dx12_frame_scratch_destroy(scratch);
        s6k_dx12_context_destroy(ctx);
        return 1;
    }

    s6k_dx12_vram_stats vmid;
    memset(&vmid, 0, sizeof(vmid));
    vmid.struct_size = (uint32_t)sizeof(vmid);
    s6k_dx12_context_get_vram_stats(ctx, &vmid);
    rep->resident_textures_bytes = vmid.resident_textures_bytes;
    rep->retained_scratch_bytes  = vmid.retained_scratch_bytes;

    int io_ok = 1;
    if (opts->out_dir) {
        if (!cli_mkdir_p(opts->out_dir)) {
            fprintf(stderr, "[s6k-bake-native] Failed to create out-dir: %s\n", opts->out_dir);
            io_ok = 0;
        }
    }

    ID3D12Resource* slot_tex[CLI_MAX_TEX];
    DXGI_FORMAT     slot_fmt[CLI_MAX_TEX];
    uint32_t        slot_w[CLI_MAX_TEX];
    uint32_t        slot_h[CLI_MAX_TEX];
    uint32_t        slot_mips[CLI_MAX_TEX];
    uint32_t        slot_limit = 0u;
    memset(slot_tex, 0, sizeof(slot_tex));
    memset(slot_fmt, 0, sizeof(slot_fmt));
    memset(slot_w, 0, sizeof(slot_w));
    memset(slot_h, 0, sizeof(slot_h));
    memset(slot_mips, 0, sizeof(slot_mips));

    if (opts->gltf_mode) {
        s6k_dx12_gltf_material_info ginfo;
        memset(&ginfo, 0, sizeof(ginfo));
        ginfo.struct_size = (uint32_t)sizeof(ginfo);
        s6k_dx12_material_get_gltf_info(mat, &ginfo);
        slot_limit = (S6K_DX12_GLTF_MAX_SLOTS <= CLI_MAX_TEX) ? S6K_DX12_GLTF_MAX_SLOTS : CLI_MAX_TEX;
        for (uint32_t s = 0u; s < slot_limit; ++s) {
            slot_tex[s]  = ginfo.tex[s];
            slot_fmt[s]  = ginfo.srv_format_linear[s];
            slot_w[s]    = ginfo.width[s];
            slot_h[s]    = ginfo.height[s];
            slot_mips[s] = ginfo.mip_levels[s];
        }
    } else {
        s6k_dx12_material_info minfo;
        memset(&minfo, 0, sizeof(minfo));
        minfo.struct_size = (uint32_t)sizeof(minfo);
        s6k_dx12_material_get_info(mat, &minfo);
        slot_limit = 4u;
        for (uint32_t s = 0u; s < slot_limit; ++s) {
            slot_tex[s]  = minfo.tex[s];
            slot_fmt[s]  = minfo.srv_format_linear[s];
            slot_w[s]    = minfo.width[s];
            slot_h[s]    = minfo.height[s];
            slot_mips[s] = minfo.mip_levels[s];
        }
    }

    for (uint32_t slot = 0u; slot < slot_limit && io_ok; ++slot) {
        if (!slot_tex[slot]) continue;
        if (rep->texture_count >= CLI_MAX_TEX) break;

        cli_tex_record* tr = &rep->textures[rep->texture_count++];
        memset(tr, 0, sizeof(*tr));
        if (opts->gltf_mode) {
            snprintf(tr->slot_name, sizeof(tr->slot_name), "%s", cli_gltf_slot_name(slot));
        } else {
            snprintf(tr->slot_name, sizeof(tr->slot_name), "tex%u", slot);
        }
        DXGI_FORMAT concrete_fmt = slot_fmt[slot];
        s6k_tex_format_t pfmt = cli_plan_fmt_from_dxgi(concrete_fmt);
        snprintf(tr->format_name, sizeof(tr->format_name), "%s", cli_comparator_fmt_name(pfmt));
        cli_fill_tex_semantics(opts, slot, pfmt, tr);
        tr->width     = slot_w[slot];
        tr->height    = slot_h[slot];
        tr->layer     = 0u;
        tr->mip_count = (slot_mips[slot] <= CLI_MAX_MIPS) ? slot_mips[slot] : CLI_MAX_MIPS;

        for (uint32_t m = 0u; m < tr->mip_count; ++m) {
            uint32_t mw = (tr->width >> m) > 0u ? (tr->width >> m) : 1u;
            uint32_t mh = (tr->height >> m) > 0u ? (tr->height >> m) : 1u;
            s6k_copy_layout_t lay;
            s6k_compute_copy_layout(pfmt, mw, mh, 1u, &lay);
            size_t tight_sz = (size_t)lay.tight_row_bytes * (size_t)lay.rows;

            cli_mip_record* mr = &tr->mips[m];
            mr->mip    = m;
            mr->width  = mw;
            mr->height = mh;
            mr->bytes  = tight_sz;
            snprintf(mr->file_name, sizeof(mr->file_name), "%s_m%u.bin", tr->slot_name, m);

            if (opts->out_dir) {
                uint8_t* buf = (uint8_t*)malloc(tight_sz > 0u ? tight_sz : 1u);
                if (!buf) { io_ok = 0; break; }
                size_t written = 0u;
                s6k_status rst = s6k_dx12_readback_subresource(
                    ctx, slot_tex[slot], concrete_fmt, m, 0u,
                    D3D12_RESOURCE_STATE_ALL_SHADER_RESOURCE,
                    buf, tight_sz, &written);
                if (rst != S6K_OK || written != tight_sz) {
                    fprintf(stderr, "[s6k-bake-native] DX12 readback failed (%s m%u): %s\n",
                        tr->slot_name, m, s6k_status_name(rst));
                    free(buf);
                    io_ok = 0;
                    break;
                }
                char fpath[1024];
                snprintf(fpath, sizeof(fpath), "%s/%s", opts->out_dir, mr->file_name);
                if (!cli_write_file(fpath, buf, written)) {
                    fprintf(stderr, "[s6k-bake-native] Failed writing %s\n", fpath);
                    free(buf);
                    io_ok = 0;
                    break;
                }
                free(buf);
            }
        }
    }

    if (opts->gltf_mode) {
        float default_co = 0.5f;
        if (cli_preset_has_opacity(preset, &default_co)) {
            rep->has_cutout = 1u;
            rep->cutout_alpha_cutoff = (opts->alpha_cutoff > 0.0f) ? opts->alpha_cutoff : default_co;
            if (opts->generate_mips && rep->texture_count > 0u && rep->textures[0].mip_count > 0u) {
                float sc[4] = { 0.0f, 0.0f, 0.0f, 0.0f };
                if (s6k_dx12_read_last_alpha_scale_sync(ctx, scratch, sc) == S6K_OK) {
                    rep->has_small_mip_scale = 1u;
                    rep->small_mip_index = rep->textures[0].mip_count - 1u;
                    rep->small_mip_scale = sc[0];
                }
            }
        }
    }

    uint32_t dbg_err = 0u, dbg_corr = 0u;
    char first_msg[512];
    first_msg[0] = '\0';
    s6k_dx12_context_check_debug_messages(ctx, 1u, &dbg_err, &dbg_corr, first_msg, sizeof(first_msg));

    s6k_dx12_material_destroy(mat);
    s6k_dx12_frame_scratch_destroy(scratch);

    s6k_dx12_vram_stats vctx_end;
    memset(&vctx_end, 0, sizeof(vctx_end));
    vctx_end.struct_size = (uint32_t)sizeof(vctx_end);
    s6k_dx12_context_get_vram_stats(ctx, &vctx_end);
    uint64_t dx_total_peak = s6k_dx12_context_get_total_peak_vram_bytes(ctx);

    s6k_dx12_context_destroy(ctx);

    s6k_dx12_vram_stats vglob;
    memset(&vglob, 0, sizeof(vglob));
    vglob.struct_size = (uint32_t)sizeof(vglob);
    s6k_dx12_get_global_vram_stats(&vglob);

    rep->transient_peak_bytes    = vctx_end.transient_peak_bytes;
    rep->total_peak_bytes        = dx_total_peak;
    rep->post_dispose_live_bytes = vglob.post_dispose_live_bytes;
    rep->validation_errors       = dbg_err;
    rep->corruption_errors       = dbg_corr;

    if (!io_ok) return 1;
    if (vctx_end.resident_textures_bytes != 0u || vctx_end.transient_live_bytes != 0u) {
        fprintf(stderr, "[s6k-bake-native] DX12 pre-destroy VRAM leak: resident=%llu transient=%llu\n",
            (unsigned long long)vctx_end.resident_textures_bytes,
            (unsigned long long)vctx_end.transient_live_bytes);
        return 1;
    }
    if (dbg_err != 0u || dbg_corr != 0u || rep->post_dispose_live_bytes != 0u) {
        fprintf(stderr, "[s6k-bake-native] DX12 post-check failed: err=%u corr=%u live=%llu first='%s'\n",
            dbg_err, dbg_corr, (unsigned long long)rep->post_dispose_live_bytes, first_msg);
        return 1;
    }
    return 0;
}
#endif

/* =========================================================================
 * Argument Parsing & Main Entrypoint
 * ========================================================================= */
static void cli_print_usage(void) {
    printf(
        "Usage: s6k-bake-native --preset <file.s6k> [options]\n"
        "  --backend vk|dx12                   GPU backend (compiled: vk=%d, dx12=%d)\n"
        "  --preset <path.s6k>                 Input .s6k material preset (required)\n"
        "  --out-dir <dir>                     Output directory for <slot>_m<m>.bin + dump.json\n"
        "  --json-out <path>                   Write structured JSON report to path\n"
        "  --size <px>                         Output resolution (64..4096 pow2, default 1024)\n"
        "  --profile pbr-2tex|detail-hybrid|detail-compact-1tex  (default pbr-2tex)\n"
        "  --compression auto|bc|astc|uncompressed               (default auto)\n"
        "  --detail-alpha height|ao            Alpha for detail-compact-1tex (default height)\n"
        "  --scalar-scale 1|0.5                Scalar resolution ratio for detail-hybrid (default 1)\n"
        "  --normal-range <f>                  Normal XY range scale (0.05..1.0, default 1.0)\n"
        "  --normal-precision 8bit|16bit       Uncompressed detail normal precision (default 8bit)\n"
        "  --linear-albedo-mips                Average albedo RGB directly in encoded space (default: decode sRGB -> linear -> re-encode sRGB)\n"
        "  --no-mips                           Disable mip chain generation (mip 0 only)\n"
        "  --gltf                              Run glTF 2.0 PBR bake instead of bakeMaterial\n"
        "  --bc5-normal                        Encode normal slot as BC5_RG_UNORM when compressed\n"
        "  --bc7-color-alpha                   Opt-in BC7 Mode 5+4 rot=0 independent roughness/alpha indices on color slot\n"
        "  --emit-occlusion                    Emit separate glTF occlusion map (packMode=2)\n"
        "  --alpha-cutoff <f>                  Override cutout alpha threshold (0 < f < 1)\n"
        "  --mode same-device|hw-vs-sw         Comparator mode field in dump.json\n"
        "  --threads <N>                       Parallel preset decode workers (0=auto, 1..6, default 2)\n"
        "  --adapter <idx|VVVV:DDDD|substr>    Select specific GPU adapter (or S6K_ADAPTER env)\n"
        "  --software | --warp                 Prefer software adapter (Lavapipe / WARP)\n"
        "  --validate                          Enable Vulkan validation (+ device fault) / DX12 Debug Layer (+ DRED)\n"
        "  --dred                              Enable DX12 DRED / Vulkan VK_EXT_device_fault diagnostics\n"
        "  --gbv                               Enable DX12 GPU-based validation (implies --validate)\n"
        "  --vk-sync-val                       Enable Vulkan synchronization validation under --validate\n"
        "  --help | -h                         Print this help message\n",
#if defined(S6K_CLI_HAS_VK) && S6K_CLI_HAS_VK
        1,
#else
        0,
#endif
#if defined(S6K_CLI_HAS_DX12) && S6K_CLI_HAS_DX12
        1
#else
        0
#endif
    );
}

int main(int argc, char** argv) {
    cli_options opts;
    memset(&opts, 0, sizeof(opts));
#if defined(S6K_CLI_HAS_VK) && S6K_CLI_HAS_VK
    opts.backend = "vk";
#elif defined(S6K_CLI_HAS_DX12) && S6K_CLI_HAS_DX12
    opts.backend = "dx12";
#else
    opts.backend = "none";
#endif
    opts.size           = 1024u;
    opts.decode_threads = 2u;
    opts.profile        = S6K_OUTPUT_PBR_2TEX;
    opts.compression   = S6K_COMPRESS_AUTO;
    opts.detail_alpha  = S6K_DETAIL_ALPHA_HEIGHT;
    opts.normal_precision = S6K_NORMAL_PREC_8BIT;
    opts.scalar_scale  = 1.0f;
    opts.normal_range  = 1.0f;
    opts.generate_mips = 1u;

    for (int i = 1; i < argc; ++i) {
        const char* a = argv[i];
        if (strcmp(a, "--help") == 0 || strcmp(a, "-h") == 0) {
            cli_print_usage();
            return 0;
        } else if (strcmp(a, "--backend") == 0 && i + 1 < argc) {
            opts.backend = argv[++i];
        } else if (strcmp(a, "--preset") == 0 && i + 1 < argc) {
            opts.preset_path = argv[++i];
        } else if (strcmp(a, "--out-dir") == 0 && i + 1 < argc) {
            opts.out_dir = argv[++i];
        } else if (strcmp(a, "--json-out") == 0 && i + 1 < argc) {
            opts.json_out = argv[++i];
        } else if (strcmp(a, "--size") == 0 && i + 1 < argc) {
            const char* v = argv[++i];
            if (!cli_parse_u32(v, &opts.size) || opts.size < 64u || opts.size > 4096u || !cli_is_pow2_u32(opts.size)) {
                fprintf(stderr, "[s6k-bake-native] Invalid --size '%s' (expected power-of-two in 64..4096)\n", v);
                return 2;
            }
        } else if (strcmp(a, "--profile") == 0 && i + 1 < argc) {
            const char* v = argv[++i];
            if (strcmp(v, "pbr-2tex") == 0)                 opts.profile = S6K_OUTPUT_PBR_2TEX;
            else if (strcmp(v, "detail-hybrid") == 0)       opts.profile = S6K_OUTPUT_DETAIL_HYBRID;
            else if (strcmp(v, "detail-compact-1tex") == 0) opts.profile = S6K_OUTPUT_DETAIL_COMPACT_1TEX;
            else { fprintf(stderr, "[s6k-bake-native] Unknown --profile '%s'\n", v); return 2; }
        } else if (strcmp(a, "--compression") == 0 && i + 1 < argc) {
            const char* v = argv[++i];
            if (strcmp(v, "auto") == 0)              opts.compression = S6K_COMPRESS_AUTO;
            else if (strcmp(v, "bc") == 0)           opts.compression = S6K_COMPRESS_BC;
            else if (strcmp(v, "astc") == 0)         opts.compression = S6K_COMPRESS_ASTC;
            else if (strcmp(v, "uncompressed") == 0) opts.compression = S6K_COMPRESS_UNCOMPRESSED;
            else { fprintf(stderr, "[s6k-bake-native] Unknown --compression '%s'\n", v); return 2; }
        } else if (strcmp(a, "--detail-alpha") == 0 && i + 1 < argc) {
            const char* v = argv[++i];
            if (strcmp(v, "height") == 0)  opts.detail_alpha = S6K_DETAIL_ALPHA_HEIGHT;
            else if (strcmp(v, "ao") == 0) opts.detail_alpha = S6K_DETAIL_ALPHA_AO;
            else { fprintf(stderr, "[s6k-bake-native] Unknown --detail-alpha '%s'\n", v); return 2; }
        } else if (strcmp(a, "--scalar-scale") == 0 && i + 1 < argc) {
            const char* v = argv[++i];
            if (!cli_parse_f32(v, &opts.scalar_scale) || (opts.scalar_scale != 1.0f && opts.scalar_scale != 0.5f)) {
                fprintf(stderr, "[s6k-bake-native] Invalid --scalar-scale '%s' (expected 1 or 0.5)\n", v);
                return 2;
            }
        } else if (strcmp(a, "--normal-range") == 0 && i + 1 < argc) {
            const char* v = argv[++i];
            if (!cli_parse_f32(v, &opts.normal_range) || opts.normal_range < 0.05f || opts.normal_range > 1.0f) {
                fprintf(stderr, "[s6k-bake-native] Invalid --normal-range '%s' (expected finite float in [0.05, 1.0])\n", v);
                return 2;
            }
        } else if (strcmp(a, "--normal-precision") == 0 && i + 1 < argc) {
            const char* v = argv[++i];
            if (strcmp(v, "8bit") == 0)       opts.normal_precision = S6K_NORMAL_PREC_8BIT;
            else if (strcmp(v, "16bit") == 0) opts.normal_precision = S6K_NORMAL_PREC_16BIT;
            else { fprintf(stderr, "[s6k-bake-native] Unknown --normal-precision '%s'\n", v); return 2; }
        } else if (strcmp(a, "--alpha-cutoff") == 0 && i + 1 < argc) {
            const char* v = argv[++i];
            if (!cli_parse_f32(v, &opts.alpha_cutoff) || opts.alpha_cutoff <= 0.0f || opts.alpha_cutoff >= 1.0f) {
                fprintf(stderr, "[s6k-bake-native] Invalid --alpha-cutoff '%s' (expected finite float in (0, 1))\n", v);
                return 2;
            }
        } else if (strcmp(a, "--mode") == 0 && i + 1 < argc) {
            opts.mode_override = argv[++i];
        } else if (strcmp(a, "--threads") == 0 && i + 1 < argc) {
            const char* v = argv[++i];
            if (!cli_parse_u32(v, &opts.decode_threads) || opts.decode_threads > 6u) {
                fprintf(stderr, "[s6k-bake-native] Invalid --threads '%s' (expected integer in 0..6)\n", v);
                return 2;
            }
        } else if (strcmp(a, "--adapter") == 0 && i + 1 < argc) {
            opts.adapter_sel = argv[++i];
        } else if (strcmp(a, "--linear-albedo-mips") == 0) {
            opts.linear_albedo_mips = 1u;
        } else if (strcmp(a, "--no-mips") == 0) {
            opts.generate_mips = 0u;
        } else if (strcmp(a, "--gltf") == 0) {
            opts.gltf_mode = 1u;
        } else if (strcmp(a, "--bc5-normal") == 0) {
            opts.bc5_normal = 1u;
        } else if (strcmp(a, "--bc7-color-alpha") == 0) {
            opts.bc7_color_alpha = 1u;
        } else if (strcmp(a, "--emit-occlusion") == 0) {
            opts.emit_occlusion = 1u;
        } else if (strcmp(a, "--software") == 0 || strcmp(a, "--warp") == 0) {
            opts.software = 1u;
        } else if (strcmp(a, "--validate") == 0) {
            opts.validate = 1u;
        } else if (strcmp(a, "--dred") == 0) {
            opts.dred = 1u;
        } else if (strcmp(a, "--gbv") == 0) {
            opts.gbv = 1u;
            opts.validate = 1u;
        } else if (strcmp(a, "--vk-sync-val") == 0) {
            opts.vk_sync_val = 1u;
        } else {
            fprintf(stderr, "[s6k-bake-native] Unknown or incomplete argument: '%s'\n", a);
            cli_print_usage();
            return 2;
        }
    }

    if (!opts.preset_path) {
        fprintf(stderr, "[s6k-bake-native] Missing required --preset <path.s6k>\n");
        cli_print_usage();
        return 2;
    }

    size_t preset_bytes_sz = 0u;
    uint8_t* preset_bytes = cli_read_file(opts.preset_path, &preset_bytes_sz);
    if (!preset_bytes) {
        fprintf(stderr, "[s6k-bake-native] Failed to read preset file: %s\n", opts.preset_path);
        return 1;
    }

    if (!s6k_abi_compatible(S6K_CORE_ABI_VERSION, sizeof(s6k_preset))) {
        fprintf(stderr, "[s6k-bake-native] Core ABI mismatch (header=%zu lib=%u)\n",
            sizeof(s6k_preset), s6k_preset_struct_size());
        free(preset_bytes);
        return 1;
    }

    s6k_preset* preset = NULL;
    double dec_t0 = cli_now_ms();
    s6k_status dec_st = s6k_decode_parallel(preset_bytes, preset_bytes_sz, NULL, opts.decode_threads, &preset);
    double dec_ms = cli_now_ms() - dec_t0;
    free(preset_bytes);
    if (dec_st != S6K_OK || !preset) {
        fprintf(stderr, "[s6k-bake-native] s6k_decode_parallel('%s', threads=%u) failed: %s\n",
            opts.preset_path, opts.decode_threads, s6k_status_name(dec_st));
        return 1;
    }

    cli_run_report rep;
    memset(&rep, 0, sizeof(rep));
    rep.decode_ms      = dec_ms;
    rep.decode_threads = opts.decode_threads;
    if (preset->has_meso) {
        rep.has_meso          = 1u;
        rep.meso_codec        = preset->meso.payload_codec;
        rep.meso_width        = preset->meso.width;
        rep.meso_height       = preset->meso.height;
        rep.meso_tile_mm      = preset->meso.meso_tile_mm;
        rep.meso_normal_range = preset->meso.meso_normal_range;
    }

    int rc = 1;
    if (strcmp(opts.backend, "vk") == 0 || strcmp(opts.backend, "vulkan") == 0) {
#if defined(S6K_CLI_HAS_VK) && S6K_CLI_HAS_VK
        rc = cli_run_vk(&opts, preset, &rep);
#else
        fprintf(stderr, "[s6k-bake-native] Vulkan backend was not enabled in this build!\n");
        rc = 2;
#endif
    } else if (strcmp(opts.backend, "dx12") == 0 || strcmp(opts.backend, "d3d12") == 0) {
#if defined(S6K_CLI_HAS_DX12) && S6K_CLI_HAS_DX12
        rc = cli_run_dx12(&opts, preset, &rep);
#else
        fprintf(stderr, "[s6k-bake-native] DirectX 12 backend was not enabled in this build!\n");
        rc = 2;
#endif
    } else {
        fprintf(stderr, "[s6k-bake-native] Unsupported --backend '%s' (expected vk or dx12)\n", opts.backend);
        rc = 2;
    }

    s6k_preset_free(preset);
    if (rc != 0) return rc;

    if (opts.out_dir) {
        char dump_path[1024];
        snprintf(dump_path, sizeof(dump_path), "%s/dump.json", opts.out_dir);
        if (!cli_write_report_json(dump_path, &opts, &rep)) {
            fprintf(stderr, "[s6k-bake-native] Failed writing %s\n", dump_path);
            return 1;
        }
    }
    if (opts.json_out) {
        if (!cli_write_report_json(opts.json_out, &opts, &rep)) {
            fprintf(stderr, "[s6k-bake-native] Failed writing %s\n", opts.json_out);
            return 1;
        }
    }

    printf("[s6k-bake-native] PASS backend=%s adapter=\"%s\" drv=\"%s\" sw=%u val=%u size=%u profile=%s comp=%s tex=%u decodeMs=%.2f(t=%u) bakeMs=%.2f transientPeak=%lluB totalPeak=%lluB live=%lluB err=%u\n",
        rep.backend, rep.adapter_name, rep.driver_version,
        (unsigned int)rep.is_software, (unsigned int)rep.validation_enabled,
        opts.size, cli_profile_str(opts.profile), cli_comp_str(opts.compression),
        rep.texture_count, rep.decode_ms, rep.decode_threads, rep.bake_ms,
        (unsigned long long)rep.transient_peak_bytes,
        (unsigned long long)rep.total_peak_bytes,
        (unsigned long long)rep.post_dispose_live_bytes,
        rep.validation_errors + rep.corruption_errors);
    return 0;
}
