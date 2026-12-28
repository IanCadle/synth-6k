struct MicroDetailBatchMeta_std140_0
{
    @align(16) countPad_0 : vec4<u32>,
};

@binding(0) @group(0) var<uniform> u_mdMeta_0 : MicroDetailBatchMeta_std140_0;
struct MicroDetailTestCase_std430_0
{
    @align(16) ab_0 : vec4<f32>,
    @align(16) params0_0 : vec4<f32>,
    @align(16) params1_0 : vec4<f32>,
    @align(16) c0_0 : vec4<f32>,
    @align(16) cE_0 : vec4<f32>,
    @align(16) cW_0 : vec4<f32>,
    @align(16) cS_0 : vec4<f32>,
    @align(16) cN_0 : vec4<f32>,
    @align(16) baseNrmRgh_0 : vec4<f32>,
    @align(16) masks_0 : vec4<f32>,
    @align(16) cTexPad_0 : vec4<i32>,
    @align(16) fTexPad_0 : vec4<f32>,
    @align(16) sizeSeed_0 : vec4<u32>,
};

@binding(1) @group(0) var<storage, read> inCases_0 : array<MicroDetailTestCase_std430_0>;

struct MicroDetailTestResult_std430_0
{
    @align(16) fp_0 : vec4<f32>,
    @align(16) nrmRgh_0 : vec4<f32>,
    @align(16) aux_0 : vec4<f32>,
};

@binding(2) @group(0) var<storage, read_write> outResults_0 : array<MicroDetailTestResult_std430_0>;

struct MicroDetailTestCase_std140_0
{
    @align(16) ab_0 : vec4<f32>,
    @align(16) params0_0 : vec4<f32>,
    @align(16) params1_0 : vec4<f32>,
    @align(16) c0_0 : vec4<f32>,
    @align(16) cE_0 : vec4<f32>,
    @align(16) cW_0 : vec4<f32>,
    @align(16) cS_0 : vec4<f32>,
    @align(16) cN_0 : vec4<f32>,
    @align(16) baseNrmRgh_0 : vec4<f32>,
    @align(16) masks_0 : vec4<f32>,
    @align(16) cTexPad_0 : vec4<i32>,
    @align(16) fTexPad_0 : vec4<f32>,
    @align(16) sizeSeed_0 : vec4<u32>,
};

@binding(3) @group(0) var<uniform> u_fsCase_0 : MicroDetailTestCase_std140_0;
fn s6k_md_aniso_shift_0( mode_0 : u32,  params1_1 : vec4<f32>) -> vec2<u32>
{
    if(mode_0 != u32(2))
    {
        return vec2<u32>(u32(0), u32(0));
    }
    var r_0 : f32 = params1_1.y;
    var rShift_0 : u32;
    if((r_0 >= 6.0f))
    {
        rShift_0 = u32(3);
    }
    else
    {
        if((r_0 >= 3.0f))
        {
            rShift_0 = u32(2);
        }
        else
        {
            if((r_0 >= 1.5f))
            {
                rShift_0 = u32(1);
            }
            else
            {
                rShift_0 = u32(0);
            }
        }
    }
    var _S1 : vec2<u32>;
    if(((params1_1.z) < 0.78539818525314331f))
    {
        _S1 = vec2<u32>(rShift_0, u32(0));
    }
    else
    {
        _S1 = vec2<u32>(u32(0), rShift_0);
    }
    return _S1;
}

fn s6k_md_sigma_max_0( a_0 : vec2<f32>,  b_0 : vec2<f32>) -> f32
{
    var g00_0 : f32 = dot(a_0, a_0);
    var g11_0 : f32 = dot(b_0, b_0);
    var g01_0 : f32 = dot(a_0, b_0);
    var df_0 : f32 = g00_0 - g11_0;
    return sqrt(max(0.5f * (g00_0 + g11_0 + sqrt(max(df_0 * df_0 + 4.0f * g01_0 * g01_0, 0.0f))), 0.0f));
}

