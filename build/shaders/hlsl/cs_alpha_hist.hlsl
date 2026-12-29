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
Texture2D<float4 > srcExt_0 : register(t2);

RWStructuredBuffer<uint > alphaHist_0 : register(u5);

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

[numthreads(8, 8, 1)]
void cs_alpha_hist(uint3 gid_0 : SV_DispatchThreadID)
{
    uint h_0 = u_bcn_0.dims_0.y;
    bool _S1;
    if((gid_0.x) >= (u_bcn_0.dims_0.x))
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
    bool isRefMip0_0 = ((u_bcn_0.dims_0.w) & 1U) != 0U;
    float cutoff_0;
    if((u_bcn_0.meta_0.x) > 0.0f)
    {
        cutoff_0 = u_bcn_0.meta_0.x;
    }
    else
    {
        cutoff_0 = 0.5f;
    }
    float a_0 = clamp(pick_ch4_0(srcExt_0.Load(int3(int(gid_0.x), int(gid_0.y), int(0))), alphaSlot_0), 0.0f, 1.0f);
    if(isRefMip0_0)
    {
        uint _S2;
        InterlockedAdd(alphaHist_0[257U], 1U, _S2);
        if(a_0 >= cutoff_0)
        {
            uint _S3;
            InterlockedAdd(alphaHist_0[256U], 1U, _S3);
        }
    }
    else
    {
        uint _S4 = min(uint(floor(a_0 * 255.0f + 0.5f)), 255U);
        uint s_0 = bayer8_0((gid_0.x) & 15U, (gid_0.y) & 15U);
        uint _S5;
        InterlockedAdd(alphaHist_0[_S4], 1U, _S5);
        uint _S6;
        InterlockedAdd(alphaHist_0[264U + _S4 * 256U + s_0], 1U, _S6);
    }
    return;
}

