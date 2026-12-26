#pragma pack_matrix(column_major)
#ifdef SLANG_HLSL_ENABLE_NVAPI
#include "nvHLSLExtns.h"
#endif

#ifndef __DXC_VERSION_MAJOR
// warning X3557: loop doesn't seem to do anything, forcing loop to unroll
#pragma warning(disable : 3557)
#endif


#line 87 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_runtime_living.slang"
struct S6kLivingUniform_0
{
    float4 p0_0;
    float4 p1_0;
    float4 p2_0;
    float4 p3_0;
    float4 p4_0;
    float4 p5_0;
    float4 p6_0;
    float4 p7_0;
};


#line 98
cbuffer u_live_0 : register(b0)
{
    S6kLivingUniform_0 u_live_0;
}

#line 99
Texture2D<float4 > inTex0_0 : register(t0);


#line 100
Texture2D<float4 > inTex1_0 : register(t1);


#line 101
RWTexture2D<float4 > outTex0_0 : register(u0);


#line 102
RWTexture2D<float4 > outTex1_0 : register(u1);


#line 239
int ar_wrap_i_0(int v_0, uint p_0)
{

    return v_0 - int(floor(float(v_0) / float(p_0))) * int(p_0);
}


#line 261
float3 ar_hash3_0(int2 cell_0, uint seed_0)
{

#line 262
    uint hx_0 = (uint(cell_0.x * int(374761393)) ^ uint(cell_0.y * int(668265263))) ^ (seed_0 * 2246822519U);
    uint hx_1 = (hx_0 ^ (hx_0 >> 13U)) * 1274126177U;
    uint hy_0 = (hx_1 ^ (hx_1 >> 16U)) * 2246822519U;

    return float3(float(hx_1 & 65535U) / 6.5536e+04f, float(hy_0 & 65535U) / 6.5536e+04f, float(((hy_0 ^ (hy_0 >> 15U)) * 3266489917U) & 65535U) / 6.5536e+04f);
}


#line 273
float2 ar_rot_uv_0(float2 uv_0, uint rotMode_0)
{

#line 274
    if(rotMode_0 == 1U)
    {

#line 274
        return float2(1.0f - uv_0.x, 1.0f - uv_0.y);
    }

#line 275
    if(rotMode_0 == 2U)
    {

#line 275
        return float2(uv_0.y, 1.0f - uv_0.x);
    }

#line 276
    if(rotMode_0 == 3U)
    {

#line 276
        return float2(1.0f - uv_0.y, uv_0.x);
    }

#line 277
    return uv_0;
}


#line 245
float4 ar_bilerp_tex_0(Texture2D<float4 > tex_0, float2 uv_1, uint w_0, uint h_0)
{
    float2 p_1 = (uv_1 - floor(uv_1)) * float2(float(w_0), float(h_0)) - 0.5f;
    float2 _S1 = floor(p_1);

#line 248
    int2 _S2 = int2(_S1);
    float2 fr_0 = p_1 - _S1;
    int x0_0 = ar_wrap_i_0(_S2.x, w_0);
    int y0_0 = ar_wrap_i_0(_S2.y, h_0);
    int _S3 = x0_0 + int(1);

#line 252
    int x1_0;

#line 252
    if(_S3 >= int(w_0))
    {

#line 252
        x1_0 = int(0);

#line 252
    }
    else
    {

#line 252
        x1_0 = _S3;

#line 252
    }
    int _S4 = y0_0 + int(1);

#line 253
    int y1_0;

#line 253
    if(_S4 >= int(h_0))
    {

#line 253
        y1_0 = int(0);

#line 253
    }
    else
    {

#line 253
        y1_0 = _S4;

#line 253
    }

#line 258
    float4 _S5 = (float4)fr_0.x;

#line 258
    return lerp(lerp(tex_0.Load(int3(x0_0, y0_0, int(0))), tex_0.Load(int3(x1_0, y0_0, int(0))), _S5), lerp(tex_0.Load(int3(x0_0, y1_0, int(0))), tex_0.Load(int3(x1_0, y1_0, int(0))), _S5), (float4)fr_0.y);
}


