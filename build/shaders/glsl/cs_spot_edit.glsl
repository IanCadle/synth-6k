#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;

#line 87 0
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

#line 99
layout(binding = 1)
uniform texture2D inTex0_0;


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


#line 127
float spot_signed_dist_0(vec2 p_0, vec2 a_0, vec2 b_0, float isCapsule_0, vec2 texDim_0, bool doWrap_0)
{

#line 128
    vec2 pa_0 = p_0 - a_0;
    vec2 ba_0 = b_0 - a_0;

#line 129
    vec2 ba_1;

#line 129
    vec2 pa_1;
    if(doWrap_0)
    {

#line 131
        vec2 pa_2 = pa_0 - round(pa_0 / texDim_0) * texDim_0;

#line 131
        ba_1 = ba_0 - round(ba_0 / texDim_0) * texDim_0;

#line 131
        pa_1 = pa_2;

#line 130
    }
    else
    {

#line 130
        ba_1 = ba_0;

#line 130
        pa_1 = pa_0;

#line 130
    }

#line 130
    bool _S1;



    if(isCapsule_0 > 0.5)
    {

#line 134
        _S1 = (dot(ba_1, ba_1)) > 9.9999997473787516e-05;

#line 134
    }
    else
    {

#line 134
        _S1 = false;

#line 134
    }

#line 134
    if(_S1)
    {
        return length(pa_1 - ba_1 * clamp(dot(pa_1, ba_1) / dot(ba_1, ba_1), 0.0, 1.0));
    }
    return length(pa_1);
}

float spot_height_profile_0(float d_0, float radius_0, float heightDelta_0, float rimStrength_0)
{

#line 142
    float u_0 = d_0 / max(radius_0, 1.0);
    if(u_0 >= 1.3500000238418579)
    {

#line 143
        return 0.0;
    }
    float core_0 = 1.0 - smoothstep(0.0, 1.0, u_0);
    float core_1 = core_0 * core_0 * (3.0 - 2.0 * core_0);

#line 146
    bool _S2;

    if(rimStrength_0 > 9.9999997473787516e-05)
    {

#line 148
        _S2 = heightDelta_0 < 0.0;

#line 148
    }
    else
    {

#line 148
        _S2 = false;

#line 148
    }

#line 148
    float rim_0;

#line 148
    if(_S2)
    {
        float bell_0 = sin(clamp((u_0 - 0.72000002861022949) / 0.62999999523162842, 0.0, 1.0) * 3.1415927410125732);

#line 150
        rim_0 = - heightDelta_0 * rimStrength_0 * bell_0 * bell_0;

#line 148
    }
    else
    {

#line 148
        rim_0 = 0.0;

#line 148
    }

#line 153
    return heightDelta_0 * core_1 + rim_0;
}


