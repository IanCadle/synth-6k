#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;

#line 30 0
struct MicroDetailBatchMeta_0
{
    uvec4 countPad_0;
};


#line 34
layout(binding = 0)
layout(std140) uniform block_MicroDetailBatchMeta_0
{
    uvec4 countPad_0;
}u_mdMeta_0;

#line 8
struct MicroDetailTestCase_0
{
    vec4 ab_0;
    vec4 params0_0;
    vec4 params1_0;
    vec4 c0_0;
    vec4 cE_0;
    vec4 cW_0;
    vec4 cS_0;
    vec4 cN_0;
    vec4 baseNrmRgh_0;
    vec4 masks_0;
    ivec4 cTexPad_0;
    vec4 fTexPad_0;
    uvec4 sizeSeed_0;
};


#line 35
layout(std430, binding = 1) readonly buffer StructuredBuffer_MicroDetailTestCase_t_0 {
    MicroDetailTestCase_0 _data[];
} inCases_0;

#line 24
struct MicroDetailTestResult_0
{
    vec4 fp_0;
    vec4 nrmRgh_0;
    vec4 aux_0;
};


#line 36
layout(std430, binding = 2) buffer StructuredBuffer_MicroDetailTestResult_t_0 {
    MicroDetailTestResult_0 _data[];
} outResults_0;

#line 43 1
uvec2 s6k_md_aniso_shift_0(uint mode_0, vec4 params1_1)
{

#line 44
    if(mode_0 != 2U)
    {

#line 45
        return uvec2(0U, 0U);
    }
    float r_0 = params1_1.y;

#line 47
    uint rShift_0;
    if(r_0 >= 6.0)
    {

#line 48
        rShift_0 = 3U;

#line 48
    }
    else
    {

#line 48
        if(r_0 >= 3.0)
        {

#line 48
            rShift_0 = 2U;

#line 48
        }
        else
        {

#line 48
            if(r_0 >= 1.5)
            {

#line 48
                rShift_0 = 1U;

#line 48
            }
            else
            {

#line 48
                rShift_0 = 0U;

#line 48
            }

#line 48
        }

#line 48
    }

#line 48
    uvec2 _S1;

    if((params1_1.z) < 0.78539818525314331)
    {

#line 50
        _S1 = uvec2(rShift_0, 0U);

#line 50
    }
    else
    {

#line 50
        _S1 = uvec2(0U, rShift_0);

#line 50
    }

#line 50
    return _S1;
}

float s6k_md_sigma_max_0(vec2 a_0, vec2 b_0)
{

#line 54
    float g00_0 = dot(a_0, a_0);
    float g11_0 = dot(b_0, b_0);
    float g01_0 = dot(a_0, b_0);

    float df_0 = g00_0 - g11_0;

    return sqrt(max(0.5 * (g00_0 + g11_0 + sqrt(max(df_0 * df_0 + 4.0 * g01_0 * g01_0, 0.0))), 0.0));
}


