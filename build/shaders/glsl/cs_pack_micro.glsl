#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;

#line 7 0
struct MacCfg_0
{
    ivec4 origin_0;
    uvec4 params_0;
    vec4 faux_0;
};

layout(binding = 1)
layout(std140) uniform block_MacCfg_0
{
    ivec4 origin_0;
    uvec4 params_0;
    vec4 faux_0;
}u_mac_0;

#line 16
layout(std430, binding = 3) buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} coarseMac_0;

#line 15
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} srcScalar_0;

#line 130
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 131
    uint W_0 = uint(u_mac_0.origin_0.z);

#line 131
    bool _S1;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 132
        _S1 = true;

#line 132
    }
    else
    {

#line 132
        _S1 = (gl_GlobalInvocationID.y) >= W_0;

#line 132
    }

#line 132
    if(_S1)
    {

#line 132
        return;
    }

#line 133
    uint idx_0 = gl_GlobalInvocationID.y * W_0 + gl_GlobalInvocationID.x;
    uint ch_0 = u_mac_0.params_0.x;
    if(ch_0 == 3U)
    {

#line 136
        coarseMac_0._data[uint(idx_0)] = vec4(0.0, 0.0, 0.0, 0.0);
        return;
    }
    vec4 cur_0;

#line 139
    bool _S2 = ch_0 == 0U;

#line 139
    vec4 _S3;

#line 139
    if(_S2)
    {

#line 139
        _S3 = vec4(0.0, 0.0, 0.0, 0.0);

#line 139
    }
    else
    {

#line 139
        _S3 = coarseMac_0._data[uint(idx_0)];

#line 139
    }

#line 139
    cur_0 = _S3;
    float v_0 = srcScalar_0._data[uint(idx_0)];
    if(_S2)
    {

#line 141
        cur_0[0] = v_0;

#line 141
    }
    else
    {

#line 142
        if(ch_0 == 1U)
        {

#line 142
            cur_0[1] = v_0;

#line 142
        }
        else
        {

#line 143
            cur_0[2] = v_0;

#line 142
        }

#line 141
    }


    coarseMac_0._data[uint(idx_0)] = cur_0;
    return;
}

