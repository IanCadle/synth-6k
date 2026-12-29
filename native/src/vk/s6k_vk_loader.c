/*
 * Synth-6K v7.0 Vulkan 1.2+ Dynamic Loader & Standalone Device Setup (native/src/vk/s6k_vk_loader.c)
 * Zero hard link to vulkan-1.lib / libvulkan.so.
 */

#include "s6k_vk_internal.h"

#include <ctype.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
  #include <windows.h>
#else
  #include <dlfcn.h>
#endif

static void* s6k_vk_default_alloc(void* user, size_t size, size_t align) {
    (void)user;
    (void)align;
    return malloc(size ? size : 1u);
}

static void s6k_vk_default_free(void* user, void* ptr, size_t size) {
    (void)user;
    (void)size;
    free(ptr);
}

void s6k_vk_init_host_alloc(const s6k_allocator* src, s6k_allocator* dst) {
    if (src && src->alloc && src->free) {
        *dst = *src;
    } else {
        dst->struct_size = (uint32_t)sizeof(s6k_allocator);
        dst->alloc = s6k_vk_default_alloc;
        dst->free = s6k_vk_default_free;
        dst->user = NULL;
    }
}

void* s6k_vk_host_alloc(const s6k_allocator* a, size_t size, size_t align) {
    if (size == 0) size = 1u;
    void* p = a->alloc(a->user, size, align ? align : 8u);
    if (p) memset(p, 0, size);
    return p;
}

void s6k_vk_host_free(const s6k_allocator* a, void* ptr, size_t size) {
    if (!ptr) return;
    a->free(a->user, ptr, size ? size : 1u);
}

static void s6k_vk_append_fmt(char* buf, size_t cap, size_t* pos, const char* fmt, ...) {
    if (!buf || cap == 0u || !pos || *pos >= cap - 1u) return;
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(buf + *pos, cap - *pos, fmt, ap);
    va_end(ap);
    if (n > 0) {
        size_t avail = cap - 1u - *pos;
        size_t used = ((size_t)n < avail) ? (size_t)n : avail;
        *pos += used;
    }
}

static void s6k_vk_capture_device_fault(s6k_vk_context* ctx) {
    if (!ctx || ctx->last_fault_info[0] != '\0') return;
    size_t pos = 0u;
    s6k_vk_append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), &pos, "VK_ERROR_DEVICE_LOST");
#if defined(VK_EXT_DEVICE_FAULT_EXTENSION_NAME)
    if (ctx->device_fault_enabled && ctx->fn.GetDeviceFaultInfoEXT && ctx->device != VK_NULL_HANDLE) {
        VkDeviceFaultCountsEXT counts;
        memset(&counts, 0, sizeof(counts));
        counts.sType = VK_STRUCTURE_TYPE_DEVICE_FAULT_COUNTS_EXT;
        VkResult r0 = ctx->fn.GetDeviceFaultInfoEXT(ctx->device, &counts, NULL);
        if (r0 == VK_SUCCESS || r0 == VK_INCOMPLETE) {
            VkDeviceFaultAddressInfoEXT addrs[8];
            VkDeviceFaultVendorInfoEXT  vinfos[8];
            memset(addrs, 0, sizeof(addrs));
            memset(vinfos, 0, sizeof(vinfos));
            uint32_t total_addrs = counts.addressInfoCount;
            uint32_t total_vinfo = counts.vendorInfoCount;
            VkDeviceSize vendor_bin_sz = counts.vendorBinarySize;
            counts.addressInfoCount = (total_addrs > 8u) ? 8u : total_addrs;
            counts.vendorInfoCount  = (total_vinfo > 8u) ? 8u : total_vinfo;
            counts.vendorBinarySize = 0u; /* bounded stack-only query on fault path */

            VkDeviceFaultInfoEXT finfo;
            memset(&finfo, 0, sizeof(finfo));
            finfo.sType = VK_STRUCTURE_TYPE_DEVICE_FAULT_INFO_EXT;
            finfo.pAddressInfos = counts.addressInfoCount ? addrs : NULL;
            finfo.pVendorInfos  = counts.vendorInfoCount ? vinfos : NULL;
            VkResult r1 = ctx->fn.GetDeviceFaultInfoEXT(ctx->device, &counts, &finfo);
            if (r1 == VK_SUCCESS || r1 == VK_INCOMPLETE) {
                finfo.description[VK_MAX_DESCRIPTION_SIZE - 1u] = '\0';
                s6k_vk_append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), &pos,
                    " | desc=\"%s\" addrs=%u vendors=%u vendorBin=%lluB",
                    finfo.description[0] ? finfo.description : "(empty)",
                    (unsigned)total_addrs, (unsigned)total_vinfo,
                    (unsigned long long)vendor_bin_sz);
                for (uint32_t i = 0u; i < counts.addressInfoCount; ++i) {
                    s6k_vk_append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), &pos,
                        " addr[%u]={type=%d va=0x%016llX prec=0x%llX}",
                        (unsigned)i, (int)addrs[i].addressType,
                        (unsigned long long)addrs[i].reportedAddress,
                        (unsigned long long)addrs[i].addressPrecision);
                }
                for (uint32_t i = 0u; i < counts.vendorInfoCount; ++i) {
                    vinfos[i].description[VK_MAX_DESCRIPTION_SIZE - 1u] = '\0';
                    s6k_vk_append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), &pos,
                        " vendor[%u]={code=0x%llX data=0x%llX desc=\"%s\"}",
                        (unsigned)i,
                        (unsigned long long)vinfos[i].vendorFaultCode,
                        (unsigned long long)vinfos[i].vendorFaultData,
                        vinfos[i].description);
                }
                return;
            }
        }
    }
#endif
    s6k_vk_append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), &pos,
        " (VK_EXT_device_fault %s)", ctx->device_fault_enabled ? "query failed" : "unavailable");
}

void s6k_vk_mark_result_error(s6k_vk_context* ctx, VkResult vr) {
    if (ctx && vr == VK_ERROR_DEVICE_LOST) {
        s6k_atomic_store_u32(&ctx->device_lost, 1u);
        s6k_vk_capture_device_fault(ctx);
    }
}

