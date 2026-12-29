#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct MacCfg_0
{
    int4 origin_0;
    uint4 params_0;
    float4 faux_0;
};

cbuffer u_mac_0 : register(b1)
{
    MacCfg_0 u_mac_0;
}
RWStructuredBuffer<float4 > coarseMac_0 : register(u0);

StructuredBuffer<float > srcScalar_0 : register(t0);

[numthreads(8, 8, 1)]
void cs_pack_micro(uint3 gid_0 : SV_DispatchThreadID)
{
    uint W_0 = uint(u_mac_0.origin_0.z);
    bool _S1;
    if((gid_0.x) >= W_0)
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gid_0.y) >= W_0;
    }
    if(_S1)
    {
        return;
    }
    uint idx_0 = gid_0.y * W_0 + gid_0.x;
    uint ch_0 = u_mac_0.params_0.x;
    if(ch_0 == 3U)
    {
        coarseMac_0[idx_0] = float4(0.0f, 0.0f, 0.0f, 0.0f);
        return;
    }
    float4 cur_0;
    bool _S2 = ch_0 == 0U;
    float4 _S3;
    if(_S2)
    {
        _S3 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    }
    else
    {
        _S3 = coarseMac_0[idx_0];
    }
    cur_0 = _S3;
    float v_0 = srcScalar_0.Load(idx_0);
    if(_S2)
    {
        cur_0[int(0)] = v_0;
    }
    else
    {
        if(ch_0 == 1U)
        {
            cur_0[1L] = v_0;
        }
        else
        {
            cur_0[2L] = v_0;
        }
    }
    coarseMac_0[idx_0] = cur_0;
    return;
}

