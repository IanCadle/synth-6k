#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;

#line 87 0
struct S6kLivingUniform_0
{
    vec4 p0_0;
    vec4 p1_0;
    vec4 p2_0;
    vec4 p3_0;
    vec4 p4_0;
    vec4 p5_0;
    vec4 p6_0;
    vec4 p7_0;
};


#line 98
layout(binding = 0)
layout(std140) uniform block_S6kLivingUniform_0
{
    vec4 p0_0;
    vec4 p1_0;
    vec4 p2_0;
    vec4 p3_0;
    vec4 p4_0;
    vec4 p5_0;
    vec4 p6_0;
    vec4 p7_0;
}u_live_0;

#line 103
layout(binding = 5)
uniform texture2D flowTex_0;


#line 99
layout(binding = 1)
uniform texture2D inTex0_0;


#line 100
layout(binding = 2)
uniform texture2D inTex1_0;


#line 101
layout(rgba8)
writeonly
layout(binding = 3)
uniform image2D outTex0_0;


#line 102
layout(rgba8)
writeonly
layout(binding = 4)
uniform image2D outTex1_0;


#line 240
int ar_wrap_i_0(int v_0, uint p_0)
{

    return v_0 - int(floor(float(v_0) / float(p_0))) * int(p_0);
}


#line 262
vec3 ar_hash3_0(ivec2 cell_0, uint seed_0)
{

#line 263
    uint hx_0 = (uint(cell_0.x * 374761393) ^ uint(cell_0.y * 668265263)) ^ (seed_0 * 2246822519U);
    uint hx_1 = (hx_0 ^ (hx_0 >> 13U)) * 1274126177U;
    uint hy_0 = (hx_1 ^ (hx_1 >> 16U)) * 2246822519U;

    return vec3(float(hx_1 & 65535U) / 6.5536e+04, float(hy_0 & 65535U) / 6.5536e+04, float(((hy_0 ^ (hy_0 >> 15U)) * 3266489917U) & 65535U) / 6.5536e+04);
}


#line 311
vec2 ar_hex_center_uv_0(ivec2 vUnwrapped_0, float hexScale_0)
{

#line 312
    float _S1 = float(vUnwrapped_0.y);

#line 312
    return vec2(float(vUnwrapped_0.x) + 0.5 * _S1, _S1) / hexScale_0;
}


#line 288
float ar_angle_diff_0(float a_0, float b_0)
{

#line 289
    float d_0 = a_0 - b_0;
    return (atan((sin(d_0)),(cos(d_0))));
}


