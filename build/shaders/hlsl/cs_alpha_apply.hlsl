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


#line 27
cbuffer u_bcn_0 : register(b0)
{
    BcnExtCfg_0 u_bcn_0;
}

#line 37
RWStructuredBuffer<float4 > alphaScale_0 : register(u6);


#line 34
Texture2D<float4 > srcExt_0 : register(t2);


#line 35
RWTexture2D<float4 > dstExt_0 : register(u4);



float pick_ch4_0(float4 v_0, uint ch_0)
{

#line 40
    if(ch_0 == 1U)
    {

#line 40
        return v_0.y;
    }

#line 41
    if(ch_0 == 2U)
    {

#line 41
        return v_0.z;
    }

#line 42
    if(ch_0 == 3U)
    {

#line 42
        return v_0.w;
    }

#line 43
    return v_0.x;
}

float4 set_ch4_0(float4 v_1, uint ch_1, float val_0)
{

#line 47
    if(ch_1 == 0U)
    {

#line 47
        return float4(val_0, v_1.y, v_1.z, v_1.w);
    }

#line 48
    if(ch_1 == 1U)
    {

#line 48
        return float4(v_1.x, val_0, v_1.z, v_1.w);
    }

#line 49
    if(ch_1 == 2U)
    {

#line 49
        return float4(v_1.x, v_1.y, val_0, v_1.w);
    }

#line 50
    return float4(v_1.x, v_1.y, v_1.z, val_0);
}


#line 210
[numthreads(8, 8, 1)]
void cs_alpha_apply(uint3 gid_0 : SV_DispatchThreadID)
{

#line 212
    uint h_0 = u_bcn_0.dims_0.y;

#line 212
    bool _S1;
    if((gid_0.x) >= (u_bcn_0.dims_0.x))
    {

#line 213
        _S1 = true;

#line 213
    }
    else
    {

#line 213
        _S1 = (gid_0.y) >= h_0;

#line 213
    }

#line 213
    if(_S1)
    {

#line 213
        return;
    }
    uint alphaSlot_0 = (u_bcn_0.dims_0.z) & 3U;

    float4 v_2 = srcExt_0.Load(int3(int(gid_0.x), int(gid_0.y), int(0)));

    dstExt_0[gid_0.xy] = set_ch4_0(v_2, alphaSlot_0, clamp(pick_ch4_0(v_2, alphaSlot_0) * alphaScale_0[int(0)].x, 0.0f, 1.0f));
    return;
}

