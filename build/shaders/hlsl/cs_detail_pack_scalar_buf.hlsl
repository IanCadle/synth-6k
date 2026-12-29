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
Texture2D<float4 > dpS0_0 : register(t0);

Texture2D<float4 > dpS1_0 : register(t1);

RWStructuredBuffer<uint > dpOutScalarBuf_0 : register(u0);

[numthreads(8, 8, 1)]
void cs_detail_pack_scalar_buf(uint3 gid_0 : SV_DispatchThreadID)
{
    uint srcH_0 = u_dp_0.dims_0.y;
    uint strideU32_0 = u_dp_0.dims_0.z;
    uint mode_0 = u_dp_0.dims_0.w;
    bool _S1;
    if((gid_0.x) >= (u_dp_0.dims_0.x))
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gid_0.y) >= srcH_0;
    }
    if(_S1)
    {
        return;
    }
    float4 _S2 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float4 _S3 = float4(1.0f, 1.0f, 1.0f, 1.0f);
    float4 a_0 = clamp(dpS0_0.Load(int3(int(gid_0.x), int(gid_0.y), int(0))), _S2, _S3);
    float4 n_0 = clamp(dpS1_0.Load(int3(int(gid_0.x), int(gid_0.y), int(0))), _S2, _S3);
    float4 v_0;
    if(mode_0 == 0U)
    {
        v_0 = float4(a_0.w, n_0.z, n_0.w, dot(a_0.xyz, float3(0.29899999499320984f, 0.58700001239776611f, 0.11400000005960464f)));
    }
    else
    {
        if(mode_0 == 2U)
        {
            v_0 = float4(n_0.x, n_0.y, a_0.w, n_0.z);
        }
        else
        {
            v_0 = float4(n_0.x, n_0.y, a_0.w, n_0.w);
        }
    }
    dpOutScalarBuf_0[gid_0.y * strideU32_0 + gid_0.x] = ((uint(clamp(round(v_0.x * 255.0f), 0.0f, 255.0f)) | (uint(clamp(round(v_0.y * 255.0f), 0.0f, 255.0f)) << 8U)) | (uint(clamp(round(v_0.z * 255.0f), 0.0f, 255.0f)) << 16U)) | (uint(clamp(round(v_0.w * 255.0f), 0.0f, 255.0f)) << 24U);
    return;
}

