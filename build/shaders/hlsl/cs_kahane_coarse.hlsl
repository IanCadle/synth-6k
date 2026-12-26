#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 8 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_cascade.slang"
struct CasCfg_0
{
    uint4 dims_0;
    int4 origin_0;
    float4 sigEta0_0;
    float4 sigEta1_0;
    float4 aScale0_0;
    float4 aScale1_0;
    float4 lam2_0_0;
    float4 lam2_1_0;
};

cbuffer u_cas_0 : register(b1)
{
    CasCfg_0 u_cas_0;
}
RWStructuredBuffer<float > childW_0 : register(u0);


#line 25
RWStructuredBuffer<float > uLogOut_0 : register(u1);


#line 9 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
struct PresetCore_0
{
    float4  data_0[int(544)];
};


#line 19 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_cascade.slang"
cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}

#line 21
StructuredBuffer<float > parentW_0 : register(t0);

StructuredBuffer<float > parentULog_0 : register(t2);


#line 22
StructuredBuffer<float > refOrScafW_0 : register(t1);




float p_f32_0(uint idx_0)
{

#line 28
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}


#line 38
float raw_4k_rms_0(uint ch_0, uint j_glob_0, uint l_0)
{

#line 38
    uint base_0;
    if(j_glob_0 <= 3U)
    {

#line 40
        if(ch_0 == 0U)
        {

#line 40
            base_0 = 672U;

#line 40
        }
        else
        {

#line 40
            if(ch_0 == 1U)
            {

#line 40
                base_0 = 720U;

#line 40
            }
            else
            {

#line 40
                if(ch_0 == 2U)
                {

#line 40
                    base_0 = 738U;

#line 40
                }
                else
                {

#line 40
                    base_0 = 756U;

#line 40
                }

#line 40
            }

#line 40
        }
        return max(p_f32_0(base_0 + (j_glob_0 - 1U) * 6U + l_0), 0.0f);
    }
    if(j_glob_0 <= 7U)
    {

#line 44
        return max(p_f32_0(1104U + ch_0 * 24U + (j_glob_0 - 4U) * 6U + l_0), 0.0f);
    }
    if(j_glob_0 == 8U)
    {

#line 47
        float _S1 = max(p_f32_0(1098U + ch_0), 0.0f);
        uint base7_0 = 1104U + ch_0 * 24U + 18U;

#line 48
        base_0 = 0U;

#line 48
        float sumSq_0 = 0.0f;

        for(;;)
        {

#line 50
            if(base_0 < 6U)
            {
            }
            else
            {

#line 50
                break;
            }

#line 51
            float _S2 = max(p_f32_0(base7_0 + base_0), 0.0f);
            float sumSq_1 = sumSq_0 + _S2 * _S2;

#line 50
            base_0 = base_0 + 1U;

#line 50
            sumSq_0 = sumSq_1;

#line 50
        }



        float _S3 = max(p_f32_0(base7_0 + l_0), 0.0f);

#line 54
        float w_dir_0;
        if(sumSq_0 > 1.00000001335143196e-10f)
        {

#line 55
            w_dir_0 = _S3 * sqrt(6.0f / max(sumSq_0, 9.999999960041972e-13f));

#line 55
        }
        else
        {

#line 55
            w_dir_0 = 1.0f;

#line 55
        }
        return _S1 * w_dir_0;
    }
    return 0.0f;
}


float coarse_rms_0(uint ch_1, uint j_glob_1, uint l_1, float h_sc_0)
{

#line 63
    float s_0 = raw_4k_rms_0(ch_1, j_glob_1, l_1) * 0.125f;

#line 63
    float _S4;
    if(ch_1 == 0U)
    {

#line 64
        _S4 = s_0 * h_sc_0;

#line 64
    }
    else
    {

#line 64
        _S4 = s_0;

#line 64
    }

#line 64
    return _S4;
}


#line 38 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
uint pcg_u32_0(uint v_in_0)
{
    uint h_0 = (v_in_0 ^ (v_in_0 >> 16U)) * 2146121005U;
    uint h_1 = (h_0 ^ (h_0 >> 15U)) * 2221713035U;
    return h_1 ^ (h_1 >> 16U);
}


