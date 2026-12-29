#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct NtcCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
};

layout(binding = 0)
layout(std140) uniform block_NtcCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
}u_cfg_0;
layout(binding = 2)
uniform texture2DArray texG0_0;

layout(binding = 3)
uniform texture2DArray texG1_0;

layout(rgba16f)
writeonly
layout(binding = 5)
uniform image2DArray dstState_0;

layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_ntc_0;
int wrap_or_clamp_0(int v_0, int dim_0, bool doClamp_0)
{
    if(doClamp_0)
    {
        return clamp(v_0, 0, dim_0 - 1);
    }
    if(v_0 < 0)
    {
        return v_0 + dim_0;
    }
    if(v_0 >= dim_0)
    {
        return v_0 - dim_0;
    }
    return v_0;
}

vec4 load_delta_0(int x_0, int y_0, int g_0)
{
    ivec4 _S1 = ivec4(x_0, y_0, g_0, 0);
    return (texelFetch((texG1_0), ((_S1)).xyz, ((_S1)).w)) - (texelFetch((texG0_0), ((_S1)).xyz, ((_S1)).w));
}

float ntc_pick4_0(vec4 v_1, uint k_0)
{
    if(k_0 == 1U)
    {
        return v_1.y;
    }
    if(k_0 == 2U)
    {
        return v_1.z;
    }
    if(k_0 == 3U)
    {
        return v_1.w;
    }
    return v_1.x;
}

vec4 ntc_set4_0(vec4 v_2, uint k_1, float val_0)
{
    if(k_1 == 0U)
    {
        return vec4(val_0, v_2.y, v_2.z, v_2.w);
    }
    if(k_1 == 1U)
    {
        return vec4(v_2.x, val_0, v_2.z, v_2.w);
    }
    if(k_1 == 2U)
    {
        return vec4(v_2.x, v_2.y, val_0, v_2.w);
    }
    return vec4(v_2.x, v_2.y, v_2.z, val_0);
}

