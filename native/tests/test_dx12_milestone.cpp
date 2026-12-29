/*
 * Synth-6K v7.0 Native SDK — Step 2 DirectX 12 Milestone Verification Suite
 * (native/tests/test_dx12_milestone.cpp)
 *
 * Covers all 5 Step-2 DX12 milestone gates on BOTH Microsoft WARP and HW GPU (RTX 3060),
 * with strict ID3D12Debug + ID3D12InfoQueue checking (fails on ANY ERROR or CORRUPTION):
 *   1. All 33/33 DX12 PSOs create cleanly (standalone + external ID3D12Device* injection),
 *      TYPELESS pbr-2tex tex0 (COPY_DEST only), detail-hybrid scalarTex never sRGB.
 *   2. skin_fine_young.s6k (detail-hybrid RG8+RGBA8 & BC5+BC7, normalRange=0.45,
 *      linearAlbedoMips=true) baked and dumped for tools/compare-native-vs-webgpu.mjs.
 *   3. 2048^2 asymmetric 4-tile cutout (bins[256..257] preserved across all 1,024 B
 *      CopyBufferRegion clears, ZERO second CPU UAV heap!) + 512^2 BC7 cutout.
 *   4. 0xA5-padded 1x1/2x2/odd-width copies verified via GetCopyableFootprints +
 *      2 nonzero array layers + wrapped applySurfaceEdit + neighbor-layer sentinels +
 *      16 distinct tiles (4096^2 Mode-Q).
 *   5. Two distinct presets in ONE command list + 1-slot-short preflight failure isolation
 *      (S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED with 0 commands recorded, smaller retry succeeds!)
 *      + post_dispose_live_bytes === 0.
 */

#include "synth6k/synth6k.h"
#include "synth6k/synth6k_dx12.h"
#include "synth6k/s6k_planner.h"
#include "s6k_shader_abi.h"

#include <algorithm>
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

static int g_failures = 0;

#define CHECK(cond, fmt, ...)                                                      \
    do {                                                                           \
        if (!(cond)) {                                                             \
            std::fprintf(stderr, "[FAIL] %s:%d: " fmt "\n", __FILE__, __LINE__,    \
                         ##__VA_ARGS__);                                           \
            ++g_failures;                                                          \
        }                                                                          \
    } while (0)

static bool check_debug_clean(const s6k_dx12_context* ctx, const char* phase_label) {
    uint32_t err_cnt = 0u;
    uint32_t cor_cnt = 0u;
    char first_msg[1024]{};
    const s6k_status st = s6k_dx12_context_check_debug_messages(
        ctx, 1u, &err_cnt, &cor_cnt, first_msg, sizeof(first_msg)
    );
    CHECK(st == S6K_OK, "%s: debug message query failed (%s)", phase_label, s6k_status_name(st));
    CHECK(err_cnt == 0u && cor_cnt == 0u,
          "%s: D3D12 Debug Layer reported %u ERROR(s), %u CORRUPTION(s): %s",
          phase_label, err_cnt, cor_cnt, first_msg);
    return (st == S6K_OK && err_cnt == 0u && cor_cnt == 0u);
}

static bool load_file_bytes(const fs::path& p, std::vector<uint8_t>& out) {
    std::ifstream ifs(p, std::ios::binary | std::ios::ate);
    if (!ifs) return false;
    const std::streamsize sz = ifs.tellg();
    if (sz <= 0) return false;
    out.resize(static_cast<size_t>(sz));
    ifs.seekg(0, std::ios::beg);
    return static_cast<bool>(ifs.read(reinterpret_cast<char*>(out.data()), sz));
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
    std::error_code ec;
    fs::create_directories(p.parent_path(), ec);
    std::ofstream ofs(p, std::ios::binary | std::ios::trunc);
    if (!ofs) return false;
    ofs.write(text.data(), static_cast<std::streamsize>(text.size()));
    return static_cast<bool>(ofs);
}

static bool decode_preset_file(const fs::path& p, s6k_preset** out_preset) {
    std::vector<uint8_t> bytes;
    if (!load_file_bytes(p, bytes)) {
        std::fprintf(stderr, "[FAIL] Could not read preset file: %s\n", p.string().c_str());
        ++g_failures;
        return false;
    }
    const s6k_status st = s6k_decode(bytes.data(), bytes.size(), nullptr, out_preset);
    CHECK(st == S6K_OK && *out_preset != nullptr, "s6k_decode(%s) failed: %s", p.string().c_str(), s6k_status_name(st));
    return (st == S6K_OK && *out_preset != nullptr);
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

static bool planner_is_live(const s6k_dx12_context* ctx, const s6k_preset* preset) {
    s6k_dx12_bake_options opts{};
    s6k_dx12_bake_options_default(&opts);
    opts.size           = 256u;
    opts.output_profile = S6K_DX12_PROFILE_DETAIL_HYBRID;
    opts.compression    = S6K_DX12_COMPRESSION_BC;
    uint32_t slots      = 0u;
    const s6k_status st = s6k_dx12_required_descriptor_slots(ctx, preset, &opts, &slots);
    return (st == S6K_OK && slots > 0u);
}

// =========================================================================
// Helper: Create Standalone Caller-Owned Texture2D / Texture2DArray for Injection Tests
// =========================================================================
static ID3D12Resource* create_external_tex(
    ID3D12Device*        dev,
    DXGI_FORMAT          fmt,
    uint32_t             w,
    uint32_t             h,
    uint32_t             mips,
    uint32_t             array_size,
    D3D12_RESOURCE_FLAGS flags
) {
    D3D12_HEAP_PROPERTIES hp{};
    hp.Type             = D3D12_HEAP_TYPE_DEFAULT;
    hp.CreationNodeMask = 1u;
    hp.VisibleNodeMask  = 1u;

    D3D12_RESOURCE_DESC rd{};
    rd.Dimension          = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
    rd.Width              = w;
    rd.Height             = h;
    rd.DepthOrArraySize   = static_cast<UINT16>(array_size);
    rd.MipLevels          = static_cast<UINT16>(mips);
    rd.Format             = fmt;
    rd.SampleDesc.Count   = 1u;
    rd.Layout             = D3D12_TEXTURE_LAYOUT_UNKNOWN;
    rd.Flags              = flags;

    ID3D12Resource* res = nullptr;
    const HRESULT hr = dev->CreateCommittedResource(
        &hp, D3D12_HEAP_FLAG_NONE, &rd, D3D12_RESOURCE_STATE_COMMON, nullptr, IID_PPV_ARGS(&res)
    );
    return SUCCEEDED(hr) ? res : nullptr;
}

static size_t tight_subres_bytes(DXGI_FORMAT fmt, uint32_t w, uint32_t h) {
    switch (fmt) {
        case DXGI_FORMAT_R8G8_UNORM:         return static_cast<size_t>(w) * h * 2u;
        case DXGI_FORMAT_R16G16_UNORM:       return static_cast<size_t>(w) * h * 4u;
        case DXGI_FORMAT_R8G8B8A8_UNORM:
        case DXGI_FORMAT_R8G8B8A8_TYPELESS:  return static_cast<size_t>(w) * h * 4u;
        case DXGI_FORMAT_R16G16B16A16_FLOAT: return static_cast<size_t>(w) * h * 8u;
        case DXGI_FORMAT_BC5_UNORM:
        case DXGI_FORMAT_BC7_UNORM:
        case DXGI_FORMAT_BC7_TYPELESS: {
            const size_t bx = std::max<size_t>(1u, (w + 3u) / 4u);
            const size_t by = std::max<size_t>(1u, (h + 3u) / 4u);
            return bx * by * 16u;
        }
        default: return 0u;
    }
}

// =========================================================================
// Test 1: All 33/33 DX12 PSOs (Standalone + External Injection) & Format Rules
// =========================================================================
static void run_test1_psos_and_formats(
    s6k_dx12_context* ctx,
    const s6k_preset* skin_preset,
    const char*       tag
) {
    std::printf("[%s] Test 1: %u/%u DX12 PSOs, External Injection, TYPELESS/sRGB Rules\n",
                tag, S6K_DX12_PSO_COUNT, S6K_DX12_PSO_COUNT);

    s6k_dx12_caps caps{};
    CHECK(s6k_dx12_context_get_caps(ctx, &caps) == S6K_OK, "%s: get_caps failed", tag);
    CHECK(caps.pso_count == S6K_DX12_PSO_COUNT,
          "%s: expected %u PSOs, got %u", tag, S6K_DX12_PSO_COUNT, caps.pso_count);
    CHECK(caps.supports_bc == 1u, "%s: expected BC5/BC7 support", tag);
    CHECK(caps.supports_unorm16 == 1u, "%s: expected R16G16_UNORM support", tag);
    CHECK(caps.debug_layer_active == 1u, "%s: expected ID3D12Debug / InfoQueue active", tag);
    std::printf("  adapter=\"%s\" warp=%u bc=%u unorm16=%u psos=%u debug=%u\n",
                caps.adapter_name, caps.is_warp, caps.supports_bc, caps.supports_unorm16,
                caps.pso_count, caps.debug_layer_active);

    // Verify external ID3D12Device* injection creates all PSOs cleanly with ZERO Debug Layer errors
    {
        s6k_dx12_context_desc inj_desc{};
        inj_desc.struct_size = sizeof(inj_desc);
        inj_desc.device      = s6k_dx12_context_get_device(ctx);
        s6k_dx12_context* inj_ctx = nullptr;
        CHECK(s6k_dx12_context_create(&inj_desc, &inj_ctx) == S6K_OK && inj_ctx != nullptr,
              "%s: injected context create failed", tag);
        if (inj_ctx) {
            s6k_dx12_caps icaps{};
            CHECK(s6k_dx12_context_get_caps(inj_ctx, &icaps) == S6K_OK, "%s: inj get_caps", tag);
            CHECK(icaps.is_injected == 1u && icaps.pso_count == S6K_DX12_PSO_COUNT,
                  "%s: injected context expected %u PSOs (got %u)", tag, S6K_DX12_PSO_COUNT, icaps.pso_count);

            // Injected context MUST reject standalone synchronous submit_bake!
            s6k_dx12_frame_scratch* inj_sc = nullptr;
            CHECK(s6k_dx12_frame_scratch_create(inj_ctx, nullptr, &inj_sc) == S6K_OK, "%s: inj scratch create", tag);
            s6k_dx12_bake_options bo{};
            s6k_dx12_bake_options_default(&bo);
            s6k_dx12_material* dummy_mat = nullptr;
            CHECK(s6k_dx12_submit_bake(inj_ctx, inj_sc, skin_preset, &bo, &dummy_mat) == S6K_ERR_FEATURE_NOT_ENABLED,
                  "%s: injected context must refuse standalone submit_bake", tag);
            s6k_dx12_frame_scratch_destroy(inj_sc);
            s6k_dx12_context_destroy(inj_ctx);
        }
    }

    // Verify standalone pbr-2tex tex0 uses BC7_TYPELESS (COPY_DEST only, dual linear/sRGB SRVs)
    {
        s6k_dx12_bake_options bo{};
        s6k_dx12_bake_options_default(&bo);
        bo.size           = 256u;
        bo.output_profile = S6K_DX12_PROFILE_PBR_2TEX;
        bo.compression    = S6K_DX12_COMPRESSION_BC;
        s6k_dx12_material* mat = nullptr;
        CHECK(s6k_dx12_create_material_targets(ctx, skin_preset, &bo, &mat) == S6K_OK && mat != nullptr,
              "%s: create pbr-2tex BC material", tag);
        if (mat) {
            s6k_dx12_material_info info{};
            CHECK(s6k_dx12_material_get_info(mat, &info) == S6K_OK, "%s: pbr-2tex get_info", tag);
            CHECK(info.resource_format[0] == DXGI_FORMAT_BC7_TYPELESS,
                  "%s: pbr-2tex tex0 must be BC7_TYPELESS", tag);
            CHECK(info.srv_format_linear[0] == DXGI_FORMAT_BC7_UNORM &&
                  info.srv_format_srgb[0] == DXGI_FORMAT_BC7_UNORM_SRGB,
                  "%s: pbr-2tex tex0 must expose linear & sRGB BC7 SRV formats", tag);
            CHECK((info.tex[0]->GetDesc().Flags & D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS) == 0,
                  "%s: BC7_TYPELESS must NEVER have ALLOW_UNORDERED_ACCESS", tag);
            s6k_dx12_material_destroy(mat);
        }
    }

    // Verify detail-hybrid scalarTex is NEVER sRGB
    {
        s6k_dx12_bake_options bo{};
        s6k_dx12_bake_options_default(&bo);
        bo.size           = 256u;
        bo.output_profile = S6K_DX12_PROFILE_DETAIL_HYBRID;
        bo.compression    = S6K_DX12_COMPRESSION_BC;
        s6k_dx12_material* mat = nullptr;
        CHECK(s6k_dx12_create_material_targets(ctx, skin_preset, &bo, &mat) == S6K_OK && mat != nullptr,
              "%s: create detail-hybrid BC material", tag);
        if (mat) {
            s6k_dx12_material_info info{};
            CHECK(s6k_dx12_material_get_info(mat, &info) == S6K_OK, "%s: detail-hybrid get_info", tag);
            CHECK(info.resource_format[0] == DXGI_FORMAT_BC5_UNORM, "%s: detail-hybrid tex0 must be BC5_UNORM", tag);
            CHECK(info.resource_format[1] == DXGI_FORMAT_BC7_UNORM, "%s: detail-hybrid scalarTex must be linear BC7_UNORM", tag);
            CHECK(info.srv_format_srgb[0] == DXGI_FORMAT_UNKNOWN && info.srv_format_srgb[1] == DXGI_FORMAT_UNKNOWN,
                  "%s: detail-hybrid MUST NEVER expose sRGB SRV format", tag);

            // Also verify preflight rejects caller-injected sRGB format on detail-hybrid scalarTex!
            s6k_dx12_bake_targets bad_t{};
            CHECK(s6k_dx12_material_fill_targets(mat, 0u, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON, &bad_t) == S6K_OK,
                  "%s: fill bad_t", tag);
            bad_t.tex1.format = DXGI_FORMAT_BC7_UNORM_SRGB;
            s6k_dx12_frame_scratch* tmp_sc = nullptr;
            CHECK(s6k_dx12_frame_scratch_create(ctx, nullptr, &tmp_sc) == S6K_OK && tmp_sc != nullptr, "%s: tmp_sc", tag);
            D3D12_DESCRIPTOR_HEAP_DESC hd{};
            hd.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV;
            hd.NumDescriptors = 256u;
            hd.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
            ID3D12DescriptorHeap* tmp_heap = nullptr;
            ID3D12CommandAllocator* tmp_ca = nullptr;
            ID3D12GraphicsCommandList* tmp_cl = nullptr;
            ID3D12Device* dev = s6k_dx12_context_get_device(ctx);
            if (tmp_sc &&
                SUCCEEDED(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&tmp_heap))) &&
                SUCCEEDED(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&tmp_ca))) &&
                SUCCEEDED(dev->CreateCommandList(0u, D3D12_COMMAND_LIST_TYPE_DIRECT, tmp_ca, nullptr, IID_PPV_ARGS(&tmp_cl)))) {
                s6k_dx12_descriptor_slice sl{ tmp_heap, 0u, 256u };
                CHECK(s6k_dx12_record_bake(ctx, tmp_sc, tmp_cl, &sl, skin_preset, &bo, &bad_t) == S6K_ERR_INVALID_ARG,
                      "%s: detail-hybrid record_bake MUST reject sRGB scalarTex!", tag);
                CHECK(s6k_dx12_frame_scratch_descriptors_used(tmp_sc) == 0u,
                      "%s: rejected sRGB bake must consume 0 descriptors!", tag);
                (void)tmp_cl->Close();
            }
            if (tmp_cl) tmp_cl->Release();
            if (tmp_ca) tmp_ca->Release();
            if (tmp_heap) tmp_heap->Release();
            s6k_dx12_frame_scratch_destroy(tmp_sc);
            s6k_dx12_material_destroy(mat);
        }
    }

    check_debug_clean(ctx, "Test 1");
}

