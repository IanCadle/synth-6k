#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 8 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn_ext.slang"
struct BcnExtCfg_0
{
    uint4 dims_0;
    float4 meta_0;
};


#line 26
cbuffer u_bcn_0 : register(b0)
{
    BcnExtCfg_0 u_bcn_0;
}



Texture2D<float4 > srcExt_0 : register(t2);

RWStructuredBuffer<uint > alphaHist_0 : register(u5);


float pick_ch4_0(float4 v_0, uint ch_0)
{

#line 39
    if(ch_0 == 1U)
    {

#line 39
        return v_0.y;
    }

#line 40
    if(ch_0 == 2U)
    {

#line 40
        return v_0.z;
    }

#line 41
    if(ch_0 == 3U)
    {

#line 41
        return v_0.w;
    }

#line 42
    return v_0.x;
}


#line 137
[numthreads(8, 8, 1)]
void cs_alpha_hist(uint3 gid_0 : SV_DispatchThreadID)
{

#line 139
    uint h_0 = u_bcn_0.dims_0.y;

#line 139
    bool _S1;
    if((gid_0.x) >= (u_bcn_0.dims_0.x))
    {

#line 140
        _S1 = true;

#line 140
    }
    else
    {

#line 140
        _S1 = (gid_0.y) >= h_0;

#line 140
    }

#line 140
    if(_S1)
    {

#line 140
        return;
    }
    uint alphaSlot_0 = (u_bcn_0.dims_0.z) & 3U;
    bool isRefMip0_0 = ((u_bcn_0.dims_0.w) & 1U) != 0U;

#line 143
    float cutoff_0;
    if((u_bcn_0.meta_0.x) > 0.0f)
    {

#line 144
        cutoff_0 = u_bcn_0.meta_0.x;

#line 144
    }
    else
    {

#line 144
        cutoff_0 = 0.5f;

#line 144
    }


    float a_0 = clamp(pick_ch4_0(srcExt_0.Load(int3(int(gid_0.x), int(gid_0.y), int(0))), alphaSlot_0), 0.0f, 1.0f);

    if(isRefMip0_0)
    {

#line 150
        uint _S2;
        InterlockedAdd(alphaHist_0[257U], 1U, _S2);

#line 151
        if(a_0 >= cutoff_0)
        {

#line 152
            uint _S3;
            InterlockedAdd(alphaHist_0[256U], 1U, _S3);

#line 151
        }

#line 149
    }
    else
    {

#line 156
        uint _S4;
        InterlockedAdd(alphaHist_0[min(uint(floor(a_0 * 255.0f + 0.5f)), 255U)], 1U, _S4);

#line 149
    }

#line 158
    return;
}

