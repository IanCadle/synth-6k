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

Texture2D<float4 > flowTex_0 : register(t2);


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


#line 246
float4 ar_bilerp_tex_0(Texture2D<float4 > tex_0, float2 uv_0, uint w_0, uint h_0)
{
    float2 p_1 = (uv_0 - floor(uv_0)) * float2(float(w_0), float(h_0)) - 0.5f;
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


#line 293
float ar_sample_flow_alpha_0(Texture2D<float4 > fTex_0, float2 uvFlow_0, uint fw_0, uint fh_0)
{
    float2 t_0 = ar_bilerp_tex_0(fTex_0, uvFlow_0, fw_0, fh_0).xy * 2.0f - 1.0f;
    if((dot(t_0, t_0)) < 9.99999997475242708e-07f)
    {

#line 296
        return 0.0f;
    }

#line 297
    return atan2(t_0.y, t_0.x);
}


#line 288
float ar_angle_diff_0(float a_0, float b_0)
{

#line 289
    float d_0 = a_0 - b_0;
    return atan2(sin(d_0), cos(d_0));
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


#line 466
[numthreads(8, 8, 1)]
void cs_antirepeat_flow(uint3 gid_0 : SV_DispatchThreadID)
{

#line 467
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0f));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0f));

#line 468
    bool useFlow_0;
    if((gid_0.x) >= outW_0)
    {

#line 469
        useFlow_0 = true;

#line 469
    }
    else
    {

#line 469
        useFlow_0 = (gid_0.y) >= outH_0;

#line 469
    }

#line 469
    if(useFlow_0)
    {

#line 469
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0f));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0f));
    float _S13 = max(u_live_0.p1_0.x, 0.25f);
    uint seed_1 = uint(max(u_live_0.p1_0.y, 0.0f));
    float2 tileOff_0 = u_live_0.p1_0.zw;
    float3 meanAlb_0 = u_live_0.p2_0.xyz;
    float contrastAmt_0 = clamp(u_live_0.p2_0.w, 0.0f, 1.0f);
    float meanRgh_0 = clamp(u_live_0.p3_0.x, 0.045000001788139343f, 0.98000001907348633f);
    uint rotFlags_0 = uint(max(u_live_0.p3_0.y, 0.0f));
    int wrapPeriod_0 = int(round(max(u_live_0.p3_0.z, 0.0f)));
    float heightSharp_0 = clamp(u_live_0.p3_0.w, 0.0f, 1.0f);

#line 481
    float uvRepeat_0;
    if((u_live_0.p4_0.x) > 9.9999997473787516e-05f)
    {

#line 482
        uvRepeat_0 = u_live_0.p4_0.x;

#line 482
    }
    else
    {

#line 482
        uvRepeat_0 = 1.0f;

#line 482
    }

#line 482
    float nr_1;
    if((u_live_0.p4_0.y) > 0.0f)
    {

#line 483
        nr_1 = clamp(u_live_0.p4_0.y, 0.05000000074505806f, 1.0f);

#line 483
    }
    else
    {

#line 483
        nr_1 = 1.0f;

#line 483
    }
    float flowStrength_0 = u_live_0.p4_0.z;
    bool linearAlb_0 = (u_live_0.p4_0.w) >= 0.5f;
    uint flowW_0 = uint(max(u_live_0.p5_0.x, 1.0f));
    uint flowH_0 = uint(max(u_live_0.p5_0.y, 1.0f));

    float _S14 = float(outW_0);

#line 489
    float _S15 = float(outH_0);

#line 489
    float2 uv_1 = (float2(gid_0.xy) + 0.5f) / float2(_S14, _S15) * uvRepeat_0 + tileOff_0;

    float2 p_2 = uv_1 * _S13;
    float _S16 = p_2.y;

#line 492
    float2 skewed_0 = float2(p_2.x - 0.5f * _S16, _S16);
    float2 _S17 = floor(skewed_0);

#line 493
    int2 _S18 = int2(_S17);
    float2 f_0 = skewed_0 - _S17;


    float _S19 = f_0.x;

#line 497
    float _S20 = f_0.y;

#line 497
    int2 v1_u_0;

#line 497
    if(_S19 > _S20)
    {

#line 497
        v1_u_0 = _S18 + int2(1L, int(0));

#line 497
    }
    else
    {

#line 497
        v1_u_0 = _S18 + int2(int(0), 1L);

#line 497
    }
    int2 v2_u_0 = _S18 + int2(1L, 1L);

    float w0_0 = 1.0f - max(_S19, _S20);
    float w1_0 = abs(_S19 - _S20);
    float _S21 = min(_S19, _S20);

#line 502
    int2 v0_0;

