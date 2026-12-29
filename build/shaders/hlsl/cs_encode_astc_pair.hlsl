#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct AstcCfg_0
{
    uint4 dims_0;
};

cbuffer u_astc_0 : register(b0)
{
    AstcCfg_0 u_astc_0;
}
Texture2D<float4 > src1_0 : register(t1);

RWStructuredBuffer<uint4 > astcOut0_0 : register(u2);

Texture2D<float4 > src0_0 : register(t0);

RWStructuredBuffer<uint4 > astcOut1_0 : register(u3);

struct AstcCand_0
{
    uint4 bits_0;
    float err_0;
};

AstcCand_0 astc_encode_void_extent_0(inout float4  px_0[16L], float4 chW_0)
{
    float4 _S1 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    uint i_0 = 0U;
    float4 avg_0 = _S1;
    for(;;)
    {
        if(i_0 < 16U)
        {
        }
        else
        {
            break;
        }
        float4 avg_1 = avg_0 + px_0[i_0];
        i_0 = i_0 + 1U;
        avg_0 = avg_1;
    }
    float4 avg_2 = avg_0 * 0.0625f;
    uint r_0 = uint(clamp(round(avg_2.x), 0.0f, 255.0f));
    uint g_0 = uint(clamp(round(avg_2.y), 0.0f, 255.0f));
    uint b_0 = uint(clamp(round(avg_2.z), 0.0f, 255.0f));
    uint a_0 = uint(clamp(round(avg_2.w), 0.0f, 255.0f));
    float4 _S2 = float4(float(r_0), float(g_0), float(b_0), float(a_0));
    i_0 = 0U;
    float err_1 = 0.0f;
    for(;;)
    {
        if(i_0 < 16U)
        {
        }
        else
        {
            break;
        }
        float4 d_0 = (px_0[i_0] - _S2) * chW_0;
        float err_2 = err_1 + dot(d_0, d_0);
        i_0 = i_0 + 1U;
        err_1 = err_2;
    }
    AstcCand_0 c_0;
    c_0.bits_0 = uint4(4294966780U, 4294967295U, (r_0 * 257U) | ((g_0 * 257U) << 16U), (b_0 * 257U) | ((a_0 * 257U) << 16U));
    c_0.err_0 = err_1;
    return c_0;
}

