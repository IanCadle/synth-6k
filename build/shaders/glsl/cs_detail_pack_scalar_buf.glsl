#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct DetailPackCfg_0
{
    uvec4 dims_0;
    vec4 params_0;
};

layout(binding = 0)
layout(std140) uniform block_DetailPackCfg_0
{
    uvec4 dims_0;
    vec4 params_0;
}u_dp_0;
layout(binding = 1)
uniform texture2D dpS0_0;

layout(binding = 2)
uniform texture2D dpS1_0;

layout(std430, binding = 3) buffer StructuredBuffer_uint_t_0 {
    uint _data[];
} dpOutScalarBuf_0;
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint srcH_0 = u_dp_0.dims_0.y;
    uint strideU32_0 = u_dp_0.dims_0.z;
    uint mode_0 = u_dp_0.dims_0.w;
    bool _S1;
    if((gl_GlobalInvocationID.x) >= (u_dp_0.dims_0.x))
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gl_GlobalInvocationID.y) >= srcH_0;
    }
    if(_S1)
    {
        return;
    }
    ivec3 _S2 = ivec3(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y), 0);
    const vec4 _S3 = vec4(0.0, 0.0, 0.0, 0.0);
    const vec4 _S4 = vec4(1.0, 1.0, 1.0, 1.0);
    vec4 a_0 = clamp((texelFetch((dpS0_0), ((_S2)).xy, ((_S2)).z)), _S3, _S4);
    ivec3 _S5 = ivec3(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y), 0);
    vec4 n_0 = clamp((texelFetch((dpS1_0), ((_S5)).xy, ((_S5)).z)), _S3, _S4);
    vec4 v_0;
    if(mode_0 == 0U)
    {
        v_0 = vec4(a_0.w, n_0.z, n_0.w, dot(a_0.xyz, vec3(0.29899999499320984, 0.58700001239776611, 0.11400000005960464)));
    }
    else
    {
        if(mode_0 == 2U)
        {
            v_0 = vec4(n_0.x, n_0.y, a_0.w, n_0.z);
        }
        else
        {
            v_0 = vec4(n_0.x, n_0.y, a_0.w, n_0.w);
        }
    }
    dpOutScalarBuf_0._data[uint(gl_GlobalInvocationID.y * strideU32_0 + gl_GlobalInvocationID.x)] = ((uint(clamp(round(v_0.x * 255.0), 0.0, 255.0)) | (uint(clamp(round(v_0.y * 255.0), 0.0, 255.0)) << 8U)) | (uint(clamp(round(v_0.z * 255.0), 0.0, 255.0)) << 16U)) | (uint(clamp(round(v_0.w * 255.0), 0.0, 255.0)) << 24U);
    return;
}

