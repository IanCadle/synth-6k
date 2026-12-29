/*
 * Synth-6K v7.0 Native SDK — DirectX 12 Plan Executor, Standalone Materials,
 * Readback/Padded Upload, & Castaño Cutout Verification
 * (native/src/dx12/s6k_dx12_executor.cpp)
 */

#include "s6k_dx12_internal.hpp"
#include "synth6k/s6k_planner.h"

#include <cmath>
#include <cstdio>
#include <new>

namespace s6k::dx12 {

// =========================================================================
// Planner <-> DXGI Format & State Conversions
// =========================================================================
static DXGI_FORMAT plan_format_to_dxgi(s6k_tex_format_t fmt, bool typeless_srgb_target) noexcept {
    switch (fmt) {
        case S6K_TEX_FMT_RGBA8_UNORM:
            return typeless_srgb_target ? DXGI_FORMAT_R8G8B8A8_TYPELESS : DXGI_FORMAT_R8G8B8A8_UNORM;
        case S6K_TEX_FMT_RGBA8_SRGB:
            return typeless_srgb_target ? DXGI_FORMAT_R8G8B8A8_TYPELESS : DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
        case S6K_TEX_FMT_RGBA16_FLOAT:
            return DXGI_FORMAT_R16G16B16A16_FLOAT;
        case S6K_TEX_FMT_RG8_UNORM:
            return DXGI_FORMAT_R8G8_UNORM;
        case S6K_TEX_FMT_RG16_UNORM:
            return DXGI_FORMAT_R16G16_UNORM;
        case S6K_TEX_FMT_BC5_RG_UNORM:
            return DXGI_FORMAT_BC5_UNORM;
        case S6K_TEX_FMT_BC7_RGBA_UNORM:
            return typeless_srgb_target ? DXGI_FORMAT_BC7_TYPELESS : DXGI_FORMAT_BC7_UNORM;
        case S6K_TEX_FMT_BC7_RGBA_SRGB:
            return typeless_srgb_target ? DXGI_FORMAT_BC7_TYPELESS : DXGI_FORMAT_BC7_UNORM_SRGB;
        default:
            return DXGI_FORMAT_UNKNOWN;
    }
}

static s6k_tex_format_t dxgi_to_plan_format(DXGI_FORMAT fmt) noexcept {
    switch (fmt) {
        case DXGI_FORMAT_R8G8B8A8_TYPELESS:
        case DXGI_FORMAT_R8G8B8A8_UNORM:      return S6K_TEX_FMT_RGBA8_UNORM;
        case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB: return S6K_TEX_FMT_RGBA8_SRGB;
        case DXGI_FORMAT_R16G16B16A16_FLOAT:  return S6K_TEX_FMT_RGBA16_FLOAT;
        case DXGI_FORMAT_R8G8_UNORM:          return S6K_TEX_FMT_RG8_UNORM;
        case DXGI_FORMAT_R16G16_UNORM:        return S6K_TEX_FMT_RG16_UNORM;
        case DXGI_FORMAT_BC5_TYPELESS:
        case DXGI_FORMAT_BC5_UNORM:           return S6K_TEX_FMT_BC5_RG_UNORM;
        case DXGI_FORMAT_BC7_TYPELESS:
        case DXGI_FORMAT_BC7_UNORM:           return S6K_TEX_FMT_BC7_RGBA_UNORM;
        case DXGI_FORMAT_BC7_UNORM_SRGB:      return S6K_TEX_FMT_BC7_RGBA_SRGB;
        default:                              return S6K_TEX_FMT_NONE;
    }
}

static D3D12_RESOURCE_STATES access_to_dx12_state(
    s6k_res_access_t         acc,
    D3D12_COMMAND_LIST_TYPE  cmd_type
) noexcept {
    const bool is_compute_only = (cmd_type == D3D12_COMMAND_LIST_TYPE_COMPUTE);
    switch (acc) {
        case S6K_ACCESS_SRV_COMPUTE:
            return D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
        case S6K_ACCESS_UAV_COMPUTE:
            return D3D12_RESOURCE_STATE_UNORDERED_ACCESS;
        case S6K_ACCESS_COPY_SRC:
            return D3D12_RESOURCE_STATE_COPY_SOURCE;
        case S6K_ACCESS_COPY_DST:
            return D3D12_RESOURCE_STATE_COPY_DEST;
        case S6K_ACCESS_SHADER_READ:
            return is_compute_only
                ? D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE
                : (D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        case S6K_ACCESS_COMMON:
        case S6K_ACCESS_UNDEFINED:
        default:
            return D3D12_RESOURCE_STATE_COMMON;
    }
}

static s6k_res_access_t dx12_state_to_access(D3D12_RESOURCE_STATES st) noexcept {
    if (st == D3D12_RESOURCE_STATE_COPY_DEST) return S6K_ACCESS_COPY_DST;
    if (st == D3D12_RESOURCE_STATE_COPY_SOURCE) return S6K_ACCESS_COPY_SRC;
    if (st == D3D12_RESOURCE_STATE_UNORDERED_ACCESS) return S6K_ACCESS_UAV_COMPUTE;
    if (st == D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE) return S6K_ACCESS_SRV_COMPUTE;
    if ((st & D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE) != 0) return S6K_ACCESS_SHADER_READ;
    return S6K_ACCESS_COMMON;
}

static s6k_backend_caps make_dx12_backend_caps(const s6k_dx12_context* ctx) noexcept {
    s6k_backend_caps caps{};
    s6k_backend_caps_init_dx12(&caps);
    caps.supports_bc      = static_cast<uint8_t>(ctx->caps.supports_bc ? 1u : 0u);
    caps.supports_astc    = static_cast<uint8_t>(ctx->caps.supports_astc ? 1u : 0u);
    caps.supports_unorm16 = static_cast<uint8_t>(ctx->caps.supports_unorm16 ? 1u : 0u);
    return caps;
}

static s6k_output_profile_t to_planner_profile(s6k_dx12_output_profile p) noexcept {
    switch (p) {
        case S6K_DX12_PROFILE_DETAIL_HYBRID:       return S6K_OUTPUT_DETAIL_HYBRID;
        case S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX: return S6K_OUTPUT_DETAIL_COMPACT_1TEX;
        case S6K_DX12_PROFILE_PBR_2TEX:
        default:                                   return S6K_OUTPUT_PBR_2TEX;
    }
}

static s6k_compression_mode_t to_planner_compression(s6k_dx12_compression c) noexcept {
    switch (c) {
        case S6K_DX12_COMPRESSION_BC:           return S6K_COMPRESS_BC;
        case S6K_DX12_COMPRESSION_ASTC:         return S6K_COMPRESS_ASTC;
        case S6K_DX12_COMPRESSION_UNCOMPRESSED: return S6K_COMPRESS_UNCOMPRESSED;
        case S6K_DX12_COMPRESSION_AUTO:
        default:                                return S6K_COMPRESS_AUTO;
    }
}

static s6k_bake_mode_t to_planner_bake_mode(uint32_t m) noexcept {
    switch (m) {
        case S6K_DX12_BAKE_MODE_TILED:      return S6K_BAKE_MODE_TILED;
        case S6K_DX12_BAKE_MODE_MONOLITHIC: return S6K_BAKE_MODE_MONOLITHIC;
        case S6K_DX12_BAKE_MODE_AUTO:
        default:                            return S6K_BAKE_MODE_AUTO;
    }
}

static s6k_antirepeat_rotate_t to_planner_ar_rot(s6k_dx12_antirepeat_rotate r) noexcept {
    switch (r) {
        case S6K_DX12_AR_ROT_90:   return S6K_AR_ROT_90;
        case S6K_DX12_AR_ROT_FREE: return S6K_AR_ROT_FREE;
        case S6K_DX12_AR_ROT_FLOW: return S6K_AR_ROT_FLOW;
        case S6K_DX12_AR_ROT_NONE:
        default:                   return S6K_AR_ROT_NONE;
    }
}

static const s6k_channel_slots& preset_channel_slots(const s6k_preset* preset) noexcept {
    return preset->has_ntcb ? preset->ntcb.slots : preset->ncap.slots;
}

static inline bool is_finite_f32(float v) noexcept {
    return std::isfinite(v);
}

static inline bool is_finite_f32_3(const float v[3]) noexcept {
    return std::isfinite(v[0]) && std::isfinite(v[1]) && std::isfinite(v[2]);
}

static s6k_status create_material_meso_if_present(
    s6k_dx12_context*  ctx,
    const s6k_preset*  preset,
    s6k_dx12_material* mat
) {
    if (!preset || !preset->has_meso) return S6K_OK;
    if (!preset->meso.rgba || preset->meso.width == 0u || preset->meso.height == 0u) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint64_t expected_bytes = static_cast<uint64_t>(preset->meso.width) *
                                    static_cast<uint64_t>(preset->meso.height) * 4u;
    if (static_cast<uint64_t>(preset->meso.rgba_bytes) < expected_bytes) {
        return S6K_ERR_INVALID_ARG;
    }
    const s6k_status st = create_tex2d_resource(
        ctx, DXGI_FORMAT_R8G8B8A8_UNORM,
        preset->meso.width, preset->meso.height, 1u, 1u,
        D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COMMON,
        VramBucket::ResidentTexture, L"s6k_meso_tex", mat->meso_tex
    );
    if (st != S6K_OK) return st;
    mat->has_meso          = 1u;
    mat->meso_width        = preset->meso.width;
    mat->meso_height       = preset->meso.height;
    mat->meso_tile_mm      = preset->meso.meso_tile_mm;
    mat->meso_normal_range = preset->meso.meso_normal_range;
    return S6K_OK;
}

static s6k_status upload_material_meso_if_present(
    s6k_dx12_context*  ctx,
    const s6k_preset*  preset,
    s6k_dx12_material* mat
) {
    if (!preset || !preset->has_meso || !mat || !mat->has_meso || !mat->meso_tex) return S6K_OK;
    const D3D12_RESOURCE_STATES final_sr =
        D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;
    const s6k_status st = s6k_dx12_upload_subresource_padded(
        ctx, mat->meso_tex.get(), DXGI_FORMAT_R8G8B8A8_UNORM,
        0u, 0u, D3D12_RESOURCE_STATE_COMMON, final_sr,
        preset->meso.rgba, preset->meso.rgba_bytes, 0x00u
    );
    if (st == S6K_OK) {
        mat->meso_tex.set_state(0u, final_sr);
    }
    return st;
}

static void fill_planner_ext_target(
    const s6k_dx12_texture_target* src,
    uint32_t                       fallback_layer,
    uint32_t                       fallback_array_layers,
    s6k_external_target&           dst
) noexcept {
    std::memset(&dst, 0, sizeof(dst));
    if (src && src->resource) {
        dst.resource_key   = reinterpret_cast<uint64_t>(src->resource);
        dst.layer          = src->target_layer;
        dst.array_layers   = src->array_size;
        dst.mip_levels     = src->mip_levels;
        dst.initial_access = dx12_state_to_access(src->initial_state);
    } else {
        dst.layer        = fallback_layer;
        dst.array_layers = fallback_array_layers;
    }
}

static s6k_status build_dx12_physical_plan_for_bake(
    const s6k_dx12_context*      ctx,
    const s6k_preset*            preset,
    const s6k_dx12_bake_options* opts,
    const s6k_dx12_bake_targets* targets,
    s6k_physical_plan**          out_phys
) {
    if (!ctx || !preset || !opts || !out_phys) return S6K_ERR_INVALID_ARG;
    *out_phys = nullptr;
    if (opts->struct_size != sizeof(s6k_dx12_bake_options) &&
        opts->struct_size != S6K_DX12_BAKE_OPTIONS_SIZE_V70) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint8_t bc7_color_alpha =
        (opts->struct_size == sizeof(s6k_dx12_bake_options) && opts->bc7_color_alpha != 0u) ? 1u : 0u;

    const uint32_t size = (opts->size > 0u) ? opts->size : 1024u;
    if (!is_power_of_two(size) || size < 64u || size > 4096u) {
        return S6K_ERR_INVALID_ARG;
    }
    // N4c: Reject unknown enum values before planner translation
    if (opts->use_mode_q > S6K_DX12_BAKE_MODE_MONOLITHIC ||
        static_cast<uint32_t>(opts->output_profile) > static_cast<uint32_t>(S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX) ||
        static_cast<uint32_t>(opts->compression) > static_cast<uint32_t>(S6K_DX12_COMPRESSION_ASTC) ||
        static_cast<uint32_t>(opts->detail_alpha) > static_cast<uint32_t>(S6K_DX12_DETAIL_ALPHA_AO) ||
        static_cast<uint32_t>(opts->normal_precision) > static_cast<uint32_t>(S6K_DX12_NORMAL_16BIT)) {
        return S6K_ERR_INVALID_ARG;
    }
    // N03 + N4b: Reject NaN / +-Inf, invalid negative domains, and alpha_cutoff >= 1.0f
    if (!is_finite_f32(opts->normal_range) || !is_finite_f32(opts->scalar_scale) || !is_finite_f32(opts->alpha_cutoff) ||
        opts->normal_range < 0.0f || opts->scalar_scale < 0.0f ||
        opts->alpha_cutoff < 0.0f || opts->alpha_cutoff >= 1.0f) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_plan* logical = nullptr;
    s6k_status st = S6K_OK;

    if (opts->bake_gltf_pbr) {
        const s6k_channel_slots& slots = preset_channel_slots(preset);
        const bool preset_has_emissive = (slots.emissive_mode != S6K_EMISSIVE_NONE && slots.emissive_slot >= 0);

        s6k_bake_gltf_desc gd{};
        gd.struct_size        = sizeof(s6k_bake_gltf_desc);
        gd.size               = size;
        gd.compression        = to_planner_compression(opts->compression);
        gd.bake_mode          = to_planner_bake_mode(opts->use_mode_q);
        gd.tile_size          = opts->tile_size;
        gd.generate_mips      = opts->generate_mips ? 1u : 0u;
        gd.linear_albedo_mips = opts->linear_albedo_mips ? 1u : 0u;
        gd.bc5_normal         = 0u;
        gd.supports_bc        = static_cast<uint8_t>(ctx->caps.supports_bc ? 1u : 0u);
        gd.supports_astc      = static_cast<uint8_t>(ctx->caps.supports_astc ? 1u : 0u);
        gd.emit_emissive      = (targets ? (targets->tex3.resource != nullptr) : preset_has_emissive) ? 1u : 0u;
        gd.bc7_color_alpha    = bc7_color_alpha;
        gd.normal_range       = (opts->normal_range > 0.0f) ? opts->normal_range : 1.0f;
        gd.alpha_cutoff_override = opts->alpha_cutoff;

        const s6k_dx12_texture_target* tarr[4] = {
            targets ? &targets->tex0 : nullptr,
            targets ? &targets->tex1 : nullptr,
            targets ? &targets->tex2 : nullptr,
            targets ? &targets->tex3 : nullptr
        };
        const uint32_t gltf_slots[4] = { 0u, 1u, 2u, 6u };
        for (int i = 0; i < 4; ++i) {
            fill_planner_ext_target(tarr[i], opts->target_layer, opts->array_layers, gd.targets[gltf_slots[i]]);
        }
        st = s6k_plan_bake_gltf_pbr(preset, &gd, nullptr, &logical);
    } else {
        s6k_bake_material_desc md{};
        md.struct_size        = sizeof(s6k_bake_material_desc);
        md.size               = size;
        md.output_profile     = to_planner_profile(opts->output_profile);
        md.compression        = to_planner_compression(opts->compression);
        md.detail_alpha       = (opts->detail_alpha == S6K_DX12_DETAIL_ALPHA_AO)
            ? S6K_DETAIL_ALPHA_AO
            : S6K_DETAIL_ALPHA_HEIGHT;
        md.normal_precision   = (opts->normal_precision == S6K_DX12_NORMAL_16BIT)
            ? S6K_NORMAL_PREC_16BIT
            : S6K_NORMAL_PREC_8BIT;
        md.bake_mode          = to_planner_bake_mode(opts->use_mode_q);
        md.tile_size          = opts->tile_size;
        md.generate_mips      = opts->generate_mips ? 1u : 0u;
        md.linear_albedo_mips = opts->linear_albedo_mips ? 1u : 0u;
        md.bc5_normal         = 0u;
        md.supports_bc        = static_cast<uint8_t>(ctx->caps.supports_bc ? 1u : 0u);
        md.supports_astc      = static_cast<uint8_t>(ctx->caps.supports_astc ? 1u : 0u);
        md.supports_unorm16   = static_cast<uint8_t>(ctx->caps.supports_unorm16 ? 1u : 0u);
        md.bc7_color_alpha    = bc7_color_alpha;
        md.normal_range       = (opts->normal_range > 0.0f) ? opts->normal_range : 1.0f;
        md.scalar_scale       = (opts->scalar_scale > 0.0f) ? opts->scalar_scale : 1.0f;

        fill_planner_ext_target(targets ? &targets->tex0 : nullptr, opts->target_layer, opts->array_layers, md.target0);
        fill_planner_ext_target(targets ? &targets->tex1 : nullptr, opts->target_layer, opts->array_layers, md.target1);
        st = s6k_plan_bake_material(preset, &md, nullptr, &logical);
    }

    if (st != S6K_OK) return st;

    const s6k_backend_caps caps = make_dx12_backend_caps(ctx);
    st = s6k_lower_physical_plan(logical, &caps, nullptr, out_phys);
    s6k_plan_free(logical);
    return st;
}

static s6k_status build_dx12_physical_plan_for_gltf(
    const s6k_dx12_context*      ctx,
    const s6k_preset*            preset,
    const s6k_dx12_gltf_options* opts,
    const s6k_dx12_gltf_targets* targets,
    s6k_physical_plan**          out_phys
) {
    if (!ctx || !preset || !opts || !out_phys) return S6K_ERR_INVALID_ARG;
    *out_phys = nullptr;
    if (opts->struct_size != sizeof(s6k_dx12_gltf_options) &&
        opts->struct_size != S6K_DX12_GLTF_OPTIONS_SIZE_V70) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint8_t bc7_color_alpha =
        (opts->struct_size == sizeof(s6k_dx12_gltf_options) && opts->bc7_color_alpha != 0u) ? 1u : 0u;

    const uint32_t size = (opts->size > 0u) ? opts->size : 1024u;
    if (!is_power_of_two(size) || size < 64u || size > 4096u) return S6K_ERR_INVALID_ARG;
    if (opts->bake_mode > S6K_DX12_BAKE_MODE_MONOLITHIC ||
        static_cast<uint32_t>(opts->compression) > static_cast<uint32_t>(S6K_DX12_COMPRESSION_ASTC)) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!is_finite_f32(opts->normal_range) || !is_finite_f32(opts->alpha_cutoff_override) ||
        !is_finite_f32(opts->fallback_metallic) || !is_finite_f32(opts->fallback_thickness) ||
        !is_finite_f32(opts->detail_strength) ||
        opts->normal_range < 0.0f ||
        opts->alpha_cutoff_override < 0.0f || opts->alpha_cutoff_override >= 1.0f) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_bake_gltf_desc gd{};
    gd.struct_size           = sizeof(s6k_bake_gltf_desc);
    gd.size                  = size;
    gd.compression           = to_planner_compression(opts->compression);
    gd.bake_mode             = to_planner_bake_mode(opts->bake_mode);
    gd.tile_size             = opts->tile_size;
    gd.seed_offset           = opts->seed_offset;
    gd.generate_mips         = opts->generate_mips ? 1u : 0u;
    gd.linear_albedo_mips    = opts->linear_albedo_mips ? 1u : 0u;
    gd.bc5_normal            = opts->bc5_normal ? 1u : 0u;
    gd.supports_bc           = static_cast<uint8_t>(ctx->caps.supports_bc ? 1u : 0u);
    gd.supports_astc         = static_cast<uint8_t>(ctx->caps.supports_astc ? 1u : 0u);
    gd.emit_occlusion        = opts->emit_occlusion ? 1u : 0u;
    gd.emit_height           = opts->emit_height ? 1u : 0u;
    gd.emit_thickness        = opts->emit_thickness ? 1u : 0u;
    gd.emit_emissive         = opts->emit_emissive ? 1u : 0u;
    gd.emit_aniso            = opts->emit_aniso ? 1u : 0u;
    gd.has_detail_strength   = opts->has_detail_strength ? 1u : 0u;
    gd.bc7_color_alpha       = bc7_color_alpha;
    gd.fallback_metallic     = opts->fallback_metallic;
    gd.fallback_thickness    = opts->fallback_thickness;
    gd.normal_range          = (opts->normal_range > 0.0f) ? opts->normal_range : 1.0f;
    gd.detail_strength       = opts->detail_strength;
    gd.alpha_cutoff_override = opts->alpha_cutoff_override;

    for (uint32_t i = 0u; i < S6K_DX12_GLTF_MAX_SLOTS; ++i) {
        fill_planner_ext_target(
            targets ? &targets->slots[i] : nullptr,
            opts->target_layer, opts->array_layers, gd.targets[i]
        );
    }

    s6k_plan* logical = nullptr;
    s6k_status st = s6k_plan_bake_gltf_pbr(preset, &gd, nullptr, &logical);
    if (st != S6K_OK) return st;

    const s6k_backend_caps caps = make_dx12_backend_caps(ctx);
    st = s6k_lower_physical_plan(logical, &caps, nullptr, out_phys);
    s6k_plan_free(logical);
    return st;
}

static s6k_status build_dx12_physical_plan_for_pack_aux(
    const s6k_dx12_context*        ctx,
    const s6k_preset*              preset,
    const s6k_dx12_pack_aux_desc*  desc,
    const s6k_dx12_texture_target* prev_aux,
    const s6k_dx12_texture_target* dst_aux,
    s6k_physical_plan**            out_phys
) {
    if (!ctx || !preset || !desc || !out_phys) return S6K_ERR_INVALID_ARG;
    *out_phys = nullptr;
    if (desc->struct_size != sizeof(s6k_dx12_pack_aux_desc)) return S6K_ERR_INVALID_ARG;

    s6k_pack_aux_desc pd{};
    pd.struct_size   = sizeof(s6k_pack_aux_desc);
    pd.size          = (desc->size > 0u) ? desc->size : 1024u;
    pd.channel_mode  = desc->channel_mode;
    pd.aux_flags     = desc->aux_flags;
    pd.slot_override = desc->slot_override;
    pd.seed_offset   = desc->seed_offset;
    pd.has_prev_aux  = (desc->has_prev_aux && prev_aux && prev_aux->resource) ? 1u : 0u;
    fill_planner_ext_target(prev_aux, 0u, 1u, pd.src_prev_aux);
    fill_planner_ext_target(dst_aux, 0u, 1u, pd.dst_aux);

    s6k_plan* logical = nullptr;
    s6k_status st = s6k_plan_pack_aux(preset, &pd, nullptr, &logical);
    if (st != S6K_OK) return st;

    const s6k_backend_caps caps = make_dx12_backend_caps(ctx);
    st = s6k_lower_physical_plan(logical, &caps, nullptr, out_phys);
    s6k_plan_free(logical);
    return st;
}

static s6k_status build_dx12_physical_plan_for_encode_rgba8(
    const s6k_dx12_context*           ctx,
    const s6k_dx12_encode_rgba8_desc* desc,
    uint32_t                          is_pair,
    DXGI_FORMAT                       dst_fmt0,
    DXGI_FORMAT                       dst_fmt1,
    const s6k_dx12_texture_target*    src0,
    const s6k_dx12_texture_target*    src1,
    const s6k_dx12_texture_target*    dst0,
    const s6k_dx12_texture_target*    dst1,
    s6k_physical_plan**               out_phys
) {
    if (!ctx || !desc || !out_phys) return S6K_ERR_INVALID_ARG;
    *out_phys = nullptr;
    if (desc->struct_size != sizeof(s6k_dx12_encode_rgba8_desc) &&
        desc->struct_size != S6K_DX12_ENCODE_RGBA8_DESC_SIZE_V70) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint8_t bc7_color_alpha_tex0 =
        (desc->struct_size == sizeof(s6k_dx12_encode_rgba8_desc) && desc->bc7_color_alpha_tex0 != 0u) ? 1u : 0u;

    s6k_encode_rgba8_desc ed{};
    ed.struct_size          = sizeof(s6k_encode_rgba8_desc);
    ed.width                = desc->width;
    ed.height               = desc->height;
    ed.is_pair              = is_pair ? 1u : 0u;
    ed.generate_mips        = desc->generate_mips ? 1u : 0u;
    ed.is_srgb0             = desc->is_srgb0 ? 1u : 0u;
    ed.is_srgb1             = desc->is_srgb1 ? 1u : 0u;
    ed.bc5_tex1             = desc->bc5_tex1 ? 1u : 0u;
    ed.enable_mode5_tex1    = desc->enable_mode5_tex1 ? 1u : 0u;
    ed.normal_weighted_tex1 = desc->normal_weighted_tex1 ? 1u : 0u;
    ed.uniform_weights      = desc->uniform_weights ? 1u : 0u;
    ed.bc7_color_alpha_tex0 = bc7_color_alpha_tex0;
    ed.dst_format0          = dxgi_to_plan_format(dst_fmt0);
    ed.dst_format1          = is_pair ? dxgi_to_plan_format(dst_fmt1) : S6K_TEX_FMT_NONE;
    if (ed.dst_format0 == S6K_TEX_FMT_NONE) return S6K_ERR_INVALID_ARG;
    if (is_pair && ed.dst_format1 == S6K_TEX_FMT_NONE) return S6K_ERR_INVALID_ARG;

    fill_planner_ext_target(src0, 0u, 1u, ed.src0);
    fill_planner_ext_target(dst0, 0u, 1u, ed.dst0);
    if (is_pair) {
        fill_planner_ext_target(src1, 0u, 1u, ed.src1);
        fill_planner_ext_target(dst1, 0u, 1u, ed.dst1);
    }

    s6k_plan* logical = nullptr;
    s6k_status st = s6k_plan_encode_rgba8(&ed, nullptr, &logical);
    if (st != S6K_OK) return st;

    const s6k_backend_caps caps = make_dx12_backend_caps(ctx);
    st = s6k_lower_physical_plan(logical, &caps, nullptr, out_phys);
    s6k_plan_free(logical);
    return st;
}

static s6k_status build_dx12_physical_plan_for_antirepeat(
    const s6k_dx12_context*         ctx,
    const s6k_dx12_antirepeat_desc* desc,
    const s6k_dx12_texture_target*  src0,
    const s6k_dx12_texture_target*  src1,
    const s6k_dx12_texture_target*  flow_tex,
    const s6k_dx12_texture_target*  dst0,
    const s6k_dx12_texture_target*  dst1,
    s6k_physical_plan**             out_phys
) {
    if (!ctx || !desc || !src0 || !src1 || !out_phys) return S6K_ERR_INVALID_ARG;
    *out_phys = nullptr;
    const size_t v711_ar_size = offsetof(s6k_dx12_antirepeat_desc, value_mask);
    if (desc->struct_size != sizeof(s6k_dx12_antirepeat_desc) && desc->struct_size != v711_ar_size) {
        return S6K_ERR_INVALID_ARG;
    }
    if (static_cast<uint32_t>(desc->rotate_mode) > static_cast<uint32_t>(S6K_DX12_AR_ROT_FLOW)) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint32_t value_mask = (desc->struct_size == sizeof(s6k_dx12_antirepeat_desc))
        ? desc->value_mask
        : 0u;
    if ((value_mask & ~S6K_DX12_AR_VAL_ALL) != 0u) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!is_finite_f32(desc->scale) || (!desc->has_seed_u32 && !is_finite_f32(desc->seed)) ||
        !is_finite_f32(desc->tile_offset[0]) || !is_finite_f32(desc->tile_offset[1]) ||
        !is_finite_f32_3(desc->mean_alb) || !is_finite_f32(desc->contrast_preserve) ||
        !is_finite_f32(desc->mean_rough) || !is_finite_f32(desc->wrap_period) ||
        !is_finite_f32(desc->height_sharpen) || !is_finite_f32(desc->uv_repeat) ||
        !is_finite_f32(desc->normal_range) || !is_finite_f32(desc->flow_strength) ||
        desc->normal_range < 0.0f) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_antirepeat_desc ad{};
    ad.struct_size        = sizeof(s6k_antirepeat_desc);
    ad.out_w              = (desc->out_w > 0u) ? desc->out_w : src0->width;
    ad.out_h              = (desc->out_h > 0u) ? desc->out_h : src0->height;
    ad.src_w              = src0->width;
    ad.src_h              = src0->height;
    ad.flow_w             = (flow_tex && flow_tex->resource) ? flow_tex->width  : 1u;
    ad.flow_h             = (flow_tex && flow_tex->resource) ? flow_tex->height : 1u;
    ad.rotate_mode        = to_planner_ar_rot(desc->rotate_mode);
    ad.scale              = desc->scale;
    ad.seed               = desc->seed;
    ad.tile_offset[0]     = desc->tile_offset[0];
    ad.tile_offset[1]     = desc->tile_offset[1];
    ad.mean_alb[0]        = desc->mean_alb[0];
    ad.mean_alb[1]        = desc->mean_alb[1];
    ad.mean_alb[2]        = desc->mean_alb[2];
    ad.contrast_preserve  = desc->contrast_preserve;
    ad.mean_rough         = desc->mean_rough;
    ad.wrap_period        = desc->wrap_period;
    ad.height_sharpen     = desc->height_sharpen;
    ad.uv_repeat          = desc->uv_repeat;
    ad.normal_range       = desc->normal_range;
    ad.flow_strength      = desc->flow_strength;
    ad.linear_albedo_mips = desc->linear_albedo_mips ? 1u : 0u;
    ad.has_flow_tex       = (flow_tex && flow_tex->resource) ? 1u : 0u;
    ad.src_format0        = dxgi_to_plan_format(src0->format);
    ad.src_format1        = dxgi_to_plan_format(src1->format);
    ad.seed_u32           = desc->seed_u32;
    ad.has_seed_u32       = desc->has_seed_u32 ? 1u : 0u;
    ad.seamless           = desc->seamless ? 1u : 0u;
    ad.value_mask         = static_cast<uint8_t>(value_mask);

