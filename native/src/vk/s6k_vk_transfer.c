/*
 * Synth-6K v7.0 Vulkan 1.2+ Scratch Pool, Barrier & Sync Transfer Helpers
 * (native/src/vk/s6k_vk_transfer.c)
 *
 * - Growable HOST_VISIBLE | HOST_COHERENT upload arena (with exact preflight sizing).
 * - Cached scratch VkImage / VkBuffer pools + per-scratch 1x1 dummy resources.
 * - Exact Rev-3 VkBufferImageCopy bufferRowLength & logical imageExtent helpers.
 * - Standalone synchronous upload/readback helpers for textures and alphaHist/alphaScale.
 */

#include "s6k_vk_internal.h"

#include <string.h>

static VkDeviceSize s6k_vk_align_up(VkDeviceSize v, VkDeviceSize a) {
    if (a <= 1u) return v;
    return (v + a - 1u) & ~(a - 1u);
}

uint32_t s6k_vk_compute_buffer_row_length(VkFormat fmt, uint32_t logical_w, uint32_t row_pitch_bytes) {
    const uint32_t bw = s6k_vk_format_block_width(fmt);
    const uint32_t bpb = s6k_vk_format_bytes_per_block(fmt);
    const uint32_t blocks_x = (logical_w + bw - 1u) / bw;
    const uint32_t tight_row_bytes = blocks_x * bpb;
    if (row_pitch_bytes == 0u || row_pitch_bytes == tight_row_bytes) {
        return 0u;
    }
    /* Rev-3 locked rule: (pitchBytes / bytesPerBlock) * blockWidth */
    return (row_pitch_bytes / bpb) * bw;
}

void s6k_vk_cmd_image_barrier(
    s6k_vk_context*      ctx,
    VkCommandBuffer      cmd,
    VkImage              image,
    VkImageLayout        old_layout,
    VkImageLayout        new_layout,
    VkAccessFlags        src_access,
    VkAccessFlags        dst_access,
    VkPipelineStageFlags src_stage,
    VkPipelineStageFlags dst_stage,
    uint32_t             base_mip,
    uint32_t             mip_count,
    uint32_t             base_layer,
    uint32_t             layer_count
) {
    VkImageMemoryBarrier b;
    memset(&b, 0, sizeof(b));
    b.sType = VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER;
    b.srcAccessMask = src_access;
    b.dstAccessMask = dst_access;
    b.oldLayout = old_layout;
    b.newLayout = new_layout;
    b.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    b.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    b.image = image;
    b.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    b.subresourceRange.baseMipLevel = base_mip;
    b.subresourceRange.levelCount = mip_count;
    b.subresourceRange.baseArrayLayer = base_layer;
    b.subresourceRange.layerCount = layer_count;

    ctx->fn.CmdPipelineBarrier(
        cmd,
        src_stage ? src_stage : VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT,
        dst_stage ? dst_stage : VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT,
        0u,
        0u, NULL,
        0u, NULL,
        1u, &b
    );
}

void s6k_vk_cmd_buffer_barrier(
    s6k_vk_context*      ctx,
    VkCommandBuffer      cmd,
    VkBuffer             buffer,
    VkDeviceSize         offset,
    VkDeviceSize         size,
    VkAccessFlags        src_access,
    VkAccessFlags        dst_access,
    VkPipelineStageFlags src_stage,
    VkPipelineStageFlags dst_stage
) {
    VkBufferMemoryBarrier b;
    memset(&b, 0, sizeof(b));
    b.sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER;
    b.srcAccessMask = src_access;
    b.dstAccessMask = dst_access;
    b.srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    b.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    b.buffer = buffer;
    b.offset = offset;
    b.size = size;

    ctx->fn.CmdPipelineBarrier(
        cmd,
        src_stage ? src_stage : VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT,
        dst_stage ? dst_stage : VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT,
        0u,
        0u, NULL,
        1u, &b,
        0u, NULL
    );
}

/* =========================================================================
 * Growable Multi-Chunk HOST_VISIBLE | HOST_COHERENT Linear Upload Arena
 * (Appends new chunks on overflow so prior recorded VkBuffer refs stay 100% valid!)
 * ========================================================================= */
