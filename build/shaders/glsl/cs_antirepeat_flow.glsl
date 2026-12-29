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

layout(binding = 6)
uniform sampler arWrapSampler_0;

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
    int pi_0 = int(p_0);
    int r_0 = v_0 % pi_0;
    int _S1;
    if(r_0 < 0)
    {
        _S1 = r_0 + pi_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

vec3 ar_hash3_0(ivec2 cell_0, uint seed_0)
{
    uint hx_0 = (uint(cell_0.x * 374761393) ^ uint(cell_0.y * 668265263)) ^ (seed_0 * 2246822519U);
    uint hx_1 = (hx_0 ^ (hx_0 >> 13U)) * 1274126177U;
    uint hy_0 = (hx_1 ^ (hx_1 >> 16U)) * 2246822519U;
    return vec3(float(hx_1 & 65535U) / 6.5536e+04, float(hy_0 & 65535U) / 6.5536e+04, float(((hy_0 ^ (hy_0 >> 15U)) * 3266489917U) & 65535U) / 6.5536e+04);
}

float ar_angle_diff_0(float a_0, float b_0)
{
    float d_0 = a_0 - b_0;
    return d_0 - 6.2831854820251465 * round(d_0 * 0.15915493667125702);
}

vec2 ar_hex_center_uv_0(ivec2 vUnwrapped_0, float hexScale_0)
{
    float _S2 = float(vUnwrapped_0.y);
    return vec2(float(vUnwrapped_0.x) + 0.5 * _S2, _S2) / hexScale_0;
}

vec2 ar_canonical_flow_center_0(ivec2 v_u_0, float hexScale_1, float invUvRep_0, int wrapPeriod_0, bool exactPeriodic_0)
{
    if(exactPeriodic_0)
    {
        uint wpX_0 = uint(wrapPeriod_0);
        uint wp2_0 = wpX_0 * 2U;
        uint wp4_0 = wpX_0 * 4U;
        int vx_0 = ar_wrap_i_0(v_u_0.x, wp2_0);
        int vy_0 = ar_wrap_i_0(v_u_0.y, wp2_0);
        int ix_0 = ar_wrap_i_0(2 * vx_0 + vy_0, wp4_0);
        return vec2(float(ix_0) / float(wp4_0), float(vy_0) / float(wp2_0));
    }
    return ar_hex_center_uv_0(v_u_0, hexScale_1) * invUvRep_0;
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
    float _S3;
    if((s_0.x) <= 0.040449999272823334)
    {
        _S3 = lo_0.x;
    }
    else
    {
        _S3 = hi_0.x;
    }
    float _S4;
    if((s_0.y) <= 0.040449999272823334)
    {
        _S4 = lo_0.y;
    }
    else
    {
        _S4 = hi_0.y;
    }
    float _S5;
    if((s_0.z) <= 0.040449999272823334)
    {
        _S5 = lo_0.z;
    }
    else
    {
        _S5 = hi_0.z;
    }
    return vec3(_S3, _S4, _S5);
}

vec3 linear_to_srgb_0(vec3 c_in_0)
{
    vec3 c_0 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_0 * 12.920000076293945;
    float _S6;
    if((c_0.x) <= 0.0031308000907301903)
    {
        _S6 = lo_1.x;
    }
    else
    {
        _S6 = hi_1.x;
    }
    float _S7;
    if((c_0.y) <= 0.0031308000907301903)
    {
        _S7 = lo_1.y;
    }
    else
    {
        _S7 = hi_1.y;
    }
    float _S8;
    if((c_0.z) <= 0.0031308000907301903)
    {
        _S8 = lo_1.z;
    }
    else
    {
        _S8 = hi_1.z;
    }
    return vec3(_S6, _S7, _S8);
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

vec4 ar_bilerp_tex_0(vec2 _S9, uint _S10, uint _S11)
{
    vec2 p_1 = (_S9 - floor(_S9)) * vec2(float(_S10), float(_S11)) - 0.5;
    vec2 _S12 = floor(p_1);
    ivec2 _S13 = ivec2(_S12);
    vec2 fr_0 = p_1 - _S12;
    int wi_0 = int(_S10);
    int hi_2 = int(_S11);
    int _S14 = _S13.x;
    int x0_0;
    if(_S14 < 0)
    {
        x0_0 = wi_0 - 1;
    }
    else
    {
        if(_S14 >= wi_0)
        {
            x0_0 = 0;
        }
        else
        {
            x0_0 = _S14;
        }
    }
    int _S15 = _S13.y;
    int y0_0;
    if(_S15 < 0)
    {
        y0_0 = hi_2 - 1;
    }
    else
    {
        if(_S15 >= hi_2)
        {
            y0_0 = 0;
        }
        else
        {
            y0_0 = _S15;
        }
    }
    int _S16 = x0_0 + 1;
    int x1_0;
    if(_S16 >= wi_0)
    {
        x1_0 = 0;
    }
    else
    {
        x1_0 = _S16;
    }
    int _S17 = y0_0 + 1;
    int y1_0;
    if(_S17 >= hi_2)
    {
        y1_0 = 0;
    }
    else
    {
        y1_0 = _S17;
    }
    ivec3 _S18 = ivec3(x0_0, y0_0, 0);
    ivec3 _S19 = ivec3(x1_0, y0_0, 0);
    ivec3 _S20 = ivec3(x0_0, y1_0, 0);
    ivec3 _S21 = ivec3(x1_0, y1_0, 0);
    vec4 _S22 = vec4(fr_0.x);
    return mix(mix((texelFetch((flowTex_0), ((_S18)).xy, ((_S18)).z)), (texelFetch((flowTex_0), ((_S19)).xy, ((_S19)).z)), _S22), mix((texelFetch((flowTex_0), ((_S20)).xy, ((_S20)).z)), (texelFetch((flowTex_0), ((_S21)).xy, ((_S21)).z)), _S22), vec4(fr_0.y));
}

bool ar_sample_flow_alpha_exact_0(vec2 _S23, uint _S24, uint _S25, out float _S26)
{
    vec2 t_0 = ar_bilerp_tex_0(_S23, _S24, _S25).xy * 2.0 - 1.0;
    if((dot(t_0, t_0)) < 0.0010000000474974513)
    {
        _S26 = 0.0;
        return false;
    }
    _S26 = (atan((t_0.y),(t_0.x)));
    return true;
}

bool ar_sample_flow_alpha_fast_0(vec2 _S27, out float _S28)
{
    vec2 t_1 = (textureLod(sampler2D(flowTex_0,arWrapSampler_0), (_S27), (0.0))).xy * 2.0 - 1.0;
    if((dot(t_1, t_1)) < 0.0010000000474974513)
    {
        _S28 = 0.0;
        return false;
    }
    _S28 = (atan((t_1.y),(t_1.x)));
    return true;
}

float ar_lift_cell_flow_alpha_0(vec2 _S29, vec2 _S30, uint _S31, uint _S32, vec2 _S33, float _S34)
{
    float aStart_0 = 0.0;
    bool _S35 = ar_sample_flow_alpha_exact_0(_S29, _S31, _S32, aStart_0);
    float aPrev_0;
    if(_S35)
    {
        aPrev_0 = aStart_0;
    }
    else
    {
        aPrev_0 = _S34;
    }
    float _S36 = _S33.x;
    bool _S37;
    if(_S36 > 0.0)
    {
        _S37 = true;
    }
    else
    {
        _S37 = (_S33.y) > 0.0;
    }
    int K_0;
    if(_S37)
    {
        K_0 = clamp(int(ceil((abs(_S30.x) * _S36 + abs(_S30.y) * _S33.y) * 0.63661974668502808)), 1, 256);
    }
    else
    {
        K_0 = clamp(int(ceil(max(16.0, length(_S30 * vec2(float(_S31), float(_S32))) * 0.5))), 16, 256);
    }
    float _S38 = 1.0 / float(K_0);
    int s_1 = 1;
    float acc_0 = aPrev_0;
    for(;;)
    {
        if(s_1 < K_0)
        {
        }
        else
        {
            break;
        }
        float t_2 = float(s_1) * _S38;
        float aCur_0 = 0.0;
        bool _S39 = ar_sample_flow_alpha_fast_0(_S29 + _S30 * t_2, aCur_0);
        if(_S39)
        {
            float acc_1 = acc_0 + ar_angle_diff_0(aCur_0, aPrev_0);
            aPrev_0 = aCur_0;
            acc_0 = acc_1;
        }
        s_1 = s_1 + 1;
    }
    return _S34 + 6.2831854820251465 * round((acc_0 + ar_angle_diff_0(_S34, aPrev_0) - _S34) * 0.15915493667125702);
}

vec4 ar_bilerp_tex_1(vec2 _S40, uint _S41, uint _S42)
{
    vec2 p_2 = (_S40 - floor(_S40)) * vec2(float(_S41), float(_S42)) - 0.5;
    vec2 _S43 = floor(p_2);
    ivec2 _S44 = ivec2(_S43);
    vec2 fr_1 = p_2 - _S43;
    int wi_1 = int(_S41);
    int hi_3 = int(_S42);
    int _S45 = _S44.x;
    int x0_1;
    if(_S45 < 0)
    {
        x0_1 = wi_1 - 1;
    }
    else
    {
        if(_S45 >= wi_1)
        {
            x0_1 = 0;
        }
        else
        {
            x0_1 = _S45;
        }
    }
    int _S46 = _S44.y;
    int y0_1;
    if(_S46 < 0)
    {
        y0_1 = hi_3 - 1;
    }
    else
    {
        if(_S46 >= hi_3)
        {
            y0_1 = 0;
        }
        else
        {
            y0_1 = _S46;
        }
    }
    int _S47 = x0_1 + 1;
    int x1_1;
    if(_S47 >= wi_1)
    {
        x1_1 = 0;
    }
    else
    {
        x1_1 = _S47;
    }
    int _S48 = y0_1 + 1;
    int y1_1;
    if(_S48 >= hi_3)
    {
        y1_1 = 0;
    }
    else
    {
        y1_1 = _S48;
    }
    ivec3 _S49 = ivec3(x0_1, y0_1, 0);
    ivec3 _S50 = ivec3(x1_1, y0_1, 0);
    ivec3 _S51 = ivec3(x0_1, y1_1, 0);
    ivec3 _S52 = ivec3(x1_1, y1_1, 0);
    vec4 _S53 = vec4(fr_1.x);
    return mix(mix((texelFetch((inTex1_0), ((_S49)).xy, ((_S49)).z)), (texelFetch((inTex1_0), ((_S50)).xy, ((_S50)).z)), _S53), mix((texelFetch((inTex1_0), ((_S51)).xy, ((_S51)).z)), (texelFetch((inTex1_0), ((_S52)).xy, ((_S52)).z)), _S53), vec4(fr_1.y));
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
    float _S54 = max(u_live_0.p1_0.x, 9.9999997473787516e-05);
    uint seed_1 = floatBitsToUint(u_live_0.p1_0.y);
    vec2 tileOff_0 = u_live_0.p1_0.zw;
    vec3 meanAlb_0 = u_live_0.p2_0.xyz;
    float contrastAmt_0 = clamp(u_live_0.p2_0.w, 0.0, 1.0);
    float meanRgh_0 = clamp(u_live_0.p3_0.x, 0.045000001788139343, 0.98000001907348633);
    uint rotFlags_0 = uint(max(u_live_0.p3_0.y, 0.0));
    int wrapPeriod_1 = int(round(max(u_live_0.p3_0.z, 0.0)));
    float heightSharp_0 = clamp(u_live_0.p3_0.w, 0.0, 1.0);
    float uvRepeat_0;
    if((u_live_0.p4_0.x) >= 9.9990000308025628e-05)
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
    float _S55 = float(outW_0);
    float _S56 = float(outH_0);
    vec2 uv_1 = (vec2(gl_GlobalInvocationID.xy) + 0.5) / vec2(_S55, _S56) * uvRepeat_0 + tileOff_0;
    vec2 p_3 = uv_1 * _S54;
    float _S57 = p_3.y;
    vec2 skewed_0 = vec2(p_3.x - 0.5 * _S57, _S57);
    vec2 _S58 = floor(skewed_0);
    ivec2 _S59 = ivec2(_S58);
    vec2 f_0 = skewed_0 - _S58;
    float _S60 = f_0.x;
    float _S61 = f_0.y;
    ivec2 e1_0;
    if(_S60 > _S61)
    {
        e1_0 = ivec2(1, 0);
    }
    else
    {
        e1_0 = ivec2(0, 1);
    }
    ivec2 v1_u_0 = _S59 + e1_0;
    ivec2 v2_u_0 = _S59 + ivec2(1, 1);
    float w0_0 = 1.0 - max(_S60, _S61);
    float w1_0 = abs(_S60 - _S61);
    float _S62 = min(_S60, _S61);
    bool _S63 = wrapPeriod_1 > 0;
    ivec2 v0_0;
    ivec2 v1_0;
    ivec2 v2_0;
    if(_S63)
    {
        uint wpX_1 = uint(wrapPeriod_1);
        uint wpY_0 = wpX_1 * 2U;
        int _S64 = ar_wrap_i_0(_S59.x, wpX_1);
        int _S65 = ar_wrap_i_0(_S59.y, wpY_0);
        ivec2 _S66 = ivec2(_S64, _S65);
        int _S67 = ar_wrap_i_0(v1_u_0.x, wpX_1);
        int _S68 = ar_wrap_i_0(v1_u_0.y, wpY_0);
        ivec2 _S69 = ivec2(_S67, _S68);
        int _S70 = ar_wrap_i_0(v2_u_0.x, wpX_1);
        int _S71 = ar_wrap_i_0(v2_u_0.y, wpY_0);
        ivec2 _S72 = ivec2(_S70, _S71);
        v0_0 = _S66;
        v1_0 = _S69;
        v2_0 = _S72;
    }
    else
    {
        v0_0 = _S59;
        v1_0 = v1_u_0;
        v2_0 = v2_u_0;
    }
    vec3 h0_0 = ar_hash3_0(v0_0, seed_1);
    vec3 h1_0 = ar_hash3_0(v1_0, seed_1);
    vec3 h2_0 = ar_hash3_0(v2_0, seed_1);
    vec2 f1_0 = f_0 - vec2(float(e1_0.x), float(e1_0.y));
    const vec2 _S73 = vec2(1.0, 1.0);
    vec2 f2_0 = f_0 - _S73;
    vec2 d0_0 = vec2(_S60 + 0.5 * _S61, _S61) / _S54;
    float _S74 = f1_0.y;
    vec2 d1_0 = vec2(f1_0.x + 0.5 * _S74, _S74) / _S54;
    float _S75 = f2_0.y;
    vec2 d2_0 = vec2(f2_0.x + 0.5 * _S75, _S75) / _S54;
    bool isDiscrete_0 = rotFlags_0 <= 2U;
    bool _S76 = rotFlags_0 == 2U;
    uint r0_0;
    if(_S76)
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
    if(_S76)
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
    if(_S76)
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
    bool _S77 = rotFlags_0 == 4U;
    if(_S77)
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
    float dpsi_du_0;
    float dpsi_dv_0;
    float phi0_0;
    float phi1_0;
    float psi0_0;
    float psi1_0;
    float psi2_0;
    if(useFlow_0)
    {
        float invUvRep_1 = 1.0 / uvRepeat_0;
        vec2 uvFlow_0 = uv_1 * invUvRep_1;
        float alphaC_0 = 0.0;
        bool _S78 = ar_sample_flow_alpha_exact_0(uvFlow_0, flowW_0, flowH_0, alphaC_0);
        if(_S78)
        {
            float epsU_0 = 0.5 / _S55;
            float epsV_0 = 0.5 / _S56;
            float _S79 = alphaC_0;
            float _S80 = alphaC_0;
            float _S81 = alphaC_0;
            float _S82 = alphaC_0;
            float tmpA_0 = 0.0;
            vec2 _S83 = vec2(epsU_0, 0.0);
            bool _S84 = ar_sample_flow_alpha_exact_0(uvFlow_0 + _S83, flowW_0, flowH_0, tmpA_0);
            if(_S84)
            {
                dpsi_du_0 = tmpA_0;
            }
            else
            {
                dpsi_du_0 = _S79;
            }
            bool _S85 = ar_sample_flow_alpha_exact_0(uvFlow_0 - _S83, flowW_0, flowH_0, tmpA_0);
            if(_S85)
            {
                dpsi_dv_0 = tmpA_0;
            }
            else
            {
                dpsi_dv_0 = _S80;
            }
            vec2 _S86 = vec2(0.0, epsV_0);
            bool _S87 = ar_sample_flow_alpha_exact_0(uvFlow_0 + _S86, flowW_0, flowH_0, tmpA_0);
            if(_S87)
            {
                phi0_0 = tmpA_0;
            }
            else
            {
                phi0_0 = _S81;
            }
            bool _S88 = ar_sample_flow_alpha_exact_0(uvFlow_0 - _S86, flowW_0, flowH_0, tmpA_0);
            if(_S88)
            {
                phi1_0 = tmpA_0;
            }
            else
            {
                phi1_0 = _S82;
            }
            float _S89 = ar_angle_diff_0(dpsi_du_0, dpsi_dv_0) / (2.0 * epsU_0 * uvRepeat_0) * flowStrength_0;
            float _S90 = ar_angle_diff_0(phi0_0, phi1_0) / (2.0 * epsV_0 * uvRepeat_0) * flowStrength_0;
            if((abs(flowStrength_0 - round(flowStrength_0))) > 9.9999997473787516e-06)
            {
                bool exactPeriodic_1;
                if(_S63)
                {
                    float _S91 = float(wrapPeriod_1);
                    exactPeriodic_1 = (abs(_S54 * uvRepeat_0 - 2.0 * _S91)) <= (0.0010000000474974513 * _S91);
                }
                else
                {
                    exactPeriodic_1 = false;
                }
                vec2 c0Flow_0 = ar_canonical_flow_center_0(_S59, _S54, invUvRep_1, wrapPeriod_1, exactPeriodic_1);
                vec2 c1Flow_0 = ar_canonical_flow_center_0(v1_u_0, _S54, invUvRep_1, wrapPeriod_1, exactPeriodic_1);
                vec2 c2Flow_0 = ar_canonical_flow_center_0(v2_u_0, _S54, invUvRep_1, wrapPeriod_1, exactPeriodic_1);
                vec2 maxTurnUV_0 = u_live_0.p5_0.zw;
                if(w0_0 >= 9.9999997473787516e-05)
                {
                    uvRepeat_0 = ar_lift_cell_flow_alpha_0(c0Flow_0, d0_0 * invUvRep_1, flowW_0, flowH_0, maxTurnUV_0, alphaC_0) * flowStrength_0;
                }
                else
                {
                    uvRepeat_0 = alphaC_0 * flowStrength_0;
                }
                if(w1_0 >= 9.9999997473787516e-05)
                {
                    dpsi_du_0 = ar_lift_cell_flow_alpha_0(c1Flow_0, d1_0 * invUvRep_1, flowW_0, flowH_0, maxTurnUV_0, alphaC_0) * flowStrength_0;
                }
                else
                {
                    dpsi_du_0 = alphaC_0 * flowStrength_0;
                }
                if(_S62 >= 9.9999997473787516e-05)
                {
                    dpsi_dv_0 = ar_lift_cell_flow_alpha_0(c2Flow_0, d2_0 * invUvRep_1, flowW_0, flowH_0, maxTurnUV_0, alphaC_0) * flowStrength_0;
                }
                else
                {
                    dpsi_dv_0 = alphaC_0 * flowStrength_0;
                }
                psi0_0 = uvRepeat_0;
                psi1_0 = dpsi_du_0;
                psi2_0 = dpsi_dv_0;
            }
            else
            {
                float psi_0 = alphaC_0 * flowStrength_0;
                psi0_0 = psi_0;
                psi1_0 = psi_0;
                psi2_0 = psi_0;
            }
            dpsi_du_0 = _S89;
            dpsi_dv_0 = _S90;
        }
        else
        {
            psi0_0 = 0.0;
            psi1_0 = 0.0;
            psi2_0 = 0.0;
            dpsi_du_0 = 0.0;
            dpsi_dv_0 = 0.0;
        }
    }
    else
    {
        psi0_0 = 0.0;
        psi1_0 = 0.0;
        psi2_0 = 0.0;
        dpsi_du_0 = 0.0;
        dpsi_dv_0 = 0.0;
    }
    const vec2 _S92 = vec2(1.0, 0.0);
    const vec2 _S93 = vec2(0.0, 1.0);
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
        vec2 _S94 = ar_rot_uv_0(uv_1, r1_0) + h1_0.xy;
        vec2 _S95 = ar_rot_uv_0(uv_1, r2_0) + h2_0.xy;
        uv0_0 = ar_rot_uv_0(uv_1, r0_0) + h0_0.xy;
        uv1_0 = _S94;
        uv2_0 = _S95;
        j0c0_0 = _S92;
        j0c1_0 = _S93;
        j1c0_0 = _S92;
        j1c1_0 = _S93;
        j2c0_0 = _S92;
        j2c1_0 = _S93;
    }
    else
    {
        float phi2_0;
        if(rotFlags_0 == 3U)
        {
            float _S96 = h1_0.z * 6.2831854820251465;
            float _S97 = h2_0.z * 6.2831854820251465;
            phi0_0 = h0_0.z * 6.2831854820251465;
            phi1_0 = _S96;
            phi2_0 = _S97;
        }
        else
        {
            if(_S77)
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
                    float _S98 = psi0_0 + uvRepeat_0;
                    if((h1_0.z) > 0.5)
                    {
                        uvRepeat_0 = 3.1415927410125732;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0;
                    }
                    float _S99 = psi1_0 + uvRepeat_0;
                    if((h2_0.z) > 0.5)
                    {
                        uvRepeat_0 = 3.1415927410125732;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0;
                    }
                    float _S100 = psi2_0 + uvRepeat_0;
                    phi0_0 = _S98;
                    phi1_0 = _S99;
                    phi2_0 = _S100;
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
        float _S101 = d0_0.x;
        float _S102 = d0_0.y;
        float _S103 = c0_0 * _S101 + s0a_0 * _S102;
        float _S104 = - s0a_0;
        float _S105 = _S104 * _S101 + c0_0 * _S102;
        float _S106 = d1_0.x;
        float _S107 = d1_0.y;
        float _S108 = c1_0 * _S106 + s1a_0 * _S107;
        float _S109 = - s1a_0;
        float _S110 = _S109 * _S106 + c1_0 * _S107;
        float _S111 = d2_0.x;
        float _S112 = d2_0.y;
        float _S113 = c2_0 * _S111 + s2a_0 * _S112;
        float _S114 = - s2a_0;
        float _S115 = _S114 * _S111 + c2_0 * _S112;
        vec2 _S116 = vec2(_S108, _S110) + h1_0.xy;
        vec2 _S117 = vec2(_S113, _S115) + h2_0.xy;
        vec2 dRot0_0 = vec2(_S105, - _S103);
        vec2 dRot1_0 = vec2(_S110, - _S108);
        vec2 dRot2_0 = vec2(_S115, - _S113);
        vec2 _S118 = vec2(c0_0, _S104) + dRot0_0 * dpsi_du_0;
        vec2 _S119 = vec2(s0a_0, c0_0) + dRot0_0 * dpsi_dv_0;
        vec2 _S120 = vec2(c1_0, _S109) + dRot1_0 * dpsi_du_0;
        vec2 _S121 = vec2(s1a_0, c1_0) + dRot1_0 * dpsi_dv_0;
        vec2 _S122 = vec2(c2_0, _S114) + dRot2_0 * dpsi_du_0;
        vec2 _S123 = vec2(s2a_0, c2_0) + dRot2_0 * dpsi_dv_0;
        uv0_0 = vec2(_S103, _S105) + h0_0.xy;
        uv1_0 = _S116;
        uv2_0 = _S117;
        j0c0_0 = _S118;
        j0c1_0 = _S119;
        j1c0_0 = _S120;
        j1c1_0 = _S121;
        j2c0_0 = _S122;
        j2c1_0 = _S123;
    }
    vec4 a0_0 = (textureLod(sampler2D(inTex0_0,arWrapSampler_0), (uv0_0), (0.0)));
    vec4 a1_0 = (textureLod(sampler2D(inTex0_0,arWrapSampler_0), (uv1_0), (0.0)));
    vec4 a2_0 = (textureLod(sampler2D(inTex0_0,arWrapSampler_0), (uv2_0), (0.0)));
    vec4 _S124 = ar_bilerp_tex_1(uv0_0, srcW_0, srcH_0);
    vec4 _S125 = ar_bilerp_tex_1(uv1_0, srcW_0, srcH_0);
    vec4 _S126 = ar_bilerp_tex_1(uv2_0, srcW_0, srcH_0);
    float _S127 = heightSharp_0 * 1.5;
    float _S128 = _S124.w;
    float s0_0 = w0_0 * max(1.0 + _S127 * (_S128 - 0.5), 0.15000000596046448);
    float _S129 = _S125.w;
    float s1_0 = w1_0 * max(1.0 + _S127 * (_S129 - 0.5), 0.15000000596046448);
    float _S130 = _S126.w;
    float s2_0 = _S62 * max(1.0 + _S127 * (_S130 - 0.5), 0.15000000596046448);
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
        vec2 nx0_0 = ar_rot_nxy_0((_S124.xy * 2.0 - 1.0) * nr_1, r0_0);
        vec2 nx1_0 = ar_rot_nxy_0((_S125.xy * 2.0 - 1.0) * nr_1, r1_0);
        vec2 nx2_0 = ar_rot_nxy_0((_S126.xy * 2.0 - 1.0) * nr_1, r2_0);
        vec3 _S131 = normalize(vec3(nx1_0, sqrt(max(1.0 - dot(nx1_0, nx1_0), 0.0099999997764825821))));
        vec3 _S132 = normalize(vec3(nx2_0, sqrt(max(1.0 - dot(nx2_0, nx2_0), 0.0099999997764825821))));
        N0_0 = normalize(vec3(nx0_0, sqrt(max(1.0 - dot(nx0_0, nx0_0), 0.0099999997764825821))));
        N1_0 = _S131;
        N2_0 = _S132;
    }
    else
    {
        vec3 _S133 = ar_covariant_normal_gl_0(_S125.xy, nr_1, j1c0_0, j1c1_0);
        vec3 _S134 = ar_covariant_normal_gl_0(_S126.xy, nr_1, j2c0_0, j2c1_0);
        N0_0 = ar_covariant_normal_gl_0(_S124.xy, nr_1, j0c0_0, j0c1_0);
        N1_0 = _S133;
        N2_0 = _S134;
    }
    vec3 Nout_0 = normalize(W0_0 * N0_0 + W1_0 * N1_0 + W2_0 * N2_0);
    vec2 nEnc_0;
    if(nr_1 < 0.99989998340606689)
    {
        nEnc_0 = clamp(Nout_0.xy / nr_1, vec2(-1.0, -1.0), _S73);
    }
    else
    {
        nEnc_0 = Nout_0.xy;
    }
    float aoOut_0 = clamp(W0_0 * _S124.z + W1_0 * _S125.z + W2_0 * _S126.z, 0.0, 1.0);
    float hOut_0 = clamp(W0_0 * _S128 + W1_0 * _S129 + W2_0 * _S130, 0.0, 1.0);
    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(albOut_0, rghOut_0));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nEnc_0.x, 0.5 + 0.5 * nEnc_0.y, aoOut_0, hOut_0));
    return;
}

