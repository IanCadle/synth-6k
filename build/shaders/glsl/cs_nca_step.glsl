#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
};

layout(binding = 0)
layout(std140) uniform block_NcaStepCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
}u_cfg_0;
layout(binding = 2)
uniform texture2DArray srcState_0;

layout(binding = 3)
uniform sampler wrapSmp_0;

layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_weights_0;
layout(rgba16f)
writeonly
layout(binding = 4)
uniform image2DArray dstState_0;

void nca_perceive_slice_0(ivec2 px_0, vec2 u_0, vec2 v_0, int g_0, out vec4 cur_0, out vec4 q0_0, out vec4 q1_0, out vec4 q2_0, out vec4 q3_0)
{
    float fg_0 = float(g_0);
    ivec4 _S1 = ivec4(px_0.x, px_0.y, g_0, 0);
    vec4 w_0 = (texelFetch((srcState_0), ((_S1)).xyz, ((_S1)).w));
    float _S2 = u_0.x;
    float _S3 = u_0.y;
    vec4 a_0 = (textureLod(sampler2DArray(srcState_0,wrapSmp_0), (vec3(_S2, _S3, fg_0)), (0.0)));
    float _S4 = v_0.x;
    vec4 b_0 = (textureLod(sampler2DArray(srcState_0,wrapSmp_0), (vec3(_S4, _S3, fg_0)), (0.0)));
    float _S5 = v_0.y;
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

float pick_f4_0(vec4 v_1, uint idx_0)
{
    if(idx_0 == 1U)
    {
        return v_1.y;
    }
    if(idx_0 == 2U)
    {
        return v_1.z;
    }
    if(idx_0 == 3U)
    {
        return v_1.w;
    }
    return v_1.x;
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint W_0 = u_cfg_0.dims_0.x;
    bool _S6;
    if((gl_GlobalInvocationID.x) >= W_0)
    {
        _S6 = true;
    }
    else
    {
        _S6 = (gl_GlobalInvocationID.y) >= W_0;
    }
    if(_S6)
    {
        return;
    }
    uint H_0 = u_cfg_0.dims_0.y;
    uint level_0 = u_cfg_0.dims_0.z;
    uint _S7 = max(u_cfg_0.flags_0.w, 1U);
    float _S8 = u_cfg_0.aux_0.x;
    float invW_0 = 1.0 / float(W_0);
    vec2 u_1 = vec2(gl_GlobalInvocationID.xy) * invW_0;
    vec2 v_2 = u_1 + vec2(invW_0, invW_0);
    ivec2 px_1 = ivec2(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y));
    vec4 cur0_0;
    vec4 p0_0;
    vec4 p1_0;
    vec4 p2_0;
    vec4 p3_0;
    nca_perceive_slice_0(px_1, u_1, v_2, 0, cur0_0, p0_0, p1_0, p2_0, p3_0);
    vec4 cur1_0;
    vec4 p4_0;
    vec4 p5_0;
    vec4 p6_0;
    vec4 p7_0;
    nca_perceive_slice_0(px_1, u_1, v_2, 1, cur1_0, p4_0, p5_0, p6_0, p7_0);
    vec4 cur2_0;
    vec4 p8_0;
    vec4 p9_0;
    vec4 p10_0;
    vec4 p11_0;
    nca_perceive_slice_0(px_1, u_1, v_2, 2, cur2_0, p8_0, p9_0, p10_0, p11_0);
    vec4 cur3_0;
    vec4 p12_0;
    vec4 p13_0;
    vec4 p14_0;
    vec4 p15_0;
    nca_perceive_slice_0(px_1, u_1, v_2, 3, cur3_0, p12_0, p13_0, p14_0, p15_0);
    uint H4_0 = H_0 >> 2U;
    uint _S9 = 64U + H_0 * 16U;
    uint _S10 = 64U + H_0 * 20U;
    uint _S11 = _S10 + level_0 * H4_0;
    uint _S12 = _S10 + _S7 * H4_0;
    const vec4 _S13 = vec4(0.0, 0.0, 0.0, 0.0);
    vec4 bias4_0 = _S13;
    uint h_0 = 0U;
    vec4 d0_0 = _S13;
    vec4 d1_0 = _S13;
    vec4 d2_0 = _S13;
    vec4 d3_0 = _S13;
    for(;;)
    {
        if(h_0 < H_0)
        {
        }
        else
        {
            break;
        }
        uint lane_0 = h_0 & 3U;
        if(lane_0 == 0U)
        {
            uint h4_0 = h_0 >> 2U;
            bias4_0 = u_weights_0._data[uint(_S11 + h4_0)] + u_weights_0._data[uint(_S12 + h4_0)] * _S8;
        }
        uint row1_0 = 64U + h_0 * 16U;
        float _S14 = max(pick_f4_0(bias4_0, lane_0) + dot(u_weights_0._data[uint(row1_0)], p0_0) + dot(u_weights_0._data[uint(row1_0 + 1U)], p1_0) + dot(u_weights_0._data[uint(row1_0 + 2U)], p2_0) + dot(u_weights_0._data[uint(row1_0 + 3U)], p3_0) + dot(u_weights_0._data[uint(row1_0 + 4U)], p4_0) + dot(u_weights_0._data[uint(row1_0 + 5U)], p5_0) + dot(u_weights_0._data[uint(row1_0 + 6U)], p6_0) + dot(u_weights_0._data[uint(row1_0 + 7U)], p7_0) + dot(u_weights_0._data[uint(row1_0 + 8U)], p8_0) + dot(u_weights_0._data[uint(row1_0 + 9U)], p9_0) + dot(u_weights_0._data[uint(row1_0 + 10U)], p10_0) + dot(u_weights_0._data[uint(row1_0 + 11U)], p11_0) + dot(u_weights_0._data[uint(row1_0 + 12U)], p12_0) + dot(u_weights_0._data[uint(row1_0 + 13U)], p13_0) + dot(u_weights_0._data[uint(row1_0 + 14U)], p14_0) + dot(u_weights_0._data[uint(row1_0 + 15U)], p15_0), 0.0);
        if(_S14 > 0.0)
        {
            uint row2_0 = _S9 + h_0 * 4U;
            vec4 d1_1 = d1_0 + u_weights_0._data[uint(row2_0 + 1U)] * _S14;
            vec4 d2_1 = d2_0 + u_weights_0._data[uint(row2_0 + 2U)] * _S14;
            vec4 d3_1 = d3_0 + u_weights_0._data[uint(row2_0 + 3U)] * _S14;
            d0_0 = d0_0 + u_weights_0._data[uint(row2_0)] * _S14;
            d1_0 = d1_1;
            d2_0 = d2_1;
            d3_0 = d3_1;
        }
        h_0 = h_0 + 1U;
    }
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

