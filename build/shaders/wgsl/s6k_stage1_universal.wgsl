struct TileCfg_std140_0
{
    @align(16) origin_0 : vec4<i32>,
    @align(16) flags_0 : vec4<u32>,
};

@binding(1) @group(0) var<uniform> u_tile_0 : TileCfg_std140_0;
struct PresetCore_std140_0
{
    @align(16) data_0 : array<vec4<f32>, i32(544)>,
};

@binding(0) @group(0) var<uniform> u_preset_0 : PresetCore_std140_0;
@binding(2) @group(0) var<storage, read> u_ultra_0 : array<f32>;

@binding(3) @group(0) var<storage, read_write> outH_0 : array<f32>;

@binding(4) @group(0) var<storage, read_write> outAlbR0_0 : array<u32>;

@binding(5) @group(0) var<storage, read_write> outAlbR1_0 : array<u32>;

@binding(6) @group(0) var<storage, read_write> outExtra_0 : array<u32>;

fn p_f32_0( idx_0 : u32) -> f32
{
    return u_preset_0.data_0[(idx_0 >> (u32(2)))][(idx_0 & (u32(3)))];
}

fn pmod_i32_0( v_0 : i32,  p_0 : i32) -> i32
{
    var r_0 : i32 = v_0 % p_0;
    var _S1 : i32;
    if((r_0 < i32(0)))
    {
        _S1 = r_0 + p_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

fn p_lat_0( k_0 : u32) -> vec4<i32>
{
    return vec4<i32>(i32(round(u_preset_0.data_0[u32(4) + k_0].x)), i32(round(u_preset_0.data_0[u32(4) + k_0].y)), i32(round(u_preset_0.data_0[u32(4) + k_0].z)), i32(round(u_preset_0.data_0[u32(4) + k_0].w)));
}

struct LatCoord_0
{
     cell_0 : vec2<i32>,
     frac_0 : vec2<f32>,
};

fn eval_lat_coord_0( uv_0 : vec2<f32>,  M_0 : vec4<i32>) -> LatCoord_0
{
    var _S2 : i32 = M_0.x;
    var _S3 : i32 = M_0.y;
    var _S4 : i32 = M_0.z;
    var _S5 : i32 = M_0.w;
    var _S6 : f32 = uv_0.x;
    var ui_0 : f32 = floor(_S6);
    var _S7 : f32 = uv_0.y;
    var vi_0 : f32 = floor(_S7);
    var uf_0 : f32 = _S6 - ui_0;
    var vf_0 : f32 = _S7 - vi_0;
    var rfx_0 : f32 = uf_0 * f32(_S2) + vf_0 * f32(_S3);
    var rfy_0 : f32 = uf_0 * f32(_S4) + vf_0 * f32(_S5);
    var fx0_0 : f32 = floor(rfx_0);
    var fy0_0 : f32 = floor(rfy_0);
    var outC_0 : LatCoord_0;
    var _S8 : i32 = i32(ui_0);
    var _S9 : i32 = i32(vi_0);
    outC_0.cell_0 = vec2<i32>(_S8 * _S2 + _S9 * _S3 + i32(fx0_0), _S8 * _S4 + _S9 * _S5 + i32(fy0_0));
    outC_0.frac_0 = vec2<f32>(rfx_0 - fx0_0, rfy_0 - fy0_0);
    return outC_0;
}

fn pcg_u32_0( v_in_0 : u32) -> u32
{
    var h_0 : u32 = ((v_in_0 ^ (((v_in_0 >> (u32(16))))))) * u32(2146121005);
    var h_1 : u32 = ((h_0 ^ (((h_0 >> (u32(15))))))) * u32(2221713035);
    return (h_1 ^ (((h_1 >> (u32(16))))));
}

fn hash2_u32_0( x_0 : u32,  y_0 : u32,  seed_0 : u32) -> vec2<f32>
{
    var h0_0 : u32 = pcg_u32_0(((((x_0 * u32(2654435761)) ^ ((y_0 * u32(2246822519))))) ^ ((seed_0 * u32(3266489917)))));
    return vec2<f32>(f32(h0_0), f32(pcg_u32_0(h0_0 * u32(668265261) + u32(374761393)))) * vec2<f32>(2.32830643653869629e-10f);
}

fn hash_adj_t2_0( k_1 : vec2<i32>,  M_1 : vec4<i32>,  seed_1 : u32,  unbounded_0 : u32) -> vec2<f32>
{
    if(unbounded_0 != u32(0))
    {
        return hash2_u32_0(u32(k_1.x + i32(1048576)), u32(k_1.y + i32(1048576)), seed_1);
    }
    var _S10 : i32 = M_1.x;
    var _S11 : i32 = M_1.w;
    var _S12 : i32 = M_1.y;
    var _S13 : i32 = M_1.z;
    var _S14 : i32 = max(abs(_S10 * _S11 - _S12 * _S13), i32(1));
    var _S15 : i32 = k_1.x;
    var _S16 : i32 = k_1.y;
    var _S17 : i32 = pmod_i32_0(_S11 * _S15 - _S12 * _S16, _S14);
    var qx_0 : u32 = u32(_S17);
    var _S18 : i32 = pmod_i32_0(- _S13 * _S15 + _S10 * _S16, _S14);
    return hash2_u32_0(qx_0, u32(_S18), seed_1);
}

fn t2_noise_grad_0( uv_1 : vec2<f32>,  M_2 : vec4<i32>,  seed_2 : u32,  unbounded_1 : u32) -> vec3<f32>
{
    var _S19 : f32 = f32(M_2.x);
    var _S20 : f32 = f32(M_2.y);
    var _S21 : f32 = f32(M_2.z);
    var _S22 : f32 = f32(M_2.w);
    var lc_0 : LatCoord_0 = eval_lat_coord_0(uv_1, M_2);
    var ix_0 : i32 = lc_0.cell_0.x;
    var iy_0 : i32 = lc_0.cell_0.y;
    var fx_0 : f32 = lc_0.frac_0.x;
    var fy_0 : f32 = lc_0.frac_0.y;
    var ux_0 : f32 = fx_0 * fx_0 * fx_0 * (fx_0 * (fx_0 * 6.0f - 15.0f) + 10.0f);
    var uy_0 : f32 = fy_0 * fy_0 * fy_0 * (fy_0 * (fy_0 * 6.0f - 15.0f) + 10.0f);
    var _S23 : f32 = fx_0 - 1.0f;
    var dux_0 : f32 = 30.0f * fx_0 * fx_0 * _S23 * _S23;
    var _S24 : f32 = fy_0 - 1.0f;
    var duy_0 : f32 = 30.0f * fy_0 * fy_0 * _S24 * _S24;
    var _S25 : vec2<f32> = hash_adj_t2_0(vec2<i32>(ix_0, iy_0), M_2, seed_2, unbounded_1);
    var a_0 : f32 = _S25.x;
    var _S26 : i32 = ix_0 + i32(1);
    var _S27 : vec2<f32> = hash_adj_t2_0(vec2<i32>(_S26, iy_0), M_2, seed_2, unbounded_1);
    var b_0 : f32 = _S27.x;
    var _S28 : i32 = iy_0 + i32(1);
    var _S29 : vec2<f32> = hash_adj_t2_0(vec2<i32>(ix_0, _S28), M_2, seed_2, unbounded_1);
    var c_0 : f32 = _S29.x;
    var _S30 : vec2<f32> = hash_adj_t2_0(vec2<i32>(_S26, _S28), M_2, seed_2, unbounded_1);
    var k1_0 : f32 = a_0 - b_0 - c_0 + _S30.x;
    var _S31 : f32 = b_0 - a_0;
    var _S32 : f32 = c_0 - a_0;
    var _S33 : f32 = k1_0 * ux_0;
    var drx_0 : f32 = (_S31 + k1_0 * uy_0) * dux_0 * 2.0f;
    var dry_0 : f32 = (_S32 + _S33) * duy_0 * 2.0f;
    return vec3<f32>((a_0 + _S31 * ux_0 + _S32 * uy_0 + _S33 * uy_0) * 2.0f - 1.0f, drx_0 * _S19 + dry_0 * _S21, drx_0 * _S20 + dry_0 * _S22);
}

fn grad_dot_t2_0( cell_1 : vec2<i32>,  d_0 : vec2<f32>,  M_3 : vec4<i32>,  seed_3 : u32,  unbounded_2 : u32) -> f32
{
    var _S34 : vec2<f32> = hash_adj_t2_0(cell_1, M_3, seed_3, unbounded_2);
    var ang_0 : f32 = _S34.x * 6.2831854820251465f;
    return cos(ang_0) * d_0.x + sin(ang_0) * d_0.y;
}

fn t2_pnoise_0( uv_2 : vec2<f32>,  M_4 : vec4<i32>,  seed_4 : u32,  unbounded_3 : u32) -> f32
{
    var lc_1 : LatCoord_0 = eval_lat_coord_0(uv_2, M_4);
    var fx_1 : f32 = lc_1.frac_0.x;
    var fy_1 : f32 = lc_1.frac_0.y;
    var ux_1 : f32 = fx_1 * fx_1 * fx_1 * (fx_1 * (fx_1 * 6.0f - 15.0f) + 10.0f);
    var uy_1 : f32 = fy_1 * fy_1 * fy_1 * (fy_1 * (fy_1 * 6.0f - 15.0f) + 10.0f);
    var g0_0 : f32 = grad_dot_t2_0(lc_1.cell_0, lc_1.frac_0, M_4, seed_4, unbounded_3);
    var g1_0 : f32 = grad_dot_t2_0(lc_1.cell_0 + vec2<i32>(i32(1), i32(0)), lc_1.frac_0 - vec2<f32>(1.0f, 0.0f), M_4, seed_4, unbounded_3);
    var g2_0 : f32 = grad_dot_t2_0(lc_1.cell_0 + vec2<i32>(i32(0), i32(1)), lc_1.frac_0 - vec2<f32>(0.0f, 1.0f), M_4, seed_4, unbounded_3);
    var g3_0 : f32 = grad_dot_t2_0(lc_1.cell_0 + vec2<i32>(i32(1), i32(1)), lc_1.frac_0 - vec2<f32>(1.0f, 1.0f), M_4, seed_4, unbounded_3);
    return mix(mix(g0_0, g1_0, ux_1), mix(g2_0, g3_0, ux_1), uy_1) * 1.4142135381698608f;
}

fn hash4_u32_0( x_1 : u32,  y_1 : u32,  seed_5 : u32) -> vec4<f32>
{
    var h0_1 : u32 = pcg_u32_0(((((x_1 * u32(2654435761)) ^ ((y_1 * u32(2246822519))))) ^ ((seed_5 * u32(3266489917)))));
    var h1_0 : u32 = pcg_u32_0(h0_1 * u32(668265261) + u32(374761393));
    var h2_0 : u32 = pcg_u32_0(h1_0 * u32(2654435761) + u32(2246822507));
    return vec4<f32>(f32(h0_1), f32(h1_0), f32(h2_0), f32(pcg_u32_0(h2_0 * u32(3266489917) + u32(668265261)))) * vec4<f32>(2.32830643653869629e-10f);
}

fn hash4_adj_t2_0( k_2 : vec2<i32>,  M_5 : vec4<i32>,  seed_6 : u32,  unbounded_4 : u32) -> vec4<f32>
{
    if(unbounded_4 != u32(0))
    {
        return hash4_u32_0(u32(k_2.x + i32(1048576)), u32(k_2.y + i32(1048576)), seed_6);
    }
    var _S35 : i32 = M_5.x;
    var _S36 : i32 = M_5.w;
    var _S37 : i32 = M_5.y;
    var _S38 : i32 = M_5.z;
    var _S39 : i32 = max(abs(_S35 * _S36 - _S37 * _S38), i32(1));
    var _S40 : i32 = k_2.x;
    var _S41 : i32 = k_2.y;
    var _S42 : i32 = pmod_i32_0(_S36 * _S40 - _S37 * _S41, _S39);
    var qx_1 : u32 = u32(_S42);
    var _S43 : i32 = pmod_i32_0(- _S38 * _S40 + _S35 * _S41, _S39);
    return hash4_u32_0(qx_1, u32(_S43), seed_6);
}

fn quintic_smooth_0( t_in_0 : f32) -> f32
{
    var t_0 : f32 = clamp(t_in_0, 0.0f, 1.0f);
    return t_0 * t_0 * t_0 * (t_0 * (t_0 * 6.0f - 15.0f) + 10.0f);
}

fn aa_step_0( d_1 : f32,  delta_aa_0 : f32) -> f32
{
    return quintic_smooth_0(0.5f + d_1 / max(delta_aa_0, 1.00000001168609742e-07f));
}

fn cbrt_safe_0( x_2 : f32) -> f32
{
    var _S44 : f32;
    if((x_2 > 0.0f))
    {
        _S44 = pow(x_2, 0.3333333432674408f);
    }
    else
    {
        _S44 = 0.0f;
    }
    return _S44;
}

fn linear_to_oklab_0( rgb_in_0 : vec3<f32>) -> vec3<f32>
{
    var rgb_0 : vec3<f32> = clamp(rgb_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var _S45 : f32 = rgb_0.x;
    var _S46 : f32 = rgb_0.y;
    var _S47 : f32 = rgb_0.z;
    var l_0 : f32 = cbrt_safe_0(0.41222146153450012f * _S45 + 0.53633254766464233f * _S46 + 0.051445994526147842f * _S47);
    var m_0 : f32 = cbrt_safe_0(0.21190349757671356f * _S45 + 0.68069952726364136f * _S46 + 0.10739696025848389f * _S47);
    var s_0 : f32 = cbrt_safe_0(0.088302463293075562f * _S45 + 0.28171885013580322f * _S46 + 0.6299787163734436f * _S47);
    return vec3<f32>(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.0040720468387007713f * s_0, 1.9779984951019287f * l_0 - 2.4285922050476074f * m_0 + 0.45059370994567871f * s_0, 0.025904037058353424f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}

fn nyq_w_0( freq_0 : f32,  fullSz_0 : f32) -> f32
{
    var _S48 : f32 = max(fullSz_0, 1.0f);
    return 1.0f - smoothstep(0.23999999463558197f * _S48, 0.46000000834465027f * _S48, freq_0);
}

fn gcd_i32_0( a_in_0 : i32,  b_in_0 : i32) -> i32
{
    var _S49 : i32 = abs(a_in_0);
    var b_1 : i32 = abs(b_in_0);
    var a_1 : i32 = _S49;
    var it_0 : u32 = u32(0);
    loop
    {
        if((it_0 < u32(12)))
        {
        }
        else
        {
            break;
        }
        if(b_1 == i32(0))
        {
            break;
        }
        var t_1 : i32 = a_1 % b_1;
        var _S50 : u32 = it_0 + u32(1);
        a_1 = b_1;
        b_1 = t_1;
        it_0 = _S50;
    }
    return max(a_1, i32(1));
}

fn safe_norm2_0( v_1 : vec2<f32>,  fallback_unit_0 : vec2<f32>) -> vec2<f32>
{
    var l2_0 : f32 = dot(v_1, v_1);
    var _S51 : vec2<f32>;
    if((l2_0 > 1.00000001335143196e-10f))
    {
        _S51 = v_1 * vec2<f32>(inverseSqrt(max(l2_0, 1.00000001335143196e-10f)));
    }
    else
    {
        _S51 = fallback_unit_0;
    }
    return _S51;
}

fn harmonic_wall_dist_0( u1_0 : f32,  u2_0 : f32) -> f32
{
    return u1_0 * u2_0 * inverseSqrt(u1_0 * u1_0 + u2_0 * u2_0 + 9.99999993922529029e-09f);
}

fn oklab_to_linear_0( lab_0 : vec3<f32>) -> vec3<f32>
{
    var _S52 : f32 = lab_0.x;
    var _S53 : f32 = lab_0.y;
    var _S54 : f32 = lab_0.z;
    var l_1 : f32 = _S52 + 0.39633777737617493f * _S53 + 0.21580375730991364f * _S54;
    var m_1 : f32 = _S52 - 0.10556134581565857f * _S53 - 0.063854172825813293f * _S54;
    var s_1 : f32 = _S52 - 0.089484177529811859f * _S53 - 1.2914855480194092f * _S54;
    var l_2 : f32 = l_1 * l_1 * l_1;
    var m_2 : f32 = m_1 * m_1 * m_1;
    var s_2 : f32 = s_1 * s_1 * s_1;
    return clamp(vec3<f32>(4.0767416954040527f * l_2 - 3.3077116012573242f * m_2 + 0.23096993565559387f * s_2, -1.2684379816055298f * l_2 + 2.6097574234008789f * m_2 - 0.34131938219070435f * s_2, -0.0041960864327847958f * l_2 - 0.70341861248016357f * m_2 + 1.7076146602630615f * s_2), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
}

struct ScafOut_0
{
     height_0 : f32,
     alb_lin_0 : vec3<f32>,
     rough_0 : f32,
     cav_hint_0 : f32,
     wet_hint_0 : f32,
     groove_mask_0 : f32,
     frac_mask_0 : f32,
};

fn eval_universal_stage1_0( uv_3 : vec2<f32>,  fullSz_1 : f32,  seedOff_0 : u32,  unb_0 : u32) -> ScafOut_0
{
    var h_acc_0 : f32;
    var rough_acc_0 : f32;
    var seed_7 : u32 = u32(max(p_f32_0(u32(2)), 1.0f)) + seedOff_0;
    var h_px_0 : f32 = 1.0f / fullSz_1;
    var aa_0 : f32 = 1.2000000476837158f * h_px_0;
    var n0_0 : vec3<f32> = t2_noise_grad_0(uv_3, p_lat_0(u32(0)), seed_7 + u32(11), unb_0);
    var n1_0 : vec3<f32> = t2_noise_grad_0(uv_3, p_lat_0(u32(1)), seed_7 + u32(29), unb_0);
    var n2_0 : vec3<f32> = t2_noise_grad_0(uv_3, p_lat_0(u32(2)), seed_7 + u32(53), unb_0);
    var _S55 : f32 = n0_0.x;
    var _S56 : f32 = n1_0.x;
    var _S57 : f32 = 0.11999999731779099f * n2_0.x;
    var warp_off_0 : vec2<f32> = vec2<f32>((p_f32_0(u32(10)) * 0.014999999664723873f)) * vec2<f32>(0.60000002384185791f * _S55 + 0.2800000011920929f * _S56 + _S57, 0.60000002384185791f * _S56 - 0.2800000011920929f * _S55 + _S57);
    var w_uv_0 : vec2<f32> = uv_3 + warp_off_0;
    var lab_acc_0 : vec3<f32> = vec3<f32>(p_f32_0(u32(576)), p_f32_0(u32(577)), p_f32_0(u32(578)));
    var rough_acc_1 : f32 = clamp(p_f32_0(u32(579)), 0.05000000074505806f, 0.98000001907348633f);
    var c_cos_0 : f32 = p_f32_0(u32(656));
    var c_sin_0 : f32 = p_f32_0(u32(657));
    var m3_0 : f32 = t2_pnoise_0(w_uv_0, p_lat_0(u32(3)), seed_7 + u32(101), unb_0);
    var _S58 : vec4<i32> = p_lat_0(u32(4));
    var _S59 : u32 = seed_7 + u32(137);
    var m4_0 : f32 = t2_pnoise_0(w_uv_0, _S58, _S59, unb_0);
    var m5_0 : f32 = t2_pnoise_0(w_uv_0, p_lat_0(u32(5)), seed_7 + u32(173), unb_0);
    var z_mac_0 : f32 = 0.5f * m3_0 + 0.31999999284744263f * m4_0 + 0.18000000715255737f * m5_0;
    var rid1_0 : f32 = 1.0f - abs(m4_0);
    var h_acc_1 : f32 = p_f32_0(u32(572)) * z_mac_0 + p_f32_0(u32(573)) * (0.60000002384185791f * (rid1_0 * rid1_0 - 0.44999998807907104f) + 0.40000000596046448f * (1.0f - abs(m5_0) - 0.5f)) + p_f32_0(u32(574)) * tanh(2.2000000476837158f * z_mac_0);
    var strata_amp_0 : f32 = p_f32_0(u32(575));
    var h_acc_2 : f32;
    if(((abs(strata_amp_0)) > 9.9999997473787516e-06f))
    {
        var _S60 : f32 = max(round(p_f32_0(u32(583))), 1.0f);
        var sdip_0 : f32 = round(p_f32_0(u32(585)));
        var uvi_0 : vec2<f32> = floor(uv_3);
        var uvf_0 : vec2<f32> = uv_3 - uvi_0;
        var bint_0 : f32 = _S60 * uvi_0.y + sdip_0 * uvi_0.x;
        h_acc_2 = h_acc_1 + strata_amp_0 * tanh(max(p_f32_0(u32(584)), 0.5f) * sin(6.2831854820251465f * (_S60 * (uvf_0.y + warp_off_0.y) + sdip_0 * (uvf_0.x + warp_off_0.x) + (bint_0 - floor(bint_0)) + 0.30000001192092896f * m3_0)));
    }
    else
    {
        h_acc_2 = h_acc_1;
    }
    lab_acc_0[i32(0)] = lab_acc_0[i32(0)] + p_f32_0(u32(580)) * z_mac_0;
    var _S61 : f32 = p_f32_0(u32(581)) * z_mac_0;
    lab_acc_0[i32(1)] = lab_acc_0[i32(1)] + _S61 * c_cos_0;
    lab_acc_0[i32(2)] = lab_acc_0[i32(2)] + _S61 * c_sin_0;
    var rough_acc_2 : f32 = rough_acc_1 + p_f32_0(u32(582)) * z_mac_0;
    const _S62 : vec2<f32> = vec2<f32>(0.0f, 0.0f);
    var cell_w_0 : f32 = clamp(p_f32_0(u32(64)), 0.0f, 1.0f);
    var cell_rot90_0 : f32;
    var cav_hint_1 : f32;
    var wet_hint_1 : f32;
    var groove_mask_1 : f32;
    var rough_acc_3 : f32;
    var g_0 : f32;
    var cell_uv_jump_0 : vec2<f32>;
    var u_h_0 : vec2<f32>;
    var oy_0 : i32;
    var ox_0 : i32;
    if((cell_w_0 > 9.9999997473787516e-05f))
    {
        var _S63 : i32 = i32(round(p_f32_0(u32(65))));
        var _S64 : i32 = i32(round(p_f32_0(u32(66))));
        var _S65 : i32 = i32(round(p_f32_0(u32(67))));
        var _S66 : i32 = i32(round(p_f32_0(u32(68))));
        var Mb_0 : vec4<i32> = vec4<i32>(_S63, _S64, _S65, _S66);
        var Mb_1 : vec4<i32>;
        if((_S63 * _S66 - _S64 * _S65) == i32(0))
        {
            Mb_1 = vec4<i32>(i32(6), i32(0), i32(0), i32(6));
        }
        else
        {
            Mb_1 = Mb_0;
        }
        var lcb_0 : LatCoord_0 = eval_lat_coord_0(uv_3 + vec2<f32>((p_f32_0(u32(86)) * 0.014999999664723873f)) * vec2<f32>(_S55 + 0.44999998807907104f * _S56, _S56 - 0.44999998807907104f * _S55), Mb_1);
        var stag_frac_0 : f32 = round(p_f32_0(u32(69))) / max(round(p_f32_0(u32(70))), 1.0f);
        if(((p_f32_0(u32(71))) > 0.5f))
        {
            cell_rot90_0 = 1.0f;
        }
        else
        {
            cell_rot90_0 = 0.0f;
        }
        var jit_0 : f32 = clamp(p_f32_0(u32(72)), 0.0f, 0.92000001668930054f);
        var _S67 : f32 = clamp(p_f32_0(u32(73)), 2.0f, 12.0f);
        var _S68 : f32 = clamp(p_f32_0(u32(74)), 0.0f, 0.5f);
        var _S69 : f32 = clamp(p_f32_0(u32(87)), 0.0f, 0.44999998807907104f);
        var aspect_0 : f32 = clamp(p_f32_0(u32(105)), 0.25f, 4.0f);
        var _S70 : i32 = lcb_0.cell_0.y;
        var row_shift_0 : f32 = fract(f32(_S70) * stag_frac_0);
        var sx_f_0 : f32 = lcb_0.frac_0.x + row_shift_0;
        var _S71 : f32 = floor(sx_f_0);
        var _S72 : i32 = lcb_0.cell_0.x + i32(_S71);
        var c0_0 : vec2<i32> = vec2<i32>(_S72, _S70);
        var _S73 : vec2<f32> = vec2<f32>(sx_f_0 - _S71, lcb_0.frac_0.y);
        const _S74 : vec4<f32> = vec4<f32>(0.5f, 0.5f, 0.5f, 0.5f);
        cav_hint_1 = 1.0e+06f;
        wet_hint_1 = 1.0e+06f;
        cell_uv_jump_0 = _S62;
        var best_h_0 : vec4<f32> = _S74;
        var best_cell_0 : vec2<i32> = c0_0;
        oy_0 = i32(-1);
        loop
        {
            if((oy_0 <= i32(1)))
            {
            }
            else
            {
                break;
            }
            var row_y_0 : i32 = _S70 + oy_0;
            var _S75 : f32 = fract(f32(row_y_0) * stag_frac_0);
            groove_mask_1 = cav_hint_1;
            rough_acc_3 = wet_hint_1;
            u_h_0 = cell_uv_jump_0;
            var best_h_1 : vec4<f32> = best_h_0;
            var best_cell_1 : vec2<i32> = best_cell_0;
            ox_0 = i32(-1);
            loop
            {
                if((ox_0 <= i32(1)))
                {
                }
                else
                {
                    break;
                }
                var cand_stag_0 : vec2<i32> = vec2<i32>(_S72 + ox_0, row_y_0);
                var hc_0 : vec4<f32> = hash4_adj_t2_0(cand_stag_0, Mb_1, seed_7 + u32(211), unb_0);
                var delta_0 : vec2<f32> = _S73 - vec2<f32>(f32(ox_0) + 0.5f + jit_0 * (hc_0.x - 0.5f) - (_S75 - row_shift_0), f32(oy_0) + 0.5f + jit_0 * (hc_0.y - 0.5f));
                var ax_0 : f32 = abs(delta_0.x) + 9.99999997475242708e-07f;
                var ay_0 : f32 = abs(delta_0.y) + 9.99999997475242708e-07f;
                var _S76 : f32 = max(ax_0, ay_0);
                var dist_0 : f32 = _S76 * pow(1.0f + pow(min(ax_0, ay_0) / _S76, _S67), 1.0f / _S67) + _S68 * (ax_0 * ay_0) / max(_S76, 9.9999997473787516e-05f) - _S69 * (hc_0.z - 0.5f) * 0.34999999403953552f;
                if((dist_0 < groove_mask_1))
                {
                    var _S77 : f32 = groove_mask_1;
                    groove_mask_1 = dist_0;
                    rough_acc_3 = _S77;
                    u_h_0 = delta_0;
                    best_h_1 = hc_0;
                    best_cell_1 = cand_stag_0;
                }
                else
                {
                    if((dist_0 < rough_acc_3))
                    {
                        g_0 = dist_0;
                    }
                    else
                    {
                        g_0 = rough_acc_3;
                    }
                    rough_acc_3 = g_0;
                }
                ox_0 = ox_0 + i32(1);
            }
            var _S78 : i32 = oy_0 + i32(1);
            cav_hint_1 = groove_mask_1;
            wet_hint_1 = rough_acc_3;
            cell_uv_jump_0 = u_h_0;
            best_h_0 = best_h_1;
            best_cell_0 = best_cell_1;
            oy_0 = _S78;
        }
        var _S79 : f32 = max(0.5f * (wet_hint_1 - cav_hint_1), 0.0f);
        var _S80 : f32 = max(0.5f - abs(cell_uv_jump_0.x), 0.0f);
        var _S81 : f32 = max(0.5f - abs(cell_uv_jump_0.y), 0.0f);
        var _S82 : bool = (aspect_0 <= 1.0f);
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
        var _S83 : f32 = max(max(length(vec2<f32>(f32(Mb_1.x), f32(Mb_1.z))), length(vec2<f32>(f32(Mb_1.y), f32(Mb_1.w)))), 1.0f);
        var _S84 : f32 = mix(_S79, min(_S79, min(groove_mask_1, rough_acc_3)), 1.0f - smoothstep(0.079999998211860657f, 0.31999999284744263f, jit_0)) - max(p_f32_0(u32(75)) * (1.0f + p_f32_0(u32(110)) * (0.60000002384185791f * m4_0 + 0.40000000596046448f * m5_0)), 1.5f * h_px_0 * _S83);
        var gm_0 : f32 = 1.0f - aa_step_0(_S84, max(aa_0 * _S83, 0.0020000000949949026f));
        var bev_t_0 : f32 = clamp(_S84 / max(p_f32_0(u32(76)), 9.9999997473787516e-05f), 0.0f, 1.0f);
        var _S85 : f32 = max(p_f32_0(u32(79)), 0.34999999403953552f);
        var bev_s_0 : f32 = quintic_smooth_0(bev_t_0);
        if((bev_s_0 > 0.0f))
        {
            cav_hint_1 = pow(bev_s_0, _S85);
        }
        else
        {
            cav_hint_1 = 0.0f;
        }
        var _S86 : f32 = 1.0f - gm_0;
        var _S87 : vec2<f32> = vec2<f32>(0.5f);
        var h_cell_0 : f32 = p_f32_0(u32(104)) - p_f32_0(u32(77)) * gm_0 + p_f32_0(u32(78)) * (cav_hint_1 + p_f32_0(u32(109)) * sin(bev_t_0 * 3.1415927410125732f) * 0.15000000596046448f - 0.5f) * _S86 + p_f32_0(u32(80)) * (best_h_0.z - 0.5f) * _S86 + p_f32_0(u32(81)) * dot(cell_uv_jump_0, best_h_0.xy - _S87) * _S86;
        var hb2_0 : vec4<f32> = hash4_adj_t2_0(best_cell_0, Mb_1, seed_7 + u32(577), unb_0);
        var p1_0 : f32 = clamp(p_f32_0(u32(111)), 0.05000000074505806f, 0.94999998807907104f);
        var p2_0 : f32 = clamp(p_f32_0(u32(112)), p1_0 + 0.019999999552965164f, 0.99000000953674316f);
        var _S88 : f32 = best_h_0.w;
        var w1_0 : f32 = smoothstep(p1_0 - 0.079999998211860657f, p1_0 + 0.079999998211860657f, _S88);
        var w2_0 : f32 = smoothstep(p2_0 - 0.079999998211860657f, p2_0 + 0.079999998211860657f, _S88);
        var mixed_rgh_0 : f32 = mix(clamp(mix(mix(p_f32_0(u32(95)), p_f32_0(u32(99)), w1_0), p_f32_0(u32(103)), w2_0) + p_f32_0(u32(84)) * (hb2_0.y - 0.5f) * 2.0f, 0.039999999105930328f, 0.98000001907348633f), clamp(p_f32_0(u32(91)), 0.039999999105930328f, 0.98000001907348633f), gm_0);
        var h_acc_3 : f32 = h_acc_2 + cell_w_0 * h_cell_0;
        lab_acc_0 = mix(lab_acc_0, linear_to_oklab_0(mix(clamp(mix(mix(vec3<f32>(p_f32_0(u32(92)), p_f32_0(u32(93)), p_f32_0(u32(94))), vec3<f32>(p_f32_0(u32(96)), p_f32_0(u32(97)), p_f32_0(u32(98))), vec3<f32>(w1_0)), vec3<f32>(p_f32_0(u32(100)), p_f32_0(u32(101)), p_f32_0(u32(102))), vec3<f32>(w2_0)) * vec3<f32>((1.0f + p_f32_0(u32(83)) * (hb2_0.x - 0.5f) * 2.0f)), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f)), vec3<f32>(p_f32_0(u32(88)), p_f32_0(u32(89)), p_f32_0(u32(90))), vec3<f32>(gm_0))), vec3<f32>(cell_w_0));
        var _S89 : f32 = mix(rough_acc_2, mixed_rgh_0, cell_w_0);
        var groove_mask_2 : f32 = gm_0 * cell_w_0;
        var _S90 : f32 = max(0.0f, groove_mask_2 * clamp(p_f32_0(u32(106)), 0.0f, 1.0f));
        var _S91 : f32 = max(0.0f, groove_mask_2 * clamp(p_f32_0(u32(107)), 0.0f, 1.0f));
        var _S92 : f32 = cell_rot90_0 * f32(((best_cell_0.x + best_cell_0.y) & (i32(1))));
        cell_uv_jump_0 = (hb2_0.zw - _S87) * vec2<f32>(p_f32_0(u32(82))) * vec2<f32>(_S86);
        cell_rot90_0 = _S92;
        cav_hint_1 = _S90;
        wet_hint_1 = _S91;
        groove_mask_1 = groove_mask_2;
        h_acc_2 = h_acc_3;
        rough_acc_3 = _S89;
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
    var u_h_1 : vec2<f32> = w_uv_0 + cell_uv_jump_0;
    if((cell_rot90_0 > 0.5f))
    {
        u_h_0 = vec2<f32>(- u_h_1.y, u_h_1.x);
    }
    else
    {
        u_h_0 = u_h_1;
    }
    var uh_i_0 : vec2<f32> = floor(u_h_0);
    var _S93 : vec2<f32> = u_h_0 - uh_i_0;
    var k_3 : u32 = u32(0);
    loop
    {
        if((k_3 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var b_2 : u32 = u32(128) + k_3 * u32(8);
        var mx_0 : f32 = round(p_f32_0(b_2));
        var my_0 : f32 = round(p_f32_0(b_2 + u32(1)));
        var ah_0 : f32 = p_f32_0(b_2 + u32(4));
        var al_0 : f32 = p_f32_0(b_2 + u32(5));
        var ac_0 : f32 = p_f32_0(b_2 + u32(6));
        var ar_0 : f32 = p_f32_0(b_2 + u32(7));
        if(((abs(ah_0) + abs(al_0) + abs(ac_0) + abs(ar_0)) < 9.99999997475242708e-07f))
        {
            k_3 = k_3 + u32(1);
            continue;
        }
        var nw_0 : f32 = nyq_w_0(length(vec2<f32>(mx_0, my_0)), fullSz_1);
        if((nw_0 <= 9.9999997473787516e-06f))
        {
            k_3 = k_3 + u32(1);
            continue;
        }
        var kap_0 : f32 = p_f32_0(b_2 + u32(3));
        var cyc_i_0 : f32 = mx_0 * uh_i_0.x + my_0 * uh_i_0.y;
        var th_0 : f32 = 6.2831854820251465f * (mx_0 * _S93.x + my_0 * _S93.y + (cyc_i_0 - floor(cyc_i_0))) + p_f32_0(b_2 + u32(2));
        var _S94 : f32 = abs(kap_0);
        if((_S94 > 0.079999998211860657f))
        {
            g_0 = tanh(kap_0 * cos(th_0)) / tanh(_S94);
        }
        else
        {
            g_0 = cos(th_0);
        }
        var gn_0 : f32 = g_0 * nw_0;
        var h_acc_4 : f32 = h_acc_2 + ah_0 * gn_0;
        lab_acc_0[i32(0)] = lab_acc_0[i32(0)] + al_0 * gn_0;
        var _S95 : f32 = ac_0 * gn_0;
        lab_acc_0[i32(1)] = lab_acc_0[i32(1)] + _S95 * c_cos_0;
        lab_acc_0[i32(2)] = lab_acc_0[i32(2)] + _S95 * c_sin_0;
        var rough_acc_4 : f32 = rough_acc_3 + ar_0 * gn_0;
        h_acc_2 = h_acc_4;
        rough_acc_3 = rough_acc_4;
        k_3 = k_3 + u32(1);
    }
    var _S96 : u32 = min(u32(round(max(p_f32_0(u32(2146)), 0.0f))), u32(48));
    var _S97 : bool;
    if((((u_tile_0.flags_0.w) & (u32(1)))) != u32(0))
    {
        _S97 = (_S96 > u32(0));
    }
    else
    {
        _S97 = false;
    }
    if(_S97)
    {
        k_3 = u32(0);
        loop
        {
            if((k_3 < _S96))
            {
            }
            else
            {
                break;
            }
            var b_3 : u32 = k_3 * u32(8);
            var mx_1 : f32 = round(u_ultra_0[b_3]);
            var my_1 : f32 = round(u_ultra_0[b_3 + u32(1)]);
            var ah_1 : f32 = u_ultra_0[b_3 + u32(4)];
            var al_1 : f32 = u_ultra_0[b_3 + u32(5)];
            var ac_1 : f32 = u_ultra_0[b_3 + u32(6)];
            var ar_1 : f32 = u_ultra_0[b_3 + u32(7)];
            if(((abs(ah_1) + abs(al_1) + abs(ac_1) + abs(ar_1)) < 9.99999997475242708e-07f))
            {
                k_3 = k_3 + u32(1);
                continue;
            }
            var nw_1 : f32 = nyq_w_0(length(vec2<f32>(mx_1, my_1)), fullSz_1);
            if((nw_1 <= 9.9999997473787516e-06f))
            {
                k_3 = k_3 + u32(1);
                continue;
            }
            var kap_1 : f32 = u_ultra_0[b_3 + u32(3)];
            var cyc_i_1 : f32 = mx_1 * uh_i_0.x + my_1 * uh_i_0.y;
            var th_1 : f32 = 6.2831854820251465f * (mx_1 * _S93.x + my_1 * _S93.y + (cyc_i_1 - floor(cyc_i_1))) + u_ultra_0[b_3 + u32(2)];
            var _S98 : f32 = abs(kap_1);
            if((_S98 > 0.079999998211860657f))
            {
                g_0 = tanh(kap_1 * cos(th_1)) / tanh(_S98);
            }
            else
            {
                g_0 = cos(th_1);
            }
            var gn_1 : f32 = g_0 * nw_1;
            var h_acc_5 : f32 = h_acc_2 + ah_1 * gn_1;
            lab_acc_0[i32(0)] = lab_acc_0[i32(0)] + al_1 * gn_1;
            var _S99 : f32 = ac_1 * gn_1;
            lab_acc_0[i32(1)] = lab_acc_0[i32(1)] + _S99 * c_cos_0;
            lab_acc_0[i32(2)] = lab_acc_0[i32(2)] + _S99 * c_sin_0;
            var rough_acc_5 : f32 = rough_acc_3 + ar_1 * gn_1;
            h_acc_2 = h_acc_5;
            rough_acc_3 = rough_acc_5;
            k_3 = k_3 + u32(1);
        }
    }
    var _S100 : u32 = min(u32(round(max(p_f32_0(u32(2147)), 0.0f))), u32(72));
    if((((u_tile_0.flags_0.w) & (u32(2)))) != u32(0))
    {
        k_3 = _S100 / u32(4);
    }
    else
    {
        k_3 = u32(0);
    }
    var s_3 : u32 = u32(0);
    loop
    {
        if((s_3 < u32(4)))
        {
        }
        else
        {
            break;
        }
        var protoBaseCore_0 : u32 = u32(256) + s_3 * u32(6) * u32(12);
        if(((p_f32_0(protoBaseCore_0) + p_f32_0(protoBaseCore_0 + u32(12)) + p_f32_0(protoBaseCore_0 + u32(24)) + p_f32_0(protoBaseCore_0 + u32(36)) + p_f32_0(protoBaseCore_0 + u32(48)) + p_f32_0(protoBaseCore_0 + u32(60))) < 9.9999997473787516e-05f))
        {
            _S97 = k_3 == u32(0);
        }
        else
        {
            _S97 = false;
        }
        if(_S97)
        {
            s_3 = s_3 + u32(1);
            continue;
        }
        var Ma_0 : vec4<i32> = p_lat_0(u32(8) + s_3);
        var nw_a_0 : f32 = nyq_w_0(max(length(vec2<f32>(f32(Ma_0.x), f32(Ma_0.z))), 1.0f) * 1.5f, fullSz_1);
        if((nw_a_0 <= 9.9999997473787516e-05f))
        {
            s_3 = s_3 + u32(1);
            continue;
        }
        var _S101 : LatCoord_0 = eval_lat_coord_0(w_uv_0, Ma_0);
        var _S102 : u32 = u32(6) + k_3;
        g_0 = cav_hint_1;
        oy_0 = i32(-1);
        h_acc_0 = h_acc_2;
        rough_acc_0 = rough_acc_3;
        loop
        {
            if((oy_0 <= i32(1)))
            {
            }
            else
            {
                break;
            }
            var cav_hint_2 : f32 = g_0;
            ox_0 = i32(-1);
            var h_acc_6 : f32 = h_acc_0;
            var rough_acc_6 : f32 = rough_acc_0;
            loop
            {
                if((ox_0 <= i32(1)))
                {
                }
                else
                {
                    break;
                }
                var cell_2 : vec2<i32> = _S101.cell_0 + vec2<i32>(ox_0, oy_0);
                var ha_0 : vec4<f32> = hash4_adj_t2_0(cell_2, Ma_0, seed_7 + u32(701) + s_3 * u32(197), unb_0);
                var _S103 : u32 = min(u32(floor(ha_0.w * f32(_S102))), _S102 - u32(1));
                var dens_0 : f32;
                var angMu_0 : f32;
                var angSpr_0 : f32;
                var invL_0 : f32;
                var bend_0 : f32;
                var invW_0 : f32;
                var sharpK_0 : f32;
                var dH_step_0 : f32;
                var dH_sym_0 : f32;
                var dL_0 : f32;
                var dC_0 : f32;
                var dR_0 : f32;
                if((_S103 < u32(6)))
                {
                    var pb_0 : u32 = protoBaseCore_0 + _S103 * u32(12);
                    var _S104 : f32 = p_f32_0(pb_0 + u32(1));
                    var _S105 : f32 = p_f32_0(pb_0 + u32(2));
                    var _S106 : f32 = p_f32_0(pb_0 + u32(3));
                    var _S107 : f32 = p_f32_0(pb_0 + u32(4));
                    var _S108 : f32 = p_f32_0(pb_0 + u32(5));
                    var _S109 : f32 = p_f32_0(pb_0 + u32(6));
                    var _S110 : f32 = p_f32_0(pb_0 + u32(7));
                    var _S111 : f32 = p_f32_0(pb_0 + u32(8));
                    var _S112 : f32 = p_f32_0(pb_0 + u32(9));
                    var _S113 : f32 = p_f32_0(pb_0 + u32(10));
                    var _S114 : f32 = p_f32_0(pb_0 + u32(11));
                    dens_0 = p_f32_0(pb_0);
                    angMu_0 = _S108;
                    angSpr_0 = _S109;
                    invL_0 = _S105;
                    bend_0 = _S106;
                    invW_0 = _S104;
                    sharpK_0 = _S107;
                    dH_step_0 = _S111;
                    dH_sym_0 = _S110;
                    dL_0 = _S112;
                    dC_0 = _S113;
                    dR_0 = _S114;
                }
                else
                {
                    var pb_1 : u32 = u32(384) + (s_3 * k_3 + (_S103 - u32(6))) * u32(12);
                    var _S115 : f32 = u_ultra_0[pb_1 + u32(1)];
                    var _S116 : f32 = u_ultra_0[pb_1 + u32(2)];
                    var _S117 : f32 = u_ultra_0[pb_1 + u32(3)];
                    var _S118 : f32 = u_ultra_0[pb_1 + u32(4)];
                    var _S119 : f32 = u_ultra_0[pb_1 + u32(5)];
                    var _S120 : f32 = u_ultra_0[pb_1 + u32(6)];
                    var _S121 : f32 = u_ultra_0[pb_1 + u32(7)];
                    var _S122 : f32 = u_ultra_0[pb_1 + u32(8)];
                    var _S123 : f32 = u_ultra_0[pb_1 + u32(9)];
                    var _S124 : f32 = u_ultra_0[pb_1 + u32(10)];
                    var _S125 : f32 = u_ultra_0[pb_1 + u32(11)];
                    dens_0 = u_ultra_0[pb_1];
                    angMu_0 = _S119;
                    angSpr_0 = _S120;
                    invL_0 = _S116;
                    bend_0 = _S117;
                    invW_0 = _S115;
                    sharpK_0 = _S118;
                    dH_step_0 = _S122;
                    dH_sym_0 = _S121;
                    dL_0 = _S123;
                    dC_0 = _S124;
                    dR_0 = _S125;
                }
                if(((ha_0.z) > (clamp(dens_0, 0.0f, 1.0f))))
                {
                    ox_0 = ox_0 + i32(1);
                    continue;
                }
                var hb_0 : vec4<f32> = hash4_adj_t2_0(cell_2, Ma_0, seed_7 + u32(919) + s_3 * u32(223), unb_0);
                var _S126 : f32 = f32(ox_0) + 0.15000000596046448f + 0.69999998807907104f * ha_0.x - _S101.frac_0.x;
                var _S127 : f32 = f32(oy_0) + 0.15000000596046448f + 0.69999998807907104f * ha_0.y - _S101.frac_0.y;
                var ang_1 : f32 = angMu_0 + (hb_0.x - 0.5f) * angSpr_0;
                var ca_0 : f32 = cos(ang_1);
                var sa_0 : f32 = sin(ang_1);
                var scaleJit_0 : f32 = 0.80000001192092896f + 0.40000000596046448f * hb_0.y;
                var v_2 : f32 = (ca_0 * _S127 - sa_0 * _S126) * (invL_0 / scaleJit_0);
                var _S128 : f32 = v_2 * v_2;
                var u_0 : f32 = (ca_0 * _S126 + sa_0 * _S127 - bend_0 * min(_S128, 4.0f)) * (invW_0 / scaleJit_0);
                var r2_0 : f32 = u_0 * u_0 + _S128;
                var e_0 : f32 = sharpK_0 * (r2_0 - 1.0f);
                var _S129 : bool;
                if((r2_0 > 4.0f))
                {
                    _S129 = (e_0 > 12.0f);
                }
                else
                {
                    _S129 = false;
                }
                if(_S129)
                {
                    ox_0 = ox_0 + i32(1);
                    continue;
                }
                var m_3 : f32 = 1.0f / (1.0f + exp(min(e_0, 40.0f))) * nw_a_0;
                var _S130 : f32 = max(0.0f, 1.0f - r2_0 * 0.25f);
                var f4_0 : f32 = _S130 * _S130 * _S130 * _S130;
                var _S131 : f32 = dH_step_0 * tanh(min(sharpK_0 * abs(u_0), 16.0f));
                if((u_0 >= 0.0f))
                {
                    cell_rot90_0 = 1.0f;
                }
                else
                {
                    cell_rot90_0 = -1.0f;
                }
                var h_acc_7 : f32 = h_acc_6 + (m_3 * dH_sym_0 + _S131 * cell_rot90_0 * f4_0 * nw_a_0);
                lab_acc_0[i32(0)] = lab_acc_0[i32(0)] + m_3 * dL_0;
                var _S132 : f32 = m_3 * dC_0;
                lab_acc_0[i32(1)] = lab_acc_0[i32(1)] + _S132 * c_cos_0;
                lab_acc_0[i32(2)] = lab_acc_0[i32(2)] + _S132 * c_sin_0;
                var rough_acc_7 : f32 = rough_acc_6 + m_3 * dR_0;
                var cav_hint_3 : f32;
                if((dH_sym_0 < -0.0020000000949949026f))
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
                ox_0 = ox_0 + i32(1);
            }
            var _S133 : i32 = oy_0 + i32(1);
            g_0 = cav_hint_2;
            oy_0 = _S133;
            h_acc_0 = h_acc_6;
            rough_acc_0 = rough_acc_6;
        }
        cav_hint_1 = g_0;
        h_acc_2 = h_acc_0;
        rough_acc_3 = rough_acc_0;
        s_3 = s_3 + u32(1);
    }
    var frac_w_0 : f32 = clamp(p_f32_0(u32(544)), 0.0f, 1.0f);
    if((frac_w_0 > 9.9999997473787516e-05f))
    {
        if(((p_f32_0(u32(545))) >= 0.0f))
        {
            g_0 = 1.0f;
        }
        else
        {
            g_0 = -1.0f;
        }
        var _S134 : f32 = max(round(p_f32_0(u32(546))), 1.0f);
        var _S135 : f32 = max(p_f32_0(u32(547)), 1.0f);
        var _S136 : f32 = max(p_f32_0(u32(548)), 1.0f);
        var _S137 : f32 = max(p_f32_0(u32(549)), 1.5f * h_px_0);
        var _S138 : f32 = max(p_f32_0(u32(550)), aa_0);
        var _S139 : f32 = max(p_f32_0(u32(551)), h_px_0);
        var d1_dep_0 : f32 = p_f32_0(u32(552));
        var d2_dep_0 : f32 = p_f32_0(u32(553));
        var d3_dep_0 : f32 = p_f32_0(u32(554));
        var _S140 : f32 = max(p_f32_0(u32(555)), 9.9999997473787516e-05f);
        var _S141 : f32 = max(p_f32_0(u32(556)), 9.9999997473787516e-05f);
        var beta_sig_0 : f32 = clamp(p_f32_0(u32(557)), 0.80000001192092896f, 1.0f);
        var tau_min_0 : f32 = clamp(p_f32_0(u32(558)), 0.11999999731779099f, 0.5f);
        var fw_amp_0 : f32 = p_f32_0(u32(560));
        var uvi_1 : vec2<f32> = floor(uv_3);
        var uvf_1 : vec2<f32> = uv_3 - uvi_1;
        var warp1_0 : f32 = fw_amp_0 * (0.054999999701976776f * _S55 + 0.017999999225139618f * _S56);
        var dwarp1_0 : vec2<f32> = vec2<f32>(fw_amp_0) * (vec2<f32>(0.054999999701976776f) * n0_0.yz + vec2<f32>(0.017999999225139618f) * n1_0.yz);
        var ang1_0 : f32 = p_f32_0(u32(559)) * 0.01745329238474369f;
        var _S142 : f32 = round(_S134 * cos(ang1_0));
        var _S143 : f32 = round(_S134 * sin(ang1_0));
        var k1_1 : vec2<f32> = vec2<f32>(_S142, _S143);
        var k1_2 : vec2<f32>;
        if(((abs(_S142) + abs(_S143)) < 1.0f))
        {
            k1_2 = vec2<f32>(_S134, 0.0f);
        }
        else
        {
            k1_2 = k1_1;
        }
        var _S144 : f32 = max(length(k1_2), 1.0f);
        var k1_int_0 : f32 = dot(k1_2, uvi_1);
        var _S145 : f32 = floor(k1_int_0);
        var phi1_f_0 : f32 = dot(k1_2, uvf_1) + (k1_int_0 - _S145) + _S144 * warp1_0;
        var g1_raw_0 : vec2<f32> = k1_2 + vec2<f32>(_S144) * dwarp1_0;
        var _S146 : f32 = max(length(g1_raw_0), 0.25f);
        var g1_mod_0 : i32 = gcd_i32_0(i32(k1_2.x), i32(k1_2.y));
        var _S147 : f32 = floor(phi1_f_0);
        var b1_i_0 : i32 = pmod_i32_0(i32(_S145) + i32(_S147), max(g1_mod_0, i32(1)));
        var fr1_0 : f32 = phi1_f_0 - _S147;
        if((fr1_0 >= 0.5f))
        {
            h_acc_0 = 1.0f;
        }
        else
        {
            h_acc_0 = -1.0f;
        }
        var _S148 : f32 = fr1_0 - 0.5f;
        var u1_1 : f32 = abs(_S148) / _S146;
        var g1_hat_0 : vec2<f32> = safe_norm2_0(g1_raw_0 * vec2<f32>(h_acc_0), vec2<f32>(1.0f, 0.0f));
        var t1_hat_0 : vec2<f32> = vec2<f32>(- g1_hat_0.y, g1_hat_0.x);
        var hb1_0 : vec4<f32> = hash4_u32_0(u32(b1_i_0), u32(17), seed_7 + u32(311));
        var ang2_0 : f32 = hb1_0.x * 3.1415927410125732f;
        var _S149 : f32 = round(_S135 * cos(ang2_0));
        var _S150 : f32 = round(_S135 * sin(ang2_0));
        var k2_0 : vec2<f32> = vec2<f32>(_S149, _S150);
        var k2_1 : vec2<f32>;
        if(((abs(_S149) + abs(_S150)) < 1.0f))
        {
            k2_1 = vec2<f32>(0.0f, max(round(_S135), 1.0f));
        }
        else
        {
            k2_1 = k2_0;
        }
        var _S151 : f32 = max(length(k2_1), 1.0f);
        var m4g_0 : vec3<f32> = t2_noise_grad_0(w_uv_0, _S58, _S59, unb_0);
        var grad2_inf_0 : vec2<f32> = k2_1 / vec2<f32>(_S151) + vec2<f32>(0.02500000037252903f) * m4g_0.yz;
        var _S152 : f32 = - u1_1;
        var _S153 : f32 = beta_sig_0 * dot(grad2_inf_0, g1_hat_0);
        var grad2_0 : vec2<f32> = grad2_inf_0 - vec2<f32>((_S153 * exp(_S152 / _S140))) * g1_hat_0;
        var _S154 : f32 = max(tau_min_0, 0.15000000596046448f);
        var sh2_0 : f32 = mix(quintic_smooth_0((abs(dot(grad2_inf_0, t1_hat_0)) - 0.11999999731779099f) / _S154), 1.0f, 1.0f - exp(_S152 / _S140));
        var k2_int_0 : f32 = dot(k2_1, uvi_1);
        var _S155 : f32 = floor(k2_int_0);
        var p2_f_0 : f32 = dot(k2_1, uvf_1) + (k2_int_0 - _S155) + _S151 * (hb1_0.y + 0.02500000037252903f * m4g_0.x - _S153 * (_S140 * (1.0f - exp(_S152 / _S140))));
        var g2_mod_0 : i32 = gcd_i32_0(i32(k2_1.x), i32(k2_1.y));
        var _S156 : f32 = floor(p2_f_0);
        var _S157 : i32 = pmod_i32_0(i32(_S155) + i32(_S156), max(g2_mod_0, i32(1)));
        var b2_i_0 : i32 = (_S157 ^ ((b1_i_0 * i32(73856093))));
        var fr2_0 : f32 = p2_f_0 - _S156;
        if((fr2_0 >= 0.5f))
        {
            rough_acc_0 = 1.0f;
        }
        else
        {
            rough_acc_0 = -1.0f;
        }
        var _S158 : f32 = fr2_0 - 0.5f;
        var u2_1 : f32 = abs(_S158) / max(_S151 * length(grad2_0), 0.25f);
        var u12_0 : f32 = harmonic_wall_dist_0(u1_1, u2_1);
        var g12_hat_0 : vec2<f32> = safe_norm2_0(vec2<f32>((u2_1 * (u2_1 * u2_1 + 9.99999993922529029e-09f))) * g1_hat_0 + vec2<f32>((u1_1 * (u1_1 * u1_1 + 9.99999993922529029e-09f))) * safe_norm2_0(grad2_0 * vec2<f32>(rough_acc_0), t1_hat_0), g1_hat_0);
        var t12_hat_0 : vec2<f32> = vec2<f32>(- g12_hat_0.y, g12_hat_0.x);
        var dend3_0 : vec3<f32> = t2_noise_grad_0(uv_3, p_lat_0(u32(6)), seed_7 + u32(409), unb_0);
        var hb2_1 : vec4<f32> = hash4_u32_0(u32((b2_i_0 & (i32(65535)))), u32((((b2_i_0 >> (u32(16)))) & (i32(65535)))), seed_7 + u32(617));
        var ang3_0 : f32 = hb2_1.x * 3.1415927410125732f;
        var _S159 : f32 = round(_S136 * cos(ang3_0));
        var _S160 : f32 = round(_S136 * sin(ang3_0));
        var k3_0 : vec2<f32> = vec2<f32>(_S159, _S160);
        var k3_1 : vec2<f32>;
        if(((abs(_S159) + abs(_S160)) < 1.0f))
        {
            k3_1 = vec2<f32>(max(round(_S136), 1.0f), 0.0f);
        }
        else
        {
            k3_1 = k3_0;
        }
        var _S161 : f32 = max(length(k3_1), 1.0f);
        var da3_0 : f32 = p_f32_0(u32(570));
        var grad3_inf_0 : vec2<f32> = k3_1 / vec2<f32>(_S161) + vec2<f32>(da3_0) * dend3_0.yz;
        var _S162 : f32 = - u12_0;
        var _S163 : f32 = beta_sig_0 * dot(grad3_inf_0, g12_hat_0);
        var k3_int_0 : f32 = dot(k3_1, uvi_1);
        var p3_f_0 : f32 = dot(k3_1, uvf_1) + (k3_int_0 - floor(k3_int_0)) + _S161 * (hb2_1.y + da3_0 * dend3_0.x - _S163 * (_S141 * (1.0f - exp(_S162 / _S141))));
        var brk_th_0 : f32 = clamp(p_f32_0(u32(569)), 0.0f, 1.0f);
        var brk_0 : f32 = smoothstep(brk_th_0 - 0.30000001192092896f, brk_th_0 + 0.30000001192092896f, 0.55000001192092896f + 0.55000001192092896f * m3_0 + 0.44999998807907104f * m4_0);
        var clip1_0 : f32 = aa_step_0(u1_1 - 0.5f * _S137, aa_0);
        var _S164 : f32 = aa_step_0(u2_1 - 0.5f * _S138, aa_0);
        var c1_0 : f32 = (1.0f - clip1_0) * brk_0;
        var c2_0 : f32 = (1.0f - _S164) * clip1_0 * sh2_0 * brk_0;
        var c3_0 : f32 = (1.0f - aa_step_0(abs(p3_f_0 - floor(p3_f_0) - 0.5f) / max(_S161 * length(grad3_inf_0 - vec2<f32>((_S163 * exp(_S162 / _S141))) * g12_hat_0), 0.25f) - 0.5f * _S139, aa_0)) * (clip1_0 * _S164) * mix(quintic_smooth_0((abs(dot(grad3_inf_0, t12_hat_0)) - 0.11999999731779099f) / _S154), 1.0f, 1.0f - exp(_S162 / _S141)) * brk_0;
        var _S165 : f32 = max(p_f32_0(u32(561)), 2.5f * h_px_0);
        var f_tot_0 : f32 = clamp(c1_0 + 0.85000002384185791f * c2_0 + 0.69999998807907104f * c3_0, 0.0f, 1.0f) * frac_w_0;
        var in_blend_0 : f32 = clamp(p_f32_0(u32(568)), 0.0f, 1.0f) * f_tot_0;
        var h_acc_8 : f32 = h_acc_2 + frac_w_0 * (g_0 * (d1_dep_0 * c1_0 + d2_dep_0 * c2_0 + d3_dep_0 * c3_0 + 0.2199999988079071f * d1_dep_0 * ((1.0f - quintic_smooth_0(u1_1 / _S165)) * 0.34999999403953552f * brk_0 + (1.0f - quintic_smooth_0(u2_1 / _S165)) * 0.2199999988079071f * clip1_0 * brk_0)) + p_f32_0(u32(562)) * (hb2_1.z - 0.5f) * clip1_0 + p_f32_0(u32(563)) * ((hb2_1.w - 0.5f) * _S148 + (hb1_0.z - 0.5f) * _S158));
        lab_acc_0 = mix(lab_acc_0, linear_to_oklab_0(vec3<f32>(p_f32_0(u32(564)), p_f32_0(u32(565)), p_f32_0(u32(566)))), vec3<f32>(in_blend_0));
        var _S166 : f32 = mix(rough_acc_3, clamp(p_f32_0(u32(567)), 0.039999999105930328f, 0.98000001907348633f), in_blend_0);
        if((g_0 < 0.0f))
        {
            var _S167 : f32 = max(wet_hint_1, f_tot_0 * 0.55000001192092896f);
            cav_hint_1 = max(cav_hint_1, f_tot_0 * clamp(p_f32_0(u32(571)), 0.0f, 1.0f));
            wet_hint_1 = _S167;
        }
        g_0 = f_tot_0;
        h_acc_2 = h_acc_8;
        rough_acc_3 = _S166;
    }
    else
    {
        g_0 = 0.0f;
    }
    var outS_0 : ScafOut_0;
    outS_0.height_0 = h_acc_2;
    outS_0.alb_lin_0 = oklab_to_linear_0(vec3<f32>(clamp(lab_acc_0.x, 0.0099999997764825821f, 0.99000000953674316f), clamp(lab_acc_0.y, -0.37999999523162842f, 0.37999999523162842f), clamp(lab_acc_0.z, -0.37999999523162842f, 0.37999999523162842f)));
    outS_0.rough_0 = clamp(rough_acc_3, 0.045000001788139343f, 0.98000001907348633f);
    outS_0.cav_hint_0 = clamp(cav_hint_1, 0.0f, 1.0f);
    outS_0.wet_hint_0 = clamp(wet_hint_1, 0.0f, 1.0f);
    outS_0.groove_mask_0 = clamp(groove_mask_1, 0.0f, 1.0f);
    outS_0.frac_mask_0 = clamp(g_0, 0.0f, 1.0f);
    return outS_0;
}

fn pack2f16_0( v_3 : vec2<f32>) -> u32
{
    return ((((pack2x16float(vec2f((v_3.x),0.0))) & (u32(65535)))) | ((((((pack2x16float(vec2f((v_3.y),0.0))) & (u32(65535)))) << (u32(16))))));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_stage1_universal(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var tileW_0 : u32 = u32(u_tile_0.origin_0.z);
    var _S168 : u32 = gid_0.x;
    var _S169 : bool;
    if((_S168 >= tileW_0))
    {
        _S169 = true;
    }
    else
    {
        _S169 = ((gid_0.y) >= tileW_0);
    }
    if(_S169)
    {
        return;
    }
    var fullSz_2 : i32 = u_tile_0.origin_0.w;
    if((u_tile_0.flags_0.z) != u32(0))
    {
        _S169 = true;
    }
    else
    {
        _S169 = ((p_f32_0(u32(14))) > 0.5f);
    }
    var unb_1 : u32;
    if(_S169)
    {
        unb_1 = u32(1);
    }
    else
    {
        unb_1 = u32(0);
    }
    var uv_4 : vec2<f32>;
    if(unb_1 != u32(0))
    {
        uv_4 = (vec2<f32>(f32(u_tile_0.origin_0.x + i32(_S168)), f32(u_tile_0.origin_0.y + i32(gid_0.y))) + vec2<f32>(0.5f)) / vec2<f32>(f32(fullSz_2));
    }
    else
    {
        var _S170 : i32 = pmod_i32_0(u_tile_0.origin_0.x + i32(_S168), fullSz_2);
        var _S171 : f32 = f32(_S170);
        var _S172 : i32 = pmod_i32_0(u_tile_0.origin_0.y + i32(gid_0.y), fullSz_2);
        uv_4 = (vec2<f32>(_S171, f32(_S172)) + vec2<f32>(0.5f)) / vec2<f32>(f32(fullSz_2));
    }
    var _S173 : f32 = f32(fullSz_2);
    var s_4 : ScafOut_0 = eval_universal_stage1_0(uv_4, _S173, u_tile_0.flags_0.x, unb_1);
    var idx_1 : u32 = gid_0.y * tileW_0 + _S168;
    outH_0[idx_1] = s_4.height_0 * max(p_f32_0(u32(4)), 9.9999997473787516e-05f) * (max(p_f32_0(u32(2151)), 0.05000000074505806f) * _S173);
    if((u_tile_0.flags_0.y) == u32(0))
    {
        outAlbR0_0[idx_1] = pack2f16_0(vec2<f32>(s_4.alb_lin_0.x, s_4.alb_lin_0.y));
        outAlbR1_0[idx_1] = pack2f16_0(vec2<f32>(s_4.alb_lin_0.z, s_4.rough_0));
        outExtra_0[idx_1] = pack2f16_0(vec2<f32>(s_4.cav_hint_0, max(s_4.groove_mask_0, s_4.frac_mask_0)));
    }
    return;
}

@compute
@workgroup_size(64, 1, 1)
fn cs_diag_grad_wrap(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var _S174 : u32 = gid_1.x;
    if((_S174 >= u32(1024)))
    {
        return;
    }
    var u_1 : f32 = (f32(((_S174 % u32(32) * u32(127) + u32(19)) & (u32(4095)))) + 0.5f) / 4096.0f;
    var v_4 : f32 = (f32(((_S174 / u32(32) * u32(127) + u32(37)) & (u32(4095)))) + 0.5f) / 4096.0f;
    var uv_5 : vec2<f32> = vec2<f32>(u_1, v_4);
    var fullSz_3 : f32 = f32(max(u_tile_0.origin_0.w, i32(1024)));
    var seed_8 : u32 = u32(max(p_f32_0(u32(2)), 1.0f));
    var s0_0 : ScafOut_0 = eval_universal_stage1_0(uv_5, fullSz_3, u32(0), u32(0));
    var _S175 : f32 = u_1 + 1.0f;
    var _S176 : vec2<f32> = vec2<f32>(_S175, v_4);
    var sU_0 : ScafOut_0 = eval_universal_stage1_0(_S176, fullSz_3, u32(0), u32(0));
    var _S177 : f32 = v_4 + 1.0f;
    var _S178 : vec2<f32> = vec2<f32>(u_1, _S177);
    var sV_0 : ScafOut_0 = eval_universal_stage1_0(_S178, fullSz_3, u32(0), u32(0));
    var sUV_0 : ScafOut_0 = eval_universal_stage1_0(vec2<f32>(_S175, _S177), fullSz_3, u32(0), u32(0));
    var _S179 : f32 = max(abs(sU_0.height_0 - s0_0.height_0), max(length(sU_0.alb_lin_0 - s0_0.alb_lin_0), abs(sU_0.rough_0 - s0_0.rough_0)));
    var _S180 : f32 = max(abs(sV_0.height_0 - s0_0.height_0), max(length(sV_0.alb_lin_0 - s0_0.alb_lin_0), abs(sV_0.rough_0 - s0_0.rough_0)));
    var _S181 : f32 = max(abs(sUV_0.height_0 - s0_0.height_0), max(length(sUV_0.alb_lin_0 - s0_0.alb_lin_0), abs(sUV_0.rough_0 - s0_0.rough_0)));
    var latIdx_0 : u32 = _S174 % u32(12);
    var M_6 : vec4<i32> = p_lat_0(latIdx_0);
    var _S182 : u32 = seed_8 + u32(11) + latIdx_0 * u32(17);
    var a0_0 : vec3<f32> = t2_noise_grad_0(uv_5, M_6, _S182, u32(0));
    var aU_0 : vec3<f32> = t2_noise_grad_0(_S176, M_6, _S182, u32(0));
    var aV_0 : vec3<f32> = t2_noise_grad_0(_S178, M_6, _S182, u32(0));
    var _S183 : vec3<f32> = t2_noise_grad_0(vec2<f32>(9.9999997473787516e-06f, v_4), M_6, _S182, u32(0));
    var edgeLo_0 : f32 = _S183.x;
    var _S184 : vec3<f32> = t2_noise_grad_0(vec2<f32>(0.99998998641967773f, v_4), M_6, _S182, u32(0));
    var edgeErr_0 : f32 = abs(_S184.x - edgeLo_0);
    var _S185 : vec3<f32> = t2_noise_grad_0(vec2<f32>(u_1 + 1.9999999494757503e-05f, v_4), M_6, _S182, u32(0));
    var hpx_0 : f32 = _S185.x;
    var _S186 : vec3<f32> = t2_noise_grad_0(vec2<f32>(u_1 - 1.9999999494757503e-05f, v_4), M_6, _S182, u32(0));
    var hmx_0 : f32 = _S186.x;
    var _S187 : vec3<f32> = t2_noise_grad_0(vec2<f32>(u_1, v_4 + 1.9999999494757503e-05f), M_6, _S182, u32(0));
    var hpy_0 : f32 = _S187.x;
    var _S188 : vec3<f32> = t2_noise_grad_0(vec2<f32>(u_1, v_4 - 1.9999999494757503e-05f), M_6, _S182, u32(0));
    var gfd_0 : vec2<f32> = vec2<f32>((hpx_0 - hmx_0) / 3.9999998989515007e-05f, (hpy_0 - _S188.x) / 3.9999998989515007e-05f);
    var _S189 : vec2<f32> = a0_0.yz;
    var relGradErr_0 : f32 = length(_S189 - gfd_0) / max(0.0099999997764825821f, max(length(_S189), length(gfd_0)));
    var _S190 : u32 = _S174 * u32(8);
    var _S191 : f32 = a0_0.x;
    outH_0[_S190] = max(_S179, abs(aU_0.x - _S191));
    outH_0[_S190 + u32(1)] = max(_S180, abs(aV_0.x - _S191));
    outH_0[_S190 + u32(2)] = _S181;
    outH_0[_S190 + u32(3)] = edgeErr_0;
    outH_0[_S190 + u32(4)] = relGradErr_0;
    outH_0[_S190 + u32(5)] = a0_0.y;
    outH_0[_S190 + u32(6)] = a0_0.z;
    outH_0[_S190 + u32(7)] = s0_0.height_0;
    return;
}

fn pack_multibounce_cavity_0( rho_in_0 : vec3<f32>,  v_in_1 : f32,  beta_in_0 : f32) -> vec4<f32>
{
    const _S192 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S193 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    var rho_0 : vec3<f32> = clamp(rho_in_0, _S192, _S193);
    var V_0 : f32 = clamp(v_in_1, 0.0f, 1.0f);
    var beta_0 : f32 = clamp(beta_in_0, 0.0f, 0.98000001907348633f);
    if(V_0 == 0.0f)
    {
        return vec4<f32>(rho_0, 0.0f);
    }
    var occ_0 : f32 = (1.0f - V_0) * beta_0;
    var _S194 : f32 = max(1.0f - max(rho_0.x, max(rho_0.y, rho_0.z)) * occ_0, V_0);
    return vec4<f32>(clamp(rho_0 * (vec3<f32>(_S194) / max(_S193 - rho_0 * vec3<f32>(occ_0), vec3<f32>(V_0, V_0, V_0))), _S192, rho_0), clamp(V_0 / _S194, V_0, 1.0f));
}

@compute
@workgroup_size(64, 1, 1)
fn cs_diag_cavity(@builtin(global_invocation_id) gid_2 : vec3<u32>)
{
    var i_0 : u32 = gid_2.x;
    if((i_0 >= u32(128)))
    {
        return;
    }
    var _S195 : u32 = i_0 * u32(8);
    var res_0 : vec4<f32> = pack_multibounce_cavity_0(vec3<f32>(u_ultra_0[_S195], u_ultra_0[_S195 + u32(1)], u_ultra_0[_S195 + u32(2)]), u_ultra_0[_S195 + u32(3)], u_ultra_0[_S195 + u32(4)]);
    var _S196 : u32 = i_0 * u32(4);
    outH_0[_S196] = res_0.x;
    outH_0[_S196 + u32(1)] = res_0.y;
    outH_0[_S196 + u32(2)] = res_0.z;
    outH_0[_S196 + u32(3)] = res_0.w;
    return;
}

