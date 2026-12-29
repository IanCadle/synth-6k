/*
 * Synth-6K v7.0 Native SDK — Stage A Pure API-Agnostic Logical Execution Planner
 * (native/src/planner/s6k_planner_logical.c)
 *
 * Pure C11, zero GPU headers, strict /W4 /WX /fp:precise.
 * Builds deterministic Stage-A logical plans with 1:1 parity against the shipped
 * WebGPU baker across all 26 live Dawn trace scenarios, all tiers (Classic, Ultra,
 * Blueprint, NTC), all output profiles (pbr-2tex, detail-hybrid, detail-compact-1tex),
 * Mode-Q 2048^2/4096^2 tiled pyramids, v5 glTF 12-ch Cutout/Emissive/Aniso, and
 * runtime effects (antiRepeat, wrapped multi-segment surfaceEdit, livingPreview).
 */

#include "s6k_planner_internal.h"
#include <float.h>

#define S6K_QUAD_CORE              1024u
#define S6K_MODE_Q_HALO_TIER2      12u
#define S6K_SPOT_TILE_PX           32u
/* S1 single-solve 256x256 Bayer sub-histogram layout:
 *   [0..255]      1,024 B  coarse 256-bin histogram (cleared per mip)
 *   [256..257]        8 B  global mip-0 reference coverage counters (preserved across mips)
 *   [258..263]       24 B  reserved padding (16-byte aligned sub-hist start at offset 1,056 B)
 *   [264..65799] 262,144 B 256x256 Bayer sub-histogram (cleared per mip) */
#define S6K_ALPHA_HIST_BYTES       263200u
#define S6K_ALPHA_HIST_SUB_OFFSET  1056u
#define S6K_ALPHA_HIST_SUB_BYTES   262144u
#define S6K_ALPHA_SCALE_BYTES      32u
#define S6K_AR_MAX_WRAP_PERIOD     16777216.0 /* Exact f32 integer limit 2^24 */

/* =========================================================================
 * Logical Plan Builder Container
 * ========================================================================= */
typedef struct s6k_plan_builder {
    s6k_allocator        alloc;
    s6k_plan_resource_t* resources;
    uint32_t             res_count;
    uint32_t             res_cap;
    s6k_plan_op_t*       ops;
    uint32_t             op_count;
    uint32_t             op_cap;
    float*               spot_segments_f32;
    uint32_t             spot_segment_count;
    s6k_plan_output_meta_t meta;
    /* Cached common singleton resource IDs within this plan */
    uint32_t             id_dummy_rgba8;
    uint32_t             id_nca_dummy;
    uint32_t             id_stage0;
    uint32_t             id_stage1;
    uint32_t             id_alpha_hist;
    uint32_t             id_alpha_scale;
} s6k_plan_builder;

static void s6k_pb_init(s6k_plan_builder* b, const s6k_allocator* alloc) {
    memset(b, 0, sizeof(*b));
    b->alloc          = *alloc;
    b->id_dummy_rgba8 = S6K_PLAN_INVALID_RES_ID;
    b->id_nca_dummy   = S6K_PLAN_INVALID_RES_ID;
    b->id_stage0      = S6K_PLAN_INVALID_RES_ID;
    b->id_stage1      = S6K_PLAN_INVALID_RES_ID;
    b->id_alpha_hist  = S6K_PLAN_INVALID_RES_ID;
    b->id_alpha_scale = S6K_PLAN_INVALID_RES_ID;
}

static void s6k_pb_destroy(s6k_plan_builder* b) {
    if (b->resources) {
        s6k_mem_free(&b->alloc, b->resources, (size_t)b->res_cap * sizeof(s6k_plan_resource_t));
        b->resources = NULL;
    }
    if (b->ops) {
        s6k_mem_free(&b->alloc, b->ops, (size_t)b->op_cap * sizeof(s6k_plan_op_t));
        b->ops = NULL;
    }
    if (b->spot_segments_f32) {
        s6k_mem_free(&b->alloc, b->spot_segments_f32, (size_t)b->spot_segment_count * 4u * sizeof(float));
        b->spot_segments_f32 = NULL;
    }
}

static s6k_status s6k_pb_add_res(s6k_plan_builder* b, const s6k_plan_resource_t* r, uint32_t* out_id) {
    if (b->res_count == b->res_cap) {
        uint32_t new_cap = b->res_cap ? b->res_cap * 2u : 32u;
        size_t old_bytes = (size_t)b->res_cap * sizeof(s6k_plan_resource_t);
        size_t new_bytes = (size_t)new_cap * sizeof(s6k_plan_resource_t);
        s6k_plan_resource_t* next = (s6k_plan_resource_t*)s6k_mem_alloc(&b->alloc, new_bytes, 8u);
        if (!next) return S6K_ERR_OUT_OF_HOST_MEMORY;
        if (b->resources) {
            memcpy(next, b->resources, old_bytes);
            s6k_mem_free(&b->alloc, b->resources, old_bytes);
        }
        b->resources = next;
        b->res_cap   = new_cap;
    }
    uint32_t id = b->res_count++;
    b->resources[id] = *r;
    b->resources[id].id = id;
    if (out_id) *out_id = id;
    return S6K_OK;
}

static s6k_status s6k_pb_add_op(s6k_plan_builder* b, const s6k_plan_op_t* op) {
    if (b->op_count == b->op_cap) {
        uint32_t new_cap = b->op_cap ? b->op_cap * 2u : 128u;
        size_t old_bytes = (size_t)b->op_cap * sizeof(s6k_plan_op_t);
        size_t new_bytes = (size_t)new_cap * sizeof(s6k_plan_op_t);
        s6k_plan_op_t* next = (s6k_plan_op_t*)s6k_mem_alloc(&b->alloc, new_bytes, 8u);
        if (!next) return S6K_ERR_OUT_OF_HOST_MEMORY;
        if (b->ops) {
            memcpy(next, b->ops, old_bytes);
            s6k_mem_free(&b->alloc, b->ops, old_bytes);
        }
        b->ops    = next;
        b->op_cap = new_cap;
    }
    b->ops[b->op_count++] = *op;
    return S6K_OK;
}

static s6k_status s6k_pb_finalize(s6k_plan_builder* b, s6k_plan** out_plan) {
    s6k_plan* plan = (s6k_plan*)s6k_mem_calloc(&b->alloc, 1u, sizeof(s6k_plan), 8u);
    if (!plan) return S6K_ERR_OUT_OF_HOST_MEMORY;

    s6k_plan_resource_t* exact_res = NULL;
    if (b->res_count > 0u) {
        exact_res = (s6k_plan_resource_t*)s6k_mem_alloc(&b->alloc, (size_t)b->res_count * sizeof(s6k_plan_resource_t), 8u);
        if (!exact_res) {
            s6k_mem_free(&b->alloc, plan, sizeof(s6k_plan));
            return S6K_ERR_OUT_OF_HOST_MEMORY;
        }
        memcpy(exact_res, b->resources, (size_t)b->res_count * sizeof(s6k_plan_resource_t));
    }

    s6k_plan_op_t* exact_ops = NULL;
    if (b->op_count > 0u) {
        exact_ops = (s6k_plan_op_t*)s6k_mem_alloc(&b->alloc, (size_t)b->op_count * sizeof(s6k_plan_op_t), 8u);
        if (!exact_ops) {
            if (exact_res) s6k_mem_free(&b->alloc, exact_res, (size_t)b->res_count * sizeof(s6k_plan_resource_t));
            s6k_mem_free(&b->alloc, plan, sizeof(s6k_plan));
            return S6K_ERR_OUT_OF_HOST_MEMORY;
        }
        memcpy(exact_ops, b->ops, (size_t)b->op_count * sizeof(s6k_plan_op_t));
    }

    plan->abi_version        = S6K_PLANNER_ABI_VERSION;
    plan->meta               = b->meta;
    plan->resource_count     = b->res_count;
    plan->resources          = exact_res;
    plan->op_count           = b->op_count;
    plan->ops                = exact_ops;
    plan->spot_segment_count = b->spot_segment_count;
    plan->spot_segments_f32  = b->spot_segments_f32;
    plan->allocator          = b->alloc;

    b->spot_segments_f32  = NULL;
    b->spot_segment_count = 0u;
    s6k_pb_destroy(b);

    *out_plan = plan;
    return S6K_OK;
}

S6K_API void s6k_plan_free(s6k_plan* plan) {
    if (!plan) return;
    s6k_allocator alloc = plan->allocator;
    if (plan->resources) {
        s6k_mem_free(&alloc, plan->resources, (size_t)plan->resource_count * sizeof(s6k_plan_resource_t));
    }
    if (plan->ops) {
        s6k_mem_free(&alloc, plan->ops, (size_t)plan->op_count * sizeof(s6k_plan_op_t));
    }
    if (plan->spot_segments_f32) {
        s6k_mem_free(&alloc, plan->spot_segments_f32, (size_t)plan->spot_segment_count * 4u * sizeof(float));
    }
    s6k_mem_free(&alloc, plan, sizeof(s6k_plan));
}

/* =========================================================================
 * Preflight Alias-Overlap Validator & Resource Helpers
 * ========================================================================= */
static s6k_status s6k_validate_output_aliases(const s6k_external_target* const* targets, uint32_t count) {
    for (uint32_t i = 0u; i < count; ++i) {
        if (!targets[i] || targets[i]->resource_key == 0u) continue;
        for (uint32_t j = i + 1u; j < count; ++j) {
            if (!targets[j] || targets[j]->resource_key == 0u) continue;
            if (targets[i]->resource_key == targets[j]->resource_key &&
                targets[i]->layer == targets[j]->layer) {
                return S6K_ERR_INVALID_ARG;
            }
        }
    }
    return S6K_OK;
}

static s6k_status s6k_add_buf_res(
    s6k_plan_builder*   b,
    s6k_plan_res_role_t role,
    uint64_t            byte_size,
    uint32_t            usage,
    s6k_upload_source_t upload_src,
    s6k_res_access_t    init_access,
    uint32_t*           out_id
) {
    s6k_plan_resource_t r;
    memset(&r, 0, sizeof(r));
    r.kind           = S6K_PLAN_RES_BUFFER;
    r.role           = role;
    r.format         = S6K_TEX_FMT_NONE;
    r.byte_size      = byte_size;
    r.usage_flags    = usage;
    r.external_slot  = (uint8_t)S6K_EXT_SLOT_NONE;
    r.upload_source  = upload_src;
    r.initial_access = init_access;
    return s6k_pb_add_res(b, &r, out_id);
}

static s6k_status s6k_add_tex_res(
    s6k_plan_builder*          b,
    s6k_plan_res_kind_t        kind,
    s6k_plan_res_role_t        role,
    s6k_tex_format_t           fmt,
    uint32_t                   w,
    uint32_t                   h,
    uint32_t                   layers,
    uint32_t                   mips,
    uint32_t                   usage,
    uint8_t                    is_external,
    uint8_t                    is_external_out,
    uint8_t                    is_srgb_out,
    s6k_external_slot_t        ext_slot,
    s6k_upload_source_t        upload_src,
    const s6k_external_target* ext_tgt,
    uint32_t*                  out_id
) {
    s6k_plan_resource_t r;
    memset(&r, 0, sizeof(r));
    r.kind            = kind;
    r.role            = role;
    r.format          = fmt;
    r.width           = w;
    r.height          = h;
    r.layers          = s6k_max_u32(1u, (ext_tgt && ext_tgt->array_layers > 0u) ? ext_tgt->array_layers : layers);
    r.mip_levels      = s6k_max_u32(1u, (ext_tgt && ext_tgt->mip_levels > 0u) ? ext_tgt->mip_levels : mips);
    r.usage_flags     = usage | (is_srgb_out ? S6K_RES_USAGE_SRGB_VIEWABLE : 0u);
    r.is_external     = is_external;
    r.is_external_out = is_external_out;
    r.is_srgb_output  = is_srgb_out;
    r.external_slot   = (uint8_t)ext_slot;
    r.upload_source   = upload_src;
    if (ext_tgt) {
        if (ext_tgt->layer == UINT32_MAX) {
            return S6K_ERR_INVALID_ARG;
        }
        if (ext_tgt->array_layers > 0u && ext_tgt->layer >= ext_tgt->array_layers) {
            return S6K_ERR_INVALID_ARG;
        }
        if (ext_tgt->mip_levels > 0u && ext_tgt->mip_levels < mips) {
            return S6K_ERR_INVALID_ARG;
        }
        r.initial_access = ext_tgt->initial_access;
        r.external_key   = ext_tgt->resource_key;
        r.target_layer   = ext_tgt->layer;
        if (r.target_layer >= r.layers) r.layers = r.target_layer + 1u;
    } else if (upload_src != S6K_UPLOAD_NONE) {
        r.initial_access = S6K_ACCESS_SRV_COMPUTE;
    } else {
        r.initial_access = S6K_ACCESS_UNDEFINED;
    }
    /* Preserve caller-populated pixel contents on external inputs (avoid VK UNDEFINED layout discard). */
    if (is_external && !is_external_out && r.initial_access == S6K_ACCESS_UNDEFINED) {
        r.initial_access = S6K_ACCESS_SHADER_READ;
    }
    if (is_external_out) {
        r.final_access = S6K_ACCESS_SHADER_READ;
    }
    return s6k_pb_add_res(b, &r, out_id);
}

static s6k_status s6k_ensure_dummy_rgba8(s6k_plan_builder* b, uint32_t* out_id) {
    if (b->id_dummy_rgba8 != S6K_PLAN_INVALID_RES_ID) {
        *out_id = b->id_dummy_rgba8;
        return S6K_OK;
    }
    return s6k_add_tex_res(b, S6K_PLAN_RES_TEX2D, S6K_ROLE_DUMMY_RGBA8, S6K_TEX_FMT_RGBA8_UNORM,
        1u, 1u, 1u, 1u, S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
        0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_ZERO_1X1_RGBA8, NULL, &b->id_dummy_rgba8) == S6K_OK
        ? (*out_id = b->id_dummy_rgba8, S6K_OK)
        : S6K_ERR_OUT_OF_HOST_MEMORY;
}

static s6k_status s6k_ensure_nca_dummy(s6k_plan_builder* b, uint32_t* out_id) {
    if (b->id_nca_dummy != S6K_PLAN_INVALID_RES_ID) {
        *out_id = b->id_nca_dummy;
        return S6K_OK;
    }
    s6k_status st = s6k_add_tex_res(b, S6K_PLAN_RES_TEX2D_ARRAY, S6K_ROLE_NCA_DUMMY, S6K_TEX_FMT_RGBA16_FLOAT,
        1u, 1u, 4u, 1u, S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
        0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_ZERO_1X1_RGBA16F_ARRAY4, NULL, &b->id_nca_dummy);
    if (st == S6K_OK) *out_id = b->id_nca_dummy;
    return st;
}

static s6k_status s6k_ensure_stage_bufs(s6k_plan_builder* b, uint32_t* out0, uint32_t* out1) {
    s6k_status st = S6K_OK;
    if (b->id_stage0 == S6K_PLAN_INVALID_RES_ID) {
        st = s6k_add_buf_res(b, S6K_ROLE_STAGE0, 256u,
            S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC,
            S6K_UPLOAD_NONE, S6K_ACCESS_UNDEFINED, &b->id_stage0);
        if (st != S6K_OK) return st;
    }
    if (b->id_stage1 == S6K_PLAN_INVALID_RES_ID) {
        st = s6k_add_buf_res(b, S6K_ROLE_STAGE1, 256u,
            S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC,
            S6K_UPLOAD_NONE, S6K_ACCESS_UNDEFINED, &b->id_stage1);
        if (st != S6K_OK) return st;
    }
    if (out0) *out0 = b->id_stage0;
    if (out1) *out1 = b->id_stage1;
    return S6K_OK;
}

static s6k_status s6k_ensure_alpha_bufs(s6k_plan_builder* b, uint32_t* out_hist, uint32_t* out_scale) {
    s6k_status st = S6K_OK;
    if (b->id_alpha_hist == S6K_PLAN_INVALID_RES_ID) {
        st = s6k_add_buf_res(b, S6K_ROLE_ALPHA_HIST, S6K_ALPHA_HIST_BYTES,
            S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_COPY_SRC,
            S6K_UPLOAD_NONE, S6K_ACCESS_UNDEFINED, &b->id_alpha_hist);
        if (st != S6K_OK) return st;
    }
    if (b->id_alpha_scale == S6K_PLAN_INVALID_RES_ID) {
        st = s6k_add_buf_res(b, S6K_ROLE_ALPHA_SCALE, S6K_ALPHA_SCALE_BYTES,
            S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC,
            S6K_UPLOAD_NONE, S6K_ACCESS_UNDEFINED, &b->id_alpha_scale);
        if (st != S6K_OK) return st;
    }
    if (out_hist)  *out_hist  = b->id_alpha_hist;
    if (out_scale) *out_scale = b->id_alpha_scale;
    return S6K_OK;
}

static s6k_status s6k_find_or_add_nca_state_pair(s6k_plan_builder* b, uint32_t w, uint32_t* out_a, uint32_t* out_b) {
    uint32_t fa = S6K_PLAN_INVALID_RES_ID;
    uint32_t fb = S6K_PLAN_INVALID_RES_ID;
    for (uint32_t i = 0u; i < b->res_count; ++i) {
        if (b->resources[i].width == w && b->resources[i].height == w) {
            if (b->resources[i].role == S6K_ROLE_NCA_STATE_A) fa = i;
            if (b->resources[i].role == S6K_ROLE_NCA_STATE_B) fb = i;
        }
    }
    if (fa != S6K_PLAN_INVALID_RES_ID && fb != S6K_PLAN_INVALID_RES_ID) {
        *out_a = fa;
        *out_b = fb;
        return S6K_OK;
    }
    s6k_status st = s6k_add_tex_res(b, S6K_PLAN_RES_TEX2D_ARRAY, S6K_ROLE_NCA_STATE_A, S6K_TEX_FMT_RGBA16_FLOAT,
        w, w, 4u, 1u, S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV,
        0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &fa);
    if (st != S6K_OK) return st;
    st = s6k_add_tex_res(b, S6K_PLAN_RES_TEX2D_ARRAY, S6K_ROLE_NCA_STATE_B, S6K_TEX_FMT_RGBA16_FLOAT,
        w, w, 4u, 1u, S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV,
        0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &fb);
    if (st != S6K_OK) return st;
    *out_a = fa;
    *out_b = fb;
    return S6K_OK;
}

static s6k_status s6k_find_or_add_ntc_state(s6k_plan_builder* b, int is_out, uint32_t w, uint32_t* out_id) {
    s6k_plan_res_role_t role = is_out ? S6K_ROLE_NTC_STATE_OUT : S6K_ROLE_NTC_STATE_BASE;
    for (uint32_t i = 0u; i < b->res_count; ++i) {
        if (b->resources[i].role == role && b->resources[i].width == w && b->resources[i].height == w) {
            *out_id = i;
            return S6K_OK;
        }
    }
    return s6k_add_tex_res(b, S6K_PLAN_RES_TEX2D_ARRAY, role, S6K_TEX_FMT_RGBA16_FLOAT,
        w, w, 4u, 1u, S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV,
        0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, out_id);
}

/* =========================================================================
 * ABI-Driven Dispatch Binding & Op Helpers
 * ========================================================================= */
static void s6k_init_dispatch_op(
    s6k_plan_op_t*     op,
    s6k_kernel_id_t    kernel_id,
    s6k_sampler_mode_t sampler_mode,
    uint32_t           wg_x,
    uint32_t           wg_y,
    uint32_t           wg_z,
    uint32_t           uniform_bytes
) {
    memset(op, 0, sizeof(*op));
    op->kind = S6K_OP_DISPATCH;
    const s6k_kernel_abi_t* abi = &S6K_KERNEL_ABI[kernel_id];
    s6k_sampler_mode_t eff_smp = abi->has_sampler ? sampler_mode : S6K_SAMPLER_NONE;
    op->u.dispatch.kernel_id         = kernel_id;
    op->u.dispatch.sampler_mode      = eff_smp;
    op->u.dispatch.dx12_pso_index    = s6k_dx12_find_pso_index(kernel_id, eff_smp);
    op->u.dispatch.wg_x              = wg_x;
    op->u.dispatch.wg_y              = wg_y;
    op->u.dispatch.wg_z              = wg_z;
    op->u.dispatch.uniform_byte_size = uniform_bytes;
    op->u.dispatch.stride_word_index = -1;
    op->u.dispatch.stage_slice0      = -1;
    op->u.dispatch.stage_slice1      = -1;
    op->u.dispatch.stage_fmt0        = S6K_TEX_FMT_NONE;
    op->u.dispatch.stage_fmt1        = S6K_TEX_FMT_NONE;
}

static void s6k_bind_slot(
    s6k_plan_op_t* op,
    uint32_t       vk_binding,
    uint32_t       res_id,
    uint32_t       base_mip,
    uint32_t       mip_count,
    uint32_t       base_layer,
    uint32_t       layer_count,
    uint32_t       buf_elem_stride
) {
    s6k_op_dispatch_t* d = &op->u.dispatch;
    const s6k_kernel_abi_t* abi = &S6K_KERNEL_ABI[d->kernel_id];
    const s6k_dx12_binding_abi_t* matched = NULL;
    for (uint32_t i = 0u; i < abi->dx12_binding_count; ++i) {
        if (abi->dx12_bindings[i].vk_binding == (int32_t)vk_binding) {
            matched = &abi->dx12_bindings[i];
            break;
        }
    }
    if (!matched || d->binding_count >= S6K_PLAN_MAX_BINDINGS) return;
    s6k_plan_binding_t* b = &d->bindings[d->binding_count++];
    memset(b, 0, sizeof(*b));
    b->vk_binding      = vk_binding;
    b->dx12_table_slot = matched->table_slot;
    b->resource_kind   = (s6k_resource_kind_t)matched->resource_kind;
    b->res_id          = res_id;
    b->base_mip        = base_mip;
    b->mip_count       = mip_count;
    b->base_layer      = base_layer;
    b->layer_count     = layer_count;
    b->is_uav          = (matched->reg_class == S6K_DX12_REG_UAV) ? 1u : 0u;
    b->buf_elem_stride = buf_elem_stride;
}

static s6k_status s6k_emit_clear_buf(s6k_plan_builder* b, uint32_t res_id, uint64_t offset, uint64_t size) {
    s6k_plan_op_t op;
    memset(&op, 0, sizeof(op));
    op.kind = S6K_OP_CLEAR_BUFFER;
    op.u.clear_buf.res_id = res_id;
    op.u.clear_buf.offset = offset;
    op.u.clear_buf.size   = size;
    return s6k_pb_add_op(b, &op);
}

static s6k_status s6k_emit_copy_b2t(
    s6k_plan_builder* b,
    uint32_t          src_buf,
    uint32_t          dst_tex,
    uint32_t          dst_mip,
    uint32_t          dst_layer,
    uint32_t          dst_x,
    uint32_t          dst_y,
    uint32_t          logical_w,
    uint32_t          logical_h,
    s6k_tex_format_t  fmt
) {
    s6k_plan_op_t op;
    memset(&op, 0, sizeof(op));
    op.kind = S6K_OP_COPY_BUF_TO_TEX;
    op.u.copy_b2t.src_res_id        = src_buf;
    op.u.copy_b2t.dst_res_id        = dst_tex;
    op.u.copy_b2t.stage_slice_index = -1;
    op.u.copy_b2t.dst_mip           = dst_mip;
    op.u.copy_b2t.dst_layer         = dst_layer;
    op.u.copy_b2t.dst_x             = dst_x;
    op.u.copy_b2t.dst_y             = dst_y;
    op.u.copy_b2t.logical_w         = logical_w;
    op.u.copy_b2t.logical_h         = logical_h;
    op.u.copy_b2t.format            = fmt;
    return s6k_pb_add_op(b, &op);
}

static s6k_status s6k_emit_copy_t2t(
    s6k_plan_builder* b,
    uint32_t          src_tex,
    uint32_t          src_mip,
    uint32_t          src_layer,
    uint32_t          src_x,
    uint32_t          src_y,
    uint32_t          dst_tex,
    uint32_t          dst_mip,
    uint32_t          dst_layer,
    uint32_t          dst_x,
    uint32_t          dst_y,
    uint32_t          logical_w,
    uint32_t          logical_h
) {
    s6k_plan_op_t op;
    memset(&op, 0, sizeof(op));
    op.kind = S6K_OP_COPY_TEX_TO_TEX;
    op.u.copy_t2t.src_res_id = src_tex;
    op.u.copy_t2t.dst_res_id = dst_tex;
    op.u.copy_t2t.src_mip    = src_mip;
    op.u.copy_t2t.src_layer  = src_layer;
    op.u.copy_t2t.src_x      = src_x;
    op.u.copy_t2t.src_y      = src_y;
    op.u.copy_t2t.dst_mip    = dst_mip;
    op.u.copy_t2t.dst_layer  = dst_layer;
    op.u.copy_t2t.dst_x      = dst_x;
    op.u.copy_t2t.dst_y      = dst_y;
    op.u.copy_t2t.logical_w  = logical_w;
    op.u.copy_t2t.logical_h  = logical_h;
    return s6k_pb_add_op(b, &op);
}

/* =========================================================================
 * Low-Level Kernel Emitters (Exact 1:1 Parity with src/s6k-baker.js)
 * ========================================================================= */
static void s6k_fill_nca_uniform(
    uint32_t* u,
    uint32_t  w,
    uint32_t  H,
    uint32_t  lv,
    uint32_t  step_idx,
    uint32_t  num_steps,
    uint32_t  seed,
    uint32_t  has_prev,
    uint32_t  num_levels,
    float     step_frac,
    float     src_off_x,
    float     src_off_y,
    float     noise_mult,
    int32_t   t0,
    int32_t   t1,
    int32_t   t2,
    int32_t   t3
) {
    u[0]  = w;
    u[1]  = H;
    u[2]  = lv;
    u[3]  = step_idx;
    u[4]  = num_steps;
    u[5]  = seed;
    u[6]  = has_prev ? 1u : 0u;
    u[7]  = num_levels;
    u[8]  = s6k_f32_to_u32(step_frac);
    u[9]  = s6k_f32_to_u32(src_off_x);
    u[10] = s6k_f32_to_u32(src_off_y);
    u[11] = s6k_f32_to_u32(noise_mult);
    u[12] = s6k_i32_to_u32(t0);
    u[13] = s6k_i32_to_u32(t1);
    u[14] = s6k_i32_to_u32(t2);
    u[15] = s6k_i32_to_u32(t3);
}

static void s6k_fill_bcn_uniform(
    uint32_t* u,
    uint32_t  d0,
    uint32_t  d1,
    uint32_t  d2,
    uint32_t  d3,
    float     m0,
    float     m1,
    float     m2,
    float     m3
) {
    u[0] = d0;
    u[1] = d1;
    u[2] = d2;
    u[3] = d3;
    u[4] = s6k_f32_to_u32(m0);
    u[5] = s6k_f32_to_u32(m1);
    u[6] = s6k_f32_to_u32(m2);
    u[7] = s6k_f32_to_u32(m3);
}

static void s6k_fill_ntc_uniform(
    uint32_t* u,
    uint32_t  d0, uint32_t d1, uint32_t d2, uint32_t d3,
    uint32_t  f0, uint32_t f1, uint32_t f2, uint32_t f3,
    float     a0, float    a1, float    a2, float    a3,
    int32_t   t0, int32_t  t1, int32_t  t2, int32_t  t3
) {
    u[0]  = d0; u[1] = d1; u[2] = d2; u[3] = d3;
    u[4]  = f0; u[5] = f1; u[6] = f2; u[7] = f3;
    u[8]  = s6k_f32_to_u32(a0);
    u[9]  = s6k_f32_to_u32(a1);
    u[10] = s6k_f32_to_u32(a2);
    u[11] = s6k_f32_to_u32(a3);
    u[12] = s6k_i32_to_u32(t0);
    u[13] = s6k_i32_to_u32(t1);
    u[14] = s6k_i32_to_u32(t2);
    u[15] = s6k_i32_to_u32(t3);
}

static s6k_status s6k_emit_nca_steps_only(
    s6k_plan_builder*      b,
    const s6k_ncap_section* ncap,
    uint32_t               weights_id,
    uint32_t               pair_a,
    uint32_t               pair_b,
    uint32_t               grid_w,
    uint32_t               w_lv,
    uint32_t               steps,
    uint32_t               seed,
    s6k_sampler_mode_t     sampler,
    uint32_t*              out_final_state
) {
    uint32_t wg = s6k_ceil_div_u32(grid_w, 8u);
    uint32_t denom = steps > 0u ? steps : 1u;
    for (uint32_t s = 0u; s < steps; ++s) {
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_NCA_STEP, sampler, wg, wg, 1u, 64u);
        s6k_fill_nca_uniform(op.u.dispatch.uniform_u32,
            grid_w, ncap->hidden_h, w_lv, s, steps, seed, 1u, ncap->num_levels,
            (float)((double)s / (double)denom), 0.0f, 0.0f, 1.0f,
            0, 0, (int32_t)grid_w, 0);
        uint32_t src_id = (s & 1u) ? pair_b : pair_a;
        uint32_t dst_id = (s & 1u) ? pair_a : pair_b;
        s6k_bind_slot(&op, 1u, weights_id, 0u, 1u, 0u, 1u, 16u);
        s6k_bind_slot(&op, 2u, src_id, 0u, 1u, 0u, 4u, 0u);
        s6k_bind_slot(&op, 4u, dst_id, 0u, 1u, 0u, 4u, 0u);
        s6k_status st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }
    *out_final_state = (steps & 1u) ? pair_b : pair_a;
    return S6K_OK;
}

static s6k_status s6k_emit_nca_level(
    s6k_plan_builder*       b,
    const s6k_ncap_section* ncap,
    uint32_t                weights_id,
    uint32_t                src_state_id,
    uint32_t                pair_a,
    uint32_t                pair_b,
    uint32_t                grid_w,
    uint32_t                w_lv,
    uint32_t                steps,
    uint32_t                seed,
    uint32_t                has_prev,
    float                   noise_mult,
    int32_t                 origin_x,
    int32_t                 origin_y,
    int32_t                 full_w,
    int32_t                 src_span_px,
    float                   src_off_x,
    float                   src_off_y,
    uint32_t*               out_final_state
) {
    uint32_t dummy_nca = S6K_PLAN_INVALID_RES_ID;
    s6k_status st = s6k_ensure_nca_dummy(b, &dummy_nca);
    if (st != S6K_OK) return st;

    uint32_t wg = s6k_ceil_div_u32(grid_w, 8u);
    {
        /* Classic/Ultra NCAP upsample ALWAYS uses S6K_SAMPLER_WRAP */
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_NCA_UPSAMPLE, S6K_SAMPLER_WRAP, wg, wg, 1u, 64u);
        s6k_fill_nca_uniform(op.u.dispatch.uniform_u32,
            grid_w, ncap->hidden_h, w_lv, 0u, steps, seed, has_prev, ncap->num_levels,
            0.0f, src_off_x, src_off_y, noise_mult,
            origin_x, origin_y, full_w, src_span_px);
        s6k_bind_slot(&op, 1u, weights_id, 0u, 1u, 0u, 1u, 16u);
        s6k_bind_slot(&op, 2u, has_prev ? src_state_id : dummy_nca, 0u, 1u, 0u, 4u, 0u);
        s6k_bind_slot(&op, 4u, pair_a, 0u, 1u, 0u, 4u, 0u);
        st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }

    /* Classic/Ultra NCAP steps ALWAYS use S6K_SAMPLER_WRAP */
    return s6k_emit_nca_steps_only(b, ncap, weights_id, pair_a, pair_b, grid_w, w_lv, steps, seed, S6K_SAMPLER_WRAP, out_final_state);
}

