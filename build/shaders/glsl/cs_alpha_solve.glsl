#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;

#line 36 0
layout(std430, binding = 9) buffer StructuredBuffer_t_0 {
    uint _data[];
} alphaHist_0;

#line 8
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

#line 166
layout(local_size_x = 1, local_size_y = 1, local_size_z = 1) in;
void main()
{

#line 167
    if((gl_GlobalInvocationID.x) != 0U)
    {

#line 167
        return;
    }
    uint pass0_0 = alphaHist_0._data[uint(256U)];
    uint tot0_0 = alphaHist_0._data[uint(257U)];

#line 170
    float c0_0;

    if(tot0_0 > 0U)
    {

#line 172
        c0_0 = float(pass0_0) / float(tot0_0);

#line 172
    }
    else
    {

#line 172
        c0_0 = clamp(u_bcn_0.meta_0.w, 0.0, 1.0);

#line 172
    }

#line 172
    float cutoff_0;
    if((u_bcn_0.meta_0.x) > 0.0)
    {

#line 173
        cutoff_0 = u_bcn_0.meta_0.x;

#line 173
    }
    else
    {

#line 173
        cutoff_0 = 0.5;

#line 173
    }

#line 173
    float s_m_0;
    if((u_bcn_0.meta_0.y) > 0.0)
    {

#line 174
        s_m_0 = u_bcn_0.meta_0.y;

#line 174
    }
    else
    {

#line 174
        s_m_0 = 0.5;

#line 174
    }

#line 174
    float maxSc_0;
    if((u_bcn_0.meta_0.z) > 0.0)
    {

#line 175
        maxSc_0 = u_bcn_0.meta_0.z;

#line 175
    }
    else
    {

#line 175
        maxSc_0 = 4.0;

#line 175
    }
    uint totalN_0 = u_bcn_0.dims_0.x;

#line 176
    bool found_0;



    if(totalN_0 >= 16U)
    {

#line 180
        found_0 = c0_0 > 9.9999997473787516e-05;

#line 180
    }
    else
    {

#line 180
        found_0 = false;

#line 180
    }

#line 180
    if(found_0)
    {

#line 180
        found_0 = c0_0 < 0.99989998340606689;

#line 180
    }
    else
    {

#line 180
        found_0 = false;

#line 180
    }

#line 180
    float a_q_0;

#line 180
    if(found_0)
    {

#line 181
        float _S1 = c0_0 * float(totalN_0);

#line 181
        int b_0 = 255;

#line 181
        float cum_0 = 0.0;


        for(;;)
        {

#line 184
            if(b_0 >= 1)
            {
            }
            else
            {

#line 184
                found_0 = false;

#line 184
                s_m_0 = 1.0;

#line 184
                a_q_0 = cutoff_0;

#line 184
                break;
            }

#line 185
            uint cnt_0 = alphaHist_0._data[uint(uint(b_0))];

            float _S2 = float(cnt_0);

#line 187
            float cum_1 = cum_0 + _S2;
            if(cum_1 >= _S1)
            {

#line 189
                if(cnt_0 > 0U)
                {

#line 189
                    a_q_0 = clamp((_S1 - cum_0) / _S2, 0.0, 1.0);

#line 189
                }
                else
                {

#line 189
                    a_q_0 = 0.5;

#line 189
                }

                float a_q_1 = clamp((float(b_0) + 0.5 - a_q_0) / 255.0, 0.0039215688593685627, 1.0);
                float _S3 = clamp(cutoff_0 / a_q_1, s_m_0, maxSc_0);

#line 192
                found_0 = true;

#line 192
                s_m_0 = _S3;

#line 192
                a_q_0 = a_q_1;

                break;
            }

#line 184
            b_0 = b_0 - 1;

#line 184
            cum_0 = cum_1;

#line 184
        }

#line 197
        if(!found_0)
        {

#line 197
            s_m_0 = maxSc_0;

#line 197
            a_q_0 = 0.0039215688593685627;

#line 197
        }
        else
        {

#line 197
        }

#line 180
    }
    else
    {

#line 180
        s_m_0 = 1.0;

#line 180
        a_q_0 = cutoff_0;

#line 180
    }

#line 202
    alphaScale_0._data[uint(0)] = vec4(s_m_0, c0_0, a_q_0, 0.0);
    return;
}

