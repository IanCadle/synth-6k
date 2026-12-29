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
Texture2D<float4 > inTex0_0 : register(t0);

SamplerState arWrapSampler_0 : register(s0);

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

float2 ar_rot_uv_0(float2 uv_0, uint rotMode_0)
{
    if(rotMode_0 == 1U)
    {
        return float2(1.0f - uv_0.x, 1.0f - uv_0.y);
    }
    if(rotMode_0 == 2U)
    {
        return float2(uv_0.y, 1.0f - uv_0.x);
    }
    if(rotMode_0 == 3U)
    {
        return float2(1.0f - uv_0.y, uv_0.x);
    }
    return uv_0;
}

float4 ar_bilerp_tex_0(Texture2D<float4 > tex_0, float2 uv_1, uint w_0, uint h_0)
{
    float2 p_1 = (uv_1 - floor(uv_1)) * float2(float(w_0), float(h_0)) - 0.5f;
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

float3 srgb_to_linear_0(float3 s_in_0)
{
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = pow(max((s_0 + 0.054999999701976776f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    float3 lo_0 = s_0 / 12.920000076293945f;
    float _S9;
    if((s_0.x) <= 0.040449999272823334f)
    {
        _S9 = lo_0.x;
    }
    else
    {
        _S9 = hi_1.x;
    }
    float _S10;
    if((s_0.y) <= 0.040449999272823334f)
    {
        _S10 = lo_0.y;
    }
    else
    {
        _S10 = hi_1.y;
    }
    float _S11;
    if((s_0.z) <= 0.040449999272823334f)
    {
        _S11 = lo_0.z;
    }
    else
    {
        _S11 = hi_1.z;
    }
    return float3(_S9, _S10, _S11);
}

float3 linear_to_srgb_0(float3 c_in_0)
{
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_2 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;
    float _S12;
    if((c_0.x) <= 0.0031308000907301903f)
    {
        _S12 = lo_1.x;
    }
    else
    {
        _S12 = hi_2.x;
    }
    float _S13;
    if((c_0.y) <= 0.0031308000907301903f)
    {
        _S13 = lo_1.y;
    }
    else
    {
        _S13 = hi_2.y;
    }
    float _S14;
    if((c_0.z) <= 0.0031308000907301903f)
    {
        _S14 = lo_1.z;
    }
    else
    {
        _S14 = hi_2.z;
    }
    return float3(_S12, _S13, _S14);
}

float3 ar_covariant_normal_gl_0(float2 rawNxy_0, float nr_0, float2 col0_0, float2 col1_0)
{
    float2 nxy_0 = (rawNxy_0 * 2.0f - 1.0f) * nr_0;
    float2 g_gl_0 = nxy_0 / max(sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0099999997764825821f)), 0.15000000596046448f);
    float2 g_vdown_0 = float2(g_gl_0.x, - g_gl_0.y);
    return normalize(float3(dot(col0_0, g_vdown_0), - dot(col1_0, g_vdown_0), 1.0f));
}

float2 ar_rot_nxy_0(float2 nxy_1, uint rotMode_1)
{
    if(rotMode_1 == 1U)
    {
        return float2(- nxy_1.x, - nxy_1.y);
    }
    if(rotMode_1 == 2U)
    {
        return float2(nxy_1.y, - nxy_1.x);
    }
    if(rotMode_1 == 3U)
    {
        return float2(- nxy_1.y, nxy_1.x);
    }
    return nxy_1;
}

[numthreads(8, 8, 1)]
void cs_antirepeat_blend(uint3 gid_0 : SV_DispatchThreadID)
{
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0f));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0f));
    bool _S15;
    if((gid_0.x) >= outW_0)
    {
        _S15 = true;
    }
    else
    {
        _S15 = (gid_0.y) >= outH_0;
    }
    if(_S15)
    {
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0f));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0f));
    float _S16 = max(u_live_0.p1_0.x, 9.9999997473787516e-05f);
    uint seed_1 = asuint(u_live_0.p1_0.y);
    float2 tileOff_0 = u_live_0.p1_0.zw;
    float3 meanAlb_0 = u_live_0.p2_0.xyz;
    float contrastAmt_0 = clamp(u_live_0.p2_0.w, 0.0f, 1.0f);
    float meanRgh_0 = clamp(u_live_0.p3_0.x, 0.045000001788139343f, 0.98000001907348633f);
    uint rotFlags_0 = uint(max(u_live_0.p3_0.y, 0.0f));
    int wrapPeriod_0 = int(round(max(u_live_0.p3_0.z, 0.0f)));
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
    bool linearAlb_0 = (u_live_0.p4_0.w) >= 0.5f;
    float2 uv_2 = (float2(gid_0.xy) + 0.5f) / float2(float(outW_0), float(outH_0)) * uvRepeat_0 + tileOff_0;
    float2 p_2 = uv_2 * _S16;
    float _S17 = p_2.y;
    float2 skewed_0 = float2(p_2.x - 0.5f * _S17, _S17);
    float2 _S18 = floor(skewed_0);
    int2 _S19 = int2(_S18);
    float2 f_0 = skewed_0 - _S18;
    float _S20 = f_0.x;
    float _S21 = f_0.y;
    int2 e1_0;
    if(_S20 > _S21)
    {
        e1_0 = int2(1L, int(0));
    }
    else
    {
        e1_0 = int2(int(0), 1L);
    }
    int2 v1_u_0 = _S19 + e1_0;
    int2 v2_u_0 = _S19 + int2(1L, 1L);
    float w0_0 = 1.0f - max(_S20, _S21);
    float w1_0 = abs(_S20 - _S21);
    float _S22 = min(_S20, _S21);
    int2 v0_0;
    int2 v1_0;
    int2 v2_0;
    if(wrapPeriod_0 > int(0))
    {
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;
        int _S23 = ar_wrap_i_0(_S19.x, wpX_0);
        int _S24 = ar_wrap_i_0(_S19.y, wpY_0);
        int2 _S25 = int2(_S23, _S24);
        int _S26 = ar_wrap_i_0(v1_u_0.x, wpX_0);
        int _S27 = ar_wrap_i_0(v1_u_0.y, wpY_0);
        int2 _S28 = int2(_S26, _S27);
        int _S29 = ar_wrap_i_0(v2_u_0.x, wpX_0);
        int _S30 = ar_wrap_i_0(v2_u_0.y, wpY_0);
        int2 _S31 = int2(_S29, _S30);
        v0_0 = _S25;
        v1_0 = _S28;
        v2_0 = _S31;
    }
    else
    {
        v0_0 = _S19;
        v1_0 = v1_u_0;
        v2_0 = v2_u_0;
    }
    float3 h0_0 = ar_hash3_0(v0_0, seed_1);
    float3 h1_0 = ar_hash3_0(v1_0, seed_1);
    float3 h2_0 = ar_hash3_0(v2_0, seed_1);
    bool isFree_0 = rotFlags_0 == 3U;
    bool _S32 = rotFlags_0 == 2U;
    uint r0_0;
    if(_S32)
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
    if(_S32)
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
    if(_S32)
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
    float c0_0;
    float s0a_0;
    float c1_0;
    float s1a_0;
    float c2_0;
    float s2a_0;
    float2 uv0_0;
    float2 uv1_0;
    float2 uv2_0;
    if(isFree_0)
    {
        float a0f_0 = h0_0.z * 6.2831854820251465f;
        float a1f_0 = h1_0.z * 6.2831854820251465f;
        float a2f_0 = h2_0.z * 6.2831854820251465f;
        float c0_1 = cos(a0f_0);
        float s0a_1 = sin(a0f_0);
        float c1_1 = cos(a1f_0);
        float s1a_1 = sin(a1f_0);
        float c2_1 = cos(a2f_0);
        float s2a_1 = sin(a2f_0);
        float2 f1_0 = f_0 - float2(float(e1_0.x), float(e1_0.y));
        float2 f2_0 = f_0 - float2(1.0f, 1.0f);
        float2 d0_0 = float2(_S20 + 0.5f * _S21, _S21) / _S16;
        float _S33 = f1_0.y;
        float2 d1_0 = float2(f1_0.x + 0.5f * _S33, _S33) / _S16;
        float _S34 = f2_0.y;
        float2 d2_0 = float2(f2_0.x + 0.5f * _S34, _S34) / _S16;
        float _S35 = d0_0.x;
        float _S36 = d0_0.y;
        float _S37 = d1_0.x;
        float _S38 = d1_0.y;
        float2 _S39 = float2(c1_1 * _S37 + s1a_1 * _S38, - s1a_1 * _S37 + c1_1 * _S38) + h1_0.xy;
        float _S40 = d2_0.x;
        float _S41 = d2_0.y;
        float2 _S42 = float2(c2_1 * _S40 + s2a_1 * _S41, - s2a_1 * _S40 + c2_1 * _S41) + h2_0.xy;
        uv0_0 = float2(c0_1 * _S35 + s0a_1 * _S36, - s0a_1 * _S35 + c0_1 * _S36) + h0_0.xy;
        uv1_0 = _S39;
        uv2_0 = _S42;
        c0_0 = c0_1;
        s0a_0 = s0a_1;
        c1_0 = c1_1;
        s1a_0 = s1a_1;
        c2_0 = c2_1;
        s2a_0 = s2a_1;
    }
    else
    {
        float2 _S43 = ar_rot_uv_0(uv_2, r1_0) + h1_0.xy;
        float2 _S44 = ar_rot_uv_0(uv_2, r2_0) + h2_0.xy;
        uv0_0 = ar_rot_uv_0(uv_2, r0_0) + h0_0.xy;
        uv1_0 = _S43;
        uv2_0 = _S44;
        c0_0 = 1.0f;
        s0a_0 = 0.0f;
        c1_0 = 1.0f;
        s1a_0 = 0.0f;
        c2_0 = 1.0f;
        s2a_0 = 0.0f;
    }
    float4 a0_0 = inTex0_0.SampleLevel(arWrapSampler_0, uv0_0, 0.0f);
    float4 a1_0 = inTex0_0.SampleLevel(arWrapSampler_0, uv1_0, 0.0f);
    float4 a2_0 = inTex0_0.SampleLevel(arWrapSampler_0, uv2_0, 0.0f);
    float4 n0_0 = ar_bilerp_tex_0(inTex1_0, uv0_0, srcW_0, srcH_0);
    float4 n1_0 = ar_bilerp_tex_0(inTex1_0, uv1_0, srcW_0, srcH_0);
    float4 n2_0 = ar_bilerp_tex_0(inTex1_0, uv2_0, srcW_0, srcH_0);
    float _S45 = heightSharp_0 * 1.5f;
    float _S46 = n0_0.w;
    float s0_0 = w0_0 * max(1.0f + _S45 * (_S46 - 0.5f), 0.15000000596046448f);
    float _S47 = n1_0.w;
    float s1_0 = w1_0 * max(1.0f + _S45 * (_S47 - 0.5f), 0.15000000596046448f);
    float _S48 = n2_0.w;
    float s2_0 = _S22 * max(1.0f + _S45 * (_S48 - 0.5f), 0.15000000596046448f);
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
    if(isFree_0)
    {
        float3 _S49 = ar_covariant_normal_gl_0(n1_0.xy, nr_1, float2(c1_0, - s1a_0), float2(s1a_0, c1_0));
        float3 _S50 = ar_covariant_normal_gl_0(n2_0.xy, nr_1, float2(c2_0, - s2a_0), float2(s2a_0, c2_0));
        N0_0 = ar_covariant_normal_gl_0(n0_0.xy, nr_1, float2(c0_0, - s0a_0), float2(s0a_0, c0_0));
        N1_0 = _S49;
        N2_0 = _S50;
    }
    else
    {
        float2 nx0_0 = ar_rot_nxy_0((n0_0.xy * 2.0f - 1.0f) * nr_1, r0_0);
        float2 nx1_0 = ar_rot_nxy_0((n1_0.xy * 2.0f - 1.0f) * nr_1, r1_0);
        float2 nx2_0 = ar_rot_nxy_0((n2_0.xy * 2.0f - 1.0f) * nr_1, r2_0);
        float3 _S51 = normalize(float3(nx1_0, sqrt(max(1.0f - dot(nx1_0, nx1_0), 0.0099999997764825821f))));
        float3 _S52 = normalize(float3(nx2_0, sqrt(max(1.0f - dot(nx2_0, nx2_0), 0.0099999997764825821f))));
        N0_0 = normalize(float3(nx0_0, sqrt(max(1.0f - dot(nx0_0, nx0_0), 0.0099999997764825821f))));
        N1_0 = _S51;
        N2_0 = _S52;
    }
    float3 Nout_0 = normalize(W0_0 * N0_0 + W1_0 * N1_0 + W2_0 * N2_0);
    float2 nEnc_0;
    if(nr_1 < 0.99989998340606689f)
    {
        nEnc_0 = clamp(Nout_0.xy / nr_1, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));
    }
    else
    {
        nEnc_0 = Nout_0.xy;
    }
    float aoOut_0 = clamp(W0_0 * n0_0.z + W1_0 * n1_0.z + W2_0 * n2_0.z, 0.0f, 1.0f);
    float hOut_0 = clamp(W0_0 * _S46 + W1_0 * _S47 + W2_0 * _S48, 0.0f, 1.0f);
    outTex0_0[gid_0.xy] = float4(albOut_0, rghOut_0);
    outTex1_0[gid_0.xy] = float4(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, aoOut_0, hOut_0);
    return;
}