    fill_planner_ext_target(src0, 0u, 1u, ad.src0);
    fill_planner_ext_target(src1, 0u, 1u, ad.src1);
    if (flow_tex && flow_tex->resource) {
        fill_planner_ext_target(flow_tex, 0u, 1u, ad.flow_tex);
    }
    fill_planner_ext_target(dst0, 0u, 1u, ad.dst0);
    fill_planner_ext_target(dst1, 0u, 1u, ad.dst1);

    s6k_plan* logical = nullptr;
    s6k_status st = s6k_plan_antirepeat(&ad, nullptr, &logical);
    if (st != S6K_OK) return st;

    const s6k_backend_caps caps = make_dx12_backend_caps(ctx);
    st = s6k_lower_physical_plan(logical, &caps, nullptr, out_phys);
    s6k_plan_free(logical);
    return st;
}

static s6k_status build_dx12_physical_plan_for_living_preview(
    const s6k_dx12_context*             ctx,
    const s6k_dx12_living_preview_desc* desc,
    const s6k_dx12_texture_target*      src0,
    const s6k_dx12_texture_target*      src1,
    const s6k_dx12_texture_target*      dst0,
    const s6k_dx12_texture_target*      dst1,
    s6k_physical_plan**                 out_phys
) {
    if (!ctx || !desc || !src0 || !src1 || !out_phys) return S6K_ERR_INVALID_ARG;
    *out_phys = nullptr;
    if (desc->struct_size != sizeof(s6k_dx12_living_preview_desc)) return S6K_ERR_INVALID_ARG;
    if (!is_finite_f32(desc->wetness) || !is_finite_f32(desc->patina) || !is_finite_f32(desc->wear) ||
        !is_finite_f32(desc->rough_bias) || !is_finite_f32(desc->coat_depth) ||
        !is_finite_f32_3(desc->coat_kc) || !is_finite_f32_3(desc->coat_sc)) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_living_preview_desc ld{};
    ld.struct_size = sizeof(s6k_living_preview_desc);
    ld.width       = src0->width;
    ld.height      = src0->height;
    ld.wetness     = desc->wetness;
    ld.patina      = desc->patina;
    ld.wear        = desc->wear;
    ld.rough_bias  = desc->rough_bias;
    ld.coat_kc[0]  = desc->coat_kc[0];
    ld.coat_kc[1]  = desc->coat_kc[1];
    ld.coat_kc[2]  = desc->coat_kc[2];
    ld.coat_depth  = desc->coat_depth;
    ld.coat_sc[0]  = desc->coat_sc[0];
    ld.coat_sc[1]  = desc->coat_sc[1];
    ld.coat_sc[2]  = desc->coat_sc[2];
    ld.src_format0 = dxgi_to_plan_format(src0->format);
    ld.src_format1 = dxgi_to_plan_format(src1->format);

    fill_planner_ext_target(src0, 0u, 1u, ld.src0);
    fill_planner_ext_target(src1, 0u, 1u, ld.src1);
    fill_planner_ext_target(dst0, 0u, 1u, ld.dst0);
    fill_planner_ext_target(dst1, 0u, 1u, ld.dst1);

    s6k_plan* logical = nullptr;
    s6k_status st = s6k_plan_living_preview(&ld, nullptr, &logical);
    if (st != S6K_OK) return st;

    const s6k_backend_caps caps = make_dx12_backend_caps(ctx);
    st = s6k_lower_physical_plan(logical, &caps, nullptr, out_phys);
    s6k_plan_free(logical);
    return st;
}

static s6k_status standalone_execute_physical_plan(
    s6k_dx12_context*             ctx,
    s6k_dx12_frame_scratch*       scratch,
    const s6k_physical_plan*      phys,
    const s6k_dx12_plan_bindings* bindings
) {
    if (!ctx || !scratch || !phys || !bindings) return S6K_ERR_INVALID_ARG;
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;

    ID3D12DescriptorHeap* heap = nullptr;
    s6k_status st = scratch_ensure_standalone_heap(
        scratch, scratch->descriptors_used + phys->required_dx12_descriptor_slots + 64u, &heap
    );
    if (st != S6K_OK) return st;

    {
        std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
        ID3D12GraphicsCommandList* cmd = nullptr;
        st = standalone_begin_cmd(ctx, &cmd);
        if (st == S6K_OK) {
            ID3D12DescriptorHeap* heaps[1] = { heap };
            cmd->SetDescriptorHeaps(1u, heaps);

            s6k_dx12_descriptor_slice slice{};
            slice.srv_uav_heap = heap;
            slice.base_slot    = 0u;
            slice.slot_count   = scratch->standalone_heap_capacity;

            st = s6k_dx12_record_physical_plan(ctx, scratch, cmd, &slice, phys, bindings);
            if (st == S6K_OK) {
                st = standalone_end_and_wait(ctx);
            } else {
                (void)cmd->Close();
            }
        }
    }
    if (st == S6K_OK) {
        (void)s6k_dx12_frame_scratch_reset(scratch);
    }
    return st;
}

static s6k_status build_dx12_physical_plan_for_surface_edit(
    const s6k_dx12_context*           ctx,
    const s6k_dx12_texture_target*    tex0,
    const s6k_dx12_texture_target*    tex1,
    const s6k_dx12_surface_edit_desc* edit_desc,
    s6k_physical_plan**               out_phys
) {
    if (!ctx || !tex0 || !tex1 || !edit_desc || !out_phys) return S6K_ERR_INVALID_ARG;
    *out_phys = nullptr;
    if (edit_desc->struct_size != sizeof(s6k_dx12_surface_edit_desc)) return S6K_ERR_INVALID_ARG;
    if (!edit_desc->segments || edit_desc->segment_count == 0u) return S6K_ERR_INVALID_ARG;
    if (tex0->width == 0u || tex0->height == 0u || tex0->width != tex1->width || tex0->height != tex1->height) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!is_finite_f32(edit_desc->radius) || !is_finite_f32(edit_desc->height_delta) ||
        !is_finite_f32(edit_desc->wetness) || !is_finite_f32(edit_desc->patina) ||
        !is_finite_f32(edit_desc->wear) || !is_finite_f32(edit_desc->rim_strength) ||
        !is_finite_f32(edit_desc->normal_strength) || !is_finite_f32(edit_desc->coat_depth) ||
        !is_finite_f32(edit_desc->rough_bias) || !is_finite_f32(edit_desc->normal_range) ||
        !is_finite_f32_3(edit_desc->coat_kc) || !is_finite_f32_3(edit_desc->coat_sc) ||
        edit_desc->radius <= 0.0f || edit_desc->normal_range < 0.0f) {
        return S6K_ERR_INVALID_ARG;
    }

    std::vector<s6k_spot_segment> segs(edit_desc->segment_count);
    for (uint32_t i = 0u; i < edit_desc->segment_count; ++i) {
        if (!is_finite_f32(edit_desc->segments[i].x0) || !is_finite_f32(edit_desc->segments[i].y0) ||
            !is_finite_f32(edit_desc->segments[i].x1) || !is_finite_f32(edit_desc->segments[i].y1)) {
            return S6K_ERR_INVALID_ARG;
        }
        segs[i].ax = edit_desc->segments[i].x0;
        segs[i].ay = edit_desc->segments[i].y0;
        segs[i].bx = edit_desc->segments[i].x1;
        segs[i].by = edit_desc->segments[i].y1;
    }

    s6k_surface_edit_desc sd{};
    sd.struct_size     = sizeof(s6k_surface_edit_desc);
    sd.tex_w           = tex0->width;
    sd.tex_h           = tex0->height;
    sd.mip_levels      = tex0->mip_levels;
    sd.format0         = dxgi_to_plan_format(tex0->format);
    sd.format1         = dxgi_to_plan_format(tex1->format);
    sd.segment_count   = edit_desc->segment_count;
    sd.segments        = segs.data();
    sd.force_multi     = (edit_desc->segment_count > 1u) ? 1u : 0u;
    sd.is_capsule      = 1u;
    sd.wrap            = edit_desc->wrap ? 1u : 0u;
    sd.update_mips     = (tex0->mip_levels > 1u) ? 1u : 0u;
    sd.radius          = edit_desc->radius;
    sd.height_delta    = edit_desc->height_delta;
    sd.wetness         = edit_desc->wetness;
    sd.patina          = edit_desc->patina;
    sd.wear            = edit_desc->wear;
    sd.rim_strength    = edit_desc->rim_strength;
    sd.normal_strength = edit_desc->normal_strength;
    sd.coat_kc[0]      = edit_desc->coat_kc[0];
    sd.coat_kc[1]      = edit_desc->coat_kc[1];
    sd.coat_kc[2]      = edit_desc->coat_kc[2];
    sd.coat_depth      = edit_desc->coat_depth;
    sd.coat_sc[0]      = edit_desc->coat_sc[0];
    sd.coat_sc[1]      = edit_desc->coat_sc[1];
    sd.coat_sc[2]      = edit_desc->coat_sc[2];
    sd.rough_bias      = edit_desc->rough_bias;
    sd.normal_range       = (edit_desc->normal_range > 0.0f) ? edit_desc->normal_range : 1.0f;
    sd.linear_albedo_mips = edit_desc->linear_albedo_mips ? 1u : 0u;

    sd.target0.resource_key   = reinterpret_cast<uint64_t>(tex0->resource);
    sd.target0.layer          = tex0->target_layer;
    sd.target0.array_layers   = tex0->array_size;
    sd.target0.mip_levels     = tex0->mip_levels;
    sd.target0.initial_access = dx12_state_to_access(tex0->initial_state);

    sd.target1.resource_key   = reinterpret_cast<uint64_t>(tex1->resource);
    sd.target1.layer          = tex1->target_layer;
    sd.target1.array_layers   = tex1->array_size;
    sd.target1.mip_levels     = tex1->mip_levels;
    sd.target1.initial_access = dx12_state_to_access(tex1->initial_state);

    s6k_plan* logical = nullptr;
    s6k_status st = s6k_plan_surface_edit(&sd, nullptr, &logical);
    if (st != S6K_OK) return st;

    const s6k_backend_caps caps = make_dx12_backend_caps(ctx);
    st = s6k_lower_physical_plan(logical, &caps, nullptr, out_phys);
    s6k_plan_free(logical);
    return st;
}

// =========================================================================
// Helper: Compute Upload Size Required for a Plan Resource
// =========================================================================
static uint64_t compute_upload_bytes_for_resource(
    const s6k_plan_resource_t& res,
    const s6k_preset*          preset,
    const s6k_physical_plan*   plan
) noexcept {
    switch (res.upload_source) {
        case S6K_UPLOAD_NONE:
            return 0u;
        case S6K_UPLOAD_PRESET_NTC_MLP:
            return preset && preset->has_ntcb ? align_up(static_cast<uint64_t>(preset->ntcb.u_ntc_count) * 4u, 256u) : 0u;
        case S6K_UPLOAD_PRESET_NTC_PBR_HEADER:
            return preset && preset->has_ntcb ? align_up(static_cast<uint64_t>(preset->ntcb.pbr_weights_count) * 4u, 256u) : 0u;
        case S6K_UPLOAD_PRESET_NCA_WEIGHTS:
            return preset && preset->has_ncap ? align_up(static_cast<uint64_t>(preset->ncap.gpu_weights_count) * 4u, 256u) : 0u;
        case S6K_UPLOAD_PRESET_NTC_G0:
            if (preset && preset->has_ntcb) {
                const uint64_t row_pitch = align_up(static_cast<uint64_t>(preset->ntcb.w0) * 4u, kRowPitchAlign);
                const uint64_t slice_bytes = align_up(row_pitch * preset->ntcb.h0, kTexOffsetAlign);
                return slice_bytes * 4u + kTexOffsetAlign;
            }
            return 0u;
        case S6K_UPLOAD_PRESET_NTC_G1:
            if (preset && preset->has_ntcb) {
                const uint64_t row_pitch = align_up(static_cast<uint64_t>(preset->ntcb.w1) * 4u, kRowPitchAlign);
                const uint64_t slice_bytes = align_up(row_pitch * preset->ntcb.h1, kTexOffsetAlign);
                return slice_bytes * 2u + kTexOffsetAlign;
            }
            return 0u;
        case S6K_UPLOAD_PLAN_SPOT_SEGMENTS:
            return plan && plan->spot_segment_count > 0u
                ? align_up(static_cast<uint64_t>(plan->spot_segment_count) * 16u, 256u)
                : 0u;
        case S6K_UPLOAD_ZERO_1X1_RGBA8:
        case S6K_UPLOAD_NEUTRAL_FLOW_1X1:
            return kTexOffsetAlign * 2u;
        case S6K_UPLOAD_ZERO_1X1_RGBA16F_ARRAY4:
            return kTexOffsetAlign * 5u;
        default:
            return 0u;
    }
}

// =========================================================================
// Helper: Resolve External Slot Target from s6k_dx12_plan_bindings
// =========================================================================
static const s6k_dx12_texture_target* resolve_external_target(
    const s6k_dx12_plan_bindings* bindings,
    uint8_t                       ext_slot
) noexcept {
    if (!bindings) return nullptr;
    if (ext_slot <= S6K_EXT_SLOT_OUT7) {
        return &bindings->outputs[ext_slot];
    }
    if (ext_slot >= S6K_EXT_SLOT_IN0 && ext_slot <= S6K_EXT_SLOT_IN3) {
        return &bindings->inputs[ext_slot - S6K_EXT_SLOT_IN0];
    }
    return nullptr;
}

// =========================================================================
// Per-Execution State Tracker for Both Internal & External Resources
// =========================================================================
struct ResolvedPlanResource {
    bool                           is_external   = false;
    TrackedResource*               internal_res  = nullptr;
    const s6k_dx12_texture_target* ext_target    = nullptr;
    TrackedResource*               proxy_2d      = nullptr; // 1-slice proxy when ArraySize > 1 bound as Texture2D/RWTexture2D
    std::vector<uint8_t>           proxy_valid;             // Per-mip validity bit for proxy_2d
    uint32_t                       proxy_layer   = 0u;      // Layer cached in proxy_2d
    ID3D12Resource*                d3d_res       = nullptr;
    DXGI_FORMAT                    concrete_fmt  = DXGI_FORMAT_UNKNOWN;
    uint64_t                       buf_size      = 0u;
    uint32_t                       width         = 0u;
    uint32_t                       height        = 0u;
    uint32_t                       mip_levels    = 1u;
    uint32_t                       array_size    = 1u;
};

struct ExternalSubresKey {
    uintptr_t res_ptr;
    uint32_t  subres;
    bool operator==(const ExternalSubresKey& o) const noexcept {
        return res_ptr == o.res_ptr && subres == o.subres;
    }
};

struct ExternalSubresKeyHash {
    size_t operator()(const ExternalSubresKey& k) const noexcept {
        return std::hash<uintptr_t>{}(k.res_ptr) ^ (std::hash<uint32_t>{}(k.subres) * 0x9e3779b9u);
    }
};

struct ExternalSubresState {
    ID3D12Resource*       res;
    uint32_t              subres;
    D3D12_RESOURCE_STATES current_state;
    D3D12_RESOURCE_STATES final_state;
};

class PlanStateTracker {
public:
    void transition_res(
        BarrierBatch&             batch,
        ResolvedPlanResource&     r,
        uint32_t                  subres,
        D3D12_RESOURCE_STATES     target_state
    ) {
        if (!r.is_external) {
            if (r.internal_res) {
                batch.transition(*r.internal_res, subres, target_state);
            }
            return;
        }
        const ExternalSubresKey key{ reinterpret_cast<uintptr_t>(r.d3d_res), subres };
        auto it = ext_states_.find(key);
        if (it == ext_states_.end()) {
            const D3D12_RESOURCE_STATES init_st  = r.ext_target ? r.ext_target->initial_state : D3D12_RESOURCE_STATE_COMMON;
            const D3D12_RESOURCE_STATES final_st = r.ext_target ? r.ext_target->final_state   : D3D12_RESOURCE_STATE_COMMON;
            auto [ins, _] = ext_states_.emplace(key, ExternalSubresState{ r.d3d_res, subres, init_st, final_st });
            it = ins;
        }
        batch.transition_raw(r.d3d_res, subres, it->second.current_state, target_state);
        it->second.current_state = target_state;
    }

    void uav_res(BarrierBatch& batch, ResolvedPlanResource& r) {
        if (r.d3d_res) {
            batch.uav(r.d3d_res);
        }
    }

    void finalize_external_states(BarrierBatch& batch) {
        for (auto& kv : ext_states_) {
            ExternalSubresState& es = kv.second;
            if (es.current_state != es.final_state) {
                batch.transition_raw(es.res, es.subres, es.current_state, es.final_state);
                es.current_state = es.final_state;
            }
        }
    }

private:
    std::unordered_map<ExternalSubresKey, ExternalSubresState, ExternalSubresKeyHash> ext_states_;
};

// =========================================================================
// Helper: Sync 1-Slice 2D Proxy <-> Multi-Layer Texture2DArray Subresource
// =========================================================================
static void sync_proxy_from_array(
    ID3D12GraphicsCommandList* cmd,
    BarrierBatch&              batch,
    PlanStateTracker&          tracker,
    ResolvedPlanResource&      r,
    uint32_t                   mip,
    uint32_t                   layer
) {
    if (!r.proxy_2d || mip >= r.mip_levels) return;
    if (r.proxy_valid.size() != r.mip_levels) {
        r.proxy_valid.assign(r.mip_levels, 0u);
    }
    if (r.proxy_layer == layer && r.proxy_valid[mip]) {
        return;
    }
    if (r.proxy_layer != layer) {
        std::fill(r.proxy_valid.begin(), r.proxy_valid.end(), static_cast<uint8_t>(0u));
        r.proxy_layer = layer;
    }

    const uint32_t src_sub = calc_subresource(mip, layer, r.mip_levels);
    const uint32_t dst_sub = calc_subresource(mip, 0u, r.mip_levels);

    tracker.transition_res(batch, r, src_sub, D3D12_RESOURCE_STATE_COPY_SOURCE);
    batch.transition(*r.proxy_2d, dst_sub, D3D12_RESOURCE_STATE_COPY_DEST);
    batch.flush(cmd);

    D3D12_TEXTURE_COPY_LOCATION src_loc{};
    src_loc.pResource        = r.d3d_res;
    src_loc.Type             = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    src_loc.SubresourceIndex = src_sub;

    D3D12_TEXTURE_COPY_LOCATION dst_loc{};
    dst_loc.pResource        = r.proxy_2d->get();
    dst_loc.Type             = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    dst_loc.SubresourceIndex = dst_sub;

    cmd->CopyTextureRegion(&dst_loc, 0u, 0u, 0u, &src_loc, nullptr);
    r.proxy_valid[mip] = 1u;
}

static void sync_proxy_to_array(
    ID3D12GraphicsCommandList* cmd,
    BarrierBatch&              batch,
    PlanStateTracker&          tracker,
    ResolvedPlanResource&      r,
    uint32_t                   mip,
    uint32_t                   layer
) {
    if (!r.proxy_2d || mip >= r.mip_levels) return;
    if (r.proxy_valid.size() != r.mip_levels) {
        r.proxy_valid.assign(r.mip_levels, static_cast<uint8_t>(0u));
    }
    const uint32_t src_sub = calc_subresource(mip, 0u, r.mip_levels);
    const uint32_t dst_sub = calc_subresource(mip, layer, r.mip_levels);

    batch.transition(*r.proxy_2d, src_sub, D3D12_RESOURCE_STATE_COPY_SOURCE);
    tracker.transition_res(batch, r, dst_sub, D3D12_RESOURCE_STATE_COPY_DEST);
    batch.flush(cmd);

    D3D12_TEXTURE_COPY_LOCATION src_loc{};
    src_loc.pResource        = r.proxy_2d->get();
    src_loc.Type             = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    src_loc.SubresourceIndex = src_sub;

    D3D12_TEXTURE_COPY_LOCATION dst_loc{};
    dst_loc.pResource        = r.d3d_res;
    dst_loc.Type             = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    dst_loc.SubresourceIndex = dst_sub;

    cmd->CopyTextureRegion(&dst_loc, 0u, 0u, 0u, &src_loc, nullptr);
    r.proxy_layer      = layer;
    r.proxy_valid[mip] = 1u;
}

static void invalidate_proxy_mip_all(
    std::vector<ResolvedPlanResource>& resolved,
    ID3D12Resource*                    res,
    uint32_t                           mip,
    uint32_t                           layer
) noexcept {
    for (ResolvedPlanResource& r : resolved) {
        if (r.d3d_res == res && r.proxy_2d && r.proxy_layer == layer && mip < r.proxy_valid.size()) {
            r.proxy_valid[mip] = 0u;
        }
    }
}

// =========================================================================
// Helper: Upload Static / Preset Data into Internal Plan Resource
// =========================================================================
static void record_resource_upload(
    s6k_dx12_context*          ctx,
    s6k_dx12_frame_scratch*    scratch,
    ID3D12GraphicsCommandList* cmd,
    BarrierBatch&              batch,
    const s6k_plan_resource_t& pr,
    ResolvedPlanResource&      rr,
    const s6k_preset*          preset,
    const s6k_physical_plan*   plan
) {
    if (pr.upload_source == S6K_UPLOAD_NONE || !rr.internal_res) return;

    auto upload_buf = [&](const void* data, uint64_t bytes) {
        if (!data || bytes == 0u) return;
        uint64_t off = 0u;
        uint8_t* ptr = nullptr;
        if (scratch_alloc_upload(scratch, bytes, 256u, &off, &ptr, nullptr) != S6K_OK) return;
        std::memcpy(ptr, data, static_cast<size_t>(bytes));
        batch.transition(*rr.internal_res, 0u, D3D12_RESOURCE_STATE_COPY_DEST);
        batch.flush(cmd);
        cmd->CopyBufferRegion(rr.internal_res->get(), 0u, scratch->upload_arena.get(), off, bytes);
    };

    auto upload_tex_slices = [&](const uint8_t* tight_slices, uint32_t w, uint32_t h, uint32_t bpp, uint32_t slices) {
        if (!tight_slices || w == 0u || h == 0u || slices == 0u) return;
        const uint32_t tight_row = w * bpp;
        const uint32_t row_pitch = align_up_u32(tight_row, static_cast<uint32_t>(kRowPitchAlign));
        const uint64_t slice_buf_bytes = static_cast<uint64_t>(row_pitch) * static_cast<uint64_t>(h);
        const uint64_t tight_slice_bytes = static_cast<uint64_t>(tight_row) * static_cast<uint64_t>(h);

        for (uint32_t s = 0u; s < slices; ++s) {
            uint64_t off = 0u;
            uint8_t* ptr = nullptr;
            if (scratch_alloc_upload(scratch, slice_buf_bytes, kTexOffsetAlign, &off, &ptr, nullptr) != S6K_OK) return;
            const uint8_t* src_slice = tight_slices + static_cast<size_t>(s) * static_cast<size_t>(tight_slice_bytes);
            for (uint32_t y = 0u; y < h; ++y) {
                std::memcpy(ptr + static_cast<size_t>(y) * row_pitch, src_slice + static_cast<size_t>(y) * tight_row, tight_row);
                if (row_pitch > tight_row) {
                    std::memset(ptr + static_cast<size_t>(y) * row_pitch + tight_row, 0, row_pitch - tight_row);
                }
            }
            const uint32_t sub = calc_subresource(0u, s, rr.mip_levels);
            batch.transition(*rr.internal_res, sub, D3D12_RESOURCE_STATE_COPY_DEST);
            batch.flush(cmd);
            (void)record_verified_copy_buf_to_tex(
                ctx->device.get(), cmd,
                scratch->upload_arena.get(), scratch->upload_capacity, off, row_pitch,
                rr.internal_res->get(), rr.concrete_fmt,
                0u, s, rr.mip_levels, 0u, 0u, w, h
            );
        }
    };

    switch (pr.upload_source) {
        case S6K_UPLOAD_PRESET_NTC_MLP:
            if (preset && preset->has_ntcb) {
                upload_buf(preset->ntcb.u_ntc_f32, static_cast<uint64_t>(preset->ntcb.u_ntc_count) * 4u);
            }
            break;
        case S6K_UPLOAD_PRESET_NTC_PBR_HEADER:
            if (preset && preset->has_ntcb) {
                upload_buf(preset->ntcb.pbr_weights_f32, static_cast<uint64_t>(preset->ntcb.pbr_weights_count) * 4u);
            }
            break;
        case S6K_UPLOAD_PRESET_NCA_WEIGHTS:
            if (preset && preset->has_ncap) {
                upload_buf(preset->ncap.gpu_weights_f32, static_cast<uint64_t>(preset->ncap.gpu_weights_count) * 4u);
            }
            break;
        case S6K_UPLOAD_PRESET_NTC_G0:
            if (preset && preset->has_ntcb) {
                upload_tex_slices(preset->ntcb.g0_rgba, preset->ntcb.w0, preset->ntcb.h0, 4u, 4u);
            }
            break;
        case S6K_UPLOAD_PRESET_NTC_G1:
            if (preset && preset->has_ntcb) {
                upload_tex_slices(preset->ntcb.g1_rgba, preset->ntcb.w1, preset->ntcb.h1, 4u, 2u);
            }
            break;
        case S6K_UPLOAD_PLAN_SPOT_SEGMENTS:
            if (plan && plan->spot_segments_f32 && plan->spot_segment_count > 0u) {
                upload_buf(plan->spot_segments_f32, static_cast<uint64_t>(plan->spot_segment_count) * 16u);
            }
            break;
        case S6K_UPLOAD_ZERO_1X1_RGBA8: {
            const uint8_t zero4[4] = { 0u, 0u, 0u, 0u };
            upload_tex_slices(zero4, 1u, 1u, 4u, 1u);
            break;
        }
        case S6K_UPLOAD_ZERO_1X1_RGBA16F_ARRAY4: {
            const uint8_t zero32[32] = {};
            upload_tex_slices(zero32, 1u, 1u, 8u, 4u);
            break;
        }
        case S6K_UPLOAD_NEUTRAL_FLOW_1X1: {
            const uint8_t flow4[4] = { 255u, 128u, 0u, 255u };
            upload_tex_slices(flow4, 1u, 1u, 4u, 1u);
            break;
        }
        case S6K_UPLOAD_NONE:
        default:
            break;
    }
}

// =========================================================================
// Helper: Write Default Dummy Descriptor for Any Unbound Slot in Kernel ABI
// =========================================================================
static void write_dummy_for_binding(
    s6k_dx12_context*            ctx,
    D3D12_CPU_DESCRIPTOR_HANDLE  dst,
    s6k_kernel_id_t              kernel_id,
    const s6k_dx12_binding_abi_t& ba
) {
    const uint32_t stride = hlsl_buffer_stride_bytes(kernel_id, ba.reg_class, ba.reg_index);
    switch (static_cast<s6k_resource_kind_t>(ba.resource_kind)) {
        case S6K_RES_TEX2D:
            write_srv_tex2d(ctx->device.get(), dst, ctx->dummy_tex2d_rgba8.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 1u);
            break;
        case S6K_RES_TEX2D_ARRAY:
            write_srv_tex2d_array(ctx->device.get(), dst, ctx->dummy_tex2d_array_rgba16f.get(), DXGI_FORMAT_R16G16B16A16_FLOAT, 0u, 4u, 0u);
            break;
        case S6K_RES_RW_TEX2D:
            write_uav_tex2d(ctx->device.get(), dst, ctx->dummy_uav_tex2d_rgba8.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u);
            break;
        case S6K_RES_SRV_BUFFER:
            write_srv_buffer(ctx->device.get(), dst, ctx->dummy_srv_buf_16.get(), 0u, 256u, stride);
            break;
        case S6K_RES_UAV_BUFFER: {
            ID3D12Resource* db = (stride == 4u) ? ctx->dummy_uav_buf_4.get() : ctx->dummy_uav_buf_16.get();
            write_uav_buffer(ctx->device.get(), dst, db, 0u, 256u, stride);
            break;
        }
        default:
            break;
    }
}

