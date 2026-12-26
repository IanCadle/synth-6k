#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 11 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage1_universal.slang"
struct TileCfg_0
{
    int4 origin_0;
    uint4 flags_0;
};

cbuffer u_tile_0 : register(b1)
{
    TileCfg_0 u_tile_0;
}

#line 9 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
struct PresetCore_0
{
    float4  data_0[int(544)];
};


#line 16 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage1_universal.slang"
cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}

#line 18
StructuredBuffer<float > u_ultra_0 : register(t0);


#line 19
RWStructuredBuffer<float > outH_0 : register(u0);




float p_f32_0(uint idx_0)
{

#line 25
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

int4 p_lat_0(uint k_0)
{
    return int4(int(round(u_preset_0.data_0[4U + k_0].x)), int(round(u_preset_0.data_0[4U + k_0].y)), int(round(u_preset_0.data_0[4U + k_0].z)), int(round(u_preset_0.data_0[4U + k_0].w)));
}


#line 92 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
struct LatCoord_0
{
    int2 cell_0;
    float2 frac_0;
};

LatCoord_0 eval_lat_coord_0(float2 uv_0, int4 M_0)
{

#line 99
    int _S1 = M_0.x;

#line 99
    int _S2 = M_0.y;

#line 99
    int _S3 = M_0.z;

#line 99
    int _S4 = M_0.w;
    float _S5 = uv_0.x;

#line 100
    float ui_0 = floor(_S5);
    float _S6 = uv_0.y;

#line 101
    float vi_0 = floor(_S6);
    float uf_0 = _S5 - ui_0;
    float vf_0 = _S6 - vi_0;
    float rfx_0 = uf_0 * float(_S1) + vf_0 * float(_S2);
    float rfy_0 = uf_0 * float(_S3) + vf_0 * float(_S4);
    float fx0_0 = floor(rfx_0);
    float fy0_0 = floor(rfy_0);
    LatCoord_0 outC_0;
    int _S7 = int(ui_0);

#line 109
    int _S8 = int(vi_0);

#line 109
    outC_0.cell_0 = int2(_S7 * _S1 + _S8 * _S2 + int(fx0_0), _S7 * _S3 + _S8 * _S4 + int(fy0_0));

    outC_0.frac_0 = float2(rfx_0 - fx0_0, rfy_0 - fy0_0);
    return outC_0;
}


#line 38
uint pcg_u32_0(uint v_in_0)
{
    uint h_0 = (v_in_0 ^ (v_in_0 >> 16U)) * 2146121005U;
    uint h_1 = (h_0 ^ (h_0 >> 15U)) * 2221713035U;
    return h_1 ^ (h_1 >> 16U);
}

float2 hash2_u32_0(uint x_0, uint y_0, uint seed_0)
{

#line 46
    uint h0_0 = pcg_u32_0(((x_0 * 2654435761U) ^ (y_0 * 2246822519U)) ^ (seed_0 * 3266489917U));

    return float2(float(h0_0), float(pcg_u32_0(h0_0 * 668265261U + 374761393U))) * 2.32830643653869629e-10f;
}


#line 21
int pmod_i32_0(int v_0, int p_0)
{

#line 22
    int r_0 = v_0 % p_0;

#line 22
    int _S9;
    if(r_0 < int(0))
    {

#line 23
        _S9 = r_0 + p_0;

#line 23
    }
    else
    {

#line 23
        _S9 = r_0;

#line 23
    }

#line 23
    return _S9;
}


#line 61
float2 hash_adj_t2_0(int2 k_1, int4 M_1, uint seed_1, uint unbounded_0)
{

#line 62
    if(unbounded_0 != 0U)
    {

#line 63
        return hash2_u32_0(uint(k_1.x + int(1048576)), uint(k_1.y + int(1048576)), seed_1);
    }
    int _S10 = M_1.x;

#line 65
    int _S11 = M_1.w;

#line 65
    int _S12 = M_1.y;

#line 65
    int _S13 = M_1.z;
    int _S14 = max(abs(_S10 * _S11 - _S12 * _S13), int(1));
    int _S15 = k_1.x;

#line 67
    int _S16 = k_1.y;

#line 67
    int _S17 = pmod_i32_0(_S11 * _S15 - _S12 * _S16, _S14);

#line 67
    uint qx_0 = uint(_S17);
    int _S18 = pmod_i32_0(- _S13 * _S15 + _S10 * _S16, _S14);
    return hash2_u32_0(qx_0, uint(_S18), seed_1);
}


#line 115
float3 t2_noise_grad_0(float2 uv_1, int4 M_2, uint seed_2, uint unbounded_1)
{

#line 116
    float _S19 = float(M_2.x);

#line 116
    float _S20 = float(M_2.y);

#line 116
    float _S21 = float(M_2.z);

#line 116
    float _S22 = float(M_2.w);
    LatCoord_0 lc_0 = eval_lat_coord_0(uv_1, M_2);
    int ix_0 = lc_0.cell_0.x;
    int iy_0 = lc_0.cell_0.y;
    float fx_0 = lc_0.frac_0.x;
    float fy_0 = lc_0.frac_0.y;
    float ux_0 = fx_0 * fx_0 * fx_0 * (fx_0 * (fx_0 * 6.0f - 15.0f) + 10.0f);
    float uy_0 = fy_0 * fy_0 * fy_0 * (fy_0 * (fy_0 * 6.0f - 15.0f) + 10.0f);
    float _S23 = fx_0 - 1.0f;

#line 124
    float dux_0 = 30.0f * fx_0 * fx_0 * _S23 * _S23;
    float _S24 = fy_0 - 1.0f;

#line 125
    float duy_0 = 30.0f * fy_0 * fy_0 * _S24 * _S24;

    float2 _S25 = hash_adj_t2_0(int2(ix_0, iy_0), M_2, seed_2, unbounded_1);

#line 127
    float a_0 = _S25.x;
    int _S26 = ix_0 + int(1);

#line 128
    float2 _S27 = hash_adj_t2_0(int2(_S26, iy_0), M_2, seed_2, unbounded_1);

#line 128
    float b_0 = _S27.x;
    int _S28 = iy_0 + int(1);

#line 129
    float2 _S29 = hash_adj_t2_0(int2(ix_0, _S28), M_2, seed_2, unbounded_1);

#line 129
    float c_0 = _S29.x;
    float2 _S30 = hash_adj_t2_0(int2(_S26, _S28), M_2, seed_2, unbounded_1);

    float k1_0 = a_0 - b_0 - c_0 + _S30.x;
    float _S31 = b_0 - a_0;

#line 133
    float _S32 = c_0 - a_0;

#line 133
    float _S33 = k1_0 * ux_0;
    float drx_0 = (_S31 + k1_0 * uy_0) * dux_0 * 2.0f;
    float dry_0 = (_S32 + _S33) * duy_0 * 2.0f;
    return float3((a_0 + _S31 * ux_0 + _S32 * uy_0 + _S33 * uy_0) * 2.0f - 1.0f, drx_0 * _S19 + dry_0 * _S21, drx_0 * _S20 + dry_0 * _S22);
}

float grad_dot_t2_0(int2 cell_1, float2 d_0, int4 M_3, uint seed_3, uint unbounded_2)
{

#line 140
    float2 _S34 = hash_adj_t2_0(cell_1, M_3, seed_3, unbounded_2);

#line 140
    float ang_0 = _S34.x * 6.28318548202514648f;
    return cos(ang_0) * d_0.x + sin(ang_0) * d_0.y;
}

float t2_pnoise_0(float2 uv_2, int4 M_4, uint seed_4, uint unbounded_3)
{

#line 145
    LatCoord_0 lc_1 = eval_lat_coord_0(uv_2, M_4);
    float fx_1 = lc_1.frac_0.x;
    float fy_1 = lc_1.frac_0.y;
    float ux_1 = fx_1 * fx_1 * fx_1 * (fx_1 * (fx_1 * 6.0f - 15.0f) + 10.0f);
    float uy_1 = fy_1 * fy_1 * fy_1 * (fy_1 * (fy_1 * 6.0f - 15.0f) + 10.0f);
    float g0_0 = grad_dot_t2_0(lc_1.cell_0, lc_1.frac_0, M_4, seed_4, unbounded_3);
    float g1_0 = grad_dot_t2_0(lc_1.cell_0 + int2(int(1), int(0)), lc_1.frac_0 - float2(1.0f, 0.0f), M_4, seed_4, unbounded_3);
    float g2_0 = grad_dot_t2_0(lc_1.cell_0 + int2(int(0), int(1)), lc_1.frac_0 - float2(0.0f, 1.0f), M_4, seed_4, unbounded_3);
    float g3_0 = grad_dot_t2_0(lc_1.cell_0 + int2(int(1), int(1)), lc_1.frac_0 - float2(1.0f, 1.0f), M_4, seed_4, unbounded_3);
    return lerp(lerp(g0_0, g1_0, ux_1), lerp(g2_0, g3_0, ux_1), uy_1) * 1.41421353816986084f;
}


#line 51
float4 hash4_u32_0(uint x_1, uint y_1, uint seed_5)
{

#line 52
    uint h0_1 = pcg_u32_0(((x_1 * 2654435761U) ^ (y_1 * 2246822519U)) ^ (seed_5 * 3266489917U));
    uint h1_0 = pcg_u32_0(h0_1 * 668265261U + 374761393U);
    uint h2_0 = pcg_u32_0(h1_0 * 2654435761U + 2246822507U);

    return float4(float(h0_1), float(h1_0), float(h2_0), float(pcg_u32_0(h2_0 * 3266489917U + 668265261U))) * 2.32830643653869629e-10f;
}


#line 72
float4 hash4_adj_t2_0(int2 k_2, int4 M_5, uint seed_6, uint unbounded_4)
{

#line 73
    if(unbounded_4 != 0U)
    {

#line 74
        return hash4_u32_0(uint(k_2.x + int(1048576)), uint(k_2.y + int(1048576)), seed_6);
    }
    int _S35 = M_5.x;

#line 76
    int _S36 = M_5.w;

#line 76
    int _S37 = M_5.y;

#line 76
    int _S38 = M_5.z;
    int _S39 = max(abs(_S35 * _S36 - _S37 * _S38), int(1));
    int _S40 = k_2.x;

#line 78
    int _S41 = k_2.y;

#line 78
    int _S42 = pmod_i32_0(_S36 * _S40 - _S37 * _S41, _S39);

#line 78
    uint qx_1 = uint(_S42);
    int _S43 = pmod_i32_0(- _S38 * _S40 + _S35 * _S41, _S39);
    return hash4_u32_0(qx_1, uint(_S43), seed_6);
}

float quintic_smooth_0(float t_in_0)
{

#line 84
    float t_0 = clamp(t_in_0, 0.0f, 1.0f);
    return t_0 * t_0 * t_0 * (t_0 * (t_0 * 6.0f - 15.0f) + 10.0f);
}

float aa_step_0(float d_1, float delta_aa_0)
{

#line 89
    return quintic_smooth_0(0.5f + d_1 / max(delta_aa_0, 1.00000001168609742e-07f));
}


#line 244
float cbrt_safe_0(float x_2)
{

#line 245
    return pow(max(x_2, 0.0f), 0.3333333432674408f);
}

float3 linear_to_oklab_0(float3 rgb_in_0)
{

#line 249
    float3 rgb_0 = clamp(rgb_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float _S44 = rgb_0.x;

#line 250
    float _S45 = rgb_0.y;

#line 250
    float _S46 = rgb_0.z;

#line 250
    float l_0 = cbrt_safe_0(0.41222146153450012f * _S44 + 0.53633254766464233f * _S45 + 0.05144599452614784f * _S46);
    float m_0 = cbrt_safe_0(0.21190349757671356f * _S44 + 0.68069952726364136f * _S45 + 0.10739696025848389f * _S46);
    float s_0 = cbrt_safe_0(0.08830246329307556f * _S44 + 0.28171885013580322f * _S45 + 0.6299787163734436f * _S46);
    return float3(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.00407204683870077f * s_0, 1.97799849510192871f * l_0 - 2.42859220504760742f * m_0 + 0.45059370994567871f * s_0, 0.02590403705835342f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}


#line 33 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage1_universal.slang"
float nyq_w_0(float freq_0, float fullSz_0)
{

#line 34
    return smoothstep(0.46000000834465027f * fullSz_0, 0.23999999463558197f * fullSz_0, freq_0);
}


#line 26 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
int gcd_i32_0(int a_in_0, int b_in_0)
{

#line 27
    int _S47 = abs(a_in_0);

#line 27
    int b_1 = abs(b_in_0);

#line 27
    int a_1 = _S47;

#line 27
    uint it_0 = 0U;

    for(;;)
    {

#line 29
        if(it_0 < 12U)
        {
        }
        else
        {

#line 29
            break;
        }

#line 30
        if(b_1 == int(0))
        {

#line 30
            break;
        }

#line 31
        int t_1 = a_1 % b_1;

#line 29
        uint _S48 = it_0 + 1U;

#line 29
        a_1 = b_1;

#line 29
        b_1 = t_1;

#line 29
        it_0 = _S48;

#line 29
    }

#line 35
    return max(a_1, int(1));
}


#line 157
float2 safe_norm2_0(float2 v_1, float2 fallback_unit_0)
{

#line 158
    float l2_0 = dot(v_1, v_1);

#line 158
    float2 _S49;
    if(l2_0 > 1.00000001335143196e-10f)
    {

#line 159
        _S49 = v_1 * rsqrt(max(l2_0, 1.00000001335143196e-10f));

#line 159
    }
    else
    {

#line 159
        _S49 = fallback_unit_0;

#line 159
    }

#line 159
    return _S49;
}

float harmonic_wall_dist_0(float u1_0, float u2_0)
{

#line 163
    return u1_0 * u2_0 * rsqrt(u1_0 * u1_0 + u2_0 * u2_0 + 9.99999993922529029e-09f);
}


#line 260
float3 oklab_to_linear_0(float3 lab_0)
{

#line 261
    float _S50 = lab_0.x;

#line 261
    float _S51 = lab_0.y;

#line 261
    float _S52 = lab_0.z;

#line 261
    float l_1 = _S50 + 0.39633777737617493f * _S51 + 0.21580375730991364f * _S52;
    float m_1 = _S50 - 0.10556134581565857f * _S51 - 0.06385417282581329f * _S52;
    float s_1 = _S50 - 0.08948417752981186f * _S51 - 1.29148554801940918f * _S52;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(float3(4.07674169540405273f * l_2 - 3.30771160125732422f * m_2 + 0.23096993565559387f * s_2, -1.26843798160552979f * l_2 + 2.60975742340087891f * m_2 - 0.34131938219070435f * s_2, -0.0041960864327848f * l_2 - 0.70341861248016357f * m_2 + 1.70761466026306152f * s_2), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}


#line 37 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage1_universal.slang"
struct ScafOut_0
{
    float height_0;
    float3 alb_lin_0;
    float rough_0;
    float cav_hint_0;
    float wet_hint_0;
    float groove_mask_0;
    float frac_mask_0;
};


#line 47
ScafOut_0 eval_universal_stage1_0(float2 uv_3, float fullSz_1, uint seedOff_0, uint unb_0)
{

#line 47
    float h_acc_0;

#line 47
    float rough_acc_0;
    uint seed_7 = uint(max(p_f32_0(2U), 1.0f)) + seedOff_0;
    float h_px_0 = 1.0f / fullSz_1;
    float aa_0 = 1.20000004768371582f * h_px_0;


    float3 n0_0 = t2_noise_grad_0(uv_3, p_lat_0(0U), seed_7 + 11U, unb_0);
    float3 n1_0 = t2_noise_grad_0(uv_3, p_lat_0(1U), seed_7 + 29U, unb_0);
    float3 n2_0 = t2_noise_grad_0(uv_3, p_lat_0(2U), seed_7 + 53U, unb_0);

    float _S53 = n0_0.x;

#line 57
    float _S54 = n1_0.x;

#line 57
    float _S55 = 0.11999999731779099f * n2_0.x;

#line 57
    float2 warp_off_0 = p_f32_0(10U) * 0.01499999966472387f * float2(0.60000002384185791f * _S53 + 0.2800000011920929f * _S54 + _S55, 0.60000002384185791f * _S54 - 0.2800000011920929f * _S53 + _S55);

    float2 w_uv_0 = uv_3 + warp_off_0;


    float3 lab_acc_0 = float3(p_f32_0(576U), p_f32_0(577U), p_f32_0(578U));
    float rough_acc_1 = clamp(p_f32_0(579U), 0.05000000074505806f, 0.98000001907348633f);
    float c_cos_0 = p_f32_0(656U);
    float c_sin_0 = p_f32_0(657U);

    float m3_0 = t2_pnoise_0(w_uv_0, p_lat_0(3U), seed_7 + 101U, unb_0);
    int4 _S56 = p_lat_0(4U);

#line 68
    uint _S57 = seed_7 + 137U;

#line 68
    float m4_0 = t2_pnoise_0(w_uv_0, _S56, _S57, unb_0);
    float m5_0 = t2_pnoise_0(w_uv_0, p_lat_0(5U), seed_7 + 173U, unb_0);
    float z_mac_0 = 0.5f * m3_0 + 0.31999999284744263f * m4_0 + 0.18000000715255737f * m5_0;
    float rid1_0 = 1.0f - abs(m4_0);

#line 76
    float h_acc_1 = p_f32_0(572U) * z_mac_0 + p_f32_0(573U) * (0.60000002384185791f * (rid1_0 * rid1_0 - 0.44999998807907104f) + 0.40000000596046448f * (1.0f - abs(m5_0) - 0.5f)) + p_f32_0(574U) * tanh(2.20000004768371582f * z_mac_0);


    float strata_amp_0 = p_f32_0(575U);

#line 79
    float h_acc_2;
    if((abs(strata_amp_0)) > 0.00000999999974738f)
    {

#line 81
        float _S58 = max(round(p_f32_0(583U)), 1.0f);
        float sdip_0 = round(p_f32_0(585U));

        float2 uvi_0 = floor(uv_3);
        float2 uvf_0 = uv_3 - uvi_0;
        float bint_0 = _S58 * uvi_0.y + sdip_0 * uvi_0.x;

#line 86
        h_acc_2 = h_acc_1 + strata_amp_0 * tanh(max(p_f32_0(584U), 0.5f) * sin(6.28318548202514648f * (_S58 * (uvf_0.y + warp_off_0.y) + sdip_0 * (uvf_0.x + warp_off_0.x) + (bint_0 - floor(bint_0)) + 0.30000001192092896f * m3_0)));

#line 80
    }
    else
    {

#line 80
        h_acc_2 = h_acc_1;

#line 80
    }

#line 91
    lab_acc_0[int(0)] = lab_acc_0[int(0)] + p_f32_0(580U) * z_mac_0;
    float _S59 = p_f32_0(581U) * z_mac_0;

#line 92
    lab_acc_0[int(1)] = lab_acc_0[int(1)] + _S59 * c_cos_0;
    lab_acc_0[int(2)] = lab_acc_0[int(2)] + _S59 * c_sin_0;
    float rough_acc_2 = rough_acc_1 + p_f32_0(582U) * z_mac_0;

#line 100
    float2 _S60 = float2(0.0f, 0.0f);

#line 106
    float cell_w_0 = clamp(p_f32_0(64U), 0.0f, 1.0f);

#line 106
    float cell_rot90_0;

#line 106
    float cav_hint_1;

#line 106
    float wet_hint_1;

#line 106
    float groove_mask_1;

#line 106
    float rough_acc_3;

#line 106
    float g_0;

#line 106
    float2 cell_uv_jump_0;

#line 106
    float2 u_h_0;

#line 106
    int oy_0;

#line 106
    int ox_0;
    if(cell_w_0 > 0.00009999999747379f)
    {

#line 108
        int _S61 = int(round(p_f32_0(65U)));

#line 108
        int _S62 = int(round(p_f32_0(66U)));
        int _S63 = int(round(p_f32_0(67U)));

#line 109
        int _S64 = int(round(p_f32_0(68U)));

#line 108
        int4 Mb_0 = int4(_S61, _S62, _S63, _S64);

#line 108
        int4 Mb_1;

        if((_S61 * _S64 - _S62 * _S63) == int(0))
        {

#line 110
            Mb_1 = int4(int(6), int(0), int(0), int(6));

#line 110
        }
        else
        {

#line 110
            Mb_1 = Mb_0;

#line 110
        }



        LatCoord_0 lcb_0 = eval_lat_coord_0(uv_3 + p_f32_0(86U) * 0.01499999966472387f * float2(_S53 + 0.44999998807907104f * _S54, _S54 - 0.44999998807907104f * _S53), Mb_1);



        float stag_frac_0 = round(p_f32_0(69U)) / max(round(p_f32_0(70U)), 1.0f);
        if((p_f32_0(71U)) > 0.5f)
        {

#line 119
            cell_rot90_0 = 1.0f;

#line 119
        }
        else
        {

#line 119
            cell_rot90_0 = 0.0f;

#line 119
        }
        float jit_0 = clamp(p_f32_0(72U), 0.0f, 0.92000001668930054f);
        float _S65 = clamp(p_f32_0(73U), 2.0f, 12.0f);
        float _S66 = clamp(p_f32_0(74U), 0.0f, 0.5f);
        float _S67 = clamp(p_f32_0(87U), 0.0f, 0.44999998807907104f);
        float aspect_0 = clamp(p_f32_0(105U), 0.25f, 4.0f);


        int _S68 = lcb_0.cell_0.y;

#line 127
        float row_shift_0 = frac(float(_S68) * stag_frac_0);
        float sx_f_0 = lcb_0.frac_0.x + row_shift_0;
        float _S69 = floor(sx_f_0);
        int _S70 = lcb_0.cell_0.x + int(_S69);

#line 130
        int2 c0_0 = int2(_S70, _S68);
        float2 _S71 = float2(sx_f_0 - _S69, lcb_0.frac_0.y);



        float4 _S72 = float4(0.5f, 0.5f, 0.5f, 0.5f);

#line 135
        cav_hint_1 = 1.0e+06f;

#line 135
        wet_hint_1 = 1.0e+06f;

#line 135
        cell_uv_jump_0 = _S60;

#line 135
        float4 best_h_0 = _S72;

#line 135
        int2 best_cell_0 = c0_0;

#line 135
        oy_0 = int(-1);



        for(;;)
        {

#line 139
            if(oy_0 <= int(1))
            {
            }
            else
            {

#line 139
                break;
            }

#line 140
            int row_y_0 = _S68 + oy_0;
            float _S73 = frac(float(row_y_0) * stag_frac_0);

#line 141
            groove_mask_1 = cav_hint_1;

#line 141
            rough_acc_3 = wet_hint_1;

#line 141
            u_h_0 = cell_uv_jump_0;

#line 141
            float4 best_h_1 = best_h_0;

#line 141
            int2 best_cell_1 = best_cell_0;

#line 141
            ox_0 = int(-1);
            for(;;)
            {

#line 142
                if(ox_0 <= int(1))
                {
                }
                else
                {

#line 142
                    break;
                }
                int2 cand_stag_0 = int2(_S70 + ox_0, row_y_0);
                float4 hc_0 = hash4_adj_t2_0(cand_stag_0, Mb_1, seed_7 + 211U, unb_0);


                float2 delta_0 = _S71 - float2(float(ox_0) + 0.5f + jit_0 * (hc_0.x - 0.5f) - (_S73 - row_shift_0), float(oy_0) + 0.5f + jit_0 * (hc_0.y - 0.5f));


                float ax_0 = abs(delta_0.x) + 9.99999997475242708e-07f;
                float ay_0 = abs(delta_0.y) + 9.99999997475242708e-07f;
                float _S74 = max(ax_0, ay_0);


                float dist_0 = _S74 * pow(1.0f + pow(min(ax_0, ay_0) / _S74, _S65), 1.0f / _S65) + _S66 * (ax_0 * ay_0) / max(_S74, 0.00009999999747379f) - _S67 * (hc_0.z - 0.5f) * 0.34999999403953552f;
                if(dist_0 < groove_mask_1)
                {

#line 133
                    float _S75 = groove_mask_1;

#line 133
                    groove_mask_1 = dist_0;

#line 133
                    rough_acc_3 = _S75;

#line 133
                    u_h_0 = delta_0;

#line 133
                    best_h_1 = hc_0;

#line 133
                    best_cell_1 = cand_stag_0;

#line 157
                }
                else
                {



                    if(dist_0 < rough_acc_3)
                    {

#line 163
                        g_0 = dist_0;

#line 163
                    }
                    else
                    {

#line 163
                        g_0 = rough_acc_3;

#line 163
                    }

#line 163
                    rough_acc_3 = g_0;

#line 157
                }

#line 142
                ox_0 = ox_0 + int(1);

#line 142
            }

#line 139
            int _S76 = oy_0 + int(1);

#line 139
            cav_hint_1 = groove_mask_1;

#line 139
            wet_hint_1 = rough_acc_3;

#line 139
            cell_uv_jump_0 = u_h_0;

#line 139
            best_h_0 = best_h_1;

#line 139
            best_cell_0 = best_cell_1;

#line 139
            oy_0 = _S76;

#line 139
        }

#line 171
        float _S77 = max(0.5f * (wet_hint_1 - cav_hint_1), 0.0f);
        float _S78 = max(0.5f - abs(cell_uv_jump_0.x), 0.0f);
        float _S79 = max(0.5f - abs(cell_uv_jump_0.y), 0.0f);

        bool _S80 = aspect_0 <= 1.0f;

#line 175
        if(_S80)
        {

#line 175
            groove_mask_1 = _S78;

#line 175
        }
        else
        {

#line 175
            groove_mask_1 = _S78 / aspect_0;

#line 175
        }
        if(_S80)
        {

#line 176
            rough_acc_3 = _S79 * aspect_0;

#line 176
        }
        else
        {

#line 176
            rough_acc_3 = _S79;

#line 176
        }

#line 182
        float _S81 = max(max(length(float2(float(Mb_1.x), float(Mb_1.z))), length(float2(float(Mb_1.y), float(Mb_1.w)))), 1.0f);



        float _S82 = lerp(_S77, min(_S77, min(groove_mask_1, rough_acc_3)), 1.0f - smoothstep(0.07999999821186066f, 0.31999999284744263f, jit_0)) - max(p_f32_0(75U) * (1.0f + p_f32_0(110U) * (0.60000002384185791f * m4_0 + 0.40000000596046448f * m5_0)), 1.5f * h_px_0 * _S81);

#line 186
        float gm_0 = 1.0f - aa_step_0(_S82, max(aa_0 * _S81, 0.0020000000949949f));
        float bev_t_0 = clamp(_S82 / max(p_f32_0(76U), 0.00009999999747379f), 0.0f, 1.0f);

#line 192
        float _S83 = 1.0f - gm_0;

        float h_cell_0 = p_f32_0(104U) - p_f32_0(77U) * gm_0 + p_f32_0(78U) * (pow(quintic_smooth_0(bev_t_0), max(p_f32_0(79U), 0.34999999403953552f)) + p_f32_0(109U) * sin(bev_t_0 * 3.14159274101257324f) * 0.15000000596046448f - 0.5f) * _S83 + p_f32_0(80U) * (best_h_0.z - 0.5f) * _S83 + p_f32_0(81U) * dot(cell_uv_jump_0, best_h_0.xy - 0.5f) * _S83;


        float4 hb2_0 = hash4_adj_t2_0(best_cell_0, Mb_1, seed_7 + 577U, unb_0);

#line 203
        float p1_0 = clamp(p_f32_0(111U), 0.05000000074505806f, 0.94999998807907104f);
        float p2_0 = clamp(p_f32_0(112U), p1_0 + 0.01999999955296516f, 0.99000000953674316f);
        float _S84 = best_h_0.w;

#line 205
        float w1_0 = smoothstep(p1_0 - 0.07999999821186066f, p1_0 + 0.07999999821186066f, _S84);
        float w2_0 = smoothstep(p2_0 - 0.07999999821186066f, p2_0 + 0.07999999821186066f, _S84);

#line 215
        float mixed_rgh_0 = lerp(clamp(lerp(lerp(p_f32_0(95U), p_f32_0(99U), w1_0), p_f32_0(103U), w2_0) + p_f32_0(84U) * (hb2_0.y - 0.5f) * 2.0f, 0.03999999910593033f, 0.98000001907348633f), clamp(p_f32_0(91U), 0.03999999910593033f, 0.98000001907348633f), gm_0);


        float h_acc_3 = h_acc_2 + cell_w_0 * h_cell_0;
        lab_acc_0 = lerp(lab_acc_0, linear_to_oklab_0(lerp(clamp(lerp(lerp(float3(p_f32_0(92U), p_f32_0(93U), p_f32_0(94U)), float3(p_f32_0(96U), p_f32_0(97U), p_f32_0(98U)), (float3)w1_0), float3(p_f32_0(100U), p_f32_0(101U), p_f32_0(102U)), (float3)w2_0) * (1.0f + p_f32_0(83U) * (hb2_0.x - 0.5f) * 2.0f), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f)), float3(p_f32_0(88U), p_f32_0(89U), p_f32_0(90U)), (float3)gm_0)), (float3)cell_w_0);
        float _S85 = lerp(rough_acc_2, mixed_rgh_0, cell_w_0);
        float groove_mask_2 = gm_0 * cell_w_0;
        float _S86 = max(0.0f, groove_mask_2 * clamp(p_f32_0(106U), 0.0f, 1.0f));
        float _S87 = max(0.0f, groove_mask_2 * clamp(p_f32_0(107U), 0.0f, 1.0f));



        float _S88 = cell_rot90_0 * float((best_cell_0.x + best_cell_0.y) & int(1));

#line 227
        cell_uv_jump_0 = (hb2_0.zw - 0.5f) * p_f32_0(82U) * _S83;

#line 227
        cell_rot90_0 = _S88;

#line 227
        cav_hint_1 = _S86;

#line 227
        wet_hint_1 = _S87;

#line 227
        groove_mask_1 = groove_mask_2;

#line 227
        h_acc_2 = h_acc_3;

#line 227
        rough_acc_3 = _S85;

#line 107
    }
    else
    {

#line 107
        cell_uv_jump_0 = _S60;

#line 107
        cell_rot90_0 = 0.0f;

#line 107
        cav_hint_1 = 0.0f;

#line 107
        wet_hint_1 = 0.0f;

#line 107
        groove_mask_1 = 0.0f;

#line 107
        rough_acc_3 = rough_acc_2;

#line 107
    }

#line 233
    float2 u_h_1 = w_uv_0 + cell_uv_jump_0;
    if(cell_rot90_0 > 0.5f)
    {

#line 234
        u_h_0 = float2(- u_h_1.y, u_h_1.x);

#line 234
    }
    else
    {

#line 234
        u_h_0 = u_h_1;

#line 234
    }


    float2 uh_i_0 = floor(u_h_0);
    float2 _S89 = u_h_0 - uh_i_0;

#line 238
    uint k_3 = 0U;

    for(;;)
    {

#line 240
        if(k_3 < 16U)
        {
        }
        else
        {

#line 240
            break;
        }

#line 241
        uint b_2 = 128U + k_3 * 8U;
        float mx_0 = round(p_f32_0(b_2));
        float my_0 = round(p_f32_0(b_2 + 1U));
        float ah_0 = p_f32_0(b_2 + 4U);
        float al_0 = p_f32_0(b_2 + 5U);
        float ac_0 = p_f32_0(b_2 + 6U);
        float ar_0 = p_f32_0(b_2 + 7U);
        if((abs(ah_0) + abs(al_0) + abs(ac_0) + abs(ar_0)) < 9.99999997475242708e-07f)
        {

#line 248
            k_3 = k_3 + 1U;

#line 240
            continue;
        }

#line 250
        float nw_0 = nyq_w_0(length(float2(mx_0, my_0)), fullSz_1);
        if(nw_0 <= 0.00000999999974738f)
        {

#line 251
            k_3 = k_3 + 1U;

#line 240
            continue;
        }

#line 253
        float kap_0 = p_f32_0(b_2 + 3U);
        float cyc_i_0 = mx_0 * uh_i_0.x + my_0 * uh_i_0.y;
        float th_0 = 6.28318548202514648f * (mx_0 * _S89.x + my_0 * _S89.y + (cyc_i_0 - floor(cyc_i_0))) + p_f32_0(b_2 + 2U);
        float _S90 = abs(kap_0);

#line 256
        if(_S90 > 0.07999999821186066f)
        {

#line 256
            g_0 = tanh(kap_0 * cos(th_0)) / tanh(_S90);

#line 256
        }
        else
        {

#line 256
            g_0 = cos(th_0);

#line 256
        }
        float gn_0 = g_0 * nw_0;
        float h_acc_4 = h_acc_2 + ah_0 * gn_0;
        lab_acc_0[int(0)] = lab_acc_0[int(0)] + al_0 * gn_0;
        float _S91 = ac_0 * gn_0;

#line 260
        lab_acc_0[int(1)] = lab_acc_0[int(1)] + _S91 * c_cos_0;
        lab_acc_0[int(2)] = lab_acc_0[int(2)] + _S91 * c_sin_0;
        float rough_acc_4 = rough_acc_3 + ar_0 * gn_0;

#line 262
        h_acc_2 = h_acc_4;

#line 262
        rough_acc_3 = rough_acc_4;

#line 240
        k_3 = k_3 + 1U;

#line 240
    }

#line 266
    uint _S92 = min(uint(round(max(p_f32_0(2146U), 0.0f))), 48U);

#line 266
    bool _S93;
    if(((u_tile_0.flags_0.w) & 1U) != 0U)
    {

#line 267
        _S93 = _S92 > 0U;

#line 267
    }
    else
    {

#line 267
        _S93 = false;

#line 267
    }

#line 267
    if(_S93)
    {

#line 267
        k_3 = 0U;
        for(;;)
        {

#line 268
            if(k_3 < _S92)
            {
            }
            else
            {

#line 268
                break;
            }

#line 269
            uint b_3 = k_3 * 8U;
            float mx_1 = round(u_ultra_0.Load(b_3));
            float my_1 = round(u_ultra_0.Load(b_3 + 1U));
            float ah_1 = u_ultra_0.Load(b_3 + 4U);
            float al_1 = u_ultra_0.Load(b_3 + 5U);
            float ac_1 = u_ultra_0.Load(b_3 + 6U);
            float ar_1 = u_ultra_0.Load(b_3 + 7U);
            if((abs(ah_1) + abs(al_1) + abs(ac_1) + abs(ar_1)) < 9.99999997475242708e-07f)
            {

#line 276
                k_3 = k_3 + 1U;

#line 268
                continue;
            }

#line 277
            float nw_1 = nyq_w_0(length(float2(mx_1, my_1)), fullSz_1);
            if(nw_1 <= 0.00000999999974738f)
            {

#line 278
                k_3 = k_3 + 1U;

#line 268
                continue;
            }

#line 280
            float kap_1 = u_ultra_0.Load(b_3 + 3U);
            float cyc_i_1 = mx_1 * uh_i_0.x + my_1 * uh_i_0.y;
            float th_1 = 6.28318548202514648f * (mx_1 * _S89.x + my_1 * _S89.y + (cyc_i_1 - floor(cyc_i_1))) + u_ultra_0.Load(b_3 + 2U);
            float _S94 = abs(kap_1);

#line 283
            if(_S94 > 0.07999999821186066f)
            {

#line 283
                g_0 = tanh(kap_1 * cos(th_1)) / tanh(_S94);

#line 283
            }
            else
            {

#line 283
                g_0 = cos(th_1);

#line 283
            }
            float gn_1 = g_0 * nw_1;
            float h_acc_5 = h_acc_2 + ah_1 * gn_1;
            lab_acc_0[int(0)] = lab_acc_0[int(0)] + al_1 * gn_1;
            float _S95 = ac_1 * gn_1;

#line 287
            lab_acc_0[int(1)] = lab_acc_0[int(1)] + _S95 * c_cos_0;
            lab_acc_0[int(2)] = lab_acc_0[int(2)] + _S95 * c_sin_0;
            float rough_acc_5 = rough_acc_3 + ar_1 * gn_1;

#line 289
            h_acc_2 = h_acc_5;

#line 289
            rough_acc_3 = rough_acc_5;

#line 268
            k_3 = k_3 + 1U;

#line 268
        }

#line 267
    }

#line 297
    uint _S96 = min(uint(round(max(p_f32_0(2147U), 0.0f))), 72U);
    if(((u_tile_0.flags_0.w) & 2U) != 0U)
    {

#line 298
        k_3 = _S96 / 4U;

#line 298
    }
    else
    {

#line 298
        k_3 = 0U;

#line 298
    }

#line 298
    uint s_3 = 0U;


    for(;;)
    {

#line 301
        if(s_3 < 4U)
        {
        }
        else
        {

#line 301
            break;
        }

#line 302
        uint protoBaseCore_0 = 256U + s_3 * 6U * 12U;



        if((p_f32_0(protoBaseCore_0) + p_f32_0(protoBaseCore_0 + 12U) + p_f32_0(protoBaseCore_0 + 24U) + p_f32_0(protoBaseCore_0 + 36U) + p_f32_0(protoBaseCore_0 + 48U) + p_f32_0(protoBaseCore_0 + 60U)) < 0.00009999999747379f)
        {

#line 306
            _S93 = k_3 == 0U;

#line 306
        }
        else
        {

#line 306
            _S93 = false;

#line 306
        }

#line 306
        if(_S93)
        {

#line 306
            s_3 = s_3 + 1U;

#line 301
            continue;
        }

#line 308
        int4 Ma_0 = p_lat_0(8U + s_3);

        float nw_a_0 = nyq_w_0(max(length(float2(float(Ma_0.x), float(Ma_0.z))), 1.0f) * 1.5f, fullSz_1);
        if(nw_a_0 <= 0.00009999999747379f)
        {

#line 311
            s_3 = s_3 + 1U;

#line 301
            continue;
        }

#line 313
        LatCoord_0 _S97 = eval_lat_coord_0(w_uv_0, Ma_0);
        uint _S98 = 6U + k_3;

#line 314
        g_0 = cav_hint_1;

#line 314
        oy_0 = int(-1);

#line 314
        h_acc_0 = h_acc_2;

#line 314
        rough_acc_0 = rough_acc_3;

        for(;;)
        {

#line 316
            if(oy_0 <= int(1))
            {
            }
            else
            {

#line 316
                break;
            }

#line 316
            float cav_hint_2 = g_0;

#line 316
            ox_0 = int(-1);

#line 316
            float h_acc_6 = h_acc_0;

#line 316
            float rough_acc_6 = rough_acc_0;
            for(;;)
            {

#line 317
                if(ox_0 <= int(1))
                {
                }
                else
                {

#line 317
                    break;
                }

#line 318
                int2 cell_2 = _S97.cell_0 + int2(ox_0, oy_0);
                float4 ha_0 = hash4_adj_t2_0(cell_2, Ma_0, seed_7 + 701U + s_3 * 197U, unb_0);
                uint _S99 = min(uint(floor(ha_0.w * float(_S98))), _S98 - 1U);

#line 320
                float dens_0;

#line 320
                float angMu_0;

#line 320
                float angSpr_0;

#line 320
                float invL_0;

#line 320
                float bend_0;

#line 320
                float invW_0;

#line 320
                float sharpK_0;

#line 320
                float dH_step_0;

#line 320
                float dH_sym_0;

#line 320
                float dL_0;

#line 320
                float dC_0;

#line 320
                float dR_0;


                if(_S99 < 6U)
                {

#line 324
                    uint pb_0 = protoBaseCore_0 + _S99 * 12U;

                    float _S100 = p_f32_0(pb_0 + 1U);
                    float _S101 = p_f32_0(pb_0 + 2U);
                    float _S102 = p_f32_0(pb_0 + 3U);
                    float _S103 = p_f32_0(pb_0 + 4U);
                    float _S104 = p_f32_0(pb_0 + 5U);
                    float _S105 = p_f32_0(pb_0 + 6U);
                    float _S106 = p_f32_0(pb_0 + 7U);
                    float _S107 = p_f32_0(pb_0 + 8U);
                    float _S108 = p_f32_0(pb_0 + 9U);
                    float _S109 = p_f32_0(pb_0 + 10U);
                    float _S110 = p_f32_0(pb_0 + 11U);

#line 336
                    dens_0 = p_f32_0(pb_0);

#line 336
                    angMu_0 = _S104;

#line 336
                    angSpr_0 = _S105;

#line 336
                    invL_0 = _S101;

#line 336
                    bend_0 = _S102;

#line 336
                    invW_0 = _S100;

#line 336
                    sharpK_0 = _S103;

#line 336
                    dH_step_0 = _S107;

#line 336
                    dH_sym_0 = _S106;

#line 336
                    dL_0 = _S108;

#line 336
                    dC_0 = _S109;

#line 336
                    dR_0 = _S110;

#line 323
                }
                else
                {

#line 339
                    uint pb_1 = 384U + (s_3 * k_3 + (_S99 - 6U)) * 12U;

                    float _S111 = u_ultra_0.Load(pb_1 + 1U);
                    float _S112 = u_ultra_0.Load(pb_1 + 2U);
                    float _S113 = u_ultra_0.Load(pb_1 + 3U);
                    float _S114 = u_ultra_0.Load(pb_1 + 4U);
                    float _S115 = u_ultra_0.Load(pb_1 + 5U);
                    float _S116 = u_ultra_0.Load(pb_1 + 6U);
                    float _S117 = u_ultra_0.Load(pb_1 + 7U);
                    float _S118 = u_ultra_0.Load(pb_1 + 8U);
                    float _S119 = u_ultra_0.Load(pb_1 + 9U);
                    float _S120 = u_ultra_0.Load(pb_1 + 10U);
                    float _S121 = u_ultra_0.Load(pb_1 + 11U);

#line 351
                    dens_0 = u_ultra_0.Load(pb_1);

#line 351
                    angMu_0 = _S115;

#line 351
                    angSpr_0 = _S116;

#line 351
                    invL_0 = _S112;

#line 351
                    bend_0 = _S113;

#line 351
                    invW_0 = _S111;

#line 351
                    sharpK_0 = _S114;

#line 351
                    dH_step_0 = _S118;

#line 351
                    dH_sym_0 = _S117;

#line 351
                    dL_0 = _S119;

#line 351
                    dC_0 = _S120;

#line 351
                    dR_0 = _S121;

#line 323
                }

#line 354
                if((ha_0.z) > (clamp(dens_0, 0.0f, 1.0f)))
                {

#line 354
                    ox_0 = ox_0 + int(1);

#line 317
                    continue;
                }

#line 355
                float4 hb_0 = hash4_adj_t2_0(cell_2, Ma_0, seed_7 + 919U + s_3 * 223U, unb_0);
                float _S122 = float(ox_0) + 0.15000000596046448f + 0.69999998807907104f * ha_0.x - _S97.frac_0.x;
                float _S123 = float(oy_0) + 0.15000000596046448f + 0.69999998807907104f * ha_0.y - _S97.frac_0.y;
                float ang_1 = angMu_0 + (hb_0.x - 0.5f) * angSpr_0;
                float ca_0 = cos(ang_1);
                float sa_0 = sin(ang_1);
                float scaleJit_0 = 0.80000001192092896f + 0.40000000596046448f * hb_0.y;
                float v_2 = (ca_0 * _S123 - sa_0 * _S122) * (invL_0 / scaleJit_0);
                float _S124 = v_2 * v_2;

#line 363
                float u_0 = (ca_0 * _S122 + sa_0 * _S123 - bend_0 * min(_S124, 4.0f)) * (invW_0 / scaleJit_0);
                float r2_0 = u_0 * u_0 + _S124;
                float e_0 = sharpK_0 * (r2_0 - 1.0f);

#line 365
                bool _S125;
                if(r2_0 > 4.0f)
                {

#line 366
                    _S125 = e_0 > 12.0f;

#line 366
                }
                else
                {

#line 366
                    _S125 = false;

#line 366
                }

#line 366
                if(_S125)
                {

#line 366
                    ox_0 = ox_0 + int(1);

#line 317
                    continue;
                }

#line 368
                float m_3 = 1.0f / (1.0f + exp(min(e_0, 40.0f))) * nw_a_0;
                float _S126 = max(0.0f, 1.0f - r2_0 * 0.25f);
                float f4_0 = _S126 * _S126 * _S126 * _S126;
                float _S127 = dH_step_0 * tanh(min(sharpK_0 * abs(u_0), 16.0f));

#line 371
                if(u_0 >= 0.0f)
                {

#line 371
                    cell_rot90_0 = 1.0f;

#line 371
                }
                else
                {

#line 371
                    cell_rot90_0 = -1.0f;

#line 371
                }
                float h_acc_7 = h_acc_6 + (m_3 * dH_sym_0 + _S127 * cell_rot90_0 * f4_0 * nw_a_0);
                lab_acc_0[int(0)] = lab_acc_0[int(0)] + m_3 * dL_0;
                float _S128 = m_3 * dC_0;

#line 374
                lab_acc_0[int(1)] = lab_acc_0[int(1)] + _S128 * c_cos_0;
                lab_acc_0[int(2)] = lab_acc_0[int(2)] + _S128 * c_sin_0;
                float rough_acc_7 = rough_acc_6 + m_3 * dR_0;

#line 376
                float cav_hint_3;
                if(dH_sym_0 < -0.0020000000949949f)
                {

#line 377
                    cav_hint_3 = max(cav_hint_2, m_3 * clamp(- dH_sym_0 * 12.0f, 0.0f, 0.55000001192092896f));

#line 377
                }
                else
                {

#line 377
                    cav_hint_3 = cav_hint_2;

#line 377
                }

#line 377
                cav_hint_2 = cav_hint_3;

#line 377
                h_acc_6 = h_acc_7;

#line 377
                rough_acc_6 = rough_acc_7;

#line 317
                ox_0 = ox_0 + int(1);

#line 317
            }

#line 316
            int _S129 = oy_0 + int(1);

#line 316
            g_0 = cav_hint_2;

#line 316
            oy_0 = _S129;

#line 316
            h_acc_0 = h_acc_6;

#line 316
            rough_acc_0 = rough_acc_6;

#line 316
        }

#line 316
        cav_hint_1 = g_0;

#line 316
        h_acc_2 = h_acc_0;

#line 316
        rough_acc_3 = rough_acc_0;

#line 301
        s_3 = s_3 + 1U;

#line 301
    }

#line 385
    float frac_w_0 = clamp(p_f32_0(544U), 0.0f, 1.0f);
    if(frac_w_0 > 0.00009999999747379f)
    {

#line 387
        if((p_f32_0(545U)) >= 0.0f)
        {

#line 387
            g_0 = 1.0f;

#line 387
        }
        else
        {

#line 387
            g_0 = -1.0f;

#line 387
        }
        float _S130 = max(round(p_f32_0(546U)), 1.0f);
        float _S131 = max(p_f32_0(547U), 1.0f);
        float _S132 = max(p_f32_0(548U), 1.0f);
        float _S133 = max(p_f32_0(549U), 1.5f * h_px_0);
        float _S134 = max(p_f32_0(550U), aa_0);
        float _S135 = max(p_f32_0(551U), h_px_0);
        float d1_dep_0 = p_f32_0(552U);
        float d2_dep_0 = p_f32_0(553U);
        float d3_dep_0 = p_f32_0(554U);
        float _S136 = max(p_f32_0(555U), 0.00009999999747379f);
        float _S137 = max(p_f32_0(556U), 0.00009999999747379f);
        float beta_sig_0 = clamp(p_f32_0(557U), 0.80000001192092896f, 1.0f);
        float tau_min_0 = clamp(p_f32_0(558U), 0.11999999731779099f, 0.5f);
        float fw_amp_0 = p_f32_0(560U);

        float2 uvi_1 = floor(uv_3);
        float2 uvf_1 = uv_3 - uvi_1;
        float warp1_0 = fw_amp_0 * (0.05499999970197678f * _S53 + 0.01799999922513962f * _S54);
        float2 dwarp1_0 = fw_amp_0 * (0.05499999970197678f * n0_0.yz + 0.01799999922513962f * n1_0.yz);


        float ang1_0 = p_f32_0(559U) * 0.01745329238474369f;
        float _S138 = round(_S130 * cos(ang1_0));

#line 410
        float _S139 = round(_S130 * sin(ang1_0));

#line 410
        float2 k1_1 = float2(_S138, _S139);

#line 410
        float2 k1_2;
        if((abs(_S138) + abs(_S139)) < 1.0f)
        {

#line 411
            k1_2 = float2(_S130, 0.0f);

#line 411
        }
        else
        {

#line 411
            k1_2 = k1_1;

#line 411
        }
        float _S140 = max(length(k1_2), 1.0f);
        float k1_int_0 = dot(k1_2, uvi_1);
        float _S141 = floor(k1_int_0);

#line 414
        float phi1_f_0 = dot(k1_2, uvf_1) + (k1_int_0 - _S141) + _S140 * warp1_0;
        float2 g1_raw_0 = k1_2 + _S140 * dwarp1_0;
        float _S142 = max(length(g1_raw_0), 0.25f);
        int g1_mod_0 = gcd_i32_0(int(k1_2.x), int(k1_2.y));
        float _S143 = floor(phi1_f_0);

#line 418
        int b1_i_0 = pmod_i32_0(int(_S141) + int(_S143), max(g1_mod_0, int(1)));
        float fr1_0 = phi1_f_0 - _S143;
        if(fr1_0 >= 0.5f)
        {

#line 420
            h_acc_0 = 1.0f;

#line 420
        }
        else
        {

#line 420
            h_acc_0 = -1.0f;

#line 420
        }
        float _S144 = fr1_0 - 0.5f;

#line 421
        float u1_1 = abs(_S144) / _S142;

        float2 g1_hat_0 = safe_norm2_0(g1_raw_0 * h_acc_0, float2(1.0f, 0.0f));
        float2 t1_hat_0 = float2(- g1_hat_0.y, g1_hat_0.x);


        float4 hb1_0 = hash4_u32_0(uint(b1_i_0), 17U, seed_7 + 311U);
        float ang2_0 = hb1_0.x * 3.14159274101257324f;
        float _S145 = round(_S131 * cos(ang2_0));

#line 429
        float _S146 = round(_S131 * sin(ang2_0));

#line 429
        float2 k2_0 = float2(_S145, _S146);

#line 429
        float2 k2_1;
        if((abs(_S145) + abs(_S146)) < 1.0f)
        {

#line 430
            k2_1 = float2(0.0f, max(round(_S131), 1.0f));

#line 430
        }
        else
        {

#line 430
            k2_1 = k2_0;

#line 430
        }
        float _S147 = max(length(k2_1), 1.0f);
        float3 m4g_0 = t2_noise_grad_0(w_uv_0, _S56, _S57, unb_0);
        float2 grad2_inf_0 = k2_1 / _S147 + 0.02500000037252903f * m4g_0.yz;
        float _S148 = - u1_1;

        float _S149 = beta_sig_0 * dot(grad2_inf_0, g1_hat_0);

#line 436
        float2 grad2_0 = grad2_inf_0 - _S149 * exp(_S148 / _S136) * g1_hat_0;

        float _S150 = max(tau_min_0, 0.15000000596046448f);

#line 438
        float sh2_0 = lerp(quintic_smooth_0((abs(dot(grad2_inf_0, t1_hat_0)) - 0.11999999731779099f) / _S150), 1.0f, 1.0f - exp(_S148 / _S136));
        float k2_int_0 = dot(k2_1, uvi_1);
        float _S151 = floor(k2_int_0);

#line 440
        float p2_f_0 = dot(k2_1, uvf_1) + (k2_int_0 - _S151) + _S147 * (hb1_0.y + 0.02500000037252903f * m4g_0.x - _S149 * (_S136 * (1.0f - exp(_S148 / _S136))));
        int g2_mod_0 = gcd_i32_0(int(k2_1.x), int(k2_1.y));
        float _S152 = floor(p2_f_0);

#line 442
        int _S153 = pmod_i32_0(int(_S151) + int(_S152), max(g2_mod_0, int(1)));

#line 442
        int b2_i_0 = _S153 ^ (b1_i_0 * int(73856093));
        float fr2_0 = p2_f_0 - _S152;
        if(fr2_0 >= 0.5f)
        {

#line 444
            rough_acc_0 = 1.0f;

#line 444
        }
        else
        {

#line 444
            rough_acc_0 = -1.0f;

#line 444
        }
        float _S154 = fr2_0 - 0.5f;

#line 445
        float u2_1 = abs(_S154) / max(_S147 * length(grad2_0), 0.25f);



        float u12_0 = harmonic_wall_dist_0(u1_1, u2_1);
        float2 g12_hat_0 = safe_norm2_0(u2_1 * (u2_1 * u2_1 + 9.99999993922529029e-09f) * g1_hat_0 + u1_1 * (u1_1 * u1_1 + 9.99999993922529029e-09f) * safe_norm2_0(grad2_0 * rough_acc_0, t1_hat_0), g1_hat_0);
        float2 t12_hat_0 = float2(- g12_hat_0.y, g12_hat_0.x);


        float3 dend3_0 = t2_noise_grad_0(uv_3, p_lat_0(6U), seed_7 + 409U, unb_0);
        float4 hb2_1 = hash4_u32_0(uint(b2_i_0 & int(65535)), uint((b2_i_0 >> int(16)) & int(65535)), seed_7 + 617U);
        float ang3_0 = hb2_1.x * 3.14159274101257324f;
        float _S155 = round(_S132 * cos(ang3_0));

#line 457
        float _S156 = round(_S132 * sin(ang3_0));

#line 457
        float2 k3_0 = float2(_S155, _S156);

#line 457
        float2 k3_1;
        if((abs(_S155) + abs(_S156)) < 1.0f)
        {

#line 458
            k3_1 = float2(max(round(_S132), 1.0f), 0.0f);

#line 458
        }
        else
        {

#line 458
            k3_1 = k3_0;

#line 458
        }
        float _S157 = max(length(k3_1), 1.0f);
        float da3_0 = p_f32_0(570U);
        float2 grad3_inf_0 = k3_1 / _S157 + da3_0 * dend3_0.yz;
        float _S158 = - u12_0;

        float _S159 = beta_sig_0 * dot(grad3_inf_0, g12_hat_0);


        float k3_int_0 = dot(k3_1, uvi_1);
        float p3_f_0 = dot(k3_1, uvf_1) + (k3_int_0 - floor(k3_int_0)) + _S157 * (hb2_1.y + da3_0 * dend3_0.x - _S159 * (_S137 * (1.0f - exp(_S158 / _S137))));


        float brk_th_0 = clamp(p_f32_0(569U), 0.0f, 1.0f);
        float brk_0 = smoothstep(brk_th_0 - 0.30000001192092896f, brk_th_0 + 0.30000001192092896f, 0.55000001192092896f + 0.55000001192092896f * m3_0 + 0.44999998807907104f * m4_0);
        float clip1_0 = aa_step_0(u1_1 - 0.5f * _S133, aa_0);
        float _S160 = aa_step_0(u2_1 - 0.5f * _S134, aa_0);
        float c1_0 = (1.0f - clip1_0) * brk_0;
        float c2_0 = (1.0f - _S160) * clip1_0 * sh2_0 * brk_0;
        float c3_0 = (1.0f - aa_step_0(abs(p3_f_0 - floor(p3_f_0) - 0.5f) / max(_S157 * length(grad3_inf_0 - _S159 * exp(_S158 / _S137) * g12_hat_0), 0.25f) - 0.5f * _S135, aa_0)) * (clip1_0 * _S160) * lerp(quintic_smooth_0((abs(dot(grad3_inf_0, t12_hat_0)) - 0.11999999731779099f) / _S150), 1.0f, 1.0f - exp(_S158 / _S137)) * brk_0;

        float _S161 = max(p_f32_0(561U), 2.5f * h_px_0);

#line 485
        float f_tot_0 = clamp(c1_0 + 0.85000002384185791f * c2_0 + 0.69999998807907104f * c3_0, 0.0f, 1.0f) * frac_w_0;

        float in_blend_0 = clamp(p_f32_0(568U), 0.0f, 1.0f) * f_tot_0;

        float h_acc_8 = h_acc_2 + frac_w_0 * (g_0 * (d1_dep_0 * c1_0 + d2_dep_0 * c2_0 + d3_dep_0 * c3_0 + 0.2199999988079071f * d1_dep_0 * ((1.0f - quintic_smooth_0(u1_1 / _S161)) * 0.34999999403953552f * brk_0 + (1.0f - quintic_smooth_0(u2_1 / _S161)) * 0.2199999988079071f * clip1_0 * brk_0)) + p_f32_0(562U) * (hb2_1.z - 0.5f) * clip1_0 + p_f32_0(563U) * ((hb2_1.w - 0.5f) * _S144 + (hb1_0.z - 0.5f) * _S154));
        lab_acc_0 = lerp(lab_acc_0, linear_to_oklab_0(float3(p_f32_0(564U), p_f32_0(565U), p_f32_0(566U))), (float3)in_blend_0);
        float _S162 = lerp(rough_acc_3, clamp(p_f32_0(567U), 0.03999999910593033f, 0.98000001907348633f), in_blend_0);

        if(g_0 < 0.0f)
        {
            float _S163 = max(wet_hint_1, f_tot_0 * 0.55000001192092896f);

#line 495
            cav_hint_1 = max(cav_hint_1, f_tot_0 * clamp(p_f32_0(571U), 0.0f, 1.0f));

#line 495
            wet_hint_1 = _S163;

#line 493
        }

#line 493
        g_0 = f_tot_0;

#line 493
        h_acc_2 = h_acc_8;

#line 493
        rough_acc_3 = _S162;

#line 386
    }
    else
    {

#line 386
        g_0 = 0.0f;

#line 386
    }

#line 499
    ScafOut_0 outS_0;
    outS_0.height_0 = h_acc_2;
    outS_0.alb_lin_0 = oklab_to_linear_0(float3(clamp(lab_acc_0.x, 0.00999999977648258f, 0.99000000953674316f), clamp(lab_acc_0.y, -0.37999999523162842f, 0.37999999523162842f), clamp(lab_acc_0.z, -0.37999999523162842f, 0.37999999523162842f)));


    outS_0.rough_0 = clamp(rough_acc_3, 0.04500000178813934f, 0.98000001907348633f);
    outS_0.cav_hint_0 = clamp(cav_hint_1, 0.0f, 1.0f);
    outS_0.wet_hint_0 = clamp(wet_hint_1, 0.0f, 1.0f);
    outS_0.groove_mask_0 = clamp(groove_mask_1, 0.0f, 1.0f);
    outS_0.frac_mask_0 = clamp(g_0, 0.0f, 1.0f);
    return outS_0;
}


#line 544
[numthreads(64, 1, 1)]
void cs_diag_grad_wrap(uint3 gid_0 : SV_DispatchThreadID)
{

#line 545
    if((gid_0.x) >= 1024U)
    {

#line 545
        return;
    }

    float u_1 = (float((gid_0.x % 32U * 127U + 19U) & 4095U) + 0.5f) / 4096.0f;
    float v_3 = (float((gid_0.x / 32U * 127U + 37U) & 4095U) + 0.5f) / 4096.0f;
    float2 uv_4 = float2(u_1, v_3);
    float fullSz_2 = float(max(u_tile_0.origin_0.w, int(1024)));
    uint seed_8 = uint(max(p_f32_0(2U), 1.0f));

    ScafOut_0 s0_0 = eval_universal_stage1_0(uv_4, fullSz_2, 0U, 0U);
    float _S164 = u_1 + 1.0f;

#line 555
    float2 _S165 = float2(_S164, v_3);

#line 555
    ScafOut_0 sU_0 = eval_universal_stage1_0(_S165, fullSz_2, 0U, 0U);
    float _S166 = v_3 + 1.0f;

#line 556
    float2 _S167 = float2(u_1, _S166);

#line 556
    ScafOut_0 sV_0 = eval_universal_stage1_0(_S167, fullSz_2, 0U, 0U);
    ScafOut_0 sUV_0 = eval_universal_stage1_0(float2(_S164, _S166), fullSz_2, 0U, 0U);

    float _S168 = max(abs(sU_0.height_0 - s0_0.height_0), max(length(sU_0.alb_lin_0 - s0_0.alb_lin_0), abs(sU_0.rough_0 - s0_0.rough_0)));
    float _S169 = max(abs(sV_0.height_0 - s0_0.height_0), max(length(sV_0.alb_lin_0 - s0_0.alb_lin_0), abs(sV_0.rough_0 - s0_0.rough_0)));
    float _S170 = max(abs(sUV_0.height_0 - s0_0.height_0), max(length(sUV_0.alb_lin_0 - s0_0.alb_lin_0), abs(sUV_0.rough_0 - s0_0.rough_0)));

    uint latIdx_0 = gid_0.x % 12U;
    int4 M_6 = p_lat_0(latIdx_0);

    uint _S171 = seed_8 + 11U + latIdx_0 * 17U;

#line 566
    float3 a0_0 = t2_noise_grad_0(uv_4, M_6, _S171, 0U);
    float3 aU_0 = t2_noise_grad_0(_S165, M_6, _S171, 0U);
    float3 aV_0 = t2_noise_grad_0(_S167, M_6, _S171, 0U);


    float3 _S172 = t2_noise_grad_0(float2(0.00000999999974738f, v_3), M_6, _S171, 0U);

#line 571
    float edgeLo_0 = _S172.x;
    float3 _S173 = t2_noise_grad_0(float2(0.99998998641967773f, v_3), M_6, _S171, 0U);
    float edgeErr_0 = abs(_S173.x - edgeLo_0);

    float3 _S174 = t2_noise_grad_0(float2(u_1 + 0.00001999999949476f, v_3), M_6, _S171, 0U);

#line 575
    float hpx_0 = _S174.x;
    float3 _S175 = t2_noise_grad_0(float2(u_1 - 0.00001999999949476f, v_3), M_6, _S171, 0U);

#line 576
    float hmx_0 = _S175.x;
    float3 _S176 = t2_noise_grad_0(float2(u_1, v_3 + 0.00001999999949476f), M_6, _S171, 0U);

#line 577
    float hpy_0 = _S176.x;
    float3 _S177 = t2_noise_grad_0(float2(u_1, v_3 - 0.00001999999949476f), M_6, _S171, 0U);
    float2 gfd_0 = float2((hpx_0 - hmx_0) / 0.00003999999898952f, (hpy_0 - _S177.x) / 0.00003999999898952f);
    float2 _S178 = a0_0.yz;

#line 580
    float relGradErr_0 = length(_S178 - gfd_0) / max(0.00999999977648258f, max(length(_S178), length(gfd_0)));

    float _S179 = a0_0.x;

#line 582
    outH_0[gid_0.x * 8U] = max(_S168, abs(aU_0.x - _S179));
    outH_0[gid_0.x * 8U + 1U] = max(_S169, abs(aV_0.x - _S179));
    outH_0[gid_0.x * 8U + 2U] = _S170;
    outH_0[gid_0.x * 8U + 3U] = edgeErr_0;
    outH_0[gid_0.x * 8U + 4U] = relGradErr_0;
    outH_0[gid_0.x * 8U + 5U] = a0_0.y;
    outH_0[gid_0.x * 8U + 6U] = a0_0.z;
    outH_0[gid_0.x * 8U + 7U] = s0_0.height_0;
    return;
}

