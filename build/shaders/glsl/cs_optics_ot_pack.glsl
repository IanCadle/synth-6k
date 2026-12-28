#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;

#line 8 0
struct PackCfg_0
{
    ivec4 origin_0;
    uvec4 params_0;
    uvec4 dstOrg_0;
};

layout(binding = 1)
layout(std140) uniform block_PackCfg_0
{
    ivec4 origin_0;
    uvec4 params_0;
    uvec4 dstOrg_0;
}u_pk_0;

#line 16
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} tileH_0;

#line 17
layout(std430, binding = 3) readonly buffer StructuredBuffer_uint_t_0 {
    uint _data[];
} tileAlbR0_0;

#line 18
layout(std430, binding = 4) readonly buffer StructuredBuffer_uint_t_1 {
    uint _data[];
} tileAlbR1_0;

#line 19
layout(std430, binding = 5) readonly buffer StructuredBuffer_uint_t_2 {
    uint _data[];
} tileExtra_0;

#line 9 1
struct PresetCore_0
{
    vec4  data_0[544];
};


#line 14 0
layout(binding = 0)
layout(std140) uniform block_PresetCore_0
{
    vec4  data_0[544];
}u_preset_0;

layout(std430, binding = 6) readonly buffer StructuredBuffer_uint_t_3 {
    uint _data[];
} tileAoVar_0;

#line 21
layout(std430, binding = 7) readonly buffer StructuredBuffer_vectorx3Cuintx2C2x3E_t_0 {
    uvec2 _data[];
} coarseWeath_0;

#line 22
layout(std430, binding = 8) readonly buffer StructuredBuffer_float_t_1 {
    float _data[];
} u_ultraOt3_0;

#line 23
layout(rgba8)
writeonly
layout(binding = 9)
uniform image2D dstAlbedoRough_0;


#line 24
layout(rgba8)
writeonly
layout(binding = 10)
uniform image2D dstNormalAoHeight_0;


#line 17 1
vec2 unpack2f16_0(uint p_0)
{

#line 18
    return vec2((unpackHalf2x16((p_0 & 65535U)).x), (unpackHalf2x16(((p_0 >> 16U) & 65535U)).x));
}


#line 26 0
float p_f32_0(uint idx_0)
{

#line 27
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}


#line 21 1
int pmod_i32_0(int v_0, int p_1)
{

#line 22
    int r_0 = v_0 % p_1;

#line 22
    int _S1;
    if(r_0 < 0)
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
vec3 km_coating_0(vec3 R_sub_0, vec3 Kc_0, vec3 Sc_0, float dc_0)
{

#line 182
    float _S2 = max(dc_0, 0.0);
    if(_S2 <= 9.9999997473787516e-06)
    {

#line 183
        return clamp(R_sub_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    }

#line 184
    vec3 _S3 = max(Sc_0, vec3(9.9999997473787516e-05, 9.9999997473787516e-05, 9.9999997473787516e-05));
    const vec3 _S4 = vec3(1.0, 1.0, 1.0);

#line 185
    const vec3 _S5 = vec3(0.0, 0.0, 0.0);

#line 185
    vec3 a_0 = _S4 + max(Kc_0, _S5) / _S3;
    vec3 b_0 = sqrt(max(a_0 * a_0 - _S4, vec3(9.99999993922529029e-09, 9.99999993922529029e-09, 9.99999993922529029e-09)));
    vec3 ex_0 = exp(-2.0 * b_0 * _S3 * _S2);
    vec3 _S6 = max(_S4 - ex_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07));
    vec3 one_p_ex_0 = _S4 + ex_0;


    return clamp(((_S4 - R_sub_0 * a_0) * _S6 + R_sub_0 * b_0 * one_p_ex_0) / max((a_0 - R_sub_0) * _S6 + b_0 * one_p_ex_0, vec3(9.99999997475242708e-07, 9.99999997475242708e-07, 9.99999997475242708e-07)), _S5, _S4);
}

vec3 lekner_dorf_wet_0(vec3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, vec3 kappa_w_0, float h_film_0)
{

#line 196
    float W_0 = clamp(W_in_0, 0.0, 1.0);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0, 0.94999998807907104);

    const vec3 _S7 = vec3(0.0, 0.0, 0.0);

#line 199
    const vec3 _S8 = vec3(1.0, 1.0, 1.0);

#line 199
    vec3 R0_0 = clamp(R_dry_0, _S7, _S8);


    return clamp((1.0 - W_0 * clamp(R_ext_0, 0.0, 0.25)) * (1.0 - r_i_0) * R0_0 / max(_S8 - r_i_0 * R0_0, vec3(9.99999997475242708e-07, 9.99999997475242708e-07, 9.99999997475242708e-07)) * exp(-2.0 * max(kappa_w_0, _S7) * max(h_film_0, 0.0) * W_0), _S7, R0_0);
}


