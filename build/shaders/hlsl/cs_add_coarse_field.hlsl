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

RWStructuredBuffer<float > tileH_0 : register(u1);

RWStructuredBuffer<uint > tileAlbR0_0 : register(u2);

RWStructuredBuffer<uint > tileAlbR1_0 : register(u3);

struct PresetCore_0
{
    float4  data_0[544L];
};

cbuffer u_preset_0 : register(b0)
{
    PresetCore_0 u_preset_0;
}
int pmod_i32_0(int v_0, int p_0)
{
    int r_0 = v_0 % p_0;
    int _S1;
    if(r_0 < int(0))
    {
        _S1 = r_0 + p_0;
    }
    else
    {
        _S1 = r_0;
    }
    return _S1;
}

float4 bspline_w_0(float t_0)
{
    float t2_0 = t_0 * t_0;
    float t3_0 = t2_0 * t_0;
    float omt_0 = 1.0f - t_0;
    return float4(omt_0 * omt_0 * omt_0, 3.0f * t3_0 - 6.0f * t2_0 + 4.0f, -3.0f * t3_0 + 3.0f * t2_0 + 3.0f * t_0 + 1.0f, t3_0) * 0.1666666716337204f;
}

float2 unpack2f16_0(uint p_1)
{
    return float2((f16tof32((p_1 & 65535U))), (f16tof32(((p_1 >> 16U) & 65535U))));
}

float cbrt_safe_0(float x_0)
{
    float _S2;
    if(x_0 > 0.0f)
    {
        _S2 = pow(x_0, 0.3333333432674408f);
    }
    else
    {
        _S2 = 0.0f;
    }
    return _S2;
}

float3 linear_to_oklab_0(float3 rgb_in_0)
{
    float3 rgb_0 = clamp(rgb_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float _S3 = rgb_0.x;
    float _S4 = rgb_0.y;
    float _S5 = rgb_0.z;
    float l_0 = cbrt_safe_0(0.41222146153450012f * _S3 + 0.53633254766464233f * _S4 + 0.051445994526147842f * _S5);
    float m_0 = cbrt_safe_0(0.21190349757671356f * _S3 + 0.68069952726364136f * _S4 + 0.10739696025848389f * _S5);
    float s_0 = cbrt_safe_0(0.088302463293075562f * _S3 + 0.28171885013580322f * _S4 + 0.6299787163734436f * _S5);
    return float3(0.21045425534248352f * l_0 + 0.79361778497695923f * m_0 - 0.0040720468387007713f * s_0, 1.9779984951019287f * l_0 - 2.4285922050476074f * m_0 + 0.45059370994567871f * s_0, 0.025904037058353424f * l_0 + 0.7827717661857605f * m_0 - 0.80867576599121094f * s_0);
}

float p_f32_0(uint idx_0)
{
    return u_preset_0.data_0[idx_0 >> 2U][idx_0 & 3U];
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
void cs_add_coarse_field(uint3 gid_0 : SV_DispatchThreadID)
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
    int fullSz_0 = u_mac_0.origin_0.w;
    uint macW_0 = u_mac_0.params_0.y;
    int _S10 = int(macW_0 - 1U);
    bool _S11 = (u_mac_0.params_0.x) == 1U;
    int gridSz_0;
    if(_S11)
    {
        gridSz_0 = int(u_mac_0.params_0.z);
    }
    else
    {
        gridSz_0 = fullSz_0;
    }
    int gx_0 = pmod_i32_0(u_mac_0.origin_0.x + int(gid_0.x), gridSz_0);
    int gy_0 = pmod_i32_0(u_mac_0.origin_0.y + int(gid_0.y), gridSz_0);
    float _S12 = float(gridSz_0);
    float _S13 = float(macW_0);
    float fx_0 = (float(gx_0) + 0.5f) / _S12 * _S13 - 0.5f;
    float fy_0 = (float(gy_0) + 0.5f) / _S12 * _S13 - 0.5f;
    int ix_0 = int(floor(fx_0));
    int iy_0 = int(floor(fy_0));
    float4 wx_0 = bspline_w_0(fx_0 - float(ix_0));
    float4 wy_0 = bspline_w_0(fy_0 - float(iy_0));
    float  _S14[4L] = { wx_0.x, wx_0.y, wx_0.z, wx_0.w };
    float  _S15[4L] = { wy_0.x, wy_0.y, wy_0.z, wy_0.w };
    float4 _S16 = float4(0.0f, 0.0f, 0.0f, 0.0f);
    int oy_0 = int(0);
    float4 mac_0 = _S16;
    for(;;)
    {
        if(oy_0 < 4L)
        {
        }
        else
        {
            break;
        }
        uint _S17 = uint((iy_0 + oy_0 - 1L) & _S10) * macW_0;
        int ox_0 = int(0);
        float4 row_0 = _S16;
        for(;;)
        {
            if(ox_0 < 4L)
            {
            }
            else
            {
                break;
            }
            float4 row_1 = row_0 + _S14[ox_0] * coarseMac_0[_S17 + uint((ix_0 + ox_0 - 1L) & _S10)];
            ox_0 = ox_0 + 1L;
            row_0 = row_1;
        }
        float4 mac_1 = mac_0 + _S15[oy_0] * row_0;
        oy_0 = oy_0 + 1L;
        mac_0 = mac_1;
    }
    uint idx_1 = gid_0.y * tileW_0 + gid_0.x;
    if(_S11)
    {
        tileH_0[idx_1] = tileH_0[idx_1] + mac_0.x * (float(u_mac_0.params_0.z) / max(float(fullSz_0), 1.0f));
        return;
    }
    tileH_0[idx_1] = tileH_0[idx_1] + mac_0.x;
    float _S18 = mac_0.y;
    float _S19 = mac_0.z;
    float _S20 = mac_0.w;
    if((abs(_S18) + abs(_S19) + abs(_S20)) > 9.99999997475242708e-07f)
    {
        float2 ar0_0 = unpack2f16_0(tileAlbR0_0[idx_1]);
        float2 ar1_0 = unpack2f16_0(tileAlbR1_0[idx_1]);
        float3 lab0_0 = linear_to_oklab_0(clamp(float3(ar0_0.x, ar0_0.y, ar1_0.x), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f)));
        float3 alb_out_0 = oklab_to_linear_0(float3(clamp(lab0_0.x + _S18, 0.0099999997764825821f, 0.99000000953674316f), clamp(lab0_0.y + _S19 * p_f32_0(656U), -0.37999999523162842f, 0.37999999523162842f), clamp(lab0_0.z + _S19 * p_f32_0(657U), -0.37999999523162842f, 0.37999999523162842f)));
        float rgh_out_0 = clamp(ar1_0.y + _S20, 0.045000001788139343f, 0.98000001907348633f);
        tileAlbR0_0[idx_1] = pack2f16_0(float2(alb_out_0.x, alb_out_0.y));
        tileAlbR1_0[idx_1] = pack2f16_0(float2(alb_out_0.z, rgh_out_0));
    }
    return;
}