static s6k_status s6k_vk_scratch_add_upload_chunk(s6k_vk_frame_scratch* sc, VkDeviceSize min_bytes) {
    VkDeviceSize cap = (VkDeviceSize)(8u * 1024u * 1024u);
    if (min_bytes > cap) cap = s6k_vk_align_up(min_bytes, 4096u);

    if (sc->upload_chunk_count == sc->upload_chunk_cap) {
        uint32_t new_cap = sc->upload_chunk_cap ? (sc->upload_chunk_cap * 2u) : 4u;
        s6k_vk_upload_chunk* arr = (s6k_vk_upload_chunk*)s6k_vk_host_alloc(
            &sc->ctx->host_alloc, new_cap * sizeof(s6k_vk_upload_chunk), 8u
        );
        if (!arr) return S6K_ERR_OUT_OF_HOST_MEMORY;
        if (sc->upload_chunks) {
            memcpy(arr, sc->upload_chunks, sc->upload_chunk_count * sizeof(s6k_vk_upload_chunk));
            s6k_vk_host_free(&sc->ctx->host_alloc, sc->upload_chunks, sc->upload_chunk_cap * sizeof(s6k_vk_upload_chunk));
        }
        sc->upload_chunks = arr;
        sc->upload_chunk_cap = new_cap;
    }

    VkBuffer buf = VK_NULL_HANDLE;
    s6k_vk_allocation* alloc = NULL;
    VkBufferUsageFlags usage =
        VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT |
        VK_BUFFER_USAGE_STORAGE_BUFFER_BIT |
        VK_BUFFER_USAGE_TRANSFER_SRC_BIT;
    s6k_status st = s6k_vk_create_buffer_internal(
        sc->ctx, cap, usage, 1u /* host_visible */, S6K_VK_BUCKET_SCRATCH, &buf, &alloc
    );
    if (st != S6K_OK) return st;

    s6k_vk_upload_chunk* ch = &sc->upload_chunks[sc->upload_chunk_count];
    ch->buffer = buf;
    ch->alloc = alloc;
    ch->capacity = cap;
    ch->cursor = 0u;
    sc->active_upload_chunk = sc->upload_chunk_count;
    sc->upload_chunk_count++;
    return S6K_OK;
}

s6k_status s6k_vk_scratch_reserve_upload_space(s6k_vk_frame_scratch* sc, VkDeviceSize bytes_needed) {
    if (!sc || !sc->ctx) return S6K_ERR_INVALID_ARG;
    if (bytes_needed == 0u) return S6K_OK;
    if (sc->upload_chunk_count > 0u) {
        s6k_vk_upload_chunk* cur = &sc->upload_chunks[sc->active_upload_chunk];
        VkDeviceSize aligned = s6k_vk_align_up(cur->cursor, 512u);
        if (aligned + bytes_needed <= cur->capacity) return S6K_OK;
        /* Check if a later already-allocated chunk has room */
        for (uint32_t i = sc->active_upload_chunk + 1u; i < sc->upload_chunk_count; ++i) {
            if (bytes_needed <= sc->upload_chunks[i].capacity) {
                sc->active_upload_chunk = i;
                sc->upload_chunks[i].cursor = 0u;
                return S6K_OK;
            }
        }
    }
    return s6k_vk_scratch_add_upload_chunk(sc, bytes_needed + 4096u);
}

s6k_status s6k_vk_scratch_alloc_upload(
    s6k_vk_frame_scratch* sc,
    VkDeviceSize          size,
    VkDeviceSize          align,
    VkBuffer*             out_buffer,
    VkDeviceSize*         out_offset,
    void**                out_ptr
) {
    if (!sc || !out_buffer || !out_offset || !out_ptr) return S6K_ERR_INVALID_ARG;
    if (align < 256u) align = 256u;
    VkDeviceSize req = size ? size : 16u;
    if (sc->upload_chunk_count == 0u) {
        s6k_status st = s6k_vk_scratch_add_upload_chunk(sc, req + align);
        if (st != S6K_OK) return st;
    }
    s6k_vk_upload_chunk* cur = &sc->upload_chunks[sc->active_upload_chunk];
    VkDeviceSize off = s6k_vk_align_up(cur->cursor, align);
    if (off + req > cur->capacity) {
        s6k_status st = s6k_vk_scratch_reserve_upload_space(sc, req + align);
        if (st != S6K_OK) return st;
        cur = &sc->upload_chunks[sc->active_upload_chunk];
        off = s6k_vk_align_up(cur->cursor, align);
    }
    cur->cursor = off + req;
    *out_buffer = cur->buffer;
    *out_offset = off;
    *out_ptr = (uint8_t*)cur->alloc->mapped + off;
    return S6K_OK;
}

/* =========================================================================
 * Cached Scratch Image & Buffer Acquisition (with Subresource Layout Tracking)
 * ========================================================================= */
