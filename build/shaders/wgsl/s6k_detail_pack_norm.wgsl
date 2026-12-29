struct DetailPackCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) params_0 : vec4<f32>,
};

@binding(0) @group(0) var<uniform> u_dp_0 : DetailPackCfg_std140_0;
@binding(1) @group(0) var dpSrc1_0 : texture_2d<f32>;

@binding(2) @group(0) var<storage, read_write> dpOutBuf_0 : array<u32>;

fn dp_f32_to_f16_0( v_0 : f32) -> u32
{
    var bits_0 : u32 = (bitcast<u32>((v_0)));
    var sign_0 : u32 = (((bits_0 >> (u32(16)))) & (u32(32768)));
    var exp_0 : u32 = (((bits_0 >> (u32(23)))) & (u32(255)));
    var mant_0 : u32 = (bits_0 & (u32(8388607)));
    var rounded_0 : u32;
    if(exp_0 == u32(255))
    {
        var _S1 : u32 = (sign_0 | (u32(31744)));
        if(mant_0 != u32(0))
        {
            rounded_0 = u32(512);
        }
        else
        {
            rounded_0 = u32(0);
        }
        return (_S1 | (rounded_0));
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

fn dp_pack2f16_0( v_1 : vec2<f32>) -> u32
{
    return ((dp_f32_to_f16_0(v_1.x)) | ((((dp_f32_to_f16_0(v_1.y)) << (u32(16))))));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_detail_pack_normal_buf(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var srcW_0 : u32 = u_dp_0.dims_0.x;
    var strideU32_0 : u32 = u_dp_0.dims_0.z;
    var mode_0 : u32 = u_dp_0.dims_0.w;
    var _S2 : u32 = gid_0.y;
    if((_S2 >= (u_dp_0.dims_0.y)))
    {
        return;
    }
    if(mode_0 == u32(0))
    {
        var _S3 : u32 = gid_0.x;
        if((_S3 >= (((srcW_0 + u32(1)) >> (u32(1))))))
        {
            return;
        }
        var x0_0 : u32 = _S3 * u32(2);
        var _S4 : i32 = i32(_S2);
        var _S5 : vec3<i32> = vec3<i32>(i32(x0_0), _S4, i32(0));
        const _S6 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
        const _S7 : vec4<f32> = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
        var n0_0 : vec4<f32> = clamp((textureLoad((dpSrc1_0), ((_S5)).xy, ((_S5)).z)), _S6, _S7);
        var _S8 : vec3<i32> = vec3<i32>(i32(min(x0_0 + u32(1), srcW_0 - u32(1))), _S4, i32(0));
        var n1_0 : vec4<f32> = clamp((textureLoad((dpSrc1_0), ((_S8)).xy, ((_S8)).z)), _S6, _S7);
        dpOutBuf_0[_S2 * strideU32_0 + _S3] = (((((u32(clamp(round(n0_0.x * 255.0f), 0.0f, 255.0f)) | (((u32(clamp(round(n0_0.y * 255.0f), 0.0f, 255.0f)) << (u32(8))))))) | (((u32(clamp(round(n1_0.x * 255.0f), 0.0f, 255.0f)) << (u32(16))))))) | (((u32(clamp(round(n1_0.y * 255.0f), 0.0f, 255.0f)) << (u32(24))))));
        return;
    }
    var _S9 : u32 = gid_0.x;
    if((_S9 >= srcW_0))
    {
        return;
    }
    var _S10 : vec3<i32> = vec3<i32>(i32(_S9), i32(_S2), i32(0));
    var n_0 : vec4<f32> = clamp((textureLoad((dpSrc1_0), ((_S10)).xy, ((_S10)).z)), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f));
    if(mode_0 == u32(1))
    {
        dpOutBuf_0[_S2 * strideU32_0 + _S9] = (u32(clamp(round(n_0.x * 65535.0f), 0.0f, 65535.0f)) | (((u32(clamp(round(n_0.y * 65535.0f), 0.0f, 65535.0f)) << (u32(16))))));
    }
    else
    {
        var base_0 : u32 = _S2 * strideU32_0 + _S9 * u32(2);
        dpOutBuf_0[base_0] = dp_pack2f16_0(n_0.xy);
        dpOutBuf_0[base_0 + u32(1)] = dp_pack2f16_0(vec2<f32>(0.0f, 1.0f));
    }
    return;
}

