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

#line 47
layout(binding = 7)
uniform texture2D srcAuxOrAlb_0;


#line 48
layout(binding = 8)
uniform texture2D srcNrmAoH_0;


#line 49
layout(binding = 9)
uniform texture2D srcAuxMap_0;


#line 45
layout(rgba8)
writeonly
layout(binding = 5)
uniform image2D outAlbedoRough_0;


#line 46
layout(rgba8)
writeonly
layout(binding = 6)
uniform image2D outNormalAoHeight_0;


#line 50
layout(rgba8)
writeonly
layout(binding = 10)
uniform image2D outGltfOrm_0;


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


#line 274 1
vec2 clamp_normal_disk_0(vec2 nxy_in_0, float lim_0)
{

#line 275
    float l_0 = length(nxy_in_0);

#line 275
    vec2 _S1;
    if(l_0 > lim_0)
    {

#line 276
        _S1 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07));

#line 276
    }
    else
    {

#line 276
        _S1 = nxy_in_0;

#line 276
    }

#line 276
    return _S1;
}


#line 447 0
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 448
    uint W_0 = u_cfg_0.dims_0.x;

#line 448
    uint H_0;
    if((u_cfg_0.dims_0.y) > 0U)
    {

#line 449
        H_0 = u_cfg_0.dims_0.y;

#line 449
    }
    else
    {

#line 449
        H_0 = W_0;

#line 449
    }

#line 449
    bool _S2;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 450
        _S2 = true;

#line 450
    }
    else
    {

#line 450
        _S2 = (gl_GlobalInvocationID.y) >= H_0;

#line 450
    }

#line 450
    if(_S2)
    {

#line 450
        return;
    }

    uvec2 dstXY_0 = uvec2(uint(int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.z), uint(int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.w));

    ivec3 _S3 = ivec3(ivec2(int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.x, int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.y), 0);

#line 455
    vec4 albRgh_0 = (texelFetch((srcAuxOrAlb_0), ((_S3)).xy, ((_S3)).z));
    vec4 nrmAoH_0 = (texelFetch((srcNrmAoH_0), ((_S3)).xy, ((_S3)).z));
    uint packMode_0 = u_cfg_0.flags_0.y;

#line 457
    int metSlot_0;

#line 457
    int thkSlot_0;

#line 457
    int opaSlot_0;

#line 457
    int aniSlot_0;

#line 464
    if((u_cfg_0.flags_0.w) != 0U)
    {

#line 465
        uint pk_0 = u_cfg_0.flags_0.x;

        int _S4 = int((pk_0 >> 4U) & 15U) - 1;
        int _S5 = int((pk_0 >> 8U) & 15U) - 1;
        int _S6 = int((pk_0 >> 12U) & 15U) - 1;

#line 469
        metSlot_0 = int(pk_0 & 15U) - 1;

#line 469
        thkSlot_0 = _S4;

#line 469
        opaSlot_0 = _S5;

#line 469
        aniSlot_0 = _S6;

#line 464
    }
    else
    {

#line 471
        uint auxType_0 = u_cfg_0.flags_0.x;
        int auxCh_0 = int((u_cfg_0.flags_0.z) & 3U);
        if(auxType_0 == 1U)
        {

#line 473
            metSlot_0 = auxCh_0;

#line 473
            thkSlot_0 = -1;

#line 473
        }
        else
        {

#line 474
            if(auxType_0 == 2U)
            {

#line 474
                metSlot_0 = auxCh_0;

#line 474
            }
            else
            {

#line 474
                metSlot_0 = -1;

#line 474
            }

#line 461
            int _S7 = metSlot_0;

#line 461
            metSlot_0 = -1;

#line 461
            thkSlot_0 = _S7;

#line 473
        }

#line 473
        opaSlot_0 = -1;

#line 473
        aniSlot_0 = -1;

#line 464
    }

#line 477
    const vec4 _S8 = vec4(0.0, 0.0, 0.0, 1.0);
    bool _S9 = metSlot_0 >= 0;

#line 478
    if(_S9)
    {

#line 478
        _S2 = true;

#line 478
    }
    else
    {

#line 478
        _S2 = thkSlot_0 >= 0;

#line 478
    }

#line 478
    if(_S2)
    {

#line 478
        _S2 = true;

#line 478
    }
    else
    {

#line 478
        _S2 = opaSlot_0 >= 0;

#line 478
    }

#line 478
    if(_S2)
    {

#line 478
        _S2 = true;

#line 478
    }
    else
    {

#line 478
        _S2 = aniSlot_0 >= 0;

#line 478
    }

#line 478
    vec4 extPx_0;

#line 478
    if(_S2)
    {

#line 478
        extPx_0 = (texelFetch((srcAuxMap_0), ((_S3)).xy, ((_S3)).z));

#line 478
    }
    else
    {

#line 478
        extPx_0 = _S8;

#line 478
    }

