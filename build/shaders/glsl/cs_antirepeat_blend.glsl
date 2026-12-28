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


#line 239
int ar_wrap_i_0(int v_0, uint p_0)
{

    return v_0 - int(floor(float(v_0) / float(p_0))) * int(p_0);
}


#line 261
vec3 ar_hash3_0(ivec2 cell_0, uint seed_0)
{

#line 262
    uint hx_0 = (uint(cell_0.x * 374761393) ^ uint(cell_0.y * 668265263)) ^ (seed_0 * 2246822519U);
    uint hx_1 = (hx_0 ^ (hx_0 >> 13U)) * 1274126177U;
    uint hy_0 = (hx_1 ^ (hx_1 >> 16U)) * 2246822519U;

    return vec3(float(hx_1 & 65535U) / 6.5536e+04, float(hy_0 & 65535U) / 6.5536e+04, float(((hy_0 ^ (hy_0 >> 15U)) * 3266489917U) & 65535U) / 6.5536e+04);
}


#line 273
vec2 ar_rot_uv_0(vec2 uv_0, uint rotMode_0)
{

#line 274
    if(rotMode_0 == 1U)
    {

#line 274
        return vec2(1.0 - uv_0.x, 1.0 - uv_0.y);
    }

#line 275
    if(rotMode_0 == 2U)
    {

#line 275
        return vec2(uv_0.y, 1.0 - uv_0.x);
    }

#line 276
    if(rotMode_0 == 3U)
    {

#line 276
        return vec2(1.0 - uv_0.y, uv_0.x);
    }

#line 277
    return uv_0;
}


