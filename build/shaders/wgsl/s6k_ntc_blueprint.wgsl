struct NtcCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) flags_0 : vec4<u32>,
    @align(16) aux_0 : vec4<f32>,
    @align(16) tile_0 : vec4<i32>,
};

@binding(0) @group(0) var<uniform> u_cfg_0 : NtcCfg_std140_0;
@binding(1) @group(0) var<storage, read> u_ntc_0 : array<vec4<f32>>;

@binding(3) @group(0) var texG1_0 : texture_2d_array<f32>;

@binding(4) @group(0) var smp_0 : sampler;

@binding(2) @group(0) var texG0_0 : texture_2d_array<f32>;

@binding(5) @group(0) var dstState_0 : texture_storage_2d_array<rgba16float, write>;

fn ntc_tri_0( t_0 : f32) -> f32
{
    return 1.0f - 4.0f * abs(t_0 - floor(t_0) - 0.5f);
}

fn ntc_pick4_0( v_0 : vec4<f32>,  k_0 : u32) -> f32
{
    if(k_0 == u32(1))
    {
        return v_0.y;
    }
    if(k_0 == u32(2))
    {
        return v_0.z;
    }
    if(k_0 == u32(3))
    {
        return v_0.w;
    }
    return v_0.x;
}

fn ntc_hgelu_0( x_0 : f32) -> f32
{
    if((x_0 <= -1.5f))
    {
        return 0.0f;
    }
    if((x_0 >= 1.5f))
    {
        return x_0;
    }
    var s_0 : f32 = x_0 + 1.5f;
    return s_0 * s_0 * 0.1666666716337204f;
}

fn ntc_set4_0( v_1 : vec4<f32>,  k_1 : u32,  val_0 : f32) -> vec4<f32>
{
    if(k_1 == u32(0))
    {
        return vec4<f32>(val_0, v_1.y, v_1.z, v_1.w);
    }
    if(k_1 == u32(1))
    {
        return vec4<f32>(v_1.x, val_0, v_1.z, v_1.w);
    }
    if(k_1 == u32(2))
    {
        return vec4<f32>(v_1.x, v_1.y, val_0, v_1.w);
    }
    return vec4<f32>(v_1.x, v_1.y, v_1.z, val_0);
}

