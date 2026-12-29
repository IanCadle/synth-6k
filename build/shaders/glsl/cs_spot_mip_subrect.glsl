#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct SpotMipSubCfg_0
{
    uvec4 p0_0;
    uvec4 p1_0;
};

layout(binding = 0)
layout(std140) uniform block_SpotMipSubCfg_0
{
    uvec4 p0_0;
    uvec4 p1_0;
}u_sm_0;
layout(binding = 1)
uniform texture2D smSrc0_0;

layout(binding = 2)
uniform texture2D smSrc1_0;

layout(rgba8)
writeonly
layout(binding = 3)
uniform image2D smDst0_0;

layout(rgba8)
writeonly
layout(binding = 4)
uniform image2D smDst1_0;

vec3 srgb_to_linear_0(vec3 s_in_0)
{
    vec3 s_0 = clamp(s_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_0 = pow(max((s_0 + 0.054999999701976776) / 1.0549999475479126, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(2.4000000953674316, 2.4000000953674316, 2.4000000953674316));
    vec3 lo_0 = s_0 / 12.920000076293945;
    float _S1;
    if((s_0.x) <= 0.040449999272823334)
    {
        _S1 = lo_0.x;
    }
    else
    {
        _S1 = hi_0.x;
    }
    float _S2;
    if((s_0.y) <= 0.040449999272823334)
    {
        _S2 = lo_0.y;
    }
    else
    {
        _S2 = hi_0.y;
    }
    float _S3;
    if((s_0.z) <= 0.040449999272823334)
    {
        _S3 = lo_0.z;
    }
    else
    {
        _S3 = hi_0.z;
    }
    return vec3(_S1, _S2, _S3);
}

vec3 sm_unpack_n_0(vec2 nxy_u_0)
{
    vec2 nxy_0 = nxy_u_0 * 2.0 - 1.0;
    return normalize(vec3(nxy_0, sqrt(max(1.0 - dot(nxy_0, nxy_0), 0.0024999999441206455))));
}

vec2 clamp_normal_disk_0(vec2 nxy_in_0, float lim_0)
{
    float l_0 = length(nxy_in_0);
    vec2 _S4;
    if(l_0 > lim_0)
    {
        _S4 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07));
    }
    else
    {
        _S4 = nxy_in_0;
    }
    return _S4;
}

vec3 linear_to_srgb_0(vec3 c_in_0)
{
    vec3 c_0 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_0 * 12.920000076293945;
    float _S5;
    if((c_0.x) <= 0.0031308000907301903)
    {
        _S5 = lo_1.x;
    }
    else
    {
        _S5 = hi_1.x;
    }
    float _S6;
    if((c_0.y) <= 0.0031308000907301903)
    {
        _S6 = lo_1.y;
    }
    else
    {
        _S6 = hi_1.y;
    }
    float _S7;
    if((c_0.z) <= 0.0031308000907301903)
    {
        _S7 = lo_1.z;
    }
    else
    {
        _S7 = hi_1.z;
    }
    return vec3(_S5, _S6, _S7);
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint dstH_0 = u_sm_0.p0_0.y;
    bool _S8;
    if((gl_GlobalInvocationID.x) >= (u_sm_0.p0_0.x))
    {
        _S8 = true;
    }
    else
    {
        _S8 = (gl_GlobalInvocationID.y) >= dstH_0;
    }
    if(_S8)
    {
        return;
    }
    ivec2 maxC_0 = ivec2(max(int(u_sm_0.p1_0.x) - 1, 0), max(int(u_sm_0.p1_0.y) - 1, 0));
    ivec2 b_0 = ivec2(int(u_sm_0.p0_0.z + gl_GlobalInvocationID.x * 2U), int(u_sm_0.p0_0.w + gl_GlobalInvocationID.y * 2U));
    ivec3 _S9 = ivec3(min(b_0, maxC_0), 0);
    vec4 a00_0 = (texelFetch((smSrc0_0), ((_S9)).xy, ((_S9)).z));
    ivec3 _S10 = ivec3(min(b_0 + ivec2(1, 0), maxC_0), 0);
    vec4 a10_0 = (texelFetch((smSrc0_0), ((_S10)).xy, ((_S10)).z));
    ivec3 _S11 = ivec3(min(b_0 + ivec2(0, 1), maxC_0), 0);
    vec4 a01_0 = (texelFetch((smSrc0_0), ((_S11)).xy, ((_S11)).z));
    ivec3 _S12 = ivec3(min(b_0 + ivec2(1, 1), maxC_0), 0);
    vec4 a11_0 = (texelFetch((smSrc0_0), ((_S12)).xy, ((_S12)).z));
    vec4 n00_0 = (texelFetch((smSrc1_0), ((_S9)).xy, ((_S9)).z));
    vec4 n10_0 = (texelFetch((smSrc1_0), ((_S10)).xy, ((_S10)).z));
    vec4 n01_0 = (texelFetch((smSrc1_0), ((_S11)).xy, ((_S11)).z));
    vec4 n11_0 = (texelFetch((smSrc1_0), ((_S12)).xy, ((_S12)).z));
    vec3 avg_N_0 = 0.25 * (sm_unpack_n_0(n00_0.xy) + sm_unpack_n_0(n10_0.xy) + sm_unpack_n_0(n01_0.xy) + sm_unpack_n_0(n11_0.xy));
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448, 1.0);
    vec2 nxy_c_0 = clamp_normal_disk_0((avg_N_0 / len_N_0).xy, 0.99500000476837158);
    float r_avg_0 = 0.25 * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);
    float ao_avg_0 = 0.25 * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
    float h_avg_0 = 0.25 * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);
    imageStore((smDst0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(linear_to_srgb_0(0.25 * (srgb_to_linear_0(a00_0.xyz) + srgb_to_linear_0(a10_0.xyz) + srgb_to_linear_0(a01_0.xyz) + srgb_to_linear_0(a11_0.xyz))), clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5 * (max(1.0 - len_N_0, 0.0) / max(len_N_0, 0.25)), 0.0020250000525265932, 0.9604000449180603), 0.25), 0.045000001788139343, 0.98000001907348633)));
    imageStore((smDst1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nxy_c_0.x, 0.5 + 0.5 * nxy_c_0.y, ao_avg_0, h_avg_0));
    return;
}

