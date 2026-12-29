struct SpotMipSubCfg_std140_0
{
    @align(16) p0_0 : vec4<u32>,
    @align(16) p1_0 : vec4<u32>,
};

@binding(0) @group(0) var<uniform> u_sm_0 : SpotMipSubCfg_std140_0;
@binding(1) @group(0) var smSrc0_0 : texture_2d<f32>;

@binding(2) @group(0) var smSrc1_0 : texture_2d<f32>;

@binding(3) @group(0) var smDst0_0 : texture_storage_2d<rgba8unorm, write>;

@binding(4) @group(0) var smDst1_0 : texture_storage_2d<rgba8unorm, write>;

fn srgb_to_linear_0( s_in_0 : vec3<f32>) -> vec3<f32>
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

fn sm_unpack_n_range_0( nxy_u_0 : vec2<f32>,  nr_0 : f32) -> vec3<f32>
{
    var nxy_0 : vec2<f32> = (nxy_u_0 * vec2<f32>(2.0f) - vec2<f32>(1.0f)) * vec2<f32>(nr_0);
    return normalize(vec3<f32>(nxy_0, sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0099999997764825821f))));
}

fn linear_to_srgb_0( c_in_0 : vec3<f32>) -> vec3<f32>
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

fn clamp_normal_disk_0( nxy_in_0 : vec2<f32>,  lim_0 : f32) -> vec2<f32>
{
    var l_0 : f32 = length(nxy_in_0);
    var _S7 : vec2<f32>;
    if((l_0 > lim_0))
    {
        _S7 = nxy_in_0 * vec2<f32>((lim_0 / max(l_0, 1.00000001168609742e-07f)));
    }
    else
    {
        _S7 = nxy_in_0;
    }
    return _S7;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_spot_mip_subrect(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var dstH_0 : u32 = u_sm_0.p0_0.y;
    var _S8 : u32 = gid_0.x;
    var _S9 : bool;
    if((_S8 >= (u_sm_0.p0_0.x)))
    {
        _S9 = true;
    }
    else
    {
        _S9 = ((gid_0.y) >= dstH_0);
    }
    if(_S9)
    {
        return;
    }
    var _S10 : u32 = max(u_sm_0.p1_0.x, u32(1));
    var _S11 : u32 = max(u_sm_0.p1_0.y, u32(1));
    var _S12 : u32 = max((_S10 >> (u32(1))), u32(1));
    var _S13 : u32 = max((_S11 >> (u32(1))), u32(1));
    var gx_0 : u32 = (((u_sm_0.p0_0.z) >> (u32(1)))) + _S8;
    var _S14 : u32 = gid_0.y;
    var gy_0 : u32 = (((u_sm_0.p0_0.w) >> (u32(1)))) + _S14;
    var linearAlb_0 : bool = (((u_sm_0.p1_0.z) & (u32(1)))) != u32(0);
    var nrRaw_0 : f32;
    if((u_sm_0.p1_0.w) != u32(0))
    {
        nrRaw_0 = (bitcast<f32>((u_sm_0.p1_0.w)));
    }
    else
    {
        nrRaw_0 = 1.0f;
    }
    var nr_1 : f32;
    if((nrRaw_0 > 0.0f))
    {
        nr_1 = clamp(nrRaw_0, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_1 = 1.0f;
    }
    var tie_0 : f32;
    if(((((gx_0 ^ (gy_0))) & (u32(1)))) == u32(0))
    {
        tie_0 = 0.00049019610742107034f;
    }
    else
    {
        tie_0 = -0.00049019610742107034f;
    }
    const _S15 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    if(_S10 == (_S12 * u32(2)))
    {
        _S9 = _S11 == (_S13 * u32(2));
    }
    else
    {
        _S9 = false;
    }
    var r_avg_0 : f32;
    var ao_avg_0 : f32;
    var h_avg_0 : f32;
    var alb_out_0 : vec3<f32>;
    var alb_acc_0 : vec3<f32>;
    var avg_N_0 : vec3<f32>;
    if(_S9)
    {
        var maxC_0 : vec2<i32> = vec2<i32>(i32(_S10) - i32(1), i32(_S11) - i32(1));
        var b_0 : vec2<i32> = vec2<i32>(i32(u_sm_0.p0_0.z + _S8 * u32(2)), i32(u_sm_0.p0_0.w + _S14 * u32(2)));
        var _S16 : vec3<i32> = vec3<i32>(min(b_0, maxC_0), i32(0));
        var a00_0 : vec4<f32> = (textureLoad((smSrc0_0), ((_S16)).xy, ((_S16)).z));
        var _S17 : vec3<i32> = vec3<i32>(min(b_0 + vec2<i32>(i32(1), i32(0)), maxC_0), i32(0));
        var a10_0 : vec4<f32> = (textureLoad((smSrc0_0), ((_S17)).xy, ((_S17)).z));
        var _S18 : vec3<i32> = vec3<i32>(min(b_0 + vec2<i32>(i32(0), i32(1)), maxC_0), i32(0));
        var a01_0 : vec4<f32> = (textureLoad((smSrc0_0), ((_S18)).xy, ((_S18)).z));
        var _S19 : vec3<i32> = vec3<i32>(min(b_0 + vec2<i32>(i32(1), i32(1)), maxC_0), i32(0));
        var a11_0 : vec4<f32> = (textureLoad((smSrc0_0), ((_S19)).xy, ((_S19)).z));
        var n00_0 : vec4<f32> = (textureLoad((smSrc1_0), ((_S16)).xy, ((_S16)).z));
        var n10_0 : vec4<f32> = (textureLoad((smSrc1_0), ((_S17)).xy, ((_S17)).z));
        var n01_0 : vec4<f32> = (textureLoad((smSrc1_0), ((_S18)).xy, ((_S18)).z));
        var n11_0 : vec4<f32> = (textureLoad((smSrc1_0), ((_S19)).xy, ((_S19)).z));
        if(linearAlb_0)
        {
            alb_acc_0 = vec3<f32>(0.25f) * (a00_0.xyz + a10_0.xyz + a01_0.xyz + a11_0.xyz);
        }
        else
        {
            alb_acc_0 = vec3<f32>(0.25f) * (srgb_to_linear_0(a00_0.xyz) + srgb_to_linear_0(a10_0.xyz) + srgb_to_linear_0(a01_0.xyz) + srgb_to_linear_0(a11_0.xyz));
        }
        var _S20 : f32 = 0.25f * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);
        var _S21 : f32 = 0.25f * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
        var _S22 : f32 = 0.25f * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);
        avg_N_0 = vec3<f32>(0.25f) * (sm_unpack_n_range_0(n00_0.xy, nr_1) + sm_unpack_n_range_0(n10_0.xy, nr_1) + sm_unpack_n_range_0(n01_0.xy, nr_1) + sm_unpack_n_range_0(n11_0.xy, nr_1));
        r_avg_0 = _S20;
        ao_avg_0 = _S21;
        h_avg_0 = _S22;
    }
    else
    {
        var _S23 : f32 = f32(_S10);
        var _S24 : f32 = f32(_S12);
        var aX_0 : f32 = f32(gx_0) * _S23 / _S24;
        var bX_0 : f32 = f32(gx_0 + u32(1)) * _S23 / _S24;
        var _S25 : f32 = f32(_S11);
        var _S26 : f32 = f32(_S13);
        var aY_0 : f32 = f32(gy_0) * _S25 / _S26;
        var bY_0 : f32 = f32(gy_0 + u32(1)) * _S25 / _S26;
        var x0_0 : i32 = i32(floor(aX_0));
        var _S27 : i32 = min(min(i32(ceil(bX_0)) - i32(1), i32(_S10) - i32(1)), x0_0 + i32(3));
        var y0_0 : i32 = i32(floor(aY_0));
        var _S28 : i32 = min(min(i32(ceil(bY_0)) - i32(1), i32(_S11) - i32(1)), y0_0 + i32(3));
        var iy_0 : i32 = y0_0;
        alb_out_0 = _S15;
        var avg_N_1 : vec3<f32> = _S15;
        var r_avg_1 : f32 = 0.0f;
        var ao_avg_1 : f32 = 0.0f;
        var h_avg_1 : f32 = 0.0f;
        var wSum_0 : f32 = 0.0f;
        loop
        {
            if((iy_0 <= _S28))
            {
            }
            else
            {
                break;
            }
            var _S29 : i32 = iy_0 + i32(1);
            var _S30 : f32 = max(min(f32(_S29), bY_0) - max(f32(iy_0), aY_0), 0.0f);
            var wSum_1 : f32;
            if((_S30 <= 9.99999997475242708e-07f))
            {
                alb_acc_0 = alb_out_0;
                avg_N_0 = avg_N_1;
                r_avg_0 = r_avg_1;
                ao_avg_0 = ao_avg_1;
                h_avg_0 = h_avg_1;
                wSum_1 = wSum_0;
                iy_0 = _S29;
                alb_out_0 = alb_acc_0;
                avg_N_1 = avg_N_0;
                r_avg_1 = r_avg_0;
                ao_avg_1 = ao_avg_0;
                h_avg_1 = h_avg_0;
                wSum_0 = wSum_1;
                continue;
            }
            var ix_0 : i32 = x0_0;
            alb_acc_0 = alb_out_0;
            avg_N_0 = avg_N_1;
            r_avg_0 = r_avg_1;
            ao_avg_0 = ao_avg_1;
            h_avg_0 = h_avg_1;
            wSum_1 = wSum_0;
            loop
            {
                if((ix_0 <= _S27))
                {
                }
                else
                {
                    break;
                }
                var _S31 : i32 = ix_0 + i32(1);
                var _S32 : f32 = max(min(f32(_S31), bX_0) - max(f32(ix_0), aX_0), 0.0f);
                if((_S32 <= 9.99999997475242708e-07f))
                {
                    ix_0 = _S31;
                    continue;
                }
                var w_0 : f32 = _S32 * _S30;
                var _S33 : vec3<i32> = vec3<i32>(ix_0, iy_0, i32(0));
                var aT_0 : vec4<f32> = (textureLoad((smSrc0_0), ((_S33)).xy, ((_S33)).z));
                var nT_0 : vec4<f32> = (textureLoad((smSrc1_0), ((_S33)).xy, ((_S33)).z));
                var _S34 : vec3<f32>;
                if(linearAlb_0)
                {
                    _S34 = aT_0.xyz;
                }
                else
                {
                    _S34 = srgb_to_linear_0(aT_0.xyz);
                }
                var _S35 : vec3<f32> = vec3<f32>(w_0);
                var avg_N_2 : vec3<f32> = avg_N_0 + _S35 * sm_unpack_n_range_0(nT_0.xy, nr_1);
                var r_avg_2 : f32 = r_avg_0 + w_0 * aT_0.w;
                var ao_avg_2 : f32 = ao_avg_0 + w_0 * nT_0.z;
                var h_avg_2 : f32 = h_avg_0 + w_0 * nT_0.w;
                var wSum_2 : f32 = wSum_1 + w_0;
                alb_acc_0 = alb_acc_0 + _S35 * _S34;
                avg_N_0 = avg_N_2;
                r_avg_0 = r_avg_2;
                ao_avg_0 = ao_avg_2;
                h_avg_0 = h_avg_2;
                wSum_1 = wSum_2;
                ix_0 = _S31;
            }
            iy_0 = _S29;
            alb_out_0 = alb_acc_0;
            avg_N_1 = avg_N_0;
            r_avg_1 = r_avg_0;
            ao_avg_1 = ao_avg_0;
            h_avg_1 = h_avg_0;
            wSum_0 = wSum_1;
        }
        var invW_0 : f32 = 1.0f / max(wSum_0, 9.99999997475242708e-07f);
        var _S36 : vec3<f32> = vec3<f32>(invW_0);
        var avg_N_3 : vec3<f32> = avg_N_1 * _S36;
        var r_avg_3 : f32 = r_avg_1 * invW_0;
        var ao_avg_3 : f32 = ao_avg_1 * invW_0;
        var h_avg_3 : f32 = h_avg_1 * invW_0;
        alb_acc_0 = alb_out_0 * _S36;
        avg_N_0 = avg_N_3;
        r_avg_0 = r_avg_3;
        ao_avg_0 = ao_avg_3;
        h_avg_0 = h_avg_3;
    }
    if(linearAlb_0)
    {
        alb_out_0 = clamp(alb_acc_0 + vec3<f32>(tie_0, tie_0, tie_0), _S15, vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    else
    {
        alb_out_0 = linear_to_srgb_0(alb_acc_0);
    }
    var len_N_0 : f32 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);
    var nxy_c_0 : vec2<f32> = clamp_normal_disk_0((avg_N_0 / vec3<f32>(len_N_0)).xy, 0.95999997854232788f);
    var nxy_out_0 : vec2<f32>;
    if((nr_1 < 0.99989998340606689f))
    {
        nxy_out_0 = clamp(nxy_c_0 / vec2<f32>(nr_1), vec2<f32>(-1.0f, -1.0f), vec2<f32>(1.0f, 1.0f));
    }
    else
    {
        nxy_out_0 = nxy_c_0;
    }
    var _S37 : vec2<u32> = gid_0.xy;
    textureStore((smDst0_0), (_S37), (vec4<f32>(alb_out_0, clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 4.10062511946307495e-06f, 0.92236828804016113f), 0.25f), 0.045000001788139343f, 0.98000001907348633f))));
    textureStore((smDst1_0), (_S37), (vec4<f32>(0.5f + 0.5f * nxy_out_0.x, 0.5f + 0.5f * nxy_out_0.y, ao_avg_0, h_avg_0)));
    return;
}

