/*
 * Synth-6K v7.0 Minimal Internal VkDeviceMemory Suballocator & 4-Bucket VRAM Ledger
 * (native/src/vk/s6k_vk_alloc.c)
 *
 * - Zero VMA / zero external dependencies (~330 LOC).
 * - Strictly separates linear VkBuffer slabs from optimal VkImage slabs so
 *   VkPhysicalDeviceLimits::bufferImageGranularity can NEVER be violated.
 * - Uses dedicated VkDeviceMemory for resident output VkImages so destroying a
 *   baked texture immediately frees its GPU memory back to the driver.
 * - Free-list coalescing frees empty slabs immediately -> post_dispose_live_bytes === 0.
 */

#include "s6k_vk_internal.h"

#include <string.h>

#define S6K_VK_DEFAULT_SLAB_BYTES ((VkDeviceSize)(16u * 1024u * 1024u))

static VkDeviceSize s6k_align_up_u64(VkDeviceSize v, VkDeviceSize align) {
    if (align <= 1u) return v;
    return (v + align - 1u) & ~(align - 1u);
}

static uint32_t s6k_vk_find_memory_type(
    const VkPhysicalDeviceMemoryProperties* mem_props,
    uint32_t type_bits,
    VkMemoryPropertyFlags required_flags,
    VkMemoryPropertyFlags preferred_flags
) {
    uint32_t fallback = UINT32_MAX;
    for (uint32_t i = 0u; i < mem_props->memoryTypeCount; ++i) {
        if ((type_bits & (1u << i)) == 0u) continue;
        VkMemoryPropertyFlags flags = mem_props->memoryTypes[i].propertyFlags;
        if ((flags & required_flags) != required_flags) continue;
        if ((flags & preferred_flags) == preferred_flags) return i;
        if (fallback == UINT32_MAX) fallback = i;
    }
    return fallback;
}

static void s6k_vk_ledger_add(s6k_vk_context* ctx, s6k_vk_vram_bucket bucket, uint64_t bytes) {
    s6k_vk_allocator_state* st = &ctx->gpu_alloc;
    if (bucket == S6K_VK_BUCKET_RESIDENT) {
        st->resident_textures_bytes += bytes;
    } else {
        st->retained_scratch_bytes += bytes;
    }
    st->live_bytes += bytes;
    if (st->live_bytes > st->peak_bytes) st->peak_bytes = st->live_bytes;
    uint64_t transient = (st->live_bytes > st->resident_textures_bytes)
        ? (st->live_bytes - st->resident_textures_bytes) : 0u;
    if (transient > st->transient_peak_bytes) st->transient_peak_bytes = transient;
}

static void s6k_vk_ledger_sub(s6k_vk_context* ctx, s6k_vk_vram_bucket bucket, uint64_t bytes) {
    s6k_vk_allocator_state* st = &ctx->gpu_alloc;
    if (bucket == S6K_VK_BUCKET_RESIDENT) {
        st->resident_textures_bytes = (st->resident_textures_bytes >= bytes) ? (st->resident_textures_bytes - bytes) : 0u;
    } else {
        st->retained_scratch_bytes = (st->retained_scratch_bytes >= bytes) ? (st->retained_scratch_bytes - bytes) : 0u;
    }
    st->live_bytes = (st->live_bytes >= bytes) ? (st->live_bytes - bytes) : 0u;
}

