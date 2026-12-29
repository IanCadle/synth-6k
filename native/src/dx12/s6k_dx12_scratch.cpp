/*
 * Synth-6K v7.0 Native SDK — DirectX 12 Frame Scratch, Upload Arena,
 * Descriptor Writers, Verified CopyTextureRegion & CopyBufferRegion Zero Clear
 * (native/src/dx12/s6k_dx12_scratch.cpp)
 */

#include "s6k_dx12_internal.hpp"

#include <new>

namespace s6k::dx12 {

static constexpr uint64_t kDefaultUploadArenaBytes = 4u * 1024u * 1024u; // 4 MiB initial linear UPLOAD arena

static s6k_status create_upload_arena(
    s6k_dx12_frame_scratch* scratch,
    uint64_t                capacity_bytes
) {
    const uint64_t alloc_size = align_up(std::max<uint64_t>(capacity_bytes, kZeroPrefixSize + 65536u), 65536u);

    TrackedResource new_arena;
    const s6k_status st = create_buffer_resource(
        scratch->ctx,
        D3D12_HEAP_TYPE_UPLOAD,
        alloc_size,
        D3D12_RESOURCE_FLAG_NONE,
        D3D12_RESOURCE_STATE_GENERIC_READ,
        VramBucket::RetainedScratch,
        L"s6k_dx12_upload_arena",
        new_arena
    );
    if (st != S6K_OK) return st;

    void* mapped = nullptr;
    D3D12_RANGE read_range{ 0u, 0u };
    const HRESULT hr = new_arena.get()->Map(0u, &read_range, &mapped);
    if (FAILED(hr) || !mapped) {
        return hresult_to_status(hr);
    }

    // Permanently zero the first kZeroPrefixSize (4096 B) bytes for CopyBufferRegion alphaHist clears!
    std::memset(mapped, 0, static_cast<size_t>(kZeroPrefixSize));

    // If an old upload arena exists and commands may still be in-flight, retire it safely until reset!
    if (scratch->upload_arena) {
        scratch->upload_arena.get()->Unmap(0u, nullptr);
        if (scratch->descriptors_used > 0u || scratch->upload_used > 0u) {
            scratch->retired_in_flight.push_back(std::move(scratch->upload_arena));
        } else {
            scratch->upload_arena.reset();
        }
    }

    scratch->upload_arena    = std::move(new_arena);
    scratch->upload_mapped   = static_cast<uint8_t*>(mapped);
    scratch->upload_capacity = alloc_size;
    scratch->upload_used     = 0u; // Fresh arena starts at kZeroPrefixSize
    return S6K_OK;
}

s6k_status scratch_ensure_upload_capacity(
    s6k_dx12_frame_scratch* scratch,
    uint64_t                additional_bytes
) {
    if (!scratch || !scratch->ctx) return S6K_ERR_INVALID_ARG;
    const uint64_t usable_cap = (scratch->upload_capacity > kZeroPrefixSize)
        ? (scratch->upload_capacity - kZeroPrefixSize)
        : 0u;

    if (scratch->upload_arena && additional_bytes <= usable_cap &&
        scratch->upload_used <= usable_cap - additional_bytes) {
        return S6K_OK;
    }

    // Need a larger fresh upload arena; keep previous arena alive in retired_in_flight until reset()!
    const uint64_t target = std::max<uint64_t>(
        scratch->upload_capacity * 2u,
        kZeroPrefixSize + align_up(additional_bytes, 65536u) + 65536u
    );
    return create_upload_arena(scratch, target);
}

s6k_status scratch_alloc_upload(
    s6k_dx12_frame_scratch*    scratch,
    uint64_t                   size,
    uint64_t                   alignment,
    uint64_t*                  out_offset,
    uint8_t**                  out_cpu_ptr,
    D3D12_GPU_VIRTUAL_ADDRESS* out_gpu_va
) {
    if (!scratch || !scratch->upload_arena || !scratch->upload_mapped || size == 0u) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint64_t eff_align = std::max<uint64_t>(alignment, 16u);
    const uint64_t abs_cur   = kZeroPrefixSize + scratch->upload_used;
    const uint64_t abs_off   = align_up(abs_cur, eff_align);
    if (abs_off > scratch->upload_capacity || size > scratch->upload_capacity - abs_off) {
        return S6K_ERR_OUT_OF_DEVICE_MEMORY;
    }

    scratch->upload_used = (abs_off + size) - kZeroPrefixSize;
    if (out_offset) *out_offset = abs_off;
    if (out_cpu_ptr) *out_cpu_ptr = scratch->upload_mapped + abs_off;
    if (out_gpu_va) *out_gpu_va = scratch->upload_arena.get()->GetGPUVirtualAddress() + abs_off;
    return S6K_OK;
}

s6k_status scratch_acquire_buffer(
    s6k_dx12_frame_scratch* scratch,
    uint64_t                pool_key,
    uint64_t                min_bytes,
    D3D12_RESOURCE_FLAGS    flags,
    const wchar_t*          debug_name,
    TrackedResource**       out_res
) {
    if (!scratch || !scratch->ctx || !out_res) return S6K_ERR_INVALID_ARG;
    *out_res = nullptr;

    const uint64_t req_bytes = align_up(std::max<uint64_t>(min_bytes, 256u), 256u);
    auto it = scratch->retained_pool.find(pool_key);
    if (it != scratch->retained_pool.end() && it->second && *it->second) {
        TrackedResource& existing = *it->second;
        const D3D12_RESOURCE_DESC ed = existing.get()->GetDesc();
        const bool flags_ok = ((ed.Flags & flags) == flags);
        if (existing.size_bytes >= req_bytes && flags_ok) {
            *out_res = &existing;
            return S6K_OK;
        }
    }

    auto fresh = std::make_unique<TrackedResource>();
    const uint64_t alloc_bytes = (it != scratch->retained_pool.end() && it->second)
        ? std::max<uint64_t>(req_bytes, it->second->size_bytes * 2u)
        : req_bytes;
    const D3D12_RESOURCE_STATES init_st = D3D12_RESOURCE_STATE_COMMON;
    const s6k_status st = create_buffer_resource(
        scratch->ctx,
        D3D12_HEAP_TYPE_DEFAULT,
        alloc_bytes,
        flags,
        init_st,
        VramBucket::RetainedScratch,
        debug_name,
        *fresh
    );
    if (st != S6K_OK) return st;

    if (it != scratch->retained_pool.end() && it->second && *it->second) {
        if (scratch->descriptors_used > 0u) {
            scratch->retired_in_flight.push_back(std::move(*it->second));
        }
        it->second = std::move(fresh);
        *out_res = it->second.get();
    } else {
        auto [ins_it, _] = scratch->retained_pool.emplace(pool_key, std::move(fresh));
        *out_res = ins_it->second.get();
    }
    return S6K_OK;
}

s6k_status scratch_acquire_tex2d(
    s6k_dx12_frame_scratch* scratch,
    uint64_t                pool_key,
    DXGI_FORMAT             format,
    uint32_t                width,
    uint32_t                height,
    uint32_t                mip_levels,
    uint32_t                array_size,
    D3D12_RESOURCE_FLAGS    flags,
    const wchar_t*          debug_name,
    TrackedResource**       out_res
) {
    if (!scratch || !scratch->ctx || !out_res) return S6K_ERR_INVALID_ARG;
    *out_res = nullptr;

    auto it = scratch->retained_pool.find(pool_key);
    if (it != scratch->retained_pool.end() && it->second && *it->second) {
        TrackedResource& existing = *it->second;
        const D3D12_RESOURCE_DESC ed = existing.get()->GetDesc();
        const bool flags_ok = ((ed.Flags & flags) == flags);
        if (existing.format == format &&
            existing.width == width &&
            existing.height == height &&
            existing.mip_levels == mip_levels &&
            existing.array_size == array_size &&
            flags_ok) {
            *out_res = &existing;
            return S6K_OK;
        }
    }

    auto fresh = std::make_unique<TrackedResource>();
    const s6k_status st = create_tex2d_resource(
        scratch->ctx,
        format,
        width,
        height,
        mip_levels,
        array_size,
        flags,
        D3D12_RESOURCE_STATE_COMMON,
        VramBucket::RetainedScratch,
        debug_name,
        *fresh
    );
    if (st != S6K_OK) return st;

    if (it != scratch->retained_pool.end() && it->second && *it->second) {
        if (scratch->descriptors_used > 0u) {
            scratch->retired_in_flight.push_back(std::move(*it->second));
        }
        it->second = std::move(fresh);
        *out_res = it->second.get();
    } else {
        auto [ins_it, _] = scratch->retained_pool.emplace(pool_key, std::move(fresh));
        *out_res = ins_it->second.get();
    }
    return S6K_OK;
}

s6k_status scratch_ensure_standalone_heap(
    s6k_dx12_frame_scratch* scratch,
    uint32_t                min_slots,
    ID3D12DescriptorHeap**  out_heap
) {
    if (!scratch || !scratch->ctx || !out_heap) return S6K_ERR_INVALID_ARG;
    *out_heap = nullptr;
    if (scratch->standalone_heap && scratch->standalone_heap_capacity >= min_slots) {
        *out_heap = scratch->standalone_heap.get();
        return S6K_OK;
    }

    const uint32_t cap = std::max<uint32_t>(min_slots, std::max<uint32_t>(2048u, scratch->standalone_heap_capacity * 2u));
    D3D12_DESCRIPTOR_HEAP_DESC hd{};
    hd.Type           = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV;
    hd.NumDescriptors = cap;
    hd.Flags          = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
    hd.NodeMask       = 0u;

    ComPtr<ID3D12DescriptorHeap> heap;
    const HRESULT hr = scratch->ctx->device->CreateDescriptorHeap(&hd, IID_PPV_ARGS(heap.put()));
    if (FAILED(hr)) return hresult_to_status(hr);

    scratch->standalone_heap          = std::move(heap);
    scratch->standalone_heap_capacity = cap;
    *out_heap = scratch->standalone_heap.get();
    return S6K_OK;
}

// =========================================================================
// Descriptor View Writers (Direct Write to Shader-Visible CBV_SRV_UAV Heap)
// =========================================================================
void write_srv_tex2d(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    mip_level,
    uint32_t                    mip_count
) {
    D3D12_SHADER_RESOURCE_VIEW_DESC d{};
    d.Format                        = concrete_copy_format(concrete_fmt);
    d.ViewDimension                 = D3D12_SRV_DIMENSION_TEXTURE2D;
    d.Shader4ComponentMapping       = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
    d.Texture2D.MostDetailedMip     = mip_level;
    d.Texture2D.MipLevels           = mip_count;
    d.Texture2D.PlaneSlice          = 0u;
    d.Texture2D.ResourceMinLODClamp = 0.0f;
    device->CreateShaderResourceView(res, &d, dst);
}

void write_srv_tex2d_slice(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    mip_level,
    uint32_t                    array_slice,
    uint32_t                    array_size
) {
    if (array_size <= 1u) {
        write_srv_tex2d(device, dst, res, concrete_fmt, mip_level, 1u);
        return;
    }
    D3D12_SHADER_RESOURCE_VIEW_DESC d{};
    d.Format                             = concrete_copy_format(concrete_fmt);
    d.ViewDimension                      = D3D12_SRV_DIMENSION_TEXTURE2DARRAY;
    d.Shader4ComponentMapping            = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
    d.Texture2DArray.MostDetailedMip     = mip_level;
    d.Texture2DArray.MipLevels           = 1u;
    d.Texture2DArray.FirstArraySlice     = array_slice;
    d.Texture2DArray.ArraySize           = 1u;
    d.Texture2DArray.PlaneSlice          = 0u;
    d.Texture2DArray.ResourceMinLODClamp = 0.0f;
    device->CreateShaderResourceView(res, &d, dst);
}

void write_srv_tex2d_array(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    first_slice,
    uint32_t                    slice_count,
    uint32_t                    mip_level
) {
    D3D12_SHADER_RESOURCE_VIEW_DESC d{};
    d.Format                             = concrete_copy_format(concrete_fmt);
    d.ViewDimension                      = D3D12_SRV_DIMENSION_TEXTURE2DARRAY;
    d.Shader4ComponentMapping            = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
    d.Texture2DArray.MostDetailedMip     = mip_level;
    d.Texture2DArray.MipLevels           = 1u;
    d.Texture2DArray.FirstArraySlice     = first_slice;
    d.Texture2DArray.ArraySize           = slice_count;
    d.Texture2DArray.PlaneSlice          = 0u;
    d.Texture2DArray.ResourceMinLODClamp = 0.0f;
    device->CreateShaderResourceView(res, &d, dst);
}

void write_uav_tex2d(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    mip_level
) {
    D3D12_UNORDERED_ACCESS_VIEW_DESC d{};
    d.Format               = concrete_copy_format(concrete_fmt);
    d.ViewDimension        = D3D12_UAV_DIMENSION_TEXTURE2D;
    d.Texture2D.MipSlice   = mip_level;
    d.Texture2D.PlaneSlice = 0u;
    device->CreateUnorderedAccessView(res, nullptr, &d, dst);
}

void write_uav_tex2d_array(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    first_slice,
    uint32_t                    slice_count,
    uint32_t                    mip_level
) {
    D3D12_UNORDERED_ACCESS_VIEW_DESC d{};
    d.Format                         = concrete_copy_format(concrete_fmt);
    d.ViewDimension                  = D3D12_UAV_DIMENSION_TEXTURE2DARRAY;
    d.Texture2DArray.MipSlice        = mip_level;
    d.Texture2DArray.FirstArraySlice = first_slice;
    d.Texture2DArray.ArraySize       = slice_count;
    d.Texture2DArray.PlaneSlice      = 0u;
    device->CreateUnorderedAccessView(res, nullptr, &d, dst);
}

void write_srv_buffer(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    uint64_t                    byte_offset,
    uint64_t                    byte_size,
    uint32_t                    stride_bytes
) {
    const uint32_t stride = (stride_bytes > 0u) ? stride_bytes : 16u;
    D3D12_SHADER_RESOURCE_VIEW_DESC d{};
    d.Format                     = DXGI_FORMAT_UNKNOWN;
    d.ViewDimension              = D3D12_SRV_DIMENSION_BUFFER;
    d.Shader4ComponentMapping    = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
    d.Buffer.FirstElement        = byte_offset / stride;
    d.Buffer.NumElements         = static_cast<UINT>(std::max<uint64_t>(1u, byte_size / stride));
    d.Buffer.StructureByteStride = stride;
    d.Buffer.Flags               = D3D12_BUFFER_SRV_FLAG_NONE;
    device->CreateShaderResourceView(res, &d, dst);
}

void write_uav_buffer(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    uint64_t                    byte_offset,
    uint64_t                    byte_size,
    uint32_t                    stride_bytes
) {
    const uint32_t stride = (stride_bytes > 0u) ? stride_bytes : 16u;
    D3D12_UNORDERED_ACCESS_VIEW_DESC d{};
    d.Format                      = DXGI_FORMAT_UNKNOWN;
    d.ViewDimension               = D3D12_UAV_DIMENSION_BUFFER;
    d.Buffer.FirstElement         = byte_offset / stride;
    d.Buffer.NumElements          = static_cast<UINT>(std::max<uint64_t>(1u, byte_size / stride));
    d.Buffer.StructureByteStride  = stride;
    d.Buffer.CounterOffsetInBytes = 0u;
    d.Buffer.Flags                = D3D12_BUFFER_UAV_FLAG_NONE;
    device->CreateUnorderedAccessView(res, nullptr, &d, dst);
}

// =========================================================================
// Verified CopyTextureRegion (Checked Against GetCopyableFootprints!)
// =========================================================================
s6k_status record_verified_copy_buf_to_tex(
    ID3D12Device*              device,
    ID3D12GraphicsCommandList* cmd,
    ID3D12Resource*            src_buf,
    uint64_t                   src_buf_size,
    uint64_t                   src_offset,
    uint32_t                   src_row_pitch,
    ID3D12Resource*            dst_tex,
    DXGI_FORMAT                concrete_fmt,
    uint32_t                   dst_mip,
    uint32_t                   dst_layer,
    uint32_t                   dst_mip_levels,
    uint32_t                   dst_x,
    uint32_t                   dst_y,
    uint32_t                   copy_w,
    uint32_t                   copy_h
) {
    if (!device || !src_buf || !dst_tex || copy_w == 0u || copy_h == 0u) {
        return S6K_ERR_INVALID_ARG;
    }

    const DXGI_FORMAT copy_fmt = concrete_copy_format(concrete_fmt);
    if ((src_offset % kTexOffsetAlign) != 0u) return S6K_ERR_INVALID_ARG;
    if ((src_row_pitch % kRowPitchAlign) != 0u || src_row_pitch == 0u) return S6K_ERR_INVALID_ARG;

    const bool bc = is_bc_format(copy_fmt);
    const uint32_t fp_w = bc ? std::max<uint32_t>(4u, align_up_u32(copy_w, 4u)) : copy_w;
    const uint32_t fp_h = bc ? std::max<uint32_t>(4u, align_up_u32(copy_h, 4u)) : copy_h;

    if (bc && ((dst_x % 4u) != 0u || (dst_y % 4u) != 0u)) {
        return S6K_ERR_INVALID_ARG;
    }

    // Verify footprint strictly via ID3D12Device::GetCopyableFootprints
    D3D12_RESOURCE_DESC probe_desc{};
    probe_desc.Dimension          = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
    probe_desc.Alignment          = 0u;
    probe_desc.Width              = fp_w;
    probe_desc.Height             = fp_h;
    probe_desc.DepthOrArraySize   = 1u;
    probe_desc.MipLevels          = 1u;
    probe_desc.Format             = copy_fmt;
    probe_desc.SampleDesc.Count   = 1u;
    probe_desc.SampleDesc.Quality = 0u;
    probe_desc.Layout             = D3D12_TEXTURE_LAYOUT_UNKNOWN;
    probe_desc.Flags              = D3D12_RESOURCE_FLAG_NONE;

    D3D12_PLACED_SUBRESOURCE_FOOTPRINT expected_fp{};
    UINT   expected_rows = 0u;
    UINT64 expected_row_bytes = 0u;
    UINT64 expected_total_bytes = 0u;
    device->GetCopyableFootprints(
        &probe_desc, 0u, 1u, src_offset,
        &expected_fp, &expected_rows, &expected_row_bytes, &expected_total_bytes
    );

    if (expected_rows == 0u || expected_fp.Footprint.RowPitch == 0u || src_row_pitch < expected_fp.Footprint.RowPitch) {
        return S6K_ERR_INVALID_ARG;
    }
    const uint64_t required_span =
        static_cast<uint64_t>(expected_rows - 1u) * static_cast<uint64_t>(src_row_pitch) + expected_row_bytes;
    if (src_offset > src_buf_size || required_span > src_buf_size - src_offset) {
        return S6K_ERR_INVALID_ARG;
    }

    // Preflight-only mode when cmd == nullptr!
    if (!cmd) return S6K_OK;

    D3D12_TEXTURE_COPY_LOCATION dst_loc{};
    dst_loc.pResource        = dst_tex;
    dst_loc.Type             = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    dst_loc.SubresourceIndex = calc_subresource(dst_mip, dst_layer, dst_mip_levels);

    D3D12_TEXTURE_COPY_LOCATION src_loc{};
    src_loc.pResource                           = src_buf;
    src_loc.Type                                = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
    src_loc.PlacedFootprint.Offset              = src_offset;
    src_loc.PlacedFootprint.Footprint.Format    = copy_fmt;
    src_loc.PlacedFootprint.Footprint.Width     = fp_w;
    src_loc.PlacedFootprint.Footprint.Height    = fp_h;
    src_loc.PlacedFootprint.Footprint.Depth     = 1u;
    src_loc.PlacedFootprint.Footprint.RowPitch  = src_row_pitch;

    D3D12_BOX src_box{};
    src_box.left   = 0u;
    src_box.top    = 0u;
    src_box.front  = 0u;
    src_box.right  = fp_w;
    src_box.bottom = fp_h;
    src_box.back   = 1u;

    cmd->CopyTextureRegion(&dst_loc, dst_x, dst_y, 0u, &src_loc, &src_box);
    return S6K_OK;
}

// =========================================================================
// CopyBufferRegion Zero Clear (ZERO Second CPU UAV Heap!)
// =========================================================================
void record_zero_clear_buffer(
    ID3D12GraphicsCommandList* cmd,
    s6k_dx12_frame_scratch*    scratch,
    BarrierBatch&              barriers,
    TrackedResource&           dst_buf,
    uint64_t                   dst_offset,
    uint64_t                   byte_size
) {
    if (!cmd || !scratch || !scratch->upload_arena || !dst_buf || byte_size == 0u) return;

    barriers.transition(dst_buf, 0u, D3D12_RESOURCE_STATE_COPY_DEST);
    barriers.flush(cmd);

    uint64_t remaining = byte_size;
    uint64_t cur_off   = dst_offset;
    while (remaining > 0u) {
        const uint64_t chunk = std::min<uint64_t>(remaining, kZeroPrefixSize);
        cmd->CopyBufferRegion(dst_buf.get(), cur_off, scratch->upload_arena.get(), 0u, chunk);
        cur_off   += chunk;
        remaining -= chunk;
    }
}

} // namespace s6k::dx12

