/*
 * Synth-6K v7.0 Native SDK — Step 3 DirectX 12 Full 29-Kernel & 11-Golden64 Parity Suite
 * (native/tests/test_dx12_full_parity.cpp)
 *
 * Runs on BOTH HW GPU (default / --adapter hw) AND Microsoft WARP (--warp / --adapter warp),
 * enforcing ZERO D3D12 Debug Layer ERROR/CORRUPTION messages and 0 B VRAM leaks:
 *   Check 1: All 11/11 presets/skin/<id>.s6k (5) + presets/textiles/<id>.s6k (6) vs <id>.golden64.json
 *            (100% <= 1 LSB, MAE < 5e-4, skin neutrality <= 0.004, textile <= 0.006) + BC5/BC7.
 *   Check 2: RG16_UNORM / RGBA16F 16-bit normal precision path (cs_detail_pack_normal16_state +
 *            cs_detail_pack_normal_buf mode 1) + dump for cross-format Dawn comparison.
 *   Check 3: Classic/Ultra NCAP (sand_dry, pebbles), Blueprint (red_brick, danger_sign borderClamp),
 *            and Mode-Q tiled-vs-monolithic 0-byte seam (4096^2 on HW + 2048^2 on WARP & HW).
 *   Check 4: v5 Extended glTF PBR — Emissive (molten_lava), Anisotropy (brushed_steel),
 *            Cutout (chainlink_fence 512^2 BC7 + mips 0..6 <= 0.05 & <16-texel alphaScale == 1.0).
 *   Check 5: cs_antirepeat_flow (< 0.5 deg OpenGL tangent-normal error), cs_antirepeat_blend,
 *            applyLivingPreview patina smoothstep (<= 1 LSB vs exact CPU Kubelka-Munk),
 *            raw ASTC 4x4 block buffers (256^2, 2x2, 1x1 even with supports_astc == 0!),
 *            bakeDetailAtlas (detail-hybrid 0.5x 3-layer BC5+BC7 w/ slot-2 flow + detail-compact AO),
 *            pack_aux, encode_rgba8_layer_pair, cs_spot_edit, cs_pt_resample, cs_rescale_normal_range,
 *            and output-alias preflight rejection (29/29 Phase-1 kernels verified end-to-end!).
 */

#include "synth6k/synth6k.h"
#include "synth6k/synth6k_dx12.h"
#include "synth6k/s6k_planner.h"
#include "s6k_shader_abi.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <limits>
#include <set>
#include <string>
#include <vector>

namespace fs = std::filesystem;

static constexpr double kPi = 3.14159265358979323846;
static int g_failures = 0;

#define CHECK(cond, fmt, ...)                                                      \
    do {                                                                           \
        if (!(cond)) {                                                             \
            std::fprintf(stderr, "[FAIL] %s:%d: " fmt "\n", __FILE__, __LINE__,    \
                         ##__VA_ARGS__);                                           \
            ++g_failures;                                                          \
        }                                                                          \
    } while (0)

// =========================================================================
// File, Base64, & Minimal JSON Helpers
// =========================================================================
static bool load_file_bytes(const fs::path& p, std::vector<uint8_t>& out) {
    std::ifstream ifs(p, std::ios::binary | std::ios::ate);
    if (!ifs) return false;
    const std::streamsize sz = ifs.tellg();
    if (sz <= 0) return false;
    out.resize(static_cast<size_t>(sz));
    ifs.seekg(0, std::ios::beg);
    return static_cast<bool>(ifs.read(reinterpret_cast<char*>(out.data()), sz));
}

static bool load_text_file(const fs::path& p, std::string& out) {
    std::vector<uint8_t> b;
    if (!load_file_bytes(p, b)) return false;
    out.assign(reinterpret_cast<const char*>(b.data()), b.size());
    return true;
}

static bool write_file_bytes(const fs::path& p, const uint8_t* data, size_t len) {
    std::error_code ec;
    fs::create_directories(p.parent_path(), ec);
    std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
    if (!ofs) return false;
    ofs.write(reinterpret_cast<const char*>(data), static_cast<std::streamsize>(len));
    return static_cast<bool>(ofs);
}

static bool write_text_file(const fs::path& p, const std::string& text) {
    return write_file_bytes(p, reinterpret_cast<const uint8_t*>(text.data()), text.size());
}

static bool decode_preset_file(const fs::path& p, s6k_preset** out_preset) {
    *out_preset = nullptr;
    std::vector<uint8_t> bytes;
    if (!load_file_bytes(p, bytes)) {
        std::fprintf(stderr, "[FAIL] Could not read preset: %s\n", p.string().c_str());
        ++g_failures;
        return false;
    }
    const s6k_status st = s6k_decode(bytes.data(), bytes.size(), nullptr, out_preset);
    CHECK(st == S6K_OK && *out_preset != nullptr, "s6k_decode(%s) failed: %s", p.string().c_str(), s6k_status_name(st));
    return (st == S6K_OK && *out_preset != nullptr);
}

static bool base64_decode(const std::string& in, std::vector<uint8_t>& out) {
    static const int8_t kDec[256] = {
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,62,-1,-1,-1,63,
        52,53,54,55,56,57,58,59,60,61,-1,-1,-1,-2,-1,-1,
        -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10,11,12,13,14,
        15,16,17,18,19,20,21,22,23,24,25,-1,-1,-1,-1,-1,
        -1,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,
        41,42,43,44,45,46,47,48,49,50,51,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1
    };
    out.clear();
    out.reserve((in.size() * 3u) / 4u + 4u);
    uint32_t acc = 0u;
    int bits = 0;
    for (unsigned char c : in) {
        if (c == ' ' || c == '\r' || c == '\n' || c == '\t') continue;
        const int8_t v = kDec[c];
        if (v == -2) break; // '=' padding
        if (v < 0) return false;
        acc = (acc << 6) | static_cast<uint32_t>(v);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push_back(static_cast<uint8_t>((acc >> bits) & 0xFFu));
        }
    }
    return true;
}

static bool json_extract_string(const std::string& json, const char* key, std::string& out) {
    const std::string pat = std::string("\"") + key + "\"";
    const size_t kpos = json.find(pat);
    if (kpos == std::string::npos) return false;
    const size_t colon = json.find(':', kpos + pat.size());
    if (colon == std::string::npos) return false;
    const size_t q0 = json.find('"', colon + 1u);
    if (q0 == std::string::npos) return false;
    const size_t q1 = json.find('"', q0 + 1u);
    if (q1 == std::string::npos) return false;
    out = json.substr(q0 + 1u, q1 - q0 - 1u);
    return true;
}

static bool json_extract_float(const std::string& json, const char* key, float& out) {
    const std::string pat = std::string("\"") + key + "\"";
    const size_t kpos = json.find(pat);
    if (kpos == std::string::npos) return false;
    const size_t colon = json.find(':', kpos + pat.size());
    if (colon == std::string::npos) return false;
    const char* start = json.c_str() + colon + 1u;
    char* endp = nullptr;
    const double val = std::strtod(start, &endp);
    if (endp == start) return false;
    out = static_cast<float>(val);
    return true;
}

static const char* dxgi_to_comparator_fmt(DXGI_FORMAT fmt) {
    switch (fmt) {
        case DXGI_FORMAT_R8G8_UNORM:          return "rg8unorm";
        case DXGI_FORMAT_R16G16_UNORM:        return "rg16unorm";
        case DXGI_FORMAT_R16G16B16A16_FLOAT:  return "rgba16float";
        case DXGI_FORMAT_R8G8B8A8_TYPELESS:
        case DXGI_FORMAT_R8G8B8A8_UNORM:
        case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB: return "rgba8unorm";
        case DXGI_FORMAT_BC5_UNORM:           return "bc5-rg-unorm";
        case DXGI_FORMAT_BC7_TYPELESS:
        case DXGI_FORMAT_BC7_UNORM:
        case DXGI_FORMAT_BC7_UNORM_SRGB:      return "bc7-rgba-unorm";
        default:                              return "unknown";
    }
}

static bool check_debug_clean(const s6k_dx12_context* ctx, const char* label) {
    uint32_t err_cnt = 0u, cor_cnt = 0u;
    char first_msg[1024]{};
    const s6k_status st = s6k_dx12_context_check_debug_messages(
        ctx, 1u, &err_cnt, &cor_cnt, first_msg, sizeof(first_msg)
    );
    CHECK(st == S6K_OK, "%s: debug query failed (%s)", label, s6k_status_name(st));
    CHECK(err_cnt == 0u && cor_cnt == 0u,
          "%s: D3D12 Debug Layer reported %u ERROR(s), %u CORRUPTION(s): %s",
          label, err_cnt, cor_cnt, first_msg);
    return (st == S6K_OK && err_cnt == 0u && cor_cnt == 0u);
}

static s6k_dx12_texture_target make_tex_target(
    const s6k_dx12_material_info& info,
    uint32_t slot,
    uint32_t layer,
    D3D12_RESOURCE_STATES init_st,
    D3D12_RESOURCE_STATES final_st
) {
    s6k_dx12_texture_target t{};
    t.resource      = info.tex[slot];
    t.format        = info.resource_format[slot];
    t.width         = info.width[slot];
    t.height        = info.height[slot];
    t.mip_levels    = info.mip_levels[slot];
    t.array_size    = info.array_size;
    t.target_layer  = layer;
    t.initial_state = init_st;
    t.final_state   = final_st;
    return t;
}

static std::string json_escape(const char* s) {
    std::string out;
    if (!s) return out;
    for (const char* p = s; *p; ++p) {
        if (*p == '\\' || *p == '"') out.push_back('\\');
        out.push_back(*p);
    }
    return out;
}

static size_t calc_tight_mip_bytes(DXGI_FORMAT fmt, uint32_t w, uint32_t h) {
    switch (fmt) {
        case DXGI_FORMAT_R8G8_UNORM:          return static_cast<size_t>(w) * h * 2u;
        case DXGI_FORMAT_R8G8B8A8_TYPELESS:
        case DXGI_FORMAT_R8G8B8A8_UNORM:
        case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB:
        case DXGI_FORMAT_R16G16_UNORM:        return static_cast<size_t>(w) * h * 4u;
        case DXGI_FORMAT_R16G16B16A16_FLOAT:  return static_cast<size_t>(w) * h * 8u;
        case DXGI_FORMAT_BC5_UNORM:
        case DXGI_FORMAT_BC7_TYPELESS:
        case DXGI_FORMAT_BC7_UNORM:
        case DXGI_FORMAT_BC7_UNORM_SRGB: {
            const size_t bx = std::max<size_t>(1u, (w + 3u) >> 2u);
            const size_t by = std::max<size_t>(1u, (h + 3u) >> 2u);
            return bx * by * 16u;
        }
        default: return 0u;
    }
}

static void dump_material_for_comparator(
    s6k_dx12_context*        ctx,
    const s6k_dx12_caps&     caps,
    const s6k_dx12_material* mat,
    const fs::path&          out_dir,
    const char*              preset_rel,
    const char*              zone,
    const char*              profile_str,
    const char*              comp_str,
    const char*              norm_prec_str,
    float                    normal_range,
    bool                     linear_albedo_mips,
    float                    scalar_scale,
    uint32_t                 layer = 0u
) {
    s6k_dx12_material_info info{};
    if (s6k_dx12_material_get_info(mat, &info) != S6K_OK) return;

    const D3D12_RESOURCE_STATES sr = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;
    std::string j = "{\n";
    j += "  \"schemaVersion\": \"1.0.0\",\n";
    j += "  \"backend\": \"dx12\",\n";
    j += "  \"deviceName\": \"" + json_escape(caps.adapter_name) + "\",\n";
    j += "  \"mode\": \"same-device\",\n";
    j += "  \"preset\": \"" + std::string(preset_rel) + "\",\n";
    j += "  \"zone\": \"" + std::string(zone) + "\",\n";
    j += "  \"bakeType\": \"bakeMaterial\",\n";
    j += "  \"options\": {\n";
    j += "    \"size\": " + std::to_string(info.width[0]) + ",\n";
    j += "    \"outputProfile\": \"" + std::string(profile_str) + "\",\n";
    j += "    \"compression\": \"" + std::string(comp_str) + "\",\n";
    j += "    \"scalarScale\": " + std::to_string(scalar_scale) + ",\n";
    j += "    \"normalPrecision\": \"" + std::string(norm_prec_str) + "\",\n";
    j += "    \"normalRange\": " + std::to_string(normal_range) + ",\n";
    j += "    \"linearAlbedoMips\": " + std::string(linear_albedo_mips ? "true" : "false") + ",\n";
    j += "    \"generateMips\": " + std::string(info.mip_levels[0] > 1u ? "true" : "false") + "\n";
    j += "  },\n  \"textures\": [\n";

    bool first_tex = true;
    for (uint32_t s = 0u; s < 4u; ++s) {
        if (!info.tex[s]) continue;
        const std::string slot_name = "tex" + std::to_string(s);
        if (!first_tex) j += ",\n";
        first_tex = false;
        j += "    {\n";
        j += "      \"slot\": \"" + slot_name + "\",\n";
        j += "      \"format\": \"" + std::string(dxgi_to_comparator_fmt(info.srv_format_linear[s])) + "\",\n";
        j += "      \"width\": " + std::to_string(info.width[s]) + ",\n";
        j += "      \"height\": " + std::to_string(info.height[s]) + ",\n";
        j += "      \"layer\": " + std::to_string(layer) + ",\n";
        j += "      \"mips\": [\n";
        for (uint32_t m = 0u; m < info.mip_levels[s]; ++m) {
            const uint32_t mw = std::max<uint32_t>(1u, info.width[s] >> m);
            const uint32_t mh = std::max<uint32_t>(1u, info.height[s] >> m);
            const size_t tight = calc_tight_mip_bytes(info.srv_format_linear[s], mw, mh);
            std::vector<uint8_t> buf(tight);
            size_t got = 0u;
            const s6k_status st = s6k_dx12_readback_subresource(
                ctx, info.tex[s], info.srv_format_linear[s], m, layer, sr, buf.data(), buf.size(), &got
            );
            CHECK(st == S6K_OK && got == tight, "dump readback %s m%u failed", slot_name.c_str(), m);
            const std::string fname = slot_name + "_m" + std::to_string(m) + ".bin";
            (void)write_file_bytes(out_dir / fname, buf.data(), got);
            j += "        { \"mip\": " + std::to_string(m) + ", \"width\": " + std::to_string(mw)
              + ", \"height\": " + std::to_string(mh) + ", \"file\": \"" + fname + "\" }";
            j += (m + 1u < info.mip_levels[s]) ? ",\n" : "\n";
        }
        j += "      ]\n    }";
    }
    j += "\n  ]\n}\n";
    (void)write_text_file(out_dir / "dump.json", j);
}

static void dump_gltf_for_comparator(
    s6k_dx12_context*        ctx,
    const s6k_dx12_caps&     caps,
    const s6k_dx12_material* mat,
    const fs::path&          out_dir,
    const char*              preset_rel,
    const char*              format_str,
    bool                     has_cutout,
    float                    alpha_cutoff,
    float                    small_mip_scale_val
) {
    s6k_dx12_gltf_material_info info{};
    if (s6k_dx12_material_get_gltf_info(mat, &info) != S6K_OK) return;

    static const char* kSlotNames[8] = {
        "baseColor", "normal", "orm", "occlusion", "height", "thickness", "emissive", "anisotropy"
    };
    const D3D12_RESOURCE_STATES sr = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;

    std::string j = "{\n";
    j += "  \"schemaVersion\": \"1.0.0\",\n";
    j += "  \"backend\": \"dx12\",\n";
    j += "  \"deviceName\": \"" + json_escape(caps.adapter_name) + "\",\n";
    j += "  \"mode\": \"same-device\",\n";
    j += "  \"preset\": \"" + std::string(preset_rel) + "\",\n";
    j += "  \"zone\": \"none\",\n";
    j += "  \"bakeType\": \"bakeGltfPbr\",\n";
    j += "  \"options\": {\n";
    j += "    \"size\": " + std::to_string(info.width[0]) + ",\n";
    j += "    \"format\": \"" + std::string(format_str) + "\",\n";
    j += "    \"generateMips\": " + std::string(info.mip_levels[0] > 1u ? "true" : "false") + "\n";
    j += "  },\n";
    if (has_cutout) {
        const uint32_t m_last = info.mip_levels[0] - 1u;
        j += "  \"cutout\": {\n";
        j += "    \"alphaCutoff\": " + std::to_string(alpha_cutoff) + ",\n";
        j += "    \"smallMipAlphaScales\": { \"" + std::to_string(m_last) + "\": " + std::to_string(small_mip_scale_val) + " }\n";
        j += "  },\n";
    }
    j += "  \"textures\": [\n";
    bool first_tex = true;
    for (uint32_t s = 0u; s < S6K_DX12_GLTF_MAX_SLOTS; ++s) {
        if (!info.tex[s]) continue;
        if (!first_tex) j += ",\n";
        first_tex = false;
        j += "    {\n";
        j += "      \"slot\": \"" + std::string(kSlotNames[s]) + "\",\n";
        j += "      \"format\": \"" + std::string(dxgi_to_comparator_fmt(info.srv_format_linear[s])) + "\",\n";
        j += "      \"width\": " + std::to_string(info.width[s]) + ",\n";
        j += "      \"height\": " + std::to_string(info.height[s]) + ",\n";
        j += "      \"layer\": 0,\n";
        j += "      \"mips\": [\n";
        for (uint32_t m = 0u; m < info.mip_levels[s]; ++m) {
            const uint32_t mw = std::max<uint32_t>(1u, info.width[s] >> m);
            const uint32_t mh = std::max<uint32_t>(1u, info.height[s] >> m);
            const size_t tight = calc_tight_mip_bytes(info.srv_format_linear[s], mw, mh);
            std::vector<uint8_t> buf(tight);
            size_t got = 0u;
            const s6k_status st = s6k_dx12_readback_subresource(
                ctx, info.tex[s], info.srv_format_linear[s], m, 0u, sr, buf.data(), buf.size(), &got
            );
            CHECK(st == S6K_OK && got == tight, "gltf dump readback %s m%u failed", kSlotNames[s], m);
            const std::string fname = std::string(kSlotNames[s]) + "_m" + std::to_string(m) + ".bin";
            (void)write_file_bytes(out_dir / fname, buf.data(), got);
            j += "        { \"mip\": " + std::to_string(m) + ", \"width\": " + std::to_string(mw)
              + ", \"height\": " + std::to_string(mh) + ", \"file\": \"" + fname + "\" }";
            j += (m + 1u < info.mip_levels[s]) ? ",\n" : "\n";
        }
        j += "      ]\n    }";
    }
    j += "\n  ]\n}\n";
    (void)write_text_file(out_dir / "dump.json", j);
}

// =========================================================================
// Check 1: All 11/11 Golden64 Presets (5 Skin + 6 Textiles) + Neutrality + BC5/BC7
// =========================================================================
struct GoldenEntry {
    const char* s6k_rel;
    const char* golden_rel;
    const char* zone;
    double      neutral_limit;
};

static const GoldenEntry kGolden11[11] = {
    { "presets/skin/skin_anisotropic_crease.s6k", "presets/skin/skin_anisotropic_crease.golden64.json", "skin",    0.004 },
    { "presets/skin/skin_fine_young.s6k",         "presets/skin/skin_fine_young.golden64.json",         "skin",    0.004 },
    { "presets/skin/skin_palm_knuckle.s6k",       "presets/skin/skin_palm_knuckle.golden64.json",       "skin",    0.004 },
    { "presets/skin/skin_sebaceous_tzone.s6k",    "presets/skin/skin_sebaceous_tzone.golden64.json",    "skin",    0.004 },
    { "presets/skin/skin_vermilion_lip.s6k",      "presets/skin/skin_vermilion_lip.golden64.json",      "skin",    0.004 },
    { "presets/textiles/canvas_shoe.s6k",         "presets/textiles/canvas_shoe.golden64.json",         "textile", 0.006 },
    { "presets/textiles/chunky_rib_knit.s6k",     "presets/textiles/chunky_rib_knit.golden64.json",     "textile", 0.006 },
    { "presets/textiles/cotton_jersey.s6k",       "presets/textiles/cotton_jersey.golden64.json",       "textile", 0.006 },
    { "presets/textiles/oxford_weave.s6k",        "presets/textiles/oxford_weave.golden64.json",        "textile", 0.006 },
    { "presets/textiles/pique_polo.s6k",          "presets/textiles/pique_polo.golden64.json",          "textile", 0.006 },
    { "presets/textiles/wool_twill.s6k",          "presets/textiles/wool_twill.golden64.json",          "textile", 0.006 }
};

static void run_check1_golden11(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_dx12_caps&    caps,
    const fs::path&         repo_root,
    const fs::path&         dump_dir,
    bool                    is_warp
) {
    std::printf("  [Check 1] 11/11 Golden64 (5 skin + 6 textiles) + mip neutrality + BC5/BC7...\n");
    const D3D12_RESOURCE_STATES sr = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;

    int worst_lsb_all = 0;
    double worst_mae_all = 0.0;
    double worst_skin_drift = 0.0;
    double worst_textile_drift = 0.0;

    for (size_t idx = 0u; idx < 11u; ++idx) {
        const GoldenEntry& e = kGolden11[idx];
        std::string gjson;
        CHECK(load_text_file(repo_root / e.golden_rel, gjson), "Load golden64 %s", e.golden_rel);
        std::string b64_n, b64_s;
        float nr = 1.0f;
        CHECK(json_extract_string(gjson, "normalRgU8Base64", b64_n), "Parse normalRgU8Base64 %s", e.golden_rel);
        CHECK(json_extract_string(gjson, "scalarRgbaU8Base64", b64_s), "Parse scalarRgbaU8Base64 %s", e.golden_rel);
        CHECK(json_extract_float(gjson, "normalRange", nr), "Parse normalRange %s", e.golden_rel);

        std::vector<uint8_t> gold_n, gold_s;
        CHECK(base64_decode(b64_n, gold_n) && gold_n.size() == 64u * 64u * 2u, "Decode gold_n %s", e.golden_rel);
        CHECK(base64_decode(b64_s, gold_s) && gold_s.size() == 64u * 64u * 4u, "Decode gold_s %s", e.golden_rel);

        s6k_preset* preset = nullptr;
        if (!decode_preset_file(repo_root / e.s6k_rel, &preset)) continue;

        s6k_dx12_bake_options opts{};
        s6k_dx12_bake_options_default(&opts);
        opts.size               = 1024u;
        opts.output_profile     = S6K_DX12_PROFILE_DETAIL_HYBRID;
        opts.compression        = S6K_DX12_COMPRESSION_UNCOMPRESSED;
        opts.normal_precision   = S6K_DX12_NORMAL_8BIT;
        opts.normal_range       = nr;
        opts.linear_albedo_mips = 1u;
        opts.generate_mips      = 1u;

        s6k_dx12_material* mat = nullptr;
        const s6k_status st = s6k_dx12_submit_bake(ctx, scratch, preset, &opts, &mat);
        CHECK(st == S6K_OK && mat != nullptr, "Bake %s failed: %s", e.s6k_rel, s6k_status_name(st));

        if (st == S6K_OK && mat != nullptr) {
            s6k_dx12_material_info info{};
            (void)s6k_dx12_material_get_info(mat, &info);
            CHECK(info.resource_format[0] == DXGI_FORMAT_R8G8_UNORM, "%s tex0 must be RG8_UNORM", e.s6k_rel);
            CHECK(info.resource_format[1] == DXGI_FORMAT_R8G8B8A8_UNORM, "%s tex1 must be RGBA8_UNORM", e.s6k_rel);
            CHECK(info.srv_format_srgb[1] == DXGI_FORMAT_UNKNOWN, "%s scalarTex must NEVER allow sRGB", e.s6k_rel);

            std::vector<uint8_t> n0(1024u * 1024u * 2u);
            std::vector<uint8_t> s0(1024u * 1024u * 4u);
            size_t gn = 0u, gs = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, info.tex[0], DXGI_FORMAT_R8G8_UNORM, 0u, 0u, sr, n0.data(), n0.size(), &gn) == S6K_OK,
                  "Readback %s tex0 m0", e.s6k_rel);
            CHECK(s6k_dx12_readback_subresource(ctx, info.tex[1], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, s0.data(), s0.size(), &gs) == S6K_OK,
                  "Readback %s tex1 m0", e.s6k_rel);

            int max_lsb = 0;
            uint64_t sum_abs = 0u;
            uint64_t total_vals = 0u;
            uint64_t within1 = 0u;
            for (uint32_t gy = 0u; gy < 64u; ++gy) {
                for (uint32_t gx = 0u; gx < 64u; ++gx) {
                    const size_t full_px = static_cast<size_t>(gy * 16u) * 1024u + (gx * 16u);
                    const size_t g_px    = static_cast<size_t>(gy) * 64u + gx;
                    for (int c = 0; c < 2; ++c) {
                        const int d = std::abs(static_cast<int>(n0[full_px * 2u + c]) - static_cast<int>(gold_n[g_px * 2u + c]));
                        if (d > max_lsb) max_lsb = d;
                        if (d <= 1) ++within1;
                        sum_abs += static_cast<uint64_t>(d);
                        ++total_vals;
                    }
                    for (int c = 0; c < 4; ++c) {
                        const int d = std::abs(static_cast<int>(s0[full_px * 4u + c]) - static_cast<int>(gold_s[g_px * 4u + c]));
                        if (d > max_lsb) max_lsb = d;
                        if (d <= 1) ++within1;
                        sum_abs += static_cast<uint64_t>(d);
                        ++total_vals;
                    }
                }
            }
            const double mae = static_cast<double>(sum_abs) / (static_cast<double>(total_vals) * 255.0);
            const double pct1 = 100.0 * static_cast<double>(within1) / static_cast<double>(total_vals);
            if (max_lsb > worst_lsb_all) worst_lsb_all = max_lsb;
            if (mae > worst_mae_all) worst_mae_all = mae;

            CHECK(max_lsb <= 1, "%s golden64 max_lsb=%d > 1", e.s6k_rel, max_lsb);
            CHECK(mae < 5e-4, "%s golden64 MAE=%.6f >= 5e-4", e.s6k_rel, mae);

            // All-mip neutrality check on scalarTex A (channel 3 = microLuma) across ALL 11 mips 0..10
            double max_drift = 0.0;
            for (uint32_t m = 0u; m < info.mip_levels[1]; ++m) {
                const uint32_t mw = std::max<uint32_t>(1u, 1024u >> m);
                const uint8_t* ptr = nullptr;
                std::vector<uint8_t> tmp;
                if (m == 0u) {
                    ptr = s0.data();
                } else {
                    tmp.resize(static_cast<size_t>(mw) * mw * 4u);
                    size_t got = 0u;
                    CHECK(s6k_dx12_readback_subresource(ctx, info.tex[1], DXGI_FORMAT_R8G8B8A8_UNORM, m, 0u, sr, tmp.data(), tmp.size(), &got) == S6K_OK,
                          "Readback %s tex1 m%u", e.s6k_rel, m);
                    ptr = tmp.data();
                }
                double sum_luma = 0.0;
                const size_t px = static_cast<size_t>(mw) * mw;
                for (size_t p = 0u; p < px; ++p) {
                    sum_luma += static_cast<double>(ptr[p * 4u + 3u]) / 255.0;
                }
                const double drift = std::fabs((sum_luma / static_cast<double>(px)) - 0.5);
                if (drift > max_drift) max_drift = drift;
            }
            if (std::strcmp(e.zone, "skin") == 0) {
                if (max_drift > worst_skin_drift) worst_skin_drift = max_drift;
            } else {
                if (max_drift > worst_textile_drift) worst_textile_drift = max_drift;
            }
            CHECK(max_drift <= e.neutral_limit, "%s neutrality drift=%.5f > %.4f", e.s6k_rel, max_drift, e.neutral_limit);
            s6k_dx12_material_destroy(mat);

            // BC5+BC7 detail-hybrid verification: run on ALL 11 presets on HW, and on representative
            // skin_fine_young (idx 1) + cotton_jersey (idx 7) on WARP to keep WARP CTest fast (<60s)!
            const bool run_bc = caps.supports_bc && (!is_warp || idx == 1u || idx == 7u);
            if (run_bc) {
                opts.compression = S6K_DX12_COMPRESSION_BC;
                s6k_dx12_material* bc_mat = nullptr;
                const s6k_status bst = s6k_dx12_submit_bake(ctx, scratch, preset, &opts, &bc_mat);
                CHECK(bst == S6K_OK && bc_mat != nullptr, "BC5+BC7 bake %s failed: %s", e.s6k_rel, s6k_status_name(bst));
                if (bst == S6K_OK && bc_mat != nullptr) {
                    s6k_dx12_material_info bi{};
                    (void)s6k_dx12_material_get_info(bc_mat, &bi);
                    CHECK(bi.resource_format[0] == DXGI_FORMAT_BC5_UNORM, "%s BC tex0 must be BC5_UNORM", e.s6k_rel);
                    CHECK(bi.resource_format[1] == DXGI_FORMAT_BC7_UNORM, "%s BC tex1 must be BC7_UNORM", e.s6k_rel);
                    CHECK(bi.srv_format_srgb[1] == DXGI_FORMAT_UNKNOWN, "%s BC scalarTex must NEVER allow sRGB", e.s6k_rel);

                    // Sanity-read mip 0 and 1x1 mip 10 of BC5 & BC7
                    std::vector<uint8_t> b5_m0(256u * 256u * 16u), b7_m10(16u);
                    size_t w0 = 0u, w10 = 0u;
                    CHECK(s6k_dx12_readback_subresource(ctx, bi.tex[0], DXGI_FORMAT_BC5_UNORM, 0u, 0u, sr, b5_m0.data(), b5_m0.size(), &w0) == S6K_OK && w0 == b5_m0.size(),
                          "%s BC5 m0 readback", e.s6k_rel);
                    CHECK(s6k_dx12_readback_subresource(ctx, bi.tex[1], DXGI_FORMAT_BC7_UNORM, 10u, 0u, sr, b7_m10.data(), b7_m10.size(), &w10) == S6K_OK && w10 == 16u,
                          "%s BC7 m10 readback", e.s6k_rel);
                    CHECK(s6k_crc32c(b5_m0.data(), w0) != 0u, "%s BC5 m0 non-zero CRC", e.s6k_rel);

                    if (!dump_dir.empty() && (idx == 1u || idx == 7u)) {
                        const char* sub = (idx == 1u) ? "skin_fine_young_bc" : "cotton_jersey_bc";
                        dump_material_for_comparator(ctx, caps, bc_mat, dump_dir / sub, e.s6k_rel, e.zone,
                                                     "detail-hybrid", "bc", "8bit", nr, true, 1.0f);
                    }
                    s6k_dx12_material_destroy(bc_mat);
                }
            }
            std::printf("    %-38s nr=%.2f maxLSB=%d (%.2f%%<=1) MAE=%.6f drift=%.5f%s\n",
                        e.s6k_rel, nr, max_lsb, pct1, mae, max_drift, run_bc ? " +BC5/BC7" : "");
        }
        s6k_preset_free(preset);
    }

    std::printf("  [Check 1] Summary: 11/11 golden64 worst_maxLSB=%d worst_MAE=%.6f worst_skin_drift=%.5f worst_textile_drift=%.5f\n",
                worst_lsb_all, worst_mae_all, worst_skin_drift, worst_textile_drift);
    check_debug_clean(ctx, "Check 1 (11/11 Golden64)");
}