#line 244
float cbrt_safe_0(float x_0)
{

#line 245
    return pow(max(x_0, 0.0), 0.3333333432674408);
}

vec3 linear_to_oklab_0(vec3 rgb_in_0)
{

#line 249
    vec3 rgb_0 = clamp(rgb_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    float _S9 = rgb_0.x;

#line 250
    float _S10 = rgb_0.y;

#line 250
    float _S11 = rgb_0.z;

#line 250
    float l_0 = cbrt_safe_0(0.41222146153450012 * _S9 + 0.53633254766464233 * _S10 + 0.051445994526147842 * _S11);
    float m_0 = cbrt_safe_0(0.21190349757671356 * _S9 + 0.68069952726364136 * _S10 + 0.10739696025848389 * _S11);
    float s_0 = cbrt_safe_0(0.088302463293075562 * _S9 + 0.28171885013580322 * _S10 + 0.6299787163734436 * _S11);
    return vec3(0.21045425534248352 * l_0 + 0.79361778497695923 * m_0 - 0.0040720468387007713 * s_0, 1.9779984951019287 * l_0 - 2.4285922050476074 * m_0 + 0.45059370994567871 * s_0, 0.025904037058353424 * l_0 + 0.7827717661857605 * m_0 - 0.80867576599121094 * s_0);
}


#line 44 0
void mat7_mul_core_0(uint base_0, float  x_1[7], out float  y_0[7])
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
        uint _S12 = base_0 + r_1 * 7U;

#line 47
        uint c_0 = 0U;

#line 47
        float acc_0 = 0.0;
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
            float acc_1 = acc_0 + p_f32_0(_S12 + c_0) * x_1[c_0];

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
void mat7_mulT_core_0(uint base_1, float  x_2[7], out float  y_1[7])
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
        float acc_2 = 0.0;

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


#line 221 1
float gauss_cdf_f32_0(float z_in_0)
{

#line 222
    float z_0 = clamp(z_in_0, -8.0, 8.0);
    return 0.5 + 0.5 * tanh(z_0 * (0.79788458347320557 + 0.035677399486303329 * z_0 * z_0));
}


#line 30 0
float eval_ot_knot48_0(uint base_2, float u01_0)
{

#line 31
    float t_0 = clamp(u01_0, 0.0, 1.0) * 47.0;
    uint _S13 = min(uint(floor(t_0)), 46U);

    uint _S14 = base_2 + _S13;

#line 34
    return mix(p_f32_0(_S14), p_f32_0(_S14 + 1U), t_0 - float(_S13));
}


#line 70
void mat7_mulT_ultra_0(uint base_3, float  x_3[7], out float  y_2[7])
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
        float acc_4 = 0.0;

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
            float acc_5 = acc_4 + u_ultraOt3_0._data[uint(base_3 + c_2 * 7U + r_3)] * x_3[c_2];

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
    float t_1 = clamp(u01_1, 0.0, 1.0) * 63.0;
    uint _S15 = min(uint(floor(t_1)), 62U);

    uint _S16 = base_4 + _S15;

#line 41
    return mix(u_ultraOt3_0._data[uint(_S16)], u_ultraOt3_0._data[uint(_S16 + 1U)], t_1 - float(_S15));
}


