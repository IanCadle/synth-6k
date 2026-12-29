#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
};

layout(binding = 0)
layout(std140) uniform block_BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
}u_bcn_0;
layout(binding = 7)
uniform texture2D srcExt_0;

layout(std430, binding = 9) buffer StructuredBuffer_t_0 {
    uint _data[];
} alphaHist_0;
float pick_ch4_0(vec4 v_0, uint ch_0)
{
    if(ch_0 == 1U)
    {
        return v_0.y;
    }
    if(ch_0 == 2U)
    {
        return v_0.z;
    }
    if(ch_0 == 3U)
    {
        return v_0.w;
    }
    return v_0.x;
}

uint bayer8_0(uint x_0, uint y_0)
{
    uint y0_0 = y_0 & 1U;
    uint y1_0 = (y_0 >> 1U) & 1U;
    uint y2_0 = (y_0 >> 2U) & 1U;
    uint y3_0 = (y_0 >> 3U) & 1U;
    return (((0U | (((((x_0 & 1U) ^ y0_0) << 1U) | y0_0) << 6U)) | ((((((x_0 >> 1U) & 1U) ^ y1_0) << 1U) | y1_0) << 4U)) | ((((((x_0 >> 2U) & 1U) ^ y2_0) << 1U) | y2_0) << 2U)) | (((((x_0 >> 3U) & 1U) ^ y3_0) << 1U) | y3_0);
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint h_0 = u_bcn_0.dims_0.y;
    bool _S1;
    if((gl_GlobalInvocationID.x) >= (u_bcn_0.dims_0.x))
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gl_GlobalInvocationID.y) >= h_0;
    }
    if(_S1)
    {
        return;
    }
    uint alphaSlot_0 = (u_bcn_0.dims_0.z) & 3U;
    bool isRefMip0_0 = ((u_bcn_0.dims_0.w) & 1U) != 0U;
    float cutoff_0;
    if((u_bcn_0.meta_0.x) > 0.0)
    {
        cutoff_0 = u_bcn_0.meta_0.x;
    }
    else
    {
        cutoff_0 = 0.5;
    }
    ivec3 _S2 = ivec3(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y), 0);
    float a_0 = clamp(pick_ch4_0((texelFetch((srcExt_0), ((_S2)).xy, ((_S2)).z)), alphaSlot_0), 0.0, 1.0);
    if(isRefMip0_0)
    {
        uint _S3 = atomicAdd(alphaHist_0._data[uint(257U)], 1U);
        if(a_0 >= cutoff_0)
        {
            uint _S4 = atomicAdd(alphaHist_0._data[uint(256U)], 1U);
        }
    }
    else
    {
        uint _S5 = min(uint(floor(a_0 * 255.0 + 0.5)), 255U);
        uint s_0 = bayer8_0((gl_GlobalInvocationID.x) & 15U, (gl_GlobalInvocationID.y) & 15U);
        uint _S6 = atomicAdd(alphaHist_0._data[uint(_S5)], 1U);
        uint _S7 = atomicAdd(alphaHist_0._data[uint(264U + _S5 * 256U + s_0)], 1U);
    }
    return;
}

