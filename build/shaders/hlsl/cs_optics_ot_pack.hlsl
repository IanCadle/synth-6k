#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 8 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage5_pack.slang"
struct PackCfg_0
{
    int4 origin_0;
    uint4 params_0;
    uint4 dstOrg_0;
};

cbuffer u_pk_0 : register(b1)
{
    PackCfg_0 u_pk_0;
}

#line 16
StructuredBuffer<float > tileH_0 : register(t0);


#line 17
StructuredBuffer<uint > tileAlbR0_0 : register(t1);


#line 18
StructuredBuffer<uint > tileAlbR1_0 : register(t2);


#line 19
StructuredBuffer<uint > tileExtra_0 : register(t3);


#line 9 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
struct PresetCore_0
{
    float4  data_0[int(544)];
};


#line 14 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage5_pack.slang"
cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}


StructuredBuffer<uint > tileAoVar_0 : register(t4);


#line 21
StructuredBuffer<uint2 > coarseWeath_0 : register(t5);


#line 22
StructuredBuffer<float > u_ultraOt3_0 : register(t6);


#line 23
RWTexture2D<float4 > dstAlbedoRough_0 : register(u0);


#line 24
RWTexture2D<float4 > dstNormalAoHeight_0 : register(u1);


#line 17 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float2 unpack2f16_0(uint p_0)
{

#line 18
    return float2((f16tof32((p_0 & 65535U))), (f16tof32(((p_0 >> 16U) & 65535U))));
}


#line 26 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage5_pack.slang"
float p_f32_0(uint idx_0)
{

#line 27
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}


