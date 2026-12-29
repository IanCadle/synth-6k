struct SpotMultiCfg_std140_0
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

@binding(0) @group(0) var<uniform> u_m_0 : SpotMultiCfg_std140_0;
@binding(5) @group(0) var<storage, read> segs_0 : array<vec4<f32>>;

@binding(1) @group(0) var inTex0_0 : texture_2d<f32>;

@binding(2) @group(0) var inTex1_0 : texture_2d<f32>;

@binding(3) @group(0) var outTex0_0 : texture_storage_2d<rgba8unorm, write>;

@binding(4) @group(0) var outTex1_0 : texture_storage_2d<rgba8unorm, write>;

fn spm_seg_dist_0( p_0 : vec2<f32>,  a_0 : vec2<f32>,  b_0 : vec2<f32>,  texDim_0 : vec2<f32>,  doWrap_0 : bool) -> f32
{
    var pa0_0 : vec2<f32> = p_0 - a_0;
    var ba_0 : vec2<f32> = b_0 - a_0;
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
    if((b2_0 > 9.9999997473787516e-05f))
    {
        if(!doWrap_0)
        {
            return length(pa0_1 - ba_1 * vec2<f32>(clamp(dot(pa0_1, ba_1) / b2_0, 0.0f, 1.0f)));
        }
        var _S1 : f32 = 1.0f / b2_0;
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
                var d_0 : vec2<f32> = pa_0 - ba_1 * vec2<f32>(clamp(dot(pa_0, ba_1) * _S1, 0.0f, 1.0f));
                var _S2 : f32 = min(best2_0, dot(d_0, d_0));
                var _S3 : i32 = ox_0 + i32(1);
                best2_0 = _S2;
                ox_0 = _S3;
            }
            oy_0 = oy_0 + i32(1);
        }
        return sqrt(best2_0);
    }
    return length(pa0_1);
}

fn spm_multi_dist_0( p_1 : vec2<f32>,  texDim_1 : vec2<f32>,  doWrap_1 : bool,  segCount_0 : u32) -> f32
{
    var best_0 : f32 = 1.00000002004087734e+20f;
    var k_0 : u32 = u32(0);
    loop
    {
        if((k_0 < segCount_0))
        {
        }
        else
        {
            break;
        }
        var seg_0 : vec4<f32> = segs_0[k_0];
        var _S4 : f32 = min(best_0, spm_seg_dist_0(p_1, seg_0.xy, seg_0.zw, texDim_1, doWrap_1));
        var _S5 : u32 = k_0 + u32(1);
        best_0 = _S4;
        k_0 = _S5;
    }
    return best_0;
}

