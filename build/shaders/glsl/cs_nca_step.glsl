#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;

#line 11 0
struct NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
};


#line 40
layout(binding = 0)
layout(std140) uniform block_NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
}u_cfg_0;

#line 42
layout(binding = 2)
uniform texture2DArray srcState_0;


#line 43
layout(binding = 3)
uniform sampler wrapSmp_0;


#line 41
layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_weights_0;
layout(rgba16f)
writeonly
layout(binding = 4)
uniform image2DArray dstState_0;


#line 154
void nca_perceive_slice_0(ivec2 px_0, vec2 u_0, vec2 v_0, int g_0, out vec4 cur_0, out vec4 q0_0, out vec4 q1_0, out vec4 q2_0, out vec4 q3_0)
{


    float fg_0 = float(g_0);
    ivec4 _S1 = ivec4(px_0.x, px_0.y, g_0, 0);

#line 159
    vec4 w_0 = (texelFetch((srcState_0), ((_S1)).xyz, ((_S1)).w));
    float _S2 = u_0.x;

#line 160
    float _S3 = u_0.y;

#line 160
    vec4 a_0 = (textureLod(sampler2DArray(srcState_0,wrapSmp_0), (vec3(_S2, _S3, fg_0)), (0.0)));
    float _S4 = v_0.x;

#line 161
    vec4 b_0 = (textureLod(sampler2DArray(srcState_0,wrapSmp_0), (vec3(_S4, _S3, fg_0)), (0.0)));
    float _S5 = v_0.y;

#line 162
    vec4 c_0 = (textureLod(sampler2DArray(srcState_0,wrapSmp_0), (vec3(_S2, _S5, fg_0)), (0.0)));
    vec4 d_0 = (textureLod(sampler2DArray(srcState_0,wrapSmp_0), (vec3(_S4, _S5, fg_0)), (0.0)));

    vec4 dx_0 = (b_0 + d_0 - a_0 - c_0) * 0.5;
    vec4 dy_0 = (c_0 + d_0 - a_0 - b_0) * 0.5;
    vec4 lap_0 = (a_0 + b_0 + c_0 + d_0) * 0.5 - 2.0 * w_0;

    cur_0 = w_0;
    q0_0 = vec4(w_0.x, dx_0.x, dy_0.x, lap_0.x);
    q1_0 = vec4(w_0.y, dx_0.y, dy_0.y, lap_0.y);
    q2_0 = vec4(w_0.z, dx_0.z, dy_0.z, lap_0.z);
    q3_0 = vec4(w_0.w, dx_0.w, dy_0.w, lap_0.w);
    return;
}


#line 61
float pick_f4_0(vec4 v_1, uint idx_0)
{

#line 62
    if(idx_0 == 1U)
    {

#line 62
        return v_1.y;
    }

#line 63
    if(idx_0 == 2U)
    {

#line 63
        return v_1.z;
    }

#line 64
    if(idx_0 == 3U)
    {

#line 64
        return v_1.w;
    }

#line 65
    return v_1.x;
}


#line 180
layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{

#line 181
    uint W_0 = u_cfg_0.dims_0.x;

#line 181
    bool _S6;
    if((gl_GlobalInvocationID.x) >= W_0)
    {

#line 182
        _S6 = true;

#line 182
    }
    else
    {

#line 182
        _S6 = (gl_GlobalInvocationID.y) >= W_0;

#line 182
    }

#line 182
    if(_S6)
    {

#line 182
        return;
    }

#line 183
    uint H_0 = u_cfg_0.dims_0.y;
    uint level_0 = u_cfg_0.dims_0.z;
    uint _S7 = max(u_cfg_0.flags_0.w, 1U);
    float _S8 = u_cfg_0.aux_0.x;

    float invW_0 = 1.0 / float(W_0);
    float eps_0 = 9.9999997473787516e-05 * invW_0;
    vec2 _S9 = vec2(eps_0, eps_0);

#line 190
    vec2 u_1 = vec2(gl_GlobalInvocationID.xy) * invW_0 + _S9;
    vec2 v_2 = vec2(gl_GlobalInvocationID.xy + uvec2(1U, 1U)) * invW_0 + _S9;
    ivec2 px_1 = ivec2(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y));


    vec4 cur0_0;
    vec4 p0_0;

#line 196
    vec4 p1_0;

#line 196
    vec4 p2_0;

#line 196
    vec4 p3_0;

#line 201
    nca_perceive_slice_0(px_1, u_1, v_2, 0, cur0_0, p0_0, p1_0, p2_0, p3_0);

#line 195
    vec4 cur1_0;

    vec4 p4_0;

#line 197
    vec4 p5_0;

#line 197
    vec4 p6_0;

#line 197
    vec4 p7_0;

#line 202
    nca_perceive_slice_0(px_1, u_1, v_2, 1, cur1_0, p4_0, p5_0, p6_0, p7_0);

#line 195
    vec4 cur2_0;


    vec4 p8_0;

#line 198
    vec4 p9_0;

#line 198
    vec4 p10_0;

