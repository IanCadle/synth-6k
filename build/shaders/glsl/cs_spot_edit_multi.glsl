#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct SpotMultiCfg_0
{
    vec4 p0_0;
    vec4 p1_0;
    vec4 p2_0;
    vec4 p3_0;
    vec4 p4_0;
    vec4 p5_0;
    vec4 p6_0;
    vec4 p7_0;
};

layout(binding = 0)
layout(std140) uniform block_SpotMultiCfg_0
{
    vec4 p0_0;
    vec4 p1_0;
    vec4 p2_0;
    vec4 p3_0;
    vec4 p4_0;
    vec4 p5_0;
    vec4 p6_0;
    vec4 p7_0;
}u_m_0;
layout(std430, binding = 5) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} segs_0;
layout(binding = 1)
uniform texture2D inTex0_0;

layout(binding = 2)
uniform texture2D inTex1_0;

layout(rgba8)
writeonly
layout(binding = 3)
uniform image2D outTex0_0;

layout(rgba8)
writeonly
layout(binding = 4)
uniform image2D outTex1_0;

float spm_seg_dist_0(vec2 p_0, vec2 a_0, vec2 b_0, vec2 texDim_0, bool doWrap_0)
{
    vec2 pa_0 = p_0 - a_0;
    vec2 ba_0 = b_0 - a_0;
    vec2 ba_1;
    vec2 pa_1;
    if(doWrap_0)
    {
        vec2 pa_2 = pa_0 - round(pa_0 / texDim_0) * texDim_0;
        ba_1 = ba_0 - round(ba_0 / texDim_0) * texDim_0;
        pa_1 = pa_2;
    }
    else
    {
        ba_1 = ba_0;
        pa_1 = pa_0;
    }
    float b2_0 = dot(ba_1, ba_1);
    if(b2_0 > 9.9999997473787516e-05)
    {
        return length(pa_1 - ba_1 * clamp(dot(pa_1, ba_1) / b2_0, 0.0, 1.0));
    }
    return length(pa_1);
}

float spm_multi_dist_0(vec2 p_1, vec2 texDim_1, bool doWrap_1, uint segCount_0)
{
    float best_0 = 1.00000002004087734e+20;
    uint k_0 = 0U;
    for(;;)
    {
        if(k_0 < segCount_0)
        {
        }
        else
        {
            break;
        }
        vec4 seg_0 = segs_0._data[uint(k_0)];
        float _S1 = min(best_0, spm_seg_dist_0(p_1, seg_0.xy, seg_0.zw, texDim_1, doWrap_1));
        uint _S2 = k_0 + 1U;
        best_0 = _S1;
        k_0 = _S2;
    }
    return best_0;
}

float spm_height_profile_0(float d_0, float radius_0, float heightDelta_0, float rimStrength_0)
{
    float u_0 = d_0 / max(radius_0, 1.0);
    if(u_0 >= 1.3500000238418579)
    {
        return 0.0;
    }
    float core_0 = 1.0 - smoothstep(0.0, 1.0, u_0);
    float core_1 = core_0 * core_0 * (3.0 - 2.0 * core_0);
    bool _S3;
    if(rimStrength_0 > 9.9999997473787516e-05)
    {
        _S3 = heightDelta_0 < 0.0;
    }
    else
    {
        _S3 = false;
    }
    float rim_0;
    if(_S3)
    {
        float bell_0 = sin(clamp((u_0 - 0.72000002861022949) / 0.62999999523162842, 0.0, 1.0) * 3.1415927410125732);
        rim_0 = - heightDelta_0 * rimStrength_0 * bell_0 * bell_0;
    }
    else
    {
        rim_0 = 0.0;
    }
    return heightDelta_0 * core_1 + rim_0;
}

