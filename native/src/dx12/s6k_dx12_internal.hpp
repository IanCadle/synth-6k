/*
 * Synth-6K v7.0 Native SDK — DirectX 12 Internal C++20 Header
 * (native/src/dx12/s6k_dx12_internal.hpp)
 */

#ifndef SYNTH6K_DX12_INTERNAL_HPP
#define SYNTH6K_DX12_INTERNAL_HPP

#include "synth6k/synth6k_dx12.h"
#include "s6k_shader_abi.h"

#include <dxgi1_6.h>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <memory>
#include <mutex>
#include <unordered_map>
#include <utility>
#include <vector>

namespace s6k::dx12 {

// =========================================================================
// Lightweight Zero-Warning COM Smart Pointer (no WRL/ATL dependency)
// =========================================================================
template <typename T>
class ComPtr {
public:
    ComPtr() noexcept = default;
    ComPtr(std::nullptr_t) noexcept {}
    explicit ComPtr(T* ptr) noexcept : ptr_(ptr) {}

    ComPtr(const ComPtr& other) noexcept : ptr_(other.ptr_) {
        if (ptr_) ptr_->AddRef();
    }
    ComPtr(ComPtr&& other) noexcept : ptr_(other.ptr_) {
        other.ptr_ = nullptr;
    }
    ~ComPtr() { reset(); }

    ComPtr& operator=(const ComPtr& other) noexcept {
        if (this != &other) {
            if (other.ptr_) other.ptr_->AddRef();
            if (ptr_) ptr_->Release();
            ptr_ = other.ptr_;
        }
        return *this;
    }
    ComPtr& operator=(ComPtr&& other) noexcept {
        if (this != &other) {
            if (ptr_) ptr_->Release();
            ptr_ = other.ptr_;
            other.ptr_ = nullptr;
        }
        return *this;
    }
    ComPtr& operator=(std::nullptr_t) noexcept {
        reset();
        return *this;
    }

    void reset(T* p = nullptr) noexcept {
        if (ptr_) ptr_->Release();
        ptr_ = p;
    }

    T* get() const noexcept { return ptr_; }
    T* operator->() const noexcept { return ptr_; }
    explicit operator bool() const noexcept { return ptr_ != nullptr; }

    T** put() noexcept {
        reset();
        return &ptr_;
    }

    void** put_void() noexcept {
        reset();
        return reinterpret_cast<void**>(&ptr_);
    }

    T* detach() noexcept {
        T* p = ptr_;
        ptr_ = nullptr;
        return p;
    }

