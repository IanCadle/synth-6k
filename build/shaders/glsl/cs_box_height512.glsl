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
layout(std430, binding = 4) buffer StructuredBuffer_float_t_0 {
    float _data[];
} tileH_0;
layout(std430, binding = 3) buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} coarseMac_0;
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint subW_0 = u_mac_0.params_0.x;
    bool _S1;
    if((gl_GlobalInvocationID.x) >= subW_0)
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gl_GlobalInvocationID.y) >= subW_0;
    }
    if(_S1)
    {
        return;
    }
    uint stepN_0 = u_mac_0.params_0.y;
    uint _S2 = uint(u_mac_0.origin_0.z);
    uint halo_0 = u_mac_0.params_0.z;
    uint _S3 = halo_0 + gl_GlobalInvocationID.x * stepN_0;
    uint _S4 = halo_0 + gl_GlobalInvocationID.y * stepN_0;
    uint dy_0 = 0U;
    float acc_0 = 0.0;
    for(;;)
    {
        if(dy_0 < stepN_0)
        {
        }
        else
        {
            break;
        }
        uint _S5 = (_S4 + dy_0) * _S2 + _S3;
        uint dx_0 = 0U;
        for(;;)
        {
            if(dx_0 < stepN_0)
            {
            }
            else
            {
                break;
            }
            float acc_1 = acc_0 + tileH_0._data[uint(_S5 + dx_0)];
            dx_0 = dx_0 + 1U;
            acc_0 = acc_1;
        }
        dy_0 = dy_0 + 1U;
    }
    coarseMac_0._data[uint((uint(u_mac_0.origin_0.y) + gl_GlobalInvocationID.y) * 512U + (uint(u_mac_0.origin_0.x) + gl_GlobalInvocationID.x))] = vec4(u_mac_0.faux_0.x + acc_0 / float(stepN_0 * stepN_0) * u_mac_0.faux_0.y, 0.0, 0.0, 0.0);
    return;
}

