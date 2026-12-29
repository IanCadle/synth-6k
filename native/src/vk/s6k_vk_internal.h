/*
 * Synth-6K v7.0 Vulkan 1.2+ Internal Implementation Header (native/src/vk/s6k_vk_internal.h)
 * Strictly VK_NO_PROTOTYPES: all Vulkan symbols loaded dynamically at runtime.
 */

#ifndef S6K_VK_INTERNAL_H
#define S6K_VK_INTERNAL_H

#define VK_NO_PROTOTYPES 1
#include <synth6k/synth6k_vk.h>
#include "s6k_shader_abi.h"

#include <stddef.h>
#include <stdint.h>

/* C11/MSVC portable atomic 32-bit unsigned integer */
#if defined(_MSC_VER)
  #include <windows.h>
  typedef volatile LONG s6k_atomic_u32;
  static inline uint32_t s6k_atomic_load_u32(const s6k_atomic_u32* a) {
      return (uint32_t)InterlockedCompareExchange((volatile LONG*)a, 0, 0);
  }
  static inline void s6k_atomic_store_u32(s6k_atomic_u32* a, uint32_t v) {
      InterlockedExchange(a, (LONG)v);
  }
  static inline uint32_t s6k_atomic_inc_u32(s6k_atomic_u32* a) {
      return (uint32_t)InterlockedIncrement(a);
  }
#else
  #include <stdatomic.h>
  typedef _Atomic uint32_t s6k_atomic_u32;
  static inline uint32_t s6k_atomic_load_u32(const s6k_atomic_u32* a) {
      return atomic_load_explicit(a, memory_order_acquire);
  }
  static inline void s6k_atomic_store_u32(s6k_atomic_u32* a, uint32_t v) {
      atomic_store_explicit(a, v, memory_order_release);
  }
  static inline uint32_t s6k_atomic_inc_u32(s6k_atomic_u32* a) {
      return atomic_fetch_add_explicit(a, 1u, memory_order_acq_rel) + 1u;
  }
#endif

/* =========================================================================
 * Dynamic Vulkan Function Pointer Table (zero link against vulkan-1)
 * ========================================================================= */
