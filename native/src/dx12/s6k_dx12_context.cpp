/*
 * Synth-6K v7.0 Native SDK — DirectX 12 Context, Root Signatures & 33/33 PSOs
 * (native/src/dx12/s6k_dx12_context.cpp)
 */

#include "s6k_dx12_internal.hpp"
#include "s6k_embedded_dxil.inc"

#include <cstdio>
#include <cwchar>
#include <new>

namespace s6k::dx12 {

VramLedger& global_vram_ledger() noexcept {
    static VramLedger g_ledger;
    return g_ledger;
}

static void wide_to_utf8(const wchar_t* src, char* dst, size_t dst_cap) noexcept {
    if (!dst || dst_cap == 0u) return;
    dst[0] = '\0';
    if (!src) return;
    const int written = WideCharToMultiByte(CP_UTF8, 0, src, -1, dst, static_cast<int>(dst_cap), nullptr, nullptr);
    if (written <= 0) {
        dst[0] = '\0';
    } else {
        dst[dst_cap - 1u] = '\0';
    }
}

s6k_status create_buffer_resource(
    s6k_dx12_context*     ctx,
    D3D12_HEAP_TYPE       heap_type,
    uint64_t              byte_size,
    D3D12_RESOURCE_FLAGS  flags,
    D3D12_RESOURCE_STATES initial_state,
    VramBucket            bucket,
    const wchar_t*        debug_name,
    TrackedResource&      out_res
) {
    if (!ctx || !ctx->device || byte_size == 0u) return S6K_ERR_INVALID_ARG;

    D3D12_HEAP_PROPERTIES hp{};
    hp.Type                 = heap_type;
    hp.CPUPageProperty      = D3D12_CPU_PAGE_PROPERTY_UNKNOWN;
    hp.MemoryPoolPreference = D3D12_MEMORY_POOL_UNKNOWN;
    hp.CreationNodeMask     = 1u;
    hp.VisibleNodeMask      = 1u;

    D3D12_RESOURCE_DESC rd{};
    rd.Dimension          = D3D12_RESOURCE_DIMENSION_BUFFER;
    rd.Alignment          = 0u;
    rd.Width              = byte_size;
    rd.Height             = 1u;
    rd.DepthOrArraySize   = 1u;
    rd.MipLevels          = 1u;
    rd.Format             = DXGI_FORMAT_UNKNOWN;
    rd.SampleDesc.Count   = 1u;
    rd.SampleDesc.Quality = 0u;
    rd.Layout             = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
    rd.Flags              = flags;

    const D3D12_RESOURCE_ALLOCATION_INFO alloc_info = ctx->device->GetResourceAllocationInfo(0u, 1u, &rd);
    const uint64_t tracked_bytes = (alloc_info.SizeInBytes != UINT64_MAX && alloc_info.SizeInBytes > 0u)
        ? alloc_info.SizeInBytes
        : align_up(byte_size, 65536u);

    ComPtr<ID3D12Resource> res;
    const HRESULT hr = ctx->device->CreateCommittedResource(
        &hp,
        D3D12_HEAP_FLAG_NONE,
        &rd,
        initial_state,
        nullptr,
        IID_PPV_ARGS(res.put())
    );
    if (FAILED(hr)) {
        return hresult_to_status(hr);
    }
    if (debug_name) {
        (void)res->SetName(debug_name);
    }

    out_res.reset();
    out_res.res        = std::move(res);
    out_res.ctx_ledger = &ctx->ledger;
    out_res.bucket     = bucket;
    out_res.gpu_bytes  = tracked_bytes;
    out_res.size_bytes = byte_size;
    out_res.format     = DXGI_FORMAT_UNKNOWN;
    out_res.width      = 0u;
    out_res.height     = 0u;
    out_res.mip_levels = 1u;
    out_res.array_size = 1u;
    out_res.subresource_states.assign(1u, initial_state);

    ctx->ledger.on_alloc(bucket, tracked_bytes);
    global_vram_ledger().on_alloc(bucket, tracked_bytes);
    return S6K_OK;
}

s6k_status create_tex2d_resource(
    s6k_dx12_context*     ctx,
    DXGI_FORMAT           format,
    uint32_t              width,
    uint32_t              height,
    uint32_t              mip_levels,
    uint32_t              array_size,
    D3D12_RESOURCE_FLAGS  flags,
    D3D12_RESOURCE_STATES initial_state,
    VramBucket            bucket,
    const wchar_t*        debug_name,
    TrackedResource&      out_res
) {
    if (!ctx || !ctx->device || width == 0u || height == 0u || mip_levels == 0u || array_size == 0u) {
        return S6K_ERR_INVALID_ARG;
    }

    D3D12_HEAP_PROPERTIES hp{};
    hp.Type                 = D3D12_HEAP_TYPE_DEFAULT;
    hp.CPUPageProperty      = D3D12_CPU_PAGE_PROPERTY_UNKNOWN;
    hp.MemoryPoolPreference = D3D12_MEMORY_POOL_UNKNOWN;
    hp.CreationNodeMask     = 1u;
    hp.VisibleNodeMask      = 1u;

    D3D12_RESOURCE_DESC rd{};
    rd.Dimension          = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
    rd.Alignment          = 0u;
    rd.Width              = width;
    rd.Height             = height;
    rd.DepthOrArraySize   = static_cast<UINT16>(array_size);
    rd.MipLevels          = static_cast<UINT16>(mip_levels);
    rd.Format             = format;
    rd.SampleDesc.Count   = 1u;
    rd.SampleDesc.Quality = 0u;
    rd.Layout             = D3D12_TEXTURE_LAYOUT_UNKNOWN;
    rd.Flags              = flags;

    const D3D12_RESOURCE_ALLOCATION_INFO alloc_info = ctx->device->GetResourceAllocationInfo(0u, 1u, &rd);
    const uint64_t tracked_bytes = (alloc_info.SizeInBytes != UINT64_MAX && alloc_info.SizeInBytes > 0u)
        ? alloc_info.SizeInBytes
        : 65536u;

    ComPtr<ID3D12Resource> res;
    const HRESULT hr = ctx->device->CreateCommittedResource(
        &hp,
        D3D12_HEAP_FLAG_NONE,
        &rd,
        initial_state,
        nullptr,
        IID_PPV_ARGS(res.put())
    );
    if (FAILED(hr)) {
        return hresult_to_status(hr);
    }
    if (debug_name) {
        (void)res->SetName(debug_name);
    }

    out_res.reset();
    out_res.res        = std::move(res);
    out_res.ctx_ledger = &ctx->ledger;
    out_res.bucket     = bucket;
    out_res.gpu_bytes  = tracked_bytes;
    out_res.size_bytes = tracked_bytes;
    out_res.format     = format;
    out_res.width      = width;
    out_res.height     = height;
    out_res.mip_levels = mip_levels;
    out_res.array_size = array_size;
    out_res.subresource_states.assign(static_cast<size_t>(mip_levels) * static_cast<size_t>(array_size), initial_state);

    ctx->ledger.on_alloc(bucket, tracked_bytes);
    global_vram_ledger().on_alloc(bucket, tracked_bytes);
    return S6K_OK;
}

s6k_status standalone_begin_cmd(s6k_dx12_context* ctx, ID3D12GraphicsCommandList** out_cmd) {
    if (!ctx || !out_cmd) return S6K_ERR_INVALID_ARG;
    if (ctx->device_lost) return S6K_ERR_DEVICE_LOST;
    if (ctx->caps.is_injected || !ctx->standalone_queue || !ctx->standalone_alloc || !ctx->standalone_cmd) {
        return S6K_ERR_FEATURE_NOT_ENABLED;
    }
    if (ctx->device && FAILED(ctx->device->GetDeviceRemovedReason())) {
        ctx->device_lost = 1u;
        return S6K_ERR_DEVICE_LOST;
    }
    HRESULT hr = ctx->standalone_alloc->Reset();
    if (FAILED(hr)) {
        const s6k_status st = hresult_to_status(hr);
        if (st == S6K_ERR_DEVICE_LOST) ctx->device_lost = 1u;
        return st;
    }
    hr = ctx->standalone_cmd->Reset(ctx->standalone_alloc.get(), nullptr);
    if (FAILED(hr)) {
        const s6k_status st = hresult_to_status(hr);
        if (st == S6K_ERR_DEVICE_LOST) ctx->device_lost = 1u;
        return st;
    }
    *out_cmd = ctx->standalone_cmd.get();
    return S6K_OK;
}

s6k_status standalone_end_and_wait(s6k_dx12_context* ctx) {
    if (!ctx || ctx->caps.is_injected || !ctx->standalone_queue || !ctx->standalone_cmd || !ctx->standalone_fence) {
        return S6K_ERR_FEATURE_NOT_ENABLED;
    }
    if (ctx->device_lost) return S6K_ERR_DEVICE_LOST;

    HRESULT hr = ctx->standalone_cmd->Close();
    if (FAILED(hr)) {
        const s6k_status st = hresult_to_status(hr);
        if (st == S6K_ERR_DEVICE_LOST) ctx->device_lost = 1u;
        return st;
    }

    ID3D12CommandList* lists[1] = { ctx->standalone_cmd.get() };
    ctx->standalone_queue->ExecuteCommandLists(1u, lists);

    if (ctx->standalone_fence_val == UINT64_MAX - 1u) {
        ctx->device_lost = 1u;
        return S6K_ERR_DEVICE_LOST;
    }
    const uint64_t target_val = ++ctx->standalone_fence_val;
    hr = ctx->standalone_queue->Signal(ctx->standalone_fence.get(), target_val);
    if (FAILED(hr)) {
        const s6k_status st = hresult_to_status(hr);
        if (st == S6K_ERR_DEVICE_LOST) ctx->device_lost = 1u;
        return st;
    }

    const uint32_t timeout_ms = ctx->caps.is_warp ? 300000u : 60000u;
    const s6k_status st = s6k_dx12_wait_fence(
        ctx->device.get(),
        ctx->standalone_fence.get(),
        ctx->standalone_fence_event,
        target_val,
        timeout_ms
    );
    if (st == S6K_ERR_DEVICE_LOST) {
        ctx->device_lost = 1u;
    }
    return st;
}

static bool probe_format_sampled_2d(ID3D12Device* dev, DXGI_FORMAT fmt) noexcept {
    D3D12_FEATURE_DATA_FORMAT_SUPPORT fs{};
    fs.Format = fmt;
    if (FAILED(dev->CheckFeatureSupport(D3D12_FEATURE_FORMAT_SUPPORT, &fs, sizeof(fs)))) {
        return false;
    }
    const UINT req = D3D12_FORMAT_SUPPORT1_TEXTURE2D | D3D12_FORMAT_SUPPORT1_SHADER_SAMPLE;
    return (fs.Support1 & req) == req;
}

static s6k_status build_root_sig_and_pso(
    s6k_dx12_context* ctx,
    uint32_t          pso_index
) {
    if (pso_index >= S6K_DX12_PSO_COUNT) return S6K_ERR_INVALID_ARG;
    const s6k_dx12_pso_spec_t& spec = S6K_DX12_PSO_SPECS[pso_index];
    const uint32_t kid = static_cast<uint32_t>(spec.kernel_id);
    if (kid >= S6K_PHASE1_KERNEL_COUNT) return S6K_ERR_INVALID_ARG;

    const s6k_kernel_abi_t& abi = S6K_KERNEL_ABI[kid];
    if (abi.dx12_range_count > 8u) return S6K_ERR_API_FAILURE;

    D3D12_DESCRIPTOR_RANGE ranges[8]{};
    for (uint32_t r = 0u; r < abi.dx12_range_count; ++r) {
        const s6k_dx12_range_abi_t& ra = abi.dx12_ranges[r];
        ranges[r].RangeType                         = (ra.range_type == S6K_DX12_RANGE_SRV)
            ? D3D12_DESCRIPTOR_RANGE_TYPE_SRV
            : D3D12_DESCRIPTOR_RANGE_TYPE_UAV;
        ranges[r].NumDescriptors                    = ra.num_descriptors;
        ranges[r].BaseShaderRegister                = ra.base_shader_register;
        ranges[r].RegisterSpace                     = ra.register_space;
        ranges[r].OffsetInDescriptorsFromTableStart = ra.offset_in_table;
    }

    D3D12_ROOT_PARAMETER params[2]{};
    uint32_t param_count = 0u;

    // Root Parameter 0: b0 Root CBV (every Phase-1 kernel has has_root_cbv_b0 == 1)
    if (abi.has_root_cbv_b0) {
        params[param_count].ParameterType             = D3D12_ROOT_PARAMETER_TYPE_CBV;
        params[param_count].Descriptor.ShaderRegister = 0u;
        params[param_count].Descriptor.RegisterSpace  = 0u;
        params[param_count].ShaderVisibility          = D3D12_SHADER_VISIBILITY_ALL;
        ++param_count;
    }

    // Root Parameter 1: Single SRV/UAV Descriptor Table directly matching dx12_ranges
    if (abi.dx12_range_count > 0u) {
        params[param_count].ParameterType                       = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
        params[param_count].DescriptorTable.NumDescriptorRanges = abi.dx12_range_count;
        params[param_count].DescriptorTable.pDescriptorRanges   = ranges;
        params[param_count].ShaderVisibility                    = D3D12_SHADER_VISIBILITY_ALL;
        ++param_count;
    }

    // Static Sampler s0 (zero sampler descriptor heap!) for kernels with has_sampler == 1
    D3D12_STATIC_SAMPLER_DESC static_smp{};
    uint32_t static_smp_count = 0u;
    if (abi.has_sampler) {
        const D3D12_TEXTURE_ADDRESS_MODE addr = (spec.sampler_mode == S6K_SAMPLER_CLAMP)
            ? D3D12_TEXTURE_ADDRESS_MODE_CLAMP
            : D3D12_TEXTURE_ADDRESS_MODE_WRAP;
        static_smp.Filter           = D3D12_FILTER_MIN_MAG_LINEAR_MIP_POINT;
        static_smp.AddressU         = addr;
        static_smp.AddressV         = addr;
        static_smp.AddressW         = addr;
        static_smp.MipLODBias       = 0.0f;
        static_smp.MaxAnisotropy    = 1u;
        static_smp.ComparisonFunc   = D3D12_COMPARISON_FUNC_NEVER;
        static_smp.BorderColor      = D3D12_STATIC_BORDER_COLOR_TRANSPARENT_BLACK;
        static_smp.MinLOD           = 0.0f;
        static_smp.MaxLOD           = D3D12_FLOAT32_MAX;
        static_smp.ShaderRegister   = 0u;
        static_smp.RegisterSpace    = 0u;
        static_smp.ShaderVisibility = D3D12_SHADER_VISIBILITY_ALL;
        static_smp_count = 1u;
    }

    D3D12_ROOT_SIGNATURE_DESC rs_desc{};
    rs_desc.NumParameters     = param_count;
    rs_desc.pParameters       = params;
    rs_desc.NumStaticSamplers = static_smp_count;
    rs_desc.pStaticSamplers   = static_smp_count ? &static_smp : nullptr;
    rs_desc.Flags             = D3D12_ROOT_SIGNATURE_FLAG_NONE;

    ComPtr<ID3DBlob> sig_blob;
    ComPtr<ID3DBlob> err_blob;
    HRESULT hr = D3D12SerializeRootSignature(
        &rs_desc,
        D3D_ROOT_SIGNATURE_VERSION_1_0,
        sig_blob.put(),
        err_blob.put()
    );
    if (FAILED(hr)) {
        return hresult_to_status(hr);
    }

    hr = ctx->device->CreateRootSignature(
        0u,
        sig_blob->GetBufferPointer(),
        sig_blob->GetBufferSize(),
        IID_PPV_ARGS(ctx->root_sigs[pso_index].put())
    );
    if (FAILED(hr)) {
        return hresult_to_status(hr);
    }

    const uint8_t* dxil_bytes = S6K_EMBEDDED_DXIL_BYTES[kid];
    const size_t   dxil_size  = S6K_EMBEDDED_DXIL_SIZES[kid];
    if (!dxil_bytes || dxil_size == 0u) {
        return S6K_ERR_API_FAILURE;
    }

    D3D12_COMPUTE_PIPELINE_STATE_DESC pso_desc{};
    pso_desc.pRootSignature    = ctx->root_sigs[pso_index].get();
    pso_desc.CS.pShaderBytecode = dxil_bytes;
    pso_desc.CS.BytecodeLength  = dxil_size;
    pso_desc.NodeMask          = 0u;
    pso_desc.Flags             = D3D12_PIPELINE_STATE_FLAG_NONE;

    hr = ctx->device->CreateComputePipelineState(
        &pso_desc,
        IID_PPV_ARGS(ctx->psos[pso_index].put())
    );
    if (FAILED(hr)) {
        return hresult_to_status(hr);
    }

    return S6K_OK;
}

static s6k_status create_dummy_resources(s6k_dx12_context* ctx) {
    s6k_status st = create_tex2d_resource(
        ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 1u, 1u, 1u, 1u,
        D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE,
        VramBucket::RetainedScratch, L"s6k_dummy_tex2d_rgba8", ctx->dummy_tex2d_rgba8
    );
    if (st != S6K_OK) return st;

    st = create_tex2d_resource(
        ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 1u, 1u, 1u, 4u,
        D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE,
        VramBucket::RetainedScratch, L"s6k_dummy_tex2d_array_rgba8", ctx->dummy_tex2d_array_rgba8
    );
    if (st != S6K_OK) return st;

    st = create_tex2d_resource(
        ctx, DXGI_FORMAT_R16G16B16A16_FLOAT, 1u, 1u, 1u, 4u,
        D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE,
        VramBucket::RetainedScratch, L"s6k_dummy_tex2d_array_rgba16f", ctx->dummy_tex2d_array_rgba16f
    );
    if (st != S6K_OK) return st;

    st = create_tex2d_resource(
        ctx, DXGI_FORMAT_R8G8B8A8_UNORM, 1u, 1u, 1u, 1u,
        D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_UNORDERED_ACCESS,
        VramBucket::RetainedScratch, L"s6k_dummy_uav_tex2d_rgba8", ctx->dummy_uav_tex2d_rgba8
    );
    if (st != S6K_OK) return st;

    st = create_buffer_resource(
        ctx, D3D12_HEAP_TYPE_DEFAULT, 256u,
        D3D12_RESOURCE_FLAG_NONE, D3D12_RESOURCE_STATE_COMMON,
        VramBucket::RetainedScratch, L"s6k_dummy_srv_buf_16", ctx->dummy_srv_buf_16
    );
    if (st != S6K_OK) return st;

    st = create_buffer_resource(
        ctx, D3D12_HEAP_TYPE_DEFAULT, 256u,
        D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_UNORDERED_ACCESS,
        VramBucket::RetainedScratch, L"s6k_dummy_uav_buf_16", ctx->dummy_uav_buf_16
    );
    if (st != S6K_OK) return st;

    st = create_buffer_resource(
        ctx, D3D12_HEAP_TYPE_DEFAULT, 256u,
        D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_UNORDERED_ACCESS,
        VramBucket::RetainedScratch, L"s6k_dummy_uav_buf_4", ctx->dummy_uav_buf_4
    );
    return st;
}

} // namespace s6k::dx12

