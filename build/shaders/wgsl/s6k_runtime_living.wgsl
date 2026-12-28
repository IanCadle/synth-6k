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
        var dCoat_0 : f32 = pat_0 * max(lp_0.coatKcDepth_0.w, 0.5f) * smoothstep(0.2199999988079071f, 0.85000002384185791f, (smoothstep(0.56000000238418579f, 0.15999999642372131f, o_0.height_0) * 0.64999997615814209f + smoothstep(0.86000001430511475f, 0.30000001192092896f, o_0.ao_0) * 0.85000002384185791f) * (0.5f + 0.5f * max(worldUpDot_0, 0.0f)));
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
    var pa_0 : vec2<f32> = p_0 - a_1;
    var ba_0 : vec2<f32> = b_1 - a_1;
    var ba_1 : vec2<f32>;
    var pa_1 : vec2<f32>;
    if(doWrap_0)
    {
        var pa_2 : vec2<f32> = pa_0 - round(pa_0 / texDim_0) * texDim_0;
        ba_1 = ba_0 - round(ba_0 / texDim_0) * texDim_0;
        pa_1 = pa_2;
    }
    else
    {
        ba_1 = ba_0;
        pa_1 = pa_0;
    }
    var _S18 : bool;
    if((isCapsule_0 > 0.5f))
    {
        _S18 = ((dot(ba_1, ba_1)) > 9.9999997473787516e-05f);
    }
    else
    {
        _S18 = false;
    }
    if(_S18)
    {
        return length(pa_1 - ba_1 * vec2<f32>(clamp(dot(pa_1, ba_1) / dot(ba_1, ba_1), 0.0f, 1.0f)));
    }
    return length(pa_1);
}