// =========================================================================
// Test 2: skin_fine_young.s6k (detail-hybrid RG8+RGBA8 & BC5+BC7) + Comparator Dump
// =========================================================================
static void dump_material_for_comparator(
    s6k_dx12_context*            ctx,
    const s6k_dx12_material*     mat,
    const fs::path&              dump_dir,
    const char*                  preset_rel,
    const s6k_dx12_bake_options* opts,
    const char*                  mode_str,
    const char*                  tag
) {
    s6k_dx12_caps caps{};
    s6k_dx12_material_info info{};
    CHECK(s6k_dx12_context_get_caps(ctx, &caps) == S6K_OK, "%s: dump get_caps", tag);
    CHECK(s6k_dx12_material_get_info(mat, &info) == S6K_OK, "%s: dump get_info", tag);

    const char* prof_str = (opts->output_profile == S6K_DX12_PROFILE_DETAIL_HYBRID) ? "detail-hybrid"
        : (opts->output_profile == S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX ? "detail-compact-1tex" : "pbr-2tex");
    const char* comp_str = (opts->compression == S6K_DX12_COMPRESSION_BC) ? "bc"
        : (opts->compression == S6K_DX12_COMPRESSION_UNCOMPRESSED ? "uncompressed" : "auto");
    const char* prec_str = (opts->normal_precision == S6K_DX12_NORMAL_16BIT) ? "16bit" : "8bit";

    std::string json;
    json += "{\n";
    json += "  \"schemaVersion\": \"1.0.0\",\n";
    json += "  \"backend\": \"dx12\",\n";
    json += std::string("  \"deviceName\": \"") + caps.adapter_name + "\",\n";
    json += std::string("  \"mode\": \"") + mode_str + "\",\n";
    json += std::string("  \"preset\": \"") + preset_rel + "\",\n";
    json += "  \"bakeType\": \"bakeMaterial\",\n";
    json += "  \"options\": {\n";
    json += "    \"size\": " + std::to_string(opts->size) + ",\n";
    json += std::string("    \"outputProfile\": \"") + prof_str + "\",\n";
    json += std::string("    \"compression\": \"") + comp_str + "\",\n";
    json += std::string("    \"normalPrecision\": \"") + prec_str + "\",\n";
    json += "    \"scalarScale\": " + std::to_string(opts->scalar_scale) + ",\n";
    json += "    \"normalRange\": " + std::to_string(opts->normal_range) + ",\n";
    json += std::string("    \"linearAlbedoMips\": ") + (opts->linear_albedo_mips ? "true" : "false") + ",\n";
    json += std::string("    \"generateMips\": ") + (opts->generate_mips ? "true" : "false") + "\n";
    json += "  },\n";
    json += "  \"textures\": [\n";

    const D3D12_RESOURCE_STATES cur_st =
        D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;

    for (uint32_t s = 0u; s < info.texture_count; ++s) {
        const std::string slot_name = "tex" + std::to_string(s);
        const char* fmt_str = dxgi_to_comparator_fmt(info.srv_format_linear[s]);
        json += "    {\n";
        json += "      \"slot\": \"" + slot_name + "\",\n";
        json += std::string("      \"format\": \"") + fmt_str + "\",\n";
        json += "      \"width\": " + std::to_string(info.width[s]) + ",\n";
        json += "      \"height\": " + std::to_string(info.height[s]) + ",\n";
        json += "      \"layer\": " + std::to_string(opts->target_layer) + ",\n";
        json += "      \"mips\": [\n";

        for (uint32_t m = 0u; m < info.mip_levels[s]; ++m) {
            const uint32_t mw = std::max<uint32_t>(1u, info.width[s] >> m);
            const uint32_t mh = std::max<uint32_t>(1u, info.height[s] >> m);
            const size_t expected_sz = tight_subres_bytes(info.srv_format_linear[s], mw, mh);
            std::vector<uint8_t> buf(expected_sz);
            size_t got = 0u;
            const s6k_status st = s6k_dx12_readback_subresource(
                ctx, info.tex[s], info.srv_format_linear[s], m, opts->target_layer, cur_st,
                buf.data(), buf.size(), &got
            );
            CHECK(st == S6K_OK && got == expected_sz,
                  "%s: readback %s mip %u failed (%s, got=%zu exp=%zu)",
                  tag, slot_name.c_str(), m, s6k_status_name(st), got, expected_sz);

            const std::string fname = slot_name + "_mip" + std::to_string(m) + ".bin";
            CHECK(write_file_bytes(dump_dir / fname, buf.data(), got),
                  "%s: write %s failed", tag, fname.c_str());

            json += "        { \"mip\": " + std::to_string(m)
                 + ", \"width\": " + std::to_string(mw)
                 + ", \"height\": " + std::to_string(mh)
                 + ", \"file\": \"" + fname + "\" }"
                 + ((m + 1u < info.mip_levels[s]) ? "," : "") + "\n";
        }
        json += "      ]\n";
        json += std::string("    }") + ((s + 1u < info.texture_count) ? "," : "") + "\n";
    }
    json += "  ]\n";
    json += "}\n";

    CHECK(write_text_file(dump_dir / "dump.json", json), "%s: write dump.json failed", tag);
}

