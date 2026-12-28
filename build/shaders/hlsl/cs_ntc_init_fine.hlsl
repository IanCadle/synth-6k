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


#line 40
SamplerState smp_0 : register(s0);


#line 37
StructuredBuffer<float4 > u_ntc_0 : register(t0);



RWTexture2DArray<float4 > dstState_0 : register(u0);


#line 71
float ntc_u11_0(uint gx_0, uint gy_0, uint ch_0, uint level_0, uint seed_0)
{

#line 72
    uint h_0 = ((gx_0 * 2654435761U) ^ (gy_0 * 2246822519U)) ^ ((ch_0 + level_0 * 37U + seed_0 * 131U) * 3266489917U);
    uint h_1 = (h_0 ^ (h_0 >> 15U)) * 739982445U;
    uint h_2 = (h_1 ^ (h_1 >> 12U)) * 695872825U;

    return float((h_2 ^ (h_2 >> 15U)) & 65535U) / 32767.5f - 1.0f;
}


#line 233
[numthreads(8, 8, 1)]
void cs_ntc_init_fine(uint3 gid_0 : SV_DispatchThreadID)
{

#line 234
    uint W_0 = u_cfg_0.dims_0.x;
    uint H_0 = u_cfg_0.dims_0.y;

#line 235
    bool _S1;
    if((gid_0.x) >= W_0)
    {

#line 236
        _S1 = true;

#line 236
    }
    else
    {

#line 236
        _S1 = (gid_0.y) >= H_0;

#line 236
    }

#line 236
    if(_S1)
    {

#line 236
        return;
    }
    uint _S2 = min(u_cfg_0.dims_0.z, 7U);
    uint _S3 = u_cfg_0.dims_0.w;
    bool _S4 = (u_cfg_0.flags_0.x) != 0U;
    bool borderClamp_0 = (u_cfg_0.flags_0.y) != 0U;
    int fullW_0 = int(max(u_cfg_0.flags_0.z, W_0));
    int fullH_0 = int(max(u_cfg_0.flags_0.w, H_0));
    float _S5 = u_cfg_0.aux_0.x;

    int gx_i_0 = int(gid_0.x) + u_cfg_0.tile_0.x;
    int gy_i_0 = int(gid_0.y) + u_cfg_0.tile_0.y;

#line 247
    uint gx_1;

    if(borderClamp_0)
    {

#line 249
        gx_1 = uint(clamp(gx_i_0, int(0), fullW_0 - 1L));

#line 249
    }
    else
    {

#line 250
        int _S6 = gx_i_0 % fullW_0;

#line 250
        int _S7 = (_S6 + fullW_0) % fullW_0;

#line 250
        gx_1 = uint(_S7);

#line 249
    }

#line 249
    uint gy_1;


    if(borderClamp_0)
    {

#line 252
        gy_1 = uint(clamp(gy_i_0, int(0), fullH_0 - 1L));

#line 252
    }
    else
    {

#line 253
        int _S8 = gy_i_0 % fullH_0;

#line 253
        int _S9 = (_S8 + fullH_0) % fullH_0;

#line 253
        gy_1 = uint(_S9);

#line 252
    }

#line 252
    float2 uv_0;



    if((u_cfg_0.aux_0.w) > 0.0f)
    {

#line 256
        uv_0 = (float2(gid_0.xy) + float2(0.50019997358322144f, 0.50019997358322144f) + float2(u_cfg_0.aux_0.y, u_cfg_0.aux_0.z)) / u_cfg_0.aux_0.w;

#line 256
    }
    else
    {

#line 256
        uv_0 = (float2(float(gx_1), float(gy_1)) + 0.50019997358322144f) / float2(float(fullW_0), float(fullH_0));

#line 256
    }

#line 262
    uint _S10 = 4U + _S2 * 4U;
    uint2 _S11 = uint2(uint(int(gid_0.x) + u_cfg_0.tile_0.z), uint(int(gid_0.y) + u_cfg_0.tile_0.w));
    float4 _S12 = float4(-4.0f, -4.0f, -4.0f, -4.0f);
    float4 _S13 = float4(4.0f, 4.0f, 4.0f, 4.0f);

#line 265
    uint g_0 = 0U;

    for(;;)
    {

#line 267
        if(g_0 < 4U)
        {
        }
        else
        {

#line 267
            break;
        }

#line 268
        float4 base_0 = texG0_0.Load(int4(int(gid_0.x), int(gid_0.y), int(g_0), int(0)));

#line 268
        float4 prev_0;
        if(_S4)
        {

#line 269
            prev_0 = texG1_0.SampleLevel(smp_0, float3(uv_0, float(g_0)), 0.0f);

#line 269
        }
        else
        {

#line 269
            prev_0 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 269
        }
        float4 ns_0 = u_ntc_0.Load(_S10 + g_0) * _S5;
        uint c0_0 = g_0 * 4U;

#line 278
        dstState_0[uint3(_S11, g_0)] = clamp(base_0 + prev_0 + float4(ns_0.x * ntc_u11_0(gx_1, gy_1, c0_0, _S2, _S3), ns_0.y * ntc_u11_0(gx_1, gy_1, c0_0 + 1U, _S2, _S3), ns_0.z * ntc_u11_0(gx_1, gy_1, c0_0 + 2U, _S2, _S3), ns_0.w * ntc_u11_0(gx_1, gy_1, c0_0 + 3U, _S2, _S3)), _S12, _S13);

#line 267
        g_0 = g_0 + 1U;

#line 267
    }

#line 280
    return;
}

