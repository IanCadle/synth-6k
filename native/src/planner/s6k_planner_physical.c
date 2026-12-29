/*
 * Synth-6K v7.0 Native SDK — Stage B Backend Physical Plan Lowering
 * (native/src/planner/s6k_planner_physical.c)
 *
 * Pure C11, zero GPU headers, strict /W4 /WX /fp:precise.
 * Lowers an API-agnostic Stage-A logical plan into a Vulkan 1.2+ or DirectX 12
 * physical execution plan with:
 *   - 512B-aligned per-live-output-region staging slices (never colliding across
 *     16 tiles or disjoint wrapped edit rects)
 *   - Exact backend row pitches, Vulkan bufferRowLength, DX12 Footprint.Width/Height,
 *     and patched physical stride uniform words (rowStrideVec4 / strideU32)
 *   - Per-subresource texture barriers (mip, layer, D3D12CalcSubresource)
 *   - Single-subresource staging buffer UAV <-> COPY_SRC transitions
 *   - Exact CBV upload ring offsets, required_dx12_descriptor_slots, required_vk_descriptor_sets
 */

#include "s6k_planner_internal.h"

static uint32_t s6k_gcd_u32(uint32_t a, uint32_t b) {
    while (b != 0u) {
        uint32_t t = a % b;
        a = b;
        b = t;
    }
    return a ? a : 1u;
}

static uint32_t s6k_lcm_u32(uint32_t a, uint32_t b) {
    if (a == 0u) return b;
    if (b == 0u) return a;
    return (a / s6k_gcd_u32(a, b)) * b;
}

S6K_API s6k_status s6k_compute_copy_layout(
    s6k_tex_format_t   format,
    uint32_t           logical_w,
    uint32_t           logical_h,
    uint32_t           row_pitch_align,
    s6k_copy_layout_t* out_layout
) {
    if (!out_layout || logical_w == 0u || logical_h == 0u) {
        return S6K_ERR_INVALID_ARG;
    }
    memset(out_layout, 0, sizeof(*out_layout));

    uint32_t bpb = 0u;
    uint32_t bw = 1u;
    uint32_t bh = 1u;
    uint8_t  is_bc = 0u;
    uint8_t  is_astc = 0u;
    uint32_t elem_stride = 4u;
    uint32_t min_row_align = 4u;
    uint32_t tight_row = 0u;
    uint32_t shader_min_row = 0u;
    uint32_t rows = logical_h;

    switch (format) {
        case S6K_TEX_FMT_RGBA8_UNORM:
        case S6K_TEX_FMT_RGBA8_SRGB:
            bpb = 4u; bw = 1u; bh = 1u; elem_stride = 4u; min_row_align = 4u;
            tight_row = logical_w * 4u;
            shader_min_row = tight_row;
            break;
        case S6K_TEX_FMT_RG8_UNORM:
            /* cs_detail_pack_normal_buf mode=0 writes 2 pixels per uint32_t (4 bytes). */
            bpb = 2u; bw = 1u; bh = 1u; elem_stride = 4u; min_row_align = 4u;
            tight_row = logical_w * 2u;
            shader_min_row = ((logical_w + 1u) >> 1u) * 4u;
            break;
        case S6K_TEX_FMT_RG16_UNORM:
            bpb = 4u; bw = 1u; bh = 1u; elem_stride = 4u; min_row_align = 4u;
            tight_row = logical_w * 4u;
            shader_min_row = tight_row;
            break;
        case S6K_TEX_FMT_RGBA16_FLOAT:
            bpb = 8u; bw = 1u; bh = 1u; elem_stride = 4u; min_row_align = 8u;
            tight_row = logical_w * 8u;
            shader_min_row = tight_row;
            break;
        case S6K_TEX_FMT_BC5_RG_UNORM:
        case S6K_TEX_FMT_BC7_RGBA_UNORM:
        case S6K_TEX_FMT_BC7_RGBA_SRGB: {
            uint32_t bx = s6k_max_u32(1u, (logical_w + 3u) >> 2u);
            uint32_t by = s6k_max_u32(1u, (logical_h + 3u) >> 2u);
            bpb = 16u; bw = 4u; bh = 4u; is_bc = 1u; elem_stride = 16u; min_row_align = 16u;
            tight_row = bx * 16u;
            shader_min_row = tight_row;
            rows = by;
            break;
        }
        case S6K_TEX_FMT_ASTC_4X4_UNORM:
        case S6K_TEX_FMT_ASTC_4X4_SRGB: {
            uint32_t bx = s6k_max_u32(1u, (logical_w + 3u) >> 2u);
            uint32_t by = s6k_max_u32(1u, (logical_h + 3u) >> 2u);
            bpb = 16u; bw = 4u; bh = 4u; is_astc = 1u; elem_stride = 16u; min_row_align = 16u;
            tight_row = bx * 16u;
            shader_min_row = tight_row;
            rows = by;
            break;
        }
        default:
            return S6K_ERR_INVALID_ARG;
    }

    uint32_t req_align = (row_pitch_align > 0u) ? row_pitch_align : 1u;
    uint32_t eff_align = s6k_lcm_u32(req_align, min_row_align);
    uint32_t row_pitch = s6k_align_up_u32(shader_min_row, eff_align);

    uint32_t vk_row_len = 0u;
    if (row_pitch != tight_row) {
        vk_row_len = (row_pitch / bpb) * bw;
    }

    uint32_t dx12_w = (is_bc || is_astc) ? s6k_max_u32(4u, s6k_align_up_u32(logical_w, 4u)) : logical_w;
    uint32_t dx12_h = (is_bc || is_astc) ? s6k_max_u32(4u, s6k_align_up_u32(logical_h, 4u)) : logical_h;

    out_layout->bytes_per_block      = bpb;
    out_layout->block_w              = bw;
    out_layout->block_h              = bh;
    out_layout->is_bc                = is_bc;
    out_layout->is_astc              = is_astc;
    out_layout->tight_row_bytes      = tight_row;
    out_layout->row_pitch_bytes      = row_pitch;
    out_layout->rows                 = rows;
    out_layout->stride_units         = row_pitch / elem_stride;
    out_layout->elem_stride_bytes    = elem_stride;
    out_layout->vk_buffer_row_length = vk_row_len;
    out_layout->dx12_footprint_w     = dx12_w;
    out_layout->dx12_footprint_h     = dx12_h;
    out_layout->slice_byte_size      = (uint64_t)row_pitch * (uint64_t)rows;
    return S6K_OK;
}