#line 235 1
vec3 srgb_to_linear_0(vec3 s_in_0)
{

#line 236
    vec3 s_0 = clamp(s_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_0 = pow(max((s_0 + 0.054999999701976776) / 1.0549999475479126, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(2.4000000953674316, 2.4000000953674316, 2.4000000953674316));
    vec3 lo_0 = s_0 / 12.920000076293945;

#line 238
    float _S2;
    if((s_0.x) <= 0.040449999272823334)
    {

#line 239
        _S2 = lo_0.x;

#line 239
    }
    else
    {

#line 239
        _S2 = hi_0.x;

#line 239
    }

#line 239
    float _S3;
    if((s_0.y) <= 0.040449999272823334)
    {

#line 240
        _S3 = lo_0.y;

#line 240
    }
    else
    {

#line 240
        _S3 = hi_0.y;

#line 240
    }

#line 240
    float _S4;
    if((s_0.z) <= 0.040449999272823334)
    {

#line 241
        _S4 = lo_0.z;

#line 241
    }
    else
    {

#line 241
        _S4 = hi_0.z;

#line 241
    }

#line 239
    return vec3(_S2, _S3, _S4);
}


#line 226
vec3 linear_to_srgb_0(vec3 c_in_0)
{

#line 227
    vec3 c_0 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_0 * 12.920000076293945;

#line 229
    float _S5;
    if((c_0.x) <= 0.0031308000907301903)
    {

#line 230
        _S5 = lo_1.x;

#line 230
    }
    else
    {

#line 230
        _S5 = hi_1.x;

#line 230
    }

#line 230
    float _S6;
    if((c_0.y) <= 0.0031308000907301903)
    {

#line 231
        _S6 = lo_1.y;

#line 231
    }
    else
    {

#line 231
        _S6 = hi_1.y;

#line 231
    }

#line 231
    float _S7;
    if((c_0.z) <= 0.0031308000907301903)
    {

#line 232
        _S7 = lo_1.z;

#line 232
    }
    else
    {

#line 232
        _S7 = hi_1.z;

#line 232
    }

#line 230
    return vec3(_S5, _S6, _S7);
}


#line 302 0
vec3 ar_covariant_normal_gl_0(vec2 rawNxy_0, float nr_0, vec2 col0_0, vec2 col1_0)
{

#line 303
    vec2 nxy_0 = (rawNxy_0 * 2.0 - 1.0) * nr_0;

    vec2 g_gl_0 = nxy_0 / max(sqrt(max(1.0 - dot(nxy_0, nxy_0), 0.0099999997764825821)), 0.15000000596046448);
    vec2 g_vdown_0 = vec2(g_gl_0.x, - g_gl_0.y);

    return normalize(vec3(dot(col0_0, g_vdown_0), - dot(col1_0, g_vdown_0), 1.0));
}


#line 3022 2
vec4 ar_bilerp_tex_0(vec2 _S8, uint _S9, uint _S10)
{

#line 248 0
    vec2 p_1 = (_S8 - floor(_S8)) * vec2(float(_S9), float(_S10)) - 0.5;
    vec2 _S11 = floor(p_1);

#line 249
    ivec2 _S12 = ivec2(_S11);
    vec2 fr_0 = p_1 - _S11;
    int x0_0 = ar_wrap_i_0(_S12.x, _S9);
    int y0_0 = ar_wrap_i_0(_S12.y, _S10);
    int _S13 = x0_0 + 1;

#line 253
    int x1_0;

#line 253
    if(_S13 >= int(_S9))
    {

#line 253
        x1_0 = 0;

#line 253
    }
    else
    {

#line 253
        x1_0 = _S13;

#line 253
    }
    int _S14 = y0_0 + 1;

#line 254
    int y1_0;

#line 254
    if(_S14 >= int(_S10))
    {

#line 254
        y1_0 = 0;

#line 254
    }
    else
    {

#line 254
        y1_0 = _S14;

#line 254
    }
    ivec3 _S15 = ivec3(x0_0, y0_0, 0);
    ivec3 _S16 = ivec3(x1_0, y0_0, 0);
    ivec3 _S17 = ivec3(x0_0, y1_0, 0);
    ivec3 _S18 = ivec3(x1_0, y1_0, 0);
    vec4 _S19 = vec4(fr_0.x);

#line 259
    return mix(mix((texelFetch((flowTex_0), ((_S15)).xy, ((_S15)).z)), (texelFetch((flowTex_0), ((_S16)).xy, ((_S16)).z)), _S19), mix((texelFetch((flowTex_0), ((_S17)).xy, ((_S17)).z)), (texelFetch((flowTex_0), ((_S18)).xy, ((_S18)).z)), _S19), vec4(fr_0.y));
}


#line 259
float ar_sample_flow_alpha_0(vec2 _S20, uint _S21, uint _S22)
{

#line 295
    vec2 t_0 = ar_bilerp_tex_0(_S20, _S21, _S22).xy * 2.0 - 1.0;
    if((dot(t_0, t_0)) < 9.99999997475242708e-07)
    {

#line 296
        return 0.0;
    }

#line 297
    return (atan((t_0.y),(t_0.x)));
}


#line 297
vec4 ar_bilerp_tex_1(vec2 _S23, uint _S24, uint _S25)
{

#line 248
    vec2 p_2 = (_S23 - floor(_S23)) * vec2(float(_S24), float(_S25)) - 0.5;
    vec2 _S26 = floor(p_2);

#line 249
    ivec2 _S27 = ivec2(_S26);
    vec2 fr_1 = p_2 - _S26;
    int x0_1 = ar_wrap_i_0(_S27.x, _S24);
    int y0_1 = ar_wrap_i_0(_S27.y, _S25);
    int _S28 = x0_1 + 1;

#line 253
    int x1_1;

#line 253
    if(_S28 >= int(_S24))
    {

#line 253
        x1_1 = 0;

#line 253
    }
    else
    {

#line 253
        x1_1 = _S28;

#line 253
    }
    int _S29 = y0_1 + 1;

#line 254
    int y1_1;

#line 254
    if(_S29 >= int(_S25))
    {

#line 254
        y1_1 = 0;

#line 254
    }
    else
    {

#line 254
        y1_1 = _S29;

#line 254
    }
    ivec3 _S30 = ivec3(x0_1, y0_1, 0);
    ivec3 _S31 = ivec3(x1_1, y0_1, 0);
    ivec3 _S32 = ivec3(x0_1, y1_1, 0);
    ivec3 _S33 = ivec3(x1_1, y1_1, 0);
    vec4 _S34 = vec4(fr_1.x);

#line 259
    return mix(mix((texelFetch((inTex0_0), ((_S30)).xy, ((_S30)).z)), (texelFetch((inTex0_0), ((_S31)).xy, ((_S31)).z)), _S34), mix((texelFetch((inTex0_0), ((_S32)).xy, ((_S32)).z)), (texelFetch((inTex0_0), ((_S33)).xy, ((_S33)).z)), _S34), vec4(fr_1.y));
}


#line 259
vec4 ar_bilerp_tex_2(vec2 _S35, uint _S36, uint _S37)
{

#line 248
    vec2 p_3 = (_S35 - floor(_S35)) * vec2(float(_S36), float(_S37)) - 0.5;
    vec2 _S38 = floor(p_3);

#line 249
    ivec2 _S39 = ivec2(_S38);
    vec2 fr_2 = p_3 - _S38;
    int x0_2 = ar_wrap_i_0(_S39.x, _S36);
    int y0_2 = ar_wrap_i_0(_S39.y, _S37);
    int _S40 = x0_2 + 1;

#line 253
    int x1_2;

#line 253
    if(_S40 >= int(_S36))
    {

#line 253
        x1_2 = 0;

#line 253
    }
    else
    {

#line 253
        x1_2 = _S40;

#line 253
    }
    int _S41 = y0_2 + 1;

#line 254
    int y1_2;

#line 254
    if(_S41 >= int(_S37))
    {

#line 254
        y1_2 = 0;

#line 254
    }
    else
    {

#line 254
        y1_2 = _S41;

#line 254
    }
    ivec3 _S42 = ivec3(x0_2, y0_2, 0);
    ivec3 _S43 = ivec3(x1_2, y0_2, 0);
    ivec3 _S44 = ivec3(x0_2, y1_2, 0);
    ivec3 _S45 = ivec3(x1_2, y1_2, 0);
    vec4 _S46 = vec4(fr_2.x);

#line 259
    return mix(mix((texelFetch((inTex1_0), ((_S42)).xy, ((_S42)).z)), (texelFetch((inTex1_0), ((_S43)).xy, ((_S43)).z)), _S46), mix((texelFetch((inTex1_0), ((_S44)).xy, ((_S44)).z)), (texelFetch((inTex1_0), ((_S45)).xy, ((_S45)).z)), _S46), vec4(fr_2.y));
}


#line 466
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 467
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0));