typedef struct s6k_vk_fn {
    /* Global / Instance */
    PFN_vkGetInstanceProcAddr                  GetInstanceProcAddr;
    PFN_vkGetDeviceProcAddr                    GetDeviceProcAddr;
    PFN_vkEnumerateInstanceVersion             EnumerateInstanceVersion;
    PFN_vkEnumerateInstanceLayerProperties     EnumerateInstanceLayerProperties;
    PFN_vkEnumerateInstanceExtensionProperties EnumerateInstanceExtensionProperties;
    PFN_vkCreateInstance                       CreateInstance;
    PFN_vkDestroyInstance                      DestroyInstance;
    PFN_vkEnumeratePhysicalDevices             EnumeratePhysicalDevices;
    PFN_vkGetPhysicalDeviceProperties          GetPhysicalDeviceProperties;
    PFN_vkGetPhysicalDeviceFeatures            GetPhysicalDeviceFeatures;
    PFN_vkGetPhysicalDeviceFeatures2           GetPhysicalDeviceFeatures2;
    PFN_vkGetPhysicalDeviceMemoryProperties    GetPhysicalDeviceMemoryProperties;
    PFN_vkGetPhysicalDeviceQueueFamilyProperties GetPhysicalDeviceQueueFamilyProperties;
    PFN_vkGetPhysicalDeviceFormatProperties    GetPhysicalDeviceFormatProperties;
    PFN_vkEnumerateDeviceExtensionProperties   EnumerateDeviceExtensionProperties;
    PFN_vkCreateDevice                         CreateDevice;
    PFN_vkCreateDebugUtilsMessengerEXT         CreateDebugUtilsMessengerEXT;
    PFN_vkDestroyDebugUtilsMessengerEXT        DestroyDebugUtilsMessengerEXT;

    /* Device */
    PFN_vkDestroyDevice                        DestroyDevice;
#if defined(VK_EXT_DEVICE_FAULT_EXTENSION_NAME)
    PFN_vkGetDeviceFaultInfoEXT                GetDeviceFaultInfoEXT;
#endif
    PFN_vkGetDeviceQueue                       GetDeviceQueue;
    PFN_vkQueueSubmit                          QueueSubmit;
    PFN_vkQueueWaitIdle                        QueueWaitIdle;
    PFN_vkDeviceWaitIdle                       DeviceWaitIdle;
    PFN_vkAllocateMemory                       AllocateMemory;
    PFN_vkFreeMemory                           FreeMemory;
    PFN_vkMapMemory                            MapMemory;
    PFN_vkUnmapMemory                          UnmapMemory;
    PFN_vkCreateBuffer                         CreateBuffer;
    PFN_vkDestroyBuffer                        DestroyBuffer;
    PFN_vkGetBufferMemoryRequirements          GetBufferMemoryRequirements;
    PFN_vkBindBufferMemory                     BindBufferMemory;
    PFN_vkCreateImage                          CreateImage;
    PFN_vkDestroyImage                         DestroyImage;
    PFN_vkGetImageMemoryRequirements           GetImageMemoryRequirements;
    PFN_vkBindImageMemory                      BindImageMemory;
    PFN_vkCreateImageView                      CreateImageView;
    PFN_vkDestroyImageView                     DestroyImageView;
    PFN_vkCreateSampler                        CreateSampler;
    PFN_vkDestroySampler                       DestroySampler;
    PFN_vkCreateShaderModule                   CreateShaderModule;
    PFN_vkDestroyShaderModule                  DestroyShaderModule;
    PFN_vkCreateDescriptorSetLayout            CreateDescriptorSetLayout;
    PFN_vkDestroyDescriptorSetLayout           DestroyDescriptorSetLayout;
    PFN_vkCreatePipelineLayout                 CreatePipelineLayout;
    PFN_vkDestroyPipelineLayout                DestroyPipelineLayout;
    PFN_vkCreateComputePipelines               CreateComputePipelines;
    PFN_vkDestroyPipeline                      DestroyPipeline;
    PFN_vkCreateDescriptorPool                 CreateDescriptorPool;
    PFN_vkDestroyDescriptorPool                DestroyDescriptorPool;
    PFN_vkResetDescriptorPool                  ResetDescriptorPool;
    PFN_vkAllocateDescriptorSets               AllocateDescriptorSets;
    PFN_vkFreeDescriptorSets                   FreeDescriptorSets;
    PFN_vkUpdateDescriptorSets                 UpdateDescriptorSets;
    PFN_vkCreateCommandPool                    CreateCommandPool;
    PFN_vkDestroyCommandPool                   DestroyCommandPool;
    PFN_vkResetCommandPool                     ResetCommandPool;
    PFN_vkAllocateCommandBuffers               AllocateCommandBuffers;
    PFN_vkFreeCommandBuffers                   FreeCommandBuffers;
    PFN_vkBeginCommandBuffer                   BeginCommandBuffer;
    PFN_vkEndCommandBuffer                     EndCommandBuffer;
    PFN_vkCreateFence                          CreateFence;
    PFN_vkDestroyFence                         DestroyFence;
    PFN_vkWaitForFences                        WaitForFences;
    PFN_vkResetFences                          ResetFences;

    /* Command Recording */
    PFN_vkCmdBindPipeline                      CmdBindPipeline;
    PFN_vkCmdBindDescriptorSets                CmdBindDescriptorSets;
    PFN_vkCmdDispatch                          CmdDispatch;
    PFN_vkCmdPipelineBarrier                   CmdPipelineBarrier;
    PFN_vkCmdFillBuffer                        CmdFillBuffer;
    PFN_vkCmdCopyBuffer                        CmdCopyBuffer;
    PFN_vkCmdCopyBufferToImage                 CmdCopyBufferToImage;
    PFN_vkCmdCopyImageToBuffer                 CmdCopyImageToBuffer;
    PFN_vkCmdCopyImage                         CmdCopyImage;
} s6k_vk_fn;

/* =========================================================================
 * Internal ~350-LOC Suballocator + 4-Bucket VRAM Ledger
 * Strictly separates linear VkBuffer slabs vs optimal VkImage slabs
 * (eliminating bufferImageGranularity hazards!).
 * ========================================================================= */
typedef enum s6k_vk_mem_pool_kind {
    S6K_VK_POOL_DEVICE_BUFFER = 0, /* DEVICE_LOCAL linear VkBuffer slabs */
    S6K_VK_POOL_DEVICE_IMAGE  = 1, /* DEVICE_LOCAL optimal VkImage slabs */
    S6K_VK_POOL_HOST_BUFFER   = 2, /* HOST_VISIBLE | HOST_COHERENT mapped linear slabs */
    S6K_VK_POOL_COUNT         = 3
} s6k_vk_mem_pool_kind;

