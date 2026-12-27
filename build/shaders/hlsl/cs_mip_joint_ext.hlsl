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


#line 27
cbuffer u_bcn_0 : register(b0)
{
    BcnExtCfg_0 u_bcn_0;
}

#line 28
Texture2D<float4 > src0_0 : register(t0);


#line 29
Texture2D<float4 > src1_0 : register(t1);




Texture2D<float4 > srcExt_0 : register(t2);


#line 30
RWTexture2D<float4 > dst0_0 : register(u0);


#line 31
RWTexture2D<float4 > dst1_0 : register(u1);



RWTexture2D<float4 > dstExt_0 : register(u4);



float pick_ch4_0(float4 v_0, uint ch_0)
{

#line 40
    if(ch_0 == 1U)
    {

#line 40
        return v_0.y;
    }

#line 41
    if(ch_0 == 2U)
    {

#line 41
        return v_0.z;
    }

#line 42
    if(ch_0 == 3U)
    {

#line 42
        return v_0.w;
    }

#line 43
    return v_0.x;
}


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


#line 46 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn_ext.slang"
float4 set_ch4_0(float4 v_1, uint ch_1, float val_0)
{

#line 47
    if(ch_1 == 0U)
    {

#line 47
        return float4(val_0, v_1.y, v_1.z, v_1.w);
    }

#line 48
    if(ch_1 == 1U)
    {

#line 48
        return float4(v_1.x, val_0, v_1.z, v_1.w);
    }

#line 49
    if(ch_1 == 2U)
    {

#line 49
        return float4(v_1.x, v_1.y, val_0, v_1.w);
    }

#line 50
    return float4(v_1.x, v_1.y, v_1.z, val_0);
}


#line 12 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_bcn_common.slang"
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