typedef struct s6k_phys_builder {
    s6k_allocator      alloc;
    s6k_plan_op_t*     ops;
    uint32_t           op_count;
    uint32_t           op_cap;
    s6k_stage_slice_t* slices;
    uint32_t           slice_count;
    uint32_t           slice_cap;
} s6k_phys_builder;

static s6k_status s6k_pb_push_op(s6k_phys_builder* pb, const s6k_plan_op_t* op) {
    if (pb->op_count == pb->op_cap) {
        uint32_t new_cap = pb->op_cap ? pb->op_cap * 2u : 128u;
        size_t old_bytes = (size_t)pb->op_cap * sizeof(s6k_plan_op_t);
        size_t new_bytes = (size_t)new_cap * sizeof(s6k_plan_op_t);
        s6k_plan_op_t* next = (s6k_plan_op_t*)s6k_mem_alloc(&pb->alloc, new_bytes, 8u);
        if (!next) return S6K_ERR_OUT_OF_HOST_MEMORY;
        if (pb->ops) {
            memcpy(next, pb->ops, old_bytes);
            s6k_mem_free(&pb->alloc, pb->ops, old_bytes);
        }
        pb->ops = next;
        pb->op_cap = new_cap;
    }
    pb->ops[pb->op_count++] = *op;
    return S6K_OK;
}

static s6k_status s6k_pb_push_slice(s6k_phys_builder* pb, const s6k_stage_slice_t* sl, int32_t* out_idx) {
    if (pb->slice_count == pb->slice_cap) {
        uint32_t new_cap = pb->slice_cap ? pb->slice_cap * 2u : 32u;
        size_t old_bytes = (size_t)pb->slice_cap * sizeof(s6k_stage_slice_t);
        size_t new_bytes = (size_t)new_cap * sizeof(s6k_stage_slice_t);
        s6k_stage_slice_t* next = (s6k_stage_slice_t*)s6k_mem_alloc(&pb->alloc, new_bytes, 8u);
        if (!next) return S6K_ERR_OUT_OF_HOST_MEMORY;
        if (pb->slices) {
            memcpy(next, pb->slices, old_bytes);
            s6k_mem_free(&pb->alloc, pb->slices, old_bytes);
        }
        pb->slices = next;
        pb->slice_cap = new_cap;
    }
    *out_idx = (int32_t)pb->slice_count;
    pb->slices[pb->slice_count++] = *sl;
    return S6K_OK;
}

static uint64_t s6k_estimate_tex_vram_bytes(const s6k_plan_resource_t* r) {
    if (r->kind == S6K_PLAN_RES_BUFFER) return r->byte_size;
    uint32_t mips = s6k_max_u32(1u, r->mip_levels);
    uint32_t layers = s6k_max_u32(1u, r->layers);
    uint64_t total = 0u;
    for (uint32_t m = 0u; m < mips; ++m) {
        uint32_t mw = s6k_max_u32(1u, r->width >> m);
        uint32_t mh = s6k_max_u32(1u, r->height >> m);
        s6k_copy_layout_t lay;
        if (s6k_compute_copy_layout(r->format, mw, mh, 1u, &lay) == S6K_OK) {
            total += (uint64_t)lay.tight_row_bytes * (uint64_t)lay.rows;
        }
    }
    return total * (uint64_t)layers;
}

typedef struct s6k_res_state_track {
    s6k_res_access_t  buf_state;
    uint8_t           buf_touched;
    uint32_t          sub_count;
    s6k_res_access_t* sub_states;
    uint8_t*          sub_touched;
    uint64_t          stage_cursor;
    int32_t           last_stage_slice;
} s6k_res_state_track;

static s6k_status s6k_emit_buf_barrier(
    s6k_phys_builder*    pb,
    s6k_res_state_track* trk,
    uint32_t             res_id,
    s6k_res_access_t     need,
    uint32_t*            barrier_count
) {
    s6k_res_access_t cur = trk->buf_state;
    if (cur != need) {
        s6k_plan_op_t bop;
        memset(&bop, 0, sizeof(bop));
        bop.kind = S6K_OP_BARRIER_BUF;
        bop.u.barrier_buf.res_id = res_id;
        bop.u.barrier_buf.before = cur;
        bop.u.barrier_buf.after  = need;
        s6k_status st = s6k_pb_push_op(pb, &bop);
        if (st != S6K_OK) return st;
        (*barrier_count)++;
        trk->buf_state = need;
    } else if (cur == S6K_ACCESS_UAV_COMPUTE && need == S6K_ACCESS_UAV_COMPUTE) {
        s6k_plan_op_t uop;
        memset(&uop, 0, sizeof(uop));
        uop.kind = S6K_OP_BARRIER_UAV;
        uop.u.barrier_uav.res_id = res_id;
        s6k_status st = s6k_pb_push_op(pb, &uop);
        if (st != S6K_OK) return st;
        (*barrier_count)++;
    }
    trk->buf_touched = 1u;
    return S6K_OK;
}

