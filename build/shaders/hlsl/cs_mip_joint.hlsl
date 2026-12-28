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

#line 18
Texture2D<float4 > src0_0 : register(t0);


#line 19
Texture2D<float4 > src1_0 : register(t1);


#line 20
RWTexture2D<float4 > dst0_0 : register(u0);


#line 21
RWTexture2D<float4 > dst1_0 : register(u1);


#line 5 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_bcn_common.slang"
float3 s2l_0(float3 s_in_0)
{

#line 6
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = pow(max((s_0 + 0.054999999701976776f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    float3 lo_0 = s_0 / 12.920000076293945f;

#line 8
    float _S1;
    if((s_0.x) <= 0.040449999272823334f)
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
    if((s_0.y) <= 0.040449999272823334f)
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
    if((s_0.z) <= 0.040449999272823334f)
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

float3 l2s_0(float3 c_in_0)
{

#line 13
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;

#line 15
    float _S4;
    if((c_0.x) <= 0.0031308000907301903f)
    {

#line 16
        _S4 = lo_1.x;

#line 16
    }
    else
    {

#line 16
        _S4 = hi_1.x;

#line 16
    }

#line 16
    float _S5;

#line 16
    if((c_0.y) <= 0.0031308000907301903f)
    {

#line 16
        _S5 = lo_1.y;

#line 16
    }
    else
    {

#line 16
        _S5 = hi_1.y;

#line 16
    }

#line 16
    float _S6;

#line 16
    if((c_0.z) <= 0.0031308000907301903f)
    {

#line 16
        _S6 = lo_1.z;

#line 16
    }
    else
    {

#line 16
        _S6 = hi_1.z;

#line 16
    }

#line 16
    return float3(_S4, _S5, _S6);
}


#line 25 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn.slang"
float3 unpack_n_range_0(float2 xy01_0, float nr_0)
{

#line 26
    float2 xy_0 = (xy01_0 * 2.0f - 1.0f) * nr_0;

    return normalize(float3(xy_0.x, xy_0.y, sqrt(max(1.0f - dot(xy_0, xy_0), 0.0099999997764825821f))));
}


#line 19 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_bcn_common.slang"
float3 unpack_n_0(float2 xy01_1)
{

#line 20
    float2 xy_1 = xy01_1 * 2.0f - 1.0f;

    return normalize(float3(xy_1.x, xy_1.y, sqrt(max(1.0f - dot(xy_1, xy_1), 0.0099999997764825821f))));
}

float2 disk_clamp_0(float2 xy_2)
{

#line 26
    float l_0 = length(xy_2);

#line 26
    float2 _S7;
    if(l_0 > 0.95999997854232788f)
    {

#line 27
        _S7 = xy_2 * (0.95999997854232788f / max(l_0, 1.00000001168609742e-07f));

#line 27
    }
    else
    {

#line 27
        _S7 = xy_2;

#line 27
    }

#line 27
    return _S7;
}


#line 36 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn.slang"
[numthreads(8, 8, 1)]
void cs_mip_joint(uint3 gid_0 : SV_DispatchThreadID)
{

#line 38
    uint dstH_0 = u_bcn_0.dims_0.y;

#line 38
    bool _S8;
    if((gid_0.x) >= (u_bcn_0.dims_0.x))
    {

#line 39
        _S8 = true;

#line 39
    }
    else
    {

#line 39
        _S8 = (gid_0.y) >= dstH_0;

#line 39
    }

#line 39
    if(_S8)
    {

#line 39
        return;
    }

#line 40
    int2 m_0 = int2(int(u_bcn_0.dims_0.z) - 1L, int(u_bcn_0.dims_0.w) - 1L);
    int2 _S9 = int2(gid_0.xy * 2U);

    int3 _S10 = int3(min(_S9, m_0), int(0));

#line 43
    float4 a00_0 = src0_0.Load(_S10);
    int3 _S11 = int3(min(_S9 + int2(1L, int(0)), m_0), int(0));

#line 44
    float4 a10_0 = src0_0.Load(_S11);
    int3 _S12 = int3(min(_S9 + int2(int(0), 1L), m_0), int(0));

#line 45
    float4 a01_0 = src0_0.Load(_S12);
    int3 _S13 = int3(min(_S9 + int2(1L, 1L), m_0), int(0));

#line 46
    float4 a11_0 = src0_0.Load(_S13);

    float4 n00_0 = src1_0.Load(_S10);
    float4 n10_0 = src1_0.Load(_S11);
    float4 n01_0 = src1_0.Load(_S12);
    float4 n11_0 = src1_0.Load(_S13);

#line 51
    float nr_1;

    if((u_bcn_0.meta_0.x) > 0.0f)
    {

#line 53
        nr_1 = clamp(u_bcn_0.meta_0.x, 0.05000000074505806f, 1.0f);

#line 53
    }
    else
    {

#line 53
        nr_1 = 1.0f;

#line 53
    }

#line 53
    float3 alb_out_0;


    if((u_bcn_0.meta_0.y) >= 0.5f)
    {

#line 56
        float tie_0;


        if((((gid_0.x) ^ (gid_0.y)) & 1U) == 0U)
        {

#line 59
            tie_0 = 0.00049019610742107034f;

#line 59
        }
        else
        {

#line 59
            tie_0 = -0.00049019610742107034f;

#line 59
        }

#line 59
        alb_out_0 = clamp(0.25f * (a00_0.xyz + a10_0.xyz + a01_0.xyz + a11_0.xyz) + float3(tie_0, tie_0, tie_0), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));

#line 56
    }
    else
    {

#line 56
        alb_out_0 = l2s_0(0.25f * (s2l_0(a00_0.xyz) + s2l_0(a10_0.xyz) + s2l_0(a01_0.xyz) + s2l_0(a11_0.xyz)));

#line 56
    }

#line 67
    bool _S14 = nr_1 < 0.99989998340606689f;

#line 67
    float3 avg_N_0;

#line 67
    if(_S14)
    {

#line 67
        avg_N_0 = 0.25f * (unpack_n_range_0(n00_0.xy, nr_1) + unpack_n_range_0(n10_0.xy, nr_1) + unpack_n_range_0(n01_0.xy, nr_1) + unpack_n_range_0(n11_0.xy, nr_1));

#line 67
    }
    else
    {

#line 67
        avg_N_0 = 0.25f * (unpack_n_0(n00_0.xy) + unpack_n_0(n10_0.xy) + unpack_n_0(n01_0.xy) + unpack_n_0(n11_0.xy));

#line 67
    }

#line 72
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);

    float2 nxy_c_0 = disk_clamp_0((avg_N_0 / len_N_0).xy);

#line 74
    float2 nxy_out_0;
    if(_S14)
    {

#line 75
        nxy_out_0 = clamp(nxy_c_0 / nr_1, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));

#line 75
    }
    else
    {

#line 75
        nxy_out_0 = nxy_c_0;

#line 75
    }

    float r_avg_0 = 0.25f * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);

#line 82
    float ao_avg_0 = 0.25f * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
    float h_avg_0 = 0.25f * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);

    dst0_0[gid_0.xy] = float4(alb_out_0, clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 0.0020250000525265932f, 0.9604000449180603f), 0.25f), 0.045000001788139343f, 0.98000001907348633f));
    dst1_0[gid_0.xy] = float4(0.5f + 0.5f * nxy_out_0.x, 0.5f + 0.5f * nxy_out_0.y, ao_avg_0, h_avg_0);
    return;
}

