#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct S6kLivingUniform_0
{
    vec4 p0_0;
    vec4 p1_0;
    vec4 p2_0;
    vec4 p3_0;
    vec4 p4_0;
    vec4 p5_0;
    vec4 p6_0;
    vec4 p7_0;
};

layout(binding = 0)
layout(std140) uniform block_S6kLivingUniform_0
{
    vec4 p0_0;
    vec4 p1_0;
    vec4 p2_0;
    vec4 p3_0;
    vec4 p4_0;
    vec4 p5_0;
    vec4 p6_0;
    vec4 p7_0;
}u_live_0;
layout(binding = 1)
uniform texture2D inTex0_0;

layout(binding = 2)
uniform texture2D inTex1_0;

layout(rgba8)
writeonly
layout(binding = 3)
uniform image2D outTex0_0;

layout(rgba8)
writeonly
layout(binding = 4)
uniform image2D outTex1_0;

int ar_wrap_i_0(int v_0, uint p_0)
{
    return v_0 - int(floor(float(v_0) / float(p_0))) * int(p_0);
}

vec3 ar_hash3_0(ivec2 cell_0, uint seed_0)
{
    uint hx_0 = (uint(cell_0.x * 374761393) ^ uint(cell_0.y * 668265263)) ^ (seed_0 * 2246822519U);
    uint hx_1 = (hx_0 ^ (hx_0 >> 13U)) * 1274126177U;
    uint hy_0 = (hx_1 ^ (hx_1 >> 16U)) * 2246822519U;
    return vec3(float(hx_1 & 65535U) / 6.5536e+04, float(hy_0 & 65535U) / 6.5536e+04, float(((hy_0 ^ (hy_0 >> 15U)) * 3266489917U) & 65535U) / 6.5536e+04);
}

vec2 ar_hex_center_uv_0(ivec2 vUnwrapped_0, float hexScale_0)
{
    float _S1 = float(vUnwrapped_0.y);
    return vec2(float(vUnwrapped_0.x) + 0.5 * _S1, _S1) / hexScale_0;
}