static s6k_status s6k_vk_create_scratch_image_obj(
    s6k_vk_context*       ctx,
    VkFormat              format,
    uint32_t              width,
    uint32_t              height,
    uint32_t              mip_levels,
    uint32_t              array_layers,
    VkImageUsageFlags     usage,
    s6k_vk_scratch_image* dst
) {
    memset(dst, 0, sizeof(*dst));
    if (mip_levels == 0u) mip_levels = 1u;
    if (array_layers == 0u) array_layers = 1u;

    s6k_status st = s6k_vk_create_image_internal(
        ctx, format, width, height, mip_levels, array_layers,
        usage, 0u, S6K_VK_BUCKET_SCRATCH, 0u /* suballocated */,
        &dst->image, &dst->alloc, NULL
    );
    if (st != S6K_OK) return st;

    VkImageViewCreateInfo ivci;
    memset(&ivci, 0, sizeof(ivci));
    ivci.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO;
    ivci.image = dst->image;
    ivci.viewType = (array_layers > 1u) ? VK_IMAGE_VIEW_TYPE_2D_ARRAY : VK_IMAGE_VIEW_TYPE_2D;
    ivci.format = format;
    ivci.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    ivci.subresourceRange.baseMipLevel = 0u;
    ivci.subresourceRange.levelCount = mip_levels;
    ivci.subresourceRange.baseArrayLayer = 0u;
    ivci.subresourceRange.layerCount = array_layers;

    VkResult vr = ctx->fn.CreateImageView(ctx->device, &ivci, NULL, &dst->full_view);
    if (vr != VK_SUCCESS) {
        s6k_vk_destroy_image_internal(ctx, dst->image, dst->alloc);
        memset(dst, 0, sizeof(*dst));
        return s6k_vk_status_from_result(ctx, vr);
    }

    dst->mip_views = (VkImageView*)s6k_vk_host_alloc(&ctx->host_alloc, mip_levels * sizeof(VkImageView), 8u);
    dst->subresource_layouts = (VkImageLayout*)s6k_vk_host_alloc(
        &ctx->host_alloc, (size_t)mip_levels * array_layers * sizeof(VkImageLayout), 8u
    );
    if (!dst->mip_views || !dst->subresource_layouts) {
        if (dst->mip_views) s6k_vk_host_free(&ctx->host_alloc, dst->mip_views, mip_levels * sizeof(VkImageView));
        if (dst->subresource_layouts) s6k_vk_host_free(&ctx->host_alloc, dst->subresource_layouts, (size_t)mip_levels * array_layers * sizeof(VkImageLayout));
        ctx->fn.DestroyImageView(ctx->device, dst->full_view, NULL);
        s6k_vk_destroy_image_internal(ctx, dst->image, dst->alloc);
        memset(dst, 0, sizeof(*dst));
        return S6K_ERR_OUT_OF_HOST_MEMORY;
    }

    for (uint32_t m = 0u; m < mip_levels; ++m) {
        VkImageViewCreateInfo mci = ivci;
        mci.subresourceRange.baseMipLevel = m;
        mci.subresourceRange.levelCount = 1u;
        vr = ctx->fn.CreateImageView(ctx->device, &mci, NULL, &dst->mip_views[m]);
        if (vr != VK_SUCCESS) {
            for (uint32_t k = 0u; k < m; ++k) ctx->fn.DestroyImageView(ctx->device, dst->mip_views[k], NULL);
            s6k_vk_host_free(&ctx->host_alloc, dst->mip_views, mip_levels * sizeof(VkImageView));
            s6k_vk_host_free(&ctx->host_alloc, dst->subresource_layouts, (size_t)mip_levels * array_layers * sizeof(VkImageLayout));
            ctx->fn.DestroyImageView(ctx->device, dst->full_view, NULL);
            s6k_vk_destroy_image_internal(ctx, dst->image, dst->alloc);
            memset(dst, 0, sizeof(*dst));
            return s6k_vk_status_from_result(ctx, vr);
        }
    }
    for (uint32_t i = 0u; i < mip_levels * array_layers; ++i) {
        dst->subresource_layouts[i] = VK_IMAGE_LAYOUT_UNDEFINED;
    }

    dst->width = width;
    dst->height = height;
    dst->mip_levels = mip_levels;
    dst->array_layers = array_layers;
    dst->format = format;
    dst->usage = usage;
    return S6K_OK;
}

