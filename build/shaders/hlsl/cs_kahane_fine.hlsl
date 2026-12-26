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


RWStructuredBuffer<float > uLogOut_0 : register(u1);


#line 24
RWStructuredBuffer<float > childW_0 : register(u0);


float p_f32_0(uint idx_0)
{

#line 28
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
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


#line 38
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
    float r_1 = sqrt(-2.0f * log(max(h_2.x, 9.99999997475242708e-07f)));
    float th_0 = 6.28318548202514648f * h_2.y;
    return float2(r_1 * cos(th_0), r_1 * sin(th_0));
}


#line 38 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_cascade.slang"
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
        float _S2 = max(p_f32_0(1098U + ch_0), 0.0f);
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
            float _S3 = max(p_f32_0(base7_0 + base_0), 0.0f);
            float sumSq_1 = sumSq_0 + _S3 * _S3;

#line 50
            base_0 = base_0 + 1U;

#line 50
            sumSq_0 = sumSq_1;

#line 50
        }



        float _S4 = max(p_f32_0(base7_0 + l_0), 0.0f);

#line 54
        float w_dir_0;
        if(sumSq_0 > 1.00000001335143196e-10f)
        {

#line 55
            w_dir_0 = _S4 * sqrt(6.0f / max(sumSq_0, 9.999999960041972e-13f));

#line 55
        }
        else
        {

#line 55
            w_dir_0 = 1.0f;

#line 55
        }
        return _S2 * w_dir_0;
    }
    return 0.0f;
}


#line 68
float fine_rms_0(uint ch_1, uint j_glob_1, uint l_1, float h_sc_0)
{

#line 69
    float s_0 = raw_4k_rms_0(ch_1, j_glob_1, l_1) * h_sc_0;

#line 69
    float _S5;
    if(ch_1 == 0U)
    {

#line 70
        _S5 = s_0 * h_sc_0;

#line 70
    }
    else
    {

#line 70
        _S5 = s_0;

#line 70
    }

#line 70
    return _S5;
}


#line 32
float cas_a_scale_0(uint l_2)
{

#line 32
    float _S6;

#line 32
    if(l_2 < 4U)
    {

#line 32
        _S6 = u_cas_0.aScale0_0[l_2];

#line 32
    }
    else
    {

#line 32
        _S6 = u_cas_0.aScale1_0[l_2 - 4U];

#line 32
    }

#line 32
    return _S6;
}


#line 31
float cas_sig_eta_0(uint l_3)
{

#line 31
    float _S7;

#line 31
    if(l_3 < 4U)
    {

#line 31
        _S7 = u_cas_0.sigEta0_0[l_3];

#line 31
    }
    else
    {

#line 31
        _S7 = u_cas_0.sigEta1_0[l_3 - 4U];

#line 31
    }

#line 31
    return _S7;
}


#line 33
float cas_lam2_0(uint l_4)
{

#line 33
    float _S8;

#line 33
    if(l_4 < 4U)
    {

#line 33
        _S8 = u_cas_0.lam2_0_0[l_4];

#line 33
    }
    else
    {

#line 33
        _S8 = u_cas_0.lam2_1_0[l_4 - 4U];

#line 33
    }

#line 33
    return _S8;
}


#line 166 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float2 double_phase_0(float2 z_0)
{

#line 167
    float m2_0 = dot(z_0, z_0);

#line 167
    float2 _S9;
    if(m2_0 > 9.99999982451670044e-15f)
    {

#line 168
        float _S10 = z_0.x;

#line 168
        float _S11 = z_0.y;

#line 168
        _S9 = float2(_S10 * _S10 - _S11 * _S11, 2.0f * _S10 * _S11) / max(m2_0, 9.99999982451670044e-15f);

#line 168
    }
    else
    {

#line 168
        _S9 = float2(0.0f, 0.0f);

#line 168
    }

#line 168
    return _S9;
}

float2 safe_cunit_0(float2 v_1, float2 z_fb_0)
{

#line 172
    float m2_1 = dot(v_1, v_1);

#line 172
    float2 _S12;
    if(m2_1 > 9.999999960041972e-13f)
    {

#line 173
        _S12 = v_1 * rsqrt(max(m2_1, 9.999999960041972e-13f));

#line 173
    }
    else
    {

#line 173
        _S12 = z_fb_0;

#line 173
    }

#line 173
    return _S12;
}


