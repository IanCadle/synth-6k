#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct SpotMipSubCfg_0
{
    uint4 p0_0;
    uint4 p1_0;
};

cbuffer u_sm_0 : register(b0)
{
    SpotMipSubCfg_0 u_sm_0;
}
Texture2D<float4 > smSrc0_0 : register(t0);

Texture2D<float4 > smSrc1_0 : register(t1);

RWTexture2D<float4 > smDst0_0 : register(u0);

RWTexture2D<float4 > smDst1_0 : register(u1);

float3 srgb_to_linear_0(float3 s_in_0)
{
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = pow(max((s_0 + 0.054999999701976776f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    float3 lo_0 = s_0 / 12.920000076293945f;
    float _S1;
    if((s_0.x) <= 0.040449999272823334f)
    {
        _S1 = lo_0.x;
    }
    else
    {
        _S1 = hi_0.x;
    }
    float _S2;
    if((s_0.y) <= 0.040449999272823334f)
    {
        _S2 = lo_0.y;
    }
    else
    {
        _S2 = hi_0.y;
    }
    float _S3;
    if((s_0.z) <= 0.040449999272823334f)
    {
        _S3 = lo_0.z;
    }
    else
    {
        _S3 = hi_0.z;
    }
    return float3(_S1, _S2, _S3);
}

float3 sm_unpack_n_0(float2 nxy_u_0)
{
    float2 nxy_0 = nxy_u_0 * 2.0f - 1.0f;
    return normalize(float3(nxy_0, sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0024999999441206455f))));
}

float2 clamp_normal_disk_0(float2 nxy_in_0, float lim_0)
{
    float l_0 = length(nxy_in_0);
    float2 _S4;
    if(l_0 > lim_0)
    {
        _S4 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07f));
    }
    else
    {
        _S4 = nxy_in_0;
    }
    return _S4;
}

float3 linear_to_srgb_0(float3 c_in_0)
{
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;
    float _S5;
    if((c_0.x) <= 0.0031308000907301903f)
    {
        _S5 = lo_1.x;
    }
    else
    {
        _S5 = hi_1.x;
    }
    float _S6;
    if((c_0.y) <= 0.0031308000907301903f)
    {
        _S6 = lo_1.y;
    }
    else
    {
        _S6 = hi_1.y;
    }
    float _S7;
    if((c_0.z) <= 0.0031308000907301903f)
    {
        _S7 = lo_1.z;
    }
    else
    {
        _S7 = hi_1.z;
    }
    return float3(_S5, _S6, _S7);
}

[numthreads(8, 8, 1)]
void cs_spot_mip_subrect(uint3 gid_0 : SV_DispatchThreadID)
{
    uint dstH_0 = u_sm_0.p0_0.y;
    bool _S8;
    if((gid_0.x) >= (u_sm_0.p0_0.x))
    {
        _S8 = true;
    }
    else
    {
        _S8 = (gid_0.y) >= dstH_0;
    }
    if(_S8)
    {
        return;
    }
    int2 maxC_0 = int2(max(int(u_sm_0.p1_0.x) - 1L, int(0)), max(int(u_sm_0.p1_0.y) - 1L, int(0)));
    int2 b_0 = int2(int(u_sm_0.p0_0.z + gid_0.x * 2U), int(u_sm_0.p0_0.w + gid_0.y * 2U));
    int3 _S9 = int3(min(b_0, maxC_0), int(0));
    float4 a00_0 = smSrc0_0.Load(_S9);
    int3 _S10 = int3(min(b_0 + int2(1L, int(0)), maxC_0), int(0));
    float4 a10_0 = smSrc0_0.Load(_S10);
    int3 _S11 = int3(min(b_0 + int2(int(0), 1L), maxC_0), int(0));
    float4 a01_0 = smSrc0_0.Load(_S11);
    int3 _S12 = int3(min(b_0 + int2(1L, 1L), maxC_0), int(0));
    float4 a11_0 = smSrc0_0.Load(_S12);
    float4 n00_0 = smSrc1_0.Load(_S9);
    float4 n10_0 = smSrc1_0.Load(_S10);
    float4 n01_0 = smSrc1_0.Load(_S11);
    float4 n11_0 = smSrc1_0.Load(_S12);
    float3 avg_N_0 = 0.25f * (sm_unpack_n_0(n00_0.xy) + sm_unpack_n_0(n10_0.xy) + sm_unpack_n_0(n01_0.xy) + sm_unpack_n_0(n11_0.xy));
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);
    float2 nxy_c_0 = clamp_normal_disk_0((avg_N_0 / len_N_0).xy, 0.99500000476837158f);
    float r_avg_0 = 0.25f * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);
    float ao_avg_0 = 0.25f * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
    float h_avg_0 = 0.25f * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);
    smDst0_0[gid_0.xy] = float4(linear_to_srgb_0(0.25f * (srgb_to_linear_0(a00_0.xyz) + srgb_to_linear_0(a10_0.xyz) + srgb_to_linear_0(a01_0.xyz) + srgb_to_linear_0(a11_0.xyz))), clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 0.0020250000525265932f, 0.9604000449180603f), 0.25f), 0.045000001788139343f, 0.98000001907348633f));
    smDst1_0[gid_0.xy] = float4(0.5f + 0.5f * nxy_c_0.x, 0.5f + 0.5f * nxy_c_0.y, ao_avg_0, h_avg_0);
    return;
}

