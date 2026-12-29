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
layout(binding = 1)
uniform texture2D src0_0;

layout(binding = 2)
uniform texture2D src1_0;

layout(binding = 7)
uniform texture2D srcExt_0;

layout(rgba8)
writeonly
layout(binding = 3)
uniform image2D dst0_0;

layout(rgba8)
writeonly
layout(binding = 4)
uniform image2D dst1_0;

layout(rgba8)
writeonly
layout(binding = 8)
uniform image2D dstExt_0;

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

vec3 s2l_0(vec3 s_in_0)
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

vec3 unpack_n_0(vec2 xy01_0)
{
    vec2 xy_0 = xy01_0 * 2.0 - 1.0;
    return normalize(vec3(xy_0.x, xy_0.y, sqrt(max(1.0 - dot(xy_0, xy_0), 0.0099999997764825821))));
}

vec2 disk_clamp_0(vec2 xy_1)
{
    float l_0 = length(xy_1);
    vec2 _S4;
    if(l_0 > 0.95999997854232788)
    {
        _S4 = xy_1 * (0.95999997854232788 / max(l_0, 1.00000001168609742e-07));
    }
    else
    {
        _S4 = xy_1;
    }
    return _S4;
}

vec4 set_ch4_0(vec4 v_1, uint ch_1, float val_0)
{
    if(ch_1 == 0U)
    {
        return vec4(val_0, v_1.y, v_1.z, v_1.w);
    }
    if(ch_1 == 1U)
    {
        return vec4(v_1.x, val_0, v_1.z, v_1.w);
    }
    if(ch_1 == 2U)
    {
        return vec4(v_1.x, v_1.y, val_0, v_1.w);
    }
    return vec4(v_1.x, v_1.y, v_1.z, val_0);
}

