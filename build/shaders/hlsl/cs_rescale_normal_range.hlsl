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

RWTexture2D<float4 > dpRescaleDst_0 : register(u0);

[numthreads(8, 8, 1)]
void cs_rescale_normal_range(uint3 gid_0 : SV_DispatchThreadID)
{
    uint srcH_0 = u_dp_0.dims_0.y;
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
    float4 n_0 = dpSrc1_0.Load(int3(int(gid_0.x), int(gid_0.y), int(0)));
    float2 nEnc_0 = clamp((n_0.xy * 2.0f - 1.0f) / clamp(u_dp_0.params_0.x, 0.05000000074505806f, 1.0f), float2(-1.0f, -1.0f), float2(1.0f, 1.0f));
    dpRescaleDst_0[gid_0.xy] = float4(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, n_0.z, n_0.w);
    return;
}

