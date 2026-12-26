#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 9 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_ntc_blueprint.slang"
struct NtcCfg_0
{
    uint4 dims_0;
    uint4 flags_0;
    float4 aux_0;
    int4 tile_0;
};


#line 36
cbuffer u_cfg_0 : register(b0)
{
    NtcCfg_0 u_cfg_0;
}

#line 38
Texture2DArray<float4 > texG0_0 : register(t1);


#line 39
Texture2DArray<float4 > texG1_0 : register(t2);

RWTexture2DArray<float4 > dstState_0 : register(u0);


#line 37
StructuredBuffer<float4 > u_ntc_0 : register(t0);


#line 268
int wrap_or_clamp_0(int v_0, int dim_0, bool doClamp_0)
{

#line 269
    if(doClamp_0)
    {

#line 269
        return clamp(v_0, int(0), dim_0 - int(1));
    }

#line 270
    if(v_0 < int(0))
    {

#line 270
        return v_0 + dim_0;
    }

#line 271
    if(v_0 >= dim_0)
    {

#line 271
        return v_0 - dim_0;
    }

#line 272
    return v_0;
}

float4 load_delta_0(int x_0, int y_0, int g_0)
{

#line 276
    int4 _S1 = int4(x_0, y_0, g_0, int(0));

#line 276
    return texG1_0.Load(_S1) - texG0_0.Load(_S1);
}


#line 43
float ntc_pick4_0(float4 v_1, uint k_0)
{

#line 44
    if(k_0 == 1U)
    {

#line 44
        return v_1.y;
    }

#line 45
    if(k_0 == 2U)
    {

#line 45
        return v_1.z;
    }

#line 46
    if(k_0 == 3U)
    {

#line 46
        return v_1.w;
    }

#line 47
    return v_1.x;
}

float4 ntc_set4_0(float4 v_2, uint k_1, float val_0)
{

#line 51
    if(k_1 == 0U)
    {

#line 51
        return float4(val_0, v_2.y, v_2.z, v_2.w);
    }

#line 52
    if(k_1 == 1U)
    {

#line 52
        return float4(v_2.x, val_0, v_2.z, v_2.w);
    }

#line 53
    if(k_1 == 2U)
    {

#line 53
        return float4(v_2.x, v_2.y, val_0, v_2.w);
    }

#line 54
    return float4(v_2.x, v_2.y, v_2.z, val_0);
}