#line 159
vec4 s6k_md_footprint_0(vec2 a_1, vec2 b_1, vec4 params0_1, vec4 params1_2)
{

#line 160
    uint mode_1 = uint(round(max(params0_1.x, 0.0)));
    float strength_0 = params0_1.y;

    float g00_1 = dot(a_1, a_1);
    float g11_1 = dot(b_1, b_1);
    float g01_1 = dot(a_1, b_1);
    float trace_0 = g00_1 + g11_1;
    float diff_0 = g00_1 - g11_1;

    float rhoJ_0 = sqrt(max(0.5 * (trace_0 + sqrt(max(diff_0 * diff_0 + 4.0 * g01_1 * g01_1, 0.0))), 0.0));
    float _S2 = a_1.x;

#line 170
    float _S3 = b_1.y;

#line 170
    float _S4 = a_1.y;

#line 170
    float _S5 = b_1.x;

#line 170
    float det_0 = _S2 * _S3 - _S4 * _S5;

#line 170
    bool validFootprint_0;
    if(rhoJ_0 > 9.9999997473787516e-06)
    {

#line 171
        validFootprint_0 = trace_0 > 1.00000001335143196e-10;

#line 171
    }
    else
    {

#line 171
        validFootprint_0 = false;

#line 171
    }

#line 171
    if(validFootprint_0)
    {

#line 171
        validFootprint_0 = (abs(det_0)) > (9.9999997473787516e-05 * trace_0);

#line 171
    }
    else
    {

#line 171
        validFootprint_0 = false;

#line 171
    }

    uvec2 shifts_0 = s6k_md_aniso_shift_0(mode_1, params1_2);
    float invRx_0 = 1.0 / float(1U << (shifts_0.x));
    float invRy_0 = 1.0 / float(1U << (shifts_0.y));
    float rhoAJ_0 = s6k_md_sigma_max_0(vec2(_S2 * invRx_0, _S4 * invRy_0), vec2(_S5 * invRx_0, _S3 * invRy_0));

#line 176
    float M_0;

    if(validFootprint_0)
    {

#line 178
        M_0 = 1.0 / max(rhoJ_0, 9.9999997473787516e-06);

#line 178
    }
    else
    {

#line 178
        M_0 = 0.0;

#line 178
    }
    float _S6 = max(params1_2.w, 4.0);
    if(validFootprint_0)
    {

#line 180
        validFootprint_0 = mode_1 != 0U;

#line 180
    }
    else
    {

#line 180
        validFootprint_0 = false;

#line 180
    }

#line 180
    if(validFootprint_0)
    {

#line 180
        validFootprint_0 = strength_0 > 0.0;

#line 180
    }
    else
    {

#line 180
        validFootprint_0 = false;

#line 180
    }

#line 180
    if(validFootprint_0)
    {

#line 180
        validFootprint_0 = M_0 > _S6;

#line 180
    }
    else
    {

#line 180
        validFootprint_0 = false;

#line 180
    }

#line 180
    float gate_0;
    if(validFootprint_0)
    {

#line 181
        gate_0 = smoothstep(_S6, 2.0 * _S6, M_0);

#line 181
    }
    else
    {

#line 181
        gate_0 = 0.0;

#line 181
    }

    return vec4(M_0, rhoJ_0, rhoAJ_0, gate_0);
}

float s6k_md_edge_mask_0(vec4 c0_1, vec4 cE_1, vec4 cW_1, vec4 cS_1, vec4 cN_1)
{

#line 187
    float _S7 = max(max(length(cE_1 - c0_1), length(c0_1 - cW_1)), length(cE_1 - cW_1));
    float _S8 = max(max(length(cS_1 - c0_1), length(c0_1 - cN_1)), length(cS_1 - cN_1));
    return 1.0 - smoothstep(0.10000000149011612, 0.30000001192092896, sqrt(_S7 * _S7 + _S8 * _S8));
}


#line 37
uint s6k_md_pmod_0(int c_0, uint p_0)
{

#line 38
    int ip_0 = int(max(p_0, 1U));
    int r_1 = c_0 % ip_0;

#line 39
    int _S9;
    if(r_1 < 0)
    {

#line 40
        _S9 = r_1 + ip_0;

#line 40
    }
    else
    {

#line 40
        _S9 = r_1;

#line 40
    }

#line 40
    return uint(_S9);
}


#line 10
uint s6k_md_hash3_0(uint x_0, uint y_0, uint z_0)
{

#line 11
    uint h_0 = x_0 * 374761393U + y_0 * 668265263U + z_0 * 2246822519U + 3266489917U;
    uint h_1 = (h_0 ^ (h_0 >> 13U)) * 1274126177U;
    return h_1 ^ (h_1 >> 16U);
}