s6k_status s6k_vk_status_from_result(s6k_vk_context* ctx, VkResult vr) {
    if (vr == VK_SUCCESS) return S6K_OK;
    if (vr == VK_ERROR_DEVICE_LOST) {
        s6k_vk_mark_result_error(ctx, vr);
        return S6K_ERR_DEVICE_LOST;
    }
    if (vr == VK_ERROR_OUT_OF_HOST_MEMORY) return S6K_ERR_OUT_OF_HOST_MEMORY;
    if (vr == VK_ERROR_OUT_OF_DEVICE_MEMORY) return S6K_ERR_OUT_OF_DEVICE_MEMORY;
    if (vr == VK_ERROR_OUT_OF_POOL_MEMORY) return S6K_ERR_DESCRIPTOR_HEAP_EXHAUSTED;
    return S6K_ERR_API_FAILURE;
}

s6k_status s6k_vk_load_library_and_global(s6k_vk_context* ctx) {
#if defined(_WIN32)
    HMODULE mod = LoadLibraryA("vulkan-1.dll");
    if (!mod) return S6K_ERR_API_FAILURE;
    ctx->vk_module = (void*)mod;
    {
        FARPROC sym = GetProcAddress(mod, "vkGetInstanceProcAddr");
        memcpy(&ctx->fn.GetInstanceProcAddr, &sym, sizeof(ctx->fn.GetInstanceProcAddr));
    }
#elif defined(__APPLE__)
    void* mod = dlopen("libvulkan.1.dylib", RTLD_NOW | RTLD_LOCAL);
    if (!mod) mod = dlopen("libMoltenVK.dylib", RTLD_NOW | RTLD_LOCAL);
    if (!mod) return S6K_ERR_API_FAILURE;
    ctx->vk_module = mod;
    {
        void* sym = dlsym(mod, "vkGetInstanceProcAddr");
        memcpy(&ctx->fn.GetInstanceProcAddr, &sym, sizeof(ctx->fn.GetInstanceProcAddr));
    }
#else
    void* mod = dlopen("libvulkan.so.1", RTLD_NOW | RTLD_LOCAL);
    if (!mod) mod = dlopen("libvulkan.so", RTLD_NOW | RTLD_LOCAL);
    if (!mod) return S6K_ERR_API_FAILURE;
    ctx->vk_module = mod;
    {
        void* sym = dlsym(mod, "vkGetInstanceProcAddr");
        memcpy(&ctx->fn.GetInstanceProcAddr, &sym, sizeof(ctx->fn.GetInstanceProcAddr));
    }
#endif
    if (!ctx->fn.GetInstanceProcAddr) {
        s6k_vk_unload_library(ctx);
        return S6K_ERR_API_FAILURE;
    }

    ctx->fn.EnumerateInstanceVersion =
        (PFN_vkEnumerateInstanceVersion)ctx->fn.GetInstanceProcAddr(VK_NULL_HANDLE, "vkEnumerateInstanceVersion");
    ctx->fn.EnumerateInstanceLayerProperties =
        (PFN_vkEnumerateInstanceLayerProperties)ctx->fn.GetInstanceProcAddr(VK_NULL_HANDLE, "vkEnumerateInstanceLayerProperties");
    ctx->fn.EnumerateInstanceExtensionProperties =
        (PFN_vkEnumerateInstanceExtensionProperties)ctx->fn.GetInstanceProcAddr(VK_NULL_HANDLE, "vkEnumerateInstanceExtensionProperties");
    ctx->fn.CreateInstance =
        (PFN_vkCreateInstance)ctx->fn.GetInstanceProcAddr(VK_NULL_HANDLE, "vkCreateInstance");

    if (!ctx->fn.CreateInstance) {
        s6k_vk_unload_library(ctx);
        return S6K_ERR_API_FAILURE;
    }
    return S6K_OK;
}

void s6k_vk_unload_library(s6k_vk_context* ctx) {
    if (!ctx || !ctx->vk_module) return;
#if defined(_WIN32)
    FreeLibrary((HMODULE)ctx->vk_module);
#else
    dlclose(ctx->vk_module);
#endif
    ctx->vk_module = NULL;
}

