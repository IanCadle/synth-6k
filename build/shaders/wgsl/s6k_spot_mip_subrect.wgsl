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

fn sm_unpack_n_0( nxy_u_0 : vec2<f32>) -> vec3<f32>
{
    var nxy_0 : vec2<f32> = nxy_u_0 * vec2<f32>(2.0f) - vec2<f32>(1.0f);
    return normalize(vec3<f32>(nxy_0, sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0024999999441206455f))));
}

fn clamp_normal_disk_0( nxy_in_0 : vec2<f32>,  lim_0 : f32) -> vec2<f32>
{
    var l_0 : f32 = length(nxy_in_0);
    var _S4 : vec2<f32>;
    if((l_0 > lim_0))
    {
        _S4 = nxy_in_0 * vec2<f32>((lim_0 / max(l_0, 1.00000001168609742e-07f)));
    }
    else
    {
        _S4 = nxy_in_0;
    }
    return _S4;
}

fn linear_to_srgb_0( c_in_0 : vec3<f32>) -> vec3<f32>
{
    var c_0 : vec3<f32> = clamp(c_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_1 : vec3<f32> = vec3<f32>(1.0549999475479126f) * pow(max(c_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - vec3<f32>(0.054999999701976776f);
    var lo_1 : vec3<f32> = c_0 * vec3<f32>(12.920000076293945f);
    var _S5 : f32;
    if(((c_0.x) <= 0.0031308000907301903f))
    {
        _S5 = lo_1.x;
    }
    else
    {
        _S5 = hi_1.x;
    }
    var _S6 : f32;
    if(((c_0.y) <= 0.0031308000907301903f))
    {
        _S6 = lo_1.y;
    }
    else
    {
        _S6 = hi_1.y;
    }
    var _S7 : f32;
    if(((c_0.z) <= 0.0031308000907301903f))
    {
        _S7 = lo_1.z;
    }
    else
    {
        _S7 = hi_1.z;
    }
    return vec3<f32>(_S5, _S6, _S7);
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
    var maxC_0 : vec2<i32> = vec2<i32>(max(i32(u_sm_0.p1_0.x) - i32(1), i32(0)), max(i32(u_sm_0.p1_0.y) - i32(1), i32(0)));
    var b_0 : vec2<i32> = vec2<i32>(i32(u_sm_0.p0_0.z + _S8 * u32(2)), i32(u_sm_0.p0_0.w + gid_0.y * u32(2)));
    var _S10 : vec3<i32> = vec3<i32>(min(b_0, maxC_0), i32(0));
    var a00_0 : vec4<f32> = (textureLoad((smSrc0_0), ((_S10)).xy, ((_S10)).z));
    var _S11 : vec3<i32> = vec3<i32>(min(b_0 + vec2<i32>(i32(1), i32(0)), maxC_0), i32(0));
    var a10_0 : vec4<f32> = (textureLoad((smSrc0_0), ((_S11)).xy, ((_S11)).z));
    var _S12 : vec3<i32> = vec3<i32>(min(b_0 + vec2<i32>(i32(0), i32(1)), maxC_0), i32(0));
    var a01_0 : vec4<f32> = (textureLoad((smSrc0_0), ((_S12)).xy, ((_S12)).z));
    var _S13 : vec3<i32> = vec3<i32>(min(b_0 + vec2<i32>(i32(1), i32(1)), maxC_0), i32(0));
    var a11_0 : vec4<f32> = (textureLoad((smSrc0_0), ((_S13)).xy, ((_S13)).z));
    var n00_0 : vec4<f32> = (textureLoad((smSrc1_0), ((_S10)).xy, ((_S10)).z));
    var n10_0 : vec4<f32> = (textureLoad((smSrc1_0), ((_S11)).xy, ((_S11)).z));
    var n01_0 : vec4<f32> = (textureLoad((smSrc1_0), ((_S12)).xy, ((_S12)).z));
    var n11_0 : vec4<f32> = (textureLoad((smSrc1_0), ((_S13)).xy, ((_S13)).z));
    var _S14 : vec3<f32> = vec3<f32>(0.25f);
    var avg_N_0 : vec3<f32> = _S14 * (sm_unpack_n_0(n00_0.xy) + sm_unpack_n_0(n10_0.xy) + sm_unpack_n_0(n01_0.xy) + sm_unpack_n_0(n11_0.xy));
    var len_N_0 : f32 = clamp(length(avg_N_0), 0.15000000596046448f, 1.0f);
    var nxy_c_0 : vec2<f32> = clamp_normal_disk_0((avg_N_0 / vec3<f32>(len_N_0)).xy, 0.99500000476837158f);
    var r_avg_0 : f32 = 0.25f * (a00_0.w + a10_0.w + a01_0.w + a11_0.w);
    var ao_avg_0 : f32 = 0.25f * (n00_0.z + n10_0.z + n01_0.z + n11_0.z);
    var h_avg_0 : f32 = 0.25f * (n00_0.w + n10_0.w + n01_0.w + n11_0.w);
    var _S15 : vec2<u32> = gid_0.xy;
    textureStore((smDst0_0), (_S15), (vec4<f32>(linear_to_srgb_0(_S14 * (srgb_to_linear_0(a00_0.xyz) + srgb_to_linear_0(a10_0.xyz) + srgb_to_linear_0(a01_0.xyz) + srgb_to_linear_0(a11_0.xyz))), clamp(pow(clamp(r_avg_0 * r_avg_0 * r_avg_0 * r_avg_0 + 0.5f * (max(1.0f - len_N_0, 0.0f) / max(len_N_0, 0.25f)), 0.0020250000525265932f, 0.9604000449180603f), 0.25f), 0.045000001788139343f, 0.98000001907348633f))));
    textureStore((smDst1_0), (_S15), (vec4<f32>(0.5f + 0.5f * nxy_c_0.x, 0.5f + 0.5f * nxy_c_0.y, ao_avg_0, h_avg_0)));
    return;
}

