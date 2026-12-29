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
    int wi_0 = int(_S9);
    int hi_2 = int(_S10);
    int _S13 = _S12.x;
    int x0_0;
    if(_S13 < 0)
    {
        x0_0 = wi_0 - 1;
    }
    else
    {
        if(_S13 >= wi_0)
        {
            x0_0 = 0;
        }
        else
        {
            x0_0 = _S13;
        }
    }
    int _S14 = _S12.y;
    int y0_0;
    if(_S14 < 0)
    {
        y0_0 = hi_2 - 1;
    }
    else
    {
        if(_S14 >= hi_2)
        {
            y0_0 = 0;
        }
        else
        {
            y0_0 = _S14;
        }
    }
    int _S15 = x0_0 + 1;
    int x1_0;
    if(_S15 >= wi_0)
    {
        x1_0 = 0;
    }
    else
    {
        x1_0 = _S15;
    }
    int _S16 = y0_0 + 1;
    int y1_0;
    if(_S16 >= hi_2)
    {
        y1_0 = 0;
    }
    else
    {
        y1_0 = _S16;
    }
    ivec3 _S17 = ivec3(x0_0, y0_0, 0);
    ivec3 _S18 = ivec3(x1_0, y0_0, 0);
    ivec3 _S19 = ivec3(x0_0, y1_0, 0);
    ivec3 _S20 = ivec3(x1_0, y1_0, 0);
    vec4 _S21 = vec4(fr_0.x);
    return mix(mix((texelFetch((inTex0_0), ((_S17)).xy, ((_S17)).z)), (texelFetch((inTex0_0), ((_S18)).xy, ((_S18)).z)), _S21), mix((texelFetch((inTex0_0), ((_S19)).xy, ((_S19)).z)), (texelFetch((inTex0_0), ((_S20)).xy, ((_S20)).z)), _S21), vec4(fr_0.y));
}

