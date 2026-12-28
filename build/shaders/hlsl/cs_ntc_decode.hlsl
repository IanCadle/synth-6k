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

#line 37
StructuredBuffer<float4 > u_ntc_0 : register(t0);

Texture2DArray<float4 > texG1_0 : register(t2);


#line 40
SamplerState smp_0 : register(s0);


#line 38
Texture2DArray<float4 > texG0_0 : register(t1);


RWTexture2DArray<float4 > dstState_0 : register(u0);


#line 58
float ntc_tri_0(float t_0)
{

#line 59
    return 1.0f - 4.0f * abs(t_0 - floor(t_0) - 0.5f);
}


#line 43
float ntc_pick4_0(float4 v_0, uint k_0)
{

#line 44
    if(k_0 == 1U)
    {

#line 44
        return v_0.y;
    }

#line 45
    if(k_0 == 2U)
    {

#line 45
        return v_0.z;
    }

#line 46
    if(k_0 == 3U)
    {

#line 46
        return v_0.w;
    }

#line 47
    return v_0.x;
}


#line 63
float ntc_hgelu_0(float x_0)
{

#line 64
    if(x_0 <= -1.5f)
    {

#line 64
        return 0.0f;
    }

#line 65
    if(x_0 >= 1.5f)
    {

#line 65
        return x_0;
    }

#line 66
    float s_0 = x_0 + 1.5f;
    return s_0 * s_0 * 0.1666666716337204f;
}


#line 50
float4 ntc_set4_0(float4 v_1, uint k_1, float val_0)
{

#line 51
    if(k_1 == 0U)
    {

#line 51
        return float4(val_0, v_1.y, v_1.z, v_1.w);
    }

#line 52
    if(k_1 == 1U)
    {

#line 52
        return float4(v_1.x, val_0, v_1.z, v_1.w);
    }

#line 53
    if(k_1 == 2U)
    {

#line 53
        return float4(v_1.x, v_1.y, val_0, v_1.w);
    }

#line 54
    return float4(v_1.x, v_1.y, v_1.z, val_0);
}


#line 87
float4 ntc_l0_group_0(uint k_2, float4 x0_0, float4 x1_0, float4 x2_0, float4 x3_0, float4 x4_0, float4 x5_0, float4 x6_0, float4 x7_0, float4 x8_0, float4 x9_0, float4 x10_0, float4 x11_0, float4 x12_0, float4 x13_0)
{

#line 94
    float4 _S1 = u_ntc_0.Load(912U + k_2);

#line 94
    float4 acc4_0 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 94
    uint c_0 = 0U;

    for(;;)
    {

#line 96
        if(c_0 < 4U)
        {
        }
        else
        {

#line 96
            break;
        }
        uint r0_0 = 16U + ((k_2 << 2U) + c_0) * 14U;

#line 107
        float4 _S2 = ntc_set4_0(acc4_0, c_0, ntc_hgelu_0(ntc_pick4_0(_S1, c_0) + dot(u_ntc_0.Load(r0_0), x0_0) + dot(u_ntc_0.Load(r0_0 + 1U), x1_0) + dot(u_ntc_0.Load(r0_0 + 2U), x2_0) + dot(u_ntc_0.Load(r0_0 + 3U), x3_0) + dot(u_ntc_0.Load(r0_0 + 4U), x4_0) + dot(u_ntc_0.Load(r0_0 + 5U), x5_0) + dot(u_ntc_0.Load(r0_0 + 6U), x6_0) + dot(u_ntc_0.Load(r0_0 + 7U), x7_0) + dot(u_ntc_0.Load(r0_0 + 8U), x8_0) + dot(u_ntc_0.Load(r0_0 + 9U), x9_0) + dot(u_ntc_0.Load(r0_0 + 10U), x10_0) + dot(u_ntc_0.Load(r0_0 + 11U), x11_0) + dot(u_ntc_0.Load(r0_0 + 12U), x12_0) + dot(u_ntc_0.Load(r0_0 + 13U), x13_0)));

#line 96
        uint _S3 = c_0 + 1U;

#line 96
        acc4_0 = _S2;

#line 96
        c_0 = _S3;

#line 96
    }

#line 109
    return acc4_0;
}