// =========================================================================
// Helper: Read Back a Small DEFAULT Buffer Synchronously (Standalone Only)
// =========================================================================
static s6k_status standalone_readback_buffer(
    s6k_dx12_context* ctx,
    TrackedResource&  src_buf,
    uint64_t          src_offset,
    uint64_t          byte_size,
    void*             out_dst
) {
    if (!ctx || !src_buf || !out_dst || byte_size == 0u) return S6K_ERR_INVALID_ARG;

    TrackedResource rb;
    s6k_status st = create_buffer_resource(
        ctx, D3D12_HEAP_TYPE_READBACK, align_up(byte_size, 256u),
        D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST,
        VramBucket::Transient, L"s6k_tmp_buf_readback", rb
    );
    if (st != S6K_OK) return st;

    std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
    ID3D12GraphicsCommandList* cmd = nullptr;
    st = standalone_begin_cmd(ctx, &cmd);
    if (st != S6K_OK) return st;

    BarrierBatch bb;
    const D3D12_RESOURCE_STATES prev = src_buf.state_of(0u);
    bb.transition(src_buf, 0u, D3D12_RESOURCE_STATE_COPY_SOURCE);
    bb.flush(cmd);
    cmd->CopyBufferRegion(rb.get(), 0u, src_buf.get(), src_offset, byte_size);
    bb.transition(src_buf, 0u, prev);
    bb.flush(cmd);

    st = standalone_end_and_wait(ctx);
    if (st != S6K_OK) return st;

    void* mapped = nullptr;
    D3D12_RANGE rr{ 0u, static_cast<SIZE_T>(byte_size) };
    const HRESULT hr = rb.get()->Map(0u, &rr, &mapped);
    if (FAILED(hr) || !mapped) return hresult_to_status(hr);
    std::memcpy(out_dst, mapped, static_cast<size_t>(byte_size));
    D3D12_RANGE wr{ 0u, 0u };
    rb.get()->Unmap(0u, &wr);
    return S6K_OK;
}

} // namespace s6k::dx12

// =========================================================================
// Public C11 API: Bake Options, Preflight, Recording, Materials, Readback
// =========================================================================
extern "C" {

S6K_API void s6k_dx12_bake_options_default(s6k_dx12_bake_options* out_opts) {
    if (!out_opts) return;
    std::memset(out_opts, 0, sizeof(*out_opts));
    out_opts->struct_size        = sizeof(s6k_dx12_bake_options);
    out_opts->size               = 1024u;
    out_opts->output_profile     = S6K_DX12_PROFILE_PBR_2TEX;
    out_opts->compression        = S6K_DX12_COMPRESSION_AUTO;
    out_opts->scalar_scale       = 1.0f;
    out_opts->detail_alpha       = S6K_DX12_DETAIL_ALPHA_HEIGHT;
    out_opts->normal_precision   = S6K_DX12_NORMAL_8BIT;
    out_opts->normal_range       = 1.0f;
    out_opts->linear_albedo_mips = 0u;
    out_opts->generate_mips      = 1u;
    out_opts->target_layer       = 0u;
    out_opts->array_layers       = 1u;
    out_opts->border_clamp       = -1;
    out_opts->use_mode_q         = 0u;
    out_opts->bake_gltf_pbr      = 0u;
    out_opts->alpha_cutoff       = 0.0f;
    out_opts->tile_size          = 0u;
}

S6K_API void s6k_dx12_antirepeat_desc_default(s6k_dx12_antirepeat_desc* out_desc) {
    if (!out_desc) return;
    std::memset(out_desc, 0, sizeof(*out_desc));
    out_desc->struct_size       = sizeof(s6k_dx12_antirepeat_desc);
    out_desc->rotate_mode       = S6K_DX12_AR_ROT_NONE;
    out_desc->scale             = 4.0f;
    out_desc->contrast_preserve = 0.85f;
    out_desc->mean_rough        = 0.65f;
    out_desc->height_sharpen    = 0.85f;
    out_desc->uv_repeat         = 1.0f;
    out_desc->normal_range      = 1.0f;
    out_desc->flow_strength     = 1.0f;
    out_desc->value_mask        = S6K_DX12_AR_VAL_FLOW_STRENGTH
                                | S6K_DX12_AR_VAL_CONTRAST_PRESERVE
                                | S6K_DX12_AR_VAL_HEIGHT_SHARPEN
                                | S6K_DX12_AR_VAL_MEAN_ROUGH;
}

S6K_API s6k_status s6k_dx12_required_descriptor_slots(
    const s6k_dx12_context*      ctx,
    const s6k_preset*            preset,
    const s6k_dx12_bake_options* opts,
    uint32_t*                    out_slots
) {
    using namespace s6k::dx12;
    if (!ctx || !preset || !opts || !out_slots) return S6K_ERR_INVALID_ARG;
    *out_slots = 0u;

    s6k_physical_plan* phys = nullptr;
    const s6k_status st = build_dx12_physical_plan_for_bake(ctx, preset, opts, nullptr, &phys);
    if (st != S6K_OK) return st;

    *out_slots = phys->required_dx12_descriptor_slots;
    s6k_physical_plan_free(phys);
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_required_surface_edit_slots(
    const s6k_dx12_context*           ctx,
    const s6k_dx12_texture_target*    tex0,
    const s6k_dx12_texture_target*    tex1,
    const s6k_dx12_surface_edit_desc* edit_desc,
    uint32_t*                         out_slots
) {
    using namespace s6k::dx12;
    if (!ctx || !tex0 || !tex1 || !edit_desc || !out_slots) return S6K_ERR_INVALID_ARG;
    *out_slots = 0u;

    s6k_physical_plan* phys = nullptr;
    const s6k_status st = build_dx12_physical_plan_for_surface_edit(ctx, tex0, tex1, edit_desc, &phys);
    if (st != S6K_OK) return st;

    *out_slots = phys->required_dx12_descriptor_slots;
    s6k_physical_plan_free(phys);
    return S6K_OK;
}

// =========================================================================
// Core Atomic Stage-B Physical Plan Executor (ZERO SetDescriptorHeaps / WaitForGpu!)
// =========================================================================
S6K_API s6k_status s6k_dx12_record_physical_plan(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const struct s6k_physical_plan*  plan,
    const s6k_dx12_plan_bindings*    bindings
) {
    using namespace s6k::dx12;

    // ---------------------------------------------------------------------
    // PHASE 1: STRICT PREFLIGHT (ZERO mutations to cmd, heap, or cursors!)
    // ---------------------------------------------------------------------
    if (!ctx || !scratch || !cmd || !heap_slice || !plan || !bindings) {
        return S6K_ERR_INVALID_ARG;
    }
    if (scratch->ctx != ctx) return S6K_ERR_INVALID_ARG;
    if (bindings->struct_size != sizeof(s6k_dx12_plan_bindings)) return S6K_ERR_INVALID_ARG;
    if (plan->backend_kind != S6K_BACKEND_DX12) return S6K_ERR_INVALID_ARG;
    if (!heap_slice->srv_uav_heap) return S6K_ERR_INVALID_ARG;

    // Validate caller-supplied descriptor heap slice
    const D3D12_DESCRIPTOR_HEAP_DESC hd = heap_slice->srv_uav_heap->GetDesc();
    if (hd.Type != D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV ||
        (hd.Flags & D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE) == 0) {
        return S6K_ERR_INVALID_ARG;
    }
    if (heap_slice->base_slot > hd.NumDescriptors ||
        heap_slice->slot_count > hd.NumDescriptors - heap_slice->base_slot) {
        return S6K_ERR_INVALID_ARG;
    }

    // Compute exact descriptor slot requirement & validate every dispatch op
    uint32_t computed_slots = 0u;
    for (uint32_t i = 0u; i < plan->op_count; ++i) {
        const s6k_plan_op_t& op = plan->ops[i];
        if (op.kind == S6K_OP_DISPATCH) {
            const uint32_t kid = static_cast<uint32_t>(op.u.dispatch.kernel_id);
            if (kid >= S6K_PHASE1_KERNEL_COUNT) return S6K_ERR_INVALID_ARG;
            const s6k_kernel_abi_t& abi = S6K_KERNEL_ABI[kid];
            const s6k_sampler_mode_t eff_smp = abi.has_sampler ? op.u.dispatch.sampler_mode : S6K_SAMPLER_NONE;
            const int32_t pso_idx = s6k_dx12_find_pso_index(op.u.dispatch.kernel_id, eff_smp);
            if (pso_idx < 0 || pso_idx >= static_cast<int32_t>(S6K_DX12_PSO_COUNT)) {
                return S6K_ERR_INVALID_ARG;
            }
            const uint32_t end_slot = op.u.dispatch.dx12_descriptor_offset + abi.dx12_table_descriptor_count;
            if (end_slot > computed_slots) computed_slots = end_slot;
        }
    }
    const uint32_t required_slots = std::max<uint32_t>(plan->required_dx12_descriptor_slots, computed_slots);

    // CHECK DESCRIPTOR BUDGET FIRST (before ANY scratch allocation or state mutation!)
    if (required_slots > heap_slice->slot_count ||
        scratch->descriptors_used > heap_slice->slot_count - required_slots) {
        return S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED;
    }

    // Validate all external targets & compute upload size needed
    std::vector<ResolvedPlanResource> resolved(plan->resource_count);
    std::vector<uint8_t> needs_2d_proxy(plan->resource_count, 0u);
    std::vector<uint8_t> proxy_needs_uav(plan->resource_count, 0u);

    uint64_t total_upload_bytes = align_up(std::max<uint64_t>(plan->required_cbv_bytes, 256u), kCbvAlign) + kCbvAlign;

    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        const s6k_plan_resource_t& pr = plan->resources[i];
        ResolvedPlanResource& rr = resolved[i];
        if (pr.is_external) {
            const s6k_dx12_texture_target* tgt = resolve_external_target(bindings, pr.external_slot);
            if (!tgt || !tgt->resource) {
                return S6K_ERR_INVALID_ARG;
            }
            // Enforce: NEVER sRGB on non-sRGB targets (such as detail-hybrid scalarTex!)
            if (!pr.is_srgb_output && is_srgb_format(tgt->format)) {
                return S6K_ERR_INVALID_ARG;
            }
            if (pr.format == S6K_TEX_FMT_BC5_RG_UNORM &&
                concrete_copy_format(tgt->format) != DXGI_FORMAT_BC5_UNORM) {
                return S6K_ERR_INVALID_ARG;
            }
            if ((pr.format == S6K_TEX_FMT_BC7_RGBA_UNORM || pr.format == S6K_TEX_FMT_BC7_RGBA_SRGB) &&
                concrete_copy_format(tgt->format) != DXGI_FORMAT_BC7_UNORM) {
                return S6K_ERR_INVALID_ARG;
            }
            const D3D12_RESOURCE_DESC rd = tgt->resource->GetDesc();
            if (rd.Dimension != D3D12_RESOURCE_DIMENSION_TEXTURE2D) {
                return S6K_ERR_INVALID_ARG;
            }
            const uint32_t tgt_mips   = (tgt->mip_levels > 0u) ? tgt->mip_levels : static_cast<uint32_t>(rd.MipLevels);
            const uint32_t tgt_layers = (tgt->array_size > 0u) ? tgt->array_size : static_cast<uint32_t>(rd.DepthOrArraySize);
            if (tgt->target_layer >= tgt_layers || tgt_mips == 0u) {
                return S6K_ERR_INVALID_ARG;
            }
            if (is_bc_format(tgt->format) && !ctx->caps.supports_bc) {
                return S6K_ERR_FEATURE_NOT_ENABLED;
            }
            rr.is_external  = true;
            rr.ext_target   = tgt;
            rr.d3d_res      = tgt->resource;
            rr.concrete_fmt = concrete_copy_format(tgt->format);
            rr.width        = (tgt->width > 0u) ? tgt->width : static_cast<uint32_t>(rd.Width);
            rr.height       = (tgt->height > 0u) ? tgt->height : static_cast<uint32_t>(rd.Height);
            rr.mip_levels   = tgt_mips;
            rr.array_size   = tgt_layers;
        } else {
            // Check preset presence if resource requires preset upload
            if ((pr.upload_source == S6K_UPLOAD_PRESET_NTC_MLP ||
                 pr.upload_source == S6K_UPLOAD_PRESET_NTC_PBR_HEADER ||
                 pr.upload_source == S6K_UPLOAD_PRESET_NTC_G0 ||
                 pr.upload_source == S6K_UPLOAD_PRESET_NTC_G1) &&
                (!bindings->preset || !bindings->preset->has_ntcb)) {
                return S6K_ERR_INVALID_ARG;
            }
            if (pr.upload_source == S6K_UPLOAD_PRESET_NCA_WEIGHTS &&
                (!bindings->preset || !bindings->preset->has_ncap)) {
                return S6K_ERR_INVALID_ARG;
            }
            total_upload_bytes += compute_upload_bytes_for_resource(pr, bindings->preset, plan) + kTexOffsetAlign;
        }
    }

    // Preflight alias-overlap check: reject two distinct external outputs writing the same (resource, layer)
    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        if (!plan->resources[i].is_external_out) continue;
        for (uint32_t j = i + 1u; j < plan->resource_count; ++j) {
            if (!plan->resources[j].is_external_out) continue;
            if (resolved[i].d3d_res == resolved[j].d3d_res &&
                resolved[i].ext_target && resolved[j].ext_target &&
                resolved[i].ext_target->target_layer == resolved[j].ext_target->target_layer) {
                return S6K_ERR_INVALID_ARG;
            }
        }
    }

    // Detect if any external Texture2DArray (ArraySize > 1) or non-UAV uncompressed texture
    // is bound directly as HLSL Texture2D / RWTexture2D -> route through 1-slice Texture2D proxy!
    for (uint32_t i = 0u; i < plan->op_count; ++i) {
        const s6k_plan_op_t& op = plan->ops[i];
        if (op.kind != S6K_OP_DISPATCH) continue;
        for (uint32_t bi = 0u; bi < op.u.dispatch.binding_count; ++bi) {
            const s6k_plan_binding_t& b = op.u.dispatch.bindings[bi];
            if (b.res_id >= plan->resource_count) continue;
            const ResolvedPlanResource& rr = resolved[b.res_id];
            if (!rr.is_external) continue;
            const bool is_arr_as_2d = (rr.array_size > 1u) &&
                (b.resource_kind == S6K_RES_TEX2D || b.resource_kind == S6K_RES_RW_TEX2D);
            const bool lacks_uav_flag = (b.resource_kind == S6K_RES_RW_TEX2D) &&
                ((rr.d3d_res->GetDesc().Flags & D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS) == 0);
            if (is_arr_as_2d || lacks_uav_flag) {
                needs_2d_proxy[b.res_id] = 1u;
                if (b.resource_kind == S6K_RES_RW_TEX2D) {
                    proxy_needs_uav[b.res_id] = 1u;
                }
            }
        }
    }

    // Ensure UPLOAD arena capacity in preflight
    s6k_status st = scratch_ensure_upload_capacity(scratch, total_upload_bytes);
    if (st != S6K_OK) return st;

    // Acquire all internal GPU scratch resources + any needed 2D slice proxies in preflight
    std::unordered_map<uint32_t, uint32_t> role_occurrence;
    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        const s6k_plan_resource_t& pr = plan->resources[i];
        ResolvedPlanResource& rr = resolved[i];
        if (pr.is_external) {
            if (needs_2d_proxy[i]) {
                const uint64_t pkey = (0x8000000000000000ull) |
                    (static_cast<uint64_t>(pr.external_slot) << 40) |
                    (static_cast<uint64_t>(rr.concrete_fmt) << 28) |
                    (static_cast<uint64_t>(rr.width & 0x3FFFu) << 14) |
                    (static_cast<uint64_t>(rr.height & 0x3FFFu));
                const D3D12_RESOURCE_FLAGS pflags = (!is_bc_format(rr.concrete_fmt) && proxy_needs_uav[i])
                    ? D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS
                    : D3D12_RESOURCE_FLAG_NONE;
                TrackedResource* proxy = nullptr;
                st = scratch_acquire_tex2d(
                    scratch, pkey, rr.concrete_fmt, rr.width, rr.height, rr.mip_levels, 1u,
                    pflags, L"s6k_dx12_slice2d_proxy", &proxy
                );
                if (st != S6K_OK) return st;
                rr.proxy_2d = proxy;
                rr.proxy_valid.assign(rr.mip_levels, 0u);
            }
            continue;
        }

        const uint32_t occ = role_occurrence[static_cast<uint32_t>(pr.role)]++;
        if (pr.kind == S6K_PLAN_RES_BUFFER) {
            if (pr.role == S6K_ROLE_UNIFORM_RING) {
                // Uniforms live directly in scratch->upload_arena via b0 Root CBV
                rr.d3d_res  = scratch->upload_arena.get();
                rr.buf_size = scratch->upload_capacity;
                continue;
            }
            const uint64_t bkey = (0x1000000000000000ull) |
                (static_cast<uint64_t>(pr.role) << 32) |
                static_cast<uint64_t>(occ);
            const D3D12_RESOURCE_FLAGS bflags = (pr.usage_flags & S6K_RES_USAGE_UAV)
                ? D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS
                : D3D12_RESOURCE_FLAG_NONE;
            // G04: Size each STAGE0/STAGE1 buffer strictly from its own planned pr.byte_size
            // (never inflate each buffer to the aggregate sum plan->required_staging_bytes!)
            uint64_t min_bytes = std::max<uint64_t>(pr.byte_size, 256u);
            if (pr.role == S6K_ROLE_ALPHA_HIST) {
                min_bytes = std::max<uint64_t>(min_bytes, 263200u);
            }
            TrackedResource* buf = nullptr;
            st = scratch_acquire_buffer(scratch, bkey, min_bytes, bflags, L"s6k_dx12_scratch_buf", &buf);
            if (st != S6K_OK) return st;
            rr.internal_res = buf;
            rr.d3d_res      = buf->get();
            rr.buf_size     = buf->size_bytes;
        } else {
            const DXGI_FORMAT fmt = plan_format_to_dxgi(pr.format, false);
            if (fmt == DXGI_FORMAT_UNKNOWN) return S6K_ERR_INVALID_ARG;
            const uint32_t mips   = std::max<uint32_t>(1u, pr.mip_levels);
            const uint32_t layers = std::max<uint32_t>(1u, pr.layers);
            const D3D12_RESOURCE_FLAGS tflags = ((pr.usage_flags & S6K_RES_USAGE_UAV) && !is_bc_format(fmt))
                ? D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS
                : D3D12_RESOURCE_FLAG_NONE;
            const uint64_t tkey = (0x2000000000000000ull) |
                (static_cast<uint64_t>(pr.role) << 44) |
                (static_cast<uint64_t>(occ & 0xFu) << 40) |
                (static_cast<uint64_t>(fmt & 0xFFu) << 32) |
                (static_cast<uint64_t>(pr.width & 0x3FFFu) << 18) |
                (static_cast<uint64_t>(pr.height & 0x3FFFu) << 4) |
                static_cast<uint64_t>(layers & 0xFu);
            TrackedResource* tex = nullptr;
            st = scratch_acquire_tex2d(
                scratch, tkey, fmt, pr.width, pr.height, mips, layers,
                tflags, L"s6k_dx12_scratch_tex", &tex
            );
            if (st != S6K_OK) return st;
            rr.internal_res = tex;
            rr.d3d_res      = tex->get();
            rr.concrete_fmt = concrete_copy_format(fmt);
            rr.width        = pr.width;
            rr.height       = pr.height;
            rr.mip_levels   = mips;
            rr.array_size   = layers;
        }
    }

    // Preflight-verify EVERY COPY_BUF_TO_TEX against ID3D12Device::GetCopyableFootprints!
    for (uint32_t i = 0u; i < plan->op_count; ++i) {
        const s6k_plan_op_t& op = plan->ops[i];
        if (op.kind != S6K_OP_COPY_BUF_TO_TEX) continue;
        const s6k_op_copy_buf_to_tex_t& cp = op.u.copy_b2t;
        if (cp.src_res_id >= plan->resource_count || cp.dst_res_id >= plan->resource_count) {
            return S6K_ERR_INVALID_ARG;
        }
        if (cp.stage_slice_index < 0 || static_cast<uint32_t>(cp.stage_slice_index) >= plan->stage_slice_count) {
            return S6K_ERR_INVALID_ARG;
        }
        const s6k_stage_slice_t& sl = plan->stage_slices[cp.stage_slice_index];
        const ResolvedPlanResource& src_r = resolved[cp.src_res_id];
        const ResolvedPlanResource& dst_r = resolved[cp.dst_res_id];
        if (cp.dst_mip >= dst_r.mip_levels || cp.dst_layer >= dst_r.array_size) {
            return S6K_ERR_INVALID_ARG;
        }
        if (sl.byte_offset > src_r.buf_size || sl.byte_size > src_r.buf_size - sl.byte_offset) {
            return S6K_ERR_INVALID_ARG;
        }
        st = record_verified_copy_buf_to_tex(
            ctx->device.get(), nullptr, // Preflight-only verification!
            src_r.d3d_res, src_r.buf_size, sl.byte_offset, sl.row_pitch_bytes,
            dst_r.d3d_res, dst_r.concrete_fmt,
            cp.dst_mip, cp.dst_layer, dst_r.mip_levels,
            cp.dst_x, cp.dst_y, cp.logical_w, cp.logical_h
        );
        if (st != S6K_OK) return st;
    }

    // ---------------------------------------------------------------------
    // PHASE 2: ATOMIC RECORDING (ZERO SetDescriptorHeaps / ZERO WaitForGpu!)
    // ---------------------------------------------------------------------
    const D3D12_COMMAND_LIST_TYPE cmd_type = cmd->GetType();
    BarrierBatch     batch;
    PlanStateTracker state_tracker;

    // 2A. Reserve contiguous CBV block in upload_arena and populate every dispatch's uniform!
    const uint64_t cbv_block_size = align_up(std::max<uint64_t>(plan->required_cbv_bytes, 256u), kCbvAlign);
    uint64_t                  cbv_base_offset = 0u;
    uint8_t*                  cbv_base_ptr    = nullptr;
    D3D12_GPU_VIRTUAL_ADDRESS cbv_base_va     = 0u;
    (void)scratch_alloc_upload(scratch, cbv_block_size, kCbvAlign, &cbv_base_offset, &cbv_base_ptr, &cbv_base_va);
    std::memset(cbv_base_ptr, 0, static_cast<size_t>(cbv_block_size));

    for (uint32_t i = 0u; i < plan->op_count; ++i) {
        const s6k_plan_op_t& op = plan->ops[i];
        if (op.kind != S6K_OP_DISPATCH) continue;
        const uint32_t ubytes = std::min<uint32_t>(op.u.dispatch.uniform_byte_size, S6K_PLAN_MAX_UNIFORM_U32 * 4u);
        if (ubytes > 0u && op.u.dispatch.cbv_ring_offset + ubytes <= cbv_block_size) {
            std::memcpy(cbv_base_ptr + op.u.dispatch.cbv_ring_offset, op.u.dispatch.uniform_u32, ubytes);
        }
    }

    // 2B. Upload all preset/static resources
    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        if (!plan->resources[i].is_external && plan->resources[i].upload_source != S6K_UPLOAD_NONE) {
            record_resource_upload(ctx, scratch, cmd, batch, plan->resources[i], resolved[i], bindings->preset, plan);
        }
    }
    batch.flush(cmd);

    // Prepare descriptor cursor anchored at heap_slice->base_slot + scratch->descriptors_used
    DescriptorTableCursor desc_cursor{};
    desc_cursor.device     = ctx->device.get();
    desc_cursor.cpu_base   = heap_slice->srv_uav_heap->GetCPUDescriptorHandleForHeapStart();
    desc_cursor.gpu_base   = heap_slice->srv_uav_heap->GetGPUDescriptorHandleForHeapStart();
    desc_cursor.inc_size   = ctx->caps.srv_uav_descriptor_size;
    desc_cursor.base_slot  = heap_slice->base_slot + scratch->descriptors_used;
    desc_cursor.slot_count = required_slots;
    desc_cursor.cursor     = 0u;

    ID3D12RootSignature* bound_rs  = nullptr;
    ID3D12PipelineState* bound_pso = nullptr;

    // 2C. Execute every Stage-B physical op in exact deterministic order
    for (uint32_t i = 0u; i < plan->op_count; ++i) {
        const s6k_plan_op_t& op = plan->ops[i];
        switch (op.kind) {
            case S6K_OP_BARRIER_TEX: {
                const s6k_op_barrier_tex_t& bt = op.u.barrier_tex;
                if (bt.res_id < plan->resource_count) {
                    ResolvedPlanResource& r = resolved[bt.res_id];
                    // When routed through a 1-slice Texture2D proxy, never transition the underlying
                    // non-UAV/array external resource into UAV/SRV shader state; proxy sync manages it!
                    if (r.proxy_2d != nullptr &&
                        (bt.after == S6K_ACCESS_UAV_COMPUTE ||
                         bt.after == S6K_ACCESS_SRV_COMPUTE ||
                         bt.after == S6K_ACCESS_SHADER_READ)) {
                        break;
                    }
                    const uint32_t sub = calc_subresource(bt.mip, bt.layer, r.mip_levels);
                    state_tracker.transition_res(batch, r, sub, access_to_dx12_state(bt.after, cmd_type));
                }
                break;
            }
            case S6K_OP_BARRIER_BUF: {
                const s6k_op_barrier_buf_t& bb = op.u.barrier_buf;
                if (bb.res_id < plan->resource_count) {
                    ResolvedPlanResource& r = resolved[bb.res_id];
                    if (plan->resources[bb.res_id].role != S6K_ROLE_UNIFORM_RING) {
                        state_tracker.transition_res(batch, r, 0u, access_to_dx12_state(bb.after, cmd_type));
                    }
                }
                break;
            }
            case S6K_OP_BARRIER_UAV: {
                const s6k_op_barrier_uav_t& bu = op.u.barrier_uav;
                if (bu.res_id < plan->resource_count) {
                    ResolvedPlanResource& r = resolved[bu.res_id];
                    if (r.proxy_2d != nullptr) {
                        batch.uav(r.proxy_2d->get());
                    } else {
                        state_tracker.uav_res(batch, r);
                    }
                }
                break;
            }
            case S6K_OP_CLEAR_BUFFER: {
                const s6k_op_clear_buffer_t& cb = op.u.clear_buf;
                if (cb.res_id < plan->resource_count && resolved[cb.res_id].internal_res) {
                    record_zero_clear_buffer(cmd, scratch, batch, *resolved[cb.res_id].internal_res, cb.offset, cb.size);
                }
                break;
            }
            case S6K_OP_COPY_BUF_TO_TEX: {
                const s6k_op_copy_buf_to_tex_t& cp = op.u.copy_b2t;
                const s6k_stage_slice_t& sl = plan->stage_slices[cp.stage_slice_index];
                ResolvedPlanResource& src_r = resolved[cp.src_res_id];
                ResolvedPlanResource& dst_r = resolved[cp.dst_res_id];
                const uint32_t dst_sub = calc_subresource(cp.dst_mip, cp.dst_layer, dst_r.mip_levels);

                state_tracker.transition_res(batch, src_r, 0u, D3D12_RESOURCE_STATE_COPY_SOURCE);
                state_tracker.transition_res(batch, dst_r, dst_sub, D3D12_RESOURCE_STATE_COPY_DEST);
                batch.flush(cmd);

                (void)record_verified_copy_buf_to_tex(
                    ctx->device.get(), cmd,
                    src_r.d3d_res, src_r.buf_size, sl.byte_offset, sl.row_pitch_bytes,
                    dst_r.d3d_res, dst_r.concrete_fmt,
                    cp.dst_mip, cp.dst_layer, dst_r.mip_levels,
                    cp.dst_x, cp.dst_y, cp.logical_w, cp.logical_h
                );
                invalidate_proxy_mip_all(resolved, dst_r.d3d_res, cp.dst_mip, cp.dst_layer);
                break;
            }
            case S6K_OP_COPY_TEX_TO_TEX: {
                const s6k_op_copy_tex_to_tex_t& cp = op.u.copy_t2t;
                ResolvedPlanResource& src_r = resolved[cp.src_res_id];
                ResolvedPlanResource& dst_r = resolved[cp.dst_res_id];
                const uint32_t src_sub = calc_subresource(cp.src_mip, cp.src_layer, src_r.mip_levels);
                const uint32_t dst_sub = calc_subresource(cp.dst_mip, cp.dst_layer, dst_r.mip_levels);

                state_tracker.transition_res(batch, src_r, src_sub, D3D12_RESOURCE_STATE_COPY_SOURCE);
                state_tracker.transition_res(batch, dst_r, dst_sub, D3D12_RESOURCE_STATE_COPY_DEST);
                batch.flush(cmd);

                D3D12_TEXTURE_COPY_LOCATION src_loc{};
                src_loc.pResource        = src_r.d3d_res;
                src_loc.Type             = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
                src_loc.SubresourceIndex = src_sub;

                D3D12_TEXTURE_COPY_LOCATION dst_loc{};
                dst_loc.pResource        = dst_r.d3d_res;
                dst_loc.Type             = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
                dst_loc.SubresourceIndex = dst_sub;

                const bool bc = is_bc_format(src_r.concrete_fmt);
                const uint32_t box_w = bc ? std::max<uint32_t>(4u, align_up_u32(cp.logical_w, 4u)) : cp.logical_w;
                const uint32_t box_h = bc ? std::max<uint32_t>(4u, align_up_u32(cp.logical_h, 4u)) : cp.logical_h;

                D3D12_BOX src_box{};
                src_box.left   = cp.src_x;
                src_box.top    = cp.src_y;
                src_box.front  = 0u;
                src_box.right  = cp.src_x + box_w;
                src_box.bottom = cp.src_y + box_h;
                src_box.back   = 1u;

                cmd->CopyTextureRegion(&dst_loc, cp.dst_x, cp.dst_y, 0u, &src_loc, &src_box);
                invalidate_proxy_mip_all(resolved, dst_r.d3d_res, cp.dst_mip, cp.dst_layer);
                break;
            }
            case S6K_OP_DISPATCH: {
                const s6k_op_dispatch_t& dp = op.u.dispatch;
                const s6k_kernel_abi_t& abi = S6K_KERNEL_ABI[static_cast<uint32_t>(dp.kernel_id)];
                const s6k_sampler_mode_t eff_smp = abi.has_sampler ? dp.sampler_mode : S6K_SAMPLER_NONE;
                const int32_t pso_idx = s6k_dx12_find_pso_index(dp.kernel_id, eff_smp);
                const uint32_t table_base = dp.dx12_descriptor_offset;

                // Track any proxy UAV write-backs needed right after this dispatch
                struct ProxyWriteback { uint32_t res_id; uint32_t mip; uint32_t layer; };
                ProxyWriteback proxy_wbs[8]{};
                uint32_t proxy_wb_count = 0u;

                // Pre-fill all table slots with valid dummy descriptors first so zero uninitialized slots can ever occur
                for (uint32_t bi = 0u; bi < abi.dx12_binding_count; ++bi) {
                    const s6k_dx12_binding_abi_t& ba = abi.dx12_bindings[bi];
                    if (ba.table_slot >= 0) {
                        write_dummy_for_binding(
                            ctx,
                            desc_cursor.cpu_at(table_base + static_cast<uint32_t>(ba.table_slot)),
                            dp.kernel_id, ba
                        );
                    }
                }

                // Transition all bound resources & write concrete SRV/UAV descriptors
                for (uint32_t bi = 0u; bi < dp.binding_count; ++bi) {
                    const s6k_plan_binding_t& b = dp.bindings[bi];
                    if (b.dx12_table_slot < 0 || b.res_id >= plan->resource_count) continue;

                    ResolvedPlanResource& r = resolved[b.res_id];
                    const D3D12_CPU_DESCRIPTOR_HANDLE dst_h =
                        desc_cursor.cpu_at(table_base + static_cast<uint32_t>(b.dx12_table_slot));
                    const D3D12_RESOURCE_STATES req_state = b.is_uav
                        ? D3D12_RESOURCE_STATE_UNORDERED_ACCESS
                        : D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;

                    switch (b.resource_kind) {
                        case S6K_RES_TEX2D: {
                            const uint32_t mip = b.base_mip;
                            const uint32_t mc  = std::max<uint32_t>(1u, b.mip_count);
                            if (r.proxy_2d != nullptr) {
                                for (uint32_t m = 0u; m < mc; ++m) {
                                    sync_proxy_from_array(cmd, batch, state_tracker, r, mip + m, b.base_layer);
                                    batch.transition(*r.proxy_2d, calc_subresource(mip + m, 0u, r.mip_levels), req_state);
                                }
                                write_srv_tex2d(ctx->device.get(), dst_h, r.proxy_2d->get(), r.concrete_fmt, mip, mc);
                            } else {
                                for (uint32_t m = 0u; m < mc; ++m) {
                                    state_tracker.transition_res(batch, r, calc_subresource(mip + m, 0u, r.mip_levels), req_state);
                                }
                                write_srv_tex2d(ctx->device.get(), dst_h, r.d3d_res, r.concrete_fmt, mip, mc);
                            }
                            break;
                        }
                        case S6K_RES_TEX2D_ARRAY: {
                            const uint32_t fl = b.base_layer;
                            const uint32_t lc = (b.layer_count > 0u) ? b.layer_count : r.array_size;
                            for (uint32_t l = 0u; l < lc; ++l) {
                                state_tracker.transition_res(batch, r, calc_subresource(b.base_mip, fl + l, r.mip_levels), req_state);
                            }
                            write_srv_tex2d_array(ctx->device.get(), dst_h, r.d3d_res, r.concrete_fmt, fl, lc, b.base_mip);
                            break;
                        }
                        case S6K_RES_RW_TEX2D: {
                            const uint32_t mip = b.base_mip;
                            if (r.proxy_2d != nullptr) {
                                batch.transition(*r.proxy_2d, calc_subresource(mip, 0u, r.mip_levels), req_state);
                                write_uav_tex2d(ctx->device.get(), dst_h, r.proxy_2d->get(), r.concrete_fmt, mip);
                                if (proxy_wb_count < 8u) {
                                    proxy_wbs[proxy_wb_count++] = ProxyWriteback{ b.res_id, mip, b.base_layer };
                                }
                            } else {
                                state_tracker.transition_res(batch, r, calc_subresource(mip, 0u, r.mip_levels), req_state);
                                write_uav_tex2d(ctx->device.get(), dst_h, r.d3d_res, r.concrete_fmt, mip);
                            }
                            break;
                        }
                        case S6K_RES_RW_TEX2D_ARRAY: {
                            const uint32_t fl = b.base_layer;
                            const uint32_t lc = (b.layer_count > 0u) ? b.layer_count : r.array_size;
                            for (uint32_t l = 0u; l < lc; ++l) {
                                state_tracker.transition_res(batch, r, calc_subresource(b.base_mip, fl + l, r.mip_levels), req_state);
                            }
                            write_uav_tex2d_array(ctx->device.get(), dst_h, r.d3d_res, r.concrete_fmt, fl, lc, b.base_mip);
                            break;
                        }
                        case S6K_RES_SRV_BUFFER: {
                            state_tracker.transition_res(batch, r, 0u, req_state);
                            const uint32_t stride = (b.buf_elem_stride > 0u) ? b.buf_elem_stride : 16u;
                            const uint64_t bsz    = (b.buf_size > 0u) ? b.buf_size : (r.buf_size - b.buf_offset);
                            write_srv_buffer(ctx->device.get(), dst_h, r.d3d_res, b.buf_offset, bsz, stride);
                            break;
                        }
                        case S6K_RES_UAV_BUFFER: {
                            state_tracker.transition_res(batch, r, 0u, req_state);
                            uint32_t stride = b.buf_elem_stride;
                            if (stride == 0u) {
                                // Derive exact stride from HLSL binding ABI
                                for (uint32_t k = 0u; k < abi.dx12_binding_count; ++k) {
                                    if (abi.dx12_bindings[k].table_slot == b.dx12_table_slot) {
                                        stride = hlsl_buffer_stride_bytes(dp.kernel_id, abi.dx12_bindings[k].reg_class, abi.dx12_bindings[k].reg_index);
                                        break;
                                    }
                                }
                            }
                            const uint64_t bsz = (b.buf_size > 0u) ? b.buf_size : (r.buf_size - b.buf_offset);
                            write_uav_buffer(ctx->device.get(), dst_h, r.d3d_res, b.buf_offset, bsz, stride);
                            break;
                        }
                        default:
                            break;
                    }
                }

                batch.flush(cmd);

                ID3D12RootSignature* rs  = ctx->root_sigs[pso_idx].get();
                ID3D12PipelineState* pso = ctx->psos[pso_idx].get();
                if (rs != bound_rs) {
                    cmd->SetComputeRootSignature(rs);
                    bound_rs = rs;
                }
                if (pso != bound_pso) {
                    cmd->SetPipelineState(pso);
                    bound_pso = pso;
                }
                cmd->SetComputeRootConstantBufferView(0u, cbv_base_va + dp.cbv_ring_offset);
                if (abi.dx12_range_count > 0u) {
                    cmd->SetComputeRootDescriptorTable(1u, desc_cursor.gpu_at(table_base));
                }
                cmd->Dispatch(dp.wg_x, dp.wg_y, dp.wg_z);

                // Sync any proxy UAV outputs back to their target slice of the external Texture2DArray
                for (uint32_t wbi = 0u; wbi < proxy_wb_count; ++wbi) {
                    const uint32_t wb_id = proxy_wbs[wbi].res_id;
                    sync_proxy_to_array(cmd, batch, state_tracker, resolved[wb_id], proxy_wbs[wbi].mip, proxy_wbs[wbi].layer);
                    for (uint32_t k = 0u; k < resolved.size(); ++k) {
                        if (k != wb_id && resolved[k].d3d_res == resolved[wb_id].d3d_res &&
                            resolved[k].proxy_2d && resolved[k].proxy_layer == proxy_wbs[wbi].layer &&
                            proxy_wbs[wbi].mip < resolved[k].proxy_valid.size()) {
                            resolved[k].proxy_valid[proxy_wbs[wbi].mip] = 0u;
                        }
                    }
                }
                break;
            }
            default:
                break;
        }
    }

    // 2D. Transition ONLY touched external subresources to their caller-specified final_state!
    state_tracker.finalize_external_states(batch);
    batch.flush(cmd);

    // 2E. Advance linear descriptor cursor across consecutive record_* calls until frame_scratch_reset()!
    scratch->descriptors_used += required_slots;
    return S6K_OK;
}

