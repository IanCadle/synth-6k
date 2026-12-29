/*
 * Synth-6K v7.0 Vulkan 1.2+ Immutable 29-PSO Pipeline Context & Frame-Scratch Pool
 * (native/src/vk/s6k_vk_context.c)
 *
 * - Builds all 29/29 Vulkan compute PSOs directly from auto-generated s6k_shader_abi.h
 *   and build-time embedded SPIR-V 1.5 bytecode (s6k_embedded_spv.inc), using
 *   abi->spirv_entry ("main") strictly separated from kernel ID.
 * - Creates 2 ordinary VkSamplers (linearWrap, linearClamp) + tight VkDescriptorSetLayouts.
 * - Implements s6k_vk_texture_create/destroy and s6k_vk_frame_scratch lifecycle.
 */

#include "s6k_vk_internal.h"
#include "s6k_embedded_spv.inc"

#include <string.h>

s6k_status s6k_vk_build_pipelines(s6k_vk_context* ctx) {
    VkSamplerCreateInfo sci;
    memset(&sci, 0, sizeof(sci));
    sci.sType = VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO;
    sci.magFilter = VK_FILTER_LINEAR;
    sci.minFilter = VK_FILTER_LINEAR;
    sci.mipmapMode = VK_SAMPLER_MIPMAP_MODE_LINEAR;
    sci.addressModeU = VK_SAMPLER_ADDRESS_MODE_REPEAT;
    sci.addressModeV = VK_SAMPLER_ADDRESS_MODE_REPEAT;
    sci.addressModeW = VK_SAMPLER_ADDRESS_MODE_REPEAT;
    sci.maxAnisotropy = 1.0f;
    sci.minLod = 0.0f;
    sci.maxLod = VK_LOD_CLAMP_NONE;

    VkResult vr = ctx->fn.CreateSampler(ctx->device, &sci, NULL, &ctx->sampler_wrap);
    if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

    sci.addressModeU = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    sci.addressModeV = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    sci.addressModeW = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
    vr = ctx->fn.CreateSampler(ctx->device, &sci, NULL, &ctx->sampler_clamp);
    if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

    ctx->pso_count = 0u;
    for (uint32_t k = 0u; k < S6K_PHASE1_KERNEL_COUNT; ++k) {
        const s6k_kernel_abi_t* abi = &S6K_KERNEL_ABI[k];

        VkDescriptorSetLayoutBinding bindings[16];
        if (abi->vk_binding_count > 16u) return S6K_ERR_API_FAILURE;
        for (uint32_t b = 0u; b < abi->vk_binding_count; ++b) {
            memset(&bindings[b], 0, sizeof(bindings[b]));
            bindings[b].binding = abi->vk_bindings[b].binding;
            bindings[b].descriptorType = (VkDescriptorType)abi->vk_bindings[b].descriptor_type;
            bindings[b].descriptorCount = 1u;
            bindings[b].stageFlags = (VkShaderStageFlags)abi->vk_bindings[b].stage_flags;
            bindings[b].pImmutableSamplers = NULL;
        }

        VkDescriptorSetLayoutCreateInfo dsl_ci;
        memset(&dsl_ci, 0, sizeof(dsl_ci));
        dsl_ci.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO;
        dsl_ci.bindingCount = abi->vk_binding_count;
        dsl_ci.pBindings = bindings;
        vr = ctx->fn.CreateDescriptorSetLayout(ctx->device, &dsl_ci, NULL, &ctx->ds_layouts[k]);
        if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

        VkPipelineLayoutCreateInfo pl_ci;
        memset(&pl_ci, 0, sizeof(pl_ci));
        pl_ci.sType = VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO;
        pl_ci.setLayoutCount = 1u;
        pl_ci.pSetLayouts = &ctx->ds_layouts[k];
        vr = ctx->fn.CreatePipelineLayout(ctx->device, &pl_ci, NULL, &ctx->pipe_layouts[k]);
        if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

        VkShaderModuleCreateInfo sm_ci;
        memset(&sm_ci, 0, sizeof(sm_ci));
        sm_ci.sType = VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO;
        sm_ci.codeSize = S6K_EMBEDDED_SPV_BYTES[k];
        sm_ci.pCode = S6K_EMBEDDED_SPV_WORDS[k];

        VkShaderModule sm = VK_NULL_HANDLE;
        vr = ctx->fn.CreateShaderModule(ctx->device, &sm_ci, NULL, &sm);
        if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

        VkComputePipelineCreateInfo cp_ci;
        memset(&cp_ci, 0, sizeof(cp_ci));
        cp_ci.sType = VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO;
        cp_ci.stage.sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
        cp_ci.stage.stage = VK_SHADER_STAGE_COMPUTE_BIT;
        cp_ci.stage.module = sm;
        cp_ci.stage.pName = abi->spirv_entry; /* Strictly "main" from SPIR-V reflection! */
        cp_ci.layout = ctx->pipe_layouts[k];

        vr = ctx->fn.CreateComputePipelines(ctx->device, VK_NULL_HANDLE, 1u, &cp_ci, NULL, &ctx->pipelines[k]);
        ctx->fn.DestroyShaderModule(ctx->device, sm, NULL);
        if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);

        ctx->pso_count++;
    }

    return S6K_OK;
}

