/*
 * Synth-6K v7.0 Vulkan 1.2+ Two-Stage Physical Plan Executor & High-Level Entry Points
 * (native/src/vk/s6k_vk_executor.c)
 *
 * - Strictly enforces Rev-3 3-phase failure boundary:
 *     Phase 1 (Preflight): Validates features, descriptor budget, upload arena, external
 *       targets & output alias safety, allocates scratch resources & VkImageViews -> on ANY
 *       error, restores scratch cursors & appends ZERO commands to caller's VkCommandBuffer.
 *     Phase 2 (Record): Appends uploads, optional 0xA5 staging prefill, barriers, vkCmdFillBuffer,
 *       compute dispatches (all 29 PSOs), and exact logical-extent copies cleanly outside render pass.
 *     Phase 3 (Submit/Sync): Caller-managed queue or standalone fence wait with atomic device_lost.
 */

#if !defined(_WIN32) && !defined(_POSIX_C_SOURCE)
  #define _POSIX_C_SOURCE 200809L
#endif

#include "s6k_vk_internal.h"

#include <string.h>

#if defined(_WIN32)
  #include <windows.h>
  static double s6k_vk_now_ms(void) {
      LARGE_INTEGER freq, cnt;
      QueryPerformanceFrequency(&freq);
      QueryPerformanceCounter(&cnt);
      return (double)cnt.QuadPart * 1000.0 / (double)freq.QuadPart;
  }
#else
  #include <time.h>
  static double s6k_vk_now_ms(void) {
      struct timespec ts;
      clock_gettime(CLOCK_MONOTONIC, &ts);
      return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec * 1e-6;
  }
#endif

static VkDeviceSize s6k_vk_exec_align_up(VkDeviceSize v, VkDeviceSize a) {
    if (a <= 1u) return v;
    return (v + a - 1u) & ~(a - 1u);
}

S6K_API VkFormat s6k_vk_format_from_plan(s6k_tex_format_t fmt) {
    switch (fmt) {
        case S6K_TEX_FMT_RGBA8_UNORM:    return VK_FORMAT_R8G8B8A8_UNORM;
        case S6K_TEX_FMT_RGBA8_SRGB:     return VK_FORMAT_R8G8B8A8_UNORM; /* Storage/copy target uses UNORM; sRGB via sampled view */
        case S6K_TEX_FMT_RGBA16_FLOAT:   return VK_FORMAT_R16G16B16A16_SFLOAT;
        case S6K_TEX_FMT_RG8_UNORM:      return VK_FORMAT_R8G8_UNORM;
        case S6K_TEX_FMT_RG16_UNORM:     return VK_FORMAT_R16G16_UNORM;
        case S6K_TEX_FMT_BC5_RG_UNORM:   return VK_FORMAT_BC5_UNORM_BLOCK;
        case S6K_TEX_FMT_BC7_RGBA_UNORM: return VK_FORMAT_BC7_UNORM_BLOCK;
        case S6K_TEX_FMT_BC7_RGBA_SRGB:  return VK_FORMAT_BC7_UNORM_BLOCK;
        case S6K_TEX_FMT_ASTC_4X4_UNORM: return VK_FORMAT_ASTC_4x4_UNORM_BLOCK;
        case S6K_TEX_FMT_ASTC_4X4_SRGB:  return VK_FORMAT_ASTC_4x4_UNORM_BLOCK;
        default:                         return VK_FORMAT_UNDEFINED;
    }
}

S6K_API s6k_status s6k_vk_context_get_backend_caps(
    const s6k_vk_context* ctx,
    s6k_backend_caps*     out_caps
) {
    if (!ctx || !out_caps) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps_init_vk(out_caps);
    out_caps->supports_bc = ctx->adapter_info.supports_bc;
    out_caps->supports_astc = ctx->adapter_info.supports_astc;
    out_caps->supports_unorm16 = ctx->adapter_info.supports_r16g16_unorm;
    out_caps->max_tex_dim_2d = ctx->adapter_info.max_image_dim_2d ? ctx->adapter_info.max_image_dim_2d : 16384u;
    VkDeviceSize cbv_align = ctx->phys_props.limits.minUniformBufferOffsetAlignment;
    if (cbv_align < 256u) cbv_align = 256u;
    out_caps->cbv_offset_align = (uint32_t)cbv_align;
    VkDeviceSize copy_off_align = ctx->phys_props.limits.optimalBufferCopyOffsetAlignment;
    if (copy_off_align < 512u) copy_off_align = 512u;
    out_caps->copy_offset_align = (uint32_t)copy_off_align;
    out_caps->copy_row_pitch_align = 1u;
    return S6K_OK;
}

/* =========================================================================
 * Access State -> Vulkan Layout / AccessFlags / PipelineStageFlags
 * ========================================================================= */
static void s6k_vk_access_info(
    const s6k_vk_context* ctx,
    s6k_res_access_t      acc,
    VkImageLayout*        out_layout,
    VkAccessFlags*        out_access,
    VkPipelineStageFlags* out_stage
) {
    switch (acc) {
        case S6K_ACCESS_UNDEFINED:
            *out_layout = VK_IMAGE_LAYOUT_UNDEFINED;
            *out_access = 0u;
            *out_stage = VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT;
            break;
        case S6K_ACCESS_SRV_COMPUTE:
            *out_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            *out_access = VK_ACCESS_SHADER_READ_BIT;
            *out_stage = VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT;
            break;
        case S6K_ACCESS_UAV_COMPUTE:
            *out_layout = VK_IMAGE_LAYOUT_GENERAL;
            *out_access = VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT;
            *out_stage = VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT;
            break;
        case S6K_ACCESS_COPY_SRC:
            *out_layout = VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL;
            *out_access = VK_ACCESS_TRANSFER_READ_BIT;
            *out_stage = VK_PIPELINE_STAGE_TRANSFER_BIT;
            break;
        case S6K_ACCESS_COPY_DST:
            *out_layout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
            *out_access = VK_ACCESS_TRANSFER_WRITE_BIT;
            *out_stage = VK_PIPELINE_STAGE_TRANSFER_BIT;
            break;
        case S6K_ACCESS_SHADER_READ:
            *out_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            *out_access = VK_ACCESS_SHADER_READ_BIT;
            *out_stage = (ctx && ctx->queue_supports_graphics)
                ? (VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT)
                : VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT;
            break;
        case S6K_ACCESS_COMMON:
        default:
            *out_layout = VK_IMAGE_LAYOUT_GENERAL;
            *out_access = VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT;
            *out_stage = VK_PIPELINE_STAGE_ALL_COMMANDS_BIT;
            break;
    }
}

static void s6k_vk_layout_dst_sync(
    const s6k_vk_context* ctx,
    VkImageLayout         layout,
    VkAccessFlags*        out_access,
    VkPipelineStageFlags* out_stage
) {
    switch (layout) {
        case VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL:
            *out_access = VK_ACCESS_SHADER_READ_BIT;
            *out_stage = (ctx && ctx->queue_supports_graphics)
                ? (VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_FRAGMENT_SHADER_BIT)
                : VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT;
            break;
        case VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL:
            *out_access = VK_ACCESS_TRANSFER_READ_BIT;
            *out_stage = VK_PIPELINE_STAGE_TRANSFER_BIT;
            break;
        case VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL:
            *out_access = VK_ACCESS_TRANSFER_WRITE_BIT;
            *out_stage = VK_PIPELINE_STAGE_TRANSFER_BIT;
            break;
        default:
            *out_access = VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT;
            *out_stage = VK_PIPELINE_STAGE_ALL_COMMANDS_BIT;
            break;
    }
}

static VkImageUsageFlags s6k_vk_image_usage_from_plan(const s6k_plan_resource_t* r, VkFormat fmt) {
    VkImageUsageFlags u = 0u;
    if (r->usage_flags & S6K_RES_USAGE_SRV) u |= VK_IMAGE_USAGE_SAMPLED_BIT;
    if ((r->usage_flags & S6K_RES_USAGE_UAV) && !s6k_vk_format_is_compressed(fmt)
        && fmt != VK_FORMAT_R8G8_UNORM && fmt != VK_FORMAT_R16G16_UNORM) {
        u |= VK_IMAGE_USAGE_STORAGE_BIT;
    }
    if (r->usage_flags & S6K_RES_USAGE_COPY_SRC) u |= VK_IMAGE_USAGE_TRANSFER_SRC_BIT;
    if (r->usage_flags & S6K_RES_USAGE_COPY_DST) u |= VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    if (r->upload_source != S6K_UPLOAD_NONE) u |= VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    if (u == 0u) u = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT;
    return u;
}

static VkBufferUsageFlags s6k_vk_buffer_usage_from_plan(const s6k_plan_resource_t* r) {
    VkBufferUsageFlags u = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT;
    if (r->usage_flags & S6K_RES_USAGE_CBV) u |= VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT;
    return u;
}

/* =========================================================================
 * External Target Lookup & Temporary Subresource View Management
 * ========================================================================= */
static const s6k_vk_output_binding* s6k_vk_find_external_binding(
    const s6k_vk_bake_targets* targets,
    uint8_t                    external_slot
) {
    if (!targets) return NULL;
    if (external_slot <= S6K_EXT_SLOT_OUT7) {
        for (uint32_t i = 0u; i < targets->output_count; ++i) {
            if (targets->outputs[i].slot_index == external_slot) return &targets->outputs[i];
        }
    } else if (external_slot >= S6K_EXT_SLOT_IN0 && external_slot <= S6K_EXT_SLOT_IN3) {
        uint32_t in_slot = (uint32_t)(external_slot - S6K_EXT_SLOT_IN0);
        for (uint32_t i = 0u; i < targets->input_count; ++i) {
            if (targets->inputs[i].slot_index == in_slot) return &targets->inputs[i];
        }
        /* Also allow caller to pass inputs using raw S6K_EXT_SLOT_IN* slot_index */
        for (uint32_t i = 0u; i < targets->input_count; ++i) {
            if (targets->inputs[i].slot_index == external_slot) return &targets->inputs[i];
        }
        /* For in-place edits (applySurfaceEdit), input may share output slot 0/1 */
        for (uint32_t i = 0u; i < targets->output_count; ++i) {
            if (targets->outputs[i].slot_index == in_slot) return &targets->outputs[i];
        }
    }
    return NULL;
}

static s6k_status s6k_vk_scratch_register_temp_view(s6k_vk_frame_scratch* sc, VkImageView view) {
    if (sc->temp_view_count == sc->temp_view_cap) {
        uint32_t new_cap = sc->temp_view_cap ? (sc->temp_view_cap * 2u) : 32u;
        VkImageView* arr = (VkImageView*)s6k_vk_host_alloc(&sc->ctx->host_alloc, new_cap * sizeof(VkImageView), 8u);
        if (!arr) return S6K_ERR_OUT_OF_HOST_MEMORY;
        if (sc->temp_views) {
            memcpy(arr, sc->temp_views, sc->temp_view_count * sizeof(VkImageView));
            s6k_vk_host_free(&sc->ctx->host_alloc, sc->temp_views, sc->temp_view_cap * sizeof(VkImageView));
        }
        sc->temp_views = arr;
        sc->temp_view_cap = new_cap;
    }
    sc->temp_views[sc->temp_view_count++] = view;
    return S6K_OK;
}

/* =========================================================================
 * Bound Runtime Resource Table (Created During Preflight, Used During Record)
 * ========================================================================= */
typedef struct s6k_vk_bound_res {
    uint8_t                is_external;
    uint8_t                is_buffer;
    uint8_t                needs_upload;
    uint8_t                ext_touched_init;
    VkFormat               format;
    uint32_t               width;
    uint32_t               height;
    uint32_t               mip_levels;
    uint32_t               array_layers;
    VkImage                image;
    VkImageView            full_view;
    VkBuffer               buffer;
    VkDeviceSize           buffer_size;
    int32_t                scratch_img_idx; /* Index into scratch->images[] (-1 if none); stable across growth! */
    int32_t                scratch_buf_idx; /* Index into scratch->buffers[] (-1 if none); stable across growth! */
    VkImageLayout          ext_initial_layout;
    VkImageLayout          ext_final_layout;
    VkImageLayout*         ext_subresource_layouts; /* [mip_levels * array_layers] */
    uint8_t*               ext_subresource_touched; /* [mip_levels * array_layers] */
    /* Staged upload info inside scratch->upload_chunks[] */
    VkBuffer               upload_buf;
    VkDeviceSize           upload_offset;
    VkDeviceSize           upload_bytes;
} s6k_vk_bound_res;

typedef struct s6k_vk_subview_entry {
    uint32_t    res_id;
    uint32_t    base_mip;
    uint32_t    mip_count;
    uint32_t    base_layer;
    uint32_t    layer_count;
    uint8_t     is_array_view;
    VkImageView view;
} s6k_vk_subview_entry;

