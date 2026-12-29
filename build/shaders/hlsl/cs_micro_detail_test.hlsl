#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct MicroDetailBatchMeta_0
{
    uint4 countPad_0;
};

cbuffer u_mdMeta_0 : register(b0)
{
    MicroDetailBatchMeta_0 u_mdMeta_0;
}
struct MicroDetailTestCase_0
{
    float4 ab_0;
    float4 params0_0;
    float4 params1_0;
    float4 c0_0;
    float4 cE_0;
    float4 cW_0;
    float4 cS_0;
    float4 cN_0;
    float4 baseNrmRgh_0;
    float4 masks_0;
    int4 cTexPad_0;
    float4 fTexPad_0;
    uint4 sizeSeed_0;
};

StructuredBuffer<MicroDetailTestCase_0 > inCases_0 : register(t0);

struct MicroDetailTestResult_0
{
    float4 fp_0;
    float4 nrmRgh_0;
    float4 aux_0;
};

RWStructuredBuffer<MicroDetailTestResult_0 > outResults_0 : register(u0);

uint2 s6k_md_aniso_shift_0(uint mode_0, float4 params1_1)
{
    if(mode_0 != 2U)
    {
        return uint2(0U, 0U);
    }
    float r_0 = params1_1.y;
    uint rShift_0;
    if(r_0 >= 6.0f)
    {
        rShift_0 = 3U;
    }
    else
    {
        if(r_0 >= 3.0f)
        {
            rShift_0 = 2U;
        }
        else
        {
            if(r_0 >= 1.5f)
            {
                rShift_0 = 1U;
            }
            else
            {
                rShift_0 = 0U;
            }
        }
    }
    uint2 _S1;
    if((params1_1.z) < 0.78539818525314331f)
    {
        _S1 = uint2(rShift_0, 0U);
    }
    else
    {
        _S1 = uint2(0U, rShift_0);
    }
    return _S1;
}

float s6k_md_sigma_max_0(float2 a_0, float2 b_0)
{
    float g00_0 = dot(a_0, a_0);
    float g11_0 = dot(b_0, b_0);
    float g01_0 = dot(a_0, b_0);
    float df_0 = g00_0 - g11_0;
    return sqrt(max(0.5f * (g00_0 + g11_0 + sqrt(max(df_0 * df_0 + 4.0f * g01_0 * g01_0, 0.0f))), 0.0f));
}

float4 s6k_md_footprint_0(float2 a_1, float2 b_1, float4 params0_1, float4 params1_2)
{
    uint mode_1 = uint(round(max(params0_1.x, 0.0f)));
    float strength_0 = params0_1.y;
    float g00_1 = dot(a_1, a_1);
    float g11_1 = dot(b_1, b_1);
    float g01_1 = dot(a_1, b_1);
    float trace_0 = g00_1 + g11_1;
    float diff_0 = g00_1 - g11_1;
    float rhoJ_0 = sqrt(max(0.5f * (trace_0 + sqrt(max(diff_0 * diff_0 + 4.0f * g01_1 * g01_1, 0.0f))), 0.0f));
    float _S2 = a_1.x;
    float _S3 = b_1.y;
    float _S4 = a_1.y;
    float _S5 = b_1.x;
    float det_0 = _S2 * _S3 - _S4 * _S5;
    bool validFootprint_0;
    if(rhoJ_0 > 9.9999997473787516e-06f)
    {
        validFootprint_0 = trace_0 > 1.00000001335143196e-10f;
    }
    else
    {
        validFootprint_0 = false;
    }
    if(validFootprint_0)
    {
        validFootprint_0 = (abs(det_0)) > (9.9999997473787516e-05f * trace_0);
    }
    else
    {
        validFootprint_0 = false;
    }
    uint2 shifts_0 = s6k_md_aniso_shift_0(mode_1, params1_2);
    float invRx_0 = 1.0f / float(1U << (shifts_0.x));
    float invRy_0 = 1.0f / float(1U << (shifts_0.y));
    float rhoAJ_0 = s6k_md_sigma_max_0(float2(_S2 * invRx_0, _S4 * invRy_0), float2(_S5 * invRx_0, _S3 * invRy_0));
    float M_0;
    if(validFootprint_0)
    {
        M_0 = 1.0f / max(rhoJ_0, 9.9999997473787516e-06f);
    }
    else
    {
        M_0 = 0.0f;
    }
    float _S6 = max(params1_2.w, 4.0f);
    if(validFootprint_0)
    {
        validFootprint_0 = mode_1 != 0U;
    }
    else
    {
        validFootprint_0 = false;
    }
    if(validFootprint_0)
    {
        validFootprint_0 = strength_0 > 0.0f;
    }
    else
    {
        validFootprint_0 = false;
    }
    if(validFootprint_0)
    {
        validFootprint_0 = M_0 > _S6;
    }
    else
    {
        validFootprint_0 = false;
    }
    float gate_0;
    if(validFootprint_0)
    {
        gate_0 = smoothstep(_S6, 2.0f * _S6, M_0);
    }
    else
    {
        gate_0 = 0.0f;
    }
    return float4(M_0, rhoJ_0, rhoAJ_0, gate_0);
}