void s6k_vk_destroy_pipelines(s6k_vk_context* ctx) {
    if (!ctx || ctx->device == VK_NULL_HANDLE) return;
    for (uint32_t k = 0u; k < S6K_PHASE1_KERNEL_COUNT; ++k) {
        if (ctx->pipelines[k] != VK_NULL_HANDLE && ctx->fn.DestroyPipeline) {
            ctx->fn.DestroyPipeline(ctx->device, ctx->pipelines[k], NULL);
            ctx->pipelines[k] = VK_NULL_HANDLE;
        }
        if (ctx->pipe_layouts[k] != VK_NULL_HANDLE && ctx->fn.DestroyPipelineLayout) {
            ctx->fn.DestroyPipelineLayout(ctx->device, ctx->pipe_layouts[k], NULL);
            ctx->pipe_layouts[k] = VK_NULL_HANDLE;
        }
        if (ctx->ds_layouts[k] != VK_NULL_HANDLE && ctx->fn.DestroyDescriptorSetLayout) {
            ctx->fn.DestroyDescriptorSetLayout(ctx->device, ctx->ds_layouts[k], NULL);
            ctx->ds_layouts[k] = VK_NULL_HANDLE;
        }
    }
    if (ctx->sampler_wrap != VK_NULL_HANDLE && ctx->fn.DestroySampler) {
        ctx->fn.DestroySampler(ctx->device, ctx->sampler_wrap, NULL);
        ctx->sampler_wrap = VK_NULL_HANDLE;
    }
    if (ctx->sampler_clamp != VK_NULL_HANDLE && ctx->fn.DestroySampler) {
        ctx->fn.DestroySampler(ctx->device, ctx->sampler_clamp, NULL);
        ctx->sampler_clamp = VK_NULL_HANDLE;
    }
    ctx->pso_count = 0u;
}

/* =========================================================================
 * Owned Resident Texture Creation & Destruction (with Optional sRGB View)
 * ========================================================================= */