#line 79
float3 ntc_ycocg_to_srgb_0(float Y_0, float Co_0, float Cg_0)
{

#line 80
    float t_0 = Y_0 - 0.5f * Cg_0;

    float b_0 = t_0 - 0.5f * Co_0;

    return clamp(float3(b_0 + Co_0, t_0 + Cg_0, b_0), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}


#line 287
[numthreads(8, 8, 1)]
void cs_ntc_fuse_residual(uint3 gid_0 : SV_DispatchThreadID)
{

#line 287
    float4 g2Gate_0;
    uint W_0 = u_cfg_0.dims_0.x;
    uint H_0 = u_cfg_0.dims_0.y;

#line 289
    bool _S2;
    if((gid_0.x) >= W_0)
    {

#line 290
        _S2 = true;

#line 290
    }
    else
    {

#line 290
        _S2 = (gid_0.y) >= H_0;

#line 290
    }

#line 290
    if(_S2)
    {

#line 290
        return;
    }
    int r_0 = int(max(u_cfg_0.dims_0.z, 1U));
    uint fuseFlags_0 = u_cfg_0.dims_0.w;
    bool outResOnly_0 = (fuseFlags_0 & 1U) != 0U;
    bool doClamp_1 = (fuseFlags_0 & 6U) != 0U;


    float _S3 = max(u_cfg_0.aux_0.y, 0.0f);

    int ix_0 = int(gid_0.x);
    int iy_0 = int(gid_0.y);
    int iW_0 = int(W_0);
    int iH_0 = int(H_0);
    int xm_0 = wrap_or_clamp_0(ix_0 - r_0, iW_0, doClamp_1);
    int xp_0 = wrap_or_clamp_0(ix_0 + r_0, iW_0, doClamp_1);
    int ym_0 = wrap_or_clamp_0(iy_0 - r_0, iH_0, doClamp_1);
    int yp_0 = wrap_or_clamp_0(iy_0 + r_0, iH_0, doClamp_1);

    float4 base3_0 = texG0_0.Load(int4(ix_0, iy_0, int(3), int(0)));
    float gate_0 = max(u_cfg_0.aux_0.x, 0.0f) / (1.0f + exp(- clamp(base3_0.w, -12.0f, 12.0f)));

    float4 maxV_0 = float4(_S3, _S3, _S3, _S3);
    float4 minV_0 = - maxV_0;
    float4 lo_0 = float4(-4.0f, -4.0f, -4.0f, -4.0f);
    float4 hi_0 = float4(4.0f, 4.0f, 4.0f, 4.0f);
    uint2 dstXY_0 = uint2(uint(ix_0 + u_cfg_0.tile_0.z), uint(iy_0 + u_cfg_0.tile_0.w));

#line 316
    int g_1 = int(0);


    for(;;)
    {

#line 319
        if(g_1 < int(2))
        {
        }
        else
        {

#line 319
            break;
        }

#line 320
        float4 base_0 = texG0_0.Load(int4(ix_0, iy_0, g_1, int(0)));


        float4 hp_0 = clamp(load_delta_0(ix_0, iy_0, g_1) - 0.25f * (load_delta_0(xm_0, iy_0, g_1) + load_delta_0(xp_0, iy_0, g_1) + load_delta_0(ix_0, ym_0, g_1) + load_delta_0(ix_0, yp_0, g_1)), minV_0, maxV_0) * gate_0;
        uint3 _S4 = uint3(dstXY_0, uint(g_1));

#line 324
        if(outResOnly_0)
        {

#line 324
            g2Gate_0 = hp_0;

#line 324
        }
        else
        {

#line 324
            g2Gate_0 = clamp(base_0 + hp_0, lo_0, hi_0);

#line 324
        }

#line 324
        dstState_0[_S4] = g2Gate_0;

#line 319
        g_1 = g_1 + int(1);

#line 319
    }

#line 329
    float4 base2_0 = texG0_0.Load(int4(ix_0, iy_0, int(2), int(0)));


    float4 hp2_0 = clamp(load_delta_0(ix_0, iy_0, int(2)) - 0.25f * (load_delta_0(xm_0, iy_0, int(2)) + load_delta_0(xp_0, iy_0, int(2)) + load_delta_0(ix_0, ym_0, int(2)) + load_delta_0(ix_0, yp_0, int(2))), minV_0, maxV_0);

    float4 extVal_0 = u_ntc_0.Load(44U) + u_ntc_0.Load(45U) * base2_0;
    float4 slotsA_0 = u_ntc_0.Load(46U);

    int opaSlot_0 = int(round(slotsA_0.z));
    int emSlot_0 = int(round(slotsA_0.w));
    uint emMode_0 = uint(max(round(u_ntc_0.Load(47U).y), 0.0f));

    float4 g2Gate_1 = float4(gate_0, gate_0, gate_0, gate_0);
    if(opaSlot_0 >= int(0))
    {

#line 342
        _S2 = opaSlot_0 < int(4);

#line 342
    }
    else
    {

#line 342
        _S2 = false;

#line 342
    }

#line 342
    if(_S2)
    {

#line 343
        uint _S5 = uint(opaSlot_0);

#line 343
        if((abs(ntc_pick4_0(extVal_0, _S5))) > 0.34999999403953552f)
        {

#line 343
            g2Gate_0 = ntc_set4_0(g2Gate_1, _S5, 0.0f);

#line 343
        }
        else
        {

#line 343
            g2Gate_0 = g2Gate_1;

#line 343
        }

#line 342
    }
    else
    {

#line 342
        g2Gate_0 = g2Gate_1;

#line 342
    }

#line 347
    if(emMode_0 == 1U)
    {

#line 347
        _S2 = emSlot_0 >= int(0);

#line 347
    }
    else
    {

#line 347
        _S2 = false;

#line 347
    }

#line 347
    if(_S2)
    {

#line 347
        _S2 = emSlot_0 < int(4);

#line 347
    }
    else
    {

#line 347
        _S2 = false;

#line 347
    }

#line 347
    if(_S2)
    {

#line 348
        uint _S6 = uint(emSlot_0);

#line 348
        if((ntc_pick4_0(extVal_0, _S6)) <= 0.02500000037252903f)
        {

#line 348
            g2Gate_0 = ntc_set4_0(g2Gate_0, _S6, 0.0f);

#line 348
        }
        else
        {

#line 348
        }

#line 347
    }
    else
    {

        if(emMode_0 == 2U)
        {

#line 351
            _S2 = emSlot_0 >= int(0);

#line 351
        }
        else
        {

#line 351
            _S2 = false;

#line 351
        }

#line 351
        if(_S2)
        {

#line 351
            _S2 = emSlot_0 <= int(1);

#line 351
        }
        else
        {

#line 351
            _S2 = false;

#line 351
        }

#line 351
        if(_S2)
        {
            uint _S7 = uint(emSlot_0);
            uint _S8 = uint(emSlot_0 + int(1));
            uint _S9 = uint(emSlot_0 + int(2));

#line 352
            float3 rgbRaw_0 = ntc_ycocg_to_srgb_0(ntc_pick4_0(extVal_0, _S7), ntc_pick4_0(extVal_0, _S8), ntc_pick4_0(extVal_0, _S9));

#line 358
            if((max(rgbRaw_0.x, max(rgbRaw_0.y, rgbRaw_0.z))) <= 0.02500000037252903f)
            {

#line 358
                g2Gate_0 = ntc_set4_0(ntc_set4_0(ntc_set4_0(g2Gate_0, _S7, 0.0f), _S8, 0.0f), _S9, 0.0f);

#line 358
            }
            else
            {

#line 358
            }

#line 351
        }
        else
        {

#line 351
        }

#line 347
    }

#line 364
    float4 res2_0 = hp2_0 * g2Gate_0;
    uint3 _S10 = uint3(dstXY_0, 2U);

#line 365
    if(outResOnly_0)
    {

#line 365
        g2Gate_0 = res2_0;

#line 365
    }
    else
    {

#line 365
        g2Gate_0 = clamp(base2_0 + res2_0, lo_0, hi_0);

#line 365
    }

#line 365
    dstState_0[_S10] = g2Gate_0;



    uint3 _S11 = uint3(dstXY_0, 3U);

#line 369
    if(outResOnly_0)
    {

#line 369
        g2Gate_0 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 369
    }
    else
    {

#line 369
        g2Gate_0 = clamp(base3_0, lo_0, hi_0);

#line 369
    }

#line 369
    dstState_0[_S11] = g2Gate_0;
    return;
}

