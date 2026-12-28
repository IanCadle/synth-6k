#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 87 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_runtime_living.slang"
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


#line 98
cbuffer u_live_0 : register(b0)
{
    S6kLivingUniform_0 u_live_0;
}

#line 99
Texture2D<float4 > inTex0_0 : register(t0);


#line 100
Texture2D<float4 > inTex1_0 : register(t1);


#line 101
RWTexture2D<float4 > outTex0_0 : register(u0);


#line 102
RWTexture2D<float4 > outTex1_0 : register(u1);


#line 128
float spot_signed_dist_0(float2 p_0, float2 a_0, float2 b_0, float isCapsule_0, float2 texDim_0, bool doWrap_0)
{

#line 129
    float2 pa_0 = p_0 - a_0;
    float2 ba_0 = b_0 - a_0;

#line 130
    float2 ba_1;

#line 130
    float2 pa_1;
    if(doWrap_0)
    {

#line 132
        float2 pa_2 = pa_0 - round(pa_0 / texDim_0) * texDim_0;

#line 132
        ba_1 = ba_0 - round(ba_0 / texDim_0) * texDim_0;

#line 132
        pa_1 = pa_2;

#line 131
    }
    else
    {

#line 131
        ba_1 = ba_0;

#line 131
        pa_1 = pa_0;

#line 131
    }

#line 131
    bool _S1;



    if(isCapsule_0 > 0.5f)
    {

#line 135
        _S1 = (dot(ba_1, ba_1)) > 9.9999997473787516e-05f;

#line 135
    }
    else
    {

#line 135
        _S1 = false;

#line 135
    }

#line 135
    if(_S1)
    {
        return length(pa_1 - ba_1 * clamp(dot(pa_1, ba_1) / dot(ba_1, ba_1), 0.0f, 1.0f));
    }
    return length(pa_1);
}

float spot_height_profile_0(float d_0, float radius_0, float heightDelta_0, float rimStrength_0)
{

#line 143
    float u_0 = d_0 / max(radius_0, 1.0f);
    if(u_0 >= 1.3500000238418579f)
    {

#line 144
        return 0.0f;
    }
    float core_0 = 1.0f - smoothstep(0.0f, 1.0f, u_0);
    float core_1 = core_0 * core_0 * (3.0f - 2.0f * core_0);

#line 147
    bool _S2;

    if(rimStrength_0 > 9.9999997473787516e-05f)
    {

#line 149
        _S2 = heightDelta_0 < 0.0f;

#line 149
    }
    else
    {

#line 149
        _S2 = false;

#line 149
    }

#line 149
    float rim_0;

#line 149
    if(_S2)
    {
        float bell_0 = sin(clamp((u_0 - 0.72000002861022949f) / 0.62999999523162842f, 0.0f, 1.0f) * 3.1415927410125732f);

#line 151
        rim_0 = - heightDelta_0 * rimStrength_0 * bell_0 * bell_0;

#line 149
    }
    else
    {

#line 149
        rim_0 = 0.0f;

#line 149
    }

#line 154
    return heightDelta_0 * core_1 + rim_0;
}