// =========================================================================
// Public C11 API: Context Lifecycle & Diagnostics
// =========================================================================
extern "C" {

S6K_API s6k_status s6k_dx12_context_create(
    const s6k_dx12_context_desc* desc,
    s6k_dx12_context**           out_ctx
) {
    using namespace s6k::dx12;

    if (!out_ctx) return S6K_ERR_INVALID_ARG;
    *out_ctx = nullptr;
    if (desc && desc->struct_size != sizeof(s6k_dx12_context_desc)) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_dx12_context_desc local_desc{};
    local_desc.struct_size = sizeof(s6k_dx12_context_desc);
    if (desc) local_desc = *desc;

    std::unique_ptr<s6k_dx12_context> ctx(new (std::nothrow) s6k_dx12_context());
    if (!ctx) return S6K_ERR_OUT_OF_HOST_MEMORY;

    ctx->caps.struct_size = sizeof(s6k_dx12_caps);

    if (local_desc.device != nullptr) {
        // External engine-injected ID3D12Device*
        local_desc.device->AddRef();
        ctx->device.attach(local_desc.device);
        ctx->caps.is_injected = 1u;

        // Best-effort adapter metadata lookup via LUID
        ComPtr<IDXGIFactory4> f4;
        if (SUCCEEDED(CreateDXGIFactory1(IID_PPV_ARGS(f4.put())))) {
            const LUID luid = ctx->device->GetAdapterLuid();
            ComPtr<IDXGIAdapter1> ad;
            if (SUCCEEDED(f4->EnumAdapterByLuid(luid, IID_PPV_ARGS(ad.put())))) {
                DXGI_ADAPTER_DESC1 ad_desc{};
                if (SUCCEEDED(ad->GetDesc1(&ad_desc))) {
                    wide_to_utf8(ad_desc.Description, ctx->caps.adapter_name, sizeof(ctx->caps.adapter_name));
                    ctx->caps.is_warp = ((ad_desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) != 0u) ? 1u : 0u;
                }
            }
        }
    } else {
        // Standalone device creation
        if (local_desc.enable_debug_layer) {
            ComPtr<ID3D12Debug> dbg0;
            if (SUCCEEDED(D3D12GetDebugInterface(IID_PPV_ARGS(dbg0.put())))) {
                dbg0->EnableDebugLayer();
                if (local_desc.gpu_based_validation) {
                    ComPtr<ID3D12Debug1> dbg1;
                    if (SUCCEEDED(dbg0->QueryInterface(IID_PPV_ARGS(dbg1.put())))) {
                        dbg1->SetEnableGPUBasedValidation(TRUE);
                    }
                }
            }
        }

        const UINT factory_flags = local_desc.enable_debug_layer ? DXGI_CREATE_FACTORY_DEBUG : 0u;
        HRESULT hr = CreateDXGIFactory2(factory_flags, IID_PPV_ARGS(ctx->factory.put()));
        if (FAILED(hr) && factory_flags != 0u) {
            hr = CreateDXGIFactory2(0u, IID_PPV_ARGS(ctx->factory.put()));
        }
        if (FAILED(hr)) return hresult_to_status(hr);

        ComPtr<IDXGIAdapter1> chosen_adapter;
        if (local_desc.prefer_warp) {
            hr = ctx->factory->EnumWarpAdapter(IID_PPV_ARGS(chosen_adapter.put()));
            if (FAILED(hr)) return hresult_to_status(hr);
        } else {
            ComPtr<IDXGIFactory6> f6;
            if (SUCCEEDED(ctx->factory->QueryInterface(IID_PPV_ARGS(f6.put())))) {
                for (UINT idx = 0u;; ++idx) {
                    ComPtr<IDXGIAdapter1> cand;
                    if (f6->EnumAdapterByGpuPreference(idx, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE, IID_PPV_ARGS(cand.put())) == DXGI_ERROR_NOT_FOUND) {
                        break;
                    }
                    DXGI_ADAPTER_DESC1 ad{};
                    if (FAILED(cand->GetDesc1(&ad))) continue;
                    if (ad.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) continue;
                    if (SUCCEEDED(D3D12CreateDevice(cand.get(), D3D_FEATURE_LEVEL_11_0, __uuidof(ID3D12Device), nullptr))) {
                        chosen_adapter = std::move(cand);
                        break;
                    }
                }
            }
            if (!chosen_adapter) {
                for (UINT idx = 0u;; ++idx) {
                    ComPtr<IDXGIAdapter1> cand;
                    if (ctx->factory->EnumAdapters1(idx, cand.put()) == DXGI_ERROR_NOT_FOUND) break;
                    DXGI_ADAPTER_DESC1 ad{};
                    if (FAILED(cand->GetDesc1(&ad))) continue;
                    if (ad.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) continue;
                    if (SUCCEEDED(D3D12CreateDevice(cand.get(), D3D_FEATURE_LEVEL_11_0, __uuidof(ID3D12Device), nullptr))) {
                        chosen_adapter = std::move(cand);
                        break;
                    }
                }
            }
            if (!chosen_adapter) {
                hr = ctx->factory->EnumWarpAdapter(IID_PPV_ARGS(chosen_adapter.put()));
                if (FAILED(hr)) return hresult_to_status(hr);
            }
        }

        DXGI_ADAPTER_DESC1 ad_desc{};
        if (SUCCEEDED(chosen_adapter->GetDesc1(&ad_desc))) {
            wide_to_utf8(ad_desc.Description, ctx->caps.adapter_name, sizeof(ctx->caps.adapter_name));
            ctx->caps.is_warp = ((ad_desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) != 0u) ? 1u : 0u;
        }

        hr = D3D12CreateDevice(chosen_adapter.get(), D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(ctx->device.put()));
        if (FAILED(hr)) return hresult_to_status(hr);

        D3D12_COMMAND_QUEUE_DESC qd{};
        qd.Type     = D3D12_COMMAND_LIST_TYPE_DIRECT;
        qd.Priority = D3D12_COMMAND_QUEUE_PRIORITY_NORMAL;
        qd.Flags    = D3D12_COMMAND_QUEUE_FLAG_NONE;
        qd.NodeMask = 0u;
        hr = ctx->device->CreateCommandQueue(&qd, IID_PPV_ARGS(ctx->standalone_queue.put()));
        if (FAILED(hr)) return hresult_to_status(hr);

        hr = ctx->device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(ctx->standalone_alloc.put()));
        if (FAILED(hr)) return hresult_to_status(hr);

        hr = ctx->device->CreateCommandList(
            0u, D3D12_COMMAND_LIST_TYPE_DIRECT, ctx->standalone_alloc.get(), nullptr,
            IID_PPV_ARGS(ctx->standalone_cmd.put())
        );
        if (FAILED(hr)) return hresult_to_status(hr);
        (void)ctx->standalone_cmd->Close();

        hr = ctx->device->CreateFence(0u, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(ctx->standalone_fence.put()));
        if (FAILED(hr)) return hresult_to_status(hr);

        ctx->standalone_fence_event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        if (!ctx->standalone_fence_event) return S6K_ERR_API_FAILURE;
    }

    // Attach InfoQueue if Debug Layer is active (both standalone and injected devices!)
    if (SUCCEEDED(ctx->device->QueryInterface(IID_PPV_ARGS(ctx->info_queue.put())))) {
        ctx->caps.debug_layer_active = 1u;
    }

    // Query device capabilities
    ctx->caps.supports_bc = (
        probe_format_sampled_2d(ctx->device.get(), DXGI_FORMAT_BC5_UNORM) &&
        probe_format_sampled_2d(ctx->device.get(), DXGI_FORMAT_BC7_UNORM)
    ) ? 1u : 0u;
    ctx->caps.supports_astc    = 0u; // Raw ASTC compute encoding writes staging buffer; desktop Windows has no ASTC TMU
    ctx->caps.supports_unorm16 = probe_format_sampled_2d(ctx->device.get(), DXGI_FORMAT_R16G16_UNORM) ? 1u : 0u;
    ctx->caps.srv_uav_descriptor_size = ctx->device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);

    // Create all 33/33 root signatures & compute PSOs eagerly from S6K_KERNEL_ABI + embedded signed DXIL
    for (uint32_t i = 0u; i < S6K_DX12_PSO_COUNT; ++i) {
        const s6k_status st = build_root_sig_and_pso(ctx.get(), i);
        if (st != S6K_OK) {
            s6k_dx12_context_destroy(ctx.release());
            return st;
        }
    }
    ctx->caps.pso_count = S6K_DX12_PSO_COUNT;

    // Create immutable 1x1 dummy resources
    const s6k_status st = create_dummy_resources(ctx.get());
    if (st != S6K_OK) {
        s6k_dx12_context_destroy(ctx.release());
        return st;
    }

    *out_ctx = ctx.release();
    return S6K_OK;
}

