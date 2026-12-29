/*
 * Synth-6K v7.0 Native SDK — DirectX 12 Context, Root Signatures & 33/33 PSOs
 * (native/src/dx12/s6k_dx12_context.cpp)
 */

#include "s6k_dx12_internal.hpp"
#include "s6k_embedded_dxil.inc"

#include <cctype>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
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

static bool ascii_icontains(const char* haystack, const char* needle) noexcept {
    if (!haystack || !needle || needle[0] == '\0') return false;
    const size_t nlen = std::strlen(needle);
    for (const char* p = haystack; *p != '\0'; ++p) {
        size_t i = 0u;
        while (i < nlen && p[i] != '\0') {
            const int ca = std::tolower(static_cast<unsigned char>(p[i]));
            const int cb = std::tolower(static_cast<unsigned char>(needle[i]));
            if (ca != cb) break;
            ++i;
        }
        if (i == nlen) return true;
    }
    return false;
}

static bool parse_hex_pair(const char* sel, uint32_t* out_vendor, uint32_t* out_device) noexcept {
    if (!sel || !out_vendor || !out_device) return false;
    const char* colon = std::strchr(sel, ':');
    if (!colon || colon == sel || colon[1] == '\0') return false;
    char vbuf[32]{};
    const size_t vlen = static_cast<size_t>(colon - sel);
    if (vlen >= sizeof(vbuf)) return false;
    std::memcpy(vbuf, sel, vlen);
    vbuf[vlen] = '\0';
    char* end_v = nullptr;
    char* end_d = nullptr;
    const unsigned long v = std::strtoul(vbuf, &end_v, 16);
    const unsigned long d = std::strtoul(colon + 1, &end_d, 16);
    if (!end_v || *end_v != '\0' || !end_d || *end_d != '\0') return false;
    *out_vendor = static_cast<uint32_t>(v);
    *out_device = static_cast<uint32_t>(d);
    return true;
}

static bool parse_decimal_index(const char* sel, uint32_t* out_idx) noexcept {
    if (!sel || !out_idx || sel[0] < '0' || sel[0] > '9') return false;
    char* end = nullptr;
    const unsigned long v = std::strtoul(sel, &end, 10);
    if (!end || *end != '\0' || v > 0xFFFFul) return false;
    *out_idx = static_cast<uint32_t>(v);
    return true;
}

static bool dx12_adapter_matches_selector(
    uint32_t                 valid_index,
    const DXGI_ADAPTER_DESC1& ad,
    const char*              utf8_name,
    const char*              selector
) noexcept {
    if (!selector || selector[0] == '\0') return true;
    uint32_t want_idx = 0u;
    if (parse_decimal_index(selector, &want_idx)) {
        return valid_index == want_idx;
    }
    uint32_t want_vid = 0u;
    uint32_t want_did = 0u;
    if (parse_hex_pair(selector, &want_vid, &want_did)) {
        return ad.VendorId == want_vid && ad.DeviceId == want_did;
    }
    return ascii_icontains(utf8_name, selector);
}