float s6k_md_edge_mask_0(float4 c0_1, float4 cE_1, float4 cW_1, float4 cS_1, float4 cN_1)
{
    float _S7 = max(max(length(cE_1 - c0_1), length(c0_1 - cW_1)), length(cE_1 - cW_1));
    float _S8 = max(max(length(cS_1 - c0_1), length(c0_1 - cN_1)), length(cS_1 - cN_1));
    return 1.0f - smoothstep(0.10000000149011612f, 0.30000001192092896f, sqrt(_S7 * _S7 + _S8 * _S8));
}

uint s6k_md_pmod_0(int c_0, uint p_0)
{
    int ip_0 = int(max(p_0, 1U));
    int r_1 = c_0 % ip_0;
    int _S9;
    if(r_1 < int(0))
    {
        _S9 = r_1 + ip_0;
    }
    else
    {
        _S9 = r_1;
    }
    return uint(_S9);
}

uint s6k_md_hash3_0(uint x_0, uint y_0, uint z_0)
{
    uint h_0 = x_0 * 374761393U + y_0 * 668265263U + z_0 * 2246822519U + 3266489917U;
    uint h_1 = (h_0 ^ (h_0 >> 13U)) * 1274126177U;
    return h_1 ^ (h_1 >> 16U);
}

float2 s6k_md_grad_0(uint h_2)
{
    switch(h_2 & 15U)
    {
    case 0U:
        {
            return float2(1.0f, 0.0f);
        }
    case 1U:
        {
            return float2(0.92387950420379639f, 0.38268342614173889f);
        }
    case 2U:
        {
            return float2(0.70710676908493042f, 0.70710676908493042f);
        }
    case 3U:
        {
            return float2(0.38268342614173889f, 0.92387950420379639f);
        }
    case 4U:
        {
            return float2(0.0f, 1.0f);
        }
    case 5U:
        {
            return float2(-0.38268342614173889f, 0.92387950420379639f);
        }
    case 6U:
        {
            return float2(-0.70710676908493042f, 0.70710676908493042f);
        }
    case 7U:
        {
            return float2(-0.92387950420379639f, 0.38268342614173889f);
        }
    case 8U:
        {
            return float2(-1.0f, 0.0f);
        }
    case 9U:
        {
            return float2(-0.92387950420379639f, -0.38268342614173889f);
        }
    case 10U:
        {
            return float2(-0.70710676908493042f, -0.70710676908493042f);
        }
    case 11U:
        {
            return float2(-0.38268342614173889f, -0.92387950420379639f);
        }
    case 12U:
        {
            return float2(0.0f, -1.0f);
        }
    case 13U:
        {
            return float2(0.38268342614173889f, -0.92387950420379639f);
        }
    case 14U:
        {
            return float2(0.70710676908493042f, -0.70710676908493042f);
        }
    default:
        {
            return float2(0.92387950420379639f, -0.38268342614173889f);
        }
    }
}