static s6k_status s6k_vk_resolve_upload_payload(
    const s6k_physical_plan* plan,
    const s6k_preset*        preset,
    s6k_upload_source_t      src,
    const void**             out_data,
    size_t*                  out_bytes
) {
    static const uint8_t k_zero_rgba8[4] = { 0u, 0u, 0u, 0u };
    static const uint8_t k_zero_rgba16f_arr4[32] = { 0u };
    static const uint8_t k_neutral_flow_rgba8[4] = { 255u, 128u, 0u, 255u };

    *out_data = NULL;
    *out_bytes = 0u;
    switch (src) {
        case S6K_UPLOAD_NONE:
            return S6K_OK;
        case S6K_UPLOAD_PRESET_NTC_MLP:
            if (!preset || !preset->has_ntcb || !preset->ntcb.u_ntc_f32) return S6K_ERR_INVALID_ARG;
            *out_data = preset->ntcb.u_ntc_f32;
            *out_bytes = (size_t)preset->ntcb.u_ntc_count * sizeof(float);
            return S6K_OK;
        case S6K_UPLOAD_PRESET_NTC_PBR_HEADER:
            if (!preset || !preset->has_ntcb || !preset->ntcb.pbr_weights_f32) return S6K_ERR_INVALID_ARG;
            *out_data = preset->ntcb.pbr_weights_f32;
            *out_bytes = (size_t)preset->ntcb.pbr_weights_count * sizeof(float);
            return S6K_OK;
        case S6K_UPLOAD_PRESET_NCA_WEIGHTS:
            if (!preset || !preset->has_ncap || !preset->ncap.gpu_weights_f32) return S6K_ERR_INVALID_ARG;
            *out_data = preset->ncap.gpu_weights_f32;
            *out_bytes = (size_t)preset->ncap.gpu_weights_count * sizeof(float);
            return S6K_OK;
        case S6K_UPLOAD_PRESET_NTC_G0:
            if (!preset || !preset->has_ntcb || !preset->ntcb.g0_rgba) return S6K_ERR_INVALID_ARG;
            *out_data = preset->ntcb.g0_rgba;
            *out_bytes = (size_t)preset->ntcb.g0_rgba_bytes;
            return S6K_OK;
        case S6K_UPLOAD_PRESET_NTC_G1:
            if (!preset || !preset->has_ntcb || !preset->ntcb.g1_rgba) return S6K_ERR_INVALID_ARG;
            *out_data = preset->ntcb.g1_rgba;
            *out_bytes = (size_t)preset->ntcb.g1_rgba_bytes;
            return S6K_OK;
        case S6K_UPLOAD_PLAN_SPOT_SEGMENTS:
            if (!plan || !plan->spot_segments_f32 || plan->spot_segment_count == 0u) return S6K_ERR_INVALID_ARG;
            *out_data = plan->spot_segments_f32;
            *out_bytes = (size_t)plan->spot_segment_count * 4u * sizeof(float);
            return S6K_OK;
        case S6K_UPLOAD_ZERO_1X1_RGBA8:
            *out_data = k_zero_rgba8;
            *out_bytes = sizeof(k_zero_rgba8);
            return S6K_OK;
        case S6K_UPLOAD_ZERO_1X1_RGBA16F_ARRAY4:
            *out_data = k_zero_rgba16f_arr4;
            *out_bytes = sizeof(k_zero_rgba16f_arr4);
            return S6K_OK;
        case S6K_UPLOAD_NEUTRAL_FLOW_1X1:
            *out_data = k_neutral_flow_rgba8;
            *out_bytes = sizeof(k_neutral_flow_rgba8);
            return S6K_OK;
        default:
            return S6K_ERR_INVALID_ARG;
    }
}

static s6k_status s6k_vk_get_or_create_subview(
    s6k_vk_context*        ctx,
    s6k_vk_frame_scratch*  sc,
    const s6k_vk_bound_res* br,
    uint32_t               res_id,
    uint32_t               base_mip,
    uint32_t               mip_count,
    uint32_t               base_layer,
    uint32_t               layer_count,
    uint8_t                want_array_view,
    s6k_vk_subview_entry** cache_arr,
    uint32_t*              cache_count,
    uint32_t*              cache_cap,
    VkImageView*           out_view
) {
    if (mip_count == 0u) mip_count = 1u;
    if (layer_count == 0u) layer_count = 1u;

    /* Fast path: scratch image full view or cached single-mip view */
    if (!br->is_external && br->scratch_img_idx >= 0) {
        s6k_vk_scratch_image* si = &sc->images[br->scratch_img_idx];
        if (base_mip == 0u && mip_count == si->mip_levels && base_layer == 0u && layer_count == si->array_layers
            && ((want_array_view != 0u) == (si->array_layers > 1u))) {
            *out_view = si->full_view;
            return S6K_OK;
        }
        if (mip_count == 1u && base_mip < si->mip_levels && base_layer == 0u && layer_count == si->array_layers
            && ((want_array_view != 0u) == (si->array_layers > 1u))) {
            *out_view = si->mip_views[base_mip];
            return S6K_OK;
        }
    }

    /* Fast path: external image view matches exact subresource & type */
    if (br->is_external && br->full_view != VK_NULL_HANDLE
        && base_mip == 0u && mip_count == br->mip_levels
        && base_layer == 0u && layer_count == br->array_layers
        && ((want_array_view != 0u) == (br->array_layers > 1u))) {
        *out_view = br->full_view;
        return S6K_OK;
    }

    /* Deduplicate created temp views within this preflight pass */
    for (uint32_t i = 0u; i < *cache_count; ++i) {
        const s6k_vk_subview_entry* e = &(*cache_arr)[i];
        if (e->res_id == res_id && e->base_mip == base_mip && e->mip_count == mip_count
            && e->base_layer == base_layer && e->layer_count == layer_count
            && e->is_array_view == want_array_view) {
            *out_view = e->view;
            return S6K_OK;
        }
    }

    VkImageViewCreateInfo ivci;
    memset(&ivci, 0, sizeof(ivci));
    ivci.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO;
    ivci.image = br->image;
    ivci.viewType = want_array_view ? VK_IMAGE_VIEW_TYPE_2D_ARRAY : VK_IMAGE_VIEW_TYPE_2D;
    ivci.format = br->format;
    ivci.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    ivci.subresourceRange.baseMipLevel = base_mip;
    ivci.subresourceRange.levelCount = mip_count;
    ivci.subresourceRange.baseArrayLayer = base_layer;
    ivci.subresourceRange.layerCount = layer_count;

    VkImageView view = VK_NULL_HANDLE;
    VkResult vr = ctx->fn.CreateImageView(ctx->device, &ivci, NULL, &view);
    if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

    s6k_status st = s6k_vk_scratch_register_temp_view(sc, view);
    if (st != S6K_OK) {
        ctx->fn.DestroyImageView(ctx->device, view, NULL);
        return st;
    }

    if (*cache_count == *cache_cap) {
        uint32_t new_cap = (*cache_cap) ? (*cache_cap * 2u) : 32u;
        s6k_vk_subview_entry* na = (s6k_vk_subview_entry*)s6k_vk_host_alloc(&ctx->host_alloc, new_cap * sizeof(s6k_vk_subview_entry), 8u);
        if (!na) return S6K_ERR_OUT_OF_HOST_MEMORY;
        if (*cache_arr) {
            memcpy(na, *cache_arr, (*cache_count) * sizeof(s6k_vk_subview_entry));
            s6k_vk_host_free(&ctx->host_alloc, *cache_arr, (*cache_cap) * sizeof(s6k_vk_subview_entry));
        }
        *cache_arr = na;
        *cache_cap = new_cap;
    }
    s6k_vk_subview_entry* slot = &(*cache_arr)[(*cache_count)++];
    slot->res_id = res_id;
    slot->base_mip = base_mip;
    slot->mip_count = mip_count;
    slot->base_layer = base_layer;
    slot->layer_count = layer_count;
    slot->is_array_view = want_array_view;
    slot->view = view;
    *out_view = view;
    return S6K_OK;
}

/* =========================================================================
 * Core Physical Plan Recorder (100% Preflight-Before-Recording Atomicity!)
 * ========================================================================= */