// =========================================================================
// High-Level Engine-Injection Recording: Bake & Surface Edit
// =========================================================================
S6K_API s6k_status s6k_dx12_record_bake(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const s6k_preset*                preset,
    const s6k_dx12_bake_options*     opts,
    const s6k_dx12_bake_targets*     targets
) {
    using namespace s6k::dx12;

    if (!ctx || !scratch || !cmd || !heap_slice || !preset || !opts || !targets) {
        return S6K_ERR_INVALID_ARG;
    }
    if (targets->struct_size != sizeof(s6k_dx12_bake_targets)) return S6K_ERR_INVALID_ARG;

    // Enforce detail-hybrid scalarTex NEVER sRGB even before planner lowering
    if (!opts->bake_gltf_pbr && opts->output_profile == S6K_DX12_PROFILE_DETAIL_HYBRID) {
        if (is_srgb_format(targets->tex1.format)) {
            return S6K_ERR_INVALID_ARG;
        }
    }

    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_bake(ctx, preset, opts, targets, &phys);
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.preset      = preset;
    if (opts->bake_gltf_pbr) {
        pb.outputs[0] = targets->tex0; // baseColor
        pb.outputs[1] = targets->tex1; // normal
        pb.outputs[2] = targets->tex2; // orm
        pb.outputs[6] = targets->tex3; // emissive
    } else {
        pb.outputs[0] = targets->tex0;
        pb.outputs[1] = targets->tex1;
    }

    st = s6k_dx12_record_physical_plan(ctx, scratch, cmd, heap_slice, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_dx12_record_surface_edit(
    s6k_dx12_context*                 ctx,
    s6k_dx12_frame_scratch*           scratch,
    ID3D12GraphicsCommandList*        cmd,
    const s6k_dx12_descriptor_slice*  heap_slice,
    const s6k_dx12_texture_target*    tex0,
    const s6k_dx12_texture_target*    tex1,
    const s6k_dx12_surface_edit_desc* edit_desc
) {
    using namespace s6k::dx12;

    if (!ctx || !scratch || !cmd || !heap_slice || !tex0 || !tex1 || !edit_desc) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_surface_edit(ctx, tex0, tex1, edit_desc, &phys);
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.preset      = nullptr;
    pb.outputs[0]  = *tex0;
    pb.outputs[1]  = *tex1;
    pb.inputs[0]   = *tex0;
    pb.inputs[1]   = *tex1;

    st = s6k_dx12_record_physical_plan(ctx, scratch, cmd, heap_slice, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

// =========================================================================
// Standalone Material Creation, Execution, & Lifecycle
// =========================================================================
S6K_API s6k_status s6k_dx12_create_material_targets(
    s6k_dx12_context*            ctx,
    const s6k_preset*            preset,
    const s6k_dx12_bake_options* opts,
    s6k_dx12_material**          out_material
) {
    using namespace s6k::dx12;

    if (!ctx || !preset || !opts || !out_material) return S6K_ERR_INVALID_ARG;
    *out_material = nullptr;
    if (opts->struct_size != sizeof(s6k_dx12_bake_options) &&
        opts->struct_size != S6K_DX12_BAKE_OPTIONS_SIZE_V70) {
        return S6K_ERR_INVALID_ARG;
    }

    const uint32_t size = (opts->size > 0u) ? opts->size : 1024u;
    if (!is_power_of_two(size) || size < 64u || size > 4096u) return S6K_ERR_INVALID_ARG;
    if (opts->use_mode_q > S6K_DX12_BAKE_MODE_MONOLITHIC ||
        static_cast<uint32_t>(opts->output_profile) > static_cast<uint32_t>(S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX) ||
        static_cast<uint32_t>(opts->compression) > static_cast<uint32_t>(S6K_DX12_COMPRESSION_ASTC) ||
        static_cast<uint32_t>(opts->detail_alpha) > static_cast<uint32_t>(S6K_DX12_DETAIL_ALPHA_AO) ||
        static_cast<uint32_t>(opts->normal_precision) > static_cast<uint32_t>(S6K_DX12_NORMAL_16BIT)) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!is_finite_f32(opts->normal_range) || !is_finite_f32(opts->scalar_scale) || !is_finite_f32(opts->alpha_cutoff) ||
        opts->normal_range < 0.0f || opts->scalar_scale < 0.0f ||
        opts->alpha_cutoff < 0.0f || opts->alpha_cutoff >= 1.0f) {
        return S6K_ERR_INVALID_ARG;
    }
    if (opts->target_layer == UINT32_MAX ||
        (opts->array_layers > 0u && opts->target_layer >= opts->array_layers)) {
        return S6K_ERR_INVALID_ARG;
    }

    const uint32_t mips = opts->generate_mips ? calc_mip_count(size, size) : 1u;
    const uint32_t array_size = std::max<uint32_t>(
        std::max<uint32_t>(1u, opts->array_layers),
        opts->target_layer + 1u
    );

    bool use_bc = false;
    if (opts->compression == S6K_DX12_COMPRESSION_BC) {
        if (!ctx->caps.supports_bc) return S6K_ERR_FEATURE_NOT_ENABLED;
        use_bc = true;
    } else if (opts->compression == S6K_DX12_COMPRESSION_AUTO) {
        use_bc = (ctx->caps.supports_bc != 0u);
    } else if (opts->compression == S6K_DX12_COMPRESSION_ASTC) {
        return S6K_ERR_FEATURE_NOT_ENABLED; // Desktop Windows has no native ASTC texture format
    }

    std::unique_ptr<s6k_dx12_material> mat(new (std::nothrow) s6k_dx12_material());
    if (!mat) return S6K_ERR_OUT_OF_HOST_MEMORY;
    mat->ctx        = ctx;
    mat->array_size = array_size;

    auto create_slot = [&](
        uint32_t slot,
        DXGI_FORMAT res_fmt,
        DXGI_FORMAT srv_lin,
        DXGI_FORMAT srv_srgb,
        uint32_t w,
        uint32_t h,
        uint32_t m,
        bool allow_uav,
        const wchar_t* name
    ) -> s6k_status {
        // Standalone pbr-2tex tex0 BC7_TYPELESS uses COPY_DEST only (D3D12_RESOURCE_FLAG_NONE, never UAV!)
        const D3D12_RESOURCE_FLAGS flags = (allow_uav && !is_bc_format(res_fmt))
            ? D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS
            : D3D12_RESOURCE_FLAG_NONE;
        const s6k_status st = create_tex2d_resource(
            ctx, res_fmt, w, h, m, array_size, flags, D3D12_RESOURCE_STATE_COMMON,
            VramBucket::ResidentTexture, name, mat->tex[slot]
        );
        if (st != S6K_OK) return st;
        mat->resource_format[slot]   = res_fmt;
        mat->srv_format_linear[slot] = srv_lin;
        mat->srv_format_srgb[slot]   = srv_srgb;
        return S6K_OK;
    };

    s6k_status st = S6K_OK;
    const s6k_channel_slots& pslots = preset_channel_slots(preset);
    mat->channel_mask       = pslots.channel_mask;
    mat->emissive_mode      = pslots.emissive_mode;
    mat->alpha_cutoff       = (opts->alpha_cutoff > 0.0f)
        ? opts->alpha_cutoff
        : (preset->has_ntcb ? preset->ntcb.alpha_cutoff : preset->ncap.alpha_cutoff);
    if (mat->alpha_cutoff <= 0.0f) mat->alpha_cutoff = 0.5f;
    mat->emissive_intensity = (pslots.emissive_mode != S6K_EMISSIVE_NONE)
        ? (preset->has_ntcb ? preset->ntcb.emissive_intensity : preset->ncap.emissive_intensity)
        : 0.0f;

    if (opts->bake_gltf_pbr) {
        const DXGI_FORMAT bc_or_rgba_typeless = use_bc ? DXGI_FORMAT_BC7_TYPELESS : DXGI_FORMAT_R8G8B8A8_TYPELESS;
        const DXGI_FORMAT bc_or_rgba_lin      = use_bc ? DXGI_FORMAT_BC7_UNORM    : DXGI_FORMAT_R8G8B8A8_UNORM;
        const DXGI_FORMAT bc_or_rgba_srgb     = use_bc ? DXGI_FORMAT_BC7_UNORM_SRGB : DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
        st = create_slot(0u, bc_or_rgba_typeless, bc_or_rgba_lin, bc_or_rgba_srgb, size, size, mips, !use_bc, L"s6k_gltf_baseColor");
        if (st == S6K_OK) st = create_slot(1u, bc_or_rgba_lin, bc_or_rgba_lin, DXGI_FORMAT_UNKNOWN, size, size, mips, !use_bc, L"s6k_gltf_normal");
        if (st == S6K_OK) st = create_slot(2u, bc_or_rgba_lin, bc_or_rgba_lin, DXGI_FORMAT_UNKNOWN, size, size, mips, !use_bc, L"s6k_gltf_orm");
        mat->texture_count     = 3u;
        mat->slot_present_mask = 0x7u;
        if (st == S6K_OK && pslots.emissive_mode != S6K_EMISSIVE_NONE && pslots.emissive_slot >= 0) {
            st = create_slot(3u, bc_or_rgba_typeless, bc_or_rgba_lin, bc_or_rgba_srgb, size, size, mips, !use_bc, L"s6k_gltf_emissive");
            mat->texture_count     = 4u;
            mat->slot_present_mask = 0xFu;
        }
    } else if (opts->output_profile == S6K_DX12_PROFILE_DETAIL_HYBRID) {
        // tex0 = detail normalTex (BC5_UNORM or RG8_UNORM or RG16_UNORM / RGBA16F), NEVER sRGB!
        DXGI_FORMAT n_fmt = DXGI_FORMAT_R8G8_UNORM;
        if (use_bc) {
            n_fmt = DXGI_FORMAT_BC5_UNORM;
        } else if (opts->normal_precision == S6K_DX12_NORMAL_16BIT) {
            n_fmt = ctx->caps.supports_unorm16 ? DXGI_FORMAT_R16G16_UNORM : DXGI_FORMAT_R16G16B16A16_FLOAT;
        }
        // tex1 = detail scalarTex (BC7_UNORM or RGBA8_UNORM), NEVER sRGB!
        const DXGI_FORMAT s_fmt = use_bc ? DXGI_FORMAT_BC7_UNORM : DXGI_FORMAT_R8G8B8A8_UNORM;
        const uint32_t s_size = (opts->scalar_scale > 0.0f && opts->scalar_scale <= 0.55f)
            ? std::max<uint32_t>(1u, size >> 1u)
            : size;
        const uint32_t s_mips = opts->generate_mips ? calc_mip_count(s_size, s_size) : 1u;

        st = create_slot(0u, n_fmt, n_fmt, DXGI_FORMAT_UNKNOWN, size, size, mips, false, L"s6k_detail_normalTex");
        if (st == S6K_OK) st = create_slot(1u, s_fmt, s_fmt, DXGI_FORMAT_UNKNOWN, s_size, s_size, s_mips, false, L"s6k_detail_scalarTex");
        mat->texture_count     = 2u;
        mat->slot_present_mask = 0x3u;
    } else if (opts->output_profile == S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX) {
        const DXGI_FORMAT c_fmt = use_bc ? DXGI_FORMAT_BC7_UNORM : DXGI_FORMAT_R8G8B8A8_UNORM;
        st = create_slot(0u, c_fmt, c_fmt, DXGI_FORMAT_UNKNOWN, size, size, mips, false, L"s6k_detail_compact");
        mat->texture_count     = 1u;
        mat->slot_present_mask = 0x1u;
    } else {
        // pbr-2tex: tex0 MUST be TYPELESS (BC7_TYPELESS or R8G8B8A8_TYPELESS) for dual linear/sRGB SRV viewing;
        // BC7_TYPELESS uses D3D12_RESOURCE_FLAG_NONE (COPY_DEST only, never UAV!)
        const DXGI_FORMAT t0_res  = use_bc ? DXGI_FORMAT_BC7_TYPELESS     : DXGI_FORMAT_R8G8B8A8_TYPELESS;
        const DXGI_FORMAT t0_lin  = use_bc ? DXGI_FORMAT_BC7_UNORM        : DXGI_FORMAT_R8G8B8A8_UNORM;
        const DXGI_FORMAT t0_srgb = use_bc ? DXGI_FORMAT_BC7_UNORM_SRGB   : DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
        const DXGI_FORMAT t1_lin  = use_bc ? DXGI_FORMAT_BC7_UNORM        : DXGI_FORMAT_R8G8B8A8_UNORM;

        st = create_slot(0u, t0_res, t0_lin, t0_srgb, size, size, mips, !use_bc, L"s6k_pbr2tex_tex0");
        if (st == S6K_OK) st = create_slot(1u, t1_lin, t1_lin, DXGI_FORMAT_UNKNOWN, size, size, mips, !use_bc, L"s6k_pbr2tex_tex1");
        mat->texture_count     = 2u;
        mat->slot_present_mask = 0x3u;
    }

    if (st == S6K_OK) {
        st = create_material_meso_if_present(ctx, preset, mat.get());
    }

    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat.release());
        return st;
    }
    *out_material = mat.release();
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_material_get_info(
    const s6k_dx12_material* mat,
    s6k_dx12_material_info*  out_info
) {
    if (!mat || !out_info) return S6K_ERR_INVALID_ARG;
    std::memset(out_info, 0, sizeof(*out_info));
    out_info->struct_size   = sizeof(s6k_dx12_material_info);
    out_info->array_size    = mat->array_size;
    out_info->texture_count = mat->texture_count;
    uint64_t total_gpu = 0u;
    for (uint32_t i = 0u; i < S6K_DX12_GLTF_MAX_SLOTS; ++i) {
        if (mat->tex[i]) {
            if (i < 4u) {
                out_info->tex[i]               = mat->tex[i].get();
                out_info->resource_format[i]   = mat->resource_format[i];
                out_info->srv_format_linear[i] = mat->srv_format_linear[i];
                out_info->srv_format_srgb[i]   = mat->srv_format_srgb[i];
                out_info->width[i]             = mat->tex[i].width;
                out_info->height[i]            = mat->tex[i].height;
                out_info->mip_levels[i]        = mat->tex[i].mip_levels;
            }
            total_gpu += mat->tex[i].gpu_bytes;
        }
    }
    if (mat->has_meso && mat->meso_tex) {
        out_info->meso_tex          = mat->meso_tex.get();
        out_info->meso_width        = mat->meso_width;
        out_info->meso_height       = mat->meso_height;
        out_info->meso_tile_mm      = mat->meso_tile_mm;
        out_info->meso_normal_range = mat->meso_normal_range;
        total_gpu += mat->meso_tex.gpu_bytes;
    }
    out_info->gpu_bytes = total_gpu;
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_material_fill_targets(
    const s6k_dx12_material* mat,
    uint32_t                 target_layer,
    D3D12_RESOURCE_STATES    initial_state,
    D3D12_RESOURCE_STATES    final_state,
    s6k_dx12_bake_targets*   out_targets
) {
    if (!mat || !out_targets || target_layer >= mat->array_size) return S6K_ERR_INVALID_ARG;
    std::memset(out_targets, 0, sizeof(*out_targets));
    out_targets->struct_size = sizeof(s6k_dx12_bake_targets);

    s6k_dx12_texture_target* dsts[4] = {
        &out_targets->tex0, &out_targets->tex1, &out_targets->tex2, &out_targets->tex3
    };
    for (uint32_t i = 0u; i < 4u; ++i) {
        if (mat->tex[i]) {
            dsts[i]->resource      = mat->tex[i].get();
            dsts[i]->format        = mat->resource_format[i];
            dsts[i]->width         = mat->tex[i].width;
            dsts[i]->height        = mat->tex[i].height;
            dsts[i]->mip_levels    = mat->tex[i].mip_levels;
            dsts[i]->array_size    = mat->tex[i].array_size;
            dsts[i]->target_layer  = target_layer;
            dsts[i]->initial_state = initial_state;
            dsts[i]->final_state   = final_state;
        }
    }
    return S6K_OK;
}

S6K_API void s6k_dx12_material_destroy(s6k_dx12_material* mat) {
    if (!mat) return;
    for (uint32_t i = 0u; i < S6K_DX12_GLTF_MAX_SLOTS; ++i) {
        mat->tex[i].reset();
    }
    mat->meso_tex.reset();
    delete mat;
}

S6K_API s6k_status s6k_dx12_submit_bake(
    s6k_dx12_context*            ctx,
    s6k_dx12_frame_scratch*      scratch,
    const s6k_preset*            preset,
    const s6k_dx12_bake_options* opts,
    s6k_dx12_material**          out_material
) {
    using namespace s6k::dx12;

    if (!ctx || !scratch || !preset || !opts || !out_material) return S6K_ERR_INVALID_ARG;
    *out_material = nullptr;
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;

    uint32_t req_slots = 0u;
    s6k_status st = s6k_dx12_required_descriptor_slots(ctx, preset, opts, &req_slots);
    if (st != S6K_OK) return st;

    s6k_dx12_material* mat = nullptr;
    st = s6k_dx12_create_material_targets(ctx, preset, opts, &mat);
    if (st != S6K_OK) return st;

    s6k_dx12_bake_targets targets{};
    st = s6k_dx12_material_fill_targets(
        mat, opts->target_layer,
        D3D12_RESOURCE_STATE_COMMON,
        D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
        &targets
    );
    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat);
        return st;
    }

    ID3D12DescriptorHeap* heap = nullptr;
    st = scratch_ensure_standalone_heap(scratch, scratch->descriptors_used + req_slots + 64u, &heap);
    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat);
        return st;
    }

    {
        std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
        ID3D12GraphicsCommandList* cmd = nullptr;
        st = standalone_begin_cmd(ctx, &cmd);
        if (st == S6K_OK) {
            ID3D12DescriptorHeap* heaps[1] = { heap };
            cmd->SetDescriptorHeaps(1u, heaps);

            s6k_dx12_descriptor_slice slice{};
            slice.srv_uav_heap = heap;
            slice.base_slot    = 0u;
            slice.slot_count   = scratch->standalone_heap_capacity;

            st = s6k_dx12_record_bake(ctx, scratch, cmd, &slice, preset, opts, &targets);
            if (st == S6K_OK) {
                st = standalone_end_and_wait(ctx);
            } else {
                (void)cmd->Close();
            }
        }
    }

    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat);
        return st;
    }

    st = upload_material_meso_if_present(ctx, preset, mat);
    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat);
        return st;
    }

    (void)s6k_dx12_frame_scratch_reset(scratch);
    *out_material = mat;
    return S6K_OK;
}