#line 468
    bool useFlow_0;
    if((gl_GlobalInvocationID.x) >= outW_0)
    {

#line 469
        useFlow_0 = true;

#line 469
    }
    else
    {

#line 469
        useFlow_0 = (gl_GlobalInvocationID.y) >= outH_0;

#line 469
    }

#line 469
    if(useFlow_0)
    {

#line 469
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0));
    float _S47 = max(u_live_0.p1_0.x, 0.25);
    uint seed_1 = uint(max(u_live_0.p1_0.y, 0.0));
    vec2 tileOff_0 = u_live_0.p1_0.zw;
    vec3 meanAlb_0 = u_live_0.p2_0.xyz;
    float contrastAmt_0 = clamp(u_live_0.p2_0.w, 0.0, 1.0);
    float meanRgh_0 = clamp(u_live_0.p3_0.x, 0.045000001788139343, 0.98000001907348633);
    uint rotFlags_0 = uint(max(u_live_0.p3_0.y, 0.0));
    int wrapPeriod_0 = int(round(max(u_live_0.p3_0.z, 0.0)));
    float heightSharp_0 = clamp(u_live_0.p3_0.w, 0.0, 1.0);

#line 481
    float uvRepeat_0;
    if((u_live_0.p4_0.x) > 9.9999997473787516e-05)
    {

#line 482
        uvRepeat_0 = u_live_0.p4_0.x;

#line 482
    }
    else
    {

#line 482
        uvRepeat_0 = 1.0;

#line 482
    }