s6k_status s6k_vk_scratch_acquire_image(
    s6k_vk_frame_scratch*  sc,
    VkFormat               format,
    uint32_t               width,
    uint32_t               height,
    uint32_t               mip_levels,
    uint32_t               array_layers,
    VkImageUsageFlags      usage,
    s6k_vk_scratch_image** out_img
) {
    if (!sc || !out_img) return S6K_ERR_INVALID_ARG;
    *out_img = NULL;
    if (mip_levels == 0u) mip_levels = 1u;
    if (array_layers == 0u) array_layers = 1u;

    for (uint32_t i = 0u; i < sc->image_count; ++i) {
        s6k_vk_scratch_image* si = &sc->images[i];
        if (!si->in_use && si->format == format && si->width == width && si->height == height
            && si->mip_levels == mip_levels && si->array_layers == array_layers
            && (si->usage & usage) == usage) {
            si->in_use = 1u;
            *out_img = si;
            return S6K_OK;
        }
    }

    if (sc->image_count == sc->image_cap) {
        uint32_t new_cap = sc->image_cap ? (sc->image_cap * 2u) : 16u;
        s6k_vk_scratch_image* arr = (s6k_vk_scratch_image*)s6k_vk_host_alloc(
            &sc->ctx->host_alloc, new_cap * sizeof(s6k_vk_scratch_image), 8u
        );
        if (!arr) return S6K_ERR_OUT_OF_HOST_MEMORY;
        if (sc->images) {
            memcpy(arr, sc->images, sc->image_count * sizeof(s6k_vk_scratch_image));
            s6k_vk_host_free(&sc->ctx->host_alloc, sc->images, sc->image_cap * sizeof(s6k_vk_scratch_image));
        }
        sc->images = arr;
        sc->image_cap = new_cap;
    }

    s6k_vk_scratch_image* slot = &sc->images[sc->image_count];
    s6k_status st = s6k_vk_create_scratch_image_obj(
        sc->ctx, format, width, height, mip_levels, array_layers, usage, slot
    );
    if (st != S6K_OK) return st;
    slot->in_use = 1u;
    sc->image_count++;
    *out_img = slot;
    return S6K_OK;
}

s6k_status s6k_vk_scratch_acquire_buffer(
    s6k_vk_frame_scratch*   sc,
    VkDeviceSize            min_size,
    VkBufferUsageFlags      usage,
    uint8_t                 host_visible,
    s6k_vk_scratch_buffer** out_buf
) {
    if (!sc || !out_buf) return S6K_ERR_INVALID_ARG;
    *out_buf = NULL;
    VkDeviceSize req_sz = s6k_vk_align_up(min_size ? min_size : 256u, 256u);

    for (uint32_t i = 0u; i < sc->buffer_count; ++i) {
        s6k_vk_scratch_buffer* sb = &sc->buffers[i];
        if (!sb->in_use && sb->host_visible == host_visible
            && sb->size >= req_sz && (sb->usage & usage) == usage) {
            sb->in_use = 1u;
            *out_buf = sb;
            return S6K_OK;
        }
    }

    if (sc->buffer_count == sc->buffer_cap) {
        uint32_t new_cap = sc->buffer_cap ? (sc->buffer_cap * 2u) : 16u;
        s6k_vk_scratch_buffer* arr = (s6k_vk_scratch_buffer*)s6k_vk_host_alloc(
            &sc->ctx->host_alloc, new_cap * sizeof(s6k_vk_scratch_buffer), 8u
        );
        if (!arr) return S6K_ERR_OUT_OF_HOST_MEMORY;
        if (sc->buffers) {
            memcpy(arr, sc->buffers, sc->buffer_count * sizeof(s6k_vk_scratch_buffer));
            s6k_vk_host_free(&sc->ctx->host_alloc, sc->buffers, sc->buffer_cap * sizeof(s6k_vk_scratch_buffer));
        }
        sc->buffers = arr;
        sc->buffer_cap = new_cap;
    }

    s6k_vk_scratch_buffer* slot = &sc->buffers[sc->buffer_count];
    memset(slot, 0, sizeof(*slot));
    s6k_status st = s6k_vk_create_buffer_internal(
        sc->ctx, req_sz, usage, host_visible, S6K_VK_BUCKET_SCRATCH, &slot->buffer, &slot->alloc
    );
    if (st != S6K_OK) return st;
    slot->size = req_sz;
    slot->usage = usage;
    slot->host_visible = host_visible;
    slot->in_use = 1u;
    sc->buffer_count++;
    *out_buf = slot;
    return S6K_OK;
}