#define S6K_LOAD_INST(fn_name)                                                                           \
    do {                                                                                                 \
        ctx->fn.fn_name = (PFN_vk##fn_name)ctx->fn.GetInstanceProcAddr(ctx->instance, "vk" #fn_name);    \
        if (!ctx->fn.fn_name) return S6K_ERR_API_FAILURE;                                                \
    } while (0)

#define S6K_LOAD_DEV(fn_name)                                                                            \
    do {                                                                                                 \
        ctx->fn.fn_name = (PFN_vk##fn_name)ctx->fn.GetDeviceProcAddr(ctx->device, "vk" #fn_name);        \
        if (!ctx->fn.fn_name) return S6K_ERR_API_FAILURE;                                                \
    } while (0)

s6k_status s6k_vk_load_instance_procs(s6k_vk_context* ctx) {
    if (!ctx->fn.GetInstanceProcAddr) return S6K_ERR_INVALID_ARG;
    S6K_LOAD_INST(DestroyInstance);
    S6K_LOAD_INST(EnumeratePhysicalDevices);
    S6K_LOAD_INST(GetPhysicalDeviceProperties);
    S6K_LOAD_INST(GetPhysicalDeviceFeatures);
    S6K_LOAD_INST(GetPhysicalDeviceMemoryProperties);
    S6K_LOAD_INST(GetPhysicalDeviceQueueFamilyProperties);
    S6K_LOAD_INST(GetPhysicalDeviceFormatProperties);
    S6K_LOAD_INST(EnumerateDeviceExtensionProperties);
    S6K_LOAD_INST(CreateDevice);
    ctx->fn.GetPhysicalDeviceFeatures2 =
        (PFN_vkGetPhysicalDeviceFeatures2)ctx->fn.GetInstanceProcAddr(ctx->instance, "vkGetPhysicalDeviceFeatures2");
    if (!ctx->fn.GetDeviceProcAddr) {
        ctx->fn.GetDeviceProcAddr =
            (PFN_vkGetDeviceProcAddr)ctx->fn.GetInstanceProcAddr(ctx->instance, "vkGetDeviceProcAddr");
    }
    if (!ctx->fn.GetDeviceProcAddr) return S6K_ERR_API_FAILURE;

    ctx->fn.CreateDebugUtilsMessengerEXT =
        (PFN_vkCreateDebugUtilsMessengerEXT)ctx->fn.GetInstanceProcAddr(ctx->instance, "vkCreateDebugUtilsMessengerEXT");
    ctx->fn.DestroyDebugUtilsMessengerEXT =
        (PFN_vkDestroyDebugUtilsMessengerEXT)ctx->fn.GetInstanceProcAddr(ctx->instance, "vkDestroyDebugUtilsMessengerEXT");
    return S6K_OK;
}

s6k_status s6k_vk_load_device_procs(s6k_vk_context* ctx) {
    if (!ctx->fn.GetDeviceProcAddr) return S6K_ERR_INVALID_ARG;
    S6K_LOAD_DEV(DestroyDevice);
    S6K_LOAD_DEV(GetDeviceQueue);
    S6K_LOAD_DEV(QueueSubmit);
    S6K_LOAD_DEV(QueueWaitIdle);
    S6K_LOAD_DEV(DeviceWaitIdle);
    S6K_LOAD_DEV(AllocateMemory);
    S6K_LOAD_DEV(FreeMemory);
    S6K_LOAD_DEV(MapMemory);
    S6K_LOAD_DEV(UnmapMemory);
    S6K_LOAD_DEV(CreateBuffer);
    S6K_LOAD_DEV(DestroyBuffer);
    S6K_LOAD_DEV(GetBufferMemoryRequirements);
    S6K_LOAD_DEV(BindBufferMemory);
    S6K_LOAD_DEV(CreateImage);
    S6K_LOAD_DEV(DestroyImage);
    S6K_LOAD_DEV(GetImageMemoryRequirements);
    S6K_LOAD_DEV(BindImageMemory);
    S6K_LOAD_DEV(CreateImageView);
    S6K_LOAD_DEV(DestroyImageView);
    S6K_LOAD_DEV(CreateSampler);
    S6K_LOAD_DEV(DestroySampler);
    S6K_LOAD_DEV(CreateShaderModule);
    S6K_LOAD_DEV(DestroyShaderModule);
    S6K_LOAD_DEV(CreateDescriptorSetLayout);
    S6K_LOAD_DEV(DestroyDescriptorSetLayout);
    S6K_LOAD_DEV(CreatePipelineLayout);
    S6K_LOAD_DEV(DestroyPipelineLayout);
    S6K_LOAD_DEV(CreateComputePipelines);
    S6K_LOAD_DEV(DestroyPipeline);
    S6K_LOAD_DEV(CreateDescriptorPool);
    S6K_LOAD_DEV(DestroyDescriptorPool);
    S6K_LOAD_DEV(ResetDescriptorPool);
    S6K_LOAD_DEV(AllocateDescriptorSets);
    S6K_LOAD_DEV(FreeDescriptorSets);
    S6K_LOAD_DEV(UpdateDescriptorSets);
    S6K_LOAD_DEV(CreateCommandPool);
    S6K_LOAD_DEV(DestroyCommandPool);
    S6K_LOAD_DEV(ResetCommandPool);
    S6K_LOAD_DEV(AllocateCommandBuffers);
    S6K_LOAD_DEV(FreeCommandBuffers);
    S6K_LOAD_DEV(BeginCommandBuffer);
    S6K_LOAD_DEV(EndCommandBuffer);
    S6K_LOAD_DEV(CreateFence);
    S6K_LOAD_DEV(DestroyFence);
    S6K_LOAD_DEV(WaitForFences);
    S6K_LOAD_DEV(ResetFences);
    S6K_LOAD_DEV(CmdBindPipeline);
    S6K_LOAD_DEV(CmdBindDescriptorSets);
    S6K_LOAD_DEV(CmdDispatch);
    S6K_LOAD_DEV(CmdPipelineBarrier);
    S6K_LOAD_DEV(CmdFillBuffer);
    S6K_LOAD_DEV(CmdCopyBuffer);
    S6K_LOAD_DEV(CmdCopyBufferToImage);
    S6K_LOAD_DEV(CmdCopyImageToBuffer);
    S6K_LOAD_DEV(CmdCopyImage);
#if defined(VK_EXT_DEVICE_FAULT_EXTENSION_NAME)
    if (ctx->device_fault_enabled) {
        ctx->fn.GetDeviceFaultInfoEXT =
            (PFN_vkGetDeviceFaultInfoEXT)ctx->fn.GetDeviceProcAddr(ctx->device, "vkGetDeviceFaultInfoEXT");
        if (!ctx->fn.GetDeviceFaultInfoEXT) {
            ctx->device_fault_enabled = 0u;
        }
    }
#endif
    return S6K_OK;
}

static VKAPI_ATTR VkBool32 VKAPI_CALL s6k_vk_debug_callback(
    VkDebugUtilsMessageSeverityFlagBitsEXT severity,
    VkDebugUtilsMessageTypeFlagsEXT type,
    const VkDebugUtilsMessengerCallbackDataEXT* data,
    void* user_data
) {
    s6k_vk_context* ctx = (s6k_vk_context*)user_data;
    if ((severity & VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT) != 0) {
        if ((type & VK_DEBUG_UTILS_MESSAGE_TYPE_VALIDATION_BIT_EXT) != 0) {
            if (ctx) s6k_atomic_inc_u32(&ctx->validation_error_count);
            fprintf(stderr, "[Synth6K::vk][VALIDATION ERROR] %s\n",
                    (data && data->pMessage) ? data->pMessage : "(null)");
        } else {
            fprintf(stderr, "[Synth6K::vk][LOADER INFO] %s\n",
                    (data && data->pMessage) ? data->pMessage : "(null)");
        }
    } else if ((severity & VK_DEBUG_UTILS_MESSAGE_SEVERITY_WARNING_BIT_EXT) != 0
               && (type & VK_DEBUG_UTILS_MESSAGE_TYPE_VALIDATION_BIT_EXT) != 0) {
        fprintf(stderr, "[Synth6K::vk][VALIDATION WARN] %s\n",
                (data && data->pMessage) ? data->pMessage : "(null)");
    }
    return VK_FALSE;
}

static uint8_t s6k_vk_has_instance_layer(s6k_vk_context* ctx, const char* layer_name) {
    if (!ctx->fn.EnumerateInstanceLayerProperties) return 0u;
    uint32_t count = 0u;
    if (ctx->fn.EnumerateInstanceLayerProperties(&count, NULL) != VK_SUCCESS || count == 0u) return 0u;
    VkLayerProperties* props = (VkLayerProperties*)s6k_vk_host_alloc(&ctx->host_alloc, count * sizeof(VkLayerProperties), 8u);
    if (!props) return 0u;
    uint8_t found = 0u;
    if (ctx->fn.EnumerateInstanceLayerProperties(&count, props) == VK_SUCCESS) {
        for (uint32_t i = 0u; i < count; ++i) {
            if (strcmp(props[i].layerName, layer_name) == 0) {
                found = 1u;
                break;
            }
        }
    }
    s6k_vk_host_free(&ctx->host_alloc, props, count * sizeof(VkLayerProperties));
    return found;
}

static uint8_t s6k_vk_has_instance_ext(s6k_vk_context* ctx, const char* ext_name) {
    if (!ctx->fn.EnumerateInstanceExtensionProperties) return 0u;
    uint32_t count = 0u;
    if (ctx->fn.EnumerateInstanceExtensionProperties(NULL, &count, NULL) != VK_SUCCESS || count == 0u) return 0u;
    VkExtensionProperties* props = (VkExtensionProperties*)s6k_vk_host_alloc(&ctx->host_alloc, count * sizeof(VkExtensionProperties), 8u);
    if (!props) return 0u;
    uint8_t found = 0u;
    if (ctx->fn.EnumerateInstanceExtensionProperties(NULL, &count, props) == VK_SUCCESS) {
        for (uint32_t i = 0u; i < count; ++i) {
            if (strcmp(props[i].extensionName, ext_name) == 0) {
                found = 1u;
                break;
            }
        }
    }
    s6k_vk_host_free(&ctx->host_alloc, props, count * sizeof(VkExtensionProperties));
    return found;
}

#if defined(VK_EXT_DEVICE_FAULT_EXTENSION_NAME)
static uint8_t s6k_vk_has_device_ext(s6k_vk_context* ctx, VkPhysicalDevice phys, const char* ext_name) {
    if (!ctx->fn.EnumerateDeviceExtensionProperties) return 0u;
    uint32_t count = 0u;
    if (ctx->fn.EnumerateDeviceExtensionProperties(phys, NULL, &count, NULL) != VK_SUCCESS || count == 0u) return 0u;
    VkExtensionProperties* props = (VkExtensionProperties*)s6k_vk_host_alloc(&ctx->host_alloc, count * sizeof(VkExtensionProperties), 8u);
    if (!props) return 0u;
    uint8_t found = 0u;
    if (ctx->fn.EnumerateDeviceExtensionProperties(phys, NULL, &count, props) == VK_SUCCESS) {
        for (uint32_t i = 0u; i < count; ++i) {
            if (strcmp(props[i].extensionName, ext_name) == 0) {
                found = 1u;
                break;
            }
        }
    }
    s6k_vk_host_free(&ctx->host_alloc, props, count * sizeof(VkExtensionProperties));
    return found;
}
#endif

static int s6k_vk_icontains(const char* haystack, const char* needle) {
    if (!haystack || !needle || needle[0] == '\0') return 0;
    size_t nlen = strlen(needle);
    for (const char* p = haystack; *p != '\0'; ++p) {
        size_t i = 0u;
        while (i < nlen && p[i] != '\0') {
            int ca = tolower((unsigned char)p[i]);
            int cb = tolower((unsigned char)needle[i]);
            if (ca != cb) break;
            ++i;
        }
        if (i == nlen) return 1;
    }
    return 0;
}

static int s6k_vk_adapter_matches_selector(
    uint32_t                         valid_idx,
    const VkPhysicalDeviceProperties* props,
    const char*                      selector
) {
    if (!selector || selector[0] == '\0') return 1;
    if (selector[0] >= '0' && selector[0] <= '9') {
        char* end_i = NULL;
        unsigned long idx_val = strtoul(selector, &end_i, 10);
        if (end_i && *end_i == '\0' && idx_val <= 0xFFFFul) {
            return valid_idx == (uint32_t)idx_val;
        }
    }
    const char* colon = strchr(selector, ':');
    if (colon && colon != selector && colon[1] != '\0') {
        char vbuf[32];
        size_t vlen = (size_t)(colon - selector);
        if (vlen < sizeof(vbuf)) {
            memcpy(vbuf, selector, vlen);
            vbuf[vlen] = '\0';
            char* ev = NULL;
            char* ed = NULL;
            unsigned long vid = strtoul(vbuf, &ev, 16);
            unsigned long did = strtoul(colon + 1, &ed, 16);
            if (ev && *ev == '\0' && ed && *ed == '\0') {
                return (props->vendorID == (uint32_t)vid && props->deviceID == (uint32_t)did) ? 1 : 0;
            }
        }
    }
    return s6k_vk_icontains(props->deviceName, selector);
}

static int s6k_vk_score_device(const VkPhysicalDeviceProperties* props, uint8_t prefer_sw) {
    if (props->apiVersion < VK_API_VERSION_1_2) return -1;
    if (prefer_sw) {
        switch (props->deviceType) {
            case VK_PHYSICAL_DEVICE_TYPE_CPU: return 1000;
            case VK_PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU: return 500;
            case VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU: return 200;
            case VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU: return 100;
            default: return 50;
        }
    }
    switch (props->deviceType) {
        case VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU: return 1000;
        case VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU: return 700;
        case VK_PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU: return 400;
        case VK_PHYSICAL_DEVICE_TYPE_CPU: return 200;
        default: return 50;
    }
}

static void s6k_vk_populate_adapter_info(s6k_vk_context* ctx, uint8_t validation_on) {
    ctx->fn.GetPhysicalDeviceProperties(ctx->physical_device, &ctx->phys_props);
    ctx->fn.GetPhysicalDeviceMemoryProperties(ctx->physical_device, &ctx->mem_props);

    /* Record whether the selected queue family supports graphics stages (G06 compute-only queue safety) */
    ctx->queue_supports_graphics = 0u;
    {
        uint32_t qf_count = 0u;
        ctx->fn.GetPhysicalDeviceQueueFamilyProperties(ctx->physical_device, &qf_count, NULL);
        if (qf_count > 0u && ctx->compute_queue_family < qf_count) {
            VkQueueFamilyProperties* qfs = (VkQueueFamilyProperties*)s6k_vk_host_alloc(
                &ctx->host_alloc, qf_count * sizeof(VkQueueFamilyProperties), 8u
            );
            if (qfs) {
                ctx->fn.GetPhysicalDeviceQueueFamilyProperties(ctx->physical_device, &qf_count, qfs);
                if ((qfs[ctx->compute_queue_family].queueFlags & VK_QUEUE_GRAPHICS_BIT) != 0u) {
                    ctx->queue_supports_graphics = 1u;
                }
                s6k_vk_host_free(&ctx->host_alloc, qfs, qf_count * sizeof(VkQueueFamilyProperties));
            }
        }
    }

    VkFormatProperties fp_rg16;
    memset(&fp_rg16, 0, sizeof(fp_rg16));
    ctx->fn.GetPhysicalDeviceFormatProperties(ctx->physical_device, VK_FORMAT_R16G16_UNORM, &fp_rg16);
    const VkFormatFeatureFlags req_rg16 =
        VK_FORMAT_FEATURE_SAMPLED_IMAGE_BIT | VK_FORMAT_FEATURE_TRANSFER_DST_BIT;

    s6k_vk_adapter_info* info = &ctx->adapter_info;
    memset(info, 0, sizeof(*info));
    info->struct_size = (uint32_t)sizeof(s6k_vk_adapter_info);
    strncpy(info->device_name, ctx->phys_props.deviceName, sizeof(info->device_name) - 1u);
    info->device_name[sizeof(info->device_name) - 1u] = '\0';
    info->api_version = ctx->phys_props.apiVersion;
    info->driver_version = ctx->phys_props.driverVersion;
    info->vendor_id = ctx->phys_props.vendorID;
    info->device_id = ctx->phys_props.deviceID;
    info->device_type = (uint32_t)ctx->phys_props.deviceType;
    info->max_image_dim_2d = ctx->phys_props.limits.maxImageDimension2D;
    info->supports_bc = ctx->enabled_features.texture_compression_bc;
    info->supports_astc = ctx->enabled_features.texture_compression_astc_ldr;
    info->supports_r16g16_unorm = ((fp_rg16.optimalTilingFeatures & req_rg16) == req_rg16) ? 1u : 0u;
    info->validation_enabled = validation_on;
    info->is_software_adapter = (ctx->phys_props.deviceType == VK_PHYSICAL_DEVICE_TYPE_CPU) ? 1u : 0u;
}

S6K_API s6k_status s6k_vk_context_create_standalone(
    const s6k_vk_standalone_desc* desc,
    s6k_vk_context**              out_ctx
) {
    if (!out_ctx) return S6K_ERR_INVALID_ARG;
    *out_ctx = NULL;
    if (desc &&
        desc->struct_size != sizeof(s6k_vk_standalone_desc) &&
        desc->struct_size != S6K_VK_STANDALONE_DESC_SIZE_V70) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_vk_standalone_desc local_desc;
    memset(&local_desc, 0, sizeof(local_desc));
    if (desc) {
        memcpy(&local_desc, desc, desc->struct_size);
    }
    local_desc.struct_size = (uint32_t)sizeof(s6k_vk_standalone_desc);

    s6k_allocator ha;
    s6k_vk_init_host_alloc(local_desc.allocator, &ha);

    s6k_vk_context* ctx = (s6k_vk_context*)s6k_vk_host_alloc(&ha, sizeof(s6k_vk_context), 16u);
    if (!ctx) return S6K_ERR_OUT_OF_HOST_MEMORY;
    ctx->host_alloc = ha;

    s6k_status st = s6k_vk_load_library_and_global(ctx);
    if (st != S6K_OK) {
        s6k_vk_host_free(&ha, ctx, sizeof(s6k_vk_context));
        return st;
    }

    uint32_t inst_ver = VK_API_VERSION_1_0;
    if (ctx->fn.EnumerateInstanceVersion) {
        ctx->fn.EnumerateInstanceVersion(&inst_ver);
    }
    if (inst_ver < VK_API_VERSION_1_2) {
        s6k_vk_context_destroy(ctx);
        return S6K_ERR_FEATURE_NOT_ENABLED;
    }

    const uint8_t want_val = local_desc.enable_validation;
    const uint8_t want_sync_val = local_desc.enable_sync_validation;
    const uint8_t want_df = (local_desc.enable_device_fault || want_val) ? 1u : 0u;
    const char* env_sw = getenv("S6K_VK_PREFER_SOFTWARE");
    const uint8_t env_prefer_sw = (env_sw && env_sw[0] != '\0' && strcmp(env_sw, "0") != 0) ? 1u : 0u;
    const uint8_t prefer_sw = (local_desc.prefer_software_adapter || env_prefer_sw) ? 1u : 0u;
    const uint8_t req_bc = local_desc.require_bc;
    const uint8_t req_astc = local_desc.require_astc;
    const char* env_sel = getenv("S6K_ADAPTER");
    const char* adapter_sel = (local_desc.adapter_selector && local_desc.adapter_selector[0] != '\0')
        ? local_desc.adapter_selector
        : ((env_sel && env_sel[0] != '\0') ? env_sel : NULL);

    const char* layers[1] = { "VK_LAYER_KHRONOS_validation" };
    const char* exts[2] = { NULL, NULL };
    uint32_t layer_count = 0u;
    uint32_t ext_count = 0u;
    uint8_t has_debug_utils = 0u;
    if (want_val && s6k_vk_has_instance_layer(ctx, layers[0])) {
        layer_count = 1u;
        if (s6k_vk_has_instance_ext(ctx, VK_EXT_DEBUG_UTILS_EXTENSION_NAME)) {
            exts[ext_count++] = VK_EXT_DEBUG_UTILS_EXTENSION_NAME;
            has_debug_utils = 1u;
        }
#if defined(VK_EXT_VALIDATION_FEATURES_EXTENSION_NAME)
        if (want_sync_val && s6k_vk_has_instance_ext(ctx, VK_EXT_VALIDATION_FEATURES_EXTENSION_NAME)) {
            exts[ext_count++] = VK_EXT_VALIDATION_FEATURES_EXTENSION_NAME;
            ctx->sync_validation_enabled = 1u;
        }
#else
        (void)want_sync_val;
#endif
    } else {
        (void)want_sync_val;
    }

    VkApplicationInfo app_info;
    memset(&app_info, 0, sizeof(app_info));
    app_info.sType = VK_STRUCTURE_TYPE_APPLICATION_INFO;
    app_info.pApplicationName = "Synth-6K";
    app_info.applicationVersion = VK_MAKE_VERSION(7, 1, 4);
    app_info.pEngineName = "Synth-6K Native SDK";
    app_info.engineVersion = VK_MAKE_VERSION(7, 1, 4);
    app_info.apiVersion = VK_API_VERSION_1_2;

    VkDebugUtilsMessengerCreateInfoEXT dbg_ci;
    memset(&dbg_ci, 0, sizeof(dbg_ci));
    dbg_ci.sType = VK_STRUCTURE_TYPE_DEBUG_UTILS_MESSENGER_CREATE_INFO_EXT;
    dbg_ci.messageSeverity =
        VK_DEBUG_UTILS_MESSAGE_SEVERITY_ERROR_BIT_EXT |
        VK_DEBUG_UTILS_MESSAGE_SEVERITY_WARNING_BIT_EXT;
    dbg_ci.messageType =
        VK_DEBUG_UTILS_MESSAGE_TYPE_GENERAL_BIT_EXT |
        VK_DEBUG_UTILS_MESSAGE_TYPE_VALIDATION_BIT_EXT |
        VK_DEBUG_UTILS_MESSAGE_TYPE_PERFORMANCE_BIT_EXT;
    dbg_ci.pfnUserCallback = s6k_vk_debug_callback;
    dbg_ci.pUserData = ctx;

#if defined(VK_EXT_VALIDATION_FEATURES_EXTENSION_NAME)
    VkValidationFeatureEnableEXT val_enables[1] = {
        VK_VALIDATION_FEATURE_ENABLE_SYNCHRONIZATION_VALIDATION_EXT
    };
    VkValidationFeaturesEXT val_feats;
    memset(&val_feats, 0, sizeof(val_feats));
    val_feats.sType = VK_STRUCTURE_TYPE_VALIDATION_FEATURES_EXT;
    val_feats.enabledValidationFeatureCount = 1u;
    val_feats.pEnabledValidationFeatures = val_enables;
#endif

    VkInstanceCreateInfo ici;
    memset(&ici, 0, sizeof(ici));
    ici.sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO;
    ici.pApplicationInfo = &app_info;
    ici.enabledLayerCount = layer_count;
    ici.ppEnabledLayerNames = layer_count ? layers : NULL;
    ici.enabledExtensionCount = ext_count;
    ici.ppEnabledExtensionNames = ext_count ? exts : NULL;
    if (has_debug_utils) {
        ici.pNext = &dbg_ci;
    }
#if defined(VK_EXT_VALIDATION_FEATURES_EXTENSION_NAME)
    if (ctx->sync_validation_enabled) {
        val_feats.pNext = ici.pNext;
        ici.pNext = &val_feats;
    }
#endif

    VkResult vr = ctx->fn.CreateInstance(&ici, NULL, &ctx->instance);
    if (vr != VK_SUCCESS) {
        s6k_vk_context_destroy(ctx);
        return s6k_vk_status_from_result(NULL, vr);
    }
    ctx->owns_instance = 1u;

    st = s6k_vk_load_instance_procs(ctx);
    if (st != S6K_OK) {
        s6k_vk_context_destroy(ctx);
        return st;
    }

    if (has_debug_utils && ctx->fn.CreateDebugUtilsMessengerEXT) {
        (void)ctx->fn.CreateDebugUtilsMessengerEXT(ctx->instance, &dbg_ci, NULL, &ctx->debug_messenger);
    }

    /* Enumerate physical devices and choose best Vulkan 1.2+ compute adapter */
    uint32_t dev_count = 0u;
    vr = ctx->fn.EnumeratePhysicalDevices(ctx->instance, &dev_count, NULL);
    if (vr != VK_SUCCESS || dev_count == 0u) {
        s6k_vk_context_destroy(ctx);
        return S6K_ERR_API_FAILURE;
    }
    VkPhysicalDevice* devs = (VkPhysicalDevice*)s6k_vk_host_alloc(&ctx->host_alloc, dev_count * sizeof(VkPhysicalDevice), 8u);
    if (!devs) {
        s6k_vk_context_destroy(ctx);
        return S6K_ERR_OUT_OF_HOST_MEMORY;
    }
    vr = ctx->fn.EnumeratePhysicalDevices(ctx->instance, &dev_count, devs);
    if (vr != VK_SUCCESS) {
        s6k_vk_host_free(&ctx->host_alloc, devs, dev_count * sizeof(VkPhysicalDevice));
        s6k_vk_context_destroy(ctx);
        return s6k_vk_status_from_result(ctx, vr);
    }

    int best_score = -1;
    VkPhysicalDevice best_dev = VK_NULL_HANDLE;
    uint32_t best_qf = UINT32_MAX;
    VkPhysicalDeviceFeatures best_feats;
    memset(&best_feats, 0, sizeof(best_feats));
    uint32_t valid_idx = 0u;

    for (uint32_t i = 0u; i < dev_count; ++i) {
        VkPhysicalDeviceProperties p;
        VkPhysicalDeviceFeatures f;
        ctx->fn.GetPhysicalDeviceProperties(devs[i], &p);
        ctx->fn.GetPhysicalDeviceFeatures(devs[i], &f);
        int sc = s6k_vk_score_device(&p, prefer_sw);
        if (sc < 0) continue;

        uint32_t qf_count = 0u;
        ctx->fn.GetPhysicalDeviceQueueFamilyProperties(devs[i], &qf_count, NULL);
        if (qf_count == 0u) continue;
        VkQueueFamilyProperties* qfs = (VkQueueFamilyProperties*)s6k_vk_host_alloc(&ctx->host_alloc, qf_count * sizeof(VkQueueFamilyProperties), 8u);
        if (!qfs) continue;
        ctx->fn.GetPhysicalDeviceQueueFamilyProperties(devs[i], &qf_count, qfs);
        uint32_t picked_qf = UINT32_MAX;
        for (uint32_t q = 0u; q < qf_count; ++q) {
            if ((qfs[q].queueFlags & VK_QUEUE_COMPUTE_BIT) != 0u && qfs[q].queueCount > 0u) {
                picked_qf = q;
                /* Prefer graphics+compute queue for broadest driver compatibility */
                if ((qfs[q].queueFlags & VK_QUEUE_GRAPHICS_BIT) != 0u) break;
            }
        }
        s6k_vk_host_free(&ctx->host_alloc, qfs, qf_count * sizeof(VkQueueFamilyProperties));
        if (picked_qf == UINT32_MAX) continue;

        uint32_t cur_valid_idx = valid_idx++;
        if (adapter_sel && !s6k_vk_adapter_matches_selector(cur_valid_idx, &p, adapter_sel)) continue;
        if (req_bc && !f.textureCompressionBC) continue;
        if (req_astc && !f.textureCompressionASTC_LDR) continue;

        if (sc > best_score) {
            best_score = sc;
            best_dev = devs[i];
            best_qf = picked_qf;
            best_feats = f;
        }
    }
    s6k_vk_host_free(&ctx->host_alloc, devs, dev_count * sizeof(VkPhysicalDevice));

    if (best_dev == VK_NULL_HANDLE) {
        s6k_vk_context_destroy(ctx);
        return (req_bc || req_astc || adapter_sel != NULL) ? S6K_ERR_FEATURE_NOT_ENABLED : S6K_ERR_API_FAILURE;
    }

    ctx->physical_device = best_dev;
    ctx->compute_queue_family = best_qf;

    VkPhysicalDeviceFeatures enable_f;
    memset(&enable_f, 0, sizeof(enable_f));
    enable_f.textureCompressionBC = best_feats.textureCompressionBC;
    enable_f.textureCompressionASTC_LDR = best_feats.textureCompressionASTC_LDR;

    ctx->enabled_features.struct_size = (uint32_t)sizeof(s6k_vk_enabled_features);
    ctx->enabled_features.texture_compression_bc = best_feats.textureCompressionBC ? 1u : 0u;
    ctx->enabled_features.texture_compression_astc_ldr = best_feats.textureCompressionASTC_LDR ? 1u : 0u;
    ctx->enabled_features.timeline_semaphore = 0u;

    const char* dev_exts[1] = { NULL };
    uint32_t dev_ext_count = 0u;
#if defined(VK_EXT_DEVICE_FAULT_EXTENSION_NAME)
    VkPhysicalDeviceFaultFeaturesEXT fault_enable;
    memset(&fault_enable, 0, sizeof(fault_enable));
    fault_enable.sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FAULT_FEATURES_EXT;
    if (want_df &&
        ctx->fn.GetPhysicalDeviceFeatures2 &&
        s6k_vk_has_device_ext(ctx, best_dev, VK_EXT_DEVICE_FAULT_EXTENSION_NAME)) {
        VkPhysicalDeviceFaultFeaturesEXT fault_query;
        memset(&fault_query, 0, sizeof(fault_query));
        fault_query.sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FAULT_FEATURES_EXT;
        VkPhysicalDeviceFeatures2 feats2;
        memset(&feats2, 0, sizeof(feats2));
        feats2.sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_FEATURES_2;
        feats2.pNext = &fault_query;
        ctx->fn.GetPhysicalDeviceFeatures2(best_dev, &feats2);
        if (fault_query.deviceFault == VK_TRUE) {
            fault_enable.deviceFault = VK_TRUE;
            dev_exts[dev_ext_count++] = VK_EXT_DEVICE_FAULT_EXTENSION_NAME;
            ctx->device_fault_enabled = 1u;
        }
    }
#else
    (void)want_df;
#endif

    float q_prio = 1.0f;
    VkDeviceQueueCreateInfo qci;
    memset(&qci, 0, sizeof(qci));
    qci.sType = VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO;
    qci.queueFamilyIndex = best_qf;
    qci.queueCount = 1u;
    qci.pQueuePriorities = &q_prio;

    VkDeviceCreateInfo dci;
    memset(&dci, 0, sizeof(dci));
    dci.sType = VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO;
    dci.queueCreateInfoCount = 1u;
    dci.pQueueCreateInfos = &qci;
    dci.enabledExtensionCount = dev_ext_count;
    dci.ppEnabledExtensionNames = dev_ext_count ? dev_exts : NULL;
    dci.pEnabledFeatures = &enable_f;
#if defined(VK_EXT_DEVICE_FAULT_EXTENSION_NAME)
    if (ctx->device_fault_enabled) {
        dci.pNext = &fault_enable;
    }
#endif

    vr = ctx->fn.CreateDevice(ctx->physical_device, &dci, NULL, &ctx->device);
    if (vr != VK_SUCCESS) {
        s6k_vk_context_destroy(ctx);
        return s6k_vk_status_from_result(ctx, vr);
    }
    ctx->owns_device = 1u;

    st = s6k_vk_load_device_procs(ctx);
    if (st != S6K_OK) {
        s6k_vk_context_destroy(ctx);
        return st;
    }

    ctx->fn.GetDeviceQueue(ctx->device, ctx->compute_queue_family, 0u, &ctx->standalone_queue);

    VkCommandPoolCreateInfo cpci;
    memset(&cpci, 0, sizeof(cpci));
    cpci.sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO;
    cpci.flags = VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT | VK_COMMAND_POOL_CREATE_TRANSIENT_BIT;
    cpci.queueFamilyIndex = ctx->compute_queue_family;
    vr = ctx->fn.CreateCommandPool(ctx->device, &cpci, NULL, &ctx->standalone_cmd_pool);
    if (vr != VK_SUCCESS) {
        s6k_vk_context_destroy(ctx);
        return s6k_vk_status_from_result(ctx, vr);
    }

    VkFenceCreateInfo fci;
    memset(&fci, 0, sizeof(fci));
    fci.sType = VK_STRUCTURE_TYPE_FENCE_CREATE_INFO;
    vr = ctx->fn.CreateFence(ctx->device, &fci, NULL, &ctx->standalone_fence);
    if (vr != VK_SUCCESS) {
        s6k_vk_context_destroy(ctx);
        return s6k_vk_status_from_result(ctx, vr);
    }

    s6k_vk_populate_adapter_info(ctx, layer_count > 0u ? 1u : 0u);

    st = s6k_vk_build_pipelines(ctx);
    if (st != S6K_OK) {
        s6k_vk_context_destroy(ctx);
        return st;
    }

    *out_ctx = ctx;
    return S6K_OK;
}

S6K_API s6k_status s6k_vk_context_create_external(
    const s6k_vk_external_desc* desc,
    s6k_vk_context**            out_ctx
) {
    if (!out_ctx) return S6K_ERR_INVALID_ARG;
    *out_ctx = NULL;
    if (!desc || desc->struct_size != sizeof(s6k_vk_external_desc)) return S6K_ERR_INVALID_ARG;
    if (desc->instance == VK_NULL_HANDLE || desc->physical_device == VK_NULL_HANDLE || desc->device == VK_NULL_HANDLE) {
        return S6K_ERR_INVALID_ARG;
    }
    if (!desc->get_instance_proc_addr) return S6K_ERR_INVALID_ARG;
    if (desc->enabled_features.struct_size != sizeof(s6k_vk_enabled_features)) return S6K_ERR_INVALID_ARG;

    s6k_allocator ha;
    s6k_vk_init_host_alloc(desc->allocator, &ha);

    s6k_vk_context* ctx = (s6k_vk_context*)s6k_vk_host_alloc(&ha, sizeof(s6k_vk_context), 16u);
    if (!ctx) return S6K_ERR_OUT_OF_HOST_MEMORY;
    ctx->host_alloc = ha;
    ctx->instance = desc->instance;
    ctx->physical_device = desc->physical_device;
    ctx->device = desc->device;
    ctx->compute_queue_family = desc->compute_queue_family;
    ctx->fn.GetInstanceProcAddr = desc->get_instance_proc_addr;
    ctx->fn.GetDeviceProcAddr = desc->get_device_proc_addr;
    ctx->enabled_features = desc->enabled_features;
    ctx->owns_device = 0u;
    ctx->owns_instance = 0u;

    s6k_status st = s6k_vk_load_instance_procs(ctx);
    if (st != S6K_OK) {
        s6k_vk_context_destroy(ctx);
        return st;
    }
    st = s6k_vk_load_device_procs(ctx);
    if (st != S6K_OK) {
        s6k_vk_context_destroy(ctx);
        return st;
    }

    s6k_vk_populate_adapter_info(ctx, 0u);
    if (ctx->phys_props.apiVersion < VK_API_VERSION_1_2) {
        s6k_vk_context_destroy(ctx);
        return S6K_ERR_FEATURE_NOT_ENABLED;
    }

    st = s6k_vk_build_pipelines(ctx);
    if (st != S6K_OK) {
        s6k_vk_context_destroy(ctx);
        return st;
    }

    *out_ctx = ctx;
    return S6K_OK;
}

S6K_API void s6k_vk_context_destroy(s6k_vk_context* ctx) {
    if (!ctx) return;
    s6k_allocator ha = ctx->host_alloc;

    if (ctx->device != VK_NULL_HANDLE && ctx->fn.DeviceWaitIdle && ctx->owns_device) {
        (void)ctx->fn.DeviceWaitIdle(ctx->device);
    }

    s6k_vk_destroy_pipelines(ctx);

    if (ctx->device != VK_NULL_HANDLE) {
        if (ctx->standalone_fence != VK_NULL_HANDLE && ctx->fn.DestroyFence) {
            ctx->fn.DestroyFence(ctx->device, ctx->standalone_fence, NULL);
            ctx->standalone_fence = VK_NULL_HANDLE;
        }
        if (ctx->standalone_cmd_pool != VK_NULL_HANDLE && ctx->fn.DestroyCommandPool) {
            ctx->fn.DestroyCommandPool(ctx->device, ctx->standalone_cmd_pool, NULL);
            ctx->standalone_cmd_pool = VK_NULL_HANDLE;
        }
        if (ctx->owns_device && ctx->fn.DestroyDevice) {
            ctx->fn.DestroyDevice(ctx->device, NULL);
        }
        ctx->device = VK_NULL_HANDLE;
    }

    if (ctx->instance != VK_NULL_HANDLE) {
        if (ctx->debug_messenger != VK_NULL_HANDLE && ctx->fn.DestroyDebugUtilsMessengerEXT) {
            ctx->fn.DestroyDebugUtilsMessengerEXT(ctx->instance, ctx->debug_messenger, NULL);
            ctx->debug_messenger = VK_NULL_HANDLE;
        }
        if (ctx->owns_instance && ctx->fn.DestroyInstance) {
            ctx->fn.DestroyInstance(ctx->instance, NULL);
        }
        ctx->instance = VK_NULL_HANDLE;
    }

    s6k_vk_unload_library(ctx);
    s6k_vk_host_free(&ha, ctx, sizeof(s6k_vk_context));
}

S6K_API s6k_status s6k_vk_context_get_adapter_info(
    const s6k_vk_context* ctx,
    s6k_vk_adapter_info*  out_info
) {
    if (!ctx || !out_info || out_info->struct_size != sizeof(s6k_vk_adapter_info)) {
        return S6K_ERR_INVALID_ARG;
    }
    *out_info = ctx->adapter_info;
    return S6K_OK;
}

S6K_API s6k_status s6k_vk_context_get_memory_report(
    const s6k_vk_context* ctx,
    s6k_vk_memory_report* out_report
) {
    if (!ctx || !out_report || out_report->struct_size != sizeof(s6k_vk_memory_report)) {
        return S6K_ERR_INVALID_ARG;
    }
    out_report->resident_textures_bytes = ctx->gpu_alloc.resident_textures_bytes;
    out_report->retained_scratch_bytes = ctx->gpu_alloc.retained_scratch_bytes;
    out_report->transient_peak_bytes = ctx->gpu_alloc.transient_peak_bytes;
    out_report->post_dispose_live_bytes = ctx->gpu_alloc.live_bytes;
    out_report->live_bytes = ctx->gpu_alloc.live_bytes;
    out_report->peak_bytes = ctx->gpu_alloc.peak_bytes;
    out_report->active_handles = ctx->gpu_alloc.active_handles;
    out_report->validation_error_count = s6k_atomic_load_u32(&ctx->validation_error_count);
    return S6K_OK;
}

S6K_API uint32_t s6k_vk_context_get_validation_errors(const s6k_vk_context* ctx) {
    return ctx ? s6k_atomic_load_u32(&ctx->validation_error_count) : 0u;
}

S6K_API uint8_t s6k_vk_context_is_device_lost(const s6k_vk_context* ctx) {
    return (ctx && s6k_atomic_load_u32(&ctx->device_lost) != 0u) ? 1u : 0u;
}

S6K_API uint8_t s6k_vk_context_is_device_fault_enabled(const s6k_vk_context* ctx) {
    return ctx ? ctx->device_fault_enabled : 0u;
}

S6K_API s6k_status s6k_vk_context_get_last_fault_info(
    const s6k_vk_context* ctx,
    char*                 out_buf,
    size_t                out_buf_cap
) {
    if (!ctx) return S6K_ERR_INVALID_ARG;
    if (out_buf && out_buf_cap > 0u) {
        snprintf(out_buf, out_buf_cap, "%s", ctx->last_fault_info);
    }
    return S6K_OK;
}

S6K_API uint32_t s6k_vk_context_get_pso_count(const s6k_vk_context* ctx) {
    return ctx ? ctx->pso_count : 0u;
}

S6K_API VkDevice s6k_vk_context_get_device(const s6k_vk_context* ctx) {
    return ctx ? ctx->device : VK_NULL_HANDLE;
}

S6K_API VkQueue s6k_vk_context_get_standalone_queue(const s6k_vk_context* ctx) {
    return ctx ? ctx->standalone_queue : VK_NULL_HANDLE;
}

S6K_API uint32_t s6k_vk_context_get_queue_family(const s6k_vk_context* ctx) {
    return ctx ? ctx->compute_queue_family : 0u;
}
