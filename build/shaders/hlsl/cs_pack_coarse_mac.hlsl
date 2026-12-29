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
StructuredBuffer<float > srcScalar_0 : register(t0);

RWStructuredBuffer<float4 > coarseMac_0 : register(u0);

[numthreads(8, 8, 1)]
void cs_pack_coarse_mac(uint3 gid_0 : SV_DispatchThreadID)
{
    uint W_0 = u_mac_0.params_0.y;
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
    uint _S2 = W_0 - 1U;
    float  _S3[5L] = { 0.125f, 0.25f, 0.25f, 0.25f, 0.125f };
    uint dy_0 = 0U;
    float v_0 = 0.0f;
    for(;;)
    {
        if(dy_0 < 5U)
        {
        }
        else
        {
            break;
        }
        uint _S4 = ((gid_0.y + W_0 + dy_0 - 2U) & _S2) * W_0;
        uint dx_0 = 0U;
        float rs_0 = 0.0f;
        for(;;)
        {
            if(dx_0 < 5U)
            {
            }
            else
            {
                break;
            }
            float rs_1 = rs_0 + _S3[dx_0] * srcScalar_0.Load(_S4 + ((gid_0.x + W_0 + dx_0 - 2U) & _S2));
            dx_0 = dx_0 + 1U;
            rs_0 = rs_1;
        }
        float v_1 = v_0 + _S3[dy_0] * rs_0;
        dy_0 = dy_0 + 1U;
        v_0 = v_1;
    }
    uint idx_0 = gid_0.y * W_0 + gid_0.x;
    uint ch_0 = u_mac_0.params_0.x;
    float4 cur_0 = coarseMac_0[idx_0];
    if(ch_0 == 0U)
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
            if(ch_0 == 2U)
            {
                cur_0[2L] = v_0;
            }
            else
            {
                cur_0[3L] = v_0;
            }
        }
    }
    coarseMac_0[idx_0] = cur_0;
    return;
}

