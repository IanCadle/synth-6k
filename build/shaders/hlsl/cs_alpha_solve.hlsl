#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

RWStructuredBuffer<uint > alphaHist_0 : register(u5);

struct BcnExtCfg_0
{
    uint4 dims_0;
    float4 meta_0;
};

cbuffer u_bcn_0 : register(b0)
{
    BcnExtCfg_0 u_bcn_0;
}
RWStructuredBuffer<float4 > alphaScale_0 : register(u6);

[numthreads(1, 1, 1)]
void cs_alpha_solve(uint3 gid_0 : SV_DispatchThreadID)
{
    if((gid_0.x) != 0U)
    {
        return;
    }
    uint pass0_0 = alphaHist_0[256U];
    uint tot0_0 = alphaHist_0[257U];
    float c0_0;
    if(tot0_0 > 0U)
    {
        c0_0 = float(pass0_0) / float(tot0_0);
    }
    else
    {
        c0_0 = clamp(u_bcn_0.meta_0.w, 0.0f, 1.0f);
    }
    float cutoff_0;
    if((u_bcn_0.meta_0.x) > 0.0f)
    {
        cutoff_0 = u_bcn_0.meta_0.x;
    }
    else
    {
        cutoff_0 = 0.5f;
    }
    float s_m_0;
    if((u_bcn_0.meta_0.y) > 0.0f)
    {
        s_m_0 = u_bcn_0.meta_0.y;
    }
    else
    {
        s_m_0 = 0.5f;
    }
    float maxSc_0;
    if((u_bcn_0.meta_0.z) > 0.0f)
    {
        maxSc_0 = u_bcn_0.meta_0.z;
    }
    else
    {
        maxSc_0 = 4.0f;
    }
    uint totalN_0 = u_bcn_0.dims_0.x;
    bool found_0;
    if(totalN_0 >= 16U)
    {
        found_0 = c0_0 > 9.9999997473787516e-05f;
    }
    else
    {
        found_0 = false;
    }
    if(found_0)
    {
        found_0 = c0_0 < 0.99989998340606689f;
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
        int b_0 = 255L;
        float cum_0 = 0.0f;
        for(;;)
        {
            if(b_0 >= 1L)
            {
            }
            else
            {
                found_0 = false;
                s_m_0 = 1.0f;
                a_q_0 = cutoff_0;
                packedTie_0 = 0.0f;
                break;
            }
            uint _S3 = uint(b_0);
            uint cnt_0 = alphaHist_0[_S3];
            float _S4 = float(cnt_0);
            float cum_1 = cum_0 + _S4;
            if(cum_1 >= _S2)
            {
                if(cnt_0 > 0U)
                {
                    a_q_0 = clamp((_S2 - cum_0) / _S4, 0.0f, 1.0f);
                }
                else
                {
                    a_q_0 = 0.5f;
                }
                float a_q_1 = clamp((float(b_0) + 0.5f - a_q_0) / 255.0f, 0.0039215688593685627f, 1.0f);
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
                    if((abs(clamp(float(k_0) * 0.0039215688593685627f * _S5, 0.0f, 1.0f) - cutoff_0)) < 0.025490196421742439f)
                    {
                        uint _S7 = alphaHist_0[k_0];
                        dangerCnt_0 = dangerCnt_0 + _S7;
                    }
                    k_0 = k_0 + 1U;
                }
                if(cnt_0 > 1U)
                {
                    found_0 = _S6 > (0.014999999664723873f * _S1);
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
                    found_0 = float(dangerCnt_0) > (0.039999999105930328f * _S1);
                }
                if(found_0)
                {
                    s_m_0 = float(_S3 + 1U) + min(floor(clamp(a_q_0, 0.0f, 0.9990234375f) * 1024.0f + 0.5f) * 0.0009765625f, 0.9990234375f);
                }
                else
                {
                    s_m_0 = 0.0f;
                }
                float _S8 = s_m_0;
                found_0 = true;
                s_m_0 = _S5;
                a_q_0 = a_q_1;
                packedTie_0 = _S8;
                break;
            }
            b_0 = b_0 - 1L;
            cum_0 = cum_1;
        }
        if(!found_0)
        {
            s_m_0 = maxSc_0;
            a_q_0 = 0.0039215688593685627f;
        }
    }
    else
    {
        s_m_0 = 1.0f;
        a_q_0 = cutoff_0;
        packedTie_0 = 0.0f;
    }
    alphaScale_0[int(0)] = float4(s_m_0, c0_0, a_q_0, packedTie_0);
    return;
}