vec3 srgb_to_linear_0(vec3 s_in_0)
{
    vec3 s_0 = clamp(s_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_0 = pow(max((s_0 + 0.054999999701976776) / 1.0549999475479126, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(2.4000000953674316, 2.4000000953674316, 2.4000000953674316));
    vec3 lo_0 = s_0 / 12.920000076293945;
    float _S4;
    if((s_0.x) <= 0.040449999272823334)
    {
        _S4 = lo_0.x;
    }
    else
    {
        _S4 = hi_0.x;
    }
    float _S5;
    if((s_0.y) <= 0.040449999272823334)
    {
        _S5 = lo_0.y;
    }
    else
    {
        _S5 = hi_0.y;
    }
    float _S6;
    if((s_0.z) <= 0.040449999272823334)
    {
        _S6 = lo_0.z;
    }
    else
    {
        _S6 = hi_0.z;
    }
    return vec3(_S4, _S5, _S6);
}

vec3 km_coating_0(vec3 R_sub_0, vec3 Kc_0, vec3 Sc_0, float dc_0)
{
    float _S7 = max(dc_0, 0.0);
    if(_S7 <= 9.9999997473787516e-06)
    {
        return clamp(R_sub_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    }
    vec3 _S8 = max(Sc_0, vec3(9.9999997473787516e-05, 9.9999997473787516e-05, 9.9999997473787516e-05));
    const vec3 _S9 = vec3(1.0, 1.0, 1.0);
    const vec3 _S10 = vec3(0.0, 0.0, 0.0);
    vec3 a_1 = _S9 + max(Kc_0, _S10) / _S8;
    vec3 b_1 = sqrt(max(a_1 * a_1 - _S9, vec3(9.99999993922529029e-09, 9.99999993922529029e-09, 9.99999993922529029e-09)));
    vec3 ex_0 = exp(-2.0 * b_1 * _S8 * _S7);
    vec3 _S11 = max(_S9 - ex_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07));
    vec3 one_p_ex_0 = _S9 + ex_0;
    return clamp(((_S9 - R_sub_0 * a_1) * _S11 + R_sub_0 * b_1 * one_p_ex_0) / max((a_1 - R_sub_0) * _S11 + b_1 * one_p_ex_0, vec3(9.99999997475242708e-07, 9.99999997475242708e-07, 9.99999997475242708e-07)), _S10, _S9);
}

vec3 lekner_dorf_wet_0(vec3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, vec3 kappa_w_0, float h_film_0)
{
    float W_0 = clamp(W_in_0, 0.0, 1.0);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0, 0.94999998807907104);
    const vec3 _S12 = vec3(0.0, 0.0, 0.0);
    const vec3 _S13 = vec3(1.0, 1.0, 1.0);
    vec3 R0_0 = clamp(R_dry_0, _S12, _S13);
    return clamp((1.0 - W_0 * clamp(R_ext_0, 0.0, 0.25)) * (1.0 - r_i_0) * R0_0 / max(_S13 - r_i_0 * R0_0, vec3(9.99999997475242708e-07, 9.99999997475242708e-07, 9.99999997475242708e-07)) * exp(-2.0 * max(kappa_w_0, _S12) * max(h_film_0, 0.0) * W_0), _S12, R0_0);
}

vec3 linear_to_srgb_0(vec3 c_in_0)
{
    vec3 c_0 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_0 * 12.920000076293945;
    float _S14;
    if((c_0.x) <= 0.0031308000907301903)
    {
        _S14 = lo_1.x;
    }
    else
    {
        _S14 = hi_1.x;
    }
    float _S15;
    if((c_0.y) <= 0.0031308000907301903)
    {
        _S15 = lo_1.y;
    }
    else
    {
        _S15 = hi_1.y;
    }
    float _S16;
    if((c_0.z) <= 0.0031308000907301903)
    {
        _S16 = lo_1.z;
    }
    else
    {
        _S16 = hi_1.z;
    }
    return vec3(_S14, _S15, _S16);
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint dirtyX_0 = uint(max(u_m_0.p3_0.x, 0.0));
    uint dirtyY_0 = uint(max(u_m_0.p3_0.y, 0.0));
    uint dirtyH_0 = uint(max(u_m_0.p3_0.w, 0.0));
    bool _S17;
    if((gl_GlobalInvocationID.x) >= uint(max(u_m_0.p3_0.z, 0.0)))
    {
        _S17 = true;
    }
    else
    {
        _S17 = (gl_GlobalInvocationID.y) >= dirtyH_0;
    }
    if(_S17)
    {
        return;
    }
    uint texW_0 = uint(max(u_m_0.p4_0.x, 1.0));
    uint texH_0 = uint(max(u_m_0.p4_0.y, 1.0));
    uint px_0 = dirtyX_0 + gl_GlobalInvocationID.x;
    uint py_0 = dirtyY_0 + gl_GlobalInvocationID.y;
    if(px_0 >= texW_0)
    {
        _S17 = true;
    }
    else
    {
        _S17 = py_0 >= texH_0;
    }
    if(_S17)
    {
        return;
    }
    uint segCount_1 = uint(max(u_m_0.p0_0.x, 1.0));
    bool doWrap_2 = (u_m_0.p4_0.z) > 0.5;
    vec2 texDim_2 = vec2(float(texW_0), float(texH_0));
    vec2 pos_0 = vec2(float(px_0) + 0.5, float(py_0) + 0.5);
    float _S18 = max(u_m_0.p1_0.x, 1.0);
    float heightDelta_1 = u_m_0.p1_0.y;
    float wetAmt_0 = clamp(u_m_0.p1_0.z, 0.0, 1.0);
    float patAmt_0 = clamp(u_m_0.p1_0.w, 0.0, 1.0);
    float wearAmt_0 = clamp(u_m_0.p2_0.x, 0.0, 1.0);
    float rimStr_0 = clamp(u_m_0.p2_0.y, 0.0, 1.0);
    float _S19 = max(u_m_0.p2_0.z, 0.0);
    float dC_0 = spm_multi_dist_0(pos_0, texDim_2, doWrap_2, segCount_1);
    float u_1 = dC_0 / _S18;
    ivec3 _S20 = ivec3(int(px_0), int(py_0), 0);
    vec4 t0_0 = (texelFetch((inTex0_0), ((_S20)).xy, ((_S20)).z));
    vec4 t1_0 = (texelFetch((inTex1_0), ((_S20)).xy, ((_S20)).z));
    if(u_1 >= 1.3799999952316284)
    {
        imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), t0_0);
        imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), t1_0);
        return;
    }
    float dhC_0 = spm_height_profile_0(dC_0, _S18, heightDelta_1, rimStr_0);
    float wetMask_0 = 1.0 - smoothstep(0.15000000596046448, 1.0499999523162842, u_1);
    float wetMask_1 = wetMask_0 * wetMask_0 * (3.0 - 2.0 * wetMask_0);
    vec3 alb_0 = srgb_to_linear_0(t0_0.xyz);
    float rgh_0 = clamp(t0_0.w, 0.045000001788139343, 0.99000000953674316);
    vec2 nxy0_0 = t1_0.xy * 2.0 - 1.0;
    vec3 nrm_0 = normalize(vec3(nxy0_0, sqrt(max(1.0 - dot(nxy0_0, nxy0_0), 0.0024999999441206455))));
    float ao_0 = clamp(t1_0.z, 0.0, 1.0);
    float h_0 = clamp(t1_0.w + dhC_0, 0.0, 1.0);
    float ao_1;
    if(dhC_0 < -9.9999997473787516e-05)
    {
        ao_1 = clamp(ao_0 * (1.0 + dhC_0 * 0.44999998807907104), 0.11999999731779099, 1.0);
    }
    else
    {
        ao_1 = ao_0;
    }
    if((abs(heightDelta_1)) > 9.9999997473787516e-06)
    {
        _S17 = _S19 > 9.9999997473787516e-06;
    }
    else
    {
        _S17 = false;
    }
    vec3 nrm_1;
    if(_S17)
    {
        const vec2 _S21 = vec2(1.0, 0.0);
        const vec2 _S22 = vec2(0.0, 1.0);
        vec2 nxy_0 = nrm_0.xy + vec2(- ((spm_height_profile_0(spm_multi_dist_0(pos_0 + _S21, texDim_2, doWrap_2, segCount_1), _S18, heightDelta_1, rimStr_0) - spm_height_profile_0(spm_multi_dist_0(pos_0 - _S21, texDim_2, doWrap_2, segCount_1), _S18, heightDelta_1, rimStr_0)) * 0.5), - ((spm_height_profile_0(spm_multi_dist_0(pos_0 + _S22, texDim_2, doWrap_2, segCount_1), _S18, heightDelta_1, rimStr_0) - spm_height_profile_0(spm_multi_dist_0(pos_0 - _S22, texDim_2, doWrap_2, segCount_1), _S18, heightDelta_1, rimStr_0)) * 0.5)) * (_S19 * _S18 * 0.34999999403953552);
        float l_0 = length(nxy_0);
        vec2 nxy_1;
        if(l_0 > 0.93999999761581421)
        {
            nxy_1 = nxy_0 * (0.93999999761581421 / max(l_0, 9.99999997475242708e-07));
        }
        else
        {
            nxy_1 = nxy_0;
        }
        nrm_1 = normalize(vec3(nxy_1, sqrt(max(1.0 - dot(nxy_1, nxy_1), 0.0024999999441206455))));
    }
    else
    {
        nrm_1 = nrm_0;
    }
    if(wetMask_1 > 9.9999997473787516e-05)
    {
        if(wetAmt_0 > 9.9999997473787516e-05)
        {
            _S17 = true;
        }
        else
        {
            _S17 = patAmt_0 > 9.9999997473787516e-05;
        }
        if(_S17)
        {
            _S17 = true;
        }
        else
        {
            _S17 = wearAmt_0 > 9.9999997473787516e-05;
        }
    }
    else
    {
        _S17 = false;
    }
    float rgh_1;
    vec3 alb_1;
    if(_S17)
    {
        float wWear_0 = clamp(wearAmt_0 * wetMask_1, 0.0, 1.0);
        if(wWear_0 > 9.9999997473787516e-05)
        {
            float wMask_0 = wWear_0 * (smoothstep(0.55000001192092896, 0.89999997615814209, h_0) * smoothstep(0.60000002384185791, 0.92000001668930054, ao_1));
            float _S23 = clamp(rgh_0 - 0.23999999463558197 * wMask_0, 0.045000001788139343, 0.98000001907348633);
            alb_1 = clamp(alb_0 * (1.0 + 0.25 * wMask_0), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
            rgh_1 = _S23;
        }
        else
        {
            alb_1 = alb_0;
            rgh_1 = rgh_0;
        }
        float wPat_0 = clamp(patAmt_0 * wetMask_1, 0.0, 1.0);
        if(wPat_0 > 9.9999997473787516e-05)
        {
            float dCoat_0 = wPat_0 * max(u_m_0.p5_0.w, 0.5) * smoothstep(0.2199999988079071, 0.85000002384185791, ((1.0 - smoothstep(0.15999999642372131, 0.56000000238418579, h_0)) * 0.64999997615814209 + (1.0 - smoothstep(0.30000001192092896, 0.86000001430511475, ao_1)) * 0.85000002384185791) * 0.94999998807907104);
            float _S24 = clamp(mix(rgh_1, 0.87999999523162842, clamp(dCoat_0 * 0.75, 0.0, 0.85000002384185791)), 0.045000001788139343, 0.98000001907348633);
            alb_1 = km_coating_0(alb_1, u_m_0.p5_0.xyz, u_m_0.p6_0.xyz, dCoat_0);
            rgh_1 = _S24;
        }
        else
        {
        }
        float wWet_0 = clamp(wetAmt_0 * wetMask_1, 0.0, 1.0);
        if(wWet_0 > 9.9999997473787516e-05)
        {
            float wp_0 = clamp(wWet_0 * (1.3500000238418579 - 0.5 * h_0), 0.0, 1.0);
            vec3 _S25 = mix(alb_1, lekner_dorf_wet_0(alb_1, wp_0, 0.020059000700712204, 0.57999998331069946, vec3(0.029999999329447746, 0.05000000074505806, 0.10000000149011612), 0.15000000596046448), vec3(smoothstep(0.0, 0.34999999403953552, wp_0)));
            float _S26 = max(smoothstep(0.18000000715255737, 0.92000001668930054, wp_0) * 0.55000001192092896, smoothstep(h_0 - 0.039999999105930328, h_0 + 0.039999999105930328, 0.85000002384185791 * wWet_0 * wWet_0));
            vec2 nFlat_0 = mix(nrm_1.xy, vec2(0.0, 0.0), vec2(_S26));
            vec3 _S27 = normalize(vec3(nFlat_0, sqrt(max(1.0 - dot(nFlat_0, nFlat_0), 0.0024999999441206455))));
            float _S28 = mix(ao_1, 1.0 - (1.0 - ao_1) * 0.64999997615814209, _S26);
            rgh_1 = clamp(mix(rgh_1, 0.028000000864267349, _S26), 0.02500000037252903, 0.98000001907348633);
            alb_1 = _S25;
            nrm_1 = _S27;
            ao_1 = _S28;
        }
        else
        {
        }
        rgh_1 = clamp(rgh_1 + u_m_0.p6_0.w * wetMask_1, 0.02500000037252903, 0.98000001907348633);
    }
    else
    {
        alb_1 = alb_0;
        rgh_1 = rgh_0;
    }
    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(linear_to_srgb_0(alb_1), rgh_1));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nrm_1.x, 0.5 + 0.5 * nrm_1.y, ao_1, h_0));
    return;
}

