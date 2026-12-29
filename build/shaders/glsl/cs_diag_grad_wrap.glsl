#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;
struct TileCfg_0
{
    ivec4 origin_0;
    uvec4 flags_0;
};

layout(binding = 1)
layout(std140) uniform block_TileCfg_0
{
    ivec4 origin_0;
    uvec4 flags_0;
}u_tile_0;
struct PresetCore_0
{
    vec4  data_0[544];
};

layout(binding = 0)
layout(std140) uniform block_PresetCore_0
{
    vec4  data_0[544];
}u_preset_0;
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} u_ultra_0;
layout(std430, binding = 3) buffer StructuredBuffer_float_t_1 {
    float _data[];
} outH_0;
float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

ivec4 p_lat_0(uint k_0)
{
    return ivec4(int(round(u_preset_0.data_0[4U + k_0].x)), int(round(u_preset_0.data_0[4U + k_0].y)), int(round(u_preset_0.data_0[4U + k_0].z)), int(round(u_preset_0.data_0[4U + k_0].w)));
}

struct LatCoord_0
{
    ivec2 cell_0;
    vec2 frac_0;
};

LatCoord_0 eval_lat_coord_0(vec2 uv_0, ivec4 M_0)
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
    outC_0.cell_0 = ivec2(_S7 * _S1 + _S8 * _S2 + int(fx0_0), _S7 * _S3 + _S8 * _S4 + int(fy0_0));
    outC_0.frac_0 = vec2(rfx_0 - fx0_0, rfy_0 - fy0_0);
    return outC_0;
}

uint pcg_u32_0(uint v_in_0)
{
    uint h_0 = (v_in_0 ^ (v_in_0 >> 16U)) * 2146121005U;
    uint h_1 = (h_0 ^ (h_0 >> 15U)) * 2221713035U;
    return h_1 ^ (h_1 >> 16U);
}

vec2 hash2_u32_0(uint x_0, uint y_0, uint seed_0)
{
    uint h0_0 = pcg_u32_0(((x_0 * 2654435761U) ^ (y_0 * 2246822519U)) ^ (seed_0 * 3266489917U));
    return vec2(float(h0_0), float(pcg_u32_0(h0_0 * 668265261U + 374761393U))) * 2.32830643653869629e-10;
}

int pmod_i32_0(int v_0, int p_0)
{
    int r_0 = v_0 % p_0;
    int _S9;
    if(r_0 < 0)
    {
        _S9 = r_0 + p_0;
    }
    else
    {
        _S9 = r_0;
    }
    return _S9;
}

vec2 hash_adj_t2_0(ivec2 k_1, ivec4 M_1, uint seed_1, uint unbounded_0)
{
    if(unbounded_0 != 0U)
    {
        return hash2_u32_0(uint(k_1.x + 1048576), uint(k_1.y + 1048576), seed_1);
    }
    int _S10 = M_1.x;
    int _S11 = M_1.w;
    int _S12 = M_1.y;
    int _S13 = M_1.z;
    int _S14 = max(abs(_S10 * _S11 - _S12 * _S13), 1);
    int _S15 = k_1.x;
    int _S16 = k_1.y;
    int _S17 = pmod_i32_0(_S11 * _S15 - _S12 * _S16, _S14);
    uint qx_0 = uint(_S17);
    int _S18 = pmod_i32_0(- _S13 * _S15 + _S10 * _S16, _S14);
    return hash2_u32_0(qx_0, uint(_S18), seed_1);
}

vec3 t2_noise_grad_0(vec2 uv_1, ivec4 M_2, uint seed_2, uint unbounded_1)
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
    float ux_0 = fx_0 * fx_0 * fx_0 * (fx_0 * (fx_0 * 6.0 - 15.0) + 10.0);
    float uy_0 = fy_0 * fy_0 * fy_0 * (fy_0 * (fy_0 * 6.0 - 15.0) + 10.0);
    float _S23 = fx_0 - 1.0;
    float dux_0 = 30.0 * fx_0 * fx_0 * _S23 * _S23;
    float _S24 = fy_0 - 1.0;
    float duy_0 = 30.0 * fy_0 * fy_0 * _S24 * _S24;
    vec2 _S25 = hash_adj_t2_0(ivec2(ix_0, iy_0), M_2, seed_2, unbounded_1);
    float a_0 = _S25.x;
    int _S26 = ix_0 + 1;
    vec2 _S27 = hash_adj_t2_0(ivec2(_S26, iy_0), M_2, seed_2, unbounded_1);
    float b_0 = _S27.x;
    int _S28 = iy_0 + 1;
    vec2 _S29 = hash_adj_t2_0(ivec2(ix_0, _S28), M_2, seed_2, unbounded_1);
    float c_0 = _S29.x;
    vec2 _S30 = hash_adj_t2_0(ivec2(_S26, _S28), M_2, seed_2, unbounded_1);
    float k1_0 = a_0 - b_0 - c_0 + _S30.x;
    float _S31 = b_0 - a_0;
    float _S32 = c_0 - a_0;
    float _S33 = k1_0 * ux_0;
    float drx_0 = (_S31 + k1_0 * uy_0) * dux_0 * 2.0;
    float dry_0 = (_S32 + _S33) * duy_0 * 2.0;
    return vec3((a_0 + _S31 * ux_0 + _S32 * uy_0 + _S33 * uy_0) * 2.0 - 1.0, drx_0 * _S19 + dry_0 * _S21, drx_0 * _S20 + dry_0 * _S22);
}

float grad_dot_t2_0(ivec2 cell_1, vec2 d_0, ivec4 M_3, uint seed_3, uint unbounded_2)
{
    vec2 _S34 = hash_adj_t2_0(cell_1, M_3, seed_3, unbounded_2);
    float ang_0 = _S34.x * 6.2831854820251465;
    return cos(ang_0) * d_0.x + sin(ang_0) * d_0.y;
}

float t2_pnoise_0(vec2 uv_2, ivec4 M_4, uint seed_4, uint unbounded_3)
{
    LatCoord_0 lc_1 = eval_lat_coord_0(uv_2, M_4);
    float fx_1 = lc_1.frac_0.x;
    float fy_1 = lc_1.frac_0.y;
    float ux_1 = fx_1 * fx_1 * fx_1 * (fx_1 * (fx_1 * 6.0 - 15.0) + 10.0);
    float uy_1 = fy_1 * fy_1 * fy_1 * (fy_1 * (fy_1 * 6.0 - 15.0) + 10.0);
    float g0_0 = grad_dot_t2_0(lc_1.cell_0, lc_1.frac_0, M_4, seed_4, unbounded_3);
    float g1_0 = grad_dot_t2_0(lc_1.cell_0 + ivec2(1, 0), lc_1.frac_0 - vec2(1.0, 0.0), M_4, seed_4, unbounded_3);
    float g2_0 = grad_dot_t2_0(lc_1.cell_0 + ivec2(0, 1), lc_1.frac_0 - vec2(0.0, 1.0), M_4, seed_4, unbounded_3);
    float g3_0 = grad_dot_t2_0(lc_1.cell_0 + ivec2(1, 1), lc_1.frac_0 - vec2(1.0, 1.0), M_4, seed_4, unbounded_3);
    return mix(mix(g0_0, g1_0, ux_1), mix(g2_0, g3_0, ux_1), uy_1) * 1.4142135381698608;
}