vec3 l2s_0(vec3 c_in_0)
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
    uint dstH_0 = u_bcn_0.dims_0.y;
    bool _S8;
    if((gl_GlobalInvocationID.x) >= (u_bcn_0.dims_0.x))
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
    ivec2 m_0 = ivec2(int(u_bcn_0.dims_0.z) - 1, int(u_bcn_0.dims_0.w) - 1);
    ivec2 _S9 = ivec2(gl_GlobalInvocationID.xy * 2U);
    ivec3 _S10 = ivec3(min(_S9, m_0), 0);
    vec4 a00_0 = (texelFetch((src0_0), ((_S10)).xy, ((_S10)).z));
    ivec3 _S11 = ivec3(min(_S9 + ivec2(1, 0), m_0), 0);
    vec4 a10_0 = (texelFetch((src0_0), ((_S11)).xy, ((_S11)).z));
    ivec3 _S12 = ivec3(min(_S9 + ivec2(0, 1), m_0), 0);
    vec4 a01_0 = (texelFetch((src0_0), ((_S12)).xy, ((_S12)).z));
    ivec3 _S13 = ivec3(min(_S9 + ivec2(1, 1), m_0), 0);
    vec4 a11_0 = (texelFetch((src0_0), ((_S13)).xy, ((_S13)).z));
    vec4 n00_0 = (texelFetch((src1_0), ((_S10)).xy, ((_S10)).z));
    vec4 n10_0 = (texelFetch((src1_0), ((_S11)).xy, ((_S11)).z));
    vec4 n01_0 = (texelFetch((src1_0), ((_S12)).xy, ((_S12)).z));
    vec4 n11_0 = (texelFetch((src1_0), ((_S13)).xy, ((_S13)).z));
    vec4 e00_0 = (texelFetch((srcExt_0), ((_S10)).xy, ((_S10)).z));
    vec4 e10_0 = (texelFetch((srcExt_0), ((_S11)).xy, ((_S11)).z));
    vec4 e01_0 = (texelFetch((srcExt_0), ((_S12)).xy, ((_S12)).z));
    vec4 e11_0 = (texelFetch((srcExt_0), ((_S13)).xy, ((_S13)).z));
    int alphaSlot_0 = int(round(u_bcn_0.meta_0.x));
    bool _S14 = alphaSlot_0 >= 0;
    if(_S14)
    {
        _S8 = alphaSlot_0 < 4;
    }
    else
    {
        _S8 = false;
    }
    float w00_0;
    float w10_0;
    float w01_0;
    float w11_0;
    float alphaBox_0;
    if(_S8)
    {
        uint as_0 = uint(alphaSlot_0);
        float c00_0 = pick_ch4_0(e00_0, as_0);
        float c10_0 = pick_ch4_0(e10_0, as_0);
        float c01_0 = pick_ch4_0(e01_0, as_0);
        float c11_0 = pick_ch4_0(e11_0, as_0);
        float wSum_0 = c00_0 + c10_0 + c01_0 + c11_0;
        float _S15 = 0.25 * wSum_0;
        if(wSum_0 > 9.9999997473787516e-05)
        {
            float invW_0 = 1.0 / wSum_0;
            float _S16 = c10_0 * invW_0;
            float _S17 = c01_0 * invW_0;
            float _S18 = c11_0 * invW_0;
            w00_0 = c00_0 * invW_0;
            w10_0 = _S16;
            w01_0 = _S17;
            w11_0 = _S18;
        }
        else
        {
            w00_0 = 0.25;
            w10_0 = 0.25;
            w01_0 = 0.25;
            w11_0 = 0.25;
        }
        alphaBox_0 = _S15;
    }
    else
    {
        w00_0 = 0.25;
        w10_0 = 0.25;
        w01_0 = 0.25;
        w11_0 = 0.25;
        alphaBox_0 = 1.0;
    }
    vec3 lin_avg_0 = w00_0 * s2l_0(a00_0.xyz) + w10_0 * s2l_0(a10_0.xyz) + w01_0 * s2l_0(a01_0.xyz) + w11_0 * s2l_0(a11_0.xyz);
    vec3 avg_N_0 = w00_0 * unpack_n_0(n00_0.xy) + w10_0 * unpack_n_0(n10_0.xy) + w01_0 * unpack_n_0(n01_0.xy) + w11_0 * unpack_n_0(n11_0.xy);
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448, 1.0);
    vec2 nxy_c_0 = disk_clamp_0((avg_N_0 / len_N_0).xy);
    float r_avg_0 = w00_0 * a00_0.w + w10_0 * a10_0.w + w01_0 * a01_0.w + w11_0 * a11_0.w;
    float r_mip_0 = clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5 * (max(1.0 - len_N_0, 0.0) / max(len_N_0, 0.25)), 0.0020250000525265932, 0.9604000449180603), 0.25), 0.045000001788139343, 0.98000001907348633);
    float ao_avg_0 = w00_0 * n00_0.z + w10_0 * n10_0.z + w01_0 * n01_0.z + w11_0 * n11_0.z;
    float h_avg_0 = w00_0 * n00_0.w + w10_0 * n10_0.w + w01_0 * n01_0.w + w11_0 * n11_0.w;
    vec4 ext_avg_0 = w00_0 * e00_0 + w10_0 * e10_0 + w01_0 * e01_0 + w11_0 * e11_0;
    if(_S14)
    {
        _S8 = alphaSlot_0 < 4;
    }
    else
    {
        _S8 = false;
    }
    vec4 ext_avg_1;
    if(_S8)
    {
        ext_avg_1 = set_ch4_0(ext_avg_0, uint(alphaSlot_0), clamp(alphaBox_0, 0.0, 1.0));
    }
    else
    {
        ext_avg_1 = ext_avg_0;
    }
    imageStore((dst0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(l2s_0(lin_avg_0), r_mip_0));
    imageStore((dst1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nxy_c_0.x, 0.5 + 0.5 * nxy_c_0.y, ao_avg_0, h_avg_0));
    imageStore((dstExt_0), (ivec2(gl_GlobalInvocationID.xy)), clamp(ext_avg_1, vec4(0.0, 0.0, 0.0, 0.0), vec4(1.0, 1.0, 1.0, 1.0)));
    return;
}

