#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;

#line 7 0
struct MacCfg_0
{
    ivec4 origin_0;
    uvec4 params_0;
    vec4 faux_0;
};

layout(binding = 1)
layout(std140) uniform block_MacCfg_0
{
    ivec4 origin_0;
    uvec4 params_0;
    vec4 faux_0;
}u_mac_0;

#line 16
layout(std430, binding = 3) buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} coarseMac_0;

#line 18
layout(std430, binding = 5) buffer StructuredBuffer_uint_t_0 {
    uint _data[];
} tileAlbR0_0;

#line 19
layout(std430, binding = 6) buffer StructuredBuffer_uint_t_1 {
    uint _data[];
} tileAlbR1_0;

#line 20
layout(std430, binding = 7) readonly buffer StructuredBuffer_uint_t_2 {
    uint _data[];
} tileExtra_0;

#line 9 1
struct PresetCore_0
{
    vec4  data_0[544];
};


#line 13 0
layout(binding = 0)
layout(std140) uniform block_PresetCore_0
{
    vec4  data_0[544];
}u_preset_0;

#line 17
layout(std430, binding = 4) buffer StructuredBuffer_float_t_0 {
    float _data[];
} tileH_0;

#line 17 1
vec2 unpack2f16_0(uint p_0)
{

#line 18
    return vec2((unpackHalf2x16((p_0 & 65535U)).x), (unpackHalf2x16(((p_0 >> 16U) & 65535U)).x));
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
    float _S1 = rgb_0.x;

#line 250
    float _S2 = rgb_0.y;

#line 250
    float _S3 = rgb_0.z;

#line 250
    float l_0 = cbrt_safe_0(0.41222146153450012 * _S1 + 0.53633254766464233 * _S2 + 0.051445994526147842 * _S3);
    float m_0 = cbrt_safe_0(0.21190349757671356 * _S1 + 0.68069952726364136 * _S2 + 0.10739696025848389 * _S3);
    float s_0 = cbrt_safe_0(0.088302463293075562 * _S1 + 0.28171885013580322 * _S2 + 0.6299787163734436 * _S3);
    return vec3(0.21045425534248352 * l_0 + 0.79361778497695923 * m_0 - 0.0040720468387007713 * s_0, 1.9779984951019287 * l_0 - 2.4285922050476074 * m_0 + 0.45059370994567871 * s_0, 0.025904037058353424 * l_0 + 0.7827717661857605 * m_0 - 0.80867576599121094 * s_0);
}


#line 22 0
float p_f32_0(uint idx_0)
{

#line 23
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}


#line 21 1
int pmod_i32_0(int v_0, int p_1)
{

#line 22
    int r_0 = v_0 % p_1;

#line 22
    int _S4;
    if(r_0 < 0)
    {

#line 23
        _S4 = r_0 + p_1;

#line 23
    }
    else
    {

#line 23
        _S4 = r_0;

#line 23
    }

#line 23
    return _S4;
}