static s6k_status s6k_emit_tex_barrier(
    s6k_phys_builder*          pb,
    const s6k_plan_resource_t* res,
    s6k_res_state_track*       trk,
    uint32_t                   mip,
    uint32_t                   layer,
    s6k_res_access_t           need,
    uint32_t*                  barrier_count
) {
    uint32_t mips = s6k_max_u32(1u, res->mip_levels);
    uint32_t layers = s6k_max_u32(1u, res->layers);
    if (mip >= mips || layer >= layers) return S6K_ERR_INVALID_ARG;
    uint32_t sub_idx = s6k_dx12_calc_subresource(mip, layer, mips, layers);
    s6k_res_access_t cur = trk->sub_states[sub_idx];
    if (cur != need) {
        s6k_plan_op_t bop;
        memset(&bop, 0, sizeof(bop));
        bop.kind = S6K_OP_BARRIER_TEX;
        bop.u.barrier_tex.res_id           = res->id;
        bop.u.barrier_tex.mip              = mip;
        bop.u.barrier_tex.layer            = layer;
        bop.u.barrier_tex.dx12_subresource = sub_idx;
        bop.u.barrier_tex.before           = cur;
        bop.u.barrier_tex.after            = need;
        s6k_status st = s6k_pb_push_op(pb, &bop);
        if (st != S6K_OK) return st;
        (*barrier_count)++;
        trk->sub_states[sub_idx] = need;
    } else if (cur == S6K_ACCESS_UAV_COMPUTE && need == S6K_ACCESS_UAV_COMPUTE) {
        s6k_plan_op_t uop;
        memset(&uop, 0, sizeof(uop));
        uop.kind = S6K_OP_BARRIER_UAV;
        uop.u.barrier_uav.res_id = res->id;
        s6k_status st = s6k_pb_push_op(pb, &uop);
        if (st != S6K_OK) return st;
        (*barrier_count)++;
    }
    trk->sub_touched[sub_idx] = 1u;
    return S6K_OK;
}