vec2 s6k_md_grad_0(uint h_2)
{

#line 17
    switch(h_2 & 15U)
    {
    case 0U:
        {

#line 18
            return vec2(1.0, 0.0);
        }
    case 1U:
        {

#line 19
            return vec2(0.92387950420379639, 0.38268342614173889);
        }
    case 2U:
        {

#line 20
            return vec2(0.70710676908493042, 0.70710676908493042);
        }
    case 3U:
        {

#line 21
            return vec2(0.38268342614173889, 0.92387950420379639);
        }
    case 4U:
        {

#line 22
            return vec2(0.0, 1.0);
        }
    case 5U:
        {

#line 23
            return vec2(-0.38268342614173889, 0.92387950420379639);
        }
    case 6U:
        {

#line 24
            return vec2(-0.70710676908493042, 0.70710676908493042);
        }
    case 7U:
        {

#line 25
            return vec2(-0.92387950420379639, 0.38268342614173889);
        }
    case 8U:
        {

#line 26
            return vec2(-1.0, 0.0);
        }
    case 9U:
        {

#line 27
            return vec2(-0.92387950420379639, -0.38268342614173889);
        }
    case 10U:
        {

#line 28
            return vec2(-0.70710676908493042, -0.70710676908493042);
        }
    case 11U:
        {

#line 29
            return vec2(-0.38268342614173889, -0.92387950420379639);
        }
    case 12U:
        {

#line 30
            return vec2(0.0, -1.0);
        }
    case 13U:
        {

#line 31
            return vec2(0.38268342614173889, -0.92387950420379639);
        }
    case 14U:
        {

#line 32
            return vec2(0.70710676908493042, -0.70710676908493042);
        }
    default:
        {

#line 33
            return vec2(0.92387950420379639, -0.38268342614173889);
        }
    }

#line 33
}


