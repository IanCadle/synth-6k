#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;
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
layout(std430, binding = 3) buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} coarseMac_0;
layout(std430, binding = 4) buffer StructuredBuffer_float_t_0 {
    float _data[];
} tileH_0;
layout(std430, binding = 5) buffer StructuredBuffer_uint_t_0 {
    uint _data[];
} tileAlbR0_0;
layout(std430, binding = 6) buffer StructuredBuffer_uint_t_1 {
    uint _data[];
} tileAlbR1_0;
struct PresetCore_0
{
    vec4  data_0[544];
};

layout(binding = 0)
layout(std140) uniform block_PresetCore_0
{
    vec4  data_0[544];
}u_preset_0;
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

vec4 bspline_w_0(float t_0)
{
    float t2_0 = t_0 * t_0;
    float t3_0 = t2_0 * t_0;
    float omt_0 = 1.0 - t_0;
    return vec4(omt_0 * omt_0 * omt_0, 3.0 * t3_0 - 6.0 * t2_0 + 4.0, -3.0 * t3_0 + 3.0 * t2_0 + 3.0 * t_0 + 1.0, t3_0) * 0.1666666716337204;
}

vec2 unpack2f16_0(uint p_1)
{
    return vec2((unpackHalf2x16((p_1 & 65535U)).x), (unpackHalf2x16(((p_1 >> 16U) & 65535U)).x));
}

float cbrt_safe_0(float x_0)
{
    float _S2;
    if(x_0 > 0.0)
    {
        _S2 = pow(x_0, 0.3333333432674408);
    }
    else
    {
        _S2 = 0.0;
    }
    return _S2;
}