#line 482
    float nr_1;
    if((u_live_0.p4_0.y) > 0.0)
    {

#line 483
        nr_1 = clamp(u_live_0.p4_0.y, 0.05000000074505806, 1.0);

#line 483
    }
    else
    {

#line 483
        nr_1 = 1.0;

#line 483
    }
    float flowStrength_0 = u_live_0.p4_0.z;
    bool linearAlb_0 = (u_live_0.p4_0.w) >= 0.5;
    uint flowW_0 = uint(max(u_live_0.p5_0.x, 1.0));
    uint flowH_0 = uint(max(u_live_0.p5_0.y, 1.0));

    float _S48 = float(outW_0);

#line 489
    float _S49 = float(outH_0);

#line 489
    vec2 uv_0 = (vec2(gl_GlobalInvocationID.xy) + 0.5) / vec2(_S48, _S49) * uvRepeat_0 + tileOff_0;

    vec2 p_4 = uv_0 * _S47;
    float _S50 = p_4.y;

#line 492
    vec2 skewed_0 = vec2(p_4.x - 0.5 * _S50, _S50);
    vec2 _S51 = floor(skewed_0);

#line 493
    ivec2 _S52 = ivec2(_S51);
    vec2 f_0 = skewed_0 - _S51;


    float _S53 = f_0.x;

#line 497
    float _S54 = f_0.y;

#line 497
    ivec2 v1_u_0;

#line 497
    if(_S53 > _S54)
    {

#line 497
        v1_u_0 = _S52 + ivec2(1, 0);

#line 497
    }
    else
    {

#line 497
        v1_u_0 = _S52 + ivec2(0, 1);

#line 497
    }
    ivec2 v2_u_0 = _S52 + ivec2(1, 1);

    float w0_0 = 1.0 - max(_S53, _S54);
    float w1_0 = abs(_S53 - _S54);
    float _S55 = min(_S53, _S54);

#line 502
    ivec2 v0_0;

#line 502
    ivec2 v1_0;

#line 502
    ivec2 v2_0;