static s6k_status s6k_vk_slab_try_alloc(
    s6k_vk_context* ctx,
    s6k_vk_mem_slab* slab,
    VkDeviceSize size,
    VkDeviceSize align,
    VkDeviceSize* out_offset,
    VkDeviceSize* out_span
) {
    s6k_vk_mem_range** pp = &slab->free_list;
    while (*pp) {
        s6k_vk_mem_range* r = *pp;
        VkDeviceSize aligned_off = s6k_align_up_u64(r->offset, align);
        VkDeviceSize pad = aligned_off - r->offset;
        if (pad <= r->size && (r->size - pad) >= size) {
            VkDeviceSize tail_off = aligned_off + size;
            VkDeviceSize tail_size = (r->offset + r->size) - tail_off;
            if (pad == 0u && tail_size == 0u) {
                *pp = r->next;
                s6k_vk_host_free(&ctx->host_alloc, r, sizeof(s6k_vk_mem_range));
            } else if (pad == 0u) {
                r->offset = tail_off;
                r->size = tail_size;
            } else if (tail_size == 0u) {
                r->size = pad;
            } else {
                s6k_vk_mem_range* tail = (s6k_vk_mem_range*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_mem_range), 8u);
                if (!tail) return S6K_ERR_OUT_OF_HOST_MEMORY;
                tail->offset = tail_off;
                tail->size = tail_size;
                tail->next = r->next;
                r->size = pad;
                r->next = tail;
            }
            slab->live_allocs++;
            *out_offset = aligned_off;
            *out_span = size;
            return S6K_OK;
        }
        pp = &r->next;
    }
    return S6K_ERR_OUT_OF_DEVICE_MEMORY;
}

static void s6k_vk_slab_free_range(s6k_vk_context* ctx, s6k_vk_mem_slab* slab, VkDeviceSize offset, VkDeviceSize size) {
    s6k_vk_mem_range* node = (s6k_vk_mem_range*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_mem_range), 8u);
    if (node) {
        node->offset = offset;
        node->size = size;
        s6k_vk_mem_range** pp = &slab->free_list;
        while (*pp && (*pp)->offset < offset) {
            pp = &(*pp)->next;
        }
        node->next = *pp;
        *pp = node;

        /* Coalesce adjacent free ranges */
        s6k_vk_mem_range* cur = slab->free_list;
        while (cur && cur->next) {
            if (cur->offset + cur->size == cur->next->offset) {
                s6k_vk_mem_range* next = cur->next;
                cur->size += next->size;
                cur->next = next->next;
                s6k_vk_host_free(&ctx->host_alloc, next, sizeof(s6k_vk_mem_range));
            } else {
                cur = cur->next;
            }
        }
    }

    if (slab->live_allocs > 0u) slab->live_allocs--;
    if (slab->live_allocs == 0u) {
        /* Unlink and free empty slab immediately so VRAM returns to 0 B on release/dispose */
        s6k_vk_mem_slab** sp = &ctx->gpu_alloc.slabs[slab->pool_kind];
        while (*sp && *sp != slab) sp = &(*sp)->next;
        if (*sp == slab) *sp = slab->next;

        s6k_vk_mem_range* r = slab->free_list;
        while (r) {
            s6k_vk_mem_range* nx = r->next;
            s6k_vk_host_free(&ctx->host_alloc, r, sizeof(s6k_vk_mem_range));
            r = nx;
        }
        if (slab->mapped && ctx->fn.UnmapMemory) {
            ctx->fn.UnmapMemory(ctx->device, slab->memory);
        }
        ctx->fn.FreeMemory(ctx->device, slab->memory, NULL);
        if (ctx->gpu_alloc.active_handles > 0u) ctx->gpu_alloc.active_handles--;
        s6k_vk_host_free(&ctx->host_alloc, slab, sizeof(s6k_vk_mem_slab));
    }
}

