/*
 * Synth-6K v7.0 Native SDK — DirectX 12 Backend C11 Flat ABI (native/include/synth6k/synth6k_dx12.h)
 *
 * - Pure C11 public header (usable from both C11 and C++20 callers).
 * - Supports BOTH standalone device creation (hardware GPU or Microsoft WARP)
 *   AND external engine injection (caller-owned ID3D12Device* + caller-owned
 *   ID3D12GraphicsCommandList* + caller-owned shader-visible CBV/SRV/UAV heap slice).
 * - Engine Injection Discipline:
 *     * s6k_dx12_record_* NEVER calls SetDescriptorHeaps() or WaitForGpu().
 *     * s6k_dx12_record_* NEVER allocates a second CPU UAV heap (alphaHist clears
 *       use CopyBufferRegion from a permanently zeroed upload buffer).
 *     * 100% preflight-before-recording atomicity: any validation failure or
 *       S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED returns BEFORE mutating command list,
 *       descriptor heap, or scratch cursors.
 */

#ifndef SYNTH6K_SYNTH6K_DX12_H
#define SYNTH6K_SYNTH6K_DX12_H

#include <stddef.h>
#include <stdint.h>

#ifndef WIN32_LEAN_AND_MEAN
  #define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
  #define NOMINMAX
#endif
#include <d3d12.h>

#include "synth6k/synth6k.h"

