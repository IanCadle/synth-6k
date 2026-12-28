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


#line 240
int ar_wrap_i_0(int v_0, uint p_0)
{

    return v_0 - int(floor(float(v_0) / float(p_0))) * int(p_0);
}


#line 262
float3 ar_hash3_0(int2 cell_0, uint seed_0)
{

#line 263
    uint hx_0 = (uint(cell_0.x * 374761393L) ^ uint(cell_0.y * 668265263L)) ^ (seed_0 * 2246822519U);
    uint hx_1 = (hx_0 ^ (hx_0 >> 13U)) * 1274126177U;
    uint hy_0 = (hx_1 ^ (hx_1 >> 16U)) * 2246822519U;

    return float3(float(hx_1 & 65535U) / 6.5536e+04f, float(hy_0 & 65535U) / 6.5536e+04f, float(((hy_0 ^ (hy_0 >> 15U)) * 3266489917U) & 65535U) / 6.5536e+04f);
}


#line 311
float2 ar_hex_center_uv_0(int2 vUnwrapped_0, float hexScale_0)
{

#line 312
    float _S1 = float(vUnwrapped_0.y);

#line 312
    return float2(float(vUnwrapped_0.x) + 0.5f * _S1, _S1) / hexScale_0;
}


#line 274
float2 ar_rot_uv_0(float2 uv_0, uint rotMode_0)
{

#line 275
    if(rotMode_0 == 1U)
    {

#line 275
        return float2(1.0f - uv_0.x, 1.0f - uv_0.y);
    }

#line 276
    if(rotMode_0 == 2U)
    {

#line 276
        return float2(uv_0.y, 1.0f - uv_0.x);
    }

#line 277
    if(rotMode_0 == 3U)
    {

#line 277
        return float2(1.0f - uv_0.y, uv_0.x);
    }

#line 278
    return uv_0;
}


#line 246
float4 ar_bilerp_tex_0(Texture2D<float4 > tex_0, float2 uv_1, uint w_0, uint h_0)
{
    float2 p_1 = (uv_1 - floor(uv_1)) * float2(float(w_0), float(h_0)) - 0.5f;
    float2 _S2 = floor(p_1);

#line 249
    int2 _S3 = int2(_S2);
    float2 fr_0 = p_1 - _S2;
    int x0_0 = ar_wrap_i_0(_S3.x, w_0);
    int y0_0 = ar_wrap_i_0(_S3.y, h_0);
    int _S4 = x0_0 + 1L;

#line 253
    int x1_0;

#line 253
    if(_S4 >= int(w_0))
    {

#line 253
        x1_0 = int(0);

#line 253
    }
    else
    {

#line 253
        x1_0 = _S4;

#line 253
    }
    int _S5 = y0_0 + 1L;

#line 254
    int y1_0;

#line 254
    if(_S5 >= int(h_0))
    {

#line 254
        y1_0 = int(0);

#line 254
    }
    else
    {

#line 254
        y1_0 = _S5;

#line 254
    }

#line 259
    float4 _S6 = (float4)fr_0.x;

#line 259
    return lerp(lerp(tex_0.Load(int3(x0_0, y0_0, int(0))), tex_0.Load(int3(x1_0, y0_0, int(0))), _S6), lerp(tex_0.Load(int3(x0_0, y1_0, int(0))), tex_0.Load(int3(x1_0, y1_0, int(0))), _S6), (float4)fr_0.y);
}


