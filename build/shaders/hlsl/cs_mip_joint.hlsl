#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct BcnCfg_0
{
    uint4 dims_0;
    float4 meta_0;
};

cbuffer u_bcn_0 : register(b0)
{
    BcnCfg_0 u_bcn_0;
}
Texture2D<float4 > src0_0 : register(t0);

Texture2D<float4 > src1_0 : register(t1);

RWTexture2D<float4 > dst0_0 : register(u0);

RWTexture2D<float4 > dst1_0 : register(u1);

float3 s2l_0(float3 s_in_0)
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

float3 l2s_0(float3 c_in_0)
{
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;
    float _S4;
    if((c_0.x) <= 0.0031308000907301903f)
    {
        _S4 = lo_1.x;
    }
    else
    {
        _S4 = hi_1.x;
    }
    float _S5;
    if((c_0.y) <= 0.0031308000907301903f)
    {
        _S5 = lo_1.y;
    }
    else
    {
        _S5 = hi_1.y;
    }
    float _S6;
    if((c_0.z) <= 0.0031308000907301903f)
    {
        _S6 = lo_1.z;
    }
    else
    {
        _S6 = hi_1.z;
    }
    return float3(_S4, _S5, _S6);
}

float3 unpack_n_range_0(float2 xy01_0, float nr_0)
{
    float2 xy_0 = (xy01_0 * 2.0f - 1.0f) * nr_0;
    return normalize(float3(xy_0.x, xy_0.y, sqrt(max(1.0f - dot(xy_0, xy_0), 0.0099999997764825821f))));
}

float3 unpack_n_0(float2 xy01_1)
{
    float2 xy_1 = xy01_1 * 2.0f - 1.0f;
    return normalize(float3(xy_1.x, xy_1.y, sqrt(max(1.0f - dot(xy_1, xy_1), 0.0099999997764825821f))));
}

float2 disk_clamp_0(float2 xy_2)
{
    float l_0 = length(xy_2);
    float2 _S7;
    if(l_0 > 0.95999997854232788f)
    {
        _S7 = xy_2 * (0.95999997854232788f / max(l_0, 1.00000001168609742e-07f));
    }
    else
    {
        _S7 = xy_2;
    }
    return _S7;
}

[numthreads(8, 8, 1)]
void cs_mip_joint(uint3 gid_0 : SV_DispatchThreadID)
{
    uint dstH_0 = u_bcn_0.dims_0.y;
    bool _S8;
    if((gid_0.x) >= (u_bcn_0.dims_0.x))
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
    int2 m_0 = int2(int(u_bcn_0.dims_0.z) - 1L, int(u_bcn_0.dims_0.w) - 1L);
    int2 _S9 = int2(gid_0.xy * 2U);
    int3 _S10 = int3(min(_S9, m_0), int(0));
    float4 a00_0 = src0_0.Load(_S10);
    int3 _S11 = int3(min(_S9 + int2(1L, int(0)), m_0), int(0));
    float4 a10_0 = src0_0.Load(_S11);
    int3 _S12 = int3(min(_S9 + int2(int(0), 1L), m_0), int(0));
    float4 a01_0 = src0_0.Load(_S12);
    int3 _S13 = int3(min(_S9 + int2(1L, 1L), m_0), int(0));
    float4 a11_0 = src0_0.Load(_S13);
    float4 n00_0 = src1_0.Load(_S10);
    float4 n10_0 = src1_0.Load(_S11);
    float4 n01_0 = src1_0.Load(_S12);
    float4 n11_0 = src1_0.Load(_S13);
    float nr_1;
    if((u_bcn_0.meta_0.x) > 0.0f)
    {
        nr_1 = clamp(u_bcn_0.meta_0.x, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_1 = 1.0f;
    }
    float3 alb_out_0;
    if((u_bcn_0.meta_0.y) >= 0.5f)
    {
        float tie_0;
        if((((gid_0.x) ^ (gid_0.y)) & 1U) == 0U)
        {
            tie_0 = 0.00049019610742107034f;
        }
        else
        {
            tie_0 = -0.00049019610742107034f;
        }
        alb_out_0 = clamp(0.25f * (a00_0.xyz + a10_0.xyz + a01_0.xyz + a11_0.xyz) + float3(tie_0, tie_0, tie_0), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }
    else
    {
        alb_out_0 = l2s_0(0.25f * (s2l_0(a00_0.xyz) + s2l_0(a10_0.xyz) + s2l_0(a01_0.xyz) + s2l_0(a11_0.xyz)));
    }
    bool _S14 = nr_1 < 0.99989998340606689f;
    float3 avg_N_0;
    if(_S14)
    {
        avg_N_0 = 0.25f * (unpack_n_range_0(n00_0.xy, nr_1) + unpack_n_range_0(n10_0.xy, nr_1) + unpack_n_range_0(n01_0.xy, nr_1) + unpack_n_range_0(n11_0.xy, nr_1));
    }
    else
    {
        avg_N_0 = 0.25f * (unpack_n_0(n00_0.xy) + unpack_n_0(n10_0.xy) + unpack_n_0(n01_0.xy) + unpack_n_0(n11_0.xy));
    }
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);
    float2 nxy_c_0 = disk_clamp_0((avg_N_0 / len_N_0).xy);
    float2 nxy_out_0;
    if(_S14)
    {
        nxy_out_0 = clamp(nxy_c_0 / nr_1, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));
    }
    else
    {
        nxy_out_0 = nxy_c_0;
    }
    float r_avg_0 = 0.25f * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);
    float ao_avg_0 = 0.25f * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
    float h_avg_0 = 0.25f * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);
    dst0_0[gid_0.xy] = float4(alb_out_0, clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 0.0020250000525265932f, 0.9604000449180603f), 0.25f), 0.045000001788139343f, 0.98000001907348633f));
    dst1_0[gid_0.xy] = float4(0.5f + 0.5f * nxy_out_0.x, 0.5f + 0.5f * nxy_out_0.y, ao_avg_0, h_avg_0);
    return;
}

