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
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} srcScalar_0;
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint W_0 = uint(u_mac_0.origin_0.z);
    bool _S1;
    if((gl_GlobalInvocationID.x) >= W_0)
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gl_GlobalInvocationID.y) >= W_0;
    }
    if(_S1)
    {
        return;
    }
    uint idx_0 = gl_GlobalInvocationID.y * W_0 + gl_GlobalInvocationID.x;
    uint ch_0 = u_mac_0.params_0.x;
    if(ch_0 == 3U)
    {
        coarseMac_0._data[uint(idx_0)] = vec4(0.0, 0.0, 0.0, 0.0);
        return;
    }
    vec4 cur_0;
    bool _S2 = ch_0 == 0U;
    vec4 _S3;
    if(_S2)
    {
        _S3 = vec4(0.0, 0.0, 0.0, 0.0);
    }
    else
    {
        _S3 = coarseMac_0._data[uint(idx_0)];
    }
    cur_0 = _S3;
    float v_0 = srcScalar_0._data[uint(idx_0)];
    if(_S2)
    {
        cur_0[0] = v_0;
    }
    else
    {
        if(ch_0 == 1U)
        {
            cur_0[1] = v_0;
        }
        else
        {
            cur_0[2] = v_0;
        }
    }
    coarseMac_0._data[uint(idx_0)] = cur_0;
    return;
}