// =========================================================================
// Public C11 API: Frame Scratch Lifecycle
// =========================================================================
extern "C" {

S6K_API s6k_status s6k_dx12_frame_scratch_create(
    s6k_dx12_context*                  ctx,
    const s6k_dx12_frame_scratch_desc* desc,
    s6k_dx12_frame_scratch**           out_scratch
) {
    using namespace s6k::dx12;

    if (!ctx || !out_scratch) return S6K_ERR_INVALID_ARG;
    *out_scratch = nullptr;
    if (desc && desc->struct_size != sizeof(s6k_dx12_frame_scratch_desc)) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_dx12_frame_scratch_desc local_desc{};
    local_desc.struct_size = sizeof(s6k_dx12_frame_scratch_desc);
    if (desc) local_desc = *desc;

    std::unique_ptr<s6k_dx12_frame_scratch> scratch(new (std::nothrow) s6k_dx12_frame_scratch());
    if (!scratch) return S6K_ERR_OUT_OF_HOST_MEMORY;
    scratch->ctx = ctx;

    const uint64_t init_upload = (local_desc.initial_upload_bytes > 0u)
        ? local_desc.initial_upload_bytes
        : kDefaultUploadArenaBytes;

    const s6k_status st = create_upload_arena(scratch.get(), init_upload);
    if (st != S6K_OK) {
        s6k_dx12_frame_scratch_destroy(scratch.release());
        return st;
    }

    *out_scratch = scratch.release();
    return S6K_OK;
}

S6K_API void s6k_dx12_frame_scratch_destroy(s6k_dx12_frame_scratch* scratch) {
    if (!scratch) return;

    scratch->standalone_heap.reset();
    scratch->standalone_heap_capacity = 0u;

    scratch->retired_in_flight.clear();
    scratch->retained_pool.clear();

    if (scratch->upload_arena) {
        scratch->upload_arena.get()->Unmap(0u, nullptr);
        scratch->upload_mapped = nullptr;
        scratch->upload_arena.reset();
    }
    scratch->upload_capacity  = 0u;
    scratch->upload_used      = 0u;
    scratch->descriptors_used = 0u;
    delete scratch;
}

S6K_API s6k_status s6k_dx12_frame_scratch_reset(s6k_dx12_frame_scratch* scratch) {
    if (!scratch) return S6K_ERR_INVALID_ARG;
    scratch->descriptors_used = 0u;
    scratch->upload_used      = 0u;
    scratch->retired_in_flight.clear();
    return S6K_OK;
}

S6K_API void s6k_dx12_frame_scratch_release_scratch(s6k_dx12_frame_scratch* scratch) {
    if (!scratch) return;
    scratch->retired_in_flight.clear();
    scratch->retained_pool.clear();
    scratch->descriptors_used = 0u;
    scratch->upload_used      = 0u;
}

S6K_API uint32_t s6k_dx12_frame_scratch_descriptors_used(const s6k_dx12_frame_scratch* scratch) {
    return scratch ? scratch->descriptors_used : 0u;
}

S6K_API uint64_t s6k_dx12_frame_scratch_upload_used(const s6k_dx12_frame_scratch* scratch) {
    return scratch ? scratch->upload_used : 0u;
}

} // extern "C"
