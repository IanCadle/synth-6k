#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

Texture2D<float4 > inTex0_0 : register(t0);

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
Texture2D<float4 > inTex1_0 : register(t1);

RWTexture2D<float4 > outTex0_0 : register(u0);

RWTexture2D<float4 > outTex1_0 : register(u1);

float3 srgb_to_linear_0(float3 s_in_0)
{
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = pow(max((s_0 + 0.054999999701976776f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    float3 lo_0 = s_0 / 12.920000076293945f;
    float _S1;
    if((s_0.x) <= 0.040449999272823334f)
    {
        _S1 = lo_0.x;
    }
    else
    {
        _S1 = hi_0.x;
    }
    float _S2;
    if((s_0.y) <= 0.040449999272823334f)
    {
        _S2 = lo_0.y;
    }
    else
    {
        _S2 = hi_0.y;
    }
    float _S3;
    if((s_0.z) <= 0.040449999272823334f)
    {
        _S3 = lo_0.z;
    }
    else
    {
        _S3 = hi_0.z;
    }
    return float3(_S1, _S2, _S3);
}

struct S6kSample_0
{
    float3 albedo_0;
    float roughness_0;
    float3 normalTS_0;
    float ao_0;
    float height_0;
};

S6kSample_0 unpack_s6k_texels_0(float4 t0_0, float4 t1_0)
{
    S6kSample_0 s_1;
    s_1.albedo_0 = srgb_to_linear_0(t0_0.xyz);
    s_1.roughness_0 = clamp(t0_0.w, 0.045000001788139343f, 0.99000000953674316f);
    float2 nxy_0 = t1_0.xy * 2.0f - 1.0f;
    s_1.normalTS_0 = normalize(float3(nxy_0.x, nxy_0.y, sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0024999999441206455f))));
    s_1.ao_0 = clamp(t1_0.z, 0.0f, 1.0f);
    s_1.height_0 = clamp(t1_0.w, 0.0f, 1.0f);
    return s_1;
}

float3 km_coating_0(float3 R_sub_0, float3 Kc_0, float3 Sc_0, float dc_0)
{
    float _S4 = max(dc_0, 0.0f);
    if(_S4 <= 9.9999997473787516e-06f)
    {
        return clamp(R_sub_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }
    float3 _S5 = max(Sc_0, float3(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float3 _S6 = float3(1.0f, 1.0f, 1.0f);
    float3 _S7 = float3(0.0f, 0.0f, 0.0f);
    float3 a_0 = _S6 + max(Kc_0, _S7) / _S5;
    float3 b_0 = sqrt(max(a_0 * a_0 - _S6, float3(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    float3 ex_0 = exp(-2.0f * b_0 * _S5 * _S4);
    float3 _S8 = max(_S6 - ex_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    float3 one_p_ex_0 = _S6 + ex_0;
    return clamp(((_S6 - R_sub_0 * a_0) * _S8 + R_sub_0 * b_0 * one_p_ex_0) / max((a_0 - R_sub_0) * _S8 + b_0 * one_p_ex_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S7, _S6);
}

float3 lekner_dorf_wet_0(float3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, float3 kappa_w_0, float h_film_0)
{
    float W_0 = clamp(W_in_0, 0.0f, 1.0f);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);
    float3 _S9 = float3(0.0f, 0.0f, 0.0f);
    float3 _S10 = float3(1.0f, 1.0f, 1.0f);
    float3 R0_0 = clamp(R_dry_0, _S9, _S10);
    return clamp((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0) * R0_0 / max(_S10 - r_i_0 * R0_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(-2.0f * max(kappa_w_0, _S9) * max(h_film_0, 0.0f) * W_0), _S9, R0_0);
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
        float _S11 = max(smoothstep(0.18000000715255737f, 0.92000001668930054f, w_pore_0) * 0.55000001192092896f, smoothstep(o_0.height_0 - 0.039999999105930328f, o_0.height_0 + 0.039999999105930328f, 0.85000002384185791f * w_0 * w_0));
        o_0.roughness_0 = clamp(lerp(o_0.roughness_0, 0.028000000864267349f, _S11), 0.02500000037252903f, 0.98000001907348633f);
        float2 nFlat_0 = lerp(o_0.normalTS_0.xy, float2(0.0f, 0.0f), (float2)_S11);
        o_0.normalTS_0 = normalize(float3(nFlat_0, sqrt(max(1.0f - dot(nFlat_0, nFlat_0), 0.0024999999441206455f))));
        o_0.ao_0 = lerp(o_0.ao_0, 1.0f - (1.0f - o_0.ao_0) * 0.64999997615814209f, _S11);
    }
    o_0.roughness_0 = clamp(o_0.roughness_0 + lp_0.wetPatinaWearRgh_0.w, 0.02500000037252903f, 0.98000001907348633f);
    return o_0;
}

float3 linear_to_srgb_0(float3 c_in_0)
{
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;
    float _S12;
    if((c_0.x) <= 0.0031308000907301903f)
    {
        _S12 = lo_1.x;
    }
    else
    {
        _S12 = hi_1.x;
    }
    float _S13;
    if((c_0.y) <= 0.0031308000907301903f)
    {
        _S13 = lo_1.y;
    }
    else
    {
        _S13 = hi_1.y;
    }
    float _S14;
    if((c_0.z) <= 0.0031308000907301903f)
    {
        _S14 = lo_1.z;
    }
    else
    {
        _S14 = hi_1.z;
    }
    return float3(_S12, _S13, _S14);
}

[numthreads(8, 8, 1)]
void cs_apply_living_preview(uint3 gid_0 : SV_DispatchThreadID)
{
    uint w_1;
    uint h_0;
    inTex0_0.GetDimensions(w_1, h_0);
    bool _S15;
    if((gid_0.x) >= w_1)
    {
        _S15 = true;
    }
    else
    {
        _S15 = (gid_0.y) >= h_0;
    }
    if(_S15)
    {
        return;
    }
    S6kLiveParams_0 lp_1;
    lp_1.wetPatinaWearRgh_0 = u_live_0.p0_0;
    lp_1.coatKcDepth_0 = u_live_0.p1_0;
    lp_1.coatScMeanRgh_0 = u_live_0.p2_0;
    lp_1.meanAlbNonTile_0 = u_live_0.p3_0;
    S6kSample_0 m_1 = apply_s6k_living_material_0(unpack_s6k_texels_0(inTex0_0.Load(int3(int2(gid_0.xy), int(0))), inTex1_0.Load(int3(int2(gid_0.xy), int(0)))), lp_1, 0.85000002384185791f);
    outTex0_0[gid_0.xy] = float4(linear_to_srgb_0(m_1.albedo_0), m_1.roughness_0);
    outTex1_0[gid_0.xy] = float4(0.5f + 0.5f * m_1.normalTS_0.x, 0.5f + 0.5f * m_1.normalTS_0.y, m_1.ao_0, m_1.height_0);
    return;
}