s6k_status s6k_vk_alloc_memory(
    s6k_vk_context*             ctx,
    const VkMemoryRequirements* req,
    s6k_vk_mem_pool_kind        pool_kind,
    s6k_vk_vram_bucket          bucket,
    uint8_t                     dedicated,
    uint64_t                    logical_bytes,
    s6k_vk_allocation**         out_alloc
) {
    if (!ctx || !req || !out_alloc) return S6K_ERR_INVALID_ARG;
    *out_alloc = NULL;

    VkMemoryPropertyFlags req_flags = 0u;
    VkMemoryPropertyFlags pref_flags = 0u;
    if (pool_kind == S6K_VK_POOL_HOST_BUFFER) {
        req_flags = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
        pref_flags = req_flags | VK_MEMORY_PROPERTY_HOST_CACHED_BIT;
    } else {
        req_flags = VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT;
        pref_flags = VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT;
    }

    uint32_t mem_type = s6k_vk_find_memory_type(&ctx->mem_props, req->memoryTypeBits, req_flags, pref_flags);
    if (mem_type == UINT32_MAX && pool_kind != S6K_VK_POOL_HOST_BUFFER) {
        mem_type = s6k_vk_find_memory_type(&ctx->mem_props, req->memoryTypeBits, 0u, 0u);
    }
    if (mem_type == UINT32_MAX) return S6K_ERR_OUT_OF_DEVICE_MEMORY;

    VkDeviceSize align = req->alignment ? req->alignment : 256u;
    if (pool_kind == S6K_VK_POOL_HOST_BUFFER && align < 256u) align = 256u;
    VkDeviceSize sz = s6k_align_up_u64(req->size ? req->size : 1u, align);

    s6k_vk_allocation* alloc = (s6k_vk_allocation*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_allocation), 8u);
    if (!alloc) return S6K_ERR_OUT_OF_HOST_MEMORY;
    alloc->bucket = bucket;
    alloc->logical_bytes = logical_bytes ? logical_bytes : (uint64_t)sz;

    if (dedicated || sz >= S6K_VK_DEFAULT_SLAB_BYTES) {
        VkMemoryAllocateInfo mai;
        memset(&mai, 0, sizeof(mai));
        mai.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
        mai.allocationSize = sz;
        mai.memoryTypeIndex = mem_type;

        VkDeviceMemory mem = VK_NULL_HANDLE;
        VkResult vr = ctx->fn.AllocateMemory(ctx->device, &mai, NULL, &mem);
        if (vr != VK_SUCCESS) {
            s6k_vk_host_free(&ctx->host_alloc, alloc, sizeof(s6k_vk_allocation));
            return s6k_vk_status_from_result(ctx, vr);
        }
        void* mapped = NULL;
        if (pool_kind == S6K_VK_POOL_HOST_BUFFER) {
            vr = ctx->fn.MapMemory(ctx->device, mem, 0u, sz, 0u, &mapped);
            if (vr != VK_SUCCESS) {
                ctx->fn.FreeMemory(ctx->device, mem, NULL);
                s6k_vk_host_free(&ctx->host_alloc, alloc, sizeof(s6k_vk_allocation));
                return s6k_vk_status_from_result(ctx, vr);
            }
        }
        alloc->memory = mem;
        alloc->offset = 0u;
        alloc->size = sz;
        alloc->mapped = mapped;
        alloc->slab = NULL;
        alloc->is_dedicated = 1u;
        ctx->gpu_alloc.active_handles++;
        s6k_vk_ledger_add(ctx, bucket, alloc->logical_bytes);
        *out_alloc = alloc;
        return S6K_OK;
    }

    /* Try existing slabs in the exact pool + memory type */
    for (s6k_vk_mem_slab* s = ctx->gpu_alloc.slabs[pool_kind]; s != NULL; s = s->next) {
        if (s->memory_type_index != mem_type) continue;
        VkDeviceSize off = 0u, span = 0u;
        s6k_status st = s6k_vk_slab_try_alloc(ctx, s, sz, align, &off, &span);
        if (st == S6K_OK) {
            alloc->memory = s->memory;
            alloc->offset = off;
            alloc->size = span;
            alloc->mapped = s->mapped ? ((uint8_t*)s->mapped + off) : NULL;
            alloc->slab = s;
            alloc->is_dedicated = 0u;
            s6k_vk_ledger_add(ctx, bucket, alloc->logical_bytes);
            *out_alloc = alloc;
            return S6K_OK;
        }
        if (st == S6K_ERR_OUT_OF_HOST_MEMORY) {
            s6k_vk_host_free(&ctx->host_alloc, alloc, sizeof(s6k_vk_allocation));
            return st;
        }
    }

    /* Allocate new slab */
    VkDeviceSize slab_sz = (sz > S6K_VK_DEFAULT_SLAB_BYTES) ? sz : S6K_VK_DEFAULT_SLAB_BYTES;
    s6k_vk_mem_slab* slab = (s6k_vk_mem_slab*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_mem_slab), 8u);
    s6k_vk_mem_range* init_r = (s6k_vk_mem_range*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_mem_range), 8u);
    if (!slab || !init_r) {
        s6k_vk_host_free(&ctx->host_alloc, slab, sizeof(s6k_vk_mem_slab));
        s6k_vk_host_free(&ctx->host_alloc, init_r, sizeof(s6k_vk_mem_range));
        s6k_vk_host_free(&ctx->host_alloc, alloc, sizeof(s6k_vk_allocation));
        return S6K_ERR_OUT_OF_HOST_MEMORY;
    }

    VkMemoryAllocateInfo mai;
    memset(&mai, 0, sizeof(mai));
    mai.sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO;
    mai.allocationSize = slab_sz;
    mai.memoryTypeIndex = mem_type;

    VkResult vr = ctx->fn.AllocateMemory(ctx->device, &mai, NULL, &slab->memory);
    if (vr != VK_SUCCESS) {
        s6k_vk_host_free(&ctx->host_alloc, slab, sizeof(s6k_vk_mem_slab));
        s6k_vk_host_free(&ctx->host_alloc, init_r, sizeof(s6k_vk_mem_range));
        s6k_vk_host_free(&ctx->host_alloc, alloc, sizeof(s6k_vk_allocation));
        return s6k_vk_status_from_result(ctx, vr);
    }

    if (pool_kind == S6K_VK_POOL_HOST_BUFFER) {
        vr = ctx->fn.MapMemory(ctx->device, slab->memory, 0u, slab_sz, 0u, &slab->mapped);
        if (vr != VK_SUCCESS) {
            ctx->fn.FreeMemory(ctx->device, slab->memory, NULL);
            s6k_vk_host_free(&ctx->host_alloc, slab, sizeof(s6k_vk_mem_slab));
            s6k_vk_host_free(&ctx->host_alloc, init_r, sizeof(s6k_vk_mem_range));
            s6k_vk_host_free(&ctx->host_alloc, alloc, sizeof(s6k_vk_allocation));
            return s6k_vk_status_from_result(ctx, vr);
        }
    }

    slab->memory_type_index = mem_type;
    slab->pool_kind = pool_kind;
    slab->size = slab_sz;
    slab->live_allocs = 0u;
    init_r->offset = 0u;
    init_r->size = slab_sz;
    init_r->next = NULL;
    slab->free_list = init_r;
    slab->next = ctx->gpu_alloc.slabs[pool_kind];
    ctx->gpu_alloc.slabs[pool_kind] = slab;
    ctx->gpu_alloc.active_handles++;

    VkDeviceSize off = 0u, span = 0u;
    s6k_status st = s6k_vk_slab_try_alloc(ctx, slab, sz, align, &off, &span);
    if (st != S6K_OK) {
        s6k_vk_host_free(&ctx->host_alloc, alloc, sizeof(s6k_vk_allocation));
        return st;
    }

    alloc->memory = slab->memory;
    alloc->offset = off;
    alloc->size = span;
    alloc->mapped = slab->mapped ? ((uint8_t*)slab->mapped + off) : NULL;
    alloc->slab = slab;
    alloc->is_dedicated = 0u;
    s6k_vk_ledger_add(ctx, bucket, alloc->logical_bytes);
    *out_alloc = alloc;
    return S6K_OK;
}

