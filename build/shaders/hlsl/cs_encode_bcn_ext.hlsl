#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 8 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn_ext.slang"
struct BcnExtCfg_0
{
    uint4 dims_0;
    float4 meta_0;
};


#line 26
cbuffer u_bcn_0 : register(b0)
{
    BcnExtCfg_0 u_bcn_0;
}

#line 27
Texture2D<float4 > src0_0 : register(t0);



RWStructuredBuffer<uint4 > bcOut0_0 : register(u2);


#line 28
Texture2D<float4 > src1_0 : register(t1);



RWStructuredBuffer<uint4 > bcOut1_0 : register(u3);


#line 53 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_bcn_common.slang"
static const float  W2_F_0[int(4)] = { 0.0f, 21.0f, 43.0f, 64.0f };

#line 49
static const float  W4_F_0[int(16)] = { 0.0f, 4.0f, 9.0f, 13.0f, 17.0f, 21.0f, 26.0f, 30.0f, 34.0f, 38.0f, 43.0f, 47.0f, 51.0f, 55.0f, 60.0f, 64.0f };

#line 224 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn_ext.slang"
void aniso_sign_align_block_0(inout float4  px_0[int(16)])
{

#line 224
    float maxS_0 = -1.0f;

#line 224
    uint refIdx_0 = 0U;

#line 224
    uint i_0 = 0U;


    for(;;)
    {

#line 227
        if(i_0 < 16U)
        {
        }
        else
        {

#line 227
            break;
        }

#line 228
        if((px_0[i_0].z) > maxS_0)
        {

#line 228
            maxS_0 = px_0[i_0].z;

#line 228
            refIdx_0 = i_0;

#line 228
        }

#line 227
        i_0 = i_0 + 1U;

#line 227
    }

#line 233
    if(maxS_0 <= 2.5f)
    {

#line 233
        return;
    }

#line 234
    float2 refXY_0 = px_0[refIdx_0].xy;
    float2 _S1 = float2(127.5f, 127.5f);

#line 235
    float2 _S2 = refXY_0 - _S1;

#line 235
    i_0 = 0U;
    for(;;)
    {

#line 236
        if(i_0 < 16U)
        {
        }
        else
        {

#line 236
            break;
        }

#line 237
        if((px_0[i_0].z) <= 2.5f)
        {

#line 238
            px_0[i_0][int(0)] = refXY_0.x;
            px_0[i_0][int(1)] = refXY_0.y;

#line 237
        }
        else
        {


            if((dot(px_0[i_0].xy - _S1, _S2)) < 0.0f)
            {

#line 243
                px_0[i_0][int(0)] = clamp(255.0f - px_0[i_0].x, 0.0f, 255.0f);
                px_0[i_0][int(1)] = clamp(255.0f - px_0[i_0].y, 0.0f, 255.0f);

#line 242
            }

#line 237
        }

#line 236
        i_0 = i_0 + 1U;

#line 236
    }

#line 248
    return;
}


#line 30 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_bcn_common.slang"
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
            w_0[int(1)] = (w_0[int(1)]) | val_0;

