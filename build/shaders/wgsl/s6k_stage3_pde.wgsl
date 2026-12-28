struct PyrCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
};

@binding(1) @group(0) var<uniform> u_pyr_0 : PyrCfg_std140_0;
@binding(3) @group(0) var<storage, read_write> bufOut_0 : array<f32>;

@binding(2) @group(0) var<storage, read> bufIn_0 : array<f32>;

struct PresetCore_std140_0
{
    @align(16) data_0 : array<vec4<f32>, i32(544)>,
};

@binding(0) @group(0) var<uniform> u_preset_0 : PresetCore_std140_0;
@binding(5) @group(0) var<storage, read_write> weathOut_0 : array<vec2<u32>>;

@binding(4) @group(0) var<storage, read> weathIn_0 : array<vec2<u32>>;

@compute
@workgroup_size(8, 8, 1)
fn cs_max_mip_down(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var dstW_0 : u32 = u_pyr_0.dims_0.y;
    var _S1 : u32 = gid_0.x;
    var _S2 : bool;
    if((_S1 >= dstW_0))
    {
        _S2 = true;
    }
    else
    {
        _S2 = ((gid_0.y) >= dstW_0);
    }
    if(_S2)
    {
        return;
    }
    var srcW_0 : u32 = u_pyr_0.dims_0.x;
    var sx_0 : u32 = (_S1 << (u32(1)));
    var _S3 : u32 = gid_0.y;
    var sy_0 : u32 = (_S3 << (u32(1)));
    var sOff_0 : u32 = u_pyr_0.dims_0.z;
    var _S4 : u32 = sOff_0 + sy_0 * srcW_0;
    var _S5 : u32 = srcW_0 - u32(1);
    var _S6 : u32 = min(sx_0 + u32(1), _S5);
    var _S7 : u32 = sOff_0 + min(sy_0 + u32(1), _S5) * srcW_0;
    bufOut_0[u_pyr_0.dims_0.w + _S3 * dstW_0 + _S1] = max(max(bufOut_0[_S4 + sx_0], bufOut_0[_S4 + _S6]), max(bufOut_0[_S7 + sx_0], bufOut_0[_S7 + _S6]));
    return;
}

fn p_f32_0( idx_0 : u32) -> f32
{
    return u_preset_0.data_0[(idx_0 >> (u32(2)))][(idx_0 & (u32(3)))];
}

