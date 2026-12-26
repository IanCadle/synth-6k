struct CasCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) origin_0 : vec4<i32>,
    @align(16) sigEta0_0 : vec4<f32>,
    @align(16) sigEta1_0 : vec4<f32>,
    @align(16) aScale0_0 : vec4<f32>,
    @align(16) aScale1_0 : vec4<f32>,
    @align(16) lam2_0_0 : vec4<f32>,
    @align(16) lam2_1_0 : vec4<f32>,
};

@binding(1) @group(0) var<uniform> u_cas_0 : CasCfg_std140_0;
struct PresetCore_std140_0
{
    @align(16) data_0 : array<vec4<f32>, i32(544)>,
};

@binding(0) @group(0) var<uniform> u_preset_0 : PresetCore_std140_0;
@binding(2) @group(0) var<storage, read> parentW_0 : array<f32>;

@binding(4) @group(0) var<storage, read> parentULog_0 : array<f32>;

@binding(3) @group(0) var<storage, read> refOrScafW_0 : array<f32>;

@binding(6) @group(0) var<storage, read_write> uLogOut_0 : array<f32>;

@binding(5) @group(0) var<storage, read_write> childW_0 : array<f32>;

fn rsqrt_0( x_0 : f32) -> f32
{
    return 1.0f / sqrt(x_0);
}

