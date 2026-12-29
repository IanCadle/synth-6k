/*
 * Synth-6K v7.0 Native SDK — Vulkan 1.2+ Compute Baker C11 Flat ABI (native/include/synth6k/synth6k_vk.h)
 *
 * - Pure C11 header (C and C++20 compatible), zero STL, zero VMA, zero hard link to vulkan-1.
 * - Dynamic vkGetInstanceProcAddr / vkGetDeviceProcAddr dispatch.
 * - Supports BOTH standalone device creation (CLI/tests/Lavapipe) AND external engine
 *   injection (VkDevice + VkPhysicalDevice + VkCommandBuffer outside active render pass).
 * - Strict 3-phase failure boundary: preflight validates & reserves everything BEFORE
 *   appending a single Vulkan command to caller's VkCommandBuffer.
 */

#ifndef SYNTH6K_SYNTH6K_VK_H
#define SYNTH6K_SYNTH6K_VK_H

#include <synth6k/synth6k.h>
#include <synth6k/s6k_planner.h>
#include <vulkan/vulkan.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct s6k_vk_context s6k_vk_context;
typedef struct s6k_vk_frame_scratch s6k_vk_frame_scratch;

/* =========================================================================
 * Context Creation Descriptors
 * ========================================================================= */
typedef struct s6k_vk_enabled_features {
    uint32_t struct_size;            /* Must equal sizeof(s6k_vk_enabled_features) */
    uint8_t  texture_compression_bc; /* Caller enabled VkPhysicalDeviceFeatures::textureCompressionBC */
    uint8_t  texture_compression_astc_ldr; /* Caller enabled textureCompressionASTC_LDR */
    uint8_t  timeline_semaphore;     /* Caller enabled VkPhysicalDeviceVulkan12Features::timelineSemaphore */
    uint8_t  reserved;
} s6k_vk_enabled_features;

typedef struct s6k_vk_standalone_desc {
    uint32_t             struct_size;             /* Must equal sizeof(s6k_vk_standalone_desc) or S6K_VK_STANDALONE_DESC_SIZE_V70 */
    uint8_t              enable_validation;       /* Request VK_LAYER_KHRONOS_validation + debug_utils */
    uint8_t              prefer_software_adapter; /* Prefer CPU adapter (Lavapipe / SwiftShader) */
    uint8_t              require_bc;              /* Fail if adapter lacks textureCompressionBC */
    uint8_t              require_astc;            /* Fail if adapter lacks textureCompressionASTC_LDR */
    const s6k_allocator* allocator;               /* Optional custom host allocator (NULL = malloc/free) */
    /* v7.1.4 additive tail (omitted when struct_size == S6K_VK_STANDALONE_DESC_SIZE_V70) */
    const char*          adapter_selector;        /* Optional selector: index, VVVV:DDDD, or case-insensitive substring (NULL => S6K_ADAPTER env) */
    uint8_t              enable_sync_validation;  /* Request VK_VALIDATION_FEATURE_ENABLE_SYNCHRONIZATION_VALIDATION_EXT when validation is active */
    uint8_t              enable_device_fault;     /* Request VK_EXT_device_fault (also auto-enabled when enable_validation != 0; off by default in Release for max throughput) */
    uint8_t              _v714_pad[6];
} s6k_vk_standalone_desc;

/** v7.0-v7.1.3 prefix byte size accepted by s6k_vk_context_create_standalone() for binary compatibility. */
#define S6K_VK_STANDALONE_DESC_SIZE_V70 ((uint32_t)offsetof(s6k_vk_standalone_desc, adapter_selector))

typedef struct s6k_vk_external_desc {
    uint32_t                  struct_size;            /* Must equal sizeof(s6k_vk_external_desc) */
    VkInstance                instance;               /* Required (for physical device & instance queries) */
    VkPhysicalDevice          physical_device;        /* Required (for memory types & limits) */
    VkDevice                  device;                 /* Required (Vulkan 1.2+) */
    uint32_t                  compute_queue_family;   /* Queue family index for compute submissions */
    PFN_vkGetInstanceProcAddr get_instance_proc_addr; /* Required */
    PFN_vkGetDeviceProcAddr   get_device_proc_addr;   /* Optional (loaded via get_instance_proc_addr if NULL) */
    s6k_vk_enabled_features   enabled_features;       /* Exact features enabled by caller on VkDevice */
    const s6k_allocator*      allocator;              /* Optional custom host allocator */
} s6k_vk_external_desc;

