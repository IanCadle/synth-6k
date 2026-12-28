#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;

#line 11 0
struct NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
};


#line 40
layout(binding = 0)
layout(std140) uniform block_NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
}u_cfg_0;

#line 42
layout(binding = 2)
uniform texture2DArray srcState_0;


#line 41
layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_weights_0;

layout(rgba8)
writeonly
layout(binding = 5)
uniform image2D outAlbedoRough_0;


#line 46
layout(rgba8)
writeonly
layout(binding = 6)
uniform image2D outNormalAoHeight_0;


#line 61
float pick_f4_0(vec4 v_0, uint idx_0)
{

#line 62
    if(idx_0 == 1U)
    {

#line 62
        return v_0.y;
    }

#line 63
    if(idx_0 == 2U)
    {

#line 63
        return v_0.z;
    }

#line 64
    if(idx_0 == 3U)
    {

#line 64
        return v_0.w;
    }

#line 65
    return v_0.x;
}


#line 74
vec3 nca_ycocg_to_srgb_0(float Y_0, float Co_0, float Cg_0)
{

#line 75
    float t_0 = Y_0 - 0.5 * Cg_0;

    float b_0 = t_0 - 0.5 * Co_0;

    return clamp(vec3(b_0 + Co_0, t_0 + Cg_0, b_0), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
}


#line 354
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 355
    uint W_0 = u_cfg_0.dims_0.x;

#line 355
    bool _S1;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 356
        _S1 = true;

#line 356
    }
    else
    {

#line 356
        _S1 = (gl_GlobalInvocationID.y) >= W_0;

#line 356
    }

#line 356
    if(_S1)
    {

#line 356
        return;
    }


    uvec2 dstXY_0 = uvec2(uint(int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.z), uint(int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.w));

    ivec4 _S2 = ivec4(int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.x, int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.y, 2, 0);
    vec4 extVal_0 = u_weights_0._data[uint(44U)] + u_weights_0._data[uint(45U)] * (texelFetch((srcState_0), ((_S2)).xyz, ((_S2)).w));

    vec4 slotsA_0 = u_weights_0._data[uint(46U)];
    vec4 slotsB_0 = u_weights_0._data[uint(47U)];
    int _S3 = int(round(slotsA_0.x));
    int _S4 = int(round(slotsA_0.y));
    int _S5 = int(round(slotsA_0.z));
    int emSlot_0 = int(round(slotsA_0.w));
    int aniSlot_0 = int(round(slotsB_0.x));
    uint emMode_0 = uint(max(round(slotsB_0.y), 0.0));

    uint writeMask_0 = u_cfg_0.flags_0.x;
    if((writeMask_0 & 1U) != 0U)
    {

#line 376
        vec4 aMeta_0 = u_weights_0._data[uint(51U)];
        float _S6 = aMeta_0.x;

#line 377
        float _S7;

#line 377
        if(_S6 > 0.0)
        {

#line 377
            _S7 = _S6;

#line 377
        }
        else
        {

#line 377
            _S7 = 0.5;

#line 377
        }
        float _S8 = aMeta_0.y;

#line 378
        float _S9;

#line 378
        if(_S8 > 0.0)
        {

#line 378
            _S9 = _S8;

#line 378
        }
        else
        {

#line 378
            _S9 = 2.5;

#line 378
        }


        const vec2 _S10 = vec2(0.5, 0.5);
        bool _S11 = aniSlot_0 >= 0;

#line 382
        if(_S11)
        {

#line 382
            _S1 = aniSlot_0 <= 2;

#line 382
        }
        else
        {

#line 382
            _S1 = false;

#line 382
        }

#line 382
        vec2 aniso01_0;

#line 382
        if(_S1)
        {

#line 383
            vec2 a2_0 = vec2(pick_f4_0(extVal_0, uint(aniSlot_0)), pick_f4_0(extVal_0, uint(aniSlot_0 + 1)));
            float al_0 = length(a2_0);
            if(al_0 > 1.0)
            {

#line 385
                aniso01_0 = a2_0 * (1.0 / max(al_0, 1.00000001168609742e-07));

#line 385
            }
            else
            {

#line 385
                aniso01_0 = a2_0;

#line 385
            }

#line 385
            aniso01_0 = vec2(0.5 + 0.5 * aniso01_0.x, 0.5 + 0.5 * aniso01_0.y);

#line 382
        }
        else
        {

#line 382
            aniso01_0 = _S10;

#line 382
        }

#line 389
        float  outCh_0[4];

#line 389
        outCh_0[0] = 1.0;

#line 389
        outCh_0[1] = 1.0;

#line 389
        outCh_0[2] = 1.0;

#line 389
        outCh_0[3] = 1.0;

#line 389
        int s_0 = 0;
        for(;;)
        {

#line 390
            if(s_0 < 4)
            {
            }
            else
            {

#line 390
                break;
            }

#line 391
            float raw_0 = pick_f4_0(extVal_0, uint(s_0));
            if(s_0 == _S3)
            {

#line 392
                _S1 = true;

#line 392
            }
            else
            {

#line 392
                _S1 = s_0 == _S4;

#line 392
            }

#line 392
            if(_S1)
            {

#line 393
                outCh_0[s_0] = clamp(raw_0, 0.0, 1.0);

#line 392
            }
            else
            {

#line 394
                if(s_0 == _S5)
                {

#line 395
                    outCh_0[s_0] = clamp(_S7 + _S9 * raw_0, 0.0, 1.0);

#line 394
                }
                else
                {

#line 396
                    if(s_0 == aniSlot_0)
                    {

#line 397
                        outCh_0[s_0] = aniso01_0.x;

#line 396
                    }
                    else
                    {

#line 396
                        bool _S12;

                        if(_S11)
                        {

#line 398
                            _S12 = s_0 == (aniSlot_0 + 1);

#line 398
                        }
                        else
                        {

#line 398
                            _S12 = false;

#line 398
                        }

#line 398
                        if(_S12)
                        {

#line 399
                            outCh_0[s_0] = aniso01_0.y;

#line 398
                        }

#line 396
                    }

#line 394
                }

#line 392
            }

#line 390
            s_0 = s_0 + 1;

#line 390
        }

#line 402
        imageStore((outAlbedoRough_0), (ivec2(dstXY_0)), vec4(outCh_0[0], outCh_0[1], outCh_0[2], outCh_0[3]));

#line 375
    }

