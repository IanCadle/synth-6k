struct PtCfg_std140_0
{
    @align(16) dims_0 : vec4<u32>,
    @align(16) flags_0 : vec4<u32>,
};

@binding(0) @group(0) var<uniform> u_pt_0 : PtCfg_std140_0;
@binding(1) @group(0) var ptSrc_0 : texture_2d<f32>;

@binding(2) @group(0) var ptDst_0 : texture_storage_2d<rgba8unorm, write>;

fn pmod_i32_0( v_0 : i32,  p_0 : i32) -> i32
{
    var r_0 : i32 = v_0 % p_0;
    var _S1 : i32;
    if((r_0 < i32(0)))
    {
        _S1 = r_0 + p_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

fn srgb_to_linear_0( s_in_0 : vec3<f32>) -> vec3<f32>
{
    var s_0 : vec3<f32> = clamp(s_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_0 : vec3<f32> = pow(max((s_0 + vec3<f32>(0.054999999701976776f)) / vec3<f32>(1.0549999475479126f), vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    var lo_0 : vec3<f32> = s_0 / vec3<f32>(12.920000076293945f);
    var _S2 : f32;
    if(((s_0.x) <= 0.040449999272823334f))
    {
        _S2 = lo_0.x;
    }
    else
    {
        _S2 = hi_0.x;
    }
    var _S3 : f32;
    if(((s_0.y) <= 0.040449999272823334f))
    {
        _S3 = lo_0.y;
    }
    else
    {
        _S3 = hi_0.y;
    }
    var _S4 : f32;
    if(((s_0.z) <= 0.040449999272823334f))
    {
        _S4 = lo_0.z;
    }
    else
    {
        _S4 = hi_0.z;
    }
    return vec3<f32>(_S2, _S3, _S4);
}

fn pt_load_0( p_1 : vec2<i32>,  srcDim_0 : vec2<i32>,  wrap_0 : bool,  decSrgb_0 : bool) -> vec4<f32>
{
    var c_0 : vec2<i32>;
    if(wrap_0)
    {
        var _S5 : i32 = pmod_i32_0(p_1.x, srcDim_0.x);
        var _S6 : i32 = pmod_i32_0(p_1.y, srcDim_0.y);
        c_0 = vec2<i32>(_S5, _S6);
    }
    else
    {
        c_0 = clamp(p_1, vec2<i32>(i32(0), i32(0)), srcDim_0 - vec2<i32>(i32(1), i32(1)));
    }
    var _S7 : vec3<i32> = vec3<i32>(c_0, i32(0));
    var v_1 : vec4<f32> = (textureLoad((ptSrc_0), ((_S7)).xy, ((_S7)).z));
    if(decSrgb_0)
    {
        return vec4<f32>(srgb_to_linear_0(v_1.xyz), v_1.w);
    }
    return v_1;
}

fn linear_to_srgb_0( c_in_0 : vec3<f32>) -> vec3<f32>
{
    var c_1 : vec3<f32> = clamp(c_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_1 : vec3<f32> = vec3<f32>(1.0549999475479126f) * pow(max(c_1, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - vec3<f32>(0.054999999701976776f);
    var lo_1 : vec3<f32> = c_1 * vec3<f32>(12.920000076293945f);
    var _S8 : f32;
    if(((c_1.x) <= 0.0031308000907301903f))
    {
        _S8 = lo_1.x;
    }
    else
    {
        _S8 = hi_1.x;
    }
    var _S9 : f32;
    if(((c_1.y) <= 0.0031308000907301903f))
    {
        _S9 = lo_1.y;
    }
    else
    {
        _S9 = hi_1.y;
    }
    var _S10 : f32;
    if(((c_1.z) <= 0.0031308000907301903f))
    {
        _S10 = lo_1.z;
    }
    else
    {
        _S10 = hi_1.z;
    }
    return vec3<f32>(_S8, _S9, _S10);
}

@compute
@workgroup_size(8, 8, 1)
fn cs_pt_resample(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var dstW_0 : u32 = u_pt_0.dims_0.x;
    var dstH_0 : u32 = u_pt_0.dims_0.y;
    var _S11 : bool;
    if(((gid_0.x) >= dstW_0))
    {
        _S11 = true;
    }
    else
    {
        _S11 = ((gid_0.y) >= dstH_0);
    }
    if(_S11)
    {
        return;
    }
    var srcW_0 : u32 = u_pt_0.dims_0.z;
    var srcH_0 : u32 = u_pt_0.dims_0.w;
    var dstSrgb_0 : bool = (u_pt_0.flags_0.x) != u32(0);
    var wrap_1 : bool = (u_pt_0.flags_0.y) != u32(0);
    var srcDec_0 : bool = (u_pt_0.flags_0.z) != u32(0);
    if(dstW_0 == srcW_0)
    {
        _S11 = dstH_0 == srcH_0;
    }
    else
    {
        _S11 = false;
    }
    if(_S11)
    {
        _S11 = srcDec_0 == dstSrgb_0;
    }
    else
    {
        _S11 = false;
    }
    if(_S11)
    {
        var _S12 : vec2<u32> = gid_0.xy;
        var _S13 : vec3<i32> = vec3<i32>(vec2<i32>(_S12), i32(0));
        textureStore((ptDst_0), (_S12), (clamp((textureLoad((ptSrc_0), ((_S13)).xy, ((_S13)).z)), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f))));
        return;
    }
    var srcDim_1 : vec2<i32> = vec2<i32>(i32(srcW_0), i32(srcH_0));
    var _S14 : vec2<u32> = gid_0.xy;
    var _S15 : vec2<f32> = vec2<f32>(0.5f);
    var sp_0 : vec2<f32> = (vec2<f32>(_S14) + _S15) / vec2<f32>(f32(dstW_0), f32(dstH_0)) * vec2<f32>(f32(srcW_0), f32(srcH_0)) - _S15;
    var _S16 : vec2<f32> = floor(sp_0);
    var _S17 : vec2<i32> = vec2<i32>(_S16);
    var f_0 : vec2<f32> = sp_0 - _S16;
    var c00_0 : vec4<f32> = pt_load_0(_S17, srcDim_1, wrap_1, srcDec_0);
    var c10_0 : vec4<f32> = pt_load_0(_S17 + vec2<i32>(i32(1), i32(0)), srcDim_1, wrap_1, srcDec_0);
    var c01_0 : vec4<f32> = pt_load_0(_S17 + vec2<i32>(i32(0), i32(1)), srcDim_1, wrap_1, srcDec_0);
    var c11_0 : vec4<f32> = pt_load_0(_S17 + vec2<i32>(i32(1), i32(1)), srcDim_1, wrap_1, srcDec_0);
    var _S18 : vec4<f32> = vec4<f32>(f_0.x);
    var blended_0 : vec4<f32> = mix(mix(c00_0, c10_0, _S18), mix(c01_0, c11_0, _S18), vec4<f32>(f_0.y));
    var rgbOut_0 : vec3<f32>;
    if(dstSrgb_0)
    {
        rgbOut_0 = linear_to_srgb_0(blended_0.xyz);
    }
    else
    {
        rgbOut_0 = blended_0.xyz;
    }
    textureStore((ptDst_0), (_S14), (clamp(vec4<f32>(rgbOut_0, blended_0.w), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f))));
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_pt_mip(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var dstW_1 : u32 = u_pt_0.dims_0.x;
    var dstH_1 : u32 = u_pt_0.dims_0.y;
    var _S19 : u32 = gid_1.x;
    var _S20 : bool;
    if((_S19 >= dstW_1))
    {
        _S20 = true;
    }
    else
    {
        _S20 = ((gid_1.y) >= dstH_1);
    }
    if(_S20)
    {
        return;
    }
    var srcW_1 : u32 = u_pt_0.dims_0.z;
    var srcH_1 : u32 = u_pt_0.dims_0.w;
    var _S21 : i32 = i32(srcW_1);
    var _S22 : i32 = i32(srcH_1);
    var srcDim_2 : vec2<i32> = vec2<i32>(_S21, _S22);
    var srgb_0 : bool = (u_pt_0.flags_0.x) != u32(0);
    if(srcW_1 == (dstW_1 * u32(2)))
    {
        _S20 = srcH_1 == (dstH_1 * u32(2));
    }
    else
    {
        _S20 = false;
    }
    var avg_0 : vec4<f32>;
    if(_S20)
    {
        var _S23 : vec2<i32> = vec2<i32>(gid_1.xy * vec2<u32>(u32(2)));
        var c00_1 : vec4<f32> = pt_load_0(_S23, srcDim_2, false, srgb_0);
        var c10_1 : vec4<f32> = pt_load_0(_S23 + vec2<i32>(i32(1), i32(0)), srcDim_2, false, srgb_0);
        var c01_1 : vec4<f32> = pt_load_0(_S23 + vec2<i32>(i32(0), i32(1)), srcDim_2, false, srgb_0);
        var c11_1 : vec4<f32> = pt_load_0(_S23 + vec2<i32>(i32(1), i32(1)), srcDim_2, false, srgb_0);
        avg_0 = vec4<f32>(0.25f) * (c00_1 + c10_1 + c01_1 + c11_1);
    }
    else
    {
        var _S24 : f32 = f32(srcW_1);
        var _S25 : f32 = f32(dstW_1);
        var aX_0 : f32 = f32(_S19) * _S24 / _S25;
        var bX_0 : f32 = f32(_S19 + u32(1)) * _S24 / _S25;
        var _S26 : u32 = gid_1.y;
        var _S27 : f32 = f32(srcH_1);
        var _S28 : f32 = f32(dstH_1);
        var aY_0 : f32 = f32(_S26) * _S27 / _S28;
        var bY_0 : f32 = f32(_S26 + u32(1)) * _S27 / _S28;
        var x0_0 : i32 = i32(floor(aX_0));
        var _S29 : i32 = min(min(i32(ceil(bX_0)) - i32(1), _S21 - i32(1)), x0_0 + i32(3));
        var y0_0 : i32 = i32(floor(aY_0));
        var _S30 : i32 = min(min(i32(ceil(bY_0)) - i32(1), _S22 - i32(1)), y0_0 + i32(3));
        const _S31 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
        var iy_0 : i32 = y0_0;
        avg_0 = _S31;
        var wSum_0 : f32 = 0.0f;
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
            var acc_0 : vec4<f32>;
            var wSum_1 : f32;
            if((_S33 <= 9.99999997475242708e-07f))
            {
                acc_0 = avg_0;
                wSum_1 = wSum_0;
                iy_0 = _S32;
                avg_0 = acc_0;
                wSum_0 = wSum_1;
                continue;
            }
            var ix_0 : i32 = x0_0;
            acc_0 = avg_0;
            wSum_1 = wSum_0;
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
                var w_0 : f32 = _S35 * _S33;
                var _S36 : vec4<f32> = pt_load_0(vec2<i32>(ix_0, iy_0), srcDim_2, false, srgb_0);
                var wSum_2 : f32 = wSum_1 + w_0;
                acc_0 = acc_0 + vec4<f32>(w_0) * _S36;
                wSum_1 = wSum_2;
                ix_0 = _S34;
            }
            iy_0 = _S32;
            avg_0 = acc_0;
            wSum_0 = wSum_1;
        }
        avg_0 = avg_0 / vec4<f32>(max(wSum_0, 9.99999997475242708e-07f));
    }
    var rgbOut_1 : vec3<f32>;
    if(srgb_0)
    {
        rgbOut_1 = linear_to_srgb_0(avg_0.xyz);
    }
    else
    {
        rgbOut_1 = avg_0.xyz;
    }
    textureStore((ptDst_0), (gid_1.xy), (clamp(vec4<f32>(rgbOut_1, avg_0.w), vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f), vec4<f32>(1.0f, 1.0f, 1.0f, 1.0f))));
    return;
}