#ifdef __cplusplus
extern "C" {
#endif

/* Forward declaration for low-level Stage-B planner integration (optional for callers). */
struct s6k_physical_plan;

/* Opaque handles */
typedef struct s6k_dx12_context       s6k_dx12_context;
typedef struct s6k_dx12_frame_scratch s6k_dx12_frame_scratch;
typedef struct s6k_dx12_material      s6k_dx12_material;

/* =========================================================================
 * Public Enums
 * ========================================================================= */
typedef enum s6k_dx12_output_profile {
    S6K_DX12_PROFILE_PBR_2TEX            = 0,
    S6K_DX12_PROFILE_DETAIL_HYBRID       = 1,
    S6K_DX12_PROFILE_DETAIL_COMPACT_1TEX = 2
} s6k_dx12_output_profile;

typedef enum s6k_dx12_compression {
    S6K_DX12_COMPRESSION_AUTO         = 0,
    S6K_DX12_COMPRESSION_UNCOMPRESSED = 1,
    S6K_DX12_COMPRESSION_BC           = 2,
    S6K_DX12_COMPRESSION_ASTC         = 3
} s6k_dx12_compression;

typedef enum s6k_dx12_normal_precision {
    S6K_DX12_NORMAL_8BIT  = 0,
    S6K_DX12_NORMAL_16BIT = 1
} s6k_dx12_normal_precision;

typedef enum s6k_dx12_detail_alpha {
    S6K_DX12_DETAIL_ALPHA_HEIGHT = 0,
    S6K_DX12_DETAIL_ALPHA_AO     = 1
} s6k_dx12_detail_alpha;

typedef enum s6k_dx12_antirepeat_rotate {
    S6K_DX12_AR_ROT_NONE = 0,
    S6K_DX12_AR_ROT_90   = 1,
    S6K_DX12_AR_ROT_FREE = 2,
    S6K_DX12_AR_ROT_FLOW = 3
} s6k_dx12_antirepeat_rotate;

/* Values for s6k_dx12_bake_options::use_mode_q and s6k_dx12_gltf_options::bake_mode */
#define S6K_DX12_BAKE_MODE_AUTO       0u
#define S6K_DX12_BAKE_MODE_TILED      1u
#define S6K_DX12_BAKE_MODE_MONOLITHIC 2u

#define S6K_DX12_GLTF_MAX_SLOTS       8u

/* =========================================================================
 * Context, Capabilities, and 4-Bucket VRAM Ledger
 * ========================================================================= */
typedef struct s6k_dx12_context_desc {
    uint32_t             struct_size;          /* Must equal sizeof(s6k_dx12_context_desc) or S6K_DX12_CONTEXT_DESC_SIZE_V70 */
    ID3D12Device*        device;               /* NULL => standalone device creation; non-NULL => injected mode */
    uint32_t             enable_debug_layer;   /* Standalone: enable ID3D12Debug before device creation */
    uint32_t             gpu_based_validation; /* Standalone: enable GPU-based validation (optional, slower) */
    uint32_t             prefer_warp;          /* Standalone: select Microsoft WARP via EnumWarpAdapter */
    const s6k_allocator* allocator;            /* Optional host allocator (NULL => default) */
    /* v7.1.4 additive tail (omitted when struct_size == S6K_DX12_CONTEXT_DESC_SIZE_V70) */
    uint32_t             enable_dred;          /* Standalone: force-enable DRED auto-breadcrumbs & page-fault data */
    const char*          adapter_selector;     /* Optional adapter selector: index, VVVV:DDDD, or case-insensitive substring (NULL => S6K_ADAPTER env or default) */
} s6k_dx12_context_desc;

/** v7.0-v7.1.3 prefix byte size accepted by s6k_dx12_context_create() for binary compatibility. */
#define S6K_DX12_CONTEXT_DESC_SIZE_V70 ((uint32_t)offsetof(s6k_dx12_context_desc, enable_dred))

typedef struct s6k_dx12_adapter_identity {
    uint32_t struct_size;        /* Filled with sizeof(s6k_dx12_adapter_identity) */
    uint32_t vendor_id;          /* DXGI_ADAPTER_DESC1::VendorId */
    uint32_t device_id;          /* DXGI_ADAPTER_DESC1::DeviceId */
    uint32_t subsys_id;          /* DXGI_ADAPTER_DESC1::SubSysId */
    uint32_t revision;           /* DXGI_ADAPTER_DESC1::Revision */
    uint32_t luid_low;           /* DXGI_ADAPTER_DESC1::AdapterLuid.LowPart */
    int32_t  luid_high;          /* DXGI_ADAPTER_DESC1::AdapterLuid.HighPart */
    uint32_t dred_enabled;       /* 1 if DRED auto-breadcrumbs & page-fault reporting enabled before device creation */
    uint32_t gbv_enabled;        /* 1 if GPU-based validation was enabled before device creation */
    char     driver_version[64]; /* Real UMD version "A.B.C.D" via CheckInterfaceSupport, else "WARP"/"WDDM" */
} s6k_dx12_adapter_identity;

typedef struct s6k_dx12_caps {
    uint32_t struct_size;             /* Filled with sizeof(s6k_dx12_caps) */
    uint32_t supports_bc;             /* 1 if BC5_UNORM + BC7_UNORM TEXTURE2D sampling supported */
    uint32_t supports_astc;           /* 1 if native ASTC 4x4 TEXTURE2D sampling supported (0 on desktop Windows) */
    uint32_t supports_unorm16;        /* 1 if R16G16_UNORM TEXTURE2D sampling supported */
    uint32_t is_warp;                 /* 1 if running on Microsoft WARP software adapter */
    uint32_t is_injected;             /* 1 if caller supplied an external ID3D12Device* */
    uint32_t debug_layer_active;      /* 1 if ID3D12InfoQueue is active on the device */
    uint32_t pso_count;               /* Always S6K_DX12_PSO_COUNT (35) on success */
    uint32_t srv_uav_descriptor_size; /* Device CBV_SRV_UAV descriptor increment size in bytes */
    char     adapter_name[128];       /* UTF-8 adapter description */
} s6k_dx12_caps;

typedef struct s6k_dx12_vram_stats {
    uint32_t struct_size;             /* Filled with sizeof(s6k_dx12_vram_stats) (locked at 56 B) */
    uint64_t resident_textures_bytes; /* Bucket 1: live standalone material textures */
    uint64_t retained_scratch_bytes;  /* Bucket 2: live retained scratch + static dummy resources */
    uint64_t transient_live_bytes;    /* Live transient staging/readback allocations (0 outside ops) */
    uint64_t transient_peak_bytes;    /* Bucket 3: high-water mark of non-resident GPU bytes (retained_scratch + transient; matches Vulkan) */
    uint64_t post_dispose_live_bytes; /* Bucket 4: exact sum of ALL live tracked GPU bytes (0 after dispose) */
    uint64_t live_allocation_count;   /* Exact number of live tracked GPU resources (0 after dispose) */
} s6k_dx12_vram_stats;

/* Caller-supplied shader-visible CBV_SRV_UAV descriptor heap slice */
typedef struct s6k_dx12_descriptor_slice {
    ID3D12DescriptorHeap* srv_uav_heap; /* Must be CBV_SRV_UAV + SHADER_VISIBLE */
    uint32_t              base_slot;    /* First descriptor index owned by this frame slice */
    uint32_t              slot_count;   /* Total descriptor slots available in [base_slot .. base_slot + slot_count) */
} s6k_dx12_descriptor_slice;

typedef struct s6k_dx12_frame_scratch_desc {
    uint32_t struct_size;          /* Must equal sizeof(s6k_dx12_frame_scratch_desc) */
    uint32_t max_tile_size;        /* Hint for initial work-texture size (0 => default 1024; auto-grows up to 2048) */
    uint64_t initial_upload_bytes; /* Initial linear UPLOAD arena size in bytes (0 => default 4 MiB; auto-grows) */
    uint32_t enable_v5_ext;        /* 1 => pre-allocate alphaHist/alphaScale/aux scratch; auto-allocates on demand either way */
} s6k_dx12_frame_scratch_desc;

/* =========================================================================
 * Bake Options, Targets, and Material Info
 * ========================================================================= */
typedef struct s6k_dx12_bake_options {
    uint32_t                  struct_size;        /* Must equal sizeof(s6k_dx12_bake_options) */
    uint32_t                  size;               /* Output resolution (power of two: 64..4096) */
    s6k_dx12_output_profile   output_profile;     /* pbr-2tex, detail-hybrid, detail-compact-1tex */
    s6k_dx12_compression      compression;        /* auto, uncompressed, bc, astc */
    float                     scalar_scale;       /* 1.0f (default) or 0.5f for half-res detail-hybrid scalarTex */
    s6k_dx12_detail_alpha     detail_alpha;       /* height or ao (detail-compact-1tex) */
    s6k_dx12_normal_precision normal_precision;   /* 8bit or 16bit (detail-hybrid uncompressed) */
    float                     normal_range;       /* Normal XY scale (0.0f => 1.0f; e.g. 0.45f for skin) */
    uint32_t                  linear_albedo_mips; /* 1 => linear-space albedo/microLuma mip averaging */
    uint32_t                  generate_mips;      /* 1 => full mip chain down to 1x1; 0 => mip 0 only */
    uint32_t                  target_layer;       /* Destination array layer index (0..array_layers-1) */
    uint32_t                  array_layers;       /* Standalone material array size (0 => max(1, target_layer + 1)) */
    int32_t                   border_clamp;       /* -1 => inherit preset flag; 0 => wrap; 1 => clamp */
    uint32_t                  use_mode_q;         /* 0=AUTO, 1=TILED (Mode-Q), 2=MONOLITHIC */
    uint32_t                  bake_gltf_pbr;      /* 1 => emit glTF baseColor/normal/orm[/emissive] instead of 2-tex */
    float                     alpha_cutoff;       /* Cutout alpha threshold (0.0f => preset default or 0.5f; finite in [0, 1)) */
    uint32_t                  tile_size;          /* 0 => planner default (1024); power of two dividing size when tiled */
    /* v7.1.5 additive tail (omitted when struct_size == S6K_DX12_BAKE_OPTIONS_SIZE_V70) */
    uint32_t                  bc7_color_alpha;    /* 1 => opt-in BC7 Mode 5+4 rot=0 dual-index on tex0 color+roughness */
} s6k_dx12_bake_options;

/** v7.0-v7.1.4 prefix byte size accepted by DX12 bake entry points for binary compatibility. */
#define S6K_DX12_BAKE_OPTIONS_SIZE_V70 ((uint32_t)offsetof(s6k_dx12_bake_options, bc7_color_alpha))

typedef struct s6k_dx12_texture_target {
    ID3D12Resource*       resource;      /* NULL if unused for this profile */
    DXGI_FORMAT           format;        /* Resource DXGI_FORMAT (TYPELESS allowed for pbr-2tex tex0 / glTF baseColor) */
    uint32_t              width;         /* Mip 0 width in texels */
    uint32_t              height;        /* Mip 0 height in texels */
    uint32_t              mip_levels;    /* Total mip levels in resource */
    uint32_t              array_size;    /* Total array slices in resource (>= 1) */
    uint32_t              target_layer;  /* Slice index to write (only this layer is touched/transitioned!) */
    D3D12_RESOURCE_STATES initial_state; /* Exact DX12 state of target_layer subresources on entry */
    D3D12_RESOURCE_STATES final_state;   /* Exact DX12 state of target_layer subresources on exit */
} s6k_dx12_texture_target;

typedef struct s6k_dx12_bake_targets {
    uint32_t                struct_size; /* Must equal sizeof(s6k_dx12_bake_targets) */
    s6k_dx12_texture_target tex0;        /* pbr-2tex albedoRough | detail-hybrid normal | compact | glTF baseColor */
    s6k_dx12_texture_target tex1;        /* pbr-2tex normalAoH   | detail-hybrid scalar | unused  | glTF normal */
    s6k_dx12_texture_target tex2;        /* unused               | unused               | unused  | glTF orm */
    s6k_dx12_texture_target tex3;        /* unused               | unused               | unused  | glTF emissive */
} s6k_dx12_bake_targets;

typedef struct s6k_dx12_material_info {
    uint32_t        struct_size;         /* Filled with sizeof(s6k_dx12_material_info) */
    ID3D12Resource* tex[4];              /* Owned GPU textures (NULL if slot unused) */
    DXGI_FORMAT     resource_format[4];  /* Underlying resource format (e.g. BC7_TYPELESS for pbr-2tex tex0) */
    DXGI_FORMAT     srv_format_linear[4];/* Concrete linear SRV format (e.g. BC7_UNORM) */
    DXGI_FORMAT     srv_format_srgb[4];  /* Concrete sRGB SRV format (DXGI_FORMAT_UNKNOWN when sRGB forbidden!) */
    uint32_t        width[4];
    uint32_t        height[4];
    uint32_t        mip_levels[4];
    uint32_t        array_size;
    uint32_t        texture_count;
    uint64_t        gpu_bytes;
    ID3D12Resource* meso_tex;            /* Optional RGBA8_UNORM meso tile (NULL when preset->has_meso == 0) */
    uint32_t        meso_width;
    uint32_t        meso_height;
    float           meso_tile_mm;
    float           meso_normal_range;
} s6k_dx12_material_info;

/* Full 8-slot glTF PBR options, targets, and material metadata
 * Slot order: 0=baseColor, 1=normal, 2=orm, 3=occlusion, 4=height, 5=thickness, 6=emissive, 7=aniso */
typedef struct s6k_dx12_gltf_options {
    uint32_t             struct_size;           /* Must equal sizeof(s6k_dx12_gltf_options) */
    uint32_t             size;                  /* Output resolution (power of two: 64..4096) */
    s6k_dx12_compression compression;           /* auto, uncompressed, bc */
    uint32_t             bake_mode;             /* S6K_DX12_BAKE_MODE_AUTO / TILED / MONOLITHIC */
    uint32_t             tile_size;             /* 0 => default 1024 */
    uint32_t             seed_offset;
    uint32_t             generate_mips;         /* 1 => full mip chain; 0 => mip 0 only */
    uint32_t             linear_albedo_mips;    /* 1 => linear-space albedo mip averaging */
    uint32_t             bc5_normal;            /* 1 => BC5 normal when compressed */
    uint32_t             emit_occlusion;        /* 1 => emit separate occlusion map */
    uint32_t             emit_height;           /* 1 => emit height map (slot 4) */
    uint32_t             emit_thickness;        /* 1 => emit thickness map (slot 5) when present */
    uint32_t             emit_emissive;         /* 1 => emit emissive map (slot 6) when present */
    uint32_t             emit_aniso;            /* 1 => emit anisotropy map (slot 7) when present */
    uint32_t             has_detail_strength;   /* 1 => use detail_strength verbatim */
    float                fallback_metallic;
    float                fallback_thickness;
    float                normal_range;          /* <= 0 => 1.0f */
    float                detail_strength;       /* Default 1.0f */
    float                alpha_cutoff_override; /* 0.0f => preset default or 0.5f; finite in [0, 1) */
    uint32_t             target_layer;
    uint32_t             array_layers;
    /* v7.1.5 additive tail (omitted when struct_size == S6K_DX12_GLTF_OPTIONS_SIZE_V70) */
    uint32_t             bc7_color_alpha;       /* 1 => opt-in BC7 Mode 5+4 rot=0 dual-index on opaque baseColor tex0 */
} s6k_dx12_gltf_options;

/** v7.0-v7.1.4 prefix byte size accepted by DX12 glTF entry points for binary compatibility. */
#define S6K_DX12_GLTF_OPTIONS_SIZE_V70 ((uint32_t)offsetof(s6k_dx12_gltf_options, bc7_color_alpha))

typedef struct s6k_dx12_gltf_targets {
    uint32_t                struct_size; /* Must equal sizeof(s6k_dx12_gltf_targets) */
    s6k_dx12_texture_target slots[S6K_DX12_GLTF_MAX_SLOTS];
} s6k_dx12_gltf_targets;

typedef struct s6k_dx12_gltf_material_info {
    uint32_t        struct_size;
    ID3D12Resource* tex[S6K_DX12_GLTF_MAX_SLOTS];
    DXGI_FORMAT     resource_format[S6K_DX12_GLTF_MAX_SLOTS];
    DXGI_FORMAT     srv_format_linear[S6K_DX12_GLTF_MAX_SLOTS];
    DXGI_FORMAT     srv_format_srgb[S6K_DX12_GLTF_MAX_SLOTS];
    uint32_t        width[S6K_DX12_GLTF_MAX_SLOTS];
    uint32_t        height[S6K_DX12_GLTF_MAX_SLOTS];
    uint32_t        mip_levels[S6K_DX12_GLTF_MAX_SLOTS];
    uint32_t        array_size;
    uint32_t        slot_present_mask;
    uint32_t        texture_count;
    uint64_t        gpu_bytes;
    uint8_t         channel_mask;
    uint8_t         emissive_mode;
    uint8_t         _pad[2];
    float           alpha_cutoff;
    float           emissive_intensity;
    ID3D12Resource* meso_tex;            /* Optional RGBA8_UNORM meso tile (NULL when preset->has_meso == 0) */
    uint32_t        meso_width;
    uint32_t        meso_height;
    float           meso_tile_mm;
    float           meso_normal_range;
} s6k_dx12_gltf_material_info;

/* =========================================================================
 * Aux Pack, RGBA8 Encoder, Raw ASTC 4x4, Anti-Repeat, Living Preview, & Detail Atlas
 * ========================================================================= */
typedef struct s6k_dx12_pack_aux_desc {
    uint32_t struct_size;    /* Must equal sizeof(s6k_dx12_pack_aux_desc) */
    uint32_t size;           /* Power of two: 64..4096 (0 => 1024) */
    uint32_t channel_mode;   /* 0=gray, 1=R, 2=G, 3=B, 4=A */
    uint32_t aux_flags;      /* bit0=initZero, bit1=forceAlphaOne, bit2=useSlotOverride */
    uint32_t slot_override;  /* 0..3 when bit2 set */
    uint32_t seed_offset;
    uint32_t has_prev_aux;   /* 1 => blend onto prev_aux texture */
} s6k_dx12_pack_aux_desc;

typedef struct s6k_dx12_encode_rgba8_desc {
    uint32_t struct_size;          /* Must equal sizeof(s6k_dx12_encode_rgba8_desc) or S6K_DX12_ENCODE_RGBA8_DESC_SIZE_V70 */
    uint32_t width;
    uint32_t height;
    uint32_t generate_mips;        /* 1 => generate RGBA8 mip chain via cs_pt_mip before encoding */
    uint32_t is_srgb0;             /* 1 => sRGB mip filtering & sRGB dst0 permitted */
    uint32_t is_srgb1;             /* 1 => sRGB mip filtering & sRGB dst1 permitted */
    uint32_t bc5_tex1;             /* 1 => encode tex1 as BC5_UNORM */
    uint32_t enable_mode5_tex1;    /* 1 => enable BC7 Mode 5 on tex1 */
    uint32_t normal_weighted_tex1; /* 1 => normal-weighted BC7 on tex1 */
    uint32_t uniform_weights;      /* 1 => uniform RGBA error weights */
    /* v7.1.5 additive tail (omitted when struct_size == S6K_DX12_ENCODE_RGBA8_DESC_SIZE_V70) */
    uint32_t bc7_color_alpha_tex0; /* 1 => opt-in BC7 Mode 5+4 rot=0 dual-index on tex0 */
} s6k_dx12_encode_rgba8_desc;

/** v7.0-v7.1.4 prefix byte size accepted by DX12 encode_rgba8 entry points for binary compatibility. */
#define S6K_DX12_ENCODE_RGBA8_DESC_SIZE_V70 ((uint32_t)offsetof(s6k_dx12_encode_rgba8_desc, bc7_color_alpha_tex0))

/** Raw ASTC 4x4 block encoder descriptor (works even when caps.supports_astc == 0!). */
typedef struct s6k_dx12_astc4x4_encode_desc {
    uint32_t                struct_size; /* Must equal sizeof(s6k_dx12_astc4x4_encode_desc) */
    s6k_dx12_texture_target src0;        /* Optional RGBA8 src0 (required when write_slot == 0 or detailCompact) */
    uint32_t                src0_mip;
    s6k_dx12_texture_target src1;        /* Optional RGBA8 src1 (required when write_slot == 1) */
    uint32_t                src1_mip;
    uint32_t                width;       /* Logical mip width (>= 1; supports 2x2 and 1x1!) */
    uint32_t                height;      /* Logical mip height (>= 1; supports 2x2 and 1x1!) */
    uint32_t                write_slot;  /* 0 = encode tex0 -> astcOut0; 1 = encode tex1 -> astcOut1 */
    uint32_t                flags;       /* cs_encode_astc_pair flags (bit0=mode5, bit4=uniW, bit5=tex0Mode5Alpha, bit6=anisoSign, bit8=normalW, bit9=detailHybrid, bit10=detailCompact, bit11=detailAlphaAo) */
} s6k_dx12_astc4x4_encode_desc;

/* Explicit-value bitmask for s6k_dx12_antirepeat_desc::value_mask (matches S6K_AR_VAL_*). */
#define S6K_DX12_AR_VAL_FLOW_STRENGTH     (1u << 0)
#define S6K_DX12_AR_VAL_CONTRAST_PRESERVE (1u << 1)
#define S6K_DX12_AR_VAL_HEIGHT_SHARPEN    (1u << 2)
#define S6K_DX12_AR_VAL_MEAN_ROUGH        (1u << 3)
#define S6K_DX12_AR_VAL_MEAN_ALB          (1u << 4)
#define S6K_DX12_AR_VAL_ALL               0x1Fu

typedef struct s6k_dx12_antirepeat_desc {
    uint32_t                   struct_size; /* Must equal sizeof(s6k_dx12_antirepeat_desc) (or v7.1.1 88 B prefix) */
    uint32_t                   out_w;
    uint32_t                   out_h;
    s6k_dx12_antirepeat_rotate rotate_mode; /* NONE, 90, FREE, FLOW */
    float                      scale;
    float                      seed;
    float                      tile_offset[2];
    float                      mean_alb[3];
    float                      contrast_preserve;
    float                      mean_rough;
    float                      wrap_period;
    float                      height_sharpen;
    float                      uv_repeat;
    float                      normal_range;
    float                      flow_strength;
    uint32_t                   linear_albedo_mips;
    uint32_t                   seed_u32;           /* Raw 32-bit seed when has_seed_u32 != 0 (avoids f32 precision loss >= 2^24) */
    uint32_t                   has_seed_u32;
    uint32_t                   seamless;           /* 1 => snap scale/wrap_period for seamless tiling */
    uint32_t                   value_mask;         /* v7.1.2 additive tail: S6K_DX12_AR_VAL_* explicit-value bits */
} s6k_dx12_antirepeat_desc;

typedef struct s6k_dx12_living_preview_desc {
    uint32_t struct_size; /* Must equal sizeof(s6k_dx12_living_preview_desc) */
    float    wetness;
    float    patina;
    float    wear;
    float    rough_bias;
    float    coat_kc[3];
    float    coat_depth;
    float    coat_sc[3];
} s6k_dx12_living_preview_desc;

typedef struct s6k_dx12_detail_atlas_slot {
    const s6k_preset*        preset;
    uint32_t                 layer;              /* Target array layer index (0..layer_count-1) */
    float                    normal_range;       /* <= 0.0f => inherit atlas normal_range */
    int32_t                  linear_albedo_mips; /* -1 => inherit atlas; 0/1 => override */
    uint32_t                 seed_offset;
    uint32_t                 has_anti_repeat;    /* 1 => apply anti_repeat before detail packing */
    s6k_dx12_antirepeat_desc anti_repeat;
    s6k_dx12_texture_target  flow_tex;           /* Optional flow map when anti_repeat.rotate_mode == FLOW */
} s6k_dx12_detail_atlas_slot;

typedef struct s6k_dx12_detail_atlas_desc {
    uint32_t                          struct_size;        /* Must equal sizeof(s6k_dx12_detail_atlas_desc) */
    uint32_t                          slot_count;         /* Number of entries in slots[] (>= 1) */
    const s6k_dx12_detail_atlas_slot* slots;
    uint32_t                          layer_count;        /* 0 => max(slot.layer) + 1 */
    uint32_t                          size;               /* Output resolution per layer (64..4096; 0 => 1024) */
    s6k_dx12_output_profile           output_profile;     /* DETAIL_HYBRID or DETAIL_COMPACT_1TEX */
    s6k_dx12_compression              compression;        /* AUTO, UNCOMPRESSED, BC */
    float                             scalar_scale;       /* 1.0f or 0.5f (detail-hybrid half-res scalar) */
    s6k_dx12_detail_alpha             detail_alpha;       /* HEIGHT or AO (detail-compact-1tex) */
    s6k_dx12_normal_precision         normal_precision;   /* 8BIT or 16BIT (detail-hybrid uncompressed) */
    float                             normal_range;       /* <= 0 => 1.0f */
    uint32_t                          linear_albedo_mips;
    uint32_t                          generate_mips;
} s6k_dx12_detail_atlas_desc;

/* =========================================================================
 * Runtime Surface Edit & Asymmetric Cutout Structures
 * ========================================================================= */
typedef struct s6k_dx12_surface_edit_segment {
    float x0;
    float y0;
    float x1;
    float y1;
} s6k_dx12_surface_edit_segment;

typedef struct s6k_dx12_surface_edit_desc {
    uint32_t                             struct_size;        /* Must equal sizeof(s6k_dx12_surface_edit_desc) */
    const s6k_dx12_surface_edit_segment* segments;           /* Array of polyline stroke segments in pixel coords */
    uint32_t                             segment_count;      /* Number of segments (>= 1) */
    float                                radius;             /* Brush radius in texels */
    float                                height_delta;
    float                                wetness;
    float                                patina;
    float                                wear;
    float                                rim_strength;
    float                                normal_strength;
    uint32_t                             wrap;               /* 1 => seamless toroidal UV wrap across edges */
    float                                coat_kc[3];
    float                                coat_depth;
    float                                coat_sc[3];
    float                                rough_bias;
    float                                normal_range;       /* 0.0f => 1.0f */
    uint32_t                             linear_albedo_mips;
} s6k_dx12_surface_edit_desc;

/* Asymmetric 2048^2 4-tile / 512^2 single-tile Castaño cutout verification descriptor */
typedef struct s6k_dx12_cutout_4tile_result {
    uint32_t struct_size;
    uint32_t final_bins256;            /* Exact global mip-0 alpha pass count preserved across all 1,024 B clears */
    uint32_t final_bins257;            /* Exact global mip-0 total texel count preserved across all 1,024 B clears */
    float    final_small_mip_scale;    /* alphaScale[0] on < 16-texel mips (must be 1.0f) */
    uint32_t bins256_preserved_ok;     /* 1 if bins[256..257] remained intact across every partial clear */
    float    tile_local_scales[4];     /* Diagnostic scale per tile */
    float    coarse_mip_coverages[12]; /* Coverage fraction at each mip level */
    uint32_t coarse_mip_count;
} s6k_dx12_cutout_4tile_result;

/* =========================================================================
 * Context Lifecycle & Diagnostics
 * ========================================================================= */
S6K_API s6k_status s6k_dx12_context_create(
    const s6k_dx12_context_desc* desc,
    s6k_dx12_context**           out_ctx
);

S6K_API void s6k_dx12_context_destroy(s6k_dx12_context* ctx);

S6K_API s6k_status s6k_dx12_context_get_caps(
    const s6k_dx12_context* ctx,
    s6k_dx12_caps*          out_caps
);

S6K_API s6k_status s6k_dx12_context_get_adapter_identity(
    const s6k_dx12_context*    ctx,
    s6k_dx12_adapter_identity* out_identity
);

/**
 * Retrieve the durable last device-removal / DRED / wait-timeout diagnostic string
 * captured on ctx (captured BEFORE ID3D12Device release on device loss).
 */
S6K_API s6k_status s6k_dx12_context_get_last_fault_info(
    const s6k_dx12_context* ctx,
    char*                   out_buf,
    size_t                  out_buf_cap,
    uint32_t*               out_removed_hr
);

S6K_API ID3D12Device* s6k_dx12_context_get_device(const s6k_dx12_context* ctx);

/** Returns 1 if the standalone DX12 device has reported removal / device loss, else 0. */
S6K_API uint32_t s6k_dx12_context_is_device_lost(const s6k_dx12_context* ctx);

/**
 * Wait on a DX12 fence with strict device-removal verification before AND after waiting.
 * Returns:
 *   - S6K_OK on completion
 *   - S6K_ERR_DEVICE_LOST if GetCompletedValue() == UINT64_MAX or GetDeviceRemovedReason() fails
 *   - S6K_ERR_TIMEOUT if WaitForSingleObject returned WAIT_TIMEOUT and device is not removed
 *   - S6K_ERR_API_FAILURE on WAIT_FAILED or unexpected wait failure
 */
S6K_API s6k_status s6k_dx12_wait_fence(
    ID3D12Device* device,
    ID3D12Fence*  fence,
    HANDLE        fence_event,
    uint64_t      target_value,
    uint32_t      timeout_ms
);

S6K_API s6k_status s6k_dx12_context_get_vram_stats(
    const s6k_dx12_context* ctx,
    s6k_dx12_vram_stats*    out_stats
);

S6K_API s6k_status s6k_dx12_get_global_vram_stats(s6k_dx12_vram_stats* out_stats);

/**
 * High-water mark of ALL live tracked GPU bytes (resident + retained_scratch + transient)
 * on ctx (or process-wide global ledger). Matches Vulkan s6k_vk_memory_report::peak_bytes.
 */
S6K_API uint64_t s6k_dx12_context_get_total_peak_vram_bytes(const s6k_dx12_context* ctx);
S6K_API uint64_t s6k_dx12_get_global_total_peak_vram_bytes(void);

/**
 * Inspect ID3D12InfoQueue on ctx's device. Counts ERROR and CORRUPTION messages
 * and copies the first offending message into out_first_msg (if provided).
 * If clear_queue != 0, clears the InfoQueue after reading.
 */
S6K_API s6k_status s6k_dx12_context_check_debug_messages(
    const s6k_dx12_context* ctx,
    uint32_t                clear_queue,
    uint32_t*               out_error_count,
    uint32_t*               out_corruption_count,
    char*                   out_first_msg,
    size_t                  out_first_msg_cap
);

/* =========================================================================
 * Frame Scratch Lifecycle (Per-Frame / Per-Thread)
 * ========================================================================= */
S6K_API s6k_status s6k_dx12_frame_scratch_create(
    s6k_dx12_context*                  ctx,
    const s6k_dx12_frame_scratch_desc* desc,
    s6k_dx12_frame_scratch**           out_scratch
);

S6K_API void s6k_dx12_frame_scratch_destroy(s6k_dx12_frame_scratch* scratch);

/**
 * Reset linear descriptor cursor and linear UPLOAD arena cursor back to 0.
 * Caller MUST ensure all prior GPU work referencing this scratch has retired!
 */
S6K_API s6k_status s6k_dx12_frame_scratch_reset(s6k_dx12_frame_scratch* scratch);

/** Release retained scratch work textures/buffers (caller MUST ensure GPU work has retired). */
S6K_API void s6k_dx12_frame_scratch_release_scratch(s6k_dx12_frame_scratch* scratch);

S6K_API uint32_t s6k_dx12_frame_scratch_descriptors_used(const s6k_dx12_frame_scratch* scratch);

S6K_API uint64_t s6k_dx12_frame_scratch_upload_used(const s6k_dx12_frame_scratch* scratch);

/* =========================================================================
 * Preflight & Engine-Injection Recording APIs
 * ========================================================================= */

/** Initialize s6k_dx12_bake_options with safe defaults (size=1024, pbr-2tex, auto, mips=1). */
S6K_API void s6k_dx12_bake_options_default(s6k_dx12_bake_options* out_opts);

/**
 * Initialize s6k_dx12_antirepeat_desc with safe defaults and explicit value_mask bits
 * so setting flow_strength / contrast_preserve / height_sharpen / mean_rough to 0.0f
 * is honored verbatim without legacy zero-sentinel coercion.
 */
S6K_API void s6k_dx12_antirepeat_desc_default(s6k_dx12_antirepeat_desc* out_desc);

/** Compute exact CBV_SRV_UAV descriptor slot count required by s6k_dx12_record_bake(). */
S6K_API s6k_status s6k_dx12_required_descriptor_slots(
    const s6k_dx12_context*      ctx,
    const s6k_preset*            preset,
    const s6k_dx12_bake_options* opts,
    uint32_t*                    out_slots
);

/**
 * Record a full material bake onto caller-owned cmd using caller-owned heap_slice.
 * - ZERO SetDescriptorHeaps(), ZERO WaitForGpu(), ZERO second CPU UAV heap.
 * - Preflights all arguments, capabilities, target compatibility, scratch allocation,
 *   and remaining heap_slice descriptor capacity BEFORE emitting any GPU command.
 * - Advances scratch->descriptors_used linearly so consecutive record_bake() calls
 *   on the same command list never overwrite each other's descriptor tables.
 */
S6K_API s6k_status s6k_dx12_record_bake(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const s6k_preset*                preset,
    const s6k_dx12_bake_options*     opts,
    const s6k_dx12_bake_targets*     targets
);

/** Compute exact CBV_SRV_UAV descriptor slot count required by s6k_dx12_record_surface_edit(). */
S6K_API s6k_status s6k_dx12_required_surface_edit_slots(
    const s6k_dx12_context*           ctx,
    const s6k_dx12_texture_target*    tex0,
    const s6k_dx12_texture_target*    tex1,
    const s6k_dx12_surface_edit_desc* edit_desc,
    uint32_t*                         out_slots
);

/**
 * Record a wrapped multi-segment surface edit + subrect mip rebuild onto tex0/tex1
 * at tex0->target_layer (works on RGBA8_UNORM and BC7_UNORM / BC7_TYPELESS arrays;
 * neighbor array layers are NEVER touched or transitioned!).
 */
S6K_API s6k_status s6k_dx12_record_surface_edit(
    s6k_dx12_context*                 ctx,
    s6k_dx12_frame_scratch*           scratch,
    ID3D12GraphicsCommandList*        cmd,
    const s6k_dx12_descriptor_slice*  heap_slice,
    const s6k_dx12_texture_target*    tex0,
    const s6k_dx12_texture_target*    tex1,
    const s6k_dx12_surface_edit_desc* edit_desc
);

typedef struct s6k_dx12_plan_bindings {
    uint32_t                struct_size; /* Must equal sizeof(s6k_dx12_plan_bindings) */
    const s6k_preset*       preset;      /* Preset providing NTC/NCA/grid uploads (NULL if none) */
    s6k_dx12_texture_target outputs[8];  /* Indexed by S6K_EXT_SLOT_OUT0..OUT7 */
    s6k_dx12_texture_target inputs[4];   /* Indexed by S6K_EXT_SLOT_IN0..IN3 */
} s6k_dx12_plan_bindings;

/**
 * Record an arbitrary Stage-B physical plan emitted by libsynth6k_planner onto cmd.
 * (Low-level engine / conformance hook; same strict engine-injection discipline.)
 */
S6K_API s6k_status s6k_dx12_record_physical_plan(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const struct s6k_physical_plan*  plan,
    const s6k_dx12_plan_bindings*    bindings
);

/* =========================================================================
 * Rev-3 Extended Recording & Sync APIs (glTF PBR, Aux, RGBA8, ASTC, Effects, Detail Atlas)
 * ========================================================================= */
S6K_API void s6k_dx12_gltf_options_default(s6k_dx12_gltf_options* out_opts);

S6K_API s6k_status s6k_dx12_required_gltf_pbr_slots(
    const s6k_dx12_context*      ctx,
    const s6k_preset*            preset,
    const s6k_dx12_gltf_options* opts,
    uint32_t*                    out_slots
);

S6K_API s6k_status s6k_dx12_create_gltf_material_targets(
    s6k_dx12_context*            ctx,
    const s6k_preset*            preset,
    const s6k_dx12_gltf_options* opts,
    s6k_dx12_material**          out_material
);

S6K_API s6k_status s6k_dx12_material_get_gltf_info(
    const s6k_dx12_material*     mat,
    s6k_dx12_gltf_material_info* out_info
);

S6K_API s6k_status s6k_dx12_material_fill_gltf_targets(
    const s6k_dx12_material* mat,
    uint32_t                 target_layer,
    D3D12_RESOURCE_STATES    initial_state,
    D3D12_RESOURCE_STATES    final_state,
    s6k_dx12_gltf_targets*   out_targets
);

S6K_API s6k_status s6k_dx12_record_bake_gltf_pbr(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const s6k_preset*                preset,
    const s6k_dx12_gltf_options*     opts,
    const s6k_dx12_gltf_targets*     targets
);

S6K_API s6k_status s6k_dx12_bake_gltf_pbr_sync(
    s6k_dx12_context*            ctx,
    s6k_dx12_frame_scratch*      scratch,
    const s6k_preset*            preset,
    const s6k_dx12_gltf_options* opts,
    s6k_dx12_material**          out_material
);

S6K_API s6k_status s6k_dx12_required_pack_aux_slots(
    const s6k_dx12_context*       ctx,
    const s6k_preset*             preset,
    const s6k_dx12_pack_aux_desc* desc,
    uint32_t*                     out_slots
);

S6K_API s6k_status s6k_dx12_record_pack_aux(
    s6k_dx12_context*                ctx,
    s6k_dx12_frame_scratch*          scratch,
    ID3D12GraphicsCommandList*       cmd,
    const s6k_dx12_descriptor_slice* heap_slice,
    const s6k_preset*                preset,
    const s6k_dx12_pack_aux_desc*    desc,
    const s6k_dx12_texture_target*   prev_aux,
    const s6k_dx12_texture_target*   dst_aux
);

S6K_API s6k_status s6k_dx12_pack_aux_sync(
    s6k_dx12_context*              ctx,
    s6k_dx12_frame_scratch*        scratch,
    const s6k_preset*              preset,
    const s6k_dx12_pack_aux_desc*  desc,
    const s6k_dx12_texture_target* prev_aux,
    const s6k_dx12_texture_target* dst_aux
);

S6K_API s6k_status s6k_dx12_required_encode_rgba8_slots(
    const s6k_dx12_context*           ctx,
    const s6k_dx12_encode_rgba8_desc* desc,
    uint32_t                          is_pair,
    DXGI_FORMAT                       dst_fmt0,
    DXGI_FORMAT                       dst_fmt1,
    uint32_t*                         out_slots
);

S6K_API s6k_status s6k_dx12_record_encode_rgba8_layer(
    s6k_dx12_context*                 ctx,
    s6k_dx12_frame_scratch*           scratch,
    ID3D12GraphicsCommandList*        cmd,
    const s6k_dx12_descriptor_slice*  heap_slice,
    const s6k_dx12_encode_rgba8_desc* desc,
    const s6k_dx12_texture_target*    src0,
    const s6k_dx12_texture_target*    dst0
);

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
);

