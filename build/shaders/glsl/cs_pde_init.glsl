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
layout(std430, binding = 5) buffer StructuredBuffer_vectorx3Cuintx2C2x3E_t_0 {
    uvec2 _data[];
} weathOut_0;

#line 19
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


#line 41 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 42
    uint N_0 = u_pyr_0.dims_0.x;

#line 42
    bool _S1;
    if((gl_GlobalInvocationID.x) >= N_0)
    {

#line 43
        _S1 = true;

#line 43
    }
    else
    {

#line 43
        _S1 = (gl_GlobalInvocationID.y) >= N_0;

#line 43
    }

#line 43
    if(_S1)
    {

#line 43
        return;
    }

#line 44
    uint idx_1 = gl_GlobalInvocationID.y * N_0 + gl_GlobalInvocationID.x;
    uint hOff_0 = u_pyr_0.dims_0.z;
    uint m_0 = N_0 - 1U;

#line 53
    float curv_0 = clamp((0.25 * (bufIn_0._data[uint(hOff_0 + gl_GlobalInvocationID.y * N_0 + ((gl_GlobalInvocationID.x + m_0) & m_0))] + bufIn_0._data[uint(hOff_0 + gl_GlobalInvocationID.y * N_0 + ((gl_GlobalInvocationID.x + 1U) & m_0))] + bufIn_0._data[uint(hOff_0 + ((gl_GlobalInvocationID.y + m_0) & m_0) * N_0 + gl_GlobalInvocationID.x)] + bufIn_0._data[uint(hOff_0 + ((gl_GlobalInvocationID.y + 1U) & m_0) * N_0 + gl_GlobalInvocationID.x)]) - bufIn_0._data[uint(hOff_0 + idx_1)]) * max(p_f32_0(1206U), 1.0), -1.0, 1.0);
    float _S2 = max(curv_0, 0.0);



    weathOut_0._data[uint(idx_1)] = uvec2(pack2f16_0(vec2(clamp(p_f32_0(8U) + _S2 * 0.44999998807907104, 0.0, 1.0), clamp(max(- curv_0, 0.0) * 0.25, 0.0, 1.0))), pack2f16_0(vec2(clamp(_S2 * p_f32_0(1205U) * 0.40000000596046448, 0.0, 1.0), clamp(_S2 * 0.34999999403953552, 0.0, 1.0))));
    return;
}