/* =========================================================================
 * Diagnostics, Capabilities & 4-Bucket VRAM Ledger
 * ========================================================================= */
typedef struct s6k_vk_adapter_info {
    uint32_t struct_size;
    char     device_name[256];
    uint32_t api_version;
    uint32_t driver_version;
    uint32_t vendor_id;
    uint32_t device_id;
    uint32_t device_type; /* VkPhysicalDeviceType */
    uint32_t max_image_dim_2d;
    uint8_t  supports_bc;
    uint8_t  supports_astc;
    uint8_t  supports_r16g16_unorm;
    uint8_t  validation_enabled;
    uint8_t  is_software_adapter;
    uint8_t  reserved[3];
} s6k_vk_adapter_info;

typedef struct s6k_vk_memory_report {
    uint32_t struct_size;
    uint64_t resident_textures_bytes;
    uint64_t retained_scratch_bytes;
    uint64_t transient_peak_bytes;
    uint64_t post_dispose_live_bytes;
    uint64_t live_bytes;
    uint64_t peak_bytes;
    uint32_t active_handles;
    uint32_t validation_error_count;
} s6k_vk_memory_report;

/* =========================================================================
 * Owned & External Texture / Output Contracts
 * ========================================================================= */
typedef struct s6k_vk_texture {
    VkImage     image;
    VkImageView view;
    VkImageView srgb_view; /* Optional sRGB sampled-only view on pbr-2tex tex0 (VK_NULL_HANDLE on detail-hybrid) */
    VkFormat    format;
    uint32_t    width;
    uint32_t    height;
    uint32_t    mip_levels;
    uint32_t    array_layers;
    uint64_t    bytes;
    void*       _internal_alloc;
} s6k_vk_texture;

typedef struct s6k_vk_external_texture {
    uint32_t      struct_size;    /* Must equal sizeof(s6k_vk_external_texture) */
    VkImage       image;
    VkImageView   view;           /* Optional if only copy target */
    VkFormat      format;
    uint32_t      width;
    uint32_t      height;
    uint32_t      mip_levels;
    uint32_t      array_layers;
    uint32_t      target_layer;   /* Target array slice written by bake/edit */
    VkImageLayout initial_layout; /* Incoming layout of touched subresources before record */
    VkImageLayout final_layout;   /* Desired outgoing layout after record (e.g. SHADER_READ_ONLY_OPTIMAL) */
} s6k_vk_external_texture;

typedef struct s6k_vk_output_binding {
    uint32_t      slot_index;     /* Output slot index in physical plan (0=tex0/normal, 1=tex1/scalar, 2=orm/aux, 3=emissive/aniso) */
    VkImage       image;
    VkImageView   view;           /* Required when slot is also read/written as storage/sampled image */
    VkFormat      format;
    uint32_t      width;
    uint32_t      height;
    uint32_t      mip_levels;
    uint32_t      array_layers;
    uint32_t      target_layer;
    VkImageLayout initial_layout;
    VkImageLayout final_layout;
} s6k_vk_output_binding;

typedef struct s6k_vk_bake_targets {
    uint32_t                     struct_size; /* Must equal sizeof(s6k_vk_bake_targets) */
    uint32_t                     output_count;
    const s6k_vk_output_binding* outputs;
    /* Optional external input images (for applyAntiRepeat / applySurfaceEdit / applyLivingPreview) */
    uint32_t                     input_count;
    const s6k_vk_output_binding* inputs;
} s6k_vk_bake_targets;

typedef struct s6k_vk_bake_result {
    uint32_t       struct_size;
    s6k_vk_texture tex[S6K_PLAN_GLTF_MAX_OUTS]; /* 0=tex0/normal/baseColor, 1=tex1/scalar/normal, 2=orm/aux, 3=occlusion, ... */
    uint32_t       texture_count;
    uint32_t       width;
    uint32_t       height;
    uint32_t       mip_count;
    uint32_t       mip_count_scalar;
    uint64_t       resident_bytes;
    double         bake_ms;
    /* Optional Wave 7 2.2 Meso Dual-Scale Detail Tile (populated iff preset->has_meso != 0) */
    uint8_t        has_meso;
    uint8_t        _meso_pad[3];
    float          meso_tile_mm;
    float          meso_normal_range;
    s6k_vk_texture meso_tex; /* VK_FORMAT_R8G8B8A8_UNORM, 1 mip, SHADER_READ_ONLY_OPTIMAL */
} s6k_vk_bake_result;