fn spm_height_profile_0( d_1 : f32,  radius_0 : f32,  heightDelta_0 : f32,  rimStrength_0 : f32) -> f32
{
    var u_0 : f32 = d_1 / max(radius_0, 1.0f);
    if((u_0 >= 1.3500000238418579f))
    {
        return 0.0f;
    }
    var core_0 : f32 = 1.0f - smoothstep(0.0f, 1.0f, u_0);
    var core_1 : f32 = core_0 * core_0 * (3.0f - 2.0f * core_0);
    var _S6 : bool;
    if((rimStrength_0 > 9.9999997473787516e-05f))
    {
        _S6 = (heightDelta_0 < 0.0f);
    }
    else
    {
        _S6 = false;
    }
    var rim_0 : f32;
    if(_S6)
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

fn srgb_to_linear_0( s_in_0 : vec3<f32>) -> vec3<f32>
{
    var s_0 : vec3<f32> = clamp(s_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_0 : vec3<f32> = pow(max((s_0 + vec3<f32>(0.054999999701976776f)) / vec3<f32>(1.0549999475479126f), vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    var lo_0 : vec3<f32> = s_0 / vec3<f32>(12.920000076293945f);
    var _S7 : f32;
    if(((s_0.x) <= 0.040449999272823334f))
    {
        _S7 = lo_0.x;
    }
    else
    {
        _S7 = hi_0.x;
    }
    var _S8 : f32;
    if(((s_0.y) <= 0.040449999272823334f))
    {
        _S8 = lo_0.y;
    }
    else
    {
        _S8 = hi_0.y;
    }
    var _S9 : f32;
    if(((s_0.z) <= 0.040449999272823334f))
    {
        _S9 = lo_0.z;
    }
    else
    {
        _S9 = hi_0.z;
    }
    return vec3<f32>(_S7, _S8, _S9);
}

fn km_coating_0( R_sub_0 : vec3<f32>,  Kc_0 : vec3<f32>,  Sc_0 : vec3<f32>,  dc_0 : f32) -> vec3<f32>
{
    var _S10 : f32 = max(dc_0, 0.0f);
    if((_S10 <= 9.9999997473787516e-06f))
    {
        return clamp(R_sub_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    var _S11 : vec3<f32> = max(Sc_0, vec3<f32>(9.9999997473787516e-05f, 9.9999997473787516e-05f, 9.9999997473787516e-05f));
    const _S12 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    const _S13 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    var a_1 : vec3<f32> = _S12 + max(Kc_0, _S13) / _S11;
    var b_1 : vec3<f32> = sqrt(max(a_1 * a_1 - _S12, vec3<f32>(9.99999993922529029e-09f, 9.99999993922529029e-09f, 9.99999993922529029e-09f)));
    var ex_0 : vec3<f32> = exp(vec3<f32>(-2.0f) * b_1 * _S11 * vec3<f32>(_S10));
    var _S14 : vec3<f32> = max(_S12 - ex_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f));
    var one_p_ex_0 : vec3<f32> = _S12 + ex_0;
    return clamp(((_S12 - R_sub_0 * a_1) * _S14 + R_sub_0 * b_1 * one_p_ex_0) / max((a_1 - R_sub_0) * _S14 + b_1 * one_p_ex_0, vec3<f32>(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)), _S13, _S12);
}

fn lekner_dorf_wet_0( R_dry_0 : vec3<f32>,  W_in_0 : f32,  R_ext_0 : f32,  r_i_max_0 : f32,  kappa_w_0 : vec3<f32>,  h_film_0 : f32) -> vec3<f32>
{
    var W_0 : f32 = clamp(W_in_0, 0.0f, 1.0f);
    var r_i_0 : f32 = W_0 * clamp(r_i_max_0, 0.0f, 0.94999998807907104f);
    const _S15 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    const _S16 : vec3<f32> = vec3<f32>(1.0f, 1.0f, 1.0f);
    var R0_0 : vec3<f32> = clamp(R_dry_0, _S15, _S16);
    return clamp(vec3<f32>(((1.0f - W_0 * clamp(R_ext_0, 0.0f, 0.25f)) * (1.0f - r_i_0))) * R0_0 / max(_S16 - vec3<f32>(r_i_0) * R0_0, vec3<f32>(9.99999997475242708e-07f, 9.99999997475242708e-07f, 9.99999997475242708e-07f)) * exp(vec3<f32>(-2.0f) * max(kappa_w_0, _S15) * vec3<f32>(max(h_film_0, 0.0f)) * vec3<f32>(W_0)), _S15, R0_0);
}

fn linear_to_srgb_0( c_in_0 : vec3<f32>) -> vec3<f32>
{
    var c_0 : vec3<f32> = clamp(c_in_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    var hi_1 : vec3<f32> = vec3<f32>(1.0549999475479126f) * pow(max(c_0, vec3<f32>(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), vec3<f32>(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - vec3<f32>(0.054999999701976776f);
    var lo_1 : vec3<f32> = c_0 * vec3<f32>(12.920000076293945f);
    var _S17 : f32;
    if(((c_0.x) <= 0.0031308000907301903f))
    {
        _S17 = lo_1.x;
    }
    else
    {
        _S17 = hi_1.x;
    }
    var _S18 : f32;
    if(((c_0.y) <= 0.0031308000907301903f))
    {
        _S18 = lo_1.y;
    }
    else
    {
        _S18 = hi_1.y;
    }
    var _S19 : f32;
    if(((c_0.z) <= 0.0031308000907301903f))
    {
        _S19 = lo_1.z;
    }
    else
    {
        _S19 = hi_1.z;
    }
    return vec3<f32>(_S17, _S18, _S19);
}

@compute
@workgroup_size(8, 8, 1)
fn cs_spot_edit_multi(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var dirtyX_0 : u32 = u32(max(u_m_0.p3_0.x, 0.0f));
    var dirtyY_0 : u32 = u32(max(u_m_0.p3_0.y, 0.0f));
    var dirtyH_0 : u32 = u32(max(u_m_0.p3_0.w, 0.0f));
    var _S20 : u32 = gid_0.x;
    var _S21 : bool;
    if((_S20 >= u32(max(u_m_0.p3_0.z, 0.0f))))
    {
        _S21 = true;
    }
    else
    {
        _S21 = ((gid_0.y) >= dirtyH_0);
    }
    if(_S21)
    {
        return;
    }
    var texW_0 : u32 = u32(max(u_m_0.p4_0.x, 1.0f));
    var texH_0 : u32 = u32(max(u_m_0.p4_0.y, 1.0f));
    var px_0 : u32 = dirtyX_0 + _S20;
    var py_0 : u32 = dirtyY_0 + gid_0.y;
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
    var segCount_1 : u32 = u32(max(u_m_0.p0_0.x, 1.0f));
    var doWrap_2 : bool = ((u_m_0.p4_0.z) > 0.5f);
    var texDim_2 : vec2<f32> = vec2<f32>(f32(texW_0), f32(texH_0));
    var pos_0 : vec2<f32> = vec2<f32>(f32(px_0) + 0.5f, f32(py_0) + 0.5f);
    var _S22 : f32 = max(u_m_0.p1_0.x, 1.0f);
    var heightDelta_1 : f32 = u_m_0.p1_0.y;
    var wetAmt_0 : f32 = clamp(u_m_0.p1_0.z, 0.0f, 1.0f);
    var patAmt_0 : f32 = clamp(u_m_0.p1_0.w, 0.0f, 1.0f);
    var wearAmt_0 : f32 = clamp(u_m_0.p2_0.x, 0.0f, 1.0f);
    var rimStr_0 : f32 = clamp(u_m_0.p2_0.y, 0.0f, 1.0f);
    var _S23 : f32 = max(u_m_0.p2_0.z, 0.0f);
    var dC_0 : f32 = spm_multi_dist_0(pos_0, texDim_2, doWrap_2, segCount_1);
    var u_1 : f32 = dC_0 / _S22;
    var _S24 : vec3<i32> = vec3<i32>(i32(px_0), i32(py_0), i32(0));
    var t0_0 : vec4<f32> = (textureLoad((inTex0_0), ((_S24)).xy, ((_S24)).z));
    var t1_0 : vec4<f32> = (textureLoad((inTex1_0), ((_S24)).xy, ((_S24)).z));
    if((u_1 >= 1.3799999952316284f))
    {
        var _S25 : vec2<u32> = gid_0.xy;
        textureStore((outTex0_0), (_S25), (t0_0));
        textureStore((outTex1_0), (_S25), (t1_0));
        return;
    }
    var dhC_0 : f32 = spm_height_profile_0(dC_0, _S22, heightDelta_1, rimStr_0);
    var wetMask_0 : f32 = 1.0f - smoothstep(0.15000000596046448f, 1.0499999523162842f, u_1);
    var wetMask_1 : f32 = wetMask_0 * wetMask_0 * (3.0f - 2.0f * wetMask_0);
    var nr_0 : f32;
    if(((u_m_0.p4_0.w) > 0.0f))
    {
        nr_0 = clamp(u_m_0.p4_0.w, 0.05000000074505806f, 1.0f);
    }
    else
    {
        nr_0 = 1.0f;
    }
    var linearAlb_0 : bool = ((u_m_0.p7_0.x) >= 0.5f);
    var alb_0 : vec3<f32>;
    if(linearAlb_0)
    {
        alb_0 = clamp(t0_0.xyz, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    else
    {
        alb_0 = srgb_to_linear_0(t0_0.xyz);
    }
    var rgh_0 : f32 = clamp(t0_0.w, 0.045000001788139343f, 0.99000000953674316f);
    var nxy0_0 : vec2<f32> = (t1_0.xy * vec2<f32>(2.0f) - vec2<f32>(1.0f)) * vec2<f32>(nr_0);
    var nrm_0 : vec3<f32> = normalize(vec3<f32>(nxy0_0, sqrt(max(1.0f - dot(nxy0_0, nxy0_0), 0.0099999997764825821f))));
    var ao_0 : f32 = clamp(t1_0.z, 0.0f, 1.0f);
    var h_0 : f32 = clamp(t1_0.w + dhC_0, 0.0f, 1.0f);
    var ao_1 : f32;
    if((dhC_0 < -9.9999997473787516e-05f))
    {
        ao_1 = clamp(ao_0 * (1.0f + dhC_0 * 0.44999998807907104f), 0.11999999731779099f, 1.0f);
    }
    else
    {
        ao_1 = ao_0;
    }
    if(((abs(heightDelta_1)) > 9.9999997473787516e-06f))
    {
        _S21 = (_S23 > 9.9999997473787516e-06f);
    }
    else
    {
        _S21 = false;
    }
    var nrm_1 : vec3<f32>;
    var nEnc_0 : vec2<f32>;
    if(_S21)
    {
        const _S26 : vec2<f32> = vec2<f32>(1.0f, 0.0f);
        const _S27 : vec2<f32> = vec2<f32>(0.0f, 1.0f);
        var nxy_0 : vec2<f32> = nrm_0.xy + vec2<f32>(- ((spm_height_profile_0(spm_multi_dist_0(pos_0 + _S26, texDim_2, doWrap_2, segCount_1), _S22, heightDelta_1, rimStr_0) - spm_height_profile_0(spm_multi_dist_0(pos_0 - _S26, texDim_2, doWrap_2, segCount_1), _S22, heightDelta_1, rimStr_0)) * 0.5f), (spm_height_profile_0(spm_multi_dist_0(pos_0 + _S27, texDim_2, doWrap_2, segCount_1), _S22, heightDelta_1, rimStr_0) - spm_height_profile_0(spm_multi_dist_0(pos_0 - _S27, texDim_2, doWrap_2, segCount_1), _S22, heightDelta_1, rimStr_0)) * 0.5f) * vec2<f32>((_S23 * _S22 * 0.34999999403953552f));
        var l_0 : f32 = length(nxy_0);
        if((l_0 > 0.93999999761581421f))
        {
            nEnc_0 = nxy_0 * vec2<f32>((0.93999999761581421f / max(l_0, 9.99999997475242708e-07f)));
        }
        else
        {
            nEnc_0 = nxy_0;
        }
        nrm_1 = normalize(vec3<f32>(nEnc_0, sqrt(max(1.0f - dot(nEnc_0, nEnc_0), 0.0099999997764825821f))));
    }
    else
    {
        nrm_1 = nrm_0;
    }
    var rghBias_0 : f32 = u_m_0.p6_0.w;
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
        if(_S21)
        {
            _S21 = true;
        }
        else
        {
            _S21 = ((abs(rghBias_0)) > 9.9999997473787516e-06f);
        }
    }
    else
    {
        _S21 = false;
    }
    var rgh_1 : f32;
    if(_S21)
    {
        var wWear_0 : f32 = clamp(wearAmt_0 * wetMask_1, 0.0f, 1.0f);
        if((wWear_0 > 9.9999997473787516e-05f))
        {
            var wMask_0 : f32 = wWear_0 * (smoothstep(0.55000001192092896f, 0.89999997615814209f, h_0) * smoothstep(0.60000002384185791f, 0.92000001668930054f, ao_1));
            var _S28 : f32 = clamp(rgh_0 - 0.23999999463558197f * wMask_0, 0.045000001788139343f, 0.98000001907348633f);
            alb_0 = clamp(alb_0 * vec3<f32>((1.0f + 0.25f * wMask_0)), vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
            rgh_1 = _S28;
        }
        else
        {
            rgh_1 = rgh_0;
        }
        var wPat_0 : f32 = clamp(patAmt_0 * wetMask_1, 0.0f, 1.0f);
        if((wPat_0 > 9.9999997473787516e-05f))
        {
            var dCoat_0 : f32 = wPat_0 * max(u_m_0.p5_0.w, 0.5f) * smoothstep(0.2199999988079071f, 0.85000002384185791f, ((1.0f - smoothstep(0.15999999642372131f, 0.56000000238418579f, h_0)) * 0.64999997615814209f + (1.0f - smoothstep(0.30000001192092896f, 0.86000001430511475f, ao_1)) * 0.85000002384185791f) * 0.94999998807907104f);
            var _S29 : f32 = clamp(mix(rgh_1, 0.87999999523162842f, clamp(dCoat_0 * 0.75f, 0.0f, 0.85000002384185791f)), 0.045000001788139343f, 0.98000001907348633f);
            alb_0 = km_coating_0(alb_0, u_m_0.p5_0.xyz, u_m_0.p6_0.xyz, dCoat_0);
            rgh_1 = _S29;
        }
        var wWet_0 : f32 = clamp(wetAmt_0 * wetMask_1, 0.0f, 1.0f);
        if((wWet_0 > 9.9999997473787516e-05f))
        {
            var wp_0 : f32 = clamp(wWet_0 * (1.3500000238418579f - 0.5f * h_0), 0.0f, 1.0f);
            var _S30 : vec3<f32> = mix(alb_0, lekner_dorf_wet_0(alb_0, wp_0, 0.020059000700712204f, 0.57999998331069946f, vec3<f32>(0.029999999329447746f, 0.05000000074505806f, 0.10000000149011612f), 0.15000000596046448f), vec3<f32>(smoothstep(0.0f, 0.34999999403953552f, wp_0)));
            var _S31 : f32 = max(smoothstep(0.18000000715255737f, 0.92000001668930054f, wp_0) * 0.55000001192092896f, smoothstep(h_0 - 0.039999999105930328f, h_0 + 0.039999999105930328f, 0.85000002384185791f * wWet_0 * wWet_0));
            var nFlat_0 : vec2<f32> = mix(nrm_1.xy, vec2<f32>(0.0f, 0.0f), vec2<f32>(_S31));
            var _S32 : vec3<f32> = normalize(vec3<f32>(nFlat_0, sqrt(max(1.0f - dot(nFlat_0, nFlat_0), 0.0099999997764825821f))));
            var _S33 : f32 = mix(ao_1, 1.0f - (1.0f - ao_1) * 0.64999997615814209f, _S31);
            rgh_1 = clamp(mix(rgh_1, 0.028000000864267349f, _S31), 0.02500000037252903f, 0.98000001907348633f);
            alb_0 = _S30;
            nrm_1 = _S32;
            ao_1 = _S33;
        }
        rgh_1 = clamp(rgh_1 + rghBias_0 * wetMask_1, 0.02500000037252903f, 0.98000001907348633f);
    }
    else
    {
        rgh_1 = rgh_0;
    }
    var albOut_0 : vec3<f32>;
    if(linearAlb_0)
    {
        albOut_0 = clamp(alb_0, vec3<f32>(0.0f, 0.0f, 0.0f), vec3<f32>(1.0f, 1.0f, 1.0f));
    }
    else
    {
        albOut_0 = linear_to_srgb_0(alb_0);
    }
    if((nr_0 < 0.99989998340606689f))
    {
        nEnc_0 = clamp(nrm_1.xy / vec2<f32>(nr_0), vec2<f32>(-1.0f, -1.0f), vec2<f32>(1.0f, 1.0f));
    }
    else
    {
        nEnc_0 = nrm_1.xy;
    }
    var _S34 : vec2<u32> = gid_0.xy;
    textureStore((outTex0_0), (_S34), (vec4<f32>(albOut_0, rgh_1)));
    textureStore((outTex1_0), (_S34), (vec4<f32>(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, ao_1, h_0)));
    return;
}