#line 32
        }
        else
        {

#line 33
            if(idx_0 == 2U)
            {

#line 33
                w_0[int(2)] = (w_0[int(2)]) | val_0;

#line 33
            }
            else
            {

#line 34
                w_0[int(3)] = (w_0[int(3)]) | val_0;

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


#line 55
struct Bc7Cand_0
{
    uint4 bits_0;
    float err_0;
};

Bc7Cand_0 encode_bc7_mode6_0(float4  px_1[int(16)], float4 chW_0)
{

#line 61
    float4 acc_0;

#line 61
    uint qLo_0;
    float4 _S3 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    float4 _S4 = float4(255.0f, 255.0f, 255.0f, 255.0f);

#line 63
    float4 cMin_0 = _S4;

#line 63
    float4 cMax_0 = _S3;

#line 63
    uint i_1 = 0U;

#line 63
    float4 mu_0 = _S3;

    for(;;)
    {

#line 65
        if(i_1 < 16U)
        {
        }
        else
        {

#line 65
            break;
        }

#line 66
        float4 mu_1 = mu_0 + px_1[i_1];
        float4 _S5 = min(cMin_0, px_1[i_1]);
        float4 _S6 = max(cMax_0, px_1[i_1]);

#line 65
        uint _S7 = i_1 + 1U;

#line 65
        cMin_0 = _S5;

#line 65
        cMax_0 = _S6;

#line 65
        i_1 = _S7;

#line 65
        mu_0 = mu_1;

#line 65
    }

#line 70
    float4 mu_2 = mu_0 * 0.0625f;

    float4 dir_0 = (cMax_0 - cMin_0) * chW_0;

#line 72
    float4 dir_1;
    if((dot(dir_0, dir_0)) < 9.99999997475242708e-07f)
    {

#line 73
        dir_1 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 73
    }
    else
    {

#line 73
        dir_1 = dir_0;

#line 73
    }

#line 73
    dir_1 = normalize(dir_1);

#line 73
    uint it_0 = 0U;

    for(;;)
    {

#line 75
        if(it_0 < 3U)
        {
        }
        else
        {

#line 75
            break;
        }

#line 75
        i_1 = 0U;

#line 75
        acc_0 = _S3;

        for(;;)
        {

#line 77
            if(i_1 < 16U)
            {
            }
            else
            {

#line 77
                break;
            }

#line 78
            float4 d_0 = (px_1[i_1] - mu_2) * chW_0;
            float4 acc_1 = acc_0 + d_0 * dot(d_0, dir_1);

#line 77
            i_1 = i_1 + 1U;

#line 77
            acc_0 = acc_1;

#line 77
        }



        float l2_0 = dot(acc_0, acc_0);
        if(l2_0 > 9.99999997475242708e-07f)
        {

#line 82
            dir_1 = acc_0 * rsqrt(l2_0);

#line 82
        }

#line 75
        it_0 = it_0 + 1U;

#line 75
    }

#line 75
    float tMin_0 = 1.0e+09f;

#line 75
    float tMax_0 = -1.0e+09f;

#line 75
    i_1 = 0U;

#line 87
    for(;;)
    {

#line 87
        if(i_1 < 16U)
        {
        }
        else
        {

#line 87
            break;
        }

#line 88
        float t_0 = dot((px_1[i_1] - mu_2) * chW_0, dir_1);
        float _S8 = min(tMin_0, t_0);
        float _S9 = max(tMax_0, t_0);

#line 87
        uint _S10 = i_1 + 1U;

#line 87
        tMin_0 = _S8;

#line 87
        tMax_0 = _S9;

#line 87
        i_1 = _S10;

#line 87
    }

#line 92
    float4 invW_0 = float4(1.0f, 1.0f, 1.0f, 1.0f) / max(chW_0, float4(0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f));
    float4 ep0_0 = clamp(mu_2 + dir_1 * tMin_0 * invW_0, _S3, _S4);
    float4 ep1_0 = clamp(mu_2 + dir_1 * tMax_0 * invW_0, _S3, _S4);

    float4 dSpan_0 = (ep1_0 - ep0_0) * chW_0;
    float dLen2_0 = dot(dSpan_0, dSpan_0);

#line 97
    float4 ep0_1;

#line 97
    float4 ep1_1;

#line 97
    float bestErr_0;

#line 97
    float totErr_0;

#line 97
    float u_0;
    if(dLen2_0 > 0.00009999999747379f)
    {

#line 98
        i_1 = 0U;

#line 98
        bestErr_0 = 0.0f;

#line 98
        totErr_0 = 0.0f;

#line 98
        u_0 = 0.0f;

#line 98
        acc_0 = _S3;

#line 98
        float4 b1_0 = _S3;



        for(;;)
        {

#line 102
            if(i_1 < 16U)
            {
            }
            else
            {

#line 102
                break;
            }

            float w_2 = W4_F_0[uint(round(clamp(dot((px_1[i_1] - ep0_0) * chW_0, dSpan_0) / dLen2_0, 0.0f, 1.0f) * 15.0f))] * 0.015625f;
            float omw_0 = 1.0f - w_2;
            float a00_0 = bestErr_0 + omw_0 * omw_0;
            float a01_0 = totErr_0 + omw_0 * w_2;
            float a11_0 = u_0 + w_2 * w_2;
            float4 b0_0 = acc_0 + omw_0 * px_1[i_1];
            float4 b1_1 = b1_0 + w_2 * px_1[i_1];

#line 102
            i_1 = i_1 + 1U;

#line 102
            bestErr_0 = a00_0;

#line 102
            totErr_0 = a01_0;

#line 102
            u_0 = a11_0;

#line 102
            acc_0 = b0_0;

#line 102
            b1_0 = b1_1;

#line 102
        }

#line 113
        float det_0 = bestErr_0 * u_0 - totErr_0 * totErr_0;
        if(det_0 > 0.00009999999747379f)
        {

#line 115
            float invD_0 = 1.0f / det_0;

            float4 _S11 = clamp((bestErr_0 * b1_0 - totErr_0 * acc_0) * invD_0, _S3, _S4);

#line 117
            ep0_1 = clamp((u_0 * acc_0 - totErr_0 * b1_0) * invD_0, _S3, _S4);

#line 117
            ep1_1 = _S11;

#line 114
        }
        else
        {

#line 114
            ep0_1 = ep0_0;

#line 114
            ep1_1 = ep1_0;

#line 114
        }

#line 98
    }
    else
    {

#line 98
        ep0_1 = ep0_0;

#line 98
        ep1_1 = ep1_0;

#line 98
    }

#line 122
    uint4 _S12 = uint4(0U, 0U, 0U, 0U);



    uint  bestIdx_0[int(16)];

#line 126
    i_1 = 0U;
    for(;;)
    {

#line 127
        if(i_1 < 16U)
        {
        }
        else
        {

#line 127
            break;
        }

#line 127
        bestIdx_0[i_1] = 0U;

#line 127
        i_1 = i_1 + 1U;

#line 127
    }

#line 127
    bestErr_0 = 1.00000001504746622e+30f;

#line 127
    uint4 bestE0_0 = _S12;

#line 127
    uint4 bestE1_0 = _S12;

#line 127
    uint bestP0_0 = 0U;

#line 127
    uint bestP1_0 = 0U;

#line 127
    uint pBits_0 = 0U;

    for(;;)
    {

#line 129
        if(pBits_0 < 4U)
        {
        }
        else
        {

#line 129
            break;
        }

#line 130
        uint p0_0 = pBits_0 & 1U;
        uint p1_0 = (pBits_0 >> 1U) & 1U;
        float4 _S13 = float4(127.0f, 127.0f, 127.0f, 127.0f);

#line 132
        uint4 _S14 = uint4(clamp(floor((ep0_1 - float(p0_0)) * 0.5f + 0.5f), _S3, _S13));
        uint4 _S15 = uint4(clamp(floor((ep1_1 - float(p1_0)) * 0.5f + 0.5f), _S3, _S13));
        float4 _S16 = float4((_S14 << 1U) | p0_0);
        float4 _S17 = float4((_S15 << 1U) | p1_0);
        float4 span_0 = (_S17 - _S16) * chW_0;
        float _S18 = dot(span_0, span_0);

        uint  curIdx_0[int(16)];

#line 139
        i_1 = 0U;

#line 139
        totErr_0 = 0.0f;
        for(;;)
        {

#line 140
            if(i_1 < 16U)
            {
            }
            else
            {

#line 140
                break;
            }

#line 141
            if(_S18 > 0.00009999999747379f)
            {

#line 141
                u_0 = clamp(dot((px_1[i_1] - _S16) * chW_0, span_0) / _S18, 0.0f, 1.0f);

#line 141
            }
            else
            {

#line 141
                u_0 = 0.0f;

#line 141
            }
            uint _S19 = min(uint(floor(u_0 * 15.0f + 0.5f)), 15U);


            if(_S19 > 0U)
            {

#line 145
                qLo_0 = _S19 - 1U;

#line 145
            }
            else
            {

#line 145
                qLo_0 = 0U;

#line 145
            }
            if(_S19 < 15U)
            {

#line 146
                it_0 = _S19 + 1U;

#line 146
            }
            else
            {

#line 146
                it_0 = 15U;

#line 146
            }

#line 146
            float eBest_0 = 1.00000001504746622e+30f;

#line 146
            uint qBest_0 = _S19;

#line 146
            uint qc_0 = qLo_0;
            for(;;)
            {

#line 147
                if(qc_0 <= it_0)
                {
                }
                else
                {

#line 147
                    break;
                }

                float4 diff_0 = (px_1[i_1] - floor(((64.0f - W4_F_0[qc_0]) * _S16 + W4_F_0[qc_0] * _S17 + 32.0f) * 0.015625f)) * chW_0;
                float err_1 = dot(diff_0, diff_0);
                if(err_1 < eBest_0)
                {

#line 152
                    eBest_0 = err_1;

#line 152
                    qBest_0 = qc_0;

#line 152
                }

#line 147
                qc_0 = qc_0 + 1U;

#line 147
            }

#line 154
            curIdx_0[i_1] = qBest_0;
            float totErr_1 = totErr_0 + eBest_0;

#line 140
            i_1 = i_1 + 1U;

#line 140
            totErr_0 = totErr_1;

#line 140
        }

#line 157
        if(totErr_0 < bestErr_0)
        {

#line 157
            qLo_0 = 0U;

#line 163
            for(;;)
            {

#line 163
                if(qLo_0 < 16U)
                {
                }
                else
                {

#line 163
                    break;
                }

#line 163
                bestIdx_0[qLo_0] = curIdx_0[qLo_0];

#line 163
                qLo_0 = qLo_0 + 1U;

#line 163
            }

#line 163
            bestErr_0 = totErr_0;

#line 163
            bestE0_0 = _S14;

#line 163
            bestE1_0 = _S15;

#line 163
            bestP0_0 = p0_0;

#line 163
            bestP1_0 = p1_0;

#line 157
        }

#line 129
        pBits_0 = pBits_0 + 1U;

#line 129
    }

#line 167
    if((bestIdx_0[int(0)]) >= 8U)
    {

#line 167
        i_1 = 0U;


        for(;;)
        {

#line 170
            if(i_1 < 16U)
            {
            }
            else
            {

#line 170
                break;
            }

#line 170
            bestIdx_0[i_1] = 15U - bestIdx_0[i_1];

#line 170
            i_1 = i_1 + 1U;

#line 170
        }

#line 122
        uint4 _S20 = bestE0_0;

        uint _S21 = bestP0_0;

#line 124
        bestE0_0 = bestE1_0;

#line 124
        bestE1_0 = _S20;

#line 124
        bestP0_0 = bestP1_0;

#line 124
        bestP1_0 = _S21;

#line 167
    }

#line 173
    uint4 outBits_0 = _S12;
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

#line 186
    i_1 = 1U;
    for(;;)
    {

#line 187
        if(i_1 < 16U)
        {
        }
        else
        {

#line 187
            break;
        }

#line 187
        put_bits_0(outBits_0, pos_1, bestIdx_0[i_1], 4U);

#line 187
        i_1 = i_1 + 1U;

#line 187
    }

    Bc7Cand_0 res_0;
    res_0.bits_0 = outBits_0;
    res_0.err_0 = bestErr_0;
    return res_0;
}


Bc7Cand_0 encode_bc7_mode5_0(float4  px_2[int(16)], uint rot_0, float4 chW_1)
{

#line 196
    uint bestC_0;

#line 196
    uint qc_1;
    float3  rgb_0[int(16)];
    float  alp_0[int(16)];

#line 198
    uint i_2;

#line 198
    float3 wRgb_0;

#line 198
    float wAlp_0;


    if(rot_0 == 1U)
    {

#line 202
        float3 _S22 = float3(chW_1.w, chW_1.y, chW_1.z);

#line 202
        float _S23 = chW_1.x;

#line 202
        i_2 = 0U;
        for(;;)
        {

#line 203
            if(i_2 < 16U)
            {
            }
            else
            {

#line 203
                break;
            }

#line 203
            rgb_0[i_2] = float3(px_2[i_2].w, px_2[i_2].y, px_2[i_2].z);

#line 203
            alp_0[i_2] = px_2[i_2].x;

#line 203
            i_2 = i_2 + 1U;

#line 203
        }

#line 203
        wRgb_0 = _S22;

#line 203
        wAlp_0 = _S23;

#line 201
    }
    else
    {
        if(rot_0 == 2U)
        {

#line 205
            float3 _S24 = float3(chW_1.x, chW_1.w, chW_1.z);

#line 205
            float _S25 = chW_1.y;

#line 205
            i_2 = 0U;
            for(;;)
            {

#line 206
                if(i_2 < 16U)
                {
                }
                else
                {

#line 206
                    break;
                }

#line 206
                rgb_0[i_2] = float3(px_2[i_2].x, px_2[i_2].w, px_2[i_2].z);

#line 206
                alp_0[i_2] = px_2[i_2].y;

#line 206
                i_2 = i_2 + 1U;

#line 206
            }

#line 206
            wRgb_0 = _S24;

#line 206
            wAlp_0 = _S25;

#line 204
        }
        else
        {

            float3 _S26 = float3(chW_1.x, chW_1.y, chW_1.z);

#line 208
            float _S27 = chW_1.w;

#line 208
            i_2 = 0U;
            for(;;)
            {

#line 209
                if(i_2 < 16U)
                {
                }
                else
                {

#line 209
                    break;
                }

#line 209
                rgb_0[i_2] = px_2[i_2].xyz;

#line 209
                alp_0[i_2] = px_2[i_2].w;

#line 209
                i_2 = i_2 + 1U;

#line 209
            }

#line 209
            wRgb_0 = _S26;

#line 209
            wAlp_0 = _S27;

#line 204
        }

#line 201
    }

#line 212
    float3 _S28 = float3(0.0f, 0.0f, 0.0f);
    float3 _S29 = float3(255.0f, 255.0f, 255.0f);

#line 213
    float3 cMin_1 = _S29;

#line 213
    float3 cMax_1 = _S28;

#line 213
    float aMin_0 = 255.0f;

#line 213
    float aMax_0 = 0.0f;

#line 213
    i_2 = 0U;

#line 213
    float3 mu_3 = _S28;



    for(;;)
    {

#line 217
        if(i_2 < 16U)
        {
        }
        else
        {

#line 217
            break;
        }

#line 218
        float3 mu_4 = mu_3 + rgb_0[i_2];
        float3 _S30 = min(cMin_1, rgb_0[i_2]);
        float3 _S31 = max(cMax_1, rgb_0[i_2]);
        float _S32 = min(aMin_0, alp_0[i_2]);
        float _S33 = max(aMax_0, alp_0[i_2]);

#line 217
        uint _S34 = i_2 + 1U;

#line 217
        cMin_1 = _S30;

#line 217
        cMax_1 = _S31;

#line 217
        aMin_0 = _S32;

#line 217
        aMax_0 = _S33;

#line 217
        i_2 = _S34;

#line 217
        mu_3 = mu_4;

#line 217
    }

#line 224
    float3 mu_5 = mu_3 * 0.0625f;

    float3 dir_2 = (cMax_1 - cMin_1) * wRgb_0;

#line 226
    float3 dir_3;
    if((dot(dir_2, dir_2)) < 9.99999997475242708e-07f)
    {

#line 227
        dir_3 = float3(1.0f, 1.0f, 1.0f);

#line 227
    }
    else
    {

#line 227
        dir_3 = dir_2;

#line 227
    }

#line 227
    dir_3 = normalize(dir_3);

#line 227
    uint it_1 = 0U;

    for(;;)
    {

#line 229
        if(it_1 < 3U)
        {
        }
        else
        {

#line 229
            break;
        }

#line 229
        i_2 = 0U;

#line 229
        float3 acc_2 = _S28;

        for(;;)
        {

#line 231
            if(i_2 < 16U)
            {
            }
            else
            {

#line 231
                break;
            }

#line 232
            float3 d_1 = (rgb_0[i_2] - mu_5) * wRgb_0;
            float3 acc_3 = acc_2 + d_1 * dot(d_1, dir_3);

#line 231
            i_2 = i_2 + 1U;

#line 231
            acc_2 = acc_3;

#line 231
        }



        float l2_1 = dot(acc_2, acc_2);
        if(l2_1 > 9.99999997475242708e-07f)
        {

#line 236
            dir_3 = acc_2 * rsqrt(l2_1);

#line 236
        }

#line 229
        it_1 = it_1 + 1U;

#line 229
    }

#line 229
    float tMin_1 = 1.0e+09f;

#line 229
    float tMax_1 = -1.0e+09f;

#line 229
    i_2 = 0U;

#line 240
    for(;;)
    {

#line 240
        if(i_2 < 16U)
        {
        }
        else
        {

#line 240
            break;
        }

#line 241
        float t_1 = dot((rgb_0[i_2] - mu_5) * wRgb_0, dir_3);
        float _S35 = min(tMin_1, t_1);
        float _S36 = max(tMax_1, t_1);

#line 240
        uint _S37 = i_2 + 1U;

#line 240
        tMin_1 = _S35;

#line 240
        tMax_1 = _S36;

#line 240
        i_2 = _S37;

#line 240
    }

#line 245
    float3 invW_1 = float3(1.0f, 1.0f, 1.0f) / max(wRgb_0, float3(0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f));



    float3 _S38 = float3(127.0f, 127.0f, 127.0f);

#line 249
    uint3 _S39 = uint3(clamp(floor(clamp(mu_5 + dir_3 * tMin_1 * invW_1, _S28, _S29) * 0.49803921580314636f + 0.5f), _S28, _S38));
    uint3 _S40 = uint3(clamp(floor(clamp(mu_5 + dir_3 * tMax_1 * invW_1, _S28, _S29) * 0.49803921580314636f + 0.5f), _S28, _S38));
    float3 _S41 = float3((_S39 << 1U) | (_S39 >> 6U));
    float3 _S42 = float3((_S40 << 1U) | (_S40 >> 6U));

    uint qa0_0 = uint(clamp(round(aMin_0), 0.0f, 255.0f));
    uint qa1_0 = uint(clamp(round(aMax_0), 0.0f, 255.0f));
    float _S43 = float(qa0_0);
    float _S44 = float(qa1_0);

    uint  idxC_0[int(16)];
    uint  idxA_0[int(16)];

#line 260
    i_2 = 0U;

#line 260
    float totErr_2 = 0.0f;

    for(;;)
    {

#line 262
        if(i_2 < 16U)
        {
        }
        else
        {

#line 262
            break;
        }

#line 262
        float eBestC_0 = 1.00000001504746622e+30f;

#line 262
        bestC_0 = 0U;

#line 262
        qc_1 = 0U;


        for(;;)
        {

#line 265
            if(qc_1 < 4U)
            {
            }
            else
            {

#line 265
                break;
            }

            float3 diff_1 = (rgb_0[i_2] - floor(((64.0f - W2_F_0[qc_1]) * _S41 + W2_F_0[qc_1] * _S42 + 32.0f) * 0.015625f)) * wRgb_0;
            float err_2 = dot(diff_1, diff_1);
            if(err_2 < eBestC_0)
            {

#line 270
                eBestC_0 = err_2;

#line 270
                bestC_0 = qc_1;

#line 270
            }

#line 265
            qc_1 = qc_1 + 1U;

#line 265
        }

#line 272
        idxC_0[i_2] = bestC_0;
        float totErr_3 = totErr_2 + eBestC_0;

#line 273
        float eBestA_0 = 1.00000001504746622e+30f;

#line 273
        uint bestA_0 = 0U;

#line 273
        uint qa_0 = 0U;



        for(;;)
        {

#line 277
            if(qa_0 < 4U)
            {
            }
            else
            {

#line 277
                break;
            }

            float diff_2 = (alp_0[i_2] - floor(((64.0f - W2_F_0[qa_0]) * _S43 + W2_F_0[qa_0] * _S44 + 32.0f) * 0.015625f)) * wAlp_0;
            float err_3 = diff_2 * diff_2;
            if(err_3 < eBestA_0)
            {

#line 282
                eBestA_0 = err_3;

#line 282
                bestA_0 = qa_0;

#line 282
            }

#line 277
            qa_0 = qa_0 + 1U;

#line 277
        }

#line 284
        idxA_0[i_2] = bestA_0;
        float totErr_4 = totErr_3 + eBestA_0;

#line 262
        i_2 = i_2 + 1U;

#line 262
        totErr_2 = totErr_4;

#line 262
    }

#line 262
    uint3 q0_0;

#line 262
    uint3 q1_0;

#line 288
    if((idxC_0[int(0)]) >= 2U)
    {

#line 288
        i_2 = 0U;

        for(;;)
        {

#line 290
            if(i_2 < 16U)
            {
            }
            else
            {

#line 290
                break;
            }

#line 290
            idxC_0[i_2] = 3U - idxC_0[i_2];

#line 290
            i_2 = i_2 + 1U;

#line 290
        }

#line 290
        q0_0 = _S40;

#line 290
        q1_0 = _S39;

#line 288
    }
    else
    {

#line 288
        q0_0 = _S39;

#line 288
        q1_0 = _S40;

#line 288
    }



    if((idxA_0[int(0)]) >= 2U)
    {

#line 292
        i_2 = 0U;

        for(;;)
        {

#line 294
            if(i_2 < 16U)
            {
            }
            else
            {

#line 294
                break;
            }

#line 294
            idxA_0[i_2] = 3U - idxA_0[i_2];

#line 294
            i_2 = i_2 + 1U;

#line 294
        }

#line 294
        bestC_0 = qa1_0;

#line 294
        qc_1 = qa0_0;

#line 292
    }
    else
    {

#line 292
        bestC_0 = qa0_0;

#line 292
        qc_1 = qa1_0;

#line 292
    }

#line 297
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

#line 309
    i_2 = 1U;
    for(;;)
    {

#line 310
        if(i_2 < 16U)
        {
        }
        else
        {

#line 310
            break;
        }

#line 310
        put_bits_0(outBits_1, pos_2, idxC_0[i_2], 2U);

#line 310
        i_2 = i_2 + 1U;

#line 310
    }
    put_bits_0(outBits_1, pos_2, idxA_0[int(0)], 1U);

#line 311
    i_2 = 1U;
    for(;;)
    {

#line 312
        if(i_2 < 16U)
        {
        }
        else
        {

#line 312
            break;
        }

#line 312
        put_bits_0(outBits_1, pos_2, idxA_0[i_2], 2U);

#line 312
        i_2 = i_2 + 1U;

#line 312
    }

    Bc7Cand_0 res_1;
    res_1.bits_0 = outBits_1;
    res_1.err_0 = totErr_2;
    return res_1;
}


uint2 encode_bc4_channel_0(float  vals_0[int(16)])
{

#line 321
    float vMin_0 = 255.0f;

#line 321
    float vMax_0 = 0.0f;

#line 321
    uint i_3 = 0U;


    for(;;)
    {

#line 324
        if(i_3 < 16U)
        {
        }
        else
        {

#line 324
            break;
        }

#line 325
        float _S45 = min(vMin_0, vals_0[i_3]);
        float _S46 = max(vMax_0, vals_0[i_3]);

#line 324
        uint _S47 = i_3 + 1U;

#line 324
        vMin_0 = _S45;

#line 324
        vMax_0 = _S46;

#line 324
        i_3 = _S47;

#line 324
    }



    uint e0_0 = uint(clamp(round(vMax_0), 0.0f, 255.0f));
    uint e1_0 = uint(clamp(round(vMin_0), 0.0f, 255.0f));
    if(e0_0 == e1_0)
    {

#line 331
        return uint2(e0_0 | (e1_0 << 8U), 0U);
    }
    float f0_0 = float(e0_0);
    float f1_0 = float(e1_0);
    float  _S48[int(8)] = { f0_0, f1_0, floor((6.0f * f0_0 + f1_0 + 3.5f) / 7.0f), floor((5.0f * f0_0 + 2.0f * f1_0 + 3.5f) / 7.0f), floor((4.0f * f0_0 + 3.0f * f1_0 + 3.5f) / 7.0f), floor((3.0f * f0_0 + 4.0f * f1_0 + 3.5f) / 7.0f), floor((2.0f * f0_0 + 5.0f * f1_0 + 3.5f) / 7.0f), floor((f0_0 + 6.0f * f1_0 + 3.5f) / 7.0f) };

#line 344
    uint4 bits_1 = uint4(0U, 0U, 0U, 0U);
    uint pos_3 = 0U;
    put_bits_0(bits_1, pos_3, e0_0, 8U);
    put_bits_0(bits_1, pos_3, e1_0, 8U);

#line 347
    i_3 = 0U;
    for(;;)
    {

#line 348
        if(i_3 < 16U)
        {
        }
        else
        {

#line 348
            break;
        }

#line 348
        float bestE_0 = 1.00000001504746622e+30f;

#line 348
        uint bestK_0 = 0U;

#line 348
        uint k_0 = 0U;


        for(;;)
        {

#line 351
            if(k_0 < 8U)
            {
            }
            else
            {

#line 351
                break;
            }

#line 352
            float d_2 = vals_0[i_3] - _S48[k_0];
            float e_0 = d_2 * d_2;
            if(e_0 < bestE_0)
            {

#line 354
                bestE_0 = e_0;

#line 354
                bestK_0 = k_0;

#line 354
            }

#line 351
            k_0 = k_0 + 1U;

#line 351
        }

#line 356
        put_bits_0(bits_1, pos_3, bestK_0, 3U);

#line 348
        i_3 = i_3 + 1U;

#line 348
    }

#line 358
    return uint2(bits_1.x, bits_1.y);
}


#line 257 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn_ext.slang"
[numthreads(8, 8, 1)]
void cs_encode_bcn_ext(uint3 gid_0 : SV_DispatchThreadID)
{

#line 258
    uint srcW_0 = u_bcn_0.dims_0.x;
    uint srcH_0 = u_bcn_0.dims_0.y;

    uint _S49 = max((srcH_0 + 3U) >> 2U, 1U);

#line 261
    bool _S50;
    if((gid_0.x) >= (max((srcW_0 + 3U) >> 2U, 1U)))
    {

#line 262
        _S50 = true;

#line 262
    }
    else
    {

#line 262
        _S50 = (gid_0.y) >= _S49;

#line 262
    }

#line 262
    if(_S50)
    {

#line 262
        return;
    }
    uint flags_0 = u_bcn_0.dims_0.w;
    bool skipTex0_0 = (flags_0 & 4U) != 0U;
    bool skipTex1_0 = (flags_0 & 8U) != 0U;
    if(skipTex0_0)
    {

#line 267
        _S50 = skipTex1_0;

#line 267
    }
    else
    {

#line 267
        _S50 = false;

#line 267
    }

#line 267
    if(_S50)
    {

#line 267
        return;
    }
    int2 _S51 = int2(int(srcW_0) - int(1), int(srcH_0) - int(1));
    int2 _S52 = int2(gid_0.xy * 4U);
    uint outIdx_0 = gid_0.y * u_bcn_0.dims_0.z + gid_0.x;
    bool uniW_0 = (flags_0 & 16U) != 0U;
    bool doMode5Tex1_0 = (flags_0 & 1U) != 0U;
    bool doBc5Tex1_0 = (flags_0 & 2U) != 0U;
    bool tex0Mode5Alpha_0 = (flags_0 & 32U) != 0U;
    bool tex1AnisoAlign_0 = (flags_0 & 64U) != 0U;
    bool tex0AnisoAlign_0 = (flags_0 & 128U) != 0U;

#line 277
    uint dy_0;

#line 277
    uint dx_0;

#line 277
    float4 wN_0;

#line 277
    Bc7Cand_0 best1_0;

    if(!skipTex0_0)
    {

#line 280
        float4  px0_0[int(16)];

#line 280
        dy_0 = 0U;
        for(;;)
        {

#line 281
            if(dy_0 < 4U)
            {
            }
            else
            {

#line 281
                break;
            }

#line 281
            dx_0 = 0U;
            for(;;)
            {

#line 282
                if(dx_0 < 4U)
                {
                }
                else
                {

#line 282
                    break;
                }
                px0_0[dy_0 * 4U + dx_0] = round(clamp(src0_0.Load(int3(min(_S52 + int2(int(dx_0), int(dy_0)), _S51), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);

#line 282
                dx_0 = dx_0 + 1U;

#line 282
            }

#line 281
            dy_0 = dy_0 + 1U;

#line 281
        }

#line 287
        if(tex0AnisoAlign_0)
        {

#line 288
            aniso_sign_align_block_0(px0_0);

#line 287
        }



        if(tex0Mode5Alpha_0)
        {

#line 291
            if(uniW_0)
            {

#line 291
                wN_0 = float4(1.0f, 1.0f, 1.0f, 2.0f);

#line 291
            }
            else
            {

#line 291
                wN_0 = float4(1.0f, 1.25f, 0.85000002384185791f, 2.0f);

#line 291
            }

#line 291
        }
        else
        {

#line 292
            if(uniW_0)
            {

#line 292
                wN_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 292
            }
            else
            {

#line 292
                wN_0 = float4(1.0f, 1.25f, 0.85000002384185791f, 1.14999997615814209f);

#line 292
            }

#line 291
        }

        Bc7Cand_0 c0_0 = encode_bc7_mode6_0(px0_0, wN_0);
        if(tex0Mode5Alpha_0)
        {

#line 295
            Bc7Cand_0 m5a_0 = encode_bc7_mode5_0(px0_0, 0U, wN_0);
            if((m5a_0.err_0) < (c0_0.err_0))
            {

#line 296
                best1_0 = m5a_0;

#line 296
            }
            else
            {

#line 296
                best1_0 = c0_0;

#line 296
            }

#line 294
        }
        else
        {

#line 294
            best1_0 = c0_0;

#line 294
        }



        bcOut0_0[outIdx_0] = best1_0.bits_0;

#line 279
    }

#line 301
    if(!skipTex1_0)
    {

#line 302
        float4  px1_0[int(16)];

#line 302
        dy_0 = 0U;
        for(;;)
        {

#line 303
            if(dy_0 < 4U)
            {
            }
            else
            {

#line 303
                break;
            }

#line 303
            dx_0 = 0U;
            for(;;)
            {

#line 304
                if(dx_0 < 4U)
                {
                }
                else
                {

#line 304
                    break;
                }
                px1_0[dy_0 * 4U + dx_0] = round(clamp(src1_0.Load(int3(min(_S52 + int2(int(dx_0), int(dy_0)), _S51), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f)) * 255.0f);

#line 304
                dx_0 = dx_0 + 1U;

#line 304
            }

#line 303
            dy_0 = dy_0 + 1U;

#line 303
        }

#line 309
        if(tex1AnisoAlign_0)
        {

#line 310
            aniso_sign_align_block_0(px1_0);

#line 309
        }


        if(doBc5Tex1_0)
        {

#line 313
            float  nx_0[int(16)];
            float  ny_0[int(16)];

#line 314
            dx_0 = 0U;
            for(;;)
            {

#line 315
                if(dx_0 < 16U)
                {
                }
                else
                {

#line 315
                    break;
                }

#line 315
                nx_0[dx_0] = px1_0[dx_0].x;

#line 315
                ny_0[dx_0] = px1_0[dx_0].y;

#line 315
                dx_0 = dx_0 + 1U;

#line 315
            }
            uint2 rBlk_0 = encode_bc4_channel_0(nx_0);
            uint2 gBlk_0 = encode_bc4_channel_0(ny_0);
            bcOut1_0[outIdx_0] = uint4(rBlk_0.x, rBlk_0.y, gBlk_0.x, gBlk_0.y);

#line 312
        }
        else
        {

#line 320
            if(uniW_0)
            {

#line 320
                wN_0 = float4(1.0f, 1.0f, 1.0f, 1.0f);

#line 320
            }
            else
            {

#line 320
                wN_0 = float4(1.45000004768371582f, 1.45000004768371582f, 1.0f, 0.85000002384185791f);

#line 320
            }
            Bc7Cand_0 _S53 = encode_bc7_mode6_0(px1_0, wN_0);
            if(doMode5Tex1_0)
            {

#line 322
                best1_0 = _S53;

#line 322
                dx_0 = 1U;
                for(;;)
                {

#line 323
                    if(dx_0 <= 2U)
                    {
                    }
                    else
                    {

#line 323
                        break;
                    }

#line 324
                    Bc7Cand_0 m5_0 = encode_bc7_mode5_0(px1_0, dx_0, wN_0);
                    if((m5_0.err_0) < (best1_0.err_0))
                    {

#line 325
                        best1_0 = m5_0;

#line 325
                    }

#line 323
                    dx_0 = dx_0 + 1U;

#line 323
                }

#line 322
            }
            else
            {

#line 322
                best1_0 = _S53;

#line 322
            }

#line 328
            bcOut1_0[outIdx_0] = best1_0.bits_0;

#line 312
        }

#line 301
    }

#line 331
    return;
}

