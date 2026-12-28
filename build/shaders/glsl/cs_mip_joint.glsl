#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;

#line 8 0
struct BcnCfg_0
{
    uvec4 dims_0;
};

layout(binding = 0)
layout(std140) uniform block_BcnCfg_0
{
    uvec4 dims_0;
}u_bcn_0;

#line 14
layout(binding = 1)
uniform texture2D src0_0;


#line 15
layout(binding = 2)
uniform texture2D src1_0;


#line 16
layout(rgba8)
writeonly
layout(binding = 3)
uniform image2D dst0_0;


#line 17
layout(rgba8)
writeonly
layout(binding = 4)
uniform image2D dst1_0;


#line 5 1
vec3 s2l_0(vec3 s_in_0)
{

#line 6
    vec3 s_0 = clamp(s_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_0 = pow(max((s_0 + 0.054999999701976776) / 1.0549999475479126, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(2.4000000953674316, 2.4000000953674316, 2.4000000953674316));
    vec3 lo_0 = s_0 / 12.920000076293945;

#line 8
    float _S1;
    if((s_0.x) <= 0.040449999272823334)
    {

#line 9
        _S1 = lo_0.x;

#line 9
    }
    else
    {

#line 9
        _S1 = hi_0.x;

#line 9
    }

#line 9
    float _S2;

#line 9
    if((s_0.y) <= 0.040449999272823334)
    {

#line 9
        _S2 = lo_0.y;

#line 9
    }
    else
    {

#line 9
        _S2 = hi_0.y;

#line 9
    }

#line 9
    float _S3;

#line 9
    if((s_0.z) <= 0.040449999272823334)
    {

#line 9
        _S3 = lo_0.z;

#line 9
    }
    else
    {

#line 9
        _S3 = hi_0.z;

#line 9
    }

#line 9
    return vec3(_S1, _S2, _S3);
}


#line 19
vec3 unpack_n_0(vec2 xy01_0)
{

#line 20
    vec2 xy_0 = xy01_0 * 2.0 - 1.0;

    return normalize(vec3(xy_0.x, xy_0.y, sqrt(max(1.0 - dot(xy_0, xy_0), 0.0099999997764825821))));
}

vec2 disk_clamp_0(vec2 xy_1)
{

#line 26
    float l_0 = length(xy_1);

#line 26
    vec2 _S4;
    if(l_0 > 0.95999997854232788)
    {

#line 27
        _S4 = xy_1 * (0.95999997854232788 / max(l_0, 1.00000001168609742e-07));

#line 27
    }
    else
    {

#line 27
        _S4 = xy_1;

#line 27
    }

#line 27
    return _S4;
}


#line 12
vec3 l2s_0(vec3 c_in_0)
{

#line 13
    vec3 c_0 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_0 * 12.920000076293945;

#line 15
    float _S5;
    if((c_0.x) <= 0.0031308000907301903)
    {

#line 16
        _S5 = lo_1.x;

#line 16
    }
    else
    {

#line 16
        _S5 = hi_1.x;

#line 16
    }

#line 16
    float _S6;

#line 16
    if((c_0.y) <= 0.0031308000907301903)
    {

#line 16
        _S6 = lo_1.y;

#line 16
    }
    else
    {

#line 16
        _S6 = hi_1.y;

#line 16
    }

#line 16
    float _S7;

#line 16
    if((c_0.z) <= 0.0031308000907301903)
    {

#line 16
        _S7 = lo_1.z;

#line 16
    }
    else
    {

#line 16
        _S7 = hi_1.z;

#line 16
    }

#line 16
    return vec3(_S5, _S6, _S7);
}


#line 26 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 28
    uint dstH_0 = u_bcn_0.dims_0.y;

#line 28
    bool _S8;
    if((gl_GlobalInvocationID.x) >= (u_bcn_0.dims_0.x))
    {

#line 29
        _S8 = true;

#line 29
    }
    else
    {

#line 29
        _S8 = (gl_GlobalInvocationID.y) >= dstH_0;

#line 29
    }

#line 29
    if(_S8)
    {

#line 29
        return;
    }

#line 30
    ivec2 m_0 = ivec2(int(u_bcn_0.dims_0.z) - 1, int(u_bcn_0.dims_0.w) - 1);
    ivec2 _S9 = ivec2(gl_GlobalInvocationID.xy * 2U);

    ivec3 _S10 = ivec3(min(_S9, m_0), 0);

#line 33
    vec4 a00_0 = (texelFetch((src0_0), ((_S10)).xy, ((_S10)).z));
    ivec3 _S11 = ivec3(min(_S9 + ivec2(1, 0), m_0), 0);

#line 34
    vec4 a10_0 = (texelFetch((src0_0), ((_S11)).xy, ((_S11)).z));
    ivec3 _S12 = ivec3(min(_S9 + ivec2(0, 1), m_0), 0);

#line 35
    vec4 a01_0 = (texelFetch((src0_0), ((_S12)).xy, ((_S12)).z));
    ivec3 _S13 = ivec3(min(_S9 + ivec2(1, 1), m_0), 0);

#line 36
    vec4 a11_0 = (texelFetch((src0_0), ((_S13)).xy, ((_S13)).z));

    vec4 n00_0 = (texelFetch((src1_0), ((_S10)).xy, ((_S10)).z));
    vec4 n10_0 = (texelFetch((src1_0), ((_S11)).xy, ((_S11)).z));
    vec4 n01_0 = (texelFetch((src1_0), ((_S12)).xy, ((_S12)).z));
    vec4 n11_0 = (texelFetch((src1_0), ((_S13)).xy, ((_S13)).z));


    vec3 avg_N_0 = 0.25 * (unpack_n_0(n00_0.xy) + unpack_n_0(n10_0.xy) + unpack_n_0(n01_0.xy) + unpack_n_0(n11_0.xy));
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448, 1.0);

    vec2 nxy_c_0 = disk_clamp_0((avg_N_0 / len_N_0).xy);

    float r_avg_0 = 0.25 * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);

#line 54
    float ao_avg_0 = 0.25 * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
    float h_avg_0 = 0.25 * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);

    imageStore((dst0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(l2s_0(0.25 * (s2l_0(a00_0.xyz) + s2l_0(a10_0.xyz) + s2l_0(a01_0.xyz) + s2l_0(a11_0.xyz))), clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5 * (max(1.0 - len_N_0, 0.0) / max(len_N_0, 0.25)), 0.0020250000525265932, 0.9604000449180603), 0.25), 0.045000001788139343, 0.98000001907348633)));
    imageStore((dst1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nxy_c_0.x, 0.5 + 0.5 * nxy_c_0.y, ao_avg_0, h_avg_0));
    return;
}

