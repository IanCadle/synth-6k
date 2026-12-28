#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 8 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn.slang"
struct BcnCfg_0
{
    uint4 dims_0;
    float4 meta_0;
};




cbuffer u_bcn_0 : register(b0)
{
    BcnCfg_0 u_bcn_0;
}

#line 19
Texture2D<float4 > src1_0 : register(t1);


RWStructuredBuffer<uint4 > bcOut0_0 : register(u2);


#line 18
Texture2D<float4 > src0_0 : register(t0);




RWStructuredBuffer<uint4 > bcOut1_0 : register(u3);


#line 53 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_bcn_common.slang"
static const float  W3_F_0[8L] = { 0.0f, 9.0f, 18.0f, 27.0f, 37.0f, 46.0f, 55.0f, 64.0f };
static const float  W2_F_0[4L] = { 0.0f, 21.0f, 43.0f, 64.0f };

#line 49
static const float  W4_F_0[16L] = { 0.0f, 4.0f, 9.0f, 13.0f, 17.0f, 21.0f, 26.0f, 30.0f, 34.0f, 38.0f, 43.0f, 47.0f, 51.0f, 55.0f, 60.0f, 64.0f };

#line 30
void or_word_0(inout uint4 w_0, uint idx_0, uint val_0)
{

#line 31
    if(idx_0 == 0U)
    {

#line 31
        w_0[int(0)] = (w_0[int(0)]) | val_0;

#line 31
    }
    else
    {

#line 32
        if(idx_0 == 1U)
        {

#line 32
            w_0[1L] = (w_0[1L]) | val_0;

#line 32
        }
        else
        {

#line 33
            if(idx_0 == 2U)
            {

#line 33
                w_0[2L] = (w_0[2L]) | val_0;

#line 33
            }
            else
            {

#line 34
                w_0[3L] = (w_0[3L]) | val_0;

#line 33
            }

#line 32
        }

#line 31
    }



    return;
}


#line 37
void put_bits_0(inout uint4 w_1, inout uint pos_0, uint val_1, uint nbits_0)
{

#line 38
    uint wi_0 = pos_0 >> 5U;
    uint bo_0 = pos_0 & 31U;

    uint v_0 = val_1 & ((1U << nbits_0) - 1U);
    or_word_0(w_1, wi_0, v_0 << bo_0);
    if((bo_0 + nbits_0) > 32U)
    {

#line 44
        or_word_0(w_1, wi_0 + 1U, v_0 >> (32U - bo_0));

#line 43
    }


    pos_0 = pos_0 + nbits_0;
    return;
}


#line 574
uint2 encode_bc4_channel_0(float  vals_0[16L])
{

#line 574
    float vMin_0 = 255.0f;

#line 574
    float vMax_0 = 0.0f;

#line 574
    uint i_0 = 0U;


    for(;;)
    {

#line 577
        if(i_0 < 16U)
        {
        }
        else
        {

#line 577
            break;
        }

#line 578
        float _S1 = min(vMin_0, vals_0[i_0]);
        float _S2 = max(vMax_0, vals_0[i_0]);

#line 577
        uint _S3 = i_0 + 1U;

#line 577
        vMin_0 = _S1;

#line 577
        vMax_0 = _S2;

#line 577
        i_0 = _S3;

#line 577
    }



    uint e0_0 = uint(clamp(round(vMax_0), 0.0f, 255.0f));
    uint e1_0 = uint(clamp(round(vMin_0), 0.0f, 255.0f));
    if(e0_0 == e1_0)
    {

#line 584
        return uint2(e0_0 | (e1_0 << 8U), 0U);
    }
    float f0_0 = float(e0_0);
    float f1_0 = float(e1_0);
    float  _S4[8L] = { f0_0, f1_0, floor((6.0f * f0_0 + f1_0 + 3.5f) / 7.0f), floor((5.0f * f0_0 + 2.0f * f1_0 + 3.5f) / 7.0f), floor((4.0f * f0_0 + 3.0f * f1_0 + 3.5f) / 7.0f), floor((3.0f * f0_0 + 4.0f * f1_0 + 3.5f) / 7.0f), floor((2.0f * f0_0 + 5.0f * f1_0 + 3.5f) / 7.0f), floor((f0_0 + 6.0f * f1_0 + 3.5f) / 7.0f) };

#line 597
    uint4 bits_0 = uint4(0U, 0U, 0U, 0U);
    uint pos_1 = 0U;
    put_bits_0(bits_0, pos_1, e0_0, 8U);
    put_bits_0(bits_0, pos_1, e1_0, 8U);

#line 600
    i_0 = 0U;
    for(;;)
    {

#line 601
        if(i_0 < 16U)
        {
        }
        else
        {

#line 601
            break;
        }

#line 601
        float bestE_0 = 1.00000001504746622e+30f;

#line 601
        uint bestK_0 = 0U;

#line 601
        uint k_0 = 0U;


        for(;;)
        {

#line 604
            if(k_0 < 8U)
            {
            }
            else
            {

#line 604
                break;
            }

#line 605
            float d_0 = vals_0[i_0] - _S4[k_0];
            float e_0 = d_0 * d_0;
            if(e_0 < bestE_0)
            {

#line 607
                bestE_0 = e_0;

#line 607
                bestK_0 = k_0;

#line 607
            }

#line 604
            k_0 = k_0 + 1U;

#line 604
        }

#line 609
        put_bits_0(bits_0, pos_1, bestK_0, 3U);

#line 601
        i_0 = i_0 + 1U;

#line 601
    }

#line 611
    return uint2(bits_0.x, bits_0.y);
}


#line 56
struct Bc7Cand_0
{
    uint4 bits_1;
    float err_0;
};

