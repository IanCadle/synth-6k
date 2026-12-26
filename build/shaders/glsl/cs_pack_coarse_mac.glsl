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

#line 15
layout(std430, binding = 2) readonly buffer StructuredBuffer_float_t_0 {
    float _data[];
} srcScalar_0;

#line 16
layout(std430, binding = 3) buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} coarseMac_0;

#line 40
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 41
    uint W_0 = u_mac_0.params_0.y;

#line 41
    bool _S1;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 42
        _S1 = true;

#line 42
    }
    else
    {

#line 42
        _S1 = (gl_GlobalInvocationID.y) >= W_0;

#line 42
    }

#line 42
    if(_S1)
    {

#line 42
        return;
    }

#line 43
    uint _S2 = W_0 - 1U;
    const float  _S3[5] = float[](0.125, 0.25, 0.25, 0.25, 0.125);

#line 44
    uint dy_0 = 0U;

#line 44
    float v_0 = 0.0;

    for(;;)
    {

#line 46
        if(dy_0 < 5U)
        {
        }
        else
        {

#line 46
            break;
        }

#line 47
        uint _S4 = ((gl_GlobalInvocationID.y + W_0 + dy_0 - 2U) & _S2) * W_0;

#line 47
        uint dx_0 = 0U;

#line 47
        float rs_0 = 0.0;

        for(;;)
        {

#line 49
            if(dx_0 < 5U)
            {
            }
            else
            {

#line 49
                break;
            }

#line 50
            float rs_1 = rs_0 + _S3[dx_0] * srcScalar_0._data[uint(_S4 + ((gl_GlobalInvocationID.x + W_0 + dx_0 - 2U) & _S2))];

#line 49
            dx_0 = dx_0 + 1U;

#line 49
            rs_0 = rs_1;

#line 49
        }


        float v_1 = v_0 + _S3[dy_0] * rs_0;

#line 46
        dy_0 = dy_0 + 1U;

#line 46
        v_0 = v_1;

#line 46
    }

#line 54
    uint idx_0 = gl_GlobalInvocationID.y * W_0 + gl_GlobalInvocationID.x;
    uint ch_0 = u_mac_0.params_0.x;
    vec4 cur_0 = coarseMac_0._data[uint(idx_0)];
    if(ch_0 == 0U)
    {

#line 57
        cur_0[0] = v_0;

#line 57
    }
    else
    {

#line 58
        if(ch_0 == 1U)
        {

#line 58
            cur_0[1] = v_0;

#line 58
        }
        else
        {

#line 59
            if(ch_0 == 2U)
            {

#line 59
                cur_0[2] = v_0;

#line 59
            }
            else
            {

#line 60
                cur_0[3] = v_0;

#line 59
            }

#line 58
        }

#line 57
    }



    coarseMac_0._data[uint(idx_0)] = cur_0;
    return;
}