#line 58 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn_ext.slang"
[numthreads(8, 8, 1)]
void cs_mip_joint_ext(uint3 gid_0 : SV_DispatchThreadID)
{

#line 60
    uint dstH_0 = u_bcn_0.dims_0.y;

#line 60
    bool _S8;
    if((gid_0.x) >= (u_bcn_0.dims_0.x))
    {

#line 61
        _S8 = true;

#line 61
    }
    else
    {

#line 61
        _S8 = (gid_0.y) >= dstH_0;

#line 61
    }

#line 61
    if(_S8)
    {

#line 61
        return;
    }

#line 62
    int2 m_0 = int2(int(u_bcn_0.dims_0.z) - int(1), int(u_bcn_0.dims_0.w) - int(1));
    int2 _S9 = int2(gid_0.xy * 2U);

#line 70
    int3 _S10 = int3(min(_S9, m_0), int(0));

#line 70
    float4 a00_0 = src0_0.Load(_S10);
    int3 _S11 = int3(min(_S9 + int2(int(1), int(0)), m_0), int(0));

#line 71
    float4 a10_0 = src0_0.Load(_S11);
    int3 _S12 = int3(min(_S9 + int2(int(0), int(1)), m_0), int(0));

#line 72
    float4 a01_0 = src0_0.Load(_S12);
    int3 _S13 = int3(min(_S9 + int2(int(1), int(1)), m_0), int(0));

#line 73
    float4 a11_0 = src0_0.Load(_S13);

    float4 n00_0 = src1_0.Load(_S10);
    float4 n10_0 = src1_0.Load(_S11);
    float4 n01_0 = src1_0.Load(_S12);
    float4 n11_0 = src1_0.Load(_S13);

    float4 e00_0 = srcExt_0.Load(_S10);
    float4 e10_0 = srcExt_0.Load(_S11);
    float4 e01_0 = srcExt_0.Load(_S12);
    float4 e11_0 = srcExt_0.Load(_S13);

    int alphaSlot_0 = int(round(u_bcn_0.meta_0.x));

#line 92
    bool _S14 = alphaSlot_0 >= int(0);

#line 92
    if(_S14)
    {

#line 92
        _S8 = alphaSlot_0 < int(4);

#line 92
    }
    else
    {

#line 92
        _S8 = false;

#line 92
    }

#line 92
    float w00_0;

#line 92
    float w10_0;

#line 92
    float w01_0;

#line 92
    float w11_0;

#line 92
    float alphaBox_0;

#line 92
    if(_S8)
    {

#line 93
        uint as_0 = uint(alphaSlot_0);
        float c00_0 = pick_ch4_0(e00_0, as_0);
        float c10_0 = pick_ch4_0(e10_0, as_0);
        float c01_0 = pick_ch4_0(e01_0, as_0);
        float c11_0 = pick_ch4_0(e11_0, as_0);
        float wSum_0 = c00_0 + c10_0 + c01_0 + c11_0;
        float _S15 = 0.25f * wSum_0;
        if(wSum_0 > 0.00009999999747379f)
        {

#line 101
            float invW_0 = 1.0f / wSum_0;

            float _S16 = c10_0 * invW_0;
            float _S17 = c01_0 * invW_0;
            float _S18 = c11_0 * invW_0;

#line 105
            w00_0 = c00_0 * invW_0;

#line 105
            w10_0 = _S16;

#line 105
            w01_0 = _S17;

#line 105
            w11_0 = _S18;

#line 100
        }
        else
        {

#line 100
            w00_0 = 0.25f;

#line 100
            w10_0 = 0.25f;

#line 100
            w01_0 = 0.25f;

#line 100
            w11_0 = 0.25f;

#line 100
        }

#line 100
        alphaBox_0 = _S15;

#line 92
    }
    else
    {

#line 92
        w00_0 = 0.25f;

#line 92
        w10_0 = 0.25f;

#line 92
        w01_0 = 0.25f;

#line 92
        w11_0 = 0.25f;

#line 92
        alphaBox_0 = 1.0f;

#line 92
    }

#line 109
    float3 lin_avg_0 = w00_0 * s2l_0(a00_0.xyz) + w10_0 * s2l_0(a10_0.xyz) + w01_0 * s2l_0(a01_0.xyz) + w11_0 * s2l_0(a11_0.xyz);
    float3 avg_N_0 = w00_0 * unpack_n_0(n00_0.xy) + w10_0 * unpack_n_0(n10_0.xy) + w01_0 * unpack_n_0(n01_0.xy) + w11_0 * unpack_n_0(n11_0.xy);
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);

    float2 nxy_c_0 = disk_clamp_0((avg_N_0 / len_N_0).xy);

    float r_avg_0 = w00_0 * a00_0.w + w10_0 * a10_0.w + w01_0 * a01_0.w + w11_0 * a11_0.w;


    float r_mip_0 = clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 0.00202500005252659f, 0.9604000449180603f), 0.25f), 0.04500000178813934f, 0.98000001907348633f);

    float ao_avg_0 = w00_0 * n00_0.z + w10_0 * n10_0.z + w01_0 * n01_0.z + w11_0 * n11_0.z;
    float h_avg_0 = w00_0 * n00_0.w + w10_0 * n10_0.w + w01_0 * n01_0.w + w11_0 * n11_0.w;

    float4 ext_avg_0 = w00_0 * e00_0 + w10_0 * e10_0 + w01_0 * e01_0 + w11_0 * e11_0;
    if(_S14)
    {

#line 124
        _S8 = alphaSlot_0 < int(4);

#line 124
    }
    else
    {

#line 124
        _S8 = false;

#line 124
    }

#line 124
    float4 ext_avg_1;

#line 124
    if(_S8)
    {

#line 124
        ext_avg_1 = set_ch4_0(ext_avg_0, uint(alphaSlot_0), clamp(alphaBox_0, 0.0f, 1.0f));

#line 124
    }
    else
    {

#line 124
        ext_avg_1 = ext_avg_0;

#line 124
    }



    dst0_0[gid_0.xy] = float4(l2s_0(lin_avg_0), r_mip_0);
    dst1_0[gid_0.xy] = float4(0.5f + 0.5f * nxy_c_0.x, 0.5f + 0.5f * nxy_c_0.y, ao_avg_0, h_avg_0);
    dstExt_0[gid_0.xy] = clamp(ext_avg_1, float4(0.0f, 0.0f, 0.0f, 0.0f), float4(1.0f, 1.0f, 1.0f, 1.0f));
    return;
}