S6K_API s6k_status s6k_vk_texture_create(
    s6k_vk_context*   ctx,
    VkFormat          format,
    uint32_t          width,
    uint32_t          height,
    uint32_t          mip_levels,
    uint32_t          array_layers,
    VkImageUsageFlags usage,
    uint8_t           create_srgb_sampled_view,
    s6k_vk_texture*   out_tex
) {
    if (!ctx || !out_tex || width == 0u || height == 0u) return S6K_ERR_INVALID_ARG;
    memset(out_tex, 0, sizeof(*out_tex));
    if (mip_levels == 0u) mip_levels = 1u;
    if (array_layers == 0u) array_layers = 1u;

    VkFormat srgb_fmt = create_srgb_sampled_view ? s6k_vk_format_to_srgb(format) : VK_FORMAT_UNDEFINED;
    VkImageCreateFlags flags = (srgb_fmt != VK_FORMAT_UNDEFINED) ? VK_IMAGE_CREATE_MUTABLE_FORMAT_BIT : 0u;

    VkImage img = VK_NULL_HANDLE;
    s6k_vk_allocation* alloc = NULL;
    uint64_t bytes = 0u;
    s6k_status st = s6k_vk_create_image_internal(
        ctx, format, width, height, mip_levels, array_layers,
        usage, flags, S6K_VK_BUCKET_RESIDENT, 1u /* dedicated */,
        &img, &alloc, &bytes
    );
    if (st != S6K_OK) return st;

    VkImageViewCreateInfo ivci;
    memset(&ivci, 0, sizeof(ivci));
    ivci.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO;
    ivci.image = img;
    ivci.viewType = (array_layers > 1u) ? VK_IMAGE_VIEW_TYPE_2D_ARRAY : VK_IMAGE_VIEW_TYPE_2D;
    ivci.format = format;
    ivci.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    ivci.subresourceRange.baseMipLevel = 0u;
    ivci.subresourceRange.levelCount = mip_levels;
    ivci.subresourceRange.baseArrayLayer = 0u;
    ivci.subresourceRange.layerCount = array_layers;

    VkImageView view = VK_NULL_HANDLE;
    VkResult vr = ctx->fn.CreateImageView(ctx->device, &ivci, NULL, &view);
    if (vr != VK_SUCCESS) {
        s6k_vk_destroy_image_internal(ctx, img, alloc);
        return s6k_vk_status_from_result(ctx, vr);
    }

    VkImageView srgb_view = VK_NULL_HANDLE;
    if (srgb_fmt != VK_FORMAT_UNDEFINED) {
        /* Rev-3 Contract: Chain VkImageViewUsageCreateInfo { SAMPLED_BIT } so sRGB view never claims STORAGE_BIT! */
        VkImageViewUsageCreateInfo ivu;
        memset(&ivu, 0, sizeof(ivu));
        ivu.sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_USAGE_CREATE_INFO;
        ivu.usage = VK_IMAGE_USAGE_SAMPLED_BIT;
        ivci.pNext = &ivu;
        ivci.format = srgb_fmt;
        vr = ctx->fn.CreateImageView(ctx->device, &ivci, NULL, &srgb_view);
        if (vr != VK_SUCCESS) {
            ctx->fn.DestroyImageView(ctx->device, view, NULL);
            s6k_vk_destroy_image_internal(ctx, img, alloc);
            return s6k_vk_status_from_result(ctx, vr);
        }
    }

    out_tex->image = img;
    out_tex->view = view;
    out_tex->srgb_view = srgb_view;
    out_tex->format = format;
    out_tex->width = width;
    out_tex->height = height;
    out_tex->mip_levels = mip_levels;
    out_tex->array_layers = array_layers;
    out_tex->bytes = bytes;
    out_tex->_internal_alloc = alloc;
    return S6K_OK;
}

S6K_API void s6k_vk_texture_destroy(s6k_vk_context* ctx, s6k_vk_texture* tex) {
    if (!ctx || !tex) return;
    if (tex->srgb_view != VK_NULL_HANDLE) {
        ctx->fn.DestroyImageView(ctx->device, tex->srgb_view, NULL);
    }
    if (tex->view != VK_NULL_HANDLE) {
        ctx->fn.DestroyImageView(ctx->device, tex->view, NULL);
    }
    if (tex->image != VK_NULL_HANDLE || tex->_internal_alloc != NULL) {
        s6k_vk_destroy_image_internal(ctx, tex->image, (s6k_vk_allocation*)tex->_internal_alloc);
    }
    memset(tex, 0, sizeof(*tex));
}

S6K_API void s6k_vk_bake_result_destroy(s6k_vk_context* ctx, s6k_vk_bake_result* res) {
    if (!ctx || !res) return;
    for (uint32_t i = 0u; i < S6K_PLAN_GLTF_MAX_OUTS; ++i) {
        s6k_vk_texture_destroy(ctx, &res->tex[i]);
    }
    s6k_vk_texture_destroy(ctx, &res->meso_tex);
    memset(res, 0, sizeof(*res));
}

/* =========================================================================
 * Frame-Scratch Lifecycle (Resettable Descriptor Pool + Upload Ring + Caches)
 * ========================================================================= */