fn p_f32_0( idx_0 : u32) -> f32
{
    return u_preset_0.data_0[(idx_0 >> (u32(2)))][(idx_0 & (u32(3)))];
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

fn pcg_u32_0( v_in_0 : u32) -> u32
{
    var h_0 : u32 = ((v_in_0 ^ (((v_in_0 >> (u32(16))))))) * u32(2146121005);
    var h_1 : u32 = ((h_0 ^ (((h_0 >> (u32(15))))))) * u32(2221713035);
    return (h_1 ^ (((h_1 >> (u32(16))))));
}

fn hash4_u32_0( x_1 : u32,  y_0 : u32,  seed_0 : u32) -> vec4<f32>
{
    var h0_0 : u32 = pcg_u32_0(((((x_1 * u32(2654435761)) ^ ((y_0 * u32(2246822519))))) ^ ((seed_0 * u32(3266489917)))));
    var h1_0 : u32 = pcg_u32_0(h0_0 * u32(668265261) + u32(374761393));
    var h2_0 : u32 = pcg_u32_0(h1_0 * u32(2654435761) + u32(2246822507));
    return vec4<f32>(f32(h0_0), f32(h1_0), f32(h2_0), f32(pcg_u32_0(h2_0 * u32(3266489917) + u32(668265261)))) * vec4<f32>(2.32830643653869629e-10f);
}

fn box_muller_0( h_2 : vec2<f32>) -> vec2<f32>
{
    var r_1 : f32 = sqrt(-2.0f * log(max(h_2.x, 9.99999997475242708e-07f)));
    var th_0 : f32 = 6.28318548202514648f * h_2.y;
    return vec2<f32>(r_1 * cos(th_0), r_1 * sin(th_0));
}

fn raw_4k_rms_0( ch_0 : u32,  j_glob_0 : u32,  l_0 : u32) -> f32
{
    var base_0 : u32;
    if(j_glob_0 <= u32(3))
    {
        if(ch_0 == u32(0))
        {
            base_0 = u32(672);
        }
        else
        {
            if(ch_0 == u32(1))
            {
                base_0 = u32(720);
            }
            else
            {
                if(ch_0 == u32(2))
                {
                    base_0 = u32(738);
                }
                else
                {
                    base_0 = u32(756);
                }
            }
        }
        return max(p_f32_0(base_0 + (j_glob_0 - u32(1)) * u32(6) + l_0), 0.0f);
    }
    if(j_glob_0 <= u32(7))
    {
        return max(p_f32_0(u32(1104) + ch_0 * u32(24) + (j_glob_0 - u32(4)) * u32(6) + l_0), 0.0f);
    }
    if(j_glob_0 == u32(8))
    {
        var _S2 : f32 = max(p_f32_0(u32(1098) + ch_0), 0.0f);
        var base7_0 : u32 = u32(1104) + ch_0 * u32(24) + u32(18);
        base_0 = u32(0);
        var sumSq_0 : f32 = 0.0f;
        for(;;)
        {
            if(base_0 < u32(6))
            {
            }
            else
            {
                break;
            }
            var _S3 : f32 = max(p_f32_0(base7_0 + base_0), 0.0f);
            var sumSq_1 : f32 = sumSq_0 + _S3 * _S3;
            base_0 = base_0 + u32(1);
            sumSq_0 = sumSq_1;
        }
        var _S4 : f32 = max(p_f32_0(base7_0 + l_0), 0.0f);
        var w_dir_0 : f32;
        if(sumSq_0 > 1.00000001335143196e-10f)
        {
            w_dir_0 = _S4 * sqrt(6.0f / max(sumSq_0, 9.999999960041972e-13f));
        }
        else
        {
            w_dir_0 = 1.0f;
        }
        return _S2 * w_dir_0;
    }
    return 0.0f;
}

fn fine_rms_0( ch_1 : u32,  j_glob_1 : u32,  l_1 : u32,  h_sc_0 : f32) -> f32
{
    var s_0 : f32 = raw_4k_rms_0(ch_1, j_glob_1, l_1) * h_sc_0;
    var _S5 : f32;
    if(ch_1 == u32(0))
    {
        _S5 = s_0 * h_sc_0;
    }
    else
    {
        _S5 = s_0;
    }
    return _S5;
}

fn cas_a_scale_0( l_2 : u32) -> f32
{
    var _S6 : f32;
    if(l_2 < u32(4))
    {
        _S6 = u_cas_0.aScale0_0[l_2];
    }
    else
    {
        _S6 = u_cas_0.aScale1_0[l_2 - u32(4)];
    }
    return _S6;
}

fn cas_sig_eta_0( l_3 : u32) -> f32
{
    var _S7 : f32;
    if(l_3 < u32(4))
    {
        _S7 = u_cas_0.sigEta0_0[l_3];
    }
    else
    {
        _S7 = u_cas_0.sigEta1_0[l_3 - u32(4)];
    }
    return _S7;
}

fn cas_lam2_0( l_4 : u32) -> f32
{
    var _S8 : f32;
    if(l_4 < u32(4))
    {
        _S8 = u_cas_0.lam2_0_0[l_4];
    }
    else
    {
        _S8 = u_cas_0.lam2_1_0[l_4 - u32(4)];
    }
    return _S8;
}

fn double_phase_0( z_0 : vec2<f32>) -> vec2<f32>
{
    var m2_0 : f32 = dot(z_0, z_0);
    var _S9 : vec2<f32>;
    if(m2_0 > 9.99999982451670044e-15f)
    {
        var _S10 : f32 = z_0.x;
        var _S11 : f32 = z_0.y;
        _S9 = vec2<f32>(_S10 * _S10 - _S11 * _S11, 2.0f * _S10 * _S11) / vec2<f32>(max(m2_0, 9.99999982451670044e-15f));
    }
    else
    {
        _S9 = vec2<f32>(0.0f, 0.0f);
    }
    return _S9;
}

fn safe_cunit_0( v_1 : vec2<f32>,  z_fb_0 : vec2<f32>) -> vec2<f32>
{
    var m2_1 : f32 = dot(v_1, v_1);
    var _S12 : vec2<f32>;
    if(m2_1 > 9.999999960041972e-13f)
    {
        _S12 = v_1 * vec2<f32>(rsqrt_0(max(m2_1, 9.999999960041972e-13f)));
    }
    else
    {
        _S12 = z_fb_0;
    }
    return _S12;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_kahane_fine(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var W_0 : u32 = u_cas_0.dims_0.x;
    var _S13 : u32 = gid_0.x;
    var _S14 : bool;
    if(_S13 >= W_0)
    {
        _S14 = true;
    }
    else
    {
        _S14 = (gid_0.y) >= W_0;
    }
    if(_S14)
    {
        return;
    }
    var fullW_0 : u32 = u_cas_0.dims_0.y;
    var level_0 : u32 = u_cas_0.dims_0.z;
    var ch_2 : u32 = u_cas_0.dims_0.w;
    var _S15 : u32 = u32(max(p_f32_0(u32(2)), 1.0f)) + u32(max(u_cas_0.origin_0.w, i32(0))) + ch_2 * u32(4099);
    var _S16 : u32 = _S15 + level_0 * u32(997);
    var unb_0 : u32;
    if((p_f32_0(u32(14))) > 0.5f)
    {
        unb_0 = u32(1);
    }
    else
    {
        unb_0 = u32(0);
    }
    var _S17 : bool = unb_0 != u32(0);
    var gx_0 : u32;
    if(_S17)
    {
        gx_0 = u32(u_cas_0.origin_0.x + i32(_S13) + i32(1048576));
    }
    else
    {
        var _S18 : i32 = pmod_i32_0(u_cas_0.origin_0.x + i32(_S13), i32(fullW_0));
        gx_0 = u32(_S18);
    }
    var gy_0 : u32;
    if(_S17)
    {
        gy_0 = u32(u_cas_0.origin_0.y + i32(gid_0.y) + i32(1048576));
    }
    else
    {
        var _S19 : i32 = pmod_i32_0(u_cas_0.origin_0.y + i32(gid_0.y), i32(fullW_0));
        gy_0 = u32(_S19);
    }
    var _S20 : u32 = gid_0.y;
    var _S21 : u32 = _S20 * W_0 + _S13;
    var _S22 : u32 = W_0 * W_0;
    var _S23 : u32 = max((W_0 >> (u32(1))), u32(1));
    var _S24 : u32 = _S23 * _S23;
    var _S25 : u32 = _S23 - u32(1);
    var _S26 : u32 = min((_S20 >> (u32(1))), _S25) * _S23 + min((_S13 >> (u32(1))), _S25);
    var j0_0 : u32 = level_0 - u32(1);
    var _S27 : f32 = clamp(p_f32_0(u32(664) + j0_0), 0.0f, 1.0f);
    var _S28 : f32 = clamp(p_f32_0(u32(667)), 0.0f, 1.0f);
    var _S29 : f32 = clamp(p_f32_0(u32(668)), 0.0f, 1.0f);
    var fullSz_0 : u32 = (fullW_0 << (level_0));
    var _S30 : f32 = f32(fullSz_0) * 0.000244140625f;
    var pRe_0 : array<f32, i32(6)>;
    var pIm_0 : array<f32, i32(6)>;
    var pLogU_0 : array<f32, i32(6)>;
    var _S31 : u32 = (gx_0 >> (u32(1)));
    var _S32 : u32 = (gy_0 >> (u32(1)));
    var _S33 : u32 = _S15 + u32(3988);
    var l_5 : u32 = u32(0);
    for(;;)
    {
        if(l_5 < u32(6))
        {
        }
        else
        {
            break;
        }
        var s_pair_0 : u32 = (l_5 >> (u32(1)));
        var is_odd_0 : u32 = (l_5 & (u32(1)));
        if((u_cas_0.origin_0.z) != i32(0))
        {
            var baseP_0 : u32 = s_pair_0 * u32(4) * _S24;
            var _S34 : u32 = is_odd_0 * u32(2);
            pRe_0[l_5] = parentW_0[baseP_0 + _S34 * _S24 + _S26];
            pIm_0[l_5] = parentW_0[baseP_0 + (_S34 + u32(1)) * _S24 + _S26];
            pLogU_0[l_5] = parentULog_0[l_5 * _S24 + _S26];
        }
        else
        {
            var baseS_0 : u32 = s_pair_0 * u32(4) * _S22;
            var _S35 : u32 = is_odd_0 * u32(2);
            pRe_0[l_5] = refOrScafW_0[baseS_0 + _S35 * _S22 + _S21];
            pIm_0[l_5] = refOrScafW_0[baseS_0 + (_S35 + u32(1)) * _S22 + _S21];
            pLogU_0[l_5] = sqrt(clamp(p_f32_0(u32(714) + l_5), 0.0f, 2.20000004768371582f)) * box_muller_0(hash4_u32_0(_S31, _S32, _S33 + l_5 * u32(131)).xy).x;
        }
        l_5 = l_5 + u32(1);
    }
    var j_shift_0 : u32;
    if(fullSz_0 == u32(2048))
    {
        j_shift_0 = u32(1);
    }
    else
    {
        if(fullSz_0 == u32(1024))
        {
            unb_0 = u32(2);
        }
        else
        {
            unb_0 = u32(0);
        }
        j_shift_0 = unb_0;
    }
    var _S36 : u32 = level_0 + j_shift_0;
    l_5 = u32(0);
    for(;;)
    {
        if(l_5 < u32(6))
        {
        }
        else
        {
            break;
        }
        var s_target_0 : f32 = fine_rms_0(ch_2, _S36, l_5, _S30);
        var _S37 : f32 = _S27 * pLogU_0[l_5];
        var _S38 : u32 = j0_0 * u32(36);
        var _S39 : u32 = l_5 * u32(6);
        var _S40 : u32 = u32(882) + _S38 + _S39;
        var lp_0 : u32 = u32(0);
        var u_acc_0 : f32 = _S37;
        for(;;)
        {
            if(lp_0 < u32(6))
            {
            }
            else
            {
                break;
            }
            var u_acc_1 : f32 = u_acc_0 + p_f32_0(_S40 + lp_0) * pLogU_0[lp_0];
            lp_0 = lp_0 + u32(1);
            u_acc_0 = u_acc_1;
        }
        var h_rng_0 : vec4<f32> = hash4_u32_0(gx_0, gy_0, _S16 + l_5 * u32(131));
        var u_raw_0 : f32 = u_acc_0 * cas_a_scale_0(l_5) + cas_sig_eta_0(l_5) * box_muller_0(h_rng_0.xy).x;
        uLogOut_0[l_5 * _S22 + _S21] = u_raw_0;
        var m_mag_0 : f32 = s_target_0 * exp(clamp(u_raw_0, -2.20000004768371582f, 2.20000004768371582f) - cas_lam2_0(l_5));
        var _S41 : u32 = u32(990) + _S38 + _S39;
        var gRe_0 : array<f32, i32(3)>;
        var gIm_0 : array<f32, i32(3)>;
        var d_0 : u32 = u32(0);
        var gNorm2_0 : f32 = 0.0f;
        for(;;)
        {
            if(d_0 < u32(3))
            {
            }
            else
            {
                break;
            }
            var _S42 : u32 = _S41 + d_0 * u32(2);
            var _S43 : f32 = p_f32_0(_S42);
            gRe_0[d_0] = _S43;
            var _S44 : f32 = p_f32_0(_S42 + u32(1));
            gIm_0[d_0] = _S44;
            var gNorm2_1 : f32 = gNorm2_0 + (_S43 * _S43 + _S44 * _S44);
            d_0 = d_0 + u32(1);
            gNorm2_0 = gNorm2_1;
        }
        var _S45 : f32 = min(1.0f, 0.99500000476837158f / max(sqrt(max(gNorm2_0, 9.99999982451670044e-15f)), 1.00000001168609742e-07f));
        var z_ang_0 : f32 = h_rng_0.z * 6.28318548202514648f;
        var z_fb_1 : vec2<f32> = vec2<f32>(cos(z_ang_0), sin(z_ang_0));
        var _S46 : vec2<f32> = vec2<f32>(sqrt(max(0.0f, 1.0f - min(gNorm2_0 * _S45 * _S45, 0.99002498388290405f)))) * z_fb_1;
        var d_1 : u32 = u32(0);
        var V_ph_0 : vec2<f32> = _S46;
        for(;;)
        {
            if(d_1 < u32(3))
            {
            }
            else
            {
                break;
            }
            var lp_1 : u32 = (l_5 + u32(5) + d_1) % u32(6);
            var pz_0 : vec2<f32> = vec2<f32>(pRe_0[lp_1], pIm_0[lp_1]);
            var dp_0 : vec2<f32> = double_phase_0(pz_0);
            var gr_0 : f32 = gRe_0[d_1] * _S45;
            var gi_0 : f32 = gIm_0[d_1] * _S45;
            var _S47 : f32 = dp_0.x;
            var _S48 : f32 = dp_0.y;
            var V_ph_1 : vec2<f32> = V_ph_0 + vec2<f32>(clamp(pow(max(length(pz_0), 1.00000001168609742e-07f) / max(fine_rms_0(ch_2, min(_S36 + u32(1), u32(8)), lp_1, _S30), 0.00000999999974738f), _S28), 0.0f, 2.5f)) * vec2<f32>(gr_0 * _S47 - gi_0 * _S48, gr_0 * _S48 + gi_0 * _S47);
            d_1 = d_1 + u32(1);
            V_ph_0 = V_ph_1;
        }
        var syn_z_0 : vec2<f32> = vec2<f32>(m_mag_0) * safe_cunit_0(V_ph_0, z_fb_1);
        var is_odd_1 : u32 = (l_5 & (u32(1)));
        var baseC_0 : u32 = ((l_5 >> (u32(1)))) * u32(4) * _S22;
        var out_z_0 : vec2<f32>;
        if(ch_2 == u32(0))
        {
            var _S49 : u32 = is_odd_1 * u32(2);
            out_z_0 = vec2<f32>(refOrScafW_0[baseC_0 + _S49 * _S22 + _S21], refOrScafW_0[baseC_0 + (_S49 + u32(1)) * _S22 + _S21]) * vec2<f32>(_S29) + syn_z_0;
        }
        else
        {
            var s_h_0 : f32 = fine_rms_0(u32(0), _S36, l_5, _S30);
            if(s_h_0 > 9.99999997475242708e-07f)
            {
                _S14 = s_target_0 > 1.00000001168609742e-07f;
            }
            else
            {
                _S14 = false;
            }
            if(_S14)
            {
                if(ch_2 == u32(1))
                {
                    unb_0 = u32(774);
                }
                else
                {
                    if(ch_2 == u32(2))
                    {
                        unb_0 = u32(810);
                    }
                    else
                    {
                        unb_0 = u32(846);
                    }
                }
                var rhoBase_0 : u32 = unb_0 + (j0_0 * u32(6) + l_5) * u32(2);
                var rho_0 : vec2<f32> = vec2<f32>(p_f32_0(rhoBase_0), p_f32_0(rhoBase_0 + u32(1)));
                var rLen_0 : f32 = length(rho_0);
                if(rLen_0 > 0.93999999761581421f)
                {
                    out_z_0 = rho_0 * vec2<f32>((0.93999999761581421f / rLen_0));
                }
                else
                {
                    out_z_0 = rho_0;
                }
                var _S50 : u32 = is_odd_1 * u32(2);
                var _S51 : f32 = refOrScafW_0[baseC_0 + _S50 * _S22 + _S21];
                var _S52 : f32 = refOrScafW_0[baseC_0 + (_S50 + u32(1)) * _S22 + _S21];
                var _S53 : f32 = out_z_0.x;
                var _S54 : f32 = out_z_0.y;
                out_z_0 = vec2<f32>((s_target_0 / s_h_0)) * vec2<f32>(_S53 * _S51 - _S54 * _S52, _S53 * _S52 + _S54 * _S51) + vec2<f32>(sqrt(max(1.0f - dot(out_z_0, out_z_0), 0.0f))) * syn_z_0;
            }
            else
            {
                out_z_0 = syn_z_0;
            }
        }
        var _S55 : u32 = is_odd_1 * u32(2);
        childW_0[baseC_0 + _S55 * _S22 + _S21] = out_z_0.x;
        childW_0[baseC_0 + (_S55 + u32(1)) * _S22 + _S21] = out_z_0.y;
        l_5 = l_5 + u32(1);
    }
    return;
}

fn coarse_rms_0( ch_3 : u32,  j_glob_2 : u32,  l_6 : u32,  h_sc_1 : f32) -> f32
{
    var s_1 : f32 = raw_4k_rms_0(ch_3, j_glob_2, l_6) * 0.125f;
    var _S56 : f32;
    if(ch_3 == u32(0))
    {
        _S56 = s_1 * h_sc_1;
    }
    else
    {
        _S56 = s_1;
    }
    return _S56;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_kahane_coarse(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var W_1 : u32 = u_cas_0.dims_0.x;
    var _S57 : u32 = gid_1.x;
    var _S58 : bool;
    if(_S57 >= W_1)
    {
        _S58 = true;
    }
    else
    {
        _S58 = (gid_1.y) >= W_1;
    }
    if(_S58)
    {
        return;
    }
    var fullSz_1 : u32 = u_cas_0.dims_0.y;
    var j_glob_3 : u32 = u_cas_0.dims_0.z;
    var ch_4 : u32 = u_cas_0.dims_0.w;
    var _S59 : u32 = gid_1.y;
    var _S60 : u32 = _S59 * W_1 + _S57;
    var _S61 : u32 = W_1 * W_1;
    var l_7 : u32;
    if(((u32(2048) >> ((j_glob_3 - u32(1))))) > ((fullSz_1 >> (u32(4)))))
    {
        l_7 = u32(0);
        for(;;)
        {
            if(l_7 < u32(6))
            {
            }
            else
            {
                break;
            }
            var baseC_1 : u32 = ((l_7 >> (u32(1)))) * u32(4) * _S61;
            var _S62 : u32 = ((l_7 & (u32(1)))) * u32(2);
            childW_0[baseC_1 + _S62 * _S61 + _S60] = 0.0f;
            childW_0[baseC_1 + (_S62 + u32(1)) * _S61 + _S60] = 0.0f;
            uLogOut_0[l_7 * _S61 + _S60] = 0.0f;
            l_7 = l_7 + u32(1);
        }
        return;
    }
    var _S63 : u32 = u32(max(p_f32_0(u32(2)), 1.0f)) + u32(max(u_cas_0.origin_0.z, i32(0))) + u32(31337) + ch_4 * u32(7919) + j_glob_3 * u32(1013);
    var _S64 : f32 = f32(fullSz_1) * 0.000244140625f;
    var _S65 : f32 = clamp(p_f32_0(u32(663)), 0.0f, 0.92000001668930054f);
    var _S66 : f32 = clamp(p_f32_0(u32(667)), 0.0f, 1.0f);
    var _S67 : u32 = max((W_1 >> (u32(1))), u32(1));
    var _S68 : u32 = _S67 * _S67;
    var _S69 : u32 = _S67 - u32(1);
    var _S70 : u32 = min((_S59 >> (u32(1))), _S69) * _S67 + min((_S57 >> (u32(1))), _S69);
    var g_mac_0 : vec2<f32> = vec2<f32>(p_f32_0(u32(658)), p_f32_0(u32(659)));
    var g_len_0 : f32 = length(g_mac_0);
    var g_mac_1 : vec2<f32>;
    if(g_len_0 > 0.94999998807907104f)
    {
        g_mac_1 = g_mac_0 * vec2<f32>((0.94999998807907104f / g_len_0));
    }
    else
    {
        g_mac_1 = g_mac_0;
    }
    var _S71 : f32 = sqrt(max(0.0f, 1.0f - dot(g_mac_1, g_mac_1)));
    var _S72 : bool = (u_cas_0.origin_0.x) != i32(0);
    var _S73 : bool = (u_cas_0.origin_0.y) != i32(0);
    var p_log_0 : f32;
    if(ch_4 == u32(1))
    {
        p_log_0 = p_f32_0(u32(661));
    }
    else
    {
        p_log_0 = p_f32_0(u32(662));
    }
    var rho_1 : f32 = clamp(p_log_0, -0.89999997615814209f, 0.89999997615814209f);
    var _S74 : f32 = sqrt(max(1.0f - rho_1 * rho_1, 0.0f));
    l_7 = u32(0);
    for(;;)
    {
        if(l_7 < u32(6))
        {
        }
        else
        {
            break;
        }
        var is_odd_2 : u32 = (l_7 & (u32(1)));
        var _S75 : u32 = ((l_7 >> (u32(1)))) * u32(4);
        var baseC_2 : u32 = _S75 * _S61;
        var s_target_1 : f32 = coarse_rms_0(ch_4, j_glob_3, l_7, _S64);
        const _S76 : vec2<f32> = vec2<f32>(0.0f, 0.0f);
        var p_z_0 : vec2<f32>;
        var s_par_0 : f32;
        if(_S72)
        {
            var baseP_1 : u32 = _S75 * _S68;
            var _S77 : u32 = is_odd_2 * u32(2);
            var _S78 : vec2<f32> = vec2<f32>(parentW_0[baseP_1 + _S77 * _S68 + _S70], parentW_0[baseP_1 + (_S77 + u32(1)) * _S68 + _S70]);
            var _S79 : f32 = max(coarse_rms_0(ch_4, j_glob_3 + u32(1), l_7, _S64), 0.00000999999974738f);
            p_log_0 = parentULog_0[l_7 * _S68 + _S70];
            p_z_0 = _S78;
            s_par_0 = _S79;
        }
        else
        {
            p_log_0 = 0.0f;
            p_z_0 = _S76;
            s_par_0 = 0.00000999999974738f;
        }
        var h_rng_1 : vec4<f32> = hash4_u32_0(_S57, _S59, _S63 + l_7 * u32(131));
        var u_raw_1 : f32 = _S65 * cas_a_scale_0(l_7) * p_log_0 + cas_sig_eta_0(l_7) * box_muller_0(h_rng_1.xy).x;
        uLogOut_0[l_7 * _S61 + _S60] = u_raw_1;
        if(s_target_1 <= 1.00000001168609742e-07f)
        {
            var _S80 : u32 = is_odd_2 * u32(2);
            childW_0[baseC_2 + _S80 * _S61 + _S60] = 0.0f;
            childW_0[baseC_2 + (_S80 + u32(1)) * _S61 + _S60] = 0.0f;
            l_7 = l_7 + u32(1);
            continue;
        }
        var m_mag_1 : f32 = s_target_1 * exp(clamp(u_raw_1, -1.5f, 1.5f) - cas_lam2_0(l_7));
        var z_ang_1 : f32 = h_rng_1.z * 6.28318548202514648f;
        var z_fb_2 : vec2<f32> = vec2<f32>(cos(z_ang_1), sin(z_ang_1));
        var V_ph_2 : vec2<f32> = vec2<f32>(_S71) * z_fb_2;
        if(_S72)
        {
            _S58 = (dot(p_z_0, p_z_0)) > 9.99999982451670044e-15f;
        }
        else
        {
            _S58 = false;
        }
        var V_ph_3 : vec2<f32>;
        if(_S58)
        {
            var dp_1 : vec2<f32> = double_phase_0(p_z_0);
            var _S81 : f32 = g_mac_1.x;
            var _S82 : f32 = dp_1.x;
            var _S83 : f32 = g_mac_1.y;
            var _S84 : f32 = dp_1.y;
            V_ph_3 = V_ph_2 + vec2<f32>(clamp(pow(max(length(p_z_0), 1.00000001168609742e-07f) / s_par_0, _S66), 0.0f, 2.20000004768371582f)) * vec2<f32>(_S81 * _S82 - _S83 * _S84, _S81 * _S84 + _S83 * _S82);
        }
        else
        {
            V_ph_3 = V_ph_2;
        }
        var syn_z_1 : vec2<f32> = vec2<f32>(m_mag_1) * safe_cunit_0(V_ph_3, z_fb_2);
        var out_z_1 : vec2<f32>;
        if(_S73)
        {
            var s_ref_0 : f32 = coarse_rms_0(ch_4 - u32(1), j_glob_3, l_7, _S64);
            if(s_ref_0 > 9.99999997475242708e-07f)
            {
                var _S85 : u32 = is_odd_2 * u32(2);
                out_z_1 = vec2<f32>((rho_1 * (s_target_1 / s_ref_0))) * vec2<f32>(refOrScafW_0[baseC_2 + _S85 * _S61 + _S60], refOrScafW_0[baseC_2 + (_S85 + u32(1)) * _S61 + _S60]) + vec2<f32>(_S74) * syn_z_1;
            }
            else
            {
                out_z_1 = syn_z_1;
            }
        }
        else
        {
            out_z_1 = syn_z_1;
        }
        var _S86 : u32 = is_odd_2 * u32(2);
        childW_0[baseC_2 + _S86 * _S61 + _S60] = out_z_1.x;
        childW_0[baseC_2 + (_S86 + u32(1)) * _S61 + _S60] = out_z_1.y;
        l_7 = l_7 + u32(1);
    }
    return;
}