fn s6k_md_footprint_0( a_1 : vec2<f32>,  b_1 : vec2<f32>,  params0_1 : vec4<f32>,  params1_2 : vec4<f32>) -> vec4<f32>
{
    var mode_1 : u32 = u32(round(max(params0_1.x, 0.0f)));
    var strength_0 : f32 = params0_1.y;
    var g00_1 : f32 = dot(a_1, a_1);
    var g11_1 : f32 = dot(b_1, b_1);
    var g01_1 : f32 = dot(a_1, b_1);
    var trace_0 : f32 = g00_1 + g11_1;
    var diff_0 : f32 = g00_1 - g11_1;
    var rhoJ_0 : f32 = sqrt(max(0.5f * (trace_0 + sqrt(max(diff_0 * diff_0 + 4.0f * g01_1 * g01_1, 0.0f))), 0.0f));
    var _S2 : f32 = a_1.x;
    var _S3 : f32 = b_1.y;
    var _S4 : f32 = a_1.y;
    var _S5 : f32 = b_1.x;
    var det_0 : f32 = _S2 * _S3 - _S4 * _S5;
    var validFootprint_0 : bool;
    if((rhoJ_0 > 9.9999997473787516e-06f))
    {
        validFootprint_0 = (trace_0 > 1.00000001335143196e-10f);
    }
    else
    {
        validFootprint_0 = false;
    }
    if(validFootprint_0)
    {
        validFootprint_0 = ((abs(det_0)) > (9.9999997473787516e-05f * trace_0));
    }
    else
    {
        validFootprint_0 = false;
    }
    var shifts_0 : vec2<u32> = s6k_md_aniso_shift_0(mode_1, params1_2);
    var invRx_0 : f32 = 1.0f / f32((u32(1) << ((shifts_0.x))));
    var invRy_0 : f32 = 1.0f / f32((u32(1) << ((shifts_0.y))));
    var rhoAJ_0 : f32 = s6k_md_sigma_max_0(vec2<f32>(_S2 * invRx_0, _S4 * invRy_0), vec2<f32>(_S5 * invRx_0, _S3 * invRy_0));
    var M_0 : f32;
    if(validFootprint_0)
    {
        M_0 = 1.0f / max(rhoJ_0, 9.9999997473787516e-06f);
    }
    else
    {
        M_0 = 0.0f;
    }
    var _S6 : f32 = max(params1_2.w, 4.0f);
    if(validFootprint_0)
    {
        validFootprint_0 = mode_1 != u32(0);
    }
    else
    {
        validFootprint_0 = false;
    }
    if(validFootprint_0)
    {
        validFootprint_0 = (strength_0 > 0.0f);
    }
    else
    {
        validFootprint_0 = false;
    }
    if(validFootprint_0)
    {
        validFootprint_0 = (M_0 > _S6);
    }
    else
    {
        validFootprint_0 = false;
    }
    var gate_0 : f32;
    if(validFootprint_0)
    {
        gate_0 = smoothstep(_S6, 2.0f * _S6, M_0);
    }
    else
    {
        gate_0 = 0.0f;
    }
    return vec4<f32>(M_0, rhoJ_0, rhoAJ_0, gate_0);
}

fn s6k_md_edge_mask_0( c0_1 : vec4<f32>,  cE_1 : vec4<f32>,  cW_1 : vec4<f32>,  cS_1 : vec4<f32>,  cN_1 : vec4<f32>) -> f32
{
    var _S7 : f32 = max(max(length(cE_1 - c0_1), length(c0_1 - cW_1)), length(cE_1 - cW_1));
    var _S8 : f32 = max(max(length(cS_1 - c0_1), length(c0_1 - cN_1)), length(cS_1 - cN_1));
    return 1.0f - smoothstep(0.10000000149011612f, 0.30000001192092896f, sqrt(_S7 * _S7 + _S8 * _S8));
}