#line 61
void mat7_mul_ultra_0(uint base_5, float  x_4[7], out float  y_3[7])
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
        uint _S17 = base_5 + r_4 * 7U;

#line 64
        uint c_3 = 0U;

#line 64
        float acc_6 = 0.0;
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
            float acc_7 = acc_6 + u_ultraOt3_0._data[uint(_S17 + c_3)] * x_4[c_3];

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


#line 260 1
vec3 oklab_to_linear_0(vec3 lab_0)
{

#line 261
    float _S18 = lab_0.x;

#line 261
    float _S19 = lab_0.y;

#line 261
    float _S20 = lab_0.z;

#line 261
    float l_1 = _S18 + 0.39633777737617493 * _S19 + 0.21580375730991364 * _S20;
    float m_1 = _S18 - 0.10556134581565857 * _S19 - 0.063854172825813293 * _S20;
    float s_1 = _S18 - 0.089484177529811859 * _S19 - 1.2914855480194092 * _S20;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(vec3(4.0767416954040527 * l_2 - 3.3077116012573242 * m_2 + 0.23096993565559387 * s_2, -1.2684379816055298 * l_2 + 2.6097574234008789 * m_2 - 0.34131938219070435 * s_2, -0.0041960864327847958 * l_2 - 0.70341861248016357 * m_2 + 1.7076146602630615 * s_2), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
}


#line 274
vec2 clamp_normal_disk_0(vec2 nxy_in_0, float lim_0)
{

#line 275
    float l_3 = length(nxy_in_0);

#line 275
    vec2 _S21;
    if(l_3 > lim_0)
    {

#line 276
        _S21 = nxy_in_0 * (lim_0 / max(l_3, 1.00000001168609742e-07));

#line 276
    }
    else
    {

#line 276
        _S21 = nxy_in_0;

#line 276
    }

#line 276
    return _S21;
}


#line 78 0
struct PrePackPbr_0
{
    vec3 rho_phys_0;
    float rough_0;
    vec2 nxy_0;
    float V_sky_0;
    float h_pack_0;
};


#line 86
PrePackPbr_0 eval_prepack_texel_0(uvec2 gid_xy_0)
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
    uint _S22 = ty_0 * tileW_0;

#line 95
    uint idx_1 = _S22 + tx_0;

    float hc_0 = tileH_0._data[uint(idx_1)];
    vec2 ar0_0 = unpack2f16_0(tileAlbR0_0._data[uint(idx_1)]);
    vec2 ar1_0 = unpack2f16_0(tileAlbR1_0._data[uint(idx_1)]);
    vec2 ext_0 = unpack2f16_0(tileExtra_0._data[uint(idx_1)]);

#line 100
    uint xm_0;

    if(wrap_0)
    {

#line 102
        uint _S23 = (tx_0 + tileW_0 - 1U) % tileW_0;

#line 102
        xm_0 = _S23;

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
        uint _S24 = (tx_0 + 1U) % tileW_0;

#line 103
        xp_0 = _S24;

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
        uint _S25 = (ty_0 + tileW_0 - 1U) % tileW_0;

#line 104
        ym_0 = _S25;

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
        uint _S26 = (ty_0 + 1U) % tileW_0;

#line 105
        yp_0 = _S26;

#line 105
    }
    else
    {

#line 105
        yp_0 = ty_0 + 1U;

#line 105
    }

    uint _S27 = ym_0 * tileW_0;

    uint _S28 = yp_0 * tileW_0;

    float _S29 = max(p_f32_0(5U), 0.004999999888241291);
    float _S30 = 3.0 * tileH_0._data[uint(_S27 + xp_0)];

#line 112
    float _S31 = 3.0 * tileH_0._data[uint(_S28 + xp_0)];

#line 112
    float _S32 = 3.0 * tileH_0._data[uint(_S27 + xm_0)];

#line 112
    float _S33 = 3.0 * tileH_0._data[uint(_S28 + xm_0)];

    float nz_floor_0 = clamp(p_f32_0(1226U), 0.2800000011920929, 0.94999998807907104);
    vec3 n_vec_0 = normalize(vec3(- ((_S30 + 10.0 * tileH_0._data[uint(_S22 + xp_0)] + _S31 - (_S32 + 10.0 * tileH_0._data[uint(_S22 + xm_0)] + _S33)) * 0.03125 * _S29), - ((_S33 + 10.0 * tileH_0._data[uint(_S28 + tx_0)] + _S31 - (_S32 + 10.0 * tileH_0._data[uint(_S27 + tx_0)] + _S30)) * 0.03125 * _S29), max(1.0, nz_floor_0)));


    float _S34 = max(p_f32_0(1229U), 0.004999999888241291);
    float _S35 = 1.0 / (2.0 * _S34 * _S34);
    const vec2 _S36 = vec2(0.0, 0.0);

#line 120
    int oy_0 = -1;

#line 120
    vec2 v_num_0 = _S36;

#line 120
    float v_den_0 = 0.0;

    for(;;)
    {

#line 122
        if(oy_0 <= 1)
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
            uint _S37 = (ty_0 + tileW_0 + uint(oy_0)) % tileW_0;

#line 123
            xm_0 = _S37;

#line 123
        }
        else
        {

#line 123
            xm_0 = uint(int(ty_0) + oy_0);

#line 123
        }

#line 123
        int ox_0 = -1;
        for(;;)
        {

#line 124
            if(ox_0 <= 1)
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
                uint _S38 = (tx_0 + tileW_0 + uint(ox_0)) % tileW_0;

#line 125
                sx_0 = _S38;

#line 125
            }
            else
            {

#line 125
                sx_0 = uint(int(tx_0) + ox_0);

#line 125
            }
            uint sIdx_0 = xm_0 * tileW_0 + sx_0;
            float dh_0 = tileH_0._data[uint(sIdx_0)] - hc_0;
            float w_b_0 = exp(- (dh_0 * dh_0) * _S35);
            vec2 v_num_1 = v_num_0 + w_b_0 * unpack2f16_0(tileAoVar_0._data[uint(sIdx_0)]);
            float v_den_1 = v_den_0 + w_b_0;

#line 124
            ox_0 = ox_0 + 1;

#line 124
            v_num_0 = v_num_1;

#line 124
            v_den_0 = v_den_1;

#line 124
        }