static s6k_status s6k_emit_nca_global_pyramid(
    s6k_plan_builder*       b,
    const s6k_ncap_section* ncap,
    uint32_t                weights_id,
    uint32_t                base_max_w,
    uint32_t                seed,
    uint32_t*               out_state_id
) {
    uint32_t base_levels = s6k_log2_u32(base_max_w / 16u) + 1u;
    uint32_t cur_state = S6K_PLAN_INVALID_RES_ID;
    for (uint32_t lv = 0u; lv < base_levels; ++lv) {
        uint32_t w = 16u << lv;
        uint32_t w_lv = lv < (uint32_t)(ncap->num_levels - 1u) ? lv : (uint32_t)(ncap->num_levels - 1u);
        uint32_t steps = ncap->level_steps[w_lv] ? ncap->level_steps[w_lv] : 4u;
        uint32_t pa = 0u, pb = 0u;
        s6k_status st = s6k_find_or_add_nca_state_pair(b, w, &pa, &pb);
        if (st != S6K_OK) return st;
        st = s6k_emit_nca_level(b, ncap, weights_id, cur_state, pa, pb,
            w, w_lv, steps, seed, lv > 0u ? 1u : 0u, 1.0f,
            0, 0, (int32_t)w, 0, 0.0f, 0.0f, &cur_state);
        if (st != S6K_OK) return st;
    }
    *out_state_id = cur_state;
    return S6K_OK;
}

static s6k_status s6k_emit_nca_pack_pbr(
    s6k_plan_builder* b,
    uint32_t          hidden_h,
    uint32_t          num_levels,
    uint32_t          weights_id,
    uint32_t          state_id,
    uint32_t          out0_id,
    uint32_t          out0_layer,
    uint32_t          out1_id,
    uint32_t          out1_layer,
    uint32_t          out_w,
    int32_t           src_off_x,
    int32_t           src_off_y,
    int32_t           dst_off_x,
    int32_t           dst_off_y,
    float             normal_range
) {
    uint32_t wg = s6k_ceil_div_u32(out_w, 8u);
    float nr = (normal_range < 0.9999f) ? normal_range : 0.0f;
    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, S6K_KERNEL_NCA_PACK_PBR, S6K_SAMPLER_NONE, wg, wg, 1u, 64u);
    s6k_fill_nca_uniform(op.u.dispatch.uniform_u32,
        out_w, hidden_h, 0u, 0u, 0u, 0u, 0u, num_levels,
        nr, 0.0f, 0.0f, 1.0f,
        src_off_x, src_off_y, dst_off_x, dst_off_y);
    s6k_bind_slot(&op, 1u, weights_id, 0u, 1u, 0u, 1u, 16u);
    s6k_bind_slot(&op, 2u, state_id, 0u, 1u, 0u, 4u, 0u);
    s6k_bind_slot(&op, 5u, out0_id, 0u, 1u, out0_layer, 1u, 0u);
    s6k_bind_slot(&op, 6u, out1_id, 0u, 1u, out1_layer, 1u, 0u);
    return s6k_pb_add_op(b, &op);
}

static s6k_status s6k_emit_nca_pack_aux(
    s6k_plan_builder* b,
    uint32_t          hidden_h,
    uint32_t          num_levels,
    uint32_t          weights_id,
    uint32_t          state_id,
    uint32_t          prev_aux_id,
    uint32_t          prev_aux_layer,
    uint32_t          out_aux_id,
    uint32_t          out_aux_layer,
    uint32_t          out_w,
    uint32_t          channel_mode,
    uint32_t          aux_flags,
    uint32_t          slot_override,
    int32_t           src_off_x,
    int32_t           src_off_y,
    int32_t           dst_off_x,
    int32_t           dst_off_y
) {
    uint32_t d_rgba = S6K_PLAN_INVALID_RES_ID;
    s6k_status st = s6k_ensure_dummy_rgba8(b, &d_rgba);
    if (st != S6K_OK) return st;

    uint32_t wg = s6k_ceil_div_u32(out_w, 8u);
    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, S6K_KERNEL_NCA_PACK_AUX, S6K_SAMPLER_NONE, wg, wg, 1u, 64u);
    s6k_fill_nca_uniform(op.u.dispatch.uniform_u32,
        out_w, hidden_h, 0u, 0u, channel_mode, aux_flags, slot_override, num_levels,
        0.0f, 0.0f, 0.0f, 1.0f,
        src_off_x, src_off_y, dst_off_x, dst_off_y);
    uint32_t use_prev = ((aux_flags & 1u) == 0u && prev_aux_id != S6K_PLAN_INVALID_RES_ID) ? prev_aux_id : d_rgba;
    uint32_t use_prev_layer = (use_prev == prev_aux_id) ? prev_aux_layer : 0u;
    s6k_bind_slot(&op, 1u, weights_id, 0u, 1u, 0u, 1u, 16u);
    s6k_bind_slot(&op, 2u, state_id, 0u, 1u, 0u, 4u, 0u);
    s6k_bind_slot(&op, 5u, out_aux_id, 0u, 1u, out_aux_layer, 1u, 0u);
    s6k_bind_slot(&op, 7u, use_prev, 0u, 1u, use_prev_layer, 1u, 0u);
    return s6k_pb_add_op(b, &op);
}

static s6k_status s6k_emit_nca_pack_ext(
    s6k_plan_builder* b,
    uint32_t          hidden_h,
    uint32_t          num_levels,
    uint32_t          weights_id,
    uint32_t          state_id,
    uint32_t          out_ext_id,
    uint32_t          out_emissive_id,
    uint32_t          out_w,
    int               write_ext,
    int               write_emissive,
    int32_t           src_off_x,
    int32_t           src_off_y,
    int32_t           dst_off_x,
    int32_t           dst_off_y
) {
    uint32_t write_mask = (write_ext ? 1u : 0u) | (write_emissive ? 2u : 0u);
    if (write_mask == 0u) return S6K_OK;

    uint32_t d_rgba = S6K_PLAN_INVALID_RES_ID;
    s6k_status st = s6k_ensure_dummy_rgba8(b, &d_rgba);
    if (st != S6K_OK) return st;

    uint32_t wg = s6k_ceil_div_u32(out_w, 8u);
    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, S6K_KERNEL_NCA_PACK_EXT, S6K_SAMPLER_NONE, wg, wg, 1u, 64u);
    s6k_fill_nca_uniform(op.u.dispatch.uniform_u32,
        out_w, hidden_h, 0u, 0u, write_mask, 0u, 0u, num_levels,
        0.0f, 0.0f, 0.0f, 1.0f,
        src_off_x, src_off_y, dst_off_x, dst_off_y);
    s6k_bind_slot(&op, 1u, weights_id, 0u, 1u, 0u, 1u, 16u);
    s6k_bind_slot(&op, 2u, state_id, 0u, 1u, 0u, 4u, 0u);
    s6k_bind_slot(&op, 5u, (write_ext && out_ext_id != S6K_PLAN_INVALID_RES_ID) ? out_ext_id : d_rgba, 0u, 1u, 0u, 1u, 0u);
    s6k_bind_slot(&op, 6u, (write_emissive && out_emissive_id != S6K_PLAN_INVALID_RES_ID) ? out_emissive_id : d_rgba, 0u, 1u, 0u, 1u, 0u);
    return s6k_pb_add_op(b, &op);
}

static s6k_status s6k_emit_nca_highres_tile(
    s6k_plan_builder*       b,
    const s6k_ncap_section* ncap,
    uint32_t                weights_id,
    uint32_t                state1024_id,
    uint32_t                out0_id,
    uint32_t                out0_layer,
    uint32_t                out1_id,
    uint32_t                out1_layer,
    uint32_t                size,
    uint32_t                core_w,
    uint32_t                qx,
    uint32_t                qy,
    int32_t                 dst_org_x,
    int32_t                 dst_org_y,
    uint32_t                seed,
    float                   normal_range,
    uint32_t*               out_tile_state,
    int32_t*                out_halo
) {
    int has_native_l7 = (ncap->num_levels >= 8u);
    uint32_t w_lv2k = has_native_l7 ? 7u : (uint32_t)(ncap->num_levels - 1u);
    uint32_t steps2k = has_native_l7
        ? (ncap->level_steps[7] ? ncap->level_steps[7] : 4u)
        : s6k_min_u32(ncap->level_steps[w_lv2k] ? ncap->level_steps[w_lv2k] : 4u, 4u);
    float noise2k = has_native_l7 ? 1.0f : 0.45f;
    uint32_t seed2k = has_native_l7 ? seed : (seed + 7919u);

    if (size == 2048u) {
        uint32_t halo = s6k_max_u32(8u, steps2k + 4u);
        uint32_t tile_w = core_w + 2u * halo;
        uint32_t pa = 0u, pb = 0u;
        s6k_status st = s6k_find_or_add_nca_state_pair(b, tile_w, &pa, &pb);
        if (st != S6K_OK) return st;
        uint32_t cur2k = S6K_PLAN_INVALID_RES_ID;
        st = s6k_emit_nca_level(b, ncap, weights_id, state1024_id, pa, pb,
            tile_w, w_lv2k, steps2k, seed2k, 1u, noise2k,
            (int32_t)(qx * core_w) - (int32_t)halo,
            (int32_t)(qy * core_w) - (int32_t)halo,
            2048, 0, 0.0f, 0.0f, &cur2k);
        if (st != S6K_OK) return st;
        if (out0_id != S6K_PLAN_INVALID_RES_ID && out1_id != S6K_PLAN_INVALID_RES_ID) {
            st = s6k_emit_nca_pack_pbr(b, ncap->hidden_h, ncap->num_levels, weights_id, cur2k,
                out0_id, out0_layer, out1_id, out1_layer, core_w,
                (int32_t)halo, (int32_t)halo, dst_org_x, dst_org_y, normal_range);
            if (st != S6K_OK) return st;
        }
        if (out_tile_state) *out_tile_state = cur2k;
        if (out_halo) *out_halo = (int32_t)halo;
        return S6K_OK;
    } else if (size == 4096u) {
        uint32_t w_lv4k = (uint32_t)(ncap->num_levels - 1u);
        uint32_t steps4k = s6k_min_u32(ncap->level_steps[w_lv4k] ? ncap->level_steps[w_lv4k] : 4u, 4u);
        uint32_t halo4k = s6k_max_u32(8u, steps4k + 4u);
        uint32_t halo2k = s6k_max_u32(16u, steps2k + s6k_ceil_div_u32(halo4k, 2u) + 4u);
        uint32_t span2k = (core_w >> 1u) + 2u * halo2k;
        int32_t ox2k = (int32_t)(qx * (core_w >> 1u)) - (int32_t)halo2k;
        int32_t oy2k = (int32_t)(qy * (core_w >> 1u)) - (int32_t)halo2k;
        uint32_t pa2 = 0u, pb2 = 0u;
        s6k_status st = s6k_find_or_add_nca_state_pair(b, span2k, &pa2, &pb2);
        if (st != S6K_OK) return st;
        uint32_t cur2k = S6K_PLAN_INVALID_RES_ID;
        st = s6k_emit_nca_level(b, ncap, weights_id, state1024_id, pa2, pb2,
            span2k, w_lv2k, steps2k, seed2k, 1u, noise2k,
            ox2k, oy2k, 2048, 0, 0.0f, 0.0f, &cur2k);
        if (st != S6K_OK) return st;

        uint32_t span4k = core_w + 2u * halo4k;
        int32_t ox4k = (int32_t)(qx * core_w) - (int32_t)halo4k;
        int32_t oy4k = (int32_t)(qy * core_w) - (int32_t)halo4k;
        uint32_t pa4 = 0u, pb4 = 0u;
        st = s6k_find_or_add_nca_state_pair(b, span4k, &pa4, &pb4);
        if (st != S6K_OK) return st;
        uint32_t cur4k = S6K_PLAN_INVALID_RES_ID;
        st = s6k_emit_nca_level(b, ncap, weights_id, cur2k, pa4, pb4,
            span4k, w_lv4k, steps4k, seed + 15823u, 1u, has_native_l7 ? 0.45f : 0.30f,
            ox4k, oy4k, 4096, (int32_t)(span2k * 2u),
            (float)(ox4k - ox2k * 2), (float)(oy4k - oy2k * 2), &cur4k);
        if (st != S6K_OK) return st;
        if (out0_id != S6K_PLAN_INVALID_RES_ID && out1_id != S6K_PLAN_INVALID_RES_ID) {
            st = s6k_emit_nca_pack_pbr(b, ncap->hidden_h, ncap->num_levels, weights_id, cur4k,
                out0_id, out0_layer, out1_id, out1_layer, core_w,
                (int32_t)halo4k, (int32_t)halo4k, dst_org_x, dst_org_y, normal_range);
            if (st != S6K_OK) return st;
        }
        if (out_tile_state) *out_tile_state = cur4k;
        if (out_halo) *out_halo = (int32_t)halo4k;
        return S6K_OK;
    }
    return S6K_ERR_INVALID_ARG;
}

typedef struct s6k_ntc_plan_res {
    uint32_t mlp_id;
    uint32_t pbr_hdr_id;
    uint32_t g0_id;
    uint32_t g1_id;
    uint32_t fine_weights_id;
} s6k_ntc_plan_res;

static s6k_status s6k_prepare_ntc_plan_res(
    s6k_plan_builder* b,
    const s6k_preset* preset,
    s6k_ntc_plan_res* out_res
) {
    const s6k_ntcb_section* ntcb = &preset->ntcb;
    memset(out_res, 0, sizeof(*out_res));
    out_res->fine_weights_id = S6K_PLAN_INVALID_RES_ID;

    s6k_status st = s6k_add_buf_res(b, S6K_ROLE_NTC_MLP, (uint64_t)ntcb->u_ntc_count * 4u,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
        S6K_UPLOAD_PRESET_NTC_MLP, S6K_ACCESS_SRV_COMPUTE, &out_res->mlp_id);
    if (st != S6K_OK) return st;

    st = s6k_add_buf_res(b, S6K_ROLE_NTC_PBR_HEADER, (uint64_t)ntcb->pbr_weights_count * 4u,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
        S6K_UPLOAD_PRESET_NTC_PBR_HEADER, S6K_ACCESS_SRV_COMPUTE, &out_res->pbr_hdr_id);
    if (st != S6K_OK) return st;

    st = s6k_add_tex_res(b, S6K_PLAN_RES_TEX2D_ARRAY, S6K_ROLE_NTC_G0, S6K_TEX_FMT_RGBA8_UNORM,
        ntcb->w0, ntcb->h0, 4u, 1u, S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
        0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_PRESET_NTC_G0, NULL, &out_res->g0_id);
    if (st != S6K_OK) return st;

    st = s6k_add_tex_res(b, S6K_PLAN_RES_TEX2D_ARRAY, S6K_ROLE_NTC_G1, S6K_TEX_FMT_RGBA8_UNORM,
        ntcb->w1, ntcb->h1, 2u, 1u, S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
        0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_PRESET_NTC_G1, NULL, &out_res->g1_id);
    if (st != S6K_OK) return st;

    if (ntcb->has_fine_nca && preset->has_ncap) {
        st = s6k_add_buf_res(b, S6K_ROLE_NCA_WEIGHTS, (uint64_t)preset->ncap.gpu_weights_count * 4u,
            S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
            S6K_UPLOAD_PRESET_NCA_WEIGHTS, S6K_ACCESS_SRV_COMPUTE, &out_res->fine_weights_id);
        if (st != S6K_OK) return st;
    }
    return S6K_OK;
}

static s6k_status s6k_emit_ntc_tile_state(
    s6k_plan_builder*       b,
    const s6k_preset*       preset,
    const s6k_ntc_plan_res* ntc_res,
    uint32_t                size,
    uint32_t                out_w,
    int32_t                 org_x,
    int32_t                 org_y,
    int                     use_quads,
    uint32_t                seed,
    float                   detail_strength,
    int                     pbr2tex_only,
    uint32_t*               out_state_id,
    int32_t*                out_src_off_x,
    int32_t*                out_src_off_y
) {
    const s6k_ntcb_section* ntcb = &preset->ntcb;
    const s6k_ncap_section* fine = (ntcb->has_fine_nca && preset->has_ncap) ? &preset->ncap : NULL;
    /* Exact v6.7 sampler rules:
     *   - NTC decode: CLAMP iff border_clamp, else WRAP
     *   - Blueprint local init & fine NCA: CLAMP iff use_quads || border_clamp, else WRAP
     */
    s6k_sampler_mode_t smp_grid  = ntcb->border_clamp ? S6K_SAMPLER_CLAMP : S6K_SAMPLER_WRAP;
    s6k_sampler_mode_t smp_local = (use_quads || ntcb->border_clamp) ? S6K_SAMPLER_CLAMP : S6K_SAMPLER_WRAP;
    uint32_t bc_flag = ntcb->border_clamp ? 1u : 0u;
    float    bc_f    = ntcb->border_clamp ? 1.0f : 0.0f;

    int run_fine = (fine != NULL && ntc_res->fine_weights_id != S6K_PLAN_INVALID_RES_ID && detail_strength > 0.0f);

    if (!run_fine) {
        uint32_t st_out = S6K_PLAN_INVALID_RES_ID;
        s6k_status st = s6k_find_or_add_ntc_state(b, 1, out_w, &st_out);
        if (st != S6K_OK) return st;
        uint32_t wg = s6k_ceil_div_u32(out_w, 8u);
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_NTC_DECODE, smp_grid, wg, wg, 1u, 64u);
        s6k_fill_ntc_uniform(op.u.dispatch.uniform_u32,
            out_w, out_w, size, size,
            ntcb->w0, ntcb->h0, ntcb->w1, ntcb->h1,
            bc_f, 0.0f, 0.0f, 0.0f,
            org_x, org_y, 0, 0);
        s6k_bind_slot(&op, 1u, ntc_res->mlp_id, 0u, 1u, 0u, 1u, 16u);
        s6k_bind_slot(&op, 2u, ntc_res->g0_id, 0u, 1u, 0u, 4u, 0u);
        s6k_bind_slot(&op, 3u, ntc_res->g1_id, 0u, 1u, 0u, 2u, 0u);
        s6k_bind_slot(&op, 5u, st_out, 0u, 1u, 0u, 4u, 0u);
        st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
        *out_state_id  = st_out;
        *out_src_off_x = 0;
        *out_src_off_y = 0;
        return S6K_OK;
    }

    uint32_t dummy_nca = S6K_PLAN_INVALID_RES_ID;
    s6k_status st = s6k_ensure_nca_dummy(b, &dummy_nca);
    if (st != S6K_OK) return st;

    float max_res = (ntcb->max_residual > 0.0f) ? ntcb->max_residual : 0.25f;
    uint32_t steps0 = fine->level_steps[0];
    uint32_t steps1 = (fine->num_levels >= 2u)
        ? (fine->level_steps[1] ? fine->level_steps[1] : 3u)
        : (steps0 ? steps0 : 3u);
    int has_two_octaves = (fine->num_levels >= 2u && steps0 > 0u && size >= 64u);

    uint32_t halo1 = use_quads ? s6k_max_u32(S6K_MODE_Q_HALO_TIER2, steps1 + 6u) : 0u;
    uint32_t span1 = out_w + 2u * halo1;
    int clamp_tile_domain = (use_quads && ntcb->border_clamp && org_x >= 0 && org_y >= 0 &&
        (uint32_t)(org_x + (int32_t)out_w) <= size && (uint32_t)(org_y + (int32_t)out_w) <= size &&
        span1 <= size);
    int32_t ox1 = use_quads
        ? (clamp_tile_domain ? s6k_max_i32(0, s6k_min_i32((int32_t)(size - span1), org_x - (int32_t)halo1)) : (org_x - (int32_t)halo1))
        : 0;
    int32_t oy1 = use_quads
        ? (clamp_tile_domain ? s6k_max_i32(0, s6k_min_i32((int32_t)(size - span1), org_y - (int32_t)halo1)) : (org_y - (int32_t)halo1))
        : 0;

    uint32_t fuse_clamp_bits = (ntcb->border_clamp ? 2u : 0u) | (use_quads ? 4u : 0u);

    uint32_t res_half = S6K_PLAN_INVALID_RES_ID;
    float src_off_x1 = 0.0f;
    float src_off_y1 = 0.0f;
    float src_span_px1 = 0.0f;

    if (has_two_octaves) {
        uint32_t half_full = size >> 1u;
        uint32_t halo0 = use_quads ? (s6k_ceil_div_u32(s6k_ceil_div_u32(halo1, 2u) + steps0 + 4u, 2u) * 2u) : 0u;
        uint32_t span0 = (out_w >> 1u) + 2u * halo0;
        int clamp_half = (clamp_tile_domain && span0 <= half_full);
        int32_t half_org_x = (org_x >= 0) ? (org_x / 2) : ((org_x - 1) / 2);
        int32_t half_org_y = (org_y >= 0) ? (org_y / 2) : ((org_y - 1) / 2);
        int32_t ox0 = use_quads
            ? (clamp_half ? s6k_max_i32(0, s6k_min_i32((int32_t)(half_full - span0), half_org_x - (int32_t)halo0)) : (half_org_x - (int32_t)halo0))
            : 0;
        int32_t oy0 = use_quads
            ? (clamp_half ? s6k_max_i32(0, s6k_min_i32((int32_t)(half_full - span0), half_org_y - (int32_t)halo0)) : (half_org_y - (int32_t)halo0))
            : 0;
        if (use_quads) {
            src_off_x1   = (float)(ox1 - 2 * ox0);
            src_off_y1   = (float)(oy1 - 2 * oy0);
            src_span_px1 = (float)(2u * span0);
        }

        uint32_t base_half = 0u, pa0 = 0u, pb0 = 0u;
        st = s6k_find_or_add_ntc_state(b, 0, span0, &base_half);
        if (st != S6K_OK) return st;
        st = s6k_find_or_add_nca_state_pair(b, span0, &pa0, &pb0);
        if (st != S6K_OK) return st;
        if (span0 != span1) {
            /* Kit 2 Sec 8B: reuse opposite ping-pong texture (disjoint from base_half & nca_half) */
            res_half = ((steps0 & 1u) != 0u) ? pa0 : pb0;
        } else {
            /* Trap R-1 fallback: span0 == span1 shares ping-pong pool with full-scale octave */
            st = s6k_find_or_add_ntc_state(b, 1, span0, &res_half);
            if (st != S6K_OK) return st;
        }

        uint32_t wg0 = s6k_ceil_div_u32(span0, 8u);

        /* 1. cs_ntc_decode at W/2 */
        {
            s6k_plan_op_t op;
            s6k_init_dispatch_op(&op, S6K_KERNEL_NTC_DECODE, smp_grid, wg0, wg0, 1u, 64u);
            s6k_fill_ntc_uniform(op.u.dispatch.uniform_u32,
                span0, span0, half_full, half_full,
                ntcb->w0, ntcb->h0, ntcb->w1, ntcb->h1,
                bc_f, 0.0f, 0.0f, 0.0f,
                ox0, oy0, 0, 0);
            s6k_bind_slot(&op, 1u, ntc_res->mlp_id, 0u, 1u, 0u, 1u, 16u);
            s6k_bind_slot(&op, 2u, ntc_res->g0_id, 0u, 1u, 0u, 4u, 0u);
            s6k_bind_slot(&op, 3u, ntc_res->g1_id, 0u, 1u, 0u, 2u, 0u);
            s6k_bind_slot(&op, 5u, base_half, 0u, 1u, 0u, 4u, 0u);
            st = s6k_pb_add_op(b, &op);
            if (st != S6K_OK) return st;
        }
        /* 2. cs_ntc_init_fine octave 0 */
        {
            s6k_plan_op_t op;
            s6k_init_dispatch_op(&op, S6K_KERNEL_NTC_INIT_FINE, smp_local, wg0, wg0, 1u, 64u);
            s6k_fill_ntc_uniform(op.u.dispatch.uniform_u32,
                span0, span0, 0u, seed,
                0u, bc_flag, half_full, half_full,
                1.0f, 0.0f, 0.0f, 0.0f,
                ox0, oy0, 0, 0);
            s6k_bind_slot(&op, 1u, ntc_res->fine_weights_id, 0u, 1u, 0u, 1u, 16u);
            s6k_bind_slot(&op, 2u, base_half, 0u, 1u, 0u, 4u, 0u);
            s6k_bind_slot(&op, 3u, dummy_nca, 0u, 1u, 0u, 4u, 0u);
            s6k_bind_slot(&op, 5u, pa0, 0u, 1u, 0u, 4u, 0u);
            st = s6k_pb_add_op(b, &op);
            if (st != S6K_OK) return st;
        }
        /* 3. cs_nca_step steps0 */
        uint32_t nca_half = 0u;
        st = s6k_emit_nca_steps_only(b, fine, ntc_res->fine_weights_id, pa0, pb0, span0, 0u, steps0, seed, smp_local, &nca_half);
        if (st != S6K_OK) return st;
        /* 4. cs_ntc_fuse_residual (r=1, outResOnly=1) */
        {
            s6k_plan_op_t op;
            s6k_init_dispatch_op(&op, S6K_KERNEL_NTC_FUSE_RESIDUAL, S6K_SAMPLER_NONE, wg0, wg0, 1u, 64u);
            s6k_fill_ntc_uniform(op.u.dispatch.uniform_u32,
                span0, span0, 1u, 1u | fuse_clamp_bits,
                half_full, half_full, 0u, 0u,
                detail_strength, max_res, 0.0f, 0.0f,
                0, 0, 0, 0);
            s6k_bind_slot(&op, 1u, ntc_res->pbr_hdr_id, 0u, 1u, 0u, 1u, 16u);
            s6k_bind_slot(&op, 2u, base_half, 0u, 1u, 0u, 4u, 0u);
            s6k_bind_slot(&op, 3u, nca_half, 0u, 1u, 0u, 4u, 0u);
            s6k_bind_slot(&op, 5u, res_half, 0u, 1u, 0u, 4u, 0u);
            st = s6k_pb_add_op(b, &op);
            if (st != S6K_OK) return st;
        }
    }

    uint32_t base_full = 0u, pa1 = 0u, pb1 = 0u, out_full = 0u;
    st = s6k_find_or_add_ntc_state(b, 0, span1, &base_full);
    if (st != S6K_OK) return st;
    st = s6k_find_or_add_nca_state_pair(b, span1, &pa1, &pb1);
    if (st != S6K_OK) return st;
    /* Kit 2 Sec 8B: reuse opposite ping-pong texture as full-scale fuse target */
    out_full = ((steps1 & 1u) != 0u) ? pa1 : pb1;

    uint32_t wg1 = s6k_ceil_div_u32(span1, 8u);
    uint32_t lv1 = has_two_octaves ? 1u : 0u;

    /* 5. cs_ntc_decode at full W */
    {
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_NTC_DECODE, smp_grid, wg1, wg1, 1u, 64u);
        s6k_fill_ntc_uniform(op.u.dispatch.uniform_u32,
            span1, span1, size, size,
            ntcb->w0, ntcb->h0, ntcb->w1, ntcb->h1,
            bc_f, 0.0f, 0.0f, 0.0f,
            ox1, oy1, 0, 0);
        s6k_bind_slot(&op, 1u, ntc_res->mlp_id, 0u, 1u, 0u, 1u, 16u);
        s6k_bind_slot(&op, 2u, ntc_res->g0_id, 0u, 1u, 0u, 4u, 0u);
        s6k_bind_slot(&op, 3u, ntc_res->g1_id, 0u, 1u, 0u, 2u, 0u);
        s6k_bind_slot(&op, 5u, base_full, 0u, 1u, 0u, 4u, 0u);
        st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }
    /* 6. cs_ntc_init_fine octave 1 */
    {
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_NTC_INIT_FINE, smp_local, wg1, wg1, 1u, 64u);
        s6k_fill_ntc_uniform(op.u.dispatch.uniform_u32,
            span1, span1, lv1, seed,
            has_two_octaves ? 1u : 0u, bc_flag, size, size,
            1.0f, src_off_x1, src_off_y1, src_span_px1,
            ox1, oy1, 0, 0);
        s6k_bind_slot(&op, 1u, ntc_res->fine_weights_id, 0u, 1u, 0u, 1u, 16u);
        s6k_bind_slot(&op, 2u, base_full, 0u, 1u, 0u, 4u, 0u);
        s6k_bind_slot(&op, 3u, has_two_octaves ? res_half : dummy_nca, 0u, 1u, 0u, 4u, 0u);
        s6k_bind_slot(&op, 5u, pa1, 0u, 1u, 0u, 4u, 0u);
        st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }
    /* 7. cs_nca_step steps1 */
    uint32_t nca_full = 0u;
    st = s6k_emit_nca_steps_only(b, fine, ntc_res->fine_weights_id, pa1, pb1, span1, lv1, steps1, seed, smp_local, &nca_full);
    if (st != S6K_OK) return st;
    /* 8. cs_ntc_fuse_residual (r=2 if 2 octaves else 1; bit3 = FUSE_FLAG_PBR2TEX_ONLY when terminal pbr-2tex only) */
    {
        uint32_t full_fuse_flags = fuse_clamp_bits | (pbr2tex_only ? 8u : 0u);
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_NTC_FUSE_RESIDUAL, S6K_SAMPLER_NONE, wg1, wg1, 1u, 64u);
        s6k_fill_ntc_uniform(op.u.dispatch.uniform_u32,
            span1, span1, has_two_octaves ? 2u : 1u, full_fuse_flags,
            size, size, 0u, 0u,
            detail_strength, max_res, 0.0f, 0.0f,
            0, 0, 0, 0);
        s6k_bind_slot(&op, 1u, ntc_res->pbr_hdr_id, 0u, 1u, 0u, 1u, 16u);
        s6k_bind_slot(&op, 2u, base_full, 0u, 1u, 0u, 4u, 0u);
        s6k_bind_slot(&op, 3u, nca_full, 0u, 1u, 0u, 4u, 0u);
        s6k_bind_slot(&op, 5u, out_full, 0u, 1u, 0u, 4u, 0u);
        st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }

    *out_state_id  = out_full;
    *out_src_off_x = use_quads ? (org_x - ox1) : 0;
    *out_src_off_y = use_quads ? (org_y - oy1) : 0;
    return S6K_OK;
}

static s6k_status s6k_emit_mip_joint_chain(
    s6k_plan_builder* b,
    uint32_t          tex0_id,
    uint32_t          tex1_id,
    uint32_t          layer0,
    uint32_t          layer1,
    uint32_t          start_w,
    uint32_t          start_mip,
    uint32_t          mips_to_gen,
    float             normal_range,
    uint8_t           linear_albedo_mips
) {
    float m0 = (normal_range < 0.9999f) ? normal_range : 0.0f;
    float m1 = linear_albedo_mips ? 1.0f : 0.0f;
    for (uint32_t k = 0u; k < mips_to_gen; ++k) {
        uint32_t m = start_mip + k;
        uint32_t src_w = s6k_max_u32(1u, start_w >> k);
        uint32_t dst_w = s6k_max_u32(1u, src_w >> 1u);
        uint32_t wg = s6k_ceil_div_u32(dst_w, 8u);
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_MIP_JOINT, S6K_SAMPLER_NONE, wg, wg, 1u, 32u);
        s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, dst_w, dst_w, src_w, src_w, m0, m1, 0.0f, 0.0f);
        s6k_bind_slot(&op, 1u, tex0_id, m, 1u, layer0, 1u, 0u);
        s6k_bind_slot(&op, 2u, tex1_id, m, 1u, layer1, 1u, 0u);
        s6k_bind_slot(&op, 3u, tex0_id, m + 1u, 1u, layer0, 1u, 0u);
        s6k_bind_slot(&op, 4u, tex1_id, m + 1u, 1u, layer1, 1u, 0u);
        s6k_status st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }
    return S6K_OK;
}

static s6k_status s6k_emit_alpha_ref_mip0(
    s6k_plan_builder* b,
    uint32_t          ext_tex_id,
    uint32_t          w,
    uint32_t          h,
    uint32_t          alpha_slot,
    float             alpha_cutoff
) {
    uint32_t hist_id = 0u, scale_id = 0u;
    s6k_status st = s6k_ensure_alpha_bufs(b, &hist_id, &scale_id);
    if (st != S6K_OK) return st;
    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, S6K_KERNEL_ALPHA_HIST, S6K_SAMPLER_NONE,
        s6k_ceil_div_u32(w, 8u), s6k_ceil_div_u32(h, 8u), 1u, 32u);
    s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, w, h, alpha_slot & 3u, 1u, alpha_cutoff, 0.0f, 0.0f, 0.0f);
    s6k_bind_slot(&op, 7u, ext_tex_id, 0u, 1u, 0u, 1u, 0u);
    s6k_bind_slot(&op, 9u, hist_id, 0u, 1u, 0u, 1u, 4u);
    return s6k_pb_add_op(b, &op);
}

