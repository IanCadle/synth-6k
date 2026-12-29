#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif

struct NcaStepCfg_0
{
    uint4 dims_0;
    uint4 flags_0;
    float4 aux_0;
    int4 tile_0;
};

cbuffer u_cfg_0 : register(b0)
{
    NcaStepCfg_0 u_cfg_0;
}
Texture2D<float4 > srcNrmAoH_0 : register(t3);

RWTexture2D<float4 > outAlbedoRough_0 : register(u1);

Texture2D<float4 > srcAuxOrAlb_0 : register(t2);

Texture2D<float4 > srcAuxMap_0 : register(t4);

RWTexture2D<float4 > outNormalAoHeight_0 : register(u2);

RWTexture2D<float4 > outGltfOrm_0 : register(u3);

float pick_f4_0(float4 v_0, uint idx_0)
{
    if(idx_0 == 1U)
    {
        return v_0.y;
    }
    if(idx_0 == 2U)
    {
        return v_0.z;
    }
    if(idx_0 == 3U)
    {
        return v_0.w;
    }
    return v_0.x;
}

float2 clamp_normal_disk_0(float2 nxy_in_0, float lim_0)
{
    float l_0 = length(nxy_in_0);
    float2 _S1;
    if(l_0 > lim_0)
    {
        _S1 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07f));
    }
    else
    {
        _S1 = nxy_in_0;
    }
    return _S1;
}