#line 235 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_common.slang"
float3 srgb_to_linear_0(float3 s_in_0)
{

#line 236
    float3 s_0 = clamp(s_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_0 = pow(max((s_0 + 0.054999999701976776f) / 1.0549999475479126f, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(2.4000000953674316f, 2.4000000953674316f, 2.4000000953674316f));
    float3 lo_0 = s_0 / 12.920000076293945f;

#line 238
    float _S7;
    if((s_0.x) <= 0.040449999272823334f)
    {

#line 239
        _S7 = lo_0.x;

#line 239
    }
    else
    {

#line 239
        _S7 = hi_0.x;

#line 239
    }

#line 239
    float _S8;
    if((s_0.y) <= 0.040449999272823334f)
    {

#line 240
        _S8 = lo_0.y;

#line 240
    }
    else
    {

#line 240
        _S8 = hi_0.y;

#line 240
    }

#line 240
    float _S9;
    if((s_0.z) <= 0.040449999272823334f)
    {

#line 241
        _S9 = lo_0.z;

#line 241
    }
    else
    {

#line 241
        _S9 = hi_0.z;

#line 241
    }

#line 239
    return float3(_S7, _S8, _S9);
}


#line 226
float3 linear_to_srgb_0(float3 c_in_0)
{

#line 227
    float3 c_0 = clamp(c_in_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));
    float3 hi_1 = 1.0549999475479126f * pow(max(c_0, float3(1.00000001168609742e-07f, 1.00000001168609742e-07f, 1.00000001168609742e-07f)), float3(0.4166666567325592f, 0.4166666567325592f, 0.4166666567325592f)) - 0.054999999701976776f;
    float3 lo_1 = c_0 * 12.920000076293945f;

#line 229
    float _S10;
    if((c_0.x) <= 0.0031308000907301903f)
    {

#line 230
        _S10 = lo_1.x;

#line 230
    }
    else
    {

#line 230
        _S10 = hi_1.x;

#line 230
    }

#line 230
    float _S11;
    if((c_0.y) <= 0.0031308000907301903f)
    {

#line 231
        _S11 = lo_1.y;

#line 231
    }
    else
    {

#line 231
        _S11 = hi_1.y;

#line 231
    }

#line 231
    float _S12;
    if((c_0.z) <= 0.0031308000907301903f)
    {

#line 232
        _S12 = lo_1.z;

#line 232
    }
    else
    {

#line 232
        _S12 = hi_1.z;

#line 232
    }

#line 230
    return float3(_S10, _S11, _S12);
}


#line 302 "C:/Users/ianca/Desktop/Synth-6k/shaders/s6k/s6k_runtime_living.slang"
float3 ar_covariant_normal_gl_0(float2 rawNxy_0, float nr_0, float2 col0_0, float2 col1_0)
{

#line 303
    float2 nxy_0 = (rawNxy_0 * 2.0f - 1.0f) * nr_0;

    float2 g_gl_0 = nxy_0 / max(sqrt(max(1.0f - dot(nxy_0, nxy_0), 0.0099999997764825821f)), 0.15000000596046448f);
    float2 g_vdown_0 = float2(g_gl_0.x, - g_gl_0.y);

    return normalize(float3(dot(col0_0, g_vdown_0), - dot(col1_0, g_vdown_0), 1.0f));
}


#line 281
float2 ar_rot_nxy_0(float2 nxy_1, uint rotMode_1)
{

#line 282
    if(rotMode_1 == 1U)
    {

#line 282
        return float2(- nxy_1.x, - nxy_1.y);
    }

#line 283
    if(rotMode_1 == 2U)
    {

#line 283
        return float2(nxy_1.y, - nxy_1.x);
    }

#line 284
    if(rotMode_1 == 3U)
    {

#line 284
        return float2(- nxy_1.y, nxy_1.x);
    }

#line 285
    return nxy_1;
}


#line 317
[numthreads(8, 8, 1)]
void cs_antirepeat_blend(uint3 gid_0 : SV_DispatchThreadID)
{

#line 318
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0f));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0f));

#line 319
    bool _S13;
    if((gid_0.x) >= outW_0)
    {

#line 320
        _S13 = true;

#line 320
    }
    else
    {

#line 320
        _S13 = (gid_0.y) >= outH_0;

#line 320
    }

#line 320
    if(_S13)
    {

#line 320
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0f));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0f));
    float _S14 = max(u_live_0.p1_0.x, 0.25f);
    uint seed_1 = uint(max(u_live_0.p1_0.y, 0.0f));
    float2 tileOff_0 = u_live_0.p1_0.zw;
    float3 meanAlb_0 = u_live_0.p2_0.xyz;
    float contrastAmt_0 = clamp(u_live_0.p2_0.w, 0.0f, 1.0f);
    float meanRgh_0 = clamp(u_live_0.p3_0.x, 0.045000001788139343f, 0.98000001907348633f);
    uint rotFlags_0 = uint(max(u_live_0.p3_0.y, 0.0f));
    int wrapPeriod_0 = int(round(max(u_live_0.p3_0.z, 0.0f)));
    float heightSharp_0 = clamp(u_live_0.p3_0.w, 0.0f, 1.0f);

#line 332
    float uvRepeat_0;
    if((u_live_0.p4_0.x) > 9.9999997473787516e-05f)
    {

#line 333
        uvRepeat_0 = u_live_0.p4_0.x;

#line 333
    }
    else
    {

#line 333
        uvRepeat_0 = 1.0f;

#line 333
    }

