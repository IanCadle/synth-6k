#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 11 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_nca_pbr.slang"
struct NcaStepCfg_0
{
    uint4 dims_0;
    uint4 flags_0;
    float4 aux_0;
    int4 tile_0;
};


#line 40
cbuffer u_cfg_0 : register(b0)
{
    NcaStepCfg_0 u_cfg_0;
}

#line 41
StructuredBuffer<float4 > u_weights_0 : register(t0);


#line 42
Texture2DArray<float4 > srcState_0 : register(t1);




Texture2D<float4 > srcAuxOrAlb_0 : register(t2);


#line 45
RWTexture2D<float4 > outAlbedoRough_0 : register(u1);


#line 61
float pick_f4_0(float4 v_0, uint idx_0)
{

#line 62
    if(idx_0 == 1U)
    {

#line 62
        return v_0.y;
    }

#line 63
    if(idx_0 == 2U)
    {

#line 63
        return v_0.z;
    }

#line 64
    if(idx_0 == 3U)
    {

#line 64
        return v_0.w;
    }

#line 65
    return v_0.x;
}


#line 288
[numthreads(8, 8, 1)]
void cs_nca_pack_aux(uint3 gid_0 : SV_DispatchThreadID)
{

#line 289
    uint W_0 = u_cfg_0.dims_0.x;

#line 289
    bool _S1;
    if((gid_0.x) >= W_0)
    {

#line 290
        _S1 = true;

#line 290
    }
    else
    {

#line 290
        _S1 = (gid_0.y) >= W_0;

#line 290
    }

#line 290
    if(_S1)
    {

#line 290
        return;
    }
    int sx_0 = int(gid_0.x) + u_cfg_0.tile_0.x;
    int sy_0 = int(gid_0.y) + u_cfg_0.tile_0.y;
    uint _S2 = uint(int(gid_0.x) + u_cfg_0.tile_0.z);

#line 294
    uint _S3 = uint(int(gid_0.y) + u_cfg_0.tile_0.w);

#line 294
    uint2 dstXY_0 = uint2(_S2, _S3);

    float4 slotsA_0 = u_weights_0.Load(46U);
    int metSlot_0 = int(round(slotsA_0.x));
    int thkSlot_0 = int(round(slotsA_0.y));
    int opaSlot_0 = int(round(slotsA_0.z));

    uint chMode_0 = u_cfg_0.flags_0.x;
    uint pFlags_0 = u_cfg_0.flags_0.y;

#line 302
    int targetSlot_0;

    if((pFlags_0 & 4U) != 0U)
    {

#line 304
        targetSlot_0 = int(u_cfg_0.flags_0.z);

#line 304
    }
    else
    {

#line 306
        if(metSlot_0 >= int(0))
        {

#line 306
            targetSlot_0 = metSlot_0;

#line 306
        }
        else
        {

#line 308
            if(thkSlot_0 >= int(0))
            {

#line 308
                targetSlot_0 = thkSlot_0;

#line 308
            }
            else
            {

#line 310
                if(opaSlot_0 >= int(0))
                {

#line 310
                    targetSlot_0 = opaSlot_0;

#line 310
                }
                else
                {

#line 310
                    targetSlot_0 = -1L;

#line 310
                }

#line 308
            }

#line 306
        }

#line 304
    }

#line 315
    if(targetSlot_0 >= int(0))
    {

#line 315
        _S1 = targetSlot_0 < 4L;

#line 315
    }
    else
    {

#line 315
        _S1 = false;

#line 315
    }

#line 315
    float auxVal_0;

#line 315
    if(_S1)
    {

        float raw_0 = pick_f4_0(u_weights_0.Load(44U) + u_weights_0.Load(45U) * srcState_0.Load(int4(sx_0, sy_0, 2L, int(0))), uint(targetSlot_0));
        if(targetSlot_0 == opaSlot_0)
        {

#line 320
            float4 aMeta_0 = u_weights_0.Load(51U);
            float _S4 = aMeta_0.x;

#line 321
            if(_S4 > 0.0f)
            {

#line 321
                auxVal_0 = _S4;

#line 321
            }
            else
            {

#line 321
                auxVal_0 = 0.5f;

#line 321
            }
            float _S5 = aMeta_0.y;

#line 322
            float slope_0;

#line 322
            if(_S5 > 0.0f)
            {

#line 322
                slope_0 = _S5;

#line 322
            }
            else
            {

#line 322
                slope_0 = 2.5f;

#line 322
            }

#line 322
            auxVal_0 = clamp(auxVal_0 + slope_0 * raw_0, 0.0f, 1.0f);

#line 319
        }
        else
        {

#line 319
            auxVal_0 = clamp(raw_0, 0.0f, 1.0f);

#line 319
        }

#line 315
    }
    else
    {

#line 315
        auxVal_0 = 0.0f;

#line 315
    }

#line 315
    float4 outVal_0;

#line 330
    if(chMode_0 == 0U)
    {

#line 330
        outVal_0 = float4(auxVal_0, auxVal_0, auxVal_0, 1.0f);

#line 330
    }
    else
    {
        float4 base_0 = float4(0.0f, 0.0f, 0.0f, 1.0f);
        if((pFlags_0 & 1U) == 0U)
        {

#line 335
            base_0 = srcAuxOrAlb_0.Load(int3(int(_S2), int(_S3), int(0)));

#line 334
        }


        if(chMode_0 == 1U)
        {

#line 337
            base_0[int(0)] = auxVal_0;

#line 337
        }
        else
        {

#line 338
            if(chMode_0 == 2U)
            {

#line 338
                base_0[1L] = auxVal_0;

#line 338
            }
            else
            {

#line 339
                if(chMode_0 == 3U)
                {

#line 339
                    base_0[2L] = auxVal_0;

#line 339
                }
                else
                {

#line 340
                    if(chMode_0 == 4U)
                    {

#line 340
                        base_0[3L] = auxVal_0;

#line 340
                    }

#line 339
                }

#line 338
            }

#line 337
        }



        if((pFlags_0 & 2U) != 0U)
        {

#line 341
            base_0[3L] = 1.0f;

#line 341
        }

#line 341
        outVal_0 = base_0;

#line 330
    }

#line 344
    outAlbedoRough_0[dstXY_0] = outVal_0;
    return;
}

