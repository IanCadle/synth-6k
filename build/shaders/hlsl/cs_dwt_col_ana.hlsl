#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct DwtCfg_0
{
    uint4 dims_0;
    uint4 aux_0;
    float4 faux_0;
};

cbuffer u_dwt_0 : register(b1)
{
    DwtCfg_0 u_dwt_0;
}
StructuredBuffer<float > srcA_0 : register(t0);

struct FilterBank_0
{
    float4  taps_0[12L];
};

cbuffer u_flt_0 : register(b0)
{
    FilterBank_0 u_flt_0;
}
RWStructuredBuffer<float > dstA_0 : register(u0);

RWStructuredBuffer<float > dstB_0 : register(u1);

uint pmod_u32_0(int v_0, uint n_0)
{
    int ni_0 = int(n_0);
    int r_0 = v_0 % ni_0;
    int _S1;
    if(r_0 < int(0))
    {
        _S1 = r_0 + ni_0;
    }
    else
    {
        _S1 = r_0;
    }
    return uint(_S1);
}

float flt_f32_0(uint idx_0)
{
    return u_flt_0.taps_0[idx_0 >> 2U][idx_0 & 3U];
}

float tap_h0_0(uint level_0, uint tree_0, uint m_0)
{
    uint _S2;
    if(level_0 == 1U)
    {
        _S2 = 0U;
    }
    else
    {
        _S2 = 4U;
    }
    uint _S3;
    if(tree_0 != 0U)
    {
        _S3 = 2U;
    }
    else
    {
        _S3 = 0U;
    }
    return flt_f32_0((_S2 + _S3) * 6U + m_0);
}

float tap_h1_0(uint level_1, uint tree_1, uint m_1)
{
    uint _S4;
    if(level_1 == 1U)
    {
        _S4 = 1U;
    }
    else
    {
        _S4 = 5U;
    }
    uint _S5;
    if(tree_1 != 0U)
    {
        _S5 = 2U;
    }
    else
    {
        _S5 = 0U;
    }
    return flt_f32_0((_S4 + _S5) * 6U + m_1);
}

[numthreads(16, 16, 1)]
void cs_dwt_col_ana(uint3 gid_0 : SV_DispatchThreadID)
{
    uint W_0 = u_dwt_0.dims_0.x;
    uint H_0 = u_dwt_0.dims_0.y;
    uint halfH_0 = H_0 >> 1U;
    bool _S6;
    if((gid_0.x) >= W_0)
    {
        _S6 = true;
    }
    else
    {
        _S6 = (gid_0.y) >= halfH_0;
    }
    if(_S6)
    {
        return;
    }
    uint _S7 = u_dwt_0.dims_0.z;
    uint _S8 = u_dwt_0.dims_0.w;
    uint dst0Off_0 = u_dwt_0.aux_0.y;
    uint dst1Off_0 = u_dwt_0.aux_0.z;
    uint sameDst_0 = u_dwt_0.aux_0.w;
    int _S9 = int((gid_0.y) << 1U) - 2L;
    uint m_2 = 0U;
    float s0_0 = 0.0f;
    float s1_0 = 0.0f;
    for(;;)
    {
        if(m_2 < 6U)
        {
        }
        else
        {
            break;
        }
        uint y_0 = pmod_u32_0(_S9 + int(m_2), H_0);
        float v_1 = srcA_0.Load(y_0 * W_0 + gid_0.x);
        float s0_1 = s0_0 + tap_h0_0(_S7, _S8, m_2) * v_1;
        float s1_1 = s1_0 + tap_h1_0(_S7, _S8, m_2) * v_1;
        m_2 = m_2 + 1U;
        s0_0 = s0_1;
        s1_0 = s1_1;
    }
    uint localIdx_0 = gid_0.y * W_0 + gid_0.x;
    if(sameDst_0 != 0U)
    {
        dstA_0[dst0Off_0 + localIdx_0] = s0_0;
        dstA_0[dst1Off_0 + localIdx_0] = s1_0;
    }
    else
    {
        dstA_0[dst0Off_0 + localIdx_0] = s0_0;
        dstB_0[dst1Off_0 + localIdx_0] = s1_0;
    }
    return;
}