    void attach(T* p) noexcept {
        reset();
        ptr_ = p;
    }

private:
    T* ptr_ = nullptr;
};

// =========================================================================
// Alignment & DX12 Subresource Math Helpers
// =========================================================================
constexpr uint64_t kCbvAlign       = D3D12_CONSTANT_BUFFER_DATA_PLACEMENT_ALIGNMENT; // 256
constexpr uint64_t kRowPitchAlign  = D3D12_TEXTURE_DATA_PITCH_ALIGNMENT;             // 256
constexpr uint64_t kTexOffsetAlign = D3D12_TEXTURE_DATA_PLACEMENT_ALIGNMENT;         // 512
constexpr uint64_t kZeroPrefixSize = 266240u; // Permanently zeroed prefix for CopyBufferRegion clears (>= 263,200 B S1 Bayer sub-hist, 4096 B aligned)

inline uint64_t align_up(uint64_t v, uint64_t a) noexcept {
    return (v + (a - 1u)) & ~(a - 1u);
}

inline uint32_t align_up_u32(uint32_t v, uint32_t a) noexcept {
    return (v + (a - 1u)) & ~(a - 1u);
}

inline bool is_power_of_two(uint32_t v) noexcept {
    return v != 0u && (v & (v - 1u)) == 0u;
}

inline uint32_t calc_mip_count(uint32_t w, uint32_t h) noexcept {
    uint32_t d = std::max(w, h);
    uint32_t m = 1u;
    while (d > 1u) {
        d >>= 1u;
        ++m;
    }
    return m;
}

inline uint32_t calc_subresource(uint32_t mip, uint32_t array_slice, uint32_t mip_levels) noexcept {
    // Exact D3D12CalcSubresource(mip, array_slice, 0, mip_levels, array_size) for plane 0:
    return mip + array_slice * mip_levels;
}

inline uint32_t div_ceil_u32(uint32_t a, uint32_t b) noexcept {
    return (a + b - 1u) / b;
}

// =========================================================================
// DXGI Format Helpers
// =========================================================================
inline bool is_bc_format(DXGI_FORMAT fmt) noexcept {
    switch (fmt) {
        case DXGI_FORMAT_BC5_TYPELESS:
        case DXGI_FORMAT_BC5_UNORM:
        case DXGI_FORMAT_BC5_SNORM:
        case DXGI_FORMAT_BC7_TYPELESS:
        case DXGI_FORMAT_BC7_UNORM:
        case DXGI_FORMAT_BC7_UNORM_SRGB:
            return true;
        default:
            return false;
    }
}

inline bool is_srgb_format(DXGI_FORMAT fmt) noexcept {
    return fmt == DXGI_FORMAT_R8G8B8A8_UNORM_SRGB || fmt == DXGI_FORMAT_BC7_UNORM_SRGB;
}

inline bool is_typeless_format(DXGI_FORMAT fmt) noexcept {
    switch (fmt) {
        case DXGI_FORMAT_R8G8B8A8_TYPELESS:
        case DXGI_FORMAT_R8G8_TYPELESS:
        case DXGI_FORMAT_R16G16_TYPELESS:
        case DXGI_FORMAT_R16G16B16A16_TYPELESS:
        case DXGI_FORMAT_BC5_TYPELESS:
        case DXGI_FORMAT_BC7_TYPELESS:
            return true;
        default:
            return false;
    }
}

inline DXGI_FORMAT concrete_copy_format(DXGI_FORMAT fmt) noexcept {
    switch (fmt) {
        case DXGI_FORMAT_BC7_TYPELESS:
        case DXGI_FORMAT_BC7_UNORM:
        case DXGI_FORMAT_BC7_UNORM_SRGB:
            return DXGI_FORMAT_BC7_UNORM;
        case DXGI_FORMAT_BC5_TYPELESS:
        case DXGI_FORMAT_BC5_UNORM:
            return DXGI_FORMAT_BC5_UNORM;
        case DXGI_FORMAT_R8G8B8A8_TYPELESS:
        case DXGI_FORMAT_R8G8B8A8_UNORM:
        case DXGI_FORMAT_R8G8B8A8_UNORM_SRGB:
            return DXGI_FORMAT_R8G8B8A8_UNORM;
        case DXGI_FORMAT_R8G8_TYPELESS:
        case DXGI_FORMAT_R8G8_UNORM:
            return DXGI_FORMAT_R8G8_UNORM;
        case DXGI_FORMAT_R16G16_TYPELESS:
        case DXGI_FORMAT_R16G16_UNORM:
            return DXGI_FORMAT_R16G16_UNORM;
        case DXGI_FORMAT_R16G16B16A16_TYPELESS:
        case DXGI_FORMAT_R16G16B16A16_FLOAT:
            return DXGI_FORMAT_R16G16B16A16_FLOAT;
        default:
            return fmt;
    }
}

inline uint32_t format_bytes_per_unit(DXGI_FORMAT concrete_fmt) noexcept {
    switch (concrete_fmt) {
        case DXGI_FORMAT_R8G8_UNORM:          return 2u;
        case DXGI_FORMAT_R8G8B8A8_UNORM:      return 4u;
        case DXGI_FORMAT_R16G16_UNORM:        return 4u;
        case DXGI_FORMAT_R16G16B16A16_FLOAT:  return 8u;
        case DXGI_FORMAT_BC5_UNORM:           return 16u; // per 4x4 block
        case DXGI_FORMAT_BC7_UNORM:           return 16u; // per 4x4 block
        default:                              return 0u;
    }
}

// Exact HLSL StructuredBuffer / RWStructuredBuffer element stride for every Phase-1 kernel binding
inline uint32_t hlsl_buffer_stride_bytes(s6k_kernel_id_t kernel_id, uint32_t reg_class, uint32_t reg_index) noexcept {
    if (reg_class == S6K_DX12_REG_SRV) {
        // Every Phase-1 SRV_BUFFER is StructuredBuffer<float4> (16 bytes).
        return 16u;
    }
    if (reg_class == S6K_DX12_REG_UAV) {
        switch (kernel_id) {
            case S6K_KERNEL_ALPHA_HIST:
            case S6K_KERNEL_DETAIL_PACK_NORMAL_BUF:
            case S6K_KERNEL_DETAIL_PACK_NORMAL16_STATE:
            case S6K_KERNEL_DETAIL_PACK_SCALAR_BUF:
                return 4u; // RWStructuredBuffer<uint>
            case S6K_KERNEL_ALPHA_SOLVE:
                // u5 = alphaHist (uint -> 4 B), u6 = alphaScale (float4 -> 16 B)
                return (reg_index == 5u) ? 4u : 16u;
            case S6K_KERNEL_ALPHA_APPLY:
            case S6K_KERNEL_ENCODE_BCN_PAIR:
            case S6K_KERNEL_ENCODE_BCN_EXT:
            case S6K_KERNEL_ENCODE_ASTC_PAIR:
                return 16u; // RWStructuredBuffer<uint4> or RWStructuredBuffer<float4>
            default:
                return 16u;
        }
    }
    return 16u;
}

inline s6k_status hresult_to_status(HRESULT hr) noexcept {
    if (SUCCEEDED(hr)) return S6K_OK;
    if (hr == DXGI_ERROR_DEVICE_REMOVED || hr == DXGI_ERROR_DEVICE_RESET || hr == DXGI_ERROR_DEVICE_HUNG) {
        return S6K_ERR_DEVICE_LOST;
    }
    if (hr == E_OUTOFMEMORY) {
        return S6K_ERR_OUT_OF_DEVICE_MEMORY;
    }
    if (hr == E_INVALIDARG) {
        return S6K_ERR_INVALID_ARG;
    }
    return S6K_ERR_API_FAILURE;
}

// =========================================================================
// 4-Bucket VRAM Ledger (Context-Scoped + Global Atomic Mirror)
// =========================================================================
enum class VramBucket : uint8_t {
    ResidentTexture = 0,
    RetainedScratch = 1,
    Transient       = 2
};

struct VramLedger {
    std::atomic<uint64_t> resident_textures_bytes{0};
    std::atomic<uint64_t> retained_scratch_bytes{0};
    std::atomic<uint64_t> transient_live_bytes{0};
    std::atomic<uint64_t> non_resident_live_bytes{0};
    std::atomic<uint64_t> transient_peak_bytes{0}; /* Peak non-resident (retained_scratch + transient; matches Vulkan) */
    std::atomic<uint64_t> total_peak_bytes{0};     /* Peak of ALL live GPU bytes (resident + retained_scratch + transient) */
    std::atomic<uint64_t> live_bytes{0};
    std::atomic<uint64_t> live_alloc_count{0};

