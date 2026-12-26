#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 10 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_dtcwt.slang"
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

#line 6
struct FilterBank_0
{
    float4  taps_0[int(12)];
};


#line 16
cbuffer u_flt_0 : register(b0)
{
    FilterBank_0 u_flt_0;
}

#line 18
StructuredBuffer<float > srcA_0 : register(t0);


#line 19
StructuredBuffer<float > srcB_0 : register(t1);


#line 20
RWStructuredBuffer<float > dstA_0 : register(u0);


#line 37
uint pmod_u32_0(int v_0, uint n_0)
{

#line 38
    int ni_0 = int(n_0);
    int r_0 = v_0 % ni_0;

#line 39
    int _S1;
    if(r_0 < int(0))
    {

#line 40
        _S1 = r_0 + ni_0;

#line 40
    }
    else
    {

#line 40
        _S1 = r_0;

#line 40
    }

#line 40
    return uint(_S1);
}


#line 23
float flt_f32_0(uint idx_0)
{

#line 24
    return u_flt_0.taps_0[idx_0 >> 2U][idx_0 & 3U];
}

float tap_h0_0(uint level_0, uint tree_0, uint m_0)
{

#line 27
    uint _S2;
    if(level_0 == 1U)
    {

#line 28
        _S2 = 0U;

#line 28
    }
    else
    {

#line 28
        _S2 = 4U;

#line 28
    }

#line 28
    uint _S3;

#line 28
    if(tree_0 != 0U)
    {

#line 28
        _S3 = 2U;

#line 28
    }
    else
    {

#line 28
        _S3 = 0U;

#line 28
    }
    return flt_f32_0((_S2 + _S3) * 6U + m_0);
}

float tap_h1_0(uint level_1, uint tree_1, uint m_1)
{

#line 32
    uint _S4;
    if(level_1 == 1U)
    {

#line 33
        _S4 = 1U;

#line 33
    }
    else
    {

#line 33
        _S4 = 5U;

#line 33
    }

#line 33
    uint _S5;

#line 33
    if(tree_1 != 0U)
    {

#line 33
        _S5 = 2U;

#line 33
    }
    else
    {

#line 33
        _S5 = 0U;

#line 33
    }
    return flt_f32_0((_S4 + _S5) * 6U + m_1);
}


#line 163
[numthreads(16, 16, 1)]
void cs_dwt_row_syn(uint3 gid_0 : SV_DispatchThreadID)
{

#line 164
    uint W_0 = u_dwt_0.dims_0.x;
    uint H_0 = u_dwt_0.dims_0.y;

#line 165
    bool _S6;
    if((gid_0.x) >= W_0)
    {

#line 166
        _S6 = true;

#line 166
    }
    else
    {

#line 166
        _S6 = (gid_0.y) >= H_0;

#line 166
    }

#line 166
    if(_S6)
    {

#line 166
        return;
    }

#line 167
    uint halfW_0 = W_0 >> 1U;
    uint _S7 = u_dwt_0.dims_0.z;
    uint _S8 = u_dwt_0.dims_0.w;
    uint dstOff_0 = u_dwt_0.aux_0.z;
    uint accum_0 = u_dwt_0.aux_0.w;
    float sc_0 = u_dwt_0.faux_0.x;

    int x_0 = int(gid_0.x);
    uint _S9 = uint(x_0 & int(1));
    uint _S10 = gid_0.y * halfW_0;

#line 176
    uint t_0 = 0U;

#line 176
    float acc_0 = 0.0f;

    for(;;)
    {

#line 178
        if(t_0 < 3U)
        {
        }
        else
        {

#line 178
            break;
        }

#line 179
        uint m_2 = _S9 + t_0 * 2U;

        uint gxW_0 = pmod_u32_0((x_0 + int(2) - int(m_2)) >> int(1), halfW_0);
        uint idx_1 = _S10 + gxW_0;
        float acc_1 = acc_0 + (tap_h0_0(_S7, _S8, m_2) * srcA_0.Load(idx_1) + tap_h1_0(_S7, _S8, m_2) * srcB_0.Load(idx_1));

#line 178
        t_0 = t_0 + 1U;

#line 178
        acc_0 = acc_1;

#line 178
    }

#line 186
    uint outIdx_0 = dstOff_0 + gid_0.y * W_0 + gid_0.x;
    float v_1 = acc_0 * sc_0;
    if(accum_0 != 0U)
    {

#line 188
        dstA_0[outIdx_0] = dstA_0[outIdx_0] + v_1;

#line 188
    }
    else
    {

#line 189
        dstA_0[outIdx_0] = v_1;

#line 188
    }

    return;
}

