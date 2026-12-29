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
layout(binding = 5)
uniform texture2D flowTex_0;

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

float ar_angle_diff_0(float a_0, float b_0)
{
    float d_0 = a_0 - b_0;
    return (atan((sin(d_0)),(cos(d_0))));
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

vec2 ar_rot_nxy_0(vec2 nxy_0, uint rotMode_1)
{
    if(rotMode_1 == 1U)
    {
        return vec2(- nxy_0.x, - nxy_0.y);
    }
    if(rotMode_1 == 2U)
    {
        return vec2(nxy_0.y, - nxy_0.x);
    }
    if(rotMode_1 == 3U)
    {
        return vec2(- nxy_0.y, nxy_0.x);
    }
    return nxy_0;
}

vec3 ar_covariant_normal_gl_0(vec2 rawNxy_0, float nr_0, vec2 col0_0, vec2 col1_0)
{
    vec2 nxy_1 = (rawNxy_0 * 2.0 - 1.0) * nr_0;
    vec2 g_gl_0 = nxy_1 / max(sqrt(max(1.0 - dot(nxy_1, nxy_1), 0.0099999997764825821)), 0.15000000596046448);
    vec2 g_vdown_0 = vec2(g_gl_0.x, - g_gl_0.y);
    return normalize(vec3(dot(col0_0, g_vdown_0), - dot(col1_0, g_vdown_0), 1.0));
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
    return mix(mix((texelFetch((flowTex_0), ((_S17)).xy, ((_S17)).z)), (texelFetch((flowTex_0), ((_S18)).xy, ((_S18)).z)), _S21), mix((texelFetch((flowTex_0), ((_S19)).xy, ((_S19)).z)), (texelFetch((flowTex_0), ((_S20)).xy, ((_S20)).z)), _S21), vec4(fr_0.y));
}

float ar_sample_flow_alpha_0(vec2 _S22, uint _S23, uint _S24)
{
    vec2 t_0 = ar_bilerp_tex_0(_S22, _S23, _S24).xy * 2.0 - 1.0;
    if((dot(t_0, t_0)) < 9.99999997475242708e-07)
    {
        return 0.0;
    }
    return (atan((t_0.y),(t_0.x)));
}

vec4 ar_bilerp_tex_1(vec2 _S25, uint _S26, uint _S27)
{
    vec2 p_2 = (_S25 - floor(_S25)) * vec2(float(_S26), float(_S27)) - 0.5;
    vec2 _S28 = floor(p_2);
    ivec2 _S29 = ivec2(_S28);
    vec2 fr_1 = p_2 - _S28;
    int wi_1 = int(_S26);
    int hi_3 = int(_S27);
    int _S30 = _S29.x;
    int x0_1;
    if(_S30 < 0)
    {
        x0_1 = wi_1 - 1;
    }
    else
    {
        if(_S30 >= wi_1)
        {
            x0_1 = 0;
        }
        else
        {
            x0_1 = _S30;
        }
    }
    int _S31 = _S29.y;
    int y0_1;
    if(_S31 < 0)
    {
        y0_1 = hi_3 - 1;
    }
    else
    {
        if(_S31 >= hi_3)
        {
            y0_1 = 0;
        }
        else
        {
            y0_1 = _S31;
        }
    }
    int _S32 = x0_1 + 1;
    int x1_1;
    if(_S32 >= wi_1)
    {
        x1_1 = 0;
    }
    else
    {
        x1_1 = _S32;
    }
    int _S33 = y0_1 + 1;
    int y1_1;
    if(_S33 >= hi_3)
    {
        y1_1 = 0;
    }
    else
    {
        y1_1 = _S33;
    }
    ivec3 _S34 = ivec3(x0_1, y0_1, 0);
    ivec3 _S35 = ivec3(x1_1, y0_1, 0);
    ivec3 _S36 = ivec3(x0_1, y1_1, 0);
    ivec3 _S37 = ivec3(x1_1, y1_1, 0);
    vec4 _S38 = vec4(fr_1.x);
    return mix(mix((texelFetch((inTex0_0), ((_S34)).xy, ((_S34)).z)), (texelFetch((inTex0_0), ((_S35)).xy, ((_S35)).z)), _S38), mix((texelFetch((inTex0_0), ((_S36)).xy, ((_S36)).z)), (texelFetch((inTex0_0), ((_S37)).xy, ((_S37)).z)), _S38), vec4(fr_1.y));
}

vec4 ar_bilerp_tex_2(vec2 _S39, uint _S40, uint _S41)
{
    vec2 p_3 = (_S39 - floor(_S39)) * vec2(float(_S40), float(_S41)) - 0.5;
    vec2 _S42 = floor(p_3);
    ivec2 _S43 = ivec2(_S42);
    vec2 fr_2 = p_3 - _S42;
    int wi_2 = int(_S40);
    int hi_4 = int(_S41);
    int _S44 = _S43.x;
    int x0_2;
    if(_S44 < 0)
    {
        x0_2 = wi_2 - 1;
    }
    else
    {
        if(_S44 >= wi_2)
        {
            x0_2 = 0;
        }
        else
        {
            x0_2 = _S44;
        }
    }
    int _S45 = _S43.y;
    int y0_2;
    if(_S45 < 0)
    {
        y0_2 = hi_4 - 1;
    }
    else
    {
        if(_S45 >= hi_4)
        {
            y0_2 = 0;
        }
        else
        {
            y0_2 = _S45;
        }
    }
    int _S46 = x0_2 + 1;
    int x1_2;
    if(_S46 >= wi_2)
    {
        x1_2 = 0;
    }
    else
    {
        x1_2 = _S46;
    }
    int _S47 = y0_2 + 1;
    int y1_2;
    if(_S47 >= hi_4)
    {
        y1_2 = 0;
    }
    else
    {
        y1_2 = _S47;
    }
    ivec3 _S48 = ivec3(x0_2, y0_2, 0);
    ivec3 _S49 = ivec3(x1_2, y0_2, 0);
    ivec3 _S50 = ivec3(x0_2, y1_2, 0);
    ivec3 _S51 = ivec3(x1_2, y1_2, 0);
    vec4 _S52 = vec4(fr_2.x);
    return mix(mix((texelFetch((inTex1_0), ((_S48)).xy, ((_S48)).z)), (texelFetch((inTex1_0), ((_S49)).xy, ((_S49)).z)), _S52), mix((texelFetch((inTex1_0), ((_S50)).xy, ((_S50)).z)), (texelFetch((inTex1_0), ((_S51)).xy, ((_S51)).z)), _S52), vec4(fr_2.y));
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0));
    bool useFlow_0;
    if((gl_GlobalInvocationID.x) >= outW_0)
    {
        useFlow_0 = true;
    }
    else
    {
        useFlow_0 = (gl_GlobalInvocationID.y) >= outH_0;
    }
    if(useFlow_0)
    {
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0));
    float _S53 = max(u_live_0.p1_0.x, 0.25);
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
    float flowStrength_0 = u_live_0.p4_0.z;
    bool linearAlb_0 = (u_live_0.p4_0.w) >= 0.5;
    uint flowW_0 = uint(max(u_live_0.p5_0.x, 1.0));
    uint flowH_0 = uint(max(u_live_0.p5_0.y, 1.0));
    float _S54 = float(outW_0);
    float _S55 = float(outH_0);
    vec2 uv_1 = (vec2(gl_GlobalInvocationID.xy) + 0.5) / vec2(_S54, _S55) * uvRepeat_0 + tileOff_0;
    vec2 p_4 = uv_1 * _S53;
    float _S56 = p_4.y;
    vec2 skewed_0 = vec2(p_4.x - 0.5 * _S56, _S56);
    vec2 _S57 = floor(skewed_0);
    ivec2 _S58 = ivec2(_S57);
    vec2 f_0 = skewed_0 - _S57;
    float _S59 = f_0.x;
    float _S60 = f_0.y;
    ivec2 v1_u_0;
    if(_S59 > _S60)
    {
        v1_u_0 = _S58 + ivec2(1, 0);
    }
    else
    {
        v1_u_0 = _S58 + ivec2(0, 1);
    }
    ivec2 v2_u_0 = _S58 + ivec2(1, 1);
    float w0_0 = 1.0 - max(_S59, _S60);
    float w1_0 = abs(_S59 - _S60);
    float _S61 = min(_S59, _S60);
    ivec2 v0_0;
    ivec2 v1_0;
    ivec2 v2_0;
    if(wrapPeriod_0 > 0)
    {
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;
        ivec2 _S62 = ivec2(ar_wrap_i_0(v1_u_0.x, wpX_0), ar_wrap_i_0(v1_u_0.y, wpY_0));
        ivec2 _S63 = ivec2(ar_wrap_i_0(v2_u_0.x, wpX_0), ar_wrap_i_0(v2_u_0.y, wpY_0));
        v0_0 = ivec2(ar_wrap_i_0(_S58.x, wpX_0), ar_wrap_i_0(_S58.y, wpY_0));
        v1_0 = _S62;
        v2_0 = _S63;
    }
    else
    {
        v0_0 = _S58;
        v1_0 = v1_u_0;
        v2_0 = v2_u_0;
    }
    vec3 h0_0 = ar_hash3_0(v0_0, seed_1);
    vec3 h1_0 = ar_hash3_0(v1_0, seed_1);
    vec3 h2_0 = ar_hash3_0(v2_0, seed_1);
    vec2 _S64 = ar_hex_center_uv_0(_S58, _S53);
    vec2 d0_0 = uv_1 - _S64;
    vec2 _S65 = ar_hex_center_uv_0(v1_u_0, _S53);
    vec2 d1_0 = uv_1 - _S65;
    vec2 _S66 = ar_hex_center_uv_0(v2_u_0, _S53);
    vec2 d2_0 = uv_1 - _S66;
    bool isDiscrete_0 = rotFlags_0 <= 2U;
    bool _S67 = rotFlags_0 == 2U;
    uint r0_0;
    if(_S67)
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
    if(_S67)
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
    if(_S67)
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
    bool _S68 = rotFlags_0 == 4U;
    if(_S68)
    {
        useFlow_0 = true;
    }
    else
    {
        useFlow_0 = rotFlags_0 == 5U;
    }
    if(useFlow_0)
    {
        useFlow_0 = (abs(flowStrength_0)) > 9.99999997475242708e-07;
    }
    else
    {
        useFlow_0 = false;
    }
    float psi0_0;
    float psi1_0;
    float psi2_0;
    float dpsi_du_0;
    float dpsi_dv_0;
    if(useFlow_0)
    {
        vec2 uvFlow_0 = uv_1 / uvRepeat_0;
        float epsU_0 = 0.5 / _S54;
        float epsV_0 = 0.5 / _S55;
        float _S69 = ar_sample_flow_alpha_0(uvFlow_0, flowW_0, flowH_0);
        vec2 _S70 = vec2(epsU_0, 0.0);
        vec2 _S71 = vec2(0.0, epsV_0);
        float _S72 = ar_angle_diff_0(ar_sample_flow_alpha_0(uvFlow_0 + _S70, flowW_0, flowH_0), ar_sample_flow_alpha_0(uvFlow_0 - _S70, flowW_0, flowH_0)) / (2.0 * epsU_0 * uvRepeat_0) * flowStrength_0;
        float _S73 = ar_angle_diff_0(ar_sample_flow_alpha_0(uvFlow_0 + _S71, flowW_0, flowH_0), ar_sample_flow_alpha_0(uvFlow_0 - _S71, flowW_0, flowH_0)) / (2.0 * epsV_0 * uvRepeat_0) * flowStrength_0;
        if((abs(flowStrength_0 - round(flowStrength_0))) > 9.9999997473787516e-06)
        {
            float _S74 = ar_sample_flow_alpha_0(_S64 / uvRepeat_0, flowW_0, flowH_0);
            float _S75 = ar_sample_flow_alpha_0(_S65 / uvRepeat_0, flowW_0, flowH_0);
            float _S76 = ar_sample_flow_alpha_0(_S66 / uvRepeat_0, flowW_0, flowH_0);
            float _S77 = (_S75 + ar_angle_diff_0(_S69, _S75)) * flowStrength_0;
            float _S78 = (_S76 + ar_angle_diff_0(_S69, _S76)) * flowStrength_0;
            psi0_0 = (_S74 + ar_angle_diff_0(_S69, _S74)) * flowStrength_0;
            psi1_0 = _S77;
            psi2_0 = _S78;
        }
        else
        {
            float psi_0 = _S69 * flowStrength_0;
            psi0_0 = psi_0;
            psi1_0 = psi_0;
            psi2_0 = psi_0;
        }
        dpsi_du_0 = _S72;
        dpsi_dv_0 = _S73;
    }
    else
    {
        psi0_0 = 0.0;
        psi1_0 = 0.0;
        psi2_0 = 0.0;
        dpsi_du_0 = 0.0;
        dpsi_dv_0 = 0.0;
    }
    const vec2 _S79 = vec2(1.0, 0.0);
    const vec2 _S80 = vec2(0.0, 1.0);
    vec2 uv0_0;
    vec2 uv1_0;
    vec2 uv2_0;
    vec2 j0c0_0;
    vec2 j0c1_0;
    vec2 j1c0_0;
    vec2 j1c1_0;
    vec2 j2c0_0;
    vec2 j2c1_0;
    if(isDiscrete_0)
    {
        vec2 _S81 = ar_rot_uv_0(uv_1, r1_0) + h1_0.xy;
        vec2 _S82 = ar_rot_uv_0(uv_1, r2_0) + h2_0.xy;
        uv0_0 = ar_rot_uv_0(uv_1, r0_0) + h0_0.xy;
        uv1_0 = _S81;
        uv2_0 = _S82;
        j0c0_0 = _S79;
        j0c1_0 = _S80;
        j1c0_0 = _S79;
        j1c1_0 = _S80;
        j2c0_0 = _S79;
        j2c1_0 = _S80;
    }
    else
    {
        float phi0_0;
        float phi1_0;
        float phi2_0;
        if(rotFlags_0 == 3U)
        {
            float _S83 = h1_0.z * 6.2831854820251465;
            float _S84 = h2_0.z * 6.2831854820251465;
            phi0_0 = h0_0.z * 6.2831854820251465;
            phi1_0 = _S83;
            phi2_0 = _S84;
        }
        else
        {
            if(_S68)
            {
                phi0_0 = psi0_0;
                phi1_0 = psi1_0;
                phi2_0 = psi2_0;
            }
            else
            {
                if(rotFlags_0 == 5U)
                {
                    if((h0_0.z) > 0.5)
                    {
                        uvRepeat_0 = 3.1415927410125732;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0;
                    }
                    float _S85 = psi0_0 + uvRepeat_0;
                    if((h1_0.z) > 0.5)
                    {
                        uvRepeat_0 = 3.1415927410125732;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0;
                    }
                    float _S86 = psi1_0 + uvRepeat_0;
                    if((h2_0.z) > 0.5)
                    {
                        uvRepeat_0 = 3.1415927410125732;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0;
                    }
                    float _S87 = psi2_0 + uvRepeat_0;
                    phi0_0 = _S85;
                    phi1_0 = _S86;
                    phi2_0 = _S87;
                }
                else
                {
                    phi0_0 = 0.0;
                    phi1_0 = 0.0;
                    phi2_0 = 0.0;
                }
            }
        }
        float c0_0 = cos(phi0_0);
        float s0a_0 = sin(phi0_0);
        float c1_0 = cos(phi1_0);
        float s1a_0 = sin(phi1_0);
        float c2_0 = cos(phi2_0);
        float s2a_0 = sin(phi2_0);
        float _S88 = d0_0.x;
        float _S89 = d0_0.y;
        float _S90 = c0_0 * _S88 + s0a_0 * _S89;
        float _S91 = - s0a_0;
        float _S92 = _S91 * _S88 + c0_0 * _S89;
        float _S93 = d1_0.x;
        float _S94 = d1_0.y;
        float _S95 = c1_0 * _S93 + s1a_0 * _S94;
        float _S96 = - s1a_0;
        float _S97 = _S96 * _S93 + c1_0 * _S94;
        float _S98 = d2_0.x;
        float _S99 = d2_0.y;
        float _S100 = c2_0 * _S98 + s2a_0 * _S99;
        float _S101 = - s2a_0;
        float _S102 = _S101 * _S98 + c2_0 * _S99;
        vec2 _S103 = vec2(_S95, _S97) + h1_0.xy;
        vec2 _S104 = vec2(_S100, _S102) + h2_0.xy;
        vec2 dRot0_0 = vec2(_S92, - _S90);
        vec2 dRot1_0 = vec2(_S97, - _S95);
        vec2 dRot2_0 = vec2(_S102, - _S100);
        vec2 _S105 = vec2(c0_0, _S91) + dRot0_0 * dpsi_du_0;
        vec2 _S106 = vec2(s0a_0, c0_0) + dRot0_0 * dpsi_dv_0;
        vec2 _S107 = vec2(c1_0, _S96) + dRot1_0 * dpsi_du_0;
        vec2 _S108 = vec2(s1a_0, c1_0) + dRot1_0 * dpsi_dv_0;
        vec2 _S109 = vec2(c2_0, _S101) + dRot2_0 * dpsi_du_0;
        vec2 _S110 = vec2(s2a_0, c2_0) + dRot2_0 * dpsi_dv_0;
        uv0_0 = vec2(_S90, _S92) + h0_0.xy;
        uv1_0 = _S103;
        uv2_0 = _S104;
        j0c0_0 = _S105;
        j0c1_0 = _S106;
        j1c0_0 = _S107;
        j1c1_0 = _S108;
        j2c0_0 = _S109;
        j2c1_0 = _S110;
    }
    vec4 _S111 = ar_bilerp_tex_1(uv0_0, srcW_0, srcH_0);
    vec4 _S112 = ar_bilerp_tex_1(uv1_0, srcW_0, srcH_0);
    vec4 _S113 = ar_bilerp_tex_1(uv2_0, srcW_0, srcH_0);
    vec4 _S114 = ar_bilerp_tex_2(uv0_0, srcW_0, srcH_0);
    vec4 _S115 = ar_bilerp_tex_2(uv1_0, srcW_0, srcH_0);
    vec4 _S116 = ar_bilerp_tex_2(uv2_0, srcW_0, srcH_0);
    float _S117 = heightSharp_0 * 1.5;
    float _S118 = _S114.w;
    float s0_0 = w0_0 * max(1.0 + _S117 * (_S118 - 0.5), 0.15000000596046448);
    float _S119 = _S115.w;
    float s1_0 = w1_0 * max(1.0 + _S117 * (_S119 - 0.5), 0.15000000596046448);
    float _S120 = _S116.w;
    float s2_0 = _S61 * max(1.0 + _S117 * (_S120 - 0.5), 0.15000000596046448);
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
        albOut_0 = clamp(meanAlb_0 + (W0_0 * _S111.xyz + W1_0 * _S112.xyz + W2_0 * _S113.xyz - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    }
    else
    {
        albOut_0 = linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(_S111.xyz) + W1_0 * srgb_to_linear_0(_S112.xyz) + W2_0 * srgb_to_linear_0(_S113.xyz) - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)));
    }
    float rghOut_0 = clamp(meanRgh_0 + (W0_0 * _S111.w + W1_0 * _S112.w + W2_0 * _S113.w - meanRgh_0) * invVar_0, 0.045000001788139343, 0.98000001907348633);
    vec3 N0_0;
    vec3 N1_0;
    vec3 N2_0;
    if(isDiscrete_0)
    {
        vec2 nx0_0 = ar_rot_nxy_0((_S114.xy * 2.0 - 1.0) * nr_1, r0_0);
        vec2 nx1_0 = ar_rot_nxy_0((_S115.xy * 2.0 - 1.0) * nr_1, r1_0);
        vec2 nx2_0 = ar_rot_nxy_0((_S116.xy * 2.0 - 1.0) * nr_1, r2_0);
        vec3 _S121 = normalize(vec3(nx1_0, sqrt(max(1.0 - dot(nx1_0, nx1_0), 0.0099999997764825821))));
        vec3 _S122 = normalize(vec3(nx2_0, sqrt(max(1.0 - dot(nx2_0, nx2_0), 0.0099999997764825821))));
        N0_0 = normalize(vec3(nx0_0, sqrt(max(1.0 - dot(nx0_0, nx0_0), 0.0099999997764825821))));
        N1_0 = _S121;
        N2_0 = _S122;
    }
    else
    {
        vec3 _S123 = ar_covariant_normal_gl_0(_S115.xy, nr_1, j1c0_0, j1c1_0);
        vec3 _S124 = ar_covariant_normal_gl_0(_S116.xy, nr_1, j2c0_0, j2c1_0);
        N0_0 = ar_covariant_normal_gl_0(_S114.xy, nr_1, j0c0_0, j0c1_0);
        N1_0 = _S123;
        N2_0 = _S124;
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
    float aoOut_0 = clamp(W0_0 * _S114.z + W1_0 * _S115.z + W2_0 * _S116.z, 0.0, 1.0);
    float hOut_0 = clamp(W0_0 * _S118 + W1_0 * _S119 + W2_0 * _S120, 0.0, 1.0);
    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(albOut_0, rghOut_0));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nEnc_0.x, 0.5 + 0.5 * nEnc_0.y, aoOut_0, hOut_0));
    return;
}

