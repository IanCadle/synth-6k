#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;

#line 10 0
struct DwtCfg_0
{
    uvec4 dims_0;
    uvec4 aux_0;
    vec4 faux_0;
};

layout(binding = 1)
layout(std140) uniform block_DwtCfg_0
{
    uvec4 dims_0;
    uvec4 aux_0;
    vec4 faux_0;
}u_dwt_0;

#line 20
layout(std430, binding = 4) buffer StructuredBuffer_float_t_0 {
    float _data[];
} dstA_0;

#line 120
layout(local_size_x = 256, local_size_y = 1, local_size_z = 1) in;
void main()
{

#line 121
    uint n_0 = u_dwt_0.dims_0.x;
    if((gl_GlobalInvocationID.x) >= n_0)
    {

#line 122
        return;
    }

#line 123
    uint off_0 = u_dwt_0.aux_0.x;
    uint i_0 = gl_GlobalInvocationID.x;
    uint _S1 = off_0 + i_0;

#line 125
    float r0_0 = dstA_0._data[uint(_S1)];
    uint _S2 = off_0 + n_0 + i_0;

#line 126
    float i0_0 = dstA_0._data[uint(_S2)];
    uint _S3 = off_0 + 2U * n_0 + i_0;

#line 127
    float r1_0 = dstA_0._data[uint(_S3)];
    uint _S4 = off_0 + 3U * n_0 + i_0;

#line 128
    float i1_0 = dstA_0._data[uint(_S4)];
    dstA_0._data[uint(_S1)] = (dstA_0._data[uint(_S1)] + dstA_0._data[uint(_S3)]) * 0.70710676908493042;
    dstA_0._data[uint(_S2)] = (r1_0 - r0_0) * 0.70710676908493042;
    dstA_0._data[uint(_S3)] = (i0_0 + i1_0) * 0.70710676908493042;
    dstA_0._data[uint(_S4)] = (i0_0 - i1_0) * 0.70710676908493042;
    return;
}