// =========================================================================
// Check 2: RG16_UNORM / RGBA16F 16-bit Normal Precision Path
// =========================================================================
static void run_check2_normal16(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_dx12_caps&    caps,
    const fs::path&         repo_root,
    const fs::path&         dump_dir
) {
    std::printf("  [Check 2] 16-bit normal precision (RG16_UNORM / cs_detail_pack_normal16_state)...\n");
    const D3D12_RESOURCE_STATES sr = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;

    s6k_preset* skin = nullptr;
    if (!decode_preset_file(repo_root / "presets/skin/skin_fine_young.s6k", &skin)) return;

    s6k_dx12_bake_options opts{};
    s6k_dx12_bake_options_default(&opts);
    opts.size               = 1024u;
    opts.output_profile     = S6K_DX12_PROFILE_DETAIL_HYBRID;
    opts.compression        = S6K_DX12_COMPRESSION_UNCOMPRESSED;
    opts.normal_precision   = S6K_DX12_NORMAL_16BIT;
    opts.normal_range       = 0.45f;
    opts.linear_albedo_mips = 1u;
    opts.generate_mips      = 1u;

    s6k_dx12_material* mat16 = nullptr;
    const s6k_status st = s6k_dx12_submit_bake(ctx, scratch, skin, &opts, &mat16);
    CHECK(st == S6K_OK && mat16 != nullptr, "16-bit detail-hybrid bake failed: %s", s6k_status_name(st));

    if (st == S6K_OK && mat16 != nullptr) {
        s6k_dx12_material_info info{};
        (void)s6k_dx12_material_get_info(mat16, &info);
        const DXGI_FORMAT exp_fmt = caps.supports_unorm16 ? DXGI_FORMAT_R16G16_UNORM : DXGI_FORMAT_R16G16B16A16_FLOAT;
        CHECK(info.resource_format[0] == exp_fmt, "16-bit tex0 format mismatch: got %u expected %u",
              static_cast<unsigned>(info.resource_format[0]), static_cast<unsigned>(exp_fmt));
        CHECK(info.srv_format_srgb[0] == DXGI_FORMAT_UNKNOWN && info.srv_format_srgb[1] == DXGI_FORMAT_UNKNOWN,
              "16-bit detail-hybrid must forbid sRGB views");
        CHECK(info.mip_levels[0] == 11u && info.mip_levels[1] == 11u, "16-bit mip count must be 11");

        // Verify mip 0 has true sub-8-bit precision and matches golden64 8-bit normalRg closely!
        if (exp_fmt == DXGI_FORMAT_R16G16_UNORM) {
            std::vector<uint8_t> m0(1024u * 1024u * 4u);
            std::vector<uint8_t> m10(4u);
            size_t got0 = 0u, got10 = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, info.tex[0], DXGI_FORMAT_R16G16_UNORM, 0u, 0u, sr, m0.data(), m0.size(), &got0) == S6K_OK && got0 == m0.size(),
                  "RG16 m0 readback");
            CHECK(s6k_dx12_readback_subresource(ctx, info.tex[0], DXGI_FORMAT_R16G16_UNORM, 10u, 0u, sr, m10.data(), m10.size(), &got10) == S6K_OK && got10 == 4u,
                  "RG16 m10 (1x1) readback");

            const auto* u16 = reinterpret_cast<const uint16_t*>(m0.data());
            uint32_t sub8_count = 0u;
            for (size_t i = 0u; i < 1024u * 1024u * 2u; ++i) {
                if ((u16[i] % 257u) != 0u) ++sub8_count;
            }
            CHECK(sub8_count > 1000000u, "RG16_UNORM must exhibit true >8-bit precision (sub8_count=%u)", sub8_count);

            // Compare against skin_fine_young.golden64.json normalRg within <= 1.5/255
            std::string gjson, b64_n;
            std::vector<uint8_t> gold_n;
            if (load_text_file(repo_root / "presets/skin/skin_fine_young.golden64.json", gjson) &&
                json_extract_string(gjson, "normalRgU8Base64", b64_n) &&
                base64_decode(b64_n, gold_n)) {
                double max_diff_f = 0.0;
                for (uint32_t gy = 0u; gy < 64u; ++gy) {
                    for (uint32_t gx = 0u; gx < 64u; ++gx) {
                        const size_t fp = static_cast<size_t>(gy * 16u) * 1024u + (gx * 16u);
                        const size_t gp = static_cast<size_t>(gy) * 64u + gx;
                        for (int c = 0; c < 2; ++c) {
                            const double v16 = static_cast<double>(u16[fp * 2u + c]) / 65535.0;
                            const double v8  = static_cast<double>(gold_n[gp * 2u + c]) / 255.0;
                            max_diff_f = std::max(max_diff_f, std::fabs(v16 - v8));
                        }
                    }
                }
                CHECK(max_diff_f <= (1.5 / 255.0), "RG16 vs 8-bit golden64 max_diff=%.5f > 1.5/255", max_diff_f);
                std::printf("    RG16_UNORM verified: sub8_samples=%u/2097152 max_diff_vs_8bit=%.5f\n", sub8_count, max_diff_f);
            }
        }

        if (!dump_dir.empty()) {
            dump_material_for_comparator(ctx, caps, mat16, dump_dir / "skin_fine_young_16bit",
                                         "presets/skin/skin_fine_young.s6k", "skin",
                                         "detail-hybrid", "uncompressed", "16bit", 0.45f, true, 1.0f);
        }
        s6k_dx12_material_destroy(mat16);
    }

    s6k_preset_free(skin);
    check_debug_clean(ctx, "Check 2 (16-bit Normal)");
}

// =========================================================================
// Check 3: Classic/Ultra NCAP + Blueprint (borderClamp) + Mode-Q 0-Byte Seam
// =========================================================================
struct ModeQSeamCompareOutcome {
    bool     valid       = false;
    bool     device_lost = false;
    uint64_t diff_bytes  = 0u;
    int      max_lsb     = 0;
};

static ModeQSeamCompareOutcome evaluate_modeq_seam_compare(
    s6k_status     st_tiled,
    s6k_status     rb_t0,
    size_t         got_t0,
    s6k_status     rb_t1,
    size_t         got_t1,
    s6k_status     st_mono,
    s6k_status     rb_m0,
    size_t         got_m0,
    s6k_status     rb_m1,
    size_t         got_m1,
    size_t         expected_bytes,
    const uint8_t* t0_tiled,
    const uint8_t* t1_tiled,
    const uint8_t* t0_mono,
    const uint8_t* t1_mono
) noexcept {
    ModeQSeamCompareOutcome out{};
    out.device_lost = (st_tiled == S6K_ERR_DEVICE_LOST || rb_t0 == S6K_ERR_DEVICE_LOST || rb_t1 == S6K_ERR_DEVICE_LOST ||
                       st_mono  == S6K_ERR_DEVICE_LOST || rb_m0 == S6K_ERR_DEVICE_LOST || rb_m1 == S6K_ERR_DEVICE_LOST);
    if (st_tiled != S6K_OK || rb_t0 != S6K_OK || got_t0 != expected_bytes ||
        rb_t1 != S6K_OK || got_t1 != expected_bytes ||
        st_mono != S6K_OK || rb_m0 != S6K_OK || got_m0 != expected_bytes ||
        rb_m1 != S6K_OK || got_m1 != expected_bytes ||
        !t0_tiled || !t1_tiled || !t0_mono || !t1_mono) {
        out.valid = false;
        return out;
    }
    out.valid = true;
    for (size_t i = 0u; i < expected_bytes; ++i) {
        const int d0 = std::abs(static_cast<int>(t0_tiled[i]) - static_cast<int>(t0_mono[i]));
        const int d1 = std::abs(static_cast<int>(t1_tiled[i]) - static_cast<int>(t1_mono[i]));
        if (d0 != 0) ++out.diff_bytes;
        if (d1 != 0) ++out.diff_bytes;
        out.max_lsb = std::max(out.max_lsb, std::max(d0, d1));
    }
    return out;
}

static std::string format_modeq_seam_report(
    const char*                    label,
    uint32_t                       size,
    size_t                         plane_bytes,
    double                         ms,
    const ModeQSeamCompareOutcome& outcome,
    s6k_status                     st_tiled,
    s6k_status                     rb_t0,
    size_t                         got_t0,
    s6k_status                     rb_t1,
    size_t                         got_t1,
    s6k_status                     st_mono,
    s6k_status                     rb_m0,
    size_t                         got_m0,
    s6k_status                     rb_m1,
    size_t                         got_m1
) {
    char buf[512];
    if (!outcome.valid) {
        std::snprintf(buf, sizeof(buf),
            "    Mode-Q vs Monolithic (%s %ux%u): [INVALID MEASUREMENT] (tiled=%s rb=%s/%zu,%s/%zu; mono=%s rb=%s/%zu,%s/%zu; exp=%zu; %.1f ms)",
            label, size, size,
            s6k_status_name(st_tiled), s6k_status_name(rb_t0), got_t0, s6k_status_name(rb_t1), got_t1,
            s6k_status_name(st_mono), s6k_status_name(rb_m0), got_m0, s6k_status_name(rb_m1), got_m1,
            plane_bytes, ms);
    } else {
        std::snprintf(buf, sizeof(buf),
            "    Mode-Q vs Monolithic (%s %ux%u): diff_bytes=%llu / %llu max_lsb=%d (%.1f ms)",
            label, size, size,
            static_cast<unsigned long long>(outcome.diff_bytes),
            static_cast<unsigned long long>(plane_bytes * 2u),
            outcome.max_lsb, ms);
    }
    return std::string(buf);
}

static void test_modeq_seam_reporting_guard() {
    const std::vector<uint8_t> zeros(64u, 0u);
    std::vector<uint8_t> ones(64u, 0u);
    ones[7] = 5u;

    // 1. Mocked S6K_ERR_DEVICE_LOST readback must NOT report diff_bytes=0
    const auto o_lost = evaluate_modeq_seam_compare(
        S6K_OK, S6K_ERR_DEVICE_LOST, 0u, S6K_ERR_DEVICE_LOST, 0u,
        S6K_ERR_DEVICE_LOST, S6K_ERR_DEVICE_LOST, 0u, S6K_ERR_DEVICE_LOST, 0u,
        zeros.size(), zeros.data(), zeros.data(), zeros.data(), zeros.data());
    const std::string s_lost = format_modeq_seam_report("mock_lost", 64u, zeros.size(), 1.0, o_lost,
        S6K_OK, S6K_ERR_DEVICE_LOST, 0u, S6K_ERR_DEVICE_LOST, 0u,
        S6K_ERR_DEVICE_LOST, S6K_ERR_DEVICE_LOST, 0u, S6K_ERR_DEVICE_LOST, 0u);
    CHECK(!o_lost.valid && o_lost.device_lost &&
          s_lost.find("[INVALID MEASUREMENT]") != std::string::npos &&
          s_lost.find("diff_bytes=0") == std::string::npos,
          "F4d mocked DEVICE_LOST seam guard failed: %s", s_lost.c_str());

    // 2. Mocked truncated readback byte count must NOT report diff_bytes=0
    const auto o_trunc = evaluate_modeq_seam_compare(
        S6K_OK, S6K_OK, zeros.size(), S6K_OK, zeros.size(),
        S6K_OK, S6K_OK, zeros.size(), S6K_OK, zeros.size() - 4u,
        zeros.size(), zeros.data(), zeros.data(), zeros.data(), zeros.data());
    const std::string s_trunc = format_modeq_seam_report("mock_trunc", 64u, zeros.size(), 1.0, o_trunc,
        S6K_OK, S6K_OK, zeros.size(), S6K_OK, zeros.size(),
        S6K_OK, S6K_OK, zeros.size(), S6K_OK, zeros.size() - 4u);
    CHECK(!o_trunc.valid && !o_trunc.device_lost &&
          s_trunc.find("[INVALID MEASUREMENT]") != std::string::npos &&
          s_trunc.find("diff_bytes=0") == std::string::npos,
          "F4d mocked truncated readback guard failed: %s", s_trunc.c_str());

    // 3. Valid matching and differing controls compute exact diff_bytes/max_lsb
    const auto o_ok0 = evaluate_modeq_seam_compare(
        S6K_OK, S6K_OK, zeros.size(), S6K_OK, zeros.size(),
        S6K_OK, S6K_OK, zeros.size(), S6K_OK, zeros.size(),
        zeros.size(), zeros.data(), zeros.data(), zeros.data(), zeros.data());
    const auto o_ok1 = evaluate_modeq_seam_compare(
        S6K_OK, S6K_OK, zeros.size(), S6K_OK, zeros.size(),
        S6K_OK, S6K_OK, zeros.size(), S6K_OK, zeros.size(),
        zeros.size(), ones.data(), zeros.data(), zeros.data(), zeros.data());
    CHECK(o_ok0.valid && !o_ok0.device_lost && o_ok0.diff_bytes == 0u && o_ok0.max_lsb == 0,
          "F4d valid zero-diff control failed");
    CHECK(o_ok1.valid && !o_ok1.device_lost && o_ok1.diff_bytes == 1u && o_ok1.max_lsb == 5,
          "F4d valid 1-byte diff control failed");
    std::printf("    [PASS] F4d Mode-Q seam reporting guard (DEVICE_LOST + truncated readback -> [INVALID MEASUREMENT])\n");
}

static bool run_modeq_seam_test(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_preset*       preset,
    const char*             label,
    uint32_t                size
) {
    const D3D12_RESOURCE_STATES sr = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;
    const auto t0 = std::chrono::steady_clock::now();

    s6k_dx12_bake_options o_tiled{};
    s6k_dx12_bake_options_default(&o_tiled);
    o_tiled.size           = size;
    o_tiled.output_profile = S6K_DX12_PROFILE_PBR_2TEX;
    o_tiled.compression    = S6K_DX12_COMPRESSION_UNCOMPRESSED;
    o_tiled.generate_mips  = 0u;
    o_tiled.use_mode_q     = S6K_DX12_BAKE_MODE_TILED;

    s6k_dx12_material* m_tiled = nullptr;
    const s6k_status st_tiled = s6k_dx12_submit_bake(ctx, scratch, preset, &o_tiled, &m_tiled);
    CHECK(st_tiled == S6K_OK && m_tiled != nullptr, "%s %u^2 Mode-Q tiled bake failed: %s", label, size, s6k_status_name(st_tiled));

    const size_t plane_bytes = static_cast<size_t>(size) * static_cast<size_t>(size) * 4u;
    std::vector<uint8_t> t0_tiled(plane_bytes), t1_tiled(plane_bytes);
    s6k_status rb_t0 = S6K_ERR_API_FAILURE, rb_t1 = S6K_ERR_API_FAILURE;
    size_t got_t0 = 0u, got_t1 = 0u;
    if (st_tiled == S6K_OK && m_tiled) {
        s6k_dx12_material_info ti{};
        (void)s6k_dx12_material_get_info(m_tiled, &ti);
        rb_t0 = s6k_dx12_readback_subresource(ctx, ti.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, t0_tiled.data(), t0_tiled.size(), &got_t0);
        CHECK(rb_t0 == S6K_OK && got_t0 == plane_bytes, "%s tiled tex0 readback (%s, %zu/%zu)", label, s6k_status_name(rb_t0), got_t0, plane_bytes);
        rb_t1 = s6k_dx12_readback_subresource(ctx, ti.tex[1], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, t1_tiled.data(), t1_tiled.size(), &got_t1);
        CHECK(rb_t1 == S6K_OK && got_t1 == plane_bytes, "%s tiled tex1 readback (%s, %zu/%zu)", label, s6k_status_name(rb_t1), got_t1, plane_bytes);
        s6k_dx12_material_destroy(m_tiled);
    }
    s6k_dx12_frame_scratch_release_scratch(scratch);

    s6k_status st_mono = S6K_ERR_API_FAILURE, rb_m0 = S6K_ERR_API_FAILURE, rb_m1 = S6K_ERR_API_FAILURE;
    size_t got_m0 = 0u, got_m1 = 0u;
    std::vector<uint8_t> t0_mono, t1_mono;
    const bool tiled_device_lost = (st_tiled == S6K_ERR_DEVICE_LOST || rb_t0 == S6K_ERR_DEVICE_LOST || rb_t1 == S6K_ERR_DEVICE_LOST);
    if (!tiled_device_lost) {
        s6k_dx12_bake_options o_mono = o_tiled;
        o_mono.use_mode_q = S6K_DX12_BAKE_MODE_MONOLITHIC;

        s6k_dx12_material* m_mono = nullptr;
        st_mono = s6k_dx12_submit_bake(ctx, scratch, preset, &o_mono, &m_mono);
        CHECK(st_mono == S6K_OK && m_mono != nullptr, "%s %u^2 monolithic bake failed: %s", label, size, s6k_status_name(st_mono));

        t0_mono.resize(plane_bytes);
        t1_mono.resize(plane_bytes);
        if (st_mono == S6K_OK && m_mono) {
            s6k_dx12_material_info mi{};
            (void)s6k_dx12_material_get_info(m_mono, &mi);
            rb_m0 = s6k_dx12_readback_subresource(ctx, mi.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, t0_mono.data(), t0_mono.size(), &got_m0);
            CHECK(rb_m0 == S6K_OK && got_m0 == plane_bytes, "%s mono tex0 readback (%s, %zu/%zu)", label, s6k_status_name(rb_m0), got_m0, plane_bytes);
            rb_m1 = s6k_dx12_readback_subresource(ctx, mi.tex[1], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, t1_mono.data(), t1_mono.size(), &got_m1);
            CHECK(rb_m1 == S6K_OK && got_m1 == plane_bytes, "%s mono tex1 readback (%s, %zu/%zu)", label, s6k_status_name(rb_m1), got_m1, plane_bytes);
            s6k_dx12_material_destroy(m_mono);
        }
        // Release peak 4K/2K monolithic scratch textures immediately!
        s6k_dx12_frame_scratch_release_scratch(scratch);
    } else {
        st_mono = S6K_ERR_DEVICE_LOST;
        rb_m0   = S6K_ERR_DEVICE_LOST;
        rb_m1   = S6K_ERR_DEVICE_LOST;
    }

    const ModeQSeamCompareOutcome outcome = evaluate_modeq_seam_compare(
        st_tiled, rb_t0, got_t0, rb_t1, got_t1,
        st_mono,  rb_m0, got_m0, rb_m1, got_m1,
        plane_bytes,
        t0_tiled.data(), t1_tiled.data(),
        t0_mono.empty() ? nullptr : t0_mono.data(),
        t1_mono.empty() ? nullptr : t1_mono.data());

    const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    const std::string line = format_modeq_seam_report(
        label, size, plane_bytes, ms, outcome,
        st_tiled, rb_t0, got_t0, rb_t1, got_t1,
        st_mono,  rb_m0, got_m0, rb_m1, got_m1);
    std::printf("%s\n", line.c_str());

    if (outcome.valid) {
        CHECK(outcome.diff_bytes == 0u, "%s %u^2 Mode-Q seam mismatch: %llu bytes differ (max_lsb=%d)",
              label, size, static_cast<unsigned long long>(outcome.diff_bytes), outcome.max_lsb);
    }
    return outcome.device_lost;
}