static void populate_adapter_identity(
    IDXGIAdapter1*            adapter,
    const DXGI_ADAPTER_DESC1& ad_desc,
    s6k_dx12_adapter_identity* out_id
) noexcept {
    if (!out_id) return;
    out_id->struct_size = sizeof(s6k_dx12_adapter_identity);
    out_id->vendor_id   = static_cast<uint32_t>(ad_desc.VendorId);
    out_id->device_id   = static_cast<uint32_t>(ad_desc.DeviceId);
    out_id->subsys_id   = static_cast<uint32_t>(ad_desc.SubSysId);
    out_id->revision    = static_cast<uint32_t>(ad_desc.Revision);
    out_id->luid_low    = static_cast<uint32_t>(ad_desc.AdapterLuid.LowPart);
    out_id->luid_high   = static_cast<int32_t>(ad_desc.AdapterLuid.HighPart);

    const bool is_warp = (ad_desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) != 0u;
    LARGE_INTEGER umd_ver{};
    if (adapter && SUCCEEDED(adapter->CheckInterfaceSupport(__uuidof(IDXGIDevice), &umd_ver)) && umd_ver.QuadPart != 0) {
        const uint64_t q = static_cast<uint64_t>(umd_ver.QuadPart);
        const unsigned p0 = static_cast<unsigned>((q >> 48u) & 0xFFFFu);
        const unsigned p1 = static_cast<unsigned>((q >> 32u) & 0xFFFFu);
        const unsigned p2 = static_cast<unsigned>((q >> 16u) & 0xFFFFu);
        const unsigned p3 = static_cast<unsigned>(q & 0xFFFFu);
        std::snprintf(out_id->driver_version, sizeof(out_id->driver_version), "%u.%u.%u.%u", p0, p1, p2, p3);
    } else {
        std::snprintf(out_id->driver_version, sizeof(out_id->driver_version), "%s", is_warp ? "WARP" : "WDDM");
    }
}

static void append_fmt(char* buf, size_t cap, size_t& pos, const char* fmt, ...) noexcept {
    if (!buf || cap == 0u || pos >= cap - 1u) return;
    va_list ap;
    va_start(ap, fmt);
    const int n = std::vsnprintf(buf + pos, cap - pos, fmt, ap);
    va_end(ap);
    if (n > 0) {
        const size_t avail = cap - 1u - pos;
        pos += (static_cast<size_t>(n) < avail) ? static_cast<size_t>(n) : avail;
    }
}