    void on_alloc(VramBucket bucket, uint64_t bytes) noexcept {
        switch (bucket) {
            case VramBucket::ResidentTexture: resident_textures_bytes.fetch_add(bytes, std::memory_order_relaxed); break;
            case VramBucket::RetainedScratch: retained_scratch_bytes.fetch_add(bytes, std::memory_order_relaxed); break;
            case VramBucket::Transient:       transient_live_bytes.fetch_add(bytes, std::memory_order_relaxed); break;
        }
        const uint64_t now_live = live_bytes.fetch_add(bytes, std::memory_order_relaxed) + bytes;
        live_alloc_count.fetch_add(1u, std::memory_order_relaxed);
        uint64_t cur_total_peak = total_peak_bytes.load(std::memory_order_relaxed);
        while (now_live > cur_total_peak &&
               !total_peak_bytes.compare_exchange_weak(cur_total_peak, now_live, std::memory_order_relaxed)) {}

        if (bucket != VramBucket::ResidentTexture) {
            const uint64_t now_nonres = non_resident_live_bytes.fetch_add(bytes, std::memory_order_relaxed) + bytes;
            uint64_t cur_trans_peak = transient_peak_bytes.load(std::memory_order_relaxed);
            while (now_nonres > cur_trans_peak &&
                   !transient_peak_bytes.compare_exchange_weak(cur_trans_peak, now_nonres, std::memory_order_relaxed)) {}
        }
    }