/**
 * Encode RGBA8 texture(s) into tightly packed raw ASTC 4x4 block bytes using cs_encode_astc_pair.
 * Works on desktop Windows even when caps.supports_astc == 0 (supports 2x2 and 1x1 mips!).
 */
S6K_API s6k_status s6k_dx12_encode_astc4x4_blocks_sync(
    s6k_dx12_context*                   ctx,
    s6k_dx12_frame_scratch*             scratch,
    const s6k_dx12_astc4x4_encode_desc* desc,
    uint8_t*                            out_tight_blocks,
    size_t                              out_capacity,
    size_t*                             out_written_bytes
);

S6K_API s6k_status s6k_dx12_required_anti_repeat_slots(
    const s6k_dx12_context*         ctx,
    const s6k_dx12_antirepeat_desc* desc,
    const s6k_dx12_texture_target*  src0,
    const s6k_dx12_texture_target*  src1,
    const s6k_dx12_texture_target*  flow_tex,
    uint32_t*                       out_slots
);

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
);

S6K_API s6k_status s6k_dx12_anti_repeat_sync(
    s6k_dx12_context*               ctx,
    s6k_dx12_frame_scratch*         scratch,
    const s6k_dx12_antirepeat_desc* desc,
    const s6k_dx12_texture_target*  src0,
    const s6k_dx12_texture_target*  src1,
    const s6k_dx12_texture_target*  flow_tex,
    const s6k_dx12_texture_target*  dst0,
    const s6k_dx12_texture_target*  dst1
);