static void run_test2_skin_detail_hybrid(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_preset*       skin_preset,
    const fs::path&         dump_root,
    const char*             tag,
    bool                    is_warp,
    uint32_t                skin_size
) {
    std::printf("[%s] Test 2: skin_fine_young.s6k (size=%u, detail-hybrid RG8+RGBA8 & BC5+BC7, normalRange=0.45, linearAlbedoMips=true)\n",
                tag, skin_size);

    const char* mode_str = is_warp ? "hw-vs-sw" : "same-device";
    uint32_t expected_mips = 1u;
    for (uint32_t d = skin_size; d > 1u; d >>= 1u) ++expected_mips;

    // 2A: Uncompressed RG8 + RGBA8
    {
        s6k_dx12_bake_options bo{};
        s6k_dx12_bake_options_default(&bo);
        bo.size               = skin_size;
        bo.output_profile     = S6K_DX12_PROFILE_DETAIL_HYBRID;
        bo.compression        = S6K_DX12_COMPRESSION_UNCOMPRESSED;
        bo.normal_precision   = S6K_DX12_NORMAL_8BIT;
        bo.scalar_scale       = 1.0f;
        bo.normal_range       = 0.45f;
        bo.linear_albedo_mips = 1u;
        bo.generate_mips      = 1u;

        s6k_dx12_material* mat = nullptr;
        const int64_t t2a = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now().time_since_epoch()).count();
        const s6k_status st = s6k_dx12_submit_bake(ctx, scratch, skin_preset, &bo, &mat);
        const int64_t dt2a = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now().time_since_epoch()).count() - t2a;
        std::printf("  2A uncomp RG8+RGBA8 submit_bake: %lld ms (%s)\n", static_cast<long long>(dt2a), s6k_status_name(st));
        CHECK(st == S6K_OK && mat != nullptr, "%s: skin detail-hybrid RG8+RGBA8 submit_bake failed (%s)", tag, s6k_status_name(st));
        if (mat) {
            s6k_dx12_material_info info{};
            CHECK(s6k_dx12_material_get_info(mat, &info) == S6K_OK, "%s: get_info", tag);
            CHECK(info.resource_format[0] == DXGI_FORMAT_R8G8_UNORM &&
                  info.resource_format[1] == DXGI_FORMAT_R8G8B8A8_UNORM &&
                  info.mip_levels[0] == expected_mips && info.mip_levels[1] == expected_mips,
                  "%s: unexpected skin uncomp formats/mips", tag);
            if (!dump_root.empty()) {
                dump_material_for_comparator(ctx, mat, dump_root / (std::string(tag) + "_skin_uncomp_rg8"),
                                             "presets/skin/skin_fine_young.s6k", &bo, mode_str, tag);
            }
            s6k_dx12_material_destroy(mat);
        }
    }

    // 2B: Compressed BC5 + BC7
    {
        s6k_dx12_bake_options bo{};
        s6k_dx12_bake_options_default(&bo);
        bo.size               = skin_size;
        bo.output_profile     = S6K_DX12_PROFILE_DETAIL_HYBRID;
        bo.compression        = S6K_DX12_COMPRESSION_BC;
        bo.scalar_scale       = 1.0f;
        bo.normal_range       = 0.45f;
        bo.linear_albedo_mips = 1u;
        bo.generate_mips      = 1u;

        s6k_dx12_material* mat = nullptr;
        const int64_t t2b = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now().time_since_epoch()).count();
        const s6k_status st = s6k_dx12_submit_bake(ctx, scratch, skin_preset, &bo, &mat);
        const int64_t dt2b = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now().time_since_epoch()).count() - t2b;
        std::printf("  2B compressed BC5+BC7 submit_bake: %lld ms (%s)\n", static_cast<long long>(dt2b), s6k_status_name(st));
        CHECK(st == S6K_OK && mat != nullptr, "%s: skin detail-hybrid BC5+BC7 submit_bake failed (%s)", tag, s6k_status_name(st));
        if (mat) {
            s6k_dx12_material_info info{};
            CHECK(s6k_dx12_material_get_info(mat, &info) == S6K_OK, "%s: get_info", tag);
            CHECK(info.resource_format[0] == DXGI_FORMAT_BC5_UNORM &&
                  info.resource_format[1] == DXGI_FORMAT_BC7_UNORM &&
                  info.mip_levels[0] == expected_mips && info.mip_levels[1] == expected_mips,
                  "%s: unexpected skin BC formats/mips", tag);
            if (!dump_root.empty()) {
                dump_material_for_comparator(ctx, mat, dump_root / (std::string(tag) + "_skin_bc5_bc7"),
                                             "presets/skin/skin_fine_young.s6k", &bo, mode_str, tag);
            }
            s6k_dx12_material_destroy(mat);
        }
    }

    check_debug_clean(ctx, "Test 2");
}

// =========================================================================
// Test 3: 2048^2 Asymmetric 4-Tile Cutout + 512^2 BC7 Cutout
// (CopyBufferRegion 1,032 B / 1,024 B Clears, ZERO Second CPU UAV Heap!)
// =========================================================================
static void run_test3_cutout(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const char*             tag
) {
    std::printf("[%s] Test 3: 2048^2 Asymmetric 4-Tile Cutout + 512^2 BC7 Cutout\n", tag);

    // 3A: 2048^2 asymmetric 4-tile cutout (distinct coverage per quadrant: ~19%, ~38%, ~57%, ~78%)
    {
        const uint32_t N = 2048u;
        const uint32_t T = 1024u;
        const float quad_bias[4] = { -0.58f, -0.22f, 0.14f, 0.56f };
        std::vector<uint8_t> alb(static_cast<size_t>(N) * N * 4u);
        std::vector<uint8_t> nrm(static_cast<size_t>(N) * N * 4u);
        std::vector<uint8_t> ext(static_cast<size_t>(N) * N * 4u);

        uint32_t expected_pass = 0u;
        const float pi2 = 6.2831853071795864769f;
        for (uint32_t y = 0u; y < N; ++y) {
            const uint32_t qy = y / T;
            const float vy = (static_cast<float>(y) + 0.5f) / static_cast<float>(N);
            for (uint32_t x = 0u; x < N; ++x) {
                const uint32_t qx = x / T;
                const float ux = (static_cast<float>(x) + 0.5f) / static_cast<float>(N);
                const float bias = quad_bias[qy * 2u + qx];
                const float wave = 0.55f * std::sin(pi2 * (ux * 29.0f + vy * 17.0f) + 0.4f)
                                 + 0.45f * std::cos(pi2 * (ux * 41.0f - vy * 31.0f) + 1.1f);
                const float a_f = std::clamp(0.5f + (wave + bias) * 2.5f, 0.0f, 1.0f);
                const uint8_t a_u8 = static_cast<uint8_t>(std::lround(a_f * 255.0f));
                if (static_cast<float>(a_u8) / 255.0f >= 0.5f) ++expected_pass;

                const size_t o = (static_cast<size_t>(y) * N + x) * 4u;
                alb[o + 0] = 72u;  alb[o + 1] = 152u; alb[o + 2] = 58u;  alb[o + 3] = 110u;
                nrm[o + 0] = 128u; nrm[o + 1] = 128u; nrm[o + 2] = 230u; nrm[o + 3] = 128u;
                ext[o + 0] = 0u;   ext[o + 1] = a_u8; ext[o + 2] = 0u;   ext[o + 3] = 255u;
            }
        }
        const float expected_c0 = static_cast<float>(expected_pass) / static_cast<float>(N * N);

        s6k_dx12_cutout_4tile_result res{};
        const s6k_status st = s6k_dx12_run_cutout_verification(
            ctx, scratch, N, T, 0.5f, alb.data(), nrm.data(), ext.data(), 1u, 0u, &res, nullptr
        );
        CHECK(st == S6K_OK, "%s: 2048^2 cutout failed (%s)", tag, s6k_status_name(st));
        CHECK(res.bins256_preserved_ok == 1u, "%s: 2048^2 bins[256..257] NOT preserved across 1,024 B clears!", tag);
        CHECK(res.final_bins256 == expected_pass && res.final_bins257 == N * N,
              "%s: 2048^2 bins[256..257] mismatch: got (%u, %u), expected (%u, %u)",
              tag, res.final_bins256, res.final_bins257, expected_pass, N * N);
        CHECK(std::fabs(res.final_small_mip_scale - 1.0f) < 1e-6f,
              "%s: 2048^2 <16-texel alphaScale must be 1.0 (got %.6f)", tag, res.final_small_mip_scale);

        // Coarse mips 0..4 correspond to global mips 2..6 (512..32): coverage drift MUST be <= 0.05!
        float max_drift = 0.0f;
        for (uint32_t cm = 0u; cm < 5u && cm < res.coarse_mip_count; ++cm) {
            max_drift = std::max(max_drift, std::fabs(res.coarse_mip_coverages[cm] - expected_c0));
        }
        CHECK(max_drift <= 0.05f, "%s: 2048^2 global mips 2..6 max coverage drift %.5f > 0.05", tag, max_drift);
        std::printf("  2048^2 cutout: c0=%.5f bins=[%u/%u] preserved=%u smallScale=%.3f maxDrift(m2..6)=%.5f\n",
                    expected_c0, res.final_bins256, res.final_bins257, res.bins256_preserved_ok,
                    res.final_small_mip_scale, max_drift);
    }

    // 3B: 512^2 single-tile cutout with BC7_TYPELESS baseColor output
    {
        const uint32_t N = 512u;
        std::vector<uint8_t> alb(static_cast<size_t>(N) * N * 4u);
        std::vector<uint8_t> nrm(static_cast<size_t>(N) * N * 4u);
        std::vector<uint8_t> ext(static_cast<size_t>(N) * N * 4u);

        uint32_t expected_pass = 0u;
        const float pi2 = 6.2831853071795864769f;
        for (uint32_t y = 0u; y < N; ++y) {
            const float vy = (static_cast<float>(y) + 0.5f) / static_cast<float>(N);
            for (uint32_t x = 0u; x < N; ++x) {
                const float ux = (static_cast<float>(x) + 0.5f) / static_cast<float>(N);
                const float macro = 0.45f * std::sin(pi2 * (ux * 2.0f + vy * 1.0f) + 0.3f)
                                  + 0.35f * std::cos(pi2 * (ux * 3.0f - vy * 2.0f) + 1.2f)
                                  + 0.25f * std::sin(pi2 * (ux * 5.0f + vy * 4.0f) + 2.1f);
                const float fine  = 0.55f * std::sin(pi2 * (ux * 17.0f + vy * 11.0f) + 0.8f)
                                  + 0.45f * std::cos(pi2 * (ux * 23.0f - vy * 19.0f) + 1.7f)
                                  + 0.35f * std::sin(pi2 * (ux * 37.0f + vy * 29.0f) + 0.2f);
                const float a_f = std::clamp(0.5f + (0.40f * macro + 0.60f * fine - 0.34f) * 6.0f, 0.0f, 1.0f);
                const uint8_t a_u8 = static_cast<uint8_t>(std::lround(a_f * 255.0f));
                if (static_cast<float>(a_u8) / 255.0f >= 0.5f) ++expected_pass;

                const size_t o = (static_cast<size_t>(y) * N + x) * 4u;
                alb[o + 0] = 65u;  alb[o + 1] = 148u; alb[o + 2] = 52u;  alb[o + 3] = 110u;
                nrm[o + 0] = 128u; nrm[o + 1] = 128u; nrm[o + 2] = 230u; nrm[o + 3] = 128u;
                ext[o + 0] = 0u;   ext[o + 1] = a_u8; ext[o + 2] = 0u;   ext[o + 3] = 255u;
            }
        }
        const float expected_c0 = static_cast<float>(expected_pass) / static_cast<float>(N * N);

        s6k_dx12_cutout_4tile_result res{};
        s6k_dx12_material* bc_mat = nullptr;
        const s6k_status st = s6k_dx12_run_cutout_verification(
            ctx, scratch, N, N, 0.5f, alb.data(), nrm.data(), ext.data(), 1u, 1u, &res, &bc_mat
        );
        CHECK(st == S6K_OK && bc_mat != nullptr, "%s: 512^2 BC7 cutout failed (%s)", tag, s6k_status_name(st));
        CHECK(res.bins256_preserved_ok == 1u, "%s: 512^2 bins[256..257] not preserved", tag);
        CHECK(std::fabs(res.final_small_mip_scale - 1.0f) < 1e-6f,
              "%s: 512^2 <16-texel alphaScale must be 1.0 (got %.6f)", tag, res.final_small_mip_scale);

        float max_drift = 0.0f;
        for (uint32_t m = 0u; m <= 6u && m < res.coarse_mip_count; ++m) {
            max_drift = std::max(max_drift, std::fabs(res.coarse_mip_coverages[m] - expected_c0));
        }
        CHECK(max_drift <= 0.05f, "%s: 512^2 mips 0..6 max coverage drift %.5f > 0.05", tag, max_drift);
        std::printf("  512^2 BC7 cutout: c0=%.5f bins=[%u/%u] smallScale=%.3f maxDrift(m0..6)=%.5f\n",
                    expected_c0, res.final_bins256, res.final_bins257, res.final_small_mip_scale, max_drift);

        if (bc_mat) {
            s6k_dx12_material_destroy(bc_mat);
        }
    }

    check_debug_clean(ctx, "Test 3");
}