vec4 hash4_u32_0(uint x_1, uint y_1, uint seed_5)
{
    uint h0_1 = pcg_u32_0(((x_1 * 2654435761U) ^ (y_1 * 2246822519U)) ^ (seed_5 * 3266489917U));
    uint h1_0 = pcg_u32_0(h0_1 * 668265261U + 374761393U);
    uint h2_0 = pcg_u32_0(h1_0 * 2654435761U + 2246822507U);
    return vec4(float(h0_1), float(h1_0), float(h2_0), float(pcg_u32_0(h2_0 * 3266489917U + 668265261U))) * 2.32830643653869629e-10;
}

vec4 hash4_adj_t2_0(ivec2 k_2, ivec4 M_5, uint seed_6, uint unbounded_4)
{
    if(unbounded_4 != 0U)
    {
        return hash4_u32_0(uint(k_2.x + 1048576), uint(k_2.y + 1048576), seed_6);
    }
    int _S35 = M_5.x;
    int _S36 = M_5.w;
    int _S37 = M_5.y;
    int _S38 = M_5.z;
    int _S39 = max(abs(_S35 * _S36 - _S37 * _S38), 1);
    int _S40 = k_2.x;
    int _S41 = k_2.y;
    int _S42 = pmod_i32_0(_S36 * _S40 - _S37 * _S41, _S39);
    uint qx_1 = uint(_S42);
    int _S43 = pmod_i32_0(- _S38 * _S40 + _S35 * _S41, _S39);
    return hash4_u32_0(qx_1, uint(_S43), seed_6);
}

float quintic_smooth_0(float t_in_0)
{
    float t_0 = clamp(t_in_0, 0.0, 1.0);
    return t_0 * t_0 * t_0 * (t_0 * (t_0 * 6.0 - 15.0) + 10.0);
}

float aa_step_0(float d_1, float delta_aa_0)
{
    return quintic_smooth_0(0.5 + d_1 / max(delta_aa_0, 1.00000001168609742e-07));
}

float cbrt_safe_0(float x_2)
{
    float _S44;
    if(x_2 > 0.0)
    {
        _S44 = pow(x_2, 0.3333333432674408);
    }
    else
    {
        _S44 = 0.0;
    }
    return _S44;
}

vec3 linear_to_oklab_0(vec3 rgb_in_0)
{
    vec3 rgb_0 = clamp(rgb_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    float _S45 = rgb_0.x;
    float _S46 = rgb_0.y;
    float _S47 = rgb_0.z;
    float l_0 = cbrt_safe_0(0.41222146153450012 * _S45 + 0.53633254766464233 * _S46 + 0.051445994526147842 * _S47);
    float m_0 = cbrt_safe_0(0.21190349757671356 * _S45 + 0.68069952726364136 * _S46 + 0.10739696025848389 * _S47);
    float s_0 = cbrt_safe_0(0.088302463293075562 * _S45 + 0.28171885013580322 * _S46 + 0.6299787163734436 * _S47);
    return vec3(0.21045425534248352 * l_0 + 0.79361778497695923 * m_0 - 0.0040720468387007713 * s_0, 1.9779984951019287 * l_0 - 2.4285922050476074 * m_0 + 0.45059370994567871 * s_0, 0.025904037058353424 * l_0 + 0.7827717661857605 * m_0 - 0.80867576599121094 * s_0);
}

float nyq_w_0(float freq_0, float fullSz_0)
{
    float _S48 = max(fullSz_0, 1.0);
    return 1.0 - smoothstep(0.23999999463558197 * _S48, 0.46000000834465027 * _S48, freq_0);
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
        if(b_1 == 0)
        {
            break;
        }
        int t_1 = a_1 % b_1;
        uint _S50 = it_0 + 1U;
        a_1 = b_1;
        b_1 = t_1;
        it_0 = _S50;
    }
    return max(a_1, 1);
}

vec2 safe_norm2_0(vec2 v_1, vec2 fallback_unit_0)
{
    float l2_0 = dot(v_1, v_1);
    vec2 _S51;
    if(l2_0 > 1.00000001335143196e-10)
    {
        _S51 = v_1 * (inversesqrt((max(l2_0, 1.00000001335143196e-10))));
    }
    else
    {
        _S51 = fallback_unit_0;
    }
    return _S51;
}

float harmonic_wall_dist_0(float u1_0, float u2_0)
{
    return u1_0 * u2_0 * (inversesqrt((u1_0 * u1_0 + u2_0 * u2_0 + 9.99999993922529029e-09)));
}

