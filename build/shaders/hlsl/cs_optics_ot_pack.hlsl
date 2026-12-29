#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct PackCfg_0
{
    int4 origin_0;
    uint4 params_0;
    uint4 dstOrg_0;
};

cbuffer u_pk_0 : register(b1)
{
    PackCfg_0 u_pk_0;
}
StructuredBuffer<float > tileH_0 : register(t0);

StructuredBuffer<uint > tileAlbR0_0 : register(t1);

StructuredBuffer<uint > tileAlbR1_0 : register(t2);

StructuredBuffer<uint > tileExtra_0 : register(t3);

struct PresetCore_0
{
    float4  data_0[544L];
};

cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}
StructuredBuffer<uint > tileAoVar_0 : register(t4);

StructuredBuffer<uint2 > coarseWeath_0 : register(t5);

StructuredBuffer<float > u_ultraOt3_0 : register(t6);

RWTexture2D<float4 > dstAlbedoRough_0 : register(u0);

RWTexture2D<float4 > dstNormalAoHeight_0 : register(u1);

float2 unpack2f16_0(uint p_0)
{
    return float2((f16tof32((p_0 & 65535U))), (f16tof32(((p_0 >> 16U) & 65535U))));
}

float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

int pmod_i32_0(int v_0, int p_1)
{
    int r_0 = v_0 % p_1;
    int _S1;
    if(r_0 < int(0))
    {
        _S1 = r_0 + p_1;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

float3 km_coating_0(float3 R_sub_0, float3 Kc_0, float3 Sc_0, float dc_0)
{
    float _S2 = max(dc_0, 0.0f);
    if(_S2 <= 9.9999997473787516e-06f)
    {
        return clamp(R_sub_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    }
    float3 _S3 = max(Sc_0, float3(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    float3 _S4 = float3(1.0f, 1.0f, 1.0f);
    float3 _S5 = float3(0.0f, 0.0f, 0.0f);
    float3 a_0 = _S4 + max(Kc_0, _S5) / _S3;
    float3 b_0 = sqrt(max(a_0 * a_0 - _S4, float3(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    float3 ex_0 = exp(-2.0f * b_0 * _S3 * _S2);
    float3 _S6 = max(_S4 - ex_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    float3 one_p_ex_0 = _S4 + ex_0;
    return clamp(((_S4 - R_sub_0 * a_0) * _S6 + R_sub_0 * b_0 * one_p_ex_0) / max((a_0 - R_sub_0) * _S6 + b_0 * one_p_ex_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S5, _S4);
}

float3 lekner_dorf_wet_0(float3 R_dry_0, float W_in_0, float R_ext_0, float r_i_max_0, float3 kappa_w_0, float h_film_0)
{
    float W_0 = clamp(W_in_0, 0.0f, 1.0f);
    float r_i_0 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);
    float3 _S7 = float3(0.0f, 0.0f, 0.0f);
    float3 _S8 = float3(1.0f, 1.0f, 1.0f);
    float3 R0_0 = clamp(R_dry_0, _S7, _S8);
    return clamp((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0) * R0_0 / max(_S8 - r_i_0 * R0_0, float3(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(-2.0f * max(kappa_w_0, _S7) * max(h_film_0, 0.0f) * W_0), _S7, R0_0);
}

float cbrt_safe_0(float x_0)
{
    float _S9;
    if(x_0 > 0.0f)
    {
        _S9 = pow(x_0, 0.3333333432674408f);
    }
    else
    {
        _S9 = 0.0f;
    }
    return _S9;
}

float3 linear_to_oklab_0(float3 rgb_in_0)
{
    float3 rgb_0 = clamp(rgb_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float _S10 = rgb_0.x;
    float _S11 = rgb_0.y;
    float _S12 = rgb_0.z;
    float l_0 = cbrt_safe_0(0.41222146153450012f * _S10 + 0.53633254766464233f * _S11 + 0.051445994526147842f * _S12);
    float m_0 = cbrt_safe_0(0.21190349757671356f * _S10 + 0.68069952726364136f * _S11 + 0.10739696025848389f * _S12);
    float s_0 = cbrt_safe_0(0.088302463293075562f * _S10 + 0.28171885013580322f * _S11 + 0.6299787163734436f * _S12);
    return float3(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.0040720468387007713f * s_0, 1.9779984951019287f * l_0 - 2.4285922050476074f * m_0 + 0.45059370994567871f * s_0, 0.025904037058353424f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}

void mat7_mul_core_0(uint base_0, inout float  x_1[7L], out float  y_0[7L])
{
    uint r_1 = 0U;
    for(;;)
    {
        if(r_1 < 7U)
        {
        }
        else
        {
            break;
        }
        uint _S13 = base_0 + r_1 * 7U;
        uint c_0 = 0U;
        float acc_0 = 0.0f;
        for(;;)
        {
            if(c_0 < 7U)
            {
            }
            else
            {
                break;
            }
            float acc_1 = acc_0 + p_f32_0(_S13 + c_0) * x_1[c_0];
            c_0 = c_0 + 1U;
            acc_0 = acc_1;
        }
        y_0[r_1] = acc_0;
        r_1 = r_1 + 1U;
    }
    return;
}

void mat7_mulT_core_0(uint base_1, inout float  x_2[7L], out float  y_1[7L])
{
    uint r_2 = 0U;
    for(;;)
    {
        if(r_2 < 7U)
        {
        }
        else
        {
            break;
        }
        uint c_1 = 0U;
        float acc_2 = 0.0f;
        for(;;)
        {
            if(c_1 < 7U)
            {
            }
            else
            {
                break;
            }
            float acc_3 = acc_2 + p_f32_0(base_1 + c_1 * 7U + r_2) * x_2[c_1];
            c_1 = c_1 + 1U;
            acc_2 = acc_3;
        }
        y_1[r_2] = acc_2;
        r_2 = r_2 + 1U;
    }
    return;
}

float gauss_cdf_f32_0(float z_in_0)
{
    float z_0 = clamp(z_in_0, -8.0f, 8.0f);
    return 0.5f + 0.5f * tanh(z_0 * (0.79788458347320557f + 0.035677399486303329f * z_0 * z_0));
}

float eval_ot_knot48_0(uint base_2, float u01_0)
{
    float t_0 = clamp(u01_0, 0.0f, 1.0f) * 47.0f;
    uint _S14 = min(uint(floor(t_0)), 46U);
    uint _S15 = base_2 + _S14;
    return lerp(p_f32_0(_S15), p_f32_0(_S15 + 1U), t_0 - float(_S14));
}

void mat7_mulT_ultra_0(uint base_3, inout float  x_3[7L], out float  y_2[7L])
{
    uint r_3 = 0U;
    for(;;)
    {
        if(r_3 < 7U)
        {
        }
        else
        {
            break;
        }
        uint c_2 = 0U;
        float acc_4 = 0.0f;
        for(;;)
        {
            if(c_2 < 7U)
            {
            }
            else
            {
                break;
            }
            float acc_5 = acc_4 + u_ultraOt3_0.Load(base_3 + c_2 * 7U + r_3) * x_3[c_2];
            c_2 = c_2 + 1U;
            acc_4 = acc_5;
        }
        y_2[r_3] = acc_4;
        r_3 = r_3 + 1U;
    }
    return;
}

float eval_ot_knot64_ultra_0(uint base_4, float u01_1)
{
    float t_1 = clamp(u01_1, 0.0f, 1.0f) * 63.0f;
    uint _S16 = min(uint(floor(t_1)), 62U);
    uint _S17 = base_4 + _S16;
    return lerp(u_ultraOt3_0.Load(_S17), u_ultraOt3_0.Load(_S17 + 1U), t_1 - float(_S16));
}

void mat7_mul_ultra_0(uint base_5, inout float  x_4[7L], out float  y_3[7L])
{
    uint r_4 = 0U;
    for(;;)
    {
        if(r_4 < 7U)
        {
        }
        else
        {
            break;
        }
        uint _S18 = base_5 + r_4 * 7U;
        uint c_3 = 0U;
        float acc_6 = 0.0f;
        for(;;)
        {
            if(c_3 < 7U)
            {
            }
            else
            {
                break;
            }
            float acc_7 = acc_6 + u_ultraOt3_0.Load(_S18 + c_3) * x_4[c_3];
            c_3 = c_3 + 1U;
            acc_6 = acc_7;
        }
        y_3[r_4] = acc_6;
        r_4 = r_4 + 1U;
    }
    return;
}

float3 oklab_to_linear_0(float3 lab_0)
{
    float _S19 = lab_0.x;
    float _S20 = lab_0.y;
    float _S21 = lab_0.z;
    float l_1 = _S19 + 0.39633777737617493f * _S20 + 0.21580375730991364f * _S21;
    float m_1 = _S19 - 0.10556134581565857f * _S20 - 0.063854172825813293f * _S21;
    float s_1 = _S19 - 0.089484177529811859f * _S20 - 1.2914855480194092f * _S21;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(float3(4.0767416954040527f * l_2 - 3.3077116012573242f * m_2 + 0.23096993565559387f * s_2, -1.2684379816055298f * l_2 + 2.6097574234008789f * m_2 - 0.34131938219070435f * s_2, -0.0041960864327847958f * l_2 - 0.70341861248016357f * m_2 + 1.7076146602630615f * s_2), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}

float2 clamp_normal_disk_0(float2 nxy_in_0, float lim_0)
{
    float l_3 = length(nxy_in_0);
    float2 _S22;
    if(l_3 > lim_0)
    {
        _S22 = nxy_in_0 * (lim_0 / max(l_3, 1.00000001168609742e-07f));
    }
    else
    {
        _S22 = nxy_in_0;
    }
    return _S22;
}

struct PrePackPbr_0
{
    float3 rho_phys_0;
    float rough_0;
    float2 nxy_0;
    float V_sky_0;
    float h_pack_0;
};

PrePackPbr_0 eval_prepack_texel_0(uint2 gid_xy_0)
{
    uint sx_0;
    uint srcStart_0 = u_pk_0.params_0.y;
    uint tileW_0 = uint(u_pk_0.origin_0.z);
    int fullSzI_0 = u_pk_0.origin_0.w;
    float fullSz_0 = float(fullSzI_0);
    bool wrap_0;
    if(srcStart_0 == 0U)
    {
        wrap_0 = (u_pk_0.params_0.x) == tileW_0;
    }
    else
    {
        wrap_0 = false;
    }
    uint tx_0 = srcStart_0 + gid_xy_0.x;
    uint ty_0 = srcStart_0 + gid_xy_0.y;
    uint _S23 = ty_0 * tileW_0;
    uint idx_1 = _S23 + tx_0;
    float hc_0 = tileH_0.Load(idx_1);
    float2 ar0_0 = unpack2f16_0(tileAlbR0_0.Load(idx_1));
    float2 ar1_0 = unpack2f16_0(tileAlbR1_0.Load(idx_1));
    float2 ext_0 = unpack2f16_0(tileExtra_0.Load(idx_1));
    uint xm_0;
    if(wrap_0)
    {
        uint _S24 = (tx_0 + tileW_0 - 1U) % tileW_0;
        xm_0 = _S24;
    }
    else
    {
        xm_0 = tx_0 - 1U;
    }
    uint xp_0;
    if(wrap_0)
    {
        uint _S25 = (tx_0 + 1U) % tileW_0;
        xp_0 = _S25;
    }
    else
    {
        xp_0 = tx_0 + 1U;
    }
    uint ym_0;
    if(wrap_0)
    {
        uint _S26 = (ty_0 + tileW_0 - 1U) % tileW_0;
        ym_0 = _S26;
    }
    else
    {
        ym_0 = ty_0 - 1U;
    }
    uint yp_0;
    if(wrap_0)
    {
        uint _S27 = (ty_0 + 1U) % tileW_0;
        yp_0 = _S27;
    }
    else
    {
        yp_0 = ty_0 + 1U;
    }
    uint _S28 = ym_0 * tileW_0;
    uint _S29 = yp_0 * tileW_0;
    float _S30 = max(p_f32_0(5U), 0.004999999888241291f);
    float _S31 = 3.0f * tileH_0.Load(_S28 + xp_0);
    float _S32 = 3.0f * tileH_0.Load(_S29 + xp_0);
    float _S33 = 3.0f * tileH_0.Load(_S28 + xm_0);
    float _S34 = 3.0f * tileH_0.Load(_S29 + xm_0);
    float nz_floor_0 = clamp(p_f32_0(1226U), 0.2800000011920929f, 0.94999998807907104f);
    float3 n_vec_0 = normalize(float3(- ((_S31 + 10.0f * tileH_0.Load(_S23 + xp_0) + _S32 - (_S33 + 10.0f * tileH_0.Load(_S23 + xm_0) + _S34)) * 0.03125f * _S30), (_S34 + 10.0f * tileH_0.Load(_S29 + tx_0) + _S32 - (_S33 + 10.0f * tileH_0.Load(_S28 + tx_0) + _S31)) * 0.03125f * _S30, max(1.0f, nz_floor_0)));
    float _S35 = max(p_f32_0(1229U), 0.004999999888241291f);
    float _S36 = 1.0f / (2.0f * _S35 * _S35);
    float2 _S37 = float2(0.0f, 0.0f);
    int oy_0 = -1L;
    float2 v_num_0 = _S37;
    float v_den_0 = 0.0f;
    for(;;)
    {
        if(oy_0 <= 1L)
        {
        }
        else
        {
            break;
        }
        if(wrap_0)
        {
            uint _S38 = (ty_0 + tileW_0 + uint(oy_0)) % tileW_0;
            xm_0 = _S38;
        }
        else
        {
            xm_0 = uint(int(ty_0) + oy_0);
        }
        int ox_0 = -1L;
        for(;;)
        {
            if(ox_0 <= 1L)
            {
            }
            else
            {
                break;
            }
            if(wrap_0)
            {
                uint _S39 = (tx_0 + tileW_0 + uint(ox_0)) % tileW_0;
                sx_0 = _S39;
            }
            else
            {
                sx_0 = uint(int(tx_0) + ox_0);
            }
            uint sIdx_0 = xm_0 * tileW_0 + sx_0;
            float dh_0 = tileH_0.Load(sIdx_0) - hc_0;
            float w_b_0 = exp(- (dh_0 * dh_0) * _S36);
            float2 v_num_1 = v_num_0 + w_b_0 * unpack2f16_0(tileAoVar_0.Load(sIdx_0));
            float v_den_1 = v_den_0 + w_b_0;
            ox_0 = ox_0 + 1L;
            v_num_0 = v_num_1;
            v_den_0 = v_den_1;
        }
        oy_0 = oy_0 + 1L;
    }
    float2 ao_bilat_0 = v_num_0 / max(v_den_0, 9.99999997475242708e-07f);
    float V_sky_1 = clamp(ao_bilat_0.x * (1.0f - clamp(p_f32_0(1225U), 0.0f, 1.0f) * ext_0.x), 0.0f, 1.0f);
    uint cW_0 = u_pk_0.params_0.z;
    uint cm_0 = cW_0 - 1U;
    int gx_0 = pmod_i32_0(u_pk_0.origin_0.x + int(tx_0), fullSzI_0);
    int gy_0 = pmod_i32_0(u_pk_0.origin_0.y + int(ty_0), fullSzI_0);
    float _S40 = float(cW_0);
    float fx_0 = (float(gx_0) + 0.5f) / fullSz_0 * _S40 - 0.5f;
    float fy_0 = (float(gy_0) + 0.5f) / fullSz_0 * _S40 - 0.5f;
    float _S41 = floor(fx_0);
    int _S42 = int(cW_0);
    int _S43 = pmod_i32_0(int(_S41), _S42);
    uint cx0_0 = uint(_S43);
    float _S44 = floor(fy_0);
    int _S45 = pmod_i32_0(int(_S44), _S42);
    uint cy0_0 = uint(_S45);
    uint cx1_0 = (cx0_0 + 1U) & cm_0;
    uint _S46 = cy0_0 * cW_0;
    uint2 s00_0 = coarseWeath_0.Load(_S46 + cx0_0);
    uint2 s10_0 = coarseWeath_0.Load(_S46 + cx1_0);
    uint _S47 = ((cy0_0 + 1U) & cm_0) * cW_0;
    uint2 s01_0 = coarseWeath_0.Load(_S47 + cx0_0);
    uint2 s11_0 = coarseWeath_0.Load(_S47 + cx1_0);
    float2 _S48 = (float2)(fx_0 - _S41);
    float2 _S49 = (float2)(fy_0 - _S44);
    float2 wc_0 = lerp(lerp(unpack2f16_0(s00_0.x), unpack2f16_0(s10_0.x), _S48), lerp(unpack2f16_0(s01_0.x), unpack2f16_0(s11_0.x), _S48), _S49);
    float3 _S50 = float3(0.0f, 0.0f, 0.0f);
    float3 _S51 = float3(1.0f, 1.0f, 1.0f);
    float coat_d_0 = max(p_f32_0(1214U), 0.0f) * clamp(0.44999998807907104f * wc_0.y + 0.55000001192092896f * lerp(lerp(unpack2f16_0(s00_0.y), unpack2f16_0(s10_0.y), _S48), lerp(unpack2f16_0(s01_0.y), unpack2f16_0(s11_0.y), _S48), _S49).x, 0.0f, 1.0f);
    float W_loc_0 = clamp(p_f32_0(8U) * (0.64999997615814209f + 0.34999999403953552f * wc_0.x + 0.25f * ext_0.y), 0.0f, 1.0f);
    float3 rho_phys_1 = lekner_dorf_wet_0(km_coating_0(clamp(float3(ar0_0.x, ar0_0.y, ar1_0.x), _S50, _S51), float3(p_f32_0(1208U), p_f32_0(1209U), p_f32_0(1210U)), float3(p_f32_0(1211U), p_f32_0(1212U), p_f32_0(1213U)), coat_d_0), W_loc_0, p_f32_0(1216U), p_f32_0(1217U), float3(p_f32_0(1218U), p_f32_0(1219U), p_f32_0(1220U)), p_f32_0(9U));
    float _S52 = ar1_0.y;
    float r0_base_0 = clamp(_S52 + coat_d_0 * (p_f32_0(1215U) - _S52), 0.045000001788139343f, 0.98000001907348633f);
    float alpha0_0 = r0_base_0 * r0_base_0;
    float rough_1 = clamp(sqrt(sqrt(clamp(alpha0_0 * alpha0_0 + 2.0f * max(p_f32_0(1224U), 0.0f) * max(ao_bilat_0.y, 0.0f), 4.10062511946307495e-06f, 0.96059608459472656f))), 0.045000001788139343f, 0.98000001907348633f);
    float men_lvl_0 = clamp(p_f32_0(1221U), 0.05000000074505806f, 1.0f);
    float men_raw_0 = smoothstep(men_lvl_0, max(min(men_lvl_0 + 0.15000000596046448f, 1.0f), men_lvl_0 + 9.9999997473787516e-05f), W_loc_0);
    if(men_lvl_0 < 0.99900001287460327f)
    {
        v_den_0 = men_raw_0;
    }
    else
    {
        if(W_loc_0 >= 1.0f)
        {
            v_den_0 = 1.0f;
        }
        else
        {
            v_den_0 = 0.0f;
        }
    }
    float men_w_0 = v_den_0 * p_f32_0(1223U);
    float rough_2 = lerp(rough_1, clamp(p_f32_0(1222U), 0.059999998658895493f, 0.30000001192092896f), men_w_0);
    float3 n_vec_1 = normalize(lerp(n_vec_0, float3(0.0f, 0.0f, 1.0f), (float3)men_w_0));
    float _S53 = min(clamp(p_f32_0(1453U), 0.25f, 0.95999997854232788f), 0.95999997854232788f);
    float rough_3;
    float V_sky_2;
    float3 n_vec_2;
    float3 rho_phys_2;
    if((p_f32_0(12U)) > 0.5f)
    {
        float3 lab0_0 = linear_to_oklab_0(rho_phys_1);
        float  _S54[7L] = { lab0_0.x, lab0_0.y, lab0_0.z, n_vec_1.x, n_vec_1.y, rough_2, V_sky_1 };
        float  xc_0[7L];
        sx_0 = 0U;
        for(;;)
        {
            if(sx_0 < 7U)
            {
            }
            else
            {
                break;
            }
            xc_0[sx_0] = _S54[sx_0] - p_f32_0(1232U + sx_0);
            sx_0 = sx_0 + 1U;
        }
        float  z_1[7L];
        mat7_mul_core_0(1248U, xc_0, z_1);
        float w_ot1_0 = clamp(p_f32_0(1246U), 0.0f, 1.0f);
        float w_ot2_0 = clamp(p_f32_0(1247U), 0.0f, 1.0f);
        uint d_0;
        if(w_ot1_0 > 0.0010000000474974513f)
        {
            float  s1_0[7L];
            mat7_mulT_core_0(1346U, z_1, s1_0);
            float  s1m_0[7L];
            d_0 = 0U;
            for(;;)
            {
                if(d_0 < 7U)
                {
                }
                else
                {
                    break;
                }
                s1m_0[d_0] = lerp(s1_0[d_0], eval_ot_knot48_0(1456U + d_0 * 48U, gauss_cdf_f32_0(s1_0[d_0])), w_ot1_0);
                d_0 = d_0 + 1U;
            }
            mat7_mul_core_0(1346U, s1m_0, z_1);
        }
        if(w_ot2_0 > 0.0010000000474974513f)
        {
            float  s2_0[7L];
            mat7_mulT_core_0(1395U, z_1, s2_0);
            float  s2m_0[7L];
            d_0 = 0U;
            for(;;)
            {
                if(d_0 < 7U)
                {
                }
                else
                {
                    break;
                }
                s2m_0[d_0] = lerp(s2_0[d_0], eval_ot_knot48_0(1792U + d_0 * 48U, gauss_cdf_f32_0(s2_0[d_0])), w_ot2_0);
                d_0 = d_0 + 1U;
            }
            mat7_mul_core_0(1395U, s2m_0, z_1);
        }
        float w_ot3_0 = clamp(p_f32_0(2149U), 0.0f, 1.0f);
        if((u_pk_0.params_0.w) != 0U)
        {
            wrap_0 = w_ot3_0 > 0.0010000000474974513f;
        }
        else
        {
            wrap_0 = false;
        }
        if(wrap_0)
        {
            float  s3_0[7L];
            mat7_mulT_ultra_0(0U, z_1, s3_0);
            float  s3m_0[7L];
            d_0 = 0U;
            for(;;)
            {
                if(d_0 < 7U)
                {
                }
                else
                {
                    break;
                }
                s3m_0[d_0] = lerp(s3_0[d_0], eval_ot_knot64_ultra_0(49U + d_0 * 64U, gauss_cdf_f32_0(s3_0[d_0])), w_ot3_0);
                d_0 = d_0 + 1U;
            }
            mat7_mul_ultra_0(0U, s3m_0, z_1);
        }
        float  cal_0[7L];
        mat7_mul_core_0(1297U, z_1, cal_0);
        float  xo_0[7L];
        sx_0 = 0U;
        for(;;)
        {
            if(sx_0 < 7U)
            {
            }
            else
            {
                break;
            }
            xo_0[sx_0] = p_f32_0(1239U + sx_0) + cal_0[sx_0];
            sx_0 = sx_0 + 1U;
        }
        float _S55 = min(p_f32_0(1452U), 0.40000000596046448f);
        float3 _S56 = oklab_to_linear_0(float3(clamp(xo_0[int(0)], max(p_f32_0(1444U), 0.0f), min(p_f32_0(1451U), 1.0f)), clamp(xo_0[1L], max(p_f32_0(1445U), -0.40000000596046448f), _S55), clamp(xo_0[2L], max(p_f32_0(1446U), -0.40000000596046448f), _S55)));
        float2 nxy_ot_0 = clamp_normal_disk_0(float2(xo_0[3L], xo_0[4L]), _S53);
        float _S57 = clamp(xo_0[5L], max(p_f32_0(1449U), 0.045000001788139343f), min(p_f32_0(1454U), 0.98000001907348633f));
        float _S58 = clamp(xo_0[6L], max(p_f32_0(1450U), 0.0f), min(p_f32_0(1455U), 1.0f));
        n_vec_2 = normalize(float3(nxy_ot_0.x, nxy_ot_0.y, sqrt(max(1.0f - dot(nxy_ot_0, nxy_ot_0), nz_floor_0 * nz_floor_0))));
        rho_phys_2 = _S56;
        rough_3 = _S57;
        V_sky_2 = _S58;
    }
    else
    {
        n_vec_2 = n_vec_1;
        rho_phys_2 = rho_phys_1;
        rough_3 = rough_2;
        V_sky_2 = V_sky_1;
    }
    float2 nxy_safe_0 = clamp_normal_disk_0(n_vec_2.xy, 0.95999997854232788f);
    float h_pack_1 = clamp(p_f32_0(1227U) + hc_0 / max(max(p_f32_0(2151U), 0.05000000074505806f) * fullSz_0, 1.0f) * max(p_f32_0(1228U), 0.05000000074505806f), 0.0f, 1.0f);
    PrePackPbr_0 res_0;
    res_0.rho_phys_0 = clamp(rho_phys_2, _S50, _S51);
    res_0.rough_0 = rough_3;
    res_0.nxy_0 = nxy_safe_0;
    res_0.V_sky_0 = V_sky_2;
    res_0.h_pack_0 = h_pack_1;
    return res_0;
}

float4 pack_multibounce_cavity_0(float3 rho_in_0, float v_in_0, float beta_in_0)
{
    float3 _S59 = float3(0.0f, 0.0f, 0.0f);
    float3 _S60 = float3(1.0f, 1.0f, 1.0f);
    float3 rho_0 = clamp(rho_in_0, _S59, _S60);
    float V_0 = clamp(v_in_0, 0.0f, 1.0f);
    float beta_0 = clamp(beta_in_0, 0.0f, 0.98000001907348633f);
    if(V_0 == 0.0f)
    {
        return float4(rho_0, 0.0f);
    }
    float occ_0 = (1.0f - V_0) * beta_0;
    float _S61 = max(1.0f - max(rho_0.x, max(rho_0.y, rho_0.z)) * occ_0, V_0);
    return float4(clamp(rho_0 * (_S61 / max(_S60 - rho_0 * occ_0, float3(V_0, V_0, V_0))), _S59, rho_0), clamp(V_0 / _S61, V_0, 1.0f));
}

float3 linear_to_srgb_0(float3 c_in_0)
{
    float3 c_4 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = 1.0549999475479126f * pow(max(c_4, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_0 = c_4 * 12.920000076293945f;
    float _S62;
    if((c_4.x) <= 0.0031308000907301903f)
    {
        _S62 = lo_0.x;
    }
    else
    {
        _S62 = hi_0.x;
    }
    float _S63;
    if((c_4.y) <= 0.0031308000907301903f)
    {
        _S63 = lo_0.y;
    }
    else
    {
        _S63 = hi_0.y;
    }
    float _S64;
    if((c_4.z) <= 0.0031308000907301903f)
    {
        _S64 = lo_0.z;
    }
    else
    {
        _S64 = hi_0.z;
    }
    return float3(_S62, _S63, _S64);
}

[numthreads(8, 8, 1)]
void cs_optics_ot_pack(uint3 gid_0 : SV_DispatchThreadID)
{
    uint outW_0 = u_pk_0.params_0.x;
    bool _S65;
    if((gid_0.x) >= outW_0)
    {
        _S65 = true;
    }
    else
    {
        _S65 = (gid_0.y) >= outW_0;
    }
    if(_S65)
    {
        return;
    }
    PrePackPbr_0 pp_0 = eval_prepack_texel_0(gid_0.xy);
    float4 packed_cav_0 = pack_multibounce_cavity_0(pp_0.rho_phys_0, pp_0.V_sky_0, p_f32_0(7U));
    uint2 dstCoord_0 = uint2(u_pk_0.dstOrg_0.x + gid_0.x, u_pk_0.dstOrg_0.y + gid_0.y);
    dstAlbedoRough_0[dstCoord_0] = float4(linear_to_srgb_0(packed_cav_0.xyz), pp_0.rough_0);
    dstNormalAoHeight_0[dstCoord_0] = float4(0.5f + 0.5f * pp_0.nxy_0.x, 0.5f + 0.5f * pp_0.nxy_0.y, packed_cav_0.w, pp_0.h_pack_0);
    return;
}

