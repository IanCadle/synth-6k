#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;
struct CasCfg_0
{
    uvec4 dims_0;
    ivec4 origin_0;
    vec4 sigEta0_0;
    vec4 sigEta1_0;
    vec4 aScale0_0;
    vec4 aScale1_0;
    vec4 lam2_0_0;
    vec4 lam2_1_0;
};

layout(binding = 1)
layout(std140) uniform block_CasCfg_0
{
    uvec4 dims_0;
    ivec4 origin_0;
    vec4 sigEta0_0;
    vec4 sigEta1_0;
    vec4 aScale0_0;
    vec4 aScale1_0;
    vec4 lam2_0_0;
    vec4 lam2_1_0;
}u_cas_0;
struct PresetCore_0
{
    vec4  data_0[544];
};

layout(binding = 0)
layout(std140) uniform block_PresetCore_0
{
    vec4  data_0[544];
}u_preset_0;
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} parentW_0;
layout(std430, binding = 4) readonly buffer StructuredBuffer_float_t_1 {
    float _data[];
} parentULog_0;
layout(std430, binding = 3) readonly buffer StructuredBuffer_float_t_2 {
    float _data[];
} refOrScafW_0;
layout(std430, binding = 6) buffer StructuredBuffer_float_t_3 {
    float _data[];
} uLogOut_0;
layout(std430, binding = 5) buffer StructuredBuffer_float_t_4 {
    float _data[];
} childW_0;
float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