#line 507
    if(wrapPeriod_0 > 0)
    {

#line 508
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;

        ivec2 _S56 = ivec2(ar_wrap_i_0(v1_u_0.x, wpX_0), ar_wrap_i_0(v1_u_0.y, wpY_0));
        ivec2 _S57 = ivec2(ar_wrap_i_0(v2_u_0.x, wpX_0), ar_wrap_i_0(v2_u_0.y, wpY_0));

#line 512
        v0_0 = ivec2(ar_wrap_i_0(_S52.x, wpX_0), ar_wrap_i_0(_S52.y, wpY_0));

#line 512
        v1_0 = _S56;

#line 512
        v2_0 = _S57;

#line 507
    }
    else
    {

#line 507
        v0_0 = _S52;

#line 507
        v1_0 = v1_u_0;

#line 507
        v2_0 = v2_u_0;

#line 507
    }

#line 515
    vec3 h0_0 = ar_hash3_0(v0_0, seed_1);
    vec3 h1_0 = ar_hash3_0(v1_0, seed_1);
    vec3 h2_0 = ar_hash3_0(v2_0, seed_1);

    vec2 d0_0 = uv_0 - ar_hex_center_uv_0(_S52, _S47);
    vec2 d1_0 = uv_0 - ar_hex_center_uv_0(v1_u_0, _S47);
    vec2 d2_0 = uv_0 - ar_hex_center_uv_0(v2_u_0, _S47);

    bool _S58 = rotFlags_0 == 4U;

#line 523
    if(_S58)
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
        useFlow_0 = (abs(flowStrength_0)) > 9.99999997475242708e-07;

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
        vec2 uvFlow_0 = uv_0 / uvRepeat_0;
        float epsU_0 = 0.5 / _S48;
        float epsV_0 = 0.5 / _S49;

        vec2 _S59 = vec2(epsU_0, 0.0);

        vec2 _S60 = vec2(0.0, epsV_0);


        float _S61 = ar_angle_diff_0(ar_sample_flow_alpha_0(uvFlow_0 + _S59, flowW_0, flowH_0), ar_sample_flow_alpha_0(uvFlow_0 - _S59, flowW_0, flowH_0)) / (2.0 * epsU_0 * uvRepeat_0) * flowStrength_0;
        float _S62 = ar_angle_diff_0(ar_sample_flow_alpha_0(uvFlow_0 + _S60, flowW_0, flowH_0), ar_sample_flow_alpha_0(uvFlow_0 - _S60, flowW_0, flowH_0)) / (2.0 * epsV_0 * uvRepeat_0) * flowStrength_0;

#line 538
        psi_0 = ar_sample_flow_alpha_0(uvFlow_0, flowW_0, flowH_0) * flowStrength_0;

#line 538
        dpsi_du_0 = _S61;

#line 538
        dpsi_dv_0 = _S62;

