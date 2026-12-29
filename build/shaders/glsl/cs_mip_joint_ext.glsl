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

vec3 unpack_n_range_0(vec2 xy01_0, float nr_0)
{
    vec2 xy_0 = (xy01_0 * 2.0 - 1.0) * nr_0;
    return normalize(vec3(xy_0.x, xy_0.y, sqrt(max(1.0 - dot(xy_0, xy_0), 0.0099999997764825821))));
}

vec3 unpack_n_0(vec2 xy01_1)
{
    vec2 xy_1 = xy01_1 * 2.0 - 1.0;
    return normalize(vec3(xy_1.x, xy_1.y, sqrt(max(1.0 - dot(xy_1, xy_1), 0.0099999997764825821))));
}

vec3 l2s_0(vec3 c_in_0)
{
    vec3 c_0 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_0 * 12.920000076293945;
    float _S4;
    if((c_0.x) <= 0.0031308000907301903)
    {
        _S4 = lo_1.x;
    }
    else
    {
        _S4 = hi_1.x;
    }
    float _S5;
    if((c_0.y) <= 0.0031308000907301903)
    {
        _S5 = lo_1.y;
    }
    else
    {
        _S5 = hi_1.y;
    }
    float _S6;
    if((c_0.z) <= 0.0031308000907301903)
    {
        _S6 = lo_1.z;
    }
    else
    {
        _S6 = hi_1.z;
    }
    return vec3(_S4, _S5, _S6);
}

