struct BcnExtCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) meta_0 : vec4<f32>,
};

@binding(0) @group(0) var<uniform> u_bcn_0 : BcnExtCfg_std140_0;
@binding(1) @group(0) var src0_0 : texture_2d<f32>;

@binding(2) @group(0) var src1_0 : texture_2d<f32>;

@binding(7) @group(0) var srcExt_0 : texture_2d<f32>;

@binding(3) @group(0) var dst0_0 : texture_storage_2d<rgba8unorm, write>;

@binding(4) @group(0) var dst1_0 : texture_storage_2d<rgba8unorm, write>;

@binding(8) @group(0) var dstExt_0 : texture_storage_2d<rgba8unorm, write>;

@binding(9) @group(0) var<storage, read_write> alphaHist_0 : array<atomic<u32>>;

@binding(10) @group(0) var<storage, read_write> alphaScale_0 : array<vec4<f32>>;

@binding(5) @group(0) var<storage, read_write> bcOut0_0 : array<vec4<u32>>;

@binding(6) @group(0) var<storage, read_write> bcOut1_0 : array<vec4<u32>>;

fn pick_ch4_0( v_0 : vec4<f32>,  ch_0 : u32) -> f32
{
    if(ch_0 == u32(1))
    {
        return v_0.y;
    }
    if(ch_0 == u32(2))
    {
        return v_0.z;
    }
    if(ch_0 == u32(3))
    {
        return v_0.w;
    }
    return v_0.x;
}

