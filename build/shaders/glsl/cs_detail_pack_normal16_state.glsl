#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct DetailPackCfg_0
{
    uvec4 dims_0;
    vec4 params_0;
};

layout(binding = 0)
layout(std140) uniform block_DetailPackCfg_0
{
    uvec4 dims_0;
    vec4 params_0;
}u_dp_0;
layout(binding = 2)
uniform texture2DArray dpState_0;

layout(std430, binding = 1) readonly buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} dpWeights_0;
layout(std430, binding = 3) buffer StructuredBuffer_uint_t_0 {
    uint _data[];
} dpOutStateBuf_0;
vec2 clamp_normal_disk_0(vec2 nxy_in_0, float lim_0)
{
    float l_0 = length(nxy_in_0);
    vec2 _S1;
    if(l_0 > lim_0)
    {
        _S1 = nxy_in_0 * (lim_0 / max(l_0, 1.00000001168609742e-07));
    }
    else
    {
        _S1 = nxy_in_0;
    }
    return _S1;
}

uint dp16_f32_to_f16_0(float v_0)
{
    uint bits_0 = floatBitsToUint(v_0);
    uint sign_0 = (bits_0 >> 16U) & 32768U;
    uint exp_0 = (bits_0 >> 23U) & 255U;
    uint mant_0 = bits_0 & 8388607U;
    uint rounded_0;
    if(exp_0 == 255U)
    {
        uint _S2 = sign_0 | 31744U;
        if(mant_0 != 0U)
        {
            rounded_0 = 512U;
        }
        else
        {
            rounded_0 = 0U;
        }
        return _S2 | rounded_0;
    }
    int e_0 = int(exp_0) - 112;
    if(e_0 >= 31)
    {
        return sign_0 | 31744U;
    }
    if(e_0 <= 0)
    {
        if(e_0 < -10)
        {
            return sign_0;
        }
        uint m_0 = (mant_0 | 8388608U) >> uint(1 - e_0);
        return sign_0 | ((m_0 + 4095U + ((m_0 >> 13U) & 1U)) >> 13U);
    }
    uint rounded_1 = mant_0 + 4095U + ((mant_0 >> 13U) & 1U);
    int e_1;
    if((rounded_1 & 8388608U) != 0U)
    {
        int e_2 = e_0 + 1;
        if(e_2 >= 31)
        {
            return sign_0 | 31744U;
        }
        rounded_0 = 0U;
        e_1 = e_2;
    }
    else
    {
        rounded_0 = rounded_1;
        e_1 = e_0;
    }
    return (sign_0 | (uint(e_1) << 10U)) | (rounded_0 >> 13U);
}

uint dp16_pack2f16_0(vec2 v_1)
{
    return (dp16_f32_to_f16_0(v_1.x)) | ((dp16_f32_to_f16_0(v_1.y)) << 16U);
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint srcH_0 = u_dp_0.dims_0.y;
    uint strideU32_0 = u_dp_0.dims_0.z;
    uint mode_0 = u_dp_0.dims_0.w;
    bool _S3;
    if((gl_GlobalInvocationID.x) >= (u_dp_0.dims_0.x))
    {
        _S3 = true;
    }
    else
    {
        _S3 = (gl_GlobalInvocationID.y) >= srcH_0;
    }
    if(_S3)
    {
        return;
    }
    ivec4 _S4 = ivec4(int(gl_GlobalInvocationID.x) + int(round(u_dp_0.params_0.y)), int(gl_GlobalInvocationID.y) + int(round(u_dp_0.params_0.z)), 1, 0);
    vec2 nxy_0 = clamp_normal_disk_0((dpWeights_0._data[uint(1U)] + dpWeights_0._data[uint(3U)] * (texelFetch((dpState_0), ((_S4)).xyz, ((_S4)).w))).xy, 0.95999997854232788);
    float nr_0;
    if((u_dp_0.params_0.x) > 0.0)
    {
        nr_0 = clamp(u_dp_0.params_0.x, 0.05000000074505806, 1.0);
    }
    else
    {
        nr_0 = 1.0;
    }
    vec2 nEnc_0;
    if(nr_0 < 0.99989998340606689)
    {
        nEnc_0 = clamp(nxy_0 / nr_0, vec2(-1.0, -1.0), vec2(1.0, 1.0));
    }
    else
    {
        nEnc_0 = nxy_0;
    }
    vec2 n01_0 = clamp(vec2(0.5, 0.5) + 0.5 * nEnc_0, vec2(0.0, 0.0), vec2(1.0, 1.0));
    if(mode_0 == 1U)
    {
        dpOutStateBuf_0._data[uint(gl_GlobalInvocationID.y * strideU32_0 + gl_GlobalInvocationID.x)] = uint(clamp(round(n01_0.x * 65535.0), 0.0, 65535.0)) | (uint(clamp(round(n01_0.y * 65535.0), 0.0, 65535.0)) << 16U);
    }
    else
    {
        uint base_0 = gl_GlobalInvocationID.y * strideU32_0 + gl_GlobalInvocationID.x * 2U;
        dpOutStateBuf_0._data[uint(base_0)] = dp16_pack2f16_0(n01_0);
        dpOutStateBuf_0._data[uint(base_0 + 1U)] = dp16_pack2f16_0(vec2(0.0, 1.0));
    }
    return;
}

