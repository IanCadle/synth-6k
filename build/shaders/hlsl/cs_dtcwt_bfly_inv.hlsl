#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 10 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_dtcwt.slang"
struct DwtCfg_0
{
    uint4 dims_0;
    uint4 aux_0;
    float4 faux_0;
};

cbuffer u_dwt_0 : register(b1)
{
    DwtCfg_0 u_dwt_0;
}

#line 20
RWStructuredBuffer<float > dstA_0 : register(u0);


#line 120
[numthreads(256, 1, 1)]
void cs_dtcwt_bfly_inv(uint3 gid_0 : SV_DispatchThreadID)
{

#line 121
    uint n_0 = u_dwt_0.dims_0.x;
    if((gid_0.x) >= n_0)
    {

#line 122
        return;
    }

#line 123
    uint off_0 = u_dwt_0.aux_0.x;
    uint i_0 = gid_0.x;
    uint _S1 = off_0 + i_0;

#line 125
    float r0_0 = dstA_0[_S1];
    uint _S2 = off_0 + n_0 + i_0;

#line 126
    float i0_0 = dstA_0[_S2];
    uint _S3 = off_0 + 2U * n_0 + i_0;

#line 127
    float r1_0 = dstA_0[_S3];
    uint _S4 = off_0 + 3U * n_0 + i_0;

#line 128
    float i1_0 = dstA_0[_S4];
    dstA_0[_S1] = (dstA_0[_S1] + dstA_0[_S3]) * 0.70710676908493042f;
    dstA_0[_S2] = (r1_0 - r0_0) * 0.70710676908493042f;
    dstA_0[_S3] = (i0_0 + i1_0) * 0.70710676908493042f;
    dstA_0[_S4] = (i0_0 - i1_0) * 0.70710676908493042f;
    return;
}