#line 21 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
int pmod_i32_0(int v_0, int p_1)
{

#line 22
    int r_0 = v_0 % p_1;

#line 22
    int _S1;
    if(r_0 < int(0))
    {

#line 23
        _S1 = r_0 + p_1;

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


#line 181
float3 km_coating_0(float3 R_sub_0, float3 Kc_0, float3 Sc_0, float dc_0)
{

#line 182
    float _S2 = max(dc_0, 0.0f);
    if(_S2 <= 0.00000999999974738f)
    {

#line 183
        return clamp(R_sub_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }

#line 184
    float3 S_0 = max(Sc_0, float3(0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f));
    float3 _S3 = float3(1.0f, 1.0f, 1.0f);

#line 185
    float3 _S4 = float3(0.0f, 0.0f, 0.0f);

#line 185
    float3 a_0 = _S3 + max(Kc_0, _S4) / S_0;
    float3 b_0 = sqrt(max(a_0 * a_0 - _S3, float3(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    float3 ex_0 = exp(-2.0f * b_0 * S_0 * _S2);
    float3 one_m_ex_0 = max(_S3 - ex_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    float3 one_p_ex_0 = _S3 + ex_0;


    return clamp(((_S3 - R_sub_0 * a_0) * one_m_ex_0 + R_sub_0 * b_0 * one_p_ex_0) / max((a_0 - R_sub_0) * one_m_ex_0 + b_0 * one_p_ex_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S4, _S3);
}

float3 lekner_dorf_wet_0(float3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, float3 kappa_w_0, float h_film_0)
{

#line 196
    float W_0 = clamp(W_in_0, 0.0f, 1.0f);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);

    float3 _S5 = float3(0.0f, 0.0f, 0.0f);

#line 199
    float3 _S6 = float3(1.0f, 1.0f, 1.0f);

#line 199
    float3 R0_0 = clamp(R_dry_0, _S5, _S6);


    return clamp((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0) * R0_0 / max(_S6 - r_i_0 * R0_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(-2.0f * max(kappa_w_0, _S5) * max(h_film_0, 0.0f) * W_0), _S5, R0_0);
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
    float _S7 = rgb_0.x;

#line 250
    float _S8 = rgb_0.y;

#line 250
    float _S9 = rgb_0.z;

#line 250
    float l_0 = cbrt_safe_0(0.41222146153450012f * _S7 + 0.53633254766464233f * _S8 + 0.05144599452614784f * _S9);
    float m_0 = cbrt_safe_0(0.21190349757671356f * _S7 + 0.68069952726364136f * _S8 + 0.10739696025848389f * _S9);
    float s_0 = cbrt_safe_0(0.08830246329307556f * _S7 + 0.28171885013580322f * _S8 + 0.6299787163734436f * _S9);
    return float3(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.00407204683870077f * s_0, 1.97799849510192871f * l_0 - 2.42859220504760742f * m_0 + 0.45059370994567871f * s_0, 0.02590403705835342f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}


#line 44 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage5_pack.slang"
void mat7_mul_core_0(uint base_0, float  x_1[int(7)], out float  y_0[int(7)])
{

#line 44
    uint r_1 = 0U;
    for(;;)
    {

#line 45
        if(r_1 < 7U)
        {
        }
        else
        {

#line 45
            break;
        }
        uint _S10 = base_0 + r_1 * 7U;

#line 47
        uint c_0 = 0U;

#line 47
        float acc_0 = 0.0f;
        for(;;)
        {

#line 48
            if(c_0 < 7U)
            {
            }
            else
            {

#line 48
                break;
            }

#line 48
            float acc_1 = acc_0 + p_f32_0(_S10 + c_0) * x_1[c_0];

#line 48
            c_0 = c_0 + 1U;

#line 48
            acc_0 = acc_1;

#line 48
        }
        y_0[r_1] = acc_0;

#line 45
        r_1 = r_1 + 1U;

#line 45
    }

#line 51
    return;
}


#line 53
void mat7_mulT_core_0(uint base_1, float  x_2[int(7)], out float  y_1[int(7)])
{

#line 53
    uint r_2 = 0U;
    for(;;)
    {

#line 54
        if(r_2 < 7U)
        {
        }
        else
        {

#line 54
            break;
        }

#line 54
        uint c_1 = 0U;

#line 54
        float acc_2 = 0.0f;

        for(;;)
        {

#line 56
            if(c_1 < 7U)
            {
            }
            else
            {

#line 56
                break;
            }

#line 56
            float acc_3 = acc_2 + p_f32_0(base_1 + c_1 * 7U + r_2) * x_2[c_1];

#line 56
            c_1 = c_1 + 1U;

#line 56
            acc_2 = acc_3;

#line 56
        }
        y_1[r_2] = acc_2;

#line 54
        r_2 = r_2 + 1U;

#line 54
    }

#line 59
    return;
}


#line 221 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float gauss_cdf_f32_0(float z_in_0)
{

#line 222
    float z_0 = clamp(z_in_0, -8.0f, 8.0f);
    return 0.5f + 0.5f * tanh(z_0 * (0.79788458347320557f + 0.03567739948630333f * z_0 * z_0));
}


#line 30 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage5_pack.slang"
float eval_ot_knot48_0(uint base_2, float u01_0)
{

#line 31
    float t_0 = clamp(u01_0, 0.0f, 1.0f) * 47.0f;
    uint _S11 = min(uint(floor(t_0)), 46U);

    uint _S12 = base_2 + _S11;

#line 34
    return lerp(p_f32_0(_S12), p_f32_0(_S12 + 1U), t_0 - float(_S11));
}


#line 70
void mat7_mulT_ultra_0(uint base_3, float  x_3[int(7)], out float  y_2[int(7)])
{

#line 70
    uint r_3 = 0U;
    for(;;)
    {

#line 71
        if(r_3 < 7U)
        {
        }
        else
        {

#line 71
            break;
        }

#line 71
        uint c_2 = 0U;

#line 71
        float acc_4 = 0.0f;

        for(;;)
        {

#line 73
            if(c_2 < 7U)
            {
            }
            else
            {

#line 73
                break;
            }

#line 73
            float acc_5 = acc_4 + u_ultraOt3_0.Load(base_3 + c_2 * 7U + r_3) * x_3[c_2];

#line 73
            c_2 = c_2 + 1U;

#line 73
            acc_4 = acc_5;

#line 73
        }
        y_2[r_3] = acc_4;

#line 71
        r_3 = r_3 + 1U;

#line 71
    }

#line 76
    return;
}


#line 37
float eval_ot_knot64_ultra_0(uint base_4, float u01_1)
{

#line 38
    float t_1 = clamp(u01_1, 0.0f, 1.0f) * 63.0f;
    uint _S13 = min(uint(floor(t_1)), 62U);

    uint _S14 = base_4 + _S13;

#line 41
    return lerp(u_ultraOt3_0.Load(_S14), u_ultraOt3_0.Load(_S14 + 1U), t_1 - float(_S13));
}


#line 61
void mat7_mul_ultra_0(uint base_5, float  x_4[int(7)], out float  y_3[int(7)])
{

#line 61
    uint r_4 = 0U;
    for(;;)
    {

#line 62
        if(r_4 < 7U)
        {
        }
        else
        {

#line 62
            break;
        }
        uint _S15 = base_5 + r_4 * 7U;

#line 64
        uint c_3 = 0U;

#line 64
        float acc_6 = 0.0f;
        for(;;)
        {

#line 65
            if(c_3 < 7U)
            {
            }
            else
            {

#line 65
                break;
            }

#line 65
            float acc_7 = acc_6 + u_ultraOt3_0.Load(_S15 + c_3) * x_4[c_3];

#line 65
            c_3 = c_3 + 1U;

#line 65
            acc_6 = acc_7;

#line 65
        }
        y_3[r_4] = acc_6;

#line 62
        r_4 = r_4 + 1U;

#line 62
    }

#line 68
    return;
}


#line 260 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float3 oklab_to_linear_0(float3 lab_0)
{

#line 261
    float _S16 = lab_0.x;

#line 261
    float _S17 = lab_0.y;

#line 261
    float _S18 = lab_0.z;

#line 261
    float l_1 = _S16 + 0.39633777737617493f * _S17 + 0.21580375730991364f * _S18;
    float m_1 = _S16 - 0.10556134581565857f * _S17 - 0.06385417282581329f * _S18;
    float s_1 = _S16 - 0.08948417752981186f * _S17 - 1.29148554801940918f * _S18;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(float3(4.07674169540405273f * l_2 - 3.30771160125732422f * m_2 + 0.23096993565559387f * s_2, -1.26843798160552979f * l_2 + 2.60975742340087891f * m_2 - 0.34131938219070435f * s_2, -0.0041960864327848f * l_2 - 0.70341861248016357f * m_2 + 1.70761466026306152f * s_2), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}


#line 274
float2 clamp_normal_disk_0(float2 nxy_in_0, float lim_0)
{

#line 275
    float l_3 = length(nxy_in_0);

#line 275
    float2 _S19;
    if(l_3 > lim_0)
    {

#line 276
        _S19 = nxy_in_0 * (lim_0 / max(l_3, 1.00000001168609742e-07f));

#line 276
    }
    else
    {

#line 276
        _S19 = nxy_in_0;

#line 276
    }

#line 276
    return _S19;
}


#line 78 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage5_pack.slang"
struct PrePackPbr_0
{
    float3 rho_phys_0;
    float rough_0;
    float2 nxy_0;
    float V_sky_0;
    float h_pack_0;
};


#line 86
PrePackPbr_0 eval_prepack_texel_0(uint2 gid_xy_0)
{

#line 86
    uint sx_0;
    uint srcStart_0 = u_pk_0.params_0.y;
    uint tileW_0 = uint(u_pk_0.origin_0.z);
    int fullSzI_0 = u_pk_0.origin_0.w;
    float fullSz_0 = float(fullSzI_0);

#line 90
    bool wrap_0;
    if(srcStart_0 == 0U)
    {

#line 91
        wrap_0 = (u_pk_0.params_0.x) == tileW_0;

#line 91
    }
    else
    {

#line 91
        wrap_0 = false;

#line 91
    }

    uint tx_0 = srcStart_0 + gid_xy_0.x;
    uint ty_0 = srcStart_0 + gid_xy_0.y;
    uint _S20 = ty_0 * tileW_0;

#line 95
    uint idx_1 = _S20 + tx_0;

    float hc_0 = tileH_0.Load(idx_1);
    float2 ar0_0 = unpack2f16_0(tileAlbR0_0.Load(idx_1));
    float2 ar1_0 = unpack2f16_0(tileAlbR1_0.Load(idx_1));
    float2 ext_0 = unpack2f16_0(tileExtra_0.Load(idx_1));

#line 100
    uint xm_0;

    if(wrap_0)
    {

#line 102
        uint _S21 = (tx_0 + tileW_0 - 1U) % tileW_0;

#line 102
        xm_0 = _S21;

#line 102
    }
    else
    {

#line 102
        xm_0 = tx_0 - 1U;

#line 102
    }

#line 102
    uint xp_0;
    if(wrap_0)
    {

#line 103
        uint _S22 = (tx_0 + 1U) % tileW_0;

#line 103
        xp_0 = _S22;

#line 103
    }
    else
    {

#line 103
        xp_0 = tx_0 + 1U;

#line 103
    }

#line 103
    uint ym_0;
    if(wrap_0)
    {

#line 104
        uint _S23 = (ty_0 + tileW_0 - 1U) % tileW_0;

#line 104
        ym_0 = _S23;

#line 104
    }
    else
    {

#line 104
        ym_0 = ty_0 - 1U;

#line 104
    }

#line 104
    uint yp_0;
    if(wrap_0)
    {

#line 105
        uint _S24 = (ty_0 + 1U) % tileW_0;

#line 105
        yp_0 = _S24;

#line 105
    }
    else
    {

#line 105
        yp_0 = ty_0 + 1U;

#line 105
    }

    uint _S25 = ym_0 * tileW_0;

    uint _S26 = yp_0 * tileW_0;

    float _S27 = max(p_f32_0(5U), 0.00499999988824129f);
    float _S28 = 3.0f * tileH_0.Load(_S25 + xp_0);

#line 112
    float _S29 = 3.0f * tileH_0.Load(_S26 + xp_0);

#line 112
    float _S30 = 3.0f * tileH_0.Load(_S25 + xm_0);

#line 112
    float _S31 = 3.0f * tileH_0.Load(_S26 + xm_0);

    float nz_floor_0 = clamp(p_f32_0(1226U), 0.2800000011920929f, 0.94999998807907104f);
    float3 n_vec_0 = normalize(float3(- ((_S28 + 10.0f * tileH_0.Load(_S20 + xp_0) + _S29 - (_S30 + 10.0f * tileH_0.Load(_S20 + xm_0) + _S31)) * 0.03125f * _S27), - ((_S31 + 10.0f * tileH_0.Load(_S26 + tx_0) + _S29 - (_S30 + 10.0f * tileH_0.Load(_S25 + tx_0) + _S28)) * 0.03125f * _S27), max(1.0f, nz_floor_0)));


    float _S32 = max(p_f32_0(1229U), 0.00499999988824129f);
    float _S33 = 1.0f / (2.0f * _S32 * _S32);
    float2 _S34 = float2(0.0f, 0.0f);

#line 120
    int oy_0 = int(-1);

#line 120
    float2 v_num_0 = _S34;

#line 120
    float v_den_0 = 0.0f;

    for(;;)
    {

#line 122
        if(oy_0 <= int(1))
        {
        }
        else
        {

#line 122
            break;
        }

#line 123
        if(wrap_0)
        {

#line 123
            uint _S35 = (ty_0 + tileW_0 + uint(oy_0)) % tileW_0;

#line 123
            xm_0 = _S35;

#line 123
        }
        else
        {

#line 123
            xm_0 = uint(int(ty_0) + oy_0);

#line 123
        }

#line 123
        int ox_0 = int(-1);
        for(;;)
        {

#line 124
            if(ox_0 <= int(1))
            {
            }
            else
            {

#line 124
                break;
            }

#line 125
            if(wrap_0)
            {

#line 125
                uint _S36 = (tx_0 + tileW_0 + uint(ox_0)) % tileW_0;

#line 125
                sx_0 = _S36;

#line 125
            }
            else
            {

#line 125
                sx_0 = uint(int(tx_0) + ox_0);

#line 125
            }
            uint sIdx_0 = xm_0 * tileW_0 + sx_0;
            float dh_0 = tileH_0.Load(sIdx_0) - hc_0;
            float w_b_0 = exp(- (dh_0 * dh_0) * _S33);
            float2 v_num_1 = v_num_0 + w_b_0 * unpack2f16_0(tileAoVar_0.Load(sIdx_0));
            float v_den_1 = v_den_0 + w_b_0;

#line 124
            ox_0 = ox_0 + int(1);

#line 124
            v_num_0 = v_num_1;

#line 124
            v_den_0 = v_den_1;

#line 124
        }

#line 122
        oy_0 = oy_0 + int(1);

#line 122
    }

#line 133
    float2 ao_bilat_0 = v_num_0 / max(v_den_0, 9.99999997475242708e-07f);
    float V_sky_1 = clamp(ao_bilat_0.x * (1.0f - clamp(p_f32_0(1225U), 0.0f, 1.0f) * ext_0.x), 0.0f, 1.0f);


    uint cW_0 = u_pk_0.params_0.z;
    uint cm_0 = cW_0 - 1U;
    int gx_0 = pmod_i32_0(u_pk_0.origin_0.x + int(tx_0), fullSzI_0);
    int gy_0 = pmod_i32_0(u_pk_0.origin_0.y + int(ty_0), fullSzI_0);
    float _S37 = float(cW_0);

#line 141
    float fx_0 = (float(gx_0) + 0.5f) / fullSz_0 * _S37 - 0.5f;
    float fy_0 = (float(gy_0) + 0.5f) / fullSz_0 * _S37 - 0.5f;
    float _S38 = floor(fx_0);

#line 143
    int _S39 = int(cW_0);

#line 143
    int _S40 = pmod_i32_0(int(_S38), _S39);

#line 143
    uint cx0_0 = uint(_S40);
    float _S41 = floor(fy_0);

#line 144
    int _S42 = pmod_i32_0(int(_S41), _S39);

#line 144
    uint cy0_0 = uint(_S42);
    uint cx1_0 = (cx0_0 + 1U) & cm_0;



    uint _S43 = cy0_0 * cW_0;

#line 149
    uint2 s00_0 = coarseWeath_0.Load(_S43 + cx0_0);

#line 149
    uint2 s10_0 = coarseWeath_0.Load(_S43 + cx1_0);
    uint _S44 = ((cy0_0 + 1U) & cm_0) * cW_0;

#line 150
    uint2 s01_0 = coarseWeath_0.Load(_S44 + cx0_0);

#line 150
    uint2 s11_0 = coarseWeath_0.Load(_S44 + cx1_0);
    float2 _S45 = (float2)(fx_0 - _S38);
    float2 _S46 = (float2)(fy_0 - _S41);

#line 151
    float2 wc_0 = lerp(lerp(unpack2f16_0(s00_0.x), unpack2f16_0(s10_0.x), _S45), lerp(unpack2f16_0(s01_0.x), unpack2f16_0(s11_0.x), _S45), _S46);

#line 157
    float3 _S47 = float3(0.0f, 0.0f, 0.0f);

#line 157
    float3 _S48 = float3(1.0f, 1.0f, 1.0f);


    float coat_d_0 = max(p_f32_0(1214U), 0.0f) * clamp(0.44999998807907104f * wc_0.y + 0.55000001192092896f * lerp(lerp(unpack2f16_0(s00_0.y), unpack2f16_0(s10_0.y), _S45), lerp(unpack2f16_0(s01_0.y), unpack2f16_0(s11_0.y), _S45), _S46).x, 0.0f, 1.0f);



    float W_loc_0 = clamp(p_f32_0(8U) * (0.64999997615814209f + 0.34999999403953552f * wc_0.x + 0.25f * ext_0.y), 0.0f, 1.0f);
    float3 rho_phys_1 = lekner_dorf_wet_0(km_coating_0(clamp(float3(ar0_0.x, ar0_0.y, ar1_0.x), _S47, _S48), float3(p_f32_0(1208U), p_f32_0(1209U), p_f32_0(1210U)), float3(p_f32_0(1211U), p_f32_0(1212U), p_f32_0(1213U)), coat_d_0), W_loc_0, p_f32_0(1216U), p_f32_0(1217U), float3(p_f32_0(1218U), p_f32_0(1219U), p_f32_0(1220U)), p_f32_0(9U));


    float _S49 = ar1_0.y;

#line 168
    float r0_base_0 = clamp(_S49 + coat_d_0 * (p_f32_0(1215U) - _S49), 0.04500000178813934f, 0.98000001907348633f);
    float alpha0_0 = r0_base_0 * r0_base_0;

#line 174
    float men_lvl_0 = clamp(p_f32_0(1221U), 0.05000000074505806f, 1.0f);
    float men_w_0 = smoothstep(men_lvl_0, min(men_lvl_0 + 0.15000000596046448f, 1.0f), W_loc_0) * p_f32_0(1223U);
    float rough_1 = lerp(clamp(sqrt(sqrt(clamp(alpha0_0 * alpha0_0 + 2.0f * max(p_f32_0(1224U), 0.0f) * max(ao_bilat_0.y, 0.0f), 0.00202500005252659f, 0.98010003566741943f))), 0.04500000178813934f, 0.98000001907348633f), clamp(p_f32_0(1222U), 0.05999999865889549f, 0.30000001192092896f), men_w_0);
    float3 n_vec_1 = normalize(lerp(n_vec_0, float3(0.0f, 0.0f, 1.0f), (float3)men_w_0));


    float _S50 = min(clamp(p_f32_0(1453U), 0.25f, 0.95999997854232788f), 0.95999997854232788f);

#line 180
    float rough_2;

#line 180
    float V_sky_2;

#line 180
    float3 n_vec_2;

#line 180
    float3 rho_phys_2;
    if((p_f32_0(12U)) > 0.5f)
    {

#line 182
        float3 lab0_0 = linear_to_oklab_0(rho_phys_1);
        float  _S51[int(7)] = { lab0_0.x, lab0_0.y, lab0_0.z, n_vec_1.x, n_vec_1.y, rough_1, V_sky_1 };
        float  xc_0[int(7)];

#line 184
        sx_0 = 0U;
        for(;;)
        {

#line 185
            if(sx_0 < 7U)
            {
            }
            else
            {

#line 185
                break;
            }

#line 185
            xc_0[sx_0] = _S51[sx_0] - p_f32_0(1232U + sx_0);

#line 185
            sx_0 = sx_0 + 1U;

#line 185
        }
        float  z_1[int(7)];
        mat7_mul_core_0(1248U, xc_0, z_1);

        float w_ot1_0 = clamp(p_f32_0(1246U), 0.0f, 1.0f);
        float w_ot2_0 = clamp(p_f32_0(1247U), 0.0f, 1.0f);

#line 190
        uint d_0;
        if(w_ot1_0 > 0.00100000004749745f)
        {

#line 192
            float  s1_0[int(7)];
            mat7_mulT_core_0(1346U, z_1, s1_0);
            float  s1m_0[int(7)];

#line 194
            d_0 = 0U;
            for(;;)
            {

#line 195
                if(d_0 < 7U)
                {
                }
                else
                {

#line 195
                    break;
                }

#line 195
                s1m_0[d_0] = lerp(s1_0[d_0], eval_ot_knot48_0(1456U + d_0 * 48U, gauss_cdf_f32_0(s1_0[d_0])), w_ot1_0);

#line 195
                d_0 = d_0 + 1U;

#line 195
            }
            mat7_mul_core_0(1346U, s1m_0, z_1);

#line 191
        }

#line 198
        if(w_ot2_0 > 0.00100000004749745f)
        {

#line 199
            float  s2_0[int(7)];
            mat7_mulT_core_0(1395U, z_1, s2_0);
            float  s2m_0[int(7)];

#line 201
            d_0 = 0U;
            for(;;)
            {

#line 202
                if(d_0 < 7U)
                {
                }
                else
                {

#line 202
                    break;
                }

#line 202
                s2m_0[d_0] = lerp(s2_0[d_0], eval_ot_knot48_0(1792U + d_0 * 48U, gauss_cdf_f32_0(s2_0[d_0])), w_ot2_0);

#line 202
                d_0 = d_0 + 1U;

#line 202
            }
            mat7_mul_core_0(1395U, s2m_0, z_1);

#line 198
        }

#line 205
        float w_ot3_0 = clamp(p_f32_0(2149U), 0.0f, 1.0f);
        if((u_pk_0.params_0.w) != 0U)
        {

#line 206
            wrap_0 = w_ot3_0 > 0.00100000004749745f;

#line 206
        }
        else
        {

#line 206
            wrap_0 = false;

#line 206
        }

#line 206
        if(wrap_0)
        {

#line 207
            float  s3_0[int(7)];
            mat7_mulT_ultra_0(0U, z_1, s3_0);
            float  s3m_0[int(7)];

#line 209
            d_0 = 0U;
            for(;;)
            {

#line 210
                if(d_0 < 7U)
                {
                }
                else
                {

#line 210
                    break;
                }

#line 210
                s3m_0[d_0] = lerp(s3_0[d_0], eval_ot_knot64_ultra_0(49U + d_0 * 64U, gauss_cdf_f32_0(s3_0[d_0])), w_ot3_0);

#line 210
                d_0 = d_0 + 1U;

#line 210
            }
            mat7_mul_ultra_0(0U, s3m_0, z_1);

#line 206
        }

#line 214
        float  cal_0[int(7)];
        mat7_mul_core_0(1297U, z_1, cal_0);
        float  xo_0[int(7)];

#line 216
        sx_0 = 0U;
        for(;;)
        {

#line 217
            if(sx_0 < 7U)
            {
            }
            else
            {

#line 217
                break;
            }

#line 217
            xo_0[sx_0] = p_f32_0(1239U + sx_0) + cal_0[sx_0];

#line 217
            sx_0 = sx_0 + 1U;

#line 217
        }



        float _S52 = min(p_f32_0(1452U), 0.40000000596046448f);


        float3 _S53 = oklab_to_linear_0(float3(clamp(xo_0[int(0)], max(p_f32_0(1444U), 0.0f), min(p_f32_0(1451U), 1.0f)), clamp(xo_0[int(1)], max(p_f32_0(1445U), -0.40000000596046448f), _S52), clamp(xo_0[int(2)], max(p_f32_0(1446U), -0.40000000596046448f), _S52)));
        float2 nxy_ot_0 = clamp_normal_disk_0(float2(xo_0[int(3)], xo_0[int(4)]), _S50);


        float _S54 = clamp(xo_0[int(5)], max(p_f32_0(1449U), 0.04500000178813934f), min(p_f32_0(1454U), 0.98000001907348633f));
        float _S55 = clamp(xo_0[int(6)], max(p_f32_0(1450U), 0.0f), min(p_f32_0(1455U), 1.0f));

#line 229
        n_vec_2 = normalize(float3(nxy_ot_0.x, nxy_ot_0.y, sqrt(max(1.0f - dot(nxy_ot_0, nxy_ot_0), nz_floor_0 * nz_floor_0))));

#line 229
        rho_phys_2 = _S53;

#line 229
        rough_2 = _S54;

#line 229
        V_sky_2 = _S55;

#line 181
    }
    else
    {

#line 181
        n_vec_2 = n_vec_1;

#line 181
        rho_phys_2 = rho_phys_1;

#line 181
        rough_2 = rough_1;

#line 181
        V_sky_2 = V_sky_1;

#line 181
    }

#line 232
    float2 nxy_safe_0 = clamp_normal_disk_0(n_vec_2.xy, 0.95999997854232788f);



    float h_pack_1 = clamp(p_f32_0(1227U) + hc_0 / max(max(p_f32_0(2151U), 0.05000000074505806f) * fullSz_0, 1.0f) * max(p_f32_0(1228U), 0.05000000074505806f), 0.0f, 1.0f);

    PrePackPbr_0 res_0;
    res_0.rho_phys_0 = clamp(rho_phys_2, _S47, _S48);
    res_0.rough_0 = rough_2;
    res_0.nxy_0 = nxy_safe_0;
    res_0.V_sky_0 = V_sky_2;
    res_0.h_pack_0 = h_pack_1;
    return res_0;
}


#line 207 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float4 pack_multibounce_cavity_0(float3 rho_in_0, float v_in_0, float beta_in_0)
{

#line 208
    float3 _S56 = float3(0.0f, 0.0f, 0.0f);

#line 208
    float3 _S57 = float3(1.0f, 1.0f, 1.0f);

#line 208
    float3 rho_0 = clamp(rho_in_0, _S56, _S57);
    float V_0 = clamp(v_in_0, 0.0f, 1.0f);
    float beta_0 = clamp(beta_in_0, 0.0f, 0.98000001907348633f);
    if(V_0 == 0.0f)
    {

#line 211
        return float4(rho_0, 0.0f);
    }
    float occ_0 = (1.0f - V_0) * beta_0;
    float _S58 = max(1.0f - max(rho_0.x, max(rho_0.y, rho_0.z)) * occ_0, V_0);



    return float4(clamp(rho_0 * (_S58 / max(_S57 - rho_0 * occ_0, float3(V_0, V_0, V_0))), _S56, rho_0), clamp(V_0 / _S58, V_0, 1.0f));
}


#line 226
float3 linear_to_srgb_0(float3 c_in_0)
{

#line 227
    float3 c_4 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = 1.0549999475479126f * pow(max(c_4, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.05499999970197678f;
    float3 lo_0 = c_4 * 12.92000007629394531f;

#line 229
    float _S59;
    if((c_4.x) <= 0.00313080009073019f)
    {

#line 230
        _S59 = lo_0.x;

#line 230
    }
    else
    {

#line 230
        _S59 = hi_0.x;

#line 230
    }

#line 230
    float _S60;
    if((c_4.y) <= 0.00313080009073019f)
    {

#line 231
        _S60 = lo_0.y;

#line 231
    }
    else
    {

#line 231
        _S60 = hi_0.y;

#line 231
    }

#line 231
    float _S61;
    if((c_4.z) <= 0.00313080009073019f)
    {

#line 232
        _S61 = lo_0.z;

#line 232
    }
    else
    {

#line 232
        _S61 = hi_0.z;

#line 232
    }

#line 230
    return float3(_S59, _S60, _S61);
}


#line 249 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage5_pack.slang"
[numthreads(8, 8, 1)]
void cs_optics_ot_pack(uint3 gid_0 : SV_DispatchThreadID)
{

#line 250
    uint outW_0 = u_pk_0.params_0.x;

#line 250
    bool _S62;
    if((gid_0.x) >= outW_0)
    {

#line 251
        _S62 = true;

#line 251
    }
    else
    {

#line 251
        _S62 = (gid_0.y) >= outW_0;

#line 251
    }

#line 251
    if(_S62)
    {

#line 251
        return;
    }

#line 252
    PrePackPbr_0 pp_0 = eval_prepack_texel_0(gid_0.xy);
    float4 packed_cav_0 = pack_multibounce_cavity_0(pp_0.rho_phys_0, pp_0.V_sky_0, p_f32_0(7U));

    uint2 dstCoord_0 = uint2(u_pk_0.dstOrg_0.x + gid_0.x, u_pk_0.dstOrg_0.y + gid_0.y);
    dstAlbedoRough_0[dstCoord_0] = float4(linear_to_srgb_0(packed_cav_0.xyz), pp_0.rough_0);
    dstNormalAoHeight_0[dstCoord_0] = float4(0.5f + 0.5f * pp_0.nxy_0.x, 0.5f + 0.5f * pp_0.nxy_0.y, packed_cav_0.w, pp_0.h_pack_0);
    return;
}

