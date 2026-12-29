struct PackCfg_std140_0
{
    @align(16) origin_0 : vec4<i32>,
    @align(16) params_0 : vec4<u32>,
    @align(16) dstOrg_0 : vec4<u32>,
};

@binding(1) @group(0) var<uniform> u_pk_0 : PackCfg_std140_0;
@binding(2) @group(0) var<storage, read> tileH_0 : array<f32>;

@binding(3) @group(0) var<storage, read> tileAlbR0_0 : array<u32>;

@binding(4) @group(0) var<storage, read> tileAlbR1_0 : array<u32>;

@binding(5) @group(0) var<storage, read> tileExtra_0 : array<u32>;

struct PresetCore_std140_0
{
    @align(16) data_0 : array<vec4<f32>, i32(544)>,
};

@binding(0) @group(0) var<uniform> u_preset_0 : PresetCore_std140_0;
@binding(6) @group(0) var<storage, read> tileAoVar_0 : array<u32>;

@binding(7) @group(0) var<storage, read> coarseWeath_0 : array<vec2<u32>>;

@binding(8) @group(0) var<storage, read> u_ultraOt3_0 : array<f32>;

@binding(9) @group(0) var dstAlbedoRough_0 : texture_storage_2d<rgba8unorm, write>;

@binding(10) @group(0) var dstNormalAoHeight_0 : texture_storage_2d<rgba8unorm, write>;

fn unpack2f16_0( p_0 : u32) -> vec2<f32>
{
    return vec2<f32>((unpack2x16float(((p_0 & (u32(65535))))).x), (unpack2x16float(((((p_0 >> (u32(16)))) & (u32(65535))))).x));
}

fn p_f32_0( idx_0 : u32) -> f32
{
    return u_preset_0.data_0[(idx_0 >> (u32(2)))][(idx_0 & (u32(3)))];
}