float astc_w4_0(uint q_0)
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
            return 8.0f;
        }
    case 3U:
        {
            return 12.0f;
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
            return 25.0f;
        }
    case 7U:
        {
            return 29.0f;
        }
    case 8U:
        {
            return 35.0f;
        }
    case 9U:
        {
            return 39.0f;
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
            return 52.0f;
        }
    case 13U:
        {
            return 56.0f;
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

void astc_pca_endpoints4_0(inout float4  px_1[16L], float4 chW_1, out float4 ep0_0, out float4 ep1_0)
{
    float4 acc_0;
    float4 _S3 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    uint i_1 = 0U;
    float4 mu_0 = _S3;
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
    float4 dSeed_0 = _S3;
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
        float4 d_1 = (px_1[i_1] - mu_2) * chW_1;
        float dl2_0 = dot(d_1, d_1);
        if(dl2_0 > dSeedLen2_0)
        {
            dSeedLen2_0 = dl2_0;
            dSeed_0 = d_1;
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
        acc_0 = _S3;
        for(;;)
        {
            if(i_1 < 16U)
            {
            }
            else
            {
                break;
            }
            float4 d_2 = (px_1[i_1] - mu_2) * chW_1;
            float4 acc_1 = acc_0 + d_2 * dot(d_2, dir_1);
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
        float t_0 = dot((px_1[i_1] - mu_2) * chW_1, dir_1);
        float _S4 = min(tMin_0, t_0);
        float _S5 = max(tMax_0, t_0);
        uint _S6 = i_1 + 1U;
        tMin_0 = _S4;
        tMax_0 = _S5;
        i_1 = _S6;
    }
    float4 invW_0 = float4(1.0f, 1.0f, 1.0f, 1.0f) / max(chW_1, float4(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float4 _S7 = float4(255.0f, 255.0f, 255.0f, 255.0f);
    ep0_0 = clamp(mu_2 + dir_1 * tMin_0 * invW_0, _S3, _S7);
    float4 _S8 = clamp(mu_2 + dir_1 * tMax_0 * invW_0, _S3, _S7);
    ep1_0 = _S8;
    float4 dSpan_0 = (_S8 - ep0_0) * chW_1;
    float dLen2_0 = dot(dSpan_0, dSpan_0);
    if(dLen2_0 > 9.9999997473787516e-05f)
    {
        float _S9 = 1.0f / dLen2_0;
        i_1 = 0U;
        float a00_0 = 0.0f;
        float a01_0 = 0.0f;
        float a11_0 = 0.0f;
        acc_0 = _S3;
        float4 b1_0 = _S3;
        for(;;)
        {
            if(i_1 < 16U)
            {
            }
            else
            {
                break;
            }
            float w1_0 = astc_w4_0(uint(clamp(round(clamp(dot((px_1[i_1] - ep0_0) * chW_1, dSpan_0) * _S9, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f))) * 0.015625f;
            float w0_0 = 1.0f - w1_0;
            float a00_1 = a00_0 + w0_0 * w0_0;
            float a01_1 = a01_0 + w0_0 * w1_0;
            float a11_1 = a11_0 + w1_0 * w1_0;
            float4 b0_0 = acc_0 + px_1[i_1] * w0_0;
            float4 b1_1 = b1_0 + px_1[i_1] * w1_0;
            i_1 = i_1 + 1U;
            a00_0 = a00_1;
            a01_0 = a01_1;
            a11_0 = a11_1;
            acc_0 = b0_0;
            b1_0 = b1_1;
        }
        float det_0 = a00_0 * a11_0 - a01_0 * a01_0;
        if(det_0 > 9.9999997473787516e-05f)
        {
            float invD_0 = 1.0f / det_0;
            ep0_0 = clamp((acc_0 * a11_0 - b1_0 * a01_0) * invD_0, _S3, _S7);
            ep1_0 = clamp((b1_0 * a00_0 - acc_0 * a01_0) * invD_0, _S3, _S7);
        }
    }
    return;
}

uint astc_unq192_0(uint trit_0, uint m6_0)
{
    uint A_0;
    if((m6_0 & 1U) != 0U)
    {
        A_0 = 511U;
    }
    else
    {
        A_0 = 0U;
    }
    return (A_0 & 128U) | (((trit_0 * 5U + ((((m6_0 >> 1U) & 31U) << 4U) | ((m6_0 >> 5U) & 1U))) ^ A_0) >> 2U);
}

uint3 astc_quant192_0(float xf_0)
{
    uint x_0 = uint(clamp(round(xf_0), 0.0f, 255.0f));
    uint a_1;
    if(x_0 >= 128U)
    {
        a_1 = 1U;
    }
    else
    {
        a_1 = 0U;
    }
    uint xFold_0;
    if(a_1 != 0U)
    {
        xFold_0 = 255U - x_0;
    }
    else
    {
        xFold_0 = x_0;
    }
    int _S10 = clamp(int(round(float(xFold_0) * 0.75396823883056641f)), int(0), 95L);
    uint bestErr_0 = 9999U;
    uint bestT_0 = 0U;
    uint bestM_0 = 0U;
    uint bestU_0 = 0U;
    int d_3 = -1L;
    for(;;)
    {
        if(d_3 <= 1L)
        {
        }
        else
        {
            break;
        }
        uint _S11 = uint(clamp(_S10 + d_3, int(0), 95L));
        uint u_0 = _S11 / 3U;
        uint tr_0 = _S11 - u_0 * 3U;
        uint m_0 = (u_0 << 1U) | a_1;
        uint uq_0 = astc_unq192_0(tr_0, m_0);
        uint e_0;
        if(uq_0 > x_0)
        {
            e_0 = uq_0 - x_0;
        }
        else
        {
            e_0 = x_0 - uq_0;
        }
        if(e_0 < bestErr_0)
        {
            bestErr_0 = e_0;
            bestT_0 = tr_0;
            bestM_0 = m_0;
            bestU_0 = uq_0;
        }
        d_3 = d_3 + 1L;
    }
    return uint3(bestT_0, bestM_0, bestU_0);
}

uint astc_encode_trit5_0(uint t0_0, uint t1_0, uint t2_0, uint t3_0, uint t4_0)
{
    bool _S12 = t2_0 == 2U;
    bool _S13;
    if(_S12)
    {
        _S13 = t1_0 == 2U;
    }
    else
    {
        _S13 = false;
    }
    uint C_0;
    if(_S13)
    {
        C_0 = (t0_0 & 3U) | 12U;
    }
    else
    {
        if(_S12)
        {
            C_0 = (((t1_0 & 1U) << 4U) | ((t0_0 & 3U) << 2U)) | 3U;
        }
        else
        {
            C_0 = (((t2_0 & 1U) << 4U) | ((t1_0 & 3U) << 2U)) | (t0_0 & 3U);
        }
    }
    bool _S14 = t4_0 == 2U;
    if(_S14)
    {
        _S13 = t3_0 == 2U;
    }
    else
    {
        _S13 = false;
    }
    if(_S13)
    {
        return (((C_0 & 28U) << 3U) | 28U) | (C_0 & 3U);
    }
    else
    {
        if(_S14)
        {
            return (((t3_0 & 1U) << 7U) | 96U) | C_0;
        }
    }
    return (((t4_0 & 1U) << 7U) | ((t3_0 & 3U) << 5U)) | C_0;
}

void astc_or_word_0(inout uint4 w_0, uint idx_0, uint val_0)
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

void astc_put_bits_0(inout uint4 w_1, inout uint pos_0, uint val_1, uint nbits_0)
{
    uint wi_0 = pos_0 >> 5U;
    uint bo_0 = pos_0 & 31U;
    uint v_0 = val_1 & ((1U << nbits_0) - 1U);
    astc_or_word_0(w_1, wi_0, v_0 << bo_0);
    if((bo_0 + nbits_0) > 32U)
    {
        astc_or_word_0(w_1, wi_0 + 1U, v_0 >> (32U - bo_0));
    }
    pos_0 = pos_0 + nbits_0;
    return;
}

void astc_pack_bise6_192_0(inout uint4 blk_0, uint t0_1, uint m0_0, uint t1_1, uint m1_0, uint t2_1, uint m2_0, uint t3_1, uint m3_0, uint t4_1, uint m4_0, uint t5_0, uint m5_0)
{
    uint T0_0 = astc_encode_trit5_0(t0_1, t1_1, t2_1, t3_1, t4_1);
    uint pos_1 = 17U;
    astc_put_bits_0(blk_0, pos_1, m0_0, 6U);
    astc_put_bits_0(blk_0, pos_1, T0_0 & 3U, 2U);
    astc_put_bits_0(blk_0, pos_1, m1_0, 6U);
    astc_put_bits_0(blk_0, pos_1, (T0_0 >> 2U) & 3U, 2U);
    astc_put_bits_0(blk_0, pos_1, m2_0, 6U);
    astc_put_bits_0(blk_0, pos_1, (T0_0 >> 4U) & 1U, 1U);
    astc_put_bits_0(blk_0, pos_1, m3_0, 6U);
    astc_put_bits_0(blk_0, pos_1, (T0_0 >> 5U) & 3U, 2U);
    astc_put_bits_0(blk_0, pos_1, m4_0, 6U);
    astc_put_bits_0(blk_0, pos_1, (T0_0 >> 7U) & 1U, 1U);
    astc_put_bits_0(blk_0, pos_1, m5_0, 6U);
    astc_put_bits_0(blk_0, pos_1, t5_0 & 3U, 2U);
    return;
}

AstcCand_0 astc_encode_rgb_4b_192_0(inout float4  px_2[16L], float4 ep0_1, float4 ep1_1, float4 chW_2, out float4 resSq_0)
{
    uint3 qr0_0 = astc_quant192_0(ep0_1.x);
    uint3 qr1_0 = astc_quant192_0(ep1_1.x);
    uint3 qg0_0 = astc_quant192_0(ep0_1.y);
    uint3 qg1_0 = astc_quant192_0(ep1_1.y);
    uint3 qb0_0 = astc_quant192_0(ep0_1.z);
    uint3 qb1_0 = astc_quant192_0(ep1_1.z);
    uint3 qr0_1;
    uint3 qg0_1;
    uint3 qb0_1;
    uint3 qr1_1;
    uint3 qg1_1;
    uint3 qb1_1;
    if((qr0_0.z + qg0_0.z + qb0_0.z) > (qr1_0.z + qg1_0.z + qb1_0.z))
    {
        qr0_1 = qr1_0;
        qg0_1 = qg1_0;
        qb0_1 = qb1_0;
        qr1_1 = qr0_0;
        qg1_1 = qg0_0;
        qb1_1 = qb0_0;
    }
    else
    {
        qr0_1 = qr0_0;
        qg0_1 = qg0_0;
        qb0_1 = qb0_0;
        qr1_1 = qr1_0;
        qg1_1 = qg1_0;
        qb1_1 = qb1_0;
    }
    float3 c0_0 = float3(float(qr0_1.z), float(qg0_1.z), float(qb0_1.z));
    float3 c1_0 = float3(float(qr1_1.z), float(qg1_1.z), float(qb1_1.z));
    float3 _S15 = chW_2.xyz;
    float3 dSpan_1 = (c1_0 - c0_0) * _S15;
    float dLen2_1 = dot(dSpan_1, dSpan_1);
    float _S16;
    if(dLen2_1 > 9.99999997475242708e-07f)
    {
        _S16 = 1.0f / dLen2_1;
    }
    else
    {
        _S16 = 0.0f;
    }
    resSq_0 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    uint i_2 = 0U;
    uint ws0_0 = 0U;
    uint ws1_0 = 0U;
    for(;;)
    {
        if(i_2 < 16U)
        {
        }
        else
        {
            break;
        }
        uint q_1 = uint(clamp(round(clamp(dot((px_2[i_2].xyz - c0_0) * _S15, dSpan_1) * _S16, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f));
        float w_2 = astc_w4_0(q_1);
        float4 diff_0 = (px_2[i_2] - float4(floor((c0_0 * (64.0f - w_2) + c1_0 * w_2 + 32.0f) * 0.015625f), 255.0f)) * chW_2;
        resSq_0 = resSq_0 + diff_0 * diff_0;
        if(i_2 < 8U)
        {
            ws0_0 = ws0_0 | (q_1 << (i_2 * 4U));
        }
        else
        {
            ws1_0 = ws1_0 | (q_1 << ((i_2 - 8U) * 4U));
        }
        i_2 = i_2 + 1U;
    }
    uint4 blk_1 = uint4(66114U, 0U, 0U, 0U);
    astc_pack_bise6_192_0(blk_1, qr0_1.x, qr0_1.y, qr1_1.x, qr1_1.y, qg0_1.x, qg0_1.y, qg1_1.x, qg1_1.y, qb0_1.x, qb0_1.y, qb1_1.x, qb1_1.y);
    blk_1[3L] = (blk_1[3L]) | (reversebits(ws0_0));
    blk_1[2L] = (blk_1[2L]) | (reversebits(ws1_0));
    AstcCand_0 outC_0;
    outC_0.bits_0 = blk_1;
    outC_0.err_0 = resSq_0.x + resSq_0.y + resSq_0.z + resSq_0.w;
    return outC_0;
}

float astc_w3_0(uint q_2)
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

void astc_pack_bise8_0(inout uint4 blk_2, uint b_1, uint t0_2, uint m0_1, uint t1_2, uint m1_1, uint t2_2, uint m2_1, uint t3_2, uint m3_1, uint t4_2, uint m4_1, uint t5_1, uint m5_1, uint t6_0, uint m6_1, uint t7_0, uint m7_0)
{
    uint T0_1 = astc_encode_trit5_0(t0_2, t1_2, t2_2, t3_2, t4_2);
    uint T1_0 = astc_encode_trit5_0(t5_1, t6_0, t7_0, 0U, 0U);
    uint pos_2 = 17U;
    astc_put_bits_0(blk_2, pos_2, m0_1, b_1);
    astc_put_bits_0(blk_2, pos_2, T0_1 & 3U, 2U);
    astc_put_bits_0(blk_2, pos_2, m1_1, b_1);
    astc_put_bits_0(blk_2, pos_2, (T0_1 >> 2U) & 3U, 2U);
    astc_put_bits_0(blk_2, pos_2, m2_1, b_1);
    astc_put_bits_0(blk_2, pos_2, (T0_1 >> 4U) & 1U, 1U);
    astc_put_bits_0(blk_2, pos_2, m3_1, b_1);
    astc_put_bits_0(blk_2, pos_2, (T0_1 >> 5U) & 3U, 2U);
    astc_put_bits_0(blk_2, pos_2, m4_1, b_1);
    astc_put_bits_0(blk_2, pos_2, (T0_1 >> 7U) & 1U, 1U);
    astc_put_bits_0(blk_2, pos_2, m5_1, b_1);
    astc_put_bits_0(blk_2, pos_2, T1_0 & 3U, 2U);
    astc_put_bits_0(blk_2, pos_2, m6_1, b_1);
    astc_put_bits_0(blk_2, pos_2, (T1_0 >> 2U) & 3U, 2U);
    astc_put_bits_0(blk_2, pos_2, m7_0, b_1);
    astc_put_bits_0(blk_2, pos_2, (T1_0 >> 4U) & 1U, 1U);
    return;
}

AstcCand_0 astc_encode_rgba_3b_192_0(inout float4  px_3[16L], float4 ep0_2, float4 ep1_2, float4 chW_3, out float4 resSq_1)
{
    uint3 qr0_2 = astc_quant192_0(ep0_2.x);
    uint3 qr1_2 = astc_quant192_0(ep1_2.x);
    uint3 qg0_2 = astc_quant192_0(ep0_2.y);
    uint3 qg1_2 = astc_quant192_0(ep1_2.y);
    uint3 qb0_2 = astc_quant192_0(ep0_2.z);
    uint3 qb1_2 = astc_quant192_0(ep1_2.z);
    uint3 qa0_0 = astc_quant192_0(ep0_2.w);
    uint3 qa1_0 = astc_quant192_0(ep1_2.w);
    uint3 qr0_3;
    uint3 qg0_3;
    uint3 qb0_3;
    uint3 qa0_1;
    uint3 qr1_3;
    uint3 qg1_3;
    uint3 qb1_3;
    uint3 qa1_1;
    if((qr0_2.z + qg0_2.z + qb0_2.z) > (qr1_2.z + qg1_2.z + qb1_2.z))
    {
        qr0_3 = qr1_2;
        qg0_3 = qg1_2;
        qb0_3 = qb1_2;
        qa0_1 = qa1_0;
        qr1_3 = qr0_2;
        qg1_3 = qg0_2;
        qb1_3 = qb0_2;
        qa1_1 = qa0_0;
    }
    else
    {
        qr0_3 = qr0_2;
        qg0_3 = qg0_2;
        qb0_3 = qb0_2;
        qa0_1 = qa0_0;
        qr1_3 = qr1_2;
        qg1_3 = qg1_2;
        qb1_3 = qb1_2;
        qa1_1 = qa1_0;
    }
    float4 c0_1 = float4(float(qr0_3.z), float(qg0_3.z), float(qb0_3.z), float(qa0_1.z));
    float4 c1_1 = float4(float(qr1_3.z), float(qg1_3.z), float(qb1_3.z), float(qa1_1.z));
    float4 dSpan_2 = (c1_1 - c0_1) * chW_3;
    float dLen2_2 = dot(dSpan_2, dSpan_2);
    float _S17;
    if(dLen2_2 > 9.99999997475242708e-07f)
    {
        _S17 = 1.0f / dLen2_2;
    }
    else
    {
        _S17 = 0.0f;
    }
    resSq_1 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    uint i_3 = 0U;
    uint ws0_1 = 0U;
    uint ws1_1 = 0U;
    for(;;)
    {
        if(i_3 < 16U)
        {
        }
        else
        {
            break;
        }
        uint q_3 = uint(clamp(round(clamp(dot((px_3[i_3] - c0_1) * chW_3, dSpan_2) * _S17, 0.0f, 1.0f) * 7.0f), 0.0f, 7.0f));
        float w_3 = astc_w3_0(q_3);
        float4 diff_1 = (px_3[i_3] - floor((c0_1 * (64.0f - w_3) + c1_1 * w_3 + 32.0f) * 0.015625f)) * chW_3;
        resSq_1 = resSq_1 + diff_1 * diff_1;
        uint bitPos_0 = i_3 * 3U;
        if(bitPos_0 < 32U)
        {
            uint ws0_2 = ws0_1 | (q_3 << bitPos_0);
            uint ws1_2;
            if((bitPos_0 + 3U) > 32U)
            {
                ws1_2 = ws1_1 | (q_3 >> (32U - bitPos_0));
            }
            else
            {
                ws1_2 = ws1_1;
            }
            ws0_1 = ws0_2;
            ws1_1 = ws1_2;
        }
        else
        {
            ws1_1 = ws1_1 | (q_3 << (bitPos_0 - 32U));
        }
        i_3 = i_3 + 1U;
    }
    uint4 blk_3 = uint4(98387U, 0U, 0U, 0U);
    astc_pack_bise8_0(blk_3, 6U, qr0_3.x, qr0_3.y, qr1_3.x, qr1_3.y, qg0_3.x, qg0_3.y, qg1_3.x, qg1_3.y, qb0_3.x, qb0_3.y, qb1_3.x, qb1_3.y, qa0_1.x, qa0_1.y, qa1_1.x, qa1_1.y);
    blk_3[3L] = (blk_3[3L]) | (reversebits(ws0_1));
    blk_3[2L] = (blk_3[2L]) | (reversebits(ws1_1));
    AstcCand_0 outC_1;
    outC_1.bits_0 = blk_3;
    outC_1.err_0 = resSq_1.x + resSq_1.y + resSq_1.z + resSq_1.w;
    return outC_1;
}

uint astc_unq48_0(uint trit_1, uint m4_2)
{
    uint A_1;
    if((m4_2 & 1U) != 0U)
    {
        A_1 = 511U;
    }
    else
    {
        A_1 = 0U;
    }
    uint dcb_0 = (m4_2 >> 1U) & 7U;
    return (A_1 & 128U) | (((trit_1 * 22U + ((dcb_0 << 6U) | dcb_0)) ^ A_1) >> 2U);
}

uint3 astc_quant48_0(float xf_1)
{
    uint x_1 = uint(clamp(round(xf_1), 0.0f, 255.0f));
    uint a_2;
    if(x_1 >= 128U)
    {
        a_2 = 1U;
    }
    else
    {
        a_2 = 0U;
    }
    uint xFold_1;
    if(a_2 != 0U)
    {
        xFold_1 = 255U - x_1;
    }
    else
    {
        xFold_1 = x_1;
    }
    int _S18 = clamp(int(round(float(xFold_1) * 0.18548387289047241f)), int(0), 23L);
    uint bestErr_1 = 9999U;
    uint bestT_1 = 0U;
    uint bestM_1 = 0U;
    uint bestU_1 = 0U;
    int d_4 = -1L;
    for(;;)
    {
        if(d_4 <= 1L)
        {
        }
        else
        {
            break;
        }
        uint _S19 = uint(clamp(_S18 + d_4, int(0), 23L));
        uint u_1 = _S19 / 3U;
        uint tr_1 = _S19 - u_1 * 3U;
        uint m_1 = (u_1 << 1U) | a_2;
        uint uq_1 = astc_unq48_0(tr_1, m_1);
        uint e_1;
        if(uq_1 > x_1)
        {
            e_1 = uq_1 - x_1;
        }
        else
        {
            e_1 = x_1 - uq_1;
        }
        if(e_1 < bestErr_1)
        {
            bestErr_1 = e_1;
            bestT_1 = tr_1;
            bestM_1 = m_1;
            bestU_1 = uq_1;
        }
        d_4 = d_4 + 1L;
    }
    return uint3(bestT_1, bestM_1, bestU_1);
}

AstcCand_0 astc_encode_rgba_4b_48_0(inout float4  px_4[16L], float4 ep0_3, float4 ep1_3, float4 chW_4)
{
    uint3 qr0_4 = astc_quant48_0(ep0_3.x);
    uint3 qr1_4 = astc_quant48_0(ep1_3.x);
    uint3 qg0_4 = astc_quant48_0(ep0_3.y);
    uint3 qg1_4 = astc_quant48_0(ep1_3.y);
    uint3 qb0_4 = astc_quant48_0(ep0_3.z);
    uint3 qb1_4 = astc_quant48_0(ep1_3.z);
    uint3 qa0_2 = astc_quant48_0(ep0_3.w);
    uint3 qa1_2 = astc_quant48_0(ep1_3.w);
    uint3 qr0_5;
    uint3 qg0_5;
    uint3 qb0_5;
    uint3 qa0_3;
    uint3 qr1_5;
    uint3 qg1_5;
    uint3 qb1_5;
    uint3 qa1_3;
    if((qr0_4.z + qg0_4.z + qb0_4.z) > (qr1_4.z + qg1_4.z + qb1_4.z))
    {
        qr0_5 = qr1_4;
        qg0_5 = qg1_4;
        qb0_5 = qb1_4;
        qa0_3 = qa1_2;
        qr1_5 = qr0_4;
        qg1_5 = qg0_4;
        qb1_5 = qb0_4;
        qa1_3 = qa0_2;
    }
    else
    {
        qr0_5 = qr0_4;
        qg0_5 = qg0_4;
        qb0_5 = qb0_4;
        qa0_3 = qa0_2;
        qr1_5 = qr1_4;
        qg1_5 = qg1_4;
        qb1_5 = qb1_4;
        qa1_3 = qa1_2;
    }
    float4 c0_2 = float4(float(qr0_5.z), float(qg0_5.z), float(qb0_5.z), float(qa0_3.z));
    float4 c1_2 = float4(float(qr1_5.z), float(qg1_5.z), float(qb1_5.z), float(qa1_3.z));
    float4 dSpan_3 = (c1_2 - c0_2) * chW_4;
    float dLen2_3 = dot(dSpan_3, dSpan_3);
    float _S20;
    if(dLen2_3 > 9.99999997475242708e-07f)
    {
        _S20 = 1.0f / dLen2_3;
    }
    else
    {
        _S20 = 0.0f;
    }
    uint i_4 = 0U;
    float err_3 = 0.0f;
    uint ws0_3 = 0U;
    uint ws1_3 = 0U;
    for(;;)
    {
        if(i_4 < 16U)
        {
        }
        else
        {
            break;
        }
        uint q_4 = uint(clamp(round(clamp(dot((px_4[i_4] - c0_2) * chW_4, dSpan_3) * _S20, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f));
        float w_4 = astc_w4_0(q_4);
        float4 diff_2 = (px_4[i_4] - floor((c0_2 * (64.0f - w_4) + c1_2 * w_4 + 32.0f) * 0.015625f)) * chW_4;
        float err_4 = err_3 + dot(diff_2, diff_2);
        if(i_4 < 8U)
        {
            ws0_3 = ws0_3 | (q_4 << (i_4 * 4U));
        }
        else
        {
            ws1_3 = ws1_3 | (q_4 << ((i_4 - 8U) * 4U));
        }
        i_4 = i_4 + 1U;
        err_3 = err_4;
    }
    uint4 blk_4 = uint4(98882U, 0U, 0U, 0U);
    astc_pack_bise8_0(blk_4, 4U, qr0_5.x, qr0_5.y, qr1_5.x, qr1_5.y, qg0_5.x, qg0_5.y, qg1_5.x, qg1_5.y, qb0_5.x, qb0_5.y, qb1_5.x, qb1_5.y, qa0_3.x, qa0_3.y, qa1_3.x, qa1_3.y);
    blk_4[3L] = (blk_4[3L]) | (reversebits(ws0_3));
    blk_4[2L] = (blk_4[2L]) | (reversebits(ws1_3));
    AstcCand_0 outC_2;
    outC_2.bits_0 = blk_4;
    outC_2.err_0 = err_3;
    return outC_2;
}

float4 astc_set_ch_0(float4 v_1, uint ch_0, float val_2)
{
    if(ch_0 == 0U)
    {
        return float4(val_2, v_1.y, v_1.z, v_1.w);
    }
    if(ch_0 == 1U)
    {
        return float4(v_1.x, val_2, v_1.z, v_1.w);
    }
    if(ch_0 == 2U)
    {
        return float4(v_1.x, v_1.y, val_2, v_1.w);
    }
    return float4(v_1.x, v_1.y, v_1.z, val_2);
}

float astc_pick_ch_0(float4 v_2, uint ch_1)
{
    if(ch_1 == 0U)
    {
        return v_2.x;
    }
    if(ch_1 == 1U)
    {
        return v_2.y;
    }
    if(ch_1 == 2U)
    {
        return v_2.z;
    }
    return v_2.w;
}

float astc_w2_0(uint q_5)
{
    switch(q_5)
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

AstcCand_0 astc_encode_dual_2b_48_0(inout float4  px_5[16L], uint ccs_0, float4 chW_5)
{
    float4 acc_2;
    float4 p0W_0 = astc_set_ch_0(chW_5, ccs_0, 0.0f);
    float4 _S21 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float sMin_0 = 255.0f;
    float sMax_0 = 0.0f;
    uint i_5 = 0U;
    float4 mu_3 = _S21;
    for(;;)
    {
        if(i_5 < 16U)
        {
        }
        else
        {
            break;
        }
        float s_0 = astc_pick_ch_0(px_5[i_5], ccs_0);
        float _S22 = min(sMin_0, s_0);
        float _S23 = max(sMax_0, s_0);
        float4 mu_4 = mu_3 + px_5[i_5];
        uint _S24 = i_5 + 1U;
        sMin_0 = _S22;
        sMax_0 = _S23;
        i_5 = _S24;
        mu_3 = mu_4;
    }
    float4 mu_5 = mu_3 * 0.0625f;
    float dSeedLen2_1 = 0.0f;
    float4 dSeed_1 = _S21;
    i_5 = 0U;
    for(;;)
    {
        if(i_5 < 16U)
        {
        }
        else
        {
            break;
        }
        float4 d_5 = (px_5[i_5] - mu_5) * p0W_0;
        float dl2_1 = dot(d_5, d_5);
        if(dl2_1 > dSeedLen2_1)
        {
            dSeedLen2_1 = dl2_1;
            dSeed_1 = d_5;
        }
        i_5 = i_5 + 1U;
    }
    float4 dir_2;
    if(dSeedLen2_1 > 9.99999997475242708e-07f)
    {
        dir_2 = dSeed_1 * rsqrt(dSeedLen2_1);
    }
    else
    {
        dir_2 = normalize(astc_set_ch_0(float4(1.0f, 1.0f, 1.0f, 1.0f), ccs_0, 0.0f));
    }
    float4 dir_3 = dir_2;
    uint it_1 = 0U;
    for(;;)
    {
        if(it_1 < 2U)
        {
        }
        else
        {
            break;
        }
        i_5 = 0U;
        acc_2 = _S21;
        for(;;)
        {
            if(i_5 < 16U)
            {
            }
            else
            {
                break;
            }
            float4 d_6 = (px_5[i_5] - mu_5) * p0W_0;
            float4 acc_3 = acc_2 + d_6 * dot(d_6, dir_3);
            i_5 = i_5 + 1U;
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
    i_5 = 0U;
    for(;;)
    {
        if(i_5 < 16U)
        {
        }
        else
        {
            break;
        }
        float t_1 = dot((px_5[i_5] - mu_5) * p0W_0, dir_3);
        float _S25 = min(tMin_1, t_1);
        float _S26 = max(tMax_1, t_1);
        uint _S27 = i_5 + 1U;
        tMin_1 = _S25;
        tMax_1 = _S26;
        i_5 = _S27;
    }
    float4 invW_1 = float4(1.0f, 1.0f, 1.0f, 1.0f) / max(p0W_0, float4(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float4 _S28 = float4(255.0f, 255.0f, 255.0f, 255.0f);
    float4 ep0_4 = clamp(mu_5 + dir_3 * tMin_1 * invW_1, _S21, _S28);
    float4 ep1_4 = clamp(mu_5 + dir_3 * tMax_1 * invW_1, _S21, _S28);
    float4 dRef_0 = (ep1_4 - ep0_4) * p0W_0;
    float dRef2_0 = dot(dRef_0, dRef_0);
    float err_5;
    float4 ep0_5;
    float4 ep1_5;
    if(dRef2_0 > 9.9999997473787516e-05f)
    {
        float _S29 = 1.0f / dRef2_0;
        i_5 = 0U;
        err_5 = 0.0f;
        float a01_2 = 0.0f;
        float a11_2 = 0.0f;
        acc_2 = _S21;
        float4 b1_2 = _S21;
        for(;;)
        {
            if(i_5 < 16U)
            {
            }
            else
            {
                break;
            }
            float w1_1 = astc_w2_0(uint(clamp(round(clamp(dot((px_5[i_5] - ep0_4) * p0W_0, dRef_0) * _S29, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f))) * 0.015625f;
            float w0_1 = 1.0f - w1_1;
            float a00_2 = err_5 + w0_1 * w0_1;
            float a01_3 = a01_2 + w0_1 * w1_1;
            float a11_3 = a11_2 + w1_1 * w1_1;
            float4 b0_1 = acc_2 + px_5[i_5] * w0_1;
            float4 b1_3 = b1_2 + px_5[i_5] * w1_1;
            i_5 = i_5 + 1U;
            err_5 = a00_2;
            a01_2 = a01_3;
            a11_2 = a11_3;
            acc_2 = b0_1;
            b1_2 = b1_3;
        }
        float det_1 = err_5 * a11_2 - a01_2 * a01_2;
        if(det_1 > 9.9999997473787516e-05f)
        {
            float invD_1 = 1.0f / det_1;
            float4 _S30 = clamp((b1_2 * err_5 - acc_2 * a01_2) * invD_1, _S21, _S28);
            ep0_5 = clamp((acc_2 * a11_2 - b1_2 * a01_2) * invD_1, _S21, _S28);
            ep1_5 = _S30;
        }
        else
        {
            ep0_5 = ep0_4;
            ep1_5 = ep1_4;
        }
    }
    else
    {
        ep0_5 = ep0_4;
        ep1_5 = ep1_4;
    }
    float4 ep0_6 = astc_set_ch_0(ep0_5, ccs_0, sMin_0);
    float4 ep1_6 = astc_set_ch_0(ep1_5, ccs_0, sMax_0);
    uint3 qr0_6 = astc_quant48_0(ep0_6.x);
    uint3 qr1_6 = astc_quant48_0(ep1_6.x);
    uint3 qg0_6 = astc_quant48_0(ep0_6.y);
    uint3 qg1_6 = astc_quant48_0(ep1_6.y);
    uint3 qb0_6 = astc_quant48_0(ep0_6.z);
    uint3 qb1_6 = astc_quant48_0(ep1_6.z);
    uint3 qa0_4 = astc_quant48_0(ep0_6.w);
    uint3 qa1_4 = astc_quant48_0(ep1_6.w);
    uint3 qr0_7;
    uint3 qg0_7;
    uint3 qb0_7;
    uint3 qa0_5;
    uint3 qr1_7;
    uint3 qg1_7;
    uint3 qb1_7;
    uint3 qa1_5;
    if((qr0_6.z + qg0_6.z + qb0_6.z) > (qr1_6.z + qg1_6.z + qb1_6.z))
    {
        qr0_7 = qr1_6;
        qg0_7 = qg1_6;
        qb0_7 = qb1_6;
        qa0_5 = qa1_4;
        qr1_7 = qr0_6;
        qg1_7 = qg0_6;
        qb1_7 = qb0_6;
        qa1_5 = qa0_4;
    }
    else
    {
        qr0_7 = qr0_6;
        qg0_7 = qg0_6;
        qb0_7 = qb0_6;
        qa0_5 = qa0_4;
        qr1_7 = qr1_6;
        qg1_7 = qg1_6;
        qb1_7 = qb1_6;
        qa1_5 = qa1_4;
    }
    float4 c0_3 = float4(float(qr0_7.z), float(qg0_7.z), float(qb0_7.z), float(qa0_5.z));
    float4 c1_3 = float4(float(qr1_7.z), float(qg1_7.z), float(qb1_7.z), float(qa1_5.z));
    float4 dSpan0_0 = (c1_3 - c0_3) * p0W_0;
    float dLen0_0 = dot(dSpan0_0, dSpan0_0);
    if(dLen0_0 > 9.99999997475242708e-07f)
    {
        sMin_0 = 1.0f / dLen0_0;
    }
    else
    {
        sMin_0 = 0.0f;
    }
    float s0_0 = astc_pick_ch_0(c0_3, ccs_0);
    float s1_0 = astc_pick_ch_0(c1_3, ccs_0);
    float _S31 = astc_pick_ch_0(chW_5, ccs_0);
    float sSpan_0 = s1_0 - s0_0;
    if((abs(sSpan_0)) > 9.9999997473787516e-05f)
    {
        sMax_0 = 1.0f / sSpan_0;
    }
    else
    {
        sMax_0 = 0.0f;
    }
    i_5 = 0U;
    err_5 = 0.0f;
    uint ws0_4 = 0U;
    uint ws1_4 = 0U;
    for(;;)
    {
        if(i_5 < 16U)
        {
        }
        else
        {
            break;
        }
        uint q0_0 = uint(clamp(round(clamp(dot((px_5[i_5] - c0_3) * p0W_0, dSpan0_0) * sMin_0, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f));
        float w0_2 = astc_w2_0(q0_0);
        float4 diff0_0 = (px_5[i_5] - floor((c0_3 * (64.0f - w0_2) + c1_3 * w0_2 + 32.0f) * 0.015625f)) * p0W_0;
        float sv_0 = astc_pick_ch_0(px_5[i_5], ccs_0);
        uint q1_0 = uint(clamp(round(clamp((sv_0 - s0_0) * sMax_0, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f));
        float w1_2 = astc_w2_0(q1_0);
        float ds_0 = (sv_0 - floor((s0_0 * (64.0f - w1_2) + s1_0 * w1_2 + 32.0f) * 0.015625f)) * _S31;
        float err_6 = err_5 + (dot(diff0_0, diff0_0) + ds_0 * ds_0);
        uint pair4_0 = q0_0 | (q1_0 << 2U);
        if(i_5 < 8U)
        {
            ws0_4 = ws0_4 | (pair4_0 << (i_5 * 4U));
        }
        else
        {
            ws1_4 = ws1_4 | (pair4_0 << ((i_5 - 8U) * 4U));
        }
        i_5 = i_5 + 1U;
        err_5 = err_6;
    }
    uint4 blk_5 = uint4(99394U, (ccs_0 & 3U) << 30U, 0U, 0U);
    astc_pack_bise8_0(blk_5, 4U, qr0_7.x, qr0_7.y, qr1_7.x, qr1_7.y, qg0_7.x, qg0_7.y, qg1_7.x, qg1_7.y, qb0_7.x, qb0_7.y, qb1_7.x, qb1_7.y, qa0_5.x, qa0_5.y, qa1_5.x, qa1_5.y);
    blk_5[3L] = (blk_5[3L]) | (reversebits(ws0_4));
    blk_5[2L] = (blk_5[2L]) | (reversebits(ws1_4));
    AstcCand_0 outC_3;
    outC_3.bits_0 = blk_5;
    outC_3.err_0 = err_5;
    return outC_3;
}

uint4 astc_encode_block_0(inout float4  px_6[16L], float4 chW_6, bool tryDualA_0, bool tryDualB_0)
{
    AstcCand_0 best_0 = astc_encode_void_extent_0(px_6, chW_6);
    if((best_0.err_0) <= 9.9999997473787516e-05f)
    {
        return best_0.bits_0;
    }
    float minA_0 = 255.0f;
    float maxA_0 = 0.0f;
    uint i_6 = 0U;
    for(;;)
    {
        if(i_6 < 16U)
        {
        }
        else
        {
            break;
        }
        float _S32 = min(minA_0, px_6[i_6].w);
        float _S33 = max(maxA_0, px_6[i_6].w);
        uint _S34 = i_6 + 1U;
        minA_0 = _S32;
        maxA_0 = _S33;
        i_6 = _S34;
    }
    float4 ep0_7;
    float4 ep1_7;
    astc_pca_endpoints4_0(px_6, chW_6, ep0_7, ep1_7);
    float4 resSq_2 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    bool _S35;
    if(minA_0 >= 254.5f)
    {
        _S35 = maxA_0 >= 254.5f;
    }
    else
    {
        _S35 = false;
    }
    AstcCand_0 best_1;
    if(_S35)
    {
        AstcCand_0 c1_4 = astc_encode_rgb_4b_192_0(px_6, ep0_7, ep1_7, chW_6, resSq_2);
        if((c1_4.err_0) < (best_0.err_0))
        {
            best_1 = c1_4;
        }
        else
        {
            best_1 = best_0;
        }
    }
    else
    {
        AstcCand_0 c2_0 = astc_encode_rgba_3b_192_0(px_6, ep0_7, ep1_7, chW_6, resSq_2);
        if((c2_0.err_0) < (best_0.err_0))
        {
            best_1 = c2_0;
        }
        else
        {
            best_1 = best_0;
        }
        AstcCand_0 c3_0 = astc_encode_rgba_4b_48_0(px_6, ep0_7, ep1_7, chW_6);
        if((c3_0.err_0) < (best_1.err_0))
        {
            best_1 = c3_0;
        }
    }
    if(tryDualA_0)
    {
        _S35 = true;
    }
    else
    {
        _S35 = tryDualB_0;
    }
    if(_S35)
    {
        uint ccs_1;
        if(tryDualB_0)
        {
            float bestR_0 = resSq_2.w;
            float bestR_1;
            if((resSq_2.x) > bestR_0)
            {
                bestR_1 = resSq_2.x;
                ccs_1 = 0U;
            }
            else
            {
                bestR_1 = bestR_0;
                ccs_1 = 3U;
            }
            if((resSq_2.y) > bestR_1)
            {
                bestR_1 = resSq_2.y;
                ccs_1 = 1U;
            }
            if((resSq_2.z) > bestR_1)
            {
                ccs_1 = 2U;
            }
        }
        else
        {
            ccs_1 = 3U;
        }
        AstcCand_0 d_7 = astc_encode_dual_2b_48_0(px_6, ccs_1, chW_6);
        if((d_7.err_0) < (best_1.err_0))
        {
            best_1 = d_7;
        }
    }
    return best_1.bits_0;
}

void astc_sign_align_aniso_block_0(inout float4  px_7[16L])
{
    float2 refV_0 = float2(px_7[int(0)].x * 0.0078431377187371254f - 1.0f, px_7[int(0)].y * 0.0078431377187371254f - 1.0f);
    float2 refV_1;
    if((dot(refV_0, refV_0)) < 9.9999997473787516e-05f)
    {
        refV_1 = float2(1.0f, 0.0f);
    }
    else
    {
        refV_1 = refV_0;
    }
    uint i_7 = 1U;
    for(;;)
    {
        if(i_7 < 16U)
        {
        }
        else
        {
            break;
        }
        uint _S36 = i_7;
        if((dot(float2(px_7[_S36].x * 0.0078431377187371254f - 1.0f, px_7[_S36].y * 0.0078431377187371254f - 1.0f), refV_1)) < 0.0f)
        {
            px_7[_S36][int(0)] = 255.0f - px_7[_S36].x;
            px_7[_S36][1L] = 255.0f - px_7[_S36].y;
        }
        i_7 = i_7 + 1U;
    }
    return;
}

[numthreads(8, 8, 1)]
void cs_encode_astc_pair(uint3 gid_0 : SV_DispatchThreadID)
{
    uint srcW_0 = u_astc_0.dims_0.x;
    uint srcH_0 = u_astc_0.dims_0.y;
    uint _S37 = max((srcH_0 + 3U) >> 2U, 1U);
    bool tex0DualA_0;
    if((gid_0.x) >= (max((srcW_0 + 3U) >> 2U, 1U)))
    {
        tex0DualA_0 = true;
    }
    else
    {
        tex0DualA_0 = (gid_0.y) >= _S37;
    }
    if(tex0DualA_0)
    {
        return;
    }
    uint flags_0 = u_astc_0.dims_0.w;
    bool skipTex0_0 = (flags_0 & 4U) != 0U;
    bool skipTex1_0 = (flags_0 & 8U) != 0U;
    if(skipTex0_0)
    {
        tex0DualA_0 = skipTex1_0;
    }
    else
    {
        tex0DualA_0 = false;
    }
    if(tex0DualA_0)
    {
        return;
    }
    int2 _S38 = int2(int(srcW_0) - 1L, int(srcH_0) - 1L);
    int2 _S39 = int2(gid_0.xy * 4U);
    uint outIdx_0 = gid_0.y * u_astc_0.dims_0.z + gid_0.x;
    bool uniW_0 = (flags_0 & 16U) != 0U;
    bool detailHybrid_0 = (flags_0 & 512U) != 0U;
    bool detailCompact_0 = (flags_0 & 1024U) != 0U;
    bool _S40 = (flags_0 & 2048U) != 0U;
    float4  px_8[16L];
    uint dy_0;
    uint dx_0;
    float4 wS_0;
    if(!skipTex0_0)
    {
        if(detailHybrid_0)
        {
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
                    float4 n_0 = clamp(src1_0.Load(int3(min(_S39 + int2(int(dx_0), int(dy_0)), _S38), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f));
                    px_8[dy_0 * 4U + dx_0] = round(float4(n_0.x, n_0.y, 1.0f, 1.0f) * 255.0f);
                    dx_0 = dx_0 + 1U;
                }
                dy_0 = dy_0 + 1U;
            }
            if(uniW_0)
            {
                wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                wS_0 = float4(2.4000000953674316f, 2.4000000953674316f, 0.5f, 0.5f);
            }
            uint4 _S41 = astc_encode_block_0(px_8, wS_0, true, true);
            astcOut0_0[outIdx_0] = _S41;
        }
        else
        {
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
                    px_8[dy_0 * 4U + dx_0] = round(clamp(src0_0.Load(int3(min(_S39 + int2(int(dx_0), int(dy_0)), _S38), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);
                    dx_0 = dx_0 + 1U;
                }
                dy_0 = dy_0 + 1U;
            }
            if((flags_0 & 128U) != 0U)
            {
                astc_sign_align_aniso_block_0(px_8);
            }
            bool _S42 = (flags_0 & 32U) != 0U;
            if(_S42)
            {
                tex0DualA_0 = true;
            }
            else
            {
                tex0DualA_0 = (flags_0 & 4096U) != 0U;
            }
            if(tex0DualA_0)
            {
                tex0DualA_0 = true;
            }
            else
            {
                tex0DualA_0 = !uniW_0;
            }
            if(uniW_0)
            {
                wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                if(_S42)
                {
                    wS_0 = float4(1.0f, 1.25f, 0.85000002384185791f, 2.2000000476837158f);
                }
                else
                {
                    wS_0 = float4(1.0f, 1.25f, 0.85000002384185791f, 1.1499999761581421f);
                }
            }
            uint4 _S43 = astc_encode_block_0(px_8, wS_0, tex0DualA_0, false);
            astcOut0_0[outIdx_0] = _S43;
        }
    }
    if(!skipTex1_0)
    {
        if(detailHybrid_0)
        {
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
                    int3 _S44 = int3(min(_S39 + int2(int(dx_0), int(dy_0)), _S38), int(0));
                    float4 _S45 = float4(0.0f, 0.0f, 0.0f, 0.0f);
                    float4 _S46 = float4(1.0f, 1.0f, 1.0f, 1.0f);
                    float4 a_3 = clamp(src0_0.Load(_S44), _S45, _S46);
                    float4 n_1 = clamp(src1_0.Load(_S44), _S45, _S46);
                    px_8[dy_0 * 4U + dx_0] = round(float4(a_3.w, n_1.z, n_1.w, dot(a_3.xyz, float3(0.29899999499320984f, 0.58700001239776611f, 0.11400000005960464f))) * 255.0f);
                    dx_0 = dx_0 + 1U;
                }
                dy_0 = dy_0 + 1U;
            }
            if(uniW_0)
            {
                wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                wS_0 = float4(2.2000000476837158f, 1.1499999761581421f, 1.1499999761581421f, 0.89999997615814209f);
            }
            uint4 _S47 = astc_encode_block_0(px_8, wS_0, true, true);
            astcOut1_0[outIdx_0] = _S47;
        }
        else
        {
            if(detailCompact_0)
            {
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
                        int3 _S48 = int3(min(_S39 + int2(int(dx_0), int(dy_0)), _S38), int(0));
                        float4 _S49 = float4(0.0f, 0.0f, 0.0f, 0.0f);
                        float4 _S50 = float4(1.0f, 1.0f, 1.0f, 1.0f);
                        float4 a_4 = clamp(src0_0.Load(_S48), _S49, _S50);
                        float4 n_2 = clamp(src1_0.Load(_S48), _S49, _S50);
                        float alphaCh_0;
                        if(_S40)
                        {
                            alphaCh_0 = n_2.z;
                        }
                        else
                        {
                            alphaCh_0 = n_2.w;
                        }
                        px_8[dy_0 * 4U + dx_0] = round(float4(n_2.x, n_2.y, a_4.w, alphaCh_0) * 255.0f);
                        dx_0 = dx_0 + 1U;
                    }
                    dy_0 = dy_0 + 1U;
                }
                if(uniW_0)
                {
                    wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);
                }
                else
                {
                    wS_0 = float4(2.4000000953674316f, 2.4000000953674316f, 1.3999999761581421f, 0.89999997615814209f);
                }
                uint4 _S51 = astc_encode_block_0(px_8, wS_0, true, true);
                astcOut1_0[outIdx_0] = _S51;
            }
            else
            {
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
                        px_8[dy_0 * 4U + dx_0] = round(clamp(src1_0.Load(int3(min(_S39 + int2(int(dx_0), int(dy_0)), _S38), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);
                        dx_0 = dx_0 + 1U;
                    }
                    dy_0 = dy_0 + 1U;
                }
                if((flags_0 & 64U) != 0U)
                {
                    astc_sign_align_aniso_block_0(px_8);
                }
                bool dual1_0 = (flags_0 & 1U) != 0U;
                if(uniW_0)
                {
                    wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);
                }
                else
                {
                    wS_0 = float4(1.4500000476837158f, 1.4500000476837158f, 1.0f, 0.85000002384185791f);
                }
                uint4 _S52 = astc_encode_block_0(px_8, wS_0, dual1_0, dual1_0);
                astcOut1_0[outIdx_0] = _S52;
            }
        }
    }
    return;
}