#line 63
vec3 s6k_md_noise_band_0(ivec2 cTex_0, vec2 fTex_0, uvec2 bakedSize_0, uint isClamp_0, uint seed_0, int j_0, uvec2 shifts_1)
{

#line 72
    int shX_0 = j_0 - int(shifts_1.x);
    int shY_0 = j_0 - int(shifts_1.y);
    bool _S10 = isClamp_0 == 0U;

#line 74
    int cX_0;

#line 74
    if(_S10)
    {

#line 74
        uint _S11 = s6k_md_pmod_0(cTex_0.x, bakedSize_0.x);

#line 74
        cX_0 = int(_S11);

#line 74
    }
    else
    {

#line 74
        cX_0 = cTex_0.x;

#line 74
    }

#line 74
    int cY_0;
    if(_S10)
    {

#line 75
        uint _S12 = s6k_md_pmod_0(cTex_0.y, bakedSize_0.y);

#line 75
        cY_0 = int(_S12);

#line 75
    }
    else
    {

#line 75
        cY_0 = cTex_0.y;

#line 75
    }

#line 75
    int cellX_0;

#line 75
    uint perX_0;

#line 75
    float fx_0;

#line 80
    if(shX_0 >= 0)
    {

#line 81
        uint uShX_0 = uint(shX_0);

        float sfX_0 = fTex_0.x * float(1U << uShX_0);
        float flX_0 = floor(sfX_0);

        float _S13 = sfX_0 - flX_0;
        uint _S14 = max((bakedSize_0.x) << uShX_0, 1U);

#line 87
        cellX_0 = int(uint(cX_0) << uShX_0) + int(flX_0);

#line 87
        perX_0 = _S14;

#line 87
        fx_0 = _S13;

#line 80
    }
    else
    {

#line 89
        uint kX_0 = uint(- shX_0);
        uint _S15 = 1U << kX_0;

        float remX_0 = (float(cX_0 & int(_S15 - 1U)) + fTex_0.x) * (1.0 / float(_S15));
        float flX_1 = floor(remX_0);

        float _S16 = remX_0 - flX_1;
        uint _S17 = max((bakedSize_0.x) >> kX_0, 1U);

#line 96
        cellX_0 = (cX_0 >> int(kX_0)) + int(flX_1);

#line 96
        perX_0 = _S17;

#line 96
        fx_0 = _S16;

#line 80
    }

#line 80
    int cellY_0;

#line 80
    uint perY_0;

#line 80
    float fy_0;

#line 102
    if(shY_0 >= 0)
    {

#line 103
        uint uShY_0 = uint(shY_0);

        float sfY_0 = fTex_0.y * float(1U << uShY_0);
        float flY_0 = floor(sfY_0);

        float _S18 = sfY_0 - flY_0;
        uint _S19 = max((bakedSize_0.y) << uShY_0, 1U);

#line 109
        cellY_0 = int(uint(cY_0) << uShY_0) + int(flY_0);

#line 109
        perY_0 = _S19;

#line 109
        fy_0 = _S18;

#line 102
    }
    else
    {

#line 111
        uint kY_0 = uint(- shY_0);
        uint _S20 = 1U << kY_0;

        float remY_0 = (float(cY_0 & int(_S20 - 1U)) + fTex_0.y) * (1.0 / float(_S20));
        float flY_1 = floor(remY_0);

        float _S21 = remY_0 - flY_1;
        uint _S22 = max((bakedSize_0.y) >> kY_0, 1U);

#line 118
        cellY_0 = (cY_0 >> int(kY_0)) + int(flY_1);

#line 118
        perY_0 = _S22;

#line 118
        fy_0 = _S21;

#line 102
    }

#line 102
    uint x0_0;

#line 121
    if(_S10)
    {

#line 121
        uint _S23 = s6k_md_pmod_0(cellX_0, perX_0);

#line 121
        x0_0 = _S23;

#line 121
    }
    else
    {

#line 121
        x0_0 = uint(cellX_0);

#line 121
    }

#line 121
    uint x1_0;
    if(_S10)
    {

#line 122
        uint _S24 = s6k_md_pmod_0(cellX_0 + 1, perX_0);

#line 122
        x1_0 = _S24;

#line 122
    }
    else
    {

#line 122
        x1_0 = uint(cellX_0 + 1);

#line 122
    }

#line 122
    uint y0_0;
    if(_S10)
    {

#line 123
        uint _S25 = s6k_md_pmod_0(cellY_0, perY_0);

#line 123
        y0_0 = _S25;

#line 123
    }
    else
    {

#line 123
        y0_0 = uint(cellY_0);

#line 123
    }

#line 123
    uint y1_0;
    if(_S10)
    {

#line 124
        uint _S26 = s6k_md_pmod_0(cellY_0 + 1, perY_0);

#line 124
        y1_0 = _S26;

#line 124
    }
    else
    {

#line 124
        y1_0 = uint(cellY_0 + 1);

#line 124
    }

    uint bandSeed_0 = seed_0 ^ (uint(j_0 + 1) * 2654435761U);
    vec2 g00_2 = s6k_md_grad_0(s6k_md_hash3_0(x0_0, y0_0, bandSeed_0));
    vec2 g10_0 = s6k_md_grad_0(s6k_md_hash3_0(x1_0, y0_0, bandSeed_0));
    vec2 g01_2 = s6k_md_grad_0(s6k_md_hash3_0(x0_0, y1_0, bandSeed_0));
    vec2 g11_2 = s6k_md_grad_0(s6k_md_hash3_0(x1_0, y1_0, bandSeed_0));

    float n00_0 = dot(g00_2, vec2(fx_0, fy_0));
    float _S27 = fx_0 - 1.0;
    float _S28 = fy_0 - 1.0;

#line 134
    float n01_0 = dot(g01_2, vec2(fx_0, _S28));


    float ux_0 = fx_0 * fx_0 * fx_0 * (fx_0 * (fx_0 * 6.0 - 15.0) + 10.0);
    float uy_0 = fy_0 * fy_0 * fy_0 * (fy_0 * (fy_0 * 6.0 - 15.0) + 10.0);


    float dux_0 = 30.0 * fx_0 * fx_0 * _S27 * _S27;


    float _S29 = dot(g10_0, vec2(_S27, fy_0)) - n00_0;

#line 144
    float nx0_0 = n00_0 + ux_0 * _S29;
    float _S30 = dot(g11_2, vec2(_S27, _S28)) - n01_0;
    float _S31 = n01_0 + ux_0 * _S30 - nx0_0;

    float _S32 = g00_2.x;

#line 148
    float dnx0dx_0 = _S32 + ux_0 * (g10_0.x - _S32) + dux_0 * _S29;
    float _S33 = g01_2.x;


    float _S34 = g00_2.y;

#line 152
    float dnx0dy_0 = _S34 + ux_0 * (g10_0.y - _S34);
    float _S35 = g01_2.y;


    return vec3(nx0_0 + uy_0 * _S31, dnx0dx_0 + uy_0 * (_S33 + ux_0 * (g11_2.x - _S33) + dux_0 * _S30 - dnx0dx_0), dnx0dy_0 + uy_0 * (_S35 + ux_0 * (g11_2.y - _S35) - dnx0dy_0) + 30.0 * fy_0 * fy_0 * _S28 * _S28 * _S31) * 1.4142135381698608;
}