// =========================================================================
// Standalone Subresource Readback & 0xA5-Padded Verified Upload Helpers
// =========================================================================
S6K_API s6k_status s6k_dx12_readback_subresource(
    s6k_dx12_context*     ctx,
    ID3D12Resource*       resource,
    DXGI_FORMAT           concrete_format,
    uint32_t              mip,
    uint32_t              layer,
    D3D12_RESOURCE_STATES current_state,
    uint8_t*              out_tight_bytes,
    size_t                out_capacity,
    size_t*               out_written_bytes
) {
    using namespace s6k::dx12;

    if (!ctx || !resource || !out_tight_bytes || !out_written_bytes) return S6K_ERR_INVALID_ARG;
    *out_written_bytes = 0u;
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;

    const D3D12_RESOURCE_DESC rd = resource->GetDesc();
    if (rd.Dimension != D3D12_RESOURCE_DIMENSION_TEXTURE2D) return S6K_ERR_INVALID_ARG;
    if (mip >= rd.MipLevels || layer >= rd.DepthOrArraySize) return S6K_ERR_INVALID_ARG;

    const DXGI_FORMAT copy_fmt = concrete_copy_format(concrete_format);
    const uint32_t mip_w = std::max<uint32_t>(1u, static_cast<uint32_t>(rd.Width) >> mip);
    const uint32_t mip_h = std::max<uint32_t>(1u, static_cast<uint32_t>(rd.Height) >> mip);
    const bool bc = is_bc_format(copy_fmt);
    const uint32_t bpu = format_bytes_per_unit(copy_fmt);
    if (bpu == 0u) return S6K_ERR_INVALID_ARG;

    const uint32_t fp_w = bc ? std::max<uint32_t>(4u, align_up_u32(mip_w, 4u)) : mip_w;
    const uint32_t fp_h = bc ? std::max<uint32_t>(4u, align_up_u32(mip_h, 4u)) : mip_h;

    D3D12_RESOURCE_DESC probe = rd;
    probe.Width            = fp_w;
    probe.Height           = fp_h;
    probe.MipLevels        = 1u;
    probe.DepthOrArraySize = 1u;
    probe.Format           = copy_fmt;

    D3D12_PLACED_SUBRESOURCE_FOOTPRINT fp{};
    UINT   num_rows = 0u;
    UINT64 row_bytes = 0u;
    UINT64 total_bytes = 0u;
    ctx->device->GetCopyableFootprints(&probe, 0u, 1u, 0u, &fp, &num_rows, &row_bytes, &total_bytes);
    if (num_rows == 0u || row_bytes == 0u || total_bytes == 0u) return S6K_ERR_API_FAILURE;

    const size_t tight_total = static_cast<size_t>(row_bytes) * static_cast<size_t>(num_rows);
    if (out_capacity < tight_total) return S6K_ERR_INVALID_ARG;

    TrackedResource rb;
    s6k_status st = create_buffer_resource(
        ctx, D3D12_HEAP_TYPE_READBACK, align_up(total_bytes, 256u),
        D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST,
        VramBucket::Transient, L"s6k_readback_subres", rb
    );
    if (st != S6K_OK) return st;

    // Pre-fill readback buffer with 0xA5 poison pattern to catch any partial/misaligned GPU writes!
    {
        void* p = nullptr;
        D3D12_RANGE rr{ 0u, 0u };
        if (SUCCEEDED(rb.get()->Map(0u, &rr, &p)) && p) {
            std::memset(p, 0xA5, static_cast<size_t>(align_up(total_bytes, 256u)));
            rb.get()->Unmap(0u, nullptr);
        }
    }

    const uint32_t sub = calc_subresource(mip, layer, static_cast<uint32_t>(rd.MipLevels));
    {
        std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
        ID3D12GraphicsCommandList* cmd = nullptr;
        st = standalone_begin_cmd(ctx, &cmd);
        if (st != S6K_OK) return st;

        BarrierBatch bb;
        bb.transition_raw(resource, sub, current_state, D3D12_RESOURCE_STATE_COPY_SOURCE);
        bb.flush(cmd);

        D3D12_TEXTURE_COPY_LOCATION src_loc{};
        src_loc.pResource        = resource;
        src_loc.Type             = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
        src_loc.SubresourceIndex = sub;

        D3D12_TEXTURE_COPY_LOCATION dst_loc{};
        dst_loc.pResource       = rb.get();
        dst_loc.Type            = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
        dst_loc.PlacedFootprint = fp;

        cmd->CopyTextureRegion(&dst_loc, 0u, 0u, 0u, &src_loc, nullptr);

        bb.transition_raw(resource, sub, D3D12_RESOURCE_STATE_COPY_SOURCE, current_state);
        bb.flush(cmd);

        st = standalone_end_and_wait(ctx);
        if (st != S6K_OK) return st;
    }

    void* mapped = nullptr;
    D3D12_RANGE rr{ 0u, static_cast<SIZE_T>(total_bytes) };
    const HRESULT hr = rb.get()->Map(0u, &rr, &mapped);
    if (FAILED(hr) || !mapped) return hresult_to_status(hr);

    const auto* src_u8 = static_cast<const uint8_t*>(mapped);
    for (UINT y = 0u; y < num_rows; ++y) {
        std::memcpy(
            out_tight_bytes + static_cast<size_t>(y) * static_cast<size_t>(row_bytes),
            src_u8 + static_cast<size_t>(y) * static_cast<size_t>(fp.Footprint.RowPitch),
            static_cast<size_t>(row_bytes)
        );
    }

    D3D12_RANGE wr{ 0u, 0u };
    rb.get()->Unmap(0u, &wr);
    *out_written_bytes = tight_total;
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_upload_subresource_padded(
    s6k_dx12_context*     ctx,
    ID3D12Resource*       resource,
    DXGI_FORMAT           concrete_format,
    uint32_t              mip,
    uint32_t              layer,
    D3D12_RESOURCE_STATES initial_state,
    D3D12_RESOURCE_STATES final_state,
    const uint8_t*        tight_bytes,
    size_t                tight_size,
    uint8_t               pad_byte
) {
    using namespace s6k::dx12;

    if (!ctx || !resource || !tight_bytes || tight_size == 0u) return S6K_ERR_INVALID_ARG;
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;

    const D3D12_RESOURCE_DESC rd = resource->GetDesc();
    if (rd.Dimension != D3D12_RESOURCE_DIMENSION_TEXTURE2D) return S6K_ERR_INVALID_ARG;
    if (mip >= rd.MipLevels || layer >= rd.DepthOrArraySize) return S6K_ERR_INVALID_ARG;

    const DXGI_FORMAT copy_fmt = concrete_copy_format(concrete_format);
    const uint32_t mip_w = std::max<uint32_t>(1u, static_cast<uint32_t>(rd.Width) >> mip);
    const uint32_t mip_h = std::max<uint32_t>(1u, static_cast<uint32_t>(rd.Height) >> mip);
    const bool bc = is_bc_format(copy_fmt);
    const uint32_t fp_w = bc ? std::max<uint32_t>(4u, align_up_u32(mip_w, 4u)) : mip_w;
    const uint32_t fp_h = bc ? std::max<uint32_t>(4u, align_up_u32(mip_h, 4u)) : mip_h;

    D3D12_RESOURCE_DESC probe = rd;
    probe.Width            = fp_w;
    probe.Height           = fp_h;
    probe.MipLevels        = 1u;
    probe.DepthOrArraySize = 1u;
    probe.Format           = copy_fmt;

    D3D12_PLACED_SUBRESOURCE_FOOTPRINT fp{};
    UINT   num_rows = 0u;
    UINT64 row_bytes = 0u;
    UINT64 total_bytes = 0u;
    ctx->device->GetCopyableFootprints(&probe, 0u, 1u, 0u, &fp, &num_rows, &row_bytes, &total_bytes);
    if (num_rows == 0u || row_bytes == 0u || tight_size < static_cast<size_t>(row_bytes) * num_rows) {
        return S6K_ERR_INVALID_ARG;
    }

    // Allocate staging UPLOAD buffer filled ENTIRELY with pad_byte (e.g. 0xA5), then copy only valid row bytes!
    const uint64_t alloc_bytes = align_up(static_cast<uint64_t>(fp.Footprint.RowPitch) * num_rows, 512u);
    TrackedResource up;
    s6k_status st = create_buffer_resource(
        ctx, D3D12_HEAP_TYPE_UPLOAD, alloc_bytes,
        D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_GENERIC_READ,
        VramBucket::Transient, L"s6k_padded_upload", up
    );
    if (st != S6K_OK) return st;

    {
        void* mapped = nullptr;
        D3D12_RANGE rr{ 0u, 0u };
        const HRESULT hr = up.get()->Map(0u, &rr, &mapped);
        if (FAILED(hr) || !mapped) return hresult_to_status(hr);
        auto* dst_u8 = static_cast<uint8_t*>(mapped);
        std::memset(dst_u8, pad_byte, static_cast<size_t>(alloc_bytes));
        for (UINT y = 0u; y < num_rows; ++y) {
            std::memcpy(
                dst_u8 + static_cast<size_t>(y) * static_cast<size_t>(fp.Footprint.RowPitch),
                tight_bytes + static_cast<size_t>(y) * static_cast<size_t>(row_bytes),
                static_cast<size_t>(row_bytes)
            );
        }
        up.get()->Unmap(0u, nullptr);
    }

    const uint32_t sub = calc_subresource(mip, layer, static_cast<uint32_t>(rd.MipLevels));
    std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
    ID3D12GraphicsCommandList* cmd = nullptr;
    st = standalone_begin_cmd(ctx, &cmd);
    if (st != S6K_OK) return st;

    BarrierBatch bb;
    bb.transition_raw(resource, sub, initial_state, D3D12_RESOURCE_STATE_COPY_DEST);
    bb.flush(cmd);

    st = record_verified_copy_buf_to_tex(
        ctx->device.get(), cmd,
        up.get(), alloc_bytes, 0u, fp.Footprint.RowPitch,
        resource, copy_fmt, mip, layer, static_cast<uint32_t>(rd.MipLevels),
        0u, 0u, mip_w, mip_h
    );
    if (st != S6K_OK) {
        (void)cmd->Close();
        return st;
    }

    bb.transition_raw(resource, sub, D3D12_RESOURCE_STATE_COPY_DEST, final_state);
    bb.flush(cmd);
    return standalone_end_and_wait(ctx);
}

// =========================================================================
// Standalone Asymmetric 2048^2 4-Tile / 512^2 Castaño Cutout Verification
// (Uses CopyBufferRegion 1,032 B / 1,024 B clears — ZERO second CPU UAV heap!)
// =========================================================================
S6K_API s6k_status s6k_dx12_run_cutout_verification(
    s6k_dx12_context*              ctx,
    s6k_dx12_frame_scratch*        scratch,
    uint32_t                       full_size,
    uint32_t                       tile_size,
    float                          alpha_cutoff,
    const uint8_t*                 rgba_albedo_full,
    const uint8_t*                 rgba_normal_full,
    const uint8_t*                 rgba_ext_full,
    uint32_t                       alpha_slot,
    uint32_t                       encode_bc7,
    s6k_dx12_cutout_4tile_result*  out_result,
    s6k_dx12_material**            out_basecolor_mat
) {
    using namespace s6k::dx12;

    if (!ctx || !scratch || !rgba_albedo_full || !rgba_normal_full || !rgba_ext_full || !out_result) {
        return S6K_ERR_INVALID_ARG;
    }
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;
    if (!is_power_of_two(full_size) || !is_power_of_two(tile_size) || tile_size > full_size || tile_size < 64u) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!is_finite_f32(alpha_cutoff) || alpha_cutoff < 0.0f || alpha_cutoff >= 1.0f) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint32_t tiles_per_axis = full_size / tile_size;
    if (tiles_per_axis != 1u && tiles_per_axis != 2u) return S6K_ERR_INVALID_ARG;
    if (encode_bc7 && !ctx->caps.supports_bc) return S6K_ERR_FEATURE_NOT_ENABLED;

    std::memset(out_result, 0, sizeof(*out_result));
    out_result->struct_size          = sizeof(s6k_dx12_cutout_4tile_result);
    out_result->bins256_preserved_ok = 1u;
    if (out_basecolor_mat) *out_basecolor_mat = nullptr;

    const float cutoff = (alpha_cutoff > 0.0f) ? alpha_cutoff : 0.5f;
    const uint32_t tile_mips = calc_mip_count(tile_size, tile_size);
    const uint32_t full_mips = calc_mip_count(full_size, full_size);

    // Allocate tile work textures (alb, nrm, extBox, extScaled) + alphaHist + alphaScale
    TrackedResource t_alb, t_nrm, t_ext_box, t_ext_sc;
    TrackedResource c_alb, c_nrm, c_ext_box, c_ext_sc;
    TrackedResource alpha_hist, alpha_scale;

    const D3D12_RESOURCE_FLAGS rw_flags = D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
    s6k_status st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, tile_size, tile_size, tile_mips, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_tile_alb", t_alb);
    if (st == S6K_OK) st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, tile_size, tile_size, tile_mips, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_tile_nrm", t_nrm);
    if (st == S6K_OK) st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, tile_size, tile_size, tile_mips, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_tile_extBox", t_ext_box);
    if (st == S6K_OK) st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, tile_size, tile_size, tile_mips, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_tile_extSc", t_ext_sc);
    if (st == S6K_OK) st = create_buffer_resource(ctx, D3D12_HEAP_TYPE_DEFAULT, 266240u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_alphaHist", alpha_hist);
    if (st == S6K_OK) st = create_buffer_resource(ctx, D3D12_HEAP_TYPE_DEFAULT, 256u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_alphaScale", alpha_scale);
    if (st != S6K_OK) return st;

    const uint32_t coarse_size = (tiles_per_axis == 2u) ? (full_size >> 2u) : tile_size;
    const uint32_t coarse_mips = calc_mip_count(coarse_size, coarse_size);
    if (tiles_per_axis == 2u) {
        st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, coarse_size, coarse_size, coarse_mips, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_coarse_alb", c_alb);
        if (st == S6K_OK) st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, coarse_size, coarse_size, coarse_mips, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_coarse_nrm", c_nrm);
        if (st == S6K_OK) st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, coarse_size, coarse_size, coarse_mips, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_coarse_extBox", c_ext_box);
        if (st == S6K_OK) st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, coarse_size, coarse_size, coarse_mips, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_coarse_extSc", c_ext_sc);
        if (st != S6K_OK) return st;
    }

    ID3D12DescriptorHeap* heap = nullptr;
    st = scratch_ensure_standalone_heap(scratch, 2048u, &heap);
    if (st != S6K_OK) return st;

    // Ensure upload arena can hold 3 full tiles + uniforms
    const uint32_t tile_pitch = align_up_u32(tile_size * 4u, static_cast<uint32_t>(kRowPitchAlign));
    const uint64_t tile_upload_bytes = static_cast<uint64_t>(tile_pitch) * tile_size;
    st = scratch_ensure_upload_capacity(scratch, tile_upload_bytes * 4u + 262144u);
    if (st != S6K_OK) return st;

    const int32_t pso_hist  = s6k_dx12_find_pso_index(S6K_KERNEL_ALPHA_HIST, S6K_SAMPLER_NONE);
    const int32_t pso_mip   = s6k_dx12_find_pso_index(S6K_KERNEL_MIP_JOINT_EXT, S6K_SAMPLER_NONE);
    const int32_t pso_solve = s6k_dx12_find_pso_index(S6K_KERNEL_ALPHA_SOLVE, S6K_SAMPLER_NONE);
    const int32_t pso_apply = s6k_dx12_find_pso_index(S6K_KERNEL_ALPHA_APPLY, S6K_SAMPLER_NONE);
    if (pso_hist < 0 || pso_mip < 0 || pso_solve < 0 || pso_apply < 0) return S6K_ERR_API_FAILURE;

    // Helper to pack BcnExtCfg (uint4 dims, float4 meta) into upload_arena
    auto push_bcn_cbv = [&](uint32_t d0, uint32_t d1, uint32_t d2, uint32_t d3, float m0, float m1, float m2, float m3) -> D3D12_GPU_VIRTUAL_ADDRESS {
        uint8_t* p = nullptr;
        D3D12_GPU_VIRTUAL_ADDRESS va = 0u;
        (void)scratch_alloc_upload(scratch, 256u, kCbvAlign, nullptr, &p, &va);
        std::memset(p, 0, 256u);
        uint32_t d[4] = { d0, d1, d2, d3 };
        float    m[4] = { m0, m1, m2, m3 };
        std::memcpy(p, d, 16u);
        std::memcpy(p + 16u, m, 16u);
        return va;
    };

    const uint32_t inc = ctx->caps.srv_uav_descriptor_size;
    const D3D12_CPU_DESCRIPTOR_HANDLE cpu_h0 = heap->GetCPUDescriptorHandleForHeapStart();
    const D3D12_GPU_DESCRIPTOR_HANDLE gpu_h0 = heap->GetGPUDescriptorHandleForHeapStart();
    auto cpu_slot = [&](uint32_t s) { D3D12_CPU_DESCRIPTOR_HANDLE h = cpu_h0; h.ptr += static_cast<SIZE_T>(s) * inc; return h; };
    auto gpu_slot = [&](uint32_t s) { D3D12_GPU_DESCRIPTOR_HANDLE h = gpu_h0; h.ptr += static_cast<UINT64>(s) * inc; return h; };

    // Step 1: Clear full alphaHist (263,200 B: bins[0..255] + ref[256..257] + Bayer sub-hist) ONCE via CopyBufferRegion
    {
        std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
        ID3D12GraphicsCommandList* cmd = nullptr;
        st = standalone_begin_cmd(ctx, &cmd);
        if (st != S6K_OK) return st;
        BarrierBatch bb;
        record_zero_clear_buffer(cmd, scratch, bb, alpha_hist, 0u, 263200u);
        bb.flush(cmd);
        st = standalone_end_and_wait(ctx);
        if (st != S6K_OK) return st;
    }

    // Track expected cumulative bins[256..257] on CPU to verify GPU preservation across every 1,024 B clear!
    uint32_t expected_pass_cum  = 0u;
    uint32_t expected_total_cum = 0u;

    // Step 2: Process each tile (1 tile for 512^2, or 4 tiles for 2048^2)
    for (uint32_t ty = 0u; ty < tiles_per_axis; ++ty) {
        for (uint32_t tx = 0u; tx < tiles_per_axis; ++tx) {
            const uint32_t tile_idx = ty * tiles_per_axis + tx;
            const uint32_t ox = tx * tile_size;
            const uint32_t oy = ty * tile_size;

            // Compute exact CPU mip-0 alpha pass count for this tile
            for (uint32_t y = 0u; y < tile_size; ++y) {
                for (uint32_t x = 0u; x < tile_size; ++x) {
                    const size_t idx = (static_cast<size_t>(oy + y) * full_size + (ox + x)) * 4u + alpha_slot;
                    const float a = static_cast<float>(rgba_ext_full[idx]) / 255.0f;
                    ++expected_total_cum;
                    if (a >= cutoff) ++expected_pass_cum;
                }
            }

            (void)s6k_dx12_frame_scratch_reset(scratch);
            uint32_t dcur = 0u;

            // Upload tile mip 0 for alb, nrm, extBox
            std::vector<uint8_t> tile_alb(static_cast<size_t>(tile_size) * tile_size * 4u);
            std::vector<uint8_t> tile_nrm(static_cast<size_t>(tile_size) * tile_size * 4u);
            std::vector<uint8_t> tile_ext(static_cast<size_t>(tile_size) * tile_size * 4u);
            for (uint32_t y = 0u; y < tile_size; ++y) {
                const size_t src_off = (static_cast<size_t>(oy + y) * full_size + ox) * 4u;
                const size_t dst_off = static_cast<size_t>(y) * tile_size * 4u;
                std::memcpy(tile_alb.data() + dst_off, rgba_albedo_full + src_off, tile_size * 4u);
                std::memcpy(tile_nrm.data() + dst_off, rgba_normal_full + src_off, tile_size * 4u);
                std::memcpy(tile_ext.data() + dst_off, rgba_ext_full + src_off, tile_size * 4u);
            }
            st = s6k_dx12_upload_subresource_padded(ctx, t_alb.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, t_alb.state_of(0u), D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, tile_alb.data(), tile_alb.size(), 0xA5u);
            if (st == S6K_OK) { t_alb.set_state(0u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE); }
            if (st == S6K_OK) st = s6k_dx12_upload_subresource_padded(ctx, t_nrm.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, t_nrm.state_of(0u), D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, tile_nrm.data(), tile_nrm.size(), 0xA5u);
            if (st == S6K_OK) { t_nrm.set_state(0u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE); }
            if (st == S6K_OK) st = s6k_dx12_upload_subresource_padded(ctx, t_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 0u, t_ext_box.state_of(0u), D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, tile_ext.data(), tile_ext.size(), 0xA5u);
            if (st == S6K_OK) { t_ext_box.set_state(0u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE); }
            if (st != S6K_OK) return st;

            {
                std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
                ID3D12GraphicsCommandList* cmd = nullptr;
                st = standalone_begin_cmd(ctx, &cmd);
                if (st != S6K_OK) return st;
                ID3D12DescriptorHeap* heaps[1] = { heap };
                cmd->SetDescriptorHeaps(1u, heaps);

                BarrierBatch bb;

                // 2A. Accumulate mip-0 reference coverage into alphaHist[256..257] (isRefMip0 = 1)
                bb.transition(t_ext_box, 0u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                bb.transition(alpha_hist, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                bb.flush(cmd);

                const uint32_t t_hist0 = dcur; dcur += 2u;
                write_srv_tex2d(ctx->device.get(), cpu_slot(t_hist0 + 0u), t_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 1u);
                write_uav_buffer(ctx->device.get(), cpu_slot(t_hist0 + 1u), alpha_hist.get(), 0u, 263200u, 4u);

                cmd->SetComputeRootSignature(ctx->root_sigs[pso_hist].get());
                cmd->SetPipelineState(ctx->psos[pso_hist].get());
                cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(tile_size, tile_size, alpha_slot, 1u, cutoff, 0.0f, 0.0f, 0.0f));
                cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_hist0));
                cmd->Dispatch(div_ceil_u32(tile_size, 8u), div_ceil_u32(tile_size, 8u), 1u);

                // 2B. Tile-local mips: for 2048^2 run mips 0->1 and 1->2 (2 steps -> 256^2 quadrant of 512^2 coarse!);
                //     for 512^2 (1 tile) run ALL mips 0 -> tile_mips-1!
                const uint32_t local_steps = (tiles_per_axis == 2u) ? 2u : (tile_mips - 1u);
                for (uint32_t m = 0u; m < local_steps; ++m) {
                    const uint32_t src_w = tile_size >> m;
                    const uint32_t dst_w = tile_size >> (m + 1u);

                    // cs_mip_joint_ext (mip m -> mip m+1)
                    bb.transition(t_alb, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(t_nrm, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(t_ext_box, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(t_alb, m + 1u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.transition(t_nrm, m + 1u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.transition(t_ext_box, m + 1u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.flush(cmd);

                    const uint32_t t_mip = dcur; dcur += 6u;
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_mip + 0u), t_alb.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_mip + 1u), t_nrm.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_mip + 2u), t_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_mip + 3u), t_alb.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m + 1u);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_mip + 4u), t_nrm.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m + 1u);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_mip + 5u), t_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m + 1u);

                    cmd->SetComputeRootSignature(ctx->root_sigs[pso_mip].get());
                    cmd->SetPipelineState(ctx->psos[pso_mip].get());
                    cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(dst_w, dst_w, src_w, src_w, static_cast<float>(alpha_slot), cutoff, 0.0f, 0.0f));
                    cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_mip));
                    cmd->Dispatch(div_ceil_u32(dst_w, 8u), div_ceil_u32(dst_w, 8u), 1u);

                    // TWO-RANGE PARTIAL CLEAR via CopyBufferRegion — clears bins[0..255] & Bayer sub-hist while preserving bins[256..257]!
                    record_zero_clear_buffer(cmd, scratch, bb, alpha_hist, 0u, 1024u);
                    record_zero_clear_buffer(cmd, scratch, bb, alpha_hist, 1056u, 262144u);

                    // cs_alpha_hist on mip m+1 (isRefMip0 = 0)
                    bb.transition(t_ext_box, m + 1u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(alpha_hist, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.flush(cmd);

                    const uint32_t t_h = dcur; dcur += 2u;
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_h + 0u), t_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m + 1u, 1u);
                    write_uav_buffer(ctx->device.get(), cpu_slot(t_h + 1u), alpha_hist.get(), 0u, 263200u, 4u);

                    cmd->SetComputeRootSignature(ctx->root_sigs[pso_hist].get());
                    cmd->SetPipelineState(ctx->psos[pso_hist].get());
                    cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(dst_w, dst_w, alpha_slot, 0u, cutoff, 0.0f, 0.0f, 0.0f));
                    cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_h));
                    cmd->Dispatch(div_ceil_u32(dst_w, 8u), div_ceil_u32(dst_w, 8u), 1u);

                    // cs_alpha_solve (1x1x1)
                    bb.uav(alpha_hist.get());
                    bb.transition(alpha_scale, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.flush(cmd);

                    const uint32_t t_s = dcur; dcur += 2u;
                    write_uav_buffer(ctx->device.get(), cpu_slot(t_s + 0u), alpha_hist.get(), 0u, 263200u, 4u);
                    write_uav_buffer(ctx->device.get(), cpu_slot(t_s + 1u), alpha_scale.get(), 0u, 32u, 16u);

                    cmd->SetComputeRootSignature(ctx->root_sigs[pso_solve].get());
                    cmd->SetPipelineState(ctx->psos[pso_solve].get());
                    cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(dst_w * dst_w, 0u, 0u, 0u, cutoff, 0.5f, 4.0f, 0.5f));
                    cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_s));
                    cmd->Dispatch(1u, 1u, 1u);

                    // cs_alpha_apply (t_ext_box mip m+1 -> t_ext_sc mip m+1)
                    bb.uav(alpha_scale.get());
                    bb.transition(t_ext_sc, m + 1u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.flush(cmd);

                    const uint32_t t_a = dcur; dcur += 3u;
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_a + 0u), t_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m + 1u, 1u);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_a + 1u), t_ext_sc.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m + 1u);
                    write_uav_buffer(ctx->device.get(), cpu_slot(t_a + 2u), alpha_scale.get(), 0u, 32u, 16u);

                    cmd->SetComputeRootSignature(ctx->root_sigs[pso_apply].get());
                    cmd->SetPipelineState(ctx->psos[pso_apply].get());
                    cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(dst_w, dst_w, alpha_slot, 0u, cutoff, 0.0f, 0.0f, 0.0f));
                    cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_a));
                    cmd->Dispatch(div_ceil_u32(dst_w, 8u), div_ceil_u32(dst_w, 8u), 1u);
                }

                // For 2048^2 4-tile mode, copy tile mip 2 (256^2) into quadrant (tx*256, ty*256) of 512^2 coarse!
                if (tiles_per_axis == 2u) {
                    const uint32_t qdim = tile_size >> 2u; // 256
                    auto copy_quad = [&](TrackedResource& src_t, TrackedResource& dst_c) {
                        bb.transition(src_t, 2u, D3D12_RESOURCE_STATE_COPY_SOURCE);
                        bb.transition(dst_c, 0u, D3D12_RESOURCE_STATE_COPY_DEST);
                        bb.flush(cmd);
                        D3D12_TEXTURE_COPY_LOCATION sl{};
                        sl.pResource = src_t.get(); sl.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX; sl.SubresourceIndex = 2u;
                        D3D12_TEXTURE_COPY_LOCATION dl{};
                        dl.pResource = dst_c.get(); dl.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX; dl.SubresourceIndex = 0u;
                        D3D12_BOX box{ 0u, 0u, 0u, qdim, qdim, 1u };
                        cmd->CopyTextureRegion(&dl, tx * qdim, ty * qdim, 0u, &sl, &box);
                    };
                    copy_quad(t_alb, c_alb);
                    copy_quad(t_nrm, c_nrm);
                    copy_quad(t_ext_box, c_ext_box);
                }

                st = standalone_end_and_wait(ctx);
                if (st != S6K_OK) return st;
            }

            // Read back alphaHist[256..257] and alphaScale[0] after this tile to prove preservation!
            uint32_t hist_tail[2] = { 0u, 0u };
            float    scale_f4[4]  = { 0.0f, 0.0f, 0.0f, 0.0f };
            st = standalone_readback_buffer(ctx, alpha_hist, 256u * 4u, 8u, hist_tail);
            if (st != S6K_OK) return st;
            st = standalone_readback_buffer(ctx, alpha_scale, 0u, 16u, scale_f4);
            if (st != S6K_OK) return st;

            if (hist_tail[0] != expected_pass_cum || hist_tail[1] != expected_total_cum) {
                out_result->bins256_preserved_ok = 0u;
            }
            out_result->tile_local_scales[tile_idx] = scale_f4[0];
            out_result->final_bins256 = hist_tail[0];
            out_result->final_bins257 = hist_tail[1];
            if (tiles_per_axis == 1u) {
                out_result->final_small_mip_scale = scale_f4[0];
            }
        }
    }

    // Step 3: For 2048^2 4-tile mode, solve global coarse mip 2 (512^2) down to 1x1 using preserved bins[256..257]!
    if (tiles_per_axis == 2u) {
        (void)s6k_dx12_frame_scratch_reset(scratch);
        uint32_t dcur = 0u;
        {
            std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
            ID3D12GraphicsCommandList* cmd = nullptr;
            st = standalone_begin_cmd(ctx, &cmd);
            if (st != S6K_OK) return st;
            ID3D12DescriptorHeap* heaps[1] = { heap };
            cmd->SetDescriptorHeaps(1u, heaps);

            BarrierBatch bb;
            // Solve & apply on coarse mip 0 (global mip 2 = 512^2) first, then downsample mip 0..coarse_mips-2
            for (uint32_t cm = 0u; cm < coarse_mips; ++cm) {
                const uint32_t w = coarse_size >> cm;
                if (cm > 0u) {
                    const uint32_t sw = coarse_size >> (cm - 1u);
                    bb.transition(c_alb, cm - 1u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(c_nrm, cm - 1u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(c_ext_box, cm - 1u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(c_alb, cm, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.transition(c_nrm, cm, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.transition(c_ext_box, cm, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.flush(cmd);

                    const uint32_t t_m = dcur; dcur += 6u;
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_m + 0u), c_alb.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm - 1u, 1u);
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_m + 1u), c_nrm.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm - 1u, 1u);
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_m + 2u), c_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm - 1u, 1u);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_m + 3u), c_alb.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_m + 4u), c_nrm.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_m + 5u), c_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm);

                    cmd->SetComputeRootSignature(ctx->root_sigs[pso_mip].get());
                    cmd->SetPipelineState(ctx->psos[pso_mip].get());
                    cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(w, w, sw, sw, static_cast<float>(alpha_slot), cutoff, 0.0f, 0.0f));
                    cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_m));
                    cmd->Dispatch(div_ceil_u32(w, 8u), div_ceil_u32(w, 8u), 1u);
                }

                // Two-range partial clear via CopyBufferRegion (bins[256..257] preserved!)
                record_zero_clear_buffer(cmd, scratch, bb, alpha_hist, 0u, 1024u);
                record_zero_clear_buffer(cmd, scratch, bb, alpha_hist, 1056u, 262144u);

                bb.transition(c_ext_box, cm, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                bb.transition(alpha_hist, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                bb.flush(cmd);

                const uint32_t t_h = dcur; dcur += 2u;
                write_srv_tex2d(ctx->device.get(), cpu_slot(t_h + 0u), c_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm, 1u);
                write_uav_buffer(ctx->device.get(), cpu_slot(t_h + 1u), alpha_hist.get(), 0u, 263200u, 4u);

                cmd->SetComputeRootSignature(ctx->root_sigs[pso_hist].get());
                cmd->SetPipelineState(ctx->psos[pso_hist].get());
                cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(w, w, alpha_slot, 0u, cutoff, 0.0f, 0.0f, 0.0f));
                cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_h));
                cmd->Dispatch(div_ceil_u32(w, 8u), div_ceil_u32(w, 8u), 1u);

                bb.uav(alpha_hist.get());
                bb.transition(alpha_scale, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                bb.flush(cmd);

                const uint32_t t_s = dcur; dcur += 2u;
                write_uav_buffer(ctx->device.get(), cpu_slot(t_s + 0u), alpha_hist.get(), 0u, 263200u, 4u);
                write_uav_buffer(ctx->device.get(), cpu_slot(t_s + 1u), alpha_scale.get(), 0u, 32u, 16u);

                cmd->SetComputeRootSignature(ctx->root_sigs[pso_solve].get());
                cmd->SetPipelineState(ctx->psos[pso_solve].get());
                cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(w * w, 0u, 0u, 0u, cutoff, 0.5f, 4.0f, 0.5f));
                cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_s));
                cmd->Dispatch(1u, 1u, 1u);

                bb.uav(alpha_scale.get());
                bb.transition(c_ext_sc, cm, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                bb.flush(cmd);

                const uint32_t t_a = dcur; dcur += 3u;
                write_srv_tex2d(ctx->device.get(), cpu_slot(t_a + 0u), c_ext_box.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm, 1u);
                write_uav_tex2d(ctx->device.get(), cpu_slot(t_a + 1u), c_ext_sc.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm);
                write_uav_buffer(ctx->device.get(), cpu_slot(t_a + 2u), alpha_scale.get(), 0u, 32u, 16u);

                cmd->SetComputeRootSignature(ctx->root_sigs[pso_apply].get());
                cmd->SetPipelineState(ctx->psos[pso_apply].get());
                cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(w, w, alpha_slot, 0u, cutoff, 0.0f, 0.0f, 0.0f));
                cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_a));
                cmd->Dispatch(div_ceil_u32(w, 8u), div_ceil_u32(w, 8u), 1u);
            }

            st = standalone_end_and_wait(ctx);
            if (st != S6K_OK) return st;
        }

        // Verify bins[256..257] STILL preserved after ALL 18 partial 1,024 B clears & check final 1x1 alphaScale == 1.0f!
        uint32_t hist_tail[2] = { 0u, 0u };
        float    scale_f4[4]  = { 0.0f, 0.0f, 0.0f, 0.0f };
        st = standalone_readback_buffer(ctx, alpha_hist, 256u * 4u, 8u, hist_tail);
        if (st != S6K_OK) return st;
        st = standalone_readback_buffer(ctx, alpha_scale, 0u, 16u, scale_f4);
        if (st != S6K_OK) return st;

        if (hist_tail[0] != expected_pass_cum || hist_tail[1] != expected_total_cum) {
            out_result->bins256_preserved_ok = 0u;
        }
        out_result->final_bins256         = hist_tail[0];
        out_result->final_bins257         = hist_tail[1];
        out_result->final_small_mip_scale = scale_f4[0];

        // Read back coarse scaled mips to compute exact coverage per coarse mip!
        out_result->coarse_mip_count = std::min<uint32_t>(coarse_mips, 12u);
        for (uint32_t cm = 0u; cm < out_result->coarse_mip_count; ++cm) {
            const uint32_t w = coarse_size >> cm;
            std::vector<uint8_t> px(static_cast<size_t>(w) * w * 4u);
            size_t got = 0u;
            st = s6k_dx12_readback_subresource(ctx, c_ext_sc.get(), DXGI_FORMAT_R8G8B8A8_UNORM, cm, 0u, c_ext_sc.state_of(cm), px.data(), px.size(), &got);
            if (st != S6K_OK) return st;
            uint32_t pass = 0u;
            const uint32_t tot = w * w;
            for (uint32_t p = 0u; p < tot; ++p) {
                if (static_cast<float>(px[static_cast<size_t>(p) * 4u + alpha_slot]) / 255.0f >= cutoff) ++pass;
            }
            out_result->coarse_mip_coverages[cm] = static_cast<float>(pass) / static_cast<float>(tot);
        }
    } else {
        // 512^2 single-tile mode: measure exact coverage across all mips 0..full_mips-1!
        out_result->coarse_mip_count = std::min<uint32_t>(full_mips, 12u);
        for (uint32_t m = 0u; m < out_result->coarse_mip_count; ++m) {
            const uint32_t w = full_size >> m;
            TrackedResource& src = (m == 0u) ? t_ext_box : t_ext_sc;
            std::vector<uint8_t> px(static_cast<size_t>(w) * w * 4u);
            size_t got = 0u;
            st = s6k_dx12_readback_subresource(ctx, src.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 0u, src.state_of(m), px.data(), px.size(), &got);
            if (st != S6K_OK) return st;
            uint32_t pass = 0u;
            const uint32_t tot = w * w;
            for (uint32_t p = 0u; p < tot; ++p) {
                if (static_cast<float>(px[static_cast<size_t>(p) * 4u + alpha_slot]) / 255.0f >= cutoff) ++pass;
            }
            out_result->coarse_mip_coverages[m] = static_cast<float>(pass) / static_cast<float>(tot);
        }

        // Optional BC7 baseColor output for 512^2 cutout check
        if (encode_bc7 && out_basecolor_mat) {
            const int32_t pso_pack = s6k_dx12_find_pso_index(S6K_KERNEL_PACK_GLTF_PBR, S6K_SAMPLER_NONE);
            const int32_t pso_bcn  = s6k_dx12_find_pso_index(S6K_KERNEL_ENCODE_BCN_PAIR, S6K_SAMPLER_NONE);
            if (pso_pack < 0 || pso_bcn < 0) return S6K_ERR_API_FAILURE;

            std::unique_ptr<s6k_dx12_material> bc_mat(new (std::nothrow) s6k_dx12_material());
            if (!bc_mat) return S6K_ERR_OUT_OF_HOST_MEMORY;
            bc_mat->ctx        = ctx;
            bc_mat->array_size = 1u;
            bc_mat->texture_count = 1u;
            st = create_tex2d_resource(ctx, DXGI_FORMAT_BC7_TYPELESS, full_size, full_size, full_mips, 1u, D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COMMON, VramBucket::ResidentTexture, L"s6k_cut_bc7_baseColor", bc_mat->tex[0]);
            if (st != S6K_OK) return st;
            bc_mat->resource_format[0]   = DXGI_FORMAT_BC7_TYPELESS;
            bc_mat->srv_format_linear[0] = DXGI_FORMAT_BC7_UNORM;
            bc_mat->srv_format_srgb[0]   = DXGI_FORMAT_BC7_UNORM_SRGB;

            TrackedResource g0, g1, g2, stage0;
            const uint32_t b0_pitch = align_up_u32((full_size >> 2u) * 16u, static_cast<uint32_t>(kRowPitchAlign));
            const uint64_t stage_bytes = static_cast<uint64_t>(b0_pitch) * (full_size >> 2u);
            st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, full_size, full_size, 1u, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_g0", g0);
            if (st == S6K_OK) st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, full_size, full_size, 1u, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_g1", g1);
            if (st == S6K_OK) st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, full_size, full_size, 1u, 1u, rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_g2", g2);
            if (st == S6K_OK) st = create_buffer_resource(ctx, D3D12_HEAP_TYPE_DEFAULT, std::max<uint64_t>(stage_bytes, 4096u), rw_flags, D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_cut_stage0", stage0);
            if (st != S6K_OK) return st;

            (void)s6k_dx12_frame_scratch_reset(scratch);
            uint32_t dcur = 0u;
            {
                std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
                ID3D12GraphicsCommandList* cmd = nullptr;
                st = standalone_begin_cmd(ctx, &cmd);
                if (st != S6K_OK) return st;
                ID3D12DescriptorHeap* heaps[1] = { heap };
                cmd->SetDescriptorHeaps(1u, heaps);

                BarrierBatch bb;
                // Packed v5 slots: metSlot=0 (enc=1), thkSlot=-1 (enc=0), opaSlot=alpha_slot (enc=alpha_slot+1), aniSlot=-1 (enc=0)
                const uint32_t packed_slots = 1u | ((alpha_slot + 1u) << 8u);
                for (uint32_t m = 0u; m < full_mips; ++m) {
                    const uint32_t mw = full_size >> m;
                    TrackedResource& ext_src = (m == 0u) ? t_ext_box : t_ext_sc;

                    bb.transition(t_alb, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(t_nrm, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(ext_src, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(g0, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.transition(g1, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.transition(g2, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.flush(cmd);

                    const uint32_t t_p = dcur; dcur += 6u;
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_p + 0u), t_alb.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_p + 1u), t_nrm.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_p + 2u), ext_src.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_p + 3u), g0.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_p + 4u), g1.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u);
                    write_uav_tex2d(ctx->device.get(), cpu_slot(t_p + 5u), g2.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u);

                    uint8_t* p = nullptr;
                    D3D12_GPU_VIRTUAL_ADDRESS va_pack = 0u;
                    (void)scratch_alloc_upload(scratch, 256u, kCbvAlign, nullptr, &p, &va_pack);
                    std::memset(p, 0, 256u);
                    uint32_t dims_p[4]  = { mw, mw, 0u, 0u };
                    uint32_t flags_p[4] = { packed_slots, 0u, 0u, 1u };
                    std::memcpy(p, dims_p, 16u);
                    std::memcpy(p + 16u, flags_p, 16u);

                    cmd->SetComputeRootSignature(ctx->root_sigs[pso_pack].get());
                    cmd->SetPipelineState(ctx->psos[pso_pack].get());
                    cmd->SetComputeRootConstantBufferView(0u, va_pack);
                    cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_p));
                    cmd->Dispatch(div_ceil_u32(mw, 8u), div_ceil_u32(mw, 8u), 1u);

                    // Encode g0 -> BC7 (tex0Mode5Alpha = 32, skipTex1 = 8, enableMode5 = 1)
                    const uint32_t bx = std::max<uint32_t>(1u, div_ceil_u32(mw, 4u));
                    const uint32_t by = bx;
                    const uint32_t rp = align_up_u32(bx * 16u, static_cast<uint32_t>(kRowPitchAlign));
                    const uint32_t stride_vec4 = rp / 16u;

                    bb.transition(g0, 0u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(stage0, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.flush(cmd);

                    const uint32_t t_e = dcur; dcur += 4u;
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_e + 0u), g0.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 1u);
                    write_srv_tex2d(ctx->device.get(), cpu_slot(t_e + 1u), ctx->dummy_tex2d_rgba8.get(), DXGI_FORMAT_R8G8B8A8_UNORM, 0u, 1u);
                    write_uav_buffer(ctx->device.get(), cpu_slot(t_e + 2u), stage0.get(), 0u, stage0.size_bytes, 16u);
                    write_uav_buffer(ctx->device.get(), cpu_slot(t_e + 3u), ctx->dummy_uav_buf_16.get(), 0u, 256u, 16u);

                    cmd->SetComputeRootSignature(ctx->root_sigs[pso_bcn].get());
                    cmd->SetPipelineState(ctx->psos[pso_bcn].get());
                    cmd->SetComputeRootConstantBufferView(0u, push_bcn_cbv(mw, mw, stride_vec4, 1u | 8u | 32u, 0.0f, 0.0f, 0.0f, 0.0f));
                    cmd->SetComputeRootDescriptorTable(1u, gpu_slot(t_e));
                    cmd->Dispatch(div_ceil_u32(bx, 8u), div_ceil_u32(by, 8u), 1u);

                    // Staging UAV -> COPY_SOURCE -> BC7_TYPELESS COPY_DEST via verified CopyTextureRegion!
                    bb.transition(stage0, 0u, D3D12_RESOURCE_STATE_COPY_SOURCE);
                    bb.transition(bc_mat->tex[0], m, D3D12_RESOURCE_STATE_COPY_DEST);
                    bb.flush(cmd);

                    st = record_verified_copy_buf_to_tex(
                        ctx->device.get(), cmd,
                        stage0.get(), stage0.size_bytes, 0u, rp,
                        bc_mat->tex[0].get(), DXGI_FORMAT_BC7_UNORM,
                        m, 0u, full_mips, 0u, 0u, mw, mw
                    );
                    if (st != S6K_OK) {
                        (void)cmd->Close();
                        return st;
                    }
                    bb.transition(bc_mat->tex[0], m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
                    bb.flush(cmd);
                }

                st = standalone_end_and_wait(ctx);
                if (st != S6K_OK) return st;
            }
            *out_basecolor_mat = bc_mat.release();
        }
    }

    (void)s6k_dx12_frame_scratch_reset(scratch);
    return S6K_OK;
}