fn s6k_md_pmod_0( c_0 : i32,  p_0 : u32) -> u32
{
    var ip_0 : i32 = i32(max(p_0, u32(1)));
    var r_1 : i32 = c_0 % ip_0;
    var _S9 : i32;
    if((r_1 < i32(0)))
    {
        _S9 = r_1 + ip_0;
    }
    else
    {
        _S9 = r_1;
    }
    return u32(_S9);
}

fn s6k_md_hash3_0( x_0 : u32,  y_0 : u32,  z_0 : u32) -> u32
{
    var h_0 : u32 = x_0 * u32(374761393) + y_0 * u32(668265263) + z_0 * u32(2246822519) + u32(3266489917);
    var h_1 : u32 = ((h_0 ^ (((h_0 >> (u32(13))))))) * u32(1274126177);
    return (h_1 ^ (((h_1 >> (u32(16))))));
}

fn s6k_md_grad_0( h_2 : u32) -> vec2<f32>
{
    switch((h_2 & (u32(15))))
    {
    case u32(0):
        {
            return vec2<f32>(1.0f, 0.0f);
        }
    case u32(1):
        {
            return vec2<f32>(0.92387950420379639f, 0.38268342614173889f);
        }
    case u32(2):
        {
            return vec2<f32>(0.70710676908493042f, 0.70710676908493042f);
        }
    case u32(3):
        {
            return vec2<f32>(0.38268342614173889f, 0.92387950420379639f);
        }
    case u32(4):
        {
            return vec2<f32>(0.0f, 1.0f);
        }
    case u32(5):
        {
            return vec2<f32>(-0.38268342614173889f, 0.92387950420379639f);
        }
    case u32(6):
        {
            return vec2<f32>(-0.70710676908493042f, 0.70710676908493042f);
        }
    case u32(7):
        {
            return vec2<f32>(-0.92387950420379639f, 0.38268342614173889f);
        }
    case u32(8):
        {
            return vec2<f32>(-1.0f, 0.0f);
        }
    case u32(9):
        {
            return vec2<f32>(-0.92387950420379639f, -0.38268342614173889f);
        }
    case u32(10):
        {
            return vec2<f32>(-0.70710676908493042f, -0.70710676908493042f);
        }
    case u32(11):
        {
            return vec2<f32>(-0.38268342614173889f, -0.92387950420379639f);
        }
    case u32(12):
        {
            return vec2<f32>(0.0f, -1.0f);
        }
    case u32(13):
        {
            return vec2<f32>(0.38268342614173889f, -0.92387950420379639f);
        }
    case u32(14):
        {
            return vec2<f32>(0.70710676908493042f, -0.70710676908493042f);
        }
    default :
        {
            return vec2<f32>(0.92387950420379639f, -0.38268342614173889f);
        }
    }
}