static s6k_status s6k_emit_alpha_castano_mip(
    s6k_plan_builder* b,
    uint32_t          ext_box_id,
    uint32_t          ext_scaled_id,
    uint32_t          ext_box_layer,
    uint32_t          ext_scaled_layer,
    uint32_t          mip,
    uint32_t          w,
    uint32_t          h,
    uint32_t          alpha_slot,
    float             alpha_cutoff,
    float             scale_min,
    float             scale_max,
    float             fallback_c0
) {
    uint32_t hist_id = 0u, scale_id = 0u;
    s6k_status st = s6k_ensure_alpha_bufs(b, &hist_id, &scale_id);
    if (st != S6K_OK) return st;

    /* Two-range partial clear: clears bins[0..255] (0..1024 B) and Bayer sub-hist (1056..263200 B)
     * while strictly preserving bins[256..257] global mip-0 reference counters (1024..1032 B)! */
    st = s6k_emit_clear_buf(b, hist_id, 0u, 1024u);
    if (st != S6K_OK) return st;
    st = s6k_emit_clear_buf(b, hist_id, S6K_ALPHA_HIST_SUB_OFFSET, S6K_ALPHA_HIST_SUB_BYTES);
    if (st != S6K_OK) return st;

    uint32_t wgx = s6k_ceil_div_u32(w, 8u);
    uint32_t wgy = s6k_ceil_div_u32(h, 8u);

    /* 1. cs_alpha_hist (mip histogram) */
    {
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_ALPHA_HIST, S6K_SAMPLER_NONE, wgx, wgy, 1u, 32u);
        s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, w, h, alpha_slot & 3u, 0u, alpha_cutoff, 0.0f, 0.0f, 0.0f);
        s6k_bind_slot(&op, 7u, ext_box_id, mip, 1u, ext_box_layer, 1u, 0u);
        s6k_bind_slot(&op, 9u, hist_id, 0u, 1u, 0u, 1u, 4u);
        st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }
    /* 2. cs_alpha_solve */
    {
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_ALPHA_SOLVE, S6K_SAMPLER_NONE, 1u, 1u, 1u, 32u);
        s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, w * h, 0u, 0u, 0u, alpha_cutoff, scale_min, scale_max, fallback_c0);
        s6k_bind_slot(&op, 9u, hist_id, 0u, 1u, 0u, 1u, 4u);
        s6k_bind_slot(&op, 10u, scale_id, 0u, 1u, 0u, 1u, 16u);
        st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }
    /* 3. cs_alpha_apply */
    {
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_ALPHA_APPLY, S6K_SAMPLER_NONE, wgx, wgy, 1u, 32u);
        s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, w, h, alpha_slot & 3u, 0u, alpha_cutoff, 0.0f, 0.0f, 0.0f);
        s6k_bind_slot(&op, 7u, ext_box_id, mip, 1u, ext_box_layer, 1u, 0u);
        s6k_bind_slot(&op, 8u, ext_scaled_id, mip, 1u, ext_scaled_layer, 1u, 0u);
        s6k_bind_slot(&op, 10u, scale_id, 0u, 1u, 0u, 1u, 16u);
        st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }
    return S6K_OK;
}

static s6k_status s6k_emit_mip_joint_ext_chain(
    s6k_plan_builder* b,
    uint32_t          tex0_id,
    uint32_t          tex1_id,
    uint32_t          ext_box_id,
    uint32_t          ext_scaled_id,
    uint32_t          layer0,
    uint32_t          layer1,
    uint32_t          ext_box_layer,
    uint32_t          ext_scaled_layer,
    uint32_t          start_w,
    uint32_t          start_mip,
    uint32_t          mips_to_gen,
    int32_t           alpha_slot,
    float             alpha_cutoff,
    float             scale_min,
    float             scale_max,
    float             fallback_c0,
    float             normal_range,
    uint8_t           linear_albedo_mips
) {
    int has_alpha = (alpha_slot >= 0 && alpha_slot < 4);
    float nr_param = (normal_range < 0.9999f) ? normal_range : 0.0f;
    float mip_flags = linear_albedo_mips ? 1.0f : 0.0f;
    for (uint32_t k = 0u; k < mips_to_gen; ++k) {
        uint32_t m = start_mip + k;
        uint32_t src_w = s6k_max_u32(1u, start_w >> k);
        uint32_t dst_w = s6k_max_u32(1u, src_w >> 1u);
        uint32_t wg = s6k_ceil_div_u32(dst_w, 8u);
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_MIP_JOINT_EXT, S6K_SAMPLER_NONE, wg, wg, 1u, 32u);
        s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, dst_w, dst_w, src_w, src_w,
            (float)alpha_slot, alpha_cutoff, nr_param, mip_flags);
        s6k_bind_slot(&op, 1u, tex0_id, m, 1u, layer0, 1u, 0u);
        s6k_bind_slot(&op, 2u, tex1_id, m, 1u, layer1, 1u, 0u);
        s6k_bind_slot(&op, 3u, tex0_id, m + 1u, 1u, layer0, 1u, 0u);
        s6k_bind_slot(&op, 4u, tex1_id, m + 1u, 1u, layer1, 1u, 0u);
        s6k_bind_slot(&op, 7u, ext_box_id, m, 1u, ext_box_layer, 1u, 0u);
        s6k_bind_slot(&op, 8u, ext_box_id, m + 1u, 1u, ext_box_layer, 1u, 0u);
        s6k_status st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;

        if (has_alpha && ext_scaled_id != S6K_PLAN_INVALID_RES_ID) {
            st = s6k_emit_alpha_castano_mip(b, ext_box_id, ext_scaled_id, ext_box_layer, ext_scaled_layer,
                m + 1u, dst_w, dst_w,
                (uint32_t)alpha_slot, alpha_cutoff, scale_min, scale_max, fallback_c0);
            if (st != S6K_OK) return st;
        }
    }
    return S6K_OK;
}

static s6k_status s6k_emit_pt_mip_chain(
    s6k_plan_builder* b,
    uint32_t          tex_id,
    uint32_t          start_w,
    uint32_t          start_h,
    uint32_t          mip_count,
    uint32_t          layer,
    int               is_srgb
) {
    if (mip_count <= 1u) return S6K_OK;
    for (uint32_t m = 0u; m < mip_count - 1u; ++m) {
        uint32_t mw_src = s6k_max_u32(1u, start_w >> m);
        uint32_t mh_src = s6k_max_u32(1u, start_h >> m);
        uint32_t mw_dst = s6k_max_u32(1u, mw_src >> 1u);
        uint32_t mh_dst = s6k_max_u32(1u, mh_src >> 1u);
        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, S6K_KERNEL_PT_MIP, S6K_SAMPLER_NONE,
            s6k_ceil_div_u32(mw_dst, 8u), s6k_ceil_div_u32(mh_dst, 8u), 1u, 32u);
        op.u.dispatch.uniform_u32[0] = mw_dst;
        op.u.dispatch.uniform_u32[1] = mh_dst;
        op.u.dispatch.uniform_u32[2] = mw_src;
        op.u.dispatch.uniform_u32[3] = mh_src;
        op.u.dispatch.uniform_u32[4] = is_srgb ? 1u : 0u;
        s6k_bind_slot(&op, 1u, tex_id, m, 1u, layer, 1u, 0u);
        s6k_bind_slot(&op, 2u, tex_id, m + 1u, 1u, layer, 1u, 0u);
        s6k_status st = s6k_pb_add_op(b, &op);
        if (st != S6K_OK) return st;
    }
    return S6K_OK;
}

typedef struct s6k_bcn_upload_opts {
    uint32_t         src0_id;
    uint32_t         src0_mip;
    uint32_t         src0_layer;
    uint32_t         src1_id;
    uint32_t         src1_mip;
    uint32_t         src1_layer;
    uint32_t         dst0_id;
    uint32_t         dst0_mip;
    uint32_t         dst0_layer;
    s6k_tex_format_t dst0_fmt;
    uint32_t         dst1_id;
    uint32_t         dst1_mip;
    uint32_t         dst1_layer;
    s6k_tex_format_t dst1_fmt;
    uint32_t         src_w;
    uint32_t         src_h;
    uint32_t         dst_x;
    uint32_t         dst_y;
    int              bc5_normals;
    int              enable_mode5;
    int              uniform_weights;
    int              tex0_mode5_alpha;
    int              tex0_color_alpha;
    int              aniso_sign_align;
    int              aniso_sign_align_tex0;
    int              normal_weighted;
    int              detail_hybrid;
    int              detail_compact;
    int              detail_alpha_ao;
} s6k_bcn_upload_opts;

static s6k_status s6k_emit_bcn_upload(s6k_plan_builder* b, const s6k_bcn_upload_opts* o) {
    int write0 = (o->dst0_id != S6K_PLAN_INVALID_RES_ID);
    int write1 = (o->dst1_id != S6K_PLAN_INVALID_RES_ID);
    if (!write0 && !write1) return S6K_OK;

    uint32_t d_rgba = S6K_PLAN_INVALID_RES_ID;
    uint32_t stage0 = S6K_PLAN_INVALID_RES_ID;
    uint32_t stage1 = S6K_PLAN_INVALID_RES_ID;
    s6k_status st = s6k_ensure_dummy_rgba8(b, &d_rgba);
    if (st != S6K_OK) return st;
    st = s6k_ensure_stage_bufs(b, &stage0, &stage1);
    if (st != S6K_OK) return st;

    uint32_t phys_w = s6k_max_u32(4u, o->src_w);
    uint32_t phys_h = s6k_max_u32(4u, o->src_h);
    uint32_t bx = phys_w >> 2u;
    uint32_t by = phys_h >> 2u;

    int use_normal_weighted = (o->normal_weighted && !o->bc5_normals && !o->uniform_weights && !o->aniso_sign_align);
    uint32_t flags = (o->enable_mode5 ? 1u : 0u)
        | (o->bc5_normals ? 2u : 0u)
        | (write0 ? 0u : 4u)
        | (write1 ? 0u : 8u)
        | (o->uniform_weights ? 16u : 0u)
        | (o->tex0_mode5_alpha ? 32u : 0u)
        | (o->aniso_sign_align ? 64u : 0u)
        | (o->aniso_sign_align_tex0 ? 128u : 0u)
        | (use_normal_weighted ? 256u : 0u)
        | (o->detail_hybrid ? 512u : 0u)
        | (o->detail_compact ? 1024u : 0u)
        | ((o->detail_compact && o->detail_alpha_ao) ? 2048u : 0u)
        | (o->tex0_color_alpha ? 4096u : 0u);

    int use_astc = ((write0 && s6k_fmt_is_astc(o->dst0_fmt)) || (write1 && s6k_fmt_is_astc(o->dst1_fmt)));
    int use_ext = (!use_astc && !o->detail_hybrid && !o->detail_compact &&
        (o->tex0_mode5_alpha || o->tex0_color_alpha || o->aniso_sign_align || o->aniso_sign_align_tex0));
    s6k_kernel_id_t kid = use_astc ? S6K_KERNEL_ENCODE_ASTC_PAIR
        : (use_ext ? S6K_KERNEL_ENCODE_BCN_EXT : S6K_KERNEL_ENCODE_BCN_PAIR);

    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, kid, S6K_SAMPLER_NONE,
        s6k_ceil_div_u32(bx, 8u), s6k_ceil_div_u32(by, 8u), 1u, 32u);
    /* u[2] = rowStrideVec4 is 0 in Stage A; Stage B patches physical stride */
    s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, o->src_w, o->src_h, 0u, flags, 0.0f, 0.0f, 0.0f, 0.0f);
    op.u.dispatch.stride_word_index = 2;
    op.u.dispatch.stage_fmt0        = write0 ? o->dst0_fmt : S6K_TEX_FMT_NONE;
    op.u.dispatch.stage_fmt1        = write1 ? o->dst1_fmt : S6K_TEX_FMT_NONE;
    op.u.dispatch.stage_logical_w   = o->src_w;
    op.u.dispatch.stage_logical_h   = o->src_h;

    uint32_t s0 = (o->src0_id != S6K_PLAN_INVALID_RES_ID) ? o->src0_id : d_rgba;
    uint32_t s1 = (o->src1_id != S6K_PLAN_INVALID_RES_ID) ? o->src1_id : d_rgba;
    s6k_bind_slot(&op, 1u, s0, (s0 == d_rgba) ? 0u : o->src0_mip, 1u, (s0 == d_rgba) ? 0u : o->src0_layer, 1u, 0u);
    s6k_bind_slot(&op, 2u, s1, (s1 == d_rgba) ? 0u : o->src1_mip, 1u, (s1 == d_rgba) ? 0u : o->src1_layer, 1u, 0u);
    s6k_bind_slot(&op, 5u, stage0, 0u, 1u, 0u, 1u, 16u);
    s6k_bind_slot(&op, 6u, stage1, 0u, 1u, 0u, 1u, 16u);

    st = s6k_pb_add_op(b, &op);
    if (st != S6K_OK) return st;

    if (write0) {
        st = s6k_emit_copy_b2t(b, stage0, o->dst0_id, o->dst0_mip, o->dst0_layer,
            o->dst_x, o->dst_y, o->src_w, o->src_h, o->dst0_fmt);
        if (st != S6K_OK) return st;
    }
    if (write1) {
        st = s6k_emit_copy_b2t(b, stage1, o->dst1_id, o->dst1_mip, o->dst1_layer,
            o->dst_x, o->dst_y, o->src_w, o->src_h, o->dst1_fmt);
        if (st != S6K_OK) return st;
    }
    return S6K_OK;
}

static s6k_status s6k_emit_detail_normal_uncomp(
    s6k_plan_builder* b,
    uint32_t          src1_id,
    uint32_t          src1_mip,
    uint32_t          dst_id,
    uint32_t          dst_mip,
    uint32_t          dst_layer,
    uint32_t          dst_x,
    uint32_t          dst_y,
    uint32_t          src_w,
    uint32_t          src_h,
    s6k_tex_format_t  fmt_norm
) {
    uint32_t stage0 = S6K_PLAN_INVALID_RES_ID;
    s6k_status st = s6k_ensure_stage_bufs(b, &stage0, NULL);
    if (st != S6K_OK) return st;

    uint32_t mode = (fmt_norm == S6K_TEX_FMT_RG16_UNORM) ? 1u
        : ((fmt_norm == S6K_TEX_FMT_RGBA16_FLOAT) ? 2u : 0u);
    uint32_t wg_x = (mode == 0u) ? s6k_ceil_div_u32((src_w + 1u) >> 1u, 8u) : s6k_ceil_div_u32(src_w, 8u);
    uint32_t wg_y = s6k_ceil_div_u32(src_h, 8u);

    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, S6K_KERNEL_DETAIL_PACK_NORMAL_BUF, S6K_SAMPLER_NONE, wg_x, wg_y, 1u, 32u);
    s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, src_w, src_h, 0u, mode, 0.0f, 0.0f, 0.0f, 0.0f);
    op.u.dispatch.stride_word_index = 2;
    op.u.dispatch.stage_fmt0        = fmt_norm;
    op.u.dispatch.stage_logical_w   = src_w;
    op.u.dispatch.stage_logical_h   = src_h;
    s6k_bind_slot(&op, 1u, src1_id, src1_mip, 1u, 0u, 1u, 0u);
    s6k_bind_slot(&op, 2u, stage0, 0u, 1u, 0u, 1u, 4u);
    st = s6k_pb_add_op(b, &op);
    if (st != S6K_OK) return st;

    return s6k_emit_copy_b2t(b, stage0, dst_id, dst_mip, dst_layer, dst_x, dst_y, src_w, src_h, fmt_norm);
}

static s6k_status s6k_emit_detail_normal16_state(
    s6k_plan_builder* b,
    uint32_t          weights_id,
    uint32_t          state_id,
    uint32_t          dst_id,
    uint32_t          dst_layer,
    uint32_t          dst_x,
    uint32_t          dst_y,
    uint32_t          out_w,
    int32_t           src_off_x,
    int32_t           src_off_y,
    s6k_tex_format_t  fmt_norm,
    float             normal_range
) {
    uint32_t stage0 = S6K_PLAN_INVALID_RES_ID;
    s6k_status st = s6k_ensure_stage_bufs(b, &stage0, NULL);
    if (st != S6K_OK) return st;

    uint32_t mode = (fmt_norm == S6K_TEX_FMT_RG16_UNORM) ? 1u : 2u;
    float nr = (normal_range < 0.9999f) ? normal_range : 0.0f;
    uint32_t wg = s6k_ceil_div_u32(out_w, 8u);

    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, S6K_KERNEL_DETAIL_PACK_NORMAL16_STATE, S6K_SAMPLER_NONE, wg, wg, 1u, 32u);
    s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, out_w, out_w, 0u, mode, nr, (float)src_off_x, (float)src_off_y, 0.0f);
    op.u.dispatch.stride_word_index = 2;
    op.u.dispatch.stage_fmt0        = fmt_norm;
    op.u.dispatch.stage_logical_w   = out_w;
    op.u.dispatch.stage_logical_h   = out_w;
    s6k_bind_slot(&op, 1u, weights_id, 0u, 1u, 0u, 1u, 16u);
    s6k_bind_slot(&op, 2u, state_id, 0u, 1u, 0u, 4u, 0u);
    s6k_bind_slot(&op, 3u, stage0, 0u, 1u, 0u, 1u, 4u);
    st = s6k_pb_add_op(b, &op);
    if (st != S6K_OK) return st;

    return s6k_emit_copy_b2t(b, stage0, dst_id, 0u, dst_layer, dst_x, dst_y, out_w, out_w, fmt_norm);
}

static s6k_status s6k_emit_detail_scalar_uncomp(
    s6k_plan_builder* b,
    uint32_t          src0_id,
    uint32_t          src1_id,
    uint32_t          src_mip,
    uint32_t          dst_id,
    uint32_t          dst_mip,
    uint32_t          dst_layer,
    uint32_t          dst_x,
    uint32_t          dst_y,
    uint32_t          src_w,
    uint32_t          src_h,
    uint32_t          mode
) {
    uint32_t stage1 = S6K_PLAN_INVALID_RES_ID;
    s6k_status st = s6k_ensure_stage_bufs(b, NULL, &stage1);
    if (st != S6K_OK) return st;

    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, S6K_KERNEL_DETAIL_PACK_SCALAR_BUF, S6K_SAMPLER_NONE,
        s6k_ceil_div_u32(src_w, 8u), s6k_ceil_div_u32(src_h, 8u), 1u, 32u);
    s6k_fill_bcn_uniform(op.u.dispatch.uniform_u32, src_w, src_h, 0u, mode, 0.0f, 0.0f, 0.0f, 0.0f);
    op.u.dispatch.stride_word_index = 2;
    op.u.dispatch.stage_fmt1        = S6K_TEX_FMT_RGBA8_UNORM;
    op.u.dispatch.stage_logical_w   = src_w;
    op.u.dispatch.stage_logical_h   = src_h;
    s6k_bind_slot(&op, 1u, src0_id, src_mip, 1u, 0u, 1u, 0u);
    s6k_bind_slot(&op, 2u, src1_id, src_mip, 1u, 0u, 1u, 0u);
    s6k_bind_slot(&op, 3u, stage1, 0u, 1u, 0u, 1u, 4u);
    st = s6k_pb_add_op(b, &op);
    if (st != S6K_OK) return st;

    return s6k_emit_copy_b2t(b, stage1, dst_id, dst_mip, dst_layer, dst_x, dst_y, src_w, src_h, S6K_TEX_FMT_RGBA8_UNORM);
}

static s6k_status s6k_emit_pack_gltf_pbr(
    s6k_plan_builder*        b,
    uint32_t                 src_alb_id,
    uint32_t                 src_nrm_id,
    uint32_t                 src_aux_id,
    uint32_t                 src_mip,
    uint32_t                 out0_id,
    uint32_t                 out0_mip,
    uint32_t                 out0_layer,
    uint32_t                 out1_id,
    uint32_t                 out1_mip,
    uint32_t                 out1_layer,
    uint32_t                 out2_id,
    uint32_t                 out2_mip,
    uint32_t                 out2_layer,
    uint32_t                 dst_w,
    uint32_t                 dst_h,
    const s6k_channel_slots* slots,
    uint32_t                 pack_mode,
    float                    fallback_metallic,
    float                    fallback_thickness,
    float                    normal_range,
    int32_t                  dst_off_x,
    int32_t                  dst_off_y
) {
    uint32_t d_rgba = S6K_PLAN_INVALID_RES_ID;
    s6k_status st = s6k_ensure_dummy_rgba8(b, &d_rgba);
    if (st != S6K_OK) return st;

    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, S6K_KERNEL_PACK_GLTF_PBR, S6K_SAMPLER_NONE,
        s6k_ceil_div_u32(dst_w, 8u), s6k_ceil_div_u32(dst_h, 8u), 1u, 64u);

    uint32_t pk = (uint32_t)((slots->metallic_slot + 1) & 0xF)
        | ((uint32_t)((slots->thickness_slot + 1) & 0xF) << 4u)
        | ((uint32_t)((slots->opacity_slot + 1) & 0xF) << 8u)
        | ((uint32_t)((slots->aniso_slot + 1) & 0xF) << 12u);
    uint32_t f3 = 1u | (((uint32_t)(slots->channel_mask & 0x3Fu)) << 1u);
    float nr_param = (normal_range < 0.9999f) ? normal_range : 0.0f;

    uint32_t* u = op.u.dispatch.uniform_u32;
    u[0]  = dst_w;
    u[1]  = dst_h;
    u[2]  = 0u;
    u[3]  = 0u;
    u[4]  = pk;
    u[5]  = pack_mode;
    u[6]  = 0u;
    u[7]  = f3;
    u[8]  = s6k_f32_to_u32(fallback_metallic);
    u[9]  = s6k_f32_to_u32(fallback_thickness);
    u[10] = s6k_f32_to_u32(nr_param);
    u[11] = 0u;
    u[12] = 0u;
    u[13] = 0u;
    u[14] = s6k_i32_to_u32(dst_off_x);
    u[15] = s6k_i32_to_u32(dst_off_y);

    uint32_t aux_bind = (src_aux_id != S6K_PLAN_INVALID_RES_ID) ? src_aux_id : d_rgba;
    uint32_t aux_mip  = (aux_bind == d_rgba) ? 0u : src_mip;
    s6k_bind_slot(&op, 5u,  out0_id, out0_mip, 1u, out0_layer, 1u, 0u);
    s6k_bind_slot(&op, 6u,  out1_id, out1_mip, 1u, out1_layer, 1u, 0u);
    s6k_bind_slot(&op, 7u,  src_alb_id, src_mip, 1u, 0u, 1u, 0u);
    s6k_bind_slot(&op, 8u,  src_nrm_id, src_mip, 1u, 0u, 1u, 0u);
    s6k_bind_slot(&op, 9u,  aux_bind, aux_mip, 1u, 0u, 1u, 0u);
    s6k_bind_slot(&op, 10u, out2_id, out2_mip, 1u, out2_layer, 1u, 0u);
    return s6k_pb_add_op(b, &op);
}

/* =========================================================================
 * Profile Format Resolution
 * ========================================================================= */
typedef struct s6k_resolved_profile_fmt {
    s6k_compression_mode_t resolved_comp;
    int                    is_compressed;
    int                    is_bc;
    int                    is_astc;
    int                    bc5_normals;
    s6k_tex_format_t       fmt0;
    s6k_tex_format_t       fmt1;
} s6k_resolved_profile_fmt;

static s6k_status s6k_resolve_profile_formats(
    s6k_output_profile_t      profile,
    s6k_compression_mode_t    comp,
    s6k_normal_precision_t    norm_prec,
    uint8_t                   bc5_normal_req,
    uint8_t                   supports_bc,
    uint8_t                   supports_astc,
    uint8_t                   supports_unorm16,
    s6k_resolved_profile_fmt* out
) {
    memset(out, 0, sizeof(*out));
    s6k_compression_mode_t eff = comp;
    if (eff == S6K_COMPRESS_AUTO) {
        if (supports_bc)        eff = S6K_COMPRESS_BC;
        else if (supports_astc) eff = S6K_COMPRESS_ASTC;
        else                    eff = S6K_COMPRESS_UNCOMPRESSED;
    }
    out->resolved_comp = eff;
    out->is_bc         = (eff == S6K_COMPRESS_BC);
    out->is_astc       = (eff == S6K_COMPRESS_ASTC);
    out->is_compressed = (out->is_bc || out->is_astc);

    if (profile == S6K_OUTPUT_DETAIL_HYBRID) {
        if (out->is_bc) {
            out->fmt0        = S6K_TEX_FMT_BC5_RG_UNORM;
            out->fmt1        = S6K_TEX_FMT_BC7_RGBA_UNORM;
            out->bc5_normals = 1;
        } else if (out->is_astc) {
            out->fmt0 = S6K_TEX_FMT_ASTC_4X4_UNORM;
            out->fmt1 = S6K_TEX_FMT_ASTC_4X4_UNORM;
        } else {
            out->fmt0 = (norm_prec == S6K_NORMAL_PREC_16BIT)
                ? (supports_unorm16 ? S6K_TEX_FMT_RG16_UNORM : S6K_TEX_FMT_RGBA16_FLOAT)
                : S6K_TEX_FMT_RG8_UNORM;
            out->fmt1 = S6K_TEX_FMT_RGBA8_UNORM;
        }
    } else if (profile == S6K_OUTPUT_DETAIL_COMPACT_1TEX) {
        out->fmt1 = S6K_TEX_FMT_NONE;
        if (out->is_bc)        out->fmt0 = S6K_TEX_FMT_BC7_RGBA_UNORM;
        else if (out->is_astc) out->fmt0 = S6K_TEX_FMT_ASTC_4X4_UNORM;
        else                   out->fmt0 = S6K_TEX_FMT_RGBA8_UNORM;
    } else {
        if (out->is_bc) {
            out->fmt0        = S6K_TEX_FMT_BC7_RGBA_UNORM;
            out->fmt1        = bc5_normal_req ? S6K_TEX_FMT_BC5_RG_UNORM : S6K_TEX_FMT_BC7_RGBA_UNORM;
            out->bc5_normals = bc5_normal_req ? 1 : 0;
        } else if (out->is_astc) {
            out->fmt0 = S6K_TEX_FMT_ASTC_4X4_UNORM;
            out->fmt1 = S6K_TEX_FMT_ASTC_4X4_UNORM;
        } else {
            out->fmt0 = S6K_TEX_FMT_RGBA8_UNORM;
            out->fmt1 = S6K_TEX_FMT_RGBA8_UNORM;
        }
    }
    return S6K_OK;
}

static s6k_status s6k_emit_detail_work_mips(
    s6k_plan_builder*               b,
    uint32_t                        work0_id,
    uint32_t                        work1_id,
    uint32_t                        start_mip,
    uint32_t                        count,
    uint32_t                        base_w,
    uint32_t                        global_mip_offset,
    uint32_t                        qx,
    uint32_t                        qy,
    uint32_t                        dst_tex0_id,
    uint32_t                        dst_tex1_id,
    uint32_t                        dst_layer0,
    uint32_t                        dst_layer1,
    uint32_t                        mip_count_normal,
    uint32_t                        mip_count_scalar,
    s6k_output_profile_t            profile,
    float                           scalar_scale,
    s6k_detail_alpha_t              detail_alpha,
    s6k_normal_precision_t          norm_prec,
    float                           normal_range,
    const s6k_resolved_profile_fmt* fmt,
    uint32_t                        state_tex_id,
    uint32_t                        weights_buf_id,
    int32_t                         state_off_x,
    int32_t                         state_off_y
) {
    int is_hybrid  = (profile == S6K_OUTPUT_DETAIL_HYBRID);
    int is_compact = (profile == S6K_OUTPUT_DETAIL_COMPACT_1TEX);
    uint32_t shift = (is_hybrid && scalar_scale < 0.75f) ? 1u : 0u;

    for (uint32_t k = 0u; k < count; ++k) {
        uint32_t wm = start_mip + k;
        uint32_t global_mip = global_mip_offset + wm;
        uint32_t mw = s6k_max_u32(1u, base_w >> wm);
        s6k_status st = S6K_OK;

        if (is_hybrid) {
            int write_n = (dst_tex0_id != S6K_PLAN_INVALID_RES_ID && global_mip < mip_count_normal);
            int write_s = (dst_tex1_id != S6K_PLAN_INVALID_RES_ID && global_mip >= shift && (global_mip - shift) < mip_count_scalar);
            if (!write_n && !write_s) continue;

            if (fmt->is_compressed) {
                s6k_bcn_upload_opts bo;
                memset(&bo, 0, sizeof(bo));
                bo.src0_id       = work0_id;
                bo.src0_mip      = wm;
                bo.src1_id       = work1_id;
                bo.src1_mip      = wm;
                bo.dst0_id       = write_n ? dst_tex0_id : S6K_PLAN_INVALID_RES_ID;
                bo.dst0_mip      = global_mip;
                bo.dst0_layer    = dst_layer0;
                bo.dst0_fmt      = fmt->fmt0;
                bo.dst1_id       = write_s ? dst_tex1_id : S6K_PLAN_INVALID_RES_ID;
                bo.dst1_mip      = global_mip - shift;
                bo.dst1_layer    = dst_layer1;
                bo.dst1_fmt      = fmt->fmt1;
                bo.src_w         = mw;
                bo.src_h         = mw;
                bo.dst_x         = qx * mw;
                bo.dst_y         = qy * mw;
                bo.detail_hybrid = 1;
                bo.enable_mode5  = 1;
                st = s6k_emit_bcn_upload(b, &bo);
                if (st != S6K_OK) return st;
            } else {
                if (write_n) {
                    if (global_mip == 0u && norm_prec == S6K_NORMAL_PREC_16BIT &&
                        state_tex_id != S6K_PLAN_INVALID_RES_ID && weights_buf_id != S6K_PLAN_INVALID_RES_ID) {
                        st = s6k_emit_detail_normal16_state(b, weights_buf_id, state_tex_id, dst_tex0_id,
                            dst_layer0, qx * mw, qy * mw, mw, state_off_x, state_off_y, fmt->fmt0, normal_range);
                    } else {
                        st = s6k_emit_detail_normal_uncomp(b, work1_id, wm, dst_tex0_id, global_mip,
                            dst_layer0, qx * mw, qy * mw, mw, mw, fmt->fmt0);
                    }
                    if (st != S6K_OK) return st;
                }
                if (write_s) {
                    st = s6k_emit_detail_scalar_uncomp(b, work0_id, work1_id, wm, dst_tex1_id,
                        global_mip - shift, dst_layer1, qx * mw, qy * mw, mw, mw, 0u);
                    if (st != S6K_OK) return st;
                }
            }
        } else if (is_compact) {
            if (dst_tex0_id == S6K_PLAN_INVALID_RES_ID || global_mip >= mip_count_normal) continue;
            if (fmt->is_compressed) {
                s6k_bcn_upload_opts bo;
                memset(&bo, 0, sizeof(bo));
                bo.src0_id         = work0_id;
                bo.src0_mip        = wm;
                bo.src1_id         = work1_id;
                bo.src1_mip        = wm;
                bo.dst0_id         = S6K_PLAN_INVALID_RES_ID;
                bo.dst1_id         = dst_tex0_id;
                bo.dst1_mip        = global_mip;
                bo.dst1_layer      = dst_layer0;
                bo.dst1_fmt        = fmt->fmt0;
                bo.src_w           = mw;
                bo.src_h           = mw;
                bo.dst_x           = qx * mw;
                bo.dst_y           = qy * mw;
                bo.detail_compact  = 1;
                bo.detail_alpha_ao = (detail_alpha == S6K_DETAIL_ALPHA_AO) ? 1 : 0;
                bo.enable_mode5    = 1;
                bo.normal_weighted = 1;
                st = s6k_emit_bcn_upload(b, &bo);
                if (st != S6K_OK) return st;
            } else {
                st = s6k_emit_detail_scalar_uncomp(b, work0_id, work1_id, wm, dst_tex0_id,
                    global_mip, dst_layer0, qx * mw, qy * mw, mw, mw,
                    (detail_alpha == S6K_DETAIL_ALPHA_AO) ? 2u : 1u);
                if (st != S6K_OK) return st;
            }
        }
    }
    return S6K_OK;
}