S6K_API s6k_status s6k_dx12_required_living_preview_slots(
    const s6k_dx12_context*             ctx,
    const s6k_dx12_living_preview_desc* desc,
    const s6k_dx12_texture_target*      src0,
    const s6k_dx12_texture_target*      src1,
    uint32_t*                           out_slots
);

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
);

S6K_API s6k_status s6k_dx12_living_preview_sync(
    s6k_dx12_context*                   ctx,
    s6k_dx12_frame_scratch*             scratch,
    const s6k_dx12_living_preview_desc* desc,
    const s6k_dx12_texture_target*      src0,
    const s6k_dx12_texture_target*      src1,
    const s6k_dx12_texture_target*      dst0,
    const s6k_dx12_texture_target*      dst1
);

/** Record single-dispatch passthrough resample (cs_pt_resample, 2 descriptor slots). */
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
);

/** Record single-dispatch normal-range rescale (cs_rescale_normal_range, 2 descriptor slots). */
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
);

/** Multi-slot texture-array detail atlas baker (matches WebGPU bakeDetailAtlas, incl. per-slot antiRepeat). */
S6K_API s6k_status s6k_dx12_bake_detail_atlas_sync(
    s6k_dx12_context*                  ctx,
    s6k_dx12_frame_scratch*            scratch,
    const s6k_dx12_detail_atlas_desc*  desc,
    s6k_dx12_material**                out_atlas
);