#line 235 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float3 srgb_to_linear_0(float3 s_in_0)
{

#line 236
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = pow(max((s_0 + 0.05499999970197678f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.40000009536743164f, 2.40000009536743164f, 2.40000009536743164f));
    float3 lo_0 = s_0 / 12.92000007629394531f;

#line 238
    float _S6;
    if((s_0.x) <= 0.04044999927282333f)
    {

#line 239
        _S6 = lo_0.x;

#line 239
    }
    else
    {

#line 239
        _S6 = hi_0.x;

#line 239
    }

#line 239
    float _S7;
    if((s_0.y) <= 0.04044999927282333f)
    {

#line 240
        _S7 = lo_0.y;

#line 240
    }
    else
    {

#line 240
        _S7 = hi_0.y;

#line 240
    }

#line 240
    float _S8;
    if((s_0.z) <= 0.04044999927282333f)
    {

#line 241
        _S8 = lo_0.z;

#line 241
    }
    else
    {

#line 241
        _S8 = hi_0.z;

#line 241
    }

#line 239
    return float3(_S6, _S7, _S8);
}


#line 280 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_runtime_living.slang"
float2 ar_rot_nxy_0(float2 nxy_0, uint rotMode_1)
{

#line 281
    if(rotMode_1 == 1U)
    {

#line 281
        return float2(- nxy_0.x, - nxy_0.y);
    }

#line 282
    if(rotMode_1 == 2U)
    {

#line 282
        return float2(nxy_0.y, - nxy_0.x);
    }

#line 283
    if(rotMode_1 == 3U)
    {

#line 283
        return float2(- nxy_0.y, nxy_0.x);
    }

#line 284
    return nxy_0;
}


#line 226 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float3 linear_to_srgb_0(float3 c_in_0)
{

#line 227
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.05499999970197678f;
    float3 lo_1 = c_0 * 12.92000007629394531f;

#line 229
    float _S9;
    if((c_0.x) <= 0.00313080009073019f)
    {

#line 230
        _S9 = lo_1.x;

#line 230
    }
    else
    {

#line 230
        _S9 = hi_1.x;

#line 230
    }

#line 230
    float _S10;
    if((c_0.y) <= 0.00313080009073019f)
    {

#line 231
        _S10 = lo_1.y;

#line 231
    }
    else
    {

#line 231
        _S10 = hi_1.y;

#line 231
    }

#line 231
    float _S11;
    if((c_0.z) <= 0.00313080009073019f)
    {

#line 232
        _S11 = lo_1.z;

#line 232
    }
    else
    {

#line 232
        _S11 = hi_1.z;

#line 232
    }

#line 230
    return float3(_S9, _S10, _S11);
}


#line 289 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_runtime_living.slang"
[numthreads(8, 8, 1)]
void cs_antirepeat_blend(uint3 gid_0 : SV_DispatchThreadID)
{

#line 290
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0f));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0f));

#line 291
    bool _S12;
    if((gid_0.x) >= outW_0)
    {

#line 292
        _S12 = true;

#line 292
    }
    else
    {

#line 292
        _S12 = (gid_0.y) >= outH_0;

#line 292
    }

#line 292
    if(_S12)
    {

#line 292
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0f));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0f));
    float _S13 = max(u_live_0.p1_0.x, 0.25f);
    uint seed_1 = uint(max(u_live_0.p1_0.y, 0.0f));
    float2 tileOff_0 = u_live_0.p1_0.zw;
    float3 meanAlb_0 = u_live_0.p2_0.xyz;
    float contrastAmt_0 = clamp(u_live_0.p2_0.w, 0.0f, 1.0f);
    float meanRgh_0 = clamp(u_live_0.p3_0.x, 0.04500000178813934f, 0.98000001907348633f);
    uint rotFlags_0 = uint(max(u_live_0.p3_0.y, 0.0f));
    int wrapPeriod_0 = int(round(max(u_live_0.p3_0.z, 0.0f)));
    float heightSharp_0 = clamp(u_live_0.p3_0.w, 0.0f, 1.0f);