fn s6k_md_noise_band_0( cTex_0 : vec2<i32>,  fTex_0 : vec2<f32>,  bakedSize_0 : vec2<u32>,  isClamp_0 : u32,  seed_0 : u32,  j_0 : i32,  shifts_1 : vec2<u32>) -> vec3<f32>
{
    var shX_0 : i32 = j_0 - i32(shifts_1.x);
    var shY_0 : i32 = j_0 - i32(shifts_1.y);
    var _S10 : bool = isClamp_0 == u32(0);
    var cX_0 : i32;
    if(_S10)
    {
        var _S11 : u32 = s6k_md_pmod_0(cTex_0.x, bakedSize_0.x);
        cX_0 = i32(_S11);
    }
    else
    {
        cX_0 = cTex_0.x;
    }
    var cY_0 : i32;
    if(_S10)
    {
        var _S12 : u32 = s6k_md_pmod_0(cTex_0.y, bakedSize_0.y);
        cY_0 = i32(_S12);
    }
    else
    {
        cY_0 = cTex_0.y;
    }
    var cellX_0 : i32;
    var perX_0 : u32;
    var fx_0 : f32;
    if((shX_0 >= i32(0)))
    {
        var uShX_0 : u32 = u32(shX_0);
        var sfX_0 : f32 = fTex_0.x * f32((u32(1) << (uShX_0)));
        var flX_0 : f32 = floor(sfX_0);
        var _S13 : f32 = sfX_0 - flX_0;
        var _S14 : u32 = max(((bakedSize_0.x) << (uShX_0)), u32(1));
        cellX_0 = i32((u32(cX_0) << (uShX_0))) + i32(flX_0);
        perX_0 = _S14;
        fx_0 = _S13;
    }
    else
    {
        var kX_0 : u32 = u32(- shX_0);
        var _S15 : u32 = (u32(1) << (kX_0));
        var remX_0 : f32 = (f32((cX_0 & (i32(_S15 - u32(1))))) + fTex_0.x) * (1.0f / f32(_S15));
        var flX_1 : f32 = floor(remX_0);
        var _S16 : f32 = remX_0 - flX_1;
        var _S17 : u32 = max(((bakedSize_0.x) >> (kX_0)), u32(1));
        cellX_0 = ((cX_0 >> (u32(i32(kX_0))))) + i32(flX_1);
        perX_0 = _S17;
        fx_0 = _S16;
    }
    var cellY_0 : i32;
    var perY_0 : u32;
    var fy_0 : f32;
    if((shY_0 >= i32(0)))
    {
        var uShY_0 : u32 = u32(shY_0);
        var sfY_0 : f32 = fTex_0.y * f32((u32(1) << (uShY_0)));
        var flY_0 : f32 = floor(sfY_0);
        var _S18 : f32 = sfY_0 - flY_0;
        var _S19 : u32 = max(((bakedSize_0.y) << (uShY_0)), u32(1));
        cellY_0 = i32((u32(cY_0) << (uShY_0))) + i32(flY_0);
        perY_0 = _S19;
        fy_0 = _S18;
    }
    else
    {
        var kY_0 : u32 = u32(- shY_0);
        var _S20 : u32 = (u32(1) << (kY_0));
        var remY_0 : f32 = (f32((cY_0 & (i32(_S20 - u32(1))))) + fTex_0.y) * (1.0f / f32(_S20));
        var flY_1 : f32 = floor(remY_0);
        var _S21 : f32 = remY_0 - flY_1;
        var _S22 : u32 = max(((bakedSize_0.y) >> (kY_0)), u32(1));
        cellY_0 = ((cY_0 >> (u32(i32(kY_0))))) + i32(flY_1);
        perY_0 = _S22;
        fy_0 = _S21;
    }
    var x0_0 : u32;
    if(_S10)
    {
        var _S23 : u32 = s6k_md_pmod_0(cellX_0, perX_0);
        x0_0 = _S23;
    }
    else
    {
        x0_0 = u32(cellX_0);
    }
    var x1_0 : u32;
    if(_S10)
    {
        var _S24 : u32 = s6k_md_pmod_0(cellX_0 + i32(1), perX_0);
        x1_0 = _S24;
    }
    else
    {
        x1_0 = u32(cellX_0 + i32(1));
    }
    var y0_0 : u32;
    if(_S10)
    {
        var _S25 : u32 = s6k_md_pmod_0(cellY_0, perY_0);
        y0_0 = _S25;
    }
    else
    {
        y0_0 = u32(cellY_0);
    }
    var y1_0 : u32;
    if(_S10)
    {
        var _S26 : u32 = s6k_md_pmod_0(cellY_0 + i32(1), perY_0);
        y1_0 = _S26;
    }
    else
    {
        y1_0 = u32(cellY_0 + i32(1));
    }
    var bandSeed_0 : u32 = (seed_0 ^ ((u32(j_0 + i32(1)) * u32(2654435761))));
    var g00_2 : vec2<f32> = s6k_md_grad_0(s6k_md_hash3_0(x0_0, y0_0, bandSeed_0));
    var g10_0 : vec2<f32> = s6k_md_grad_0(s6k_md_hash3_0(x1_0, y0_0, bandSeed_0));
    var g01_2 : vec2<f32> = s6k_md_grad_0(s6k_md_hash3_0(x0_0, y1_0, bandSeed_0));
    var g11_2 : vec2<f32> = s6k_md_grad_0(s6k_md_hash3_0(x1_0, y1_0, bandSeed_0));
    var n00_0 : f32 = dot(g00_2, vec2<f32>(fx_0, fy_0));
    var _S27 : f32 = fx_0 - 1.0f;
    var _S28 : f32 = fy_0 - 1.0f;
    var n01_0 : f32 = dot(g01_2, vec2<f32>(fx_0, _S28));
    var ux_0 : f32 = fx_0 * fx_0 * fx_0 * (fx_0 * (fx_0 * 6.0f - 15.0f) + 10.0f);
    var uy_0 : f32 = fy_0 * fy_0 * fy_0 * (fy_0 * (fy_0 * 6.0f - 15.0f) + 10.0f);
    var dux_0 : f32 = 30.0f * fx_0 * fx_0 * _S27 * _S27;
    var _S29 : f32 = dot(g10_0, vec2<f32>(_S27, fy_0)) - n00_0;
    var nx0_0 : f32 = n00_0 + ux_0 * _S29;
    var _S30 : f32 = dot(g11_2, vec2<f32>(_S27, _S28)) - n01_0;
    var _S31 : f32 = n01_0 + ux_0 * _S30 - nx0_0;
    var _S32 : f32 = g00_2.x;
    var dnx0dx_0 : f32 = _S32 + ux_0 * (g10_0.x - _S32) + dux_0 * _S29;
    var _S33 : f32 = g01_2.x;
    var _S34 : f32 = g00_2.y;
    var dnx0dy_0 : f32 = _S34 + ux_0 * (g10_0.y - _S34);
    var _S35 : f32 = g01_2.y;
    return vec3<f32>(nx0_0 + uy_0 * _S31, dnx0dx_0 + uy_0 * (_S33 + ux_0 * (g11_2.x - _S33) + dux_0 * _S30 - dnx0dx_0), dnx0dy_0 + uy_0 * (_S35 + ux_0 * (g11_2.y - _S35) - dnx0dy_0) + 30.0f * fy_0 * fy_0 * _S28 * _S28 * _S31) * vec3<f32>(1.4142135381698608f);
}