static void capture_dx12_fault_info(
    s6k_dx12_context* ctx,
    const char*       phase,
    DWORD             wait_rc,
    DWORD             win32_err,
    uint32_t          timeout_ms,
    uint64_t          completed_val,
    uint64_t          target_val,
    HRESULT           op_hr
) noexcept {
    if (!ctx) return;
    std::lock_guard<std::mutex> lock(ctx->fault_mutex);

    const HRESULT removed_hr = ctx->device ? ctx->device->GetDeviceRemovedReason() : S_OK;
    ctx->last_removed_hr = static_cast<uint32_t>(removed_hr);

    size_t pos = 0u;
    ctx->last_fault_info[0] = '\0';

    const char* wait_name = "NONE";
    if (wait_rc == WAIT_OBJECT_0)     wait_name = "WAIT_OBJECT_0";
    else if (wait_rc == WAIT_TIMEOUT) wait_name = "WAIT_TIMEOUT";
    else if (wait_rc == WAIT_FAILED)  wait_name = "WAIT_FAILED";
    else if (wait_rc == WAIT_ABANDONED) wait_name = "WAIT_ABANDONED";

    append_fmt(
        ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
        "phase=%s op_hr=0x%08X removed_hr=0x%08X wait=%s",
        phase ? phase : "unknown",
        static_cast<unsigned>(op_hr),
        static_cast<unsigned>(removed_hr),
        wait_name
    );
    if (wait_rc == WAIT_FAILED) {
        append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
            " win32_err=%lu", static_cast<unsigned long>(win32_err));
    }
    if (target_val != 0u || timeout_ms != 0u) {
        append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
            " timeout_ms=%u completed=%llu target=%llu",
            timeout_ms,
            static_cast<unsigned long long>(completed_val),
            static_cast<unsigned long long>(target_val));
    }

    if (FAILED(removed_hr) && ctx->device) {
#ifdef __ID3D12DeviceRemovedExtendedData1_INTERFACE_DEFINED__
        ComPtr<ID3D12DeviceRemovedExtendedData1> dred1;
        if (SUCCEEDED(ctx->device->QueryInterface(IID_PPV_ARGS(dred1.put())))) {
            D3D12_DRED_AUTO_BREADCRUMBS_OUTPUT1 bc_out{};
            if (SUCCEEDED(dred1->GetAutoBreadcrumbsOutput1(&bc_out))) {
                uint32_t node_idx = 0u;
                for (const D3D12_AUTO_BREADCRUMB_NODE1* n = bc_out.pHeadAutoBreadcrumbNode;
                     n != nullptr && node_idx < 6u;
                     n = n->pNext, ++node_idx) {
                    char cl_name[128]{};
                    if (n->pCommandListDebugNameA && n->pCommandListDebugNameA[0] != '\0') {
                        std::snprintf(cl_name, sizeof(cl_name), "%s", n->pCommandListDebugNameA);
                    } else if (n->pCommandListDebugNameW && n->pCommandListDebugNameW[0] != L'\0') {
                        wide_to_utf8(n->pCommandListDebugNameW, cl_name, sizeof(cl_name));
                    } else {
                        std::snprintf(cl_name, sizeof(cl_name), "cmd#%u", node_idx);
                    }
                    const uint32_t last_bc = n->pLastBreadcrumbValue ? *n->pLastBreadcrumbValue : 0u;
                    append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
                        " | DRED_BC[%u] cl=%s completed=%u/%u",
                        node_idx, cl_name, last_bc, static_cast<unsigned>(n->BreadcrumbCount));
                    if (n->pCommandHistory && n->BreadcrumbCount > 0u) {
                        if (last_bc > 0u && last_bc <= n->BreadcrumbCount) {
                            append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
                                " last_op=%d", static_cast<int>(n->pCommandHistory[last_bc - 1u]));
                        }
                        if (last_bc < n->BreadcrumbCount) {
                            append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
                                " next_op=%d", static_cast<int>(n->pCommandHistory[last_bc]));
                        }
                    }
                }
            }
            D3D12_DRED_PAGE_FAULT_OUTPUT1 pf_out{};
            if (SUCCEEDED(dred1->GetPageFaultAllocationOutput1(&pf_out)) && pf_out.PageFaultVA != 0u) {
                append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
                    " | DRED_PF va=0x%016llX", static_cast<unsigned long long>(pf_out.PageFaultVA));
                uint32_t aidx = 0u;
                for (const D3D12_DRED_ALLOCATION_NODE1* a = pf_out.pHeadExistingAllocationNode;
                     a != nullptr && aidx < 4u; a = a->pNext, ++aidx) {
                    char aname[96]{};
                    if (a->ObjectNameA && a->ObjectNameA[0] != '\0') {
                        std::snprintf(aname, sizeof(aname), "%s", a->ObjectNameA);
                    } else if (a->ObjectNameW && a->ObjectNameW[0] != L'\0') {
                        wide_to_utf8(a->ObjectNameW, aname, sizeof(aname));
                    } else {
                        std::snprintf(aname, sizeof(aname), "unnamed");
                    }
                    append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
                        " live[%u]=%s(type=%d)", aidx, aname, static_cast<int>(a->AllocationType));
                }
                aidx = 0u;
                for (const D3D12_DRED_ALLOCATION_NODE1* a = pf_out.pHeadRecentFreedAllocationNode;
                     a != nullptr && aidx < 4u; a = a->pNext, ++aidx) {
                    char aname[96]{};
                    if (a->ObjectNameA && a->ObjectNameA[0] != '\0') {
                        std::snprintf(aname, sizeof(aname), "%s", a->ObjectNameA);
                    } else if (a->ObjectNameW && a->ObjectNameW[0] != L'\0') {
                        wide_to_utf8(a->ObjectNameW, aname, sizeof(aname));
                    } else {
                        std::snprintf(aname, sizeof(aname), "unnamed");
                    }
                    append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
                        " freed[%u]=%s(type=%d)", aidx, aname, static_cast<int>(a->AllocationType));
                }
            }
        }
