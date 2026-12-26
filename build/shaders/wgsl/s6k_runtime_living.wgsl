@binding(1) @group(0) var inTex0_0 : texture_2d<f32>;

@binding(2) @group(0) var inTex1_0 : texture_2d<f32>;

struct S6kLiveParams_std140_0
{
    @align(16) wetPatinaWearRgh_0 : vec4<f32>,
    @align(16) coatKcDepth_0 : vec4<f32>,
    @align(16) coatScMeanRgh_0 : vec4<f32>,
    @align(16) meanAlbNonTile_0 : vec4<f32>,
};

@binding(0) @group(0) var<uniform> u_live_0 : S6kLiveParams_std140_0;
@binding(3) @group(0) var outTex0_0 : texture_storage_2d<rgba8unorm, write>;

@binding(4) @group(0) var outTex1_0 : texture_storage_2d<rgba8unorm, write>;

fn srgb_to_linear_0( s_in_0 : vec3<f32>) -> vec3<f32>
{
    var s_0 : vec3<f32> = clamp(s_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_0 : vec3<f32> = pow(max((s_0 + vec3<f32>(0.05499999970197678f)) / vec3<f32>(1.0549999475479126f), vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(2.40000009536743164f, 2.40000009536743164f, 2.40000009536743164f));
    var lo_0 : vec3<f32> = s_0 / vec3<f32>(12.92000007629394531f);
    var _S1 : f32;
    if((s_0.x) <= 0.04044999927282333f)
    {
        _S1 = lo_0.x;
    }
    else
    {
        _S1 = hi_0.x;
    }
    var _S2 : f32;
    if((s_0.y) <= 0.04044999927282333f)
    {
        _S2 = lo_0.y;
    }
    else
    {
        _S2 = hi_0.y;
    }
    var _S3 : f32;
    if((s_0.z) <= 0.04044999927282333f)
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
    s_1.roughness_0 = clamp(t0_0.w, 0.04500000178813934f, 0.99000000953674316f);
    var nxy_0 : vec2<f32> = t1_0.xy * vec2<f32>(2.0f) - vec2<f32>(1.0f);
    s_1.normalTS_0 = normalize(vec3<f32>(nxy_0.x, nxy_0.y, sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.00249999994412065f))));
    s_1.ao_0 = clamp(t1_0.z, 0.0f, 1.0f);
    s_1.height_0 = clamp(t1_0.w, 0.0f, 1.0f);
    return s_1;
}

