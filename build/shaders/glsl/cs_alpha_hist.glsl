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

layout(binding = 7)
uniform texture2D srcExt_0;


#line 36
layout(std430, binding = 9) buffer StructuredBuffer_t_0 {
    uint _data[];
} alphaHist_0;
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


#line 138
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 140
    uint h_0 = u_bcn_0.dims_0.y;

#line 140
    bool _S1;
    if((gl_GlobalInvocationID.x) >= (u_bcn_0.dims_0.x))
    {

#line 141
        _S1 = true;

#line 141
    }
    else
    {

#line 141
        _S1 = (gl_GlobalInvocationID.y) >= h_0;

#line 141
    }

#line 141
    if(_S1)
    {

#line 141
        return;
    }
    uint alphaSlot_0 = (u_bcn_0.dims_0.z) & 3U;
    bool isRefMip0_0 = ((u_bcn_0.dims_0.w) & 1U) != 0U;

#line 144
    float cutoff_0;
    if((u_bcn_0.meta_0.x) > 0.0)
    {

#line 145
        cutoff_0 = u_bcn_0.meta_0.x;

#line 145
    }
    else
    {

#line 145
        cutoff_0 = 0.5;

#line 145
    }

    ivec3 _S2 = ivec3(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y), 0);
    float a_0 = clamp(pick_ch4_0((texelFetch((srcExt_0), ((_S2)).xy, ((_S2)).z)), alphaSlot_0), 0.0, 1.0);

    if(isRefMip0_0)
    {

#line 151
        uint _S3 = atomicAdd(alphaHist_0._data[uint(257U)], 1U);
        if(a_0 >= cutoff_0)
        {

#line 153
            uint _S4 = atomicAdd(alphaHist_0._data[uint(256U)], 1U);

#line 152
        }

#line 150
    }
    else
    {

#line 157
        uint _S5 = atomicAdd(alphaHist_0._data[uint(min(uint(floor(a_0 * 255.0 + 0.5)), 255U))], 1U);

#line 150
    }

#line 159
    return;
}

