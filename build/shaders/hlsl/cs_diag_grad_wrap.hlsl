#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct TileCfg_0
{
    int4 origin_0;
    uint4 flags_0;
};

cbuffer u_tile_0 : register(b1)
{
    TileCfg_0 u_tile_0;
}
struct PresetCore_0
{
    float4  data_0[544L];
};

cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}
StructuredBuffer<float > u_ultra_0 : register(t0);

RWStructuredBuffer<float > outH_0 : register(u0);

float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

int4 p_lat_0(uint k_0)
{
    return int4(int(round(u_preset_0.data_0[4U + k_0].x)), int(round(u_preset_0.data_0[4U + k_0].y)), int(round(u_preset_0.data_0[4U + k_0].z)), int(round(u_preset_0.data_0[4U + k_0].w)));
}

struct LatCoord_0
{
    int2 cell_0;
    float2 frac_0;
};

LatCoord_0 eval_lat_coord_0(float2 uv_0, int4 M_0)
{
    int _S1 = M_0.x;
    int _S2 = M_0.y;
    int _S3 = M_0.z;
    int _S4 = M_0.w;
    float _S5 = uv_0.x;
    float ui_0 = floor(_S5);
    float _S6 = uv_0.y;
    float vi_0 = floor(_S6);
    float uf_0 = _S5 - ui_0;
    float vf_0 = _S6 - vi_0;
    float rfx_0 = uf_0 * float(_S1) + vf_0 * float(_S2);
    float rfy_0 = uf_0 * float(_S3) + vf_0 * float(_S4);
    float fx0_0 = floor(rfx_0);
    float fy0_0 = floor(rfy_0);
    LatCoord_0 outC_0;
    int _S7 = int(ui_0);
    int _S8 = int(vi_0);
    outC_0.cell_0 = int2(_S7 * _S1 + _S8 * _S2 + int(fx0_0), _S7 * _S3 + _S8 * _S4 + int(fy0_0));
    outC_0.frac_0 = float2(rfx_0 - fx0_0, rfy_0 - fy0_0);
    return outC_0;
}

uint pcg_u32_0(uint v_in_0)
{
    uint h_0 = (v_in_0 ^ (v_in_0 >> 16U)) * 2146121005U;
    uint h_1 = (h_0 ^ (h_0 >> 15U)) * 2221713035U;
    return h_1 ^ (h_1 >> 16U);
}

float2 hash2_u32_0(uint x_0, uint y_0, uint seed_0)
{
    uint h0_0 = pcg_u32_0(((x_0 * 2654435761U) ^ (y_0 * 2246822519U)) ^ (seed_0 * 3266489917U));
    return float2(float(h0_0), float(pcg_u32_0(h0_0 * 668265261U + 374761393U))) * 2.32830643653869629e-10f;
}

int pmod_i32_0(int v_0, int p_0)
{
    int r_0 = v_0 % p_0;
    int _S9;
    if(r_0 < int(0))
    {
        _S9 = r_0 + p_0;
    }
    else
    {
        _S9 = r_0;
    }
    return _S9;
}

float2 hash_adj_t2_0(int2 k_1, int4 M_1, uint seed_1, uint unbounded_0)
{
    if(unbounded_0 != 0U)
    {
        return hash2_u32_0(uint(k_1.x + 1048576L), uint(k_1.y + 1048576L), seed_1);
    }
    int _S10 = M_1.x;
    int _S11 = M_1.w;
    int _S12 = M_1.y;
    int _S13 = M_1.z;
    int _S14 = max(abs(_S10 * _S11 - _S12 * _S13), 1L);
    int _S15 = k_1.x;
    int _S16 = k_1.y;
    int _S17 = pmod_i32_0(_S11 * _S15 - _S12 * _S16, _S14);
    uint qx_0 = uint(_S17);
    int _S18 = pmod_i32_0(- _S13 * _S15 + _S10 * _S16, _S14);
    return hash2_u32_0(qx_0, uint(_S18), seed_1);
}

float3 t2_noise_grad_0(float2 uv_1, int4 M_2, uint seed_2, uint unbounded_1)
{
    float _S19 = float(M_2.x);
    float _S20 = float(M_2.y);
    float _S21 = float(M_2.z);
    float _S22 = float(M_2.w);
    LatCoord_0 lc_0 = eval_lat_coord_0(uv_1, M_2);
    int ix_0 = lc_0.cell_0.x;
    int iy_0 = lc_0.cell_0.y;
    float fx_0 = lc_0.frac_0.x;
    float fy_0 = lc_0.frac_0.y;
    float ux_0 = fx_0 * fx_0 * fx_0 * (fx_0 * (fx_0 * 6.0f - 15.0f) + 10.0f);
    float uy_0 = fy_0 * fy_0 * fy_0 * (fy_0 * (fy_0 * 6.0f - 15.0f) + 10.0f);
    float _S23 = fx_0 - 1.0f;
    float dux_0 = 30.0f * fx_0 * fx_0 * _S23 * _S23;
    float _S24 = fy_0 - 1.0f;
    float duy_0 = 30.0f * fy_0 * fy_0 * _S24 * _S24;
    float2 _S25 = hash_adj_t2_0(int2(ix_0, iy_0), M_2, seed_2, unbounded_1);
    float a_0 = _S25.x;
    int _S26 = ix_0 + 1L;
    float2 _S27 = hash_adj_t2_0(int2(_S26, iy_0), M_2, seed_2, unbounded_1);
    float b_0 = _S27.x;
    int _S28 = iy_0 + 1L;
    float2 _S29 = hash_adj_t2_0(int2(ix_0, _S28), M_2, seed_2, unbounded_1);
    float c_0 = _S29.x;
    float2 _S30 = hash_adj_t2_0(int2(_S26, _S28), M_2, seed_2, unbounded_1);
    float k1_0 = a_0 - b_0 - c_0 + _S30.x;
    float _S31 = b_0 - a_0;
    float _S32 = c_0 - a_0;
    float _S33 = k1_0 * ux_0;
    float drx_0 = (_S31 + k1_0 * uy_0) * dux_0 * 2.0f;
    float dry_0 = (_S32 + _S33) * duy_0 * 2.0f;
    return float3((a_0 + _S31 * ux_0 + _S32 * uy_0 + _S33 * uy_0) * 2.0f - 1.0f, drx_0 * _S19 + dry_0 * _S21, drx_0 * _S20 + dry_0 * _S22);
}

float grad_dot_t2_0(int2 cell_1, float2 d_0, int4 M_3, uint seed_3, uint unbounded_2)
{
    float2 _S34 = hash_adj_t2_0(cell_1, M_3, seed_3, unbounded_2);
    float ang_0 = _S34.x * 6.2831854820251465f;
    return cos(ang_0) * d_0.x + sin(ang_0) * d_0.y;
}

