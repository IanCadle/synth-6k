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
    float tieActive_0;
    uint bCutOut_0;
    uint sCutOut_0;
    uint remOut_0;
    if(found_0)
    {
        float _S1 = float(totalN_0);
        float target_0 = c0_0 * _S1;
        uint _S2 = uint(clamp(floor(target_0 + 0.5), 0.0, _S1));
        uint countAbove_0 = 0U;
        int b_0 = 255;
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
                tieActive_0 = 0.0;
                bCutOut_0 = 0U;
                sCutOut_0 = 0U;
                remOut_0 = 0U;
                break;
            }
            uint _S3 = uint(b_0);
            uint cnt_0 = alphaHist_0._data[uint(_S3)];
            uint cumU_0 = countAbove_0 + cnt_0;
            float _S4 = float(cumU_0);
            if(_S4 >= target_0)
            {
                float prevCum_0 = float(countAbove_0);
                if(cnt_0 > 0U)
                {
                    a_q_0 = clamp((target_0 - prevCum_0) / float(cnt_0), 0.0, 1.0);
                }
                else
                {
                    a_q_0 = 0.5;
                }
                float _S5 = float(b_0);
                float _S6 = _S5 + 0.5;
                float a_q_1 = clamp((_S6 - a_q_0) / 255.0, 0.0039215688593685627, 1.0);
                float _S7 = clamp(cutoff_0 / a_q_1, s_m_0, maxSc_0);
                float _S8 = min(abs(prevCum_0 - target_0), abs(_S4 - target_0));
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
                    if((abs(clamp(float(k_0) * 0.0039215688593685627 * _S7, 0.0, 1.0) - cutoff_0)) < 0.025490196421742439)
                    {
                        uint _S9 = alphaHist_0._data[uint(k_0)];
                        dangerCnt_0 = dangerCnt_0 + _S9;
                    }
                    k_0 = k_0 + 1U;
                }
                if((_S6 * 0.0039215688593685627 * maxSc_0) >= cutoff_0)
                {
                    found_0 = ((_S5 - 0.5) * 0.0039215688593685627 * s_m_0) <= cutoff_0;
                }
                else
                {
                    found_0 = false;
                }
                if(found_0)
                {
                    if(cnt_0 > 1U)
                    {
                        found_0 = _S8 > (0.014999999664723873 * _S1);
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
                }
                else
                {
                    found_0 = false;
                }
                if(found_0)
                {
                    if(_S2 > countAbove_0)
                    {
                        bCutOut_0 = min(_S2 - countAbove_0, cnt_0);
                    }
                    else
                    {
                        bCutOut_0 = 0U;
                    }
                    if(bCutOut_0 == 0U)
                    {
                        sCutOut_0 = 0U;
                        remOut_0 = 0U;
                    }
                    else
                    {
                        if(bCutOut_0 >= cnt_0)
                        {
                            sCutOut_0 = 256U;
                            remOut_0 = 0U;
                        }
                        else
                        {
                            uint _S10 = 264U + _S3 * 256U;
                            uint s_0 = 0U;
                            uint subAcc_0 = 0U;
                            for(;;)
                            {
                                if(s_0 < 256U)
                                {
                                }
                                else
                                {
                                    sCutOut_0 = 256U;
                                    remOut_0 = 0U;
                                    break;
                                }
                                uint sc_0 = alphaHist_0._data[uint(_S10 + s_0)];
                                uint _S11 = subAcc_0 + sc_0;
                                if(_S11 >= bCutOut_0)
                                {
                                    if(_S11 == bCutOut_0)
                                    {
                                        sCutOut_0 = s_0 + 1U;
                                        remOut_0 = 0U;
                                    }
                                    else
                                    {
                                        uint _S12 = bCutOut_0 - subAcc_0;
                                        sCutOut_0 = s_0;
                                        remOut_0 = _S12;
                                    }
                                    break;
                                }
                                s_0 = s_0 + 1U;
                                subAcc_0 = _S11;
                            }
                        }
                    }
                    s_m_0 = 1.0;
                    bCutOut_0 = _S3;
                }
                else
                {
                    s_m_0 = 0.0;
                    bCutOut_0 = 0U;
                    sCutOut_0 = 0U;
                    remOut_0 = 0U;
                }
                float _S13 = s_m_0;
                found_0 = true;
                s_m_0 = _S7;
                a_q_0 = a_q_1;
                tieActive_0 = _S13;
                break;
            }
            int _S14 = b_0 - 1;
            countAbove_0 = cumU_0;
            b_0 = _S14;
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
        tieActive_0 = 0.0;
        bCutOut_0 = 0U;
        sCutOut_0 = 0U;
        remOut_0 = 0U;
    }
    alphaScale_0._data[uint(0)] = vec4(s_m_0, c0_0, a_q_0, tieActive_0);
    alphaScale_0._data[uint(1)] = vec4(float(bCutOut_0), float(sCutOut_0), float(remOut_0), 0.0);
    return;
}

