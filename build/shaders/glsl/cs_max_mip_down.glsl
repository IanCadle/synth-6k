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

#line 15
layout(std430, binding = 3) buffer StructuredBuffer_float_t_0 {
    float _data[];
} bufOut_0;

#line 25
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 26
    uint dstW_0 = u_pyr_0.dims_0.y;

#line 26
    bool _S1;
    if((gl_GlobalInvocationID.x) >= dstW_0)
    {

#line 27
        _S1 = true;

#line 27
    }
    else
    {

#line 27
        _S1 = (gl_GlobalInvocationID.y) >= dstW_0;

#line 27
    }

#line 27
    if(_S1)
    {

#line 27
        return;
    }

#line 28
    uint srcW_0 = u_pyr_0.dims_0.x;
    uint sx_0 = (gl_GlobalInvocationID.x) << 1U;
    uint sy_0 = (gl_GlobalInvocationID.y) << 1U;
    uint sOff_0 = u_pyr_0.dims_0.z;
    uint _S2 = sOff_0 + sy_0 * srcW_0;
    uint _S3 = srcW_0 - 1U;

#line 33
    uint _S4 = min(sx_0 + 1U, _S3);
    uint _S5 = sOff_0 + min(sy_0 + 1U, _S3) * srcW_0;

    bufOut_0._data[uint(u_pyr_0.dims_0.w + gl_GlobalInvocationID.y * dstW_0 + gl_GlobalInvocationID.x)] = max(max(bufOut_0._data[uint(_S2 + sx_0)], bufOut_0._data[uint(_S2 + _S4)]), max(bufOut_0._data[uint(_S5 + sx_0)], bufOut_0._data[uint(_S5 + _S4)]));
    return;
}

