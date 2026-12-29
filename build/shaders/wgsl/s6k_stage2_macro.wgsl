struct MacCfg_std140_0
{
    @align(16) origin_0 : vec4<i32>,
    @align(16) params_0 : vec4<u32>,
    @align(16) faux_0 : vec4<f32>,
};

@binding(1) @group(0) var<uniform> u_mac_0 : MacCfg_std140_0;
@binding(2) @group(0) var<storage, read> srcScalar_0 : array<f32>;

@binding(3) @group(0) var<storage, read_write> coarseMac_0 : array<vec4<f32>>;

@binding(4) @group(0) var<storage, read_write> tileH_0 : array<f32>;

@binding(5) @group(0) var<storage, read_write> tileAlbR0_0 : array<u32>;

@binding(6) @group(0) var<storage, read_write> tileAlbR1_0 : array<u32>;

struct PresetCore_std140_0
{
    @align(16) data_0 : array<vec4<f32>, i32(544)>,
};

@binding(0) @group(0) var<uniform> u_preset_0 : PresetCore_std140_0;
@binding(7) @group(0) var<storage, read> tileExtra_0 : array<u32>;

@compute
@workgroup_size(8, 8, 1)
fn cs_pack_coarse_mac(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var W_0 : u32 = u_mac_0.params_0.y;
    var _S1 : u32 = gid_0.x;
    var _S2 : bool;
    if((_S1 >= W_0))
    {
        _S2 = true;
    }
    else
    {
        _S2 = ((gid_0.y) >= W_0);
    }
    if(_S2)
    {
        return;
    }
    var _S3 : u32 = W_0 - u32(1);
    var _S4 : array<f32, i32(5)> = array<f32, i32(5)>( 0.125f, 0.25f, 0.25f, 0.25f, 0.125f );
    var dy_0 : u32 = u32(0);
    var v_0 : f32 = 0.0f;
    loop
    {
        if((dy_0 < u32(5)))
        {
        }
        else
        {
            break;
        }
        var _S5 : u32 = (((gid_0.y + W_0 + dy_0 - u32(2)) & (_S3))) * W_0;
        var dx_0 : u32 = u32(0);
        var rs_0 : f32 = 0.0f;
        loop
        {
            if((dx_0 < u32(5)))
            {
            }
            else
            {
                break;
            }
            var rs_1 : f32 = rs_0 + _S4[dx_0] * srcScalar_0[_S5 + (((_S1 + W_0 + dx_0 - u32(2)) & (_S3)))];
            dx_0 = dx_0 + u32(1);
            rs_0 = rs_1;
        }
        var v_1 : f32 = v_0 + _S4[dy_0] * rs_0;
        dy_0 = dy_0 + u32(1);
        v_0 = v_1;
    }
    var idx_0 : u32 = gid_0.y * W_0 + _S1;
    var ch_0 : u32 = u_mac_0.params_0.x;
    var cur_0 : vec4<f32> = coarseMac_0[idx_0];
    if(ch_0 == u32(0))
    {
        cur_0[i32(0)] = v_0;
    }
    else
    {
        if(ch_0 == u32(1))
        {
            cur_0[i32(1)] = v_0;
        }
        else
        {
            if(ch_0 == u32(2))
            {
                cur_0[i32(2)] = v_0;
            }
            else
            {
                cur_0[i32(3)] = v_0;
            }
        }
    }
    coarseMac_0[idx_0] = cur_0;
    return;
}

fn pmod_i32_0( v_2 : i32,  p_0 : i32) -> i32
{
    var r_0 : i32 = v_2 % p_0;
    var _S6 : i32;
    if((r_0 < i32(0)))
    {
        _S6 = r_0 + p_0;
    }
    else
    {
        _S6 = r_0;
    }
    return _S6;
}

fn bspline_w_0( t_0 : f32) -> vec4<f32>
{
    var t2_0 : f32 = t_0 * t_0;
    var t3_0 : f32 = t2_0 * t_0;
    var omt_0 : f32 = 1.0f - t_0;
    return vec4<f32>(omt_0 * omt_0 * omt_0, 3.0f * t3_0 - 6.0f * t2_0 + 4.0f, -3.0f * t3_0 + 3.0f * t2_0 + 3.0f * t_0 + 1.0f, t3_0) * vec4<f32>(0.1666666716337204f);
}

