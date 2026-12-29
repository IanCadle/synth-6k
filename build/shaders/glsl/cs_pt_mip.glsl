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
    int _S12 = int(srcW_0);
    int _S13 = int(srcH_0);
    ivec2 srcDim_1 = ivec2(_S12, _S13);
    bool srgb_0 = (u_pt_0.flags_0.x) != 0U;
    if(srcW_0 == (dstW_0 * 2U))
    {
        _S11 = srcH_0 == (dstH_0 * 2U);
    }
    else
    {
        _S11 = false;
    }
    vec4 avg_0;
    if(_S11)
    {
        ivec2 _S14 = ivec2(gl_GlobalInvocationID.xy * 2U);
        vec4 c00_0 = pt_load_0(_S14, srcDim_1, false, srgb_0);
        vec4 c10_0 = pt_load_0(_S14 + ivec2(1, 0), srcDim_1, false, srgb_0);
        vec4 c01_0 = pt_load_0(_S14 + ivec2(0, 1), srcDim_1, false, srgb_0);
        vec4 c11_0 = pt_load_0(_S14 + ivec2(1, 1), srcDim_1, false, srgb_0);
        avg_0 = 0.25 * (c00_0 + c10_0 + c01_0 + c11_0);
    }
    else
    {
        float _S15 = float(srcW_0);
        float _S16 = float(dstW_0);
        float aX_0 = float(gl_GlobalInvocationID.x) * _S15 / _S16;
        float bX_0 = float(gl_GlobalInvocationID.x + 1U) * _S15 / _S16;
        float _S17 = float(srcH_0);
        float _S18 = float(dstH_0);
        float aY_0 = float(gl_GlobalInvocationID.y) * _S17 / _S18;
        float bY_0 = float(gl_GlobalInvocationID.y + 1U) * _S17 / _S18;
        int x0_0 = int(floor(aX_0));
        int _S19 = min(min(int(ceil(bX_0)) - 1, _S12 - 1), x0_0 + 3);
        int y0_0 = int(floor(aY_0));
        int _S20 = min(min(int(ceil(bY_0)) - 1, _S13 - 1), y0_0 + 3);
        const vec4 _S21 = vec4(0.0, 0.0, 0.0, 0.0);
        int iy_0 = y0_0;
        avg_0 = _S21;
        float wSum_0 = 0.0;
        for(;;)
        {
            if(iy_0 <= _S20)
            {
            }
            else
            {
                break;
            }
            int _S22 = iy_0 + 1;
            float _S23 = max(min(float(_S22), bY_0) - max(float(iy_0), aY_0), 0.0);
            vec4 acc_0;
            float wSum_1;
            if(_S23 <= 9.99999997475242708e-07)
            {
                acc_0 = avg_0;
                wSum_1 = wSum_0;
                iy_0 = _S22;
                avg_0 = acc_0;
                wSum_0 = wSum_1;
                continue;
            }
            int ix_0 = x0_0;
            acc_0 = avg_0;
            wSum_1 = wSum_0;
            for(;;)
            {
                if(ix_0 <= _S19)
                {
                }
                else
                {
                    break;
                }
                int _S24 = ix_0 + 1;
                float _S25 = max(min(float(_S24), bX_0) - max(float(ix_0), aX_0), 0.0);
                if(_S25 <= 9.99999997475242708e-07)
                {
                    ix_0 = _S24;
                    continue;
                }
                float w_0 = _S25 * _S23;
                vec4 _S26 = pt_load_0(ivec2(ix_0, iy_0), srcDim_1, false, srgb_0);
                float wSum_2 = wSum_1 + w_0;
                acc_0 = acc_0 + w_0 * _S26;
                wSum_1 = wSum_2;
                ix_0 = _S24;
            }
            iy_0 = _S22;
            avg_0 = acc_0;
            wSum_0 = wSum_1;
        }
        avg_0 = avg_0 / max(wSum_0, 9.99999997475242708e-07);
    }
    vec3 rgbOut_0;
    if(srgb_0)
    {
        rgbOut_0 = linear_to_srgb_0(avg_0.xyz);
    }
    else
    {
        rgbOut_0 = avg_0.xyz;
    }
    imageStore((ptDst_0), (ivec2(gl_GlobalInvocationID.xy)), clamp(vec4(rgbOut_0, avg_0.w), vec4(0.0, 0.0, 0.0, 0.0), vec4(1.0, 1.0, 1.0, 1.0)));
    return;
}

