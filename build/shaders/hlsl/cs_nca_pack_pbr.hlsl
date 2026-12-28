#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 11 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_nca_pbr.slang"
struct NcaStepCfg_0
{
    uint4 dims_0;
    uint4 flags_0;
    float4 aux_0;
    int4 tile_0;
};


#line 40
cbuffer u_cfg_0 : register(b0)
{
    NcaStepCfg_0 u_cfg_0;
}

#line 42
Texture2DArray<float4 > srcState_0 : register(t1);


#line 41
StructuredBuffer<float4 > u_weights_0 : register(t0);



RWTexture2D<float4 > outAlbedoRough_0 : register(u1);


#line 46
RWTexture2D<float4 > outNormalAoHeight_0 : register(u2);


#line 74
float3 nca_ycocg_to_srgb_0(float Y_0, float Co_0, float Cg_0)
{

#line 75
    float t_0 = Y_0 - 0.5f * Cg_0;

    float b_0 = t_0 - 0.5f * Co_0;

    return clamp(float3(b_0 + Co_0, t_0 + Cg_0, b_0), float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
}


#line 274 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float2 clamp_normal_disk_0(float2 nxy_in_0, float lim_0)
{

#line 275
    float l_0 = length(nxy_in_0);

#line 275
    float2 _S1;
    if(l_0 > lim_0)
    {

#line 276
        _S1 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07f));

#line 276
    }
    else
    {

#line 276
        _S1 = nxy_in_0;

#line 276
    }

#line 276
    return _S1;
}


#line 254 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_nca_pbr.slang"
[numthreads(8, 8, 1)]
void cs_nca_pack_pbr(uint3 gid_0 : SV_DispatchThreadID)
{

#line 255
    uint W_0 = u_cfg_0.dims_0.x;

#line 255
    bool _S2;
    if((gid_0.x) >= W_0)
    {

#line 256
        _S2 = true;

#line 256
    }
    else
    {

#line 256
        _S2 = (gid_0.y) >= W_0;

#line 256
    }

#line 256
    if(_S2)
    {

#line 256
        return;
    }
    int sx_0 = int(gid_0.x) + u_cfg_0.tile_0.x;
    int sy_0 = int(gid_0.y) + u_cfg_0.tile_0.y;
    uint2 dstXY_0 = uint2(uint(int(gid_0.x) + u_cfg_0.tile_0.z), uint(int(gid_0.y) + u_cfg_0.tile_0.w));

#line 270
    float4 p0_0 = u_weights_0.Load(0U) + u_weights_0.Load(2U) * srcState_0.Load(int4(sx_0, sy_0, int(0), int(0)));
    float4 p1_0 = u_weights_0.Load(1U) + u_weights_0.Load(3U) * srcState_0.Load(int4(sx_0, sy_0, 1L, int(0)));

    float3 alb_srgb_0 = nca_ycocg_to_srgb_0(p0_0.x, p0_0.y, p0_0.z);
    float rgh_0 = clamp(p0_0.w, 0.045000001788139343f, 0.98000001907348633f);

#line 274
    float nr_0;
    if((u_cfg_0.aux_0.x) > 0.0f)
    {

#line 275
        nr_0 = clamp(u_cfg_0.aux_0.x, 0.05000000074505806f, 1.0f);

#line 275
    }
    else
    {

#line 275
        nr_0 = 1.0f;

#line 275
    }
    float2 nxy_0 = clamp_normal_disk_0(p1_0.xy, 0.95999997854232788f);

#line 276
    float2 nEnc_0;
    if(nr_0 < 0.99989998340606689f)
    {

#line 277
        nEnc_0 = clamp(nxy_0 / nr_0, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));

#line 277
    }
    else
    {

#line 277
        nEnc_0 = nxy_0;

#line 277
    }
    float ao_0 = clamp(p1_0.z, 0.0f, 1.0f);
    float height_0 = clamp(p1_0.w, 0.0f, 1.0f);

    outAlbedoRough_0[dstXY_0] = float4(alb_srgb_0, rgh_0);
    outNormalAoHeight_0[dstXY_0] = float4(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, ao_0, height_0);
    return;
}