float3 s6k_md_noise_band_0(int2 cTex_0, float2 fTex_0, uint2 bakedSize_0, uint isClamp_0, uint seed_0, int j_0, uint2 shifts_1)
{
    int shX_0 = j_0 - int(shifts_1.x);
    int shY_0 = j_0 - int(shifts_1.y);
    bool _S10 = isClamp_0 == 0U;
    int cX_0;
    if(_S10)
    {
        uint _S11 = s6k_md_pmod_0(cTex_0.x, bakedSize_0.x);
        cX_0 = int(_S11);
    }
    else
    {
        cX_0 = cTex_0.x;
    }
    int cY_0;
    if(_S10)
    {
        uint _S12 = s6k_md_pmod_0(cTex_0.y, bakedSize_0.y);
        cY_0 = int(_S12);
    }
    else
    {
        cY_0 = cTex_0.y;
    }
    int cellX_0;
    uint perX_0;
    float fx_0;
    if(shX_0 >= int(0))
    {
        uint uShX_0 = uint(shX_0);
        float sfX_0 = fTex_0.x * float(1U << uShX_0);
        float flX_0 = floor(sfX_0);
        float _S13 = sfX_0 - flX_0;
        uint _S14 = max((bakedSize_0.x) << uShX_0, 1U);
        cellX_0 = int(uint(cX_0) << uShX_0) + int(flX_0);
        perX_0 = _S14;
        fx_0 = _S13;
    }
    else
    {
        uint kX_0 = uint(- shX_0);
        uint _S15 = 1U << kX_0;
        float remX_0 = (float(cX_0 & int(_S15 - 1U)) + fTex_0.x) * (1.0f / float(_S15));
        float flX_1 = floor(remX_0);
        float _S16 = remX_0 - flX_1;
        uint _S17 = max((bakedSize_0.x) >> kX_0, 1U);
        cellX_0 = (cX_0 >> int(kX_0)) + int(flX_1);
        perX_0 = _S17;
        fx_0 = _S16;
    }
    int cellY_0;
    uint perY_0;
    float fy_0;
    if(shY_0 >= int(0))
    {
        uint uShY_0 = uint(shY_0);
        float sfY_0 = fTex_0.y * float(1U << uShY_0);
        float flY_0 = floor(sfY_0);
        float _S18 = sfY_0 - flY_0;
        uint _S19 = max((bakedSize_0.y) << uShY_0, 1U);
        cellY_0 = int(uint(cY_0) << uShY_0) + int(flY_0);
        perY_0 = _S19;
        fy_0 = _S18;
    }
    else
    {
        uint kY_0 = uint(- shY_0);
        uint _S20 = 1U << kY_0;
        float remY_0 = (float(cY_0 & int(_S20 - 1U)) + fTex_0.y) * (1.0f / float(_S20));
        float flY_1 = floor(remY_0);
        float _S21 = remY_0 - flY_1;
        uint _S22 = max((bakedSize_0.y) >> kY_0, 1U);
        cellY_0 = (cY_0 >> int(kY_0)) + int(flY_1);
        perY_0 = _S22;
        fy_0 = _S21;
    }
    uint x0_0;
    if(_S10)
    {
        uint _S23 = s6k_md_pmod_0(cellX_0, perX_0);
        x0_0 = _S23;
    }
    else
    {
        x0_0 = uint(cellX_0);
    }
    uint x1_0;
    if(_S10)
    {
        uint _S24 = s6k_md_pmod_0(cellX_0 + 1L, perX_0);
        x1_0 = _S24;
    }
    else
    {
        x1_0 = uint(cellX_0 + 1L);
    }
    uint y0_0;
    if(_S10)
    {
        uint _S25 = s6k_md_pmod_0(cellY_0, perY_0);
        y0_0 = _S25;
    }
    else
    {
        y0_0 = uint(cellY_0);
    }
    uint y1_0;
    if(_S10)
    {
        uint _S26 = s6k_md_pmod_0(cellY_0 + 1L, perY_0);
        y1_0 = _S26;
    }
    else
    {
        y1_0 = uint(cellY_0 + 1L);
    }
    uint bandSeed_0 = seed_0 ^ (uint(j_0 + 1L) * 2654435761U);
    float2 g00_2 = s6k_md_grad_0(s6k_md_hash3_0(x0_0, y0_0, bandSeed_0));
    float2 g10_0 = s6k_md_grad_0(s6k_md_hash3_0(x1_0, y0_0, bandSeed_0));
    float2 g01_2 = s6k_md_grad_0(s6k_md_hash3_0(x0_0, y1_0, bandSeed_0));
    float2 g11_2 = s6k_md_grad_0(s6k_md_hash3_0(x1_0, y1_0, bandSeed_0));
    float n00_0 = dot(g00_2, float2(fx_0, fy_0));
    float _S27 = fx_0 - 1.0f;
    float _S28 = fy_0 - 1.0f;
    float n01_0 = dot(g01_2, float2(fx_0, _S28));
    float ux_0 = fx_0 * fx_0 * fx_0 * (fx_0 * (fx_0 * 6.0f - 15.0f) + 10.0f);
    float uy_0 = fy_0 * fy_0 * fy_0 * (fy_0 * (fy_0 * 6.0f - 15.0f) + 10.0f);
    float dux_0 = 30.0f * fx_0 * fx_0 * _S27 * _S27;
    float _S29 = dot(g10_0, float2(_S27, fy_0)) - n00_0;
    float nx0_0 = n00_0 + ux_0 * _S29;
    float _S30 = dot(g11_2, float2(_S27, _S28)) - n01_0;
    float _S31 = n01_0 + ux_0 * _S30 - nx0_0;
    float _S32 = g00_2.x;
    float dnx0dx_0 = _S32 + ux_0 * (g10_0.x - _S32) + dux_0 * _S29;
    float _S33 = g01_2.x;
    float _S34 = g00_2.y;
    float dnx0dy_0 = _S34 + ux_0 * (g10_0.y - _S34);
    float _S35 = g01_2.y;
    return float3(nx0_0 + uy_0 * _S31, dnx0dx_0 + uy_0 * (_S33 + ux_0 * (g11_2.x - _S33) + dux_0 * _S30 - dnx0dx_0), dnx0dy_0 + uy_0 * (_S35 + ux_0 * (g11_2.y - _S35) - dnx0dy_0) + 30.0f * fy_0 * fy_0 * _S28 * _S28 * _S31) * 1.4142135381698608f;
}

