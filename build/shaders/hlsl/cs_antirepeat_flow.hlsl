#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct S6kLivingUniform_0
{
    float4 p0_0;
    float4 p1_0;
    float4 p2_0;
    float4 p3_0;
    float4 p4_0;
    float4 p5_0;
    float4 p6_0;
    float4 p7_0;
};

cbuffer u_live_0 : register(b0)
{
    S6kLivingUniform_0 u_live_0;
}
Texture2D<float4 > flowTex_0 : register(t2);

SamplerState arWrapSampler_0 : register(s0);

Texture2D<float4 > inTex0_0 : register(t0);

Texture2D<float4 > inTex1_0 : register(t1);

RWTexture2D<float4 > outTex0_0 : register(u0);

RWTexture2D<float4 > outTex1_0 : register(u1);

int ar_wrap_i_0(int v_0, uint p_0)
{
    int pi_0 = int(p_0);
    int r_0 = v_0 % pi_0;
    int _S1;
    if(r_0 < int(0))
    {
        _S1 = r_0 + pi_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

float3 ar_hash3_0(int2 cell_0, uint seed_0)
{
    uint hx_0 = (uint(cell_0.x * 374761393L) ^ uint(cell_0.y * 668265263L)) ^ (seed_0 * 2246822519U);
    uint hx_1 = (hx_0 ^ (hx_0 >> 13U)) * 1274126177U;
    uint hy_0 = (hx_1 ^ (hx_1 >> 16U)) * 2246822519U;
    return float3(float(hx_1 & 65535U) / 6.5536e+04f, float(hy_0 & 65535U) / 6.5536e+04f, float(((hy_0 ^ (hy_0 >> 15U)) * 3266489917U) & 65535U) / 6.5536e+04f);
}

float4 ar_bilerp_tex_0(Texture2D<float4 > tex_0, float2 uv_0, uint w_0, uint h_0)
{
    float2 p_1 = (uv_0 - floor(uv_0)) * float2(float(w_0), float(h_0)) - 0.5f;
    float2 _S2 = floor(p_1);
    int2 _S3 = int2(_S2);
    float2 fr_0 = p_1 - _S2;
    int wi_0 = int(w_0);
    int hi_0 = int(h_0);
    int _S4 = _S3.x;
    int x0_0;
    if(_S4 < int(0))
    {
        x0_0 = wi_0 - 1L;
    }
    else
    {
        if(_S4 >= wi_0)
        {
            x0_0 = int(0);
        }
        else
        {
            x0_0 = _S4;
        }
    }
    int _S5 = _S3.y;
    int y0_0;
    if(_S5 < int(0))
    {
        y0_0 = hi_0 - 1L;
    }
    else
    {
        if(_S5 >= hi_0)
        {
            y0_0 = int(0);
        }
        else
        {
            y0_0 = _S5;
        }
    }
    int _S6 = x0_0 + 1L;
    int x1_0;
    if(_S6 >= wi_0)
    {
        x1_0 = int(0);
    }
    else
    {
        x1_0 = _S6;
    }
    int _S7 = y0_0 + 1L;
    int y1_0;
    if(_S7 >= hi_0)
    {
        y1_0 = int(0);
    }
    else
    {
        y1_0 = _S7;
    }
    float4 _S8 = (float4)fr_0.x;
    return lerp(lerp(tex_0.Load(int3(x0_0, y0_0, int(0))), tex_0.Load(int3(x1_0, y0_0, int(0))), _S8), lerp(tex_0.Load(int3(x0_0, y1_0, int(0))), tex_0.Load(int3(x1_0, y1_0, int(0))), _S8), (float4)fr_0.y);
}

bool ar_sample_flow_alpha_exact_0(Texture2D<float4 > fTex_0, float2 uvFlow_0, uint fw_0, uint fh_0, out float alpha_0, out float lenSq_0)
{
    float2 t_0 = ar_bilerp_tex_0(fTex_0, uvFlow_0, fw_0, fh_0).xy * 2.0f - 1.0f;
    float _S9 = dot(t_0, t_0);
    lenSq_0 = _S9;
    if(_S9 < 0.0010000000474974513f)
    {
        alpha_0 = 0.0f;
        return false;
    }
    alpha_0 = atan2(t_0.y, t_0.x);
    return true;
}

float ar_angle_diff_0(float a_0, float b_0)
{
    float d_0 = a_0 - b_0;
    return d_0 - 6.2831854820251465f * round(d_0 * 0.15915493667125702f);
}

float2 ar_hex_center_uv_0(int2 vUnwrapped_0, float hexScale_0)
{
    float _S10 = float(vUnwrapped_0.y);
    return float2(float(vUnwrapped_0.x) + 0.5f * _S10, _S10) / hexScale_0;
}

float2 ar_canonical_flow_center_0(int2 v_u_0, float hexScale_1, float invUvRep_0, int wrapPeriod_0, bool exactPeriodic_0)
{
    if(exactPeriodic_0)
    {
        uint wpX_0 = uint(wrapPeriod_0);
        uint wp2_0 = wpX_0 * 2U;
        uint wp4_0 = wpX_0 * 4U;
        int vx_0 = ar_wrap_i_0(v_u_0.x, wp2_0);
        int vy4_0 = ar_wrap_i_0(v_u_0.y, wp4_0);
        int _S11 = int(wp2_0);
        int vy2_0;
        if(vy4_0 >= _S11)
        {
            vy2_0 = vy4_0 - _S11;
        }
        else
        {
            vy2_0 = vy4_0;
        }
        int ix_0 = ar_wrap_i_0(2L * vx_0 + vy4_0, wp4_0);
        return float2(float(ix_0) / float(wp4_0), float(vy2_0) / float(wp2_0));
    }
    return ar_hex_center_uv_0(v_u_0, hexScale_1) * invUvRep_0;
}

bool ar_sample_flow_alpha_fast_0(Texture2D<float4 > fTex_1, float2 uvFlow_1, out float alpha_1, out float lenSq_1)
{
    float2 t_1 = fTex_1.SampleLevel(arWrapSampler_0, uvFlow_1, 0.0f).xy * 2.0f - 1.0f;
    float _S12 = dot(t_1, t_1);
    lenSq_1 = _S12;
    if(_S12 < 0.0010000000474974513f)
    {
        alpha_1 = 0.0f;
        return false;
    }
    alpha_1 = atan2(t_1.y, t_1.x);
    return true;
}

float ar_lift_cell_flow_alpha_0(Texture2D<float4 > fTex_2, float2 cFlow_0, float2 dFlow_0, uint fw_1, uint fh_1, float2 maxTurnUV_0, float aEnd_0, float endLenSq_0)
{
    float aStart_0 = 0.0f;
    float startLenSq_0 = 0.0f;
    bool _S13 = ar_sample_flow_alpha_exact_0(fTex_2, cFlow_0, fw_1, fh_1, aStart_0, startLenSq_0);
    float aPrev_0;
    float lenSqPrev_0;
    if(_S13)
    {
        aPrev_0 = aStart_0;
        lenSqPrev_0 = startLenSq_0;
    }
    else
    {
        aPrev_0 = aEnd_0;
        lenSqPrev_0 = endLenSq_0;
    }
    float _S14 = maxTurnUV_0.x;
    bool hasHint_0;
    if(_S14 > 0.0f)
    {
        hasHint_0 = true;
    }
    else
    {
        hasHint_0 = (maxTurnUV_0.y) > 0.0f;
    }
    int K_0;
    if(hasHint_0)
    {
        K_0 = clamp(int(ceil((abs(dFlow_0.x) * _S14 + abs(dFlow_0.y) * maxTurnUV_0.y) * 0.63661974668502808f)), 1L, 1024L);
    }
    else
    {
        K_0 = clamp(int(ceil(max(16.0f, (abs(dFlow_0.x) * float(fw_1) + abs(dFlow_0.y) * float(fh_1)) * 2.0f))), 16L, 1024L);
    }
    if(!hasHint_0)
    {
        hasHint_0 = true;
    }
    else
    {
        hasHint_0 = K_0 >= 1024L;
    }
    float _S15 = 1.0f / float(K_0);
    bool hadGap_0 = false;
    float tPrev_0 = 0.0f;
    int s_0 = 1L;
    float acc_0 = aPrev_0;
    for(;;)
    {
        if(s_0 <= K_0)
        {
        }
        else
        {
            break;
        }
        float tCur_0;
        if(s_0 == K_0)
        {
            tCur_0 = 1.0f;
        }
        else
        {
            tCur_0 = float(s_0) * _S15;
        }
        float aCur_0 = aEnd_0;
        float lenSqCur_0 = endLenSq_0;
        bool validCur_0;
        if(s_0 < K_0)
        {
            bool _S16 = ar_sample_flow_alpha_fast_0(fTex_2, cFlow_0 + dFlow_0 * tCur_0, aCur_0, lenSqCur_0);
            validCur_0 = _S16;
        }
        else
        {
            validCur_0 = true;
        }
        float acc_1;
        if(validCur_0)
        {
            float dA_0 = ar_angle_diff_0(aCur_0, aPrev_0);
            bool _S17;
            if(hasHint_0)
            {
                if(hadGap_0)
                {
                    _S17 = true;
                }
                else
                {
                    _S17 = (abs(dA_0)) > 0.80000001192092896f;
                }
                bool _S18;
                if(_S17)
                {
                    _S18 = true;
                }
                else
                {
                    _S18 = (min(lenSqCur_0, lenSqPrev_0)) < 0.15000000596046448f;
                }
                _S17 = _S18;
            }
            else
            {
                _S17 = false;
            }
            if(_S17)
            {
                float _S19 = (tCur_0 - tPrev_0) * 0.125f;
                float subPrev_0 = aPrev_0;
                int j_0 = 1L;
                acc_1 = acc_0;
                for(;;)
                {
                    if(j_0 < 8L)
                    {
                    }
                    else
                    {
                        break;
                    }
                    float aSub_0 = 0.0f;
                    float lSub_0 = 0.0f;
                    bool _S20 = ar_sample_flow_alpha_fast_0(fTex_2, cFlow_0 + dFlow_0 * (tPrev_0 + _S19 * float(j_0)), aSub_0, lSub_0);
                    if(_S20)
                    {
                        float acc_2 = acc_1 + ar_angle_diff_0(aSub_0, subPrev_0);
                        subPrev_0 = aSub_0;
                        acc_1 = acc_2;
                    }
                    j_0 = j_0 + 1L;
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
        s_0 = s_0 + 1L;
        acc_0 = acc_1;
    }
    return aEnd_0 + 6.2831854820251465f * round((acc_0 - aEnd_0) * 0.15915493667125702f);
}

float2 ar_rot_uv_0(float2 uv_1, uint rotMode_0)
{
    if(rotMode_0 == 1U)
    {
        return float2(1.0f - uv_1.x, 1.0f - uv_1.y);
    }
    if(rotMode_0 == 2U)
    {
        return float2(uv_1.y, 1.0f - uv_1.x);
    }
    if(rotMode_0 == 3U)
    {
        return float2(1.0f - uv_1.y, uv_1.x);
    }
    return uv_1;
}

float3 srgb_to_linear_0(float3 s_in_0)
{
    float3 s_1 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = pow(max((s_1 + 0.054999999701976776f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    float3 lo_0 = s_1 / 12.920000076293945f;
    float _S21;
    if((s_1.x) <= 0.040449999272823334f)
    {
        _S21 = lo_0.x;
    }
    else
    {
        _S21 = hi_1.x;
    }
    float _S22;
    if((s_1.y) <= 0.040449999272823334f)
    {
        _S22 = lo_0.y;
    }
    else
    {
        _S22 = hi_1.y;
    }
    float _S23;
    if((s_1.z) <= 0.040449999272823334f)
    {
        _S23 = lo_0.z;
    }
    else
    {
        _S23 = hi_1.z;
    }
    return float3(_S21, _S22, _S23);
}

float3 linear_to_srgb_0(float3 c_in_0)
{
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_2 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;
    float _S24;
    if((c_0.x) <= 0.0031308000907301903f)
    {
        _S24 = lo_1.x;
    }
    else
    {
        _S24 = hi_2.x;
    }
    float _S25;
    if((c_0.y) <= 0.0031308000907301903f)
    {
        _S25 = lo_1.y;
    }
    else
    {
        _S25 = hi_2.y;
    }
    float _S26;
    if((c_0.z) <= 0.0031308000907301903f)
    {
        _S26 = lo_1.z;
    }
    else
    {
        _S26 = hi_2.z;
    }
    return float3(_S24, _S25, _S26);
}

float2 ar_rot_nxy_0(float2 nxy_0, uint rotMode_1)
{
    if(rotMode_1 == 1U)
    {
        return float2(- nxy_0.x, - nxy_0.y);
    }
    if(rotMode_1 == 2U)
    {
        return float2(nxy_0.y, - nxy_0.x);
    }
    if(rotMode_1 == 3U)
    {
        return float2(- nxy_0.y, nxy_0.x);
    }
    return nxy_0;
}

float3 ar_covariant_normal_gl_0(float2 rawNxy_0, float nr_0, float2 col0_0, float2 col1_0)
{
    float2 nxy_1 = (rawNxy_0 * 2.0f - 1.0f) * nr_0;
    float2 g_gl_0 = nxy_1 / max(sqrt(max(1.0f - dot(nxy_1, nxy_1), 0.0099999997764825821f)), 0.15000000596046448f);
    float2 g_vdown_0 = float2(g_gl_0.x, - g_gl_0.y);
    return normalize(float3(dot(col0_0, g_vdown_0), - dot(col1_0, g_vdown_0), 1.0f));
}

[numthreads(8, 8, 1)]
void cs_antirepeat_flow(uint3 gid_0 : SV_DispatchThreadID)
{
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0f));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0f));
    bool useFlow_0;
    if((gid_0.x) >= outW_0)
    {
        useFlow_0 = true;
    }
    else
    {
        useFlow_0 = (gid_0.y) >= outH_0;
    }
    if(useFlow_0)
    {
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0f));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0f));
    float _S27 = max(u_live_0.p1_0.x, 9.9999997473787516e-05f);
    uint seed_1 = asuint(u_live_0.p1_0.y);
    float2 tileOff_0 = u_live_0.p1_0.zw;
    float3 meanAlb_0 = u_live_0.p2_0.xyz;
    float contrastAmt_0 = clamp(u_live_0.p2_0.w, 0.0f, 1.0f);
    float meanRgh_0 = clamp(u_live_0.p3_0.x, 0.045000001788139343f, 0.98000001907348633f);
    uint rotFlags_0 = uint(max(u_live_0.p3_0.y, 0.0f));
    int wrapPeriod_1 = int(round(max(u_live_0.p3_0.z, 0.0f)));
    float heightSharp_0 = clamp(u_live_0.p3_0.w, 0.0f, 1.0f);
    float uvRepeat_0;
    if((u_live_0.p4_0.x) >= 9.9990000308025628e-05f)
    {
        uvRepeat_0 = u_live_0.p4_0.x;
    }
    else
    {
        uvRepeat_0 = 1.0f;
    }
    float nr_1;
    if((u_live_0.p4_0.y) > 0.0f)
    {
        nr_1 = clamp(u_live_0.p4_0.y, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_1 = 1.0f;
    }
    float flowStrength_0 = u_live_0.p4_0.z;
    bool linearAlb_0 = (u_live_0.p4_0.w) >= 0.5f;
    uint flowW_0 = uint(max(u_live_0.p5_0.x, 1.0f));
    uint flowH_0 = uint(max(u_live_0.p5_0.y, 1.0f));
    float _S28 = float(outW_0);
    float _S29 = float(outH_0);
    float2 uv_2 = (float2(gid_0.xy) + 0.5f) / float2(_S28, _S29) * uvRepeat_0 + tileOff_0;
    float2 p_2 = uv_2 * _S27;
    float _S30 = p_2.y;
    float2 skewed_0 = float2(p_2.x - 0.5f * _S30, _S30);
    float2 _S31 = floor(skewed_0);
    int2 _S32 = int2(_S31);
    float2 f_0 = skewed_0 - _S31;
    float _S33 = f_0.x;
    float _S34 = f_0.y;
    int2 e1_0;
    if(_S33 > _S34)
    {
        e1_0 = int2(1L, int(0));
    }
    else
    {
        e1_0 = int2(int(0), 1L);
    }
    int2 v1_u_0 = _S32 + e1_0;
    int2 v2_u_0 = _S32 + int2(1L, 1L);
    float w0_0 = 1.0f - max(_S33, _S34);
    float w1_0 = abs(_S33 - _S34);
    float _S35 = min(_S33, _S34);
    bool _S36 = wrapPeriod_1 > int(0);
    int2 v0_0;
    int2 v1_0;
    int2 v2_0;
    if(_S36)
    {
        uint wpX_1 = uint(wrapPeriod_1);
        uint wpY_0 = wpX_1 * 2U;
        int _S37 = ar_wrap_i_0(_S32.x, wpX_1);
        int _S38 = ar_wrap_i_0(_S32.y, wpY_0);
        int2 _S39 = int2(_S37, _S38);
        int _S40 = ar_wrap_i_0(v1_u_0.x, wpX_1);
        int _S41 = ar_wrap_i_0(v1_u_0.y, wpY_0);
        int2 _S42 = int2(_S40, _S41);
        int _S43 = ar_wrap_i_0(v2_u_0.x, wpX_1);
        int _S44 = ar_wrap_i_0(v2_u_0.y, wpY_0);
        int2 _S45 = int2(_S43, _S44);
        v0_0 = _S39;
        v1_0 = _S42;
        v2_0 = _S45;
    }
    else
    {
        v0_0 = _S32;
        v1_0 = v1_u_0;
        v2_0 = v2_u_0;
    }
    float3 h0_0 = ar_hash3_0(v0_0, seed_1);
    float3 h1_0 = ar_hash3_0(v1_0, seed_1);
    float3 h2_0 = ar_hash3_0(v2_0, seed_1);
    float2 f1_0 = f_0 - float2(float(e1_0.x), float(e1_0.y));
    float2 _S46 = float2(1.0f, 1.0f);
    float2 f2_0 = f_0 - _S46;
    float2 d0_0 = float2(_S33 + 0.5f * _S34, _S34) / _S27;
    float _S47 = f1_0.y;
    float2 d1_0 = float2(f1_0.x + 0.5f * _S47, _S47) / _S27;
    float _S48 = f2_0.y;
    float2 d2_0 = float2(f2_0.x + 0.5f * _S48, _S48) / _S27;
    bool isDiscrete_0 = rotFlags_0 <= 2U;
    bool _S49 = rotFlags_0 == 2U;
    uint r0_0;
    if(_S49)
    {
        r0_0 = uint(h0_0.z * 4.0f) & 3U;
    }
    else
    {
        if(rotFlags_0 == 1U)
        {
            if((h0_0.z) > 0.5f)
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
    if(_S49)
    {
        r1_0 = uint(h1_0.z * 4.0f) & 3U;
    }
    else
    {
        if(rotFlags_0 == 1U)
        {
            if((h1_0.z) > 0.5f)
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
    if(_S49)
    {
        r2_0 = uint(h2_0.z * 4.0f) & 3U;
    }
    else
    {
        if(rotFlags_0 == 1U)
        {
            if((h2_0.z) > 0.5f)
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
    bool _S50 = rotFlags_0 == 4U;
    if(_S50)
    {
        useFlow_0 = true;
    }
    else
    {
        useFlow_0 = rotFlags_0 == 5U;
    }
    if(useFlow_0)
    {
        useFlow_0 = (abs(flowStrength_0)) > 9.99999997475242708e-07f;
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
        float invUvRep_1 = 1.0f / uvRepeat_0;
        float2 uvFlow_2 = uv_2 * invUvRep_1;
        float alphaC_0 = 0.0f;
        float alphaCLenSq_0 = 0.0f;
        bool _S51 = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2, flowW_0, flowH_0, alphaC_0, alphaCLenSq_0);
        if(_S51)
        {
            float epsU_0 = 0.5f / _S28;
            float epsV_0 = 0.5f / _S29;
            float _S52 = alphaC_0;
            float _S53 = alphaC_0;
            float _S54 = alphaC_0;
            float _S55 = alphaC_0;
            float tmpA_0 = 0.0f;
            float tmpL_0 = 0.0f;
            float2 _S56 = float2(epsU_0, 0.0f);
            bool _S57 = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2 + _S56, flowW_0, flowH_0, tmpA_0, tmpL_0);
            if(_S57)
            {
                dpsi_du_0 = tmpA_0;
            }
            else
            {
                dpsi_du_0 = _S52;
            }
            bool _S58 = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2 - _S56, flowW_0, flowH_0, tmpA_0, tmpL_0);
            if(_S58)
            {
                dpsi_dv_0 = tmpA_0;
            }
            else
            {
                dpsi_dv_0 = _S53;
            }
            float2 _S59 = float2(0.0f, epsV_0);
            bool _S60 = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2 + _S59, flowW_0, flowH_0, tmpA_0, tmpL_0);
            if(_S60)
            {
                phi0_0 = tmpA_0;
            }
            else
            {
                phi0_0 = _S54;
            }
            bool _S61 = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2 - _S59, flowW_0, flowH_0, tmpA_0, tmpL_0);
            if(_S61)
            {
                phi1_0 = tmpA_0;
            }
            else
            {
                phi1_0 = _S55;
            }
            float _S62 = ar_angle_diff_0(dpsi_du_0, dpsi_dv_0) / (2.0f * epsU_0 * uvRepeat_0) * flowStrength_0;
            float _S63 = ar_angle_diff_0(phi0_0, phi1_0) / (2.0f * epsV_0 * uvRepeat_0) * flowStrength_0;
            if((abs(flowStrength_0 - round(flowStrength_0))) > 9.9999997473787516e-06f)
            {
                bool exactPeriodic_1;
                if(_S36)
                {
                    float _S64 = float(wrapPeriod_1);
                    exactPeriodic_1 = (abs(_S27 * uvRepeat_0 - 2.0f * _S64)) <= (0.0010000000474974513f * _S64);
                }
                else
                {
                    exactPeriodic_1 = false;
                }
                float2 c0Flow_0 = ar_canonical_flow_center_0(_S32, _S27, invUvRep_1, wrapPeriod_1, exactPeriodic_1);
                float2 c1Flow_0 = ar_canonical_flow_center_0(v1_u_0, _S27, invUvRep_1, wrapPeriod_1, exactPeriodic_1);
                float2 c2Flow_0 = ar_canonical_flow_center_0(v2_u_0, _S27, invUvRep_1, wrapPeriod_1, exactPeriodic_1);
                float2 maxTurnUV_1 = u_live_0.p5_0.zw;
                if(w0_0 >= 9.9999997473787516e-05f)
                {
                    uvRepeat_0 = ar_lift_cell_flow_alpha_0(flowTex_0, c0Flow_0, d0_0 * invUvRep_1, flowW_0, flowH_0, maxTurnUV_1, alphaC_0, alphaCLenSq_0) * flowStrength_0;
                }
                else
                {
                    uvRepeat_0 = alphaC_0 * flowStrength_0;
                }
                if(w1_0 >= 9.9999997473787516e-05f)
                {
                    dpsi_du_0 = ar_lift_cell_flow_alpha_0(flowTex_0, c1Flow_0, d1_0 * invUvRep_1, flowW_0, flowH_0, maxTurnUV_1, alphaC_0, alphaCLenSq_0) * flowStrength_0;
                }
                else
                {
                    dpsi_du_0 = alphaC_0 * flowStrength_0;
                }
                if(_S35 >= 9.9999997473787516e-05f)
                {
                    dpsi_dv_0 = ar_lift_cell_flow_alpha_0(flowTex_0, c2Flow_0, d2_0 * invUvRep_1, flowW_0, flowH_0, maxTurnUV_1, alphaC_0, alphaCLenSq_0) * flowStrength_0;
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
            dpsi_du_0 = _S62;
            dpsi_dv_0 = _S63;
        }
        else
        {
            psi0_0 = 0.0f;
            psi1_0 = 0.0f;
            psi2_0 = 0.0f;
            dpsi_du_0 = 0.0f;
            dpsi_dv_0 = 0.0f;
        }
    }
    else
    {
        psi0_0 = 0.0f;
        psi1_0 = 0.0f;
        psi2_0 = 0.0f;
        dpsi_du_0 = 0.0f;
        dpsi_dv_0 = 0.0f;
    }
    float2 _S65 = float2(1.0f, 0.0f);
    float2 _S66 = float2(0.0f, 1.0f);
    float2 uv0_0;
    float2 uv1_0;
    float2 uv2_0;
    float2 j0c0_0;
    float2 j0c1_0;
    float2 j1c0_0;
    float2 j1c1_0;
    float2 j2c0_0;
    float2 j2c1_0;
    if(isDiscrete_0)
    {
        float2 _S67 = ar_rot_uv_0(uv_2, r1_0) + h1_0.xy;
        float2 _S68 = ar_rot_uv_0(uv_2, r2_0) + h2_0.xy;
        uv0_0 = ar_rot_uv_0(uv_2, r0_0) + h0_0.xy;
        uv1_0 = _S67;
        uv2_0 = _S68;
        j0c0_0 = _S65;
        j0c1_0 = _S66;
        j1c0_0 = _S65;
        j1c1_0 = _S66;
        j2c0_0 = _S65;
        j2c1_0 = _S66;
    }
    else
    {
        float phi2_0;
        if(rotFlags_0 == 3U)
        {
            float _S69 = h1_0.z * 6.2831854820251465f;
            float _S70 = h2_0.z * 6.2831854820251465f;
            phi0_0 = h0_0.z * 6.2831854820251465f;
            phi1_0 = _S69;
            phi2_0 = _S70;
        }
        else
        {
            if(_S50)
            {
                phi0_0 = psi0_0;
                phi1_0 = psi1_0;
                phi2_0 = psi2_0;
            }
            else
            {
                if(rotFlags_0 == 5U)
                {
                    if((h0_0.z) > 0.5f)
                    {
                        uvRepeat_0 = 3.1415927410125732f;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0f;
                    }
                    float _S71 = psi0_0 + uvRepeat_0;
                    if((h1_0.z) > 0.5f)
                    {
                        uvRepeat_0 = 3.1415927410125732f;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0f;
                    }
                    float _S72 = psi1_0 + uvRepeat_0;
                    if((h2_0.z) > 0.5f)
                    {
                        uvRepeat_0 = 3.1415927410125732f;
                    }
                    else
                    {
                        uvRepeat_0 = 0.0f;
                    }
                    float _S73 = psi2_0 + uvRepeat_0;
                    phi0_0 = _S71;
                    phi1_0 = _S72;
                    phi2_0 = _S73;
                }
                else
                {
                    phi0_0 = 0.0f;
                    phi1_0 = 0.0f;
                    phi2_0 = 0.0f;
                }
            }
        }
        float c0_0 = cos(phi0_0);
        float s0a_0 = sin(phi0_0);
        float c1_0 = cos(phi1_0);
        float s1a_0 = sin(phi1_0);
        float c2_0 = cos(phi2_0);
        float s2a_0 = sin(phi2_0);
        float _S74 = d0_0.x;
        float _S75 = d0_0.y;
        float _S76 = c0_0 * _S74 + s0a_0 * _S75;
        float _S77 = - s0a_0;
        float _S78 = _S77 * _S74 + c0_0 * _S75;
        float _S79 = d1_0.x;
        float _S80 = d1_0.y;
        float _S81 = c1_0 * _S79 + s1a_0 * _S80;
        float _S82 = - s1a_0;
        float _S83 = _S82 * _S79 + c1_0 * _S80;
        float _S84 = d2_0.x;
        float _S85 = d2_0.y;
        float _S86 = c2_0 * _S84 + s2a_0 * _S85;
        float _S87 = - s2a_0;
        float _S88 = _S87 * _S84 + c2_0 * _S85;
        float2 _S89 = float2(_S81, _S83) + h1_0.xy;
        float2 _S90 = float2(_S86, _S88) + h2_0.xy;
        float2 dRot0_0 = float2(_S78, - _S76);
        float2 dRot1_0 = float2(_S83, - _S81);
        float2 dRot2_0 = float2(_S88, - _S86);
        float2 _S91 = float2(c0_0, _S77) + dRot0_0 * dpsi_du_0;
        float2 _S92 = float2(s0a_0, c0_0) + dRot0_0 * dpsi_dv_0;
        float2 _S93 = float2(c1_0, _S82) + dRot1_0 * dpsi_du_0;
        float2 _S94 = float2(s1a_0, c1_0) + dRot1_0 * dpsi_dv_0;
        float2 _S95 = float2(c2_0, _S87) + dRot2_0 * dpsi_du_0;
        float2 _S96 = float2(s2a_0, c2_0) + dRot2_0 * dpsi_dv_0;
        uv0_0 = float2(_S76, _S78) + h0_0.xy;
        uv1_0 = _S89;
        uv2_0 = _S90;
        j0c0_0 = _S91;
        j0c1_0 = _S92;
        j1c0_0 = _S93;
        j1c1_0 = _S94;
        j2c0_0 = _S95;
        j2c1_0 = _S96;
    }
    float4 a0_0 = inTex0_0.SampleLevel(arWrapSampler_0, uv0_0, 0.0f);
    float4 a1_0 = inTex0_0.SampleLevel(arWrapSampler_0, uv1_0, 0.0f);
    float4 a2_0 = inTex0_0.SampleLevel(arWrapSampler_0, uv2_0, 0.0f);
    float4 n0_0 = ar_bilerp_tex_0(inTex1_0, uv0_0, srcW_0, srcH_0);
    float4 n1_0 = ar_bilerp_tex_0(inTex1_0, uv1_0, srcW_0, srcH_0);
    float4 n2_0 = ar_bilerp_tex_0(inTex1_0, uv2_0, srcW_0, srcH_0);
    float _S97 = heightSharp_0 * 1.5f;
    float _S98 = n0_0.w;
    float s0_0 = w0_0 * max(1.0f + _S97 * (_S98 - 0.5f), 0.15000000596046448f);
    float _S99 = n1_0.w;
    float s1_0 = w1_0 * max(1.0f + _S97 * (_S99 - 0.5f), 0.15000000596046448f);
    float _S100 = n2_0.w;
    float s2_0 = _S35 * max(1.0f + _S97 * (_S100 - 0.5f), 0.15000000596046448f);
    float p0_1 = s0_0 * s0_0 * s0_0;
    float p1_1 = s1_0 * s1_0 * s1_0;
    float p2_1 = s2_0 * s2_0 * s2_0;
    float invSum_0 = 1.0f / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07f);
    float W0_0 = p0_1 * invSum_0;
    float W1_0 = p1_1 * invSum_0;
    float W2_0 = p2_1 * invSum_0;
    float invVar_0 = lerp(1.0f, min(1.0f / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869f)), 1.5499999523162842f), contrastAmt_0);
    float3 albOut_0;
    if(linearAlb_0)
    {
        albOut_0 = clamp(meanAlb_0 + (W0_0 * a0_0.xyz + W1_0 * a1_0.xyz + W2_0 * a2_0.xyz - meanAlb_0) * invVar_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }
    else
    {
        albOut_0 = linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(a0_0.xyz) + W1_0 * srgb_to_linear_0(a1_0.xyz) + W2_0 * srgb_to_linear_0(a2_0.xyz) - meanAlb_0) * invVar_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f)));
    }
    float rghOut_0 = clamp(meanRgh_0 + (W0_0 * a0_0.w + W1_0 * a1_0.w + W2_0 * a2_0.w - meanRgh_0) * invVar_0, 0.045000001788139343f, 0.98000001907348633f);
    float3 N0_0;
    float3 N1_0;
    float3 N2_0;
    if(isDiscrete_0)
    {
        float2 nx0_0 = ar_rot_nxy_0((n0_0.xy * 2.0f - 1.0f) * nr_1, r0_0);
        float2 nx1_0 = ar_rot_nxy_0((n1_0.xy * 2.0f - 1.0f) * nr_1, r1_0);
        float2 nx2_0 = ar_rot_nxy_0((n2_0.xy * 2.0f - 1.0f) * nr_1, r2_0);
        float3 _S101 = normalize(float3(nx1_0, sqrt(max(1.0f - dot(nx1_0, nx1_0), 0.0099999997764825821f))));
        float3 _S102 = normalize(float3(nx2_0, sqrt(max(1.0f - dot(nx2_0, nx2_0), 0.0099999997764825821f))));
        N0_0 = normalize(float3(nx0_0, sqrt(max(1.0f - dot(nx0_0, nx0_0), 0.0099999997764825821f))));
        N1_0 = _S101;
        N2_0 = _S102;
    }
    else
    {
        float3 _S103 = ar_covariant_normal_gl_0(n1_0.xy, nr_1, j1c0_0, j1c1_0);
        float3 _S104 = ar_covariant_normal_gl_0(n2_0.xy, nr_1, j2c0_0, j2c1_0);
        N0_0 = ar_covariant_normal_gl_0(n0_0.xy, nr_1, j0c0_0, j0c1_0);
        N1_0 = _S103;
        N2_0 = _S104;
    }
    float3 Nout_0 = normalize(W0_0 * N0_0 + W1_0 * N1_0 + W2_0 * N2_0);
    float2 nEnc_0;
    if(nr_1 < 0.99989998340606689f)
    {
        nEnc_0 = clamp(Nout_0.xy / nr_1, float2(-1.0f, -1.0f), _S46);
    }
    else
    {
        nEnc_0 = Nout_0.xy;
    }
    float aoOut_0 = clamp(W0_0 * n0_0.z + W1_0 * n1_0.z + W2_0 * n2_0.z, 0.0f, 1.0f);
    float hOut_0 = clamp(W0_0 * _S98 + W1_0 * _S99 + W2_0 * _S100, 0.0f, 1.0f);
    outTex0_0[gid_0.xy] = float4(albOut_0, rghOut_0);
    outTex1_0[gid_0.xy] = float4(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, aoOut_0, hOut_0);
    return;
}