    void on_free(VramBucket bucket, uint64_t bytes) noexcept {
        switch (bucket) {
            case VramBucket::ResidentTexture: resident_textures_bytes.fetch_sub(bytes, std::memory_order_relaxed); break;
            case VramBucket::RetainedScratch: retained_scratch_bytes.fetch_sub(bytes, std::memory_order_relaxed); break;
            case VramBucket::Transient:       transient_live_bytes.fetch_sub(bytes, std::memory_order_relaxed); break;
        }
        if (bucket != VramBucket::ResidentTexture) {
            non_resident_live_bytes.fetch_sub(bytes, std::memory_order_relaxed);
        }
        live_bytes.fetch_sub(bytes, std::memory_order_relaxed);
        live_alloc_count.fetch_sub(1u, std::memory_order_relaxed);
    }

    uint64_t total_peak() const noexcept {
        return total_peak_bytes.load(std::memory_order_relaxed);
    }

    void snapshot(s6k_dx12_vram_stats* out) const noexcept {
        if (!out) return;
        out->struct_size             = sizeof(s6k_dx12_vram_stats);
        out->resident_textures_bytes = resident_textures_bytes.load(std::memory_order_relaxed);
        out->retained_scratch_bytes  = retained_scratch_bytes.load(std::memory_order_relaxed);
        out->transient_live_bytes    = transient_live_bytes.load(std::memory_order_relaxed);
        out->transient_peak_bytes    = transient_peak_bytes.load(std::memory_order_relaxed);
        out->post_dispose_live_bytes = live_bytes.load(std::memory_order_relaxed);
        out->live_allocation_count   = live_alloc_count.load(std::memory_order_relaxed);
    }
};

VramLedger& global_vram_ledger() noexcept;

// RAII GPU Resource Wrapper that guarantees exact VRAM ledger accounting
struct TrackedResource {
    ComPtr<ID3D12Resource> res;
    VramLedger*            ctx_ledger = nullptr;
    VramBucket             bucket     = VramBucket::RetainedScratch;
    uint64_t               gpu_bytes  = 0u;
    uint64_t               size_bytes = 0u; // Logical byte size (for buffers)
    DXGI_FORMAT            format     = DXGI_FORMAT_UNKNOWN;
    uint32_t               width      = 0u;
    uint32_t               height     = 0u;
    uint32_t               mip_levels = 1u;
    uint32_t               array_size = 1u;
    std::vector<D3D12_RESOURCE_STATES> subresource_states;

    TrackedResource() = default;
    ~TrackedResource() { reset(); }

    TrackedResource(const TrackedResource&) = delete;
    TrackedResource& operator=(const TrackedResource&) = delete;

    TrackedResource(TrackedResource&& other) noexcept { *this = std::move(other); }
    TrackedResource& operator=(TrackedResource&& other) noexcept {
        if (this != &other) {
            reset();
            res                = std::move(other.res);
            ctx_ledger         = other.ctx_ledger;
            bucket             = other.bucket;
            gpu_bytes          = other.gpu_bytes;
            size_bytes         = other.size_bytes;
            format             = other.format;
            width              = other.width;
            height             = other.height;
            mip_levels         = other.mip_levels;
            array_size         = other.array_size;
            subresource_states = std::move(other.subresource_states);
            other.ctx_ledger   = nullptr;
            other.gpu_bytes    = 0u;
            other.size_bytes   = 0u;
            other.width        = 0u;
            other.height       = 0u;
            other.mip_levels   = 1u;
            other.array_size   = 1u;
        }
        return *this;
    }

    void reset() noexcept {
        if (res) {
            res.reset();
            if (gpu_bytes > 0u) {
                if (ctx_ledger) ctx_ledger->on_free(bucket, gpu_bytes);
                global_vram_ledger().on_free(bucket, gpu_bytes);
            }
        }
        ctx_ledger = nullptr;
        gpu_bytes  = 0u;
        size_bytes = 0u;
        format     = DXGI_FORMAT_UNKNOWN;
        width      = 0u;
        height     = 0u;
        mip_levels = 1u;
        array_size = 1u;
        subresource_states.clear();
    }