s6k_status s6k_vk_scratch_ensure_dummies(s6k_vk_frame_scratch* sc) {
    if (!sc || !sc->ctx) return S6K_ERR_INVALID_ARG;
    s6k_vk_context* ctx = sc->ctx;
    const VkImageUsageFlags srv_usage = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    const VkImageUsageFlags uav_usage = VK_IMAGE_USAGE_STORAGE_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;

    if (!sc->dummy_srv_tex2d) {
        s6k_vk_scratch_image* img = (s6k_vk_scratch_image*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_scratch_image), 8u);
        if (!img) return S6K_ERR_OUT_OF_HOST_MEMORY;
        s6k_status st = s6k_vk_create_scratch_image_obj(ctx, VK_FORMAT_R8G8B8A8_UNORM, 1u, 1u, 1u, 1u, srv_usage, img);
        if (st != S6K_OK) {
            s6k_vk_host_free(&ctx->host_alloc, img, sizeof(s6k_vk_scratch_image));
            return st;
        }
        sc->dummy_srv_tex2d = img;
    }
    if (!sc->dummy_uav_tex2d) {
        s6k_vk_scratch_image* img = (s6k_vk_scratch_image*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_scratch_image), 8u);
        if (!img) return S6K_ERR_OUT_OF_HOST_MEMORY;
        s6k_status st = s6k_vk_create_scratch_image_obj(ctx, VK_FORMAT_R8G8B8A8_UNORM, 1u, 1u, 1u, 1u, uav_usage, img);
        if (st != S6K_OK) {
            s6k_vk_host_free(&ctx->host_alloc, img, sizeof(s6k_vk_scratch_image));
            return st;
        }
        sc->dummy_uav_tex2d = img;
    }
    if (!sc->dummy_srv_tex2d_arr) {
        s6k_vk_scratch_image* arr = (s6k_vk_scratch_image*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_scratch_image), 8u);
        if (!arr) return S6K_ERR_OUT_OF_HOST_MEMORY;
        s6k_status st = s6k_vk_create_scratch_image_obj(ctx, VK_FORMAT_R16G16B16A16_SFLOAT, 1u, 1u, 1u, 4u, srv_usage, arr);
        if (st != S6K_OK) {
            s6k_vk_host_free(&ctx->host_alloc, arr, sizeof(s6k_vk_scratch_image));
            return st;
        }
        sc->dummy_srv_tex2d_arr = arr;
    }
    if (!sc->dummy_uav_tex2d_arr) {
        s6k_vk_scratch_image* arr = (s6k_vk_scratch_image*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_scratch_image), 8u);
        if (!arr) return S6K_ERR_OUT_OF_HOST_MEMORY;
        s6k_status st = s6k_vk_create_scratch_image_obj(ctx, VK_FORMAT_R16G16B16A16_SFLOAT, 1u, 1u, 1u, 4u, uav_usage, arr);
        if (st != S6K_OK) {
            s6k_vk_host_free(&ctx->host_alloc, arr, sizeof(s6k_vk_scratch_image));
            return st;
        }
        sc->dummy_uav_tex2d_arr = arr;
    }
    if (!sc->dummy_buf) {
        s6k_vk_scratch_buffer* sb = (s6k_vk_scratch_buffer*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_scratch_buffer), 8u);
        if (!sb) return S6K_ERR_OUT_OF_HOST_MEMORY;
        VkBufferUsageFlags bu = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT | VK_BUFFER_USAGE_TRANSFER_SRC_BIT;
        s6k_status st = s6k_vk_create_buffer_internal(ctx, 256u, bu, 0u, S6K_VK_BUCKET_SCRATCH, &sb->buffer, &sb->alloc);
        if (st != S6K_OK) {
            s6k_vk_host_free(&ctx->host_alloc, sb, sizeof(s6k_vk_scratch_buffer));
            return st;
        }
        sb->size = 256u;
        sb->usage = bu;
        sc->dummy_buf = sb;
    }
    return S6K_OK;
}