fn pack2f16_0( v_0 : vec2<f32>) -> u32
{
    return ((((pack2x16float(vec2f((v_0.x),0.0))) & (u32(65535)))) | ((((((pack2x16float(vec2f((v_0.y),0.0))) & (u32(65535)))) << (u32(16))))));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_pde_init(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var N_0 : u32 = u_pyr_0.dims_0.x;
    var _S8 : u32 = gid_1.x;
    var _S9 : bool;
    if((_S8 >= N_0))
    {
        _S9 = true;
    }
    else
    {
        _S9 = ((gid_1.y) >= N_0);
    }
    if(_S9)
    {
        return;
    }
    var _S10 : u32 = gid_1.y;
    var _S11 : u32 = _S10 * N_0;
    var idx_1 : u32 = _S11 + _S8;
    var hOff_0 : u32 = u_pyr_0.dims_0.z;
    var m_0 : u32 = N_0 - u32(1);
    var _S12 : u32 = hOff_0 + _S11;
    var curv_0 : f32 = clamp((0.25f * (bufIn_0[_S12 + (((_S8 + m_0) & (m_0)))] + bufIn_0[_S12 + (((_S8 + u32(1)) & (m_0)))] + bufIn_0[hOff_0 + (((_S10 + m_0) & (m_0))) * N_0 + _S8] + bufIn_0[hOff_0 + (((_S10 + u32(1)) & (m_0))) * N_0 + _S8]) - bufIn_0[hOff_0 + idx_1]) * max(p_f32_0(u32(1206)), 1.0f), -1.0f, 1.0f);
    var _S13 : f32 = max(curv_0, 0.0f);
    weathOut_0[idx_1] = vec2<u32>(pack2f16_0(vec2<f32>(clamp(p_f32_0(u32(8)) + _S13 * 0.44999998807907104f, 0.0f, 1.0f), clamp(max(- curv_0, 0.0f) * 0.25f, 0.0f, 1.0f))), pack2f16_0(vec2<f32>(clamp(_S13 * p_f32_0(u32(1205)) * 0.40000000596046448f, 0.0f, 1.0f), clamp(_S13 * 0.34999999403953552f, 0.0f, 1.0f))));
    return;
}

fn unpack2f16_0( p_0 : u32) -> vec2<f32>
{
    return vec2<f32>((unpack2x16float(((p_0 & (u32(65535))))).x), (unpack2x16float(((((p_0 >> (u32(16)))) & (u32(65535))))).x));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_pde_step(@builtin(global_invocation_id) gid_2 : vec3<u32>)
{
    var N_1 : u32 = u_pyr_0.dims_0.x;
    var _S14 : u32 = gid_2.x;
    var _S15 : bool;
    if((_S14 >= N_1))
    {
        _S15 = true;
    }
    else
    {
        _S15 = ((gid_2.y) >= N_1);
    }
    if(_S15)
    {
        return;
    }
    var m_1 : u32 = N_1 - u32(1);
    var y_0 : u32 = gid_2.y;
    var _S16 : u32 = y_0 * N_1;
    var idx_2 : u32 = _S16 + _S14;
    var hOff_1 : u32 = u_pyr_0.dims_0.z;
    var stC_0 : vec2<u32> = weathIn_0[idx_2];
    var wcC_0 : vec2<f32> = unpack2f16_0(stC_0.x);
    var btC_0 : vec2<f32> = unpack2f16_0(stC_0.y);
    var _S17 : u32 = ((_S14 + m_1) & (m_1));
    var stL_0 : vec2<u32> = weathIn_0[_S16 + _S17];
    var _S18 : u32 = ((_S14 + u32(1)) & (m_1));
    var stR_0 : vec2<u32> = weathIn_0[_S16 + _S18];
    var _S19 : u32 = (((y_0 + m_1) & (m_1))) * N_1;
    var stU_0 : vec2<u32> = weathIn_0[_S19 + _S14];
    var _S20 : u32 = (((y_0 + u32(1)) & (m_1))) * N_1;
    var stD_0 : vec2<u32> = weathIn_0[_S20 + _S14];
    var _S21 : vec2<f32> = vec2<f32>(0.25f);
    var wcAvg_0 : vec2<f32> = _S21 * (unpack2f16_0(stL_0.x) + unpack2f16_0(stR_0.x) + unpack2f16_0(stU_0.x) + unpack2f16_0(stD_0.x));
    var btAvg_0 : vec2<f32> = _S21 * (unpack2f16_0(stL_0.y) + unpack2f16_0(stR_0.y) + unpack2f16_0(stU_0.y) + unpack2f16_0(stD_0.y));
    var _S22 : u32 = hOff_1 + _S16;
    var concavity_0 : f32 = clamp((0.25f * (bufIn_0[_S22 + _S17] + bufIn_0[_S22 + _S18] + bufIn_0[hOff_1 + _S19 + _S14] + bufIn_0[hOff_1 + _S20 + _S14]) - bufIn_0[hOff_1 + idx_2]) * max(p_f32_0(u32(1206)), 1.0f), -1.0f, 1.0f);
    var rgx_0 : f32 = p_f32_0(u32(1201));
    var rgy_0 : f32 = p_f32_0(u32(1202));
    var _S23 : i32 = i32(N_1);
    var _S24 : i32 = i32(m_1);
    var _S25 : f32 = wcC_0.x;
    var _S26 : f32 = max(concavity_0, 0.0f);
    var W_next_0 : f32 = clamp(mix(_S25, wcAvg_0.x, clamp(p_f32_0(u32(1207)), 0.05000000074505806f, 0.23999999463558197f)) + clamp(length(vec2<f32>(rgx_0, rgy_0)) * 0.2199999988079071f, 0.0f, 0.25f) * (unpack2f16_0(weathIn_0[u32(((i32(y_0) - i32(round(f32((i32(sign((rgy_0))))))) + _S23) & (_S24))) * N_1 + u32(((i32(_S14) - i32(round(f32((i32(sign((rgx_0))))))) + _S23) & (_S24)))].x).x - _S25) + 0.11999999731779099f * clamp(p_f32_0(u32(1203)), 0.0f, 1.0f) * _S26 - 0.039999999105930328f * max(- concavity_0, 0.0f), 0.0f, 1.0f);
    var _S27 : f32 = btC_0.x;
    weathOut_0[idx_2] = vec2<u32>(pack2f16_0(vec2<f32>(W_next_0, clamp(mix(wcC_0.y, wcAvg_0.y, 0.10000000149011612f) + 0.15000000596046448f * clamp(p_f32_0(u32(1204)), 0.0f, 1.0f) * W_next_0 * clamp(0.5f - concavity_0, 0.0f, 1.0f), 0.0f, 1.0f))), pack2f16_0(vec2<f32>(clamp(mix(_S27, btAvg_0.x, 0.11999999731779099f) + 0.14000000059604645f * (clamp(p_f32_0(u32(1205)), 0.0f, 1.0f) * W_next_0 * (1.0f - _S27) * clamp(0.34999999403953552f + concavity_0, 0.0f, 1.0f)), 0.0f, 1.0f), clamp(mix(btC_0.y, btAvg_0.y, 0.18000000715255737f) + 0.18000000715255737f * clamp(p_f32_0(u32(1200)), 0.0f, 1.0f) * _S26, 0.0f, 1.0f))));
    return;
}

