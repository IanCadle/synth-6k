#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;

#line 8 0
struct PyrCfg_0
{
    uvec4 dims_0;
};

layout(binding = 1)
layout(std140) uniform block_PyrCfg_0
{
    uvec4 dims_0;
}u_pyr_0;

#line 16
layout(std430, binding = 4) readonly buffer StructuredBuffer_vectorx3Cuintx2C2x3E_t_0 {
    uvec2 _data[];
} weathIn_0;

#line 14
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} bufIn_0;

#line 9 1
struct PresetCore_0
{
    vec4  data_0[544];
};


#line 12 0
layout(binding = 0)
layout(std140) uniform block_PresetCore_0
{
    vec4  data_0[544];
}u_preset_0;
layout(std430, binding = 5) buffer StructuredBuffer_vectorx3Cuintx2C2x3E_t_1 {
    uvec2 _data[];
} weathOut_0;

#line 17 1
vec2 unpack2f16_0(uint p_0)
{

#line 18
    return vec2((unpackHalf2x16((p_0 & 65535U)).x), (unpackHalf2x16(((p_0 >> 16U) & 65535U)).x));
}


#line 19 0
float p_f32_0(uint idx_0)
{

#line 20
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}


#line 13 1
uint pack2f16_0(vec2 v_0)
{

#line 14
    return ((packHalf2x16(vec2((v_0.x),0.0))) & 65535U) | (((packHalf2x16(vec2((v_0.y),0.0))) & 65535U) << 16U);
}


#line 63 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 64
    uint N_0 = u_pyr_0.dims_0.x;

#line 64
    bool _S1;
    if((gl_GlobalInvocationID.x) >= N_0)
    {

#line 65
        _S1 = true;

#line 65
    }
    else
    {

#line 65
        _S1 = (gl_GlobalInvocationID.y) >= N_0;

#line 65
    }

#line 65
    if(_S1)
    {

#line 65
        return;
    }

#line 66
    uint m_0 = N_0 - 1U;
    uint x_0 = gl_GlobalInvocationID.x;
    uint y_0 = gl_GlobalInvocationID.y;
    uint _S2 = y_0 * N_0;

#line 69
    uint idx_1 = _S2 + x_0;
    uint hOff_0 = u_pyr_0.dims_0.z;

    uvec2 stC_0 = weathIn_0._data[uint(idx_1)];
    vec2 wcC_0 = unpack2f16_0(stC_0.x);
    vec2 btC_0 = unpack2f16_0(stC_0.y);

    uint _S3 = (x_0 + m_0) & m_0;

#line 76
    uvec2 stL_0 = weathIn_0._data[uint(_S2 + _S3)];
    uint _S4 = (x_0 + 1U) & m_0;

#line 77
    uvec2 stR_0 = weathIn_0._data[uint(_S2 + _S4)];
    uint _S5 = ((y_0 + m_0) & m_0) * N_0;

#line 78
    uvec2 stU_0 = weathIn_0._data[uint(_S5 + x_0)];
    uint _S6 = ((y_0 + 1U) & m_0) * N_0;

#line 79
    uvec2 stD_0 = weathIn_0._data[uint(_S6 + x_0)];

    vec2 wcAvg_0 = 0.25 * (unpack2f16_0(stL_0.x) + unpack2f16_0(stR_0.x) + unpack2f16_0(stU_0.x) + unpack2f16_0(stD_0.x));
    vec2 btAvg_0 = 0.25 * (unpack2f16_0(stL_0.y) + unpack2f16_0(stR_0.y) + unpack2f16_0(stU_0.y) + unpack2f16_0(stD_0.y));


    uint _S7 = hOff_0 + _S2;



    float concavity_0 = clamp((0.25 * (bufIn_0._data[uint(_S7 + _S3)] + bufIn_0._data[uint(_S7 + _S4)] + bufIn_0._data[uint(hOff_0 + _S5 + x_0)] + bufIn_0._data[uint(hOff_0 + _S6 + x_0)]) - bufIn_0._data[uint(hOff_0 + idx_1)]) * max(p_f32_0(1206U), 1.0), -1.0, 1.0);

#line 97
    float rgx_0 = p_f32_0(1201U);
    float rgy_0 = p_f32_0(1202U);
    int _S8 = int(N_0);

#line 99
    int _S9 = int(m_0);

#line 104
    float _S10 = wcC_0.x;

#line 104
    float _S11 = max(concavity_0, 0.0);

#line 104
    float W_next_0 = clamp(mix(_S10, wcAvg_0.x, clamp(p_f32_0(1207U), 0.05000000074505806, 0.23999999463558197)) + clamp(length(vec2(rgx_0, rgy_0)) * 0.2199999988079071, 0.0, 0.25) * (unpack2f16_0(weathIn_0._data[uint(uint((int(y_0) - int(round(float((int(sign((rgy_0))))))) + _S8) & _S9) * N_0 + uint((int(x_0) - int(round(float((int(sign((rgx_0))))))) + _S8) & _S9))].x).x - _S10) + 0.11999999731779099 * clamp(p_f32_0(1203U), 0.0, 1.0) * _S11 - 0.039999999105930328 * max(- concavity_0, 0.0), 0.0, 1.0);

    float _S12 = btC_0.x;



    weathOut_0._data[uint(idx_1)] = uvec2(pack2f16_0(vec2(W_next_0, clamp(mix(wcC_0.y, wcAvg_0.y, 0.10000000149011612) + 0.15000000596046448 * clamp(p_f32_0(1204U), 0.0, 1.0) * W_next_0 * clamp(0.5 - concavity_0, 0.0, 1.0), 0.0, 1.0))), pack2f16_0(vec2(clamp(mix(_S12, btAvg_0.x, 0.11999999731779099) + 0.14000000059604645 * (clamp(p_f32_0(1205U), 0.0, 1.0) * W_next_0 * (1.0 - _S12) * clamp(0.34999999403953552 + concavity_0, 0.0, 1.0)), 0.0, 1.0), clamp(mix(btC_0.y, btAvg_0.y, 0.18000000715255737) + 0.18000000715255737 * clamp(p_f32_0(1200U), 0.0, 1.0) * _S11, 0.0, 1.0))));
    return;
}

