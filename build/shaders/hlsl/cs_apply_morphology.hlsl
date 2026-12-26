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

RWStructuredBuffer<uint > tileAlbR0_0 : register(u2);


#line 19
RWStructuredBuffer<uint > tileAlbR1_0 : register(u3);


#line 20
StructuredBuffer<uint > tileExtra_0 : register(t1);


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
RWStructuredBuffer<float > tileH_0 : register(u1);


#line 17 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float2 unpack2f16_0(uint p_0)
{

#line 18
    return float2((f16tof32((p_0 & 65535U))), (f16tof32(((p_0 >> 16U) & 65535U))));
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
    float _S1 = rgb_0.x;

#line 250
    float _S2 = rgb_0.y;

#line 250
    float _S3 = rgb_0.z;

#line 250
    float l_0 = cbrt_safe_0(0.41222146153450012f * _S1 + 0.53633254766464233f * _S2 + 0.05144599452614784f * _S3);
    float m_0 = cbrt_safe_0(0.21190349757671356f * _S1 + 0.68069952726364136f * _S2 + 0.10739696025848389f * _S3);
    float s_0 = cbrt_safe_0(0.08830246329307556f * _S1 + 0.28171885013580322f * _S2 + 0.6299787163734436f * _S3);
    return float3(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.00407204683870077f * s_0, 1.97799849510192871f * l_0 - 2.42859220504760742f * m_0 + 0.45059370994567871f * s_0, 0.02590403705835342f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}


#line 22 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_macro.slang"
float p_f32_0(uint idx_0)
{

#line 23
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}


#line 21 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
int pmod_i32_0(int v_0, int p_1)
{

#line 22
    int r_0 = v_0 % p_1;

#line 22
    int _S4;
    if(r_0 < int(0))
    {

#line 23
        _S4 = r_0 + p_1;

#line 23
    }
    else
    {

#line 23
        _S4 = r_0;

#line 23
    }

#line 23
    return _S4;
}


#line 260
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


#line 151 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_macro.slang"
[numthreads(8, 8, 1)]
void cs_apply_morphology(uint3 gid_0 : SV_DispatchThreadID)
{

#line 152
    uint tileW_0 = uint(u_mac_0.origin_0.z);

#line 152
    bool _S8;
    if((gid_0.x) >= tileW_0)
    {

#line 153
        _S8 = true;

#line 153
    }
    else
    {

#line 153
        _S8 = (gid_0.y) >= tileW_0;

#line 153
    }

#line 153
    if(_S8)
    {

#line 153
        return;
    }

#line 154
    uint halo_0 = u_mac_0.params_0.y;
    uint idx_1 = gid_0.y * tileW_0 + gid_0.x;



    float2 ar0_0 = unpack2f16_0(tileAlbR0_0[idx_1]);
    float2 ar1_0 = unpack2f16_0(tileAlbR1_0[idx_1]);
    float2 ext_0 = unpack2f16_0(tileExtra_0.Load(idx_1));

    float3 lab_1 = linear_to_oklab_0(float3(ar0_0.x, ar0_0.y, ar1_0.x));
    float rgh_0 = ar1_0.y;

    float _S9 = max(p_f32_0(15U), 0.0f);
    float c_th_0 = p_f32_0(656U);
    float s_th_0 = p_f32_0(657U);
    lab_1[int(0)] = lab_1[int(0)] + _S9 * p_f32_0(669U) * coarseMac_0[idx_1].x;
    float _S10 = _S9 * p_f32_0(670U) * coarseMac_0[idx_1].y;

#line 170
    lab_1[int(1)] = lab_1[int(1)] + _S10 * c_th_0;
    lab_1[int(2)] = lab_1[int(2)] + _S10 * s_th_0;
    float rgh_1 = rgh_0 + _S9 * p_f32_0(671U) * coarseMac_0[idx_1].z;

    float morphGain_0 = clamp(p_f32_0(2150U), 0.0f, 1.0f);

#line 174
    float rgh_2;
    if(morphGain_0 > 0.00009999999747379f)
    {

#line 176
        int tw_0 = int(tileW_0);
        int tx_0 = int(gid_0.x);
        int ty_0 = int(gid_0.y);
        bool wrap_0 = halo_0 == 0U;

#line 179
        int xm1_0;

        if(wrap_0)
        {

#line 181
            int _S11 = pmod_i32_0(tx_0 - int(1), tw_0);

#line 181
            xm1_0 = _S11;

#line 181
        }
        else
        {

#line 181
            xm1_0 = clamp(tx_0 - int(1), int(0), tw_0 - int(1));

#line 181
        }

#line 181
        int xp1_0;
        if(wrap_0)
        {

#line 182
            int _S12 = pmod_i32_0(tx_0 + int(1), tw_0);

#line 182
            xp1_0 = _S12;

#line 182
        }
        else
        {

#line 182
            xp1_0 = clamp(tx_0 + int(1), int(0), tw_0 - int(1));

#line 182
        }

#line 182
        int ym1_0;
        if(wrap_0)
        {

#line 183
            int _S13 = pmod_i32_0(ty_0 - int(1), tw_0);

#line 183
            ym1_0 = _S13;

#line 183
        }
        else
        {

#line 183
            ym1_0 = clamp(ty_0 - int(1), int(0), tw_0 - int(1));

#line 183
        }

#line 183
        int yp1_0;
        if(wrap_0)
        {

#line 184
            int _S14 = pmod_i32_0(ty_0 + int(1), tw_0);

#line 184
            yp1_0 = _S14;

#line 184
        }
        else
        {

#line 184
            yp1_0 = clamp(ty_0 + int(1), int(0), tw_0 - int(1));

#line 184
        }

#line 184
        int xm4_0;
        if(wrap_0)
        {

#line 185
            int _S15 = pmod_i32_0(tx_0 - int(4), tw_0);

#line 185
            xm4_0 = _S15;

#line 185
        }
        else
        {

#line 185
            xm4_0 = clamp(tx_0 - int(4), int(0), tw_0 - int(1));

#line 185
        }

#line 185
        int xp4_0;
        if(wrap_0)
        {

#line 186
            int _S16 = pmod_i32_0(tx_0 + int(4), tw_0);

#line 186
            xp4_0 = _S16;

#line 186
        }
        else
        {

#line 186
            xp4_0 = clamp(tx_0 + int(4), int(0), tw_0 - int(1));

#line 186
        }

#line 186
        int ym4_0;
        if(wrap_0)
        {

#line 187
            int _S17 = pmod_i32_0(ty_0 - int(4), tw_0);

#line 187
            ym4_0 = _S17;

#line 187
        }
        else
        {

#line 187
            ym4_0 = clamp(ty_0 - int(4), int(0), tw_0 - int(1));

#line 187
        }

#line 187
        int yp4_0;
        if(wrap_0)
        {

#line 188
            int _S18 = pmod_i32_0(ty_0 + int(4), tw_0);

#line 188
            yp4_0 = _S18;

#line 188
        }
        else
        {

#line 188
            yp4_0 = clamp(ty_0 + int(4), int(0), tw_0 - int(1));

#line 188
        }

        float inv_sc_0 = u_mac_0.faux_0.y;
        float hc_0 = tileH_0[idx_1] * inv_sc_0;
        uint _S19 = uint(ty_0) * tileW_0;

#line 192
        float hl1_0 = tileH_0[_S19 + uint(xm1_0)] * inv_sc_0;
        float hr1_0 = tileH_0[_S19 + uint(xp1_0)] * inv_sc_0;
        uint _S20 = uint(tx_0);

#line 194
        float hu1_0 = tileH_0[uint(ym1_0) * tileW_0 + _S20] * inv_sc_0;
        float hd1_0 = tileH_0[uint(yp1_0) * tileW_0 + _S20] * inv_sc_0;

#line 202
        float _S21 = max(p_f32_0(5U), 0.00499999988824129f);
        float hx_0 = clamp((hr1_0 - hl1_0) * 0.5f * _S21 * 6.0f, -3.0f, 3.0f);
        float hy_0 = clamp((hd1_0 - hu1_0) * 0.5f * _S21 * 6.0f, -3.0f, 3.0f);
        float _S22 = hx_0 * hx_0;

#line 205
        float _S23 = hy_0 * hy_0;

#line 205
        float gradMag_0 = sqrt(_S22 + _S23 + 9.99999997475242708e-07f);
        float lap1_0 = clamp((0.25f * (hl1_0 + hr1_0 + hu1_0 + hd1_0) - hc_0) * _S21 * 12.0f, -3.0f, 3.0f);
        float lap4_0 = clamp((0.25f * (tileH_0[_S19 + uint(xm4_0)] * inv_sc_0 + tileH_0[_S19 + uint(xp4_0)] * inv_sc_0 + tileH_0[uint(ym4_0) * tileW_0 + _S20] * inv_sc_0 + tileH_0[uint(yp4_0) * tileW_0 + _S20] * inv_sc_0) - hc_0) * _S21 * 6.0f, -3.0f, 3.0f);
        float hNorm_0 = clamp(hc_0, -3.0f, 3.0f);


        float  phi_0[int(16)];
        phi_0[int(0)] = 1.0f;
        phi_0[int(1)] = hNorm_0;
        phi_0[int(2)] = gradMag_0;
        phi_0[int(3)] = lap1_0;
        phi_0[int(4)] = lap4_0;
        phi_0[int(5)] = max(lap1_0, 0.0f);
        phi_0[int(6)] = max(- lap1_0, 0.0f);
        phi_0[int(7)] = max(lap4_0, 0.0f);
        phi_0[int(8)] = max(- lap4_0, 0.0f);
        phi_0[int(9)] = hx_0;
        phi_0[int(10)] = hy_0;
        phi_0[int(11)] = _S22 - _S23;
        phi_0[int(12)] = 2.0f * hx_0 * hy_0;
        phi_0[int(13)] = tanh(2.0f * hNorm_0);
        phi_0[int(14)] = ext_0.x;
        phi_0[int(15)] = ext_0.y;

        float4 _S24 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 229
        uint b_0 = 0U;

#line 229
        float4 delta_0 = _S24;
        for(;;)
        {

#line 230
            if(b_0 < 16U)
            {
            }
            else
            {

#line 230
                break;
            }

#line 231
            uint wb_0 = 592U + b_0 * 4U;
            float4 delta_1 = delta_0 + phi_0[b_0] * float4(p_f32_0(wb_0), p_f32_0(wb_0 + 1U), p_f32_0(wb_0 + 2U), p_f32_0(wb_0 + 3U));

#line 230
            b_0 = b_0 + 1U;

#line 230
            delta_0 = delta_1;

#line 230
        }



        float4 delta_2 = clamp(delta_0 * morphGain_0, float4(-0.34999999403953552f, -0.18000000715255737f, -0.18000000715255737f, -0.34999999403953552f), float4(0.34999999403953552f, 0.18000000715255737f, 0.18000000715255737f, 0.34999999403953552f));
        lab_1[int(0)] = lab_1[int(0)] + delta_2.x;
        lab_1[int(1)] = lab_1[int(1)] + delta_2.y;
        lab_1[int(2)] = lab_1[int(2)] + delta_2.z;

#line 237
        rgh_2 = rgh_1 + delta_2.w;

#line 175
    }
    else
    {

#line 175
        rgh_2 = rgh_1;

#line 175
    }

#line 241
    float3 alb_out_0 = oklab_to_linear_0(float3(clamp(lab_1.x, 0.00999999977648258f, 0.99000000953674316f), clamp(lab_1.y, -0.37999999523162842f, 0.37999999523162842f), clamp(lab_1.z, -0.37999999523162842f, 0.37999999523162842f)));


    tileAlbR0_0[idx_1] = pack2f16_0(float2(alb_out_0.x, alb_out_0.y));
    tileAlbR1_0[idx_1] = pack2f16_0(float2(alb_out_0.z, clamp(rgh_2, 0.04500000178813934f, 0.98000001907348633f)));
    return;
}