float t2_pnoise_0(float2 uv_2, int4 M_4, uint seed_4, uint unbounded_3)
{
    LatCoord_0 lc_1 = eval_lat_coord_0(uv_2, M_4);
    float fx_1 = lc_1.frac_0.x;
    float fy_1 = lc_1.frac_0.y;
    float ux_1 = fx_1 * fx_1 * fx_1 * (fx_1 * (fx_1 * 6.0f - 15.0f) + 10.0f);
    float uy_1 = fy_1 * fy_1 * fy_1 * (fy_1 * (fy_1 * 6.0f - 15.0f) + 10.0f);
    float g0_0 = grad_dot_t2_0(lc_1.cell_0, lc_1.frac_0, M_4, seed_4, unbounded_3);
    float g1_0 = grad_dot_t2_0(lc_1.cell_0 + int2(1L, int(0)), lc_1.frac_0 - float2(1.0f, 0.0f), M_4, seed_4, unbounded_3);
    float g2_0 = grad_dot_t2_0(lc_1.cell_0 + int2(int(0), 1L), lc_1.frac_0 - float2(0.0f, 1.0f), M_4, seed_4, unbounded_3);
    float g3_0 = grad_dot_t2_0(lc_1.cell_0 + int2(1L, 1L), lc_1.frac_0 - float2(1.0f, 1.0f), M_4, seed_4, unbounded_3);
    return lerp(lerp(g0_0, g1_0, ux_1), lerp(g2_0, g3_0, ux_1), uy_1) * 1.4142135381698608f;
}

float4 hash4_u32_0(uint x_1, uint y_1, uint seed_5)
{
    uint h0_1 = pcg_u32_0(((x_1 * 2654435761U) ^ (y_1 * 2246822519U)) ^ (seed_5 * 3266489917U));
    uint h1_0 = pcg_u32_0(h0_1 * 668265261U + 374761393U);
    uint h2_0 = pcg_u32_0(h1_0 * 2654435761U + 2246822507U);
    return float4(float(h0_1), float(h1_0), float(h2_0), float(pcg_u32_0(h2_0 * 3266489917U + 668265261U))) * 2.32830643653869629e-10f;
}

float4 hash4_adj_t2_0(int2 k_2, int4 M_5, uint seed_6, uint unbounded_4)
{
    if(unbounded_4 != 0U)
    {
        return hash4_u32_0(uint(k_2.x + 1048576L), uint(k_2.y + 1048576L), seed_6);
    }
    int _S35 = M_5.x;
    int _S36 = M_5.w;
    int _S37 = M_5.y;
    int _S38 = M_5.z;
    int _S39 = max(abs(_S35 * _S36 - _S37 * _S38), 1L);
    int _S40 = k_2.x;
    int _S41 = k_2.y;
    int _S42 = pmod_i32_0(_S36 * _S40 - _S37 * _S41, _S39);
    uint qx_1 = uint(_S42);
    int _S43 = pmod_i32_0(- _S38 * _S40 + _S35 * _S41, _S39);
    return hash4_u32_0(qx_1, uint(_S43), seed_6);
}

float quintic_smooth_0(float t_in_0)
{
    float t_0 = clamp(t_in_0, 0.0f, 1.0f);
    return t_0 * t_0 * t_0 * (t_0 * (t_0 * 6.0f - 15.0f) + 10.0f);
}

float aa_step_0(float d_1, float delta_aa_0)
{
    return quintic_smooth_0(0.5f + d_1 / max(delta_aa_0, 1.00000001168609742e-07f));
}

float cbrt_safe_0(float x_2)
{
    float _S44;
    if(x_2 > 0.0f)
    {
        _S44 = pow(x_2, 0.3333333432674408f);
    }
    else
    {
        _S44 = 0.0f;
    }
    return _S44;
}

