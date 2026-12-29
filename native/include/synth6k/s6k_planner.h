/*
 * Synth-6K v7.0 Native SDK — Shared Two-Stage CPU Planner IR (native/include/synth6k/s6k_planner.h)
 *
 * - Pure C11 header (C11 & C++20 compatible), ZERO GPU SDK headers (no vulkan.h / d3d12.h).
 * - Stage A (s6k_plan_*): Pure API-agnostic logical execution graph matching the shipped WebGPU
 *   baker 1:1 (dispatch order, kernel ID, workgroups, sampler mode, logical uniforms excluding
 *   backend physical row strides, buffer clears, and exact subresource copy rects).
 * - Stage B (s6k_lower_physical_plan): Backend physical lowering for Vulkan 1.2+ and DirectX 12:
 *   512B-aligned per-live-region staging slices, backend physical stride words (rowStrideVec4 /
 *   strideU32), Vulkan bufferRowLength, DX12 256B row pitch & Footprint.Width/Height, per-subresource
 *   texture barriers (mip, layer, D3D12CalcSubresource), DX12 single-subresource staging buffer
 *   UAV <-> COPY_SRC transitions, CBV upload ring offsets, and exact descriptor counts.
 */

#ifndef SYNTH6K_S6K_PLANNER_H
#define SYNTH6K_S6K_PLANNER_H

#include "synth6k/synth6k.h"
#include "s6k_shader_abi.h"
#include <string.h>

