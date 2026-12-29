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
layout(std430, binding = 5) buffer StructuredBuffer_float_t_0 {
    float _data[];
} childW_0;
layout(std430, binding = 6) buffer StructuredBuffer_float_t_1 {
    float _data[];
} uLogOut_0;
struct PresetCore_0
{
    vec4  data_0[544];
};

layout(binding = 0)
layout(std140) uniform block_PresetCore_0
{
    vec4  data_0[544];
}u_preset_0;
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_2 {
    float _data[];
} parentW_0;
layout(std430, binding = 4) readonly buffer StructuredBuffer_float_t_3 {
    float _data[];
} parentULog_0;
layout(std430, binding = 3) readonly buffer StructuredBuffer_float_t_4 {
    float _data[];
} refOrScafW_0;
float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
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
        float _S1 = max(p_f32_0(1098U + ch_0), 0.0);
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
            float _S2 = max(p_f32_0(base7_0 + base_0), 0.0);
            float sumSq_1 = sumSq_0 + _S2 * _S2;
            base_0 = base_0 + 1U;
            sumSq_0 = sumSq_1;
        }
        float _S3 = max(p_f32_0(base7_0 + l_0), 0.0);
        float w_dir_0;
        if(sumSq_0 > 1.00000001335143196e-10)
        {
            w_dir_0 = _S3 * sqrt(6.0 / max(sumSq_0, 9.999999960041972e-13));
        }
        else
        {
            w_dir_0 = 1.0;
        }
        return _S1 * w_dir_0;
    }
    return 0.0;
}

float coarse_rms_0(uint ch_1, uint j_glob_1, uint l_1, float h_sc_0)
{
    float s_0 = raw_4k_rms_0(ch_1, j_glob_1, l_1) * 0.125;
    float _S4;
    if(ch_1 == 0U)
    {
        _S4 = s_0 * h_sc_0;
    }
    else
    {
        _S4 = s_0;
    }
    return _S4;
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
    float r_0 = sqrt(-2.0 * log(max(h_2.x, 9.99999997475242708e-07)));
    float th_0 = 6.2831854820251465 * h_2.y;
    return vec2(r_0 * cos(th_0), r_0 * sin(th_0));
}

float cas_a_scale_0(uint l_2)
{
    float _S5;
    if(l_2 < 4U)
    {
        _S5 = u_cas_0.aScale0_0[l_2];
    }
    else
    {
        _S5 = u_cas_0.aScale1_0[l_2 - 4U];
    }
    return _S5;
}

float cas_sig_eta_0(uint l_3)
{
    float _S6;
    if(l_3 < 4U)
    {
        _S6 = u_cas_0.sigEta0_0[l_3];
    }
    else
    {
        _S6 = u_cas_0.sigEta1_0[l_3 - 4U];
    }
    return _S6;
}

float cas_lam2_0(uint l_4)
{
    float _S7;
    if(l_4 < 4U)
    {
        _S7 = u_cas_0.lam2_0_0[l_4];
    }
    else
    {
        _S7 = u_cas_0.lam2_1_0[l_4 - 4U];
    }
    return _S7;
}

vec2 double_phase_0(vec2 z_0)
{
    float m2_0 = dot(z_0, z_0);
    vec2 _S8;
    if(m2_0 > 9.99999982451670044e-15)
    {
        float _S9 = z_0.x;
        float _S10 = z_0.y;
        _S8 = vec2(_S9 * _S9 - _S10 * _S10, 2.0 * _S9 * _S10) / max(m2_0, 9.99999982451670044e-15);
    }
    else
    {
        _S8 = vec2(0.0, 0.0);
    }
    return _S8;
}

