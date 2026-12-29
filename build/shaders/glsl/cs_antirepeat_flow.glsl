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
        int vy4_0 = ar_wrap_i_0(v_u_0.y, wp4_0);
        int _S3 = int(wp2_0);
        int vy2_0;
        if(vy4_0 >= _S3)
        {
            vy2_0 = vy4_0 - _S3;
        }
        else
        {
            vy2_0 = vy4_0;
        }
        int ix_0 = ar_wrap_i_0(2 * vx_0 + vy4_0, wp4_0);
        return vec2(float(ix_0) / float(wp4_0), float(vy2_0) / float(wp2_0));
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
    float _S4;
    if((s_0.x) <= 0.040449999272823334)
    {
        _S4 = lo_0.x;
    }
    else
    {
        _S4 = hi_0.x;
    }
    float _S5;
    if((s_0.y) <= 0.040449999272823334)
    {
        _S5 = lo_0.y;
    }
    else
    {
        _S5 = hi_0.y;
    }
    float _S6;
    if((s_0.z) <= 0.040449999272823334)
    {
        _S6 = lo_0.z;
    }
    else
    {
        _S6 = hi_0.z;
    }
    return vec3(_S4, _S5, _S6);
}

vec3 linear_to_srgb_0(vec3 c_in_0)
{
    vec3 c_0 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_0 * 12.920000076293945;
    float _S7;
    if((c_0.x) <= 0.0031308000907301903)
    {
        _S7 = lo_1.x;
    }
    else
    {
        _S7 = hi_1.x;
    }
    float _S8;
    if((c_0.y) <= 0.0031308000907301903)
    {
        _S8 = lo_1.y;
    }
    else
    {
        _S8 = hi_1.y;
    }
    float _S9;
    if((c_0.z) <= 0.0031308000907301903)
    {
        _S9 = lo_1.z;
    }
    else
    {
        _S9 = hi_1.z;
    }
    return vec3(_S7, _S8, _S9);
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

vec4 ar_bilerp_tex_0(vec2 _S10, uint _S11, uint _S12)
{
    vec2 p_1 = (_S10 - floor(_S10)) * vec2(float(_S11), float(_S12)) - 0.5;
    vec2 _S13 = floor(p_1);
    ivec2 _S14 = ivec2(_S13);
    vec2 fr_0 = p_1 - _S13;
    int wi_0 = int(_S11);
    int hi_2 = int(_S12);
    int _S15 = _S14.x;
    int x0_0;
    if(_S15 < 0)
    {
        x0_0 = wi_0 - 1;
    }
    else
    {
        if(_S15 >= wi_0)
        {
            x0_0 = 0;
        }
        else
        {
            x0_0 = _S15;
        }
    }
    int _S16 = _S14.y;
    int y0_0;
    if(_S16 < 0)
    {
        y0_0 = hi_2 - 1;
    }
    else
    {
        if(_S16 >= hi_2)
        {
            y0_0 = 0;
        }
        else
        {
            y0_0 = _S16;
        }
    }
    int _S17 = x0_0 + 1;
    int x1_0;
    if(_S17 >= wi_0)
    {
        x1_0 = 0;
    }
    else
    {
        x1_0 = _S17;
    }
    int _S18 = y0_0 + 1;
    int y1_0;
    if(_S18 >= hi_2)
    {
        y1_0 = 0;
    }
    else
    {
        y1_0 = _S18;
    }
    ivec3 _S19 = ivec3(x0_0, y0_0, 0);
    ivec3 _S20 = ivec3(x1_0, y0_0, 0);
    ivec3 _S21 = ivec3(x0_0, y1_0, 0);
    ivec3 _S22 = ivec3(x1_0, y1_0, 0);
    vec4 _S23 = vec4(fr_0.x);
    return mix(mix((texelFetch((flowTex_0), ((_S19)).xy, ((_S19)).z)), (texelFetch((flowTex_0), ((_S20)).xy, ((_S20)).z)), _S23), mix((texelFetch((flowTex_0), ((_S21)).xy, ((_S21)).z)), (texelFetch((flowTex_0), ((_S22)).xy, ((_S22)).z)), _S23), vec4(fr_0.y));
}

bool ar_sample_flow_alpha_exact_0(vec2 _S24, uint _S25, uint _S26, out float _S27, out float _S28)
{
    vec2 t_0 = ar_bilerp_tex_0(_S24, _S25, _S26).xy * 2.0 - 1.0;
    float _S29 = dot(t_0, t_0);
    _S28 = _S29;
    if(_S29 < 0.0010000000474974513)
    {
        _S27 = 0.0;
        return false;
    }
    _S27 = (atan((t_0.y),(t_0.x)));
    return true;
}

bool ar_sample_flow_alpha_fast_0(vec2 _S30, out float _S31, out float _S32)
{
    vec2 t_1 = (textureLod(sampler2D(flowTex_0,arWrapSampler_0), (_S30), (0.0))).xy * 2.0 - 1.0;
    float _S33 = dot(t_1, t_1);
    _S32 = _S33;
    if(_S33 < 0.0010000000474974513)
    {
        _S31 = 0.0;
        return false;
    }
    _S31 = (atan((t_1.y),(t_1.x)));
    return true;
}

float ar_lift_cell_flow_alpha_0(vec2 _S34, vec2 _S35, uint _S36, uint _S37, vec2 _S38, float _S39, float _S40)
{
    float aStart_0 = 0.0;
    float startLenSq_0 = 0.0;
    bool _S41 = ar_sample_flow_alpha_exact_0(_S34, _S36, _S37, aStart_0, startLenSq_0);
    float aPrev_0;
    float lenSqPrev_0;
    if(_S41)
    {
        aPrev_0 = aStart_0;
        lenSqPrev_0 = startLenSq_0;
    }
    else
    {
        aPrev_0 = _S39;
        lenSqPrev_0 = _S40;
    }
    float _S42 = _S38.x;
    bool hasHint_0;
    if(_S42 > 0.0)
    {
        hasHint_0 = true;
    }
    else
    {
        hasHint_0 = (_S38.y) > 0.0;
    }
    int K_0;
    if(hasHint_0)
    {
        K_0 = clamp(int(ceil((abs(_S35.x) * _S42 + abs(_S35.y) * _S38.y) * 0.63661974668502808)), 1, 1024);
    }
    else
    {
        K_0 = clamp(int(ceil(max(16.0, (abs(_S35.x) * float(_S36) + abs(_S35.y) * float(_S37)) * 2.0))), 16, 1024);
    }
    if(!hasHint_0)
    {
        hasHint_0 = true;
    }
    else
    {
        hasHint_0 = K_0 >= 1024;
    }
    float _S43 = 1.0 / float(K_0);
    bool hadGap_0 = false;
    float tPrev_0 = 0.0;
    int s_1 = 1;
    float acc_0 = aPrev_0;
    for(;;)
    {
        if(s_1 <= K_0)
        {
        }
        else
        {
            break;
        }
        float tCur_0;
        if(s_1 == K_0)
        {
            tCur_0 = 1.0;
        }
        else
        {
            tCur_0 = float(s_1) * _S43;
        }
        float aCur_0 = _S39;
        float lenSqCur_0 = _S40;
        bool validCur_0;
        if(s_1 < K_0)
        {
            bool _S44 = ar_sample_flow_alpha_fast_0(_S34 + _S35 * tCur_0, aCur_0, lenSqCur_0);
            validCur_0 = _S44;
        }
        else
        {
            validCur_0 = true;
        }
        float acc_1;
        if(validCur_0)
        {
            float dA_0 = ar_angle_diff_0(aCur_0, aPrev_0);
            bool _S45;
            if(hasHint_0)
            {
                if(hadGap_0)
                {
                    _S45 = true;
                }
                else
                {
                    _S45 = (abs(dA_0)) > 0.80000001192092896;
                }
                bool _S46;
                if(_S45)
                {
                    _S46 = true;
                }
                else
                {
                    _S46 = (min(lenSqCur_0, lenSqPrev_0)) < 0.15000000596046448;
                }
                _S45 = _S46;
            }
            else
            {
                _S45 = false;
            }
            if(_S45)
            {
                float _S47 = (tCur_0 - tPrev_0) * 0.125;
                float subPrev_0 = aPrev_0;
                int j_0 = 1;
                acc_1 = acc_0;
                for(;;)
                {
                    if(j_0 < 8)
                    {
                    }
                    else
                    {
                        break;
                    }
                    float aSub_0 = 0.0;
                    float lSub_0 = 0.0;
                    bool _S48 = ar_sample_flow_alpha_fast_0(_S34 + _S35 * (tPrev_0 + _S47 * float(j_0)), aSub_0, lSub_0);
                    if(_S48)
                    {
                        float acc_2 = acc_1 + ar_angle_diff_0(aSub_0, subPrev_0);
                        subPrev_0 = aSub_0;
                        acc_1 = acc_2;
                    }
                    j_0 = j_0 + 1;
                }
                acc_1 = acc_1 + ar_angle_diff_0(aCur_0, subPrev_0);
            }
            else
            {
                acc_1 = acc_0 + dA_0;
            }
            aPrev_0 = aCur_0;
            hadGap_0 = false;
            lenSqPrev_0 = lenSqCur_0;
            tPrev_0 = tCur_0;
        }
        else
        {
            hadGap_0 = true;
            acc_1 = acc_0;
        }
        s_1 = s_1 + 1;
        acc_0 = acc_1;
    }
    return _S39 + 6.2831854820251465 * round((acc_0 - _S39) * 0.15915493667125702);
}

vec4 ar_bilerp_tex_1(vec2 _S49, uint _S50, uint _S51)
{
    vec2 p_2 = (_S49 - floor(_S49)) * vec2(float(_S50), float(_S51)) - 0.5;
    vec2 _S52 = floor(p_2);
    ivec2 _S53 = ivec2(_S52);
    vec2 fr_1 = p_2 - _S52;
    int wi_1 = int(_S50);
    int hi_3 = int(_S51);
    int _S54 = _S53.x;
    int x0_1;
    if(_S54 < 0)
    {
        x0_1 = wi_1 - 1;
    }
    else
    {
        if(_S54 >= wi_1)
        {
            x0_1 = 0;
        }
        else
        {
            x0_1 = _S54;
        }
    }
    int _S55 = _S53.y;
    int y0_1;
    if(_S55 < 0)
    {
        y0_1 = hi_3 - 1;
    }
    else
    {
        if(_S55 >= hi_3)
        {
            y0_1 = 0;
        }
        else
        {
            y0_1 = _S55;
        }
    }
    int _S56 = x0_1 + 1;
    int x1_1;
    if(_S56 >= wi_1)
    {
        x1_1 = 0;
    }
    else
    {
        x1_1 = _S56;
    }
    int _S57 = y0_1 + 1;
    int y1_1;
    if(_S57 >= hi_3)
    {
        y1_1 = 0;
    }
    else
    {
        y1_1 = _S57;
    }
    ivec3 _S58 = ivec3(x0_1, y0_1, 0);
    ivec3 _S59 = ivec3(x1_1, y0_1, 0);
    ivec3 _S60 = ivec3(x0_1, y1_1, 0);
    ivec3 _S61 = ivec3(x1_1, y1_1, 0);
    vec4 _S62 = vec4(fr_1.x);
    return mix(mix((texelFetch((inTex1_0), ((_S58)).xy, ((_S58)).z)), (texelFetch((inTex1_0), ((_S59)).xy, ((_S59)).z)), _S62), mix((texelFetch((inTex1_0), ((_S60)).xy, ((_S60)).z)), (texelFetch((inTex1_0), ((_S61)).xy, ((_S61)).z)), _S62), vec4(fr_1.y));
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
    float _S63 = max(u_live_0.p1_0.x, 9.9999997473787516e-05);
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
    float _S64 = float(outW_0);
    float _S65 = float(outH_0);
    vec2 uv_1 = (vec2(gl_GlobalInvocationID.xy) + 0.5) / vec2(_S64, _S65) * uvRepeat_0 + tileOff_0;
    vec2 p_3 = uv_1 * _S63;
    float _S66 = p_3.y;
    vec2 skewed_0 = vec2(p_3.x - 0.5 * _S66, _S66);
    vec2 _S67 = floor(skewed_0);
    ivec2 _S68 = ivec2(_S67);
    vec2 f_0 = skewed_0 - _S67;
    float _S69 = f_0.x;
    float _S70 = f_0.y;
    ivec2 e1_0;
    if(_S69 > _S70)
    {
        e1_0 = ivec2(1, 0);
    }
    else
    {
        e1_0 = ivec2(0, 1);
    }
    ivec2 v1_u_0 = _S68 + e1_0;
    ivec2 v2_u_0 = _S68 + ivec2(1, 1);
    float w0_0 = 1.0 - max(_S69, _S70);
    float w1_0 = abs(_S69 - _S70);
    float _S71 = min(_S69, _S70);
    bool _S72 = wrapPeriod_1 > 0;
    ivec2 v0_0;
    ivec2 v1_0;
    ivec2 v2_0;
    if(_S72)
    {
        uint wpX_1 = uint(wrapPeriod_1);
        uint wpY_0 = wpX_1 * 2U;
        int _S73 = ar_wrap_i_0(_S68.x, wpX_1);
        int _S74 = ar_wrap_i_0(_S68.y, wpY_0);
        ivec2 _S75 = ivec2(_S73, _S74);
        int _S76 = ar_wrap_i_0(v1_u_0.x, wpX_1);
        int _S77 = ar_wrap_i_0(v1_u_0.y, wpY_0);
        ivec2 _S78 = ivec2(_S76, _S77);
        int _S79 = ar_wrap_i_0(v2_u_0.x, wpX_1);
        int _S80 = ar_wrap_i_0(v2_u_0.y, wpY_0);
        ivec2 _S81 = ivec2(_S79, _S80);
        v0_0 = _S75;
        v1_0 = _S78;
        v2_0 = _S81;
    }
    else
    {
        v0_0 = _S68;
        v1_0 = v1_u_0;
        v2_0 = v2_u_0;
    }
    vec3 h0_0 = ar_hash3_0(v0_0, seed_1);
    vec3 h1_0 = ar_hash3_0(v1_0, seed_1);
    vec3 h2_0 = ar_hash3_0(v2_0, seed_1);
    vec2 f1_0 = f_0 - vec2(float(e1_0.x), float(e1_0.y));
    const vec2 _S82 = vec2(1.0, 1.0);
    vec2 f2_0 = f_0 - _S82;
    vec2 d0_0 = vec2(_S69 + 0.5 * _S70, _S70) / _S63;
    float _S83 = f1_0.y;
    vec2 d1_0 = vec2(f1_0.x + 0.5 * _S83, _S83) / _S63;
    float _S84 = f2_0.y;
    vec2 d2_0 = vec2(f2_0.x + 0.5 * _S84, _S84) / _S63;
    bool isDiscrete_0 = rotFlags_0 <= 2U;
    bool _S85 = rotFlags_0 == 2U;
    uint r0_0;
    if(_S85)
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
    if(_S85)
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
    if(_S85)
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
    bool _S86 = rotFlags_0 == 4U;
    if(_S86)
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
        float alphaCLenSq_0 = 0.0;
        bool _S87 = ar_sample_flow_alpha_exact_0(uvFlow_0, flowW_0, flowH_0, alphaC_0, alphaCLenSq_0);
        if(_S87)
        {
            float epsU_0 = 0.5 / _S64;
            float epsV_0 = 0.5 / _S65;
            float _S88 = alphaC_0;
            float _S89 = alphaC_0;
            float _S90 = alphaC_0;
            float _S91 = alphaC_0;
            float tmpA_0 = 0.0;
            float tmpL_0 = 0.0;
            vec2 _S92 = vec2(epsU_0, 0.0);
            bool _S93 = ar_sample_flow_alpha_exact_0(uvFlow_0 + _S92, flowW_0, flowH_0, tmpA_0, tmpL_0);
            if(_S93)
            {
                dpsi_du_0 = tmpA_0;
            }
            else
            {
                dpsi_du_0 = _S88;
            }
            bool _S94 = ar_sample_flow_alpha_exact_0(uvFlow_0 - _S92, flowW_0, flowH_0, tmpA_0, tmpL_0);
            if(_S94)
            {
                dpsi_dv_0 = tmpA_0;
            }
            else
            {
                dpsi_dv_0 = _S89;
            }
            vec2 _S95 = vec2(0.0, epsV_0);
            bool _S96 = ar_sample_flow_alpha_exact_0(uvFlow_0 + _S95, flowW_0, flowH_0, tmpA_0, tmpL_0);
            if(_S96)
            {
                phi0_0 = tmpA_0;
            }
            else
            {
                phi0_0 = _S90;
            }
            bool _S97 = ar_sample_flow_alpha_exact_0(uvFlow_0 - _S95, flowW_0, flowH_0, tmpA_0, tmpL_0);
            if(_S97)
            {
                phi1_0 = tmpA_0;
            }
            else
            {
                phi1_0 = _S91;
            }
            float _S98 = ar_angle_diff_0(dpsi_du_0, dpsi_dv_0) / (2.0 * epsU_0 * uvRepeat_0) * flowStrength_0;
            float _S99 = ar_angle_diff_0(phi0_0, phi1_0) / (2.0 * epsV_0 * uvRepeat_0) * flowStrength_0;
            if((abs(flowStrength_0 - round(flowStrength_0))) > 9.9999997473787516e-06)
            {
                bool exactPeriodic_1;
                if(_S72)
                {
                    float _S100 = float(wrapPeriod_1);
                    exactPeriodic_1 = (abs(_S63 * uvRepeat_0 - 2.0 * _S100)) <= (0.0010000000474974513 * _S100);
                }
                else
                {
                    exactPeriodic_1 = false;
                }
                vec2 c0Flow_0 = ar_canonical_flow_center_0(_S68, _S63, invUvRep_1, wrapPeriod_1, exactPeriodic_1);
                vec2 c1Flow_0 = ar_canonical_flow_center_0(v1_u_0, _S63, invUvRep_1, wrapPeriod_1, exactPeriodic_1);
                vec2 c2Flow_0 = ar_canonical_flow_center_0(v2_u_0, _S63, invUvRep_1, wrapPeriod_1, exactPeriodic_1);
                vec2 maxTurnUV_0 = u_live_0.p5_0.zw;
                if(w0_0 >= 9.9999997473787516e-05)
                {
                    uvRepeat_0 = ar_lift_cell_flow_alpha_0(c0Flow_0, d0_0 * invUvRep_1, flowW_0, flowH_0, maxTurnUV_0, alphaC_0, alphaCLenSq_0) * flowStrength_0;
                }
                else
                {
                    uvRepeat_0 = alphaC_0 * flowStrength_0;
                }
                if(w1_0 >= 9.9999997473787516e-05)
                {
                    dpsi_du_0 = ar_lift_cell_flow_alpha_0(c1Flow_0, d1_0 * invUvRep_1, flowW_0, flowH_0, maxTurnUV_0, alphaC_0, alphaCLenSq_0) * flowStrength_0;
                }
                else
                {
                    dpsi_du_0 = alphaC_0 * flowStrength_0;
                }
                if(_S71 >= 9.9999997473787516e-05)
                {
                    dpsi_dv_0 = ar_lift_cell_flow_alpha_0(c2Flow_0, d2_0 * invUvRep_1, flowW_0, flowH_0, maxTurnUV_0, alphaC_0, alphaCLenSq_0) * flowStrength_0;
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
            dpsi_du_0 = _S98;
            dpsi_dv_0 = _S99;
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
    const vec2 _S101 = vec2(1.0, 0.0);
    const vec2 _S102 = vec2(0.0, 1.0);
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
        vec2 _S103 = ar_rot_uv_0(uv_1, r1_0) + h1_0.xy;
        vec2 _S104 = ar_rot_uv_0(uv_1, r2_0) + h2_0.xy;
        uv0_0 = ar_rot_uv_0(uv_1, r0_0) + h0_0.xy;
        uv1_0 = _S103;
        uv2_0 = _S104;
        j0c0_0 = _S101;
        j0c1_0 = _S102;
        j1c0_0 = _S101;
        j1c1_0 = _S102;
        j2c0_0 = _S101;
        j2c1_0 = _S102;
    }
    else
    {
        float phi2_0;
        if(rotFlags_0 == 3U)
        {
            float _S105 = h1_0.z * 6.2831854820251465;
            float _S106 = h2_0.z * 6.2831854820251465;
            phi0_0 = h0_0.z * 6.2831854820251465;
            phi1_0 = _S105;
            phi2_0 = _S106;
        }
        else
        {
            if(_S86)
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
                    float _S107 = psi0_0 + uvRepeat_0;
                    if((h1_0.z) > 0.5)
                    {
                        uvRepeat_0 = 3.1415927410125732;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0;
                    }
                    float _S108 = psi1_0 + uvRepeat_0;
                    if((h2_0.z) > 0.5)
                    {
                        uvRepeat_0 = 3.1415927410125732;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0;
                    }
                    float _S109 = psi2_0 + uvRepeat_0;
                    phi0_0 = _S107;
                    phi1_0 = _S108;
                    phi2_0 = _S109;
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
        float _S110 = d0_0.x;
        float _S111 = d0_0.y;
        float _S112 = c0_0 * _S110 + s0a_0 * _S111;
        float _S113 = - s0a_0;
        float _S114 = _S113 * _S110 + c0_0 * _S111;
        float _S115 = d1_0.x;
        float _S116 = d1_0.y;
        float _S117 = c1_0 * _S115 + s1a_0 * _S116;
        float _S118 = - s1a_0;
        float _S119 = _S118 * _S115 + c1_0 * _S116;
        float _S120 = d2_0.x;
        float _S121 = d2_0.y;
        float _S122 = c2_0 * _S120 + s2a_0 * _S121;
        float _S123 = - s2a_0;
        float _S124 = _S123 * _S120 + c2_0 * _S121;
        vec2 _S125 = vec2(_S117, _S119) + h1_0.xy;
        vec2 _S126 = vec2(_S122, _S124) + h2_0.xy;
        vec2 dRot0_0 = vec2(_S114, - _S112);
        vec2 dRot1_0 = vec2(_S119, - _S117);
        vec2 dRot2_0 = vec2(_S124, - _S122);
        vec2 _S127 = vec2(c0_0, _S113) + dRot0_0 * dpsi_du_0;
        vec2 _S128 = vec2(s0a_0, c0_0) + dRot0_0 * dpsi_dv_0;
        vec2 _S129 = vec2(c1_0, _S118) + dRot1_0 * dpsi_du_0;
        vec2 _S130 = vec2(s1a_0, c1_0) + dRot1_0 * dpsi_dv_0;
        vec2 _S131 = vec2(c2_0, _S123) + dRot2_0 * dpsi_du_0;
        vec2 _S132 = vec2(s2a_0, c2_0) + dRot2_0 * dpsi_dv_0;
        uv0_0 = vec2(_S112, _S114) + h0_0.xy;
        uv1_0 = _S125;
        uv2_0 = _S126;
        j0c0_0 = _S127;
        j0c1_0 = _S128;
        j1c0_0 = _S129;
        j1c1_0 = _S130;
        j2c0_0 = _S131;
        j2c1_0 = _S132;
    }
    vec4 a0_0 = (textureLod(sampler2D(inTex0_0,arWrapSampler_0), (uv0_0), (0.0)));
    vec4 a1_0 = (textureLod(sampler2D(inTex0_0,arWrapSampler_0), (uv1_0), (0.0)));
    vec4 a2_0 = (textureLod(sampler2D(inTex0_0,arWrapSampler_0), (uv2_0), (0.0)));
    vec4 _S133 = ar_bilerp_tex_1(uv0_0, srcW_0, srcH_0);
    vec4 _S134 = ar_bilerp_tex_1(uv1_0, srcW_0, srcH_0);
    vec4 _S135 = ar_bilerp_tex_1(uv2_0, srcW_0, srcH_0);
    float _S136 = heightSharp_0 * 1.5;
    float _S137 = _S133.w;
    float s0_0 = w0_0 * max(1.0 + _S136 * (_S137 - 0.5), 0.15000000596046448);
    float _S138 = _S134.w;
    float s1_0 = w1_0 * max(1.0 + _S136 * (_S138 - 0.5), 0.15000000596046448);
    float _S139 = _S135.w;
    float s2_0 = _S71 * max(1.0 + _S136 * (_S139 - 0.5), 0.15000000596046448);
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
        vec2 nx0_0 = ar_rot_nxy_0((_S133.xy * 2.0 - 1.0) * nr_1, r0_0);
        vec2 nx1_0 = ar_rot_nxy_0((_S134.xy * 2.0 - 1.0) * nr_1, r1_0);
        vec2 nx2_0 = ar_rot_nxy_0((_S135.xy * 2.0 - 1.0) * nr_1, r2_0);
        vec3 _S140 = normalize(vec3(nx1_0, sqrt(max(1.0 - dot(nx1_0, nx1_0), 0.0099999997764825821))));
        vec3 _S141 = normalize(vec3(nx2_0, sqrt(max(1.0 - dot(nx2_0, nx2_0), 0.0099999997764825821))));
        N0_0 = normalize(vec3(nx0_0, sqrt(max(1.0 - dot(nx0_0, nx0_0), 0.0099999997764825821))));
        N1_0 = _S140;
        N2_0 = _S141;
    }
    else
    {
        vec3 _S142 = ar_covariant_normal_gl_0(_S134.xy, nr_1, j1c0_0, j1c1_0);
        vec3 _S143 = ar_covariant_normal_gl_0(_S135.xy, nr_1, j2c0_0, j2c1_0);
        N0_0 = ar_covariant_normal_gl_0(_S133.xy, nr_1, j0c0_0, j0c1_0);
        N1_0 = _S142;
        N2_0 = _S143;
    }
    vec3 Nout_0 = normalize(W0_0 * N0_0 + W1_0 * N1_0 + W2_0 * N2_0);
    vec2 nEnc_0;
    if(nr_1 < 0.99989998340606689)
    {
        nEnc_0 = clamp(Nout_0.xy / nr_1, vec2(-1.0, -1.0), _S82);
    }
    else
    {
        nEnc_0 = Nout_0.xy;
    }
    float aoOut_0 = clamp(W0_0 * _S133.z + W1_0 * _S134.z + W2_0 * _S135.z, 0.0, 1.0);
    float hOut_0 = clamp(W0_0 * _S137 + W1_0 * _S138 + W2_0 * _S139, 0.0, 1.0);
    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(albOut_0, rghOut_0));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nEnc_0.x, 0.5 + 0.5 * nEnc_0.y, aoOut_0, hOut_0));
    return;
}

