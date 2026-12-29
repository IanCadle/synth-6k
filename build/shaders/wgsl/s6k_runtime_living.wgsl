@binding(1) @group(0) var inTex0_0 : texture_2d<f32>;

struct S6kLivingUniform_std140_0
{
    @align(16) p0_0 : vec4<f32>,
    @align(16) p1_0 : vec4<f32>,
    @align(16) p2_0 : vec4<f32>,
    @align(16) p3_0 : vec4<f32>,
    @align(16) p4_0 : vec4<f32>,
    @align(16) p5_0 : vec4<f32>,
    @align(16) p6_0 : vec4<f32>,
    @align(16) p7_0 : vec4<f32>,
};

@binding(0) @group(0) var<uniform> u_live_0 : S6kLivingUniform_std140_0;
@binding(2) @group(0) var inTex1_0 : texture_2d<f32>;

@binding(3) @group(0) var outTex0_0 : texture_storage_2d<rgba8unorm, write>;

@binding(4) @group(0) var outTex1_0 : texture_storage_2d<rgba8unorm, write>;

@binding(6) @group(0) var arWrapSampler_0 : sampler;

@binding(5) @group(0) var flowTex_0 : texture_2d<f32>;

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

struct S6kSample_0
{
     albedo_0 : vec3<f32>,
     roughness_0 : f32,
     normalTS_0 : vec3<f32>,
     ao_0 : f32,
     height_0 : f32,
};

fn unpack_s6k_texels_0( t0_0 : vec4<f32>,  t1_0 : vec4<f32>) -> S6kSample_0
{
    var s_1 : S6kSample_0;
    s_1.albedo_0 = srgb_to_linear_0(t0_0.xyz);
    s_1.roughness_0 = clamp(t0_0.w, 0.045000001788139343f, 0.99000000953674316f);
    var nxy_0 : vec2<f32> = t1_0.xy * vec2<f32>(2.0f) - vec2<f32>(1.0f);
    s_1.normalTS_0 = normalize(vec3<f32>(nxy_0.x, nxy_0.y, sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0024999999441206455f))));
    s_1.ao_0 = clamp(t1_0.z, 0.0f, 1.0f);
    s_1.height_0 = clamp(t1_0.w, 0.0f, 1.0f);
    return s_1;
}

