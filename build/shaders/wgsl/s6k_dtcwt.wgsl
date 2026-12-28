struct DwtCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) aux_0 : vec4<u32>,
    @align(16) faux_0 : vec4<f32>,
};

@binding(1) @group(0) var<uniform> u_dwt_0 : DwtCfg_std140_0;
@binding(2) @group(0) var<storage, read> srcA_0 : array<f32>;

struct FilterBank_std140_0
{
    @align(16) taps_0 : array<vec4<f32>, i32(12)>,
};

@binding(0) @group(0) var<uniform> u_flt_0 : FilterBank_std140_0;
@binding(4) @group(0) var<storage, read_write> dstA_0 : array<f32>;

@binding(5) @group(0) var<storage, read_write> dstB_0 : array<f32>;

@binding(3) @group(0) var<storage, read> srcB_0 : array<f32>;

fn pmod_u32_0( v_0 : i32,  n_0 : u32) -> u32
{
    var ni_0 : i32 = i32(n_0);
    var r_0 : i32 = v_0 % ni_0;
    var _S1 : i32;
    if((r_0 < i32(0)))
    {
        _S1 = r_0 + ni_0;
    }
    else
    {
        _S1 = r_0;
    }
    return u32(_S1);
}

fn flt_f32_0( idx_0 : u32) -> f32
{
    return u_flt_0.taps_0[(idx_0 >> (u32(2)))][(idx_0 & (u32(3)))];
}

fn tap_h0_0( level_0 : u32,  tree_0 : u32,  m_0 : u32) -> f32
{
    var _S2 : u32;
    if(level_0 == u32(1))
    {
        _S2 = u32(0);
    }
    else
    {
        _S2 = u32(4);
    }
    var _S3 : u32;
    if(tree_0 != u32(0))
    {
        _S3 = u32(2);
    }
    else
    {
        _S3 = u32(0);
    }
    return flt_f32_0((_S2 + _S3) * u32(6) + m_0);
}

fn tap_h1_0( level_1 : u32,  tree_1 : u32,  m_1 : u32) -> f32
{
    var _S4 : u32;
    if(level_1 == u32(1))
    {
        _S4 = u32(1);
    }
    else
    {
        _S4 = u32(5);
    }
    var _S5 : u32;
    if(tree_1 != u32(0))
    {
        _S5 = u32(2);
    }
    else
    {
        _S5 = u32(0);
    }
    return flt_f32_0((_S4 + _S5) * u32(6) + m_1);
}

@compute
@workgroup_size(16, 16, 1)
fn cs_dwt_row_ana(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var W_0 : u32 = u_dwt_0.dims_0.x;
    var H_0 : u32 = u_dwt_0.dims_0.y;
    var halfW_0 : u32 = (W_0 >> (u32(1)));
    var _S6 : u32 = gid_0.x;
    var _S7 : bool;
    if((_S6 >= halfW_0))
    {
        _S7 = true;
    }
    else
    {
        _S7 = ((gid_0.y) >= H_0);
    }
    if(_S7)
    {
        return;
    }
    var _S8 : u32 = u_dwt_0.dims_0.z;
    var _S9 : u32 = u_dwt_0.dims_0.w;
    var _S10 : u32 = gid_0.y;
    var _S11 : u32 = u_dwt_0.aux_0.x + _S10 * W_0;
    var _S12 : f32 = u_dwt_0.faux_0.x;
    var _S13 : i32 = i32((_S6 << (u32(1)))) - i32(2);
    var m_2 : u32 = u32(0);
    var s0_0 : f32 = 0.0f;
    var s1_0 : f32 = 0.0f;
    loop
    {
        if((m_2 < u32(6)))
        {
        }
        else
        {
            break;
        }
        var x_0 : u32 = pmod_u32_0(_S13 + i32(m_2), W_0);
        var v_1 : f32 = srcA_0[_S11 + x_0] * _S12;
        var s0_1 : f32 = s0_0 + tap_h0_0(_S8, _S9, m_2) * v_1;
        var s1_1 : f32 = s1_0 + tap_h1_0(_S8, _S9, m_2) * v_1;
        m_2 = m_2 + u32(1);
        s0_0 = s0_1;
        s1_0 = s1_1;
    }
    var outIdx_0 : u32 = _S10 * halfW_0 + _S6;
    dstA_0[outIdx_0] = s0_0;
    dstB_0[outIdx_0] = s1_0;
    return;
}

