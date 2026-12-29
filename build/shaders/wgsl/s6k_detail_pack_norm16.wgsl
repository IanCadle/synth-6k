struct DetailPackCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) params_0 : vec4<f32>,
};

@binding(0) @group(0) var<uniform> u_dp_0 : DetailPackCfg_std140_0;
@binding(2) @group(0) var dpState_0 : texture_2d_array<f32>;

@binding(1) @group(0) var<storage, read> dpWeights_0 : array<vec4<f32>>;

@binding(3) @group(0) var<storage, read_write> dpOutStateBuf_0 : array<u32>;

fn clamp_normal_disk_0( nxy_in_0 : vec2<f32>,  lim_0 : f32) -> vec2<f32>
{
    var l_0 : f32 = length(nxy_in_0);
    var _S1 : vec2<f32>;
    if((l_0 > lim_0))
    {
        _S1 = nxy_in_0 * vec2<f32>((lim_0 / max(l_0, 1.00000001168609742e-07f)));
    }
    else
    {
        _S1 = nxy_in_0;
    }
    return _S1;
}

fn dp16_f32_to_f16_0( v_0 : f32) -> u32
{
    var bits_0 : u32 = (bitcast<u32>((v_0)));
    var sign_0 : u32 = (((bits_0 >> (u32(16)))) & (u32(32768)));
    var exp_0 : u32 = (((bits_0 >> (u32(23)))) & (u32(255)));
    var mant_0 : u32 = (bits_0 & (u32(8388607)));
    var rounded_0 : u32;
    if(exp_0 == u32(255))
    {
        var _S2 : u32 = (sign_0 | (u32(31744)));
        if(mant_0 != u32(0))
        {
            rounded_0 = u32(512);
        }
        else
        {
            rounded_0 = u32(0);
        }
        return (_S2 | (rounded_0));
    }
    var e_0 : i32 = i32(exp_0) - i32(112);
    if((e_0 >= i32(31)))
    {
        return (sign_0 | (u32(31744)));
    }
    if((e_0 <= i32(0)))
    {
        if((e_0 < i32(-10)))
        {
            return sign_0;
        }
        var m_0 : u32 = (((mant_0 | (u32(8388608)))) >> (u32(i32(1) - e_0)));
        return (sign_0 | ((((m_0 + u32(4095) + ((((m_0 >> (u32(13)))) & (u32(1))))) >> (u32(13))))));
    }
    var rounded_1 : u32 = mant_0 + u32(4095) + ((((mant_0 >> (u32(13)))) & (u32(1))));
    var e_1 : i32;
    if(((rounded_1 & (u32(8388608)))) != u32(0))
    {
        var e_2 : i32 = e_0 + i32(1);
        if((e_2 >= i32(31)))
        {
            return (sign_0 | (u32(31744)));
        }
        rounded_0 = u32(0);
        e_1 = e_2;
    }
    else
    {
        rounded_0 = rounded_1;
        e_1 = e_0;
    }
    return (((sign_0 | (((u32(e_1) << (u32(10))))))) | (((rounded_0 >> (u32(13))))));
}

fn dp16_pack2f16_0( v_1 : vec2<f32>) -> u32
{
    return ((dp16_f32_to_f16_0(v_1.x)) | ((((dp16_f32_to_f16_0(v_1.y)) << (u32(16))))));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_detail_pack_normal16_state(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var srcH_0 : u32 = u_dp_0.dims_0.y;
    var strideU32_0 : u32 = u_dp_0.dims_0.z;
    var mode_0 : u32 = u_dp_0.dims_0.w;
    var _S3 : u32 = gid_0.x;
    var _S4 : bool;
    if((_S3 >= (u_dp_0.dims_0.x)))
    {
        _S4 = true;
    }
    else
    {
        _S4 = ((gid_0.y) >= srcH_0);
    }
    if(_S4)
    {
        return;
    }
    var _S5 : u32 = gid_0.y;
    var _S6 : vec4<i32> = vec4<i32>(i32(_S3) + i32(round(u_dp_0.params_0.y)), i32(_S5) + i32(round(u_dp_0.params_0.z)), i32(1), i32(0));
    var nxy_0 : vec2<f32> = clamp_normal_disk_0((dpWeights_0[u32(1)] + dpWeights_0[u32(3)] * (textureLoad((dpState_0), ((_S6)).xy, i32(((_S6)).z), ((_S6)).w))).xy, 0.95999997854232788f);
    var nr_0 : f32;
    if(((u_dp_0.params_0.x) > 0.0f))
    {
        nr_0 = clamp(u_dp_0.params_0.x, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_0 = 1.0f;
    }
    var nEnc_0 : vec2<f32>;
    if((nr_0 < 0.99989998340606689f))
    {
        nEnc_0 = clamp(nxy_0 / vec2<f32>(nr_0), vec2<f32>(-1.0f, -1.0f), vec2<f32>(1.0f, 1.0f));
    }
    else
    {
        nEnc_0 = nxy_0;
    }
    var n01_0 : vec2<f32> = clamp(vec2<f32>(0.5f, 0.5f) + vec2<f32>(0.5f) * nEnc_0, vec2<f32>(0.0f, 0.0f), vec2<f32>(1.0f, 1.0f));
    if(mode_0 == u32(1))
    {
        dpOutStateBuf_0[_S5 * strideU32_0 + _S3] = (u32(clamp(round(n01_0.x * 65535.0f), 0.0f, 65535.0f)) | (((u32(clamp(round(n01_0.y * 65535.0f), 0.0f, 65535.0f)) << (u32(16))))));
    }
    else
    {
        var base_0 : u32 = _S5 * strideU32_0 + _S3 * u32(2);
        dpOutStateBuf_0[base_0] = dp16_pack2f16_0(n01_0);
        dpOutStateBuf_0[base_0 + u32(1)] = dp16_pack2f16_0(vec2<f32>(0.0f, 1.0f));
    }
    return;
}

