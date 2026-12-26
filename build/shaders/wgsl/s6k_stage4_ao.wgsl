struct AoCfg_std140_0
{
    @align(16) origin_0 : vec4<i32>,
    @align(16) params_0 : vec4<u32>,
    @align(16) mOffs_0 : vec4<u32>,
};

@binding(1) @group(0) var<uniform> u_ao_0 : AoCfg_std140_0;
@binding(2) @group(0) var<storage, read> tileH_0 : array<f32>;

struct PresetCore_std140_0
{
    @align(16) data_0 : array<vec4<f32>, i32(544)>,
};

@binding(0) @group(0) var<uniform> u_preset_0 : PresetCore_std140_0;
@binding(3) @group(0) var<storage, read> coarseMaxPyr_0 : array<f32>;

@binding(4) @group(0) var<storage, read_write> outAoVar_0 : array<u32>;

fn rsqrt_0( x_0 : f32) -> f32
{
    return 1.0f / sqrt(x_0);
}

fn pmod_i32_0( v_0 : i32,  p_0 : i32) -> i32
{
    var r_0 : i32 = v_0 % p_0;
    var _S1 : i32;
    if(r_0 < i32(0))
    {
        _S1 = r_0 + p_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

fn p_f32_0( idx_0 : u32) -> f32
{
    return u_preset_0.data_0[(idx_0 >> (u32(2)))][(idx_0 & (u32(3)))];
}

fn sample_tile_h_off_0( bx_0 : i32,  by_0 : i32,  dx_0 : f32,  dy_0 : f32,  tileW_0 : i32,  wrap_0 : bool) -> f32
{
    var _S2 : f32 = floor(dx_0);
    var ox_0 : i32 = i32(_S2);
    var _S3 : f32 = floor(dy_0);
    var oy_0 : i32 = i32(_S3);
    var fx_0 : f32 = clamp(dx_0 - _S2, 0.0f, 1.0f);
    var fy_0 : f32 = clamp(dy_0 - _S3, 0.0f, 1.0f);
    var y0_0 : i32;
    var x0_0 : i32;
    var x1_0 : i32;
    var y1_0 : i32;
    if(wrap_0)
    {
        var x0_1 : i32 = pmod_i32_0(bx_0 + ox_0, tileW_0);
        var y0_1 : i32 = pmod_i32_0(by_0 + oy_0, tileW_0);
        var _S4 : i32 = pmod_i32_0(x0_1 + i32(1), tileW_0);
        var _S5 : i32 = pmod_i32_0(y0_1 + i32(1), tileW_0);
        y0_0 = y0_1;
        x0_0 = x0_1;
        x1_0 = _S4;
        y1_0 = _S5;
    }
    else
    {
        var _S6 : i32 = bx_0 + ox_0;
        var _S7 : i32 = tileW_0 - i32(1);
        var _S8 : i32 = clamp(_S6, i32(0), _S7);
        var _S9 : i32 = by_0 + oy_0;
        var _S10 : i32 = clamp(_S6 + i32(1), i32(0), _S7);
        var _S11 : i32 = clamp(_S9 + i32(1), i32(0), _S7);
        y0_0 = clamp(_S9, i32(0), _S7);
        x0_0 = _S8;
        x1_0 = _S10;
        y1_0 = _S11;
    }
    var w_0 : u32 = u32(tileW_0);
    var _S12 : u32 = u32(y0_0) * w_0;
    var _S13 : u32 = u32(x0_0);
    var _S14 : u32 = u32(x1_0);
    var _S15 : u32 = u32(y1_0) * w_0;
    return mix(mix(tileH_0[_S12 + _S13], tileH_0[_S12 + _S14], fx_0), mix(tileH_0[_S15 + _S13], tileH_0[_S15 + _S14], fx_0), fy_0);
}

fn sample_coarse_max_0( gx_f_0 : f32,  gy_f_0 : f32,  fullSz_0 : f32,  mip_0 : u32) -> f32
{
    var _S16 : u32 = max(((u_ao_0.params_0.z) >> (mip_0)), u32(1));
    var cWi_0 : i32 = i32(_S16);
    var off_0 : u32;
    if(mip_0 == u32(0))
    {
        off_0 = u_ao_0.mOffs_0.x;
    }
    else
    {
        if(mip_0 == u32(1))
        {
            off_0 = u_ao_0.mOffs_0.y;
        }
        else
        {
            if(mip_0 == u32(2))
            {
                off_0 = u_ao_0.mOffs_0.z;
            }
            else
            {
                off_0 = u_ao_0.mOffs_0.w;
            }
        }
    }
    var _S17 : f32 = f32(_S16);
    var u_0 : f32 = fract((gx_f_0 + 0.5f) / fullSz_0) * _S17 - 0.5f;
    var v_1 : f32 = fract((gy_f_0 + 0.5f) / fullSz_0) * _S17 - 0.5f;
    var _S18 : f32 = floor(u_0);
    var _S19 : i32 = pmod_i32_0(i32(_S18), cWi_0);
    var x0_2 : u32 = u32(_S19);
    var _S20 : f32 = floor(v_1);
    var _S21 : i32 = pmod_i32_0(i32(_S20), cWi_0);
    var y0_2 : u32 = u32(_S21);
    var _S22 : i32 = pmod_i32_0(i32(x0_2) + i32(1), cWi_0);
    var x1_1 : u32 = u32(_S22);
    var _S23 : i32 = pmod_i32_0(i32(y0_2) + i32(1), cWi_0);
    var fx_1 : f32 = clamp(u_0 - _S18, 0.0f, 1.0f);
    var _S24 : u32 = off_0 + y0_2 * _S16;
    var _S25 : u32 = off_0 + u32(_S23) * _S16;
    return mix(mix(coarseMaxPyr_0[_S24 + x0_2], coarseMaxPyr_0[_S24 + x1_1], fx_1), mix(coarseMaxPyr_0[_S25 + x0_2], coarseMaxPyr_0[_S25 + x1_1], fx_1), clamp(v_1 - _S20, 0.0f, 1.0f));
}

fn pack2f16_0( v_2 : vec2<f32>) -> u32
{
    return ((((pack2x16float(vec2f((v_2.x),0.0))) & (u32(65535)))) | ((((((pack2x16float(vec2f((v_2.y),0.0))) & (u32(65535)))) << (u32(16))))));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_horizon_ao(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var span_0 : u32 = u_ao_0.params_0.x;
    var _S26 : u32 = gid_0.x;
    var wrap_1 : bool;
    if(_S26 >= span_0)
    {
        wrap_1 = true;
    }
    else
    {
        wrap_1 = (gid_0.y) >= span_0;
    }
    if(wrap_1)
    {
        return;
    }
    var padStart_0 : u32 = u_ao_0.params_0.y;
    var tileW_1 : u32 = u32(u_ao_0.origin_0.z);
    if(padStart_0 == u32(0))
    {
        wrap_1 = span_0 == tileW_1;
    }
    else
    {
        wrap_1 = false;
    }
    var tx_0 : u32 = padStart_0 + _S26;
    var ty_0 : u32 = padStart_0 + gid_0.y;
    var _S27 : i32 = i32(tileW_1);
    var fullSzI_0 : i32 = u_ao_0.origin_0.w;
    var fullSz_1 : f32 = f32(fullSzI_0);
    var _S28 : i32 = i32(tx_0);
    var gxi_0 : i32 = pmod_i32_0(u_ao_0.origin_0.x + _S28, fullSzI_0);
    var _S29 : i32 = i32(ty_0);
    var gyi_0 : i32 = pmod_i32_0(u_ao_0.origin_0.y + _S29, fullSzI_0);
    var gx_0 : f32 = f32(gxi_0);
    var gy_0 : f32 = f32(gyi_0);
    var _S30 : u32 = ty_0 * tileW_1;
    var idx_1 : u32 = _S30 + tx_0;
    var hc_0 : f32 = tileH_0[idx_1];
    var xm_0 : u32;
    if(wrap_1)
    {
        var _S31 : u32 = (tx_0 + tileW_1 - u32(1)) % tileW_1;
        xm_0 = _S31;
    }
    else
    {
        xm_0 = tx_0 - u32(1);
    }
    var xp_0 : u32;
    if(wrap_1)
    {
        var _S32 : u32 = (tx_0 + u32(1)) % tileW_1;
        xp_0 = _S32;
    }
    else
    {
        xp_0 = tx_0 + u32(1);
    }
    var ym_0 : u32;
    if(wrap_1)
    {
        var _S33 : u32 = (ty_0 + tileW_1 - u32(1)) % tileW_1;
        ym_0 = _S33;
    }
    else
    {
        ym_0 = ty_0 - u32(1);
    }
    var yp_0 : u32;
    if(wrap_1)
    {
        var _S34 : u32 = (ty_0 + u32(1)) % tileW_1;
        yp_0 = _S34;
    }
    else
    {
        yp_0 = ty_0 + u32(1);
    }
    var _S35 : u32 = ym_0 * tileW_1;
    var h_ul_0 : f32 = tileH_0[_S35 + xm_0];
    var h_u_0 : f32 = tileH_0[_S35 + tx_0];
    var h_ur_0 : f32 = tileH_0[_S35 + xp_0];
    var h_l_0 : f32 = tileH_0[_S30 + xm_0];
    var h_r_0 : f32 = tileH_0[_S30 + xp_0];
    var _S36 : u32 = yp_0 * tileW_1;
    var h_dl_0 : f32 = tileH_0[_S36 + xm_0];
    var h_d_0 : f32 = tileH_0[_S36 + tx_0];
    var h_dr_0 : f32 = tileH_0[_S36 + xp_0];
    var _S37 : f32 = max(p_f32_0(u32(5)), 0.00499999988824129f);
    var _S38 : f32 = 1.0f / max(_S37, 0.00009999999747379f);
    var _S39 : f32 = 3.0f * h_ur_0;
    var _S40 : f32 = 3.0f * h_dr_0;
    var _S41 : f32 = 3.0f * h_ul_0;
    var _S42 : f32 = 3.0f * h_dl_0;
    var hx_0 : f32 = (_S39 + 10.0f * h_r_0 + _S40 - (_S41 + 10.0f * h_l_0 + _S42)) * 0.03125f * _S37;
    var hy_0 : f32 = (_S42 + 10.0f * h_d_0 + _S40 - (_S41 + 10.0f * h_u_0 + _S39)) * 0.03125f * _S37;
    var _S43 : f32 = 2.0f * hc_0;
    var dxx_0 : f32 = (h_ul_0 + 2.0f * h_l_0 + h_dl_0 - 2.0f * (h_u_0 + _S43 + h_d_0) + (h_ur_0 + 2.0f * h_r_0 + h_dr_0)) * 0.25f * _S37;
    var dyy_0 : f32 = (h_ul_0 + 2.0f * h_u_0 + h_ur_0 - 2.0f * (h_l_0 + _S43 + h_r_0) + (h_dl_0 + 2.0f * h_d_0 + h_dr_0)) * 0.25f * _S37;
    var dxy_0 : f32 = (h_dr_0 - h_dl_0 - (h_ur_0 - h_ul_0)) * 0.25f * _S37;
    var sigma_g2_0 : f32 = 0.25f * (dxx_0 * dxx_0 + dyy_0 * dyy_0 + 2.0f * dxy_0 * dxy_0);
    var inv_n_0 : f32 = rsqrt_0(1.0f + hx_0 * hx_0 + hy_0 * hy_0);
    var _S44 : f32 = fullSz_1 / max(f32(u_ao_0.params_0.z), 1.0f);
    var _S45 : f32 = max(fullSz_1 / 1024.0f, 1.0f);
    var _S46 : f32 = max(p_f32_0(u32(6)), 12.0f) * _S45;
    var _S47 : f32 = clamp(p_f32_0(u32(1230)), 0.0f, 2.0f);
    var _S48 : f32 = clamp(p_f32_0(u32(1231)), 0.0f, 2.0f);
    var _S49 : f32 = fract(52.98291778564453125f * fract(0.06711056083440781f * gx_0 + 0.00583714991807938f * gy_0));
    var _S50 : f32 = min(_S45, 1.27999997138977051f);
    var _S51 : array<f32, i32(6)> = array<f32, i32(6)>( 1.35000002384185791f, 2.5f, 4.30000019073486328f, 6.80000019073486328f, 9.69999980926513672f, 12.5f );
    var _S52 : array<f32, i32(7)> = array<f32, i32(7)>( 6.5f, 11.0f, 17.0f, 26.0f, 40.0f, 62.0f, 96.0f );
    var _S53 : array<u32, i32(7)> = array<u32, i32(7)>( u32(0), u32(0), u32(0), u32(1), u32(1), u32(2), u32(3) );
    var _S54 : u32 = max(u_ao_0.params_0.w, u32(1));
    var inv_dirs_0 : f32 = 1.0f / f32(_S54);
    var d_0 : u32 = u32(0);
    var v_sum_0 : f32 = 0.0f;
    for(;;)
    {
        if(d_0 < _S54)
        {
        }
        else
        {
            break;
        }
        var ang_0 : f32 = 6.28318548202514648f * inv_dirs_0 * (f32(d_0) + _S49);
        var cd_0 : f32 = cos(ang_0);
        var sd_0 : f32 = sin(ang_0);
        var g_d_dir_0 : f32 = hx_0 * cd_0 + hy_0 * sd_0;
        var max_m_0 : f32 = max(0.0f, g_d_dir_0);
        var s_0 : u32 = u32(0);
        for(;;)
        {
            if(s_0 < u32(6))
            {
            }
            else
            {
                break;
            }
            var r_1 : f32 = _S51[s_0] * _S50;
            var w_fall_0 : f32 = clamp(1.0f - r_1 * r_1 / (_S46 * _S46), 0.0f, 1.0f);
            var hs_0 : f32 = sample_tile_h_off_0(_S28, _S29, cd_0 * r_1, sd_0 * r_1, _S27, wrap_1);
            var _S55 : f32 = max(max_m_0, _S47 * w_fall_0 * (hs_0 - hc_0) / max(r_1 * _S38, 0.00000999999974738f));
            var _S56 : u32 = s_0 + u32(1);
            max_m_0 = _S55;
            s_0 = _S56;
        }
        var max_m_1 : f32 = max_m_0;
        var s_1 : u32 = u32(0);
        for(;;)
        {
            if(s_1 < u32(7))
            {
            }
            else
            {
                break;
            }
            var r_2 : f32 = _S52[s_1] * _S45;
            if(r_2 <= (12.5f * _S50))
            {
                s_1 = s_1 + u32(1);
                continue;
            }
            if(r_2 > _S46)
            {
                break;
            }
            var w_fall_1 : f32 = clamp(1.0f - r_2 * r_2 / (_S46 * _S46), 0.0f, 1.0f);
            var _S57 : f32 = sample_coarse_max_0(gx_0 + cd_0 * r_2, gy_0 + sd_0 * r_2, fullSz_1, _S53[s_1]);
            max_m_1 = max(max_m_1, _S48 * w_fall_1 * (_S57 * _S44 - hc_0) / max(r_2 * _S38, 0.00000999999974738f));
            s_1 = s_1 + u32(1);
        }
        var inv_1m2_0 : f32 = 1.0f / (1.0f + max_m_1 * max_m_1);
        var v_sum_1 : f32 = v_sum_0 + max(inv_1m2_0 - g_d_dir_0 * (1.57079637050628662f - atan(max_m_1) - max_m_1 * inv_1m2_0), 0.0f);
        d_0 = d_0 + u32(1);
        v_sum_0 = v_sum_1;
    }
    outAoVar_0[idx_1] = pack2f16_0(vec2<f32>(clamp(v_sum_0 * inv_dirs_0 * inv_n_0 * (2.0f / (1.0f + inv_n_0)), 0.0f, 1.0f), sigma_g2_0));
    return;
}

