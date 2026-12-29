#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
};

layout(binding = 0)
layout(std140) uniform block_NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
}u_cfg_0;
layout(binding = 2)
uniform texture2DArray srcState_0;

layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_weights_0;
layout(rgba8)
writeonly
layout(binding = 5)
uniform image2D outAlbedoRough_0;

layout(rgba8)
writeonly
layout(binding = 6)
uniform image2D outNormalAoHeight_0;

vec3 nca_ycocg_to_srgb_0(float Y_0, float Co_0, float Cg_0)
{
    float t_0 = Y_0 - 0.5 * Cg_0;
    float b_0 = t_0 - 0.5 * Co_0;
    return clamp(vec3(b_0 + Co_0, t_0 + Cg_0, b_0), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
}

vec2 clamp_normal_disk_0(vec2 nxy_in_0, float lim_0)
{
    float l_0 = length(nxy_in_0);
    vec2 _S1;
    if(l_0 > lim_0)
    {
        _S1 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07));
    }
    else
    {
        _S1 = nxy_in_0;
    }
    return _S1;
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint W_0 = u_cfg_0.dims_0.x;
    bool _S2;
    if((gl_GlobalInvocationID.x) >= W_0)
    {
        _S2 = true;
    }
    else
    {
        _S2 = (gl_GlobalInvocationID.y) >= W_0;
    }
    if(_S2)
    {
        return;
    }
    int sx_0 = int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.x;
    int sy_0 = int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.y;
    uvec2 dstXY_0 = uvec2(uint(int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.z), uint(int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.w));
    ivec4 _S3 = ivec4(sx_0, sy_0, 0, 0);
    ivec4 _S4 = ivec4(sx_0, sy_0, 1, 0);
    vec4 p0_0 = u_weights_0._data[uint(0U)] + u_weights_0._data[uint(2U)] * (texelFetch((srcState_0), ((_S3)).xyz, ((_S3)).w));
    vec4 p1_0 = u_weights_0._data[uint(1U)] + u_weights_0._data[uint(3U)] * (texelFetch((srcState_0), ((_S4)).xyz, ((_S4)).w));
    vec3 alb_srgb_0 = nca_ycocg_to_srgb_0(p0_0.x, p0_0.y, p0_0.z);
    float rgh_0 = clamp(p0_0.w, 0.045000001788139343, 0.98000001907348633);
    float nr_0;
    if((u_cfg_0.aux_0.x) > 0.0)
    {
        nr_0 = clamp(u_cfg_0.aux_0.x, 0.05000000074505806, 1.0);
    }
    else
    {
        nr_0 = 1.0;
    }
    vec2 nxy_0 = clamp_normal_disk_0(p1_0.xy, 0.95999997854232788);
    vec2 nEnc_0;
    if(nr_0 < 0.99989998340606689)
    {
        nEnc_0 = clamp(nxy_0 / nr_0, vec2(-1.0, -1.0), vec2(1.0, 1.0));
    }
    else
    {
        nEnc_0 = nxy_0;
    }
    float ao_0 = clamp(p1_0.z, 0.0, 1.0);
    float height_0 = clamp(p1_0.w, 0.0, 1.0);
    ivec2 _S5 = ivec2(dstXY_0);
    imageStore((outAlbedoRough_0), (_S5), vec4(alb_srgb_0, rgh_0));
    imageStore((outNormalAoHeight_0), (_S5), vec4(0.5 + 0.5 * nEnc_0.x, 0.5 + 0.5 * nEnc_0.y, ao_0, height_0));
    return;
}