static void s6k_vk_destroy_scratch_image(s6k_vk_context* ctx, s6k_vk_scratch_image* si) {
    if (!si) return;
    if (si->mip_views) {
        for (uint32_t m = 0u; m < si->mip_levels; ++m) {
            if (si->mip_views[m] != VK_NULL_HANDLE) {
                ctx->fn.DestroyImageView(ctx->device, si->mip_views[m], NULL);
            }
        }
        s6k_vk_host_free(&ctx->host_alloc, si->mip_views, si->mip_levels * sizeof(VkImageView));
    }
    if (si->subresource_layouts) {
        s6k_vk_host_free(&ctx->host_alloc, si->subresource_layouts, (size_t)si->mip_levels * si->array_layers * sizeof(VkImageLayout));
    }
    if (si->full_view != VK_NULL_HANDLE) {
        ctx->fn.DestroyImageView(ctx->device, si->full_view, NULL);
    }
    s6k_vk_destroy_image_internal(ctx, si->image, si->alloc);
    memset(si, 0, sizeof(*si));
}

static void s6k_vk_destroy_scratch_buffer(s6k_vk_context* ctx, s6k_vk_scratch_buffer* sb) {
    if (!sb) return;
    s6k_vk_destroy_buffer_internal(ctx, sb->buffer, sb->alloc);
    memset(sb, 0, sizeof(*sb));
}

S6K_API s6k_status s6k_vk_frame_scratch_create(
    s6k_vk_context*        ctx,
    uint32_t               max_descriptor_sets,
    s6k_vk_frame_scratch** out_scratch
) {
    if (!ctx || !out_scratch) return S6K_ERR_INVALID_ARG;
    *out_scratch = NULL;
    if (max_descriptor_sets == 0u) max_descriptor_sets = 4096u;

    s6k_vk_frame_scratch* sc = (s6k_vk_frame_scratch*)s6k_vk_host_alloc(&ctx->host_alloc, sizeof(s6k_vk_frame_scratch), 16u);
    if (!sc) return S6K_ERR_OUT_OF_HOST_MEMORY;
    sc->ctx = ctx;
    sc->max_descriptor_sets = max_descriptor_sets;

    VkDescriptorPoolSize sizes[5];
    sizes[0].type = VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER;
    sizes[0].descriptorCount = max_descriptor_sets;
    sizes[1].type = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER;
    sizes[1].descriptorCount = max_descriptor_sets * 4u;
    sizes[2].type = VK_DESCRIPTOR_TYPE_SAMPLED_IMAGE;
    sizes[2].descriptorCount = max_descriptor_sets * 6u;
    sizes[3].type = VK_DESCRIPTOR_TYPE_STORAGE_IMAGE;
    sizes[3].descriptorCount = max_descriptor_sets * 5u;
    sizes[4].type = VK_DESCRIPTOR_TYPE_SAMPLER;
    sizes[4].descriptorCount = max_descriptor_sets;

    VkDescriptorPoolCreateInfo dpci;
    memset(&dpci, 0, sizeof(dpci));
    dpci.sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO;
    dpci.flags = VK_DESCRIPTOR_POOL_CREATE_FREE_DESCRIPTOR_SET_BIT;
    dpci.maxSets = max_descriptor_sets;
    dpci.poolSizeCount = 5u;
    dpci.pPoolSizes = sizes;

    VkResult vr = ctx->fn.CreateDescriptorPool(ctx->device, &dpci, NULL, &sc->desc_pool);
    if (vr != VK_SUCCESS) {
        s6k_vk_host_free(&ctx->host_alloc, sc, sizeof(s6k_vk_frame_scratch));
        return s6k_vk_status_from_result(ctx, vr);
    }

    *out_scratch = sc;
    return S6K_OK;
}