@compute
@workgroup_size(16, 16, 1)
fn cs_dwt_col_ana(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var W_1 : u32 = u_dwt_0.dims_0.x;
    var H_1 : u32 = u_dwt_0.dims_0.y;
    var halfH_0 : u32 = (H_1 >> (u32(1)));
    var _S14 : u32 = gid_1.x;
    var _S15 : bool;
    if((_S14 >= W_1))
    {
        _S15 = true;
    }
    else
    {
        _S15 = ((gid_1.y) >= halfH_0);
    }
    if(_S15)
    {
        return;
    }
    var _S16 : u32 = u_dwt_0.dims_0.z;
    var _S17 : u32 = u_dwt_0.dims_0.w;
    var dst0Off_0 : u32 = u_dwt_0.aux_0.y;
    var dst1Off_0 : u32 = u_dwt_0.aux_0.z;
    var sameDst_0 : u32 = u_dwt_0.aux_0.w;
    var _S18 : u32 = gid_1.y;
    var _S19 : i32 = i32((_S18 << (u32(1)))) - i32(2);
    var m_3 : u32 = u32(0);
    var s0_2 : f32 = 0.0f;
    var s1_2 : f32 = 0.0f;
    loop
    {
        if((m_3 < u32(6)))
        {
        }
        else
        {
            break;
        }
        var y_0 : u32 = pmod_u32_0(_S19 + i32(m_3), H_1);
        var v_2 : f32 = srcA_0[y_0 * W_1 + _S14];
        var s0_3 : f32 = s0_2 + tap_h0_0(_S16, _S17, m_3) * v_2;
        var s1_3 : f32 = s1_2 + tap_h1_0(_S16, _S17, m_3) * v_2;
        m_3 = m_3 + u32(1);
        s0_2 = s0_3;
        s1_2 = s1_3;
    }
    var localIdx_0 : u32 = _S18 * W_1 + _S14;
    if(sameDst_0 != u32(0))
    {
        dstA_0[dst0Off_0 + localIdx_0] = s0_2;
        dstA_0[dst1Off_0 + localIdx_0] = s1_2;
    }
    else
    {
        dstA_0[dst0Off_0 + localIdx_0] = s0_2;
        dstB_0[dst1Off_0 + localIdx_0] = s1_2;
    }
    return;
}

@compute
@workgroup_size(256, 1, 1)
fn cs_dtcwt_bfly_fwd(@builtin(global_invocation_id) gid_2 : vec3<u32>)
{
    var n_1 : u32 = u_dwt_0.dims_0.x;
    var _S20 : u32 = gid_2.x;
    if((_S20 >= n_1))
    {
        return;
    }
    var off_0 : u32 = u_dwt_0.aux_0.x;
    var _S21 : u32 = off_0 + _S20;
    var a_0 : f32 = dstA_0[_S21];
    var _S22 : u32 = off_0 + n_1 + _S20;
    var b_0 : f32 = dstA_0[_S22];
    var _S23 : u32 = off_0 + u32(2) * n_1 + _S20;
    var c_0 : f32 = dstA_0[_S23];
    var _S24 : u32 = off_0 + u32(3) * n_1 + _S20;
    var d_0 : f32 = dstA_0[_S24];
    dstA_0[_S21] = (dstA_0[_S21] - dstA_0[_S22]) * 0.70710676908493042f;
    dstA_0[_S22] = (c_0 + d_0) * 0.70710676908493042f;
    dstA_0[_S23] = (a_0 + b_0) * 0.70710676908493042f;
    dstA_0[_S24] = (c_0 - d_0) * 0.70710676908493042f;
    return;
}

@compute
@workgroup_size(256, 1, 1)
fn cs_dtcwt_bfly_inv(@builtin(global_invocation_id) gid_3 : vec3<u32>)
{
    var n_2 : u32 = u_dwt_0.dims_0.x;
    var _S25 : u32 = gid_3.x;
    if((_S25 >= n_2))
    {
        return;
    }
    var off_1 : u32 = u_dwt_0.aux_0.x;
    var _S26 : u32 = off_1 + _S25;
    var r0_0 : f32 = dstA_0[_S26];
    var _S27 : u32 = off_1 + n_2 + _S25;
    var i0_0 : f32 = dstA_0[_S27];
    var _S28 : u32 = off_1 + u32(2) * n_2 + _S25;
    var r1_0 : f32 = dstA_0[_S28];
    var _S29 : u32 = off_1 + u32(3) * n_2 + _S25;
    var i1_0 : f32 = dstA_0[_S29];
    dstA_0[_S26] = (dstA_0[_S26] + dstA_0[_S28]) * 0.70710676908493042f;
    dstA_0[_S27] = (r1_0 - r0_0) * 0.70710676908493042f;
    dstA_0[_S28] = (i0_0 + i1_0) * 0.70710676908493042f;
    dstA_0[_S29] = (i0_0 - i1_0) * 0.70710676908493042f;
    return;
}

