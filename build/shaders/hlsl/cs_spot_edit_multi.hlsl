#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct SpotMultiCfg_0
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

cbuffer u_m_0 : register(b0)
{
    SpotMultiCfg_0 u_m_0;
}
StructuredBuffer<float4 > segs_0 : register(t2);

Texture2D<float4 > inTex0_0 : register(t0);

Texture2D<float4 > inTex1_0 : register(t1);

RWTexture2D<float4 > outTex0_0 : register(u0);

RWTexture2D<float4 > outTex1_0 : register(u1);

float spm_seg_dist_0(float2 p_0, float2 a_0, float2 b_0, float2 texDim_0, bool doWrap_0)
{
    float2 pa_0 = p_0 - a_0;
    float2 ba_0 = b_0 - a_0;
    float2 ba_1;
    float2 pa_1;
    if(doWrap_0)
    {
        float2 pa_2 = pa_0 - round(pa_0 / texDim_0) * texDim_0;
        ba_1 = ba_0 - round(ba_0 / texDim_0) * texDim_0;
        pa_1 = pa_2;
    }
    else
    {
        ba_1 = ba_0;
        pa_1 = pa_0;
    }
    float b2_0 = dot(ba_1, ba_1);
    if(b2_0 > 9.9999997473787516e-05f)
    {
        return length(pa_1 - ba_1 * clamp(dot(pa_1, ba_1) / b2_0, 0.0f, 1.0f));
    }
    return length(pa_1);
}

float spm_multi_dist_0(float2 p_1, float2 texDim_1, bool doWrap_1, uint segCount_0)
{
    float best_0 = 1.00000002004087734e+20f;
    uint k_0 = 0U;
    for(;;)
    {
        if(k_0 < segCount_0)
        {
        }
        else
        {
            break;
        }
        float4 seg_0 = segs_0.Load(k_0);
        float _S1 = min(best_0, spm_seg_dist_0(p_1, seg_0.xy, seg_0.zw, texDim_1, doWrap_1));
        uint _S2 = k_0 + 1U;
        best_0 = _S1;
        k_0 = _S2;
    }
    return best_0;
}

float spm_height_profile_0(float d_0, float radius_0, float heightDelta_0, float rimStrength_0)
{
    float u_0 = d_0 / max(radius_0, 1.0f);
    if(u_0 >= 1.3500000238418579f)
    {
        return 0.0f;
    }
    float core_0 = 1.0f - smoothstep(0.0f, 1.0f, u_0);
    float core_1 = core_0 * core_0 * (3.0f - 2.0f * core_0);
    bool _S3;
    if(rimStrength_0 > 9.9999997473787516e-05f)
    {
        _S3 = heightDelta_0 < 0.0f;
    }
    else
    {
        _S3 = false;
    }
    float rim_0;
    if(_S3)
    {
        float bell_0 = sin(clamp((u_0 - 0.72000002861022949f) / 0.62999999523162842f, 0.0f, 1.0f) * 3.1415927410125732f);
        rim_0 = - heightDelta_0 * rimStrength_0 * bell_0 * bell_0;
    }
    else
    {
        rim_0 = 0.0f;
    }
    return heightDelta_0 * core_1 + rim_0;
}

