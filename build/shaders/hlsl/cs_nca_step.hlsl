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


#line 43
SamplerState wrapSmp_0 : register(s0);


#line 41
StructuredBuffer<float4 > u_weights_0 : register(t0);


RWTexture2DArray<float4 > dstState_0 : register(u0);


#line 154
void nca_perceive_slice_0(int2 px_0, float2 u_0, float2 v_0, int g_0, out float4 cur_0, out float4 q0_0, out float4 q1_0, out float4 q2_0, out float4 q3_0)
{


    float fg_0 = float(g_0);
    float4 w_0 = srcState_0.Load(int4(px_0.x, px_0.y, g_0, int(0)));
    float _S1 = u_0.x;

#line 160
    float _S2 = u_0.y;

#line 160
    float4 a_0 = srcState_0.SampleLevel(wrapSmp_0, float3(_S1, _S2, fg_0), 0.0f);
    float _S3 = v_0.x;

#line 161
    float4 b_0 = srcState_0.SampleLevel(wrapSmp_0, float3(_S3, _S2, fg_0), 0.0f);
    float _S4 = v_0.y;

#line 162
    float4 c_0 = srcState_0.SampleLevel(wrapSmp_0, float3(_S1, _S4, fg_0), 0.0f);
    float4 d_0 = srcState_0.SampleLevel(wrapSmp_0, float3(_S3, _S4, fg_0), 0.0f);

    float4 dx_0 = (b_0 + d_0 - a_0 - c_0) * 0.5f;
    float4 dy_0 = (c_0 + d_0 - a_0 - b_0) * 0.5f;
    float4 lap_0 = (a_0 + b_0 + c_0 + d_0) * 0.5f - 2.0f * w_0;

    cur_0 = w_0;
    q0_0 = float4(w_0.x, dx_0.x, dy_0.x, lap_0.x);
    q1_0 = float4(w_0.y, dx_0.y, dy_0.y, lap_0.y);
    q2_0 = float4(w_0.z, dx_0.z, dy_0.z, lap_0.z);
    q3_0 = float4(w_0.w, dx_0.w, dy_0.w, lap_0.w);
    return;
}


#line 61
float pick_f4_0(float4 v_1, uint idx_0)
{

#line 62
    if(idx_0 == 1U)
    {

#line 62
        return v_1.y;
    }

#line 63
    if(idx_0 == 2U)
    {

#line 63
        return v_1.z;
    }

#line 64
    if(idx_0 == 3U)
    {

#line 64
        return v_1.w;
    }

#line 65
    return v_1.x;
}


