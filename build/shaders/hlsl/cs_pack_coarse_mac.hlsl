#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 7 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage2_macro.slang"
struct MacCfg_0
{
    int4 origin_0;
    uint4 params_0;
    float4 faux_0;
};

cbuffer u_mac_0 : register(b1)
{
    MacCfg_0 u_mac_0;
}

#line 15
StructuredBuffer<float > srcScalar_0 : register(t0);


#line 16
RWStructuredBuffer<float4 > coarseMac_0 : register(u0);


#line 40
[numthreads(8, 8, 1)]
void cs_pack_coarse_mac(uint3 gid_0 : SV_DispatchThreadID)
{

#line 41
    uint W_0 = u_mac_0.params_0.y;

#line 41
    bool _S1;
    if((gid_0.x) >= W_0)
    {

#line 42
        _S1 = true;

#line 42
    }
    else
    {

#line 42
        _S1 = (gid_0.y) >= W_0;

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
    float  _S3[int(5)] = { 0.125f, 0.25f, 0.25f, 0.25f, 0.125f };

#line 44
    uint dy_0 = 0U;

#line 44
    float v_0 = 0.0f;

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
        uint _S4 = ((gid_0.y + W_0 + dy_0 - 2U) & _S2) * W_0;

#line 47
        uint dx_0 = 0U;

#line 47
        float rs_0 = 0.0f;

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
            float rs_1 = rs_0 + _S3[dx_0] * srcScalar_0.Load(_S4 + ((gid_0.x + W_0 + dx_0 - 2U) & _S2));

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
    uint idx_0 = gid_0.y * W_0 + gid_0.x;
    uint ch_0 = u_mac_0.params_0.x;
    float4 cur_0 = coarseMac_0[idx_0];
    if(ch_0 == 0U)
    {

#line 57
        cur_0[int(0)] = v_0;

#line 57
    }
    else
    {

#line 58
        if(ch_0 == 1U)
        {

#line 58
            cur_0[int(1)] = v_0;

#line 58
        }
        else
        {

#line 59
            if(ch_0 == 2U)
            {

#line 59
                cur_0[int(2)] = v_0;

#line 59
            }
            else
            {

#line 60
                cur_0[int(3)] = v_0;

#line 59
            }

#line 58
        }

#line 57
    }



    coarseMac_0[idx_0] = cur_0;
    return;
}