// =========================================================================
// Rev-3 Extended Public C11 APIs: glTF PBR (8-slot), Pack Aux, RGBA8 Encode,
// Raw ASTC 4x4, Anti-Repeat, Living Preview, Passthrough/Normal-Rescale,
// Multi-Slot Detail Atlas, & Cutout Diagnostic Readback
// =========================================================================

S6K_API void s6k_dx12_gltf_options_default(s6k_dx12_gltf_options* out_opts) {
    if (!out_opts) return;
    std::memset(out_opts, 0, sizeof(*out_opts));
    out_opts->struct_size           = sizeof(s6k_dx12_gltf_options);
    out_opts->size                  = 1024u;
    out_opts->compression           = S6K_DX12_COMPRESSION_AUTO;
    out_opts->bake_mode             = S6K_DX12_BAKE_MODE_AUTO;
    out_opts->tile_size             = 0u;
    out_opts->seed_offset           = 0u;
    out_opts->generate_mips         = 1u;
    out_opts->linear_albedo_mips    = 0u;
    out_opts->bc5_normal            = 0u;
    out_opts->emit_occlusion        = 0u;
    out_opts->emit_height           = 0u;
    out_opts->emit_thickness        = 1u;
    out_opts->emit_emissive         = 1u;
    out_opts->emit_aniso            = 1u;
    out_opts->has_detail_strength   = 0u;
    out_opts->fallback_metallic     = 0.0f;
    out_opts->fallback_thickness    = 0.0f;
    out_opts->normal_range          = 1.0f;
    out_opts->detail_strength       = 1.0f;
    out_opts->alpha_cutoff_override = 0.0f;
    out_opts->target_layer          = 0u;
    out_opts->array_layers          = 1u;
}

S6K_API s6k_status s6k_dx12_required_gltf_pbr_slots(
    const s6k_dx12_context*      ctx,
    const s6k_preset*            preset,
    const s6k_dx12_gltf_options* opts,
    uint32_t*                    out_slots
) {
    using namespace s6k::dx12;
    if (!ctx || !preset || !opts || !out_slots) return S6K_ERR_INVALID_ARG;
    *out_slots = 0u;
    s6k_physical_plan* phys = nullptr;
    const s6k_status st = build_dx12_physical_plan_for_gltf(ctx, preset, opts, nullptr, &phys);
    if (st != S6K_OK) return st;
    *out_slots = phys->required_dx12_descriptor_slots;
    s6k_physical_plan_free(phys);
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_create_gltf_material_targets(
    s6k_dx12_context*            ctx,
    const s6k_preset*            preset,
    const s6k_dx12_gltf_options* opts,
    s6k_dx12_material**          out_material
) {
    using namespace s6k::dx12;
    if (!ctx || !preset || !opts || !out_material) return S6K_ERR_INVALID_ARG;
    *out_material = nullptr;
    if (opts->struct_size != sizeof(s6k_dx12_gltf_options) &&
        opts->struct_size != S6K_DX12_GLTF_OPTIONS_SIZE_V70) {
        return S6K_ERR_INVALID_ARG;
    }

    const uint32_t size = (opts->size > 0u) ? opts->size : 1024u;
    if (!is_power_of_two(size) || size < 64u || size > 4096u) return S6K_ERR_INVALID_ARG;
    if (opts->bake_mode > S6K_DX12_BAKE_MODE_MONOLITHIC ||
        static_cast<uint32_t>(opts->compression) > static_cast<uint32_t>(S6K_DX12_COMPRESSION_ASTC)) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!is_finite_f32(opts->normal_range) || !is_finite_f32(opts->alpha_cutoff_override) ||
        !is_finite_f32(opts->fallback_metallic) || !is_finite_f32(opts->fallback_thickness) ||
        !is_finite_f32(opts->detail_strength) ||
        opts->normal_range < 0.0f ||
        opts->alpha_cutoff_override < 0.0f || opts->alpha_cutoff_override >= 1.0f) {
        return S6K_ERR_INVALID_ARG;
    }
    if (opts->target_layer == UINT32_MAX ||
        (opts->array_layers > 0u && opts->target_layer >= opts->array_layers)) {
        return S6K_ERR_INVALID_ARG;
    }

    const uint32_t mips = opts->generate_mips ? calc_mip_count(size, size) : 1u;
    const uint32_t array_size = std::max<uint32_t>(
        std::max<uint32_t>(1u, opts->array_layers),
        opts->target_layer + 1u
    );

    bool use_bc = false;
    if (opts->compression == S6K_DX12_COMPRESSION_BC) {
        if (!ctx->caps.supports_bc) return S6K_ERR_FEATURE_NOT_ENABLED;
        use_bc = true;
    } else if (opts->compression == S6K_DX12_COMPRESSION_AUTO) {
        use_bc = (ctx->caps.supports_bc != 0u);
    } else if (opts->compression == S6K_DX12_COMPRESSION_ASTC) {
        return S6K_ERR_FEATURE_NOT_ENABLED;
    }

    const s6k_channel_slots& slots = preset_channel_slots(preset);
    const bool has_thickness = (slots.thickness_slot >= 0);
    const bool has_emissive  = (slots.emissive_mode != S6K_EMISSIVE_NONE && slots.emissive_slot >= 0);
    const bool has_aniso     = (slots.aniso_slot >= 0);

    std::unique_ptr<s6k_dx12_material> mat(new (std::nothrow) s6k_dx12_material());
    if (!mat) return S6K_ERR_OUT_OF_HOST_MEMORY;
    mat->ctx           = ctx;
    mat->array_size    = array_size;
    mat->channel_mask  = slots.channel_mask;
    mat->emissive_mode = slots.emissive_mode;
    mat->alpha_cutoff  = (opts->alpha_cutoff_override > 0.0f)
        ? opts->alpha_cutoff_override
        : (preset->has_ntcb ? preset->ntcb.alpha_cutoff : preset->ncap.alpha_cutoff);
    if (mat->alpha_cutoff <= 0.0f) mat->alpha_cutoff = 0.5f;
    mat->emissive_intensity = has_emissive
        ? (preset->has_ntcb ? preset->ntcb.emissive_intensity : preset->ncap.emissive_intensity)
        : 0.0f;

    const DXGI_FORMAT fmt_typeless = use_bc ? DXGI_FORMAT_BC7_TYPELESS   : DXGI_FORMAT_R8G8B8A8_TYPELESS;
    const DXGI_FORMAT fmt_lin      = use_bc ? DXGI_FORMAT_BC7_UNORM      : DXGI_FORMAT_R8G8B8A8_UNORM;
    const DXGI_FORMAT fmt_srgb     = use_bc ? DXGI_FORMAT_BC7_UNORM_SRGB : DXGI_FORMAT_R8G8B8A8_UNORM_SRGB;
    const DXGI_FORMAT fmt_nrm      = (use_bc && opts->bc5_normal) ? DXGI_FORMAT_BC5_UNORM : fmt_lin;

    auto mk_slot_fmt = [&](uint32_t s, DXGI_FORMAT rf, DXGI_FORMAT slin, DXGI_FORMAT ssrgb, const wchar_t* name) -> s6k_status {
        const D3D12_RESOURCE_FLAGS fl = is_bc_format(rf) ? D3D12_RESOURCE_FLAG_NONE : D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
        const s6k_status st = create_tex2d_resource(
            ctx, rf, size, size, mips, array_size, fl,
            D3D12_RESOURCE_STATE_COMMON, VramBucket::ResidentTexture, name, mat->tex[s]
        );
        if (st != S6K_OK) return st;
        mat->resource_format[s]   = rf;
        mat->srv_format_linear[s] = slin;
        mat->srv_format_srgb[s]   = ssrgb;
        mat->slot_present_mask   |= (1u << s);
        mat->texture_count       += 1u;
        return S6K_OK;
    };

    auto mk_slot = [&](uint32_t s, bool allow_srgb, const wchar_t* name) -> s6k_status {
        const DXGI_FORMAT rf = allow_srgb ? fmt_typeless : fmt_lin;
        return mk_slot_fmt(s, rf, fmt_lin, allow_srgb ? fmt_srgb : DXGI_FORMAT_UNKNOWN, name);
    };

    s6k_status st = mk_slot(0u, true, L"s6k_gltf_baseColor");
    if (st == S6K_OK) st = mk_slot_fmt(1u, fmt_nrm, fmt_nrm, DXGI_FORMAT_UNKNOWN, L"s6k_gltf_normal");
    if (st == S6K_OK) st = mk_slot(2u, false, L"s6k_gltf_orm");
    if (st == S6K_OK && opts->emit_occlusion) st = mk_slot(3u, false, L"s6k_gltf_occlusion");
    if (st == S6K_OK && opts->emit_height) st = mk_slot(4u, false, L"s6k_gltf_height");
    if (st == S6K_OK && opts->emit_thickness && has_thickness) st = mk_slot(5u, false, L"s6k_gltf_thickness");
    if (st == S6K_OK && opts->emit_emissive && has_emissive) st = mk_slot(6u, true, L"s6k_gltf_emissive");
    if (st == S6K_OK && opts->emit_aniso && has_aniso) st = mk_slot(7u, false, L"s6k_gltf_aniso");
    if (st == S6K_OK) st = create_material_meso_if_present(ctx, preset, mat.get());

    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat.release());
        return st;
    }
    *out_material = mat.release();
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_material_get_gltf_info(
    const s6k_dx12_material*     mat,
    s6k_dx12_gltf_material_info* out_info
) {
    if (!mat || !out_info) return S6K_ERR_INVALID_ARG;
    std::memset(out_info, 0, sizeof(*out_info));
    out_info->struct_size        = sizeof(s6k_dx12_gltf_material_info);
    out_info->array_size         = mat->array_size;
    out_info->slot_present_mask  = mat->slot_present_mask;
    out_info->texture_count      = mat->texture_count;
    out_info->channel_mask       = mat->channel_mask;
    out_info->emissive_mode      = mat->emissive_mode;
    out_info->alpha_cutoff       = mat->alpha_cutoff;
    out_info->emissive_intensity = mat->emissive_intensity;
    uint64_t total_gpu = 0u;
    for (uint32_t i = 0u; i < S6K_DX12_GLTF_MAX_SLOTS; ++i) {
        if (mat->tex[i]) {
            out_info->tex[i]               = mat->tex[i].get();
            out_info->resource_format[i]   = mat->resource_format[i];
            out_info->srv_format_linear[i] = mat->srv_format_linear[i];
            out_info->srv_format_srgb[i]   = mat->srv_format_srgb[i];
            out_info->width[i]             = mat->tex[i].width;
            out_info->height[i]            = mat->tex[i].height;
            out_info->mip_levels[i]        = mat->tex[i].mip_levels;
            total_gpu += mat->tex[i].gpu_bytes;
        }
    }
    if (mat->has_meso && mat->meso_tex) {
        out_info->meso_tex          = mat->meso_tex.get();
        out_info->meso_width        = mat->meso_width;
        out_info->meso_height       = mat->meso_height;
        out_info->meso_tile_mm      = mat->meso_tile_mm;
        out_info->meso_normal_range = mat->meso_normal_range;
        total_gpu += mat->meso_tex.gpu_bytes;
    }
    out_info->gpu_bytes = total_gpu;
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_material_fill_gltf_targets(
    const s6k_dx12_material* mat,
    uint32_t                 target_layer,
    D3D12_RESOURCE_STATES    initial_state,
    D3D12_RESOURCE_STATES    final_state,
    s6k_dx12_gltf_targets*   out_targets
) {
    if (!mat || !out_targets || target_layer >= mat->array_size) return S6K_ERR_INVALID_ARG;
    std::memset(out_targets, 0, sizeof(*out_targets));
    out_targets->struct_size = sizeof(s6k_dx12_gltf_targets);
    for (uint32_t i = 0u; i < S6K_DX12_GLTF_MAX_SLOTS; ++i) {
        if (mat->tex[i]) {
            s6k_dx12_texture_target& t = out_targets->slots[i];
            t.resource      = mat->tex[i].get();
            t.format        = mat->resource_format[i];
            t.width         = mat->tex[i].width;
            t.height        = mat->tex[i].height;
            t.mip_levels    = mat->tex[i].mip_levels;
            t.array_size    = mat->tex[i].array_size;
            t.target_layer  = target_layer;
            t.initial_state = initial_state;
            t.final_state   = final_state;
        }
    }
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_record_bake_gltf_pbr(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const s6k_preset*                preset,
    const s6k_dx12_gltf_options*     opts,
    const s6k_dx12_gltf_targets*     targets
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !cmd || !heap_slice || !preset || !opts || !targets) {
        return S6K_ERR_INVALID_ARG;
    }
    if (targets->struct_size != sizeof(s6k_dx12_gltf_targets)) return S6K_ERR_INVALID_ARG;

    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_gltf(ctx, preset, opts, targets, &phys);
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.preset      = preset;
    for (uint32_t i = 0u; i < S6K_DX12_GLTF_MAX_SLOTS; ++i) {
        pb.outputs[i] = targets->slots[i];
    }

    st = s6k_dx12_record_physical_plan(ctx, scratch, cmd, heap_slice, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_dx12_bake_gltf_pbr_sync(
    s6k_dx12_context*            ctx,
    s6k_dx12_frame_scratch*      scratch,
    const s6k_preset*            preset,
    const s6k_dx12_gltf_options* opts,
    s6k_dx12_material**          out_material
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !preset || !opts || !out_material) return S6K_ERR_INVALID_ARG;
    *out_material = nullptr;
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;

    s6k_dx12_material* mat = nullptr;
    s6k_status st = s6k_dx12_create_gltf_material_targets(ctx, preset, opts, &mat);
    if (st != S6K_OK) return st;

    s6k_dx12_gltf_targets targets{};
    st = s6k_dx12_material_fill_gltf_targets(
        mat, opts->target_layer,
        D3D12_RESOURCE_STATE_COMMON,
        D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
        &targets
    );
    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat);
        return st;
    }

    s6k_physical_plan* phys = nullptr;
    st = build_dx12_physical_plan_for_gltf(ctx, preset, opts, &targets, &phys);
    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat);
        return st;
    }

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.preset      = preset;
    for (uint32_t i = 0u; i < S6K_DX12_GLTF_MAX_SLOTS; ++i) {
        pb.outputs[i] = targets.slots[i];
    }

    st = standalone_execute_physical_plan(ctx, scratch, phys, &pb);
    s6k_physical_plan_free(phys);
    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat);
        return st;
    }
    st = upload_material_meso_if_present(ctx, preset, mat);
    if (st != S6K_OK) {
        s6k_dx12_material_destroy(mat);
        return st;
    }
    *out_material = mat;
    return S6K_OK;
}

