#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 18 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage1_universal.slang"
StructuredBuffer<float > u_ultra_0 : register(t0);


#line 19
RWStructuredBuffer<float > outH_0 : register(u0);


#line 207 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float4 pack_multibounce_cavity_0(float3 rho_in_0, float v_in_0, float beta_in_0)
{

#line 208
    float3 _S1 = float3(0.0f, 0.0f, 0.0f);

#line 208
    float3 _S2 = float3(1.0f, 1.0f, 1.0f);

#line 208
    float3 rho_0 = clamp(rho_in_0, _S1, _S2);
    float V_0 = clamp(v_in_0, 0.0f, 1.0f);
    float beta_0 = clamp(beta_in_0, 0.0f, 0.98000001907348633f);
    if(V_0 == 0.0f)
    {

#line 211
        return float4(rho_0, 0.0f);
    }
    float occ_0 = (1.0f - V_0) * beta_0;
    float _S3 = max(1.0f - max(rho_0.x, max(rho_0.y, rho_0.z)) * occ_0, V_0);



    return float4(clamp(rho_0 * (_S3 / max(_S2 - rho_0 * occ_0, float3(V_0, V_0, V_0))), _S1, rho_0), clamp(V_0 / _S3, V_0, 1.0f));
}


#line 595 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage1_universal.slang"
[numthreads(64, 1, 1)]
void cs_diag_cavity(uint3 gid_0 : SV_DispatchThreadID)
{

#line 596
    uint i_0 = gid_0.x;
    if(i_0 >= 128U)
    {

#line 597
        return;
    }

#line 598
    uint _S4 = i_0 * 8U;


    float4 res_0 = pack_multibounce_cavity_0(float3(u_ultra_0.Load(_S4), u_ultra_0.Load(_S4 + 1U), u_ultra_0.Load(_S4 + 2U)), u_ultra_0.Load(_S4 + 3U), u_ultra_0.Load(_S4 + 4U));
    uint _S5 = i_0 * 4U;

#line 602
    outH_0[_S5] = res_0.x;
    outH_0[_S5 + 1U] = res_0.y;
    outH_0[_S5 + 2U] = res_0.z;
    outH_0[_S5 + 3U] = res_0.w;
    return;
}

