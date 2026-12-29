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
Texture2D<float4 > src0_0 : register(t0);

Texture2D<float4 > src1_0 : register(t1);

Texture2D<float4 > srcExt_0 : register(t2);

RWTexture2D<float4 > dst0_0 : register(u0);

RWTexture2D<float4 > dst1_0 : register(u1);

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
void cs_mip_joint_ext(uint3 gid_0 : SV_DispatchThreadID)
{
    uint dstW_0 = u_bcn_0.dims_0.x;
    uint dstH_0 = u_bcn_0.dims_0.y;
    bool useAlphaW_0;
    if((gid_0.x) >= dstW_0)
    {
        useAlphaW_0 = true;
    }
    else
    {
        useAlphaW_0 = (gid_0.y) >= dstH_0;
    }
    if(useAlphaW_0)
    {
        return;
    }
    uint srcW_0 = u_bcn_0.dims_0.z;
    uint srcH_0 = u_bcn_0.dims_0.w;
    int alphaSlot_0 = int(round(u_bcn_0.meta_0.x));
    float nr_1;
    if((u_bcn_0.meta_0.z) > 0.0f)
    {
        nr_1 = clamp(u_bcn_0.meta_0.z, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_1 = 1.0f;
    }
    bool linearAlb_0 = (u_bcn_0.meta_0.w) >= 0.5f;
    float tie_0;
    if((((gid_0.x) ^ (gid_0.y)) & 1U) == 0U)
    {
        tie_0 = 0.00049019610742107034f;
    }
    else
    {
        tie_0 = -0.00049019610742107034f;
    }
    float3 _S8 = float3(0.0f, 0.0f, 0.0f);
    float4 _S9 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    if(srcW_0 == (dstW_0 * 2U))
    {
        useAlphaW_0 = srcH_0 == (dstH_0 * 2U);
    }
    else
    {
        useAlphaW_0 = false;
    }
    float alphaBox_0;
    float w10_0;
    float w01_0;
    float w11_0;
    float alphaBox_1;
    float r_avg_0;
    float ao_avg_0;
    float h_avg_0;
    float3 alb_out_0;
    float3 alb_acc_0;
    float3 avg_N_0;
    float4 ext_avg_0;
    if(useAlphaW_0)
    {
        int2 m_0 = int2(int(srcW_0) - 1L, int(srcH_0) - 1L);
        int2 _S10 = int2(gid_0.xy * 2U);
        int3 _S11 = int3(min(_S10, m_0), int(0));
        float4 a00_0 = src0_0.Load(_S11);
        int3 _S12 = int3(min(_S10 + int2(1L, int(0)), m_0), int(0));
        float4 a10_0 = src0_0.Load(_S12);
        int3 _S13 = int3(min(_S10 + int2(int(0), 1L), m_0), int(0));
        float4 a01_0 = src0_0.Load(_S13);
        int3 _S14 = int3(min(_S10 + int2(1L, 1L), m_0), int(0));
        float4 a11_0 = src0_0.Load(_S14);
        float4 n00_0 = src1_0.Load(_S11);
        float4 n10_0 = src1_0.Load(_S12);
        float4 n01_0 = src1_0.Load(_S13);
        float4 n11_0 = src1_0.Load(_S14);
        float4 e00_0 = srcExt_0.Load(_S11);
        float4 e10_0 = srcExt_0.Load(_S12);
        float4 e01_0 = srcExt_0.Load(_S13);
        float4 e11_0 = srcExt_0.Load(_S14);
        if(alphaSlot_0 >= int(0))
        {
            useAlphaW_0 = alphaSlot_0 < 4L;
        }
        else
        {
            useAlphaW_0 = false;
        }
        if(useAlphaW_0)
        {
            uint as_0 = uint(alphaSlot_0);
            float c00_0 = pick_ch4_0(e00_0, as_0);
            float c10_0 = pick_ch4_0(e10_0, as_0);
            float c01_0 = pick_ch4_0(e01_0, as_0);
            float c11_0 = pick_ch4_0(e11_0, as_0);
            float wSum_0 = c00_0 + c10_0 + c01_0 + c11_0;
            float _S15 = 0.25f * wSum_0;
            if(wSum_0 > 9.9999997473787516e-05f)
            {
                float invW_0 = 1.0f / wSum_0;
                float _S16 = c10_0 * invW_0;
                float _S17 = c01_0 * invW_0;
                float _S18 = c11_0 * invW_0;
                alphaBox_0 = c00_0 * invW_0;
                w10_0 = _S16;
                w01_0 = _S17;
                w11_0 = _S18;
            }
            else
            {
                alphaBox_0 = 0.25f;
                w10_0 = 0.25f;
                w01_0 = 0.25f;
                w11_0 = 0.25f;
            }
            alphaBox_1 = _S15;
        }
        else
        {
            alphaBox_0 = 0.25f;
            w10_0 = 0.25f;
            w01_0 = 0.25f;
            w11_0 = 0.25f;
            alphaBox_1 = 1.0f;
        }
        if(linearAlb_0)
        {
            alb_acc_0 = alphaBox_0 * a00_0.xyz + w10_0 * a10_0.xyz + w01_0 * a01_0.xyz + w11_0 * a11_0.xyz;
        }
        else
        {
            alb_acc_0 = alphaBox_0 * s2l_0(a00_0.xyz) + w10_0 * s2l_0(a10_0.xyz) + w01_0 * s2l_0(a01_0.xyz) + w11_0 * s2l_0(a11_0.xyz);
        }
        if(nr_1 < 0.99989998340606689f)
        {
            avg_N_0 = alphaBox_0 * unpack_n_range_0(n00_0.xy, nr_1) + w10_0 * unpack_n_range_0(n10_0.xy, nr_1) + w01_0 * unpack_n_range_0(n01_0.xy, nr_1) + w11_0 * unpack_n_range_0(n11_0.xy, nr_1);
        }
        else
        {
            avg_N_0 = alphaBox_0 * unpack_n_0(n00_0.xy) + w10_0 * unpack_n_0(n10_0.xy) + w01_0 * unpack_n_0(n01_0.xy) + w11_0 * unpack_n_0(n11_0.xy);
        }
        float _S19 = alphaBox_0 * a00_0.w + w10_0 * a10_0.w + w01_0 * a01_0.w + w11_0 * a11_0.w;
        float _S20 = alphaBox_0 * n00_0.z + w10_0 * n10_0.z + w01_0 * n01_0.z + w11_0 * n11_0.z;
        float _S21 = alphaBox_0 * n00_0.w + w10_0 * n10_0.w + w01_0 * n01_0.w + w11_0 * n11_0.w;
        float4 _S22 = alphaBox_0 * e00_0 + w10_0 * e10_0 + w01_0 * e01_0 + w11_0 * e11_0;
        alphaBox_0 = alphaBox_1;
        r_avg_0 = _S19;
        ext_avg_0 = _S22;
        ao_avg_0 = _S20;
        h_avg_0 = _S21;
    }
    else
    {
        float _S23 = float(srcW_0);
        float _S24 = float(dstW_0);
        float aX_0 = float(gid_0.x) * _S23 / _S24;
        float bX_0 = float(gid_0.x + 1U) * _S23 / _S24;
        float _S25 = float(srcH_0);
        float _S26 = float(dstH_0);
        float aY_0 = float(gid_0.y) * _S25 / _S26;
        float bY_0 = float(gid_0.y + 1U) * _S25 / _S26;
        int x0_0 = int(floor(aX_0));
        int _S27 = min(min(int(ceil(bX_0)) - 1L, int(srcW_0) - 1L), x0_0 + 3L);
        int y0_0 = int(floor(aY_0));
        int _S28 = min(min(int(ceil(bY_0)) - 1L, int(srcH_0) - 1L), y0_0 + 3L);
        if(alphaSlot_0 >= int(0))
        {
            useAlphaW_0 = alphaSlot_0 < 4L;
        }
        else
        {
            useAlphaW_0 = false;
        }
        uint _S29;
        if(useAlphaW_0)
        {
            _S29 = uint(alphaSlot_0);
        }
        else
        {
            _S29 = 0U;
        }
        int iy_0;
        int ix_0;
        if(useAlphaW_0)
        {
            iy_0 = y0_0;
            alphaBox_0 = 0.0f;
            w10_0 = 0.0f;
            for(;;)
            {
                if(iy_0 <= _S28)
                {
                }
                else
                {
                    break;
                }
                int _S30 = iy_0 + 1L;
                float _S31 = max(min(float(_S30), bY_0) - max(float(iy_0), aY_0), 0.0f);
                if(_S31 <= 9.99999997475242708e-07f)
                {
                    w01_0 = alphaBox_0;
                    w11_0 = w10_0;
                    iy_0 = _S30;
                    alphaBox_0 = w01_0;
                    w10_0 = w11_0;
                    continue;
                }
                ix_0 = x0_0;
                w01_0 = alphaBox_0;
                w11_0 = w10_0;
                for(;;)
                {
                    if(ix_0 <= _S27)
                    {
                    }
                    else
                    {
                        break;
                    }
                    int _S32 = ix_0 + 1L;
                    float _S33 = max(min(float(_S32), bX_0) - max(float(ix_0), aX_0), 0.0f);
                    if(_S33 <= 9.99999997475242708e-07f)
                    {
                        ix_0 = _S32;
                        continue;
                    }
                    float wb_0 = _S33 * _S31;
                    float wAlphaSum_0 = w11_0 + wb_0 * pick_ch4_0(srcExt_0.Load(int3(ix_0, iy_0, int(0))), _S29);
                    w01_0 = w01_0 + wb_0;
                    w11_0 = wAlphaSum_0;
                    ix_0 = _S32;
                }
                iy_0 = _S30;
                alphaBox_0 = w01_0;
                w10_0 = w11_0;
            }
            alphaBox_0 = w10_0 / max(alphaBox_0, 9.99999997475242708e-07f);
            w11_0 = w10_0;
        }
        else
        {
            alphaBox_0 = 1.0f;
            w11_0 = 0.0f;
        }
        if(useAlphaW_0)
        {
            useAlphaW_0 = w11_0 > 9.9999997473787516e-05f;
        }
        else
        {
            useAlphaW_0 = false;
        }
        iy_0 = y0_0;
        alb_out_0 = _S8;
        float3 avg_N_1 = _S8;
        w10_0 = 0.0f;
        w01_0 = 0.0f;
        alphaBox_1 = 0.0f;
        float4 ext_avg_1 = _S9;
        float wSum_1 = 0.0f;
        for(;;)
        {
            if(iy_0 <= _S28)
            {
            }
            else
            {
                break;
            }
            int _S34 = iy_0 + 1L;
            float _S35 = max(min(float(_S34), bY_0) - max(float(iy_0), aY_0), 0.0f);
            float wSum_2;
            if(_S35 <= 9.99999997475242708e-07f)
            {
                alb_acc_0 = alb_out_0;
                avg_N_0 = avg_N_1;
                r_avg_0 = w10_0;
                ao_avg_0 = w01_0;
                h_avg_0 = alphaBox_1;
                ext_avg_0 = ext_avg_1;
                wSum_2 = wSum_1;
                iy_0 = _S34;
                alb_out_0 = alb_acc_0;
                avg_N_1 = avg_N_0;
                w10_0 = r_avg_0;
                w01_0 = ao_avg_0;
                alphaBox_1 = h_avg_0;
                ext_avg_1 = ext_avg_0;
                wSum_1 = wSum_2;
                continue;
            }
            ix_0 = x0_0;
            alb_acc_0 = alb_out_0;
            avg_N_0 = avg_N_1;
            r_avg_0 = w10_0;
            ao_avg_0 = w01_0;
            h_avg_0 = alphaBox_1;
            ext_avg_0 = ext_avg_1;
            wSum_2 = wSum_1;
            for(;;)
            {
                if(ix_0 <= _S27)
                {
                }
                else
                {
                    break;
                }
                int _S36 = ix_0 + 1L;
                float _S37 = max(min(float(_S36), bX_0) - max(float(ix_0), aX_0), 0.0f);
                if(_S37 <= 9.99999997475242708e-07f)
                {
                    ix_0 = _S36;
                    continue;
                }
                float wb_1 = _S37 * _S35;
                int3 _S38 = int3(ix_0, iy_0, int(0));
                float4 aT_0 = src0_0.Load(_S38);
                float4 nT_0 = src1_0.Load(_S38);
                float4 eT_0 = srcExt_0.Load(_S38);
                float w_0;
                if(useAlphaW_0)
                {
                    w_0 = wb_1 * pick_ch4_0(eT_0, _S29);
                }
                else
                {
                    w_0 = wb_1;
                }
                float3 _S39;
                if(linearAlb_0)
                {
                    _S39 = aT_0.xyz;
                }
                else
                {
                    _S39 = s2l_0(aT_0.xyz);
                }
                float3 alb_acc_1 = alb_acc_0 + w_0 * _S39;
                float3 _S40;
                if(nr_1 < 0.99989998340606689f)
                {
                    _S40 = unpack_n_range_0(nT_0.xy, nr_1);
                }
                else
                {
                    _S40 = unpack_n_0(nT_0.xy);
                }
                float3 avg_N_2 = avg_N_0 + w_0 * _S40;
                float r_avg_1 = r_avg_0 + w_0 * aT_0.w;
                float ao_avg_1 = ao_avg_0 + w_0 * nT_0.z;
                float h_avg_1 = h_avg_0 + w_0 * nT_0.w;
                float4 ext_avg_2 = ext_avg_0 + w_0 * eT_0;
                float wSum_3 = wSum_2 + w_0;
                alb_acc_0 = alb_acc_1;
                avg_N_0 = avg_N_2;
                r_avg_0 = r_avg_1;
                ao_avg_0 = ao_avg_1;
                h_avg_0 = h_avg_1;
                ext_avg_0 = ext_avg_2;
                wSum_2 = wSum_3;
                ix_0 = _S36;
            }
            iy_0 = _S34;
            alb_out_0 = alb_acc_0;
            avg_N_1 = avg_N_0;
            w10_0 = r_avg_0;
            w01_0 = ao_avg_0;
            alphaBox_1 = h_avg_0;
            ext_avg_1 = ext_avg_0;
            wSum_1 = wSum_2;
        }
        float invW_1 = 1.0f / max(wSum_1, 9.99999997475242708e-07f);
        float3 avg_N_3 = avg_N_1 * invW_1;
        float r_avg_2 = w10_0 * invW_1;
        float ao_avg_2 = w01_0 * invW_1;
        float h_avg_2 = alphaBox_1 * invW_1;
        float4 ext_avg_3 = ext_avg_1 * invW_1;
        alb_acc_0 = alb_out_0 * invW_1;
        avg_N_0 = avg_N_3;
        r_avg_0 = r_avg_2;
        ext_avg_0 = ext_avg_3;
        ao_avg_0 = ao_avg_2;
        h_avg_0 = h_avg_2;
    }
    if(linearAlb_0)
    {
        alb_out_0 = clamp(alb_acc_0 + float3(tie_0, tie_0, tie_0), _S8, float3(1.0f, 1.0f, 1.0f));
    }
    else
    {
        alb_out_0 = l2s_0(alb_acc_0);
    }
    float len_N_0 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);
    float2 nxy_c_0 = disk_clamp_0((avg_N_0 / len_N_0).xy);
    float2 nxy_out_0;
    if(nr_1 < 0.99989998340606689f)
    {
        nxy_out_0 = clamp(nxy_c_0 / nr_1, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));
    }
    else
    {
        nxy_out_0 = nxy_c_0;
    }
    float r_mip_0 = clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 4.10062511946307495e-06f, 0.92236828804016113f), 0.25f), 0.045000001788139343f, 0.98000001907348633f);
    if(alphaSlot_0 >= int(0))
    {
        useAlphaW_0 = alphaSlot_0 < 4L;
    }
    else
    {
        useAlphaW_0 = false;
    }
    if(useAlphaW_0)
    {
        ext_avg_0 = set_ch4_0(ext_avg_0, uint(alphaSlot_0), clamp(alphaBox_0, 0.0f, 1.0f));
    }
    dst0_0[gid_0.xy] = float4(alb_out_0, r_mip_0);
    dst1_0[gid_0.xy] = float4(0.5f + 0.5f * nxy_out_0.x, 0.5f + 0.5f * nxy_out_0.y, ao_avg_0, h_avg_0);
    dstExt_0[gid_0.xy] = clamp(ext_avg_0, _S9, float4(1.0f, 1.0f, 1.0f, 1.0f));
    return;
}