#elif defined(__ID3D12DeviceRemovedExtendedData_INTERFACE_DEFINED__)
        ComPtr<ID3D12DeviceRemovedExtendedData> dred0;
        if (SUCCEEDED(ctx->device->QueryInterface(IID_PPV_ARGS(dred0.put())))) {
            D3D12_DRED_AUTO_BREADCRUMBS_OUTPUT bc_out{};
            if (SUCCEEDED(dred0->GetAutoBreadcrumbsOutput(&bc_out)) && bc_out.pHeadAutoBreadcrumbNode) {
                const D3D12_AUTO_BREADCRUMB_NODE* n = bc_out.pHeadAutoBreadcrumbNode;
                const uint32_t last_bc = n->pLastBreadcrumbValue ? *n->pLastBreadcrumbValue : 0u;
                append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
                    " | DRED_BC completed=%u/%u", last_bc, static_cast<unsigned>(n->BreadcrumbCount));
            }
            D3D12_DRED_PAGE_FAULT_OUTPUT pf_out{};
            if (SUCCEEDED(dred0->GetPageFaultAllocationOutput(&pf_out)) && pf_out.PageFaultVA != 0u) {
                append_fmt(ctx->last_fault_info, sizeof(ctx->last_fault_info), pos,
                    " | DRED_PF va=0x%016llX", static_cast<unsigned long long>(pf_out.PageFaultVA));
            }
        }
#endif
    }
}

struct FenceWaitDetail {
    DWORD    wait_rc       = WAIT_OBJECT_0;
    DWORD    win32_err     = 0u;
    uint64_t completed_val = 0u;
    HRESULT  op_hr         = S_OK;
};