/** Descriptor for raw ASTC 4x4 block encoding into CPU memory (works even when adapter supports_astc == 0!). */
typedef struct s6k_vk_astc4x4_encode_desc {
    uint32_t      struct_size; /* Must equal sizeof(s6k_vk_astc4x4_encode_desc) */
    VkImage       src0_image;  /* Optional RGBA8 src0 (required when write_slot == 0 or detailCompact) */
    VkImageLayout src0_layout;
    uint32_t      src0_mip;
    uint32_t      src0_layer;
    VkImage       src1_image;  /* Optional RGBA8 src1 (required when write_slot == 1) */
    VkImageLayout src1_layout;
    uint32_t      src1_mip;
    uint32_t      src1_layer;
    uint32_t      width;       /* Logical mip width (>= 1; supports 2x2 and 1x1!) */
    uint32_t      height;      /* Logical mip height (>= 1; supports 2x2 and 1x1!) */
    uint32_t      write_slot;  /* 0 = encode tex0 -> astcOut0; 1 = encode tex1 -> astcOut1 */
    uint32_t      flags;       /* Exact cs_encode_astc_pair flags (bit0=mode5/dualPlane, bit4=uniW, bit5=tex0Mode5Alpha, bit6=anisoSign, bit8=normalW, bit9=detailHybrid, bit10=detailCompact, bit11=detailAlphaAo) */
} s6k_vk_astc4x4_encode_desc;

/** Multi-slot texture-array detail atlas descriptor (matches WebGPU bakeDetailAtlas). */
typedef struct s6k_vk_detail_atlas_desc {
    uint32_t                 struct_size;        /* Must equal sizeof(s6k_vk_detail_atlas_desc) */
    uint32_t                 slot_count;         /* Number of presets / array layers (>= 1) */
    const s6k_preset* const* presets;            /* Array of slot_count decoded presets */
    uint32_t                 size;               /* Output size per layer (64..4096; 0 -> 1024) */
    s6k_output_profile_t     output_profile;     /* DETAIL_HYBRID, DETAIL_COMPACT_1TEX, or PBR_2TEX */
    s6k_compression_mode_t   compression;        /* AUTO / BC / ASTC / UNCOMPRESSED */
    s6k_detail_alpha_t       detail_alpha;       /* HEIGHT or AO */
    s6k_normal_precision_t   normal_precision;   /* 8BIT or 16BIT */
    uint8_t                  generate_mips;      /* 1 = full mip chain */
    uint8_t                  linear_albedo_mips; /* 1 = unbiased linear albedo mips */
    uint8_t                  _pad[2];
    float                    normal_range;       /* <= 0 -> 1.0f */
    float                    scalar_scale;       /* <= 0 -> 1.0f; 0.5f for half-res detail scalar */
} s6k_vk_detail_atlas_desc;

/* =========================================================================
 * Context & Frame-Scratch Lifecycle
 * ========================================================================= */
S6K_API s6k_status s6k_vk_context_create_standalone(
    const s6k_vk_standalone_desc* desc,
    s6k_vk_context**              out_ctx
);

S6K_API s6k_status s6k_vk_context_create_external(
    const s6k_vk_external_desc* desc,
    s6k_vk_context**            out_ctx
);

S6K_API void s6k_vk_context_destroy(s6k_vk_context* ctx);

S6K_API s6k_status s6k_vk_context_get_adapter_info(
    const s6k_vk_context* ctx,
    s6k_vk_adapter_info*  out_info
);

S6K_API s6k_status s6k_vk_context_get_memory_report(
    const s6k_vk_context* ctx,
    s6k_vk_memory_report* out_report
);

S6K_API uint32_t s6k_vk_context_get_validation_errors(const s6k_vk_context* ctx);
S6K_API uint8_t  s6k_vk_context_is_device_lost(const s6k_vk_context* ctx);
S6K_API uint8_t  s6k_vk_context_is_device_fault_enabled(const s6k_vk_context* ctx);
S6K_API s6k_status s6k_vk_context_get_last_fault_info(
    const s6k_vk_context* ctx,
    char*                 out_buf,
    size_t                out_buf_cap
);
S6K_API uint32_t s6k_vk_context_get_pso_count(const s6k_vk_context* ctx);
S6K_API VkDevice s6k_vk_context_get_device(const s6k_vk_context* ctx);
S6K_API VkQueue  s6k_vk_context_get_standalone_queue(const s6k_vk_context* ctx);
S6K_API uint32_t s6k_vk_context_get_queue_family(const s6k_vk_context* ctx);