#line 198
    vec4 p11_0;

#line 203
    nca_perceive_slice_0(px_1, u_1, v_2, 2, cur2_0, p8_0, p9_0, p10_0, p11_0);

#line 195
    vec4 cur3_0;



    vec4 p12_0;

#line 199
    vec4 p13_0;

#line 199
    vec4 p14_0;

#line 199
    vec4 p15_0;

#line 204
    nca_perceive_slice_0(px_1, u_1, v_2, 3, cur3_0, p12_0, p13_0, p14_0, p15_0);

    uint H4_0 = H_0 >> 2U;

    uint _S10 = 64U + H_0 * 16U;
    uint _S11 = 64U + H_0 * 20U;

#line 209
    uint _S12 = _S11 + level_0 * H4_0;
    uint _S13 = _S11 + _S7 * H4_0;

    const vec4 _S14 = vec4(0.0, 0.0, 0.0, 0.0);

#line 212
    uint h_0 = 0U;

#line 212
    vec4 d0_0 = _S14;

#line 212
    vec4 d1_0 = _S14;

#line 212
    vec4 d2_0 = _S14;

#line 212
    vec4 d3_0 = _S14;

#line 217
    for(;;)
    {

#line 217
        if(h_0 < H_0)
        {
        }
        else
        {

#line 217
            break;
        }

#line 218
        uint h4_0 = h_0 >> 2U;

        uint row1_0 = 64U + h_0 * 16U;

#line 230
        float _S15 = max(pick_f4_0(u_weights_0._data[uint(_S12 + h4_0)] + u_weights_0._data[uint(_S13 + h4_0)] * _S8, h_0 & 3U) + dot(u_weights_0._data[uint(row1_0)], p0_0) + dot(u_weights_0._data[uint(row1_0 + 1U)], p1_0) + dot(u_weights_0._data[uint(row1_0 + 2U)], p2_0) + dot(u_weights_0._data[uint(row1_0 + 3U)], p3_0) + dot(u_weights_0._data[uint(row1_0 + 4U)], p4_0) + dot(u_weights_0._data[uint(row1_0 + 5U)], p5_0) + dot(u_weights_0._data[uint(row1_0 + 6U)], p6_0) + dot(u_weights_0._data[uint(row1_0 + 7U)], p7_0) + dot(u_weights_0._data[uint(row1_0 + 8U)], p8_0) + dot(u_weights_0._data[uint(row1_0 + 9U)], p9_0) + dot(u_weights_0._data[uint(row1_0 + 10U)], p10_0) + dot(u_weights_0._data[uint(row1_0 + 11U)], p11_0) + dot(u_weights_0._data[uint(row1_0 + 12U)], p12_0) + dot(u_weights_0._data[uint(row1_0 + 13U)], p13_0) + dot(u_weights_0._data[uint(row1_0 + 14U)], p14_0) + dot(u_weights_0._data[uint(row1_0 + 15U)], p15_0), 0.0);
        if(_S15 > 0.0)
        {

#line 232
            uint row2_0 = _S10 + h_0 * 4U;

            vec4 d1_1 = d1_0 + u_weights_0._data[uint(row2_0 + 1U)] * _S15;
            vec4 d2_1 = d2_0 + u_weights_0._data[uint(row2_0 + 2U)] * _S15;
            vec4 d3_1 = d3_0 + u_weights_0._data[uint(row2_0 + 3U)] * _S15;

#line 236
            d0_0 = d0_0 + u_weights_0._data[uint(row2_0)] * _S15;

#line 236
            d1_0 = d1_1;

#line 236
            d2_0 = d2_1;

#line 236
            d3_0 = d3_1;

#line 231
        }

#line 217
        h_0 = h_0 + 1U;

#line 217
    }

#line 240
    const vec4 limLo_0 = vec4(-1.25, -1.25, -1.25, -1.25);
    const vec4 limHi_0 = vec4(1.25, 1.25, 1.25, 1.25);
    const vec4 stLo_0 = vec4(-4.0, -4.0, -4.0, -4.0);
    const vec4 stHi_0 = vec4(4.0, 4.0, 4.0, 4.0);

    imageStore((dstState_0), (ivec3(uvec3(gl_GlobalInvocationID.xy, 0U))), clamp(cur0_0 + clamp(d0_0, limLo_0, limHi_0), stLo_0, stHi_0));
    imageStore((dstState_0), (ivec3(uvec3(gl_GlobalInvocationID.xy, 1U))), clamp(cur1_0 + clamp(d1_0, limLo_0, limHi_0), stLo_0, stHi_0));
    imageStore((dstState_0), (ivec3(uvec3(gl_GlobalInvocationID.xy, 2U))), clamp(cur2_0 + clamp(d2_0, limLo_0, limHi_0), stLo_0, stHi_0));
    imageStore((dstState_0), (ivec3(uvec3(gl_GlobalInvocationID.xy, 3U))), clamp(cur3_0 + clamp(d3_0, limLo_0, limHi_0), stLo_0, stHi_0));
    return;
}