S6K_API void s6k_dx12_context_destroy(s6k_dx12_context* ctx) {
    if (!ctx) return;

    // Release tracked dummy resources first while device & ledger are valid
    ctx->dummy_tex2d_rgba8.reset();
    ctx->dummy_tex2d_array_rgba8.reset();
    ctx->dummy_tex2d_array_rgba16f.reset();
    ctx->dummy_uav_tex2d_rgba8.reset();
    ctx->dummy_srv_buf_16.reset();
    ctx->dummy_uav_buf_16.reset();
    ctx->dummy_uav_buf_4.reset();

    for (uint32_t i = 0u; i < S6K_DX12_PSO_COUNT; ++i) {
        ctx->psos[i].reset();
        ctx->root_sigs[i].reset();
    }

    if (ctx->standalone_fence_event) {
        CloseHandle(ctx->standalone_fence_event);
        ctx->standalone_fence_event = nullptr;
    }
    ctx->standalone_fence.reset();
    ctx->standalone_cmd.reset();
    ctx->standalone_alloc.reset();
    ctx->standalone_queue.reset();
    ctx->info_queue.reset();
    ctx->device.reset();
    ctx->factory.reset();

    delete ctx;
}

S6K_API s6k_status s6k_dx12_context_get_caps(
    const s6k_dx12_context* ctx,
    s6k_dx12_caps*          out_caps
) {
    if (!ctx || !out_caps) return S6K_ERR_INVALID_ARG;
    *out_caps = ctx->caps;
    return S6K_OK;
}