float4 s6k_md_apply_0(int2 cTex_1, float2 fTex_1, uint2 bakedSize_1, uint isClamp_1, uint seed_1, float4 fp_1, float3 baseNrmTS_0, float baseRough_0, float surfaceMask_0, float edgeMask_0, float normalYSign_0, float4 params0_2, float4 params1_3)
{
    uint mode_2 = uint(round(max(params0_2.x, 0.0f)));
    float strength_1 = clamp(params0_2.y, 0.0f, 2.0f);
    float _S36 = max(params0_2.z, 0.0f);
    float _S37 = max(params0_2.w, 0.0f);
    float M_1 = fp_1.x;
    float rhoAJ_1 = fp_1.z;
    float gate_1 = fp_1.w;
    bool _S38;
    if(mode_2 == 0U)
    {
        _S38 = true;
    }
    else
    {
        _S38 = gate_1 <= 0.0f;
    }
    if(_S38)
    {
        _S38 = true;
    }
    else
    {
        _S38 = strength_1 <= 0.0f;
    }
    if(_S38)
    {
        _S38 = true;
    }
    else
    {
        _S38 = surfaceMask_0 <= 0.0f;
    }
    if(_S38)
    {
        _S38 = true;
    }
    else
    {
        _S38 = edgeMask_0 <= 0.0f;
    }
    if(_S38)
    {
        return float4(baseNrmTS_0, baseRough_0);
    }
    float rghMask_0;
    if(mode_2 == 3U)
    {
        rghMask_0 = 1.0f;
    }
    else
    {
        rghMask_0 = smoothstep(0.14000000059604645f, 0.44999998807907104f, baseRough_0);
    }
    float finalMask_0 = gate_1 * clamp(surfaceMask_0, 0.0f, 1.0f) * clamp(edgeMask_0, 0.0f, 1.0f) * rghMask_0 * strength_1;
    if(finalMask_0 <= 9.99999997475242708e-07f)
    {
        return float4(baseNrmTS_0, baseRough_0);
    }
    float _S39 = min(log2(0.125f / max(rhoAJ_1, 9.99999997475242708e-07f)), 9.0f);
    float kf_0 = floor(_S39);
    int k_0 = int(kf_0);
    float t_0 = _S39 - kf_0;
    float omt_0 = 1.0f - t_0;
    float3 wRaw_0 = float3(0.5f * omt_0 * omt_0, 0.5f + t_0 - t_0 * t_0, 0.5f * t_0 * t_0);
    float3 wNorm_0 = wRaw_0 / max(length(wRaw_0), 9.99999997475242708e-07f);
    int j0_0 = k_0 - 1L;
    int j2_0 = k_0 + 1L;
    bool _S40 = j0_0 >= int(0);
    float b0_0;
    if(_S40)
    {
        b0_0 = wNorm_0.x;
    }
    else
    {
        b0_0 = 0.0f;
    }
    bool _S41 = k_0 >= int(0);
    float b1_0;
    if(_S41)
    {
        b1_0 = wNorm_0.y;
    }
    else
    {
        b1_0 = 0.0f;
    }
    bool _S42 = j2_0 >= int(0);
    float b2_0;
    if(_S42)
    {
        b2_0 = wNorm_0.z;
    }
    else
    {
        b2_0 = 0.0f;
    }
    float anchor_0;
    if(mode_2 == 1U)
    {
        anchor_0 = 0.30000001192092896f * (1.0f - smoothstep(128.0f, 256.0f, M_1));
    }
    else
    {
        anchor_0 = 0.0f;
    }
    float a2_0 = anchor_0 * anchor_0;
    float _S43 = max(1.0f - a2_0, 0.0f);
    float rem_0 = sqrt(_S43);
    float c0_2;
    if(j0_0 == int(0))
    {
        c0_2 = sqrt(a2_0 + _S43 * b0_0 * b0_0);
    }
    else
    {
        c0_2 = rem_0 * b0_0;
    }
    float c1_0;
    if(k_0 == int(0))
    {
        c1_0 = sqrt(a2_0 + _S43 * b1_0 * b1_0);
    }
    else
    {
        c1_0 = rem_0 * b1_0;
    }
    float c2_0;
    if(j2_0 == int(0))
    {
        c2_0 = sqrt(a2_0 + _S43 * b2_0 * b2_0);
    }
    else
    {
        c2_0 = rem_0 * b2_0;
    }
    uint2 shifts_2 = s6k_md_aniso_shift_0(mode_2, params1_3);
    float invRx_1 = 1.0f / float(1U << (shifts_2.x));
    float invRy_1 = 1.0f / float(1U << (shifts_2.y));
    float2 gradH_0 = float2(0.0f, 0.0f);
    if(_S40)
    {
        _S38 = c0_2 > 9.9999997473787516e-06f;
    }
    else
    {
        _S38 = false;
    }
    float microVal_0;
    float2 gradH_1;
    if(_S38)
    {
        float3 n_0 = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, j0_0, shifts_2);
        float2 _S44 = c0_2 * float2(n_0.y * invRx_1, n_0.z * invRy_1);
        microVal_0 = c0_2 * n_0.x;
        gradH_1 = _S44;
    }
    else
    {
        microVal_0 = 0.0f;
        gradH_1 = gradH_0;
    }
    if(_S41)
    {
        _S38 = c1_0 > 9.9999997473787516e-06f;
    }
    else
    {
        _S38 = false;
    }
    if(_S38)
    {
        float3 n_1 = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, k_0, shifts_2);
        float2 gradH_2 = gradH_1 + c1_0 * float2(n_1.y * invRx_1, n_1.z * invRy_1);
        microVal_0 = microVal_0 + c1_0 * n_1.x;
        gradH_1 = gradH_2;
    }
    else
    {
    }
    if(_S42)
    {
        _S38 = c2_0 > 9.9999997473787516e-06f;
    }
    else
    {
        _S38 = false;
    }
    if(_S38)
    {
        float3 n_2 = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, j2_0, shifts_2);
        float2 gradH_3 = gradH_1 + c2_0 * float2(n_2.y * invRx_1, n_2.z * invRy_1);
        microVal_0 = microVal_0 + c2_0 * n_2.x;
        gradH_1 = gradH_3;
    }
    else
    {
    }
    if(k_0 >= 2L)
    {
        _S38 = anchor_0 > 9.9999997473787516e-05f;
    }
    else
    {
        _S38 = false;
    }
    if(_S38)
    {
        float3 n_3 = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, int(0), shifts_2);
        float microVal_1 = microVal_0 + anchor_0 * n_3.x;
        gradH_1 = gradH_1 + anchor_0 * float2(n_3.y * invRx_1, n_3.z * invRy_1);
        microVal_0 = microVal_1;
    }
    else
    {
    }
    float zRaw_0 = baseNrmTS_0.z;
    return float4(normalize(float3(baseNrmTS_0.xy + float2(- gradH_1.x, - gradH_1.y * normalYSign_0) * (finalMask_0 * _S36) * max(zRaw_0, 9.9999997473787516e-05f), zRaw_0)), baseRough_0 + clamp(microVal_0, -1.0f, 1.0f) * min(_S37 * finalMask_0, max(0.0f, min(baseRough_0 - 0.045000001788139343f, 0.98000001907348633f - baseRough_0))));
}