#line 304
    float uvRepeat_0;
    if((u_live_0.p4_0.x) > 0.00009999999747379f)
    {

#line 305
        uvRepeat_0 = u_live_0.p4_0.x;

#line 305
    }
    else
    {

#line 305
        uvRepeat_0 = 1.0f;

#line 305
    }

    float2 uv_2 = (float2(gid_0.xy) + 0.5f) / float2(float(outW_0), float(outH_0)) * uvRepeat_0 + tileOff_0;



    float2 p_2 = uv_2 * _S13;
    float _S14 = p_2.y;

#line 312
    float2 skewed_0 = float2(p_2.x - 0.5f * _S14, _S14);
    float2 _S15 = floor(skewed_0);

#line 313
    int2 _S16 = int2(_S15);
    float2 f_0 = skewed_0 - _S15;


    float _S17 = f_0.x;

#line 317
    float _S18 = f_0.y;

#line 317
    int2 v1_0;

#line 317
    if(_S17 > _S18)
    {

#line 317
        v1_0 = _S16 + int2(int(1), int(0));

#line 317
    }
    else
    {

#line 317
        v1_0 = _S16 + int2(int(0), int(1));

#line 317
    }
    int2 v2_0 = _S16 + int2(int(1), int(1));

    float w0_0 = 1.0f - max(_S17, _S18);
    float w1_0 = abs(_S17 - _S18);
    float _S19 = min(_S17, _S18);

#line 322
    int2 v0_0;

#line 322
    int2 v2_1;

    if(wrapPeriod_0 > int(0))
    {

#line 325
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;

        int2 _S20 = int2(ar_wrap_i_0(v1_0.x, wpX_0), ar_wrap_i_0(v1_0.y, wpY_0));
        int2 _S21 = int2(ar_wrap_i_0(v2_0.x, wpX_0), ar_wrap_i_0(v2_0.y, wpY_0));

#line 329
        v0_0 = int2(ar_wrap_i_0(_S16.x, wpX_0), ar_wrap_i_0(_S16.y, wpY_0));

#line 329
        v1_0 = _S20;

#line 329
        v2_1 = _S21;

#line 324
    }
    else
    {

#line 324
        v0_0 = _S16;

#line 324
        v2_1 = v2_0;

#line 324
    }

#line 332
    float3 h0_0 = ar_hash3_0(v0_0, seed_1);
    float3 h1_0 = ar_hash3_0(v1_0, seed_1);
    float3 h2_0 = ar_hash3_0(v2_1, seed_1);

    bool _S22 = rotFlags_0 == 2U;

#line 336
    uint r0_0;

#line 336
    if(_S22)
    {

#line 336
        r0_0 = uint(h0_0.z * 4.0f) & 3U;

#line 336
    }
    else
    {

#line 336
        if(rotFlags_0 == 1U)
        {

#line 336
            if((h0_0.z) > 0.5f)
            {

#line 336
                r0_0 = 1U;

#line 336
            }
            else
            {

#line 336
                r0_0 = 0U;

#line 336
            }

#line 336
        }
        else
        {

#line 336
            r0_0 = 0U;

#line 336
        }

#line 336
    }

#line 336
    uint r1_0;
    if(_S22)
    {

#line 337
        r1_0 = uint(h1_0.z * 4.0f) & 3U;

#line 337
    }
    else
    {

#line 337
        if(rotFlags_0 == 1U)
        {

#line 337
            if((h1_0.z) > 0.5f)
            {

#line 337
                r1_0 = 1U;

#line 337
            }
            else
            {

#line 337
                r1_0 = 0U;

#line 337
            }

#line 337
        }
        else
        {

#line 337
            r1_0 = 0U;

#line 337
        }

#line 337
    }