Bc7Cand_0 encode_bc7_mode6_0(float4  px_0[16L], float4 chW_0)
{

#line 62
    float4 acc_0;

#line 62
    uint qLo_0;
    float4 _S5 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float4 _S6 = float4(255.0f, 255.0f, 255.0f, 255.0f);

#line 64
    float4 cMin_0 = _S6;

#line 64
    float4 cMax_0 = _S5;

#line 64
    uint i_1 = 0U;

#line 64
    float4 mu_0 = _S5;

    for(;;)
    {

#line 66
        if(i_1 < 16U)
        {
        }
        else
        {

#line 66
            break;
        }

#line 67
        float4 mu_1 = mu_0 + px_0[i_1];
        float4 _S7 = min(cMin_0, px_0[i_1]);
        float4 _S8 = max(cMax_0, px_0[i_1]);

#line 66
        uint _S9 = i_1 + 1U;

#line 66
        cMin_0 = _S7;

#line 66
        cMax_0 = _S8;

#line 66
        i_1 = _S9;

#line 66
        mu_0 = mu_1;

#line 66
    }

#line 71
    float4 mu_2 = mu_0 * 0.0625f;

    float4 dir_0 = (cMax_0 - cMin_0) * chW_0;

#line 73
    float4 dir_1;
    if((dot(dir_0, dir_0)) < 9.99999997475242708e-07f)
    {

#line 74
        dir_1 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 74
    }
    else
    {

#line 74
        dir_1 = dir_0;

#line 74
    }

#line 74
    dir_1 = normalize(dir_1);

#line 74
    uint it_0 = 0U;

    for(;;)
    {

#line 76
        if(it_0 < 3U)
        {
        }
        else
        {

#line 76
            break;
        }

#line 76
        i_1 = 0U;

#line 76
        acc_0 = _S5;

        for(;;)
        {

#line 78
            if(i_1 < 16U)
            {
            }
            else
            {

#line 78
                break;
            }

#line 79
            float4 d_1 = (px_0[i_1] - mu_2) * chW_0;
            float4 acc_1 = acc_0 + d_1 * dot(d_1, dir_1);

#line 78
            i_1 = i_1 + 1U;

#line 78
            acc_0 = acc_1;

#line 78
        }



        float l2_0 = dot(acc_0, acc_0);
        if(l2_0 > 9.99999997475242708e-07f)
        {

#line 83
            dir_1 = acc_0 * rsqrt(l2_0);

#line 83
        }

#line 76
        it_0 = it_0 + 1U;

#line 76
    }

#line 76
    float tMin_0 = 1.0e+09f;

#line 76
    float tMax_0 = -1.0e+09f;

#line 76
    i_1 = 0U;

#line 88
    for(;;)
    {

#line 88
        if(i_1 < 16U)
        {
        }
        else
        {

#line 88
            break;
        }

#line 89
        float t_0 = dot((px_0[i_1] - mu_2) * chW_0, dir_1);
        float _S10 = min(tMin_0, t_0);
        float _S11 = max(tMax_0, t_0);

#line 88
        uint _S12 = i_1 + 1U;

#line 88
        tMin_0 = _S10;

#line 88
        tMax_0 = _S11;

#line 88
        i_1 = _S12;

#line 88
    }

#line 93
    float4 invW_0 = float4(1.0f, 1.0f, 1.0f, 1.0f) / max(chW_0, float4(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float4 ep0_0 = clamp(mu_2 + dir_1 * tMin_0 * invW_0, _S5, _S6);
    float4 ep1_0 = clamp(mu_2 + dir_1 * tMax_0 * invW_0, _S5, _S6);

    float4 dSpan_0 = (ep1_0 - ep0_0) * chW_0;
    float dLen2_0 = dot(dSpan_0, dSpan_0);

#line 98
    float4 ep0_1;

#line 98
    float4 ep1_1;

#line 98
    float bestErr_0;

#line 98
    float totErr_0;

#line 98
    float u_0;
    if(dLen2_0 > 9.9999997473787516e-05f)
    {

#line 99
        i_1 = 0U;

#line 99
        bestErr_0 = 0.0f;

#line 99
        totErr_0 = 0.0f;

#line 99
        u_0 = 0.0f;

#line 99
        acc_0 = _S5;

#line 99
        float4 b1_0 = _S5;



        for(;;)
        {

#line 103
            if(i_1 < 16U)
            {
            }
            else
            {

#line 103
                break;
            }

            float w_2 = W4_F_0[uint(round(clamp(dot((px_0[i_1] - ep0_0) * chW_0, dSpan_0) / dLen2_0, 0.0f, 1.0f) * 15.0f))] * 0.015625f;
            float omw_0 = 1.0f - w_2;
            float a00_0 = bestErr_0 + omw_0 * omw_0;
            float a01_0 = totErr_0 + omw_0 * w_2;
            float a11_0 = u_0 + w_2 * w_2;
            float4 b0_0 = acc_0 + omw_0 * px_0[i_1];
            float4 b1_1 = b1_0 + w_2 * px_0[i_1];

#line 103
            i_1 = i_1 + 1U;

#line 103
            bestErr_0 = a00_0;

#line 103
            totErr_0 = a01_0;

#line 103
            u_0 = a11_0;

#line 103
            acc_0 = b0_0;

#line 103
            b1_0 = b1_1;

#line 103
        }

#line 114
        float det_0 = bestErr_0 * u_0 - totErr_0 * totErr_0;
        if(det_0 > 9.9999997473787516e-05f)
        {

#line 116
            float invD_0 = 1.0f / det_0;

            float4 _S13 = clamp((bestErr_0 * b1_0 - totErr_0 * acc_0) * invD_0, _S5, _S6);

#line 118
            ep0_1 = clamp((u_0 * acc_0 - totErr_0 * b1_0) * invD_0, _S5, _S6);

#line 118
            ep1_1 = _S13;

#line 115
        }
        else
        {

#line 115
            ep0_1 = ep0_0;

#line 115
            ep1_1 = ep1_0;

#line 115
        }

#line 99
    }
    else
    {

#line 99
        ep0_1 = ep0_0;

#line 99
        ep1_1 = ep1_0;

#line 99
    }

#line 123
    uint4 _S14 = uint4(0U, 0U, 0U, 0U);



    uint  bestIdx_0[16L];

#line 127
    i_1 = 0U;
    for(;;)
    {

#line 128
        if(i_1 < 16U)
        {
        }
        else
        {

#line 128
            break;
        }

#line 128
        bestIdx_0[i_1] = 0U;

#line 128
        i_1 = i_1 + 1U;

#line 128
    }

#line 128
    bestErr_0 = 1.00000001504746622e+30f;

#line 128
    uint4 bestE0_0 = _S14;

#line 128
    uint4 bestE1_0 = _S14;

#line 128
    uint bestP0_0 = 0U;

#line 128
    uint bestP1_0 = 0U;

#line 128
    uint pBits_0 = 0U;

    for(;;)
    {

#line 130
        if(pBits_0 < 4U)
        {
        }
        else
        {

#line 130
            break;
        }

#line 131
        uint p0_0 = pBits_0 & 1U;
        uint p1_0 = (pBits_0 >> 1U) & 1U;
        float4 _S15 = float4(127.0f, 127.0f, 127.0f, 127.0f);

#line 133
        uint4 _S16 = uint4(clamp(floor((ep0_1 - float(p0_0)) * 0.5f + 0.5f), _S5, _S15));
        uint4 _S17 = uint4(clamp(floor((ep1_1 - float(p1_0)) * 0.5f + 0.5f), _S5, _S15));
        float4 _S18 = float4((_S16 << 1U) | p0_0);
        float4 _S19 = float4((_S17 << 1U) | p1_0);
        float4 span_0 = (_S19 - _S18) * chW_0;
        float _S20 = dot(span_0, span_0);

        uint  curIdx_0[16L];

#line 140
        i_1 = 0U;

#line 140
        totErr_0 = 0.0f;
        for(;;)
        {

#line 141
            if(i_1 < 16U)
            {
            }
            else
            {

#line 141
                break;
            }

#line 142
            if(_S20 > 9.9999997473787516e-05f)
            {

#line 142
                u_0 = clamp(dot((px_0[i_1] - _S18) * chW_0, span_0) / _S20, 0.0f, 1.0f);

#line 142
            }
            else
            {

#line 142
                u_0 = 0.0f;

#line 142
            }
            uint _S21 = min(uint(floor(u_0 * 15.0f + 0.5f)), 15U);


            if(_S21 > 0U)
            {

#line 146
                qLo_0 = _S21 - 1U;

#line 146
            }
            else
            {

#line 146
                qLo_0 = 0U;

#line 146
            }
            if(_S21 < 15U)
            {

#line 147
                it_0 = _S21 + 1U;

#line 147
            }
            else
            {

#line 147
                it_0 = 15U;

#line 147
            }

#line 147
            float eBest_0 = 1.00000001504746622e+30f;

#line 147
            uint qBest_0 = _S21;

#line 147
            uint qc_0 = qLo_0;
            for(;;)
            {

#line 148
                if(qc_0 <= it_0)
                {
                }
                else
                {

#line 148
                    break;
                }

                float4 diff_0 = (px_0[i_1] - floor(((64.0f - W4_F_0[qc_0]) * _S18 + W4_F_0[qc_0] * _S19 + 32.0f) * 0.015625f)) * chW_0;
                float err_1 = dot(diff_0, diff_0);
                if(err_1 < eBest_0)
                {

#line 153
                    eBest_0 = err_1;

#line 153
                    qBest_0 = qc_0;

#line 153
                }

#line 148
                qc_0 = qc_0 + 1U;

#line 148
            }

#line 155
            curIdx_0[i_1] = qBest_0;
            float totErr_1 = totErr_0 + eBest_0;

#line 141
            i_1 = i_1 + 1U;

#line 141
            totErr_0 = totErr_1;

#line 141
        }

#line 158
        if(totErr_0 < bestErr_0)
        {

#line 158
            qLo_0 = 0U;

#line 164
            for(;;)
            {

#line 164
                if(qLo_0 < 16U)
                {
                }
                else
                {

#line 164
                    break;
                }

#line 164
                bestIdx_0[qLo_0] = curIdx_0[qLo_0];

#line 164
                qLo_0 = qLo_0 + 1U;

#line 164
            }

#line 164
            bestErr_0 = totErr_0;

#line 164
            bestE0_0 = _S16;

#line 164
            bestE1_0 = _S17;

#line 164
            bestP0_0 = p0_0;

#line 164
            bestP1_0 = p1_0;

#line 158
        }

#line 130
        pBits_0 = pBits_0 + 1U;

#line 130
    }

#line 168
    if((bestIdx_0[int(0)]) >= 8U)
    {

#line 168
        i_1 = 0U;


        for(;;)
        {

#line 171
            if(i_1 < 16U)
            {
            }
            else
            {

#line 171
                break;
            }

#line 171
            bestIdx_0[i_1] = 15U - bestIdx_0[i_1];

#line 171
            i_1 = i_1 + 1U;

#line 171
        }

#line 123
        uint4 _S22 = bestE0_0;

        uint _S23 = bestP0_0;

#line 125
        bestE0_0 = bestE1_0;

#line 125
        bestE1_0 = _S22;

#line 125
        bestP0_0 = bestP1_0;

#line 125
        bestP1_0 = _S23;

#line 168
    }

#line 174
    uint4 outBits_0 = _S14;
    uint pos_2 = 0U;
    put_bits_0(outBits_0, pos_2, 64U, 7U);
    put_bits_0(outBits_0, pos_2, bestE0_0.x, 7U);
    put_bits_0(outBits_0, pos_2, bestE1_0.x, 7U);
    put_bits_0(outBits_0, pos_2, bestE0_0.y, 7U);
    put_bits_0(outBits_0, pos_2, bestE1_0.y, 7U);
    put_bits_0(outBits_0, pos_2, bestE0_0.z, 7U);
    put_bits_0(outBits_0, pos_2, bestE1_0.z, 7U);
    put_bits_0(outBits_0, pos_2, bestE0_0.w, 7U);
    put_bits_0(outBits_0, pos_2, bestE1_0.w, 7U);
    put_bits_0(outBits_0, pos_2, bestP0_0, 1U);
    put_bits_0(outBits_0, pos_2, bestP1_0, 1U);
    put_bits_0(outBits_0, pos_2, bestIdx_0[int(0)], 3U);

#line 187
    i_1 = 1U;
    for(;;)
    {

#line 188
        if(i_1 < 16U)
        {
        }
        else
        {

#line 188
            break;
        }

#line 188
        put_bits_0(outBits_0, pos_2, bestIdx_0[i_1], 4U);

#line 188
        i_1 = i_1 + 1U;

#line 188
    }

    Bc7Cand_0 res_0;
    res_0.bits_1 = outBits_0;
    res_0.err_0 = bestErr_0;
    return res_0;
}


Bc7Cand_0 encode_bc7_mode5_0(float4  px_1[16L], uint rot_0, float4 chW_1)
{

#line 197
    float3 acc_2;

#line 197
    uint bestC_0;

#line 197
    uint qc_1;
    float3  rgb_0[16L];
    float  alp_0[16L];

#line 199
    uint i_2;

#line 199
    float3 wRgb_0;

#line 199
    float wAlp_0;


    if(rot_0 == 1U)
    {

#line 203
        float3 _S24 = float3(chW_1.w, chW_1.y, chW_1.z);

#line 203
        float _S25 = chW_1.x;

#line 203
        i_2 = 0U;
        for(;;)
        {

#line 204
            if(i_2 < 16U)
            {
            }
            else
            {

#line 204
                break;
            }

#line 204
            rgb_0[i_2] = float3(px_1[i_2].w, px_1[i_2].y, px_1[i_2].z);

#line 204
            alp_0[i_2] = px_1[i_2].x;

#line 204
            i_2 = i_2 + 1U;

#line 204
        }

#line 204
        wRgb_0 = _S24;

#line 204
        wAlp_0 = _S25;

#line 202
    }
    else
    {
        if(rot_0 == 2U)
        {

#line 206
            float3 _S26 = float3(chW_1.x, chW_1.w, chW_1.z);

#line 206
            float _S27 = chW_1.y;

#line 206
            i_2 = 0U;
            for(;;)
            {

#line 207
                if(i_2 < 16U)
                {
                }
                else
                {

#line 207
                    break;
                }

#line 207
                rgb_0[i_2] = float3(px_1[i_2].x, px_1[i_2].w, px_1[i_2].z);

#line 207
                alp_0[i_2] = px_1[i_2].y;

#line 207
                i_2 = i_2 + 1U;

#line 207
            }

#line 207
            wRgb_0 = _S26;

#line 207
            wAlp_0 = _S27;

#line 205
        }
        else
        {

            float3 _S28 = float3(chW_1.x, chW_1.y, chW_1.z);

#line 209
            float _S29 = chW_1.w;

#line 209
            i_2 = 0U;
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

#line 210
                rgb_0[i_2] = px_1[i_2].xyz;

#line 210
                alp_0[i_2] = px_1[i_2].w;

#line 210
                i_2 = i_2 + 1U;

#line 210
            }

#line 210
            wRgb_0 = _S28;

#line 210
            wAlp_0 = _S29;

#line 205
        }

#line 202
    }

#line 213
    float3 _S30 = float3(0.0f, 0.0f, 0.0f);
    float3 _S31 = float3(255.0f, 255.0f, 255.0f);

#line 214
    float3 cMin_1 = _S31;

#line 214
    float3 cMax_1 = _S30;

#line 214
    float aMin_0 = 255.0f;

#line 214
    float aMax_0 = 0.0f;

#line 214
    i_2 = 0U;

#line 214
    float3 mu_3 = _S30;



    for(;;)
    {

#line 218
        if(i_2 < 16U)
        {
        }
        else
        {

#line 218
            break;
        }

#line 219
        float3 mu_4 = mu_3 + rgb_0[i_2];
        float3 _S32 = min(cMin_1, rgb_0[i_2]);
        float3 _S33 = max(cMax_1, rgb_0[i_2]);
        float _S34 = min(aMin_0, alp_0[i_2]);
        float _S35 = max(aMax_0, alp_0[i_2]);

#line 218
        uint _S36 = i_2 + 1U;

#line 218
        cMin_1 = _S32;

#line 218
        cMax_1 = _S33;

#line 218
        aMin_0 = _S34;

#line 218
        aMax_0 = _S35;

#line 218
        i_2 = _S36;

#line 218
        mu_3 = mu_4;

#line 218
    }

#line 225
    float3 mu_5 = mu_3 * 0.0625f;

    float3 dir_2 = (cMax_1 - cMin_1) * wRgb_0;

#line 227
    float3 dir_3;
    if((dot(dir_2, dir_2)) < 9.99999997475242708e-07f)
    {

#line 228
        dir_3 = float3(1.0f, 1.0f, 1.0f);

#line 228
    }
    else
    {

#line 228
        dir_3 = dir_2;

#line 228
    }

#line 228
    dir_3 = normalize(dir_3);

#line 228
    uint it_1 = 0U;

    for(;;)
    {

#line 230
        if(it_1 < 3U)
        {
        }
        else
        {

#line 230
            break;
        }

#line 230
        i_2 = 0U;

#line 230
        acc_2 = _S30;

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
            float3 d_2 = (rgb_0[i_2] - mu_5) * wRgb_0;
            float3 acc_3 = acc_2 + d_2 * dot(d_2, dir_3);

#line 232
            i_2 = i_2 + 1U;

#line 232
            acc_2 = acc_3;

#line 232
        }



        float l2_1 = dot(acc_2, acc_2);
        if(l2_1 > 9.99999997475242708e-07f)
        {

#line 237
            dir_3 = acc_2 * rsqrt(l2_1);

#line 237
        }

#line 230
        it_1 = it_1 + 1U;

#line 230
    }

#line 230
    float tMin_1 = 1.0e+09f;

#line 230
    float tMax_1 = -1.0e+09f;

#line 230
    i_2 = 0U;

#line 241
    for(;;)
    {

#line 241
        if(i_2 < 16U)
        {
        }
        else
        {

#line 241
            break;
        }

#line 242
        float t_1 = dot((rgb_0[i_2] - mu_5) * wRgb_0, dir_3);
        float _S37 = min(tMin_1, t_1);
        float _S38 = max(tMax_1, t_1);

#line 241
        uint _S39 = i_2 + 1U;

#line 241
        tMin_1 = _S37;

#line 241
        tMax_1 = _S38;

#line 241
        i_2 = _S39;

#line 241
    }

#line 246
    float3 invW_1 = float3(1.0f, 1.0f, 1.0f) / max(wRgb_0, float3(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float3 ep0_2 = clamp(mu_5 + dir_3 * tMin_1 * invW_1, _S30, _S31);
    float3 ep1_2 = clamp(mu_5 + dir_3 * tMax_1 * invW_1, _S30, _S31);


    float3 dSpan_1 = (ep1_2 - ep0_2) * wRgb_0;
    float dLen2_1 = dot(dSpan_1, dSpan_1);

#line 252
    float3 ep0_3;

#line 252
    float3 ep1_3;

#line 252
    float totErr_2;

#line 252
    float eBestC_0;

#line 252
    float eBestA_0;
    if(dLen2_1 > 9.9999997473787516e-05f)
    {

#line 253
        i_2 = 0U;

#line 253
        totErr_2 = 0.0f;

#line 253
        eBestC_0 = 0.0f;

#line 253
        eBestA_0 = 0.0f;

#line 253
        acc_2 = _S30;

#line 253
        float3 b1_2 = _S30;



        for(;;)
        {

#line 257
            if(i_2 < 16U)
            {
            }
            else
            {

#line 257
                break;
            }

            float w_3 = W2_F_0[uint(round(clamp(dot((rgb_0[i_2] - ep0_2) * wRgb_0, dSpan_1) / dLen2_1, 0.0f, 1.0f) * 3.0f))] * 0.015625f;
            float omw_1 = 1.0f - w_3;
            float a00_1 = totErr_2 + omw_1 * omw_1;
            float a01_1 = eBestC_0 + omw_1 * w_3;
            float a11_1 = eBestA_0 + w_3 * w_3;
            float3 b0_1 = acc_2 + omw_1 * rgb_0[i_2];
            float3 b1_3 = b1_2 + w_3 * rgb_0[i_2];

#line 257
            i_2 = i_2 + 1U;

#line 257
            totErr_2 = a00_1;

#line 257
            eBestC_0 = a01_1;

#line 257
            eBestA_0 = a11_1;

#line 257
            acc_2 = b0_1;

#line 257
            b1_2 = b1_3;

#line 257
        }

#line 268
        float det_1 = totErr_2 * eBestA_0 - eBestC_0 * eBestC_0;
        if(det_1 > 9.9999997473787516e-05f)
        {

#line 270
            float invD_1 = 1.0f / det_1;

            float3 _S40 = clamp((totErr_2 * b1_2 - eBestC_0 * acc_2) * invD_1, _S30, _S31);

#line 272
            ep0_3 = clamp((eBestA_0 * acc_2 - eBestC_0 * b1_2) * invD_1, _S30, _S31);

#line 272
            ep1_3 = _S40;

#line 269
        }
        else
        {

#line 269
            ep0_3 = ep0_2;

#line 269
            ep1_3 = ep1_2;

#line 269
        }

#line 253
    }
    else
    {

#line 253
        ep0_3 = ep0_2;

#line 253
        ep1_3 = ep1_2;

#line 253
    }

#line 279
    float aSpan_0 = aMax_0 - aMin_0;

#line 279
    float ea0_0;

#line 279
    float ea1_0;
    if(aSpan_0 > 0.0010000000474974513f)
    {

        float _S41 = 1.0f / aSpan_0;

#line 283
        i_2 = 0U;

#line 283
        totErr_2 = 0.0f;

#line 283
        eBestC_0 = 0.0f;

#line 283
        eBestA_0 = 0.0f;

#line 283
        float b0_2 = 0.0f;

#line 283
        float b1_4 = 0.0f;
        for(;;)
        {

#line 284
            if(i_2 < 16U)
            {
            }
            else
            {

#line 284
                break;
            }
            float w_4 = W2_F_0[uint(round(clamp((alp_0[i_2] - aMin_0) * _S41, 0.0f, 1.0f) * 3.0f))] * 0.015625f;
            float omw_2 = 1.0f - w_4;
            float a00_2 = totErr_2 + omw_2 * omw_2;
            float a01_2 = eBestC_0 + omw_2 * w_4;
            float a11_2 = eBestA_0 + w_4 * w_4;
            float b0_3 = b0_2 + omw_2 * alp_0[i_2];
            float b1_5 = b1_4 + w_4 * alp_0[i_2];

#line 284
            i_2 = i_2 + 1U;

#line 284
            totErr_2 = a00_2;

#line 284
            eBestC_0 = a01_2;

#line 284
            eBestA_0 = a11_2;

#line 284
            b0_2 = b0_3;

#line 284
            b1_4 = b1_5;

#line 284
        }

#line 294
        float det_2 = totErr_2 * eBestA_0 - eBestC_0 * eBestC_0;
        if(det_2 > 9.9999997473787516e-05f)
        {

#line 296
            float invD_2 = 1.0f / det_2;

            float _S42 = clamp((totErr_2 * b1_4 - eBestC_0 * b0_2) * invD_2, 0.0f, 255.0f);

#line 298
            ea0_0 = clamp((eBestA_0 * b0_2 - eBestC_0 * b1_4) * invD_2, 0.0f, 255.0f);

#line 298
            ea1_0 = _S42;

#line 295
        }
        else
        {

#line 295
            ea0_0 = aMin_0;

#line 295
            ea1_0 = aMax_0;

#line 295
        }

#line 280
    }
    else
    {

#line 280
        ea0_0 = aMin_0;

#line 280
        ea1_0 = aMax_0;

#line 280
    }

#line 302
    float3 _S43 = float3(127.0f, 127.0f, 127.0f);

#line 302
    uint3 _S44 = uint3(clamp(floor(ep0_3 * 0.49803921580314636f + 0.5f), _S30, _S43));
    uint3 _S45 = uint3(clamp(floor(ep1_3 * 0.49803921580314636f + 0.5f), _S30, _S43));
    float3 _S46 = float3((_S44 << 1U) | (_S44 >> 6U));
    float3 _S47 = float3((_S45 << 1U) | (_S45 >> 6U));

    uint qa0_0 = uint(clamp(round(ea0_0), 0.0f, 255.0f));
    uint qa1_0 = uint(clamp(round(ea1_0), 0.0f, 255.0f));
    float _S48 = float(qa0_0);
    float _S49 = float(qa1_0);

    uint  idxC_0[16L];
    uint  idxA_0[16L];

#line 313
    i_2 = 0U;

#line 313
    totErr_2 = 0.0f;

    for(;;)
    {

#line 315
        if(i_2 < 16U)
        {
        }
        else
        {

#line 315
            break;
        }

#line 315
        eBestC_0 = 1.00000001504746622e+30f;

#line 315
        bestC_0 = 0U;

#line 315
        qc_1 = 0U;


        for(;;)
        {

#line 318
            if(qc_1 < 4U)
            {
            }
            else
            {

#line 318
                break;
            }

            float3 diff_1 = (rgb_0[i_2] - floor(((64.0f - W2_F_0[qc_1]) * _S46 + W2_F_0[qc_1] * _S47 + 32.0f) * 0.015625f)) * wRgb_0;
            float err_2 = dot(diff_1, diff_1);
            if(err_2 < eBestC_0)
            {

#line 323
                eBestC_0 = err_2;

#line 323
                bestC_0 = qc_1;

#line 323
            }

#line 318
            qc_1 = qc_1 + 1U;

#line 318
        }

#line 325
        idxC_0[i_2] = bestC_0;
        float totErr_3 = totErr_2 + eBestC_0;

#line 326
        eBestA_0 = 1.00000001504746622e+30f;

#line 326
        uint bestA_0 = 0U;

#line 326
        uint qa_0 = 0U;



        for(;;)
        {

#line 330
            if(qa_0 < 4U)
            {
            }
            else
            {

#line 330
                break;
            }

            float diff_2 = (alp_0[i_2] - floor(((64.0f - W2_F_0[qa_0]) * _S48 + W2_F_0[qa_0] * _S49 + 32.0f) * 0.015625f)) * wAlp_0;
            float err_3 = diff_2 * diff_2;
            if(err_3 < eBestA_0)
            {

#line 335
                eBestA_0 = err_3;

#line 335
                bestA_0 = qa_0;

#line 335
            }

#line 330
            qa_0 = qa_0 + 1U;

#line 330
        }

#line 337
        idxA_0[i_2] = bestA_0;
        float totErr_4 = totErr_3 + eBestA_0;

#line 315
        i_2 = i_2 + 1U;

#line 315
        totErr_2 = totErr_4;

#line 315
    }

#line 315
    uint3 q0_0;

#line 315
    uint3 q1_0;

#line 341
    if((idxC_0[int(0)]) >= 2U)
    {

#line 341
        i_2 = 0U;

        for(;;)
        {

#line 343
            if(i_2 < 16U)
            {
            }
            else
            {

#line 343
                break;
            }

#line 343
            idxC_0[i_2] = 3U - idxC_0[i_2];

#line 343
            i_2 = i_2 + 1U;

#line 343
        }

#line 343
        q0_0 = _S45;

#line 343
        q1_0 = _S44;

#line 341
    }
    else
    {

#line 341
        q0_0 = _S44;

#line 341
        q1_0 = _S45;

#line 341
    }



    if((idxA_0[int(0)]) >= 2U)
    {

#line 345
        i_2 = 0U;

        for(;;)
        {

#line 347
            if(i_2 < 16U)
            {
            }
            else
            {

#line 347
                break;
            }

#line 347
            idxA_0[i_2] = 3U - idxA_0[i_2];

#line 347
            i_2 = i_2 + 1U;

#line 347
        }

#line 347
        bestC_0 = qa1_0;

#line 347
        qc_1 = qa0_0;

#line 345
    }
    else
    {

#line 345
        bestC_0 = qa0_0;

#line 345
        qc_1 = qa1_0;

#line 345
    }

#line 350
    uint4 outBits_1 = uint4(0U, 0U, 0U, 0U);
    uint pos_3 = 0U;
    put_bits_0(outBits_1, pos_3, 32U, 6U);
    put_bits_0(outBits_1, pos_3, rot_0, 2U);
    put_bits_0(outBits_1, pos_3, q0_0.x, 7U);
    put_bits_0(outBits_1, pos_3, q1_0.x, 7U);
    put_bits_0(outBits_1, pos_3, q0_0.y, 7U);
    put_bits_0(outBits_1, pos_3, q1_0.y, 7U);
    put_bits_0(outBits_1, pos_3, q0_0.z, 7U);
    put_bits_0(outBits_1, pos_3, q1_0.z, 7U);
    put_bits_0(outBits_1, pos_3, bestC_0, 8U);
    put_bits_0(outBits_1, pos_3, qc_1, 8U);
    put_bits_0(outBits_1, pos_3, idxC_0[int(0)], 1U);

#line 362
    i_2 = 1U;
    for(;;)
    {

#line 363
        if(i_2 < 16U)
        {
        }
        else
        {

#line 363
            break;
        }

#line 363
        put_bits_0(outBits_1, pos_3, idxC_0[i_2], 2U);

#line 363
        i_2 = i_2 + 1U;

#line 363
    }
    put_bits_0(outBits_1, pos_3, idxA_0[int(0)], 1U);

#line 364
    i_2 = 1U;
    for(;;)
    {

#line 365
        if(i_2 < 16U)
        {
        }
        else
        {

#line 365
            break;
        }

#line 365
        put_bits_0(outBits_1, pos_3, idxA_0[i_2], 2U);

#line 365
        i_2 = i_2 + 1U;

#line 365
    }

    Bc7Cand_0 res_1;
    res_1.bits_1 = outBits_1;
    res_1.err_0 = totErr_2;
    return res_1;
}




Bc7Cand_0 encode_bc7_mode4_0(float4  px_2[16L], uint rot_1, uint idxMode_0, float4 chW_2)
{

#line 376
    float3 acc_4;

#line 376
    uint bestC_1;

#line 376
    uint qc_2;
    float3  rgb_1[16L];
    float  alp_1[16L];

#line 378
    uint i_3;

#line 378
    float3 wRgb_1;

#line 378
    float wAlp_1;


    if(rot_1 == 1U)
    {

#line 382
        float3 _S50 = float3(chW_2.w, chW_2.y, chW_2.z);

#line 382
        float _S51 = chW_2.x;

#line 382
        i_3 = 0U;
        for(;;)
        {

#line 383
            if(i_3 < 16U)
            {
            }
            else
            {

#line 383
                break;
            }

#line 383
            rgb_1[i_3] = float3(px_2[i_3].w, px_2[i_3].y, px_2[i_3].z);

#line 383
            alp_1[i_3] = px_2[i_3].x;

#line 383
            i_3 = i_3 + 1U;

#line 383
        }

#line 383
        wRgb_1 = _S50;

#line 383
        wAlp_1 = _S51;

#line 381
    }
    else
    {
        if(rot_1 == 2U)
        {

#line 385
            float3 _S52 = float3(chW_2.x, chW_2.w, chW_2.z);

#line 385
            float _S53 = chW_2.y;

#line 385
            i_3 = 0U;
            for(;;)
            {

#line 386
                if(i_3 < 16U)
                {
                }
                else
                {

#line 386
                    break;
                }

#line 386
                rgb_1[i_3] = float3(px_2[i_3].x, px_2[i_3].w, px_2[i_3].z);

#line 386
                alp_1[i_3] = px_2[i_3].y;

#line 386
                i_3 = i_3 + 1U;

#line 386
            }

#line 386
            wRgb_1 = _S52;

#line 386
            wAlp_1 = _S53;

#line 384
        }
        else
        {

            float3 _S54 = float3(chW_2.x, chW_2.y, chW_2.z);

#line 388
            float _S55 = chW_2.w;

#line 388
            i_3 = 0U;
            for(;;)
            {

#line 389
                if(i_3 < 16U)
                {
                }
                else
                {

#line 389
                    break;
                }

#line 389
                rgb_1[i_3] = px_2[i_3].xyz;

#line 389
                alp_1[i_3] = px_2[i_3].w;

#line 389
                i_3 = i_3 + 1U;

#line 389
            }

#line 389
            wRgb_1 = _S54;

#line 389
            wAlp_1 = _S55;

#line 384
        }

#line 381
    }

#line 392
    float3 _S56 = float3(0.0f, 0.0f, 0.0f);
    float3 _S57 = float3(255.0f, 255.0f, 255.0f);

#line 393
    float3 cMin_2 = _S57;

#line 393
    float3 cMax_2 = _S56;

#line 393
    float aMin_1 = 255.0f;

#line 393
    float aMax_1 = 0.0f;

#line 393
    i_3 = 0U;

#line 393
    float3 mu_6 = _S56;



    for(;;)
    {

#line 397
        if(i_3 < 16U)
        {
        }
        else
        {

#line 397
            break;
        }

#line 398
        float3 mu_7 = mu_6 + rgb_1[i_3];
        float3 _S58 = min(cMin_2, rgb_1[i_3]);
        float3 _S59 = max(cMax_2, rgb_1[i_3]);
        float _S60 = min(aMin_1, alp_1[i_3]);
        float _S61 = max(aMax_1, alp_1[i_3]);

#line 397
        uint _S62 = i_3 + 1U;

#line 397
        cMin_2 = _S58;

#line 397
        cMax_2 = _S59;

#line 397
        aMin_1 = _S60;

#line 397
        aMax_1 = _S61;

#line 397
        i_3 = _S62;

#line 397
        mu_6 = mu_7;

#line 397
    }

#line 404
    float3 mu_8 = mu_6 * 0.0625f;

    float3 dir_4 = (cMax_2 - cMin_2) * wRgb_1;

#line 406
    float3 dir_5;
    if((dot(dir_4, dir_4)) < 9.99999997475242708e-07f)
    {

#line 407
        dir_5 = float3(1.0f, 1.0f, 1.0f);

#line 407
    }
    else
    {

#line 407
        dir_5 = dir_4;

#line 407
    }

#line 407
    dir_5 = normalize(dir_5);

#line 407
    uint it_2 = 0U;

    for(;;)
    {

#line 409
        if(it_2 < 3U)
        {
        }
        else
        {

#line 409
            break;
        }

#line 409
        i_3 = 0U;

#line 409
        acc_4 = _S56;

        for(;;)
        {

#line 411
            if(i_3 < 16U)
            {
            }
            else
            {

#line 411
                break;
            }

#line 412
            float3 d_3 = (rgb_1[i_3] - mu_8) * wRgb_1;
            float3 acc_5 = acc_4 + d_3 * dot(d_3, dir_5);

#line 411
            i_3 = i_3 + 1U;

#line 411
            acc_4 = acc_5;

#line 411
        }



        float l2_2 = dot(acc_4, acc_4);
        if(l2_2 > 9.99999997475242708e-07f)
        {

#line 416
            dir_5 = acc_4 * rsqrt(l2_2);

#line 416
        }

#line 409
        it_2 = it_2 + 1U;

#line 409
    }

#line 409
    float tMin_2 = 1.0e+09f;

#line 409
    float tMax_2 = -1.0e+09f;

#line 409
    i_3 = 0U;

#line 420
    for(;;)
    {

#line 420
        if(i_3 < 16U)
        {
        }
        else
        {

#line 420
            break;
        }

#line 421
        float t_2 = dot((rgb_1[i_3] - mu_8) * wRgb_1, dir_5);
        float _S63 = min(tMin_2, t_2);
        float _S64 = max(tMax_2, t_2);

#line 420
        uint _S65 = i_3 + 1U;

#line 420
        tMin_2 = _S63;

#line 420
        tMax_2 = _S64;

#line 420
        i_3 = _S65;

#line 420
    }

#line 425
    float3 invW_2 = float3(1.0f, 1.0f, 1.0f) / max(wRgb_1, float3(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float3 ep0_4 = clamp(mu_8 + dir_5 * tMin_2 * invW_2, _S56, _S57);
    float3 ep1_4 = clamp(mu_8 + dir_5 * tMax_2 * invW_2, _S56, _S57);

    bool rgb3Bit_0 = idxMode_0 != 0U;

#line 429
    uint nC_0;
    if(rgb3Bit_0)
    {

#line 430
        nC_0 = 8U;

#line 430
    }
    else
    {

#line 430
        nC_0 = 4U;

#line 430
    }

#line 430
    uint nA_0;
    if(rgb3Bit_0)
    {

#line 431
        nA_0 = 4U;

#line 431
    }
    else
    {

#line 431
        nA_0 = 8U;

#line 431
    }
    if(rgb3Bit_0)
    {

#line 432
        tMin_2 = 7.0f;

#line 432
    }
    else
    {

#line 432
        tMin_2 = 3.0f;

#line 432
    }
    if(rgb3Bit_0)
    {

#line 433
        tMax_2 = 3.0f;

#line 433
    }
    else
    {

#line 433
        tMax_2 = 7.0f;

#line 433
    }


    float3 dSpan_2 = (ep1_4 - ep0_4) * wRgb_1;
    float dLen2_2 = dot(dSpan_2, dSpan_2);

#line 437
    float3 ep0_5;

#line 437
    float3 ep1_5;

#line 437
    float totErr_5;

#line 437
    float eBestC_1;

#line 437
    float eBestA_1;

#line 437
    float w_5;
    if(dLen2_2 > 9.9999997473787516e-05f)
    {

#line 438
        i_3 = 0U;

#line 438
        totErr_5 = 0.0f;

#line 438
        eBestC_1 = 0.0f;

#line 438
        eBestA_1 = 0.0f;

#line 438
        acc_4 = _S56;

#line 438
        float3 b1_6 = _S56;



        for(;;)
        {

#line 442
            if(i_3 < 16U)
            {
            }
            else
            {

#line 442
                break;
            }

#line 442
            uint _S66 = i_3;

            uint q_0 = uint(round(clamp(dot((rgb_1[_S66] - ep0_4) * wRgb_1, dSpan_2) / dLen2_2, 0.0f, 1.0f) * tMin_2));
            if(rgb3Bit_0)
            {

#line 445
                w_5 = W3_F_0[q_0];

#line 445
            }
            else
            {

#line 445
                w_5 = W2_F_0[q_0];

#line 445
            }

#line 445
            float w_6 = w_5 * 0.015625f;
            float omw_3 = 1.0f - w_6;
            float a00_3 = totErr_5 + omw_3 * omw_3;
            float a01_3 = eBestC_1 + omw_3 * w_6;
            float a11_3 = eBestA_1 + w_6 * w_6;
            float3 b0_4 = acc_4 + omw_3 * rgb_1[_S66];
            float3 b1_7 = b1_6 + w_6 * rgb_1[_S66];

#line 442
            i_3 = i_3 + 1U;

#line 442
            totErr_5 = a00_3;

#line 442
            eBestC_1 = a01_3;

#line 442
            eBestA_1 = a11_3;

#line 442
            acc_4 = b0_4;

#line 442
            b1_6 = b1_7;

#line 442
        }

#line 453
        float det_3 = totErr_5 * eBestA_1 - eBestC_1 * eBestC_1;
        if(det_3 > 9.9999997473787516e-05f)
        {

#line 455
            float invD_3 = 1.0f / det_3;

            float3 _S67 = clamp((totErr_5 * b1_6 - eBestC_1 * acc_4) * invD_3, _S56, _S57);

#line 457
            ep0_5 = clamp((eBestA_1 * acc_4 - eBestC_1 * b1_6) * invD_3, _S56, _S57);

#line 457
            ep1_5 = _S67;

#line 454
        }
        else
        {

#line 454
            ep0_5 = ep0_4;

#line 454
            ep1_5 = ep1_4;

#line 454
        }

#line 438
    }
    else
    {

#line 438
        ep0_5 = ep0_4;

#line 438
        ep1_5 = ep1_4;

#line 438
    }

#line 464
    float aSpan_1 = aMax_1 - aMin_1;

#line 464
    float ea0_1;

#line 464
    float ea1_1;
    if(aSpan_1 > 0.0010000000474974513f)
    {

        float _S68 = 1.0f / aSpan_1;

#line 468
        i_3 = 0U;

#line 468
        totErr_5 = 0.0f;

#line 468
        eBestC_1 = 0.0f;

#line 468
        eBestA_1 = 0.0f;

#line 468
        w_5 = 0.0f;

#line 468
        float b1_8 = 0.0f;
        for(;;)
        {

#line 469
            if(i_3 < 16U)
            {
            }
            else
            {

#line 469
                break;
            }

#line 469
            uint _S69 = i_3;
            uint q_1 = uint(round(clamp((alp_1[_S69] - aMin_1) * _S68, 0.0f, 1.0f) * tMax_2));
            if(rgb3Bit_0)
            {

#line 471
                tMin_2 = W2_F_0[q_1];

#line 471
            }
            else
            {

#line 471
                tMin_2 = W3_F_0[q_1];

#line 471
            }

#line 471
            float w_7 = tMin_2 * 0.015625f;
            float omw_4 = 1.0f - w_7;
            float a00_4 = totErr_5 + omw_4 * omw_4;
            float a01_4 = eBestC_1 + omw_4 * w_7;
            float a11_4 = eBestA_1 + w_7 * w_7;
            float b0_5 = w_5 + omw_4 * alp_1[_S69];
            float b1_9 = b1_8 + w_7 * alp_1[_S69];

#line 469
            i_3 = i_3 + 1U;

#line 469
            totErr_5 = a00_4;

#line 469
            eBestC_1 = a01_4;

#line 469
            eBestA_1 = a11_4;

#line 469
            w_5 = b0_5;

#line 469
            b1_8 = b1_9;

#line 469
        }

#line 479
        float det_4 = totErr_5 * eBestA_1 - eBestC_1 * eBestC_1;
        if(det_4 > 9.9999997473787516e-05f)
        {

#line 481
            float invD_4 = 1.0f / det_4;

            float _S70 = clamp((totErr_5 * b1_8 - eBestC_1 * w_5) * invD_4, 0.0f, 255.0f);

#line 483
            ea0_1 = clamp((eBestA_1 * w_5 - eBestC_1 * b1_8) * invD_4, 0.0f, 255.0f);

#line 483
            ea1_1 = _S70;

#line 480
        }
        else
        {

#line 480
            ea0_1 = aMin_1;

#line 480
            ea1_1 = aMax_1;

#line 480
        }

#line 465
    }
    else
    {

#line 465
        ea0_1 = aMin_1;

#line 465
        ea1_1 = aMax_1;

#line 465
    }

#line 488
    float3 _S71 = float3(31.0f, 31.0f, 31.0f);

#line 488
    uint3 _S72 = uint3(clamp(floor(ep0_5 * 0.12156862765550613f + 0.5f), _S56, _S71));
    uint3 _S73 = uint3(clamp(floor(ep1_5 * 0.12156862765550613f + 0.5f), _S56, _S71));
    float3 _S74 = float3((_S72 << 3U) | (_S72 >> 2U));
    float3 _S75 = float3((_S73 << 3U) | (_S73 >> 2U));

    uint qa0_1 = uint(clamp(floor(ea0_1 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    uint qa1_1 = uint(clamp(floor(ea1_1 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    float _S76 = float((qa0_1 << 2U) | (qa0_1 >> 4U));
    float _S77 = float((qa1_1 << 2U) | (qa1_1 >> 4U));

    uint  idxC_1[16L];
    uint  idxA_1[16L];

#line 499
    i_3 = 0U;

#line 499
    totErr_5 = 0.0f;

    for(;;)
    {

#line 501
        if(i_3 < 16U)
        {
        }
        else
        {

#line 501
            break;
        }

#line 501
        eBestC_1 = 1.00000001504746622e+30f;

#line 501
        bestC_1 = 0U;

#line 501
        qc_2 = 0U;


        for(;;)
        {

#line 504
            if(qc_2 < nC_0)
            {
            }
            else
            {

#line 504
                break;
            }

#line 505
            if(rgb3Bit_0)
            {

#line 505
                w_5 = W3_F_0[qc_2];

#line 505
            }
            else
            {

#line 505
                w_5 = W2_F_0[qc_2];

#line 505
            }

            float3 diff_3 = (rgb_1[i_3] - floor(((64.0f - w_5) * _S74 + w_5 * _S75 + 32.0f) * 0.015625f)) * wRgb_1;
            float err_4 = dot(diff_3, diff_3);
            if(err_4 < eBestC_1)
            {

#line 509
                eBestC_1 = err_4;

#line 509
                bestC_1 = qc_2;

#line 509
            }

#line 504
            qc_2 = qc_2 + 1U;

#line 504
        }

#line 511
        idxC_1[i_3] = bestC_1;
        float totErr_6 = totErr_5 + eBestC_1;

#line 512
        eBestA_1 = 1.00000001504746622e+30f;

#line 512
        uint bestA_1 = 0U;

#line 512
        uint qa_1 = 0U;



        for(;;)
        {

#line 516
            if(qa_1 < nA_0)
            {
            }
            else
            {

#line 516
                break;
            }

#line 517
            if(rgb3Bit_0)
            {

#line 517
                w_5 = W2_F_0[qa_1];

#line 517
            }
            else
            {

#line 517
                w_5 = W3_F_0[qa_1];

#line 517
            }

            float diff_4 = (alp_1[i_3] - floor(((64.0f - w_5) * _S76 + w_5 * _S77 + 32.0f) * 0.015625f)) * wAlp_1;
            float err_5 = diff_4 * diff_4;
            if(err_5 < eBestA_1)
            {

#line 521
                eBestA_1 = err_5;

#line 521
                bestA_1 = qa_1;

#line 521
            }

#line 516
            qa_1 = qa_1 + 1U;

#line 516
        }

#line 523
        idxA_1[i_3] = bestA_1;
        float totErr_7 = totErr_6 + eBestA_1;

#line 501
        i_3 = i_3 + 1U;

#line 501
        totErr_5 = totErr_7;

#line 501
    }

#line 528
    uint _S78 = nC_0 - 1U;

#line 528
    uint3 q0_1;

#line 528
    uint3 q1_1;
    if((idxC_1[int(0)]) >= (nC_0 >> 1U))
    {

#line 529
        i_3 = 0U;

        for(;;)
        {

#line 531
            if(i_3 < 16U)
            {
            }
            else
            {

#line 531
                break;
            }

#line 531
            idxC_1[i_3] = _S78 - idxC_1[i_3];

#line 531
            i_3 = i_3 + 1U;

#line 531
        }

#line 531
        q0_1 = _S73;

#line 531
        q1_1 = _S72;

#line 529
    }
    else
    {

#line 529
        q0_1 = _S72;

#line 529
        q1_1 = _S73;

#line 529
    }

#line 534
    uint _S79 = nA_0 - 1U;
    if((idxA_1[int(0)]) >= (nA_0 >> 1U))
    {

#line 535
        i_3 = 0U;

        for(;;)
        {

#line 537
            if(i_3 < 16U)
            {
            }
            else
            {

#line 537
                break;
            }

#line 537
            idxA_1[i_3] = _S79 - idxA_1[i_3];

#line 537
            i_3 = i_3 + 1U;

#line 537
        }

#line 537
        bestC_1 = qa1_1;

#line 537
        qc_2 = qa0_1;

#line 535
    }
    else
    {

#line 535
        bestC_1 = qa0_1;

#line 535
        qc_2 = qa1_1;

#line 535
    }

#line 540
    uint4 outBits_2 = uint4(0U, 0U, 0U, 0U);
    uint pos_4 = 0U;
    put_bits_0(outBits_2, pos_4, 16U, 5U);
    put_bits_0(outBits_2, pos_4, rot_1, 2U);
    put_bits_0(outBits_2, pos_4, idxMode_0 & 1U, 1U);
    put_bits_0(outBits_2, pos_4, q0_1.x, 5U);
    put_bits_0(outBits_2, pos_4, q1_1.x, 5U);
    put_bits_0(outBits_2, pos_4, q0_1.y, 5U);
    put_bits_0(outBits_2, pos_4, q1_1.y, 5U);
    put_bits_0(outBits_2, pos_4, q0_1.z, 5U);
    put_bits_0(outBits_2, pos_4, q1_1.z, 5U);
    put_bits_0(outBits_2, pos_4, bestC_1, 6U);
    put_bits_0(outBits_2, pos_4, qc_2, 6U);


    if(!rgb3Bit_0)
    {

#line 556
        put_bits_0(outBits_2, pos_4, idxC_1[int(0)], 1U);

#line 556
        i_3 = 1U;
        for(;;)
        {

#line 557
            if(i_3 < 16U)
            {
            }
            else
            {

#line 557
                break;
            }

#line 557
            put_bits_0(outBits_2, pos_4, idxC_1[i_3], 2U);

#line 557
            i_3 = i_3 + 1U;

#line 557
        }
        put_bits_0(outBits_2, pos_4, idxA_1[int(0)], 2U);

#line 558
        i_3 = 1U;
        for(;;)
        {

#line 559
            if(i_3 < 16U)
            {
            }
            else
            {

#line 559
                break;
            }

#line 559
            put_bits_0(outBits_2, pos_4, idxA_1[i_3], 3U);

#line 559
            i_3 = i_3 + 1U;

#line 559
        }

#line 555
    }
    else
    {



        put_bits_0(outBits_2, pos_4, idxA_1[int(0)], 1U);

#line 561
        i_3 = 1U;
        for(;;)
        {

#line 562
            if(i_3 < 16U)
            {
            }
            else
            {

#line 562
                break;
            }

#line 562
            put_bits_0(outBits_2, pos_4, idxA_1[i_3], 2U);

#line 562
            i_3 = i_3 + 1U;

#line 562
        }
        put_bits_0(outBits_2, pos_4, idxC_1[int(0)], 2U);

#line 563
        i_3 = 1U;
        for(;;)
        {

#line 564
            if(i_3 < 16U)
            {
            }
            else
            {

#line 564
                break;
            }

#line 564
            put_bits_0(outBits_2, pos_4, idxC_1[i_3], 3U);

#line 564
            i_3 = i_3 + 1U;

#line 564
        }

#line 555
    }

#line 567
    Bc7Cand_0 res_2;
    res_2.bits_1 = outBits_2;
    res_2.err_0 = totErr_5;
    return res_2;
}


#line 94 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn.slang"
[numthreads(8, 8, 1)]
void cs_encode_bcn_pair(uint3 gid_0 : SV_DispatchThreadID)
{

#line 95
    uint srcW_0 = u_bcn_0.dims_0.x;
    uint srcH_0 = u_bcn_0.dims_0.y;

    uint _S80 = max((srcH_0 + 3U) >> 2U, 1U);

#line 98
    bool normalW_0;
    if((gid_0.x) >= (max((srcW_0 + 3U) >> 2U, 1U)))
    {

#line 99
        normalW_0 = true;

#line 99
    }
    else
    {

#line 99
        normalW_0 = (gid_0.y) >= _S80;

#line 99
    }

#line 99
    if(normalW_0)
    {

#line 99
        return;
    }
    uint flags_0 = u_bcn_0.dims_0.w;
    bool skipTex0_0 = (flags_0 & 4U) != 0U;
    bool skipTex1_0 = (flags_0 & 8U) != 0U;
    if(skipTex0_0)
    {

#line 104
        normalW_0 = skipTex1_0;

#line 104
    }
    else
    {

#line 104
        normalW_0 = false;

#line 104
    }

#line 104
    if(normalW_0)
    {

#line 104
        return;
    }
    int2 _S81 = int2(int(srcW_0) - 1L, int(srcH_0) - 1L);
    int2 _S82 = int2(gid_0.xy * 4U);
    uint outIdx_0 = gid_0.y * u_bcn_0.dims_0.z + gid_0.x;
    bool uniW_0 = (flags_0 & 16U) != 0U;
    bool detailHybrid_0 = (flags_0 & 512U) != 0U;
    bool detailCompact_0 = (flags_0 & 1024U) != 0U;
    bool _S83 = (flags_0 & 2048U) != 0U;

#line 112
    uint dy_0;

#line 112
    uint dx_0;

#line 112
    float4 wS_0;


    if(!skipTex0_0)
    {

#line 116
        if(detailHybrid_0)
        {

#line 117
            float  nx_0[16L];
            float  ny_0[16L];

#line 118
            dy_0 = 0U;
            for(;;)
            {

#line 119
                if(dy_0 < 4U)
                {
                }
                else
                {

#line 119
                    break;
                }

#line 119
                dx_0 = 0U;
                for(;;)
                {

#line 120
                    if(dx_0 < 4U)
                    {
                    }
                    else
                    {

#line 120
                        break;
                    }
                    float4 n_0 = clamp(src1_0.Load(int3(min(_S82 + int2(int(dx_0), int(dy_0)), _S81), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f));
                    uint idx_1 = dy_0 * 4U + dx_0;
                    nx_0[idx_1] = round(n_0.x * 255.0f);
                    ny_0[idx_1] = round(n_0.y * 255.0f);

#line 120
                    dx_0 = dx_0 + 1U;

#line 120
                }

#line 119
                dy_0 = dy_0 + 1U;

#line 119
            }

#line 128
            uint2 rBlk_0 = encode_bc4_channel_0(nx_0);
            uint2 gBlk_0 = encode_bc4_channel_0(ny_0);
            bcOut0_0[outIdx_0] = uint4(rBlk_0.x, rBlk_0.y, gBlk_0.x, gBlk_0.y);

#line 116
        }
        else
        {

#line 132
            float4  px0_0[16L];

#line 132
            dy_0 = 0U;
            for(;;)
            {

#line 133
                if(dy_0 < 4U)
                {
                }
                else
                {

#line 133
                    break;
                }

#line 133
                dx_0 = 0U;
                for(;;)
                {

#line 134
                    if(dx_0 < 4U)
                    {
                    }
                    else
                    {

#line 134
                        break;
                    }
                    px0_0[dy_0 * 4U + dx_0] = round(clamp(src0_0.Load(int3(min(_S82 + int2(int(dx_0), int(dy_0)), _S81), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);

#line 134
                    dx_0 = dx_0 + 1U;

#line 134
                }

#line 133
                dy_0 = dy_0 + 1U;

#line 133
            }

#line 139
            if(uniW_0)
            {

#line 139
                wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 139
            }
            else
            {

#line 139
                wS_0 = float4(1.0f, 1.25f, 0.85000002384185791f, 1.1499999761581421f);

#line 139
            }

            bcOut0_0[outIdx_0] = encode_bc7_mode6_0(px0_0, wS_0).bits_1;

#line 116
        }

#line 115
    }

#line 147
    if(!skipTex1_0)
    {

#line 147
        Bc7Cand_0 best1_0;
        if(detailHybrid_0)
        {

#line 149
            float4  px1_0[16L];

#line 149
            dy_0 = 0U;
            for(;;)
            {

#line 150
                if(dy_0 < 4U)
                {
                }
                else
                {

#line 150
                    break;
                }

#line 150
                dx_0 = 0U;
                for(;;)
                {

#line 151
                    if(dx_0 < 4U)
                    {
                    }
                    else
                    {

#line 151
                        break;
                    }
                    int3 _S84 = int3(min(_S82 + int2(int(dx_0), int(dy_0)), _S81), int(0));

#line 153
                    float4 _S85 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 153
                    float4 _S86 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 153
                    float4 a_0 = clamp(src0_0.Load(_S84), _S85, _S86);
                    float4 n_1 = clamp(src1_0.Load(_S84), _S85, _S86);

                    px1_0[dy_0 * 4U + dx_0] = round(float4(a_0.w, n_1.z, n_1.w, dot(a_0.xyz, float3(0.29899999499320984f, 0.58700001239776611f, 0.11400000005960464f))) * 255.0f);

#line 151
                    dx_0 = dx_0 + 1U;

#line 151
                }

#line 150
                dy_0 = dy_0 + 1U;

#line 150
            }

#line 159
            if(uniW_0)
            {

#line 159
                wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 159
            }
            else
            {

#line 159
                wS_0 = float4(2.2000000476837158f, 1.1499999761581421f, 1.1499999761581421f, 0.89999997615814209f);

#line 159
            }
            if(srcW_0 <= 2U)
            {

#line 160
                normalW_0 = srcH_0 <= 2U;

#line 160
            }
            else
            {

#line 160
                normalW_0 = false;

#line 160
            }

#line 160
            if(normalW_0)
            {

#line 160
                wS_0 = float4(1.0f, 1.0f, 1.0f, 8.0f);

#line 160
            }


            Bc7Cand_0 best1_1 = encode_bc7_mode6_0(px1_0, wS_0);
            if((flags_0 & 1U) != 0U)
            {

                Bc7Cand_0 m5r1_0 = encode_bc7_mode5_0(px1_0, 1U, wS_0);
                if((m5r1_0.err_0) < (best1_1.err_0))
                {

#line 168
                    best1_0 = m5r1_0;

#line 168
                }
                else
                {

#line 168
                    best1_0 = best1_1;

#line 168
                }
                Bc7Cand_0 m5r2_0 = encode_bc7_mode5_0(px1_0, 2U, wS_0);
                if((m5r2_0.err_0) < (best1_0.err_0))
                {

#line 170
                    best1_0 = m5r2_0;

#line 170
                }
                Bc7Cand_0 m5r0_0 = encode_bc7_mode5_0(px1_0, 0U, wS_0);
                if((m5r0_0.err_0) < (best1_0.err_0))
                {

#line 172
                    best1_0 = m5r0_0;

#line 172
                }
                Bc7Cand_0 m4a_0 = encode_bc7_mode4_0(px1_0, 1U, 0U, wS_0);
                if((m4a_0.err_0) < (best1_0.err_0))
                {

#line 174
                    best1_0 = m4a_0;

#line 174
                }
                Bc7Cand_0 m4b_0 = encode_bc7_mode4_0(px1_0, 1U, 1U, wS_0);
                if((m4b_0.err_0) < (best1_0.err_0))
                {

#line 176
                    best1_0 = m4b_0;

#line 176
                }

#line 164
            }
            else
            {

#line 164
                best1_0 = best1_1;

#line 164
            }

#line 178
            bcOut1_0[outIdx_0] = best1_0.bits_1;

#line 148
        }
        else
        {

#line 148
            Bc7Cand_0 best1_2;

#line 148
            Bc7Cand_0 best1_3;

#line 179
            if(detailCompact_0)
            {

#line 180
                float4  px1_1[16L];

#line 180
                dy_0 = 0U;
                for(;;)
                {

#line 181
                    if(dy_0 < 4U)
                    {
                    }
                    else
                    {

#line 181
                        break;
                    }

#line 181
                    dx_0 = 0U;
                    for(;;)
                    {

#line 182
                        if(dx_0 < 4U)
                        {
                        }
                        else
                        {

#line 182
                            break;
                        }
                        int3 _S87 = int3(min(_S82 + int2(int(dx_0), int(dy_0)), _S81), int(0));

#line 184
                        float4 _S88 = float4(0.0f, 0.0f, 0.0f, 0.0f);

#line 184
                        float4 _S89 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 184
                        float4 a_1 = clamp(src0_0.Load(_S87), _S88, _S89);
                        float4 n_2 = clamp(src1_0.Load(_S87), _S88, _S89);

#line 185
                        float alphaCh_0;
                        if(_S83)
                        {

#line 186
                            alphaCh_0 = n_2.z;

#line 186
                        }
                        else
                        {

#line 186
                            alphaCh_0 = n_2.w;

#line 186
                        }
                        px1_1[dy_0 * 4U + dx_0] = round(float4(n_2.x, n_2.y, a_1.w, alphaCh_0) * 255.0f);

#line 182
                        dx_0 = dx_0 + 1U;

#line 182
                    }

#line 181
                    dy_0 = dy_0 + 1U;

#line 181
                }

#line 190
                if(uniW_0)
                {

#line 190
                    wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 190
                }
                else
                {

#line 190
                    wS_0 = float4(2.7999999523162842f, 2.7999999523162842f, 1.5f, 0.89999997615814209f);

#line 190
                }
                Bc7Cand_0 _S90 = encode_bc7_mode6_0(px1_1, wS_0);
                if((flags_0 & 1U) != 0U)
                {

#line 192
                    best1_0 = _S90;

#line 192
                    dx_0 = 1U;
                    for(;;)
                    {

#line 193
                        if(dx_0 <= 2U)
                        {
                        }
                        else
                        {

#line 193
                            break;
                        }

#line 194
                        Bc7Cand_0 m5_0 = encode_bc7_mode5_0(px1_1, dx_0, wS_0);
                        if((m5_0.err_0) < (best1_0.err_0))
                        {

#line 195
                            best1_2 = m5_0;

#line 195
                        }
                        else
                        {

#line 195
                            best1_2 = best1_0;

#line 195
                        }
                        Bc7Cand_0 m4a_1 = encode_bc7_mode4_0(px1_1, dx_0, 0U, wS_0);
                        if((m4a_1.err_0) < (best1_2.err_0))
                        {

#line 197
                            best1_3 = m4a_1;

#line 197
                        }
                        else
                        {

#line 197
                            best1_3 = best1_2;

#line 197
                        }
                        Bc7Cand_0 m4b_1 = encode_bc7_mode4_0(px1_1, dx_0, 1U, wS_0);
                        if((m4b_1.err_0) < (best1_3.err_0))
                        {

#line 199
                            best1_0 = m4b_1;

#line 199
                        }
                        else
                        {

#line 199
                            best1_0 = best1_3;

#line 199
                        }

#line 193
                        dx_0 = dx_0 + 1U;

#line 193
                    }

#line 201
                    Bc7Cand_0 m5r0_1 = encode_bc7_mode5_0(px1_1, 0U, wS_0);
                    if((m5r0_1.err_0) < (best1_0.err_0))
                    {

#line 202
                        best1_0 = m5r0_1;

#line 202
                    }

#line 192
                }
                else
                {

#line 192
                    best1_0 = _S90;

#line 192
                }

#line 204
                bcOut1_0[outIdx_0] = best1_0.bits_1;

#line 179
            }
            else
            {

#line 206
                float4  px1_2[16L];

#line 206
                dy_0 = 0U;
                for(;;)
                {

#line 207
                    if(dy_0 < 4U)
                    {
                    }
                    else
                    {

#line 207
                        break;
                    }

#line 207
                    dx_0 = 0U;
                    for(;;)
                    {

#line 208
                        if(dx_0 < 4U)
                        {
                        }
                        else
                        {

#line 208
                            break;
                        }
                        px1_2[dy_0 * 4U + dx_0] = round(clamp(src1_0.Load(int3(min(_S82 + int2(int(dx_0), int(dy_0)), _S81), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);

#line 208
                        dx_0 = dx_0 + 1U;

#line 208
                    }

#line 207
                    dy_0 = dy_0 + 1U;

#line 207
                }

#line 213
                if((flags_0 & 2U) != 0U)
                {

#line 214
                    float  nx_1[16L];
                    float  ny_1[16L];

#line 215
                    dx_0 = 0U;
                    for(;;)
                    {

#line 216
                        if(dx_0 < 16U)
                        {
                        }
                        else
                        {

#line 216
                            break;
                        }

#line 216
                        uint _S91 = dx_0;

#line 216
                        nx_1[dx_0] = px1_2[_S91].x;

#line 216
                        ny_1[dx_0] = px1_2[_S91].y;

#line 216
                        dx_0 = dx_0 + 1U;

#line 216
                    }
                    uint2 rBlk_1 = encode_bc4_channel_0(nx_1);
                    uint2 gBlk_1 = encode_bc4_channel_0(ny_1);
                    bcOut1_0[outIdx_0] = uint4(rBlk_1.x, rBlk_1.y, gBlk_1.x, gBlk_1.y);

#line 213
                }
                else
                {

#line 221
                    if((flags_0 & 256U) != 0U)
                    {

#line 221
                        normalW_0 = !uniW_0;

#line 221
                    }
                    else
                    {

#line 221
                        normalW_0 = false;

#line 221
                    }

#line 226
                    if(uniW_0)
                    {

#line 226
                        wS_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 226
                    }
                    else
                    {

#line 227
                        if(normalW_0)
                        {

#line 227
                            wS_0 = float4(2.7999999523162842f, 2.7999999523162842f, 0.75f, 0.89999997615814209f);

#line 227
                        }
                        else
                        {

#line 227
                            wS_0 = float4(1.4500000476837158f, 1.4500000476837158f, 1.0f, 0.85000002384185791f);

#line 227
                        }

#line 226
                    }

                    Bc7Cand_0 _S92 = encode_bc7_mode6_0(px1_2, wS_0);
                    if((flags_0 & 1U) != 0U)
                    {

#line 229
                        best1_0 = _S92;

#line 229
                        dx_0 = 1U;
                        for(;;)
                        {

#line 230
                            if(dx_0 <= 2U)
                            {
                            }
                            else
                            {

#line 230
                                break;
                            }

#line 231
                            Bc7Cand_0 m5_1 = encode_bc7_mode5_0(px1_2, dx_0, wS_0);
                            if((m5_1.err_0) < (best1_0.err_0))
                            {

#line 232
                                best1_2 = m5_1;

#line 232
                            }
                            else
                            {

#line 232
                                best1_2 = best1_0;

#line 232
                            }
                            if(normalW_0)
                            {

#line 234
                                Bc7Cand_0 m4a_2 = encode_bc7_mode4_0(px1_2, dx_0, 0U, wS_0);
                                if((m4a_2.err_0) < (best1_2.err_0))
                                {

#line 235
                                    best1_3 = m4a_2;

#line 235
                                }
                                else
                                {

#line 235
                                    best1_3 = best1_2;

#line 235
                                }
                                Bc7Cand_0 m4b_2 = encode_bc7_mode4_0(px1_2, dx_0, 1U, wS_0);

#line 236
                                Bc7Cand_0 best1_4;
                                if((m4b_2.err_0) < (best1_3.err_0))
                                {

#line 237
                                    best1_4 = m4b_2;

#line 237
                                }
                                else
                                {

#line 237
                                    best1_4 = best1_3;

#line 237
                                }

#line 237
                                best1_0 = best1_4;

#line 233
                            }
                            else
                            {

#line 233
                                best1_0 = best1_2;

#line 233
                            }

#line 230
                            dx_0 = dx_0 + 1U;

#line 230
                        }

#line 229
                    }
                    else
                    {

#line 229
                        best1_0 = _S92;

#line 229
                    }

#line 241
                    bcOut1_0[outIdx_0] = best1_0.bits_1;

#line 213
                }

#line 179
            }

#line 148
        }

#line 147
    }

#line 245
    return;
}

