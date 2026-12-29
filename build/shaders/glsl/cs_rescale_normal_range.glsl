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
uniform texture2D dpSrc1_0;

layout(rgba8)
writeonly
layout(binding = 2)
uniform image2D dpRescaleDst_0;

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint srcH_0 = u_dp_0.dims_0.y;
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
    vec4 n_0 = (texelFetch((dpSrc1_0), ((_S2)).xy, ((_S2)).z));
    vec2 nEnc_0 = clamp((n_0.xy * 2.0 - 1.0) / clamp(u_dp_0.params_0.x, 0.05000000074505806, 1.0), vec2(-1.0, -1.0), vec2(1.0, 1.0));
    imageStore((dpRescaleDst_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nEnc_0.x, 0.5 + 0.5 * nEnc_0.y, n_0.z, n_0.w));
    return;
}