#line 122
        oy_0 = oy_0 + 1;

#line 122
    }

#line 133
    vec2 ao_bilat_0 = v_num_0 / max(v_den_0, 9.99999997475242708e-07);
    float V_sky_1 = clamp(ao_bilat_0.x * (1.0 - clamp(p_f32_0(1225U), 0.0, 1.0) * ext_0.x), 0.0, 1.0);


    uint cW_0 = u_pk_0.params_0.z;
    uint cm_0 = cW_0 - 1U;
    int gx_0 = pmod_i32_0(u_pk_0.origin_0.x + int(tx_0), fullSzI_0);
    int gy_0 = pmod_i32_0(u_pk_0.origin_0.y + int(ty_0), fullSzI_0);
    float _S39 = float(cW_0);

#line 141
    float fx_0 = (float(gx_0) + 0.5) / fullSz_0 * _S39 - 0.5;
    float fy_0 = (float(gy_0) + 0.5) / fullSz_0 * _S39 - 0.5;
    float _S40 = floor(fx_0);

#line 143
    int _S41 = int(cW_0);

#line 143
    int _S42 = pmod_i32_0(int(_S40), _S41);

#line 143
    uint cx0_0 = uint(_S42);
    float _S43 = floor(fy_0);

#line 144
    int _S44 = pmod_i32_0(int(_S43), _S41);

#line 144
    uint cy0_0 = uint(_S44);
    uint cx1_0 = (cx0_0 + 1U) & cm_0;



    uint _S45 = cy0_0 * cW_0;

#line 149
    uvec2 s00_0 = coarseWeath_0._data[uint(_S45 + cx0_0)];