    explicit operator bool() const noexcept { return static_cast<bool>(res); }
    ID3D12Resource* get() const noexcept { return res.get(); }

    uint32_t subresource_count() const noexcept {
        return mip_levels * array_size;
    }

    D3D12_RESOURCE_STATES state_of(uint32_t subres) const noexcept {
        return (subres < subresource_states.size()) ? subresource_states[subres] : D3D12_RESOURCE_STATE_COMMON;
    }

    void set_state(uint32_t subres, D3D12_RESOURCE_STATES st) noexcept {
        if (subres < subresource_states.size()) {
            subresource_states[subres] = st;
        }
    }
};

// =========================================================================
// Per-Recording Barrier Batcher (Explicit Subresource Tracking + UAV Barriers)
// =========================================================================
class BarrierBatch {
public:
    void transition(TrackedResource& tr, uint32_t subres, D3D12_RESOURCE_STATES target_state) {
        const D3D12_RESOURCE_STATES before = tr.state_of(subres);
        if (before == target_state) {
            if (target_state == D3D12_RESOURCE_STATE_UNORDERED_ACCESS) {
                uav(tr.get());
            }
            return;
        }
        D3D12_RESOURCE_BARRIER b{};
        b.Type                   = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
        b.Flags                  = D3D12_RESOURCE_BARRIER_FLAG_NONE;
        b.Transition.pResource   = tr.get();
        b.Transition.Subresource = subres;
        b.Transition.StateBefore = before;
        b.Transition.StateAfter  = target_state;
        barriers_.push_back(b);
        tr.set_state(subres, target_state);
    }

    void transition_all_mips_and_layers(TrackedResource& tr, D3D12_RESOURCE_STATES target_state) {
        const uint32_t n = tr.subresource_count();
        for (uint32_t s = 0u; s < n; ++s) {
            transition(tr, s, target_state);
        }
    }

    void transition_raw(ID3D12Resource* res, uint32_t subres, D3D12_RESOURCE_STATES before, D3D12_RESOURCE_STATES after) {
        if (before == after) {
            if (after == D3D12_RESOURCE_STATE_UNORDERED_ACCESS) {
                uav(res);
            }
            return;
        }
        D3D12_RESOURCE_BARRIER b{};
        b.Type                   = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
        b.Flags                  = D3D12_RESOURCE_BARRIER_FLAG_NONE;
        b.Transition.pResource   = res;
        b.Transition.Subresource = subres;
        b.Transition.StateBefore = before;
        b.Transition.StateAfter  = after;
        barriers_.push_back(b);
    }

    void uav(ID3D12Resource* res) {
        D3D12_RESOURCE_BARRIER b{};
        b.Type          = D3D12_RESOURCE_BARRIER_TYPE_UAV;
        b.Flags         = D3D12_RESOURCE_BARRIER_FLAG_NONE;
        b.UAV.pResource = res;
        barriers_.push_back(b);
    }

    void flush(ID3D12GraphicsCommandList* cmd) {
        if (!barriers_.empty()) {
            cmd->ResourceBarrier(static_cast<UINT>(barriers_.size()), barriers_.data());
            barriers_.clear();
        }
    }

private:
    std::vector<D3D12_RESOURCE_BARRIER> barriers_;
};

// =========================================================================
// Resource Creation Helpers (implemented in s6k_dx12_context.cpp)
// =========================================================================
s6k_status create_buffer_resource(
    s6k_dx12_context*     ctx,
    D3D12_HEAP_TYPE       heap_type,
    uint64_t              byte_size,
    D3D12_RESOURCE_FLAGS  flags,
    D3D12_RESOURCE_STATES initial_state,
    VramBucket            bucket,
    const wchar_t*        debug_name,
    TrackedResource&      out_res
);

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
);

// Standalone synchronous command submission helper (standalone context ONLY)
s6k_status standalone_begin_cmd(s6k_dx12_context* ctx, ID3D12GraphicsCommandList** out_cmd);
s6k_status standalone_end_and_wait(s6k_dx12_context* ctx);