fn s2l_0( s_in_0 : vec3<f32>) -> vec3<f32>
{
    var s_0 : vec3<f32> = clamp(s_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_0 : vec3<f32> = pow(max((s_0 + vec3<f32>(0.054999999701976776f)) / vec3<f32>(1.0549999475479126f), vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    var lo_0 : vec3<f32> = s_0 / vec3<f32>(12.920000076293945f);
    var _S1 : f32;
    if(((s_0.x) <= 0.040449999272823334f))
    {
        _S1 = lo_0.x;
    }
    else
    {
        _S1 = hi_0.x;
    }
    var _S2 : f32;
    if(((s_0.y) <= 0.040449999272823334f))
    {
        _S2 = lo_0.y;
    }
    else
    {
        _S2 = hi_0.y;
    }
    var _S3 : f32;
    if(((s_0.z) <= 0.040449999272823334f))
    {
        _S3 = lo_0.z;
    }
    else
    {
        _S3 = hi_0.z;
    }
    return vec3<f32>(_S1, _S2, _S3);
}

fn unpack_n_range_0( xy01_0 : vec2<f32>,  nr_0 : f32) -> vec3<f32>
{
    var xy_0 : vec2<f32> = (xy01_0 * vec2<f32>(2.0f) - vec2<f32>(1.0f)) * vec2<f32>(nr_0);
    return normalize(vec3<f32>(xy_0.x, xy_0.y, sqrt(max(1.0f - dot(xy_0, xy_0), 0.0099999997764825821f))));
}

fn unpack_n_0( xy01_1 : vec2<f32>) -> vec3<f32>
{
    var xy_1 : vec2<f32> = xy01_1 * vec2<f32>(2.0f) - vec2<f32>(1.0f);
    return normalize(vec3<f32>(xy_1.x, xy_1.y, sqrt(max(1.0f - dot(xy_1, xy_1), 0.0099999997764825821f))));
}

fn l2s_0( c_in_0 : vec3<f32>) -> vec3<f32>
{
    var c_0 : vec3<f32> = clamp(c_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_1 : vec3<f32> = vec3<f32>(1.0549999475479126f) * pow(max(c_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - vec3<f32>(0.054999999701976776f);
    var lo_1 : vec3<f32> = c_0 * vec3<f32>(12.920000076293945f);
    var _S4 : f32;
    if(((c_0.x) <= 0.0031308000907301903f))
    {
        _S4 = lo_1.x;
    }
    else
    {
        _S4 = hi_1.x;
    }
    var _S5 : f32;
    if(((c_0.y) <= 0.0031308000907301903f))
    {
        _S5 = lo_1.y;
    }
    else
    {
        _S5 = hi_1.y;
    }
    var _S6 : f32;
    if(((c_0.z) <= 0.0031308000907301903f))
    {
        _S6 = lo_1.z;
    }
    else
    {
        _S6 = hi_1.z;
    }
    return vec3<f32>(_S4, _S5, _S6);
}

fn disk_clamp_0( xy_2 : vec2<f32>) -> vec2<f32>
{
    var l_0 : f32 = length(xy_2);
    var _S7 : vec2<f32>;
    if((l_0 > 0.95999997854232788f))
    {
        _S7 = xy_2 * vec2<f32>((0.95999997854232788f / max(l_0, 1.00000001168609742e-07f)));
    }
    else
    {
        _S7 = xy_2;
    }
    return _S7;
}

fn set_ch4_0( v_1 : vec4<f32>,  ch_1 : u32,  val_0 : f32) -> vec4<f32>
{
    if(ch_1 == u32(0))
    {
        return vec4<f32>(val_0, v_1.y, v_1.z, v_1.w);
    }
    if(ch_1 == u32(1))
    {
        return vec4<f32>(v_1.x, val_0, v_1.z, v_1.w);
    }
    if(ch_1 == u32(2))
    {
        return vec4<f32>(v_1.x, v_1.y, val_0, v_1.w);
    }
    return vec4<f32>(v_1.x, v_1.y, v_1.z, val_0);
}

@compute
@workgroup_size(8, 8, 1)
fn cs_mip_joint_ext(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var dstW_0 : u32 = u_bcn_0.dims_0.x;
    var dstH_0 : u32 = u_bcn_0.dims_0.y;
    var _S8 : u32 = gid_0.x;
    var useAlphaW_0 : bool;
    if((_S8 >= dstW_0))
    {
        useAlphaW_0 = true;
    }
    else
    {
        useAlphaW_0 = ((gid_0.y) >= dstH_0);
    }
    if(useAlphaW_0)
    {
        return;
    }
    var srcW_0 : u32 = u_bcn_0.dims_0.z;
    var srcH_0 : u32 = u_bcn_0.dims_0.w;
    var alphaSlot_0 : i32 = i32(round(u_bcn_0.meta_0.x));
    var nr_1 : f32;
    if(((u_bcn_0.meta_0.z) > 0.0f))
    {
        nr_1 = clamp(u_bcn_0.meta_0.z, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_1 = 1.0f;
    }
    var linearAlb_0 : bool = ((u_bcn_0.meta_0.w) >= 0.5f);
    var _S9 : u32 = gid_0.y;
    var tie_0 : f32;
    if(((((_S8 ^ (_S9))) & (u32(1)))) == u32(0))
    {
        tie_0 = 0.00049019610742107034f;
    }
    else
    {
        tie_0 = -0.00049019610742107034f;
    }
    const _S10 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S11 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    if(srcW_0 == (dstW_0 * u32(2)))
    {
        useAlphaW_0 = srcH_0 == (dstH_0 * u32(2));
    }
    else
    {
        useAlphaW_0 = false;
    }
    var alphaBox_0 : f32;
    var w10_0 : f32;
    var w01_0 : f32;
    var w11_0 : f32;
    var alphaBox_1 : f32;
    var r_avg_0 : f32;
    var ao_avg_0 : f32;
    var h_avg_0 : f32;
    var alb_out_0 : vec3<f32>;
    var alb_acc_0 : vec3<f32>;
    var avg_N_0 : vec3<f32>;
    var ext_avg_0 : vec4<f32>;
    if(useAlphaW_0)
    {
        var m_0 : vec2<i32> = vec2<i32>(i32(srcW_0) - i32(1), i32(srcH_0) - i32(1));
        var _S12 : vec2<i32> = vec2<i32>(gid_0.xy * vec2<u32>(u32(2)));
        var _S13 : vec3<i32> = vec3<i32>(min(_S12, m_0), i32(0));
        var a00_0 : vec4<f32> = (textureLoad((src0_0), ((_S13)).xy, ((_S13)).z));
        var _S14 : vec3<i32> = vec3<i32>(min(_S12 + vec2<i32>(i32(1), i32(0)), m_0), i32(0));
        var a10_0 : vec4<f32> = (textureLoad((src0_0), ((_S14)).xy, ((_S14)).z));
        var _S15 : vec3<i32> = vec3<i32>(min(_S12 + vec2<i32>(i32(0), i32(1)), m_0), i32(0));
        var a01_0 : vec4<f32> = (textureLoad((src0_0), ((_S15)).xy, ((_S15)).z));
        var _S16 : vec3<i32> = vec3<i32>(min(_S12 + vec2<i32>(i32(1), i32(1)), m_0), i32(0));
        var a11_0 : vec4<f32> = (textureLoad((src0_0), ((_S16)).xy, ((_S16)).z));
        var n00_0 : vec4<f32> = (textureLoad((src1_0), ((_S13)).xy, ((_S13)).z));
        var n10_0 : vec4<f32> = (textureLoad((src1_0), ((_S14)).xy, ((_S14)).z));
        var n01_0 : vec4<f32> = (textureLoad((src1_0), ((_S15)).xy, ((_S15)).z));
        var n11_0 : vec4<f32> = (textureLoad((src1_0), ((_S16)).xy, ((_S16)).z));
        var e00_0 : vec4<f32> = (textureLoad((srcExt_0), ((_S13)).xy, ((_S13)).z));
        var e10_0 : vec4<f32> = (textureLoad((srcExt_0), ((_S14)).xy, ((_S14)).z));
        var e01_0 : vec4<f32> = (textureLoad((srcExt_0), ((_S15)).xy, ((_S15)).z));
        var e11_0 : vec4<f32> = (textureLoad((srcExt_0), ((_S16)).xy, ((_S16)).z));
        if((alphaSlot_0 >= i32(0)))
        {
            useAlphaW_0 = (alphaSlot_0 < i32(4));
        }
        else
        {
            useAlphaW_0 = false;
        }
        if(useAlphaW_0)
        {
            var as_0 : u32 = u32(alphaSlot_0);
            var c00_0 : f32 = pick_ch4_0(e00_0, as_0);
            var c10_0 : f32 = pick_ch4_0(e10_0, as_0);
            var c01_0 : f32 = pick_ch4_0(e01_0, as_0);
            var c11_0 : f32 = pick_ch4_0(e11_0, as_0);
            var wSum_0 : f32 = c00_0 + c10_0 + c01_0 + c11_0;
            var _S17 : f32 = 0.25f * wSum_0;
            if((wSum_0 > 9.9999997473787516e-05f))
            {
                var invW_0 : f32 = 1.0f / wSum_0;
                var _S18 : f32 = c10_0 * invW_0;
                var _S19 : f32 = c01_0 * invW_0;
                var _S20 : f32 = c11_0 * invW_0;
                alphaBox_0 = c00_0 * invW_0;
                w10_0 = _S18;
                w01_0 = _S19;
                w11_0 = _S20;
            }
            else
            {
                alphaBox_0 = 0.25f;
                w10_0 = 0.25f;
                w01_0 = 0.25f;
                w11_0 = 0.25f;
            }
            alphaBox_1 = _S17;
        }
        else
        {
            alphaBox_0 = 0.25f;
            w10_0 = 0.25f;
            w01_0 = 0.25f;
            w11_0 = 0.25f;
            alphaBox_1 = 1.0f;
        }
        if(linearAlb_0)
        {
            alb_acc_0 = vec3<f32>(alphaBox_0) * a00_0.xyz + vec3<f32>(w10_0) * a10_0.xyz + vec3<f32>(w01_0) * a01_0.xyz + vec3<f32>(w11_0) * a11_0.xyz;
        }
        else
        {
            alb_acc_0 = vec3<f32>(alphaBox_0) * s2l_0(a00_0.xyz) + vec3<f32>(w10_0) * s2l_0(a10_0.xyz) + vec3<f32>(w01_0) * s2l_0(a01_0.xyz) + vec3<f32>(w11_0) * s2l_0(a11_0.xyz);
        }
        if((nr_1 < 0.99989998340606689f))
        {
            avg_N_0 = vec3<f32>(alphaBox_0) * unpack_n_range_0(n00_0.xy, nr_1) + vec3<f32>(w10_0) * unpack_n_range_0(n10_0.xy, nr_1) + vec3<f32>(w01_0) * unpack_n_range_0(n01_0.xy, nr_1) + vec3<f32>(w11_0) * unpack_n_range_0(n11_0.xy, nr_1);
        }
        else
        {
            avg_N_0 = vec3<f32>(alphaBox_0) * unpack_n_0(n00_0.xy) + vec3<f32>(w10_0) * unpack_n_0(n10_0.xy) + vec3<f32>(w01_0) * unpack_n_0(n01_0.xy) + vec3<f32>(w11_0) * unpack_n_0(n11_0.xy);
        }
        var _S21 : f32 = alphaBox_0 * a00_0.w + w10_0 * a10_0.w + w01_0 * a01_0.w + w11_0 * a11_0.w;
        var _S22 : f32 = alphaBox_0 * n00_0.z + w10_0 * n10_0.z + w01_0 * n01_0.z + w11_0 * n11_0.z;
        var _S23 : f32 = alphaBox_0 * n00_0.w + w10_0 * n10_0.w + w01_0 * n01_0.w + w11_0 * n11_0.w;
        var _S24 : vec4<f32> = vec4<f32>(alphaBox_0) * e00_0 + vec4<f32>(w10_0) * e10_0 + vec4<f32>(w01_0) * e01_0 + vec4<f32>(w11_0) * e11_0;
        alphaBox_0 = alphaBox_1;
        r_avg_0 = _S21;
        ext_avg_0 = _S24;
        ao_avg_0 = _S22;
        h_avg_0 = _S23;
    }
    else
    {
        var _S25 : f32 = f32(srcW_0);
        var _S26 : f32 = f32(dstW_0);
        var aX_0 : f32 = f32(_S8) * _S25 / _S26;
        var bX_0 : f32 = f32(_S8 + u32(1)) * _S25 / _S26;
        var _S27 : f32 = f32(srcH_0);
        var _S28 : f32 = f32(dstH_0);
        var aY_0 : f32 = f32(_S9) * _S27 / _S28;
        var bY_0 : f32 = f32(_S9 + u32(1)) * _S27 / _S28;
        var x0_0 : i32 = i32(floor(aX_0));
        var _S29 : i32 = min(min(i32(ceil(bX_0)) - i32(1), i32(srcW_0) - i32(1)), x0_0 + i32(3));
        var y0_0 : i32 = i32(floor(aY_0));
        var _S30 : i32 = min(min(i32(ceil(bY_0)) - i32(1), i32(srcH_0) - i32(1)), y0_0 + i32(3));
        if((alphaSlot_0 >= i32(0)))
        {
            useAlphaW_0 = (alphaSlot_0 < i32(4));
        }
        else
        {
            useAlphaW_0 = false;
        }
        var _S31 : u32;
        if(useAlphaW_0)
        {
            _S31 = u32(alphaSlot_0);
        }
        else
        {
            _S31 = u32(0);
        }
        var iy_0 : i32;
        var ix_0 : i32;
        if(useAlphaW_0)
        {
            iy_0 = y0_0;
            alphaBox_0 = 0.0f;
            w10_0 = 0.0f;
            loop
            {
                if((iy_0 <= _S30))
                {
                }
                else
                {
                    break;
                }
                var _S32 : i32 = iy_0 + i32(1);
                var _S33 : f32 = max(min(f32(_S32), bY_0) - max(f32(iy_0), aY_0), 0.0f);
                if((_S33 <= 9.99999997475242708e-07f))
                {
                    w01_0 = alphaBox_0;
                    w11_0 = w10_0;
                    iy_0 = _S32;
                    alphaBox_0 = w01_0;
                    w10_0 = w11_0;
                    continue;
                }
                ix_0 = x0_0;
                w01_0 = alphaBox_0;
                w11_0 = w10_0;
                loop
                {
                    if((ix_0 <= _S29))
                    {
                    }
                    else
                    {
                        break;
                    }
                    var _S34 : i32 = ix_0 + i32(1);
                    var _S35 : f32 = max(min(f32(_S34), bX_0) - max(f32(ix_0), aX_0), 0.0f);
                    if((_S35 <= 9.99999997475242708e-07f))
                    {
                        ix_0 = _S34;
                        continue;
                    }
                    var wb_0 : f32 = _S35 * _S33;
                    var _S36 : vec3<i32> = vec3<i32>(ix_0, iy_0, i32(0));
                    var wAlphaSum_0 : f32 = w11_0 + wb_0 * pick_ch4_0((textureLoad((srcExt_0), ((_S36)).xy, ((_S36)).z)), _S31);
                    w01_0 = w01_0 + wb_0;
                    w11_0 = wAlphaSum_0;
                    ix_0 = _S34;
                }
                iy_0 = _S32;
                alphaBox_0 = w01_0;
                w10_0 = w11_0;
            }
            alphaBox_0 = w10_0 / max(alphaBox_0, 9.99999997475242708e-07f);
            w11_0 = w10_0;
        }
        else
        {
            alphaBox_0 = 1.0f;
            w11_0 = 0.0f;
        }
        if(useAlphaW_0)
        {
            useAlphaW_0 = (w11_0 > 9.9999997473787516e-05f);
        }
        else
        {
            useAlphaW_0 = false;
        }
        iy_0 = y0_0;
        alb_out_0 = _S10;
        var avg_N_1 : vec3<f32> = _S10;
        w10_0 = 0.0f;
        w01_0 = 0.0f;
        alphaBox_1 = 0.0f;
        var ext_avg_1 : vec4<f32> = _S11;
        var wSum_1 : f32 = 0.0f;
        loop
        {
            if((iy_0 <= _S30))
            {
            }
            else
            {
                break;
            }
            var _S37 : i32 = iy_0 + i32(1);
            var _S38 : f32 = max(min(f32(_S37), bY_0) - max(f32(iy_0), aY_0), 0.0f);
            var wSum_2 : f32;
            if((_S38 <= 9.99999997475242708e-07f))
            {
                alb_acc_0 = alb_out_0;
                avg_N_0 = avg_N_1;
                r_avg_0 = w10_0;
                ao_avg_0 = w01_0;
                h_avg_0 = alphaBox_1;
                ext_avg_0 = ext_avg_1;
                wSum_2 = wSum_1;
                iy_0 = _S37;
                alb_out_0 = alb_acc_0;
                avg_N_1 = avg_N_0;
                w10_0 = r_avg_0;
                w01_0 = ao_avg_0;
                alphaBox_1 = h_avg_0;
                ext_avg_1 = ext_avg_0;
                wSum_1 = wSum_2;
                continue;
            }
            ix_0 = x0_0;
            alb_acc_0 = alb_out_0;
            avg_N_0 = avg_N_1;
            r_avg_0 = w10_0;
            ao_avg_0 = w01_0;
            h_avg_0 = alphaBox_1;
            ext_avg_0 = ext_avg_1;
            wSum_2 = wSum_1;
            loop
            {
                if((ix_0 <= _S29))
                {
                }
                else
                {
                    break;
                }
                var _S39 : i32 = ix_0 + i32(1);
                var _S40 : f32 = max(min(f32(_S39), bX_0) - max(f32(ix_0), aX_0), 0.0f);
                if((_S40 <= 9.99999997475242708e-07f))
                {
                    ix_0 = _S39;
                    continue;
                }
                var wb_1 : f32 = _S40 * _S38;
                var _S41 : vec3<i32> = vec3<i32>(ix_0, iy_0, i32(0));
                var aT_0 : vec4<f32> = (textureLoad((src0_0), ((_S41)).xy, ((_S41)).z));
                var nT_0 : vec4<f32> = (textureLoad((src1_0), ((_S41)).xy, ((_S41)).z));
                var eT_0 : vec4<f32> = (textureLoad((srcExt_0), ((_S41)).xy, ((_S41)).z));
                var w_0 : f32;
                if(useAlphaW_0)
                {
                    w_0 = wb_1 * pick_ch4_0(eT_0, _S31);
                }
                else
                {
                    w_0 = wb_1;
                }
                var _S42 : vec3<f32>;
                if(linearAlb_0)
                {
                    _S42 = aT_0.xyz;
                }
                else
                {
                    _S42 = s2l_0(aT_0.xyz);
                }
                var alb_acc_1 : vec3<f32> = alb_acc_0 + vec3<f32>(w_0) * _S42;
                var _S43 : vec3<f32>;
                if((nr_1 < 0.99989998340606689f))
                {
                    _S43 = unpack_n_range_0(nT_0.xy, nr_1);
                }
                else
                {
                    _S43 = unpack_n_0(nT_0.xy);
                }
                var avg_N_2 : vec3<f32> = avg_N_0 + vec3<f32>(w_0) * _S43;
                var r_avg_1 : f32 = r_avg_0 + w_0 * aT_0.w;
                var ao_avg_1 : f32 = ao_avg_0 + w_0 * nT_0.z;
                var h_avg_1 : f32 = h_avg_0 + w_0 * nT_0.w;
                var ext_avg_2 : vec4<f32> = ext_avg_0 + vec4<f32>(w_0) * eT_0;
                var wSum_3 : f32 = wSum_2 + w_0;
                alb_acc_0 = alb_acc_1;
                avg_N_0 = avg_N_2;
                r_avg_0 = r_avg_1;
                ao_avg_0 = ao_avg_1;
                h_avg_0 = h_avg_1;
                ext_avg_0 = ext_avg_2;
                wSum_2 = wSum_3;
                ix_0 = _S39;
            }
            iy_0 = _S37;
            alb_out_0 = alb_acc_0;
            avg_N_1 = avg_N_0;
            w10_0 = r_avg_0;
            w01_0 = ao_avg_0;
            alphaBox_1 = h_avg_0;
            ext_avg_1 = ext_avg_0;
            wSum_1 = wSum_2;
        }
        var invW_1 : f32 = 1.0f / max(wSum_1, 9.99999997475242708e-07f);
        var _S44 : vec3<f32> = vec3<f32>(invW_1);
        var avg_N_3 : vec3<f32> = avg_N_1 * _S44;
        var r_avg_2 : f32 = w10_0 * invW_1;
        var ao_avg_2 : f32 = w01_0 * invW_1;
        var h_avg_2 : f32 = alphaBox_1 * invW_1;
        var ext_avg_3 : vec4<f32> = ext_avg_1 * vec4<f32>(invW_1);
        alb_acc_0 = alb_out_0 * _S44;
        avg_N_0 = avg_N_3;
        r_avg_0 = r_avg_2;
        ext_avg_0 = ext_avg_3;
        ao_avg_0 = ao_avg_2;
        h_avg_0 = h_avg_2;
    }
    if(linearAlb_0)
    {
        alb_out_0 = clamp(alb_acc_0 + vec3<f32>(tie_0, tie_0, tie_0), _S10, vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    else
    {
        alb_out_0 = l2s_0(alb_acc_0);
    }
    var len_N_0 : f32 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);
    var nxy_c_0 : vec2<f32> = disk_clamp_0((avg_N_0 / vec3<f32>(len_N_0)).xy);
    var nxy_out_0 : vec2<f32>;
    if((nr_1 < 0.99989998340606689f))
    {
        nxy_out_0 = clamp(nxy_c_0 / vec2<f32>(nr_1), vec2<f32>(-1.0f, -1.0f), vec2<f32>(1.0f, 1.0f));
    }
    else
    {
        nxy_out_0 = nxy_c_0;
    }
    var r_mip_0 : f32 = clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 4.10062511946307495e-06f, 0.92236828804016113f), 0.25f), 0.045000001788139343f, 0.98000001907348633f);
    if((alphaSlot_0 >= i32(0)))
    {
        useAlphaW_0 = (alphaSlot_0 < i32(4));
    }
    else
    {
        useAlphaW_0 = false;
    }
    if(useAlphaW_0)
    {
        ext_avg_0 = set_ch4_0(ext_avg_0, u32(alphaSlot_0), clamp(alphaBox_0, 0.0f, 1.0f));
    }
    var _S45 : vec2<u32> = gid_0.xy;
    textureStore((dst0_0), (_S45), (vec4<f32>(alb_out_0, r_mip_0)));
    textureStore((dst1_0), (_S45), (vec4<f32>(0.5f + 0.5f * nxy_out_0.x, 0.5f + 0.5f * nxy_out_0.y, ao_avg_0, h_avg_0)));
    textureStore((dstExt_0), (_S45), (clamp(ext_avg_0, _S11, vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f))));
    return;
}

fn bayer8_0( x_0 : u32,  y_0 : u32) -> u32
{
    var y0_1 : u32 = (y_0 & (u32(1)));
    var y1_0 : u32 = (((y_0 >> (u32(1)))) & (u32(1)));
    var y2_0 : u32 = (((y_0 >> (u32(2)))) & (u32(1)));
    var y3_0 : u32 = (((y_0 >> (u32(3)))) & (u32(1)));
    return (((((((u32(0) | (((((((((((x_0 & (u32(1)))) ^ (y0_1))) << (u32(1)))) | (y0_1))) << (u32(6))))))) | (((((((((((((x_0 >> (u32(1)))) & (u32(1)))) ^ (y1_0))) << (u32(1)))) | (y1_0))) << (u32(4))))))) | (((((((((((((x_0 >> (u32(2)))) & (u32(1)))) ^ (y2_0))) << (u32(1)))) | (y2_0))) << (u32(2))))))) | (((((((((((x_0 >> (u32(3)))) & (u32(1)))) ^ (y3_0))) << (u32(1)))) | (y3_0)))));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_alpha_hist(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var h_0 : u32 = u_bcn_0.dims_0.y;
    var _S46 : u32 = gid_1.x;
    var _S47 : bool;
    if((_S46 >= (u_bcn_0.dims_0.x)))
    {
        _S47 = true;
    }
    else
    {
        _S47 = ((gid_1.y) >= h_0);
    }
    if(_S47)
    {
        return;
    }
    var alphaSlot_1 : u32 = ((u_bcn_0.dims_0.z) & (u32(3)));
    var isRefMip0_0 : bool = (((u_bcn_0.dims_0.w) & (u32(1)))) != u32(0);
    var cutoff_0 : f32;
    if(((u_bcn_0.meta_0.x) > 0.0f))
    {
        cutoff_0 = u_bcn_0.meta_0.x;
    }
    else
    {
        cutoff_0 = 0.5f;
    }
    var _S48 : u32 = gid_1.y;
    var _S49 : vec3<i32> = vec3<i32>(i32(_S46), i32(_S48), i32(0));
    var a_0 : f32 = clamp(pick_ch4_0((textureLoad((srcExt_0), ((_S49)).xy, ((_S49)).z)), alphaSlot_1), 0.0f, 1.0f);
    if(isRefMip0_0)
    {
        var _S50 : u32 = atomicAdd(&(alphaHist_0[u32(257)]), u32(1));
        if((a_0 >= cutoff_0))
        {
            var _S51 : u32 = atomicAdd(&(alphaHist_0[u32(256)]), u32(1));
        }
    }
    else
    {
        var _S52 : u32 = min(u32(floor(a_0 * 255.0f + 0.5f)), u32(255));
        var s_1 : u32 = bayer8_0((_S46 & (u32(15))), (_S48 & (u32(15))));
        var _S53 : u32 = atomicAdd(&(alphaHist_0[_S52]), u32(1));
        var _S54 : u32 = atomicAdd(&(alphaHist_0[u32(264) + _S52 * u32(256) + s_1]), u32(1));
    }
    return;
}

@compute
@workgroup_size(1, 1, 1)
fn cs_alpha_solve(@builtin(global_invocation_id) gid_2 : vec3<u32>)
{
    if((gid_2.x) != u32(0))
    {
        return;
    }
    var pass0_0 : u32 = atomicLoad(&(alphaHist_0[u32(256)]));
    var tot0_0 : u32 = atomicLoad(&(alphaHist_0[u32(257)]));
    var c0_0 : f32;
    if((tot0_0 > u32(0)))
    {
        c0_0 = f32(pass0_0) / f32(tot0_0);
    }
    else
    {
        c0_0 = clamp(u_bcn_0.meta_0.w, 0.0f, 1.0f);
    }
    var cutoff_1 : f32;
    if(((u_bcn_0.meta_0.x) > 0.0f))
    {
        cutoff_1 = u_bcn_0.meta_0.x;
    }
    else
    {
        cutoff_1 = 0.5f;
    }
    var s_m_0 : f32;
    if(((u_bcn_0.meta_0.y) > 0.0f))
    {
        s_m_0 = u_bcn_0.meta_0.y;
    }
    else
    {
        s_m_0 = 0.5f;
    }
    var maxSc_0 : f32;
    if(((u_bcn_0.meta_0.z) > 0.0f))
    {
        maxSc_0 = u_bcn_0.meta_0.z;
    }
    else
    {
        maxSc_0 = 4.0f;
    }
    var totalN_0 : u32 = u_bcn_0.dims_0.x;
    var found_0 : bool;
    if((totalN_0 >= u32(16)))
    {
        found_0 = (c0_0 > 9.9999997473787516e-05f);
    }
    else
    {
        found_0 = false;
    }
    if(found_0)
    {
        found_0 = (c0_0 < 0.99989998340606689f);
    }
    else
    {
        found_0 = false;
    }
    var a_q_0 : f32;
    var tieActive_0 : f32;
    var bCutOut_0 : u32;
    var sCutOut_0 : u32;
    var remOut_0 : u32;
    if(found_0)
    {
        var _S55 : f32 = f32(totalN_0);
        var target_0 : f32 = c0_0 * _S55;
        var _S56 : u32 = u32(clamp(floor(target_0 + 0.5f), 0.0f, _S55));
        var countAbove_0 : u32 = u32(0);
        var b_0 : i32 = i32(255);
        loop
        {
            if((b_0 >= i32(1)))
            {
            }
            else
            {
                found_0 = false;
                s_m_0 = 1.0f;
                a_q_0 = cutoff_1;
                tieActive_0 = 0.0f;
                bCutOut_0 = u32(0);
                sCutOut_0 = u32(0);
                remOut_0 = u32(0);
                break;
            }
            var _S57 : u32 = u32(b_0);
            var cnt_0 : u32 = atomicLoad(&(alphaHist_0[_S57]));
            var cumU_0 : u32 = countAbove_0 + cnt_0;
            var _S58 : f32 = f32(cumU_0);
            if((_S58 >= target_0))
            {
                var prevCum_0 : f32 = f32(countAbove_0);
                if((cnt_0 > u32(0)))
                {
                    a_q_0 = clamp((target_0 - prevCum_0) / f32(cnt_0), 0.0f, 1.0f);
                }
                else
                {
                    a_q_0 = 0.5f;
                }
                var _S59 : f32 = f32(b_0);
                var _S60 : f32 = _S59 + 0.5f;
                var a_q_1 : f32 = clamp((_S60 - a_q_0) / 255.0f, 0.0039215688593685627f, 1.0f);
                var _S61 : f32 = clamp(cutoff_1 / a_q_1, s_m_0, maxSc_0);
                var _S62 : f32 = min(abs(prevCum_0 - target_0), abs(_S58 - target_0));
                var k_0 : u32 = u32(1);
                var dangerCnt_0 : u32 = u32(0);
                loop
                {
                    if((k_0 <= u32(255)))
                    {
                    }
                    else
                    {
                        break;
                    }
                    if(((abs(clamp(f32(k_0) * 0.0039215688593685627f * _S61, 0.0f, 1.0f) - cutoff_1)) < 0.025490196421742439f))
                    {
                        var _S63 : u32 = atomicLoad(&(alphaHist_0[k_0]));
                        dangerCnt_0 = dangerCnt_0 + _S63;
                    }
                    k_0 = k_0 + u32(1);
                }
                if(((_S60 * 0.0039215688593685627f * maxSc_0) >= cutoff_1))
                {
                    found_0 = (((_S59 - 0.5f) * 0.0039215688593685627f * s_m_0) <= cutoff_1);
                }
                else
                {
                    found_0 = false;
                }
                if(found_0)
                {
                    if((cnt_0 > u32(1)))
                    {
                        found_0 = (_S62 > (0.014999999664723873f * _S55));
                    }
                    else
                    {
                        found_0 = false;
                    }
                    if(found_0)
                    {
                        found_0 = true;
                    }
                    else
                    {
                        found_0 = (f32(dangerCnt_0) > (0.039999999105930328f * _S55));
                    }
                }
                else
                {
                    found_0 = false;
                }
                if(found_0)
                {
                    if((_S56 > countAbove_0))
                    {
                        bCutOut_0 = min(_S56 - countAbove_0, cnt_0);
                    }
                    else
                    {
                        bCutOut_0 = u32(0);
                    }
                    if(bCutOut_0 == u32(0))
                    {
                        sCutOut_0 = u32(0);
                        remOut_0 = u32(0);
                    }
                    else
                    {
                        if((bCutOut_0 >= cnt_0))
                        {
                            sCutOut_0 = u32(256);
                            remOut_0 = u32(0);
                        }
                        else
                        {
                            var _S64 : u32 = u32(264) + _S57 * u32(256);
                            var s_2 : u32 = u32(0);
                            var subAcc_0 : u32 = u32(0);
                            loop
                            {
                                if((s_2 < u32(256)))
                                {
                                }
                                else
                                {
                                    sCutOut_0 = u32(256);
                                    remOut_0 = u32(0);
                                    break;
                                }
                                var sc_0 : u32 = atomicLoad(&(alphaHist_0[_S64 + s_2]));
                                var _S65 : u32 = subAcc_0 + sc_0;
                                if((_S65 >= bCutOut_0))
                                {
                                    if(_S65 == bCutOut_0)
                                    {
                                        sCutOut_0 = s_2 + u32(1);
                                        remOut_0 = u32(0);
                                    }
                                    else
                                    {
                                        var _S66 : u32 = bCutOut_0 - subAcc_0;
                                        sCutOut_0 = s_2;
                                        remOut_0 = _S66;
                                    }
                                    break;
                                }
                                s_2 = s_2 + u32(1);
                                subAcc_0 = _S65;
                            }
                        }
                    }
                    s_m_0 = 1.0f;
                    bCutOut_0 = _S57;
                }
                else
                {
                    s_m_0 = 0.0f;
                    bCutOut_0 = u32(0);
                    sCutOut_0 = u32(0);
                    remOut_0 = u32(0);
                }
                var _S67 : f32 = s_m_0;
                found_0 = true;
                s_m_0 = _S61;
                a_q_0 = a_q_1;
                tieActive_0 = _S67;
                break;
            }
            var _S68 : i32 = b_0 - i32(1);
            countAbove_0 = cumU_0;
            b_0 = _S68;
        }
        if(!found_0)
        {
            s_m_0 = maxSc_0;
            a_q_0 = 0.0039215688593685627f;
        }
    }
    else
    {
        s_m_0 = 1.0f;
        a_q_0 = cutoff_1;
        tieActive_0 = 0.0f;
        bCutOut_0 = u32(0);
        sCutOut_0 = u32(0);
        remOut_0 = u32(0);
    }
    alphaScale_0[i32(0)] = vec4<f32>(s_m_0, c0_0, a_q_0, tieActive_0);
    alphaScale_0[i32(1)] = vec4<f32>(f32(bCutOut_0), f32(sCutOut_0), f32(remOut_0), 0.0f);
    return;
}

fn feistel16_0( x_1 : u32) -> u32
{
    var R_0 : u32 = (x_1 & (u32(255)));
    var t_0 : u32 = (((((x_1 >> (u32(8)))) & (u32(255)))) ^ ((((((R_0 * u32(173) + u32(165)) ^ (((R_0 >> (u32(3))))))) & (u32(255))))));
    var t_1 : u32 = (R_0 ^ ((((((t_0 * u32(197) + u32(90)) ^ (((t_0 >> (u32(4))))))) & (u32(255))))));
    var t_2 : u32 = (t_0 ^ ((((((t_1 * u32(227) + u32(60)) ^ (((t_1 >> (u32(3))))))) & (u32(255))))));
    return (((t_2 << (u32(8)))) | (((t_1 ^ ((((((t_2 * u32(251) + u32(195)) ^ (((t_2 >> (u32(4))))))) & (u32(255)))))))));
}

@compute
@workgroup_size(8, 8, 1)
fn cs_alpha_apply(@builtin(global_invocation_id) gid_3 : vec3<u32>)
{
    var w_1 : u32 = u_bcn_0.dims_0.x;
    var h_1 : u32 = u_bcn_0.dims_0.y;
    var _S69 : u32 = gid_3.x;
    var _S70 : bool;
    if((_S69 >= w_1))
    {
        _S70 = true;
    }
    else
    {
        _S70 = ((gid_3.y) >= h_1);
    }
    if(_S70)
    {
        return;
    }
    var alphaSlot_2 : u32 = ((u_bcn_0.dims_0.z) & (u32(3)));
    var _S71 : u32 = gid_3.y;
    var _S72 : vec3<i32> = vec3<i32>(i32(_S69), i32(_S71), i32(0));
    var v_2 : vec4<f32> = (textureLoad((srcExt_0), ((_S72)).xy, ((_S72)).z));
    var a_1 : f32 = clamp(pick_ch4_0(v_2, alphaSlot_2), 0.0f, 1.0f);
    var aScaled_0 : f32 = clamp(a_1 * alphaScale_0[i32(0)].x, 0.0f, 1.0f);
    var aScaled_1 : f32;
    if(((alphaScale_0[i32(0)].w) > 0.5f))
    {
        var cutoff_2 : f32;
        if(((u_bcn_0.meta_0.x) > 0.0f))
        {
            cutoff_2 = u_bcn_0.meta_0.x;
        }
        else
        {
            cutoff_2 = 0.5f;
        }
        var _S73 : f32 = min(cutoff_2 + 0.033333335071802139f, 1.0f);
        var _S74 : f32 = max(cutoff_2 - 0.033333335071802139f, 0.0f);
        var bCut_0 : u32 = u32(round(alphaScale_0[i32(1)].x));
        var sCut_0 : u32 = u32(round(alphaScale_0[i32(1)].y));
        var rem_0 : u32 = u32(round(alphaScale_0[i32(1)].z));
        var _S75 : u32 = min(u32(floor(a_1 * 255.0f + 0.5f)), u32(255));
        if((_S75 > bCut_0))
        {
            aScaled_1 = max(aScaled_0, _S73);
        }
        else
        {
            if((_S75 < bCut_0))
            {
                aScaled_1 = min(aScaled_0, _S74);
            }
            else
            {
                var _S76 : u32 = (_S69 & (u32(15)));
                var _S77 : u32 = (_S71 & (u32(15)));
                var s_3 : u32 = bayer8_0(_S76, _S77);
                if((s_3 < sCut_0))
                {
                    aScaled_1 = _S73;
                }
                else
                {
                    if((s_3 > sCut_0))
                    {
                        _S70 = true;
                    }
                    else
                    {
                        _S70 = rem_0 == u32(0);
                    }
                    if(_S70)
                    {
                        aScaled_1 = _S74;
                    }
                    else
                    {
                        var _S78 : u32 = feistel16_0((((((_S71 >> (u32(4)))) << (u32(8)))) | (((_S69 >> (u32(4)))))));
                        var py_0 : u32 = _S77;
                        var rank_0 : u32 = u32(0);
                        loop
                        {
                            if((py_0 < h_1))
                            {
                            }
                            else
                            {
                                break;
                            }
                            var _S79 : u32 = (py_0 >> (u32(4)));
                            var px_0 : u32 = _S76;
                            var rank_1 : u32 = rank_0;
                            loop
                            {
                                if((px_0 < w_1))
                                {
                                }
                                else
                                {
                                    break;
                                }
                                if(((feistel16_0((((_S79 << (u32(8)))) | (((px_0 >> (u32(4)))))))) < _S78))
                                {
                                    var _S80 : vec3<i32> = vec3<i32>(i32(px_0), i32(py_0), i32(0));
                                    var rank_2 : u32;
                                    if((min(u32(floor(clamp(pick_ch4_0((textureLoad((srcExt_0), ((_S80)).xy, ((_S80)).z)), alphaSlot_2), 0.0f, 1.0f) * 255.0f + 0.5f)), u32(255))) == bCut_0)
                                    {
                                        rank_2 = rank_1 + u32(1);
                                    }
                                    else
                                    {
                                        rank_2 = rank_1;
                                    }
                                    rank_1 = rank_2;
                                }
                                px_0 = px_0 + u32(16);
                            }
                            py_0 = py_0 + u32(16);
                            rank_0 = rank_1;
                        }
                        if((rank_0 < rem_0))
                        {
                            cutoff_2 = _S73;
                        }
                        else
                        {
                            cutoff_2 = _S74;
                        }
                        aScaled_1 = cutoff_2;
                    }
                }
            }
        }
    }
    else
    {
        aScaled_1 = aScaled_0;
    }
    textureStore((dstExt_0), (gid_3.xy), (set_ch4_0(v_2, alphaSlot_2, aScaled_1)));
    return;
}

fn aniso_sign_align_block_0( px_1 : ptr<function, array<vec4<f32>, i32(16)>>)
{
    var maxS_0 : f32 = -1.0f;
    var refIdx_0 : u32 = u32(0);
    var i_0 : u32 = u32(0);
    loop
    {
        if((i_0 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var _S81 : u32 = i_0;
        if((((*px_1)[_S81].z) > maxS_0))
        {
            maxS_0 = (*px_1)[_S81].z;
            refIdx_0 = i_0;
        }
        i_0 = i_0 + u32(1);
    }
    if((maxS_0 <= 2.5f))
    {
        return;
    }
    var refXY_0 : vec2<f32> = (*px_1)[refIdx_0].xy;
    const _S82 : vec2<f32> = vec2<f32>(127.5f, 127.5f);
    var _S83 : vec2<f32> = refXY_0 - _S82;
    i_0 = u32(0);
    loop
    {
        if((i_0 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var _S84 : u32 = i_0;
        if((((*px_1)[_S84].z) <= 2.5f))
        {
            (*px_1)[_S84][i32(0)] = refXY_0.x;
            (*px_1)[_S84][i32(1)] = refXY_0.y;
        }
        else
        {
            if(((dot((*px_1)[_S84].xy - _S82, _S83)) < 0.0f))
            {
                (*px_1)[_S84][i32(0)] = clamp(255.0f - (*px_1)[_S84].x, 0.0f, 255.0f);
                (*px_1)[_S84][i32(1)] = clamp(255.0f - (*px_1)[_S84].y, 0.0f, 255.0f);
            }
        }
        i_0 = i_0 + u32(1);
    }
    return;
}

fn bcn_w4_0( q_0 : u32) -> f32
{
    switch(q_0)
    {
    case u32(0):
        {
            return 0.0f;
        }
    case u32(1):
        {
            return 4.0f;
        }
    case u32(2):
        {
            return 9.0f;
        }
    case u32(3):
        {
            return 13.0f;
        }
    case u32(4):
        {
            return 17.0f;
        }
    case u32(5):
        {
            return 21.0f;
        }
    case u32(6):
        {
            return 26.0f;
        }
    case u32(7):
        {
            return 30.0f;
        }
    case u32(8):
        {
            return 34.0f;
        }
    case u32(9):
        {
            return 38.0f;
        }
    case u32(10):
        {
            return 43.0f;
        }
    case u32(11):
        {
            return 47.0f;
        }
    case u32(12):
        {
            return 51.0f;
        }
    case u32(13):
        {
            return 55.0f;
        }
    case u32(14):
        {
            return 60.0f;
        }
    default :
        {
            return 64.0f;
        }
    }
}

fn or_word_0( w_2 : ptr<function, vec4<u32>>,  idx_0 : u32,  val_1 : u32)
{
    if(idx_0 == u32(0))
    {
        (*w_2)[i32(0)] = (((*w_2)[i32(0)]) | (val_1));
    }
    else
    {
        if(idx_0 == u32(1))
        {
            (*w_2)[i32(1)] = (((*w_2)[i32(1)]) | (val_1));
        }
        else
        {
            if(idx_0 == u32(2))
            {
                (*w_2)[i32(2)] = (((*w_2)[i32(2)]) | (val_1));
            }
            else
            {
                (*w_2)[i32(3)] = (((*w_2)[i32(3)]) | (val_1));
            }
        }
    }
    return;
}

fn put_bits_0( w_3 : ptr<function, vec4<u32>>,  pos_0 : ptr<function, u32>,  val_2 : u32,  nbits_0 : u32)
{
    var wi_0 : u32 = ((*pos_0) >> (u32(5)));
    var bo_0 : u32 = ((*pos_0) & (u32(31)));
    var v_3 : u32 = (val_2 & ((((u32(1) << (nbits_0))) - u32(1))));
    or_word_0(&((*w_3)), wi_0, (v_3 << (bo_0)));
    if(((bo_0 + nbits_0) > u32(32)))
    {
        or_word_0(&((*w_3)), wi_0 + u32(1), (v_3 >> ((u32(32) - bo_0))));
    }
    (*pos_0) = (*pos_0) + nbits_0;
    return;
}

struct Bc7Cand_0
{
     bits_0 : vec4<u32>,
     err_0 : f32,
};

fn encode_bc7_mode6_0( px_2 : ptr<function, array<vec4<f32>, i32(16)>>,  chW_0 : vec4<f32>) -> Bc7Cand_0
{
    var acc_0 : vec4<f32>;
    var qLo_0 : u32;
    const _S85 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var i_1 : u32 = u32(0);
    var mu_0 : vec4<f32> = _S85;
    loop
    {
        if((i_1 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var mu_1 : vec4<f32> = mu_0 + (*px_2)[i_1];
        i_1 = i_1 + u32(1);
        mu_0 = mu_1;
    }
    var mu_2 : vec4<f32> = mu_0 * vec4<f32>(0.0625f);
    var dSeedLen2_0 : f32 = 0.0f;
    var dSeed_0 : vec4<f32> = _S85;
    i_1 = u32(0);
    loop
    {
        if((i_1 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var d_0 : vec4<f32> = ((*px_2)[i_1] - mu_2) * chW_0;
        var dl2_0 : f32 = dot(d_0, d_0);
        if((dl2_0 > dSeedLen2_0))
        {
            dSeedLen2_0 = dl2_0;
            dSeed_0 = d_0;
        }
        i_1 = i_1 + u32(1);
    }
    var dir_0 : vec4<f32>;
    if((dSeedLen2_0 > 9.99999997475242708e-07f))
    {
        dir_0 = dSeed_0 * vec4<f32>(inverseSqrt(dSeedLen2_0));
    }
    else
    {
        dir_0 = vec4<f32>(0.5f, 0.5f, 0.5f, 0.5f);
    }
    var dir_1 : vec4<f32> = dir_0;
    var it_0 : u32 = u32(0);
    loop
    {
        if((it_0 < u32(3)))
        {
        }
        else
        {
            break;
        }
        i_1 = u32(0);
        acc_0 = _S85;
        loop
        {
            if((i_1 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var d_1 : vec4<f32> = ((*px_2)[i_1] - mu_2) * chW_0;
            var acc_1 : vec4<f32> = acc_0 + d_1 * vec4<f32>(dot(d_1, dir_1));
            i_1 = i_1 + u32(1);
            acc_0 = acc_1;
        }
        var l2_0 : f32 = dot(acc_0, acc_0);
        if((l2_0 > 9.99999997475242708e-07f))
        {
            dir_1 = acc_0 * vec4<f32>(inverseSqrt(l2_0));
        }
        else
        {
            dir_1 = dir_0;
        }
        it_0 = it_0 + u32(1);
    }
    var tMin_0 : f32 = 1.0e+09f;
    var tMax_0 : f32 = -1.0e+09f;
    i_1 = u32(0);
    loop
    {
        if((i_1 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var t_3 : f32 = dot(((*px_2)[i_1] - mu_2) * chW_0, dir_1);
        var _S86 : f32 = min(tMin_0, t_3);
        var _S87 : f32 = max(tMax_0, t_3);
        var _S88 : u32 = i_1 + u32(1);
        tMin_0 = _S86;
        tMax_0 = _S87;
        i_1 = _S88;
    }
    var invW_2 : vec4<f32> = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f) / max(chW_0, vec4<f32>(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    const _S89 : vec4<f32> = vec4<f32>(255.0f, 255.0f, 255.0f, 255.0f);
    var ep0_0 : vec4<f32> = clamp(mu_2 + dir_1 * vec4<f32>(tMin_0) * invW_2, _S85, _S89);
    var ep1_0 : vec4<f32> = clamp(mu_2 + dir_1 * vec4<f32>(tMax_0) * invW_2, _S85, _S89);
    var dSpan_0 : vec4<f32> = (ep1_0 - ep0_0) * chW_0;
    var dLen2_0 : f32 = dot(dSpan_0, dSpan_0);
    var ep0_1 : vec4<f32>;
    var ep1_1 : vec4<f32>;
    var bestErr_0 : f32;
    var totErr_0 : f32;
    var u_0 : f32;
    if((dLen2_0 > 9.9999997473787516e-05f))
    {
        i_1 = u32(0);
        bestErr_0 = 0.0f;
        totErr_0 = 0.0f;
        u_0 = 0.0f;
        acc_0 = _S85;
        var b1_0 : vec4<f32> = _S85;
        loop
        {
            if((i_1 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var w_4 : f32 = bcn_w4_0(u32(round(clamp(dot(((*px_2)[i_1] - ep0_0) * chW_0, dSpan_0) / dLen2_0, 0.0f, 1.0f) * 15.0f))) * 0.015625f;
            var omw_0 : f32 = 1.0f - w_4;
            var a00_1 : f32 = bestErr_0 + omw_0 * omw_0;
            var a01_1 : f32 = totErr_0 + omw_0 * w_4;
            var a11_1 : f32 = u_0 + w_4 * w_4;
            var b0_0 : vec4<f32> = acc_0 + vec4<f32>(omw_0) * (*px_2)[i_1];
            var b1_1 : vec4<f32> = b1_0 + vec4<f32>(w_4) * (*px_2)[i_1];
            i_1 = i_1 + u32(1);
            bestErr_0 = a00_1;
            totErr_0 = a01_1;
            u_0 = a11_1;
            acc_0 = b0_0;
            b1_0 = b1_1;
        }
        var det_0 : f32 = bestErr_0 * u_0 - totErr_0 * totErr_0;
        if((det_0 > 9.9999997473787516e-05f))
        {
            var _S90 : vec4<f32> = vec4<f32>((1.0f / det_0));
            var _S91 : vec4<f32> = clamp((vec4<f32>(bestErr_0) * b1_0 - vec4<f32>(totErr_0) * acc_0) * _S90, _S85, _S89);
            ep0_1 = clamp((vec4<f32>(u_0) * acc_0 - vec4<f32>(totErr_0) * b1_0) * _S90, _S85, _S89);
            ep1_1 = _S91;
        }
        else
        {
            ep0_1 = ep0_0;
            ep1_1 = ep1_0;
        }
    }
    else
    {
        ep0_1 = ep0_0;
        ep1_1 = ep1_0;
    }
    const _S92 : vec4<u32> = vec4<u32>(u32(0), u32(0), u32(0), u32(0));
    var bestIdx_0 : array<u32, i32(16)>;
    i_1 = u32(0);
    loop
    {
        if((i_1 < u32(16)))
        {
        }
        else
        {
            break;
        }
        bestIdx_0[i_1] = u32(0);
        i_1 = i_1 + u32(1);
    }
    bestErr_0 = 1.00000001504746622e+30f;
    var bestE0_0 : vec4<u32> = _S92;
    var bestE1_0 : vec4<u32> = _S92;
    var bestP0_0 : u32 = u32(0);
    var bestP1_0 : u32 = u32(0);
    var pBits_0 : u32 = u32(0);
    loop
    {
        if((pBits_0 < u32(4)))
        {
        }
        else
        {
            break;
        }
        var p0_0 : u32 = (pBits_0 & (u32(1)));
        var p1_0 : u32 = (((pBits_0 >> (u32(1)))) & (u32(1)));
        var _S93 : vec4<f32> = vec4<f32>(0.5f);
        const _S94 : vec4<f32> = vec4<f32>(127.0f, 127.0f, 127.0f, 127.0f);
        var _S95 : vec4<u32> = vec4<u32>(clamp(floor((ep0_1 - vec4<f32>(f32(p0_0))) * _S93 + _S93), _S85, _S94));
        var _S96 : vec4<u32> = vec4<u32>(clamp(floor((ep1_1 - vec4<f32>(f32(p1_0))) * _S93 + _S93), _S85, _S94));
        var _S97 : vec4<u32> = vec4<u32>(u32(1));
        var _S98 : vec4<f32> = vec4<f32>((((_S95 << (_S97))) | (vec4<u32>(p0_0))));
        var _S99 : vec4<f32> = vec4<f32>((((_S96 << (_S97))) | (vec4<u32>(p1_0))));
        var span_0 : vec4<f32> = (_S99 - _S98) * chW_0;
        var _S100 : f32 = dot(span_0, span_0);
        var curIdx_0 : array<u32, i32(16)>;
        i_1 = u32(0);
        totErr_0 = 0.0f;
        loop
        {
            if((i_1 < u32(16)))
            {
            }
            else
            {
                break;
            }
            if((_S100 > 9.9999997473787516e-05f))
            {
                u_0 = clamp(dot(((*px_2)[i_1] - _S98) * chW_0, span_0) / _S100, 0.0f, 1.0f);
            }
            else
            {
                u_0 = 0.0f;
            }
            var _S101 : u32 = min(u32(floor(u_0 * 15.0f + 0.5f)), u32(15));
            if((_S101 > u32(0)))
            {
                qLo_0 = _S101 - u32(1);
            }
            else
            {
                qLo_0 = u32(0);
            }
            if((_S101 < u32(15)))
            {
                it_0 = _S101 + u32(1);
            }
            else
            {
                it_0 = u32(15);
            }
            var eBest_0 : f32 = 1.00000001504746622e+30f;
            var qBest_0 : u32 = _S101;
            var qc_0 : u32 = qLo_0;
            loop
            {
                if((qc_0 <= it_0))
                {
                }
                else
                {
                    break;
                }
                var w_5 : f32 = bcn_w4_0(qc_0);
                var diff_0 : vec4<f32> = ((*px_2)[i_1] - floor((vec4<f32>((64.0f - w_5)) * _S98 + vec4<f32>(w_5) * _S99 + vec4<f32>(32.0f)) * vec4<f32>(0.015625f))) * chW_0;
                var err_1 : f32 = dot(diff_0, diff_0);
                if((err_1 < eBest_0))
                {
                    eBest_0 = err_1;
                    qBest_0 = qc_0;
                }
                qc_0 = qc_0 + u32(1);
            }
            curIdx_0[i_1] = qBest_0;
            var totErr_1 : f32 = totErr_0 + eBest_0;
            i_1 = i_1 + u32(1);
            totErr_0 = totErr_1;
        }
        if((totErr_0 < bestErr_0))
        {
            qLo_0 = u32(0);
            loop
            {
                if((qLo_0 < u32(16)))
                {
                }
                else
                {
                    break;
                }
                bestIdx_0[qLo_0] = curIdx_0[qLo_0];
                qLo_0 = qLo_0 + u32(1);
            }
            bestErr_0 = totErr_0;
            bestE0_0 = _S95;
            bestE1_0 = _S96;
            bestP0_0 = p0_0;
            bestP1_0 = p1_0;
        }
        pBits_0 = pBits_0 + u32(1);
    }
    if(((bestIdx_0[i32(0)]) >= u32(8)))
    {
        i_1 = u32(0);
        loop
        {
            if((i_1 < u32(16)))
            {
            }
            else
            {
                break;
            }
            bestIdx_0[i_1] = u32(15) - bestIdx_0[i_1];
            i_1 = i_1 + u32(1);
        }
        var _S102 : vec4<u32> = bestE0_0;
        var _S103 : u32 = bestP0_0;
        bestE0_0 = bestE1_0;
        bestE1_0 = _S102;
        bestP0_0 = bestP1_0;
        bestP1_0 = _S103;
    }
    var outBits_0 : vec4<u32> = _S92;
    var pos_1 : u32 = u32(0);
    put_bits_0(&(outBits_0), &(pos_1), u32(64), u32(7));
    put_bits_0(&(outBits_0), &(pos_1), bestE0_0.x, u32(7));
    put_bits_0(&(outBits_0), &(pos_1), bestE1_0.x, u32(7));
    put_bits_0(&(outBits_0), &(pos_1), bestE0_0.y, u32(7));
    put_bits_0(&(outBits_0), &(pos_1), bestE1_0.y, u32(7));
    put_bits_0(&(outBits_0), &(pos_1), bestE0_0.z, u32(7));
    put_bits_0(&(outBits_0), &(pos_1), bestE1_0.z, u32(7));
    put_bits_0(&(outBits_0), &(pos_1), bestE0_0.w, u32(7));
    put_bits_0(&(outBits_0), &(pos_1), bestE1_0.w, u32(7));
    put_bits_0(&(outBits_0), &(pos_1), bestP0_0, u32(1));
    put_bits_0(&(outBits_0), &(pos_1), bestP1_0, u32(1));
    put_bits_0(&(outBits_0), &(pos_1), bestIdx_0[i32(0)], u32(3));
    i_1 = u32(1);
    loop
    {
        if((i_1 < u32(16)))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_0), &(pos_1), bestIdx_0[i_1], u32(4));
        i_1 = i_1 + u32(1);
    }
    var res_0 : Bc7Cand_0;
    res_0.bits_0 = outBits_0;
    res_0.err_0 = bestErr_0;
    return res_0;
}

fn bcn_w2_0( q_1 : u32) -> f32
{
    switch(q_1)
    {
    case u32(0):
        {
            return 0.0f;
        }
    case u32(1):
        {
            return 21.0f;
        }
    case u32(2):
        {
            return 43.0f;
        }
    default :
        {
            return 64.0f;
        }
    }
}

fn bcn_w3_0( q_2 : u32) -> f32
{
    switch(q_2)
    {
    case u32(0):
        {
            return 0.0f;
        }
    case u32(1):
        {
            return 9.0f;
        }
    case u32(2):
        {
            return 18.0f;
        }
    case u32(3):
        {
            return 27.0f;
        }
    case u32(4):
        {
            return 37.0f;
        }
    case u32(5):
        {
            return 46.0f;
        }
    case u32(6):
        {
            return 55.0f;
        }
    default :
        {
            return 64.0f;
        }
    }
}

fn encode_bc7_rot_m5_m4_all_0( px_3 : ptr<function, array<vec4<f32>, i32(16)>>,  rot_0 : u32,  chW_1 : vec4<f32>,  outM5_0 : ptr<function, Bc7Cand_0>,  outM4a_0 : ptr<function, Bc7Cand_0>,  outM4b_0 : ptr<function, Bc7Cand_0>)
{
    var acc_2 : vec3<f32>;
    var bestC_0 : u32;
    var qc_1 : u32;
    var bestA_0 : u32;
    var qa_0 : u32;
    var rgb_0 : array<vec3<f32>, i32(16)>;
    var alp_0 : array<f32, i32(16)>;
    var i_2 : u32;
    var wRgb_0 : vec3<f32>;
    var wAlp_0 : f32;
    if(rot_0 == u32(1))
    {
        var _S104 : vec3<f32> = vec3<f32>(chW_1.w, chW_1.y, chW_1.z);
        var _S105 : f32 = chW_1.x;
        i_2 = u32(0);
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var _S106 : u32 = i_2;
            rgb_0[i_2] = vec3<f32>((*px_3)[_S106].w, (*px_3)[_S106].y, (*px_3)[_S106].z);
            alp_0[i_2] = (*px_3)[_S106].x;
            i_2 = i_2 + u32(1);
        }
        wRgb_0 = _S104;
        wAlp_0 = _S105;
    }
    else
    {
        if(rot_0 == u32(2))
        {
            var _S107 : vec3<f32> = vec3<f32>(chW_1.x, chW_1.w, chW_1.z);
            var _S108 : f32 = chW_1.y;
            i_2 = u32(0);
            loop
            {
                if((i_2 < u32(16)))
                {
                }
                else
                {
                    break;
                }
                var _S109 : u32 = i_2;
                rgb_0[i_2] = vec3<f32>((*px_3)[_S109].x, (*px_3)[_S109].w, (*px_3)[_S109].z);
                alp_0[i_2] = (*px_3)[_S109].y;
                i_2 = i_2 + u32(1);
            }
            wRgb_0 = _S107;
            wAlp_0 = _S108;
        }
        else
        {
            var _S110 : vec3<f32> = vec3<f32>(chW_1.x, chW_1.y, chW_1.z);
            var _S111 : f32 = chW_1.w;
            i_2 = u32(0);
            loop
            {
                if((i_2 < u32(16)))
                {
                }
                else
                {
                    break;
                }
                var _S112 : u32 = i_2;
                rgb_0[i_2] = (*px_3)[_S112].xyz;
                alp_0[i_2] = (*px_3)[_S112].w;
                i_2 = i_2 + u32(1);
            }
            wRgb_0 = _S110;
            wAlp_0 = _S111;
        }
    }
    const _S113 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    var aMin_0 : f32 = 255.0f;
    var aMax_0 : f32 = 0.0f;
    i_2 = u32(0);
    var mu_3 : vec3<f32> = _S113;
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var mu_4 : vec3<f32> = mu_3 + rgb_0[i_2];
        var _S114 : f32 = min(aMin_0, alp_0[i_2]);
        var _S115 : f32 = max(aMax_0, alp_0[i_2]);
        var _S116 : u32 = i_2 + u32(1);
        aMin_0 = _S114;
        aMax_0 = _S115;
        i_2 = _S116;
        mu_3 = mu_4;
    }
    var mu_5 : vec3<f32> = mu_3 * vec3<f32>(0.0625f);
    var dSeedLen2_1 : f32 = 0.0f;
    var dSeed_1 : vec3<f32> = _S113;
    i_2 = u32(0);
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var d_2 : vec3<f32> = (rgb_0[i_2] - mu_5) * wRgb_0;
        var dl2_1 : f32 = dot(d_2, d_2);
        if((dl2_1 > dSeedLen2_1))
        {
            dSeedLen2_1 = dl2_1;
            dSeed_1 = d_2;
        }
        i_2 = i_2 + u32(1);
    }
    var dir_2 : vec3<f32>;
    if((dSeedLen2_1 > 9.99999997475242708e-07f))
    {
        dir_2 = dSeed_1 * vec3<f32>(inverseSqrt(dSeedLen2_1));
    }
    else
    {
        dir_2 = normalize(vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    var dir_3 : vec3<f32> = dir_2;
    var it_1 : u32 = u32(0);
    loop
    {
        if((it_1 < u32(3)))
        {
        }
        else
        {
            break;
        }
        i_2 = u32(0);
        acc_2 = _S113;
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var d_3 : vec3<f32> = (rgb_0[i_2] - mu_5) * wRgb_0;
            var acc_3 : vec3<f32> = acc_2 + d_3 * vec3<f32>(dot(d_3, dir_3));
            i_2 = i_2 + u32(1);
            acc_2 = acc_3;
        }
        var l2_1 : f32 = dot(acc_2, acc_2);
        if((l2_1 > 9.99999997475242708e-07f))
        {
            dir_3 = acc_2 * vec3<f32>(inverseSqrt(l2_1));
        }
        else
        {
            dir_3 = dir_2;
        }
        it_1 = it_1 + u32(1);
    }
    var tMin_1 : f32 = 1.0e+09f;
    var tMax_1 : f32 = -1.0e+09f;
    i_2 = u32(0);
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var t_4 : f32 = dot((rgb_0[i_2] - mu_5) * wRgb_0, dir_3);
        var _S117 : f32 = min(tMin_1, t_4);
        var _S118 : f32 = max(tMax_1, t_4);
        var _S119 : u32 = i_2 + u32(1);
        tMin_1 = _S117;
        tMax_1 = _S118;
        i_2 = _S119;
    }
    var invW_3 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f) / max(wRgb_0, vec3<f32>(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    const _S120 : vec3<f32> = vec3<f32>(255.0f, 255.0f, 255.0f);
    var ep0_pca_0 : vec3<f32> = clamp(mu_5 + dir_3 * vec3<f32>(tMin_1) * invW_3, _S113, _S120);
    var ep1_pca_0 : vec3<f32> = clamp(mu_5 + dir_3 * vec3<f32>(tMax_1) * invW_3, _S113, _S120);
    var dSpan_1 : vec3<f32> = (ep1_pca_0 - ep0_pca_0) * wRgb_0;
    var dLen2_1 : f32 = dot(dSpan_1, dSpan_1);
    var aSpan_0 : f32 = aMax_0 - aMin_0;
    var _S121 : bool = (dLen2_1 > 9.9999997473787516e-05f);
    var b1_2 : vec3<f32>;
    var ep0_2_0 : vec3<f32>;
    var ep1_2_0 : vec3<f32>;
    var totErr_2 : f32;
    var eBestC_0 : f32;
    var eBestA_0 : f32;
    if(_S121)
    {
        i_2 = u32(0);
        totErr_2 = 0.0f;
        eBestC_0 = 0.0f;
        eBestA_0 = 0.0f;
        acc_2 = _S113;
        b1_2 = _S113;
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var w_6 : f32 = bcn_w2_0(u32(round(clamp(dot((rgb_0[i_2] - ep0_pca_0) * wRgb_0, dSpan_1) / dLen2_1, 0.0f, 1.0f) * 3.0f))) * 0.015625f;
            var omw_1 : f32 = 1.0f - w_6;
            var a00_2 : f32 = totErr_2 + omw_1 * omw_1;
            var a01_2 : f32 = eBestC_0 + omw_1 * w_6;
            var a11_2 : f32 = eBestA_0 + w_6 * w_6;
            var b0_1 : vec3<f32> = acc_2 + vec3<f32>(omw_1) * rgb_0[i_2];
            var b1_3 : vec3<f32> = b1_2 + vec3<f32>(w_6) * rgb_0[i_2];
            i_2 = i_2 + u32(1);
            totErr_2 = a00_2;
            eBestC_0 = a01_2;
            eBestA_0 = a11_2;
            acc_2 = b0_1;
            b1_2 = b1_3;
        }
        var det_1 : f32 = totErr_2 * eBestA_0 - eBestC_0 * eBestC_0;
        if((det_1 > 9.9999997473787516e-05f))
        {
            var _S122 : vec3<f32> = vec3<f32>((1.0f / det_1));
            var _S123 : vec3<f32> = clamp((vec3<f32>(totErr_2) * b1_2 - vec3<f32>(eBestC_0) * acc_2) * _S122, _S113, _S120);
            ep0_2_0 = clamp((vec3<f32>(eBestA_0) * acc_2 - vec3<f32>(eBestC_0) * b1_2) * _S122, _S113, _S120);
            ep1_2_0 = _S123;
        }
        else
        {
            ep0_2_0 = ep0_pca_0;
            ep1_2_0 = ep1_pca_0;
        }
    }
    else
    {
        ep0_2_0 = ep0_pca_0;
        ep1_2_0 = ep1_pca_0;
    }
    var _S124 : bool = (aSpan_0 > 0.0010000000474974513f);
    var a11_3 : f32;
    var b0_2 : f32;
    var ea0_2_0 : f32;
    var ea1_2_0 : f32;
    if(_S124)
    {
        var _S125 : f32 = 1.0f / aSpan_0;
        i_2 = u32(0);
        totErr_2 = 0.0f;
        eBestC_0 = 0.0f;
        eBestA_0 = 0.0f;
        a11_3 = 0.0f;
        b0_2 = 0.0f;
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var w_7 : f32 = bcn_w2_0(u32(round(clamp((alp_0[i_2] - aMin_0) * _S125, 0.0f, 1.0f) * 3.0f))) * 0.015625f;
            var omw_2 : f32 = 1.0f - w_7;
            var a00_3 : f32 = totErr_2 + omw_2 * omw_2;
            var a01_3 : f32 = eBestC_0 + omw_2 * w_7;
            var a11_4 : f32 = eBestA_0 + w_7 * w_7;
            var b0_3 : f32 = a11_3 + omw_2 * alp_0[i_2];
            var b1_4 : f32 = b0_2 + w_7 * alp_0[i_2];
            i_2 = i_2 + u32(1);
            totErr_2 = a00_3;
            eBestC_0 = a01_3;
            eBestA_0 = a11_4;
            a11_3 = b0_3;
            b0_2 = b1_4;
        }
        var det_2 : f32 = totErr_2 * eBestA_0 - eBestC_0 * eBestC_0;
        if((det_2 > 9.9999997473787516e-05f))
        {
            var invD_0 : f32 = 1.0f / det_2;
            var _S126 : f32 = clamp((totErr_2 * b0_2 - eBestC_0 * a11_3) * invD_0, 0.0f, 255.0f);
            ea0_2_0 = clamp((eBestA_0 * a11_3 - eBestC_0 * b0_2) * invD_0, 0.0f, 255.0f);
            ea1_2_0 = _S126;
        }
        else
        {
            ea0_2_0 = aMin_0;
            ea1_2_0 = aMax_0;
        }
    }
    else
    {
        ea0_2_0 = aMin_0;
        ea1_2_0 = aMax_0;
    }
    var idxC_0 : array<u32, i32(16)>;
    var idxA_0 : array<u32, i32(16)>;
    var _S127 : vec3<f32> = vec3<f32>(0.49803921580314636f);
    var _S128 : vec3<f32> = vec3<f32>(0.5f);
    const _S129 : vec3<f32> = vec3<f32>(127.0f, 127.0f, 127.0f);
    var _S130 : vec3<u32> = vec3<u32>(clamp(floor(ep0_2_0 * _S127 + _S128), _S113, _S129));
    var _S131 : vec3<u32> = vec3<u32>(clamp(floor(ep1_2_0 * _S127 + _S128), _S113, _S129));
    var _S132 : vec3<u32> = vec3<u32>(u32(1));
    var _S133 : vec3<u32> = vec3<u32>(u32(6));
    var _S134 : vec3<f32> = vec3<f32>((((_S130 << (_S132))) | (((_S130 >> (_S133))))));
    var _S135 : vec3<f32> = vec3<f32>((((_S131 << (_S132))) | (((_S131 >> (_S133))))));
    var qa0_0 : u32 = u32(clamp(round(ea0_2_0), 0.0f, 255.0f));
    var qa1_0 : u32 = u32(clamp(round(ea1_2_0), 0.0f, 255.0f));
    var _S136 : f32 = f32(qa0_0);
    var _S137 : f32 = f32(qa1_0);
    i_2 = u32(0);
    totErr_2 = 0.0f;
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        eBestC_0 = 1.00000001504746622e+30f;
        bestC_0 = u32(0);
        qc_1 = u32(0);
        loop
        {
            if((qc_1 < u32(4)))
            {
            }
            else
            {
                break;
            }
            var w_8 : f32 = bcn_w2_0(qc_1);
            var diff_1 : vec3<f32> = (rgb_0[i_2] - floor((vec3<f32>((64.0f - w_8)) * _S134 + vec3<f32>(w_8) * _S135 + vec3<f32>(32.0f)) * vec3<f32>(0.015625f))) * wRgb_0;
            var err_2 : f32 = dot(diff_1, diff_1);
            if((err_2 < eBestC_0))
            {
                eBestC_0 = err_2;
                bestC_0 = qc_1;
            }
            qc_1 = qc_1 + u32(1);
        }
        idxC_0[i_2] = bestC_0;
        var totErr_3 : f32 = totErr_2 + eBestC_0;
        eBestA_0 = 1.00000001504746622e+30f;
        bestA_0 = u32(0);
        qa_0 = u32(0);
        loop
        {
            if((qa_0 < u32(4)))
            {
            }
            else
            {
                break;
            }
            var w_9 : f32 = bcn_w2_0(qa_0);
            var diff_2 : f32 = (alp_0[i_2] - floor(((64.0f - w_9) * _S136 + w_9 * _S137 + 32.0f) * 0.015625f)) * wAlp_0;
            var err_3 : f32 = diff_2 * diff_2;
            if((err_3 < eBestA_0))
            {
                eBestA_0 = err_3;
                bestA_0 = qa_0;
            }
            qa_0 = qa_0 + u32(1);
        }
        idxA_0[i_2] = bestA_0;
        var totErr_4 : f32 = totErr_3 + eBestA_0;
        i_2 = i_2 + u32(1);
        totErr_2 = totErr_4;
    }
    var q0_0 : vec3<u32>;
    var q1_0 : vec3<u32>;
    if(((idxC_0[i32(0)]) >= u32(2)))
    {
        i_2 = u32(0);
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            idxC_0[i_2] = u32(3) - idxC_0[i_2];
            i_2 = i_2 + u32(1);
        }
        q0_0 = _S131;
        q1_0 = _S130;
    }
    else
    {
        q0_0 = _S130;
        q1_0 = _S131;
    }
    var qa0_1 : u32;
    var qa1_1 : u32;
    if(((idxA_0[i32(0)]) >= u32(2)))
    {
        i_2 = u32(0);
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            idxA_0[i_2] = u32(3) - idxA_0[i_2];
            i_2 = i_2 + u32(1);
        }
        qa0_1 = qa1_0;
        qa1_1 = qa0_0;
    }
    else
    {
        qa0_1 = qa0_0;
        qa1_1 = qa1_0;
    }
    const _S138 : vec4<u32> = vec4<u32>(u32(0), u32(0), u32(0), u32(0));
    var outBits_1 : vec4<u32> = _S138;
    var pos_2 : u32 = u32(0);
    put_bits_0(&(outBits_1), &(pos_2), u32(32), u32(6));
    put_bits_0(&(outBits_1), &(pos_2), rot_0, u32(2));
    put_bits_0(&(outBits_1), &(pos_2), q0_0.x, u32(7));
    put_bits_0(&(outBits_1), &(pos_2), q1_0.x, u32(7));
    put_bits_0(&(outBits_1), &(pos_2), q0_0.y, u32(7));
    put_bits_0(&(outBits_1), &(pos_2), q1_0.y, u32(7));
    put_bits_0(&(outBits_1), &(pos_2), q0_0.z, u32(7));
    put_bits_0(&(outBits_1), &(pos_2), q1_0.z, u32(7));
    put_bits_0(&(outBits_1), &(pos_2), qa0_1, u32(8));
    put_bits_0(&(outBits_1), &(pos_2), qa1_1, u32(8));
    put_bits_0(&(outBits_1), &(pos_2), idxC_0[i32(0)], u32(1));
    i_2 = u32(1);
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_1), &(pos_2), idxC_0[i_2], u32(2));
        i_2 = i_2 + u32(1);
    }
    put_bits_0(&(outBits_1), &(pos_2), idxA_0[i32(0)], u32(1));
    i_2 = u32(1);
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_1), &(pos_2), idxA_0[i_2], u32(2));
        i_2 = i_2 + u32(1);
    }
    (*outM5_0).bits_0 = outBits_1;
    (*outM5_0).err_0 = totErr_2;
    var ea0_3_0 : f32;
    var ea1_3_0 : f32;
    if(_S124)
    {
        var _S139 : f32 = 1.0f / aSpan_0;
        i_2 = u32(0);
        eBestC_0 = 0.0f;
        eBestA_0 = 0.0f;
        a11_3 = 0.0f;
        b0_2 = 0.0f;
        var b1_5 : f32 = 0.0f;
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var w_10 : f32 = bcn_w3_0(u32(round(clamp((alp_0[i_2] - aMin_0) * _S139, 0.0f, 1.0f) * 7.0f))) * 0.015625f;
            var omw_3 : f32 = 1.0f - w_10;
            var a00_4 : f32 = eBestC_0 + omw_3 * omw_3;
            var a01_4 : f32 = eBestA_0 + omw_3 * w_10;
            var a11_5 : f32 = a11_3 + w_10 * w_10;
            var b0_4 : f32 = b0_2 + omw_3 * alp_0[i_2];
            var b1_6 : f32 = b1_5 + w_10 * alp_0[i_2];
            i_2 = i_2 + u32(1);
            eBestC_0 = a00_4;
            eBestA_0 = a01_4;
            a11_3 = a11_5;
            b0_2 = b0_4;
            b1_5 = b1_6;
        }
        var det_3 : f32 = eBestC_0 * a11_3 - eBestA_0 * eBestA_0;
        if((det_3 > 9.9999997473787516e-05f))
        {
            var invD_1 : f32 = 1.0f / det_3;
            var _S140 : f32 = clamp((eBestC_0 * b1_5 - eBestA_0 * b0_2) * invD_1, 0.0f, 255.0f);
            ea0_3_0 = clamp((a11_3 * b0_2 - eBestA_0 * b1_5) * invD_1, 0.0f, 255.0f);
            ea1_3_0 = _S140;
        }
        else
        {
            ea0_3_0 = aMin_0;
            ea1_3_0 = aMax_0;
        }
    }
    else
    {
        ea0_3_0 = aMin_0;
        ea1_3_0 = aMax_0;
    }
    var _S141 : vec3<f32> = vec3<f32>(0.12156862765550613f);
    const _S142 : vec3<f32> = vec3<f32>(31.0f, 31.0f, 31.0f);
    var _S143 : vec3<u32> = vec3<u32>(clamp(floor(ep0_2_0 * _S141 + _S128), _S113, _S142));
    var _S144 : vec3<u32> = vec3<u32>(clamp(floor(ep1_2_0 * _S141 + _S128), _S113, _S142));
    var _S145 : vec3<u32> = vec3<u32>(u32(3));
    var _S146 : vec3<u32> = vec3<u32>(u32(2));
    var _S147 : vec3<f32> = vec3<f32>((((_S143 << (_S145))) | (((_S143 >> (_S146))))));
    var _S148 : vec3<f32> = vec3<f32>((((_S144 << (_S145))) | (((_S144 >> (_S146))))));
    var qa0_2 : u32 = u32(clamp(floor(ea0_3_0 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    var qa1_2 : u32 = u32(clamp(floor(ea1_3_0 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    var _S149 : f32 = f32((((qa0_2 << (u32(2)))) | (((qa0_2 >> (u32(4)))))));
    var _S150 : f32 = f32((((qa1_2 << (u32(2)))) | (((qa1_2 >> (u32(4)))))));
    i_2 = u32(0);
    totErr_2 = 0.0f;
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        eBestC_0 = 1.00000001504746622e+30f;
        bestC_0 = u32(0);
        qc_1 = u32(0);
        loop
        {
            if((qc_1 < u32(4)))
            {
            }
            else
            {
                break;
            }
            var w_11 : f32 = bcn_w2_0(qc_1);
            var diff_3 : vec3<f32> = (rgb_0[i_2] - floor((vec3<f32>((64.0f - w_11)) * _S147 + vec3<f32>(w_11) * _S148 + vec3<f32>(32.0f)) * vec3<f32>(0.015625f))) * wRgb_0;
            var err_4 : f32 = dot(diff_3, diff_3);
            if((err_4 < eBestC_0))
            {
                eBestC_0 = err_4;
                bestC_0 = qc_1;
            }
            qc_1 = qc_1 + u32(1);
        }
        idxC_0[i_2] = bestC_0;
        var totErr_5 : f32 = totErr_2 + eBestC_0;
        eBestA_0 = 1.00000001504746622e+30f;
        bestA_0 = u32(0);
        qa_0 = u32(0);
        loop
        {
            if((qa_0 < u32(8)))
            {
            }
            else
            {
                break;
            }
            var w_12 : f32 = bcn_w3_0(qa_0);
            var diff_4 : f32 = (alp_0[i_2] - floor(((64.0f - w_12) * _S149 + w_12 * _S150 + 32.0f) * 0.015625f)) * wAlp_0;
            var err_5 : f32 = diff_4 * diff_4;
            if((err_5 < eBestA_0))
            {
                eBestA_0 = err_5;
                bestA_0 = qa_0;
            }
            qa_0 = qa_0 + u32(1);
        }
        idxA_0[i_2] = bestA_0;
        var totErr_6 : f32 = totErr_5 + eBestA_0;
        i_2 = i_2 + u32(1);
        totErr_2 = totErr_6;
    }
    if(((idxC_0[i32(0)]) >= u32(2)))
    {
        i_2 = u32(0);
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            idxC_0[i_2] = u32(3) - idxC_0[i_2];
            i_2 = i_2 + u32(1);
        }
        q0_0 = _S144;
        q1_0 = _S143;
    }
    else
    {
        q0_0 = _S143;
        q1_0 = _S144;
    }
    if(((idxA_0[i32(0)]) >= u32(4)))
    {
        i_2 = u32(0);
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            idxA_0[i_2] = u32(7) - idxA_0[i_2];
            i_2 = i_2 + u32(1);
        }
        qa0_1 = qa1_2;
        qa1_1 = qa0_2;
    }
    else
    {
        qa0_1 = qa0_2;
        qa1_1 = qa1_2;
    }
    var outBits_2 : vec4<u32> = _S138;
    var pos_3 : u32 = u32(0);
    put_bits_0(&(outBits_2), &(pos_3), u32(16), u32(5));
    put_bits_0(&(outBits_2), &(pos_3), rot_0, u32(2));
    put_bits_0(&(outBits_2), &(pos_3), u32(0), u32(1));
    put_bits_0(&(outBits_2), &(pos_3), q0_0.x, u32(5));
    put_bits_0(&(outBits_2), &(pos_3), q1_0.x, u32(5));
    put_bits_0(&(outBits_2), &(pos_3), q0_0.y, u32(5));
    put_bits_0(&(outBits_2), &(pos_3), q1_0.y, u32(5));
    put_bits_0(&(outBits_2), &(pos_3), q0_0.z, u32(5));
    put_bits_0(&(outBits_2), &(pos_3), q1_0.z, u32(5));
    put_bits_0(&(outBits_2), &(pos_3), qa0_1, u32(6));
    put_bits_0(&(outBits_2), &(pos_3), qa1_1, u32(6));
    put_bits_0(&(outBits_2), &(pos_3), idxC_0[i32(0)], u32(1));
    i_2 = u32(1);
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_2), &(pos_3), idxC_0[i_2], u32(2));
        i_2 = i_2 + u32(1);
    }
    put_bits_0(&(outBits_2), &(pos_3), idxA_0[i32(0)], u32(2));
    i_2 = u32(1);
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_2), &(pos_3), idxA_0[i_2], u32(3));
        i_2 = i_2 + u32(1);
    }
    (*outM4a_0).bits_0 = outBits_2;
    (*outM4a_0).err_0 = totErr_2;
    var ep0_3_0 : vec3<f32>;
    var ep1_3_0 : vec3<f32>;
    if(_S121)
    {
        i_2 = u32(0);
        eBestC_0 = 0.0f;
        eBestA_0 = 0.0f;
        a11_3 = 0.0f;
        acc_2 = _S113;
        b1_2 = _S113;
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var w_13 : f32 = bcn_w3_0(u32(round(clamp(dot((rgb_0[i_2] - ep0_pca_0) * wRgb_0, dSpan_1) / dLen2_1, 0.0f, 1.0f) * 7.0f))) * 0.015625f;
            var omw_4 : f32 = 1.0f - w_13;
            var a00_5 : f32 = eBestC_0 + omw_4 * omw_4;
            var a01_5 : f32 = eBestA_0 + omw_4 * w_13;
            var a11_6 : f32 = a11_3 + w_13 * w_13;
            var b0_5 : vec3<f32> = acc_2 + vec3<f32>(omw_4) * rgb_0[i_2];
            var b1_7 : vec3<f32> = b1_2 + vec3<f32>(w_13) * rgb_0[i_2];
            i_2 = i_2 + u32(1);
            eBestC_0 = a00_5;
            eBestA_0 = a01_5;
            a11_3 = a11_6;
            acc_2 = b0_5;
            b1_2 = b1_7;
        }
        var det_4 : f32 = eBestC_0 * a11_3 - eBestA_0 * eBestA_0;
        if((det_4 > 9.9999997473787516e-05f))
        {
            var _S151 : vec3<f32> = vec3<f32>((1.0f / det_4));
            var _S152 : vec3<f32> = clamp((vec3<f32>(eBestC_0) * b1_2 - vec3<f32>(eBestA_0) * acc_2) * _S151, _S113, _S120);
            ep0_3_0 = clamp((vec3<f32>(a11_3) * acc_2 - vec3<f32>(eBestA_0) * b1_2) * _S151, _S113, _S120);
            ep1_3_0 = _S152;
        }
        else
        {
            ep0_3_0 = ep0_pca_0;
            ep1_3_0 = ep1_pca_0;
        }
    }
    else
    {
        ep0_3_0 = ep0_pca_0;
        ep1_3_0 = ep1_pca_0;
    }
    var _S153 : vec3<u32> = vec3<u32>(clamp(floor(ep0_3_0 * _S141 + _S128), _S113, _S142));
    var _S154 : vec3<u32> = vec3<u32>(clamp(floor(ep1_3_0 * _S141 + _S128), _S113, _S142));
    var _S155 : vec3<f32> = vec3<f32>((((_S153 << (_S145))) | (((_S153 >> (_S146))))));
    var _S156 : vec3<f32> = vec3<f32>((((_S154 << (_S145))) | (((_S154 >> (_S146))))));
    var qa0_3 : u32 = u32(clamp(floor(ea0_2_0 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    var qa1_3 : u32 = u32(clamp(floor(ea1_2_0 * 0.24705882370471954f + 0.5f), 0.0f, 63.0f));
    var _S157 : f32 = f32((((qa0_3 << (u32(2)))) | (((qa0_3 >> (u32(4)))))));
    var _S158 : f32 = f32((((qa1_3 << (u32(2)))) | (((qa1_3 >> (u32(4)))))));
    i_2 = u32(0);
    totErr_2 = 0.0f;
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        eBestC_0 = 1.00000001504746622e+30f;
        bestC_0 = u32(0);
        qc_1 = u32(0);
        loop
        {
            if((qc_1 < u32(8)))
            {
            }
            else
            {
                break;
            }
            var w_14 : f32 = bcn_w3_0(qc_1);
            var diff_5 : vec3<f32> = (rgb_0[i_2] - floor((vec3<f32>((64.0f - w_14)) * _S155 + vec3<f32>(w_14) * _S156 + vec3<f32>(32.0f)) * vec3<f32>(0.015625f))) * wRgb_0;
            var err_6 : f32 = dot(diff_5, diff_5);
            if((err_6 < eBestC_0))
            {
                eBestC_0 = err_6;
                bestC_0 = qc_1;
            }
            qc_1 = qc_1 + u32(1);
        }
        idxC_0[i_2] = bestC_0;
        var totErr_7 : f32 = totErr_2 + eBestC_0;
        eBestA_0 = 1.00000001504746622e+30f;
        bestA_0 = u32(0);
        qa_0 = u32(0);
        loop
        {
            if((qa_0 < u32(4)))
            {
            }
            else
            {
                break;
            }
            var w_15 : f32 = bcn_w2_0(qa_0);
            var diff_6 : f32 = (alp_0[i_2] - floor(((64.0f - w_15) * _S157 + w_15 * _S158 + 32.0f) * 0.015625f)) * wAlp_0;
            var err_7 : f32 = diff_6 * diff_6;
            if((err_7 < eBestA_0))
            {
                eBestA_0 = err_7;
                bestA_0 = qa_0;
            }
            qa_0 = qa_0 + u32(1);
        }
        idxA_0[i_2] = bestA_0;
        var totErr_8 : f32 = totErr_7 + eBestA_0;
        i_2 = i_2 + u32(1);
        totErr_2 = totErr_8;
    }
    if(((idxC_0[i32(0)]) >= u32(4)))
    {
        i_2 = u32(0);
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            idxC_0[i_2] = u32(7) - idxC_0[i_2];
            i_2 = i_2 + u32(1);
        }
        q0_0 = _S154;
        q1_0 = _S153;
    }
    else
    {
        q0_0 = _S153;
        q1_0 = _S154;
    }
    if(((idxA_0[i32(0)]) >= u32(2)))
    {
        i_2 = u32(0);
        loop
        {
            if((i_2 < u32(16)))
            {
            }
            else
            {
                break;
            }
            idxA_0[i_2] = u32(3) - idxA_0[i_2];
            i_2 = i_2 + u32(1);
        }
        qa0_1 = qa1_3;
        qa1_1 = qa0_3;
    }
    else
    {
        qa0_1 = qa0_3;
        qa1_1 = qa1_3;
    }
    var outBits_3 : vec4<u32> = _S138;
    var pos_4 : u32 = u32(0);
    put_bits_0(&(outBits_3), &(pos_4), u32(16), u32(5));
    put_bits_0(&(outBits_3), &(pos_4), rot_0, u32(2));
    put_bits_0(&(outBits_3), &(pos_4), u32(1), u32(1));
    put_bits_0(&(outBits_3), &(pos_4), q0_0.x, u32(5));
    put_bits_0(&(outBits_3), &(pos_4), q1_0.x, u32(5));
    put_bits_0(&(outBits_3), &(pos_4), q0_0.y, u32(5));
    put_bits_0(&(outBits_3), &(pos_4), q1_0.y, u32(5));
    put_bits_0(&(outBits_3), &(pos_4), q0_0.z, u32(5));
    put_bits_0(&(outBits_3), &(pos_4), q1_0.z, u32(5));
    put_bits_0(&(outBits_3), &(pos_4), qa0_1, u32(6));
    put_bits_0(&(outBits_3), &(pos_4), qa1_1, u32(6));
    put_bits_0(&(outBits_3), &(pos_4), idxA_0[i32(0)], u32(1));
    i_2 = u32(1);
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_3), &(pos_4), idxA_0[i_2], u32(2));
        i_2 = i_2 + u32(1);
    }
    put_bits_0(&(outBits_3), &(pos_4), idxC_0[i32(0)], u32(2));
    i_2 = u32(1);
    loop
    {
        if((i_2 < u32(16)))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_3), &(pos_4), idxC_0[i_2], u32(3));
        i_2 = i_2 + u32(1);
    }
    (*outM4b_0).bits_0 = outBits_3;
    (*outM4b_0).err_0 = totErr_2;
    return;
}

