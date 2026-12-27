#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 36 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn_ext.slang"
RWStructuredBuffer<uint > alphaHist_0 : register(u5);


#line 8
struct BcnExtCfg_0
{
    uint4 dims_0;
    float4 meta_0;
};


#line 27
cbuffer u_bcn_0 : register(b0)
{
    BcnExtCfg_0 u_bcn_0;
}

#line 37
RWStructuredBuffer<float4 > alphaScale_0 : register(u6);


#line 166
[numthreads(1, 1, 1)]
void cs_alpha_solve(uint3 gid_0 : SV_DispatchThreadID)
{

#line 167
    if((gid_0.x) != 0U)
    {

#line 167
        return;
    }
    uint pass0_0 = alphaHist_0[256U];
    uint tot0_0 = alphaHist_0[257U];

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
        c0_0 = clamp(u_bcn_0.meta_0.w, 0.0f, 1.0f);

#line 172
    }

#line 172
    float cutoff_0;
    if((u_bcn_0.meta_0.x) > 0.0f)
    {

#line 173
        cutoff_0 = u_bcn_0.meta_0.x;

#line 173
    }
    else
    {

#line 173
        cutoff_0 = 0.5f;

#line 173
    }

#line 173
    float s_m_0;
    if((u_bcn_0.meta_0.y) > 0.0f)
    {

#line 174
        s_m_0 = u_bcn_0.meta_0.y;

#line 174
    }
    else
    {

#line 174
        s_m_0 = 0.5f;

#line 174
    }

#line 174
    float maxSc_0;
    if((u_bcn_0.meta_0.z) > 0.0f)
    {

#line 175
        maxSc_0 = u_bcn_0.meta_0.z;

#line 175
    }
    else
    {

#line 175
        maxSc_0 = 4.0f;

#line 175
    }
    uint totalN_0 = u_bcn_0.dims_0.x;

#line 176
    bool found_0;



    if(totalN_0 >= 16U)
    {

#line 180
        found_0 = c0_0 > 0.00009999999747379f;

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
        found_0 = c0_0 < 0.99989998340606689f;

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
        int b_0 = int(255);

#line 181
        float cum_0 = 0.0f;


        for(;;)
        {

#line 184
            if(b_0 >= int(1))
            {
            }
            else
            {

#line 184
                found_0 = false;

#line 184
                s_m_0 = 1.0f;

#line 184
                a_q_0 = cutoff_0;

#line 184
                break;
            }

#line 185
            uint cnt_0 = alphaHist_0[uint(b_0)];

            float _S2 = float(cnt_0);

#line 187
            float cum_1 = cum_0 + _S2;
            if(cum_1 >= _S1)
            {

#line 189
                if(cnt_0 > 0U)
                {

#line 189
                    a_q_0 = clamp((_S1 - cum_0) / _S2, 0.0f, 1.0f);

#line 189
                }
                else
                {

#line 189
                    a_q_0 = 0.5f;

#line 189
                }

                float a_q_1 = clamp((float(b_0) + 0.5f - a_q_0) / 255.0f, 0.00392156885936856f, 1.0f);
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
            b_0 = b_0 - int(1);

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
            a_q_0 = 0.00392156885936856f;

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
        s_m_0 = 1.0f;

#line 180
        a_q_0 = cutoff_0;

#line 180
    }

#line 202
    alphaScale_0[int(0)] = float4(s_m_0, c0_0, a_q_0, 0.0f);
    return;
}