#line 149
    uvec2 s10_0 = coarseWeath_0._data[uint(_S45 + cx1_0)];
    uint _S46 = ((cy0_0 + 1U) & cm_0) * cW_0;

#line 150
    uvec2 s01_0 = coarseWeath_0._data[uint(_S46 + cx0_0)];

#line 150
    uvec2 s11_0 = coarseWeath_0._data[uint(_S46 + cx1_0)];
    vec2 _S47 = vec2(fx_0 - _S40);
    vec2 _S48 = vec2(fy_0 - _S43);

#line 151
    vec2 wc_0 = mix(mix(unpack2f16_0(s00_0.x), unpack2f16_0(s10_0.x), _S47), mix(unpack2f16_0(s01_0.x), unpack2f16_0(s11_0.x), _S47), _S48);

#line 157
    const vec3 _S49 = vec3(0.0, 0.0, 0.0);

#line 157
    const vec3 _S50 = vec3(1.0, 1.0, 1.0);


    float coat_d_0 = max(p_f32_0(1214U), 0.0) * clamp(0.44999998807907104 * wc_0.y + 0.55000001192092896 * mix(mix(unpack2f16_0(s00_0.y), unpack2f16_0(s10_0.y), _S47), mix(unpack2f16_0(s01_0.y), unpack2f16_0(s11_0.y), _S47), _S48).x, 0.0, 1.0);



    float W_loc_0 = clamp(p_f32_0(8U) * (0.64999997615814209 + 0.34999999403953552 * wc_0.x + 0.25 * ext_0.y), 0.0, 1.0);
    vec3 rho_phys_1 = lekner_dorf_wet_0(km_coating_0(clamp(vec3(ar0_0.x, ar0_0.y, ar1_0.x), _S49, _S50), vec3(p_f32_0(1208U), p_f32_0(1209U), p_f32_0(1210U)), vec3(p_f32_0(1211U), p_f32_0(1212U), p_f32_0(1213U)), coat_d_0), W_loc_0, p_f32_0(1216U), p_f32_0(1217U), vec3(p_f32_0(1218U), p_f32_0(1219U), p_f32_0(1220U)), p_f32_0(9U));


    float _S51 = ar1_0.y;

#line 168
    float r0_base_0 = clamp(_S51 + coat_d_0 * (p_f32_0(1215U) - _S51), 0.045000001788139343, 0.98000001907348633);
    float alpha0_0 = r0_base_0 * r0_base_0;

#line 174
    float men_lvl_0 = clamp(p_f32_0(1221U), 0.05000000074505806, 1.0);
    float men_w_0 = smoothstep(men_lvl_0, min(men_lvl_0 + 0.15000000596046448, 1.0), W_loc_0) * p_f32_0(1223U);
    float rough_1 = mix(clamp(sqrt(sqrt(clamp(alpha0_0 * alpha0_0 + 2.0 * max(p_f32_0(1224U), 0.0) * max(ao_bilat_0.y, 0.0), 0.0020250000525265932, 0.98010003566741943))), 0.045000001788139343, 0.98000001907348633), clamp(p_f32_0(1222U), 0.059999998658895493, 0.30000001192092896), men_w_0);
    vec3 n_vec_1 = normalize(mix(n_vec_0, vec3(0.0, 0.0, 1.0), vec3(men_w_0)));


    float _S52 = min(clamp(p_f32_0(1453U), 0.25, 0.95999997854232788), 0.95999997854232788);

#line 180
    float rough_2;

#line 180
    float V_sky_2;

#line 180
    vec3 n_vec_2;

#line 180
    vec3 rho_phys_2;
    if((p_f32_0(12U)) > 0.5)
    {

#line 182
        vec3 lab0_0 = linear_to_oklab_0(rho_phys_1);
        float  _S53[7] = float[](lab0_0.x, lab0_0.y, lab0_0.z, n_vec_1.x, n_vec_1.y, rough_1, V_sky_1);
        float  xc_0[7];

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
            xc_0[sx_0] = _S53[sx_0] - p_f32_0(1232U + sx_0);

#line 185
            sx_0 = sx_0 + 1U;

#line 185
        }
        float  z_1[7];
        mat7_mul_core_0(1248U, xc_0, z_1);

        float w_ot1_0 = clamp(p_f32_0(1246U), 0.0, 1.0);
        float w_ot2_0 = clamp(p_f32_0(1247U), 0.0, 1.0);