#line 235 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float3 srgb_to_linear_0(float3 s_in_0)
{

#line 236
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = pow(max((s_0 + 0.054999999701976776f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    float3 lo_0 = s_0 / 12.920000076293945f;

#line 238
    float _S3;
    if((s_0.x) <= 0.040449999272823334f)
    {

#line 239
        _S3 = lo_0.x;

#line 239
    }
    else
    {

#line 239
        _S3 = hi_0.x;

#line 239
    }

#line 239
    float _S4;
    if((s_0.y) <= 0.040449999272823334f)
    {

#line 240
        _S4 = lo_0.y;

#line 240
    }
    else
    {

#line 240
        _S4 = hi_0.y;

#line 240
    }

#line 240
    float _S5;
    if((s_0.z) <= 0.040449999272823334f)
    {

#line 241
        _S5 = lo_0.z;

#line 241
    }
    else
    {

#line 241
        _S5 = hi_0.z;

#line 241
    }

#line 239
    return float3(_S3, _S4, _S5);
}


#line 18 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_runtime_living.slang"
struct S6kSample_0
{
    float3 albedo_0;
    float roughness_0;
    float3 normalTS_0;
    float ao_0;
    float height_0;
};


#line 26
S6kSample_0 unpack_s6k_texels_0(float4 t0_0, float4 t1_0)
{

#line 27
    S6kSample_0 s_1;
    s_1.albedo_0 = srgb_to_linear_0(t0_0.xyz);
    s_1.roughness_0 = clamp(t0_0.w, 0.045000001788139343f, 0.99000000953674316f);
    float2 nxy_0 = t1_0.xy * 2.0f - 1.0f;

    s_1.normalTS_0 = normalize(float3(nxy_0.x, nxy_0.y, sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0024999999441206455f))));
    s_1.ao_0 = clamp(t1_0.z, 0.0f, 1.0f);
    s_1.height_0 = clamp(t1_0.w, 0.0f, 1.0f);
    return s_1;
}


#line 181 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float3 km_coating_0(float3 R_sub_0, float3 Kc_0, float3 Sc_0, float dc_0)
{

#line 182
    float _S6 = max(dc_0, 0.0f);
    if(_S6 <= 9.9999997473787516e-06f)
    {

#line 183
        return clamp(R_sub_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }

#line 184
    float3 _S7 = max(Sc_0, float3(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float3 _S8 = float3(1.0f, 1.0f, 1.0f);

#line 185
    float3 _S9 = float3(0.0f, 0.0f, 0.0f);

#line 185
    float3 a_1 = _S8 + max(Kc_0, _S9) / _S7;
    float3 b_1 = sqrt(max(a_1 * a_1 - _S8, float3(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    float3 ex_0 = exp(-2.0f * b_1 * _S7 * _S6);
    float3 _S10 = max(_S8 - ex_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    float3 one_p_ex_0 = _S8 + ex_0;


    return clamp(((_S8 - R_sub_0 * a_1) * _S10 + R_sub_0 * b_1 * one_p_ex_0) / max((a_1 - R_sub_0) * _S10 + b_1 * one_p_ex_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S9, _S8);
}

float3 lekner_dorf_wet_0(float3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, float3 kappa_w_0, float h_film_0)
{

#line 196
    float W_0 = clamp(W_in_0, 0.0f, 1.0f);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);

    float3 _S11 = float3(0.0f, 0.0f, 0.0f);

#line 199
    float3 _S12 = float3(1.0f, 1.0f, 1.0f);

#line 199
    float3 R0_0 = clamp(R_dry_0, _S11, _S12);


    return clamp((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0) * R0_0 / max(_S12 - r_i_0 * R0_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(-2.0f * max(kappa_w_0, _S11) * max(h_film_0, 0.0f) * W_0), _S11, R0_0);
}


#line 11 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_runtime_living.slang"
struct S6kLiveParams_0
{
    float4 wetPatinaWearRgh_0;
    float4 coatKcDepth_0;
    float4 coatScMeanRgh_0;
    float4 meanAlbNonTile_0;
};


#line 39
S6kSample_0 apply_s6k_living_material_0(S6kSample_0 m_0, S6kLiveParams_0 lp_0, float worldUpDot_0)
{

#line 40
    S6kSample_0 o_0 = m_0;


    float wear_0 = clamp(lp_0.wetPatinaWearRgh_0.z, 0.0f, 1.0f);
    if(wear_0 > 9.9999997473787516e-05f)
    {
        float wMask_0 = wear_0 * (smoothstep(0.55000001192092896f, 0.89999997615814209f, o_0.height_0) * smoothstep(0.60000002384185791f, 0.92000001668930054f, o_0.ao_0));
        o_0.albedo_0 = clamp(o_0.albedo_0 * (1.0f + 0.25f * wMask_0), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
        o_0.roughness_0 = clamp(o_0.roughness_0 - 0.23999999463558197f * wMask_0, 0.045000001788139343f, 0.98000001907348633f);

#line 44
    }

#line 52
    float pat_0 = clamp(lp_0.wetPatinaWearRgh_0.y, 0.0f, 1.0f);
    if(pat_0 > 9.9999997473787516e-05f)
    {

        float dCoat_0 = pat_0 * max(lp_0.coatKcDepth_0.w, 0.5f) * smoothstep(0.2199999988079071f, 0.85000002384185791f, (smoothstep(0.56000000238418579f, 0.15999999642372131f, o_0.height_0) * 0.64999997615814209f + smoothstep(0.86000001430511475f, 0.30000001192092896f, o_0.ao_0) * 0.85000002384185791f) * (0.5f + 0.5f * max(worldUpDot_0, 0.0f)));
        o_0.albedo_0 = km_coating_0(o_0.albedo_0, lp_0.coatKcDepth_0.xyz, lp_0.coatScMeanRgh_0.xyz, dCoat_0);
        o_0.roughness_0 = clamp(lerp(o_0.roughness_0, 0.87999999523162842f, clamp(dCoat_0 * 0.75f, 0.0f, 0.85000002384185791f)), 0.045000001788139343f, 0.98000001907348633f);

#line 53
    }

#line 62
    float w_0 = clamp(lp_0.wetPatinaWearRgh_0.x, 0.0f, 1.0f);
    if(w_0 > 9.9999997473787516e-05f)
    {

#line 64
        float w_pore_0 = clamp(w_0 * (1.3500000238418579f - 0.5f * o_0.height_0), 0.0f, 1.0f);

        o_0.albedo_0 = lerp(o_0.albedo_0, lekner_dorf_wet_0(o_0.albedo_0, w_pore_0, 0.020059000700712204f, 0.57999998331069946f, float3(0.029999999329447746f, 0.05000000074505806f, 0.10000000149011612f), 0.15000000596046448f), (float3)smoothstep(0.0f, 0.34999999403953552f, w_pore_0));


        float _S13 = max(smoothstep(0.18000000715255737f, 0.92000001668930054f, w_pore_0) * 0.55000001192092896f, smoothstep(o_0.height_0 - 0.039999999105930328f, o_0.height_0 + 0.039999999105930328f, 0.85000002384185791f * w_0 * w_0));
        o_0.roughness_0 = clamp(lerp(o_0.roughness_0, 0.028000000864267349f, _S13), 0.02500000037252903f, 0.98000001907348633f);
        float2 nFlat_0 = lerp(o_0.normalTS_0.xy, float2(0.0f, 0.0f), (float2)_S13);
        o_0.normalTS_0 = normalize(float3(nFlat_0, sqrt(max(1.0f - dot(nFlat_0, nFlat_0), 0.0024999999441206455f))));
        o_0.ao_0 = lerp(o_0.ao_0, 1.0f - (1.0f - o_0.ao_0) * 0.64999997615814209f, _S13);

#line 63
    }

#line 77
    o_0.roughness_0 = clamp(o_0.roughness_0 + lp_0.wetPatinaWearRgh_0.w, 0.02500000037252903f, 0.98000001907348633f);
    return o_0;
}


#line 226 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float3 linear_to_srgb_0(float3 c_in_0)
{

#line 227
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;

#line 229
    float _S14;
    if((c_0.x) <= 0.0031308000907301903f)
    {

#line 230
        _S14 = lo_1.x;

#line 230
    }
    else
    {

#line 230
        _S14 = hi_1.x;

#line 230
    }

#line 230
    float _S15;
    if((c_0.y) <= 0.0031308000907301903f)
    {

#line 231
        _S15 = lo_1.y;

#line 231
    }
    else
    {

#line 231
        _S15 = hi_1.y;

#line 231
    }

#line 231
    float _S16;
    if((c_0.z) <= 0.0031308000907301903f)
    {

#line 232
        _S16 = lo_1.z;

#line 232
    }
    else
    {

#line 232
        _S16 = hi_1.z;

#line 232
    }

#line 230
    return float3(_S14, _S15, _S16);
}


#line 159 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_runtime_living.slang"
[numthreads(8, 8, 1)]
void cs_spot_edit(uint3 gid_0 : SV_DispatchThreadID)
{

#line 160
    uint dirtyX_0 = uint(max(u_live_0.p3_0.x, 0.0f));
    uint dirtyY_0 = uint(max(u_live_0.p3_0.y, 0.0f));

    uint dirtyH_0 = uint(max(u_live_0.p3_0.w, 0.0f));

#line 163
    bool _S17;
    if((gid_0.x) >= uint(max(u_live_0.p3_0.z, 0.0f)))
    {

#line 164
        _S17 = true;

#line 164
    }
    else
    {

#line 164
        _S17 = (gid_0.y) >= dirtyH_0;

#line 164
    }

#line 164
    if(_S17)
    {

#line 164
        return;
    }
    uint texW_0 = uint(max(u_live_0.p4_0.x, 1.0f));
    uint texH_0 = uint(max(u_live_0.p4_0.y, 1.0f));
    uint px_0 = dirtyX_0 + gid_0.x;
    uint py_0 = dirtyY_0 + gid_0.y;
    if(px_0 >= texW_0)
    {

#line 170
        _S17 = true;

#line 170
    }
    else
    {

#line 170
        _S17 = py_0 >= texH_0;

#line 170
    }

#line 170
    if(_S17)
    {

#line 170
        return;
    }
    bool doWrap_1 = (u_live_0.p4_0.z) > 0.5f;
    float2 texDim_1 = float2(float(texW_0), float(texH_0));
    float2 pos_0 = float2(float(px_0) + 0.5f, float(py_0) + 0.5f);
    float2 a_2 = u_live_0.p0_0.xy;
    float2 b_2 = u_live_0.p0_0.zw;
    float _S18 = max(u_live_0.p1_0.x, 1.0f);
    float heightDelta_1 = u_live_0.p1_0.y;
    float wetAmt_0 = clamp(u_live_0.p1_0.z, 0.0f, 1.0f);
    float patAmt_0 = clamp(u_live_0.p1_0.w, 0.0f, 1.0f);
    float wearAmt_0 = clamp(u_live_0.p2_0.x, 0.0f, 1.0f);
    float rimStr_0 = clamp(u_live_0.p2_0.y, 0.0f, 1.0f);
    float _S19 = max(u_live_0.p2_0.z, 0.0f);
    float isCap_0 = u_live_0.p2_0.w;

    float dC_0 = spot_signed_dist_0(pos_0, a_2, b_2, isCap_0, texDim_1, doWrap_1);
    float u_1 = dC_0 / _S18;
    int3 _S20 = int3(int(px_0), int(py_0), int(0));

#line 188
    float4 t0_1 = inTex0_0.Load(_S20);
    float4 t1_1 = inTex1_0.Load(_S20);

    if(u_1 >= 1.3799999952316284f)
    {

#line 192
        outTex0_0[gid_0.xy] = t0_1;
        outTex1_0[gid_0.xy] = t1_1;
        return;
    }

    float dhC_0 = spot_height_profile_0(dC_0, _S18, heightDelta_1, rimStr_0);
    float wetMask_0 = 1.0f - smoothstep(0.15000000596046448f, 1.0499999523162842f, u_1);
    float wetMask_1 = wetMask_0 * wetMask_0 * (3.0f - 2.0f * wetMask_0);

    S6kSample_0 s_2 = unpack_s6k_texels_0(t0_1, t1_1);
    s_2.height_0 = clamp(s_2.height_0 + dhC_0, 0.0f, 1.0f);
    if(dhC_0 < -9.9999997473787516e-05f)
    {
        s_2.ao_0 = clamp(s_2.ao_0 * (1.0f + dhC_0 * 0.44999998807907104f), 0.11999999731779099f, 1.0f);

#line 203
    }

#line 208
    if((abs(heightDelta_1)) > 9.9999997473787516e-06f)
    {

#line 208
        _S17 = _S19 > 9.9999997473787516e-06f;

#line 208
    }
    else
    {

#line 208
        _S17 = false;

#line 208
    }

#line 208
    if(_S17)
    {

#line 209
        float2 _S21 = float2(1.0f, 0.0f);

        float2 _S22 = float2(0.0f, 1.0f);

#line 216
        float2 nxy_1 = s_2.normalTS_0.xy + float2(- ((spot_height_profile_0(spot_signed_dist_0(pos_0 + _S21, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S18, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S21, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S18, heightDelta_1, rimStr_0)) * 0.5f), - ((spot_height_profile_0(spot_signed_dist_0(pos_0 + _S22, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S18, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S22, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S18, heightDelta_1, rimStr_0)) * 0.5f)) * (_S19 * _S18 * 0.34999999403953552f);
        float l_0 = length(nxy_1);

#line 217
        float2 nxy_2;
        if(l_0 > 0.93999999761581421f)
        {

#line 218
            nxy_2 = nxy_1 * (0.93999999761581421f / max(l_0, 9.99999997475242708e-07f));

#line 218
        }
        else
        {

#line 218
            nxy_2 = nxy_1;

#line 218
        }
        s_2.normalTS_0 = normalize(float3(nxy_2, sqrt(max(1.0f - dot(nxy_2, nxy_2), 0.0024999999441206455f))));

#line 208
    }

#line 222
    if(wetMask_1 > 9.9999997473787516e-05f)
    {

#line 222
        if(wetAmt_0 > 9.9999997473787516e-05f)
        {

#line 222
            _S17 = true;

#line 222
        }
        else
        {

#line 222
            _S17 = patAmt_0 > 9.9999997473787516e-05f;

#line 222
        }

#line 222
        if(_S17)
        {

#line 222
            _S17 = true;

#line 222
        }
        else
        {

#line 222
            _S17 = wearAmt_0 > 9.9999997473787516e-05f;

#line 222
        }

#line 222
    }
    else
    {

#line 222
        _S17 = false;

#line 222
    }

#line 222
    if(_S17)
    {

#line 223
        S6kLiveParams_0 lp_1;
        lp_1.wetPatinaWearRgh_0 = float4(wetAmt_0 * wetMask_1, patAmt_0 * wetMask_1, wearAmt_0 * wetMask_1, u_live_0.p6_0.w * wetMask_1);
        lp_1.coatKcDepth_0 = u_live_0.p5_0;
        lp_1.coatScMeanRgh_0 = float4(u_live_0.p6_0.xyz, 0.64999997615814209f);
        lp_1.meanAlbNonTile_0 = float4(0.30000001192092896f, 0.30000001192092896f, 0.30000001192092896f, 0.0f);
        s_2 = apply_s6k_living_material_0(s_2, lp_1, 0.89999997615814209f);

#line 222
    }

#line 231
    outTex0_0[gid_0.xy] = float4(linear_to_srgb_0(s_2.albedo_0), s_2.roughness_0);
    outTex1_0[gid_0.xy] = float4(0.5f + 0.5f * s_2.normalTS_0.x, 0.5f + 0.5f * s_2.normalTS_0.y, s_2.ao_0, s_2.height_0);
    return;
}

