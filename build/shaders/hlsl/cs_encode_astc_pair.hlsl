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

#line 20
Texture2D<float4 > src0_0 : register(t0);



RWStructuredBuffer<uint4 > astcOut0_0 : register(u2);


#line 21
Texture2D<float4 > src1_0 : register(t1);



RWStructuredBuffer<uint4 > astcOut1_0 : register(u3);


#line 34
static const float  ASTC_W2_0[int(4)] = { 0.0f, 21.0f, 43.0f, 64.0f };

#line 31
static const float  ASTC_W3_0[int(8)] = { 0.0f, 9.0f, 18.0f, 27.0f, 37.0f, 46.0f, 55.0f, 64.0f };

#line 27
static const float  ASTC_W4_0[int(16)] = { 0.0f, 4.0f, 8.0f, 12.0f, 17.0f, 21.0f, 25.0f, 29.0f, 35.0f, 39.0f, 43.0f, 47.0f, 52.0f, 56.0f, 60.0f, 64.0f };

#line 570
void astc_sign_align_aniso_block_0(inout float4  px_0[int(16)])
{

#line 571
    float2 refV_0 = float2(px_0[int(0)].x * 0.00784313771873713f - 1.0f, px_0[int(0)].y * 0.00784313771873713f - 1.0f);

#line 571
    float2 refV_1;
    if((dot(refV_0, refV_0)) < 0.00009999999747379f)
    {

#line 572
        refV_1 = float2(1.0f, 0.0f);

#line 572
    }
    else
    {

#line 572
        refV_1 = refV_0;

#line 572
    }

#line 572
    uint i_0 = 1U;
    for(;;)
    {

#line 573
        if(i_0 < 16U)
        {
        }
        else
        {

#line 573
            break;
        }
        if((dot(float2(px_0[i_0].x * 0.00784313771873713f - 1.0f, px_0[i_0].y * 0.00784313771873713f - 1.0f), refV_1)) < 0.0f)
        {

#line 576
            px_0[i_0][int(0)] = 255.0f - px_0[i_0].x;
            px_0[i_0][int(1)] = 255.0f - px_0[i_0].y;

#line 575
        }

#line 573
        i_0 = i_0 + 1U;

#line 573
    }

#line 580
    return;
}


#line 38
struct AstcCand_0
{
    uint4 bits_0;
    float err_0;
};


#line 267
AstcCand_0 astc_encode_void_extent_0(float4  px_1[int(16)], float4 chW_0)
{

#line 268
    float4 _S1 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 268
    uint i_1 = 0U;

#line 268
    float4 avg_0 = _S1;
    for(;;)
    {

#line 269
        if(i_1 < 16U)
        {
        }
        else
        {

#line 269
            break;
        }

#line 269
        float4 avg_1 = avg_0 + px_1[i_1];

#line 269
        i_1 = i_1 + 1U;

#line 269
        avg_0 = avg_1;

#line 269
    }
    float4 avg_2 = avg_0 * 0.0625f;
    uint r_0 = uint(clamp(round(avg_2.x), 0.0f, 255.0f));
    uint g_0 = uint(clamp(round(avg_2.y), 0.0f, 255.0f));
    uint b_0 = uint(clamp(round(avg_2.z), 0.0f, 255.0f));
    uint a_0 = uint(clamp(round(avg_2.w), 0.0f, 255.0f));
    float4 _S2 = float4(float(r_0), float(g_0), float(b_0), float(a_0));

#line 275
    i_1 = 0U;

#line 275
    float err_1 = 0.0f;

    for(;;)
    {

#line 277
        if(i_1 < 16U)
        {
        }
        else
        {

#line 277
            break;
        }

#line 278
        float4 d_0 = (px_1[i_1] - _S2) * chW_0;
        float err_2 = err_1 + dot(d_0, d_0);

#line 277
        i_1 = i_1 + 1U;

#line 277
        err_1 = err_2;

#line 277
    }



    AstcCand_0 c_0;
    c_0.bits_0 = uint4(4294966780U, 4294967295U, (r_0 * 257U) | ((g_0 * 257U) << 16U), (b_0 * 257U) | ((a_0 * 257U) << 16U));
    c_0.err_0 = err_1;
    return c_0;
}