#line 478
    float tVal_0;



    if(packMode_0 == 1U)
    {

#line 483
        float hVal_0 = clamp(nrmAoH_0.w, 0.0, 1.0);
        float _S10 = clamp(u_cfg_0.aux_0.y, 0.0, 1.0);
        if(thkSlot_0 >= 0)
        {

#line 485
            _S2 = thkSlot_0 < 4;

#line 485
        }
        else
        {

#line 485
            _S2 = false;

#line 485
        }

#line 485
        if(_S2)
        {

#line 485
            tVal_0 = clamp(pick_f4_0(extPx_0, uint(thkSlot_0)), 0.0, 1.0);

#line 485
        }
        else
        {

#line 485
            tVal_0 = _S10;

#line 485
        }


        ivec2 _S11 = ivec2(dstXY_0);

#line 488
        imageStore((outAlbedoRough_0), (_S11), vec4(hVal_0, hVal_0, hVal_0, 1.0));
        imageStore((outNormalAoHeight_0), (_S11), vec4(tVal_0, tVal_0, tVal_0, 1.0));

        if(aniSlot_0 >= 0)
        {

#line 491
            _S2 = aniSlot_0 <= 2;

#line 491
        }
        else
        {

#line 491
            _S2 = false;

#line 491
        }

#line 491
        if(_S2)
        {
            vec2 a2_0 = vec2(pick_f4_0(extPx_0, uint(aniSlot_0)) * 2.0 - 1.0, pick_f4_0(extPx_0, uint(aniSlot_0 + 1)) * 2.0 - 1.0);



            float s_0 = clamp(length(a2_0), 0.0, 1.0);

#line 497
            vec2 u2_0;
            if(s_0 > 9.9999997473787516e-05)
            {

#line 498
                u2_0 = a2_0 / s_0;

#line 498
            }
            else
            {

#line 498
                u2_0 = vec2(1.0, 0.0);

#line 498
            }
            float _S12 = u2_0.x;

#line 499
            float cosT_0 = sqrt(max(0.5 * (1.0 + _S12), 0.0));
            if((u2_0.y) >= 0.0)
            {

#line 500
                tVal_0 = 1.0;

#line 500
            }
            else
            {

#line 500
                tVal_0 = -1.0;

#line 500
            }
            imageStore((outGltfOrm_0), (_S11), vec4(0.5 + 0.5 * cosT_0, 0.5 + 0.5 * (tVal_0 * sqrt(max(0.5 * (1.0 - _S12), 0.0))), s_0, 1.0));

#line 491
        }
        else
        {

#line 503
            imageStore((outGltfOrm_0), (_S11), vec4(hVal_0, tVal_0, 0.0, 1.0));

#line 491
        }

#line 505
        return;
    }

    vec2 nxy_0 = clamp_normal_disk_0(nrmAoH_0.xy * 2.0 - 1.0, 0.95999997854232788);

    vec3 n01_0 = vec3(0.5 + 0.5 * nxy_0.x, 0.5 + 0.5 * nxy_0.y, 0.5 + 0.5 * sqrt(max(1.0 - dot(nxy_0, nxy_0), 0.0099999997764825821)));

    float ao_0 = clamp(nrmAoH_0.z, 0.0, 1.0);
    float rgh_0 = clamp(albRgh_0.w, 0.045000001788139343, 0.98000001907348633);
    float _S13 = clamp(u_cfg_0.aux_0.x, 0.0, 1.0);
    if(_S9)
    {

#line 515
        _S2 = metSlot_0 < 4;

#line 515
    }
    else
    {

#line 515
        _S2 = false;

#line 515
    }

#line 515
    if(_S2)
    {

#line 515
        tVal_0 = clamp(pick_f4_0(extPx_0, uint(metSlot_0)), 0.0, 1.0);

#line 515
    }
    else
    {

#line 515
        tVal_0 = _S13;

#line 515
    }



    if(opaSlot_0 >= 0)
    {

#line 519
        _S2 = opaSlot_0 < 4;

#line 519
    }
    else
    {

#line 519
        _S2 = false;

#line 519
    }

#line 519
    float opa_0;

#line 519
    if(_S2)
    {

#line 519
        opa_0 = clamp(pick_f4_0(extPx_0, uint(opaSlot_0)), 0.0, 1.0);

#line 519
    }
    else
    {

#line 519
        opa_0 = 1.0;

#line 519
    }



    ivec2 _S14 = ivec2(dstXY_0);

#line 523
    imageStore((outAlbedoRough_0), (_S14), vec4(albRgh_0.xyz, opa_0));
    imageStore((outNormalAoHeight_0), (_S14), vec4(n01_0, 1.0));
    imageStore((outGltfOrm_0), (_S14), vec4(ao_0, rgh_0, tVal_0, 1.0));
    return;
}