fn s6k_md_apply_0( cTex_1 : vec2<i32>,  fTex_1 : vec2<f32>,  bakedSize_1 : vec2<u32>,  isClamp_1 : u32,  seed_1 : u32,  fp_1 : vec4<f32>,  baseNrmTS_0 : vec3<f32>,  baseRough_0 : f32,  surfaceMask_0 : f32,  edgeMask_0 : f32,  normalYSign_0 : f32,  params0_2 : vec4<f32>,  params1_3 : vec4<f32>) -> vec4<f32>
{
    var mode_2 : u32 = u32(round(max(params0_2.x, 0.0f)));
    var strength_1 : f32 = clamp(params0_2.y, 0.0f, 2.0f);
    var _S36 : f32 = max(params0_2.z, 0.0f);
    var _S37 : f32 = max(params0_2.w, 0.0f);
    var M_1 : f32 = fp_1.x;
    var rhoAJ_1 : f32 = fp_1.z;
    var gate_1 : f32 = fp_1.w;
    var _S38 : bool;
    if(mode_2 == u32(0))
    {
        _S38 = true;
    }
    else
    {
        _S38 = (gate_1 <= 0.0f);
    }
    if(_S38)
    {
        _S38 = true;
    }
    else
    {
        _S38 = (strength_1 <= 0.0f);
    }
    if(_S38)
    {
        _S38 = true;
    }
    else
    {
        _S38 = (surfaceMask_0 <= 0.0f);
    }
    if(_S38)
    {
        _S38 = true;
    }
    else
    {
        _S38 = (edgeMask_0 <= 0.0f);
    }
    if(_S38)
    {
        return vec4<f32>(baseNrmTS_0, baseRough_0);
    }
    var rghMask_0 : f32;
    if(mode_2 == u32(3))
    {
        rghMask_0 = 1.0f;
    }
    else
    {
        rghMask_0 = smoothstep(0.14000000059604645f, 0.44999998807907104f, baseRough_0);
    }
    var finalMask_0 : f32 = gate_1 * clamp(surfaceMask_0, 0.0f, 1.0f) * clamp(edgeMask_0, 0.0f, 1.0f) * rghMask_0 * strength_1;
    if((finalMask_0 <= 9.99999997475242708e-07f))
    {
        return vec4<f32>(baseNrmTS_0, baseRough_0);
    }
    var _S39 : f32 = min(log2(0.125f / max(rhoAJ_1, 9.99999997475242708e-07f)), 9.0f);
    var kf_0 : f32 = floor(_S39);
    var k_0 : i32 = i32(kf_0);
    var t_0 : f32 = _S39 - kf_0;
    var omt_0 : f32 = 1.0f - t_0;
    var wRaw_0 : vec3<f32> = vec3<f32>(0.5f * omt_0 * omt_0, 0.5f + t_0 - t_0 * t_0, 0.5f * t_0 * t_0);
    var wNorm_0 : vec3<f32> = wRaw_0 / vec3<f32>(max(length(wRaw_0), 9.99999997475242708e-07f));
    var j0_0 : i32 = k_0 - i32(1);
    var j2_0 : i32 = k_0 + i32(1);
    var _S40 : bool = (j0_0 >= i32(0));
    var b0_0 : f32;
    if(_S40)
    {
        b0_0 = wNorm_0.x;
    }
    else
    {
        b0_0 = 0.0f;
    }
    var _S41 : bool = (k_0 >= i32(0));
    var b1_0 : f32;
    if(_S41)
    {
        b1_0 = wNorm_0.y;
    }
    else
    {
        b1_0 = 0.0f;
    }
    var _S42 : bool = (j2_0 >= i32(0));
    var b2_0 : f32;
    if(_S42)
    {
        b2_0 = wNorm_0.z;
    }
    else
    {
        b2_0 = 0.0f;
    }
    var anchor_0 : f32;
    if(mode_2 == u32(1))
    {
        anchor_0 = 0.30000001192092896f * (1.0f - smoothstep(128.0f, 256.0f, M_1));
    }
    else
    {
        anchor_0 = 0.0f;
    }
    var a2_0 : f32 = anchor_0 * anchor_0;
    var _S43 : f32 = max(1.0f - a2_0, 0.0f);
    var rem_0 : f32 = sqrt(_S43);
    var c0_2 : f32;
    if(j0_0 == i32(0))
    {
        c0_2 = sqrt(a2_0 + _S43 * b0_0 * b0_0);
    }
    else
    {
        c0_2 = rem_0 * b0_0;
    }
    var c1_0 : f32;
    if(k_0 == i32(0))
    {
        c1_0 = sqrt(a2_0 + _S43 * b1_0 * b1_0);
    }
    else
    {
        c1_0 = rem_0 * b1_0;
    }
    var c2_0 : f32;
    if(j2_0 == i32(0))
    {
        c2_0 = sqrt(a2_0 + _S43 * b2_0 * b2_0);
    }
    else
    {
        c2_0 = rem_0 * b2_0;
    }
    var shifts_2 : vec2<u32> = s6k_md_aniso_shift_0(mode_2, params1_3);
    var invRx_1 : f32 = 1.0f / f32((u32(1) << ((shifts_2.x))));
    var invRy_1 : f32 = 1.0f / f32((u32(1) << ((shifts_2.y))));
    const gradH_0 : vec2<f32> = vec2<f32>(0.0f, 0.0f);
    if(_S40)
    {
        _S38 = (c0_2 > 9.9999997473787516e-06f);
    }
    else
    {
        _S38 = false;
    }
    var microVal_0 : f32;
    var gradH_1 : vec2<f32>;
    if(_S38)
    {
        var n_0 : vec3<f32> = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, j0_0, shifts_2);
        var _S44 : vec2<f32> = vec2<f32>(c0_2) * vec2<f32>(n_0.y * invRx_1, n_0.z * invRy_1);
        microVal_0 = c0_2 * n_0.x;
        gradH_1 = _S44;
    }
    else
    {
        microVal_0 = 0.0f;
        gradH_1 = gradH_0;
    }
    if(_S41)
    {
        _S38 = (c1_0 > 9.9999997473787516e-06f);
    }
    else
    {
        _S38 = false;
    }
    if(_S38)
    {
        var n_1 : vec3<f32> = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, k_0, shifts_2);
        var gradH_2 : vec2<f32> = gradH_1 + vec2<f32>(c1_0) * vec2<f32>(n_1.y * invRx_1, n_1.z * invRy_1);
        microVal_0 = microVal_0 + c1_0 * n_1.x;
        gradH_1 = gradH_2;
    }
    else
    {
    }
    if(_S42)
    {
        _S38 = (c2_0 > 9.9999997473787516e-06f);
    }
    else
    {
        _S38 = false;
    }
    if(_S38)
    {
        var n_2 : vec3<f32> = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, j2_0, shifts_2);
        var gradH_3 : vec2<f32> = gradH_1 + vec2<f32>(c2_0) * vec2<f32>(n_2.y * invRx_1, n_2.z * invRy_1);
        microVal_0 = microVal_0 + c2_0 * n_2.x;
        gradH_1 = gradH_3;
    }
    else
    {
    }
    if((k_0 >= i32(2)))
    {
        _S38 = (anchor_0 > 9.9999997473787516e-05f);
    }
    else
    {
        _S38 = false;
    }
    if(_S38)
    {
        var n_3 : vec3<f32> = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, i32(0), shifts_2);
        var microVal_1 : f32 = microVal_0 + anchor_0 * n_3.x;
        gradH_1 = gradH_1 + vec2<f32>(anchor_0) * vec2<f32>(n_3.y * invRx_1, n_3.z * invRy_1);
        microVal_0 = microVal_1;
    }
    else
    {
    }
    var zRaw_0 : f32 = baseNrmTS_0.z;
    return vec4<f32>(normalize(vec3<f32>(baseNrmTS_0.xy + vec2<f32>(- gradH_1.x, - gradH_1.y * normalYSign_0) * vec2<f32>((finalMask_0 * _S36)) * vec2<f32>(max(zRaw_0, 9.9999997473787516e-05f)), zRaw_0)), baseRough_0 + clamp(microVal_0, -1.0f, 1.0f) * min(_S37 * finalMask_0, max(0.0f, min(baseRough_0 - 0.045000001788139343f, 0.98000001907348633f - baseRough_0))));
}