#line 206
void astc_pca_endpoints4_0(float4  px_2[int(16)], float4 chW_1, out float4 ep0_0, out float4 ep1_0)
{

#line 206
    float4 acc_0;
    float4 _S3 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float4 _S4 = float4(255.0f, 255.0f, 255.0f, 255.0f);

#line 208
    float4 cMin_0 = _S4;

#line 208
    float4 cMax_0 = _S3;

#line 208
    uint i_2 = 0U;

#line 208
    float4 mu_0 = _S3;

    for(;;)
    {

#line 210
        if(i_2 < 16U)
        {
        }
        else
        {

#line 210
            break;
        }

#line 211
        float4 mu_1 = mu_0 + px_2[i_2];
        float4 _S5 = min(cMin_0, px_2[i_2]);
        float4 _S6 = max(cMax_0, px_2[i_2]);

#line 210
        uint _S7 = i_2 + 1U;

#line 210
        cMin_0 = _S5;

#line 210
        cMax_0 = _S6;

#line 210
        i_2 = _S7;

#line 210
        mu_0 = mu_1;

#line 210
    }

#line 215
    float4 mu_2 = mu_0 * 0.0625f;

    float4 dir_0 = (cMax_0 - cMin_0) * chW_1;

#line 217
    float4 dir_1;
    if((dot(dir_0, dir_0)) < 9.99999997475242708e-07f)
    {

#line 218
        dir_1 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 218
    }
    else
    {

#line 218
        dir_1 = dir_0;

#line 218
    }

#line 218
    dir_1 = normalize(dir_1);

#line 218
    uint it_0 = 0U;

    for(;;)
    {

#line 220
        if(it_0 < 3U)
        {
        }
        else
        {

#line 220
            break;
        }

#line 220
        i_2 = 0U;

#line 220
        acc_0 = _S3;

        for(;;)
        {

#line 222
            if(i_2 < 16U)
            {
            }
            else
            {

#line 222
                break;
            }

#line 223
            float4 d_1 = (px_2[i_2] - mu_2) * chW_1;
            float4 acc_1 = acc_0 + d_1 * dot(d_1, dir_1);

#line 222
            i_2 = i_2 + 1U;

#line 222
            acc_0 = acc_1;

#line 222
        }



        float l2_0 = dot(acc_0, acc_0);
        if(l2_0 > 9.99999997475242708e-07f)
        {

#line 227
            dir_1 = acc_0 * rsqrt(l2_0);

#line 227
        }

#line 220
        it_0 = it_0 + 1U;

#line 220
    }

#line 220
    float tMin_0 = 1.0e+09f;

#line 220
    float tMax_0 = -1.0e+09f;

#line 220
    i_2 = 0U;

#line 232
    for(;;)
    {

#line 232
        if(i_2 < 16U)
        {
        }
        else
        {

#line 232
            break;
        }

#line 233
        float t_0 = dot((px_2[i_2] - mu_2) * chW_1, dir_1);
        float _S8 = min(tMin_0, t_0);
        float _S9 = max(tMax_0, t_0);

#line 232
        uint _S10 = i_2 + 1U;

#line 232
        tMin_0 = _S8;

#line 232
        tMax_0 = _S9;

#line 232
        i_2 = _S10;

#line 232
    }

#line 237
    float4 invW_0 = float4(1.0f, 1.0f, 1.0f, 1.0f) / max(chW_1, float4(0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f));
    ep0_0 = clamp(mu_2 + dir_1 * tMin_0 * invW_0, _S3, _S4);
    float4 _S11 = clamp(mu_2 + dir_1 * tMax_0 * invW_0, _S3, _S4);

#line 239
    ep1_0 = _S11;


    float4 dSpan_0 = (_S11 - ep0_0) * chW_1;
    float dLen2_0 = dot(dSpan_0, dSpan_0);
    if(dLen2_0 > 0.00009999999747379f)
    {


        float _S12 = 1.0f / dLen2_0;

#line 248
        i_2 = 0U;

#line 248
        float a00_0 = 0.0f;

#line 248
        float a01_0 = 0.0f;

#line 248
        float a11_0 = 0.0f;

#line 248
        acc_0 = _S3;

#line 248
        float4 b1_0 = _S3;
        for(;;)
        {

#line 249
            if(i_2 < 16U)
            {
            }
            else
            {

#line 249
                break;
            }

            float w1_0 = ASTC_W4_0[uint(clamp(round(clamp(dot((px_2[i_2] - ep0_0) * chW_1, dSpan_0) * _S12, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f))] * 0.015625f;
            float w0_0 = 1.0f - w1_0;
            float a00_1 = a00_0 + w0_0 * w0_0;

#line 254
            float a01_1 = a01_0 + w0_0 * w1_0;

#line 254
            float a11_1 = a11_0 + w1_0 * w1_0;
            float4 b0_0 = acc_0 + px_2[i_2] * w0_0;

#line 255
            float4 b1_1 = b1_0 + px_2[i_2] * w1_0;

#line 249
            i_2 = i_2 + 1U;

#line 249
            a00_0 = a00_1;

#line 249
            a01_0 = a01_1;

#line 249
            a11_0 = a11_1;

#line 249
            acc_0 = b0_0;

#line 249
            b1_0 = b1_1;

#line 249
        }

#line 257
        float det_0 = a00_0 * a11_0 - a01_0 * a01_0;
        if(det_0 > 0.00009999999747379f)
        {

#line 259
            float invD_0 = 1.0f / det_0;
            ep0_0 = clamp((acc_0 * a11_0 - b1_0 * a01_0) * invD_0, _S3, _S4);
            ep1_0 = clamp((b1_0 * a00_0 - acc_0 * a01_0) * invD_0, _S3, _S4);

#line 258
        }

#line 244
    }

#line 264
    return;
}


#line 82
uint astc_unq192_0(uint trit_0, uint m6_0)
{

#line 82
    uint A_0;

    if((m6_0 & 1U) != 0U)
    {

#line 84
        A_0 = 511U;

#line 84
    }
    else
    {

#line 84
        A_0 = 0U;

#line 84
    }

#line 89
    return (A_0 & 128U) | (((trit_0 * 5U + ((((m6_0 >> 1U) & 31U) << 4U) | ((m6_0 >> 5U) & 1U))) ^ A_0) >> 2U);
}


#line 103
uint3 astc_quant192_0(float xf_0)
{

#line 104
    uint x_0 = uint(clamp(round(xf_0), 0.0f, 255.0f));

#line 104
    uint a_1;
    if(x_0 >= 128U)
    {

#line 105
        a_1 = 1U;

#line 105
    }
    else
    {

#line 105
        a_1 = 0U;

#line 105
    }

#line 105
    uint xFold_0;
    if(a_1 != 0U)
    {

#line 106
        xFold_0 = 255U - x_0;

#line 106
    }
    else
    {

#line 106
        xFold_0 = x_0;

#line 106
    }
    int _S13 = clamp(int(round(float(xFold_0) * 0.75396823883056641f)), int(0), int(95));

#line 107
    uint bestErr_0 = 9999U;

#line 107
    uint bestT_0 = 0U;

#line 107
    uint bestM_0 = 0U;

#line 107
    uint bestU_0 = 0U;

#line 107
    int d_2 = int(-1);

#line 113
    for(;;)
    {

#line 113
        if(d_2 <= int(1))
        {
        }
        else
        {

#line 113
            break;
        }
        uint _S14 = uint(clamp(_S13 + d_2, int(0), int(95)));

#line 115
        uint u_0 = _S14 / 3U;
        uint tr_0 = _S14 - u_0 * 3U;
        uint m_0 = (u_0 << 1U) | a_1;
        uint uq_0 = astc_unq192_0(tr_0, m_0);

#line 118
        uint e_0;
        if(uq_0 > x_0)
        {

#line 119
            e_0 = uq_0 - x_0;

#line 119
        }
        else
        {

#line 119
            e_0 = x_0 - uq_0;

#line 119
        }
        if(e_0 < bestErr_0)
        {

#line 120
            bestErr_0 = e_0;

#line 120
            bestT_0 = tr_0;

#line 120
            bestM_0 = m_0;

#line 120
            bestU_0 = uq_0;

#line 120
        }

#line 113
        d_2 = d_2 + int(1);

#line 113
    }

#line 127
    return uint3(bestT_0, bestM_0, bestU_0);
}


#line 63
uint astc_encode_trit5_0(uint t0_0, uint t1_0, uint t2_0, uint t3_0, uint t4_0)
{
    bool _S15 = t2_0 == 2U;

#line 65
    bool _S16;

#line 65
    if(_S15)
    {

#line 65
        _S16 = t1_0 == 2U;

#line 65
    }
    else
    {

#line 65
        _S16 = false;

#line 65
    }

#line 65
    uint C_0;

#line 65
    if(_S16)
    {

#line 65
        C_0 = (t0_0 & 3U) | 12U;

#line 65
    }
    else
    {

#line 67
        if(_S15)
        {

#line 67
            C_0 = (((t1_0 & 1U) << 4U) | ((t0_0 & 3U) << 2U)) | 3U;

#line 67
        }
        else
        {

#line 67
            C_0 = (((t2_0 & 1U) << 4U) | ((t1_0 & 3U) << 2U)) | (t0_0 & 3U);

#line 67
        }

#line 65
    }

#line 73
    bool _S17 = t4_0 == 2U;

#line 73
    if(_S17)
    {

#line 73
        _S16 = t3_0 == 2U;

#line 73
    }
    else
    {

#line 73
        _S16 = false;

#line 73
    }

#line 73
    if(_S16)
    {

#line 74
        return (((C_0 & 28U) << 3U) | 28U) | (C_0 & 3U);
    }
    else
    {

#line 75
        if(_S17)
        {

#line 76
            return (((t3_0 & 1U) << 7U) | 96U) | C_0;
        }

#line 73
    }

#line 78
    return (((t4_0 & 1U) << 7U) | ((t3_0 & 3U) << 5U)) | C_0;
}


#line 43
void astc_or_word_0(inout uint4 w_0, uint idx_0, uint val_0)
{

#line 44
    if(idx_0 == 0U)
    {

#line 44
        w_0[int(0)] = (w_0[int(0)]) | val_0;

#line 44
    }
    else
    {

#line 45
        if(idx_0 == 1U)
        {

#line 45
            w_0[int(1)] = (w_0[int(1)]) | val_0;

#line 45
        }
        else
        {

#line 46
            if(idx_0 == 2U)
            {

#line 46
                w_0[int(2)] = (w_0[int(2)]) | val_0;

#line 46
            }
            else
            {

#line 47
                w_0[int(3)] = (w_0[int(3)]) | val_0;

#line 46
            }

#line 45
        }

#line 44
    }



    return;
}


#line 50
void astc_put_bits_0(inout uint4 w_1, inout uint pos_0, uint val_1, uint nbits_0)
{

#line 51
    uint wi_0 = pos_0 >> 5U;
    uint bo_0 = pos_0 & 31U;

    uint v_0 = val_1 & ((1U << nbits_0) - 1U);
    astc_or_word_0(w_1, wi_0, v_0 << bo_0);
    if((bo_0 + nbits_0) > 32U)
    {

#line 57
        astc_or_word_0(w_1, wi_0 + 1U, v_0 >> (32U - bo_0));

#line 56
    }


    pos_0 = pos_0 + nbits_0;
    return;
}


#line 159
void astc_pack_bise6_192_0(inout uint4 blk_0, uint t0_1, uint m0_0, uint t1_1, uint m1_0, uint t2_1, uint m2_0, uint t3_1, uint m3_0, uint t4_1, uint m4_0, uint t5_0, uint m5_0)
{

#line 160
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


#line 288
AstcCand_0 astc_encode_rgb_4b_192_0(float4  px_3[int(16)], float4 ep0_1, float4 ep1_1, float4 chW_2)
{

#line 289
    uint3 qr0_0 = astc_quant192_0(ep0_1.x);

#line 289
    uint3 qr1_0 = astc_quant192_0(ep1_1.x);
    uint3 qg0_0 = astc_quant192_0(ep0_1.y);

#line 290
    uint3 qg1_0 = astc_quant192_0(ep1_1.y);
    uint3 qb0_0 = astc_quant192_0(ep0_1.z);

#line 291
    uint3 qb1_0 = astc_quant192_0(ep1_1.z);

#line 291
    uint3 qr0_1;

#line 291
    uint3 qg0_1;

#line 291
    uint3 qb0_1;

#line 291
    uint3 qr1_1;

#line 291
    uint3 qg1_1;

#line 291
    uint3 qb1_1;


    if((qr0_0.z + qg0_0.z + qb0_0.z) > (qr1_0.z + qg1_0.z + qb1_0.z))
    {

#line 294
        qr0_1 = qr1_0;

#line 294
        qg0_1 = qg1_0;

#line 294
        qb0_1 = qb1_0;

#line 294
        qr1_1 = qr0_0;

#line 294
        qg1_1 = qg0_0;

#line 294
        qb1_1 = qb0_0;

#line 294
    }
    else
    {

#line 294
        qr0_1 = qr0_0;

#line 294
        qg0_1 = qg0_0;

#line 294
        qb0_1 = qb0_0;

#line 294
        qr1_1 = qr1_0;

#line 294
        qg1_1 = qg1_0;

#line 294
        qb1_1 = qb1_0;

#line 294
    }

#line 300
    float3 c0_0 = float3(float(qr0_1.z), float(qg0_1.z), float(qb0_1.z));
    float3 c1_0 = float3(float(qr1_1.z), float(qg1_1.z), float(qb1_1.z));
    float3 _S18 = chW_2.xyz;

#line 302
    float3 dSpan_1 = (c1_0 - c0_0) * _S18;
    float dLen2_1 = dot(dSpan_1, dSpan_1);

#line 303
    float _S19;
    if(dLen2_1 > 9.99999997475242708e-07f)
    {

#line 304
        _S19 = 1.0f / dLen2_1;

#line 304
    }
    else
    {

#line 304
        _S19 = 0.0f;

#line 304
    }

#line 304
    uint i_3 = 0U;

#line 304
    float err_3 = 0.0f;

#line 304
    uint ws0_0 = 0U;

#line 304
    uint ws1_0 = 0U;



    for(;;)
    {

#line 308
        if(i_3 < 16U)
        {
        }
        else
        {

#line 308
            break;
        }
        uint q_0 = uint(clamp(round(clamp(dot((px_3[i_3].xyz - c0_0) * _S18, dSpan_1) * _S19, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f));


        float4 diff_0 = (px_3[i_3] - float4(floor((c0_0 * (64.0f - ASTC_W4_0[q_0]) + c1_0 * ASTC_W4_0[q_0] + 32.0f) * 0.015625f), 255.0f)) * chW_2;
        float err_4 = err_3 + dot(diff_0, diff_0);
        if(i_3 < 8U)
        {

#line 315
            ws0_0 = ws0_0 | (q_0 << (i_3 * 4U));

#line 315
        }
        else
        {

#line 315
            ws1_0 = ws1_0 | (q_0 << ((i_3 - 8U) * 4U));

#line 315
        }

#line 308
        i_3 = i_3 + 1U;

#line 308
        err_3 = err_4;

#line 308
    }

#line 320
    uint4 blk_1 = uint4(66120U, 0U, 0U, 0U);
    astc_pack_bise6_192_0(blk_1, qr0_1.x, qr0_1.y, qr1_1.x, qr1_1.y, qg0_1.x, qg0_1.y, qg1_1.x, qg1_1.y, qb0_1.x, qb0_1.y, qb1_1.x, qb1_1.y);
    blk_1[int(3)] = (blk_1[int(3)]) | (reversebits(ws0_0));
    blk_1[int(2)] = (blk_1[int(2)]) | (reversebits(ws1_0));

    AstcCand_0 outC_0;
    outC_0.bits_0 = blk_1;
    outC_0.err_0 = err_3;
    return outC_0;
}


#line 178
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


#line 333
AstcCand_0 astc_encode_rgba_3b_192_0(float4  px_4[int(16)], float4 ep0_2, float4 ep1_2, float4 chW_3, out float4 resSq_0)
{

#line 334
    uint3 qr0_2 = astc_quant192_0(ep0_2.x);

#line 334
    uint3 qr1_2 = astc_quant192_0(ep1_2.x);
    uint3 qg0_2 = astc_quant192_0(ep0_2.y);

#line 335
    uint3 qg1_2 = astc_quant192_0(ep1_2.y);
    uint3 qb0_2 = astc_quant192_0(ep0_2.z);

#line 336
    uint3 qb1_2 = astc_quant192_0(ep1_2.z);
    uint3 qa0_0 = astc_quant192_0(ep0_2.w);

#line 337
    uint3 qa1_0 = astc_quant192_0(ep1_2.w);

#line 337
    uint3 qr0_3;

#line 337
    uint3 qg0_3;

#line 337
    uint3 qb0_3;

#line 337
    uint3 qa0_1;

#line 337
    uint3 qr1_3;

#line 337
    uint3 qg1_3;

#line 337
    uint3 qb1_3;

#line 337
    uint3 qa1_1;

    if((qr0_2.z + qg0_2.z + qb0_2.z) > (qr1_2.z + qg1_2.z + qb1_2.z))
    {

#line 339
        qr0_3 = qr1_2;

#line 339
        qg0_3 = qg1_2;

#line 339
        qb0_3 = qb1_2;

#line 339
        qa0_1 = qa1_0;

#line 339
        qr1_3 = qr0_2;

#line 339
        qg1_3 = qg0_2;

#line 339
        qb1_3 = qb0_2;

#line 339
        qa1_1 = qa0_0;

#line 339
    }
    else
    {

#line 339
        qr0_3 = qr0_2;

#line 339
        qg0_3 = qg0_2;

#line 339
        qb0_3 = qb0_2;

#line 339
        qa0_1 = qa0_0;

#line 339
        qr1_3 = qr1_2;

#line 339
        qg1_3 = qg1_2;

#line 339
        qb1_3 = qb1_2;

#line 339
        qa1_1 = qa1_0;

#line 339
    }

#line 346
    float4 c0_1 = float4(float(qr0_3.z), float(qg0_3.z), float(qb0_3.z), float(qa0_1.z));
    float4 c1_1 = float4(float(qr1_3.z), float(qg1_3.z), float(qb1_3.z), float(qa1_1.z));
    float4 dSpan_2 = (c1_1 - c0_1) * chW_3;
    float dLen2_2 = dot(dSpan_2, dSpan_2);

#line 349
    float _S20;
    if(dLen2_2 > 9.99999997475242708e-07f)
    {

#line 350
        _S20 = 1.0f / dLen2_2;

#line 350
    }
    else
    {

#line 350
        _S20 = 0.0f;

#line 350
    }


    resSq_0 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 353
    uint i_4 = 0U;

#line 353
    uint ws0_1 = 0U;

#line 353
    uint ws1_1 = 0U;
    for(;;)
    {

#line 354
        if(i_4 < 16U)
        {
        }
        else
        {

#line 354
            break;
        }
        uint q_1 = uint(clamp(round(clamp(dot((px_4[i_4] - c0_1) * chW_3, dSpan_2) * _S20, 0.0f, 1.0f) * 7.0f), 0.0f, 7.0f));


        float4 diff_1 = (px_4[i_4] - floor((c0_1 * (64.0f - ASTC_W3_0[q_1]) + c1_1 * ASTC_W3_0[q_1] + 32.0f) * 0.015625f)) * chW_3;
        resSq_0 = resSq_0 + diff_1 * diff_1;
        uint bitPos_0 = i_4 * 3U;
        if(bitPos_0 < 32U)
        {

#line 363
            uint ws0_2 = ws0_1 | (q_1 << bitPos_0);

#line 363
            uint ws1_2;
            if((bitPos_0 + 3U) > 32U)
            {

#line 364
                ws1_2 = ws1_1 | (q_1 >> (32U - bitPos_0));

#line 364
            }
            else
            {

#line 364
                ws1_2 = ws1_1;

#line 364
            }

#line 364
            ws0_1 = ws0_2;

#line 364
            ws1_1 = ws1_2;

#line 362
        }
        else
        {

#line 362
            ws1_1 = ws1_1 | (q_1 << (bitPos_0 - 32U));

#line 362
        }

#line 354
        i_4 = i_4 + 1U;

#line 354
    }

#line 371
    uint4 blk_3 = uint4(98396U, 0U, 0U, 0U);
    astc_pack_bise8_0(blk_3, 6U, qr0_3.x, qr0_3.y, qr1_3.x, qr1_3.y, qg0_3.x, qg0_3.y, qg1_3.x, qg1_3.y, qb0_3.x, qb0_3.y, qb1_3.x, qb1_3.y, qa0_1.x, qa0_1.y, qa1_1.x, qa1_1.y);


    blk_3[int(3)] = (blk_3[int(3)]) | (reversebits(ws0_1));
    blk_3[int(2)] = (blk_3[int(2)]) | (reversebits(ws1_1));

    AstcCand_0 outC_1;
    outC_1.bits_0 = blk_3;
    outC_1.err_0 = resSq_0.x + resSq_0.y + resSq_0.z + resSq_0.w;
    return outC_1;
}


#line 93
uint astc_unq48_0(uint trit_1, uint m4_2)
{

#line 93
    uint A_1;

    if((m4_2 & 1U) != 0U)
    {

#line 95
        A_1 = 511U;

#line 95
    }
    else
    {

#line 95
        A_1 = 0U;

#line 95
    }
    uint dcb_0 = (m4_2 >> 1U) & 7U;


    return (A_1 & 128U) | (((trit_1 * 22U + ((dcb_0 << 6U) | dcb_0)) ^ A_1) >> 2U);
}


#line 131
uint3 astc_quant48_0(float xf_1)
{

#line 132
    uint x_1 = uint(clamp(round(xf_1), 0.0f, 255.0f));

#line 132
    uint a_2;
    if(x_1 >= 128U)
    {

#line 133
        a_2 = 1U;

#line 133
    }
    else
    {

#line 133
        a_2 = 0U;

#line 133
    }

#line 133
    uint xFold_1;
    if(a_2 != 0U)
    {

#line 134
        xFold_1 = 255U - x_1;

#line 134
    }
    else
    {

#line 134
        xFold_1 = x_1;

#line 134
    }
    int _S21 = clamp(int(round(float(xFold_1) * 0.18548387289047241f)), int(0), int(23));

#line 135
    uint bestErr_1 = 9999U;

#line 135
    uint bestT_1 = 0U;

#line 135
    uint bestM_1 = 0U;

#line 135
    uint bestU_1 = 0U;

#line 135
    int d_3 = int(-1);

#line 141
    for(;;)
    {

#line 141
        if(d_3 <= int(1))
        {
        }
        else
        {

#line 141
            break;
        }
        uint _S22 = uint(clamp(_S21 + d_3, int(0), int(23)));

#line 143
        uint u_1 = _S22 / 3U;
        uint tr_1 = _S22 - u_1 * 3U;
        uint m_1 = (u_1 << 1U) | a_2;
        uint uq_1 = astc_unq48_0(tr_1, m_1);

#line 146
        uint e_1;
        if(uq_1 > x_1)
        {

#line 147
            e_1 = uq_1 - x_1;

#line 147
        }
        else
        {

#line 147
            e_1 = x_1 - uq_1;

#line 147
        }
        if(e_1 < bestErr_1)
        {

#line 148
            bestErr_1 = e_1;

#line 148
            bestT_1 = tr_1;

#line 148
            bestM_1 = m_1;

#line 148
            bestU_1 = uq_1;

#line 148
        }

#line 141
        d_3 = d_3 + int(1);

#line 141
    }

#line 155
    return uint3(bestT_1, bestM_1, bestU_1);
}


#line 385
AstcCand_0 astc_encode_rgba_4b_48_0(float4  px_5[int(16)], float4 ep0_3, float4 ep1_3, float4 chW_4)
{

#line 386
    uint3 qr0_4 = astc_quant48_0(ep0_3.x);

#line 386
    uint3 qr1_4 = astc_quant48_0(ep1_3.x);
    uint3 qg0_4 = astc_quant48_0(ep0_3.y);

#line 387
    uint3 qg1_4 = astc_quant48_0(ep1_3.y);
    uint3 qb0_4 = astc_quant48_0(ep0_3.z);

#line 388
    uint3 qb1_4 = astc_quant48_0(ep1_3.z);
    uint3 qa0_2 = astc_quant48_0(ep0_3.w);

#line 389
    uint3 qa1_2 = astc_quant48_0(ep1_3.w);

#line 389
    uint3 qr0_5;

#line 389
    uint3 qg0_5;

#line 389
    uint3 qb0_5;

#line 389
    uint3 qa0_3;

#line 389
    uint3 qr1_5;

#line 389
    uint3 qg1_5;

#line 389
    uint3 qb1_5;

#line 389
    uint3 qa1_3;

    if((qr0_4.z + qg0_4.z + qb0_4.z) > (qr1_4.z + qg1_4.z + qb1_4.z))
    {

#line 391
        qr0_5 = qr1_4;

#line 391
        qg0_5 = qg1_4;

#line 391
        qb0_5 = qb1_4;

#line 391
        qa0_3 = qa1_2;

#line 391
        qr1_5 = qr0_4;

#line 391
        qg1_5 = qg0_4;

#line 391
        qb1_5 = qb0_4;

#line 391
        qa1_3 = qa0_2;

#line 391
    }
    else
    {

#line 391
        qr0_5 = qr0_4;

#line 391
        qg0_5 = qg0_4;

#line 391
        qb0_5 = qb0_4;

#line 391
        qa0_3 = qa0_2;

#line 391
        qr1_5 = qr1_4;

#line 391
        qg1_5 = qg1_4;

#line 391
        qb1_5 = qb1_4;

#line 391
        qa1_3 = qa1_2;

#line 391
    }

#line 398
    float4 c0_2 = float4(float(qr0_5.z), float(qg0_5.z), float(qb0_5.z), float(qa0_3.z));
    float4 c1_2 = float4(float(qr1_5.z), float(qg1_5.z), float(qb1_5.z), float(qa1_3.z));
    float4 dSpan_3 = (c1_2 - c0_2) * chW_4;
    float dLen2_3 = dot(dSpan_3, dSpan_3);

#line 401
    float _S23;
    if(dLen2_3 > 9.99999997475242708e-07f)
    {

#line 402
        _S23 = 1.0f / dLen2_3;

#line 402
    }
    else
    {

#line 402
        _S23 = 0.0f;

#line 402
    }

#line 402
    uint i_5 = 0U;

#line 402
    float err_5 = 0.0f;

#line 402
    uint ws0_3 = 0U;

#line 402
    uint ws1_3 = 0U;



    for(;;)
    {

#line 406
        if(i_5 < 16U)
        {
        }
        else
        {

#line 406
            break;
        }
        uint q_2 = uint(clamp(round(clamp(dot((px_5[i_5] - c0_2) * chW_4, dSpan_3) * _S23, 0.0f, 1.0f) * 15.0f), 0.0f, 15.0f));


        float4 diff_2 = (px_5[i_5] - floor((c0_2 * (64.0f - ASTC_W4_0[q_2]) + c1_2 * ASTC_W4_0[q_2] + 32.0f) * 0.015625f)) * chW_4;
        float err_6 = err_5 + dot(diff_2, diff_2);
        if(i_5 < 8U)
        {

#line 413
            ws0_3 = ws0_3 | (q_2 << (i_5 * 4U));

#line 413
        }
        else
        {

#line 413
            ws1_3 = ws1_3 | (q_2 << ((i_5 - 8U) * 4U));

#line 413
        }

#line 406
        i_5 = i_5 + 1U;

#line 406
        err_5 = err_6;

#line 406
    }

#line 417
    uint4 blk_4 = uint4(98888U, 0U, 0U, 0U);
    astc_pack_bise8_0(blk_4, 4U, qr0_5.x, qr0_5.y, qr1_5.x, qr1_5.y, qg0_5.x, qg0_5.y, qg1_5.x, qg1_5.y, qb0_5.x, qb0_5.y, qb1_5.x, qb1_5.y, qa0_3.x, qa0_3.y, qa1_3.x, qa1_3.y);


    blk_4[int(3)] = (blk_4[int(3)]) | (reversebits(ws0_3));
    blk_4[int(2)] = (blk_4[int(2)]) | (reversebits(ws1_3));

    AstcCand_0 outC_2;
    outC_2.bits_0 = blk_4;
    outC_2.err_0 = err_5;
    return outC_2;
}


#line 437
float4 astc_set_ch_0(float4 v_1, uint ch_0, float val_2)
{

#line 438
    if(ch_0 == 0U)
    {

#line 438
        return float4(val_2, v_1.y, v_1.z, v_1.w);
    }

#line 439
    if(ch_0 == 1U)
    {

#line 439
        return float4(v_1.x, val_2, v_1.z, v_1.w);
    }

#line 440
    if(ch_0 == 2U)
    {

#line 440
        return float4(v_1.x, v_1.y, val_2, v_1.w);
    }

#line 441
    return float4(v_1.x, v_1.y, v_1.z, val_2);
}


#line 430
float astc_pick_ch_0(float4 v_2, uint ch_1)
{

#line 431
    if(ch_1 == 0U)
    {

#line 431
        return v_2.x;
    }

#line 432
    if(ch_1 == 1U)
    {

#line 432
        return v_2.y;
    }

#line 433
    if(ch_1 == 2U)
    {

#line 433
        return v_2.z;
    }

#line 434
    return v_2.w;
}


#line 445
AstcCand_0 astc_encode_dual_2b_48_0(float4  px_6[int(16)], uint ccs_0, float4 chW_5)
{

#line 445
    float4 acc_2;


    float4 p0W_0 = astc_set_ch_0(chW_5, ccs_0, 0.0f);
    float4 _S24 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float4 _S25 = float4(255.0f, 255.0f, 255.0f, 255.0f);

#line 450
    float sMin_0 = 255.0f;

#line 450
    float sMax_0 = 0.0f;

#line 450
    float4 cMin_1 = _S25;

#line 450
    float4 cMax_1 = _S24;

#line 450
    uint i_6 = 0U;

#line 450
    float4 mu_3 = _S24;

    for(;;)
    {

#line 452
        if(i_6 < 16U)
        {
        }
        else
        {

#line 452
            break;
        }

#line 453
        float s_0 = astc_pick_ch_0(px_6[i_6], ccs_0);
        float _S26 = min(sMin_0, s_0);
        float _S27 = max(sMax_0, s_0);
        float4 mu_4 = mu_3 + px_6[i_6];
        float4 _S28 = min(cMin_1, px_6[i_6]);
        float4 _S29 = max(cMax_1, px_6[i_6]);

#line 452
        uint _S30 = i_6 + 1U;

#line 452
        sMin_0 = _S26;

#line 452
        sMax_0 = _S27;

#line 452
        cMin_1 = _S28;

#line 452
        cMax_1 = _S29;

#line 452
        i_6 = _S30;

#line 452
        mu_3 = mu_4;

#line 452
    }

#line 460
    float4 mu_5 = mu_3 * 0.0625f;

    float4 dir_2 = (cMax_1 - cMin_1) * p0W_0;

#line 462
    float4 dir_3;
    if((dot(dir_2, dir_2)) < 9.99999997475242708e-07f)
    {

#line 463
        dir_3 = astc_set_ch_0(float4(1.0f, 1.0f, 1.0f, 1.0f), ccs_0, 0.0f);

#line 463
    }
    else
    {

#line 463
        dir_3 = dir_2;

#line 463
    }

#line 463
    dir_3 = normalize(dir_3);

#line 463
    uint it_1 = 0U;

    for(;;)
    {

#line 465
        if(it_1 < 2U)
        {
        }
        else
        {

#line 465
            break;
        }

#line 465
        i_6 = 0U;

#line 465
        acc_2 = _S24;

        for(;;)
        {

#line 467
            if(i_6 < 16U)
            {
            }
            else
            {

#line 467
                break;
            }

#line 468
            float4 d_4 = (px_6[i_6] - mu_5) * p0W_0;
            float4 acc_3 = acc_2 + d_4 * dot(d_4, dir_3);

#line 467
            i_6 = i_6 + 1U;

#line 467
            acc_2 = acc_3;

#line 467
        }



        float l2_1 = dot(acc_2, acc_2);
        if(l2_1 > 9.99999997475242708e-07f)
        {

#line 472
            dir_3 = acc_2 * rsqrt(l2_1);

#line 472
        }

#line 465
        it_1 = it_1 + 1U;

#line 465
    }

#line 465
    float tMin_1 = 1.0e+09f;

#line 465
    float tMax_1 = -1.0e+09f;

#line 465
    i_6 = 0U;

#line 475
    for(;;)
    {

#line 475
        if(i_6 < 16U)
        {
        }
        else
        {

#line 475
            break;
        }

#line 476
        float t_1 = dot((px_6[i_6] - mu_5) * p0W_0, dir_3);
        float _S31 = min(tMin_1, t_1);
        float _S32 = max(tMax_1, t_1);

#line 475
        uint _S33 = i_6 + 1U;

#line 475
        tMin_1 = _S31;

#line 475
        tMax_1 = _S32;

#line 475
        i_6 = _S33;

#line 475
    }

#line 480
    float4 invW_1 = float4(1.0f, 1.0f, 1.0f, 1.0f) / max(p0W_0, float4(0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f));
    float4 ep0_4 = clamp(mu_5 + dir_3 * tMin_1 * invW_1, _S24, _S25);
    float4 ep1_4 = clamp(mu_5 + dir_3 * tMax_1 * invW_1, _S24, _S25);


    float4 dRef_0 = (ep1_4 - ep0_4) * p0W_0;
    float dRef2_0 = dot(dRef_0, dRef_0);

#line 486
    float err_7;

#line 486
    float4 ep0_5;

#line 486
    float4 ep1_5;
    if(dRef2_0 > 0.00009999999747379f)
    {


        float _S34 = 1.0f / dRef2_0;

#line 491
        i_6 = 0U;

#line 491
        err_7 = 0.0f;

#line 491
        float a01_2 = 0.0f;

#line 491
        float a11_2 = 0.0f;

#line 491
        acc_2 = _S24;

#line 491
        float4 b1_2 = _S24;
        for(;;)
        {

#line 492
            if(i_6 < 16U)
            {
            }
            else
            {

#line 492
                break;
            }

            float w1_1 = ASTC_W2_0[uint(clamp(round(clamp(dot((px_6[i_6] - ep0_4) * p0W_0, dRef_0) * _S34, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f))] * 0.015625f;
            float w0_1 = 1.0f - w1_1;
            float a00_2 = err_7 + w0_1 * w0_1;

#line 497
            float a01_3 = a01_2 + w0_1 * w1_1;

#line 497
            float a11_3 = a11_2 + w1_1 * w1_1;
            float4 b0_1 = acc_2 + px_6[i_6] * w0_1;

#line 498
            float4 b1_3 = b1_2 + px_6[i_6] * w1_1;

#line 492
            i_6 = i_6 + 1U;

#line 492
            err_7 = a00_2;

#line 492
            a01_2 = a01_3;

#line 492
            a11_2 = a11_3;

#line 492
            acc_2 = b0_1;

#line 492
            b1_2 = b1_3;

#line 492
        }

#line 500
        float det_1 = err_7 * a11_2 - a01_2 * a01_2;
        if(det_1 > 0.00009999999747379f)
        {

#line 502
            float invD_1 = 1.0f / det_1;

            float4 _S35 = clamp((b1_2 * err_7 - acc_2 * a01_2) * invD_1, _S24, _S25);

#line 504
            ep0_5 = clamp((acc_2 * a11_2 - b1_2 * a01_2) * invD_1, _S24, _S25);

#line 504
            ep1_5 = _S35;

#line 501
        }
        else
        {

#line 501
            ep0_5 = ep0_4;

#line 501
            ep1_5 = ep1_4;

#line 501
        }

#line 487
    }
    else
    {

#line 487
        ep0_5 = ep0_4;

#line 487
        ep1_5 = ep1_4;

#line 487
    }

#line 507
    float4 ep0_6 = astc_set_ch_0(ep0_5, ccs_0, sMin_0);
    float4 ep1_6 = astc_set_ch_0(ep1_5, ccs_0, sMax_0);

    uint3 qr0_6 = astc_quant48_0(ep0_6.x);

#line 510
    uint3 qr1_6 = astc_quant48_0(ep1_6.x);
    uint3 qg0_6 = astc_quant48_0(ep0_6.y);

#line 511
    uint3 qg1_6 = astc_quant48_0(ep1_6.y);
    uint3 qb0_6 = astc_quant48_0(ep0_6.z);

#line 512
    uint3 qb1_6 = astc_quant48_0(ep1_6.z);
    uint3 qa0_4 = astc_quant48_0(ep0_6.w);

#line 513
    uint3 qa1_4 = astc_quant48_0(ep1_6.w);

#line 513
    uint3 qr0_7;

#line 513
    uint3 qg0_7;

#line 513
    uint3 qb0_7;

#line 513
    uint3 qa0_5;

#line 513
    uint3 qr1_7;

#line 513
    uint3 qg1_7;

#line 513
    uint3 qb1_7;

#line 513
    uint3 qa1_5;

    if((qr0_6.z + qg0_6.z + qb0_6.z) > (qr1_6.z + qg1_6.z + qb1_6.z))
    {

#line 515
        qr0_7 = qr1_6;

#line 515
        qg0_7 = qg1_6;

#line 515
        qb0_7 = qb1_6;

#line 515
        qa0_5 = qa1_4;

#line 515
        qr1_7 = qr0_6;

#line 515
        qg1_7 = qg0_6;

#line 515
        qb1_7 = qb0_6;

#line 515
        qa1_5 = qa0_4;

#line 515
    }
    else
    {

#line 515
        qr0_7 = qr0_6;

#line 515
        qg0_7 = qg0_6;

#line 515
        qb0_7 = qb0_6;

#line 515
        qa0_5 = qa0_4;

#line 515
        qr1_7 = qr1_6;

#line 515
        qg1_7 = qg1_6;

#line 515
        qb1_7 = qb1_6;

#line 515
        qa1_5 = qa1_4;

#line 515
    }

#line 522
    float4 c0_3 = float4(float(qr0_7.z), float(qg0_7.z), float(qb0_7.z), float(qa0_5.z));
    float4 c1_3 = float4(float(qr1_7.z), float(qg1_7.z), float(qb1_7.z), float(qa1_5.z));
    float4 dSpan0_0 = (c1_3 - c0_3) * p0W_0;
    float dLen0_0 = dot(dSpan0_0, dSpan0_0);
    if(dLen0_0 > 9.99999997475242708e-07f)
    {

#line 526
        sMin_0 = 1.0f / dLen0_0;

#line 526
    }
    else
    {

#line 526
        sMin_0 = 0.0f;

#line 526
    }

    float s0_0 = astc_pick_ch_0(c0_3, ccs_0);
    float s1_0 = astc_pick_ch_0(c1_3, ccs_0);
    float _S36 = astc_pick_ch_0(chW_5, ccs_0);
    float sSpan_0 = s1_0 - s0_0;
    if((abs(sSpan_0)) > 0.00009999999747379f)
    {

#line 532
        sMax_0 = 1.0f / sSpan_0;

#line 532
    }
    else
    {

#line 532
        sMax_0 = 0.0f;

#line 532
    }

#line 532
    i_6 = 0U;

#line 532
    err_7 = 0.0f;

#line 532
    uint ws0_4 = 0U;

#line 532
    uint ws1_4 = 0U;



    for(;;)
    {

#line 536
        if(i_6 < 16U)
        {
        }
        else
        {

#line 536
            break;
        }
        uint q0_0 = uint(clamp(round(clamp(dot((px_6[i_6] - c0_3) * p0W_0, dSpan0_0) * sMin_0, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f));


        float4 diff0_0 = (px_6[i_6] - floor((c0_3 * (64.0f - ASTC_W2_0[q0_0]) + c1_3 * ASTC_W2_0[q0_0] + 32.0f) * 0.015625f)) * p0W_0;

        float sv_0 = astc_pick_ch_0(px_6[i_6], ccs_0);

        uint q1_0 = uint(clamp(round(clamp((sv_0 - s0_0) * sMax_0, 0.0f, 1.0f) * 3.0f), 0.0f, 3.0f));


        float ds_0 = (sv_0 - floor((s0_0 * (64.0f - ASTC_W2_0[q1_0]) + s1_0 * ASTC_W2_0[q1_0] + 32.0f) * 0.015625f)) * _S36;

        float err_8 = err_7 + (dot(diff0_0, diff0_0) + ds_0 * ds_0);
        uint pair4_0 = q0_0 | (q1_0 << 2U);
        if(i_6 < 8U)
        {

#line 552
            ws0_4 = ws0_4 | (pair4_0 << (i_6 * 4U));

#line 552
        }
        else
        {

#line 552
            ws1_4 = ws1_4 | (pair4_0 << ((i_6 - 8U) * 4U));

#line 552
        }

#line 536
        i_6 = i_6 + 1U;

#line 536
        err_7 = err_8;

#line 536
    }

#line 557
    uint4 blk_5 = uint4(99400U, (ccs_0 & 3U) << 30U, 0U, 0U);
    astc_pack_bise8_0(blk_5, 4U, qr0_7.x, qr0_7.y, qr1_7.x, qr1_7.y, qg0_7.x, qg0_7.y, qg1_7.x, qg1_7.y, qb0_7.x, qb0_7.y, qb1_7.x, qb1_7.y, qa0_5.x, qa0_5.y, qa1_5.x, qa1_5.y);


    blk_5[int(3)] = (blk_5[int(3)]) | (reversebits(ws0_4));
    blk_5[int(2)] = (blk_5[int(2)]) | (reversebits(ws1_4));

    AstcCand_0 outC_3;
    outC_3.bits_0 = blk_5;
    outC_3.err_0 = err_7;
    return outC_3;
}


#line 582
uint4 astc_encode_block_0(float4  px_7[int(16)], float4 chW_6, bool tryDualA_0, bool tryDualB_0)
{

#line 583
    AstcCand_0 best_0 = astc_encode_void_extent_0(px_7, chW_6);
    if((best_0.err_0) <= 0.00009999999747379f)
    {

#line 584
        return best_0.bits_0;
    }

#line 584
    float minA_0 = 255.0f;

#line 584
    float maxA_0 = 0.0f;

#line 584
    uint i_7 = 0U;


    for(;;)
    {

#line 587
        if(i_7 < 16U)
        {
        }
        else
        {

#line 587
            break;
        }

#line 588
        float _S37 = px_7[i_7].w;

#line 588
        float _S38 = min(minA_0, _S37);
        float _S39 = max(maxA_0, _S37);

#line 587
        uint _S40 = i_7 + 1U;

#line 587
        minA_0 = _S38;

#line 587
        maxA_0 = _S39;

#line 587
        i_7 = _S40;

#line 587
    }

#line 592
    float4 ep0_7;

#line 592
    float4 ep1_7;
    astc_pca_endpoints4_0(px_7, chW_6, ep0_7, ep1_7);
    float4 resSq_1 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 594
    bool _S41;

    if(minA_0 >= 254.5f)
    {

#line 596
        _S41 = maxA_0 >= 254.5f;

#line 596
    }
    else
    {

#line 596
        _S41 = false;

#line 596
    }

#line 596
    AstcCand_0 best_1;

#line 596
    if(_S41)
    {

#line 597
        AstcCand_0 c1_4 = astc_encode_rgb_4b_192_0(px_7, ep0_7, ep1_7, chW_6);
        if((c1_4.err_0) < (best_0.err_0))
        {

#line 598
            best_1 = c1_4;

#line 598
        }
        else
        {

#line 598
            best_1 = best_0;

#line 598
        }

#line 596
    }
    else
    {

        AstcCand_0 c2_0 = astc_encode_rgba_3b_192_0(px_7, ep0_7, ep1_7, chW_6, resSq_1);
        if((c2_0.err_0) < (best_0.err_0))
        {

#line 601
            best_1 = c2_0;

#line 601
        }
        else
        {

#line 601
            best_1 = best_0;

#line 601
        }
        AstcCand_0 c3_0 = astc_encode_rgba_4b_48_0(px_7, ep0_7, ep1_7, chW_6);
        if((c3_0.err_0) < (best_1.err_0))
        {

#line 603
            best_1 = c3_0;

#line 603
        }

#line 596
    }

#line 606
    if(tryDualA_0)
    {

#line 606
        _S41 = true;

#line 606
    }
    else
    {

#line 606
        _S41 = tryDualB_0;

#line 606
    }

#line 606
    if(_S41)
    {

#line 606
        uint ccs_1;

        if(tryDualB_0)
        {

            float bestR_0 = resSq_1.w;

#line 611
            float bestR_1;

            if((resSq_1.x) > bestR_0)
            {

#line 613
                bestR_1 = resSq_1.x;

#line 613
                ccs_1 = 0U;

#line 613
            }
            else
            {

#line 613
                bestR_1 = bestR_0;

#line 613
                ccs_1 = 3U;

#line 613
            }
            if((resSq_1.y) > bestR_1)
            {

#line 614
                bestR_1 = resSq_1.y;

#line 614
                ccs_1 = 1U;

#line 614
            }
            if((resSq_1.z) > bestR_1)
            {

#line 615
                ccs_1 = 2U;

#line 615
            }

#line 608
        }
        else
        {

#line 608
            ccs_1 = 3U;

#line 608
        }

#line 617
        AstcCand_0 d_5 = astc_encode_dual_2b_48_0(px_7, ccs_1, chW_6);
        if((d_5.err_0) < (best_1.err_0))
        {

#line 618
            best_1 = d_5;

#line 618
        }

#line 606
    }

#line 620
    return best_1.bits_0;
}



[numthreads(8, 8, 1)]
void cs_encode_astc_pair(uint3 gid_0 : SV_DispatchThreadID)
{

#line 626
    uint srcW_0 = u_astc_0.dims_0.x;
    uint srcH_0 = u_astc_0.dims_0.y;

    uint _S42 = max((srcH_0 + 3U) >> 2U, 1U);

#line 629
    bool tex0DualA_0;
    if((gid_0.x) >= (max((srcW_0 + 3U) >> 2U, 1U)))
    {

#line 630
        tex0DualA_0 = true;

#line 630
    }
    else
    {

#line 630
        tex0DualA_0 = (gid_0.y) >= _S42;

#line 630
    }

#line 630
    if(tex0DualA_0)
    {

#line 630
        return;
    }
    uint flags_0 = u_astc_0.dims_0.w;
    bool skipTex0_0 = (flags_0 & 4U) != 0U;
    bool skipTex1_0 = (flags_0 & 8U) != 0U;
    if(skipTex0_0)
    {

#line 635
        tex0DualA_0 = skipTex1_0;

#line 635
    }
    else
    {

#line 635
        tex0DualA_0 = false;

#line 635
    }

#line 635
    if(tex0DualA_0)
    {

#line 635
        return;
    }
    int2 _S43 = int2(int(srcW_0) - int(1), int(srcH_0) - int(1));
    int2 _S44 = int2(gid_0.xy * 4U);
    uint outIdx_0 = gid_0.y * u_astc_0.dims_0.z + gid_0.x;
    bool uniW_0 = (flags_0 & 16U) != 0U;

#line 640
    uint dy_0;

#line 640
    uint dx_0;

#line 640
    float4 w1_2;

    if(!skipTex0_0)
    {

#line 643
        float4  px0_0[int(16)];

#line 643
        dy_0 = 0U;
        for(;;)
        {

#line 644
            if(dy_0 < 4U)
            {
            }
            else
            {

#line 644
                break;
            }

#line 644
            dx_0 = 0U;
            for(;;)
            {

#line 645
                if(dx_0 < 4U)
                {
                }
                else
                {

#line 645
                    break;
                }
                px0_0[dy_0 * 4U + dx_0] = round(clamp(src0_0.Load(int3(min(_S44 + int2(int(dx_0), int(dy_0)), _S43), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);

#line 645
                dx_0 = dx_0 + 1U;

#line 645
            }

#line 644
            dy_0 = dy_0 + 1U;

#line 644
        }

#line 650
        if((flags_0 & 128U) != 0U)
        {

#line 650
            astc_sign_align_aniso_block_0(px0_0);

#line 650
        }
        bool _S45 = (flags_0 & 32U) != 0U;

#line 651
        if(_S45)
        {

#line 651
            tex0DualA_0 = true;

#line 651
        }
        else
        {

#line 651
            tex0DualA_0 = !uniW_0;

#line 651
        }
        if(uniW_0)
        {

#line 652
            w1_2 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 652
        }
        else
        {

#line 652
            if(_S45)
            {

#line 652
                w1_2 = float4(1.0f, 1.25f, 0.85000002384185791f, 2.20000004768371582f);

#line 652
            }
            else
            {

#line 652
                w1_2 = float4(1.0f, 1.25f, 0.85000002384185791f, 1.14999997615814209f);

#line 652
            }

#line 652
        }
        astcOut0_0[outIdx_0] = astc_encode_block_0(px0_0, w1_2, tex0DualA_0, false);

#line 642
    }

#line 656
    if(!skipTex1_0)
    {

#line 657
        float4  px1_0[int(16)];

#line 657
        dy_0 = 0U;
        for(;;)
        {

#line 658
            if(dy_0 < 4U)
            {
            }
            else
            {

#line 658
                break;
            }

#line 658
            dx_0 = 0U;
            for(;;)
            {

#line 659
                if(dx_0 < 4U)
                {
                }
                else
                {

#line 659
                    break;
                }
                px1_0[dy_0 * 4U + dx_0] = round(clamp(src1_0.Load(int3(min(_S44 + int2(int(dx_0), int(dy_0)), _S43), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);

#line 659
                dx_0 = dx_0 + 1U;

#line 659
            }

#line 658
            dy_0 = dy_0 + 1U;

#line 658
        }

#line 664
        if((flags_0 & 64U) != 0U)
        {

#line 664
            astc_sign_align_aniso_block_0(px1_0);

#line 664
        }
        bool dual1_0 = (flags_0 & 1U) != 0U;
        if(uniW_0)
        {

#line 666
            w1_2 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 666
        }
        else
        {

#line 666
            w1_2 = float4(1.45000004768371582f, 1.45000004768371582f, 1.0f, 0.85000002384185791f);

#line 666
        }
        astcOut1_0[outIdx_0] = astc_encode_block_0(px1_0, w1_2, dual1_0, dual1_0);

#line 656
    }

#line 669
    return;
}

