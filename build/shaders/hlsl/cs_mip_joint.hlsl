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
};

cbuffer u_bcn_0 : register(b0)
{
    BcnCfg_0 u_bcn_0;
}

#line 14
Texture2D<float4 > src0_0 : register(t0);


#line 15
Texture2D<float4 > src1_0 : register(t1);


#line 16
RWTexture2D<float4 > dst0_0 : register(u0);


#line 17
RWTexture2D<float4 > dst1_0 : register(u1);


#line 5 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_bcn_common.slang"
float3 s2l_0(float3 s_in_0)
{

#line 6
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = pow(max((s_0 + 0.05499999970197678f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.40000009536743164f, 2.40000009536743164f, 2.40000009536743164f));
    float3 lo_0 = s_0 / 12.92000007629394531f;

#line 8
    float _S1;
    if((s_0.x) <= 0.04044999927282333f)
    {

#line 9
        _S1 = lo_0.x;

#line 9
    }
    else
    {

#line 9
        _S1 = hi_0.x;

#line 9
    }

#line 9
    float _S2;

#line 9
    if((s_0.y) <= 0.04044999927282333f)
    {

#line 9
        _S2 = lo_0.y;

#line 9
    }
    else
    {

#line 9
        _S2 = hi_0.y;

#line 9
    }

#line 9
    float _S3;

#line 9
    if((s_0.z) <= 0.04044999927282333f)
    {

#line 9
        _S3 = lo_0.z;

#line 9
    }
    else
    {

#line 9
        _S3 = hi_0.z;

#line 9
    }

#line 9
    return float3(_S1, _S2, _S3);
}


#line 19
float3 unpack_n_0(float2 xy01_0)
{

#line 20
    float2 xy_0 = xy01_0 * 2.0f - 1.0f;

    return normalize(float3(xy_0.x, xy_0.y, sqrt(max(1.0f - dot(xy_0, xy_0), 0.00999999977648258f))));
}

float2 disk_clamp_0(float2 xy_1)
{

#line 26
    float l_0 = length(xy_1);

#line 26
    float2 _S4;
    if(l_0 > 0.95999997854232788f)
    {

#line 27
        _S4 = xy_1 * (0.95999997854232788f / max(l_0, 1.00000001168609742e-07f));

#line 27
    }
    else
    {

#line 27
        _S4 = xy_1;

#line 27
    }

#line 27
    return _S4;
}


#line 12
float3 l2s_0(float3 c_in_0)
{

#line 13
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.05499999970197678f;
    float3 lo_1 = c_0 * 12.92000007629394531f;

#line 15
    float _S5;
    if((c_0.x) <= 0.00313080009073019f)
    {

#line 16
        _S5 = lo_1.x;

#line 16
    }
    else
    {

#line 16
        _S5 = hi_1.x;

#line 16
    }

#line 16
    float _S6;

#line 16
    if((c_0.y) <= 0.00313080009073019f)
    {

#line 16
        _S6 = lo_1.y;

#line 16
    }
    else
    {

#line 16
        _S6 = hi_1.y;

#line 16
    }

#line 16
    float _S7;

#line 16
    if((c_0.z) <= 0.00313080009073019f)
    {

#line 16
        _S7 = lo_1.z;

#line 16
    }
    else
    {

#line 16
        _S7 = hi_1.z;

#line 16
    }

#line 16
    return float3(_S5, _S6, _S7);
}


#line 26 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn.slang"
[numthreads(8, 8, 1)]
void cs_mip_joint(uint3 gid_0 : SV_DispatchThreadID)
{

#line 28
    uint dstH_0 = u_bcn_0.dims_0.y;

#line 28
    bool _S8;
    if((gid_0.x) >= (u_bcn_0.dims_0.x))
    {

#line 29
        _S8 = true;

#line 29
    }
    else
    {

#line 29
        _S8 = (gid_0.y) >= dstH_0;

#line 29
    }

#line 29
    if(_S8)
    {

#line 29
        return;
    }

#line 30
    int2 m_0 = int2(int(u_bcn_0.dims_0.z) - int(1), int(u_bcn_0.dims_0.w) - int(1));
    int2 _S9 = int2(gid_0.xy * 2U);

    int3 _S10 = int3(min(_S9, m_0), int(0));

#line 33
    float4 a00_0 = src0_0.Load(_S10);
    int3 _S11 = int3(min(_S9 + int2(int(1), int(0)), m_0), int(0));

#line 34
    float4 a10_0 = src0_0.Load(_S11);
    int3 _S12 = int3(min(_S9 + int2(int(0), int(1)), m_0), int(0));

#line 35
    float4 a01_0 = src0_0.Load(_S12);
    int3 _S13 = int3(min(_S9 + int2(int(1), int(1)), m_0), int(0));

#line 36
    float4 a11_0 = src0_0.Load(_S13);

    float4 n00_0 = src1_0.Load(_S10);
    float4 n10_0 = src1_0.Load(_S11);
    float4 n01_0 = src1_0.Load(_S12);
    float4 n11_0 = src1_0.Load(_S13);


    float3 avg_N_0 = 0.25f * (unpack_n_0(n00_0.xy) + unpack_n_0(n10_0.xy) + unpack_n_0(n01_0.xy) + unpack_n_0(n11_0.xy));
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);

    float2 nxy_c_0 = disk_clamp_0((avg_N_0 / len_N_0).xy);

    float r_avg_0 = 0.25f * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);

#line 54
    float ao_avg_0 = 0.25f * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
    float h_avg_0 = 0.25f * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);

    dst0_0[gid_0.xy] = float4(l2s_0(0.25f * (s2l_0(a00_0.xyz) + s2l_0(a10_0.xyz) + s2l_0(a01_0.xyz) + s2l_0(a11_0.xyz))), clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 0.00202500005252659f, 0.9604000449180603f), 0.25f), 0.04500000178813934f, 0.98000001907348633f));
    dst1_0[gid_0.xy] = float4(0.5f + 0.5f * nxy_c_0.x, 0.5f + 0.5f * nxy_c_0.y, ao_avg_0, h_avg_0);
    return;
}