struct MicroDetailTestResult_0
{
     fp_0 : vec4<f32>,
     nrmRgh_0 : vec4<f32>,
     aux_0 : vec4<f32>,
};

@compute
@workgroup_size(64, 1, 1)
fn cs_micro_detail_test(@builtin(global_invocation_id) gid_0 : vec3<u32>)
{
    var idx_0 : u32 = gid_0.x;
    if((idx_0 >= (u_mdMeta_0.countPad_0.x)))
    {
        return;
    }
    var _S45 : vec4<f32> = inCases_0[idx_0].params0_0;
    var _S46 : vec4<f32> = inCases_0[idx_0].params1_0;
    var fp_2 : vec4<f32> = s6k_md_footprint_0(inCases_0[idx_0].ab_0.xy, inCases_0[idx_0].ab_0.zw, inCases_0[idx_0].params0_0, inCases_0[idx_0].params1_0);
    var em_0 : f32 = s6k_md_edge_mask_0(inCases_0[idx_0].c0_0, inCases_0[idx_0].cE_0, inCases_0[idx_0].cW_0, inCases_0[idx_0].cS_0, inCases_0[idx_0].cN_0);
    var _S47 : vec4<f32> = inCases_0[idx_0].masks_0;
    var _S48 : f32 = inCases_0[idx_0].masks_0.y;
    var effEm_0 : f32;
    if((_S48 >= 0.0f))
    {
        effEm_0 = _S48;
    }
    else
    {
        effEm_0 = em_0;
    }
    var outNR_0 : vec4<f32> = s6k_md_apply_0(inCases_0[idx_0].cTexPad_0.xy, inCases_0[idx_0].fTexPad_0.xy, inCases_0[idx_0].sizeSeed_0.xy, inCases_0[idx_0].sizeSeed_0.z, inCases_0[idx_0].sizeSeed_0.w, fp_2, inCases_0[idx_0].baseNrmRgh_0.xyz, inCases_0[idx_0].baseNrmRgh_0.w, _S47.x, effEm_0, _S47.z, _S45, _S46);
    var res_0 : MicroDetailTestResult_0;
    res_0.fp_0 = fp_2;
    res_0.nrmRgh_0 = outNR_0;
    res_0.aux_0 = vec4<f32>(em_0, effEm_0, 0.0f, 0.0f);
    outResults_0[idx_0].fp_0 = res_0.fp_0;
    outResults_0[idx_0].nrmRgh_0 = res_0.nrmRgh_0;
    outResults_0[idx_0].aux_0 = res_0.aux_0;
    return;
}

