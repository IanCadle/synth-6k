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

Texture2D<float4 > inTex1_0 : register(t1);

RWTexture2D<float4 > outTex0_0 : register(u0);

RWTexture2D<float4 > outTex1_0 : register(u1);

float spot_signed_dist_0(float2 p_0, float2 a_0, float2 b_0, float isCapsule_0, float2 texDim_0, bool doWrap_0)
{
    float2 pa0_0 = p_0 - a_0;
    float2 ba_0 = b_0 - a_0;
    float2 ba_1;
    float2 pa0_1;
    if(doWrap_0)
    {
        float2 pa0_2 = pa0_0 - round(pa0_0 / texDim_0) * texDim_0;
        ba_1 = ba_0 - round(ba_0 / texDim_0) * texDim_0;
        pa0_1 = pa0_2;
    }
    else
    {
        ba_1 = ba_0;
        pa0_1 = pa0_0;
    }
    float b2_0 = dot(ba_1, ba_1);
    bool _S1;
    if(isCapsule_0 > 0.5f)
    {
        _S1 = b2_0 > 9.9999997473787516e-05f;
    }
    else
    {
        _S1 = false;
    }
    if(_S1)
    {
        if(!doWrap_0)
        {
            return length(pa0_1 - ba_1 * clamp(dot(pa0_1, ba_1) / b2_0, 0.0f, 1.0f));
        }
        float _S2 = 1.0f / b2_0;
        float best2_0 = 1.00000001504746622e+30f;
        int oy_0 = -1L;
        for(;;)
        {
            if(oy_0 <= 1L)
            {
            }
            else
            {
                break;
            }
            int ox_0 = -1L;
            for(;;)
            {
                if(ox_0 <= 1L)
                {
                }
                else
                {
                    break;
                }
                float2 pa_0 = pa0_1 + float2(float(ox_0), float(oy_0)) * texDim_0;
                float2 d_0 = pa_0 - ba_1 * clamp(dot(pa_0, ba_1) * _S2, 0.0f, 1.0f);
                float _S3 = min(best2_0, dot(d_0, d_0));
                int _S4 = ox_0 + 1L;
                best2_0 = _S3;
                ox_0 = _S4;
            }
            oy_0 = oy_0 + 1L;
        }
        return sqrt(best2_0);
    }
    return length(pa0_1);
}

float spot_height_profile_0(float d_1, float radius_0, float heightDelta_0, float rimStrength_0)
{
    float u_0 = d_1 / max(radius_0, 1.0f);
    if(u_0 >= 1.3500000238418579f)
    {
        return 0.0f;
    }
    float core_0 = 1.0f - smoothstep(0.0f, 1.0f, u_0);
    float core_1 = core_0 * core_0 * (3.0f - 2.0f * core_0);
    bool _S5;
    if(rimStrength_0 > 9.9999997473787516e-05f)
    {
        _S5 = heightDelta_0 < 0.0f;
    }
    else
    {
        _S5 = false;
    }
    float rim_0;
    if(_S5)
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
    float _S6;
    if((s_0.x) <= 0.040449999272823334f)
    {
        _S6 = lo_0.x;
    }
    else
    {
        _S6 = hi_0.x;
    }
    float _S7;
    if((s_0.y) <= 0.040449999272823334f)
    {
        _S7 = lo_0.y;
    }
    else
    {
        _S7 = hi_0.y;
    }
    float _S8;
    if((s_0.z) <= 0.040449999272823334f)
    {
        _S8 = lo_0.z;
    }
    else
    {
        _S8 = hi_0.z;
    }
    return float3(_S6, _S7, _S8);
}

struct S6kSample_0
{
    float3 albedo_0;
    float roughness_0;
    float3 normalTS_0;
    float ao_0;
    float height_0;
};

S6kSample_0 unpack_s6k_texels_ex_0(float4 t0_0, float4 t1_0, float nr_0, bool linearAlb_0)
{
    S6kSample_0 s_1;
    float3 _S9;
    if(linearAlb_0)
    {
        _S9 = clamp(t0_0.xyz, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }
    else
    {
        _S9 = srgb_to_linear_0(t0_0.xyz);
    }
    s_1.albedo_0 = _S9;
    s_1.roughness_0 = clamp(t0_0.w, 0.045000001788139343f, 0.99000000953674316f);
    float2 nxy_0 = (t1_0.xy * 2.0f - 1.0f) * nr_0;
    s_1.normalTS_0 = normalize(float3(nxy_0.x, nxy_0.y, sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0099999997764825821f))));
    s_1.ao_0 = clamp(t1_0.z, 0.0f, 1.0f);
    s_1.height_0 = clamp(t1_0.w, 0.0f, 1.0f);
    return s_1;
}