void s6k_vk_free_memory(s6k_vk_context* ctx, s6k_vk_allocation* alloc) {
    if (!ctx || !alloc) return;
    s6k_vk_ledger_sub(ctx, alloc->bucket, alloc->logical_bytes);
    if (alloc->is_dedicated || !alloc->slab) {
        if (alloc->mapped && ctx->fn.UnmapMemory) {
            ctx->fn.UnmapMemory(ctx->device, alloc->memory);
        }
        ctx->fn.FreeMemory(ctx->device, alloc->memory, NULL);
        if (ctx->gpu_alloc.active_handles > 0u) ctx->gpu_alloc.active_handles--;
    } else {
        s6k_vk_slab_free_range(ctx, alloc->slab, alloc->offset, alloc->size);
    }
    s6k_vk_host_free(&ctx->host_alloc, alloc, sizeof(s6k_vk_allocation));
}

/* =========================================================================
 * Format Geometry & Buffer/Image Allocation Wrappers
 * ========================================================================= */
uint8_t s6k_vk_format_is_compressed(VkFormat fmt) {
    switch (fmt) {
        case VK_FORMAT_BC5_UNORM_BLOCK:
        case VK_FORMAT_BC7_UNORM_BLOCK:
        case VK_FORMAT_BC7_SRGB_BLOCK:
        case VK_FORMAT_ASTC_4x4_UNORM_BLOCK:
        case VK_FORMAT_ASTC_4x4_SRGB_BLOCK:
            return 1u;
        default:
            return 0u;
    }
}