/**
 * Create a per-frame / per-command-buffer scratch arena (upload ring, resettable VkDescriptorPool,
 * ping-pong RGBA8/RGBA16F work textures, and staging slices).
 * Pass max_descriptor_sets == 0 for the default pool capacity (4096 sets).
 */
S6K_API s6k_status s6k_vk_frame_scratch_create(
    s6k_vk_context*        ctx,
    uint32_t               max_descriptor_sets,
    s6k_vk_frame_scratch** out_scratch
);

/** Reset upload cursors & VkDescriptorPool after GPU fence completion (or recording abandonment). */
S6K_API s6k_status s6k_vk_frame_scratch_reset(s6k_vk_frame_scratch* scratch);

/** Free retained transient work textures & staging buffers (drops retained_scratch_bytes). */
S6K_API void s6k_vk_frame_scratch_release_scratch(s6k_vk_frame_scratch* scratch);

/** Test hook: prefill allocated staging buffers with fill_byte (e.g. 0xA5) before dispatches/copies. */
S6K_API void s6k_vk_frame_scratch_set_staging_prefill(
    s6k_vk_frame_scratch* scratch,
    uint8_t               enabled,
    uint8_t               fill_byte
);

S6K_API void s6k_vk_frame_scratch_destroy(s6k_vk_frame_scratch* scratch);

/* =========================================================================
 * Owned Texture & Synchronous Readback Helpers
 * ========================================================================= */
S6K_API s6k_status s6k_vk_texture_create(
    s6k_vk_context* ctx,
    VkFormat        format,
    uint32_t        width,
    uint32_t        height,
    uint32_t        mip_levels,
    uint32_t        array_layers,
    VkImageUsageFlags usage,
    uint8_t         create_srgb_sampled_view,
    s6k_vk_texture* out_tex
);

S6K_API void s6k_vk_texture_destroy(s6k_vk_context* ctx, s6k_vk_texture* tex);
S6K_API void s6k_vk_bake_result_destroy(s6k_vk_context* ctx, s6k_vk_bake_result* res);

/**
 * Upload tightly packed texel/block bytes into one (mip, layer) subresource (standalone sync helper).
 * Transitions image from initial_layout -> TRANSFER_DST -> final_layout.
 */
S6K_API s6k_status s6k_vk_texture_upload_mip_sync(
    s6k_vk_context* ctx,
    VkImage         image,
    VkFormat        format,
    uint32_t        width,
    uint32_t        height,
    uint32_t        mip_level,
    uint32_t        array_layer,
    VkImageLayout   initial_layout,
    VkImageLayout   final_layout,
    const uint8_t*  src_bytes,
    size_t          src_size
);

/**
 * Read back tightly packed bytes for one (mip, layer) subresource into dst_bytes (standalone sync helper).
 * Uses logical imageExtent = { max(1, W>>m), max(1, H>>m), 1 } and tight bufferRowLength=0.
 */
S6K_API s6k_status s6k_vk_read_texture_mip_sync(
    s6k_vk_context* ctx,
    VkImage         image,
    VkFormat        format,
    uint32_t        width,
    uint32_t        height,
    uint32_t        mip_level,
    uint32_t        array_layer,
    VkImageLayout   current_layout,
    VkImageLayout   restore_layout,
    uint8_t*        dst_bytes,
    size_t          dst_capacity,
    size_t*         out_bytes_written
);

/* =========================================================================
 * Physical Plan Execution & High-Level Bake / Effect Entry Points
 * ========================================================================= */

/** Fill s6k_backend_caps from a live s6k_vk_context (actual adapter BC/ASTC/UNORM16/maxDim). */
S6K_API s6k_status s6k_vk_context_get_backend_caps(
    const s6k_vk_context* ctx,
    s6k_backend_caps*     out_caps
);

/** Map s6k_tex_format_t to VkFormat. */
S6K_API VkFormat s6k_vk_format_from_plan(s6k_tex_format_t fmt);

/**
 * Record a lowered physical plan into caller's compute-capable VkCommandBuffer (outside render pass!).
 * - Preflight validates every output/input alias, feature flag, descriptor budget, and memory
 *   allocation BEFORE recording a single Vulkan command.
 * - On preflight failure: 0 commands appended, scratch watermarks restored, earlier bakes intact.
 */