#line 51
float4 hash4_u32_0(uint x_0, uint y_0, uint seed_0)
{

#line 52
    uint h0_0 = pcg_u32_0(((x_0 * 2654435761U) ^ (y_0 * 2246822519U)) ^ (seed_0 * 3266489917U));
    uint h1_0 = pcg_u32_0(h0_0 * 668265261U + 374761393U);
    uint h2_0 = pcg_u32_0(h1_0 * 2654435761U + 2246822507U);

    return float4(float(h0_0), float(h1_0), float(h2_0), float(pcg_u32_0(h2_0 * 3266489917U + 668265261U))) * 2.32830643653869629e-10f;
}


#line 279
float2 box_muller_0(float2 h_2)
{
    float r_0 = sqrt(-2.0f * log(max(h_2.x, 9.99999997475242708e-07f)));
    float th_0 = 6.28318548202514648f * h_2.y;
    return float2(r_0 * cos(th_0), r_0 * sin(th_0));
}


#line 32 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_cascade.slang"
float cas_a_scale_0(uint l_2)
{

#line 32
    float _S5;

#line 32
    if(l_2 < 4U)
    {

#line 32
        _S5 = u_cas_0.aScale0_0[l_2];

#line 32
    }
    else
    {

#line 32
        _S5 = u_cas_0.aScale1_0[l_2 - 4U];

#line 32
    }

#line 32
    return _S5;
}


#line 31
float cas_sig_eta_0(uint l_3)
{

#line 31
    float _S6;

#line 31
    if(l_3 < 4U)
    {

#line 31
        _S6 = u_cas_0.sigEta0_0[l_3];

#line 31
    }
    else
    {

#line 31
        _S6 = u_cas_0.sigEta1_0[l_3 - 4U];

#line 31
    }

#line 31
    return _S6;
}


#line 33
float cas_lam2_0(uint l_4)
{

#line 33
    float _S7;

#line 33
    if(l_4 < 4U)
    {

#line 33
        _S7 = u_cas_0.lam2_0_0[l_4];

#line 33
    }
    else
    {

#line 33
        _S7 = u_cas_0.lam2_1_0[l_4 - 4U];

#line 33
    }

#line 33
    return _S7;
}


#line 166 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float2 double_phase_0(float2 z_0)
{

#line 167
    float m2_0 = dot(z_0, z_0);

#line 167
    float2 _S8;
    if(m2_0 > 9.99999982451670044e-15f)
    {

#line 168
        float _S9 = z_0.x;

#line 168
        float _S10 = z_0.y;

#line 168
        _S8 = float2(_S9 * _S9 - _S10 * _S10, 2.0f * _S9 * _S10) / max(m2_0, 9.99999982451670044e-15f);

#line 168
    }
    else
    {

#line 168
        _S8 = float2(0.0f, 0.0f);

#line 168
    }

#line 168
    return _S8;
}

float2 safe_cunit_0(float2 v_0, float2 z_fb_0)
{

#line 172
    float m2_1 = dot(v_0, v_0);

#line 172
    float2 _S11;
    if(m2_1 > 9.999999960041972e-13f)
    {

#line 173
        _S11 = v_0 * rsqrt(max(m2_1, 9.999999960041972e-13f));

#line 173
    }
    else
    {

#line 173
        _S11 = z_fb_0;

#line 173
    }

#line 173
    return _S11;
}