static s6k_status wait_fence_detailed(
    ID3D12Device*    device,
    ID3D12Fence*     fence,
    HANDLE           fence_event,
    uint64_t         target_value,
    uint32_t         timeout_ms,
    FenceWaitDetail* out_detail
) noexcept {
    FenceWaitDetail det{};
    if (!fence || !fence_event || target_value == UINT64_MAX) {
        if (out_detail) *out_detail = det;
        return S6K_ERR_INVALID_ARG;
    }

    const uint64_t done_before = fence->GetCompletedValue();
    det.completed_val = done_before;
    if (done_before == UINT64_MAX || (device && FAILED(device->GetDeviceRemovedReason()))) {
        if (out_detail) *out_detail = det;
        return S6K_ERR_DEVICE_LOST;
    }

    if (done_before < target_value) {
        const HRESULT hr = fence->SetEventOnCompletion(target_value, fence_event);
        det.op_hr = hr;
        if (FAILED(hr)) {
            if (out_detail) *out_detail = det;
            return hresult_to_status(hr);
        }
        const DWORD wait_rc = WaitForSingleObject(fence_event, static_cast<DWORD>(timeout_ms));
        det.wait_rc = wait_rc;
        if (wait_rc != WAIT_OBJECT_0) {
            if (wait_rc == WAIT_FAILED) {
                det.win32_err = GetLastError();
            }
            const uint64_t done_now = fence->GetCompletedValue();
            det.completed_val = done_now;
            const HRESULT removed_hr = device ? device->GetDeviceRemovedReason() : S_OK;
            if (out_detail) *out_detail = det;
            if (done_now == UINT64_MAX || FAILED(removed_hr)) {
                return S6K_ERR_DEVICE_LOST;
            }
            if (wait_rc == WAIT_TIMEOUT) {
                return S6K_ERR_TIMEOUT;
            }
            return S6K_ERR_API_FAILURE;
        }
        const uint64_t done_after = fence->GetCompletedValue();
        det.completed_val = done_after;
        if (done_after == UINT64_MAX || (device && FAILED(device->GetDeviceRemovedReason()))) {
            if (out_detail) *out_detail = det;
            return S6K_ERR_DEVICE_LOST;
        }
        if (done_after < target_value) {
            if (out_detail) *out_detail = det;
            return S6K_ERR_API_FAILURE;
        }
    }
    if (out_detail) *out_detail = det;
    return S6K_OK;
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
        capture_dx12_fault_info(ctx, "begin_cmd", 0u, 0u, 0u, 0u, 0u, S_OK);
        ctx->device_lost = 1u;
        return S6K_ERR_DEVICE_LOST;
    }
    HRESULT hr = ctx->standalone_alloc->Reset();
    if (FAILED(hr)) {
        const s6k_status st = hresult_to_status(hr);
        if (st == S6K_ERR_DEVICE_LOST) {
            capture_dx12_fault_info(ctx, "alloc_reset", 0u, 0u, 0u, 0u, 0u, hr);
            ctx->device_lost = 1u;
        }
        return st;
    }
    hr = ctx->standalone_cmd->Reset(ctx->standalone_alloc.get(), nullptr);
    if (FAILED(hr)) {
        const s6k_status st = hresult_to_status(hr);
        if (st == S6K_ERR_DEVICE_LOST) {
            capture_dx12_fault_info(ctx, "cmd_reset", 0u, 0u, 0u, 0u, 0u, hr);
            ctx->device_lost = 1u;
        }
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
        if (st == S6K_ERR_DEVICE_LOST) {
            capture_dx12_fault_info(ctx, "cmd_close", 0u, 0u, 0u, 0u, 0u, hr);
            ctx->device_lost = 1u;
        }
        return st;
    }

    ID3D12CommandList* lists[1] = { ctx->standalone_cmd.get() };
    ctx->standalone_queue->ExecuteCommandLists(1u, lists);

    if (ctx->standalone_fence_val == UINT64_MAX - 1u) {
        capture_dx12_fault_info(ctx, "fence_overflow", 0u, 0u, 0u, 0u, 0u, E_FAIL);
        ctx->device_lost = 1u;
        return S6K_ERR_DEVICE_LOST;
    }
    const uint64_t target_val = ++ctx->standalone_fence_val;
    hr = ctx->standalone_queue->Signal(ctx->standalone_fence.get(), target_val);
    if (FAILED(hr)) {
        const s6k_status st = hresult_to_status(hr);
        if (st == S6K_ERR_DEVICE_LOST) {
            capture_dx12_fault_info(ctx, "queue_signal", 0u, 0u, 0u, 0u, target_val, hr);
            ctx->device_lost = 1u;
        }
        return st;
    }

    const uint32_t timeout_ms = ctx->caps.is_warp ? 300000u : 60000u;
    FenceWaitDetail det{};
    const s6k_status st = wait_fence_detailed(
        ctx->device.get(),
        ctx->standalone_fence.get(),
        ctx->standalone_fence_event,
        target_val,
        timeout_ms,
        &det
    );
    if (st != S6K_OK) {
        capture_dx12_fault_info(
            ctx, "wait_fence", det.wait_rc, det.win32_err,
            timeout_ms, det.completed_val, target_val, det.op_hr
        );
        if (st == S6K_ERR_DEVICE_LOST) {
            ctx->device_lost = 1u;
        }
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
    if (desc &&
        desc->struct_size != sizeof(s6k_dx12_context_desc) &&
        desc->struct_size != S6K_DX12_CONTEXT_DESC_SIZE_V70) {
        return S6K_ERR_INVALID_ARG;
    }

    s6k_dx12_context_desc local_desc{};
    if (desc) {
        std::memcpy(&local_desc, desc, desc->struct_size);
    }
    local_desc.struct_size = sizeof(s6k_dx12_context_desc);

    std::unique_ptr<s6k_dx12_context> ctx(new (std::nothrow) s6k_dx12_context());
    if (!ctx) return S6K_ERR_OUT_OF_HOST_MEMORY;

    ctx->caps.struct_size = sizeof(s6k_dx12_caps);
    ctx->identity.struct_size = sizeof(s6k_dx12_adapter_identity);
    std::snprintf(ctx->identity.driver_version, sizeof(ctx->identity.driver_version), "WDDM");

    if (local_desc.device != nullptr) {
        // External engine-injected ID3D12Device*
        local_desc.device->AddRef();
        ctx->device.attach(local_desc.device);
        ctx->caps.is_injected = 1u;

        // Best-effort adapter metadata & UMD driver version lookup via LUID
        ComPtr<IDXGIFactory4> f4;
        if (SUCCEEDED(CreateDXGIFactory1(IID_PPV_ARGS(f4.put())))) {
            const LUID luid = ctx->device->GetAdapterLuid();
            ComPtr<IDXGIAdapter1> ad;
            if (SUCCEEDED(f4->EnumAdapterByLuid(luid, IID_PPV_ARGS(ad.put())))) {
                DXGI_ADAPTER_DESC1 ad_desc{};
                if (SUCCEEDED(ad->GetDesc1(&ad_desc))) {
                    wide_to_utf8(ad_desc.Description, ctx->caps.adapter_name, sizeof(ctx->caps.adapter_name));
                    ctx->caps.is_warp = ((ad_desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) != 0u) ? 1u : 0u;
                    populate_adapter_identity(ad.get(), ad_desc, &ctx->identity);
                }
            }
        }
    } else {
        // Standalone device creation: enable Debug Layer / GBV / DRED BEFORE D3D12CreateDevice!
        if (local_desc.enable_debug_layer || local_desc.gpu_based_validation) {
            ComPtr<ID3D12Debug> dbg0;
            if (SUCCEEDED(D3D12GetDebugInterface(IID_PPV_ARGS(dbg0.put())))) {
                dbg0->EnableDebugLayer();
                if (local_desc.gpu_based_validation) {
                    ComPtr<ID3D12Debug1> dbg1;
                    if (SUCCEEDED(dbg0->QueryInterface(IID_PPV_ARGS(dbg1.put())))) {
                        dbg1->SetEnableGPUBasedValidation(TRUE);
                        ctx->identity.gbv_enabled = 1u;
                    }
                }
            }
        }

        const bool want_dred = (local_desc.enable_debug_layer != 0u) ||
                               (local_desc.gpu_based_validation != 0u) ||
                               (local_desc.enable_dred != 0u);
#ifdef __ID3D12DeviceRemovedExtendedDataSettings_INTERFACE_DEFINED__
        if (want_dred) {
            ComPtr<ID3D12DeviceRemovedExtendedDataSettings> dred_settings;
            if (SUCCEEDED(D3D12GetDebugInterface(IID_PPV_ARGS(dred_settings.put())))) {
                dred_settings->SetAutoBreadcrumbsEnablement(D3D12_DRED_ENABLEMENT_FORCED_ON);
                dred_settings->SetPageFaultEnablement(D3D12_DRED_ENABLEMENT_FORCED_ON);
                ctx->identity.dred_enabled = 1u;
            }
        }
#else
        (void)want_dred;
#endif

        const UINT factory_flags = (local_desc.enable_debug_layer || local_desc.gpu_based_validation)
            ? DXGI_CREATE_FACTORY_DEBUG : 0u;
        HRESULT hr = CreateDXGIFactory2(factory_flags, IID_PPV_ARGS(ctx->factory.put()));
        if (FAILED(hr) && factory_flags != 0u) {
            hr = CreateDXGIFactory2(0u, IID_PPV_ARGS(ctx->factory.put()));
        }
        if (FAILED(hr)) return hresult_to_status(hr);

        const char* env_sel = std::getenv("S6K_ADAPTER");
        const char* selector = (local_desc.adapter_selector && local_desc.adapter_selector[0] != '\0')
            ? local_desc.adapter_selector
            : ((env_sel && env_sel[0] != '\0') ? env_sel : nullptr);

        ComPtr<IDXGIAdapter1> chosen_adapter;
        if (local_desc.prefer_warp) {
            hr = ctx->factory->EnumWarpAdapter(IID_PPV_ARGS(chosen_adapter.put()));
            if (FAILED(hr)) return hresult_to_status(hr);
        } else if (selector != nullptr) {
            uint32_t valid_idx = 0u;
            for (UINT idx = 0u;; ++idx) {
                ComPtr<IDXGIAdapter1> cand;
                if (ctx->factory->EnumAdapters1(idx, cand.put()) == DXGI_ERROR_NOT_FOUND) break;
                DXGI_ADAPTER_DESC1 ad{};
                if (FAILED(cand->GetDesc1(&ad))) continue;
                if (FAILED(D3D12CreateDevice(cand.get(), D3D_FEATURE_LEVEL_11_0, __uuidof(ID3D12Device), nullptr))) {
                    continue;
                }
                char cname[128]{};
                wide_to_utf8(ad.Description, cname, sizeof(cname));
                if (dx12_adapter_matches_selector(valid_idx, ad, cname, selector)) {
                    chosen_adapter = std::move(cand);
                    break;
                }
                ++valid_idx;
            }
            if (!chosen_adapter) {
                ComPtr<IDXGIAdapter1> warp_ad;
                if (SUCCEEDED(ctx->factory->EnumWarpAdapter(IID_PPV_ARGS(warp_ad.put())))) {
                    DXGI_ADAPTER_DESC1 wad{};
                    if (SUCCEEDED(warp_ad->GetDesc1(&wad))) {
                        char wname[128]{};
                        wide_to_utf8(wad.Description, wname, sizeof(wname));
                        if (ascii_icontains("warp", selector) ||
                            dx12_adapter_matches_selector(valid_idx, wad, wname, selector)) {
                            chosen_adapter = std::move(warp_ad);
                        }
                    }
                }
            }
            if (!chosen_adapter) {
                return S6K_ERR_FEATURE_NOT_ENABLED;
            }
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
            populate_adapter_identity(chosen_adapter.get(), ad_desc, &ctx->identity);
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

S6K_API s6k_status s6k_dx12_context_get_adapter_identity(
    const s6k_dx12_context*    ctx,
    s6k_dx12_adapter_identity* out_identity
) {
    if (!ctx || !out_identity) return S6K_ERR_INVALID_ARG;
    *out_identity = ctx->identity;
    return S6K_OK;
}

S6K_API s6k_status s6k_dx12_context_get_last_fault_info(
    const s6k_dx12_context* ctx,
    char*                   out_buf,
    size_t                  out_buf_cap,
    uint32_t*               out_removed_hr
) {
    if (!ctx) return S6K_ERR_INVALID_ARG;
    std::lock_guard<std::mutex> lock(ctx->fault_mutex);
    if (out_removed_hr) *out_removed_hr = ctx->last_removed_hr;
    if (out_buf && out_buf_cap > 0u) {
        std::snprintf(out_buf, out_buf_cap, "%s", ctx->last_fault_info);
    }
    return S6K_OK;
}

S6K_API ID3D12Device* s6k_dx12_context_get_device(const s6k_dx12_context* ctx) {
    return ctx ? ctx->device.get() : nullptr;
}

S6K_API uint32_t s6k_dx12_context_is_device_lost(const s6k_dx12_context* ctx) {
    if (!ctx) return 0u;
    if (ctx->device_lost) return 1u;
    if (ctx->device && FAILED(ctx->device->GetDeviceRemovedReason())) {
        // Capture DRED before caller destroys device if not yet recorded
        auto* mut_ctx = const_cast<s6k_dx12_context*>(ctx);
        if (mut_ctx->last_fault_info[0] == '\0') {
            s6k::dx12::capture_dx12_fault_info(mut_ctx, "is_device_lost", 0u, 0u, 0u, 0u, 0u, S_OK);
        }
        return 1u;
    }
    return 0u;
}

S6K_API s6k_status s6k_dx12_wait_fence(
    ID3D12Device* device,
    ID3D12Fence*  fence,
    HANDLE        fence_event,
    uint64_t      target_value,
    uint32_t      timeout_ms
) {
    return s6k::dx12::wait_fence_detailed(device, fence, fence_event, target_value, timeout_ms, nullptr);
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

S6K_API uint64_t s6k_dx12_context_get_total_peak_vram_bytes(const s6k_dx12_context* ctx) {
    return ctx ? ctx->ledger.total_peak() : 0u;
}

S6K_API uint64_t s6k_dx12_get_global_total_peak_vram_bytes(void) {
    return s6k::dx12::global_vram_ledger().total_peak();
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
