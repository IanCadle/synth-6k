#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct NcaStepCfg_0
{
    uint4 dims_0;
    uint4 flags_0;
    float4 aux_0;
    int4 tile_0;
};

cbuffer u_cfg_0 : register(b0)
{
    NcaStepCfg_0 u_cfg_0;
}
StructuredBuffer<float4 > u_weights_0 : register(t0);

Texture2DArray<float4 > srcState_0 : register(t1);

Texture2D<float4 > srcAuxOrAlb_0 : register(t2);

RWTexture2D<float4 > outAlbedoRough_0 : register(u1);

float pick_f4_0(float4 v_0, uint idx_0)
{
    if(idx_0 == 1U)
    {
        return v_0.y;
    }
    if(idx_0 == 2U)
    {
        return v_0.z;
    }
    if(idx_0 == 3U)
    {
        return v_0.w;
    }
    return v_0.x;
}

[numthreads(8, 8, 1)]
void cs_nca_pack_aux(uint3 gid_0 : SV_DispatchThreadID)
{
    uint W_0 = u_cfg_0.dims_0.x;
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
    int sx_0 = int(gid_0.x) + u_cfg_0.tile_0.x;
    int sy_0 = int(gid_0.y) + u_cfg_0.tile_0.y;
    uint _S2 = uint(int(gid_0.x) + u_cfg_0.tile_0.z);
    uint _S3 = uint(int(gid_0.y) + u_cfg_0.tile_0.w);
    uint2 dstXY_0 = uint2(_S2, _S3);
    float4 slotsA_0 = u_weights_0.Load(46U);
    int metSlot_0 = int(round(slotsA_0.x));
    int thkSlot_0 = int(round(slotsA_0.y));
    int opaSlot_0 = int(round(slotsA_0.z));
    uint chMode_0 = u_cfg_0.flags_0.x;
    uint pFlags_0 = u_cfg_0.flags_0.y;
    int targetSlot_0;
    if((pFlags_0 & 4U) != 0U)
    {
        targetSlot_0 = int(u_cfg_0.flags_0.z);
    }
    else
    {
        if(metSlot_0 >= int(0))
        {
            targetSlot_0 = metSlot_0;
        }
        else
        {
            if(thkSlot_0 >= int(0))
            {
                targetSlot_0 = thkSlot_0;
            }
            else
            {
                if(opaSlot_0 >= int(0))
                {
                    targetSlot_0 = opaSlot_0;
                }
                else
                {
                    targetSlot_0 = -1L;
                }
            }
        }
    }
    if(targetSlot_0 >= int(0))
    {
        _S1 = targetSlot_0 < 4L;
    }
    else
    {
        _S1 = false;
    }
    float auxVal_0;
    if(_S1)
    {
        float raw_0 = pick_f4_0(u_weights_0.Load(44U) + u_weights_0.Load(45U) * srcState_0.Load(int4(sx_0, sy_0, 2L, int(0))), uint(targetSlot_0));
        if(targetSlot_0 == opaSlot_0)
        {
            float4 aMeta_0 = u_weights_0.Load(51U);
            float _S4 = aMeta_0.x;
            if(_S4 > 0.0f)
            {
                auxVal_0 = _S4;
            }
            else
            {
                auxVal_0 = 0.5f;
            }
            float _S5 = aMeta_0.y;
            float slope_0;
            if(_S5 > 0.0f)
            {
                slope_0 = _S5;
            }
            else
            {
                slope_0 = 2.5f;
            }
            auxVal_0 = clamp(auxVal_0 + slope_0 * raw_0, 0.0f, 1.0f);
        }
        else
        {
            auxVal_0 = clamp(raw_0, 0.0f, 1.0f);
        }
    }
    else
    {
        auxVal_0 = 0.0f;
    }
    float4 outVal_0;
    if(chMode_0 == 0U)
    {
        outVal_0 = float4(auxVal_0, auxVal_0, auxVal_0, 1.0f);
    }
    else
    {
        float4 base_0 = float4(0.0f, 0.0f, 0.0f, 1.0f);
        if((pFlags_0 & 1U) == 0U)
        {
            base_0 = srcAuxOrAlb_0.Load(int3(int(_S2), int(_S3), int(0)));
        }
        if(chMode_0 == 1U)
        {
            base_0[int(0)] = auxVal_0;
        }
        else
        {
            if(chMode_0 == 2U)
            {
                base_0[1L] = auxVal_0;
            }
            else
            {
                if(chMode_0 == 3U)
                {
                    base_0[2L] = auxVal_0;
                }
                else
                {
                    if(chMode_0 == 4U)
                    {
                        base_0[3L] = auxVal_0;
                    }
                }
            }
        }
        if((pFlags_0 & 2U) != 0U)
        {
            base_0[3L] = 1.0f;
        }
        outVal_0 = base_0;
    }
    outAlbedoRough_0[dstXY_0] = outVal_0;
    return;
}