// =========================================================================
// Test 4A: 0xA5-Padded 1x1 / 2x2 / Odd-Width Copies Verified via GetCopyableFootprints
// =========================================================================
static void run_test4a_padded_copies(s6k_dx12_context* ctx, const char* tag) {
    std::printf("[%s] Test 4A: 0xA5-Padded 1x1 / 2x2 / Odd-Width Verified Copies\n", tag);
    ID3D12Device* dev = s6k_dx12_context_get_device(ctx);

    struct CopyCase { DXGI_FORMAT fmt; uint32_t w; uint32_t h; const char* name; };
    const CopyCase cases[] = {
        { DXGI_FORMAT_R8G8_UNORM,     1u, 1u, "RG8 1x1" },
        { DXGI_FORMAT_R8G8_UNORM,     2u, 2u, "RG8 2x2" },
        { DXGI_FORMAT_R8G8_UNORM,     5u, 3u, "RG8 5x3 odd" },
        { DXGI_FORMAT_R8G8_UNORM,    13u, 9u, "RG8 13x9 odd" },
        { DXGI_FORMAT_R16G16_UNORM,   1u, 1u, "RG16 1x1" },
        { DXGI_FORMAT_R16G16_UNORM,   3u, 5u, "RG16 3x5 odd" },
        { DXGI_FORMAT_R8G8B8A8_UNORM, 1u, 1u, "RGBA8 1x1" },
        { DXGI_FORMAT_R8G8B8A8_UNORM, 2u, 2u, "RGBA8 2x2" },
        { DXGI_FORMAT_R8G8B8A8_UNORM, 7u, 5u, "RGBA8 7x5 odd" },
        { DXGI_FORMAT_BC5_UNORM,      4u, 4u, "BC5 4x4 (with 2x2 & 1x1 mips)" },
        { DXGI_FORMAT_BC7_UNORM,      4u, 4u, "BC7 4x4 (with 2x2 & 1x1 mips)" },
    };

    for (const CopyCase& cc : cases) {
        const bool bc = (cc.fmt == DXGI_FORMAT_BC5_UNORM || cc.fmt == DXGI_FORMAT_BC7_UNORM);
        const uint32_t mips = bc ? 3u : 1u; // For BC 4x4: mip0=4x4, mip1=2x2, mip2=1x1!
        ID3D12Resource* tex = create_external_tex(dev, cc.fmt, cc.w, cc.h, mips, 1u, D3D12_RESOURCE_FLAG_NONE);
        CHECK(tex != nullptr, "%s: create tex for %s failed", tag, cc.name);
        if (!tex) continue;

        for (uint32_t m = 0u; m < mips; ++m) {
            const uint32_t mw = std::max<uint32_t>(1u, cc.w >> m);
            const uint32_t mh = std::max<uint32_t>(1u, cc.h >> m);
            const size_t sz = tight_subres_bytes(cc.fmt, mw, mh);
            std::vector<uint8_t> src(sz);
            for (size_t i = 0u; i < sz; ++i) {
                // Deterministic non-0xA5 payload so any 0xA5 padding bleed is immediately caught!
                uint8_t v = static_cast<uint8_t>((i * 37u + m * 19u + 11u) & 0xFFu);
                if (v == 0xA5u) v = 0x5Au;
                src[i] = v;
            }
            const s6k_status up_st = s6k_dx12_upload_subresource_padded(
                ctx, tex, cc.fmt, m, 0u,
                D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON,
                src.data(), src.size(), 0xA5u
            );
            CHECK(up_st == S6K_OK, "%s: padded upload %s mip %u failed (%s)", tag, cc.name, m, s6k_status_name(up_st));

            std::vector<uint8_t> dst(sz, 0xA5u);
            size_t got = 0u;
            const s6k_status rb_st = s6k_dx12_readback_subresource(
                ctx, tex, cc.fmt, m, 0u, D3D12_RESOURCE_STATE_COMMON,
                dst.data(), dst.size(), &got
            );
            CHECK(rb_st == S6K_OK && got == sz, "%s: readback %s mip %u failed", tag, cc.name, m);
            CHECK(std::memcmp(src.data(), dst.data(), sz) == 0,
                  "%s: 0xA5 padding bleed or mismatch in %s mip %u (%ux%u)!", tag, cc.name, m, mw, mh);
        }
        tex->Release();
    }
    check_debug_clean(ctx, "Test 4A");
}