[numthreads(64, 1, 1)]
void cs_micro_detail_test(uint3 gid_0 : SV_DispatchThreadID)
{
    uint idx_0 = gid_0.x;
    if(idx_0 >= (u_mdMeta_0.countPad_0.x))
    {
        return;
    }
    float4 _S45 = inCases_0[idx_0].params0_0;
    float4 _S46 = inCases_0[idx_0].params1_0;
    float4 fp_2 = s6k_md_footprint_0(inCases_0[idx_0].ab_0.xy, inCases_0[idx_0].ab_0.zw, inCases_0[idx_0].params0_0, inCases_0[idx_0].params1_0);
    float em_0 = s6k_md_edge_mask_0(inCases_0[idx_0].c0_0, inCases_0[idx_0].cE_0, inCases_0[idx_0].cW_0, inCases_0[idx_0].cS_0, inCases_0[idx_0].cN_0);
    float4 _S47 = inCases_0[idx_0].masks_0;
    float _S48 = inCases_0[idx_0].masks_0.y;
    float effEm_0;
    if(_S48 >= 0.0f)
    {
        effEm_0 = _S48;
    }
    else
    {
        effEm_0 = em_0;
    }
    float4 outNR_0 = s6k_md_apply_0(inCases_0[idx_0].cTexPad_0.xy, inCases_0[idx_0].fTexPad_0.xy, inCases_0[idx_0].sizeSeed_0.xy, inCases_0[idx_0].sizeSeed_0.z, inCases_0[idx_0].sizeSeed_0.w, fp_2, inCases_0[idx_0].baseNrmRgh_0.xyz, inCases_0[idx_0].baseNrmRgh_0.w, _S47.x, effEm_0, _S47.z, _S45, _S46);
    MicroDetailTestResult_0 res_0;
    res_0.fp_0 = fp_2;
    res_0.nrmRgh_0 = outNR_0;
    res_0.aux_0 = float4(em_0, effEm_0, 0.0f, 0.0f);
    outResults_0[idx_0] = res_0;
    return;
}