void s6k_vk_cmd_init_dummies_if_needed(s6k_vk_frame_scratch* sc, VkCommandBuffer cmd) {
    if (!sc || sc->dummies_initialized) return;
    s6k_vk_context* ctx = sc->ctx;

    /* Zero-fill dummy_buf and initialize disjoint SRV/UAV 1x1 dummy images (compute-only queue safe!) */
    ctx->fn.CmdFillBuffer(cmd, sc->dummy_buf->buffer, 0u, sc->dummy_buf->size, 0u);
    s6k_vk_cmd_buffer_barrier(
        ctx, cmd, sc->dummy_buf->buffer, 0u, sc->dummy_buf->size,
        VK_ACCESS_TRANSFER_WRITE_BIT,
        VK_ACCESS_TRANSFER_READ_BIT | VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT,
        VK_PIPELINE_STAGE_TRANSFER_BIT,
        VK_PIPELINE_STAGE_TRANSFER_BIT | VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT
    );

    s6k_vk_cmd_image_barrier(
        ctx, cmd, sc->dummy_srv_tex2d->image,
        VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
        0u, VK_ACCESS_TRANSFER_WRITE_BIT,
        VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
        0u, 1u, 0u, 1u
    );
    s6k_vk_cmd_image_barrier(
        ctx, cmd, sc->dummy_srv_tex2d_arr->image,
        VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
        0u, VK_ACCESS_TRANSFER_WRITE_BIT,
        VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
        0u, 1u, 0u, 4u
    );

    VkBufferImageCopy r2d;
    memset(&r2d, 0, sizeof(r2d));
    r2d.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    r2d.imageSubresource.mipLevel = 0u;
    r2d.imageSubresource.baseArrayLayer = 0u;
    r2d.imageSubresource.layerCount = 1u;
    r2d.imageExtent.width = 1u;
    r2d.imageExtent.height = 1u;
    r2d.imageExtent.depth = 1u;
    ctx->fn.CmdCopyBufferToImage(cmd, sc->dummy_buf->buffer, sc->dummy_srv_tex2d->image,
                                 VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1u, &r2d);

    VkBufferImageCopy rarr = r2d;
    rarr.imageSubresource.layerCount = 4u;
    ctx->fn.CmdCopyBufferToImage(cmd, sc->dummy_buf->buffer, sc->dummy_srv_tex2d_arr->image,
                                 VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1u, &rarr);

    s6k_vk_cmd_image_barrier(
        ctx, cmd, sc->dummy_srv_tex2d->image,
        VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
        VK_ACCESS_TRANSFER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT,
        VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
        0u, 1u, 0u, 1u
    );
    s6k_vk_cmd_image_barrier(
        ctx, cmd, sc->dummy_srv_tex2d_arr->image,
        VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL,
        VK_ACCESS_TRANSFER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT,
        VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
        0u, 1u, 0u, 4u
    );
    s6k_vk_cmd_image_barrier(
        ctx, cmd, sc->dummy_uav_tex2d->image,
        VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_GENERAL,
        0u, VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT,
        VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
        0u, 1u, 0u, 1u
    );
    s6k_vk_cmd_image_barrier(
        ctx, cmd, sc->dummy_uav_tex2d_arr->image,
        VK_IMAGE_LAYOUT_UNDEFINED, VK_IMAGE_LAYOUT_GENERAL,
        0u, VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT,
        VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT, VK_PIPELINE_STAGE_COMPUTE_SHADER_BIT,
        0u, 1u, 0u, 4u
    );
    sc->dummy_srv_tex2d->subresource_layouts[0] = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
    sc->dummy_uav_tex2d->subresource_layouts[0] = VK_IMAGE_LAYOUT_GENERAL;
    for (uint32_t l = 0u; l < 4u; ++l) {
        sc->dummy_srv_tex2d_arr->subresource_layouts[l] = VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL;
        sc->dummy_uav_tex2d_arr->subresource_layouts[l] = VK_IMAGE_LAYOUT_GENERAL;
    }
    sc->dummies_initialized = 1u;
}

/* =========================================================================
 * Standalone Synchronous One-Shot Command Buffer Helper
 * ========================================================================= */
static s6k_status s6k_vk_begin_oneshot(s6k_vk_context* ctx, VkCommandBuffer* out_cmd) {
    if (!ctx->owns_device || ctx->standalone_queue == VK_NULL_HANDLE || ctx->standalone_cmd_pool == VK_NULL_HANDLE) {
        return S6K_ERR_INVALID_ARG;
    }
    if (s6k_atomic_load_u32(&ctx->device_lost) != 0u) return S6K_ERR_DEVICE_LOST;

    VkCommandBufferAllocateInfo ai;
    memset(&ai, 0, sizeof(ai));
    ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
    ai.commandPool = ctx->standalone_cmd_pool;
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
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);
        return s6k_vk_status_from_result(ctx, vr);
    }
    *out_cmd = cmd;
    return S6K_OK;
}

static s6k_status s6k_vk_end_submit_wait_oneshot(s6k_vk_context* ctx, VkCommandBuffer cmd) {
    VkResult vr = ctx->fn.EndCommandBuffer(cmd);
    if (vr != VK_SUCCESS) {
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);
        return s6k_vk_status_from_result(ctx, vr);
    }

    vr = ctx->fn.ResetFences(ctx->device, 1u, &ctx->standalone_fence);
    if (vr != VK_SUCCESS) {
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);
        return s6k_vk_status_from_result(ctx, vr);
    }

    VkSubmitInfo si;
    memset(&si, 0, sizeof(si));
    si.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
    si.commandBufferCount = 1u;
    si.pCommandBuffers = &cmd;

    vr = ctx->fn.QueueSubmit(ctx->standalone_queue, 1u, &si, ctx->standalone_fence);
    if (vr != VK_SUCCESS) {
        ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);
        return s6k_vk_status_from_result(ctx, vr);
    }

    vr = ctx->fn.WaitForFences(ctx->device, 1u, &ctx->standalone_fence, VK_TRUE, UINT64_MAX);
    ctx->fn.FreeCommandBuffers(ctx->device, ctx->standalone_cmd_pool, 1u, &cmd);
    return s6k_vk_status_from_result(ctx, vr);
}