float3 srgb_to_linear_0(float3 s_in_0)
{
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = pow(max((s_0 + 0.054999999701976776f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    float3 lo_0 = s_0 / 12.920000076293945f;
    float _S4;
    if((s_0.x) <= 0.040449999272823334f)
    {
        _S4 = lo_0.x;
    }
    else
    {
        _S4 = hi_0.x;
    }
    float _S5;
    if((s_0.y) <= 0.040449999272823334f)
    {
        _S5 = lo_0.y;
    }
    else
    {
        _S5 = hi_0.y;
    }
    float _S6;
    if((s_0.z) <= 0.040449999272823334f)
    {
        _S6 = lo_0.z;
    }
    else
    {
        _S6 = hi_0.z;
    }
    return float3(_S4, _S5, _S6);
}

float3 km_coating_0(float3 R_sub_0, float3 Kc_0, float3 Sc_0, float dc_0)
{
    float _S7 = max(dc_0, 0.0f);
    if(_S7 <= 9.9999997473787516e-06f)
    {
        return clamp(R_sub_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }
    float3 _S8 = max(Sc_0, float3(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float3 _S9 = float3(1.0f, 1.0f, 1.0f);
    float3 _S10 = float3(0.0f, 0.0f, 0.0f);
    float3 a_1 = _S9 + max(Kc_0, _S10) / _S8;
    float3 b_1 = sqrt(max(a_1 * a_1 - _S9, float3(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    float3 ex_0 = exp(-2.0f * b_1 * _S8 * _S7);
    float3 _S11 = max(_S9 - ex_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    float3 one_p_ex_0 = _S9 + ex_0;
    return clamp(((_S9 - R_sub_0 * a_1) * _S11 + R_sub_0 * b_1 * one_p_ex_0) / max((a_1 - R_sub_0) * _S11 + b_1 * one_p_ex_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S10, _S9);
}

float3 lekner_dorf_wet_0(float3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, float3 kappa_w_0, float h_film_0)
{
    float W_0 = clamp(W_in_0, 0.0f, 1.0f);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);
    float3 _S12 = float3(0.0f, 0.0f, 0.0f);
    float3 _S13 = float3(1.0f, 1.0f, 1.0f);
    float3 R0_0 = clamp(R_dry_0, _S12, _S13);
    return clamp((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0) * R0_0 / max(_S13 - r_i_0 * R0_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(-2.0f * max(kappa_w_0, _S12) * max(h_film_0, 0.0f) * W_0), _S12, R0_0);
}

float3 linear_to_srgb_0(float3 c_in_0)
{
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;
    float _S14;
    if((c_0.x) <= 0.0031308000907301903f)
    {
        _S14 = lo_1.x;
    }
    else
    {
        _S14 = hi_1.x;
    }
    float _S15;
    if((c_0.y) <= 0.0031308000907301903f)
    {
        _S15 = lo_1.y;
    }
    else
    {
        _S15 = hi_1.y;
    }
    float _S16;
    if((c_0.z) <= 0.0031308000907301903f)
    {
        _S16 = lo_1.z;
    }
    else
    {
        _S16 = hi_1.z;
    }
    return float3(_S14, _S15, _S16);
}

[numthreads(8, 8, 1)]
void cs_spot_edit_multi(uint3 gid_0 : SV_DispatchThreadID)
{
    uint dirtyX_0 = uint(max(u_m_0.p3_0.x, 0.0f));
    uint dirtyY_0 = uint(max(u_m_0.p3_0.y, 0.0f));
    uint dirtyH_0 = uint(max(u_m_0.p3_0.w, 0.0f));
    bool _S17;
    if((gid_0.x) >= uint(max(u_m_0.p3_0.z, 0.0f)))
    {
        _S17 = true;
    }
    else
    {
        _S17 = (gid_0.y) >= dirtyH_0;
    }
    if(_S17)
    {
        return;
    }
    uint texW_0 = uint(max(u_m_0.p4_0.x, 1.0f));
    uint texH_0 = uint(max(u_m_0.p4_0.y, 1.0f));
    uint px_0 = dirtyX_0 + gid_0.x;
    uint py_0 = dirtyY_0 + gid_0.y;
    if(px_0 >= texW_0)
    {
        _S17 = true;
    }
    else
    {
        _S17 = py_0 >= texH_0;
    }
    if(_S17)
    {
        return;
    }
    uint segCount_1 = uint(max(u_m_0.p0_0.x, 1.0f));
    bool doWrap_2 = (u_m_0.p4_0.z) > 0.5f;
    float2 texDim_2 = float2(float(texW_0), float(texH_0));
    float2 pos_0 = float2(float(px_0) + 0.5f, float(py_0) + 0.5f);
    float _S18 = max(u_m_0.p1_0.x, 1.0f);
    float heightDelta_1 = u_m_0.p1_0.y;
    float wetAmt_0 = clamp(u_m_0.p1_0.z, 0.0f, 1.0f);
    float patAmt_0 = clamp(u_m_0.p1_0.w, 0.0f, 1.0f);
    float wearAmt_0 = clamp(u_m_0.p2_0.x, 0.0f, 1.0f);
    float rimStr_0 = clamp(u_m_0.p2_0.y, 0.0f, 1.0f);
    float _S19 = max(u_m_0.p2_0.z, 0.0f);
    float dC_0 = spm_multi_dist_0(pos_0, texDim_2, doWrap_2, segCount_1);
    float u_1 = dC_0 / _S18;
    int3 _S20 = int3(int(px_0), int(py_0), int(0));
    float4 t0_0 = inTex0_0.Load(_S20);
    float4 t1_0 = inTex1_0.Load(_S20);
    if(u_1 >= 1.3799999952316284f)
    {
        outTex0_0[gid_0.xy] = t0_0;
        outTex1_0[gid_0.xy] = t1_0;
        return;
    }
    float dhC_0 = spm_height_profile_0(dC_0, _S18, heightDelta_1, rimStr_0);
    float wetMask_0 = 1.0f - smoothstep(0.15000000596046448f, 1.0499999523162842f, u_1);
    float wetMask_1 = wetMask_0 * wetMask_0 * (3.0f - 2.0f * wetMask_0);
    float3 alb_0 = srgb_to_linear_0(t0_0.xyz);
    float rgh_0 = clamp(t0_0.w, 0.045000001788139343f, 0.99000000953674316f);
    float2 nxy0_0 = t1_0.xy * 2.0f - 1.0f;
    float3 nrm_0 = normalize(float3(nxy0_0, sqrt(max(1.0f - dot(nxy0_0, nxy0_0), 0.0024999999441206455f))));
    float ao_0 = clamp(t1_0.z, 0.0f, 1.0f);
    float h_0 = clamp(t1_0.w + dhC_0, 0.0f, 1.0f);
    float ao_1;
    if(dhC_0 < -9.9999997473787516e-05f)
    {
        ao_1 = clamp(ao_0 * (1.0f + dhC_0 * 0.44999998807907104f), 0.11999999731779099f, 1.0f);
    }
    else
    {
        ao_1 = ao_0;
    }
    if((abs(heightDelta_1)) > 9.9999997473787516e-06f)
    {
        _S17 = _S19 > 9.9999997473787516e-06f;
    }
    else
    {
        _S17 = false;
    }
    float3 nrm_1;
    if(_S17)
    {
        float2 _S21 = float2(1.0f, 0.0f);
        float2 _S22 = float2(0.0f, 1.0f);
        float2 nxy_0 = nrm_0.xy + float2(- ((spm_height_profile_0(spm_multi_dist_0(pos_0 + _S21, texDim_2, doWrap_2, segCount_1), _S18, heightDelta_1, rimStr_0) - spm_height_profile_0(spm_multi_dist_0(pos_0 - _S21, texDim_2, doWrap_2, segCount_1), _S18, heightDelta_1, rimStr_0)) * 0.5f), - ((spm_height_profile_0(spm_multi_dist_0(pos_0 + _S22, texDim_2, doWrap_2, segCount_1), _S18, heightDelta_1, rimStr_0) - spm_height_profile_0(spm_multi_dist_0(pos_0 - _S22, texDim_2, doWrap_2, segCount_1), _S18, heightDelta_1, rimStr_0)) * 0.5f)) * (_S19 * _S18 * 0.34999999403953552f);
        float l_0 = length(nxy_0);
        float2 nxy_1;
        if(l_0 > 0.93999999761581421f)
        {
            nxy_1 = nxy_0 * (0.93999999761581421f / max(l_0, 9.99999997475242708e-07f));
        }
        else
        {
            nxy_1 = nxy_0;
        }
        nrm_1 = normalize(float3(nxy_1, sqrt(max(1.0f - dot(nxy_1, nxy_1), 0.0024999999441206455f))));
    }
    else
    {
        nrm_1 = nrm_0;
    }
    if(wetMask_1 > 9.9999997473787516e-05f)
    {
        if(wetAmt_0 > 9.9999997473787516e-05f)
        {
            _S17 = true;
        }
        else
        {
            _S17 = patAmt_0 > 9.9999997473787516e-05f;
        }
        if(_S17)
        {
            _S17 = true;
        }
        else
        {
            _S17 = wearAmt_0 > 9.9999997473787516e-05f;
        }
    }
    else
    {
        _S17 = false;
    }
    float rgh_1;
    float3 alb_1;
    if(_S17)
    {
        float wWear_0 = clamp(wearAmt_0 * wetMask_1, 0.0f, 1.0f);
        if(wWear_0 > 9.9999997473787516e-05f)
        {
            float wMask_0 = wWear_0 * (smoothstep(0.55000001192092896f, 0.89999997615814209f, h_0) * smoothstep(0.60000002384185791f, 0.92000001668930054f, ao_1));
            float _S23 = clamp(rgh_0 - 0.23999999463558197f * wMask_0, 0.045000001788139343f, 0.98000001907348633f);
            alb_1 = clamp(alb_0 * (1.0f + 0.25f * wMask_0), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
            rgh_1 = _S23;
        }
        else
        {
            alb_1 = alb_0;
            rgh_1 = rgh_0;
        }
        float wPat_0 = clamp(patAmt_0 * wetMask_1, 0.0f, 1.0f);
        if(wPat_0 > 9.9999997473787516e-05f)
        {
            float dCoat_0 = wPat_0 * max(u_m_0.p5_0.w, 0.5f) * smoothstep(0.2199999988079071f, 0.85000002384185791f, ((1.0f - smoothstep(0.15999999642372131f, 0.56000000238418579f, h_0)) * 0.64999997615814209f + (1.0f - smoothstep(0.30000001192092896f, 0.86000001430511475f, ao_1)) * 0.85000002384185791f) * 0.94999998807907104f);
            float _S24 = clamp(lerp(rgh_1, 0.87999999523162842f, clamp(dCoat_0 * 0.75f, 0.0f, 0.85000002384185791f)), 0.045000001788139343f, 0.98000001907348633f);
            alb_1 = km_coating_0(alb_1, u_m_0.p5_0.xyz, u_m_0.p6_0.xyz, dCoat_0);
            rgh_1 = _S24;
        }
        else
        {
        }
        float wWet_0 = clamp(wetAmt_0 * wetMask_1, 0.0f, 1.0f);
        if(wWet_0 > 9.9999997473787516e-05f)
        {
            float wp_0 = clamp(wWet_0 * (1.3500000238418579f - 0.5f * h_0), 0.0f, 1.0f);
            float3 _S25 = lerp(alb_1, lekner_dorf_wet_0(alb_1, wp_0, 0.020059000700712204f, 0.57999998331069946f, float3(0.029999999329447746f, 0.05000000074505806f, 0.10000000149011612f), 0.15000000596046448f), (float3)smoothstep(0.0f, 0.34999999403953552f, wp_0));
            float _S26 = max(smoothstep(0.18000000715255737f, 0.92000001668930054f, wp_0) * 0.55000001192092896f, smoothstep(h_0 - 0.039999999105930328f, h_0 + 0.039999999105930328f, 0.85000002384185791f * wWet_0 * wWet_0));
            float2 nFlat_0 = lerp(nrm_1.xy, float2(0.0f, 0.0f), (float2)_S26);
            float3 _S27 = normalize(float3(nFlat_0, sqrt(max(1.0f - dot(nFlat_0, nFlat_0), 0.0024999999441206455f))));
            float _S28 = lerp(ao_1, 1.0f - (1.0f - ao_1) * 0.64999997615814209f, _S26);
            rgh_1 = clamp(lerp(rgh_1, 0.028000000864267349f, _S26), 0.02500000037252903f, 0.98000001907348633f);
            alb_1 = _S25;
            nrm_1 = _S27;
            ao_1 = _S28;
        }
        else
        {
        }
        rgh_1 = clamp(rgh_1 + u_m_0.p6_0.w * wetMask_1, 0.02500000037252903f, 0.98000001907348633f);
    }
    else
    {
        alb_1 = alb_0;
        rgh_1 = rgh_0;
    }
    outTex0_0[gid_0.xy] = float4(linear_to_srgb_0(alb_1), rgh_1);
    outTex1_0[gid_0.xy] = float4(0.5f + 0.5f * nrm_1.x, 0.5f + 0.5f * nrm_1.y, ao_1, h_0);
    return;
}