// Descriptor heap cursor + descriptor view writers (implemented in s6k_dx12_scratch.cpp)
struct DescriptorTableCursor {
    ID3D12Device*             device       = nullptr;
    D3D12_CPU_DESCRIPTOR_HANDLE cpu_base{};
    D3D12_GPU_DESCRIPTOR_HANDLE gpu_base{};
    uint32_t                  inc_size     = 0u;
    uint32_t                  base_slot    = 0u;
    uint32_t                  slot_count   = 0u;
    uint32_t                  cursor       = 0u;

    D3D12_CPU_DESCRIPTOR_HANDLE cpu_at(uint32_t slot) const noexcept {
        D3D12_CPU_DESCRIPTOR_HANDLE h = cpu_base;
        h.ptr += static_cast<SIZE_T>(base_slot + slot) * static_cast<SIZE_T>(inc_size);
        return h;
    }

    D3D12_GPU_DESCRIPTOR_HANDLE gpu_at(uint32_t slot) const noexcept {
        D3D12_GPU_DESCRIPTOR_HANDLE h = gpu_base;
        h.ptr += static_cast<UINT64>(base_slot + slot) * static_cast<UINT64>(inc_size);
        return h;
    }
};

void write_srv_tex2d(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    mip_level,
    uint32_t                    mip_count = 1u
);

void write_srv_tex2d_slice(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    mip_level,
    uint32_t                    array_slice,
    uint32_t                    array_size
);

void write_srv_tex2d_array(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    first_slice,
    uint32_t                    slice_count,
    uint32_t                    mip_level = 0u
);

void write_uav_tex2d(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    mip_level
);

void write_uav_tex2d_array(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    DXGI_FORMAT                 concrete_fmt,
    uint32_t                    first_slice,
    uint32_t                    slice_count,
    uint32_t                    mip_level = 0u
);

void write_srv_buffer(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    uint64_t                    byte_offset,
    uint64_t                    byte_size,
    uint32_t                    stride_bytes
);

void write_uav_buffer(
    ID3D12Device*               device,
    D3D12_CPU_DESCRIPTOR_HANDLE dst,
    ID3D12Resource*             res,
    uint64_t                    byte_offset,
    uint64_t                    byte_size,
    uint32_t                    stride_bytes
);

// Verified CopyTextureRegion (verifies against ID3D12Device::GetCopyableFootprints)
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
);

// Zero-clear buffer via CopyBufferRegion from scratch's permanently zeroed upload prefix (ZERO second CPU UAV heap!)
void record_zero_clear_buffer(
    ID3D12GraphicsCommandList* cmd,
    s6k_dx12_frame_scratch*    scratch,
    BarrierBatch&              barriers,
    TrackedResource&           dst_buf,
    uint64_t                   dst_offset,
    uint64_t                   byte_size
);

// Upload arena & retained resource pool management (implemented in s6k_dx12_scratch.cpp)
s6k_status scratch_ensure_upload_capacity(s6k_dx12_frame_scratch* scratch, uint64_t additional_bytes);
s6k_status scratch_alloc_upload(
    s6k_dx12_frame_scratch*    scratch,
    uint64_t                   size,
    uint64_t                   alignment,
    uint64_t*                  out_offset,
    uint8_t**                  out_cpu_ptr,
    D3D12_GPU_VIRTUAL_ADDRESS* out_gpu_va
);

s6k_status scratch_acquire_buffer(
    s6k_dx12_frame_scratch* scratch,
    uint64_t                pool_key,
    uint64_t                min_bytes,
    D3D12_RESOURCE_FLAGS    flags,
    const wchar_t*          debug_name,
    TrackedResource**       out_res
);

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
);

s6k_status scratch_ensure_standalone_heap(
    s6k_dx12_frame_scratch* scratch,
    uint32_t                min_slots,
    ID3D12DescriptorHeap**  out_heap
);

} // namespace s6k::dx12

// =========================================================================
// Concrete C-ABI Opaque Struct Definitions
// =========================================================================
struct s6k_dx12_context {
    s6k::dx12::ComPtr<IDXGIFactory4>             factory;
    s6k::dx12::ComPtr<ID3D12Device>              device;
    s6k::dx12::ComPtr<ID3D12InfoQueue>           info_queue;
    s6k::dx12::ComPtr<ID3D12CommandQueue>        standalone_queue;
    s6k::dx12::ComPtr<ID3D12CommandAllocator>    standalone_alloc;
    s6k::dx12::ComPtr<ID3D12GraphicsCommandList> standalone_cmd;
    s6k::dx12::ComPtr<ID3D12Fence>               standalone_fence;
    HANDLE                                       standalone_fence_event = nullptr;
    uint64_t                                     standalone_fence_val   = 0u;
    uint32_t                                     device_lost            = 0u;
    std::mutex                                   standalone_mutex;