uint32_t s6k_vk_format_block_width(VkFormat fmt) {
    return s6k_vk_format_is_compressed(fmt) ? 4u : 1u;
}

uint32_t s6k_vk_format_bytes_per_block(VkFormat fmt) {
    switch (fmt) {
        case VK_FORMAT_R8G8_UNORM: return 2u;
        case VK_FORMAT_R8G8B8A8_UNORM:
        case VK_FORMAT_R8G8B8A8_SRGB:
        case VK_FORMAT_R16G16_UNORM: return 4u;
        case VK_FORMAT_R16G16B16A16_SFLOAT: return 8u;
        case VK_FORMAT_BC5_UNORM_BLOCK:
        case VK_FORMAT_BC7_UNORM_BLOCK:
        case VK_FORMAT_BC7_SRGB_BLOCK:
        case VK_FORMAT_ASTC_4x4_UNORM_BLOCK:
        case VK_FORMAT_ASTC_4x4_SRGB_BLOCK: return 16u;
        default: return 4u;
    }
}

VkFormat s6k_vk_format_to_srgb(VkFormat fmt) {
    switch (fmt) {
        case VK_FORMAT_R8G8B8A8_UNORM: return VK_FORMAT_R8G8B8A8_SRGB;
        case VK_FORMAT_BC7_UNORM_BLOCK: return VK_FORMAT_BC7_SRGB_BLOCK;
        case VK_FORMAT_ASTC_4x4_UNORM_BLOCK: return VK_FORMAT_ASTC_4x4_SRGB_BLOCK;
        default: return VK_FORMAT_UNDEFINED;
    }
}

uint64_t s6k_vk_compute_texture_bytes(VkFormat fmt, uint32_t w, uint32_t h, uint32_t mips, uint32_t layers) {
    const uint32_t bw = s6k_vk_format_block_width(fmt);
    const uint32_t bpb = s6k_vk_format_bytes_per_block(fmt);
    uint64_t total = 0u;
    for (uint32_t m = 0u; m < mips; ++m) {
        uint32_t mw = (w >> m) > 0u ? (w >> m) : 1u;
        uint32_t mh = (h >> m) > 0u ? (h >> m) : 1u;
        uint64_t bx = (uint64_t)((mw + bw - 1u) / bw);
        uint64_t by = (uint64_t)((mh + bw - 1u) / bw);
        total += bx * by * (uint64_t)bpb;
    }
    return total * (uint64_t)(layers ? layers : 1u);
}

s6k_status s6k_vk_create_buffer_internal(
    s6k_vk_context*     ctx,
    VkDeviceSize        size,
    VkBufferUsageFlags  usage,
    uint8_t             host_visible,
    s6k_vk_vram_bucket  bucket,
    VkBuffer*           out_buf,
    s6k_vk_allocation** out_alloc
) {
    if (!ctx || !out_buf || !out_alloc || size == 0u) return S6K_ERR_INVALID_ARG;
    *out_buf = VK_NULL_HANDLE;
    *out_alloc = NULL;

    VkBufferCreateInfo bci;
    memset(&bci, 0, sizeof(bci));
    bci.sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO;
    bci.size = size;
    bci.usage = usage;
    bci.sharingMode = VK_SHARING_MODE_EXCLUSIVE;

    VkBuffer buf = VK_NULL_HANDLE;
    VkResult vr = ctx->fn.CreateBuffer(ctx->device, &bci, NULL, &buf);
    if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

    VkMemoryRequirements req;
    ctx->fn.GetBufferMemoryRequirements(ctx->device, buf, &req);

    s6k_vk_allocation* alloc = NULL;
    s6k_status st = s6k_vk_alloc_memory(
        ctx, &req,
        host_visible ? S6K_VK_POOL_HOST_BUFFER : S6K_VK_POOL_DEVICE_BUFFER,
        bucket, 0u, (uint64_t)size, &alloc
    );
    if (st != S6K_OK) {
        ctx->fn.DestroyBuffer(ctx->device, buf, NULL);
        return st;
    }

    vr = ctx->fn.BindBufferMemory(ctx->device, buf, alloc->memory, alloc->offset);
    if (vr != VK_SUCCESS) {
        s6k_vk_free_memory(ctx, alloc);
        ctx->fn.DestroyBuffer(ctx->device, buf, NULL);
        return s6k_vk_status_from_result(ctx, vr);
    }

    ctx->gpu_alloc.active_handles++;
    *out_buf = buf;
    *out_alloc = alloc;
    return S6K_OK;
}