vec2 ar_rot_uv_0(vec2 uv_0, uint rotMode_0)
{
    if(rotMode_0 == 1U)
    {
        return vec2(1.0 - uv_0.x, 1.0 - uv_0.y);
    }
    if(rotMode_0 == 2U)
    {
        return vec2(uv_0.y, 1.0 - uv_0.x);
    }
    if(rotMode_0 == 3U)
    {
        return vec2(1.0 - uv_0.y, uv_0.x);
    }
    return uv_0;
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

vec3 ar_covariant_normal_gl_0(vec2 rawNxy_0, float nr_0, vec2 col0_0, vec2 col1_0)
{
    vec2 nxy_0 = (rawNxy_0 * 2.0 - 1.0) * nr_0;
    vec2 g_gl_0 = nxy_0 / max(sqrt(max(1.0 - dot(nxy_0, nxy_0), 0.0099999997764825821)), 0.15000000596046448);
    vec2 g_vdown_0 = vec2(g_gl_0.x, - g_gl_0.y);
    return normalize(vec3(dot(col0_0, g_vdown_0), - dot(col1_0, g_vdown_0), 1.0));
}

vec2 ar_rot_nxy_0(vec2 nxy_1, uint rotMode_1)
{
    if(rotMode_1 == 1U)
    {
        return vec2(- nxy_1.x, - nxy_1.y);
    }
    if(rotMode_1 == 2U)
    {
        return vec2(nxy_1.y, - nxy_1.x);
    }
    if(rotMode_1 == 3U)
    {
        return vec2(- nxy_1.y, nxy_1.x);
    }
    return nxy_1;
}

vec4 ar_bilerp_tex_0(vec2 _S8, uint _S9, uint _S10)
{
    vec2 p_1 = (_S8 - floor(_S8)) * vec2(float(_S9), float(_S10)) - 0.5;
    vec2 _S11 = floor(p_1);
    ivec2 _S12 = ivec2(_S11);
    vec2 fr_0 = p_1 - _S11;
    int x0_0 = ar_wrap_i_0(_S12.x, _S9);
    int y0_0 = ar_wrap_i_0(_S12.y, _S10);
    int _S13 = x0_0 + 1;
    int x1_0;
    if(_S13 >= int(_S9))
    {
        x1_0 = 0;
    }
    else
    {
        x1_0 = _S13;
    }
    int _S14 = y0_0 + 1;
    int y1_0;
    if(_S14 >= int(_S10))
    {
        y1_0 = 0;
    }
    else
    {
        y1_0 = _S14;
    }
    ivec3 _S15 = ivec3(x0_0, y0_0, 0);
    ivec3 _S16 = ivec3(x1_0, y0_0, 0);
    ivec3 _S17 = ivec3(x0_0, y1_0, 0);
    ivec3 _S18 = ivec3(x1_0, y1_0, 0);
    vec4 _S19 = vec4(fr_0.x);
    return mix(mix((texelFetch((inTex0_0), ((_S15)).xy, ((_S15)).z)), (texelFetch((inTex0_0), ((_S16)).xy, ((_S16)).z)), _S19), mix((texelFetch((inTex0_0), ((_S17)).xy, ((_S17)).z)), (texelFetch((inTex0_0), ((_S18)).xy, ((_S18)).z)), _S19), vec4(fr_0.y));
}

vec4 ar_bilerp_tex_1(vec2 _S20, uint _S21, uint _S22)
{
    vec2 p_2 = (_S20 - floor(_S20)) * vec2(float(_S21), float(_S22)) - 0.5;
    vec2 _S23 = floor(p_2);
    ivec2 _S24 = ivec2(_S23);
    vec2 fr_1 = p_2 - _S23;
    int x0_1 = ar_wrap_i_0(_S24.x, _S21);
    int y0_1 = ar_wrap_i_0(_S24.y, _S22);
    int _S25 = x0_1 + 1;
    int x1_1;
    if(_S25 >= int(_S21))
    {
        x1_1 = 0;
    }
    else
    {
        x1_1 = _S25;
    }
    int _S26 = y0_1 + 1;
    int y1_1;
    if(_S26 >= int(_S22))
    {
        y1_1 = 0;
    }
    else
    {
        y1_1 = _S26;
    }
    ivec3 _S27 = ivec3(x0_1, y0_1, 0);
    ivec3 _S28 = ivec3(x1_1, y0_1, 0);
    ivec3 _S29 = ivec3(x0_1, y1_1, 0);
    ivec3 _S30 = ivec3(x1_1, y1_1, 0);
    vec4 _S31 = vec4(fr_1.x);
    return mix(mix((texelFetch((inTex1_0), ((_S27)).xy, ((_S27)).z)), (texelFetch((inTex1_0), ((_S28)).xy, ((_S28)).z)), _S31), mix((texelFetch((inTex1_0), ((_S29)).xy, ((_S29)).z)), (texelFetch((inTex1_0), ((_S30)).xy, ((_S30)).z)), _S31), vec4(fr_1.y));
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0));
    bool _S32;
    if((gl_GlobalInvocationID.x) >= outW_0)
    {
        _S32 = true;
    }
    else
    {
        _S32 = (gl_GlobalInvocationID.y) >= outH_0;
    }
    if(_S32)
    {
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0));
    float _S33 = max(u_live_0.p1_0.x, 0.25);
    uint seed_1 = uint(max(u_live_0.p1_0.y, 0.0));
    vec2 tileOff_0 = u_live_0.p1_0.zw;
    vec3 meanAlb_0 = u_live_0.p2_0.xyz;
    float contrastAmt_0 = clamp(u_live_0.p2_0.w, 0.0, 1.0);
    float meanRgh_0 = clamp(u_live_0.p3_0.x, 0.045000001788139343, 0.98000001907348633);
    uint rotFlags_0 = uint(max(u_live_0.p3_0.y, 0.0));
    int wrapPeriod_0 = int(round(max(u_live_0.p3_0.z, 0.0)));
    float heightSharp_0 = clamp(u_live_0.p3_0.w, 0.0, 1.0);
    float uvRepeat_0;
    if((u_live_0.p4_0.x) > 9.9999997473787516e-05)
    {
        uvRepeat_0 = u_live_0.p4_0.x;
    }
    else
    {
        uvRepeat_0 = 1.0;
    }
    float nr_1;
    if((u_live_0.p4_0.y) > 0.0)
    {
        nr_1 = clamp(u_live_0.p4_0.y, 0.05000000074505806, 1.0);
    }
    else
    {
        nr_1 = 1.0;
    }
    bool linearAlb_0 = (u_live_0.p4_0.w) >= 0.5;
    vec2 uv_1 = (vec2(gl_GlobalInvocationID.xy) + 0.5) / vec2(float(outW_0), float(outH_0)) * uvRepeat_0 + tileOff_0;
    vec2 p_3 = uv_1 * _S33;
    float _S34 = p_3.y;
    vec2 skewed_0 = vec2(p_3.x - 0.5 * _S34, _S34);
    vec2 _S35 = floor(skewed_0);
    ivec2 _S36 = ivec2(_S35);
    vec2 f_0 = skewed_0 - _S35;
    float _S37 = f_0.x;
    float _S38 = f_0.y;
    ivec2 v1_u_0;
    if(_S37 > _S38)
    {
        v1_u_0 = _S36 + ivec2(1, 0);
    }
    else
    {
        v1_u_0 = _S36 + ivec2(0, 1);
    }
    ivec2 v2_u_0 = _S36 + ivec2(1, 1);
    float w0_0 = 1.0 - max(_S37, _S38);
    float w1_0 = abs(_S37 - _S38);
    float _S39 = min(_S37, _S38);
    ivec2 v0_0;
    ivec2 v1_0;
    ivec2 v2_0;
    if(wrapPeriod_0 > 0)
    {
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;
        ivec2 _S40 = ivec2(ar_wrap_i_0(v1_u_0.x, wpX_0), ar_wrap_i_0(v1_u_0.y, wpY_0));
        ivec2 _S41 = ivec2(ar_wrap_i_0(v2_u_0.x, wpX_0), ar_wrap_i_0(v2_u_0.y, wpY_0));
        v0_0 = ivec2(ar_wrap_i_0(_S36.x, wpX_0), ar_wrap_i_0(_S36.y, wpY_0));
        v1_0 = _S40;
        v2_0 = _S41;
    }
    else
    {
        v0_0 = _S36;
        v1_0 = v1_u_0;
        v2_0 = v2_u_0;
    }
    vec3 h0_0 = ar_hash3_0(v0_0, seed_1);
    vec3 h1_0 = ar_hash3_0(v1_0, seed_1);
    vec3 h2_0 = ar_hash3_0(v2_0, seed_1);
    bool isFree_0 = rotFlags_0 == 3U;
    bool _S42 = rotFlags_0 == 2U;
    uint r0_0;
    if(_S42)
    {
        r0_0 = uint(h0_0.z * 4.0) & 3U;
    }
    else
    {
        if(rotFlags_0 == 1U)
        {
            if((h0_0.z) > 0.5)
            {
                r0_0 = 1U;
            }
            else
            {
                r0_0 = 0U;
            }
        }
        else
        {
            r0_0 = 0U;
        }
    }
    uint r1_0;
    if(_S42)
    {
        r1_0 = uint(h1_0.z * 4.0) & 3U;
    }
    else
    {
        if(rotFlags_0 == 1U)
        {
            if((h1_0.z) > 0.5)
            {
                r1_0 = 1U;
            }
            else
            {
                r1_0 = 0U;
            }
        }
        else
        {
            r1_0 = 0U;
        }
    }
    uint r2_0;
    if(_S42)
    {
        r2_0 = uint(h2_0.z * 4.0) & 3U;
    }
    else
    {
        if(rotFlags_0 == 1U)
        {
            if((h2_0.z) > 0.5)
            {
                r2_0 = 1U;
            }
            else
            {
                r2_0 = 0U;
            }
        }
        else
        {
            r2_0 = 0U;
        }
    }
    float c0_0;
    float s0a_0;
    float c1_0;
    float s1a_0;
    float c2_0;
    float s2a_0;
    vec2 uv0_0;
    vec2 uv1_0;
    vec2 uv2_0;
    if(isFree_0)
    {
        float a0f_0 = h0_0.z * 6.2831854820251465;
        float a1f_0 = h1_0.z * 6.2831854820251465;
        float a2f_0 = h2_0.z * 6.2831854820251465;
        float c0_1 = cos(a0f_0);
        float s0a_1 = sin(a0f_0);
        float c1_1 = cos(a1f_0);
        float s1a_1 = sin(a1f_0);
        float c2_1 = cos(a2f_0);
        float s2a_1 = sin(a2f_0);
        vec2 d0_0 = uv_1 - ar_hex_center_uv_0(_S36, _S33);
        vec2 d1_0 = uv_1 - ar_hex_center_uv_0(v1_u_0, _S33);
        vec2 d2_0 = uv_1 - ar_hex_center_uv_0(v2_u_0, _S33);
        float _S43 = d0_0.x;
        float _S44 = d0_0.y;
        float _S45 = d1_0.x;
        float _S46 = d1_0.y;
        vec2 _S47 = vec2(c1_1 * _S45 + s1a_1 * _S46, - s1a_1 * _S45 + c1_1 * _S46) + h1_0.xy;
        float _S48 = d2_0.x;
        float _S49 = d2_0.y;
        vec2 _S50 = vec2(c2_1 * _S48 + s2a_1 * _S49, - s2a_1 * _S48 + c2_1 * _S49) + h2_0.xy;
        uv0_0 = vec2(c0_1 * _S43 + s0a_1 * _S44, - s0a_1 * _S43 + c0_1 * _S44) + h0_0.xy;
        uv1_0 = _S47;
        uv2_0 = _S50;
        c0_0 = c0_1;
        s0a_0 = s0a_1;
        c1_0 = c1_1;
        s1a_0 = s1a_1;
        c2_0 = c2_1;
        s2a_0 = s2a_1;
    }
    else
    {
        vec2 _S51 = ar_rot_uv_0(uv_1, r1_0) + h1_0.xy;
        vec2 _S52 = ar_rot_uv_0(uv_1, r2_0) + h2_0.xy;
        uv0_0 = ar_rot_uv_0(uv_1, r0_0) + h0_0.xy;
        uv1_0 = _S51;
        uv2_0 = _S52;
        c0_0 = 1.0;
        s0a_0 = 0.0;
        c1_0 = 1.0;
        s1a_0 = 0.0;
        c2_0 = 1.0;
        s2a_0 = 0.0;
    }
    vec4 _S53 = ar_bilerp_tex_0(uv0_0, srcW_0, srcH_0);
    vec4 _S54 = ar_bilerp_tex_0(uv1_0, srcW_0, srcH_0);
    vec4 _S55 = ar_bilerp_tex_0(uv2_0, srcW_0, srcH_0);
    vec4 _S56 = ar_bilerp_tex_1(uv0_0, srcW_0, srcH_0);
    vec4 _S57 = ar_bilerp_tex_1(uv1_0, srcW_0, srcH_0);
    vec4 _S58 = ar_bilerp_tex_1(uv2_0, srcW_0, srcH_0);
    float _S59 = heightSharp_0 * 0.41999998688697815;
    float _S60 = _S56.w;
    float _S61 = max(w0_0 + _S59 * (_S60 - 0.5), 9.9999997473787516e-05);
    float _S62 = _S57.w;
    float _S63 = max(w1_0 + _S59 * (_S62 - 0.5), 9.9999997473787516e-05);
    float _S64 = _S58.w;
    float _S65 = max(_S39 + _S59 * (_S64 - 0.5), 9.9999997473787516e-05);
    float p0_1 = _S61 * _S61 * _S61;
    float p1_1 = _S63 * _S63 * _S63;
    float p2_1 = _S65 * _S65 * _S65;
    float invSum_0 = 1.0 / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07);
    float W0_0 = p0_1 * invSum_0;
    float W1_0 = p1_1 * invSum_0;
    float W2_0 = p2_1 * invSum_0;
    float invVar_0 = mix(1.0, min(1.0 / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869)), 1.5499999523162842), contrastAmt_0);
    vec3 albOut_0;
    if(linearAlb_0)
    {
        albOut_0 = clamp(meanAlb_0 + (W0_0 * _S53.xyz + W1_0 * _S54.xyz + W2_0 * _S55.xyz - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    }
    else
    {
        albOut_0 = linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(_S53.xyz) + W1_0 * srgb_to_linear_0(_S54.xyz) + W2_0 * srgb_to_linear_0(_S55.xyz) - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)));
    }
    float rghOut_0 = clamp(meanRgh_0 + (W0_0 * _S53.w + W1_0 * _S54.w + W2_0 * _S55.w - meanRgh_0) * invVar_0, 0.045000001788139343, 0.98000001907348633);
    vec3 N0_0;
    vec3 N1_0;
    vec3 N2_0;
    if(isFree_0)
    {
        vec3 _S66 = ar_covariant_normal_gl_0(_S57.xy, nr_1, vec2(c1_0, - s1a_0), vec2(s1a_0, c1_0));
        vec3 _S67 = ar_covariant_normal_gl_0(_S58.xy, nr_1, vec2(c2_0, - s2a_0), vec2(s2a_0, c2_0));
        N0_0 = ar_covariant_normal_gl_0(_S56.xy, nr_1, vec2(c0_0, - s0a_0), vec2(s0a_0, c0_0));
        N1_0 = _S66;
        N2_0 = _S67;
    }
    else
    {
        vec2 nx0_0 = ar_rot_nxy_0((_S56.xy * 2.0 - 1.0) * nr_1, r0_0);
        vec2 nx1_0 = ar_rot_nxy_0((_S57.xy * 2.0 - 1.0) * nr_1, r1_0);
        vec2 nx2_0 = ar_rot_nxy_0((_S58.xy * 2.0 - 1.0) * nr_1, r2_0);
        vec3 _S68 = normalize(vec3(nx1_0, sqrt(max(1.0 - dot(nx1_0, nx1_0), 0.0099999997764825821))));
        vec3 _S69 = normalize(vec3(nx2_0, sqrt(max(1.0 - dot(nx2_0, nx2_0), 0.0099999997764825821))));
        N0_0 = normalize(vec3(nx0_0, sqrt(max(1.0 - dot(nx0_0, nx0_0), 0.0099999997764825821))));
        N1_0 = _S68;
        N2_0 = _S69;
    }
    vec3 Nout_0 = normalize(W0_0 * N0_0 + W1_0 * N1_0 + W2_0 * N2_0);
    vec2 nEnc_0;
    if(nr_1 < 0.99989998340606689)
    {
        nEnc_0 = clamp(Nout_0.xy / nr_1, vec2(-1.0, -1.0), vec2(1.0, 1.0));
    }
    else
    {
        nEnc_0 = Nout_0.xy;
    }
    float aoOut_0 = clamp(W0_0 * _S56.z + W1_0 * _S57.z + W2_0 * _S58.z, 0.0, 1.0);
    float hOut_0 = clamp(W0_0 * _S60 + W1_0 * _S62 + W2_0 * _S64, 0.0, 1.0);
    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(albOut_0, rghOut_0));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nEnc_0.x, 0.5 + 0.5 * nEnc_0.y, aoOut_0, hOut_0));
    return;
}

