#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 7 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_macro.slang"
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

#line 17
RWStructuredBuffer<float > tileH_0 : register(u1);


#line 16
RWStructuredBuffer<float4 > coarseMac_0 : register(u0);


#line 252
[numthreads(8, 8, 1)]
void cs_box_height512(uint3 gid_0 : SV_DispatchThreadID)
{

#line 253
    uint subW_0 = u_mac_0.params_0.x;

#line 253
    bool _S1;
    if((gid_0.x) >= subW_0)
    {

#line 254
        _S1 = true;

#line 254
    }
    else
    {

#line 254
        _S1 = (gid_0.y) >= subW_0;

#line 254
    }

#line 254
    if(_S1)
    {

#line 254
        return;
    }

#line 255
    uint stepN_0 = u_mac_0.params_0.y;
    uint _S2 = uint(u_mac_0.origin_0.z);
    uint halo_0 = u_mac_0.params_0.z;
    uint _S3 = halo_0 + gid_0.x * stepN_0;
    uint _S4 = halo_0 + gid_0.y * stepN_0;

#line 259
    uint dy_0 = 0U;

#line 259
    float acc_0 = 0.0f;

    for(;;)
    {

#line 261
        if(dy_0 < stepN_0)
        {
        }
        else
        {

#line 261
            break;
        }

#line 262
        uint _S5 = (_S4 + dy_0) * _S2 + _S3;

#line 262
        uint dx_0 = 0U;
        for(;;)
        {

#line 263
            if(dx_0 < stepN_0)
            {
            }
            else
            {

#line 263
                break;
            }

#line 264
            float acc_1 = acc_0 + tileH_0[_S5 + dx_0];

#line 263
            dx_0 = dx_0 + 1U;

#line 263
            acc_0 = acc_1;

#line 263
        }

#line 261
        dy_0 = dy_0 + 1U;

#line 261
    }

#line 271
    coarseMac_0[(uint(u_mac_0.origin_0.y) + gid_0.y) * 512U + (uint(u_mac_0.origin_0.x) + gid_0.x)] = float4(u_mac_0.faux_0.x + acc_0 / float(stepN_0 * stepN_0) * u_mac_0.faux_0.y, 0.0f, 0.0f, 0.0f);
    return;
}

