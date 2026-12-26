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



Texture2D<float4 > srcAuxOrAlb_0 : register(t2);


#line 48
Texture2D<float4 > srcNrmAoH_0 : register(t3);


#line 49
Texture2D<float4 > srcAuxMap_0 : register(t4);


#line 45
RWTexture2D<float4 > outAlbedoRough_0 : register(u1);


#line 46
RWTexture2D<float4 > outNormalAoHeight_0 : register(u2);



RWTexture2D<float4 > outGltfOrm_0 : register(u3);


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


#line 274 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float2 clamp_normal_disk_0(float2 nxy_in_0, float lim_0)
{

#line 275
    float l_0 = length(nxy_in_0);

#line 275
    float2 _S1;
    if(l_0 > lim_0)
    {

#line 276
        _S1 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07f));

#line 276
    }
    else
    {

#line 276
        _S1 = nxy_in_0;

#line 276
    }

#line 276
    return _S1;
}


#line 445 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_nca_pbr.slang"
[numthreads(8, 8, 1)]
void cs_pack_gltf_pbr(uint3 gid_0 : SV_DispatchThreadID)
{

#line 446
    uint W_0 = u_cfg_0.dims_0.x;

#line 446
    uint H_0;
    if((u_cfg_0.dims_0.y) > 0U)
    {

#line 447
        H_0 = u_cfg_0.dims_0.y;

#line 447
    }
    else
    {

#line 447
        H_0 = W_0;

#line 447
    }

#line 447
    bool _S2;
    if((gid_0.x) >= W_0)
    {

#line 448
        _S2 = true;

#line 448
    }
    else
    {

#line 448
        _S2 = (gid_0.y) >= H_0;

#line 448
    }

#line 448
    if(_S2)
    {

#line 448
        return;
    }

    uint2 dstXY_0 = uint2(uint(int(gid_0.x) + u_cfg_0.tile_0.z), uint(int(gid_0.y) + u_cfg_0.tile_0.w));

    int3 _S3 = int3(int2(int(gid_0.x) + u_cfg_0.tile_0.x, int(gid_0.y) + u_cfg_0.tile_0.y), int(0));

#line 453
    float4 albRgh_0 = srcAuxOrAlb_0.Load(_S3);
    float4 nrmAoH_0 = srcNrmAoH_0.Load(_S3);
    uint packMode_0 = u_cfg_0.flags_0.y;

#line 455
    int metSlot_0;

#line 455
    int thkSlot_0;

#line 455
    int opaSlot_0;

#line 455
    int aniSlot_0;

#line 462
    if((u_cfg_0.flags_0.w) != 0U)
    {

#line 463
        uint pk_0 = u_cfg_0.flags_0.x;

        int _S4 = int((pk_0 >> 4U) & 15U) - int(1);
        int _S5 = int((pk_0 >> 8U) & 15U) - int(1);
        int _S6 = int((pk_0 >> 12U) & 15U) - int(1);

#line 467
        metSlot_0 = int(pk_0 & 15U) - int(1);

#line 467
        thkSlot_0 = _S4;

#line 467
        opaSlot_0 = _S5;

#line 467
        aniSlot_0 = _S6;

#line 462
    }
    else
    {

#line 469
        uint auxType_0 = u_cfg_0.flags_0.x;
        int auxCh_0 = int((u_cfg_0.flags_0.z) & 3U);
        if(auxType_0 == 1U)
        {

#line 471
            metSlot_0 = auxCh_0;

#line 471
            thkSlot_0 = int(-1);

#line 471
        }
        else
        {

#line 472
            if(auxType_0 == 2U)
            {

#line 472
                metSlot_0 = auxCh_0;

#line 472
            }
            else
            {

#line 472
                metSlot_0 = int(-1);

#line 472
            }

#line 459
            int _S7 = metSlot_0;

#line 459
            metSlot_0 = int(-1);

#line 459
            thkSlot_0 = _S7;

#line 471
        }

#line 471
        opaSlot_0 = int(-1);

#line 471
        aniSlot_0 = int(-1);

#line 462
    }

#line 475
    float4 _S8 = float4(0.0f, 0.0f, 0.0f, 1.0f);
    bool _S9 = metSlot_0 >= int(0);

#line 476
    if(_S9)
    {

#line 476
        _S2 = true;

#line 476
    }
    else
    {

#line 476
        _S2 = thkSlot_0 >= int(0);

#line 476
    }

#line 476
    if(_S2)
    {

#line 476
        _S2 = true;

#line 476
    }
    else
    {

#line 476
        _S2 = opaSlot_0 >= int(0);

#line 476
    }

#line 476
    if(_S2)
    {

#line 476
        _S2 = true;

#line 476
    }
    else
    {

#line 476
        _S2 = aniSlot_0 >= int(0);

#line 476
    }

#line 476
    float4 extPx_0;

#line 476
    if(_S2)
    {

#line 476
        extPx_0 = srcAuxMap_0.Load(_S3);

#line 476
    }
    else
    {

#line 476
        extPx_0 = _S8;

#line 476
    }

#line 476
    float tVal_0;



    if(packMode_0 == 1U)
    {

#line 481
        float hVal_0 = clamp(nrmAoH_0.w, 0.0f, 1.0f);
        float _S10 = clamp(u_cfg_0.aux_0.y, 0.0f, 1.0f);
        if(thkSlot_0 >= int(0))
        {

#line 483
            _S2 = thkSlot_0 < int(4);

#line 483
        }
        else
        {

#line 483
            _S2 = false;

#line 483
        }

#line 483
        if(_S2)
        {

#line 483
            tVal_0 = clamp(pick_f4_0(extPx_0, uint(thkSlot_0)), 0.0f, 1.0f);

#line 483
        }
        else
        {

#line 483
            tVal_0 = _S10;

#line 483
        }


        outAlbedoRough_0[dstXY_0] = float4(hVal_0, hVal_0, hVal_0, 1.0f);
        outNormalAoHeight_0[dstXY_0] = float4(tVal_0, tVal_0, tVal_0, 1.0f);

        if(aniSlot_0 >= int(0))
        {

#line 489
            _S2 = aniSlot_0 <= int(2);

#line 489
        }
        else
        {

#line 489
            _S2 = false;

#line 489
        }

#line 489
        if(_S2)
        {
            float2 a2_0 = float2(pick_f4_0(extPx_0, uint(aniSlot_0)) * 2.0f - 1.0f, pick_f4_0(extPx_0, uint(aniSlot_0 + int(1))) * 2.0f - 1.0f);



            float s_0 = clamp(length(a2_0), 0.0f, 1.0f);

#line 495
            float2 u2_0;
            if(s_0 > 0.00009999999747379f)
            {

#line 496
                u2_0 = a2_0 / s_0;

#line 496
            }
            else
            {

#line 496
                u2_0 = float2(1.0f, 0.0f);

#line 496
            }
            float _S11 = u2_0.x;

#line 497
            float cosT_0 = sqrt(max(0.5f * (1.0f + _S11), 0.0f));
            if((u2_0.y) >= 0.0f)
            {

#line 498
                tVal_0 = 1.0f;

#line 498
            }
            else
            {

#line 498
                tVal_0 = -1.0f;

#line 498
            }
            outGltfOrm_0[dstXY_0] = float4(0.5f + 0.5f * cosT_0, 0.5f + 0.5f * (tVal_0 * sqrt(max(0.5f * (1.0f - _S11), 0.0f))), s_0, 1.0f);

#line 489
        }
        else
        {

#line 501
            outGltfOrm_0[dstXY_0] = float4(hVal_0, tVal_0, 0.0f, 1.0f);

#line 489
        }

#line 503
        return;
    }

    float2 nxy_0 = clamp_normal_disk_0(nrmAoH_0.xy * 2.0f - 1.0f, 0.95999997854232788f);

    float3 n01_0 = float3(0.5f + 0.5f * nxy_0.x, 0.5f + 0.5f * nxy_0.y, 0.5f + 0.5f * sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.00999999977648258f)));

    float ao_0 = clamp(nrmAoH_0.z, 0.0f, 1.0f);
    float rgh_0 = clamp(albRgh_0.w, 0.04500000178813934f, 0.98000001907348633f);
    float _S12 = clamp(u_cfg_0.aux_0.x, 0.0f, 1.0f);
    if(_S9)
    {

#line 513
        _S2 = metSlot_0 < int(4);

#line 513
    }
    else
    {

#line 513
        _S2 = false;

#line 513
    }

#line 513
    if(_S2)
    {

#line 513
        tVal_0 = clamp(pick_f4_0(extPx_0, uint(metSlot_0)), 0.0f, 1.0f);

#line 513
    }
    else
    {

#line 513
        tVal_0 = _S12;

#line 513
    }



    if(opaSlot_0 >= int(0))
    {

#line 517
        _S2 = opaSlot_0 < int(4);

#line 517
    }
    else
    {

#line 517
        _S2 = false;

#line 517
    }

#line 517
    float opa_0;

#line 517
    if(_S2)
    {

#line 517
        opa_0 = clamp(pick_f4_0(extPx_0, uint(opaSlot_0)), 0.0f, 1.0f);

#line 517
    }
    else
    {

#line 517
        opa_0 = 1.0f;

#line 517
    }



    outAlbedoRough_0[dstXY_0] = float4(albRgh_0.xyz, opa_0);
    outNormalAoHeight_0[dstXY_0] = float4(n01_0, 1.0f);
    outGltfOrm_0[dstXY_0] = float4(ao_0, rgh_0, tVal_0, 1.0f);
    return;
}

