#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;

#line 8 0
struct BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
};


#line 27
layout(binding = 0)
layout(std140) uniform block_BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
}u_bcn_0;

#line 28
layout(binding = 1)
uniform texture2D src0_0;


#line 29
layout(binding = 2)
uniform texture2D src1_0;



layout(binding = 7)
uniform texture2D srcExt_0;


#line 30
layout(rgba8)
writeonly
layout(binding = 3)
uniform image2D dst0_0;


#line 31
layout(rgba8)
writeonly
layout(binding = 4)
uniform image2D dst1_0;


#line 35
layout(rgba8)
writeonly
layout(binding = 8)
uniform image2D dstExt_0;


#line 39
float pick_ch4_0(vec4 v_0, uint ch_0)
{

#line 40
    if(ch_0 == 1U)
    {

#line 40
        return v_0.y;
    }

#line 41
    if(ch_0 == 2U)
    {

#line 41
        return v_0.z;
    }

#line 42
    if(ch_0 == 3U)
    {

#line 42
        return v_0.w;
    }

#line 43
    return v_0.x;
}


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


#line 46 0
vec4 set_ch4_0(vec4 v_1, uint ch_1, float val_0)
{

#line 47
    if(ch_1 == 0U)
    {

#line 47
        return vec4(val_0, v_1.y, v_1.z, v_1.w);
    }

#line 48
    if(ch_1 == 1U)
    {

#line 48
        return vec4(v_1.x, val_0, v_1.z, v_1.w);
    }

#line 49
    if(ch_1 == 2U)
    {

#line 49
        return vec4(v_1.x, v_1.y, val_0, v_1.w);
    }

#line 50
    return vec4(v_1.x, v_1.y, v_1.z, val_0);
}


#line 12 1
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


#line 58 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 60
    uint dstH_0 = u_bcn_0.dims_0.y;

#line 60
    bool _S8;
    if((gl_GlobalInvocationID.x) >= (u_bcn_0.dims_0.x))
    {

#line 61
        _S8 = true;

#line 61
    }
    else
    {

#line 61
        _S8 = (gl_GlobalInvocationID.y) >= dstH_0;

#line 61
    }

#line 61
    if(_S8)
    {

#line 61
        return;
    }

#line 62
    ivec2 m_0 = ivec2(int(u_bcn_0.dims_0.z) - 1, int(u_bcn_0.dims_0.w) - 1);
    ivec2 _S9 = ivec2(gl_GlobalInvocationID.xy * 2U);

#line 70
    ivec3 _S10 = ivec3(min(_S9, m_0), 0);

#line 70
    vec4 a00_0 = (texelFetch((src0_0), ((_S10)).xy, ((_S10)).z));
    ivec3 _S11 = ivec3(min(_S9 + ivec2(1, 0), m_0), 0);

#line 71
    vec4 a10_0 = (texelFetch((src0_0), ((_S11)).xy, ((_S11)).z));
    ivec3 _S12 = ivec3(min(_S9 + ivec2(0, 1), m_0), 0);

#line 72
    vec4 a01_0 = (texelFetch((src0_0), ((_S12)).xy, ((_S12)).z));
    ivec3 _S13 = ivec3(min(_S9 + ivec2(1, 1), m_0), 0);

#line 73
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

#line 92
    bool _S14 = alphaSlot_0 >= 0;

#line 92
    if(_S14)
    {

#line 92
        _S8 = alphaSlot_0 < 4;

#line 92
    }
    else
    {

#line 92
        _S8 = false;

#line 92
    }

#line 92
    float w00_0;

#line 92
    float w10_0;

#line 92
    float w01_0;

#line 92
    float w11_0;

#line 92
    float alphaBox_0;

#line 92
    if(_S8)
    {

#line 93
        uint as_0 = uint(alphaSlot_0);
        float c00_0 = pick_ch4_0(e00_0, as_0);
        float c10_0 = pick_ch4_0(e10_0, as_0);
        float c01_0 = pick_ch4_0(e01_0, as_0);
        float c11_0 = pick_ch4_0(e11_0, as_0);
        float wSum_0 = c00_0 + c10_0 + c01_0 + c11_0;
        float _S15 = 0.25 * wSum_0;
        if(wSum_0 > 9.9999997473787516e-05)
        {

#line 101
            float invW_0 = 1.0 / wSum_0;

            float _S16 = c10_0 * invW_0;
            float _S17 = c01_0 * invW_0;
            float _S18 = c11_0 * invW_0;

#line 105
            w00_0 = c00_0 * invW_0;

#line 105
            w10_0 = _S16;

#line 105
            w01_0 = _S17;

#line 105
            w11_0 = _S18;

#line 100
        }
        else
        {

#line 100
            w00_0 = 0.25;

#line 100
            w10_0 = 0.25;

#line 100
            w01_0 = 0.25;

#line 100
            w11_0 = 0.25;

#line 100
        }

#line 100
        alphaBox_0 = _S15;

#line 92
    }
    else
    {

#line 92
        w00_0 = 0.25;

#line 92
        w10_0 = 0.25;

#line 92
        w01_0 = 0.25;

#line 92
        w11_0 = 0.25;

#line 92
        alphaBox_0 = 1.0;

#line 92
    }

#line 109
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

#line 124
        _S8 = alphaSlot_0 < 4;

#line 124
    }
    else
    {

#line 124
        _S8 = false;

#line 124
    }

#line 124
    vec4 ext_avg_1;

#line 124
    if(_S8)
    {

#line 124
        ext_avg_1 = set_ch4_0(ext_avg_0, uint(alphaSlot_0), clamp(alphaBox_0, 0.0, 1.0));

#line 124
    }
    else
    {

#line 124
        ext_avg_1 = ext_avg_0;

#line 124
    }



    imageStore((dst0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(l2s_0(lin_avg_0), r_mip_0));
    imageStore((dst1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nxy_c_0.x, 0.5 + 0.5 * nxy_c_0.y, ao_avg_0, h_avg_0));
    imageStore((dstExt_0), (ivec2(gl_GlobalInvocationID.xy)), clamp(ext_avg_1, vec4(0.0, 0.0, 0.0, 0.0), vec4(1.0, 1.0, 1.0, 1.0)));
    return;
}