S6K_API s6k_status s6k_vk_record_physical_plan(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    VkCommandBuffer            cmd,
    const s6k_physical_plan*   plan,
    const s6k_preset*          preset,
    const s6k_vk_bake_targets* targets
) {
    if (!ctx || !scratch || scratch->ctx != ctx || cmd == VK_NULL_HANDLE || !plan) {
        return S6K_ERR_INVALID_ARG;
    }
    if (s6k_atomic_load_u32(&ctx->device_lost) != 0u) return S6K_ERR_DEVICE_LOST;
    if (plan->abi_version != S6K_PLANNER_ABI_VERSION || plan->backend_kind != S6K_BACKEND_VK) {
        return S6K_ERR_INVALID_ARG;
    }
    if (targets && targets->struct_size != sizeof(s6k_vk_bake_targets)) {
        return S6K_ERR_INVALID_ARG;
    }

    /* =====================================================================
     * PHASE 1: PREFLIGHT (Zero commands appended to `cmd` if anything fails!)
     * ===================================================================== */
    const uint32_t saved_upload_chunk = scratch->active_upload_chunk;
    const VkDeviceSize saved_upload_cursor =
        (scratch->upload_chunk_count > 0u) ? scratch->upload_chunks[scratch->active_upload_chunk].cursor : 0u;
    const uint32_t saved_used_sets = scratch->used_descriptor_sets;
    const uint32_t saved_temp_views = scratch->temp_view_count;
    const uint32_t saved_img_count = scratch->image_count;
    const uint32_t saved_buf_count = scratch->buffer_count;

    /* 1a. Check descriptor set budget before touching pool */
    uint32_t needed_sets = plan->required_vk_descriptor_sets ? plan->required_vk_descriptor_sets : plan->dispatch_count;
    if (scratch->used_descriptor_sets + needed_sets > scratch->max_descriptor_sets) {
        return S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED;
    }

    /* Save prior in_use flags on cached scratch objects for exact preflight rollback */
    uint8_t* saved_img_in_use = NULL;
    uint8_t* saved_buf_in_use = NULL;
    if (saved_img_count > 0u) {
        saved_img_in_use = (uint8_t*)s6k_vk_host_alloc(&ctx->host_alloc, saved_img_count, 8u);
        if (!saved_img_in_use) return S6K_ERR_OUT_OF_HOST_MEMORY;
        for (uint32_t i = 0u; i < saved_img_count; ++i) saved_img_in_use[i] = scratch->images[i].in_use;
    }
    if (saved_buf_count > 0u) {
        saved_buf_in_use = (uint8_t*)s6k_vk_host_alloc(&ctx->host_alloc, saved_buf_count, 8u);
        if (!saved_buf_in_use) {
            s6k_vk_host_free(&ctx->host_alloc, saved_img_in_use, saved_img_count);
            return S6K_ERR_OUT_OF_HOST_MEMORY;
        }
        for (uint32_t i = 0u; i < saved_buf_count; ++i) saved_buf_in_use[i] = scratch->buffers[i].in_use;
    }

    s6k_vk_bound_res* bound = (s6k_vk_bound_res*)s6k_vk_host_alloc(
        &ctx->host_alloc, (plan->resource_count ? plan->resource_count : 1u) * sizeof(s6k_vk_bound_res), 8u
    );
    VkDescriptorSet* dispatch_sets = NULL;
    VkDescriptorSetLayout* dispatch_set_layouts = NULL;
    uint32_t allocated_sets = 0u;
    VkBuffer* dispatch_cbv_bufs = NULL;
    VkDeviceSize* dispatch_cbv_offs = NULL;
    s6k_vk_subview_entry* subviews = NULL;
    uint32_t subview_count = 0u;
    uint32_t subview_cap = 0u;
    VkImageView* bound_views = NULL; /* [dispatch_count * S6K_PLAN_MAX_BINDINGS] */

    s6k_status st = S6K_OK;
    if (!bound) {
        st = S6K_ERR_OUT_OF_HOST_MEMORY;
        goto preflight_fail;
    }

    if (plan->dispatch_count > 0u) {
        dispatch_sets = (VkDescriptorSet*)s6k_vk_host_alloc(&ctx->host_alloc, plan->dispatch_count * sizeof(VkDescriptorSet), 8u);
        dispatch_set_layouts = (VkDescriptorSetLayout*)s6k_vk_host_alloc(&ctx->host_alloc, plan->dispatch_count * sizeof(VkDescriptorSetLayout), 8u);
        dispatch_cbv_bufs = (VkBuffer*)s6k_vk_host_alloc(&ctx->host_alloc, plan->dispatch_count * sizeof(VkBuffer), 8u);
        dispatch_cbv_offs = (VkDeviceSize*)s6k_vk_host_alloc(&ctx->host_alloc, plan->dispatch_count * sizeof(VkDeviceSize), 8u);
        bound_views = (VkImageView*)s6k_vk_host_alloc(&ctx->host_alloc, (size_t)plan->dispatch_count * S6K_PLAN_MAX_BINDINGS * sizeof(VkImageView), 8u);
        if (!dispatch_sets || !dispatch_set_layouts || !dispatch_cbv_bufs || !dispatch_cbv_offs || !bound_views) {
            st = S6K_ERR_OUT_OF_HOST_MEMORY;
            goto preflight_fail;
        }
    }

    /* 1b. Validate features, external targets, output alias safety, and compute upload bytes */
    VkDeviceSize cbv_align = ctx->phys_props.limits.minUniformBufferOffsetAlignment;
    if (cbv_align < 256u) cbv_align = 256u;
    VkDeviceSize upload_need = 0u;

    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        const s6k_plan_resource_t* r = &plan->resources[i];
        s6k_vk_bound_res* br = &bound[i];
        br->is_external = r->is_external;
        br->is_buffer = (r->kind == S6K_PLAN_RES_BUFFER) ? 1u : 0u;

        if (!br->is_buffer) {
            VkFormat vf = s6k_vk_format_from_plan(r->format);
            if (vf == VK_FORMAT_UNDEFINED) {
                st = S6K_ERR_INVALID_ARG;
                goto preflight_fail;
            }
            if ((vf == VK_FORMAT_BC5_UNORM_BLOCK || vf == VK_FORMAT_BC7_UNORM_BLOCK)
                && !ctx->enabled_features.texture_compression_bc) {
                st = S6K_ERR_FEATURE_NOT_ENABLED;
                goto preflight_fail;
            }
            if (vf == VK_FORMAT_ASTC_4x4_UNORM_BLOCK && !ctx->enabled_features.texture_compression_astc_ldr) {
                st = S6K_ERR_FEATURE_NOT_ENABLED;
                goto preflight_fail;
            }
            if (vf == VK_FORMAT_R16G16_UNORM && !ctx->adapter_info.supports_r16g16_unorm) {
                st = S6K_ERR_FEATURE_NOT_ENABLED;
                goto preflight_fail;
            }
            br->format = vf;
            br->width = r->width;
            br->height = r->height;
            br->mip_levels = r->mip_levels ? r->mip_levels : 1u;
            br->array_layers = r->layers ? r->layers : 1u;
        } else {
            br->buffer_size = r->byte_size ? r->byte_size : 256u;
        }

        if (r->is_external) {
            const s6k_vk_output_binding* eb = s6k_vk_find_external_binding(targets, r->external_slot);
            if (!eb || eb->image == VK_NULL_HANDLE) {
                st = S6K_ERR_INVALID_ARG;
                goto preflight_fail;
            }
            if (eb->width < r->width || eb->height < r->height) {
                st = S6K_ERR_INVALID_ARG;
                goto preflight_fail;
            }
            uint32_t eb_layers = eb->array_layers ? eb->array_layers : 1u;
            uint32_t eb_mips = eb->mip_levels ? eb->mip_levels : 1u;
            if (r->target_layer >= eb_layers || eb_mips < (r->mip_levels ? r->mip_levels : 1u)) {
                st = S6K_ERR_INVALID_ARG;
                goto preflight_fail;
            }
            br->image = eb->image;
            br->full_view = eb->view;
            if (eb->format != VK_FORMAT_UNDEFINED) br->format = eb->format;
            br->width = eb->width;
            br->height = eb->height;
            br->mip_levels = eb_mips;
            br->array_layers = eb_layers;
            br->ext_initial_layout = eb->initial_layout;
            br->ext_final_layout = (eb->final_layout != VK_IMAGE_LAYOUT_UNDEFINED)
                ? eb->final_layout : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            br->ext_subresource_layouts = (VkImageLayout*)s6k_vk_host_alloc(
                &ctx->host_alloc, (size_t)eb_mips * eb_layers * sizeof(VkImageLayout), 8u
            );
            br->ext_subresource_touched = (uint8_t*)s6k_vk_host_alloc(
                &ctx->host_alloc, (size_t)eb_mips * eb_layers, 8u
            );
            if (!br->ext_subresource_layouts || !br->ext_subresource_touched) {
                st = S6K_ERR_OUT_OF_HOST_MEMORY;
                goto preflight_fail;
            }
            for (uint32_t s = 0u; s < eb_mips * eb_layers; ++s) {
                br->ext_subresource_layouts[s] = br->ext_initial_layout;
            }
        }

        if (r->upload_source != S6K_UPLOAD_NONE) {
            const void* udata = NULL;
            size_t ubytes = 0u;
            st = s6k_vk_resolve_upload_payload(plan, preset, r->upload_source, &udata, &ubytes);
            if (st != S6K_OK) goto preflight_fail;
            br->needs_upload = 1u;
            br->upload_bytes = (VkDeviceSize)ubytes;
            upload_need = s6k_vk_exec_align_up(upload_need, 512u) + (VkDeviceSize)ubytes;
        }
    }

    /* Check overlapping external output (VkImage, target_layer) aliases */
    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        if (!plan->resources[i].is_external_out) continue;
        for (uint32_t j = i + 1u; j < plan->resource_count; ++j) {
            if (!plan->resources[j].is_external_out) continue;
            if (bound[i].image == bound[j].image
                && plan->resources[i].target_layer == plan->resources[j].target_layer) {
                st = S6K_ERR_INVALID_ARG;
                goto preflight_fail;
            }
        }
    }

    /* Compute total CBV upload bytes across all dispatches */
    for (uint32_t op_i = 0u; op_i < plan->op_count; ++op_i) {
        if (plan->ops[op_i].kind == S6K_OP_DISPATCH) {
            uint32_t usz = plan->ops[op_i].u.dispatch.uniform_byte_size;
            if (usz == 0u) usz = 16u;
            upload_need = s6k_vk_exec_align_up(upload_need, cbv_align) + usz;
        }
    }

    /* Reserve upload arena space upfront (appends chunk on overflow without touching prior bake chunks!) */
    if (upload_need > 0u) {
        st = s6k_vk_scratch_reserve_upload_space(scratch, upload_need + 1024u);
        if (st != S6K_OK) goto preflight_fail;
    }

    /* 1c. Ensure 1x1 dummy resources exist */
    st = s6k_vk_scratch_ensure_dummies(scratch);
    if (st != S6K_OK) goto preflight_fail;

    /* 1d. Acquire planner-managed scratch images & buffers */
    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        const s6k_plan_resource_t* r = &plan->resources[i];
        s6k_vk_bound_res* br = &bound[i];
        br->scratch_img_idx = -1;
        br->scratch_buf_idx = -1;
        if (r->is_external) continue;
        if (r->role == S6K_ROLE_UNIFORM_RING) continue;

        if (br->is_buffer) {
            s6k_vk_scratch_buffer* sb = NULL;
            VkBufferUsageFlags bu = s6k_vk_buffer_usage_from_plan(r);
            st = s6k_vk_scratch_acquire_buffer(scratch, br->buffer_size, bu, 0u /* device_local */, &sb);
            if (st != S6K_OK) goto preflight_fail;
            br->scratch_buf_idx = (int32_t)(sb - scratch->buffers);
            br->buffer = sb->buffer;
            br->buffer_size = sb->size;
        } else {
            s6k_vk_scratch_image* si = NULL;
            VkImageUsageFlags iu = s6k_vk_image_usage_from_plan(r, br->format);
            st = s6k_vk_scratch_acquire_image(
                scratch, br->format, br->width, br->height, br->mip_levels, br->array_layers, iu, &si
            );
            if (st != S6K_OK) goto preflight_fail;
            br->scratch_img_idx = (int32_t)(si - scratch->images);
            br->image = si->image;
            br->full_view = si->full_view;
        }
    }

    /* 1e. Pre-create all required per-dispatch subviews, check kernel IDs & barrier subresource bounds */
    uint32_t d_idx = 0u;
    for (uint32_t op_i = 0u; op_i < plan->op_count; ++op_i) {
        if (plan->ops[op_i].kind == S6K_OP_BARRIER_TEX) {
            const s6k_op_barrier_tex_t* bt = &plan->ops[op_i].u.barrier_tex;
            if (bt->res_id >= plan->resource_count || bound[bt->res_id].is_buffer
                || bt->mip >= bound[bt->res_id].mip_levels || bt->layer >= bound[bt->res_id].array_layers) {
                st = S6K_ERR_INVALID_ARG;
                goto preflight_fail;
            }
            continue;
        }
        if (plan->ops[op_i].kind != S6K_OP_DISPATCH) continue;
        const s6k_op_dispatch_t* dp = &plan->ops[op_i].u.dispatch;
        if ((uint32_t)dp->kernel_id >= S6K_PHASE1_KERNEL_COUNT) {
            st = S6K_ERR_INVALID_ARG;
            goto preflight_fail;
        }
        const s6k_kernel_abi_t* abi = &S6K_KERNEL_ABI[dp->kernel_id];
        for (uint32_t b = 0u; b < dp->binding_count && b < S6K_PLAN_MAX_BINDINGS; ++b) {
            const s6k_plan_binding_t* pb = &dp->bindings[b];
            if (pb->res_id == S6K_PLAN_INVALID_RES_ID) continue;
            if (pb->res_id >= plan->resource_count) {
                st = S6K_ERR_INVALID_ARG;
                goto preflight_fail;
            }
            const s6k_vk_bound_res* br = &bound[pb->res_id];
            if (!br->is_buffer) {
                uint8_t want_arr = (pb->resource_kind == S6K_RES_TEX2D_ARRAY
                                    || pb->resource_kind == S6K_RES_RW_TEX2D_ARRAY) ? 1u : 0u;
                /* Also check ABI resource_kind for exact view dimension match */
                for (uint32_t ab = 0u; ab < abi->vk_binding_count; ++ab) {
                    if (abi->vk_bindings[ab].binding == pb->vk_binding) {
                        want_arr = (abi->vk_bindings[ab].resource_kind == S6K_RES_TEX2D_ARRAY
                                    || abi->vk_bindings[ab].resource_kind == S6K_RES_RW_TEX2D_ARRAY) ? 1u : 0u;
                        break;
                    }
                }
                VkImageView v = VK_NULL_HANDLE;
                st = s6k_vk_get_or_create_subview(
                    ctx, scratch, br, pb->res_id,
                    pb->base_mip, pb->mip_count ? pb->mip_count : 1u,
                    pb->base_layer, pb->layer_count ? pb->layer_count : (want_arr ? br->array_layers : 1u),
                    want_arr,
                    &subviews, &subview_count, &subview_cap, &v
                );
                if (st != S6K_OK) goto preflight_fail;
                bound_views[(size_t)d_idx * S6K_PLAN_MAX_BINDINGS + b] = v;
            }
        }
        d_idx++;
    }

    /* 1f. Copy upload payloads & dispatch uniforms into HOST_COHERENT upload arena BEFORE descriptor alloc (G08) */
    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        if (!bound[i].needs_upload) continue;
        const void* udata = NULL;
        size_t ubytes = 0u;
        (void)s6k_vk_resolve_upload_payload(plan, preset, plan->resources[i].upload_source, &udata, &ubytes);
        void* dst_ptr = NULL;
        st = s6k_vk_scratch_alloc_upload(scratch, (VkDeviceSize)ubytes, 512u, &bound[i].upload_buf, &bound[i].upload_offset, &dst_ptr);
        if (st != S6K_OK) goto preflight_fail;
        memcpy(dst_ptr, udata, ubytes);
    }

    d_idx = 0u;
    for (uint32_t op_i = 0u; op_i < plan->op_count; ++op_i) {
        if (plan->ops[op_i].kind != S6K_OP_DISPATCH) continue;
        const s6k_op_dispatch_t* dp = &plan->ops[op_i].u.dispatch;
        uint32_t usz = dp->uniform_byte_size ? dp->uniform_byte_size : 16u;
        void* dst_ptr = NULL;
        st = s6k_vk_scratch_alloc_upload(scratch, usz, cbv_align, &dispatch_cbv_bufs[d_idx], &dispatch_cbv_offs[d_idx], &dst_ptr);
        if (st != S6K_OK) goto preflight_fail;
        memcpy(dst_ptr, dp->uniform_u32, usz);
        dispatch_set_layouts[d_idx] = ctx->ds_layouts[dp->kernel_id];
        d_idx++;
    }

    /* 1g. Allocate ALL descriptor sets atomically as the FINAL fallible step in preflight (G08) */
    if (plan->dispatch_count > 0u) {
        VkDescriptorSetAllocateInfo dsai;
        memset(&dsai, 0, sizeof(dsai));
        dsai.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO;
        dsai.descriptorPool = scratch->desc_pool;
        dsai.descriptorSetCount = plan->dispatch_count;
        dsai.pSetLayouts = dispatch_set_layouts;

        VkResult vr = ctx->fn.AllocateDescriptorSets(ctx->device, &dsai, dispatch_sets);
        if (vr != VK_SUCCESS) {
            st = s6k_vk_status_from_result(ctx, vr);
            goto preflight_fail;
        }
        allocated_sets = plan->dispatch_count;
        scratch->used_descriptor_sets += plan->dispatch_count;
    }

    /* =====================================================================
     * PHASE 2: RECORD (Preflight 100% succeeded — append commands to `cmd`!)
     * ===================================================================== */
    s6k_vk_cmd_init_dummies_if_needed(scratch, cmd);

    /* 2a. Record initial preset/static uploads & optional 0xA5 staging prefill */
    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        const s6k_plan_resource_t* r = &plan->resources[i];
        s6k_vk_bound_res* br = &bound[i];

        if (r->role == S6K_ROLE_ALPHA_HIST && br->buffer != VK_NULL_HANDLE) {
            scratch->last_alpha_hist_buf = br->buffer;
        }
        if (r->role == S6K_ROLE_ALPHA_SCALE && br->buffer != VK_NULL_HANDLE) {
            scratch->last_alpha_scale_buf = br->buffer;
        }

        if (scratch->staging_prefill_enabled
            && (r->role == S6K_ROLE_STAGE0 || r->role == S6K_ROLE_STAGE1)
            && br->buffer != VK_NULL_HANDLE) {
            uint32_t b = (uint32_t)scratch->staging_prefill_byte;
            uint32_t word = b | (b << 8u) | (b << 16u) | (b << 24u);
            VkDeviceSize fill_sz = br->buffer_size & ~(VkDeviceSize)3u;
            if (fill_sz > 0u) {
                ctx->fn.CmdFillBuffer(cmd, br->buffer, 0u, fill_sz, word);
                s6k_vk_cmd_buffer_barrier(
                    ctx, cmd, br->buffer, 0u, fill_sz,
                    VK_ACCESS_TRANSFER_WRITE_BIT,
                    VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_TRANSFER_READ_BIT,
                    VK_PIPELINE_STAGE_TRANSFER_BIT,
                    VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_TRANSFER_BIT
                );
            }
        }

        if (!br->needs_upload) continue;
        if (br->is_buffer) {
            VkBufferCopy bc;
            bc.srcOffset = br->upload_offset;
            bc.dstOffset = 0u;
            bc.size = br->upload_bytes;
            ctx->fn.CmdCopyBuffer(cmd, br->upload_buf, br->buffer, 1u, &bc);
            s6k_vk_cmd_buffer_barrier(
                ctx, cmd, br->buffer, 0u, br->upload_bytes,
                VK_ACCESS_TRANSFER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT,
                VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT
            );
        } else {
            s6k_vk_cmd_image_barrier(
                ctx, cmd, br->image,
                VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
                0u, VK_ACCESS_TRANSFER_WRITE_BIT,
                VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
                0u, br->mip_levels, 0u, br->array_layers
            );
            VkBufferImageCopy bic;
            memset(&bic, 0, sizeof(bic));
            bic.bufferOffset = br->upload_offset;
            bic.bufferRowLength = 0u;
            bic.bufferImageHeight = 0u;
            bic.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
            bic.imageSubresource.mipLevel = 0u;
            bic.imageSubresource.baseArrayLayer = 0u;
            bic.imageSubresource.layerCount = br->array_layers;
            bic.imageExtent.width = br->width;
            bic.imageExtent.height = br->height;
            bic.imageExtent.depth = 1u;
            ctx->fn.CmdCopyBufferToImage(cmd, br->upload_buf, br->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1u, &bic);

            s6k_vk_cmd_image_barrier(
                ctx, cmd, br->image,
                VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
                VK_ACCESS_TRANSFER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT,
                VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                0u, br->mip_levels, 0u, br->array_layers
            );
            if (br->scratch_img_idx >= 0) {
                s6k_vk_scratch_image* si = &scratch->images[br->scratch_img_idx];
                for (uint32_t s = 0u; s < br->mip_levels * br->array_layers; ++s) {
                    si->subresource_layouts[s] = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                }
            }
        }
    }

    /* 2b. Walk lowered physical ops in exact deterministic order */
    d_idx = 0u;
    uint8_t compute_pending = 0u;
    for (uint32_t op_i = 0u; op_i < plan->op_count; ++op_i) {
        const s6k_plan_op_t* op = &plan->ops[op_i];

        switch (op->kind) {
            case S6K_OP_BARRIER_TEX: {
                const s6k_op_barrier_tex_t* bt = &op->u.barrier_tex;
                s6k_vk_bound_res* br = &bound[bt->res_id];
                VkImageLayout old_l, new_l;
                VkAccessFlags src_a, dst_a;
                VkPipelineStageFlags src_s, dst_s;
                s6k_vk_access_info(ctx, bt->before, &old_l, &src_a, &src_s);
                s6k_vk_access_info(ctx, bt->after, &new_l, &dst_a, &dst_s);

                uint32_t sub_idx = bt->layer * br->mip_levels + bt->mip;
                if (br->is_external) {
                    old_l = br->ext_subresource_layouts[sub_idx];
                    if (old_l == VK_IMAGE_LAYOUT_UNDEFINED) {
                        src_a = 0u;
                        src_s = VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT;
                    } else if (src_a == 0u) {
                        src_a = VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT;
                        src_s = VK_PIPELINE_STAGE_ALL_COMMANDS_BIT;
                    }
                    if (bt->after == S6K_ACCESS_SHADER_READ && br->ext_final_layout != VK_IMAGE_LAYOUT_UNDEFINED) {
                        new_l = br->ext_final_layout;
                        s6k_vk_layout_dst_sync(ctx, new_l, &dst_a, &dst_s);
                    }
                    /* Sync layout tracking & touched bit across any aliased external in/out handle (e.g. in-place surfaceEdit) */
                    for (uint32_t k = 0u; k < plan->resource_count; ++k) {
                        if (bound[k].is_external && bound[k].image == br->image
                            && bound[k].ext_subresource_layouts
                            && sub_idx < bound[k].mip_levels * bound[k].array_layers) {
                            bound[k].ext_subresource_layouts[sub_idx] = new_l;
                            if (bound[k].ext_subresource_touched) {
                                bound[k].ext_subresource_touched[sub_idx] = 1u;
                            }
                        }
                    }
                } else if (br->scratch_img_idx >= 0) {
                    s6k_vk_scratch_image* si = &scratch->images[br->scratch_img_idx];
                    if (bt->before == S6K_ACCESS_UNDEFINED && !br->needs_upload) {
                        old_l = VK_IMAGE_LAYOUT_UNDEFINED;
                        src_a = 0u;
                        src_s = VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT;
                    } else {
                        old_l = si->subresource_layouts[sub_idx];
                        if (bt->before == S6K_ACCESS_UNDEFINED && br->needs_upload) {
                            src_a = VK_ACCESS_TRANSFER_WRITE_BIT | VK_ACCESS_SHADER_READ_BIT;
                            src_s = VK_PIPELINE_STAGE_TRANSFER_BIT | VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT;
                        }
                    }
                    si->subresource_layouts[sub_idx] = new_l;
                }

                s6k_vk_cmd_image_barrier(
                    ctx, cmd, br->image, old_l, new_l, src_a, dst_a, src_s, dst_s,
                    bt->mip, 1u, bt->layer, 1u
                );
                if ((src_s & (VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_ALL_COMMANDS_BIT)) != 0u
                    && (dst_s & (VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_ALL_COMMANDS_BIT)) != 0u
                    && (src_a & (VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_MEMORY_WRITE_BIT)) != 0u
                    && (dst_a & (VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT
                                 | VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT)) != 0u) {
                    compute_pending = 0u;
                }
                break;
            }

            case S6K_OP_BARRIER_BUF: {
                const s6k_op_barrier_buf_t* bb = &op->u.barrier_buf;
                s6k_vk_bound_res* br = &bound[bb->res_id];
                VkImageLayout dummy_l0, dummy_l1;
                VkAccessFlags src_a, dst_a;
                VkPipelineStageFlags src_s, dst_s;
                s6k_vk_access_info(ctx, bb->before, &dummy_l0, &src_a, &src_s);
                s6k_vk_access_info(ctx, bb->after, &dummy_l1, &dst_a, &dst_s);
                s6k_vk_cmd_buffer_barrier(ctx, cmd, br->buffer, 0u, VK_WHOLE_SIZE, src_a, dst_a, src_s, dst_s);
                if ((src_s & (VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_ALL_COMMANDS_BIT)) != 0u
                    && (dst_s & (VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_ALL_COMMANDS_BIT)) != 0u
                    && (src_a & (VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_MEMORY_WRITE_BIT)) != 0u
                    && (dst_a & (VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT
                                 | VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT)) != 0u) {
                    compute_pending = 0u;
                }
                break;
            }

            case S6K_OP_BARRIER_UAV: {
                const s6k_op_barrier_uav_t* bu = &op->u.barrier_uav;
                s6k_vk_bound_res* br = &bound[bu->res_id];
                if (br->is_buffer) {
                    s6k_vk_cmd_buffer_barrier(
                        ctx, cmd, br->buffer, 0u, VK_WHOLE_SIZE,
                        VK_ACCESS_SHADER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT,
                        VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT
                    );
                } else {
                    /* Layout-agnostic compute UAV memory barrier: never asserts GENERAL on partially-transitioned mip chains! */
                    VkMemoryBarrier mb;
                    memset(&mb, 0, sizeof(mb));
                    mb.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER;
                    mb.srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT;
                    mb.dstAccessMask = VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT;
                    ctx->fn.CmdPipelineBarrier(
                        cmd,
                        VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                        VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                        0u, 1u, &mb, 0u, NULL, 0u, NULL
                    );
                }
                compute_pending = 0u;
                break;
            }

            case S6K_OP_CLEAR_BUFFER: {
                const s6k_op_clear_buffer_t* cb = &op->u.clear_buf;
                s6k_vk_bound_res* br = &bound[cb->res_id];
                /* Rev-3 exact v6.7 cutout rule: 1032 once, then 1024 leaving bins[256..257] intact! */
                ctx->fn.CmdFillBuffer(cmd, br->buffer, cb->offset, cb->size, 0u);
                break;
            }

            case S6K_OP_COPY_BUF_TO_TEX: {
                const s6k_op_copy_buf_to_tex_t* cp = &op->u.copy_b2t;
                const s6k_vk_bound_res* src_br = &bound[cp->src_res_id];
                const s6k_vk_bound_res* dst_br = &bound[cp->dst_res_id];
                const s6k_stage_slice_t* sl = &plan->stage_slices[cp->stage_slice_index];

                VkBufferImageCopy r;
                memset(&r, 0, sizeof(r));
                r.bufferOffset = sl->byte_offset;
                r.bufferRowLength = sl->vk_buffer_row_length;
                r.bufferImageHeight = 0u;
                r.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
                r.imageSubresource.mipLevel = cp->dst_mip;
                r.imageSubresource.baseArrayLayer = cp->dst_layer;
                r.imageSubresource.layerCount = 1u;
                r.imageOffset.x = (int32_t)cp->dst_x;
                r.imageOffset.y = (int32_t)cp->dst_y;
                r.imageOffset.z = 0;
                r.imageExtent.width = cp->logical_w;
                r.imageExtent.height = cp->logical_h;
                r.imageExtent.depth = 1u;

                ctx->fn.CmdCopyBufferToImage(
                    cmd, src_br->buffer, dst_br->image,
                    VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1u, &r
                );
                break;
            }

            case S6K_OP_COPY_TEX_TO_TEX: {
                const s6k_op_copy_tex_to_tex_t* cp = &op->u.copy_t2t;
                const s6k_vk_bound_res* src_br = &bound[cp->src_res_id];
                const s6k_vk_bound_res* dst_br = &bound[cp->dst_res_id];

                VkImageCopy r;
                memset(&r, 0, sizeof(r));
                r.srcSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
                r.srcSubresource.mipLevel = cp->src_mip;
                r.srcSubresource.baseArrayLayer = cp->src_layer;
                r.srcSubresource.layerCount = 1u;
                r.srcOffset.x = (int32_t)cp->src_x;
                r.srcOffset.y = (int32_t)cp->src_y;
                r.srcOffset.z = 0;
                r.dstSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
                r.dstSubresource.mipLevel = cp->dst_mip;
                r.dstSubresource.baseArrayLayer = cp->dst_layer;
                r.dstSubresource.layerCount = 1u;
                r.dstOffset.x = (int32_t)cp->dst_x;
                r.dstOffset.y = (int32_t)cp->dst_y;
                r.dstOffset.z = 0;
                r.extent.width = cp->logical_w;
                r.extent.height = cp->logical_h;
                r.extent.depth = 1u;

                ctx->fn.CmdCopyImage(
                    cmd,
                    src_br->image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
                    dst_br->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
                    1u, &r
                );
                break;
            }

            case S6K_OP_DISPATCH: {
                const s6k_op_dispatch_t* dp = &op->u.dispatch;
                const s6k_kernel_abi_t* abi = &S6K_KERNEL_ABI[dp->kernel_id];
                VkDescriptorSet dset = dispatch_sets[d_idx];

                VkWriteDescriptorSet writes[16];
                VkDescriptorBufferInfo buf_infos[16];
                VkDescriptorImageInfo img_infos[16];
                uint32_t wc = 0u;

                for (uint32_t ab = 0u; ab < abi->vk_binding_count; ++ab) {
                    const s6k_vk_binding_abi_t* vb = &abi->vk_bindings[ab];
                    VkWriteDescriptorSet* w = &writes[wc];
                    memset(w, 0, sizeof(*w));
                    w->sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
                    w->dstSet = dset;
                    w->dstBinding = vb->binding;
                    w->descriptorCount = 1u;
                    w->descriptorType = (VkDescriptorType)vb->descriptor_type;

                    if (vb->descriptor_type == S6K_VK_DESC_UNIFORM_BUFFER) {
                        buf_infos[wc].buffer = dispatch_cbv_bufs[d_idx];
                        buf_infos[wc].offset = dispatch_cbv_offs[d_idx];
                        buf_infos[wc].range = dp->uniform_byte_size ? dp->uniform_byte_size : 16u;
                        w->pBufferInfo = &buf_infos[wc];
                    } else if (vb->descriptor_type == S6K_VK_DESC_SAMPLER) {
                        img_infos[wc].sampler = (dp->sampler_mode == S6K_SAMPLER_CLAMP)
                            ? ctx->sampler_clamp : ctx->sampler_wrap;
                        img_infos[wc].imageView = VK_NULL_HANDLE;
                        img_infos[wc].imageLayout = VK_IMAGE_LAYOUT_UNDEFINED;
                        w->pImageInfo = &img_infos[wc];
                    } else {
                        /* Find matching binding in plan op */
                        int32_t found = -1;
                        for (uint32_t b = 0u; b < dp->binding_count && b < S6K_PLAN_MAX_BINDINGS; ++b) {
                            if (dp->bindings[b].vk_binding == vb->binding) {
                                found = (int32_t)b;
                                break;
                            }
                        }

                        if (vb->descriptor_type == S6K_VK_DESC_STORAGE_BUFFER) {
                            if (found >= 0 && dp->bindings[found].res_id != S6K_PLAN_INVALID_RES_ID) {
                                const s6k_plan_binding_t* pb = &dp->bindings[found];
                                const s6k_vk_bound_res* br = &bound[pb->res_id];
                                buf_infos[wc].buffer = br->buffer;
                                buf_infos[wc].offset = pb->buf_offset;
                                buf_infos[wc].range = pb->buf_size ? pb->buf_size : VK_WHOLE_SIZE;
                            } else {
                                buf_infos[wc].buffer = scratch->dummy_buf->buffer;
                                buf_infos[wc].offset = 0u;
                                buf_infos[wc].range = VK_WHOLE_SIZE;
                            }
                            w->pBufferInfo = &buf_infos[wc];
                        } else {
                            uint8_t is_storage = (vb->descriptor_type == S6K_VK_DESC_STORAGE_IMAGE) ? 1u : 0u;
                            uint8_t want_arr = (vb->resource_kind == S6K_RES_TEX2D_ARRAY
                                                || vb->resource_kind == S6K_RES_RW_TEX2D_ARRAY) ? 1u : 0u;
                            img_infos[wc].sampler = VK_NULL_HANDLE;
                            if (found >= 0 && dp->bindings[found].res_id != S6K_PLAN_INVALID_RES_ID) {
                                const s6k_plan_binding_t* pb = &dp->bindings[found];
                                s6k_vk_bound_res* br = &bound[pb->res_id];
                                if (br->is_external && br->ext_subresource_touched) {
                                    uint32_t mc = pb->mip_count ? pb->mip_count : 1u;
                                    uint32_t lc = pb->layer_count ? pb->layer_count : 1u;
                                    for (uint32_t ll = pb->base_layer; ll < pb->base_layer + lc && ll < br->array_layers; ++ll) {
                                        for (uint32_t mm = pb->base_mip; mm < pb->base_mip + mc && mm < br->mip_levels; ++mm) {
                                            uint32_t sub = ll * br->mip_levels + mm;
                                            for (uint32_t k = 0u; k < plan->resource_count; ++k) {
                                                if (bound[k].is_external && bound[k].image == br->image
                                                    && bound[k].ext_subresource_touched
                                                    && sub < bound[k].mip_levels * bound[k].array_layers) {
                                                    bound[k].ext_subresource_touched[sub] = 1u;
                                                }
                                            }
                                        }
                                    }
                                }
                                img_infos[wc].imageView = bound_views[(size_t)d_idx * S6K_PLAN_MAX_BINDINGS + (uint32_t)found];
                                img_infos[wc].imageLayout = is_storage
                                    ? VK_IMAGE_LAYOUT_GENERAL : VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                            } else if (is_storage) {
                                img_infos[wc].imageView = want_arr
                                    ? scratch->dummy_uav_tex2d_arr->full_view : scratch->dummy_uav_tex2d->full_view;
                                img_infos[wc].imageLayout = VK_IMAGE_LAYOUT_GENERAL;
                            } else {
                                img_infos[wc].imageView = want_arr
                                    ? scratch->dummy_srv_tex2d_arr->full_view : scratch->dummy_srv_tex2d->full_view;
                                img_infos[wc].imageLayout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
                            }
                            w->pImageInfo = &img_infos[wc];
                        }
                    }
                    wc++;
                }

                /* Serialize back-to-back compute dispatches that had no intervening
                 * COMPUTE->COMPUTE write->read/write barrier (e.g. only TOP_OF_PIPE
                 * UNDEFINED->GENERAL output transitions between cs_mip_joint[_ext] and
                 * cs_pack_gltf_pbr, or between Pass A and Pass B). Prevents concurrent-
                 * compute texture/image cache hazards on discrete Vulkan drivers while
                 * adding zero barriers to already-synchronized dispatches. */
                if (compute_pending) {
                    VkMemoryBarrier mb;
                    memset(&mb, 0, sizeof(mb));
                    mb.sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER;
                    mb.srcAccessMask = VK_ACCESS_SHADER_WRITE_BIT;
                    mb.dstAccessMask = VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT;
                    ctx->fn.CmdPipelineBarrier(
                        cmd,
                        VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                        VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
                        0u, 1u, &mb, 0u, NULL, 0u, NULL
                    );
                    compute_pending = 0u;
                }

                ctx->fn.UpdateDescriptorSets(ctx->device, wc, writes, 0u, NULL);
                ctx->fn.CmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, ctx->pipelines[dp->kernel_id]);
                ctx->fn.CmdBindDescriptorSets(
                    cmd, VK_PIPELINE_BIND_POINT_COMPUTE, ctx->pipe_layouts[dp->kernel_id],
                    0u, 1u, &dset, 0u, NULL
                );
                ctx->fn.CmdDispatch(cmd, dp->wg_x, dp->wg_y, dp->wg_z ? dp->wg_z : 1u);
                compute_pending = 1u;
                d_idx++;
                break;
            }

            default:
                break;
        }
    }

    /* 2c. Finalize any touched external subresource (inputs AND outputs) still not in ext_final_layout (G05) */
    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        s6k_vk_bound_res* br = &bound[i];
        if (!br->is_external || br->is_buffer || !br->ext_subresource_layouts || !br->ext_subresource_touched) continue;
        if (br->ext_final_layout == VK_IMAGE_LAYOUT_UNDEFINED) continue;
        for (uint32_t l = 0u; l < br->array_layers; ++l) {
            for (uint32_t m = 0u; m < br->mip_levels; ++m) {
                uint32_t sub = l * br->mip_levels + m;
                if (!br->ext_subresource_touched[sub]) continue;
                VkImageLayout cur_l = br->ext_subresource_layouts[sub];
                if (cur_l == br->ext_final_layout) continue;
                VkAccessFlags dst_a = 0u;
                VkPipelineStageFlags dst_s = 0u;
                s6k_vk_layout_dst_sync(ctx, br->ext_final_layout, &dst_a, &dst_s);
                s6k_vk_cmd_image_barrier(
                    ctx, cmd, br->image, cur_l, br->ext_final_layout,
                    VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT, dst_a,
                    VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, dst_s,
                    m, 1u, l, 1u
                );
                for (uint32_t k = 0u; k < plan->resource_count; ++k) {
                    if (bound[k].is_external && bound[k].image == br->image
                        && bound[k].ext_subresource_layouts
                        && sub < bound[k].mip_levels * bound[k].array_layers) {
                        bound[k].ext_subresource_layouts[sub] = br->ext_final_layout;
                    }
                }
            }
        }
    }

    /* Clean up temporary host-side preflight arrays (GPU resources remain live in scratch!) */
    for (uint32_t i = 0u; i < plan->resource_count; ++i) {
        if (bound[i].ext_subresource_layouts) {
            s6k_vk_host_free(
                &ctx->host_alloc, bound[i].ext_subresource_layouts,
                (size_t)bound[i].mip_levels * bound[i].array_layers * sizeof(VkImageLayout)
            );
        }
        if (bound[i].ext_subresource_touched) {
            s6k_vk_host_free(
                &ctx->host_alloc, bound[i].ext_subresource_touched,
                (size_t)bound[i].mip_levels * bound[i].array_layers
            );
        }
    }
    s6k_vk_host_free(&ctx->host_alloc, subviews, subview_cap * sizeof(s6k_vk_subview_entry));
    s6k_vk_host_free(&ctx->host_alloc, bound_views, (size_t)plan->dispatch_count * S6K_PLAN_MAX_BINDINGS * sizeof(VkImageView));
    s6k_vk_host_free(&ctx->host_alloc, dispatch_cbv_bufs, plan->dispatch_count * sizeof(VkBuffer));
    s6k_vk_host_free(&ctx->host_alloc, dispatch_cbv_offs, plan->dispatch_count * sizeof(VkDeviceSize));
    s6k_vk_host_free(&ctx->host_alloc, dispatch_set_layouts, plan->dispatch_count * sizeof(VkDescriptorSetLayout));
    s6k_vk_host_free(&ctx->host_alloc, dispatch_sets, plan->dispatch_count * sizeof(VkDescriptorSet));
    s6k_vk_host_free(&ctx->host_alloc, bound, (plan->resource_count ? plan->resource_count : 1u) * sizeof(s6k_vk_bound_res));
    s6k_vk_host_free(&ctx->host_alloc, saved_img_in_use, saved_img_count);
    s6k_vk_host_free(&ctx->host_alloc, saved_buf_in_use, saved_buf_count);
    return S6K_OK;