#line 260
vec3 oklab_to_linear_0(vec3 lab_0)
{

#line 261
    float _S5 = lab_0.x;

#line 261
    float _S6 = lab_0.y;

#line 261
    float _S7 = lab_0.z;

#line 261
    float l_1 = _S5 + 0.39633777737617493 * _S6 + 0.21580375730991364 * _S7;
    float m_1 = _S5 - 0.10556134581565857 * _S6 - 0.063854172825813293 * _S7;
    float s_1 = _S5 - 0.089484177529811859 * _S6 - 1.2914855480194092 * _S7;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(vec3(4.0767416954040527 * l_2 - 3.3077116012573242 * m_2 + 0.23096993565559387 * s_2, -1.2684379816055298 * l_2 + 2.6097574234008789 * m_2 - 0.34131938219070435 * s_2, -0.0041960864327847958 * l_2 - 0.70341861248016357 * m_2 + 1.7076146602630615 * s_2), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
}


#line 13
uint pack2f16_0(vec2 v_1)
{

#line 14
    return ((packHalf2x16(vec2((v_1.x),0.0))) & 65535U) | (((packHalf2x16(vec2((v_1.y),0.0))) & 65535U) << 16U);
}


#line 151 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 152
    uint tileW_0 = uint(u_mac_0.origin_0.z);

#line 152
    bool _S8;
    if((gl_GlobalInvocationID.x) >= tileW_0)
    {

#line 153
        _S8 = true;

#line 153
    }
    else
    {

#line 153
        _S8 = (gl_GlobalInvocationID.y) >= tileW_0;

#line 153
    }

#line 153
    if(_S8)
    {

#line 153
        return;
    }

#line 154
    uint halo_0 = u_mac_0.params_0.y;
    uint idx_1 = gl_GlobalInvocationID.y * tileW_0 + gl_GlobalInvocationID.x;



    vec2 ar0_0 = unpack2f16_0(tileAlbR0_0._data[uint(idx_1)]);
    vec2 ar1_0 = unpack2f16_0(tileAlbR1_0._data[uint(idx_1)]);
    vec2 ext_0 = unpack2f16_0(tileExtra_0._data[uint(idx_1)]);

    vec3 lab_1 = linear_to_oklab_0(vec3(ar0_0.x, ar0_0.y, ar1_0.x));
    float rgh_0 = ar1_0.y;

    float _S9 = max(p_f32_0(15U), 0.0);
    float c_th_0 = p_f32_0(656U);
    float s_th_0 = p_f32_0(657U);
    lab_1[0] = lab_1[0] + _S9 * p_f32_0(669U) * coarseMac_0._data[uint(idx_1)].x;
    float _S10 = _S9 * p_f32_0(670U) * coarseMac_0._data[uint(idx_1)].y;

#line 170
    lab_1[1] = lab_1[1] + _S10 * c_th_0;
    lab_1[2] = lab_1[2] + _S10 * s_th_0;
    float rgh_1 = rgh_0 + _S9 * p_f32_0(671U) * coarseMac_0._data[uint(idx_1)].z;

    float morphGain_0 = clamp(p_f32_0(2150U), 0.0, 1.0);

#line 174
    float rgh_2;
    if(morphGain_0 > 9.9999997473787516e-05)
    {

#line 176
        int tw_0 = int(tileW_0);
        int tx_0 = int(gl_GlobalInvocationID.x);
        int ty_0 = int(gl_GlobalInvocationID.y);
        bool wrap_0 = halo_0 == 0U;

#line 179
        int xm1_0;

        if(wrap_0)
        {

#line 181
            int _S11 = pmod_i32_0(tx_0 - 1, tw_0);

#line 181
            xm1_0 = _S11;

#line 181
        }
        else
        {

#line 181
            xm1_0 = clamp(tx_0 - 1, 0, tw_0 - 1);

#line 181
        }

#line 181
        int xp1_0;
        if(wrap_0)
        {

#line 182
            int _S12 = pmod_i32_0(tx_0 + 1, tw_0);

#line 182
            xp1_0 = _S12;

#line 182
        }
        else
        {

#line 182
            xp1_0 = clamp(tx_0 + 1, 0, tw_0 - 1);

#line 182
        }

#line 182
        int ym1_0;
        if(wrap_0)
        {

#line 183
            int _S13 = pmod_i32_0(ty_0 - 1, tw_0);

#line 183
            ym1_0 = _S13;

#line 183
        }
        else
        {

#line 183
            ym1_0 = clamp(ty_0 - 1, 0, tw_0 - 1);

#line 183
        }

#line 183
        int yp1_0;
        if(wrap_0)
        {

#line 184
            int _S14 = pmod_i32_0(ty_0 + 1, tw_0);

#line 184
            yp1_0 = _S14;

#line 184
        }
        else
        {

#line 184
            yp1_0 = clamp(ty_0 + 1, 0, tw_0 - 1);

#line 184
        }

#line 184
        int xm4_0;
        if(wrap_0)
        {

#line 185
            int _S15 = pmod_i32_0(tx_0 - 4, tw_0);

#line 185
            xm4_0 = _S15;

#line 185
        }
        else
        {

#line 185
            xm4_0 = clamp(tx_0 - 4, 0, tw_0 - 1);

#line 185
        }

#line 185
        int xp4_0;
        if(wrap_0)
        {

#line 186
            int _S16 = pmod_i32_0(tx_0 + 4, tw_0);

#line 186
            xp4_0 = _S16;

#line 186
        }
        else
        {

#line 186
            xp4_0 = clamp(tx_0 + 4, 0, tw_0 - 1);

#line 186
        }

#line 186
        int ym4_0;
        if(wrap_0)
        {

#line 187
            int _S17 = pmod_i32_0(ty_0 - 4, tw_0);

#line 187
            ym4_0 = _S17;

#line 187
        }
        else
        {

#line 187
            ym4_0 = clamp(ty_0 - 4, 0, tw_0 - 1);

#line 187
        }

#line 187
        int yp4_0;
        if(wrap_0)
        {

#line 188
            int _S18 = pmod_i32_0(ty_0 + 4, tw_0);

#line 188
            yp4_0 = _S18;

#line 188
        }
        else
        {

#line 188
            yp4_0 = clamp(ty_0 + 4, 0, tw_0 - 1);

#line 188
        }

        float inv_sc_0 = u_mac_0.faux_0.y;
        float hc_0 = tileH_0._data[uint(idx_1)] * inv_sc_0;
        uint _S19 = uint(ty_0) * tileW_0;

#line 192
        float hl1_0 = tileH_0._data[uint(_S19 + uint(xm1_0))] * inv_sc_0;
        float hr1_0 = tileH_0._data[uint(_S19 + uint(xp1_0))] * inv_sc_0;
        uint _S20 = uint(tx_0);

#line 194
        float hu1_0 = tileH_0._data[uint(uint(ym1_0) * tileW_0 + _S20)] * inv_sc_0;
        float hd1_0 = tileH_0._data[uint(uint(yp1_0) * tileW_0 + _S20)] * inv_sc_0;

#line 202
        float _S21 = max(p_f32_0(5U), 0.004999999888241291);
        float hx_0 = clamp((hr1_0 - hl1_0) * 0.5 * _S21 * 6.0, -3.0, 3.0);
        float hy_0 = clamp((hd1_0 - hu1_0) * 0.5 * _S21 * 6.0, -3.0, 3.0);
        float _S22 = hx_0 * hx_0;

#line 205
        float _S23 = hy_0 * hy_0;

#line 205
        float gradMag_0 = sqrt(_S22 + _S23 + 9.99999997475242708e-07);
        float lap1_0 = clamp((0.25 * (hl1_0 + hr1_0 + hu1_0 + hd1_0) - hc_0) * _S21 * 12.0, -3.0, 3.0);
        float lap4_0 = clamp((0.25 * (tileH_0._data[uint(_S19 + uint(xm4_0))] * inv_sc_0 + tileH_0._data[uint(_S19 + uint(xp4_0))] * inv_sc_0 + tileH_0._data[uint(uint(ym4_0) * tileW_0 + _S20)] * inv_sc_0 + tileH_0._data[uint(uint(yp4_0) * tileW_0 + _S20)] * inv_sc_0) - hc_0) * _S21 * 6.0, -3.0, 3.0);
        float hNorm_0 = clamp(hc_0, -3.0, 3.0);


        float  phi_0[16];
        phi_0[0] = 1.0;
        phi_0[1] = hNorm_0;
        phi_0[2] = gradMag_0;
        phi_0[3] = lap1_0;
        phi_0[4] = lap4_0;
        phi_0[5] = max(lap1_0, 0.0);
        phi_0[6] = max(- lap1_0, 0.0);
        phi_0[7] = max(lap4_0, 0.0);
        phi_0[8] = max(- lap4_0, 0.0);
        phi_0[9] = hx_0;
        phi_0[10] = hy_0;
        phi_0[11] = _S22 - _S23;
        phi_0[12] = 2.0 * hx_0 * hy_0;
        phi_0[13] = tanh(2.0 * hNorm_0);
        phi_0[14] = ext_0.x;
        phi_0[15] = ext_0.y;

        const vec4 _S24 = vec4(0.0, 0.0, 0.0, 0.0);

#line 229
        uint b_0 = 0U;

#line 229
        vec4 delta_0 = _S24;
        for(;;)
        {

#line 230
            if(b_0 < 16U)
            {
            }
            else
            {

#line 230
                break;
            }

#line 231
            uint wb_0 = 592U + b_0 * 4U;
            vec4 delta_1 = delta_0 + phi_0[b_0] * vec4(p_f32_0(wb_0), p_f32_0(wb_0 + 1U), p_f32_0(wb_0 + 2U), p_f32_0(wb_0 + 3U));

#line 230
            b_0 = b_0 + 1U;

#line 230
            delta_0 = delta_1;

#line 230
        }



        vec4 delta_2 = clamp(delta_0 * morphGain_0, vec4(-0.34999999403953552, -0.18000000715255737, -0.18000000715255737, -0.34999999403953552), vec4(0.34999999403953552, 0.18000000715255737, 0.18000000715255737, 0.34999999403953552));
        lab_1[0] = lab_1[0] + delta_2.x;
        lab_1[1] = lab_1[1] + delta_2.y;
        lab_1[2] = lab_1[2] + delta_2.z;

#line 237
        rgh_2 = rgh_1 + delta_2.w;

#line 175
    }
    else
    {

#line 175
        rgh_2 = rgh_1;

#line 175
    }

#line 241
    vec3 alb_out_0 = oklab_to_linear_0(vec3(clamp(lab_1.x, 0.0099999997764825821, 0.99000000953674316), clamp(lab_1.y, -0.37999999523162842, 0.37999999523162842), clamp(lab_1.z, -0.37999999523162842, 0.37999999523162842)));


    tileAlbR0_0._data[uint(idx_1)] = pack2f16_0(vec2(alb_out_0.x, alb_out_0.y));
    tileAlbR1_0._data[uint(idx_1)] = pack2f16_0(vec2(alb_out_0.z, clamp(rgh_2, 0.045000001788139343, 0.98000001907348633)));
    return;
}