void s6k_vk_destroy_buffer_internal(s6k_vk_context* ctx, VkBuffer buf, s6k_vk_allocation* alloc) {
    if (!ctx) return;
    if (buf != VK_NULL_HANDLE) {
        ctx->fn.DestroyBuffer(ctx->device, buf, NULL);
        if (ctx->gpu_alloc.active_handles > 0u) ctx->gpu_alloc.active_handles--;
    }
    if (alloc) {
        s6k_vk_free_memory(ctx, alloc);
    }
}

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
) {
    if (!ctx || !out_image || !out_alloc || width == 0u || height == 0u) return S6K_ERR_INVALID_ARG;
    *out_image = VK_NULL_HANDLE;
    *out_alloc = NULL;

    VkImageCreateInfo ici;
    memset(&ici, 0, sizeof(ici));
    ici.sType = VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO;
    ici.flags = flags;
    ici.imageType = VK_IMAGE_TYPE_2D;
    ici.format = format;
    ici.extent.width = width;
    ici.extent.height = height;
    ici.extent.depth = 1u;
    ici.mipLevels = mip_levels ? mip_levels : 1u;
    ici.arrayLayers = array_layers ? array_layers : 1u;
    ici.samples = VK_SAMPLE_COUNT_1_BIT;
    ici.tiling = VK_IMAGE_TILING_OPTIMAL;
    ici.usage = usage;
    ici.sharingMode = VK_SHARING_MODE_EXCLUSIVE;
    ici.initialLayout = VK_IMAGE_LAYOUT_UNDEFINED;

    VkImage img = VK_NULL_HANDLE;
    VkResult vr = ctx->fn.CreateImage(ctx->device, &ici, NULL, &img);
    if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

    VkMemoryRequirements req;
    ctx->fn.GetImageMemoryRequirements(ctx->device, img, &req);

    uint64_t logical_bytes = s6k_vk_compute_texture_bytes(format, width, height, ici.mipLevels, ici.arrayLayers);
    s6k_vk_allocation* alloc = NULL;
    s6k_status st = s6k_vk_alloc_memory(
        ctx, &req, S6K_VK_POOL_DEVICE_IMAGE, bucket, dedicated, logical_bytes, &alloc
    );
    if (st != S6K_OK) {
        ctx->fn.DestroyImage(ctx->device, img, NULL);
        return st;
    }

    vr = ctx->fn.BindImageMemory(ctx->device, img, alloc->memory, alloc->offset);
    if (vr != VK_SUCCESS) {
        s6k_vk_free_memory(ctx, alloc);
        ctx->fn.DestroyImage(ctx->device, img, NULL);
        return s6k_vk_status_from_result(ctx, vr);
    }

    ctx->gpu_alloc.active_handles++;
    *out_image = img;
    *out_alloc = alloc;
    if (out_logical_bytes) *out_logical_bytes = logical_bytes;
    return S6K_OK;
}

void s6k_vk_destroy_image_internal(s6k_vk_context* ctx, VkImage img, s6k_vk_allocation* alloc) {
    if (!ctx) return;
    if (img != VK_NULL_HANDLE) {
        ctx->fn.DestroyImage(ctx->device, img, NULL);
        if (ctx->gpu_alloc.active_handles > 0u) ctx->gpu_alloc.active_handles--;
    }
    if (alloc) {
        s6k_vk_free_memory(ctx, alloc);
    }
}
