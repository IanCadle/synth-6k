#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;
layout(std430, binding = 9) buffer StructuredBuffer_t_0 {
    uint _data[];
} alphaHist_0;
struct BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
};

layout(binding = 0)
layout(std140) uniform block_BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
}u_bcn_0;
layout(std430, binding = 10) buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} alphaScale_0;
layout(local_size_x = 1, local_size_y = 1, local_size_z = 1) in;
void main()
{
    if((gl_GlobalInvocationID.x) != 0U)
    {
        return;
    }
    uint pass0_0 = alphaHist_0._data[uint(256U)];
    uint tot0_0 = alphaHist_0._data[uint(257U)];
    float c0_0;
    if(tot0_0 > 0U)
    {
        c0_0 = float(pass0_0) / float(tot0_0);
    }
    else
    {
        c0_0 = clamp(u_bcn_0.meta_0.w, 0.0, 1.0);
    }
    float cutoff_0;
    if((u_bcn_0.meta_0.x) > 0.0)
    {
        cutoff_0 = u_bcn_0.meta_0.x;
    }
    else
    {
        cutoff_0 = 0.5;
    }
    float s_m_0;
    if((u_bcn_0.meta_0.y) > 0.0)
    {
        s_m_0 = u_bcn_0.meta_0.y;
    }
    else
    {
        s_m_0 = 0.5;
    }
    float maxSc_0;
    if((u_bcn_0.meta_0.z) > 0.0)
    {
        maxSc_0 = u_bcn_0.meta_0.z;
    }
    else
    {
        maxSc_0 = 4.0;
    }
    uint totalN_0 = u_bcn_0.dims_0.x;
    bool found_0;
    if(totalN_0 >= 16U)
    {
        found_0 = c0_0 > 9.9999997473787516e-05;
    }
    else
    {
        found_0 = false;
    }
    if(found_0)
    {
        found_0 = c0_0 < 0.99989998340606689;
    }
    else
    {
        found_0 = false;
    }
    float a_q_0;
    if(found_0)
    {
        float _S1 = c0_0 * float(totalN_0);
        int b_0 = 255;
        float cum_0 = 0.0;
        for(;;)
        {
            if(b_0 >= 1)
            {
            }
            else
            {
                found_0 = false;
                s_m_0 = 1.0;
                a_q_0 = cutoff_0;
                break;
            }
            uint cnt_0 = alphaHist_0._data[uint(uint(b_0))];
            float _S2 = float(cnt_0);
            float cum_1 = cum_0 + _S2;
            if(cum_1 >= _S1)
            {
                if(cnt_0 > 0U)
                {
                    a_q_0 = clamp((_S1 - cum_0) / _S2, 0.0, 1.0);
                }
                else
                {
                    a_q_0 = 0.5;
                }
                float a_q_1 = clamp((float(b_0) + 0.5 - a_q_0) / 255.0, 0.0039215688593685627, 1.0);
                float _S3 = clamp(cutoff_0 / a_q_1, s_m_0, maxSc_0);
                found_0 = true;
                s_m_0 = _S3;
                a_q_0 = a_q_1;
                break;
            }
            b_0 = b_0 - 1;
            cum_0 = cum_1;
        }
        if(!found_0)
        {
            s_m_0 = maxSc_0;
            a_q_0 = 0.0039215688593685627;
        }
        else
        {
        }
    }
    else
    {
        s_m_0 = 1.0;
        a_q_0 = cutoff_0;
    }
    alphaScale_0._data[uint(0)] = vec4(s_m_0, c0_0, a_q_0, 0.0);
    return;
}