fn spot_height_profile_0( d_0 : f32,  radius_0 : f32,  heightDelta_0 : f32,  rimStrength_0 : f32) -> f32
{
    var u_0 : f32 = d_0 / max(radius_0, 1.0f);
    if((u_0 >= 1.3500000238418579f))
    {
        return 0.0f;
    }
    var core_0 : f32 = 1.0f - smoothstep(0.0f, 1.0f, u_0);
    var core_1 : f32 = core_0 * core_0 * (3.0f - 2.0f * core_0);
    var _S19 : bool;
    if((rimStrength_0 > 9.9999997473787516e-05f))
    {
        _S19 = (heightDelta_0 < 0.0f);
    }
    else
    {
        _S19 = false;
    }
    var rim_0 : f32;
    if(_S19)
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

@compute
@workgroup_size(8, 8, 1)
fn cs_spot_edit(@builtin(global_invocation_id) gid_1 : vec3<u32>)
{
    var dirtyX_0 : u32 = u32(max(u_live_0.p3_0.x, 0.0f));
    var dirtyY_0 : u32 = u32(max(u_live_0.p3_0.y, 0.0f));
    var dirtyH_0 : u32 = u32(max(u_live_0.p3_0.w, 0.0f));
    var _S20 : u32 = gid_1.x;
    var _S21 : bool;
    if((_S20 >= u32(max(u_live_0.p3_0.z, 0.0f))))
    {
        _S21 = true;
    }
    else
    {
        _S21 = ((gid_1.y) >= dirtyH_0);
    }
    if(_S21)
    {
        return;
    }
    var texW_0 : u32 = u32(max(u_live_0.p4_0.x, 1.0f));
    var texH_0 : u32 = u32(max(u_live_0.p4_0.y, 1.0f));
    var px_0 : u32 = dirtyX_0 + _S20;
    var py_0 : u32 = dirtyY_0 + gid_1.y;
    if((px_0 >= texW_0))
    {
        _S21 = true;
    }
    else
    {
        _S21 = (py_0 >= texH_0);
    }
    if(_S21)
    {
        return;
    }
    var doWrap_1 : bool = ((u_live_0.p4_0.z) > 0.5f);
    var texDim_1 : vec2<f32> = vec2<f32>(f32(texW_0), f32(texH_0));
    var pos_0 : vec2<f32> = vec2<f32>(f32(px_0) + 0.5f, f32(py_0) + 0.5f);
    var a_2 : vec2<f32> = u_live_0.p0_0.xy;
    var b_2 : vec2<f32> = u_live_0.p0_0.zw;
    var _S22 : f32 = max(u_live_0.p1_0.x, 1.0f);
    var heightDelta_1 : f32 = u_live_0.p1_0.y;
    var wetAmt_0 : f32 = clamp(u_live_0.p1_0.z, 0.0f, 1.0f);
    var patAmt_0 : f32 = clamp(u_live_0.p1_0.w, 0.0f, 1.0f);
    var wearAmt_0 : f32 = clamp(u_live_0.p2_0.x, 0.0f, 1.0f);
    var rimStr_0 : f32 = clamp(u_live_0.p2_0.y, 0.0f, 1.0f);
    var _S23 : f32 = max(u_live_0.p2_0.z, 0.0f);
    var isCap_0 : f32 = u_live_0.p2_0.w;
    var dC_0 : f32 = spot_signed_dist_0(pos_0, a_2, b_2, isCap_0, texDim_1, doWrap_1);
    var u_1 : f32 = dC_0 / _S22;
    var _S24 : vec3<i32> = vec3<i32>(i32(px_0), i32(py_0), i32(0));
    var t0_1 : vec4<f32> = (textureLoad((inTex0_0), ((_S24)).xy, ((_S24)).z));
    var t1_1 : vec4<f32> = (textureLoad((inTex1_0), ((_S24)).xy, ((_S24)).z));
    if((u_1 >= 1.3799999952316284f))
    {
        var _S25 : vec2<u32> = gid_1.xy;
        textureStore((outTex0_0), (_S25), (t0_1));
        textureStore((outTex1_0), (_S25), (t1_1));
        return;
    }
    var dhC_0 : f32 = spot_height_profile_0(dC_0, _S22, heightDelta_1, rimStr_0);
    var wetMask_0 : f32 = 1.0f - smoothstep(0.15000000596046448f, 1.0499999523162842f, u_1);
    var wetMask_1 : f32 = wetMask_0 * wetMask_0 * (3.0f - 2.0f * wetMask_0);
    var s_2 : S6kSample_0 = unpack_s6k_texels_0(t0_1, t1_1);
    s_2.height_0 = clamp(s_2.height_0 + dhC_0, 0.0f, 1.0f);
    if((dhC_0 < -9.9999997473787516e-05f))
    {
        s_2.ao_0 = clamp(s_2.ao_0 * (1.0f + dhC_0 * 0.44999998807907104f), 0.11999999731779099f, 1.0f);
    }
    if(((abs(heightDelta_1)) > 9.9999997473787516e-06f))
    {
        _S21 = (_S23 > 9.9999997473787516e-06f);
    }
    else
    {
        _S21 = false;
    }
    if(_S21)
    {
        const _S26 : vec2<f32> = vec2<f32>(1.0f, 0.0f);
        const _S27 : vec2<f32> = vec2<f32>(0.0f, 1.0f);
        var nxy_1 : vec2<f32> = s_2.normalTS_0.xy + vec2<f32>(- ((spot_height_profile_0(spot_signed_dist_0(pos_0 + _S26, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S22, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S26, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S22, heightDelta_1, rimStr_0)) * 0.5f), - ((spot_height_profile_0(spot_signed_dist_0(pos_0 + _S27, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S22, heightDelta_1, rimStr_0) - spot_height_profile_0(spot_signed_dist_0(pos_0 - _S27, a_2, b_2, isCap_0, texDim_1, doWrap_1), _S22, heightDelta_1, rimStr_0)) * 0.5f)) * vec2<f32>((_S23 * _S22 * 0.34999999403953552f));
        var l_0 : f32 = length(nxy_1);
        var nxy_2 : vec2<f32>;
        if((l_0 > 0.93999999761581421f))
        {
            nxy_2 = nxy_1 * vec2<f32>((0.93999999761581421f / max(l_0, 9.99999997475242708e-07f)));
        }
        else
        {
            nxy_2 = nxy_1;
        }
        s_2.normalTS_0 = normalize(vec3<f32>(nxy_2, sqrt(max(1.0f - dot(nxy_2, nxy_2), 0.0024999999441206455f))));
    }
    if((wetMask_1 > 9.9999997473787516e-05f))
    {
        if((wetAmt_0 > 9.9999997473787516e-05f))
        {
            _S21 = true;
        }
        else
        {
            _S21 = (patAmt_0 > 9.9999997473787516e-05f);
        }
        if(_S21)
        {
            _S21 = true;
        }
        else
        {
            _S21 = (wearAmt_0 > 9.9999997473787516e-05f);
        }
    }
    else
    {
        _S21 = false;
    }
    if(_S21)
    {
        var lp_2 : S6kLiveParams_0;
        lp_2.wetPatinaWearRgh_0 = vec4<f32>(wetAmt_0 * wetMask_1, patAmt_0 * wetMask_1, wearAmt_0 * wetMask_1, u_live_0.p6_0.w * wetMask_1);
        lp_2.coatKcDepth_0 = u_live_0.p5_0;
        lp_2.coatScMeanRgh_0 = vec4<f32>(u_live_0.p6_0.xyz, 0.64999997615814209f);
        lp_2.meanAlbNonTile_0 = vec4<f32>(0.30000001192092896f, 0.30000001192092896f, 0.30000001192092896f, 0.0f);
        s_2 = apply_s6k_living_material_0(s_2, lp_2, 0.89999997615814209f);
    }
    var _S28 : vec2<u32> = gid_1.xy;
    textureStore((outTex0_0), (_S28), (vec4<f32>(linear_to_srgb_0(s_2.albedo_0), s_2.roughness_0)));
    textureStore((outTex1_0), (_S28), (vec4<f32>(0.5f + 0.5f * s_2.normalTS_0.x, 0.5f + 0.5f * s_2.normalTS_0.y, s_2.ao_0, s_2.height_0)));
    return;
}

fn ar_wrap_i_0( v_0 : i32,  p_1 : u32) -> i32
{
    return v_0 - i32(floor(f32(v_0) / f32(p_1))) * i32(p_1);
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
    var _S29 : vec2<f32> = floor(p_2);
    var _S30 : vec2<i32> = vec2<i32>(_S29);
    var fr_0 : vec2<f32> = p_2 - _S29;
    var x0_0 : i32 = ar_wrap_i_0(_S30.x, w_2);
    var y0_0 : i32 = ar_wrap_i_0(_S30.y, h_1);
    var _S31 : i32 = x0_0 + i32(1);
    var x1_0 : i32;
    if((_S31 >= i32(w_2)))
    {
        x1_0 = i32(0);
    }
    else
    {
        x1_0 = _S31;
    }
    var _S32 : i32 = y0_0 + i32(1);
    var y1_0 : i32;
    if((_S32 >= i32(h_1)))
    {
        y1_0 = i32(0);
    }
    else
    {
        y1_0 = _S32;
    }
    var _S33 : vec3<i32> = vec3<i32>(x0_0, y0_0, i32(0));
    var _S34 : vec3<i32> = vec3<i32>(x1_0, y0_0, i32(0));
    var _S35 : vec3<i32> = vec3<i32>(x0_0, y1_0, i32(0));
    var _S36 : vec3<i32> = vec3<i32>(x1_0, y1_0, i32(0));
    var _S37 : vec4<f32> = vec4<f32>(fr_0.x);
    return mix(mix((textureLoad((tex_0), ((_S33)).xy, ((_S33)).z)), (textureLoad((tex_0), ((_S34)).xy, ((_S34)).z)), _S37), mix((textureLoad((tex_0), ((_S35)).xy, ((_S35)).z)), (textureLoad((tex_0), ((_S36)).xy, ((_S36)).z)), _S37), vec4<f32>(fr_0.y));
}

fn ar_rot_nxy_0( nxy_3 : vec2<f32>,  rotMode_1 : u32) -> vec2<f32>
{
    if(rotMode_1 == u32(1))
    {
        return vec2<f32>(- nxy_3.x, - nxy_3.y);
    }
    if(rotMode_1 == u32(2))
    {
        return vec2<f32>(nxy_3.y, - nxy_3.x);
    }
    if(rotMode_1 == u32(3))
    {
        return vec2<f32>(- nxy_3.y, nxy_3.x);
    }
    return nxy_3;
}

@compute
@workgroup_size(8, 8, 1)
fn cs_antirepeat_blend(@builtin(global_invocation_id) gid_2 : vec3<u32>)
{
    var outW_0 : u32 = u32(max(u_live_0.p0_0.x, 1.0f));
    var outH_0 : u32 = u32(max(u_live_0.p0_0.y, 1.0f));
    var _S38 : bool;
    if(((gid_2.x) >= outW_0))
    {
        _S38 = true;
    }
    else
    {
        _S38 = ((gid_2.y) >= outH_0);
    }
    if(_S38)
    {
        return;
    }
    var srcW_0 : u32 = u32(max(u_live_0.p0_0.z, 1.0f));
    var srcH_0 : u32 = u32(max(u_live_0.p0_0.w, 1.0f));
    var _S39 : f32 = max(u_live_0.p1_0.x, 0.25f);
    var seed_1 : u32 = u32(max(u_live_0.p1_0.y, 0.0f));
    var tileOff_0 : vec2<f32> = u_live_0.p1_0.zw;
    var meanAlb_0 : vec3<f32> = u_live_0.p2_0.xyz;
    var contrastAmt_0 : f32 = clamp(u_live_0.p2_0.w, 0.0f, 1.0f);
    var meanRgh_0 : f32 = clamp(u_live_0.p3_0.x, 0.045000001788139343f, 0.98000001907348633f);
    var rotFlags_0 : u32 = u32(max(u_live_0.p3_0.y, 0.0f));
    var wrapPeriod_0 : i32 = i32(round(max(u_live_0.p3_0.z, 0.0f)));
    var heightSharp_0 : f32 = clamp(u_live_0.p3_0.w, 0.0f, 1.0f);
    var uvRepeat_0 : f32;
    if(((u_live_0.p4_0.x) > 9.9999997473787516e-05f))
    {
        uvRepeat_0 = u_live_0.p4_0.x;
    }
    else
    {
        uvRepeat_0 = 1.0f;
    }
    var _S40 : vec2<u32> = gid_2.xy;
    var uv_2 : vec2<f32> = (vec2<f32>(_S40) + vec2<f32>(0.5f)) / vec2<f32>(f32(outW_0), f32(outH_0)) * vec2<f32>(uvRepeat_0) + tileOff_0;
    var p_3 : vec2<f32> = uv_2 * vec2<f32>(_S39);
    var _S41 : f32 = p_3.y;
    var skewed_0 : vec2<f32> = vec2<f32>(p_3.x - 0.5f * _S41, _S41);
    var _S42 : vec2<f32> = floor(skewed_0);
    var _S43 : vec2<i32> = vec2<i32>(_S42);
    var f_0 : vec2<f32> = skewed_0 - _S42;
    var _S44 : f32 = f_0.x;
    var _S45 : f32 = f_0.y;
    var v1_0 : vec2<i32>;
    if((_S44 > _S45))
    {
        v1_0 = _S43 + vec2<i32>(i32(1), i32(0));
    }
    else
    {
        v1_0 = _S43 + vec2<i32>(i32(0), i32(1));
    }
    var v2_0 : vec2<i32> = _S43 + vec2<i32>(i32(1), i32(1));
    var w0_0 : f32 = 1.0f - max(_S44, _S45);
    var w1_0 : f32 = abs(_S44 - _S45);
    var _S46 : f32 = min(_S44, _S45);
    var v0_0 : vec2<i32>;
    var v2_1 : vec2<i32>;
    if((wrapPeriod_0 > i32(0)))
    {
        var wpX_0 : u32 = u32(wrapPeriod_0);
        var wpY_0 : u32 = wpX_0 * u32(2);
        var _S47 : vec2<i32> = vec2<i32>(ar_wrap_i_0(v1_0.x, wpX_0), ar_wrap_i_0(v1_0.y, wpY_0));
        var _S48 : vec2<i32> = vec2<i32>(ar_wrap_i_0(v2_0.x, wpX_0), ar_wrap_i_0(v2_0.y, wpY_0));
        v0_0 = vec2<i32>(ar_wrap_i_0(_S43.x, wpX_0), ar_wrap_i_0(_S43.y, wpY_0));
        v1_0 = _S47;
        v2_1 = _S48;
    }
    else
    {
        v0_0 = _S43;
        v2_1 = v2_0;
    }
    var h0_0 : vec3<f32> = ar_hash3_0(v0_0, seed_1);
    var h1_0 : vec3<f32> = ar_hash3_0(v1_0, seed_1);
    var h2_0 : vec3<f32> = ar_hash3_0(v2_1, seed_1);
    var _S49 : bool = rotFlags_0 == u32(2);
    var r0_0 : u32;
    if(_S49)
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
    if(_S49)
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
    if(_S49)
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
    var uv0_0 : vec2<f32> = ar_rot_uv_0(uv_2, r0_0) + h0_0.xy;
    var uv1_0 : vec2<f32> = ar_rot_uv_0(uv_2, r1_0) + h1_0.xy;
    var uv2_0 : vec2<f32> = ar_rot_uv_0(uv_2, r2_0) + h2_0.xy;
    var a0_0 : vec4<f32> = ar_bilerp_tex_0(inTex0_0, uv0_0, srcW_0, srcH_0);
    var a1_0 : vec4<f32> = ar_bilerp_tex_0(inTex0_0, uv1_0, srcW_0, srcH_0);
    var a2_0 : vec4<f32> = ar_bilerp_tex_0(inTex0_0, uv2_0, srcW_0, srcH_0);
    var n0_0 : vec4<f32> = ar_bilerp_tex_0(inTex1_0, uv0_0, srcW_0, srcH_0);
    var n1_0 : vec4<f32> = ar_bilerp_tex_0(inTex1_0, uv1_0, srcW_0, srcH_0);
    var n2_0 : vec4<f32> = ar_bilerp_tex_0(inTex1_0, uv2_0, srcW_0, srcH_0);
    var _S50 : f32 = heightSharp_0 * 0.41999998688697815f;
    var _S51 : f32 = n0_0.w;
    var _S52 : f32 = max(w0_0 + _S50 * (_S51 - 0.5f), 9.9999997473787516e-05f);
    var _S53 : f32 = n1_0.w;
    var _S54 : f32 = max(w1_0 + _S50 * (_S53 - 0.5f), 9.9999997473787516e-05f);
    var _S55 : f32 = n2_0.w;
    var _S56 : f32 = max(_S46 + _S50 * (_S55 - 0.5f), 9.9999997473787516e-05f);
    var p0_1 : f32 = _S52 * _S52 * _S52;
    var p1_1 : f32 = _S54 * _S54 * _S54;
    var p2_1 : f32 = _S56 * _S56 * _S56;
    var invSum_0 : f32 = 1.0f / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07f);
    var W0_0 : f32 = p0_1 * invSum_0;
    var W1_0 : f32 = p1_1 * invSum_0;
    var W2_0 : f32 = p2_1 * invSum_0;
    var invVar_0 : f32 = mix(1.0f, min(1.0f / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869f)), 1.5499999523162842f), contrastAmt_0);
    var _S57 : vec3<f32> = vec3<f32>(W0_0);
    var _S58 : vec3<f32> = vec3<f32>(W1_0);
    var _S59 : vec3<f32> = vec3<f32>(W2_0);
    var _S60 : vec2<f32> = vec2<f32>(2.0f);
    var _S61 : vec2<f32> = vec2<f32>(1.0f);
    var nx0_0 : vec2<f32> = ar_rot_nxy_0(n0_0.xy * _S60 - _S61, r0_0);
    var nx1_0 : vec2<f32> = ar_rot_nxy_0(n1_0.xy * _S60 - _S61, r1_0);
    var nx2_0 : vec2<f32> = ar_rot_nxy_0(n2_0.xy * _S60 - _S61, r2_0);
    var Nout_0 : vec3<f32> = normalize(_S57 * normalize(vec3<f32>(nx0_0, sqrt(max(1.0f - dot(nx0_0, nx0_0), 0.0099999997764825821f)))) + _S58 * normalize(vec3<f32>(nx1_0, sqrt(max(1.0f - dot(nx1_0, nx1_0), 0.0099999997764825821f)))) + _S59 * normalize(vec3<f32>(nx2_0, sqrt(max(1.0f - dot(nx2_0, nx2_0), 0.0099999997764825821f)))));
    var aoOut_0 : f32 = clamp(W0_0 * n0_0.z + W1_0 * n1_0.z + W2_0 * n2_0.z, 0.0f, 1.0f);
    var hOut_0 : f32 = clamp(W0_0 * _S51 + W1_0 * _S53 + W2_0 * _S55, 0.0f, 1.0f);
    textureStore((outTex0_0), (_S40), (vec4<f32>(linear_to_srgb_0(clamp(meanAlb_0 + (_S57 * srgb_to_linear_0(a0_0.xyz) + _S58 * srgb_to_linear_0(a1_0.xyz) + _S59 * srgb_to_linear_0(a2_0.xyz) - meanAlb_0) * vec3<f32>(invVar_0), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f))), clamp(meanRgh_0 + (W0_0 * a0_0.w + W1_0 * a1_0.w + W2_0 * a2_0.w - meanRgh_0) * invVar_0, 0.045000001788139343f, 0.98000001907348633f))));
    textureStore((outTex1_0), (_S40), (vec4<f32>(0.5f + 0.5f * Nout_0.x, 0.5f + 0.5f * Nout_0.y, aoOut_0, hOut_0)));
    return;
}