vec3 oklab_to_linear_0(vec3 lab_0)
{
    float _S52 = lab_0.x;
    float _S53 = lab_0.y;
    float _S54 = lab_0.z;
    float l_1 = _S52 + 0.39633777737617493 * _S53 + 0.21580375730991364 * _S54;
    float m_1 = _S52 - 0.10556134581565857 * _S53 - 0.063854172825813293 * _S54;
    float s_1 = _S52 - 0.089484177529811859 * _S53 - 1.2914855480194092 * _S54;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(vec3(4.0767416954040527 * l_2 - 3.3077116012573242 * m_2 + 0.23096993565559387 * s_2, -1.2684379816055298 * l_2 + 2.6097574234008789 * m_2 - 0.34131938219070435 * s_2, -0.0041960864327847958 * l_2 - 0.70341861248016357 * m_2 + 1.7076146602630615 * s_2), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
}

struct ScafOut_0
{
    float height_0;
    vec3 alb_lin_0;
    float rough_0;
    float cav_hint_0;
    float wet_hint_0;
    float groove_mask_0;
    float frac_mask_0;
};

ScafOut_0 eval_universal_stage1_0(vec2 uv_3, float fullSz_1, uint seedOff_0, uint unb_0)
{
    float h_acc_0;
    float rough_acc_0;
    uint seed_7 = uint(max(p_f32_0(2U), 1.0)) + seedOff_0;
    float h_px_0 = 1.0 / fullSz_1;
    float aa_0 = 1.2000000476837158 * h_px_0;
    vec3 n0_0 = t2_noise_grad_0(uv_3, p_lat_0(0U), seed_7 + 11U, unb_0);
    vec3 n1_0 = t2_noise_grad_0(uv_3, p_lat_0(1U), seed_7 + 29U, unb_0);
    vec3 n2_0 = t2_noise_grad_0(uv_3, p_lat_0(2U), seed_7 + 53U, unb_0);
    float _S55 = n0_0.x;
    float _S56 = n1_0.x;
    float _S57 = 0.11999999731779099 * n2_0.x;
    vec2 warp_off_0 = p_f32_0(10U) * 0.014999999664723873 * vec2(0.60000002384185791 * _S55 + 0.2800000011920929 * _S56 + _S57, 0.60000002384185791 * _S56 - 0.2800000011920929 * _S55 + _S57);
    vec2 w_uv_0 = uv_3 + warp_off_0;
    vec3 lab_acc_0 = vec3(p_f32_0(576U), p_f32_0(577U), p_f32_0(578U));
    float rough_acc_1 = clamp(p_f32_0(579U), 0.05000000074505806, 0.98000001907348633);
    float c_cos_0 = p_f32_0(656U);
    float c_sin_0 = p_f32_0(657U);
    float m3_0 = t2_pnoise_0(w_uv_0, p_lat_0(3U), seed_7 + 101U, unb_0);
    ivec4 _S58 = p_lat_0(4U);
    uint _S59 = seed_7 + 137U;
    float m4_0 = t2_pnoise_0(w_uv_0, _S58, _S59, unb_0);
    float m5_0 = t2_pnoise_0(w_uv_0, p_lat_0(5U), seed_7 + 173U, unb_0);
    float z_mac_0 = 0.5 * m3_0 + 0.31999999284744263 * m4_0 + 0.18000000715255737 * m5_0;
    float rid1_0 = 1.0 - abs(m4_0);
    float h_acc_1 = p_f32_0(572U) * z_mac_0 + p_f32_0(573U) * (0.60000002384185791 * (rid1_0 * rid1_0 - 0.44999998807907104) + 0.40000000596046448 * (1.0 - abs(m5_0) - 0.5)) + p_f32_0(574U) * tanh(2.2000000476837158 * z_mac_0);
    float strata_amp_0 = p_f32_0(575U);
    float h_acc_2;
    if((abs(strata_amp_0)) > 9.9999997473787516e-06)
    {
        float _S60 = max(round(p_f32_0(583U)), 1.0);
        float sdip_0 = round(p_f32_0(585U));
        vec2 uvi_0 = floor(uv_3);
        vec2 uvf_0 = uv_3 - uvi_0;
        float bint_0 = _S60 * uvi_0.y + sdip_0 * uvi_0.x;
        h_acc_2 = h_acc_1 + strata_amp_0 * tanh(max(p_f32_0(584U), 0.5) * sin(6.2831854820251465 * (_S60 * (uvf_0.y + warp_off_0.y) + sdip_0 * (uvf_0.x + warp_off_0.x) + (bint_0 - floor(bint_0)) + 0.30000001192092896 * m3_0)));
    }
    else
    {
        h_acc_2 = h_acc_1;
    }
    lab_acc_0[0] = lab_acc_0[0] + p_f32_0(580U) * z_mac_0;
    float _S61 = p_f32_0(581U) * z_mac_0;
    lab_acc_0[1] = lab_acc_0[1] + _S61 * c_cos_0;
    lab_acc_0[2] = lab_acc_0[2] + _S61 * c_sin_0;
    float rough_acc_2 = rough_acc_1 + p_f32_0(582U) * z_mac_0;
    const vec2 _S62 = vec2(0.0, 0.0);
    float cell_w_0 = clamp(p_f32_0(64U), 0.0, 1.0);
    float cell_rot90_0;
    float cav_hint_1;
    float wet_hint_1;
    float groove_mask_1;
    float rough_acc_3;
    float g_0;
    vec2 cell_uv_jump_0;
    vec2 u_h_0;
    int oy_0;
    int ox_0;
    if(cell_w_0 > 9.9999997473787516e-05)
    {
        int _S63 = int(round(p_f32_0(65U)));
        int _S64 = int(round(p_f32_0(66U)));
        int _S65 = int(round(p_f32_0(67U)));
        int _S66 = int(round(p_f32_0(68U)));
        ivec4 Mb_0 = ivec4(_S63, _S64, _S65, _S66);
        ivec4 Mb_1;
        if((_S63 * _S66 - _S64 * _S65) == 0)
        {
            Mb_1 = ivec4(6, 0, 0, 6);
        }
        else
        {
            Mb_1 = Mb_0;
        }
        LatCoord_0 lcb_0 = eval_lat_coord_0(uv_3 + p_f32_0(86U) * 0.014999999664723873 * vec2(_S55 + 0.44999998807907104 * _S56, _S56 - 0.44999998807907104 * _S55), Mb_1);
        float stag_frac_0 = round(p_f32_0(69U)) / max(round(p_f32_0(70U)), 1.0);
        if((p_f32_0(71U)) > 0.5)
        {
            cell_rot90_0 = 1.0;
        }
        else
        {
            cell_rot90_0 = 0.0;
        }
        float jit_0 = clamp(p_f32_0(72U), 0.0, 0.92000001668930054);
        float _S67 = clamp(p_f32_0(73U), 2.0, 12.0);
        float _S68 = clamp(p_f32_0(74U), 0.0, 0.5);
        float _S69 = clamp(p_f32_0(87U), 0.0, 0.44999998807907104);
        float aspect_0 = clamp(p_f32_0(105U), 0.25, 4.0);
        int _S70 = lcb_0.cell_0.y;
        float row_shift_0 = fract(float(_S70) * stag_frac_0);
        float sx_f_0 = lcb_0.frac_0.x + row_shift_0;
        float _S71 = floor(sx_f_0);
        int _S72 = lcb_0.cell_0.x + int(_S71);
        ivec2 c0_0 = ivec2(_S72, _S70);
        vec2 _S73 = vec2(sx_f_0 - _S71, lcb_0.frac_0.y);
        const vec4 _S74 = vec4(0.5, 0.5, 0.5, 0.5);
        cav_hint_1 = 1.0e+06;
        wet_hint_1 = 1.0e+06;
        cell_uv_jump_0 = _S62;
        vec4 best_h_0 = _S74;
        ivec2 best_cell_0 = c0_0;
        oy_0 = -1;
        for(;;)
        {
            if(oy_0 <= 1)
            {
            }
            else
            {
                break;
            }
            int row_y_0 = _S70 + oy_0;
            float _S75 = fract(float(row_y_0) * stag_frac_0);
            groove_mask_1 = cav_hint_1;
            rough_acc_3 = wet_hint_1;
            u_h_0 = cell_uv_jump_0;
            vec4 best_h_1 = best_h_0;
            ivec2 best_cell_1 = best_cell_0;
            ox_0 = -1;
            for(;;)
            {
                if(ox_0 <= 1)
                {
                }
                else
                {
                    break;
                }
                ivec2 cand_stag_0 = ivec2(_S72 + ox_0, row_y_0);
                vec4 hc_0 = hash4_adj_t2_0(cand_stag_0, Mb_1, seed_7 + 211U, unb_0);
                vec2 delta_0 = _S73 - vec2(float(ox_0) + 0.5 + jit_0 * (hc_0.x - 0.5) - (_S75 - row_shift_0), float(oy_0) + 0.5 + jit_0 * (hc_0.y - 0.5));
                float ax_0 = abs(delta_0.x) + 9.99999997475242708e-07;
                float ay_0 = abs(delta_0.y) + 9.99999997475242708e-07;
                float _S76 = max(ax_0, ay_0);
                float dist_0 = _S76 * pow(1.0 + pow(min(ax_0, ay_0) / _S76, _S67), 1.0 / _S67) + _S68 * (ax_0 * ay_0) / max(_S76, 9.9999997473787516e-05) - _S69 * (hc_0.z - 0.5) * 0.34999999403953552;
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
                ox_0 = ox_0 + 1;
            }
            int _S78 = oy_0 + 1;
            cav_hint_1 = groove_mask_1;
            wet_hint_1 = rough_acc_3;
            cell_uv_jump_0 = u_h_0;
            best_h_0 = best_h_1;
            best_cell_0 = best_cell_1;
            oy_0 = _S78;
        }
        float _S79 = max(0.5 * (wet_hint_1 - cav_hint_1), 0.0);
        float _S80 = max(0.5 - abs(cell_uv_jump_0.x), 0.0);
        float _S81 = max(0.5 - abs(cell_uv_jump_0.y), 0.0);
        bool _S82 = aspect_0 <= 1.0;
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
        float _S83 = max(max(length(vec2(float(Mb_1.x), float(Mb_1.z))), length(vec2(float(Mb_1.y), float(Mb_1.w)))), 1.0);
        float _S84 = mix(_S79, min(_S79, min(groove_mask_1, rough_acc_3)), 1.0 - smoothstep(0.079999998211860657, 0.31999999284744263, jit_0)) - max(p_f32_0(75U) * (1.0 + p_f32_0(110U) * (0.60000002384185791 * m4_0 + 0.40000000596046448 * m5_0)), 1.5 * h_px_0 * _S83);
        float gm_0 = 1.0 - aa_step_0(_S84, max(aa_0 * _S83, 0.0020000000949949026));
        float bev_t_0 = clamp(_S84 / max(p_f32_0(76U), 9.9999997473787516e-05), 0.0, 1.0);
        float _S85 = max(p_f32_0(79U), 0.34999999403953552);
        float bev_s_0 = quintic_smooth_0(bev_t_0);
        if(bev_s_0 > 0.0)
        {
            cav_hint_1 = pow(bev_s_0, _S85);
        }
        else
        {
            cav_hint_1 = 0.0;
        }
        float _S86 = 1.0 - gm_0;
        float h_cell_0 = p_f32_0(104U) - p_f32_0(77U) * gm_0 + p_f32_0(78U) * (cav_hint_1 + p_f32_0(109U) * sin(bev_t_0 * 3.1415927410125732) * 0.15000000596046448 - 0.5) * _S86 + p_f32_0(80U) * (best_h_0.z - 0.5) * _S86 + p_f32_0(81U) * dot(cell_uv_jump_0, best_h_0.xy - 0.5) * _S86;
        vec4 hb2_0 = hash4_adj_t2_0(best_cell_0, Mb_1, seed_7 + 577U, unb_0);
        float p1_0 = clamp(p_f32_0(111U), 0.05000000074505806, 0.94999998807907104);
        float p2_0 = clamp(p_f32_0(112U), p1_0 + 0.019999999552965164, 0.99000000953674316);
        float _S87 = best_h_0.w;
        float w1_0 = smoothstep(p1_0 - 0.079999998211860657, p1_0 + 0.079999998211860657, _S87);
        float w2_0 = smoothstep(p2_0 - 0.079999998211860657, p2_0 + 0.079999998211860657, _S87);
        float mixed_rgh_0 = mix(clamp(mix(mix(p_f32_0(95U), p_f32_0(99U), w1_0), p_f32_0(103U), w2_0) + p_f32_0(84U) * (hb2_0.y - 0.5) * 2.0, 0.039999999105930328, 0.98000001907348633), clamp(p_f32_0(91U), 0.039999999105930328, 0.98000001907348633), gm_0);
        float h_acc_3 = h_acc_2 + cell_w_0 * h_cell_0;
        lab_acc_0 = mix(lab_acc_0, linear_to_oklab_0(mix(clamp(mix(mix(vec3(p_f32_0(92U), p_f32_0(93U), p_f32_0(94U)), vec3(p_f32_0(96U), p_f32_0(97U), p_f32_0(98U)), vec3(w1_0)), vec3(p_f32_0(100U), p_f32_0(101U), p_f32_0(102U)), vec3(w2_0)) * (1.0 + p_f32_0(83U) * (hb2_0.x - 0.5) * 2.0), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)), vec3(p_f32_0(88U), p_f32_0(89U), p_f32_0(90U)), vec3(gm_0))), vec3(cell_w_0));
        float _S88 = mix(rough_acc_2, mixed_rgh_0, cell_w_0);
        float groove_mask_2 = gm_0 * cell_w_0;
        float _S89 = max(0.0, groove_mask_2 * clamp(p_f32_0(106U), 0.0, 1.0));
        float _S90 = max(0.0, groove_mask_2 * clamp(p_f32_0(107U), 0.0, 1.0));
        float _S91 = cell_rot90_0 * float((best_cell_0.x + best_cell_0.y) & 1);
        cell_uv_jump_0 = (hb2_0.zw - 0.5) * p_f32_0(82U) * _S86;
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
        cell_rot90_0 = 0.0;
        cav_hint_1 = 0.0;
        wet_hint_1 = 0.0;
        groove_mask_1 = 0.0;
        rough_acc_3 = rough_acc_2;
    }
    vec2 u_h_1 = w_uv_0 + cell_uv_jump_0;
    if(cell_rot90_0 > 0.5)
    {
        u_h_0 = vec2(- u_h_1.y, u_h_1.x);
    }
    else
    {
        u_h_0 = u_h_1;
    }
    vec2 uh_i_0 = floor(u_h_0);
    vec2 _S92 = u_h_0 - uh_i_0;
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
        if((abs(ah_0) + abs(al_0) + abs(ac_0) + abs(ar_0)) < 9.99999997475242708e-07)
        {
            k_3 = k_3 + 1U;
            continue;
        }
        float nw_0 = nyq_w_0(length(vec2(mx_0, my_0)), fullSz_1);
        if(nw_0 <= 9.9999997473787516e-06)
        {
            k_3 = k_3 + 1U;
            continue;
        }
        float kap_0 = p_f32_0(b_2 + 3U);
        float cyc_i_0 = mx_0 * uh_i_0.x + my_0 * uh_i_0.y;
        float th_0 = 6.2831854820251465 * (mx_0 * _S92.x + my_0 * _S92.y + (cyc_i_0 - floor(cyc_i_0))) + p_f32_0(b_2 + 2U);
        float _S93 = abs(kap_0);
        if(_S93 > 0.079999998211860657)
        {
            g_0 = tanh(kap_0 * cos(th_0)) / tanh(_S93);
        }
        else
        {
            g_0 = cos(th_0);
        }
        float gn_0 = g_0 * nw_0;
        float h_acc_4 = h_acc_2 + ah_0 * gn_0;
        lab_acc_0[0] = lab_acc_0[0] + al_0 * gn_0;
        float _S94 = ac_0 * gn_0;
        lab_acc_0[1] = lab_acc_0[1] + _S94 * c_cos_0;
        lab_acc_0[2] = lab_acc_0[2] + _S94 * c_sin_0;
        float rough_acc_4 = rough_acc_3 + ar_0 * gn_0;
        h_acc_2 = h_acc_4;
        rough_acc_3 = rough_acc_4;
        k_3 = k_3 + 1U;
    }
    uint _S95 = min(uint(round(max(p_f32_0(2146U), 0.0))), 48U);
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
            float mx_1 = round(u_ultra_0._data[uint(b_3)]);
            float my_1 = round(u_ultra_0._data[uint(b_3 + 1U)]);
            float ah_1 = u_ultra_0._data[uint(b_3 + 4U)];
            float al_1 = u_ultra_0._data[uint(b_3 + 5U)];
            float ac_1 = u_ultra_0._data[uint(b_3 + 6U)];
            float ar_1 = u_ultra_0._data[uint(b_3 + 7U)];
            if((abs(ah_1) + abs(al_1) + abs(ac_1) + abs(ar_1)) < 9.99999997475242708e-07)
            {
                k_3 = k_3 + 1U;
                continue;
            }
            float nw_1 = nyq_w_0(length(vec2(mx_1, my_1)), fullSz_1);
            if(nw_1 <= 9.9999997473787516e-06)
            {
                k_3 = k_3 + 1U;
                continue;
            }
            float kap_1 = u_ultra_0._data[uint(b_3 + 3U)];
            float cyc_i_1 = mx_1 * uh_i_0.x + my_1 * uh_i_0.y;
            float th_1 = 6.2831854820251465 * (mx_1 * _S92.x + my_1 * _S92.y + (cyc_i_1 - floor(cyc_i_1))) + u_ultra_0._data[uint(b_3 + 2U)];
            float _S97 = abs(kap_1);
            if(_S97 > 0.079999998211860657)
            {
                g_0 = tanh(kap_1 * cos(th_1)) / tanh(_S97);
            }
            else
            {
                g_0 = cos(th_1);
            }
            float gn_1 = g_0 * nw_1;
            float h_acc_5 = h_acc_2 + ah_1 * gn_1;
            lab_acc_0[0] = lab_acc_0[0] + al_1 * gn_1;
            float _S98 = ac_1 * gn_1;
            lab_acc_0[1] = lab_acc_0[1] + _S98 * c_cos_0;
            lab_acc_0[2] = lab_acc_0[2] + _S98 * c_sin_0;
            float rough_acc_5 = rough_acc_3 + ar_1 * gn_1;
            h_acc_2 = h_acc_5;
            rough_acc_3 = rough_acc_5;
            k_3 = k_3 + 1U;
        }
    }
    uint _S99 = min(uint(round(max(p_f32_0(2147U), 0.0))), 72U);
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
        if((p_f32_0(protoBaseCore_0) + p_f32_0(protoBaseCore_0 + 12U) + p_f32_0(protoBaseCore_0 + 24U) + p_f32_0(protoBaseCore_0 + 36U) + p_f32_0(protoBaseCore_0 + 48U) + p_f32_0(protoBaseCore_0 + 60U)) < 9.9999997473787516e-05)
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
        ivec4 Ma_0 = p_lat_0(8U + s_3);
        float nw_a_0 = nyq_w_0(max(length(vec2(float(Ma_0.x), float(Ma_0.z))), 1.0) * 1.5, fullSz_1);
        if(nw_a_0 <= 9.9999997473787516e-05)
        {
            s_3 = s_3 + 1U;
            continue;
        }
        LatCoord_0 _S100 = eval_lat_coord_0(w_uv_0, Ma_0);
        uint _S101 = 6U + k_3;
        g_0 = cav_hint_1;
        oy_0 = -1;
        h_acc_0 = h_acc_2;
        rough_acc_0 = rough_acc_3;
        for(;;)
        {
            if(oy_0 <= 1)
            {
            }
            else
            {
                break;
            }
            float cav_hint_2 = g_0;
            ox_0 = -1;
            float h_acc_6 = h_acc_0;
            float rough_acc_6 = rough_acc_0;
            for(;;)
            {
                if(ox_0 <= 1)
                {
                }
                else
                {
                    break;
                }
                ivec2 cell_2 = _S100.cell_0 + ivec2(ox_0, oy_0);
                vec4 ha_0 = hash4_adj_t2_0(cell_2, Ma_0, seed_7 + 701U + s_3 * 197U, unb_0);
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
                    float _S114 = u_ultra_0._data[uint(pb_1 + 1U)];
                    float _S115 = u_ultra_0._data[uint(pb_1 + 2U)];
                    float _S116 = u_ultra_0._data[uint(pb_1 + 3U)];
                    float _S117 = u_ultra_0._data[uint(pb_1 + 4U)];
                    float _S118 = u_ultra_0._data[uint(pb_1 + 5U)];
                    float _S119 = u_ultra_0._data[uint(pb_1 + 6U)];
                    float _S120 = u_ultra_0._data[uint(pb_1 + 7U)];
                    float _S121 = u_ultra_0._data[uint(pb_1 + 8U)];
                    float _S122 = u_ultra_0._data[uint(pb_1 + 9U)];
                    float _S123 = u_ultra_0._data[uint(pb_1 + 10U)];
                    float _S124 = u_ultra_0._data[uint(pb_1 + 11U)];
                    dens_0 = u_ultra_0._data[uint(pb_1)];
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
                if((ha_0.z) > (clamp(dens_0, 0.0, 1.0)))
                {
                    ox_0 = ox_0 + 1;
                    continue;
                }
                vec4 hb_0 = hash4_adj_t2_0(cell_2, Ma_0, seed_7 + 919U + s_3 * 223U, unb_0);
                float _S125 = float(ox_0) + 0.15000000596046448 + 0.69999998807907104 * ha_0.x - _S100.frac_0.x;
                float _S126 = float(oy_0) + 0.15000000596046448 + 0.69999998807907104 * ha_0.y - _S100.frac_0.y;
                float ang_1 = angMu_0 + (hb_0.x - 0.5) * angSpr_0;
                float ca_0 = cos(ang_1);
                float sa_0 = sin(ang_1);
                float scaleJit_0 = 0.80000001192092896 + 0.40000000596046448 * hb_0.y;
                float v_2 = (ca_0 * _S126 - sa_0 * _S125) * (invL_0 / scaleJit_0);
                float _S127 = v_2 * v_2;
                float u_0 = (ca_0 * _S125 + sa_0 * _S126 - bend_0 * min(_S127, 4.0)) * (invW_0 / scaleJit_0);
                float r2_0 = u_0 * u_0 + _S127;
                float e_0 = sharpK_0 * (r2_0 - 1.0);
                bool _S128;
                if(r2_0 > 4.0)
                {
                    _S128 = e_0 > 12.0;
                }
                else
                {
                    _S128 = false;
                }
                if(_S128)
                {
                    ox_0 = ox_0 + 1;
                    continue;
                }
                float m_3 = 1.0 / (1.0 + exp(min(e_0, 40.0))) * nw_a_0;
                float _S129 = max(0.0, 1.0 - r2_0 * 0.25);
                float f4_0 = _S129 * _S129 * _S129 * _S129;
                float _S130 = dH_step_0 * tanh(min(sharpK_0 * abs(u_0), 16.0));
                if(u_0 >= 0.0)
                {
                    cell_rot90_0 = 1.0;
                }
                else
                {
                    cell_rot90_0 = -1.0;
                }
                float h_acc_7 = h_acc_6 + (m_3 * dH_sym_0 + _S130 * cell_rot90_0 * f4_0 * nw_a_0);
                lab_acc_0[0] = lab_acc_0[0] + m_3 * dL_0;
                float _S131 = m_3 * dC_0;
                lab_acc_0[1] = lab_acc_0[1] + _S131 * c_cos_0;
                lab_acc_0[2] = lab_acc_0[2] + _S131 * c_sin_0;
                float rough_acc_7 = rough_acc_6 + m_3 * dR_0;
                float cav_hint_3;
                if(dH_sym_0 < -0.0020000000949949026)
                {
                    cav_hint_3 = max(cav_hint_2, m_3 * clamp(- dH_sym_0 * 12.0, 0.0, 0.55000001192092896));
                }
                else
                {
                    cav_hint_3 = cav_hint_2;
                }
                cav_hint_2 = cav_hint_3;
                h_acc_6 = h_acc_7;
                rough_acc_6 = rough_acc_7;
                ox_0 = ox_0 + 1;
            }
            int _S132 = oy_0 + 1;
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
    float frac_w_0 = clamp(p_f32_0(544U), 0.0, 1.0);
    if(frac_w_0 > 9.9999997473787516e-05)
    {
        if((p_f32_0(545U)) >= 0.0)
        {
            g_0 = 1.0;
        }
        else
        {
            g_0 = -1.0;
        }
        float _S133 = max(round(p_f32_0(546U)), 1.0);
        float _S134 = max(p_f32_0(547U), 1.0);
        float _S135 = max(p_f32_0(548U), 1.0);
        float _S136 = max(p_f32_0(549U), 1.5 * h_px_0);
        float _S137 = max(p_f32_0(550U), aa_0);
        float _S138 = max(p_f32_0(551U), h_px_0);
        float d1_dep_0 = p_f32_0(552U);
        float d2_dep_0 = p_f32_0(553U);
        float d3_dep_0 = p_f32_0(554U);
        float _S139 = max(p_f32_0(555U), 9.9999997473787516e-05);
        float _S140 = max(p_f32_0(556U), 9.9999997473787516e-05);
        float beta_sig_0 = clamp(p_f32_0(557U), 0.80000001192092896, 1.0);
        float tau_min_0 = clamp(p_f32_0(558U), 0.11999999731779099, 0.5);
        float fw_amp_0 = p_f32_0(560U);
        vec2 uvi_1 = floor(uv_3);
        vec2 uvf_1 = uv_3 - uvi_1;
        float warp1_0 = fw_amp_0 * (0.054999999701976776 * _S55 + 0.017999999225139618 * _S56);
        vec2 dwarp1_0 = fw_amp_0 * (0.054999999701976776 * n0_0.yz + 0.017999999225139618 * n1_0.yz);
        float ang1_0 = p_f32_0(559U) * 0.01745329238474369;
        float _S141 = round(_S133 * cos(ang1_0));
        float _S142 = round(_S133 * sin(ang1_0));
        vec2 k1_1 = vec2(_S141, _S142);
        vec2 k1_2;
        if((abs(_S141) + abs(_S142)) < 1.0)
        {
            k1_2 = vec2(_S133, 0.0);
        }
        else
        {
            k1_2 = k1_1;
        }
        float _S143 = max(length(k1_2), 1.0);
        float k1_int_0 = dot(k1_2, uvi_1);
        float _S144 = floor(k1_int_0);
        float phi1_f_0 = dot(k1_2, uvf_1) + (k1_int_0 - _S144) + _S143 * warp1_0;
        vec2 g1_raw_0 = k1_2 + _S143 * dwarp1_0;
        float _S145 = max(length(g1_raw_0), 0.25);
        int g1_mod_0 = gcd_i32_0(int(k1_2.x), int(k1_2.y));
        float _S146 = floor(phi1_f_0);
        int b1_i_0 = pmod_i32_0(int(_S144) + int(_S146), max(g1_mod_0, 1));
        float fr1_0 = phi1_f_0 - _S146;
        if(fr1_0 >= 0.5)
        {
            h_acc_0 = 1.0;
        }
        else
        {
            h_acc_0 = -1.0;
        }
        float _S147 = fr1_0 - 0.5;
        float u1_1 = abs(_S147) / _S145;
        vec2 g1_hat_0 = safe_norm2_0(g1_raw_0 * h_acc_0, vec2(1.0, 0.0));
        vec2 t1_hat_0 = vec2(- g1_hat_0.y, g1_hat_0.x);
        vec4 hb1_0 = hash4_u32_0(uint(b1_i_0), 17U, seed_7 + 311U);
        float ang2_0 = hb1_0.x * 3.1415927410125732;
        float _S148 = round(_S134 * cos(ang2_0));
        float _S149 = round(_S134 * sin(ang2_0));
        vec2 k2_0 = vec2(_S148, _S149);
        vec2 k2_1;
        if((abs(_S148) + abs(_S149)) < 1.0)
        {
            k2_1 = vec2(0.0, max(round(_S134), 1.0));
        }
        else
        {
            k2_1 = k2_0;
        }
        float _S150 = max(length(k2_1), 1.0);
        vec3 m4g_0 = t2_noise_grad_0(w_uv_0, _S58, _S59, unb_0);
        vec2 grad2_inf_0 = k2_1 / _S150 + 0.02500000037252903 * m4g_0.yz;
        float _S151 = - u1_1;
        float _S152 = beta_sig_0 * dot(grad2_inf_0, g1_hat_0);
        vec2 grad2_0 = grad2_inf_0 - _S152 * exp(_S151 / _S139) * g1_hat_0;
        float _S153 = max(tau_min_0, 0.15000000596046448);
        float sh2_0 = mix(quintic_smooth_0((abs(dot(grad2_inf_0, t1_hat_0)) - 0.11999999731779099) / _S153), 1.0, 1.0 - exp(_S151 / _S139));
        float k2_int_0 = dot(k2_1, uvi_1);
        float _S154 = floor(k2_int_0);
        float p2_f_0 = dot(k2_1, uvf_1) + (k2_int_0 - _S154) + _S150 * (hb1_0.y + 0.02500000037252903 * m4g_0.x - _S152 * (_S139 * (1.0 - exp(_S151 / _S139))));
        int g2_mod_0 = gcd_i32_0(int(k2_1.x), int(k2_1.y));
        float _S155 = floor(p2_f_0);
        int _S156 = pmod_i32_0(int(_S154) + int(_S155), max(g2_mod_0, 1));
        int b2_i_0 = _S156 ^ (b1_i_0 * 73856093);
        float fr2_0 = p2_f_0 - _S155;
        if(fr2_0 >= 0.5)
        {
            rough_acc_0 = 1.0;
        }
        else
        {
            rough_acc_0 = -1.0;
        }
        float _S157 = fr2_0 - 0.5;
        float u2_1 = abs(_S157) / max(_S150 * length(grad2_0), 0.25);
        float u12_0 = harmonic_wall_dist_0(u1_1, u2_1);
        vec2 g12_hat_0 = safe_norm2_0(u2_1 * (u2_1 * u2_1 + 9.99999993922529029e-09) * g1_hat_0 + u1_1 * (u1_1 * u1_1 + 9.99999993922529029e-09) * safe_norm2_0(grad2_0 * rough_acc_0, t1_hat_0), g1_hat_0);
        vec2 t12_hat_0 = vec2(- g12_hat_0.y, g12_hat_0.x);
        vec3 dend3_0 = t2_noise_grad_0(uv_3, p_lat_0(6U), seed_7 + 409U, unb_0);
        vec4 hb2_1 = hash4_u32_0(uint(b2_i_0 & 65535), uint((b2_i_0 >> 16) & 65535), seed_7 + 617U);
        float ang3_0 = hb2_1.x * 3.1415927410125732;
        float _S158 = round(_S135 * cos(ang3_0));
        float _S159 = round(_S135 * sin(ang3_0));
        vec2 k3_0 = vec2(_S158, _S159);
        vec2 k3_1;
        if((abs(_S158) + abs(_S159)) < 1.0)
        {
            k3_1 = vec2(max(round(_S135), 1.0), 0.0);
        }
        else
        {
            k3_1 = k3_0;
        }
        float _S160 = max(length(k3_1), 1.0);
        float da3_0 = p_f32_0(570U);
        vec2 grad3_inf_0 = k3_1 / _S160 + da3_0 * dend3_0.yz;
        float _S161 = - u12_0;
        float _S162 = beta_sig_0 * dot(grad3_inf_0, g12_hat_0);
        float k3_int_0 = dot(k3_1, uvi_1);
        float p3_f_0 = dot(k3_1, uvf_1) + (k3_int_0 - floor(k3_int_0)) + _S160 * (hb2_1.y + da3_0 * dend3_0.x - _S162 * (_S140 * (1.0 - exp(_S161 / _S140))));
        float brk_th_0 = clamp(p_f32_0(569U), 0.0, 1.0);
        float brk_0 = smoothstep(brk_th_0 - 0.30000001192092896, brk_th_0 + 0.30000001192092896, 0.55000001192092896 + 0.55000001192092896 * m3_0 + 0.44999998807907104 * m4_0);
        float clip1_0 = aa_step_0(u1_1 - 0.5 * _S136, aa_0);
        float _S163 = aa_step_0(u2_1 - 0.5 * _S137, aa_0);
        float c1_0 = (1.0 - clip1_0) * brk_0;
        float c2_0 = (1.0 - _S163) * clip1_0 * sh2_0 * brk_0;
        float c3_0 = (1.0 - aa_step_0(abs(p3_f_0 - floor(p3_f_0) - 0.5) / max(_S160 * length(grad3_inf_0 - _S162 * exp(_S161 / _S140) * g12_hat_0), 0.25) - 0.5 * _S138, aa_0)) * (clip1_0 * _S163) * mix(quintic_smooth_0((abs(dot(grad3_inf_0, t12_hat_0)) - 0.11999999731779099) / _S153), 1.0, 1.0 - exp(_S161 / _S140)) * brk_0;
        float _S164 = max(p_f32_0(561U), 2.5 * h_px_0);
        float f_tot_0 = clamp(c1_0 + 0.85000002384185791 * c2_0 + 0.69999998807907104 * c3_0, 0.0, 1.0) * frac_w_0;
        float in_blend_0 = clamp(p_f32_0(568U), 0.0, 1.0) * f_tot_0;
        float h_acc_8 = h_acc_2 + frac_w_0 * (g_0 * (d1_dep_0 * c1_0 + d2_dep_0 * c2_0 + d3_dep_0 * c3_0 + 0.2199999988079071 * d1_dep_0 * ((1.0 - quintic_smooth_0(u1_1 / _S164)) * 0.34999999403953552 * brk_0 + (1.0 - quintic_smooth_0(u2_1 / _S164)) * 0.2199999988079071 * clip1_0 * brk_0)) + p_f32_0(562U) * (hb2_1.z - 0.5) * clip1_0 + p_f32_0(563U) * ((hb2_1.w - 0.5) * _S147 + (hb1_0.z - 0.5) * _S157));
        lab_acc_0 = mix(lab_acc_0, linear_to_oklab_0(vec3(p_f32_0(564U), p_f32_0(565U), p_f32_0(566U))), vec3(in_blend_0));
        float _S165 = mix(rough_acc_3, clamp(p_f32_0(567U), 0.039999999105930328, 0.98000001907348633), in_blend_0);
        if(g_0 < 0.0)
        {
            float _S166 = max(wet_hint_1, f_tot_0 * 0.55000001192092896);
            cav_hint_1 = max(cav_hint_1, f_tot_0 * clamp(p_f32_0(571U), 0.0, 1.0));
            wet_hint_1 = _S166;
        }
        g_0 = f_tot_0;
        h_acc_2 = h_acc_8;
        rough_acc_3 = _S165;
    }
    else
    {
        g_0 = 0.0;
    }
    ScafOut_0 outS_0;
    outS_0.height_0 = h_acc_2;
    outS_0.alb_lin_0 = oklab_to_linear_0(vec3(clamp(lab_acc_0.x, 0.0099999997764825821, 0.99000000953674316), clamp(lab_acc_0.y, -0.37999999523162842, 0.37999999523162842), clamp(lab_acc_0.z, -0.37999999523162842, 0.37999999523162842)));
    outS_0.rough_0 = clamp(rough_acc_3, 0.045000001788139343, 0.98000001907348633);
    outS_0.cav_hint_0 = clamp(cav_hint_1, 0.0, 1.0);
    outS_0.wet_hint_0 = clamp(wet_hint_1, 0.0, 1.0);
    outS_0.groove_mask_0 = clamp(groove_mask_1, 0.0, 1.0);
    outS_0.frac_mask_0 = clamp(g_0, 0.0, 1.0);
    return outS_0;
}