#line 192
vec4 s6k_md_apply_0(ivec2 cTex_1, vec2 fTex_1, uvec2 bakedSize_1, uint isClamp_1, uint seed_1, vec4 fp_1, vec3 baseNrmTS_0, float baseRough_0, float surfaceMask_0, float edgeMask_0, float normalYSign_0, vec4 params0_2, vec4 params1_3)
{

#line 207
    uint mode_2 = uint(round(max(params0_2.x, 0.0)));
    float strength_1 = clamp(params0_2.y, 0.0, 2.0);
    float _S36 = max(params0_2.z, 0.0);
    float _S37 = max(params0_2.w, 0.0);
    float M_1 = fp_1.x;
    float rhoAJ_1 = fp_1.z;
    float gate_1 = fp_1.w;

#line 213
    bool _S38;

    if(mode_2 == 0U)
    {

#line 215
        _S38 = true;

#line 215
    }
    else
    {

#line 215
        _S38 = gate_1 <= 0.0;

#line 215
    }

#line 215
    if(_S38)
    {

#line 215
        _S38 = true;

#line 215
    }
    else
    {

#line 215
        _S38 = strength_1 <= 0.0;

#line 215
    }

#line 215
    if(_S38)
    {

#line 215
        _S38 = true;

#line 215
    }
    else
    {

#line 215
        _S38 = surfaceMask_0 <= 0.0;

#line 215
    }

#line 215
    if(_S38)
    {

#line 215
        _S38 = true;

#line 215
    }
    else
    {

#line 215
        _S38 = edgeMask_0 <= 0.0;

#line 215
    }

#line 215
    if(_S38)
    {

#line 216
        return vec4(baseNrmTS_0, baseRough_0);
    }

#line 216
    float rghMask_0;


    if(mode_2 == 3U)
    {

#line 219
        rghMask_0 = 1.0;

#line 219
    }
    else
    {

#line 219
        rghMask_0 = smoothstep(0.14000000059604645, 0.44999998807907104, baseRough_0);

#line 219
    }
    float finalMask_0 = gate_1 * clamp(surfaceMask_0, 0.0, 1.0) * clamp(edgeMask_0, 0.0, 1.0) * rghMask_0 * strength_1;
    if(finalMask_0 <= 9.99999997475242708e-07)
    {

#line 222
        return vec4(baseNrmTS_0, baseRough_0);
    }

    float _S39 = min(log2(0.125 / max(rhoAJ_1, 9.99999997475242708e-07)), 9.0);
    float kf_0 = floor(_S39);
    int k_0 = int(kf_0);
    float t_0 = _S39 - kf_0;
    float omt_0 = 1.0 - t_0;
    vec3 wRaw_0 = vec3(0.5 * omt_0 * omt_0, 0.5 + t_0 - t_0 * t_0, 0.5 * t_0 * t_0);
    vec3 wNorm_0 = wRaw_0 / max(length(wRaw_0), 9.99999997475242708e-07);

    int j0_0 = k_0 - 1;

    int j2_0 = k_0 + 1;
    bool _S40 = j0_0 >= 0;

#line 236
    float b0_0;

#line 236
    if(_S40)
    {

#line 236
        b0_0 = wNorm_0.x;

#line 236
    }
    else
    {

#line 236
        b0_0 = 0.0;

#line 236
    }
    bool _S41 = k_0 >= 0;

#line 237
    float b1_0;

#line 237
    if(_S41)
    {

#line 237
        b1_0 = wNorm_0.y;

#line 237
    }
    else
    {

#line 237
        b1_0 = 0.0;

#line 237
    }
    bool _S42 = j2_0 >= 0;

#line 238
    float b2_0;

#line 238
    if(_S42)
    {

#line 238
        b2_0 = wNorm_0.z;

#line 238
    }
    else
    {

#line 238
        b2_0 = 0.0;

#line 238
    }

#line 238
    float anchor_0;

    if(mode_2 == 1U)
    {

#line 240
        anchor_0 = 0.30000001192092896 * (1.0 - smoothstep(128.0, 256.0, M_1));

#line 240
    }
    else
    {

#line 240
        anchor_0 = 0.0;

#line 240
    }
    float a2_0 = anchor_0 * anchor_0;
    float _S43 = max(1.0 - a2_0, 0.0);
    float rem_0 = sqrt(_S43);

#line 243
    float c0_2;

    if(j0_0 == 0)
    {

#line 245
        c0_2 = sqrt(a2_0 + _S43 * b0_0 * b0_0);

#line 245
    }
    else
    {

#line 245
        c0_2 = rem_0 * b0_0;

#line 245
    }

#line 245
    float c1_0;
    if(k_0 == 0)
    {

#line 246
        c1_0 = sqrt(a2_0 + _S43 * b1_0 * b1_0);

#line 246
    }
    else
    {

#line 246
        c1_0 = rem_0 * b1_0;

#line 246
    }

#line 246
    float c2_0;
    if(j2_0 == 0)
    {

#line 247
        c2_0 = sqrt(a2_0 + _S43 * b2_0 * b2_0);

#line 247
    }
    else
    {

#line 247
        c2_0 = rem_0 * b2_0;

#line 247
    }

    uvec2 shifts_2 = s6k_md_aniso_shift_0(mode_2, params1_3);
    float invRx_1 = 1.0 / float(1U << (shifts_2.x));
    float invRy_1 = 1.0 / float(1U << (shifts_2.y));


    const vec2 gradH_0 = vec2(0.0, 0.0);

    if(_S40)
    {

#line 256
        _S38 = c0_2 > 9.9999997473787516e-06;

#line 256
    }
    else
    {

#line 256
        _S38 = false;

#line 256
    }

#line 256
    float microVal_0;

#line 256
    vec2 gradH_1;

#line 256
    if(_S38)
    {

#line 257
        vec3 n_0 = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, j0_0, shifts_2);

        vec2 _S44 = c0_2 * vec2(n_0.y * invRx_1, n_0.z * invRy_1);

#line 259
        microVal_0 = c0_2 * n_0.x;

#line 259
        gradH_1 = _S44;

#line 256
    }
    else
    {

#line 256
        microVal_0 = 0.0;

#line 256
        gradH_1 = gradH_0;

#line 256
    }