/* =========================================================================
 * Shared Tiling Policy Resolver (G03 + N01)
 * ========================================================================= */
static s6k_status s6k_resolve_tiling_policy(
    uint32_t        size,
    s6k_bake_mode_t bake_mode,
    uint32_t        tile_size,
    int             is_ntc,
    int*            out_use_quads,
    uint32_t*       out_core_w,
    uint32_t*       out_quad_count
) {
    if (size < 64u || size > 4096u || !s6k_is_pow2_u32(size)) {
        return S6K_ERR_INVALID_ARG;
    }
    if (bake_mode != S6K_BAKE_MODE_AUTO &&
        bake_mode != S6K_BAKE_MODE_TILED &&
        bake_mode != S6K_BAKE_MODE_MONOLITHIC) {
        return S6K_ERR_INVALID_ARG;
    }
    if (tile_size != 0u) {
        if (tile_size < 64u || tile_size > size || !s6k_is_pow2_u32(tile_size) || (size % tile_size) != 0u) {
            return S6K_ERR_INVALID_ARG;
        }
    }

    int use_quads = 0;
    uint32_t core_w = size;
    if (is_ntc) {
        if (bake_mode == S6K_BAKE_MODE_TILED) {
            /* G03 strict explicit mode: NTC TILED supported down to size >= 128 with core_w < size. */
            if (size < 128u || (tile_size != 0u && tile_size >= size)) {
                return S6K_ERR_INVALID_ARG;
            }
            use_quads = 1;
        } else if (bake_mode == S6K_BAKE_MODE_MONOLITHIC) {
            /* Valid non-zero tile_size is accepted and ignored in explicit MONOLITHIC mode. */
            use_quads = 0;
        } else {
            use_quads = (size > S6K_QUAD_CORE) ? 1 : 0;
        }
        if (use_quads) {
            uint32_t tile_cap = tile_size ? tile_size : S6K_QUAD_CORE;
            core_w = s6k_min_u32(tile_cap, size >> 1u);
            if (core_w < 64u || core_w >= size || !s6k_is_pow2_u32(core_w) || (size % core_w) != 0u) {
                return S6K_ERR_INVALID_ARG;
            }
        }
    } else {
        /* NCAP global pyramid caps at 1024x1024; highres tiler only operates on sizes > 1024.
         * G03 strict explicit mode: reject impossible explicit modes instead of silently falling back. */
        if (bake_mode == S6K_BAKE_MODE_MONOLITHIC) {
            if (size > S6K_QUAD_CORE) {
                return S6K_ERR_INVALID_ARG;
            }
            use_quads = 0;
        } else if (bake_mode == S6K_BAKE_MODE_TILED) {
            if (size <= S6K_QUAD_CORE || (tile_size != 0u && tile_size >= size)) {
                return S6K_ERR_INVALID_ARG;
            }
            use_quads = 1;
        } else {
            use_quads = (size > S6K_QUAD_CORE) ? 1 : 0;
        }
        if (use_quads) {
            uint32_t tile_cap = tile_size ? tile_size : S6K_QUAD_CORE;
            if (tile_cap > S6K_QUAD_CORE) return S6K_ERR_INVALID_ARG;
            core_w = s6k_min_u32(tile_cap, size >> 1u);
            if (core_w < 64u || core_w >= size || !s6k_is_pow2_u32(core_w) || (size % core_w) != 0u) {
                return S6K_ERR_INVALID_ARG;
            }
        }
    }

    *out_use_quads  = use_quads;
    *out_core_w     = core_w;
    *out_quad_count = use_quads ? (size / core_w) : 1u;
    return S6K_OK;
}

/* =========================================================================
 * Stage A Builder 1: s6k_plan_bake_material
 * ========================================================================= */
S6K_API s6k_status s6k_plan_bake_material(
    const s6k_preset*             preset,
    const s6k_bake_material_desc* desc,
    const s6k_allocator*          allocator,
    s6k_plan**                    out_plan
) {
    if (!out_plan) return S6K_ERR_INVALID_ARG;
    *out_plan = NULL;
    if (!preset || !desc || desc->struct_size != (uint32_t)sizeof(s6k_bake_material_desc)) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!preset->has_ntcb && !preset->has_ncap) {
        return S6K_ERR_UNSUPPORTED_LEGACY_CORE;
    }

    uint32_t size = desc->size ? desc->size : 1024u;
    if (size < 64u || size > 4096u || !s6k_is_pow2_u32(size)) return S6K_ERR_INVALID_ARG;

    if (!isfinite(desc->normal_range)) return S6K_ERR_INVALID_ARG;
    float normal_range = (desc->normal_range <= 0.0f) ? 1.0f : desc->normal_range;
    if (normal_range < 0.05f) normal_range = 0.05f;
    if (normal_range > 1.0f)  normal_range = 1.0f;

    if (!isfinite(desc->scalar_scale)) return S6K_ERR_INVALID_ARG;
    float scalar_scale = (desc->scalar_scale <= 0.0f) ? 1.0f : desc->scalar_scale;
    if (scalar_scale != 1.0f && scalar_scale != 0.5f) return S6K_ERR_INVALID_ARG;

    float detail_strength = desc->has_detail_strength ? desc->detail_strength : 1.0f;
    if (!isfinite(detail_strength) || detail_strength < 0.0f) return S6K_ERR_INVALID_ARG;

    int is_compact = (desc->output_profile == S6K_OUTPUT_DETAIL_COMPACT_1TEX);
    int is_hybrid  = (desc->output_profile == S6K_OUTPUT_DETAIL_HYBRID);
    int is_detail  = (desc->output_profile != S6K_OUTPUT_PBR_2TEX);

    if (!is_compact) {
        const s6k_external_target* tgts[2] = { &desc->target0, &desc->target1 };
        s6k_status ast = s6k_validate_output_aliases(tgts, 2u);
        if (ast != S6K_OK) return ast;
    }

    int is_ntc = preset->has_ntcb ? 1 : 0;
    int use_quads = 0;
    uint32_t core_w = size;
    uint32_t quad_count = 1u;
    s6k_status tst = s6k_resolve_tiling_policy(size, desc->bake_mode, desc->tile_size, is_ntc,
        &use_quads, &core_w, &quad_count);
    if (tst != S6K_OK) return tst;

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    s6k_resolved_profile_fmt fmt;
    s6k_resolve_profile_formats(desc->output_profile, desc->compression, desc->normal_precision,
        desc->bc5_normal, desc->supports_bc, desc->supports_astc, desc->supports_unorm16, &fmt);

    s6k_plan_builder b;
    s6k_pb_init(&b, &alloc);

    uint32_t mip_count_normal = desc->generate_mips ? (s6k_log2_u32(size) + 1u) : 1u;
    uint32_t scalar_size = (is_hybrid && scalar_scale < 0.75f) ? s6k_max_u32(4u, size >> 1u) : size;
    uint32_t mip_count_scalar = is_hybrid ? (desc->generate_mips ? (s6k_log2_u32(scalar_size) + 1u) : 1u) : 0u;
    uint32_t work_mips_needed = (is_hybrid && scalar_scale < 0.75f)
        ? s6k_max_u32(mip_count_normal, mip_count_scalar + 1u)
        : mip_count_normal;

    uint32_t seed = preset->seed + desc->seed_offset;

    /* Prepare preset GPU buffers/textures */
    s6k_ntc_plan_res ntc_res;
    memset(&ntc_res, 0, sizeof(ntc_res));
    uint32_t nca_weights_id = S6K_PLAN_INVALID_RES_ID;
    uint32_t state_global_id = S6K_PLAN_INVALID_RES_ID;

    if (is_ntc) {
        st = s6k_prepare_ntc_plan_res(&b, preset, &ntc_res);
        if (st != S6K_OK) goto fail;
    } else {
        st = s6k_add_buf_res(&b, S6K_ROLE_NCA_WEIGHTS, (uint64_t)preset->ncap.gpu_weights_count * 4u,
            S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
            S6K_UPLOAD_PRESET_NCA_WEIGHTS, S6K_ACCESS_SRV_COMPUTE, &nca_weights_id);
        if (st != S6K_OK) goto fail;
        st = s6k_emit_nca_global_pyramid(&b, &preset->ncap, nca_weights_id, s6k_min_u32(size, 1024u), seed, &state_global_id);
        if (st != S6K_OK) goto fail;
    }

    uint8_t srgb_out0 = (!is_detail) ? 1u : 0u; /* NEVER sRGB on detail-hybrid or detail-compact! */
    uint32_t out0_usage = S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_COPY_SRC
        | ((!is_detail && !fmt.is_compressed) ? S6K_RES_USAGE_UAV : 0u);
    uint32_t out0_id = S6K_PLAN_INVALID_RES_ID;
    uint32_t out1_id = S6K_PLAN_INVALID_RES_ID;

    st = s6k_add_tex_res(&b, (desc->target0.array_layers > 1u || desc->target0.layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_OUTPUT_TEX0, fmt.fmt0, size, size, 1u, mip_count_normal, out0_usage,
        1u, 1u, srgb_out0, S6K_EXT_SLOT_OUT0, S6K_UPLOAD_NONE, &desc->target0, &out0_id);
    if (st != S6K_OK) goto fail;

    if (!is_compact) {
        st = s6k_add_tex_res(&b, (desc->target1.array_layers > 1u || desc->target1.layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
            S6K_ROLE_OUTPUT_TEX1, fmt.fmt1, is_hybrid ? scalar_size : size, is_hybrid ? scalar_size : size,
            1u, is_hybrid ? mip_count_scalar : mip_count_normal, out0_usage,
            1u, 1u, 0u, S6K_EXT_SLOT_OUT1, S6K_UPLOAD_NONE, &desc->target1, &out1_id);
        if (st != S6K_OK) goto fail;
    }

    uint32_t layer0 = desc->target0.layer;
    uint32_t layer1 = desc->target1.layer;

    if (!is_detail && !fmt.is_compressed) {
        /* Uncompressed pbr-2tex: write directly into out0/out1, then generate mips in-place */
        if (is_ntc) {
            for (uint32_t qy = 0u; qy < quad_count; ++qy) {
                for (uint32_t qx = 0u; qx < quad_count; ++qx) {
                    uint32_t tile_st = 0u;
                    int32_t sox = 0, soy = 0;
                    st = s6k_emit_ntc_tile_state(&b, preset, &ntc_res, size, core_w,
                        (int32_t)(qx * core_w), (int32_t)(qy * core_w), use_quads, seed, detail_strength,
                        1, &tile_st, &sox, &soy);
                    if (st != S6K_OK) goto fail;
                    st = s6k_emit_nca_pack_pbr(&b, 0u, 1u, ntc_res.pbr_hdr_id, tile_st,
                        out0_id, layer0, out1_id, layer1, core_w,
                        sox, soy, (int32_t)(qx * core_w), (int32_t)(qy * core_w), normal_range);
                    if (st != S6K_OK) goto fail;
                }
            }
        } else {
            if (!use_quads) {
                st = s6k_emit_nca_pack_pbr(&b, preset->ncap.hidden_h, preset->ncap.num_levels,
                    nca_weights_id, state_global_id, out0_id, layer0, out1_id, layer1,
                    size, 0, 0, 0, 0, normal_range);
                if (st != S6K_OK) goto fail;
            } else {
                for (uint32_t qy = 0u; qy < quad_count; ++qy) {
                    for (uint32_t qx = 0u; qx < quad_count; ++qx) {
                        st = s6k_emit_nca_highres_tile(&b, &preset->ncap, nca_weights_id, state_global_id,
                            out0_id, layer0, out1_id, layer1, size, core_w, qx, qy,
                            (int32_t)(qx * core_w), (int32_t)(qy * core_w), seed, normal_range, NULL, NULL);
                        if (st != S6K_OK) goto fail;
                    }
                }
            }
        }
        if (desc->generate_mips && mip_count_normal > 1u) {
            st = s6k_emit_mip_joint_chain(&b, out0_id, out1_id, layer0, layer1,
                size, 0u, mip_count_normal - 1u, normal_range, desc->linear_albedo_mips);
            if (st != S6K_OK) goto fail;
        }
    } else {
        /* Compressed OR Detail Profile path: render into RGBA8 work0/work1, mip, encode/pack to outputs */
        uint32_t local_mips = use_quads ? s6k_min_u32(3u, work_mips_needed) : work_mips_needed;
        uint32_t work_usage = S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC | S6K_RES_USAGE_COPY_DST;
        uint32_t work0_id = 0u, work1_id = 0u;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_WORK0, S6K_TEX_FMT_RGBA8_UNORM,
            core_w, core_w, 1u, local_mips, work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &work0_id);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_WORK1, S6K_TEX_FMT_RGBA8_UNORM,
            core_w, core_w, 1u, local_mips, work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &work1_id);
        if (st != S6K_OK) goto fail;

        int32_t coarse_start_mip = (use_quads && work_mips_needed > 2u) ? 2 : -1;
        uint32_t coarse0_id = S6K_PLAN_INVALID_RES_ID;
        uint32_t coarse1_id = S6K_PLAN_INVALID_RES_ID;
        if (coarse_start_mip >= 0) {
            uint32_t cw = size >> (uint32_t)coarse_start_mip;
            uint32_t cmips = work_mips_needed - (uint32_t)coarse_start_mip;
            st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_COARSE0, S6K_TEX_FMT_RGBA8_UNORM,
                cw, cw, 1u, cmips, work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &coarse0_id);
            if (st != S6K_OK) goto fail;
            st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_COARSE1, S6K_TEX_FMT_RGBA8_UNORM,
                cw, cw, 1u, cmips, work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &coarse1_id);
            if (st != S6K_OK) goto fail;
        }

        uint32_t encode_local_count = (coarse_start_mip >= 0) ? (uint32_t)coarse_start_mip : local_mips;

        for (uint32_t qy = 0u; qy < quad_count; ++qy) {
            for (uint32_t qx = 0u; qx < quad_count; ++qx) {
                uint32_t tile_state_id = state_global_id;
                uint32_t weights_for_16 = is_ntc ? ntc_res.pbr_hdr_id : nca_weights_id;
                int32_t tile_sox = 0, tile_soy = 0;

                if (is_ntc) {
                    st = s6k_emit_ntc_tile_state(&b, preset, &ntc_res, size, core_w,
                        (int32_t)(qx * core_w), (int32_t)(qy * core_w), use_quads, seed, detail_strength,
                        (!is_detail) ? 1 : 0, &tile_state_id, &tile_sox, &tile_soy);
                    if (st != S6K_OK) goto fail;
                    st = s6k_emit_nca_pack_pbr(&b, 0u, 1u, ntc_res.pbr_hdr_id, tile_state_id,
                        work0_id, 0u, work1_id, 0u, core_w, tile_sox, tile_soy, 0, 0, normal_range);
                    if (st != S6K_OK) goto fail;
                } else {
                    if (!use_quads) {
                        st = s6k_emit_nca_pack_pbr(&b, preset->ncap.hidden_h, preset->ncap.num_levels,
                            nca_weights_id, state_global_id, work0_id, 0u, work1_id, 0u,
                            core_w, 0, 0, 0, 0, normal_range);
                        if (st != S6K_OK) goto fail;
                    } else {
                        int32_t h = 0;
                        st = s6k_emit_nca_highres_tile(&b, &preset->ncap, nca_weights_id, state_global_id,
                            work0_id, 0u, work1_id, 0u, size, core_w, qx, qy, 0, 0, seed, normal_range,
                            &tile_state_id, &h);
                        if (st != S6K_OK) goto fail;
                        tile_sox = h;
                        tile_soy = h;
                    }
                }

                if (local_mips > 1u) {
                    st = s6k_emit_mip_joint_chain(&b, work0_id, work1_id, 0u, 0u,
                        core_w, 0u, local_mips - 1u, normal_range, desc->linear_albedo_mips);
                    if (st != S6K_OK) goto fail;
                }

                if (is_detail) {
                    st = s6k_emit_detail_work_mips(&b, work0_id, work1_id, 0u, encode_local_count,
                        core_w, 0u, qx, qy, out0_id, out1_id, layer0, layer1,
                        mip_count_normal, mip_count_scalar, desc->output_profile, scalar_scale,
                        desc->detail_alpha, desc->normal_precision, normal_range, &fmt,
                        tile_state_id, weights_for_16, tile_sox, tile_soy);
                    if (st != S6K_OK) goto fail;
                } else {
                    for (uint32_t m = 0u; m < encode_local_count; ++m) {
                        uint32_t mw = s6k_max_u32(1u, core_w >> m);
                        s6k_bcn_upload_opts bo;
                        memset(&bo, 0, sizeof(bo));
                        bo.src0_id         = work0_id;
                        bo.src0_mip        = m;
                        bo.src1_id         = work1_id;
                        bo.src1_mip        = m;
                        bo.dst0_id         = out0_id;
                        bo.dst0_mip        = m;
                        bo.dst0_layer      = layer0;
                        bo.dst0_fmt        = fmt.fmt0;
                        bo.dst1_id         = out1_id;
                        bo.dst1_mip        = m;
                        bo.dst1_layer      = layer1;
                        bo.dst1_fmt        = fmt.fmt1;
                        bo.src_w           = mw;
                        bo.src_h           = mw;
                        bo.dst_x           = qx * mw;
                        bo.dst_y           = qy * mw;
                        bo.bc5_normals      = fmt.bc5_normals;
                        bo.enable_mode5     = 1;
                        bo.tex0_color_alpha = desc->bc7_color_alpha ? 1 : 0;
                        bo.normal_weighted  = !fmt.bc5_normals;
                        st = s6k_emit_bcn_upload(&b, &bo);
                        if (st != S6K_OK) goto fail;
                    }
                }

                if (coarse_start_mip >= 0) {
                    uint32_t sub_w = core_w >> (uint32_t)coarse_start_mip;
                    st = s6k_emit_copy_t2t(&b, work0_id, (uint32_t)coarse_start_mip, 0u, 0u, 0u,
                        coarse0_id, 0u, 0u, qx * sub_w, qy * sub_w, sub_w, sub_w);
                    if (st != S6K_OK) goto fail;
                    st = s6k_emit_copy_t2t(&b, work1_id, (uint32_t)coarse_start_mip, 0u, 0u, 0u,
                        coarse1_id, 0u, 0u, qx * sub_w, qy * sub_w, sub_w, sub_w);
                    if (st != S6K_OK) goto fail;
                }
            }
        }

        if (coarse_start_mip >= 0) {
            uint32_t cw = size >> (uint32_t)coarse_start_mip;
            uint32_t cmips = work_mips_needed - (uint32_t)coarse_start_mip;
            if (cmips > 1u) {
                st = s6k_emit_mip_joint_chain(&b, coarse0_id, coarse1_id, 0u, 0u,
                    cw, 0u, cmips - 1u, normal_range, desc->linear_albedo_mips);
                if (st != S6K_OK) goto fail;
            }
            if (is_detail) {
                st = s6k_emit_detail_work_mips(&b, coarse0_id, coarse1_id, 0u, cmips,
                    cw, (uint32_t)coarse_start_mip, 0u, 0u, out0_id, out1_id, layer0, layer1,
                    mip_count_normal, mip_count_scalar, desc->output_profile, scalar_scale,
                    desc->detail_alpha, desc->normal_precision, normal_range, &fmt,
                    S6K_PLAN_INVALID_RES_ID, S6K_PLAN_INVALID_RES_ID, 0, 0);
                if (st != S6K_OK) goto fail;
            } else {
                for (uint32_t cm = 0u; cm < cmips; ++cm) {
                    uint32_t mw = s6k_max_u32(1u, cw >> cm);
                    s6k_bcn_upload_opts bo;
                    memset(&bo, 0, sizeof(bo));
                    bo.src0_id         = coarse0_id;
                    bo.src0_mip        = cm;
                    bo.src1_id         = coarse1_id;
                    bo.src1_mip        = cm;
                    bo.dst0_id         = out0_id;
                    bo.dst0_mip        = (uint32_t)coarse_start_mip + cm;
                    bo.dst0_layer      = layer0;
                    bo.dst0_fmt        = fmt.fmt0;
                    bo.dst1_id         = out1_id;
                    bo.dst1_mip        = (uint32_t)coarse_start_mip + cm;
                    bo.dst1_layer      = layer1;
                    bo.dst1_fmt        = fmt.fmt1;
                    bo.src_w           = mw;
                    bo.src_h           = mw;
                    bo.dst_x           = 0u;
                    bo.dst_y           = 0u;
                    bo.bc5_normals      = fmt.bc5_normals;
                    bo.enable_mode5     = 1;
                    bo.tex0_color_alpha = desc->bc7_color_alpha ? 1 : 0;
                    bo.normal_weighted  = !fmt.bc5_normals;
                    st = s6k_emit_bcn_upload(&b, &bo);
                    if (st != S6K_OK) goto fail;
                }
            }
        }
    }

    b.meta.width                = size;
    b.meta.height               = size;
    b.meta.mip_levels           = mip_count_normal;
    b.meta.scalar_width         = is_hybrid ? scalar_size : 0u;
    b.meta.scalar_height        = is_hybrid ? scalar_size : 0u;
    b.meta.scalar_mip_levels    = mip_count_scalar;
    b.meta.output_profile       = desc->output_profile;
    b.meta.resolved_compression = fmt.resolved_comp;
    b.meta.out_format0          = fmt.fmt0;
    b.meta.out_format1          = fmt.fmt1;
    b.meta.is_compressed        = (uint8_t)fmt.is_compressed;
    b.meta.channel_mask         = is_ntc ? preset->ntcb.channel_mask : preset->ncap.channel_mask;
    b.meta.border_clamp         = is_ntc ? preset->ntcb.border_clamp : 0u;
    b.meta.normal_range         = normal_range;

    st = s6k_pb_finalize(&b, out_plan);
    if (st != S6K_OK) goto fail;
    return S6K_OK;

fail:
    s6k_pb_destroy(&b);
    return st;
}

/* =========================================================================
 * Stage A Builder 2: s6k_plan_bake_gltf_pbr
 * ========================================================================= */
typedef struct s6k_gltf_ctx {
    s6k_plan_builder*        b;
    const s6k_channel_slots* slots;
    int                      use_bc;
    s6k_tex_format_t         gpu_fmt;
    s6k_tex_format_t         nrm_fmt;
    int                      bc5_normals;
    int                      bc7_color_alpha;
    int                      has_opacity;
    int                      want_occlusion;
    int                      want_height;
    int                      want_thickness;
    int                      want_emissive;
    int                      want_aniso;
    float                    fallback_metallic;
    float                    fallback_thickness;
    float                    normal_range;
    uint32_t                 out_base;
    uint32_t                 out_nrm;
    uint32_t                 out_orm;
    uint32_t                 out_occlusion;
    uint32_t                 out_height;
    uint32_t                 out_thick;
    uint32_t                 out_emissive;
    uint32_t                 out_aniso;
    uint32_t                 out_base_layer;
    uint32_t                 out_nrm_layer;
    uint32_t                 out_orm_layer;
    uint32_t                 out_occ_layer;
    uint32_t                 out_height_layer;
    uint32_t                 out_thick_layer;
    uint32_t                 out_emissive_layer;
    uint32_t                 out_aniso_layer;
    uint32_t                 gw0;
    uint32_t                 gw1;
    uint32_t                 gw2;
} s6k_gltf_ctx;

static s6k_status s6k_emit_gltf_mip(
    const s6k_gltf_ctx* g,
    uint32_t            src_alb,
    uint32_t            src_nrm,
    uint32_t            src_ext,
    uint32_t            src_em,
    uint32_t            src_mip,
    uint32_t            mw,
    uint32_t            dst_x,
    uint32_t            dst_y,
    uint32_t            dst_mip
) {
    s6k_status st = S6K_OK;
    if (!g->use_bc) {
        st = s6k_emit_pack_gltf_pbr(g->b, src_alb, src_nrm, src_ext, src_mip,
            g->out_base, dst_mip, g->out_base_layer,
            g->out_nrm,  dst_mip, g->out_nrm_layer,
            g->out_orm,  dst_mip, g->out_orm_layer,
            mw, mw, g->slots, 0u, g->fallback_metallic, g->fallback_thickness, g->normal_range,
            (int32_t)dst_x, (int32_t)dst_y);
        if (st != S6K_OK) return st;

        if (g->want_occlusion && g->out_occlusion != S6K_PLAN_INVALID_RES_ID) {
            /* packMode == 2u writes only b5 (outAlbedoRough); bind planner UAV scratch gw1/gw2 on b6/b10
             * so dummy_rgba8 is never simultaneously SRV (b9) and UAV (b6/b10). */
            st = s6k_emit_pack_gltf_pbr(g->b, src_alb, src_nrm, src_ext, src_mip,
                g->out_occlusion, dst_mip, g->out_occ_layer,
                g->gw1, 0u, 0u,
                g->gw2, 0u, 0u,
                mw, mw, g->slots, 2u, g->fallback_metallic, g->fallback_thickness, g->normal_range,
                (int32_t)dst_x, (int32_t)dst_y);
            if (st != S6K_OK) return st;
        }

        if (g->want_height || g->want_thickness || g->want_aniso) {
            int all_aux = (g->out_height != S6K_PLAN_INVALID_RES_ID &&
                           g->out_thick  != S6K_PLAN_INVALID_RES_ID &&
                           g->out_aniso  != S6K_PLAN_INVALID_RES_ID);
            if ((dst_x == 0u && dst_y == 0u) || all_aux) {
                st = s6k_emit_pack_gltf_pbr(g->b, src_alb, src_nrm, src_ext, src_mip,
                    (g->out_height != S6K_PLAN_INVALID_RES_ID) ? g->out_height : g->gw0,
                    (g->out_height != S6K_PLAN_INVALID_RES_ID) ? dst_mip : 0u,
                    (g->out_height != S6K_PLAN_INVALID_RES_ID) ? g->out_height_layer : 0u,
                    (g->out_thick  != S6K_PLAN_INVALID_RES_ID) ? g->out_thick  : g->gw1,
                    (g->out_thick  != S6K_PLAN_INVALID_RES_ID) ? dst_mip : 0u,
                    (g->out_thick  != S6K_PLAN_INVALID_RES_ID) ? g->out_thick_layer : 0u,
                    (g->out_aniso  != S6K_PLAN_INVALID_RES_ID) ? g->out_aniso  : g->gw2,
                    (g->out_aniso  != S6K_PLAN_INVALID_RES_ID) ? dst_mip : 0u,
                    (g->out_aniso  != S6K_PLAN_INVALID_RES_ID) ? g->out_aniso_layer : 0u,
                    mw, mw, g->slots, 1u, g->fallback_metallic, g->fallback_thickness, g->normal_range,
                    (int32_t)dst_x, (int32_t)dst_y);
                if (st != S6K_OK) return st;
            } else {
                st = s6k_emit_pack_gltf_pbr(g->b, src_alb, src_nrm, src_ext, src_mip,
                    g->gw0, 0u, 0u, g->gw1, 0u, 0u, g->gw2, 0u, 0u,
                    mw, mw, g->slots, 1u, g->fallback_metallic, g->fallback_thickness, g->normal_range, 0, 0);
                if (st != S6K_OK) return st;
                if (g->out_height != S6K_PLAN_INVALID_RES_ID) {
                    st = s6k_emit_copy_t2t(g->b, g->gw0, 0u, 0u, 0u, 0u, g->out_height, dst_mip, g->out_height_layer, dst_x, dst_y, mw, mw);
                    if (st != S6K_OK) return st;
                }
                if (g->out_thick != S6K_PLAN_INVALID_RES_ID) {
                    st = s6k_emit_copy_t2t(g->b, g->gw1, 0u, 0u, 0u, 0u, g->out_thick, dst_mip, g->out_thick_layer, dst_x, dst_y, mw, mw);
                    if (st != S6K_OK) return st;
                }
                if (g->out_aniso != S6K_PLAN_INVALID_RES_ID) {
                    st = s6k_emit_copy_t2t(g->b, g->gw2, 0u, 0u, 0u, 0u, g->out_aniso, dst_mip, g->out_aniso_layer, dst_x, dst_y, mw, mw);
                    if (st != S6K_OK) return st;
                }
            }
        }
        if (g->out_emissive != S6K_PLAN_INVALID_RES_ID && src_em != S6K_PLAN_INVALID_RES_ID) {
            st = s6k_emit_copy_t2t(g->b, src_em, src_mip, 0u, 0u, 0u, g->out_emissive, dst_mip, g->out_emissive_layer, dst_x, dst_y, mw, mw);
            if (st != S6K_OK) return st;
        }
        return S6K_OK;
    }

    /* Compressed BC7/BC5/ASTC path: Pass A (baseColor + normal + ORM) */
    st = s6k_emit_pack_gltf_pbr(g->b, src_alb, src_nrm, src_ext, src_mip,
        g->gw0, 0u, 0u, g->gw1, 0u, 0u, g->gw2, 0u, 0u,
        mw, mw, g->slots, 0u, g->fallback_metallic, g->fallback_thickness, g->normal_range, 0, 0);
    if (st != S6K_OK) return st;

    {
        s6k_bcn_upload_opts bo;
        memset(&bo, 0, sizeof(bo));
        bo.src0_id          = g->gw0;
        bo.src1_id          = g->gw1;
        bo.dst0_id          = g->out_base;
        bo.dst0_mip         = dst_mip;
        bo.dst0_layer       = g->out_base_layer;
        bo.dst0_fmt         = g->gpu_fmt;
        bo.dst1_id          = g->out_nrm;
        bo.dst1_mip         = dst_mip;
        bo.dst1_layer       = g->out_nrm_layer;
        bo.dst1_fmt         = g->nrm_fmt;
        bo.src_w            = mw;
        bo.src_h            = mw;
        bo.dst_x            = dst_x;
        bo.dst_y            = dst_y;
        bo.bc5_normals      = g->bc5_normals;
        bo.enable_mode5     = 1;
        bo.tex0_mode5_alpha = g->has_opacity;
        bo.tex0_color_alpha = (g->bc7_color_alpha && !g->has_opacity) ? 1 : 0;
        bo.normal_weighted  = !g->bc5_normals;
        st = s6k_emit_bcn_upload(g->b, &bo);
        if (st != S6K_OK) return st;
    }

    if (g->out_emissive != S6K_PLAN_INVALID_RES_ID && src_em != S6K_PLAN_INVALID_RES_ID) {
        s6k_bcn_upload_opts bo;
        memset(&bo, 0, sizeof(bo));
        bo.src0_id         = src_em;
        bo.src0_mip        = src_mip;
        bo.src1_id         = g->gw2;
        bo.dst0_id         = g->out_emissive;
        bo.dst0_mip        = dst_mip;
        bo.dst0_layer      = g->out_emissive_layer;
        bo.dst0_fmt        = g->gpu_fmt;
        bo.dst1_id         = g->out_orm;
        bo.dst1_mip        = dst_mip;
        bo.dst1_layer      = g->out_orm_layer;
        bo.dst1_fmt        = g->gpu_fmt;
        bo.src_w           = mw;
        bo.src_h           = mw;
        bo.dst_x           = dst_x;
        bo.dst_y           = dst_y;
        bo.enable_mode5    = 1;
        bo.uniform_weights = 1;
        st = s6k_emit_bcn_upload(g->b, &bo);
        if (st != S6K_OK) return st;
    } else {
        s6k_bcn_upload_opts bo;
        memset(&bo, 0, sizeof(bo));
        bo.src0_id         = S6K_PLAN_INVALID_RES_ID;
        bo.src1_id         = g->gw2;
        bo.dst0_id         = S6K_PLAN_INVALID_RES_ID;
        bo.dst1_id         = g->out_orm;
        bo.dst1_mip        = dst_mip;
        bo.dst1_layer      = g->out_orm_layer;
        bo.dst1_fmt        = g->gpu_fmt;
        bo.src_w           = mw;
        bo.src_h           = mw;
        bo.dst_x           = dst_x;
        bo.dst_y           = dst_y;
        bo.enable_mode5    = 1;
        bo.uniform_weights = 1;
        st = s6k_emit_bcn_upload(g->b, &bo);
        if (st != S6K_OK) return st;
    }

    /* Optional separate Occlusion map (packMode == 2u -> gw0 -> out_occlusion) */
    if (g->want_occlusion && g->out_occlusion != S6K_PLAN_INVALID_RES_ID) {
        st = s6k_emit_pack_gltf_pbr(g->b, src_alb, src_nrm, src_ext, src_mip,
            g->gw0, 0u, 0u, g->gw1, 0u, 0u, g->gw2, 0u, 0u,
            mw, mw, g->slots, 2u, g->fallback_metallic, g->fallback_thickness, g->normal_range, 0, 0);
        if (st != S6K_OK) return st;

        s6k_bcn_upload_opts bo;
        memset(&bo, 0, sizeof(bo));
        bo.src0_id         = g->gw0;
        bo.src1_id         = S6K_PLAN_INVALID_RES_ID;
        bo.dst0_id         = g->out_occlusion;
        bo.dst0_mip        = dst_mip;
        bo.dst0_layer      = g->out_occ_layer;
        bo.dst0_fmt        = g->gpu_fmt;
        bo.dst1_id         = S6K_PLAN_INVALID_RES_ID;
        bo.src_w           = mw;
        bo.src_h           = mw;
        bo.dst_x           = dst_x;
        bo.dst_y           = dst_y;
        bo.enable_mode5    = 0;
        bo.uniform_weights = 1;
        st = s6k_emit_bcn_upload(g->b, &bo);
        if (st != S6K_OK) return st;
    }

    /* Pass B: optional Height + Thickness + Anisotropy */
    if (g->want_height || g->want_thickness || g->want_aniso) {
        st = s6k_emit_pack_gltf_pbr(g->b, src_alb, src_nrm, src_ext, src_mip,
            g->gw0, 0u, 0u, g->gw1, 0u, 0u, g->gw2, 0u, 0u,
            mw, mw, g->slots, 1u, g->fallback_metallic, g->fallback_thickness, g->normal_range, 0, 0);
        if (st != S6K_OK) return st;

        if (g->want_height && !g->want_thickness && g->want_aniso) {
            s6k_bcn_upload_opts bo;
            memset(&bo, 0, sizeof(bo));
            bo.src0_id          = g->gw0;
            bo.src1_id          = g->gw2;
            bo.dst0_id          = g->out_height;
            bo.dst0_mip         = dst_mip;
            bo.dst0_layer       = g->out_height_layer;
            bo.dst0_fmt         = g->gpu_fmt;
            bo.dst1_id          = g->out_aniso;
            bo.dst1_mip         = dst_mip;
            bo.dst1_layer       = g->out_aniso_layer;
            bo.dst1_fmt         = g->gpu_fmt;
            bo.src_w            = mw;
            bo.src_h            = mw;
            bo.dst_x            = dst_x;
            bo.dst_y            = dst_y;
            bo.enable_mode5     = 1;
            bo.uniform_weights  = 1;
            bo.aniso_sign_align = 1;
            st = s6k_emit_bcn_upload(g->b, &bo);
            if (st != S6K_OK) return st;
        } else {
            if (g->want_height || g->want_thickness) {
                s6k_bcn_upload_opts bo;
                memset(&bo, 0, sizeof(bo));
                bo.src0_id         = g->want_height ? g->gw0 : S6K_PLAN_INVALID_RES_ID;
                bo.src1_id         = g->want_thickness ? g->gw1 : S6K_PLAN_INVALID_RES_ID;
                bo.dst0_id         = g->want_height ? g->out_height : S6K_PLAN_INVALID_RES_ID;
                bo.dst0_mip        = dst_mip;
                bo.dst0_layer      = g->out_height_layer;
                bo.dst0_fmt        = g->gpu_fmt;
                bo.dst1_id         = g->want_thickness ? g->out_thick : S6K_PLAN_INVALID_RES_ID;
                bo.dst1_mip        = dst_mip;
                bo.dst1_layer      = g->out_thick_layer;
                bo.dst1_fmt        = g->gpu_fmt;
                bo.src_w           = mw;
                bo.src_h           = mw;
                bo.dst_x           = dst_x;
                bo.dst_y           = dst_y;
                bo.enable_mode5    = 0;
                bo.uniform_weights = 1;
                st = s6k_emit_bcn_upload(g->b, &bo);
                if (st != S6K_OK) return st;
            }
            if (g->want_aniso) {
                s6k_bcn_upload_opts bo;
                memset(&bo, 0, sizeof(bo));
                bo.src0_id          = S6K_PLAN_INVALID_RES_ID;
                bo.src1_id          = g->gw2;
                bo.dst0_id          = S6K_PLAN_INVALID_RES_ID;
                bo.dst1_id          = g->out_aniso;
                bo.dst1_mip         = dst_mip;
                bo.dst1_layer       = g->out_aniso_layer;
                bo.dst1_fmt         = g->gpu_fmt;
                bo.src_w            = mw;
                bo.src_h            = mw;
                bo.dst_x            = dst_x;
                bo.dst_y            = dst_y;
                bo.enable_mode5     = 1;
                bo.uniform_weights  = 1;
                bo.aniso_sign_align = 1;
                st = s6k_emit_bcn_upload(g->b, &bo);
                if (st != S6K_OK) return st;
            }
        }
    }
    return S6K_OK;
}