preflight_fail:
    /* Restore watermarks, return any allocated descriptor sets to pool, & restore in_use — ZERO commands appended! (G08) */
    if (allocated_sets > 0u && dispatch_sets && ctx->fn.FreeDescriptorSets) {
        (void)ctx->fn.FreeDescriptorSets(ctx->device, scratch->desc_pool, allocated_sets, dispatch_sets);
    }
    if (scratch->upload_chunk_count > 0u) {
        scratch->active_upload_chunk = saved_upload_chunk;
        scratch->upload_chunks[saved_upload_chunk].cursor = saved_upload_cursor;
        for (uint32_t i = saved_upload_chunk + 1u; i < scratch->upload_chunk_count; ++i) {
            scratch->upload_chunks[i].cursor = 0u;
        }
    }
    scratch->used_descriptor_sets = saved_used_sets;
    for (uint32_t i = saved_temp_views; i < scratch->temp_view_count; ++i) {
        if (scratch->temp_views[i] != VK_NULL_HANDLE) {
            ctx->fn.DestroyImageView(ctx->device, scratch->temp_views[i], NULL);
        }
    }
    scratch->temp_view_count = saved_temp_views;
    for (uint32_t i = 0u; i < saved_img_count; ++i) scratch->images[i].in_use = saved_img_in_use[i];
    for (uint32_t i = saved_img_count; i < scratch->image_count; ++i) scratch->images[i].in_use = 0u;
    for (uint32_t i = 0u; i < saved_buf_count; ++i) scratch->buffers[i].in_use = saved_buf_in_use[i];
    for (uint32_t i = saved_buf_count; i < scratch->buffer_count; ++i) scratch->buffers[i].in_use = 0u;

    if (bound) {
        for (uint32_t i = 0u; i < plan->resource_count; ++i) {
            if (bound[i].ext_subresource_layouts) {
                s6k_vk_host_free(
                    &ctx->host_alloc, bound[i].ext_subresource_layouts,
                    (size_t)bound[i].mip_levels * bound[i].array_layers * sizeof(VkImageLayout)
                );
            }
            if (bound[i].ext_subresource_touched) {
                s6k_vk_host_free(
                    &ctx->host_alloc, bound[i].ext_subresource_touched,
                    (size_t)bound[i].mip_levels * bound[i].array_layers
                );
            }
        }
    }
    s6k_vk_host_free(&ctx->host_alloc, subviews, subview_cap * sizeof(s6k_vk_subview_entry));
    s6k_vk_host_free(&ctx->host_alloc, bound_views, (size_t)plan->dispatch_count * S6K_PLAN_MAX_BINDINGS * sizeof(VkImageView));
    s6k_vk_host_free(&ctx->host_alloc, dispatch_cbv_bufs, plan->dispatch_count * sizeof(VkBuffer));
    s6k_vk_host_free(&ctx->host_alloc, dispatch_cbv_offs, plan->dispatch_count * sizeof(VkDeviceSize));
    s6k_vk_host_free(&ctx->host_alloc, dispatch_set_layouts, plan->dispatch_count * sizeof(VkDescriptorSetLayout));
    s6k_vk_host_free(&ctx->host_alloc, dispatch_sets, plan->dispatch_count * sizeof(VkDescriptorSet));
    s6k_vk_host_free(&ctx->host_alloc, bound, (plan->resource_count ? plan->resource_count : 1u) * sizeof(s6k_vk_bound_res));
    s6k_vk_host_free(&ctx->host_alloc, saved_img_in_use, saved_img_count);
    s6k_vk_host_free(&ctx->host_alloc, saved_buf_in_use, saved_buf_count);
    return st;
}