S6K_API s6k_status s6k_vk_frame_scratch_reset(s6k_vk_frame_scratch* scratch) {
    if (!scratch || !scratch->ctx) return S6K_ERR_INVALID_ARG;
    s6k_vk_context* ctx = scratch->ctx;
    /* Free any submitted async command buffers tracked on this scratch (G07) */
    for (uint32_t i = 0u; i < scratch->submitted_cmd_count; ++i) {
        s6k_vk_submitted_cmd sc = scratch->submitted_cmds[i];
        if (sc.cmd_pool != VK_NULL_HANDLE && sc.cmd != VK_NULL_HANDLE && ctx->fn.FreeCommandBuffers) {
            ctx->fn.FreeCommandBuffers(ctx->device, sc.cmd_pool, 1u, &sc.cmd);
        }
    }
    scratch->submitted_cmd_count = 0u;

    VkResult vr = ctx->fn.ResetDescriptorPool(ctx->device, scratch->desc_pool, 0u);
    if (vr != VK_SUCCESS) return s6k_vk_status_from_result(ctx, vr);
    scratch->used_descriptor_sets = 0u;
    scratch->active_upload_chunk = 0u;
    for (uint32_t i = 0u; i < scratch->upload_chunk_count; ++i) {
        scratch->upload_chunks[i].cursor = 0u;
    }
    for (uint32_t i = 0u; i < scratch->temp_view_count; ++i) {
        if (scratch->temp_views[i] != VK_NULL_HANDLE) {
            ctx->fn.DestroyImageView(ctx->device, scratch->temp_views[i], NULL);
        }
    }
    scratch->temp_view_count = 0u;
    for (uint32_t i = 0u; i < scratch->image_count; ++i) {
        scratch->images[i].in_use = 0u;
        if (scratch->images[i].subresource_layouts) {
            uint32_t total_sub = scratch->images[i].mip_levels * scratch->images[i].array_layers;
            for (uint32_t s = 0u; s < total_sub; ++s) {
                scratch->images[i].subresource_layouts[s] = VK_IMAGE_LAYOUT_UNDEFINED;
            }
        }
    }
    for (uint32_t i = 0u; i < scratch->buffer_count; ++i) {
        scratch->buffers[i].in_use = 0u;
    }
    /* G09: If prior recording was never confirmed submitted, re-init dummies on next recording! */
    if (!scratch->dummies_confirmed) {
        scratch->dummies_initialized = 0u;
    }
    return S6K_OK;
}

