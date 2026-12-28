#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;

#line 99 0
layout(binding = 1)
uniform texture2D inTex0_0;


#line 87
struct S6kLivingUniform_0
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


#line 98
layout(binding = 0)
layout(std140) uniform block_S6kLivingUniform_0
{
    vec4 p0_0;
    vec4 p1_0;
    vec4 p2_0;
    vec4 p3_0;
    vec4 p4_0;
    vec4 p5_0;
    vec4 p6_0;
    vec4 p7_0;
}u_live_0;

#line 100
layout(binding = 2)
uniform texture2D inTex1_0;


#line 101
layout(rgba8)
writeonly
layout(binding = 3)
uniform image2D outTex0_0;


#line 102
layout(rgba8)
writeonly
layout(binding = 4)
uniform image2D outTex1_0;


#line 235 1
vec3 srgb_to_linear_0(vec3 s_in_0)
{

#line 236
    vec3 s_0 = clamp(s_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_0 = pow(max((s_0 + 0.054999999701976776) / 1.0549999475479126, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(2.4000000953674316, 2.4000000953674316, 2.4000000953674316));
    vec3 lo_0 = s_0 / 12.920000076293945;

#line 238
    float _S1;
    if((s_0.x) <= 0.040449999272823334)
    {

#line 239
        _S1 = lo_0.x;

#line 239
    }
    else
    {

#line 239
        _S1 = hi_0.x;

#line 239
    }

#line 239
    float _S2;
    if((s_0.y) <= 0.040449999272823334)
    {

#line 240
        _S2 = lo_0.y;

#line 240
    }
    else
    {

#line 240
        _S2 = hi_0.y;

#line 240
    }

#line 240
    float _S3;
    if((s_0.z) <= 0.040449999272823334)
    {

#line 241
        _S3 = lo_0.z;

#line 241
    }
    else
    {

#line 241
        _S3 = hi_0.z;

#line 241
    }

#line 239
    return vec3(_S1, _S2, _S3);
}


#line 18 0
struct S6kSample_0
{
    vec3 albedo_0;
    float roughness_0;
    vec3 normalTS_0;
    float ao_0;
    float height_0;
};


#line 26
S6kSample_0 unpack_s6k_texels_0(vec4 t0_0, vec4 t1_0)
{

#line 27
    S6kSample_0 s_1;
    s_1.albedo_0 = srgb_to_linear_0(t0_0.xyz);
    s_1.roughness_0 = clamp(t0_0.w, 0.045000001788139343, 0.99000000953674316);
    vec2 nxy_0 = t1_0.xy * 2.0 - 1.0;

    s_1.normalTS_0 = normalize(vec3(nxy_0.x, nxy_0.y, sqrt(max(1.0 - dot(nxy_0, nxy_0), 0.0024999999441206455))));
    s_1.ao_0 = clamp(t1_0.z, 0.0, 1.0);
    s_1.height_0 = clamp(t1_0.w, 0.0, 1.0);
    return s_1;
}


#line 181 1
vec3 km_coating_0(vec3 R_sub_0, vec3 Kc_0, vec3 Sc_0, float dc_0)
{

#line 182
    float _S4 = max(dc_0, 0.0);
    if(_S4 <= 9.9999997473787516e-06)
    {

#line 183
        return clamp(R_sub_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    }

#line 184
    vec3 _S5 = max(Sc_0, vec3(9.9999997473787516e-05, 9.9999997473787516e-05, 9.9999997473787516e-05));
    const vec3 _S6 = vec3(1.0, 1.0, 1.0);

#line 185
    const vec3 _S7 = vec3(0.0, 0.0, 0.0);

#line 185
    vec3 a_0 = _S6 + max(Kc_0, _S7) / _S5;
    vec3 b_0 = sqrt(max(a_0 * a_0 - _S6, vec3(9.99999993922529029e-09, 9.99999993922529029e-09, 9.99999993922529029e-09)));
    vec3 ex_0 = exp(-2.0 * b_0 * _S5 * _S4);
    vec3 _S8 = max(_S6 - ex_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07));
    vec3 one_p_ex_0 = _S6 + ex_0;


    return clamp(((_S6 - R_sub_0 * a_0) * _S8 + R_sub_0 * b_0 * one_p_ex_0) / max((a_0 - R_sub_0) * _S8 + b_0 * one_p_ex_0, vec3(9.99999997475242708e-07, 9.99999997475242708e-07, 9.99999997475242708e-07)), _S7, _S6);
}

vec3 lekner_dorf_wet_0(vec3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, vec3 kappa_w_0, float h_film_0)
{

#line 196
    float W_0 = clamp(W_in_0, 0.0, 1.0);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0, 0.94999998807907104);

    const vec3 _S9 = vec3(0.0, 0.0, 0.0);

#line 199
    const vec3 _S10 = vec3(1.0, 1.0, 1.0);

#line 199
    vec3 R0_0 = clamp(R_dry_0, _S9, _S10);


    return clamp((1.0 - W_0 * clamp(R_ext_0, 0.0, 0.25)) * (1.0 - r_i_0) * R0_0 / max(_S10 - r_i_0 * R0_0, vec3(9.99999997475242708e-07, 9.99999997475242708e-07, 9.99999997475242708e-07)) * exp(-2.0 * max(kappa_w_0, _S9) * max(h_film_0, 0.0) * W_0), _S9, R0_0);
}


#line 11 0
struct S6kLiveParams_0
{
    vec4 wetPatinaWearRgh_0;
    vec4 coatKcDepth_0;
    vec4 coatScMeanRgh_0;
    vec4 meanAlbNonTile_0;
};


#line 39
S6kSample_0 apply_s6k_living_material_0(S6kSample_0 m_0, S6kLiveParams_0 lp_0, float worldUpDot_0)
{

#line 40
    S6kSample_0 o_0 = m_0;


    float wear_0 = clamp(lp_0.wetPatinaWearRgh_0.z, 0.0, 1.0);
    if(wear_0 > 9.9999997473787516e-05)
    {
        float wMask_0 = wear_0 * (smoothstep(0.55000001192092896, 0.89999997615814209, o_0.height_0) * smoothstep(0.60000002384185791, 0.92000001668930054, o_0.ao_0));
        o_0.albedo_0 = clamp(o_0.albedo_0 * (1.0 + 0.25 * wMask_0), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
        o_0.roughness_0 = clamp(o_0.roughness_0 - 0.23999999463558197 * wMask_0, 0.045000001788139343, 0.98000001907348633);

#line 44
    }

#line 52
    float pat_0 = clamp(lp_0.wetPatinaWearRgh_0.y, 0.0, 1.0);
    if(pat_0 > 9.9999997473787516e-05)
    {

        float dCoat_0 = pat_0 * max(lp_0.coatKcDepth_0.w, 0.5) * smoothstep(0.2199999988079071, 0.85000002384185791, (smoothstep(0.56000000238418579, 0.15999999642372131, o_0.height_0) * 0.64999997615814209 + smoothstep(0.86000001430511475, 0.30000001192092896, o_0.ao_0) * 0.85000002384185791) * (0.5 + 0.5 * max(worldUpDot_0, 0.0)));
        o_0.albedo_0 = km_coating_0(o_0.albedo_0, lp_0.coatKcDepth_0.xyz, lp_0.coatScMeanRgh_0.xyz, dCoat_0);
        o_0.roughness_0 = clamp(mix(o_0.roughness_0, 0.87999999523162842, clamp(dCoat_0 * 0.75, 0.0, 0.85000002384185791)), 0.045000001788139343, 0.98000001907348633);

#line 53
    }

#line 62
    float w_0 = clamp(lp_0.wetPatinaWearRgh_0.x, 0.0, 1.0);
    if(w_0 > 9.9999997473787516e-05)
    {

#line 64
        float w_pore_0 = clamp(w_0 * (1.3500000238418579 - 0.5 * o_0.height_0), 0.0, 1.0);

        o_0.albedo_0 = mix(o_0.albedo_0, lekner_dorf_wet_0(o_0.albedo_0, w_pore_0, 0.020059000700712204, 0.57999998331069946, vec3(0.029999999329447746, 0.05000000074505806, 0.10000000149011612), 0.15000000596046448), vec3(smoothstep(0.0, 0.34999999403953552, w_pore_0)));


        float _S11 = max(smoothstep(0.18000000715255737, 0.92000001668930054, w_pore_0) * 0.55000001192092896, smoothstep(o_0.height_0 - 0.039999999105930328, o_0.height_0 + 0.039999999105930328, 0.85000002384185791 * w_0 * w_0));
        o_0.roughness_0 = clamp(mix(o_0.roughness_0, 0.028000000864267349, _S11), 0.02500000037252903, 0.98000001907348633);
        vec2 nFlat_0 = mix(o_0.normalTS_0.xy, vec2(0.0, 0.0), vec2(_S11));
        o_0.normalTS_0 = normalize(vec3(nFlat_0, sqrt(max(1.0 - dot(nFlat_0, nFlat_0), 0.0024999999441206455))));
        o_0.ao_0 = mix(o_0.ao_0, 1.0 - (1.0 - o_0.ao_0) * 0.64999997615814209, _S11);

#line 63
    }

#line 77
    o_0.roughness_0 = clamp(o_0.roughness_0 + lp_0.wetPatinaWearRgh_0.w, 0.02500000037252903, 0.98000001907348633);
    return o_0;
}


#line 226 1
vec3 linear_to_srgb_0(vec3 c_in_0)
{

#line 227
    vec3 c_0 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_0 * 12.920000076293945;

#line 229
    float _S12;
    if((c_0.x) <= 0.0031308000907301903)
    {

#line 230
        _S12 = lo_1.x;

#line 230
    }
    else
    {

#line 230
        _S12 = hi_1.x;

#line 230
    }

#line 230
    float _S13;
    if((c_0.y) <= 0.0031308000907301903)
    {

#line 231
        _S13 = lo_1.y;

#line 231
    }
    else
    {

#line 231
        _S13 = hi_1.y;

#line 231
    }

#line 231
    float _S14;
    if((c_0.z) <= 0.0031308000907301903)
    {

#line 232
        _S14 = lo_1.z;

#line 232
    }
    else
    {

#line 232
        _S14 = hi_1.z;

#line 232
    }

#line 230
    return vec3(_S12, _S13, _S14);
}


#line 106 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 107
    uint w_1;

#line 107
    uint h_0;
    ((w_1) = textureSize((inTex0_0), 0).x), ((h_0) = textureSize((inTex0_0), 0).y);

#line 108
    bool _S15;
    if((gl_GlobalInvocationID.x) >= w_1)
    {

#line 109
        _S15 = true;

#line 109
    }
    else
    {

#line 109
        _S15 = (gl_GlobalInvocationID.y) >= h_0;

#line 109
    }

#line 109
    if(_S15)
    {

#line 109
        return;
    }

#line 110
    S6kLiveParams_0 lp_1;
    lp_1.wetPatinaWearRgh_0 = u_live_0.p0_0;
    lp_1.coatKcDepth_0 = u_live_0.p1_0;
    lp_1.coatScMeanRgh_0 = u_live_0.p2_0;
    lp_1.meanAlbNonTile_0 = u_live_0.p3_0;
    ivec3 _S16 = ivec3(ivec2(gl_GlobalInvocationID.xy), 0);
    ivec3 _S17 = ivec3(ivec2(gl_GlobalInvocationID.xy), 0);

    S6kSample_0 m_1 = apply_s6k_living_material_0(unpack_s6k_texels_0((texelFetch((inTex0_0), ((_S16)).xy, ((_S16)).z)), (texelFetch((inTex1_0), ((_S17)).xy, ((_S17)).z))), lp_1, 0.85000002384185791);
    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(linear_to_srgb_0(m_1.albedo_0), m_1.roughness_0));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * m_1.normalTS_0.x, 0.5 + 0.5 * m_1.normalTS_0.y, m_1.ao_0, m_1.height_0));
    return;
}

