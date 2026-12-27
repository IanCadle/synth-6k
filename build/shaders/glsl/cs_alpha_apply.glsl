#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;

#line 8 0
struct BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
};


#line 27
layout(binding = 0)
layout(std140) uniform block_BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
}u_bcn_0;

#line 37
layout(std430, binding = 10) buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} alphaScale_0;

#line 34
layout(binding = 7)
uniform texture2D srcExt_0;


#line 35
layout(rgba8)
writeonly
layout(binding = 8)
uniform image2D dstExt_0;


#line 39
float pick_ch4_0(vec4 v_0, uint ch_0)
{

#line 40
    if(ch_0 == 1U)
    {

#line 40
        return v_0.y;
    }

#line 41
    if(ch_0 == 2U)
    {

#line 41
        return v_0.z;
    }

#line 42
    if(ch_0 == 3U)
    {

#line 42
        return v_0.w;
    }

#line 43
    return v_0.x;
}

vec4 set_ch4_0(vec4 v_1, uint ch_1, float val_0)
{

#line 47
    if(ch_1 == 0U)
    {

#line 47
        return vec4(val_0, v_1.y, v_1.z, v_1.w);
    }

#line 48
    if(ch_1 == 1U)
    {

#line 48
        return vec4(v_1.x, val_0, v_1.z, v_1.w);
    }

#line 49
    if(ch_1 == 2U)
    {

#line 49
        return vec4(v_1.x, v_1.y, val_0, v_1.w);
    }

#line 50
    return vec4(v_1.x, v_1.y, v_1.z, val_0);
}


#line 210
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 212
    uint h_0 = u_bcn_0.dims_0.y;

#line 212
    bool _S1;
    if((gl_GlobalInvocationID.x) >= (u_bcn_0.dims_0.x))
    {

#line 213
        _S1 = true;

#line 213
    }
    else
    {

#line 213
        _S1 = (gl_GlobalInvocationID.y) >= h_0;

#line 213
    }

#line 213
    if(_S1)
    {

#line 213
        return;
    }
    uint alphaSlot_0 = (u_bcn_0.dims_0.z) & 3U;

    ivec3 _S2 = ivec3(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y), 0);

#line 217
    vec4 v_2 = (texelFetch((srcExt_0), ((_S2)).xy, ((_S2)).z));

    imageStore((dstExt_0), (ivec2(gl_GlobalInvocationID.xy)), set_ch4_0(v_2, alphaSlot_0, clamp(pick_ch4_0(v_2, alphaSlot_0) * alphaScale_0._data[uint(0)].x, 0.0, 1.0)));
    return;
}

