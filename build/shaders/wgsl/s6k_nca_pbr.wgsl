struct NcaStepCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) flags_0 : vec4<u32>,
    @align(16) aux_0 : vec4<f32>,
    @align(16) tile_0 : vec4<i32>,
};

@binding(0) @group(0) var<uniform> u_cfg_0 : NcaStepCfg_std140_0;
@binding(1) @group(0) var<storage, read> u_weights_0 : array<vec4<f32>>;

@binding(2) @group(0) var srcState_0 : texture_2d_array<f32>;

@binding(3) @group(0) var wrapSmp_0 : sampler;

@binding(4) @group(0) var dstState_0 : texture_storage_2d_array<rgba16float, write>;

@binding(5) @group(0) var outAlbedoRough_0 : texture_storage_2d<rgba8unorm, write>;

@binding(6) @group(0) var outNormalAoHeight_0 : texture_storage_2d<rgba8unorm, write>;

@binding(7) @group(0) var srcAuxOrAlb_0 : texture_2d<f32>;

@binding(8) @group(0) var srcNrmAoH_0 : texture_2d<f32>;

@binding(9) @group(0) var srcAuxMap_0 : texture_2d<f32>;

@binding(10) @group(0) var outGltfOrm_0 : texture_storage_2d<rgba8unorm, write>;

fn pick_f4_0( v_0 : vec4<f32>,  idx_0 : u32) -> f32
{
    if(idx_0 == u32(1))
    {
        return v_0.y;
    }
    if(idx_0 == u32(2))
    {
        return v_0.z;
    }
    if(idx_0 == u32(3))
    {
        return v_0.w;
    }
    return v_0.x;
}

fn nca_anchor_gain_0( level_0 : u32) -> f32
{
    var _S1 : u32 = min(level_0, u32(7));
    var g_0 : vec4<f32>;
    if((_S1 < u32(4)))
    {
        g_0 = u_weights_0[u32(36)];
    }
    else
    {
        g_0 = u_weights_0[u32(37)];
    }
    return pick_f4_0(g_0, (_S1 & (u32(3))));
}

