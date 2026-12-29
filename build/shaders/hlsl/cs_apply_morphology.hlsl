#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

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
RWStructuredBuffer<float4 > coarseMac_0 : register(u0);

RWStructuredBuffer<uint > tileAlbR0_0 : register(u2);

RWStructuredBuffer<uint > tileAlbR1_0 : register(u3);

StructuredBuffer<uint > tileExtra_0 : register(t1);

struct PresetCore_0
{
    float4  data_0[544L];
};

cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}
RWStructuredBuffer<float > tileH_0 : register(u1);

float2 unpack2f16_0(uint p_0)
{
    return float2((f16tof32((p_0 & 65535U))), (f16tof32(((p_0 >> 16U) & 65535U))));
}

float cbrt_safe_0(float x_0)
{
    float _S1;
    if(x_0 > 0.0f)
    {
        _S1 = pow(x_0, 0.3333333432674408f);
    }
    else
    {
        _S1 = 0.0f;
    }
    return _S1;
}

float3 linear_to_oklab_0(float3 rgb_in_0)
{
    float3 rgb_0 = clamp(rgb_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float _S2 = rgb_0.x;
    float _S3 = rgb_0.y;
    float _S4 = rgb_0.z;
    float l_0 = cbrt_safe_0(0.41222146153450012f * _S2 + 0.53633254766464233f * _S3 + 0.051445994526147842f * _S4);
    float m_0 = cbrt_safe_0(0.21190349757671356f * _S2 + 0.68069952726364136f * _S3 + 0.10739696025848389f * _S4);
    float s_0 = cbrt_safe_0(0.088302463293075562f * _S2 + 0.28171885013580322f * _S3 + 0.6299787163734436f * _S4);
    return float3(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.0040720468387007713f * s_0, 1.9779984951019287f * l_0 - 2.4285922050476074f * m_0 + 0.45059370994567871f * s_0, 0.025904037058353424f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}

float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
}

int pmod_i32_0(int v_0, int p_1)
{
    int r_0 = v_0 % p_1;
    int _S5;
    if(r_0 < int(0))
    {
        _S5 = r_0 + p_1;
    }
    else
    {
        _S5 = r_0;
    }
    return _S5;
}

float3 oklab_to_linear_0(float3 lab_0)
{
    float _S6 = lab_0.x;
    float _S7 = lab_0.y;
    float _S8 = lab_0.z;
    float l_1 = _S6 + 0.39633777737617493f * _S7 + 0.21580375730991364f * _S8;
    float m_1 = _S6 - 0.10556134581565857f * _S7 - 0.063854172825813293f * _S8;
    float s_1 = _S6 - 0.089484177529811859f * _S7 - 1.2914855480194092f * _S8;
    float l_2 = l_1 * l_1 * l_1;
    float m_2 = m_1 * m_1 * m_1;
    float s_2 = s_1 * s_1 * s_1;
    return clamp(float3(4.0767416954040527f * l_2 - 3.3077116012573242f * m_2 + 0.23096993565559387f * s_2, -1.2684379816055298f * l_2 + 2.6097574234008789f * m_2 - 0.34131938219070435f * s_2, -0.0041960864327847958f * l_2 - 0.70341861248016357f * m_2 + 1.7076146602630615f * s_2), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}

uint pack2f16_0(float2 v_1)
{
    return ((f32tof16((v_1.x))) & 65535U) | (((f32tof16((v_1.y))) & 65535U) << 16U);
}

[numthreads(8, 8, 1)]
void cs_apply_morphology(uint3 gid_0 : SV_DispatchThreadID)
{
    uint tileW_0 = uint(u_mac_0.origin_0.z);
    bool _S9;
    if((gid_0.x) >= tileW_0)
    {
        _S9 = true;
    }
    else
    {
        _S9 = (gid_0.y) >= tileW_0;
    }
    if(_S9)
    {
        return;
    }
    uint halo_0 = u_mac_0.params_0.y;
    uint idx_1 = gid_0.y * tileW_0 + gid_0.x;
    float2 ar0_0 = unpack2f16_0(tileAlbR0_0[idx_1]);
    float2 ar1_0 = unpack2f16_0(tileAlbR1_0[idx_1]);
    float2 ext_0 = unpack2f16_0(tileExtra_0.Load(idx_1));
    float3 lab_1 = linear_to_oklab_0(float3(ar0_0.x, ar0_0.y, ar1_0.x));
    float rgh_0 = ar1_0.y;
    float _S10 = max(p_f32_0(15U), 0.0f);
    float c_th_0 = p_f32_0(656U);
    float s_th_0 = p_f32_0(657U);
    lab_1[int(0)] = lab_1[int(0)] + _S10 * p_f32_0(669U) * coarseMac_0[idx_1].x;
    float _S11 = _S10 * p_f32_0(670U) * coarseMac_0[idx_1].y;
    lab_1[1L] = lab_1[1L] + _S11 * c_th_0;
    lab_1[2L] = lab_1[2L] + _S11 * s_th_0;
    float rgh_1 = rgh_0 + _S10 * p_f32_0(671U) * coarseMac_0[idx_1].z;
    float morphGain_0 = clamp(p_f32_0(2150U), 0.0f, 1.0f);
    float rgh_2;
    if(morphGain_0 > 9.9999997473787516e-05f)
    {
        int tw_0 = int(tileW_0);
        int tx_0 = int(gid_0.x);
        int ty_0 = int(gid_0.y);
        bool wrap_0 = halo_0 == 0U;
        int xm1_0;
        if(wrap_0)
        {
            int _S12 = pmod_i32_0(tx_0 - 1L, tw_0);
            xm1_0 = _S12;
        }
        else
        {
            xm1_0 = clamp(tx_0 - 1L, int(0), tw_0 - 1L);
        }
        int xp1_0;
        if(wrap_0)
        {
            int _S13 = pmod_i32_0(tx_0 + 1L, tw_0);
            xp1_0 = _S13;
        }
        else
        {
            xp1_0 = clamp(tx_0 + 1L, int(0), tw_0 - 1L);
        }
        int ym1_0;
        if(wrap_0)
        {
            int _S14 = pmod_i32_0(ty_0 - 1L, tw_0);
            ym1_0 = _S14;
        }
        else
        {
            ym1_0 = clamp(ty_0 - 1L, int(0), tw_0 - 1L);
        }
        int yp1_0;
        if(wrap_0)
        {
            int _S15 = pmod_i32_0(ty_0 + 1L, tw_0);
            yp1_0 = _S15;
        }
        else
        {
            yp1_0 = clamp(ty_0 + 1L, int(0), tw_0 - 1L);
        }
        int xm4_0;
        if(wrap_0)
        {
            int _S16 = pmod_i32_0(tx_0 - 4L, tw_0);
            xm4_0 = _S16;
        }
        else
        {
            xm4_0 = clamp(tx_0 - 4L, int(0), tw_0 - 1L);
        }
        int xp4_0;
        if(wrap_0)
        {
            int _S17 = pmod_i32_0(tx_0 + 4L, tw_0);
            xp4_0 = _S17;
        }
        else
        {
            xp4_0 = clamp(tx_0 + 4L, int(0), tw_0 - 1L);
        }
        int ym4_0;
        if(wrap_0)
        {
            int _S18 = pmod_i32_0(ty_0 - 4L, tw_0);
            ym4_0 = _S18;
        }
        else
        {
            ym4_0 = clamp(ty_0 - 4L, int(0), tw_0 - 1L);
        }
        int yp4_0;
        if(wrap_0)
        {
            int _S19 = pmod_i32_0(ty_0 + 4L, tw_0);
            yp4_0 = _S19;
        }
        else
        {
            yp4_0 = clamp(ty_0 + 4L, int(0), tw_0 - 1L);
        }
        float inv_sc_0 = u_mac_0.faux_0.y;
        float hc_0 = tileH_0[idx_1] * inv_sc_0;
        uint _S20 = uint(ty_0) * tileW_0;
        float hl1_0 = tileH_0[_S20 + uint(xm1_0)] * inv_sc_0;
        float hr1_0 = tileH_0[_S20 + uint(xp1_0)] * inv_sc_0;
        uint _S21 = uint(tx_0);
        float hu1_0 = tileH_0[uint(ym1_0) * tileW_0 + _S21] * inv_sc_0;
        float hd1_0 = tileH_0[uint(yp1_0) * tileW_0 + _S21] * inv_sc_0;
        float _S22 = max(p_f32_0(5U), 0.004999999888241291f);
        float hx_0 = clamp((hr1_0 - hl1_0) * 0.5f * _S22 * 6.0f, -3.0f, 3.0f);
        float hy_0 = clamp((hd1_0 - hu1_0) * 0.5f * _S22 * 6.0f, -3.0f, 3.0f);
        float _S23 = hx_0 * hx_0;
        float _S24 = hy_0 * hy_0;
        float gradMag_0 = sqrt(_S23 + _S24 + 9.99999997475242708e-07f);
        float lap1_0 = clamp((0.25f * (hl1_0 + hr1_0 + hu1_0 + hd1_0) - hc_0) * _S22 * 12.0f, -3.0f, 3.0f);
        float lap4_0 = clamp((0.25f * (tileH_0[_S20 + uint(xm4_0)] * inv_sc_0 + tileH_0[_S20 + uint(xp4_0)] * inv_sc_0 + tileH_0[uint(ym4_0) * tileW_0 + _S21] * inv_sc_0 + tileH_0[uint(yp4_0) * tileW_0 + _S21] * inv_sc_0) - hc_0) * _S22 * 6.0f, -3.0f, 3.0f);
        float hNorm_0 = clamp(hc_0, -3.0f, 3.0f);
        float  phi_0[16L];
        phi_0[int(0)] = 1.0f;
        phi_0[1L] = hNorm_0;
        phi_0[2L] = gradMag_0;
        phi_0[3L] = lap1_0;
        phi_0[4L] = lap4_0;
        phi_0[5L] = max(lap1_0, 0.0f);
        phi_0[6L] = max(- lap1_0, 0.0f);
        phi_0[7L] = max(lap4_0, 0.0f);
        phi_0[8L] = max(- lap4_0, 0.0f);
        phi_0[9L] = hx_0;
        phi_0[10L] = hy_0;
        phi_0[11L] = _S23 - _S24;
        phi_0[12L] = 2.0f * hx_0 * hy_0;
        phi_0[13L] = tanh(2.0f * hNorm_0);
        phi_0[14L] = ext_0.x;
        phi_0[15L] = ext_0.y;
        float4 _S25 = float4(0.0f, 0.0f, 0.0f, 0.0f);
        uint b_0 = 0U;
        float4 delta_0 = _S25;
        for(;;)
        {
            if(b_0 < 16U)
            {
            }
            else
            {
                break;
            }
            uint wb_0 = 592U + b_0 * 4U;
            float4 delta_1 = delta_0 + phi_0[b_0] * float4(p_f32_0(wb_0), p_f32_0(wb_0 + 1U), p_f32_0(wb_0 + 2U), p_f32_0(wb_0 + 3U));
            b_0 = b_0 + 1U;
            delta_0 = delta_1;
        }
        float4 delta_2 = clamp(delta_0 * morphGain_0, float4(-0.34999999403953552f, -0.18000000715255737f, -0.18000000715255737f, -0.34999999403953552f), float4(0.34999999403953552f, 0.18000000715255737f, 0.18000000715255737f, 0.34999999403953552f));
        lab_1[int(0)] = lab_1[int(0)] + delta_2.x;
        lab_1[1L] = lab_1[1L] + delta_2.y;
        lab_1[2L] = lab_1[2L] + delta_2.z;
        rgh_2 = rgh_1 + delta_2.w;
    }
    else
    {
        rgh_2 = rgh_1;
    }
    float3 alb_out_0 = oklab_to_linear_0(float3(clamp(lab_1.x, 0.0099999997764825821f, 0.99000000953674316f), clamp(lab_1.y, -0.37999999523162842f, 0.37999999523162842f), clamp(lab_1.z, -0.37999999523162842f, 0.37999999523162842f)));
    tileAlbR0_0[idx_1] = pack2f16_0(float2(alb_out_0.x, alb_out_0.y));
    tileAlbR1_0[idx_1] = pack2f16_0(float2(alb_out_0.z, clamp(rgh_2, 0.045000001788139343f, 0.98000001907348633f)));
    return;
}