float3 linear_to_oklab_0(float3 rgb_in_0)
{
    float3 rgb_0 = clamp(rgb_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float _S45 = rgb_0.x;
    float _S46 = rgb_0.y;
    float _S47 = rgb_0.z;
    float l_0 = cbrt_safe_0(0.41222146153450012f * _S45 + 0.53633254766464233f * _S46 + 0.051445994526147842f * _S47);
    float m_0 = cbrt_safe_0(0.21190349757671356f * _S45 + 0.68069952726364136f * _S46 + 0.10739696025848389f * _S47);
    float s_0 = cbrt_safe_0(0.088302463293075562f * _S45 + 0.28171885013580322f * _S46 + 0.6299787163734436f * _S47);
    return float3(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.0040720468387007713f * s_0, 1.9779984951019287f * l_0 - 2.4285922050476074f * m_0 + 0.45059370994567871f * s_0, 0.025904037058353424f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}

float nyq_w_0(float freq_0, float fullSz_0)
{
    float _S48 = max(fullSz_0, 1.0f);
    return 1.0f - smoothstep(0.23999999463558197f * _S48, 0.46000000834465027f * _S48, freq_0);
}

int gcd_i32_0(int a_in_0, int b_in_0)
{
    int _S49 = abs(a_in_0);
    int b_1 = abs(b_in_0);
    int a_1 = _S49;
    uint it_0 = 0U;
    for(;;)
    {
        if(it_0 < 12U)
        {
        }
        else
        {
            break;
        }
        if(b_1 == int(0))
        {
            break;
        }
        int t_1 = a_1 % b_1;
        uint _S50 = it_0 + 1U;
        a_1 = b_1;
        b_1 = t_1;
        it_0 = _S50;
    }
    return max(a_1, 1L);
}

float2 safe_norm2_0(float2 v_1, float2 fallback_unit_0)
{
    float l2_0 = dot(v_1, v_1);
    float2 _S51;
    if(l2_0 > 1.00000001335143196e-10f)
    {
        _S51 = v_1 * rsqrt(max(l2_0, 1.00000001335143196e-10f));
    }
    else
    {
        _S51 = fallback_unit_0;
    }
    return _S51;
}

float harmonic_wall_dist_0(float u1_0, float u2_0)
{
    return u1_0 * u2_0 * rsqrt(u1_0 * u1_0 + u2_0 * u2_0 + 9.99999993922529029e-09f);
}

float3 oklab_to_linear_0(float3 lab_0)
{
    float _S52 = lab_0.x;
    float _S53 = lab_0.y;
    float _S54 = lab_0.z;
    float l_1 = _S52 + 0.39633777737617493f * _S53 + 0.21580375730991364f * _S54;
    float m_1 = _S52 - 0.10556134581565857f * _S53 - 0.063854172825813293f * _S54;
    float s_1 = _S52 - 0.089484177529811859f * _S53 - 1.2914855480194092f * _S54;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(float3(4.0767416954040527f * l_2 - 3.3077116012573242f * m_2 + 0.23096993565559387f * s_2, -1.2684379816055298f * l_2 + 2.6097574234008789f * m_2 - 0.34131938219070435f * s_2, -0.0041960864327847958f * l_2 - 0.70341861248016357f * m_2 + 1.7076146602630615f * s_2), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}

struct ScafOut_0
{
    float height_0;
    float3 alb_lin_0;
    float rough_0;
    float cav_hint_0;
    float wet_hint_0;
    float groove_mask_0;
    float frac_mask_0;
};

ScafOut_0 eval_universal_stage1_0(float2 uv_3, float fullSz_1, uint seedOff_0, uint unb_0)
{
    float h_acc_0;
    float rough_acc_0;
    uint seed_7 = uint(max(p_f32_0(2U), 1.0f)) + seedOff_0;
    float h_px_0 = 1.0f / fullSz_1;
    float aa_0 = 1.2000000476837158f * h_px_0;
    float3 n0_0 = t2_noise_grad_0(uv_3, p_lat_0(0U), seed_7 + 11U, unb_0);
    float3 n1_0 = t2_noise_grad_0(uv_3, p_lat_0(1U), seed_7 + 29U, unb_0);
    float3 n2_0 = t2_noise_grad_0(uv_3, p_lat_0(2U), seed_7 + 53U, unb_0);
    float _S55 = n0_0.x;
    float _S56 = n1_0.x;
    float _S57 = 0.11999999731779099f * n2_0.x;
    float2 warp_off_0 = p_f32_0(10U) * 0.014999999664723873f * float2(0.60000002384185791f * _S55 + 0.2800000011920929f * _S56 + _S57, 0.60000002384185791f * _S56 - 0.2800000011920929f * _S55 + _S57);
    float2 w_uv_0 = uv_3 + warp_off_0;
    float3 lab_acc_0 = float3(p_f32_0(576U), p_f32_0(577U), p_f32_0(578U));
    float rough_acc_1 = clamp(p_f32_0(579U), 0.05000000074505806f, 0.98000001907348633f);
    float c_cos_0 = p_f32_0(656U);
    float c_sin_0 = p_f32_0(657U);
    float m3_0 = t2_pnoise_0(w_uv_0, p_lat_0(3U), seed_7 + 101U, unb_0);
    int4 _S58 = p_lat_0(4U);
    uint _S59 = seed_7 + 137U;
    float m4_0 = t2_pnoise_0(w_uv_0, _S58, _S59, unb_0);
    float m5_0 = t2_pnoise_0(w_uv_0, p_lat_0(5U), seed_7 + 173U, unb_0);
    float z_mac_0 = 0.5f * m3_0 + 0.31999999284744263f * m4_0 + 0.18000000715255737f * m5_0;
    float rid1_0 = 1.0f - abs(m4_0);
    float h_acc_1 = p_f32_0(572U) * z_mac_0 + p_f32_0(573U) * (0.60000002384185791f * (rid1_0 * rid1_0 - 0.44999998807907104f) + 0.40000000596046448f * (1.0f - abs(m5_0) - 0.5f)) + p_f32_0(574U) * tanh(2.2000000476837158f * z_mac_0);
    float strata_amp_0 = p_f32_0(575U);
    float h_acc_2;
    if((abs(strata_amp_0)) > 9.9999997473787516e-06f)
    {
        float _S60 = max(round(p_f32_0(583U)), 1.0f);
        float sdip_0 = round(p_f32_0(585U));
        float2 uvi_0 = floor(uv_3);
        float2 uvf_0 = uv_3 - uvi_0;
        float bint_0 = _S60 * uvi_0.y + sdip_0 * uvi_0.x;
        h_acc_2 = h_acc_1 + strata_amp_0 * tanh(max(p_f32_0(584U), 0.5f) * sin(6.2831854820251465f * (_S60 * (uvf_0.y + warp_off_0.y) + sdip_0 * (uvf_0.x + warp_off_0.x) + (bint_0 - floor(bint_0)) + 0.30000001192092896f * m3_0)));
    }
    else
    {
        h_acc_2 = h_acc_1;
    }
    lab_acc_0[int(0)] = lab_acc_0[int(0)] + p_f32_0(580U) * z_mac_0;
    float _S61 = p_f32_0(581U) * z_mac_0;
    lab_acc_0[1L] = lab_acc_0[1L] + _S61 * c_cos_0;
    lab_acc_0[2L] = lab_acc_0[2L] + _S61 * c_sin_0;
    float rough_acc_2 = rough_acc_1 + p_f32_0(582U) * z_mac_0;
    float2 _S62 = float2(0.0f, 0.0f);
    float cell_w_0 = clamp(p_f32_0(64U), 0.0f, 1.0f);
    float cell_rot90_0;
    float cav_hint_1;
    float wet_hint_1;
    float groove_mask_1;
    float rough_acc_3;
    float g_0;
    float2 cell_uv_jump_0;
    float2 u_h_0;
    int oy_0;
    int ox_0;
    if(cell_w_0 > 9.9999997473787516e-05f)
    {
        int _S63 = int(round(p_f32_0(65U)));
        int _S64 = int(round(p_f32_0(66U)));
        int _S65 = int(round(p_f32_0(67U)));
        int _S66 = int(round(p_f32_0(68U)));
        int4 Mb_0 = int4(_S63, _S64, _S65, _S66);
        int4 Mb_1;
        if((_S63 * _S66 - _S64 * _S65) == int(0))
        {
            Mb_1 = int4(6L, int(0), int(0), 6L);
        }
        else
        {
            Mb_1 = Mb_0;
        }
        LatCoord_0 lcb_0 = eval_lat_coord_0(uv_3 + p_f32_0(86U) * 0.014999999664723873f * float2(_S55 + 0.44999998807907104f * _S56, _S56 - 0.44999998807907104f * _S55), Mb_1);
        float stag_frac_0 = round(p_f32_0(69U)) / max(round(p_f32_0(70U)), 1.0f);
        if((p_f32_0(71U)) > 0.5f)
        {
            cell_rot90_0 = 1.0f;
        }
        else
        {
            cell_rot90_0 = 0.0f;
        }
        float jit_0 = clamp(p_f32_0(72U), 0.0f, 0.92000001668930054f);
        float _S67 = clamp(p_f32_0(73U), 2.0f, 12.0f);
        float _S68 = clamp(p_f32_0(74U), 0.0f, 0.5f);
        float _S69 = clamp(p_f32_0(87U), 0.0f, 0.44999998807907104f);
        float aspect_0 = clamp(p_f32_0(105U), 0.25f, 4.0f);
        int _S70 = lcb_0.cell_0.y;
        float row_shift_0 = frac(float(_S70) * stag_frac_0);
        float sx_f_0 = lcb_0.frac_0.x + row_shift_0;
        float _S71 = floor(sx_f_0);
        int _S72 = lcb_0.cell_0.x + int(_S71);
        int2 c0_0 = int2(_S72, _S70);
        float2 _S73 = float2(sx_f_0 - _S71, lcb_0.frac_0.y);
        float4 _S74 = float4(0.5f, 0.5f, 0.5f, 0.5f);
        cav_hint_1 = 1.0e+06f;
        wet_hint_1 = 1.0e+06f;
        cell_uv_jump_0 = _S62;
        float4 best_h_0 = _S74;
        int2 best_cell_0 = c0_0;
        oy_0 = -1L;
        for(;;)
        {
            if(oy_0 <= 1L)
            {
            }
            else
            {
                break;
            }
            int row_y_0 = _S70 + oy_0;
            float _S75 = frac(float(row_y_0) * stag_frac_0);
            groove_mask_1 = cav_hint_1;
            rough_acc_3 = wet_hint_1;
            u_h_0 = cell_uv_jump_0;
            float4 best_h_1 = best_h_0;
            int2 best_cell_1 = best_cell_0;
            ox_0 = -1L;
            for(;;)
            {
                if(ox_0 <= 1L)
                {
                }
                else
                {
                    break;
                }
                int2 cand_stag_0 = int2(_S72 + ox_0, row_y_0);
                float4 hc_0 = hash4_adj_t2_0(cand_stag_0, Mb_1, seed_7 + 211U, unb_0);
                float2 delta_0 = _S73 - float2(float(ox_0) + 0.5f + jit_0 * (hc_0.x - 0.5f) - (_S75 - row_shift_0), float(oy_0) + 0.5f + jit_0 * (hc_0.y - 0.5f));
                float ax_0 = abs(delta_0.x) + 9.99999997475242708e-07f;
                float ay_0 = abs(delta_0.y) + 9.99999997475242708e-07f;
                float _S76 = max(ax_0, ay_0);
                float dist_0 = _S76 * pow(1.0f + pow(min(ax_0, ay_0) / _S76, _S67), 1.0f / _S67) + _S68 * (ax_0 * ay_0) / max(_S76, 9.9999997473787516e-05f) - _S69 * (hc_0.z - 0.5f) * 0.34999999403953552f;
                if(dist_0 < groove_mask_1)
                {
                    float _S77 = groove_mask_1;
                    groove_mask_1 = dist_0;
                    rough_acc_3 = _S77;
                    u_h_0 = delta_0;
                    best_h_1 = hc_0;
                    best_cell_1 = cand_stag_0;
                }
                else
                {
                    if(dist_0 < rough_acc_3)
                    {
                        g_0 = dist_0;
                    }
                    else
                    {
                        g_0 = rough_acc_3;
                    }
                    rough_acc_3 = g_0;
                }
                ox_0 = ox_0 + 1L;
            }
            int _S78 = oy_0 + 1L;
            cav_hint_1 = groove_mask_1;
            wet_hint_1 = rough_acc_3;
            cell_uv_jump_0 = u_h_0;
            best_h_0 = best_h_1;
            best_cell_0 = best_cell_1;
            oy_0 = _S78;
        }
        float _S79 = max(0.5f * (wet_hint_1 - cav_hint_1), 0.0f);
        float _S80 = max(0.5f - abs(cell_uv_jump_0.x), 0.0f);
        float _S81 = max(0.5f - abs(cell_uv_jump_0.y), 0.0f);
        bool _S82 = aspect_0 <= 1.0f;
        if(_S82)
        {
            groove_mask_1 = _S80;
        }
        else
        {
            groove_mask_1 = _S80 / aspect_0;
        }
        if(_S82)
        {
            rough_acc_3 = _S81 * aspect_0;
        }
        else
        {
            rough_acc_3 = _S81;
        }
        float _S83 = max(max(length(float2(float(Mb_1.x), float(Mb_1.z))), length(float2(float(Mb_1.y), float(Mb_1.w)))), 1.0f);
        float _S84 = lerp(_S79, min(_S79, min(groove_mask_1, rough_acc_3)), 1.0f - smoothstep(0.079999998211860657f, 0.31999999284744263f, jit_0)) - max(p_f32_0(75U) * (1.0f + p_f32_0(110U) * (0.60000002384185791f * m4_0 + 0.40000000596046448f * m5_0)), 1.5f * h_px_0 * _S83);
        float gm_0 = 1.0f - aa_step_0(_S84, max(aa_0 * _S83, 0.0020000000949949026f));
        float bev_t_0 = clamp(_S84 / max(p_f32_0(76U), 9.9999997473787516e-05f), 0.0f, 1.0f);
        float _S85 = max(p_f32_0(79U), 0.34999999403953552f);
        float bev_s_0 = quintic_smooth_0(bev_t_0);
        if(bev_s_0 > 0.0f)
        {
            cav_hint_1 = pow(bev_s_0, _S85);
        }
        else
        {
            cav_hint_1 = 0.0f;
        }
        float _S86 = 1.0f - gm_0;
        float h_cell_0 = p_f32_0(104U) - p_f32_0(77U) * gm_0 + p_f32_0(78U) * (cav_hint_1 + p_f32_0(109U) * sin(bev_t_0 * 3.1415927410125732f) * 0.15000000596046448f - 0.5f) * _S86 + p_f32_0(80U) * (best_h_0.z - 0.5f) * _S86 + p_f32_0(81U) * dot(cell_uv_jump_0, best_h_0.xy - 0.5f) * _S86;
        float4 hb2_0 = hash4_adj_t2_0(best_cell_0, Mb_1, seed_7 + 577U, unb_0);
        float p1_0 = clamp(p_f32_0(111U), 0.05000000074505806f, 0.94999998807907104f);
        float p2_0 = clamp(p_f32_0(112U), p1_0 + 0.019999999552965164f, 0.99000000953674316f);
        float _S87 = best_h_0.w;
        float w1_0 = smoothstep(p1_0 - 0.079999998211860657f, p1_0 + 0.079999998211860657f, _S87);
        float w2_0 = smoothstep(p2_0 - 0.079999998211860657f, p2_0 + 0.079999998211860657f, _S87);
        float mixed_rgh_0 = lerp(clamp(lerp(lerp(p_f32_0(95U), p_f32_0(99U), w1_0), p_f32_0(103U), w2_0) + p_f32_0(84U) * (hb2_0.y - 0.5f) * 2.0f, 0.039999999105930328f, 0.98000001907348633f), clamp(p_f32_0(91U), 0.039999999105930328f, 0.98000001907348633f), gm_0);
        float h_acc_3 = h_acc_2 + cell_w_0 * h_cell_0;
        lab_acc_0 = lerp(lab_acc_0, linear_to_oklab_0(lerp(clamp(lerp(lerp(float3(p_f32_0(92U), p_f32_0(93U), p_f32_0(94U)), float3(p_f32_0(96U), p_f32_0(97U), p_f32_0(98U)), (float3)w1_0), float3(p_f32_0(100U), p_f32_0(101U), p_f32_0(102U)), (float3)w2_0) * (1.0f + p_f32_0(83U) * (hb2_0.x - 0.5f) * 2.0f), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f)), float3(p_f32_0(88U), p_f32_0(89U), p_f32_0(90U)), (float3)gm_0)), (float3)cell_w_0);
        float _S88 = lerp(rough_acc_2, mixed_rgh_0, cell_w_0);
        float groove_mask_2 = gm_0 * cell_w_0;
        float _S89 = max(0.0f, groove_mask_2 * clamp(p_f32_0(106U), 0.0f, 1.0f));
        float _S90 = max(0.0f, groove_mask_2 * clamp(p_f32_0(107U), 0.0f, 1.0f));
        float _S91 = cell_rot90_0 * float((best_cell_0.x + best_cell_0.y) & 1L);
        cell_uv_jump_0 = (hb2_0.zw - 0.5f) * p_f32_0(82U) * _S86;
        cell_rot90_0 = _S91;
        cav_hint_1 = _S89;
        wet_hint_1 = _S90;
        groove_mask_1 = groove_mask_2;
        h_acc_2 = h_acc_3;
        rough_acc_3 = _S88;
    }
    else
    {
        cell_uv_jump_0 = _S62;
        cell_rot90_0 = 0.0f;
        cav_hint_1 = 0.0f;
        wet_hint_1 = 0.0f;
        groove_mask_1 = 0.0f;
        rough_acc_3 = rough_acc_2;
    }
    float2 u_h_1 = w_uv_0 + cell_uv_jump_0;
    if(cell_rot90_0 > 0.5f)
    {
        u_h_0 = float2(- u_h_1.y, u_h_1.x);
    }
    else
    {
        u_h_0 = u_h_1;
    }
    float2 uh_i_0 = floor(u_h_0);
    float2 _S92 = u_h_0 - uh_i_0;
    uint k_3 = 0U;
    for(;;)
    {
        if(k_3 < 16U)
        {
        }
        else
        {
            break;
        }
        uint b_2 = 128U + k_3 * 8U;
        float mx_0 = round(p_f32_0(b_2));
        float my_0 = round(p_f32_0(b_2 + 1U));
        float ah_0 = p_f32_0(b_2 + 4U);
        float al_0 = p_f32_0(b_2 + 5U);
        float ac_0 = p_f32_0(b_2 + 6U);
        float ar_0 = p_f32_0(b_2 + 7U);
        if((abs(ah_0) + abs(al_0) + abs(ac_0) + abs(ar_0)) < 9.99999997475242708e-07f)
        {
            k_3 = k_3 + 1U;
            continue;
        }
        float nw_0 = nyq_w_0(length(float2(mx_0, my_0)), fullSz_1);
        if(nw_0 <= 9.9999997473787516e-06f)
        {
            k_3 = k_3 + 1U;
            continue;
        }
        float kap_0 = p_f32_0(b_2 + 3U);
        float cyc_i_0 = mx_0 * uh_i_0.x + my_0 * uh_i_0.y;
        float th_0 = 6.2831854820251465f * (mx_0 * _S92.x + my_0 * _S92.y + (cyc_i_0 - floor(cyc_i_0))) + p_f32_0(b_2 + 2U);
        float _S93 = abs(kap_0);
        if(_S93 > 0.079999998211860657f)
        {
            g_0 = tanh(kap_0 * cos(th_0)) / tanh(_S93);
        }
        else
        {
            g_0 = cos(th_0);
        }
        float gn_0 = g_0 * nw_0;
        float h_acc_4 = h_acc_2 + ah_0 * gn_0;
        lab_acc_0[int(0)] = lab_acc_0[int(0)] + al_0 * gn_0;
        float _S94 = ac_0 * gn_0;
        lab_acc_0[1L] = lab_acc_0[1L] + _S94 * c_cos_0;
        lab_acc_0[2L] = lab_acc_0[2L] + _S94 * c_sin_0;
        float rough_acc_4 = rough_acc_3 + ar_0 * gn_0;
        h_acc_2 = h_acc_4;
        rough_acc_3 = rough_acc_4;
        k_3 = k_3 + 1U;
    }
    uint _S95 = min(uint(round(max(p_f32_0(2146U), 0.0f))), 48U);
    bool _S96;
    if(((u_tile_0.flags_0.w) & 1U) != 0U)
    {
        _S96 = _S95 > 0U;
    }
    else
    {
        _S96 = false;
    }
    if(_S96)
    {
        k_3 = 0U;
        for(;;)
        {
            if(k_3 < _S95)
            {
            }
            else
            {
                break;
            }
            uint b_3 = k_3 * 8U;
            float mx_1 = round(u_ultra_0.Load(b_3));
            float my_1 = round(u_ultra_0.Load(b_3 + 1U));
            float ah_1 = u_ultra_0.Load(b_3 + 4U);
            float al_1 = u_ultra_0.Load(b_3 + 5U);
            float ac_1 = u_ultra_0.Load(b_3 + 6U);
            float ar_1 = u_ultra_0.Load(b_3 + 7U);
            if((abs(ah_1) + abs(al_1) + abs(ac_1) + abs(ar_1)) < 9.99999997475242708e-07f)
            {
                k_3 = k_3 + 1U;
                continue;
            }
            float nw_1 = nyq_w_0(length(float2(mx_1, my_1)), fullSz_1);
            if(nw_1 <= 9.9999997473787516e-06f)
            {
                k_3 = k_3 + 1U;
                continue;
            }
            float kap_1 = u_ultra_0.Load(b_3 + 3U);
            float cyc_i_1 = mx_1 * uh_i_0.x + my_1 * uh_i_0.y;
            float th_1 = 6.2831854820251465f * (mx_1 * _S92.x + my_1 * _S92.y + (cyc_i_1 - floor(cyc_i_1))) + u_ultra_0.Load(b_3 + 2U);
            float _S97 = abs(kap_1);
            if(_S97 > 0.079999998211860657f)
            {
                g_0 = tanh(kap_1 * cos(th_1)) / tanh(_S97);
            }
            else
            {
                g_0 = cos(th_1);
            }
            float gn_1 = g_0 * nw_1;
            float h_acc_5 = h_acc_2 + ah_1 * gn_1;
            lab_acc_0[int(0)] = lab_acc_0[int(0)] + al_1 * gn_1;
            float _S98 = ac_1 * gn_1;
            lab_acc_0[1L] = lab_acc_0[1L] + _S98 * c_cos_0;
            lab_acc_0[2L] = lab_acc_0[2L] + _S98 * c_sin_0;
            float rough_acc_5 = rough_acc_3 + ar_1 * gn_1;
            h_acc_2 = h_acc_5;
            rough_acc_3 = rough_acc_5;
            k_3 = k_3 + 1U;
        }
    }
    uint _S99 = min(uint(round(max(p_f32_0(2147U), 0.0f))), 72U);
    if(((u_tile_0.flags_0.w) & 2U) != 0U)
    {
        k_3 = _S99 / 4U;
    }
    else
    {
        k_3 = 0U;
    }
    uint s_3 = 0U;
    for(;;)
    {
        if(s_3 < 4U)
        {
        }
        else
        {
            break;
        }
        uint protoBaseCore_0 = 256U + s_3 * 6U * 12U;
        if((p_f32_0(protoBaseCore_0) + p_f32_0(protoBaseCore_0 + 12U) + p_f32_0(protoBaseCore_0 + 24U) + p_f32_0(protoBaseCore_0 + 36U) + p_f32_0(protoBaseCore_0 + 48U) + p_f32_0(protoBaseCore_0 + 60U)) < 9.9999997473787516e-05f)
        {
            _S96 = k_3 == 0U;
        }
        else
        {
            _S96 = false;
        }
        if(_S96)
        {
            s_3 = s_3 + 1U;
            continue;
        }
        int4 Ma_0 = p_lat_0(8U + s_3);
        float nw_a_0 = nyq_w_0(max(length(float2(float(Ma_0.x), float(Ma_0.z))), 1.0f) * 1.5f, fullSz_1);
        if(nw_a_0 <= 9.9999997473787516e-05f)
        {
            s_3 = s_3 + 1U;
            continue;
        }
        LatCoord_0 _S100 = eval_lat_coord_0(w_uv_0, Ma_0);
        uint _S101 = 6U + k_3;
        g_0 = cav_hint_1;
        oy_0 = -1L;
        h_acc_0 = h_acc_2;
        rough_acc_0 = rough_acc_3;
        for(;;)
        {
            if(oy_0 <= 1L)
            {
            }
            else
            {
                break;
            }
            float cav_hint_2 = g_0;
            ox_0 = -1L;
            float h_acc_6 = h_acc_0;
            float rough_acc_6 = rough_acc_0;
            for(;;)
            {
                if(ox_0 <= 1L)
                {
                }
                else
                {
                    break;
                }
                int2 cell_2 = _S100.cell_0 + int2(ox_0, oy_0);
                float4 ha_0 = hash4_adj_t2_0(cell_2, Ma_0, seed_7 + 701U + s_3 * 197U, unb_0);
                uint _S102 = min(uint(floor(ha_0.w * float(_S101))), _S101 - 1U);
                float dens_0;
                float angMu_0;
                float angSpr_0;
                float invL_0;
                float bend_0;
                float invW_0;
                float sharpK_0;
                float dH_step_0;
                float dH_sym_0;
                float dL_0;
                float dC_0;
                float dR_0;
                if(_S102 < 6U)
                {
                    uint pb_0 = protoBaseCore_0 + _S102 * 12U;
                    float _S103 = p_f32_0(pb_0 + 1U);
                    float _S104 = p_f32_0(pb_0 + 2U);
                    float _S105 = p_f32_0(pb_0 + 3U);
                    float _S106 = p_f32_0(pb_0 + 4U);
                    float _S107 = p_f32_0(pb_0 + 5U);
                    float _S108 = p_f32_0(pb_0 + 6U);
                    float _S109 = p_f32_0(pb_0 + 7U);
                    float _S110 = p_f32_0(pb_0 + 8U);
                    float _S111 = p_f32_0(pb_0 + 9U);
                    float _S112 = p_f32_0(pb_0 + 10U);
                    float _S113 = p_f32_0(pb_0 + 11U);
                    dens_0 = p_f32_0(pb_0);
                    angMu_0 = _S107;
                    angSpr_0 = _S108;
                    invL_0 = _S104;
                    bend_0 = _S105;
                    invW_0 = _S103;
                    sharpK_0 = _S106;
                    dH_step_0 = _S110;
                    dH_sym_0 = _S109;
                    dL_0 = _S111;
                    dC_0 = _S112;
                    dR_0 = _S113;
                }
                else
                {
                    uint pb_1 = 384U + (s_3 * k_3 + (_S102 - 6U)) * 12U;
                    float _S114 = u_ultra_0.Load(pb_1 + 1U);
                    float _S115 = u_ultra_0.Load(pb_1 + 2U);
                    float _S116 = u_ultra_0.Load(pb_1 + 3U);
                    float _S117 = u_ultra_0.Load(pb_1 + 4U);
                    float _S118 = u_ultra_0.Load(pb_1 + 5U);
                    float _S119 = u_ultra_0.Load(pb_1 + 6U);
                    float _S120 = u_ultra_0.Load(pb_1 + 7U);
                    float _S121 = u_ultra_0.Load(pb_1 + 8U);
                    float _S122 = u_ultra_0.Load(pb_1 + 9U);
                    float _S123 = u_ultra_0.Load(pb_1 + 10U);
                    float _S124 = u_ultra_0.Load(pb_1 + 11U);
                    dens_0 = u_ultra_0.Load(pb_1);
                    angMu_0 = _S118;
                    angSpr_0 = _S119;
                    invL_0 = _S115;
                    bend_0 = _S116;
                    invW_0 = _S114;
                    sharpK_0 = _S117;
                    dH_step_0 = _S121;
                    dH_sym_0 = _S120;
                    dL_0 = _S122;
                    dC_0 = _S123;
                    dR_0 = _S124;
                }
                if((ha_0.z) > (clamp(dens_0, 0.0f, 1.0f)))
                {
                    ox_0 = ox_0 + 1L;
                    continue;
                }
                float4 hb_0 = hash4_adj_t2_0(cell_2, Ma_0, seed_7 + 919U + s_3 * 223U, unb_0);
                float _S125 = float(ox_0) + 0.15000000596046448f + 0.69999998807907104f * ha_0.x - _S100.frac_0.x;
                float _S126 = float(oy_0) + 0.15000000596046448f + 0.69999998807907104f * ha_0.y - _S100.frac_0.y;
                float ang_1 = angMu_0 + (hb_0.x - 0.5f) * angSpr_0;
                float ca_0 = cos(ang_1);
                float sa_0 = sin(ang_1);
                float scaleJit_0 = 0.80000001192092896f + 0.40000000596046448f * hb_0.y;
                float v_2 = (ca_0 * _S126 - sa_0 * _S125) * (invL_0 / scaleJit_0);
                float _S127 = v_2 * v_2;
                float u_0 = (ca_0 * _S125 + sa_0 * _S126 - bend_0 * min(_S127, 4.0f)) * (invW_0 / scaleJit_0);
                float r2_0 = u_0 * u_0 + _S127;
                float e_0 = sharpK_0 * (r2_0 - 1.0f);
                bool _S128;
                if(r2_0 > 4.0f)
                {
                    _S128 = e_0 > 12.0f;
                }
                else
                {
                    _S128 = false;
                }
                if(_S128)
                {
                    ox_0 = ox_0 + 1L;
                    continue;
                }
                float m_3 = 1.0f / (1.0f + exp(min(e_0, 40.0f))) * nw_a_0;
                float _S129 = max(0.0f, 1.0f - r2_0 * 0.25f);
                float f4_0 = _S129 * _S129 * _S129 * _S129;
                float _S130 = dH_step_0 * tanh(min(sharpK_0 * abs(u_0), 16.0f));
                if(u_0 >= 0.0f)
                {
                    cell_rot90_0 = 1.0f;
                }
                else
                {
                    cell_rot90_0 = -1.0f;
                }
                float h_acc_7 = h_acc_6 + (m_3 * dH_sym_0 + _S130 * cell_rot90_0 * f4_0 * nw_a_0);
                lab_acc_0[int(0)] = lab_acc_0[int(0)] + m_3 * dL_0;
                float _S131 = m_3 * dC_0;
                lab_acc_0[1L] = lab_acc_0[1L] + _S131 * c_cos_0;
                lab_acc_0[2L] = lab_acc_0[2L] + _S131 * c_sin_0;
                float rough_acc_7 = rough_acc_6 + m_3 * dR_0;
                float cav_hint_3;
                if(dH_sym_0 < -0.0020000000949949026f)
                {
                    cav_hint_3 = max(cav_hint_2, m_3 * clamp(- dH_sym_0 * 12.0f, 0.0f, 0.55000001192092896f));
                }
                else
                {
                    cav_hint_3 = cav_hint_2;
                }
                cav_hint_2 = cav_hint_3;
                h_acc_6 = h_acc_7;
                rough_acc_6 = rough_acc_7;
                ox_0 = ox_0 + 1L;
            }
            int _S132 = oy_0 + 1L;
            g_0 = cav_hint_2;
            oy_0 = _S132;
            h_acc_0 = h_acc_6;
            rough_acc_0 = rough_acc_6;
        }
        cav_hint_1 = g_0;
        h_acc_2 = h_acc_0;
        rough_acc_3 = rough_acc_0;
        s_3 = s_3 + 1U;
    }
    float frac_w_0 = clamp(p_f32_0(544U), 0.0f, 1.0f);
    if(frac_w_0 > 9.9999997473787516e-05f)
    {
        if((p_f32_0(545U)) >= 0.0f)
        {
            g_0 = 1.0f;
        }
        else
        {
            g_0 = -1.0f;
        }
        float _S133 = max(round(p_f32_0(546U)), 1.0f);
        float _S134 = max(p_f32_0(547U), 1.0f);
        float _S135 = max(p_f32_0(548U), 1.0f);
        float _S136 = max(p_f32_0(549U), 1.5f * h_px_0);
        float _S137 = max(p_f32_0(550U), aa_0);
        float _S138 = max(p_f32_0(551U), h_px_0);
        float d1_dep_0 = p_f32_0(552U);
        float d2_dep_0 = p_f32_0(553U);
        float d3_dep_0 = p_f32_0(554U);
        float _S139 = max(p_f32_0(555U), 9.9999997473787516e-05f);
        float _S140 = max(p_f32_0(556U), 9.9999997473787516e-05f);
        float beta_sig_0 = clamp(p_f32_0(557U), 0.80000001192092896f, 1.0f);
        float tau_min_0 = clamp(p_f32_0(558U), 0.11999999731779099f, 0.5f);
        float fw_amp_0 = p_f32_0(560U);
        float2 uvi_1 = floor(uv_3);
        float2 uvf_1 = uv_3 - uvi_1;
        float warp1_0 = fw_amp_0 * (0.054999999701976776f * _S55 + 0.017999999225139618f * _S56);
        float2 dwarp1_0 = fw_amp_0 * (0.054999999701976776f * n0_0.yz + 0.017999999225139618f * n1_0.yz);
        float ang1_0 = p_f32_0(559U) * 0.01745329238474369f;
        float _S141 = round(_S133 * cos(ang1_0));
        float _S142 = round(_S133 * sin(ang1_0));
        float2 k1_1 = float2(_S141, _S142);
        float2 k1_2;
        if((abs(_S141) + abs(_S142)) < 1.0f)
        {
            k1_2 = float2(_S133, 0.0f);
        }
        else
        {
            k1_2 = k1_1;
        }
        float _S143 = max(length(k1_2), 1.0f);
        float k1_int_0 = dot(k1_2, uvi_1);
        float _S144 = floor(k1_int_0);
        float phi1_f_0 = dot(k1_2, uvf_1) + (k1_int_0 - _S144) + _S143 * warp1_0;
        float2 g1_raw_0 = k1_2 + _S143 * dwarp1_0;
        float _S145 = max(length(g1_raw_0), 0.25f);
        int g1_mod_0 = gcd_i32_0(int(k1_2.x), int(k1_2.y));
        float _S146 = floor(phi1_f_0);
        int b1_i_0 = pmod_i32_0(int(_S144) + int(_S146), max(g1_mod_0, 1L));
        float fr1_0 = phi1_f_0 - _S146;
        if(fr1_0 >= 0.5f)
        {
            h_acc_0 = 1.0f;
        }
        else
        {
            h_acc_0 = -1.0f;
        }
        float _S147 = fr1_0 - 0.5f;
        float u1_1 = abs(_S147) / _S145;
        float2 g1_hat_0 = safe_norm2_0(g1_raw_0 * h_acc_0, float2(1.0f, 0.0f));
        float2 t1_hat_0 = float2(- g1_hat_0.y, g1_hat_0.x);
        float4 hb1_0 = hash4_u32_0(uint(b1_i_0), 17U, seed_7 + 311U);
        float ang2_0 = hb1_0.x * 3.1415927410125732f;
        float _S148 = round(_S134 * cos(ang2_0));
        float _S149 = round(_S134 * sin(ang2_0));
        float2 k2_0 = float2(_S148, _S149);
        float2 k2_1;
        if((abs(_S148) + abs(_S149)) < 1.0f)
        {
            k2_1 = float2(0.0f, max(round(_S134), 1.0f));
        }
        else
        {
            k2_1 = k2_0;
        }
        float _S150 = max(length(k2_1), 1.0f);
        float3 m4g_0 = t2_noise_grad_0(w_uv_0, _S58, _S59, unb_0);
        float2 grad2_inf_0 = k2_1 / _S150 + 0.02500000037252903f * m4g_0.yz;
        float _S151 = - u1_1;
        float _S152 = beta_sig_0 * dot(grad2_inf_0, g1_hat_0);
        float2 grad2_0 = grad2_inf_0 - _S152 * exp(_S151 / _S139) * g1_hat_0;
        float _S153 = max(tau_min_0, 0.15000000596046448f);
        float sh2_0 = lerp(quintic_smooth_0((abs(dot(grad2_inf_0, t1_hat_0)) - 0.11999999731779099f) / _S153), 1.0f, 1.0f - exp(_S151 / _S139));
        float k2_int_0 = dot(k2_1, uvi_1);
        float _S154 = floor(k2_int_0);
        float p2_f_0 = dot(k2_1, uvf_1) + (k2_int_0 - _S154) + _S150 * (hb1_0.y + 0.02500000037252903f * m4g_0.x - _S152 * (_S139 * (1.0f - exp(_S151 / _S139))));
        int g2_mod_0 = gcd_i32_0(int(k2_1.x), int(k2_1.y));
        float _S155 = floor(p2_f_0);
        int _S156 = pmod_i32_0(int(_S154) + int(_S155), max(g2_mod_0, 1L));
        int b2_i_0 = _S156 ^ (b1_i_0 * 73856093L);
        float fr2_0 = p2_f_0 - _S155;
        if(fr2_0 >= 0.5f)
        {
            rough_acc_0 = 1.0f;
        }
        else
        {
            rough_acc_0 = -1.0f;
        }
        float _S157 = fr2_0 - 0.5f;
        float u2_1 = abs(_S157) / max(_S150 * length(grad2_0), 0.25f);
        float u12_0 = harmonic_wall_dist_0(u1_1, u2_1);
        float2 g12_hat_0 = safe_norm2_0(u2_1 * (u2_1 * u2_1 + 9.99999993922529029e-09f) * g1_hat_0 + u1_1 * (u1_1 * u1_1 + 9.99999993922529029e-09f) * safe_norm2_0(grad2_0 * rough_acc_0, t1_hat_0), g1_hat_0);
        float2 t12_hat_0 = float2(- g12_hat_0.y, g12_hat_0.x);
        float3 dend3_0 = t2_noise_grad_0(uv_3, p_lat_0(6U), seed_7 + 409U, unb_0);
        float4 hb2_1 = hash4_u32_0(uint(b2_i_0 & 65535L), uint((b2_i_0 >> 16L) & 65535L), seed_7 + 617U);
        float ang3_0 = hb2_1.x * 3.1415927410125732f;
        float _S158 = round(_S135 * cos(ang3_0));
        float _S159 = round(_S135 * sin(ang3_0));
        float2 k3_0 = float2(_S158, _S159);
        float2 k3_1;
        if((abs(_S158) + abs(_S159)) < 1.0f)
        {
            k3_1 = float2(max(round(_S135), 1.0f), 0.0f);
        }
        else
        {
            k3_1 = k3_0;
        }
        float _S160 = max(length(k3_1), 1.0f);
        float da3_0 = p_f32_0(570U);
        float2 grad3_inf_0 = k3_1 / _S160 + da3_0 * dend3_0.yz;
        float _S161 = - u12_0;
        float _S162 = beta_sig_0 * dot(grad3_inf_0, g12_hat_0);
        float k3_int_0 = dot(k3_1, uvi_1);
        float p3_f_0 = dot(k3_1, uvf_1) + (k3_int_0 - floor(k3_int_0)) + _S160 * (hb2_1.y + da3_0 * dend3_0.x - _S162 * (_S140 * (1.0f - exp(_S161 / _S140))));
        float brk_th_0 = clamp(p_f32_0(569U), 0.0f, 1.0f);
        float brk_0 = smoothstep(brk_th_0 - 0.30000001192092896f, brk_th_0 + 0.30000001192092896f, 0.55000001192092896f + 0.55000001192092896f * m3_0 + 0.44999998807907104f * m4_0);
        float clip1_0 = aa_step_0(u1_1 - 0.5f * _S136, aa_0);
        float _S163 = aa_step_0(u2_1 - 0.5f * _S137, aa_0);
        float c1_0 = (1.0f - clip1_0) * brk_0;
        float c2_0 = (1.0f - _S163) * clip1_0 * sh2_0 * brk_0;
        float c3_0 = (1.0f - aa_step_0(abs(p3_f_0 - floor(p3_f_0) - 0.5f) / max(_S160 * length(grad3_inf_0 - _S162 * exp(_S161 / _S140) * g12_hat_0), 0.25f) - 0.5f * _S138, aa_0)) * (clip1_0 * _S163) * lerp(quintic_smooth_0((abs(dot(grad3_inf_0, t12_hat_0)) - 0.11999999731779099f) / _S153), 1.0f, 1.0f - exp(_S161 / _S140)) * brk_0;
        float _S164 = max(p_f32_0(561U), 2.5f * h_px_0);
        float f_tot_0 = clamp(c1_0 + 0.85000002384185791f * c2_0 + 0.69999998807907104f * c3_0, 0.0f, 1.0f) * frac_w_0;
        float in_blend_0 = clamp(p_f32_0(568U), 0.0f, 1.0f) * f_tot_0;
        float h_acc_8 = h_acc_2 + frac_w_0 * (g_0 * (d1_dep_0 * c1_0 + d2_dep_0 * c2_0 + d3_dep_0 * c3_0 + 0.2199999988079071f * d1_dep_0 * ((1.0f - quintic_smooth_0(u1_1 / _S164)) * 0.34999999403953552f * brk_0 + (1.0f - quintic_smooth_0(u2_1 / _S164)) * 0.2199999988079071f * clip1_0 * brk_0)) + p_f32_0(562U) * (hb2_1.z - 0.5f) * clip1_0 + p_f32_0(563U) * ((hb2_1.w - 0.5f) * _S147 + (hb1_0.z - 0.5f) * _S157));
        lab_acc_0 = lerp(lab_acc_0, linear_to_oklab_0(float3(p_f32_0(564U), p_f32_0(565U), p_f32_0(566U))), (float3)in_blend_0);
        float _S165 = lerp(rough_acc_3, clamp(p_f32_0(567U), 0.039999999105930328f, 0.98000001907348633f), in_blend_0);
        if(g_0 < 0.0f)
        {
            float _S166 = max(wet_hint_1, f_tot_0 * 0.55000001192092896f);
            cav_hint_1 = max(cav_hint_1, f_tot_0 * clamp(p_f32_0(571U), 0.0f, 1.0f));
            wet_hint_1 = _S166;
        }
        g_0 = f_tot_0;
        h_acc_2 = h_acc_8;
        rough_acc_3 = _S165;
    }
    else
    {
        g_0 = 0.0f;
    }
    ScafOut_0 outS_0;
    outS_0.height_0 = h_acc_2;
    outS_0.alb_lin_0 = oklab_to_linear_0(float3(clamp(lab_acc_0.x, 0.0099999997764825821f, 0.99000000953674316f), clamp(lab_acc_0.y, -0.37999999523162842f, 0.37999999523162842f), clamp(lab_acc_0.z, -0.37999999523162842f, 0.37999999523162842f)));
    outS_0.rough_0 = clamp(rough_acc_3, 0.045000001788139343f, 0.98000001907348633f);
    outS_0.cav_hint_0 = clamp(cav_hint_1, 0.0f, 1.0f);
    outS_0.wet_hint_0 = clamp(wet_hint_1, 0.0f, 1.0f);
    outS_0.groove_mask_0 = clamp(groove_mask_1, 0.0f, 1.0f);
    outS_0.frac_mask_0 = clamp(g_0, 0.0f, 1.0f);
    return outS_0;
}

[numthreads(64, 1, 1)]
void cs_diag_grad_wrap(uint3 gid_0 : SV_DispatchThreadID)
{
    if((gid_0.x) >= 1024U)
    {
        return;
    }
    float u_1 = (float((gid_0.x % 32U * 127U + 19U) & 4095U) + 0.5f) / 4096.0f;
    float v_3 = (float((gid_0.x / 32U * 127U + 37U) & 4095U) + 0.5f) / 4096.0f;
    float2 uv_4 = float2(u_1, v_3);
    float fullSz_2 = float(max(u_tile_0.origin_0.w, 1024L));
    uint seed_8 = uint(max(p_f32_0(2U), 1.0f));
    ScafOut_0 s0_0 = eval_universal_stage1_0(uv_4, fullSz_2, 0U, 0U);
    float _S167 = u_1 + 1.0f;
    float2 _S168 = float2(_S167, v_3);
    ScafOut_0 sU_0 = eval_universal_stage1_0(_S168, fullSz_2, 0U, 0U);
    float _S169 = v_3 + 1.0f;
    float2 _S170 = float2(u_1, _S169);
    ScafOut_0 sV_0 = eval_universal_stage1_0(_S170, fullSz_2, 0U, 0U);
    ScafOut_0 sUV_0 = eval_universal_stage1_0(float2(_S167, _S169), fullSz_2, 0U, 0U);
    float _S171 = max(abs(sU_0.height_0 - s0_0.height_0), max(length(sU_0.alb_lin_0 - s0_0.alb_lin_0), abs(sU_0.rough_0 - s0_0.rough_0)));
    float _S172 = max(abs(sV_0.height_0 - s0_0.height_0), max(length(sV_0.alb_lin_0 - s0_0.alb_lin_0), abs(sV_0.rough_0 - s0_0.rough_0)));
    float _S173 = max(abs(sUV_0.height_0 - s0_0.height_0), max(length(sUV_0.alb_lin_0 - s0_0.alb_lin_0), abs(sUV_0.rough_0 - s0_0.rough_0)));
    uint latIdx_0 = gid_0.x % 12U;
    int4 M_6 = p_lat_0(latIdx_0);
    uint _S174 = seed_8 + 11U + latIdx_0 * 17U;
    float3 a0_0 = t2_noise_grad_0(uv_4, M_6, _S174, 0U);
    float3 aU_0 = t2_noise_grad_0(_S168, M_6, _S174, 0U);
    float3 aV_0 = t2_noise_grad_0(_S170, M_6, _S174, 0U);
    float3 _S175 = t2_noise_grad_0(float2(9.9999997473787516e-06f, v_3), M_6, _S174, 0U);
    float edgeLo_0 = _S175.x;
    float3 _S176 = t2_noise_grad_0(float2(0.99998998641967773f, v_3), M_6, _S174, 0U);
    float edgeErr_0 = abs(_S176.x - edgeLo_0);
    float3 _S177 = t2_noise_grad_0(float2(u_1 + 1.9999999494757503e-05f, v_3), M_6, _S174, 0U);
    float hpx_0 = _S177.x;
    float3 _S178 = t2_noise_grad_0(float2(u_1 - 1.9999999494757503e-05f, v_3), M_6, _S174, 0U);
    float hmx_0 = _S178.x;
    float3 _S179 = t2_noise_grad_0(float2(u_1, v_3 + 1.9999999494757503e-05f), M_6, _S174, 0U);
    float hpy_0 = _S179.x;
    float3 _S180 = t2_noise_grad_0(float2(u_1, v_3 - 1.9999999494757503e-05f), M_6, _S174, 0U);
    float2 gfd_0 = float2((hpx_0 - hmx_0) / 3.9999998989515007e-05f, (hpy_0 - _S180.x) / 3.9999998989515007e-05f);
    float2 _S181 = a0_0.yz;
    float relGradErr_0 = length(_S181 - gfd_0) / max(0.0099999997764825821f, max(length(_S181), length(gfd_0)));
    float _S182 = a0_0.x;
    outH_0[gid_0.x * 8U] = max(_S171, abs(aU_0.x - _S182));
    outH_0[gid_0.x * 8U + 1U] = max(_S172, abs(aV_0.x - _S182));
    outH_0[gid_0.x * 8U + 2U] = _S173;
    outH_0[gid_0.x * 8U + 3U] = edgeErr_0;
    outH_0[gid_0.x * 8U + 4U] = relGradErr_0;
    outH_0[gid_0.x * 8U + 5U] = a0_0.y;
    outH_0[gid_0.x * 8U + 6U] = a0_0.z;
    outH_0[gid_0.x * 8U + 7U] = s0_0.height_0;
    return;
}

