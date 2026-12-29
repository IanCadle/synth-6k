#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct PtCfg_0
{
    uint4 dims_0;
    uint4 flags_0;
};

cbuffer u_pt_0 : register(b0)
{
    PtCfg_0 u_pt_0;
}
Texture2D<float4 > ptSrc_0 : register(t0);

RWTexture2D<float4 > ptDst_0 : register(u0);

int pmod_i32_0(int v_0, int p_0)
{
    int r_0 = v_0 % p_0;
    int _S1;
    if(r_0 < int(0))
    {
        _S1 = r_0 + p_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

float3 srgb_to_linear_0(float3 s_in_0)
{
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = pow(max((s_0 + 0.054999999701976776f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    float3 lo_0 = s_0 / 12.920000076293945f;
    float _S2;
    if((s_0.x) <= 0.040449999272823334f)
    {
        _S2 = lo_0.x;
    }
    else
    {
        _S2 = hi_0.x;
    }
    float _S3;
    if((s_0.y) <= 0.040449999272823334f)
    {
        _S3 = lo_0.y;
    }
    else
    {
        _S3 = hi_0.y;
    }
    float _S4;
    if((s_0.z) <= 0.040449999272823334f)
    {
        _S4 = lo_0.z;
    }
    else
    {
        _S4 = hi_0.z;
    }
    return float3(_S2, _S3, _S4);
}

float4 pt_load_0(int2 p_1, int2 srcDim_0, bool wrap_0, bool decSrgb_0)
{
    int2 c_0;
    if(wrap_0)
    {
        int _S5 = pmod_i32_0(p_1.x, srcDim_0.x);
        int _S6 = pmod_i32_0(p_1.y, srcDim_0.y);
        c_0 = int2(_S5, _S6);
    }
    else
    {
        c_0 = clamp(p_1, int2(int(0), int(0)), srcDim_0 - int2(1L, 1L));
    }
    float4 v_1 = ptSrc_0.Load(int3(c_0, int(0)));
    if(decSrgb_0)
    {
        return float4(srgb_to_linear_0(v_1.xyz), v_1.w);
    }
    return v_1;
}

float3 linear_to_srgb_0(float3 c_in_0)
{
    float3 c_1 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_1, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_1 * 12.920000076293945f;
    float _S7;
    if((c_1.x) <= 0.0031308000907301903f)
    {
        _S7 = lo_1.x;
    }
    else
    {
        _S7 = hi_1.x;
    }
    float _S8;
    if((c_1.y) <= 0.0031308000907301903f)
    {
        _S8 = lo_1.y;
    }
    else
    {
        _S8 = hi_1.y;
    }
    float _S9;
    if((c_1.z) <= 0.0031308000907301903f)
    {
        _S9 = lo_1.z;
    }
    else
    {
        _S9 = hi_1.z;
    }
    return float3(_S7, _S8, _S9);
}

[numthreads(8, 8, 1)]
void cs_pt_resample(uint3 gid_0 : SV_DispatchThreadID)
{
    uint dstW_0 = u_pt_0.dims_0.x;
    uint dstH_0 = u_pt_0.dims_0.y;
    bool _S10;
    if((gid_0.x) >= dstW_0)
    {
        _S10 = true;
    }
    else
    {
        _S10 = (gid_0.y) >= dstH_0;
    }
    if(_S10)
    {
        return;
    }
    uint srcW_0 = u_pt_0.dims_0.z;
    uint srcH_0 = u_pt_0.dims_0.w;
    bool dstSrgb_0 = (u_pt_0.flags_0.x) != 0U;
    bool wrap_1 = (u_pt_0.flags_0.y) != 0U;
    bool srcDec_0 = (u_pt_0.flags_0.z) != 0U;
    if(dstW_0 == srcW_0)
    {
        _S10 = dstH_0 == srcH_0;
    }
    else
    {
        _S10 = false;
    }
    if(_S10)
    {
        _S10 = srcDec_0 == dstSrgb_0;
    }
    else
    {
        _S10 = false;
    }
    if(_S10)
    {
        ptDst_0[gid_0.xy] = clamp(ptSrc_0.Load(int3(int2(gid_0.xy), int(0))), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f));
        return;
    }
    int2 srcDim_1 = int2(int(srcW_0), int(srcH_0));
    float2 sp_0 = (float2(gid_0.xy) + 0.5f) / float2(float(dstW_0), float(dstH_0)) * float2(float(srcW_0), float(srcH_0)) - 0.5f;
    float2 _S11 = floor(sp_0);
    int2 _S12 = int2(_S11);
    float2 f_0 = sp_0 - _S11;
    float4 c00_0 = pt_load_0(_S12, srcDim_1, wrap_1, srcDec_0);
    float4 c10_0 = pt_load_0(_S12 + int2(1L, int(0)), srcDim_1, wrap_1, srcDec_0);
    float4 c01_0 = pt_load_0(_S12 + int2(int(0), 1L), srcDim_1, wrap_1, srcDec_0);
    float4 c11_0 = pt_load_0(_S12 + int2(1L, 1L), srcDim_1, wrap_1, srcDec_0);
    float4 _S13 = (float4)f_0.x;
    float4 blended_0 = lerp(lerp(c00_0, c10_0, _S13), lerp(c01_0, c11_0, _S13), (float4)f_0.y);
    float3 rgbOut_0;
    if(dstSrgb_0)
    {
        rgbOut_0 = linear_to_srgb_0(blended_0.xyz);
    }
    else
    {
        rgbOut_0 = blended_0.xyz;
    }
    ptDst_0[gid_0.xy] = clamp(float4(rgbOut_0, blended_0.w), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f));
    return;
}

