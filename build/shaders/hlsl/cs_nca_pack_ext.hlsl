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
Texture2DArray<float4 > srcState_0 : register(t1);

StructuredBuffer<float4 > u_weights_0 : register(t0);

RWTexture2D<float4 > outAlbedoRough_0 : register(u1);

RWTexture2D<float4 > outNormalAoHeight_0 : register(u2);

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

float3 nca_ycocg_to_srgb_0(float Y_0, float Co_0, float Cg_0)
{
    float t_0 = Y_0 - 0.5f * Cg_0;
    float b_0 = t_0 - 0.5f * Co_0;
    return clamp(float3(b_0 + Co_0, t_0 + Cg_0, b_0), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}

[numthreads(8, 8, 1)]
void cs_nca_pack_ext(uint3 gid_0 : SV_DispatchThreadID)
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
    uint2 dstXY_0 = uint2(uint(int(gid_0.x) + u_cfg_0.tile_0.z), uint(int(gid_0.y) + u_cfg_0.tile_0.w));
    float4 extVal_0 = u_weights_0.Load(44U) + u_weights_0.Load(45U) * srcState_0.Load(int4(int(gid_0.x) + u_cfg_0.tile_0.x, int(gid_0.y) + u_cfg_0.tile_0.y, 2L, int(0)));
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
        float4 aMeta_0 = u_weights_0.Load(51U);
        float _S5 = aMeta_0.x;
        float _S6;
        if(_S5 > 0.0f)
        {
            _S6 = _S5;
        }
        else
        {
            _S6 = 0.5f;
        }
        float _S7 = aMeta_0.y;
        float _S8;
        if(_S7 > 0.0f)
        {
            _S8 = _S7;
        }
        else
        {
            _S8 = 2.5f;
        }
        float2 _S9 = float2(0.5f, 0.5f);
        bool _S10 = aniSlot_0 >= int(0);
        if(_S10)
        {
            _S1 = aniSlot_0 <= 2L;
        }
        else
        {
            _S1 = false;
        }
        float2 aniso01_0;
        if(_S1)
        {
            float2 a2_0 = float2(pick_f4_0(extVal_0, uint(aniSlot_0)), pick_f4_0(extVal_0, uint(aniSlot_0 + 1L)));
            float al_0 = length(a2_0);
            if(al_0 > 1.0f)
            {
                aniso01_0 = a2_0 * (1.0f / max(al_0, 1.00000001168609742e-07f));
            }
            else
            {
                aniso01_0 = a2_0;
            }
            aniso01_0 = float2(0.5f + 0.5f * aniso01_0.x, 0.5f + 0.5f * aniso01_0.y);
        }
        else
        {
            aniso01_0 = _S9;
        }
        float  outCh_0[4L];
        outCh_0[int(0)] = 1.0f;
        outCh_0[1L] = 1.0f;
        outCh_0[2L] = 1.0f;
        outCh_0[3L] = 1.0f;
        int s_0 = int(0);
        for(;;)
        {
            if(s_0 < 4L)
            {
            }
            else
            {
                break;
            }
            float raw_0 = pick_f4_0(extVal_0, uint(s_0));
            if(s_0 == _S2)
            {
                _S1 = true;
            }
            else
            {
                _S1 = s_0 == _S3;
            }
            if(_S1)
            {
                outCh_0[s_0] = clamp(raw_0, 0.0f, 1.0f);
            }
            else
            {
                if(s_0 == _S4)
                {
                    outCh_0[s_0] = clamp(_S6 + _S8 * raw_0, 0.0f, 1.0f);
                }
                else
                {
                    if(s_0 == aniSlot_0)
                    {
                        outCh_0[s_0] = aniso01_0.x;
                    }
                    else
                    {
                        bool _S11;
                        if(_S10)
                        {
                            _S11 = s_0 == (aniSlot_0 + 1L);
                        }
                        else
                        {
                            _S11 = false;
                        }
                        if(_S11)
                        {
                            outCh_0[s_0] = aniso01_0.y;
                        }
                    }
                }
            }
            s_0 = s_0 + 1L;
        }
        outAlbedoRough_0[dstXY_0] = float4(outCh_0[int(0)], outCh_0[1L], outCh_0[2L], outCh_0[3L]);
    }
    if((writeMask_0 & 2U) != 0U)
    {
        float3 _S12 = float3(0.0f, 0.0f, 0.0f);
        if(emMode_0 == 1U)
        {
            _S1 = emSlot_0 >= int(0);
        }
        else
        {
            _S1 = false;
        }
        if(_S1)
        {
            _S1 = emSlot_0 < 4L;
        }
        else
        {
            _S1 = false;
        }
        float3 em_srgb_0;
        if(_S1)
        {
            float3 c1_0 = u_weights_0.Load(48U).xyz;
            float3 c2_0 = u_weights_0.Load(49U).xyz;
            float3 c3_0 = u_weights_0.Load(50U).xyz;
            float t_1 = clamp((pick_f4_0(extVal_0, uint(emSlot_0)) - 0.02500000037252903f) / 0.97500002384185791f, 0.0f, 1.0f) * 3.0f;
            if(t_1 <= 1.0f)
            {
                em_srgb_0 = lerp(_S12, c1_0, (float3)t_1);
            }
            else
            {
                if(t_1 <= 2.0f)
                {
                    em_srgb_0 = lerp(c1_0, c2_0, (float3)(t_1 - 1.0f));
                }
                else
                {
                    em_srgb_0 = lerp(c2_0, c3_0, (float3)(t_1 - 2.0f));
                }
            }
            em_srgb_0 = clamp(em_srgb_0, _S12, float3(1.0f, 1.0f, 1.0f));
        }
        else
        {
            if(emMode_0 == 2U)
            {
                _S1 = emSlot_0 >= int(0);
            }
            else
            {
                _S1 = false;
            }
            if(_S1)
            {
                _S1 = emSlot_0 <= 1L;
            }
            else
            {
                _S1 = false;
            }
            if(_S1)
            {
                float3 rgb_raw_0 = nca_ycocg_to_srgb_0(pick_f4_0(extVal_0, uint(emSlot_0)), pick_f4_0(extVal_0, uint(emSlot_0 + 1L)), pick_f4_0(extVal_0, uint(emSlot_0 + 2L)));
                float _S13 = max(rgb_raw_0.x, max(rgb_raw_0.y, rgb_raw_0.z));
                if(_S13 > 0.02500000037252903f)
                {
                    em_srgb_0 = clamp(rgb_raw_0 * ((_S13 - 0.02500000037252903f) / (0.97500002384185791f * _S13)), _S12, float3(1.0f, 1.0f, 1.0f));
                }
                else
                {
                    em_srgb_0 = _S12;
                }
            }
            else
            {
                em_srgb_0 = _S12;
            }
        }
        outNormalAoHeight_0[dstXY_0] = float4(em_srgb_0, 1.0f);
    }
    return;
}