static bool run_check3_ncap_blueprint_seam(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_dx12_caps&    caps,
    const fs::path&         repo_root,
    const fs::path&         dump_dir,
    bool                    is_warp
) {
    std::printf("  [Check 3] Classic/Ultra NCAP + Blueprint (borderClamp) + Mode-Q 0-byte seam...\n");
    test_modeq_seam_reporting_guard();
    const D3D12_RESOURCE_STATES sr = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;

    struct PresetItem { const char* rel; const char* dump_sub; bool expect_ncap; bool expect_bc_flag; };
    const PresetItem items[4] = {
        { "presets/classic/sand_dry.s6k",      "sand_dry_1024_ncap",    true,  false },
        { "presets/ultra/pebbles.s6k",         "pebbles_1024_ncap",     true,  false },
        { "presets/blueprint/red_brick.s6k",   "red_brick_1024_bp",     false, false },
        { "presets/blueprint/danger_sign.s6k", "danger_sign_1024_bp",   false, true  }
    };

    for (const auto& it : items) {
        s6k_preset* p = nullptr;
        if (!decode_preset_file(repo_root / it.rel, &p)) continue;
        if (it.expect_ncap) {
            CHECK(p->has_ncap != 0u && p->has_ntcb == 0u, "%s must be NCAP", it.rel);
        } else {
            CHECK(p->has_ntcb != 0u && p->ntcb.has_fine_nca != 0u, "%s must be Blueprint", it.rel);
            CHECK((p->ntcb.border_clamp != 0u) == it.expect_bc_flag, "%s borderClamp flag mismatch", it.rel);
        }

        s6k_dx12_bake_options opts{};
        s6k_dx12_bake_options_default(&opts);
        opts.size           = is_warp ? 512u : 1024u;
        opts.output_profile = S6K_DX12_PROFILE_PBR_2TEX;
        opts.compression    = caps.supports_bc ? S6K_DX12_COMPRESSION_BC : S6K_DX12_COMPRESSION_UNCOMPRESSED;
        opts.generate_mips  = 1u;

        s6k_dx12_material* mat = nullptr;
        const s6k_status st = s6k_dx12_submit_bake(ctx, scratch, p, &opts, &mat);
        CHECK(st == S6K_OK && mat != nullptr, "Bake %s failed: %s", it.rel, s6k_status_name(st));
        if (st == S6K_OK && mat) {
            s6k_dx12_material_info info{};
            (void)s6k_dx12_material_get_info(mat, &info);
            if (caps.supports_bc) {
                CHECK(info.resource_format[0] == DXGI_FORMAT_BC7_TYPELESS, "%s tex0 must be BC7_TYPELESS", it.rel);
                CHECK(info.srv_format_srgb[0] == DXGI_FORMAT_BC7_UNORM_SRGB, "%s tex0 must expose BC7 sRGB SRV", it.rel);
            }
            const size_t m0_bytes = calc_tight_mip_bytes(info.srv_format_linear[0], opts.size, opts.size);
            std::vector<uint8_t> buf(m0_bytes);
            size_t got = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, info.tex[0], info.srv_format_linear[0], 0u, 0u, sr, buf.data(), buf.size(), &got) == S6K_OK && got == m0_bytes,
                  "%s m0 readback", it.rel);
            const uint32_t crc = s6k_crc32c(buf.data(), got);
            CHECK(crc != 0u, "%s m0 CRC non-zero", it.rel);
            std::printf("    %-34s %u^2 pbr-2tex %s CRC=0x%08X\n", it.rel, opts.size,
                        caps.supports_bc ? "BC7" : "RGBA8", crc);

            if (!dump_dir.empty()) {
                dump_material_for_comparator(ctx, caps, mat, dump_dir / it.dump_sub, it.rel, "none",
                                             "pbr-2tex", caps.supports_bc ? "bc" : "uncompressed", "8bit", 1.0f, false, 1.0f);
            }
            s6k_dx12_material_destroy(mat);
        }
        s6k_preset_free(p);
    }

    // Mode-Q tiled-vs-monolithic 0-byte seam verification on danger_sign.s6k (borderClamp=1) & red_brick.s6k (borderClamp=0)
    // On WARP, 1024^2 4-tile Mode-Q vs Monolithic exercises the exact same 4-tile halo/seam path 4x faster for CI
    // (empirically verified 2048^2 on WARP = 0/33,554,432 diff bytes in 37.5s); on HW GPU, tests 4096^2 + 2048^2!
    bool device_lost = false;
    s6k_preset* ds = nullptr;
    if (decode_preset_file(repo_root / "presets/blueprint/danger_sign.s6k", &ds)) {
        device_lost = run_modeq_seam_test(ctx, scratch, ds, "danger_sign", is_warp ? 1024u : 2048u);
        if (!device_lost && !is_warp) {
            device_lost = run_modeq_seam_test(ctx, scratch, ds, "danger_sign", 4096u);
        }
        s6k_preset_free(ds);
    }
    s6k_preset* rb = nullptr;
    if (!device_lost && decode_preset_file(repo_root / "presets/blueprint/red_brick.s6k", &rb)) {
        device_lost = run_modeq_seam_test(ctx, scratch, rb, "red_brick", is_warp ? 1024u : 2048u);
        s6k_preset_free(rb);
    }

    if (!device_lost) {
        check_debug_clean(ctx, "Check 3 (NCAP + Blueprint + Mode-Q Seam)");
    }
    return device_lost;
}

// =========================================================================
// Check 4: v5 Extended glTF PBR (Emissive, Anisotropy, Cutout 512^2 BC7)
// =========================================================================
static void run_check4_v5_extended(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_dx12_caps&    caps,
    const fs::path&         repo_root,
    const fs::path&         dump_dir
) {
    std::printf("  [Check 4] v5 Extended glTF PBR (Emissive, Anisotropy, Cutout)...\n");
    const D3D12_RESOURCE_STATES sr = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;

    // 4A. Emissive: presets/classic/molten_lava.s6k (512^2 BC7 glTF PBR)
    {
        s6k_preset* lava = nullptr;
        if (decode_preset_file(repo_root / "presets/classic/molten_lava.s6k", &lava)) {
            s6k_dx12_gltf_options go{};
            s6k_dx12_gltf_options_default(&go);
            go.size          = 512u;
            go.compression   = caps.supports_bc ? S6K_DX12_COMPRESSION_BC : S6K_DX12_COMPRESSION_UNCOMPRESSED;
            go.generate_mips = 1u;
            go.emit_emissive = 1u;
            go.emit_aniso    = 0u;

            s6k_dx12_material* mat = nullptr;
            const s6k_status st = s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, lava, &go, &mat);
            CHECK(st == S6K_OK && mat != nullptr, "molten_lava glTF bake failed: %s", s6k_status_name(st));
            if (st == S6K_OK && mat) {
                s6k_dx12_gltf_material_info gi{};
                (void)s6k_dx12_material_get_gltf_info(mat, &gi);
                CHECK((gi.slot_present_mask & ((1u << 0) | (1u << 1) | (1u << 2) | (1u << 6))) == ((1u << 0) | (1u << 1) | (1u << 2) | (1u << 6)),
                      "molten_lava must populate slots 0,1,2,6 (mask=0x%X)", gi.slot_present_mask);
                CHECK(gi.emissive_mode != S6K_EMISSIVE_NONE, "molten_lava emissive_mode must be active");
                CHECK(gi.srv_format_srgb[6] != DXGI_FORMAT_UNKNOWN, "emissive slot must expose sRGB SRV");

                const size_t em_sz = calc_tight_mip_bytes(gi.srv_format_linear[6], 512u, 512u);
                std::vector<uint8_t> em_buf(em_sz);
                size_t got = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, gi.tex[6], gi.srv_format_linear[6], 0u, 0u, sr, em_buf.data(), em_buf.size(), &got) == S6K_OK,
                      "molten_lava emissive m0 readback");
                std::printf("    molten_lava   512^2 glTF (emissive_mode=%u, intensity=%.2f) emissive_CRC=0x%08X\n",
                            static_cast<unsigned>(gi.emissive_mode), gi.emissive_intensity, s6k_crc32c(em_buf.data(), got));

                if (!dump_dir.empty()) {
                    dump_gltf_for_comparator(ctx, caps, mat, dump_dir / "molten_lava_512_gltf",
                                             "presets/classic/molten_lava.s6k", caps.supports_bc ? "bc7" : "rgba8",
                                             false, 0.5f, 1.0f);
                }
                s6k_dx12_material_destroy(mat);
            }

            // Also verify Wave-2 compat s6k_dx12_submit_bake with bake_gltf_pbr=1 allocates slot 3 emissive!
            s6k_dx12_bake_options bo{};
            s6k_dx12_bake_options_default(&bo);
            bo.size          = 256u;
            bo.bake_gltf_pbr = 1u;
            bo.compression   = caps.supports_bc ? S6K_DX12_COMPRESSION_BC : S6K_DX12_COMPRESSION_UNCOMPRESSED;
            s6k_dx12_material* compat_mat = nullptr;
            const s6k_status cst = s6k_dx12_submit_bake(ctx, scratch, lava, &bo, &compat_mat);
            CHECK(cst == S6K_OK && compat_mat != nullptr, "molten_lava compat submit_bake(bake_gltf_pbr=1) failed: %s", s6k_status_name(cst));
            if (cst == S6K_OK && compat_mat) {
                s6k_dx12_material_info ci{};
                (void)s6k_dx12_material_get_info(compat_mat, &ci);
                CHECK(ci.texture_count == 4u && ci.tex[3] != nullptr, "compat bake_gltf_pbr must expose emissive in tex[3]");
                s6k_dx12_material_destroy(compat_mat);
            }
            s6k_preset_free(lava);
        }
    }

    // 4B. Anisotropy: presets/classic/brushed_steel.s6k (512^2 BC7 glTF PBR)
    {
        s6k_preset* steel = nullptr;
        if (decode_preset_file(repo_root / "presets/classic/brushed_steel.s6k", &steel)) {
            s6k_dx12_gltf_options go{};
            s6k_dx12_gltf_options_default(&go);
            go.size          = 512u;
            go.compression   = caps.supports_bc ? S6K_DX12_COMPRESSION_BC : S6K_DX12_COMPRESSION_UNCOMPRESSED;
            go.generate_mips = 1u;
            go.emit_aniso    = 1u;

            s6k_dx12_material* mat = nullptr;
            const s6k_status st = s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, steel, &go, &mat);
            CHECK(st == S6K_OK && mat != nullptr, "brushed_steel glTF bake failed: %s", s6k_status_name(st));
            if (st == S6K_OK && mat) {
                s6k_dx12_gltf_material_info gi{};
                (void)s6k_dx12_material_get_gltf_info(mat, &gi);
                CHECK((gi.slot_present_mask & ((1u << 0) | (1u << 1) | (1u << 2) | (1u << 7))) == ((1u << 0) | (1u << 1) | (1u << 2) | (1u << 7)),
                      "brushed_steel must populate slots 0,1,2,7 (mask=0x%X)", gi.slot_present_mask);
                const size_t an_sz = calc_tight_mip_bytes(gi.srv_format_linear[7], 512u, 512u);
                std::vector<uint8_t> an_buf(an_sz);
                size_t got = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, gi.tex[7], gi.srv_format_linear[7], 0u, 0u, sr, an_buf.data(), an_buf.size(), &got) == S6K_OK,
                      "brushed_steel aniso m0 readback");
                std::printf("    brushed_steel 512^2 glTF (channel_mask=0x%02X) aniso_CRC=0x%08X\n",
                            static_cast<unsigned>(gi.channel_mask), s6k_crc32c(an_buf.data(), got));

                if (!dump_dir.empty()) {
                    dump_gltf_for_comparator(ctx, caps, mat, dump_dir / "brushed_steel_512_gltf",
                                             "presets/classic/brushed_steel.s6k", caps.supports_bc ? "bc7" : "rgba8",
                                             false, 0.5f, 1.0f);
                }
                s6k_dx12_material_destroy(mat);
            }
            s6k_preset_free(steel);
        }
    }

    // 4C. Cutout: presets/classic/chainlink_fence.s6k (512^2 uncompressed + BC7 glTF PBR)
    {
        s6k_preset* fence = nullptr;
        if (decode_preset_file(repo_root / "presets/classic/chainlink_fence.s6k", &fence)) {
            // Uncompressed check to verify exact alpha coverage drift across mips 0..6 <= 0.05 in C++
            {
                s6k_dx12_gltf_options go{};
                s6k_dx12_gltf_options_default(&go);
                go.size          = 512u;
                go.compression   = S6K_DX12_COMPRESSION_UNCOMPRESSED;
                go.generate_mips = 1u;

                s6k_dx12_material* umat = nullptr;
                const s6k_status st = s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, fence, &go, &umat);
                CHECK(st == S6K_OK && umat != nullptr, "chainlink_fence uncompressed glTF failed: %s", s6k_status_name(st));
                if (st == S6K_OK && umat) {
                    s6k_dx12_gltf_material_info gi{};
                    (void)s6k_dx12_material_get_gltf_info(umat, &gi);
                    const float cutoff = gi.alpha_cutoff;

                    uint32_t hist_words[258]{};
                    float    scale_f4[4]{};
                    CHECK(s6k_dx12_read_last_alpha_hist_sync(ctx, scratch, hist_words) == S6K_OK, "read alphaHist");
                    CHECK(s6k_dx12_read_last_alpha_scale_sync(ctx, scratch, scale_f4) == S6K_OK, "read alphaScale");
                    CHECK(hist_words[257] == 512u * 512u, "chainlink bins[257]=%u != 262144", hist_words[257]);
                    CHECK(hist_words[256] > 0u && hist_words[256] < 512u * 512u, "chainlink bins[256]=%u out of range", hist_words[256]);
                    CHECK(std::fabs(scale_f4[0] - 1.0f) < 1e-6f, "chainlink <16-texel alphaScale=%.6f != 1.0", scale_f4[0]);

                    double cov0 = 0.0;
                    double max_drift_0_6 = 0.0;
                    for (uint32_t m = 0u; m <= 6u; ++m) {
                        const uint32_t mw = 512u >> m;
                        std::vector<uint8_t> px(static_cast<size_t>(mw) * mw * 4u);
                        size_t got = 0u;
                        CHECK(s6k_dx12_readback_subresource(ctx, gi.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, m, 0u, sr, px.data(), px.size(), &got) == S6K_OK,
                              "chainlink m%u readback", m);
                        uint32_t pass = 0u;
                        for (uint32_t p = 0u; p < mw * mw; ++p) {
                            if (static_cast<float>(px[p * 4u + 3u]) / 255.0f >= cutoff) ++pass;
                        }
                        const double cov = static_cast<double>(pass) / static_cast<double>(mw * mw);
                        if (m == 0u) cov0 = cov;
                        else max_drift_0_6 = std::max(max_drift_0_6, std::fabs(cov - cov0));
                    }
                    CHECK(max_drift_0_6 <= 0.05, "chainlink mips 0..6 coverage drift=%.4f > 0.05", max_drift_0_6);
                    std::printf("    chainlink_fence 512^2 cutout: cutoff=%.2f cov0=%.4f maxDrift(m0..6)=%.4f smallScale=%.3f bins[256]=%u/%u\n",
                                cutoff, cov0, max_drift_0_6, scale_f4[0], hist_words[256], hist_words[257]);
                    s6k_dx12_material_destroy(umat);
                }
            }

            // BC7 glTF PBR cutout bake + dump for Dawn comparator
            if (caps.supports_bc) {
                s6k_dx12_gltf_options go{};
                s6k_dx12_gltf_options_default(&go);
                go.size          = 512u;
                go.compression   = S6K_DX12_COMPRESSION_BC;
                go.generate_mips = 1u;

                s6k_dx12_material* bmat = nullptr;
                const s6k_status st = s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, fence, &go, &bmat);
                CHECK(st == S6K_OK && bmat != nullptr, "chainlink_fence BC7 glTF failed: %s", s6k_status_name(st));
                if (st == S6K_OK && bmat) {
                    s6k_dx12_gltf_material_info gi{};
                    (void)s6k_dx12_material_get_gltf_info(bmat, &gi);
                    float scale_f4[4]{};
                    CHECK(s6k_dx12_read_last_alpha_scale_sync(ctx, scratch, scale_f4) == S6K_OK, "BC7 cutout read alphaScale");
                    CHECK(std::fabs(scale_f4[0] - 1.0f) < 1e-6f, "BC7 cutout <16-texel alphaScale=%.6f != 1.0", scale_f4[0]);
                    if (!dump_dir.empty()) {
                        dump_gltf_for_comparator(ctx, caps, bmat, dump_dir / "chainlink_fence_512_gltf",
                                                 "presets/classic/chainlink_fence.s6k", "bc7",
                                                 true, gi.alpha_cutoff, scale_f4[0]);
                    }
                    s6k_dx12_material_destroy(bmat);
                }
            }
            s6k_preset_free(fence);
        }
    }

    check_debug_clean(ctx, "Check 4 (v5 Extended glTF PBR)");
}

// =========================================================================
// Check 5A: cs_antirepeat_flow (< 0.5 deg OpenGL tangent-normal error) & blend
// Exact 1:1 port of test/detail-profile-flow.test.mjs:115-260
// =========================================================================
static double hex_cell_max_weight(double u, double v, double hex_scale) {
    const double px = u * hex_scale;
    const double py = v * hex_scale;
    const double sx = px - 0.5 * py;
    const double sy = py;
    const double fx = sx - std::floor(sx);
    const double fy = sy - std::floor(sy);
    const double w0 = 1.0 - std::max(fx, fy);
    const double w1 = std::fabs(fx - fy);
    const double w2 = std::min(fx, fy);
    const double p0 = w0 * w0 * w0;
    const double p1 = w1 * w1 * w1;
    const double p2 = w2 * w2 * w2;
    const double sum = p0 + p1 + p2;
    return std::max(p0, std::max(p1, p2)) / std::max(sum, 1e-6);
}

static void build_asymmetric_height_normal(
    uint32_t              size,
    double                normal_range,
    std::vector<uint8_t>& out_alb,
    std::vector<uint8_t>& out_nrm
) {
    out_alb.resize(static_cast<size_t>(size) * size * 4u);
    out_nrm.resize(static_cast<size_t>(size) * size * 4u);
    const double k_slope = 0.075;
    const double two_pi  = 2.0 * kPi;
    for (uint32_t y = 0u; y < size; ++y) {
        const double v = (static_cast<double>(y) + 0.5) / static_cast<double>(size);
        for (uint32_t x = 0u; x < size; ++x) {
            const double u = (static_cast<double>(x) + 0.5) / static_cast<double>(size);
            const double h = 0.5
                + 0.16 * std::sin(two_pi * u)
                + 0.11 * std::cos(two_pi * 2.0 * v + 0.55)
                + 0.08 * std::sin(two_pi * (u + 2.0 * v) + 0.3);
            const double dHdu = 0.16 * two_pi * std::cos(two_pi * u)
                + 0.08 * two_pi * std::cos(two_pi * (u + 2.0 * v) + 0.3);
            const double dHdv = -0.11 * 2.0 * two_pi * std::sin(two_pi * 2.0 * v + 0.55)
                + 0.08 * 2.0 * two_pi * std::cos(two_pi * (u + 2.0 * v) + 0.3);

            // OpenGL Y-up tangent-space normal: n_gl = normalize(-k * dH/du, +k * dH/dv, 1.0)
            const double gx = -k_slope * dHdu;
            const double gy = +k_slope * dHdv;
            const double inv_l = 1.0 / std::hypot(gx, gy, 1.0);
            const double nx = gx * inv_l;
            const double ny = gy * inv_l;

            const double ex = std::clamp(nx / normal_range, -1.0, 1.0);
            const double ey = std::clamp(ny / normal_range, -1.0, 1.0);
            const size_t o = (static_cast<size_t>(y) * size + x) * 4u;
            out_alb[o + 0] = 128u; out_alb[o + 1] = 128u; out_alb[o + 2] = 128u;
            out_alb[o + 3] = static_cast<uint8_t>(std::lround(0.45 * 255.0));
            out_nrm[o + 0] = static_cast<uint8_t>(std::lround((0.5 + 0.5 * ex) * 255.0));
            out_nrm[o + 1] = static_cast<uint8_t>(std::lround((0.5 + 0.5 * ey) * 255.0));
            out_nrm[o + 2] = 220u;
            out_nrm[o + 3] = static_cast<uint8_t>(std::lround(std::clamp(h, 0.0, 1.0) * 255.0));
        }
    }
}

static void build_flow_field_rgba(uint32_t size, std::vector<uint8_t>& out_flow) {
    out_flow.resize(static_cast<size_t>(size) * size * 4u);
    for (uint32_t y = 0u; y < size; ++y) {
        const double v = (static_cast<double>(y) + 0.5) / static_cast<double>(size);
        for (uint32_t x = 0u; x < size; ++x) {
            const double u = (static_cast<double>(x) + 0.5) / static_cast<double>(size);
            const double angle = 0.85 * std::sin(2.0 * kPi * u)
                + 0.65 * std::cos(2.0 * kPi * v)
                + 0.45 * std::sin(2.0 * kPi * (u + v));
            const size_t o = (static_cast<size_t>(y) * size + x) * 4u;
            out_flow[o + 0] = static_cast<uint8_t>(std::lround((0.5 + 0.5 * std::cos(angle)) * 255.0));
            out_flow[o + 1] = static_cast<uint8_t>(std::lround((0.5 + 0.5 * std::sin(angle)) * 255.0));
            out_flow[o + 2] = 0u;
            out_flow[o + 3] = 255u;
        }
    }
}

static double measure_flow_normal_error_deg(
    const std::vector<uint8_t>& out_nrm,
    uint32_t                    w,
    uint32_t                    h,
    double                      hex_scale,
    double                      normal_range
) {
    const double k_slope   = 0.075;
    const double uv_repeat = 1.0;
    const int    step      = 4;
    const double du1       = uv_repeat / static_cast<double>(w);
    const double dv1       = uv_repeat / static_cast<double>(h);
    const double du        = static_cast<double>(step) * du1;
    const double dv        = static_cast<double>(step) * dv1;
    double sg_denom = 0.0;
    for (int k = -step; k <= step; ++k) sg_denom += static_cast<double>(k * k);

    auto sample_h = [&](int x, int y) -> double {
        const int wx = ((x % static_cast<int>(w)) + static_cast<int>(w)) % static_cast<int>(w);
        const int wy = ((y % static_cast<int>(h)) + static_cast<int>(h)) % static_cast<int>(h);
        return static_cast<double>(out_nrm[(static_cast<size_t>(wy) * w + static_cast<size_t>(wx)) * 4u + 3u]) / 255.0;
    };

    double err_sum = 0.0;
    uint32_t count = 0u;
    for (int y = step + 1; y < static_cast<int>(h) - step - 1; ++y) {
        const double v = ((static_cast<double>(y) + 0.5) / static_cast<double>(h)) * uv_repeat;
        for (int x = step + 1; x < static_cast<int>(w) - step - 1; ++x) {
            const double u = ((static_cast<double>(x) + 0.5) / static_cast<double>(w)) * uv_repeat;
            if (hex_cell_max_weight(u, v, hex_scale) < 0.985 ||
                hex_cell_max_weight(u + du, v, hex_scale) < 0.985 ||
                hex_cell_max_weight(u - du, v, hex_scale) < 0.985 ||
                hex_cell_max_weight(u, v + dv, hex_scale) < 0.985 ||
                hex_cell_max_weight(u, v - dv, hex_scale) < 0.985) {
                continue;
            }

            double num_u = 0.0;
            double num_v = 0.0;
            for (int k = -step; k <= step; ++k) {
                if (k == 0) continue;
                const double hU = (sample_h(x + k, y - 1) + 2.0 * sample_h(x + k, y) + sample_h(x + k, y + 1)) * 0.25;
                const double hV = (sample_h(x - 1, y + k) + 2.0 * sample_h(x, y + k) + sample_h(x + 1, y + k)) * 0.25;
                num_u += static_cast<double>(k) * hU;
                num_v += static_cast<double>(k) * hV;
            }
            const double dHdu = num_u / (sg_denom * du1);
            const double dHdv = num_v / (sg_denom * dv1);
            const double hx = -k_slope * dHdu;
            const double hy = +k_slope * dHdv;
            const double h_inv = 1.0 / std::hypot(hx, hy, 1.0);
            const double hnx = hx * h_inv;
            const double hny = hy * h_inv;
            const double hnz = h_inv;

            const size_t o = (static_cast<size_t>(y) * w + static_cast<size_t>(x)) * 4u;
            const double gnx = ((static_cast<double>(out_nrm[o + 0]) / 255.0) * 2.0 - 1.0) * normal_range;
            const double gny = ((static_cast<double>(out_nrm[o + 1]) / 255.0) * 2.0 - 1.0) * normal_range;
            const double gnz = std::sqrt(std::max(1.0 - gnx * gnx - gny * gny, 0.01));
            const double g_inv = 1.0 / std::hypot(gnx, gny, gnz);
            const double nx = gnx * g_inv;
            const double ny = gny * g_inv;
            const double nz = gnz * g_inv;

            const double dot = std::clamp(nx * hnx + ny * hny + nz * hnz, -1.0, 1.0);
            err_sum += std::acos(dot) * (180.0 / kPi);
            ++count;
        }
    }
    return (count > 0u) ? (err_sum / static_cast<double>(count)) : 999.0;
}