/* =========================================================================
 * Queue Submission & Synchronous Execution Wrappers (G07 non-blocking lifecycle)
 * ========================================================================= */
static s6k_status s6k_vk_scratch_reserve_submitted_cmd(s6k_vk_frame_scratch* sc) {
    if (sc->submitted_cmd_count < sc->submitted_cmd_cap) return S6K_OK;
    uint32_t new_cap = sc->submitted_cmd_cap ? (sc->submitted_cmd_cap * 2u) : 8u;
    s6k_vk_submitted_cmd* arr = (s6k_vk_submitted_cmd*)s6k_vk_host_alloc(
        &sc->ctx->host_alloc, new_cap * sizeof(s6k_vk_submitted_cmd), 8u
    );
    if (!arr) return S6K_ERR_OUT_OF_HOST_MEMORY;
    if (sc->submitted_cmds) {
        memcpy(arr, sc->submitted_cmds, sc->submitted_cmd_count * sizeof(s6k_vk_submitted_cmd));
        s6k_vk_host_free(&sc->ctx->host_alloc, sc->submitted_cmds, sc->submitted_cmd_cap * sizeof(s6k_vk_submitted_cmd));
    }
    sc->submitted_cmds = arr;
    sc->submitted_cmd_cap = new_cap;
    return S6K_OK;
}

S6K_API s6k_status s6k_vk_submit_physical_plan_on_queue(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    VkQueue                    queue,
    VkCommandPool              cmd_pool,
    const s6k_physical_plan*   plan,
    const s6k_preset*          preset,
    const s6k_vk_bake_targets* targets,
    VkFence                    signal_fence
) {
    if (!ctx || !scratch || scratch->ctx != ctx || queue == VK_NULL_HANDLE || cmd_pool == VK_NULL_HANDLE || !plan) {
        return S6K_ERR_INVALID_ARG;
    }
    if (s6k_atomic_load_u32(&ctx->device_lost) != 0u) return S6K_ERR_DEVICE_LOST;

    /* Reserve tracking slot BEFORE allocating/submitting so OOM can never leak cmd (G07) */
    s6k_status st = s6k_vk_scratch_reserve_submitted_cmd(scratch);
    if (st != S6K_OK) return st;

    VkCommandBufferAllocateInfo ai;
    memset(&ai, 0, sizeof(ai));
    ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
    ai.commandPool = cmd_pool;
    ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
    ai.commandBufferCount = 1u;

    VkCommandBuffer cmd = VK_NULL_HANDLE;
    VkResult vr = ctx->fn.AllocateCommandBuffers(ctx->device, &ai, &cmd);
    if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

    VkCommandBufferBeginInfo bi;
    memset(&bi, 0, sizeof(bi));
    bi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
    bi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    vr = ctx->fn.BeginCommandBuffer(cmd, &bi);
    if (vr != VK_SUCCESS) {
        ctx->fn.FreeCommandBuffers(ctx->device, cmd_pool, 1u, &cmd);
        return s6k_vk_status_from_result(ctx, vr);
    }

    st = s6k_vk_record_physical_plan(ctx, scratch, cmd, plan, preset, targets);
    if (st != S6K_OK) {
        (void)ctx->fn.EndCommandBuffer(cmd);
        ctx->fn.FreeCommandBuffers(ctx->device, cmd_pool, 1u, &cmd);
        return st;
    }

    vr = ctx->fn.EndCommandBuffer(cmd);
    if (vr != VK_SUCCESS) {
        ctx->fn.FreeCommandBuffers(ctx->device, cmd_pool, 1u, &cmd);
        return s6k_vk_status_from_result(ctx, vr);
    }

    VkSubmitInfo si;
    memset(&si, 0, sizeof(si));
    si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
    si.commandBufferCount = 1u;
    si.pCommandBuffers = &cmd;

    vr = ctx->fn.QueueSubmit(queue, 1u, &si, signal_fence);
    if (vr != VK_SUCCESS) {
        ctx->fn.FreeCommandBuffers(ctx->device, cmd_pool, 1u, &cmd);
        return s6k_vk_status_from_result(ctx, vr);
    }

    /* Non-blocking: track cmd on scratch for cleanup in s6k_vk_frame_scratch_reset/destroy (G07) */
    scratch->submitted_cmds[scratch->submitted_cmd_count].cmd_pool = cmd_pool;
    scratch->submitted_cmds[scratch->submitted_cmd_count].cmd = cmd;
    scratch->submitted_cmd_count++;
    return S6K_OK;
}