vec3 ntc_ycocg_to_srgb_0(float Y_0, float Co_0, float Cg_0)
{
    float t_0 = Y_0 - 0.5 * Cg_0;
    float b_0 = t_0 - 0.5 * Co_0;
    return clamp(vec3(b_0 + Co_0, t_0 + Cg_0, b_0), vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    vec4 g2Gate_0;
    uint W_0 = u_cfg_0.dims_0.x;
    uint H_0 = u_cfg_0.dims_0.y;
    bool _S2;
    if((gl_GlobalInvocationID.x) >= W_0)
    {
        _S2 = true;
    }
    else
    {
        _S2 = (gl_GlobalInvocationID.y) >= H_0;
    }
    if(_S2)
    {
        return;
    }
    int r_0 = int(max(u_cfg_0.dims_0.z, 1U));
    uint fuseFlags_0 = u_cfg_0.dims_0.w;
    bool outResOnly_0 = (fuseFlags_0 & 1U) != 0U;
    bool doClamp_1 = (fuseFlags_0 & 6U) != 0U;
    bool pbr2texOnly_0 = (fuseFlags_0 & 8U) != 0U;
    float _S3 = max(u_cfg_0.aux_0.y, 0.0);
    int ix_0 = int(gl_GlobalInvocationID.x);
    int iy_0 = int(gl_GlobalInvocationID.y);
    int iW_0 = int(W_0);
    int iH_0 = int(H_0);
    int xm_0 = wrap_or_clamp_0(ix_0 - r_0, iW_0, doClamp_1);
    int xp_0 = wrap_or_clamp_0(ix_0 + r_0, iW_0, doClamp_1);
    int ym_0 = wrap_or_clamp_0(iy_0 - r_0, iH_0, doClamp_1);
    int yp_0 = wrap_or_clamp_0(iy_0 + r_0, iH_0, doClamp_1);
    ivec4 _S4 = ivec4(ix_0, iy_0, 3, 0);
    vec4 base3_0 = (texelFetch((texG0_0), ((_S4)).xyz, ((_S4)).w));
    float gate_0 = max(u_cfg_0.aux_0.x, 0.0) / (1.0 + exp(- clamp(base3_0.w, -12.0, 12.0)));
    vec4 maxV_0 = vec4(_S3, _S3, _S3, _S3);
    vec4 minV_0 = - maxV_0;
    const vec4 lo_0 = vec4(-4.0, -4.0, -4.0, -4.0);
    const vec4 hi_0 = vec4(4.0, 4.0, 4.0, 4.0);
    uvec2 dstXY_0 = uvec2(uint(ix_0 + u_cfg_0.tile_0.z), uint(iy_0 + u_cfg_0.tile_0.w));
    int g_1 = 0;
    for(;;)
    {
        if(g_1 < 2)
        {
        }
        else
        {
            break;
        }
        ivec4 _S5 = ivec4(ix_0, iy_0, g_1, 0);
        vec4 base_0 = (texelFetch((texG0_0), ((_S5)).xyz, ((_S5)).w));
        vec4 hp_0 = clamp(load_delta_0(ix_0, iy_0, g_1) - 0.25 * (load_delta_0(xm_0, iy_0, g_1) + load_delta_0(xp_0, iy_0, g_1) + load_delta_0(ix_0, ym_0, g_1) + load_delta_0(ix_0, yp_0, g_1)), minV_0, maxV_0) * gate_0;
        uvec3 _S6 = uvec3(dstXY_0, uint(g_1));
        if(outResOnly_0)
        {
            g2Gate_0 = hp_0;
        }
        else
        {
            g2Gate_0 = clamp(base_0 + hp_0, lo_0, hi_0);
        }
        imageStore((dstState_0), (ivec3(_S6)), g2Gate_0);
        g_1 = g_1 + 1;
    }
    if(pbr2texOnly_0)
    {
        _S2 = !outResOnly_0;
    }
    else
    {
        _S2 = false;
    }
    if(_S2)
    {
        return;
    }
    ivec4 _S7 = ivec4(ix_0, iy_0, 2, 0);
    vec4 base2_0 = (texelFetch((texG0_0), ((_S7)).xyz, ((_S7)).w));
    vec4 hp2_0 = clamp(load_delta_0(ix_0, iy_0, 2) - 0.25 * (load_delta_0(xm_0, iy_0, 2) + load_delta_0(xp_0, iy_0, 2) + load_delta_0(ix_0, ym_0, 2) + load_delta_0(ix_0, yp_0, 2)), minV_0, maxV_0);
    vec4 extVal_0 = u_ntc_0._data[uint(44U)] + u_ntc_0._data[uint(45U)] * base2_0;
    vec4 slotsA_0 = u_ntc_0._data[uint(46U)];
    int opaSlot_0 = int(round(slotsA_0.z));
    int emSlot_0 = int(round(slotsA_0.w));
    uint emMode_0 = uint(max(round(u_ntc_0._data[uint(47U)].y), 0.0));
    vec4 g2Gate_1 = vec4(gate_0, gate_0, gate_0, gate_0);
    if(opaSlot_0 >= 0)
    {
        _S2 = opaSlot_0 < 4;
    }
    else
    {
        _S2 = false;
    }
    if(_S2)
    {
        uint _S8 = uint(opaSlot_0);
        if((abs(ntc_pick4_0(extVal_0, _S8))) > 0.34999999403953552)
        {
            g2Gate_0 = ntc_set4_0(g2Gate_1, _S8, 0.0);
        }
        else
        {
            g2Gate_0 = g2Gate_1;
        }
    }
    else
    {
        g2Gate_0 = g2Gate_1;
    }
    if(emMode_0 == 1U)
    {
        _S2 = emSlot_0 >= 0;
    }
    else
    {
        _S2 = false;
    }
    if(_S2)
    {
        _S2 = emSlot_0 < 4;
    }
    else
    {
        _S2 = false;
    }
    if(_S2)
    {
        uint _S9 = uint(emSlot_0);
        if((ntc_pick4_0(extVal_0, _S9)) <= 0.02500000037252903)
        {
            g2Gate_0 = ntc_set4_0(g2Gate_0, _S9, 0.0);
        }
        else
        {
        }
    }
    else
    {
        if(emMode_0 == 2U)
        {
            _S2 = emSlot_0 >= 0;
        }
        else
        {
            _S2 = false;
        }
        if(_S2)
        {
            _S2 = emSlot_0 <= 1;
        }
        else
        {
            _S2 = false;
        }
        if(_S2)
        {
            uint _S10 = uint(emSlot_0);
            uint _S11 = uint(emSlot_0 + 1);
            uint _S12 = uint(emSlot_0 + 2);
            vec3 rgbRaw_0 = ntc_ycocg_to_srgb_0(ntc_pick4_0(extVal_0, _S10), ntc_pick4_0(extVal_0, _S11), ntc_pick4_0(extVal_0, _S12));
            if((max(rgbRaw_0.x, max(rgbRaw_0.y, rgbRaw_0.z))) <= 0.02500000037252903)
            {
                g2Gate_0 = ntc_set4_0(ntc_set4_0(ntc_set4_0(g2Gate_0, _S10, 0.0), _S11, 0.0), _S12, 0.0);
            }
            else
            {
            }
        }
        else
        {
        }
    }
    vec4 res2_0 = hp2_0 * g2Gate_0;
    uvec3 _S13 = uvec3(dstXY_0, 2U);
    if(outResOnly_0)
    {
        g2Gate_0 = res2_0;
    }
    else
    {
        g2Gate_0 = clamp(base2_0 + res2_0, lo_0, hi_0);
    }
    imageStore((dstState_0), (ivec3(_S13)), g2Gate_0);
    uvec3 _S14 = uvec3(dstXY_0, 3U);
    if(outResOnly_0)
    {
        g2Gate_0 = vec4(0.0, 0.0, 0.0, 0.0);
    }
    else
    {
        g2Gate_0 = clamp(base3_0, lo_0, hi_0);
    }
    imageStore((dstState_0), (ivec3(_S14)), g2Gate_0);
    return;
}