typedef enum s6k_vk_vram_bucket {
    S6K_VK_BUCKET_RESIDENT = 0, /* Resident output textures */
    S6K_VK_BUCKET_SCRATCH  = 1  /* Work textures, staging, upload arena, dummies */
} s6k_vk_vram_bucket;

typedef struct s6k_vk_mem_range {
    VkDeviceSize             offset;
    VkDeviceSize             size;
    struct s6k_vk_mem_range* next;
} s6k_vk_mem_range;

typedef struct s6k_vk_mem_slab {
    VkDeviceMemory          memory;
    uint32_t                memory_type_index;
    s6k_vk_mem_pool_kind    pool_kind;
    VkDeviceSize            size;
    void*                   mapped;       /* Non-NULL for HOST_BUFFER slabs */
    uint32_t                live_allocs;
    s6k_vk_mem_range*       free_list;
    struct s6k_vk_mem_slab* next;
} s6k_vk_mem_slab;

typedef struct s6k_vk_allocation {
    VkDeviceMemory       memory;
    VkDeviceSize         offset;
    VkDeviceSize         size;         /* Aligned allocated span inside slab or dedicated block */
    VkDeviceSize         logical_bytes;/* Tracked VRAM bytes for ledger */
    void*                mapped;       /* Non-NULL for HOST_BUFFER */
    s6k_vk_mem_slab*     slab;         /* NULL for dedicated allocations */
    s6k_vk_vram_bucket   bucket;
    uint8_t              is_dedicated;
} s6k_vk_allocation;

typedef struct s6k_vk_allocator_state {
    s6k_vk_mem_slab* slabs[S6K_VK_POOL_COUNT];
    uint64_t         resident_textures_bytes;
    uint64_t         retained_scratch_bytes;
    uint64_t         transient_peak_bytes;
    uint64_t         live_bytes;
    uint64_t         peak_bytes;
    uint32_t         active_handles;
} s6k_vk_allocator_state;

/* =========================================================================
 * Context (Immutable After Creation — Thread-Safe Across Frame Scratches)
 * ========================================================================= */
struct s6k_vk_context {
    s6k_allocator                  host_alloc;
    void*                          vk_module; /* HMODULE / dlopen handle (standalone only) */
    s6k_vk_fn                      fn;
    uint8_t                        owns_device;
    uint8_t                        owns_instance;
    VkInstance                     instance;
    VkDebugUtilsMessengerEXT       debug_messenger;
    VkPhysicalDevice               physical_device;
    VkDevice                       device;
    uint32_t                       compute_queue_family;
    uint8_t                        queue_supports_graphics;
    VkQueue                        standalone_queue;
    VkCommandPool                  standalone_cmd_pool;
    VkFence                        standalone_fence;

    VkPhysicalDeviceProperties     phys_props;
    VkPhysicalDeviceMemoryProperties mem_props;
    s6k_vk_adapter_info            adapter_info;
    s6k_vk_enabled_features        enabled_features;

    /* Immutable GPU shader state: 29 Phase-1 PSOs + 2 samplers */
    VkSampler                      sampler_wrap;
    VkSampler                      sampler_clamp;
    VkDescriptorSetLayout          ds_layouts[S6K_PHASE1_KERNEL_COUNT];
    VkPipelineLayout               pipe_layouts[S6K_PHASE1_KERNEL_COUNT];
    VkPipeline                     pipelines[S6K_PHASE1_KERNEL_COUNT];
    uint32_t                       pso_count;

    /* Allocator & Ledger */
    s6k_vk_allocator_state         gpu_alloc;

    /* Atomic diagnostics */
    s6k_atomic_u32                 validation_error_count;
    s6k_atomic_u32                 device_lost;
    uint8_t                        device_fault_enabled;
    uint8_t                        sync_validation_enabled;
    char                           last_fault_info[2048];
};

/* =========================================================================
 * Cached Scratch Resource Entry Inside s6k_vk_frame_scratch
 * ========================================================================= */
typedef struct s6k_vk_scratch_image {
    uint32_t          width;
    uint32_t          height;
    uint32_t          mip_levels;
    uint32_t          array_layers;
    VkFormat          format;
    VkImageUsageFlags usage;
    VkImage           image;
    VkImageView       full_view;
    VkImageView*      mip_views; /* [mip_levels] single-mip 2D views */
    s6k_vk_allocation* alloc;
    VkImageLayout*    subresource_layouts; /* [mip_levels * array_layers] */
    uint8_t           in_use;
} s6k_vk_scratch_image;