S6K_API s6k_status s6k_vk_record_physical_plan(
    s6k_vk_context*           ctx,
    s6k_vk_frame_scratch*     scratch,
    VkCommandBuffer           cmd,
    const s6k_physical_plan*  plan,
    const s6k_preset*         preset,
    const s6k_vk_bake_targets* targets
);

/**
 * Record + submit a lowered physical plan asynchronously onto a caller-supplied queue using
 * caller's command pool. Non-blocking: returns immediately after vkQueueSubmit without calling
 * vkWaitForFences. The allocated VkCommandBuffer is tracked on `scratch` and freed cleanly on
 * s6k_vk_frame_scratch_reset(scratch) (after caller waits on `signal_fence` or queue idle) or
 * s6k_vk_frame_scratch_destroy(scratch).
 * Note: Caller MUST serialize independent engine submissions on `queue` externally!
 */
S6K_API s6k_status s6k_vk_submit_physical_plan_on_queue(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    VkQueue                    queue,
    VkCommandPool              cmd_pool,
    const s6k_physical_plan*   plan,
    const s6k_preset*          preset,
    const s6k_vk_bake_targets* targets,
    VkFence                    signal_fence
);

/**
 * Standalone synchronous execution of a lowered physical plan (uses standalone queue + internal fence).
 */
S6K_API s6k_status s6k_vk_execute_physical_plan_sync(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    const s6k_physical_plan*   plan,
    const s6k_preset*          preset,
    const s6k_vk_bake_targets* targets
);

/**
 * High-level record / sync bakeMaterial convenience wrappers (runs Stage-A + Stage-B planner).
 */
S6K_API s6k_status s6k_vk_record_bake(
    s6k_vk_context*               ctx,
    s6k_vk_frame_scratch*         scratch,
    VkCommandBuffer               cmd,
    const s6k_preset*             preset,
    const s6k_bake_material_desc* desc,
    const s6k_vk_bake_targets*    targets
);

S6K_API s6k_status s6k_vk_bake_sync(
    s6k_vk_context*               ctx,
    s6k_vk_frame_scratch*         scratch,
    const s6k_preset*             preset,
    const s6k_bake_material_desc* desc,
    s6k_vk_bake_result*           out_result
);

/**
 * High-level bakeMaterial submit onto caller-supplied queue + command pool (caller serializes queue).
 */
S6K_API s6k_status s6k_vk_submit_bake_on_queue(
    s6k_vk_context*               ctx,
    s6k_vk_frame_scratch*         scratch,
    VkQueue                       queue,
    VkCommandPool                 cmd_pool,
    const s6k_preset*             preset,
    const s6k_bake_material_desc* desc,
    const s6k_vk_bake_targets*    targets,
    VkFence                       signal_fence
);

/**
 * High-level record / sync bakeGltfPbr wrappers (supports BaseColor/Normal/ORM/Height/Thickness/Emissive/Aniso).
 */
S6K_API s6k_status s6k_vk_record_bake_gltf_pbr(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    VkCommandBuffer            cmd,
    const s6k_preset*          preset,
    const s6k_bake_gltf_desc*  desc,
    const s6k_vk_bake_targets* targets
);

S6K_API s6k_status s6k_vk_bake_gltf_pbr_sync(
    s6k_vk_context*           ctx,
    s6k_vk_frame_scratch*     scratch,
    const s6k_preset*         preset,
    const s6k_bake_gltf_desc* desc,
    s6k_vk_bake_result*       out_result
);

S6K_API s6k_status s6k_vk_bake_gltf_sync(
    s6k_vk_context*           ctx,
    s6k_vk_frame_scratch*     scratch,
    const s6k_preset*         preset,
    const s6k_bake_gltf_desc* desc,
    s6k_vk_bake_result*       out_result
);

/**
 * High-level record / sync packAux (NCA/NTC auxiliary channel packing).
 */
S6K_API s6k_status s6k_vk_record_pack_aux(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    VkCommandBuffer            cmd,
    const s6k_preset*          preset,
    const s6k_pack_aux_desc*   desc,
    const s6k_vk_bake_targets* targets
);

S6K_API s6k_status s6k_vk_pack_aux_sync(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    const s6k_preset*            preset,
    const s6k_pack_aux_desc*     desc,
    const s6k_vk_output_binding* prev_aux_opt,
    s6k_vk_texture*              out_tex
);

/**
 * High-level RGBA8 -> BCn/RGBA8 single-layer and pair encoders.
 */