int pmod_i32_0(int v_0, int p_0)
{
    int r_0 = v_0 % p_0;
    int _S1;
    if(r_0 < 0)
    {
        _S1 = r_0 + p_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

uint pcg_u32_0(uint v_in_0)
{
    uint h_0 = (v_in_0 ^ (v_in_0 >> 16U)) * 2146121005U;
    uint h_1 = (h_0 ^ (h_0 >> 15U)) * 2221713035U;
    return h_1 ^ (h_1 >> 16U);
}

vec4 hash4_u32_0(uint x_0, uint y_0, uint seed_0)
{
    uint h0_0 = pcg_u32_0(((x_0 * 2654435761U) ^ (y_0 * 2246822519U)) ^ (seed_0 * 3266489917U));
    uint h1_0 = pcg_u32_0(h0_0 * 668265261U + 374761393U);
    uint h2_0 = pcg_u32_0(h1_0 * 2654435761U + 2246822507U);
    return vec4(float(h0_0), float(h1_0), float(h2_0), float(pcg_u32_0(h2_0 * 3266489917U + 668265261U))) * 2.32830643653869629e-10;
}

vec2 box_muller_0(vec2 h_2)
{
    float r_1 = sqrt(-2.0 * log(max(h_2.x, 9.99999997475242708e-07)));
    float th_0 = 6.2831854820251465 * h_2.y;
    return vec2(r_1 * cos(th_0), r_1 * sin(th_0));
}

float raw_4k_rms_0(uint ch_0, uint j_glob_0, uint l_0)
{
    uint base_0;
    if(j_glob_0 <= 3U)
    {
        if(ch_0 == 0U)
        {
            base_0 = 672U;
        }
        else
        {
            if(ch_0 == 1U)
            {
                base_0 = 720U;
            }
            else
            {
                if(ch_0 == 2U)
                {
                    base_0 = 738U;
                }
                else
                {
                    base_0 = 756U;
                }
            }
        }
        return max(p_f32_0(base_0 + (j_glob_0 - 1U) * 6U + l_0), 0.0);
    }
    if(j_glob_0 <= 7U)
    {
        return max(p_f32_0(1104U + ch_0 * 24U + (j_glob_0 - 4U) * 6U + l_0), 0.0);
    }
    if(j_glob_0 == 8U)
    {
        float _S2 = max(p_f32_0(1098U + ch_0), 0.0);
        uint base7_0 = 1104U + ch_0 * 24U + 18U;
        base_0 = 0U;
        float sumSq_0 = 0.0;
        for(;;)
        {
            if(base_0 < 6U)
            {
            }
            else
            {
                break;
            }
            float _S3 = max(p_f32_0(base7_0 + base_0), 0.0);
            float sumSq_1 = sumSq_0 + _S3 * _S3;
            base_0 = base_0 + 1U;
            sumSq_0 = sumSq_1;
        }
        float _S4 = max(p_f32_0(base7_0 + l_0), 0.0);
        float w_dir_0;
        if(sumSq_0 > 1.00000001335143196e-10)
        {
            w_dir_0 = _S4 * sqrt(6.0 / max(sumSq_0, 9.999999960041972e-13));
        }
        else
        {
            w_dir_0 = 1.0;
        }
        return _S2 * w_dir_0;
    }
    return 0.0;
}

float fine_rms_0(uint ch_1, uint j_glob_1, uint l_1, float h_sc_0)
{
    float s_0 = raw_4k_rms_0(ch_1, j_glob_1, l_1) * h_sc_0;
    float _S5;
    if(ch_1 == 0U)
    {
        _S5 = s_0 * h_sc_0;
    }
    else
    {
        _S5 = s_0;
    }
    return _S5;
}

float cas_a_scale_0(uint l_2)
{
    float _S6;
    if(l_2 < 4U)
    {
        _S6 = u_cas_0.aScale0_0[l_2];
    }
    else
    {
        _S6 = u_cas_0.aScale1_0[l_2 - 4U];
    }
    return _S6;
}

float cas_sig_eta_0(uint l_3)
{
    float _S7;
    if(l_3 < 4U)
    {
        _S7 = u_cas_0.sigEta0_0[l_3];
    }
    else
    {
        _S7 = u_cas_0.sigEta1_0[l_3 - 4U];
    }
    return _S7;
}

float cas_lam2_0(uint l_4)
{
    float _S8;
    if(l_4 < 4U)
    {
        _S8 = u_cas_0.lam2_0_0[l_4];
    }
    else
    {
        _S8 = u_cas_0.lam2_1_0[l_4 - 4U];
    }
    return _S8;
}

vec2 double_phase_0(vec2 z_0)
{
    float m2_0 = dot(z_0, z_0);
    vec2 _S9;
    if(m2_0 > 9.99999982451670044e-15)
    {
        float _S10 = z_0.x;
        float _S11 = z_0.y;
        _S9 = vec2(_S10 * _S10 - _S11 * _S11, 2.0 * _S10 * _S11) / max(m2_0, 9.99999982451670044e-15);
    }
    else
    {
        _S9 = vec2(0.0, 0.0);
    }
    return _S9;
}

vec2 safe_cunit_0(vec2 v_1, vec2 z_fb_0)
{
    float m2_1 = dot(v_1, v_1);
    vec2 _S12;
    if(m2_1 > 9.999999960041972e-13)
    {
        _S12 = v_1 * (inversesqrt((max(m2_1, 9.999999960041972e-13))));
    }
    else
    {
        _S12 = z_fb_0;
    }
    return _S12;
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint W_0 = u_cas_0.dims_0.x;
    bool _S13;
    if((gl_GlobalInvocationID.x) >= W_0)
    {
        _S13 = true;
    }
    else
    {
        _S13 = (gl_GlobalInvocationID.y) >= W_0;
    }
    if(_S13)
    {
        return;
    }
    uint fullW_0 = u_cas_0.dims_0.y;
    uint level_0 = u_cas_0.dims_0.z;
    uint ch_2 = u_cas_0.dims_0.w;
    uint _S14 = uint(max(p_f32_0(2U), 1.0)) + uint(max(u_cas_0.origin_0.w, 0)) + ch_2 * 4099U;
    uint _S15 = _S14 + level_0 * 997U;
    uint unb_0;
    if((p_f32_0(14U)) > 0.5)
    {
        unb_0 = 1U;
    }
    else
    {
        unb_0 = 0U;
    }
    bool _S16 = unb_0 != 0U;
    uint gx_0;
    if(_S16)
    {
        gx_0 = uint(u_cas_0.origin_0.x + int(gl_GlobalInvocationID.x) + 1048576);
    }
    else
    {
        int _S17 = pmod_i32_0(u_cas_0.origin_0.x + int(gl_GlobalInvocationID.x), int(fullW_0));
        gx_0 = uint(_S17);
    }
    uint gy_0;
    if(_S16)
    {
        gy_0 = uint(u_cas_0.origin_0.y + int(gl_GlobalInvocationID.y) + 1048576);
    }
    else
    {
        int _S18 = pmod_i32_0(u_cas_0.origin_0.y + int(gl_GlobalInvocationID.y), int(fullW_0));
        gy_0 = uint(_S18);
    }
    uint _S19 = gl_GlobalInvocationID.y * W_0 + gl_GlobalInvocationID.x;
    uint _S20 = W_0 * W_0;
    uint _S21 = max(W_0 >> 1U, 1U);
    uint _S22 = _S21 * _S21;
    uint _S23 = _S21 - 1U;
    uint _S24 = min((gl_GlobalInvocationID.y) >> 1U, _S23) * _S21 + min((gl_GlobalInvocationID.x) >> 1U, _S23);
    uint j0_0 = level_0 - 1U;
    float _S25 = clamp(p_f32_0(664U + j0_0), 0.0, 1.0);
    float _S26 = clamp(p_f32_0(667U), 0.0, 1.0);
    float _S27 = clamp(p_f32_0(668U), 0.0, 1.0);
    uint fullSz_0 = fullW_0 << level_0;
    float _S28 = float(fullSz_0) * 0.000244140625;
    float  pRe_0[6];
    float  pIm_0[6];
    float  pLogU_0[6];
    uint _S29 = gx_0 >> 1U;
    uint _S30 = gy_0 >> 1U;
    uint _S31 = _S14 + 3988U;
    uint l_5 = 0U;
    for(;;)
    {
        if(l_5 < 6U)
        {
        }
        else
        {
            break;
        }
        uint s_pair_0 = l_5 >> 1U;
        uint is_odd_0 = l_5 & 1U;
        if((u_cas_0.origin_0.z) != 0)
        {
            uint baseP_0 = s_pair_0 * 4U * _S22;
            uint _S32 = is_odd_0 * 2U;
            pRe_0[l_5] = parentW_0._data[uint(baseP_0 + _S32 * _S22 + _S24)];
            pIm_0[l_5] = parentW_0._data[uint(baseP_0 + (_S32 + 1U) * _S22 + _S24)];
            pLogU_0[l_5] = parentULog_0._data[uint(l_5 * _S22 + _S24)];
        }
        else
        {
            uint baseS_0 = s_pair_0 * 4U * _S20;
            uint _S33 = is_odd_0 * 2U;
            pRe_0[l_5] = refOrScafW_0._data[uint(baseS_0 + _S33 * _S20 + _S19)];
            pIm_0[l_5] = refOrScafW_0._data[uint(baseS_0 + (_S33 + 1U) * _S20 + _S19)];
            pLogU_0[l_5] = sqrt(clamp(p_f32_0(714U + l_5), 0.0, 2.2000000476837158)) * box_muller_0(hash4_u32_0(_S29, _S30, _S31 + l_5 * 131U).xy).x;
        }
        l_5 = l_5 + 1U;
    }
    uint j_shift_0;
    if(fullSz_0 == 2048U)
    {
        j_shift_0 = 1U;
    }
    else
    {
        if(fullSz_0 == 1024U)
        {
            unb_0 = 2U;
        }
        else
        {
            unb_0 = 0U;
        }
        j_shift_0 = unb_0;
    }
    uint _S34 = level_0 + j_shift_0;
    l_5 = 0U;
    for(;;)
    {
        if(l_5 < 6U)
        {
        }
        else
        {
            break;
        }
        float s_target_0 = fine_rms_0(ch_2, _S34, l_5, _S28);
        float _S35 = _S25 * pLogU_0[l_5];
        uint _S36 = j0_0 * 36U;
        uint _S37 = l_5 * 6U;
        uint _S38 = 882U + _S36 + _S37;
        uint lp_0 = 0U;
        float u_acc_0 = _S35;
        for(;;)
        {
            if(lp_0 < 6U)
            {
            }
            else
            {
                break;
            }
            float u_acc_1 = u_acc_0 + p_f32_0(_S38 + lp_0) * pLogU_0[lp_0];
            lp_0 = lp_0 + 1U;
            u_acc_0 = u_acc_1;
        }
        vec4 h_rng_0 = hash4_u32_0(gx_0, gy_0, _S15 + l_5 * 131U);
        float u_raw_0 = u_acc_0 * cas_a_scale_0(l_5) + cas_sig_eta_0(l_5) * box_muller_0(h_rng_0.xy).x;
        uLogOut_0._data[uint(l_5 * _S20 + _S19)] = u_raw_0;
        float m_mag_0 = s_target_0 * exp(clamp(u_raw_0, -2.2000000476837158, 2.2000000476837158) - cas_lam2_0(l_5));
        uint _S39 = 990U + _S36 + _S37;
        float  gRe_0[3];
        float  gIm_0[3];
        uint d_0 = 0U;
        float gNorm2_0 = 0.0;
        for(;;)
        {
            if(d_0 < 3U)
            {
            }
            else
            {
                break;
            }
            uint _S40 = _S39 + d_0 * 2U;
            float _S41 = p_f32_0(_S40);
            gRe_0[d_0] = _S41;
            float _S42 = p_f32_0(_S40 + 1U);
            gIm_0[d_0] = _S42;
            float gNorm2_1 = gNorm2_0 + (_S41 * _S41 + _S42 * _S42);
            d_0 = d_0 + 1U;
            gNorm2_0 = gNorm2_1;
        }
        float _S43 = min(1.0, 0.99500000476837158 / max(sqrt(max(gNorm2_0, 9.99999982451670044e-15)), 1.00000001168609742e-07));
        float z_ang_0 = h_rng_0.z * 6.2831854820251465;
        vec2 z_fb_1 = vec2(cos(z_ang_0), sin(z_ang_0));
        vec2 _S44 = sqrt(max(0.0, 1.0 - min(gNorm2_0 * _S43 * _S43, 0.99002498388290405))) * z_fb_1;
        uint d_1 = 0U;
        vec2 V_ph_0 = _S44;
        for(;;)
        {
            if(d_1 < 3U)
            {
            }
            else
            {
                break;
            }
            uint lp_1 = (l_5 + 5U + d_1) % 6U;
            vec2 pz_0 = vec2(pRe_0[lp_1], pIm_0[lp_1]);
            vec2 dp_0 = double_phase_0(pz_0);
            float gr_0 = gRe_0[d_1] * _S43;
            float gi_0 = gIm_0[d_1] * _S43;
            float _S45 = dp_0.x;
            float _S46 = dp_0.y;
            vec2 V_ph_1 = V_ph_0 + clamp(pow(max(length(pz_0), 1.00000001168609742e-07) / max(fine_rms_0(ch_2, min(_S34 + 1U, 8U), lp_1, _S28), 9.9999997473787516e-06), _S26), 0.0, 2.5) * vec2(gr_0 * _S45 - gi_0 * _S46, gr_0 * _S46 + gi_0 * _S45);
            d_1 = d_1 + 1U;
            V_ph_0 = V_ph_1;
        }
        vec2 syn_z_0 = m_mag_0 * safe_cunit_0(V_ph_0, z_fb_1);
        uint is_odd_1 = l_5 & 1U;
        uint baseC_0 = (l_5 >> 1U) * 4U * _S20;
        vec2 out_z_0;
        if(ch_2 == 0U)
        {
            uint _S47 = is_odd_1 * 2U;
            out_z_0 = vec2(refOrScafW_0._data[uint(baseC_0 + _S47 * _S20 + _S19)], refOrScafW_0._data[uint(baseC_0 + (_S47 + 1U) * _S20 + _S19)]) * _S27 + syn_z_0;
        }
        else
        {
            float s_h_0 = fine_rms_0(0U, _S34, l_5, _S28);
            if(s_h_0 > 9.99999997475242708e-07)
            {
                _S13 = s_target_0 > 1.00000001168609742e-07;
            }
            else
            {
                _S13 = false;
            }
            if(_S13)
            {
                if(ch_2 == 1U)
                {
                    unb_0 = 774U;
                }
                else
                {
                    if(ch_2 == 2U)
                    {
                        unb_0 = 810U;
                    }
                    else
                    {
                        unb_0 = 846U;
                    }
                }
                uint rhoBase_0 = unb_0 + (j0_0 * 6U + l_5) * 2U;
                vec2 rho_0 = vec2(p_f32_0(rhoBase_0), p_f32_0(rhoBase_0 + 1U));
                float rLen_0 = length(rho_0);
                if(rLen_0 > 0.93999999761581421)
                {
                    out_z_0 = rho_0 * (0.93999999761581421 / rLen_0);
                }
                else
                {
                    out_z_0 = rho_0;
                }
                uint _S48 = is_odd_1 * 2U;
                float _S49 = refOrScafW_0._data[uint(baseC_0 + _S48 * _S20 + _S19)];
                float _S50 = refOrScafW_0._data[uint(baseC_0 + (_S48 + 1U) * _S20 + _S19)];
                float _S51 = out_z_0.x;
                float _S52 = out_z_0.y;
                out_z_0 = s_target_0 / s_h_0 * vec2(_S51 * _S49 - _S52 * _S50, _S51 * _S50 + _S52 * _S49) + sqrt(max(1.0 - dot(out_z_0, out_z_0), 0.0)) * syn_z_0;
            }
            else
            {
                out_z_0 = syn_z_0;
            }
        }
        uint _S53 = is_odd_1 * 2U;
        childW_0._data[uint(baseC_0 + _S53 * _S20 + _S19)] = out_z_0.x;
        childW_0._data[uint(baseC_0 + (_S53 + 1U) * _S20 + _S19)] = out_z_0.y;
        l_5 = l_5 + 1U;
    }
    return;
}