#line 502
    int2 v1_0;

#line 502
    int2 v2_0;

#line 507
    if(wrapPeriod_0 > int(0))
    {

#line 508
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;

        int2 _S22 = int2(ar_wrap_i_0(v1_u_0.x, wpX_0), ar_wrap_i_0(v1_u_0.y, wpY_0));
        int2 _S23 = int2(ar_wrap_i_0(v2_u_0.x, wpX_0), ar_wrap_i_0(v2_u_0.y, wpY_0));

#line 512
        v0_0 = int2(ar_wrap_i_0(_S18.x, wpX_0), ar_wrap_i_0(_S18.y, wpY_0));

#line 512
        v1_0 = _S22;

#line 512
        v2_0 = _S23;

#line 507
    }
    else
    {

#line 507
        v0_0 = _S18;

#line 507
        v1_0 = v1_u_0;

#line 507
        v2_0 = v2_u_0;

#line 507
    }

#line 515
    float3 h0_0 = ar_hash3_0(v0_0, seed_1);
    float3 h1_0 = ar_hash3_0(v1_0, seed_1);
    float3 h2_0 = ar_hash3_0(v2_0, seed_1);

    float2 d0_0 = uv_1 - ar_hex_center_uv_0(_S18, _S13);
    float2 d1_0 = uv_1 - ar_hex_center_uv_0(v1_u_0, _S13);
    float2 d2_0 = uv_1 - ar_hex_center_uv_0(v2_u_0, _S13);

    bool _S24 = rotFlags_0 == 4U;

#line 523
    if(_S24)
    {

#line 523
        useFlow_0 = true;

#line 523
    }
    else
    {

#line 523
        useFlow_0 = rotFlags_0 == 5U;

#line 523
    }



    if(useFlow_0)
    {

#line 527
        useFlow_0 = (abs(flowStrength_0)) > 9.99999997475242708e-07f;

#line 527
    }
    else
    {

#line 527
        useFlow_0 = false;

#line 527
    }

#line 527
    float psi_0;

#line 527
    float dpsi_du_0;

#line 527
    float dpsi_dv_0;

#line 527
    if(useFlow_0)
    {

#line 528
        float2 uvFlow_1 = uv_1 / uvRepeat_0;
        float epsU_0 = 0.5f / _S14;
        float epsV_0 = 0.5f / _S15;

        float2 _S25 = float2(epsU_0, 0.0f);

        float2 _S26 = float2(0.0f, epsV_0);


        float _S27 = ar_angle_diff_0(ar_sample_flow_alpha_0(flowTex_0, uvFlow_1 + _S25, flowW_0, flowH_0), ar_sample_flow_alpha_0(flowTex_0, uvFlow_1 - _S25, flowW_0, flowH_0)) / (2.0f * epsU_0 * uvRepeat_0) * flowStrength_0;
        float _S28 = ar_angle_diff_0(ar_sample_flow_alpha_0(flowTex_0, uvFlow_1 + _S26, flowW_0, flowH_0), ar_sample_flow_alpha_0(flowTex_0, uvFlow_1 - _S26, flowW_0, flowH_0)) / (2.0f * epsV_0 * uvRepeat_0) * flowStrength_0;

#line 538
        psi_0 = ar_sample_flow_alpha_0(flowTex_0, uvFlow_1, flowW_0, flowH_0) * flowStrength_0;

#line 538
        dpsi_du_0 = _S27;

#line 538
        dpsi_dv_0 = _S28;

#line 527
    }
    else
    {

#line 527
        psi_0 = 0.0f;

#line 527
        dpsi_du_0 = 0.0f;

#line 527
        dpsi_dv_0 = 0.0f;

#line 527
    }

#line 527
    float phi0_0;

#line 527
    float phi1_0;

#line 527
    float phi2_0;