// =========================================================================
// Test 4B & 4C: 2 Nonzero Array Layers + Wrapped applySurfaceEdit +
// Neighbor-Layer Sentinels + 16 Distinct Tiles (4096^2 Mode-Q)
// =========================================================================
static void run_test4bc_arrays_edit_and_16tiles(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_preset*       skin_preset,
    const s6k_preset*       bp_preset,
    const char*             tag
) {
    std::printf("[%s] Test 4B/4C: 2 Nonzero Array Layers, Wrapped applySurfaceEdit, Sentinels & 16 Distinct Tiles\n", tag);
    ID3D12Device* dev = s6k_dx12_context_get_device(ctx);

    // 4B: 3-layer 512x512 array (layers 0, 1, 2): sentinel layer 0, bake layer 1 & layer 2,
    //     wrapped applySurfaceEdit on layer 1 (RGBA8) & layer 2 (BC7), verify neighbor layers 100% untouched!
    auto run_array_edit_case = [&](DXGI_FORMAT fmt0, DXGI_FORMAT fmt1, uint32_t edit_layer, const char* case_name) {
        const uint32_t N = 512u;
        const uint32_t M = 10u; // 512 down to 1x1
        const uint32_t L = 3u;
        const bool is_bc = (fmt0 == DXGI_FORMAT_BC7_UNORM || fmt0 == DXGI_FORMAT_BC7_TYPELESS);

        ID3D12Resource* t0 = create_external_tex(dev, fmt0, N, N, M, L, D3D12_RESOURCE_FLAG_NONE);
        ID3D12Resource* t1 = create_external_tex(dev, fmt1, N, N, M, L, D3D12_RESOURCE_FLAG_NONE);
        CHECK(t0 && t1, "%s: %s create 3-layer array failed", tag, case_name);
        if (!t0 || !t1) {
            if (t0) t0->Release();
            if (t1) t1->Release();
            return;
        }

        // Fill ALL 3 layers x ALL 10 mips with distinct deterministic sentinels and snapshot layer 0 + untouched layer!
        std::vector<std::vector<uint8_t>> sent0(L * M), sent1(L * M);
        for (uint32_t l = 0u; l < L; ++l) {
            for (uint32_t m = 0u; m < M; ++m) {
                const uint32_t mw = std::max<uint32_t>(1u, N >> m);
                const size_t sz = tight_subres_bytes(fmt0, mw, mw);
                sent0[l * M + m].resize(sz);
                sent1[l * M + m].resize(sz);
                for (size_t i = 0u; i < sz; ++i) {
                    sent0[l * M + m][i] = static_cast<uint8_t>((l * 73u + m * 17u + (i & 31u) + 3u) & 0xFFu);
                    sent1[l * M + m][i] = static_cast<uint8_t>((l * 91u + m * 23u + (i & 31u) + 9u) & 0xFFu);
                }
                CHECK(s6k_dx12_upload_subresource_padded(ctx, t0, fmt0, m, l, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON,
                                                         sent0[l * M + m].data(), sz, 0xA5u) == S6K_OK,
                      "%s: %s upload sentinel t0 l=%u m=%u", tag, case_name, l, m);
                CHECK(s6k_dx12_upload_subresource_padded(ctx, t1, fmt1, m, l, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON,
                                                         sent1[l * M + m].data(), sz, 0xA5u) == S6K_OK,
                      "%s: %s upload sentinel t1 l=%u m=%u", tag, case_name, l, m);
            }
        }

        // Bake skin_preset into BOTH nonzero layers (layer 1 and layer 2) via external injection!
        // Create caller-owned command queue/allocator/list/heap for strict engine-injection check
        D3D12_COMMAND_QUEUE_DESC qd{}; qd.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
        ID3D12CommandQueue* cq = nullptr;
        ID3D12CommandAllocator* ca = nullptr;
        ID3D12GraphicsCommandList* cl = nullptr;
        ID3D12Fence* fence = nullptr;
        ID3D12DescriptorHeap* heap = nullptr;
        D3D12_DESCRIPTOR_HEAP_DESC hd{};
        hd.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV;
        hd.NumDescriptors = 4096u;
        hd.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;

        CHECK(SUCCEEDED(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&cq))) &&
              SUCCEEDED(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&ca))) &&
              SUCCEEDED(dev->CreateCommandList(0u, D3D12_COMMAND_LIST_TYPE_DIRECT, ca, nullptr, IID_PPV_ARGS(&cl))) &&
              SUCCEEDED(dev->CreateFence(0u, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence))) &&
              SUCCEEDED(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&heap))),
              "%s: %s create caller DX12 objects", tag, case_name);

        if (cq && ca && cl && fence && heap) {
            HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
            ID3D12DescriptorHeap* hs[1] = { heap };
            cl->SetDescriptorHeaps(1u, hs);

            s6k_dx12_descriptor_slice slice{ heap, 0u, 4096u };
            (void)s6k_dx12_frame_scratch_reset(scratch);

            // Bake layer 1 and layer 2 (layer 0 remains pure sentinel!)
            for (uint32_t target_l : { 1u, 2u }) {
                s6k_dx12_bake_options bo{};
                s6k_dx12_bake_options_default(&bo);
                bo.size           = N;
                bo.output_profile = S6K_DX12_PROFILE_PBR_2TEX;
                bo.compression    = is_bc ? S6K_DX12_COMPRESSION_BC : S6K_DX12_COMPRESSION_UNCOMPRESSED;
                bo.generate_mips  = 1u;
                bo.target_layer   = target_l;
                bo.array_layers   = L;

                s6k_dx12_bake_targets bt{};
                bt.struct_size = sizeof(bt);
                bt.tex0 = { t0, fmt0, N, N, M, L, target_l, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON };
                bt.tex1 = { t1, fmt1, N, N, M, L, target_l, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON };

                const s6k_status bs = s6k_dx12_record_bake(ctx, scratch, cl, &slice, skin_preset, &bo, &bt);
                CHECK(bs == S6K_OK, "%s: %s record_bake layer %u failed (%s)", tag, case_name, target_l, s6k_status_name(bs));
            }

            // Execute bakes first so we can snapshot untouched nonzero neighbor layer before wrapped surface edit
            CHECK(SUCCEEDED(cl->Close()), "%s: close cl", tag);
            ID3D12CommandList* lists[1] = { cl };
            cq->ExecuteCommandLists(1u, lists);
            cq->Signal(fence, 1u);
            fence->SetEventOnCompletion(1u, ev);
            WaitForSingleObject(ev, 60000u);

            // Snapshot BOTH neighbor layers AND target edit_layer mip 0 before surface edit!
            const uint32_t other_baked_layer = (edit_layer == 1u) ? 2u : 1u;
            std::vector<std::vector<uint8_t>> pre_other0(M), pre_other1(M);
            std::vector<uint8_t> pre_edit0(tight_subres_bytes(fmt0, N, N));
            size_t got = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, t0, fmt0, 0u, edit_layer, D3D12_RESOURCE_STATE_COMMON, pre_edit0.data(), pre_edit0.size(), &got) == S6K_OK,
                  "%s: %s pre-edit readback", tag, case_name);
            for (uint32_t m = 0u; m < M; ++m) {
                const uint32_t mw = std::max<uint32_t>(1u, N >> m);
                const size_t sz = tight_subres_bytes(fmt0, mw, mw);
                pre_other0[m].resize(sz);
                pre_other1[m].resize(sz);
                CHECK(s6k_dx12_readback_subresource(ctx, t0, fmt0, m, other_baked_layer, D3D12_RESOURCE_STATE_COMMON, pre_other0[m].data(), sz, &got) == S6K_OK,
                      "%s: %s snap neighbor0 m=%u", tag, case_name, m);
                CHECK(s6k_dx12_readback_subresource(ctx, t1, fmt1, m, other_baked_layer, D3D12_RESOURCE_STATE_COMMON, pre_other1[m].data(), sz, &got) == S6K_OK,
                      "%s: %s snap neighbor1 m=%u", tag, case_name, m);
            }

            // Record wrapped multi-segment applySurfaceEdit across boundary on edit_layer!
            CHECK(SUCCEEDED(ca->Reset()) && SUCCEEDED(cl->Reset(ca, nullptr)), "%s: reset cl", tag);
            cl->SetDescriptorHeaps(1u, hs);
            (void)s6k_dx12_frame_scratch_reset(scratch);

            const s6k_dx12_surface_edit_segment segs[2] = {
                { 480.0f, 200.0f, 540.0f, 240.0f }, // wraps across X=512 seam!
                {  40.0f, 240.0f, 180.0f, 340.0f }
            };
            s6k_dx12_surface_edit_desc ed{};
            ed.struct_size     = sizeof(ed);
            ed.segments        = segs;
            ed.segment_count   = 2u;
            ed.radius          = 12.0f;
            ed.height_delta    = -0.35f;
            ed.wetness         = 0.80f;
            ed.patina          = 0.45f;
            ed.wear            = 0.0f;
            ed.rim_strength    = 0.25f;
            ed.normal_strength = 1.0f;
            ed.wrap            = 1u;
            ed.coat_kc[0] = 2.6f; ed.coat_kc[1] = 1.1f; ed.coat_kc[2] = 3.2f;
            ed.coat_depth = 1.2f;
            ed.coat_sc[0] = 0.9f; ed.coat_sc[1] = 1.3f; ed.coat_sc[2] = 0.7f;
            ed.rough_bias = 0.0f;

            const s6k_dx12_texture_target et0{ t0, fmt0, N, N, M, L, edit_layer, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON };
            const s6k_dx12_texture_target et1{ t1, fmt1, N, N, M, L, edit_layer, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON };

            const s6k_status es = s6k_dx12_record_surface_edit(ctx, scratch, cl, &slice, &et0, &et1, &ed);
            CHECK(es == S6K_OK, "%s: %s record_surface_edit failed (%s)", tag, case_name, s6k_status_name(es));

            CHECK(SUCCEEDED(cl->Close()), "%s: close cl 2", tag);
            cq->ExecuteCommandLists(1u, lists);
            cq->Signal(fence, 2u);
            fence->SetEventOnCompletion(2u, ev);
            WaitForSingleObject(ev, 60000u);
            CloseHandle(ev);

            // Verify edit_layer mip 0 actually changed!
            std::vector<uint8_t> post_edit0(pre_edit0.size());
            CHECK(s6k_dx12_readback_subresource(ctx, t0, fmt0, 0u, edit_layer, D3D12_RESOURCE_STATE_COMMON, post_edit0.data(), post_edit0.size(), &got) == S6K_OK,
                  "%s: %s post-edit readback", tag, case_name);
            CHECK(std::memcmp(pre_edit0.data(), post_edit0.data(), pre_edit0.size()) != 0,
                  "%s: %s surface edit produced zero change on target layer %u!", tag, case_name, edit_layer);

            // Verify BOTH neighbor layers (layer 0 sentinel AND other_baked_layer) are 100% BIT-EXACT UNTOUCHED across ALL 10 mips!
            for (uint32_t m = 0u; m < M; ++m) {
                const uint32_t mw = std::max<uint32_t>(1u, N >> m);
                const size_t sz = tight_subres_bytes(fmt0, mw, mw);
                std::vector<uint8_t> cur(sz);

                CHECK(s6k_dx12_readback_subresource(ctx, t0, fmt0, m, 0u, D3D12_RESOURCE_STATE_COMMON, cur.data(), sz, &got) == S6K_OK, "%s: rb l0 t0", tag);
                CHECK(std::memcmp(cur.data(), sent0[m].data(), sz) == 0, "%s: %s layer 0 t0 sentinel corrupted at mip %u!", tag, case_name, m);

                CHECK(s6k_dx12_readback_subresource(ctx, t1, fmt1, m, 0u, D3D12_RESOURCE_STATE_COMMON, cur.data(), sz, &got) == S6K_OK, "%s: rb l0 t1", tag);
                CHECK(std::memcmp(cur.data(), sent1[m].data(), sz) == 0, "%s: %s layer 0 t1 sentinel corrupted at mip %u!", tag, case_name, m);

                CHECK(s6k_dx12_readback_subresource(ctx, t0, fmt0, m, other_baked_layer, D3D12_RESOURCE_STATE_COMMON, cur.data(), sz, &got) == S6K_OK, "%s: rb neighbor t0", tag);
                CHECK(std::memcmp(cur.data(), pre_other0[m].data(), sz) == 0, "%s: %s neighbor layer %u t0 corrupted at mip %u!", tag, case_name, other_baked_layer, m);

                CHECK(s6k_dx12_readback_subresource(ctx, t1, fmt1, m, other_baked_layer, D3D12_RESOURCE_STATE_COMMON, cur.data(), sz, &got) == S6K_OK, "%s: rb neighbor t1", tag);
                CHECK(std::memcmp(cur.data(), pre_other1[m].data(), sz) == 0, "%s: %s neighbor layer %u t1 corrupted at mip %u!", tag, case_name, other_baked_layer, m);
            }
            (void)s6k_dx12_frame_scratch_reset(scratch);
        }

        if (heap)  heap->Release();
        if (fence) fence->Release();
        if (cl)    cl->Release();
        if (ca)    ca->Release();
        if (cq)    cq->Release();
        t0->Release();
        t1->Release();
    };

    run_array_edit_case(DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_FORMAT_R8G8B8A8_UNORM, 1u, "RGBA8_layer1");
    run_array_edit_case(DXGI_FORMAT_BC7_UNORM,      DXGI_FORMAT_BC7_UNORM,      2u, "BC7_layer2");

    // 4C: 16 distinct tiles (4096^2 Mode-Q Blueprint danger_sign.s6k -> 4x4 grid of 1024^2 tiles!)
    if (bp_preset) {
        s6k_dx12_bake_options bo{};
        s6k_dx12_bake_options_default(&bo);
        bo.size           = 4096u;
        bo.output_profile = S6K_DX12_PROFILE_PBR_2TEX;
        bo.compression    = S6K_DX12_COMPRESSION_BC;
        bo.use_mode_q     = 1u;
        bo.generate_mips  = 1u;

        s6k_dx12_material* mat4k = nullptr;
        const s6k_status st = s6k_dx12_submit_bake(ctx, scratch, bp_preset, &bo, &mat4k);
        CHECK(st == S6K_OK && mat4k != nullptr, "%s: 4096^2 16-tile submit_bake failed (%s)", tag, s6k_status_name(st));
        if (mat4k) {
            s6k_dx12_material_info info{};
            CHECK(s6k_dx12_material_get_info(mat4k, &info) == S6K_OK, "%s: 4k get_info", tag);
            const size_t mip0_sz = tight_subres_bytes(DXGI_FORMAT_BC7_UNORM, 4096u, 4096u); // 1024*1024*16 = 16 MiB
            std::vector<uint8_t> mip0(mip0_sz);
            size_t got = 0u;
            const D3D12_RESOURCE_STATES cur_st =
                D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;
            CHECK(s6k_dx12_readback_subresource(ctx, info.tex[0], DXGI_FORMAT_BC7_UNORM, 0u, 0u, cur_st, mip0.data(), mip0.size(), &got) == S6K_OK && got == mip0_sz,
                  "%s: 4k mip0 readback failed", tag);

            // Compute CRC32C of each of the 16 1024x1024 tiles (each tile is 256x256 BC7 blocks)
            std::set<uint32_t> unique_tile_crcs;
            const size_t full_row_bytes = 1024u * 16u;
            const size_t tile_row_bytes = 256u * 16u;
            std::vector<uint8_t> tile_buf(256u * tile_row_bytes);
            for (uint32_t ty = 0u; ty < 4u; ++ty) {
                for (uint32_t tx = 0u; tx < 4u; ++tx) {
                    for (uint32_t by = 0u; by < 256u; ++by) {
                        const size_t src_off = static_cast<size_t>(ty * 256u + by) * full_row_bytes + static_cast<size_t>(tx) * tile_row_bytes;
                        std::memcpy(tile_buf.data() + static_cast<size_t>(by) * tile_row_bytes, mip0.data() + src_off, tile_row_bytes);
                    }
                    unique_tile_crcs.insert(s6k_crc32c(tile_buf.data(), tile_buf.size()));
                }
            }
            CHECK(unique_tile_crcs.size() == 16u,
                  "%s: expected 16 distinct 1024^2 tiles in 4096^2 Mode-Q bake, got %zu unique CRCs",
                  tag, unique_tile_crcs.size());
            std::printf("  4096^2 Mode-Q danger_sign: %zu/16 distinct tile CRCs verified\n", unique_tile_crcs.size());
            s6k_dx12_material_destroy(mat4k);
        }
    }

    check_debug_clean(ctx, "Test 4B/4C");
}

