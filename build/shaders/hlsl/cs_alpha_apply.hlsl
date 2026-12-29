#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct BcnExtCfg_0
{
    uint4 dims_0;
    float4 meta_0;
};

cbuffer u_bcn_0 : register(b0)
{
    BcnExtCfg_0 u_bcn_0;
}
RWStructuredBuffer<float4 > alphaScale_0 : register(u6);

Texture2D<float4 > srcExt_0 : register(t2);

RWTexture2D<float4 > dstExt_0 : register(u4);

float pick_ch4_0(float4 v_0, uint ch_0)
{
    if(ch_0 == 1U)
    {
        return v_0.y;
    }
    if(ch_0 == 2U)
    {
        return v_0.z;
    }
    if(ch_0 == 3U)
    {
        return v_0.w;
    }
    return v_0.x;
}

float4 set_ch4_0(float4 v_1, uint ch_1, float val_0)
{
    if(ch_1 == 0U)
    {
        return float4(val_0, v_1.y, v_1.z, v_1.w);
    }
    if(ch_1 == 1U)
    {
        return float4(v_1.x, val_0, v_1.z, v_1.w);
    }
    if(ch_1 == 2U)
    {
        return float4(v_1.x, v_1.y, val_0, v_1.w);
    }
    return float4(v_1.x, v_1.y, v_1.z, val_0);
}

[numthreads(8, 8, 1)]
void cs_alpha_apply(uint3 gid_0 : SV_DispatchThreadID)
{
    uint h_0 = u_bcn_0.dims_0.y;
    bool _S1;
    if((gid_0.x) >= (u_bcn_0.dims_0.x))
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gid_0.y) >= h_0;
    }
    if(_S1)
    {
        return;
    }
    uint alphaSlot_0 = (u_bcn_0.dims_0.z) & 3U;
    float packedTie_0 = alphaScale_0[int(0)].w;
    float4 v_2 = srcExt_0.Load(int3(int(gid_0.x), int(gid_0.y), int(0)));
    float a_0 = clamp(pick_ch4_0(v_2, alphaSlot_0), 0.0f, 1.0f);
    float aScaled_0 = clamp(a_0 * alphaScale_0[int(0)].x, 0.0f, 1.0f);
    float aScaled_1;
    if(packedTie_0 > 0.5f)
    {
        float cutoff_0;
        if((u_bcn_0.meta_0.x) > 0.0f)
        {
            cutoff_0 = u_bcn_0.meta_0.x;
        }
        else
        {
            cutoff_0 = 0.5f;
        }
        float _S2 = min(cutoff_0 + 0.033333335071802139f, 1.0f);
        float _S3 = max(cutoff_0 - 0.033333335071802139f, 0.0f);
        float bFloor_0 = floor(packedTie_0);
        uint bCut_0 = uint(bFloor_0) - 1U;
        float tieFrac_0 = packedTie_0 - bFloor_0;
        uint _S4 = min(uint(floor(a_0 * 255.0f + 0.5f)), 255U);
        if(_S4 > bCut_0)
        {
            aScaled_1 = max(aScaled_0, _S2);
        }
        else
        {
            if(_S4 < bCut_0)
            {
                aScaled_1 = min(aScaled_0, _S3);
            }
            else
            {
                if((frac(0.5f + 0.75487768650054932f * float(gid_0.x) + 0.56984031200408936f * float(gid_0.y))) < tieFrac_0)
                {
                    cutoff_0 = _S2;
                }
                else
                {
                    cutoff_0 = _S3;
                }
                aScaled_1 = cutoff_0;
            }
        }
    }
    else
    {
        aScaled_1 = aScaled_0;
    }
    dstExt_0[gid_0.xy] = set_ch4_0(v_2, alphaSlot_0, aScaled_1);
    return;
}