S6K_API s6k_status s6k_vk_execute_physical_plan_sync(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    const s6k_physical_plan*   plan,
    const s6k_preset*          preset,
    const s6k_vk_bake_targets* targets
) {
    if (!ctx || !scratch || !ctx->owns_device || ctx->standalone_queue == VK_NULL_HANDLE) return S6K_ERR_INVALID_ARG;
    VkResult vr = ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence);
    if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

    uint32_t prev_cnt = scratch->submitted_cmd_count;
    s6k_status st = s6k_vk_submit_physical_plan_on_queue(
        ctx, scratch, ctx->standalone_queue, ctx->standalone_cmd_pool,
        plan, preset, targets, ctx->standalone_fence
    );
    if (st != S6K_OK) return st;

    vr = ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX);
    /* Immediately pop and free the completed standalone command buffer */
    if (scratch->submitted_cmd_count > prev_cnt) {
        s6k_vk_submitted_cmd sc = scratch->submitted_cmds[scratch->submitted_cmd_count - 1u];
        scratch->submitted_cmd_count--;
        if (sc.cmd_pool != VK_NULL_HANDLE && sc.cmd != VK_NULL_HANDLE) {
            ctx->fn.FreeCommandBuffers(ctx->device, sc.cmd_pool, 1u, &sc.cmd);
        }
    }
    st = s6k_vk_status_from_result(ctx, vr);
    if (st == S6K_OK && scratch->dummies_initialized) {
        scratch->dummies_confirmed = 1u;
    }
    return st;
}

/* =========================================================================
 * High-Level Convenience Entry Points (bakeMaterial, bakeGltfPbr, surfaceEdit)
 * ========================================================================= */