S6K_API ID3D12Device* s6k_dx12_context_get_device(const s6k_dx12_context* ctx) {
    return ctx ? ctx->device.get() : nullptr;
}

S6K_API uint32_t s6k_dx12_context_is_device_lost(const s6k_dx12_context* ctx) {
    if (!ctx) return 0u;
    if (ctx->device_lost) return 1u;
    if (ctx->device && FAILED(ctx->device->GetDeviceRemovedReason())) return 1u;
    return 0u;
}

S6K_API s6k_status s6k_dx12_wait_fence(
    ID3D12Device* device,
    ID3D12Fence*  fence,
    HANDLE        fence_event,
    uint64_t      target_value,
    uint32_t      timeout_ms
) {
    using namespace s6k::dx12;
    if (!fence || !fence_event || target_value == UINT64_MAX) {
        return S6K_ERR_INVALID_ARG;
    }

    const uint64_t done_before = fence->GetCompletedValue();
    if (done_before == UINT64_MAX || (device && FAILED(device->GetDeviceRemovedReason()))) {
        return S6K_ERR_DEVICE_LOST;
    }

    if (done_before < target_value) {
        const HRESULT hr = fence->SetEventOnCompletion(target_value, fence_event);
        if (FAILED(hr)) {
            return hresult_to_status(hr);
        }
        const DWORD wait_rc = WaitForSingleObject(fence_event, static_cast<DWORD>(timeout_ms));
        if (wait_rc != WAIT_OBJECT_0) {
            return S6K_ERR_DEVICE_LOST;
        }
        const uint64_t done_after = fence->GetCompletedValue();
        if (done_after == UINT64_MAX || done_after < target_value ||
            (device && FAILED(device->GetDeviceRemovedReason()))) {
            return S6K_ERR_DEVICE_LOST;
        }
    }
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_context_get_vram_stats(
    const s6k_dx12_context* ctx,
    s6k_dx12_vram_stats*    out_stats
) {
    if (!ctx || !out_stats) return S6K_ERR_INVALID_ARG;
    ctx->ledger.snapshot(out_stats);
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_get_global_vram_stats(s6k_dx12_vram_stats* out_stats) {
    if (!out_stats) return S6K_ERR_INVALID_ARG;
    s6k::dx12::global_vram_ledger().snapshot(out_stats);
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_context_check_debug_messages(
    const s6k_dx12_context* ctx,
    uint32_t                clear_queue,
    uint32_t*               out_error_count,
    uint32_t*               out_corruption_count,
    char*                   out_first_msg,
    size_t                  out_first_msg_cap
) {
    if (!ctx) return S6K_ERR_INVALID_ARG;
    if (out_error_count) *out_error_count = 0u;
    if (out_corruption_count) *out_corruption_count = 0u;
    if (out_first_msg && out_first_msg_cap > 0u) out_first_msg[0] = '\0';

    if (!ctx->info_queue) {
        return S6K_OK;
    }

    const UINT64 count = ctx->info_queue->GetNumStoredMessages();
    uint32_t err_cnt = 0u;
    uint32_t cor_cnt = 0u;
    bool captured_first = false;
    std::vector<uint8_t> msg_buf;

    for (UINT64 i = 0u; i < count; ++i) {
        SIZE_T msg_len = 0u;
        if (FAILED(ctx->info_queue->GetMessage(i, nullptr, &msg_len)) || msg_len == 0u) {
            continue;
        }
        msg_buf.resize(msg_len);
        auto* msg = reinterpret_cast<D3D12_MESSAGE*>(msg_buf.data());
        if (FAILED(ctx->info_queue->GetMessage(i, msg, &msg_len))) {
            continue;
        }
        const bool is_err = (msg->Severity == D3D12_MESSAGE_SEVERITY_ERROR);
        const bool is_cor = (msg->Severity == D3D12_MESSAGE_SEVERITY_CORRUPTION);
        if (is_err) ++err_cnt;
        if (is_cor) ++cor_cnt;
        if ((is_err || is_cor) && !captured_first && out_first_msg && out_first_msg_cap > 0u) {
            captured_first = true;
            std::snprintf(
                out_first_msg, out_first_msg_cap,
                "[D3D12 %s id=%d] %s",
                is_cor ? "CORRUPTION" : "ERROR",
                static_cast<int>(msg->ID),
                msg->pDescription ? msg->pDescription : "(null)"
            );
        }
    }

    if (clear_queue) {
        ctx->info_queue->ClearStoredMessages();
    }
    if (out_error_count) *out_error_count = err_cnt;
    if (out_corruption_count) *out_corruption_count = cor_cnt;
    return S6K_OK;
}

} // extern "C"