#line 209 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_cascade.slang"
[numthreads(8, 8, 1)]
void cs_kahane_coarse(uint3 gid_0 : SV_DispatchThreadID)
{

#line 210
    uint W_0 = u_cas_0.dims_0.x;

#line 210
    bool _S12;
    if((gid_0.x) >= W_0)
    {

#line 211
        _S12 = true;

#line 211
    }
    else
    {

#line 211
        _S12 = (gid_0.y) >= W_0;

#line 211
    }

#line 211
    if(_S12)
    {

#line 211
        return;
    }

#line 212
    uint fullSz_0 = u_cas_0.dims_0.y;
    uint j_glob_2 = u_cas_0.dims_0.z;
    uint ch_2 = u_cas_0.dims_0.w;
    uint _S13 = gid_0.y * W_0 + gid_0.x;
    uint _S14 = W_0 * W_0;

#line 216
    uint l_5;


    if((2048U >> (j_glob_2 - 1U)) > (fullSz_0 >> 4U))
    {

#line 219
        l_5 = 0U;
        for(;;)
        {

#line 220
            if(l_5 < 6U)
            {
            }
            else
            {

#line 220
                break;
            }

#line 221
            uint baseC_0 = (l_5 >> 1U) * 4U * _S14;

            uint _S15 = (l_5 & 1U) * 2U;

#line 223
            childW_0[baseC_0 + _S15 * _S14 + _S13] = 0.0f;
            childW_0[baseC_0 + (_S15 + 1U) * _S14 + _S13] = 0.0f;
            uLogOut_0[l_5 * _S14 + _S13] = 0.0f;

#line 220
            l_5 = l_5 + 1U;

#line 220
        }

#line 227
        return;
    }


    uint _S16 = uint(max(p_f32_0(2U), 1.0f)) + uint(max(u_cas_0.origin_0.z, int(0))) + 31337U + ch_2 * 7919U + j_glob_2 * 1013U;
    float _S17 = float(fullSz_0) * 0.000244140625f;
    float _S18 = clamp(p_f32_0(663U), 0.0f, 0.92000001668930054f);
    float _S19 = clamp(p_f32_0(667U), 0.0f, 1.0f);
    uint _S20 = max(W_0 >> 1U, 1U);
    uint _S21 = _S20 * _S20;
    uint _S22 = _S20 - 1U;

#line 237
    uint _S23 = min((gid_0.y) >> 1U, _S22) * _S20 + min((gid_0.x) >> 1U, _S22);

    float2 g_mac_0 = float2(p_f32_0(658U), p_f32_0(659U));
    float g_len_0 = length(g_mac_0);

#line 240
    float2 g_mac_1;
    if(g_len_0 > 0.94999998807907104f)
    {

#line 241
        g_mac_1 = g_mac_0 * (0.94999998807907104f / g_len_0);

#line 241
    }
    else
    {

#line 241
        g_mac_1 = g_mac_0;

#line 241
    }
    float _S24 = sqrt(max(0.0f, 1.0f - dot(g_mac_1, g_mac_1)));

    bool _S25 = (u_cas_0.origin_0.x) != int(0);
    bool _S26 = (u_cas_0.origin_0.y) != int(0);

#line 245
    float p_log_0;
    if(ch_2 == 1U)
    {

#line 246
        p_log_0 = p_f32_0(661U);

#line 246
    }
    else
    {

#line 246
        p_log_0 = p_f32_0(662U);

#line 246
    }

#line 246
    float rho_0 = clamp(p_log_0, -0.89999997615814209f, 0.89999997615814209f);
    float _S27 = sqrt(max(1.0f - rho_0 * rho_0, 0.0f));

#line 247
    l_5 = 0U;

    for(;;)
    {

#line 249
        if(l_5 < 6U)
        {
        }
        else
        {

#line 249
            break;
        }
        uint is_odd_0 = l_5 & 1U;
        uint _S28 = (l_5 >> 1U) * 4U;

#line 252
        uint baseC_1 = _S28 * _S14;
        float s_target_0 = coarse_rms_0(ch_2, j_glob_2, l_5, _S17);
        float2 _S29 = float2(0.0f, 0.0f);

#line 254
        float2 p_z_0;

#line 254
        float s_par_0;


        if(_S25)
        {

#line 258
            uint baseP_0 = _S28 * _S21;
            uint _S30 = is_odd_0 * 2U;

#line 259
            float2 _S31 = float2(parentW_0.Load(baseP_0 + _S30 * _S21 + _S23), parentW_0.Load(baseP_0 + (_S30 + 1U) * _S21 + _S23));

            float _S32 = max(coarse_rms_0(ch_2, j_glob_2 + 1U, l_5, _S17), 0.00000999999974738f);

#line 261
            p_log_0 = parentULog_0.Load(l_5 * _S21 + _S23);

#line 261
            p_z_0 = _S31;

#line 261
            s_par_0 = _S32;

#line 257
        }
        else
        {

#line 257
            p_log_0 = 0.0f;

#line 257
            p_z_0 = _S29;

#line 257
            s_par_0 = 0.00000999999974738f;

#line 257
        }

#line 265
        float4 h_rng_0 = hash4_u32_0(gid_0.x, gid_0.y, _S16 + l_5 * 131U);

        float u_raw_0 = _S18 * cas_a_scale_0(l_5) * p_log_0 + cas_sig_eta_0(l_5) * box_muller_0(h_rng_0.xy).x;
        uLogOut_0[l_5 * _S14 + _S13] = u_raw_0;

        if(s_target_0 <= 1.00000001168609742e-07f)
        {

#line 271
            uint _S33 = is_odd_0 * 2U;

#line 271
            childW_0[baseC_1 + _S33 * _S14 + _S13] = 0.0f;
            childW_0[baseC_1 + (_S33 + 1U) * _S14 + _S13] = 0.0f;
            l_5 = l_5 + 1U;

#line 249
            continue;
        }

#line 277
        float m_mag_0 = s_target_0 * exp(clamp(u_raw_0, -1.5f, 1.5f) - cas_lam2_0(l_5));
        float z_ang_0 = h_rng_0.z * 6.28318548202514648f;
        float2 z_fb_1 = float2(cos(z_ang_0), sin(z_ang_0));
        float2 V_ph_0 = _S24 * z_fb_1;
        if(_S25)
        {

#line 281
            _S12 = (dot(p_z_0, p_z_0)) > 9.99999982451670044e-15f;

#line 281
        }
        else
        {

#line 281
            _S12 = false;

#line 281
        }

#line 281
        float2 V_ph_1;

#line 281
        if(_S12)
        {

#line 282
            float2 dp_0 = double_phase_0(p_z_0);

            float _S34 = g_mac_1.x;

#line 284
            float _S35 = dp_0.x;

#line 284
            float _S36 = g_mac_1.y;

#line 284
            float _S37 = dp_0.y;

#line 284
            V_ph_1 = V_ph_0 + clamp(pow(max(length(p_z_0), 1.00000001168609742e-07f) / s_par_0, _S19), 0.0f, 2.20000004768371582f) * float2(_S34 * _S35 - _S36 * _S37, _S34 * _S37 + _S36 * _S35);

#line 281
        }
        else
        {

#line 281
            V_ph_1 = V_ph_0;

#line 281
        }

#line 286
        float2 syn_z_0 = m_mag_0 * safe_cunit_0(V_ph_1, z_fb_1);

#line 286
        float2 out_z_0;


        if(_S26)
        {

#line 290
            float s_ref_0 = coarse_rms_0(ch_2 - 1U, j_glob_2, l_5, _S17);
            if(s_ref_0 > 9.99999997475242708e-07f)
            {

#line 292
                uint _S38 = is_odd_0 * 2U;

#line 292
                out_z_0 = rho_0 * (s_target_0 / s_ref_0) * float2(refOrScafW_0.Load(baseC_1 + _S38 * _S14 + _S13), refOrScafW_0.Load(baseC_1 + (_S38 + 1U) * _S14 + _S13)) + _S27 * syn_z_0;

#line 291
            }
            else
            {

#line 291
                out_z_0 = syn_z_0;

#line 291
            }

#line 289
        }
        else
        {

#line 289
            out_z_0 = syn_z_0;

#line 289
        }

#line 297
        uint _S39 = is_odd_0 * 2U;

#line 297
        childW_0[baseC_1 + _S39 * _S14 + _S13] = out_z_0.x;
        childW_0[baseC_1 + (_S39 + 1U) * _S14 + _S13] = out_z_0.y;

#line 249
        l_5 = l_5 + 1U;

#line 249
    }

#line 300
    return;
}