typedef struct s6k_vk_scratch_buffer {
    VkDeviceSize       size;
    VkBufferUsageFlags usage;
    VkBuffer           buffer;
    s6k_vk_allocation* alloc;
    uint8_t            host_visible;
    uint8_t            in_use;
} s6k_vk_scratch_buffer;

typedef struct s6k_vk_upload_chunk {
    VkBuffer           buffer;
    s6k_vk_allocation* alloc;
    VkDeviceSize       capacity;
    VkDeviceSize       cursor;
} s6k_vk_upload_chunk;

typedef struct s6k_vk_submitted_cmd {
    VkCommandPool   cmd_pool;
    VkCommandBuffer cmd;
} s6k_vk_submitted_cmd;

struct s6k_vk_frame_scratch {
    s6k_vk_context*        ctx;

    /* Resettable VkDescriptorPool with explicit set budget (FREE_DESCRIPTOR_SET_BIT for exact rollback) */
    VkDescriptorPool       desc_pool;
    uint32_t               max_descriptor_sets;
    uint32_t               used_descriptor_sets;

    /* Growable multi-chunk HOST_VISIBLE | HOST_COHERENT upload arena (never invalidates prior cmd refs!) */
    s6k_vk_upload_chunk*   upload_chunks;
    uint32_t               upload_chunk_count;
    uint32_t               upload_chunk_cap;
    uint32_t               active_upload_chunk;

    /* Retained scratch buffer & image caches (freed by release_scratch / destroy) */
    s6k_vk_scratch_image*  images;
    uint32_t               image_count;
    uint32_t               image_cap;

    s6k_vk_scratch_buffer* buffers;
    uint32_t               buffer_count;
    uint32_t               buffer_cap;

    /* Per-scratch 1x1 dummy resources strictly split SRV vs UAV (2.3 zero-aliasing hygiene!) */
    s6k_vk_scratch_image*  dummy_srv_tex2d;
    s6k_vk_scratch_image*  dummy_uav_tex2d;
    s6k_vk_scratch_image*  dummy_srv_tex2d_arr;
    s6k_vk_scratch_image*  dummy_uav_tex2d_arr;
    s6k_vk_scratch_buffer* dummy_buf;
    uint8_t                dummies_initialized;
    uint8_t                dummies_confirmed;

    /* Last alphaHist / alphaScale scratch buffer handles (for cutout verification readback) */
    VkBuffer               last_alpha_hist_buf;
    VkBuffer               last_alpha_scale_buf;

    /* Per-frame temporary external subresource VkImageViews (destroyed on reset/dispose) */
    VkImageView*           temp_views;
    uint32_t               temp_view_count;
    uint32_t               temp_view_cap;

    /* Submitted command buffers owned by submit_*_on_queue (freed on reset/destroy; G07) */
    s6k_vk_submitted_cmd*  submitted_cmds;
    uint32_t               submitted_cmd_count;
    uint32_t               submitted_cmd_cap;

    /* Test staging prefill toggle (e.g. 0xA5 padding sentinel check) */
    uint8_t                staging_prefill_enabled;
    uint8_t                staging_prefill_byte;
};

/* =========================================================================
 * Internal Helper Prototypes
 * ========================================================================= */
void* s6k_vk_host_alloc(const s6k_allocator* a, size_t size, size_t align);
void  s6k_vk_host_free(const s6k_allocator* a, void* ptr, size_t size);
void  s6k_vk_init_host_alloc(const s6k_allocator* src, s6k_allocator* dst);

s6k_status s6k_vk_load_library_and_global(s6k_vk_context* ctx);
void       s6k_vk_unload_library(s6k_vk_context* ctx);
s6k_status s6k_vk_load_instance_procs(s6k_vk_context* ctx);
s6k_status s6k_vk_load_device_procs(s6k_vk_context* ctx);

s6k_status s6k_vk_alloc_memory(
    s6k_vk_context*      ctx,
    const VkMemoryRequirements* req,
    s6k_vk_mem_pool_kind pool_kind,
    s6k_vk_vram_bucket   bucket,
    uint8_t              dedicated,
    uint64_t             logical_bytes,
    s6k_vk_allocation**  out_alloc
);
void s6k_vk_free_memory(s6k_vk_context* ctx, s6k_vk_allocation* alloc);

