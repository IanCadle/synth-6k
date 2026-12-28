#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 14 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_astc.slang"
struct AstcCfg_0
{
    uint4 dims_0;
};


cbuffer u_astc_0 : register(b0)
{
    AstcCfg_0 u_astc_0;
}

#line 22
Texture2D<float4 > src1_0 : register(t1);


RWStructuredBuffer<uint4 > astcOut0_0 : register(u2);


#line 21
Texture2D<float4 > src0_0 : register(t0);




RWStructuredBuffer<uint4 > astcOut1_0 : register(u3);


#line 35
static const float  ASTC_W2_0[4L] = { 0.0f, 21.0f, 43.0f, 64.0f };

#line 32
static const float  ASTC_W3_0[8L] = { 0.0f, 9.0f, 18.0f, 27.0f, 37.0f, 46.0f, 55.0f, 64.0f };

#line 28
static const float  ASTC_W4_0[16L] = { 0.0f, 4.0f, 8.0f, 12.0f, 17.0f, 21.0f, 25.0f, 29.0f, 35.0f, 39.0f, 43.0f, 47.0f, 52.0f, 56.0f, 60.0f, 64.0f };

#line 39
struct AstcCand_0
{
    uint4 bits_0;
    float err_0;
};


#line 268
AstcCand_0 astc_encode_void_extent_0(float4  px_0[16L], float4 chW_0)
{

#line 269
    float4 _S1 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 269
    uint i_0 = 0U;

#line 269
    float4 avg_0 = _S1;
    for(;;)
    {

#line 270
        if(i_0 < 16U)
        {
        }
        else
        {

#line 270
            break;
        }

#line 270
        float4 avg_1 = avg_0 + px_0[i_0];

#line 270
        i_0 = i_0 + 1U;

#line 270
        avg_0 = avg_1;

#line 270
    }
    float4 avg_2 = avg_0 * 0.0625f;
    uint r_0 = uint(clamp(round(avg_2.x), 0.0f, 255.0f));
    uint g_0 = uint(clamp(round(avg_2.y), 0.0f, 255.0f));
    uint b_0 = uint(clamp(round(avg_2.z), 0.0f, 255.0f));
    uint a_0 = uint(clamp(round(avg_2.w), 0.0f, 255.0f));
    float4 _S2 = float4(float(r_0), float(g_0), float(b_0), float(a_0));

#line 276
    i_0 = 0U;

#line 276
    float err_1 = 0.0f;

    for(;;)
    {

#line 278
        if(i_0 < 16U)
        {
        }
        else
        {

#line 278
            break;
        }

#line 279
        float4 d_0 = (px_0[i_0] - _S2) * chW_0;
        float err_2 = err_1 + dot(d_0, d_0);

#line 278
        i_0 = i_0 + 1U;

#line 278
        err_1 = err_2;

#line 278
    }



    AstcCand_0 c_0;
    c_0.bits_0 = uint4(4294966780U, 4294967295U, (r_0 * 257U) | ((g_0 * 257U) << 16U), (b_0 * 257U) | ((a_0 * 257U) << 16U));
    c_0.err_0 = err_1;
    return c_0;
}