#line 527
    }
    else
    {

#line 527
        psi_0 = 0.0;

#line 527
        dpsi_du_0 = 0.0;

#line 527
        dpsi_dv_0 = 0.0;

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
        if((h0_0.z) > 0.5)
        {

#line 543
            uvRepeat_0 = 3.1415927410125732;

#line 543
        }
        else
        {

#line 543
            uvRepeat_0 = 0.0;

#line 543
        }
        if((h1_0.z) > 0.5)
        {

#line 544
            psi_0 = 3.1415927410125732;

#line 544
        }
        else
        {

#line 544
            psi_0 = 0.0;

#line 544
        }
        if((h2_0.z) > 0.5)
        {

#line 545
            phi0_0 = 3.1415927410125732;

#line 545
        }
        else
        {

#line 545
            phi0_0 = 0.0;

#line 545
        }

#line 545
        float _S63 = phi0_0;

#line 545
        phi0_0 = uvRepeat_0;

#line 545
        phi1_0 = psi_0;

#line 545
        phi2_0 = _S63;

#line 542
    }
    else
    {

        if(rotFlags_0 == 2U)
        {
            float _S64 = float(uint(h1_0.z * 4.0) & 3U) * 1.5707963705062866;
            float _S65 = float(uint(h2_0.z * 4.0) & 3U) * 1.5707963705062866;

#line 549
            phi0_0 = float(uint(h0_0.z * 4.0) & 3U) * 1.5707963705062866;

#line 549
            phi1_0 = _S64;

#line 549
            phi2_0 = _S65;

#line 546
        }
        else
        {

            if(rotFlags_0 == 3U)
            {
                float _S66 = h1_0.z * 6.2831854820251465;
                float _S67 = h2_0.z * 6.2831854820251465;

#line 553
                phi0_0 = h0_0.z * 6.2831854820251465;

#line 553
                phi1_0 = _S66;

#line 553
                phi2_0 = _S67;

#line 550
            }
            else
            {

                if(_S58)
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
                        if((h0_0.z) > 0.5)
                        {

#line 559
                            uvRepeat_0 = 3.1415927410125732;

#line 559
                        }
                        else
                        {

#line 559
                            uvRepeat_0 = 0.0;

#line 559
                        }

#line 559
                        float _S68 = psi_0 + uvRepeat_0;
                        if((h1_0.z) > 0.5)
                        {

#line 560
                            uvRepeat_0 = 3.1415927410125732;

#line 560
                        }
                        else
                        {

#line 560
                            uvRepeat_0 = 0.0;

#line 560
                        }

#line 560
                        float _S69 = psi_0 + uvRepeat_0;
                        if((h2_0.z) > 0.5)
                        {

#line 561
                            uvRepeat_0 = 3.1415927410125732;

#line 561
                        }
                        else
                        {

#line 561
                            uvRepeat_0 = 0.0;

#line 561
                        }

#line 561
                        float _S70 = psi_0 + uvRepeat_0;

#line 561
                        phi0_0 = _S68;

#line 561
                        phi1_0 = _S69;

#line 561
                        phi2_0 = _S70;

#line 558
                    }
                    else
                    {

#line 558
                        phi0_0 = 0.0;

#line 558
                        phi1_0 = 0.0;

#line 558
                        phi2_0 = 0.0;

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

    float _S71 = d0_0.x;

#line 568
    float _S72 = d0_0.y;

#line 568
    float _S73 = c0_0 * _S71 + s0a_0 * _S72;

#line 568
    float _S74 = - s0a_0;

#line 568
    float _S75 = _S74 * _S71 + c0_0 * _S72;
    float _S76 = d1_0.x;

#line 569
    float _S77 = d1_0.y;

#line 569
    float _S78 = c1_0 * _S76 + s1a_0 * _S77;

#line 569
    float _S79 = - s1a_0;

#line 569
    float _S80 = _S79 * _S76 + c1_0 * _S77;
    float _S81 = d2_0.x;

#line 570
    float _S82 = d2_0.y;

#line 570
    float _S83 = c2_0 * _S81 + s2a_0 * _S82;

#line 570
    float _S84 = - s2a_0;

#line 570
    float _S85 = _S84 * _S81 + c2_0 * _S82;

    vec2 uv0_0 = vec2(_S73, _S75) + h0_0.xy;
    vec2 uv1_0 = vec2(_S78, _S80) + h1_0.xy;
    vec2 uv2_0 = vec2(_S83, _S85) + h2_0.xy;



    vec2 dRot0_0 = vec2(_S75, - _S73);
    vec2 dRot1_0 = vec2(_S80, - _S78);
    vec2 dRot2_0 = vec2(_S85, - _S83);

    vec2 j0c0_0 = vec2(c0_0, _S74) + dRot0_0 * dpsi_du_0;
    vec2 j0c1_0 = vec2(s0a_0, c0_0) + dRot0_0 * dpsi_dv_0;
    vec2 j1c0_0 = vec2(c1_0, _S79) + dRot1_0 * dpsi_du_0;
    vec2 j1c1_0 = vec2(s1a_0, c1_0) + dRot1_0 * dpsi_dv_0;
    vec2 j2c0_0 = vec2(c2_0, _S84) + dRot2_0 * dpsi_du_0;
    vec2 j2c1_0 = vec2(s2a_0, c2_0) + dRot2_0 * dpsi_dv_0;

#line 587
    vec4 _S86 = ar_bilerp_tex_1(uv0_0, srcW_0, srcH_0);

#line 587
    vec4 _S87 = ar_bilerp_tex_1(uv1_0, srcW_0, srcH_0);

#line 587
    vec4 _S88 = ar_bilerp_tex_1(uv2_0, srcW_0, srcH_0);

#line 587
    vec4 _S89 = ar_bilerp_tex_2(uv0_0, srcW_0, srcH_0);

#line 587
    vec4 _S90 = ar_bilerp_tex_2(uv1_0, srcW_0, srcH_0);

#line 587
    vec4 _S91 = ar_bilerp_tex_2(uv2_0, srcW_0, srcH_0);

#line 597
    float _S92 = heightSharp_0 * 0.41999998688697815;

#line 597
    float _S93 = _S89.w;

#line 597
    float _S94 = max(w0_0 + _S92 * (_S93 - 0.5), 9.9999997473787516e-05);
    float _S95 = _S90.w;

#line 598
    float _S96 = max(w1_0 + _S92 * (_S95 - 0.5), 9.9999997473787516e-05);
    float _S97 = _S91.w;

#line 599
    float _S98 = max(_S55 + _S92 * (_S97 - 0.5), 9.9999997473787516e-05);
    float p0_1 = _S94 * _S94 * _S94;
    float p1_1 = _S96 * _S96 * _S96;
    float p2_1 = _S98 * _S98 * _S98;
    float invSum_0 = 1.0 / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07);
    float W0_0 = p0_1 * invSum_0;
    float W1_0 = p1_1 * invSum_0;
    float W2_0 = p2_1 * invSum_0;


    float invVar_0 = mix(1.0, min(1.0 / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869)), 1.5499999523162842), contrastAmt_0);

