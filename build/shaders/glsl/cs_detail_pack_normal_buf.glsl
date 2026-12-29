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
layout(binding = 1)
uniform texture2D dpSrc1_0;

layout(std430, binding = 2) buffer StructuredBuffer_uint_t_0 {
    uint _data[];
} dpOutBuf_0;
uint dp_f32_to_f16_0(float v_0)
{
    uint bits_0 = floatBitsToUint(v_0);
    uint sign_0 = (bits_0 >> 16U) & 32768U;
    uint exp_0 = (bits_0 >> 23U) & 255U;
    uint mant_0 = bits_0 & 8388607U;
    uint rounded_0;
    if(exp_0 == 255U)
    {
        uint _S1 = sign_0 | 31744U;
        if(mant_0 != 0U)
        {
            rounded_0 = 512U;
        }
        else
        {
            rounded_0 = 0U;
        }
        return _S1 | rounded_0;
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

uint dp_pack2f16_0(vec2 v_1)
{
    return (dp_f32_to_f16_0(v_1.x)) | ((dp_f32_to_f16_0(v_1.y)) << 16U);
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint srcW_0 = u_dp_0.dims_0.x;
    uint strideU32_0 = u_dp_0.dims_0.z;
    uint mode_0 = u_dp_0.dims_0.w;
    if((gl_GlobalInvocationID.y) >= (u_dp_0.dims_0.y))
    {
        return;
    }
    if(mode_0 == 0U)
    {
        if((gl_GlobalInvocationID.x) >= ((srcW_0 + 1U) >> 1U))
        {
            return;
        }
        uint x0_0 = gl_GlobalInvocationID.x * 2U;
        ivec3 _S2 = ivec3(int(x0_0), int(gl_GlobalInvocationID.y), 0);
        const vec4 _S3 = vec4(0.0, 0.0, 0.0, 0.0);
        const vec4 _S4 = vec4(1.0, 1.0, 1.0, 1.0);
        vec4 n0_0 = clamp((texelFetch((dpSrc1_0), ((_S2)).xy, ((_S2)).z)), _S3, _S4);
        ivec3 _S5 = ivec3(int(min(x0_0 + 1U, srcW_0 - 1U)), int(gl_GlobalInvocationID.y), 0);
        vec4 n1_0 = clamp((texelFetch((dpSrc1_0), ((_S5)).xy, ((_S5)).z)), _S3, _S4);
        dpOutBuf_0._data[uint(gl_GlobalInvocationID.y * strideU32_0 + gl_GlobalInvocationID.x)] = ((uint(clamp(round(n0_0.x * 255.0), 0.0, 255.0)) | (uint(clamp(round(n0_0.y * 255.0), 0.0, 255.0)) << 8U)) | (uint(clamp(round(n1_0.x * 255.0), 0.0, 255.0)) << 16U)) | (uint(clamp(round(n1_0.y * 255.0), 0.0, 255.0)) << 24U);
        return;
    }
    if((gl_GlobalInvocationID.x) >= srcW_0)
    {
        return;
    }
    ivec3 _S6 = ivec3(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y), 0);
    vec4 n_0 = clamp((texelFetch((dpSrc1_0), ((_S6)).xy, ((_S6)).z)), vec4(0.0, 0.0, 0.0, 0.0), vec4(1.0, 1.0, 1.0, 1.0));
    if(mode_0 == 1U)
    {
        dpOutBuf_0._data[uint(gl_GlobalInvocationID.y * strideU32_0 + gl_GlobalInvocationID.x)] = uint(clamp(round(n_0.x * 65535.0), 0.0, 65535.0)) | (uint(clamp(round(n_0.y * 65535.0), 0.0, 65535.0)) << 16U);
    }
    else
    {
        uint base_0 = gl_GlobalInvocationID.y * strideU32_0 + gl_GlobalInvocationID.x * 2U;
        dpOutBuf_0._data[uint(base_0)] = dp_pack2f16_0(n_0.xy);
        dpOutBuf_0._data[uint(base_0 + 1U)] = dp_pack2f16_0(vec2(0.0, 1.0));
    }
    return;
}