@compute
@workgroup_size(16, 16, 1)
fn cs_dwt_col_syn(@builtin(global_invocation_id) gid_4 : vec3<u32>)
{
    var W_2 : u32 = u_dwt_0.dims_0.x;
    var H_2 : u32 = u_dwt_0.dims_0.y;
    var _S30 : u32 = gid_4.x;
    var _S31 : bool;
    if((_S30 >= W_2))
    {
        _S31 = true;
    }
    else
    {
        _S31 = ((gid_4.y) >= H_2);
    }
    if(_S31)
    {
        return;
    }
    var _S32 : u32 = (H_2 >> (u32(1)));
    var _S33 : u32 = u_dwt_0.dims_0.z;
    var _S34 : u32 = u_dwt_0.dims_0.w;
    var _S35 : u32 = u_dwt_0.aux_0.x;
    var _S36 : u32 = u_dwt_0.aux_0.y;
    var _S37 : u32 = gid_4.y;
    var y_1 : i32 = i32(_S37);
    var _S38 : u32 = u32((y_1 & (i32(1))));
    var t_0 : u32 = u32(0);
    var acc_0 : f32 = 0.0f;
    loop
    {
        if((t_0 < u32(3)))
        {
        }
        else
        {
            break;
        }
        var m_4 : u32 = _S38 + t_0 * u32(2);
        var gyW_0 : u32 = pmod_u32_0(((y_1 + i32(2) - i32(m_4)) >> (u32(1))), _S32);
        var idx_1 : u32 = gyW_0 * W_2 + _S30;
        var acc_1 : f32 = acc_0 + (tap_h0_0(_S33, _S34, m_4) * srcA_0[_S35 + idx_1] + tap_h1_0(_S33, _S34, m_4) * srcB_0[_S36 + idx_1]);
        t_0 = t_0 + u32(1);
        acc_0 = acc_1;
    }
    dstA_0[_S37 * W_2 + _S30] = acc_0;
    return;
}

@compute
@workgroup_size(16, 16, 1)
fn cs_dwt_row_syn(@builtin(global_invocation_id) gid_5 : vec3<u32>)
{
    var W_3 : u32 = u_dwt_0.dims_0.x;
    var H_3 : u32 = u_dwt_0.dims_0.y;
    var _S39 : u32 = gid_5.x;
    var _S40 : bool;
    if((_S39 >= W_3))
    {
        _S40 = true;
    }
    else
    {
        _S40 = ((gid_5.y) >= H_3);
    }
    if(_S40)
    {
        return;
    }
    var halfW_1 : u32 = (W_3 >> (u32(1)));
    var _S41 : u32 = u_dwt_0.dims_0.z;
    var _S42 : u32 = u_dwt_0.dims_0.w;
    var dstOff_0 : u32 = u_dwt_0.aux_0.z;
    var accum_0 : u32 = u_dwt_0.aux_0.w;
    var sc_0 : f32 = u_dwt_0.faux_0.x;
    var x_1 : i32 = i32(_S39);
    var _S43 : u32 = u32((x_1 & (i32(1))));
    var _S44 : u32 = gid_5.y;
    var _S45 : u32 = _S44 * halfW_1;
    var t_1 : u32 = u32(0);
    var acc_2 : f32 = 0.0f;
    loop
    {
        if((t_1 < u32(3)))
        {
        }
        else
        {
            break;
        }
        var m_5 : u32 = _S43 + t_1 * u32(2);
        var gxW_0 : u32 = pmod_u32_0(((x_1 + i32(2) - i32(m_5)) >> (u32(1))), halfW_1);
        var idx_2 : u32 = _S45 + gxW_0;
        var acc_3 : f32 = acc_2 + (tap_h0_0(_S41, _S42, m_5) * srcA_0[idx_2] + tap_h1_0(_S41, _S42, m_5) * srcB_0[idx_2]);
        t_1 = t_1 + u32(1);
        acc_2 = acc_3;
    }
    var outIdx_1 : u32 = dstOff_0 + _S44 * W_3 + _S39;
    var v_3 : f32 = acc_2 * sc_0;
    if(accum_0 != u32(0))
    {
        dstA_0[outIdx_1] = dstA_0[outIdx_1] + v_3;
    }
    else
    {
        dstA_0[outIdx_1] = v_3;
    }
    return;
}