fn km_coating_0( R_sub_0 : vec3<f32>,  Kc_0 : vec3<f32>,  Sc_0 : vec3<f32>,  dc_0 : f32) -> vec3<f32>
{
    var _S4 : f32 = max(dc_0, 0.0f);
    if(_S4 <= 0.00000999999974738f)
    {
        return clamp(R_sub_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    var S_0 : vec3<f32> = max(Sc_0, vec3<f32>(0.00009999999747379f, 0.00009999999747379f, 0.00009999999747379f));
    const _S5 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    const _S6 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    var a_0 : vec3<f32> = _S5 + max(Kc_0, _S6) / S_0;
    var b_0 : vec3<f32> = sqrt(max(a_0 * a_0 - _S5, vec3<f32>(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    var ex_0 : vec3<f32> = exp(vec3<f32>(-2.0f) * b_0 * S_0 * vec3<f32>(_S4));
    var one_m_ex_0 : vec3<f32> = max(_S5 - ex_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    var one_p_ex_0 : vec3<f32> = _S5 + ex_0;
    return clamp(((_S5 - R_sub_0 * a_0) * one_m_ex_0 + R_sub_0 * b_0 * one_p_ex_0) / max((a_0 - R_sub_0) * one_m_ex_0 + b_0 * one_p_ex_0, vec3<f32>(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S6, _S5);
}

fn lekner_dorf_wet_0( R_dry_0 : vec3<f32>,  W_in_0 : f32,  R_ext_0 : f32,  r_i_max_0 : f32,  kappa_w_0 : vec3<f32>,  h_film_0 : f32) -> vec3<f32>
{
    var W_0 : f32 = clamp(W_in_0, 0.0f, 1.0f);
    var r_i_0 : f32 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);
    const _S7 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S8 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    var R0_0 : vec3<f32> = clamp(R_dry_0, _S7, _S8);
    return clamp(vec3<f32>(((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0))) * R0_0 / max(_S8 - vec3<f32>(r_i_0) * R0_0, vec3<f32>(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(vec3<f32>(-2.0f) * max(kappa_w_0, _S7) * vec3<f32>(max(h_film_0, 0.0f)) * vec3<f32>(W_0)), _S7, R0_0);
}

fn apply_s6k_living_material_0( m_0 : S6kSample_0,  lp_0 : ptr<function, S6kLiveParams_std140_0>,  worldUpDot_0 : f32) -> S6kSample_0
{
    var o_0 : S6kSample_0 = m_0;
    var _S9 : vec4<f32> = (*lp_0).wetPatinaWearRgh_0;
    var wear_0 : f32 = clamp((*lp_0).wetPatinaWearRgh_0.z, 0.0f, 1.0f);
    if(wear_0 > 0.00009999999747379f)
    {
        var wMask_0 : f32 = wear_0 * (smoothstep(0.55000001192092896f, 0.89999997615814209f, o_0.height_0) * smoothstep(0.60000002384185791f, 0.92000001668930054f, o_0.ao_0));
        o_0.albedo_0 = clamp(o_0.albedo_0 * vec3<f32>((1.0f + 0.25f * wMask_0)), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
        o_0.roughness_0 = clamp(o_0.roughness_0 - 0.23999999463558197f * wMask_0, 0.04500000178813934f, 0.98000001907348633f);
    }
    var pat_0 : f32 = clamp(_S9.y, 0.0f, 1.0f);
    if(pat_0 > 0.00009999999747379f)
    {
        var dCoat_0 : f32 = pat_0 * max((*lp_0).coatKcDepth_0.w, 0.5f) * smoothstep(0.2199999988079071f, 0.85000002384185791f, (smoothstep(0.56000000238418579f, 0.15999999642372131f, o_0.height_0) * 0.64999997615814209f + smoothstep(0.86000001430511475f, 0.30000001192092896f, o_0.ao_0) * 0.85000002384185791f) * (0.5f + 0.5f * max(worldUpDot_0, 0.0f)));
        o_0.albedo_0 = km_coating_0(o_0.albedo_0, (*lp_0).coatKcDepth_0.xyz, (*lp_0).coatScMeanRgh_0.xyz, dCoat_0);
        o_0.roughness_0 = clamp(mix(o_0.roughness_0, 0.87999999523162842f, clamp(dCoat_0 * 0.75f, 0.0f, 0.85000002384185791f)), 0.04500000178813934f, 0.98000001907348633f);
    }
    var w_0 : f32 = clamp(_S9.x, 0.0f, 1.0f);
    if(w_0 > 0.00009999999747379f)
    {
        var w_pore_0 : f32 = clamp(w_0 * (1.35000002384185791f - 0.5f * o_0.height_0), 0.0f, 1.0f);
        o_0.albedo_0 = mix(o_0.albedo_0, lekner_dorf_wet_0(o_0.albedo_0, w_pore_0, 0.0200590007007122f, 0.57999998331069946f, vec3<f32>(0.02999999932944775f, 0.05000000074505806f, 0.10000000149011612f), 0.15000000596046448f), vec3<f32>(smoothstep(0.0f, 0.34999999403953552f, w_pore_0)));
        var _S10 : f32 = max(smoothstep(0.18000000715255737f, 0.92000001668930054f, w_pore_0) * 0.55000001192092896f, smoothstep(o_0.height_0 - 0.03999999910593033f, o_0.height_0 + 0.03999999910593033f, 0.85000002384185791f * w_0 * w_0));
        o_0.roughness_0 = clamp(mix(o_0.roughness_0, 0.02800000086426735f, _S10), 0.02500000037252903f, 0.98000001907348633f);
        var nFlat_0 : vec2<f32> = mix(o_0.normalTS_0.xy, vec2<f32>(0.0f, 0.0f), vec2<f32>(_S10));
        o_0.normalTS_0 = normalize(vec3<f32>(nFlat_0, sqrt(max(1.0f - dot(nFlat_0, nFlat_0), 0.00249999994412065f))));
        o_0.ao_0 = mix(o_0.ao_0, 1.0f - (1.0f - o_0.ao_0) * 0.64999997615814209f, _S10);
    }
    o_0.roughness_0 = clamp(o_0.roughness_0 + _S9.w, 0.02500000037252903f, 0.98000001907348633f);
    return o_0;
}

fn linear_to_srgb_0( c_in_0 : vec3<f32>) -> vec3<f32>
{
    var c_0 : vec3<f32> = clamp(c_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_1 : vec3<f32> = vec3<f32>(1.0549999475479126f) * pow(max(c_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - vec3<f32>(0.05499999970197678f);
    var lo_1 : vec3<f32> = c_0 * vec3<f32>(12.92000007629394531f);
    var _S11 : f32;
    if((c_0.x) <= 0.00313080009073019f)
    {
        _S11 = lo_1.x;
    }
    else
    {
        _S11 = hi_1.x;
    }
    var _S12 : f32;
    if((c_0.y) <= 0.00313080009073019f)
    {
        _S12 = lo_1.y;
    }
    else
    {
        _S12 = hi_1.y;
    }
    var _S13 : f32;
    if((c_0.z) <= 0.00313080009073019f)
    {
        _S13 = lo_1.z;
    }
    else
    {
        _S13 = hi_1.z;
    }
    return vec3<f32>(_S11, _S12, _S13);
}

@compute
@workgroup_size(8, 8, 1)
fn cs_apply_living_preview(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var w_1 : u32;
    var h_0 : u32;
    {var dim = textureDimensions((inTex0_0));((w_1)) = dim.x;((h_0)) = dim.y;};
    var _S14 : bool;
    if((gid_0.x) >= w_1)
    {
        _S14 = true;
    }
    else
    {
        _S14 = (gid_0.y) >= h_0;
    }
    if(_S14)
    {
        return;
    }
    var _S15 : vec2<u32> = gid_0.xy;
    var _S16 : vec3<i32> = vec3<i32>(vec2<i32>(_S15), i32(0));
    var s_2 : S6kSample_0 = unpack_s6k_texels_0((textureLoad((inTex0_0), ((_S16)).xy, ((_S16)).z)), (textureLoad((inTex1_0), ((_S16)).xy, ((_S16)).z)));
    var _S17 : S6kLiveParams_std140_0 = u_live_0;
    var _S18 : S6kSample_0 = apply_s6k_living_material_0(s_2, &(_S17), 0.85000002384185791f);
    textureStore((outTex0_0), (_S15), (vec4<f32>(linear_to_srgb_0(_S18.albedo_0), _S18.roughness_0)));
    textureStore((outTex1_0), (_S15), (vec4<f32>(0.5f + 0.5f * _S18.normalTS_0.x, 0.5f + 0.5f * _S18.normalTS_0.y, _S18.ao_0, _S18.height_0)));
    return;
}