#ifdef __cplusplus
extern "C" {
#endif

#define S6K_PLANNER_ABI_VERSION  1u
#define S6K_PLAN_MAX_BINDINGS    12u
#define S6K_PLAN_MAX_UNIFORM_U32 32u /* 128 bytes — covers all 29 Phase-1 kernels */
#define S6K_PLAN_GLTF_MAX_OUTS   8u
#define S6K_PLAN_INVALID_RES_ID  0xFFFFFFFFu

/* =========================================================================
 * Backend, Format, Profile & Access Enums
 * ========================================================================= */
typedef enum s6k_backend_kind_t {
    S6K_BACKEND_VK   = 0,
    S6K_BACKEND_DX12 = 1
} s6k_backend_kind_t;

typedef enum s6k_output_profile_t {
    S6K_OUTPUT_PBR_2TEX            = 0,
    S6K_OUTPUT_DETAIL_HYBRID       = 1,
    S6K_OUTPUT_DETAIL_COMPACT_1TEX = 2
} s6k_output_profile_t;

typedef enum s6k_compression_mode_t {
    S6K_COMPRESS_AUTO         = 0,
    S6K_COMPRESS_BC           = 1,
    S6K_COMPRESS_ASTC         = 2,
    S6K_COMPRESS_UNCOMPRESSED = 3
} s6k_compression_mode_t;

typedef enum s6k_detail_alpha_t {
    S6K_DETAIL_ALPHA_HEIGHT = 0,
    S6K_DETAIL_ALPHA_AO     = 1
} s6k_detail_alpha_t;

typedef enum s6k_normal_precision_t {
    S6K_NORMAL_PREC_8BIT  = 0,
    S6K_NORMAL_PREC_16BIT = 1
} s6k_normal_precision_t;

typedef enum s6k_bake_mode_t {
    S6K_BAKE_MODE_AUTO       = 0,
    S6K_BAKE_MODE_TILED      = 1,
    S6K_BAKE_MODE_MONOLITHIC = 2
} s6k_bake_mode_t;

typedef enum s6k_antirepeat_rotate_t {
    S6K_AR_ROT_NONE = 0,
    S6K_AR_ROT_90   = 1,
    S6K_AR_ROT_FREE = 2,
    S6K_AR_ROT_FLOW = 3
} s6k_antirepeat_rotate_t;

typedef enum s6k_tex_format_t {
    S6K_TEX_FMT_NONE           = 0,
    S6K_TEX_FMT_RGBA8_UNORM    = 1,
    S6K_TEX_FMT_RGBA8_SRGB     = 2,
    S6K_TEX_FMT_RGBA16_FLOAT   = 3,
    S6K_TEX_FMT_RG8_UNORM      = 4,
    S6K_TEX_FMT_RG16_UNORM     = 5,
    S6K_TEX_FMT_BC5_RG_UNORM   = 6,
    S6K_TEX_FMT_BC7_RGBA_UNORM = 7,
    S6K_TEX_FMT_BC7_RGBA_SRGB  = 8,
    S6K_TEX_FMT_ASTC_4X4_UNORM = 9,
    S6K_TEX_FMT_ASTC_4X4_SRGB  = 10
} s6k_tex_format_t;

typedef enum s6k_res_access_t {
    S6K_ACCESS_UNDEFINED   = 0,
    S6K_ACCESS_SRV_COMPUTE = 1,
    S6K_ACCESS_UAV_COMPUTE = 2,
    S6K_ACCESS_COPY_SRC    = 3,
    S6K_ACCESS_COPY_DST    = 4,
    S6K_ACCESS_SHADER_READ = 5, /* Final caller-facing read state (VK SHADER_READ_ONLY / DX12 ALL_SHADER_RESOURCE) */
    S6K_ACCESS_COMMON      = 6
} s6k_res_access_t;

typedef enum s6k_plan_res_kind_t {
    S6K_PLAN_RES_BUFFER      = 0,
    S6K_PLAN_RES_TEX2D       = 1,
    S6K_PLAN_RES_TEX2D_ARRAY = 2
} s6k_plan_res_kind_t;

typedef enum s6k_plan_res_role_t {
    S6K_ROLE_UNKNOWN = 0,
    S6K_ROLE_UNIFORM_RING,
    S6K_ROLE_ALPHA_HIST,
    S6K_ROLE_ALPHA_SCALE,
    S6K_ROLE_STAGE0,
    S6K_ROLE_STAGE1,
    S6K_ROLE_NTC_MLP,
    S6K_ROLE_NTC_PBR_HEADER,
    S6K_ROLE_NCA_WEIGHTS,
    S6K_ROLE_NCA_DUMMY,
    S6K_ROLE_DUMMY_RGBA8,
    S6K_ROLE_NTC_G0,
    S6K_ROLE_NTC_G1,
    S6K_ROLE_NTC_STATE_BASE,
    S6K_ROLE_NTC_STATE_OUT,
    S6K_ROLE_NCA_STATE_A,
    S6K_ROLE_NCA_STATE_B,
    S6K_ROLE_WORK0,
    S6K_ROLE_WORK1,
    S6K_ROLE_COARSE0,
    S6K_ROLE_COARSE1,
    S6K_ROLE_AUX_BOX,
    S6K_ROLE_AUX_SCALED,
    S6K_ROLE_COARSE_EXT_BOX,
    S6K_ROLE_COARSE_EXT_SCALED,
    S6K_ROLE_EMISSIVE_WORK,
    S6K_ROLE_COARSE_EMISSIVE,
    S6K_ROLE_GLTF_WORK0,
    S6K_ROLE_GLTF_WORK1,
    S6K_ROLE_GLTF_WORK2,
    S6K_ROLE_SPOT_SCRATCH0,
    S6K_ROLE_SPOT_SCRATCH1,
    S6K_ROLE_SPOT_MIP_SCRATCH0,
    S6K_ROLE_SPOT_MIP_SCRATCH1,
    S6K_ROLE_SPOT_SEGMENTS,
    S6K_ROLE_FLOW_FIELD,
    S6K_ROLE_INPUT_TEX0,
    S6K_ROLE_INPUT_TEX1,
    S6K_ROLE_INPUT_TEX2,
    S6K_ROLE_OUTPUT_TEX0,
    S6K_ROLE_OUTPUT_TEX1,
    S6K_ROLE_GLTF_OUT_BASECOLOR,
    S6K_ROLE_GLTF_OUT_NORMAL,
    S6K_ROLE_GLTF_OUT_ORM,
    S6K_ROLE_GLTF_OUT_OCCLUSION,
    S6K_ROLE_GLTF_OUT_HEIGHT,
    S6K_ROLE_GLTF_OUT_THICKNESS,
    S6K_ROLE_GLTF_OUT_EMISSIVE,
    S6K_ROLE_GLTF_OUT_ANISO,
    S6K_ROLE_LIVING_OUT0,
    S6K_ROLE_LIVING_OUT1,
    S6K_ROLE_ANTIREPEAT_OUT0,
    S6K_ROLE_ANTIREPEAT_OUT1
} s6k_plan_res_role_t;

typedef enum s6k_upload_source_t {
    S6K_UPLOAD_NONE                     = 0,
    S6K_UPLOAD_PRESET_NTC_MLP           = 1, /* preset->ntcb.u_ntc_f32 (35,584 B) */
    S6K_UPLOAD_PRESET_NTC_PBR_HEADER    = 2, /* preset->ntcb.pbr_weights_f32 (1,024 B) */
    S6K_UPLOAD_PRESET_NCA_WEIGHTS       = 3, /* preset->ncap.gpu_weights_f32 */
    S6K_UPLOAD_PRESET_NTC_G0            = 4, /* preset->ntcb.g0_rgba (w0*h0*4 layers RGBA8) */
    S6K_UPLOAD_PRESET_NTC_G1            = 5, /* preset->ntcb.g1_rgba (w1*h1*2 layers RGBA8) */
    S6K_UPLOAD_PLAN_SPOT_SEGMENTS       = 6, /* plan->spot_segments_f32 (seg_count * 16 B) */
    S6K_UPLOAD_ZERO_1X1_RGBA8           = 7, /* 1x1 RGBA8 zero dummy */
    S6K_UPLOAD_ZERO_1X1_RGBA16F_ARRAY4  = 8, /* 1x1x4 RGBA16F zero dummy */
    S6K_UPLOAD_NEUTRAL_FLOW_1X1         = 9  /* 1x1 RGBA8 {128, 128, 0, 255} */
} s6k_upload_source_t;

typedef enum s6k_external_slot_t {
    S6K_EXT_SLOT_OUT0 = 0,
    S6K_EXT_SLOT_OUT1 = 1,
    S6K_EXT_SLOT_OUT2 = 2,
    S6K_EXT_SLOT_OUT3 = 3,
    S6K_EXT_SLOT_OUT4 = 4,
    S6K_EXT_SLOT_OUT5 = 5,
    S6K_EXT_SLOT_OUT6 = 6,
    S6K_EXT_SLOT_OUT7 = 7,
    S6K_EXT_SLOT_IN0  = 8,
    S6K_EXT_SLOT_IN1  = 9,
    S6K_EXT_SLOT_IN2  = 10,
    S6K_EXT_SLOT_IN3  = 11,
    S6K_EXT_SLOT_NONE = 255
} s6k_external_slot_t;

/* Resource usage flags (bitmask) */
#define S6K_RES_USAGE_SRV           (1u << 0)
#define S6K_RES_USAGE_UAV           (1u << 1)
#define S6K_RES_USAGE_COPY_SRC      (1u << 2)
#define S6K_RES_USAGE_COPY_DST      (1u << 3)
#define S6K_RES_USAGE_CBV           (1u << 4)
#define S6K_RES_USAGE_PRESET_UPLOAD (1u << 5)
#define S6K_RES_USAGE_SRGB_VIEWABLE (1u << 6)

typedef enum s6k_plan_op_kind_t {
    S6K_OP_DISPATCH         = 0,
    S6K_OP_CLEAR_BUFFER     = 1,
    S6K_OP_COPY_BUF_TO_TEX  = 2,
    S6K_OP_COPY_TEX_TO_TEX  = 3,
    /* Stage B synthesized synchronization ops (never present in Stage A) */
    S6K_OP_BARRIER_TEX      = 4,
    S6K_OP_BARRIER_BUF      = 5,
    S6K_OP_BARRIER_UAV      = 6
} s6k_plan_op_kind_t;

/* =========================================================================
 * External Target / Backend Capabilities / Copy Layout Structs
 * ========================================================================= */
typedef struct s6k_external_target {
    uint64_t         resource_key;   /* Opaque caller handle cast to uint64_t (0 = standalone/distinct) */
    uint32_t         layer;          /* Target array layer (default 0) */
    uint32_t         array_layers;   /* Total layers in caller texture (0 or 1 = 2D non-array) */
    uint32_t         mip_levels;     /* Total mip levels in caller texture (0 = auto) */
    s6k_res_access_t initial_access; /* Resource access state upon plan entry */
} s6k_external_target;

typedef struct s6k_backend_caps {
    uint32_t           struct_size;          /* Must equal sizeof(s6k_backend_caps) */
    s6k_backend_kind_t backend_kind;         /* S6K_BACKEND_VK or S6K_BACKEND_DX12 */
    uint32_t           copy_row_pitch_align; /* 1 for tight VK, 256 for DX12 */
    uint32_t           copy_offset_align;    /* 512 for VK & DX12 */
    uint32_t           cbv_offset_align;     /* 256 (0 -> defaults to 256) */
    uint32_t           max_tex_dim_2d;       /* 0 -> defaults to 16384 */
    uint8_t            supports_bc;          /* 1 if BC5/BC7 supported */
    uint8_t            supports_astc;        /* 1 if ASTC 4x4 supported */
    uint8_t            supports_unorm16;     /* 1 if RG16_UNORM supported */
    uint8_t            _pad0;
    s6k_res_access_t   final_output_access;  /* Final state for external outputs (default SHADER_READ) */
} s6k_backend_caps;

typedef struct s6k_copy_layout_t {
    uint32_t bytes_per_block;
    uint32_t block_w;
    uint32_t block_h;
    uint8_t  is_bc;
    uint8_t  is_astc;
    uint8_t  _pad[2];
    uint32_t tight_row_bytes;
    uint32_t row_pitch_bytes;
    uint32_t rows;
    uint32_t stride_units;          /* rowStrideVec4 (BC/ASTC) or strideU32 (detail pack) */
    uint32_t elem_stride_bytes;     /* 16 for RWStructuredBuffer<uint4>, 4 for RWStructuredBuffer<uint> */
    uint32_t vk_buffer_row_length;  /* 0 when tight, else (pitch / bytes_per_block) * block_w */
    uint32_t dx12_footprint_w;      /* is_bc ? max(4, align4(logical_w)) : logical_w */
    uint32_t dx12_footprint_h;      /* is_bc ? max(4, align4(logical_h)) : logical_h */
    uint64_t slice_byte_size;       /* (uint64_t)row_pitch_bytes * rows */
} s6k_copy_layout_t;

/* =========================================================================
 * Resource, Binding, Stage-Slice, and Operation Structs
 * ========================================================================= */
typedef struct s6k_plan_resource_t {
    uint32_t            id;
    s6k_plan_res_kind_t kind;
    s6k_plan_res_role_t role;
    s6k_tex_format_t    format;
    uint32_t            width;
    uint32_t            height;
    uint32_t            layers;
    uint32_t            mip_levels;
    uint64_t            byte_size;        /* Buffer bytes (updated by Stage B for stage0/1) */
    uint32_t            usage_flags;      /* Bitmask of S6K_RES_USAGE_* */
    uint8_t             is_external;      /* 1 = caller-owned input/output; 0 = planner-managed */
    uint8_t             is_external_out;  /* 1 = written external output */
    uint8_t             is_srgb_output;   /* 1 = eligible for sRGB sampled view (never detail scalarTex) */
    uint8_t             external_slot;    /* s6k_external_slot_t */
    s6k_upload_source_t upload_source;    /* Preset/static data uploaded before execution */
    s6k_res_access_t    initial_access;
    s6k_res_access_t    final_access;
    uint64_t            external_key;     /* Copied from s6k_external_target.resource_key */
    uint32_t            target_layer;     /* Logical target layer for this plan */
} s6k_plan_resource_t;

typedef struct s6k_plan_binding_t {
    uint32_t            vk_binding;       /* Vulkan set=0 binding index from s6k_shader_abi.h */
    int32_t             dx12_table_slot;  /* DX12 SRV/UAV descriptor table slot (-1 for CBV/sampler) */
    s6k_resource_kind_t resource_kind;    /* Matches s6k_shader_abi.h s6k_resource_kind_t */
    uint32_t            res_id;           /* Index into plan->resources[] (S6K_PLAN_INVALID_RES_ID for CBV/sampler) */
    uint32_t            base_mip;
    uint32_t            mip_count;
    uint32_t            base_layer;
    uint32_t            layer_count;
    uint8_t             is_uav;           /* 1 = storage/RW UAV, 0 = read-only SRV */
    uint8_t             _pad[3];
    uint32_t            buf_elem_stride;  /* DX12 StructureByteStride (16 or 4), 0 for textures/CBV */
    uint64_t            buf_offset;       /* Byte offset into buffer (Stage B fills staging slice offset) */
    uint64_t            buf_size;         /* Byte size of bound range (Stage B fills staging slice size) */
} s6k_plan_binding_t;

typedef struct s6k_stage_slice_t {
    uint32_t         buf_res_id;
    uint64_t         byte_offset;         /* Aligned to caps.copy_offset_align (512 B) */
    uint64_t         byte_size;
    uint32_t         row_pitch_bytes;
    uint32_t         rows;
    uint32_t         stride_units;        /* rowStrideVec4 or strideU32 */
    uint32_t         elem_stride_bytes;   /* 16 or 4 */
    uint32_t         vk_buffer_row_length;
    uint32_t         dx12_footprint_w;
    uint32_t         dx12_footprint_h;
    s6k_tex_format_t format;
} s6k_stage_slice_t;

typedef struct s6k_op_dispatch_t {
    s6k_kernel_id_t    kernel_id;
    s6k_sampler_mode_t sampler_mode;      /* Exact NONE/WRAP/CLAMP matching S6K_DX12_PSO_SPECS */
    int32_t            dx12_pso_index;    /* Precomputed s6k_dx12_find_pso_index() */
    uint32_t           wg_x;
    uint32_t           wg_y;
    uint32_t           wg_z;
    uint32_t           uniform_u32[S6K_PLAN_MAX_UNIFORM_U32];
    uint32_t           uniform_byte_size; /* <= 128, multiple of 16 */
    uint32_t           cbv_ring_offset;   /* Stage B: aligned byte offset in CBV upload ring */
    int32_t            stride_word_index; /* -1 if none, else 2 (filled by Stage B) */
    int32_t            stage_slice0;      /* -1 if none, else Stage-B slice index for stage0 output */
    int32_t            stage_slice1;      /* -1 if none, else Stage-B slice index for stage1 output */
    s6k_tex_format_t   stage_fmt0;        /* Format encoded into stage0 (for Stage B slice sizing) */
    s6k_tex_format_t   stage_fmt1;        /* Format encoded into stage1 (for Stage B slice sizing) */
    uint32_t           stage_logical_w;   /* Logical encode width (for Stage B slice sizing) */
    uint32_t           stage_logical_h;   /* Logical encode height (for Stage B slice sizing) */
    uint32_t           binding_count;
    s6k_plan_binding_t bindings[S6K_PLAN_MAX_BINDINGS];
    uint32_t           dx12_descriptor_offset; /* Stage B: offset in plan's DX12 SRV/UAV descriptor block */
} s6k_op_dispatch_t;

typedef struct s6k_op_clear_buffer_t {
    uint32_t res_id;
    uint64_t offset;
    uint64_t size; /* Exact 1032 once, then 1024 per mip for v6.7 cutout alphaHist */
} s6k_op_clear_buffer_t;

typedef struct s6k_op_copy_buf_to_tex_t {
    uint32_t         src_res_id;
    uint32_t         dst_res_id;
    int32_t          stage_slice_index; /* Stage B: index into phys->stage_slices[] */
    uint32_t         dst_mip;
    uint32_t         dst_layer;
    uint32_t         dst_x;
    uint32_t         dst_y;
    uint32_t         logical_w;
    uint32_t         logical_h;
    s6k_tex_format_t format;
    uint32_t         dx12_dst_subresource; /* Stage B: s6k_dx12_calc_subresource() */
} s6k_op_copy_buf_to_tex_t;

typedef struct s6k_op_copy_tex_to_tex_t {
    uint32_t src_res_id;
    uint32_t dst_res_id;
    uint32_t src_mip;
    uint32_t src_layer;
    uint32_t src_x;
    uint32_t src_y;
    uint32_t dst_mip;
    uint32_t dst_layer;
    uint32_t dst_x;
    uint32_t dst_y;
    uint32_t logical_w;
    uint32_t logical_h;
    uint32_t dx12_src_subresource; /* Stage B */
    uint32_t dx12_dst_subresource; /* Stage B */
} s6k_op_copy_tex_to_tex_t;

typedef struct s6k_op_barrier_tex_t {
    uint32_t         res_id;
    uint32_t         mip;
    uint32_t         layer;
    uint32_t         dx12_subresource;
    s6k_res_access_t before;
    s6k_res_access_t after;
} s6k_op_barrier_tex_t;

typedef struct s6k_op_barrier_buf_t {
    uint32_t         res_id;
    s6k_res_access_t before;
    s6k_res_access_t after;
} s6k_op_barrier_buf_t;

typedef struct s6k_op_barrier_uav_t {
    uint32_t res_id;
} s6k_op_barrier_uav_t;

typedef struct s6k_plan_op_t {
    s6k_plan_op_kind_t kind;
    union {
        s6k_op_dispatch_t        dispatch;
        s6k_op_clear_buffer_t    clear_buf;
        s6k_op_copy_buf_to_tex_t copy_b2t;
        s6k_op_copy_tex_to_tex_t copy_t2t;
        s6k_op_barrier_tex_t     barrier_tex;
        s6k_op_barrier_buf_t     barrier_buf;
        s6k_op_barrier_uav_t     barrier_uav;
    } u;
} s6k_plan_op_t;

/* =========================================================================
 * Resolved Output Metadata & Plan Containers
 * ========================================================================= */
typedef struct s6k_plan_output_meta_t {
    uint32_t               width;
    uint32_t               height;
    uint32_t               mip_levels;
    uint32_t               scalar_width;
    uint32_t               scalar_height;
    uint32_t               scalar_mip_levels;
    s6k_output_profile_t   output_profile;
    s6k_compression_mode_t resolved_compression;
    s6k_tex_format_t       out_format0;
    s6k_tex_format_t       out_format1;
    uint8_t                is_compressed;
    uint8_t                channel_mask;
    uint8_t                emissive_mode;
    uint8_t                border_clamp;
    float                  normal_range;
    float                  alpha_cutoff;
    float                  emissive_intensity;
    uint32_t               dirty_rect_count;
    uint32_t               dirty_tile_count;
    uint32_t               updated_mips;
} s6k_plan_output_meta_t;

/* Stage A: Pure API-Agnostic Logical Execution Plan */
typedef struct s6k_plan {
    uint32_t               abi_version;
    s6k_plan_output_meta_t meta;
    uint32_t               resource_count;
    s6k_plan_resource_t*   resources;
    uint32_t               op_count;
    s6k_plan_op_t*         ops;
    uint32_t               spot_segment_count;
    float*                 spot_segments_f32; /* 4 floats per segment: (ax, ay, bx, by) */
    s6k_allocator          allocator;
} s6k_plan;

/* Stage B: Backend-Lowered Physical Execution Plan (VK or DX12) */
typedef struct s6k_physical_plan {
    uint32_t               abi_version;
    s6k_backend_kind_t     backend_kind;
    s6k_plan_output_meta_t meta;
    uint32_t               resource_count;
    s6k_plan_resource_t*   resources;
    uint32_t               stage_slice_count;
    s6k_stage_slice_t*     stage_slices;
    uint32_t               op_count;
    s6k_plan_op_t*         ops;
    uint32_t               spot_segment_count;
    float*                 spot_segments_f32;
    /* Exact backend preflight budget requirements */
    uint32_t               required_dx12_descriptor_slots;
    uint32_t               required_vk_descriptor_sets;
    uint64_t               required_cbv_bytes;
    uint64_t               required_staging_bytes;
    uint64_t               total_transient_vram_bytes;
    /* Op counters */
    uint32_t               dispatch_count;
    uint32_t               clear_buffer_count;
    uint32_t               copy_buf_to_tex_count;
    uint32_t               copy_tex_to_tex_count;
    uint32_t               barrier_count;
    s6k_allocator          allocator;
} s6k_physical_plan;

/* =========================================================================
 * Stage A Input Descriptors (struct_size versioned)
 * ========================================================================= */
typedef struct s6k_bake_material_desc {
    uint32_t               struct_size; /* Must equal sizeof(s6k_bake_material_desc) */
    uint32_t               size;        /* Output width=height (power of 2, 64..4096; 0 -> 1024) */
    s6k_output_profile_t   output_profile;
    s6k_compression_mode_t compression;
    s6k_detail_alpha_t     detail_alpha;
    s6k_normal_precision_t normal_precision;
    s6k_bake_mode_t        bake_mode;
    uint32_t               tile_size;          /* 0 -> 1024 */
    uint32_t               seed_offset;
    uint8_t                generate_mips;      /* 1 = full mip chain, 0 = mip 0 only */
    uint8_t                linear_albedo_mips; /* 1 = unbiased checkerboard linear albedo mips */
    uint8_t                bc5_normal;         /* 1 = BC5 normal on pbr-2tex tex1 */
    uint8_t                supports_bc;        /* Hardware capability hint for AUTO compression */
    uint8_t                supports_astc;      /* Hardware capability hint for AUTO compression */
    uint8_t                supports_unorm16;   /* 1 = RG16_UNORM, 0 = RGBA16_FLOAT fallback */
    uint8_t                bc7_color_alpha;    /* 1 = opt-in BC7 Mode 5+4 rot=0 dual-index on tex0 color+roughness (bit12 -> cs_encode_bcn_ext) */
    uint8_t                _pad[1];
    float                  normal_range;       /* <= 0 or >= 0.9999 -> 1.0f */
    float                  scalar_scale;       /* <= 0 -> 1.0f; 0.5f for half-res detail scalar */
    float                  detail_strength;    /* Blueprint residual strength (<= 0 -> 1.0f unless negative) */
    uint8_t                has_detail_strength;/* 1 = use detail_strength verbatim (even 0.0f); 0 = default 1.0f */
    uint8_t                _pad1[3];
    s6k_external_target    target0;
    s6k_external_target    target1;
} s6k_bake_material_desc;

typedef struct s6k_bake_gltf_desc {
    uint32_t               struct_size; /* Must equal sizeof(s6k_bake_gltf_desc) */
    uint32_t               size;        /* Output width=height (64..4096; 0 -> 1024) */
    s6k_compression_mode_t compression;
    s6k_bake_mode_t        bake_mode;
    uint32_t               tile_size;   /* 0 -> 1024 */
    uint32_t               seed_offset;
    uint8_t                generate_mips;
    uint8_t                linear_albedo_mips;
    uint8_t                bc5_normal;
    uint8_t                supports_bc;
    uint8_t                supports_astc;
    uint8_t                emit_occlusion; /* 1 = emit separate occlusion map */
    uint8_t                emit_height;    /* 1 = emit height map */
    uint8_t                emit_thickness; /* 1 = emit thickness map when present */
    uint8_t                emit_emissive;  /* 1 = emit emissive map when present */
    uint8_t                emit_aniso;     /* 1 = emit anisotropy map when present */
    uint8_t                has_detail_strength;
    uint8_t                bc7_color_alpha; /* 1 = opt-in BC7 Mode 5+4 rot=0 dual-index on opaque baseColor tex0 */
    float                  fallback_metallic;
    float                  fallback_thickness;
    float                  normal_range;
    float                  detail_strength;
    float                  alpha_cutoff_override; /* 0.0f -> use preset alpha_cutoff; must be finite in [0, 1) */
    /* Slot order: 0=baseColor, 1=normal, 2=orm, 3=occlusion, 4=height, 5=thickness, 6=emissive, 7=aniso */
    s6k_external_target    targets[S6K_PLAN_GLTF_MAX_OUTS];
} s6k_bake_gltf_desc;

typedef struct s6k_cutout_mip_chain_desc {
    uint32_t            struct_size; /* Must equal sizeof(s6k_cutout_mip_chain_desc) */
    uint32_t            size;        /* Full texture size, e.g. 2048 */
    uint32_t            core_w;      /* Tile core width, e.g. 1024 */
    uint32_t            alpha_slot;  /* Channel slot in ext texture (0..3) */
    float               alpha_cutoff; /* 0.0f -> 0.5f; must be finite in [0, 1) */
    float               fallback_c0;  /* 0.0f -> 0.5f; must be finite in [0, 1] */
    float               scale_min;    /* 0.0f -> 0.5f; must be finite >= 0 and <= scale_max */
    float               scale_max;    /* 0.0f -> 4.0f; must be finite >= 0 and >= scale_min */
    s6k_external_target coarse_alb_target;
    s6k_external_target coarse_nrm_target;
    s6k_external_target coarse_ext_box_target;
    s6k_external_target coarse_ext_scaled_target;
} s6k_cutout_mip_chain_desc;

typedef struct s6k_pack_aux_desc {
    uint32_t            struct_size; /* Must equal sizeof(s6k_pack_aux_desc) */
    uint32_t            size;
    uint32_t            channel_mode;      /* 0=gray, 1=R, 2=G, 3=B, 4=A */
    uint32_t            aux_flags;         /* bit0=initZero, bit1=forceAlphaOne, bit2=useSlotOverride */
    uint32_t            slot_override;     /* 0..3 when bit2 set */
    uint32_t            seed_offset;
    uint8_t             has_prev_aux;      /* 1 = blend onto external input tex0 */
    uint8_t             _pad[3];
    s6k_external_target src_prev_aux;
    s6k_external_target dst_aux;
} s6k_pack_aux_desc;

typedef struct s6k_encode_rgba8_desc {
    uint32_t            struct_size; /* Must equal sizeof(s6k_encode_rgba8_desc) or S6K_ENCODE_RGBA8_DESC_SIZE_V70 */
    uint32_t            width;
    uint32_t            height;
    uint8_t             is_pair;           /* 0 = single layer, 1 = pair */
    uint8_t             generate_mips;
    uint8_t             is_srgb0;
    uint8_t             is_srgb1;
    uint8_t             bc5_tex1;
    uint8_t             enable_mode5_tex1;
    uint8_t             normal_weighted_tex1;
    uint8_t             uniform_weights;
    s6k_tex_format_t    dst_format0;       /* BC7_RGBA_UNORM / BC7_RGBA_SRGB */
    s6k_tex_format_t    dst_format1;       /* BC7_RGBA_UNORM / BC5_RG_UNORM */
    s6k_external_target src0;
    s6k_external_target src1;
    s6k_external_target dst0;
    s6k_external_target dst1;
    /* v7.1.5 additive tail (omitted when struct_size == S6K_ENCODE_RGBA8_DESC_SIZE_V70) */
    uint8_t             bc7_color_alpha_tex0; /* 1 = opt-in BC7 Mode 5+4 rot=0 dual-index on tex0 (bit12 -> cs_encode_bcn_ext) */
    uint8_t             _v715_pad[7];
} s6k_encode_rgba8_desc;

/** v7.0-v7.1.4 prefix byte size accepted by s6k_plan_encode_rgba8() for binary compatibility. */
#define S6K_ENCODE_RGBA8_DESC_SIZE_V70 ((uint32_t)offsetof(s6k_encode_rgba8_desc, bc7_color_alpha_tex0))

typedef struct s6k_encode_astc_desc {
    uint32_t            struct_size; /* Must equal sizeof(s6k_encode_astc_desc) */
    uint32_t            width;
    uint32_t            height;
    uint8_t             skip_tex0;
    uint8_t             skip_tex1;
    uint8_t             dual_plane_tex1;   /* bit0=dualPlane */
    uint8_t             normal_weighted_tex1;
    uint8_t             is_srgb0;
    uint8_t             generate_mips;
    uint8_t             _pad[2];
    s6k_external_target src0;
    s6k_external_target src1;
    s6k_external_target dst0;
    s6k_external_target dst1;
} s6k_encode_astc_desc;

/* Explicit-value bitmask for s6k_antirepeat_desc::value_mask.
 * When a bit is set, the corresponding field is honored verbatim (including 0.0f);
 * when clear, legacy v7.0/v7.1 sentinel coercion (<= 0 -> default) applies. */
#define S6K_AR_VAL_FLOW_STRENGTH     (1u << 0)
#define S6K_AR_VAL_CONTRAST_PRESERVE (1u << 1)
#define S6K_AR_VAL_HEIGHT_SHARPEN    (1u << 2)
#define S6K_AR_VAL_MEAN_ROUGH        (1u << 3)
#define S6K_AR_VAL_MEAN_ALB          (1u << 4)
#define S6K_AR_VAL_ALL               0x1Fu

typedef struct s6k_antirepeat_desc {
    uint32_t                struct_size; /* Must equal sizeof(s6k_antirepeat_desc) */
    uint32_t                out_w;
    uint32_t                out_h;
    uint32_t                src_w;
    uint32_t                src_h;
    uint32_t                flow_w; /* Used when rotate_mode == S6K_AR_ROT_FLOW */
    uint32_t                flow_h;
    s6k_antirepeat_rotate_t rotate_mode;
    float                   scale;
    float                   seed;
    float                   tile_offset[2];
    float                   mean_alb[3];
    float                   contrast_preserve;
    float                   mean_rough;
    float                   wrap_period;
    float                   height_sharpen;
    float                   uv_repeat;
    float                   normal_range;
    float                   flow_strength;
    uint8_t                 linear_albedo_mips;
    uint8_t                 has_flow_tex;
    uint8_t                 _pad[2];
    s6k_tex_format_t        src_format0;
    s6k_tex_format_t        src_format1;
    s6k_external_target     src0;
    s6k_external_target     src1;
    s6k_external_target     flow_tex;
    s6k_external_target     dst0;
    s6k_external_target     dst1;
    /* v7.1 additive tail fields (struct_size versioned) */
    uint32_t                seed_u32;      /* Raw 32-bit seed bits when has_seed_u32 != 0 (avoids f32 precision loss >= 2^24) */
    uint8_t                 has_seed_u32;  /* 1 = write seed_u32 bits directly to u[5]; 0 = convert float seed to uint32 */
    uint8_t                 seamless;      /* 1 = snap wrap_period and scale to even hex-lattice period for seamless tiling */
    uint8_t                 value_mask;    /* S6K_AR_VAL_* bits: fields to honor verbatim (incl. 0.0f) */
    uint8_t                 _pad_ar;
} s6k_antirepeat_desc;

typedef struct s6k_spot_segment {
    float ax;
    float ay;
    float bx;
    float by;
} s6k_spot_segment;

typedef struct s6k_surface_edit_desc {
    uint32_t                struct_size; /* Must equal sizeof(s6k_surface_edit_desc) */
    uint32_t                tex_w;
    uint32_t                tex_h;
    uint32_t                mip_levels;      /* 0 -> auto full chain */
    s6k_tex_format_t        format0;         /* RGBA8_UNORM or BC7_RGBA_UNORM */
    s6k_tex_format_t        format1;         /* RGBA8_UNORM, BC7_RGBA_UNORM, or BC5_RG_UNORM */
    uint32_t                segment_count;   /* >= 1; > 1 or force_multi -> cs_spot_edit_multi */
    const s6k_spot_segment* segments;
    uint8_t                 force_multi;     /* 1 = always use cs_spot_edit_multi */
    uint8_t                 is_capsule;      /* Used when single segment cs_spot_edit */
    uint8_t                 wrap;            /* 1 = toroidal wrap */
    uint8_t                 update_mips;     /* 1 = update dirty mip chain */
    float                   radius;
    float                   height_delta;
    float                   wetness;
    float                   patina;
    float                   wear;
    float                   rim_strength;
    float                   normal_strength;
    float                   coat_kc[3];
    float                   coat_depth;
    float                   coat_sc[3];
    float                   rough_bias;
    s6k_external_target     target0;            /* Read + write target texture 0 (layer = target0.layer) */
    s6k_external_target     target1;            /* Read + write target texture 1 (layer = target1.layer) */
    /* v7.1 additive tail fields (struct_size versioned) */
    float                   normal_range;       /* <= 0 or >= 0.9999 -> 1.0f; finite (0.05..1.0] */
    uint8_t                 linear_albedo_mips; /* 1 = linear-space albedo/microLuma mip averaging */
    uint8_t                 _pad_m03[3];
} s6k_surface_edit_desc;

typedef struct s6k_living_preview_desc {
    uint32_t            struct_size; /* Must equal sizeof(s6k_living_preview_desc) */
    uint32_t            width;
    uint32_t            height;
    float               wetness;
    float               patina;
    float               wear;
    float               rough_bias;
    float               coat_kc[3];
    float               coat_depth;
    float               coat_sc[3];
    s6k_tex_format_t    src_format0;
    s6k_tex_format_t    src_format1;
    s6k_external_target src0;
    s6k_external_target src1;
    s6k_external_target dst0;
    s6k_external_target dst1;
} s6k_living_preview_desc;

/* =========================================================================
 * Inline Helper Utilities (Exact DX12 Subresource & Default Initializers)
 * ========================================================================= */

/** Exact D3D12CalcSubresource(mip, arraySlice, planeSlice=0, mipLevels, arraySize). */
static inline uint32_t s6k_dx12_calc_subresource(
    uint32_t mip_slice,
    uint32_t array_slice,
    uint32_t mip_levels,
    uint32_t array_size
) {
    (void)array_size;
    return mip_slice + array_slice * mip_levels;
}

static inline void s6k_backend_caps_init_vk(s6k_backend_caps* out_caps) {
    if (!out_caps) return;
    out_caps->struct_size          = (uint32_t)sizeof(s6k_backend_caps);
    out_caps->backend_kind         = S6K_BACKEND_VK;
    out_caps->copy_row_pitch_align = 1u;
    out_caps->copy_offset_align    = 512u;
    out_caps->cbv_offset_align     = 256u;
    out_caps->max_tex_dim_2d       = 16384u;
    out_caps->supports_bc          = 1u;
    out_caps->supports_astc        = 0u;
    out_caps->supports_unorm16     = 1u;
    out_caps->_pad0                = 0u;
    out_caps->final_output_access  = S6K_ACCESS_SHADER_READ;
}

static inline void s6k_backend_caps_init_dx12(s6k_backend_caps* out_caps) {
    if (!out_caps) return;
    out_caps->struct_size          = (uint32_t)sizeof(s6k_backend_caps);
    out_caps->backend_kind         = S6K_BACKEND_DX12;
    out_caps->copy_row_pitch_align = 256u;
    out_caps->copy_offset_align    = 512u;
    out_caps->cbv_offset_align     = 256u;
    out_caps->max_tex_dim_2d       = 16384u;
    out_caps->supports_bc          = 1u;
    out_caps->supports_astc        = 0u;
    out_caps->supports_unorm16     = 1u;
    out_caps->_pad0                = 0u;
    out_caps->final_output_access  = S6K_ACCESS_SHADER_READ;
}

/**
 * Initialize s6k_antirepeat_desc with standard defaults and explicit value_mask bits
 * so setting flow_strength / contrast_preserve / height_sharpen / mean_rough to 0.0f
 * is honored verbatim without legacy zero-sentinel coercion.
 */
static inline void s6k_antirepeat_desc_init(s6k_antirepeat_desc* out_desc) {
    if (!out_desc) return;
    memset(out_desc, 0, sizeof(*out_desc));
    out_desc->struct_size       = (uint32_t)sizeof(s6k_antirepeat_desc);
    out_desc->scale             = 4.0f;
    out_desc->contrast_preserve = 0.85f;
    out_desc->mean_rough        = 0.65f;
    out_desc->height_sharpen    = 0.85f;
    out_desc->uv_repeat         = 1.0f;
    out_desc->normal_range      = 1.0f;
    out_desc->flow_strength     = 1.0f;
    out_desc->value_mask        = (uint8_t)(S6K_AR_VAL_FLOW_STRENGTH
                                          | S6K_AR_VAL_CONTRAST_PRESERVE
                                          | S6K_AR_VAL_HEIGHT_SHARPEN
                                          | S6K_AR_VAL_MEAN_ROUGH);
}

/* =========================================================================
 * Planner API Functions
 * ========================================================================= */

/** Compute exact tight/aligned buffer-to-texture copy layout (VK bufferRowLength & DX12 Footprint). */
S6K_API s6k_status s6k_compute_copy_layout(
    s6k_tex_format_t   format,
    uint32_t           logical_w,
    uint32_t           logical_h,
    uint32_t           row_pitch_align,
    s6k_copy_layout_t* out_layout
);

/* --- Stage A: Pure API-Agnostic Logical Plan Builders --- */

S6K_API s6k_status s6k_plan_bake_material(
    const s6k_preset*             preset,
    const s6k_bake_material_desc* desc,
    const s6k_allocator*          allocator,
    s6k_plan**                    out_plan
);

S6K_API s6k_status s6k_plan_bake_gltf_pbr(
    const s6k_preset*         preset,
    const s6k_bake_gltf_desc* desc,
    const s6k_allocator*      allocator,
    s6k_plan**                out_plan
);

/**
 * 2-pass global cutout mip chain over repeated core_w x core_w external inputs
 * (IN0/IN1/IN2 sized core_w x core_w, repeated across quadrants when core_w < size).
 * For distinct full-size (size x size, mip 0) external inputs, use s6k_plan_cutout_mip_chain_full().
 */
S6K_API s6k_status s6k_plan_cutout_mip_chain(
    const s6k_cutout_mip_chain_desc* desc,
    const s6k_allocator*             allocator,
    s6k_plan**                       out_plan
);

/**
 * 2-pass global cutout mip chain over full-size (size x size, mip 0) external inputs
 * (IN0/IN1/IN2 sized size x size). When core_w < size, crops each quadrant into internal
 * core_w x core_w tile work textures, accumulates global mip-0 reference coverage in Pass 1,
 * and solves global Castano coverage preservation across mips 1..N in Pass 2.
 */
S6K_API s6k_status s6k_plan_cutout_mip_chain_full(
    const s6k_cutout_mip_chain_desc* desc,
    const s6k_allocator*             allocator,
    s6k_plan**                       out_plan
);

S6K_API s6k_status s6k_plan_pack_aux(
    const s6k_preset*        preset,
    const s6k_pack_aux_desc* desc,
    const s6k_allocator*     allocator,
    s6k_plan**               out_plan
);

S6K_API s6k_status s6k_plan_encode_rgba8(
    const s6k_encode_rgba8_desc* desc,
    const s6k_allocator*         allocator,
    s6k_plan**                   out_plan
);

S6K_API s6k_status s6k_plan_encode_astc(
    const s6k_encode_astc_desc* desc,
    const s6k_allocator*        allocator,
    s6k_plan**                  out_plan
);

S6K_API s6k_status s6k_plan_antirepeat(
    const s6k_antirepeat_desc* desc,
    const s6k_allocator*       allocator,
    s6k_plan**                 out_plan
);

S6K_API s6k_status s6k_plan_surface_edit(
    const s6k_surface_edit_desc* desc,
    const s6k_allocator*         allocator,
    s6k_plan**                   out_plan
);

S6K_API s6k_status s6k_plan_living_preview(
    const s6k_living_preview_desc* desc,
    const s6k_allocator*           allocator,
    s6k_plan**                     out_plan
);

S6K_API void s6k_plan_free(s6k_plan* plan);

/* --- Stage B: Backend Physical Lowering (VK & DX12) --- */

S6K_API s6k_status s6k_lower_physical_plan(
    const s6k_plan*         logical_plan,
    const s6k_backend_caps* caps,
    const s6k_allocator*    allocator,
    s6k_physical_plan**     out_phys_plan
);

S6K_API void s6k_physical_plan_free(s6k_physical_plan* phys_plan);

/** Human-readable format name (matches WebGPU/JS format strings, e.g. "bc7-rgba-unorm"). */
S6K_API const char* s6k_tex_format_name(s6k_tex_format_t format);

/** Human-readable role name (matches Stage-A trace role strings, e.g. "output_tex0"). */
S6K_API const char* s6k_plan_res_role_name(s6k_plan_res_role_t role);

#ifdef __cplusplus
}
#endif

#endif /* SYNTH6K_S6K_PLANNER_H */
