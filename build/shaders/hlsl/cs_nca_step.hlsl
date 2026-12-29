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

SamplerState wrapSmp_0 : register(s0);

StructuredBuffer<float4 > u_weights_0 : register(t0);

RWTexture2DArray<float4 > dstState_0 : register(u0);

void nca_perceive_slice_0(int2 px_0, float2 u_0, float2 v_0, int g_0, out float4 cur_0, out float4 q0_0, out float4 q1_0, out float4 q2_0, out float4 q3_0)
{
    float fg_0 = float(g_0);
    float4 w_0 = srcState_0.Load(int4(px_0.x, px_0.y, g_0, int(0)));
    float _S1 = u_0.x;
    float _S2 = u_0.y;
    float4 a_0 = srcState_0.SampleLevel(wrapSmp_0, float3(_S1, _S2, fg_0), 0.0f);
    float _S3 = v_0.x;
    float4 b_0 = srcState_0.SampleLevel(wrapSmp_0, float3(_S3, _S2, fg_0), 0.0f);
    float _S4 = v_0.y;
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

float pick_f4_0(float4 v_1, uint idx_0)
{
    if(idx_0 == 1U)
    {
        return v_1.y;
    }
    if(idx_0 == 2U)
    {
        return v_1.z;
    }
    if(idx_0 == 3U)
    {
        return v_1.w;
    }
    return v_1.x;
}

[numthreads(8, 8, 1)]
void cs_nca_step(uint3 gid_0 : SV_DispatchThreadID)
{
    uint W_0 = u_cfg_0.dims_0.x;
    bool _S5;
    if((gid_0.x) >= W_0)
    {
        _S5 = true;
    }
    else
    {
        _S5 = (gid_0.y) >= W_0;
    }
    if(_S5)
    {
        return;
    }
    uint H_0 = u_cfg_0.dims_0.y;
    uint level_0 = u_cfg_0.dims_0.z;
    uint _S6 = max(u_cfg_0.flags_0.w, 1U);
    float _S7 = u_cfg_0.aux_0.x;
    float invW_0 = 1.0f / float(W_0);
    float2 u_1 = float2(gid_0.xy) * invW_0;
    float2 v_2 = u_1 + float2(invW_0, invW_0);
    int2 px_1 = int2(int(gid_0.x), int(gid_0.y));
    float4 cur0_0;
    float4 p0_0;
    float4 p1_0;
    float4 p2_0;
    float4 p3_0;
    nca_perceive_slice_0(px_1, u_1, v_2, int(0), cur0_0, p0_0, p1_0, p2_0, p3_0);
    float4 cur1_0;
    float4 p4_0;
    float4 p5_0;
    float4 p6_0;
    float4 p7_0;
    nca_perceive_slice_0(px_1, u_1, v_2, 1L, cur1_0, p4_0, p5_0, p6_0, p7_0);
    float4 cur2_0;
    float4 p8_0;
    float4 p9_0;
    float4 p10_0;
    float4 p11_0;
    nca_perceive_slice_0(px_1, u_1, v_2, 2L, cur2_0, p8_0, p9_0, p10_0, p11_0);
    float4 cur3_0;
    float4 p12_0;
    float4 p13_0;
    float4 p14_0;
    float4 p15_0;
    nca_perceive_slice_0(px_1, u_1, v_2, 3L, cur3_0, p12_0, p13_0, p14_0, p15_0);
    uint H4_0 = H_0 >> 2U;
    uint _S8 = 64U + H_0 * 16U;
    uint _S9 = 64U + H_0 * 20U;
    uint _S10 = _S9 + level_0 * H4_0;
    uint _S11 = _S9 + _S6 * H4_0;
    float4 _S12 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float4 bias4_0 = _S12;
    uint h_0 = 0U;
    float4 d0_0 = _S12;
    float4 d1_0 = _S12;
    float4 d2_0 = _S12;
    float4 d3_0 = _S12;
    for(;;)
    {
        if(h_0 < H_0)
        {
        }
        else
        {
            break;
        }
        uint lane_0 = h_0 & 3U;
        if(lane_0 == 0U)
        {
            uint h4_0 = h_0 >> 2U;
            bias4_0 = u_weights_0.Load(_S10 + h4_0) + u_weights_0.Load(_S11 + h4_0) * _S7;
        }
        uint row1_0 = 64U + h_0 * 16U;
        float _S13 = max(pick_f4_0(bias4_0, lane_0) + dot(u_weights_0.Load(row1_0), p0_0) + dot(u_weights_0.Load(row1_0 + 1U), p1_0) + dot(u_weights_0.Load(row1_0 + 2U), p2_0) + dot(u_weights_0.Load(row1_0 + 3U), p3_0) + dot(u_weights_0.Load(row1_0 + 4U), p4_0) + dot(u_weights_0.Load(row1_0 + 5U), p5_0) + dot(u_weights_0.Load(row1_0 + 6U), p6_0) + dot(u_weights_0.Load(row1_0 + 7U), p7_0) + dot(u_weights_0.Load(row1_0 + 8U), p8_0) + dot(u_weights_0.Load(row1_0 + 9U), p9_0) + dot(u_weights_0.Load(row1_0 + 10U), p10_0) + dot(u_weights_0.Load(row1_0 + 11U), p11_0) + dot(u_weights_0.Load(row1_0 + 12U), p12_0) + dot(u_weights_0.Load(row1_0 + 13U), p13_0) + dot(u_weights_0.Load(row1_0 + 14U), p14_0) + dot(u_weights_0.Load(row1_0 + 15U), p15_0), 0.0f);
        if(_S13 > 0.0f)
        {
            uint row2_0 = _S8 + h_0 * 4U;
            float4 d1_1 = d1_0 + u_weights_0.Load(row2_0 + 1U) * _S13;
            float4 d2_1 = d2_0 + u_weights_0.Load(row2_0 + 2U) * _S13;
            float4 d3_1 = d3_0 + u_weights_0.Load(row2_0 + 3U) * _S13;
            d0_0 = d0_0 + u_weights_0.Load(row2_0) * _S13;
            d1_0 = d1_1;
            d2_0 = d2_1;
            d3_0 = d3_1;
        }
        h_0 = h_0 + 1U;
    }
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

