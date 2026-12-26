#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 8 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage4_ao.slang"
struct AoCfg_0
{
    int4 origin_0;
    uint4 params_0;
    uint4 mOffs_0;
};

cbuffer u_ao_0 : register(b1)
{
    AoCfg_0 u_ao_0;
}

#line 16
StructuredBuffer<float > tileH_0 : register(t0);


#line 9 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
struct PresetCore_0
{
    float4  data_0[int(544)];
};


#line 14 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage4_ao.slang"
cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}

#line 17
StructuredBuffer<float > coarseMaxPyr_0 : register(t1);


#line 18
RWStructuredBuffer<uint > outAoVar_0 : register(u0);


#line 21 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
int pmod_i32_0(int v_0, int p_0)
{

#line 22
    int r_0 = v_0 % p_0;

#line 22
    int _S1;
    if(r_0 < int(0))
    {

#line 23
        _S1 = r_0 + p_0;

#line 23
    }
    else
    {

#line 23
        _S1 = r_0;

#line 23
    }

#line 23
    return _S1;
}


#line 20 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage4_ao.slang"
float p_f32_0(uint idx_0)
{

#line 21
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

float sample_tile_h_off_0(int bx_0, int by_0, float dx_0, float dy_0, int tileW_0, bool wrap_0)
{

#line 25
    float _S2 = floor(dx_0);

#line 25
    int ox_0 = int(_S2);
    float _S3 = floor(dy_0);

#line 26
    int oy_0 = int(_S3);
    float fx_0 = clamp(dx_0 - _S2, 0.0f, 1.0f);
    float fy_0 = clamp(dy_0 - _S3, 0.0f, 1.0f);

#line 28
    int y0_0;

#line 28
    int x0_0;

#line 28
    int x1_0;

#line 28
    int y1_0;

    if(wrap_0)
    {

#line 31
        int x0_1 = pmod_i32_0(bx_0 + ox_0, tileW_0);
        int y0_1 = pmod_i32_0(by_0 + oy_0, tileW_0);
        int _S4 = pmod_i32_0(x0_1 + int(1), tileW_0);
        int _S5 = pmod_i32_0(y0_1 + int(1), tileW_0);

#line 34
        y0_0 = y0_1;

#line 34
        x0_0 = x0_1;

#line 34
        x1_0 = _S4;

#line 34
        y1_0 = _S5;

#line 30
    }
    else
    {



        int _S6 = bx_0 + ox_0;

#line 36
        int _S7 = tileW_0 - int(1);

#line 36
        int _S8 = clamp(_S6, int(0), _S7);
        int _S9 = by_0 + oy_0;
        int _S10 = clamp(_S6 + int(1), int(0), _S7);
        int _S11 = clamp(_S9 + int(1), int(0), _S7);

#line 39
        y0_0 = clamp(_S9, int(0), _S7);

#line 39
        x0_0 = _S8;

#line 39
        x1_0 = _S10;

#line 39
        y1_0 = _S11;

#line 30
    }

#line 41
    uint w_0 = uint(tileW_0);
    uint _S12 = uint(y0_0) * w_0;

#line 42
    uint _S13 = uint(x0_0);
    uint _S14 = uint(x1_0);
    uint _S15 = uint(y1_0) * w_0;

    return lerp(lerp(tileH_0.Load(_S12 + _S13), tileH_0.Load(_S12 + _S14), fx_0), lerp(tileH_0.Load(_S15 + _S13), tileH_0.Load(_S15 + _S14), fx_0), fy_0);
}

float sample_coarse_max_0(float gx_f_0, float gy_f_0, float fullSz_0, uint mip_0)
{

#line 50
    uint _S16 = max((u_ao_0.params_0.z) >> mip_0, 1U);
    int cWi_0 = int(_S16);

#line 51
    uint off_0;
    if(mip_0 == 0U)
    {

#line 52
        off_0 = u_ao_0.mOffs_0.x;

#line 52
    }
    else
    {

#line 52
        if(mip_0 == 1U)
        {

#line 52
            off_0 = u_ao_0.mOffs_0.y;

#line 52
        }
        else
        {

#line 52
            if(mip_0 == 2U)
            {

#line 52
                off_0 = u_ao_0.mOffs_0.z;

#line 52
            }
            else
            {

#line 52
                off_0 = u_ao_0.mOffs_0.w;

#line 52
            }

#line 52
        }

#line 52
    }
    float _S17 = float(_S16);

#line 53
    float u_0 = frac((gx_f_0 + 0.5f) / fullSz_0) * _S17 - 0.5f;
    float v_1 = frac((gy_f_0 + 0.5f) / fullSz_0) * _S17 - 0.5f;
    float _S18 = floor(u_0);

#line 55
    int _S19 = pmod_i32_0(int(_S18), cWi_0);

#line 55
    uint x0_2 = uint(_S19);
    float _S20 = floor(v_1);

#line 56
    int _S21 = pmod_i32_0(int(_S20), cWi_0);

#line 56
    uint y0_2 = uint(_S21);
    int _S22 = pmod_i32_0(int(x0_2) + int(1), cWi_0);

#line 57
    uint x1_1 = uint(_S22);
    int _S23 = pmod_i32_0(int(y0_2) + int(1), cWi_0);
    float fx_1 = clamp(u_0 - _S18, 0.0f, 1.0f);

    uint _S24 = off_0 + y0_2 * _S16;

    uint _S25 = off_0 + uint(_S23) * _S16;

    return lerp(lerp(coarseMaxPyr_0.Load(_S24 + x0_2), coarseMaxPyr_0.Load(_S24 + x1_1), fx_1), lerp(coarseMaxPyr_0.Load(_S25 + x0_2), coarseMaxPyr_0.Load(_S25 + x1_1), fx_1), clamp(v_1 - _S20, 0.0f, 1.0f));
}


#line 13 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
uint pack2f16_0(float2 v_2)
{

#line 14
    return ((f32tof16((v_2.x))) & 65535U) | (((f32tof16((v_2.y))) & 65535U) << 16U);
}


#line 70 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage4_ao.slang"
[numthreads(8, 8, 1)]
void cs_horizon_ao(uint3 gid_0 : SV_DispatchThreadID)
{

#line 71
    uint span_0 = u_ao_0.params_0.x;

#line 71
    bool wrap_1;
    if((gid_0.x) >= span_0)
    {

#line 72
        wrap_1 = true;

#line 72
    }
    else
    {

#line 72
        wrap_1 = (gid_0.y) >= span_0;

#line 72
    }

#line 72
    if(wrap_1)
    {

#line 72
        return;
    }

#line 73
    uint padStart_0 = u_ao_0.params_0.y;
    uint tileW_1 = uint(u_ao_0.origin_0.z);
    if(padStart_0 == 0U)
    {

#line 75
        wrap_1 = span_0 == tileW_1;

#line 75
    }
    else
    {

#line 75
        wrap_1 = false;

#line 75
    }

    uint tx_0 = padStart_0 + gid_0.x;
    uint ty_0 = padStart_0 + gid_0.y;
    int _S26 = int(tileW_1);
    int fullSzI_0 = u_ao_0.origin_0.w;
    float fullSz_1 = float(fullSzI_0);
    int _S27 = int(tx_0);

#line 82
    int gxi_0 = pmod_i32_0(u_ao_0.origin_0.x + _S27, fullSzI_0);
    int _S28 = int(ty_0);

#line 83
    int gyi_0 = pmod_i32_0(u_ao_0.origin_0.y + _S28, fullSzI_0);
    float gx_0 = float(gxi_0);
    float gy_0 = float(gyi_0);

    uint _S29 = ty_0 * tileW_1;

#line 87
    uint idx_1 = _S29 + tx_0;
    float hc_0 = tileH_0.Load(idx_1);

#line 88
    uint xm_0;

    if(wrap_1)
    {

#line 90
        uint _S30 = (tx_0 + tileW_1 - 1U) % tileW_1;

#line 90
        xm_0 = _S30;

#line 90
    }
    else
    {

#line 90
        xm_0 = tx_0 - 1U;

#line 90
    }

#line 90
    uint xp_0;
    if(wrap_1)
    {

#line 91
        uint _S31 = (tx_0 + 1U) % tileW_1;

#line 91
        xp_0 = _S31;

#line 91
    }
    else
    {

#line 91
        xp_0 = tx_0 + 1U;

#line 91
    }

#line 91
    uint ym_0;
    if(wrap_1)
    {

#line 92
        uint _S32 = (ty_0 + tileW_1 - 1U) % tileW_1;

#line 92
        ym_0 = _S32;

#line 92
    }
    else
    {

#line 92
        ym_0 = ty_0 - 1U;

#line 92
    }

#line 92
    uint yp_0;
    if(wrap_1)
    {

#line 93
        uint _S33 = (ty_0 + 1U) % tileW_1;

#line 93
        yp_0 = _S33;

#line 93
    }
    else
    {

#line 93
        yp_0 = ty_0 + 1U;

#line 93
    }

    uint _S34 = ym_0 * tileW_1;

#line 95
    float h_ul_0 = tileH_0.Load(_S34 + xm_0);

#line 95
    float h_u_0 = tileH_0.Load(_S34 + tx_0);

#line 95
    float h_ur_0 = tileH_0.Load(_S34 + xp_0);
    float h_l_0 = tileH_0.Load(_S29 + xm_0);

#line 96
    float h_r_0 = tileH_0.Load(_S29 + xp_0);
    uint _S35 = yp_0 * tileW_1;

#line 97
    float h_dl_0 = tileH_0.Load(_S35 + xm_0);

#line 97
    float h_d_0 = tileH_0.Load(_S35 + tx_0);

#line 97
    float h_dr_0 = tileH_0.Load(_S35 + xp_0);

    float _S36 = max(p_f32_0(5U), 0.00499999988824129f);
    float _S37 = 1.0f / max(_S36, 0.00009999999747379f);
    float _S38 = 3.0f * h_ur_0;

#line 101
    float _S39 = 3.0f * h_dr_0;

#line 101
    float _S40 = 3.0f * h_ul_0;

#line 101
    float _S41 = 3.0f * h_dl_0;

#line 101
    float hx_0 = (_S38 + 10.0f * h_r_0 + _S39 - (_S40 + 10.0f * h_l_0 + _S41)) * 0.03125f * _S36;
    float hy_0 = (_S41 + 10.0f * h_d_0 + _S39 - (_S40 + 10.0f * h_u_0 + _S38)) * 0.03125f * _S36;

    float _S42 = 2.0f * hc_0;

#line 104
    float dxx_0 = (h_ul_0 + 2.0f * h_l_0 + h_dl_0 - 2.0f * (h_u_0 + _S42 + h_d_0) + (h_ur_0 + 2.0f * h_r_0 + h_dr_0)) * 0.25f * _S36;
    float dyy_0 = (h_ul_0 + 2.0f * h_u_0 + h_ur_0 - 2.0f * (h_l_0 + _S42 + h_r_0) + (h_dl_0 + 2.0f * h_d_0 + h_dr_0)) * 0.25f * _S36;
    float dxy_0 = (h_dr_0 - h_dl_0 - (h_ur_0 - h_ul_0)) * 0.25f * _S36;
    float sigma_g2_0 = 0.25f * (dxx_0 * dxx_0 + dyy_0 * dyy_0 + 2.0f * dxy_0 * dxy_0);

    float inv_n_0 = rsqrt(1.0f + hx_0 * hx_0 + hy_0 * hy_0);

    float _S43 = fullSz_1 / max(float(u_ao_0.params_0.z), 1.0f);
    float _S44 = max(fullSz_1 / 1024.0f, 1.0f);
    float _S45 = max(p_f32_0(6U), 12.0f) * _S44;
    float _S46 = clamp(p_f32_0(1230U), 0.0f, 2.0f);
    float _S47 = clamp(p_f32_0(1231U), 0.0f, 2.0f);
    float _S48 = frac(52.98291778564453125f * frac(0.06711056083440781f * gx_0 + 0.00583714991807938f * gy_0));


    float _S49 = min(_S44, 1.27999997138977051f);
    float  _S50[int(6)] = { 1.35000002384185791f, 2.5f, 4.30000019073486328f, 6.80000019073486328f, 9.69999980926513672f, 12.5f };
    float  _S51[int(7)] = { 6.5f, 11.0f, 17.0f, 26.0f, 40.0f, 62.0f, 96.0f };
    uint  _S52[int(7)] = { 0U, 0U, 0U, 1U, 1U, 2U, 3U };

    uint _S53 = max(u_ao_0.params_0.w, 1U);
    float inv_dirs_0 = 1.0f / float(_S53);

#line 125
    uint d_0 = 0U;

#line 125
    float v_sum_0 = 0.0f;

    for(;;)
    {

#line 127
        if(d_0 < _S53)
        {
        }
        else
        {

#line 127
            break;
        }

#line 128
        float ang_0 = 6.28318548202514648f * inv_dirs_0 * (float(d_0) + _S48);
        float cd_0 = cos(ang_0);
        float sd_0 = sin(ang_0);
        float g_d_dir_0 = hx_0 * cd_0 + hy_0 * sd_0;

#line 131
        float max_m_0 = max(0.0f, g_d_dir_0);

#line 131
        uint s_0 = 0U;


        for(;;)
        {

#line 134
            if(s_0 < 6U)
            {
            }
            else
            {

#line 134
                break;
            }

#line 135
            float r_1 = _S50[s_0] * _S49;
            float w_fall_0 = clamp(1.0f - r_1 * r_1 / (_S45 * _S45), 0.0f, 1.0f);
            float hs_0 = sample_tile_h_off_0(_S27, _S28, cd_0 * r_1, sd_0 * r_1, _S26, wrap_1);

            float _S54 = max(max_m_0, _S46 * w_fall_0 * (hs_0 - hc_0) / max(r_1 * _S37, 0.00000999999974738f));

#line 134
            uint _S55 = s_0 + 1U;

#line 134
            max_m_0 = _S54;

#line 134
            s_0 = _S55;

#line 134
        }

#line 134
        float max_m_1 = max_m_0;

#line 134
        uint s_1 = 0U;

#line 141
        for(;;)
        {

#line 141
            if(s_1 < 7U)
            {
            }
            else
            {

#line 141
                break;
            }

#line 142
            float r_2 = _S51[s_1] * _S44;
            if(r_2 <= (12.5f * _S49))
            {

#line 143
                s_1 = s_1 + 1U;

#line 141
                continue;
            }

            if(r_2 > _S45)
            {

#line 144
                break;
            }

#line 145
            float w_fall_1 = clamp(1.0f - r_2 * r_2 / (_S45 * _S45), 0.0f, 1.0f);
            float _S56 = sample_coarse_max_0(gx_0 + cd_0 * r_2, gy_0 + sd_0 * r_2, fullSz_1, _S52[s_1]);

#line 146
            max_m_1 = max(max_m_1, _S47 * w_fall_1 * (_S56 * _S43 - hc_0) / max(r_2 * _S37, 0.00000999999974738f));

#line 141
            s_1 = s_1 + 1U;

#line 141
        }

#line 152
        float inv_1m2_0 = 1.0f / (1.0f + max_m_1 * max_m_1);

        float v_sum_1 = v_sum_0 + max(inv_1m2_0 - g_d_dir_0 * (1.57079637050628662f - atan(max_m_1) - max_m_1 * inv_1m2_0), 0.0f);

#line 127
        d_0 = d_0 + 1U;

#line 127
        v_sum_0 = v_sum_1;

#line 127
    }

#line 159
    outAoVar_0[idx_1] = pack2f16_0(float2(clamp(v_sum_0 * inv_dirs_0 * inv_n_0 * (2.0f / (1.0f + inv_n_0)), 0.0f, 1.0f), sigma_g2_0));
    return;
}

