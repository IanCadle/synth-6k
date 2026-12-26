#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 7 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_macro.slang"
struct MacCfg_0
{
    int4 origin_0;
    uint4 params_0;
    float4 faux_0;
};

cbuffer u_mac_0 : register(b1)
{
    MacCfg_0 u_mac_0;
}

#line 16
RWStructuredBuffer<float4 > coarseMac_0 : register(u0);


#line 17
RWStructuredBuffer<float > tileH_0 : register(u1);


#line 18
RWStructuredBuffer<uint > tileAlbR0_0 : register(u2);


#line 19
RWStructuredBuffer<uint > tileAlbR1_0 : register(u3);


#line 9 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
struct PresetCore_0
{
    float4  data_0[int(544)];
};


#line 13 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_macro.slang"
cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}

#line 21 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
int pmod_i32_0(int v_0, int p_0)
{

#line 22
    int r_0 = v_0 % p_0;

#line 22
    int _S1;
    if(r_0 < int(0))
    {

#line 23
        _S1 = r_0 + p_0;

#line 23
    }
    else
    {

#line 23
        _S1 = r_0;

#line 23
    }

#line 23
    return _S1;
}


#line 26 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_macro.slang"
float4 bspline_w_0(float t_0)
{

#line 27
    float t2_0 = t_0 * t_0;
    float t3_0 = t2_0 * t_0;
    float omt_0 = 1.0f - t_0;
    return float4(omt_0 * omt_0 * omt_0, 3.0f * t3_0 - 6.0f * t2_0 + 4.0f, -3.0f * t3_0 + 3.0f * t2_0 + 3.0f * t_0 + 1.0f, t3_0) * 0.1666666716337204f;
}


#line 17 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float2 unpack2f16_0(uint p_1)
{

#line 18
    return float2((f16tof32((p_1 & 65535U))), (f16tof32(((p_1 >> 16U) & 65535U))));
}


#line 244
float cbrt_safe_0(float x_0)
{

#line 245
    return pow(max(x_0, 0.0f), 0.3333333432674408f);
}

