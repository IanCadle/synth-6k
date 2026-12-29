#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct PtCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
};

layout(binding = 0)
layout(std140) uniform block_PtCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
}u_pt_0;
layout(binding = 1)
uniform texture2D ptSrc_0;

layout(rgba8)
writeonly
layout(binding = 2)
uniform image2D ptDst_0;

int pmod_i32_0(int v_0, int p_0)
{
    int r_0 = v_0 % p_0;
    int _S1;
    if(r_0 < 0)
    {
        _S1 = r_0 + p_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

vec3 srgb_to_linear_0(vec3 s_in_0)
{
    vec3 s_0 = clamp(s_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_0 = pow(max((s_0 + 0.054999999701976776) / 1.0549999475479126, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(2.4000000953674316, 2.4000000953674316, 2.4000000953674316));
    vec3 lo_0 = s_0 / 12.920000076293945;
    float _S2;
    if((s_0.x) <= 0.040449999272823334)
    {
        _S2 = lo_0.x;
    }
    else
    {
        _S2 = hi_0.x;
    }
    float _S3;
    if((s_0.y) <= 0.040449999272823334)
    {
        _S3 = lo_0.y;
    }
    else
    {
        _S3 = hi_0.y;
    }
    float _S4;
    if((s_0.z) <= 0.040449999272823334)
    {
        _S4 = lo_0.z;
    }
    else
    {
        _S4 = hi_0.z;
    }
    return vec3(_S2, _S3, _S4);
}

vec4 pt_load_0(ivec2 p_1, ivec2 srcDim_0, bool wrap_0, bool decSrgb_0)
{
    ivec2 c_0;
    if(wrap_0)
    {
        int _S5 = pmod_i32_0(p_1.x, srcDim_0.x);
        int _S6 = pmod_i32_0(p_1.y, srcDim_0.y);
        c_0 = ivec2(_S5, _S6);
    }
    else
    {
        c_0 = clamp(p_1, ivec2(0, 0), srcDim_0 - ivec2(1, 1));
    }
    ivec3 _S7 = ivec3(c_0, 0);
    vec4 v_1 = (texelFetch((ptSrc_0), ((_S7)).xy, ((_S7)).z));
    if(decSrgb_0)
    {
        return vec4(srgb_to_linear_0(v_1.xyz), v_1.w);
    }
    return v_1;
}

vec3 linear_to_srgb_0(vec3 c_in_0)
{
    vec3 c_1 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_1, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_1 * 12.920000076293945;
    float _S8;
    if((c_1.x) <= 0.0031308000907301903)
    {
        _S8 = lo_1.x;
    }
    else
    {
        _S8 = hi_1.x;
    }
    float _S9;
    if((c_1.y) <= 0.0031308000907301903)
    {
        _S9 = lo_1.y;
    }
    else
    {
        _S9 = hi_1.y;
    }
    float _S10;
    if((c_1.z) <= 0.0031308000907301903)
    {
        _S10 = lo_1.z;
    }
    else
    {
        _S10 = hi_1.z;
    }
    return vec3(_S8, _S9, _S10);
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint dstW_0 = u_pt_0.dims_0.x;
    uint dstH_0 = u_pt_0.dims_0.y;
    bool _S11;
    if((gl_GlobalInvocationID.x) >= dstW_0)
    {
        _S11 = true;
    }
    else
    {
        _S11 = (gl_GlobalInvocationID.y) >= dstH_0;
    }
    if(_S11)
    {
        return;
    }
    uint srcW_0 = u_pt_0.dims_0.z;
    uint srcH_0 = u_pt_0.dims_0.w;
    bool dstSrgb_0 = (u_pt_0.flags_0.x) != 0U;
    bool wrap_1 = (u_pt_0.flags_0.y) != 0U;
    bool srcDec_0 = (u_pt_0.flags_0.z) != 0U;
    if(dstW_0 == srcW_0)
    {
        _S11 = dstH_0 == srcH_0;
    }
    else
    {
        _S11 = false;
    }
    if(_S11)
    {
        _S11 = srcDec_0 == dstSrgb_0;
    }
    else
    {
        _S11 = false;
    }
    if(_S11)
    {
        ivec3 _S12 = ivec3(ivec2(gl_GlobalInvocationID.xy), 0);
        imageStore((ptDst_0), (ivec2(gl_GlobalInvocationID.xy)), clamp((texelFetch((ptSrc_0), ((_S12)).xy, ((_S12)).z)), vec4(0.0, 0.0, 0.0, 0.0), vec4(1.0, 1.0, 1.0, 1.0)));
        return;
    }
    ivec2 srcDim_1 = ivec2(int(srcW_0), int(srcH_0));
    vec2 sp_0 = (vec2(gl_GlobalInvocationID.xy) + 0.5) / vec2(float(dstW_0), float(dstH_0)) * vec2(float(srcW_0), float(srcH_0)) - 0.5;
    vec2 _S13 = floor(sp_0);
    ivec2 _S14 = ivec2(_S13);
    vec2 f_0 = sp_0 - _S13;
    vec4 c00_0 = pt_load_0(_S14, srcDim_1, wrap_1, srcDec_0);
    vec4 c10_0 = pt_load_0(_S14 + ivec2(1, 0), srcDim_1, wrap_1, srcDec_0);
    vec4 c01_0 = pt_load_0(_S14 + ivec2(0, 1), srcDim_1, wrap_1, srcDec_0);
    vec4 c11_0 = pt_load_0(_S14 + ivec2(1, 1), srcDim_1, wrap_1, srcDec_0);
    vec4 _S15 = vec4(f_0.x);
    vec4 blended_0 = mix(mix(c00_0, c10_0, _S15), mix(c01_0, c11_0, _S15), vec4(f_0.y));
    vec3 rgbOut_0;
    if(dstSrgb_0)
    {
        rgbOut_0 = linear_to_srgb_0(blended_0.xyz);
    }
    else
    {
        rgbOut_0 = blended_0.xyz;
    }
    imageStore((ptDst_0), (ivec2(gl_GlobalInvocationID.xy)), clamp(vec4(rgbOut_0, blended_0.w), vec4(0.0, 0.0, 0.0, 0.0), vec4(1.0, 1.0, 1.0, 1.0)));
    return;
}