    s6k_dx12_caps                                caps{};
    s6k_dx12_adapter_identity                    identity{};
    mutable std::mutex                           fault_mutex;
    char                                         last_fault_info[2048]{};
    uint32_t                                     last_removed_hr        = 0u;
    s6k::dx12::VramLedger                        ledger;

    // Immutable thread-safe root signatures & all 33/33 compute PSOs
    s6k::dx12::ComPtr<ID3D12RootSignature>       root_sigs[S6K_DX12_PSO_COUNT];
    s6k::dx12::ComPtr<ID3D12PipelineState>       psos[S6K_DX12_PSO_COUNT];

    // Immutable 1x1 dummy resources (created once, read-only SRV or sink UAV)
    s6k::dx12::TrackedResource                   dummy_tex2d_rgba8;
    s6k::dx12::TrackedResource                   dummy_tex2d_array_rgba8;
    s6k::dx12::TrackedResource                   dummy_tex2d_array_rgba16f;
    s6k::dx12::TrackedResource                   dummy_uav_tex2d_rgba8;
    s6k::dx12::TrackedResource                   dummy_srv_buf_16;
    s6k::dx12::TrackedResource                   dummy_uav_buf_16;
    s6k::dx12::TrackedResource                   dummy_uav_buf_4;
};

struct s6k_dx12_frame_scratch {
    s6k_dx12_context*          ctx = nullptr;

    // Growable linear UPLOAD arena (first kZeroPrefixSize bytes permanently 0 for CopyBufferRegion clears!)
    s6k::dx12::TrackedResource upload_arena;
    uint8_t*                   upload_mapped   = nullptr;
    uint64_t                   upload_capacity = 0u;
    uint64_t                   upload_used     = 0u; // Relative to kZeroPrefixSize

    // Linear descriptor cursor persisted across consecutive record_bake() calls until frame_scratch_reset()
    uint32_t                   descriptors_used = 0u;

    // Role-keyed retained GPU scratch resources (reused across frames, never destroyed mid-command-list!)
    std::unordered_map<uint64_t, std::unique_ptr<s6k::dx12::TrackedResource>> retained_pool;

    // Resources replaced mid-frame (while prior recorded commands may still reference them);
    // released safely on s6k_dx12_frame_scratch_reset() / destroy().
    std::vector<s6k::dx12::TrackedResource> retired_in_flight;

    // Standalone descriptor heap cached for s6k_dx12_submit_bake convenience only
    s6k::dx12::ComPtr<ID3D12DescriptorHeap> standalone_heap;
    uint32_t                                standalone_heap_capacity = 0u;
};

struct s6k_dx12_material {
    s6k_dx12_context*          ctx = nullptr;
    s6k::dx12::TrackedResource tex[S6K_DX12_GLTF_MAX_SLOTS];
    DXGI_FORMAT                resource_format[S6K_DX12_GLTF_MAX_SLOTS]{};
    DXGI_FORMAT                srv_format_linear[S6K_DX12_GLTF_MAX_SLOTS]{};
    DXGI_FORMAT                srv_format_srgb[S6K_DX12_GLTF_MAX_SLOTS]{};
    uint32_t                   slot_present_mask  = 0u;
    uint32_t                   texture_count      = 0u;
    uint32_t                   array_size         = 1u;
    uint8_t                    channel_mask       = 0u;
    uint8_t                    emissive_mode      = 0u;
    float                      alpha_cutoff       = 0.5f;
    float                      emissive_intensity = 0.0f;
    s6k::dx12::TrackedResource meso_tex;
    uint32_t                   has_meso           = 0u;
    uint32_t                   meso_width         = 0u;
    uint32_t                   meso_height        = 0u;
    float                      meso_tile_mm       = 0.0f;
    float                      meso_normal_range  = 0.0f;
};

#endif /* SYNTH6K_DX12_INTERNAL_HPP */