S6K_API s6k_status s6k_plan_bake_gltf_pbr(
    const s6k_preset*         preset,
    const s6k_bake_gltf_desc* desc,
    const s6k_allocator*      allocator,
    s6k_plan**                out_plan
) {
    if (!out_plan) return S6K_ERR_INVALID_ARG;
    *out_plan = NULL;
    if (!preset || !desc || desc->struct_size != (uint32_t)sizeof(s6k_bake_gltf_desc)) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!preset->has_ntcb && !preset->has_ncap) {
        return S6K_ERR_UNSUPPORTED_LEGACY_CORE;
    }

    uint32_t size = desc->size ? desc->size : 1024u;
    if (size < 64u || size > 4096u || !s6k_is_pow2_u32(size)) return S6K_ERR_INVALID_ARG;

    if (!isfinite(desc->normal_range) ||
        !isfinite(desc->fallback_metallic) ||
        !isfinite(desc->fallback_thickness) ||
        !isfinite(desc->alpha_cutoff_override)) {
        return S6K_ERR_INVALID_ARG;
    }
    if (desc->alpha_cutoff_override < 0.0f || desc->alpha_cutoff_override >= 1.0f) {
        return S6K_ERR_INVALID_ARG;
    }
    float normal_range = (desc->normal_range <= 0.0f) ? 1.0f : desc->normal_range;
    if (normal_range < 0.05f) normal_range = 0.05f;
    if (normal_range > 1.0f)  normal_range = 1.0f;

    float detail_strength = desc->has_detail_strength ? desc->detail_strength : 1.0f;
    if (!isfinite(detail_strength) || detail_strength < 0.0f) return S6K_ERR_INVALID_ARG;

    {
        const s6k_external_target* tgts[S6K_PLAN_GLTF_MAX_OUTS];
        for (uint32_t i = 0u; i < S6K_PLAN_GLTF_MAX_OUTS; ++i) tgts[i] = &desc->targets[i];
        s6k_status ast = s6k_validate_output_aliases(tgts, S6K_PLAN_GLTF_MAX_OUTS);
        if (ast != S6K_OK) return ast;
    }

    int is_ntc = preset->has_ntcb ? 1 : 0;
    int use_quads = 0;
    uint32_t core_w = size;
    uint32_t quad_count = 1u;
    s6k_status tst = s6k_resolve_tiling_policy(size, desc->bake_mode, desc->tile_size, is_ntc,
        &use_quads, &core_w, &quad_count);
    if (tst != S6K_OK) return tst;

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    s6k_resolved_profile_fmt fmt;
    s6k_resolve_profile_formats(S6K_OUTPUT_PBR_2TEX, desc->compression, S6K_NORMAL_PREC_8BIT,
        desc->bc5_normal, desc->supports_bc, desc->supports_astc, 0u, &fmt);

    const s6k_channel_slots* slots = is_ntc ? &preset->ntcb.slots : &preset->ncap.slots;
    int has_metallic  = (slots->metallic_slot >= 0);
    int has_thickness = (slots->thickness_slot >= 0);
    int has_opacity   = (slots->opacity_slot >= 0);
    int has_emissive  = (slots->emissive_mode != S6K_EMISSIVE_NONE && slots->emissive_slot >= 0);
    int has_aniso     = (slots->aniso_slot >= 0);

    int want_occlusion = desc->emit_occlusion ? 1 : 0;
    int want_height    = desc->emit_height ? 1 : 0;
    int want_thickness = (desc->emit_thickness && has_thickness) ? 1 : 0;
    int want_emissive  = (desc->emit_emissive && has_emissive) ? 1 : 0;
    int want_aniso     = (desc->emit_aniso && has_aniso) ? 1 : 0;
    int need_ext_lin   = (has_metallic || has_thickness || has_opacity || has_aniso) ? 1 : 0;

    float alpha_cutoff = (desc->alpha_cutoff_override > 0.0f)
        ? desc->alpha_cutoff_override
        : (is_ntc ? preset->ntcb.alpha_cutoff : preset->ncap.alpha_cutoff);
    if (alpha_cutoff <= 0.0f) alpha_cutoff = 0.5f;
    if (!isfinite(alpha_cutoff) || alpha_cutoff >= 1.0f) return S6K_ERR_INVALID_ARG;
    float alpha_cov0 = is_ntc ? preset->ntcb.alpha_coverage0 : preset->ncap.alpha_coverage0;
    if (alpha_cov0 <= 0.0f) alpha_cov0 = 1.0f;
    float emissive_intensity = has_emissive ? (is_ntc ? preset->ntcb.emissive_intensity : preset->ncap.emissive_intensity) : 0.0f;

    uint32_t mip_count = desc->generate_mips ? (s6k_log2_u32(size) + 1u) : 1u;
    uint32_t seed = preset->seed + desc->seed_offset;
    /* M08 2-pass global tiled cutout contract: when tiled with opacity+mips, Pass 1 accumulates
     * global mip-0 alphaHist and box-filters 0->1 only (no local Castano), then Pass 2 runs global
     * Castano coverage preservation across mips 1..N (tile-order-independent!). */
    int tiled_cutout = (use_quads && has_opacity && desc->generate_mips && mip_count > 1u) ? 1 : 0;
    uint32_t local_mips = use_quads
        ? (tiled_cutout ? 2u : (desc->generate_mips ? s6k_min_u32(3u, mip_count) : 1u))
        : mip_count;
    int32_t coarse_start_mip = tiled_cutout
        ? 1
        : ((use_quads && desc->generate_mips && mip_count > 2u) ? 2 : -1);

    s6k_plan_builder b;
    s6k_pb_init(&b, &alloc);

    uint32_t out_usage = S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_COPY_SRC
        | (fmt.is_compressed ? 0u : S6K_RES_USAGE_UAV);
    uint32_t work_usage = S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC | S6K_RES_USAGE_COPY_DST;

    s6k_gltf_ctx g;
    memset(&g, 0, sizeof(g));
    g.b                  = &b;
    g.slots              = slots;
    g.use_bc             = fmt.is_compressed;
    g.gpu_fmt            = fmt.fmt0;
    g.nrm_fmt            = fmt.fmt1;
    g.bc5_normals        = fmt.bc5_normals;
    g.bc7_color_alpha    = desc->bc7_color_alpha ? 1 : 0;
    g.has_opacity        = has_opacity;
    g.want_occlusion     = want_occlusion;
    g.want_height        = want_height;
    g.want_thickness     = want_thickness;
    g.want_emissive      = want_emissive;
    g.want_aniso         = want_aniso;
    g.fallback_metallic  = desc->fallback_metallic;
    g.fallback_thickness = desc->fallback_thickness;
    g.normal_range       = normal_range;
    g.out_occlusion      = S6K_PLAN_INVALID_RES_ID;
    g.out_height         = S6K_PLAN_INVALID_RES_ID;
    g.out_thick          = S6K_PLAN_INVALID_RES_ID;
    g.out_emissive       = S6K_PLAN_INVALID_RES_ID;
    g.out_aniso          = S6K_PLAN_INVALID_RES_ID;
    g.out_base_layer     = desc->targets[0].layer;
    g.out_nrm_layer      = desc->targets[1].layer;
    g.out_orm_layer      = desc->targets[2].layer;
    g.out_occ_layer      = desc->targets[3].layer;
    g.out_height_layer   = desc->targets[4].layer;
    g.out_thick_layer    = desc->targets[5].layer;
    g.out_emissive_layer = desc->targets[6].layer;
    g.out_aniso_layer    = desc->targets[7].layer;

    st = s6k_add_tex_res(&b,
        (desc->targets[0].array_layers > 1u || desc->targets[0].layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_GLTF_OUT_BASECOLOR, fmt.fmt0, size, size, 1u, mip_count,
        out_usage, 1u, 1u, 1u, S6K_EXT_SLOT_OUT0, S6K_UPLOAD_NONE, &desc->targets[0], &g.out_base);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b,
        (desc->targets[1].array_layers > 1u || desc->targets[1].layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_GLTF_OUT_NORMAL, fmt.fmt1, size, size, 1u, mip_count,
        out_usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT1, S6K_UPLOAD_NONE, &desc->targets[1], &g.out_nrm);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b,
        (desc->targets[2].array_layers > 1u || desc->targets[2].layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_GLTF_OUT_ORM, fmt.fmt0, size, size, 1u, mip_count,
        out_usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT2, S6K_UPLOAD_NONE, &desc->targets[2], &g.out_orm);
    if (st != S6K_OK) goto fail;
    if (want_occlusion) {
        st = s6k_add_tex_res(&b,
            (desc->targets[3].array_layers > 1u || desc->targets[3].layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
            S6K_ROLE_GLTF_OUT_OCCLUSION, fmt.fmt0, size, size, 1u, mip_count,
            out_usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT3, S6K_UPLOAD_NONE, &desc->targets[3], &g.out_occlusion);
        if (st != S6K_OK) goto fail;
    }
    if (want_height) {
        st = s6k_add_tex_res(&b,
            (desc->targets[4].array_layers > 1u || desc->targets[4].layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
            S6K_ROLE_GLTF_OUT_HEIGHT, fmt.fmt0, size, size, 1u, mip_count,
            out_usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT4, S6K_UPLOAD_NONE, &desc->targets[4], &g.out_height);
        if (st != S6K_OK) goto fail;
    }
    if (want_thickness) {
        st = s6k_add_tex_res(&b,
            (desc->targets[5].array_layers > 1u || desc->targets[5].layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
            S6K_ROLE_GLTF_OUT_THICKNESS, fmt.fmt0, size, size, 1u, mip_count,
            out_usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT5, S6K_UPLOAD_NONE, &desc->targets[5], &g.out_thick);
        if (st != S6K_OK) goto fail;
    }
    if (want_emissive) {
        st = s6k_add_tex_res(&b,
            (desc->targets[6].array_layers > 1u || desc->targets[6].layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
            S6K_ROLE_GLTF_OUT_EMISSIVE, fmt.fmt0, size, size, 1u, mip_count,
            out_usage, 1u, 1u, 1u, S6K_EXT_SLOT_OUT6, S6K_UPLOAD_NONE, &desc->targets[6], &g.out_emissive);
        if (st != S6K_OK) goto fail;
    }
    if (want_aniso) {
        st = s6k_add_tex_res(&b,
            (desc->targets[7].array_layers > 1u || desc->targets[7].layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
            S6K_ROLE_GLTF_OUT_ANISO, fmt.fmt0, size, size, 1u, mip_count,
            out_usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT7, S6K_UPLOAD_NONE, &desc->targets[7], &g.out_aniso);
        if (st != S6K_OK) goto fail;
    }

    uint32_t raw_alb = 0u, raw_nrm = 0u;
    uint32_t raw_ext_box = S6K_PLAN_INVALID_RES_ID;
    uint32_t raw_ext_scaled = S6K_PLAN_INVALID_RES_ID;
    uint32_t raw_emissive = S6K_PLAN_INVALID_RES_ID;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_WORK0, S6K_TEX_FMT_RGBA8_UNORM, core_w, core_w, 1u, local_mips,
        work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &raw_alb);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_WORK1, S6K_TEX_FMT_RGBA8_UNORM, core_w, core_w, 1u, local_mips,
        work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &raw_nrm);
    if (st != S6K_OK) goto fail;
    if (need_ext_lin) {
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_AUX_BOX, S6K_TEX_FMT_RGBA8_UNORM, core_w, core_w, 1u, local_mips,
            work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &raw_ext_box);
        if (st != S6K_OK) goto fail;
        if (has_opacity && !tiled_cutout) {
            st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_AUX_SCALED, S6K_TEX_FMT_RGBA8_UNORM, core_w, core_w, 1u, local_mips,
                work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &raw_ext_scaled);
            if (st != S6K_OK) goto fail;
        }
    }
    if (want_emissive) {
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_EMISSIVE_WORK, S6K_TEX_FMT_RGBA8_UNORM, core_w, core_w, 1u, local_mips,
            work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &raw_emissive);
        if (st != S6K_OK) goto fail;
    }

    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_GLTF_WORK0, S6K_TEX_FMT_RGBA8_UNORM, core_w, core_w, 1u, 1u,
        work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &g.gw0);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_GLTF_WORK1, S6K_TEX_FMT_RGBA8_UNORM, core_w, core_w, 1u, 1u,
        work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &g.gw1);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_GLTF_WORK2, S6K_TEX_FMT_RGBA8_UNORM, core_w, core_w, 1u, 1u,
        work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &g.gw2);
    if (st != S6K_OK) goto fail;

    uint32_t coarse_alb = S6K_PLAN_INVALID_RES_ID, coarse_nrm = S6K_PLAN_INVALID_RES_ID;
    uint32_t coarse_ext_box = S6K_PLAN_INVALID_RES_ID, coarse_ext_scaled = S6K_PLAN_INVALID_RES_ID;
    uint32_t coarse_emissive = S6K_PLAN_INVALID_RES_ID;
    if (coarse_start_mip >= 0) {
        uint32_t cw = size >> (uint32_t)coarse_start_mip;
        uint32_t cmips = mip_count - (uint32_t)coarse_start_mip;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_COARSE0, S6K_TEX_FMT_RGBA8_UNORM, cw, cw, 1u, cmips,
            work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &coarse_alb);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_COARSE1, S6K_TEX_FMT_RGBA8_UNORM, cw, cw, 1u, cmips,
            work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &coarse_nrm);
        if (st != S6K_OK) goto fail;
        if (need_ext_lin) {
            st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_COARSE_EXT_BOX, S6K_TEX_FMT_RGBA8_UNORM, cw, cw, 1u, cmips,
                work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &coarse_ext_box);
            if (st != S6K_OK) goto fail;
            if (has_opacity) {
                st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_COARSE_EXT_SCALED, S6K_TEX_FMT_RGBA8_UNORM, cw, cw, 1u, cmips,
                    work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &coarse_ext_scaled);
                if (st != S6K_OK) goto fail;
            }
        }
        if (want_emissive) {
            st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_COARSE_EMISSIVE, S6K_TEX_FMT_RGBA8_UNORM, cw, cw, 1u, cmips,
                work_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &coarse_emissive);
            if (st != S6K_OK) goto fail;
        }
    }

    s6k_ntc_plan_res ntc_res;
    memset(&ntc_res, 0, sizeof(ntc_res));
    uint32_t nca_weights_id = S6K_PLAN_INVALID_RES_ID;
    uint32_t state_global_id = S6K_PLAN_INVALID_RES_ID;
    if (is_ntc) {
        st = s6k_prepare_ntc_plan_res(&b, preset, &ntc_res);
        if (st != S6K_OK) goto fail;
    } else {
        st = s6k_add_buf_res(&b, S6K_ROLE_NCA_WEIGHTS, (uint64_t)preset->ncap.gpu_weights_count * 4u,
            S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
            S6K_UPLOAD_PRESET_NCA_WEIGHTS, S6K_ACCESS_SRV_COMPUTE, &nca_weights_id);
        if (st != S6K_OK) goto fail;
        st = s6k_emit_nca_global_pyramid(&b, &preset->ncap, nca_weights_id, s6k_min_u32(size, 1024u), seed, &state_global_id);
        if (st != S6K_OK) goto fail;
    }

    /* Full 263,200-byte alphaHist clear ONCE at start of cutout bake! */
    if (has_opacity) {
        uint32_t hist_id = 0u, scale_id = 0u;
        st = s6k_ensure_alpha_bufs(&b, &hist_id, &scale_id);
        if (st != S6K_OK) goto fail;
        st = s6k_emit_clear_buf(&b, hist_id, 0u, S6K_ALPHA_HIST_BYTES);
        if (st != S6K_OK) goto fail;
    }

    uint32_t encode_local_count = (coarse_start_mip >= 0) ? (uint32_t)coarse_start_mip : local_mips;

    for (uint32_t qy = 0u; qy < quad_count; ++qy) {
        for (uint32_t qx = 0u; qx < quad_count; ++qx) {
            if (is_ntc) {
                uint32_t tile_st = 0u;
                int32_t sox = 0, soy = 0;
                st = s6k_emit_ntc_tile_state(&b, preset, &ntc_res, size, core_w,
                    (int32_t)(qx * core_w), (int32_t)(qy * core_w), use_quads, seed, detail_strength,
                    (!need_ext_lin && !want_emissive) ? 1 : 0, &tile_st, &sox, &soy);
                if (st != S6K_OK) goto fail;
                st = s6k_emit_nca_pack_pbr(&b, 0u, 1u, ntc_res.pbr_hdr_id, tile_st,
                    raw_alb, 0u, raw_nrm, 0u, core_w, sox, soy, 0, 0, normal_range);
                if (st != S6K_OK) goto fail;
                if (need_ext_lin || want_emissive) {
                    st = s6k_emit_nca_pack_ext(&b, 0u, 1u, ntc_res.pbr_hdr_id, tile_st,
                        raw_ext_box, raw_emissive, core_w, need_ext_lin, want_emissive, sox, soy, 0, 0);
                    if (st != S6K_OK) goto fail;
                }
            } else {
                if (!use_quads) {
                    st = s6k_emit_nca_pack_pbr(&b, preset->ncap.hidden_h, preset->ncap.num_levels,
                        nca_weights_id, state_global_id, raw_alb, 0u, raw_nrm, 0u, core_w, 0, 0, 0, 0, normal_range);
                    if (st != S6K_OK) goto fail;
                    if (need_ext_lin || want_emissive) {
                        st = s6k_emit_nca_pack_ext(&b, preset->ncap.hidden_h, preset->ncap.num_levels,
                            nca_weights_id, state_global_id, raw_ext_box, raw_emissive, core_w,
                            need_ext_lin, want_emissive, 0, 0, 0, 0);
                        if (st != S6K_OK) goto fail;
                    }
                } else {
                    uint32_t tile_st = 0u;
                    int32_t halo = 0;
                    st = s6k_emit_nca_highres_tile(&b, &preset->ncap, nca_weights_id, state_global_id,
                        raw_alb, 0u, raw_nrm, 0u, size, core_w, qx, qy, 0, 0, seed, normal_range, &tile_st, &halo);
                    if (st != S6K_OK) goto fail;
                    if (need_ext_lin || want_emissive) {
                        st = s6k_emit_nca_pack_ext(&b, preset->ncap.hidden_h, preset->ncap.num_levels,
                            nca_weights_id, tile_st, raw_ext_box, raw_emissive, core_w,
                            need_ext_lin, want_emissive, halo, halo, 0, 0);
                        if (st != S6K_OK) goto fail;
                    }
                }
            }

            if (has_opacity && raw_ext_box != S6K_PLAN_INVALID_RES_ID) {
                st = s6k_emit_alpha_ref_mip0(&b, raw_ext_box, core_w, core_w, (uint32_t)slots->opacity_slot, alpha_cutoff);
                if (st != S6K_OK) goto fail;
            }

            if (local_mips > 1u) {
                if (raw_ext_box != S6K_PLAN_INVALID_RES_ID) {
                    st = s6k_emit_mip_joint_ext_chain(&b, raw_alb, raw_nrm, raw_ext_box,
                        tiled_cutout ? S6K_PLAN_INVALID_RES_ID : raw_ext_scaled,
                        0u, 0u, 0u, 0u,
                        core_w, 0u, local_mips - 1u, slots->opacity_slot, alpha_cutoff, 0.5f, 4.0f, alpha_cov0,
                        normal_range, desc->linear_albedo_mips);
                    if (st != S6K_OK) goto fail;
                } else {
                    st = s6k_emit_mip_joint_chain(&b, raw_alb, raw_nrm, 0u, 0u,
                        core_w, 0u, local_mips - 1u, normal_range, desc->linear_albedo_mips);
                    if (st != S6K_OK) goto fail;
                }
                if (raw_emissive != S6K_PLAN_INVALID_RES_ID) {
                    st = s6k_emit_pt_mip_chain(&b, raw_emissive, core_w, core_w, local_mips, 0u, 1);
                    if (st != S6K_OK) goto fail;
                }
            }

            for (uint32_t m = 0u; m < encode_local_count; ++m) {
                uint32_t mw = s6k_max_u32(1u, core_w >> m);
                uint32_t ext_for_mip = (has_opacity && m > 0u && raw_ext_scaled != S6K_PLAN_INVALID_RES_ID)
                    ? raw_ext_scaled : raw_ext_box;
                st = s6k_emit_gltf_mip(&g, raw_alb, raw_nrm, ext_for_mip, raw_emissive,
                    m, mw, qx * mw, qy * mw, m);
                if (st != S6K_OK) goto fail;
            }

            if (coarse_start_mip >= 0) {
                uint32_t sub_w = core_w >> (uint32_t)coarse_start_mip;
                st = s6k_emit_copy_t2t(&b, raw_alb, (uint32_t)coarse_start_mip, 0u, 0u, 0u,
                    coarse_alb, 0u, 0u, qx * sub_w, qy * sub_w, sub_w, sub_w);
                if (st != S6K_OK) goto fail;
                st = s6k_emit_copy_t2t(&b, raw_nrm, (uint32_t)coarse_start_mip, 0u, 0u, 0u,
                    coarse_nrm, 0u, 0u, qx * sub_w, qy * sub_w, sub_w, sub_w);
                if (st != S6K_OK) goto fail;
                if (coarse_ext_box != S6K_PLAN_INVALID_RES_ID && raw_ext_box != S6K_PLAN_INVALID_RES_ID) {
                    st = s6k_emit_copy_t2t(&b, raw_ext_box, (uint32_t)coarse_start_mip, 0u, 0u, 0u,
                        coarse_ext_box, 0u, 0u, qx * sub_w, qy * sub_w, sub_w, sub_w);
                    if (st != S6K_OK) goto fail;
                }
                if (coarse_emissive != S6K_PLAN_INVALID_RES_ID && raw_emissive != S6K_PLAN_INVALID_RES_ID) {
                    st = s6k_emit_copy_t2t(&b, raw_emissive, (uint32_t)coarse_start_mip, 0u, 0u, 0u,
                        coarse_emissive, 0u, 0u, qx * sub_w, qy * sub_w, sub_w, sub_w);
                    if (st != S6K_OK) goto fail;
                }
            }
        }
    }

    if (coarse_start_mip >= 0) {
        uint32_t cw = size >> (uint32_t)coarse_start_mip;
        uint32_t cmips = mip_count - (uint32_t)coarse_start_mip;
        if (has_opacity && coarse_ext_box != S6K_PLAN_INVALID_RES_ID && coarse_ext_scaled != S6K_PLAN_INVALID_RES_ID) {
            st = s6k_emit_alpha_castano_mip(&b, coarse_ext_box, coarse_ext_scaled, 0u, 0u, 0u, cw, cw,
                (uint32_t)slots->opacity_slot, alpha_cutoff, 0.5f, 4.0f, alpha_cov0);
            if (st != S6K_OK) goto fail;
        }
        if (cmips > 1u) {
            if (coarse_ext_box != S6K_PLAN_INVALID_RES_ID) {
                st = s6k_emit_mip_joint_ext_chain(&b, coarse_alb, coarse_nrm, coarse_ext_box, coarse_ext_scaled,
                    0u, 0u, 0u, 0u,
                    cw, 0u, cmips - 1u, slots->opacity_slot, alpha_cutoff, 0.5f, 4.0f, alpha_cov0,
                    normal_range, desc->linear_albedo_mips);
                if (st != S6K_OK) goto fail;
            } else {
                st = s6k_emit_mip_joint_chain(&b, coarse_alb, coarse_nrm, 0u, 0u, cw, 0u, cmips - 1u,
                    normal_range, desc->linear_albedo_mips);
                if (st != S6K_OK) goto fail;
            }
            if (coarse_emissive != S6K_PLAN_INVALID_RES_ID) {
                st = s6k_emit_pt_mip_chain(&b, coarse_emissive, cw, cw, cmips, 0u, 1);
                if (st != S6K_OK) goto fail;
            }
        }
        for (uint32_t cm = 0u; cm < cmips; ++cm) {
            uint32_t mw = s6k_max_u32(1u, cw >> cm);
            uint32_t ext_for_mip = (has_opacity && coarse_ext_scaled != S6K_PLAN_INVALID_RES_ID)
                ? coarse_ext_scaled : coarse_ext_box;
            st = s6k_emit_gltf_mip(&g, coarse_alb, coarse_nrm, ext_for_mip, coarse_emissive,
                cm, mw, 0u, 0u, (uint32_t)coarse_start_mip + cm);
            if (st != S6K_OK) goto fail;
        }
    }

    b.meta.width                = size;
    b.meta.height               = size;
    b.meta.mip_levels           = mip_count;
    b.meta.resolved_compression = fmt.resolved_comp;
    b.meta.out_format0          = fmt.fmt0;
    b.meta.out_format1          = fmt.fmt1;
    b.meta.is_compressed        = (uint8_t)fmt.is_compressed;
    b.meta.channel_mask         = slots->channel_mask;
    b.meta.emissive_mode        = slots->emissive_mode;
    b.meta.normal_range         = normal_range;
    b.meta.alpha_cutoff         = alpha_cutoff;
    b.meta.emissive_intensity   = emissive_intensity;

    st = s6k_pb_finalize(&b, out_plan);
    if (st != S6K_OK) goto fail;
    return S6K_OK;

fail:
    s6k_pb_destroy(&b);
    return st;
}

/* =========================================================================
 * Stage A Builder 3: s6k_plan_cutout_mip_chain / s6k_plan_cutout_mip_chain_full
 * ========================================================================= */