#line 542
    if(rotFlags_0 == 1U)
    {

#line 543
        if((h0_0.z) > 0.5f)
        {

#line 543
            uvRepeat_0 = 3.1415927410125732f;

#line 543
        }
        else
        {

#line 543
            uvRepeat_0 = 0.0f;

#line 543
        }
        if((h1_0.z) > 0.5f)
        {

#line 544
            psi_0 = 3.1415927410125732f;

#line 544
        }
        else
        {

#line 544
            psi_0 = 0.0f;

#line 544
        }
        if((h2_0.z) > 0.5f)
        {

#line 545
            phi0_0 = 3.1415927410125732f;

#line 545
        }
        else
        {

#line 545
            phi0_0 = 0.0f;

#line 545
        }

#line 545
        float _S29 = phi0_0;

#line 545
        phi0_0 = uvRepeat_0;

#line 545
        phi1_0 = psi_0;

#line 545
        phi2_0 = _S29;

#line 542
    }
    else
    {

        if(rotFlags_0 == 2U)
        {
            float _S30 = float(uint(h1_0.z * 4.0f) & 3U) * 1.5707963705062866f;
            float _S31 = float(uint(h2_0.z * 4.0f) & 3U) * 1.5707963705062866f;

#line 549
            phi0_0 = float(uint(h0_0.z * 4.0f) & 3U) * 1.5707963705062866f;

#line 549
            phi1_0 = _S30;

#line 549
            phi2_0 = _S31;

#line 546
        }
        else
        {

            if(rotFlags_0 == 3U)
            {
                float _S32 = h1_0.z * 6.2831854820251465f;
                float _S33 = h2_0.z * 6.2831854820251465f;

#line 553
                phi0_0 = h0_0.z * 6.2831854820251465f;

#line 553
                phi1_0 = _S32;

#line 553
                phi2_0 = _S33;

#line 550
            }
            else
            {

                if(_S24)
                {

#line 554
                    phi0_0 = psi_0;

#line 554
                    phi1_0 = psi_0;

#line 554
                    phi2_0 = psi_0;

#line 554
                }
                else
                {

                    if(rotFlags_0 == 5U)
                    {

#line 559
                        if((h0_0.z) > 0.5f)
                        {

#line 559
                            uvRepeat_0 = 3.1415927410125732f;

#line 559
                        }
                        else
                        {

#line 559
                            uvRepeat_0 = 0.0f;

#line 559
                        }

#line 559
                        float _S34 = psi_0 + uvRepeat_0;
                        if((h1_0.z) > 0.5f)
                        {

#line 560
                            uvRepeat_0 = 3.1415927410125732f;

#line 560
                        }
                        else
                        {

#line 560
                            uvRepeat_0 = 0.0f;

#line 560
                        }

#line 560
                        float _S35 = psi_0 + uvRepeat_0;
                        if((h2_0.z) > 0.5f)
                        {

#line 561
                            uvRepeat_0 = 3.1415927410125732f;

#line 561
                        }
                        else
                        {

#line 561
                            uvRepeat_0 = 0.0f;

#line 561
                        }

#line 561
                        float _S36 = psi_0 + uvRepeat_0;

#line 561
                        phi0_0 = _S34;

#line 561
                        phi1_0 = _S35;

#line 561
                        phi2_0 = _S36;

#line 558
                    }
                    else
                    {

#line 558
                        phi0_0 = 0.0f;

#line 558
                        phi1_0 = 0.0f;

#line 558
                        phi2_0 = 0.0f;

#line 558
                    }

#line 554
                }

#line 550
            }

#line 546
        }

#line 542
    }

#line 564
    float c0_0 = cos(phi0_0);

#line 564
    float s0a_0 = sin(phi0_0);
    float c1_0 = cos(phi1_0);

#line 565
    float s1a_0 = sin(phi1_0);
    float c2_0 = cos(phi2_0);

#line 566
    float s2a_0 = sin(phi2_0);

    float _S37 = d0_0.x;

#line 568
    float _S38 = d0_0.y;

#line 568
    float _S39 = c0_0 * _S37 + s0a_0 * _S38;

#line 568
    float _S40 = - s0a_0;

#line 568
    float _S41 = _S40 * _S37 + c0_0 * _S38;
    float _S42 = d1_0.x;

#line 569
    float _S43 = d1_0.y;

#line 569
    float _S44 = c1_0 * _S42 + s1a_0 * _S43;

#line 569
    float _S45 = - s1a_0;

#line 569
    float _S46 = _S45 * _S42 + c1_0 * _S43;
    float _S47 = d2_0.x;

#line 570
    float _S48 = d2_0.y;

#line 570
    float _S49 = c2_0 * _S47 + s2a_0 * _S48;

#line 570
    float _S50 = - s2a_0;