fn pmod_i32_0( v_0 : i32,  p_1 : i32) -> i32
{
    var r_0 : i32 = v_0 % p_1;
    var _S1 : i32;
    if((r_0 < i32(0)))
    {
        _S1 = r_0 + p_1;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

fn km_coating_0( R_sub_0 : vec3<f32>,  Kc_0 : vec3<f32>,  Sc_0 : vec3<f32>,  dc_0 : f32) -> vec3<f32>
{
    var _S2 : f32 = max(dc_0, 0.0f);
    if((_S2 <= 9.9999997473787516e-06f))
    {
        return clamp(R_sub_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    var _S3 : vec3<f32> = max(Sc_0, vec3<f32>(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    const _S4 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    const _S5 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    var a_0 : vec3<f32> = _S4 + max(Kc_0, _S5) / _S3;
    var b_0 : vec3<f32> = sqrt(max(a_0 * a_0 - _S4, vec3<f32>(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    var ex_0 : vec3<f32> = exp(vec3<f32>(-2.0f) * b_0 * _S3 * vec3<f32>(_S2));
    var _S6 : vec3<f32> = max(_S4 - ex_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    var one_p_ex_0 : vec3<f32> = _S4 + ex_0;
    return clamp(((_S4 - R_sub_0 * a_0) * _S6 + R_sub_0 * b_0 * one_p_ex_0) / max((a_0 - R_sub_0) * _S6 + b_0 * one_p_ex_0, vec3<f32>(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S5, _S4);
}

fn lekner_dorf_wet_0( R_dry_0 : vec3<f32>,  W_in_0 : f32,  R_ext_0 : f32,  r_i_max_0 : f32,  kappa_w_0 : vec3<f32>,  h_film_0 : f32) -> vec3<f32>
{
    var W_0 : f32 = clamp(W_in_0, 0.0f, 1.0f);
    var r_i_0 : f32 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);
    const _S7 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S8 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    var R0_0 : vec3<f32> = clamp(R_dry_0, _S7, _S8);
    return clamp(vec3<f32>(((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0))) * R0_0 / max(_S8 - vec3<f32>(r_i_0) * R0_0, vec3<f32>(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(vec3<f32>(-2.0f) * max(kappa_w_0, _S7) * vec3<f32>(max(h_film_0, 0.0f)) * vec3<f32>(W_0)), _S7, R0_0);
}

fn cbrt_safe_0( x_0 : f32) -> f32
{
    var _S9 : f32;
    if((x_0 > 0.0f))
    {
        _S9 = pow(x_0, 0.3333333432674408f);
    }
    else
    {
        _S9 = 0.0f;
    }
    return _S9;
}

fn linear_to_oklab_0( rgb_in_0 : vec3<f32>) -> vec3<f32>
{
    var rgb_0 : vec3<f32> = clamp(rgb_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var _S10 : f32 = rgb_0.x;
    var _S11 : f32 = rgb_0.y;
    var _S12 : f32 = rgb_0.z;
    var l_0 : f32 = cbrt_safe_0(0.41222146153450012f * _S10 + 0.53633254766464233f * _S11 + 0.051445994526147842f * _S12);
    var m_0 : f32 = cbrt_safe_0(0.21190349757671356f * _S10 + 0.68069952726364136f * _S11 + 0.10739696025848389f * _S12);
    var s_0 : f32 = cbrt_safe_0(0.088302463293075562f * _S10 + 0.28171885013580322f * _S11 + 0.6299787163734436f * _S12);
    return vec3<f32>(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.0040720468387007713f * s_0, 1.9779984951019287f * l_0 - 2.4285922050476074f * m_0 + 0.45059370994567871f * s_0, 0.025904037058353424f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}

fn mat7_mul_core_0( base_0 : u32,  x_1 : ptr<function, array<f32, i32(7)>>,  y_0 : ptr<function, array<f32, i32(7)>>)
{
    var r_1 : u32 = u32(0);
    loop
    {
        if((r_1 < u32(7)))
        {
        }
        else
        {
            break;
        }
        var _S13 : u32 = base_0 + r_1 * u32(7);
        var c_0 : u32 = u32(0);
        var acc_0 : f32 = 0.0f;
        loop
        {
            if((c_0 < u32(7)))
            {
            }
            else
            {
                break;
            }
            var acc_1 : f32 = acc_0 + p_f32_0(_S13 + c_0) * (*x_1)[c_0];
            c_0 = c_0 + u32(1);
            acc_0 = acc_1;
        }
        (*y_0)[r_1] = acc_0;
        r_1 = r_1 + u32(1);
    }
    return;
}

fn mat7_mulT_core_0( base_1 : u32,  x_2 : ptr<function, array<f32, i32(7)>>,  y_1 : ptr<function, array<f32, i32(7)>>)
{
    var r_2 : u32 = u32(0);
    loop
    {
        if((r_2 < u32(7)))
        {
        }
        else
        {
            break;
        }
        var c_1 : u32 = u32(0);
        var acc_2 : f32 = 0.0f;
        loop
        {
            if((c_1 < u32(7)))
            {
            }
            else
            {
                break;
            }
            var acc_3 : f32 = acc_2 + p_f32_0(base_1 + c_1 * u32(7) + r_2) * (*x_2)[c_1];
            c_1 = c_1 + u32(1);
            acc_2 = acc_3;
        }
        (*y_1)[r_2] = acc_2;
        r_2 = r_2 + u32(1);
    }
    return;
}

fn gauss_cdf_f32_0( z_in_0 : f32) -> f32
{
    var z_0 : f32 = clamp(z_in_0, -8.0f, 8.0f);
    return 0.5f + 0.5f * tanh(z_0 * (0.79788458347320557f + 0.035677399486303329f * z_0 * z_0));
}

fn eval_ot_knot48_0( base_2 : u32,  u01_0 : f32) -> f32
{
    var t_0 : f32 = clamp(u01_0, 0.0f, 1.0f) * 47.0f;
    var _S14 : u32 = min(u32(floor(t_0)), u32(46));
    var _S15 : u32 = base_2 + _S14;
    return mix(p_f32_0(_S15), p_f32_0(_S15 + u32(1)), t_0 - f32(_S14));
}

fn mat7_mulT_ultra_0( base_3 : u32,  x_3 : ptr<function, array<f32, i32(7)>>,  y_2 : ptr<function, array<f32, i32(7)>>)
{
    var r_3 : u32 = u32(0);
    loop
    {
        if((r_3 < u32(7)))
        {
        }
        else
        {
            break;
        }
        var c_2 : u32 = u32(0);
        var acc_4 : f32 = 0.0f;
        loop
        {
            if((c_2 < u32(7)))
            {
            }
            else
            {
                break;
            }
            var acc_5 : f32 = acc_4 + u_ultraOt3_0[base_3 + c_2 * u32(7) + r_3] * (*x_3)[c_2];
            c_2 = c_2 + u32(1);
            acc_4 = acc_5;
        }
        (*y_2)[r_3] = acc_4;
        r_3 = r_3 + u32(1);
    }
    return;
}

fn eval_ot_knot64_ultra_0( base_4 : u32,  u01_1 : f32) -> f32
{
    var t_1 : f32 = clamp(u01_1, 0.0f, 1.0f) * 63.0f;
    var _S16 : u32 = min(u32(floor(t_1)), u32(62));
    var _S17 : u32 = base_4 + _S16;
    return mix(u_ultraOt3_0[_S17], u_ultraOt3_0[_S17 + u32(1)], t_1 - f32(_S16));
}

fn mat7_mul_ultra_0( base_5 : u32,  x_4 : ptr<function, array<f32, i32(7)>>,  y_3 : ptr<function, array<f32, i32(7)>>)
{
    var r_4 : u32 = u32(0);
    loop
    {
        if((r_4 < u32(7)))
        {
        }
        else
        {
            break;
        }
        var _S18 : u32 = base_5 + r_4 * u32(7);
        var c_3 : u32 = u32(0);
        var acc_6 : f32 = 0.0f;
        loop
        {
            if((c_3 < u32(7)))
            {
            }
            else
            {
                break;
            }
            var acc_7 : f32 = acc_6 + u_ultraOt3_0[_S18 + c_3] * (*x_4)[c_3];
            c_3 = c_3 + u32(1);
            acc_6 = acc_7;
        }
        (*y_3)[r_4] = acc_6;
        r_4 = r_4 + u32(1);
    }
    return;
}

fn oklab_to_linear_0( lab_0 : vec3<f32>) -> vec3<f32>
{
    var _S19 : f32 = lab_0.x;
    var _S20 : f32 = lab_0.y;
    var _S21 : f32 = lab_0.z;
    var l_1 : f32 = _S19 + 0.39633777737617493f * _S20 + 0.21580375730991364f * _S21;
    var m_1 : f32 = _S19 - 0.10556134581565857f * _S20 - 0.063854172825813293f * _S21;
    var s_1 : f32 = _S19 - 0.089484177529811859f * _S20 - 1.2914855480194092f * _S21;
    var l_2 : f32 = l_1 * l_1 * l_1;
    var m_2 : f32 = m_1 * m_1 * m_1;
    var s_2 : f32 = s_1 * s_1 * s_1;
    return clamp(vec3<f32>(4.0767416954040527f * l_2 - 3.3077116012573242f * m_2 + 0.23096993565559387f * s_2, -1.2684379816055298f * l_2 + 2.6097574234008789f * m_2 - 0.34131938219070435f * s_2, -0.0041960864327847958f * l_2 - 0.70341861248016357f * m_2 + 1.7076146602630615f * s_2), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
}

fn clamp_normal_disk_0( nxy_in_0 : vec2<f32>,  lim_0 : f32) -> vec2<f32>
{
    var l_3 : f32 = length(nxy_in_0);
    var _S22 : vec2<f32>;
    if((l_3 > lim_0))
    {
        _S22 = nxy_in_0 * vec2<f32>((lim_0 / max(l_3, 1.00000001168609742e-07f)));
    }
    else
    {
        _S22 = nxy_in_0;
    }
    return _S22;
}

struct PrePackPbr_0
{
     rho_phys_0 : vec3<f32>,
     rough_0 : f32,
     nxy_0 : vec2<f32>,
     V_sky_0 : f32,
     h_pack_0 : f32,
};

fn eval_prepack_texel_0( gid_xy_0 : vec2<u32>) -> PrePackPbr_0
{
    var sx_0 : u32;
    var srcStart_0 : u32 = u_pk_0.params_0.y;
    var tileW_0 : u32 = u32(u_pk_0.origin_0.z);
    var fullSzI_0 : i32 = u_pk_0.origin_0.w;
    var fullSz_0 : f32 = f32(fullSzI_0);
    var wrap_0 : bool;
    if(srcStart_0 == u32(0))
    {
        wrap_0 = (u_pk_0.params_0.x) == tileW_0;
    }
    else
    {
        wrap_0 = false;
    }
    var tx_0 : u32 = srcStart_0 + gid_xy_0.x;
    var ty_0 : u32 = srcStart_0 + gid_xy_0.y;
    var _S23 : u32 = ty_0 * tileW_0;
    var idx_1 : u32 = _S23 + tx_0;
    var hc_0 : f32 = tileH_0[idx_1];
    var ar0_0 : vec2<f32> = unpack2f16_0(tileAlbR0_0[idx_1]);
    var ar1_0 : vec2<f32> = unpack2f16_0(tileAlbR1_0[idx_1]);
    var ext_0 : vec2<f32> = unpack2f16_0(tileExtra_0[idx_1]);
    var xm_0 : u32;
    if(wrap_0)
    {
        var _S24 : u32 = (tx_0 + tileW_0 - u32(1)) % tileW_0;
        xm_0 = _S24;
    }
    else
    {
        xm_0 = tx_0 - u32(1);
    }
    var xp_0 : u32;
    if(wrap_0)
    {
        var _S25 : u32 = (tx_0 + u32(1)) % tileW_0;
        xp_0 = _S25;
    }
    else
    {
        xp_0 = tx_0 + u32(1);
    }
    var ym_0 : u32;
    if(wrap_0)
    {
        var _S26 : u32 = (ty_0 + tileW_0 - u32(1)) % tileW_0;
        ym_0 = _S26;
    }
    else
    {
        ym_0 = ty_0 - u32(1);
    }
    var yp_0 : u32;
    if(wrap_0)
    {
        var _S27 : u32 = (ty_0 + u32(1)) % tileW_0;
        yp_0 = _S27;
    }
    else
    {
        yp_0 = ty_0 + u32(1);
    }
    var _S28 : u32 = ym_0 * tileW_0;
    var _S29 : u32 = yp_0 * tileW_0;
    var _S30 : f32 = max(p_f32_0(u32(5)), 0.004999999888241291f);
    var _S31 : f32 = 3.0f * tileH_0[_S28 + xp_0];
    var _S32 : f32 = 3.0f * tileH_0[_S29 + xp_0];
    var _S33 : f32 = 3.0f * tileH_0[_S28 + xm_0];
    var _S34 : f32 = 3.0f * tileH_0[_S29 + xm_0];
    var nz_floor_0 : f32 = clamp(p_f32_0(u32(1226)), 0.2800000011920929f, 0.94999998807907104f);
    var n_vec_0 : vec3<f32> = normalize(vec3<f32>(- ((_S31 + 10.0f * tileH_0[_S23 + xp_0] + _S32 - (_S33 + 10.0f * tileH_0[_S23 + xm_0] + _S34)) * 0.03125f * _S30), (_S34 + 10.0f * tileH_0[_S29 + tx_0] + _S32 - (_S33 + 10.0f * tileH_0[_S28 + tx_0] + _S31)) * 0.03125f * _S30, max(1.0f, nz_floor_0)));
    var _S35 : f32 = max(p_f32_0(u32(1229)), 0.004999999888241291f);
    var _S36 : f32 = 1.0f / (2.0f * _S35 * _S35);
    const _S37 : vec2<f32> = vec2<f32>(0.0f, 0.0f);
    var oy_0 : i32 = i32(-1);
    var v_num_0 : vec2<f32> = _S37;
    var v_den_0 : f32 = 0.0f;
    loop
    {
        if((oy_0 <= i32(1)))
        {
        }
        else
        {
            break;
        }
        if(wrap_0)
        {
            var _S38 : u32 = (ty_0 + tileW_0 + u32(oy_0)) % tileW_0;
            xm_0 = _S38;
        }
        else
        {
            xm_0 = u32(i32(ty_0) + oy_0);
        }
        var ox_0 : i32 = i32(-1);
        loop
        {
            if((ox_0 <= i32(1)))
            {
            }
            else
            {
                break;
            }
            if(wrap_0)
            {
                var _S39 : u32 = (tx_0 + tileW_0 + u32(ox_0)) % tileW_0;
                sx_0 = _S39;
            }
            else
            {
                sx_0 = u32(i32(tx_0) + ox_0);
            }
            var sIdx_0 : u32 = xm_0 * tileW_0 + sx_0;
            var dh_0 : f32 = tileH_0[sIdx_0] - hc_0;
            var w_b_0 : f32 = exp(- (dh_0 * dh_0) * _S36);
            var v_num_1 : vec2<f32> = v_num_0 + vec2<f32>(w_b_0) * unpack2f16_0(tileAoVar_0[sIdx_0]);
            var v_den_1 : f32 = v_den_0 + w_b_0;
            ox_0 = ox_0 + i32(1);
            v_num_0 = v_num_1;
            v_den_0 = v_den_1;
        }
        oy_0 = oy_0 + i32(1);
    }
    var ao_bilat_0 : vec2<f32> = v_num_0 / vec2<f32>(max(v_den_0, 9.99999997475242708e-07f));
    var V_sky_1 : f32 = clamp(ao_bilat_0.x * (1.0f - clamp(p_f32_0(u32(1225)), 0.0f, 1.0f) * ext_0.x), 0.0f, 1.0f);
    var cW_0 : u32 = u_pk_0.params_0.z;
    var cm_0 : u32 = cW_0 - u32(1);
    var gx_0 : i32 = pmod_i32_0(u_pk_0.origin_0.x + i32(tx_0), fullSzI_0);
    var gy_0 : i32 = pmod_i32_0(u_pk_0.origin_0.y + i32(ty_0), fullSzI_0);
    var _S40 : f32 = f32(cW_0);
    var fx_0 : f32 = (f32(gx_0) + 0.5f) / fullSz_0 * _S40 - 0.5f;
    var fy_0 : f32 = (f32(gy_0) + 0.5f) / fullSz_0 * _S40 - 0.5f;
    var _S41 : f32 = floor(fx_0);
    var _S42 : i32 = i32(cW_0);
    var _S43 : i32 = pmod_i32_0(i32(_S41), _S42);
    var cx0_0 : u32 = u32(_S43);
    var _S44 : f32 = floor(fy_0);
    var _S45 : i32 = pmod_i32_0(i32(_S44), _S42);
    var cy0_0 : u32 = u32(_S45);
    var cx1_0 : u32 = ((cx0_0 + u32(1)) & (cm_0));
    var _S46 : u32 = cy0_0 * cW_0;
    var s00_0 : vec2<u32> = coarseWeath_0[_S46 + cx0_0];
    var s10_0 : vec2<u32> = coarseWeath_0[_S46 + cx1_0];
    var _S47 : u32 = (((cy0_0 + u32(1)) & (cm_0))) * cW_0;
    var s01_0 : vec2<u32> = coarseWeath_0[_S47 + cx0_0];
    var s11_0 : vec2<u32> = coarseWeath_0[_S47 + cx1_0];
    var _S48 : vec2<f32> = vec2<f32>((fx_0 - _S41));
    var _S49 : vec2<f32> = vec2<f32>((fy_0 - _S44));
    var wc_0 : vec2<f32> = mix(mix(unpack2f16_0(s00_0.x), unpack2f16_0(s10_0.x), _S48), mix(unpack2f16_0(s01_0.x), unpack2f16_0(s11_0.x), _S48), _S49);
    const _S50 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S51 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    var coat_d_0 : f32 = max(p_f32_0(u32(1214)), 0.0f) * clamp(0.44999998807907104f * wc_0.y + 0.55000001192092896f * mix(mix(unpack2f16_0(s00_0.y), unpack2f16_0(s10_0.y), _S48), mix(unpack2f16_0(s01_0.y), unpack2f16_0(s11_0.y), _S48), _S49).x, 0.0f, 1.0f);
    var W_loc_0 : f32 = clamp(p_f32_0(u32(8)) * (0.64999997615814209f + 0.34999999403953552f * wc_0.x + 0.25f * ext_0.y), 0.0f, 1.0f);
    var rho_phys_1 : vec3<f32> = lekner_dorf_wet_0(km_coating_0(clamp(vec3<f32>(ar0_0.x, ar0_0.y, ar1_0.x), _S50, _S51), vec3<f32>(p_f32_0(u32(1208)), p_f32_0(u32(1209)), p_f32_0(u32(1210))), vec3<f32>(p_f32_0(u32(1211)), p_f32_0(u32(1212)), p_f32_0(u32(1213))), coat_d_0), W_loc_0, p_f32_0(u32(1216)), p_f32_0(u32(1217)), vec3<f32>(p_f32_0(u32(1218)), p_f32_0(u32(1219)), p_f32_0(u32(1220))), p_f32_0(u32(9)));
    var _S52 : f32 = ar1_0.y;
    var r0_base_0 : f32 = clamp(_S52 + coat_d_0 * (p_f32_0(u32(1215)) - _S52), 0.045000001788139343f, 0.98000001907348633f);
    var alpha0_0 : f32 = r0_base_0 * r0_base_0;
    var rough_1 : f32 = clamp(sqrt(sqrt(clamp(alpha0_0 * alpha0_0 + 2.0f * max(p_f32_0(u32(1224)), 0.0f) * max(ao_bilat_0.y, 0.0f), 4.10062511946307495e-06f, 0.96059608459472656f))), 0.045000001788139343f, 0.98000001907348633f);
    var men_lvl_0 : f32 = clamp(p_f32_0(u32(1221)), 0.05000000074505806f, 1.0f);
    var men_raw_0 : f32 = smoothstep(men_lvl_0, max(min(men_lvl_0 + 0.15000000596046448f, 1.0f), men_lvl_0 + 9.9999997473787516e-05f), W_loc_0);
    if((men_lvl_0 < 0.99900001287460327f))
    {
        v_den_0 = men_raw_0;
    }
    else
    {
        if((W_loc_0 >= 1.0f))
        {
            v_den_0 = 1.0f;
        }
        else
        {
            v_den_0 = 0.0f;
        }
    }
    var men_w_0 : f32 = v_den_0 * p_f32_0(u32(1223));
    var rough_2 : f32 = mix(rough_1, clamp(p_f32_0(u32(1222)), 0.059999998658895493f, 0.30000001192092896f), men_w_0);
    var n_vec_1 : vec3<f32> = normalize(mix(n_vec_0, vec3<f32>(0.0f, 0.0f, 1.0f), vec3<f32>(men_w_0)));
    var _S53 : f32 = min(clamp(p_f32_0(u32(1453)), 0.25f, 0.95999997854232788f), 0.95999997854232788f);
    var rough_3 : f32;
    var V_sky_2 : f32;
    var n_vec_2 : vec3<f32>;
    var rho_phys_2 : vec3<f32>;
    if(((p_f32_0(u32(12))) > 0.5f))
    {
        var lab0_0 : vec3<f32> = linear_to_oklab_0(rho_phys_1);
        var _S54 : array<f32, i32(7)> = array<f32, i32(7)>( lab0_0.x, lab0_0.y, lab0_0.z, n_vec_1.x, n_vec_1.y, rough_2, V_sky_1 );
        var xc_0 : array<f32, i32(7)>;
        sx_0 = u32(0);
        loop
        {
            if((sx_0 < u32(7)))
            {
            }
            else
            {
                break;
            }
            xc_0[sx_0] = _S54[sx_0] - p_f32_0(u32(1232) + sx_0);
            sx_0 = sx_0 + u32(1);
        }
        var z_1 : array<f32, i32(7)>;
        mat7_mul_core_0(u32(1248), &(xc_0), &(z_1));
        var w_ot1_0 : f32 = clamp(p_f32_0(u32(1246)), 0.0f, 1.0f);
        var w_ot2_0 : f32 = clamp(p_f32_0(u32(1247)), 0.0f, 1.0f);
        var d_0 : u32;
        if((w_ot1_0 > 0.0010000000474974513f))
        {
            var s1_0 : array<f32, i32(7)>;
            mat7_mulT_core_0(u32(1346), &(z_1), &(s1_0));
            var s1m_0 : array<f32, i32(7)>;
            d_0 = u32(0);
            loop
            {
                if((d_0 < u32(7)))
                {
                }
                else
                {
                    break;
                }
                s1m_0[d_0] = mix(s1_0[d_0], eval_ot_knot48_0(u32(1456) + d_0 * u32(48), gauss_cdf_f32_0(s1_0[d_0])), w_ot1_0);
                d_0 = d_0 + u32(1);
            }
            mat7_mul_core_0(u32(1346), &(s1m_0), &(z_1));
        }
        if((w_ot2_0 > 0.0010000000474974513f))
        {
            var s2_0 : array<f32, i32(7)>;
            mat7_mulT_core_0(u32(1395), &(z_1), &(s2_0));
            var s2m_0 : array<f32, i32(7)>;
            d_0 = u32(0);
            loop
            {
                if((d_0 < u32(7)))
                {
                }
                else
                {
                    break;
                }
                s2m_0[d_0] = mix(s2_0[d_0], eval_ot_knot48_0(u32(1792) + d_0 * u32(48), gauss_cdf_f32_0(s2_0[d_0])), w_ot2_0);
                d_0 = d_0 + u32(1);
            }
            mat7_mul_core_0(u32(1395), &(s2m_0), &(z_1));
        }
        var w_ot3_0 : f32 = clamp(p_f32_0(u32(2149)), 0.0f, 1.0f);
        if((u_pk_0.params_0.w) != u32(0))
        {
            wrap_0 = (w_ot3_0 > 0.0010000000474974513f);
        }
        else
        {
            wrap_0 = false;
        }
        if(wrap_0)
        {
            var s3_0 : array<f32, i32(7)>;
            mat7_mulT_ultra_0(u32(0), &(z_1), &(s3_0));
            var s3m_0 : array<f32, i32(7)>;
            d_0 = u32(0);
            loop
            {
                if((d_0 < u32(7)))
                {
                }
                else
                {
                    break;
                }
                s3m_0[d_0] = mix(s3_0[d_0], eval_ot_knot64_ultra_0(u32(49) + d_0 * u32(64), gauss_cdf_f32_0(s3_0[d_0])), w_ot3_0);
                d_0 = d_0 + u32(1);
            }
            mat7_mul_ultra_0(u32(0), &(s3m_0), &(z_1));
        }
        var cal_0 : array<f32, i32(7)>;
        mat7_mul_core_0(u32(1297), &(z_1), &(cal_0));
        var xo_0 : array<f32, i32(7)>;
        sx_0 = u32(0);
        loop
        {
            if((sx_0 < u32(7)))
            {
            }
            else
            {
                break;
            }
            xo_0[sx_0] = p_f32_0(u32(1239) + sx_0) + cal_0[sx_0];
            sx_0 = sx_0 + u32(1);
        }
        var _S55 : f32 = min(p_f32_0(u32(1452)), 0.40000000596046448f);
        var _S56 : vec3<f32> = oklab_to_linear_0(vec3<f32>(clamp(xo_0[i32(0)], max(p_f32_0(u32(1444)), 0.0f), min(p_f32_0(u32(1451)), 1.0f)), clamp(xo_0[i32(1)], max(p_f32_0(u32(1445)), -0.40000000596046448f), _S55), clamp(xo_0[i32(2)], max(p_f32_0(u32(1446)), -0.40000000596046448f), _S55)));
        var nxy_ot_0 : vec2<f32> = clamp_normal_disk_0(vec2<f32>(xo_0[i32(3)], xo_0[i32(4)]), _S53);
        var _S57 : f32 = clamp(xo_0[i32(5)], max(p_f32_0(u32(1449)), 0.045000001788139343f), min(p_f32_0(u32(1454)), 0.98000001907348633f));
        var _S58 : f32 = clamp(xo_0[i32(6)], max(p_f32_0(u32(1450)), 0.0f), min(p_f32_0(u32(1455)), 1.0f));
        n_vec_2 = normalize(vec3<f32>(nxy_ot_0.x, nxy_ot_0.y, sqrt(max(1.0f - dot(nxy_ot_0, nxy_ot_0), nz_floor_0 * nz_floor_0))));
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
    var nxy_safe_0 : vec2<f32> = clamp_normal_disk_0(n_vec_2.xy, 0.95999997854232788f);
    var h_pack_1 : f32 = clamp(p_f32_0(u32(1227)) + hc_0 / max(max(p_f32_0(u32(2151)), 0.05000000074505806f) * fullSz_0, 1.0f) * max(p_f32_0(u32(1228)), 0.05000000074505806f), 0.0f, 1.0f);
    var res_0 : PrePackPbr_0;
    res_0.rho_phys_0 = clamp(rho_phys_2, _S50, _S51);
    res_0.rough_0 = rough_3;
    res_0.nxy_0 = nxy_safe_0;
    res_0.V_sky_0 = V_sky_2;
    res_0.h_pack_0 = h_pack_1;
    return res_0;
}

fn pack_multibounce_cavity_0( rho_in_0 : vec3<f32>,  v_in_0 : f32,  beta_in_0 : f32) -> vec4<f32>
{
    const _S59 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S60 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    var rho_0 : vec3<f32> = clamp(rho_in_0, _S59, _S60);
    var V_0 : f32 = clamp(v_in_0, 0.0f, 1.0f);
    var beta_0 : f32 = clamp(beta_in_0, 0.0f, 0.98000001907348633f);
    if(V_0 == 0.0f)
    {
        return vec4<f32>(rho_0, 0.0f);
    }
    var occ_0 : f32 = (1.0f - V_0) * beta_0;
    var _S61 : f32 = max(1.0f - max(rho_0.x, max(rho_0.y, rho_0.z)) * occ_0, V_0);
    return vec4<f32>(clamp(rho_0 * (vec3<f32>(_S61) / max(_S60 - rho_0 * vec3<f32>(occ_0), vec3<f32>(V_0, V_0, V_0))), _S59, rho_0), clamp(V_0 / _S61, V_0, 1.0f));
}

fn linear_to_srgb_0( c_in_0 : vec3<f32>) -> vec3<f32>
{
    var c_4 : vec3<f32> = clamp(c_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_0 : vec3<f32> = vec3<f32>(1.0549999475479126f) * pow(max(c_4, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - vec3<f32>(0.054999999701976776f);
    var lo_0 : vec3<f32> = c_4 * vec3<f32>(12.920000076293945f);
    var _S62 : f32;
    if(((c_4.x) <= 0.0031308000907301903f))
    {
        _S62 = lo_0.x;
    }
    else
    {
        _S62 = hi_0.x;
    }
    var _S63 : f32;
    if(((c_4.y) <= 0.0031308000907301903f))
    {
        _S63 = lo_0.y;
    }
    else
    {
        _S63 = hi_0.y;
    }
    var _S64 : f32;
    if(((c_4.z) <= 0.0031308000907301903f))
    {
        _S64 = lo_0.z;
    }
    else
    {
        _S64 = hi_0.z;
    }
    return vec3<f32>(_S62, _S63, _S64);
}

@compute
@workgroup_size(8, 8, 1)
fn cs_optics_ot_pack(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var outW_0 : u32 = u_pk_0.params_0.x;
    var _S65 : u32 = gid_0.x;
    var _S66 : bool;
    if((_S65 >= outW_0))
    {
        _S66 = true;
    }
    else
    {
        _S66 = ((gid_0.y) >= outW_0);
    }
    if(_S66)
    {
        return;
    }
    var pp_0 : PrePackPbr_0 = eval_prepack_texel_0(gid_0.xy);
    var packed_cav_0 : vec4<f32> = pack_multibounce_cavity_0(pp_0.rho_phys_0, pp_0.V_sky_0, p_f32_0(u32(7)));
    var dstCoord_0 : vec2<u32> = vec2<u32>(u_pk_0.dstOrg_0.x + _S65, u_pk_0.dstOrg_0.y + gid_0.y);
    textureStore((dstAlbedoRough_0), (dstCoord_0), (vec4<f32>(linear_to_srgb_0(packed_cav_0.xyz), pp_0.rough_0)));
    textureStore((dstNormalAoHeight_0), (dstCoord_0), (vec4<f32>(0.5f + 0.5f * pp_0.nxy_0.x, 0.5f + 0.5f * pp_0.nxy_0.y, packed_cav_0.w, pp_0.h_pack_0)));
    return;
}

