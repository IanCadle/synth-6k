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
Texture2D<float4 > dpSrc1_0 : register(t0);

RWStructuredBuffer<uint > dpOutBuf_0 : register(u0);

uint dp_f32_to_f16_0(float v_0)
{
    uint bits_0 = asuint(v_0);
    uint sign_0 = (bits_0 >> 16U) & 32768U;
    uint exp_0 = (bits_0 >> 23U) & 255U;
    uint mant_0 = bits_0 & 8388607U;
    uint rounded_0;
    if(exp_0 == 255U)
    {
        uint _S1 = sign_0 | 31744U;
        if(mant_0 != 0U)
        {
            rounded_0 = 512U;
        }
        else
        {
            rounded_0 = 0U;
        }
        return _S1 | rounded_0;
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

uint dp_pack2f16_0(float2 v_1)
{
    return (dp_f32_to_f16_0(v_1.x)) | ((dp_f32_to_f16_0(v_1.y)) << 16U);
}

[numthreads(8, 8, 1)]
void cs_detail_pack_normal_buf(uint3 gid_0 : SV_DispatchThreadID)
{
    uint srcW_0 = u_dp_0.dims_0.x;
    uint strideU32_0 = u_dp_0.dims_0.z;
    uint mode_0 = u_dp_0.dims_0.w;
    if((gid_0.y) >= (u_dp_0.dims_0.y))
    {
        return;
    }
    if(mode_0 == 0U)
    {
        if((gid_0.x) >= ((srcW_0 + 1U) >> 1U))
        {
            return;
        }
        uint x0_0 = gid_0.x * 2U;
        float4 _S2 = float4(0.0f, 0.0f, 0.0f, 0.0f);
        float4 _S3 = float4(1.0f, 1.0f, 1.0f, 1.0f);
        float4 n0_0 = clamp(dpSrc1_0.Load(int3(int(x0_0), int(gid_0.y), int(0))), _S2, _S3);
        float4 n1_0 = clamp(dpSrc1_0.Load(int3(int(min(x0_0 + 1U, srcW_0 - 1U)), int(gid_0.y), int(0))), _S2, _S3);
        dpOutBuf_0[gid_0.y * strideU32_0 + gid_0.x] = ((uint(clamp(round(n0_0.x * 255.0f), 0.0f, 255.0f)) | (uint(clamp(round(n0_0.y * 255.0f), 0.0f, 255.0f)) << 8U)) | (uint(clamp(round(n1_0.x * 255.0f), 0.0f, 255.0f)) << 16U)) | (uint(clamp(round(n1_0.y * 255.0f), 0.0f, 255.0f)) << 24U);
        return;
    }
    if((gid_0.x) >= srcW_0)
    {
        return;
    }
    float4 n_0 = clamp(dpSrc1_0.Load(int3(int(gid_0.x), int(gid_0.y), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f));
    if(mode_0 == 1U)
    {
        dpOutBuf_0[gid_0.y * strideU32_0 + gid_0.x] = uint(clamp(round(n_0.x * 65535.0f), 0.0f, 65535.0f)) | (uint(clamp(round(n_0.y * 65535.0f), 0.0f, 65535.0f)) << 16U);
    }
    else
    {
        uint base_0 = gid_0.y * strideU32_0 + gid_0.x * 2U;
        dpOutBuf_0[base_0] = dp_pack2f16_0(n_0.xy);
        dpOutBuf_0[base_0 + 1U] = dp_pack2f16_0(float2(0.0f, 1.0f));
    }
    return;
}