/** Create a VRAM-ledger-tracked 1-slot standalone Texture2D / Texture2DArray (freed via s6k_dx12_material_destroy). */
S6K_API s6k_status s6k_dx12_create_standalone_texture(
    s6k_dx12_context*   ctx,
    DXGI_FORMAT         format,
    uint32_t            width,
    uint32_t            height,
    uint32_t            mip_levels,
    uint32_t            array_size,
    uint32_t            allow_uav,
    s6k_dx12_material** out_mat
);

/** Read back the last cutout bake's alphaHist buffer (258 uint32 words) from frame_scratch. */
S6K_API s6k_status s6k_dx12_read_last_alpha_hist_sync(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    uint32_t                out_words[258]
);

/** Read back the last cutout bake's alphaScale buffer (4 floats) from frame_scratch. */
S6K_API s6k_status s6k_dx12_read_last_alpha_scale_sync(
    s6k_dx12_context*       ctx,
    s6k_dx12_frame_scratch* scratch,
    float                   out_scale[4]
);

/* =========================================================================
 * Standalone Material Creation, Execution, & Readback Helpers
 * ========================================================================= */
S6K_API s6k_status s6k_dx12_create_material_targets(
    s6k_dx12_context*            ctx,
    const s6k_preset*            preset,
    const s6k_dx12_bake_options* opts,
    s6k_dx12_material**          out_material
);

