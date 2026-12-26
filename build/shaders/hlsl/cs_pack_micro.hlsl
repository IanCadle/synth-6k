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

#line 16
RWStructuredBuffer<float4 > coarseMac_0 : register(u0);


#line 15
StructuredBuffer<float > srcScalar_0 : register(t0);


#line 130
[numthreads(8, 8, 1)]
void cs_pack_micro(uint3 gid_0 : SV_DispatchThreadID)
{

#line 131
    uint W_0 = uint(u_mac_0.origin_0.z);

#line 131
    bool _S1;
    if((gid_0.x) >= W_0)
    {

#line 132
        _S1 = true;

#line 132
    }
    else
    {

#line 132
        _S1 = (gid_0.y) >= W_0;

#line 132
    }

#line 132
    if(_S1)
    {

#line 132
        return;
    }

#line 133
    uint idx_0 = gid_0.y * W_0 + gid_0.x;
    uint ch_0 = u_mac_0.params_0.x;
    if(ch_0 == 3U)
    {

#line 136
        coarseMac_0[idx_0] = float4(0.0f, 0.0f, 0.0f, 0.0f);
        return;
    }
    float4 cur_0;

#line 139
    bool _S2 = ch_0 == 0U;

#line 139
    float4 _S3;

#line 139
    if(_S2)
    {

#line 139
        _S3 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 139
    }
    else
    {

#line 139
        _S3 = coarseMac_0[idx_0];

#line 139
    }

#line 139
    cur_0 = _S3;
    float v_0 = srcScalar_0.Load(idx_0);
    if(_S2)
    {

#line 141
        cur_0[int(0)] = v_0;

#line 141
    }
    else
    {

#line 142
        if(ch_0 == 1U)
        {

#line 142
            cur_0[int(1)] = v_0;

#line 142
        }
        else
        {

#line 143
            cur_0[int(2)] = v_0;

#line 142
        }

#line 141
    }


    coarseMac_0[idx_0] = cur_0;
    return;
}