vec4 ar_bilerp_tex_1(vec2 _S22, uint _S23, uint _S24)
{
    vec2 p_2 = (_S22 - floor(_S22)) * vec2(float(_S23), float(_S24)) - 0.5;
    vec2 _S25 = floor(p_2);
    ivec2 _S26 = ivec2(_S25);
    vec2 fr_1 = p_2 - _S25;
    int wi_1 = int(_S23);
    int hi_3 = int(_S24);
    int _S27 = _S26.x;
    int x0_1;
    if(_S27 < 0)
    {
        x0_1 = wi_1 - 1;
    }
    else
    {
        if(_S27 >= wi_1)
        {
            x0_1 = 0;
        }
        else
        {
            x0_1 = _S27;
        }
    }
    int _S28 = _S26.y;
    int y0_1;
    if(_S28 < 0)
    {
        y0_1 = hi_3 - 1;
    }
    else
    {
        if(_S28 >= hi_3)
        {
            y0_1 = 0;
        }
        else
        {
            y0_1 = _S28;
        }
    }
    int _S29 = x0_1 + 1;
    int x1_1;
    if(_S29 >= wi_1)
    {
        x1_1 = 0;
    }
    else
    {
        x1_1 = _S29;
    }
    int _S30 = y0_1 + 1;
    int y1_1;
    if(_S30 >= hi_3)
    {
        y1_1 = 0;
    }
    else
    {
        y1_1 = _S30;
    }
    ivec3 _S31 = ivec3(x0_1, y0_1, 0);
    ivec3 _S32 = ivec3(x1_1, y0_1, 0);
    ivec3 _S33 = ivec3(x0_1, y1_1, 0);
    ivec3 _S34 = ivec3(x1_1, y1_1, 0);
    vec4 _S35 = vec4(fr_1.x);
    return mix(mix((texelFetch((inTex1_0), ((_S31)).xy, ((_S31)).z)), (texelFetch((inTex1_0), ((_S32)).xy, ((_S32)).z)), _S35), mix((texelFetch((inTex1_0), ((_S33)).xy, ((_S33)).z)), (texelFetch((inTex1_0), ((_S34)).xy, ((_S34)).z)), _S35), vec4(fr_1.y));
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0));
    bool _S36;
    if((gl_GlobalInvocationID.x) >= outW_0)
    {
        _S36 = true;
    }
    else
    {
        _S36 = (gl_GlobalInvocationID.y) >= outH_0;
    }
    if(_S36)
    {
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0));
    float _S37 = max(u_live_0.p1_0.x, 0.25);
    uint seed_1 = floatBitsToUint(u_live_0.p1_0.y);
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
    vec2 p_3 = uv_1 * _S37;
    float _S38 = p_3.y;
    vec2 skewed_0 = vec2(p_3.x - 0.5 * _S38, _S38);
    vec2 _S39 = floor(skewed_0);
    ivec2 _S40 = ivec2(_S39);
    vec2 f_0 = skewed_0 - _S39;
    float _S41 = f_0.x;
    float _S42 = f_0.y;
    ivec2 v1_u_0;
    if(_S41 > _S42)
    {
        v1_u_0 = _S40 + ivec2(1, 0);
    }
    else
    {
        v1_u_0 = _S40 + ivec2(0, 1);
    }
    ivec2 v2_u_0 = _S40 + ivec2(1, 1);
    float w0_0 = 1.0 - max(_S41, _S42);
    float w1_0 = abs(_S41 - _S42);
    float _S43 = min(_S41, _S42);
    ivec2 v0_0;
    ivec2 v1_0;
    ivec2 v2_0;
    if(wrapPeriod_0 > 0)
    {
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;
        ivec2 _S44 = ivec2(ar_wrap_i_0(v1_u_0.x, wpX_0), ar_wrap_i_0(v1_u_0.y, wpY_0));
        ivec2 _S45 = ivec2(ar_wrap_i_0(v2_u_0.x, wpX_0), ar_wrap_i_0(v2_u_0.y, wpY_0));
        v0_0 = ivec2(ar_wrap_i_0(_S40.x, wpX_0), ar_wrap_i_0(_S40.y, wpY_0));
        v1_0 = _S44;
        v2_0 = _S45;
    }
    else
    {
        v0_0 = _S40;
        v1_0 = v1_u_0;
        v2_0 = v2_u_0;
    }
    vec3 h0_0 = ar_hash3_0(v0_0, seed_1);
    vec3 h1_0 = ar_hash3_0(v1_0, seed_1);
    vec3 h2_0 = ar_hash3_0(v2_0, seed_1);
    bool isFree_0 = rotFlags_0 == 3U;
    bool _S46 = rotFlags_0 == 2U;
    uint r0_0;
    if(_S46)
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
    if(_S46)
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
    if(_S46)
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
        vec2 d0_0 = uv_1 - ar_hex_center_uv_0(_S40, _S37);
        vec2 d1_0 = uv_1 - ar_hex_center_uv_0(v1_u_0, _S37);
        vec2 d2_0 = uv_1 - ar_hex_center_uv_0(v2_u_0, _S37);
        float _S47 = d0_0.x;
        float _S48 = d0_0.y;
        float _S49 = d1_0.x;
        float _S50 = d1_0.y;
        vec2 _S51 = vec2(c1_1 * _S49 + s1a_1 * _S50, - s1a_1 * _S49 + c1_1 * _S50) + h1_0.xy;
        float _S52 = d2_0.x;
        float _S53 = d2_0.y;
        vec2 _S54 = vec2(c2_1 * _S52 + s2a_1 * _S53, - s2a_1 * _S52 + c2_1 * _S53) + h2_0.xy;
        uv0_0 = vec2(c0_1 * _S47 + s0a_1 * _S48, - s0a_1 * _S47 + c0_1 * _S48) + h0_0.xy;
        uv1_0 = _S51;
        uv2_0 = _S54;
        c0_0 = c0_1;
        s0a_0 = s0a_1;
        c1_0 = c1_1;
        s1a_0 = s1a_1;
        c2_0 = c2_1;
        s2a_0 = s2a_1;
    }
    else
    {
        vec2 _S55 = ar_rot_uv_0(uv_1, r1_0) + h1_0.xy;
        vec2 _S56 = ar_rot_uv_0(uv_1, r2_0) + h2_0.xy;
        uv0_0 = ar_rot_uv_0(uv_1, r0_0) + h0_0.xy;
        uv1_0 = _S55;
        uv2_0 = _S56;
        c0_0 = 1.0;
        s0a_0 = 0.0;
        c1_0 = 1.0;
        s1a_0 = 0.0;
        c2_0 = 1.0;
        s2a_0 = 0.0;
    }
    vec4 _S57 = ar_bilerp_tex_0(uv0_0, srcW_0, srcH_0);
    vec4 _S58 = ar_bilerp_tex_0(uv1_0, srcW_0, srcH_0);
    vec4 _S59 = ar_bilerp_tex_0(uv2_0, srcW_0, srcH_0);
    vec4 _S60 = ar_bilerp_tex_1(uv0_0, srcW_0, srcH_0);
    vec4 _S61 = ar_bilerp_tex_1(uv1_0, srcW_0, srcH_0);
    vec4 _S62 = ar_bilerp_tex_1(uv2_0, srcW_0, srcH_0);
    float _S63 = heightSharp_0 * 1.5;
    float _S64 = _S60.w;
    float s0_0 = w0_0 * max(1.0 + _S63 * (_S64 - 0.5), 0.15000000596046448);
    float _S65 = _S61.w;
    float s1_0 = w1_0 * max(1.0 + _S63 * (_S65 - 0.5), 0.15000000596046448);
    float _S66 = _S62.w;
    float s2_0 = _S43 * max(1.0 + _S63 * (_S66 - 0.5), 0.15000000596046448);
    float p0_1 = s0_0 * s0_0 * s0_0;
    float p1_1 = s1_0 * s1_0 * s1_0;
    float p2_1 = s2_0 * s2_0 * s2_0;
    float invSum_0 = 1.0 / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07);
    float W0_0 = p0_1 * invSum_0;
    float W1_0 = p1_1 * invSum_0;
    float W2_0 = p2_1 * invSum_0;
    float invVar_0 = mix(1.0, min(1.0 / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869)), 1.5499999523162842), contrastAmt_0);
    vec3 albOut_0;
    if(linearAlb_0)
    {
        albOut_0 = clamp(meanAlb_0 + (W0_0 * _S57.xyz + W1_0 * _S58.xyz + W2_0 * _S59.xyz - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    }
    else
    {
        albOut_0 = linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(_S57.xyz) + W1_0 * srgb_to_linear_0(_S58.xyz) + W2_0 * srgb_to_linear_0(_S59.xyz) - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)));
    }
    float rghOut_0 = clamp(meanRgh_0 + (W0_0 * _S57.w + W1_0 * _S58.w + W2_0 * _S59.w - meanRgh_0) * invVar_0, 0.045000001788139343, 0.98000001907348633);
    vec3 N0_0;
    vec3 N1_0;
    vec3 N2_0;
    if(isFree_0)
    {
        vec3 _S67 = ar_covariant_normal_gl_0(_S61.xy, nr_1, vec2(c1_0, - s1a_0), vec2(s1a_0, c1_0));
        vec3 _S68 = ar_covariant_normal_gl_0(_S62.xy, nr_1, vec2(c2_0, - s2a_0), vec2(s2a_0, c2_0));
        N0_0 = ar_covariant_normal_gl_0(_S60.xy, nr_1, vec2(c0_0, - s0a_0), vec2(s0a_0, c0_0));
        N1_0 = _S67;
        N2_0 = _S68;
    }
    else
    {
        vec2 nx0_0 = ar_rot_nxy_0((_S60.xy * 2.0 - 1.0) * nr_1, r0_0);
        vec2 nx1_0 = ar_rot_nxy_0((_S61.xy * 2.0 - 1.0) * nr_1, r1_0);
        vec2 nx2_0 = ar_rot_nxy_0((_S62.xy * 2.0 - 1.0) * nr_1, r2_0);
        vec3 _S69 = normalize(vec3(nx1_0, sqrt(max(1.0 - dot(nx1_0, nx1_0), 0.0099999997764825821))));
        vec3 _S70 = normalize(vec3(nx2_0, sqrt(max(1.0 - dot(nx2_0, nx2_0), 0.0099999997764825821))));
        N0_0 = normalize(vec3(nx0_0, sqrt(max(1.0 - dot(nx0_0, nx0_0), 0.0099999997764825821))));
        N1_0 = _S69;
        N2_0 = _S70;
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
    float aoOut_0 = clamp(W0_0 * _S60.z + W1_0 * _S61.z + W2_0 * _S62.z, 0.0, 1.0);
    float hOut_0 = clamp(W0_0 * _S64 + W1_0 * _S65 + W2_0 * _S66, 0.0, 1.0);
    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(albOut_0, rghOut_0));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nEnc_0.x, 0.5 + 0.5 * nEnc_0.y, aoOut_0, hOut_0));
    return;
}

