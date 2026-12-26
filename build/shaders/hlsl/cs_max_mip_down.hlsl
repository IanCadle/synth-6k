#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 8 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage3_pde.slang"
struct PyrCfg_0
{
    uint4 dims_0;
};

cbuffer u_pyr_0 : register(b1)
{
    PyrCfg_0 u_pyr_0;
}

#line 15
RWStructuredBuffer<float > bufOut_0 : register(u0);


#line 25
[numthreads(8, 8, 1)]
void cs_max_mip_down(uint3 gid_0 : SV_DispatchThreadID)
{

#line 26
    uint dstW_0 = u_pyr_0.dims_0.y;

#line 26
    bool _S1;
    if((gid_0.x) >= dstW_0)
    {

#line 27
        _S1 = true;

#line 27
    }
    else
    {

#line 27
        _S1 = (gid_0.y) >= dstW_0;

#line 27
    }

#line 27
    if(_S1)
    {

#line 27
        return;
    }

#line 28
    uint srcW_0 = u_pyr_0.dims_0.x;
    uint sx_0 = (gid_0.x) << 1U;
    uint sy_0 = (gid_0.y) << 1U;
    uint sOff_0 = u_pyr_0.dims_0.z;
    uint _S2 = sOff_0 + sy_0 * srcW_0;
    uint _S3 = srcW_0 - 1U;

#line 33
    uint _S4 = min(sx_0 + 1U, _S3);
    uint _S5 = sOff_0 + min(sy_0 + 1U, _S3) * srcW_0;

    bufOut_0[u_pyr_0.dims_0.w + gid_0.y * dstW_0 + gid_0.x] = max(max(bufOut_0[_S2 + sx_0], bufOut_0[_S2 + _S4]), max(bufOut_0[_S5 + sx_0], bufOut_0[_S5 + _S4]));
    return;
}