vec3 linear_to_oklab_0(vec3 rgb_in_0)
{
    vec3 rgb_0 = clamp(rgb_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    float _S3 = rgb_0.x;
    float _S4 = rgb_0.y;
    float _S5 = rgb_0.z;
    float l_0 = cbrt_safe_0(0.41222146153450012 * _S3 + 0.53633254766464233 * _S4 + 0.051445994526147842 * _S5);
    float m_0 = cbrt_safe_0(0.21190349757671356 * _S3 + 0.68069952726364136 * _S4 + 0.10739696025848389 * _S5);
    float s_0 = cbrt_safe_0(0.088302463293075562 * _S3 + 0.28171885013580322 * _S4 + 0.6299787163734436 * _S5);
    return vec3(0.21045425534248352 * l_0 + 0.79361778497695923 * m_0 - 0.0040720468387007713 * s_0, 1.9779984951019287 * l_0 - 2.4285922050476074 * m_0 + 0.45059370994567871 * s_0, 0.025904037058353424 * l_0 + 0.7827717661857605 * m_0 - 0.80867576599121094 * s_0);
}

float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

vec3 oklab_to_linear_0(vec3 lab_0)
{
    float _S6 = lab_0.x;
    float _S7 = lab_0.y;
    float _S8 = lab_0.z;
    float l_1 = _S6 + 0.39633777737617493 * _S7 + 0.21580375730991364 * _S8;
    float m_1 = _S6 - 0.10556134581565857 * _S7 - 0.063854172825813293 * _S8;
    float s_1 = _S6 - 0.089484177529811859 * _S7 - 1.2914855480194092 * _S8;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(vec3(4.0767416954040527 * l_2 - 3.3077116012573242 * m_2 + 0.23096993565559387 * s_2, -1.2684379816055298 * l_2 + 2.6097574234008789 * m_2 - 0.34131938219070435 * s_2, -0.0041960864327847958 * l_2 - 0.70341861248016357 * m_2 + 1.7076146602630615 * s_2), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
}

uint pack2f16_0(vec2 v_1)
{
    return ((packHalf2x16(vec2((v_1.x),0.0))) & 65535U) | (((packHalf2x16(vec2((v_1.y),0.0))) & 65535U) << 16U);
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint tileW_0 = uint(u_mac_0.origin_0.z);
    bool _S9;
    if((gl_GlobalInvocationID.x) >= tileW_0)
    {
        _S9 = true;
    }
    else
    {
        _S9 = (gl_GlobalInvocationID.y) >= tileW_0;
    }
    if(_S9)
    {
        return;
    }
    int fullSz_0 = u_mac_0.origin_0.w;
    uint macW_0 = u_mac_0.params_0.y;
    int _S10 = int(macW_0 - 1U);
    bool _S11 = (u_mac_0.params_0.x) == 1U;
    int gridSz_0;
    if(_S11)
    {
        gridSz_0 = int(u_mac_0.params_0.z);
    }
    else
    {
        gridSz_0 = fullSz_0;
    }
    int gx_0 = pmod_i32_0(u_mac_0.origin_0.x + int(gl_GlobalInvocationID.x), gridSz_0);
    int gy_0 = pmod_i32_0(u_mac_0.origin_0.y + int(gl_GlobalInvocationID.y), gridSz_0);
    float _S12 = float(gridSz_0);
    float _S13 = float(macW_0);
    float fx_0 = (float(gx_0) + 0.5) / _S12 * _S13 - 0.5;
    float fy_0 = (float(gy_0) + 0.5) / _S12 * _S13 - 0.5;
    int ix_0 = int(floor(fx_0));
    int iy_0 = int(floor(fy_0));
    vec4 wx_0 = bspline_w_0(fx_0 - float(ix_0));
    vec4 wy_0 = bspline_w_0(fy_0 - float(iy_0));
    float  _S14[4] = float[](wx_0.x, wx_0.y, wx_0.z, wx_0.w);
    float  _S15[4] = float[](wy_0.x, wy_0.y, wy_0.z, wy_0.w);
    const vec4 _S16 = vec4(0.0, 0.0, 0.0, 0.0);
    int oy_0 = 0;
    vec4 mac_0 = _S16;
    for(;;)
    {
        if(oy_0 < 4)
        {
        }
        else
        {
            break;
        }
        uint _S17 = uint((iy_0 + oy_0 - 1) & _S10) * macW_0;
        int ox_0 = 0;
        vec4 row_0 = _S16;
        for(;;)
        {
            if(ox_0 < 4)
            {
            }
            else
            {
                break;
            }
            vec4 row_1 = row_0 + _S14[ox_0] * coarseMac_0._data[uint(_S17 + uint((ix_0 + ox_0 - 1) & _S10))];
            ox_0 = ox_0 + 1;
            row_0 = row_1;
        }
        vec4 mac_1 = mac_0 + _S15[oy_0] * row_0;
        oy_0 = oy_0 + 1;
        mac_0 = mac_1;
    }
    uint idx_1 = gl_GlobalInvocationID.y * tileW_0 + gl_GlobalInvocationID.x;
    if(_S11)
    {
        tileH_0._data[uint(idx_1)] = tileH_0._data[uint(idx_1)] + mac_0.x * (float(u_mac_0.params_0.z) / max(float(fullSz_0), 1.0));
        return;
    }
    tileH_0._data[uint(idx_1)] = tileH_0._data[uint(idx_1)] + mac_0.x;
    float _S18 = mac_0.y;
    float _S19 = mac_0.z;
    float _S20 = mac_0.w;
    if((abs(_S18) + abs(_S19) + abs(_S20)) > 9.99999997475242708e-07)
    {
        vec2 ar0_0 = unpack2f16_0(tileAlbR0_0._data[uint(idx_1)]);
        vec2 ar1_0 = unpack2f16_0(tileAlbR1_0._data[uint(idx_1)]);
        vec3 lab0_0 = linear_to_oklab_0(clamp(vec3(ar0_0.x, ar0_0.y, ar1_0.x), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)));
        vec3 alb_out_0 = oklab_to_linear_0(vec3(clamp(lab0_0.x + _S18, 0.0099999997764825821, 0.99000000953674316), clamp(lab0_0.y + _S19 * p_f32_0(656U), -0.37999999523162842, 0.37999999523162842), clamp(lab0_0.z + _S19 * p_f32_0(657U), -0.37999999523162842, 0.37999999523162842)));
        float rgh_out_0 = clamp(ar1_0.y + _S20, 0.045000001788139343, 0.98000001907348633);
        tileAlbR0_0._data[uint(idx_1)] = pack2f16_0(vec2(alb_out_0.x, alb_out_0.y));
        tileAlbR1_0._data[uint(idx_1)] = pack2f16_0(vec2(alb_out_0.z, rgh_out_0));
    }
    return;
}

