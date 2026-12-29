#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct BcnExtCfg_0
{
    uint4 dims_0;
    float4 meta_0;
};

cbuffer u_bcn_0 : register(b0)
{
    BcnExtCfg_0 u_bcn_0;
}
Texture2D<float4 > src0_0 : register(t0);

RWStructuredBuffer<uint4 > bcOut0_0 : register(u2);

Texture2D<float4 > src1_0 : register(t1);

RWStructuredBuffer<uint4 > bcOut1_0 : register(u3);

void aniso_sign_align_block_0(inout float4  px_0[16L])
{
    float maxS_0 = -1.0f;
    uint refIdx_0 = 0U;
    uint i_0 = 0U;
    for(;;)
    {
        if(i_0 < 16U)
        {
        }
        else
        {
            break;
        }
        uint _S1 = i_0;
        if((px_0[_S1].z) > maxS_0)
        {
            maxS_0 = px_0[_S1].z;
            refIdx_0 = i_0;
        }
        i_0 = i_0 + 1U;
    }
    if(maxS_0 <= 2.5f)
    {
        return;
    }
    float2 refXY_0 = px_0[refIdx_0].xy;
    float2 _S2 = float2(127.5f, 127.5f);
    float2 _S3 = refXY_0 - _S2;
    i_0 = 0U;
    for(;;)
    {
        if(i_0 < 16U)
        {
        }
        else
        {
            break;
        }
        uint _S4 = i_0;
        if((px_0[_S4].z) <= 2.5f)
        {
            px_0[_S4][int(0)] = refXY_0.x;
            px_0[_S4][1L] = refXY_0.y;
        }
        else
        {
            if((dot(px_0[_S4].xy - _S2, _S3)) < 0.0f)
            {
                px_0[_S4][int(0)] = clamp(255.0f - px_0[_S4].x, 0.0f, 255.0f);
                px_0[_S4][1L] = clamp(255.0f - px_0[_S4].y, 0.0f, 255.0f);
            }
        }
        i_0 = i_0 + 1U;
    }
    return;
}

float bcn_w4_0(uint q_0)
{
    switch(q_0)
    {
    case 0U:
        {
            return 0.0f;
        }
    case 1U:
        {
            return 4.0f;
        }
    case 2U:
        {
            return 9.0f;
        }
    case 3U:
        {
            return 13.0f;
        }
    case 4U:
        {
            return 17.0f;
        }
    case 5U:
        {
            return 21.0f;
        }
    case 6U:
        {
            return 26.0f;
        }
    case 7U:
        {
            return 30.0f;
        }
    case 8U:
        {
            return 34.0f;
        }
    case 9U:
        {
            return 38.0f;
        }
    case 10U:
        {
            return 43.0f;
        }
    case 11U:
        {
            return 47.0f;
        }
    case 12U:
        {
            return 51.0f;
        }
    case 13U:
        {
            return 55.0f;
        }
    case 14U:
        {
            return 60.0f;
        }
    default:
        {
            return 64.0f;
        }
    }
}

void or_word_0(inout uint4 w_0, uint idx_0, uint val_0)
{
    if(idx_0 == 0U)
    {
        w_0[int(0)] = (w_0[int(0)]) | val_0;
    }
    else
    {
        if(idx_0 == 1U)
        {
            w_0[1L] = (w_0[1L]) | val_0;
        }
        else
        {
            if(idx_0 == 2U)
            {
                w_0[2L] = (w_0[2L]) | val_0;
            }
            else
            {
                w_0[3L] = (w_0[3L]) | val_0;
            }
        }
    }
    return;
}

void put_bits_0(inout uint4 w_1, inout uint pos_0, uint val_1, uint nbits_0)
{
    uint wi_0 = pos_0 >> 5U;
    uint bo_0 = pos_0 & 31U;
    uint v_0 = val_1 & ((1U << nbits_0) - 1U);
    or_word_0(w_1, wi_0, v_0 << bo_0);
    if((bo_0 + nbits_0) > 32U)
    {
        or_word_0(w_1, wi_0 + 1U, v_0 >> (32U - bo_0));
    }
    pos_0 = pos_0 + nbits_0;
    return;
}

struct Bc7Cand_0
{
    uint4 bits_0;
    float err_0;
};