struct pixelOutput_0
{
    @location(0) output_0 : vec4<f32>,
};

@fragment
fn fs_micro_detail_test(@builtin(position) svPos_0 : vec4<f32>) -> pixelOutput_0
{
    var _S49 : vec4<f32> = u_fsCase_0.params0_0;
    var _S50 : vec4<f32> = u_fsCase_0.params1_0;
    var fp_3 : vec4<f32> = s6k_md_footprint_0(u_fsCase_0.ab_0.xy, u_fsCase_0.ab_0.zw, u_fsCase_0.params0_0, u_fsCase_0.params1_0);
    var em_1 : f32 = s6k_md_edge_mask_0(u_fsCase_0.c0_0, u_fsCase_0.cE_0, u_fsCase_0.cW_0, u_fsCase_0.cS_0, u_fsCase_0.cN_0);
    var _S51 : vec4<f32> = u_fsCase_0.masks_0;
    var outMode_0 : f32 = u_fsCase_0.masks_0.w;
    if((outMode_0 > 1.5f))
    {
        var _S52 : pixelOutput_0 = pixelOutput_0( vec4<f32>(em_1, svPos_0.x * 0.0f, 0.0f, 1.0f) );
        return _S52;
    }
    if((outMode_0 > 0.5f))
    {
        var _S53 : pixelOutput_0 = pixelOutput_0( fp_3 );
        return _S53;
    }
    var _S54 : f32 = _S51.y;
    var effEm_1 : f32;
    if((_S54 >= 0.0f))
    {
        effEm_1 = _S54;
    }
    else
    {
        effEm_1 = em_1;
    }
    var _S55 : vec4<f32> = s6k_md_apply_0(u_fsCase_0.cTexPad_0.xy, u_fsCase_0.fTexPad_0.xy, u_fsCase_0.sizeSeed_0.xy, u_fsCase_0.sizeSeed_0.z, u_fsCase_0.sizeSeed_0.w, fp_3, u_fsCase_0.baseNrmRgh_0.xyz, u_fsCase_0.baseNrmRgh_0.w, _S51.x, effEm_1, _S51.z, _S49, _S50);
    var _S56 : pixelOutput_0 = pixelOutput_0( _S55 );
    return _S56;
}