/* =========================================================================
 * Synchronous Texture Upload & Readback Helpers
 * ========================================================================= */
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
) {
    if (!ctx || image == VK_NULL_HANDLE || !src_bytes || width == 0u || height == 0u) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint32_t mw = (width >> mip_level) > 0u ? (width >> mip_level) : 1u;
    const uint32_t mh = (height >> mip_level) > 0u ? (height >> mip_level) : 1u;
    const uint32_t bw = s6k_vk_format_block_width(format);
    const uint32_t bpb = s6k_vk_format_bytes_per_block(format);
    const size_t expected = (size_t)((mw + bw - 1u) / bw) * (size_t)((mh + bw - 1u) / bw) * (size_t)bpb;
    if (src_size < expected) return S6K_ERR_INVALID_ARG;

    VkBuffer stage = VK_NULL_HANDLE;
    s6k_vk_allocation* alloc = NULL;
    s6k_status st = s6k_vk_create_buffer_internal(
        ctx, (VkDeviceSize)expected, VK_BUFFER_USAGE_TRANSFER_SRC_BIT, 1u, S6K_VK_BUCKET_SCRATCH, &stage, &alloc
    );
    if (st != S6K_OK) return st;
    memcpy(alloc->mapped, src_bytes, expected);

    VkCommandBuffer cmd = VK_NULL_HANDLE;
    st = s6k_vk_begin_oneshot(ctx, &cmd);
    if (st != S6K_OK) {
        s6k_vk_destroy_buffer_internal(ctx, stage, alloc);
        return st;
    }

    VkAccessFlags up_src_access = (initial_layout == VK_IMAGE_LAYOUT_UNDEFINED)
        ? 0u : (VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT);
    VkPipelineStageFlags up_src_stage = (initial_layout == VK_IMAGE_LAYOUT_UNDEFINED)
        ? VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT : VK_PIPELINE_STAGE_ALL_COMMANDS_BIT;
    s6k_vk_cmd_image_barrier(
        ctx, cmd, image,
        initial_layout, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
        up_src_access, VK_ACCESS_TRANSFER_WRITE_BIT,
        up_src_stage, VK_PIPELINE_STAGE_TRANSFER_BIT,
        mip_level, 1u, array_layer, 1u
    );

    VkBufferImageCopy r;
    memset(&r, 0, sizeof(r));
    r.bufferOffset = 0u;
    r.bufferRowLength = 0u;
    r.bufferImageHeight = 0u;
    r.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    r.imageSubresource.mipLevel = mip_level;
    r.imageSubresource.baseArrayLayer = array_layer;
    r.imageSubresource.layerCount = 1u;
    r.imageExtent.width = mw;
    r.imageExtent.height = mh;
    r.imageExtent.depth = 1u;
    ctx->fn.CmdCopyBufferToImage(cmd, stage, image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1u, &r);

    if (final_layout != VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL) {
        s6k_vk_cmd_image_barrier(
            ctx, cmd, image,
            VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, final_layout,
            VK_ACCESS_TRANSFER_WRITE_BIT, VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_TRANSFER_READ_BIT,
            VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT,
            mip_level, 1u, array_layer, 1u
        );
    }

    st = s6k_vk_end_submit_wait_oneshot(ctx, cmd);
    s6k_vk_destroy_buffer_internal(ctx, stage, alloc);
    return st;
}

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
) {
    if (!ctx || image == VK_NULL_HANDLE || !dst_bytes || width == 0u || height == 0u) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint32_t mw = (width >> mip_level) > 0u ? (width >> mip_level) : 1u;
    const uint32_t mh = (height >> mip_level) > 0u ? (height >> mip_level) : 1u;
    const uint32_t bw = s6k_vk_format_block_width(format);
    const uint32_t bpb = s6k_vk_format_bytes_per_block(format);
    const size_t expected = (size_t)((mw + bw - 1u) / bw) * (size_t)((mh + bw - 1u) / bw) * (size_t)bpb;
    if (dst_capacity < expected) return S6K_ERR_INVALID_ARG;

    VkBuffer stage = VK_NULL_HANDLE;
    s6k_vk_allocation* alloc = NULL;
    s6k_status st = s6k_vk_create_buffer_internal(
        ctx, (VkDeviceSize)expected, VK_BUFFER_USAGE_TRANSFER_DST_BIT, 1u, S6K_VK_BUCKET_SCRATCH, &stage, &alloc
    );
    if (st != S6K_OK) return st;

    VkCommandBuffer cmd = VK_NULL_HANDLE;
    st = s6k_vk_begin_oneshot(ctx, &cmd);
    if (st != S6K_OK) {
        s6k_vk_destroy_buffer_internal(ctx, stage, alloc);
        return st;
    }

    if (current_layout != VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL) {
        s6k_vk_cmd_image_barrier(
            ctx, cmd, image,
            current_layout, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL,
            VK_ACCESS_MEMORY_WRITE_BIT | VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_TRANSFER_WRITE_BIT,
            VK_ACCESS_TRANSFER_READ_BIT,
            VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT,
            mip_level, 1u, array_layer, 1u
        );
    }

    VkBufferImageCopy r;
    memset(&r, 0, sizeof(r));
    r.bufferOffset = 0u;
    r.bufferRowLength = 0u;
    r.bufferImageHeight = 0u;
    r.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    r.imageSubresource.mipLevel = mip_level;
    r.imageSubresource.baseArrayLayer = array_layer;
    r.imageSubresource.layerCount = 1u;
    r.imageExtent.width = mw;
    r.imageExtent.height = mh;
    r.imageExtent.depth = 1u;
    ctx->fn.CmdCopyImageToBuffer(cmd, image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, stage, 1u, &r);

    if (restore_layout != VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL && restore_layout != VK_IMAGE_LAYOUT_UNDEFINED) {
        s6k_vk_cmd_image_barrier(
            ctx, cmd, image,
            VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, restore_layout,
            VK_ACCESS_TRANSFER_READ_BIT, VK_ACCESS_SHADER_READ_BIT | VK_ACCESS_SHADER_WRITE_BIT | VK_ACCESS_TRANSFER_READ_BIT,
            VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT,
            mip_level, 1u, array_layer, 1u
        );
    }

    st = s6k_vk_end_submit_wait_oneshot(ctx, cmd);
    if (st == S6K_OK) {
        memcpy(dst_bytes, alloc->mapped, expected);
        if (out_bytes_written) *out_bytes_written = expected;
    }
    s6k_vk_destroy_buffer_internal(ctx, stage, alloc);
    return st;
}

