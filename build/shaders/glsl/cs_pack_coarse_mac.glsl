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
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} srcScalar_0;
layout(std430, binding = 3) buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} coarseMac_0;
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint W_0 = u_mac_0.params_0.y;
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
    uint _S2 = W_0 - 1U;
    const float  _S3[5] = float[](0.125, 0.25, 0.25, 0.25, 0.125);
    uint dy_0 = 0U;
    float v_0 = 0.0;
    for(;;)
    {
        if(dy_0 < 5U)
        {
        }
        else
        {
            break;
        }
        uint _S4 = ((gl_GlobalInvocationID.y + W_0 + dy_0 - 2U) & _S2) * W_0;
        uint dx_0 = 0U;
        float rs_0 = 0.0;
        for(;;)
        {
            if(dx_0 < 5U)
            {
            }
            else
            {
                break;
            }
            float rs_1 = rs_0 + _S3[dx_0] * srcScalar_0._data[uint(_S4 + ((gl_GlobalInvocationID.x + W_0 + dx_0 - 2U) & _S2))];
            dx_0 = dx_0 + 1U;
            rs_0 = rs_1;
        }
        float v_1 = v_0 + _S3[dy_0] * rs_0;
        dy_0 = dy_0 + 1U;
        v_0 = v_1;
    }
    uint idx_0 = gl_GlobalInvocationID.y * W_0 + gl_GlobalInvocationID.x;
    uint ch_0 = u_mac_0.params_0.x;
    vec4 cur_0 = coarseMac_0._data[uint(idx_0)];
    if(ch_0 == 0U)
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
            if(ch_0 == 2U)
            {
                cur_0[2] = v_0;
            }
            else
            {
                cur_0[3] = v_0;
            }
        }
    }
    coarseMac_0._data[uint(idx_0)] = cur_0;
    return;
}