#line 235 1
vec3 srgb_to_linear_0(vec3 s_in_0)
{

#line 236
    vec3 s_0 = clamp(s_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_0 = pow(max((s_0 + 0.054999999701976776) / 1.0549999475479126, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(2.4000000953674316, 2.4000000953674316, 2.4000000953674316));
    vec3 lo_0 = s_0 / 12.920000076293945;

#line 238
    float _S3;
    if((s_0.x) <= 0.040449999272823334)
    {

#line 239
        _S3 = lo_0.x;

#line 239
    }
    else
    {

#line 239
        _S3 = hi_0.x;

#line 239
    }

#line 239
    float _S4;
    if((s_0.y) <= 0.040449999272823334)
    {

#line 240
        _S4 = lo_0.y;

#line 240
    }
    else
    {

#line 240
        _S4 = hi_0.y;

#line 240
    }

#line 240
    float _S5;
    if((s_0.z) <= 0.040449999272823334)
    {

#line 241
        _S5 = lo_0.z;

#line 241
    }
    else
    {

#line 241
        _S5 = hi_0.z;

#line 241
    }

#line 239
    return vec3(_S3, _S4, _S5);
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
    float _S6 = max(dc_0, 0.0);
    if(_S6 <= 9.9999997473787516e-06)
    {

#line 183
        return clamp(R_sub_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    }

#line 184
    vec3 _S7 = max(Sc_0, vec3(9.9999997473787516e-05, 9.9999997473787516e-05, 9.9999997473787516e-05));
    const vec3 _S8 = vec3(1.0, 1.0, 1.0);

#line 185
    const vec3 _S9 = vec3(0.0, 0.0, 0.0);

#line 185
    vec3 a_1 = _S8 + max(Kc_0, _S9) / _S7;
    vec3 b_1 = sqrt(max(a_1 * a_1 - _S8, vec3(9.99999993922529029e-09, 9.99999993922529029e-09, 9.99999993922529029e-09)));
    vec3 ex_0 = exp(-2.0 * b_1 * _S7 * _S6);
    vec3 _S10 = max(_S8 - ex_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07));
    vec3 one_p_ex_0 = _S8 + ex_0;


    return clamp(((_S8 - R_sub_0 * a_1) * _S10 + R_sub_0 * b_1 * one_p_ex_0) / max((a_1 - R_sub_0) * _S10 + b_1 * one_p_ex_0, vec3(9.99999997475242708e-07, 9.99999997475242708e-07, 9.99999997475242708e-07)), _S9, _S8);
}

vec3 lekner_dorf_wet_0(vec3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, vec3 kappa_w_0, float h_film_0)
{

#line 196
    float W_0 = clamp(W_in_0, 0.0, 1.0);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0, 0.94999998807907104);

    const vec3 _S11 = vec3(0.0, 0.0, 0.0);

#line 199
    const vec3 _S12 = vec3(1.0, 1.0, 1.0);

#line 199
    vec3 R0_0 = clamp(R_dry_0, _S11, _S12);


    return clamp((1.0 - W_0 * clamp(R_ext_0, 0.0, 0.25)) * (1.0 - r_i_0) * R0_0 / max(_S12 - r_i_0 * R0_0, vec3(9.99999997475242708e-07, 9.99999997475242708e-07, 9.99999997475242708e-07)) * exp(-2.0 * max(kappa_w_0, _S11) * max(h_film_0, 0.0) * W_0), _S11, R0_0);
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


        float _S13 = max(smoothstep(0.18000000715255737, 0.92000001668930054, w_pore_0) * 0.55000001192092896, smoothstep(o_0.height_0 - 0.039999999105930328, o_0.height_0 + 0.039999999105930328, 0.85000002384185791 * w_0 * w_0));
        o_0.roughness_0 = clamp(mix(o_0.roughness_0, 0.028000000864267349, _S13), 0.02500000037252903, 0.98000001907348633);
        vec2 nFlat_0 = mix(o_0.normalTS_0.xy, vec2(0.0, 0.0), vec2(_S13));
        o_0.normalTS_0 = normalize(vec3(nFlat_0, sqrt(max(1.0 - dot(nFlat_0, nFlat_0), 0.0024999999441206455))));
        o_0.ao_0 = mix(o_0.ao_0, 1.0 - (1.0 - o_0.ao_0) * 0.64999997615814209, _S13);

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
    float _S14;
    if((c_0.x) <= 0.0031308000907301903)
    {

#line 230
        _S14 = lo_1.x;

#line 230
    }
    else
    {

#line 230
        _S14 = hi_1.x;

#line 230
    }

#line 230
    float _S15;
    if((c_0.y) <= 0.0031308000907301903)
    {

#line 231
        _S15 = lo_1.y;

#line 231
    }
    else
    {

#line 231
        _S15 = hi_1.y;

#line 231
    }

#line 231
    float _S16;
    if((c_0.z) <= 0.0031308000907301903)
    {

#line 232
        _S16 = lo_1.z;

#line 232
    }
    else
    {

#line 232
        _S16 = hi_1.z;

#line 232
    }

#line 230
    return vec3(_S14, _S15, _S16);
}


#line 158 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 159
    uint dirtyX_0 = uint(max(u_live_0.p3_0.x, 0.0));
    uint dirtyY_0 = uint(max(u_live_0.p3_0.y, 0.0));

    uint dirtyH_0 = uint(max(u_live_0.p3_0.w, 0.0));

#line 162
    bool _S17;
    if((gl_GlobalInvocationID.x) >= uint(max(u_live_0.p3_0.z, 0.0)))
    {

#line 163
        _S17 = true;

#line 163
    }
    else
    {

#line 163
        _S17 = (gl_GlobalInvocationID.y) >= dirtyH_0;

#line 163
    }

#line 163
    if(_S17)
    {

#line 163
        return;
    }
    uint texW_0 = uint(max(u_live_0.p4_0.x, 1.0));
    uint texH_0 = uint(max(u_live_0.p4_0.y, 1.0));
    uint px_0 = dirtyX_0 + gl_GlobalInvocationID.x;
    uint py_0 = dirtyY_0 + gl_GlobalInvocationID.y;
    if(px_0 >= texW_0)
    {

#line 169
        _S17 = true;

#line 169
    }
    else
    {

#line 169
        _S17 = py_0 >= texH_0;

#line 169
    }

#line 169
    if(_S17)
    {

#line 169
        return;
    }
    bool doWrap_1 = (u_live_0.p4_0.z) > 0.5;
    vec2 texDim_1 = vec2(float(texW_0), float(texH_0));
    vec2 pos_0 = vec2(float(px_0) + 0.5, float(py_0) + 0.5);
    vec2 a_2 = u_live_0.p0_0.xy;
    vec2 b_2 = u_live_0.p0_0.zw;
    float _S18 = max(u_live_0.p1_0.x, 1.0);
    float heightDelta_1 = u_live_0.p1_0.y;
    float wetAmt_0 = clamp(u_live_0.p1_0.z, 0.0, 1.0);
    float patAmt_0 = clamp(u_live_0.p1_0.w, 0.0, 1.0);
    float wearAmt_0 = clamp(u_live_0.p2_0.x, 0.0, 1.0);
    float rimStr_0 = clamp(u_live_0.p2_0.y, 0.0, 1.0);
    float _S19 = max(u_live_0.p2_0.z, 0.0);
    float isCap_0 = u_live_0.p2_0.w;

    float dC_0 = spot_signed_dist_0(pos_0, a_2, b_2, isCap_0, texDim_1, doWrap_1);
    float u_1 = dC_0 / _S18;
    ivec3 _S20 = ivec3(int(px_0), int(py_0), 0);

#line 187
    vec4 t0_1 = (texelFetch((inTex0_0), ((_S20)).xy, ((_S20)).z));
    vec4 t1_1 = (texelFetch((inTex1_0), ((_S20)).xy, ((_S20)).z));

    if(u_1 >= 1.3799999952316284)
    {

#line 191
        imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), t0_1);
        imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), t1_1);
        return;
    }

    float dhC_0 = spot_height_profile_0(dC_0, _S18, heightDelta_1, rimStr_0);
    float wetMask_0 = 1.0 - smoothstep(0.15000000596046448, 1.0499999523162842, u_1);
    float wetMask_1 = wetMask_0 * wetMask_0 * (3.0 - 2.0 * wetMask_0);

    S6kSample_0 s_2 = unpack_s6k_texels_0(t0_1, t1_1);
    s_2.height_0 = clamp(s_2.height_0 + dhC_0, 0.0, 1.0);
    if(dhC_0 < -9.9999997473787516e-05)
    {
        s_2.ao_0 = clamp(s_2.ao_0 * (1.0 + dhC_0 * 0.44999998807907104), 0.11999999731779099, 1.0);

#line 202
    }