// =========================================================================
// Test 5: Two Distinct Presets in ONE Command List + 1-Slot-Short Preflight
// Failure Isolation (Bake 1 intact, Bake 2 fails cleanly with 0 commands,
// smaller Bake 3 succeeds in remaining slots!)
// =========================================================================
static void run_test5_multi_bake_and_preflight_isolation(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    const s6k_preset*       preset_a,
    const s6k_preset*       preset_b,
    const char*             tag
) {
    std::printf("[%s] Test 5: Two Presets in ONE Command List + 1-Slot-Short Preflight Failure Isolation\n", tag);
    ID3D12Device* dev = s6k_dx12_context_get_device(ctx);

    // Preset A (512^2 detail-hybrid BC, full mips)
    s6k_dx12_bake_options opts_a{};
    s6k_dx12_bake_options_default(&opts_a);
    opts_a.size               = 512u;
    opts_a.output_profile     = S6K_DX12_PROFILE_DETAIL_HYBRID;
    opts_a.compression        = S6K_DX12_COMPRESSION_BC;
    opts_a.normal_range       = 0.45f;
    opts_a.linear_albedo_mips = 1u;
    opts_a.generate_mips      = 1u;

    // Preset B (512^2 pbr-2tex BC, full mips — will be 1 slot short!)
    s6k_dx12_bake_options opts_b{};
    s6k_dx12_bake_options_default(&opts_b);
    opts_b.size               = 512u;
    opts_b.output_profile     = S6K_DX12_PROFILE_PBR_2TEX;
    opts_b.compression        = S6K_DX12_COMPRESSION_BC;
    opts_b.generate_mips      = 1u;

    // Preset C (256^2 detail-compact-1tex BC, mip 0 only — smaller retry that fits in remaining slots!)
    s6k_dx12_bake_options opts_c{};
    s6k_dx12_bake_options_default(&opts_c);
    opts_c.size               = 256u;
    opts_c.output_profile     = S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX;
    opts_c.compression        = S6K_DX12_COMPRESSION_BC;
    opts_c.generate_mips      = 0u;

    uint32_t slots_a = 0u, slots_b = 0u, slots_c = 0u;
    CHECK(s6k_dx12_required_descriptor_slots(ctx, preset_a, &opts_a, &slots_a) == S6K_OK && slots_a > 0u, "%s: slots_a", tag);
    CHECK(s6k_dx12_required_descriptor_slots(ctx, preset_b, &opts_b, &slots_b) == S6K_OK && slots_b > 0u, "%s: slots_b", tag);
    CHECK(s6k_dx12_required_descriptor_slots(ctx, preset_b, &opts_c, &slots_c) == S6K_OK && slots_c > 0u, "%s: slots_c", tag);
    CHECK(slots_c <= slots_b - 1u, "%s: expected smaller retry C (%u slots) <= B-1 (%u slots)", tag, slots_c, slots_b - 1u);

    // First bake standalone ground-truth references for A and C to verify bit-exact equality!
    s6k_dx12_material *ref_a = nullptr, *ref_c = nullptr;
    CHECK(s6k_dx12_submit_bake(ctx, scratch, preset_a, &opts_a, &ref_a) == S6K_OK && ref_a != nullptr, "%s: ref_a bake", tag);
    CHECK(s6k_dx12_submit_bake(ctx, scratch, preset_b, &opts_c, &ref_c) == S6K_OK && ref_c != nullptr, "%s: ref_c bake", tag);
    if (!ref_a || !ref_c) {
        s6k_dx12_material_destroy(ref_a);
        s6k_dx12_material_destroy(ref_c);
        return;
    }

    // Create target materials for A, B, C
    s6k_dx12_material *mat_a = nullptr, *mat_b = nullptr, *mat_c = nullptr;
    CHECK(s6k_dx12_create_material_targets(ctx, preset_a, &opts_a, &mat_a) == S6K_OK && mat_a != nullptr, "%s: create mat_a", tag);
    CHECK(s6k_dx12_create_material_targets(ctx, preset_b, &opts_b, &mat_b) == S6K_OK && mat_b != nullptr, "%s: create mat_b", tag);
    CHECK(s6k_dx12_create_material_targets(ctx, preset_b, &opts_c, &mat_c) == S6K_OK && mat_c != nullptr, "%s: create mat_c", tag);

    // Pre-fill mat_b tex0 mip 0 with a 0x5C sentinel so we prove 0 commands touched it when Bake 2 fails!
    s6k_dx12_material_info info_b{};
    CHECK(s6k_dx12_material_get_info(mat_b, &info_b) == S6K_OK, "%s: info_b", tag);
    const size_t b_mip0_sz = tight_subres_bytes(info_b.srv_format_linear[0], 512u, 512u);
    std::vector<uint8_t> b_sentinel(b_mip0_sz, 0x5Cu);
    CHECK(s6k_dx12_upload_subresource_padded(ctx, info_b.tex[0], info_b.srv_format_linear[0], 0u, 0u,
                                             D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_COMMON,
                                             b_sentinel.data(), b_sentinel.size(), 0xA5u) == S6K_OK,
          "%s: fill mat_b sentinel", tag);

    // Build caller-owned injected context + single command list + heap slice EXACTLY 1 slot short of (slots_a + slots_b)!
    s6k_dx12_context_desc inj_desc{};
    inj_desc.struct_size = sizeof(inj_desc);
    inj_desc.device      = dev;
    s6k_dx12_context* inj_ctx = nullptr;
    s6k_dx12_frame_scratch* inj_sc = nullptr;
    CHECK(s6k_dx12_context_create(&inj_desc, &inj_ctx) == S6K_OK && inj_ctx != nullptr, "%s: inj_ctx", tag);
    CHECK(s6k_dx12_frame_scratch_create(inj_ctx, nullptr, &inj_sc) == S6K_OK && inj_sc != nullptr, "%s: inj_sc", tag);

    const uint32_t slice_slots = slots_a + slots_b - 1u;
    const uint32_t base_slot   = 17u; // Non-zero base_slot to test slice offset math!

    D3D12_COMMAND_QUEUE_DESC qd{}; qd.Type = D3D12_COMMAND_LIST_TYPE_DIRECT;
    D3D12_DESCRIPTOR_HEAP_DESC hd{};
    hd.Type           = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV;
    hd.NumDescriptors = base_slot + slice_slots + 32u;
    hd.Flags          = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;

    ID3D12CommandQueue* cq = nullptr;
    ID3D12CommandAllocator* ca = nullptr;
    ID3D12GraphicsCommandList* cl = nullptr;
    ID3D12Fence* fence = nullptr;
    ID3D12DescriptorHeap* heap = nullptr;

    CHECK(SUCCEEDED(dev->CreateCommandQueue(&qd, IID_PPV_ARGS(&cq))) &&
          SUCCEEDED(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&ca))) &&
          SUCCEEDED(dev->CreateCommandList(0u, D3D12_COMMAND_LIST_TYPE_DIRECT, ca, nullptr, IID_PPV_ARGS(&cl))) &&
          SUCCEEDED(dev->CreateFence(0u, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence))) &&
          SUCCEEDED(dev->CreateDescriptorHeap(&hd, IID_PPV_ARGS(&heap))),
          "%s: create Test 5 caller objects", tag);

    if (inj_ctx && inj_sc && cq && ca && cl && fence && heap) {
        ID3D12DescriptorHeap* hs[1] = { heap };
        cl->SetDescriptorHeaps(1u, hs);
        s6k_dx12_descriptor_slice slice{ heap, base_slot, slice_slots };

        const D3D12_RESOURCE_STATES fin_st =
            D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;
        s6k_dx12_bake_targets ta{}, tb{}, tc{};
        CHECK(s6k_dx12_material_fill_targets(mat_a, 0u, D3D12_RESOURCE_STATE_COMMON, fin_st, &ta) == S6K_OK, "%s: fill ta", tag);
        CHECK(s6k_dx12_material_fill_targets(mat_b, 0u, D3D12_RESOURCE_STATE_COMMON, fin_st, &tb) == S6K_OK, "%s: fill tb", tag);
        CHECK(s6k_dx12_material_fill_targets(mat_c, 0u, D3D12_RESOURCE_STATE_COMMON, fin_st, &tc) == S6K_OK, "%s: fill tc", tag);

        // 1. Bake A -> SUCCEEDS!
        const s6k_status st_a = s6k_dx12_record_bake(inj_ctx, inj_sc, cl, &slice, preset_a, &opts_a, &ta);
        CHECK(st_a == S6K_OK, "%s: Bake A failed (%s)", tag, s6k_status_name(st_a));
        CHECK(s6k_dx12_frame_scratch_descriptors_used(inj_sc) == slots_a,
              "%s: after Bake A descriptors_used=%u expected %u",
              tag, s6k_dx12_frame_scratch_descriptors_used(inj_sc), slots_a);

        // 2. Bake B (EXACTLY 1 slot short!) -> MUST fail in preflight with S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED!
        const uint64_t upload_before_b = s6k_dx12_frame_scratch_upload_used(inj_sc);
        const s6k_status st_b = s6k_dx12_record_bake(inj_ctx, inj_sc, cl, &slice, preset_b, &opts_b, &tb);
        CHECK(st_b == S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED,
              "%s: Bake B expected S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED, got %s", tag, s6k_status_name(st_b));
        CHECK(s6k_dx12_frame_scratch_descriptors_used(inj_sc) == slots_a,
              "%s: Bake B failure mutated descriptors_used (%u != %u)!",
              tag, s6k_dx12_frame_scratch_descriptors_used(inj_sc), slots_a);
        CHECK(s6k_dx12_frame_scratch_upload_used(inj_sc) == upload_before_b,
              "%s: Bake B failure mutated upload_used!", tag);

        // 3. Smaller retry Bake C -> MUST succeed in the remaining (slots_b - 1) slots on the SAME command list!
        const s6k_status st_c = s6k_dx12_record_bake(inj_ctx, inj_sc, cl, &slice, preset_b, &opts_c, &tc);
        CHECK(st_c == S6K_OK, "%s: Smaller retry Bake C failed (%s)", tag, s6k_status_name(st_c));
        CHECK(s6k_dx12_frame_scratch_descriptors_used(inj_sc) == slots_a + slots_c,
              "%s: after Bake C descriptors_used=%u expected %u",
              tag, s6k_dx12_frame_scratch_descriptors_used(inj_sc), slots_a + slots_c);

        // Execute the SINGLE command list containing Bake A + Bake C!
        CHECK(SUCCEEDED(cl->Close()), "%s: Test 5 close cl", tag);
        ID3D12CommandList* lists[1] = { cl };
        cq->ExecuteCommandLists(1u, lists);
        HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        cq->Signal(fence, 1u);
        fence->SetEventOnCompletion(1u, ev);
        WaitForSingleObject(ev, 60000u);
        CloseHandle(ev);

        // Verify Bake A output matches ref_a bit-for-bit!
        s6k_dx12_material_info ia{}, ira{}, ic{}, irc{};
        (void)s6k_dx12_material_get_info(mat_a, &ia);
        (void)s6k_dx12_material_get_info(ref_a, &ira);
        (void)s6k_dx12_material_get_info(mat_c, &ic);
        (void)s6k_dx12_material_get_info(ref_c, &irc);

        for (uint32_t s = 0u; s < 2u; ++s) {
            const size_t sz = tight_subres_bytes(ia.srv_format_linear[s], ia.width[s], ia.height[s]);
            std::vector<uint8_t> got_a(sz), exp_a(sz);
            size_t n1 = 0u, n2 = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, ia.tex[s], ia.srv_format_linear[s], 0u, 0u, fin_st, got_a.data(), sz, &n1) == S6K_OK, "%s: rb mat_a", tag);
            CHECK(s6k_dx12_readback_subresource(ctx, ira.tex[s], ira.srv_format_linear[s], 0u, 0u, fin_st, exp_a.data(), sz, &n2) == S6K_OK, "%s: rb ref_a", tag);
            CHECK(std::memcmp(got_a.data(), exp_a.data(), sz) == 0,
                  "%s: Bake A tex%u in shared cmdlist differs from standalone ground truth!", tag, s);
        }

        // Verify Bake C output matches ref_c bit-for-bit!
        {
            const size_t sz = tight_subres_bytes(ic.srv_format_linear[0], ic.width[0], ic.height[0]);
            std::vector<uint8_t> got_c(sz), exp_c(sz);
            size_t n1 = 0u, n2 = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, ic.tex[0], ic.srv_format_linear[0], 0u, 0u, fin_st, got_c.data(), sz, &n1) == S6K_OK, "%s: rb mat_c", tag);
            CHECK(s6k_dx12_readback_subresource(ctx, irc.tex[0], irc.srv_format_linear[0], 0u, 0u, fin_st, exp_c.data(), sz, &n2) == S6K_OK, "%s: rb ref_c", tag);
            CHECK(std::memcmp(got_c.data(), exp_c.data(), sz) == 0,
                  "%s: Smaller retry Bake C in shared cmdlist differs from standalone ground truth!", tag);
        }

        // Verify Bake B target texture is STILL 100% untouched sentinel (0 commands recorded!)
        {
            std::vector<uint8_t> got_b(b_mip0_sz);
            size_t nb = 0u;
            CHECK(s6k_dx12_readback_subresource(ctx, info_b.tex[0], info_b.srv_format_linear[0], 0u, 0u, D3D12_RESOURCE_STATE_COMMON, got_b.data(), b_mip0_sz, &nb) == S6K_OK,
                  "%s: rb mat_b", tag);
            CHECK(std::memcmp(got_b.data(), b_sentinel.data(), b_mip0_sz) == 0,
                  "%s: Failed Bake B touched its target texture!", tag);
        }

        std::printf("  1-cmdlist isolation OK: slots(A=%u, B=%u, slice=%u, C=%u), A==ref, C==ref, B==untouched\n",
                    slots_a, slots_b, slice_slots, slots_c);

        (void)s6k_dx12_frame_scratch_reset(inj_sc);
        CHECK(s6k_dx12_frame_scratch_descriptors_used(inj_sc) == 0u, "%s: reset must zero descriptors_used", tag);
    }

    if (heap)  heap->Release();
    if (fence) fence->Release();
    if (cl)    cl->Release();
    if (ca)    ca->Release();
    if (cq)    cq->Release();
    s6k_dx12_frame_scratch_destroy(inj_sc);
    s6k_dx12_context_destroy(inj_ctx);
    s6k_dx12_material_destroy(mat_a);
    s6k_dx12_material_destroy(mat_b);
    s6k_dx12_material_destroy(mat_c);
    s6k_dx12_material_destroy(ref_a);
    s6k_dx12_material_destroy(ref_c);

    check_debug_clean(ctx, "Test 5");
}