#line 190
        uint d_0;
        if(w_ot1_0 > 0.0010000000474974513)
        {

#line 192
            float  s1_0[7];
            mat7_mulT_core_0(1346U, z_1, s1_0);
            float  s1m_0[7];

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
                s1m_0[d_0] = mix(s1_0[d_0], eval_ot_knot48_0(1456U + d_0 * 48U, gauss_cdf_f32_0(s1_0[d_0])), w_ot1_0);

#line 195
                d_0 = d_0 + 1U;

#line 195
            }
            mat7_mul_core_0(1346U, s1m_0, z_1);

#line 191
        }

#line 198
        if(w_ot2_0 > 0.0010000000474974513)
        {

#line 199
            float  s2_0[7];
            mat7_mulT_core_0(1395U, z_1, s2_0);
            float  s2m_0[7];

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
                s2m_0[d_0] = mix(s2_0[d_0], eval_ot_knot48_0(1792U + d_0 * 48U, gauss_cdf_f32_0(s2_0[d_0])), w_ot2_0);

#line 202
                d_0 = d_0 + 1U;

#line 202
            }
            mat7_mul_core_0(1395U, s2m_0, z_1);

#line 198
        }

#line 205
        float w_ot3_0 = clamp(p_f32_0(2149U), 0.0, 1.0);
        if((u_pk_0.params_0.w) != 0U)
        {

#line 206
            wrap_0 = w_ot3_0 > 0.0010000000474974513;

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
            float  s3_0[7];
            mat7_mulT_ultra_0(0U, z_1, s3_0);
            float  s3m_0[7];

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
                s3m_0[d_0] = mix(s3_0[d_0], eval_ot_knot64_ultra_0(49U + d_0 * 64U, gauss_cdf_f32_0(s3_0[d_0])), w_ot3_0);

#line 210
                d_0 = d_0 + 1U;

#line 210
            }
            mat7_mul_ultra_0(0U, s3m_0, z_1);

#line 206
        }

#line 214
        float  cal_0[7];
        mat7_mul_core_0(1297U, z_1, cal_0);
        float  xo_0[7];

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



        float _S54 = min(p_f32_0(1452U), 0.40000000596046448);


        vec3 _S55 = oklab_to_linear_0(vec3(clamp(xo_0[0], max(p_f32_0(1444U), 0.0), min(p_f32_0(1451U), 1.0)), clamp(xo_0[1], max(p_f32_0(1445U), -0.40000000596046448), _S54), clamp(xo_0[2], max(p_f32_0(1446U), -0.40000000596046448), _S54)));
        vec2 nxy_ot_0 = clamp_normal_disk_0(vec2(xo_0[3], xo_0[4]), _S52);


        float _S56 = clamp(xo_0[5], max(p_f32_0(1449U), 0.045000001788139343), min(p_f32_0(1454U), 0.98000001907348633));
        float _S57 = clamp(xo_0[6], max(p_f32_0(1450U), 0.0), min(p_f32_0(1455U), 1.0));

#line 229
        n_vec_2 = normalize(vec3(nxy_ot_0.x, nxy_ot_0.y, sqrt(max(1.0 - dot(nxy_ot_0, nxy_ot_0), nz_floor_0 * nz_floor_0))));

#line 229
        rho_phys_2 = _S55;

#line 229
        rough_2 = _S56;