#line 333
    float nr_1;
    if((u_live_0.p4_0.y) > 0.0f)
    {

#line 334
        nr_1 = clamp(u_live_0.p4_0.y, 0.05000000074505806f, 1.0f);

#line 334
    }
    else
    {

#line 334
        nr_1 = 1.0f;

#line 334
    }
    bool linearAlb_0 = (u_live_0.p4_0.w) >= 0.5f;

    float2 uv_2 = (float2(gid_0.xy) + 0.5f) / float2(float(outW_0), float(outH_0)) * uvRepeat_0 + tileOff_0;



    float2 p_2 = uv_2 * _S14;
    float _S15 = p_2.y;

#line 342
    float2 skewed_0 = float2(p_2.x - 0.5f * _S15, _S15);
    float2 _S16 = floor(skewed_0);

#line 343
    int2 _S17 = int2(_S16);
    float2 f_0 = skewed_0 - _S16;


    float _S18 = f_0.x;

#line 347
    float _S19 = f_0.y;

#line 347
    int2 v1_u_0;

#line 347
    if(_S18 > _S19)
    {

#line 347
        v1_u_0 = _S17 + int2(1L, int(0));

#line 347
    }
    else
    {

#line 347
        v1_u_0 = _S17 + int2(int(0), 1L);

#line 347
    }
    int2 v2_u_0 = _S17 + int2(1L, 1L);

    float w0_0 = 1.0f - max(_S18, _S19);
    float w1_0 = abs(_S18 - _S19);
    float _S20 = min(_S18, _S19);

#line 352
    int2 v0_0;

#line 352
    int2 v1_0;

#line 352
    int2 v2_0;

#line 357
    if(wrapPeriod_0 > int(0))
    {

#line 358
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;

        int2 _S21 = int2(ar_wrap_i_0(v1_u_0.x, wpX_0), ar_wrap_i_0(v1_u_0.y, wpY_0));
        int2 _S22 = int2(ar_wrap_i_0(v2_u_0.x, wpX_0), ar_wrap_i_0(v2_u_0.y, wpY_0));

#line 362
        v0_0 = int2(ar_wrap_i_0(_S17.x, wpX_0), ar_wrap_i_0(_S17.y, wpY_0));

#line 362
        v1_0 = _S21;

#line 362
        v2_0 = _S22;

#line 357
    }
    else
    {

#line 357
        v0_0 = _S17;

#line 357
        v1_0 = v1_u_0;

#line 357
        v2_0 = v2_u_0;

#line 357
    }

#line 365
    float3 h0_0 = ar_hash3_0(v0_0, seed_1);
    float3 h1_0 = ar_hash3_0(v1_0, seed_1);
    float3 h2_0 = ar_hash3_0(v2_0, seed_1);

    bool isFree_0 = rotFlags_0 == 3U;
    bool _S23 = rotFlags_0 == 2U;

#line 370
    uint r0_0;

#line 370
    if(_S23)
    {

#line 370
        r0_0 = uint(h0_0.z * 4.0f) & 3U;

#line 370
    }
    else
    {

#line 370
        if(rotFlags_0 == 1U)
        {

#line 370
            if((h0_0.z) > 0.5f)
            {

#line 370
                r0_0 = 1U;

#line 370
            }
            else
            {

#line 370
                r0_0 = 0U;

#line 370
            }

#line 370
        }
        else
        {

#line 370
            r0_0 = 0U;

#line 370
        }

#line 370
    }

#line 370
    uint r1_0;
    if(_S23)
    {

#line 371
        r1_0 = uint(h1_0.z * 4.0f) & 3U;

#line 371
    }
    else
    {

#line 371
        if(rotFlags_0 == 1U)
        {

#line 371
            if((h1_0.z) > 0.5f)
            {

#line 371
                r1_0 = 1U;

#line 371
            }
            else
            {

#line 371
                r1_0 = 0U;

#line 371
            }

#line 371
        }
        else
        {

#line 371
            r1_0 = 0U;

#line 371
        }

#line 371
    }

#line 371
    uint r2_0;
    if(_S23)
    {

#line 372
        r2_0 = uint(h2_0.z * 4.0f) & 3U;

#line 372
    }
    else
    {

#line 372
        if(rotFlags_0 == 1U)
        {

#line 372
            if((h2_0.z) > 0.5f)
            {

#line 372
                r2_0 = 1U;

#line 372
            }
            else
            {

#line 372
                r2_0 = 0U;

#line 372
            }

#line 372
        }
        else
        {

#line 372
            r2_0 = 0U;

#line 372
        }

#line 372
    }