S6K_API s6k_status s6k_vk_record_encode_rgba8_layer(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    VkCommandBuffer              cmd,
    const s6k_encode_rgba8_desc* desc,
    const s6k_vk_bake_targets*   targets
);

S6K_API s6k_status s6k_vk_record_encode_rgba8_layer_pair(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    VkCommandBuffer              cmd,
    const s6k_encode_rgba8_desc* desc,
    const s6k_vk_bake_targets*   targets
);

/**
 * ASTC 4x4 encoders:
 * - s6k_vk_record_encode_astc: writes hardware ASTC VkImage targets (requires supports_astc == 1).
 * - s6k_vk_encode_astc4x4_blocks_sync: encodes raw 16-byte ASTC 4x4 blocks to CPU buffer via compute
 *   shader (works on ALL Vulkan 1.2+ adapters even when supports_astc == 0!).
 */
S6K_API s6k_status s6k_vk_record_encode_astc(
    s6k_vk_context*             ctx,
    s6k_vk_frame_scratch*       scratch,
    VkCommandBuffer             cmd,
    const s6k_encode_astc_desc* desc,
    const s6k_vk_bake_targets*  targets
);

S6K_API s6k_status s6k_vk_encode_astc4x4_blocks_sync(
    s6k_vk_context*                   ctx,
    s6k_vk_frame_scratch*             scratch,
    const s6k_vk_astc4x4_encode_desc* desc,
    uint8_t*                          out_blocks,
    size_t                            out_capacity,
    size_t*                           out_bytes_written
);

/**
 * High-level record / sync anti-repeat (hex-blending + covariant tangent-flow rotation).
 */
S6K_API s6k_status s6k_vk_record_anti_repeat(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    VkCommandBuffer            cmd,
    const s6k_antirepeat_desc* desc,
    const s6k_vk_bake_targets* targets
);

S6K_API s6k_status s6k_vk_anti_repeat_sync(
    s6k_vk_context*            ctx,
    s6k_vk_frame_scratch*      scratch,
    const s6k_antirepeat_desc* desc,
    const s6k_vk_bake_targets* targets
);

/**
 * High-level record / sync surface edit wrapper (wrapped multi-segment edit + dirty mip cascade).
 */
S6K_API s6k_status s6k_vk_record_surface_edit(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    VkCommandBuffer              cmd,
    const s6k_surface_edit_desc* desc,
    const s6k_vk_bake_targets*   targets
);

S6K_API s6k_status s6k_vk_surface_edit_sync(
    s6k_vk_context*              ctx,
    s6k_vk_frame_scratch*        scratch,
    const s6k_surface_edit_desc* desc,
    const s6k_vk_bake_targets*   targets
);

/**
 * High-level record / sync living preview (wetness, patina ascending smoothstep, wear, roughBias).
 */
S6K_API s6k_status s6k_vk_record_living_preview(
    s6k_vk_context*                ctx,
    s6k_vk_frame_scratch*          scratch,
    VkCommandBuffer                cmd,
    const s6k_living_preview_desc* desc,
    const s6k_vk_bake_targets*     targets
);

S6K_API s6k_status s6k_vk_living_preview_sync(
    s6k_vk_context*                ctx,
    s6k_vk_frame_scratch*          scratch,
    const s6k_living_preview_desc* desc,
    const s6k_vk_bake_targets*     targets
);

/**
 * Multi-slot array-layer detail atlas baker (matches WebGPU bakeDetailAtlas).
 * Bakes desc->slot_count presets sequentially into texture array layers 0..slot_count-1.
 */
S6K_API s6k_status s6k_vk_bake_detail_atlas_sync(
    s6k_vk_context*                 ctx,
    s6k_vk_frame_scratch*           scratch,
    const s6k_vk_detail_atlas_desc* desc,
    s6k_vk_bake_result*             out_atlas
);

/**
 * Query the last recorded alphaHist buffer contents (1,032 bytes = 258 uint32 words) from frame_scratch
 * after a synchronous cutout bake (used for verifying bins[256..257] preservation across 18 partial clears).
 */
S6K_API s6k_status s6k_vk_read_last_alpha_hist_sync(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    uint32_t              out_words[258]
);

/**
 * Query the last recorded alphaScale buffer contents (4 floats) from frame_scratch after a cutout bake.
 */
S6K_API s6k_status s6k_vk_read_last_alpha_scale_sync(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    float                 out_scale[4]
);

#ifdef __cplusplus
}
#endif

#endif /* SYNTH6K_SYNTH6K_VK_H */