#line 229
        V_sky_2 = _S57;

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
    vec2 nxy_safe_0 = clamp_normal_disk_0(n_vec_2.xy, 0.95999997854232788);



    float h_pack_1 = clamp(p_f32_0(1227U) + hc_0 / max(max(p_f32_0(2151U), 0.05000000074505806) * fullSz_0, 1.0) * max(p_f32_0(1228U), 0.05000000074505806), 0.0, 1.0);

    PrePackPbr_0 res_0;
    res_0.rho_phys_0 = clamp(rho_phys_2, _S49, _S50);
    res_0.rough_0 = rough_2;
    res_0.nxy_0 = nxy_safe_0;
    res_0.V_sky_0 = V_sky_2;
    res_0.h_pack_0 = h_pack_1;
    return res_0;
}


#line 207 1
vec4 pack_multibounce_cavity_0(vec3 rho_in_0, float v_in_0, float beta_in_0)
{

#line 208
    const vec3 _S58 = vec3(0.0, 0.0, 0.0);

#line 208
    const vec3 _S59 = vec3(1.0, 1.0, 1.0);

#line 208
    vec3 rho_0 = clamp(rho_in_0, _S58, _S59);
    float V_0 = clamp(v_in_0, 0.0, 1.0);
    float beta_0 = clamp(beta_in_0, 0.0, 0.98000001907348633);
    if(V_0 == 0.0)
    {

#line 211
        return vec4(rho_0, 0.0);
    }
    float occ_0 = (1.0 - V_0) * beta_0;
    float _S60 = max(1.0 - max(rho_0.x, max(rho_0.y, rho_0.z)) * occ_0, V_0);



    return vec4(clamp(rho_0 * (_S60 / max(_S59 - rho_0 * occ_0, vec3(V_0, V_0, V_0))), _S58, rho_0), clamp(V_0 / _S60, V_0, 1.0));
}


#line 226
vec3 linear_to_srgb_0(vec3 c_in_0)
{

#line 227
    vec3 c_4 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_0 = 1.0549999475479126 * pow(max(c_4, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_0 = c_4 * 12.920000076293945;

#line 229
    float _S61;
    if((c_4.x) <= 0.0031308000907301903)
    {

#line 230
        _S61 = lo_0.x;

#line 230
    }
    else
    {

#line 230
        _S61 = hi_0.x;

#line 230
    }

#line 230
    float _S62;
    if((c_4.y) <= 0.0031308000907301903)
    {

#line 231
        _S62 = lo_0.y;

#line 231
    }
    else
    {

#line 231
        _S62 = hi_0.y;

#line 231
    }

#line 231
    float _S63;
    if((c_4.z) <= 0.0031308000907301903)
    {

#line 232
        _S63 = lo_0.z;

#line 232
    }
    else
    {

#line 232
        _S63 = hi_0.z;

#line 232
    }

#line 230
    return vec3(_S61, _S62, _S63);
}


#line 249 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 250
    uint outW_0 = u_pk_0.params_0.x;

#line 250
    bool _S64;
    if((gl_GlobalInvocationID.x) >= outW_0)
    {

#line 251
        _S64 = true;

#line 251
    }
    else
    {

#line 251
        _S64 = (gl_GlobalInvocationID.y) >= outW_0;

#line 251
    }

#line 251
    if(_S64)
    {

#line 251
        return;
    }

#line 252
    PrePackPbr_0 pp_0 = eval_prepack_texel_0(gl_GlobalInvocationID.xy);
    vec4 packed_cav_0 = pack_multibounce_cavity_0(pp_0.rho_phys_0, pp_0.V_sky_0, p_f32_0(7U));


    ivec2 _S65 = ivec2(uvec2(u_pk_0.dstOrg_0.x + gl_GlobalInvocationID.x, u_pk_0.dstOrg_0.y + gl_GlobalInvocationID.y));

#line 256
    imageStore((dstAlbedoRough_0), (_S65), vec4(linear_to_srgb_0(packed_cav_0.xyz), pp_0.rough_0));
    imageStore((dstNormalAoHeight_0), (_S65), vec4(0.5 + 0.5 * pp_0.nxy_0.x, 0.5 + 0.5 * pp_0.nxy_0.y, packed_cav_0.w, pp_0.h_pack_0));
    return;
}

