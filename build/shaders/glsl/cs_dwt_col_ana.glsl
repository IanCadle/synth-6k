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

#line 18
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} srcA_0;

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

#line 20
layout(std430, binding = 4) buffer StructuredBuffer_float_t_1 {
    float _data[];
} dstA_0;

#line 21
layout(std430, binding = 5) buffer StructuredBuffer_float_t_2 {
    float _data[];
} dstB_0;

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


#line 71
layout(local_size_x = 16, local_size_y = 16, local_size_z = 1) in;
void main()
{

#line 72
    uint W_0 = u_dwt_0.dims_0.x;
    uint H_0 = u_dwt_0.dims_0.y;
    uint halfH_0 = H_0 >> 1U;

#line 74
    bool _S6;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 75
        _S6 = true;

#line 75
    }
    else
    {

#line 75
        _S6 = (gl_GlobalInvocationID.y) >= halfH_0;

#line 75
    }

#line 75
    if(_S6)
    {

#line 75
        return;
    }

#line 76
    uint _S7 = u_dwt_0.dims_0.z;
    uint _S8 = u_dwt_0.dims_0.w;
    uint dst0Off_0 = u_dwt_0.aux_0.y;
    uint dst1Off_0 = u_dwt_0.aux_0.z;
    uint sameDst_0 = u_dwt_0.aux_0.w;

    int _S9 = int((gl_GlobalInvocationID.y) << 1U) - 2;

#line 82
    uint m_2 = 0U;

#line 82
    float s0_0 = 0.0;

#line 82
    float s1_0 = 0.0;


    for(;;)
    {

#line 85
        if(m_2 < 6U)
        {
        }
        else
        {

#line 85
            break;
        }

#line 86
        uint y_0 = pmod_u32_0(_S9 + int(m_2), H_0);
        float v_1 = srcA_0._data[uint(y_0 * W_0 + gl_GlobalInvocationID.x)];
        float s0_1 = s0_0 + tap_h0_0(_S7, _S8, m_2) * v_1;
        float s1_1 = s1_0 + tap_h1_0(_S7, _S8, m_2) * v_1;

#line 85
        m_2 = m_2 + 1U;

#line 85
        s0_0 = s0_1;

#line 85
        s1_0 = s1_1;

#line 85
    }

#line 91
    uint localIdx_0 = gl_GlobalInvocationID.y * W_0 + gl_GlobalInvocationID.x;
    if(sameDst_0 != 0U)
    {

#line 93
        dstA_0._data[uint(dst0Off_0 + localIdx_0)] = s0_0;
        dstA_0._data[uint(dst1Off_0 + localIdx_0)] = s1_0;

#line 92
    }
    else
    {

        dstA_0._data[uint(dst0Off_0 + localIdx_0)] = s0_0;
        dstB_0._data[uint(dst1Off_0 + localIdx_0)] = s1_0;

#line 92
    }

#line 99
    return;
}