fn unpack2f16_0( p_1 : u32) -> vec2<f32>
{
    return vec2<f32>((unpack2x16float(((p_1 & (u32(65535))))).x), (unpack2x16float(((((p_1 >> (u32(16)))) & (u32(65535))))).x));
}

fn cbrt_safe_0( x_0 : f32) -> f32
{
    var _S7 : f32;
    if((x_0 > 0.0f))
    {
        _S7 = pow(x_0, 0.3333333432674408f);
    }
    else
    {
        _S7 = 0.0f;
    }
    return _S7;
}

fn linear_to_oklab_0( rgb_in_0 : vec3<f32>) -> vec3<f32>
{
    var rgb_0 : vec3<f32> = clamp(rgb_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var _S8 : f32 = rgb_0.x;
    var _S9 : f32 = rgb_0.y;
    var _S10 : f32 = rgb_0.z;
    var l_0 : f32 = cbrt_safe_0(0.41222146153450012f * _S8 + 0.53633254766464233f * _S9 + 0.051445994526147842f * _S10);
    var m_0 : f32 = cbrt_safe_0(0.21190349757671356f * _S8 + 0.68069952726364136f * _S9 + 0.10739696025848389f * _S10);
    var s_0 : f32 = cbrt_safe_0(0.088302463293075562f * _S8 + 0.28171885013580322f * _S9 + 0.6299787163734436f * _S10);
    return vec3<f32>(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.0040720468387007713f * s_0, 1.9779984951019287f * l_0 - 2.4285922050476074f * m_0 + 0.45059370994567871f * s_0, 0.025904037058353424f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}

fn p_f32_0( idx_1 : u32) -> f32
{
    return u_preset_0.data_0[(idx_1 >> (u32(2)))][(idx_1 & (u32(3)))];
}

fn oklab_to_linear_0( lab_0 : vec3<f32>) -> vec3<f32>
{
    var _S11 : f32 = lab_0.x;
    var _S12 : f32 = lab_0.y;
    var _S13 : f32 = lab_0.z;
    var l_1 : f32 = _S11 + 0.39633777737617493f * _S12 + 0.21580375730991364f * _S13;
    var m_1 : f32 = _S11 - 0.10556134581565857f * _S12 - 0.063854172825813293f * _S13;
    var s_1 : f32 = _S11 - 0.089484177529811859f * _S12 - 1.2914855480194092f * _S13;
    var l_2 : f32 = l_1 * l_1 * l_1;
    var m_2 : f32 = m_1 * m_1 * m_1;
    var s_2 : f32 = s_1 * s_1 * s_1;
    return clamp(vec3<f32>(4.0767416954040527f * l_2 - 3.3077116012573242f * m_2 + 0.23096993565559387f * s_2, -1.2684379816055298f * l_2 + 2.6097574234008789f * m_2 - 0.34131938219070435f * s_2, -0.0041960864327847958f * l_2 - 0.70341861248016357f * m_2 + 1.7076146602630615f * s_2), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
}

fn pack2f16_0( v_3 : vec2<f32>) -> u32
{
    return ((((pack2x16float(vec2f((v_3.x),0.0))) & (u32(65535)))) | ((((((pack2x16float(vec2f((v_3.y),0.0))) & (u32(65535)))) << (u32(16))))));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_add_coarse_field(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var tileW_0 : u32 = u32(u_mac_0.origin_0.z);
    var _S14 : u32 = gid_1.x;
    var _S15 : bool;
    if((_S14 >= tileW_0))
    {
        _S15 = true;
    }
    else
    {
        _S15 = ((gid_1.y) >= tileW_0);
    }
    if(_S15)
    {
        return;
    }
    var fullSz_0 : i32 = u_mac_0.origin_0.w;
    var macW_0 : u32 = u_mac_0.params_0.y;
    var _S16 : i32 = i32(macW_0 - u32(1));
    var _S17 : bool = (u_mac_0.params_0.x) == u32(1);
    var gridSz_0 : i32;
    if(_S17)
    {
        gridSz_0 = i32(u_mac_0.params_0.z);
    }
    else
    {
        gridSz_0 = fullSz_0;
    }
    var gx_0 : i32 = pmod_i32_0(u_mac_0.origin_0.x + i32(_S14), gridSz_0);
    var _S18 : u32 = gid_1.y;
    var gy_0 : i32 = pmod_i32_0(u_mac_0.origin_0.y + i32(_S18), gridSz_0);
    var _S19 : f32 = f32(gridSz_0);
    var _S20 : f32 = f32(macW_0);
    var fx_0 : f32 = (f32(gx_0) + 0.5f) / _S19 * _S20 - 0.5f;
    var fy_0 : f32 = (f32(gy_0) + 0.5f) / _S19 * _S20 - 0.5f;
    var ix_0 : i32 = i32(floor(fx_0));
    var iy_0 : i32 = i32(floor(fy_0));
    var wx_0 : vec4<f32> = bspline_w_0(fx_0 - f32(ix_0));
    var wy_0 : vec4<f32> = bspline_w_0(fy_0 - f32(iy_0));
    var _S21 : array<f32, i32(4)> = array<f32, i32(4)>( wx_0.x, wx_0.y, wx_0.z, wx_0.w );
    var _S22 : array<f32, i32(4)> = array<f32, i32(4)>( wy_0.x, wy_0.y, wy_0.z, wy_0.w );
    const _S23 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var oy_0 : i32 = i32(0);
    var mac_0 : vec4<f32> = _S23;
    loop
    {
        if((oy_0 < i32(4)))
        {
        }
        else
        {
            break;
        }
        var _S24 : u32 = u32(((iy_0 + oy_0 - i32(1)) & (_S16))) * macW_0;
        var ox_0 : i32 = i32(0);
        var row_0 : vec4<f32> = _S23;
        loop
        {
            if((ox_0 < i32(4)))
            {
            }
            else
            {
                break;
            }
            var row_1 : vec4<f32> = row_0 + vec4<f32>(_S21[ox_0]) * coarseMac_0[_S24 + u32(((ix_0 + ox_0 - i32(1)) & (_S16)))];
            ox_0 = ox_0 + i32(1);
            row_0 = row_1;
        }
        var mac_1 : vec4<f32> = mac_0 + vec4<f32>(_S22[oy_0]) * row_0;
        oy_0 = oy_0 + i32(1);
        mac_0 = mac_1;
    }
    var idx_2 : u32 = _S18 * tileW_0 + _S14;
    if(_S17)
    {
        tileH_0[idx_2] = tileH_0[idx_2] + mac_0.x * (f32(u_mac_0.params_0.z) / max(f32(fullSz_0), 1.0f));
        return;
    }
    tileH_0[idx_2] = tileH_0[idx_2] + mac_0.x;
    var _S25 : f32 = mac_0.y;
    var _S26 : f32 = mac_0.z;
    var _S27 : f32 = mac_0.w;
    if(((abs(_S25) + abs(_S26) + abs(_S27)) > 9.99999997475242708e-07f))
    {
        var ar0_0 : vec2<f32> = unpack2f16_0(tileAlbR0_0[idx_2]);
        var ar1_0 : vec2<f32> = unpack2f16_0(tileAlbR1_0[idx_2]);
        var lab0_0 : vec3<f32> = linear_to_oklab_0(clamp(vec3<f32>(ar0_0.x, ar0_0.y, ar1_0.x), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f)));
        var alb_out_0 : vec3<f32> = oklab_to_linear_0(vec3<f32>(clamp(lab0_0.x + _S25, 0.0099999997764825821f, 0.99000000953674316f), clamp(lab0_0.y + _S26 * p_f32_0(u32(656)), -0.37999999523162842f, 0.37999999523162842f), clamp(lab0_0.z + _S26 * p_f32_0(u32(657)), -0.37999999523162842f, 0.37999999523162842f)));
        var rgh_out_0 : f32 = clamp(ar1_0.y + _S27, 0.045000001788139343f, 0.98000001907348633f);
        tileAlbR0_0[idx_2] = pack2f16_0(vec2<f32>(alb_out_0.x, alb_out_0.y));
        tileAlbR1_0[idx_2] = pack2f16_0(vec2<f32>(alb_out_0.z, rgh_out_0));
    }
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_pack_micro(@builtin(global_invocation_id) gid_2 : vec3<u32>)
{
    var W_1 : u32 = u32(u_mac_0.origin_0.z);
    var _S28 : u32 = gid_2.x;
    var _S29 : bool;
    if((_S28 >= W_1))
    {
        _S29 = true;
    }
    else
    {
        _S29 = ((gid_2.y) >= W_1);
    }
    if(_S29)
    {
        return;
    }
    var idx_3 : u32 = gid_2.y * W_1 + _S28;
    var ch_1 : u32 = u_mac_0.params_0.x;
    if(ch_1 == u32(3))
    {
        coarseMac_0[idx_3] = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
        return;
    }
    var cur_1 : vec4<f32>;
    var _S30 : bool = ch_1 == u32(0);
    var _S31 : vec4<f32>;
    if(_S30)
    {
        _S31 = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    }
    else
    {
        _S31 = coarseMac_0[idx_3];
    }
    cur_1 = _S31;
    var v_4 : f32 = srcScalar_0[idx_3];
    if(_S30)
    {
        cur_1[i32(0)] = v_4;
    }
    else
    {
        if(ch_1 == u32(1))
        {
            cur_1[i32(1)] = v_4;
        }
        else
        {
            cur_1[i32(2)] = v_4;
        }
    }
    coarseMac_0[idx_3] = cur_1;
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_apply_morphology(@builtin(global_invocation_id) gid_3 : vec3<u32>)
{
    var tileW_1 : u32 = u32(u_mac_0.origin_0.z);
    var _S32 : u32 = gid_3.x;
    var _S33 : bool;
    if((_S32 >= tileW_1))
    {
        _S33 = true;
    }
    else
    {
        _S33 = ((gid_3.y) >= tileW_1);
    }
    if(_S33)
    {
        return;
    }
    var halo_0 : u32 = u_mac_0.params_0.y;
    var _S34 : u32 = gid_3.y;
    var idx_4 : u32 = _S34 * tileW_1 + _S32;
    var ar0_1 : vec2<f32> = unpack2f16_0(tileAlbR0_0[idx_4]);
    var ar1_1 : vec2<f32> = unpack2f16_0(tileAlbR1_0[idx_4]);
    var ext_0 : vec2<f32> = unpack2f16_0(tileExtra_0[idx_4]);
    var lab_1 : vec3<f32> = linear_to_oklab_0(vec3<f32>(ar0_1.x, ar0_1.y, ar1_1.x));
    var rgh_0 : f32 = ar1_1.y;
    var _S35 : f32 = max(p_f32_0(u32(15)), 0.0f);
    var c_th_0 : f32 = p_f32_0(u32(656));
    var s_th_0 : f32 = p_f32_0(u32(657));
    lab_1[i32(0)] = lab_1[i32(0)] + _S35 * p_f32_0(u32(669)) * coarseMac_0[idx_4].x;
    var _S36 : f32 = _S35 * p_f32_0(u32(670)) * coarseMac_0[idx_4].y;
    lab_1[i32(1)] = lab_1[i32(1)] + _S36 * c_th_0;
    lab_1[i32(2)] = lab_1[i32(2)] + _S36 * s_th_0;
    var rgh_1 : f32 = rgh_0 + _S35 * p_f32_0(u32(671)) * coarseMac_0[idx_4].z;
    var morphGain_0 : f32 = clamp(p_f32_0(u32(2150)), 0.0f, 1.0f);
    var rgh_2 : f32;
    if((morphGain_0 > 9.9999997473787516e-05f))
    {
        var tw_0 : i32 = i32(tileW_1);
        var tx_0 : i32 = i32(_S32);
        var ty_0 : i32 = i32(_S34);
        var wrap_0 : bool = halo_0 == u32(0);
        var xm1_0 : i32;
        if(wrap_0)
        {
            var _S37 : i32 = pmod_i32_0(tx_0 - i32(1), tw_0);
            xm1_0 = _S37;
        }
        else
        {
            xm1_0 = clamp(tx_0 - i32(1), i32(0), tw_0 - i32(1));
        }
        var xp1_0 : i32;
        if(wrap_0)
        {
            var _S38 : i32 = pmod_i32_0(tx_0 + i32(1), tw_0);
            xp1_0 = _S38;
        }
        else
        {
            xp1_0 = clamp(tx_0 + i32(1), i32(0), tw_0 - i32(1));
        }
        var ym1_0 : i32;
        if(wrap_0)
        {
            var _S39 : i32 = pmod_i32_0(ty_0 - i32(1), tw_0);
            ym1_0 = _S39;
        }
        else
        {
            ym1_0 = clamp(ty_0 - i32(1), i32(0), tw_0 - i32(1));
        }
        var yp1_0 : i32;
        if(wrap_0)
        {
            var _S40 : i32 = pmod_i32_0(ty_0 + i32(1), tw_0);
            yp1_0 = _S40;
        }
        else
        {
            yp1_0 = clamp(ty_0 + i32(1), i32(0), tw_0 - i32(1));
        }
        var xm4_0 : i32;
        if(wrap_0)
        {
            var _S41 : i32 = pmod_i32_0(tx_0 - i32(4), tw_0);
            xm4_0 = _S41;
        }
        else
        {
            xm4_0 = clamp(tx_0 - i32(4), i32(0), tw_0 - i32(1));
        }
        var xp4_0 : i32;
        if(wrap_0)
        {
            var _S42 : i32 = pmod_i32_0(tx_0 + i32(4), tw_0);
            xp4_0 = _S42;
        }
        else
        {
            xp4_0 = clamp(tx_0 + i32(4), i32(0), tw_0 - i32(1));
        }
        var ym4_0 : i32;
        if(wrap_0)
        {
            var _S43 : i32 = pmod_i32_0(ty_0 - i32(4), tw_0);
            ym4_0 = _S43;
        }
        else
        {
            ym4_0 = clamp(ty_0 - i32(4), i32(0), tw_0 - i32(1));
        }
        var yp4_0 : i32;
        if(wrap_0)
        {
            var _S44 : i32 = pmod_i32_0(ty_0 + i32(4), tw_0);
            yp4_0 = _S44;
        }
        else
        {
            yp4_0 = clamp(ty_0 + i32(4), i32(0), tw_0 - i32(1));
        }
        var inv_sc_0 : f32 = u_mac_0.faux_0.y;
        var hc_0 : f32 = tileH_0[idx_4] * inv_sc_0;
        var _S45 : u32 = u32(ty_0) * tileW_1;
        var hl1_0 : f32 = tileH_0[_S45 + u32(xm1_0)] * inv_sc_0;
        var hr1_0 : f32 = tileH_0[_S45 + u32(xp1_0)] * inv_sc_0;
        var _S46 : u32 = u32(tx_0);
        var hu1_0 : f32 = tileH_0[u32(ym1_0) * tileW_1 + _S46] * inv_sc_0;
        var hd1_0 : f32 = tileH_0[u32(yp1_0) * tileW_1 + _S46] * inv_sc_0;
        var _S47 : f32 = max(p_f32_0(u32(5)), 0.004999999888241291f);
        var hx_0 : f32 = clamp((hr1_0 - hl1_0) * 0.5f * _S47 * 6.0f, -3.0f, 3.0f);
        var hy_0 : f32 = clamp((hd1_0 - hu1_0) * 0.5f * _S47 * 6.0f, -3.0f, 3.0f);
        var _S48 : f32 = hx_0 * hx_0;
        var _S49 : f32 = hy_0 * hy_0;
        var gradMag_0 : f32 = sqrt(_S48 + _S49 + 9.99999997475242708e-07f);
        var lap1_0 : f32 = clamp((0.25f * (hl1_0 + hr1_0 + hu1_0 + hd1_0) - hc_0) * _S47 * 12.0f, -3.0f, 3.0f);
        var lap4_0 : f32 = clamp((0.25f * (tileH_0[_S45 + u32(xm4_0)] * inv_sc_0 + tileH_0[_S45 + u32(xp4_0)] * inv_sc_0 + tileH_0[u32(ym4_0) * tileW_1 + _S46] * inv_sc_0 + tileH_0[u32(yp4_0) * tileW_1 + _S46] * inv_sc_0) - hc_0) * _S47 * 6.0f, -3.0f, 3.0f);
        var hNorm_0 : f32 = clamp(hc_0, -3.0f, 3.0f);
        var phi_0 : array<f32, i32(16)>;
        phi_0[i32(0)] = 1.0f;
        phi_0[i32(1)] = hNorm_0;
        phi_0[i32(2)] = gradMag_0;
        phi_0[i32(3)] = lap1_0;
        phi_0[i32(4)] = lap4_0;
        phi_0[i32(5)] = max(lap1_0, 0.0f);
        phi_0[i32(6)] = max(- lap1_0, 0.0f);
        phi_0[i32(7)] = max(lap4_0, 0.0f);
        phi_0[i32(8)] = max(- lap4_0, 0.0f);
        phi_0[i32(9)] = hx_0;
        phi_0[i32(10)] = hy_0;
        phi_0[i32(11)] = _S48 - _S49;
        phi_0[i32(12)] = 2.0f * hx_0 * hy_0;
        phi_0[i32(13)] = tanh(2.0f * hNorm_0);
        phi_0[i32(14)] = ext_0.x;
        phi_0[i32(15)] = ext_0.y;
        const _S50 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
        var b_0 : u32 = u32(0);
        var delta_0 : vec4<f32> = _S50;
        loop
        {
            if((b_0 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var wb_0 : u32 = u32(592) + b_0 * u32(4);
            var delta_1 : vec4<f32> = delta_0 + vec4<f32>(phi_0[b_0]) * vec4<f32>(p_f32_0(wb_0), p_f32_0(wb_0 + u32(1)), p_f32_0(wb_0 + u32(2)), p_f32_0(wb_0 + u32(3)));
            b_0 = b_0 + u32(1);
            delta_0 = delta_1;
        }
        var delta_2 : vec4<f32> = clamp(delta_0 * vec4<f32>(morphGain_0), vec4<f32>(-0.34999999403953552f, -0.18000000715255737f, -0.18000000715255737f, -0.34999999403953552f), vec4<f32>(0.34999999403953552f, 0.18000000715255737f, 0.18000000715255737f, 0.34999999403953552f));
        lab_1[i32(0)] = lab_1[i32(0)] + delta_2.x;
        lab_1[i32(1)] = lab_1[i32(1)] + delta_2.y;
        lab_1[i32(2)] = lab_1[i32(2)] + delta_2.z;
        rgh_2 = rgh_1 + delta_2.w;
    }
    else
    {
        rgh_2 = rgh_1;
    }
    var alb_out_1 : vec3<f32> = oklab_to_linear_0(vec3<f32>(clamp(lab_1.x, 0.0099999997764825821f, 0.99000000953674316f), clamp(lab_1.y, -0.37999999523162842f, 0.37999999523162842f), clamp(lab_1.z, -0.37999999523162842f, 0.37999999523162842f)));
    tileAlbR0_0[idx_4] = pack2f16_0(vec2<f32>(alb_out_1.x, alb_out_1.y));
    tileAlbR1_0[idx_4] = pack2f16_0(vec2<f32>(alb_out_1.z, clamp(rgh_2, 0.045000001788139343f, 0.98000001907348633f)));
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_box_height512(@builtin(global_invocation_id) gid_4 : vec3<u32>)
{
    var subW_0 : u32 = u_mac_0.params_0.x;
    var _S51 : u32 = gid_4.x;
    var _S52 : bool;
    if((_S51 >= subW_0))
    {
        _S52 = true;
    }
    else
    {
        _S52 = ((gid_4.y) >= subW_0);
    }
    if(_S52)
    {
        return;
    }
    var stepN_0 : u32 = u_mac_0.params_0.y;
    var _S53 : u32 = u32(u_mac_0.origin_0.z);
    var halo_1 : u32 = u_mac_0.params_0.z;
    var _S54 : u32 = halo_1 + _S51 * stepN_0;
    var _S55 : u32 = gid_4.y;
    var _S56 : u32 = halo_1 + _S55 * stepN_0;
    var dy_1 : u32 = u32(0);
    var acc_0 : f32 = 0.0f;
    loop
    {
        if((dy_1 < stepN_0))
        {
        }
        else
        {
            break;
        }
        var _S57 : u32 = (_S56 + dy_1) * _S53 + _S54;
        var dx_1 : u32 = u32(0);
        loop
        {
            if((dx_1 < stepN_0))
            {
            }
            else
            {
                break;
            }
            var acc_1 : f32 = acc_0 + tileH_0[_S57 + dx_1];
            dx_1 = dx_1 + u32(1);
            acc_0 = acc_1;
        }
        dy_1 = dy_1 + u32(1);
    }
    coarseMac_0[(u32(u_mac_0.origin_0.y) + _S55) * u32(512) + (u32(u_mac_0.origin_0.x) + _S51)] = vec4<f32>(u_mac_0.faux_0.x + acc_0 / f32(stepN_0 * stepN_0) * u_mac_0.faux_0.y, 0.0f, 0.0f, 0.0f);
    return;
}

