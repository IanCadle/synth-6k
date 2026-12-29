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

vec3 sm_unpack_n_range_0(vec2 nxy_u_0, float nr_0)
{
    vec2 nxy_0 = (nxy_u_0 * 2.0 - 1.0) * nr_0;
    return normalize(vec3(nxy_0, sqrt(max(1.0 - dot(nxy_0, nxy_0), 0.0099999997764825821))));
}

vec3 linear_to_srgb_0(vec3 c_in_0)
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

vec2 clamp_normal_disk_0(vec2 nxy_in_0, float lim_0)
{
    float l_0 = length(nxy_in_0);
    vec2 _S7;
    if(l_0 > lim_0)
    {
        _S7 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07));
    }
    else
    {
        _S7 = nxy_in_0;
    }
    return _S7;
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
    uint _S9 = max(u_sm_0.p1_0.x, 1U);
    uint _S10 = max(u_sm_0.p1_0.y, 1U);
    uint _S11 = max(_S9 >> 1U, 1U);
    uint _S12 = max(_S10 >> 1U, 1U);
    uint gx_0 = ((u_sm_0.p0_0.z) >> 1U) + gl_GlobalInvocationID.x;
    uint gy_0 = ((u_sm_0.p0_0.w) >> 1U) + gl_GlobalInvocationID.y;
    bool linearAlb_0 = ((u_sm_0.p1_0.z) & 1U) != 0U;
    float nrRaw_0;
    if((u_sm_0.p1_0.w) != 0U)
    {
        nrRaw_0 = uintBitsToFloat(u_sm_0.p1_0.w);
    }
    else
    {
        nrRaw_0 = 1.0;
    }
    float nr_1;
    if(nrRaw_0 > 0.0)
    {
        nr_1 = clamp(nrRaw_0, 0.05000000074505806, 1.0);
    }
    else
    {
        nr_1 = 1.0;
    }
    float tie_0;
    if(((gx_0 ^ gy_0) & 1U) == 0U)
    {
        tie_0 = 0.00049019610742107034;
    }
    else
    {
        tie_0 = -0.00049019610742107034;
    }
    const vec3 _S13 = vec3(0.0, 0.0, 0.0);
    if(_S9 == (_S11 * 2U))
    {
        _S8 = _S10 == (_S12 * 2U);
    }
    else
    {
        _S8 = false;
    }
    float r_avg_0;
    float ao_avg_0;
    float h_avg_0;
    vec3 alb_out_0;
    vec3 alb_acc_0;
    vec3 avg_N_0;
    if(_S8)
    {
        ivec2 maxC_0 = ivec2(int(_S9) - 1, int(_S10) - 1);
        ivec2 b_0 = ivec2(int(u_sm_0.p0_0.z + gl_GlobalInvocationID.x * 2U), int(u_sm_0.p0_0.w + gl_GlobalInvocationID.y * 2U));
        ivec3 _S14 = ivec3(min(b_0, maxC_0), 0);
        vec4 a00_0 = (texelFetch((smSrc0_0), ((_S14)).xy, ((_S14)).z));
        ivec3 _S15 = ivec3(min(b_0 + ivec2(1, 0), maxC_0), 0);
        vec4 a10_0 = (texelFetch((smSrc0_0), ((_S15)).xy, ((_S15)).z));
        ivec3 _S16 = ivec3(min(b_0 + ivec2(0, 1), maxC_0), 0);
        vec4 a01_0 = (texelFetch((smSrc0_0), ((_S16)).xy, ((_S16)).z));
        ivec3 _S17 = ivec3(min(b_0 + ivec2(1, 1), maxC_0), 0);
        vec4 a11_0 = (texelFetch((smSrc0_0), ((_S17)).xy, ((_S17)).z));
        vec4 n00_0 = (texelFetch((smSrc1_0), ((_S14)).xy, ((_S14)).z));
        vec4 n10_0 = (texelFetch((smSrc1_0), ((_S15)).xy, ((_S15)).z));
        vec4 n01_0 = (texelFetch((smSrc1_0), ((_S16)).xy, ((_S16)).z));
        vec4 n11_0 = (texelFetch((smSrc1_0), ((_S17)).xy, ((_S17)).z));
        if(linearAlb_0)
        {
            alb_acc_0 = 0.25 * (a00_0.xyz + a10_0.xyz + a01_0.xyz + a11_0.xyz);
        }
        else
        {
            alb_acc_0 = 0.25 * (srgb_to_linear_0(a00_0.xyz) + srgb_to_linear_0(a10_0.xyz) + srgb_to_linear_0(a01_0.xyz) + srgb_to_linear_0(a11_0.xyz));
        }
        float _S18 = 0.25 * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);
        float _S19 = 0.25 * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
        float _S20 = 0.25 * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);
        avg_N_0 = 0.25 * (sm_unpack_n_range_0(n00_0.xy, nr_1) + sm_unpack_n_range_0(n10_0.xy, nr_1) + sm_unpack_n_range_0(n01_0.xy, nr_1) + sm_unpack_n_range_0(n11_0.xy, nr_1));
        r_avg_0 = _S18;
        ao_avg_0 = _S19;
        h_avg_0 = _S20;
    }
    else
    {
        float _S21 = float(_S9);
        float _S22 = float(_S11);
        float aX_0 = float(gx_0) * _S21 / _S22;
        float bX_0 = float(gx_0 + 1U) * _S21 / _S22;
        float _S23 = float(_S10);
        float _S24 = float(_S12);
        float aY_0 = float(gy_0) * _S23 / _S24;
        float bY_0 = float(gy_0 + 1U) * _S23 / _S24;
        int x0_0 = int(floor(aX_0));
        int _S25 = min(min(int(ceil(bX_0)) - 1, int(_S9) - 1), x0_0 + 3);
        int y0_0 = int(floor(aY_0));
        int _S26 = min(min(int(ceil(bY_0)) - 1, int(_S10) - 1), y0_0 + 3);
        int iy_0 = y0_0;
        alb_out_0 = _S13;
        vec3 avg_N_1 = _S13;
        float r_avg_1 = 0.0;
        float ao_avg_1 = 0.0;
        float h_avg_1 = 0.0;
        float wSum_0 = 0.0;
        for(;;)
        {
            if(iy_0 <= _S26)
            {
            }
            else
            {
                break;
            }
            int _S27 = iy_0 + 1;
            float _S28 = max(min(float(_S27), bY_0) - max(float(iy_0), aY_0), 0.0);
            float wSum_1;
            if(_S28 <= 9.99999997475242708e-07)
            {
                alb_acc_0 = alb_out_0;
                avg_N_0 = avg_N_1;
                r_avg_0 = r_avg_1;
                ao_avg_0 = ao_avg_1;
                h_avg_0 = h_avg_1;
                wSum_1 = wSum_0;
                iy_0 = _S27;
                alb_out_0 = alb_acc_0;
                avg_N_1 = avg_N_0;
                r_avg_1 = r_avg_0;
                ao_avg_1 = ao_avg_0;
                h_avg_1 = h_avg_0;
                wSum_0 = wSum_1;
                continue;
            }
            int ix_0 = x0_0;
            alb_acc_0 = alb_out_0;
            avg_N_0 = avg_N_1;
            r_avg_0 = r_avg_1;
            ao_avg_0 = ao_avg_1;
            h_avg_0 = h_avg_1;
            wSum_1 = wSum_0;
            for(;;)
            {
                if(ix_0 <= _S25)
                {
                }
                else
                {
                    break;
                }
                int _S29 = ix_0 + 1;
                float _S30 = max(min(float(_S29), bX_0) - max(float(ix_0), aX_0), 0.0);
                if(_S30 <= 9.99999997475242708e-07)
                {
                    ix_0 = _S29;
                    continue;
                }
                float w_0 = _S30 * _S28;
                ivec3 _S31 = ivec3(ix_0, iy_0, 0);
                vec4 aT_0 = (texelFetch((smSrc0_0), ((_S31)).xy, ((_S31)).z));
                vec4 nT_0 = (texelFetch((smSrc1_0), ((_S31)).xy, ((_S31)).z));
                vec3 _S32;
                if(linearAlb_0)
                {
                    _S32 = aT_0.xyz;
                }
                else
                {
                    _S32 = srgb_to_linear_0(aT_0.xyz);
                }
                vec3 avg_N_2 = avg_N_0 + w_0 * sm_unpack_n_range_0(nT_0.xy, nr_1);
                float r_avg_2 = r_avg_0 + w_0 * aT_0.w;
                float ao_avg_2 = ao_avg_0 + w_0 * nT_0.z;
                float h_avg_2 = h_avg_0 + w_0 * nT_0.w;
                float wSum_2 = wSum_1 + w_0;
                alb_acc_0 = alb_acc_0 + w_0 * _S32;
                avg_N_0 = avg_N_2;
                r_avg_0 = r_avg_2;
                ao_avg_0 = ao_avg_2;
                h_avg_0 = h_avg_2;
                wSum_1 = wSum_2;
                ix_0 = _S29;
            }
            iy_0 = _S27;
            alb_out_0 = alb_acc_0;
            avg_N_1 = avg_N_0;
            r_avg_1 = r_avg_0;
            ao_avg_1 = ao_avg_0;
            h_avg_1 = h_avg_0;
            wSum_0 = wSum_1;
        }
        float invW_0 = 1.0 / max(wSum_0, 9.99999997475242708e-07);
        vec3 avg_N_3 = avg_N_1 * invW_0;
        float r_avg_3 = r_avg_1 * invW_0;
        float ao_avg_3 = ao_avg_1 * invW_0;
        float h_avg_3 = h_avg_1 * invW_0;
        alb_acc_0 = alb_out_0 * invW_0;
        avg_N_0 = avg_N_3;
        r_avg_0 = r_avg_3;
        ao_avg_0 = ao_avg_3;
        h_avg_0 = h_avg_3;
    }
    if(linearAlb_0)
    {
        alb_out_0 = clamp(alb_acc_0 + vec3(tie_0, tie_0, tie_0), _S13, vec3(1.0, 1.0, 1.0));
    }
    else
    {
        alb_out_0 = linear_to_srgb_0(alb_acc_0);
    }
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448, 1.0);
    vec2 nxy_c_0 = clamp_normal_disk_0((avg_N_0 / len_N_0).xy, 0.95999997854232788);
    vec2 nxy_out_0;
    if(nr_1 < 0.99989998340606689)
    {
        nxy_out_0 = clamp(nxy_c_0 / nr_1, vec2(-1.0, -1.0), vec2(1.0, 1.0));
    }
    else
    {
        nxy_out_0 = nxy_c_0;
    }
    imageStore((smDst0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(alb_out_0, clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5 * (max(1.0 - len_N_0, 0.0) / max(len_N_0, 0.25)), 4.10062511946307495e-06, 0.92236828804016113), 0.25), 0.045000001788139343, 0.98000001907348633)));
    imageStore((smDst1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nxy_out_0.x, 0.5 + 0.5 * nxy_out_0.y, ao_avg_0, h_avg_0));
    return;
}