#line 207
    if((abs(heightDelta_1)) > 9.9999997473787516e-06)
    {

#line 207
        _S17 = _S19 > 9.9999997473787516e-06;

#line 207
    }
    else
    {

#line 207
        _S17 = false;

#line 207
    }

#line 207
    if(_S17)
    {

#line 208
        const vec2 _S21 = vec2(1.0, 0.0);

        const vec2 _S22 = vec2(0.0, 1.0);

#line 215
        vec2 nxy_1 = s_2.normalTS_0.xy + vec2(- ((spot_height_profile_0(spot_signed_dist_0(pos_0 + _S21, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S18, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S21, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S18, heightDelta_1, rimStr_0)) * 0.5), - ((spot_height_profile_0(spot_signed_dist_0(pos_0 + _S22, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S18, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S22, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S18, heightDelta_1, rimStr_0)) * 0.5)) * (_S19 * _S18 * 0.34999999403953552);
        float l_0 = length(nxy_1);

#line 216
        vec2 nxy_2;
        if(l_0 > 0.93999999761581421)
        {

#line 217
            nxy_2 = nxy_1 * (0.93999999761581421 / max(l_0, 9.99999997475242708e-07));

#line 217
        }
        else
        {

#line 217
            nxy_2 = nxy_1;

#line 217
        }
        s_2.normalTS_0 = normalize(vec3(nxy_2, sqrt(max(1.0 - dot(nxy_2, nxy_2), 0.0024999999441206455))));

#line 207
    }

#line 221
    if(wetMask_1 > 9.9999997473787516e-05)
    {

#line 221
        if(wetAmt_0 > 9.9999997473787516e-05)
        {

#line 221
            _S17 = true;

#line 221
        }
        else
        {

#line 221
            _S17 = patAmt_0 > 9.9999997473787516e-05;

#line 221
        }

#line 221
        if(_S17)
        {

#line 221
            _S17 = true;

#line 221
        }
        else
        {

#line 221
            _S17 = wearAmt_0 > 9.9999997473787516e-05;

#line 221
        }

#line 221
    }
    else
    {

#line 221
        _S17 = false;

#line 221
    }

#line 221
    if(_S17)
    {

#line 222
        S6kLiveParams_0 lp_1;
        lp_1.wetPatinaWearRgh_0 = vec4(wetAmt_0 * wetMask_1, patAmt_0 * wetMask_1, wearAmt_0 * wetMask_1, u_live_0.p6_0.w * wetMask_1);
        lp_1.coatKcDepth_0 = u_live_0.p5_0;
        lp_1.coatScMeanRgh_0 = vec4(u_live_0.p6_0.xyz, 0.64999997615814209);
        lp_1.meanAlbNonTile_0 = vec4(0.30000001192092896, 0.30000001192092896, 0.30000001192092896, 0.0);
        s_2 = apply_s6k_living_material_0(s_2, lp_1, 0.89999997615814209);

#line 221
    }

#line 230
    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(linear_to_srgb_0(s_2.albedo_0), s_2.roughness_0));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * s_2.normalTS_0.x, 0.5 + 0.5 * s_2.normalTS_0.y, s_2.ao_0, s_2.height_0));
    return;
}

