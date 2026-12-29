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
    float packedTie_0;
    if(found_0)
    {
        float _S1 = float(totalN_0);
        float _S2 = c0_0 * _S1;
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
                packedTie_0 = 0.0;
                break;
            }
            uint _S3 = uint(b_0);
            uint cnt_0 = alphaHist_0._data[uint(_S3)];
            float _S4 = float(cnt_0);
            float cum_1 = cum_0 + _S4;
            if(cum_1 >= _S2)
            {
                if(cnt_0 > 0U)
                {
                    a_q_0 = clamp((_S2 - cum_0) / _S4, 0.0, 1.0);
                }
                else
                {
                    a_q_0 = 0.5;
                }
                float a_q_1 = clamp((float(b_0) + 0.5 - a_q_0) / 255.0, 0.0039215688593685627, 1.0);
                float _S5 = clamp(cutoff_0 / a_q_1, s_m_0, maxSc_0);
                float _S6 = min(abs(cum_0 - _S2), abs(cum_1 - _S2));
                uint k_0 = 1U;
                uint dangerCnt_0 = 0U;
                for(;;)
                {
                    if(k_0 <= 255U)
                    {
                    }
                    else
                    {
                        break;
                    }
                    if((abs(clamp(float(k_0) * 0.0039215688593685627 * _S5, 0.0, 1.0) - cutoff_0)) < 0.025490196421742439)
                    {
                        uint _S7 = alphaHist_0._data[uint(k_0)];
                        dangerCnt_0 = dangerCnt_0 + _S7;
                    }
                    k_0 = k_0 + 1U;
                }
                if(cnt_0 > 1U)
                {
                    found_0 = _S6 > (0.014999999664723873 * _S1);
                }
                else
                {
                    found_0 = false;
                }
                if(found_0)
                {
                    found_0 = true;
                }
                else
                {
                    found_0 = float(dangerCnt_0) > (0.039999999105930328 * _S1);
                }
                if(found_0)
                {
                    s_m_0 = float(_S3 + 1U) + min(floor(clamp(a_q_0, 0.0, 0.9990234375) * 1024.0 + 0.5) * 0.0009765625, 0.9990234375);
                }
                else
                {
                    s_m_0 = 0.0;
                }
                float _S8 = s_m_0;
                found_0 = true;
                s_m_0 = _S5;
                a_q_0 = a_q_1;
                packedTie_0 = _S8;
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
    }
    else
    {
        s_m_0 = 1.0;
        a_q_0 = cutoff_0;
        packedTie_0 = 0.0;
    }
    alphaScale_0._data[uint(0)] = vec4(s_m_0, c0_0, a_q_0, packedTie_0);
    return;
}