#line 372
    float c0_0;

#line 372
    float s0a_0;

#line 372
    float c1_0;

#line 372
    float s1a_0;

#line 372
    float c2_0;

#line 372
    float s2a_0;

#line 372
    float2 uv0_0;

#line 372
    float2 uv1_0;

#line 372
    float2 uv2_0;



    if(isFree_0)
    {

#line 377
        float a0f_0 = h0_0.z * 6.2831854820251465f;
        float a1f_0 = h1_0.z * 6.2831854820251465f;
        float a2f_0 = h2_0.z * 6.2831854820251465f;
        float c0_1 = cos(a0f_0);

#line 380
        float s0a_1 = sin(a0f_0);
        float c1_1 = cos(a1f_0);

#line 381
        float s1a_1 = sin(a1f_0);
        float c2_1 = cos(a2f_0);

#line 382
        float s2a_1 = sin(a2f_0);
        float2 d0_0 = uv_2 - ar_hex_center_uv_0(_S17, _S14);
        float2 d1_0 = uv_2 - ar_hex_center_uv_0(v1_u_0, _S14);
        float2 d2_0 = uv_2 - ar_hex_center_uv_0(v2_u_0, _S14);
        float _S24 = d0_0.x;

#line 386
        float _S25 = d0_0.y;
        float _S26 = d1_0.x;

#line 387
        float _S27 = d1_0.y;

#line 387
        float2 _S28 = float2(c1_1 * _S26 + s1a_1 * _S27, - s1a_1 * _S26 + c1_1 * _S27) + h1_0.xy;
        float _S29 = d2_0.x;

#line 388
        float _S30 = d2_0.y;

#line 388
        float2 _S31 = float2(c2_1 * _S29 + s2a_1 * _S30, - s2a_1 * _S29 + c2_1 * _S30) + h2_0.xy;

#line 388
        uv0_0 = float2(c0_1 * _S24 + s0a_1 * _S25, - s0a_1 * _S24 + c0_1 * _S25) + h0_0.xy;

#line 388
        uv1_0 = _S28;

#line 388
        uv2_0 = _S31;

#line 388
        c0_0 = c0_1;

#line 388
        s0a_0 = s0a_1;

#line 388
        c1_0 = c1_1;

#line 388
        s1a_0 = s1a_1;

#line 388
        c2_0 = c2_1;

#line 388
        s2a_0 = s2a_1;

#line 376
    }
    else
    {

#line 391
        float2 _S32 = ar_rot_uv_0(uv_2, r1_0) + h1_0.xy;
        float2 _S33 = ar_rot_uv_0(uv_2, r2_0) + h2_0.xy;

#line 392
        uv0_0 = ar_rot_uv_0(uv_2, r0_0) + h0_0.xy;

#line 392
        uv1_0 = _S32;

#line 392
        uv2_0 = _S33;

#line 392
        c0_0 = 1.0f;

#line 392
        s0a_0 = 0.0f;

#line 392
        c1_0 = 1.0f;

#line 392
        s1a_0 = 0.0f;

#line 392
        c2_0 = 1.0f;

#line 392
        s2a_0 = 0.0f;

#line 376
    }

#line 395
    float4 a0_0 = ar_bilerp_tex_0(inTex0_0, uv0_0, srcW_0, srcH_0);
    float4 a1_0 = ar_bilerp_tex_0(inTex0_0, uv1_0, srcW_0, srcH_0);
    float4 a2_0 = ar_bilerp_tex_0(inTex0_0, uv2_0, srcW_0, srcH_0);

    float4 n0_0 = ar_bilerp_tex_0(inTex1_0, uv0_0, srcW_0, srcH_0);
    float4 n1_0 = ar_bilerp_tex_0(inTex1_0, uv1_0, srcW_0, srcH_0);
    float4 n2_0 = ar_bilerp_tex_0(inTex1_0, uv2_0, srcW_0, srcH_0);


    float _S34 = heightSharp_0 * 0.41999998688697815f;

#line 404
    float _S35 = n0_0.w;

#line 404
    float _S36 = max(w0_0 + _S34 * (_S35 - 0.5f), 9.9999997473787516e-05f);
    float _S37 = n1_0.w;