static s6k_status s6k_plan_cutout_mip_chain_impl(
    const s6k_cutout_mip_chain_desc* desc,
    int                              full_size_inputs,
    const s6k_allocator*             allocator,
    s6k_plan**                       out_plan
) {
    if (!out_plan) return S6K_ERR_INVALID_ARG;
    *out_plan = NULL;
    if (!desc || desc->struct_size != (uint32_t)sizeof(s6k_cutout_mip_chain_desc)) {
        return S6K_ERR_INVALID_ARG;
    }

    uint32_t size = desc->size ? desc->size : 2048u;
    uint32_t core_w = desc->core_w ? desc->core_w : 1024u;
    if (size < 128u || size > 4096u || !s6k_is_pow2_u32(size) || !s6k_is_pow2_u32(core_w) || core_w > size) {
        return S6K_ERR_INVALID_ARG;
    }
    if (desc->alpha_slot >= 4u) return S6K_ERR_INVALID_ARG;

    if (!isfinite(desc->alpha_cutoff) || !isfinite(desc->fallback_c0) ||
        !isfinite(desc->scale_min) || !isfinite(desc->scale_max)) {
        return S6K_ERR_INVALID_ARG;
    }
    if (desc->alpha_cutoff < 0.0f || desc->alpha_cutoff >= 1.0f ||
        desc->fallback_c0 < 0.0f || desc->fallback_c0 > 1.0f ||
        desc->scale_min < 0.0f || desc->scale_max < 0.0f) {
        return S6K_ERR_INVALID_ARG;
    }
    float alpha_cutoff = (desc->alpha_cutoff > 0.0f) ? desc->alpha_cutoff : 0.5f;
    float fallback_c0  = (desc->fallback_c0 > 0.0f) ? desc->fallback_c0 : 0.5f;
    float scale_min    = (desc->scale_min > 0.0f) ? desc->scale_min : 0.5f;
    float scale_max    = (desc->scale_max > 0.0f) ? desc->scale_max : 4.0f;
    if (scale_min <= 0.0f || scale_max <= 0.0f || scale_min > scale_max) {
        return S6K_ERR_INVALID_ARG;
    }

    {
        const s6k_external_target* tgts[4] = {
            &desc->coarse_alb_target, &desc->coarse_nrm_target,
            &desc->coarse_ext_box_target, &desc->coarse_ext_scaled_target
        };
        s6k_status ast = s6k_validate_output_aliases(tgts, 4u);
        if (ast != S6K_OK) return ast;
    }

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    s6k_plan_builder b;
    s6k_pb_init(&b, &alloc);

    uint32_t quad_count = size / core_w;
    uint32_t mip_count = s6k_log2_u32(size) + 1u;
    int is_tiled = (quad_count > 1u) ? 1 : 0;
    /* Untiled (core_w == size): raw_* only needs mip 0 (Pass 2 builds all mips on c_* with 0 AUX_SCALED). */
    uint32_t local_mips = is_tiled ? 2u : 1u;
    uint32_t coarse_start_mip = is_tiled ? 1u : 0u;
    uint32_t cw = size >> coarse_start_mip;
    uint32_t cmips = mip_count - coarse_start_mip;

    uint32_t l_alb    = desc->coarse_alb_target.layer;
    uint32_t l_nrm    = desc->coarse_nrm_target.layer;
    uint32_t l_ext    = desc->coarse_ext_box_target.layer;
    uint32_t l_ext_sc = desc->coarse_ext_scaled_target.layer;

    uint32_t usage = S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC | S6K_RES_USAGE_COPY_DST;
    uint32_t in_usage = S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_SRC;
    uint32_t in_alb = S6K_PLAN_INVALID_RES_ID, in_nrm = S6K_PLAN_INVALID_RES_ID, in_ext = S6K_PLAN_INVALID_RES_ID;
    uint32_t raw_alb = 0u, raw_nrm = 0u, raw_ext_box = 0u;
    uint32_t c_alb = 0u, c_nrm = 0u, c_ext_box = 0u, c_ext_sc = 0u;

    if (full_size_inputs && is_tiled) {
        /* Distinct full-size (size x size, mip 0) external inputs cropped per quadrant into internal tile scratch. */
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_INPUT_TEX0, S6K_TEX_FMT_RGBA8_UNORM,
            size, size, 1u, 1u, in_usage, 1u, 0u, 0u, S6K_EXT_SLOT_IN0, S6K_UPLOAD_NONE, NULL, &in_alb);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_INPUT_TEX1, S6K_TEX_FMT_RGBA8_UNORM,
            size, size, 1u, 1u, in_usage, 1u, 0u, 0u, S6K_EXT_SLOT_IN1, S6K_UPLOAD_NONE, NULL, &in_nrm);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_INPUT_TEX2, S6K_TEX_FMT_RGBA8_UNORM,
            size, size, 1u, 1u, in_usage, 1u, 0u, 0u, S6K_EXT_SLOT_IN2, S6K_UPLOAD_NONE, NULL, &in_ext);
        if (st != S6K_OK) goto fail;

        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_WORK0, S6K_TEX_FMT_RGBA8_UNORM,
            core_w, core_w, 1u, local_mips, usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &raw_alb);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_WORK1, S6K_TEX_FMT_RGBA8_UNORM,
            core_w, core_w, 1u, local_mips, usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &raw_nrm);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_AUX_BOX, S6K_TEX_FMT_RGBA8_UNORM,
            core_w, core_w, 1u, local_mips, usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &raw_ext_box);
        if (st != S6K_OK) goto fail;
    } else {
        uint32_t raw_usage = (full_size_inputs && !is_tiled) ? in_usage : usage;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_WORK0, S6K_TEX_FMT_RGBA8_UNORM,
            core_w, core_w, 1u, local_mips, raw_usage, 1u, 0u, 0u, S6K_EXT_SLOT_IN0, S6K_UPLOAD_NONE, NULL, &raw_alb);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_WORK1, S6K_TEX_FMT_RGBA8_UNORM,
            core_w, core_w, 1u, local_mips, raw_usage, 1u, 0u, 0u, S6K_EXT_SLOT_IN1, S6K_UPLOAD_NONE, NULL, &raw_nrm);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_AUX_BOX, S6K_TEX_FMT_RGBA8_UNORM,
            core_w, core_w, 1u, local_mips, raw_usage, 1u, 0u, 0u, S6K_EXT_SLOT_IN2, S6K_UPLOAD_NONE, NULL, &raw_ext_box);
        if (st != S6K_OK) goto fail;
    }

    st = s6k_add_tex_res(&b,
        (desc->coarse_alb_target.array_layers > 1u || l_alb > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_COARSE0, S6K_TEX_FMT_RGBA8_UNORM,
        cw, cw, 1u, cmips, usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT0, S6K_UPLOAD_NONE, &desc->coarse_alb_target, &c_alb);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b,
        (desc->coarse_nrm_target.array_layers > 1u || l_nrm > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_COARSE1, S6K_TEX_FMT_RGBA8_UNORM,
        cw, cw, 1u, cmips, usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT1, S6K_UPLOAD_NONE, &desc->coarse_nrm_target, &c_nrm);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b,
        (desc->coarse_ext_box_target.array_layers > 1u || l_ext > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_COARSE_EXT_BOX, S6K_TEX_FMT_RGBA8_UNORM,
        cw, cw, 1u, cmips, usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT2, S6K_UPLOAD_NONE, &desc->coarse_ext_box_target, &c_ext_box);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b,
        (desc->coarse_ext_scaled_target.array_layers > 1u || l_ext_sc > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_COARSE_EXT_SCALED, S6K_TEX_FMT_RGBA8_UNORM,
        cw, cw, 1u, cmips, usage, 1u, 1u, 0u, S6K_EXT_SLOT_OUT3, S6K_UPLOAD_NONE, &desc->coarse_ext_scaled_target, &c_ext_sc);
    if (st != S6K_OK) goto fail;

    uint32_t hist_id = 0u, scale_id = 0u;
    st = s6k_ensure_alpha_bufs(&b, &hist_id, &scale_id);
    if (st != S6K_OK) goto fail;
    st = s6k_emit_clear_buf(&b, hist_id, 0u, S6K_ALPHA_HIST_BYTES);
    if (st != S6K_OK) goto fail;

    for (uint32_t qy = 0u; qy < quad_count; ++qy) {
        for (uint32_t qx = 0u; qx < quad_count; ++qx) {
            if (full_size_inputs && is_tiled) {
                st = s6k_emit_copy_t2t(&b, in_alb, 0u, 0u, qx * core_w, qy * core_w, raw_alb, 0u, 0u, 0u, 0u, core_w, core_w);
                if (st != S6K_OK) goto fail;
                st = s6k_emit_copy_t2t(&b, in_nrm, 0u, 0u, qx * core_w, qy * core_w, raw_nrm, 0u, 0u, 0u, 0u, core_w, core_w);
                if (st != S6K_OK) goto fail;
                st = s6k_emit_copy_t2t(&b, in_ext, 0u, 0u, qx * core_w, qy * core_w, raw_ext_box, 0u, 0u, 0u, 0u, core_w, core_w);
                if (st != S6K_OK) goto fail;
            }
            st = s6k_emit_alpha_ref_mip0(&b, raw_ext_box, core_w, core_w, desc->alpha_slot, alpha_cutoff);
            if (st != S6K_OK) goto fail;
            if (local_mips > 1u) {
                st = s6k_emit_mip_joint_ext_chain(&b, raw_alb, raw_nrm, raw_ext_box,
                    S6K_PLAN_INVALID_RES_ID, 0u, 0u, 0u, 0u,
                    core_w, 0u, local_mips - 1u, (int32_t)desc->alpha_slot, alpha_cutoff, scale_min, scale_max, fallback_c0,
                    1.0f, 0u);
                if (st != S6K_OK) goto fail;
            }
            uint32_t sub_w = core_w >> coarse_start_mip;
            st = s6k_emit_copy_t2t(&b, raw_alb, coarse_start_mip, 0u, 0u, 0u, c_alb, 0u, l_alb, qx * sub_w, qy * sub_w, sub_w, sub_w);
            if (st != S6K_OK) goto fail;
            st = s6k_emit_copy_t2t(&b, raw_nrm, coarse_start_mip, 0u, 0u, 0u, c_nrm, 0u, l_nrm, qx * sub_w, qy * sub_w, sub_w, sub_w);
            if (st != S6K_OK) goto fail;
            st = s6k_emit_copy_t2t(&b, raw_ext_box, coarse_start_mip, 0u, 0u, 0u, c_ext_box, 0u, l_ext, qx * sub_w, qy * sub_w, sub_w, sub_w);
            if (st != S6K_OK) goto fail;
        }
    }

    st = s6k_emit_alpha_castano_mip(&b, c_ext_box, c_ext_sc, l_ext, l_ext_sc, 0u, cw, cw,
        desc->alpha_slot, alpha_cutoff, scale_min, scale_max, fallback_c0);
    if (st != S6K_OK) goto fail;
    st = s6k_emit_mip_joint_ext_chain(&b, c_alb, c_nrm, c_ext_box, c_ext_sc,
        l_alb, l_nrm, l_ext, l_ext_sc,
        cw, 0u, cmips - 1u, (int32_t)desc->alpha_slot, alpha_cutoff, scale_min, scale_max, fallback_c0,
        1.0f, 0u);
    if (st != S6K_OK) goto fail;

    b.meta.width        = size;
    b.meta.height       = size;
    b.meta.mip_levels   = mip_count;
    b.meta.alpha_cutoff = alpha_cutoff;

    st = s6k_pb_finalize(&b, out_plan);
    if (st != S6K_OK) goto fail;
    return S6K_OK;

fail:
    s6k_pb_destroy(&b);
    return st;
}

S6K_API s6k_status s6k_plan_cutout_mip_chain(
    const s6k_cutout_mip_chain_desc* desc,
    const s6k_allocator*             allocator,
    s6k_plan**                       out_plan
) {
    return s6k_plan_cutout_mip_chain_impl(desc, 0, allocator, out_plan);
}

S6K_API s6k_status s6k_plan_cutout_mip_chain_full(
    const s6k_cutout_mip_chain_desc* desc,
    const s6k_allocator*             allocator,
    s6k_plan**                       out_plan
) {
    return s6k_plan_cutout_mip_chain_impl(desc, 1, allocator, out_plan);
}

/* =========================================================================
 * Stage A Builder 4: s6k_plan_pack_aux
 * ========================================================================= */
S6K_API s6k_status s6k_plan_pack_aux(
    const s6k_preset*        preset,
    const s6k_pack_aux_desc* desc,
    const s6k_allocator*     allocator,
    s6k_plan**               out_plan
) {
    if (!out_plan) return S6K_ERR_INVALID_ARG;
    *out_plan = NULL;
    if (!preset || !desc || desc->struct_size != (uint32_t)sizeof(s6k_pack_aux_desc)) return S6K_ERR_INVALID_ARG;
    if (!preset->has_ntcb && !preset->has_ncap) return S6K_ERR_UNSUPPORTED_LEGACY_CORE;

    uint32_t size = desc->size ? desc->size : 1024u;
    if (size < 64u || size > 4096u || !s6k_is_pow2_u32(size)) return S6K_ERR_INVALID_ARG;

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    s6k_plan_builder b;
    s6k_pb_init(&b, &alloc);

    uint32_t out_id = 0u, prev_id = S6K_PLAN_INVALID_RES_ID;
    uint32_t dst_layer = desc->dst_aux.layer;
    st = s6k_add_tex_res(&b, (desc->dst_aux.array_layers > 1u || dst_layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_OUTPUT_TEX0, S6K_TEX_FMT_RGBA8_UNORM, size, size, 1u, 1u,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC | S6K_RES_USAGE_COPY_DST,
        1u, 1u, 0u, S6K_EXT_SLOT_OUT0, S6K_UPLOAD_NONE, &desc->dst_aux, &out_id);
    if (st != S6K_OK) goto fail;

    if (desc->has_prev_aux && (desc->aux_flags & 1u) == 0u) {
        st = s6k_add_tex_res(&b, (desc->src_prev_aux.array_layers > 1u || desc->src_prev_aux.layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
            S6K_ROLE_INPUT_TEX0, S6K_TEX_FMT_RGBA8_UNORM, size, size, 1u, 1u,
            S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_SRC,
            1u, 0u, 0u, S6K_EXT_SLOT_IN0, S6K_UPLOAD_NONE, &desc->src_prev_aux, &prev_id);
        if (st != S6K_OK) goto fail;
    }

    int is_ntc = preset->has_ntcb ? 1 : 0;
    uint32_t seed = preset->seed + desc->seed_offset;
    int use_quads = (size > S6K_QUAD_CORE);
    uint32_t core_w = use_quads ? S6K_QUAD_CORE : size;
    uint32_t quad_count = use_quads ? (size / core_w) : 1u;

    if (is_ntc) {
        s6k_ntc_plan_res ntc_res;
        st = s6k_prepare_ntc_plan_res(&b, preset, &ntc_res);
        if (st != S6K_OK) goto fail;
        for (uint32_t qy = 0u; qy < quad_count; ++qy) {
            for (uint32_t qx = 0u; qx < quad_count; ++qx) {
                uint32_t tile_st = 0u;
                int32_t sox = 0, soy = 0;
                st = s6k_emit_ntc_tile_state(&b, preset, &ntc_res, size, core_w,
                    (int32_t)(qx * core_w), (int32_t)(qy * core_w), use_quads, seed, 1.0f,
                    0, &tile_st, &sox, &soy);
                if (st != S6K_OK) goto fail;
                st = s6k_emit_nca_pack_aux(&b, 0u, 1u, ntc_res.pbr_hdr_id, tile_st,
                    prev_id, desc->src_prev_aux.layer, out_id, dst_layer, core_w,
                    desc->channel_mode, desc->aux_flags, desc->slot_override,
                    sox, soy, (int32_t)(qx * core_w), (int32_t)(qy * core_w));
                if (st != S6K_OK) goto fail;
            }
        }
    } else {
        uint32_t w_id = 0u, st_glob = 0u;
        st = s6k_add_buf_res(&b, S6K_ROLE_NCA_WEIGHTS, (uint64_t)preset->ncap.gpu_weights_count * 4u,
            S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
            S6K_UPLOAD_PRESET_NCA_WEIGHTS, S6K_ACCESS_SRV_COMPUTE, &w_id);
        if (st != S6K_OK) goto fail;
        st = s6k_emit_nca_global_pyramid(&b, &preset->ncap, w_id, s6k_min_u32(size, 1024u), seed, &st_glob);
        if (st != S6K_OK) goto fail;
        if (!use_quads) {
            st = s6k_emit_nca_pack_aux(&b, preset->ncap.hidden_h, preset->ncap.num_levels, w_id, st_glob,
                prev_id, desc->src_prev_aux.layer, out_id, dst_layer, size,
                desc->channel_mode, desc->aux_flags, desc->slot_override, 0, 0, 0, 0);
            if (st != S6K_OK) goto fail;
        } else {
            for (uint32_t qy = 0u; qy < quad_count; ++qy) {
                for (uint32_t qx = 0u; qx < quad_count; ++qx) {
                    uint32_t tile_st = 0u;
                    int32_t halo = 0;
                    st = s6k_emit_nca_highres_tile(&b, &preset->ncap, w_id, st_glob,
                        S6K_PLAN_INVALID_RES_ID, 0u, S6K_PLAN_INVALID_RES_ID, 0u,
                        size, core_w, qx, qy, 0, 0, seed, 1.0f, &tile_st, &halo);
                    if (st != S6K_OK) goto fail;
                    st = s6k_emit_nca_pack_aux(&b, preset->ncap.hidden_h, preset->ncap.num_levels, w_id, tile_st,
                        prev_id, desc->src_prev_aux.layer, out_id, dst_layer, core_w,
                        desc->channel_mode, desc->aux_flags, desc->slot_override,
                        halo, halo, (int32_t)(qx * core_w), (int32_t)(qy * core_w));
                    if (st != S6K_OK) goto fail;
                }
            }
        }
    }

    b.meta.width = size;
    b.meta.height = size;
    b.meta.mip_levels = 1u;
    b.meta.out_format0 = S6K_TEX_FMT_RGBA8_UNORM;
    st = s6k_pb_finalize(&b, out_plan);
    if (st != S6K_OK) goto fail;
    return S6K_OK;

fail:
    s6k_pb_destroy(&b);
    return st;
}

/* =========================================================================
 * Stage A Builder 5: s6k_plan_encode_rgba8 (Single & Pair)
 * ========================================================================= */
S6K_API s6k_status s6k_plan_encode_rgba8(
    const s6k_encode_rgba8_desc* desc,
    const s6k_allocator*         allocator,
    s6k_plan**                   out_plan
) {
    if (!out_plan) return S6K_ERR_INVALID_ARG;
    *out_plan = NULL;
    if (!desc ||
        (desc->struct_size != (uint32_t)sizeof(s6k_encode_rgba8_desc) &&
         desc->struct_size != S6K_ENCODE_RGBA8_DESC_SIZE_V70)) {
        return S6K_ERR_INVALID_ARG;
    }
    s6k_encode_rgba8_desc local_desc;
    memset(&local_desc, 0, sizeof(local_desc));
    memcpy(&local_desc, desc, desc->struct_size);
    local_desc.struct_size = (uint32_t)sizeof(s6k_encode_rgba8_desc);
    desc = &local_desc;
    if (desc->width < 4u || desc->height < 4u) return S6K_ERR_INVALID_ARG;

    if (desc->is_pair) {
        const s6k_external_target* tgts[2] = { &desc->dst0, &desc->dst1 };
        s6k_status ast = s6k_validate_output_aliases(tgts, 2u);
        if (ast != S6K_OK) return ast;
    }

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    s6k_plan_builder b;
    s6k_pb_init(&b, &alloc);

    uint32_t max_d = s6k_max_u32(desc->width, desc->height);
    uint32_t mip_count = desc->generate_mips ? (s6k_log2_u32(max_d) + 1u) : 1u;
    s6k_tex_format_t fmt0 = desc->dst_format0 ? desc->dst_format0 : S6K_TEX_FMT_BC7_RGBA_UNORM;
    s6k_tex_format_t fmt1 = desc->dst_format1 ? desc->dst_format1 : (desc->bc5_tex1 ? S6K_TEX_FMT_BC5_RG_UNORM : S6K_TEX_FMT_BC7_RGBA_UNORM);

    uint32_t src0_id = 0u, src1_id = S6K_PLAN_INVALID_RES_ID;
    uint32_t dst0_id = 0u, dst1_id = S6K_PLAN_INVALID_RES_ID;

    st = s6k_add_tex_res(&b, (desc->src0.array_layers > 1u || desc->src0.layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_INPUT_TEX0, S6K_TEX_FMT_RGBA8_UNORM, desc->width, desc->height, 1u, mip_count,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC,
        1u, 0u, 0u, S6K_EXT_SLOT_IN0, S6K_UPLOAD_NONE, &desc->src0, &src0_id);
    if (st != S6K_OK) goto fail;

    st = s6k_add_tex_res(&b, (desc->dst0.array_layers > 1u || desc->dst0.layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_OUTPUT_TEX0, fmt0, desc->width, desc->height, 1u, mip_count,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_COPY_SRC,
        1u, 1u, desc->is_srgb0, S6K_EXT_SLOT_OUT0, S6K_UPLOAD_NONE, &desc->dst0, &dst0_id);
    if (st != S6K_OK) goto fail;

    if (desc->is_pair) {
        st = s6k_add_tex_res(&b, (desc->src1.array_layers > 1u || desc->src1.layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
            S6K_ROLE_INPUT_TEX1, S6K_TEX_FMT_RGBA8_UNORM, desc->width, desc->height, 1u, mip_count,
            S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC,
            1u, 0u, 0u, S6K_EXT_SLOT_IN1, S6K_UPLOAD_NONE, &desc->src1, &src1_id);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, (desc->dst1.array_layers > 1u || desc->dst1.layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
            S6K_ROLE_OUTPUT_TEX1, fmt1, desc->width, desc->height, 1u, mip_count,
            S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_COPY_SRC,
            1u, 1u, desc->is_srgb1, S6K_EXT_SLOT_OUT1, S6K_UPLOAD_NONE, &desc->dst1, &dst1_id);
        if (st != S6K_OK) goto fail;
    }

    if (desc->generate_mips && mip_count > 1u) {
        st = s6k_emit_pt_mip_chain(&b, src0_id, desc->width, desc->height, mip_count, desc->src0.layer, desc->is_srgb0);
        if (st != S6K_OK) goto fail;
        if (desc->is_pair) {
            st = s6k_emit_pt_mip_chain(&b, src1_id, desc->width, desc->height, mip_count, desc->src1.layer, desc->is_srgb1);
            if (st != S6K_OK) goto fail;
        }
    }

    int is_comp = s6k_fmt_is_compressed(fmt0);
    for (uint32_t m = 0u; m < mip_count; ++m) {
        uint32_t mw = s6k_max_u32(1u, desc->width >> m);
        uint32_t mh = s6k_max_u32(1u, desc->height >> m);
        if (is_comp) {
            s6k_bcn_upload_opts bo;
            memset(&bo, 0, sizeof(bo));
            bo.src0_id         = src0_id;
            bo.src0_mip        = m;
            bo.src0_layer      = desc->src0.layer;
            bo.src1_id         = desc->is_pair ? src1_id : S6K_PLAN_INVALID_RES_ID;
            bo.src1_mip        = m;
            bo.src1_layer      = desc->src1.layer;
            bo.dst0_id         = dst0_id;
            bo.dst0_mip        = m;
            bo.dst0_layer      = desc->dst0.layer;
            bo.dst0_fmt        = fmt0;
            bo.dst1_id         = desc->is_pair ? dst1_id : S6K_PLAN_INVALID_RES_ID;
            bo.dst1_mip        = m;
            bo.dst1_layer      = desc->dst1.layer;
            bo.dst1_fmt        = fmt1;
            bo.src_w           = mw;
            bo.src_h           = mh;
            bo.bc5_normals      = desc->bc5_tex1;
            bo.enable_mode5     = desc->enable_mode5_tex1;
            bo.tex0_color_alpha = desc->bc7_color_alpha_tex0 ? 1 : 0;
            bo.uniform_weights  = desc->uniform_weights;
            bo.normal_weighted  = desc->normal_weighted_tex1;
            st = s6k_emit_bcn_upload(&b, &bo);
            if (st != S6K_OK) goto fail;
        } else {
            st = s6k_emit_copy_t2t(&b, src0_id, m, desc->src0.layer, 0u, 0u, dst0_id, m, desc->dst0.layer, 0u, 0u, mw, mh);
            if (st != S6K_OK) goto fail;
            if (desc->is_pair) {
                st = s6k_emit_copy_t2t(&b, src1_id, m, desc->src1.layer, 0u, 0u, dst1_id, m, desc->dst1.layer, 0u, 0u, mw, mh);
                if (st != S6K_OK) goto fail;
            }
        }
    }

    b.meta.width         = desc->width;
    b.meta.height        = desc->height;
    b.meta.mip_levels    = mip_count;
    b.meta.out_format0   = fmt0;
    b.meta.out_format1   = desc->is_pair ? fmt1 : S6K_TEX_FMT_NONE;
    b.meta.is_compressed = (uint8_t)is_comp;

    st = s6k_pb_finalize(&b, out_plan);
    if (st != S6K_OK) goto fail;
    return S6K_OK;

fail:
    s6k_pb_destroy(&b);
    return st;
}

/* =========================================================================
 * Stage A Builder 6: s6k_plan_encode_astc
 * ========================================================================= */
S6K_API s6k_status s6k_plan_encode_astc(
    const s6k_encode_astc_desc* desc,
    const s6k_allocator*        allocator,
    s6k_plan**                  out_plan
) {
    if (!out_plan) return S6K_ERR_INVALID_ARG;
    *out_plan = NULL;
    if (!desc || desc->struct_size != (uint32_t)sizeof(s6k_encode_astc_desc)) return S6K_ERR_INVALID_ARG;
    if (desc->width < 4u || desc->height < 4u || (desc->width & 3u) != 0u || (desc->height & 3u) != 0u) {
        return S6K_ERR_INVALID_ARG;
    }
    if (desc->skip_tex0 && desc->skip_tex1) return S6K_ERR_INVALID_ARG;

    if (!desc->skip_tex0 && !desc->skip_tex1) {
        const s6k_external_target* tgts[2] = { &desc->dst0, &desc->dst1 };
        s6k_status ast = s6k_validate_output_aliases(tgts, 2u);
        if (ast != S6K_OK) return ast;
    }

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    s6k_plan_builder b;
    s6k_pb_init(&b, &alloc);

    uint32_t max_d = s6k_max_u32(desc->width, desc->height);
    uint32_t mip_count = desc->generate_mips ? (s6k_log2_u32(max_d) + 1u) : 1u;
    uint32_t src0_id = S6K_PLAN_INVALID_RES_ID, src1_id = S6K_PLAN_INVALID_RES_ID;
    uint32_t dst0_id = S6K_PLAN_INVALID_RES_ID, dst1_id = S6K_PLAN_INVALID_RES_ID;
    s6k_tex_format_t astc_fmt = S6K_TEX_FMT_ASTC_4X4_UNORM;

    if (!desc->skip_tex0) {
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_INPUT_TEX0, S6K_TEX_FMT_RGBA8_UNORM,
            desc->width, desc->height, 1u, mip_count, S6K_RES_USAGE_SRV, 1u, 0u, 0u, S6K_EXT_SLOT_IN0, S6K_UPLOAD_NONE, &desc->src0, &src0_id);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_OUTPUT_TEX0, astc_fmt,
            desc->width, desc->height, 1u, mip_count, S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_COPY_SRC,
            1u, 1u, desc->is_srgb0, S6K_EXT_SLOT_OUT0, S6K_UPLOAD_NONE, &desc->dst0, &dst0_id);
        if (st != S6K_OK) goto fail;
    }
    if (!desc->skip_tex1) {
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_INPUT_TEX1, S6K_TEX_FMT_RGBA8_UNORM,
            desc->width, desc->height, 1u, mip_count, S6K_RES_USAGE_SRV, 1u, 0u, 0u, S6K_EXT_SLOT_IN1, S6K_UPLOAD_NONE, &desc->src1, &src1_id);
        if (st != S6K_OK) goto fail;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_OUTPUT_TEX1, astc_fmt,
            desc->width, desc->height, 1u, mip_count, S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_COPY_SRC,
            1u, 1u, 0u, S6K_EXT_SLOT_OUT1, S6K_UPLOAD_NONE, &desc->dst1, &dst1_id);
        if (st != S6K_OK) goto fail;
    }

    for (uint32_t m = 0u; m < mip_count; ++m) {
        uint32_t mw = s6k_max_u32(1u, desc->width >> m);
        uint32_t mh = s6k_max_u32(1u, desc->height >> m);
        s6k_bcn_upload_opts bo;
        memset(&bo, 0, sizeof(bo));
        bo.src0_id         = src0_id;
        bo.src0_mip        = m;
        bo.src0_layer      = desc->src0.layer;
        bo.src1_id         = src1_id;
        bo.src1_mip        = m;
        bo.src1_layer      = desc->src1.layer;
        bo.dst0_id         = dst0_id;
        bo.dst0_mip        = m;
        bo.dst0_layer      = desc->dst0.layer;
        bo.dst0_fmt        = astc_fmt;
        bo.dst1_id         = dst1_id;
        bo.dst1_mip        = m;
        bo.dst1_layer      = desc->dst1.layer;
        bo.dst1_fmt        = astc_fmt;
        bo.src_w           = mw;
        bo.src_h           = mh;
        bo.enable_mode5    = desc->dual_plane_tex1;
        bo.normal_weighted = desc->normal_weighted_tex1;
        st = s6k_emit_bcn_upload(&b, &bo);
        if (st != S6K_OK) goto fail;
    }

    b.meta.width                = desc->width;
    b.meta.height               = desc->height;
    b.meta.mip_levels           = mip_count;
    b.meta.resolved_compression = S6K_COMPRESS_ASTC;
    b.meta.out_format0          = !desc->skip_tex0 ? astc_fmt : S6K_TEX_FMT_NONE;
    b.meta.out_format1          = !desc->skip_tex1 ? astc_fmt : S6K_TEX_FMT_NONE;
    b.meta.is_compressed        = 1u;

    st = s6k_pb_finalize(&b, out_plan);
    if (st != S6K_OK) goto fail;
    return S6K_OK;

fail:
    s6k_pb_destroy(&b);
    return st;
}

/* Exact IEEE-754 f64 remainder normalized to [0, uv_repeat) with +0.0f sign normalization
 * (preserves exact remainder even at large magnitudes like 2^56 mod 3 == 1). */
static float s6k_wrap_offset_f32(float v, float uv_repeat) {
    double p = (double)uv_repeat;
    double r = fmod((double)v, p);
    if (r < 0.0) r += p;
    if (r >= p || r < 0.0) r = 0.0;
    float rf = (r == 0.0) ? 0.0f : (float)r;
    if (rf >= uv_repeat || rf < 0.0f) rf = 0.0f;
    return rf;
}

/* =========================================================================
 * Stage A Builder 7: s6k_plan_antirepeat (blend + flow)
 * ========================================================================= */
S6K_API s6k_status s6k_plan_antirepeat(
    const s6k_antirepeat_desc* desc,
    const s6k_allocator*       allocator,
    s6k_plan**                 out_plan
) {
    if (!out_plan) return S6K_ERR_INVALID_ARG;
    *out_plan = NULL;
    if (!desc || desc->struct_size != (uint32_t)sizeof(s6k_antirepeat_desc)) return S6K_ERR_INVALID_ARG;
    if (desc->out_w < 64u || desc->out_h < 64u || desc->src_w == 0u || desc->src_h == 0u) return S6K_ERR_INVALID_ARG;
    if (!isfinite(desc->scale) || (!desc->has_seed_u32 && !isfinite(desc->seed)) ||
        !isfinite(desc->tile_offset[0]) || !isfinite(desc->tile_offset[1]) ||
        !isfinite(desc->mean_alb[0]) || !isfinite(desc->mean_alb[1]) || !isfinite(desc->mean_alb[2]) ||
        !isfinite(desc->contrast_preserve) || !isfinite(desc->mean_rough) ||
        !isfinite(desc->wrap_period) || !isfinite(desc->height_sharpen) ||
        !isfinite(desc->uv_repeat) || !isfinite(desc->normal_range) || !isfinite(desc->flow_strength)) {
        return S6K_ERR_INVALID_ARG;
    }
    if (((uint32_t)desc->value_mask & ~S6K_AR_VAL_ALL) != 0u) {
        return S6K_ERR_INVALID_ARG;
    }
    if (desc->scale < 0.0f || desc->uv_repeat < 0.0f || desc->wrap_period < 0.0f || desc->normal_range < 0.0f ||
        (desc->uv_repeat > 0.0f && desc->uv_repeat < 1e-4f) ||
        (double)desc->wrap_period > S6K_AR_MAX_WRAP_PERIOD) {
        return S6K_ERR_INVALID_ARG;
    }
    if (((desc->value_mask & S6K_AR_VAL_CONTRAST_PRESERVE) != 0u && desc->contrast_preserve < 0.0f) ||
        ((desc->value_mask & S6K_AR_VAL_MEAN_ROUGH)        != 0u && desc->mean_rough        < 0.0f) ||
        ((desc->value_mask & S6K_AR_VAL_HEIGHT_SHARPEN)    != 0u && desc->height_sharpen    < 0.0f) ||
        ((desc->value_mask & S6K_AR_VAL_MEAN_ALB)          != 0u &&
            (desc->mean_alb[0] < 0.0f || desc->mean_alb[1] < 0.0f || desc->mean_alb[2] < 0.0f))) {
        return S6K_ERR_INVALID_ARG;
    }

    {
        const s6k_external_target* tgts[2] = { &desc->dst0, &desc->dst1 };
        s6k_status ast = s6k_validate_output_aliases(tgts, 2u);
        if (ast != S6K_OK) return ast;
    }

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    s6k_plan_builder b;
    s6k_pb_init(&b, &alloc);

    float rot_code = 0.0f;
    int needs_flow = 0;
    switch (desc->rotate_mode) {
        case S6K_AR_ROT_NONE: rot_code = 0.0f; break;
        case S6K_AR_ROT_90:   rot_code = 2.0f; break;
        case S6K_AR_ROT_FREE: rot_code = 3.0f; break;
        case S6K_AR_ROT_FLOW: rot_code = 4.0f; needs_flow = 1; break;
        default: return S6K_ERR_INVALID_ARG;
    }
    /* M11: select cs_antirepeat_flow strictly when rotate_mode requires flow (not merely because has_flow_tex is set). */
    int use_flow = needs_flow ? 1 : 0;

    s6k_tex_format_t sfmt0 = desc->src_format0 ? desc->src_format0 : S6K_TEX_FMT_RGBA8_UNORM;
    s6k_tex_format_t sfmt1 = desc->src_format1 ? desc->src_format1 : S6K_TEX_FMT_RGBA8_UNORM;

    uint32_t in0_id = 0u, in1_id = 0u, out0_id = 0u, out1_id = 0u, flow_id = S6K_PLAN_INVALID_RES_ID;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_INPUT_TEX0, sfmt0, desc->src_w, desc->src_h, 1u, 1u,
        S6K_RES_USAGE_SRV, 1u, 0u, 0u, S6K_EXT_SLOT_IN0, S6K_UPLOAD_NONE, &desc->src0, &in0_id);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_INPUT_TEX1, sfmt1, desc->src_w, desc->src_h, 1u, 1u,
        S6K_RES_USAGE_SRV, 1u, 0u, 0u, S6K_EXT_SLOT_IN1, S6K_UPLOAD_NONE, &desc->src1, &in1_id);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_ANTIREPEAT_OUT0, S6K_TEX_FMT_RGBA8_UNORM, desc->out_w, desc->out_h, 1u, 1u,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC | S6K_RES_USAGE_COPY_DST,
        1u, 1u, 0u, S6K_EXT_SLOT_OUT0, S6K_UPLOAD_NONE, &desc->dst0, &out0_id);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_ANTIREPEAT_OUT1, S6K_TEX_FMT_RGBA8_UNORM, desc->out_w, desc->out_h, 1u, 1u,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC | S6K_RES_USAGE_COPY_DST,
        1u, 1u, 0u, S6K_EXT_SLOT_OUT1, S6K_UPLOAD_NONE, &desc->dst1, &out1_id);
    if (st != S6K_OK) goto fail;

    uint32_t fw = desc->flow_w ? desc->flow_w : 1u;
    uint32_t fh = desc->flow_h ? desc->flow_h : 1u;
    if (use_flow) {
        if (desc->has_flow_tex) {
            st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_FLOW_FIELD, S6K_TEX_FMT_RGBA8_UNORM, fw, fh, 1u, 1u,
                S6K_RES_USAGE_SRV, 1u, 0u, 0u, S6K_EXT_SLOT_IN2, S6K_UPLOAD_NONE, &desc->flow_tex, &flow_id);
        } else {
            fw = 1u; fh = 1u;
            st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_FLOW_FIELD, S6K_TEX_FMT_RGBA8_UNORM, 1u, 1u, 1u, 1u,
                S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
                0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NEUTRAL_FLOW_1X1, NULL, &flow_id);
        }
        if (st != S6K_OK) goto fail;
    }

    float nr = (desc->normal_range <= 0.0f) ? 1.0f : desc->normal_range;
    if (nr < 0.05f) nr = 0.05f;
    if (nr > 1.0f)  nr = 1.0f;
    float nr_param = (nr < 0.9999f) ? nr : 0.0f;

    float scale = (desc->scale > 0.0f) ? desc->scale : 4.0f;
    float uv_repeat = (desc->uv_repeat > 0.0f) ? desc->uv_repeat : 1.0f;
    float wrap_period = desc->wrap_period;
    /* M09 + N4d: seamless even hex-lattice snap (effectiveScale * effUvRepeat == 2 * wrapPeriod).
     * Enforce MIN_HEX_SCALE = 1e-4 and exact f32 integer wrap_period <= 2^24 (16,777,216). */
    if (desc->seamless) {
        if (desc->rotate_mode <= S6K_AR_ROT_90) {
            double ur = floor((double)uv_repeat + 0.5);
            if (ur < 1.0) ur = 1.0;
            if (!isfinite(ur) || ur > S6K_AR_MAX_WRAP_PERIOD) {
                st = S6K_ERR_INVALID_ARG;
                goto fail;
            }
            uv_repeat = (float)ur;
        }
        double min_wp = ceil((double)uv_repeat * 5e-5);
        if (min_wp < 1.0) min_wp = 1.0;
        double wp_d = 0.0;
        if (wrap_period > 0.0f) {
            wp_d = floor((double)wrap_period + 0.5);
            if (wp_d < 1.0) wp_d = 1.0;
            if (!isfinite(wp_d) || wp_d > S6K_AR_MAX_WRAP_PERIOD ||
                ((2.0 * wp_d) / (double)uv_repeat) < 1e-4) {
                st = S6K_ERR_INVALID_ARG;
                goto fail;
            }
        } else {
            wp_d = floor(((double)scale * (double)uv_repeat) * 0.5 + 0.5);
            if (wp_d < min_wp) wp_d = min_wp;
            if (!isfinite(wp_d) || wp_d > S6K_AR_MAX_WRAP_PERIOD) {
                st = S6K_ERR_INVALID_ARG;
                goto fail;
            }
        }
        double sc_d = (2.0 * wp_d) / (double)uv_repeat;
        if (!isfinite(sc_d) || sc_d < 1e-4 || sc_d > (double)FLT_MAX) {
            st = S6K_ERR_INVALID_ARG;
            goto fail;
        }
        wrap_period = (float)wp_d;
        scale = (float)sc_d;
        if (!isfinite(wrap_period) || !isfinite(scale) || scale < 1e-4f ||
            !isfinite(uv_repeat) || uv_repeat < 1e-4f) {
            st = S6K_ERR_INVALID_ARG;
            goto fail;
        }
    }

    /* S2 + F4b: Exact IEEE-754 fmod canonicalization modulo uv_repeat when seamless (preserves non-seamless verbatim). */
    float off_x = desc->tile_offset[0];
    float off_y = desc->tile_offset[1];
    if (desc->seamless && wrap_period > 0.0f) {
        off_x = s6k_wrap_offset_f32(off_x, uv_repeat);
        off_y = s6k_wrap_offset_f32(off_y, uv_repeat);
    }

    /* M13: raw uint32 seed bits in u[5] (asuint(u_live.p1.y) in shader). */
    uint32_t seed_u32 = 0u;
    if (desc->has_seed_u32) {
        seed_u32 = desc->seed_u32;
    } else {
        double sd = fmod(floor((double)desc->seed), 4294967296.0);
        if (sd < 0.0) sd += 4294967296.0;
        seed_u32 = (uint32_t)sd;
    }

    /* N1: Honor explicit 0.0f (and signed flow_strength) when corresponding value_mask bit is set. */
    float contrast = ((desc->value_mask & S6K_AR_VAL_CONTRAST_PRESERVE) != 0u)
        ? desc->contrast_preserve
        : ((desc->contrast_preserve > 0.0f) ? desc->contrast_preserve : 0.85f);
    float mean_rgh = ((desc->value_mask & S6K_AR_VAL_MEAN_ROUGH) != 0u)
        ? desc->mean_rough
        : ((desc->mean_rough > 0.0f) ? desc->mean_rough : 0.65f);
    float h_sharp = ((desc->value_mask & S6K_AR_VAL_HEIGHT_SHARPEN) != 0u)
        ? desc->height_sharpen
        : ((desc->height_sharpen > 0.0f) ? desc->height_sharpen : 0.85f);
    float flow_str = ((desc->value_mask & S6K_AR_VAL_FLOW_STRENGTH) != 0u)
        ? desc->flow_strength
        : ((desc->flow_strength > 0.0f) ? desc->flow_strength : 1.0f);
    float m_alb[3];
    if ((desc->value_mask & S6K_AR_VAL_MEAN_ALB) != 0u) {
        m_alb[0] = desc->mean_alb[0]; m_alb[1] = desc->mean_alb[1]; m_alb[2] = desc->mean_alb[2];
    } else if (desc->mean_alb[0] == 0.0f && desc->mean_alb[1] == 0.0f && desc->mean_alb[2] == 0.0f) {
        float def = desc->linear_albedo_mips ? 0.5f : 0.25f;
        m_alb[0] = def; m_alb[1] = def; m_alb[2] = def;
    } else {
        m_alb[0] = desc->mean_alb[0]; m_alb[1] = desc->mean_alb[1]; m_alb[2] = desc->mean_alb[2];
    }

    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, use_flow ? S6K_KERNEL_ANTIREPEAT_FLOW : S6K_KERNEL_ANTIREPEAT_BLEND,
        S6K_SAMPLER_WRAP, s6k_ceil_div_u32(desc->out_w, 8u), s6k_ceil_div_u32(desc->out_h, 8u), 1u, 128u);
    uint32_t* u = op.u.dispatch.uniform_u32;
    u[0]  = s6k_f32_to_u32((float)desc->out_w);
    u[1]  = s6k_f32_to_u32((float)desc->out_h);
    u[2]  = s6k_f32_to_u32((float)desc->src_w);
    u[3]  = s6k_f32_to_u32((float)desc->src_h);
    u[4]  = s6k_f32_to_u32(scale);
    u[5]  = seed_u32;
    u[6]  = s6k_f32_to_u32(off_x);
    u[7]  = s6k_f32_to_u32(off_y);
    u[8]  = s6k_f32_to_u32(m_alb[0]);
    u[9]  = s6k_f32_to_u32(m_alb[1]);
    u[10] = s6k_f32_to_u32(m_alb[2]);
    u[11] = s6k_f32_to_u32(contrast);
    u[12] = s6k_f32_to_u32(mean_rgh);
    u[13] = s6k_f32_to_u32(rot_code);
    u[14] = s6k_f32_to_u32(wrap_period);
    u[15] = s6k_f32_to_u32(h_sharp);
    u[16] = s6k_f32_to_u32(uv_repeat);
    u[17] = s6k_f32_to_u32(nr_param);
    u[18] = s6k_f32_to_u32(flow_str);
    u[19] = s6k_f32_to_u32(desc->linear_albedo_mips ? 1.0f : 0.0f);
    if (use_flow) {
        u[20] = s6k_f32_to_u32((float)fw);
        u[21] = s6k_f32_to_u32((float)fh);
    }

    s6k_bind_slot(&op, 1u, in0_id, 0u, 1u, desc->src0.layer, 1u, 0u);
    s6k_bind_slot(&op, 2u, in1_id, 0u, 1u, desc->src1.layer, 1u, 0u);
    s6k_bind_slot(&op, 3u, out0_id, 0u, 1u, desc->dst0.layer, 1u, 0u);
    s6k_bind_slot(&op, 4u, out1_id, 0u, 1u, desc->dst1.layer, 1u, 0u);
    if (use_flow) {
        s6k_bind_slot(&op, 5u, flow_id, 0u, 1u, desc->has_flow_tex ? desc->flow_tex.layer : 0u, 1u, 0u);
    }
    st = s6k_pb_add_op(&b, &op);
    if (st != S6K_OK) goto fail;

    b.meta.width = desc->out_w;
    b.meta.height = desc->out_h;
    b.meta.mip_levels = 1u;
    b.meta.out_format0 = S6K_TEX_FMT_RGBA8_UNORM;
    b.meta.out_format1 = S6K_TEX_FMT_RGBA8_UNORM;
    st = s6k_pb_finalize(&b, out_plan);
    if (st != S6K_OK) goto fail;
    return S6K_OK;

