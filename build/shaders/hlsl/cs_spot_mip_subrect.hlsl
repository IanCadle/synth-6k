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

float3 sm_unpack_n_range_0(float2 nxy_u_0, float nr_0)
{
    float2 nxy_0 = (nxy_u_0 * 2.0f - 1.0f) * nr_0;
    return normalize(float3(nxy_0, sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0099999997764825821f))));
}

float3 linear_to_srgb_0(float3 c_in_0)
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

float2 clamp_normal_disk_0(float2 nxy_in_0, float lim_0)
{
    float l_0 = length(nxy_in_0);
    float2 _S7;
    if(l_0 > lim_0)
    {
        _S7 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07f));
    }
    else
    {
        _S7 = nxy_in_0;
    }
    return _S7;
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
    uint _S9 = max(u_sm_0.p1_0.x, 1U);
    uint _S10 = max(u_sm_0.p1_0.y, 1U);
    uint _S11 = max(_S9 >> 1U, 1U);
    uint _S12 = max(_S10 >> 1U, 1U);
    uint gx_0 = ((u_sm_0.p0_0.z) >> 1U) + gid_0.x;
    uint gy_0 = ((u_sm_0.p0_0.w) >> 1U) + gid_0.y;
    bool linearAlb_0 = ((u_sm_0.p1_0.z) & 1U) != 0U;
    float nrRaw_0;
    if((u_sm_0.p1_0.w) != 0U)
    {
        nrRaw_0 = asfloat(u_sm_0.p1_0.w);
    }
    else
    {
        nrRaw_0 = 1.0f;
    }
    float nr_1;
    if(nrRaw_0 > 0.0f)
    {
        nr_1 = clamp(nrRaw_0, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_1 = 1.0f;
    }
    float tie_0;
    if(((gx_0 ^ gy_0) & 1U) == 0U)
    {
        tie_0 = 0.00049019610742107034f;
    }
    else
    {
        tie_0 = -0.00049019610742107034f;
    }
    float3 _S13 = float3(0.0f, 0.0f, 0.0f);
    if(_S9 == (_S11 * 2U))
    {
        _S8 = _S10 == (_S12 * 2U);
    }
    else
    {
        _S8 = false;
    }
    float r_avg_0;
    float ao_avg_0;
    float h_avg_0;
    float3 alb_out_0;
    float3 alb_acc_0;
    float3 avg_N_0;
    if(_S8)
    {
        int2 maxC_0 = int2(int(_S9) - 1L, int(_S10) - 1L);
        int2 b_0 = int2(int(u_sm_0.p0_0.z + gid_0.x * 2U), int(u_sm_0.p0_0.w + gid_0.y * 2U));
        int3 _S14 = int3(min(b_0, maxC_0), int(0));
        float4 a00_0 = smSrc0_0.Load(_S14);
        int3 _S15 = int3(min(b_0 + int2(1L, int(0)), maxC_0), int(0));
        float4 a10_0 = smSrc0_0.Load(_S15);
        int3 _S16 = int3(min(b_0 + int2(int(0), 1L), maxC_0), int(0));
        float4 a01_0 = smSrc0_0.Load(_S16);
        int3 _S17 = int3(min(b_0 + int2(1L, 1L), maxC_0), int(0));
        float4 a11_0 = smSrc0_0.Load(_S17);
        float4 n00_0 = smSrc1_0.Load(_S14);
        float4 n10_0 = smSrc1_0.Load(_S15);
        float4 n01_0 = smSrc1_0.Load(_S16);
        float4 n11_0 = smSrc1_0.Load(_S17);
        if(linearAlb_0)
        {
            alb_acc_0 = 0.25f * (a00_0.xyz + a10_0.xyz + a01_0.xyz + a11_0.xyz);
        }
        else
        {
            alb_acc_0 = 0.25f * (srgb_to_linear_0(a00_0.xyz) + srgb_to_linear_0(a10_0.xyz) + srgb_to_linear_0(a01_0.xyz) + srgb_to_linear_0(a11_0.xyz));
        }
        float _S18 = 0.25f * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);
        float _S19 = 0.25f * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
        float _S20 = 0.25f * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);
        avg_N_0 = 0.25f * (sm_unpack_n_range_0(n00_0.xy, nr_1) + sm_unpack_n_range_0(n10_0.xy, nr_1) + sm_unpack_n_range_0(n01_0.xy, nr_1) + sm_unpack_n_range_0(n11_0.xy, nr_1));
        r_avg_0 = _S18;
        ao_avg_0 = _S19;
        h_avg_0 = _S20;
    }
    else
    {
        float _S21 = float(_S9);
        float _S22 = float(_S11);
        float aX_0 = float(gx_0) * _S21 / _S22;
        float bX_0 = float(gx_0 + 1U) * _S21 / _S22;
        float _S23 = float(_S10);
        float _S24 = float(_S12);
        float aY_0 = float(gy_0) * _S23 / _S24;
        float bY_0 = float(gy_0 + 1U) * _S23 / _S24;
        int x0_0 = int(floor(aX_0));
        int _S25 = min(min(int(ceil(bX_0)) - 1L, int(_S9) - 1L), x0_0 + 3L);
        int y0_0 = int(floor(aY_0));
        int _S26 = min(min(int(ceil(bY_0)) - 1L, int(_S10) - 1L), y0_0 + 3L);
        int iy_0 = y0_0;
        alb_out_0 = _S13;
        float3 avg_N_1 = _S13;
        float r_avg_1 = 0.0f;
        float ao_avg_1 = 0.0f;
        float h_avg_1 = 0.0f;
        float wSum_0 = 0.0f;
        for(;;)
        {
            if(iy_0 <= _S26)
            {
            }
            else
            {
                break;
            }
            int _S27 = iy_0 + 1L;
            float _S28 = max(min(float(_S27), bY_0) - max(float(iy_0), aY_0), 0.0f);
            float wSum_1;
            if(_S28 <= 9.99999997475242708e-07f)
            {
                alb_acc_0 = alb_out_0;
                avg_N_0 = avg_N_1;
                r_avg_0 = r_avg_1;
                ao_avg_0 = ao_avg_1;
                h_avg_0 = h_avg_1;
                wSum_1 = wSum_0;
                iy_0 = _S27;
                alb_out_0 = alb_acc_0;
                avg_N_1 = avg_N_0;
                r_avg_1 = r_avg_0;
                ao_avg_1 = ao_avg_0;
                h_avg_1 = h_avg_0;
                wSum_0 = wSum_1;
                continue;
            }
            int ix_0 = x0_0;
            alb_acc_0 = alb_out_0;
            avg_N_0 = avg_N_1;
            r_avg_0 = r_avg_1;
            ao_avg_0 = ao_avg_1;
            h_avg_0 = h_avg_1;
            wSum_1 = wSum_0;
            for(;;)
            {
                if(ix_0 <= _S25)
                {
                }
                else
                {
                    break;
                }
                int _S29 = ix_0 + 1L;
                float _S30 = max(min(float(_S29), bX_0) - max(float(ix_0), aX_0), 0.0f);
                if(_S30 <= 9.99999997475242708e-07f)
                {
                    ix_0 = _S29;
                    continue;
                }
                float w_0 = _S30 * _S28;
                int3 _S31 = int3(ix_0, iy_0, int(0));
                float4 aT_0 = smSrc0_0.Load(_S31);
                float4 nT_0 = smSrc1_0.Load(_S31);
                float3 _S32;
                if(linearAlb_0)
                {
                    _S32 = aT_0.xyz;
                }
                else
                {
                    _S32 = srgb_to_linear_0(aT_0.xyz);
                }
                float3 avg_N_2 = avg_N_0 + w_0 * sm_unpack_n_range_0(nT_0.xy, nr_1);
                float r_avg_2 = r_avg_0 + w_0 * aT_0.w;
                float ao_avg_2 = ao_avg_0 + w_0 * nT_0.z;
                float h_avg_2 = h_avg_0 + w_0 * nT_0.w;
                float wSum_2 = wSum_1 + w_0;
                alb_acc_0 = alb_acc_0 + w_0 * _S32;
                avg_N_0 = avg_N_2;
                r_avg_0 = r_avg_2;
                ao_avg_0 = ao_avg_2;
                h_avg_0 = h_avg_2;
                wSum_1 = wSum_2;
                ix_0 = _S29;
            }
            iy_0 = _S27;
            alb_out_0 = alb_acc_0;
            avg_N_1 = avg_N_0;
            r_avg_1 = r_avg_0;
            ao_avg_1 = ao_avg_0;
            h_avg_1 = h_avg_0;
            wSum_0 = wSum_1;
        }
        float invW_0 = 1.0f / max(wSum_0, 9.99999997475242708e-07f);
        float3 avg_N_3 = avg_N_1 * invW_0;
        float r_avg_3 = r_avg_1 * invW_0;
        float ao_avg_3 = ao_avg_1 * invW_0;
        float h_avg_3 = h_avg_1 * invW_0;
        alb_acc_0 = alb_out_0 * invW_0;
        avg_N_0 = avg_N_3;
        r_avg_0 = r_avg_3;
        ao_avg_0 = ao_avg_3;
        h_avg_0 = h_avg_3;
    }
    if(linearAlb_0)
    {
        alb_out_0 = clamp(alb_acc_0 + float3(tie_0, tie_0, tie_0), _S13, float3(1.0f, 1.0f, 1.0f));
    }
    else
    {
        alb_out_0 = linear_to_srgb_0(alb_acc_0);
    }
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);
    float2 nxy_c_0 = clamp_normal_disk_0((avg_N_0 / len_N_0).xy, 0.95999997854232788f);
    float2 nxy_out_0;
    if(nr_1 < 0.99989998340606689f)
    {
        nxy_out_0 = clamp(nxy_c_0 / nr_1, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));
    }
    else
    {
        nxy_out_0 = nxy_c_0;
    }
    smDst0_0[gid_0.xy] = float4(alb_out_0, clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 4.10062511946307495e-06f, 0.92236828804016113f), 0.25f), 0.045000001788139343f, 0.98000001907348633f));
    smDst1_0[gid_0.xy] = float4(0.5f + 0.5f * nxy_out_0.x, 0.5f + 0.5f * nxy_out_0.y, ao_avg_0, h_avg_0);
    return;
}