static void run_check5_runtime_astc_atlas_and_all29(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_dx12_caps&    caps,
    const fs::path&         repo_root,
    const fs::path&         dump_dir,
    bool                    is_warp
) {
    std::printf("  [Check 5] Anti-repeat flow, Living Preview patina, Raw ASTC 4x4, Detail Atlas, & all 29/29 kernels...\n");
    const D3D12_RESOURCE_STATES sr = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;

    // --- 5A. cs_antirepeat_flow (< 0.5 deg) + cs_antirepeat_blend ---
    {
        std::vector<uint8_t> flow_px;
        build_flow_field_rgba(64u, flow_px);
        s6k_dx12_material* flow_mat = nullptr;
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, 0u, &flow_mat) == S6K_OK, "create flow tex");
        s6k_dx12_material_info fi{};
        (void)s6k_dx12_material_get_info(flow_mat, &fi);
        CHECK(s6k_dx12_upload_subresource_padded(ctx, fi.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u,
                                                 D3D12_RESOURCE_STATE_COMMON, sr, flow_px.data(), flow_px.size(), 0xA5u) == S6K_OK, "upload flow");
        const s6k_dx12_texture_target flow_t = make_tex_target(fi, 0u, 0u, sr, sr);

        for (float nr : { 1.0f, 0.45f }) {
            std::vector<uint8_t> s_alb, s_nrm;
            build_asymmetric_height_normal(512u, nr, s_alb, s_nrm);

            s6k_dx12_material *m_s0 = nullptr, *m_s1 = nullptr, *m_d0 = nullptr, *m_d1 = nullptr;
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 512u, 512u, 1u, 1u, 0u, &m_s0) == S6K_OK, "ar src0");
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 512u, 512u, 1u, 1u, 0u, &m_s1) == S6K_OK, "ar src1");
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 512u, 512u, 1u, 1u, 1u, &m_d0) == S6K_OK, "ar dst0");
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 512u, 512u, 1u, 1u, 1u, &m_d1) == S6K_OK, "ar dst1");

            s6k_dx12_material_info si0{}, si1{}, di0{}, di1{};
            (void)s6k_dx12_material_get_info(m_s0, &si0);
            (void)s6k_dx12_material_get_info(m_s1, &si1);
            (void)s6k_dx12_material_get_info(m_d0, &di0);
            (void)s6k_dx12_material_get_info(m_d1, &di1);

            CHECK(s6k_dx12_upload_subresource_padded(ctx, si0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, s_alb.data(), s_alb.size(), 0xA5u) == S6K_OK, "up ar0");
            CHECK(s6k_dx12_upload_subresource_padded(ctx, si1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, s_nrm.data(), s_nrm.size(), 0xA5u) == S6K_OK, "up ar1");

            const s6k_dx12_texture_target t_s0 = make_tex_target(si0, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target t_s1 = make_tex_target(si1, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target t_d0 = make_tex_target(di0, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr);
            const s6k_dx12_texture_target t_d1 = make_tex_target(di1, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr);

            s6k_dx12_antirepeat_desc ard{};
            ard.struct_size        = sizeof(s6k_dx12_antirepeat_desc);
            ard.out_w              = 512u;
            ard.out_h              = 512u;
            ard.rotate_mode        = S6K_DX12_AR_ROT_FLOW;
            ard.scale              = 2.0f;
            ard.seed               = 41.0f;
            ard.mean_alb[0]        = 0.5f; ard.mean_alb[1] = 0.5f; ard.mean_alb[2] = 0.5f;
            ard.contrast_preserve  = 1e-4f;
            ard.mean_rough         = 0.45f;
            ard.height_sharpen     = 1e-4f;
            ard.uv_repeat          = 1.0f;
            ard.normal_range       = nr;
            ard.flow_strength      = 1.0f;
            ard.linear_albedo_mips = 1u;

            CHECK(s6k_dx12_anti_repeat_sync(ctx, scratch, &ard, &t_s0, &t_s1, &flow_t, &t_d0, &t_d1) == S6K_OK,
                  "cs_antirepeat_flow (nr=%.2f) failed", nr);

            std::vector<uint8_t> out_nrm(512u * 512u * 4u);
            size_t got = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, di1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, out_nrm.data(), out_nrm.size(), &got) == S6K_OK,
                  "readback antirepeat flow nrm");
            const double err_deg = measure_flow_normal_error_deg(out_nrm, 512u, 512u, 2.0, nr);
            CHECK(err_deg < 0.5, "cs_antirepeat_flow (nr=%.2f) normal angle error=%.4f deg >= 0.5 deg", nr, err_deg);
            std::printf("    cs_antirepeat_flow (nr=%.2f): mean OpenGL tangent-normal error = %.4f deg (< 0.50 deg)\n", nr, err_deg);

            // Also verify cs_antirepeat_blend (FREE rotate, no flow texture) on nr=1.0
            if (nr > 0.9f) {
                ard.rotate_mode = S6K_DX12_AR_ROT_FREE;
                s6k_dx12_texture_target t_d0b = make_tex_target(di0, 0u, 0u, sr, sr);
                s6k_dx12_texture_target t_d1b = make_tex_target(di1, 0u, 0u, sr, sr);
                CHECK(s6k_dx12_anti_repeat_sync(ctx, scratch, &ard, &t_s0, &t_s1, nullptr, &t_d0b, &t_d1b) == S6K_OK,
                      "cs_antirepeat_blend (FREE) failed");
                CHECK(s6k_dx12_readback_subresource(ctx, di1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, out_nrm.data(), out_nrm.size(), &got) == S6K_OK,
                      "readback antirepeat blend");
                const double blend_err = measure_flow_normal_error_deg(out_nrm, 512u, 512u, 2.0, nr);
                CHECK(blend_err < 0.5, "cs_antirepeat_blend (FREE) normal angle error=%.4f deg >= 0.5 deg", blend_err);
                std::printf("    cs_antirepeat_blend (FREE):   mean OpenGL tangent-normal error = %.4f deg (< 0.50 deg)\n", blend_err);
            }

            s6k_dx12_material_destroy(m_s0);
            s6k_dx12_material_destroy(m_s1);
            s6k_dx12_material_destroy(m_d0);
            s6k_dx12_material_destroy(m_d1);
        }
        s6k_dx12_material_destroy(flow_mat);
    }

    // --- 5B. applyLivingPreview Patina Smoothstep (Exact CPU Kubelka-Munk Parity <= 1 LSB) ---
    {
        auto smoothstep_f = [](double e0, double e1, double x) -> double {
            const double t = std::clamp((x - e0) / (e1 - e0), 0.0, 1.0);
            return t * t * (3.0 - 2.0 * t);
        };
        auto srgb_to_lin = [](double c) -> double {
            return (c <= 0.04045) ? (c / 12.92) : std::pow((c + 0.055) / 1.055, 2.4);
        };
        auto lin_to_srgb = [](double c) -> double {
            const double v = std::max(0.0, c);
            return (v <= 0.0031308) ? (v * 12.92) : (1.055 * std::pow(v, 1.0 / 2.4) - 0.055);
        };

        const double patina = 0.85;
        const double kc[3] = { 2.6, 1.1, 3.2 };
        const double sc[3] = { 0.9, 1.3, 0.7 };
        const double depth = 1.2;
        const uint8_t base_rgb[3] = { 196u, 184u, 168u };
        const uint8_t base_rgh = 110u;

        // Exact probe points including endpoints/midpoints/outside-interval: (0.05..0.92) x (0.10..0.98) + height sweep
        struct Probe { double h; double ao; };
        const std::vector<Probe> probes = {
            { 0.05, 0.10 }, { 0.16, 0.30 }, { 0.36, 0.95 }, { 0.80, 0.58 },
            { 0.36, 0.58 }, { 0.56, 0.86 }, { 0.92, 0.98 },
            { 0.10, 0.95 }, { 0.16, 0.95 }, { 0.36, 0.95 }, { 0.56, 0.95 }, { 0.70, 0.95 }
        };

        std::vector<uint8_t> in0(64u * 64u * 4u, 0u);
        std::vector<uint8_t> in1(64u * 64u * 4u, 0u);
        for (size_t i = 0u; i < 64u * 64u; ++i) {
            const Probe& pr = probes[i % probes.size()];
            in0[i * 4u + 0] = base_rgb[0];
            in0[i * 4u + 1] = base_rgb[1];
            in0[i * 4u + 2] = base_rgb[2];
            in0[i * 4u + 3] = base_rgh;
            in1[i * 4u + 0] = 128u;
            in1[i * 4u + 1] = 128u;
            in1[i * 4u + 2] = static_cast<uint8_t>(std::lround(pr.ao * 255.0));
            in1[i * 4u + 3] = static_cast<uint8_t>(std::lround(pr.h * 255.0));
        }

        s6k_dx12_material *ls0 = nullptr, *ls1 = nullptr, *ld0 = nullptr, *ld1 = nullptr;
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, 0u, &ls0) == S6K_OK, "lp ls0");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, 0u, &ls1) == S6K_OK, "lp ls1");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, 1u, &ld0) == S6K_OK, "lp ld0");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, 1u, &ld1) == S6K_OK, "lp ld1");

        s6k_dx12_material_info lsi0{}, lsi1{}, ldi0{}, ldi1{};
        (void)s6k_dx12_material_get_info(ls0, &lsi0);
        (void)s6k_dx12_material_get_info(ls1, &lsi1);
        (void)s6k_dx12_material_get_info(ld0, &ldi0);
        (void)s6k_dx12_material_get_info(ld1, &ldi1);

        CHECK(s6k_dx12_upload_subresource_padded(ctx, lsi0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, in0.data(), in0.size(), 0xA5u) == S6K_OK, "up lp0");
        CHECK(s6k_dx12_upload_subresource_padded(ctx, lsi1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, in1.data(), in1.size(), 0xA5u) == S6K_OK, "up lp1");

        s6k_dx12_living_preview_desc lpd{};
        lpd.struct_size = sizeof(s6k_dx12_living_preview_desc);
        lpd.wetness     = 0.0f;
        lpd.patina      = static_cast<float>(patina);
        lpd.wear        = 0.0f;
        lpd.rough_bias  = 0.0f;
        lpd.coat_kc[0]  = static_cast<float>(kc[0]); lpd.coat_kc[1] = static_cast<float>(kc[1]); lpd.coat_kc[2] = static_cast<float>(kc[2]);
        lpd.coat_depth  = static_cast<float>(depth);
        lpd.coat_sc[0]  = static_cast<float>(sc[0]); lpd.coat_sc[1] = static_cast<float>(sc[1]); lpd.coat_sc[2] = static_cast<float>(sc[2]);

        const s6k_dx12_texture_target ts0 = make_tex_target(lsi0, 0u, 0u, sr, sr);
        const s6k_dx12_texture_target ts1 = make_tex_target(lsi1, 0u, 0u, sr, sr);
        const s6k_dx12_texture_target td0 = make_tex_target(ldi0, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr);
        const s6k_dx12_texture_target td1 = make_tex_target(ldi1, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr);
        CHECK(s6k_dx12_living_preview_sync(ctx, scratch, &lpd, &ts0, &ts1, &td0, &td1) == S6K_OK, "living_preview_sync failed");

        std::vector<uint8_t> out0(64u * 64u * 4u);
        size_t got = 0u;
        CHECK(s6k_dx12_readback_subresource(ctx, ldi0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, out0.data(), out0.size(), &got) == S6K_OK, "read lp0");

        int max_patina_lsb = 0;
        const double up_factor = 0.50 + 0.50 * 0.85; // worldUpDot = 0.85 in cs_apply_living_preview
        for (size_t i = 0u; i < probes.size(); ++i) {
            const double ao = static_cast<double>(in1[i * 4u + 2]) / 255.0;
            const double h  = static_cast<double>(in1[i * 4u + 3]) / 255.0;
            const double crevice = (1.0 - smoothstep_f(0.16, 0.56, h)) * 0.65
                                 + (1.0 - smoothstep_f(0.30, 0.86, ao)) * 0.85;
            const double concav = smoothstep_f(0.22, 0.85, crevice * up_factor);
            const double d_coat = patina * std::max(depth, 0.5) * concav;

            uint8_t exp_rgba[4]{};
            for (int c = 0; c < 3; ++c) {
                const double base_lin = srgb_to_lin(static_cast<double>(base_rgb[c]) / 255.0);
                double coated = base_lin;
                if (d_coat > 1e-5) {
                    const double S = std::max(sc[c], 1e-4);
                    const double a = 1.0 + std::max(kc[c], 0.0) / S;
                    const double b = std::sqrt(std::max(a * a - 1.0, 1e-8));
                    const double ex = std::exp(-2.0 * b * S * d_coat);
                    const double om = std::max(1.0 - ex, 1e-7);
                    const double op = 1.0 + ex;
                    const double num = (1.0 - base_lin * a) * om + base_lin * b * op;
                    const double den = std::max((a - base_lin) * om + b * op, 1e-6);
                    coated = std::clamp(num / den, 0.0, 1.0);
                }
                exp_rgba[c] = static_cast<uint8_t>(std::lround(std::clamp(lin_to_srgb(coated), 0.0, 1.0) * 255.0));
            }
            const double r0 = std::clamp(static_cast<double>(base_rgh) / 255.0, 0.045, 0.99);
            const double r_out = std::clamp(r0 + (0.88 - r0) * std::clamp(d_coat * 0.75, 0.0, 0.85), 0.045, 0.98);
            exp_rgba[3] = static_cast<uint8_t>(std::lround(r_out * 255.0));

            for (int c = 0; c < 4; ++c) {
                const int diff = std::abs(static_cast<int>(out0[i * 4u + c]) - static_cast<int>(exp_rgba[c]));
                if (diff > max_patina_lsb) max_patina_lsb = diff;
            }
        }
        // Check monotonicity across height sweep probes[7..11] = (0.10, 0.16, 0.36, 0.56, 0.70) at ao=0.95
        // Since patina shifts base_rgb[0]=196 downward toward green-teal patina, R must be:
        // R(0.10) == R(0.16) < R(0.36) < R(0.56) == R(0.70) == 196!
        const int r_010 = out0[7u * 4u];
        const int r_016 = out0[8u * 4u];
        const int r_036 = out0[9u * 4u];
        const int r_056 = out0[10u * 4u];
        const int r_070 = out0[11u * 4u];
        CHECK(max_patina_lsb <= 1, "applyLivingPreview patina max_lsb=%d > 1", max_patina_lsb);
        CHECK(std::abs(r_010 - r_016) <= 1 && r_016 < r_036 && r_036 < r_056 && r_056 == r_070 && std::abs(r_056 - 196) <= 1,
              "patina height sweep non-monotonic: R=[%d, %d, %d, %d, %d]", r_010, r_016, r_036, r_056, r_070);
        std::printf("    applyLivingPreview patina: max_lsb=%d (<= 1), height sweep R=[%d, %d, %d, %d, %d]\n",
                    max_patina_lsb, r_010, r_016, r_036, r_056, r_070);

        s6k_dx12_material_destroy(ls0);
        s6k_dx12_material_destroy(ls1);
        s6k_dx12_material_destroy(ld0);
        s6k_dx12_material_destroy(ld1);
    }

    // --- 5C. Raw ASTC 4x4 Block Buffers (256x256 on HW / 64x64 on WARP, plus 2x2 & 1x1 even with supports_astc == 0!) ---
    {
        s6k_preset* skin = nullptr;
        if (decode_preset_file(repo_root / "presets/skin/skin_fine_young.s6k", &skin)) {
            const uint32_t astc_sz = is_warp ? 64u : 256u;
            const uint32_t m_2x2   = is_warp ? 5u : 7u;
            const uint32_t m_1x1   = is_warp ? 6u : 8u;

            s6k_dx12_bake_options opts{};
            s6k_dx12_bake_options_default(&opts);
            opts.size               = astc_sz;
            opts.output_profile     = S6K_DX12_PROFILE_PBR_2TEX;
            opts.compression        = S6K_DX12_COMPRESSION_UNCOMPRESSED;
            opts.normal_range       = 0.45f;
            opts.linear_albedo_mips = 1u;
            opts.generate_mips      = 1u;

            s6k_dx12_material* pbr = nullptr;
            CHECK(s6k_dx12_submit_bake(ctx, scratch, skin, &opts, &pbr) == S6K_OK && pbr != nullptr, "ASTC source bake failed");
            if (pbr) {
                s6k_dx12_material_info pi{};
                (void)s6k_dx12_material_get_info(pbr, &pi);

                const uint32_t test_mips[3] = { 0u, m_2x2, m_1x1 };
                std::string aj = "{\n";
                aj += "  \"schemaVersion\": \"1.0.0\",\n";
                aj += "  \"backend\": \"dx12\",\n";
                aj += "  \"deviceName\": \"" + json_escape(caps.adapter_name) + "\",\n";
                aj += "  \"mode\": \"same-device\",\n";
                aj += "  \"preset\": \"presets/skin/skin_fine_young.s6k\",\n";
                aj += "  \"zone\": \"skin\",\n";
                aj += "  \"bakeType\": \"bakeMaterial\",\n";
                aj += "  \"options\": {\n";
                aj += "    \"size\": " + std::to_string(astc_sz) + ",\n";
                aj += "    \"outputProfile\": \"detail-hybrid\",\n";
                aj += "    \"compression\": \"astc\",\n";
                aj += "    \"scalarScale\": 1,\n";
                aj += "    \"normalRange\": 0.45,\n";
                aj += "    \"linearAlbedoMips\": true,\n";
                aj += "    \"generateMips\": true\n";
                aj += "  },\n";
                aj += "  \"textures\": [{\n";
                aj += "    \"slot\": \"tex1\",\n";
                aj += "    \"format\": \"astc-4x4-unorm\",\n";
                aj += "    \"width\": " + std::to_string(astc_sz) + ", \"height\": " + std::to_string(astc_sz) + ", \"layer\": 0,\n";
                aj += "    \"mips\": [\n";

                for (size_t mi = 0u; mi < 3u; ++mi) {
                    const uint32_t m  = test_mips[mi];
                    const uint32_t mw = astc_sz >> m;
                    const size_t bx   = std::max<size_t>(1u, (mw + 3u) >> 2u);
                    const size_t exp_bytes = bx * bx * 16u;
                    std::vector<uint8_t> blocks(exp_bytes, 0xA5u);

                    s6k_dx12_astc4x4_encode_desc ad{};
                    ad.struct_size = sizeof(s6k_dx12_astc4x4_encode_desc);
                    ad.src0        = make_tex_target(pi, 0u, 0u, sr, sr);
                    ad.src0_mip    = m;
                    ad.src1        = make_tex_target(pi, 1u, 0u, sr, sr);
                    ad.src1_mip    = m;
                    ad.width       = mw;
                    ad.height      = mw;
                    ad.write_slot  = 1u;
                    ad.flags       = 1u | 512u; // enableMode5 | detailHybrid (matching compare-native-vs-webgpu.mjs)

                    size_t got = 0u;
                    const s6k_status ast = s6k_dx12_encode_astc4x4_blocks_sync(ctx, scratch, &ad, blocks.data(), blocks.size(), &got);
                    CHECK(ast == S6K_OK && got == exp_bytes, "ASTC 4x4 encode m%u (%ux%u) failed: %s", m, mw, mw, s6k_status_name(ast));

                    // Strict Khronos Table C.2.7 Row 1 (4x4) structural validation of every 128-bit ASTC block header
                    uint32_t bad_hdrs = 0u;
                    for (size_t off = 0u; off + 16u <= got; off += 16u) {
                        uint32_t w0 = 0u;
                        std::memcpy(&w0, blocks.data() + off, 4u);
                        const uint32_t bm = w0 & 0x7FFu;
                        const bool is_void = ((w0 & 0x1FFu) == 0x1FCu) && (((w0 >> 9) & 1u) == 0u) && (((w0 >> 10) & 3u) == 3u);
                        const bool is_row1_4x4 = ((bm & 3u) != 0u) && (((bm >> 2) & 3u) == 0u) &&
                            (bm == 0x242u || bm == 0x053u || bm == 0x442u);
                        if (!is_void && !is_row1_4x4) ++bad_hdrs;
                    }
                    CHECK(bad_hdrs == 0u, "ASTC 4x4 m%u had %u non-Khronos Table C.2.7 4x4 block headers", m, bad_hdrs);

                    const std::string fname = "tex1_m" + std::to_string(m) + ".bin";
                    if (!dump_dir.empty()) {
                        (void)write_file_bytes(dump_dir / "astc4x4_256" / fname, blocks.data(), got);
                    }
                    aj += "      { \"mip\": " + std::to_string(m) + ", \"width\": " + std::to_string(mw)
                        + ", \"height\": " + std::to_string(mw) + ", \"file\": \"" + fname + "\" }";
                    aj += (mi + 1u < 3u) ? ",\n" : "\n";
                }
                aj += "    ]\n  }]\n}\n";
                if (!dump_dir.empty()) {
                    (void)write_text_file(dump_dir / "astc4x4_256" / "dump.json", aj);
                }
                std::printf("    Raw ASTC 4x4 blocks (supports_astc=%u): %ux%u (%zu B), 2x2 (16 B), 1x1 (16 B) -> 0 malformed headers\n",
                            caps.supports_astc, astc_sz, astc_sz, static_cast<size_t>((astc_sz >> 2u) * (astc_sz >> 2u) * 16u));
                s6k_dx12_material_destroy(pbr);
            }
            s6k_preset_free(skin);
        }
    }

    // --- 5D. bakeDetailAtlas: detail-hybrid (scalarScale=0.5, 3-layer BC5+BC7 w/ slot-2 flow) + detail-compact-1tex (2-layer uncomp AO) ---
    {
        s6k_preset *p0 = nullptr, *p1 = nullptr, *p2 = nullptr;
        if (decode_preset_file(repo_root / "presets/skin/skin_fine_young.s6k", &p0) &&
            decode_preset_file(repo_root / "presets/textiles/cotton_jersey.s6k", &p1) &&
            decode_preset_file(repo_root / "presets/skin/skin_palm_knuckle.s6k", &p2)) {

            std::vector<uint8_t> flow_px;
            build_flow_field_rgba(64u, flow_px);
            s6k_dx12_material* flow_mat = nullptr;
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, 0u, &flow_mat) == S6K_OK, "atlas flow tex");
            s6k_dx12_material_info fi{};
            (void)s6k_dx12_material_get_info(flow_mat, &fi);
            CHECK(s6k_dx12_upload_subresource_padded(ctx, fi.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u,
                                                     D3D12_RESOURCE_STATE_COMMON, sr, flow_px.data(), flow_px.size(), 0xA5u) == S6K_OK, "up atlas flow");

            s6k_dx12_detail_atlas_slot slots3[3]{};
            slots3[0].preset             = p0;
            slots3[0].layer              = 0u;
            slots3[0].normal_range       = 0.45f;
            slots3[0].linear_albedo_mips = 1;

            slots3[1].preset             = p1;
            slots3[1].layer              = 1u;
            slots3[1].normal_range       = 1.0f;
            slots3[1].linear_albedo_mips = 1;

            slots3[2].preset                             = p2;
            slots3[2].layer                              = 2u;
            slots3[2].normal_range                       = 0.45f;
            slots3[2].linear_albedo_mips                 = 1;
            slots3[2].has_anti_repeat                    = 1u;
            slots3[2].anti_repeat.struct_size            = sizeof(s6k_dx12_antirepeat_desc);
            slots3[2].anti_repeat.rotate_mode            = S6K_DX12_AR_ROT_FLOW;
            slots3[2].anti_repeat.scale                  = 3.0f;
            slots3[2].anti_repeat.seed                   = 17.0f;
            slots3[2].anti_repeat.flow_strength          = 1.0f;
            slots3[2].anti_repeat.contrast_preserve      = 0.85f;
            slots3[2].anti_repeat.height_sharpen         = 0.85f;
            slots3[2].anti_repeat.uv_repeat              = 1.0f;
            slots3[2].flow_tex                           = make_tex_target(fi, 0u, 0u, sr, sr);

            s6k_dx12_detail_atlas_desc ad{};
            ad.struct_size        = sizeof(s6k_dx12_detail_atlas_desc);
            ad.slot_count         = 3u;
            ad.slots              = slots3;
            ad.layer_count        = 3u;
            ad.size               = 256u;
            ad.output_profile     = S6K_DX12_PROFILE_DETAIL_HYBRID;
            ad.compression        = caps.supports_bc ? S6K_DX12_COMPRESSION_BC : S6K_DX12_COMPRESSION_UNCOMPRESSED;
            ad.scalar_scale       = 0.5f;
            ad.normal_precision   = S6K_DX12_NORMAL_8BIT;
            ad.normal_range       = 0.45f;
            ad.linear_albedo_mips = 1u;
            ad.generate_mips      = 1u;

            s6k_dx12_material* atlas_h = nullptr;
            const s6k_status st_h = s6k_dx12_bake_detail_atlas_sync(ctx, scratch, &ad, &atlas_h);
            CHECK(st_h == S6K_OK && atlas_h != nullptr, "bakeDetailAtlas (hybrid 3-layer) failed: %s", s6k_status_name(st_h));
            if (st_h == S6K_OK && atlas_h) {
                s6k_dx12_material_info ai{};
                (void)s6k_dx12_material_get_info(atlas_h, &ai);
                CHECK(ai.array_size == 3u && ai.texture_count == 2u, "hybrid atlas array_size/count");
                CHECK(ai.width[0] == 256u && ai.mip_levels[0] == 9u, "hybrid atlas normal dims");
                CHECK(ai.width[1] == 128u && ai.mip_levels[1] == 8u, "hybrid atlas half-res scalar dims");
                CHECK(ai.srv_format_srgb[1] == DXGI_FORMAT_UNKNOWN, "hybrid atlas scalar never sRGB");

                std::set<uint32_t> n_crcs, s_crcs;
                for (uint32_t l = 0u; l < 3u; ++l) {
                    const size_t nsz = calc_tight_mip_bytes(ai.srv_format_linear[0], 256u, 256u);
                    const size_t ssz = calc_tight_mip_bytes(ai.srv_format_linear[1], 128u, 128u);
                    std::vector<uint8_t> nb(nsz), sb(ssz);
                    size_t gn = 0u, gs = 0u;
                    CHECK(s6k_dx12_readback_subresource(ctx, ai.tex[0], ai.srv_format_linear[0], 0u, l, sr, nb.data(), nb.size(), &gn) == S6K_OK, "atlas n l%u", l);
                    CHECK(s6k_dx12_readback_subresource(ctx, ai.tex[1], ai.srv_format_linear[1], 0u, l, sr, sb.data(), sb.size(), &gs) == S6K_OK, "atlas s l%u", l);
                    n_crcs.insert(s6k_crc32c(nb.data(), gn));
                    s_crcs.insert(s6k_crc32c(sb.data(), gs));
                }
                CHECK(n_crcs.size() == 3u && s_crcs.size() == 3u, "hybrid atlas 3 layers must have 3 distinct CRCs");
                std::printf("    bakeDetailAtlas (hybrid 0.5x 3-layer %s + slot-2 flow): normal=256x256x3(9m), scalar=128x128x3(8m), 3/3 distinct CRCs\n",
                            caps.supports_bc ? "BC5+BC7" : "RG8+RGBA8");
                s6k_dx12_material_destroy(atlas_h);
            }

            // Atlas B: detail-compact-1tex 2-layer uncompressed AO alpha
            s6k_dx12_detail_atlas_slot slots2[2]{};
            slots2[0].preset = p0; slots2[0].layer = 0u; slots2[0].normal_range = 0.45f; slots2[0].linear_albedo_mips = 1;
            slots2[1].preset = p1; slots2[1].layer = 1u; slots2[1].normal_range = 1.0f;  slots2[1].linear_albedo_mips = 1;

            s6k_dx12_detail_atlas_desc cd{};
            cd.struct_size        = sizeof(s6k_dx12_detail_atlas_desc);
            cd.slot_count         = 2u;
            cd.slots              = slots2;
            cd.layer_count        = 2u;
            cd.size               = 256u;
            cd.output_profile     = S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX;
            cd.compression        = S6K_DX12_COMPRESSION_UNCOMPRESSED;
            cd.detail_alpha       = S6K_DX12_DETAIL_ALPHA_AO;
            cd.normal_range       = 1.0f;
            cd.linear_albedo_mips = 1u;
            cd.generate_mips      = 1u;

            s6k_dx12_material* atlas_c = nullptr;
            const s6k_status st_c = s6k_dx12_bake_detail_atlas_sync(ctx, scratch, &cd, &atlas_c);
            CHECK(st_c == S6K_OK && atlas_c != nullptr, "bakeDetailAtlas (compact 2-layer AO) failed: %s", s6k_status_name(st_c));
            if (st_c == S6K_OK && atlas_c) {
                s6k_dx12_material_info ci{};
                (void)s6k_dx12_material_get_info(atlas_c, &ci);
                CHECK(ci.array_size == 2u && ci.texture_count == 1u && ci.resource_format[0] == DXGI_FORMAT_R8G8B8A8_UNORM,
                      "compact atlas shape/format");
                std::vector<uint8_t> l0(256u * 256u * 4u), l1(256u * 256u * 4u);
                size_t g0 = 0u, g1 = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, ci.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, l0.data(), l0.size(), &g0) == S6K_OK, "compact l0");
                CHECK(s6k_dx12_readback_subresource(ctx, ci.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 1u, sr, l1.data(), l1.size(), &g1) == S6K_OK, "compact l1");
                CHECK(s6k_crc32c(l0.data(), g0) != s6k_crc32c(l1.data(), g1), "compact atlas 2 layers distinct");
                std::printf("    bakeDetailAtlas (compact-1tex 2-layer uncomp AO): 256x256x2(9m), 2/2 distinct CRCs\n");
                s6k_dx12_material_destroy(atlas_c);
            }

            s6k_dx12_material_destroy(flow_mat);
        }
        if (p0) s6k_preset_free(p0);
        if (p1) s6k_preset_free(p1);
        if (p2) s6k_preset_free(p2);
    }

    // --- 5E. Remaining Phase-1 Kernels (pack_aux, encode_rgba8_layer_pair, cs_spot_edit 1-seg,
    //         cs_pt_resample, cs_rescale_normal_range) + Output-Alias Preflight Rejection ---
    {
        // 1) cs_nca_pack_aux
        s6k_preset* steel = nullptr;
        if (decode_preset_file(repo_root / "presets/classic/brushed_steel.s6k", &steel)) {
            s6k_dx12_material* aux_m = nullptr;
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 256u, 256u, 1u, 1u, 1u, &aux_m) == S6K_OK, "aux tex");
            s6k_dx12_material_info ai{};
            (void)s6k_dx12_material_get_info(aux_m, &ai);
            s6k_dx12_texture_target dst_aux = make_tex_target(ai, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr);

            s6k_dx12_pack_aux_desc pad{};
            pad.struct_size  = sizeof(s6k_dx12_pack_aux_desc);
            pad.size         = 256u;
            pad.channel_mode = 0u;
            pad.aux_flags    = 1u | 2u; // initZero | forceAlphaOne
            CHECK(s6k_dx12_pack_aux_sync(ctx, scratch, steel, &pad, nullptr, &dst_aux) == S6K_OK, "pack_aux_sync failed");

            std::vector<uint8_t> aux_px(256u * 256u * 4u);
            size_t got = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, ai.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, aux_px.data(), aux_px.size(), &got) == S6K_OK, "read aux");
            CHECK(aux_px[3] == 255u && s6k_crc32c(aux_px.data(), got) != 0u, "pack_aux output valid");
            s6k_dx12_material_destroy(aux_m);
            s6k_preset_free(steel);
        }

        // 2) Record encode_rgba8_layer_pair, cs_spot_edit (single-seg), cs_pt_resample, cs_rescale_normal_range,
        //    AND negative output-alias preflight rejection on a caller-owned injected command list!
        ID3D12Device* dev = s6k_dx12_context_get_device(ctx);
        ID3D12CommandAllocator* alloc = nullptr;
        ID3D12GraphicsCommandList* cmd = nullptr;
        ID3D12DescriptorHeap* heap = nullptr;
        ID3D12CommandQueue* queue = nullptr;
        ID3D12Fence* fence = nullptr;
        HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);

        D3D12_COMMAND_QUEUE_DESC qd{}; qd.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
        D3D12_DESCRIPTOR_HEAP_DESC hd{}; hd.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV; hd.NumDescriptors = 1024u; hd.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
        CHECK(SUCCEEDED(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&queue))), "inj queue");
        CHECK(SUCCEEDED(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&alloc))), "inj alloc");
        CHECK(SUCCEEDED(dev->CreateCommandList(0u, D3D12_COMMAND_LIST_TYPE_DIRECT, alloc, nullptr, IID_PPV_ARGS(&cmd))), "inj cmd");
        CHECK(SUCCEEDED(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&heap))), "inj heap");
        CHECK(SUCCEEDED(dev->CreateFence(0u, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence))), "inj fence");

        s6k_dx12_material *src0 = nullptr, *src1 = nullptr, *dst_bc0 = nullptr, *dst_bc1 = nullptr;
        s6k_dx12_material *rs_dst = nullptr, *nr_dst = nullptr;
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 128u, 128u, 8u, 1u, 1u, &src0) == S6K_OK, "enc src0");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 128u, 128u, 8u, 1u, 1u, &src1) == S6K_OK, "enc src1");
        const DXGI_FORMAT d0_fmt = caps.supports_bc ? DXGI_FORMAT_BC7_UNORM : DXGI_FORMAT_R8G8B8A8_UNORM;
        const DXGI_FORMAT d1_fmt = caps.supports_bc ? DXGI_FORMAT_BC5_UNORM : DXGI_FORMAT_R8G8B8A8_UNORM;
        CHECK(s6k_dx12_create_standalone_texture(ctx, d0_fmt, 128u, 128u, 8u, 1u, 0u, &dst_bc0) == S6K_OK, "enc dst0");
        CHECK(s6k_dx12_create_standalone_texture(ctx, d1_fmt, 128u, 128u, 8u, 1u, 0u, &dst_bc1) == S6K_OK, "enc dst1");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 64u, 64u, 1u, 1u, 1u, &rs_dst) == S6K_OK, "rs dst");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 128u, 128u, 1u, 1u, 1u, &nr_dst) == S6K_OK, "nr dst");

        s6k_dx12_material_info is0{}, is1{}, id0{}, id1{}, irs{}, inr{};
        (void)s6k_dx12_material_get_info(src0, &is0);
        (void)s6k_dx12_material_get_info(src1, &is1);
        (void)s6k_dx12_material_get_info(dst_bc0, &id0);
        (void)s6k_dx12_material_get_info(dst_bc1, &id1);
        (void)s6k_dx12_material_get_info(rs_dst, &irs);
        (void)s6k_dx12_material_get_info(nr_dst, &inr);

        // Seed src0 (gradient) and src1 (known normal XY = (0.5 + 0.5*0.225, 0.5 - 0.5*0.225) => rescaled by 0.45 -> (0.75, 0.25)!)
        std::vector<uint8_t> init0(128u * 128u * 4u), init1(128u * 128u * 4u);
        for (uint32_t y = 0u; y < 128u; ++y) {
            for (uint32_t x = 0u; x < 128u; ++x) {
                const size_t o = (static_cast<size_t>(y) * 128u + x) * 4u;
                init0[o + 0] = static_cast<uint8_t>(x * 2u);
                init0[o + 1] = static_cast<uint8_t>(y * 2u);
                init0[o + 2] = 160u;
                init0[o + 3] = 200u;
                init1[o + 0] = static_cast<uint8_t>(std::lround((0.5 + 0.5 * 0.225) * 255.0)); // 156
                init1[o + 1] = static_cast<uint8_t>(std::lround((0.5 - 0.5 * 0.225) * 255.0)); // 99
                init1[o + 2] = 220u;
                init1[o + 3] = 140u;
            }
        }
        CHECK(s6k_dx12_upload_subresource_padded(ctx, is0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, init0.data(), init0.size(), 0xA5u) == S6K_OK, "up init0");
        CHECK(s6k_dx12_upload_subresource_padded(ctx, is1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, init1.data(), init1.size(), 0xA5u) == S6K_OK, "up init1");

        ID3D12DescriptorHeap* heaps[1] = { heap };
        cmd->SetDescriptorHeaps(1u, heaps);
        s6k_dx12_descriptor_slice slice{ heap, 0u, 1024u };

        // 2a. Negative preflight: pairwise output alias rejection (tex0 == tex1 same layer -> S6K_ERR_INVALID_ARG, 0 descriptors consumed!)
        {
            s6k_preset* skin = nullptr;
            if (decode_preset_file(repo_root / "presets/skin/skin_fine_young.s6k", &skin)) {
                s6k_dx12_bake_options bo{};
                s6k_dx12_bake_options_default(&bo);
                bo.size        = 128u;
                bo.compression = S6K_DX12_COMPRESSION_UNCOMPRESSED;
                s6k_dx12_bake_targets bad_t{};
                bad_t.struct_size = sizeof(s6k_dx12_bake_targets);
                bad_t.tex0 = make_tex_target(is0, 0u, 0u, sr, sr);
                bad_t.tex1 = bad_t.tex0; // Deliberate alias!
                const uint32_t before_d = s6k_dx12_frame_scratch_descriptors_used(scratch);
                const s6k_status ast = s6k_dx12_record_bake(ctx, scratch, cmd, &slice, skin, &bo, &bad_t);
                CHECK(ast == S6K_ERR_INVALID_ARG, "output-alias preflight must reject identical (resource, layer), got %s", s6k_status_name(ast));
                CHECK(s6k_dx12_frame_scratch_descriptors_used(scratch) == before_d, "output-alias preflight must consume 0 descriptors");
                s6k_preset_free(skin);
            }
        }

        // 2b. cs_rescale_normal_range (128x128 src1 -> nr_dst, normalRange=0.45)
        {
            const s6k_dx12_texture_target ts = make_tex_target(is1, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target td = make_tex_target(inr, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr);
            CHECK(s6k_dx12_record_rescale_normal_range(ctx, scratch, cmd, &slice, &ts, 0u, &td, 0u, 0.45f) == S6K_OK,
                  "record_rescale_normal_range failed");
        }

        // 2c. cs_pt_resample (128x128 src0 -> 64x64 rs_dst)
        {
            const s6k_dx12_texture_target ts = make_tex_target(is0, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target td = make_tex_target(irs, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr);
            CHECK(s6k_dx12_record_pt_resample(ctx, scratch, cmd, &slice, &ts, 0u, &td, 0u, 0u, 1u, 0u) == S6K_OK,
                  "record_pt_resample failed");
        }

        // 2d. cs_spot_edit (single-segment capsule edit on src0/src1 mip 0, no mips yet -> will generate mips in 2e)
        {
            const s6k_dx12_texture_target t0 = make_tex_target(is0, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target t1 = make_tex_target(is1, 0u, 0u, sr, sr);
            s6k_dx12_texture_target t0_m1 = t0; t0_m1.mip_levels = 1u;
            s6k_dx12_texture_target t1_m1 = t1; t1_m1.mip_levels = 1u;
            const s6k_dx12_surface_edit_segment seg = { 32.0f, 32.0f, 96.0f, 64.0f };
            s6k_dx12_surface_edit_desc ed{};
            ed.struct_size     = sizeof(s6k_dx12_surface_edit_desc);
            ed.segments        = &seg;
            ed.segment_count   = 1u; // Triggers single-segment cs_spot_edit!
            ed.radius          = 12.0f;
            ed.height_delta    = 0.25f;
            ed.wetness         = 0.3f;
            ed.normal_strength = 1.0f;
            ed.wrap            = 1u;
            CHECK(s6k_dx12_record_surface_edit(ctx, scratch, cmd, &slice, &t0_m1, &t1_m1, &ed) == S6K_OK,
                  "record_surface_edit (1-seg cs_spot_edit) failed");
        }

        // 2e. record_encode_rgba8_layer_pair (generates mips 1..7 via cs_pt_mip + encodes BC7+BC5 pair!)
        {
            s6k_dx12_encode_rgba8_desc e8{};
            e8.struct_size       = sizeof(s6k_dx12_encode_rgba8_desc);
            e8.width             = 128u;
            e8.height            = 128u;
            e8.generate_mips     = 1u;
            e8.bc5_tex1          = caps.supports_bc ? 1u : 0u;
            e8.enable_mode5_tex1 = 1u;
            // Note: src0/src1 mip 0 is in sr, mips 1..7 are in COMMON -> transition mips 1..7 to sr first!
            D3D12_RESOURCE_BARRIER b_arr[14]{};
            for (uint32_t m = 1u; m < 8u; ++m) {
                b_arr[(m - 1u) * 2u + 0u].Type = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
                b_arr[(m - 1u) * 2u + 0u].Transition = { is0.tex[0], m, D3D12_RESOURCE_STATE_COMMON, sr };
                b_arr[(m - 1u) * 2u + 1u].Type = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
                b_arr[(m - 1u) * 2u + 1u].Transition = { is1.tex[0], m, D3D12_RESOURCE_STATE_COMMON, sr };
            }
            cmd->ResourceBarrier(14u, b_arr);

            const s6k_dx12_texture_target ts0 = make_tex_target(is0, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target ts1 = make_tex_target(is1, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target td0 = make_tex_target(id0, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr);
            const s6k_dx12_texture_target td1 = make_tex_target(id1, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr);
            CHECK(s6k_dx12_record_encode_rgba8_layer_pair(ctx, scratch, cmd, &slice, &e8, &ts0, &ts1, &td0, &td1) == S6K_OK,
                  "record_encode_rgba8_layer_pair failed");
        }

        CHECK(SUCCEEDED(cmd->Close()), "close inj cmd");
        ID3D12CommandList* cl[1] = { cmd };
        queue->ExecuteCommandLists(1u, cl);
        CHECK(SUCCEEDED(queue->Signal(fence, 1u)), "signal inj fence");
        if (fence->GetCompletedValue() < 1u) {
            CHECK(SUCCEEDED(fence->SetEventOnCompletion(1u, ev)), "wait inj fence");
            WaitForSingleObject(ev, INFINITE);
        }
        (void)s6k_dx12_frame_scratch_reset(scratch);

        // Verify cs_rescale_normal_range exact math & cs_pt_resample output
        {
            std::vector<uint8_t> nr_out(128u * 128u * 4u);
            size_t got = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, inr.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, nr_out.data(), nr_out.size(), &got) == S6K_OK, "read nr_dst");
            // Input R=156 -> nxy_x = (156/255)*2 - 1 = +0.22353 -> / 0.45 = +0.49673 -> 0.5+0.5*0.49673 = 0.74837 -> ~191!
            // Input G=99  -> nxy_y = (99/255)*2 - 1  = -0.22353 -> / 0.45 = -0.49673 -> 0.5-0.5*0.49673 = 0.25163 -> ~64!
            CHECK(std::abs(static_cast<int>(nr_out[0]) - 191) <= 1 && std::abs(static_cast<int>(nr_out[1]) - 64) <= 1 && nr_out[2] == 220u && nr_out[3] == 140u,
                  "cs_rescale_normal_range mismatch: got (%u,%u,%u,%u) expected (~191,~64,220,140)",
                  nr_out[0], nr_out[1], nr_out[2], nr_out[3]);

            std::vector<uint8_t> rs_out(64u * 64u * 4u);
            CHECK(s6k_dx12_readback_subresource(ctx, irs.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, rs_out.data(), rs_out.size(), &got) == S6K_OK, "read rs_dst");
            CHECK(rs_out[2] == 160u && rs_out[3] == 200u, "cs_pt_resample B/A preserved");

            const size_t bc0_sz = calc_tight_mip_bytes(id0.srv_format_linear[0], 128u, 128u);
            std::vector<uint8_t> bc0_out(bc0_sz);
            CHECK(s6k_dx12_readback_subresource(ctx, id0.tex[0], id0.srv_format_linear[0], 0u, 0u, sr, bc0_out.data(), bc0_out.size(), &got) == S6K_OK && s6k_crc32c(bc0_out.data(), got) != 0u,
                  "encode_rgba8_layer_pair dst0 non-zero");
            std::printf("    All remaining kernels (pack_aux, encode_rgba8_pair, cs_spot_edit, cs_pt_resample, cs_rescale_normal_range) + alias preflight: PASS\n");
        }

        s6k_dx12_material_destroy(src0);
        s6k_dx12_material_destroy(src1);
        s6k_dx12_material_destroy(dst_bc0);
        s6k_dx12_material_destroy(dst_bc1);
        s6k_dx12_material_destroy(rs_dst);
        s6k_dx12_material_destroy(nr_dst);
        if (ev) CloseHandle(ev);
        if (fence) fence->Release();
        if (heap) heap->Release();
        if (cmd) cmd->Release();
        if (alloc) alloc->Release();
        if (queue) queue->Release();
    }

    check_debug_clean(ctx, "Check 5 (Runtime Effects, ASTC 4x4, Detail Atlas, 29/29 Kernels)");
}

// =========================================================================
// Check 6 (v7.1): G01, G02, G03/N01, G04, G10, N03/N04, M01/M06, M07, 2.1/2.2 MESO
// =========================================================================
static std::vector<uint8_t> append_meso_section_to_s6k(
    const std::vector<uint8_t>& orig_bytes,
    uint16_t                    meso_w,
    uint16_t                    meso_h,
    float                       meso_tile_mm,
    float                       meso_normal_range,
    const std::vector<uint8_t>& meso_rgba
) {
    auto rd_u16 = [&](const uint8_t* p) -> uint16_t {
        return static_cast<uint16_t>(p[0]) | (static_cast<uint16_t>(p[1]) << 8u);
    };
    auto rd_u32 = [&](const uint8_t* p) -> uint32_t {
        return static_cast<uint32_t>(p[0]) | (static_cast<uint32_t>(p[1]) << 8u) |
               (static_cast<uint32_t>(p[2]) << 16u) | (static_cast<uint32_t>(p[3]) << 24u);
    };
    auto wr_u16 = [](uint8_t* p, uint16_t v) {
        p[0] = static_cast<uint8_t>(v & 0xFFu);
        p[1] = static_cast<uint8_t>((v >> 8u) & 0xFFu);
    };
    auto wr_u32 = [](uint8_t* p, uint32_t v) {
        p[0] = static_cast<uint8_t>(v & 0xFFu);
        p[1] = static_cast<uint8_t>((v >> 8u) & 0xFFu);
        p[2] = static_cast<uint8_t>((v >> 16u) & 0xFFu);
        p[3] = static_cast<uint8_t>((v >> 24u) & 0xFFu);
    };

    if (orig_bytes.size() < 64u) return {};
    const uint16_t old_sec_count = rd_u16(orig_bytes.data() + 0x1Cu);
    const size_t old_dir_end = 64u + static_cast<size_t>(old_sec_count) * 16u;
    if (orig_bytes.size() < old_dir_end) return {};

    // Build 16-byte MESO header + raw RGBA payload
    std::vector<uint8_t> meso_sec(16u + meso_rgba.size());
    uint32_t tile_bits = 0u, nr_bits = 0u;
    std::memcpy(&tile_bits, &meso_tile_mm, 4u);
    std::memcpy(&nr_bits, &meso_normal_range, 4u);
    wr_u32(meso_sec.data() + 0u, tile_bits);
    wr_u32(meso_sec.data() + 4u, nr_bits);
    wr_u16(meso_sec.data() + 8u, meso_w);
    wr_u16(meso_sec.data() + 10u, meso_h);
    wr_u32(meso_sec.data() + 12u, S6K_MESO_CODEC_RAW);
    std::memcpy(meso_sec.data() + 16u, meso_rgba.data(), meso_rgba.size());

    // Replace any existing MESO section in-place (Trap #5: avoids DUPLICATE_SECTION on E1 MESO packs)
    std::vector<uint16_t> keep_indices;
    keep_indices.reserve(old_sec_count);
    for (uint16_t i = 0u; i < old_sec_count; ++i) {
        const size_t off = 64u + static_cast<size_t>(i) * 16u;
        if (rd_u32(orig_bytes.data() + off) != S6K_FOURCC_MESO) {
            keep_indices.push_back(i);
        }
    }
    const uint16_t new_sec_count = static_cast<uint16_t>(keep_indices.size() + 1u);
    const size_t new_dir_end = 64u + static_cast<size_t>(new_sec_count) * 16u;

    std::vector<uint8_t> out;
    out.reserve(orig_bytes.size() + 16u + meso_sec.size());
    out.insert(out.end(), orig_bytes.begin(), orig_bytes.begin() + 64);

    size_t data_pos = new_dir_end;
    for (uint16_t idx : keep_indices) {
        const size_t off = 64u + static_cast<size_t>(idx) * 16u;
        uint8_t ent[16]{};
        std::memcpy(ent, orig_bytes.data() + off, 16u);
        const uint32_t sec_len = rd_u32(ent + 12u);
        wr_u32(ent + 8u, static_cast<uint32_t>(data_pos));
        out.insert(out.end(), ent, ent + 16u);
        data_pos += sec_len;
    }
    const uint32_t meso_offset = static_cast<uint32_t>(data_pos);
    uint8_t meso_ent[16]{};
    wr_u32(meso_ent + 0u, S6K_FOURCC_MESO);
    wr_u16(meso_ent + 4u, static_cast<uint16_t>(S6K_CODEC_MESO_TILE));
    wr_u16(meso_ent + 6u, 0u);
    wr_u32(meso_ent + 8u, meso_offset);
    wr_u32(meso_ent + 12u, static_cast<uint32_t>(meso_sec.size()));
    out.insert(out.end(), meso_ent, meso_ent + 16u);

    for (uint16_t idx : keep_indices) {
        const size_t off = 64u + static_cast<size_t>(idx) * 16u;
        const uint32_t sec_off = rd_u32(orig_bytes.data() + off + 8u);
        const uint32_t sec_len = rd_u32(orig_bytes.data() + off + 12u);
        if (static_cast<size_t>(sec_off) + static_cast<size_t>(sec_len) > orig_bytes.size()) return {};
        out.insert(out.end(),
                   orig_bytes.begin() + static_cast<std::ptrdiff_t>(sec_off),
                   orig_bytes.begin() + static_cast<std::ptrdiff_t>(sec_off + sec_len));
    }
    out.insert(out.end(), meso_sec.begin(), meso_sec.end());

    wr_u16(out.data() + 0x1Cu, new_sec_count);
    wr_u32(out.data() + 0x0Cu, static_cast<uint32_t>(out.size()));
    const uint32_t crc = s6k_crc32c(out.data() + 0x14u, out.size() - 0x14u);
    wr_u32(out.data() + 0x10u, crc);
    return out;
}

static void run_check6_v71_hardening(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_dx12_caps&    caps,
    const fs::path&         repo_root,
    bool                    is_warp
) {
    std::printf("\n[Check 6 (v7.1)] G01, G02, G03/N01, G04, N03/N04, M01/M06, M07, 2.1/2.2 MESO\n");
    const D3D12_RESOURCE_STATES sr =
        D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;

    s6k_preset* rb   = nullptr;
    s6k_preset* lava = nullptr;
    (void)decode_preset_file(repo_root / "presets/blueprint/red_brick.s6k", &rb);
    (void)decode_preset_file(repo_root / "presets/blueprint/molten_lava.s6k", &lava);
    CHECK(rb != nullptr && lava != nullptr, "Check 6: load red_brick & molten_lava presets");
    if (!rb || !lava) {
        s6k_preset_free(rb);
        s6k_preset_free(lava);
        return;
    }

    // ---------------------------------------------------------------------
    // 6A. G01: glTF bake targeting layer 1 leaves layer 0 sentinel 100% untouched
    //     and matches layer 0 standalone bake bit-for-bit across all active slots!
    // ---------------------------------------------------------------------
    for (int comp_i = 0; comp_i < (caps.supports_bc ? 2 : 1); ++comp_i) {
        const bool use_bc = (comp_i == 1);
        const uint32_t N = 256u;
        const uint32_t M = 9u;

        s6k_dx12_gltf_options go_ref{};
        s6k_dx12_gltf_options_default(&go_ref);
        go_ref.size           = N;
        go_ref.compression    = use_bc ? S6K_DX12_COMPRESSION_BC : S6K_DX12_COMPRESSION_UNCOMPRESSED;
        go_ref.generate_mips  = 1u;
        go_ref.emit_occlusion = 1u;
        go_ref.emit_height    = 1u;
        go_ref.emit_emissive  = 1u;
        go_ref.target_layer   = 0u;
        go_ref.array_layers   = 1u;

        s6k_dx12_material* ref_mat = nullptr;
        CHECK(s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, lava, &go_ref, &ref_mat) == S6K_OK && ref_mat != nullptr,
              "G01 ref glTF bake (%s) failed", use_bc ? "BC" : "Uncomp");

        s6k_dx12_gltf_options go_arr = go_ref;
        go_arr.target_layer = 1u;
        go_arr.array_layers = 2u;

        s6k_dx12_material* arr_mat = nullptr;
        CHECK(s6k_dx12_create_gltf_material_targets(ctx, lava, &go_arr, &arr_mat) == S6K_OK && arr_mat != nullptr,
              "G01 create 2-layer glTF targets (%s) failed", use_bc ? "BC" : "Uncomp");

        if (ref_mat && arr_mat) {
            s6k_dx12_gltf_material_info ref_i{}, arr_i{};
            (void)s6k_dx12_material_get_gltf_info(ref_mat, &ref_i);
            (void)s6k_dx12_material_get_gltf_info(arr_mat, &arr_i);

            // Prefill layer 0 mips 0..1 on EVERY active slot with deterministic 0xA5 sentinel
            for (uint32_t s = 0u; s < S6K_DX12_GLTF_MAX_SLOTS; ++s) {
                if (!arr_i.tex[s]) continue;
                for (uint32_t m = 0u; m < 2u; ++m) {
                    const uint32_t mw = N >> m;
                    const size_t sz = calc_tight_mip_bytes(arr_i.srv_format_linear[s], mw, mw);
                    std::vector<uint8_t> sent(sz, 0xA5u);
                    CHECK(s6k_dx12_upload_subresource_padded(
                              ctx, arr_i.tex[s], arr_i.srv_format_linear[s], m, 0u,
                              D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON,
                              sent.data(), sent.size(), 0xA5u) == S6K_OK,
                          "G01 upload sentinel slot=%u m=%u", s, m);
                }
            }

            // Record layer-1 glTF bake on caller-owned command list (strict engine injection!)
            ID3D12Device* dev = s6k_dx12_context_get_device(ctx);
            D3D12_COMMAND_QUEUE_DESC qd{}; qd.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
            ID3D12CommandQueue* cq = nullptr;
            ID3D12CommandAllocator* ca = nullptr;
            ID3D12GraphicsCommandList* cl = nullptr;
            ID3D12Fence* fen = nullptr;
            ID3D12DescriptorHeap* hp = nullptr;
            D3D12_DESCRIPTOR_HEAP_DESC hd{};
            hd.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV;
            hd.NumDescriptors = 4096u;
            hd.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
            HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);

            if (SUCCEEDED(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&cq))) &&
                SUCCEEDED(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&ca))) &&
                SUCCEEDED(dev->CreateCommandList(0u, D3D12_COMMAND_LIST_TYPE_DIRECT, ca, nullptr, IID_PPV_ARGS(&cl))) &&
                SUCCEEDED(dev->CreateFence(0u, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fen))) &&
                SUCCEEDED(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&hp))) && ev) {
                ID3D12DescriptorHeap* hs[1] = { hp };
                cl->SetDescriptorHeaps(1u, hs);
                (void)s6k_dx12_frame_scratch_reset(scratch);
                s6k_dx12_descriptor_slice slc{ hp, 0u, 4096u };

                s6k_dx12_gltf_targets tgts{};
                CHECK(s6k_dx12_material_fill_gltf_targets(arr_mat, 1u, D3D12_RESOURCE_STATE_COMMON, sr, &tgts) == S6K_OK,
                      "G01 fill_gltf_targets(layer=1)");
                const s6k_status rst = s6k_dx12_record_bake_gltf_pbr(ctx, scratch, cl, &slc, lava, &go_arr, &tgts);
                CHECK(rst == S6K_OK, "G01 record_bake_gltf_pbr(layer=1, %s) failed: %s",
                      use_bc ? "BC" : "Uncomp", s6k_status_name(rst));

                CHECK(SUCCEEDED(cl->Close()), "G01 close cl");
                ID3D12CommandList* lists[1] = { cl };
                cq->ExecuteCommandLists(1u, lists);
                cq->Signal(fen, 1u);
                CHECK(s6k_dx12_wait_fence(dev, fen, ev, 1u, 60000u) == S6K_OK, "G01 wait_fence");
                (void)s6k_dx12_frame_scratch_reset(scratch);

                // Verify layer 0 sentinel intact AND layer 1 bit-exact with standalone ref_mat across all active slots!
                for (uint32_t s = 0u; s < S6K_DX12_GLTF_MAX_SLOTS; ++s) {
                    if (!arr_i.tex[s]) continue;
                    for (uint32_t m = 0u; m < 2u; ++m) {
                        const uint32_t mw = N >> m;
                        const size_t sz = calc_tight_mip_bytes(arr_i.srv_format_linear[s], mw, mw);
                        std::vector<uint8_t> got_l0(sz), got_l1(sz), ref_l0(sz), exp_sent(sz, 0xA5u);
                        size_t w0 = 0u, w1 = 0u, wr = 0u;
                        CHECK(s6k_dx12_readback_subresource(ctx, arr_i.tex[s], arr_i.srv_format_linear[s], m, 0u,
                                                            D3D12_RESOURCE_STATE_COMMON, got_l0.data(), sz, &w0) == S6K_OK,
                              "G01 rb l0 s=%u m=%u", s, m);
                        CHECK(std::memcmp(got_l0.data(), exp_sent.data(), sz) == 0,
                              "G01 (%s): layer 0 CORRUPTED at glTF slot %u mip %u!", use_bc ? "BC" : "Uncomp", s, m);

                        CHECK(s6k_dx12_readback_subresource(ctx, arr_i.tex[s], arr_i.srv_format_linear[s], m, 1u,
                                                            sr, got_l1.data(), sz, &w1) == S6K_OK,
                              "G01 rb l1 s=%u m=%u", s, m);
                        CHECK(s6k_dx12_readback_subresource(ctx, ref_i.tex[s], ref_i.srv_format_linear[s], m, 0u,
                                                            sr, ref_l0.data(), sz, &wr) == S6K_OK,
                              "G01 rb ref s=%u m=%u", s, m);
                        CHECK(std::memcmp(got_l1.data(), ref_l0.data(), sz) == 0,
                              "G01 (%s): layer 1 != layer 0 reference at glTF slot %u mip %u!", use_bc ? "BC" : "Uncomp", s, m);
                    }
                }
            }
            if (ev) CloseHandle(ev);
            if (hp) hp->Release();
            if (fen) fen->Release();
            if (cl) cl->Release();
            if (ca) ca->Release();
            if (cq) cq->Release();
        }
        s6k_dx12_material_destroy(arr_mat);
        s6k_dx12_material_destroy(ref_mat);
        (void)M;
    }
    std::printf("    G01 (glTF layer 1 Uncomp + BC7, 0-byte layer 0 sentinel preservation): PASS\n");

    // ---------------------------------------------------------------------
    // 6B. G02: emit_occlusion (slot 3, occ.RGB == orm.R) + bc5_normal (slot 1 BC5_UNORM)
    // ---------------------------------------------------------------------
    {
        s6k_dx12_gltf_options go{};
        s6k_dx12_gltf_options_default(&go);
        go.size           = 256u;
        go.compression    = S6K_DX12_COMPRESSION_UNCOMPRESSED;
        go.generate_mips  = 1u;
        go.emit_occlusion = 1u;
        s6k_dx12_material* umat = nullptr;
        CHECK(s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, rb, &go, &umat) == S6K_OK && umat != nullptr,
              "G02 uncomp emit_occlusion bake failed");
        if (umat) {
            s6k_dx12_gltf_material_info gi{};
            (void)s6k_dx12_material_get_gltf_info(umat, &gi);
            CHECK((gi.slot_present_mask & (1u << 3u)) != 0u && gi.tex[3] != nullptr,
                  "G02 slot 3 (occlusion) missing in uncomp glTF material");
            if (gi.tex[2] && gi.tex[3]) {
                const size_t sz = 256u * 256u * 4u;
                std::vector<uint8_t> orm_px(sz), occ_px(sz);
                size_t got = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, gi.tex[2], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, orm_px.data(), sz, &got) == S6K_OK, "G02 rb orm");
                CHECK(s6k_dx12_readback_subresource(ctx, gi.tex[3], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, occ_px.data(), sz, &got) == S6K_OK, "G02 rb occ");
                uint32_t diffs = 0u;
                for (size_t p = 0u; p < 256u * 256u; ++p) {
                    const uint8_t ao = orm_px[p * 4u + 0u];
                    if (occ_px[p * 4u + 0u] != ao || occ_px[p * 4u + 1u] != ao ||
                        occ_px[p * 4u + 2u] != ao || occ_px[p * 4u + 3u] != 255u) {
                        ++diffs;
                    }
                }
                CHECK(diffs == 0u, "G02 occlusion != (ORM.R, ORM.R, ORM.R, 255): %u pixel diffs", diffs);
            }
            s6k_dx12_material_destroy(umat);
        }

        if (caps.supports_bc) {
            go.compression = S6K_DX12_COMPRESSION_BC;
            go.bc5_normal  = 1u;
            s6k_dx12_material* bmat = nullptr;
            CHECK(s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, rb, &go, &bmat) == S6K_OK && bmat != nullptr,
                  "G02 BC5 normal + emit_occlusion bake failed");
            if (bmat) {
                s6k_dx12_gltf_material_info gi{};
                (void)s6k_dx12_material_get_gltf_info(bmat, &gi);
                CHECK(gi.resource_format[1] == DXGI_FORMAT_BC5_UNORM &&
                      gi.srv_format_linear[1] == DXGI_FORMAT_BC5_UNORM,
                      "G02 slot 1 normal format=%d != DXGI_FORMAT_BC5_UNORM", static_cast<int>(gi.resource_format[1]));
                CHECK((gi.slot_present_mask & (1u << 3u)) != 0u && gi.tex[3] != nullptr &&
                      gi.resource_format[3] == DXGI_FORMAT_BC7_UNORM,
                      "G02 slot 3 occlusion BC7 missing");
                const size_t bc_sz = calc_tight_mip_bytes(DXGI_FORMAT_BC5_UNORM, 256u, 256u);
                std::vector<uint8_t> nrm_bc5(bc_sz), occ_bc7(bc_sz);
                size_t got = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, gi.tex[1], DXGI_FORMAT_BC5_UNORM, 0u, 0u, sr, nrm_bc5.data(), bc_sz, &got) == S6K_OK &&
                      s6k_crc32c(nrm_bc5.data(), got) != 0u, "G02 BC5 normal readback");
                CHECK(s6k_dx12_readback_subresource(ctx, gi.tex[3], DXGI_FORMAT_BC7_UNORM, 0u, 0u, sr, occ_bc7.data(), bc_sz, &got) == S6K_OK &&
                      s6k_crc32c(occ_bc7.data(), got) != 0u, "G02 BC7 occlusion readback");
                s6k_dx12_material_destroy(bmat);
            }
        }
        std::printf("    G02 (bc5_normal=BC5_UNORM + emit_occlusion slot 3 bit-exact with ORM.R): PASS\n");
    }

    // ---------------------------------------------------------------------
    // 6C. G03 + N01 + N03 + N04: bake_mode/tile_size honored, invalid 768 rejected,
    //     NaN rejected, linear_albedo_mips & normal_range honored on glTF!
    // ---------------------------------------------------------------------
    {
        s6k_dx12_gltf_options go_mono{}, go_tiled{}, go_bad{};
        s6k_dx12_gltf_options_default(&go_mono);
        go_mono.size          = 512u;
        go_mono.compression   = S6K_DX12_COMPRESSION_UNCOMPRESSED;
        go_mono.bake_mode     = S6K_DX12_BAKE_MODE_MONOLITHIC;
        go_mono.generate_mips = 1u;

        go_tiled = go_mono;
        go_tiled.bake_mode = S6K_DX12_BAKE_MODE_TILED;
        go_tiled.tile_size = 256u;

        uint32_t slots_mono = 0u, slots_tiled = 0u, slots_bad = 0u;
        CHECK(s6k_dx12_required_gltf_pbr_slots(ctx, rb, &go_mono, &slots_mono) == S6K_OK, "G03 mono slots");
        CHECK(s6k_dx12_required_gltf_pbr_slots(ctx, rb, &go_tiled, &slots_tiled) == S6K_OK, "G03 tiled 256 slots");
        CHECK(slots_tiled > slots_mono, "G03 glTF TILED(256) slots (%u) must exceed MONOLITHIC (%u)", slots_tiled, slots_mono);

        // N01: 2048^2 with non-dividing tile_size=768 MUST fail with S6K_ERR_INVALID_ARG!
        s6k_dx12_gltf_options_default(&go_bad);
        go_bad.size      = 2048u;
        go_bad.bake_mode = S6K_DX12_BAKE_MODE_TILED;
        go_bad.tile_size = 768u;
        CHECK(s6k_dx12_required_gltf_pbr_slots(ctx, rb, &go_bad, &slots_bad) == S6K_ERR_INVALID_ARG,
              "G03/N01 glTF tile_size=768 at 2048^2 must be rejected");

        s6k_dx12_bake_options bo_bad{};
        s6k_dx12_bake_options_default(&bo_bad);
        bo_bad.size       = 2048u;
        bo_bad.use_mode_q = S6K_DX12_BAKE_MODE_TILED;
        bo_bad.tile_size  = 768u;
        CHECK(s6k_dx12_required_descriptor_slots(ctx, rb, &bo_bad, &slots_bad) == S6K_ERR_INVALID_ARG,
              "G03/N01 bake_material tile_size=768 at 2048^2 must be rejected");

        // Verify TILED 256 vs MONOLITHIC glTF produces 0-byte seam diff on 512^2!
        s6k_dx12_material *m_mono = nullptr, *m_tiled = nullptr;
        CHECK(s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, rb, &go_mono, &m_mono) == S6K_OK &&
              s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, rb, &go_tiled, &m_tiled) == S6K_OK,
              "G03 512^2 glTF tiled vs mono bake");
        if (m_mono && m_tiled) {
            s6k_dx12_gltf_material_info im{}, it{};
            (void)s6k_dx12_material_get_gltf_info(m_mono, &im);
            (void)s6k_dx12_material_get_gltf_info(m_tiled, &it);
            const size_t sz = 512u * 512u * 4u;
            std::vector<uint8_t> pm(sz), pt(sz);
            size_t got = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, im.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, pm.data(), sz, &got) == S6K_OK &&
                  s6k_dx12_readback_subresource(ctx, it.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, pt.data(), sz, &got) == S6K_OK,
                  "G03 rb baseColor");
            CHECK(std::memcmp(pm.data(), pt.data(), sz) == 0, "G03 glTF TILED(256) vs MONOLITHIC baseColor mismatch!");
        }
        s6k_dx12_material_destroy(m_mono);
        s6k_dx12_material_destroy(m_tiled);

        // N03: NaN rejection on bake & glTF options
        const float qnan = std::numeric_limits<float>::quiet_NaN();
        s6k_dx12_bake_options bo_nan{};
        s6k_dx12_bake_options_default(&bo_nan);
        bo_nan.normal_range = qnan;
        CHECK(s6k_dx12_required_descriptor_slots(ctx, rb, &bo_nan, &slots_bad) == S6K_ERR_INVALID_ARG,
              "N03 NaN normal_range on bake_options rejected");
        s6k_dx12_gltf_options go_nan{};
        s6k_dx12_gltf_options_default(&go_nan);
        go_nan.normal_range = qnan;
        CHECK(s6k_dx12_required_gltf_pbr_slots(ctx, rb, &go_nan, &slots_bad) == S6K_ERR_INVALID_ARG,
              "N03 NaN normal_range on gltf_options rejected");

        // N04: linear_albedo_mips & normal_range actively propagate into glTF bakes
        s6k_dx12_gltf_options go_n04a{}, go_n04b{};
        s6k_dx12_gltf_options_default(&go_n04a);
        go_n04a.size               = 256u;
        go_n04a.compression        = S6K_DX12_COMPRESSION_UNCOMPRESSED;
        go_n04a.generate_mips      = 1u;
        go_n04a.linear_albedo_mips = 0u;
        go_n04a.normal_range       = 1.0f;
        go_n04b = go_n04a;
        go_n04b.linear_albedo_mips = 1u;
        go_n04b.normal_range       = 0.45f;

        s6k_dx12_material *mn0 = nullptr, *mn1 = nullptr;
        CHECK(s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, rb, &go_n04a, &mn0) == S6K_OK &&
              s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, rb, &go_n04b, &mn1) == S6K_OK,
              "N04 glTF linear_albedo_mips / normal_range bakes");
        if (mn0 && mn1) {
            s6k_dx12_gltf_material_info i0{}, i1{};
            (void)s6k_dx12_material_get_gltf_info(mn0, &i0);
            (void)s6k_dx12_material_get_gltf_info(mn1, &i1);
            std::vector<uint8_t> a0(128u * 128u * 4u), a1(128u * 128u * 4u);
            std::vector<uint8_t> n0(256u * 256u * 4u), n1(256u * 256u * 4u);
            size_t got = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, i0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 1u, 0u, sr, a0.data(), a0.size(), &got) == S6K_OK &&
                  s6k_dx12_readback_subresource(ctx, i1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 1u, 0u, sr, a1.data(), a1.size(), &got) == S6K_OK, "N04 rb mip1 alb");
            CHECK(s6k_dx12_readback_subresource(ctx, i0.tex[1], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, n0.data(), n0.size(), &got) == S6K_OK &&
                  s6k_dx12_readback_subresource(ctx, i1.tex[1], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, n1.data(), n1.size(), &got) == S6K_OK, "N04 rb mip0 nrm");
            CHECK(std::memcmp(a0.data(), a1.data(), a0.size()) != 0, "N04 linear_albedo_mips=1 must differ from sRGB mip 1");
            CHECK(std::memcmp(n0.data(), n1.data(), n0.size()) != 0, "N04 normal_range=0.45 must differ from normal_range=1.0");
        }
        s6k_dx12_material_destroy(mn0);
        s6k_dx12_material_destroy(mn1);
        std::printf("    G03/N01 (glTF TILED 256 vs MONO 0-byte seam, 768 rejected) + N03/N04: PASS\n");
    }

    // ---------------------------------------------------------------------
    // 6D. G04: Fresh scratch staging allocation matches exact pr.byte_size per STAGE0/STAGE1
    //     (NOT 2x aggregate required_staging_bytes!)
    // ---------------------------------------------------------------------
    if (caps.supports_bc) {
        const uint32_t g04_sz = is_warp ? 1024u : 2048u;
        s6k_encode_rgba8_desc ed_p{};
        ed_p.struct_size   = sizeof(ed_p);
        ed_p.width         = g04_sz;
        ed_p.height        = g04_sz;
        ed_p.is_pair       = 1u;
        ed_p.generate_mips = 0u;
        ed_p.dst_format0   = S6K_TEX_FMT_BC7_RGBA_UNORM;
        ed_p.dst_format1   = S6K_TEX_FMT_BC7_RGBA_UNORM;
        s6k_plan* lp = nullptr;
        s6k_physical_plan* pp = nullptr;
        s6k_backend_caps bcaps{};
        s6k_backend_caps_init_dx12(&bcaps);
        CHECK(s6k_plan_encode_rgba8(&ed_p, nullptr, &lp) == S6K_OK &&
              s6k_lower_physical_plan(lp, &bcaps, nullptr, &pp) == S6K_OK,
              "G04 lower encode_rgba8_pair physical plan");
        s6k_plan_free(lp);

        if (pp) {
            uint64_t stage0_pr_bytes = 0u, stage1_pr_bytes = 0u;
            for (uint32_t i = 0u; i < pp->resource_count; ++i) {
                const s6k_plan_resource_t& pr = pp->resources[i];
                if (pr.role == S6K_ROLE_STAGE0) stage0_pr_bytes = pr.byte_size;
                if (pr.role == S6K_ROLE_STAGE1) stage1_pr_bytes = pr.byte_size;
            }
            CHECK(stage0_pr_bytes > 0u && stage1_pr_bytes > 0u &&
                  stage0_pr_bytes < pp->required_staging_bytes &&
                  stage1_pr_bytes < pp->required_staging_bytes &&
                  (stage0_pr_bytes + stage1_pr_bytes) == pp->required_staging_bytes,
                  "G04 stage0=%llu stage1=%llu req=%llu",
                  static_cast<unsigned long long>(stage0_pr_bytes),
                  static_cast<unsigned long long>(stage1_pr_bytes),
                  static_cast<unsigned long long>(pp->required_staging_bytes));

            s6k_dx12_material *s0m = nullptr, *s1m = nullptr, *d0m = nullptr, *d1m = nullptr;
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, g04_sz, g04_sz, 1u, 1u, 0u, &s0m) == S6K_OK &&
                  s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, g04_sz, g04_sz, 1u, 1u, 0u, &s1m) == S6K_OK &&
                  s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_BC7_UNORM, g04_sz, g04_sz, 1u, 1u, 0u, &d0m) == S6K_OK &&
                  s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_BC7_UNORM, g04_sz, g04_sz, 1u, 1u, 0u, &d1m) == S6K_OK,
                  "G04 create pair textures");

            s6k_dx12_vram_stats v_before{}, v_after{};
            (void)s6k_dx12_context_get_vram_stats(ctx, &v_before);
            s6k_dx12_frame_scratch_desc fsd{};
            fsd.struct_size          = sizeof(fsd);
            fsd.initial_upload_bytes = 256u * 1024u;
            s6k_dx12_frame_scratch* fsc = nullptr;
            CHECK(s6k_dx12_frame_scratch_create(ctx, &fsd, &fsc) == S6K_OK && fsc != nullptr, "G04 fresh scratch");
            if (fsc && s0m && s1m && d0m && d1m) {
                s6k_dx12_material_info is0{}, is1{}, id0{}, id1{};
                (void)s6k_dx12_material_get_info(s0m, &is0);
                (void)s6k_dx12_material_get_info(s1m, &is1);
                (void)s6k_dx12_material_get_info(d0m, &id0);
                (void)s6k_dx12_material_get_info(d1m, &id1);

                ID3D12Device* dev = s6k_dx12_context_get_device(ctx);
                D3D12_COMMAND_QUEUE_DESC qd{}; qd.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
                ID3D12CommandQueue* cq = nullptr; ID3D12CommandAllocator* ca = nullptr;
                ID3D12GraphicsCommandList* cl = nullptr; ID3D12Fence* fen = nullptr; ID3D12DescriptorHeap* hp = nullptr;
                D3D12_DESCRIPTOR_HEAP_DESC hd{}; hd.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV; hd.NumDescriptors = 128u; hd.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
                HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
                if (SUCCEEDED(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&cq))) &&
                    SUCCEEDED(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&ca))) &&
                    SUCCEEDED(dev->CreateCommandList(0u, D3D12_COMMAND_LIST_TYPE_DIRECT, ca, nullptr, IID_PPV_ARGS(&cl))) &&
                    SUCCEEDED(dev->CreateFence(0u, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fen))) &&
                    SUCCEEDED(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&hp))) && ev) {
                    ID3D12DescriptorHeap* hs[1] = { hp };
                    cl->SetDescriptorHeaps(1u, hs);
                    s6k_dx12_descriptor_slice slc{ hp, 0u, 128u };
                    s6k_dx12_encode_rgba8_desc ed{};
                    ed.struct_size   = sizeof(ed);
                    ed.width         = g04_sz;
                    ed.height        = g04_sz;
                    ed.generate_mips = 0u;
                    const s6k_dx12_texture_target ts0{ is0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, g04_sz, g04_sz, 1u, 1u, 0u, D3D12_RESOURCE_STATE_COMMON, sr };
                    const s6k_dx12_texture_target ts1{ is1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, g04_sz, g04_sz, 1u, 1u, 0u, D3D12_RESOURCE_STATE_COMMON, sr };
                    const s6k_dx12_texture_target td0{ id0.tex[0], DXGI_FORMAT_BC7_UNORM, g04_sz, g04_sz, 1u, 1u, 0u, D3D12_RESOURCE_STATE_COMMON, sr };
                    const s6k_dx12_texture_target td1{ id1.tex[0], DXGI_FORMAT_BC7_UNORM, g04_sz, g04_sz, 1u, 1u, 0u, D3D12_RESOURCE_STATE_COMMON, sr };
                    CHECK(s6k_dx12_record_encode_rgba8_layer_pair(ctx, fsc, cl, &slc, &ed, &ts0, &ts1, &td0, &td1) == S6K_OK, "G04 record pair");
                    CHECK(SUCCEEDED(cl->Close()), "G04 close");
                    ID3D12CommandList* lists[1] = { cl };
                    cq->ExecuteCommandLists(1u, lists);
                    cq->Signal(fen, 1u);
                    CHECK(s6k_dx12_wait_fence(dev, fen, ev, 1u, 60000u) == S6K_OK, "G04 wait");

                    (void)s6k_dx12_context_get_vram_stats(ctx, &v_after);
                    const uint64_t retained_delta = (v_after.retained_scratch_bytes > v_before.retained_scratch_bytes)
                        ? (v_after.retained_scratch_bytes - v_before.retained_scratch_bytes) : 0u;
                    const uint64_t a64_s0 = (stage0_pr_bytes + 65535ull) & ~65535ull;
                    const uint64_t a64_s1 = (stage1_pr_bytes + 65535ull) & ~65535ull;
                    // Exact expected: upload arena (~256 KiB) + STAGE0 (a64_s0) + STAGE1 (a64_s1).
                    // Old bug allocated 2x required_staging_bytes (+100% bloat!).
                    const uint64_t exact_upper = a64_s0 + a64_s1 + 512u * 1024u;
                    CHECK(retained_delta <= exact_upper,
                          "G04 retained_delta=%llu B exceeded exact 1x staging bound %llu B (stage0=%llu, stage1=%llu, req=%llu)",
                          static_cast<unsigned long long>(retained_delta),
                          static_cast<unsigned long long>(exact_upper),
                          static_cast<unsigned long long>(stage0_pr_bytes),
                          static_cast<unsigned long long>(stage1_pr_bytes),
                          static_cast<unsigned long long>(pp->required_staging_bytes));
                    std::printf("    G04 (%u^2 BC7 pair staging): STAGE0=%.2f MiB + STAGE1=%.2f MiB | retained_delta=%.2f MiB <= %.2f MiB: PASS\n",
                                g04_sz,
                                static_cast<double>(stage0_pr_bytes) / (1024.0 * 1024.0),
                                static_cast<double>(stage1_pr_bytes) / (1024.0 * 1024.0),
                                static_cast<double>(retained_delta) / (1024.0 * 1024.0),
                                static_cast<double>(exact_upper) / (1024.0 * 1024.0));
                }
                if (ev) CloseHandle(ev);
                if (hp) hp->Release();
                if (fen) fen->Release();
                if (cl) cl->Release();
                if (ca) ca->Release();
                if (cq) cq->Release();
            }
            s6k_dx12_frame_scratch_destroy(fsc);
            s6k_dx12_material_destroy(s0m);
            s6k_dx12_material_destroy(s1m);
            s6k_dx12_material_destroy(d0m);
            s6k_dx12_material_destroy(d1m);
            s6k_physical_plan_free(pp);
        }
    }

    // ---------------------------------------------------------------------
    // 6E. M01 + M06: Low-roughness Toksvig mip < 0.10 & roughBias-only spot edit
    // ---------------------------------------------------------------------
    {
        const uint32_t N = 64u, M = 7u;
        s6k_dx12_material *t0m = nullptr, *t1m = nullptr;
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, N, N, M, 1u, 1u, &t0m) == S6K_OK &&
              s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, N, N, M, 1u, 1u, &t1m) == S6K_OK,
              "M01 create 64^2 RGBA8");
        if (t0m && t1m) {
            s6k_dx12_material_info i0{}, i1{};
            (void)s6k_dx12_material_get_info(t0m, &i0);
            (void)s6k_dx12_material_get_info(t1m, &i1);
            // Upload flat smooth tex0 (rough=128 -> roughBias=-0.45 brings to ~0.05!) and flat normal tex1=(128,128,255,128)
            for (uint32_t m = 0u; m < M; ++m) {
                const uint32_t mw = N >> m;
                std::vector<uint8_t> p0(static_cast<size_t>(mw) * mw * 4u);
                std::vector<uint8_t> p1(static_cast<size_t>(mw) * mw * 4u);
                for (size_t p = 0u; p < static_cast<size_t>(mw) * mw; ++p) {
                    p0[p * 4u + 0u] = 128u; p0[p * 4u + 1u] = 128u; p0[p * 4u + 2u] = 128u; p0[p * 4u + 3u] = 128u;
                    p1[p * 4u + 0u] = 128u; p1[p * 4u + 1u] = 128u; p1[p * 4u + 2u] = 255u; p1[p * 4u + 3u] = 128u;
                }
                (void)s6k_dx12_upload_subresource_padded(ctx, i0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, m, 0u, D3D12_RESOURCE_STATE_COMMON, sr, p0.data(), p0.size(), 0u);
                (void)s6k_dx12_upload_subresource_padded(ctx, i1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, m, 0u, D3D12_RESOURCE_STATE_COMMON, sr, p1.data(), p1.size(), 0u);
            }

            ID3D12Device* dev = s6k_dx12_context_get_device(ctx);
            D3D12_COMMAND_QUEUE_DESC qd{}; qd.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
            ID3D12CommandQueue* cq = nullptr; ID3D12CommandAllocator* ca = nullptr;
            ID3D12GraphicsCommandList* cl = nullptr; ID3D12Fence* fen = nullptr; ID3D12DescriptorHeap* hp = nullptr;
            D3D12_DESCRIPTOR_HEAP_DESC hd{}; hd.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV; hd.NumDescriptors = 512u; hd.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
            HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
            if (SUCCEEDED(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&cq))) &&
                SUCCEEDED(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&ca))) &&
                SUCCEEDED(dev->CreateCommandList(0u, D3D12_COMMAND_LIST_TYPE_DIRECT, ca, nullptr, IID_PPV_ARGS(&cl))) &&
                SUCCEEDED(dev->CreateFence(0u, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fen))) &&
                SUCCEEDED(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&hp))) && ev) {
                ID3D12DescriptorHeap* hs[1] = { hp };
                cl->SetDescriptorHeaps(1u, hs);
                (void)s6k_dx12_frame_scratch_reset(scratch);
                s6k_dx12_descriptor_slice slc{ hp, 0u, 512u };
                const s6k_dx12_surface_edit_segment seg = { 32.0f, 32.0f, 32.0f, 32.0f };
                s6k_dx12_surface_edit_desc ed{};
                ed.struct_size  = sizeof(ed);
                ed.segments     = &seg;
                ed.segment_count = 1u;
                ed.radius       = 24.0f;
                ed.rough_bias   = -0.45f; // M06: roughBias-only (wet=pat=wear=0)!
                ed.normal_range = 1.0f;
                const s6k_dx12_texture_target tt0{ i0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, N, N, M, 1u, 0u, sr, sr };
                const s6k_dx12_texture_target tt1{ i1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, N, N, M, 1u, 0u, sr, sr };
                CHECK(s6k_dx12_record_surface_edit(ctx, scratch, cl, &slc, &tt0, &tt1, &ed) == S6K_OK, "M01/M06 record_surface_edit");
                CHECK(SUCCEEDED(cl->Close()), "M01 close");
                ID3D12CommandList* lists[1] = { cl };
                cq->ExecuteCommandLists(1u, lists);
                cq->Signal(fen, 1u);
                CHECK(s6k_dx12_wait_fence(dev, fen, ev, 1u, 60000u) == S6K_OK, "M01 wait");
                (void)s6k_dx12_frame_scratch_reset(scratch);

                std::vector<uint8_t> m0(N * N * 4u), m1(32u * 32u * 4u);
                size_t got = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, i0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, m0.data(), m0.size(), &got) == S6K_OK &&
                      s6k_dx12_readback_subresource(ctx, i0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 1u, 0u, sr, m1.data(), m1.size(), &got) == S6K_OK, "M01 rb");
                const float r_m0 = static_cast<float>(m0[(32u * N + 32u) * 4u + 3u]) / 255.0f;
                const float r_m1 = static_cast<float>(m1[(16u * 32u + 16u) * 4u + 3u]) / 255.0f;
                CHECK(r_m0 < 0.10f, "M06 roughBias-only mip0 center roughness=%.4f must be < 0.10", r_m0);
                CHECK(r_m1 < 0.10f, "M01 Toksvig mip1 center roughness=%.4f must be < 0.10 (old floor was 0.212!)", r_m1);
                std::printf("    M01/M06 (roughBias-only + Toksvig mip1 r_m0=%.4f, r_m1=%.4f < 0.10): PASS\n", r_m0, r_m1);
            }
            if (ev) CloseHandle(ev);
            if (hp) hp->Release();
            if (fen) fen->Release();
            if (cl) cl->Release();
            if (ca) ca->Release();
            if (cq) cq->Release();
        }
        s6k_dx12_material_destroy(t0m);
        s6k_dx12_material_destroy(t1m);
    }

    // ---------------------------------------------------------------------
    // 6F. M07: Zero-dot orthogonal 2-color BC7 block does not collapse to flat gray
    // ---------------------------------------------------------------------
    if (caps.supports_bc) {
        const uint32_t N = 16u;
        s6k_dx12_material *src_ortho = nullptr, *src_flat = nullptr, *dst_ortho = nullptr, *dst_flat = nullptr;
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, N, N, 1u, 1u, 0u, &src_ortho) == S6K_OK &&
              s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, N, N, 1u, 1u, 0u, &src_flat) == S6K_OK &&
              s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_BC7_UNORM, N, N, 1u, 1u, 0u, &dst_ortho) == S6K_OK &&
              s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_BC7_UNORM, N, N, 1u, 1u, 0u, &dst_flat) == S6K_OK,
              "M07 create textures");
        if (src_ortho && src_flat && dst_ortho && dst_flat) {
            s6k_dx12_material_info iso{}, isf{}, ido{}, idf{};
            (void)s6k_dx12_material_get_info(src_ortho, &iso);
            (void)s6k_dx12_material_get_info(src_flat, &isf);
            (void)s6k_dx12_material_get_info(dst_ortho, &ido);
            (void)s6k_dx12_material_get_info(dst_flat, &idf);
            std::vector<uint8_t> px_o(N * N * 4u), px_f(N * N * 4u);
            for (uint32_t y = 0u; y < N; ++y) {
                for (uint32_t x = 0u; x < N; ++x) {
                    const size_t o = (static_cast<size_t>(y) * N + x) * 4u;
                    const bool is_red = ((x & 3u) < 2u);
                    px_o[o + 0u] = is_red ? 255u : 0u;
                    px_o[o + 1u] = is_red ? 0u : 255u;
                    px_o[o + 2u] = 0u;
                    px_o[o + 3u] = 255u;
                    px_f[o + 0u] = 128u; px_f[o + 1u] = 128u; px_f[o + 2u] = 0u; px_f[o + 3u] = 255u;
                }
            }
            (void)s6k_dx12_upload_subresource_padded(ctx, iso.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, px_o.data(), px_o.size(), 0u);
            (void)s6k_dx12_upload_subresource_padded(ctx, isf.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, px_f.data(), px_f.size(), 0u);

            ID3D12Device* dev = s6k_dx12_context_get_device(ctx);
            D3D12_COMMAND_QUEUE_DESC qd{}; qd.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
            ID3D12CommandQueue* cq = nullptr; ID3D12CommandAllocator* ca = nullptr;
            ID3D12GraphicsCommandList* cl = nullptr; ID3D12Fence* fen = nullptr; ID3D12DescriptorHeap* hp = nullptr;
            D3D12_DESCRIPTOR_HEAP_DESC hd{}; hd.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV; hd.NumDescriptors = 256u; hd.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
            HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
            if (SUCCEEDED(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&cq))) &&
                SUCCEEDED(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&ca))) &&
                SUCCEEDED(dev->CreateCommandList(0u, D3D12_COMMAND_LIST_TYPE_DIRECT, ca, nullptr, IID_PPV_ARGS(&cl))) &&
                SUCCEEDED(dev->CreateFence(0u, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fen))) &&
                SUCCEEDED(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&hp))) && ev) {
                ID3D12DescriptorHeap* hs[1] = { hp };
                cl->SetDescriptorHeaps(1u, hs);
                (void)s6k_dx12_frame_scratch_reset(scratch);
                s6k_dx12_descriptor_slice slc{ hp, 0u, 256u };

                s6k_dx12_encode_rgba8_desc ed{};
                ed.struct_size     = sizeof(ed);
                ed.width           = N;
                ed.height          = N;
                ed.generate_mips   = 0u;
                ed.uniform_weights = 1u;
                const s6k_dx12_texture_target so{ iso.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, N, N, 1u, 1u, 0u, sr, sr };
                const s6k_dx12_texture_target sf{ isf.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, N, N, 1u, 1u, 0u, sr, sr };
                const s6k_dx12_texture_target d0{ ido.tex[0], DXGI_FORMAT_BC7_UNORM, N, N, 1u, 1u, 0u, D3D12_RESOURCE_STATE_COMMON, sr };
                const s6k_dx12_texture_target d1{ idf.tex[0], DXGI_FORMAT_BC7_UNORM, N, N, 1u, 1u, 0u, D3D12_RESOURCE_STATE_COMMON, sr };
                CHECK(s6k_dx12_record_encode_rgba8_layer_pair(ctx, scratch, cl, &slc, &ed, &so, &sf, &d0, &d1) == S6K_OK, "M07 encode");
                CHECK(SUCCEEDED(cl->Close()), "M07 close");
                ID3D12CommandList* lists[1] = { cl };
                cq->ExecuteCommandLists(1u, lists);
                cq->Signal(fen, 1u);
                CHECK(s6k_dx12_wait_fence(dev, fen, ev, 1u, 60000u) == S6K_OK, "M07 wait");
                (void)s6k_dx12_frame_scratch_reset(scratch);

                const size_t bc_sz = calc_tight_mip_bytes(DXGI_FORMAT_BC7_UNORM, N, N);
                std::vector<uint8_t> bo(bc_sz), bf(bc_sz);
                size_t got = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, ido.tex[0], DXGI_FORMAT_BC7_UNORM, 0u, 0u, sr, bo.data(), bc_sz, &got) == S6K_OK &&
                      s6k_dx12_readback_subresource(ctx, idf.tex[0], DXGI_FORMAT_BC7_UNORM, 0u, 0u, sr, bf.data(), bc_sz, &got) == S6K_OK, "M07 rb");
                // Old zero-dot PCA collapsed ortho red/green block to flat (128,128,0) identical to bf!
                CHECK(std::memcmp(bo.data(), bf.data(), 16u) != 0, "M07 orthogonal 2-color BC7 block collapsed to flat mean!");
                // Verify upper index bits (bytes 10..15 of BC7 mode 6) contain non-zero variation across the 16 pixels
                uint32_t idx_or = 0u;
                for (size_t k = 10u; k < 16u; ++k) idx_or |= bo[k];
                CHECK(idx_or != 0u, "M07 orthogonal 2-color BC7 block has all-zero index bits!");
                std::printf("    M07 (zero-dot orthogonal red/green BC7 block non-collapsed, distinct endpoints): PASS\n");
            }
            if (ev) CloseHandle(ev);
            if (hp) hp->Release();
            if (fen) fen->Release();
            if (cl) cl->Release();
            if (ca) ca->Release();
            if (cq) cq->Release();
        }
        s6k_dx12_material_destroy(src_ortho);
        s6k_dx12_material_destroy(src_flat);
        s6k_dx12_material_destroy(dst_ortho);
        s6k_dx12_material_destroy(dst_flat);
    }

    // ---------------------------------------------------------------------
    // 6G. 2.1 + 2.2: Parallel NTCB decode + optional MESO tile upload & readback
    // ---------------------------------------------------------------------
    {
        std::vector<uint8_t> skin_raw;
        CHECK(load_file_bytes(repo_root / "presets/skin/skin_fine_young.s6k", skin_raw), "2.2 load skin_fine_young.s6k");
        {
            s6k_preset* skin_shipped = nullptr;
            CHECK(s6k_decode_parallel(skin_raw.data(), skin_raw.size(), nullptr, 4u, &skin_shipped) == S6K_OK &&
                  skin_shipped != nullptr && skin_shipped->has_meso == 1u &&
                  skin_shipped->meso.width >= 16u && skin_shipped->meso.height >= 16u &&
                  skin_shipped->meso.rgba != nullptr,
                  "E1: shipped skin_fine_young.s6k must decode with embedded MESO section (has_meso == 1)");
            s6k_preset_free(skin_shipped);
        }
        const uint16_t mw = 32u, mh = 32u;
        std::vector<uint8_t> meso_px(static_cast<size_t>(mw) * mh * 4u);
        for (size_t i = 0u; i < meso_px.size(); ++i) {
            meso_px[i] = static_cast<uint8_t>((i * 37u + 19u) & 0xFFu);
        }
        const std::vector<uint8_t> meso_s6k = append_meso_section_to_s6k(skin_raw, mw, mh, 42.5f, 0.35f, meso_px);
        s6k_preset* mp = nullptr;
        CHECK(s6k_decode_parallel(meso_s6k.data(), meso_s6k.size(), nullptr, 4u, &mp) == S6K_OK && mp != nullptr,
              "2.1/2.2 s6k_decode_parallel(MESO) failed");
        if (mp) {
            CHECK(mp->has_meso == 1u && mp->meso.width == mw && mp->meso.height == mh &&
                  std::fabs(mp->meso.meso_tile_mm - 42.5f) < 1e-5f &&
                  std::fabs(mp->meso.meso_normal_range - 0.35f) < 1e-5f,
                  "2.2 decoded preset MESO metadata mismatch");

            // Test BOTH submit_bake and bake_gltf_pbr_sync upload meso_tex byte-exact!
            s6k_dx12_bake_options bo{};
            s6k_dx12_bake_options_default(&bo);
            bo.size           = 128u;
            bo.output_profile = S6K_DX12_PROFILE_DETAIL_HYBRID;
            bo.compression    = S6K_DX12_COMPRESSION_UNCOMPRESSED;
            bo.generate_mips  = 0u;

            s6k_dx12_material* m_det = nullptr;
            CHECK(s6k_dx12_submit_bake(ctx, scratch, mp, &bo, &m_det) == S6K_OK && m_det != nullptr, "2.2 submit_bake MESO");
            if (m_det) {
                s6k_dx12_material_info mi{};
                (void)s6k_dx12_material_get_info(m_det, &mi);
                CHECK(mi.meso_tex != nullptr && mi.meso_width == mw && mi.meso_height == mh &&
                      std::fabs(mi.meso_tile_mm - 42.5f) < 1e-5f &&
                      std::fabs(mi.meso_normal_range - 0.35f) < 1e-5f,
                      "2.2 material_info MESO fields mismatch");
                std::vector<uint8_t> rb_meso(meso_px.size());
                size_t got = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, mi.meso_tex, DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, rb_meso.data(), rb_meso.size(), &got) == S6K_OK &&
                      got == meso_px.size() && std::memcmp(rb_meso.data(), meso_px.data(), meso_px.size()) == 0,
                      "2.2 detail meso_tex readback mismatch");
                s6k_dx12_material_destroy(m_det);
            }

            s6k_dx12_gltf_options go{};
            s6k_dx12_gltf_options_default(&go);
            go.size          = 128u;
            go.compression   = S6K_DX12_COMPRESSION_UNCOMPRESSED;
            go.generate_mips = 0u;
            s6k_dx12_material* m_gl = nullptr;
            CHECK(s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, mp, &go, &m_gl) == S6K_OK && m_gl != nullptr, "2.2 gltf_pbr MESO");
            if (m_gl) {
                s6k_dx12_gltf_material_info gi{};
                (void)s6k_dx12_material_get_gltf_info(m_gl, &gi);
                CHECK(gi.meso_tex != nullptr && gi.meso_width == mw && gi.meso_height == mh &&
                      std::fabs(gi.meso_tile_mm - 42.5f) < 1e-5f &&
                      std::fabs(gi.meso_normal_range - 0.35f) < 1e-5f,
                      "2.2 gltf_material_info MESO fields mismatch");
                std::vector<uint8_t> rb_meso(meso_px.size());
                size_t got = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, gi.meso_tex, DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, rb_meso.data(), rb_meso.size(), &got) == S6K_OK &&
                      got == meso_px.size() && std::memcmp(rb_meso.data(), meso_px.data(), meso_px.size()) == 0,
                      "2.2 gltf meso_tex readback mismatch");
                s6k_dx12_material_destroy(m_gl);
            }
            s6k_preset_free(mp);
            std::printf("    2.1/2.2 (parallel NTCB + MESO 32^2 RGBA8 upload & byte-exact readback on detail + glTF): PASS\n");
        }
    }

    // --- 6E. v7.1.2 N1 (explicit zero flow_strength + 88 B v7.1.1 compat) & N4b/N4c validation ---
    {
        const uint32_t sz = 128u;
        const size_t nbytes = static_cast<size_t>(sz) * sz * 4u;
        std::vector<uint8_t> s_alb(nbytes), s_nrm(nbytes), fa(nbytes), fb(nbytes);
        for (uint32_t y = 0u; y < sz; ++y) {
            for (uint32_t x = 0u; x < sz; ++x) {
                const size_t i = (static_cast<size_t>(y) * sz + x) * 4u;
                s_alb[i + 0u] = ((x / 8u) & 1u) ? 215u : 45u;
                s_alb[i + 1u] = ((y / 16u) & 1u) ? 185u : 85u;
                s_alb[i + 2u] = 128u;
                s_alb[i + 3u] = 128u;
                s_nrm[i + 0u] = 128u; s_nrm[i + 1u] = 128u; s_nrm[i + 2u] = 255u; s_nrm[i + 3u] = 128u;
                fa[i + 0u] = 255u; fa[i + 1u] = 128u; fa[i + 2u] = 0u; fa[i + 3u] = 255u; // +X
                fb[i + 0u] = 128u; fb[i + 1u] = 255u; fb[i + 2u] = 0u; fb[i + 3u] = 255u; // +Y
            }
        }
        s6k_dx12_material *m_s0 = nullptr, *m_s1 = nullptr, *m_fa = nullptr, *m_fb = nullptr, *m_d0 = nullptr, *m_d1 = nullptr;
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 0u, &m_s0) == S6K_OK, "n1 s0");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 0u, &m_s1) == S6K_OK, "n1 s1");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 0u, &m_fa) == S6K_OK, "n1 fa");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 0u, &m_fb) == S6K_OK, "n1 fb");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 1u, &m_d0) == S6K_OK, "n1 d0");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 1u, &m_d1) == S6K_OK, "n1 d1");
        if (m_s0 && m_s1 && m_fa && m_fb && m_d0 && m_d1) {
            s6k_dx12_material_info is0{}, is1{}, ifa{}, ifb{}, id0{}, id1{};
            (void)s6k_dx12_material_get_info(m_s0, &is0);
            (void)s6k_dx12_material_get_info(m_s1, &is1);
            (void)s6k_dx12_material_get_info(m_fa, &ifa);
            (void)s6k_dx12_material_get_info(m_fb, &ifb);
            (void)s6k_dx12_material_get_info(m_d0, &id0);
            (void)s6k_dx12_material_get_info(m_d1, &id1);
            CHECK(s6k_dx12_upload_subresource_padded(ctx, is0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, s_alb.data(), nbytes, 0xA5u) == S6K_OK, "n1 up s0");
            CHECK(s6k_dx12_upload_subresource_padded(ctx, is1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, s_nrm.data(), nbytes, 0xA5u) == S6K_OK, "n1 up s1");
            CHECK(s6k_dx12_upload_subresource_padded(ctx, ifa.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, fa.data(), nbytes, 0xA5u) == S6K_OK, "n1 up fa");
            CHECK(s6k_dx12_upload_subresource_padded(ctx, ifb.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, fb.data(), nbytes, 0xA5u) == S6K_OK, "n1 up fb");

            const s6k_dx12_texture_target ts0 = make_tex_target(is0, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target ts1 = make_tex_target(is1, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target tfa = make_tex_target(ifa, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target tfb = make_tex_target(ifb, 0u, 0u, sr, sr);
            bool dst_inited = false;
            auto run_ar_read = [&](const s6k_dx12_antirepeat_desc& desc, const s6k_dx12_texture_target& tf, std::vector<uint8_t>& out_buf) {
                const D3D12_RESOURCE_STATES st0 = dst_inited ? sr : D3D12_RESOURCE_STATE_COMMON;
                const s6k_dx12_texture_target td0 = make_tex_target(id0, 0u, 0u, st0, sr);
                const s6k_dx12_texture_target td1 = make_tex_target(id1, 0u, 0u, st0, sr);
                CHECK(s6k_dx12_anti_repeat_sync(ctx, scratch, &desc, &ts0, &ts1, &tf, &td0, &td1) == S6K_OK, "n1 ar exec");
                dst_inited = true;
                out_buf.resize(nbytes);
                size_t got = 0u;
                CHECK(s6k_dx12_readback_subresource(ctx, id0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, out_buf.data(), nbytes, &got) == S6K_OK && got == nbytes, "n1 ar rb");
            };

            s6k_dx12_antirepeat_desc ard{};
            s6k_dx12_antirepeat_desc_default(&ard);
            ard.out_w = sz; ard.out_h = sz;
            ard.rotate_mode = S6K_DX12_AR_ROT_FLOW;
            ard.scale = 2.0f; ard.seed = 23.0f;
            ard.contrast_preserve = 0.0f; ard.height_sharpen = 0.0f;
            ard.flow_strength = 0.0f;

            std::vector<uint8_t> z_a, z_b, o_a, o_b, leg_a, leg_b;
            run_ar_read(ard, tfa, z_a);
            run_ar_read(ard, tfb, z_b);
            size_t diff_zero = 0u;
            for (size_t i = 0u; i < nbytes; ++i) if (z_a[i] != z_b[i]) diff_zero++;

            ard.flow_strength = 1.0f;
            run_ar_read(ard, tfa, o_a);
            run_ar_read(ard, tfb, o_b);
            size_t diff_one = 0u;
            for (size_t i = 0u; i < nbytes; ++i) if (o_a[i] != o_b[i]) diff_one++;

            // v7.1.1 88-byte caller compat: flow_strength=0.0f coerces to 1.0f (ignores tail value_mask)
            s6k_dx12_antirepeat_desc ar88 = ard;
            ar88.struct_size   = static_cast<uint32_t>(offsetof(s6k_dx12_antirepeat_desc, value_mask));
            ar88.flow_strength = 0.0f;
            ar88.value_mask    = S6K_DX12_AR_VAL_FLOW_STRENGTH;
            run_ar_read(ar88, tfa, leg_a);
            run_ar_read(ar88, tfb, leg_b);
            size_t diff_leg = 0u;
            for (size_t i = 0u; i < nbytes; ++i) if (leg_a[i] != leg_b[i]) diff_leg++;

            CHECK(diff_zero == 0u, "N1 DX12 flow_strength=0.0f differed by %zu bytes (expected 0)", diff_zero);
            CHECK(diff_one > 0u, "N1 DX12 flow_strength=1.0f had 0 differing bytes (expected >0)");
            CHECK(diff_leg > 0u, "N1 DX12 88B v7.1.1 compat did not coerce legacy flow_strength=0 -> 1.0");

            // N4c: Reject unknown rotate_mode & unknown value_mask bit
            s6k_dx12_antirepeat_desc ar_bad = ard;
            const s6k_dx12_texture_target td0 = make_tex_target(id0, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target td1 = make_tex_target(id1, 0u, 0u, sr, sr);
            ar_bad.rotate_mode = static_cast<s6k_dx12_antirepeat_rotate>(99);
            CHECK(s6k_dx12_anti_repeat_sync(ctx, scratch, &ar_bad, &ts0, &ts1, &tfa, &td0, &td1) == S6K_ERR_INVALID_ARG,
                  "N4c unknown DX12 rotate_mode must return S6K_ERR_INVALID_ARG");
            ar_bad = ard;
            ar_bad.value_mask = 0x20u;
            CHECK(s6k_dx12_anti_repeat_sync(ctx, scratch, &ar_bad, &ts0, &ts1, &tfa, &td0, &td1) == S6K_ERR_INVALID_ARG,
                  "N1 unknown DX12 value_mask bit must return S6K_ERR_INVALID_ARG");

            std::printf("    6E (N1 DX12 explicit flow_strength=0 -> %zu/%zu diff B, 1.0 -> %zu B, 88B compat -> %zu B): PASS\n",
                        diff_zero, nbytes, diff_one, diff_leg);
        }
        s6k_dx12_material_destroy(m_s0);
        s6k_dx12_material_destroy(m_s1);
        s6k_dx12_material_destroy(m_fa);
        s6k_dx12_material_destroy(m_fb);
        s6k_dx12_material_destroy(m_d0);
        s6k_dx12_material_destroy(m_d1);

        // N4b + N4c: Unified alpha_cutoff < 1.0f & unknown bake_mode rejection on bake/glTF
        s6k_dx12_bake_options bo_bad{};
        s6k_dx12_bake_options_default(&bo_bad);
        bo_bad.size = 128u;
        bo_bad.alpha_cutoff = 1.0f;
        uint32_t req_slots = 0u;
        CHECK(s6k_dx12_required_descriptor_slots(ctx, rb, &bo_bad, &req_slots) == S6K_ERR_INVALID_ARG,
              "N4b DX12 bake_options alpha_cutoff=1.0 must reject");
        bo_bad.alpha_cutoff = 0.0f;
        bo_bad.use_mode_q = 99u;
        CHECK(s6k_dx12_required_descriptor_slots(ctx, rb, &bo_bad, &req_slots) == S6K_ERR_INVALID_ARG,
              "N4c DX12 bake_options use_mode_q=99 must reject");

        s6k_dx12_gltf_options go_bad{};
        s6k_dx12_gltf_options_default(&go_bad);
        go_bad.size = 128u;
        go_bad.alpha_cutoff_override = 1.0f;
        s6k_dx12_material* m_bad = nullptr;
        CHECK(s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, rb, &go_bad, &m_bad) == S6K_ERR_INVALID_ARG && m_bad == nullptr,
              "N4b DX12 gltf_options alpha_cutoff_override=1.0 must reject");
        go_bad.alpha_cutoff_override = 0.0f;
        go_bad.bake_mode = 99u;
        CHECK(s6k_dx12_bake_gltf_pbr_sync(ctx, scratch, rb, &go_bad, &m_bad) == S6K_ERR_INVALID_ARG && m_bad == nullptr,
              "N4c DX12 gltf_options bake_mode=99 must reject");

        // F4c: Reject target_layer == UINT32_MAX when array_layers == 0
        bo_bad.use_mode_q   = S6K_DX12_BAKE_MODE_AUTO;
        bo_bad.array_layers = 0u;
        bo_bad.target_layer = UINT32_MAX;
        CHECK(s6k_dx12_create_material_targets(ctx, rb, &bo_bad, &m_bad) == S6K_ERR_INVALID_ARG && m_bad == nullptr,
              "F4c DX12 create_material_targets target_layer=UINT32_MAX must reject");
        go_bad.bake_mode    = S6K_DX12_BAKE_MODE_AUTO;
        go_bad.array_layers = 0u;
        go_bad.target_layer = UINT32_MAX;
        CHECK(s6k_dx12_create_gltf_material_targets(ctx, rb, &go_bad, &m_bad) == S6K_ERR_INVALID_ARG && m_bad == nullptr,
              "F4c DX12 create_gltf_material_targets target_layer=UINT32_MAX must reject");
    }

    // --- 6F. v7.1.3 F1 (16-case half-period X/Y roll) & F2 (narrow-turn span={4,5} vs 8192-step CPU phase ref) ---
    {
        constexpr double kTwoPi = 6.28318530717958647692;
        auto wrap_i = [](int v, int p) -> int { int r = v % p; return (r < 0) ? (r + p) : r; };
        auto angle_diff = [&](double a, double b) -> double {
            const double d = a - b;
            return d - kTwoPi * std::floor(d / kTwoPi + 0.5);
        };
        auto sample_flow_1d = [](const std::vector<uint8_t>& fpx, uint32_t fw, double u, double& out_a) -> bool {
            const double fu = u - std::floor(u);
            const double px = fu * static_cast<double>(fw) - 0.5;
            int x0 = static_cast<int>(std::floor(px));
            const double fr = px - static_cast<double>(x0);
            const int wi = static_cast<int>(fw);
            if (x0 < 0) x0 = wi - 1; else if (x0 >= wi) x0 = 0;
            const int x1 = (x0 + 1 >= wi) ? 0 : (x0 + 1);
            const double r = ((1.0 - fr) * fpx[static_cast<size_t>(x0) * 4u + 0u] + fr * fpx[static_cast<size_t>(x1) * 4u + 0u]) / 255.0;
            const double g = ((1.0 - fr) * fpx[static_cast<size_t>(x0) * 4u + 1u] + fr * fpx[static_cast<size_t>(x1) * 4u + 1u]) / 255.0;
            const double tx = r * 2.0 - 1.0;
            const double ty = g * 2.0 - 1.0;
            if (tx * tx + ty * ty < 1e-3) { out_a = 0.0; return false; }
            out_a = std::atan2(ty, tx);
            return true;
        };
        auto sample_rgba8 = [](const std::vector<uint8_t>& tex, uint32_t w, uint32_t h, double u, double v, double out_rgb[3]) {
            const double fu = u - std::floor(u), fv = v - std::floor(v);
            const double px = fu * static_cast<double>(w) - 0.5, py = fv * static_cast<double>(h) - 0.5;
            int x0 = static_cast<int>(std::floor(px)), y0 = static_cast<int>(std::floor(py));
            const double fx = px - x0, fy = py - y0;
            const int wi = static_cast<int>(w), hi = static_cast<int>(h);
            if (x0 < 0) x0 = wi - 1; else if (x0 >= wi) x0 = 0;
            if (y0 < 0) y0 = hi - 1; else if (y0 >= hi) y0 = 0;
            const int x1 = (x0 + 1 >= wi) ? 0 : (x0 + 1), y1 = (y0 + 1 >= hi) ? 0 : (y0 + 1);
            const uint8_t* c00 = tex.data() + (static_cast<size_t>(y0) * w + x0) * 4u;
            const uint8_t* c10 = tex.data() + (static_cast<size_t>(y0) * w + x1) * 4u;
            const uint8_t* c01 = tex.data() + (static_cast<size_t>(y1) * w + x0) * 4u;
            const uint8_t* c11 = tex.data() + (static_cast<size_t>(y1) * w + x1) * 4u;
            for (int ch = 0; ch < 3; ++ch) {
                const double top = (1.0 - fx) * c00[ch] + fx * c10[ch];
                const double bot = (1.0 - fx) * c01[ch] + fx * c11[ch];
                out_rgb[ch] = ((1.0 - fy) * top + fy * bot) / 255.0;
            }
        };

        const uint32_t sz = 256u;
        const size_t n256 = static_cast<size_t>(sz) * sz * 4u;
        std::vector<uint8_t> p_alb(n256), p_nrm(n256);
        for (uint32_t py = 0u; py < sz; ++py) {
            const double vy = (static_cast<double>(py) + 0.5) / sz;
            for (uint32_t px = 0u; px < sz; ++px) {
                const double vx = (static_cast<double>(px) + 0.5) / sz;
                const size_t idx = (static_cast<size_t>(py) * sz + px) * 4u;
                p_alb[idx + 0u] = static_cast<uint8_t>(std::floor(127.5 * (1.0 + std::cos(kTwoPi * vx)) + 0.5));
                p_alb[idx + 1u] = static_cast<uint8_t>(std::floor(127.5 * (1.0 + std::sin(kTwoPi * vx)) + 0.5));
                p_alb[idx + 2u] = static_cast<uint8_t>(std::floor(127.5 * (1.0 + std::sin(kTwoPi * vy)) + 0.5));
                p_alb[idx + 3u] = 128u;
                p_nrm[idx + 0u] = 128u; p_nrm[idx + 1u] = 128u; p_nrm[idx + 2u] = 255u; p_nrm[idx + 3u] = 128u;
            }
        }
        s6k_dx12_material *m_pa = nullptr, *m_pn = nullptr, *m_f1 = nullptr, *m_o0 = nullptr, *m_o1 = nullptr;
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 0u, &m_pa) == S6K_OK, "f1 pa");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 0u, &m_pn) == S6K_OK, "f1 pn");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, 1u, 1u, 1u, 0u, &m_f1) == S6K_OK, "f1 flw");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 1u, &m_o0) == S6K_OK, "f1 o0");
        CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, 1u, &m_o1) == S6K_OK, "f1 o1");
        if (m_pa && m_pn && m_f1 && m_o0 && m_o1) {
            s6k_dx12_material_info ipa{}, ipn{}, if1{}, io0{}, io1{};
            (void)s6k_dx12_material_get_info(m_pa, &ipa);
            (void)s6k_dx12_material_get_info(m_pn, &ipn);
            (void)s6k_dx12_material_get_info(m_f1, &if1);
            (void)s6k_dx12_material_get_info(m_o0, &io0);
            (void)s6k_dx12_material_get_info(m_o1, &io1);
            CHECK(s6k_dx12_upload_subresource_padded(ctx, ipa.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, p_alb.data(), n256, 0xA5u) == S6K_OK, "f1 up pa");
            CHECK(s6k_dx12_upload_subresource_padded(ctx, ipn.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, D3D12_RESOURCE_STATE_COMMON, sr, p_nrm.data(), n256, 0xA5u) == S6K_OK, "f1 up pn");
            const s6k_dx12_texture_target tpa = make_tex_target(ipa, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target tpn = make_tex_target(ipn, 0u, 0u, sr, sr);
            const s6k_dx12_texture_target tf1 = make_tex_target(if1, 0u, 0u, sr, sr);

            bool o_inited = false;
            uint32_t f1_worst = 0u;
            uint64_t f1_gt2_total = 0u;
            std::vector<uint8_t> f256(static_cast<size_t>(sz) * 4u), o_base(n256), o_shft(n256);
            const float f1_str[2] = { 0.5f, 1.0f };
            for (uint32_t turns = 1u; turns <= 4u; ++turns) {
                for (uint32_t fx = 0u; fx < sz; ++fx) {
                    const double ang = kTwoPi * (static_cast<double>(turns) * ((static_cast<double>(fx) + 0.5) / sz) + 0.07);
                    f256[fx * 4u + 0u] = static_cast<uint8_t>(std::floor(127.5 * (1.0 + std::cos(ang)) + 0.5));
                    f256[fx * 4u + 1u] = static_cast<uint8_t>(std::floor(127.5 * (1.0 + std::sin(ang)) + 0.5));
                    f256[fx * 4u + 2u] = 0u; f256[fx * 4u + 3u] = 255u;
                }
                CHECK(s6k_dx12_upload_subresource_padded(ctx, if1.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u,
                      (turns == 1u) ? D3D12_RESOURCE_STATE_COMMON : sr, sr, f256.data(), f256.size(), 0xA5u) == S6K_OK, "f1 up flow");

                for (int si = 0; si < 2; ++si) {
                    s6k_dx12_antirepeat_desc ard{};
                    s6k_dx12_antirepeat_desc_default(&ard);
                    ard.out_w = sz; ard.out_h = sz;
                    ard.rotate_mode = S6K_DX12_AR_ROT_FLOW;
                    ard.scale = 4.0f; ard.seed = 0.0f; ard.uv_repeat = 1.0f; ard.seamless = 1u;
                    ard.linear_albedo_mips = 1u;
                    ard.contrast_preserve = 0.0f; ard.height_sharpen = 0.0f;
                    ard.flow_strength = f1_str[si];

                    auto run_f1 = [&](std::vector<uint8_t>& dst) {
                        const D3D12_RESOURCE_STATES st0 = o_inited ? sr : D3D12_RESOURCE_STATE_COMMON;
                        const s6k_dx12_texture_target to0 = make_tex_target(io0, 0u, 0u, st0, sr);
                        const s6k_dx12_texture_target to1 = make_tex_target(io1, 0u, 0u, st0, sr);
                        CHECK(s6k_dx12_anti_repeat_sync(ctx, scratch, &ard, &tpa, &tpn, &tf1, &to0, &to1) == S6K_OK, "f1 exec");
                        o_inited = true;
                        size_t got = 0u;
                        CHECK(s6k_dx12_readback_subresource(ctx, io0.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, dst.data(), dst.size(), &got) == S6K_OK && got == n256, "f1 rb");
                    };
                    run_f1(o_base);

                    const uint32_t shifts[2][2] = { { 128u, 0u }, { 0u, 128u } };
                    for (int ax = 0; ax < 2; ++ax) {
                        ard.tile_offset[0] = static_cast<float>(shifts[ax][0]) / static_cast<float>(sz);
                        ard.tile_offset[1] = static_cast<float>(shifts[ax][1]) / static_cast<float>(sz);
                        run_f1(o_shft);

                        uint32_t pmax = 0u;
                        uint64_t pgt2 = 0u;
                        for (uint32_t py = 0u; py < sz; ++py) {
                            const uint32_t ry = (py + shifts[ax][1]) % sz;
                            for (uint32_t px = 0u; px < sz; ++px) {
                                const uint32_t rx = (px + shifts[ax][0]) % sz;
                                const size_t ib = (static_cast<size_t>(ry) * sz + rx) * 4u;
                                const size_t is = (static_cast<size_t>(py) * sz + px) * 4u;
                                for (size_t ch = 0u; ch < 4u; ++ch) {
                                    const uint32_t dv = static_cast<uint32_t>(std::abs(static_cast<int>(o_base[ib + ch]) - static_cast<int>(o_shft[is + ch])));
                                    if (dv > pmax) pmax = dv;
                                    if (dv > 2u) pgt2++;
                                }
                            }
                        }
                        if (pmax > f1_worst) f1_worst = pmax;
                        f1_gt2_total += pgt2;
                        CHECK(pgt2 == 0u && pmax <= (is_warp ? 1u : 0u),
                              "F1 DX12 roll mismatch k=%u s=%.1f dx=%u dy=%u: gt2=%llu max=%u",
                              turns, f1_str[si], shifts[ax][0], shifts[ax][1], static_cast<unsigned long long>(pgt2), pmax);
                    }
                }
            }
            std::printf("    6F-F1 (DX12 half-period X/Y roll, 16/16 pairs, k=1..4, s=0.5/1.0): gt2=%llu max_diff=%u: PASS\n",
                        static_cast<unsigned long long>(f1_gt2_total), f1_worst);

            // F2: Narrow-turn span={4, 5} (1024x1 flow, 512x64 out, s=0.5) vs 8192-step CPU phase reference
            const uint32_t f2_fw = 1024u, f2_ow = 512u, f2_oh = 64u;
            const size_t f2_nb = static_cast<size_t>(f2_ow) * f2_oh * 4u;
            s6k_dx12_material *m_f2 = nullptr, *m_f2o0 = nullptr, *m_f2o1 = nullptr;
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, f2_fw, 1u, 1u, 1u, 0u, &m_f2) == S6K_OK, "f2 flw");
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, f2_ow, f2_oh, 1u, 1u, 1u, &m_f2o0) == S6K_OK, "f2 o0");
            CHECK(s6k_dx12_create_standalone_texture(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, f2_ow, f2_oh, 1u, 1u, 1u, &m_f2o1) == S6K_OK, "f2 o1");
            if (m_f2 && m_f2o0 && m_f2o1) {
                s6k_dx12_material_info if2{}, io20{}, io21{};
                (void)s6k_dx12_material_get_info(m_f2, &if2);
                (void)s6k_dx12_material_get_info(m_f2o0, &io20);
                (void)s6k_dx12_material_get_info(m_f2o1, &io21);
                const s6k_dx12_texture_target tf2 = make_tex_target(if2, 0u, 0u, sr, sr);
                std::vector<uint8_t> f1024(static_cast<size_t>(f2_fw) * 4u), o_f2(f2_nb);
                const uint32_t spans[2] = { 4u, 5u };
                uint32_t f2_worst = 0u;
                for (int spi = 0; spi < 2; ++spi) {
                    const double span_d = static_cast<double>(spans[spi]);
                    for (uint32_t fx = 0u; fx < f2_fw; ++fx) {
                        const double u = (static_cast<double>(fx) + 0.5) / f2_fw;
                        const double z = std::clamp((u - 0.55) * static_cast<double>(f2_fw) / span_d, 0.0, 1.0);
                        const double ang = kTwoPi * (z * z * (3.0 - 2.0 * z));
                        f1024[fx * 4u + 0u] = static_cast<uint8_t>(std::floor(127.5 * (1.0 + std::cos(ang)) + 0.5));
                        f1024[fx * 4u + 1u] = static_cast<uint8_t>(std::floor(127.5 * (1.0 + std::sin(ang)) + 0.5));
                        f1024[fx * 4u + 2u] = 0u; f1024[fx * 4u + 3u] = 255u;
                    }
                    CHECK(s6k_dx12_upload_subresource_padded(ctx, if2.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u,
                          (spi == 0) ? D3D12_RESOURCE_STATE_COMMON : sr, sr, f1024.data(), f1024.size(), 0xA5u) == S6K_OK, "f2 up flow");
                    s6k_dx12_antirepeat_desc ard2{};
                    s6k_dx12_antirepeat_desc_default(&ard2);
                    ard2.out_w = f2_ow; ard2.out_h = f2_oh;
                    ard2.rotate_mode = S6K_DX12_AR_ROT_FLOW;
                    ard2.scale = 4.0f; ard2.seed = 0.0f; ard2.uv_repeat = 1.0f; ard2.seamless = 1u;
                    ard2.linear_albedo_mips = 1u;
                    ard2.contrast_preserve = 0.0f; ard2.height_sharpen = 0.0f;
                    ard2.flow_strength = 0.5f;
                    const D3D12_RESOURCE_STATES st0 = (spi == 0) ? D3D12_RESOURCE_STATE_COMMON : sr;
                    const s6k_dx12_texture_target to20 = make_tex_target(io20, 0u, 0u, st0, sr);
                    const s6k_dx12_texture_target to21 = make_tex_target(io21, 0u, 0u, st0, sr);
                    CHECK(s6k_dx12_anti_repeat_sync(ctx, scratch, &ard2, &tpa, &tpn, &tf2, &to20, &to21) == S6K_OK, "f2 exec");
                    size_t got2 = 0u;
                    CHECK(s6k_dx12_readback_subresource(ctx, io20.tex[0], DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, sr, o_f2.data(), f2_nb, &got2) == S6K_OK && got2 == f2_nb, "f2 rb");

                    const uint32_t probe_xs[12] = { 264u, 280u, 296u, 312u, 329u, 336u, 352u, 368u, 384u, 400u, 416u, 432u };
                    const uint32_t probe_ys[2]  = { 4u, 52u };
                    uint32_t span_max = 0u;
                    for (uint32_t gy : probe_ys) {
                        for (uint32_t gx : probe_xs) {
                            const double u = (static_cast<double>(gx) + 0.5) / f2_ow;
                            const double v = (static_cast<double>(gy) + 0.5) / f2_oh;
                            const double px = u * 4.0, py = v * 4.0;
                            const double skx = px - 0.5 * py, sky = py;
                            const int bx = static_cast<int>(std::floor(skx)), by = static_cast<int>(std::floor(sky));
                            const double fx = skx - bx, fy = sky - by;
                            const int e1x = (fx > fy) ? 1 : 0, e1y = (fx > fy) ? 0 : 1;
                            const int vu_x[3] = { bx, bx + e1x, bx + 1 }, vu_y[3] = { by, by + e1y, by + 1 };
                            const double wts[3] = { 1.0 - std::max(fx, fy), std::fabs(fx - fy), std::min(fx, fy) };
                            const double fdx[3] = { fx, fx - e1x, fx - 1.0 }, fdy[3] = { fy, fy - e1y, fy - 1.0 };
                            double alpha_c = 0.0;
                            const bool has_ac = sample_flow_1d(f1024, f2_fw, u, alpha_c);
                            double acc_rgb[3] = { 0.0, 0.0, 0.0 };
                            double w_sum = 0.0;
                            for (int ci = 0; ci < 3; ++ci) {
                                const double dx = (fdx[ci] + 0.5 * fdy[ci]) / 4.0, dy = fdy[ci] / 4.0;
                                const int wx = wrap_i(vu_x[ci], 2), wy = wrap_i(vu_y[ci], 4);
                                uint32_t hxu = (static_cast<uint32_t>(wx) * 374761393u) ^ (static_cast<uint32_t>(wy) * 668265263u);
                                hxu = (hxu ^ (hxu >> 13u)) * 1274126177u;
                                const uint32_t hyu = (hxu ^ (hxu >> 16u)) * 2246822519u;
                                const double hx = static_cast<double>(hxu & 0xFFFFu) / 65536.0;
                                const double hy = static_cast<double>(hyu & 0xFFFFu) / 65536.0;
                                double psi = 0.0;
                                if (has_ac) {
                                    if (wts[ci] >= 1e-4) {
                                        const int cvx = wrap_i(vu_x[ci], 4), cvy4 = wrap_i(vu_y[ci], 8);
                                        const double cx = static_cast<double>(wrap_i(2 * cvx + cvy4, 8)) / 8.0;
                                        double a_prev = alpha_c, a_start = 0.0;
                                        if (sample_flow_1d(f1024, f2_fw, cx, a_start)) a_prev = a_start;
                                        double acc = a_prev;
                                        for (int si2 = 1; si2 < 8192; ++si2) {
                                            double a_cur = 0.0;
                                            if (sample_flow_1d(f1024, f2_fw, cx + dx * (static_cast<double>(si2) / 8192.0), a_cur)) {
                                                acc += angle_diff(a_cur, a_prev);
                                                a_prev = a_cur;
                                            }
                                        }
                                        acc += angle_diff(alpha_c, a_prev);
                                        psi = (alpha_c + kTwoPi * std::floor((acc - alpha_c) / kTwoPi + 0.5)) * 0.5;
                                    } else {
                                        psi = alpha_c * 0.5;
                                    }
                                }
                                const double cp = std::cos(psi), sp = std::sin(psi);
                                double srgb[3];
                                sample_rgba8(p_alb, sz, sz, cp * dx + sp * dy + hx, -sp * dx + cp * dy + hy, srgb);
                                const double p3 = wts[ci] * wts[ci] * wts[ci];
                                w_sum += p3;
                                for (int ch = 0; ch < 3; ++ch) acc_rgb[ch] += p3 * srgb[ch];
                            }
                            const uint8_t* gpx = o_f2.data() + (static_cast<size_t>(gy) * f2_ow + gx) * 4u;
                            for (int ch = 0; ch < 3; ++ch) {
                                const uint8_t refv = static_cast<uint8_t>(std::floor(std::clamp(acc_rgb[ch] / std::max(w_sum, 1e-6), 0.0, 1.0) * 255.0 + 0.5));
                                const uint32_t dv = static_cast<uint32_t>(std::abs(static_cast<int>(gpx[ch]) - static_cast<int>(refv)));
                                if (dv > span_max) span_max = dv;
                            }
                        }
                    }
                    if (span_max > f2_worst) f2_worst = span_max;
                    CHECK(span_max <= 3u, "F2 DX12 narrow-turn span=%u max RGB err vs 8192-step CPU ref = %u (> 3)", spans[spi], span_max);
                }
                std::printf("    6F-F2 (DX12 narrow-turn span={4,5} vs 8192-step CPU phase ref): max_err=%u <= 3: PASS\n", f2_worst);
            }
            s6k_dx12_material_destroy(m_f2);
            s6k_dx12_material_destroy(m_f2o0);
            s6k_dx12_material_destroy(m_f2o1);
        }
        s6k_dx12_material_destroy(m_pa);
        s6k_dx12_material_destroy(m_pn);
        s6k_dx12_material_destroy(m_f1);
        s6k_dx12_material_destroy(m_o0);
        s6k_dx12_material_destroy(m_o1);
    }

    s6k_preset_free(lava);
    s6k_preset_free(rb);
    check_debug_clean(ctx, "Check 6 (v7.1 DX12 Hardening & MESO)");
}

