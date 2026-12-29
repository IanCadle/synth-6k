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

SamplerState wrapSmp_0 : register(s0);

RWTexture2DArray<float4 > dstState_0 : register(u0);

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

float nca_anchor_gain_0(uint level_0)
{
    uint _S1 = min(level_0, 7U);
    float4 g_0;
    if(_S1 < 4U)
    {
        g_0 = u_weights_0.Load(36U);
    }
    else
    {
        g_0 = u_weights_0.Load(37U);
    }
    return pick_f4_0(g_0, _S1 & 3U);
}

float nca_u11_0(uint gx_0, uint gy_0, uint ch_0, uint level_1, uint seed_0)
{
    uint h_0 = ((gx_0 * 2654435761U) ^ (gy_0 * 2246822519U)) ^ ((ch_0 + level_1 * 37U + seed_0 * 131U) * 3266489917U);
    uint h_1 = (h_0 ^ (h_0 >> 15U)) * 739982445U;
    uint h_2 = (h_1 ^ (h_1 >> 12U)) * 695872825U;
    return float((h_2 ^ (h_2 >> 15U)) & 65535U) / 32767.5f - 1.0f;
}

[numthreads(8, 8, 1)]
void cs_nca_upsample(uint3 gid_0 : SV_DispatchThreadID)
{
    uint W_0 = u_cfg_0.dims_0.x;
    bool _S2;
    if((gid_0.x) >= W_0)
    {
        _S2 = true;
    }
    else
    {
        _S2 = (gid_0.y) >= W_0;
    }
    if(_S2)
    {
        return;
    }
    uint level_2 = u_cfg_0.dims_0.z;
    uint seed_1 = u_cfg_0.flags_0.y;
    bool _S3 = (u_cfg_0.flags_0.z) != 0U;
    float _S4;
    if((u_cfg_0.aux_0.w) > 0.0f)
    {
        _S4 = u_cfg_0.aux_0.w;
    }
    else
    {
        _S4 = 1.0f;
    }
    int fullW_0;
    if((u_cfg_0.tile_0.z) > int(0))
    {
        fullW_0 = u_cfg_0.tile_0.z;
    }
    else
    {
        fullW_0 = int(W_0);
    }
    int _S5 = (int(gid_0.x) + u_cfg_0.tile_0.x) % fullW_0;
    int gx_i_0 = (_S5 + fullW_0) % fullW_0;
    int _S6 = (int(gid_0.y) + u_cfg_0.tile_0.y) % fullW_0;
    int gy_i_0 = (_S6 + fullW_0) % fullW_0;
    uint gx_1 = uint(gx_i_0);
    uint gy_1 = uint(gy_i_0);
    float2 uv_0;
    if((u_cfg_0.tile_0.w) > int(0))
    {
        uv_0 = (float2(gid_0.xy) + float2(0.5f, 0.5f) + float2(u_cfg_0.aux_0.y, u_cfg_0.aux_0.z)) / float(u_cfg_0.tile_0.w);
    }
    else
    {
        uv_0 = (float2(float(gx_1), float(gy_1)) + 0.5f) / float(fullW_0);
    }
    float aGain_0 = nca_anchor_gain_0(level_2);
    float4 _S7 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float4 anchor3_0 = _S7;
    uint g_1;
    if(aGain_0 > 9.9999997473787516e-06f)
    {
        float _S8 = float(fullW_0);
        float _S9 = (float(gx_1) + 0.5f) / _S8 + (0.5f + 0.5f * nca_u11_0(0U, 0U, 91U, 0U, seed_1));
        float _S10 = (float(gy_1) + 0.5f) / _S8 + (0.5f + 0.5f * nca_u11_0(0U, 0U, 97U, 0U, seed_1));
        float _S11 = _S8 * 0.49000000953674316f;
        g_1 = 0U;
        for(;;)
        {
            if(g_1 < 3U)
            {
            }
            else
            {
                break;
            }
            float4 hA_0 = u_weights_0.Load(38U + g_1);
            float _S12 = hA_0.z;
            if(_S12 > 9.9999997473787516e-06f)
            {
                if((abs(hA_0.x)) > 0.5f)
                {
                    _S2 = true;
                }
                else
                {
                    _S2 = (abs(hA_0.y)) > 0.5f;
                }
            }
            else
            {
                _S2 = false;
            }
            bool _S13;
            if(_S2)
            {
                _S13 = (abs(hA_0.x)) < _S11;
            }
            else
            {
                _S13 = false;
            }
            bool _S14;
            if(_S13)
            {
                _S14 = (abs(hA_0.y)) < _S11;
            }
            else
            {
                _S14 = false;
            }
            if(_S14)
            {
                float ph_0 = 6.2831854820251465f * (hA_0.x * _S9 + hA_0.y * _S10) + hA_0.w;
                float sc_0 = aGain_0 * _S12;
                anchor3_0[int(0)] = anchor3_0[int(0)] + sc_0 * cos(ph_0);
                anchor3_0[1L] = anchor3_0[1L] + sc_0 * sin(ph_0);
            }
            float4 hB_0 = u_weights_0.Load(41U + g_1);
            float _S15 = hB_0.z;
            bool _S16;
            if(_S15 > 9.9999997473787516e-06f)
            {
                if((abs(hB_0.x)) > 0.5f)
                {
                    _S16 = true;
                }
                else
                {
                    _S16 = (abs(hB_0.y)) > 0.5f;
                }
            }
            else
            {
                _S16 = false;
            }
            bool _S17;
            if(_S16)
            {
                _S17 = (abs(hB_0.x)) < _S11;
            }
            else
            {
                _S17 = false;
            }
            bool _S18;
            if(_S17)
            {
                _S18 = (abs(hB_0.y)) < _S11;
            }
            else
            {
                _S18 = false;
            }
            if(_S18)
            {
                float ph_1 = 6.2831854820251465f * (hB_0.x * _S9 + hB_0.y * _S10) + hB_0.w;
                float sc_1 = aGain_0 * _S15;
                anchor3_0[2L] = anchor3_0[2L] + sc_1 * cos(ph_1);
                anchor3_0[3L] = anchor3_0[3L] + sc_1 * sin(ph_1);
            }
            g_1 = g_1 + 1U;
        }
    }
    uint _S19 = 4U + min(level_2, 7U) * 4U;
    g_1 = 0U;
    for(;;)
    {
        if(g_1 < 4U)
        {
        }
        else
        {
            break;
        }
        float4 base_0;
        if(_S3)
        {
            base_0 = srcState_0.SampleLevel(wrapSmp_0, float3(uv_0, float(g_1)), 0.0f);
        }
        else
        {
            base_0 = _S7;
        }
        float4 ns_0 = u_weights_0.Load(_S19 + g_1) * _S4;
        uint c0_0 = g_1 * 4U;
        float4 n_0 = float4(ns_0.x * nca_u11_0(gx_1, gy_1, c0_0, level_2, seed_1), ns_0.y * nca_u11_0(gx_1, gy_1, c0_0 + 1U, level_2, seed_1), ns_0.z * nca_u11_0(gx_1, gy_1, c0_0 + 2U, level_2, seed_1), ns_0.w * nca_u11_0(gx_1, gy_1, c0_0 + 3U, level_2, seed_1));
        float4 add_0;
        if(g_1 == 3U)
        {
            add_0 = n_0 + anchor3_0;
        }
        else
        {
            add_0 = n_0;
        }
        dstState_0[uint3(gid_0.xy, g_1)] = clamp(base_0 + add_0, float4(-4.0f, -4.0f, -4.0f, -4.0f), float4(4.0f, 4.0f, 4.0f, 4.0f));
        g_1 = g_1 + 1U;
    }
    return;
}