Bc7Cand_0 encode_bc7_mode6_0(inout float4  px_1[16L], float4 chW_0)
{
    float4 acc_0;
    uint qLo_0;
    float4 _S5 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    uint i_1 = 0U;
    float4 mu_0 = _S5;
    for(;;)
    {
        if(i_1 < 16U)
        {
        }
        else
        {
            break;
        }
        float4 mu_1 = mu_0 + px_1[i_1];
        i_1 = i_1 + 1U;
        mu_0 = mu_1;
    }
    float4 mu_2 = mu_0 * 0.0625f;
    float dSeedLen2_0 = 0.0f;
    float4 dSeed_0 = _S5;
    i_1 = 0U;
    for(;;)
    {
        if(i_1 < 16U)
        {
        }
        else
        {
            break;
        }
        float4 d_0 = (px_1[i_1] - mu_2) * chW_0;
        float dl2_0 = dot(d_0, d_0);
        if(dl2_0 > dSeedLen2_0)
        {
            dSeedLen2_0 = dl2_0;
            dSeed_0 = d_0;
        }
        i_1 = i_1 + 1U;
    }
    float4 dir_0;
    if(dSeedLen2_0 > 9.99999997475242708e-07f)
    {
        dir_0 = dSeed_0 * rsqrt(dSeedLen2_0);
    }
    else
    {
        dir_0 = float4(0.5f, 0.5f, 0.5f, 0.5f);
    }
    float4 dir_1 = dir_0;
    uint it_0 = 0U;
    for(;;)
    {
        if(it_0 < 3U)
        {
        }
        else
        {
            break;
        }
        i_1 = 0U;
        acc_0 = _S5;
        for(;;)
        {
            if(i_1 < 16U)
            {
            }
            else
            {
                break;
            }
            float4 d_1 = (px_1[i_1] - mu_2) * chW_0;
            float4 acc_1 = acc_0 + d_1 * dot(d_1, dir_1);
            i_1 = i_1 + 1U;
            acc_0 = acc_1;
        }
        float l2_0 = dot(acc_0, acc_0);
        if(l2_0 > 9.99999997475242708e-07f)
        {
            dir_1 = acc_0 * rsqrt(l2_0);
        }
        else
        {
            dir_1 = dir_0;
        }
        it_0 = it_0 + 1U;
    }
    float tMin_0 = 1.0e+09f;
    float tMax_0 = -1.0e+09f;
    i_1 = 0U;
    for(;;)
    {
        if(i_1 < 16U)
        {
        }
        else
        {
            break;
        }
        float t_0 = dot((px_1[i_1] - mu_2) * chW_0, dir_1);
        float _S6 = min(tMin_0, t_0);
        float _S7 = max(tMax_0, t_0);
        uint _S8 = i_1 + 1U;
        tMin_0 = _S6;
        tMax_0 = _S7;
        i_1 = _S8;
    }
    float4 invW_0 = float4(1.0f, 1.0f, 1.0f, 1.0f) / max(chW_0, float4(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float4 _S9 = float4(255.0f, 255.0f, 255.0f, 255.0f);
    float4 ep0_0 = clamp(mu_2 + dir_1 * tMin_0 * invW_0, _S5, _S9);
    float4 ep1_0 = clamp(mu_2 + dir_1 * tMax_0 * invW_0, _S5, _S9);
    float4 dSpan_0 = (ep1_0 - ep0_0) * chW_0;
    float dLen2_0 = dot(dSpan_0, dSpan_0);
    float4 ep0_1;
    float4 ep1_1;
    float bestErr_0;
    float totErr_0;
    float u_0;
    if(dLen2_0 > 9.9999997473787516e-05f)
    {
        i_1 = 0U;
        bestErr_0 = 0.0f;
        totErr_0 = 0.0f;
        u_0 = 0.0f;
        acc_0 = _S5;
        float4 b1_0 = _S5;
        for(;;)
        {
            if(i_1 < 16U)
            {
            }
            else
            {
                break;
            }
            float w_2 = bcn_w4_0(uint(round(clamp(dot((px_1[i_1] - ep0_0) * chW_0, dSpan_0) / dLen2_0, 0.0f, 1.0f) * 15.0f))) * 0.015625f;
            float omw_0 = 1.0f - w_2;
            float a00_0 = bestErr_0 + omw_0 * omw_0;
            float a01_0 = totErr_0 + omw_0 * w_2;
            float a11_0 = u_0 + w_2 * w_2;
            float4 b0_0 = acc_0 + omw_0 * px_1[i_1];
            float4 b1_1 = b1_0 + w_2 * px_1[i_1];
            i_1 = i_1 + 1U;
            bestErr_0 = a00_0;
            totErr_0 = a01_0;
            u_0 = a11_0;
            acc_0 = b0_0;
            b1_0 = b1_1;
        }
        float det_0 = bestErr_0 * u_0 - totErr_0 * totErr_0;
        if(det_0 > 9.9999997473787516e-05f)
        {
            float invD_0 = 1.0f / det_0;
            float4 _S10 = clamp((bestErr_0 * b1_0 - totErr_0 * acc_0) * invD_0, _S5, _S9);
            ep0_1 = clamp((u_0 * acc_0 - totErr_0 * b1_0) * invD_0, _S5, _S9);
            ep1_1 = _S10;
        }
        else
        {
            ep0_1 = ep0_0;
            ep1_1 = ep1_0;
        }
    }
    else
    {
        ep0_1 = ep0_0;
        ep1_1 = ep1_0;
    }
    uint4 _S11 = uint4(0U, 0U, 0U, 0U);
    uint  bestIdx_0[16L];
    i_1 = 0U;
    for(;;)
    {
        if(i_1 < 16U)
        {
        }
        else
        {
            break;
        }
        bestIdx_0[i_1] = 0U;
        i_1 = i_1 + 1U;
    }
    bestErr_0 = 1.00000001504746622e+30f;
    uint4 bestE0_0 = _S11;
    uint4 bestE1_0 = _S11;
    uint bestP0_0 = 0U;
    uint bestP1_0 = 0U;
    uint pBits_0 = 0U;
    for(;;)
    {
        if(pBits_0 < 4U)
        {
        }
        else
        {
            break;
        }
        uint p0_0 = pBits_0 & 1U;
        uint p1_0 = (pBits_0 >> 1U) & 1U;
        float4 _S12 = float4(127.0f, 127.0f, 127.0f, 127.0f);
        uint4 _S13 = uint4(clamp(floor((ep0_1 - float(p0_0)) * 0.5f + 0.5f), _S5, _S12));
        uint4 _S14 = uint4(clamp(floor((ep1_1 - float(p1_0)) * 0.5f + 0.5f), _S5, _S12));
        float4 _S15 = float4((_S13 << 1U) | p0_0);
        float4 _S16 = float4((_S14 << 1U) | p1_0);
        float4 span_0 = (_S16 - _S15) * chW_0;
        float _S17 = dot(span_0, span_0);
        uint  curIdx_0[16L];
        i_1 = 0U;
        totErr_0 = 0.0f;
        for(;;)
        {
            if(i_1 < 16U)
            {
            }
            else
            {
                break;
            }
            if(_S17 > 9.9999997473787516e-05f)
            {
                u_0 = clamp(dot((px_1[i_1] - _S15) * chW_0, span_0) / _S17, 0.0f, 1.0f);
            }
            else
            {
                u_0 = 0.0f;
            }
            uint _S18 = min(uint(floor(u_0 * 15.0f + 0.5f)), 15U);
            if(_S18 > 0U)
            {
                qLo_0 = _S18 - 1U;
            }
            else
            {
                qLo_0 = 0U;
            }
            if(_S18 < 15U)
            {
                it_0 = _S18 + 1U;
            }
            else
            {
                it_0 = 15U;
            }
            float eBest_0 = 1.00000001504746622e+30f;
            uint qBest_0 = _S18;
            uint qc_0 = qLo_0;
            for(;;)
            {
                if(qc_0 <= it_0)
                {
                }
                else
                {
                    break;
                }
                float w_3 = bcn_w4_0(qc_0);
                float4 diff_0 = (px_1[i_1] - floor(((64.0f - w_3) * _S15 + w_3 * _S16 + 32.0f) * 0.015625f)) * chW_0;
                float err_1 = dot(diff_0, diff_0);
                if(err_1 < eBest_0)
                {
                    eBest_0 = err_1;
                    qBest_0 = qc_0;
                }
                qc_0 = qc_0 + 1U;
            }
            curIdx_0[i_1] = qBest_0;
            float totErr_1 = totErr_0 + eBest_0;
            i_1 = i_1 + 1U;
            totErr_0 = totErr_1;
        }
        if(totErr_0 < bestErr_0)
        {
            qLo_0 = 0U;
            for(;;)
            {
                if(qLo_0 < 16U)
                {
                }
                else
                {
                    break;
                }
                bestIdx_0[qLo_0] = curIdx_0[qLo_0];
                qLo_0 = qLo_0 + 1U;
            }
            bestErr_0 = totErr_0;
            bestE0_0 = _S13;
            bestE1_0 = _S14;
            bestP0_0 = p0_0;
            bestP1_0 = p1_0;
        }
        pBits_0 = pBits_0 + 1U;
    }
    if((bestIdx_0[int(0)]) >= 8U)
    {
        i_1 = 0U;
        for(;;)
        {
            if(i_1 < 16U)
            {
            }
            else
            {
                break;
            }
            bestIdx_0[i_1] = 15U - bestIdx_0[i_1];
            i_1 = i_1 + 1U;
        }
        uint4 _S19 = bestE0_0;
        uint _S20 = bestP0_0;
        bestE0_0 = bestE1_0;
        bestE1_0 = _S19;
        bestP0_0 = bestP1_0;
        bestP1_0 = _S20;
    }
    uint4 outBits_0 = _S11;
    uint pos_1 = 0U;
    put_bits_0(outBits_0, pos_1, 64U, 7U);
    put_bits_0(outBits_0, pos_1, bestE0_0.x, 7U);
    put_bits_0(outBits_0, pos_1, bestE1_0.x, 7U);
    put_bits_0(outBits_0, pos_1, bestE0_0.y, 7U);
    put_bits_0(outBits_0, pos_1, bestE1_0.y, 7U);
    put_bits_0(outBits_0, pos_1, bestE0_0.z, 7U);
    put_bits_0(outBits_0, pos_1, bestE1_0.z, 7U);
    put_bits_0(outBits_0, pos_1, bestE0_0.w, 7U);
    put_bits_0(outBits_0, pos_1, bestE1_0.w, 7U);
    put_bits_0(outBits_0, pos_1, bestP0_0, 1U);
    put_bits_0(outBits_0, pos_1, bestP1_0, 1U);
    put_bits_0(outBits_0, pos_1, bestIdx_0[int(0)], 3U);
    i_1 = 1U;
    for(;;)
    {
        if(i_1 < 16U)
        {
        }
        else
        {
            break;
        }
        put_bits_0(outBits_0, pos_1, bestIdx_0[i_1], 4U);
        i_1 = i_1 + 1U;
    }
    Bc7Cand_0 res_0;
    res_0.bits_0 = outBits_0;
    res_0.err_0 = bestErr_0;
    return res_0;
}

float bcn_w2_0(uint q_1)
{
    switch(q_1)
    {
    case 0U:
        {
            return 0.0f;
        }
    case 1U:
        {
            return 21.0f;
        }
    case 2U:
        {
            return 43.0f;
        }
    default:
        {
            return 64.0f;
        }
    }
}

Bc7Cand_0 encode_bc7_mode5_0(inout float4  px_2[16L], uint rot_0, float4 chW_1)
{
    float3 acc_2;
    uint bestC_0;
    uint qc_1;
    float3  rgb_0[16L];
    float  alp_0[16L];
    uint i_2;
    float3 wRgb_0;
    float wAlp_0;
    if(rot_0 == 1U)
    {
        float3 _S21 = float3(chW_1.w, chW_1.y, chW_1.z);
        float _S22 = chW_1.x;
        i_2 = 0U;
        for(;;)
        {
            if(i_2 < 16U)
            {
            }
            else
            {
                break;
            }
            uint _S23 = i_2;
            rgb_0[i_2] = float3(px_2[_S23].w, px_2[_S23].y, px_2[_S23].z);
            alp_0[i_2] = px_2[_S23].x;
            i_2 = i_2 + 1U;
        }
        wRgb_0 = _S21;
        wAlp_0 = _S22;
    }
    else
    {
        if(rot_0 == 2U)
        {
            float3 _S24 = float3(chW_1.x, chW_1.w, chW_1.z);
            float _S25 = chW_1.y;
            i_2 = 0U;
            for(;;)
            {
                if(i_2 < 16U)
                {
                }
                else
                {
                    break;
                }
                uint _S26 = i_2;
                rgb_0[i_2] = float3(px_2[_S26].x, px_2[_S26].w, px_2[_S26].z);
                alp_0[i_2] = px_2[_S26].y;
                i_2 = i_2 + 1U;
            }
            wRgb_0 = _S24;
            wAlp_0 = _S25;
        }
        else
        {
            float3 _S27 = float3(chW_1.x, chW_1.y, chW_1.z);
            float _S28 = chW_1.w;
            i_2 = 0U;
            for(;;)
            {
                if(i_2 < 16U)
                {
                }
                else
                {
                    break;
                }
                uint _S29 = i_2;
                rgb_0[i_2] = px_2[_S29].xyz;
                alp_0[i_2] = px_2[_S29].w;
                i_2 = i_2 + 1U;
            }
            wRgb_0 = _S27;
            wAlp_0 = _S28;
        }
    }
    float3 _S30 = float3(0.0f, 0.0f, 0.0f);
    float aMin_0 = 255.0f;
    float aMax_0 = 0.0f;
    i_2 = 0U;
    float3 mu_3 = _S30;
    for(;;)
    {
        if(i_2 < 16U)
        {
        }
        else
        {
            break;
        }
        float3 mu_4 = mu_3 + rgb_0[i_2];
        float _S31 = min(aMin_0, alp_0[i_2]);
        float _S32 = max(aMax_0, alp_0[i_2]);
        uint _S33 = i_2 + 1U;
        aMin_0 = _S31;
        aMax_0 = _S32;
        i_2 = _S33;
        mu_3 = mu_4;
    }
    float3 mu_5 = mu_3 * 0.0625f;
    float dSeedLen2_1 = 0.0f;
    float3 dSeed_1 = _S30;
    i_2 = 0U;
    for(;;)
    {
        if(i_2 < 16U)
        {
        }
        else
        {
            break;
        }
        float3 d_2 = (rgb_0[i_2] - mu_5) * wRgb_0;
        float dl2_1 = dot(d_2, d_2);
        if(dl2_1 > dSeedLen2_1)
        {
            dSeedLen2_1 = dl2_1;
            dSeed_1 = d_2;
        }
        i_2 = i_2 + 1U;
    }
    float3 dir_2;
    if(dSeedLen2_1 > 9.99999997475242708e-07f)
    {
        dir_2 = dSeed_1 * rsqrt(dSeedLen2_1);
    }
    else
    {
        dir_2 = normalize(float3(1.0f, 1.0f, 1.0f));
    }
    float3 dir_3 = dir_2;
    uint it_1 = 0U;
    for(;;)
    {
        if(it_1 < 3U)
        {
        }
        else
        {
            break;
        }
        i_2 = 0U;
        acc_2 = _S30;
        for(;;)
        {
            if(i_2 < 16U)
            {
            }
            else
            {
                break;
            }
            float3 d_3 = (rgb_0[i_2] - mu_5) * wRgb_0;
            float3 acc_3 = acc_2 + d_3 * dot(d_3, dir_3);
            i_2 = i_2 + 1U;
            acc_2 = acc_3;
        }
        float l2_1 = dot(acc_2, acc_2);
        if(l2_1 > 9.99999997475242708e-07f)
        {
            dir_3 = acc_2 * rsqrt(l2_1);
        }
        else
        {
            dir_3 = dir_2;
        }
        it_1 = it_1 + 1U;
    }
    float tMin_1 = 1.0e+09f;
    float tMax_1 = -1.0e+09f;
    i_2 = 0U;
    for(;;)
    {
        if(i_2 < 16U)
        {
        }
        else
        {
            break;
        }
        float t_1 = dot((rgb_0[i_2] - mu_5) * wRgb_0, dir_3);
        float _S34 = min(tMin_1, t_1);
        float _S35 = max(tMax_1, t_1);
        uint _S36 = i_2 + 1U;
        tMin_1 = _S34;
        tMax_1 = _S35;
        i_2 = _S36;
    }
    float3 invW_1 = float3(1.0f, 1.0f, 1.0f) / max(wRgb_0, float3(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float3 _S37 = float3(255.0f, 255.0f, 255.0f);
    float3 ep0_2 = clamp(mu_5 + dir_3 * tMin_1 * invW_1, _S30, _S37);
    float3 ep1_2 = clamp(mu_5 + dir_3 * tMax_1 * invW_1, _S30, _S37);
    float3 dSpan_1 = (ep1_2 - ep0_2) * wRgb_0;
    float dLen2_1 = dot(dSpan_1, dSpan_1);
    float3 ep0_3;
    float3 ep1_3;
    float totErr_2;
    float eBestC_0;
    float eBestA_0;
    if(dLen2_1 > 9.9999997473787516e-05f)
    {
        i_2 = 0U;
        totErr_2 = 0.0f;
        eBestC_0 = 0.0f;
        eBestA_0 = 0.0f;
        acc_2 = _S30;
        float3 b1_2 = _S30;
        for(;;)
        {
            if(i_2 < 16U)
            {
            }
            else
            {
                break;
            }
            float w_4 = bcn_w2_0(uint(round(clamp(dot((rgb_0[i_2] - ep0_2) * wRgb_0, dSpan_1) / dLen2_1, 0.0f, 1.0f) * 3.0f))) * 0.015625f;
            float omw_1 = 1.0f - w_4;
            float a00_1 = totErr_2 + omw_1 * omw_1;
            float a01_1 = eBestC_0 + omw_1 * w_4;
            float a11_1 = eBestA_0 + w_4 * w_4;
            float3 b0_1 = acc_2 + omw_1 * rgb_0[i_2];
            float3 b1_3 = b1_2 + w_4 * rgb_0[i_2];
            i_2 = i_2 + 1U;
            totErr_2 = a00_1;
            eBestC_0 = a01_1;
            eBestA_0 = a11_1;
            acc_2 = b0_1;
            b1_2 = b1_3;
        }
        float det_1 = totErr_2 * eBestA_0 - eBestC_0 * eBestC_0;
        if(det_1 > 9.9999997473787516e-05f)
        {
            float invD_1 = 1.0f / det_1;
            float3 _S38 = clamp((totErr_2 * b1_2 - eBestC_0 * acc_2) * invD_1, _S30, _S37);
            ep0_3 = clamp((eBestA_0 * acc_2 - eBestC_0 * b1_2) * invD_1, _S30, _S37);
            ep1_3 = _S38;
        }
        else
        {
            ep0_3 = ep0_2;
            ep1_3 = ep1_2;
        }
    }
    else
    {
        ep0_3 = ep0_2;
        ep1_3 = ep1_2;
    }
    float aSpan_0 = aMax_0 - aMin_0;
    float ea0_0;
    float ea1_0;
    if(aSpan_0 > 0.0010000000474974513f)
    {
        float _S39 = 1.0f / aSpan_0;
        i_2 = 0U;
        totErr_2 = 0.0f;
        eBestC_0 = 0.0f;
        eBestA_0 = 0.0f;
        float b0_2 = 0.0f;
        float b1_4 = 0.0f;
        for(;;)
        {
            if(i_2 < 16U)
            {
            }
            else
            {
                break;
            }
            float w_5 = bcn_w2_0(uint(round(clamp((alp_0[i_2] - aMin_0) * _S39, 0.0f, 1.0f) * 3.0f))) * 0.015625f;
            float omw_2 = 1.0f - w_5;
            float a00_2 = totErr_2 + omw_2 * omw_2;
            float a01_2 = eBestC_0 + omw_2 * w_5;
            float a11_2 = eBestA_0 + w_5 * w_5;
            float b0_3 = b0_2 + omw_2 * alp_0[i_2];
            float b1_5 = b1_4 + w_5 * alp_0[i_2];
            i_2 = i_2 + 1U;
            totErr_2 = a00_2;
            eBestC_0 = a01_2;
            eBestA_0 = a11_2;
            b0_2 = b0_3;
            b1_4 = b1_5;
        }
        float det_2 = totErr_2 * eBestA_0 - eBestC_0 * eBestC_0;
        if(det_2 > 9.9999997473787516e-05f)
        {
            float invD_2 = 1.0f / det_2;
            float _S40 = clamp((totErr_2 * b1_4 - eBestC_0 * b0_2) * invD_2, 0.0f, 255.0f);
            ea0_0 = clamp((eBestA_0 * b0_2 - eBestC_0 * b1_4) * invD_2, 0.0f, 255.0f);
            ea1_0 = _S40;
        }
        else
        {
            ea0_0 = aMin_0;
            ea1_0 = aMax_0;
        }
    }
    else
    {
        ea0_0 = aMin_0;
        ea1_0 = aMax_0;
    }
    float3 _S41 = float3(127.0f, 127.0f, 127.0f);
    uint3 _S42 = uint3(clamp(floor(ep0_3 * 0.49803921580314636f + 0.5f), _S30, _S41));
    uint3 _S43 = uint3(clamp(floor(ep1_3 * 0.49803921580314636f + 0.5f), _S30, _S41));
    float3 _S44 = float3((_S42 << 1U) | (_S42 >> 6U));
    float3 _S45 = float3((_S43 << 1U) | (_S43 >> 6U));
    uint qa0_0 = uint(clamp(round(ea0_0), 0.0f, 255.0f));
    uint qa1_0 = uint(clamp(round(ea1_0), 0.0f, 255.0f));
    float _S46 = float(qa0_0);
    float _S47 = float(qa1_0);
    uint  idxC_0[16L];
    uint  idxA_0[16L];
    i_2 = 0U;
    totErr_2 = 0.0f;
    for(;;)
    {
        if(i_2 < 16U)
        {
        }
        else
        {
            break;
        }
        eBestC_0 = 1.00000001504746622e+30f;
        bestC_0 = 0U;
        qc_1 = 0U;
        for(;;)
        {
            if(qc_1 < 4U)
            {
            }
            else
            {
                break;
            }
            float w_6 = bcn_w2_0(qc_1);
            float3 diff_1 = (rgb_0[i_2] - floor(((64.0f - w_6) * _S44 + w_6 * _S45 + 32.0f) * 0.015625f)) * wRgb_0;
            float err_2 = dot(diff_1, diff_1);
            if(err_2 < eBestC_0)
            {
                eBestC_0 = err_2;
                bestC_0 = qc_1;
            }
            qc_1 = qc_1 + 1U;
        }
        idxC_0[i_2] = bestC_0;
        float totErr_3 = totErr_2 + eBestC_0;
        eBestA_0 = 1.00000001504746622e+30f;
        uint bestA_0 = 0U;
        uint qa_0 = 0U;
        for(;;)
        {
            if(qa_0 < 4U)
            {
            }
            else
            {
                break;
            }
            float w_7 = bcn_w2_0(qa_0);
            float diff_2 = (alp_0[i_2] - floor(((64.0f - w_7) * _S46 + w_7 * _S47 + 32.0f) * 0.015625f)) * wAlp_0;
            float err_3 = diff_2 * diff_2;
            if(err_3 < eBestA_0)
            {
                eBestA_0 = err_3;
                bestA_0 = qa_0;
            }
            qa_0 = qa_0 + 1U;
        }
        idxA_0[i_2] = bestA_0;
        float totErr_4 = totErr_3 + eBestA_0;
        i_2 = i_2 + 1U;
        totErr_2 = totErr_4;
    }
    uint3 q0_0;
    uint3 q1_0;
    if((idxC_0[int(0)]) >= 2U)
    {
        i_2 = 0U;
        for(;;)
        {
            if(i_2 < 16U)
            {
            }
            else
            {
                break;
            }
            idxC_0[i_2] = 3U - idxC_0[i_2];
            i_2 = i_2 + 1U;
        }
        q0_0 = _S43;
        q1_0 = _S42;
    }
    else
    {
        q0_0 = _S42;
        q1_0 = _S43;
    }
    if((idxA_0[int(0)]) >= 2U)
    {
        i_2 = 0U;
        for(;;)
        {
            if(i_2 < 16U)
            {
            }
            else
            {
                break;
            }
            idxA_0[i_2] = 3U - idxA_0[i_2];
            i_2 = i_2 + 1U;
        }
        bestC_0 = qa1_0;
        qc_1 = qa0_0;
    }
    else
    {
        bestC_0 = qa0_0;
        qc_1 = qa1_0;
    }
    uint4 outBits_1 = uint4(0U, 0U, 0U, 0U);
    uint pos_2 = 0U;
    put_bits_0(outBits_1, pos_2, 32U, 6U);
    put_bits_0(outBits_1, pos_2, rot_0, 2U);
    put_bits_0(outBits_1, pos_2, q0_0.x, 7U);
    put_bits_0(outBits_1, pos_2, q1_0.x, 7U);
    put_bits_0(outBits_1, pos_2, q0_0.y, 7U);
    put_bits_0(outBits_1, pos_2, q1_0.y, 7U);
    put_bits_0(outBits_1, pos_2, q0_0.z, 7U);
    put_bits_0(outBits_1, pos_2, q1_0.z, 7U);
    put_bits_0(outBits_1, pos_2, bestC_0, 8U);
    put_bits_0(outBits_1, pos_2, qc_1, 8U);
    put_bits_0(outBits_1, pos_2, idxC_0[int(0)], 1U);
    i_2 = 1U;
    for(;;)
    {
        if(i_2 < 16U)
        {
        }
        else
        {
            break;
        }
        put_bits_0(outBits_1, pos_2, idxC_0[i_2], 2U);
        i_2 = i_2 + 1U;
    }
    put_bits_0(outBits_1, pos_2, idxA_0[int(0)], 1U);
    i_2 = 1U;
    for(;;)
    {
        if(i_2 < 16U)
        {
        }
        else
        {
            break;
        }
        put_bits_0(outBits_1, pos_2, idxA_0[i_2], 2U);
        i_2 = i_2 + 1U;
    }
    Bc7Cand_0 res_1;
    res_1.bits_0 = outBits_1;
    res_1.err_0 = totErr_2;
    return res_1;
}

uint2 encode_bc4_channel_0(inout float  vals_0[16L])
{
    float vMin_0 = 255.0f;
    float vMax_0 = 0.0f;
    uint i_3 = 0U;
    for(;;)
    {
        if(i_3 < 16U)
        {
        }
        else
        {
            break;
        }
        float _S48 = min(vMin_0, vals_0[i_3]);
        float _S49 = max(vMax_0, vals_0[i_3]);
        uint _S50 = i_3 + 1U;
        vMin_0 = _S48;
        vMax_0 = _S49;
        i_3 = _S50;
    }
    uint e0_0 = uint(clamp(round(vMax_0), 0.0f, 255.0f));
    uint e1_0 = uint(clamp(round(vMin_0), 0.0f, 255.0f));
    if(e0_0 == e1_0)
    {
        return uint2(e0_0 | (e1_0 << 8U), 0U);
    }
    float f0_0 = float(e0_0);
    float f1_0 = float(e1_0);
    float  _S51[8L] = { f0_0, f1_0, floor((6.0f * f0_0 + f1_0 + 3.5f) / 7.0f), floor((5.0f * f0_0 + 2.0f * f1_0 + 3.5f) / 7.0f), floor((4.0f * f0_0 + 3.0f * f1_0 + 3.5f) / 7.0f), floor((3.0f * f0_0 + 4.0f * f1_0 + 3.5f) / 7.0f), floor((2.0f * f0_0 + 5.0f * f1_0 + 3.5f) / 7.0f), floor((f0_0 + 6.0f * f1_0 + 3.5f) / 7.0f) };
    uint4 bits_1 = uint4(0U, 0U, 0U, 0U);
    uint pos_3 = 0U;
    put_bits_0(bits_1, pos_3, e0_0, 8U);
    put_bits_0(bits_1, pos_3, e1_0, 8U);
    i_3 = 0U;
    for(;;)
    {
        if(i_3 < 16U)
        {
        }
        else
        {
            break;
        }
        float bestE_0 = 1.00000001504746622e+30f;
        uint bestK_0 = 0U;
        uint k_0 = 0U;
        for(;;)
        {
            if(k_0 < 8U)
            {
            }
            else
            {
                break;
            }
            float d_4 = vals_0[i_3] - _S51[k_0];
            float e_0 = d_4 * d_4;
            if(e_0 < bestE_0)
            {
                bestE_0 = e_0;
                bestK_0 = k_0;
            }
            k_0 = k_0 + 1U;
        }
        put_bits_0(bits_1, pos_3, bestK_0, 3U);
        i_3 = i_3 + 1U;
    }
    return uint2(bits_1.x, bits_1.y);
}

float bcn_w3_0(uint q_2)
{
    switch(q_2)
    {
    case 0U:
        {
            return 0.0f;
        }
    case 1U:
        {
            return 9.0f;
        }
    case 2U:
        {
            return 18.0f;
        }
    case 3U:
        {
            return 27.0f;
        }
    case 4U:
        {
            return 37.0f;
        }
    case 5U:
        {
            return 46.0f;
        }
    case 6U:
        {
            return 55.0f;
        }
    default:
        {
            return 64.0f;
        }
    }
}

void encode_bc7_rot_m5_m4_all_0(inout float4  px_3[16L], uint rot_1, float4 chW_2, out Bc7Cand_0 outM5_0, out Bc7Cand_0 outM4a_0, out Bc7Cand_0 outM4b_0)
{
    float3 acc_4;
    uint bestC_1;
    uint qc_2;
    uint bestA_1;
    uint qa_1;
    float3  rgb_1[16L];
    float  alp_1[16L];
    uint i_4;
    float3 wRgb_1;
    float wAlp_1;
    if(rot_1 == 1U)
    {
        float3 _S52 = float3(chW_2.w, chW_2.y, chW_2.z);
        float _S53 = chW_2.x;
        i_4 = 0U;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            uint _S54 = i_4;
            rgb_1[i_4] = float3(px_3[_S54].w, px_3[_S54].y, px_3[_S54].z);
            alp_1[i_4] = px_3[_S54].x;
            i_4 = i_4 + 1U;
        }
        wRgb_1 = _S52;
        wAlp_1 = _S53;
    }
    else
    {
        if(rot_1 == 2U)
        {
            float3 _S55 = float3(chW_2.x, chW_2.w, chW_2.z);
            float _S56 = chW_2.y;
            i_4 = 0U;
            for(;;)
            {
                if(i_4 < 16U)
                {
                }
                else
                {
                    break;
                }
                uint _S57 = i_4;
                rgb_1[i_4] = float3(px_3[_S57].x, px_3[_S57].w, px_3[_S57].z);
                alp_1[i_4] = px_3[_S57].y;
                i_4 = i_4 + 1U;
            }
            wRgb_1 = _S55;
            wAlp_1 = _S56;
        }
        else
        {
            float3 _S58 = float3(chW_2.x, chW_2.y, chW_2.z);
            float _S59 = chW_2.w;
            i_4 = 0U;
            for(;;)
            {
                if(i_4 < 16U)
                {
                }
                else
                {
                    break;
                }
                uint _S60 = i_4;
                rgb_1[i_4] = px_3[_S60].xyz;
                alp_1[i_4] = px_3[_S60].w;
                i_4 = i_4 + 1U;
            }
            wRgb_1 = _S58;
            wAlp_1 = _S59;
        }
    }
    float3 _S61 = float3(0.0f, 0.0f, 0.0f);
    float aMin_1 = 255.0f;
    float aMax_1 = 0.0f;
    i_4 = 0U;
    float3 mu_6 = _S61;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        float3 mu_7 = mu_6 + rgb_1[i_4];
        float _S62 = min(aMin_1, alp_1[i_4]);
        float _S63 = max(aMax_1, alp_1[i_4]);
        uint _S64 = i_4 + 1U;
        aMin_1 = _S62;
        aMax_1 = _S63;
        i_4 = _S64;
        mu_6 = mu_7;
    }
    float3 mu_8 = mu_6 * 0.0625f;
    float dSeedLen2_2 = 0.0f;
    float3 dSeed_2 = _S61;
    i_4 = 0U;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        float3 d_5 = (rgb_1[i_4] - mu_8) * wRgb_1;
        float dl2_2 = dot(d_5, d_5);
        if(dl2_2 > dSeedLen2_2)
        {
            dSeedLen2_2 = dl2_2;
            dSeed_2 = d_5;
        }
        i_4 = i_4 + 1U;
    }
    float3 dir_4;
    if(dSeedLen2_2 > 9.99999997475242708e-07f)
    {
        dir_4 = dSeed_2 * rsqrt(dSeedLen2_2);
    }
    else
    {
        dir_4 = normalize(float3(1.0f, 1.0f, 1.0f));
    }
    float3 dir_5 = dir_4;
    uint it_2 = 0U;
    for(;;)
    {
        if(it_2 < 3U)
        {
        }
        else
        {
            break;
        }
        i_4 = 0U;
        acc_4 = _S61;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            float3 d_6 = (rgb_1[i_4] - mu_8) * wRgb_1;
            float3 acc_5 = acc_4 + d_6 * dot(d_6, dir_5);
            i_4 = i_4 + 1U;
            acc_4 = acc_5;
        }
        float l2_2 = dot(acc_4, acc_4);
        if(l2_2 > 9.99999997475242708e-07f)
        {
            dir_5 = acc_4 * rsqrt(l2_2);
        }
        else
        {
            dir_5 = dir_4;
        }
        it_2 = it_2 + 1U;
    }
    float tMin_2 = 1.0e+09f;
    float tMax_2 = -1.0e+09f;
    i_4 = 0U;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        float t_2 = dot((rgb_1[i_4] - mu_8) * wRgb_1, dir_5);
        float _S65 = min(tMin_2, t_2);
        float _S66 = max(tMax_2, t_2);
        uint _S67 = i_4 + 1U;
        tMin_2 = _S65;
        tMax_2 = _S66;
        i_4 = _S67;
    }
    float3 invW_2 = float3(1.0f, 1.0f, 1.0f) / max(wRgb_1, float3(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float3 _S68 = float3(255.0f, 255.0f, 255.0f);
    float3 ep0_pca_0 = clamp(mu_8 + dir_5 * tMin_2 * invW_2, _S61, _S68);
    float3 ep1_pca_0 = clamp(mu_8 + dir_5 * tMax_2 * invW_2, _S61, _S68);
    float3 dSpan_2 = (ep1_pca_0 - ep0_pca_0) * wRgb_1;
    float dLen2_2 = dot(dSpan_2, dSpan_2);
    float aSpan_1 = aMax_1 - aMin_1;
    bool _S69 = dLen2_2 > 9.9999997473787516e-05f;
    float3 b1_6;
    float3 ep0_2_0;
    float3 ep1_2_0;
    float totErr_5;
    float eBestC_1;
    float eBestA_1;
    if(_S69)
    {
        i_4 = 0U;
        totErr_5 = 0.0f;
        eBestC_1 = 0.0f;
        eBestA_1 = 0.0f;
        acc_4 = _S61;
        b1_6 = _S61;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            float w_8 = bcn_w2_0(uint(round(clamp(dot((rgb_1[i_4] - ep0_pca_0) * wRgb_1, dSpan_2) / dLen2_2, 0.0f, 1.0f) * 3.0f))) * 0.015625f;
            float omw_3 = 1.0f - w_8;
            float a00_3 = totErr_5 + omw_3 * omw_3;
            float a01_3 = eBestC_1 + omw_3 * w_8;
            float a11_3 = eBestA_1 + w_8 * w_8;
            float3 b0_4 = acc_4 + omw_3 * rgb_1[i_4];
            float3 b1_7 = b1_6 + w_8 * rgb_1[i_4];
            i_4 = i_4 + 1U;
            totErr_5 = a00_3;
            eBestC_1 = a01_3;
            eBestA_1 = a11_3;
            acc_4 = b0_4;
            b1_6 = b1_7;
        }
        float det_3 = totErr_5 * eBestA_1 - eBestC_1 * eBestC_1;
        if(det_3 > 9.9999997473787516e-05f)
        {
            float invD_3 = 1.0f / det_3;
            float3 _S70 = clamp((totErr_5 * b1_6 - eBestC_1 * acc_4) * invD_3, _S61, _S68);
            ep0_2_0 = clamp((eBestA_1 * acc_4 - eBestC_1 * b1_6) * invD_3, _S61, _S68);
            ep1_2_0 = _S70;
        }
        else
        {
            ep0_2_0 = ep0_pca_0;
            ep1_2_0 = ep1_pca_0;
        }
    }
    else
    {
        ep0_2_0 = ep0_pca_0;
        ep1_2_0 = ep1_pca_0;
    }
    bool _S71 = aSpan_1 > 0.0010000000474974513f;
    float a11_4;
    float b0_5;
    float ea0_2_0;
    float ea1_2_0;
    if(_S71)
    {
        float _S72 = 1.0f / aSpan_1;
        i_4 = 0U;
        totErr_5 = 0.0f;
        eBestC_1 = 0.0f;
        eBestA_1 = 0.0f;
        a11_4 = 0.0f;
        b0_5 = 0.0f;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            float w_9 = bcn_w2_0(uint(round(clamp((alp_1[i_4] - aMin_1) * _S72, 0.0f, 1.0f) * 3.0f))) * 0.015625f;
            float omw_4 = 1.0f - w_9;
            float a00_4 = totErr_5 + omw_4 * omw_4;
            float a01_4 = eBestC_1 + omw_4 * w_9;
            float a11_5 = eBestA_1 + w_9 * w_9;
            float b0_6 = a11_4 + omw_4 * alp_1[i_4];
            float b1_8 = b0_5 + w_9 * alp_1[i_4];
            i_4 = i_4 + 1U;
            totErr_5 = a00_4;
            eBestC_1 = a01_4;
            eBestA_1 = a11_5;
            a11_4 = b0_6;
            b0_5 = b1_8;
        }
        float det_4 = totErr_5 * eBestA_1 - eBestC_1 * eBestC_1;
        if(det_4 > 9.9999997473787516e-05f)
        {
            float invD_4 = 1.0f / det_4;
            float _S73 = clamp((totErr_5 * b0_5 - eBestC_1 * a11_4) * invD_4, 0.0f, 255.0f);
            ea0_2_0 = clamp((eBestA_1 * a11_4 - eBestC_1 * b0_5) * invD_4, 0.0f, 255.0f);
            ea1_2_0 = _S73;
        }
        else
        {
            ea0_2_0 = aMin_1;
            ea1_2_0 = aMax_1;
        }
    }
    else
    {
        ea0_2_0 = aMin_1;
        ea1_2_0 = aMax_1;
    }
    uint  idxC_1[16L];
    uint  idxA_1[16L];
    float3 _S74 = float3(127.0f, 127.0f, 127.0f);
    uint3 _S75 = uint3(clamp(floor(ep0_2_0 * 0.49803921580314636f + 0.5f), _S61, _S74));
    uint3 _S76 = uint3(clamp(floor(ep1_2_0 * 0.49803921580314636f + 0.5f), _S61, _S74));
    float3 _S77 = float3((_S75 << 1U) | (_S75 >> 6U));
    float3 _S78 = float3((_S76 << 1U) | (_S76 >> 6U));
    uint qa0_1 = uint(clamp(round(ea0_2_0), 0.0f, 255.0f));
    uint qa1_1 = uint(clamp(round(ea1_2_0), 0.0f, 255.0f));
    float _S79 = float(qa0_1);
    float _S80 = float(qa1_1);
    i_4 = 0U;
    totErr_5 = 0.0f;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        eBestC_1 = 1.00000001504746622e+30f;
        bestC_1 = 0U;
        qc_2 = 0U;
        for(;;)
        {
            if(qc_2 < 4U)
            {
            }
            else
            {
                break;
            }
            float w_10 = bcn_w2_0(qc_2);
            float3 diff_3 = (rgb_1[i_4] - floor(((64.0f - w_10) * _S77 + w_10 * _S78 + 32.0f) * 0.015625f)) * wRgb_1;
            float err_4 = dot(diff_3, diff_3);
            if(err_4 < eBestC_1)
            {
                eBestC_1 = err_4;
                bestC_1 = qc_2;
            }
            qc_2 = qc_2 + 1U;
        }
        idxC_1[i_4] = bestC_1;
        float totErr_6 = totErr_5 + eBestC_1;
        eBestA_1 = 1.00000001504746622e+30f;
        bestA_1 = 0U;
        qa_1 = 0U;
        for(;;)
        {
            if(qa_1 < 4U)
            {
            }
            else
            {
                break;
            }
            float w_11 = bcn_w2_0(qa_1);
            float diff_4 = (alp_1[i_4] - floor(((64.0f - w_11) * _S79 + w_11 * _S80 + 32.0f) * 0.015625f)) * wAlp_1;
            float err_5 = diff_4 * diff_4;
            if(err_5 < eBestA_1)
            {
                eBestA_1 = err_5;
                bestA_1 = qa_1;
            }
            qa_1 = qa_1 + 1U;
        }
        idxA_1[i_4] = bestA_1;
        float totErr_7 = totErr_6 + eBestA_1;
        i_4 = i_4 + 1U;
        totErr_5 = totErr_7;
    }
    uint3 q0_1;
    uint3 q1_1;
    if((idxC_1[int(0)]) >= 2U)
    {
        i_4 = 0U;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            idxC_1[i_4] = 3U - idxC_1[i_4];
            i_4 = i_4 + 1U;
        }
        q0_1 = _S76;
        q1_1 = _S75;
    }
    else
    {
        q0_1 = _S75;
        q1_1 = _S76;
    }
    uint qa0_2;
    uint qa1_2;
    if((idxA_1[int(0)]) >= 2U)
    {
        i_4 = 0U;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            idxA_1[i_4] = 3U - idxA_1[i_4];
            i_4 = i_4 + 1U;
        }
        qa0_2 = qa1_1;
        qa1_2 = qa0_1;
    }
    else
    {
        qa0_2 = qa0_1;
        qa1_2 = qa1_1;
    }
    uint4 _S81 = uint4(0U, 0U, 0U, 0U);
    uint4 outBits_2 = _S81;
    uint pos_4 = 0U;
    put_bits_0(outBits_2, pos_4, 32U, 6U);
    put_bits_0(outBits_2, pos_4, rot_1, 2U);
    put_bits_0(outBits_2, pos_4, q0_1.x, 7U);
    put_bits_0(outBits_2, pos_4, q1_1.x, 7U);
    put_bits_0(outBits_2, pos_4, q0_1.y, 7U);
    put_bits_0(outBits_2, pos_4, q1_1.y, 7U);
    put_bits_0(outBits_2, pos_4, q0_1.z, 7U);
    put_bits_0(outBits_2, pos_4, q1_1.z, 7U);
    put_bits_0(outBits_2, pos_4, qa0_2, 8U);
    put_bits_0(outBits_2, pos_4, qa1_2, 8U);
    put_bits_0(outBits_2, pos_4, idxC_1[int(0)], 1U);
    i_4 = 1U;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        put_bits_0(outBits_2, pos_4, idxC_1[i_4], 2U);
        i_4 = i_4 + 1U;
    }
    put_bits_0(outBits_2, pos_4, idxA_1[int(0)], 1U);
    i_4 = 1U;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        put_bits_0(outBits_2, pos_4, idxA_1[i_4], 2U);
        i_4 = i_4 + 1U;
    }
    outM5_0.bits_0 = outBits_2;
    outM5_0.err_0 = totErr_5;
    float ea0_3_0;
    float ea1_3_0;
    if(_S71)
    {
        float _S82 = 1.0f / aSpan_1;
        i_4 = 0U;
        eBestC_1 = 0.0f;
        eBestA_1 = 0.0f;
        a11_4 = 0.0f;
        b0_5 = 0.0f;
        float b1_9 = 0.0f;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            float w_12 = bcn_w3_0(uint(round(clamp((alp_1[i_4] - aMin_1) * _S82, 0.0f, 1.0f) * 7.0f))) * 0.015625f;
            float omw_5 = 1.0f - w_12;
            float a00_5 = eBestC_1 + omw_5 * omw_5;
            float a01_5 = eBestA_1 + omw_5 * w_12;
            float a11_6 = a11_4 + w_12 * w_12;
            float b0_7 = b0_5 + omw_5 * alp_1[i_4];
            float b1_10 = b1_9 + w_12 * alp_1[i_4];
            i_4 = i_4 + 1U;
            eBestC_1 = a00_5;
            eBestA_1 = a01_5;
            a11_4 = a11_6;
            b0_5 = b0_7;
            b1_9 = b1_10;
        }
        float det_5 = eBestC_1 * a11_4 - eBestA_1 * eBestA_1;
        if(det_5 > 9.9999997473787516e-05f)
        {
            float invD_5 = 1.0f / det_5;
            float _S83 = clamp((eBestC_1 * b1_9 - eBestA_1 * b0_5) * invD_5, 0.0f, 255.0f);
            ea0_3_0 = clamp((a11_4 * b0_5 - eBestA_1 * b1_9) * invD_5, 0.0f, 255.0f);
            ea1_3_0 = _S83;
        }
        else
        {
            ea0_3_0 = aMin_1;
            ea1_3_0 = aMax_1;
        }
    }
    else
    {
        ea0_3_0 = aMin_1;
        ea1_3_0 = aMax_1;
    }
    float3 _S84 = float3(31.0f, 31.0f, 31.0f);
    uint3 _S85 = uint3(clamp(floor(ep0_2_0 * 0.12156862765550613f + 0.5f), _S61, _S84));
    uint3 _S86 = uint3(clamp(floor(ep1_2_0 * 0.12156862765550613f + 0.5f), _S61, _S84));
    float3 _S87 = float3((_S85 << 3U) | (_S85 >> 2U));
    float3 _S88 = float3((_S86 << 3U) | (_S86 >> 2U));
    uint qa0_3 = uint(clamp(floor(ea0_3_0 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    uint qa1_3 = uint(clamp(floor(ea1_3_0 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    float _S89 = float((qa0_3 << 2U) | (qa0_3 >> 4U));
    float _S90 = float((qa1_3 << 2U) | (qa1_3 >> 4U));
    i_4 = 0U;
    totErr_5 = 0.0f;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        eBestC_1 = 1.00000001504746622e+30f;
        bestC_1 = 0U;
        qc_2 = 0U;
        for(;;)
        {
            if(qc_2 < 4U)
            {
            }
            else
            {
                break;
            }
            float w_13 = bcn_w2_0(qc_2);
            float3 diff_5 = (rgb_1[i_4] - floor(((64.0f - w_13) * _S87 + w_13 * _S88 + 32.0f) * 0.015625f)) * wRgb_1;
            float err_6 = dot(diff_5, diff_5);
            if(err_6 < eBestC_1)
            {
                eBestC_1 = err_6;
                bestC_1 = qc_2;
            }
            qc_2 = qc_2 + 1U;
        }
        idxC_1[i_4] = bestC_1;
        float totErr_8 = totErr_5 + eBestC_1;
        eBestA_1 = 1.00000001504746622e+30f;
        bestA_1 = 0U;
        qa_1 = 0U;
        for(;;)
        {
            if(qa_1 < 8U)
            {
            }
            else
            {
                break;
            }
            float w_14 = bcn_w3_0(qa_1);
            float diff_6 = (alp_1[i_4] - floor(((64.0f - w_14) * _S89 + w_14 * _S90 + 32.0f) * 0.015625f)) * wAlp_1;
            float err_7 = diff_6 * diff_6;
            if(err_7 < eBestA_1)
            {
                eBestA_1 = err_7;
                bestA_1 = qa_1;
            }
            qa_1 = qa_1 + 1U;
        }
        idxA_1[i_4] = bestA_1;
        float totErr_9 = totErr_8 + eBestA_1;
        i_4 = i_4 + 1U;
        totErr_5 = totErr_9;
    }
    if((idxC_1[int(0)]) >= 2U)
    {
        i_4 = 0U;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            idxC_1[i_4] = 3U - idxC_1[i_4];
            i_4 = i_4 + 1U;
        }
        q0_1 = _S86;
        q1_1 = _S85;
    }
    else
    {
        q0_1 = _S85;
        q1_1 = _S86;
    }
    if((idxA_1[int(0)]) >= 4U)
    {
        i_4 = 0U;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            idxA_1[i_4] = 7U - idxA_1[i_4];
            i_4 = i_4 + 1U;
        }
        qa0_2 = qa1_3;
        qa1_2 = qa0_3;
    }
    else
    {
        qa0_2 = qa0_3;
        qa1_2 = qa1_3;
    }
    uint4 outBits_3 = _S81;
    uint pos_5 = 0U;
    put_bits_0(outBits_3, pos_5, 16U, 5U);
    put_bits_0(outBits_3, pos_5, rot_1, 2U);
    put_bits_0(outBits_3, pos_5, 0U, 1U);
    put_bits_0(outBits_3, pos_5, q0_1.x, 5U);
    put_bits_0(outBits_3, pos_5, q1_1.x, 5U);
    put_bits_0(outBits_3, pos_5, q0_1.y, 5U);
    put_bits_0(outBits_3, pos_5, q1_1.y, 5U);
    put_bits_0(outBits_3, pos_5, q0_1.z, 5U);
    put_bits_0(outBits_3, pos_5, q1_1.z, 5U);
    put_bits_0(outBits_3, pos_5, qa0_2, 6U);
    put_bits_0(outBits_3, pos_5, qa1_2, 6U);
    put_bits_0(outBits_3, pos_5, idxC_1[int(0)], 1U);
    i_4 = 1U;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        put_bits_0(outBits_3, pos_5, idxC_1[i_4], 2U);
        i_4 = i_4 + 1U;
    }
    put_bits_0(outBits_3, pos_5, idxA_1[int(0)], 2U);
    i_4 = 1U;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        put_bits_0(outBits_3, pos_5, idxA_1[i_4], 3U);
        i_4 = i_4 + 1U;
    }
    outM4a_0.bits_0 = outBits_3;
    outM4a_0.err_0 = totErr_5;
    float3 ep0_3_0;
    float3 ep1_3_0;
    if(_S69)
    {
        i_4 = 0U;
        eBestC_1 = 0.0f;
        eBestA_1 = 0.0f;
        a11_4 = 0.0f;
        acc_4 = _S61;
        b1_6 = _S61;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            float w_15 = bcn_w3_0(uint(round(clamp(dot((rgb_1[i_4] - ep0_pca_0) * wRgb_1, dSpan_2) / dLen2_2, 0.0f, 1.0f) * 7.0f))) * 0.015625f;
            float omw_6 = 1.0f - w_15;
            float a00_6 = eBestC_1 + omw_6 * omw_6;
            float a01_6 = eBestA_1 + omw_6 * w_15;
            float a11_7 = a11_4 + w_15 * w_15;
            float3 b0_8 = acc_4 + omw_6 * rgb_1[i_4];
            float3 b1_11 = b1_6 + w_15 * rgb_1[i_4];
            i_4 = i_4 + 1U;
            eBestC_1 = a00_6;
            eBestA_1 = a01_6;
            a11_4 = a11_7;
            acc_4 = b0_8;
            b1_6 = b1_11;
        }
        float det_6 = eBestC_1 * a11_4 - eBestA_1 * eBestA_1;
        if(det_6 > 9.9999997473787516e-05f)
        {
            float invD_6 = 1.0f / det_6;
            float3 _S91 = clamp((eBestC_1 * b1_6 - eBestA_1 * acc_4) * invD_6, _S61, _S68);
            ep0_3_0 = clamp((a11_4 * acc_4 - eBestA_1 * b1_6) * invD_6, _S61, _S68);
            ep1_3_0 = _S91;
        }
        else
        {
            ep0_3_0 = ep0_pca_0;
            ep1_3_0 = ep1_pca_0;
        }
    }
    else
    {
        ep0_3_0 = ep0_pca_0;
        ep1_3_0 = ep1_pca_0;
    }
    uint3 _S92 = uint3(clamp(floor(ep0_3_0 * 0.12156862765550613f + 0.5f), _S61, _S84));
    uint3 _S93 = uint3(clamp(floor(ep1_3_0 * 0.12156862765550613f + 0.5f), _S61, _S84));
    float3 _S94 = float3((_S92 << 3U) | (_S92 >> 2U));
    float3 _S95 = float3((_S93 << 3U) | (_S93 >> 2U));
    uint qa0_4 = uint(clamp(floor(ea0_2_0 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    uint qa1_4 = uint(clamp(floor(ea1_2_0 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    float _S96 = float((qa0_4 << 2U) | (qa0_4 >> 4U));
    float _S97 = float((qa1_4 << 2U) | (qa1_4 >> 4U));
    i_4 = 0U;
    totErr_5 = 0.0f;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        eBestC_1 = 1.00000001504746622e+30f;
        bestC_1 = 0U;
        qc_2 = 0U;
        for(;;)
        {
            if(qc_2 < 8U)
            {
            }
            else
            {
                break;
            }
            float w_16 = bcn_w3_0(qc_2);
            float3 diff_7 = (rgb_1[i_4] - floor(((64.0f - w_16) * _S94 + w_16 * _S95 + 32.0f) * 0.015625f)) * wRgb_1;
            float err_8 = dot(diff_7, diff_7);
            if(err_8 < eBestC_1)
            {
                eBestC_1 = err_8;
                bestC_1 = qc_2;
            }
            qc_2 = qc_2 + 1U;
        }
        idxC_1[i_4] = bestC_1;
        float totErr_10 = totErr_5 + eBestC_1;
        eBestA_1 = 1.00000001504746622e+30f;
        bestA_1 = 0U;
        qa_1 = 0U;
        for(;;)
        {
            if(qa_1 < 4U)
            {
            }
            else
            {
                break;
            }
            float w_17 = bcn_w2_0(qa_1);
            float diff_8 = (alp_1[i_4] - floor(((64.0f - w_17) * _S96 + w_17 * _S97 + 32.0f) * 0.015625f)) * wAlp_1;
            float err_9 = diff_8 * diff_8;
            if(err_9 < eBestA_1)
            {
                eBestA_1 = err_9;
                bestA_1 = qa_1;
            }
            qa_1 = qa_1 + 1U;
        }
        idxA_1[i_4] = bestA_1;
        float totErr_11 = totErr_10 + eBestA_1;
        i_4 = i_4 + 1U;
        totErr_5 = totErr_11;
    }
    if((idxC_1[int(0)]) >= 4U)
    {
        i_4 = 0U;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            idxC_1[i_4] = 7U - idxC_1[i_4];
            i_4 = i_4 + 1U;
        }
        q0_1 = _S93;
        q1_1 = _S92;
    }
    else
    {
        q0_1 = _S92;
        q1_1 = _S93;
    }
    if((idxA_1[int(0)]) >= 2U)
    {
        i_4 = 0U;
        for(;;)
        {
            if(i_4 < 16U)
            {
            }
            else
            {
                break;
            }
            idxA_1[i_4] = 3U - idxA_1[i_4];
            i_4 = i_4 + 1U;
        }
        qa0_2 = qa1_4;
        qa1_2 = qa0_4;
    }
    else
    {
        qa0_2 = qa0_4;
        qa1_2 = qa1_4;
    }
    uint4 outBits_4 = _S81;
    uint pos_6 = 0U;
    put_bits_0(outBits_4, pos_6, 16U, 5U);
    put_bits_0(outBits_4, pos_6, rot_1, 2U);
    put_bits_0(outBits_4, pos_6, 1U, 1U);
    put_bits_0(outBits_4, pos_6, q0_1.x, 5U);
    put_bits_0(outBits_4, pos_6, q1_1.x, 5U);
    put_bits_0(outBits_4, pos_6, q0_1.y, 5U);
    put_bits_0(outBits_4, pos_6, q1_1.y, 5U);
    put_bits_0(outBits_4, pos_6, q0_1.z, 5U);
    put_bits_0(outBits_4, pos_6, q1_1.z, 5U);
    put_bits_0(outBits_4, pos_6, qa0_2, 6U);
    put_bits_0(outBits_4, pos_6, qa1_2, 6U);
    put_bits_0(outBits_4, pos_6, idxA_1[int(0)], 1U);
    i_4 = 1U;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        put_bits_0(outBits_4, pos_6, idxA_1[i_4], 2U);
        i_4 = i_4 + 1U;
    }
    put_bits_0(outBits_4, pos_6, idxC_1[int(0)], 2U);
    i_4 = 1U;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        put_bits_0(outBits_4, pos_6, idxC_1[i_4], 3U);
        i_4 = i_4 + 1U;
    }
    outM4b_0.bits_0 = outBits_4;
    outM4b_0.err_0 = totErr_5;
    return;
}

void encode_bc7_rot_m5_m4_0(inout float4  px_4[16L], uint rot_2, float4 chW_3, inout Bc7Cand_0 best_0)
{
    Bc7Cand_0 m5_0;
    Bc7Cand_0 m4a_0;
    Bc7Cand_0 m4b_0;
    encode_bc7_rot_m5_m4_all_0(px_4, rot_2, chW_3, m5_0, m4a_0, m4b_0);
    if((m5_0.err_0) < (best_0.err_0))
    {
        best_0 = m5_0;
    }
    if((m4a_0.err_0) < (best_0.err_0))
    {
        best_0 = m4a_0;
    }
    if((m4b_0.err_0) < (best_0.err_0))
    {
        best_0 = m4b_0;
    }
    return;
}

[numthreads(8, 8, 1)]
void cs_encode_bcn_ext(uint3 gid_0 : SV_DispatchThreadID)
{
    uint srcW_0 = u_bcn_0.dims_0.x;
    uint srcH_0 = u_bcn_0.dims_0.y;
    uint _S98 = max((srcH_0 + 3U) >> 2U, 1U);
    bool normalW_0;
    if((gid_0.x) >= (max((srcW_0 + 3U) >> 2U, 1U)))
    {
        normalW_0 = true;
    }
    else
    {
        normalW_0 = (gid_0.y) >= _S98;
    }
    if(normalW_0)
    {
        return;
    }
    uint flags_0 = u_bcn_0.dims_0.w;
    bool skipTex0_0 = (flags_0 & 4U) != 0U;
    bool skipTex1_0 = (flags_0 & 8U) != 0U;
    if(skipTex0_0)
    {
        normalW_0 = skipTex1_0;
    }
    else
    {
        normalW_0 = false;
    }
    if(normalW_0)
    {
        return;
    }
    int2 _S99 = int2(int(srcW_0) - 1L, int(srcH_0) - 1L);
    int2 _S100 = int2(gid_0.xy * 4U);
    uint outIdx_0 = gid_0.y * u_bcn_0.dims_0.z + gid_0.x;
    bool uniW_0 = (flags_0 & 16U) != 0U;
    bool doMode5Tex1_0 = (flags_0 & 1U) != 0U;
    bool doBc5Tex1_0 = (flags_0 & 2U) != 0U;
    bool tex0Mode5Alpha_0 = (flags_0 & 32U) != 0U;
    bool tex1AnisoAlign_0 = (flags_0 & 64U) != 0U;
    bool tex0AnisoAlign_0 = (flags_0 & 128U) != 0U;
    uint dy_0;
    uint dx_0;
    float4 wN_0;
    if(!skipTex0_0)
    {
        float4  px0_0[16L];
        dy_0 = 0U;
        for(;;)
        {
            if(dy_0 < 4U)
            {
            }
            else
            {
                break;
            }
            dx_0 = 0U;
            for(;;)
            {
                if(dx_0 < 4U)
                {
                }
                else
                {
                    break;
                }
                px0_0[dy_0 * 4U + dx_0] = round(clamp(src0_0.Load(int3(min(_S100 + int2(int(dx_0), int(dy_0)), _S99), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);
                dx_0 = dx_0 + 1U;
            }
            dy_0 = dy_0 + 1U;
        }
        if(tex0AnisoAlign_0)
        {
            aniso_sign_align_block_0(px0_0);
        }
        if(tex0Mode5Alpha_0)
        {
            if(uniW_0)
            {
                wN_0 = float4(1.0f, 1.0f, 1.0f, 4.0f);
            }
            else
            {
                wN_0 = float4(1.0f, 1.25f, 0.85000002384185791f, 4.0f);
            }
        }
        else
        {
            if(uniW_0)
            {
                wN_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                wN_0 = float4(1.0f, 1.25f, 0.85000002384185791f, 1.1499999761581421f);
            }
        }
        Bc7Cand_0 c0_0 = encode_bc7_mode6_0(px0_0, wN_0);
        Bc7Cand_0 c0_1;
        if(tex0Mode5Alpha_0)
        {
            Bc7Cand_0 m5a_0 = encode_bc7_mode5_0(px0_0, 0U, wN_0);
            if((m5a_0.err_0) < (c0_0.err_0))
            {
                c0_1 = m5a_0;
            }
            else
            {
                c0_1 = c0_0;
            }
        }
        else
        {
            c0_1 = c0_0;
        }
        bcOut0_0[outIdx_0] = c0_1.bits_0;
    }
    if(!skipTex1_0)
    {
        float4  px1_0[16L];
        dy_0 = 0U;
        for(;;)
        {
            if(dy_0 < 4U)
            {
            }
            else
            {
                break;
            }
            dx_0 = 0U;
            for(;;)
            {
                if(dx_0 < 4U)
                {
                }
                else
                {
                    break;
                }
                px1_0[dy_0 * 4U + dx_0] = round(clamp(src1_0.Load(int3(min(_S100 + int2(int(dx_0), int(dy_0)), _S99), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);
                dx_0 = dx_0 + 1U;
            }
            dy_0 = dy_0 + 1U;
        }
        if(tex1AnisoAlign_0)
        {
            aniso_sign_align_block_0(px1_0);
        }
        if(doBc5Tex1_0)
        {
            float  nx_0[16L];
            float  ny_0[16L];
            dx_0 = 0U;
            for(;;)
            {
                if(dx_0 < 16U)
                {
                }
                else
                {
                    break;
                }
                uint _S101 = dx_0;
                nx_0[dx_0] = px1_0[_S101].x;
                ny_0[dx_0] = px1_0[_S101].y;
                dx_0 = dx_0 + 1U;
            }
            uint2 rBlk_0 = encode_bc4_channel_0(nx_0);
            uint2 gBlk_0 = encode_bc4_channel_0(ny_0);
            bcOut1_0[outIdx_0] = uint4(rBlk_0.x, rBlk_0.y, gBlk_0.x, gBlk_0.y);
        }
        else
        {
            if((flags_0 & 256U) != 0U)
            {
                normalW_0 = !uniW_0;
            }
            else
            {
                normalW_0 = false;
            }
            if(normalW_0)
            {
                normalW_0 = !tex1AnisoAlign_0;
            }
            else
            {
                normalW_0 = false;
            }
            if(uniW_0)
            {
                wN_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                if(normalW_0)
                {
                    wN_0 = float4(2.7999999523162842f, 2.7999999523162842f, 0.75f, 0.89999997615814209f);
                }
                else
                {
                    wN_0 = float4(1.4500000476837158f, 1.4500000476837158f, 1.0f, 0.85000002384185791f);
                }
            }
            Bc7Cand_0 _S102 = encode_bc7_mode6_0(px1_0, wN_0);
            Bc7Cand_0 best1_0 = _S102;
            if(doMode5Tex1_0)
            {
                if(normalW_0)
                {
                    dx_0 = 1U;
                    for(;;)
                    {
                        if(dx_0 <= 2U)
                        {
                        }
                        else
                        {
                            break;
                        }
                        encode_bc7_rot_m5_m4_0(px1_0, dx_0, wN_0, best1_0);
                        dx_0 = dx_0 + 1U;
                    }
                }
                else
                {
                    dx_0 = 1U;
                    for(;;)
                    {
                        if(dx_0 <= 2U)
                        {
                        }
                        else
                        {
                            break;
                        }
                        Bc7Cand_0 m5_1 = encode_bc7_mode5_0(px1_0, dx_0, wN_0);
                        if((m5_1.err_0) < (best1_0.err_0))
                        {
                            best1_0 = m5_1;
                        }
                        dx_0 = dx_0 + 1U;
                    }
                }
            }
            bcOut1_0[outIdx_0] = best1_0.bits_0;
        }
    }
    return;
}