float3 km_coating_0(float3 R_sub_0, float3 Kc_0, float3 Sc_0, float dc_0)
{
    float _S10 = max(dc_0, 0.0f);
    if(_S10 <= 9.9999997473787516e-06f)
    {
        return clamp(R_sub_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }
    float3 _S11 = max(Sc_0, float3(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float3 _S12 = float3(1.0f, 1.0f, 1.0f);
    float3 _S13 = float3(0.0f, 0.0f, 0.0f);
    float3 a_1 = _S12 + max(Kc_0, _S13) / _S11;
    float3 b_1 = sqrt(max(a_1 * a_1 - _S12, float3(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    float3 ex_0 = exp(-2.0f * b_1 * _S11 * _S10);
    float3 _S14 = max(_S12 - ex_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    float3 one_p_ex_0 = _S12 + ex_0;
    return clamp(((_S12 - R_sub_0 * a_1) * _S14 + R_sub_0 * b_1 * one_p_ex_0) / max((a_1 - R_sub_0) * _S14 + b_1 * one_p_ex_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S13, _S12);
}

float3 lekner_dorf_wet_0(float3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, float3 kappa_w_0, float h_film_0)
{
    float W_0 = clamp(W_in_0, 0.0f, 1.0f);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);
    float3 _S15 = float3(0.0f, 0.0f, 0.0f);
    float3 _S16 = float3(1.0f, 1.0f, 1.0f);
    float3 R0_0 = clamp(R_dry_0, _S15, _S16);
    return clamp((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0) * R0_0 / max(_S16 - r_i_0 * R0_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(-2.0f * max(kappa_w_0, _S15) * max(h_film_0, 0.0f) * W_0), _S15, R0_0);
}

struct S6kLiveParams_0
{
    float4 wetPatinaWearRgh_0;
    float4 coatKcDepth_0;
    float4 coatScMeanRgh_0;
    float4 meanAlbNonTile_0;
};

S6kSample_0 apply_s6k_living_material_0(S6kSample_0 m_0, S6kLiveParams_0 lp_0, float worldUpDot_0)
{
    S6kSample_0 o_0 = m_0;
    float wear_0 = clamp(lp_0.wetPatinaWearRgh_0.z, 0.0f, 1.0f);
    if(wear_0 > 9.9999997473787516e-05f)
    {
        float wMask_0 = wear_0 * (smoothstep(0.55000001192092896f, 0.89999997615814209f, o_0.height_0) * smoothstep(0.60000002384185791f, 0.92000001668930054f, o_0.ao_0));
        o_0.albedo_0 = clamp(o_0.albedo_0 * (1.0f + 0.25f * wMask_0), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
        o_0.roughness_0 = clamp(o_0.roughness_0 - 0.23999999463558197f * wMask_0, 0.045000001788139343f, 0.98000001907348633f);
    }
    float pat_0 = clamp(lp_0.wetPatinaWearRgh_0.y, 0.0f, 1.0f);
    if(pat_0 > 9.9999997473787516e-05f)
    {
        float dCoat_0 = pat_0 * max(lp_0.coatKcDepth_0.w, 0.5f) * smoothstep(0.2199999988079071f, 0.85000002384185791f, ((1.0f - smoothstep(0.15999999642372131f, 0.56000000238418579f, o_0.height_0)) * 0.64999997615814209f + (1.0f - smoothstep(0.30000001192092896f, 0.86000001430511475f, o_0.ao_0)) * 0.85000002384185791f) * (0.5f + 0.5f * max(worldUpDot_0, 0.0f)));
        o_0.albedo_0 = km_coating_0(o_0.albedo_0, lp_0.coatKcDepth_0.xyz, lp_0.coatScMeanRgh_0.xyz, dCoat_0);
        o_0.roughness_0 = clamp(lerp(o_0.roughness_0, 0.87999999523162842f, clamp(dCoat_0 * 0.75f, 0.0f, 0.85000002384185791f)), 0.045000001788139343f, 0.98000001907348633f);
    }
    float w_0 = clamp(lp_0.wetPatinaWearRgh_0.x, 0.0f, 1.0f);
    if(w_0 > 9.9999997473787516e-05f)
    {
        float w_pore_0 = clamp(w_0 * (1.3500000238418579f - 0.5f * o_0.height_0), 0.0f, 1.0f);
        o_0.albedo_0 = lerp(o_0.albedo_0, lekner_dorf_wet_0(o_0.albedo_0, w_pore_0, 0.020059000700712204f, 0.57999998331069946f, float3(0.029999999329447746f, 0.05000000074505806f, 0.10000000149011612f), 0.15000000596046448f), (float3)smoothstep(0.0f, 0.34999999403953552f, w_pore_0));
        float _S17 = max(smoothstep(0.18000000715255737f, 0.92000001668930054f, w_pore_0) * 0.55000001192092896f, smoothstep(o_0.height_0 - 0.039999999105930328f, o_0.height_0 + 0.039999999105930328f, 0.85000002384185791f * w_0 * w_0));
        o_0.roughness_0 = clamp(lerp(o_0.roughness_0, 0.028000000864267349f, _S17), 0.02500000037252903f, 0.98000001907348633f);
        float2 nFlat_0 = lerp(o_0.normalTS_0.xy, float2(0.0f, 0.0f), (float2)_S17);
        o_0.normalTS_0 = normalize(float3(nFlat_0, sqrt(max(1.0f - dot(nFlat_0, nFlat_0), 0.0024999999441206455f))));
        o_0.ao_0 = lerp(o_0.ao_0, 1.0f - (1.0f - o_0.ao_0) * 0.64999997615814209f, _S17);
    }
    o_0.roughness_0 = clamp(o_0.roughness_0 + lp_0.wetPatinaWearRgh_0.w, 0.02500000037252903f, 0.98000001907348633f);
    return o_0;
}

float3 linear_to_srgb_0(float3 c_in_0)
{
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;
    float _S18;
    if((c_0.x) <= 0.0031308000907301903f)
    {
        _S18 = lo_1.x;
    }
    else
    {
        _S18 = hi_1.x;
    }
    float _S19;
    if((c_0.y) <= 0.0031308000907301903f)
    {
        _S19 = lo_1.y;
    }
    else
    {
        _S19 = hi_1.y;
    }
    float _S20;
    if((c_0.z) <= 0.0031308000907301903f)
    {
        _S20 = lo_1.z;
    }
    else
    {
        _S20 = hi_1.z;
    }
    return float3(_S18, _S19, _S20);
}

[numthreads(8, 8, 1)]
void cs_spot_edit(uint3 gid_0 : SV_DispatchThreadID)
{
    uint dirtyX_0 = uint(max(u_live_0.p3_0.x, 0.0f));
    uint dirtyY_0 = uint(max(u_live_0.p3_0.y, 0.0f));
    uint dirtyH_0 = uint(max(u_live_0.p3_0.w, 0.0f));
    bool _S21;
    if((gid_0.x) >= uint(max(u_live_0.p3_0.z, 0.0f)))
    {
        _S21 = true;
    }
    else
    {
        _S21 = (gid_0.y) >= dirtyH_0;
    }
    if(_S21)
    {
        return;
    }
    uint texW_0 = uint(max(u_live_0.p4_0.x, 1.0f));
    uint texH_0 = uint(max(u_live_0.p4_0.y, 1.0f));
    uint px_0 = dirtyX_0 + gid_0.x;
    uint py_0 = dirtyY_0 + gid_0.y;
    if(px_0 >= texW_0)
    {
        _S21 = true;
    }
    else
    {
        _S21 = py_0 >= texH_0;
    }
    if(_S21)
    {
        return;
    }
    bool doWrap_1 = (u_live_0.p4_0.z) > 0.5f;
    float2 texDim_1 = float2(float(texW_0), float(texH_0));
    float2 pos_0 = float2(float(px_0) + 0.5f, float(py_0) + 0.5f);
    float2 a_2 = u_live_0.p0_0.xy;
    float2 b_2 = u_live_0.p0_0.zw;
    float _S22 = max(u_live_0.p1_0.x, 1.0f);
    float heightDelta_1 = u_live_0.p1_0.y;
    float wetAmt_0 = clamp(u_live_0.p1_0.z, 0.0f, 1.0f);
    float patAmt_0 = clamp(u_live_0.p1_0.w, 0.0f, 1.0f);
    float wearAmt_0 = clamp(u_live_0.p2_0.x, 0.0f, 1.0f);
    float rimStr_0 = clamp(u_live_0.p2_0.y, 0.0f, 1.0f);
    float _S23 = max(u_live_0.p2_0.z, 0.0f);
    float isCap_0 = u_live_0.p2_0.w;
    float dC_0 = spot_signed_dist_0(pos_0, a_2, b_2, isCap_0, texDim_1, doWrap_1);
    float u_1 = dC_0 / _S22;
    int3 _S24 = int3(int(px_0), int(py_0), int(0));
    float4 t0_1 = inTex0_0.Load(_S24);
    float4 t1_1 = inTex1_0.Load(_S24);
    if(u_1 >= 1.3799999952316284f)
    {
        outTex0_0[gid_0.xy] = t0_1;
        outTex1_0[gid_0.xy] = t1_1;
        return;
    }
    float dhC_0 = spot_height_profile_0(dC_0, _S22, heightDelta_1, rimStr_0);
    float wetMask_0 = 1.0f - smoothstep(0.15000000596046448f, 1.0499999523162842f, u_1);
    float wetMask_1 = wetMask_0 * wetMask_0 * (3.0f - 2.0f * wetMask_0);
    float nr_1;
    if((u_live_0.p4_0.w) > 0.0f)
    {
        nr_1 = clamp(u_live_0.p4_0.w, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_1 = 1.0f;
    }
    bool linearAlb_1 = (u_live_0.p7_0.x) >= 0.5f;
    S6kSample_0 s_2 = unpack_s6k_texels_ex_0(t0_1, t1_1, nr_1, linearAlb_1);
    s_2.height_0 = clamp(s_2.height_0 + dhC_0, 0.0f, 1.0f);
    if(dhC_0 < -9.9999997473787516e-05f)
    {
        s_2.ao_0 = clamp(s_2.ao_0 * (1.0f + dhC_0 * 0.44999998807907104f), 0.11999999731779099f, 1.0f);
    }
    if((abs(heightDelta_1)) > 9.9999997473787516e-06f)
    {
        _S21 = _S23 > 9.9999997473787516e-06f;
    }
    else
    {
        _S21 = false;
    }
    float2 nEnc_0;
    if(_S21)
    {
        float2 _S25 = float2(1.0f, 0.0f);
        float2 _S26 = float2(0.0f, 1.0f);
        float2 nxy_1 = s_2.normalTS_0.xy + float2(- ((spot_height_profile_0(spot_signed_dist_0(pos_0 + _S25, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S22, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S25, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S22, heightDelta_1, rimStr_0)) * 0.5f), (spot_height_profile_0(spot_signed_dist_0(pos_0 + _S26, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S22, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S26, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S22, heightDelta_1, rimStr_0)) * 0.5f) * (_S23 * _S22 * 0.34999999403953552f);
        float l_0 = length(nxy_1);
        if(l_0 > 0.93999999761581421f)
        {
            nEnc_0 = nxy_1 * (0.93999999761581421f / max(l_0, 9.99999997475242708e-07f));
        }
        else
        {
            nEnc_0 = nxy_1;
        }
        s_2.normalTS_0 = normalize(float3(nEnc_0, sqrt(max(1.0f - dot(nEnc_0, nEnc_0), 0.0099999997764825821f))));
    }
    float rghBias_0 = u_live_0.p6_0.w;
    if(wetMask_1 > 9.9999997473787516e-05f)
    {
        if(wetAmt_0 > 9.9999997473787516e-05f)
        {
            _S21 = true;
        }
        else
        {
            _S21 = patAmt_0 > 9.9999997473787516e-05f;
        }
        if(_S21)
        {
            _S21 = true;
        }
        else
        {
            _S21 = wearAmt_0 > 9.9999997473787516e-05f;
        }
        if(_S21)
        {
            _S21 = true;
        }
        else
        {
            _S21 = (abs(rghBias_0)) > 9.9999997473787516e-06f;
        }
    }
    else
    {
        _S21 = false;
    }
    if(_S21)
    {
        S6kLiveParams_0 lp_1;
        lp_1.wetPatinaWearRgh_0 = float4(wetAmt_0 * wetMask_1, patAmt_0 * wetMask_1, wearAmt_0 * wetMask_1, rghBias_0 * wetMask_1);
        lp_1.coatKcDepth_0 = u_live_0.p5_0;
        lp_1.coatScMeanRgh_0 = float4(u_live_0.p6_0.xyz, 0.64999997615814209f);
        lp_1.meanAlbNonTile_0 = float4(0.30000001192092896f, 0.30000001192092896f, 0.30000001192092896f, 0.0f);
        s_2 = apply_s6k_living_material_0(s_2, lp_1, 0.89999997615814209f);
    }
    float3 albOut_0;
    if(linearAlb_1)
    {
        albOut_0 = clamp(s_2.albedo_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }
    else
    {
        albOut_0 = linear_to_srgb_0(s_2.albedo_0);
    }
    if(nr_1 < 0.99989998340606689f)
    {
        nEnc_0 = clamp(s_2.normalTS_0.xy / nr_1, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));
    }
    else
    {
        nEnc_0 = s_2.normalTS_0.xy;
    }
    outTex0_0[gid_0.xy] = float4(albOut_0, s_2.roughness_0);
    outTex1_0[gid_0.xy] = float4(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, s_2.ao_0, s_2.height_0);
    return;
}

