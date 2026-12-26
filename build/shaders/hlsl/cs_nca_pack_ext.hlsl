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

#line 42
Texture2DArray<float4 > srcState_0 : register(t1);


#line 41
StructuredBuffer<float4 > u_weights_0 : register(t0);



RWTexture2D<float4 > outAlbedoRough_0 : register(u1);


#line 46
RWTexture2D<float4 > outNormalAoHeight_0 : register(u2);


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


#line 74
float3 nca_ycocg_to_srgb_0(float Y_0, float Co_0, float Cg_0)
{

#line 75
    float t_0 = Y_0 - 0.5f * Cg_0;

    float b_0 = t_0 - 0.5f * Co_0;

    return clamp(float3(b_0 + Co_0, t_0 + Cg_0, b_0), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}


#line 353
[numthreads(8, 8, 1)]
void cs_nca_pack_ext(uint3 gid_0 : SV_DispatchThreadID)
{

#line 354
    uint W_0 = u_cfg_0.dims_0.x;

#line 354
    bool _S1;
    if((gid_0.x) >= W_0)
    {

#line 355
        _S1 = true;

#line 355
    }
    else
    {

#line 355
        _S1 = (gid_0.y) >= W_0;

#line 355
    }

#line 355
    if(_S1)
    {

#line 355
        return;
    }


    uint2 dstXY_0 = uint2(uint(int(gid_0.x) + u_cfg_0.tile_0.z), uint(int(gid_0.y) + u_cfg_0.tile_0.w));


    float4 extVal_0 = u_weights_0.Load(44U) + u_weights_0.Load(45U) * srcState_0.Load(int4(int(gid_0.x) + u_cfg_0.tile_0.x, int(gid_0.y) + u_cfg_0.tile_0.y, int(2), int(0)));

    float4 slotsA_0 = u_weights_0.Load(46U);
    float4 slotsB_0 = u_weights_0.Load(47U);
    int _S2 = int(round(slotsA_0.x));
    int _S3 = int(round(slotsA_0.y));
    int _S4 = int(round(slotsA_0.z));
    int emSlot_0 = int(round(slotsA_0.w));
    int aniSlot_0 = int(round(slotsB_0.x));
    uint emMode_0 = uint(max(round(slotsB_0.y), 0.0f));

    uint writeMask_0 = u_cfg_0.flags_0.x;
    if((writeMask_0 & 1U) != 0U)
    {

#line 375
        float4 aMeta_0 = u_weights_0.Load(51U);
        float _S5 = aMeta_0.x;

#line 376
        float _S6;

#line 376
        if(_S5 > 0.0f)
        {

#line 376
            _S6 = _S5;

#line 376
        }
        else
        {

#line 376
            _S6 = 0.5f;

#line 376
        }
        float _S7 = aMeta_0.y;

#line 377
        float _S8;

#line 377
        if(_S7 > 0.0f)
        {

#line 377
            _S8 = _S7;

#line 377
        }
        else
        {

#line 377
            _S8 = 2.5f;

#line 377
        }


        float2 _S9 = float2(0.5f, 0.5f);
        bool _S10 = aniSlot_0 >= int(0);

#line 381
        if(_S10)
        {

#line 381
            _S1 = aniSlot_0 <= int(2);

#line 381
        }
        else
        {

#line 381
            _S1 = false;

#line 381
        }

#line 381
        float2 aniso01_0;

#line 381
        if(_S1)
        {

#line 382
            float2 a2_0 = float2(pick_f4_0(extVal_0, uint(aniSlot_0)), pick_f4_0(extVal_0, uint(aniSlot_0 + int(1))));
            float al_0 = length(a2_0);
            if(al_0 > 1.0f)
            {

#line 384
                aniso01_0 = a2_0 * (1.0f / max(al_0, 1.00000001168609742e-07f));

#line 384
            }
            else
            {

#line 384
                aniso01_0 = a2_0;

#line 384
            }

#line 384
            aniso01_0 = float2(0.5f + 0.5f * aniso01_0.x, 0.5f + 0.5f * aniso01_0.y);

#line 381
        }
        else
        {

#line 381
            aniso01_0 = _S9;

#line 381
        }

#line 388
        float  outCh_0[int(4)];

#line 388
        outCh_0[int(0)] = 1.0f;

#line 388
        outCh_0[int(1)] = 1.0f;

#line 388
        outCh_0[int(2)] = 1.0f;

#line 388
        outCh_0[int(3)] = 1.0f;

#line 388
        int s_0 = int(0);
        for(;;)
        {

#line 389
            if(s_0 < int(4))
            {
            }
            else
            {

#line 389
                break;
            }

#line 390
            float raw_0 = pick_f4_0(extVal_0, uint(s_0));
            if(s_0 == _S2)
            {

#line 391
                _S1 = true;

#line 391
            }
            else
            {

#line 391
                _S1 = s_0 == _S3;

#line 391
            }

#line 391
            if(_S1)
            {

#line 392
                outCh_0[s_0] = clamp(raw_0, 0.0f, 1.0f);

#line 391
            }
            else
            {

#line 393
                if(s_0 == _S4)
                {

#line 394
                    outCh_0[s_0] = clamp(_S6 + _S8 * raw_0, 0.0f, 1.0f);

#line 393
                }
                else
                {

#line 395
                    if(s_0 == aniSlot_0)
                    {

#line 396
                        outCh_0[s_0] = aniso01_0.x;

#line 395
                    }
                    else
                    {

#line 395
                        bool _S11;

                        if(_S10)
                        {

#line 397
                            _S11 = s_0 == (aniSlot_0 + int(1));

#line 397
                        }
                        else
                        {

#line 397
                            _S11 = false;

#line 397
                        }

#line 397
                        if(_S11)
                        {

#line 398
                            outCh_0[s_0] = aniso01_0.y;

#line 397
                        }

#line 395
                    }

#line 393
                }

#line 391
            }

#line 389
            s_0 = s_0 + int(1);

#line 389
        }

#line 401
        outAlbedoRough_0[dstXY_0] = float4(outCh_0[int(0)], outCh_0[int(1)], outCh_0[int(2)], outCh_0[int(3)]);

#line 374
    }

#line 404
    if((writeMask_0 & 2U) != 0U)
    {

#line 405
        float3 _S12 = float3(0.0f, 0.0f, 0.0f);
        if(emMode_0 == 1U)
        {

#line 406
            _S1 = emSlot_0 >= int(0);

#line 406
        }
        else
        {

#line 406
            _S1 = false;

#line 406
        }

#line 406
        if(_S1)
        {

#line 406
            _S1 = emSlot_0 < int(4);

#line 406
        }
        else
        {

#line 406
            _S1 = false;

#line 406
        }

#line 406
        float3 em_srgb_0;

#line 406
        if(_S1)
        {


            float3 c1_0 = u_weights_0.Load(48U).xyz;
            float3 c2_0 = u_weights_0.Load(49U).xyz;
            float3 c3_0 = u_weights_0.Load(50U).xyz;
            float t_1 = clamp((pick_f4_0(extVal_0, uint(emSlot_0)) - 0.02500000037252903f) / 0.97500002384185791f, 0.0f, 1.0f) * 3.0f;
            if(t_1 <= 1.0f)
            {

#line 414
                em_srgb_0 = lerp(_S12, c1_0, (float3)t_1);

#line 414
            }
            else
            {

#line 415
                if(t_1 <= 2.0f)
                {

#line 415
                    em_srgb_0 = lerp(c1_0, c2_0, (float3)(t_1 - 1.0f));

#line 415
                }
                else
                {

#line 415
                    em_srgb_0 = lerp(c2_0, c3_0, (float3)(t_1 - 2.0f));

#line 415
                }

#line 414
            }

#line 414
            em_srgb_0 = clamp(em_srgb_0, _S12, float3(1.0f, 1.0f, 1.0f));

#line 406
        }
        else
        {

#line 418
            if(emMode_0 == 2U)
            {

#line 418
                _S1 = emSlot_0 >= int(0);

#line 418
            }
            else
            {

#line 418
                _S1 = false;

#line 418
            }

#line 418
            if(_S1)
            {

#line 418
                _S1 = emSlot_0 <= int(1);

#line 418
            }
            else
            {

#line 418
                _S1 = false;

#line 418
            }

#line 418
            if(_S1)
            {



                float3 rgb_raw_0 = nca_ycocg_to_srgb_0(pick_f4_0(extVal_0, uint(emSlot_0)), pick_f4_0(extVal_0, uint(emSlot_0 + int(1))), pick_f4_0(extVal_0, uint(emSlot_0 + int(2))));
                float _S13 = max(rgb_raw_0.x, max(rgb_raw_0.y, rgb_raw_0.z));
                if(_S13 > 0.02500000037252903f)
                {

#line 425
                    em_srgb_0 = clamp(rgb_raw_0 * ((_S13 - 0.02500000037252903f) / (0.97500002384185791f * _S13)), _S12, float3(1.0f, 1.0f, 1.0f));

#line 425
                }
                else
                {

#line 425
                    em_srgb_0 = _S12;

#line 425
                }

#line 418
            }
            else
            {

#line 418
                em_srgb_0 = _S12;

#line 418
            }

#line 406
        }

#line 429
        outNormalAoHeight_0[dstXY_0] = float4(em_srgb_0, 1.0f);

#line 404
    }

#line 431
    return;
}