vec2 disk_clamp_0(vec2 xy_2)
{
    float l_0 = length(xy_2);
    vec2 _S7;
    if(l_0 > 0.95999997854232788)
    {
        _S7 = xy_2 * (0.95999997854232788 / max(l_0, 1.00000001168609742e-07));
    }
    else
    {
        _S7 = xy_2;
    }
    return _S7;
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

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint dstW_0 = u_bcn_0.dims_0.x;
    uint dstH_0 = u_bcn_0.dims_0.y;
    bool useAlphaW_0;
    if((gl_GlobalInvocationID.x) >= dstW_0)
    {
        useAlphaW_0 = true;
    }
    else
    {
        useAlphaW_0 = (gl_GlobalInvocationID.y) >= dstH_0;
    }
    if(useAlphaW_0)
    {
        return;
    }
    uint srcW_0 = u_bcn_0.dims_0.z;
    uint srcH_0 = u_bcn_0.dims_0.w;
    int alphaSlot_0 = int(round(u_bcn_0.meta_0.x));
    float nr_1;
    if((u_bcn_0.meta_0.z) > 0.0)
    {
        nr_1 = clamp(u_bcn_0.meta_0.z, 0.05000000074505806, 1.0);
    }
    else
    {
        nr_1 = 1.0;
    }
    bool linearAlb_0 = (u_bcn_0.meta_0.w) >= 0.5;
    float tie_0;
    if((((gl_GlobalInvocationID.x) ^ (gl_GlobalInvocationID.y)) & 1U) == 0U)
    {
        tie_0 = 0.00049019610742107034;
    }
    else
    {
        tie_0 = -0.00049019610742107034;
    }
    const vec3 _S8 = vec3(0.0, 0.0, 0.0);
    const vec4 _S9 = vec4(0.0, 0.0, 0.0, 0.0);
    if(srcW_0 == (dstW_0 * 2U))
    {
        useAlphaW_0 = srcH_0 == (dstH_0 * 2U);
    }
    else
    {
        useAlphaW_0 = false;
    }
    float alphaBox_0;
    float w10_0;
    float w01_0;
    float w11_0;
    float alphaBox_1;
    float r_avg_0;
    float ao_avg_0;
    float h_avg_0;
    vec3 alb_out_0;
    vec3 alb_acc_0;
    vec3 avg_N_0;
    vec4 ext_avg_0;
    if(useAlphaW_0)
    {
        ivec2 m_0 = ivec2(int(srcW_0) - 1, int(srcH_0) - 1);
        ivec2 _S10 = ivec2(gl_GlobalInvocationID.xy * 2U);
        ivec3 _S11 = ivec3(min(_S10, m_0), 0);
        vec4 a00_0 = (texelFetch((src0_0), ((_S11)).xy, ((_S11)).z));
        ivec3 _S12 = ivec3(min(_S10 + ivec2(1, 0), m_0), 0);
        vec4 a10_0 = (texelFetch((src0_0), ((_S12)).xy, ((_S12)).z));
        ivec3 _S13 = ivec3(min(_S10 + ivec2(0, 1), m_0), 0);
        vec4 a01_0 = (texelFetch((src0_0), ((_S13)).xy, ((_S13)).z));
        ivec3 _S14 = ivec3(min(_S10 + ivec2(1, 1), m_0), 0);
        vec4 a11_0 = (texelFetch((src0_0), ((_S14)).xy, ((_S14)).z));
        vec4 n00_0 = (texelFetch((src1_0), ((_S11)).xy, ((_S11)).z));
        vec4 n10_0 = (texelFetch((src1_0), ((_S12)).xy, ((_S12)).z));
        vec4 n01_0 = (texelFetch((src1_0), ((_S13)).xy, ((_S13)).z));
        vec4 n11_0 = (texelFetch((src1_0), ((_S14)).xy, ((_S14)).z));
        vec4 e00_0 = (texelFetch((srcExt_0), ((_S11)).xy, ((_S11)).z));
        vec4 e10_0 = (texelFetch((srcExt_0), ((_S12)).xy, ((_S12)).z));
        vec4 e01_0 = (texelFetch((srcExt_0), ((_S13)).xy, ((_S13)).z));
        vec4 e11_0 = (texelFetch((srcExt_0), ((_S14)).xy, ((_S14)).z));
        if(alphaSlot_0 >= 0)
        {
            useAlphaW_0 = alphaSlot_0 < 4;
        }
        else
        {
            useAlphaW_0 = false;
        }
        if(useAlphaW_0)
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
                alphaBox_0 = c00_0 * invW_0;
                w10_0 = _S16;
                w01_0 = _S17;
                w11_0 = _S18;
            }
            else
            {
                alphaBox_0 = 0.25;
                w10_0 = 0.25;
                w01_0 = 0.25;
                w11_0 = 0.25;
            }
            alphaBox_1 = _S15;
        }
        else
        {
            alphaBox_0 = 0.25;
            w10_0 = 0.25;
            w01_0 = 0.25;
            w11_0 = 0.25;
            alphaBox_1 = 1.0;
        }
        if(linearAlb_0)
        {
            alb_acc_0 = alphaBox_0 * a00_0.xyz + w10_0 * a10_0.xyz + w01_0 * a01_0.xyz + w11_0 * a11_0.xyz;
        }
        else
        {
            alb_acc_0 = alphaBox_0 * s2l_0(a00_0.xyz) + w10_0 * s2l_0(a10_0.xyz) + w01_0 * s2l_0(a01_0.xyz) + w11_0 * s2l_0(a11_0.xyz);
        }
        if(nr_1 < 0.99989998340606689)
        {
            avg_N_0 = alphaBox_0 * unpack_n_range_0(n00_0.xy, nr_1) + w10_0 * unpack_n_range_0(n10_0.xy, nr_1) + w01_0 * unpack_n_range_0(n01_0.xy, nr_1) + w11_0 * unpack_n_range_0(n11_0.xy, nr_1);
        }
        else
        {
            avg_N_0 = alphaBox_0 * unpack_n_0(n00_0.xy) + w10_0 * unpack_n_0(n10_0.xy) + w01_0 * unpack_n_0(n01_0.xy) + w11_0 * unpack_n_0(n11_0.xy);
        }
        float _S19 = alphaBox_0 * a00_0.w + w10_0 * a10_0.w + w01_0 * a01_0.w + w11_0 * a11_0.w;
        float _S20 = alphaBox_0 * n00_0.z + w10_0 * n10_0.z + w01_0 * n01_0.z + w11_0 * n11_0.z;
        float _S21 = alphaBox_0 * n00_0.w + w10_0 * n10_0.w + w01_0 * n01_0.w + w11_0 * n11_0.w;
        vec4 _S22 = alphaBox_0 * e00_0 + w10_0 * e10_0 + w01_0 * e01_0 + w11_0 * e11_0;
        alphaBox_0 = alphaBox_1;
        r_avg_0 = _S19;
        ext_avg_0 = _S22;
        ao_avg_0 = _S20;
        h_avg_0 = _S21;
    }
    else
    {
        float _S23 = float(srcW_0);
        float _S24 = float(dstW_0);
        float aX_0 = float(gl_GlobalInvocationID.x) * _S23 / _S24;
        float bX_0 = float(gl_GlobalInvocationID.x + 1U) * _S23 / _S24;
        float _S25 = float(srcH_0);
        float _S26 = float(dstH_0);
        float aY_0 = float(gl_GlobalInvocationID.y) * _S25 / _S26;
        float bY_0 = float(gl_GlobalInvocationID.y + 1U) * _S25 / _S26;
        int x0_0 = int(floor(aX_0));
        int _S27 = min(min(int(ceil(bX_0)) - 1, int(srcW_0) - 1), x0_0 + 3);
        int y0_0 = int(floor(aY_0));
        int _S28 = min(min(int(ceil(bY_0)) - 1, int(srcH_0) - 1), y0_0 + 3);
        if(alphaSlot_0 >= 0)
        {
            useAlphaW_0 = alphaSlot_0 < 4;
        }
        else
        {
            useAlphaW_0 = false;
        }
        uint _S29;
        if(useAlphaW_0)
        {
            _S29 = uint(alphaSlot_0);
        }
        else
        {
            _S29 = 0U;
        }
        int iy_0;
        int ix_0;
        if(useAlphaW_0)
        {
            iy_0 = y0_0;
            alphaBox_0 = 0.0;
            w10_0 = 0.0;
            for(;;)
            {
                if(iy_0 <= _S28)
                {
                }
                else
                {
                    break;
                }
                int _S30 = iy_0 + 1;
                float _S31 = max(min(float(_S30), bY_0) - max(float(iy_0), aY_0), 0.0);
                if(_S31 <= 9.99999997475242708e-07)
                {
                    w01_0 = alphaBox_0;
                    w11_0 = w10_0;
                    iy_0 = _S30;
                    alphaBox_0 = w01_0;
                    w10_0 = w11_0;
                    continue;
                }
                ix_0 = x0_0;
                w01_0 = alphaBox_0;
                w11_0 = w10_0;
                for(;;)
                {
                    if(ix_0 <= _S27)
                    {
                    }
                    else
                    {
                        break;
                    }
                    int _S32 = ix_0 + 1;
                    float _S33 = max(min(float(_S32), bX_0) - max(float(ix_0), aX_0), 0.0);
                    if(_S33 <= 9.99999997475242708e-07)
                    {
                        ix_0 = _S32;
                        continue;
                    }
                    float wb_0 = _S33 * _S31;
                    ivec3 _S34 = ivec3(ix_0, iy_0, 0);
                    float wAlphaSum_0 = w11_0 + wb_0 * pick_ch4_0((texelFetch((srcExt_0), ((_S34)).xy, ((_S34)).z)), _S29);
                    w01_0 = w01_0 + wb_0;
                    w11_0 = wAlphaSum_0;
                    ix_0 = _S32;
                }
                iy_0 = _S30;
                alphaBox_0 = w01_0;
                w10_0 = w11_0;
            }
            alphaBox_0 = w10_0 / max(alphaBox_0, 9.99999997475242708e-07);
            w11_0 = w10_0;
        }
        else
        {
            alphaBox_0 = 1.0;
            w11_0 = 0.0;
        }
        if(useAlphaW_0)
        {
            useAlphaW_0 = w11_0 > 9.9999997473787516e-05;
        }
        else
        {
            useAlphaW_0 = false;
        }
        iy_0 = y0_0;
        alb_out_0 = _S8;
        vec3 avg_N_1 = _S8;
        w10_0 = 0.0;
        w01_0 = 0.0;
        alphaBox_1 = 0.0;
        vec4 ext_avg_1 = _S9;
        float wSum_1 = 0.0;
        for(;;)
        {
            if(iy_0 <= _S28)
            {
            }
            else
            {
                break;
            }
            int _S35 = iy_0 + 1;
            float _S36 = max(min(float(_S35), bY_0) - max(float(iy_0), aY_0), 0.0);
            float wSum_2;
            if(_S36 <= 9.99999997475242708e-07)
            {
                alb_acc_0 = alb_out_0;
                avg_N_0 = avg_N_1;
                r_avg_0 = w10_0;
                ao_avg_0 = w01_0;
                h_avg_0 = alphaBox_1;
                ext_avg_0 = ext_avg_1;
                wSum_2 = wSum_1;
                iy_0 = _S35;
                alb_out_0 = alb_acc_0;
                avg_N_1 = avg_N_0;
                w10_0 = r_avg_0;
                w01_0 = ao_avg_0;
                alphaBox_1 = h_avg_0;
                ext_avg_1 = ext_avg_0;
                wSum_1 = wSum_2;
                continue;
            }
            ix_0 = x0_0;
            alb_acc_0 = alb_out_0;
            avg_N_0 = avg_N_1;
            r_avg_0 = w10_0;
            ao_avg_0 = w01_0;
            h_avg_0 = alphaBox_1;
            ext_avg_0 = ext_avg_1;
            wSum_2 = wSum_1;
            for(;;)
            {
                if(ix_0 <= _S27)
                {
                }
                else
                {
                    break;
                }
                int _S37 = ix_0 + 1;
                float _S38 = max(min(float(_S37), bX_0) - max(float(ix_0), aX_0), 0.0);
                if(_S38 <= 9.99999997475242708e-07)
                {
                    ix_0 = _S37;
                    continue;
                }
                float wb_1 = _S38 * _S36;
                ivec3 _S39 = ivec3(ix_0, iy_0, 0);
                vec4 aT_0 = (texelFetch((src0_0), ((_S39)).xy, ((_S39)).z));
                vec4 nT_0 = (texelFetch((src1_0), ((_S39)).xy, ((_S39)).z));
                vec4 eT_0 = (texelFetch((srcExt_0), ((_S39)).xy, ((_S39)).z));
                float w_0;
                if(useAlphaW_0)
                {
                    w_0 = wb_1 * pick_ch4_0(eT_0, _S29);
                }
                else
                {
                    w_0 = wb_1;
                }
                vec3 _S40;
                if(linearAlb_0)
                {
                    _S40 = aT_0.xyz;
                }
                else
                {
                    _S40 = s2l_0(aT_0.xyz);
                }
                vec3 alb_acc_1 = alb_acc_0 + w_0 * _S40;
                vec3 _S41;
                if(nr_1 < 0.99989998340606689)
                {
                    _S41 = unpack_n_range_0(nT_0.xy, nr_1);
                }
                else
                {
                    _S41 = unpack_n_0(nT_0.xy);
                }
                vec3 avg_N_2 = avg_N_0 + w_0 * _S41;
                float r_avg_1 = r_avg_0 + w_0 * aT_0.w;
                float ao_avg_1 = ao_avg_0 + w_0 * nT_0.z;
                float h_avg_1 = h_avg_0 + w_0 * nT_0.w;
                vec4 ext_avg_2 = ext_avg_0 + w_0 * eT_0;
                float wSum_3 = wSum_2 + w_0;
                alb_acc_0 = alb_acc_1;
                avg_N_0 = avg_N_2;
                r_avg_0 = r_avg_1;
                ao_avg_0 = ao_avg_1;
                h_avg_0 = h_avg_1;
                ext_avg_0 = ext_avg_2;
                wSum_2 = wSum_3;
                ix_0 = _S37;
            }
            iy_0 = _S35;
            alb_out_0 = alb_acc_0;
            avg_N_1 = avg_N_0;
            w10_0 = r_avg_0;
            w01_0 = ao_avg_0;
            alphaBox_1 = h_avg_0;
            ext_avg_1 = ext_avg_0;
            wSum_1 = wSum_2;
        }
        float invW_1 = 1.0 / max(wSum_1, 9.99999997475242708e-07);
        vec3 avg_N_3 = avg_N_1 * invW_1;
        float r_avg_2 = w10_0 * invW_1;
        float ao_avg_2 = w01_0 * invW_1;
        float h_avg_2 = alphaBox_1 * invW_1;
        vec4 ext_avg_3 = ext_avg_1 * invW_1;
        alb_acc_0 = alb_out_0 * invW_1;
        avg_N_0 = avg_N_3;
        r_avg_0 = r_avg_2;
        ext_avg_0 = ext_avg_3;
        ao_avg_0 = ao_avg_2;
        h_avg_0 = h_avg_2;
    }
    if(linearAlb_0)
    {
        alb_out_0 = clamp(alb_acc_0 + vec3(tie_0, tie_0, tie_0), _S8, vec3(1.0, 1.0, 1.0));
    }
    else
    {
        alb_out_0 = l2s_0(alb_acc_0);
    }
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448, 1.0);
    vec2 nxy_c_0 = disk_clamp_0((avg_N_0 / len_N_0).xy);
    vec2 nxy_out_0;
    if(nr_1 < 0.99989998340606689)
    {
        nxy_out_0 = clamp(nxy_c_0 / nr_1, vec2(-1.0, -1.0), vec2(1.0, 1.0));
    }
    else
    {
        nxy_out_0 = nxy_c_0;
    }
    float r_mip_0 = clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5 * (max(1.0 - len_N_0, 0.0) / max(len_N_0, 0.25)), 4.10062511946307495e-06, 0.92236828804016113), 0.25), 0.045000001788139343, 0.98000001907348633);
    if(alphaSlot_0 >= 0)
    {
        useAlphaW_0 = alphaSlot_0 < 4;
    }
    else
    {
        useAlphaW_0 = false;
    }
    if(useAlphaW_0)
    {
        ext_avg_0 = set_ch4_0(ext_avg_0, uint(alphaSlot_0), clamp(alphaBox_0, 0.0, 1.0));
    }
    imageStore((dst0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(alb_out_0, r_mip_0));
    imageStore((dst1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nxy_out_0.x, 0.5 + 0.5 * nxy_out_0.y, ao_avg_0, h_avg_0));
    imageStore((dstExt_0), (ivec2(gl_GlobalInvocationID.xy)), clamp(ext_avg_0, _S9, vec4(1.0, 1.0, 1.0, 1.0)));
    return;
}