#line 207
void astc_pca_endpoints4_0(float4  px_1[16L], float4 chW_1, out float4 ep0_0, out float4 ep1_0)
{

#line 207
    float4 acc_0;
    float4 _S3 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float4 _S4 = float4(255.0f, 255.0f, 255.0f, 255.0f);

#line 209
    float4 cMin_0 = _S4;

#line 209
    float4 cMax_0 = _S3;

#line 209
    uint i_1 = 0U;

#line 209
    float4 mu_0 = _S3;

    for(;;)
    {

#line 211
        if(i_1 < 16U)
        {
        }
        else
        {

#line 211
            break;
        }

#line 212
        float4 mu_1 = mu_0 + px_1[i_1];
        float4 _S5 = min(cMin_0, px_1[i_1]);
        float4 _S6 = max(cMax_0, px_1[i_1]);

#line 211
        uint _S7 = i_1 + 1U;

#line 211
        cMin_0 = _S5;

#line 211
        cMax_0 = _S6;

#line 211
        i_1 = _S7;

#line 211
        mu_0 = mu_1;

#line 211
    }

#line 216
    float4 mu_2 = mu_0 * 0.0625f;

    float4 dir_0 = (cMax_0 - cMin_0) * chW_1;

#line 218
    float4 dir_1;
    if((dot(dir_0, dir_0)) < 9.99999997475242708e-07f)
    {

#line 219
        dir_1 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 219
    }
    else
    {

#line 219
        dir_1 = dir_0;

#line 219
    }

#line 219
    dir_1 = normalize(dir_1);

#line 219
    uint it_0 = 0U;

    for(;;)
    {

#line 221
        if(it_0 < 3U)
        {
        }
        else
        {

#line 221
            break;
        }

#line 221
        i_1 = 0U;

#line 221
        acc_0 = _S3;

        for(;;)
        {

#line 223
            if(i_1 < 16U)
            {
            }
            else
            {

#line 223
                break;
            }

#line 224
            float4 d_1 = (px_1[i_1] - mu_2) * chW_1;
            float4 acc_1 = acc_0 + d_1 * dot(d_1, dir_1);

#line 223
            i_1 = i_1 + 1U;

#line 223
            acc_0 = acc_1;

#line 223
        }



        float l2_0 = dot(acc_0, acc_0);
        if(l2_0 > 9.99999997475242708e-07f)
        {

#line 228
            dir_1 = acc_0 * rsqrt(l2_0);

#line 228
        }

#line 221
        it_0 = it_0 + 1U;

#line 221
    }

#line 221
    float tMin_0 = 1.0e+09f;

#line 221
    float tMax_0 = -1.0e+09f;

#line 221
    i_1 = 0U;

#line 233
    for(;;)
    {

#line 233
        if(i_1 < 16U)
        {
        }
        else
        {

#line 233
            break;
        }

#line 234
        float t_0 = dot((px_1[i_1] - mu_2) * chW_1, dir_1);
        float _S8 = min(tMin_0, t_0);
        float _S9 = max(tMax_0, t_0);

#line 233
        uint _S10 = i_1 + 1U;

#line 233
        tMin_0 = _S8;

#line 233
        tMax_0 = _S9;

#line 233
        i_1 = _S10;

#line 233
    }

#line 238
    float4 invW_0 = float4(1.0f, 1.0f, 1.0f, 1.0f) / max(chW_1, float4(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    ep0_0 = clamp(mu_2 + dir_1 * tMin_0 * invW_0, _S3, _S4);
    float4 _S11 = clamp(mu_2 + dir_1 * tMax_0 * invW_0, _S3, _S4);

#line 240
    ep1_0 = _S11;


    float4 dSpan_0 = (_S11 - ep0_0) * chW_1;
    float dLen2_0 = dot(dSpan_0, dSpan_0);
    if(dLen2_0 > 9.9999997473787516e-05f)
    {


        float _S12 = 1.0f / dLen2_0;

#line 249
        i_1 = 0U;

#line 249
        float a00_0 = 0.0f;

#line 249
        float a01_0 = 0.0f;

#line 249
        float a11_0 = 0.0f;

#line 249
        acc_0 = _S3;

#line 249
        float4 b1_0 = _S3;
        for(;;)
        {

#line 250
            if(i_1 < 16U)
            {
            }
            else
            {

#line 250
                break;
            }

            float w1_0 = ASTC_W4_0[uint(clamp(round(clamp(dot((px_1[i_1] - ep0_0) * chW_1, dSpan_0) * _S12, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f))] * 0.015625f;
            float w0_0 = 1.0f - w1_0;
            float a00_1 = a00_0 + w0_0 * w0_0;

#line 255
            float a01_1 = a01_0 + w0_0 * w1_0;

#line 255
            float a11_1 = a11_0 + w1_0 * w1_0;
            float4 b0_0 = acc_0 + px_1[i_1] * w0_0;

#line 256
            float4 b1_1 = b1_0 + px_1[i_1] * w1_0;

#line 250
            i_1 = i_1 + 1U;

#line 250
            a00_0 = a00_1;

#line 250
            a01_0 = a01_1;

#line 250
            a11_0 = a11_1;

#line 250
            acc_0 = b0_0;

#line 250
            b1_0 = b1_1;

#line 250
        }

#line 258
        float det_0 = a00_0 * a11_0 - a01_0 * a01_0;
        if(det_0 > 9.9999997473787516e-05f)
        {

#line 260
            float invD_0 = 1.0f / det_0;
            ep0_0 = clamp((acc_0 * a11_0 - b1_0 * a01_0) * invD_0, _S3, _S4);
            ep1_0 = clamp((b1_0 * a00_0 - acc_0 * a01_0) * invD_0, _S3, _S4);

#line 259
        }

#line 245
    }

#line 265
    return;
}


#line 83
uint astc_unq192_0(uint trit_0, uint m6_0)
{

#line 83
    uint A_0;

    if((m6_0 & 1U) != 0U)
    {

#line 85
        A_0 = 511U;

#line 85
    }
    else
    {

#line 85
        A_0 = 0U;

#line 85
    }

#line 90
    return (A_0 & 128U) | (((trit_0 * 5U + ((((m6_0 >> 1U) & 31U) << 4U) | ((m6_0 >> 5U) & 1U))) ^ A_0) >> 2U);
}


#line 104
uint3 astc_quant192_0(float xf_0)
{

#line 105
    uint x_0 = uint(clamp(round(xf_0), 0.0f, 255.0f));

#line 105
    uint a_1;
    if(x_0 >= 128U)
    {

#line 106
        a_1 = 1U;

#line 106
    }
    else
    {

#line 106
        a_1 = 0U;

#line 106
    }

#line 106
    uint xFold_0;
    if(a_1 != 0U)
    {

#line 107
        xFold_0 = 255U - x_0;

#line 107
    }
    else
    {

#line 107
        xFold_0 = x_0;

#line 107
    }
    int _S13 = clamp(int(round(float(xFold_0) * 0.75396823883056641f)), int(0), 95L);

#line 108
    uint bestErr_0 = 9999U;

#line 108
    uint bestT_0 = 0U;

#line 108
    uint bestM_0 = 0U;

#line 108
    uint bestU_0 = 0U;

#line 108
    int d_2 = -1L;

#line 114
    for(;;)
    {

#line 114
        if(d_2 <= 1L)
        {
        }
        else
        {

#line 114
            break;
        }
        uint _S14 = uint(clamp(_S13 + d_2, int(0), 95L));

#line 116
        uint u_0 = _S14 / 3U;
        uint tr_0 = _S14 - u_0 * 3U;
        uint m_0 = (u_0 << 1U) | a_1;
        uint uq_0 = astc_unq192_0(tr_0, m_0);

#line 119
        uint e_0;
        if(uq_0 > x_0)
        {

#line 120
            e_0 = uq_0 - x_0;

#line 120
        }
        else
        {

#line 120
            e_0 = x_0 - uq_0;

#line 120
        }
        if(e_0 < bestErr_0)
        {

#line 121
            bestErr_0 = e_0;

#line 121
            bestT_0 = tr_0;

#line 121
            bestM_0 = m_0;

#line 121
            bestU_0 = uq_0;

#line 121
        }

#line 114
        d_2 = d_2 + 1L;

#line 114
    }

#line 128
    return uint3(bestT_0, bestM_0, bestU_0);
}


#line 64
uint astc_encode_trit5_0(uint t0_0, uint t1_0, uint t2_0, uint t3_0, uint t4_0)
{
    bool _S15 = t2_0 == 2U;

#line 66
    bool _S16;

#line 66
    if(_S15)
    {

#line 66
        _S16 = t1_0 == 2U;

#line 66
    }
    else
    {

#line 66
        _S16 = false;

#line 66
    }

#line 66
    uint C_0;

#line 66
    if(_S16)
    {

#line 66
        C_0 = (t0_0 & 3U) | 12U;

#line 66
    }
    else
    {

#line 68
        if(_S15)
        {

#line 68
            C_0 = (((t1_0 & 1U) << 4U) | ((t0_0 & 3U) << 2U)) | 3U;

#line 68
        }
        else
        {

#line 68
            C_0 = (((t2_0 & 1U) << 4U) | ((t1_0 & 3U) << 2U)) | (t0_0 & 3U);

#line 68
        }

#line 66
    }

#line 74
    bool _S17 = t4_0 == 2U;

#line 74
    if(_S17)
    {

#line 74
        _S16 = t3_0 == 2U;

#line 74
    }
    else
    {

#line 74
        _S16 = false;

#line 74
    }

#line 74
    if(_S16)
    {

#line 75
        return (((C_0 & 28U) << 3U) | 28U) | (C_0 & 3U);
    }
    else
    {

#line 76
        if(_S17)
        {

#line 77
            return (((t3_0 & 1U) << 7U) | 96U) | C_0;
        }

#line 74
    }

#line 79
    return (((t4_0 & 1U) << 7U) | ((t3_0 & 3U) << 5U)) | C_0;
}


#line 44
void astc_or_word_0(inout uint4 w_0, uint idx_0, uint val_0)
{

#line 45
    if(idx_0 == 0U)
    {

#line 45
        w_0[int(0)] = (w_0[int(0)]) | val_0;

#line 45
    }
    else
    {

#line 46
        if(idx_0 == 1U)
        {

#line 46
            w_0[1L] = (w_0[1L]) | val_0;

#line 46
        }
        else
        {

#line 47
            if(idx_0 == 2U)
            {

#line 47
                w_0[2L] = (w_0[2L]) | val_0;

#line 47
            }
            else
            {

#line 48
                w_0[3L] = (w_0[3L]) | val_0;

#line 47
            }

#line 46
        }

#line 45
    }



    return;
}


#line 51
void astc_put_bits_0(inout uint4 w_1, inout uint pos_0, uint val_1, uint nbits_0)
{

#line 52
    uint wi_0 = pos_0 >> 5U;
    uint bo_0 = pos_0 & 31U;

    uint v_0 = val_1 & ((1U << nbits_0) - 1U);
    astc_or_word_0(w_1, wi_0, v_0 << bo_0);
    if((bo_0 + nbits_0) > 32U)
    {

#line 58
        astc_or_word_0(w_1, wi_0 + 1U, v_0 >> (32U - bo_0));

#line 57
    }


    pos_0 = pos_0 + nbits_0;
    return;
}


#line 160
void astc_pack_bise6_192_0(inout uint4 blk_0, uint t0_1, uint m0_0, uint t1_1, uint m1_0, uint t2_1, uint m2_0, uint t3_1, uint m3_0, uint t4_1, uint m4_0, uint t5_0, uint m5_0)
{

#line 161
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


#line 289
AstcCand_0 astc_encode_rgb_4b_192_0(float4  px_2[16L], float4 ep0_1, float4 ep1_1, float4 chW_2)
{

#line 290
    uint3 qr0_0 = astc_quant192_0(ep0_1.x);

#line 290
    uint3 qr1_0 = astc_quant192_0(ep1_1.x);
    uint3 qg0_0 = astc_quant192_0(ep0_1.y);

#line 291
    uint3 qg1_0 = astc_quant192_0(ep1_1.y);
    uint3 qb0_0 = astc_quant192_0(ep0_1.z);

#line 292
    uint3 qb1_0 = astc_quant192_0(ep1_1.z);

#line 292
    uint3 qr0_1;

#line 292
    uint3 qg0_1;

#line 292
    uint3 qb0_1;

#line 292
    uint3 qr1_1;

#line 292
    uint3 qg1_1;

#line 292
    uint3 qb1_1;


    if((qr0_0.z + qg0_0.z + qb0_0.z) > (qr1_0.z + qg1_0.z + qb1_0.z))
    {

#line 295
        qr0_1 = qr1_0;

#line 295
        qg0_1 = qg1_0;

#line 295
        qb0_1 = qb1_0;

#line 295
        qr1_1 = qr0_0;

#line 295
        qg1_1 = qg0_0;

#line 295
        qb1_1 = qb0_0;

#line 295
    }
    else
    {

#line 295
        qr0_1 = qr0_0;

#line 295
        qg0_1 = qg0_0;

#line 295
        qb0_1 = qb0_0;

#line 295
        qr1_1 = qr1_0;

#line 295
        qg1_1 = qg1_0;

#line 295
        qb1_1 = qb1_0;

#line 295
    }

#line 301
    float3 c0_0 = float3(float(qr0_1.z), float(qg0_1.z), float(qb0_1.z));
    float3 c1_0 = float3(float(qr1_1.z), float(qg1_1.z), float(qb1_1.z));
    float3 _S18 = chW_2.xyz;

#line 303
    float3 dSpan_1 = (c1_0 - c0_0) * _S18;
    float dLen2_1 = dot(dSpan_1, dSpan_1);

#line 304
    float _S19;
    if(dLen2_1 > 9.99999997475242708e-07f)
    {

#line 305
        _S19 = 1.0f / dLen2_1;

#line 305
    }
    else
    {

#line 305
        _S19 = 0.0f;

#line 305
    }

#line 305
    uint i_2 = 0U;

#line 305
    float err_3 = 0.0f;

#line 305
    uint ws0_0 = 0U;

#line 305
    uint ws1_0 = 0U;



    for(;;)
    {

#line 309
        if(i_2 < 16U)
        {
        }
        else
        {

#line 309
            break;
        }
        uint q_0 = uint(clamp(round(clamp(dot((px_2[i_2].xyz - c0_0) * _S18, dSpan_1) * _S19, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f));


        float4 diff_0 = (px_2[i_2] - float4(floor((c0_0 * (64.0f - ASTC_W4_0[q_0]) + c1_0 * ASTC_W4_0[q_0] + 32.0f) * 0.015625f), 255.0f)) * chW_2;
        float err_4 = err_3 + dot(diff_0, diff_0);
        if(i_2 < 8U)
        {

#line 316
            ws0_0 = ws0_0 | (q_0 << (i_2 * 4U));

#line 316
        }
        else
        {

#line 316
            ws1_0 = ws1_0 | (q_0 << ((i_2 - 8U) * 4U));

#line 316
        }

#line 309
        i_2 = i_2 + 1U;

#line 309
        err_3 = err_4;

#line 309
    }

#line 321
    uint4 blk_1 = uint4(66120U, 0U, 0U, 0U);
    astc_pack_bise6_192_0(blk_1, qr0_1.x, qr0_1.y, qr1_1.x, qr1_1.y, qg0_1.x, qg0_1.y, qg1_1.x, qg1_1.y, qb0_1.x, qb0_1.y, qb1_1.x, qb1_1.y);
    blk_1[3L] = (blk_1[3L]) | (reversebits(ws0_0));
    blk_1[2L] = (blk_1[2L]) | (reversebits(ws1_0));

    AstcCand_0 outC_0;
    outC_0.bits_0 = blk_1;
    outC_0.err_0 = err_3;
    return outC_0;
}


#line 179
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


#line 334
AstcCand_0 astc_encode_rgba_3b_192_0(float4  px_3[16L], float4 ep0_2, float4 ep1_2, float4 chW_3, out float4 resSq_0)
{

#line 335
    uint3 qr0_2 = astc_quant192_0(ep0_2.x);

#line 335
    uint3 qr1_2 = astc_quant192_0(ep1_2.x);
    uint3 qg0_2 = astc_quant192_0(ep0_2.y);

#line 336
    uint3 qg1_2 = astc_quant192_0(ep1_2.y);
    uint3 qb0_2 = astc_quant192_0(ep0_2.z);

#line 337
    uint3 qb1_2 = astc_quant192_0(ep1_2.z);
    uint3 qa0_0 = astc_quant192_0(ep0_2.w);

#line 338
    uint3 qa1_0 = astc_quant192_0(ep1_2.w);

#line 338
    uint3 qr0_3;

#line 338
    uint3 qg0_3;

#line 338
    uint3 qb0_3;

#line 338
    uint3 qa0_1;

#line 338
    uint3 qr1_3;

#line 338
    uint3 qg1_3;

#line 338
    uint3 qb1_3;

#line 338
    uint3 qa1_1;

    if((qr0_2.z + qg0_2.z + qb0_2.z) > (qr1_2.z + qg1_2.z + qb1_2.z))
    {

#line 340
        qr0_3 = qr1_2;

#line 340
        qg0_3 = qg1_2;

#line 340
        qb0_3 = qb1_2;

#line 340
        qa0_1 = qa1_0;

#line 340
        qr1_3 = qr0_2;

#line 340
        qg1_3 = qg0_2;

#line 340
        qb1_3 = qb0_2;

#line 340
        qa1_1 = qa0_0;

#line 340
    }
    else
    {

#line 340
        qr0_3 = qr0_2;

#line 340
        qg0_3 = qg0_2;

#line 340
        qb0_3 = qb0_2;

#line 340
        qa0_1 = qa0_0;

#line 340
        qr1_3 = qr1_2;

#line 340
        qg1_3 = qg1_2;

#line 340
        qb1_3 = qb1_2;

#line 340
        qa1_1 = qa1_0;

#line 340
    }

#line 347
    float4 c0_1 = float4(float(qr0_3.z), float(qg0_3.z), float(qb0_3.z), float(qa0_1.z));
    float4 c1_1 = float4(float(qr1_3.z), float(qg1_3.z), float(qb1_3.z), float(qa1_1.z));
    float4 dSpan_2 = (c1_1 - c0_1) * chW_3;
    float dLen2_2 = dot(dSpan_2, dSpan_2);

#line 350
    float _S20;
    if(dLen2_2 > 9.99999997475242708e-07f)
    {

#line 351
        _S20 = 1.0f / dLen2_2;

#line 351
    }
    else
    {

#line 351
        _S20 = 0.0f;

#line 351
    }


    resSq_0 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 354
    uint i_3 = 0U;

#line 354
    uint ws0_1 = 0U;

#line 354
    uint ws1_1 = 0U;
    for(;;)
    {

#line 355
        if(i_3 < 16U)
        {
        }
        else
        {

#line 355
            break;
        }
        uint q_1 = uint(clamp(round(clamp(dot((px_3[i_3] - c0_1) * chW_3, dSpan_2) * _S20, 0.0f, 1.0f) * 7.0f), 0.0f, 7.0f));


        float4 diff_1 = (px_3[i_3] - floor((c0_1 * (64.0f - ASTC_W3_0[q_1]) + c1_1 * ASTC_W3_0[q_1] + 32.0f) * 0.015625f)) * chW_3;
        resSq_0 = resSq_0 + diff_1 * diff_1;
        uint bitPos_0 = i_3 * 3U;
        if(bitPos_0 < 32U)
        {

#line 364
            uint ws0_2 = ws0_1 | (q_1 << bitPos_0);

#line 364
            uint ws1_2;
            if((bitPos_0 + 3U) > 32U)
            {

#line 365
                ws1_2 = ws1_1 | (q_1 >> (32U - bitPos_0));

#line 365
            }
            else
            {

#line 365
                ws1_2 = ws1_1;

#line 365
            }

#line 365
            ws0_1 = ws0_2;

#line 365
            ws1_1 = ws1_2;

#line 363
        }
        else
        {

#line 363
            ws1_1 = ws1_1 | (q_1 << (bitPos_0 - 32U));

#line 363
        }

#line 355
        i_3 = i_3 + 1U;

#line 355
    }

#line 372
    uint4 blk_3 = uint4(98396U, 0U, 0U, 0U);
    astc_pack_bise8_0(blk_3, 6U, qr0_3.x, qr0_3.y, qr1_3.x, qr1_3.y, qg0_3.x, qg0_3.y, qg1_3.x, qg1_3.y, qb0_3.x, qb0_3.y, qb1_3.x, qb1_3.y, qa0_1.x, qa0_1.y, qa1_1.x, qa1_1.y);


    blk_3[3L] = (blk_3[3L]) | (reversebits(ws0_1));
    blk_3[2L] = (blk_3[2L]) | (reversebits(ws1_1));

    AstcCand_0 outC_1;
    outC_1.bits_0 = blk_3;
    outC_1.err_0 = resSq_0.x + resSq_0.y + resSq_0.z + resSq_0.w;
    return outC_1;
}


#line 94
uint astc_unq48_0(uint trit_1, uint m4_2)
{

#line 94
    uint A_1;

    if((m4_2 & 1U) != 0U)
    {

#line 96
        A_1 = 511U;

#line 96
    }
    else
    {

#line 96
        A_1 = 0U;

#line 96
    }
    uint dcb_0 = (m4_2 >> 1U) & 7U;


    return (A_1 & 128U) | (((trit_1 * 22U + ((dcb_0 << 6U) | dcb_0)) ^ A_1) >> 2U);
}


#line 132
uint3 astc_quant48_0(float xf_1)
{

#line 133
    uint x_1 = uint(clamp(round(xf_1), 0.0f, 255.0f));

#line 133
    uint a_2;
    if(x_1 >= 128U)
    {

#line 134
        a_2 = 1U;

#line 134
    }
    else
    {

#line 134
        a_2 = 0U;

#line 134
    }

#line 134
    uint xFold_1;
    if(a_2 != 0U)
    {

#line 135
        xFold_1 = 255U - x_1;

#line 135
    }
    else
    {

#line 135
        xFold_1 = x_1;

#line 135
    }
    int _S21 = clamp(int(round(float(xFold_1) * 0.18548387289047241f)), int(0), 23L);

#line 136
    uint bestErr_1 = 9999U;

#line 136
    uint bestT_1 = 0U;

#line 136
    uint bestM_1 = 0U;

#line 136
    uint bestU_1 = 0U;

#line 136
    int d_3 = -1L;

#line 142
    for(;;)
    {

#line 142
        if(d_3 <= 1L)
        {
        }
        else
        {

#line 142
            break;
        }
        uint _S22 = uint(clamp(_S21 + d_3, int(0), 23L));

#line 144
        uint u_1 = _S22 / 3U;
        uint tr_1 = _S22 - u_1 * 3U;
        uint m_1 = (u_1 << 1U) | a_2;
        uint uq_1 = astc_unq48_0(tr_1, m_1);

#line 147
        uint e_1;
        if(uq_1 > x_1)
        {

#line 148
            e_1 = uq_1 - x_1;

#line 148
        }
        else
        {

#line 148
            e_1 = x_1 - uq_1;

#line 148
        }
        if(e_1 < bestErr_1)
        {

#line 149
            bestErr_1 = e_1;

#line 149
            bestT_1 = tr_1;

#line 149
            bestM_1 = m_1;

#line 149
            bestU_1 = uq_1;

#line 149
        }

#line 142
        d_3 = d_3 + 1L;

#line 142
    }

#line 156
    return uint3(bestT_1, bestM_1, bestU_1);
}


#line 386
AstcCand_0 astc_encode_rgba_4b_48_0(float4  px_4[16L], float4 ep0_3, float4 ep1_3, float4 chW_4)
{

#line 387
    uint3 qr0_4 = astc_quant48_0(ep0_3.x);

#line 387
    uint3 qr1_4 = astc_quant48_0(ep1_3.x);
    uint3 qg0_4 = astc_quant48_0(ep0_3.y);

#line 388
    uint3 qg1_4 = astc_quant48_0(ep1_3.y);
    uint3 qb0_4 = astc_quant48_0(ep0_3.z);

#line 389
    uint3 qb1_4 = astc_quant48_0(ep1_3.z);
    uint3 qa0_2 = astc_quant48_0(ep0_3.w);

#line 390
    uint3 qa1_2 = astc_quant48_0(ep1_3.w);

#line 390
    uint3 qr0_5;

#line 390
    uint3 qg0_5;

#line 390
    uint3 qb0_5;

#line 390
    uint3 qa0_3;

#line 390
    uint3 qr1_5;

#line 390
    uint3 qg1_5;

#line 390
    uint3 qb1_5;

#line 390
    uint3 qa1_3;

    if((qr0_4.z + qg0_4.z + qb0_4.z) > (qr1_4.z + qg1_4.z + qb1_4.z))
    {

#line 392
        qr0_5 = qr1_4;

#line 392
        qg0_5 = qg1_4;

#line 392
        qb0_5 = qb1_4;

#line 392
        qa0_3 = qa1_2;

#line 392
        qr1_5 = qr0_4;

#line 392
        qg1_5 = qg0_4;

#line 392
        qb1_5 = qb0_4;

#line 392
        qa1_3 = qa0_2;

#line 392
    }
    else
    {

#line 392
        qr0_5 = qr0_4;

#line 392
        qg0_5 = qg0_4;

#line 392
        qb0_5 = qb0_4;

#line 392
        qa0_3 = qa0_2;

#line 392
        qr1_5 = qr1_4;

#line 392
        qg1_5 = qg1_4;

#line 392
        qb1_5 = qb1_4;

#line 392
        qa1_3 = qa1_2;

#line 392
    }

#line 399
    float4 c0_2 = float4(float(qr0_5.z), float(qg0_5.z), float(qb0_5.z), float(qa0_3.z));
    float4 c1_2 = float4(float(qr1_5.z), float(qg1_5.z), float(qb1_5.z), float(qa1_3.z));
    float4 dSpan_3 = (c1_2 - c0_2) * chW_4;
    float dLen2_3 = dot(dSpan_3, dSpan_3);

#line 402
    float _S23;
    if(dLen2_3 > 9.99999997475242708e-07f)
    {

#line 403
        _S23 = 1.0f / dLen2_3;

#line 403
    }
    else
    {

#line 403
        _S23 = 0.0f;

#line 403
    }

#line 403
    uint i_4 = 0U;

#line 403
    float err_5 = 0.0f;

#line 403
    uint ws0_3 = 0U;

#line 403
    uint ws1_3 = 0U;



    for(;;)
    {

#line 407
        if(i_4 < 16U)
        {
        }
        else
        {

#line 407
            break;
        }
        uint q_2 = uint(clamp(round(clamp(dot((px_4[i_4] - c0_2) * chW_4, dSpan_3) * _S23, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f));


        float4 diff_2 = (px_4[i_4] - floor((c0_2 * (64.0f - ASTC_W4_0[q_2]) + c1_2 * ASTC_W4_0[q_2] + 32.0f) * 0.015625f)) * chW_4;
        float err_6 = err_5 + dot(diff_2, diff_2);
        if(i_4 < 8U)
        {

#line 414
            ws0_3 = ws0_3 | (q_2 << (i_4 * 4U));

#line 414
        }
        else
        {

#line 414
            ws1_3 = ws1_3 | (q_2 << ((i_4 - 8U) * 4U));

#line 414
        }

#line 407
        i_4 = i_4 + 1U;

#line 407
        err_5 = err_6;

#line 407
    }

#line 418
    uint4 blk_4 = uint4(98888U, 0U, 0U, 0U);
    astc_pack_bise8_0(blk_4, 4U, qr0_5.x, qr0_5.y, qr1_5.x, qr1_5.y, qg0_5.x, qg0_5.y, qg1_5.x, qg1_5.y, qb0_5.x, qb0_5.y, qb1_5.x, qb1_5.y, qa0_3.x, qa0_3.y, qa1_3.x, qa1_3.y);


    blk_4[3L] = (blk_4[3L]) | (reversebits(ws0_3));
    blk_4[2L] = (blk_4[2L]) | (reversebits(ws1_3));

    AstcCand_0 outC_2;
    outC_2.bits_0 = blk_4;
    outC_2.err_0 = err_5;
    return outC_2;
}


#line 438
float4 astc_set_ch_0(float4 v_1, uint ch_0, float val_2)
{

#line 439
    if(ch_0 == 0U)
    {

#line 439
        return float4(val_2, v_1.y, v_1.z, v_1.w);
    }

#line 440
    if(ch_0 == 1U)
    {

#line 440
        return float4(v_1.x, val_2, v_1.z, v_1.w);
    }

#line 441
    if(ch_0 == 2U)
    {

#line 441
        return float4(v_1.x, v_1.y, val_2, v_1.w);
    }

#line 442
    return float4(v_1.x, v_1.y, v_1.z, val_2);
}


#line 431
float astc_pick_ch_0(float4 v_2, uint ch_1)
{

#line 432
    if(ch_1 == 0U)
    {

#line 432
        return v_2.x;
    }

#line 433
    if(ch_1 == 1U)
    {

#line 433
        return v_2.y;
    }

#line 434
    if(ch_1 == 2U)
    {

#line 434
        return v_2.z;
    }

#line 435
    return v_2.w;
}


#line 446
AstcCand_0 astc_encode_dual_2b_48_0(float4  px_5[16L], uint ccs_0, float4 chW_5)
{

#line 446
    float4 acc_2;


    float4 p0W_0 = astc_set_ch_0(chW_5, ccs_0, 0.0f);
    float4 _S24 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float4 _S25 = float4(255.0f, 255.0f, 255.0f, 255.0f);

#line 451
    float sMin_0 = 255.0f;

#line 451
    float sMax_0 = 0.0f;

#line 451
    float4 cMin_1 = _S25;

#line 451
    float4 cMax_1 = _S24;

#line 451
    uint i_5 = 0U;

#line 451
    float4 mu_3 = _S24;

    for(;;)
    {

#line 453
        if(i_5 < 16U)
        {
        }
        else
        {

#line 453
            break;
        }

#line 454
        float s_0 = astc_pick_ch_0(px_5[i_5], ccs_0);
        float _S26 = min(sMin_0, s_0);
        float _S27 = max(sMax_0, s_0);
        float4 mu_4 = mu_3 + px_5[i_5];
        float4 _S28 = min(cMin_1, px_5[i_5]);
        float4 _S29 = max(cMax_1, px_5[i_5]);

#line 453
        uint _S30 = i_5 + 1U;

#line 453
        sMin_0 = _S26;

#line 453
        sMax_0 = _S27;

#line 453
        cMin_1 = _S28;

#line 453
        cMax_1 = _S29;

#line 453
        i_5 = _S30;

#line 453
        mu_3 = mu_4;

#line 453
    }

#line 461
    float4 mu_5 = mu_3 * 0.0625f;

    float4 dir_2 = (cMax_1 - cMin_1) * p0W_0;

#line 463
    float4 dir_3;
    if((dot(dir_2, dir_2)) < 9.99999997475242708e-07f)
    {

#line 464
        dir_3 = astc_set_ch_0(float4(1.0f, 1.0f, 1.0f, 1.0f), ccs_0, 0.0f);

#line 464
    }
    else
    {

#line 464
        dir_3 = dir_2;

#line 464
    }

#line 464
    dir_3 = normalize(dir_3);

#line 464
    uint it_1 = 0U;

    for(;;)
    {

#line 466
        if(it_1 < 2U)
        {
        }
        else
        {

#line 466
            break;
        }

#line 466
        i_5 = 0U;

#line 466
        acc_2 = _S24;

        for(;;)
        {

#line 468
            if(i_5 < 16U)
            {
            }
            else
            {

#line 468
                break;
            }

#line 469
            float4 d_4 = (px_5[i_5] - mu_5) * p0W_0;
            float4 acc_3 = acc_2 + d_4 * dot(d_4, dir_3);

#line 468
            i_5 = i_5 + 1U;

#line 468
            acc_2 = acc_3;

#line 468
        }



        float l2_1 = dot(acc_2, acc_2);
        if(l2_1 > 9.99999997475242708e-07f)
        {

#line 473
            dir_3 = acc_2 * rsqrt(l2_1);

#line 473
        }

#line 466
        it_1 = it_1 + 1U;

#line 466
    }

#line 466
    float tMin_1 = 1.0e+09f;

#line 466
    float tMax_1 = -1.0e+09f;

#line 466
    i_5 = 0U;

#line 476
    for(;;)
    {

#line 476
        if(i_5 < 16U)
        {
        }
        else
        {

#line 476
            break;
        }

#line 477
        float t_1 = dot((px_5[i_5] - mu_5) * p0W_0, dir_3);
        float _S31 = min(tMin_1, t_1);
        float _S32 = max(tMax_1, t_1);

#line 476
        uint _S33 = i_5 + 1U;

#line 476
        tMin_1 = _S31;

#line 476
        tMax_1 = _S32;

#line 476
        i_5 = _S33;

#line 476
    }

#line 481
    float4 invW_1 = float4(1.0f, 1.0f, 1.0f, 1.0f) / max(p0W_0, float4(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float4 ep0_4 = clamp(mu_5 + dir_3 * tMin_1 * invW_1, _S24, _S25);
    float4 ep1_4 = clamp(mu_5 + dir_3 * tMax_1 * invW_1, _S24, _S25);


    float4 dRef_0 = (ep1_4 - ep0_4) * p0W_0;
    float dRef2_0 = dot(dRef_0, dRef_0);

#line 487
    float err_7;

#line 487
    float4 ep0_5;

#line 487
    float4 ep1_5;
    if(dRef2_0 > 9.9999997473787516e-05f)
    {


        float _S34 = 1.0f / dRef2_0;

#line 492
        i_5 = 0U;

#line 492
        err_7 = 0.0f;

#line 492
        float a01_2 = 0.0f;

#line 492
        float a11_2 = 0.0f;

#line 492
        acc_2 = _S24;

#line 492
        float4 b1_2 = _S24;
        for(;;)
        {

#line 493
            if(i_5 < 16U)
            {
            }
            else
            {

#line 493
                break;
            }

            float w1_1 = ASTC_W2_0[uint(clamp(round(clamp(dot((px_5[i_5] - ep0_4) * p0W_0, dRef_0) * _S34, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f))] * 0.015625f;
            float w0_1 = 1.0f - w1_1;
            float a00_2 = err_7 + w0_1 * w0_1;

#line 498
            float a01_3 = a01_2 + w0_1 * w1_1;

#line 498
            float a11_3 = a11_2 + w1_1 * w1_1;
            float4 b0_1 = acc_2 + px_5[i_5] * w0_1;

#line 499
            float4 b1_3 = b1_2 + px_5[i_5] * w1_1;

#line 493
            i_5 = i_5 + 1U;

#line 493
            err_7 = a00_2;

#line 493
            a01_2 = a01_3;

#line 493
            a11_2 = a11_3;

#line 493
            acc_2 = b0_1;

#line 493
            b1_2 = b1_3;

#line 493
        }

#line 501
        float det_1 = err_7 * a11_2 - a01_2 * a01_2;
        if(det_1 > 9.9999997473787516e-05f)
        {

#line 503
            float invD_1 = 1.0f / det_1;

            float4 _S35 = clamp((b1_2 * err_7 - acc_2 * a01_2) * invD_1, _S24, _S25);

#line 505
            ep0_5 = clamp((acc_2 * a11_2 - b1_2 * a01_2) * invD_1, _S24, _S25);

#line 505
            ep1_5 = _S35;

#line 502
        }
        else
        {

#line 502
            ep0_5 = ep0_4;

#line 502
            ep1_5 = ep1_4;

#line 502
        }

#line 488
    }
    else
    {

#line 488
        ep0_5 = ep0_4;

#line 488
        ep1_5 = ep1_4;

#line 488
    }

#line 508
    float4 ep0_6 = astc_set_ch_0(ep0_5, ccs_0, sMin_0);
    float4 ep1_6 = astc_set_ch_0(ep1_5, ccs_0, sMax_0);

    uint3 qr0_6 = astc_quant48_0(ep0_6.x);

#line 511
    uint3 qr1_6 = astc_quant48_0(ep1_6.x);
    uint3 qg0_6 = astc_quant48_0(ep0_6.y);

#line 512
    uint3 qg1_6 = astc_quant48_0(ep1_6.y);
    uint3 qb0_6 = astc_quant48_0(ep0_6.z);

#line 513
    uint3 qb1_6 = astc_quant48_0(ep1_6.z);
    uint3 qa0_4 = astc_quant48_0(ep0_6.w);

#line 514
    uint3 qa1_4 = astc_quant48_0(ep1_6.w);

#line 514
    uint3 qr0_7;

#line 514
    uint3 qg0_7;

#line 514
    uint3 qb0_7;

#line 514
    uint3 qa0_5;

#line 514
    uint3 qr1_7;

#line 514
    uint3 qg1_7;

#line 514
    uint3 qb1_7;

#line 514
    uint3 qa1_5;

    if((qr0_6.z + qg0_6.z + qb0_6.z) > (qr1_6.z + qg1_6.z + qb1_6.z))
    {

#line 516
        qr0_7 = qr1_6;

#line 516
        qg0_7 = qg1_6;

#line 516
        qb0_7 = qb1_6;

#line 516
        qa0_5 = qa1_4;

#line 516
        qr1_7 = qr0_6;

#line 516
        qg1_7 = qg0_6;

#line 516
        qb1_7 = qb0_6;

#line 516
        qa1_5 = qa0_4;

#line 516
    }
    else
    {

#line 516
        qr0_7 = qr0_6;

#line 516
        qg0_7 = qg0_6;

#line 516
        qb0_7 = qb0_6;

#line 516
        qa0_5 = qa0_4;

#line 516
        qr1_7 = qr1_6;

#line 516
        qg1_7 = qg1_6;

#line 516
        qb1_7 = qb1_6;

#line 516
        qa1_5 = qa1_4;

#line 516
    }

#line 523
    float4 c0_3 = float4(float(qr0_7.z), float(qg0_7.z), float(qb0_7.z), float(qa0_5.z));
    float4 c1_3 = float4(float(qr1_7.z), float(qg1_7.z), float(qb1_7.z), float(qa1_5.z));
    float4 dSpan0_0 = (c1_3 - c0_3) * p0W_0;
    float dLen0_0 = dot(dSpan0_0, dSpan0_0);
    if(dLen0_0 > 9.99999997475242708e-07f)
    {

#line 527
        sMin_0 = 1.0f / dLen0_0;

#line 527
    }
    else
    {

#line 527
        sMin_0 = 0.0f;

#line 527
    }

    float s0_0 = astc_pick_ch_0(c0_3, ccs_0);
    float s1_0 = astc_pick_ch_0(c1_3, ccs_0);
    float _S36 = astc_pick_ch_0(chW_5, ccs_0);
    float sSpan_0 = s1_0 - s0_0;
    if((abs(sSpan_0)) > 9.9999997473787516e-05f)
    {

#line 533
        sMax_0 = 1.0f / sSpan_0;

#line 533
    }
    else
    {

#line 533
        sMax_0 = 0.0f;

#line 533
    }

#line 533
    i_5 = 0U;

#line 533
    err_7 = 0.0f;

#line 533
    uint ws0_4 = 0U;

#line 533
    uint ws1_4 = 0U;



    for(;;)
    {

#line 537
        if(i_5 < 16U)
        {
        }
        else
        {

#line 537
            break;
        }
        uint q0_0 = uint(clamp(round(clamp(dot((px_5[i_5] - c0_3) * p0W_0, dSpan0_0) * sMin_0, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f));


        float4 diff0_0 = (px_5[i_5] - floor((c0_3 * (64.0f - ASTC_W2_0[q0_0]) + c1_3 * ASTC_W2_0[q0_0] + 32.0f) * 0.015625f)) * p0W_0;

        float sv_0 = astc_pick_ch_0(px_5[i_5], ccs_0);

        uint q1_0 = uint(clamp(round(clamp((sv_0 - s0_0) * sMax_0, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f));


        float ds_0 = (sv_0 - floor((s0_0 * (64.0f - ASTC_W2_0[q1_0]) + s1_0 * ASTC_W2_0[q1_0] + 32.0f) * 0.015625f)) * _S36;

        float err_8 = err_7 + (dot(diff0_0, diff0_0) + ds_0 * ds_0);
        uint pair4_0 = q0_0 | (q1_0 << 2U);
        if(i_5 < 8U)
        {

#line 553
            ws0_4 = ws0_4 | (pair4_0 << (i_5 * 4U));

#line 553
        }
        else
        {

#line 553
            ws1_4 = ws1_4 | (pair4_0 << ((i_5 - 8U) * 4U));

#line 553
        }

#line 537
        i_5 = i_5 + 1U;

#line 537
        err_7 = err_8;

#line 537
    }

#line 558
    uint4 blk_5 = uint4(99400U, (ccs_0 & 3U) << 30U, 0U, 0U);
    astc_pack_bise8_0(blk_5, 4U, qr0_7.x, qr0_7.y, qr1_7.x, qr1_7.y, qg0_7.x, qg0_7.y, qg1_7.x, qg1_7.y, qb0_7.x, qb0_7.y, qb1_7.x, qb1_7.y, qa0_5.x, qa0_5.y, qa1_5.x, qa1_5.y);


    blk_5[3L] = (blk_5[3L]) | (reversebits(ws0_4));
    blk_5[2L] = (blk_5[2L]) | (reversebits(ws1_4));

    AstcCand_0 outC_3;
    outC_3.bits_0 = blk_5;
    outC_3.err_0 = err_7;
    return outC_3;
}


#line 583
uint4 astc_encode_block_0(float4  px_6[16L], float4 chW_6, bool tryDualA_0, bool tryDualB_0)
{

#line 584
    AstcCand_0 best_0 = astc_encode_void_extent_0(px_6, chW_6);
    if((best_0.err_0) <= 9.9999997473787516e-05f)
    {

#line 585
        return best_0.bits_0;
    }

#line 585
    float minA_0 = 255.0f;

#line 585
    float maxA_0 = 0.0f;

#line 585
    uint i_6 = 0U;


    for(;;)
    {

#line 588
        if(i_6 < 16U)
        {
        }
        else
        {

#line 588
            break;
        }

#line 589
        float _S37 = px_6[i_6].w;

#line 589
        float _S38 = min(minA_0, _S37);
        float _S39 = max(maxA_0, _S37);

#line 588
        uint _S40 = i_6 + 1U;

#line 588
        minA_0 = _S38;

#line 588
        maxA_0 = _S39;

#line 588
        i_6 = _S40;

#line 588
    }

#line 593
    float4 ep0_7;

#line 593
    float4 ep1_7;
    astc_pca_endpoints4_0(px_6, chW_6, ep0_7, ep1_7);
    float4 resSq_1 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 595
    bool _S41;

    if(minA_0 >= 254.5f)
    {

#line 597
        _S41 = maxA_0 >= 254.5f;

#line 597
    }
    else
    {

#line 597
        _S41 = false;

#line 597
    }

#line 597
    AstcCand_0 best_1;

#line 597
    if(_S41)
    {

#line 598
        AstcCand_0 c1_4 = astc_encode_rgb_4b_192_0(px_6, ep0_7, ep1_7, chW_6);
        if((c1_4.err_0) < (best_0.err_0))
        {

#line 599
            best_1 = c1_4;

#line 599
        }
        else
        {

#line 599
            best_1 = best_0;

#line 599
        }

#line 597
    }
    else
    {

        AstcCand_0 c2_0 = astc_encode_rgba_3b_192_0(px_6, ep0_7, ep1_7, chW_6, resSq_1);
        if((c2_0.err_0) < (best_0.err_0))
        {

#line 602
            best_1 = c2_0;

#line 602
        }
        else
        {

#line 602
            best_1 = best_0;

#line 602
        }
        AstcCand_0 c3_0 = astc_encode_rgba_4b_48_0(px_6, ep0_7, ep1_7, chW_6);
        if((c3_0.err_0) < (best_1.err_0))
        {

#line 604
            best_1 = c3_0;

#line 604
        }

#line 597
    }

#line 607
    if(tryDualA_0)
    {

#line 607
        _S41 = true;

#line 607
    }
    else
    {

#line 607
        _S41 = tryDualB_0;

#line 607
    }

#line 607
    if(_S41)
    {

#line 607
        uint ccs_1;

        if(tryDualB_0)
        {

            float bestR_0 = resSq_1.w;

#line 612
            float bestR_1;

            if((resSq_1.x) > bestR_0)
            {

#line 614
                bestR_1 = resSq_1.x;

#line 614
                ccs_1 = 0U;

#line 614
            }
            else
            {

#line 614
                bestR_1 = bestR_0;

#line 614
                ccs_1 = 3U;

#line 614
            }
            if((resSq_1.y) > bestR_1)
            {

#line 615
                bestR_1 = resSq_1.y;

#line 615
                ccs_1 = 1U;

#line 615
            }
            if((resSq_1.z) > bestR_1)
            {

#line 616
                ccs_1 = 2U;

#line 616
            }

#line 609
        }
        else
        {

#line 609
            ccs_1 = 3U;

#line 609
        }

#line 618
        AstcCand_0 d_5 = astc_encode_dual_2b_48_0(px_6, ccs_1, chW_6);
        if((d_5.err_0) < (best_1.err_0))
        {

#line 619
            best_1 = d_5;

#line 619
        }

#line 607
    }

#line 621
    return best_1.bits_0;
}


#line 571
void astc_sign_align_aniso_block_0(inout float4  px_7[16L])
{

#line 572
    float2 refV_0 = float2(px_7[int(0)].x * 0.0078431377187371254f - 1.0f, px_7[int(0)].y * 0.0078431377187371254f - 1.0f);

#line 572
    float2 refV_1;
    if((dot(refV_0, refV_0)) < 9.9999997473787516e-05f)
    {

#line 573
        refV_1 = float2(1.0f, 0.0f);

#line 573
    }
    else
    {

#line 573
        refV_1 = refV_0;

#line 573
    }

#line 573
    uint i_7 = 1U;
    for(;;)
    {

#line 574
        if(i_7 < 16U)
        {
        }
        else
        {

#line 574
            break;
        }

#line 574
        uint _S42 = i_7;

        if((dot(float2(px_7[_S42].x * 0.0078431377187371254f - 1.0f, px_7[_S42].y * 0.0078431377187371254f - 1.0f), refV_1)) < 0.0f)
        {

#line 577
            px_7[_S42][int(0)] = 255.0f - px_7[_S42].x;
            px_7[_S42][1L] = 255.0f - px_7[_S42].y;

#line 576
        }

#line 574
        i_7 = i_7 + 1U;

#line 574
    }

#line 581
    return;
}


#line 626
[numthreads(8, 8, 1)]
void cs_encode_astc_pair(uint3 gid_0 : SV_DispatchThreadID)
{

#line 627
    uint srcW_0 = u_astc_0.dims_0.x;
    uint srcH_0 = u_astc_0.dims_0.y;

    uint _S43 = max((srcH_0 + 3U) >> 2U, 1U);

#line 630
    bool tex0DualA_0;
    if((gid_0.x) >= (max((srcW_0 + 3U) >> 2U, 1U)))
    {

#line 631
        tex0DualA_0 = true;

#line 631
    }
    else
    {

#line 631
        tex0DualA_0 = (gid_0.y) >= _S43;

#line 631
    }

#line 631
    if(tex0DualA_0)
    {

#line 631
        return;
    }
    uint flags_0 = u_astc_0.dims_0.w;
    bool skipTex0_0 = (flags_0 & 4U) != 0U;
    bool skipTex1_0 = (flags_0 & 8U) != 0U;
    if(skipTex0_0)
    {

#line 636
        tex0DualA_0 = skipTex1_0;

#line 636
    }
    else
    {

#line 636
        tex0DualA_0 = false;

#line 636
    }

#line 636
    if(tex0DualA_0)
    {

#line 636
        return;
    }
    int2 _S44 = int2(int(srcW_0) - 1L, int(srcH_0) - 1L);
    int2 _S45 = int2(gid_0.xy * 4U);
    uint outIdx_0 = gid_0.y * u_astc_0.dims_0.z + gid_0.x;
    bool uniW_0 = (flags_0 & 16U) != 0U;
    bool detailHybrid_0 = (flags_0 & 512U) != 0U;
    bool detailCompact_0 = (flags_0 & 1024U) != 0U;
    bool _S46 = (flags_0 & 2048U) != 0U;

#line 644
    uint dy_0;

#line 644
    uint dx_0;

#line 644
    float4 wS_0;

    if(!skipTex0_0)
    {

#line 647
        float4  px0_0[16L];
        if(detailHybrid_0)
        {

#line 648
            dy_0 = 0U;
            for(;;)
            {

#line 649
                if(dy_0 < 4U)
                {
                }
                else
                {

#line 649
                    break;
                }

#line 649
                dx_0 = 0U;
                for(;;)
                {

#line 650
                    if(dx_0 < 4U)
                    {
                    }
                    else
                    {

#line 650
                        break;
                    }
                    float4 n_0 = clamp(src1_0.Load(int3(min(_S45 + int2(int(dx_0), int(dy_0)), _S44), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f));
                    px0_0[dy_0 * 4U + dx_0] = round(float4(n_0.x, n_0.y, 1.0f, 1.0f) * 255.0f);

#line 650
                    dx_0 = dx_0 + 1U;

#line 650
                }

#line 649
                dy_0 = dy_0 + 1U;

#line 649
            }

#line 656
            if(uniW_0)
            {

#line 656
                wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 656
            }
            else
            {

#line 656
                wS_0 = float4(2.4000000953674316f, 2.4000000953674316f, 0.5f, 0.5f);

#line 656
            }
            astcOut0_0[outIdx_0] = astc_encode_block_0(px0_0, wS_0, true, true);

#line 648
        }
        else
        {

#line 648
            dy_0 = 0U;

#line 659
            for(;;)
            {

#line 659
                if(dy_0 < 4U)
                {
                }
                else
                {

#line 659
                    break;
                }

#line 659
                dx_0 = 0U;
                for(;;)
                {

#line 660
                    if(dx_0 < 4U)
                    {
                    }
                    else
                    {

#line 660
                        break;
                    }
                    px0_0[dy_0 * 4U + dx_0] = round(clamp(src0_0.Load(int3(min(_S45 + int2(int(dx_0), int(dy_0)), _S44), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);

#line 660
                    dx_0 = dx_0 + 1U;

#line 660
                }

#line 659
                dy_0 = dy_0 + 1U;

#line 659
            }

#line 665
            if((flags_0 & 128U) != 0U)
            {

#line 665
                astc_sign_align_aniso_block_0(px0_0);

#line 665
            }
            bool _S47 = (flags_0 & 32U) != 0U;

#line 666
            if(_S47)
            {

#line 666
                tex0DualA_0 = true;

#line 666
            }
            else
            {

#line 666
                tex0DualA_0 = !uniW_0;

#line 666
            }
            if(uniW_0)
            {

#line 667
                wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 667
            }
            else
            {

#line 667
                if(_S47)
                {

#line 667
                    wS_0 = float4(1.0f, 1.25f, 0.85000002384185791f, 2.2000000476837158f);

#line 667
                }
                else
                {

#line 667
                    wS_0 = float4(1.0f, 1.25f, 0.85000002384185791f, 1.1499999761581421f);

#line 667
                }

#line 667
            }
            astcOut0_0[outIdx_0] = astc_encode_block_0(px0_0, wS_0, tex0DualA_0, false);

#line 648
        }

#line 646
    }

#line 672
    if(!skipTex1_0)
    {

#line 673
        float4  px1_0[16L];
        if(detailHybrid_0)
        {

#line 674
            dy_0 = 0U;
            for(;;)
            {

#line 675
                if(dy_0 < 4U)
                {
                }
                else
                {

#line 675
                    break;
                }

#line 675
                dx_0 = 0U;
                for(;;)
                {

#line 676
                    if(dx_0 < 4U)
                    {
                    }
                    else
                    {

#line 676
                        break;
                    }
                    int3 _S48 = int3(min(_S45 + int2(int(dx_0), int(dy_0)), _S44), int(0));

#line 678
                    float4 _S49 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 678
                    float4 _S50 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 678
                    float4 a_3 = clamp(src0_0.Load(_S48), _S49, _S50);
                    float4 n_1 = clamp(src1_0.Load(_S48), _S49, _S50);

                    px1_0[dy_0 * 4U + dx_0] = round(float4(a_3.w, n_1.z, n_1.w, dot(a_3.xyz, float3(0.29899999499320984f, 0.58700001239776611f, 0.11400000005960464f))) * 255.0f);

#line 676
                    dx_0 = dx_0 + 1U;

#line 676
                }

#line 675
                dy_0 = dy_0 + 1U;

#line 675
            }

#line 684
            if(uniW_0)
            {

#line 684
                wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 684
            }
            else
            {

#line 684
                wS_0 = float4(2.2000000476837158f, 1.1499999761581421f, 1.1499999761581421f, 0.89999997615814209f);

#line 684
            }
            astcOut1_0[outIdx_0] = astc_encode_block_0(px1_0, wS_0, true, true);

#line 674
        }
        else
        {

#line 686
            if(detailCompact_0)
            {

#line 686
                dy_0 = 0U;
                for(;;)
                {

#line 687
                    if(dy_0 < 4U)
                    {
                    }
                    else
                    {

#line 687
                        break;
                    }

#line 687
                    dx_0 = 0U;
                    for(;;)
                    {

#line 688
                        if(dx_0 < 4U)
                        {
                        }
                        else
                        {

#line 688
                            break;
                        }
                        int3 _S51 = int3(min(_S45 + int2(int(dx_0), int(dy_0)), _S44), int(0));

#line 690
                        float4 _S52 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 690
                        float4 _S53 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 690
                        float4 a_4 = clamp(src0_0.Load(_S51), _S52, _S53);
                        float4 n_2 = clamp(src1_0.Load(_S51), _S52, _S53);

#line 691
                        float alphaCh_0;
                        if(_S46)
                        {

#line 692
                            alphaCh_0 = n_2.z;

#line 692
                        }
                        else
                        {

#line 692
                            alphaCh_0 = n_2.w;

#line 692
                        }
                        px1_0[dy_0 * 4U + dx_0] = round(float4(n_2.x, n_2.y, a_4.w, alphaCh_0) * 255.0f);

#line 688
                        dx_0 = dx_0 + 1U;

#line 688
                    }

#line 687
                    dy_0 = dy_0 + 1U;

#line 687
                }

#line 696
                if(uniW_0)
                {

#line 696
                    wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 696
                }
                else
                {

#line 696
                    wS_0 = float4(2.4000000953674316f, 2.4000000953674316f, 1.3999999761581421f, 0.89999997615814209f);

#line 696
                }
                astcOut1_0[outIdx_0] = astc_encode_block_0(px1_0, wS_0, true, true);

#line 686
            }
            else
            {

#line 686
                dy_0 = 0U;

#line 699
                for(;;)
                {

#line 699
                    if(dy_0 < 4U)
                    {
                    }
                    else
                    {

#line 699
                        break;
                    }

#line 699
                    dx_0 = 0U;
                    for(;;)
                    {

#line 700
                        if(dx_0 < 4U)
                        {
                        }
                        else
                        {

#line 700
                            break;
                        }
                        px1_0[dy_0 * 4U + dx_0] = round(clamp(src1_0.Load(int3(min(_S45 + int2(int(dx_0), int(dy_0)), _S44), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);

#line 700
                        dx_0 = dx_0 + 1U;

#line 700
                    }

#line 699
                    dy_0 = dy_0 + 1U;

#line 699
                }

#line 705
                if((flags_0 & 64U) != 0U)
                {

#line 705
                    astc_sign_align_aniso_block_0(px1_0);

#line 705
                }
                bool dual1_0 = (flags_0 & 1U) != 0U;
                if(uniW_0)
                {

#line 707
                    wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 707
                }
                else
                {

#line 707
                    wS_0 = float4(1.4500000476837158f, 1.4500000476837158f, 1.0f, 0.85000002384185791f);

#line 707
                }
                astcOut1_0[outIdx_0] = astc_encode_block_0(px1_0, wS_0, dual1_0, dual1_0);

#line 686
            }

#line 674
        }

#line 672
    }

#line 711
    return;
}