#line 261
    if(_S41)
    {

#line 261
        _S38 = c1_0 > 9.9999997473787516e-06;

#line 261
    }
    else
    {

#line 261
        _S38 = false;

#line 261
    }

#line 261
    if(_S38)
    {

#line 262
        vec3 n_1 = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, k_0, shifts_2);

        vec2 gradH_2 = gradH_1 + c1_0 * vec2(n_1.y * invRx_1, n_1.z * invRy_1);

#line 264
        microVal_0 = microVal_0 + c1_0 * n_1.x;

#line 264
        gradH_1 = gradH_2;

#line 261
    }
    else
    {

#line 261
    }

#line 266
    if(_S42)
    {

#line 266
        _S38 = c2_0 > 9.9999997473787516e-06;

#line 266
    }
    else
    {

#line 266
        _S38 = false;

#line 266
    }

#line 266
    if(_S38)
    {

#line 267
        vec3 n_2 = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, j2_0, shifts_2);

        vec2 gradH_3 = gradH_1 + c2_0 * vec2(n_2.y * invRx_1, n_2.z * invRy_1);

#line 269
        microVal_0 = microVal_0 + c2_0 * n_2.x;

#line 269
        gradH_1 = gradH_3;

#line 266
    }
    else
    {

#line 266
    }

