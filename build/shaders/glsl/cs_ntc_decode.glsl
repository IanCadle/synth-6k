#[compute]
#version 450
layout(row_major) uniform;
layout(row_major) buffer;
struct NtcCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
};

layout(binding = 0)
layout(std140) uniform block_NtcCfg_0
{
    uvec4 dims_0;
    uvec4 flags_0;
    vec4 aux_0;
    ivec4 tile_0;
}u_cfg_0;
layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} u_ntc_0;
layout(binding = 3)
uniform texture2DArray texG1_0;

layout(binding = 4)
uniform sampler smp_0;

layout(binding = 2)
uniform texture2DArray texG0_0;

layout(rgba16f)
writeonly
layout(binding = 5)
uniform image2DArray dstState_0;

float ntc_tri_0(float t_0)
{
    return 1.0 - 4.0 * abs(t_0 - floor(t_0) - 0.5);
}

float ntc_pick4_0(vec4 v_0, uint k_0)
{
    if(k_0 == 1U)
    {
        return v_0.y;
    }
    if(k_0 == 2U)
    {
        return v_0.z;
    }
    if(k_0 == 3U)
    {
        return v_0.w;
    }
    return v_0.x;
}

float ntc_hgelu_0(float x_0)
{
    if(x_0 <= -1.5)
    {
        return 0.0;
    }
    if(x_0 >= 1.5)
    {
        return x_0;
    }
    float s_0 = x_0 + 1.5;
    return s_0 * s_0 * 0.1666666716337204;
}

vec4 ntc_set4_0(vec4 v_1, uint k_1, float val_0)
{
    if(k_1 == 0U)
    {
        return vec4(val_0, v_1.y, v_1.z, v_1.w);
    }
    if(k_1 == 1U)
    {
        return vec4(v_1.x, val_0, v_1.z, v_1.w);
    }
    if(k_1 == 2U)
    {
        return vec4(v_1.x, v_1.y, val_0, v_1.w);
    }
    return vec4(v_1.x, v_1.y, v_1.z, val_0);
}

vec4 ntc_l0_group_0(uint k_2, vec4 x0_0, vec4 x1_0, vec4 x2_0, vec4 x3_0, vec4 x4_0, vec4 x5_0, vec4 x6_0, vec4 x7_0, vec4 x8_0, vec4 x9_0, vec4 x10_0, vec4 x11_0, vec4 x12_0, vec4 x13_0)
{
    vec4 _S1 = u_ntc_0._data[uint(912U + k_2)];
    vec4 acc4_0 = vec4(0.0, 0.0, 0.0, 0.0);
    uint c_0 = 0U;
    for(;;)
    {
        if(c_0 < 4U)
        {
        }
        else
        {
            break;
        }
        uint r0_0 = 16U + ((k_2 << 2U) + c_0) * 14U;
        vec4 _S2 = ntc_set4_0(acc4_0, c_0, ntc_hgelu_0(ntc_pick4_0(_S1, c_0) + dot(u_ntc_0._data[uint(r0_0)], x0_0) + dot(u_ntc_0._data[uint(r0_0 + 1U)], x1_0) + dot(u_ntc_0._data[uint(r0_0 + 2U)], x2_0) + dot(u_ntc_0._data[uint(r0_0 + 3U)], x3_0) + dot(u_ntc_0._data[uint(r0_0 + 4U)], x4_0) + dot(u_ntc_0._data[uint(r0_0 + 5U)], x5_0) + dot(u_ntc_0._data[uint(r0_0 + 6U)], x6_0) + dot(u_ntc_0._data[uint(r0_0 + 7U)], x7_0) + dot(u_ntc_0._data[uint(r0_0 + 8U)], x8_0) + dot(u_ntc_0._data[uint(r0_0 + 9U)], x9_0) + dot(u_ntc_0._data[uint(r0_0 + 10U)], x10_0) + dot(u_ntc_0._data[uint(r0_0 + 11U)], x11_0) + dot(u_ntc_0._data[uint(r0_0 + 12U)], x12_0) + dot(u_ntc_0._data[uint(r0_0 + 13U)], x13_0)));
        uint _S3 = c_0 + 1U;
        acc4_0 = _S2;
        c_0 = _S3;
    }
    return acc4_0;
}

