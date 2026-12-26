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


#line 286
[numthreads(8, 8, 1)]
void cs_nca_pack_aux(uint3 gid_0 : SV_DispatchThreadID)
{

#line 287
    uint W_0 = u_cfg_0.dims_0.x;

#line 287
    bool _S1;
    if((gid_0.x) >= W_0)
    {

#line 288
        _S1 = true;

#line 288
    }
    else
    {

#line 288
        _S1 = (gid_0.y) >= W_0;

#line 288
    }

#line 288
    if(_S1)
    {

#line 288
        return;
    }
    int sx_0 = int(gid_0.x) + u_cfg_0.tile_0.x;
    int sy_0 = int(gid_0.y) + u_cfg_0.tile_0.y;
    uint _S2 = uint(int(gid_0.x) + u_cfg_0.tile_0.z);

#line 292
    uint _S3 = uint(int(gid_0.y) + u_cfg_0.tile_0.w);

#line 292
    uint2 dstXY_0 = uint2(_S2, _S3);

    float4 slotsA_0 = u_weights_0.Load(46U);
    int metSlot_0 = int(round(slotsA_0.x));
    int thkSlot_0 = int(round(slotsA_0.y));
    int opaSlot_0 = int(round(slotsA_0.z));

    uint chMode_0 = u_cfg_0.flags_0.x;
    uint pFlags_0 = u_cfg_0.flags_0.y;

#line 300
    int targetSlot_0;

    if((pFlags_0 & 4U) != 0U)
    {

#line 302
        targetSlot_0 = int(u_cfg_0.flags_0.z);

#line 302
    }
    else
    {

#line 304
        if(metSlot_0 >= int(0))
        {

#line 304
            targetSlot_0 = metSlot_0;

#line 304
        }
        else
        {

#line 306
            if(thkSlot_0 >= int(0))
            {

#line 306
                targetSlot_0 = thkSlot_0;

#line 306
            }
            else
            {

#line 308
                if(opaSlot_0 >= int(0))
                {

#line 308
                    targetSlot_0 = opaSlot_0;

#line 308
                }
                else
                {

#line 308
                    targetSlot_0 = int(-1);

#line 308
                }

#line 306
            }

#line 304
        }

#line 302
    }

#line 313
    if(targetSlot_0 >= int(0))
    {

#line 313
        _S1 = targetSlot_0 < int(4);

#line 313
    }
    else
    {

#line 313
        _S1 = false;

#line 313
    }

#line 313
    float auxVal_0;

#line 313
    if(_S1)
    {

        float raw_0 = pick_f4_0(u_weights_0.Load(44U) + u_weights_0.Load(45U) * srcState_0.Load(int4(sx_0, sy_0, int(2), int(0))), uint(targetSlot_0));
        if(targetSlot_0 == opaSlot_0)
        {

#line 318
            float4 aMeta_0 = u_weights_0.Load(51U);
            float _S4 = aMeta_0.x;

#line 319
            if(_S4 > 0.0f)
            {

#line 319
                auxVal_0 = _S4;

#line 319
            }
            else
            {

#line 319
                auxVal_0 = 0.5f;

#line 319
            }
            float _S5 = aMeta_0.y;

#line 320
            float slope_0;

#line 320
            if(_S5 > 0.0f)
            {

#line 320
                slope_0 = _S5;

#line 320
            }
            else
            {

#line 320
                slope_0 = 2.5f;

#line 320
            }

#line 320
            auxVal_0 = clamp(auxVal_0 + slope_0 * raw_0, 0.0f, 1.0f);

#line 317
        }
        else
        {

#line 317
            auxVal_0 = clamp(raw_0, 0.0f, 1.0f);

#line 317
        }

#line 313
    }
    else
    {

#line 313
        auxVal_0 = 0.0f;

#line 313
    }

#line 313
    float4 outVal_0;

#line 328
    if(chMode_0 == 0U)
    {

#line 328
        outVal_0 = float4(auxVal_0, auxVal_0, auxVal_0, 1.0f);

#line 328
    }
    else
    {
        float4 base_0 = float4(0.0f, 0.0f, 0.0f, 1.0f);
        if((pFlags_0 & 1U) == 0U)
        {

#line 333
            base_0 = srcAuxOrAlb_0.Load(int3(int(_S2), int(_S3), int(0)));

#line 332
        }


        if(chMode_0 == 1U)
        {

#line 335
            base_0[int(0)] = auxVal_0;

#line 335
        }
        else
        {

#line 336
            if(chMode_0 == 2U)
            {

#line 336
                base_0[int(1)] = auxVal_0;

#line 336
            }
            else
            {

#line 337
                if(chMode_0 == 3U)
                {

#line 337
                    base_0[int(2)] = auxVal_0;

#line 337
                }
                else
                {

#line 338
                    if(chMode_0 == 4U)
                    {

#line 338
                        base_0[int(3)] = auxVal_0;

#line 338
                    }

#line 337
                }

#line 336
            }

#line 335
        }



        if((pFlags_0 & 2U) != 0U)
        {

#line 339
            base_0[int(3)] = 1.0f;

#line 339
        }

#line 339
        outVal_0 = base_0;

#line 328
    }

#line 342
    outAlbedoRough_0[dstXY_0] = outVal_0;
    return;
}