S6K_API s6k_status s6k_lower_physical_plan(
    const s6k_plan*         logical_plan,
    const s6k_backend_caps* caps,
    const s6k_allocator*    allocator,
    s6k_physical_plan**     out_phys_plan
) {
    if (!out_phys_plan) return S6K_ERR_INVALID_ARG;
    *out_phys_plan = NULL;
    if (!logical_plan || !caps) return S6K_ERR_INVALID_ARG;
    if (caps->struct_size != (uint32_t)sizeof(s6k_backend_caps)) return S6K_ERR_INVALID_ARG;
    if (caps->backend_kind != S6K_BACKEND_VK && caps->backend_kind != S6K_BACKEND_DX12) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_allocator alloc;
    s6k_status st = s6k_resolve_allocator(allocator, &alloc);
    if (st != S6K_OK) return st;

    uint32_t row_pitch_align = caps->copy_row_pitch_align ? caps->copy_row_pitch_align
        : (caps->backend_kind == S6K_BACKEND_DX12 ? 256u : 1u);
    uint32_t offset_align = caps->copy_offset_align ? caps->copy_offset_align : 512u;
    uint32_t cbv_align = caps->cbv_offset_align ? caps->cbv_offset_align : 256u;
    uint32_t max_dim = caps->max_tex_dim_2d ? caps->max_tex_dim_2d : 16384u;
    s6k_res_access_t final_out_access = (caps->final_output_access != S6K_ACCESS_UNDEFINED)
        ? caps->final_output_access : S6K_ACCESS_SHADER_READ;

    /* Preflight capability checks against logical resources */
    for (uint32_t i = 0u; i < logical_plan->resource_count; ++i) {
        const s6k_plan_resource_t* r = &logical_plan->resources[i];
        if (r->kind != S6K_PLAN_RES_BUFFER) {
            if (r->width > max_dim || r->height > max_dim) {
                return S6K_ERR_INVALID_ARG;
            }
            if (s6k_fmt_is_bc(r->format) && !caps->supports_bc) {
                return S6K_ERR_FEATURE_NOT_ENABLED;
            }
            if (s6k_fmt_is_astc(r->format) && !caps->supports_astc) {
                return S6K_ERR_FEATURE_NOT_ENABLED;
            }
            if (r->format == S6K_TEX_FMT_RG16_UNORM && !caps->supports_unorm16) {
                return S6K_ERR_FEATURE_NOT_ENABLED;
            }
        }
    }

    uint32_t res_count = logical_plan->resource_count;
    s6k_plan_resource_t* resources = NULL;
    if (res_count > 0u) {
        resources = (s6k_plan_resource_t*)s6k_mem_alloc(&alloc, (size_t)res_count * sizeof(s6k_plan_resource_t), 8u);
        if (!resources) return S6K_ERR_OUT_OF_HOST_MEMORY;
        memcpy(resources, logical_plan->resources, (size_t)res_count * sizeof(s6k_plan_resource_t));
    }

    s6k_res_state_track* tracks = NULL;
    if (res_count > 0u) {
        tracks = (s6k_res_state_track*)s6k_mem_calloc(&alloc, res_count, sizeof(s6k_res_state_track), 8u);
        if (!tracks) {
            s6k_mem_free(&alloc, resources, (size_t)res_count * sizeof(s6k_plan_resource_t));
            return S6K_ERR_OUT_OF_HOST_MEMORY;
        }
    }

    s6k_phys_builder pb;
    memset(&pb, 0, sizeof(pb));
    pb.alloc = alloc;

    /* Initialize per-subresource state trackers */
    for (uint32_t i = 0u; i < res_count; ++i) {
        s6k_plan_resource_t* r = &resources[i];
        tracks[i].buf_state        = r->initial_access;
        tracks[i].last_stage_slice = -1;
        if (r->kind != S6K_PLAN_RES_BUFFER) {
            uint32_t mips = s6k_max_u32(1u, r->mip_levels);
            uint32_t layers = s6k_max_u32(1u, r->layers);
            uint32_t sub_count = mips * layers;
            tracks[i].sub_count = sub_count;
            tracks[i].sub_states = (s6k_res_access_t*)s6k_mem_alloc(&alloc, (size_t)sub_count * sizeof(s6k_res_access_t), 8u);
            tracks[i].sub_touched = (uint8_t*)s6k_mem_calloc(&alloc, sub_count, sizeof(uint8_t), 4u);
            if (!tracks[i].sub_states || !tracks[i].sub_touched) {
                st = S6K_ERR_OUT_OF_HOST_MEMORY;
                goto fail;
            }
            for (uint32_t s = 0u; s < sub_count; ++s) {
                tracks[i].sub_states[s] = r->initial_access;
            }
        }
    }

    uint32_t dx12_desc_cursor = 0u;
    uint32_t vk_desc_sets = 0u;
    uint64_t cbv_cursor = 0u;
    uint32_t dispatch_count = 0u;
    uint32_t clear_count = 0u;
    uint32_t b2t_count = 0u;
    uint32_t t2t_count = 0u;
    uint32_t barrier_count = 0u;

    for (uint32_t oi = 0u; oi < logical_plan->op_count; ++oi) {
        s6k_plan_op_t op = logical_plan->ops[oi];

        if (op.kind == S6K_OP_DISPATCH) {
            s6k_op_dispatch_t* d = &op.u.dispatch;
            if ((uint32_t)d->kernel_id >= S6K_PHASE1_KERNEL_COUNT) {
                st = S6K_ERR_INVALID_ARG;
                goto fail;
            }
            const s6k_kernel_abi_t* abi = &S6K_KERNEL_ABI[d->kernel_id];

            /* Allocate unique 512B-aligned staging slices if this dispatch writes staging buffers */
            d->stage_slice0 = -1;
            d->stage_slice1 = -1;
            uint32_t patched_stride_units = 0u;
            int has_patched_stride = 0;

            for (uint32_t bi = 0u; bi < d->binding_count; ++bi) {
                s6k_plan_binding_t* b = &d->bindings[bi];
                if (b->res_id >= res_count) {
                    st = S6K_ERR_INVALID_ARG;
                    goto fail;
                }
                const s6k_plan_resource_t* r = &resources[b->res_id];
                if (b->is_uav && r->kind == S6K_PLAN_RES_BUFFER &&
                    (r->role == S6K_ROLE_STAGE0 || r->role == S6K_ROLE_STAGE1)) {
                    s6k_tex_format_t fmt = (r->role == S6K_ROLE_STAGE0) ? d->stage_fmt0 : d->stage_fmt1;
                    if (fmt != S6K_TEX_FMT_NONE) {
                        s6k_copy_layout_t lay;
                        st = s6k_compute_copy_layout(fmt, d->stage_logical_w, d->stage_logical_h, row_pitch_align, &lay);
                        if (st != S6K_OK) goto fail;

                        uint64_t off = s6k_align_up_u64(tracks[b->res_id].stage_cursor, offset_align);
                        tracks[b->res_id].stage_cursor = off + lay.slice_byte_size;

                        s6k_stage_slice_t sl;
                        memset(&sl, 0, sizeof(sl));
                        sl.buf_res_id           = b->res_id;
                        sl.byte_offset          = off;
                        sl.byte_size            = lay.slice_byte_size;
                        sl.row_pitch_bytes      = lay.row_pitch_bytes;
                        sl.rows                 = lay.rows;
                        sl.stride_units         = lay.stride_units;
                        sl.elem_stride_bytes    = lay.elem_stride_bytes;
                        sl.vk_buffer_row_length = lay.vk_buffer_row_length;
                        sl.dx12_footprint_w     = lay.dx12_footprint_w;
                        sl.dx12_footprint_h     = lay.dx12_footprint_h;
                        sl.format               = fmt;

                        int32_t sl_idx = -1;
                        st = s6k_pb_push_slice(&pb, &sl, &sl_idx);
                        if (st != S6K_OK) goto fail;

                        tracks[b->res_id].last_stage_slice = sl_idx;
                        if (r->role == S6K_ROLE_STAGE0) d->stage_slice0 = sl_idx;
                        else                            d->stage_slice1 = sl_idx;

                        b->buf_offset      = off;
                        b->buf_size        = lay.slice_byte_size;
                        b->buf_elem_stride = lay.elem_stride_bytes;
                        patched_stride_units = lay.stride_units;
                        has_patched_stride = 1;
                    } else {
                        /* Skipped output slot (e.g. skipTex0 or skipTex1): bind safe 256B view at 0 */
                        if (tracks[b->res_id].stage_cursor < 256u) {
                            tracks[b->res_id].stage_cursor = 256u;
                        }
                        b->buf_offset = 0u;
                        b->buf_size   = 256u;
                    }
                } else if (r->kind == S6K_PLAN_RES_BUFFER && b->buf_size == 0u) {
                    b->buf_offset = 0u;
                    b->buf_size   = r->byte_size;
                }
            }

            if (d->stride_word_index >= 0 && d->stride_word_index < (int32_t)S6K_PLAN_MAX_UNIFORM_U32) {
                if (!has_patched_stride) {
                    st = S6K_ERR_INVALID_ARG;
                    goto fail;
                }
                d->uniform_u32[d->stride_word_index] = patched_stride_units;
            }

            /* Emit pre-dispatch barriers for all bound resources (including skipped staging slots
             * so DX12 D3D12Debug/GBV never sees a bound staging UAV left in COPY_SOURCE state). */
            for (uint32_t bi = 0u; bi < d->binding_count; ++bi) {
                const s6k_plan_binding_t* b = &d->bindings[bi];
                const s6k_plan_resource_t* r = &resources[b->res_id];
                s6k_res_access_t need = b->is_uav ? S6K_ACCESS_UAV_COMPUTE : S6K_ACCESS_SRV_COMPUTE;

                if (r->kind == S6K_PLAN_RES_BUFFER) {
                    st = s6k_emit_buf_barrier(&pb, &tracks[b->res_id], b->res_id, need, &barrier_count);
                    if (st != S6K_OK) goto fail;
                } else {
                    uint32_t m_cnt = s6k_max_u32(1u, b->mip_count);
                    uint32_t l_cnt = s6k_max_u32(1u, b->layer_count);
                    for (uint32_t l = 0u; l < l_cnt; ++l) {
                        for (uint32_t m = 0u; m < m_cnt; ++m) {
                            st = s6k_emit_tex_barrier(
                                &pb, r, &tracks[b->res_id],
                                b->base_mip + m, b->base_layer + l, need, &barrier_count);
                            if (st != S6K_OK) goto fail;
                        }
                    }
                }
            }

            /* Assign CBV upload ring offset & DX12 descriptor table slot offset */
            uint32_t u_bytes = s6k_max_u32(16u, d->uniform_byte_size);
            cbv_cursor = s6k_align_up_u64(cbv_cursor, cbv_align);
            d->cbv_ring_offset = (uint32_t)cbv_cursor;
            cbv_cursor += s6k_align_up_u32(u_bytes, cbv_align);

            d->dx12_descriptor_offset = dx12_desc_cursor;
            dx12_desc_cursor += abi->dx12_table_descriptor_count;
            vk_desc_sets++;
            dispatch_count++;

            st = s6k_pb_push_op(&pb, &op);
            if (st != S6K_OK) goto fail;

        } else if (op.kind == S6K_OP_CLEAR_BUFFER) {
            uint32_t rid = op.u.clear_buf.res_id;
            if (rid >= res_count || resources[rid].kind != S6K_PLAN_RES_BUFFER) {
                st = S6K_ERR_INVALID_ARG;
                goto fail;
            }
            /* Both VK vkCmdFillBuffer (TRANSFER_WRITE) and DX12 CopyBufferRegion (COPY_DEST) use COPY_DST */
            st = s6k_emit_buf_barrier(&pb, &tracks[rid], rid, S6K_ACCESS_COPY_DST, &barrier_count);
            if (st != S6K_OK) goto fail;
            clear_count++;
            st = s6k_pb_push_op(&pb, &op);
            if (st != S6K_OK) goto fail;

        } else if (op.kind == S6K_OP_COPY_BUF_TO_TEX) {
            s6k_op_copy_buf_to_tex_t* c = &op.u.copy_b2t;
            if (c->src_res_id >= res_count || c->dst_res_id >= res_count) {
                st = S6K_ERR_INVALID_ARG;
                goto fail;
            }
            const s6k_plan_resource_t* dst = &resources[c->dst_res_id];
            if (dst->kind == S6K_PLAN_RES_BUFFER) {
                st = S6K_ERR_INVALID_ARG;
                goto fail;
            }
            int32_t sl_idx = tracks[c->src_res_id].last_stage_slice;
            if (sl_idx < 0 || (uint32_t)sl_idx >= pb.slice_count) {
                st = S6K_ERR_INVALID_ARG;
                goto fail;
            }
            c->stage_slice_index = sl_idx;
            c->dx12_dst_subresource = s6k_dx12_calc_subresource(
                c->dst_mip, c->dst_layer, s6k_max_u32(1u, dst->mip_levels), s6k_max_u32(1u, dst->layers));

            /* Single-subresource staging buffer UAV -> COPY_SRC transition + dst subresource -> COPY_DST */
            st = s6k_emit_buf_barrier(&pb, &tracks[c->src_res_id], c->src_res_id, S6K_ACCESS_COPY_SRC, &barrier_count);
            if (st != S6K_OK) goto fail;
            st = s6k_emit_tex_barrier(&pb, dst, &tracks[c->dst_res_id], c->dst_mip, c->dst_layer, S6K_ACCESS_COPY_DST, &barrier_count);
            if (st != S6K_OK) goto fail;

            b2t_count++;
            st = s6k_pb_push_op(&pb, &op);
            if (st != S6K_OK) goto fail;

        } else if (op.kind == S6K_OP_COPY_TEX_TO_TEX) {
            s6k_op_copy_tex_to_tex_t* c = &op.u.copy_t2t;
            if (c->src_res_id >= res_count || c->dst_res_id >= res_count) {
                st = S6K_ERR_INVALID_ARG;
                goto fail;
            }
            const s6k_plan_resource_t* src = &resources[c->src_res_id];
            const s6k_plan_resource_t* dst = &resources[c->dst_res_id];
            c->dx12_src_subresource = s6k_dx12_calc_subresource(
                c->src_mip, c->src_layer, s6k_max_u32(1u, src->mip_levels), s6k_max_u32(1u, src->layers));
            c->dx12_dst_subresource = s6k_dx12_calc_subresource(
                c->dst_mip, c->dst_layer, s6k_max_u32(1u, dst->mip_levels), s6k_max_u32(1u, dst->layers));

            st = s6k_emit_tex_barrier(&pb, src, &tracks[c->src_res_id], c->src_mip, c->src_layer, S6K_ACCESS_COPY_SRC, &barrier_count);
            if (st != S6K_OK) goto fail;
            st = s6k_emit_tex_barrier(&pb, dst, &tracks[c->dst_res_id], c->dst_mip, c->dst_layer, S6K_ACCESS_COPY_DST, &barrier_count);
            if (st != S6K_OK) goto fail;

            t2t_count++;
            st = s6k_pb_push_op(&pb, &op);
            if (st != S6K_OK) goto fail;
        } else {
            /* Stage A logical plan must not contain Stage B barriers */
            st = S6K_ERR_INVALID_ARG;
            goto fail;
        }
    }

    /* Final transitions for all touched subresources of external resources (outputs AND inputs,
     * leaving untouched array layers alone and deduplicating across shared non-zero external_keys
     * so in-place aliases never emit conflicting or duplicate final barriers). */
    for (uint32_t i = 0u; i < res_count; ++i) {
        s6k_plan_resource_t* r = &resources[i];
        if (!r->is_external) continue;
        s6k_res_access_t fin = S6K_ACCESS_UNDEFINED;
        if (r->is_external_out) {
            fin = (r->final_access != S6K_ACCESS_UNDEFINED) ? r->final_access : final_out_access;
        } else {
            fin = (r->final_access != S6K_ACCESS_UNDEFINED) ? r->final_access
                : ((r->initial_access != S6K_ACCESS_UNDEFINED) ? r->initial_access : final_out_access);
        }
        if (r->kind == S6K_PLAN_RES_BUFFER) {
            if (tracks[i].buf_touched) {
                int skip_alias = 0;
                if (r->external_key != 0u) {
                    for (uint32_t j = 0u; j < res_count; ++j) {
                        if (j == i) continue;
                        const s6k_plan_resource_t* o = &resources[j];
                        if (!o->is_external || o->kind != S6K_PLAN_RES_BUFFER || o->external_key != r->external_key) continue;
                        if (!tracks[j].buf_touched) continue;
                        if ((!r->is_external_out && o->is_external_out) ||
                            (r->is_external_out == o->is_external_out && j < i)) {
                            skip_alias = 1;
                            break;
                        }
                    }
                }
                if (!skip_alias) {
                    st = s6k_emit_buf_barrier(&pb, &tracks[i], i, fin, &barrier_count);
                    if (st != S6K_OK) goto fail;
                }
            }
        } else {
            uint32_t mips = s6k_max_u32(1u, r->mip_levels);
            uint32_t layers = s6k_max_u32(1u, r->layers);
            for (uint32_t l = 0u; l < layers; ++l) {
                for (uint32_t m = 0u; m < mips; ++m) {
                    uint32_t sub = s6k_dx12_calc_subresource(m, l, mips, layers);
                    if (!tracks[i].sub_touched[sub]) continue;
                    int skip_alias = 0;
                    if (r->external_key != 0u) {
                        for (uint32_t j = 0u; j < res_count; ++j) {
                            if (j == i) continue;
                            const s6k_plan_resource_t* o = &resources[j];
                            if (!o->is_external || o->kind == S6K_PLAN_RES_BUFFER || o->external_key != r->external_key) continue;
                            uint32_t om = s6k_max_u32(1u, o->mip_levels);
                            uint32_t ol = s6k_max_u32(1u, o->layers);
                            if (m >= om || l >= ol) continue;
                            uint32_t osub = s6k_dx12_calc_subresource(m, l, om, ol);
                            if (!tracks[j].sub_touched[osub]) continue;
                            if ((!r->is_external_out && o->is_external_out) ||
                                (r->is_external_out == o->is_external_out && j < i)) {
                                skip_alias = 1;
                                break;
                            }
                        }
                    }
                    if (!skip_alias) {
                        st = s6k_emit_tex_barrier(&pb, r, &tracks[i], m, l, fin, &barrier_count);
                        if (st != S6K_OK) goto fail;
                    }
                }
            }
        }
    }

    /* Finalize staging buffer sizes & VRAM estimates */
    uint64_t total_staging_bytes = 0u;
    uint64_t total_transient_bytes = 0u;
    for (uint32_t i = 0u; i < res_count; ++i) {
        s6k_plan_resource_t* r = &resources[i];
        if (r->kind == S6K_PLAN_RES_BUFFER && (r->role == S6K_ROLE_STAGE0 || r->role == S6K_ROLE_STAGE1)) {
            uint64_t sz = s6k_align_up_u64(tracks[i].stage_cursor > 0u ? tracks[i].stage_cursor : 256u, 256u);
            r->byte_size = sz;
            total_staging_bytes += sz;
        }
        if (!r->is_external) {
            total_transient_bytes += s6k_estimate_tex_vram_bytes(r);
        }
    }

    /* Assemble final s6k_physical_plan */
    s6k_physical_plan* phys = (s6k_physical_plan*)s6k_mem_calloc(&alloc, 1u, sizeof(s6k_physical_plan), 8u);
    if (!phys) {
        st = S6K_ERR_OUT_OF_HOST_MEMORY;
        goto fail;
    }

    float* segs_copy = NULL;
    if (logical_plan->spot_segment_count > 0u && logical_plan->spot_segments_f32) {
        size_t seg_bytes = (size_t)logical_plan->spot_segment_count * 4u * sizeof(float);
        segs_copy = (float*)s6k_mem_alloc(&alloc, seg_bytes, 16u);
        if (!segs_copy) {
            s6k_mem_free(&alloc, phys, sizeof(s6k_physical_plan));
            st = S6K_ERR_OUT_OF_HOST_MEMORY;
            goto fail;
        }
        memcpy(segs_copy, logical_plan->spot_segments_f32, seg_bytes);
    }

    /* Shrink-fit ops & slices arrays so s6k_physical_plan_free knows exact allocated sizes */
    s6k_plan_op_t* exact_ops = NULL;
    if (pb.op_count > 0u) {
        exact_ops = (s6k_plan_op_t*)s6k_mem_alloc(&alloc, (size_t)pb.op_count * sizeof(s6k_plan_op_t), 8u);
        if (!exact_ops) {
            if (segs_copy) s6k_mem_free(&alloc, segs_copy, (size_t)logical_plan->spot_segment_count * 4u * sizeof(float));
            s6k_mem_free(&alloc, phys, sizeof(s6k_physical_plan));
            st = S6K_ERR_OUT_OF_HOST_MEMORY;
            goto fail;
        }
        memcpy(exact_ops, pb.ops, (size_t)pb.op_count * sizeof(s6k_plan_op_t));
    }
    if (pb.ops) {
        s6k_mem_free(&alloc, pb.ops, (size_t)pb.op_cap * sizeof(s6k_plan_op_t));
        pb.ops = NULL;
    }

    s6k_stage_slice_t* exact_slices = NULL;
    if (pb.slice_count > 0u) {
        exact_slices = (s6k_stage_slice_t*)s6k_mem_alloc(&alloc, (size_t)pb.slice_count * sizeof(s6k_stage_slice_t), 8u);
        if (!exact_slices) {
            if (exact_ops) s6k_mem_free(&alloc, exact_ops, (size_t)pb.op_count * sizeof(s6k_plan_op_t));
            if (segs_copy) s6k_mem_free(&alloc, segs_copy, (size_t)logical_plan->spot_segment_count * 4u * sizeof(float));
            s6k_mem_free(&alloc, phys, sizeof(s6k_physical_plan));
            st = S6K_ERR_OUT_OF_HOST_MEMORY;
            goto fail;
        }
        memcpy(exact_slices, pb.slices, (size_t)pb.slice_count * sizeof(s6k_stage_slice_t));
    }
    if (pb.slices) {
        s6k_mem_free(&alloc, pb.slices, (size_t)pb.slice_cap * sizeof(s6k_stage_slice_t));
        pb.slices = NULL;
    }

    /* Free temporary tracker memory */
    for (uint32_t i = 0u; i < res_count; ++i) {
        if (tracks[i].sub_states)  s6k_mem_free(&alloc, tracks[i].sub_states, (size_t)tracks[i].sub_count * sizeof(s6k_res_access_t));
        if (tracks[i].sub_touched) s6k_mem_free(&alloc, tracks[i].sub_touched, (size_t)tracks[i].sub_count * sizeof(uint8_t));
    }
    if (tracks) s6k_mem_free(&alloc, tracks, (size_t)res_count * sizeof(s6k_res_state_track));

    phys->abi_version                    = S6K_PLANNER_ABI_VERSION;
    phys->backend_kind                   = caps->backend_kind;
    phys->meta                           = logical_plan->meta;
    phys->resource_count                 = res_count;
    phys->resources                      = resources;
    phys->stage_slice_count              = pb.slice_count;
    phys->stage_slices                   = exact_slices;
    phys->op_count                       = pb.op_count;
    phys->ops                            = exact_ops;
    phys->spot_segment_count             = logical_plan->spot_segment_count;
    phys->spot_segments_f32              = segs_copy;
    phys->required_dx12_descriptor_slots = dx12_desc_cursor;
    phys->required_vk_descriptor_sets    = vk_desc_sets;
    phys->required_cbv_bytes             = cbv_cursor;
    phys->required_staging_bytes         = total_staging_bytes;
    phys->total_transient_vram_bytes     = total_transient_bytes;
    phys->dispatch_count                 = dispatch_count;
    phys->clear_buffer_count             = clear_count;
    phys->copy_buf_to_tex_count          = b2t_count;
    phys->copy_tex_to_tex_count          = t2t_count;
    phys->barrier_count                  = barrier_count;
    phys->allocator                      = alloc;

    *out_phys_plan = phys;
    return S6K_OK;

fail:
    if (pb.ops)    s6k_mem_free(&alloc, pb.ops, (size_t)pb.op_cap * sizeof(s6k_plan_op_t));
    if (pb.slices) s6k_mem_free(&alloc, pb.slices, (size_t)pb.slice_cap * sizeof(s6k_stage_slice_t));
    if (tracks) {
        for (uint32_t i = 0u; i < res_count; ++i) {
            if (tracks[i].sub_states)  s6k_mem_free(&alloc, tracks[i].sub_states, (size_t)tracks[i].sub_count * sizeof(s6k_res_access_t));
            if (tracks[i].sub_touched) s6k_mem_free(&alloc, tracks[i].sub_touched, (size_t)tracks[i].sub_count * sizeof(uint8_t));
        }
        s6k_mem_free(&alloc, tracks, (size_t)res_count * sizeof(s6k_res_state_track));
    }
    if (resources) s6k_mem_free(&alloc, resources, (size_t)res_count * sizeof(s6k_plan_resource_t));
    return st;
}

