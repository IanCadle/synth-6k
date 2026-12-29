#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;
struct AoCfg_0
{
    ivec4 origin_0;
    uvec4 params_0;
    uvec4 mOffs_0;
};

layout(binding = 1)
layout(std140) uniform block_AoCfg_0
{
    ivec4 origin_0;
    uvec4 params_0;
    uvec4 mOffs_0;
}u_ao_0;
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} tileH_0;
struct PresetCore_0
{
    vec4  data_0[544];
};

layout(binding = 0)
layout(std140) uniform block_PresetCore_0
{
    vec4  data_0[544];
}u_preset_0;
layout(std430, binding = 3) readonly buffer StructuredBuffer_float_t_1 {
    float _data[];
} coarseMaxPyr_0;
layout(std430, binding = 4) buffer StructuredBuffer_uint_t_0 {
    uint _data[];
} outAoVar_0;
int pmod_i32_0(int v_0, int p_0)
{
    int r_0 = v_0 % p_0;
    int _S1;
    if(r_0 < 0)
    {
        _S1 = r_0 + p_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

float sample_tile_h_off_0(int bx_0, int by_0, float dx_0, float dy_0, int tileW_0, bool wrap_0)
{
    float _S2 = floor(dx_0);
    int ox_0 = int(_S2);
    float _S3 = floor(dy_0);
    int oy_0 = int(_S3);
    float fx_0 = clamp(dx_0 - _S2, 0.0, 1.0);
    float fy_0 = clamp(dy_0 - _S3, 0.0, 1.0);
    int y0_0;
    int x0_0;
    int x1_0;
    int y1_0;
    if(wrap_0)
    {
        int x0_1 = pmod_i32_0(bx_0 + ox_0, tileW_0);
        int y0_1 = pmod_i32_0(by_0 + oy_0, tileW_0);
        int _S4 = pmod_i32_0(x0_1 + 1, tileW_0);
        int _S5 = pmod_i32_0(y0_1 + 1, tileW_0);
        y0_0 = y0_1;
        x0_0 = x0_1;
        x1_0 = _S4;
        y1_0 = _S5;
    }
    else
    {
        int _S6 = bx_0 + ox_0;
        int _S7 = tileW_0 - 1;
        int _S8 = clamp(_S6, 0, _S7);
        int _S9 = by_0 + oy_0;
        int _S10 = clamp(_S6 + 1, 0, _S7);
        int _S11 = clamp(_S9 + 1, 0, _S7);
        y0_0 = clamp(_S9, 0, _S7);
        x0_0 = _S8;
        x1_0 = _S10;
        y1_0 = _S11;
    }
    uint w_0 = uint(tileW_0);
    uint _S12 = uint(y0_0) * w_0;
    uint _S13 = uint(x0_0);
    uint _S14 = uint(x1_0);
    uint _S15 = uint(y1_0) * w_0;
    return mix(mix(tileH_0._data[uint(_S12 + _S13)], tileH_0._data[uint(_S12 + _S14)], fx_0), mix(tileH_0._data[uint(_S15 + _S13)], tileH_0._data[uint(_S15 + _S14)], fx_0), fy_0);
}

float sample_coarse_max_0(float gx_f_0, float gy_f_0, float fullSz_0, uint mip_0)
{
    uint _S16 = max((u_ao_0.params_0.z) >> mip_0, 1U);
    int cWi_0 = int(_S16);
    uint off_0;
    if(mip_0 == 0U)
    {
        off_0 = u_ao_0.mOffs_0.x;
    }
    else
    {
        if(mip_0 == 1U)
        {
            off_0 = u_ao_0.mOffs_0.y;
        }
        else
        {
            if(mip_0 == 2U)
            {
                off_0 = u_ao_0.mOffs_0.z;
            }
            else
            {
                off_0 = u_ao_0.mOffs_0.w;
            }
        }
    }
    float _S17 = float(_S16);
    float u_0 = fract((gx_f_0 + 0.5) / fullSz_0) * _S17 - 0.5;
    float v_1 = fract((gy_f_0 + 0.5) / fullSz_0) * _S17 - 0.5;
    float _S18 = floor(u_0);
    int _S19 = pmod_i32_0(int(_S18), cWi_0);
    uint x0_2 = uint(_S19);
    float _S20 = floor(v_1);
    int _S21 = pmod_i32_0(int(_S20), cWi_0);
    uint y0_2 = uint(_S21);
    int _S22 = pmod_i32_0(int(x0_2) + 1, cWi_0);
    uint x1_1 = uint(_S22);
    int _S23 = pmod_i32_0(int(y0_2) + 1, cWi_0);
    float fx_1 = clamp(u_0 - _S18, 0.0, 1.0);
    uint _S24 = off_0 + y0_2 * _S16;
    uint _S25 = off_0 + uint(_S23) * _S16;
    return mix(mix(coarseMaxPyr_0._data[uint(_S24 + x0_2)], coarseMaxPyr_0._data[uint(_S24 + x1_1)], fx_1), mix(coarseMaxPyr_0._data[uint(_S25 + x0_2)], coarseMaxPyr_0._data[uint(_S25 + x1_1)], fx_1), clamp(v_1 - _S20, 0.0, 1.0));
}

uint pack2f16_0(vec2 v_2)
{
    return ((packHalf2x16(vec2((v_2.x),0.0))) & 65535U) | (((packHalf2x16(vec2((v_2.y),0.0))) & 65535U) << 16U);
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint span_0 = u_ao_0.params_0.x;
    bool wrap_1;
    if((gl_GlobalInvocationID.x) >= span_0)
    {
        wrap_1 = true;
    }
    else
    {
        wrap_1 = (gl_GlobalInvocationID.y) >= span_0;
    }
    if(wrap_1)
    {
        return;
    }
    uint padStart_0 = u_ao_0.params_0.y;
    uint tileW_1 = uint(u_ao_0.origin_0.z);
    if(padStart_0 == 0U)
    {
        wrap_1 = span_0 == tileW_1;
    }
    else
    {
        wrap_1 = false;
    }
    uint tx_0 = padStart_0 + gl_GlobalInvocationID.x;
    uint ty_0 = padStart_0 + gl_GlobalInvocationID.y;
    int _S26 = int(tileW_1);
    int fullSzI_0 = u_ao_0.origin_0.w;
    float fullSz_1 = float(fullSzI_0);
    int _S27 = int(tx_0);
    int gxi_0 = pmod_i32_0(u_ao_0.origin_0.x + _S27, fullSzI_0);
    int _S28 = int(ty_0);
    int gyi_0 = pmod_i32_0(u_ao_0.origin_0.y + _S28, fullSzI_0);
    float gx_0 = float(gxi_0);
    float gy_0 = float(gyi_0);
    uint _S29 = ty_0 * tileW_1;
    uint idx_1 = _S29 + tx_0;
    float hc_0 = tileH_0._data[uint(idx_1)];
    uint xm_0;
    if(wrap_1)
    {
        uint _S30 = (tx_0 + tileW_1 - 1U) % tileW_1;
        xm_0 = _S30;
    }
    else
    {
        xm_0 = tx_0 - 1U;
    }
    uint xp_0;
    if(wrap_1)
    {
        uint _S31 = (tx_0 + 1U) % tileW_1;
        xp_0 = _S31;
    }
    else
    {
        xp_0 = tx_0 + 1U;
    }
    uint ym_0;
    if(wrap_1)
    {
        uint _S32 = (ty_0 + tileW_1 - 1U) % tileW_1;
        ym_0 = _S32;
    }
    else
    {
        ym_0 = ty_0 - 1U;
    }
    uint yp_0;
    if(wrap_1)
    {
        uint _S33 = (ty_0 + 1U) % tileW_1;
        yp_0 = _S33;
    }
    else
    {
        yp_0 = ty_0 + 1U;
    }
    uint _S34 = ym_0 * tileW_1;
    float h_ul_0 = tileH_0._data[uint(_S34 + xm_0)];
    float h_u_0 = tileH_0._data[uint(_S34 + tx_0)];
    float h_ur_0 = tileH_0._data[uint(_S34 + xp_0)];
    float h_l_0 = tileH_0._data[uint(_S29 + xm_0)];
    float h_r_0 = tileH_0._data[uint(_S29 + xp_0)];
    uint _S35 = yp_0 * tileW_1;
    float h_dl_0 = tileH_0._data[uint(_S35 + xm_0)];
    float h_d_0 = tileH_0._data[uint(_S35 + tx_0)];
    float h_dr_0 = tileH_0._data[uint(_S35 + xp_0)];
    float _S36 = max(p_f32_0(5U), 0.004999999888241291);
    float _S37 = 1.0 / max(_S36, 9.9999997473787516e-05);
    float _S38 = 3.0 * h_ur_0;
    float _S39 = 3.0 * h_dr_0;
    float _S40 = 3.0 * h_ul_0;
    float _S41 = 3.0 * h_dl_0;
    float hx_0 = (_S38 + 10.0 * h_r_0 + _S39 - (_S40 + 10.0 * h_l_0 + _S41)) * 0.03125 * _S36;
    float hy_0 = (_S41 + 10.0 * h_d_0 + _S39 - (_S40 + 10.0 * h_u_0 + _S38)) * 0.03125 * _S36;
    float _S42 = 2.0 * hc_0;
    float dxx_0 = (h_ul_0 + 2.0 * h_l_0 + h_dl_0 - 2.0 * (h_u_0 + _S42 + h_d_0) + (h_ur_0 + 2.0 * h_r_0 + h_dr_0)) * 0.25 * _S36;
    float dyy_0 = (h_ul_0 + 2.0 * h_u_0 + h_ur_0 - 2.0 * (h_l_0 + _S42 + h_r_0) + (h_dl_0 + 2.0 * h_d_0 + h_dr_0)) * 0.25 * _S36;
    float dxy_0 = (h_dr_0 - h_dl_0 - (h_ur_0 - h_ul_0)) * 0.25 * _S36;
    float sigma_g2_0 = 0.25 * (dxx_0 * dxx_0 + dyy_0 * dyy_0 + 2.0 * dxy_0 * dxy_0);
    float inv_n_0 = (inversesqrt((1.0 + hx_0 * hx_0 + hy_0 * hy_0)));
    float _S43 = fullSz_1 / max(float(u_ao_0.params_0.z), 1.0);
    float _S44 = max(fullSz_1 / 1024.0, 1.0);
    float _S45 = max(p_f32_0(6U), 12.0) * _S44;
    float _S46 = clamp(p_f32_0(1230U), 0.0, 2.0);
    float _S47 = clamp(p_f32_0(1231U), 0.0, 2.0);
    float _S48 = fract(52.982917785644531 * fract(0.067110560834407806 * gx_0 + 0.0058371499180793762 * gy_0));
    float _S49 = min(_S44, 1.2799999713897705);
    const float  _S50[6] = float[](1.3500000238418579, 2.5, 4.3000001907348633, 6.8000001907348633, 9.6999998092651367, 12.5);
    const float  _S51[7] = float[](6.5, 11.0, 17.0, 26.0, 40.0, 62.0, 96.0);
    const uint  _S52[7] = uint[](0U, 0U, 0U, 1U, 1U, 2U, 3U);
    uint _S53 = max(u_ao_0.params_0.w, 1U);
    float inv_dirs_0 = 1.0 / float(_S53);
    uint d_0 = 0U;
    float v_sum_0 = 0.0;
    for(;;)
    {
        if(d_0 < _S53)
        {
        }
        else
        {
            break;
        }
        float ang_0 = 6.2831854820251465 * inv_dirs_0 * (float(d_0) + _S48);
        float cd_0 = cos(ang_0);
        float sd_0 = sin(ang_0);
        float g_d_dir_0 = hx_0 * cd_0 + hy_0 * sd_0;
        float max_m_0 = max(0.0, g_d_dir_0);
        uint s_0 = 0U;
        for(;;)
        {
            if(s_0 < 6U)
            {
            }
            else
            {
                break;
            }
            float r_1 = _S50[s_0] * _S49;
            float w_fall_0 = clamp(1.0 - r_1 * r_1 / (_S45 * _S45), 0.0, 1.0);
            float hs_0 = sample_tile_h_off_0(_S27, _S28, cd_0 * r_1, sd_0 * r_1, _S26, wrap_1);
            float _S54 = max(max_m_0, _S46 * w_fall_0 * (hs_0 - hc_0) / max(r_1 * _S37, 9.9999997473787516e-06));
            uint _S55 = s_0 + 1U;
            max_m_0 = _S54;
            s_0 = _S55;
        }
        float max_m_1 = max_m_0;
        uint s_1 = 0U;
        for(;;)
        {
            if(s_1 < 7U)
            {
            }
            else
            {
                break;
            }
            float r_2 = _S51[s_1] * _S44;
            if(r_2 <= (12.5 * _S49))
            {
                s_1 = s_1 + 1U;
                continue;
            }
            if(r_2 > _S45)
            {
                break;
            }
            float w_fall_1 = clamp(1.0 - r_2 * r_2 / (_S45 * _S45), 0.0, 1.0);
            float _S56 = sample_coarse_max_0(gx_0 + cd_0 * r_2, gy_0 + sd_0 * r_2, fullSz_1, _S52[s_1]);
            max_m_1 = max(max_m_1, _S47 * w_fall_1 * (_S56 * _S43 - hc_0) / max(r_2 * _S37, 9.9999997473787516e-06));
            s_1 = s_1 + 1U;
        }
        float inv_1m2_0 = 1.0 / (1.0 + max_m_1 * max_m_1);
        float v_sum_1 = v_sum_0 + max(inv_1m2_0 - g_d_dir_0 * (1.5707963705062866 - atan(max_m_1) - max_m_1 * inv_1m2_0), 0.0);
        d_0 = d_0 + 1U;
        v_sum_0 = v_sum_1;
    }
    outAoVar_0._data[uint(idx_1)] = pack2f16_0(vec2(clamp(v_sum_0 * inv_dirs_0 * inv_n_0 * (2.0 / (1.0 + inv_n_0)), 0.0, 1.0), sigma_g2_0));
    return;
}