#line 405
    if((writeMask_0 & 2U) != 0U)
    {

#line 406
        const vec3 _S13 = vec3(0.0, 0.0, 0.0);
        if(emMode_0 == 1U)
        {

#line 407
            _S1 = emSlot_0 >= 0;

#line 407
        }
        else
        {

#line 407
            _S1 = false;

#line 407
        }

#line 407
        if(_S1)
        {

#line 407
            _S1 = emSlot_0 < 4;

#line 407
        }
        else
        {

#line 407
            _S1 = false;

#line 407
        }

#line 407
        vec3 em_srgb_0;

#line 407
        if(_S1)
        {


            vec3 c1_0 = u_weights_0._data[uint(48U)].xyz;
            vec3 c2_0 = u_weights_0._data[uint(49U)].xyz;
            vec3 c3_0 = u_weights_0._data[uint(50U)].xyz;
            float t_1 = clamp((pick_f4_0(extVal_0, uint(emSlot_0)) - 0.02500000037252903) / 0.97500002384185791, 0.0, 1.0) * 3.0;
            if(t_1 <= 1.0)
            {

#line 415
                em_srgb_0 = mix(_S13, c1_0, vec3(t_1));

#line 415
            }
            else
            {

#line 416
                if(t_1 <= 2.0)
                {

#line 416
                    em_srgb_0 = mix(c1_0, c2_0, vec3(t_1 - 1.0));

#line 416
                }
                else
                {

#line 416
                    em_srgb_0 = mix(c2_0, c3_0, vec3(t_1 - 2.0));

#line 416
                }

#line 415
            }

#line 415
            em_srgb_0 = clamp(em_srgb_0, _S13, vec3(1.0, 1.0, 1.0));

#line 407
        }
        else
        {

#line 419
            if(emMode_0 == 2U)
            {

#line 419
                _S1 = emSlot_0 >= 0;

#line 419
            }
            else
            {

#line 419
                _S1 = false;

#line 419
            }

#line 419
            if(_S1)
            {

#line 419
                _S1 = emSlot_0 <= 1;

#line 419
            }
            else
            {

#line 419
                _S1 = false;

#line 419
            }

#line 419
            if(_S1)
            {



                vec3 rgb_raw_0 = nca_ycocg_to_srgb_0(pick_f4_0(extVal_0, uint(emSlot_0)), pick_f4_0(extVal_0, uint(emSlot_0 + 1)), pick_f4_0(extVal_0, uint(emSlot_0 + 2)));
                float _S14 = max(rgb_raw_0.x, max(rgb_raw_0.y, rgb_raw_0.z));
                if(_S14 > 0.02500000037252903)
                {

#line 426
                    em_srgb_0 = clamp(rgb_raw_0 * ((_S14 - 0.02500000037252903) / (0.97500002384185791 * _S14)), _S13, vec3(1.0, 1.0, 1.0));

#line 426
                }
                else
                {

#line 426
                    em_srgb_0 = _S13;

#line 426
                }

#line 419
            }
            else
            {

#line 419
                em_srgb_0 = _S13;

#line 419
            }

#line 407
        }

#line 430
        imageStore((outNormalAoHeight_0), (ivec2(dstXY_0)), vec4(em_srgb_0, 1.0));

#line 405
    }

#line 432
    return;
}

