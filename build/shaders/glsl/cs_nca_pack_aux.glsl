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

#line 41
layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_weights_0;

#line 42
layout(binding = 2)
uniform texture2DArray srcState_0;



layout(binding = 7)
uniform texture2D srcAuxOrAlb_0;


#line 45
layout(rgba8)
writeonly
layout(binding = 5)
uniform image2D outAlbedoRough_0;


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


#line 287
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 288
    uint W_0 = u_cfg_0.dims_0.x;

#line 288
    bool _S1;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 289
        _S1 = true;

#line 289
    }
    else
    {

#line 289
        _S1 = (gl_GlobalInvocationID.y) >= W_0;

#line 289
    }

#line 289
    if(_S1)
    {

#line 289
        return;
    }
    int sx_0 = int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.x;
    int sy_0 = int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.y;
    uint _S2 = uint(int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.z);

#line 293
    uint _S3 = uint(int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.w);

#line 293
    uvec2 dstXY_0 = uvec2(_S2, _S3);

    vec4 slotsA_0 = u_weights_0._data[uint(46U)];
    int metSlot_0 = int(round(slotsA_0.x));
    int thkSlot_0 = int(round(slotsA_0.y));
    int opaSlot_0 = int(round(slotsA_0.z));

    uint chMode_0 = u_cfg_0.flags_0.x;
    uint pFlags_0 = u_cfg_0.flags_0.y;

#line 301
    int targetSlot_0;

    if((pFlags_0 & 4U) != 0U)
    {

#line 303
        targetSlot_0 = int(u_cfg_0.flags_0.z);

#line 303
    }
    else
    {

#line 305
        if(metSlot_0 >= 0)
        {

#line 305
            targetSlot_0 = metSlot_0;

#line 305
        }
        else
        {

#line 307
            if(thkSlot_0 >= 0)
            {

#line 307
                targetSlot_0 = thkSlot_0;

#line 307
            }
            else
            {

#line 309
                if(opaSlot_0 >= 0)
                {

#line 309
                    targetSlot_0 = opaSlot_0;

#line 309
                }
                else
                {

#line 309
                    targetSlot_0 = -1;

#line 309
                }

#line 307
            }

#line 305
        }

#line 303
    }

#line 314
    if(targetSlot_0 >= 0)
    {

#line 314
        _S1 = targetSlot_0 < 4;

#line 314
    }
    else
    {

#line 314
        _S1 = false;

#line 314
    }

#line 314
    float auxVal_0;

#line 314
    if(_S1)
    {

#line 315
        ivec4 _S4 = ivec4(sx_0, sy_0, 2, 0);

        float raw_0 = pick_f4_0(u_weights_0._data[uint(44U)] + u_weights_0._data[uint(45U)] * (texelFetch((srcState_0), ((_S4)).xyz, ((_S4)).w)), uint(targetSlot_0));
        if(targetSlot_0 == opaSlot_0)
        {

#line 319
            vec4 aMeta_0 = u_weights_0._data[uint(51U)];
            float _S5 = aMeta_0.x;

#line 320
            if(_S5 > 0.0)
            {

#line 320
                auxVal_0 = _S5;

#line 320
            }
            else
            {

#line 320
                auxVal_0 = 0.5;

#line 320
            }
            float _S6 = aMeta_0.y;

#line 321
            float slope_0;

#line 321
            if(_S6 > 0.0)
            {

#line 321
                slope_0 = _S6;

#line 321
            }
            else
            {

#line 321
                slope_0 = 2.5;

#line 321
            }

#line 321
            auxVal_0 = clamp(auxVal_0 + slope_0 * raw_0, 0.0, 1.0);

#line 318
        }
        else
        {

#line 318
            auxVal_0 = clamp(raw_0, 0.0, 1.0);

#line 318
        }

#line 314
    }
    else
    {

#line 314
        auxVal_0 = 0.0;

#line 314
    }

#line 314
    vec4 outVal_0;

#line 329
    if(chMode_0 == 0U)
    {

#line 329
        outVal_0 = vec4(auxVal_0, auxVal_0, auxVal_0, 1.0);

#line 329
    }
    else
    {
        vec4 base_0 = vec4(0.0, 0.0, 0.0, 1.0);
        if((pFlags_0 & 1U) == 0U)
        {

#line 334
            ivec3 _S7 = ivec3(int(_S2), int(_S3), 0);

#line 334
            base_0 = (texelFetch((srcAuxOrAlb_0), ((_S7)).xy, ((_S7)).z));

#line 333
        }


        if(chMode_0 == 1U)
        {

#line 336
            base_0[0] = auxVal_0;

#line 336
        }
        else
        {

#line 337
            if(chMode_0 == 2U)
            {

#line 337
                base_0[1] = auxVal_0;

#line 337
            }
            else
            {

#line 338
                if(chMode_0 == 3U)
                {

#line 338
                    base_0[2] = auxVal_0;

#line 338
                }
                else
                {

#line 339
                    if(chMode_0 == 4U)
                    {

#line 339
                        base_0[3] = auxVal_0;

#line 339
                    }

#line 338
                }

#line 337
            }

#line 336
        }



        if((pFlags_0 & 2U) != 0U)
        {

#line 340
            base_0[3] = 1.0;

#line 340
        }

#line 340
        outVal_0 = base_0;

#line 329
    }

#line 343
    imageStore((outAlbedoRough_0), (ivec2(dstXY_0)), outVal_0);
    return;
}