float3 linear_to_oklab_0(float3 rgb_in_0)
{

#line 249
    float3 rgb_0 = clamp(rgb_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float _S2 = rgb_0.x;

#line 250
    float _S3 = rgb_0.y;

#line 250
    float _S4 = rgb_0.z;

#line 250
    float l_0 = cbrt_safe_0(0.41222146153450012f * _S2 + 0.53633254766464233f * _S3 + 0.05144599452614784f * _S4);
    float m_0 = cbrt_safe_0(0.21190349757671356f * _S2 + 0.68069952726364136f * _S3 + 0.10739696025848389f * _S4);
    float s_0 = cbrt_safe_0(0.08830246329307556f * _S2 + 0.28171885013580322f * _S3 + 0.6299787163734436f * _S4);
    return float3(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.00407204683870077f * s_0, 1.97799849510192871f * l_0 - 2.42859220504760742f * m_0 + 0.45059370994567871f * s_0, 0.02590403705835342f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}


#line 22 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_macro.slang"
float p_f32_0(uint idx_0)
{

#line 23
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}


#line 260 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float3 oklab_to_linear_0(float3 lab_0)
{

#line 261
    float _S5 = lab_0.x;

#line 261
    float _S6 = lab_0.y;

#line 261
    float _S7 = lab_0.z;

#line 261
    float l_1 = _S5 + 0.39633777737617493f * _S6 + 0.21580375730991364f * _S7;
    float m_1 = _S5 - 0.10556134581565857f * _S6 - 0.06385417282581329f * _S7;
    float s_1 = _S5 - 0.08948417752981186f * _S6 - 1.29148554801940918f * _S7;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(float3(4.07674169540405273f * l_2 - 3.30771160125732422f * m_2 + 0.23096993565559387f * s_2, -1.26843798160552979f * l_2 + 2.60975742340087891f * m_2 - 0.34131938219070435f * s_2, -0.0041960864327848f * l_2 - 0.70341861248016357f * m_2 + 1.70761466026306152f * s_2), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}


#line 13
uint pack2f16_0(float2 v_1)
{

#line 14
    return ((f32tof16((v_1.x))) & 65535U) | (((f32tof16((v_1.y))) & 65535U) << 16U);
}


#line 66 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_macro.slang"
[numthreads(8, 8, 1)]
void cs_add_coarse_field(uint3 gid_0 : SV_DispatchThreadID)
{

#line 67
    uint tileW_0 = uint(u_mac_0.origin_0.z);

#line 67
    bool _S8;
    if((gid_0.x) >= tileW_0)
    {

#line 68
        _S8 = true;

#line 68
    }
    else
    {

#line 68
        _S8 = (gid_0.y) >= tileW_0;

#line 68
    }

#line 68
    if(_S8)
    {

#line 68
        return;
    }

#line 69
    int fullSz_0 = u_mac_0.origin_0.w;

    uint macW_0 = u_mac_0.params_0.y;
    int _S9 = int(macW_0 - 1U);

    bool _S10 = (u_mac_0.params_0.x) == 1U;

#line 74
    int gridSz_0;

#line 74
    if(_S10)
    {

#line 74
        gridSz_0 = int(u_mac_0.params_0.z);

#line 74
    }
    else
    {

#line 74
        gridSz_0 = fullSz_0;

#line 74
    }
    int gx_0 = pmod_i32_0(u_mac_0.origin_0.x + int(gid_0.x), gridSz_0);
    int gy_0 = pmod_i32_0(u_mac_0.origin_0.y + int(gid_0.y), gridSz_0);
    float _S11 = float(gridSz_0);


    float _S12 = float(macW_0);

#line 80
    float fx_0 = (float(gx_0) + 0.5f) / _S11 * _S12 - 0.5f;
    float fy_0 = (float(gy_0) + 0.5f) / _S11 * _S12 - 0.5f;
    int ix_0 = int(floor(fx_0));
    int iy_0 = int(floor(fy_0));
    float4 wx_0 = bspline_w_0(fx_0 - float(ix_0));
    float4 wy_0 = bspline_w_0(fy_0 - float(iy_0));
    float  _S13[int(4)] = { wx_0.x, wx_0.y, wx_0.z, wx_0.w };
    float  _S14[int(4)] = { wy_0.x, wy_0.y, wy_0.z, wy_0.w };

    float4 _S15 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 89
    int oy_0 = int(0);

#line 89
    float4 mac_0 = _S15;
    for(;;)
    {

#line 90
        if(oy_0 < int(4))
        {
        }
        else
        {

#line 90
            break;
        }

#line 91
        uint _S16 = uint((iy_0 + oy_0 - int(1)) & _S9) * macW_0;

#line 91
        int ox_0 = int(0);

#line 91
        float4 row_0 = _S15;

        for(;;)
        {

#line 93
            if(ox_0 < int(4))
            {
            }
            else
            {

#line 93
                break;
            }
            float4 row_1 = row_0 + _S13[ox_0] * coarseMac_0[_S16 + uint((ix_0 + ox_0 - int(1)) & _S9)];

#line 93
            ox_0 = ox_0 + int(1);

#line 93
            row_0 = row_1;

#line 93
        }



        float4 mac_1 = mac_0 + _S14[oy_0] * row_0;

#line 90
        oy_0 = oy_0 + int(1);

#line 90
        mac_0 = mac_1;

#line 90
    }

#line 100
    uint idx_1 = gid_0.y * tileW_0 + gid_0.x;
    if(_S10)
    {
        tileH_0[idx_1] = tileH_0[idx_1] + mac_0.x * (float(u_mac_0.params_0.z) / max(float(fullSz_0), 1.0f));
        return;
    }

    tileH_0[idx_1] = tileH_0[idx_1] + mac_0.x;
    float _S17 = mac_0.y;

#line 108
    float _S18 = mac_0.z;

#line 108
    float _S19 = mac_0.w;

#line 108
    if((abs(_S17) + abs(_S18) + abs(_S19)) > 9.99999997475242708e-07f)
    {

#line 109
        float2 ar0_0 = unpack2f16_0(tileAlbR0_0[idx_1]);
        float2 ar1_0 = unpack2f16_0(tileAlbR1_0[idx_1]);

        float3 lab0_0 = linear_to_oklab_0(clamp(float3(ar0_0.x, ar0_0.y, ar1_0.x), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f)));

#line 120
        float3 alb_out_0 = oklab_to_linear_0(float3(clamp(lab0_0.x + _S17, 0.00999999977648258f, 0.99000000953674316f), clamp(lab0_0.y + _S18 * p_f32_0(656U), -0.37999999523162842f, 0.37999999523162842f), clamp(lab0_0.z + _S18 * p_f32_0(657U), -0.37999999523162842f, 0.37999999523162842f)));
        float rgh_out_0 = clamp(ar1_0.y + _S19, 0.04500000178813934f, 0.98000001907348633f);
        tileAlbR0_0[idx_1] = pack2f16_0(float2(alb_out_0.x, alb_out_0.y));
        tileAlbR1_0[idx_1] = pack2f16_0(float2(alb_out_0.z, rgh_out_0));

#line 108
    }

#line 125
    return;
}