s6k_status s6k_vk_create_buffer_internal(
    s6k_vk_context*     ctx,
    VkDeviceSize        size,
    VkBufferUsageFlags  usage,
    uint8_t             host_visible,
    s6k_vk_vram_bucket  bucket,
    VkBuffer*           out_buf,
    s6k_vk_allocation** out_alloc
);
void s6k_vk_destroy_buffer_internal(s6k_vk_context* ctx, VkBuffer buf, s6k_vk_allocation* alloc);

s6k_status s6k_vk_create_image_internal(
    s6k_vk_context*     ctx,
    VkFormat            format,
    uint32_t            width,
    uint32_t            height,
    uint32_t            mip_levels,
    uint32_t            array_layers,
    VkImageUsageFlags   usage,
    VkImageCreateFlags  flags,
    s6k_vk_vram_bucket  bucket,
    uint8_t             dedicated,
    VkImage*            out_image,
    s6k_vk_allocation** out_alloc,
    uint64_t*           out_logical_bytes
);
void s6k_vk_destroy_image_internal(s6k_vk_context* ctx, VkImage img, s6k_vk_allocation* alloc);

uint64_t s6k_vk_compute_texture_bytes(VkFormat fmt, uint32_t w, uint32_t h, uint32_t mips, uint32_t layers);
uint32_t s6k_vk_format_block_width(VkFormat fmt);
uint32_t s6k_vk_format_bytes_per_block(VkFormat fmt);
uint8_t  s6k_vk_format_is_compressed(VkFormat fmt);
VkFormat s6k_vk_format_to_srgb(VkFormat fmt);

s6k_status s6k_vk_build_pipelines(s6k_vk_context* ctx);
void       s6k_vk_destroy_pipelines(s6k_vk_context* ctx);

void s6k_vk_mark_result_error(s6k_vk_context* ctx, VkResult vr);
s6k_status s6k_vk_status_from_result(s6k_vk_context* ctx, VkResult vr);

/* Scratch pool & transfer helpers (s6k_vk_transfer.c) */
s6k_status s6k_vk_scratch_reserve_upload_space(s6k_vk_frame_scratch* sc, VkDeviceSize bytes_needed);
s6k_status s6k_vk_scratch_alloc_upload(
    s6k_vk_frame_scratch* sc,
    VkDeviceSize          size,
    VkDeviceSize          align,
    VkBuffer*             out_buffer,
    VkDeviceSize*         out_offset,
    void**                out_ptr
);
s6k_status s6k_vk_scratch_acquire_image(
    s6k_vk_frame_scratch*  sc,
    VkFormat               format,
    uint32_t               width,
    uint32_t               height,
    uint32_t               mip_levels,
    uint32_t               array_layers,
    VkImageUsageFlags      usage,
    s6k_vk_scratch_image** out_img
);
s6k_status s6k_vk_scratch_acquire_buffer(
    s6k_vk_frame_scratch*   sc,
    VkDeviceSize            min_size,
    VkBufferUsageFlags      usage,
    uint8_t                 host_visible,
    s6k_vk_scratch_buffer** out_buf
);
s6k_status s6k_vk_scratch_ensure_dummies(s6k_vk_frame_scratch* sc);
void       s6k_vk_cmd_init_dummies_if_needed(s6k_vk_frame_scratch* sc, VkCommandBuffer cmd);

uint32_t s6k_vk_compute_buffer_row_length(VkFormat fmt, uint32_t logical_w, uint32_t row_pitch_bytes);
void s6k_vk_cmd_image_barrier(
    s6k_vk_context*       ctx,
    VkCommandBuffer       cmd,
    VkImage               image,
    VkImageLayout         old_layout,
    VkImageLayout         new_layout,
    VkAccessFlags         src_access,
    VkAccessFlags         dst_access,
    VkPipelineStageFlags  src_stage,
    VkPipelineStageFlags  dst_stage,
    uint32_t              base_mip,
    uint32_t              mip_count,
    uint32_t              base_layer,
    uint32_t              layer_count
);
void s6k_vk_cmd_buffer_barrier(
    s6k_vk_context*       ctx,
    VkCommandBuffer       cmd,
    VkBuffer              buffer,
    VkDeviceSize          offset,
    VkDeviceSize          size,
    VkAccessFlags         src_access,
    VkAccessFlags         dst_access,
    VkPipelineStageFlags  src_stage,
    VkPipelineStageFlags  dst_stage
);

#endif /* S6K_VK_INTERNAL_H */