[numthreads(8, 8, 1)]
void cs_pack_gltf_pbr(uint3 gid_0 : SV_DispatchThreadID)
{
    uint W_0 = u_cfg_0.dims_0.x;
    uint H_0;
    if((u_cfg_0.dims_0.y) > 0U)
    {
        H_0 = u_cfg_0.dims_0.y;
    }
    else
    {
        H_0 = W_0;
    }
    bool _S2;
    if((gid_0.x) >= W_0)
    {
        _S2 = true;
    }
    else
    {
        _S2 = (gid_0.y) >= H_0;
    }
    if(_S2)
    {
        return;
    }
    uint2 dstXY_0 = uint2(uint(int(gid_0.x) + u_cfg_0.tile_0.z), uint(int(gid_0.y) + u_cfg_0.tile_0.w));
    int3 _S3 = int3(int2(int(gid_0.x) + u_cfg_0.tile_0.x, int(gid_0.y) + u_cfg_0.tile_0.y), int(0));
    float4 nrmAoH_0 = srcNrmAoH_0.Load(_S3);
    uint packMode_0 = u_cfg_0.flags_0.y;
    if(packMode_0 == 2U)
    {
        float aoOnly_0 = clamp(nrmAoH_0.z, 0.0f, 1.0f);
        outAlbedoRough_0[dstXY_0] = float4(aoOnly_0, aoOnly_0, aoOnly_0, 1.0f);
        return;
    }
    float4 albRgh_0 = srcAuxOrAlb_0.Load(_S3);
    int metSlot_0;
    int thkSlot_0;
    int opaSlot_0;
    int aniSlot_0;
    if((u_cfg_0.flags_0.w) != 0U)
    {
        uint pk_0 = u_cfg_0.flags_0.x;
        int _S4 = int((pk_0 >> 4U) & 15U) - 1L;
        int _S5 = int((pk_0 >> 8U) & 15U) - 1L;
        int _S6 = int((pk_0 >> 12U) & 15U) - 1L;
        metSlot_0 = int(pk_0 & 15U) - 1L;
        thkSlot_0 = _S4;
        opaSlot_0 = _S5;
        aniSlot_0 = _S6;
    }
    else
    {
        uint auxType_0 = u_cfg_0.flags_0.x;
        int auxCh_0 = int((u_cfg_0.flags_0.z) & 3U);
        if(auxType_0 == 1U)
        {
            metSlot_0 = auxCh_0;
            thkSlot_0 = -1L;
        }
        else
        {
            if(auxType_0 == 2U)
            {
                metSlot_0 = auxCh_0;
            }
            else
            {
                metSlot_0 = -1L;
            }
            int _S7 = metSlot_0;
            metSlot_0 = -1L;
            thkSlot_0 = _S7;
        }
        opaSlot_0 = -1L;
        aniSlot_0 = -1L;
    }
    float4 _S8 = float4(0.0f, 0.0f, 0.0f, 1.0f);
    bool _S9 = metSlot_0 >= int(0);
    if(_S9)
    {
        _S2 = true;
    }
    else
    {
        _S2 = thkSlot_0 >= int(0);
    }
    if(_S2)
    {
        _S2 = true;
    }
    else
    {
        _S2 = opaSlot_0 >= int(0);
    }
    if(_S2)
    {
        _S2 = true;
    }
    else
    {
        _S2 = aniSlot_0 >= int(0);
    }
    float4 extPx_0;
    if(_S2)
    {
        extPx_0 = srcAuxMap_0.Load(_S3);
    }
    else
    {
        extPx_0 = _S8;
    }
    float tVal_0;
    if(packMode_0 == 1U)
    {
        float hVal_0 = clamp(nrmAoH_0.w, 0.0f, 1.0f);
        float _S10 = clamp(u_cfg_0.aux_0.y, 0.0f, 1.0f);
        if(thkSlot_0 >= int(0))
        {
            _S2 = thkSlot_0 < 4L;
        }
        else
        {
            _S2 = false;
        }
        if(_S2)
        {
            tVal_0 = clamp(pick_f4_0(extPx_0, uint(thkSlot_0)), 0.0f, 1.0f);
        }
        else
        {
            tVal_0 = _S10;
        }
        outAlbedoRough_0[dstXY_0] = float4(hVal_0, hVal_0, hVal_0, 1.0f);
        outNormalAoHeight_0[dstXY_0] = float4(tVal_0, tVal_0, tVal_0, 1.0f);
        if(aniSlot_0 >= int(0))
        {
            _S2 = aniSlot_0 <= 2L;
        }
        else
        {
            _S2 = false;
        }
        if(_S2)
        {
            float2 a2_0 = float2(pick_f4_0(extPx_0, uint(aniSlot_0)) * 2.0f - 1.0f, pick_f4_0(extPx_0, uint(aniSlot_0 + 1L)) * 2.0f - 1.0f);
            float s_0 = clamp(length(a2_0), 0.0f, 1.0f);
            float2 u2_0;
            if(s_0 > 9.9999997473787516e-05f)
            {
                u2_0 = a2_0 / s_0;
            }
            else
            {
                u2_0 = float2(1.0f, 0.0f);
            }
            float _S11 = u2_0.x;
            float cosT_0 = sqrt(max(0.5f * (1.0f + _S11), 0.0f));
            if((u2_0.y) >= 0.0f)
            {
                tVal_0 = 1.0f;
            }
            else
            {
                tVal_0 = -1.0f;
            }
            outGltfOrm_0[dstXY_0] = float4(0.5f + 0.5f * cosT_0, 0.5f + 0.5f * (tVal_0 * sqrt(max(0.5f * (1.0f - _S11), 0.0f))), s_0, 1.0f);
        }
        else
        {
            outGltfOrm_0[dstXY_0] = float4(hVal_0, tVal_0, 0.0f, 1.0f);
        }
        return;
    }
    if((u_cfg_0.aux_0.z) > 0.0f)
    {
        tVal_0 = clamp(u_cfg_0.aux_0.z, 0.05000000074505806f, 1.0f);
    }
    else
    {
        tVal_0 = 1.0f;
    }
    float2 nxy_0 = clamp_normal_disk_0((nrmAoH_0.xy * 2.0f - 1.0f) * tVal_0, 0.95999997854232788f);
    float3 n01_0 = float3(0.5f + 0.5f * nxy_0.x, 0.5f + 0.5f * nxy_0.y, 0.5f + 0.5f * sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0099999997764825821f)));
    float ao_0 = clamp(nrmAoH_0.z, 0.0f, 1.0f);
    float rgh_0 = clamp(albRgh_0.w, 0.045000001788139343f, 0.98000001907348633f);
    float _S12 = clamp(u_cfg_0.aux_0.x, 0.0f, 1.0f);
    if(_S9)
    {
        _S2 = metSlot_0 < 4L;
    }
    else
    {
        _S2 = false;
    }
    float met_0;
    if(_S2)
    {
        met_0 = clamp(pick_f4_0(extPx_0, uint(metSlot_0)), 0.0f, 1.0f);
    }
    else
    {
        met_0 = _S12;
    }
    if(opaSlot_0 >= int(0))
    {
        _S2 = opaSlot_0 < 4L;
    }
    else
    {
        _S2 = false;
    }
    float opa_0;
    if(_S2)
    {
        opa_0 = clamp(pick_f4_0(extPx_0, uint(opaSlot_0)), 0.0f, 1.0f);
    }
    else
    {
        opa_0 = 1.0f;
    }
    outAlbedoRough_0[dstXY_0] = float4(albRgh_0.xyz, opa_0);
    outNormalAoHeight_0[dstXY_0] = float4(n01_0, 1.0f);
    outGltfOrm_0[dstXY_0] = float4(ao_0, rgh_0, met_0, 1.0f);
    return;
}