S6K_API void s6k_vk_frame_scratch_release_scratch(s6k_vk_frame_scratch* scratch) {
    if (!scratch || !scratch->ctx) return;
    s6k_vk_context* ctx = scratch->ctx;
    for (uint32_t i = 0u; i < scratch->image_count; ++i) {
        s6k_vk_destroy_scratch_image(ctx, &scratch->images[i]);
    }
    if (scratch->images) {
        s6k_vk_host_free(&ctx->host_alloc, scratch->images, scratch->image_cap * sizeof(s6k_vk_scratch_image));
        scratch->images = NULL;
    }
    scratch->image_count = 0u;
    scratch->image_cap = 0u;

    for (uint32_t i = 0u; i < scratch->buffer_count; ++i) {
        s6k_vk_destroy_scratch_buffer(ctx, &scratch->buffers[i]);
    }
    if (scratch->buffers) {
        s6k_vk_host_free(&ctx->host_alloc, scratch->buffers, scratch->buffer_cap * sizeof(s6k_vk_scratch_buffer));
        scratch->buffers = NULL;
    }
    scratch->buffer_count = 0u;
    scratch->buffer_cap = 0u;

    if (scratch->dummy_srv_tex2d) {
        s6k_vk_destroy_scratch_image(ctx, scratch->dummy_srv_tex2d);
        s6k_vk_host_free(&ctx->host_alloc, scratch->dummy_srv_tex2d, sizeof(s6k_vk_scratch_image));
        scratch->dummy_srv_tex2d = NULL;
    }
    if (scratch->dummy_uav_tex2d) {
        s6k_vk_destroy_scratch_image(ctx, scratch->dummy_uav_tex2d);
        s6k_vk_host_free(&ctx->host_alloc, scratch->dummy_uav_tex2d, sizeof(s6k_vk_scratch_image));
        scratch->dummy_uav_tex2d = NULL;
    }
    if (scratch->dummy_srv_tex2d_arr) {
        s6k_vk_destroy_scratch_image(ctx, scratch->dummy_srv_tex2d_arr);
        s6k_vk_host_free(&ctx->host_alloc, scratch->dummy_srv_tex2d_arr, sizeof(s6k_vk_scratch_image));
        scratch->dummy_srv_tex2d_arr = NULL;
    }
    if (scratch->dummy_uav_tex2d_arr) {
        s6k_vk_destroy_scratch_image(ctx, scratch->dummy_uav_tex2d_arr);
        s6k_vk_host_free(&ctx->host_alloc, scratch->dummy_uav_tex2d_arr, sizeof(s6k_vk_scratch_image));
        scratch->dummy_uav_tex2d_arr = NULL;
    }
    if (scratch->dummy_buf) {
        s6k_vk_destroy_scratch_buffer(ctx, scratch->dummy_buf);
        s6k_vk_host_free(&ctx->host_alloc, scratch->dummy_buf, sizeof(s6k_vk_scratch_buffer));
        scratch->dummy_buf = NULL;
    }
    scratch->dummies_initialized = 0u;
    scratch->dummies_confirmed = 0u;

    for (uint32_t i = 0u; i < scratch->upload_chunk_count; ++i) {
        s6k_vk_destroy_buffer_internal(ctx, scratch->upload_chunks[i].buffer, scratch->upload_chunks[i].alloc);
    }
    if (scratch->upload_chunks) {
        s6k_vk_host_free(&ctx->host_alloc, scratch->upload_chunks, scratch->upload_chunk_cap * sizeof(s6k_vk_upload_chunk));
        scratch->upload_chunks = NULL;
    }
    scratch->upload_chunk_count = 0u;
    scratch->upload_chunk_cap = 0u;
    scratch->active_upload_chunk = 0u;

    scratch->last_alpha_hist_buf = VK_NULL_HANDLE;
    scratch->last_alpha_scale_buf = VK_NULL_HANDLE;

    for (uint32_t i = 0u; i < scratch->temp_view_count; ++i) {
        if (scratch->temp_views[i] != VK_NULL_HANDLE) {
            ctx->fn.DestroyImageView(ctx->device, scratch->temp_views[i], NULL);
        }
    }
    if (scratch->temp_views) {
        s6k_vk_host_free(&ctx->host_alloc, scratch->temp_views, scratch->temp_view_cap * sizeof(VkImageView));
        scratch->temp_views = NULL;
    }
    scratch->temp_view_count = 0u;
    scratch->temp_view_cap = 0u;
}

S6K_API void s6k_vk_frame_scratch_set_staging_prefill(
    s6k_vk_frame_scratch* scratch,
    uint8_t               enabled,
    uint8_t               fill_byte
) {
    if (!scratch) return;
    scratch->staging_prefill_enabled = enabled ? 1u : 0u;
    scratch->staging_prefill_byte = fill_byte;
}

S6K_API void s6k_vk_frame_scratch_destroy(s6k_vk_frame_scratch* scratch) {
    if (!scratch || !scratch->ctx) return;
    s6k_vk_context* ctx = scratch->ctx;
    for (uint32_t i = 0u; i < scratch->submitted_cmd_count; ++i) {
        s6k_vk_submitted_cmd sc = scratch->submitted_cmds[i];
        if (sc.cmd_pool != VK_NULL_HANDLE && sc.cmd != VK_NULL_HANDLE && ctx->fn.FreeCommandBuffers) {
            ctx->fn.FreeCommandBuffers(ctx->device, sc.cmd_pool, 1u, &sc.cmd);
        }
    }
    if (scratch->submitted_cmds) {
        s6k_vk_host_free(&ctx->host_alloc, scratch->submitted_cmds, scratch->submitted_cmd_cap * sizeof(s6k_vk_submitted_cmd));
        scratch->submitted_cmds = NULL;
    }
    scratch->submitted_cmd_count = 0u;
    scratch->submitted_cmd_cap = 0u;

    s6k_vk_frame_scratch_release_scratch(scratch);
    if (scratch->desc_pool != VK_NULL_HANDLE && ctx->fn.DestroyDescriptorPool) {
        ctx->fn.DestroyDescriptorPool(ctx->device, scratch->desc_pool, NULL);
        scratch->desc_pool = VK_NULL_HANDLE;
    }
    s6k_vk_host_free(&ctx->host_alloc, scratch, sizeof(s6k_vk_frame_scratch));
}