S6K_API s6k_status s6k_vk_record_bake(
    s6k_vk_context*               ctx,
    s6k_vk_frame_scratch*         scratch,
    VkCommandBuffer               cmd,
    const s6k_preset*             preset,
    const s6k_bake_material_desc* desc,
    const s6k_vk_bake_targets*    targets
) {
    if (!ctx || !scratch || !preset || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_bake_material_desc d = *desc;
    d.supports_bc = ctx->adapter_info.supports_bc;
    d.supports_astc = ctx->adapter_info.supports_astc;
    d.supports_unorm16 = ctx->adapter_info.supports_r16g16_unorm;
    if (targets && targets->outputs) {
        for (uint32_t i = 0u; i < targets->output_count; ++i) {
            uint32_t slot = targets->outputs[i].slot_index;
            s6k_external_target* et = (slot == 0u) ? &d.target0 : ((slot == 1u) ? &d.target1 : NULL);
            if (!et) continue;
            if (et->resource_key == 0u && targets->outputs[i].image != VK_NULL_HANDLE) {
                et->resource_key = (uint64_t)(uintptr_t)targets->outputs[i].image;
            }
            if (et->layer == 0u && et->array_layers == 0u
                && (targets->outputs[i].target_layer > 0u || targets->outputs[i].array_layers > 1u)) {
                et->layer = targets->outputs[i].target_layer;
                et->array_layers = targets->outputs[i].array_layers;
            }
            if (et->mip_levels == 0u && targets->outputs[i].mip_levels > 0u) {
                et->mip_levels = targets->outputs[i].mip_levels;
            }
        }
    }

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_bake_material(preset, &d, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_record_physical_plan(ctx, scratch, cmd, phys, preset, targets);
    s6k_physical_plan_free(phys);
    return st;
}

static s6k_status s6k_vk_alloc_outputs_and_execute_sync(
    s6k_vk_context*          ctx,
    s6k_vk_frame_scratch*    scratch,
    const s6k_physical_plan* phys,
    const s6k_preset*        preset,
    double                   t0_ms,
    s6k_vk_bake_result*      out_result
) {
    memset(out_result, 0, sizeof(*out_result));
    out_result->struct_size = (uint32_t)sizeof(s6k_vk_bake_result);

    s6k_vk_output_binding outs[S6K_PLAN_GLTF_MAX_OUTS];
    uint32_t out_cnt = 0u;
    s6k_status st = S6K_OK;

    for (uint32_t i = 0u; i < phys->resource_count; ++i) {
        const s6k_plan_resource_t* r = &phys->resources[i];
        if (!r->is_external_out || r->external_slot >= S6K_PLAN_GLTF_MAX_OUTS) continue;

        VkFormat vf = s6k_vk_format_from_plan(r->format);
        VkImageUsageFlags iu = s6k_vk_image_usage_from_plan(r, vf)
            | VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;

        uint32_t slot = r->external_slot;
        st = s6k_vk_texture_create(
            ctx, vf, r->width, r->height, r->mip_levels, r->layers ? r->layers : 1u,
            iu, r->is_srgb_output, &out_result->tex[slot]
        );
        if (st != S6K_OK) {
            s6k_vk_bake_result_destroy(ctx, out_result);
            return st;
        }
        out_result->resident_bytes += out_result->tex[slot].bytes;
        if (slot + 1u > out_result->texture_count) out_result->texture_count = slot + 1u;

        memset(&outs[out_cnt], 0, sizeof(outs[out_cnt]));
        outs[out_cnt].slot_index = slot;
        outs[out_cnt].image = out_result->tex[slot].image;
        outs[out_cnt].view = out_result->tex[slot].view;
        outs[out_cnt].format = out_result->tex[slot].format;
        outs[out_cnt].width = out_result->tex[slot].width;
        outs[out_cnt].height = out_result->tex[slot].height;
        outs[out_cnt].mip_levels = out_result->tex[slot].mip_levels;
        outs[out_cnt].array_layers = out_result->tex[slot].array_layers;
        outs[out_cnt].target_layer = r->target_layer;
        outs[out_cnt].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
        outs[out_cnt].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        out_cnt++;
    }

    s6k_vk_bake_targets bt;
    memset(&bt, 0, sizeof(bt));
    bt.struct_size = (uint32_t)sizeof(s6k_vk_bake_targets);
    bt.output_count = out_cnt;
    bt.outputs = outs;

    st = s6k_vk_execute_physical_plan_sync(ctx, scratch, phys, preset, &bt);
    if (st != S6K_OK) {
        s6k_vk_bake_result_destroy(ctx, out_result);
        return st;
    }

    /* Wave 7 2.2: Upload optional MESO dual-scale detail tile when present on preset */
    if (preset && preset->has_meso && preset->meso.rgba
        && preset->meso.width > 0u && preset->meso.height > 0u) {
        VkImageUsageFlags mu = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT;
        st = s6k_vk_texture_create(
            ctx, VK_FORMAT_R8G8B8A8_UNORM,
            preset->meso.width, preset->meso.height, 1u, 1u,
            mu, 0u, &out_result->meso_tex
        );
        if (st != S6K_OK) {
            s6k_vk_bake_result_destroy(ctx, out_result);
            return st;
        }
        st = s6k_vk_texture_upload_mip_sync(
            ctx, out_result->meso_tex.image, VK_FORMAT_R8G8B8A8_UNORM,
            preset->meso.width, preset->meso.height, 0u, 0u,
            VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
            preset->meso.rgba, (size_t)preset->meso.rgba_bytes
        );
        if (st != S6K_OK) {
            s6k_vk_bake_result_destroy(ctx, out_result);
            return st;
        }
        out_result->has_meso = 1u;
        out_result->meso_tile_mm = preset->meso.meso_tile_mm;
        out_result->meso_normal_range = preset->meso.meso_normal_range;
        out_result->resident_bytes += out_result->meso_tex.bytes;
    }

    out_result->width = phys->meta.width;
    out_result->height = phys->meta.height;
    out_result->mip_count = phys->meta.mip_levels;
    out_result->mip_count_scalar = phys->meta.scalar_mip_levels;
    out_result->bake_ms = s6k_vk_now_ms() - t0_ms;
    return S6K_OK;
}

S6K_API s6k_status s6k_vk_bake_sync(
    s6k_vk_context*               ctx,
    s6k_vk_frame_scratch*         scratch,
    const s6k_preset*             preset,
    const s6k_bake_material_desc* desc,
    s6k_vk_bake_result*           out_result
) {
    if (!ctx || !scratch || !preset || !desc || !out_result) return S6K_ERR_INVALID_ARG;
    const double t0 = s6k_vk_now_ms();

    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);
    s6k_bake_material_desc d = *desc;
    d.supports_bc = ctx->adapter_info.supports_bc;
    d.supports_astc = ctx->adapter_info.supports_astc;
    d.supports_unorm16 = ctx->adapter_info.supports_r16g16_unorm;

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_bake_material(preset, &d, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_alloc_outputs_and_execute_sync(ctx, scratch, phys, preset, t0, out_result);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_submit_bake_on_queue(
    s6k_vk_context*               ctx,
    s6k_vk_frame_scratch*         scratch,
    VkQueue                       queue,
    VkCommandPool                 cmd_pool,
    const s6k_preset*             preset,
    const s6k_bake_material_desc* desc,
    const s6k_vk_bake_targets*    targets,
    VkFence                       signal_fence
) {
    if (!ctx || !scratch || !preset || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_bake_material_desc d = *desc;
    d.supports_bc = ctx->adapter_info.supports_bc;
    d.supports_astc = ctx->adapter_info.supports_astc;
    d.supports_unorm16 = ctx->adapter_info.supports_r16g16_unorm;
    if (targets && targets->outputs) {
        for (uint32_t i = 0u; i < targets->output_count; ++i) {
            uint32_t slot = targets->outputs[i].slot_index;
            s6k_external_target* et = (slot == 0u) ? &d.target0 : ((slot == 1u) ? &d.target1 : NULL);
            if (!et) continue;
            if (et->resource_key == 0u && targets->outputs[i].image != VK_NULL_HANDLE) {
                et->resource_key = (uint64_t)(uintptr_t)targets->outputs[i].image;
            }
            if (et->layer == 0u && et->array_layers == 0u
                && (targets->outputs[i].target_layer > 0u || targets->outputs[i].array_layers > 1u)) {
                et->layer = targets->outputs[i].target_layer;
                et->array_layers = targets->outputs[i].array_layers;
            }
            if (et->mip_levels == 0u && targets->outputs[i].mip_levels > 0u) {
                et->mip_levels = targets->outputs[i].mip_levels;
            }
        }
    }

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_bake_material(preset, &d, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_submit_physical_plan_on_queue(ctx, scratch, queue, cmd_pool, phys, preset, targets, signal_fence);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_record_bake_gltf_pbr(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    VkCommandBuffer            cmd,
    const s6k_preset*          preset,
    const s6k_bake_gltf_desc*  desc,
    const s6k_vk_bake_targets* targets
) {
    if (!ctx || !scratch || !preset || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);
    s6k_bake_gltf_desc d = *desc;
    d.supports_bc = ctx->adapter_info.supports_bc;
    d.supports_astc = ctx->adapter_info.supports_astc;

    /* G01: Mirror per-slot array layer / mip metadata from targets when caller set it on outputs[] */
    if (targets && targets->outputs) {
        for (uint32_t i = 0u; i < targets->output_count; ++i) {
            uint32_t slot = targets->outputs[i].slot_index;
            if (slot >= S6K_PLAN_GLTF_MAX_OUTS) continue;
            if (d.targets[slot].resource_key == 0u && targets->outputs[i].image != VK_NULL_HANDLE) {
                d.targets[slot].resource_key = (uint64_t)(uintptr_t)targets->outputs[i].image;
            }
            if (d.targets[slot].layer == 0u && d.targets[slot].array_layers == 0u
                && (targets->outputs[i].target_layer > 0u || targets->outputs[i].array_layers > 1u)) {
                d.targets[slot].layer = targets->outputs[i].target_layer;
                d.targets[slot].array_layers = targets->outputs[i].array_layers;
            }
            if (d.targets[slot].mip_levels == 0u && targets->outputs[i].mip_levels > 0u) {
                d.targets[slot].mip_levels = targets->outputs[i].mip_levels;
            }
        }
    }

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_bake_gltf_pbr(preset, &d, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_record_physical_plan(ctx, scratch, cmd, phys, preset, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_bake_gltf_pbr_sync(
    s6k_vk_context*           ctx,
    s6k_vk_frame_scratch*     scratch,
    const s6k_preset*         preset,
    const s6k_bake_gltf_desc* desc,
    s6k_vk_bake_result*       out_result
) {
    if (!ctx || !scratch || !preset || !desc || !out_result) return S6K_ERR_INVALID_ARG;
    const double t0 = s6k_vk_now_ms();

    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);
    s6k_bake_gltf_desc d = *desc;
    d.supports_bc = ctx->adapter_info.supports_bc;
    d.supports_astc = ctx->adapter_info.supports_astc;

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_bake_gltf_pbr(preset, &d, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_alloc_outputs_and_execute_sync(ctx, scratch, phys, preset, t0, out_result);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_bake_gltf_sync(
    s6k_vk_context*           ctx,
    s6k_vk_frame_scratch*     scratch,
    const s6k_preset*         preset,
    const s6k_bake_gltf_desc* desc,
    s6k_vk_bake_result*       out_result
) {
    return s6k_vk_bake_gltf_pbr_sync(ctx, scratch, preset, desc, out_result);
}

S6K_API s6k_status s6k_vk_record_pack_aux(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    VkCommandBuffer            cmd,
    const s6k_preset*          preset,
    const s6k_pack_aux_desc*   desc,
    const s6k_vk_bake_targets* targets
) {
    if (!ctx || !scratch || !preset || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_pack_aux(preset, desc, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_record_physical_plan(ctx, scratch, cmd, phys, preset, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_pack_aux_sync(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    const s6k_preset*            preset,
    const s6k_pack_aux_desc*     desc,
    const s6k_vk_output_binding* prev_aux_opt,
    s6k_vk_texture*              out_tex
) {
    if (!ctx || !scratch || !preset || !desc || !out_tex) return S6K_ERR_INVALID_ARG;
    memset(out_tex, 0, sizeof(*out_tex));
    const uint32_t sz = desc->size ? desc->size : 1024u;

    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);
    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_pack_aux(preset, desc, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    VkImageUsageFlags iu = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_STORAGE_BIT
        | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    st = s6k_vk_texture_create(ctx, VK_FORMAT_R8G8B8A8_UNORM, sz, sz, 1u, 1u, iu, 0u, out_tex);
    if (st != S6K_OK) {
        s6k_physical_plan_free(phys);
        return st;
    }

    s6k_vk_output_binding ob;
    memset(&ob, 0, sizeof(ob));
    ob.slot_index = 0u;
    ob.image = out_tex->image;
    ob.view = out_tex->view;
    ob.format = out_tex->format;
    ob.width = sz;
    ob.height = sz;
    ob.mip_levels = 1u;
    ob.array_layers = 1u;
    ob.initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
    ob.final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;

    s6k_vk_bake_targets bt;
    memset(&bt, 0, sizeof(bt));
    bt.struct_size = (uint32_t)sizeof(bt);
    bt.output_count = 1u;
    bt.outputs = &ob;
    if (prev_aux_opt) {
        bt.input_count = 1u;
        bt.inputs = prev_aux_opt;
    }

    st = s6k_vk_execute_physical_plan_sync(ctx, scratch, phys, preset, &bt);
    s6k_physical_plan_free(phys);
    if (st != S6K_OK) {
        s6k_vk_texture_destroy(ctx, out_tex);
    }
    return st;
}

static s6k_status s6k_vk_record_encode_rgba8_impl(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    VkCommandBuffer              cmd,
    const s6k_encode_rgba8_desc* desc,
    uint8_t                      is_pair,
    const s6k_vk_bake_targets*   targets
) {
    if (!ctx || !scratch || !desc) return S6K_ERR_INVALID_ARG;
    s6k_encode_rgba8_desc d = *desc;
    d.is_pair = is_pair;

    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);
    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_encode_rgba8(&d, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_record_physical_plan(ctx, scratch, cmd, phys, NULL, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_record_encode_rgba8_layer(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    VkCommandBuffer              cmd,
    const s6k_encode_rgba8_desc* desc,
    const s6k_vk_bake_targets*   targets
) {
    return s6k_vk_record_encode_rgba8_impl(ctx, scratch, cmd, desc, 0u, targets);
}

S6K_API s6k_status s6k_vk_record_encode_rgba8_layer_pair(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    VkCommandBuffer              cmd,
    const s6k_encode_rgba8_desc* desc,
    const s6k_vk_bake_targets*   targets
) {
    return s6k_vk_record_encode_rgba8_impl(ctx, scratch, cmd, desc, 1u, targets);
}

S6K_API s6k_status s6k_vk_record_encode_astc(
    s6k_vk_context*             ctx,
    s6k_vk_frame_scratch*       scratch,
    VkCommandBuffer             cmd,
    const s6k_encode_astc_desc* desc,
    const s6k_vk_bake_targets*  targets
) {
    if (!ctx || !scratch || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_encode_astc(desc, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_record_physical_plan(ctx, scratch, cmd, phys, NULL, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_encode_astc4x4_blocks_sync(
    s6k_vk_context*                   ctx,
    s6k_vk_frame_scratch*             scratch,
    const s6k_vk_astc4x4_encode_desc* desc,
    uint8_t*                          out_blocks,
    size_t                            out_capacity,
    size_t*                           out_bytes_written
) {
    if (!ctx || !scratch || scratch->ctx != ctx || !desc || !out_blocks) return S6K_ERR_INVALID_ARG;
    if (desc->struct_size != sizeof(s6k_vk_astc4x4_encode_desc)) return S6K_ERR_INVALID_ARG;
    if (!ctx->owns_device || ctx->standalone_queue == VK_NULL_HANDLE) return S6K_ERR_INVALID_ARG;
    if (desc->width == 0u || desc->height == 0u || desc->write_slot > 1u) return S6K_ERR_INVALID_ARG;
    if (desc->write_slot == 0u && desc->src0_image == VK_NULL_HANDLE) return S6K_ERR_INVALID_ARG;
    if (desc->write_slot == 1u && desc->src1_image == VK_NULL_HANDLE) return S6K_ERR_INVALID_ARG;
    if (s6k_atomic_load_u32(&ctx->device_lost) != 0u) return S6K_ERR_DEVICE_LOST;
    if (scratch->used_descriptor_sets + 1u > scratch->max_descriptor_sets) {
        return S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED;
    }

    const uint32_t blocks_x = ((desc->width + 3u) >> 2u) > 0u ? ((desc->width + 3u) >> 2u) : 1u;
    const uint32_t blocks_y = ((desc->height + 3u) >> 2u) > 0u ? ((desc->height + 3u) >> 2u) : 1u;
    const size_t total_bytes = (size_t)blocks_x * (size_t)blocks_y * 16u;
    if (out_capacity < total_bytes) return S6K_ERR_INVALID_ARG;

    s6k_status st = s6k_vk_scratch_ensure_dummies(scratch);
    if (st != S6K_OK) return st;

    VkImageView v0 = scratch->dummy_srv_tex2d->full_view;
    VkImageView v1 = scratch->dummy_srv_tex2d->full_view;
    VkImageView tmp_v0 = VK_NULL_HANDLE;
    VkImageView tmp_v1 = VK_NULL_HANDLE;
    VkBuffer out_dev_buf = VK_NULL_HANDLE;
    s6k_vk_allocation* out_dev_alloc = NULL;
    VkBuffer read_buf = VK_NULL_HANDLE;
    s6k_vk_allocation* read_alloc = NULL;
    VkDescriptorSet dset = VK_NULL_HANDLE;

    if (desc->src0_image != VK_NULL_HANDLE) {
        VkImageViewCreateInfo iv;
        memset(&iv, 0, sizeof(iv));
        iv.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO;
        iv.image = desc->src0_image;
        iv.viewType = VK_IMAGE_VIEW_TYPE_2D;
        iv.format = VK_FORMAT_R8G8B8A8_UNORM;
        iv.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
        iv.subresourceRange.baseMipLevel = desc->src0_mip;
        iv.subresourceRange.levelCount = 1u;
        iv.subresourceRange.baseArrayLayer = desc->src0_layer;
        iv.subresourceRange.layerCount = 1u;
        VkResult vr = ctx->fn.CreateImageView(ctx->device, &iv, NULL, &tmp_v0);
        if (vr != VK_SUCCESS) { st = s6k_vk_status_from_result(ctx, vr); goto astc_cleanup; }
        v0 = tmp_v0;
    }
    if (desc->src1_image != VK_NULL_HANDLE) {
        VkImageViewCreateInfo iv;
        memset(&iv, 0, sizeof(iv));
        iv.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO;
        iv.image = desc->src1_image;
        iv.viewType = VK_IMAGE_VIEW_TYPE_2D;
        iv.format = VK_FORMAT_R8G8B8A8_UNORM;
        iv.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
        iv.subresourceRange.baseMipLevel = desc->src1_mip;
        iv.subresourceRange.levelCount = 1u;
        iv.subresourceRange.baseArrayLayer = desc->src1_layer;
        iv.subresourceRange.layerCount = 1u;
        VkResult vr = ctx->fn.CreateImageView(ctx->device, &iv, NULL, &tmp_v1);
        if (vr != VK_SUCCESS) { st = s6k_vk_status_from_result(ctx, vr); goto astc_cleanup; }
        v1 = tmp_v1;
    }

    st = s6k_vk_create_buffer_internal(
        ctx, (VkDeviceSize)total_bytes,
        VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT,
        0u, S6K_VK_BUCKET_SCRATCH, &out_dev_buf, &out_dev_alloc
    );
    if (st != S6K_OK) goto astc_cleanup;

    st = s6k_vk_create_buffer_internal(
        ctx, (VkDeviceSize)total_bytes,
        VK_BUFFER_USAGE_TRANSFER_DST_BIT,
        1u, S6K_VK_BUCKET_SCRATCH, &read_buf, &read_alloc
    );
    if (st != S6K_OK) goto astc_cleanup;

    /* Uniforms: uint4 dims(width, height, strideVec4, flags) + float4 meta(0) */
    uint32_t eff_flags = desc->flags;
    if (desc->write_slot == 0u) eff_flags |= 8u; /* skipTex1 */
    else                        eff_flags |= 4u; /* skipTex0 */

    uint32_t u_words[8];
    memset(u_words, 0, sizeof(u_words));
    u_words[0] = desc->width;
    u_words[1] = desc->height;
    u_words[2] = blocks_x; /* strideVec4 = blocksX for tight packing */
    u_words[3] = eff_flags;

    VkDeviceSize cbv_align = ctx->phys_props.limits.minUniformBufferOffsetAlignment;
    if (cbv_align < 256u) cbv_align = 256u;
    VkBuffer u_buf = VK_NULL_HANDLE;
    VkDeviceSize u_off = 0u;
    void* u_ptr = NULL;
    st = s6k_vk_scratch_alloc_upload(scratch, sizeof(u_words), cbv_align, &u_buf, &u_off, &u_ptr);
    if (st != S6K_OK) goto astc_cleanup;
    memcpy(u_ptr, u_words, sizeof(u_words));

    VkDescriptorSetAllocateInfo dsai;
    memset(&dsai, 0, sizeof(dsai));
    dsai.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO;
    dsai.descriptorPool = scratch->desc_pool;
    dsai.descriptorSetCount = 1u;
    dsai.pSetLayouts = &ctx->ds_layouts[S6K_KERNEL_ENCODE_ASTC_PAIR];
    VkResult vr = ctx->fn.AllocateDescriptorSets(ctx->device, &dsai, &dset);
    if (vr != VK_SUCCESS) { st = s6k_vk_status_from_result(ctx, vr); goto astc_cleanup; }
    scratch->used_descriptor_sets++;

    VkDescriptorBufferInfo bi_u = { u_buf, u_off, sizeof(u_words) };
    VkDescriptorImageInfo ii_0 = {
        VK_NULL_HANDLE, v0, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL
    };
    VkDescriptorImageInfo ii_1 = {
        VK_NULL_HANDLE, v1, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL
    };
    VkDescriptorBufferInfo bi_s0 = {
        (desc->write_slot == 0u) ? out_dev_buf : scratch->dummy_buf->buffer, 0u, VK_WHOLE_SIZE
    };
    VkDescriptorBufferInfo bi_s1 = {
        (desc->write_slot == 1u) ? out_dev_buf : scratch->dummy_buf->buffer, 0u, VK_WHOLE_SIZE
    };

    VkWriteDescriptorSet writes[5];
    memset(writes, 0, sizeof(writes));
    writes[0].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    writes[0].dstSet = dset; writes[0].dstBinding = 0u; writes[0].descriptorCount = 1u;
    writes[0].descriptorType = VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER; writes[0].pBufferInfo = &bi_u;
    writes[1].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    writes[1].dstSet = dset; writes[1].dstBinding = 1u; writes[1].descriptorCount = 1u;
    writes[1].descriptorType = VK_DESCRIPTOR_TYPE_SAMPLED_IMAGE; writes[1].pImageInfo = &ii_0;
    writes[2].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    writes[2].dstSet = dset; writes[2].dstBinding = 2u; writes[2].descriptorCount = 1u;
    writes[2].descriptorType = VK_DESCRIPTOR_TYPE_SAMPLED_IMAGE; writes[2].pImageInfo = &ii_1;
    writes[3].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    writes[3].dstSet = dset; writes[3].dstBinding = 5u; writes[3].descriptorCount = 1u;
    writes[3].descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER; writes[3].pBufferInfo = &bi_s0;
    writes[4].sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
    writes[4].dstSet = dset; writes[4].dstBinding = 6u; writes[4].descriptorCount = 1u;
    writes[4].descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER; writes[4].pBufferInfo = &bi_s1;
    ctx->fn.UpdateDescriptorSets(ctx->device, 5u, writes, 0u, NULL);

    VkCommandBufferAllocateInfo cbai;
    memset(&cbai, 0, sizeof(cbai));
    cbai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
    cbai.commandPool = ctx->standalone_cmd_pool;
    cbai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
    cbai.commandBufferCount = 1u;
    VkCommandBuffer cmd = VK_NULL_HANDLE;
    vr = ctx->fn.AllocateCommandBuffers(ctx->device, &cbai, &cmd);
    if (vr != VK_SUCCESS) { st = s6k_vk_status_from_result(ctx, vr); goto astc_cleanup; }

    VkCommandBufferBeginInfo cbbi;
    memset(&cbbi, 0, sizeof(cbbi));
    cbbi.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
    cbbi.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    vr = ctx->fn.BeginCommandBuffer(cmd, &cbbi);
    if (vr != VK_SUCCESS) {
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);
        st = s6k_vk_status_from_result(ctx, vr);
        goto astc_cleanup;
    }

    s6k_vk_cmd_init_dummies_if_needed(scratch, cmd);

    if (desc->src0_image != VK_NULL_HANDLE && desc->src0_layout != VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL) {
        s6k_vk_cmd_image_barrier(
            ctx, cmd, desc->src0_image, desc->src0_layout, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
            VK_ACCESS_MEMORY_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT,
            VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
            desc->src0_mip, 1u, desc->src0_layer, 1u
        );
    }
    if (desc->src1_image != VK_NULL_HANDLE && desc->src1_layout != VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL) {
        s6k_vk_cmd_image_barrier(
            ctx, cmd, desc->src1_image, desc->src1_layout, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
            VK_ACCESS_MEMORY_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT,
            VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
            desc->src1_mip, 1u, desc->src1_layer, 1u
        );
    }

    ctx->fn.CmdBindPipeline(cmd, VK_PIPELINE_BIND_POINT_COMPUTE, ctx->pipelines[S6K_KERNEL_ENCODE_ASTC_PAIR]);
    ctx->fn.CmdBindDescriptorSets(
        cmd, VK_PIPELINE_BIND_POINT_COMPUTE, ctx->pipe_layouts[S6K_KERNEL_ENCODE_ASTC_PAIR],
        0u, 1u, &dset, 0u, NULL
    );
    ctx->fn.CmdDispatch(cmd, (blocks_x + 7u) / 8u, (blocks_y + 7u) / 8u, 1u);

    s6k_vk_cmd_buffer_barrier(
        ctx, cmd, out_dev_buf, 0u, (VkDeviceSize)total_bytes,
        VK_ACCESS_SHADER_WRITE_BIT, VK_ACCESS_TRANSFER_READ_BIT,
        VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT
    );
    VkBufferCopy bc = { 0u, 0u, (VkDeviceSize)total_bytes };
    ctx->fn.CmdCopyBuffer(cmd, out_dev_buf, read_buf, 1u, &bc);

    if (desc->src0_image != VK_NULL_HANDLE && desc->src0_layout != VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL
        && desc->src0_layout != VK_IMAGE_LAYOUT_UNDEFINED) {
        s6k_vk_cmd_image_barrier(
            ctx, cmd, desc->src0_image, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, desc->src0_layout,
            VK_ACCESS_SHADER_READ_BIT, VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT,
            VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT,
            desc->src0_mip, 1u, desc->src0_layer, 1u
        );
    }
    if (desc->src1_image != VK_NULL_HANDLE && desc->src1_layout != VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL
        && desc->src1_layout != VK_IMAGE_LAYOUT_UNDEFINED) {
        s6k_vk_cmd_image_barrier(
            ctx, cmd, desc->src1_image, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, desc->src1_layout,
            VK_ACCESS_SHADER_READ_BIT, VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT,
            VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT,
            desc->src1_mip, 1u, desc->src1_layer, 1u
        );
    }

    vr = ctx->fn.EndCommandBuffer(cmd);
    if (vr == VK_SUCCESS) vr = ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence);
    if (vr == VK_SUCCESS) {
        VkSubmitInfo si;
        memset(&si, 0, sizeof(si));
        si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
        si.commandBufferCount = 1u;
        si.pCommandBuffers = &cmd;
        vr = ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence);
    }
    if (vr == VK_SUCCESS) {
        vr = ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX);
    }
    ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);
    st = s6k_vk_status_from_result(ctx, vr);
    if (st == S6K_OK) {
        if (scratch->dummies_initialized) scratch->dummies_confirmed = 1u;
        memcpy(out_blocks, read_alloc->mapped, total_bytes);
        if (out_bytes_written) *out_bytes_written = total_bytes;
    }

astc_cleanup:
    if (st != S6K_OK && dset != VK_NULL_HANDLE && ctx->fn.FreeDescriptorSets) {
        (void)ctx->fn.FreeDescriptorSets(ctx->device, scratch->desc_pool, 1u, &dset);
        if (scratch->used_descriptor_sets > 0u) scratch->used_descriptor_sets--;
    }
    if (tmp_v0 != VK_NULL_HANDLE) ctx->fn.DestroyImageView(ctx->device, tmp_v0, NULL);
    if (tmp_v1 != VK_NULL_HANDLE) ctx->fn.DestroyImageView(ctx->device, tmp_v1, NULL);
    if (read_buf != VK_NULL_HANDLE || read_alloc) s6k_vk_destroy_buffer_internal(ctx, read_buf, read_alloc);
    if (out_dev_buf != VK_NULL_HANDLE || out_dev_alloc) s6k_vk_destroy_buffer_internal(ctx, out_dev_buf, out_dev_alloc);
    return st;
}

S6K_API s6k_status s6k_vk_record_anti_repeat(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    VkCommandBuffer            cmd,
    const s6k_antirepeat_desc* desc,
    const s6k_vk_bake_targets* targets
) {
    if (!ctx || !scratch || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_antirepeat(desc, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_record_physical_plan(ctx, scratch, cmd, phys, NULL, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_anti_repeat_sync(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    const s6k_antirepeat_desc* desc,
    const s6k_vk_bake_targets* targets
) {
    if (!ctx || !scratch || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_antirepeat(desc, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_execute_physical_plan_sync(ctx, scratch, phys, NULL, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_record_surface_edit(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    VkCommandBuffer              cmd,
    const s6k_surface_edit_desc* desc,
    const s6k_vk_bake_targets*   targets
) {
    if (!ctx || !scratch || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_surface_edit(desc, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_record_physical_plan(ctx, scratch, cmd, phys, NULL, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_surface_edit_sync(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    const s6k_surface_edit_desc* desc,
    const s6k_vk_bake_targets*   targets
) {
    if (!ctx || !scratch || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_surface_edit(desc, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_execute_physical_plan_sync(ctx, scratch, phys, NULL, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_record_living_preview(
    s6k_vk_context*                ctx,
    s6k_vk_frame_scratch*          scratch,
    VkCommandBuffer                cmd,
    const s6k_living_preview_desc* desc,
    const s6k_vk_bake_targets*     targets
) {
    if (!ctx || !scratch || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_living_preview(desc, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_record_physical_plan(ctx, scratch, cmd, phys, NULL, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_living_preview_sync(
    s6k_vk_context*                ctx,
    s6k_vk_frame_scratch*          scratch,
    const s6k_living_preview_desc* desc,
    const s6k_vk_bake_targets*     targets
) {
    if (!ctx || !scratch || !desc) return S6K_ERR_INVALID_ARG;
    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_plan* logical = NULL;
    s6k_status st = s6k_plan_living_preview(desc, &ctx->host_alloc, &logical);
    if (st != S6K_OK) return st;

    s6k_physical_plan* phys = NULL;
    st = s6k_lower_physical_plan(logical, &caps, &ctx->host_alloc, &phys);
    s6k_plan_free(logical);
    if (st != S6K_OK) return st;

    st = s6k_vk_execute_physical_plan_sync(ctx, scratch, phys, NULL, targets);
    s6k_physical_plan_free(phys);
    return st;
}

S6K_API s6k_status s6k_vk_bake_detail_atlas_sync(
    s6k_vk_context*                 ctx,
    s6k_vk_frame_scratch*           scratch,
    const s6k_vk_detail_atlas_desc* desc,
    s6k_vk_bake_result*             out_atlas
) {
    if (!ctx || !scratch || !desc || !out_atlas) return S6K_ERR_INVALID_ARG;
    if (desc->struct_size != sizeof(s6k_vk_detail_atlas_desc)) return S6K_ERR_INVALID_ARG;
    if (desc->slot_count == 0u || !desc->presets) return S6K_ERR_INVALID_ARG;
    for (uint32_t s = 0u; s < desc->slot_count; ++s) {
        if (!desc->presets[s]) return S6K_ERR_INVALID_ARG;
    }

    const double t0 = s6k_vk_now_ms();
    memset(out_atlas, 0, sizeof(*out_atlas));
    out_atlas->struct_size = (uint32_t)sizeof(s6k_vk_bake_result);

    s6k_backend_caps caps;
    s6k_vk_context_get_backend_caps(ctx, &caps);

    s6k_bake_material_desc bd;
    memset(&bd, 0, sizeof(bd));
    bd.struct_size = (uint32_t)sizeof(bd);
    bd.size = desc->size ? desc->size : 1024u;
    bd.output_profile = desc->output_profile;
    bd.compression = desc->compression;
    bd.detail_alpha = desc->detail_alpha;
    bd.normal_precision = desc->normal_precision;
    bd.generate_mips = desc->generate_mips;
    bd.linear_albedo_mips = desc->linear_albedo_mips;
    bd.normal_range = desc->normal_range;
    bd.scalar_scale = desc->scalar_scale;
    bd.supports_bc = ctx->adapter_info.supports_bc;
    bd.supports_astc = ctx->adapter_info.supports_astc;
    bd.supports_unorm16 = ctx->adapter_info.supports_r16g16_unorm;

    /* Probe slot 0 plan to derive exact planner-resolved array formats, dimensions, and sRGB flags */
    s6k_plan* probe = NULL;
    s6k_status st = s6k_plan_bake_material(desc->presets[0], &bd, &ctx->host_alloc, &probe);
    if (st != S6K_OK) return st;

    for (uint32_t i = 0u; i < probe->resource_count; ++i) {
        const s6k_plan_resource_t* r = &probe->resources[i];
        if (!r->is_external_out || r->external_slot >= 2u) continue;
        uint32_t slot = r->external_slot;
        VkFormat vf = s6k_vk_format_from_plan(r->format);
        VkImageUsageFlags iu = s6k_vk_image_usage_from_plan(r, vf)
            | VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
        st = s6k_vk_texture_create(
            ctx, vf, r->width, r->height, r->mip_levels, desc->slot_count,
            iu, r->is_srgb_output, &out_atlas->tex[slot]
        );
        if (st != S6K_OK) {
            s6k_plan_free(probe);
            s6k_vk_bake_result_destroy(ctx, out_atlas);
            return st;
        }
        out_atlas->resident_bytes += out_atlas->tex[slot].bytes;
        if (slot + 1u > out_atlas->texture_count) out_atlas->texture_count = slot + 1u;
    }
    out_atlas->width = probe->meta.width;
    out_atlas->height = probe->meta.height;
    out_atlas->mip_count = probe->meta.mip_levels;
    out_atlas->mip_count_scalar = probe->meta.scalar_mip_levels;
    s6k_plan_free(probe);

    /* Bake each preset sequentially into array slice 0 .. slot_count - 1 */
    for (uint32_t layer = 0u; layer < desc->slot_count; ++layer) {
        s6k_bake_material_desc ld = bd;
        if (out_atlas->tex[0].image != VK_NULL_HANDLE) {
            ld.target0.resource_key = (uint64_t)(uintptr_t)out_atlas->tex[0].image;
            ld.target0.layer = layer;
            ld.target0.array_layers = desc->slot_count;
            ld.target0.mip_levels = out_atlas->tex[0].mip_levels;
            ld.target0.initial_access = S6K_ACCESS_UNDEFINED;
        }
        if (out_atlas->tex[1].image != VK_NULL_HANDLE) {
            ld.target1.resource_key = (uint64_t)(uintptr_t)out_atlas->tex[1].image;
            ld.target1.layer = layer;
            ld.target1.array_layers = desc->slot_count;
            ld.target1.mip_levels = out_atlas->tex[1].mip_levels;
            ld.target1.initial_access = S6K_ACCESS_UNDEFINED;
        }

        s6k_plan* lp = NULL;
        s6k_physical_plan* pp = NULL;
        st = s6k_plan_bake_material(desc->presets[layer], &ld, &ctx->host_alloc, &lp);
        if (st != S6K_OK) { s6k_vk_bake_result_destroy(ctx, out_atlas); return st; }
        st = s6k_lower_physical_plan(lp, &caps, &ctx->host_alloc, &pp);
        s6k_plan_free(lp);
        if (st != S6K_OK) { s6k_vk_bake_result_destroy(ctx, out_atlas); return st; }

        s6k_vk_output_binding ob[2];
        uint32_t out_cnt = 0u;
        for (uint32_t t = 0u; t < 2u; ++t) {
            if (out_atlas->tex[t].image == VK_NULL_HANDLE) continue;
            memset(&ob[out_cnt], 0, sizeof(ob[out_cnt]));
            ob[out_cnt].slot_index = t;
            ob[out_cnt].image = out_atlas->tex[t].image;
            ob[out_cnt].view = out_atlas->tex[t].view;
            ob[out_cnt].format = out_atlas->tex[t].format;
            ob[out_cnt].width = out_atlas->tex[t].width;
            ob[out_cnt].height = out_atlas->tex[t].height;
            ob[out_cnt].mip_levels = out_atlas->tex[t].mip_levels;
            ob[out_cnt].array_layers = desc->slot_count;
            ob[out_cnt].target_layer = layer;
            ob[out_cnt].initial_layout = VK_IMAGE_LAYOUT_UNDEFINED;
            ob[out_cnt].final_layout = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
            out_cnt++;
        }

        s6k_vk_bake_targets bt;
        memset(&bt, 0, sizeof(bt));
        bt.struct_size = (uint32_t)sizeof(bt);
        bt.output_count = out_cnt;
        bt.outputs = ob;

        st = s6k_vk_execute_physical_plan_sync(ctx, scratch, pp, desc->presets[layer], &bt);
        s6k_physical_plan_free(pp);
        if (st != S6K_OK) {
            s6k_vk_bake_result_destroy(ctx, out_atlas);
            return st;
        }
        st = s6k_vk_frame_scratch_reset(scratch);
        if (st != S6K_OK) {
            s6k_vk_bake_result_destroy(ctx, out_atlas);
            return st;
        }
    }

    out_atlas->bake_ms = s6k_vk_now_ms() - t0;
    return S6K_OK;
}