#line 609
    vec3 albOut_0;


    if(linearAlb_0)
    {

#line 612
        albOut_0 = clamp(meanAlb_0 + (W0_0 * _S86.xyz + W1_0 * _S87.xyz + W2_0 * _S88.xyz - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));

#line 612
    }
    else
    {

#line 612
        albOut_0 = linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(_S86.xyz) + W1_0 * srgb_to_linear_0(_S87.xyz) + W2_0 * srgb_to_linear_0(_S88.xyz) - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)));

#line 612
    }

#line 625
    float rghOut_0 = clamp(meanRgh_0 + (W0_0 * _S86.w + W1_0 * _S87.w + W2_0 * _S88.w - meanRgh_0) * invVar_0, 0.045000001788139343, 0.98000001907348633);

#line 630
    vec3 Nout_0 = normalize(W0_0 * ar_covariant_normal_gl_0(_S89.xy, nr_1, j0c0_0, j0c1_0) + W1_0 * ar_covariant_normal_gl_0(_S90.xy, nr_1, j1c0_0, j1c1_0) + W2_0 * ar_covariant_normal_gl_0(_S91.xy, nr_1, j2c0_0, j2c1_0));

#line 630
    vec2 nEnc_0;
    if(nr_1 < 0.99989998340606689)
    {

#line 631
        nEnc_0 = clamp(Nout_0.xy / nr_1, vec2(-1.0, -1.0), vec2(1.0, 1.0));

#line 631
    }
    else
    {

#line 631
        nEnc_0 = Nout_0.xy;

#line 631
    }

    float aoOut_0 = clamp(W0_0 * _S89.z + W1_0 * _S90.z + W2_0 * _S91.z, 0.0, 1.0);
    float hOut_0 = clamp(W0_0 * _S93 + W1_0 * _S95 + W2_0 * _S97, 0.0, 1.0);

    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(albOut_0, rghOut_0));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * nEnc_0.x, 0.5 + 0.5 * nEnc_0.y, aoOut_0, hOut_0));
    return;
}