fn nca_u11_0( gx_0 : u32,  gy_0 : u32,  ch_0 : u32,  level_1 : u32,  seed_0 : u32) -> f32
{
    var h_0 : u32 = ((((gx_0 * u32(2654435761)) ^ ((gy_0 * u32(2246822519))))) ^ (((ch_0 + level_1 * u32(37) + seed_0 * u32(131)) * u32(3266489917))));
    var h_1 : u32 = ((h_0 ^ (((h_0 >> (u32(15))))))) * u32(739982445);
    var h_2 : u32 = ((h_1 ^ (((h_1 >> (u32(12))))))) * u32(695872825);
    return f32((((h_2 ^ (((h_2 >> (u32(15))))))) & (u32(65535)))) / 32767.5f - 1.0f;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_nca_upsample(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var W_0 : u32 = u_cfg_0.dims_0.x;
    var _S2 : u32 = gid_0.x;
    var _S3 : bool;
    if((_S2 >= W_0))
    {
        _S3 = true;
    }
    else
    {
        _S3 = ((gid_0.y) >= W_0);
    }
    if(_S3)
    {
        return;
    }
    var level_2 : u32 = u_cfg_0.dims_0.z;
    var seed_1 : u32 = u_cfg_0.flags_0.y;
    var _S4 : bool = (u_cfg_0.flags_0.z) != u32(0);
    var _S5 : f32;
    if(((u_cfg_0.aux_0.w) > 0.0f))
    {
        _S5 = u_cfg_0.aux_0.w;
    }
    else
    {
        _S5 = 1.0f;
    }
    var fullW_0 : i32;
    if(((u_cfg_0.tile_0.z) > i32(0)))
    {
        fullW_0 = u_cfg_0.tile_0.z;
    }
    else
    {
        fullW_0 = i32(W_0);
    }
    var _S6 : i32 = (i32(_S2) + u_cfg_0.tile_0.x) % fullW_0;
    var gx_i_0 : i32 = (_S6 + fullW_0) % fullW_0;
    var _S7 : i32 = (i32(gid_0.y) + u_cfg_0.tile_0.y) % fullW_0;
    var gy_i_0 : i32 = (_S7 + fullW_0) % fullW_0;
    var gx_1 : u32 = u32(gx_i_0);
    var gy_1 : u32 = u32(gy_i_0);
    var uv_0 : vec2<f32>;
    if(((u_cfg_0.tile_0.w) > i32(0)))
    {
        uv_0 = (vec2<f32>(gid_0.xy) + vec2<f32>(0.5f, 0.5f) + vec2<f32>(u_cfg_0.aux_0.y, u_cfg_0.aux_0.z)) / vec2<f32>(f32(u_cfg_0.tile_0.w));
    }
    else
    {
        uv_0 = (vec2<f32>(f32(gx_1), f32(gy_1)) + vec2<f32>(0.5f)) / vec2<f32>(f32(fullW_0));
    }
    var aGain_0 : f32 = nca_anchor_gain_0(level_2);
    const _S8 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var anchor3_0 : vec4<f32> = _S8;
    var g_1 : u32;
    if((aGain_0 > 9.9999997473787516e-06f))
    {
        var _S9 : f32 = f32(fullW_0);
        var _S10 : f32 = (f32(gx_1) + 0.5f) / _S9 + (0.5f + 0.5f * nca_u11_0(u32(0), u32(0), u32(91), u32(0), seed_1));
        var _S11 : f32 = (f32(gy_1) + 0.5f) / _S9 + (0.5f + 0.5f * nca_u11_0(u32(0), u32(0), u32(97), u32(0), seed_1));
        var _S12 : f32 = _S9 * 0.49000000953674316f;
        g_1 = u32(0);
        loop
        {
            if((g_1 < u32(3)))
            {
            }
            else
            {
                break;
            }
            var hA_0 : vec4<f32> = u_weights_0[u32(38) + g_1];
            var _S13 : f32 = hA_0.z;
            if((_S13 > 9.9999997473787516e-06f))
            {
                if(((abs(hA_0.x)) > 0.5f))
                {
                    _S3 = true;
                }
                else
                {
                    _S3 = ((abs(hA_0.y)) > 0.5f);
                }
            }
            else
            {
                _S3 = false;
            }
            var _S14 : bool;
            if(_S3)
            {
                _S14 = ((abs(hA_0.x)) < _S12);
            }
            else
            {
                _S14 = false;
            }
            var _S15 : bool;
            if(_S14)
            {
                _S15 = ((abs(hA_0.y)) < _S12);
            }
            else
            {
                _S15 = false;
            }
            if(_S15)
            {
                var ph_0 : f32 = 6.2831854820251465f * (hA_0.x * _S10 + hA_0.y * _S11) + hA_0.w;
                var sc_0 : f32 = aGain_0 * _S13;
                anchor3_0[i32(0)] = anchor3_0[i32(0)] + sc_0 * cos(ph_0);
                anchor3_0[i32(1)] = anchor3_0[i32(1)] + sc_0 * sin(ph_0);
            }
            var hB_0 : vec4<f32> = u_weights_0[u32(41) + g_1];
            var _S16 : f32 = hB_0.z;
            var _S17 : bool;
            if((_S16 > 9.9999997473787516e-06f))
            {
                if(((abs(hB_0.x)) > 0.5f))
                {
                    _S17 = true;
                }
                else
                {
                    _S17 = ((abs(hB_0.y)) > 0.5f);
                }
            }
            else
            {
                _S17 = false;
            }
            var _S18 : bool;
            if(_S17)
            {
                _S18 = ((abs(hB_0.x)) < _S12);
            }
            else
            {
                _S18 = false;
            }
            var _S19 : bool;
            if(_S18)
            {
                _S19 = ((abs(hB_0.y)) < _S12);
            }
            else
            {
                _S19 = false;
            }
            if(_S19)
            {
                var ph_1 : f32 = 6.2831854820251465f * (hB_0.x * _S10 + hB_0.y * _S11) + hB_0.w;
                var sc_1 : f32 = aGain_0 * _S16;
                anchor3_0[i32(2)] = anchor3_0[i32(2)] + sc_1 * cos(ph_1);
                anchor3_0[i32(3)] = anchor3_0[i32(3)] + sc_1 * sin(ph_1);
            }
            g_1 = g_1 + u32(1);
        }
    }
    var _S20 : u32 = u32(4) + min(level_2, u32(7)) * u32(4);
    g_1 = u32(0);
    loop
    {
        if((g_1 < u32(4)))
        {
        }
        else
        {
            break;
        }
        var base_0 : vec4<f32>;
        if(_S4)
        {
            var _S21 : vec3<f32> = vec3<f32>(uv_0, f32(g_1));
            base_0 = (textureSampleLevel((srcState_0), (wrapSmp_0), ((_S21)).xy, i32(((_S21)).z), (0.0f)));
        }
        else
        {
            base_0 = _S8;
        }
        var ns_0 : vec4<f32> = u_weights_0[_S20 + g_1] * vec4<f32>(_S5);
        var c0_0 : u32 = g_1 * u32(4);
        var n_0 : vec4<f32> = vec4<f32>(ns_0.x * nca_u11_0(gx_1, gy_1, c0_0, level_2, seed_1), ns_0.y * nca_u11_0(gx_1, gy_1, c0_0 + u32(1), level_2, seed_1), ns_0.z * nca_u11_0(gx_1, gy_1, c0_0 + u32(2), level_2, seed_1), ns_0.w * nca_u11_0(gx_1, gy_1, c0_0 + u32(3), level_2, seed_1));
        var add_0 : vec4<f32>;
        if(g_1 == u32(3))
        {
            add_0 = n_0 + anchor3_0;
        }
        else
        {
            add_0 = n_0;
        }
        var _S22 : vec3<u32> = vec3<u32>(gid_0.xy, g_1);
        textureStore((dstState_0), ((_S22)).xy, i32(((_S22)).z), (clamp(base_0 + add_0, vec4<f32>(-4.0f, -4.0f, -4.0f, -4.0f), vec4<f32>(4.0f, 4.0f, 4.0f, 4.0f))));
        g_1 = g_1 + u32(1);
    }
    return;
}

fn nca_perceive_slice_0( px_0 : vec2<i32>,  u_0 : vec2<f32>,  v_1 : vec2<f32>,  g_2 : i32,  cur_0 : ptr<function, vec4<f32>>,  q0_0 : ptr<function, vec4<f32>>,  q1_0 : ptr<function, vec4<f32>>,  q2_0 : ptr<function, vec4<f32>>,  q3_0 : ptr<function, vec4<f32>>)
{
    var fg_0 : f32 = f32(g_2);
    var _S23 : vec4<i32> = vec4<i32>(px_0.x, px_0.y, g_2, i32(0));
    var w_0 : vec4<f32> = (textureLoad((srcState_0), ((_S23)).xy, i32(((_S23)).z), ((_S23)).w));
    var _S24 : f32 = u_0.x;
    var _S25 : f32 = u_0.y;
    var _S26 : vec3<f32> = vec3<f32>(_S24, _S25, fg_0);
    var a_0 : vec4<f32> = (textureSampleLevel((srcState_0), (wrapSmp_0), ((_S26)).xy, i32(((_S26)).z), (0.0f)));
    var _S27 : f32 = v_1.x;
    var _S28 : vec3<f32> = vec3<f32>(_S27, _S25, fg_0);
    var b_0 : vec4<f32> = (textureSampleLevel((srcState_0), (wrapSmp_0), ((_S28)).xy, i32(((_S28)).z), (0.0f)));
    var _S29 : f32 = v_1.y;
    var _S30 : vec3<f32> = vec3<f32>(_S24, _S29, fg_0);
    var c_0 : vec4<f32> = (textureSampleLevel((srcState_0), (wrapSmp_0), ((_S30)).xy, i32(((_S30)).z), (0.0f)));
    var _S31 : vec3<f32> = vec3<f32>(_S27, _S29, fg_0);
    var d_0 : vec4<f32> = (textureSampleLevel((srcState_0), (wrapSmp_0), ((_S31)).xy, i32(((_S31)).z), (0.0f)));
    var _S32 : vec4<f32> = vec4<f32>(0.5f);
    var dx_0 : vec4<f32> = (b_0 + d_0 - a_0 - c_0) * _S32;
    var dy_0 : vec4<f32> = (c_0 + d_0 - a_0 - b_0) * _S32;
    var lap_0 : vec4<f32> = (a_0 + b_0 + c_0 + d_0) * _S32 - vec4<f32>(2.0f) * w_0;
    (*cur_0) = w_0;
    (*q0_0) = vec4<f32>(w_0.x, dx_0.x, dy_0.x, lap_0.x);
    (*q1_0) = vec4<f32>(w_0.y, dx_0.y, dy_0.y, lap_0.y);
    (*q2_0) = vec4<f32>(w_0.z, dx_0.z, dy_0.z, lap_0.z);
    (*q3_0) = vec4<f32>(w_0.w, dx_0.w, dy_0.w, lap_0.w);
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_nca_step(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var W_1 : u32 = u_cfg_0.dims_0.x;
    var _S33 : u32 = gid_1.x;
    var _S34 : bool;
    if((_S33 >= W_1))
    {
        _S34 = true;
    }
    else
    {
        _S34 = ((gid_1.y) >= W_1);
    }
    if(_S34)
    {
        return;
    }
    var H_0 : u32 = u_cfg_0.dims_0.y;
    var level_3 : u32 = u_cfg_0.dims_0.z;
    var _S35 : u32 = max(u_cfg_0.flags_0.w, u32(1));
    var _S36 : f32 = u_cfg_0.aux_0.x;
    var invW_0 : f32 = 1.0f / f32(W_1);
    var _S37 : vec2<u32> = gid_1.xy;
    var u_1 : vec2<f32> = vec2<f32>(_S37) * vec2<f32>(invW_0);
    var v_2 : vec2<f32> = u_1 + vec2<f32>(invW_0, invW_0);
    var px_1 : vec2<i32> = vec2<i32>(i32(_S33), i32(gid_1.y));
    var cur0_0 : vec4<f32>;
    var p0_0 : vec4<f32>;
    var p1_0 : vec4<f32>;
    var p2_0 : vec4<f32>;
    var p3_0 : vec4<f32>;
    nca_perceive_slice_0(px_1, u_1, v_2, i32(0), &(cur0_0), &(p0_0), &(p1_0), &(p2_0), &(p3_0));
    var cur1_0 : vec4<f32>;
    var p4_0 : vec4<f32>;
    var p5_0 : vec4<f32>;
    var p6_0 : vec4<f32>;
    var p7_0 : vec4<f32>;
    nca_perceive_slice_0(px_1, u_1, v_2, i32(1), &(cur1_0), &(p4_0), &(p5_0), &(p6_0), &(p7_0));
    var cur2_0 : vec4<f32>;
    var p8_0 : vec4<f32>;
    var p9_0 : vec4<f32>;
    var p10_0 : vec4<f32>;
    var p11_0 : vec4<f32>;
    nca_perceive_slice_0(px_1, u_1, v_2, i32(2), &(cur2_0), &(p8_0), &(p9_0), &(p10_0), &(p11_0));
    var cur3_0 : vec4<f32>;
    var p12_0 : vec4<f32>;
    var p13_0 : vec4<f32>;
    var p14_0 : vec4<f32>;
    var p15_0 : vec4<f32>;
    nca_perceive_slice_0(px_1, u_1, v_2, i32(3), &(cur3_0), &(p12_0), &(p13_0), &(p14_0), &(p15_0));
    var H4_0 : u32 = (H_0 >> (u32(2)));
    var _S38 : u32 = u32(64) + H_0 * u32(16);
    var _S39 : u32 = u32(64) + H_0 * u32(20);
    var _S40 : u32 = _S39 + level_3 * H4_0;
    var _S41 : u32 = _S39 + _S35 * H4_0;
    const _S42 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var bias4_0 : vec4<f32> = _S42;
    var h_3 : u32 = u32(0);
    var d0_0 : vec4<f32> = _S42;
    var d1_0 : vec4<f32> = _S42;
    var d2_0 : vec4<f32> = _S42;
    var d3_0 : vec4<f32> = _S42;
    loop
    {
        if((h_3 < H_0))
        {
        }
        else
        {
            break;
        }
        var lane_0 : u32 = (h_3 & (u32(3)));
        if(lane_0 == u32(0))
        {
            var h4_0 : u32 = (h_3 >> (u32(2)));
            bias4_0 = u_weights_0[_S40 + h4_0] + u_weights_0[_S41 + h4_0] * vec4<f32>(_S36);
        }
        var row1_0 : u32 = u32(64) + h_3 * u32(16);
        var _S43 : f32 = max(pick_f4_0(bias4_0, lane_0) + dot(u_weights_0[row1_0], p0_0) + dot(u_weights_0[row1_0 + u32(1)], p1_0) + dot(u_weights_0[row1_0 + u32(2)], p2_0) + dot(u_weights_0[row1_0 + u32(3)], p3_0) + dot(u_weights_0[row1_0 + u32(4)], p4_0) + dot(u_weights_0[row1_0 + u32(5)], p5_0) + dot(u_weights_0[row1_0 + u32(6)], p6_0) + dot(u_weights_0[row1_0 + u32(7)], p7_0) + dot(u_weights_0[row1_0 + u32(8)], p8_0) + dot(u_weights_0[row1_0 + u32(9)], p9_0) + dot(u_weights_0[row1_0 + u32(10)], p10_0) + dot(u_weights_0[row1_0 + u32(11)], p11_0) + dot(u_weights_0[row1_0 + u32(12)], p12_0) + dot(u_weights_0[row1_0 + u32(13)], p13_0) + dot(u_weights_0[row1_0 + u32(14)], p14_0) + dot(u_weights_0[row1_0 + u32(15)], p15_0), 0.0f);
        if((_S43 > 0.0f))
        {
            var row2_0 : u32 = _S38 + h_3 * u32(4);
            var _S44 : vec4<f32> = vec4<f32>(_S43);
            var d1_1 : vec4<f32> = d1_0 + u_weights_0[row2_0 + u32(1)] * _S44;
            var d2_1 : vec4<f32> = d2_0 + u_weights_0[row2_0 + u32(2)] * _S44;
            var d3_1 : vec4<f32> = d3_0 + u_weights_0[row2_0 + u32(3)] * _S44;
            d0_0 = d0_0 + u_weights_0[row2_0] * _S44;
            d1_0 = d1_1;
            d2_0 = d2_1;
            d3_0 = d3_1;
        }
        h_3 = h_3 + u32(1);
    }
    const limLo_0 : vec4<f32> = vec4<f32>(-1.25f, -1.25f, -1.25f, -1.25f);
    const limHi_0 : vec4<f32> = vec4<f32>(1.25f, 1.25f, 1.25f, 1.25f);
    const stLo_0 : vec4<f32> = vec4<f32>(-4.0f, -4.0f, -4.0f, -4.0f);
    const stHi_0 : vec4<f32> = vec4<f32>(4.0f, 4.0f, 4.0f, 4.0f);
    var _S45 : vec3<u32> = vec3<u32>(_S37, u32(0));
    textureStore((dstState_0), ((_S45)).xy, i32(((_S45)).z), (clamp(cur0_0 + clamp(d0_0, limLo_0, limHi_0), stLo_0, stHi_0)));
    var _S46 : vec3<u32> = vec3<u32>(_S37, u32(1));
    textureStore((dstState_0), ((_S46)).xy, i32(((_S46)).z), (clamp(cur1_0 + clamp(d1_0, limLo_0, limHi_0), stLo_0, stHi_0)));
    var _S47 : vec3<u32> = vec3<u32>(_S37, u32(2));
    textureStore((dstState_0), ((_S47)).xy, i32(((_S47)).z), (clamp(cur2_0 + clamp(d2_0, limLo_0, limHi_0), stLo_0, stHi_0)));
    var _S48 : vec3<u32> = vec3<u32>(_S37, u32(3));
    textureStore((dstState_0), ((_S48)).xy, i32(((_S48)).z), (clamp(cur3_0 + clamp(d3_0, limLo_0, limHi_0), stLo_0, stHi_0)));
    return;
}

fn nca_ycocg_to_srgb_0( Y_0 : f32,  Co_0 : f32,  Cg_0 : f32) -> vec3<f32>
{
    var t_0 : f32 = Y_0 - 0.5f * Cg_0;
    var b_1 : f32 = t_0 - 0.5f * Co_0;
    return clamp(vec3<f32>(b_1 + Co_0, t_0 + Cg_0, b_1), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
}

fn clamp_normal_disk_0( nxy_in_0 : vec2<f32>,  lim_0 : f32) -> vec2<f32>
{
    var l_0 : f32 = length(nxy_in_0);
    var _S49 : vec2<f32>;
    if((l_0 > lim_0))
    {
        _S49 = nxy_in_0 * vec2<f32>((lim_0 / max(l_0, 1.00000001168609742e-07f)));
    }
    else
    {
        _S49 = nxy_in_0;
    }
    return _S49;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_nca_pack_pbr(@builtin(global_invocation_id) gid_2 : vec3<u32>)
{
    var W_2 : u32 = u_cfg_0.dims_0.x;
    var _S50 : u32 = gid_2.x;
    var _S51 : bool;
    if((_S50 >= W_2))
    {
        _S51 = true;
    }
    else
    {
        _S51 = ((gid_2.y) >= W_2);
    }
    if(_S51)
    {
        return;
    }
    var _S52 : i32 = i32(_S50);
    var sx_0 : i32 = _S52 + u_cfg_0.tile_0.x;
    var _S53 : i32 = i32(gid_2.y);
    var sy_0 : i32 = _S53 + u_cfg_0.tile_0.y;
    var dstXY_0 : vec2<u32> = vec2<u32>(u32(_S52 + u_cfg_0.tile_0.z), u32(_S53 + u_cfg_0.tile_0.w));
    var _S54 : vec4<i32> = vec4<i32>(sx_0, sy_0, i32(0), i32(0));
    var _S55 : vec4<i32> = vec4<i32>(sx_0, sy_0, i32(1), i32(0));
    var p0_1 : vec4<f32> = u_weights_0[u32(0)] + u_weights_0[u32(2)] * (textureLoad((srcState_0), ((_S54)).xy, i32(((_S54)).z), ((_S54)).w));
    var p1_1 : vec4<f32> = u_weights_0[u32(1)] + u_weights_0[u32(3)] * (textureLoad((srcState_0), ((_S55)).xy, i32(((_S55)).z), ((_S55)).w));
    var alb_srgb_0 : vec3<f32> = nca_ycocg_to_srgb_0(p0_1.x, p0_1.y, p0_1.z);
    var rgh_0 : f32 = clamp(p0_1.w, 0.045000001788139343f, 0.98000001907348633f);
    var nr_0 : f32;
    if(((u_cfg_0.aux_0.x) > 0.0f))
    {
        nr_0 = clamp(u_cfg_0.aux_0.x, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_0 = 1.0f;
    }
    var nxy_0 : vec2<f32> = clamp_normal_disk_0(p1_1.xy, 0.95999997854232788f);
    var nEnc_0 : vec2<f32>;
    if((nr_0 < 0.99989998340606689f))
    {
        nEnc_0 = clamp(nxy_0 / vec2<f32>(nr_0), vec2<f32>(-1.0f, -1.0f), vec2<f32>(1.0f, 1.0f));
    }
    else
    {
        nEnc_0 = nxy_0;
    }
    var ao_0 : f32 = clamp(p1_1.z, 0.0f, 1.0f);
    var height_0 : f32 = clamp(p1_1.w, 0.0f, 1.0f);
    textureStore((outAlbedoRough_0), (dstXY_0), (vec4<f32>(alb_srgb_0, rgh_0)));
    textureStore((outNormalAoHeight_0), (dstXY_0), (vec4<f32>(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, ao_0, height_0)));
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_nca_pack_aux(@builtin(global_invocation_id) gid_3 : vec3<u32>)
{
    var W_3 : u32 = u_cfg_0.dims_0.x;
    var _S56 : u32 = gid_3.x;
    var _S57 : bool;
    if((_S56 >= W_3))
    {
        _S57 = true;
    }
    else
    {
        _S57 = ((gid_3.y) >= W_3);
    }
    if(_S57)
    {
        return;
    }
    var _S58 : i32 = i32(_S56);
    var sx_1 : i32 = _S58 + u_cfg_0.tile_0.x;
    var _S59 : i32 = i32(gid_3.y);
    var sy_1 : i32 = _S59 + u_cfg_0.tile_0.y;
    var _S60 : u32 = u32(_S58 + u_cfg_0.tile_0.z);
    var _S61 : u32 = u32(_S59 + u_cfg_0.tile_0.w);
    var dstXY_1 : vec2<u32> = vec2<u32>(_S60, _S61);
    var slotsA_0 : vec4<f32> = u_weights_0[u32(46)];
    var metSlot_0 : i32 = i32(round(slotsA_0.x));
    var thkSlot_0 : i32 = i32(round(slotsA_0.y));
    var opaSlot_0 : i32 = i32(round(slotsA_0.z));
    var chMode_0 : u32 = u_cfg_0.flags_0.x;
    var pFlags_0 : u32 = u_cfg_0.flags_0.y;
    var targetSlot_0 : i32;
    if(((pFlags_0 & (u32(4)))) != u32(0))
    {
        targetSlot_0 = i32(u_cfg_0.flags_0.z);
    }
    else
    {
        if((metSlot_0 >= i32(0)))
        {
            targetSlot_0 = metSlot_0;
        }
        else
        {
            if((thkSlot_0 >= i32(0)))
            {
                targetSlot_0 = thkSlot_0;
            }
            else
            {
                if((opaSlot_0 >= i32(0)))
                {
                    targetSlot_0 = opaSlot_0;
                }
                else
                {
                    targetSlot_0 = i32(-1);
                }
            }
        }
    }
    if((targetSlot_0 >= i32(0)))
    {
        _S57 = (targetSlot_0 < i32(4));
    }
    else
    {
        _S57 = false;
    }
    var auxVal_0 : f32;
    if(_S57)
    {
        var _S62 : vec4<i32> = vec4<i32>(sx_1, sy_1, i32(2), i32(0));
        var raw_0 : f32 = pick_f4_0(u_weights_0[u32(44)] + u_weights_0[u32(45)] * (textureLoad((srcState_0), ((_S62)).xy, i32(((_S62)).z), ((_S62)).w)), u32(targetSlot_0));
        if(targetSlot_0 == opaSlot_0)
        {
            var aMeta_0 : vec4<f32> = u_weights_0[u32(51)];
            var _S63 : f32 = aMeta_0.x;
            if((_S63 > 0.0f))
            {
                auxVal_0 = _S63;
            }
            else
            {
                auxVal_0 = 0.5f;
            }
            var _S64 : f32 = aMeta_0.y;
            var slope_0 : f32;
            if((_S64 > 0.0f))
            {
                slope_0 = _S64;
            }
            else
            {
                slope_0 = 2.5f;
            }
            auxVal_0 = clamp(auxVal_0 + slope_0 * raw_0, 0.0f, 1.0f);
        }
        else
        {
            auxVal_0 = clamp(raw_0, 0.0f, 1.0f);
        }
    }
    else
    {
        auxVal_0 = 0.0f;
    }
    var outVal_0 : vec4<f32>;
    if(chMode_0 == u32(0))
    {
        outVal_0 = vec4<f32>(auxVal_0, auxVal_0, auxVal_0, 1.0f);
    }
    else
    {
        var base_1 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 1.0f);
        if(((pFlags_0 & (u32(1)))) == u32(0))
        {
            var _S65 : vec3<i32> = vec3<i32>(i32(_S60), i32(_S61), i32(0));
            base_1 = (textureLoad((srcAuxOrAlb_0), ((_S65)).xy, ((_S65)).z));
        }
        if(chMode_0 == u32(1))
        {
            base_1[i32(0)] = auxVal_0;
        }
        else
        {
            if(chMode_0 == u32(2))
            {
                base_1[i32(1)] = auxVal_0;
            }
            else
            {
                if(chMode_0 == u32(3))
                {
                    base_1[i32(2)] = auxVal_0;
                }
                else
                {
                    if(chMode_0 == u32(4))
                    {
                        base_1[i32(3)] = auxVal_0;
                    }
                }
            }
        }
        if(((pFlags_0 & (u32(2)))) != u32(0))
        {
            base_1[i32(3)] = 1.0f;
        }
        outVal_0 = base_1;
    }
    textureStore((outAlbedoRough_0), (dstXY_1), (outVal_0));
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_nca_pack_ext(@builtin(global_invocation_id) gid_4 : vec3<u32>)
{
    var W_4 : u32 = u_cfg_0.dims_0.x;
    var _S66 : u32 = gid_4.x;
    var _S67 : bool;
    if((_S66 >= W_4))
    {
        _S67 = true;
    }
    else
    {
        _S67 = ((gid_4.y) >= W_4);
    }
    if(_S67)
    {
        return;
    }
    var _S68 : i32 = i32(_S66);
    var _S69 : i32 = i32(gid_4.y);
    var dstXY_2 : vec2<u32> = vec2<u32>(u32(_S68 + u_cfg_0.tile_0.z), u32(_S69 + u_cfg_0.tile_0.w));
    var _S70 : vec4<i32> = vec4<i32>(_S68 + u_cfg_0.tile_0.x, _S69 + u_cfg_0.tile_0.y, i32(2), i32(0));
    var extVal_0 : vec4<f32> = u_weights_0[u32(44)] + u_weights_0[u32(45)] * (textureLoad((srcState_0), ((_S70)).xy, i32(((_S70)).z), ((_S70)).w));
    var slotsA_1 : vec4<f32> = u_weights_0[u32(46)];
    var slotsB_0 : vec4<f32> = u_weights_0[u32(47)];
    var _S71 : i32 = i32(round(slotsA_1.x));
    var _S72 : i32 = i32(round(slotsA_1.y));
    var _S73 : i32 = i32(round(slotsA_1.z));
    var emSlot_0 : i32 = i32(round(slotsA_1.w));
    var aniSlot_0 : i32 = i32(round(slotsB_0.x));
    var emMode_0 : u32 = u32(max(round(slotsB_0.y), 0.0f));
    var writeMask_0 : u32 = u_cfg_0.flags_0.x;
    if(((writeMask_0 & (u32(1)))) != u32(0))
    {
        var aMeta_1 : vec4<f32> = u_weights_0[u32(51)];
        var _S74 : f32 = aMeta_1.x;
        var _S75 : f32;
        if((_S74 > 0.0f))
        {
            _S75 = _S74;
        }
        else
        {
            _S75 = 0.5f;
        }
        var _S76 : f32 = aMeta_1.y;
        var _S77 : f32;
        if((_S76 > 0.0f))
        {
            _S77 = _S76;
        }
        else
        {
            _S77 = 2.5f;
        }
        const _S78 : vec2<f32> = vec2<f32>(0.5f, 0.5f);
        var _S79 : bool = (aniSlot_0 >= i32(0));
        if(_S79)
        {
            _S67 = (aniSlot_0 <= i32(2));
        }
        else
        {
            _S67 = false;
        }
        var aniso01_0 : vec2<f32>;
        if(_S67)
        {
            var a2_0 : vec2<f32> = vec2<f32>(pick_f4_0(extVal_0, u32(aniSlot_0)), pick_f4_0(extVal_0, u32(aniSlot_0 + i32(1))));
            var al_0 : f32 = length(a2_0);
            if((al_0 > 1.0f))
            {
                aniso01_0 = a2_0 * vec2<f32>((1.0f / max(al_0, 1.00000001168609742e-07f)));
            }
            else
            {
                aniso01_0 = a2_0;
            }
            aniso01_0 = vec2<f32>(0.5f + 0.5f * aniso01_0.x, 0.5f + 0.5f * aniso01_0.y);
        }
        else
        {
            aniso01_0 = _S78;
        }
        var outCh_0 : array<f32, i32(4)>;
        outCh_0[i32(0)] = 1.0f;
        outCh_0[i32(1)] = 1.0f;
        outCh_0[i32(2)] = 1.0f;
        outCh_0[i32(3)] = 1.0f;
        var s_0 : i32 = i32(0);
        loop
        {
            if((s_0 < i32(4)))
            {
            }
            else
            {
                break;
            }
            var raw_1 : f32 = pick_f4_0(extVal_0, u32(s_0));
            if(s_0 == _S71)
            {
                _S67 = true;
            }
            else
            {
                _S67 = s_0 == _S72;
            }
            if(_S67)
            {
                outCh_0[s_0] = clamp(raw_1, 0.0f, 1.0f);
            }
            else
            {
                if(s_0 == _S73)
                {
                    outCh_0[s_0] = clamp(_S75 + _S77 * raw_1, 0.0f, 1.0f);
                }
                else
                {
                    if(s_0 == aniSlot_0)
                    {
                        outCh_0[s_0] = aniso01_0.x;
                    }
                    else
                    {
                        var _S80 : bool;
                        if(_S79)
                        {
                            _S80 = s_0 == (aniSlot_0 + i32(1));
                        }
                        else
                        {
                            _S80 = false;
                        }
                        if(_S80)
                        {
                            outCh_0[s_0] = aniso01_0.y;
                        }
                    }
                }
            }
            s_0 = s_0 + i32(1);
        }
        textureStore((outAlbedoRough_0), (dstXY_2), (vec4<f32>(outCh_0[i32(0)], outCh_0[i32(1)], outCh_0[i32(2)], outCh_0[i32(3)])));
    }
    if(((writeMask_0 & (u32(2)))) != u32(0))
    {
        const _S81 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
        if(emMode_0 == u32(1))
        {
            _S67 = (emSlot_0 >= i32(0));
        }
        else
        {
            _S67 = false;
        }
        if(_S67)
        {
            _S67 = (emSlot_0 < i32(4));
        }
        else
        {
            _S67 = false;
        }
        var em_srgb_0 : vec3<f32>;
        if(_S67)
        {
            var c1_0 : vec3<f32> = u_weights_0[u32(48)].xyz;
            var c2_0 : vec3<f32> = u_weights_0[u32(49)].xyz;
            var c3_0 : vec3<f32> = u_weights_0[u32(50)].xyz;
            var t_1 : f32 = clamp((pick_f4_0(extVal_0, u32(emSlot_0)) - 0.02500000037252903f) / 0.97500002384185791f, 0.0f, 1.0f) * 3.0f;
            if((t_1 <= 1.0f))
            {
                em_srgb_0 = mix(_S81, c1_0, vec3<f32>(t_1));
            }
            else
            {
                if((t_1 <= 2.0f))
                {
                    em_srgb_0 = mix(c1_0, c2_0, vec3<f32>((t_1 - 1.0f)));
                }
                else
                {
                    em_srgb_0 = mix(c2_0, c3_0, vec3<f32>((t_1 - 2.0f)));
                }
            }
            em_srgb_0 = clamp(em_srgb_0, _S81, vec3<f32>(1.0f, 1.0f, 1.0f));
        }
        else
        {
            if(emMode_0 == u32(2))
            {
                _S67 = (emSlot_0 >= i32(0));
            }
            else
            {
                _S67 = false;
            }
            if(_S67)
            {
                _S67 = (emSlot_0 <= i32(1));
            }
            else
            {
                _S67 = false;
            }
            if(_S67)
            {
                var rgb_raw_0 : vec3<f32> = nca_ycocg_to_srgb_0(pick_f4_0(extVal_0, u32(emSlot_0)), pick_f4_0(extVal_0, u32(emSlot_0 + i32(1))), pick_f4_0(extVal_0, u32(emSlot_0 + i32(2))));
                var _S82 : f32 = max(rgb_raw_0.x, max(rgb_raw_0.y, rgb_raw_0.z));
                if((_S82 > 0.02500000037252903f))
                {
                    em_srgb_0 = clamp(rgb_raw_0 * vec3<f32>(((_S82 - 0.02500000037252903f) / (0.97500002384185791f * _S82))), _S81, vec3<f32>(1.0f, 1.0f, 1.0f));
                }
                else
                {
                    em_srgb_0 = _S81;
                }
            }
            else
            {
                em_srgb_0 = _S81;
            }
        }
        textureStore((outNormalAoHeight_0), (dstXY_2), (vec4<f32>(em_srgb_0, 1.0f)));
    }
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_pack_gltf_pbr(@builtin(global_invocation_id) gid_5 : vec3<u32>)
{
    var W_5 : u32 = u_cfg_0.dims_0.x;
    var H_1 : u32;
    if(((u_cfg_0.dims_0.y) > u32(0)))
    {
        H_1 = u_cfg_0.dims_0.y;
    }
    else
    {
        H_1 = W_5;
    }
    var _S83 : u32 = gid_5.x;
    var _S84 : bool;
    if((_S83 >= W_5))
    {
        _S84 = true;
    }
    else
    {
        _S84 = ((gid_5.y) >= H_1);
    }
    if(_S84)
    {
        return;
    }
    var _S85 : i32 = i32(_S83);
    var _S86 : i32 = i32(gid_5.y);
    var dstXY_3 : vec2<u32> = vec2<u32>(u32(_S85 + u_cfg_0.tile_0.z), u32(_S86 + u_cfg_0.tile_0.w));
    var _S87 : vec3<i32> = vec3<i32>(vec2<i32>(_S85 + u_cfg_0.tile_0.x, _S86 + u_cfg_0.tile_0.y), i32(0));
    var nrmAoH_0 : vec4<f32> = (textureLoad((srcNrmAoH_0), ((_S87)).xy, ((_S87)).z));
    var packMode_0 : u32 = u_cfg_0.flags_0.y;
    if(packMode_0 == u32(2))
    {
        var aoOnly_0 : f32 = clamp(nrmAoH_0.z, 0.0f, 1.0f);
        textureStore((outAlbedoRough_0), (dstXY_3), (vec4<f32>(aoOnly_0, aoOnly_0, aoOnly_0, 1.0f)));
        return;
    }
    var albRgh_0 : vec4<f32> = (textureLoad((srcAuxOrAlb_0), ((_S87)).xy, ((_S87)).z));
    var metSlot_1 : i32;
    var thkSlot_1 : i32;
    var opaSlot_1 : i32;
    var aniSlot_1 : i32;
    if((u_cfg_0.flags_0.w) != u32(0))
    {
        var pk_0 : u32 = u_cfg_0.flags_0.x;
        var _S88 : i32 = i32((((pk_0 >> (u32(4)))) & (u32(15)))) - i32(1);
        var _S89 : i32 = i32((((pk_0 >> (u32(8)))) & (u32(15)))) - i32(1);
        var _S90 : i32 = i32((((pk_0 >> (u32(12)))) & (u32(15)))) - i32(1);
        metSlot_1 = i32((pk_0 & (u32(15)))) - i32(1);
        thkSlot_1 = _S88;
        opaSlot_1 = _S89;
        aniSlot_1 = _S90;
    }
    else
    {
        var auxType_0 : u32 = u_cfg_0.flags_0.x;
        var auxCh_0 : i32 = i32(((u_cfg_0.flags_0.z) & (u32(3))));
        if(auxType_0 == u32(1))
        {
            metSlot_1 = auxCh_0;
            thkSlot_1 = i32(-1);
        }
        else
        {
            if(auxType_0 == u32(2))
            {
                metSlot_1 = auxCh_0;
            }
            else
            {
                metSlot_1 = i32(-1);
            }
            var _S91 : i32 = metSlot_1;
            metSlot_1 = i32(-1);
            thkSlot_1 = _S91;
        }
        opaSlot_1 = i32(-1);
        aniSlot_1 = i32(-1);
    }
    const _S92 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 1.0f);
    var _S93 : bool = (metSlot_1 >= i32(0));
    if(_S93)
    {
        _S84 = true;
    }
    else
    {
        _S84 = (thkSlot_1 >= i32(0));
    }
    if(_S84)
    {
        _S84 = true;
    }
    else
    {
        _S84 = (opaSlot_1 >= i32(0));
    }
    if(_S84)
    {
        _S84 = true;
    }
    else
    {
        _S84 = (aniSlot_1 >= i32(0));
    }
    var extPx_0 : vec4<f32>;
    if(_S84)
    {
        extPx_0 = (textureLoad((srcAuxMap_0), ((_S87)).xy, ((_S87)).z));
    }
    else
    {
        extPx_0 = _S92;
    }
    var tVal_0 : f32;
    if(packMode_0 == u32(1))
    {
        var hVal_0 : f32 = clamp(nrmAoH_0.w, 0.0f, 1.0f);
        var _S94 : f32 = clamp(u_cfg_0.aux_0.y, 0.0f, 1.0f);
        if((thkSlot_1 >= i32(0)))
        {
            _S84 = (thkSlot_1 < i32(4));
        }
        else
        {
            _S84 = false;
        }
        if(_S84)
        {
            tVal_0 = clamp(pick_f4_0(extPx_0, u32(thkSlot_1)), 0.0f, 1.0f);
        }
        else
        {
            tVal_0 = _S94;
        }
        textureStore((outAlbedoRough_0), (dstXY_3), (vec4<f32>(hVal_0, hVal_0, hVal_0, 1.0f)));
        textureStore((outNormalAoHeight_0), (dstXY_3), (vec4<f32>(tVal_0, tVal_0, tVal_0, 1.0f)));
        if((aniSlot_1 >= i32(0)))
        {
            _S84 = (aniSlot_1 <= i32(2));
        }
        else
        {
            _S84 = false;
        }
        if(_S84)
        {
            var a2_1 : vec2<f32> = vec2<f32>(pick_f4_0(extPx_0, u32(aniSlot_1)) * 2.0f - 1.0f, pick_f4_0(extPx_0, u32(aniSlot_1 + i32(1))) * 2.0f - 1.0f);
            var s_1 : f32 = clamp(length(a2_1), 0.0f, 1.0f);
            var u2_0 : vec2<f32>;
            if((s_1 > 9.9999997473787516e-05f))
            {
                u2_0 = a2_1 / vec2<f32>(s_1);
            }
            else
            {
                u2_0 = vec2<f32>(1.0f, 0.0f);
            }
            var _S95 : f32 = u2_0.x;
            var cosT_0 : f32 = sqrt(max(0.5f * (1.0f + _S95), 0.0f));
            if(((u2_0.y) >= 0.0f))
            {
                tVal_0 = 1.0f;
            }
            else
            {
                tVal_0 = -1.0f;
            }
            textureStore((outGltfOrm_0), (dstXY_3), (vec4<f32>(0.5f + 0.5f * cosT_0, 0.5f + 0.5f * (tVal_0 * sqrt(max(0.5f * (1.0f - _S95), 0.0f))), s_1, 1.0f)));
        }
        else
        {
            textureStore((outGltfOrm_0), (dstXY_3), (vec4<f32>(hVal_0, tVal_0, 0.0f, 1.0f)));
        }
        return;
    }
    if(((u_cfg_0.aux_0.z) > 0.0f))
    {
        tVal_0 = clamp(u_cfg_0.aux_0.z, 0.05000000074505806f, 1.0f);
    }
    else
    {
        tVal_0 = 1.0f;
    }
    var nxy_1 : vec2<f32> = clamp_normal_disk_0((nrmAoH_0.xy * vec2<f32>(2.0f) - vec2<f32>(1.0f)) * vec2<f32>(tVal_0), 0.95999997854232788f);
    var n01_0 : vec3<f32> = vec3<f32>(0.5f + 0.5f * nxy_1.x, 0.5f + 0.5f * nxy_1.y, 0.5f + 0.5f * sqrt(max(1.0f - dot(nxy_1, nxy_1), 0.0099999997764825821f)));
    var ao_1 : f32 = clamp(nrmAoH_0.z, 0.0f, 1.0f);
    var rgh_1 : f32 = clamp(albRgh_0.w, 0.045000001788139343f, 0.98000001907348633f);
    var _S96 : f32 = clamp(u_cfg_0.aux_0.x, 0.0f, 1.0f);
    if(_S93)
    {
        _S84 = (metSlot_1 < i32(4));
    }
    else
    {
        _S84 = false;
    }
    var met_0 : f32;
    if(_S84)
    {
        met_0 = clamp(pick_f4_0(extPx_0, u32(metSlot_1)), 0.0f, 1.0f);
    }
    else
    {
        met_0 = _S96;
    }
    if((opaSlot_1 >= i32(0)))
    {
        _S84 = (opaSlot_1 < i32(4));
    }
    else
    {
        _S84 = false;
    }
    var opa_0 : f32;
    if(_S84)
    {
        opa_0 = clamp(pick_f4_0(extPx_0, u32(opaSlot_1)), 0.0f, 1.0f);
    }
    else
    {
        opa_0 = 1.0f;
    }
    textureStore((outAlbedoRough_0), (dstXY_3), (vec4<f32>(albRgh_0.xyz, opa_0)));
    textureStore((outNormalAoHeight_0), (dstXY_3), (vec4<f32>(n01_0, 1.0f)));
    textureStore((outGltfOrm_0), (dstXY_3), (vec4<f32>(ao_1, rgh_1, met_0, 1.0f)));
    return;
}

