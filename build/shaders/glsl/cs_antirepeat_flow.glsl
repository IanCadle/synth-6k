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

layout(binding = 6)
uniform sampler arWrapSampler_0;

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

float ar_lift_cell_flow_alpha_0(vec2 _S25, vec2 _S26, float _S27, uint _S28, uint _S29, float _S30)
{
    float _S31 = ar_sample_flow_alpha_0(_S25 * _S27, _S28, _S29);
    float aPrev_0 = _S31;
    int s_1 = 1;
    float acc_0 = _S31;
    for(;;)
    {
        if(s_1 < 16)
        {
        }
        else
        {
            break;
        }
        float _S32 = ar_sample_flow_alpha_0((_S25 + _S26 * (float(s_1) * 0.0625)) * _S27, _S28, _S29);
        float acc_1 = acc_0 + ar_angle_diff_0(_S32, aPrev_0);
        int _S33 = s_1 + 1;
        aPrev_0 = _S32;
        s_1 = _S33;
        acc_0 = acc_1;
    }
    return acc_0 + ar_angle_diff_0(_S30, aPrev_0);
}

vec4 ar_bilerp_tex_1(vec2 _S34, uint _S35, uint _S36)
{
    vec2 p_2 = (_S34 - floor(_S34)) * vec2(float(_S35), float(_S36)) - 0.5;
    vec2 _S37 = floor(p_2);
    ivec2 _S38 = ivec2(_S37);
    vec2 fr_1 = p_2 - _S37;
    int wi_1 = int(_S35);
    int hi_3 = int(_S36);
    int _S39 = _S38.x;
    int x0_1;
    if(_S39 < 0)
    {
        x0_1 = wi_1 - 1;
    }
    else
    {
        if(_S39 >= wi_1)
        {
            x0_1 = 0;
        }
        else
        {
            x0_1 = _S39;
        }
    }
    int _S40 = _S38.y;
    int y0_1;
    if(_S40 < 0)
    {
        y0_1 = hi_3 - 1;
    }
    else
    {
        if(_S40 >= hi_3)
        {
            y0_1 = 0;
        }
        else
        {
            y0_1 = _S40;
        }
    }
    int _S41 = x0_1 + 1;
    int x1_1;
    if(_S41 >= wi_1)
    {
        x1_1 = 0;
    }
    else
    {
        x1_1 = _S41;
    }
    int _S42 = y0_1 + 1;
    int y1_1;
    if(_S42 >= hi_3)
    {
        y1_1 = 0;
    }
    else
    {
        y1_1 = _S42;
    }
    ivec3 _S43 = ivec3(x0_1, y0_1, 0);
    ivec3 _S44 = ivec3(x1_1, y0_1, 0);
    ivec3 _S45 = ivec3(x0_1, y1_1, 0);
    ivec3 _S46 = ivec3(x1_1, y1_1, 0);
    vec4 _S47 = vec4(fr_1.x);
    return mix(mix((texelFetch((inTex1_0), ((_S43)).xy, ((_S43)).z)), (texelFetch((inTex1_0), ((_S44)).xy, ((_S44)).z)), _S47), mix((texelFetch((inTex1_0), ((_S45)).xy, ((_S45)).z)), (texelFetch((inTex1_0), ((_S46)).xy, ((_S46)).z)), _S47), vec4(fr_1.y));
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
    float _S48 = max(u_live_0.p1_0.x, 9.9999997473787516e-05);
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
    float _S49 = float(outW_0);
    float _S50 = float(outH_0);
    vec2 uv_1 = (vec2(gl_GlobalInvocationID.xy) + 0.5) / vec2(_S49, _S50) * uvRepeat_0 + tileOff_0;
    vec2 p_3 = uv_1 * _S48;
    float _S51 = p_3.y;
    vec2 skewed_0 = vec2(p_3.x - 0.5 * _S51, _S51);
    vec2 _S52 = floor(skewed_0);
    ivec2 _S53 = ivec2(_S52);
    vec2 f_0 = skewed_0 - _S52;
    float _S54 = f_0.x;
    float _S55 = f_0.y;
    ivec2 v1_u_0;
    if(_S54 > _S55)
    {
        v1_u_0 = _S53 + ivec2(1, 0);
    }
    else
    {
        v1_u_0 = _S53 + ivec2(0, 1);
    }
    ivec2 v2_u_0 = _S53 + ivec2(1, 1);
    float w0_0 = 1.0 - max(_S54, _S55);
    float w1_0 = abs(_S54 - _S55);
    float _S56 = min(_S54, _S55);
    ivec2 v0_0;
    ivec2 v1_0;
    ivec2 v2_0;
    if(wrapPeriod_0 > 0)
    {
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;
        ivec2 _S57 = ivec2(ar_wrap_i_0(v1_u_0.x, wpX_0), ar_wrap_i_0(v1_u_0.y, wpY_0));
        ivec2 _S58 = ivec2(ar_wrap_i_0(v2_u_0.x, wpX_0), ar_wrap_i_0(v2_u_0.y, wpY_0));
        v0_0 = ivec2(ar_wrap_i_0(_S53.x, wpX_0), ar_wrap_i_0(_S53.y, wpY_0));
        v1_0 = _S57;
        v2_0 = _S58;
    }
    else
    {
        v0_0 = _S53;
        v1_0 = v1_u_0;
        v2_0 = v2_u_0;
    }
    vec3 h0_0 = ar_hash3_0(v0_0, seed_1);
    vec3 h1_0 = ar_hash3_0(v1_0, seed_1);
    vec3 h2_0 = ar_hash3_0(v2_0, seed_1);
    vec2 c0Uv_0 = ar_hex_center_uv_0(_S53, _S48);
    vec2 c1Uv_0 = ar_hex_center_uv_0(v1_u_0, _S48);
    vec2 c2Uv_0 = ar_hex_center_uv_0(v2_u_0, _S48);
    vec2 d0_0 = uv_1 - c0Uv_0;
    vec2 d1_0 = uv_1 - c1Uv_0;
    vec2 d2_0 = uv_1 - c2Uv_0;
    bool isDiscrete_0 = rotFlags_0 <= 2U;
    bool _S59 = rotFlags_0 == 2U;
    uint r0_0;
    if(_S59)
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
    if(_S59)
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
    if(_S59)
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
    bool _S60 = rotFlags_0 == 4U;
    if(_S60)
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
        float invUvRep_0 = 1.0 / uvRepeat_0;
        vec2 uvFlow_0 = uv_1 * invUvRep_0;
        float epsU_0 = 0.5 / _S49;
        float epsV_0 = 0.5 / _S50;
        float _S61 = ar_sample_flow_alpha_0(uvFlow_0, flowW_0, flowH_0);
        vec2 _S62 = vec2(epsU_0, 0.0);
        vec2 _S63 = vec2(0.0, epsV_0);
        float _S64 = ar_angle_diff_0(ar_sample_flow_alpha_0(uvFlow_0 + _S62, flowW_0, flowH_0), ar_sample_flow_alpha_0(uvFlow_0 - _S62, flowW_0, flowH_0)) / (2.0 * epsU_0 * uvRepeat_0) * flowStrength_0;
        float _S65 = ar_angle_diff_0(ar_sample_flow_alpha_0(uvFlow_0 + _S63, flowW_0, flowH_0), ar_sample_flow_alpha_0(uvFlow_0 - _S63, flowW_0, flowH_0)) / (2.0 * epsV_0 * uvRepeat_0) * flowStrength_0;
        if((abs(flowStrength_0 - round(flowStrength_0))) > 9.9999997473787516e-06)
        {
            float _S66 = ar_lift_cell_flow_alpha_0(c1Uv_0, d1_0, invUvRep_0, flowW_0, flowH_0, _S61) * flowStrength_0;
            float _S67 = ar_lift_cell_flow_alpha_0(c2Uv_0, d2_0, invUvRep_0, flowW_0, flowH_0, _S61) * flowStrength_0;
            psi0_0 = ar_lift_cell_flow_alpha_0(c0Uv_0, d0_0, invUvRep_0, flowW_0, flowH_0, _S61) * flowStrength_0;
            psi1_0 = _S66;
            psi2_0 = _S67;
        }
        else
        {
            float psi_0 = _S61 * flowStrength_0;
            psi0_0 = psi_0;
            psi1_0 = psi_0;
            psi2_0 = psi_0;
        }
        dpsi_du_0 = _S64;
        dpsi_dv_0 = _S65;
    }
    else
    {
        psi0_0 = 0.0;
        psi1_0 = 0.0;
        psi2_0 = 0.0;
        dpsi_du_0 = 0.0;
        dpsi_dv_0 = 0.0;
    }
    const vec2 _S68 = vec2(1.0, 0.0);
    const vec2 _S69 = vec2(0.0, 1.0);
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
        vec2 _S70 = ar_rot_uv_0(uv_1, r1_0) + h1_0.xy;
        vec2 _S71 = ar_rot_uv_0(uv_1, r2_0) + h2_0.xy;
        uv0_0 = ar_rot_uv_0(uv_1, r0_0) + h0_0.xy;
        uv1_0 = _S70;
        uv2_0 = _S71;
        j0c0_0 = _S68;
        j0c1_0 = _S69;
        j1c0_0 = _S68;
        j1c1_0 = _S69;
        j2c0_0 = _S68;
        j2c1_0 = _S69;
    }
    else
    {
        float phi0_0;
        float phi1_0;
        float phi2_0;
        if(rotFlags_0 == 3U)
        {
            float _S72 = h1_0.z * 6.2831854820251465;
            float _S73 = h2_0.z * 6.2831854820251465;
            phi0_0 = h0_0.z * 6.2831854820251465;
            phi1_0 = _S72;
            phi2_0 = _S73;
        }
        else
        {
            if(_S60)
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
                    float _S74 = psi0_0 + uvRepeat_0;
                    if((h1_0.z) > 0.5)
                    {
                        uvRepeat_0 = 3.1415927410125732;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0;
                    }
                    float _S75 = psi1_0 + uvRepeat_0;
                    if((h2_0.z) > 0.5)
                    {
                        uvRepeat_0 = 3.1415927410125732;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0;
                    }
                    float _S76 = psi2_0 + uvRepeat_0;
                    phi0_0 = _S74;
                    phi1_0 = _S75;
                    phi2_0 = _S76;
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
        float _S77 = d0_0.x;
        float _S78 = d0_0.y;
        float _S79 = c0_0 * _S77 + s0a_0 * _S78;
        float _S80 = - s0a_0;
        float _S81 = _S80 * _S77 + c0_0 * _S78;
        float _S82 = d1_0.x;
        float _S83 = d1_0.y;
        float _S84 = c1_0 * _S82 + s1a_0 * _S83;
        float _S85 = - s1a_0;
        float _S86 = _S85 * _S82 + c1_0 * _S83;
        float _S87 = d2_0.x;
        float _S88 = d2_0.y;
        float _S89 = c2_0 * _S87 + s2a_0 * _S88;
        float _S90 = - s2a_0;
        float _S91 = _S90 * _S87 + c2_0 * _S88;
        vec2 _S92 = vec2(_S84, _S86) + h1_0.xy;
        vec2 _S93 = vec2(_S89, _S91) + h2_0.xy;
        vec2 dRot0_0 = vec2(_S81, - _S79);
        vec2 dRot1_0 = vec2(_S86, - _S84);
        vec2 dRot2_0 = vec2(_S91, - _S89);
        vec2 _S94 = vec2(c0_0, _S80) + dRot0_0 * dpsi_du_0;
        vec2 _S95 = vec2(s0a_0, c0_0) + dRot0_0 * dpsi_dv_0;
        vec2 _S96 = vec2(c1_0, _S85) + dRot1_0 * dpsi_du_0;
        vec2 _S97 = vec2(s1a_0, c1_0) + dRot1_0 * dpsi_dv_0;
        vec2 _S98 = vec2(c2_0, _S90) + dRot2_0 * dpsi_du_0;
        vec2 _S99 = vec2(s2a_0, c2_0) + dRot2_0 * dpsi_dv_0;
        uv0_0 = vec2(_S79, _S81) + h0_0.xy;
        uv1_0 = _S92;
        uv2_0 = _S93;
        j0c0_0 = _S94;
        j0c1_0 = _S95;
        j1c0_0 = _S96;
        j1c1_0 = _S97;
        j2c0_0 = _S98;
        j2c1_0 = _S99;
    }
    vec4 a0_0 = (textureLod(sampler2D(inTex0_0,arWrapSampler_0), (uv0_0), (0.0)));
    vec4 a1_0 = (textureLod(sampler2D(inTex0_0,arWrapSampler_0), (uv1_0), (0.0)));
    vec4 a2_0 = (textureLod(sampler2D(inTex0_0,arWrapSampler_0), (uv2_0), (0.0)));
    vec4 _S100 = ar_bilerp_tex_1(uv0_0, srcW_0, srcH_0);
    vec4 _S101 = ar_bilerp_tex_1(uv1_0, srcW_0, srcH_0);
    vec4 _S102 = ar_bilerp_tex_1(uv2_0, srcW_0, srcH_0);
    float _S103 = heightSharp_0 * 1.5;
    float _S104 = _S100.w;
    float s0_0 = w0_0 * max(1.0 + _S103 * (_S104 - 0.5), 0.15000000596046448);
    float _S105 = _S101.w;
    float s1_0 = w1_0 * max(1.0 + _S103 * (_S105 - 0.5), 0.15000000596046448);
    float _S106 = _S102.w;
    float s2_0 = _S56 * max(1.0 + _S103 * (_S106 - 0.5), 0.15000000596046448);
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
        albOut_0 = clamp(meanAlb_0 + (W0_0 * a0_0.xyz + W1_0 * a1_0.xyz + W2_0 * a2_0.xyz - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    }
    else
    {
        albOut_0 = linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(a0_0.xyz) + W1_0 * srgb_to_linear_0(a1_0.xyz) + W2_0 * srgb_to_linear_0(a2_0.xyz) - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)));
    }
    float rghOut_0 = clamp(meanRgh_0 + (W0_0 * a0_0.w + W1_0 * a1_0.w + W2_0 * a2_0.w - meanRgh_0) * invVar_0, 0.045000001788139343, 0.98000001907348633);
    vec3 N0_0;
    vec3 N1_0;
    vec3 N2_0;
    if(isDiscrete_0)
    {
        vec2 nx0_0 = ar_rot_nxy_0((_S100.xy * 2.0 - 1.0) * nr_1, r0_0);
        vec2 nx1_0 = ar_rot_nxy_0((_S101.xy * 2.0 - 1.0) * nr_1, r1_0);
        vec2 nx2_0 = ar_rot_nxy_0((_S102.xy * 2.0 - 1.0) * nr_1, r2_0);
        vec3 _S107 = normalize(vec3(nx1_0, sqrt(max(1.0 - dot(nx1_0, nx1_0), 0.0099999997764825821))));
        vec3 _S108 = normalize(vec3(nx2_0, sqrt(max(1.0 - dot(nx2_0, nx2_0), 0.0099999997764825821))));
        N0_0 = normalize(vec3(nx0_0, sqrt(max(1.0 - dot(nx0_0, nx0_0), 0.0099999997764825821))));
        N1_0 = _S107;
        N2_0 = _S108;
    }
    else
    {
        vec3 _S109 = ar_covariant_normal_gl_0(_S101.xy, nr_1, j1c0_0, j1c1_0);
        vec3 _S110 = ar_covariant_normal_gl_0(_S102.xy, nr_1, j2c0_0, j2c1_0);
        N0_0 = ar_covariant_normal_gl_0(_S100.xy, nr_1, j0c0_0, j0c1_0);
        N1_0 = _S109;
        N2_0 = _S110;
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
    float aoOut_0 = clamp(W0_0 * _S100.z + W1_0 * _S101.z + W2_0 * _S102.z, 0.0, 1.0);
    float hOut_0 = clamp(W0_0 * _S104 + W1_0 * _S105 + W2_0 * _S106, 0.0, 1.0);
    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(albOut_0, rghOut_0));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nEnc_0.x, 0.5 + 0.5 * nEnc_0.y, aoOut_0, hOut_0));
    return;
}