S6K_API s6k_status s6k_dx12_material_get_info(
    const s6k_dx12_material* mat,
    s6k_dx12_material_info*  out_info
);

S6K_API s6k_status s6k_dx12_material_fill_targets(
    const s6k_dx12_material* mat,
    uint32_t                 target_layer,
    D3D12_RESOURCE_STATES    initial_state,
    D3D12_RESOURCE_STATES    final_state,
    s6k_dx12_bake_targets*   out_targets
);

S6K_API void s6k_dx12_material_destroy(s6k_dx12_material* mat);

/** Standalone synchronous bake convenience (creates material, executes on internal queue, waits). */
S6K_API s6k_status s6k_dx12_submit_bake(
    s6k_dx12_context*            ctx,
    s6k_dx12_frame_scratch*      scratch,
    const s6k_preset*            preset,
    const s6k_dx12_bake_options* opts,
    s6k_dx12_material**          out_material
);

/** Standalone synchronous readback of a single (mip, layer) subresource into tightly packed host bytes. */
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
);

/**
 * Standalone synchronous upload of a single (mip, layer) subresource using a
 * 256 B row-pitched staging buffer whose padding bytes are explicitly filled with
 * pad_byte (e.g. 0xA5), verified via ID3D12Device::GetCopyableFootprints.
 */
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
);

/**
 * Standalone asymmetric 4-tile 2048^2 (or 1-tile 512^2) Castaño cutout mip-chain
 * verification runner using CopyBufferRegion 1,032 B / 1,024 B clears (ZERO second
 * CPU UAV heap!). Caller provides mip-0 synthetic RGBA8 albedo/normal/ext tiles.
 */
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
);

#ifdef __cplusplus
}
#endif

#endif /* SYNTH6K_SYNTH6K_DX12_H */