fn encode_bc7_rot_m5_m4_0( px_4 : ptr<function, array<vec4<f32>, i32(16)>>,  rot_1 : u32,  chW_2 : vec4<f32>,  best_0 : ptr<function, Bc7Cand_0>)
{
    var m5_0 : Bc7Cand_0;
    var m4a_0 : Bc7Cand_0;
    var m4b_0 : Bc7Cand_0;
    encode_bc7_rot_m5_m4_all_0(&((*px_4)), rot_1, chW_2, &(m5_0), &(m4a_0), &(m4b_0));
    if(((m5_0.err_0) < ((*best_0).err_0)))
    {
        (*best_0) = m5_0;
    }
    if(((m4a_0.err_0) < ((*best_0).err_0)))
    {
        (*best_0) = m4a_0;
    }
    if(((m4b_0.err_0) < ((*best_0).err_0)))
    {
        (*best_0) = m4b_0;
    }
    return;
}

fn encode_bc7_mode5_0( px_5 : ptr<function, array<vec4<f32>, i32(16)>>,  rot_2 : u32,  chW_3 : vec4<f32>) -> Bc7Cand_0
{
    var acc_4 : vec3<f32>;
    var bestC_1 : u32;
    var qc_2 : u32;
    var rgb_1 : array<vec3<f32>, i32(16)>;
    var alp_1 : array<f32, i32(16)>;
    var i_3 : u32;
    var wRgb_1 : vec3<f32>;
    var wAlp_1 : f32;
    if(rot_2 == u32(1))
    {
        var _S159 : vec3<f32> = vec3<f32>(chW_3.w, chW_3.y, chW_3.z);
        var _S160 : f32 = chW_3.x;
        i_3 = u32(0);
        loop
        {
            if((i_3 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var _S161 : u32 = i_3;
            rgb_1[i_3] = vec3<f32>((*px_5)[_S161].w, (*px_5)[_S161].y, (*px_5)[_S161].z);
            alp_1[i_3] = (*px_5)[_S161].x;
            i_3 = i_3 + u32(1);
        }
        wRgb_1 = _S159;
        wAlp_1 = _S160;
    }
    else
    {
        if(rot_2 == u32(2))
        {
            var _S162 : vec3<f32> = vec3<f32>(chW_3.x, chW_3.w, chW_3.z);
            var _S163 : f32 = chW_3.y;
            i_3 = u32(0);
            loop
            {
                if((i_3 < u32(16)))
                {
                }
                else
                {
                    break;
                }
                var _S164 : u32 = i_3;
                rgb_1[i_3] = vec3<f32>((*px_5)[_S164].x, (*px_5)[_S164].w, (*px_5)[_S164].z);
                alp_1[i_3] = (*px_5)[_S164].y;
                i_3 = i_3 + u32(1);
            }
            wRgb_1 = _S162;
            wAlp_1 = _S163;
        }
        else
        {
            var _S165 : vec3<f32> = vec3<f32>(chW_3.x, chW_3.y, chW_3.z);
            var _S166 : f32 = chW_3.w;
            i_3 = u32(0);
            loop
            {
                if((i_3 < u32(16)))
                {
                }
                else
                {
                    break;
                }
                var _S167 : u32 = i_3;
                rgb_1[i_3] = (*px_5)[_S167].xyz;
                alp_1[i_3] = (*px_5)[_S167].w;
                i_3 = i_3 + u32(1);
            }
            wRgb_1 = _S165;
            wAlp_1 = _S166;
        }
    }
    const _S168 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    var aMin_1 : f32 = 255.0f;
    var aMax_1 : f32 = 0.0f;
    i_3 = u32(0);
    var mu_6 : vec3<f32> = _S168;
    loop
    {
        if((i_3 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var mu_7 : vec3<f32> = mu_6 + rgb_1[i_3];
        var _S169 : f32 = min(aMin_1, alp_1[i_3]);
        var _S170 : f32 = max(aMax_1, alp_1[i_3]);
        var _S171 : u32 = i_3 + u32(1);
        aMin_1 = _S169;
        aMax_1 = _S170;
        i_3 = _S171;
        mu_6 = mu_7;
    }
    var mu_8 : vec3<f32> = mu_6 * vec3<f32>(0.0625f);
    var dSeedLen2_2 : f32 = 0.0f;
    var dSeed_2 : vec3<f32> = _S168;
    i_3 = u32(0);
    loop
    {
        if((i_3 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var d_4 : vec3<f32> = (rgb_1[i_3] - mu_8) * wRgb_1;
        var dl2_2 : f32 = dot(d_4, d_4);
        if((dl2_2 > dSeedLen2_2))
        {
            dSeedLen2_2 = dl2_2;
            dSeed_2 = d_4;
        }
        i_3 = i_3 + u32(1);
    }
    var dir_4 : vec3<f32>;
    if((dSeedLen2_2 > 9.99999997475242708e-07f))
    {
        dir_4 = dSeed_2 * vec3<f32>(inverseSqrt(dSeedLen2_2));
    }
    else
    {
        dir_4 = normalize(vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    var dir_5 : vec3<f32> = dir_4;
    var it_2 : u32 = u32(0);
    loop
    {
        if((it_2 < u32(3)))
        {
        }
        else
        {
            break;
        }
        i_3 = u32(0);
        acc_4 = _S168;
        loop
        {
            if((i_3 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var d_5 : vec3<f32> = (rgb_1[i_3] - mu_8) * wRgb_1;
            var acc_5 : vec3<f32> = acc_4 + d_5 * vec3<f32>(dot(d_5, dir_5));
            i_3 = i_3 + u32(1);
            acc_4 = acc_5;
        }
        var l2_2 : f32 = dot(acc_4, acc_4);
        if((l2_2 > 9.99999997475242708e-07f))
        {
            dir_5 = acc_4 * vec3<f32>(inverseSqrt(l2_2));
        }
        else
        {
            dir_5 = dir_4;
        }
        it_2 = it_2 + u32(1);
    }
    var tMin_2 : f32 = 1.0e+09f;
    var tMax_2 : f32 = -1.0e+09f;
    i_3 = u32(0);
    loop
    {
        if((i_3 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var t_5 : f32 = dot((rgb_1[i_3] - mu_8) * wRgb_1, dir_5);
        var _S172 : f32 = min(tMin_2, t_5);
        var _S173 : f32 = max(tMax_2, t_5);
        var _S174 : u32 = i_3 + u32(1);
        tMin_2 = _S172;
        tMax_2 = _S173;
        i_3 = _S174;
    }
    var invW_4 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f) / max(wRgb_1, vec3<f32>(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    const _S175 : vec3<f32> = vec3<f32>(255.0f, 255.0f, 255.0f);
    var ep0_2 : vec3<f32> = clamp(mu_8 + dir_5 * vec3<f32>(tMin_2) * invW_4, _S168, _S175);
    var ep1_2 : vec3<f32> = clamp(mu_8 + dir_5 * vec3<f32>(tMax_2) * invW_4, _S168, _S175);
    var dSpan_2 : vec3<f32> = (ep1_2 - ep0_2) * wRgb_1;
    var dLen2_2 : f32 = dot(dSpan_2, dSpan_2);
    var ep0_3 : vec3<f32>;
    var ep1_3 : vec3<f32>;
    var totErr_9 : f32;
    var eBestC_1 : f32;
    var eBestA_1 : f32;
    if((dLen2_2 > 9.9999997473787516e-05f))
    {
        i_3 = u32(0);
        totErr_9 = 0.0f;
        eBestC_1 = 0.0f;
        eBestA_1 = 0.0f;
        acc_4 = _S168;
        var b1_8 : vec3<f32> = _S168;
        loop
        {
            if((i_3 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var w_16 : f32 = bcn_w2_0(u32(round(clamp(dot((rgb_1[i_3] - ep0_2) * wRgb_1, dSpan_2) / dLen2_2, 0.0f, 1.0f) * 3.0f))) * 0.015625f;
            var omw_5 : f32 = 1.0f - w_16;
            var a00_6 : f32 = totErr_9 + omw_5 * omw_5;
            var a01_6 : f32 = eBestC_1 + omw_5 * w_16;
            var a11_7 : f32 = eBestA_1 + w_16 * w_16;
            var b0_6 : vec3<f32> = acc_4 + vec3<f32>(omw_5) * rgb_1[i_3];
            var b1_9 : vec3<f32> = b1_8 + vec3<f32>(w_16) * rgb_1[i_3];
            i_3 = i_3 + u32(1);
            totErr_9 = a00_6;
            eBestC_1 = a01_6;
            eBestA_1 = a11_7;
            acc_4 = b0_6;
            b1_8 = b1_9;
        }
        var det_5 : f32 = totErr_9 * eBestA_1 - eBestC_1 * eBestC_1;
        if((det_5 > 9.9999997473787516e-05f))
        {
            var _S176 : vec3<f32> = vec3<f32>((1.0f / det_5));
            var _S177 : vec3<f32> = clamp((vec3<f32>(totErr_9) * b1_8 - vec3<f32>(eBestC_1) * acc_4) * _S176, _S168, _S175);
            ep0_3 = clamp((vec3<f32>(eBestA_1) * acc_4 - vec3<f32>(eBestC_1) * b1_8) * _S176, _S168, _S175);
            ep1_3 = _S177;
        }
        else
        {
            ep0_3 = ep0_2;
            ep1_3 = ep1_2;
        }
    }
    else
    {
        ep0_3 = ep0_2;
        ep1_3 = ep1_2;
    }
    var aSpan_1 : f32 = aMax_1 - aMin_1;
    var ea0_0 : f32;
    var ea1_0 : f32;
    if((aSpan_1 > 0.0010000000474974513f))
    {
        var _S178 : f32 = 1.0f / aSpan_1;
        i_3 = u32(0);
        totErr_9 = 0.0f;
        eBestC_1 = 0.0f;
        eBestA_1 = 0.0f;
        var b0_7 : f32 = 0.0f;
        var b1_10 : f32 = 0.0f;
        loop
        {
            if((i_3 < u32(16)))
            {
            }
            else
            {
                break;
            }
            var w_17 : f32 = bcn_w2_0(u32(round(clamp((alp_1[i_3] - aMin_1) * _S178, 0.0f, 1.0f) * 3.0f))) * 0.015625f;
            var omw_6 : f32 = 1.0f - w_17;
            var a00_7 : f32 = totErr_9 + omw_6 * omw_6;
            var a01_7 : f32 = eBestC_1 + omw_6 * w_17;
            var a11_8 : f32 = eBestA_1 + w_17 * w_17;
            var b0_8 : f32 = b0_7 + omw_6 * alp_1[i_3];
            var b1_11 : f32 = b1_10 + w_17 * alp_1[i_3];
            i_3 = i_3 + u32(1);
            totErr_9 = a00_7;
            eBestC_1 = a01_7;
            eBestA_1 = a11_8;
            b0_7 = b0_8;
            b1_10 = b1_11;
        }
        var det_6 : f32 = totErr_9 * eBestA_1 - eBestC_1 * eBestC_1;
        if((det_6 > 9.9999997473787516e-05f))
        {
            var invD_2 : f32 = 1.0f / det_6;
            var _S179 : f32 = clamp((totErr_9 * b1_10 - eBestC_1 * b0_7) * invD_2, 0.0f, 255.0f);
            ea0_0 = clamp((eBestA_1 * b0_7 - eBestC_1 * b1_10) * invD_2, 0.0f, 255.0f);
            ea1_0 = _S179;
        }
        else
        {
            ea0_0 = aMin_1;
            ea1_0 = aMax_1;
        }
    }
    else
    {
        ea0_0 = aMin_1;
        ea1_0 = aMax_1;
    }
    var _S180 : vec3<f32> = vec3<f32>(0.49803921580314636f);
    var _S181 : vec3<f32> = vec3<f32>(0.5f);
    const _S182 : vec3<f32> = vec3<f32>(127.0f, 127.0f, 127.0f);
    var _S183 : vec3<u32> = vec3<u32>(clamp(floor(ep0_3 * _S180 + _S181), _S168, _S182));
    var _S184 : vec3<u32> = vec3<u32>(clamp(floor(ep1_3 * _S180 + _S181), _S168, _S182));
    var _S185 : vec3<u32> = vec3<u32>(u32(1));
    var _S186 : vec3<u32> = vec3<u32>(u32(6));
    var _S187 : vec3<f32> = vec3<f32>((((_S183 << (_S185))) | (((_S183 >> (_S186))))));
    var _S188 : vec3<f32> = vec3<f32>((((_S184 << (_S185))) | (((_S184 >> (_S186))))));
    var qa0_4 : u32 = u32(clamp(round(ea0_0), 0.0f, 255.0f));
    var qa1_4 : u32 = u32(clamp(round(ea1_0), 0.0f, 255.0f));
    var _S189 : f32 = f32(qa0_4);
    var _S190 : f32 = f32(qa1_4);
    var idxC_1 : array<u32, i32(16)>;
    var idxA_1 : array<u32, i32(16)>;
    i_3 = u32(0);
    totErr_9 = 0.0f;
    loop
    {
        if((i_3 < u32(16)))
        {
        }
        else
        {
            break;
        }
        eBestC_1 = 1.00000001504746622e+30f;
        bestC_1 = u32(0);
        qc_2 = u32(0);
        loop
        {
            if((qc_2 < u32(4)))
            {
            }
            else
            {
                break;
            }
            var w_18 : f32 = bcn_w2_0(qc_2);
            var diff_7 : vec3<f32> = (rgb_1[i_3] - floor((vec3<f32>((64.0f - w_18)) * _S187 + vec3<f32>(w_18) * _S188 + vec3<f32>(32.0f)) * vec3<f32>(0.015625f))) * wRgb_1;
            var err_8 : f32 = dot(diff_7, diff_7);
            if((err_8 < eBestC_1))
            {
                eBestC_1 = err_8;
                bestC_1 = qc_2;
            }
            qc_2 = qc_2 + u32(1);
        }
        idxC_1[i_3] = bestC_1;
        var totErr_10 : f32 = totErr_9 + eBestC_1;
        eBestA_1 = 1.00000001504746622e+30f;
        var bestA_1 : u32 = u32(0);
        var qa_1 : u32 = u32(0);
        loop
        {
            if((qa_1 < u32(4)))
            {
            }
            else
            {
                break;
            }
            var w_19 : f32 = bcn_w2_0(qa_1);
            var diff_8 : f32 = (alp_1[i_3] - floor(((64.0f - w_19) * _S189 + w_19 * _S190 + 32.0f) * 0.015625f)) * wAlp_1;
            var err_9 : f32 = diff_8 * diff_8;
            if((err_9 < eBestA_1))
            {
                eBestA_1 = err_9;
                bestA_1 = qa_1;
            }
            qa_1 = qa_1 + u32(1);
        }
        idxA_1[i_3] = bestA_1;
        var totErr_11 : f32 = totErr_10 + eBestA_1;
        i_3 = i_3 + u32(1);
        totErr_9 = totErr_11;
    }
    var q0_1 : vec3<u32>;
    var q1_1 : vec3<u32>;
    if(((idxC_1[i32(0)]) >= u32(2)))
    {
        i_3 = u32(0);
        loop
        {
            if((i_3 < u32(16)))
            {
            }
            else
            {
                break;
            }
            idxC_1[i_3] = u32(3) - idxC_1[i_3];
            i_3 = i_3 + u32(1);
        }
        q0_1 = _S184;
        q1_1 = _S183;
    }
    else
    {
        q0_1 = _S183;
        q1_1 = _S184;
    }
    if(((idxA_1[i32(0)]) >= u32(2)))
    {
        i_3 = u32(0);
        loop
        {
            if((i_3 < u32(16)))
            {
            }
            else
            {
                break;
            }
            idxA_1[i_3] = u32(3) - idxA_1[i_3];
            i_3 = i_3 + u32(1);
        }
        bestC_1 = qa1_4;
        qc_2 = qa0_4;
    }
    else
    {
        bestC_1 = qa0_4;
        qc_2 = qa1_4;
    }
    var outBits_4 : vec4<u32> = vec4<u32>(u32(0), u32(0), u32(0), u32(0));
    var pos_5 : u32 = u32(0);
    put_bits_0(&(outBits_4), &(pos_5), u32(32), u32(6));
    put_bits_0(&(outBits_4), &(pos_5), rot_2, u32(2));
    put_bits_0(&(outBits_4), &(pos_5), q0_1.x, u32(7));
    put_bits_0(&(outBits_4), &(pos_5), q1_1.x, u32(7));
    put_bits_0(&(outBits_4), &(pos_5), q0_1.y, u32(7));
    put_bits_0(&(outBits_4), &(pos_5), q1_1.y, u32(7));
    put_bits_0(&(outBits_4), &(pos_5), q0_1.z, u32(7));
    put_bits_0(&(outBits_4), &(pos_5), q1_1.z, u32(7));
    put_bits_0(&(outBits_4), &(pos_5), bestC_1, u32(8));
    put_bits_0(&(outBits_4), &(pos_5), qc_2, u32(8));
    put_bits_0(&(outBits_4), &(pos_5), idxC_1[i32(0)], u32(1));
    i_3 = u32(1);
    loop
    {
        if((i_3 < u32(16)))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_4), &(pos_5), idxC_1[i_3], u32(2));
        i_3 = i_3 + u32(1);
    }
    put_bits_0(&(outBits_4), &(pos_5), idxA_1[i32(0)], u32(1));
    i_3 = u32(1);
    loop
    {
        if((i_3 < u32(16)))
        {
        }
        else
        {
            break;
        }
        put_bits_0(&(outBits_4), &(pos_5), idxA_1[i_3], u32(2));
        i_3 = i_3 + u32(1);
    }
    var res_1 : Bc7Cand_0;
    res_1.bits_0 = outBits_4;
    res_1.err_0 = totErr_9;
    return res_1;
}

fn encode_bc4_channel_0( vals_0 : ptr<function, array<f32, i32(16)>>) -> vec2<u32>
{
    var vMin_0 : f32 = 255.0f;
    var vMax_0 : f32 = 0.0f;
    var i_4 : u32 = u32(0);
    loop
    {
        if((i_4 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var _S191 : f32 = min(vMin_0, (*vals_0)[i_4]);
        var _S192 : f32 = max(vMax_0, (*vals_0)[i_4]);
        var _S193 : u32 = i_4 + u32(1);
        vMin_0 = _S191;
        vMax_0 = _S192;
        i_4 = _S193;
    }
    var e0_0 : u32 = u32(clamp(round(vMax_0), 0.0f, 255.0f));
    var e1_0 : u32 = u32(clamp(round(vMin_0), 0.0f, 255.0f));
    if(e0_0 == e1_0)
    {
        return vec2<u32>((e0_0 | (((e1_0 << (u32(8)))))), u32(0));
    }
    var f0_0 : f32 = f32(e0_0);
    var f1_0 : f32 = f32(e1_0);
    var _S194 : array<f32, i32(8)> = array<f32, i32(8)>( f0_0, f1_0, floor((6.0f * f0_0 + f1_0 + 3.5f) / 7.0f), floor((5.0f * f0_0 + 2.0f * f1_0 + 3.5f) / 7.0f), floor((4.0f * f0_0 + 3.0f * f1_0 + 3.5f) / 7.0f), floor((3.0f * f0_0 + 4.0f * f1_0 + 3.5f) / 7.0f), floor((2.0f * f0_0 + 5.0f * f1_0 + 3.5f) / 7.0f), floor((f0_0 + 6.0f * f1_0 + 3.5f) / 7.0f) );
    var bits_1 : vec4<u32> = vec4<u32>(u32(0), u32(0), u32(0), u32(0));
    var pos_6 : u32 = u32(0);
    put_bits_0(&(bits_1), &(pos_6), e0_0, u32(8));
    put_bits_0(&(bits_1), &(pos_6), e1_0, u32(8));
    i_4 = u32(0);
    loop
    {
        if((i_4 < u32(16)))
        {
        }
        else
        {
            break;
        }
        var bestE_0 : f32 = 1.00000001504746622e+30f;
        var bestK_0 : u32 = u32(0);
        var k_1 : u32 = u32(0);
        loop
        {
            if((k_1 < u32(8)))
            {
            }
            else
            {
                break;
            }
            var d_6 : f32 = (*vals_0)[i_4] - _S194[k_1];
            var e_0 : f32 = d_6 * d_6;
            if((e_0 < bestE_0))
            {
                bestE_0 = e_0;
                bestK_0 = k_1;
            }
            k_1 = k_1 + u32(1);
        }
        put_bits_0(&(bits_1), &(pos_6), bestK_0, u32(3));
        i_4 = i_4 + u32(1);
    }
    return vec2<u32>(bits_1.x, bits_1.y);
}

@compute
@workgroup_size(8, 8, 1)
fn cs_encode_bcn_ext(@builtin(global_invocation_id) gid_4 : vec3<u32>)
{
    var srcW_1 : u32 = u_bcn_0.dims_0.x;
    var srcH_1 : u32 = u_bcn_0.dims_0.y;
    var _S195 : u32 = max(((srcH_1 + u32(3)) >> (u32(2))), u32(1));
    var _S196 : u32 = gid_4.x;
    var normalW_0 : bool;
    if((_S196 >= (max(((srcW_1 + u32(3)) >> (u32(2))), u32(1)))))
    {
        normalW_0 = true;
    }
    else
    {
        normalW_0 = ((gid_4.y) >= _S195);
    }
    if(normalW_0)
    {
        return;
    }
    var flags_0 : u32 = u_bcn_0.dims_0.w;
    var skipTex0_0 : bool = ((flags_0 & (u32(4)))) != u32(0);
    var skipTex1_0 : bool = ((flags_0 & (u32(8)))) != u32(0);
    if(skipTex0_0)
    {
        normalW_0 = skipTex1_0;
    }
    else
    {
        normalW_0 = false;
    }
    if(normalW_0)
    {
        return;
    }
    var _S197 : vec2<i32> = vec2<i32>(i32(srcW_1) - i32(1), i32(srcH_1) - i32(1));
    var _S198 : vec2<i32> = vec2<i32>(gid_4.xy * vec2<u32>(u32(4)));
    var outIdx_0 : u32 = gid_4.y * u_bcn_0.dims_0.z + _S196;
    var uniW_0 : bool = ((flags_0 & (u32(16)))) != u32(0);
    var doMode5Tex1_0 : bool = ((flags_0 & (u32(1)))) != u32(0);
    var doBc5Tex1_0 : bool = ((flags_0 & (u32(2)))) != u32(0);
    var tex0Mode5Alpha_0 : bool = ((flags_0 & (u32(32)))) != u32(0);
    var tex1AnisoAlign_0 : bool = ((flags_0 & (u32(64)))) != u32(0);
    var tex0AnisoAlign_0 : bool = ((flags_0 & (u32(128)))) != u32(0);
    var tex0ColorAlpha_0 : bool = ((flags_0 & (u32(4096)))) != u32(0);
    var dy_0 : u32;
    var dx_0 : u32;
    var wN_0 : vec4<f32>;
    if(!skipTex0_0)
    {
        var px0_0 : array<vec4<f32>, i32(16)>;
        dy_0 = u32(0);
        loop
        {
            if((dy_0 < u32(4)))
            {
            }
            else
            {
                break;
            }
            dx_0 = u32(0);
            loop
            {
                if((dx_0 < u32(4)))
                {
                }
                else
                {
                    break;
                }
                var _S199 : vec3<i32> = vec3<i32>(min(_S198 + vec2<i32>(i32(dx_0), i32(dy_0)), _S197), i32(0));
                px0_0[dy_0 * u32(4) + dx_0] = round(clamp((textureLoad((src0_0), ((_S199)).xy, ((_S199)).z)), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f)) * vec4<f32>(255.0f));
                dx_0 = dx_0 + u32(1);
            }
            dy_0 = dy_0 + u32(1);
        }
        if(tex0AnisoAlign_0)
        {
            aniso_sign_align_block_0(&(px0_0));
        }
        if(tex0Mode5Alpha_0)
        {
            if(uniW_0)
            {
                wN_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 4.0f);
            }
            else
            {
                wN_0 = vec4<f32>(1.0f, 1.25f, 0.85000002384185791f, 4.0f);
            }
        }
        else
        {
            if(uniW_0)
            {
                wN_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                wN_0 = vec4<f32>(1.0f, 1.25f, 0.85000002384185791f, 1.1499999761581421f);
            }
        }
        var _S200 : Bc7Cand_0 = encode_bc7_mode6_0(&(px0_0), wN_0);
        var c0_1 : Bc7Cand_0 = _S200;
        if(tex0ColorAlpha_0)
        {
            normalW_0 = !tex0Mode5Alpha_0;
        }
        else
        {
            normalW_0 = false;
        }
        if(normalW_0)
        {
            normalW_0 = !tex0AnisoAlign_0;
        }
        else
        {
            normalW_0 = false;
        }
        if(normalW_0)
        {
            encode_bc7_rot_m5_m4_0(&(px0_0), u32(0), wN_0, &(c0_1));
        }
        else
        {
            if(tex0Mode5Alpha_0)
            {
                var m5a_0 : Bc7Cand_0 = encode_bc7_mode5_0(&(px0_0), u32(0), wN_0);
                if(((m5a_0.err_0) < (c0_1.err_0)))
                {
                    c0_1 = m5a_0;
                }
            }
        }
        bcOut0_0[outIdx_0] = c0_1.bits_0;
    }
    if(!skipTex1_0)
    {
        var px1_0 : array<vec4<f32>, i32(16)>;
        dy_0 = u32(0);
        loop
        {
            if((dy_0 < u32(4)))
            {
            }
            else
            {
                break;
            }
            dx_0 = u32(0);
            loop
            {
                if((dx_0 < u32(4)))
                {
                }
                else
                {
                    break;
                }
                var _S201 : vec3<i32> = vec3<i32>(min(_S198 + vec2<i32>(i32(dx_0), i32(dy_0)), _S197), i32(0));
                px1_0[dy_0 * u32(4) + dx_0] = round(clamp((textureLoad((src1_0), ((_S201)).xy, ((_S201)).z)), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f)) * vec4<f32>(255.0f));
                dx_0 = dx_0 + u32(1);
            }
            dy_0 = dy_0 + u32(1);
        }
        if(tex1AnisoAlign_0)
        {
            aniso_sign_align_block_0(&(px1_0));
        }
        if(doBc5Tex1_0)
        {
            var nx_0 : array<f32, i32(16)>;
            var ny_0 : array<f32, i32(16)>;
            dx_0 = u32(0);
            loop
            {
                if((dx_0 < u32(16)))
                {
                }
                else
                {
                    break;
                }
                var _S202 : u32 = dx_0;
                nx_0[dx_0] = px1_0[_S202].x;
                ny_0[dx_0] = px1_0[_S202].y;
                dx_0 = dx_0 + u32(1);
            }
            var rBlk_0 : vec2<u32> = encode_bc4_channel_0(&(nx_0));
            var gBlk_0 : vec2<u32> = encode_bc4_channel_0(&(ny_0));
            bcOut1_0[outIdx_0] = vec4<u32>(rBlk_0.x, rBlk_0.y, gBlk_0.x, gBlk_0.y);
        }
        else
        {
            if(((flags_0 & (u32(256)))) != u32(0))
            {
                normalW_0 = !uniW_0;
            }
            else
            {
                normalW_0 = false;
            }
            if(normalW_0)
            {
                normalW_0 = !tex1AnisoAlign_0;
            }
            else
            {
                normalW_0 = false;
            }
            if(uniW_0)
            {
                wN_0 = vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f);
            }
            else
            {
                if(normalW_0)
                {
                    wN_0 = vec4<f32>(2.7999999523162842f, 2.7999999523162842f, 0.75f, 0.89999997615814209f);
                }
                else
                {
                    wN_0 = vec4<f32>(1.4500000476837158f, 1.4500000476837158f, 1.0f, 0.85000002384185791f);
                }
            }
            var _S203 : Bc7Cand_0 = encode_bc7_mode6_0(&(px1_0), wN_0);
            var best1_0 : Bc7Cand_0 = _S203;
            if(doMode5Tex1_0)
            {
                if(normalW_0)
                {
                    dx_0 = u32(1);
                    loop
                    {
                        if((dx_0 <= u32(2)))
                        {
                        }
                        else
                        {
                            break;
                        }
                        encode_bc7_rot_m5_m4_0(&(px1_0), dx_0, wN_0, &(best1_0));
                        dx_0 = dx_0 + u32(1);
                    }
                }
                else
                {
                    dx_0 = u32(1);
                    loop
                    {
                        if((dx_0 <= u32(2)))
                        {
                        }
                        else
                        {
                            break;
                        }
                        var m5_1 : Bc7Cand_0 = encode_bc7_mode5_0(&(px1_0), dx_0, wN_0);
                        if(((m5_1.err_0) < (best1_0.err_0)))
                        {
                            best1_0 = m5_1;
                        }
                        dx_0 = dx_0 + u32(1);
                    }
                }
            }
            bcOut1_0[outIdx_0] = best1_0.bits_0;
        }
    }
    return;
}