fn ntc_l0_group_0( k_2 : u32,  x0_0 : vec4<f32>,  x1_0 : vec4<f32>,  x2_0 : vec4<f32>,  x3_0 : vec4<f32>,  x4_0 : vec4<f32>,  x5_0 : vec4<f32>,  x6_0 : vec4<f32>,  x7_0 : vec4<f32>,  x8_0 : vec4<f32>,  x9_0 : vec4<f32>,  x10_0 : vec4<f32>,  x11_0 : vec4<f32>,  x12_0 : vec4<f32>,  x13_0 : vec4<f32>) -> vec4<f32>
{
    var _S1 : vec4<f32> = u_ntc_0[u32(912) + k_2];
    var acc4_0 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var c_0 : u32 = u32(0);
    loop
    {
        if((c_0 < u32(4)))
        {
        }
        else
        {
            break;
        }
        var r0_0 : u32 = u32(16) + (((k_2 << (u32(2)))) + c_0) * u32(14);
        var _S2 : vec4<f32> = ntc_set4_0(acc4_0, c_0, ntc_hgelu_0(ntc_pick4_0(_S1, c_0) + dot(u_ntc_0[r0_0], x0_0) + dot(u_ntc_0[r0_0 + u32(1)], x1_0) + dot(u_ntc_0[r0_0 + u32(2)], x2_0) + dot(u_ntc_0[r0_0 + u32(3)], x3_0) + dot(u_ntc_0[r0_0 + u32(4)], x4_0) + dot(u_ntc_0[r0_0 + u32(5)], x5_0) + dot(u_ntc_0[r0_0 + u32(6)], x6_0) + dot(u_ntc_0[r0_0 + u32(7)], x7_0) + dot(u_ntc_0[r0_0 + u32(8)], x8_0) + dot(u_ntc_0[r0_0 + u32(9)], x9_0) + dot(u_ntc_0[r0_0 + u32(10)], x10_0) + dot(u_ntc_0[r0_0 + u32(11)], x11_0) + dot(u_ntc_0[r0_0 + u32(12)], x12_0) + dot(u_ntc_0[r0_0 + u32(13)], x13_0)));
        var _S3 : u32 = c_0 + u32(1);
        acc4_0 = _S2;
        c_0 = _S3;
    }
    return acc4_0;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_ntc_decode(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var outH_0 : u32 = u_cfg_0.dims_0.y;
    var _S4 : u32 = gid_0.x;
    var _S5 : bool;
    if((_S4 >= (u_cfg_0.dims_0.x)))
    {
        _S5 = true;
    }
    else
    {
        _S5 = ((gid_0.y) >= outH_0);
    }
    if(_S5)
    {
        return;
    }
    var fullWi_0 : i32 = i32(max(u_cfg_0.dims_0.z, u32(1)));
    var fullHi_0 : i32 = i32(max(u_cfg_0.dims_0.w, u32(1)));
    var _S6 : i32 = i32(_S4);
    var gx_i_0 : i32 = _S6 + u_cfg_0.tile_0.x;
    var _S7 : i32 = i32(gid_0.y);
    var gy_i_0 : i32 = _S7 + u_cfg_0.tile_0.y;
    var gx_i_1 : i32;
    var gy_i_1 : i32;
    if(((u_cfg_0.aux_0.x) > 0.5f))
    {
        var _S8 : i32 = clamp(gy_i_0, i32(0), fullHi_0 - i32(1));
        gx_i_1 = clamp(gx_i_0, i32(0), fullWi_0 - i32(1));
        gy_i_1 = _S8;
    }
    else
    {
        gx_i_1 = gx_i_0;
        gy_i_1 = gy_i_0;
    }
    var uv_0 : vec2<f32> = (vec2<f32>(f32(gx_i_1), f32(gy_i_1)) + vec2<f32>(0.5f)) / vec2<f32>(f32(fullWi_0), f32(fullHi_0));
    var w1f_0 : f32 = f32(max(u_cfg_0.flags_0.z, u32(1)));
    var h1f_0 : f32 = f32(max(u_cfg_0.flags_0.w, u32(1)));
    var dx1_0 : f32 = 0.25f / w1f_0;
    var dy1_0 : f32 = 0.25f / h1f_0;
    var g1s0_0 : vec4<f32> = u_ntc_0[u32(8)];
    var g1s1_0 : vec4<f32> = u_ntc_0[u32(9)];
    var g1b0_0 : vec4<f32> = u_ntc_0[u32(10)];
    var g1b1_0 : vec4<f32> = u_ntc_0[u32(11)];
    var _S9 : f32 = uv_0.x;
    var _S10 : f32 = _S9 - dx1_0;
    var _S11 : f32 = uv_0.y;
    var _S12 : f32 = _S11 - dy1_0;
    var uvNW_0 : vec2<f32> = vec2<f32>(_S10, _S12);
    var _S13 : f32 = _S9 + dx1_0;
    var uvNE_0 : vec2<f32> = vec2<f32>(_S13, _S12);
    var _S14 : f32 = _S11 + dy1_0;
    var uvSW_0 : vec2<f32> = vec2<f32>(_S10, _S14);
    var uvSE_0 : vec2<f32> = vec2<f32>(_S13, _S14);
    var _S15 : vec3<f32> = vec3<f32>(uvNW_0, 0.0f);
    var x0_1 : vec4<f32> = (textureSampleLevel((texG1_0), (smp_0), ((_S15)).xy, i32(((_S15)).z), (0.0f))) * g1s0_0 + g1b0_0;
    var _S16 : vec3<f32> = vec3<f32>(uvNW_0, 1.0f);
    var x1_1 : vec4<f32> = (textureSampleLevel((texG1_0), (smp_0), ((_S16)).xy, i32(((_S16)).z), (0.0f))) * g1s1_0 + g1b1_0;
    var _S17 : vec3<f32> = vec3<f32>(uvNE_0, 0.0f);
    var x2_1 : vec4<f32> = (textureSampleLevel((texG1_0), (smp_0), ((_S17)).xy, i32(((_S17)).z), (0.0f))) * g1s0_0 + g1b0_0;
    var _S18 : vec3<f32> = vec3<f32>(uvNE_0, 1.0f);
    var x3_1 : vec4<f32> = (textureSampleLevel((texG1_0), (smp_0), ((_S18)).xy, i32(((_S18)).z), (0.0f))) * g1s1_0 + g1b1_0;
    var _S19 : vec3<f32> = vec3<f32>(uvSW_0, 0.0f);
    var x4_1 : vec4<f32> = (textureSampleLevel((texG1_0), (smp_0), ((_S19)).xy, i32(((_S19)).z), (0.0f))) * g1s0_0 + g1b0_0;
    var _S20 : vec3<f32> = vec3<f32>(uvSW_0, 1.0f);
    var x5_1 : vec4<f32> = (textureSampleLevel((texG1_0), (smp_0), ((_S20)).xy, i32(((_S20)).z), (0.0f))) * g1s1_0 + g1b1_0;
    var _S21 : vec3<f32> = vec3<f32>(uvSE_0, 0.0f);
    var x6_1 : vec4<f32> = (textureSampleLevel((texG1_0), (smp_0), ((_S21)).xy, i32(((_S21)).z), (0.0f))) * g1s0_0 + g1b0_0;
    var _S22 : vec3<f32> = vec3<f32>(uvSE_0, 1.0f);
    var x7_1 : vec4<f32> = (textureSampleLevel((texG1_0), (smp_0), ((_S22)).xy, i32(((_S22)).z), (0.0f))) * g1s1_0 + g1b1_0;
    var _S23 : vec3<f32> = vec3<f32>(uv_0, 0.0f);
    var x8_1 : vec4<f32> = (textureSampleLevel((texG0_0), (smp_0), ((_S23)).xy, i32(((_S23)).z), (0.0f))) * u_ntc_0[u32(0)] + u_ntc_0[u32(4)];
    var _S24 : vec3<f32> = vec3<f32>(uv_0, 1.0f);
    var x9_1 : vec4<f32> = (textureSampleLevel((texG0_0), (smp_0), ((_S24)).xy, i32(((_S24)).z), (0.0f))) * u_ntc_0[u32(1)] + u_ntc_0[u32(5)];
    var _S25 : vec3<f32> = vec3<f32>(uv_0, 2.0f);
    var x10_1 : vec4<f32> = (textureSampleLevel((texG0_0), (smp_0), ((_S25)).xy, i32(((_S25)).z), (0.0f))) * u_ntc_0[u32(2)] + u_ntc_0[u32(6)];
    var _S26 : vec3<f32> = vec3<f32>(uv_0, 3.0f);
    var x11_1 : vec4<f32> = (textureSampleLevel((texG0_0), (smp_0), ((_S26)).xy, i32(((_S26)).z), (0.0f))) * u_ntc_0[u32(3)] + u_ntc_0[u32(7)];
    var u1_0 : f32 = w1f_0 * _S9;
    var v1_0 : f32 = h1f_0 * _S11;
    var x12_1 : vec4<f32> = vec4<f32>(ntc_tri_0(u1_0), ntc_tri_0(u1_0 + 0.25f), ntc_tri_0(v1_0), ntc_tri_0(v1_0 + 0.25f));
    var _S27 : f32 = 2.0f * u1_0;
    var _S28 : f32 = 2.0f * v1_0;
    var x13_1 : vec4<f32> = vec4<f32>(ntc_tri_0(_S27), ntc_tri_0(_S27 + 0.25f), ntc_tri_0(_S28), ntc_tri_0(_S28 + 0.25f));
    var _S29 : vec4<f32> = ntc_l0_group_0(u32(0), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S30 : vec4<f32> = ntc_l0_group_0(u32(1), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S31 : vec4<f32> = ntc_l0_group_0(u32(2), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S32 : vec4<f32> = ntc_l0_group_0(u32(3), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S33 : vec4<f32> = ntc_l0_group_0(u32(4), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S34 : vec4<f32> = ntc_l0_group_0(u32(5), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S35 : vec4<f32> = ntc_l0_group_0(u32(6), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S36 : vec4<f32> = ntc_l0_group_0(u32(7), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S37 : vec4<f32> = ntc_l0_group_0(u32(8), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S38 : vec4<f32> = ntc_l0_group_0(u32(9), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S39 : vec4<f32> = ntc_l0_group_0(u32(10), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S40 : vec4<f32> = ntc_l0_group_0(u32(11), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S41 : vec4<f32> = ntc_l0_group_0(u32(12), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S42 : vec4<f32> = ntc_l0_group_0(u32(13), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S43 : vec4<f32> = ntc_l0_group_0(u32(14), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S44 : vec4<f32> = ntc_l0_group_0(u32(15), x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    var _S45 : vec4<f32> = u_ntc_0[u32(12)];
    var _S46 : vec4<f32> = u_ntc_0[u32(13)];
    var _S47 : vec4<f32> = u_ntc_0[u32(14)];
    var _S48 : vec4<f32> = u_ntc_0[u32(15)];
    var j_0 : u32 = u32(0);
    var o0_0 : vec4<f32> = _S45;
    var o1_0 : vec4<f32> = _S46;
    var o2_0 : vec4<f32> = _S47;
    var o3_0 : vec4<f32> = _S48;
    loop
    {
        if((j_0 < u32(64)))
        {
        }
        else
        {
            break;
        }
        var r1_0 : u32 = u32(928) + j_0 * u32(16);
        var a2_0 : f32 = ntc_hgelu_0(ntc_pick4_0(u_ntc_0[u32(1952) + ((j_0 >> (u32(2))))], (j_0 & (u32(3)))) + dot(u_ntc_0[r1_0], _S29) + dot(u_ntc_0[r1_0 + u32(1)], _S30) + dot(u_ntc_0[r1_0 + u32(2)], _S31) + dot(u_ntc_0[r1_0 + u32(3)], _S32) + dot(u_ntc_0[r1_0 + u32(4)], _S33) + dot(u_ntc_0[r1_0 + u32(5)], _S34) + dot(u_ntc_0[r1_0 + u32(6)], _S35) + dot(u_ntc_0[r1_0 + u32(7)], _S36) + dot(u_ntc_0[r1_0 + u32(8)], _S37) + dot(u_ntc_0[r1_0 + u32(9)], _S38) + dot(u_ntc_0[r1_0 + u32(10)], _S39) + dot(u_ntc_0[r1_0 + u32(11)], _S40) + dot(u_ntc_0[r1_0 + u32(12)], _S41) + dot(u_ntc_0[r1_0 + u32(13)], _S42) + dot(u_ntc_0[r1_0 + u32(14)], _S43) + dot(u_ntc_0[r1_0 + u32(15)], _S44));
        if(a2_0 != 0.0f)
        {
            var r2_0 : u32 = u32(1968) + j_0 * u32(4);
            var _S49 : vec4<f32> = vec4<f32>(a2_0);
            var o1_1 : vec4<f32> = o1_0 + u_ntc_0[r2_0 + u32(1)] * _S49;
            var o2_1 : vec4<f32> = o2_0 + u_ntc_0[r2_0 + u32(2)] * _S49;
            var o3_1 : vec4<f32> = o3_0 + u_ntc_0[r2_0 + u32(3)] * _S49;
            o0_0 = o0_0 + u_ntc_0[r2_0] * _S49;
            o1_0 = o1_1;
            o2_0 = o2_1;
            o3_0 = o3_1;
        }
        j_0 = j_0 + u32(1);
    }
    var dstXY_0 : vec2<u32> = vec2<u32>(u32(_S6 + u_cfg_0.tile_0.z), u32(_S7 + u_cfg_0.tile_0.w));
    const lo_0 : vec4<f32> = vec4<f32>(-4.0f, -4.0f, -4.0f, -4.0f);
    const hi_0 : vec4<f32> = vec4<f32>(4.0f, 4.0f, 4.0f, 4.0f);
    var _S50 : vec3<u32> = vec3<u32>(dstXY_0, u32(0));
    textureStore((dstState_0), ((_S50)).xy, i32(((_S50)).z), (clamp(o0_0, lo_0, hi_0)));
    var _S51 : vec3<u32> = vec3<u32>(dstXY_0, u32(1));
    textureStore((dstState_0), ((_S51)).xy, i32(((_S51)).z), (clamp(o1_0, lo_0, hi_0)));
    var _S52 : vec3<u32> = vec3<u32>(dstXY_0, u32(2));
    textureStore((dstState_0), ((_S52)).xy, i32(((_S52)).z), (clamp(o2_0, lo_0, hi_0)));
    var _S53 : vec3<u32> = vec3<u32>(dstXY_0, u32(3));
    textureStore((dstState_0), ((_S53)).xy, i32(((_S53)).z), (clamp(o3_0, lo_0, hi_0)));
    return;
}

fn ntc_u11_0( gx_0 : u32,  gy_0 : u32,  ch_0 : u32,  level_0 : u32,  seed_0 : u32) -> f32
{
    var h_0 : u32 = ((((gx_0 * u32(2654435761)) ^ ((gy_0 * u32(2246822519))))) ^ (((ch_0 + level_0 * u32(37) + seed_0 * u32(131)) * u32(3266489917))));
    var h_1 : u32 = ((h_0 ^ (((h_0 >> (u32(15))))))) * u32(739982445);
    var h_2 : u32 = ((h_1 ^ (((h_1 >> (u32(12))))))) * u32(695872825);
    return f32((((h_2 ^ (((h_2 >> (u32(15))))))) & (u32(65535)))) / 32767.5f - 1.0f;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_ntc_init_fine(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var W_0 : u32 = u_cfg_0.dims_0.x;
    var H_0 : u32 = u_cfg_0.dims_0.y;
    var _S54 : u32 = gid_1.x;
    var _S55 : bool;
    if((_S54 >= W_0))
    {
        _S55 = true;
    }
    else
    {
        _S55 = ((gid_1.y) >= H_0);
    }
    if(_S55)
    {
        return;
    }
    var _S56 : u32 = min(u_cfg_0.dims_0.z, u32(7));
    var _S57 : u32 = u_cfg_0.dims_0.w;
    var _S58 : bool = (u_cfg_0.flags_0.x) != u32(0);
    var borderClamp_0 : bool = (u_cfg_0.flags_0.y) != u32(0);
    var fullW_0 : i32 = i32(max(u_cfg_0.flags_0.z, W_0));
    var fullH_0 : i32 = i32(max(u_cfg_0.flags_0.w, H_0));
    var _S59 : f32 = u_cfg_0.aux_0.x;
    var _S60 : i32 = i32(_S54);
    var gx_i_2 : i32 = _S60 + u_cfg_0.tile_0.x;
    var _S61 : i32 = i32(gid_1.y);
    var gy_i_2 : i32 = _S61 + u_cfg_0.tile_0.y;
    var gx_1 : u32;
    if(borderClamp_0)
    {
        gx_1 = u32(clamp(gx_i_2, i32(0), fullW_0 - i32(1)));
    }
    else
    {
        var _S62 : i32 = gx_i_2 % fullW_0;
        var _S63 : i32 = (_S62 + fullW_0) % fullW_0;
        gx_1 = u32(_S63);
    }
    var gy_1 : u32;
    if(borderClamp_0)
    {
        gy_1 = u32(clamp(gy_i_2, i32(0), fullH_0 - i32(1)));
    }
    else
    {
        var _S64 : i32 = gy_i_2 % fullH_0;
        var _S65 : i32 = (_S64 + fullH_0) % fullH_0;
        gy_1 = u32(_S65);
    }
    var uv_1 : vec2<f32>;
    if(((u_cfg_0.aux_0.w) > 0.0f))
    {
        uv_1 = (vec2<f32>(gid_1.xy) + vec2<f32>(0.50019997358322144f, 0.50019997358322144f) + vec2<f32>(u_cfg_0.aux_0.y, u_cfg_0.aux_0.z)) / vec2<f32>(u_cfg_0.aux_0.w);
    }
    else
    {
        uv_1 = (vec2<f32>(f32(gx_1), f32(gy_1)) + vec2<f32>(0.50019997358322144f)) / vec2<f32>(f32(fullW_0), f32(fullH_0));
    }
    var _S66 : u32 = u32(4) + _S56 * u32(4);
    var _S67 : vec2<u32> = vec2<u32>(u32(_S60 + u_cfg_0.tile_0.z), u32(_S61 + u_cfg_0.tile_0.w));
    const _S68 : vec4<f32> = vec4<f32>(-4.0f, -4.0f, -4.0f, -4.0f);
    const _S69 : vec4<f32> = vec4<f32>(4.0f, 4.0f, 4.0f, 4.0f);
    var g_0 : u32 = u32(0);
    loop
    {
        if((g_0 < u32(4)))
        {
        }
        else
        {
            break;
        }
        var _S70 : vec4<i32> = vec4<i32>(_S60, _S61, i32(g_0), i32(0));
        var base_0 : vec4<f32> = (textureLoad((texG0_0), ((_S70)).xy, i32(((_S70)).z), ((_S70)).w));
        var prev_0 : vec4<f32>;
        if(_S58)
        {
            var _S71 : vec3<f32> = vec3<f32>(uv_1, f32(g_0));
            prev_0 = (textureSampleLevel((texG1_0), (smp_0), ((_S71)).xy, i32(((_S71)).z), (0.0f)));
        }
        else
        {
            prev_0 = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
        }
        var ns_0 : vec4<f32> = u_ntc_0[_S66 + g_0] * vec4<f32>(_S59);
        var c0_0 : u32 = g_0 * u32(4);
        var _S72 : vec3<u32> = vec3<u32>(_S67, g_0);
        textureStore((dstState_0), ((_S72)).xy, i32(((_S72)).z), (clamp(base_0 + prev_0 + vec4<f32>(ns_0.x * ntc_u11_0(gx_1, gy_1, c0_0, _S56, _S57), ns_0.y * ntc_u11_0(gx_1, gy_1, c0_0 + u32(1), _S56, _S57), ns_0.z * ntc_u11_0(gx_1, gy_1, c0_0 + u32(2), _S56, _S57), ns_0.w * ntc_u11_0(gx_1, gy_1, c0_0 + u32(3), _S56, _S57)), _S68, _S69)));
        g_0 = g_0 + u32(1);
    }
    return;
}

fn wrap_or_clamp_0( v_2 : i32,  dim_0 : i32,  doClamp_0 : bool) -> i32
{
    if(doClamp_0)
    {
        return clamp(v_2, i32(0), dim_0 - i32(1));
    }
    if((v_2 < i32(0)))
    {
        return v_2 + dim_0;
    }
    if((v_2 >= dim_0))
    {
        return v_2 - dim_0;
    }
    return v_2;
}

fn load_delta_0( x_1 : i32,  y_0 : i32,  g_1 : i32) -> vec4<f32>
{
    var _S73 : vec4<i32> = vec4<i32>(x_1, y_0, g_1, i32(0));
    return (textureLoad((texG1_0), ((_S73)).xy, i32(((_S73)).z), ((_S73)).w)) - (textureLoad((texG0_0), ((_S73)).xy, i32(((_S73)).z), ((_S73)).w));
}

fn ntc_ycocg_to_srgb_0( Y_0 : f32,  Co_0 : f32,  Cg_0 : f32) -> vec3<f32>
{
    var t_1 : f32 = Y_0 - 0.5f * Cg_0;
    var b_0 : f32 = t_1 - 0.5f * Co_0;
    return clamp(vec3<f32>(b_0 + Co_0, t_1 + Cg_0, b_0), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_ntc_fuse_residual(@builtin(global_invocation_id) gid_2 : vec3<u32>)
{
    var g2Gate_0 : vec4<f32>;
    var W_1 : u32 = u_cfg_0.dims_0.x;
    var H_1 : u32 = u_cfg_0.dims_0.y;
    var _S74 : u32 = gid_2.x;
    var _S75 : bool;
    if((_S74 >= W_1))
    {
        _S75 = true;
    }
    else
    {
        _S75 = ((gid_2.y) >= H_1);
    }
    if(_S75)
    {
        return;
    }
    var r_0 : i32 = i32(max(u_cfg_0.dims_0.z, u32(1)));
    var fuseFlags_0 : u32 = u_cfg_0.dims_0.w;
    var outResOnly_0 : bool = ((fuseFlags_0 & (u32(1)))) != u32(0);
    var doClamp_1 : bool = ((fuseFlags_0 & (u32(6)))) != u32(0);
    var _S76 : f32 = max(u_cfg_0.aux_0.y, 0.0f);
    var ix_0 : i32 = i32(_S74);
    var iy_0 : i32 = i32(gid_2.y);
    var iW_0 : i32 = i32(W_1);
    var iH_0 : i32 = i32(H_1);
    var xm_0 : i32 = wrap_or_clamp_0(ix_0 - r_0, iW_0, doClamp_1);
    var xp_0 : i32 = wrap_or_clamp_0(ix_0 + r_0, iW_0, doClamp_1);
    var ym_0 : i32 = wrap_or_clamp_0(iy_0 - r_0, iH_0, doClamp_1);
    var yp_0 : i32 = wrap_or_clamp_0(iy_0 + r_0, iH_0, doClamp_1);
    var _S77 : vec4<i32> = vec4<i32>(ix_0, iy_0, i32(3), i32(0));
    var base3_0 : vec4<f32> = (textureLoad((texG0_0), ((_S77)).xy, i32(((_S77)).z), ((_S77)).w));
    var gate_0 : f32 = max(u_cfg_0.aux_0.x, 0.0f) / (1.0f + exp(- clamp(base3_0.w, -12.0f, 12.0f)));
    var maxV_0 : vec4<f32> = vec4<f32>(_S76, _S76, _S76, _S76);
    var minV_0 : vec4<f32> = - maxV_0;
    const lo_1 : vec4<f32> = vec4<f32>(-4.0f, -4.0f, -4.0f, -4.0f);
    const hi_1 : vec4<f32> = vec4<f32>(4.0f, 4.0f, 4.0f, 4.0f);
    var dstXY_1 : vec2<u32> = vec2<u32>(u32(ix_0 + u_cfg_0.tile_0.z), u32(iy_0 + u_cfg_0.tile_0.w));
    var g_2 : i32 = i32(0);
    loop
    {
        if((g_2 < i32(2)))
        {
        }
        else
        {
            break;
        }
        var _S78 : vec4<i32> = vec4<i32>(ix_0, iy_0, g_2, i32(0));
        var base_1 : vec4<f32> = (textureLoad((texG0_0), ((_S78)).xy, i32(((_S78)).z), ((_S78)).w));
        var hp_0 : vec4<f32> = clamp(load_delta_0(ix_0, iy_0, g_2) - vec4<f32>(0.25f) * (load_delta_0(xm_0, iy_0, g_2) + load_delta_0(xp_0, iy_0, g_2) + load_delta_0(ix_0, ym_0, g_2) + load_delta_0(ix_0, yp_0, g_2)), minV_0, maxV_0) * vec4<f32>(gate_0);
        var _S79 : vec3<u32> = vec3<u32>(dstXY_1, u32(g_2));
        if(outResOnly_0)
        {
            g2Gate_0 = hp_0;
        }
        else
        {
            g2Gate_0 = clamp(base_1 + hp_0, lo_1, hi_1);
        }
        textureStore((dstState_0), ((_S79)).xy, i32(((_S79)).z), (g2Gate_0));
        g_2 = g_2 + i32(1);
    }
    var _S80 : vec4<i32> = vec4<i32>(ix_0, iy_0, i32(2), i32(0));
    var base2_0 : vec4<f32> = (textureLoad((texG0_0), ((_S80)).xy, i32(((_S80)).z), ((_S80)).w));
    var hp2_0 : vec4<f32> = clamp(load_delta_0(ix_0, iy_0, i32(2)) - vec4<f32>(0.25f) * (load_delta_0(xm_0, iy_0, i32(2)) + load_delta_0(xp_0, iy_0, i32(2)) + load_delta_0(ix_0, ym_0, i32(2)) + load_delta_0(ix_0, yp_0, i32(2))), minV_0, maxV_0);
    var extVal_0 : vec4<f32> = u_ntc_0[u32(44)] + u_ntc_0[u32(45)] * base2_0;
    var slotsA_0 : vec4<f32> = u_ntc_0[u32(46)];
    var opaSlot_0 : i32 = i32(round(slotsA_0.z));
    var emSlot_0 : i32 = i32(round(slotsA_0.w));
    var emMode_0 : u32 = u32(max(round(u_ntc_0[u32(47)].y), 0.0f));
    var g2Gate_1 : vec4<f32> = vec4<f32>(gate_0, gate_0, gate_0, gate_0);
    if((opaSlot_0 >= i32(0)))
    {
        _S75 = (opaSlot_0 < i32(4));
    }
    else
    {
        _S75 = false;
    }
    if(_S75)
    {
        var _S81 : u32 = u32(opaSlot_0);
        if(((abs(ntc_pick4_0(extVal_0, _S81))) > 0.34999999403953552f))
        {
            g2Gate_0 = ntc_set4_0(g2Gate_1, _S81, 0.0f);
        }
        else
        {
            g2Gate_0 = g2Gate_1;
        }
    }
    else
    {
        g2Gate_0 = g2Gate_1;
    }
    if(emMode_0 == u32(1))
    {
        _S75 = (emSlot_0 >= i32(0));
    }
    else
    {
        _S75 = false;
    }
    if(_S75)
    {
        _S75 = (emSlot_0 < i32(4));
    }
    else
    {
        _S75 = false;
    }
    if(_S75)
    {
        var _S82 : u32 = u32(emSlot_0);
        if(((ntc_pick4_0(extVal_0, _S82)) <= 0.02500000037252903f))
        {
            g2Gate_0 = ntc_set4_0(g2Gate_0, _S82, 0.0f);
        }
    }
    else
    {
        if(emMode_0 == u32(2))
        {
            _S75 = (emSlot_0 >= i32(0));
        }
        else
        {
            _S75 = false;
        }
        if(_S75)
        {
            _S75 = (emSlot_0 <= i32(1));
        }
        else
        {
            _S75 = false;
        }
        if(_S75)
        {
            var _S83 : u32 = u32(emSlot_0);
            var _S84 : u32 = u32(emSlot_0 + i32(1));
            var _S85 : u32 = u32(emSlot_0 + i32(2));
            var rgbRaw_0 : vec3<f32> = ntc_ycocg_to_srgb_0(ntc_pick4_0(extVal_0, _S83), ntc_pick4_0(extVal_0, _S84), ntc_pick4_0(extVal_0, _S85));
            if(((max(rgbRaw_0.x, max(rgbRaw_0.y, rgbRaw_0.z))) <= 0.02500000037252903f))
            {
                g2Gate_0 = ntc_set4_0(ntc_set4_0(ntc_set4_0(g2Gate_0, _S83, 0.0f), _S84, 0.0f), _S85, 0.0f);
            }
        }
    }
    var res2_0 : vec4<f32> = hp2_0 * g2Gate_0;
    var _S86 : vec3<u32> = vec3<u32>(dstXY_1, u32(2));
    if(outResOnly_0)
    {
        g2Gate_0 = res2_0;
    }
    else
    {
        g2Gate_0 = clamp(base2_0 + res2_0, lo_1, hi_1);
    }
    textureStore((dstState_0), ((_S86)).xy, i32(((_S86)).z), (g2Gate_0));
    var _S87 : vec3<u32> = vec3<u32>(dstXY_1, u32(3));
    if(outResOnly_0)
    {
        g2Gate_0 = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    }
    else
    {
        g2Gate_0 = clamp(base3_0, lo_1, hi_1);
    }
    textureStore((dstState_0), ((_S87)).xy, i32(((_S87)).z), (g2Gate_0));
    return;
}