fail:
    s6k_pb_destroy(&b);
    return st;
}

/* =========================================================================
 * Stage A Builder 8: s6k_plan_surface_edit (Dirty-Tile Wrapped Multi-Seg)
 * Exact 1:1 port of buildSpotEditSegments, mergeDirtyRectsTileRuns, and
 * projectDirtyRectsToMip from src/s6k-baker.js.
 * ========================================================================= */
typedef struct s6k_rect_u32 {
    uint32_t x;
    uint32_t y;
    uint32_t w;
    uint32_t h;
} s6k_rect_u32;

typedef struct s6k_interval_u32 {
    uint32_t start;
    uint32_t len;
} s6k_interval_u32;

static double s6k_pos_mod_d(double v, double m) {
    double r = fmod(v, m);
    if (r < 0.0) r += m;
    return (r >= m || r == 0.0) ? 0.0 : r;
}

static uint32_t s6k_split_axis_dirty_intervals(
    double           lo,
    double           hi,
    uint32_t         dim,
    uint32_t         tile,
    int              wrap,
    s6k_interval_u32 out[2]
) {
    if (!wrap) {
        if (hi <= 0.0 || lo >= (double)dim) return 0u;
        int32_t c_lo = (int32_t)floor(lo);
        if (c_lo < 0) c_lo = 0;
        int32_t c_hi = (int32_t)ceil(hi);
        if (c_hi > (int32_t)dim) c_hi = (int32_t)dim;
        if (c_hi <= c_lo) return 0u;
        uint32_t start = ((uint32_t)c_lo / tile) * tile;
        uint32_t end = s6k_min_u32(dim, s6k_ceil_div_u32((uint32_t)c_hi, tile) * tile);
        if (end <= start) return 0u;
        out[0].start = start;
        out[0].len   = end - start;
        return 1u;
    }

    int32_t s0 = (int32_t)floor(lo / (double)tile) * (int32_t)tile;
    int32_t s1 = (int32_t)ceil(hi / (double)tile) * (int32_t)tile;
    int32_t span_i = s1 - s0;
    uint32_t span = (span_i > (int32_t)tile) ? (uint32_t)span_i : tile;
    if (span >= dim) {
        out[0].start = 0u;
        out[0].len   = dim;
        return 1u;
    }
    uint32_t start = (uint32_t)s6k_pos_mod_d((double)s0, (double)dim);
    if (start + span <= dim) {
        out[0].start = start;
        out[0].len   = span;
        return 1u;
    }
    uint32_t left_end = start + span - dim;
    out[0].start = 0u;
    out[0].len   = left_end;
    out[1].start = start;
    out[1].len   = dim - start;
    return 2u;
}

typedef struct s6k_built_seg {
    double       ax, ay, bx, by;
    int          is_capsule;
    s6k_rect_u32 rects[4];
    uint32_t     rect_count;
} s6k_built_seg;

static s6k_status s6k_merge_dirty_tile_runs(
    const s6k_allocator* alloc,
    const s6k_rect_u32*  in_rects,
    uint32_t             in_count,
    uint32_t             tex_w,
    uint32_t             tex_h,
    uint32_t             tile,
    s6k_rect_u32**       out_rects,
    uint32_t*            out_count,
    uint32_t*            out_dirty_tiles
) {
    uint32_t tiles_x = s6k_ceil_div_u32(tex_w, tile);
    uint32_t tiles_y = s6k_ceil_div_u32(tex_h, tile);
    uint8_t* mask = (uint8_t*)s6k_mem_calloc(alloc, (size_t)tiles_x * (size_t)tiles_y, 1u, 4u);
    if (!mask) return S6K_ERR_OUT_OF_HOST_MEMORY;

    uint32_t dirty_tiles = 0u;
    for (uint32_t i = 0u; i < in_count; ++i) {
        const s6k_rect_u32* r = &in_rects[i];
        uint32_t tx0 = r->x / tile;
        uint32_t ty0 = r->y / tile;
        uint32_t tx1 = s6k_min_u32(tiles_x, s6k_ceil_div_u32(r->x + r->w, tile));
        uint32_t ty1 = s6k_min_u32(tiles_y, s6k_ceil_div_u32(r->y + r->h, tile));
        for (uint32_t ty = ty0; ty < ty1; ++ty) {
            for (uint32_t tx = tx0; tx < tx1; ++tx) {
                uint32_t idx = ty * tiles_x + tx;
                if (!mask[idx]) {
                    mask[idx] = 1u;
                    dirty_tiles++;
                }
            }
        }
    }

    if (dirty_tiles == 0u) {
        s6k_mem_free(alloc, mask, (size_t)tiles_x * (size_t)tiles_y);
        *out_rects = NULL;
        *out_count = 0u;
        *out_dirty_tiles = 0u;
        return S6K_OK;
    }

    if (dirty_tiles == tiles_x * tiles_y) {
        s6k_mem_free(alloc, mask, (size_t)tiles_x * (size_t)tiles_y);
        s6k_rect_u32* single = (s6k_rect_u32*)s6k_mem_alloc(alloc, sizeof(s6k_rect_u32), 4u);
        if (!single) return S6K_ERR_OUT_OF_HOST_MEMORY;
        single[0].x = 0u; single[0].y = 0u; single[0].w = tex_w; single[0].h = tex_h;
        *out_rects = single;
        *out_count = 1u;
        *out_dirty_tiles = dirty_tiles;
        return S6K_OK;
    }

    /* Maximal horizontal runs merged vertically when (x, w) matches previous row */
    uint32_t max_rects = dirty_tiles;
    s6k_rect_u32* out = (s6k_rect_u32*)s6k_mem_alloc(alloc, (size_t)max_rects * sizeof(s6k_rect_u32), 4u);
    if (!out) {
        s6k_mem_free(alloc, mask, (size_t)tiles_x * (size_t)tiles_y);
        return S6K_ERR_OUT_OF_HOST_MEMORY;
    }
    uint32_t count = 0u;

    for (uint32_t ty = 0u; ty < tiles_y; ++ty) {
        uint32_t y = ty * tile;
        uint32_t h = s6k_min_u32(tile, tex_h - y);
        uint32_t tx = 0u;
        while (tx < tiles_x) {
            if (!mask[ty * tiles_x + tx]) { tx++; continue; }
            uint32_t tx_start = tx;
            while (tx < tiles_x && mask[ty * tiles_x + tx]) tx++;
            uint32_t x = tx_start * tile;
            uint32_t w = s6k_min_u32(tex_w, tx * tile) - x;

            /* Check if an active rect from row ty-1 has exact same (x, w) ending at y */
            int merged = 0;
            for (uint32_t k = count; k > 0u; --k) {
                s6k_rect_u32* prev = &out[k - 1u];
                if (prev->x == x && prev->w == w && prev->y + prev->h == y) {
                    prev->h += h;
                    merged = 1;
                    break;
                }
            }
            if (!merged) {
                out[count].x = x;
                out[count].y = y;
                out[count].w = w;
                out[count].h = h;
                count++;
            }
        }
    }

    s6k_mem_free(alloc, mask, (size_t)tiles_x * (size_t)tiles_y);

    s6k_rect_u32* exact = (s6k_rect_u32*)s6k_mem_alloc(alloc, (size_t)count * sizeof(s6k_rect_u32), 4u);
    if (!exact) {
        s6k_mem_free(alloc, out, (size_t)max_rects * sizeof(s6k_rect_u32));
        return S6K_ERR_OUT_OF_HOST_MEMORY;
    }
    memcpy(exact, out, (size_t)count * sizeof(s6k_rect_u32));
    s6k_mem_free(alloc, out, (size_t)max_rects * sizeof(s6k_rect_u32));

    *out_rects = exact;
    *out_count = count;
    *out_dirty_tiles = dirty_tiles;
    return S6K_OK;
}

static s6k_status s6k_project_dirty_rects_to_mip(
    const s6k_allocator* alloc,
    const s6k_rect_u32*  parent,
    uint32_t             parent_count,
    uint32_t             dst_w,
    uint32_t             dst_h,
    uint32_t             align_x,
    uint32_t             align_y,
    s6k_rect_u32**       out_rects,
    uint32_t*            out_count
) {
    if (parent_count == 0u) {
        *out_rects = NULL;
        *out_count = 0u;
        return S6K_OK;
    }
    s6k_rect_u32* list = (s6k_rect_u32*)s6k_mem_alloc(alloc, (size_t)parent_count * sizeof(s6k_rect_u32), 4u);
    if (!list) return S6K_ERR_OUT_OF_HOST_MEMORY;
    uint32_t cnt = 0u;

    for (uint32_t i = 0u; i < parent_count; ++i) {
        const s6k_rect_u32* r = &parent[i];
        uint32_t x0 = r->x >> 1u;
        uint32_t y0 = r->y >> 1u;
        uint32_t x1 = s6k_min_u32(dst_w, s6k_max_u32(x0 + 1u, (r->x + r->w + 1u) >> 1u));
        uint32_t y1 = s6k_min_u32(dst_h, s6k_max_u32(y0 + 1u, (r->y + r->h + 1u) >> 1u));
        if (align_x > 1u) {
            x0 = (x0 / align_x) * align_x;
            x1 = s6k_min_u32(dst_w, s6k_ceil_div_u32(x1, align_x) * align_x);
        }
        if (align_y > 1u) {
            y0 = (y0 / align_y) * align_y;
            y1 = s6k_min_u32(dst_h, s6k_ceil_div_u32(y1, align_y) * align_y);
        }
        if (dst_w < align_x) { x0 = 0u; x1 = dst_w; }
        if (dst_h < align_y) { y0 = 0u; y1 = dst_h; }
        if (x1 > x0 && y1 > y0) {
            list[cnt].x = x0; list[cnt].y = y0; list[cnt].w = x1 - x0; list[cnt].h = y1 - y0;
            cnt++;
        }
    }

    /* Merge overlapping rects until strictly disjoint (exact JS loop) */
    int changed = (cnt > 1u);
    while (changed) {
        changed = 0;
        for (uint32_t i = 0u; i < cnt && !changed; ++i) {
            if (list[i].x == 0u && list[i].y == 0u && list[i].w == dst_w && list[i].h == dst_h) {
                list[0] = list[i];
                cnt = 1u;
                changed = 0;
                break;
            }
            for (uint32_t j = i + 1u; j < cnt; ++j) {
                int ov_x = (list[i].x < list[j].x + list[j].w) && (list[j].x < list[i].x + list[i].w);
                int ov_y = (list[i].y < list[j].y + list[j].h) && (list[j].y < list[i].y + list[i].h);
                if (ov_x && ov_y) {
                    uint32_t nx0 = s6k_min_u32(list[i].x, list[j].x);
                    uint32_t ny0 = s6k_min_u32(list[i].y, list[j].y);
                    uint32_t nx1 = s6k_max_u32(list[i].x + list[i].w, list[j].x + list[j].w);
                    uint32_t ny1 = s6k_max_u32(list[i].y + list[i].h, list[j].y + list[j].h);
                    list[i].x = nx0; list[i].y = ny0; list[i].w = nx1 - nx0; list[i].h = ny1 - ny0;
                    for (uint32_t k = j + 1u; k < cnt; ++k) list[k - 1u] = list[k];
                    cnt--;
                    changed = 1;
                    break;
                }
            }
        }
    }

    if (cnt == parent_count) {
        *out_rects = list;
        *out_count = cnt;
        return S6K_OK;
    }
    s6k_rect_u32* exact = cnt ? (s6k_rect_u32*)s6k_mem_alloc(alloc, (size_t)cnt * sizeof(s6k_rect_u32), 4u) : NULL;
    if (cnt && !exact) {
        s6k_mem_free(alloc, list, (size_t)parent_count * sizeof(s6k_rect_u32));
        return S6K_ERR_OUT_OF_HOST_MEMORY;
    }
    if (cnt) memcpy(exact, list, (size_t)cnt * sizeof(s6k_rect_u32));
    s6k_mem_free(alloc, list, (size_t)parent_count * sizeof(s6k_rect_u32));
    *out_rects = exact;
    *out_count = cnt;
    return S6K_OK;
}

