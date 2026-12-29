#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
};

layout(binding = 0)
layout(std140) uniform block_NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
}u_cfg_0;
layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_weights_0;
layout(binding = 2)
uniform texture2DArray srcState_0;

layout(binding = 7)
uniform texture2D srcAuxOrAlb_0;

layout(rgba8)
writeonly
layout(binding = 5)
uniform image2D outAlbedoRough_0;

float pick_f4_0(vec4 v_0, uint idx_0)
{
    if(idx_0 == 1U)
    {
        return v_0.y;
    }
    if(idx_0 == 2U)
    {
        return v_0.z;
    }
    if(idx_0 == 3U)
    {
        return v_0.w;
    }
    return v_0.x;
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint W_0 = u_cfg_0.dims_0.x;
    bool _S1;
    if((gl_GlobalInvocationID.x) >= W_0)
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gl_GlobalInvocationID.y) >= W_0;
    }
    if(_S1)
    {
        return;
    }
    int sx_0 = int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.x;
    int sy_0 = int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.y;
    uint _S2 = uint(int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.z);
    uint _S3 = uint(int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.w);
    uvec2 dstXY_0 = uvec2(_S2, _S3);
    vec4 slotsA_0 = u_weights_0._data[uint(46U)];
    int metSlot_0 = int(round(slotsA_0.x));
    int thkSlot_0 = int(round(slotsA_0.y));
    int opaSlot_0 = int(round(slotsA_0.z));
    uint chMode_0 = u_cfg_0.flags_0.x;
    uint pFlags_0 = u_cfg_0.flags_0.y;
    int targetSlot_0;
    if((pFlags_0 & 4U) != 0U)
    {
        targetSlot_0 = int(u_cfg_0.flags_0.z);
    }
    else
    {
        if(metSlot_0 >= 0)
        {
            targetSlot_0 = metSlot_0;
        }
        else
        {
            if(thkSlot_0 >= 0)
            {
                targetSlot_0 = thkSlot_0;
            }
            else
            {
                if(opaSlot_0 >= 0)
                {
                    targetSlot_0 = opaSlot_0;
                }
                else
                {
                    targetSlot_0 = -1;
                }
            }
        }
    }
    if(targetSlot_0 >= 0)
    {
        _S1 = targetSlot_0 < 4;
    }
    else
    {
        _S1 = false;
    }
    float auxVal_0;
    if(_S1)
    {
        ivec4 _S4 = ivec4(sx_0, sy_0, 2, 0);
        float raw_0 = pick_f4_0(u_weights_0._data[uint(44U)] + u_weights_0._data[uint(45U)] * (texelFetch((srcState_0), ((_S4)).xyz, ((_S4)).w)), uint(targetSlot_0));
        if(targetSlot_0 == opaSlot_0)
        {
            vec4 aMeta_0 = u_weights_0._data[uint(51U)];
            float _S5 = aMeta_0.x;
            if(_S5 > 0.0)
            {
                auxVal_0 = _S5;
            }
            else
            {
                auxVal_0 = 0.5;
            }
            float _S6 = aMeta_0.y;
            float slope_0;
            if(_S6 > 0.0)
            {
                slope_0 = _S6;
            }
            else
            {
                slope_0 = 2.5;
            }
            auxVal_0 = clamp(auxVal_0 + slope_0 * raw_0, 0.0, 1.0);
        }
        else
        {
            auxVal_0 = clamp(raw_0, 0.0, 1.0);
        }
    }
    else
    {
        auxVal_0 = 0.0;
    }
    vec4 outVal_0;
    if(chMode_0 == 0U)
    {
        outVal_0 = vec4(auxVal_0, auxVal_0, auxVal_0, 1.0);
    }
    else
    {
        vec4 base_0 = vec4(0.0, 0.0, 0.0, 1.0);
        if((pFlags_0 & 1U) == 0U)
        {
            ivec3 _S7 = ivec3(int(_S2), int(_S3), 0);
            base_0 = (texelFetch((srcAuxOrAlb_0), ((_S7)).xy, ((_S7)).z));
        }
        if(chMode_0 == 1U)
        {
            base_0[0] = auxVal_0;
        }
        else
        {
            if(chMode_0 == 2U)
            {
                base_0[1] = auxVal_0;
            }
            else
            {
                if(chMode_0 == 3U)
                {
                    base_0[2] = auxVal_0;
                }
                else
                {
                    if(chMode_0 == 4U)
                    {
                        base_0[3] = auxVal_0;
                    }
                }
            }
        }
        if((pFlags_0 & 2U) != 0U)
        {
            base_0[3] = 1.0;
        }
        outVal_0 = base_0;
    }
    imageStore((outAlbedoRough_0), (ivec2(dstXY_0)), outVal_0);
    return;
}