layout(local_size_x = 64, local_size_y = 1, local_size_z = 1) in;
void main()
{
    if((gl_GlobalInvocationID.x) >= 1024U)
    {
        return;
    }
    float u_1 = (float((gl_GlobalInvocationID.x % 32U * 127U + 19U) & 4095U) + 0.5) / 4096.0;
    float v_3 = (float((gl_GlobalInvocationID.x / 32U * 127U + 37U) & 4095U) + 0.5) / 4096.0;
    vec2 uv_4 = vec2(u_1, v_3);
    float fullSz_2 = float(max(u_tile_0.origin_0.w, 1024));
    uint seed_8 = uint(max(p_f32_0(2U), 1.0));
    ScafOut_0 s0_0 = eval_universal_stage1_0(uv_4, fullSz_2, 0U, 0U);
    float _S167 = u_1 + 1.0;
    vec2 _S168 = vec2(_S167, v_3);
    ScafOut_0 sU_0 = eval_universal_stage1_0(_S168, fullSz_2, 0U, 0U);
    float _S169 = v_3 + 1.0;
    vec2 _S170 = vec2(u_1, _S169);
    ScafOut_0 sV_0 = eval_universal_stage1_0(_S170, fullSz_2, 0U, 0U);
    ScafOut_0 sUV_0 = eval_universal_stage1_0(vec2(_S167, _S169), fullSz_2, 0U, 0U);
    float _S171 = max(abs(sU_0.height_0 - s0_0.height_0), max(length(sU_0.alb_lin_0 - s0_0.alb_lin_0), abs(sU_0.rough_0 - s0_0.rough_0)));
    float _S172 = max(abs(sV_0.height_0 - s0_0.height_0), max(length(sV_0.alb_lin_0 - s0_0.alb_lin_0), abs(sV_0.rough_0 - s0_0.rough_0)));
    float _S173 = max(abs(sUV_0.height_0 - s0_0.height_0), max(length(sUV_0.alb_lin_0 - s0_0.alb_lin_0), abs(sUV_0.rough_0 - s0_0.rough_0)));
    uint latIdx_0 = gl_GlobalInvocationID.x % 12U;
    ivec4 M_6 = p_lat_0(latIdx_0);
    uint _S174 = seed_8 + 11U + latIdx_0 * 17U;
    vec3 a0_0 = t2_noise_grad_0(uv_4, M_6, _S174, 0U);
    vec3 aU_0 = t2_noise_grad_0(_S168, M_6, _S174, 0U);
    vec3 aV_0 = t2_noise_grad_0(_S170, M_6, _S174, 0U);
    vec3 _S175 = t2_noise_grad_0(vec2(9.9999997473787516e-06, v_3), M_6, _S174, 0U);
    float edgeLo_0 = _S175.x;
    vec3 _S176 = t2_noise_grad_0(vec2(0.99998998641967773, v_3), M_6, _S174, 0U);
    float edgeErr_0 = abs(_S176.x - edgeLo_0);
    vec3 _S177 = t2_noise_grad_0(vec2(u_1 + 1.9999999494757503e-05, v_3), M_6, _S174, 0U);
    float hpx_0 = _S177.x;
    vec3 _S178 = t2_noise_grad_0(vec2(u_1 - 1.9999999494757503e-05, v_3), M_6, _S174, 0U);
    float hmx_0 = _S178.x;
    vec3 _S179 = t2_noise_grad_0(vec2(u_1, v_3 + 1.9999999494757503e-05), M_6, _S174, 0U);
    float hpy_0 = _S179.x;
    vec3 _S180 = t2_noise_grad_0(vec2(u_1, v_3 - 1.9999999494757503e-05), M_6, _S174, 0U);
    vec2 gfd_0 = vec2((hpx_0 - hmx_0) / 3.9999998989515007e-05, (hpy_0 - _S180.x) / 3.9999998989515007e-05);
    vec2 _S181 = a0_0.yz;
    float relGradErr_0 = length(_S181 - gfd_0) / max(0.0099999997764825821, max(length(_S181), length(gfd_0)));
    float _S182 = a0_0.x;
    outH_0._data[uint(gl_GlobalInvocationID.x * 8U)] = max(_S171, abs(aU_0.x - _S182));
    outH_0._data[uint(gl_GlobalInvocationID.x * 8U + 1U)] = max(_S172, abs(aV_0.x - _S182));
    outH_0._data[uint(gl_GlobalInvocationID.x * 8U + 2U)] = _S173;
    outH_0._data[uint(gl_GlobalInvocationID.x * 8U + 3U)] = edgeErr_0;
    outH_0._data[uint(gl_GlobalInvocationID.x * 8U + 4U)] = relGradErr_0;
    outH_0._data[uint(gl_GlobalInvocationID.x * 8U + 5U)] = a0_0.y;
    outH_0._data[uint(gl_GlobalInvocationID.x * 8U + 6U)] = a0_0.z;
    outH_0._data[uint(gl_GlobalInvocationID.x * 8U + 7U)] = s0_0.height_0;
    return;
}