#line 75 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_cascade.slang"
[numthreads(8, 8, 1)]
void cs_kahane_fine(uint3 gid_0 : SV_DispatchThreadID)
{

#line 76
    uint W_0 = u_cas_0.dims_0.x;

#line 76
    bool _S13;
    if((gid_0.x) >= W_0)
    {

#line 77
        _S13 = true;

#line 77
    }
    else
    {

#line 77
        _S13 = (gid_0.y) >= W_0;

#line 77
    }

#line 77
    if(_S13)
    {

#line 77
        return;
    }

#line 78
    uint fullW_0 = u_cas_0.dims_0.y;
    uint level_0 = u_cas_0.dims_0.z;
    uint ch_2 = u_cas_0.dims_0.w;

    uint _S14 = uint(max(p_f32_0(2U), 1.0f)) + uint(max(u_cas_0.origin_0.w, int(0))) + ch_2 * 4099U;

#line 82
    uint _S15 = _S14 + level_0 * 997U;

#line 82
    uint unb_0;

    if((p_f32_0(14U)) > 0.5f)
    {

#line 84
        unb_0 = 1U;

#line 84
    }
    else
    {

#line 84
        unb_0 = 0U;

#line 84
    }
    bool _S16 = unb_0 != 0U;

#line 85
    uint gx_0;

#line 85
    if(_S16)
    {

#line 85
        gx_0 = uint(u_cas_0.origin_0.x + int(gid_0.x) + int(1048576));

#line 85
    }
    else
    {

#line 85
        int _S17 = pmod_i32_0(u_cas_0.origin_0.x + int(gid_0.x), int(fullW_0));

#line 85
        gx_0 = uint(_S17);

#line 85
    }

#line 85
    uint gy_0;
    if(_S16)
    {

#line 86
        gy_0 = uint(u_cas_0.origin_0.y + int(gid_0.y) + int(1048576));

#line 86
    }
    else
    {

#line 86
        int _S18 = pmod_i32_0(u_cas_0.origin_0.y + int(gid_0.y), int(fullW_0));

#line 86
        gy_0 = uint(_S18);

#line 86
    }
    uint _S19 = gid_0.y * W_0 + gid_0.x;
    uint _S20 = W_0 * W_0;
    uint _S21 = max(W_0 >> 1U, 1U);
    uint _S22 = _S21 * _S21;
    uint _S23 = _S21 - 1U;

    uint _S24 = min((gid_0.y) >> 1U, _S23) * _S21 + min((gid_0.x) >> 1U, _S23);

    uint j0_0 = level_0 - 1U;
    float _S25 = clamp(p_f32_0(664U + j0_0), 0.0f, 1.0f);
    float _S26 = clamp(p_f32_0(667U), 0.0f, 1.0f);
    float _S27 = clamp(p_f32_0(668U), 0.0f, 1.0f);
    uint fullSz_0 = fullW_0 << level_0;
    float _S28 = float(fullSz_0) * 0.000244140625f;

    float  pRe_0[int(6)];
    float  pIm_0[int(6)];
    float  pLogU_0[int(6)];
    uint _S29 = gx_0 >> 1U;
    uint _S30 = gy_0 >> 1U;
    uint _S31 = _S14 + 3988U;

#line 107
    uint l_5 = 0U;

    for(;;)
    {

#line 109
        if(l_5 < 6U)
        {
        }
        else
        {

#line 109
            break;
        }

#line 110
        uint s_pair_0 = l_5 >> 1U;
        uint is_odd_0 = l_5 & 1U;
        if((u_cas_0.origin_0.z) != int(0))
        {

#line 113
            uint baseP_0 = s_pair_0 * 4U * _S22;
            uint _S32 = is_odd_0 * 2U;

#line 114
            pRe_0[l_5] = parentW_0.Load(baseP_0 + _S32 * _S22 + _S24);
            pIm_0[l_5] = parentW_0.Load(baseP_0 + (_S32 + 1U) * _S22 + _S24);
            pLogU_0[l_5] = parentULog_0.Load(l_5 * _S22 + _S24);

#line 112
        }
        else
        {



            uint baseS_0 = s_pair_0 * 4U * _S20;
            uint _S33 = is_odd_0 * 2U;

#line 119
            pRe_0[l_5] = refOrScafW_0.Load(baseS_0 + _S33 * _S20 + _S19);
            pIm_0[l_5] = refOrScafW_0.Load(baseS_0 + (_S33 + 1U) * _S20 + _S19);


            pLogU_0[l_5] = sqrt(clamp(p_f32_0(714U + l_5), 0.0f, 2.20000004768371582f)) * box_muller_0(hash4_u32_0(_S29, _S30, _S31 + l_5 * 131U).xy).x;

#line 112
        }

#line 109
        l_5 = l_5 + 1U;

#line 109
    }

#line 109
    uint j_shift_0;

#line 127
    if(fullSz_0 == 2048U)
    {

#line 127
        j_shift_0 = 1U;

#line 127
    }
    else
    {

#line 127
        if(fullSz_0 == 1024U)
        {

#line 127
            unb_0 = 2U;

#line 127
        }
        else
        {

#line 127
            unb_0 = 0U;

#line 127
        }

#line 127
        j_shift_0 = unb_0;

#line 127
    }
    uint _S34 = level_0 + j_shift_0;

#line 128
    l_5 = 0U;

    for(;;)
    {

#line 130
        if(l_5 < 6U)
        {
        }
        else
        {

#line 130
            break;
        }

#line 131
        float s_target_0 = fine_rms_0(ch_2, _S34, l_5, _S28);
        float _S35 = _S25 * pLogU_0[l_5];
        uint _S36 = j0_0 * 36U;

#line 133
        uint _S37 = l_5 * 6U;

#line 133
        uint _S38 = 882U + _S36 + _S37;

#line 133
        uint lp_0 = 0U;

#line 133
        float u_acc_0 = _S35;
        for(;;)
        {

#line 134
            if(lp_0 < 6U)
            {
            }
            else
            {

#line 134
                break;
            }

#line 135
            float u_acc_1 = u_acc_0 + p_f32_0(_S38 + lp_0) * pLogU_0[lp_0];

#line 134
            lp_0 = lp_0 + 1U;

#line 134
            u_acc_0 = u_acc_1;

#line 134
        }

#line 139
        float4 h_rng_0 = hash4_u32_0(gx_0, gy_0, _S15 + l_5 * 131U);

        float u_raw_0 = u_acc_0 * cas_a_scale_0(l_5) + cas_sig_eta_0(l_5) * box_muller_0(h_rng_0.xy).x;
        uLogOut_0[l_5 * _S20 + _S19] = u_raw_0;


        float m_mag_0 = s_target_0 * exp(clamp(u_raw_0, -2.20000004768371582f, 2.20000004768371582f) - cas_lam2_0(l_5));

        uint _S39 = 990U + _S36 + _S37;
        float  gRe_0[int(3)];
        float  gIm_0[int(3)];

#line 149
        uint d_0 = 0U;

#line 149
        float gNorm2_0 = 0.0f;

        for(;;)
        {

#line 151
            if(d_0 < 3U)
            {
            }
            else
            {

#line 151
                break;
            }

#line 152
            uint _S40 = _S39 + d_0 * 2U;

#line 152
            float _S41 = p_f32_0(_S40);

#line 152
            gRe_0[d_0] = _S41;
            float _S42 = p_f32_0(_S40 + 1U);

#line 153
            gIm_0[d_0] = _S42;
            float gNorm2_1 = gNorm2_0 + (_S41 * _S41 + _S42 * _S42);

#line 151
            d_0 = d_0 + 1U;

#line 151
            gNorm2_0 = gNorm2_1;

#line 151
        }

#line 157
        float _S43 = min(1.0f, 0.99500000476837158f / max(sqrt(max(gNorm2_0, 9.99999982451670044e-15f)), 1.00000001168609742e-07f));



        float z_ang_0 = h_rng_0.z * 6.28318548202514648f;
        float2 z_fb_1 = float2(cos(z_ang_0), sin(z_ang_0));
        float2 _S44 = sqrt(max(0.0f, 1.0f - min(gNorm2_0 * _S43 * _S43, 0.99002498388290405f))) * z_fb_1;

#line 163
        uint d_1 = 0U;

#line 163
        float2 V_ph_0 = _S44;

        for(;;)
        {

#line 165
            if(d_1 < 3U)
            {
            }
            else
            {

#line 165
                break;
            }

#line 166
            uint lp_1 = (l_5 + 5U + d_1) % 6U;
            float2 pz_0 = float2(pRe_0[lp_1], pIm_0[lp_1]);
            float2 dp_0 = double_phase_0(pz_0);


            float gr_0 = gRe_0[d_1] * _S43;
            float gi_0 = gIm_0[d_1] * _S43;
            float _S45 = dp_0.x;

#line 173
            float _S46 = dp_0.y;

#line 173
            float2 V_ph_1 = V_ph_0 + clamp(pow(max(length(pz_0), 1.00000001168609742e-07f) / max(fine_rms_0(ch_2, min(_S34 + 1U, 8U), lp_1, _S28), 0.00000999999974738f), _S26), 0.0f, 2.5f) * float2(gr_0 * _S45 - gi_0 * _S46, gr_0 * _S46 + gi_0 * _S45);

#line 165
            d_1 = d_1 + 1U;

#line 165
            V_ph_0 = V_ph_1;

#line 165
        }

#line 176
        float2 syn_z_0 = m_mag_0 * safe_cunit_0(V_ph_0, z_fb_1);

        uint is_odd_1 = l_5 & 1U;
        uint baseC_0 = (l_5 >> 1U) * 4U * _S20;

#line 179
        float2 out_z_0;


        if(ch_2 == 0U)
        {

#line 183
            uint _S47 = is_odd_1 * 2U;

#line 183
            out_z_0 = float2(refOrScafW_0.Load(baseC_0 + _S47 * _S20 + _S19), refOrScafW_0.Load(baseC_0 + (_S47 + 1U) * _S20 + _S19)) * _S27 + syn_z_0;

#line 182
        }
        else
        {



            float s_h_0 = fine_rms_0(0U, _S34, l_5, _S28);
            if(s_h_0 > 9.99999997475242708e-07f)
            {

#line 189
                _S13 = s_target_0 > 1.00000001168609742e-07f;

#line 189
            }
            else
            {

#line 189
                _S13 = false;

#line 189
            }

#line 189
            if(_S13)
            {

#line 190
                if(ch_2 == 1U)
                {

#line 190
                    unb_0 = 774U;

#line 190
                }
                else
                {

#line 190
                    if(ch_2 == 2U)
                    {

#line 190
                        unb_0 = 810U;

#line 190
                    }
                    else
                    {

#line 190
                        unb_0 = 846U;

#line 190
                    }

#line 190
                }

#line 190
                uint rhoBase_0 = unb_0 + (j0_0 * 6U + l_5) * 2U;
                float2 rho_0 = float2(p_f32_0(rhoBase_0), p_f32_0(rhoBase_0 + 1U));
                float rLen_0 = length(rho_0);
                if(rLen_0 > 0.93999999761581421f)
                {

#line 193
                    out_z_0 = rho_0 * (0.93999999761581421f / rLen_0);

#line 193
                }
                else
                {

#line 193
                    out_z_0 = rho_0;

#line 193
                }


                uint _S48 = is_odd_1 * 2U;

#line 196
                float _S49 = refOrScafW_0.Load(baseC_0 + _S48 * _S20 + _S19);
                float _S50 = refOrScafW_0.Load(baseC_0 + (_S48 + 1U) * _S20 + _S19);
                float _S51 = out_z_0.x;

#line 198
                float _S52 = out_z_0.y;

#line 198
                out_z_0 = s_target_0 / s_h_0 * float2(_S51 * _S49 - _S52 * _S50, _S51 * _S50 + _S52 * _S49) + sqrt(max(1.0f - dot(out_z_0, out_z_0), 0.0f)) * syn_z_0;

#line 189
            }
            else
            {

#line 189
                out_z_0 = syn_z_0;

#line 189
            }

#line 182
        }

#line 202
        uint _S53 = is_odd_1 * 2U;

#line 202
        childW_0[baseC_0 + _S53 * _S20 + _S19] = out_z_0.x;
        childW_0[baseC_0 + (_S53 + 1U) * _S20 + _S19] = out_z_0.y;

#line 130
        l_5 = l_5 + 1U;

#line 130
    }

#line 205
    return;
}

