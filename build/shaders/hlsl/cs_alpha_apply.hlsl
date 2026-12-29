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
RWStructuredBuffer<float4 > alphaScale_0 : register(u6);

Texture2D<float4 > srcExt_0 : register(t2);

RWTexture2D<float4 > dstExt_0 : register(u4);

float pick_ch4_0(float4 v_0, uint ch_0)
{
    if(ch_0 == 1U)
    {
        return v_0.y;
    }
    if(ch_0 == 2U)
    {
        return v_0.z;
    }
    if(ch_0 == 3U)
    {
        return v_0.w;
    }
    return v_0.x;
}

uint bayer8_0(uint x_0, uint y_0)
{
    uint y0_0 = y_0 & 1U;
    uint y1_0 = (y_0 >> 1U) & 1U;
    uint y2_0 = (y_0 >> 2U) & 1U;
    uint y3_0 = (y_0 >> 3U) & 1U;
    return (((0U | (((((x_0 & 1U) ^ y0_0) << 1U) | y0_0) << 6U)) | ((((((x_0 >> 1U) & 1U) ^ y1_0) << 1U) | y1_0) << 4U)) | ((((((x_0 >> 2U) & 1U) ^ y2_0) << 1U) | y2_0) << 2U)) | (((((x_0 >> 3U) & 1U) ^ y3_0) << 1U) | y3_0);
}

uint feistel16_0(uint x_1)
{
    uint R_0 = x_1 & 255U;
    uint t_0 = ((x_1 >> 8U) & 255U) ^ (((R_0 * 173U + 165U) ^ (R_0 >> 3U)) & 255U);
    uint t_1 = R_0 ^ (((t_0 * 197U + 90U) ^ (t_0 >> 4U)) & 255U);
    uint t_2 = t_0 ^ (((t_1 * 227U + 60U) ^ (t_1 >> 3U)) & 255U);
    return (t_2 << 8U) | (t_1 ^ (((t_2 * 251U + 195U) ^ (t_2 >> 4U)) & 255U));
}

float4 set_ch4_0(float4 v_1, uint ch_1, float val_0)
{
    if(ch_1 == 0U)
    {
        return float4(val_0, v_1.y, v_1.z, v_1.w);
    }
    if(ch_1 == 1U)
    {
        return float4(v_1.x, val_0, v_1.z, v_1.w);
    }
    if(ch_1 == 2U)
    {
        return float4(v_1.x, v_1.y, val_0, v_1.w);
    }
    return float4(v_1.x, v_1.y, v_1.z, val_0);
}

[numthreads(8, 8, 1)]
void cs_alpha_apply(uint3 gid_0 : SV_DispatchThreadID)
{
    uint w_0 = u_bcn_0.dims_0.x;
    uint h_0 = u_bcn_0.dims_0.y;
    bool _S1;
    if((gid_0.x) >= w_0)
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gid_0.y) >= h_0;
    }
    if(_S1)
    {
        return;
    }
    uint alphaSlot_0 = (u_bcn_0.dims_0.z) & 3U;
    float4 v_2 = srcExt_0.Load(int3(int(gid_0.x), int(gid_0.y), int(0)));
    float a_0 = clamp(pick_ch4_0(v_2, alphaSlot_0), 0.0f, 1.0f);
    float aScaled_0 = clamp(a_0 * alphaScale_0[int(0)].x, 0.0f, 1.0f);
    float aScaled_1;
    if((alphaScale_0[int(0)].w) > 0.5f)
    {
        float cutoff_0;
        if((u_bcn_0.meta_0.x) > 0.0f)
        {
            cutoff_0 = u_bcn_0.meta_0.x;
        }
        else
        {
            cutoff_0 = 0.5f;
        }
        float _S2 = min(cutoff_0 + 0.033333335071802139f, 1.0f);
        float _S3 = max(cutoff_0 - 0.033333335071802139f, 0.0f);
        uint bCut_0 = uint(round(alphaScale_0[1L].x));
        uint sCut_0 = uint(round(alphaScale_0[1L].y));
        uint rem_0 = uint(round(alphaScale_0[1L].z));
        uint _S4 = min(uint(floor(a_0 * 255.0f + 0.5f)), 255U);
        if(_S4 > bCut_0)
        {
            aScaled_1 = max(aScaled_0, _S2);
        }
        else
        {
            if(_S4 < bCut_0)
            {
                aScaled_1 = min(aScaled_0, _S3);
            }
            else
            {
                uint s_0 = bayer8_0((gid_0.x) & 15U, (gid_0.y) & 15U);
                if(s_0 < sCut_0)
                {
                    aScaled_1 = _S2;
                }
                else
                {
                    if(s_0 > sCut_0)
                    {
                        _S1 = true;
                    }
                    else
                    {
                        _S1 = rem_0 == 0U;
                    }
                    if(_S1)
                    {
                        aScaled_1 = _S3;
                    }
                    else
                    {
                        uint _S5 = (gid_0.x) & 15U;
                        uint _S6 = feistel16_0((((gid_0.y) >> 4U) << 8U) | ((gid_0.x) >> 4U));
                        uint py_0 = (gid_0.y) & 15U;
                        uint rank_0 = 0U;
                        for(;;)
                        {
                            if(py_0 < h_0)
                            {
                            }
                            else
                            {
                                break;
                            }
                            uint _S7 = py_0 >> 4U;
                            uint px_0 = _S5;
                            uint rank_1 = rank_0;
                            for(;;)
                            {
                                if(px_0 < w_0)
                                {
                                }
                                else
                                {
                                    break;
                                }
                                if((feistel16_0((_S7 << 8U) | (px_0 >> 4U))) < _S6)
                                {
                                    uint rank_2;
                                    if((min(uint(floor(clamp(pick_ch4_0(srcExt_0.Load(int3(int(px_0), int(py_0), int(0))), alphaSlot_0), 0.0f, 1.0f) * 255.0f + 0.5f)), 255U)) == bCut_0)
                                    {
                                        rank_2 = rank_1 + 1U;
                                    }
                                    else
                                    {
                                        rank_2 = rank_1;
                                    }
                                    rank_1 = rank_2;
                                }
                                px_0 = px_0 + 16U;
                            }
                            py_0 = py_0 + 16U;
                            rank_0 = rank_1;
                        }
                        if(rank_0 < rem_0)
                        {
                            cutoff_0 = _S2;
                        }
                        else
                        {
                            cutoff_0 = _S3;
                        }
                        aScaled_1 = cutoff_0;
                    }
                }
            }
        }
    }
    else
    {
        aScaled_1 = aScaled_0;
    }
    dstExt_0[gid_0.xy] = set_ch4_0(v_2, alphaSlot_0, aScaled_1);
    return;
}

