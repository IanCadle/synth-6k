#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;

#line 10 0
struct DwtCfg_0
{
    uvec4 dims_0;
    uvec4 aux_0;
    vec4 faux_0;
};

layout(binding = 1)
layout(std140) uniform block_DwtCfg_0
{
    uvec4 dims_0;
    uvec4 aux_0;
    vec4 faux_0;
}u_dwt_0;

#line 6
struct FilterBank_0
{
    vec4  taps_0[12];
};


#line 16
layout(binding = 0)
layout(std140) uniform block_FilterBank_0
{
    vec4  taps_0[12];
}u_flt_0;

#line 18
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} srcA_0;

#line 19
layout(std430, binding = 3) readonly buffer StructuredBuffer_float_t_1 {
    float _data[];
} srcB_0;

#line 20
layout(std430, binding = 4) buffer StructuredBuffer_float_t_2 {
    float _data[];
} dstA_0;

#line 37
uint pmod_u32_0(int v_0, uint n_0)
{

#line 38
    int ni_0 = int(n_0);
    int r_0 = v_0 % ni_0;

#line 39
    int _S1;
    if(r_0 < 0)
    {

#line 40
        _S1 = r_0 + ni_0;

#line 40
    }
    else
    {

#line 40
        _S1 = r_0;

#line 40
    }

#line 40
    return uint(_S1);
}


#line 23
float flt_f32_0(uint idx_0)
{

#line 24
    return u_flt_0.taps_0[idx_0 >> 2U][idx_0 & 3U];
}

float tap_h0_0(uint level_0, uint tree_0, uint m_0)
{

#line 27
    uint _S2;
    if(level_0 == 1U)
    {

#line 28
        _S2 = 0U;

#line 28
    }
    else
    {

#line 28
        _S2 = 4U;

#line 28
    }

#line 28
    uint _S3;

#line 28
    if(tree_0 != 0U)
    {

#line 28
        _S3 = 2U;

#line 28
    }
    else
    {

#line 28
        _S3 = 0U;

#line 28
    }
    return flt_f32_0((_S2 + _S3) * 6U + m_0);
}

float tap_h1_0(uint level_1, uint tree_1, uint m_1)
{

#line 32
    uint _S4;
    if(level_1 == 1U)
    {

#line 33
        _S4 = 1U;

#line 33
    }
    else
    {

#line 33
        _S4 = 5U;

#line 33
    }

#line 33
    uint _S5;

#line 33
    if(tree_1 != 0U)
    {

#line 33
        _S5 = 2U;

#line 33
    }
    else
    {

#line 33
        _S5 = 0U;

#line 33
    }
    return flt_f32_0((_S4 + _S5) * 6U + m_1);
}


#line 137
layout(local_size_x = 16, local_size_y = 16, local_size_z = 1) in;
void main()
{

#line 138
    uint W_0 = u_dwt_0.dims_0.x;
    uint H_0 = u_dwt_0.dims_0.y;

#line 139
    bool _S6;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 140
        _S6 = true;

#line 140
    }
    else
    {

#line 140
        _S6 = (gl_GlobalInvocationID.y) >= H_0;

#line 140
    }

#line 140
    if(_S6)
    {

#line 140
        return;
    }

#line 141
    uint _S7 = H_0 >> 1U;
    uint _S8 = u_dwt_0.dims_0.z;
    uint _S9 = u_dwt_0.dims_0.w;
    uint _S10 = u_dwt_0.aux_0.x;
    uint _S11 = u_dwt_0.aux_0.y;

    int y_0 = int(gl_GlobalInvocationID.y);
    uint _S12 = uint(y_0 & 1);

#line 148
    uint t_0 = 0U;

#line 148
    float acc_0 = 0.0;

    for(;;)
    {

#line 150
        if(t_0 < 3U)
        {
        }
        else
        {

#line 150
            break;
        }

#line 151
        uint m_2 = _S12 + t_0 * 2U;

        uint gyW_0 = pmod_u32_0((y_0 + 2 - int(m_2)) >> 1, _S7);
        uint idx_1 = gyW_0 * W_0 + gl_GlobalInvocationID.x;
        float acc_1 = acc_0 + (tap_h0_0(_S8, _S9, m_2) * srcA_0._data[uint(_S10 + idx_1)] + tap_h1_0(_S8, _S9, m_2) * srcB_0._data[uint(_S11 + idx_1)]);

#line 150
        t_0 = t_0 + 1U;

#line 150
        acc_0 = acc_1;

#line 150
    }

#line 158
    dstA_0._data[uint(gl_GlobalInvocationID.y * W_0 + gl_GlobalInvocationID.x)] = acc_0;
    return;
}