#line 118
[numthreads(8, 8, 1)]
void cs_ntc_decode(uint3 gid_0 : SV_DispatchThreadID)
{

#line 120
    uint outH_0 = u_cfg_0.dims_0.y;

#line 120
    bool _S4;
    if((gid_0.x) >= (u_cfg_0.dims_0.x))
    {

#line 121
        _S4 = true;

#line 121
    }
    else
    {

#line 121
        _S4 = (gid_0.y) >= outH_0;

#line 121
    }

#line 121
    if(_S4)
    {

#line 121
        return;
    }
    int fullWi_0 = int(max(u_cfg_0.dims_0.z, 1U));
    int fullHi_0 = int(max(u_cfg_0.dims_0.w, 1U));

    int gx_i_0 = int(gid_0.x) + u_cfg_0.tile_0.x;
    int gy_i_0 = int(gid_0.y) + u_cfg_0.tile_0.y;

#line 127
    int gx_i_1;

#line 127
    int gy_i_1;
    if((u_cfg_0.aux_0.x) > 0.5f)
    {
        int _S5 = clamp(gy_i_0, int(0), fullHi_0 - 1L);

#line 130
        gx_i_1 = clamp(gx_i_0, int(0), fullWi_0 - 1L);

#line 130
        gy_i_1 = _S5;

#line 128
    }
    else
    {

#line 128
        gx_i_1 = gx_i_0;

#line 128
        gy_i_1 = gy_i_0;

#line 128
    }



    float2 uv_0 = (float2(float(gx_i_1), float(gy_i_1)) + 0.5f) / float2(float(fullWi_0), float(fullHi_0));

    float w1f_0 = float(max(u_cfg_0.flags_0.z, 1U));
    float h1f_0 = float(max(u_cfg_0.flags_0.w, 1U));
    float dx1_0 = 0.25f / w1f_0;
    float dy1_0 = 0.25f / h1f_0;

    float4 g1s0_0 = u_ntc_0.Load(8U);
    float4 g1s1_0 = u_ntc_0.Load(9U);
    float4 g1b0_0 = u_ntc_0.Load(10U);
    float4 g1b1_0 = u_ntc_0.Load(11U);


    float _S6 = uv_0.x;

#line 145
    float _S7 = _S6 - dx1_0;

#line 145
    float _S8 = uv_0.y;

#line 145
    float _S9 = _S8 - dy1_0;

#line 145
    float2 uvNW_0 = float2(_S7, _S9);
    float _S10 = _S6 + dx1_0;

#line 146
    float2 uvNE_0 = float2(_S10, _S9);
    float _S11 = _S8 + dy1_0;

#line 147
    float2 uvSW_0 = float2(_S7, _S11);
    float2 uvSE_0 = float2(_S10, _S11);

    float4 x0_1 = texG1_0.SampleLevel(smp_0, float3(uvNW_0, 0.0f), 0.0f) * g1s0_0 + g1b0_0;
    float4 x1_1 = texG1_0.SampleLevel(smp_0, float3(uvNW_0, 1.0f), 0.0f) * g1s1_0 + g1b1_0;
    float4 x2_1 = texG1_0.SampleLevel(smp_0, float3(uvNE_0, 0.0f), 0.0f) * g1s0_0 + g1b0_0;
    float4 x3_1 = texG1_0.SampleLevel(smp_0, float3(uvNE_0, 1.0f), 0.0f) * g1s1_0 + g1b1_0;
    float4 x4_1 = texG1_0.SampleLevel(smp_0, float3(uvSW_0, 0.0f), 0.0f) * g1s0_0 + g1b0_0;
    float4 x5_1 = texG1_0.SampleLevel(smp_0, float3(uvSW_0, 1.0f), 0.0f) * g1s1_0 + g1b1_0;
    float4 x6_1 = texG1_0.SampleLevel(smp_0, float3(uvSE_0, 0.0f), 0.0f) * g1s0_0 + g1b0_0;
    float4 x7_1 = texG1_0.SampleLevel(smp_0, float3(uvSE_0, 1.0f), 0.0f) * g1s1_0 + g1b1_0;


    float4 x8_1 = texG0_0.SampleLevel(smp_0, float3(uv_0, 0.0f), 0.0f) * u_ntc_0.Load(0U) + u_ntc_0.Load(4U);
    float4 x9_1 = texG0_0.SampleLevel(smp_0, float3(uv_0, 1.0f), 0.0f) * u_ntc_0.Load(1U) + u_ntc_0.Load(5U);
    float4 x10_1 = texG0_0.SampleLevel(smp_0, float3(uv_0, 2.0f), 0.0f) * u_ntc_0.Load(2U) + u_ntc_0.Load(6U);
    float4 x11_1 = texG0_0.SampleLevel(smp_0, float3(uv_0, 3.0f), 0.0f) * u_ntc_0.Load(3U) + u_ntc_0.Load(7U);


    float u1_0 = w1f_0 * _S6;
    float v1_0 = h1f_0 * _S8;
    float4 x12_1 = float4(ntc_tri_0(u1_0), ntc_tri_0(u1_0 + 0.25f), ntc_tri_0(v1_0), ntc_tri_0(v1_0 + 0.25f));
    float _S12 = 2.0f * u1_0;

#line 169
    float _S13 = 2.0f * v1_0;

#line 169
    float4 x13_1 = float4(ntc_tri_0(_S12), ntc_tri_0(_S12 + 0.25f), ntc_tri_0(_S13), ntc_tri_0(_S13 + 0.25f));


    float4 _S14 = ntc_l0_group_0(0U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S15 = ntc_l0_group_0(1U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S16 = ntc_l0_group_0(2U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S17 = ntc_l0_group_0(3U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S18 = ntc_l0_group_0(4U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S19 = ntc_l0_group_0(5U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S20 = ntc_l0_group_0(6U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S21 = ntc_l0_group_0(7U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S22 = ntc_l0_group_0(8U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S23 = ntc_l0_group_0(9U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S24 = ntc_l0_group_0(10U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S25 = ntc_l0_group_0(11U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S26 = ntc_l0_group_0(12U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S27 = ntc_l0_group_0(13U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S28 = ntc_l0_group_0(14U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    float4 _S29 = ntc_l0_group_0(15U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);


    float4 _S30 = u_ntc_0.Load(12U);
    float4 _S31 = u_ntc_0.Load(13U);
    float4 _S32 = u_ntc_0.Load(14U);
    float4 _S33 = u_ntc_0.Load(15U);

#line 193
    uint j_0 = 0U;

#line 193
    float4 o0_0 = _S30;

#line 193
    float4 o1_0 = _S31;

#line 193
    float4 o2_0 = _S32;

#line 193
    float4 o3_0 = _S33;

    for(;;)
    {

#line 195
        if(j_0 < 64U)
        {
        }
        else
        {

#line 195
            break;
        }

#line 196
        uint r1_0 = 928U + j_0 * 16U;

#line 206
        float a2_0 = ntc_hgelu_0(ntc_pick4_0(u_ntc_0.Load(1952U + (j_0 >> 2U)), j_0 & 3U) + dot(u_ntc_0.Load(r1_0), _S14) + dot(u_ntc_0.Load(r1_0 + 1U), _S15) + dot(u_ntc_0.Load(r1_0 + 2U), _S16) + dot(u_ntc_0.Load(r1_0 + 3U), _S17) + dot(u_ntc_0.Load(r1_0 + 4U), _S18) + dot(u_ntc_0.Load(r1_0 + 5U), _S19) + dot(u_ntc_0.Load(r1_0 + 6U), _S20) + dot(u_ntc_0.Load(r1_0 + 7U), _S21) + dot(u_ntc_0.Load(r1_0 + 8U), _S22) + dot(u_ntc_0.Load(r1_0 + 9U), _S23) + dot(u_ntc_0.Load(r1_0 + 10U), _S24) + dot(u_ntc_0.Load(r1_0 + 11U), _S25) + dot(u_ntc_0.Load(r1_0 + 12U), _S26) + dot(u_ntc_0.Load(r1_0 + 13U), _S27) + dot(u_ntc_0.Load(r1_0 + 14U), _S28) + dot(u_ntc_0.Load(r1_0 + 15U), _S29));
        if(a2_0 != 0.0f)
        {

#line 208
            uint r2_0 = 1968U + j_0 * 4U;

            float4 o1_1 = o1_0 + u_ntc_0.Load(r2_0 + 1U) * a2_0;
            float4 o2_1 = o2_0 + u_ntc_0.Load(r2_0 + 2U) * a2_0;
            float4 o3_1 = o3_0 + u_ntc_0.Load(r2_0 + 3U) * a2_0;

#line 212
            o0_0 = o0_0 + u_ntc_0.Load(r2_0) * a2_0;

#line 212
            o1_0 = o1_1;

#line 212
            o2_0 = o2_1;

#line 212
            o3_0 = o3_1;

#line 207
        }

#line 195
        j_0 = j_0 + 1U;

#line 195
    }

#line 216
    uint2 dstXY_0 = uint2(uint(int(gid_0.x) + u_cfg_0.tile_0.z), uint(int(gid_0.y) + u_cfg_0.tile_0.w));
    float4 lo_0 = float4(-4.0f, -4.0f, -4.0f, -4.0f);
    float4 hi_0 = float4(4.0f, 4.0f, 4.0f, 4.0f);
    dstState_0[uint3(dstXY_0, 0U)] = clamp(o0_0, lo_0, hi_0);
    dstState_0[uint3(dstXY_0, 1U)] = clamp(o1_0, lo_0, hi_0);
    dstState_0[uint3(dstXY_0, 2U)] = clamp(o2_0, lo_0, hi_0);
    dstState_0[uint3(dstXY_0, 3U)] = clamp(o3_0, lo_0, hi_0);
    return;
}

