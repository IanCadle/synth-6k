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

#line 17
layout(std430, binding = 4) buffer StructuredBuffer_float_t_0 {
    float _data[];
} tileH_0;

#line 18
layout(std430, binding = 5) buffer StructuredBuffer_uint_t_0 {
    uint _data[];
} tileAlbR0_0;

#line 19
layout(std430, binding = 6) buffer StructuredBuffer_uint_t_1 {
    uint _data[];
} tileAlbR1_0;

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

#line 21 1
int pmod_i32_0(int v_0, int p_0)
{

#line 22
    int r_0 = v_0 % p_0;

#line 22
    int _S1;
    if(r_0 < 0)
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


#line 26 0
vec4 bspline_w_0(float t_0)
{

#line 27
    float t2_0 = t_0 * t_0;
    float t3_0 = t2_0 * t_0;
    float omt_0 = 1.0 - t_0;
    return vec4(omt_0 * omt_0 * omt_0, 3.0 * t3_0 - 6.0 * t2_0 + 4.0, -3.0 * t3_0 + 3.0 * t2_0 + 3.0 * t_0 + 1.0, t3_0) * 0.1666666716337204;
}


#line 17 1
vec2 unpack2f16_0(uint p_1)
{

#line 18
    return vec2((unpackHalf2x16((p_1 & 65535U)).x), (unpackHalf2x16(((p_1 >> 16U) & 65535U)).x));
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
    float _S2 = rgb_0.x;

#line 250
    float _S3 = rgb_0.y;

#line 250
    float _S4 = rgb_0.z;

#line 250
    float l_0 = cbrt_safe_0(0.41222146153450012 * _S2 + 0.53633254766464233 * _S3 + 0.051445994526147842 * _S4);
    float m_0 = cbrt_safe_0(0.21190349757671356 * _S2 + 0.68069952726364136 * _S3 + 0.10739696025848389 * _S4);
    float s_0 = cbrt_safe_0(0.088302463293075562 * _S2 + 0.28171885013580322 * _S3 + 0.6299787163734436 * _S4);
    return vec3(0.21045425534248352 * l_0 + 0.79361778497695923 * m_0 - 0.0040720468387007713 * s_0, 1.9779984951019287 * l_0 - 2.4285922050476074 * m_0 + 0.45059370994567871 * s_0, 0.025904037058353424 * l_0 + 0.7827717661857605 * m_0 - 0.80867576599121094 * s_0);
}


#line 22 0
float p_f32_0(uint idx_0)
{

#line 23
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}


#line 260 1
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


#line 66 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 67
    uint tileW_0 = uint(u_mac_0.origin_0.z);

#line 67
    bool _S8;
    if((gl_GlobalInvocationID.x) >= tileW_0)
    {

#line 68
        _S8 = true;

#line 68
    }
    else
    {

#line 68
        _S8 = (gl_GlobalInvocationID.y) >= tileW_0;

#line 68
    }

#line 68
    if(_S8)
    {

#line 68
        return;
    }

#line 69
    int fullSz_0 = u_mac_0.origin_0.w;

    uint macW_0 = u_mac_0.params_0.y;
    int _S9 = int(macW_0 - 1U);

    bool _S10 = (u_mac_0.params_0.x) == 1U;

#line 74
    int gridSz_0;

#line 74
    if(_S10)
    {

#line 74
        gridSz_0 = int(u_mac_0.params_0.z);

#line 74
    }
    else
    {

#line 74
        gridSz_0 = fullSz_0;

#line 74
    }
    int gx_0 = pmod_i32_0(u_mac_0.origin_0.x + int(gl_GlobalInvocationID.x), gridSz_0);
    int gy_0 = pmod_i32_0(u_mac_0.origin_0.y + int(gl_GlobalInvocationID.y), gridSz_0);
    float _S11 = float(gridSz_0);


    float _S12 = float(macW_0);

#line 80
    float fx_0 = (float(gx_0) + 0.5) / _S11 * _S12 - 0.5;
    float fy_0 = (float(gy_0) + 0.5) / _S11 * _S12 - 0.5;
    int ix_0 = int(floor(fx_0));
    int iy_0 = int(floor(fy_0));
    vec4 wx_0 = bspline_w_0(fx_0 - float(ix_0));
    vec4 wy_0 = bspline_w_0(fy_0 - float(iy_0));
    float  _S13[4] = float[](wx_0.x, wx_0.y, wx_0.z, wx_0.w);
    float  _S14[4] = float[](wy_0.x, wy_0.y, wy_0.z, wy_0.w);

    const vec4 _S15 = vec4(0.0, 0.0, 0.0, 0.0);

#line 89
    int oy_0 = 0;

#line 89
    vec4 mac_0 = _S15;
    for(;;)
    {

#line 90
        if(oy_0 < 4)
        {
        }
        else
        {

#line 90
            break;
        }

#line 91
        uint _S16 = uint((iy_0 + oy_0 - 1) & _S9) * macW_0;

#line 91
        int ox_0 = 0;

#line 91
        vec4 row_0 = _S15;

        for(;;)
        {

#line 93
            if(ox_0 < 4)
            {
            }
            else
            {

#line 93
                break;
            }
            vec4 row_1 = row_0 + _S13[ox_0] * coarseMac_0._data[uint(_S16 + uint((ix_0 + ox_0 - 1) & _S9))];

#line 93
            ox_0 = ox_0 + 1;

#line 93
            row_0 = row_1;

#line 93
        }



        vec4 mac_1 = mac_0 + _S14[oy_0] * row_0;

#line 90
        oy_0 = oy_0 + 1;

#line 90
        mac_0 = mac_1;

#line 90
    }

#line 100
    uint idx_1 = gl_GlobalInvocationID.y * tileW_0 + gl_GlobalInvocationID.x;
    if(_S10)
    {
        tileH_0._data[uint(idx_1)] = tileH_0._data[uint(idx_1)] + mac_0.x * (float(u_mac_0.params_0.z) / max(float(fullSz_0), 1.0));
        return;
    }

    tileH_0._data[uint(idx_1)] = tileH_0._data[uint(idx_1)] + mac_0.x;
    float _S17 = mac_0.y;

#line 108
    float _S18 = mac_0.z;

#line 108
    float _S19 = mac_0.w;

#line 108
    if((abs(_S17) + abs(_S18) + abs(_S19)) > 9.99999997475242708e-07)
    {

#line 109
        vec2 ar0_0 = unpack2f16_0(tileAlbR0_0._data[uint(idx_1)]);
        vec2 ar1_0 = unpack2f16_0(tileAlbR1_0._data[uint(idx_1)]);

        vec3 lab0_0 = linear_to_oklab_0(clamp(vec3(ar0_0.x, ar0_0.y, ar1_0.x), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)));

#line 120
        vec3 alb_out_0 = oklab_to_linear_0(vec3(clamp(lab0_0.x + _S17, 0.0099999997764825821, 0.99000000953674316), clamp(lab0_0.y + _S18 * p_f32_0(656U), -0.37999999523162842, 0.37999999523162842), clamp(lab0_0.z + _S18 * p_f32_0(657U), -0.37999999523162842, 0.37999999523162842)));
        float rgh_out_0 = clamp(ar1_0.y + _S19, 0.045000001788139343, 0.98000001907348633);
        tileAlbR0_0._data[uint(idx_1)] = pack2f16_0(vec2(alb_out_0.x, alb_out_0.y));
        tileAlbR1_0._data[uint(idx_1)] = pack2f16_0(vec2(alb_out_0.z, rgh_out_0));

#line 108
    }

#line 125
    return;
}