#line 235 1
vec3 srgb_to_linear_0(vec3 s_in_0)
{

#line 236
    vec3 s_0 = clamp(s_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_0 = pow(max((s_0 + 0.054999999701976776) / 1.0549999475479126, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(2.4000000953674316, 2.4000000953674316, 2.4000000953674316));
    vec3 lo_0 = s_0 / 12.920000076293945;

#line 238
    float _S1;
    if((s_0.x) <= 0.040449999272823334)
    {

#line 239
        _S1 = lo_0.x;

#line 239
    }
    else
    {

#line 239
        _S1 = hi_0.x;

#line 239
    }

#line 239
    float _S2;
    if((s_0.y) <= 0.040449999272823334)
    {

#line 240
        _S2 = lo_0.y;

#line 240
    }
    else
    {

#line 240
        _S2 = hi_0.y;

#line 240
    }

#line 240
    float _S3;
    if((s_0.z) <= 0.040449999272823334)
    {

#line 241
        _S3 = lo_0.z;

#line 241
    }
    else
    {

#line 241
        _S3 = hi_0.z;

#line 241
    }

#line 239
    return vec3(_S1, _S2, _S3);
}


#line 280 0
vec2 ar_rot_nxy_0(vec2 nxy_0, uint rotMode_1)
{

#line 281
    if(rotMode_1 == 1U)
    {

#line 281
        return vec2(- nxy_0.x, - nxy_0.y);
    }

#line 282
    if(rotMode_1 == 2U)
    {

#line 282
        return vec2(nxy_0.y, - nxy_0.x);
    }

#line 283
    if(rotMode_1 == 3U)
    {

#line 283
        return vec2(- nxy_0.y, nxy_0.x);
    }

#line 284
    return nxy_0;
}


#line 226 1
vec3 linear_to_srgb_0(vec3 c_in_0)
{

#line 227
    vec3 c_0 = clamp(c_in_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0));
    vec3 hi_1 = 1.0549999475479126 * pow(max(c_0, vec3(1.00000001168609742e-07, 1.00000001168609742e-07, 1.00000001168609742e-07)), vec3(0.4166666567325592, 0.4166666567325592, 0.4166666567325592)) - 0.054999999701976776;
    vec3 lo_1 = c_0 * 12.920000076293945;

#line 229
    float _S4;
    if((c_0.x) <= 0.0031308000907301903)
    {

#line 230
        _S4 = lo_1.x;

#line 230
    }
    else
    {

#line 230
        _S4 = hi_1.x;

#line 230
    }

#line 230
    float _S5;
    if((c_0.y) <= 0.0031308000907301903)
    {

#line 231
        _S5 = lo_1.y;

#line 231
    }
    else
    {

#line 231
        _S5 = hi_1.y;

#line 231
    }

#line 231
    float _S6;
    if((c_0.z) <= 0.0031308000907301903)
    {

#line 232
        _S6 = lo_1.z;

#line 232
    }
    else
    {

#line 232
        _S6 = hi_1.z;

#line 232
    }

#line 230
    return vec3(_S4, _S5, _S6);
}


#line 3022 2
vec4 ar_bilerp_tex_0(vec2 _S7, uint _S8, uint _S9)
{

#line 247 0
    vec2 p_1 = (_S7 - floor(_S7)) * vec2(float(_S8), float(_S9)) - 0.5;
    vec2 _S10 = floor(p_1);

#line 248
    ivec2 _S11 = ivec2(_S10);
    vec2 fr_0 = p_1 - _S10;
    int x0_0 = ar_wrap_i_0(_S11.x, _S8);
    int y0_0 = ar_wrap_i_0(_S11.y, _S9);
    int _S12 = x0_0 + 1;

#line 252
    int x1_0;

#line 252
    if(_S12 >= int(_S8))
    {

#line 252
        x1_0 = 0;

#line 252
    }
    else
    {

#line 252
        x1_0 = _S12;

#line 252
    }
    int _S13 = y0_0 + 1;

#line 253
    int y1_0;

#line 253
    if(_S13 >= int(_S9))
    {

#line 253
        y1_0 = 0;

#line 253
    }
    else
    {

#line 253
        y1_0 = _S13;

#line 253
    }
    ivec3 _S14 = ivec3(x0_0, y0_0, 0);
    ivec3 _S15 = ivec3(x1_0, y0_0, 0);
    ivec3 _S16 = ivec3(x0_0, y1_0, 0);
    ivec3 _S17 = ivec3(x1_0, y1_0, 0);
    vec4 _S18 = vec4(fr_0.x);

#line 258
    return mix(mix((texelFetch((inTex0_0), ((_S14)).xy, ((_S14)).z)), (texelFetch((inTex0_0), ((_S15)).xy, ((_S15)).z)), _S18), mix((texelFetch((inTex0_0), ((_S16)).xy, ((_S16)).z)), (texelFetch((inTex0_0), ((_S17)).xy, ((_S17)).z)), _S18), vec4(fr_0.y));
}


#line 258
vec4 ar_bilerp_tex_1(vec2 _S19, uint _S20, uint _S21)
{

#line 247
    vec2 p_2 = (_S19 - floor(_S19)) * vec2(float(_S20), float(_S21)) - 0.5;
    vec2 _S22 = floor(p_2);

#line 248
    ivec2 _S23 = ivec2(_S22);
    vec2 fr_1 = p_2 - _S22;
    int x0_1 = ar_wrap_i_0(_S23.x, _S20);
    int y0_1 = ar_wrap_i_0(_S23.y, _S21);
    int _S24 = x0_1 + 1;

#line 252
    int x1_1;

#line 252
    if(_S24 >= int(_S20))
    {

#line 252
        x1_1 = 0;

#line 252
    }
    else
    {

#line 252
        x1_1 = _S24;

#line 252
    }
    int _S25 = y0_1 + 1;

#line 253
    int y1_1;

#line 253
    if(_S25 >= int(_S21))
    {

#line 253
        y1_1 = 0;

#line 253
    }
    else
    {

#line 253
        y1_1 = _S25;

#line 253
    }
    ivec3 _S26 = ivec3(x0_1, y0_1, 0);
    ivec3 _S27 = ivec3(x1_1, y0_1, 0);
    ivec3 _S28 = ivec3(x0_1, y1_1, 0);
    ivec3 _S29 = ivec3(x1_1, y1_1, 0);
    vec4 _S30 = vec4(fr_1.x);

#line 258
    return mix(mix((texelFetch((inTex1_0), ((_S26)).xy, ((_S26)).z)), (texelFetch((inTex1_0), ((_S27)).xy, ((_S27)).z)), _S30), mix((texelFetch((inTex1_0), ((_S28)).xy, ((_S28)).z)), (texelFetch((inTex1_0), ((_S29)).xy, ((_S29)).z)), _S30), vec4(fr_1.y));
}


#line 289
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 290
    uint outW_0 = uint(max(u_live_0.p0_0.x, 1.0));
    uint outH_0 = uint(max(u_live_0.p0_0.y, 1.0));

#line 291
    bool _S31;
    if((gl_GlobalInvocationID.x) >= outW_0)
    {

#line 292
        _S31 = true;

#line 292
    }
    else
    {

#line 292
        _S31 = (gl_GlobalInvocationID.y) >= outH_0;

#line 292
    }

#line 292
    if(_S31)
    {

#line 292
        return;
    }
    uint srcW_0 = uint(max(u_live_0.p0_0.z, 1.0));
    uint srcH_0 = uint(max(u_live_0.p0_0.w, 1.0));
    float _S32 = max(u_live_0.p1_0.x, 0.25);
    uint seed_1 = uint(max(u_live_0.p1_0.y, 0.0));
    vec2 tileOff_0 = u_live_0.p1_0.zw;
    vec3 meanAlb_0 = u_live_0.p2_0.xyz;
    float contrastAmt_0 = clamp(u_live_0.p2_0.w, 0.0, 1.0);
    float meanRgh_0 = clamp(u_live_0.p3_0.x, 0.045000001788139343, 0.98000001907348633);
    uint rotFlags_0 = uint(max(u_live_0.p3_0.y, 0.0));
    int wrapPeriod_0 = int(round(max(u_live_0.p3_0.z, 0.0)));
    float heightSharp_0 = clamp(u_live_0.p3_0.w, 0.0, 1.0);

#line 304
    float uvRepeat_0;
    if((u_live_0.p4_0.x) > 9.9999997473787516e-05)
    {

#line 305
        uvRepeat_0 = u_live_0.p4_0.x;

#line 305
    }
    else
    {

#line 305
        uvRepeat_0 = 1.0;

#line 305
    }

    vec2 uv_1 = (vec2(gl_GlobalInvocationID.xy) + 0.5) / vec2(float(outW_0), float(outH_0)) * uvRepeat_0 + tileOff_0;



    vec2 p_3 = uv_1 * _S32;
    float _S33 = p_3.y;

#line 312
    vec2 skewed_0 = vec2(p_3.x - 0.5 * _S33, _S33);
    vec2 _S34 = floor(skewed_0);

#line 313
    ivec2 _S35 = ivec2(_S34);
    vec2 f_0 = skewed_0 - _S34;


    float _S36 = f_0.x;

#line 317
    float _S37 = f_0.y;

#line 317
    ivec2 v1_0;

#line 317
    if(_S36 > _S37)
    {

#line 317
        v1_0 = _S35 + ivec2(1, 0);

#line 317
    }
    else
    {

#line 317
        v1_0 = _S35 + ivec2(0, 1);

#line 317
    }
    ivec2 v2_0 = _S35 + ivec2(1, 1);

    float w0_0 = 1.0 - max(_S36, _S37);
    float w1_0 = abs(_S36 - _S37);
    float _S38 = min(_S36, _S37);

#line 322
    ivec2 v0_0;

#line 322
    ivec2 v2_1;

    if(wrapPeriod_0 > 0)
    {

#line 325
        uint wpX_0 = uint(wrapPeriod_0);
        uint wpY_0 = wpX_0 * 2U;

        ivec2 _S39 = ivec2(ar_wrap_i_0(v1_0.x, wpX_0), ar_wrap_i_0(v1_0.y, wpY_0));
        ivec2 _S40 = ivec2(ar_wrap_i_0(v2_0.x, wpX_0), ar_wrap_i_0(v2_0.y, wpY_0));

#line 329
        v0_0 = ivec2(ar_wrap_i_0(_S35.x, wpX_0), ar_wrap_i_0(_S35.y, wpY_0));

#line 329
        v1_0 = _S39;

#line 329
        v2_1 = _S40;

#line 324
    }
    else
    {

#line 324
        v0_0 = _S35;

#line 324
        v2_1 = v2_0;

#line 324
    }

#line 332
    vec3 h0_0 = ar_hash3_0(v0_0, seed_1);
    vec3 h1_0 = ar_hash3_0(v1_0, seed_1);
    vec3 h2_0 = ar_hash3_0(v2_1, seed_1);

    bool _S41 = rotFlags_0 == 2U;

#line 336
    uint r0_0;

#line 336
    if(_S41)
    {

#line 336
        r0_0 = uint(h0_0.z * 4.0) & 3U;

#line 336
    }
    else
    {

#line 336
        if(rotFlags_0 == 1U)
        {

#line 336
            if((h0_0.z) > 0.5)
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
    if(_S41)
    {

#line 337
        r1_0 = uint(h1_0.z * 4.0) & 3U;

#line 337
    }
    else
    {

#line 337
        if(rotFlags_0 == 1U)
        {

#line 337
            if((h1_0.z) > 0.5)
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
    if(_S41)
    {

#line 338
        r2_0 = uint(h2_0.z * 4.0) & 3U;

#line 338
    }
    else
    {

#line 338
        if(rotFlags_0 == 1U)
        {

#line 338
            if((h2_0.z) > 0.5)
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

    vec2 uv0_0 = ar_rot_uv_0(uv_1, r0_0) + h0_0.xy;
    vec2 uv1_0 = ar_rot_uv_0(uv_1, r1_0) + h1_0.xy;
    vec2 uv2_0 = ar_rot_uv_0(uv_1, r2_0) + h2_0.xy;

#line 342
    vec4 _S42 = ar_bilerp_tex_0(uv0_0, srcW_0, srcH_0);

#line 342
    vec4 _S43 = ar_bilerp_tex_0(uv1_0, srcW_0, srcH_0);

#line 342
    vec4 _S44 = ar_bilerp_tex_0(uv2_0, srcW_0, srcH_0);

#line 342
    vec4 _S45 = ar_bilerp_tex_1(uv0_0, srcW_0, srcH_0);

#line 342
    vec4 _S46 = ar_bilerp_tex_1(uv1_0, srcW_0, srcH_0);

#line 342
    vec4 _S47 = ar_bilerp_tex_1(uv2_0, srcW_0, srcH_0);

#line 353
    float _S48 = heightSharp_0 * 0.41999998688697815;

#line 353
    float _S49 = _S45.w;

#line 353
    float _S50 = max(w0_0 + _S48 * (_S49 - 0.5), 9.9999997473787516e-05);
    float _S51 = _S46.w;

#line 354
    float _S52 = max(w1_0 + _S48 * (_S51 - 0.5), 9.9999997473787516e-05);
    float _S53 = _S47.w;

#line 355
    float _S54 = max(_S38 + _S48 * (_S53 - 0.5), 9.9999997473787516e-05);
    float p0_1 = _S50 * _S50 * _S50;
    float p1_1 = _S52 * _S52 * _S52;
    float p2_1 = _S54 * _S54 * _S54;
    float invSum_0 = 1.0 / max(p0_1 + p1_1 + p2_1, 9.99999997475242708e-07);
    float W0_0 = p0_1 * invSum_0;
    float W1_0 = p1_1 * invSum_0;
    float W2_0 = p2_1 * invSum_0;



    float invVar_0 = mix(1.0, min(1.0 / sqrt(max(W0_0 * W0_0 + W1_0 * W1_0 + W2_0 * W2_0, 0.34000000357627869)), 1.5499999523162842), contrastAmt_0);

#line 377
    vec2 nx0_0 = ar_rot_nxy_0(_S45.xy * 2.0 - 1.0, r0_0);
    vec2 nx1_0 = ar_rot_nxy_0(_S46.xy * 2.0 - 1.0, r1_0);
    vec2 nx2_0 = ar_rot_nxy_0(_S47.xy * 2.0 - 1.0, r2_0);



    vec3 Nout_0 = normalize(W0_0 * normalize(vec3(nx0_0, sqrt(max(1.0 - dot(nx0_0, nx0_0), 0.0099999997764825821)))) + W1_0 * normalize(vec3(nx1_0, sqrt(max(1.0 - dot(nx1_0, nx1_0), 0.0099999997764825821)))) + W2_0 * normalize(vec3(nx2_0, sqrt(max(1.0 - dot(nx2_0, nx2_0), 0.0099999997764825821)))));

    float aoOut_0 = clamp(W0_0 * _S45.z + W1_0 * _S46.z + W2_0 * _S47.z, 0.0, 1.0);
    float hOut_0 = clamp(W0_0 * _S49 + W1_0 * _S51 + W2_0 * _S53, 0.0, 1.0);

    imageStore((outTex0_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(linear_to_srgb_0(clamp(meanAlb_0 + (W0_0 * srgb_to_linear_0(_S42.xyz) + W1_0 * srgb_to_linear_0(_S43.xyz) + W2_0 * srgb_to_linear_0(_S44.xyz) - meanAlb_0) * invVar_0, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0))), clamp(meanRgh_0 + (W0_0 * _S42.w + W1_0 * _S43.w + W2_0 * _S44.w - meanRgh_0) * invVar_0, 0.045000001788139343, 0.98000001907348633)));
    imageStore((outTex1_0), (ivec2(gl_GlobalInvocationID.xy)), vec4(0.5 + 0.5 * Nout_0.x, 0.5 + 0.5 * Nout_0.y, aoOut_0, hOut_0));
    return;
}