// =========================================================================
// Run Full Suite on One Adapter (WARP or HW GPU)
// =========================================================================
// =========================================================================
// Test 6 (v7.1): G10 Device-Removed Fence Wait + N03 Non-Finite Guard
// =========================================================================
class MockRemovedFence final : public ID3D12Fence {
public:
    uint64_t val_before = 0u;
    uint64_t val_after  = 0u;
    uint32_t get_calls  = 0u;

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID, void** ppv) override {
        if (ppv) *ppv = nullptr;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return 1u; }
    ULONG STDMETHODCALLTYPE Release() override { return 1u; }
    HRESULT STDMETHODCALLTYPE GetPrivateData(REFGUID, UINT*, void*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE SetPrivateData(REFGUID, UINT, const void*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE SetPrivateDataInterface(REFGUID, const IUnknown*) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE SetName(LPCWSTR) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE GetDevice(REFIID, void** ppv) override {
        if (ppv) *ppv = nullptr;
        return E_NOINTERFACE;
    }
    UINT64 STDMETHODCALLTYPE GetCompletedValue() override {
        return (get_calls++ == 0u) ? val_before : val_after;
    }
    HRESULT STDMETHODCALLTYPE SetEventOnCompletion(UINT64, HANDLE hEvent) override {
        if (hEvent) SetEvent(hEvent);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE Signal(UINT64) override { return S_OK; }
};

static void run_test6_v71_device_removed_and_nan(
    s6k_dx12_context* ctx,
    const s6k_preset* skin_preset,
    const char*       tag
) {
    std::printf("[%s] === Test 6 (v7.1): G10 Device-Removed Wait & N03 NaN Guard ===\n", tag);
    CHECK(s6k_dx12_context_is_device_lost(ctx) == 0u, "[%s] healthy context must report device_lost == 0", tag);

    HANDLE ev = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    CHECK(ev != nullptr, "[%s] CreateEventW failed", tag);
    if (ev) {
        // Case 1: GetCompletedValue() returns UINT64_MAX immediately (device removed before wait) -> MUST NOT return S6K_OK!
        MockRemovedFence f_pre{};
        f_pre.val_before = UINT64_MAX;
        f_pre.val_after  = UINT64_MAX;
        const s6k_status st1 = s6k_dx12_wait_fence(nullptr, &f_pre, ev, 42u, 1000u);
        CHECK(st1 == S6K_ERR_DEVICE_LOST, "[%s] G10 pre-wait UINT64_MAX returned %s (expected S6K_ERR_DEVICE_LOST)", tag, s6k_status_name(st1));

        // Case 2: GetCompletedValue() returns 0 before wait, signals event, then UINT64_MAX after wait -> MUST return S6K_ERR_DEVICE_LOST!
        MockRemovedFence f_post{};
        f_post.val_before = 0u;
        f_post.val_after  = UINT64_MAX;
        const s6k_status st2 = s6k_dx12_wait_fence(nullptr, &f_post, ev, 42u, 1000u);
        CHECK(st2 == S6K_ERR_DEVICE_LOST, "[%s] G10 post-wait UINT64_MAX returned %s (expected S6K_ERR_DEVICE_LOST)", tag, s6k_status_name(st2));

        // Case 3: Normal completion -> returns S6K_OK
        MockRemovedFence f_ok{};
        f_ok.val_before = 0u;
        f_ok.val_after  = 42u;
        const s6k_status st3 = s6k_dx12_wait_fence(s6k_dx12_context_get_device(ctx), &f_ok, ev, 42u, 1000u);
        CHECK(st3 == S6K_OK, "[%s] G10 normal completion returned %s (expected S6K_OK)", tag, s6k_status_name(st3));

        CloseHandle(ev);
    }

    // N03: Reject NaN / +Inf on bake & glTF options instead of silently coercing to 1.0f
    if (skin_preset) {
        const float qnan = std::numeric_limits<float>::quiet_NaN();
        const float pinf = std::numeric_limits<float>::infinity();
        uint32_t req = 0u;
        s6k_dx12_bake_options bo{};
        s6k_dx12_bake_options_default(&bo);
        bo.normal_range = qnan;
        CHECK(s6k_dx12_required_descriptor_slots(ctx, skin_preset, &bo, &req) == S6K_ERR_INVALID_ARG,
              "[%s] N03 bake_options NaN normal_range must fail with S6K_ERR_INVALID_ARG", tag);
        s6k_dx12_bake_options_default(&bo);
        bo.scalar_scale = pinf;
        CHECK(s6k_dx12_required_descriptor_slots(ctx, skin_preset, &bo, &req) == S6K_ERR_INVALID_ARG,
              "[%s] N03 bake_options +Inf scalar_scale must fail with S6K_ERR_INVALID_ARG", tag);
        s6k_dx12_gltf_options go{};
        s6k_dx12_gltf_options_default(&go);
        go.normal_range = qnan;
        CHECK(s6k_dx12_required_gltf_pbr_slots(ctx, skin_preset, &go, &req) == S6K_ERR_INVALID_ARG,
              "[%s] N03 gltf_options NaN normal_range must fail with S6K_ERR_INVALID_ARG", tag);
        s6k_dx12_gltf_options_default(&go);
        go.alpha_cutoff_override = qnan;
        CHECK(s6k_dx12_required_gltf_pbr_slots(ctx, skin_preset, &go, &req) == S6K_ERR_INVALID_ARG,
              "[%s] N03 gltf_options NaN alpha_cutoff_override must fail with S6K_ERR_INVALID_ARG", tag);
    }
    std::printf("[%s]   G10 device-removed fence checks (3/3) + N03 NaN/Inf rejections (4/4): PASS\n", tag);
}

static void run_adapter_suite(
    bool               prefer_warp,
    const fs::path&    repo_root,
    const fs::path&    dump_root,
    bool               allow_planner_stub,
    const std::string& only_test,
    uint32_t           skin_size
) {
    const char* tag = prefer_warp ? "WARP" : "HW";
    auto now_ms = []() {
        return std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now().time_since_epoch()).count();
    };
    auto want = [&](const char* name) {
        return only_test.empty() || only_test == "all" || only_test == name;
    };

    std::printf("\n==================== DX12 Milestone Suite [%s] ====================\n", tag);

    s6k_preset* skin_preset    = nullptr;
    s6k_preset* textile_preset = nullptr;
    s6k_preset* bp_preset      = nullptr;
    if (!decode_preset_file(repo_root / "presets/skin/skin_fine_young.s6k", &skin_preset)) return;
    if (!decode_preset_file(repo_root / "presets/textiles/cotton_jersey.s6k", &textile_preset)) {
        s6k_preset_free(skin_preset);
        return;
    }
    const fs::path bp_path = repo_root / "presets/blueprint/danger_sign.s6k";
    if (fs::exists(bp_path)) {
        (void)decode_preset_file(bp_path, &bp_preset);
    }

    const int64_t t_ctx0 = now_ms();
    s6k_dx12_context_desc cdesc{};
    cdesc.struct_size        = sizeof(cdesc);
    cdesc.enable_debug_layer = 1u;
    cdesc.prefer_warp        = prefer_warp ? 1u : 0u;

    s6k_dx12_context* ctx = nullptr;
    const s6k_status cst = s6k_dx12_context_create(&cdesc, &ctx);
    std::printf("[%s] context_create (33 PSOs) took %lld ms (status=%s)\n",
                tag, static_cast<long long>(now_ms() - t_ctx0), s6k_status_name(cst));
    CHECK(cst == S6K_OK && ctx != nullptr, "[%s] context_create failed (%s)", tag, s6k_status_name(cst));
    if (ctx) {
        s6k_dx12_frame_scratch* scratch = nullptr;
        CHECK(s6k_dx12_frame_scratch_create(ctx, nullptr, &scratch) == S6K_OK && scratch != nullptr,
              "[%s] frame_scratch_create failed", tag);

        if (scratch) {
            if (want("1")) {
                const int64_t t0 = now_ms();
                run_test1_psos_and_formats(ctx, skin_preset, tag);
                std::printf("[%s] Test 1 done in %lld ms\n", tag, static_cast<long long>(now_ms() - t0));
            }
            if (want("3")) {
                const int64_t t0 = now_ms();
                run_test3_cutout(ctx, scratch, tag);
                std::printf("[%s] Test 3 done in %lld ms\n", tag, static_cast<long long>(now_ms() - t0));
            }
            if (want("4a")) {
                const int64_t t0 = now_ms();
                run_test4a_padded_copies(ctx, tag);
                std::printf("[%s] Test 4A done in %lld ms\n", tag, static_cast<long long>(now_ms() - t0));
            }

            const bool has_planner = planner_is_live(ctx, skin_preset);
            if (has_planner) {
                if (want("2")) {
                    const int64_t t0 = now_ms();
                    run_test2_skin_detail_hybrid(ctx, scratch, skin_preset, dump_root, tag, prefer_warp, skin_size);
                    std::printf("[%s] Test 2 done in %lld ms\n", tag, static_cast<long long>(now_ms() - t0));
                }
                if (want("4bc")) {
                    const int64_t t0 = now_ms();
                    run_test4bc_arrays_edit_and_16tiles(ctx, scratch, skin_preset, bp_preset, tag);
                    std::printf("[%s] Test 4BC done in %lld ms\n", tag, static_cast<long long>(now_ms() - t0));
                }
                if (want("5")) {
                    const int64_t t0 = now_ms();
                    run_test5_multi_bake_and_preflight_isolation(ctx, scratch, skin_preset, textile_preset, tag);
                    std::printf("[%s] Test 5 done in %lld ms\n", tag, static_cast<long long>(now_ms() - t0));
                }
                if (want("6")) {
                    const int64_t t0 = now_ms();
                    run_test6_v71_device_removed_and_nan(ctx, skin_preset, tag);
                    std::printf("[%s] Test 6 done in %lld ms\n", tag, static_cast<long long>(now_ms() - t0));
                }
            } else if (allow_planner_stub) {
                std::printf("[%s] NOTE: libsynth6k_planner is still in stub mode; Tests 2/4BC/5 deferred until Stage A/B lands.\n", tag);
            } else {
                CHECK(false, "[%s] libsynth6k_planner returned stub/empty plan — full Stage A/B required!", tag);
            }

            s6k_dx12_vram_stats mid_stats{};
            CHECK(s6k_dx12_context_get_vram_stats(ctx, &mid_stats) == S6K_OK, "[%s] get_vram_stats", tag);
            CHECK(mid_stats.resident_textures_bytes == 0u && mid_stats.transient_live_bytes == 0u,
                  "[%s] leaked material/transient VRAM before destroy: res=%llu trans=%llu",
                  tag,
                  static_cast<unsigned long long>(mid_stats.resident_textures_bytes),
                  static_cast<unsigned long long>(mid_stats.transient_live_bytes));

            s6k_dx12_frame_scratch_destroy(scratch);
        }

        check_debug_clean(ctx, "Pre-Destroy Final Check");
        s6k_dx12_context_destroy(ctx);
    }

    // Verify exact 0 B post-dispose live VRAM across ALL buckets!
    s6k_dx12_vram_stats global_stats{};
    CHECK(s6k_dx12_get_global_vram_stats(&global_stats) == S6K_OK, "[%s] get_global_vram_stats", tag);
    CHECK(global_stats.post_dispose_live_bytes == 0u && global_stats.live_allocation_count == 0u,
          "[%s] post_dispose_live_bytes != 0: bytes=%llu allocs=%llu",
          tag,
          static_cast<unsigned long long>(global_stats.post_dispose_live_bytes),
          static_cast<unsigned long long>(global_stats.live_allocation_count));
    std::printf("[%s] Post-dispose VRAM ledger: live_bytes=%llu allocs=%llu peak=%.2f MiB\n",
                tag,
                static_cast<unsigned long long>(global_stats.post_dispose_live_bytes),
                static_cast<unsigned long long>(global_stats.live_allocation_count),
                static_cast<double>(global_stats.transient_peak_bytes) / (1024.0 * 1024.0));

    s6k_preset_free(bp_preset);
    s6k_preset_free(textile_preset);
    s6k_preset_free(skin_preset);
}

int main(int argc, char** argv) {
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    std::setvbuf(stderr, nullptr, _IONBF, 0);

    std::string adapter_mode = "warp";
    fs::path repo_root = fs::current_path();
    fs::path dump_root;
    std::string only_test = "all";
    uint32_t skin_size = 1024u;
    bool allow_planner_stub = false;

    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        if (arg == "--adapter" && i + 1 < argc) {
            adapter_mode = argv[++i];
        } else if (arg == "--repo-root" && i + 1 < argc) {
            repo_root = argv[++i];
        } else if (arg == "--dump-dir" && i + 1 < argc) {
            dump_root = argv[++i];
        } else if (arg == "--only-test" && i + 1 < argc) {
            only_test = argv[++i];
        } else if (arg == "--skin-size" && i + 1 < argc) {
            skin_size = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 10));
        } else if (arg == "--allow-planner-stub") {
            allow_planner_stub = true;
        }
    }

    if (adapter_mode == "warp") {
        run_adapter_suite(true, repo_root, dump_root, allow_planner_stub, only_test, skin_size);
    } else if (adapter_mode == "hw") {
        run_adapter_suite(false, repo_root, dump_root, allow_planner_stub, only_test, skin_size);
    } else if (adapter_mode == "both") {
        run_adapter_suite(true, repo_root, dump_root, allow_planner_stub, only_test, skin_size);
        run_adapter_suite(false, repo_root, dump_root, allow_planner_stub, only_test, skin_size);
    } else {
        std::fprintf(stderr, "Unknown --adapter \"%s\" (expected warp|hw|both)\n", adapter_mode.c_str());
        return 2;
    }

    if (g_failures > 0) {
        std::fprintf(stderr, "\n[FAILED] test_dx12_milestone finished with %d failure(s).\n", g_failures);
        return 1;
    }
    std::printf("\n[PASS] test_dx12_milestone (%s): 0 failures, 0 D3D12 Debug Layer errors, 0 B VRAM leaks!\n",
                adapter_mode.c_str());
    return 0;
}