#line 180
[numthreads(8, 8, 1)]
void cs_nca_step(uint3 gid_0 : SV_DispatchThreadID)
{

#line 181
    uint W_0 = u_cfg_0.dims_0.x;

#line 181
    bool _S5;
    if((gid_0.x) >= W_0)
    {

#line 182
        _S5 = true;

#line 182
    }
    else
    {

#line 182
        _S5 = (gid_0.y) >= W_0;

#line 182
    }

#line 182
    if(_S5)
    {

#line 182
        return;
    }

#line 183
    uint H_0 = u_cfg_0.dims_0.y;
    uint level_0 = u_cfg_0.dims_0.z;
    uint _S6 = max(u_cfg_0.flags_0.w, 1U);
    float _S7 = u_cfg_0.aux_0.x;

    float invW_0 = 1.0f / float(W_0);
    float eps_0 = 9.9999997473787516e-05f * invW_0;
    float2 _S8 = float2(eps_0, eps_0);

#line 190
    float2 u_1 = float2(gid_0.xy) * invW_0 + _S8;
    float2 v_2 = float2(gid_0.xy + uint2(1U, 1U)) * invW_0 + _S8;
    int2 px_1 = int2(int(gid_0.x), int(gid_0.y));


    float4 cur0_0;
    float4 p0_0;

#line 196
    float4 p1_0;

#line 196
    float4 p2_0;

#line 196
    float4 p3_0;

#line 201
    nca_perceive_slice_0(px_1, u_1, v_2, int(0), cur0_0, p0_0, p1_0, p2_0, p3_0);

#line 195
    float4 cur1_0;

    float4 p4_0;

#line 197
    float4 p5_0;

#line 197
    float4 p6_0;

#line 197
    float4 p7_0;

#line 202
    nca_perceive_slice_0(px_1, u_1, v_2, 1L, cur1_0, p4_0, p5_0, p6_0, p7_0);

#line 195
    float4 cur2_0;


    float4 p8_0;

#line 198
    float4 p9_0;

#line 198
    float4 p10_0;

#line 198
    float4 p11_0;

#line 203
    nca_perceive_slice_0(px_1, u_1, v_2, 2L, cur2_0, p8_0, p9_0, p10_0, p11_0);

#line 195
    float4 cur3_0;



    float4 p12_0;

#line 199
    float4 p13_0;

#line 199
    float4 p14_0;

#line 199
    float4 p15_0;

#line 204
    nca_perceive_slice_0(px_1, u_1, v_2, 3L, cur3_0, p12_0, p13_0, p14_0, p15_0);

    uint H4_0 = H_0 >> 2U;

    uint _S9 = 64U + H_0 * 16U;
    uint _S10 = 64U + H_0 * 20U;

#line 209
    uint _S11 = _S10 + level_0 * H4_0;
    uint _S12 = _S10 + _S6 * H4_0;

    float4 _S13 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 212
    uint h_0 = 0U;

#line 212
    float4 d0_0 = _S13;

#line 212
    float4 d1_0 = _S13;

#line 212
    float4 d2_0 = _S13;

#line 212
    float4 d3_0 = _S13;

#line 217
    for(;;)
    {

#line 217
        if(h_0 < H_0)
        {
        }
        else
        {

#line 217
            break;
        }

#line 218
        uint h4_0 = h_0 >> 2U;

        uint row1_0 = 64U + h_0 * 16U;

#line 230
        float _S14 = max(pick_f4_0(u_weights_0.Load(_S11 + h4_0) + u_weights_0.Load(_S12 + h4_0) * _S7, h_0 & 3U) + dot(u_weights_0.Load(row1_0), p0_0) + dot(u_weights_0.Load(row1_0 + 1U), p1_0) + dot(u_weights_0.Load(row1_0 + 2U), p2_0) + dot(u_weights_0.Load(row1_0 + 3U), p3_0) + dot(u_weights_0.Load(row1_0 + 4U), p4_0) + dot(u_weights_0.Load(row1_0 + 5U), p5_0) + dot(u_weights_0.Load(row1_0 + 6U), p6_0) + dot(u_weights_0.Load(row1_0 + 7U), p7_0) + dot(u_weights_0.Load(row1_0 + 8U), p8_0) + dot(u_weights_0.Load(row1_0 + 9U), p9_0) + dot(u_weights_0.Load(row1_0 + 10U), p10_0) + dot(u_weights_0.Load(row1_0 + 11U), p11_0) + dot(u_weights_0.Load(row1_0 + 12U), p12_0) + dot(u_weights_0.Load(row1_0 + 13U), p13_0) + dot(u_weights_0.Load(row1_0 + 14U), p14_0) + dot(u_weights_0.Load(row1_0 + 15U), p15_0), 0.0f);
        if(_S14 > 0.0f)
        {

#line 232
            uint row2_0 = _S9 + h_0 * 4U;

            float4 d1_1 = d1_0 + u_weights_0.Load(row2_0 + 1U) * _S14;
            float4 d2_1 = d2_0 + u_weights_0.Load(row2_0 + 2U) * _S14;
            float4 d3_1 = d3_0 + u_weights_0.Load(row2_0 + 3U) * _S14;

#line 236
            d0_0 = d0_0 + u_weights_0.Load(row2_0) * _S14;

#line 236
            d1_0 = d1_1;

#line 236
            d2_0 = d2_1;

#line 236
            d3_0 = d3_1;

#line 231
        }

#line 217
        h_0 = h_0 + 1U;

#line 217
    }

#line 240
    float4 limLo_0 = float4(-1.25f, -1.25f, -1.25f, -1.25f);
    float4 limHi_0 = float4(1.25f, 1.25f, 1.25f, 1.25f);
    float4 stLo_0 = float4(-4.0f, -4.0f, -4.0f, -4.0f);
    float4 stHi_0 = float4(4.0f, 4.0f, 4.0f, 4.0f);

    dstState_0[uint3(gid_0.xy, 0U)] = clamp(cur0_0 + clamp(d0_0, limLo_0, limHi_0), stLo_0, stHi_0);
    dstState_0[uint3(gid_0.xy, 1U)] = clamp(cur1_0 + clamp(d1_0, limLo_0, limHi_0), stLo_0, stHi_0);
    dstState_0[uint3(gid_0.xy, 2U)] = clamp(cur2_0 + clamp(d2_0, limLo_0, limHi_0), stLo_0, stHi_0);
    dstState_0[uint3(gid_0.xy, 3U)] = clamp(cur3_0 + clamp(d3_0, limLo_0, limHi_0), stLo_0, stHi_0);
    return;
}