#line 570
    float _S51 = _S50 * _S47 + c2_0 * _S48;

    float2 uv0_0 = float2(_S39, _S41) + h0_0.xy;
    float2 uv1_0 = float2(_S44, _S46) + h1_0.xy;
    float2 uv2_0 = float2(_S49, _S51) + h2_0.xy;



    float2 dRot0_0 = float2(_S41, - _S39);
    float2 dRot1_0 = float2(_S46, - _S44);
    float2 dRot2_0 = float2(_S51, - _S49);

    float2 j0c0_0 = float2(c0_0, _S40) + dRot0_0 * dpsi_du_0;
    float2 j0c1_0 = float2(s0a_0, c0_0) + dRot0_0 * dpsi_dv_0;
    float2 j1c0_0 = float2(c1_0, _S45) + dRot1_0 * dpsi_du_0;
    float2 j1c1_0 = float2(s1a_0, c1_0) + dRot1_0 * dpsi_dv_0;
    float2 j2c0_0 = float2(c2_0, _S50) + dRot2_0 * dpsi_du_0;
    float2 j2c1_0 = float2(s2a_0, c2_0) + dRot2_0 * dpsi_dv_0;

    float4 a0_0 = ar_bilerp_tex_0(inTex0_0, uv0_0, srcW_0, srcH_0);
    float4 a1_0 = ar_bilerp_tex_0(inTex0_0, uv1_0, srcW_0, srcH_0);
    float4 a2_0 = ar_bilerp_tex_0(inTex0_0, uv2_0, srcW_0, srcH_0);

    float4 n0_0 = ar_bilerp_tex_0(inTex1_0, uv0_0, srcW_0, srcH_0);
    float4 n1_0 = ar_bilerp_tex_0(inTex1_0, uv1_0, srcW_0, srcH_0);
    float4 n2_0 = ar_bilerp_tex_0(inTex1_0, uv2_0, srcW_0, srcH_0);

    float _S52 = heightSharp_0 * 0.41999998688697815f;

#line 597
    float _S53 = n0_0.w;

#line 597
    float _S54 = max(w0_0 + _S52 * (_S53 - 0.5f), 9.9999997473787516e-05f);
    float _S55 = n1_0.w;

#line 598
    float _S56 = max(w1_0 + _S52 * (_S55 - 0.5f), 9.9999997473787516e-05f);
    float _S57 = n2_0.w;

#line 599
    float _S58 = max(_S21 + _S52 * (_S57 - 0.5f), 9.9999997473787516e-05f);
    float p0_1 = _S54 * _S54 * _S54;
    float p1_1 = _S56 * _S56 * _S56;
    float p2_1 = _S58 * _S58 * _S58;
    float invSum_0 = 1.0f / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07f);
    float W0_0 = p0_1 * invSum_0;
    float W1_0 = p1_1 * invSum_0;
    float W2_0 = p2_1 * invSum_0;


    float invVar_0 = lerp(1.0f, min(1.0f / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869f)), 1.5499999523162842f), contrastAmt_0);

#line 609
    float3 albOut_0;


    if(linearAlb_0)
    {

#line 612
        albOut_0 = clamp(meanAlb_0 + (W0_0 * a0_0.xyz + W1_0 * a1_0.xyz + W2_0 * a2_0.xyz - meanAlb_0) * invVar_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f));

#line 612
    }
    else
    {

#line 612
        albOut_0 = linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(a0_0.xyz) + W1_0 * srgb_to_linear_0(a1_0.xyz) + W2_0 * srgb_to_linear_0(a2_0.xyz) - meanAlb_0) * invVar_0, float3(0.0f, 0.0f, 0.0f), float3(1.0f, 1.0f, 1.0f)));

#line 612
    }

#line 625
    float rghOut_0 = clamp(meanRgh_0 + (W0_0 * a0_0.w + W1_0 * a1_0.w + W2_0 * a2_0.w - meanRgh_0) * invVar_0, 0.045000001788139343f, 0.98000001907348633f);

#line 630
    float3 Nout_0 = normalize(W0_0 * ar_covariant_normal_gl_0(n0_0.xy, nr_1, j0c0_0, j0c1_0) + W1_0 * ar_covariant_normal_gl_0(n1_0.xy, nr_1, j1c0_0, j1c1_0) + W2_0 * ar_covariant_normal_gl_0(n2_0.xy, nr_1, j2c0_0, j2c1_0));

#line 630
    float2 nEnc_0;
    if(nr_1 < 0.99989998340606689f)
    {

#line 631
        nEnc_0 = clamp(Nout_0.xy / nr_1, float2(-1.0f, -1.0f), float2(1.0f, 1.0f));

#line 631
    }
    else
    {

#line 631
        nEnc_0 = Nout_0.xy;

#line 631
    }

    float aoOut_0 = clamp(W0_0 * n0_0.z + W1_0 * n1_0.z + W2_0 * n2_0.z, 0.0f, 1.0f);
    float hOut_0 = clamp(W0_0 * _S53 + W1_0 * _S55 + W2_0 * _S57, 0.0f, 1.0f);

    outTex0_0[gid_0.xy] = float4(albOut_0, rghOut_0);
    outTex1_0[gid_0.xy] = float4(0.5f + 0.5f * nEnc_0.x, 0.5f + 0.5f * nEnc_0.y, aoOut_0, hOut_0);
    return;
}