// =========================================================================
// Pack Aux Public API
// =========================================================================
S6K_API s6k_status s6k_dx12_required_pack_aux_slots(
    const s6k_dx12_context*       ctx,
    const s6k_preset*             preset,
    const s6k_dx12_pack_aux_desc* desc,
    uint32_t*                     out_slots
) {
    using namespace s6k::dx12;
    if (!ctx || !preset || !desc || !out_slots) return S6K_ERR_INVALID_ARG;
    *out_slots = 0u;
    s6k_physical_plan* phys = nullptr;
    const s6k_status st = build_dx12_physical_plan_for_pack_aux(ctx, preset, desc, nullptr, nullptr, &phys);
    if (st != S6K_OK) return st;
    *out_slots = phys->required_dx12_descriptor_slots;
    s6k_physical_plan_free(phys);
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_record_pack_aux(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const s6k_preset*                preset,
    const s6k_dx12_pack_aux_desc*    desc,
    const s6k_dx12_texture_target*   prev_aux,
    const s6k_dx12_texture_target*   dst_aux
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !cmd || !heap_slice || !preset || !desc || !dst_aux || !dst_aux->resource) {
        return S6K_ERR_INVALID_ARG;
    }
    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_pack_aux(ctx, preset, desc, prev_aux, dst_aux, &phys);
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.preset      = preset;
    pb.outputs[0]  = *dst_aux;
    if (prev_aux && prev_aux->resource) {
        pb.inputs[0] = *prev_aux;
    }
    st = s6k_dx12_record_physical_plan(ctx, scratch, cmd, heap_slice, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_dx12_pack_aux_sync(
    s6k_dx12_context*              ctx,
    s6k_dx12_frame_scratch*        scratch,
    const s6k_preset*              preset,
    const s6k_dx12_pack_aux_desc*  desc,
    const s6k_dx12_texture_target* prev_aux,
    const s6k_dx12_texture_target* dst_aux
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !preset || !desc || !dst_aux || !dst_aux->resource) return S6K_ERR_INVALID_ARG;
    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_pack_aux(ctx, preset, desc, prev_aux, dst_aux, &phys);
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.preset      = preset;
    pb.outputs[0]  = *dst_aux;
    if (prev_aux && prev_aux->resource) pb.inputs[0] = *prev_aux;

    st = standalone_execute_physical_plan(ctx, scratch, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

// =========================================================================
// Encode RGBA8 Layer & Layer Pair Public APIs
// =========================================================================
S6K_API s6k_status s6k_dx12_required_encode_rgba8_slots(
    const s6k_dx12_context*           ctx,
    const s6k_dx12_encode_rgba8_desc* desc,
    uint32_t                          is_pair,
    DXGI_FORMAT                       dst_fmt0,
    DXGI_FORMAT                       dst_fmt1,
    uint32_t*                         out_slots
) {
    using namespace s6k::dx12;
    if (!ctx || !desc || !out_slots) return S6K_ERR_INVALID_ARG;
    *out_slots = 0u;
    s6k_physical_plan* phys = nullptr;
    const s6k_status st = build_dx12_physical_plan_for_encode_rgba8(
        ctx, desc, is_pair, dst_fmt0, dst_fmt1, nullptr, nullptr, nullptr, nullptr, &phys
    );
    if (st != S6K_OK) return st;
    *out_slots = phys->required_dx12_descriptor_slots;
    s6k_physical_plan_free(phys);
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_record_encode_rgba8_layer(
    s6k_dx12_context*                 ctx,
    s6k_dx12_frame_scratch*           scratch,
    ID3D12GraphicsCommandList*        cmd,
    const s6k_dx12_descriptor_slice*  heap_slice,
    const s6k_dx12_encode_rgba8_desc* desc,
    const s6k_dx12_texture_target*    src0,
    const s6k_dx12_texture_target*    dst0
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !cmd || !heap_slice || !desc || !src0 || !src0->resource || !dst0 || !dst0->resource) {
        return S6K_ERR_INVALID_ARG;
    }
    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_encode_rgba8(
        ctx, desc, 0u, dst0->format, DXGI_FORMAT_UNKNOWN, src0, nullptr, dst0, nullptr, &phys
    );
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.inputs[0]   = *src0;
    pb.outputs[0]  = *dst0;

    st = s6k_dx12_record_physical_plan(ctx, scratch, cmd, heap_slice, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_dx12_record_encode_rgba8_layer_pair(
    s6k_dx12_context*                 ctx,
    s6k_dx12_frame_scratch*           scratch,
    ID3D12GraphicsCommandList*        cmd,
    const s6k_dx12_descriptor_slice*  heap_slice,
    const s6k_dx12_encode_rgba8_desc* desc,
    const s6k_dx12_texture_target*    src0,
    const s6k_dx12_texture_target*    src1,
    const s6k_dx12_texture_target*    dst0,
    const s6k_dx12_texture_target*    dst1
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !cmd || !heap_slice || !desc ||
        !src0 || !src0->resource || !src1 || !src1->resource ||
        !dst0 || !dst0->resource || !dst1 || !dst1->resource) {
        return S6K_ERR_INVALID_ARG;
    }
    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_encode_rgba8(
        ctx, desc, 1u, dst0->format, dst1->format, src0, src1, dst0, dst1, &phys
    );
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.inputs[0]   = *src0;
    pb.inputs[1]   = *src1;
    pb.outputs[0]  = *dst0;
    pb.outputs[1]  = *dst1;

    st = s6k_dx12_record_physical_plan(ctx, scratch, cmd, heap_slice, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

// =========================================================================
// Raw ASTC 4x4 Block Buffer Encoder (Works Even When supports_astc == 0!)
// =========================================================================
S6K_API s6k_status s6k_dx12_encode_astc4x4_blocks_sync(
    s6k_dx12_context*                   ctx,
    s6k_dx12_frame_scratch*             scratch,
    const s6k_dx12_astc4x4_encode_desc* desc,
    uint8_t*                            out_tight_blocks,
    size_t                              out_capacity,
    size_t*                             out_written_bytes
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !desc || !out_tight_blocks || !out_written_bytes) {
        return S6K_ERR_INVALID_ARG;
    }
    *out_written_bytes = 0u;
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;
    if (desc->struct_size != sizeof(s6k_dx12_astc4x4_encode_desc)) return S6K_ERR_INVALID_ARG;
    if (desc->width == 0u || desc->height == 0u || desc->write_slot > 1u) return S6K_ERR_INVALID_ARG;

    const int32_t pso_astc = s6k_dx12_find_pso_index(S6K_KERNEL_ENCODE_ASTC_PAIR, S6K_SAMPLER_NONE);
    if (pso_astc < 0) return S6K_ERR_API_FAILURE;

    const uint32_t phys_w      = std::max<uint32_t>(4u, align_up_u32(desc->width, 4u));
    const uint32_t phys_h      = std::max<uint32_t>(4u, align_up_u32(desc->height, 4u));
    const uint32_t blocks_x    = phys_w >> 2u;
    const uint32_t blocks_y    = phys_h >> 2u;
    const uint32_t tight_row   = blocks_x * 16u;
    const size_t   tight_total = static_cast<size_t>(tight_row) * static_cast<size_t>(blocks_y);
    if (out_capacity < tight_total) return S6K_ERR_INVALID_ARG;

    const uint32_t row_pitch   = align_up_u32(tight_row, static_cast<uint32_t>(kRowPitchAlign));
    const uint32_t stride_vec4 = row_pitch / 16u;
    const uint64_t gpu_bytes   = align_up(static_cast<uint64_t>(row_pitch) * static_cast<uint64_t>(blocks_y), 256u);

    TrackedResource astc_buf, rb_buf;
    s6k_status st = create_buffer_resource(
        ctx, D3D12_HEAP_TYPE_DEFAULT, gpu_bytes,
        D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_UNORDERED_ACCESS,
        VramBucket::Transient, L"s6k_astc4x4_stage", astc_buf
    );
    if (st == S6K_OK) {
        st = create_buffer_resource(
            ctx, D3D12_HEAP_TYPE_READBACK, gpu_bytes,
            D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST,
            VramBucket::Transient, L"s6k_astc4x4_rb", rb_buf
        );
    }
    if (st != S6K_OK) return st;

    // Pre-fill readback buffer with 0xA5 poison pattern to catch any unwritten blocks!
    {
        void* p = nullptr;
        D3D12_RANGE rr{ 0u, 0u };
        if (SUCCEEDED(rb_buf.get()->Map(0u, &rr, &p)) && p) {
            std::memset(p, 0xA5, static_cast<size_t>(gpu_bytes));
            rb_buf.get()->Unmap(0u, nullptr);
        }
    }

    // Optional 1-slice proxies when caller passes a Texture2DArray
    TrackedResource proxy0, proxy1;
    auto prepare_src = [&](const s6k_dx12_texture_target& src, uint32_t mip, TrackedResource& proxy) -> s6k_status {
        if (!src.resource) return S6K_OK;
        const D3D12_RESOURCE_DESC rd = src.resource->GetDesc();
        const uint32_t arr_sz = (src.array_size > 0u) ? src.array_size : static_cast<uint32_t>(rd.DepthOrArraySize);
        if (arr_sz > 1u) {
            const uint32_t mw = std::max<uint32_t>(1u, static_cast<uint32_t>(rd.Width) >> mip);
            const uint32_t mh = std::max<uint32_t>(1u, static_cast<uint32_t>(rd.Height) >> mip);
            return create_tex2d_resource(
                ctx, concrete_copy_format(src.format), mw, mh, 1u, 1u,
                D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COPY_DEST,
                VramBucket::Transient, L"s6k_astc_src_proxy", proxy
            );
        }
        return S6K_OK;
    };
    st = prepare_src(desc->src0, desc->src0_mip, proxy0);
    if (st == S6K_OK) st = prepare_src(desc->src1, desc->src1_mip, proxy1);
    if (st != S6K_OK) return st;

    st = scratch_ensure_upload_capacity(scratch, 1024u);
    if (st != S6K_OK) return st;

    ID3D12DescriptorHeap* heap = nullptr;
    st = scratch_ensure_standalone_heap(scratch, 64u, &heap);
    if (st != S6K_OK) return st;

    const uint32_t eff_flags = (desc->flags & ~(4u | 8u)) | (desc->write_slot == 0u ? 8u : 4u);

    {
        std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
        ID3D12GraphicsCommandList* cmd = nullptr;
        st = standalone_begin_cmd(ctx, &cmd);
        if (st != S6K_OK) return st;

        ID3D12DescriptorHeap* heaps[1] = { heap };
        cmd->SetDescriptorHeaps(1u, heaps);

        BarrierBatch bb;
        auto bind_src_tex = [&](const s6k_dx12_texture_target& src, uint32_t mip, TrackedResource& proxy,
                                ID3D12Resource*& out_res, DXGI_FORMAT& out_fmt, uint32_t& out_mip) {
            if (!src.resource) {
                out_res = ctx->dummy_tex2d_rgba8.get();
                out_fmt = DXGI_FORMAT_R8G8B8A8_UNORM;
                out_mip = 0u;
                return;
            }
            const D3D12_RESOURCE_DESC rd = src.resource->GetDesc();
            const uint32_t mips = (src.mip_levels > 0u) ? src.mip_levels : static_cast<uint32_t>(rd.MipLevels);
            const uint32_t sub  = calc_subresource(mip, src.target_layer, mips);
            if (proxy) {
                bb.transition_raw(src.resource, sub, src.initial_state, D3D12_RESOURCE_STATE_COPY_SOURCE);
                bb.flush(cmd);
                D3D12_TEXTURE_COPY_LOCATION sl{}; sl.pResource = src.resource; sl.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX; sl.SubresourceIndex = sub;
                D3D12_TEXTURE_COPY_LOCATION dl{}; dl.pResource = proxy.get();  dl.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX; dl.SubresourceIndex = 0u;
                cmd->CopyTextureRegion(&dl, 0u, 0u, 0u, &sl, nullptr);
                bb.transition(proxy, 0u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                bb.transition_raw(src.resource, sub, D3D12_RESOURCE_STATE_COPY_SOURCE, src.final_state);
                out_res = proxy.get();
                out_fmt = proxy.format;
                out_mip = 0u;
            } else {
                bb.transition_raw(src.resource, sub, src.initial_state, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                out_res = src.resource;
                out_fmt = concrete_copy_format(src.format);
                out_mip = mip;
            }
        };

        ID3D12Resource* r0 = nullptr; DXGI_FORMAT f0 = DXGI_FORMAT_R8G8B8A8_UNORM; uint32_t m0 = 0u;
        ID3D12Resource* r1 = nullptr; DXGI_FORMAT f1 = DXGI_FORMAT_R8G8B8A8_UNORM; uint32_t m1 = 0u;
        bind_src_tex(desc->src0, desc->src0_mip, proxy0, r0, f0, m0);
        bind_src_tex(desc->src1, desc->src1_mip, proxy1, r1, f1, m1);
        bb.flush(cmd);

        const uint32_t inc = ctx->caps.srv_uav_descriptor_size;
        const D3D12_CPU_DESCRIPTOR_HANDLE c0 = heap->GetCPUDescriptorHandleForHeapStart();
        const D3D12_GPU_DESCRIPTOR_HANDLE g0 = heap->GetGPUDescriptorHandleForHeapStart();
        auto cslot = [&](uint32_t s) { D3D12_CPU_DESCRIPTOR_HANDLE h = c0; h.ptr += static_cast<SIZE_T>(s) * inc; return h; };

        write_srv_tex2d(ctx->device.get(), cslot(0u), r0, f0, m0, 1u);
        write_srv_tex2d(ctx->device.get(), cslot(1u), r1, f1, m1, 1u);
        write_uav_buffer(ctx->device.get(), cslot(2u),
            (desc->write_slot == 0u) ? astc_buf.get() : ctx->dummy_uav_buf_16.get(),
            0u, (desc->write_slot == 0u) ? gpu_bytes : 256u, 16u);
        write_uav_buffer(ctx->device.get(), cslot(3u),
            (desc->write_slot == 1u) ? astc_buf.get() : ctx->dummy_uav_buf_16.get(),
            0u, (desc->write_slot == 1u) ? gpu_bytes : 256u, 16u);

        uint8_t* cbv_p = nullptr;
        D3D12_GPU_VIRTUAL_ADDRESS cbv_va = 0u;
        (void)scratch_alloc_upload(scratch, 256u, kCbvAlign, nullptr, &cbv_p, &cbv_va);
        std::memset(cbv_p, 0, 256u);
        const uint32_t dims[4] = { desc->width, desc->height, stride_vec4, eff_flags };
        std::memcpy(cbv_p, dims, 16u);

        cmd->SetComputeRootSignature(ctx->root_sigs[pso_astc].get());
        cmd->SetPipelineState(ctx->psos[pso_astc].get());
        cmd->SetComputeRootConstantBufferView(0u, cbv_va);
        cmd->SetComputeRootDescriptorTable(1u, g0);
        cmd->Dispatch(div_ceil_u32(blocks_x, 8u), div_ceil_u32(blocks_y, 8u), 1u);

        bb.transition(astc_buf, 0u, D3D12_RESOURCE_STATE_COPY_SOURCE);
        if (desc->src0.resource && !proxy0) {
            const uint32_t mips = (desc->src0.mip_levels > 0u) ? desc->src0.mip_levels : static_cast<uint32_t>(desc->src0.resource->GetDesc().MipLevels);
            bb.transition_raw(desc->src0.resource, calc_subresource(desc->src0_mip, desc->src0.target_layer, mips),
                              D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, desc->src0.final_state);
        }
        if (desc->src1.resource && !proxy1) {
            const uint32_t mips = (desc->src1.mip_levels > 0u) ? desc->src1.mip_levels : static_cast<uint32_t>(desc->src1.resource->GetDesc().MipLevels);
            bb.transition_raw(desc->src1.resource, calc_subresource(desc->src1_mip, desc->src1.target_layer, mips),
                              D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, desc->src1.final_state);
        }
        bb.flush(cmd);

        cmd->CopyBufferRegion(rb_buf.get(), 0u, astc_buf.get(), 0u, gpu_bytes);
        st = standalone_end_and_wait(ctx);
        if (st != S6K_OK) return st;
    }

    void* mapped = nullptr;
    D3D12_RANGE rr{ 0u, static_cast<SIZE_T>(gpu_bytes) };
    const HRESULT hr = rb_buf.get()->Map(0u, &rr, &mapped);
    if (FAILED(hr) || !mapped) return hresult_to_status(hr);

    const auto* src_u8 = static_cast<const uint8_t*>(mapped);
    for (uint32_t y = 0u; y < blocks_y; ++y) {
        std::memcpy(
            out_tight_blocks + static_cast<size_t>(y) * static_cast<size_t>(tight_row),
            src_u8 + static_cast<size_t>(y) * static_cast<size_t>(row_pitch),
            static_cast<size_t>(tight_row)
        );
    }
    D3D12_RANGE wr{ 0u, 0u };
    rb_buf.get()->Unmap(0u, &wr);

    (void)s6k_dx12_frame_scratch_reset(scratch);
    *out_written_bytes = tight_total;
    return S6K_OK;
}

// =========================================================================
// Anti-Repeat (Blend + Flow) Public API
// =========================================================================
S6K_API s6k_status s6k_dx12_required_anti_repeat_slots(
    const s6k_dx12_context*         ctx,
    const s6k_dx12_antirepeat_desc* desc,
    const s6k_dx12_texture_target*  src0,
    const s6k_dx12_texture_target*  src1,
    const s6k_dx12_texture_target*  flow_tex,
    uint32_t*                       out_slots
) {
    using namespace s6k::dx12;
    if (!ctx || !desc || !src0 || !src1 || !out_slots) return S6K_ERR_INVALID_ARG;
    *out_slots = 0u;
    s6k_physical_plan* phys = nullptr;
    const s6k_status st = build_dx12_physical_plan_for_antirepeat(ctx, desc, src0, src1, flow_tex, nullptr, nullptr, &phys);
    if (st != S6K_OK) return st;
    *out_slots = phys->required_dx12_descriptor_slots;
    s6k_physical_plan_free(phys);
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_record_anti_repeat(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const s6k_dx12_antirepeat_desc*  desc,
    const s6k_dx12_texture_target*   src0,
    const s6k_dx12_texture_target*   src1,
    const s6k_dx12_texture_target*   flow_tex,
    const s6k_dx12_texture_target*   dst0,
    const s6k_dx12_texture_target*   dst1
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !cmd || !heap_slice || !desc ||
        !src0 || !src0->resource || !src1 || !src1->resource ||
        !dst0 || !dst0->resource || !dst1 || !dst1->resource) {
        return S6K_ERR_INVALID_ARG;
    }
    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_antirepeat(ctx, desc, src0, src1, flow_tex, dst0, dst1, &phys);
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.inputs[0]   = *src0;
    pb.inputs[1]   = *src1;
    if (flow_tex && flow_tex->resource) pb.inputs[2] = *flow_tex;
    pb.outputs[0]  = *dst0;
    pb.outputs[1]  = *dst1;

    st = s6k_dx12_record_physical_plan(ctx, scratch, cmd, heap_slice, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_dx12_anti_repeat_sync(
    s6k_dx12_context*               ctx,
    s6k_dx12_frame_scratch*         scratch,
    const s6k_dx12_antirepeat_desc* desc,
    const s6k_dx12_texture_target*  src0,
    const s6k_dx12_texture_target*  src1,
    const s6k_dx12_texture_target*  flow_tex,
    const s6k_dx12_texture_target*  dst0,
    const s6k_dx12_texture_target*  dst1
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !desc || !src0 || !src0->resource || !src1 || !src1->resource ||
        !dst0 || !dst0->resource || !dst1 || !dst1->resource) {
        return S6K_ERR_INVALID_ARG;
    }
    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_antirepeat(ctx, desc, src0, src1, flow_tex, dst0, dst1, &phys);
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.inputs[0]   = *src0;
    pb.inputs[1]   = *src1;
    if (flow_tex && flow_tex->resource) pb.inputs[2] = *flow_tex;
    pb.outputs[0]  = *dst0;
    pb.outputs[1]  = *dst1;

    st = standalone_execute_physical_plan(ctx, scratch, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

// =========================================================================
// Living Preview Public API
// =========================================================================
S6K_API s6k_status s6k_dx12_required_living_preview_slots(
    const s6k_dx12_context*             ctx,
    const s6k_dx12_living_preview_desc* desc,
    const s6k_dx12_texture_target*      src0,
    const s6k_dx12_texture_target*      src1,
    uint32_t*                           out_slots
) {
    using namespace s6k::dx12;
    if (!ctx || !desc || !src0 || !src1 || !out_slots) return S6K_ERR_INVALID_ARG;
    *out_slots = 0u;
    s6k_physical_plan* phys = nullptr;
    const s6k_status st = build_dx12_physical_plan_for_living_preview(ctx, desc, src0, src1, nullptr, nullptr, &phys);
    if (st != S6K_OK) return st;
    *out_slots = phys->required_dx12_descriptor_slots;
    s6k_physical_plan_free(phys);
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_record_living_preview(
    s6k_dx12_context*                   ctx,
    s6k_dx12_frame_scratch*             scratch,
    ID3D12GraphicsCommandList*          cmd,
    const s6k_dx12_descriptor_slice*    heap_slice,
    const s6k_dx12_living_preview_desc* desc,
    const s6k_dx12_texture_target*      src0,
    const s6k_dx12_texture_target*      src1,
    const s6k_dx12_texture_target*      dst0,
    const s6k_dx12_texture_target*      dst1
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !cmd || !heap_slice || !desc ||
        !src0 || !src0->resource || !src1 || !src1->resource ||
        !dst0 || !dst0->resource || !dst1 || !dst1->resource) {
        return S6K_ERR_INVALID_ARG;
    }
    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_living_preview(ctx, desc, src0, src1, dst0, dst1, &phys);
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.inputs[0]   = *src0;
    pb.inputs[1]   = *src1;
    pb.outputs[0]  = *dst0;
    pb.outputs[1]  = *dst1;

    st = s6k_dx12_record_physical_plan(ctx, scratch, cmd, heap_slice, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_dx12_living_preview_sync(
    s6k_dx12_context*                   ctx,
    s6k_dx12_frame_scratch*             scratch,
    const s6k_dx12_living_preview_desc* desc,
    const s6k_dx12_texture_target*      src0,
    const s6k_dx12_texture_target*      src1,
    const s6k_dx12_texture_target*      dst0,
    const s6k_dx12_texture_target*      dst1
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !desc || !src0 || !src0->resource || !src1 || !src1->resource ||
        !dst0 || !dst0->resource || !dst1 || !dst1->resource) {
        return S6K_ERR_INVALID_ARG;
    }
    s6k_physical_plan* phys = nullptr;
    s6k_status st = build_dx12_physical_plan_for_living_preview(ctx, desc, src0, src1, dst0, dst1, &phys);
    if (st != S6K_OK) return st;

    s6k_dx12_plan_bindings pb{};
    pb.struct_size = sizeof(s6k_dx12_plan_bindings);
    pb.inputs[0]   = *src0;
    pb.inputs[1]   = *src1;
    pb.outputs[0]  = *dst0;
    pb.outputs[1]  = *dst1;

    st = standalone_execute_physical_plan(ctx, scratch, phys, &pb);
    s6k_physical_plan_free(phys);
    return st;
}

// =========================================================================
// Single-Dispatch Engine-Injection Helpers: cs_pt_resample & cs_rescale_normal_range
// =========================================================================
static s6k_status record_simple_2tex_kernel(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    s6k_kernel_id_t                  kernel_id,
    const s6k_dx12_texture_target*   src,
    uint32_t                         src_mip,
    const s6k_dx12_texture_target*   dst,
    uint32_t                         dst_mip,
    const uint32_t                   cbv_u32[8]
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !cmd || !heap_slice || !src || !src->resource || !dst || !dst->resource) {
        return S6K_ERR_INVALID_ARG;
    }
    if (scratch->ctx != ctx || !heap_slice->srv_uav_heap) return S6K_ERR_INVALID_ARG;
    if (src->resource == dst->resource && src->target_layer == dst->target_layer && src_mip == dst_mip) {
        return S6K_ERR_INVALID_ARG;
    }

    const D3D12_DESCRIPTOR_HEAP_DESC hd = heap_slice->srv_uav_heap->GetDesc();
    if (hd.Type != D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV ||
        (hd.Flags & D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE) == 0) {
        return S6K_ERR_INVALID_ARG;
    }
    if (heap_slice->base_slot > hd.NumDescriptors ||
        heap_slice->slot_count > hd.NumDescriptors - heap_slice->base_slot) {
        return S6K_ERR_INVALID_ARG;
    }
    if (2u > heap_slice->slot_count || scratch->descriptors_used > heap_slice->slot_count - 2u) {
        return S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED;
    }

    const int32_t pso_idx = s6k_dx12_find_pso_index(kernel_id, S6K_SAMPLER_NONE);
    if (pso_idx < 0) return S6K_ERR_API_FAILURE;

    const D3D12_RESOURCE_DESC srd = src->resource->GetDesc();
    const D3D12_RESOURCE_DESC drd = dst->resource->GetDesc();
    if (srd.Dimension != D3D12_RESOURCE_DIMENSION_TEXTURE2D || drd.Dimension != D3D12_RESOURCE_DIMENSION_TEXTURE2D) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint32_t smips = (src->mip_levels > 0u) ? src->mip_levels : static_cast<uint32_t>(srd.MipLevels);
    const uint32_t dmips = (dst->mip_levels > 0u) ? dst->mip_levels : static_cast<uint32_t>(drd.MipLevels);
    if (src_mip >= smips || dst_mip >= dmips) return S6K_ERR_INVALID_ARG;
    if ((drd.Flags & D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS) == 0 ||
        drd.DepthOrArraySize > 1u || srd.DepthOrArraySize > 1u) {
        return S6K_ERR_INVALID_ARG;
    }

    const s6k_status st = scratch_ensure_upload_capacity(scratch, 256u);
    if (st != S6K_OK) return st;

    uint8_t* cbv_p = nullptr;
    D3D12_GPU_VIRTUAL_ADDRESS cbv_va = 0u;
    (void)scratch_alloc_upload(scratch, 256u, kCbvAlign, nullptr, &cbv_p, &cbv_va);
    std::memset(cbv_p, 0, 256u);
    std::memcpy(cbv_p, cbv_u32, 32u);

    const uint32_t dst_w = std::max<uint32_t>(1u, static_cast<uint32_t>(drd.Width) >> dst_mip);
    const uint32_t dst_h = std::max<uint32_t>(1u, static_cast<uint32_t>(drd.Height) >> dst_mip);
    const uint32_t ssub  = calc_subresource(src_mip, 0u, smips);
    const uint32_t dsub  = calc_subresource(dst_mip, 0u, dmips);

    BarrierBatch bb;
    bb.transition_raw(src->resource, ssub, src->initial_state, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
    bb.transition_raw(dst->resource, dsub, dst->initial_state, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
    bb.flush(cmd);

    const uint32_t inc  = ctx->caps.srv_uav_descriptor_size;
    const uint32_t base = heap_slice->base_slot + scratch->descriptors_used;
    D3D12_CPU_DESCRIPTOR_HANDLE c0 = heap_slice->srv_uav_heap->GetCPUDescriptorHandleForHeapStart();
    D3D12_GPU_DESCRIPTOR_HANDLE g0 = heap_slice->srv_uav_heap->GetGPUDescriptorHandleForHeapStart();
    c0.ptr += static_cast<SIZE_T>(base) * inc;
    g0.ptr += static_cast<UINT64>(base) * inc;
    D3D12_CPU_DESCRIPTOR_HANDLE c1 = c0;
    c1.ptr += static_cast<SIZE_T>(inc);

    write_srv_tex2d(ctx->device.get(), c0, src->resource, concrete_copy_format(src->format), src_mip, 1u);
    write_uav_tex2d(ctx->device.get(), c1, dst->resource, concrete_copy_format(dst->format), dst_mip);

    cmd->SetComputeRootSignature(ctx->root_sigs[pso_idx].get());
    cmd->SetPipelineState(ctx->psos[pso_idx].get());
    cmd->SetComputeRootConstantBufferView(0u, cbv_va);
    cmd->SetComputeRootDescriptorTable(1u, g0);
    cmd->Dispatch(div_ceil_u32(dst_w, 8u), div_ceil_u32(dst_h, 8u), 1u);

    bb.transition_raw(src->resource, ssub, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE, src->final_state);
    bb.transition_raw(dst->resource, dsub, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, dst->final_state);
    bb.flush(cmd);

    scratch->descriptors_used += 2u;
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_record_pt_resample(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const s6k_dx12_texture_target*   src,
    uint32_t                         src_mip,
    const s6k_dx12_texture_target*   dst,
    uint32_t                         dst_mip,
    uint32_t                         dst_srgb,
    uint32_t                         wrap,
    uint32_t                         src_dec_srgb
) {
    if (!src || !src->resource || !dst || !dst->resource) return S6K_ERR_INVALID_ARG;
    const D3D12_RESOURCE_DESC srd = src->resource->GetDesc();
    const D3D12_RESOURCE_DESC drd = dst->resource->GetDesc();
    const uint32_t sw = std::max<uint32_t>(1u, static_cast<uint32_t>(srd.Width) >> src_mip);
    const uint32_t sh = std::max<uint32_t>(1u, static_cast<uint32_t>(srd.Height) >> src_mip);
    const uint32_t dw = std::max<uint32_t>(1u, static_cast<uint32_t>(drd.Width) >> dst_mip);
    const uint32_t dh = std::max<uint32_t>(1u, static_cast<uint32_t>(drd.Height) >> dst_mip);
    const uint32_t cbv[8] = { dw, dh, sw, sh, dst_srgb ? 1u : 0u, wrap ? 1u : 0u, src_dec_srgb ? 1u : 0u, 0u };
    return record_simple_2tex_kernel(ctx, scratch, cmd, heap_slice, S6K_KERNEL_PT_RESAMPLE, src, src_mip, dst, dst_mip, cbv);
}

S6K_API s6k_status s6k_dx12_record_rescale_normal_range(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const s6k_dx12_texture_target*   src,
    uint32_t                         src_mip,
    const s6k_dx12_texture_target*   dst,
    uint32_t                         dst_mip,
    float                            normal_range
) {
    if (!src || !src->resource || !dst || !dst->resource) return S6K_ERR_INVALID_ARG;
    if (!std::isfinite(normal_range) || normal_range <= 0.0f) return S6K_ERR_INVALID_ARG;
    const D3D12_RESOURCE_DESC drd = dst->resource->GetDesc();
    const uint32_t dw = std::max<uint32_t>(1u, static_cast<uint32_t>(drd.Width) >> dst_mip);
    const uint32_t dh = std::max<uint32_t>(1u, static_cast<uint32_t>(drd.Height) >> dst_mip);
    uint32_t nr_bits = 0u;
    std::memcpy(&nr_bits, &normal_range, sizeof(nr_bits));
    const uint32_t cbv[8] = { dw, dh, 0u, 0u, nr_bits, 0u, 0u, 0u };
    return record_simple_2tex_kernel(ctx, scratch, cmd, heap_slice, S6K_KERNEL_RESCALE_NORMAL_RANGE, src, src_mip, dst, dst_mip, cbv);
}

// =========================================================================
// Multi-Slot Texture-Array Detail Atlas Helper (Matches WebGPU bakeDetailAtlas)
// =========================================================================
S6K_API s6k_status s6k_dx12_bake_detail_atlas_sync(
    s6k_dx12_context*                 ctx,
    s6k_dx12_frame_scratch*           scratch,
    const s6k_dx12_detail_atlas_desc* desc,
    s6k_dx12_material**               out_atlas
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !desc || !out_atlas) return S6K_ERR_INVALID_ARG;
    *out_atlas = nullptr;
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;
    if (desc->struct_size != sizeof(s6k_dx12_detail_atlas_desc)) return S6K_ERR_INVALID_ARG;
    if (!desc->slots || desc->slot_count == 0u) return S6K_ERR_INVALID_ARG;
    if (desc->output_profile != S6K_DX12_PROFILE_DETAIL_HYBRID &&
        desc->output_profile != S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX) {
        return S6K_ERR_INVALID_ARG;
    }

    const uint32_t size = (desc->size > 0u) ? desc->size : 1024u;
    if (!is_power_of_two(size) || size < 64u || size > 4096u) return S6K_ERR_INVALID_ARG;
    if (!is_finite_f32(desc->scalar_scale) || !is_finite_f32(desc->normal_range) ||
        desc->scalar_scale < 0.0f || desc->normal_range < 0.0f) {
        return S6K_ERR_INVALID_ARG;
    }

    uint32_t max_layer = 0u;
    for (uint32_t i = 0u; i < desc->slot_count; ++i) {
        if (!desc->slots[i].preset) return S6K_ERR_INVALID_ARG;
        if (desc->slots[i].layer == UINT32_MAX) return S6K_ERR_INVALID_ARG;
        if (!is_finite_f32(desc->slots[i].normal_range) || desc->slots[i].normal_range < 0.0f) {
            return S6K_ERR_INVALID_ARG;
        }
        if (desc->slots[i].layer > max_layer) max_layer = desc->slots[i].layer;
    }
    const uint32_t layer_count = (desc->layer_count > 0u) ? desc->layer_count : (max_layer + 1u);
    if (max_layer >= layer_count) return S6K_ERR_INVALID_ARG;

    const float scalar_scale = (desc->scalar_scale > 0.0f && desc->scalar_scale <= 0.55f) ? 0.5f : 1.0f;
    const float base_nr      = (desc->normal_range > 0.0f) ? desc->normal_range : 1.0f;

    s6k_dx12_bake_options base_opts{};
    s6k_dx12_bake_options_default(&base_opts);
    base_opts.size               = size;
    base_opts.output_profile     = desc->output_profile;
    base_opts.compression        = desc->compression;
    base_opts.scalar_scale       = scalar_scale;
    base_opts.detail_alpha       = desc->detail_alpha;
    base_opts.normal_precision   = desc->normal_precision;
    base_opts.normal_range       = base_nr;
    base_opts.linear_albedo_mips = desc->linear_albedo_mips ? 1u : 0u;
    base_opts.generate_mips      = desc->generate_mips ? 1u : 0u;
    base_opts.target_layer       = 0u;
    base_opts.array_layers       = layer_count;

    s6k_dx12_material* atlas = nullptr;
    s6k_status st = s6k_dx12_create_material_targets(ctx, desc->slots[0].preset, &base_opts, &atlas);
    if (st != S6K_OK) return st;

    const bool is_hybrid  = (desc->output_profile == S6K_DX12_PROFILE_DETAIL_HYBRID);
    const bool is_compact = (desc->output_profile == S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX);
    const bool is_bc      = is_bc_format(atlas->resource_format[0]);
    const uint32_t mips_n = atlas->tex[0].mip_levels;
    const uint32_t mips_s = is_hybrid ? atlas->tex[1].mip_levels : 0u;
    const uint32_t shift  = (is_hybrid && scalar_scale < 0.75f) ? 1u : 0u;

    for (uint32_t si = 0u; si < desc->slot_count; ++si) {
        const s6k_dx12_detail_atlas_slot& slot = desc->slots[si];
        const float    slot_nr  = (slot.normal_range > 0.0f) ? slot.normal_range : base_nr;
        const uint32_t slot_lin = (slot.linear_albedo_mips >= 0) ? (slot.linear_albedo_mips ? 1u : 0u) : (desc->linear_albedo_mips ? 1u : 0u);

        if (!slot.has_anti_repeat) {
            s6k_dx12_bake_options sopts = base_opts;
            sopts.normal_range       = slot_nr;
            sopts.linear_albedo_mips = slot_lin;
            sopts.target_layer       = slot.layer;

            s6k_dx12_bake_targets targets{};
            st = s6k_dx12_material_fill_targets(
                atlas, slot.layer,
                D3D12_RESOURCE_STATE_COMMON,
                D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
                &targets
            );
            if (st != S6K_OK) { s6k_dx12_material_destroy(atlas); return st; }

            s6k_physical_plan* phys = nullptr;
            st = build_dx12_physical_plan_for_bake(ctx, slot.preset, &sopts, &targets, &phys);
            if (st != S6K_OK) { s6k_dx12_material_destroy(atlas); return st; }

            s6k_dx12_plan_bindings pb{};
            pb.struct_size = sizeof(s6k_dx12_plan_bindings);
            pb.preset      = slot.preset;
            pb.outputs[0]  = targets.tex0;
            pb.outputs[1]  = targets.tex1;

            st = standalone_execute_physical_plan(ctx, scratch, phys, &pb);
            s6k_physical_plan_free(phys);
            if (st != S6K_OK) { s6k_dx12_material_destroy(atlas); return st; }
        } else {
            // Anti-repeat path: bake uncompressed pbr-2tex mip 0 -> applyAntiRepeat -> cs_mip_joint -> pack detail into atlas[slot.layer]
            s6k_dx12_bake_options raw_opts{};
            s6k_dx12_bake_options_default(&raw_opts);
            raw_opts.size               = size;
            raw_opts.output_profile     = S6K_DX12_PROFILE_PBR_2TEX;
            raw_opts.compression        = S6K_DX12_COMPRESSION_UNCOMPRESSED;
            raw_opts.normal_range       = slot_nr;
            raw_opts.linear_albedo_mips = slot_lin;
            raw_opts.generate_mips      = 0u;

            s6k_dx12_material* raw_mat = nullptr;
            st = s6k_dx12_submit_bake(ctx, scratch, slot.preset, &raw_opts, &raw_mat);
            if (st != S6K_OK) { s6k_dx12_material_destroy(atlas); return st; }

            const uint32_t work_mips = desc->generate_mips ? calc_mip_count(size, size) : 1u;
            TrackedResource ar0, ar1;
            const D3D12_RESOURCE_FLAGS rw_fl = D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
            st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, size, size, work_mips, 1u, rw_fl,
                                       D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_atlas_ar0", ar0);
            if (st == S6K_OK) {
                st = create_tex2d_resource(ctx, DXGI_FORMAT_R8G8B8A8_UNORM, size, size, work_mips, 1u, rw_fl,
                                           D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_atlas_ar1", ar1);
            }
            if (st != S6K_OK) {
                s6k_dx12_material_destroy(raw_mat);
                s6k_dx12_material_destroy(atlas);
                return st;
            }

            s6k_dx12_bake_targets raw_t{};
            (void)s6k_dx12_material_fill_targets(
                raw_mat, 0u,
                D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
                D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
                &raw_t
            );

            s6k_dx12_texture_target dst_ar0{}, dst_ar1{};
            dst_ar0.resource = ar0.get(); dst_ar0.format = DXGI_FORMAT_R8G8B8A8_UNORM; dst_ar0.width = size; dst_ar0.height = size; dst_ar0.mip_levels = work_mips; dst_ar0.array_size = 1u; dst_ar0.initial_state = D3D12_RESOURCE_STATE_COMMON; dst_ar0.final_state = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
            dst_ar1.resource = ar1.get(); dst_ar1.format = DXGI_FORMAT_R8G8B8A8_UNORM; dst_ar1.width = size; dst_ar1.height = size; dst_ar1.mip_levels = work_mips; dst_ar1.array_size = 1u; dst_ar1.initial_state = D3D12_RESOURCE_STATE_COMMON; dst_ar1.final_state = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;

            const size_t v711_ar_size = offsetof(s6k_dx12_antirepeat_desc, value_mask);
            if (slot.anti_repeat.struct_size != 0u &&
                slot.anti_repeat.struct_size != v711_ar_size &&
                slot.anti_repeat.struct_size != sizeof(s6k_dx12_antirepeat_desc)) {
                s6k_dx12_material_destroy(raw_mat);
                s6k_dx12_material_destroy(atlas);
                return S6K_ERR_INVALID_ARG;
            }
            s6k_dx12_antirepeat_desc ar_desc = slot.anti_repeat;
            if (slot.anti_repeat.struct_size == v711_ar_size) {
                ar_desc.value_mask = 0u;
            }
            ar_desc.struct_size        = sizeof(s6k_dx12_antirepeat_desc);
            ar_desc.out_w              = size;
            ar_desc.out_h              = size;
            ar_desc.normal_range       = slot_nr;
            ar_desc.linear_albedo_mips = slot_lin;

            const s6k_dx12_texture_target* flow_ptr = slot.flow_tex.resource ? &slot.flow_tex : nullptr;
            st = s6k_dx12_anti_repeat_sync(ctx, scratch, &ar_desc, &raw_t.tex0, &raw_t.tex1, flow_ptr, &dst_ar0, &dst_ar1);
            s6k_dx12_material_destroy(raw_mat);
            if (st != S6K_OK) { s6k_dx12_material_destroy(atlas); return st; }

            ar0.set_state(0u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
            ar1.set_state(0u, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);

            // Now build mip chain via cs_mip_joint and pack/encode every mip into atlas[slot.layer]
            const int32_t pso_mip   = s6k_dx12_find_pso_index(S6K_KERNEL_MIP_JOINT, S6K_SAMPLER_NONE);
            const int32_t pso_bcn   = s6k_dx12_find_pso_index(S6K_KERNEL_ENCODE_BCN_PAIR, S6K_SAMPLER_NONE);
            const int32_t pso_dp_n  = s6k_dx12_find_pso_index(S6K_KERNEL_DETAIL_PACK_NORMAL_BUF, S6K_SAMPLER_NONE);
            const int32_t pso_dp_s  = s6k_dx12_find_pso_index(S6K_KERNEL_DETAIL_PACK_SCALAR_BUF, S6K_SAMPLER_NONE);
            if (pso_mip < 0 || pso_bcn < 0 || pso_dp_n < 0 || pso_dp_s < 0) {
                s6k_dx12_material_destroy(atlas);
                return S6K_ERR_API_FAILURE;
            }

            const uint64_t stage_cap = align_up(static_cast<uint64_t>(size) * static_cast<uint64_t>(size) * 8u, 4096u);
            TrackedResource stg0, stg1;
            st = create_buffer_resource(ctx, D3D12_HEAP_TYPE_DEFAULT, stage_cap, rw_fl,
                                        D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_atlas_stg0", stg0);
            if (st == S6K_OK) {
                st = create_buffer_resource(ctx, D3D12_HEAP_TYPE_DEFAULT, stage_cap, rw_fl,
                                            D3D12_RESOURCE_STATE_COMMON, VramBucket::Transient, L"s6k_atlas_stg1", stg1);
            }
            if (st != S6K_OK) { s6k_dx12_material_destroy(atlas); return st; }

            st = scratch_ensure_upload_capacity(scratch, static_cast<uint64_t>(work_mips) * 2048u + 4096u);
            ID3D12DescriptorHeap* heap = nullptr;
            if (st == S6K_OK) st = scratch_ensure_standalone_heap(scratch, work_mips * 16u + 64u, &heap);
            if (st != S6K_OK) { s6k_dx12_material_destroy(atlas); return st; }

            {
                std::lock_guard<std::mutex> lock(ctx->standalone_mutex);
                ID3D12GraphicsCommandList* cmd = nullptr;
                st = standalone_begin_cmd(ctx, &cmd);
                if (st != S6K_OK) { s6k_dx12_material_destroy(atlas); return st; }

                ID3D12DescriptorHeap* heaps[1] = { heap };
                cmd->SetDescriptorHeaps(1u, heaps);

                const uint32_t inc = ctx->caps.srv_uav_descriptor_size;
                const D3D12_CPU_DESCRIPTOR_HANDLE ch0 = heap->GetCPUDescriptorHandleForHeapStart();
                const D3D12_GPU_DESCRIPTOR_HANDLE gh0 = heap->GetGPUDescriptorHandleForHeapStart();
                auto cslot = [&](uint32_t s) { D3D12_CPU_DESCRIPTOR_HANDLE h = ch0; h.ptr += static_cast<SIZE_T>(s) * inc; return h; };
                auto gslot = [&](uint32_t s) { D3D12_GPU_DESCRIPTOR_HANDLE h = gh0; h.ptr += static_cast<UINT64>(s) * inc; return h; };
                auto push_cbv = [&](uint32_t d0, uint32_t d1, uint32_t d2, uint32_t d3, float m0, float m1) {
                    uint8_t* p = nullptr; D3D12_GPU_VIRTUAL_ADDRESS va = 0u;
                    (void)scratch_alloc_upload(scratch, 256u, kCbvAlign, nullptr, &p, &va);
                    std::memset(p, 0, 256u);
                    uint32_t d[4] = { d0, d1, d2, d3 };
                    float    m[4] = { m0, m1, 0.0f, 0.0f };
                    std::memcpy(p, d, 16u);
                    std::memcpy(p + 16u, m, 16u);
                    return va;
                };

                BarrierBatch bb;
                uint32_t dcur = 0u;

                // 1. Mip chain on (ar0, ar1)
                const float nr_param = (slot_nr < 0.9999f) ? slot_nr : 0.0f;
                const float lin_f    = slot_lin ? 1.0f : 0.0f;
                for (uint32_t m = 0u; m + 1u < work_mips; ++m) {
                    const uint32_t sw = std::max<uint32_t>(1u, size >> m);
                    const uint32_t dw = std::max<uint32_t>(1u, sw >> 1u);
                    bb.transition(ar0, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(ar1, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(ar0, m + 1u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.transition(ar1, m + 1u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                    bb.flush(cmd);

                    const uint32_t base = dcur; dcur += 4u;
                    write_srv_tex2d(ctx->device.get(), cslot(base + 0u), ar0.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                    write_srv_tex2d(ctx->device.get(), cslot(base + 1u), ar1.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                    write_uav_tex2d(ctx->device.get(), cslot(base + 2u), ar0.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m + 1u);
                    write_uav_tex2d(ctx->device.get(), cslot(base + 3u), ar1.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m + 1u);

                    cmd->SetComputeRootSignature(ctx->root_sigs[pso_mip].get());
                    cmd->SetPipelineState(ctx->psos[pso_mip].get());
                    cmd->SetComputeRootConstantBufferView(0u, push_cbv(dw, dw, sw, sw, nr_param, lin_f));
                    cmd->SetComputeRootDescriptorTable(1u, gslot(base));
                    cmd->Dispatch(div_ceil_u32(dw, 8u), div_ceil_u32(dw, 8u), 1u);
                }

                // 2. Pack/encode each mip into atlas[slot.layer]
                for (uint32_t m = 0u; m < work_mips; ++m) {
                    const uint32_t mw = std::max<uint32_t>(1u, size >> m);
                    bb.transition(ar0, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
                    bb.transition(ar1, m, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);

                    if (is_bc) {
                        const bool write_n = is_hybrid ? (m < mips_n) : false;
                        const bool write_s = is_hybrid ? (m >= shift && (m - shift) < mips_s) : (is_compact && m < mips_n);
                        if (!write_n && !write_s) continue;

                        const uint32_t bx = std::max<uint32_t>(1u, div_ceil_u32(mw, 4u));
                        const uint32_t rp = align_up_u32(bx * 16u, static_cast<uint32_t>(kRowPitchAlign));
                        const uint32_t stride_v4 = rp / 16u;
                        uint32_t flags = 1u; // enableMode5
                        if (!write_n) flags |= 4u; // skipTex0
                        if (!write_s) flags |= 8u; // skipTex1
                        if (is_hybrid) {
                            flags |= 512u; // detailHybrid
                        } else {
                            flags |= 1024u | 256u; // detailCompact + normalWeighted
                            if (desc->detail_alpha == S6K_DX12_DETAIL_ALPHA_AO) flags |= 2048u;
                        }

                        bb.transition(stg0, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                        bb.transition(stg1, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                        bb.flush(cmd);

                        const uint32_t base = dcur; dcur += 4u;
                        write_srv_tex2d(ctx->device.get(), cslot(base + 0u), ar0.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                        write_srv_tex2d(ctx->device.get(), cslot(base + 1u), ar1.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                        write_uav_buffer(ctx->device.get(), cslot(base + 2u), stg0.get(), 0u, stg0.size_bytes, 16u);
                        write_uav_buffer(ctx->device.get(), cslot(base + 3u), stg1.get(), 0u, stg1.size_bytes, 16u);

                        cmd->SetComputeRootSignature(ctx->root_sigs[pso_bcn].get());
                        cmd->SetPipelineState(ctx->psos[pso_bcn].get());
                        cmd->SetComputeRootConstantBufferView(0u, push_cbv(mw, mw, stride_v4, flags, 0.0f, 0.0f));
                        cmd->SetComputeRootDescriptorTable(1u, gslot(base));
                        cmd->Dispatch(div_ceil_u32(bx, 8u), div_ceil_u32(bx, 8u), 1u);

                        if (write_n) {
                            const uint32_t dsub = calc_subresource(m, slot.layer, mips_n);
                            bb.transition(stg0, 0u, D3D12_RESOURCE_STATE_COPY_SOURCE);
                            bb.transition(atlas->tex[0], dsub, D3D12_RESOURCE_STATE_COPY_DEST);
                            bb.flush(cmd);
                            st = record_verified_copy_buf_to_tex(ctx->device.get(), cmd, stg0.get(), stg0.size_bytes, 0u, rp,
                                atlas->tex[0].get(), atlas->resource_format[0], m, slot.layer, mips_n, 0u, 0u, mw, mw);
                            if (st != S6K_OK) { (void)cmd->Close(); s6k_dx12_material_destroy(atlas); return st; }
                            bb.transition(atlas->tex[0], dsub, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
                        }
                        if (write_s) {
                            TrackedResource& dst_t = is_hybrid ? atlas->tex[1] : atlas->tex[0];
                            const DXGI_FORMAT dst_f = is_hybrid ? atlas->resource_format[1] : atlas->resource_format[0];
                            const uint32_t dm    = is_hybrid ? (m - shift) : m;
                            const uint32_t dmips = is_hybrid ? mips_s : mips_n;
                            const uint32_t dsub  = calc_subresource(dm, slot.layer, dmips);
                            bb.transition(stg1, 0u, D3D12_RESOURCE_STATE_COPY_SOURCE);
                            bb.transition(dst_t, dsub, D3D12_RESOURCE_STATE_COPY_DEST);
                            bb.flush(cmd);
                            st = record_verified_copy_buf_to_tex(ctx->device.get(), cmd, stg1.get(), stg1.size_bytes, 0u, rp,
                                dst_t.get(), dst_f, dm, slot.layer, dmips, 0u, 0u, mw, mw);
                            if (st != S6K_OK) { (void)cmd->Close(); s6k_dx12_material_destroy(atlas); return st; }
                            bb.transition(dst_t, dsub, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
                        }
                    } else {
                        // Uncompressed detail-hybrid or detail-compact
                        if (is_hybrid && m < mips_n) {
                            const DXGI_FORMAT nf = atlas->resource_format[0];
                            const uint32_t mode = (nf == DXGI_FORMAT_R16G16_UNORM) ? 1u
                                : ((nf == DXGI_FORMAT_R16G16B16A16_FLOAT) ? 2u : 0u);
                            const uint32_t bpp = format_bytes_per_unit(nf);
                            const uint32_t rp  = align_up_u32(std::max<uint32_t>(4u, mw * bpp), static_cast<uint32_t>(kRowPitchAlign));
                            const uint32_t stride_u32 = rp / 4u;

                            bb.transition(stg0, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                            bb.flush(cmd);
                            const uint32_t base = dcur; dcur += 2u;
                            write_srv_tex2d(ctx->device.get(), cslot(base + 0u), ar1.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                            write_uav_buffer(ctx->device.get(), cslot(base + 1u), stg0.get(), 0u, stg0.size_bytes, 4u);

                            cmd->SetComputeRootSignature(ctx->root_sigs[pso_dp_n].get());
                            cmd->SetPipelineState(ctx->psos[pso_dp_n].get());
                            cmd->SetComputeRootConstantBufferView(0u, push_cbv(mw, mw, stride_u32, mode, 0.0f, 0.0f));
                            cmd->SetComputeRootDescriptorTable(1u, gslot(base));
                            const uint32_t wgx = (mode == 0u) ? div_ceil_u32((mw + 1u) >> 1u, 8u) : div_ceil_u32(mw, 8u);
                            cmd->Dispatch(wgx, div_ceil_u32(mw, 8u), 1u);

                            const uint32_t dsub = calc_subresource(m, slot.layer, mips_n);
                            bb.transition(stg0, 0u, D3D12_RESOURCE_STATE_COPY_SOURCE);
                            bb.transition(atlas->tex[0], dsub, D3D12_RESOURCE_STATE_COPY_DEST);
                            bb.flush(cmd);
                            st = record_verified_copy_buf_to_tex(ctx->device.get(), cmd, stg0.get(), stg0.size_bytes, 0u, rp,
                                atlas->tex[0].get(), nf, m, slot.layer, mips_n, 0u, 0u, mw, mw);
                            if (st != S6K_OK) { (void)cmd->Close(); s6k_dx12_material_destroy(atlas); return st; }
                            bb.transition(atlas->tex[0], dsub, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
                        }
                        const bool write_s = is_hybrid ? (m >= shift && (m - shift) < mips_s) : (is_compact && m < mips_n);
                        if (write_s) {
                            const uint32_t smode = is_hybrid ? 0u : ((desc->detail_alpha == S6K_DX12_DETAIL_ALPHA_AO) ? 2u : 1u);
                            const uint32_t rp = align_up_u32(mw * 4u, static_cast<uint32_t>(kRowPitchAlign));
                            const uint32_t stride_u32 = rp / 4u;

                            bb.transition(stg1, 0u, D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
                            bb.flush(cmd);
                            const uint32_t base = dcur; dcur += 3u;
                            write_srv_tex2d(ctx->device.get(), cslot(base + 0u), ar0.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                            write_srv_tex2d(ctx->device.get(), cslot(base + 1u), ar1.get(), DXGI_FORMAT_R8G8B8A8_UNORM, m, 1u);
                            write_uav_buffer(ctx->device.get(), cslot(base + 2u), stg1.get(), 0u, stg1.size_bytes, 4u);

                            cmd->SetComputeRootSignature(ctx->root_sigs[pso_dp_s].get());
                            cmd->SetPipelineState(ctx->psos[pso_dp_s].get());
                            cmd->SetComputeRootConstantBufferView(0u, push_cbv(mw, mw, stride_u32, smode, 0.0f, 0.0f));
                            cmd->SetComputeRootDescriptorTable(1u, gslot(base));
                            cmd->Dispatch(div_ceil_u32(mw, 8u), div_ceil_u32(mw, 8u), 1u);

                            TrackedResource& dst_t = is_hybrid ? atlas->tex[1] : atlas->tex[0];
                            const uint32_t dm    = is_hybrid ? (m - shift) : m;
                            const uint32_t dmips = is_hybrid ? mips_s : mips_n;
                            const uint32_t dsub  = calc_subresource(dm, slot.layer, dmips);
                            bb.transition(stg1, 0u, D3D12_RESOURCE_STATE_COPY_SOURCE);
                            bb.transition(dst_t, dsub, D3D12_RESOURCE_STATE_COPY_DEST);
                            bb.flush(cmd);
                            st = record_verified_copy_buf_to_tex(ctx->device.get(), cmd, stg1.get(), stg1.size_bytes, 0u, rp,
                                dst_t.get(), DXGI_FORMAT_R8G8B8A8_UNORM, dm, slot.layer, dmips, 0u, 0u, mw, mw);
                            if (st != S6K_OK) { (void)cmd->Close(); s6k_dx12_material_destroy(atlas); return st; }
                            bb.transition(dst_t, dsub, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
                        }
                    }
                }
                bb.flush(cmd);

                st = standalone_end_and_wait(ctx);
                if (st != S6K_OK) { s6k_dx12_material_destroy(atlas); return st; }
            }
            (void)s6k_dx12_frame_scratch_reset(scratch);
        }
    }

    *out_atlas = atlas;
    return S6K_OK;
}

// =========================================================================
// Standalone VRAM-Tracked Utility Texture & Cutout Diagnostic Readback
// =========================================================================
S6K_API s6k_status s6k_dx12_create_standalone_texture(
    s6k_dx12_context*   ctx,
    DXGI_FORMAT         format,
    uint32_t            width,
    uint32_t            height,
    uint32_t            mip_levels,
    uint32_t            array_size,
    uint32_t            allow_uav,
    s6k_dx12_material** out_mat
) {
    using namespace s6k::dx12;
    if (!ctx || !out_mat || width == 0u || height == 0u || format == DXGI_FORMAT_UNKNOWN) {
        return S6K_ERR_INVALID_ARG;
    }
    *out_mat = nullptr;
    const uint32_t mips   = (mip_levels > 0u) ? mip_levels : 1u;
    const uint32_t layers = (array_size > 0u) ? array_size : 1u;
    const D3D12_RESOURCE_FLAGS fl = (allow_uav && !is_bc_format(format))
        ? D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS
        : D3D12_RESOURCE_FLAG_NONE;

    std::unique_ptr<s6k_dx12_material> mat(new (std::nothrow) s6k_dx12_material());
    if (!mat) return S6K_ERR_OUT_OF_HOST_MEMORY;
    mat->ctx = ctx;
    mat->array_size = layers;

    const s6k_status st = create_tex2d_resource(
        ctx, format, width, height, mips, layers, fl,
        D3D12_RESOURCE_STATE_COMMON, VramBucket::ResidentTexture, L"s6k_standalone_tex", mat->tex[0]
    );
    if (st != S6K_OK) return st;

    mat->resource_format[0]   = format;
    mat->srv_format_linear[0] = concrete_copy_format(format);
    mat->srv_format_srgb[0]   = (format == DXGI_FORMAT_BC7_TYPELESS || format == DXGI_FORMAT_BC7_UNORM_SRGB)
        ? DXGI_FORMAT_BC7_UNORM_SRGB
        : ((format == DXGI_FORMAT_R8G8B8A8_TYPELESS || format == DXGI_FORMAT_R8G8B8A8_UNORM_SRGB)
            ? DXGI_FORMAT_R8G8B8A8_UNORM_SRGB
            : DXGI_FORMAT_UNKNOWN);
    mat->slot_present_mask = 1u;
    mat->texture_count     = 1u;
    *out_mat = mat.release();
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_read_last_alpha_hist_sync(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    uint32_t                out_words[258]
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !out_words) return S6K_ERR_INVALID_ARG;
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;
    const uint64_t bkey = (0x1000000000000000ull) | (static_cast<uint64_t>(S6K_ROLE_ALPHA_HIST) << 32);
    auto it = scratch->retained_pool.find(bkey);
    if (it == scratch->retained_pool.end() || !it->second || !*it->second) {
        return S6K_ERR_INVALID_ARG;
    }
    return standalone_readback_buffer(ctx, *it->second, 0u, 258u * 4u, out_words);
}

S6K_API s6k_status s6k_dx12_read_last_alpha_scale_sync(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    float                   out_scale[4]
) {
    using namespace s6k::dx12;
    if (!ctx || !scratch || !out_scale) return S6K_ERR_INVALID_ARG;
    if (ctx->caps.is_injected) return S6K_ERR_FEATURE_NOT_ENABLED;
    const uint64_t bkey = (0x1000000000000000ull) | (static_cast<uint64_t>(S6K_ROLE_ALPHA_SCALE) << 32);
    auto it = scratch->retained_pool.find(bkey);
    if (it == scratch->retained_pool.end() || !it->second || !*it->second) {
        return S6K_ERR_INVALID_ARG;
    }
    return standalone_readback_buffer(ctx, *it->second, 0u, 16u, out_scale);
}

} // extern "C"