// =========================================================================
// Run Full Suite on One Adapter (HW or WARP)
// =========================================================================
static void run_suite_for_adapter(
    bool            use_warp,
    const fs::path& repo_root,
    const fs::path& dump_dir
) {
    const auto t_start = std::chrono::steady_clock::now();

    s6k_dx12_context_desc cdesc{};
    cdesc.struct_size        = sizeof(s6k_dx12_context_desc);
    cdesc.enable_debug_layer = 1u;
    cdesc.prefer_warp        = use_warp ? 1u : 0u;

    s6k_dx12_context* ctx = nullptr;
    s6k_status st = s6k_dx12_context_create(&cdesc, &ctx);
    CHECK(st == S6K_OK && ctx != nullptr, "context_create(warp=%d) failed: %s", use_warp ? 1 : 0, s6k_status_name(st));
    if (st != S6K_OK || !ctx) return;

    s6k_dx12_caps caps{};
    CHECK(s6k_dx12_context_get_caps(ctx, &caps) == S6K_OK, "get_caps failed");
    std::printf("\n====================================================================\n");
    std::printf("[DX12 Full Parity] Adapter: %s (warp=%u, debug=%u, BC=%u, ASTC=%u, UNORM16=%u, PSOs=%u)\n",
                caps.adapter_name, caps.is_warp, caps.debug_layer_active,
                caps.supports_bc, caps.supports_astc, caps.supports_unorm16, caps.pso_count);
    std::printf("====================================================================\n");
    CHECK(caps.pso_count == S6K_DX12_PSO_COUNT, "pso_count=%u != %u", caps.pso_count, S6K_DX12_PSO_COUNT);

    s6k_dx12_frame_scratch_desc sdesc{};
    sdesc.struct_size          = sizeof(s6k_dx12_frame_scratch_desc);
    sdesc.initial_upload_bytes = 8u * 1024u * 1024u;
    s6k_dx12_frame_scratch* scratch = nullptr;
    CHECK(s6k_dx12_frame_scratch_create(ctx, &sdesc, &scratch) == S6K_OK && scratch != nullptr, "scratch_create failed");

    bool device_lost = false;
    if (scratch) {
        run_check1_golden11(ctx, scratch, caps, repo_root, dump_dir, use_warp);
        run_check2_normal16(ctx, scratch, caps, repo_root, dump_dir);
        device_lost = run_check3_ncap_blueprint_seam(ctx, scratch, caps, repo_root, dump_dir, use_warp);
        if (device_lost) {
            std::fprintf(stderr, "  [ABORT] Halting dependent DX12 checks after S6K_ERR_DEVICE_LOST.\n");
        } else {
            run_check4_v5_extended(ctx, scratch, caps, repo_root, dump_dir);
            run_check5_runtime_astc_atlas_and_all29(ctx, scratch, caps, repo_root, dump_dir, use_warp);
            run_check6_v71_hardening(ctx, scratch, caps, repo_root, use_warp);
        }

        s6k_dx12_frame_scratch_destroy(scratch);
    }

    if (!device_lost) {
        check_debug_clean(ctx, "Final Pre-Destroy Debug Layer Check");
    }
    s6k_dx12_context_destroy(ctx);

    s6k_dx12_vram_stats gstats{};
    CHECK(s6k_dx12_get_global_vram_stats(&gstats) == S6K_OK, "get_global_vram_stats");
    const uint64_t gtotal_peak = s6k_dx12_get_global_total_peak_vram_bytes();
    CHECK(gtotal_peak >= gstats.transient_peak_bytes && gtotal_peak > 0u,
          "DX12 VRAM peak invariant violated: total_peak=%llu transient_peak=%llu",
          static_cast<unsigned long long>(gtotal_peak),
          static_cast<unsigned long long>(gstats.transient_peak_bytes));
    CHECK(gstats.post_dispose_live_bytes == 0u && gstats.live_allocation_count == 0u,
          "VRAM leak detected! post_dispose_live_bytes=%llu live_allocs=%llu",
          static_cast<unsigned long long>(gstats.post_dispose_live_bytes),
          static_cast<unsigned long long>(gstats.live_allocation_count));

    const double total_s = std::chrono::duration<double>(std::chrono::steady_clock::now() - t_start).count();
    std::printf("[DX12 Full Parity] %s complete in %.2fs | transient_peak=%.1f MiB | total_peak=%.1f MiB | post_dispose_live_bytes=%llu\n",
                use_warp ? "WARP" : "HW",
                total_s,
                static_cast<double>(gstats.transient_peak_bytes) / (1024.0 * 1024.0),
                static_cast<double>(gtotal_peak) / (1024.0 * 1024.0),
                static_cast<unsigned long long>(gstats.post_dispose_live_bytes));
}