fn km_coating_0( R_sub_0 : vec3<f32>,  Kc_0 : vec3<f32>,  Sc_0 : vec3<f32>,  dc_0 : f32) -> vec3<f32>
{
    var _S4 : f32 = max(dc_0, 0.0f);
    if((_S4 <= 9.9999997473787516e-06f))
    {
        return clamp(R_sub_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    var _S5 : vec3<f32> = max(Sc_0, vec3<f32>(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    const _S6 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    const _S7 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    var a_0 : vec3<f32> = _S6 + max(Kc_0, _S7) / _S5;
    var b_0 : vec3<f32> = sqrt(max(a_0 * a_0 - _S6, vec3<f32>(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    var ex_0 : vec3<f32> = exp(vec3<f32>(-2.0f) * b_0 * _S5 * vec3<f32>(_S4));
    var _S8 : vec3<f32> = max(_S6 - ex_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    var one_p_ex_0 : vec3<f32> = _S6 + ex_0;
    return clamp(((_S6 - R_sub_0 * a_0) * _S8 + R_sub_0 * b_0 * one_p_ex_0) / max((a_0 - R_sub_0) * _S8 + b_0 * one_p_ex_0, vec3<f32>(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S7, _S6);
}

fn lekner_dorf_wet_0( R_dry_0 : vec3<f32>,  W_in_0 : f32,  R_ext_0 : f32,  r_i_max_0 : f32,  kappa_w_0 : vec3<f32>,  h_film_0 : f32) -> vec3<f32>
{
    var W_0 : f32 = clamp(W_in_0, 0.0f, 1.0f);
    var r_i_0 : f32 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);
    const _S9 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S10 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    var R0_0 : vec3<f32> = clamp(R_dry_0, _S9, _S10);
    return clamp(vec3<f32>(((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0))) * R0_0 / max(_S10 - vec3<f32>(r_i_0) * R0_0, vec3<f32>(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(vec3<f32>(-2.0f) * max(kappa_w_0, _S9) * vec3<f32>(max(h_film_0, 0.0f)) * vec3<f32>(W_0)), _S9, R0_0);
}

struct S6kLiveParams_0
{
     wetPatinaWearRgh_0 : vec4<f32>,
     coatKcDepth_0 : vec4<f32>,
     coatScMeanRgh_0 : vec4<f32>,
     meanAlbNonTile_0 : vec4<f32>,
};

fn apply_s6k_living_material_0( m_0 : S6kSample_0,  lp_0 : S6kLiveParams_0,  worldUpDot_0 : f32) -> S6kSample_0
{
    var o_0 : S6kSample_0 = m_0;
    var wear_0 : f32 = clamp(lp_0.wetPatinaWearRgh_0.z, 0.0f, 1.0f);
    if((wear_0 > 9.9999997473787516e-05f))
    {
        var wMask_0 : f32 = wear_0 * (smoothstep(0.55000001192092896f, 0.89999997615814209f, o_0.height_0) * smoothstep(0.60000002384185791f, 0.92000001668930054f, o_0.ao_0));
        o_0.albedo_0 = clamp(o_0.albedo_0 * vec3<f32>((1.0f + 0.25f * wMask_0)), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
        o_0.roughness_0 = clamp(o_0.roughness_0 - 0.23999999463558197f * wMask_0, 0.045000001788139343f, 0.98000001907348633f);
    }
    var pat_0 : f32 = clamp(lp_0.wetPatinaWearRgh_0.y, 0.0f, 1.0f);
    if((pat_0 > 9.9999997473787516e-05f))
    {
        var dCoat_0 : f32 = pat_0 * max(lp_0.coatKcDepth_0.w, 0.5f) * smoothstep(0.2199999988079071f, 0.85000002384185791f, ((1.0f - smoothstep(0.15999999642372131f, 0.56000000238418579f, o_0.height_0)) * 0.64999997615814209f + (1.0f - smoothstep(0.30000001192092896f, 0.86000001430511475f, o_0.ao_0)) * 0.85000002384185791f) * (0.5f + 0.5f * max(worldUpDot_0, 0.0f)));
        o_0.albedo_0 = km_coating_0(o_0.albedo_0, lp_0.coatKcDepth_0.xyz, lp_0.coatScMeanRgh_0.xyz, dCoat_0);
        o_0.roughness_0 = clamp(mix(o_0.roughness_0, 0.87999999523162842f, clamp(dCoat_0 * 0.75f, 0.0f, 0.85000002384185791f)), 0.045000001788139343f, 0.98000001907348633f);
    }
    var w_0 : f32 = clamp(lp_0.wetPatinaWearRgh_0.x, 0.0f, 1.0f);
    if((w_0 > 9.9999997473787516e-05f))
    {
        var w_pore_0 : f32 = clamp(w_0 * (1.3500000238418579f - 0.5f * o_0.height_0), 0.0f, 1.0f);
        o_0.albedo_0 = mix(o_0.albedo_0, lekner_dorf_wet_0(o_0.albedo_0, w_pore_0, 0.020059000700712204f, 0.57999998331069946f, vec3<f32>(0.029999999329447746f, 0.05000000074505806f, 0.10000000149011612f), 0.15000000596046448f), vec3<f32>(smoothstep(0.0f, 0.34999999403953552f, w_pore_0)));
        var _S11 : f32 = max(smoothstep(0.18000000715255737f, 0.92000001668930054f, w_pore_0) * 0.55000001192092896f, smoothstep(o_0.height_0 - 0.039999999105930328f, o_0.height_0 + 0.039999999105930328f, 0.85000002384185791f * w_0 * w_0));
        o_0.roughness_0 = clamp(mix(o_0.roughness_0, 0.028000000864267349f, _S11), 0.02500000037252903f, 0.98000001907348633f);
        var nFlat_0 : vec2<f32> = mix(o_0.normalTS_0.xy, vec2<f32>(0.0f, 0.0f), vec2<f32>(_S11));
        o_0.normalTS_0 = normalize(vec3<f32>(nFlat_0, sqrt(max(1.0f - dot(nFlat_0, nFlat_0), 0.0024999999441206455f))));
        o_0.ao_0 = mix(o_0.ao_0, 1.0f - (1.0f - o_0.ao_0) * 0.64999997615814209f, _S11);
    }
    o_0.roughness_0 = clamp(o_0.roughness_0 + lp_0.wetPatinaWearRgh_0.w, 0.02500000037252903f, 0.98000001907348633f);
    return o_0;
}

fn linear_to_srgb_0( c_in_0 : vec3<f32>) -> vec3<f32>
{
    var c_0 : vec3<f32> = clamp(c_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_1 : vec3<f32> = vec3<f32>(1.0549999475479126f) * pow(max(c_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - vec3<f32>(0.054999999701976776f);
    var lo_1 : vec3<f32> = c_0 * vec3<f32>(12.920000076293945f);
    var _S12 : f32;
    if(((c_0.x) <= 0.0031308000907301903f))
    {
        _S12 = lo_1.x;
    }
    else
    {
        _S12 = hi_1.x;
    }
    var _S13 : f32;
    if(((c_0.y) <= 0.0031308000907301903f))
    {
        _S13 = lo_1.y;
    }
    else
    {
        _S13 = hi_1.y;
    }
    var _S14 : f32;
    if(((c_0.z) <= 0.0031308000907301903f))
    {
        _S14 = lo_1.z;
    }
    else
    {
        _S14 = hi_1.z;
    }
    return vec3<f32>(_S12, _S13, _S14);
}

@compute
@workgroup_size(8, 8, 1)
fn cs_apply_living_preview(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var w_1 : u32;
    var h_0 : u32;
    {var dim = textureDimensions((inTex0_0));((w_1)) = dim.x;((h_0)) = dim.y;};
    var _S15 : bool;
    if(((gid_0.x) >= w_1))
    {
        _S15 = true;
    }
    else
    {
        _S15 = ((gid_0.y) >= h_0);
    }
    if(_S15)
    {
        return;
    }
    var lp_1 : S6kLiveParams_0;
    lp_1.wetPatinaWearRgh_0 = u_live_0.p0_0;
    lp_1.coatKcDepth_0 = u_live_0.p1_0;
    lp_1.coatScMeanRgh_0 = u_live_0.p2_0;
    lp_1.meanAlbNonTile_0 = u_live_0.p3_0;
    var _S16 : vec2<u32> = gid_0.xy;
    var _S17 : vec3<i32> = vec3<i32>(vec2<i32>(_S16), i32(0));
    var m_1 : S6kSample_0 = apply_s6k_living_material_0(unpack_s6k_texels_0((textureLoad((inTex0_0), ((_S17)).xy, ((_S17)).z)), (textureLoad((inTex1_0), ((_S17)).xy, ((_S17)).z))), lp_1, 0.85000002384185791f);
    textureStore((outTex0_0), (_S16), (vec4<f32>(linear_to_srgb_0(m_1.albedo_0), m_1.roughness_0)));
    textureStore((outTex1_0), (_S16), (vec4<f32>(0.5f + 0.5f * m_1.normalTS_0.x, 0.5f + 0.5f * m_1.normalTS_0.y, m_1.ao_0, m_1.height_0)));
    return;
}

fn spot_signed_dist_0( p_0 : vec2<f32>,  a_1 : vec2<f32>,  b_1 : vec2<f32>,  isCapsule_0 : f32,  texDim_0 : vec2<f32>,  doWrap_0 : bool) -> f32
{
    var pa0_0 : vec2<f32> = p_0 - a_1;
    var ba_0 : vec2<f32> = b_1 - a_1;
    var ba_1 : vec2<f32>;
    var pa0_1 : vec2<f32>;
    if(doWrap_0)
    {
        var pa0_2 : vec2<f32> = pa0_0 - round(pa0_0 / texDim_0) * texDim_0;
        ba_1 = ba_0 - round(ba_0 / texDim_0) * texDim_0;
        pa0_1 = pa0_2;
    }
    else
    {
        ba_1 = ba_0;
        pa0_1 = pa0_0;
    }
    var b2_0 : f32 = dot(ba_1, ba_1);
    var _S18 : bool;
    if((isCapsule_0 > 0.5f))
    {
        _S18 = (b2_0 > 9.9999997473787516e-05f);
    }
    else
    {
        _S18 = false;
    }
    if(_S18)
    {
        if(!doWrap_0)
        {
            return length(pa0_1 - ba_1 * vec2<f32>(clamp(dot(pa0_1, ba_1) / b2_0, 0.0f, 1.0f)));
        }
        var _S19 : f32 = 1.0f / b2_0;
        var best2_0 : f32 = 1.00000001504746622e+30f;
        var oy_0 : i32 = i32(-1);
        loop
        {
            if((oy_0 <= i32(1)))
            {
            }
            else
            {
                break;
            }
            var ox_0 : i32 = i32(-1);
            loop
            {
                if((ox_0 <= i32(1)))
                {
                }
                else
                {
                    break;
                }
                var pa_0 : vec2<f32> = pa0_1 + vec2<f32>(f32(ox_0), f32(oy_0)) * texDim_0;
                var d_0 : vec2<f32> = pa_0 - ba_1 * vec2<f32>(clamp(dot(pa_0, ba_1) * _S19, 0.0f, 1.0f));
                var _S20 : f32 = min(best2_0, dot(d_0, d_0));
                var _S21 : i32 = ox_0 + i32(1);
                best2_0 = _S20;
                ox_0 = _S21;
            }
            oy_0 = oy_0 + i32(1);
        }
        return sqrt(best2_0);
    }
    return length(pa0_1);
}

fn spot_height_profile_0( d_1 : f32,  radius_0 : f32,  heightDelta_0 : f32,  rimStrength_0 : f32) -> f32
{
    var u_0 : f32 = d_1 / max(radius_0, 1.0f);
    if((u_0 >= 1.3500000238418579f))
    {
        return 0.0f;
    }
    var core_0 : f32 = 1.0f - smoothstep(0.0f, 1.0f, u_0);
    var core_1 : f32 = core_0 * core_0 * (3.0f - 2.0f * core_0);
    var _S22 : bool;
    if((rimStrength_0 > 9.9999997473787516e-05f))
    {
        _S22 = (heightDelta_0 < 0.0f);
    }
    else
    {
        _S22 = false;
    }
    var rim_0 : f32;
    if(_S22)
    {
        var bell_0 : f32 = sin(clamp((u_0 - 0.72000002861022949f) / 0.62999999523162842f, 0.0f, 1.0f) * 3.1415927410125732f);
        rim_0 = - heightDelta_0 * rimStrength_0 * bell_0 * bell_0;
    }
    else
    {
        rim_0 = 0.0f;
    }
    return heightDelta_0 * core_1 + rim_0;
}

fn unpack_s6k_texels_ex_0( t0_1 : vec4<f32>,  t1_1 : vec4<f32>,  nr_0 : f32,  linearAlb_0 : bool) -> S6kSample_0
{
    var s_2 : S6kSample_0;
    var _S23 : vec3<f32>;
    if(linearAlb_0)
    {
        _S23 = clamp(t0_1.xyz, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    else
    {
        _S23 = srgb_to_linear_0(t0_1.xyz);
    }
    s_2.albedo_0 = _S23;
    s_2.roughness_0 = clamp(t0_1.w, 0.045000001788139343f, 0.99000000953674316f);
    var nxy_1 : vec2<f32> = (t1_1.xy * vec2<f32>(2.0f) - vec2<f32>(1.0f)) * vec2<f32>(nr_0);
    s_2.normalTS_0 = normalize(vec3<f32>(nxy_1.x, nxy_1.y, sqrt(max(1.0f - dot(nxy_1, nxy_1), 0.0099999997764825821f))));
    s_2.ao_0 = clamp(t1_1.z, 0.0f, 1.0f);
    s_2.height_0 = clamp(t1_1.w, 0.0f, 1.0f);
    return s_2;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_spot_edit(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var dirtyX_0 : u32 = u32(max(u_live_0.p3_0.x, 0.0f));
    var dirtyY_0 : u32 = u32(max(u_live_0.p3_0.y, 0.0f));
    var dirtyH_0 : u32 = u32(max(u_live_0.p3_0.w, 0.0f));
    var _S24 : u32 = gid_1.x;
    var _S25 : bool;
    if((_S24 >= u32(max(u_live_0.p3_0.z, 0.0f))))
    {
        _S25 = true;
    }
    else
    {
        _S25 = ((gid_1.y) >= dirtyH_0);
    }
    if(_S25)
    {
        return;
    }
    var texW_0 : u32 = u32(max(u_live_0.p4_0.x, 1.0f));
    var texH_0 : u32 = u32(max(u_live_0.p4_0.y, 1.0f));
    var px_0 : u32 = dirtyX_0 + _S24;
    var py_0 : u32 = dirtyY_0 + gid_1.y;
    if((px_0 >= texW_0))
    {
        _S25 = true;
    }
    else
    {
        _S25 = (py_0 >= texH_0);
    }
    if(_S25)
    {
        return;
    }
    var doWrap_1 : bool = ((u_live_0.p4_0.z) > 0.5f);
    var texDim_1 : vec2<f32> = vec2<f32>(f32(texW_0), f32(texH_0));
    var pos_0 : vec2<f32> = vec2<f32>(f32(px_0) + 0.5f, f32(py_0) + 0.5f);
    var a_2 : vec2<f32> = u_live_0.p0_0.xy;
    var b_2 : vec2<f32> = u_live_0.p0_0.zw;
    var _S26 : f32 = max(u_live_0.p1_0.x, 1.0f);
    var heightDelta_1 : f32 = u_live_0.p1_0.y;
    var wetAmt_0 : f32 = clamp(u_live_0.p1_0.z, 0.0f, 1.0f);
    var patAmt_0 : f32 = clamp(u_live_0.p1_0.w, 0.0f, 1.0f);
    var wearAmt_0 : f32 = clamp(u_live_0.p2_0.x, 0.0f, 1.0f);
    var rimStr_0 : f32 = clamp(u_live_0.p2_0.y, 0.0f, 1.0f);
    var _S27 : f32 = max(u_live_0.p2_0.z, 0.0f);
    var isCap_0 : f32 = u_live_0.p2_0.w;
    var dC_0 : f32 = spot_signed_dist_0(pos_0, a_2, b_2, isCap_0, texDim_1, doWrap_1);
    var u_1 : f32 = dC_0 / _S26;
    var _S28 : vec3<i32> = vec3<i32>(i32(px_0), i32(py_0), i32(0));
    var t0_2 : vec4<f32> = (textureLoad((inTex0_0), ((_S28)).xy, ((_S28)).z));
    var t1_2 : vec4<f32> = (textureLoad((inTex1_0), ((_S28)).xy, ((_S28)).z));
    if((u_1 >= 1.3799999952316284f))
    {
        var _S29 : vec2<u32> = gid_1.xy;
        textureStore((outTex0_0), (_S29), (t0_2));
        textureStore((outTex1_0), (_S29), (t1_2));
        return;
    }
    var dhC_0 : f32 = spot_height_profile_0(dC_0, _S26, heightDelta_1, rimStr_0);
    var wetMask_0 : f32 = 1.0f - smoothstep(0.15000000596046448f, 1.0499999523162842f, u_1);
    var wetMask_1 : f32 = wetMask_0 * wetMask_0 * (3.0f - 2.0f * wetMask_0);
    var nr_1 : f32;
    if(((u_live_0.p4_0.w) > 0.0f))
    {
        nr_1 = clamp(u_live_0.p4_0.w, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_1 = 1.0f;
    }
    var linearAlb_1 : bool = ((u_live_0.p7_0.x) >= 0.5f);
    var s_3 : S6kSample_0 = unpack_s6k_texels_ex_0(t0_2, t1_2, nr_1, linearAlb_1);
    s_3.height_0 = clamp(s_3.height_0 + dhC_0, 0.0f, 1.0f);
    if((dhC_0 < -9.9999997473787516e-05f))
    {
        s_3.ao_0 = clamp(s_3.ao_0 * (1.0f + dhC_0 * 0.44999998807907104f), 0.11999999731779099f, 1.0f);
    }
    if(((abs(heightDelta_1)) > 9.9999997473787516e-06f))
    {
        _S25 = (_S27 > 9.9999997473787516e-06f);
    }
    else
    {
        _S25 = false;
    }
    var nEnc_0 : vec2<f32>;
    if(_S25)
    {
        const _S30 : vec2<f32> = vec2<f32>(1.0f, 0.0f);
        const _S31 : vec2<f32> = vec2<f32>(0.0f, 1.0f);
        var nxy_2 : vec2<f32> = s_3.normalTS_0.xy + vec2<f32>(- ((spot_height_profile_0(spot_signed_dist_0(pos_0 + _S30, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S26, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S30, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S26, heightDelta_1, rimStr_0)) * 0.5f), (spot_height_profile_0(spot_signed_dist_0(pos_0 + _S31, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S26, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S31, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S26, heightDelta_1, rimStr_0)) * 0.5f) * vec2<f32>((_S27 * _S26 * 0.34999999403953552f));
        var l_0 : f32 = length(nxy_2);
        if((l_0 > 0.93999999761581421f))
        {
            nEnc_0 = nxy_2 * vec2<f32>((0.93999999761581421f / max(l_0, 9.99999997475242708e-07f)));
        }
        else
        {
            nEnc_0 = nxy_2;
        }
        s_3.normalTS_0 = normalize(vec3<f32>(nEnc_0, sqrt(max(1.0f - dot(nEnc_0, nEnc_0), 0.0099999997764825821f))));
    }
    var rghBias_0 : f32 = u_live_0.p6_0.w;
    if((wetMask_1 > 9.9999997473787516e-05f))
    {
        if((wetAmt_0 > 9.9999997473787516e-05f))
        {
            _S25 = true;
        }
        else
        {
            _S25 = (patAmt_0 > 9.9999997473787516e-05f);
        }
        if(_S25)
        {
            _S25 = true;
        }
        else
        {
            _S25 = (wearAmt_0 > 9.9999997473787516e-05f);
        }
        if(_S25)
        {
            _S25 = true;
        }
        else
        {
            _S25 = ((abs(rghBias_0)) > 9.9999997473787516e-06f);
        }
    }
    else
    {
        _S25 = false;
    }
    if(_S25)
    {
        var lp_2 : S6kLiveParams_0;
        lp_2.wetPatinaWearRgh_0 = vec4<f32>(wetAmt_0 * wetMask_1, patAmt_0 * wetMask_1, wearAmt_0 * wetMask_1, rghBias_0 * wetMask_1);
        lp_2.coatKcDepth_0 = u_live_0.p5_0;
        lp_2.coatScMeanRgh_0 = vec4<f32>(u_live_0.p6_0.xyz, 0.64999997615814209f);
        lp_2.meanAlbNonTile_0 = vec4<f32>(0.30000001192092896f, 0.30000001192092896f, 0.30000001192092896f, 0.0f);
        s_3 = apply_s6k_living_material_0(s_3, lp_2, 0.89999997615814209f);
    }
    var albOut_0 : vec3<f32>;
    if(linearAlb_1)
    {
        albOut_0 = clamp(s_3.albedo_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    else
    {
        albOut_0 = linear_to_srgb_0(s_3.albedo_0);
    }
    if((nr_1 < 0.99989998340606689f))
    {
        nEnc_0 = clamp(s_3.normalTS_0.xy / vec2<f32>(nr_1), vec2<f32>(-1.0f, -1.0f), vec2<f32>(1.0f, 1.0f));
    }
    else
    {
        nEnc_0 = s_3.normalTS_0.xy;
    }
    var _S32 : vec2<u32> = gid_1.xy;
    textureStore((outTex0_0), (_S32), (vec4<f32>(albOut_0, s_3.roughness_0)));
    textureStore((outTex1_0), (_S32), (vec4<f32>(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, s_3.ao_0, s_3.height_0)));
    return;
}

fn ar_wrap_i_0( v_0 : i32,  p_1 : u32) -> i32
{
    var pi_0 : i32 = i32(p_1);
    var r_0 : i32 = v_0 % pi_0;
    var _S33 : i32;
    if((r_0 < i32(0)))
    {
        _S33 = r_0 + pi_0;
    }
    else
    {
        _S33 = r_0;
    }
    return _S33;
}

fn ar_hash3_0( cell_0 : vec2<i32>,  seed_0 : u32) -> vec3<f32>
{
    var hx_0 : u32 = (((u32(cell_0.x * i32(374761393)) ^ (u32(cell_0.y * i32(668265263))))) ^ ((seed_0 * u32(2246822519))));
    var hx_1 : u32 = ((hx_0 ^ (((hx_0 >> (u32(13))))))) * u32(1274126177);
    var hy_0 : u32 = ((hx_1 ^ (((hx_1 >> (u32(16))))))) * u32(2246822519);
    return vec3<f32>(f32((hx_1 & (u32(65535)))) / 6.5536e+04f, f32((hy_0 & (u32(65535)))) / 6.5536e+04f, f32(((((hy_0 ^ (((hy_0 >> (u32(15))))))) * u32(3266489917)) & (u32(65535)))) / 6.5536e+04f);
}

fn ar_rot_uv_0( uv_0 : vec2<f32>,  rotMode_0 : u32) -> vec2<f32>
{
    if(rotMode_0 == u32(1))
    {
        return vec2<f32>(1.0f - uv_0.x, 1.0f - uv_0.y);
    }
    if(rotMode_0 == u32(2))
    {
        return vec2<f32>(uv_0.y, 1.0f - uv_0.x);
    }
    if(rotMode_0 == u32(3))
    {
        return vec2<f32>(1.0f - uv_0.y, uv_0.x);
    }
    return uv_0;
}

fn ar_bilerp_tex_0( tex_0 : texture_2d<f32>,  uv_1 : vec2<f32>,  w_2 : u32,  h_1 : u32) -> vec4<f32>
{
    var p_2 : vec2<f32> = (uv_1 - floor(uv_1)) * vec2<f32>(f32(w_2), f32(h_1)) - vec2<f32>(0.5f);
    var _S34 : vec2<f32> = floor(p_2);
    var _S35 : vec2<i32> = vec2<i32>(_S34);
    var fr_0 : vec2<f32> = p_2 - _S34;
    var wi_0 : i32 = i32(w_2);
    var hi_2 : i32 = i32(h_1);
    var _S36 : i32 = _S35.x;
    var x0_0 : i32;
    if((_S36 < i32(0)))
    {
        x0_0 = wi_0 - i32(1);
    }
    else
    {
        if((_S36 >= wi_0))
        {
            x0_0 = i32(0);
        }
        else
        {
            x0_0 = _S36;
        }
    }
    var _S37 : i32 = _S35.y;
    var y0_0 : i32;
    if((_S37 < i32(0)))
    {
        y0_0 = hi_2 - i32(1);
    }
    else
    {
        if((_S37 >= hi_2))
        {
            y0_0 = i32(0);
        }
        else
        {
            y0_0 = _S37;
        }
    }
    var _S38 : i32 = x0_0 + i32(1);
    var x1_0 : i32;
    if((_S38 >= wi_0))
    {
        x1_0 = i32(0);
    }
    else
    {
        x1_0 = _S38;
    }
    var _S39 : i32 = y0_0 + i32(1);
    var y1_0 : i32;
    if((_S39 >= hi_2))
    {
        y1_0 = i32(0);
    }
    else
    {
        y1_0 = _S39;
    }
    var _S40 : vec3<i32> = vec3<i32>(x0_0, y0_0, i32(0));
    var _S41 : vec3<i32> = vec3<i32>(x1_0, y0_0, i32(0));
    var _S42 : vec3<i32> = vec3<i32>(x0_0, y1_0, i32(0));
    var _S43 : vec3<i32> = vec3<i32>(x1_0, y1_0, i32(0));
    var _S44 : vec4<f32> = vec4<f32>(fr_0.x);
    return mix(mix((textureLoad((tex_0), ((_S40)).xy, ((_S40)).z)), (textureLoad((tex_0), ((_S41)).xy, ((_S41)).z)), _S44), mix((textureLoad((tex_0), ((_S42)).xy, ((_S42)).z)), (textureLoad((tex_0), ((_S43)).xy, ((_S43)).z)), _S44), vec4<f32>(fr_0.y));
}

fn ar_covariant_normal_gl_0( rawNxy_0 : vec2<f32>,  nr_2 : f32,  col0_0 : vec2<f32>,  col1_0 : vec2<f32>) -> vec3<f32>
{
    var nxy_3 : vec2<f32> = (rawNxy_0 * vec2<f32>(2.0f) - vec2<f32>(1.0f)) * vec2<f32>(nr_2);
    var g_gl_0 : vec2<f32> = nxy_3 / vec2<f32>(max(sqrt(max(1.0f - dot(nxy_3, nxy_3), 0.0099999997764825821f)), 0.15000000596046448f));
    var g_vdown_0 : vec2<f32> = vec2<f32>(g_gl_0.x, - g_gl_0.y);
    return normalize(vec3<f32>(dot(col0_0, g_vdown_0), - dot(col1_0, g_vdown_0), 1.0f));
}

fn ar_rot_nxy_0( nxy_4 : vec2<f32>,  rotMode_1 : u32) -> vec2<f32>
{
    if(rotMode_1 == u32(1))
    {
        return vec2<f32>(- nxy_4.x, - nxy_4.y);
    }
    if(rotMode_1 == u32(2))
    {
        return vec2<f32>(nxy_4.y, - nxy_4.x);
    }
    if(rotMode_1 == u32(3))
    {
        return vec2<f32>(- nxy_4.y, nxy_4.x);
    }
    return nxy_4;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_antirepeat_blend(@builtin(global_invocation_id) gid_2 : vec3<u32>)
{
    var outW_0 : u32 = u32(max(u_live_0.p0_0.x, 1.0f));
    var outH_0 : u32 = u32(max(u_live_0.p0_0.y, 1.0f));
    var _S45 : bool;
    if(((gid_2.x) >= outW_0))
    {
        _S45 = true;
    }
    else
    {
        _S45 = ((gid_2.y) >= outH_0);
    }
    if(_S45)
    {
        return;
    }
    var srcW_0 : u32 = u32(max(u_live_0.p0_0.z, 1.0f));
    var srcH_0 : u32 = u32(max(u_live_0.p0_0.w, 1.0f));
    var _S46 : f32 = max(u_live_0.p1_0.x, 9.9999997473787516e-05f);
    var seed_1 : u32 = (bitcast<u32>((u_live_0.p1_0.y)));
    var tileOff_0 : vec2<f32> = u_live_0.p1_0.zw;
    var meanAlb_0 : vec3<f32> = u_live_0.p2_0.xyz;
    var contrastAmt_0 : f32 = clamp(u_live_0.p2_0.w, 0.0f, 1.0f);
    var meanRgh_0 : f32 = clamp(u_live_0.p3_0.x, 0.045000001788139343f, 0.98000001907348633f);
    var rotFlags_0 : u32 = u32(max(u_live_0.p3_0.y, 0.0f));
    var wrapPeriod_0 : i32 = i32(round(max(u_live_0.p3_0.z, 0.0f)));
    var heightSharp_0 : f32 = clamp(u_live_0.p3_0.w, 0.0f, 1.0f);
    var uvRepeat_0 : f32;
    if(((u_live_0.p4_0.x) >= 9.9990000308025628e-05f))
    {
        uvRepeat_0 = u_live_0.p4_0.x;
    }
    else
    {
        uvRepeat_0 = 1.0f;
    }
    var nr_3 : f32;
    if(((u_live_0.p4_0.y) > 0.0f))
    {
        nr_3 = clamp(u_live_0.p4_0.y, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_3 = 1.0f;
    }
    var linearAlb_2 : bool = ((u_live_0.p4_0.w) >= 0.5f);
    var _S47 : vec2<u32> = gid_2.xy;
    var uv_2 : vec2<f32> = (vec2<f32>(_S47) + vec2<f32>(0.5f)) / vec2<f32>(f32(outW_0), f32(outH_0)) * vec2<f32>(uvRepeat_0) + tileOff_0;
    var _S48 : vec2<f32> = vec2<f32>(_S46);
    var p_3 : vec2<f32> = uv_2 * _S48;
    var _S49 : f32 = p_3.y;
    var skewed_0 : vec2<f32> = vec2<f32>(p_3.x - 0.5f * _S49, _S49);
    var _S50 : vec2<f32> = floor(skewed_0);
    var _S51 : vec2<i32> = vec2<i32>(_S50);
    var f_0 : vec2<f32> = skewed_0 - _S50;
    var _S52 : f32 = f_0.x;
    var _S53 : f32 = f_0.y;
    var e1_0 : vec2<i32>;
    if((_S52 > _S53))
    {
        e1_0 = vec2<i32>(i32(1), i32(0));
    }
    else
    {
        e1_0 = vec2<i32>(i32(0), i32(1));
    }
    var v1_u_0 : vec2<i32> = _S51 + e1_0;
    var v2_u_0 : vec2<i32> = _S51 + vec2<i32>(i32(1), i32(1));
    var w0_0 : f32 = 1.0f - max(_S52, _S53);
    var w1_0 : f32 = abs(_S52 - _S53);
    var _S54 : f32 = min(_S52, _S53);
    var v0_0 : vec2<i32>;
    var v1_0 : vec2<i32>;
    var v2_0 : vec2<i32>;
    if((wrapPeriod_0 > i32(0)))
    {
        var wpX_0 : u32 = u32(wrapPeriod_0);
        var wpY_0 : u32 = wpX_0 * u32(2);
        var _S55 : i32 = ar_wrap_i_0(_S51.x, wpX_0);
        var _S56 : i32 = ar_wrap_i_0(_S51.y, wpY_0);
        var _S57 : vec2<i32> = vec2<i32>(_S55, _S56);
        var _S58 : i32 = ar_wrap_i_0(v1_u_0.x, wpX_0);
        var _S59 : i32 = ar_wrap_i_0(v1_u_0.y, wpY_0);
        var _S60 : vec2<i32> = vec2<i32>(_S58, _S59);
        var _S61 : i32 = ar_wrap_i_0(v2_u_0.x, wpX_0);
        var _S62 : i32 = ar_wrap_i_0(v2_u_0.y, wpY_0);
        var _S63 : vec2<i32> = vec2<i32>(_S61, _S62);
        v0_0 = _S57;
        v1_0 = _S60;
        v2_0 = _S63;
    }
    else
    {
        v0_0 = _S51;
        v1_0 = v1_u_0;
        v2_0 = v2_u_0;
    }
    var h0_0 : vec3<f32> = ar_hash3_0(v0_0, seed_1);
    var h1_0 : vec3<f32> = ar_hash3_0(v1_0, seed_1);
    var h2_0 : vec3<f32> = ar_hash3_0(v2_0, seed_1);
    var isFree_0 : bool = rotFlags_0 == u32(3);
    var _S64 : bool = rotFlags_0 == u32(2);
    var r0_0 : u32;
    if(_S64)
    {
        r0_0 = (u32(h0_0.z * 4.0f) & (u32(3)));
    }
    else
    {
        if(rotFlags_0 == u32(1))
        {
            if(((h0_0.z) > 0.5f))
            {
                r0_0 = u32(1);
            }
            else
            {
                r0_0 = u32(0);
            }
        }
        else
        {
            r0_0 = u32(0);
        }
    }
    var r1_0 : u32;
    if(_S64)
    {
        r1_0 = (u32(h1_0.z * 4.0f) & (u32(3)));
    }
    else
    {
        if(rotFlags_0 == u32(1))
        {
            if(((h1_0.z) > 0.5f))
            {
                r1_0 = u32(1);
            }
            else
            {
                r1_0 = u32(0);
            }
        }
        else
        {
            r1_0 = u32(0);
        }
    }
    var r2_0 : u32;
    if(_S64)
    {
        r2_0 = (u32(h2_0.z * 4.0f) & (u32(3)));
    }
    else
    {
        if(rotFlags_0 == u32(1))
        {
            if(((h2_0.z) > 0.5f))
            {
                r2_0 = u32(1);
            }
            else
            {
                r2_0 = u32(0);
            }
        }
        else
        {
            r2_0 = u32(0);
        }
    }
    var c0_0 : f32;
    var s0a_0 : f32;
    var c1_0 : f32;
    var s1a_0 : f32;
    var c2_0 : f32;
    var s2a_0 : f32;
    var uv0_0 : vec2<f32>;
    var uv1_0 : vec2<f32>;
    var uv2_0 : vec2<f32>;
    if(isFree_0)
    {
        var a0f_0 : f32 = h0_0.z * 6.2831854820251465f;
        var a1f_0 : f32 = h1_0.z * 6.2831854820251465f;
        var a2f_0 : f32 = h2_0.z * 6.2831854820251465f;
        var c0_1 : f32 = cos(a0f_0);
        var s0a_1 : f32 = sin(a0f_0);
        var c1_1 : f32 = cos(a1f_0);
        var s1a_1 : f32 = sin(a1f_0);
        var c2_1 : f32 = cos(a2f_0);
        var s2a_1 : f32 = sin(a2f_0);
        var f1_0 : vec2<f32> = f_0 - vec2<f32>(f32(e1_0.x), f32(e1_0.y));
        var f2_0 : vec2<f32> = f_0 - vec2<f32>(1.0f, 1.0f);
        var d0_0 : vec2<f32> = vec2<f32>(_S52 + 0.5f * _S53, _S53) / _S48;
        var _S65 : f32 = f1_0.y;
        var d1_0 : vec2<f32> = vec2<f32>(f1_0.x + 0.5f * _S65, _S65) / _S48;
        var _S66 : f32 = f2_0.y;
        var d2_0 : vec2<f32> = vec2<f32>(f2_0.x + 0.5f * _S66, _S66) / _S48;
        var _S67 : f32 = d0_0.x;
        var _S68 : f32 = d0_0.y;
        var _S69 : f32 = d1_0.x;
        var _S70 : f32 = d1_0.y;
        var _S71 : vec2<f32> = vec2<f32>(c1_1 * _S69 + s1a_1 * _S70, - s1a_1 * _S69 + c1_1 * _S70) + h1_0.xy;
        var _S72 : f32 = d2_0.x;
        var _S73 : f32 = d2_0.y;
        var _S74 : vec2<f32> = vec2<f32>(c2_1 * _S72 + s2a_1 * _S73, - s2a_1 * _S72 + c2_1 * _S73) + h2_0.xy;
        uv0_0 = vec2<f32>(c0_1 * _S67 + s0a_1 * _S68, - s0a_1 * _S67 + c0_1 * _S68) + h0_0.xy;
        uv1_0 = _S71;
        uv2_0 = _S74;
        c0_0 = c0_1;
        s0a_0 = s0a_1;
        c1_0 = c1_1;
        s1a_0 = s1a_1;
        c2_0 = c2_1;
        s2a_0 = s2a_1;
    }
    else
    {
        var _S75 : vec2<f32> = ar_rot_uv_0(uv_2, r1_0) + h1_0.xy;
        var _S76 : vec2<f32> = ar_rot_uv_0(uv_2, r2_0) + h2_0.xy;
        uv0_0 = ar_rot_uv_0(uv_2, r0_0) + h0_0.xy;
        uv1_0 = _S75;
        uv2_0 = _S76;
        c0_0 = 1.0f;
        s0a_0 = 0.0f;
        c1_0 = 1.0f;
        s1a_0 = 0.0f;
        c2_0 = 1.0f;
        s2a_0 = 0.0f;
    }
    var a0_0 : vec4<f32> = (textureSampleLevel((inTex0_0), (arWrapSampler_0), (uv0_0), (0.0f)));
    var a1_0 : vec4<f32> = (textureSampleLevel((inTex0_0), (arWrapSampler_0), (uv1_0), (0.0f)));
    var a2_0 : vec4<f32> = (textureSampleLevel((inTex0_0), (arWrapSampler_0), (uv2_0), (0.0f)));
    var n0_0 : vec4<f32> = ar_bilerp_tex_0(inTex1_0, uv0_0, srcW_0, srcH_0);
    var n1_0 : vec4<f32> = ar_bilerp_tex_0(inTex1_0, uv1_0, srcW_0, srcH_0);
    var n2_0 : vec4<f32> = ar_bilerp_tex_0(inTex1_0, uv2_0, srcW_0, srcH_0);
    var _S77 : f32 = heightSharp_0 * 1.5f;
    var _S78 : f32 = n0_0.w;
    var s0_0 : f32 = w0_0 * max(1.0f + _S77 * (_S78 - 0.5f), 0.15000000596046448f);
    var _S79 : f32 = n1_0.w;
    var s1_0 : f32 = w1_0 * max(1.0f + _S77 * (_S79 - 0.5f), 0.15000000596046448f);
    var _S80 : f32 = n2_0.w;
    var s2_0 : f32 = _S54 * max(1.0f + _S77 * (_S80 - 0.5f), 0.15000000596046448f);
    var p0_1 : f32 = s0_0 * s0_0 * s0_0;
    var p1_1 : f32 = s1_0 * s1_0 * s1_0;
    var p2_1 : f32 = s2_0 * s2_0 * s2_0;
    var invSum_0 : f32 = 1.0f / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07f);
    var W0_0 : f32 = p0_1 * invSum_0;
    var W1_0 : f32 = p1_1 * invSum_0;
    var W2_0 : f32 = p2_1 * invSum_0;
    var invVar_0 : f32 = mix(1.0f, min(1.0f / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869f)), 1.5499999523162842f), contrastAmt_0);
    var albOut_1 : vec3<f32>;
    if(linearAlb_2)
    {
        albOut_1 = clamp(meanAlb_0 + (vec3<f32>(W0_0) * a0_0.xyz + vec3<f32>(W1_0) * a1_0.xyz + vec3<f32>(W2_0) * a2_0.xyz - meanAlb_0) * vec3<f32>(invVar_0), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    else
    {
        albOut_1 = linear_to_srgb_0(clamp(meanAlb_0 + (vec3<f32>(W0_0) * srgb_to_linear_0(a0_0.xyz) + vec3<f32>(W1_0) * srgb_to_linear_0(a1_0.xyz) + vec3<f32>(W2_0) * srgb_to_linear_0(a2_0.xyz) - meanAlb_0) * vec3<f32>(invVar_0), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f)));
    }
    var rghOut_0 : f32 = clamp(meanRgh_0 + (W0_0 * a0_0.w + W1_0 * a1_0.w + W2_0 * a2_0.w - meanRgh_0) * invVar_0, 0.045000001788139343f, 0.98000001907348633f);
    var N0_0 : vec3<f32>;
    var N1_0 : vec3<f32>;
    var N2_0 : vec3<f32>;
    if(isFree_0)
    {
        var _S81 : vec3<f32> = ar_covariant_normal_gl_0(n1_0.xy, nr_3, vec2<f32>(c1_0, - s1a_0), vec2<f32>(s1a_0, c1_0));
        var _S82 : vec3<f32> = ar_covariant_normal_gl_0(n2_0.xy, nr_3, vec2<f32>(c2_0, - s2a_0), vec2<f32>(s2a_0, c2_0));
        N0_0 = ar_covariant_normal_gl_0(n0_0.xy, nr_3, vec2<f32>(c0_0, - s0a_0), vec2<f32>(s0a_0, c0_0));
        N1_0 = _S81;
        N2_0 = _S82;
    }
    else
    {
        var _S83 : vec2<f32> = vec2<f32>(2.0f);
        var _S84 : vec2<f32> = vec2<f32>(1.0f);
        var nx0_0 : vec2<f32> = ar_rot_nxy_0((n0_0.xy * _S83 - _S84) * vec2<f32>(nr_3), r0_0);
        var nx1_0 : vec2<f32> = ar_rot_nxy_0((n1_0.xy * _S83 - _S84) * vec2<f32>(nr_3), r1_0);
        var nx2_0 : vec2<f32> = ar_rot_nxy_0((n2_0.xy * _S83 - _S84) * vec2<f32>(nr_3), r2_0);
        var _S85 : vec3<f32> = normalize(vec3<f32>(nx1_0, sqrt(max(1.0f - dot(nx1_0, nx1_0), 0.0099999997764825821f))));
        var _S86 : vec3<f32> = normalize(vec3<f32>(nx2_0, sqrt(max(1.0f - dot(nx2_0, nx2_0), 0.0099999997764825821f))));
        N0_0 = normalize(vec3<f32>(nx0_0, sqrt(max(1.0f - dot(nx0_0, nx0_0), 0.0099999997764825821f))));
        N1_0 = _S85;
        N2_0 = _S86;
    }
    var Nout_0 : vec3<f32> = normalize(vec3<f32>(W0_0) * N0_0 + vec3<f32>(W1_0) * N1_0 + vec3<f32>(W2_0) * N2_0);
    var nEnc_1 : vec2<f32>;
    if((nr_3 < 0.99989998340606689f))
    {
        nEnc_1 = clamp(Nout_0.xy / vec2<f32>(nr_3), vec2<f32>(-1.0f, -1.0f), vec2<f32>(1.0f, 1.0f));
    }
    else
    {
        nEnc_1 = Nout_0.xy;
    }
    var aoOut_0 : f32 = clamp(W0_0 * n0_0.z + W1_0 * n1_0.z + W2_0 * n2_0.z, 0.0f, 1.0f);
    var hOut_0 : f32 = clamp(W0_0 * _S78 + W1_0 * _S79 + W2_0 * _S80, 0.0f, 1.0f);
    textureStore((outTex0_0), (_S47), (vec4<f32>(albOut_1, rghOut_0)));
    textureStore((outTex1_0), (_S47), (vec4<f32>(0.5f + 0.5f * nEnc_1.x, 0.5f + 0.5f * nEnc_1.y, aoOut_0, hOut_0)));
    return;
}

fn ar_sample_flow_alpha_exact_0( fTex_0 : texture_2d<f32>,  uvFlow_0 : vec2<f32>,  fw_0 : u32,  fh_0 : u32,  alpha_0 : ptr<function, f32>,  lenSq_0 : ptr<function, f32>) -> bool
{
    var t_0 : vec2<f32> = ar_bilerp_tex_0(fTex_0, uvFlow_0, fw_0, fh_0).xy * vec2<f32>(2.0f) - vec2<f32>(1.0f);
    var _S87 : f32 = dot(t_0, t_0);
    (*lenSq_0) = _S87;
    if((_S87 < 0.0010000000474974513f))
    {
        (*alpha_0) = 0.0f;
        return false;
    }
    (*alpha_0) = atan2(t_0.y, t_0.x);
    return true;
}

fn ar_angle_diff_0( a_3 : f32,  b_3 : f32) -> f32
{
    var d_2 : f32 = a_3 - b_3;
    return d_2 - 6.2831854820251465f * round(d_2 * 0.15915493667125702f);
}

fn ar_hex_center_uv_0( vUnwrapped_0 : vec2<i32>,  hexScale_0 : f32) -> vec2<f32>
{
    var _S88 : f32 = f32(vUnwrapped_0.y);
    return vec2<f32>(f32(vUnwrapped_0.x) + 0.5f * _S88, _S88) / vec2<f32>(hexScale_0);
}

fn ar_canonical_flow_center_0( v_u_0 : vec2<i32>,  hexScale_1 : f32,  invUvRep_0 : f32,  wrapPeriod_1 : i32,  exactPeriodic_0 : bool) -> vec2<f32>
{
    if(exactPeriodic_0)
    {
        var wpX_1 : u32 = u32(wrapPeriod_1);
        var wp2_0 : u32 = wpX_1 * u32(2);
        var wp4_0 : u32 = wpX_1 * u32(4);
        var vx_0 : i32 = ar_wrap_i_0(v_u_0.x, wp2_0);
        var vy4_0 : i32 = ar_wrap_i_0(v_u_0.y, wp4_0);
        var _S89 : i32 = i32(wp2_0);
        var vy2_0 : i32;
        if((vy4_0 >= _S89))
        {
            vy2_0 = vy4_0 - _S89;
        }
        else
        {
            vy2_0 = vy4_0;
        }
        var ix_0 : i32 = ar_wrap_i_0(i32(2) * vx_0 + vy4_0, wp4_0);
        return vec2<f32>(f32(ix_0) / f32(wp4_0), f32(vy2_0) / f32(wp2_0));
    }
    return ar_hex_center_uv_0(v_u_0, hexScale_1) * vec2<f32>(invUvRep_0);
}

fn ar_sample_flow_alpha_fast_0( fTex_1 : texture_2d<f32>,  uvFlow_1 : vec2<f32>,  alpha_1 : ptr<function, f32>,  lenSq_1 : ptr<function, f32>) -> bool
{
    var t_1 : vec2<f32> = (textureSampleLevel((fTex_1), (arWrapSampler_0), (uvFlow_1), (0.0f))).xy * vec2<f32>(2.0f) - vec2<f32>(1.0f);
    var _S90 : f32 = dot(t_1, t_1);
    (*lenSq_1) = _S90;
    if((_S90 < 0.0010000000474974513f))
    {
        (*alpha_1) = 0.0f;
        return false;
    }
    (*alpha_1) = atan2(t_1.y, t_1.x);
    return true;
}

fn ar_lift_cell_flow_alpha_0( fTex_2 : texture_2d<f32>,  cFlow_0 : vec2<f32>,  dFlow_0 : vec2<f32>,  fw_1 : u32,  fh_1 : u32,  maxTurnUV_0 : vec2<f32>,  aEnd_0 : f32,  endLenSq_0 : f32) -> f32
{
    var aStart_0 : f32 = 0.0f;
    var startLenSq_0 : f32 = 0.0f;
    var _S91 : bool = ar_sample_flow_alpha_exact_0(fTex_2, cFlow_0, fw_1, fh_1, &(aStart_0), &(startLenSq_0));
    var aPrev_0 : f32;
    var lenSqPrev_0 : f32;
    if(_S91)
    {
        aPrev_0 = aStart_0;
        lenSqPrev_0 = startLenSq_0;
    }
    else
    {
        aPrev_0 = aEnd_0;
        lenSqPrev_0 = endLenSq_0;
    }
    var _S92 : f32 = maxTurnUV_0.x;
    var hasHint_0 : bool;
    if((_S92 > 0.0f))
    {
        hasHint_0 = true;
    }
    else
    {
        hasHint_0 = ((maxTurnUV_0.y) > 0.0f);
    }
    var K_0 : i32;
    if(hasHint_0)
    {
        K_0 = clamp(i32(ceil((abs(dFlow_0.x) * _S92 + abs(dFlow_0.y) * maxTurnUV_0.y) * 0.63661974668502808f)), i32(1), i32(1024));
    }
    else
    {
        K_0 = clamp(i32(ceil(max(16.0f, (abs(dFlow_0.x) * f32(fw_1) + abs(dFlow_0.y) * f32(fh_1)) * 2.0f))), i32(16), i32(1024));
    }
    if(!hasHint_0)
    {
        hasHint_0 = true;
    }
    else
    {
        hasHint_0 = (K_0 >= i32(1024));
    }
    var _S93 : f32 = 1.0f / f32(K_0);
    var hadGap_0 : bool = false;
    var tPrev_0 : f32 = 0.0f;
    var s_4 : i32 = i32(1);
    var acc_0 : f32 = aPrev_0;
    loop
    {
        if((s_4 <= K_0))
        {
        }
        else
        {
            break;
        }
        var tCur_0 : f32;
        if(s_4 == K_0)
        {
            tCur_0 = 1.0f;
        }
        else
        {
            tCur_0 = f32(s_4) * _S93;
        }
        var aCur_0 : f32 = aEnd_0;
        var lenSqCur_0 : f32 = endLenSq_0;
        var validCur_0 : bool;
        if((s_4 < K_0))
        {
            var _S94 : bool = ar_sample_flow_alpha_fast_0(fTex_2, cFlow_0 + dFlow_0 * vec2<f32>(tCur_0), &(aCur_0), &(lenSqCur_0));
            validCur_0 = _S94;
        }
        else
        {
            validCur_0 = true;
        }
        var acc_1 : f32;
        if(validCur_0)
        {
            var dA_0 : f32 = ar_angle_diff_0(aCur_0, aPrev_0);
            var _S95 : bool;
            if(hasHint_0)
            {
                if(hadGap_0)
                {
                    _S95 = true;
                }
                else
                {
                    _S95 = ((abs(dA_0)) > 0.80000001192092896f);
                }
                var _S96 : bool;
                if(_S95)
                {
                    _S96 = true;
                }
                else
                {
                    _S96 = ((min(lenSqCur_0, lenSqPrev_0)) < 0.15000000596046448f);
                }
                _S95 = _S96;
            }
            else
            {
                _S95 = false;
            }
            if(_S95)
            {
                var _S97 : f32 = (tCur_0 - tPrev_0) * 0.125f;
                var subPrev_0 : f32 = aPrev_0;
                var j_0 : i32 = i32(1);
                acc_1 = acc_0;
                loop
                {
                    if((j_0 < i32(8)))
                    {
                    }
                    else
                    {
                        break;
                    }
                    var aSub_0 : f32 = 0.0f;
                    var lSub_0 : f32 = 0.0f;
                    var _S98 : bool = ar_sample_flow_alpha_fast_0(fTex_2, cFlow_0 + dFlow_0 * vec2<f32>((tPrev_0 + _S97 * f32(j_0))), &(aSub_0), &(lSub_0));
                    if(_S98)
                    {
                        var acc_2 : f32 = acc_1 + ar_angle_diff_0(aSub_0, subPrev_0);
                        subPrev_0 = aSub_0;
                        acc_1 = acc_2;
                    }
                    j_0 = j_0 + i32(1);
                }
                acc_1 = acc_1 + ar_angle_diff_0(aCur_0, subPrev_0);
            }
            else
            {
                acc_1 = acc_0 + dA_0;
            }
            aPrev_0 = aCur_0;
            hadGap_0 = false;
            lenSqPrev_0 = lenSqCur_0;
            tPrev_0 = tCur_0;
        }
        else
        {
            hadGap_0 = true;
            acc_1 = acc_0;
        }
        s_4 = s_4 + i32(1);
        acc_0 = acc_1;
    }
    return aEnd_0 + 6.2831854820251465f * round((acc_0 - aEnd_0) * 0.15915493667125702f);
}

@compute
@workgroup_size(8, 8, 1)
fn cs_antirepeat_flow(@builtin(global_invocation_id) gid_3 : vec3<u32>)
{
    var outW_1 : u32 = u32(max(u_live_0.p0_0.x, 1.0f));
    var outH_1 : u32 = u32(max(u_live_0.p0_0.y, 1.0f));
    var useFlow_0 : bool;
    if(((gid_3.x) >= outW_1))
    {
        useFlow_0 = true;
    }
    else
    {
        useFlow_0 = ((gid_3.y) >= outH_1);
    }
    if(useFlow_0)
    {
        return;
    }
    var srcW_1 : u32 = u32(max(u_live_0.p0_0.z, 1.0f));
    var srcH_1 : u32 = u32(max(u_live_0.p0_0.w, 1.0f));
    var _S99 : f32 = max(u_live_0.p1_0.x, 9.9999997473787516e-05f);
    var seed_2 : u32 = (bitcast<u32>((u_live_0.p1_0.y)));
    var tileOff_1 : vec2<f32> = u_live_0.p1_0.zw;
    var meanAlb_1 : vec3<f32> = u_live_0.p2_0.xyz;
    var contrastAmt_1 : f32 = clamp(u_live_0.p2_0.w, 0.0f, 1.0f);
    var meanRgh_1 : f32 = clamp(u_live_0.p3_0.x, 0.045000001788139343f, 0.98000001907348633f);
    var rotFlags_1 : u32 = u32(max(u_live_0.p3_0.y, 0.0f));
    var wrapPeriod_2 : i32 = i32(round(max(u_live_0.p3_0.z, 0.0f)));
    var heightSharp_1 : f32 = clamp(u_live_0.p3_0.w, 0.0f, 1.0f);
    var uvRepeat_1 : f32;
    if(((u_live_0.p4_0.x) >= 9.9990000308025628e-05f))
    {
        uvRepeat_1 = u_live_0.p4_0.x;
    }
    else
    {
        uvRepeat_1 = 1.0f;
    }
    var nr_4 : f32;
    if(((u_live_0.p4_0.y) > 0.0f))
    {
        nr_4 = clamp(u_live_0.p4_0.y, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_4 = 1.0f;
    }
    var flowStrength_0 : f32 = u_live_0.p4_0.z;
    var linearAlb_3 : bool = ((u_live_0.p4_0.w) >= 0.5f);
    var flowW_0 : u32 = u32(max(u_live_0.p5_0.x, 1.0f));
    var flowH_0 : u32 = u32(max(u_live_0.p5_0.y, 1.0f));
    var _S100 : vec2<u32> = gid_3.xy;
    var _S101 : f32 = f32(outW_1);
    var _S102 : f32 = f32(outH_1);
    var uv_3 : vec2<f32> = (vec2<f32>(_S100) + vec2<f32>(0.5f)) / vec2<f32>(_S101, _S102) * vec2<f32>(uvRepeat_1) + tileOff_1;
    var _S103 : vec2<f32> = vec2<f32>(_S99);
    var p_4 : vec2<f32> = uv_3 * _S103;
    var _S104 : f32 = p_4.y;
    var skewed_1 : vec2<f32> = vec2<f32>(p_4.x - 0.5f * _S104, _S104);
    var _S105 : vec2<f32> = floor(skewed_1);
    var _S106 : vec2<i32> = vec2<i32>(_S105);
    var f_1 : vec2<f32> = skewed_1 - _S105;
    var _S107 : f32 = f_1.x;
    var _S108 : f32 = f_1.y;
    var e1_1 : vec2<i32>;
    if((_S107 > _S108))
    {
        e1_1 = vec2<i32>(i32(1), i32(0));
    }
    else
    {
        e1_1 = vec2<i32>(i32(0), i32(1));
    }
    var v1_u_1 : vec2<i32> = _S106 + e1_1;
    var v2_u_1 : vec2<i32> = _S106 + vec2<i32>(i32(1), i32(1));
    var w0_1 : f32 = 1.0f - max(_S107, _S108);
    var w1_1 : f32 = abs(_S107 - _S108);
    var _S109 : f32 = min(_S107, _S108);
    var _S110 : bool = (wrapPeriod_2 > i32(0));
    var v0_1 : vec2<i32>;
    var v1_1 : vec2<i32>;
    var v2_1 : vec2<i32>;
    if(_S110)
    {
        var wpX_2 : u32 = u32(wrapPeriod_2);
        var wpY_1 : u32 = wpX_2 * u32(2);
        var _S111 : i32 = ar_wrap_i_0(_S106.x, wpX_2);
        var _S112 : i32 = ar_wrap_i_0(_S106.y, wpY_1);
        var _S113 : vec2<i32> = vec2<i32>(_S111, _S112);
        var _S114 : i32 = ar_wrap_i_0(v1_u_1.x, wpX_2);
        var _S115 : i32 = ar_wrap_i_0(v1_u_1.y, wpY_1);
        var _S116 : vec2<i32> = vec2<i32>(_S114, _S115);
        var _S117 : i32 = ar_wrap_i_0(v2_u_1.x, wpX_2);
        var _S118 : i32 = ar_wrap_i_0(v2_u_1.y, wpY_1);
        var _S119 : vec2<i32> = vec2<i32>(_S117, _S118);
        v0_1 = _S113;
        v1_1 = _S116;
        v2_1 = _S119;
    }
    else
    {
        v0_1 = _S106;
        v1_1 = v1_u_1;
        v2_1 = v2_u_1;
    }
    var h0_1 : vec3<f32> = ar_hash3_0(v0_1, seed_2);
    var h1_1 : vec3<f32> = ar_hash3_0(v1_1, seed_2);
    var h2_1 : vec3<f32> = ar_hash3_0(v2_1, seed_2);
    var f1_1 : vec2<f32> = f_1 - vec2<f32>(f32(e1_1.x), f32(e1_1.y));
    const _S120 : vec2<f32> = vec2<f32>(1.0f, 1.0f);
    var f2_1 : vec2<f32> = f_1 - _S120;
    var d0_1 : vec2<f32> = vec2<f32>(_S107 + 0.5f * _S108, _S108) / _S103;
    var _S121 : f32 = f1_1.y;
    var d1_1 : vec2<f32> = vec2<f32>(f1_1.x + 0.5f * _S121, _S121) / _S103;
    var _S122 : f32 = f2_1.y;
    var d2_1 : vec2<f32> = vec2<f32>(f2_1.x + 0.5f * _S122, _S122) / _S103;
    var isDiscrete_0 : bool = (rotFlags_1 <= u32(2));
    var _S123 : bool = rotFlags_1 == u32(2);
    var r0_1 : u32;
    if(_S123)
    {
        r0_1 = (u32(h0_1.z * 4.0f) & (u32(3)));
    }
    else
    {
        if(rotFlags_1 == u32(1))
        {
            if(((h0_1.z) > 0.5f))
            {
                r0_1 = u32(1);
            }
            else
            {
                r0_1 = u32(0);
            }
        }
        else
        {
            r0_1 = u32(0);
        }
    }
    var r1_1 : u32;
    if(_S123)
    {
        r1_1 = (u32(h1_1.z * 4.0f) & (u32(3)));
    }
    else
    {
        if(rotFlags_1 == u32(1))
        {
            if(((h1_1.z) > 0.5f))
            {
                r1_1 = u32(1);
            }
            else
            {
                r1_1 = u32(0);
            }
        }
        else
        {
            r1_1 = u32(0);
        }
    }
    var r2_1 : u32;
    if(_S123)
    {
        r2_1 = (u32(h2_1.z * 4.0f) & (u32(3)));
    }
    else
    {
        if(rotFlags_1 == u32(1))
        {
            if(((h2_1.z) > 0.5f))
            {
                r2_1 = u32(1);
            }
            else
            {
                r2_1 = u32(0);
            }
        }
        else
        {
            r2_1 = u32(0);
        }
    }
    var _S124 : bool = rotFlags_1 == u32(4);
    if(_S124)
    {
        useFlow_0 = true;
    }
    else
    {
        useFlow_0 = rotFlags_1 == u32(5);
    }
    if(useFlow_0)
    {
        useFlow_0 = ((abs(flowStrength_0)) > 9.99999997475242708e-07f);
    }
    else
    {
        useFlow_0 = false;
    }
    var dpsi_du_0 : f32;
    var dpsi_dv_0 : f32;
    var phi0_0 : f32;
    var phi1_0 : f32;
    var psi0_0 : f32;
    var psi1_0 : f32;
    var psi2_0 : f32;
    if(useFlow_0)
    {
        var invUvRep_1 : f32 = 1.0f / uvRepeat_1;
        var _S125 : vec2<f32> = vec2<f32>(invUvRep_1);
        var uvFlow_2 : vec2<f32> = uv_3 * _S125;
        var alphaC_0 : f32 = 0.0f;
        var alphaCLenSq_0 : f32 = 0.0f;
        var _S126 : bool = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2, flowW_0, flowH_0, &(alphaC_0), &(alphaCLenSq_0));
        if(_S126)
        {
            var epsU_0 : f32 = 0.5f / _S101;
            var epsV_0 : f32 = 0.5f / _S102;
            var _S127 : f32 = alphaC_0;
            var _S128 : f32 = alphaC_0;
            var _S129 : f32 = alphaC_0;
            var _S130 : f32 = alphaC_0;
            var tmpA_0 : f32 = 0.0f;
            var tmpL_0 : f32 = 0.0f;
            var _S131 : vec2<f32> = vec2<f32>(epsU_0, 0.0f);
            var _S132 : bool = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2 + _S131, flowW_0, flowH_0, &(tmpA_0), &(tmpL_0));
            if(_S132)
            {
                dpsi_du_0 = tmpA_0;
            }
            else
            {
                dpsi_du_0 = _S127;
            }
            var _S133 : bool = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2 - _S131, flowW_0, flowH_0, &(tmpA_0), &(tmpL_0));
            if(_S133)
            {
                dpsi_dv_0 = tmpA_0;
            }
            else
            {
                dpsi_dv_0 = _S128;
            }
            var _S134 : vec2<f32> = vec2<f32>(0.0f, epsV_0);
            var _S135 : bool = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2 + _S134, flowW_0, flowH_0, &(tmpA_0), &(tmpL_0));
            if(_S135)
            {
                phi0_0 = tmpA_0;
            }
            else
            {
                phi0_0 = _S129;
            }
            var _S136 : bool = ar_sample_flow_alpha_exact_0(flowTex_0, uvFlow_2 - _S134, flowW_0, flowH_0, &(tmpA_0), &(tmpL_0));
            if(_S136)
            {
                phi1_0 = tmpA_0;
            }
            else
            {
                phi1_0 = _S130;
            }
            var _S137 : f32 = ar_angle_diff_0(dpsi_du_0, dpsi_dv_0) / (2.0f * epsU_0 * uvRepeat_1) * flowStrength_0;
            var _S138 : f32 = ar_angle_diff_0(phi0_0, phi1_0) / (2.0f * epsV_0 * uvRepeat_1) * flowStrength_0;
            if(((abs(flowStrength_0 - round(flowStrength_0))) > 9.9999997473787516e-06f))
            {
                var exactPeriodic_1 : bool;
                if(_S110)
                {
                    var _S139 : f32 = f32(wrapPeriod_2);
                    exactPeriodic_1 = ((abs(_S99 * uvRepeat_1 - 2.0f * _S139)) <= (0.0010000000474974513f * _S139));
                }
                else
                {
                    exactPeriodic_1 = false;
                }
                var c0Flow_0 : vec2<f32> = ar_canonical_flow_center_0(_S106, _S99, invUvRep_1, wrapPeriod_2, exactPeriodic_1);
                var c1Flow_0 : vec2<f32> = ar_canonical_flow_center_0(v1_u_1, _S99, invUvRep_1, wrapPeriod_2, exactPeriodic_1);
                var c2Flow_0 : vec2<f32> = ar_canonical_flow_center_0(v2_u_1, _S99, invUvRep_1, wrapPeriod_2, exactPeriodic_1);
                var maxTurnUV_1 : vec2<f32> = u_live_0.p5_0.zw;
                if((w0_1 >= 9.9999997473787516e-05f))
                {
                    uvRepeat_1 = ar_lift_cell_flow_alpha_0(flowTex_0, c0Flow_0, d0_1 * _S125, flowW_0, flowH_0, maxTurnUV_1, alphaC_0, alphaCLenSq_0) * flowStrength_0;
                }
                else
                {
                    uvRepeat_1 = alphaC_0 * flowStrength_0;
                }
                if((w1_1 >= 9.9999997473787516e-05f))
                {
                    dpsi_du_0 = ar_lift_cell_flow_alpha_0(flowTex_0, c1Flow_0, d1_1 * _S125, flowW_0, flowH_0, maxTurnUV_1, alphaC_0, alphaCLenSq_0) * flowStrength_0;
                }
                else
                {
                    dpsi_du_0 = alphaC_0 * flowStrength_0;
                }
                if((_S109 >= 9.9999997473787516e-05f))
                {
                    dpsi_dv_0 = ar_lift_cell_flow_alpha_0(flowTex_0, c2Flow_0, d2_1 * _S125, flowW_0, flowH_0, maxTurnUV_1, alphaC_0, alphaCLenSq_0) * flowStrength_0;
                }
                else
                {
                    dpsi_dv_0 = alphaC_0 * flowStrength_0;
                }
                psi0_0 = uvRepeat_1;
                psi1_0 = dpsi_du_0;
                psi2_0 = dpsi_dv_0;
            }
            else
            {
                var psi_0 : f32 = alphaC_0 * flowStrength_0;
                psi0_0 = psi_0;
                psi1_0 = psi_0;
                psi2_0 = psi_0;
            }
            dpsi_du_0 = _S137;
            dpsi_dv_0 = _S138;
        }
        else
        {
            psi0_0 = 0.0f;
            psi1_0 = 0.0f;
            psi2_0 = 0.0f;
            dpsi_du_0 = 0.0f;
            dpsi_dv_0 = 0.0f;
        }
    }
    else
    {
        psi0_0 = 0.0f;
        psi1_0 = 0.0f;
        psi2_0 = 0.0f;
        dpsi_du_0 = 0.0f;
        dpsi_dv_0 = 0.0f;
    }
    const _S140 : vec2<f32> = vec2<f32>(1.0f, 0.0f);
    const _S141 : vec2<f32> = vec2<f32>(0.0f, 1.0f);
    var uv0_1 : vec2<f32>;
    var uv1_1 : vec2<f32>;
    var uv2_1 : vec2<f32>;
    var j0c0_0 : vec2<f32>;
    var j0c1_0 : vec2<f32>;
    var j1c0_0 : vec2<f32>;
    var j1c1_0 : vec2<f32>;
    var j2c0_0 : vec2<f32>;
    var j2c1_0 : vec2<f32>;
    if(isDiscrete_0)
    {
        var _S142 : vec2<f32> = ar_rot_uv_0(uv_3, r1_1) + h1_1.xy;
        var _S143 : vec2<f32> = ar_rot_uv_0(uv_3, r2_1) + h2_1.xy;
        uv0_1 = ar_rot_uv_0(uv_3, r0_1) + h0_1.xy;
        uv1_1 = _S142;
        uv2_1 = _S143;
        j0c0_0 = _S140;
        j0c1_0 = _S141;
        j1c0_0 = _S140;
        j1c1_0 = _S141;
        j2c0_0 = _S140;
        j2c1_0 = _S141;
    }
    else
    {
        var phi2_0 : f32;
        if(rotFlags_1 == u32(3))
        {
            var _S144 : f32 = h1_1.z * 6.2831854820251465f;
            var _S145 : f32 = h2_1.z * 6.2831854820251465f;
            phi0_0 = h0_1.z * 6.2831854820251465f;
            phi1_0 = _S144;
            phi2_0 = _S145;
        }
        else
        {
            if(_S124)
            {
                phi0_0 = psi0_0;
                phi1_0 = psi1_0;
                phi2_0 = psi2_0;
            }
            else
            {
                if(rotFlags_1 == u32(5))
                {
                    if(((h0_1.z) > 0.5f))
                    {
                        uvRepeat_1 = 3.1415927410125732f;
                    }
                    else
                    {
                        uvRepeat_1 = 0.0f;
                    }
                    var _S146 : f32 = psi0_0 + uvRepeat_1;
                    if(((h1_1.z) > 0.5f))
                    {
                        uvRepeat_1 = 3.1415927410125732f;
                    }
                    else
                    {
                        uvRepeat_1 = 0.0f;
                    }
                    var _S147 : f32 = psi1_0 + uvRepeat_1;
                    if(((h2_1.z) > 0.5f))
                    {
                        uvRepeat_1 = 3.1415927410125732f;
                    }
                    else
                    {
                        uvRepeat_1 = 0.0f;
                    }
                    var _S148 : f32 = psi2_0 + uvRepeat_1;
                    phi0_0 = _S146;
                    phi1_0 = _S147;
                    phi2_0 = _S148;
                }
                else
                {
                    phi0_0 = 0.0f;
                    phi1_0 = 0.0f;
                    phi2_0 = 0.0f;
                }
            }
        }
        var c0_2 : f32 = cos(phi0_0);
        var s0a_2 : f32 = sin(phi0_0);
        var c1_2 : f32 = cos(phi1_0);
        var s1a_2 : f32 = sin(phi1_0);
        var c2_2 : f32 = cos(phi2_0);
        var s2a_2 : f32 = sin(phi2_0);
        var _S149 : f32 = d0_1.x;
        var _S150 : f32 = d0_1.y;
        var _S151 : f32 = c0_2 * _S149 + s0a_2 * _S150;
        var _S152 : f32 = - s0a_2;
        var _S153 : f32 = _S152 * _S149 + c0_2 * _S150;
        var _S154 : f32 = d1_1.x;
        var _S155 : f32 = d1_1.y;
        var _S156 : f32 = c1_2 * _S154 + s1a_2 * _S155;
        var _S157 : f32 = - s1a_2;
        var _S158 : f32 = _S157 * _S154 + c1_2 * _S155;
        var _S159 : f32 = d2_1.x;
        var _S160 : f32 = d2_1.y;
        var _S161 : f32 = c2_2 * _S159 + s2a_2 * _S160;
        var _S162 : f32 = - s2a_2;
        var _S163 : f32 = _S162 * _S159 + c2_2 * _S160;
        var _S164 : vec2<f32> = vec2<f32>(_S156, _S158) + h1_1.xy;
        var _S165 : vec2<f32> = vec2<f32>(_S161, _S163) + h2_1.xy;
        var dRot0_0 : vec2<f32> = vec2<f32>(_S153, - _S151);
        var dRot1_0 : vec2<f32> = vec2<f32>(_S158, - _S156);
        var dRot2_0 : vec2<f32> = vec2<f32>(_S163, - _S161);
        var _S166 : vec2<f32> = vec2<f32>(c0_2, _S152) + dRot0_0 * vec2<f32>(dpsi_du_0);
        var _S167 : vec2<f32> = vec2<f32>(s0a_2, c0_2) + dRot0_0 * vec2<f32>(dpsi_dv_0);
        var _S168 : vec2<f32> = vec2<f32>(c1_2, _S157) + dRot1_0 * vec2<f32>(dpsi_du_0);
        var _S169 : vec2<f32> = vec2<f32>(s1a_2, c1_2) + dRot1_0 * vec2<f32>(dpsi_dv_0);
        var _S170 : vec2<f32> = vec2<f32>(c2_2, _S162) + dRot2_0 * vec2<f32>(dpsi_du_0);
        var _S171 : vec2<f32> = vec2<f32>(s2a_2, c2_2) + dRot2_0 * vec2<f32>(dpsi_dv_0);
        uv0_1 = vec2<f32>(_S151, _S153) + h0_1.xy;
        uv1_1 = _S164;
        uv2_1 = _S165;
        j0c0_0 = _S166;
        j0c1_0 = _S167;
        j1c0_0 = _S168;
        j1c1_0 = _S169;
        j2c0_0 = _S170;
        j2c1_0 = _S171;
    }
    var a0_1 : vec4<f32> = (textureSampleLevel((inTex0_0), (arWrapSampler_0), (uv0_1), (0.0f)));
    var a1_1 : vec4<f32> = (textureSampleLevel((inTex0_0), (arWrapSampler_0), (uv1_1), (0.0f)));
    var a2_1 : vec4<f32> = (textureSampleLevel((inTex0_0), (arWrapSampler_0), (uv2_1), (0.0f)));
    var n0_1 : vec4<f32> = ar_bilerp_tex_0(inTex1_0, uv0_1, srcW_1, srcH_1);
    var n1_1 : vec4<f32> = ar_bilerp_tex_0(inTex1_0, uv1_1, srcW_1, srcH_1);
    var n2_1 : vec4<f32> = ar_bilerp_tex_0(inTex1_0, uv2_1, srcW_1, srcH_1);
    var _S172 : f32 = heightSharp_1 * 1.5f;
    var _S173 : f32 = n0_1.w;
    var s0_1 : f32 = w0_1 * max(1.0f + _S172 * (_S173 - 0.5f), 0.15000000596046448f);
    var _S174 : f32 = n1_1.w;
    var s1_1 : f32 = w1_1 * max(1.0f + _S172 * (_S174 - 0.5f), 0.15000000596046448f);
    var _S175 : f32 = n2_1.w;
    var s2_1 : f32 = _S109 * max(1.0f + _S172 * (_S175 - 0.5f), 0.15000000596046448f);
    var p0_2 : f32 = s0_1 * s0_1 * s0_1;
    var p1_2 : f32 = s1_1 * s1_1 * s1_1;
    var p2_2 : f32 = s2_1 * s2_1 * s2_1;
    var invSum_1 : f32 = 1.0f / max(p0_2 + p1_2 + p2_2, 9.99999997475242708e-07f);
    var W0_1 : f32 = p0_2 * invSum_1;
    var W1_1 : f32 = p1_2 * invSum_1;
    var W2_1 : f32 = p2_2 * invSum_1;
    var invVar_1 : f32 = mix(1.0f, min(1.0f / sqrt(max(W0_1 * W0_1 + W1_1 * W1_1 + W2_1 * W2_1, 0.34000000357627869f)), 1.5499999523162842f), contrastAmt_1);
    var albOut_2 : vec3<f32>;
    if(linearAlb_3)
    {
        albOut_2 = clamp(meanAlb_1 + (vec3<f32>(W0_1) * a0_1.xyz + vec3<f32>(W1_1) * a1_1.xyz + vec3<f32>(W2_1) * a2_1.xyz - meanAlb_1) * vec3<f32>(invVar_1), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    else
    {
        albOut_2 = linear_to_srgb_0(clamp(meanAlb_1 + (vec3<f32>(W0_1) * srgb_to_linear_0(a0_1.xyz) + vec3<f32>(W1_1) * srgb_to_linear_0(a1_1.xyz) + vec3<f32>(W2_1) * srgb_to_linear_0(a2_1.xyz) - meanAlb_1) * vec3<f32>(invVar_1), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f)));
    }
    var rghOut_1 : f32 = clamp(meanRgh_1 + (W0_1 * a0_1.w + W1_1 * a1_1.w + W2_1 * a2_1.w - meanRgh_1) * invVar_1, 0.045000001788139343f, 0.98000001907348633f);
    var N0_1 : vec3<f32>;
    var N1_1 : vec3<f32>;
    var N2_1 : vec3<f32>;
    if(isDiscrete_0)
    {
        var _S176 : vec2<f32> = vec2<f32>(2.0f);
        var _S177 : vec2<f32> = vec2<f32>(1.0f);
        var nx0_1 : vec2<f32> = ar_rot_nxy_0((n0_1.xy * _S176 - _S177) * vec2<f32>(nr_4), r0_1);
        var nx1_1 : vec2<f32> = ar_rot_nxy_0((n1_1.xy * _S176 - _S177) * vec2<f32>(nr_4), r1_1);
        var nx2_1 : vec2<f32> = ar_rot_nxy_0((n2_1.xy * _S176 - _S177) * vec2<f32>(nr_4), r2_1);
        var _S178 : vec3<f32> = normalize(vec3<f32>(nx1_1, sqrt(max(1.0f - dot(nx1_1, nx1_1), 0.0099999997764825821f))));
        var _S179 : vec3<f32> = normalize(vec3<f32>(nx2_1, sqrt(max(1.0f - dot(nx2_1, nx2_1), 0.0099999997764825821f))));
        N0_1 = normalize(vec3<f32>(nx0_1, sqrt(max(1.0f - dot(nx0_1, nx0_1), 0.0099999997764825821f))));
        N1_1 = _S178;
        N2_1 = _S179;
    }
    else
    {
        var _S180 : vec3<f32> = ar_covariant_normal_gl_0(n1_1.xy, nr_4, j1c0_0, j1c1_0);
        var _S181 : vec3<f32> = ar_covariant_normal_gl_0(n2_1.xy, nr_4, j2c0_0, j2c1_0);
        N0_1 = ar_covariant_normal_gl_0(n0_1.xy, nr_4, j0c0_0, j0c1_0);
        N1_1 = _S180;
        N2_1 = _S181;
    }
    var Nout_1 : vec3<f32> = normalize(vec3<f32>(W0_1) * N0_1 + vec3<f32>(W1_1) * N1_1 + vec3<f32>(W2_1) * N2_1);
    var nEnc_2 : vec2<f32>;
    if((nr_4 < 0.99989998340606689f))
    {
        nEnc_2 = clamp(Nout_1.xy / vec2<f32>(nr_4), vec2<f32>(-1.0f, -1.0f), _S120);
    }
    else
    {
        nEnc_2 = Nout_1.xy;
    }
    var aoOut_1 : f32 = clamp(W0_1 * n0_1.z + W1_1 * n1_1.z + W2_1 * n2_1.z, 0.0f, 1.0f);
    var hOut_1 : f32 = clamp(W0_1 * _S173 + W1_1 * _S174 + W2_1 * _S175, 0.0f, 1.0f);
    textureStore((outTex0_0), (_S100), (vec4<f32>(albOut_2, rghOut_1)));
    textureStore((outTex1_0), (_S100), (vec4<f32>(0.5f + 0.5f * nEnc_2.x, 0.5f + 0.5f * nEnc_2.y, aoOut_1, hOut_1)));
    return;
}