S6K_API s6k_status s6k_plan_surface_edit(
    const s6k_surface_edit_desc* desc,
    const s6k_allocator*         allocator,
    s6k_plan**                   out_plan
) {
    if (!out_plan) return S6K_ERR_INVALID_ARG;
    *out_plan = NULL;
    if (!desc || desc->struct_size != (uint32_t)sizeof(s6k_surface_edit_desc)) return S6K_ERR_INVALID_ARG;
    if (desc->tex_w < 32u || desc->tex_h < 32u || desc->segment_count == 0u || !desc->segments) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!isfinite(desc->radius) || !isfinite(desc->height_delta) ||
        !isfinite(desc->wetness) || !isfinite(desc->patina) || !isfinite(desc->wear) ||
        !isfinite(desc->rim_strength) || !isfinite(desc->normal_strength) ||
        !isfinite(desc->coat_kc[0]) || !isfinite(desc->coat_kc[1]) || !isfinite(desc->coat_kc[2]) ||
        !isfinite(desc->coat_depth) ||
        !isfinite(desc->coat_sc[0]) || !isfinite(desc->coat_sc[1]) || !isfinite(desc->coat_sc[2]) ||
        !isfinite(desc->rough_bias) || !isfinite(desc->normal_range)) {
        return S6K_ERR_INVALID_ARG;
    }
    for (uint32_t k = 0u; k < desc->segment_count; ++k) {
        if (!isfinite(desc->segments[k].ax) || !isfinite(desc->segments[k].ay) ||
            !isfinite(desc->segments[k].bx) || !isfinite(desc->segments[k].by)) {
            return S6K_ERR_INVALID_ARG;
        }
    }

    float nr = (desc->normal_range <= 0.0f) ? 1.0f : desc->normal_range;
    if (nr < 0.05f) nr = 0.05f;
    if (nr > 1.0f)  nr = 1.0f;
    float nr_param = (nr < 0.9999f) ? nr : 0.0f;

    {
        const s6k_external_target* tgts[2] = { &desc->target0, &desc->target1 };
        s6k_status ast = s6k_validate_output_aliases(tgts, 2u);
        if (ast != S6K_OK) return ast;
    }

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    float radius = desc->radius > 1.0f ? desc->radius : 1.0f;
    uint32_t margin = (uint32_t)ceil((double)radius * 1.42) + 2u;
    int wrap = desc->wrap ? 1 : 0;

    /* Expand single long wrapped capsule into sub-segments identically to JS buildSpotEditSegments (M05). */
    uint32_t built_cap = desc->segment_count;
    uint32_t sub_count = 1u;
    if (desc->segment_count == 1u && wrap && desc->is_capsule) {
        double dx = (double)desc->segments[0].bx - (double)desc->segments[0].ax;
        double dy = (double)desc->segments[0].by - (double)desc->segments[0].ay;
        double max_sx = fmax(1.0, fmin((double)desc->tex_w * 0.25, (double)desc->tex_w * 0.48 - (double)margin));
        double max_sy = fmax(1.0, fmin((double)desc->tex_h * 0.25, (double)desc->tex_h * 0.48 - (double)margin));
        if (fabs(dx) > max_sx || fabs(dy) > max_sy) {
            uint32_t sx = (uint32_t)ceil(fabs(dx) / max_sx);
            uint32_t sy = (uint32_t)ceil(fabs(dy) / max_sy);
            sub_count = s6k_max_u32(1u, s6k_max_u32(sx, sy));
            built_cap = sub_count;
        }
    }

    s6k_built_seg* segs = (s6k_built_seg*)s6k_mem_calloc(&alloc, built_cap, sizeof(s6k_built_seg), 8u);
    if (!segs) return S6K_ERR_OUT_OF_HOST_MEMORY;
    uint32_t seg_count = 0u;

    if (desc->segment_count == 1u) {
        double raw_x0 = (double)desc->segments[0].ax;
        double raw_y0 = (double)desc->segments[0].ay;
        double dx = desc->is_capsule ? ((double)desc->segments[0].bx - raw_x0) : 0.0;
        double dy = desc->is_capsule ? ((double)desc->segments[0].by - raw_y0) : 0.0;
        double x0 = wrap ? s6k_pos_mod_d(raw_x0, (double)desc->tex_w) : raw_x0;
        double y0 = wrap ? s6k_pos_mod_d(raw_y0, (double)desc->tex_h) : raw_y0;

        for (uint32_t k = 0u; k < sub_count; ++k) {
            double tA = (double)k / (double)sub_count;
            double tB = (double)(k + 1u) / (double)sub_count;
            double sdx = dx * (tB - tA);
            double sdy = dy * (tB - tA);
            double ax = wrap ? s6k_pos_mod_d(x0 + dx * tA, (double)desc->tex_w) : (x0 + dx * tA);
            double ay = wrap ? s6k_pos_mod_d(y0 + dy * tA, (double)desc->tex_h) : (y0 + dy * tA);
            double bx = ax + sdx;
            double by = ay + sdy;

            s6k_interval_u32 xi[2], yi[2];
            uint32_t nx = s6k_split_axis_dirty_intervals(fmin(ax, bx) - (double)margin, fmax(ax, bx) + (double)margin, desc->tex_w, S6K_SPOT_TILE_PX, wrap, xi);
            uint32_t ny = s6k_split_axis_dirty_intervals(fmin(ay, by) - (double)margin, fmax(ay, by) + (double)margin, desc->tex_h, S6K_SPOT_TILE_PX, wrap, yi);
            if (nx > 0u && ny > 0u) {
                s6k_built_seg* bs = &segs[seg_count++];
                bs->ax = ax; bs->ay = ay; bs->bx = bx; bs->by = by;
                bs->is_capsule = desc->is_capsule ? 1 : 0;
                bs->rect_count = 0u;
                for (uint32_t iy = 0u; iy < ny; ++iy) {
                    for (uint32_t ix = 0u; ix < nx; ++ix) {
                        bs->rects[bs->rect_count].x = xi[ix].start;
                        bs->rects[bs->rect_count].y = yi[iy].start;
                        bs->rects[bs->rect_count].w = xi[ix].len;
                        bs->rects[bs->rect_count].h = yi[iy].len;
                        bs->rect_count++;
                    }
                }
            }
        }
    } else {
        for (uint32_t k = 0u; k < desc->segment_count; ++k) {
            double ax = wrap ? s6k_pos_mod_d((double)desc->segments[k].ax, (double)desc->tex_w) : (double)desc->segments[k].ax;
            double ay = wrap ? s6k_pos_mod_d((double)desc->segments[k].ay, (double)desc->tex_h) : (double)desc->segments[k].ay;
            double bx = (double)desc->segments[k].bx;
            double by = (double)desc->segments[k].by;
            s6k_interval_u32 xi[2], yi[2];
            uint32_t nx = s6k_split_axis_dirty_intervals(fmin(ax, bx) - (double)margin, fmax(ax, bx) + (double)margin, desc->tex_w, S6K_SPOT_TILE_PX, wrap, xi);
            uint32_t ny = s6k_split_axis_dirty_intervals(fmin(ay, by) - (double)margin, fmax(ay, by) + (double)margin, desc->tex_h, S6K_SPOT_TILE_PX, wrap, yi);
            if (nx > 0u && ny > 0u) {
                s6k_built_seg* bs = &segs[seg_count++];
                bs->ax = ax; bs->ay = ay; bs->bx = bx; bs->by = by;
                bs->is_capsule = 1;
                bs->rect_count = 0u;
                for (uint32_t iy = 0u; iy < ny; ++iy) {
                    for (uint32_t ix = 0u; ix < nx; ++ix) {
                        bs->rects[bs->rect_count].x = xi[ix].start;
                        bs->rects[bs->rect_count].y = yi[iy].start;
                        bs->rects[bs->rect_count].w = xi[ix].len;
                        bs->rects[bs->rect_count].h = yi[iy].len;
                        bs->rect_count++;
                    }
                }
            }
        }
    }

    s6k_plan_builder b;
    s6k_pb_init(&b, &alloc);

    uint32_t max_mips = desc->mip_levels ? desc->mip_levels
        : (desc->update_mips ? (s6k_log2_u32(s6k_max_u32(desc->tex_w, desc->tex_h)) + 1u) : 1u);
    if (!desc->update_mips) max_mips = 1u;

    s6k_tex_format_t fmt0 = desc->format0 ? desc->format0 : S6K_TEX_FMT_RGBA8_UNORM;
    s6k_tex_format_t fmt1 = desc->format1 ? desc->format1 : fmt0;
    int is_comp0 = s6k_fmt_is_compressed(fmt0);
    int is_comp1 = s6k_fmt_is_compressed(fmt1);

    s6k_external_target tgt0 = desc->target0;
    s6k_external_target tgt1 = desc->target1;
    if (tgt0.initial_access == S6K_ACCESS_UNDEFINED) tgt0.initial_access = S6K_ACCESS_SHADER_READ;
    if (tgt1.initial_access == S6K_ACCESS_UNDEFINED) tgt1.initial_access = S6K_ACCESS_SHADER_READ;

    uint32_t t0_id = 0u, t1_id = 0u;
    st = s6k_add_tex_res(&b, (tgt0.array_layers > 1u || tgt0.layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_OUTPUT_TEX0, fmt0, desc->tex_w, desc->tex_h, 1u, max_mips,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_SRC | S6K_RES_USAGE_COPY_DST,
        1u, 1u, 0u, S6K_EXT_SLOT_OUT0, S6K_UPLOAD_NONE, &tgt0, &t0_id);
    if (st != S6K_OK) goto fail_segs;
    st = s6k_add_tex_res(&b, (tgt1.array_layers > 1u || tgt1.layer > 0u) ? S6K_PLAN_RES_TEX2D_ARRAY : S6K_PLAN_RES_TEX2D,
        S6K_ROLE_OUTPUT_TEX1, fmt1, desc->tex_w, desc->tex_h, 1u, max_mips,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_SRC | S6K_RES_USAGE_COPY_DST,
        1u, 1u, 0u, S6K_EXT_SLOT_OUT1, S6K_UPLOAD_NONE, &tgt1, &t1_id);
    if (st != S6K_OK) goto fail_segs;

    if (seg_count == 0u) {
        s6k_mem_free(&alloc, segs, (size_t)built_cap * sizeof(s6k_built_seg));
        b.meta.width = desc->tex_w; b.meta.height = desc->tex_h; b.meta.mip_levels = max_mips;
        return s6k_pb_finalize(&b, out_plan);
    }

    int use_multi = (seg_count > 1u || desc->force_multi) ? 1 : 0;

    s6k_rect_u32** mip_rects = (s6k_rect_u32**)s6k_mem_calloc(&alloc, max_mips, sizeof(s6k_rect_u32*), 8u);
    uint32_t*      mip_counts = (uint32_t*)s6k_mem_calloc(&alloc, max_mips, sizeof(uint32_t), 4u);
    if (!mip_rects || !mip_counts) {
        st = S6K_ERR_OUT_OF_HOST_MEMORY;
        goto fail_mips;
    }

    uint32_t dirty_tiles = 0u;
    if (!use_multi) {
        mip_counts[0] = segs[0].rect_count;
        mip_rects[0] = (s6k_rect_u32*)s6k_mem_alloc(&alloc, (size_t)mip_counts[0] * sizeof(s6k_rect_u32), 4u);
        if (!mip_rects[0]) { st = S6K_ERR_OUT_OF_HOST_MEMORY; goto fail_mips; }
        memcpy(mip_rects[0], segs[0].rects, (size_t)mip_counts[0] * sizeof(s6k_rect_u32));
        for (uint32_t i = 0u; i < mip_counts[0]; ++i) {
            dirty_tiles += s6k_ceil_div_u32(mip_rects[0][i].w, S6K_SPOT_TILE_PX) *
                           s6k_ceil_div_u32(mip_rects[0][i].h, S6K_SPOT_TILE_PX);
        }
    } else {
        uint32_t all_cnt = 0u;
        for (uint32_t i = 0u; i < seg_count; ++i) all_cnt += segs[i].rect_count;
        s6k_rect_u32* all_r = (s6k_rect_u32*)s6k_mem_alloc(&alloc, (size_t)all_cnt * sizeof(s6k_rect_u32), 4u);
        if (!all_r) { st = S6K_ERR_OUT_OF_HOST_MEMORY; goto fail_mips; }
        uint32_t pos = 0u;
        for (uint32_t i = 0u; i < seg_count; ++i) {
            for (uint32_t j = 0u; j < segs[i].rect_count; ++j) all_r[pos++] = segs[i].rects[j];
        }
        st = s6k_merge_dirty_tile_runs(&alloc, all_r, all_cnt, desc->tex_w, desc->tex_h, S6K_SPOT_TILE_PX,
            &mip_rects[0], &mip_counts[0], &dirty_tiles);
        s6k_mem_free(&alloc, all_r, (size_t)all_cnt * sizeof(s6k_rect_u32));
        if (st != S6K_OK) goto fail_mips;
    }

    for (uint32_t m = 1u; m < max_mips; ++m) {
        uint32_t dw = s6k_max_u32(1u, desc->tex_w >> m);
        uint32_t dh = s6k_max_u32(1u, desc->tex_h >> m);
        uint32_t ax = ((is_comp0 || is_comp1) && dw >= 4u) ? 4u : 1u;
        uint32_t ay = ((is_comp0 || is_comp1) && dh >= 4u) ? 4u : 1u;
        st = s6k_project_dirty_rects_to_mip(&alloc, mip_rects[m - 1u], mip_counts[m - 1u], dw, dh, ax, ay,
            &mip_rects[m], &mip_counts[m]);
        if (st != S6K_OK) goto fail_mips;
    }

    uint32_t seg_buf_id = S6K_PLAN_INVALID_RES_ID;
    if (use_multi) {
        b.spot_segments_f32 = (float*)s6k_mem_alloc(&alloc, (size_t)seg_count * 4u * sizeof(float), 16u);
        if (!b.spot_segments_f32) { st = S6K_ERR_OUT_OF_HOST_MEMORY; goto fail_mips; }
        b.spot_segment_count = seg_count;
        for (uint32_t k = 0u; k < seg_count; ++k) {
            b.spot_segments_f32[k * 4u + 0u] = (float)segs[k].ax;
            b.spot_segments_f32[k * 4u + 1u] = (float)segs[k].ay;
            b.spot_segments_f32[k * 4u + 2u] = (float)segs[k].bx;
            b.spot_segments_f32[k * 4u + 3u] = (float)segs[k].by;
        }
        st = s6k_add_buf_res(&b, S6K_ROLE_SPOT_SEGMENTS, s6k_max_u32(16u, seg_count * 16u),
            S6K_RES_USAGE_SRV | S6K_RES_USAGE_COPY_DST | S6K_RES_USAGE_PRESET_UPLOAD,
            S6K_UPLOAD_PLAN_SPOT_SEGMENTS, S6K_ACCESS_SRV_COMPUTE, &seg_buf_id);
        if (st != S6K_OK) goto fail_mips;
    }

    uint32_t layer0 = desc->target0.layer;
    uint32_t layer1 = desc->target1.layer;
    uint32_t spot_usage = S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC;

    float coat_kc[3] = {
        (desc->coat_kc[0] == 0.0f && desc->coat_kc[1] == 0.0f && desc->coat_kc[2] == 0.0f) ? 2.6f : desc->coat_kc[0],
        (desc->coat_kc[0] == 0.0f && desc->coat_kc[1] == 0.0f && desc->coat_kc[2] == 0.0f) ? 1.1f : desc->coat_kc[1],
        (desc->coat_kc[0] == 0.0f && desc->coat_kc[1] == 0.0f && desc->coat_kc[2] == 0.0f) ? 3.2f : desc->coat_kc[2]
    };
    float coat_sc[3] = {
        (desc->coat_sc[0] == 0.0f && desc->coat_sc[1] == 0.0f && desc->coat_sc[2] == 0.0f) ? 0.9f : desc->coat_sc[0],
        (desc->coat_sc[0] == 0.0f && desc->coat_sc[1] == 0.0f && desc->coat_sc[2] == 0.0f) ? 1.3f : desc->coat_sc[1],
        (desc->coat_sc[0] == 0.0f && desc->coat_sc[1] == 0.0f && desc->coat_sc[2] == 0.0f) ? 0.7f : desc->coat_sc[2]
    };
    float coat_depth = (desc->coat_depth > 0.0f) ? desc->coat_depth : 1.2f;
    float normal_str = (desc->normal_strength > 0.0f) ? desc->normal_strength : 1.0f;

    /* Phase 1 (mip 0): dispatch cs_spot_edit / cs_spot_edit_multi across all disjoint dirty rects */
    uint32_t m0_cnt = mip_counts[0];
    uint32_t* scr0 = (uint32_t*)s6k_mem_alloc(&alloc, (size_t)m0_cnt * sizeof(uint32_t), 4u);
    uint32_t* scr1 = (uint32_t*)s6k_mem_alloc(&alloc, (size_t)m0_cnt * sizeof(uint32_t), 4u);
    if (!scr0 || !scr1) {
        if (scr0) s6k_mem_free(&alloc, scr0, (size_t)m0_cnt * sizeof(uint32_t));
        if (scr1) s6k_mem_free(&alloc, scr1, (size_t)m0_cnt * sizeof(uint32_t));
        st = S6K_ERR_OUT_OF_HOST_MEMORY;
        goto fail_mips;
    }

    for (uint32_t i = 0u; i < m0_cnt; ++i) {
        const s6k_rect_u32* r = &mip_rects[0][i];
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_SPOT_SCRATCH0, S6K_TEX_FMT_RGBA8_UNORM,
            r->w, r->h, 1u, 1u, spot_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &scr0[i]);
        if (st != S6K_OK) goto fail_scr;
        st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_SPOT_SCRATCH1, S6K_TEX_FMT_RGBA8_UNORM,
            r->w, r->h, 1u, 1u, spot_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &scr1[i]);
        if (st != S6K_OK) goto fail_scr;

        s6k_plan_op_t op;
        s6k_init_dispatch_op(&op, use_multi ? S6K_KERNEL_SPOT_EDIT_MULTI : S6K_KERNEL_SPOT_EDIT,
            S6K_SAMPLER_NONE, s6k_ceil_div_u32(r->w, 8u), s6k_ceil_div_u32(r->h, 8u), 1u, 128u);
        uint32_t* u = op.u.dispatch.uniform_u32;
        if (use_multi) {
            u[0]  = s6k_f32_to_u32((float)seg_count);
            u[11] = s6k_f32_to_u32(1.0f);
        } else {
            u[0]  = s6k_f32_to_u32((float)segs[0].ax);
            u[1]  = s6k_f32_to_u32((float)segs[0].ay);
            u[2]  = s6k_f32_to_u32((float)segs[0].bx);
            u[3]  = s6k_f32_to_u32((float)segs[0].by);
            u[11] = s6k_f32_to_u32(segs[0].is_capsule ? 1.0f : 0.0f);
        }
        u[4]  = s6k_f32_to_u32(radius);
        u[5]  = s6k_f32_to_u32(desc->height_delta);
        u[6]  = s6k_f32_to_u32(desc->wetness);
        u[7]  = s6k_f32_to_u32(desc->patina);
        u[8]  = s6k_f32_to_u32(desc->wear);
        u[9]  = s6k_f32_to_u32(desc->rim_strength);
        u[10] = s6k_f32_to_u32(normal_str);
        u[12] = s6k_f32_to_u32((float)r->x);
        u[13] = s6k_f32_to_u32((float)r->y);
        u[14] = s6k_f32_to_u32((float)r->w);
        u[15] = s6k_f32_to_u32((float)r->h);
        u[16] = s6k_f32_to_u32((float)desc->tex_w);
        u[17] = s6k_f32_to_u32((float)desc->tex_h);
        u[18] = s6k_f32_to_u32(wrap ? 1.0f : 0.0f);
        u[19] = s6k_f32_to_u32(nr_param);
        u[20] = s6k_f32_to_u32(coat_kc[0]);
        u[21] = s6k_f32_to_u32(coat_kc[1]);
        u[22] = s6k_f32_to_u32(coat_kc[2]);
        u[23] = s6k_f32_to_u32(coat_depth);
        u[24] = s6k_f32_to_u32(coat_sc[0]);
        u[25] = s6k_f32_to_u32(coat_sc[1]);
        u[26] = s6k_f32_to_u32(coat_sc[2]);
        u[27] = s6k_f32_to_u32(desc->rough_bias);
        u[28] = s6k_f32_to_u32(desc->linear_albedo_mips ? 1.0f : 0.0f);

        s6k_bind_slot(&op, 1u, t0_id, 0u, 1u, layer0, 1u, 0u);
        s6k_bind_slot(&op, 2u, t1_id, 0u, 1u, layer1, 1u, 0u);
        s6k_bind_slot(&op, 3u, scr0[i], 0u, 1u, 0u, 1u, 0u);
        s6k_bind_slot(&op, 4u, scr1[i], 0u, 1u, 0u, 1u, 0u);
        if (use_multi) {
            s6k_bind_slot(&op, 5u, seg_buf_id, 0u, 1u, 0u, 1u, 16u);
        }
        st = s6k_pb_add_op(&b, &op);
        if (st != S6K_OK) goto fail_scr;
    }

    /* Phase 2 (mip 0): write back every disjoint dirty rect */
    for (uint32_t i = 0u; i < m0_cnt; ++i) {
        const s6k_rect_u32* r = &mip_rects[0][i];
        if (is_comp0 || is_comp1) {
            s6k_bcn_upload_opts bo;
            memset(&bo, 0, sizeof(bo));
            bo.src0_id         = is_comp0 ? scr0[i] : S6K_PLAN_INVALID_RES_ID;
            bo.src1_id         = is_comp1 ? scr1[i] : S6K_PLAN_INVALID_RES_ID;
            bo.dst0_id         = is_comp0 ? t0_id : S6K_PLAN_INVALID_RES_ID;
            bo.dst0_mip        = 0u;
            bo.dst0_layer      = layer0;
            bo.dst0_fmt        = fmt0;
            bo.dst1_id         = is_comp1 ? t1_id : S6K_PLAN_INVALID_RES_ID;
            bo.dst1_mip        = 0u;
            bo.dst1_layer      = layer1;
            bo.dst1_fmt        = fmt1;
            bo.src_w           = r->w;
            bo.src_h           = r->h;
            bo.dst_x           = r->x;
            bo.dst_y           = r->y;
            bo.bc5_normals     = (fmt1 == S6K_TEX_FMT_BC5_RG_UNORM) ? 1 : 0;
            bo.enable_mode5    = 1;
            bo.normal_weighted = (fmt1 != S6K_TEX_FMT_BC5_RG_UNORM) ? 1 : 0;
            st = s6k_emit_bcn_upload(&b, &bo);
            if (st != S6K_OK) goto fail_scr;
        }
        if (!is_comp0) {
            st = s6k_emit_copy_t2t(&b, scr0[i], 0u, 0u, 0u, 0u, t0_id, 0u, layer0, r->x, r->y, r->w, r->h);
            if (st != S6K_OK) goto fail_scr;
        }
        if (!is_comp1) {
            st = s6k_emit_copy_t2t(&b, scr1[i], 0u, 0u, 0u, 0u, t1_id, 0u, layer1, r->x, r->y, r->w, r->h);
            if (st != S6K_OK) goto fail_scr;
        }
    }
    s6k_mem_free(&alloc, scr0, (size_t)m0_cnt * sizeof(uint32_t));
    s6k_mem_free(&alloc, scr1, (size_t)m0_cnt * sizeof(uint32_t));
    scr0 = NULL; scr1 = NULL;

    /* Phase 3 (mips 1 .. max_mips-1): localized cs_spot_mip_subrect cascade */
    for (uint32_t m = 1u; m < max_mips; ++m) {
        uint32_t lcnt = mip_counts[m];
        if (lcnt == 0u) continue;
        uint32_t src_mip_w = s6k_max_u32(1u, desc->tex_w >> (m - 1u));
        uint32_t src_mip_h = s6k_max_u32(1u, desc->tex_h >> (m - 1u));

        uint32_t* ms0 = (uint32_t*)s6k_mem_alloc(&alloc, (size_t)lcnt * sizeof(uint32_t), 4u);
        uint32_t* ms1 = (uint32_t*)s6k_mem_alloc(&alloc, (size_t)lcnt * sizeof(uint32_t), 4u);
        if (!ms0 || !ms1) {
            if (ms0) s6k_mem_free(&alloc, ms0, (size_t)lcnt * sizeof(uint32_t));
            if (ms1) s6k_mem_free(&alloc, ms1, (size_t)lcnt * sizeof(uint32_t));
            st = S6K_ERR_OUT_OF_HOST_MEMORY;
            goto fail_mips;
        }

        for (uint32_t i = 0u; i < lcnt; ++i) {
            const s6k_rect_u32* mr = &mip_rects[m][i];
            st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_SPOT_MIP_SCRATCH0, S6K_TEX_FMT_RGBA8_UNORM,
                mr->w, mr->h, 1u, 1u, spot_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &ms0[i]);
            if (st != S6K_OK) { s6k_mem_free(&alloc, ms0, (size_t)lcnt * 4u); s6k_mem_free(&alloc, ms1, (size_t)lcnt * 4u); goto fail_mips; }
            st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_SPOT_MIP_SCRATCH1, S6K_TEX_FMT_RGBA8_UNORM,
                mr->w, mr->h, 1u, 1u, spot_usage, 0u, 0u, 0u, S6K_EXT_SLOT_NONE, S6K_UPLOAD_NONE, NULL, &ms1[i]);
            if (st != S6K_OK) { s6k_mem_free(&alloc, ms0, (size_t)lcnt * 4u); s6k_mem_free(&alloc, ms1, (size_t)lcnt * 4u); goto fail_mips; }

            s6k_plan_op_t op;
            s6k_init_dispatch_op(&op, S6K_KERNEL_SPOT_MIP_SUBRECT, S6K_SAMPLER_NONE,
                s6k_ceil_div_u32(mr->w, 8u), s6k_ceil_div_u32(mr->h, 8u), 1u, 32u);
            op.u.dispatch.uniform_u32[0] = mr->w;
            op.u.dispatch.uniform_u32[1] = mr->h;
            op.u.dispatch.uniform_u32[2] = mr->x * 2u;
            op.u.dispatch.uniform_u32[3] = mr->y * 2u;
            op.u.dispatch.uniform_u32[4] = src_mip_w;
            op.u.dispatch.uniform_u32[5] = src_mip_h;
            op.u.dispatch.uniform_u32[6] = desc->linear_albedo_mips ? 1u : 0u;
            op.u.dispatch.uniform_u32[7] = (nr_param > 0.0f) ? s6k_f32_to_u32(nr_param) : 0u;
            s6k_bind_slot(&op, 1u, t0_id, m - 1u, 1u, layer0, 1u, 0u);
            s6k_bind_slot(&op, 2u, t1_id, m - 1u, 1u, layer1, 1u, 0u);
            s6k_bind_slot(&op, 3u, ms0[i], 0u, 1u, 0u, 1u, 0u);
            s6k_bind_slot(&op, 4u, ms1[i], 0u, 1u, 0u, 1u, 0u);
            st = s6k_pb_add_op(&b, &op);
            if (st != S6K_OK) { s6k_mem_free(&alloc, ms0, (size_t)lcnt * 4u); s6k_mem_free(&alloc, ms1, (size_t)lcnt * 4u); goto fail_mips; }
        }

        for (uint32_t i = 0u; i < lcnt; ++i) {
            const s6k_rect_u32* mr = &mip_rects[m][i];
            if (is_comp0 || is_comp1) {
                s6k_bcn_upload_opts bo;
                memset(&bo, 0, sizeof(bo));
                bo.src0_id         = is_comp0 ? ms0[i] : S6K_PLAN_INVALID_RES_ID;
                bo.src1_id         = is_comp1 ? ms1[i] : S6K_PLAN_INVALID_RES_ID;
                bo.dst0_id         = is_comp0 ? t0_id : S6K_PLAN_INVALID_RES_ID;
                bo.dst0_mip        = m;
                bo.dst0_layer      = layer0;
                bo.dst0_fmt        = fmt0;
                bo.dst1_id         = is_comp1 ? t1_id : S6K_PLAN_INVALID_RES_ID;
                bo.dst1_mip        = m;
                bo.dst1_layer      = layer1;
                bo.dst1_fmt        = fmt1;
                bo.src_w           = mr->w;
                bo.src_h           = mr->h;
                bo.dst_x           = mr->x;
                bo.dst_y           = mr->y;
                bo.bc5_normals     = (fmt1 == S6K_TEX_FMT_BC5_RG_UNORM) ? 1 : 0;
                bo.enable_mode5    = 1;
                bo.normal_weighted = (fmt1 != S6K_TEX_FMT_BC5_RG_UNORM) ? 1 : 0;
                st = s6k_emit_bcn_upload(&b, &bo);
                if (st != S6K_OK) { s6k_mem_free(&alloc, ms0, (size_t)lcnt * 4u); s6k_mem_free(&alloc, ms1, (size_t)lcnt * 4u); goto fail_mips; }
            }
            if (!is_comp0) {
                st = s6k_emit_copy_t2t(&b, ms0[i], 0u, 0u, 0u, 0u, t0_id, m, layer0, mr->x, mr->y, mr->w, mr->h);
                if (st != S6K_OK) { s6k_mem_free(&alloc, ms0, (size_t)lcnt * 4u); s6k_mem_free(&alloc, ms1, (size_t)lcnt * 4u); goto fail_mips; }
            }
            if (!is_comp1) {
                st = s6k_emit_copy_t2t(&b, ms1[i], 0u, 0u, 0u, 0u, t1_id, m, layer1, mr->x, mr->y, mr->w, mr->h);
                if (st != S6K_OK) { s6k_mem_free(&alloc, ms0, (size_t)lcnt * 4u); s6k_mem_free(&alloc, ms1, (size_t)lcnt * 4u); goto fail_mips; }
            }
        }
        s6k_mem_free(&alloc, ms0, (size_t)lcnt * sizeof(uint32_t));
        s6k_mem_free(&alloc, ms1, (size_t)lcnt * sizeof(uint32_t));
    }

    b.meta.width            = desc->tex_w;
    b.meta.height           = desc->tex_h;
    b.meta.mip_levels       = max_mips;
    b.meta.out_format0      = fmt0;
    b.meta.out_format1      = fmt1;
    b.meta.is_compressed    = (uint8_t)(is_comp0 || is_comp1);
    b.meta.dirty_rect_count = m0_cnt;
    b.meta.dirty_tile_count = dirty_tiles;
    b.meta.updated_mips     = max_mips;

    for (uint32_t m = 0u; m < max_mips; ++m) {
        if (mip_rects[m]) s6k_mem_free(&alloc, mip_rects[m], (size_t)mip_counts[m] * sizeof(s6k_rect_u32));
    }
    s6k_mem_free(&alloc, mip_rects, (size_t)max_mips * sizeof(s6k_rect_u32*));
    s6k_mem_free(&alloc, mip_counts, (size_t)max_mips * sizeof(uint32_t));
    s6k_mem_free(&alloc, segs, (size_t)built_cap * sizeof(s6k_built_seg));

    st = s6k_pb_finalize(&b, out_plan);
    if (st != S6K_OK) { s6k_pb_destroy(&b); return st; }
    return S6K_OK;

fail_scr:
    if (scr0) s6k_mem_free(&alloc, scr0, (size_t)m0_cnt * sizeof(uint32_t));
    if (scr1) s6k_mem_free(&alloc, scr1, (size_t)m0_cnt * sizeof(uint32_t));
fail_mips:
    if (mip_rects && mip_counts) {
        for (uint32_t m = 0u; m < max_mips; ++m) {
            if (mip_rects[m]) s6k_mem_free(&alloc, mip_rects[m], (size_t)mip_counts[m] * sizeof(s6k_rect_u32));
        }
    }
    if (mip_rects)  s6k_mem_free(&alloc, mip_rects, (size_t)max_mips * sizeof(s6k_rect_u32*));
    if (mip_counts) s6k_mem_free(&alloc, mip_counts, (size_t)max_mips * sizeof(uint32_t));
fail_segs:
    s6k_mem_free(&alloc, segs, (size_t)built_cap * sizeof(s6k_built_seg));
    s6k_pb_destroy(&b);
    return st;
}

/* =========================================================================
 * Stage A Builder 9: s6k_plan_living_preview
 * ========================================================================= */
S6K_API s6k_status s6k_plan_living_preview(
    const s6k_living_preview_desc* desc,
    const s6k_allocator*           allocator,
    s6k_plan**                     out_plan
) {
    if (!out_plan) return S6K_ERR_INVALID_ARG;
    *out_plan = NULL;
    if (!desc || desc->struct_size != (uint32_t)sizeof(s6k_living_preview_desc)) return S6K_ERR_INVALID_ARG;
    if (desc->width < 64u || desc->height < 64u) return S6K_ERR_INVALID_ARG;
    if (!isfinite(desc->wetness) || !isfinite(desc->patina) || !isfinite(desc->wear) ||
        !isfinite(desc->rough_bias) || !isfinite(desc->coat_depth) ||
        !isfinite(desc->coat_kc[0]) || !isfinite(desc->coat_kc[1]) || !isfinite(desc->coat_kc[2]) ||
        !isfinite(desc->coat_sc[0]) || !isfinite(desc->coat_sc[1]) || !isfinite(desc->coat_sc[2])) {
        return S6K_ERR_INVALID_ARG;
    }

    {
        const s6k_external_target* tgts[2] = { &desc->dst0, &desc->dst1 };
        s6k_status ast = s6k_validate_output_aliases(tgts, 2u);
        if (ast != S6K_OK) return ast;
    }

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    s6k_plan_builder b;
    s6k_pb_init(&b, &alloc);

    s6k_tex_format_t sfmt0 = desc->src_format0 ? desc->src_format0 : S6K_TEX_FMT_RGBA8_UNORM;
    s6k_tex_format_t sfmt1 = desc->src_format1 ? desc->src_format1 : S6K_TEX_FMT_RGBA8_UNORM;
    uint32_t in0_id = 0u, in1_id = 0u, out0_id = 0u, out1_id = 0u;

    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_INPUT_TEX0, sfmt0, desc->width, desc->height, 1u, 1u,
        S6K_RES_USAGE_SRV, 1u, 0u, 0u, S6K_EXT_SLOT_IN0, S6K_UPLOAD_NONE, &desc->src0, &in0_id);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_INPUT_TEX1, sfmt1, desc->width, desc->height, 1u, 1u,
        S6K_RES_USAGE_SRV, 1u, 0u, 0u, S6K_EXT_SLOT_IN1, S6K_UPLOAD_NONE, &desc->src1, &in1_id);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_LIVING_OUT0, S6K_TEX_FMT_RGBA8_UNORM, desc->width, desc->height, 1u, 1u,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC,
        1u, 1u, 0u, S6K_EXT_SLOT_OUT0, S6K_UPLOAD_NONE, &desc->dst0, &out0_id);
    if (st != S6K_OK) goto fail;
    st = s6k_add_tex_res(&b, S6K_PLAN_RES_TEX2D, S6K_ROLE_LIVING_OUT1, S6K_TEX_FMT_RGBA8_UNORM, desc->width, desc->height, 1u, 1u,
        S6K_RES_USAGE_SRV | S6K_RES_USAGE_UAV | S6K_RES_USAGE_COPY_SRC,
        1u, 1u, 0u, S6K_EXT_SLOT_OUT1, S6K_UPLOAD_NONE, &desc->dst1, &out1_id);
    if (st != S6K_OK) goto fail;

    float coat_kc[3] = {
        (desc->coat_kc[0] == 0.0f && desc->coat_kc[1] == 0.0f && desc->coat_kc[2] == 0.0f) ? 2.6f : desc->coat_kc[0],
        (desc->coat_kc[0] == 0.0f && desc->coat_kc[1] == 0.0f && desc->coat_kc[2] == 0.0f) ? 1.1f : desc->coat_kc[1],
        (desc->coat_kc[0] == 0.0f && desc->coat_kc[1] == 0.0f && desc->coat_kc[2] == 0.0f) ? 3.2f : desc->coat_kc[2]
    };
    float coat_sc[3] = {
        (desc->coat_sc[0] == 0.0f && desc->coat_sc[1] == 0.0f && desc->coat_sc[2] == 0.0f) ? 0.9f : desc->coat_sc[0],
        (desc->coat_sc[0] == 0.0f && desc->coat_sc[1] == 0.0f && desc->coat_sc[2] == 0.0f) ? 1.3f : desc->coat_sc[1],
        (desc->coat_sc[0] == 0.0f && desc->coat_sc[1] == 0.0f && desc->coat_sc[2] == 0.0f) ? 0.7f : desc->coat_sc[2]
    };
    float coat_depth = (desc->coat_depth > 0.0f) ? desc->coat_depth : 1.2f;

    s6k_plan_op_t op;
    s6k_init_dispatch_op(&op, S6K_KERNEL_APPLY_LIVING_PREVIEW, S6K_SAMPLER_NONE,
        s6k_ceil_div_u32(desc->width, 8u), s6k_ceil_div_u32(desc->height, 8u), 1u, 128u);
    uint32_t* u = op.u.dispatch.uniform_u32;
    u[0]  = s6k_f32_to_u32(desc->wetness);
    u[1]  = s6k_f32_to_u32(desc->patina);
    u[2]  = s6k_f32_to_u32(desc->wear);
    u[3]  = s6k_f32_to_u32(desc->rough_bias);
    u[4]  = s6k_f32_to_u32(coat_kc[0]);
    u[5]  = s6k_f32_to_u32(coat_kc[1]);
    u[6]  = s6k_f32_to_u32(coat_kc[2]);
    u[7]  = s6k_f32_to_u32(coat_depth);
    u[8]  = s6k_f32_to_u32(coat_sc[0]);
    u[9]  = s6k_f32_to_u32(coat_sc[1]);
    u[10] = s6k_f32_to_u32(coat_sc[2]);
    u[11] = s6k_f32_to_u32(0.5f);
    u[12] = s6k_f32_to_u32(0.5f);
    u[13] = s6k_f32_to_u32(0.5f);
    u[14] = s6k_f32_to_u32(0.5f);
    u[15] = s6k_f32_to_u32(0.0f);

    s6k_bind_slot(&op, 1u, in0_id, 0u, 1u, desc->src0.layer, 1u, 0u);
    s6k_bind_slot(&op, 2u, in1_id, 0u, 1u, desc->src1.layer, 1u, 0u);
    s6k_bind_slot(&op, 3u, out0_id, 0u, 1u, desc->dst0.layer, 1u, 0u);
    s6k_bind_slot(&op, 4u, out1_id, 0u, 1u, desc->dst1.layer, 1u, 0u);
    st = s6k_pb_add_op(&b, &op);
    if (st != S6K_OK) goto fail;

    b.meta.width = desc->width;
    b.meta.height = desc->height;
    b.meta.mip_levels = 1u;
    b.meta.out_format0 = S6K_TEX_FMT_RGBA8_UNORM;
    b.meta.out_format1 = S6K_TEX_FMT_RGBA8_UNORM;
    st = s6k_pb_finalize(&b, out_plan);
    if (st != S6K_OK) goto fail;
    return S6K_OK;

fail:
    s6k_pb_destroy(&b);
    return st;
}

S6K_API const char* s6k_tex_format_name(s6k_tex_format_t format) {
    switch (format) {
        case S6K_TEX_FMT_RGBA8_UNORM:    return "rgba8unorm";
        case S6K_TEX_FMT_RGBA8_SRGB:     return "rgba8unorm-srgb";
        case S6K_TEX_FMT_RGBA16_FLOAT:   return "rgba16float";
        case S6K_TEX_FMT_RG8_UNORM:      return "rg8unorm";
        case S6K_TEX_FMT_RG16_UNORM:     return "rg16unorm";
        case S6K_TEX_FMT_BC5_RG_UNORM:   return "bc5-rg-unorm";
        case S6K_TEX_FMT_BC7_RGBA_UNORM: return "bc7-rgba-unorm";
        case S6K_TEX_FMT_BC7_RGBA_SRGB:  return "bc7-rgba-unorm-srgb";
        case S6K_TEX_FMT_ASTC_4X4_UNORM: return "astc-4x4-unorm";
        case S6K_TEX_FMT_ASTC_4X4_SRGB:  return "astc-4x4-unorm-srgb";
        default:                         return "none";
    }
}