static s6k_status s6k_vk_read_device_buffer_sync(
    s6k_vk_context* ctx,
    VkBuffer        src_buf,
    void*           dst,
    size_t          byte_len
) {
    if (!ctx || src_buf == VK_NULL_HANDLE || !dst || byte_len == 0u) return S6K_ERR_INVALID_ARG;
    VkBuffer stage = VK_NULL_HANDLE;
    s6k_vk_allocation* alloc = NULL;
    s6k_status st = s6k_vk_create_buffer_internal(
        ctx, (VkDeviceSize)byte_len, VK_BUFFER_USAGE_TRANSFER_DST_BIT, 1u, S6K_VK_BUCKET_SCRATCH, &stage, &alloc
    );
    if (st != S6K_OK) return st;

    VkCommandBuffer cmd = VK_NULL_HANDLE;
    st = s6k_vk_begin_oneshot(ctx, &cmd);
    if (st != S6K_OK) {
        s6k_vk_destroy_buffer_internal(ctx, stage, alloc);
        return st;
    }

    VkBufferCopy c;
    c.srcOffset = 0u;
    c.dstOffset = 0u;
    c.size = (VkDeviceSize)byte_len;
    ctx->fn.CmdCopyBuffer(cmd, src_buf, stage, 1u, &c);

    st = s6k_vk_end_submit_wait_oneshot(ctx, cmd);
    if (st == S6K_OK) memcpy(dst, alloc->mapped, byte_len);
    s6k_vk_destroy_buffer_internal(ctx, stage, alloc);
    return st;
}

S6K_API s6k_status s6k_vk_read_last_alpha_hist_sync(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    uint32_t              out_words[258]
) {
    if (!ctx || !scratch || !out_words) return S6K_ERR_INVALID_ARG;
    if (scratch->last_alpha_hist_buf == VK_NULL_HANDLE) return S6K_ERR_API_FAILURE;
    return s6k_vk_read_device_buffer_sync(ctx, scratch->last_alpha_hist_buf, out_words, 258u * sizeof(uint32_t));
}

S6K_API s6k_status s6k_vk_read_last_alpha_scale_sync(
    s6k_vk_context*       ctx,
    s6k_vk_frame_scratch* scratch,
    float                 out_scale[4]
) {
    if (!ctx || !scratch || !out_scale) return S6K_ERR_INVALID_ARG;
    if (scratch->last_alpha_scale_buf == VK_NULL_HANDLE) return S6K_ERR_API_FAILURE;
    return s6k_vk_read_device_buffer_sync(ctx, scratch->last_alpha_scale_buf, out_scale, 4u * sizeof(float));
}
