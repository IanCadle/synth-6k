#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct PyrCfg_0
{
    uint4 dims_0;
};

cbuffer u_pyr_0 : register(b1)
{
    PyrCfg_0 u_pyr_0;
}
RWStructuredBuffer<float > bufOut_0 : register(u0);

[numthreads(8, 8, 1)]
void cs_max_mip_down(uint3 gid_0 : SV_DispatchThreadID)
{
    uint dstW_0 = u_pyr_0.dims_0.y;
    bool _S1;
    if((gid_0.x) >= dstW_0)
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gid_0.y) >= dstW_0;
    }
    if(_S1)
    {
        return;
    }
    uint srcW_0 = u_pyr_0.dims_0.x;
    uint sx_0 = (gid_0.x) << 1U;
    uint sy_0 = (gid_0.y) << 1U;
    uint sOff_0 = u_pyr_0.dims_0.z;
    uint _S2 = sOff_0 + sy_0 * srcW_0;
    uint _S3 = srcW_0 - 1U;
    uint _S4 = min(sx_0 + 1U, _S3);
    uint _S5 = sOff_0 + min(sy_0 + 1U, _S3) * srcW_0;
    bufOut_0[u_pyr_0.dims_0.w + gid_0.y * dstW_0 + gid_0.x] = max(max(bufOut_0[_S2 + sx_0], bufOut_0[_S2 + _S4]), max(bufOut_0[_S5 + sx_0], bufOut_0[_S5 + _S4]));
    return;
}