#line 271
    if(k_0 >= 2)
    {

#line 271
        _S38 = anchor_0 > 9.9999997473787516e-05;

#line 271
    }
    else
    {

#line 271
        _S38 = false;

#line 271
    }

#line 271
    if(_S38)
    {

#line 272
        vec3 n_3 = s6k_md_noise_band_0(cTex_1, fTex_1, bakedSize_1, isClamp_1, seed_1, 0, shifts_2);
        float microVal_1 = microVal_0 + anchor_0 * n_3.x;

#line 273
        gradH_1 = gradH_1 + anchor_0 * vec2(n_3.y * invRx_1, n_3.z * invRy_1);

#line 273
        microVal_0 = microVal_1;

#line 271
    }
    else
    {

#line 271
    }

#line 277
    float zRaw_0 = baseNrmTS_0.z;

#line 284
    return vec4(normalize(vec3(baseNrmTS_0.xy + vec2(- gradH_1.x, - gradH_1.y * normalYSign_0) * (finalMask_0 * _S36) * max(zRaw_0, 9.9999997473787516e-05), zRaw_0)), baseRough_0 + clamp(microVal_0, -1.0, 1.0) * min(_S37 * finalMask_0, max(0.0, min(baseRough_0 - 0.045000001788139343, 0.98000001907348633 - baseRough_0))));
}


#line 41 0
layout(local_size_x = 64, local_size_y = 1, local_size_z = 1) in;
void main()
{

#line 42
    uint idx_0 = gl_GlobalInvocationID.x;
    if(idx_0 >= (u_mdMeta_0.countPad_0.x))
    {

#line 43
        return;
    }

#line 43
    vec4 _S45 = inCases_0._data[uint(idx_0)].params0_0;

#line 43
    vec4 _S46 = inCases_0._data[uint(idx_0)].params1_0;


    vec4 fp_2 = s6k_md_footprint_0(inCases_0._data[uint(idx_0)].ab_0.xy, inCases_0._data[uint(idx_0)].ab_0.zw, inCases_0._data[uint(idx_0)].params0_0, inCases_0._data[uint(idx_0)].params1_0);
    float em_0 = s6k_md_edge_mask_0(inCases_0._data[uint(idx_0)].c0_0, inCases_0._data[uint(idx_0)].cE_0, inCases_0._data[uint(idx_0)].cW_0, inCases_0._data[uint(idx_0)].cS_0, inCases_0._data[uint(idx_0)].cN_0);

#line 47
    vec4 _S47 = inCases_0._data[uint(idx_0)].masks_0;
    float _S48 = inCases_0._data[uint(idx_0)].masks_0.y;

#line 48
    float effEm_0;

#line 48
    if(_S48 >= 0.0)
    {

#line 48
        effEm_0 = _S48;

#line 48
    }
    else
    {

#line 48
        effEm_0 = em_0;

#line 48
    }
    vec4 outNR_0 = s6k_md_apply_0(inCases_0._data[uint(idx_0)].cTexPad_0.xy, inCases_0._data[uint(idx_0)].fTexPad_0.xy, inCases_0._data[uint(idx_0)].sizeSeed_0.xy, inCases_0._data[uint(idx_0)].sizeSeed_0.z, inCases_0._data[uint(idx_0)].sizeSeed_0.w, fp_2, inCases_0._data[uint(idx_0)].baseNrmRgh_0.xyz, inCases_0._data[uint(idx_0)].baseNrmRgh_0.w, _S47.x, effEm_0, _S47.z, _S45, _S46);

#line 65
    MicroDetailTestResult_0 res_0;
    res_0.fp_0 = fp_2;
    res_0.nrmRgh_0 = outNR_0;
    res_0.aux_0 = vec4(em_0, effEm_0, 0.0, 0.0);
    outResults_0._data[uint(idx_0)] = res_0;
    return;
}

