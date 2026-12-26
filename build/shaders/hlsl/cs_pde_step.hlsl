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

#line 16
StructuredBuffer<uint2 > weathIn_0 : register(t1);


#line 14
StructuredBuffer<float > bufIn_0 : register(t0);


#line 9 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
struct PresetCore_0
{
    float4  data_0[int(544)];
};


#line 12 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage3_pde.slang"
cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}

RWStructuredBuffer<uint2 > weathOut_0 : register(u1);


#line 17 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float2 unpack2f16_0(uint p_0)
{

#line 18
    return float2((f16tof32((p_0 & 65535U))), (f16tof32(((p_0 >> 16U) & 65535U))));
}


#line 19 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage3_pde.slang"
float p_f32_0(uint idx_0)
{

#line 20
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}


#line 13 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
uint pack2f16_0(float2 v_0)
{

#line 14
    return ((f32tof16((v_0.x))) & 65535U) | (((f32tof16((v_0.y))) & 65535U) << 16U);
}


#line 63 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_stage3_pde.slang"
[numthreads(8, 8, 1)]
void cs_pde_step(uint3 gid_0 : SV_DispatchThreadID)
{

#line 64
    uint N_0 = u_pyr_0.dims_0.x;

#line 64
    bool _S1;
    if((gid_0.x) >= N_0)
    {

#line 65
        _S1 = true;

#line 65
    }
    else
    {

#line 65
        _S1 = (gid_0.y) >= N_0;

#line 65
    }

#line 65
    if(_S1)
    {

#line 65
        return;
    }

#line 66
    uint m_0 = N_0 - 1U;
    uint x_0 = gid_0.x;
    uint y_0 = gid_0.y;
    uint _S2 = y_0 * N_0;

#line 69
    uint idx_1 = _S2 + x_0;
    uint hOff_0 = u_pyr_0.dims_0.z;

    uint2 stC_0 = weathIn_0.Load(idx_1);
    float2 wcC_0 = unpack2f16_0(stC_0.x);
    float2 btC_0 = unpack2f16_0(stC_0.y);

    uint _S3 = (x_0 + m_0) & m_0;

#line 76
    uint2 stL_0 = weathIn_0.Load(_S2 + _S3);
    uint _S4 = (x_0 + 1U) & m_0;

#line 77
    uint2 stR_0 = weathIn_0.Load(_S2 + _S4);
    uint _S5 = ((y_0 + m_0) & m_0) * N_0;

#line 78
    uint2 stU_0 = weathIn_0.Load(_S5 + x_0);
    uint _S6 = ((y_0 + 1U) & m_0) * N_0;

#line 79
    uint2 stD_0 = weathIn_0.Load(_S6 + x_0);

    float2 wcAvg_0 = 0.25f * (unpack2f16_0(stL_0.x) + unpack2f16_0(stR_0.x) + unpack2f16_0(stU_0.x) + unpack2f16_0(stD_0.x));
    float2 btAvg_0 = 0.25f * (unpack2f16_0(stL_0.y) + unpack2f16_0(stR_0.y) + unpack2f16_0(stU_0.y) + unpack2f16_0(stD_0.y));


    uint _S7 = hOff_0 + _S2;



    float concavity_0 = clamp((0.25f * (bufIn_0.Load(_S7 + _S3) + bufIn_0.Load(_S7 + _S4) + bufIn_0.Load(hOff_0 + _S5 + x_0) + bufIn_0.Load(hOff_0 + _S6 + x_0)) - bufIn_0.Load(hOff_0 + idx_1)) * max(p_f32_0(1206U), 1.0f), -1.0f, 1.0f);

#line 97
    float rgx_0 = p_f32_0(1201U);
    float rgy_0 = p_f32_0(1202U);
    int _S8 = int(N_0);

#line 99
    int _S9 = int(m_0);

#line 104
    float _S10 = wcC_0.x;

#line 104
    float _S11 = max(concavity_0, 0.0f);

#line 104
    float W_next_0 = clamp(lerp(_S10, wcAvg_0.x, clamp(p_f32_0(1207U), 0.05000000074505806f, 0.23999999463558197f)) + clamp(length(float2(rgx_0, rgy_0)) * 0.2199999988079071f, 0.0f, 0.25f) * (unpack2f16_0(weathIn_0.Load(uint((int(y_0) - int(round(float(sign(rgy_0)))) + _S8) & _S9) * N_0 + uint((int(x_0) - int(round(float(sign(rgx_0)))) + _S8) & _S9)).x).x - _S10) + 0.11999999731779099f * clamp(p_f32_0(1203U), 0.0f, 1.0f) * _S11 - 0.03999999910593033f * max(- concavity_0, 0.0f), 0.0f, 1.0f);

    float _S12 = btC_0.x;



    weathOut_0[idx_1] = uint2(pack2f16_0(float2(W_next_0, clamp(lerp(wcC_0.y, wcAvg_0.y, 0.10000000149011612f) + 0.15000000596046448f * clamp(p_f32_0(1204U), 0.0f, 1.0f) * W_next_0 * clamp(0.5f - concavity_0, 0.0f, 1.0f), 0.0f, 1.0f))), pack2f16_0(float2(clamp(lerp(_S12, btAvg_0.x, 0.11999999731779099f) + 0.14000000059604645f * (clamp(p_f32_0(1205U), 0.0f, 1.0f) * W_next_0 * (1.0f - _S12) * clamp(0.34999999403953552f + concavity_0, 0.0f, 1.0f)), 0.0f, 1.0f), clamp(lerp(btC_0.y, btAvg_0.y, 0.18000000715255737f) + 0.18000000715255737f * clamp(p_f32_0(1200U), 0.0f, 1.0f) * _S11, 0.0f, 1.0f))));
    return;
}