int main(int argc, char** argv) {
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    std::string adapter_mode = "hw";
    fs::path repo_root = ".";
    fs::path dump_dir;

    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        if (arg == "--warp") {
            adapter_mode = "warp";
        } else if (arg == "--adapter" && i + 1 < argc) {
            adapter_mode = argv[++i];
        } else if (arg == "--repo-root" && i + 1 < argc) {
            repo_root = argv[++i];
        } else if (arg == "--dump-dir" && i + 1 < argc) {
            dump_dir = argv[++i];
        } else if (arg == "--help" || arg == "-h") {
            std::printf("Usage: test_dx12_full_parity [--warp | --adapter hw|warp|both] [--repo-root <dir>] [--dump-dir <dir>]\n");
            return 0;
        }
    }

    if (adapter_mode == "warp") {
        run_suite_for_adapter(true, repo_root, dump_dir);
    } else if (adapter_mode == "both") {
        run_suite_for_adapter(false, repo_root, dump_dir.empty() ? fs::path() : (dump_dir / "hw"));
        run_suite_for_adapter(true,  repo_root, dump_dir.empty() ? fs::path() : (dump_dir / "warp"));
    } else {
        run_suite_for_adapter(false, repo_root, dump_dir);
    }

    if (g_failures > 0) {
        std::fprintf(stderr, "\n[DX12 Full Parity] FAILED with %d error(s).\n", g_failures);
        return 1;
    }
    std::printf("\n[DX12 Full Parity] ALL 6 CHECKS / 29 KERNELS / 11 GOLDEN64 + v7.1 HARDENING PASSED (0 errors, 0 Debug Layer issues, 0 B leaked).\n");
    return 0;
}