#line 405
    float _S38 = max(w1_0 + _S34 * (_S37 - 0.5f), 9.9999997473787516e-05f);
    float _S39 = n2_0.w;

#line 406
    float _S40 = max(_S20 + _S34 * (_S39 - 0.5f), 9.9999997473787516e-05f);
    float p0_1 = _S36 * _S36 * _S36;
    float p1_1 = _S38 * _S38 * _S38;
    float p2_1 = _S40 * _S40 * _S40;
    float invSum_0 = 1.0f / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07f);
    float W0_0 = p0_1 * invSum_0;
    float W1_0 = p1_1 * invSum_0;
    float W2_0 = p2_1 * invSum_0;



    float invVar_0 = lerp(1.0f, min(1.0f / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869f)), 1.5499999523162842f), contrastAmt_0);

#line 417
    float3 albOut_0;


    if(linearAlb_0)
    {

#line 420
        albOut_0 = clamp(meanAlb_0 + (W0_0 * a0_0.xyz + W1_0 * a1_0.xyz + W2_0 * a2_0.xyz - meanAlb_0) * invVar_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));

#line 420
    }
    else
    {

#line 420
        albOut_0 = linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(a0_0.xyz) + W1_0 * srgb_to_linear_0(a1_0.xyz) + W2_0 * srgb_to_linear_0(a2_0.xyz) - meanAlb_0) * invVar_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f)));

#line 420
    }

#line 433
    float rghOut_0 = clamp(meanRgh_0 + (W0_0 * a0_0.w + W1_0 * a1_0.w + W2_0 * a2_0.w - meanRgh_0) * invVar_0, 0.045000001788139343f, 0.98000001907348633f);

#line 433
    float3 N0_0;

#line 433
    float3 N1_0;

#line 433
    float3 N2_0;


    if(isFree_0)
    {
        float3 _S41 = ar_covariant_normal_gl_0(n1_0.xy, nr_1, float2(c1_0, - s1a_0), float2(s1a_0, c1_0));
        float3 _S42 = ar_covariant_normal_gl_0(n2_0.xy, nr_1, float2(c2_0, - s2a_0), float2(s2a_0, c2_0));

#line 439
        N0_0 = ar_covariant_normal_gl_0(n0_0.xy, nr_1, float2(c0_0, - s0a_0), float2(s0a_0, c0_0));

#line 439
        N1_0 = _S41;

#line 439
        N2_0 = _S42;

#line 436
    }
    else
    {


        float2 nx0_0 = ar_rot_nxy_0((n0_0.xy * 2.0f - 1.0f) * nr_1, r0_0);
        float2 nx1_0 = ar_rot_nxy_0((n1_0.xy * 2.0f - 1.0f) * nr_1, r1_0);
        float2 nx2_0 = ar_rot_nxy_0((n2_0.xy * 2.0f - 1.0f) * nr_1, r2_0);

        float3 _S43 = normalize(float3(nx1_0, sqrt(max(1.0f - dot(nx1_0, nx1_0), 0.0099999997764825821f))));
        float3 _S44 = normalize(float3(nx2_0, sqrt(max(1.0f - dot(nx2_0, nx2_0), 0.0099999997764825821f))));

#line 446
        N0_0 = normalize(float3(nx0_0, sqrt(max(1.0f - dot(nx0_0, nx0_0), 0.0099999997764825821f))));

#line 446
        N1_0 = _S43;

#line 446
        N2_0 = _S44;

#line 436
    }

#line 448
    float3 Nout_0 = normalize(W0_0 * N0_0 + W1_0 * N1_0 + W2_0 * N2_0);

#line 448
    float2 nEnc_0;
    if(nr_1 < 0.99989998340606689f)
    {

#line 449
        nEnc_0 = clamp(Nout_0.xy / nr_1, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));

#line 449
    }
    else
    {

#line 449
        nEnc_0 = Nout_0.xy;

#line 449
    }

    float aoOut_0 = clamp(W0_0 * n0_0.z + W1_0 * n1_0.z + W2_0 * n2_0.z, 0.0f, 1.0f);
    float hOut_0 = clamp(W0_0 * _S35 + W1_0 * _S37 + W2_0 * _S39, 0.0f, 1.0f);

    outTex0_0[gid_0.xy] = float4(albOut_0, rghOut_0);
    outTex1_0[gid_0.xy] = float4(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, aoOut_0, hOut_0);
    return;
}

