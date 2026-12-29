#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct PyrCfg_0
{
    uint4 dims_0;
};

cbuffer u_pyr_0 : register(b1)
{
    PyrCfg_0 u_pyr_0;
}
StructuredBuffer<float > bufIn_0 : register(t0);

struct PresetCore_0
{
    float4  data_0[544L];
};

cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}
RWStructuredBuffer<uint2 > weathOut_0 : register(u1);

float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

uint pack2f16_0(float2 v_0)
{
    return ((f32tof16((v_0.x))) & 65535U) | (((f32tof16((v_0.y))) & 65535U) << 16U);
}

[numthreads(8, 8, 1)]
void cs_pde_init(uint3 gid_0 : SV_DispatchThreadID)
{
    uint N_0 = u_pyr_0.dims_0.x;
    bool _S1;
    if((gid_0.x) >= N_0)
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gid_0.y) >= N_0;
    }
    if(_S1)
    {
        return;
    }
    uint idx_1 = gid_0.y * N_0 + gid_0.x;
    uint hOff_0 = u_pyr_0.dims_0.z;
    uint m_0 = N_0 - 1U;
    float curv_0 = clamp((0.25f * (bufIn_0.Load(hOff_0 + gid_0.y * N_0 + ((gid_0.x + m_0) & m_0)) + bufIn_0.Load(hOff_0 + gid_0.y * N_0 + ((gid_0.x + 1U) & m_0)) + bufIn_0.Load(hOff_0 + ((gid_0.y + m_0) & m_0) * N_0 + gid_0.x) + bufIn_0.Load(hOff_0 + ((gid_0.y + 1U) & m_0) * N_0 + gid_0.x)) - bufIn_0.Load(hOff_0 + idx_1)) * max(p_f32_0(1206U), 1.0f), -1.0f, 1.0f);
    float _S2 = max(curv_0, 0.0f);
    weathOut_0[idx_1] = uint2(pack2f16_0(float2(clamp(p_f32_0(8U) + _S2 * 0.44999998807907104f, 0.0f, 1.0f), clamp(max(- curv_0, 0.0f) * 0.25f, 0.0f, 1.0f))), pack2f16_0(float2(clamp(_S2 * p_f32_0(1205U) * 0.40000000596046448f, 0.0f, 1.0f), clamp(_S2 * 0.34999999403953552f, 0.0f, 1.0f))));
    return;
}

