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
void cs_pt_mip(uint3 gid_0 : SV_DispatchThreadID)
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
    int _S11 = int(srcW_0);
    int _S12 = int(srcH_0);
    int2 srcDim_1 = int2(_S11, _S12);
    bool srgb_0 = (u_pt_0.flags_0.x) != 0U;
    if(srcW_0 == (dstW_0 * 2U))
    {
        _S10 = srcH_0 == (dstH_0 * 2U);
    }
    else
    {
        _S10 = false;
    }
    float4 avg_0;
    if(_S10)
    {
        int2 _S13 = int2(gid_0.xy * 2U);
        float4 c00_0 = pt_load_0(_S13, srcDim_1, false, srgb_0);
        float4 c10_0 = pt_load_0(_S13 + int2(1L, int(0)), srcDim_1, false, srgb_0);
        float4 c01_0 = pt_load_0(_S13 + int2(int(0), 1L), srcDim_1, false, srgb_0);
        float4 c11_0 = pt_load_0(_S13 + int2(1L, 1L), srcDim_1, false, srgb_0);
        avg_0 = 0.25f * (c00_0 + c10_0 + c01_0 + c11_0);
    }
    else
    {
        float _S14 = float(srcW_0);
        float _S15 = float(dstW_0);
        float aX_0 = float(gid_0.x) * _S14 / _S15;
        float bX_0 = float(gid_0.x + 1U) * _S14 / _S15;
        float _S16 = float(srcH_0);
        float _S17 = float(dstH_0);
        float aY_0 = float(gid_0.y) * _S16 / _S17;
        float bY_0 = float(gid_0.y + 1U) * _S16 / _S17;
        int x0_0 = int(floor(aX_0));
        int _S18 = min(min(int(ceil(bX_0)) - 1L, _S11 - 1L), x0_0 + 3L);
        int y0_0 = int(floor(aY_0));
        int _S19 = min(min(int(ceil(bY_0)) - 1L, _S12 - 1L), y0_0 + 3L);
        float4 _S20 = float4(0.0f, 0.0f, 0.0f, 0.0f);
        int iy_0 = y0_0;
        avg_0 = _S20;
        float wSum_0 = 0.0f;
        for(;;)
        {
            if(iy_0 <= _S19)
            {
            }
            else
            {
                break;
            }
            int _S21 = iy_0 + 1L;
            float _S22 = max(min(float(_S21), bY_0) - max(float(iy_0), aY_0), 0.0f);
            float4 acc_0;
            float wSum_1;
            if(_S22 <= 9.99999997475242708e-07f)
            {
                acc_0 = avg_0;
                wSum_1 = wSum_0;
                iy_0 = _S21;
                avg_0 = acc_0;
                wSum_0 = wSum_1;
                continue;
            }
            int ix_0 = x0_0;
            acc_0 = avg_0;
            wSum_1 = wSum_0;
            for(;;)
            {
                if(ix_0 <= _S18)
                {
                }
                else
                {
                    break;
                }
                int _S23 = ix_0 + 1L;
                float _S24 = max(min(float(_S23), bX_0) - max(float(ix_0), aX_0), 0.0f);
                if(_S24 <= 9.99999997475242708e-07f)
                {
                    ix_0 = _S23;
                    continue;
                }
                float w_0 = _S24 * _S22;
                float4 _S25 = pt_load_0(int2(ix_0, iy_0), srcDim_1, false, srgb_0);
                float wSum_2 = wSum_1 + w_0;
                acc_0 = acc_0 + w_0 * _S25;
                wSum_1 = wSum_2;
                ix_0 = _S23;
            }
            iy_0 = _S21;
            avg_0 = acc_0;
            wSum_0 = wSum_1;
        }
        avg_0 = avg_0 / max(wSum_0, 9.99999997475242708e-07f);
    }
    float3 rgbOut_0;
    if(srgb_0)
    {
        rgbOut_0 = linear_to_srgb_0(avg_0.xyz);
    }
    else
    {
        rgbOut_0 = avg_0.xyz;
    }
    ptDst_0[gid_0.xy] = clamp(float4(rgbOut_0, avg_0.w), float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f));
    return;
}