vec2 safe_cunit_0(vec2 v_0, vec2 z_fb_0)
{
    float m2_1 = dot(v_0, v_0);
    vec2 _S11;
    if(m2_1 > 9.999999960041972e-13)
    {
        _S11 = v_0 * (inversesqrt((max(m2_1, 9.999999960041972e-13))));
    }
    else
    {
        _S11 = z_fb_0;
    }
    return _S11;
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint W_0 = u_cas_0.dims_0.x;
    bool _S12;
    if((gl_GlobalInvocationID.x) >= W_0)
    {
        _S12 = true;
    }
    else
    {
        _S12 = (gl_GlobalInvocationID.y) >= W_0;
    }
    if(_S12)
    {
        return;
    }
    uint fullSz_0 = u_cas_0.dims_0.y;
    uint j_glob_2 = u_cas_0.dims_0.z;
    uint ch_2 = u_cas_0.dims_0.w;
    uint _S13 = gl_GlobalInvocationID.y * W_0 + gl_GlobalInvocationID.x;
    uint _S14 = W_0 * W_0;
    uint l_5;
    if((2048U >> (j_glob_2 - 1U)) > (fullSz_0 >> 4U))
    {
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
            uint baseC_0 = (l_5 >> 1U) * 4U * _S14;
            uint _S15 = (l_5 & 1U) * 2U;
            childW_0._data[uint(baseC_0 + _S15 * _S14 + _S13)] = 0.0;
            childW_0._data[uint(baseC_0 + (_S15 + 1U) * _S14 + _S13)] = 0.0;
            uLogOut_0._data[uint(l_5 * _S14 + _S13)] = 0.0;
            l_5 = l_5 + 1U;
        }
        return;
    }
    uint _S16 = uint(max(p_f32_0(2U), 1.0)) + uint(max(u_cas_0.origin_0.z, 0)) + 31337U + ch_2 * 7919U + j_glob_2 * 1013U;
    float _S17 = float(fullSz_0) * 0.000244140625;
    float _S18 = clamp(p_f32_0(663U), 0.0, 0.92000001668930054);
    float _S19 = clamp(p_f32_0(667U), 0.0, 1.0);
    uint _S20 = max(W_0 >> 1U, 1U);
    uint _S21 = _S20 * _S20;
    uint _S22 = _S20 - 1U;
    uint _S23 = min((gl_GlobalInvocationID.y) >> 1U, _S22) * _S20 + min((gl_GlobalInvocationID.x) >> 1U, _S22);
    vec2 g_mac_0 = vec2(p_f32_0(658U), p_f32_0(659U));
    float g_len_0 = length(g_mac_0);
    vec2 g_mac_1;
    if(g_len_0 > 0.94999998807907104)
    {
        g_mac_1 = g_mac_0 * (0.94999998807907104 / g_len_0);
    }
    else
    {
        g_mac_1 = g_mac_0;
    }
    float _S24 = sqrt(max(0.0, 1.0 - dot(g_mac_1, g_mac_1)));
    bool _S25 = (u_cas_0.origin_0.x) != 0;
    bool _S26 = (u_cas_0.origin_0.y) != 0;
    float p_log_0;
    if(ch_2 == 1U)
    {
        p_log_0 = p_f32_0(661U);
    }
    else
    {
        p_log_0 = p_f32_0(662U);
    }
    float rho_0 = clamp(p_log_0, -0.89999997615814209, 0.89999997615814209);
    float _S27 = sqrt(max(1.0 - rho_0 * rho_0, 0.0));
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
        uint is_odd_0 = l_5 & 1U;
        uint _S28 = (l_5 >> 1U) * 4U;
        uint baseC_1 = _S28 * _S14;
        float s_target_0 = coarse_rms_0(ch_2, j_glob_2, l_5, _S17);
        const vec2 _S29 = vec2(0.0, 0.0);
        vec2 p_z_0;
        float s_par_0;
        if(_S25)
        {
            uint baseP_0 = _S28 * _S21;
            uint _S30 = is_odd_0 * 2U;
            vec2 _S31 = vec2(parentW_0._data[uint(baseP_0 + _S30 * _S21 + _S23)], parentW_0._data[uint(baseP_0 + (_S30 + 1U) * _S21 + _S23)]);
            float _S32 = max(coarse_rms_0(ch_2, j_glob_2 + 1U, l_5, _S17), 9.9999997473787516e-06);
            p_log_0 = parentULog_0._data[uint(l_5 * _S21 + _S23)];
            p_z_0 = _S31;
            s_par_0 = _S32;
        }
        else
        {
            p_log_0 = 0.0;
            p_z_0 = _S29;
            s_par_0 = 9.9999997473787516e-06;
        }
        vec4 h_rng_0 = hash4_u32_0(gl_GlobalInvocationID.x, gl_GlobalInvocationID.y, _S16 + l_5 * 131U);
        float u_raw_0 = _S18 * cas_a_scale_0(l_5) * p_log_0 + cas_sig_eta_0(l_5) * box_muller_0(h_rng_0.xy).x;
        uLogOut_0._data[uint(l_5 * _S14 + _S13)] = u_raw_0;
        if(s_target_0 <= 1.00000001168609742e-07)
        {
            uint _S33 = is_odd_0 * 2U;
            childW_0._data[uint(baseC_1 + _S33 * _S14 + _S13)] = 0.0;
            childW_0._data[uint(baseC_1 + (_S33 + 1U) * _S14 + _S13)] = 0.0;
            l_5 = l_5 + 1U;
            continue;
        }
        float m_mag_0 = s_target_0 * exp(clamp(u_raw_0, -1.5, 1.5) - cas_lam2_0(l_5));
        float z_ang_0 = h_rng_0.z * 6.2831854820251465;
        vec2 z_fb_1 = vec2(cos(z_ang_0), sin(z_ang_0));
        vec2 V_ph_0 = _S24 * z_fb_1;
        if(_S25)
        {
            _S12 = (dot(p_z_0, p_z_0)) > 9.99999982451670044e-15;
        }
        else
        {
            _S12 = false;
        }
        vec2 V_ph_1;
        if(_S12)
        {
            vec2 dp_0 = double_phase_0(p_z_0);
            float _S34 = g_mac_1.x;
            float _S35 = dp_0.x;
            float _S36 = g_mac_1.y;
            float _S37 = dp_0.y;
            V_ph_1 = V_ph_0 + clamp(pow(max(length(p_z_0), 1.00000001168609742e-07) / s_par_0, _S19), 0.0, 2.2000000476837158) * vec2(_S34 * _S35 - _S36 * _S37, _S34 * _S37 + _S36 * _S35);
        }
        else
        {
            V_ph_1 = V_ph_0;
        }
        vec2 syn_z_0 = m_mag_0 * safe_cunit_0(V_ph_1, z_fb_1);
        vec2 out_z_0;
        if(_S26)
        {
            float s_ref_0 = coarse_rms_0(ch_2 - 1U, j_glob_2, l_5, _S17);
            if(s_ref_0 > 9.99999997475242708e-07)
            {
                uint _S38 = is_odd_0 * 2U;
                out_z_0 = rho_0 * (s_target_0 / s_ref_0) * vec2(refOrScafW_0._data[uint(baseC_1 + _S38 * _S14 + _S13)], refOrScafW_0._data[uint(baseC_1 + (_S38 + 1U) * _S14 + _S13)]) + _S27 * syn_z_0;
            }
            else
            {
                out_z_0 = syn_z_0;
            }
        }
        else
        {
            out_z_0 = syn_z_0;
        }
        uint _S39 = is_odd_0 * 2U;
        childW_0._data[uint(baseC_1 + _S39 * _S14 + _S13)] = out_z_0.x;
        childW_0._data[uint(baseC_1 + (_S39 + 1U) * _S14 + _S13)] = out_z_0.y;
        l_5 = l_5 + 1U;
    }
    return;
}