#line 337
    uint r2_0;
    if(_S22)
    {

#line 338
        r2_0 = uint(h2_0.z * 4.0f) & 3U;

#line 338
    }
    else
    {

#line 338
        if(rotFlags_0 == 1U)
        {

#line 338
            if((h2_0.z) > 0.5f)
            {

#line 338
                r2_0 = 1U;

#line 338
            }
            else
            {

#line 338
                r2_0 = 0U;

#line 338
            }

#line 338
        }
        else
        {

#line 338
            r2_0 = 0U;

#line 338
        }

#line 338
    }

    float2 uv0_0 = ar_rot_uv_0(uv_2, r0_0) + h0_0.xy;
    float2 uv1_0 = ar_rot_uv_0(uv_2, r1_0) + h1_0.xy;
    float2 uv2_0 = ar_rot_uv_0(uv_2, r2_0) + h2_0.xy;

    float4 a0_0 = ar_bilerp_tex_0(inTex0_0, uv0_0, srcW_0, srcH_0);
    float4 a1_0 = ar_bilerp_tex_0(inTex0_0, uv1_0, srcW_0, srcH_0);
    float4 a2_0 = ar_bilerp_tex_0(inTex0_0, uv2_0, srcW_0, srcH_0);

    float4 n0_0 = ar_bilerp_tex_0(inTex1_0, uv0_0, srcW_0, srcH_0);
    float4 n1_0 = ar_bilerp_tex_0(inTex1_0, uv1_0, srcW_0, srcH_0);
    float4 n2_0 = ar_bilerp_tex_0(inTex1_0, uv2_0, srcW_0, srcH_0);


    float _S23 = heightSharp_0 * 0.41999998688697815f;

#line 353
    float _S24 = n0_0.w;

#line 353
    float _S25 = max(w0_0 + _S23 * (_S24 - 0.5f), 0.00009999999747379f);
    float _S26 = n1_0.w;

#line 354
    float _S27 = max(w1_0 + _S23 * (_S26 - 0.5f), 0.00009999999747379f);
    float _S28 = n2_0.w;

#line 355
    float _S29 = max(_S19 + _S23 * (_S28 - 0.5f), 0.00009999999747379f);
    float p0_1 = _S25 * _S25 * _S25;
    float p1_1 = _S27 * _S27 * _S27;
    float p2_1 = _S29 * _S29 * _S29;
    float invSum_0 = 1.0f / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07f);
    float W0_0 = p0_1 * invSum_0;
    float W1_0 = p1_1 * invSum_0;
    float W2_0 = p2_1 * invSum_0;



    float invVar_0 = lerp(1.0f, min(1.0f / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869f)), 1.54999995231628418f), contrastAmt_0);

#line 377
    float2 nx0_0 = ar_rot_nxy_0(n0_0.xy * 2.0f - 1.0f, r0_0);
    float2 nx1_0 = ar_rot_nxy_0(n1_0.xy * 2.0f - 1.0f, r1_0);
    float2 nx2_0 = ar_rot_nxy_0(n2_0.xy * 2.0f - 1.0f, r2_0);



    float3 Nout_0 = normalize(W0_0 * normalize(float3(nx0_0, sqrt(max(1.0f - dot(nx0_0, nx0_0), 0.00999999977648258f)))) + W1_0 * normalize(float3(nx1_0, sqrt(max(1.0f - dot(nx1_0, nx1_0), 0.00999999977648258f)))) + W2_0 * normalize(float3(nx2_0, sqrt(max(1.0f - dot(nx2_0, nx2_0), 0.00999999977648258f)))));

    float aoOut_0 = clamp(W0_0 * n0_0.z + W1_0 * n1_0.z + W2_0 * n2_0.z, 0.0f, 1.0f);
    float hOut_0 = clamp(W0_0 * _S24 + W1_0 * _S26 + W2_0 * _S28, 0.0f, 1.0f);

    outTex0_0[gid_0.xy] = float4(linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(a0_0.xyz) + W1_0 * srgb_to_linear_0(a1_0.xyz) + W2_0 * srgb_to_linear_0(a2_0.xyz) - meanAlb_0) * invVar_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f))), clamp(meanRgh_0 + (W0_0 * a0_0.w + W1_0 * a1_0.w + W2_0 * a2_0.w - meanRgh_0) * invVar_0, 0.04500000178813934f, 0.98000001907348633f));
    outTex1_0[gid_0.xy] = float4(0.5f + 0.5f * Nout_0.x, 0.5f + 0.5f * Nout_0.y, aoOut_0, hOut_0);
    return;
}

