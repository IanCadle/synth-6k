#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct DetailPackCfg_0
{
    uint4 dims_0;
    float4 params_0;
};

cbuffer u_dp_0 : register(b0)
{
    DetailPackCfg_0 u_dp_0;
}
Texture2DArray<float4 > dpState_0 : register(t1);

StructuredBuffer<float4 > dpWeights_0 : register(t0);

RWStructuredBuffer<uint > dpOutStateBuf_0 : register(u0);

float2 clamp_normal_disk_0(float2 nxy_in_0, float lim_0)
{
    float l_0 = length(nxy_in_0);
    float2 _S1;
    if(l_0 > lim_0)
    {
        _S1 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07f));
    }
    else
    {
        _S1 = nxy_in_0;
    }
    return _S1;
}

uint dp16_f32_to_f16_0(float v_0)
{
    uint bits_0 = asuint(v_0);
    uint sign_0 = (bits_0 >> 16U) & 32768U;
    uint exp_0 = (bits_0 >> 23U) & 255U;
    uint mant_0 = bits_0 & 8388607U;
    uint rounded_0;
    if(exp_0 == 255U)
    {
        uint _S2 = sign_0 | 31744U;
        if(mant_0 != 0U)
        {
            rounded_0 = 512U;
        }
        else
        {
            rounded_0 = 0U;
        }
        return _S2 | rounded_0;
    }
    int e_0 = int(exp_0) - 112L;
    if(e_0 >= 31L)
    {
        return sign_0 | 31744U;
    }
    if(e_0 <= int(0))
    {
        if(e_0 < -10L)
        {
            return sign_0;
        }
        uint m_0 = (mant_0 | 8388608U) >> uint(1L - e_0);
        return sign_0 | ((m_0 + 4095U + ((m_0 >> 13U) & 1U)) >> 13U);
    }
    uint rounded_1 = mant_0 + 4095U + ((mant_0 >> 13U) & 1U);
    int e_1;
    if((rounded_1 & 8388608U) != 0U)
    {
        int e_2 = e_0 + 1L;
        if(e_2 >= 31L)
        {
            return sign_0 | 31744U;
        }
        rounded_0 = 0U;
        e_1 = e_2;
    }
    else
    {
        rounded_0 = rounded_1;
        e_1 = e_0;
    }
    return (sign_0 | (uint(e_1) << 10U)) | (rounded_0 >> 13U);
}

uint dp16_pack2f16_0(float2 v_1)
{
    return (dp16_f32_to_f16_0(v_1.x)) | ((dp16_f32_to_f16_0(v_1.y)) << 16U);
}

[numthreads(8, 8, 1)]
void cs_detail_pack_normal16_state(uint3 gid_0 : SV_DispatchThreadID)
{
    uint srcH_0 = u_dp_0.dims_0.y;
    uint strideU32_0 = u_dp_0.dims_0.z;
    uint mode_0 = u_dp_0.dims_0.w;
    bool _S3;
    if((gid_0.x) >= (u_dp_0.dims_0.x))
    {
        _S3 = true;
    }
    else
    {
        _S3 = (gid_0.y) >= srcH_0;
    }
    if(_S3)
    {
        return;
    }
    float2 nxy_0 = clamp_normal_disk_0((dpWeights_0.Load(1U) + dpWeights_0.Load(3U) * dpState_0.Load(int4(int(gid_0.x) + int(round(u_dp_0.params_0.y)), int(gid_0.y) + int(round(u_dp_0.params_0.z)), 1L, int(0)))).xy, 0.95999997854232788f);
    float nr_0;
    if((u_dp_0.params_0.x) > 0.0f)
    {
        nr_0 = clamp(u_dp_0.params_0.x, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_0 = 1.0f;
    }
    float2 nEnc_0;
    if(nr_0 < 0.99989998340606689f)
    {
        nEnc_0 = clamp(nxy_0 / nr_0, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));
    }
    else
    {
        nEnc_0 = nxy_0;
    }
    float2 n01_0 = clamp(float2(0.5f, 0.5f) + 0.5f * nEnc_0, float2(0.0f, 0.0f), float2(1.0f, 1.0f));
    if(mode_0 == 1U)
    {
        dpOutStateBuf_0[gid_0.y * strideU32_0 + gid_0.x] = uint(clamp(round(n01_0.x * 65535.0f), 0.0f, 65535.0f)) | (uint(clamp(round(n01_0.y * 65535.0f), 0.0f, 65535.0f)) << 16U);
    }
    else
    {
        uint base_0 = gid_0.y * strideU32_0 + gid_0.x * 2U;
        dpOutStateBuf_0[base_0] = dp16_pack2f16_0(n01_0);
        dpOutStateBuf_0[base_0 + 1U] = dp16_pack2f16_0(float2(0.0f, 1.0f));
    }
    return;
}