void ntc_l12_accum_0(uint j_0, float b1_0, vec4 h1_0_0, vec4 h1_1_0, vec4 h1_2_0, vec4 h1_3_0, vec4 h1_4_0, vec4 h1_5_0, vec4 h1_6_0, vec4 h1_7_0, vec4 h1_8_0, vec4 h1_9_0, vec4 h1_10_0, vec4 h1_11_0, vec4 h1_12_0, vec4 h1_13_0, vec4 h1_14_0, vec4 h1_15_0, inout vec4 o0_0, inout vec4 o1_0, inout vec4 o2_0, inout vec4 o3_0)
{
    uint r1_0 = 928U + j_0 * 16U;
    float a2_0 = ntc_hgelu_0(b1_0 + dot(u_ntc_0._data[uint(r1_0)], h1_0_0) + dot(u_ntc_0._data[uint(r1_0 + 1U)], h1_1_0) + dot(u_ntc_0._data[uint(r1_0 + 2U)], h1_2_0) + dot(u_ntc_0._data[uint(r1_0 + 3U)], h1_3_0) + dot(u_ntc_0._data[uint(r1_0 + 4U)], h1_4_0) + dot(u_ntc_0._data[uint(r1_0 + 5U)], h1_5_0) + dot(u_ntc_0._data[uint(r1_0 + 6U)], h1_6_0) + dot(u_ntc_0._data[uint(r1_0 + 7U)], h1_7_0) + dot(u_ntc_0._data[uint(r1_0 + 8U)], h1_8_0) + dot(u_ntc_0._data[uint(r1_0 + 9U)], h1_9_0) + dot(u_ntc_0._data[uint(r1_0 + 10U)], h1_10_0) + dot(u_ntc_0._data[uint(r1_0 + 11U)], h1_11_0) + dot(u_ntc_0._data[uint(r1_0 + 12U)], h1_12_0) + dot(u_ntc_0._data[uint(r1_0 + 13U)], h1_13_0) + dot(u_ntc_0._data[uint(r1_0 + 14U)], h1_14_0) + dot(u_ntc_0._data[uint(r1_0 + 15U)], h1_15_0));
    if(a2_0 != 0.0)
    {
        uint r2_0 = 1968U + j_0 * 4U;
        o0_0 = o0_0 + u_ntc_0._data[uint(r2_0)] * a2_0;
        o1_0 = o1_0 + u_ntc_0._data[uint(r2_0 + 1U)] * a2_0;
        o2_0 = o2_0 + u_ntc_0._data[uint(r2_0 + 2U)] * a2_0;
        o3_0 = o3_0 + u_ntc_0._data[uint(r2_0 + 3U)] * a2_0;
    }
    return;
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint outH_0 = u_cfg_0.dims_0.y;
    bool _S4;
    if((gl_GlobalInvocationID.x) >= (u_cfg_0.dims_0.x))
    {
        _S4 = true;
    }
    else
    {
        _S4 = (gl_GlobalInvocationID.y) >= outH_0;
    }
    if(_S4)
    {
        return;
    }
    int fullWi_0 = int(max(u_cfg_0.dims_0.z, 1U));
    int fullHi_0 = int(max(u_cfg_0.dims_0.w, 1U));
    int gx_i_0 = int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.x;
    int gy_i_0 = int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.y;
    int gx_i_1;
    int gy_i_1;
    if((u_cfg_0.aux_0.x) > 0.5)
    {
        int _S5 = clamp(gy_i_0, 0, fullHi_0 - 1);
        gx_i_1 = clamp(gx_i_0, 0, fullWi_0 - 1);
        gy_i_1 = _S5;
    }
    else
    {
        gx_i_1 = gx_i_0;
        gy_i_1 = gy_i_0;
    }
    vec2 uv_0 = (vec2(float(gx_i_1), float(gy_i_1)) + 0.5) / vec2(float(fullWi_0), float(fullHi_0));
    float w1f_0 = float(max(u_cfg_0.flags_0.z, 1U));
    float h1f_0 = float(max(u_cfg_0.flags_0.w, 1U));
    float dx1_0 = 0.25 / w1f_0;
    float dy1_0 = 0.25 / h1f_0;
    vec4 g1s0_0 = u_ntc_0._data[uint(8U)];
    vec4 g1s1_0 = u_ntc_0._data[uint(9U)];
    vec4 g1b0_0 = u_ntc_0._data[uint(10U)];
    vec4 g1b1_0 = u_ntc_0._data[uint(11U)];
    float _S6 = uv_0.x;
    float _S7 = _S6 - dx1_0;
    float _S8 = uv_0.y;
    float _S9 = _S8 - dy1_0;
    vec2 uvNW_0 = vec2(_S7, _S9);
    float _S10 = _S6 + dx1_0;
    vec2 uvNE_0 = vec2(_S10, _S9);
    float _S11 = _S8 + dy1_0;
    vec2 uvSW_0 = vec2(_S7, _S11);
    vec2 uvSE_0 = vec2(_S10, _S11);
    vec4 x0_1 = (textureLod(sampler2DArray(texG1_0,smp_0), (vec3(uvNW_0, 0.0)), (0.0))) * g1s0_0 + g1b0_0;
    vec4 x1_1 = (textureLod(sampler2DArray(texG1_0,smp_0), (vec3(uvNW_0, 1.0)), (0.0))) * g1s1_0 + g1b1_0;
    vec4 x2_1 = (textureLod(sampler2DArray(texG1_0,smp_0), (vec3(uvNE_0, 0.0)), (0.0))) * g1s0_0 + g1b0_0;
    vec4 x3_1 = (textureLod(sampler2DArray(texG1_0,smp_0), (vec3(uvNE_0, 1.0)), (0.0))) * g1s1_0 + g1b1_0;
    vec4 x4_1 = (textureLod(sampler2DArray(texG1_0,smp_0), (vec3(uvSW_0, 0.0)), (0.0))) * g1s0_0 + g1b0_0;
    vec4 x5_1 = (textureLod(sampler2DArray(texG1_0,smp_0), (vec3(uvSW_0, 1.0)), (0.0))) * g1s1_0 + g1b1_0;
    vec4 x6_1 = (textureLod(sampler2DArray(texG1_0,smp_0), (vec3(uvSE_0, 0.0)), (0.0))) * g1s0_0 + g1b0_0;
    vec4 x7_1 = (textureLod(sampler2DArray(texG1_0,smp_0), (vec3(uvSE_0, 1.0)), (0.0))) * g1s1_0 + g1b1_0;
    vec4 x8_1 = (textureLod(sampler2DArray(texG0_0,smp_0), (vec3(uv_0, 0.0)), (0.0))) * u_ntc_0._data[uint(0U)] + u_ntc_0._data[uint(4U)];
    vec4 x9_1 = (textureLod(sampler2DArray(texG0_0,smp_0), (vec3(uv_0, 1.0)), (0.0))) * u_ntc_0._data[uint(1U)] + u_ntc_0._data[uint(5U)];
    vec4 x10_1 = (textureLod(sampler2DArray(texG0_0,smp_0), (vec3(uv_0, 2.0)), (0.0))) * u_ntc_0._data[uint(2U)] + u_ntc_0._data[uint(6U)];
    vec4 x11_1 = (textureLod(sampler2DArray(texG0_0,smp_0), (vec3(uv_0, 3.0)), (0.0))) * u_ntc_0._data[uint(3U)] + u_ntc_0._data[uint(7U)];
    float u1_0 = w1f_0 * _S6;
    float v1_0 = h1f_0 * _S8;
    vec4 x12_1 = vec4(ntc_tri_0(u1_0), ntc_tri_0(u1_0 + 0.25), ntc_tri_0(v1_0), ntc_tri_0(v1_0 + 0.25));
    float _S12 = 2.0 * u1_0;
    float _S13 = 2.0 * v1_0;
    vec4 x13_1 = vec4(ntc_tri_0(_S12), ntc_tri_0(_S12 + 0.25), ntc_tri_0(_S13), ntc_tri_0(_S13 + 0.25));
    vec4 _S14 = ntc_l0_group_0(0U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S15 = ntc_l0_group_0(1U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S16 = ntc_l0_group_0(2U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S17 = ntc_l0_group_0(3U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S18 = ntc_l0_group_0(4U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S19 = ntc_l0_group_0(5U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S20 = ntc_l0_group_0(6U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S21 = ntc_l0_group_0(7U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S22 = ntc_l0_group_0(8U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S23 = ntc_l0_group_0(9U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S24 = ntc_l0_group_0(10U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S25 = ntc_l0_group_0(11U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S26 = ntc_l0_group_0(12U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S27 = ntc_l0_group_0(13U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S28 = ntc_l0_group_0(14U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 _S29 = ntc_l0_group_0(15U, x0_1, x1_1, x2_1, x3_1, x4_1, x5_1, x6_1, x7_1, x8_1, x9_1, x10_1, x11_1, x12_1, x13_1);
    vec4 o0_1 = u_ntc_0._data[uint(12U)];
    vec4 o1_1 = u_ntc_0._data[uint(13U)];
    vec4 o2_1 = u_ntc_0._data[uint(14U)];
    vec4 o3_1 = u_ntc_0._data[uint(15U)];
    uint j4_0 = 0U;
    for(;;)
    {
        if(j4_0 < 16U)
        {
        }
        else
        {
            break;
        }
        vec4 b1v_0 = u_ntc_0._data[uint(1952U + j4_0)];
        uint jBase_0 = j4_0 << 2U;
        ntc_l12_accum_0(jBase_0, b1v_0.x, _S14, _S15, _S16, _S17, _S18, _S19, _S20, _S21, _S22, _S23, _S24, _S25, _S26, _S27, _S28, _S29, o0_1, o1_1, o2_1, o3_1);
        ntc_l12_accum_0(jBase_0 + 1U, b1v_0.y, _S14, _S15, _S16, _S17, _S18, _S19, _S20, _S21, _S22, _S23, _S24, _S25, _S26, _S27, _S28, _S29, o0_1, o1_1, o2_1, o3_1);
        ntc_l12_accum_0(jBase_0 + 2U, b1v_0.z, _S14, _S15, _S16, _S17, _S18, _S19, _S20, _S21, _S22, _S23, _S24, _S25, _S26, _S27, _S28, _S29, o0_1, o1_1, o2_1, o3_1);
        ntc_l12_accum_0(jBase_0 + 3U, b1v_0.w, _S14, _S15, _S16, _S17, _S18, _S19, _S20, _S21, _S22, _S23, _S24, _S25, _S26, _S27, _S28, _S29, o0_1, o1_1, o2_1, o3_1);
        j4_0 = j4_0 + 1U;
    }
    uvec2 dstXY_0 = uvec2(uint(int(gl_GlobalInvocationID.x) + u_cfg_0.tile_0.z), uint(int(gl_GlobalInvocationID.y) + u_cfg_0.tile_0.w));
    const vec4 lo_0 = vec4(-4.0, -4.0, -4.0, -4.0);
    const vec4 hi_0 = vec4(4.0, 4.0, 4.0, 4.0);
    imageStore((dstState_0), (ivec3(uvec3(dstXY_0, 0U))), clamp(o0_1, lo_0, hi_0));
    imageStore((dstState_0), (ivec3(uvec3(dstXY_0, 1U))), clamp(o1_1, lo_0, hi_0));
    imageStore((dstState_0), (ivec3(uvec3(dstXY_0, 2U))), clamp(o2_1, lo_0, hi_0));
    imageStore((dstState_0), (ivec3(uvec3(dstXY_0, 3U))), clamp(o3_1, lo_0, hi_0));
    return;
}

