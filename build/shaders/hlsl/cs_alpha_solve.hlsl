#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 35 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_mip_bcn_ext.slang"
RWStructuredBuffer<uint > alphaHist_0 : register(u5);


#line 8
struct BcnExtCfg_0
{
    uint4 dims_0;
    float4 meta_0;
};


#line 26
cbuffer u_bcn_0 : register(b0)
{
    BcnExtCfg_0 u_bcn_0;
}

#line 36
RWStructuredBuffer<float4 > alphaScale_0 : register(u6);


#line 165
[numthreads(1, 1, 1)]
void cs_alpha_solve(uint3 gid_0 : SV_DispatchThreadID)
{

#line 166
    if((gid_0.x) != 0U)
    {

#line 166
        return;
    }
    uint pass0_0 = alphaHist_0[256U];
    uint tot0_0 = alphaHist_0[257U];

#line 169
    float c0_0;

    if(tot0_0 > 0U)
    {

#line 171
        c0_0 = float(pass0_0) / float(tot0_0);

#line 171
    }
    else
    {

#line 171
        c0_0 = clamp(u_bcn_0.meta_0.w, 0.0f, 1.0f);

#line 171
    }

#line 171
    float cutoff_0;
    if((u_bcn_0.meta_0.x) > 0.0f)
    {

#line 172
        cutoff_0 = u_bcn_0.meta_0.x;

#line 172
    }
    else
    {

#line 172
        cutoff_0 = 0.5f;

#line 172
    }

#line 172
    float s_m_0;
    if((u_bcn_0.meta_0.y) > 0.0f)
    {

#line 173
        s_m_0 = u_bcn_0.meta_0.y;

#line 173
    }
    else
    {

#line 173
        s_m_0 = 0.5f;

#line 173
    }

#line 173
    float maxSc_0;
    if((u_bcn_0.meta_0.z) > 0.0f)
    {

#line 174
        maxSc_0 = u_bcn_0.meta_0.z;

#line 174
    }
    else
    {

#line 174
        maxSc_0 = 4.0f;

#line 174
    }
    uint totalN_0 = u_bcn_0.dims_0.x;

#line 175
    bool found_0;



    if(totalN_0 >= 16U)
    {

#line 179
        found_0 = c0_0 > 0.00009999999747379f;

#line 179
    }
    else
    {

#line 179
        found_0 = false;

#line 179
    }

#line 179
    if(found_0)
    {

#line 179
        found_0 = c0_0 < 0.99989998340606689f;

#line 179
    }
    else
    {

#line 179
        found_0 = false;

#line 179
    }

#line 179
    float a_q_0;

#line 179
    if(found_0)
    {

#line 180
        float _S1 = c0_0 * float(totalN_0);

#line 180
        int b_0 = int(255);

#line 180
        float cum_0 = 0.0f;


        for(;;)
        {

#line 183
            if(b_0 >= int(1))
            {
            }
            else
            {

#line 183
                found_0 = false;

#line 183
                s_m_0 = 1.0f;

#line 183
                a_q_0 = cutoff_0;

#line 183
                break;
            }

#line 184
            uint cnt_0 = alphaHist_0[uint(b_0)];

            float _S2 = float(cnt_0);

#line 186
            float cum_1 = cum_0 + _S2;
            if(cum_1 >= _S1)
            {

#line 188
                if(cnt_0 > 0U)
                {

#line 188
                    a_q_0 = clamp((_S1 - cum_0) / _S2, 0.0f, 1.0f);

#line 188
                }
                else
                {

#line 188
                    a_q_0 = 0.5f;

#line 188
                }

                float a_q_1 = clamp((float(b_0) + 0.5f - a_q_0) / 255.0f, 0.00392156885936856f, 1.0f);
                float _S3 = clamp(cutoff_0 / a_q_1, s_m_0, maxSc_0);

#line 191
                found_0 = true;

#line 191
                s_m_0 = _S3;

#line 191
                a_q_0 = a_q_1;

                break;
            }

#line 183
            b_0 = b_0 - int(1);

#line 183
            cum_0 = cum_1;

#line 183
        }

#line 196
        if(!found_0)
        {

#line 196
            s_m_0 = maxSc_0;

#line 196
            a_q_0 = 0.00392156885936856f;

#line 196
        }
        else
        {

#line 196
        }

#line 179
    }
    else
    {

#line 179
        s_m_0 = 1.0f;

#line 179
        a_q_0 = cutoff_0;

#line 179
    }

#line 201
    alphaScale_0[int(0)] = float4(s_m_0, c0_0, a_q_0, 0.0f);
    return;
}