S6K_API void s6k_physical_plan_free(s6k_physical_plan* phys_plan) {
    if (!phys_plan) return;
    s6k_allocator alloc = phys_plan->allocator;
    if (phys_plan->resources) {
        s6k_mem_free(&alloc, phys_plan->resources, (size_t)phys_plan->resource_count * sizeof(s6k_plan_resource_t));
    }
    if (phys_plan->stage_slices) {
        s6k_mem_free(&alloc, phys_plan->stage_slices, (size_t)phys_plan->stage_slice_count * sizeof(s6k_stage_slice_t));
    }
    if (phys_plan->ops) {
        s6k_mem_free(&alloc, phys_plan->ops, (size_t)phys_plan->op_count * sizeof(s6k_plan_op_t));
    }
    if (phys_plan->spot_segments_f32) {
        s6k_mem_free(&alloc, phys_plan->spot_segments_f32, (size_t)phys_plan->spot_segment_count * 4u * sizeof(float));
    }
    s6k_mem_free(&alloc, phys_plan, sizeof(s6k_physical_plan));
}

S6K_API const char* s6k_plan_res_role_name(s6k_plan_res_role_t role) {
    switch (role) {
        case S6K_ROLE_UNIFORM_RING:       return "uniform_ring";
        case S6K_ROLE_ALPHA_HIST:         return "alpha_hist";
        case S6K_ROLE_ALPHA_SCALE:        return "alpha_scale";
        case S6K_ROLE_STAGE0:             return "stage0";
        case S6K_ROLE_STAGE1:             return "stage1";
        case S6K_ROLE_NTC_MLP:            return "ntc_mlp";
        case S6K_ROLE_NTC_PBR_HEADER:     return "ntc_pbr_header";
        case S6K_ROLE_NCA_WEIGHTS:        return "nca_weights";
        case S6K_ROLE_NCA_DUMMY:          return "nca_dummy";
        case S6K_ROLE_DUMMY_RGBA8:        return "dummy_rgba8";
        case S6K_ROLE_NTC_G0:             return "ntc_g0";
        case S6K_ROLE_NTC_G1:             return "ntc_g1";
        case S6K_ROLE_NTC_STATE_BASE:     return "ntc_state_base";
        case S6K_ROLE_NTC_STATE_OUT:      return "ntc_state_out";
        case S6K_ROLE_NCA_STATE_A:        return "nca_state_a";
        case S6K_ROLE_NCA_STATE_B:        return "nca_state_b";
        case S6K_ROLE_WORK0:              return "work0";
        case S6K_ROLE_WORK1:              return "work1";
        case S6K_ROLE_COARSE0:            return "coarse0";
        case S6K_ROLE_COARSE1:            return "coarse1";
        case S6K_ROLE_AUX_BOX:            return "aux_box";
        case S6K_ROLE_AUX_SCALED:         return "aux_scaled";
        case S6K_ROLE_COARSE_EXT_BOX:     return "coarse_ext_box";
        case S6K_ROLE_COARSE_EXT_SCALED:  return "coarse_ext_scaled";
        case S6K_ROLE_EMISSIVE_WORK:      return "emissive_work";
        case S6K_ROLE_COARSE_EMISSIVE:    return "coarse_emissive";
        case S6K_ROLE_GLTF_WORK0:         return "gltf_work0";
        case S6K_ROLE_GLTF_WORK1:         return "gltf_work1";
        case S6K_ROLE_GLTF_WORK2:         return "gltf_work2";
        case S6K_ROLE_SPOT_SCRATCH0:      return "spot_scratch0";
        case S6K_ROLE_SPOT_SCRATCH1:      return "spot_scratch1";
        case S6K_ROLE_SPOT_MIP_SCRATCH0:  return "spot_mip_scratch0";
        case S6K_ROLE_SPOT_MIP_SCRATCH1:  return "spot_mip_scratch1";
        case S6K_ROLE_SPOT_SEGMENTS:      return "spot_segments";
        case S6K_ROLE_FLOW_FIELD:         return "flow_field";
        case S6K_ROLE_INPUT_TEX0:         return "input_tex0";
        case S6K_ROLE_INPUT_TEX1:         return "input_tex1";
        case S6K_ROLE_INPUT_TEX2:         return "input_tex2";
        case S6K_ROLE_OUTPUT_TEX0:        return "output_tex0";
        case S6K_ROLE_OUTPUT_TEX1:        return "output_tex1";
        case S6K_ROLE_GLTF_OUT_BASECOLOR: return "gltf_out_baseColor";
        case S6K_ROLE_GLTF_OUT_NORMAL:    return "gltf_out_normal";
        case S6K_ROLE_GLTF_OUT_ORM:       return "gltf_out_orm";
        case S6K_ROLE_GLTF_OUT_OCCLUSION: return "gltf_out_occlusion";
        case S6K_ROLE_GLTF_OUT_HEIGHT:    return "gltf_out_height";
        case S6K_ROLE_GLTF_OUT_THICKNESS: return "gltf_out_thickness";
        case S6K_ROLE_GLTF_OUT_EMISSIVE:  return "gltf_out_emissive";
        case S6K_ROLE_GLTF_OUT_ANISO:     return "gltf_out_anisotropy";
        case S6K_ROLE_LIVING_OUT0:        return "living_out0";
        case S6K_ROLE_LIVING_OUT1:        return "living_out1";
        case S6K_ROLE_ANTIREPEAT_OUT0:    return "antirepeat_out0";
        case S6K_ROLE_ANTIREPEAT_OUT1:    return "antirepeat_out1";
        default:                          return "unknown";
    }
}
