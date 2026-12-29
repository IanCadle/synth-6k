#[compute]
#version 450
#extension GL_EXT_samplerless_texture_functions : require
layout(row_major) uniform;
layout(row_major) buffer;
struct BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
};

layout(binding = 0)
layout(std140) uniform block_BcnExtCfg_0
{
    uvec4 dims_0;
    vec4 meta_0;
}u_bcn_0;
layout(std430, binding = 10) buffer StructuredBuffer_vectorx3Cfloatx2C4x3E_t_0 {
    vec4 _data[];
} alphaScale_0;
layout(binding = 7)
uniform texture2D srcExt_0;

layout(rgba8)
writeonly
layout(binding = 8)
uniform image2D dstExt_0;

float pick_ch4_0(vec4 v_0, uint ch_0)
{
    if(ch_0 == 1U)
    {
        return v_0.y;
    }
    if(ch_0 == 2U)
    {
        return v_0.z;
    }
    if(ch_0 == 3U)
    {
        return v_0.w;
    }
    return v_0.x;
}

uint bayer8_0(uint x_0, uint y_0)
{
    uint y0_0 = y_0 & 1U;
    uint y1_0 = (y_0 >> 1U) & 1U;
    uint y2_0 = (y_0 >> 2U) & 1U;
    uint y3_0 = (y_0 >> 3U) & 1U;
    return (((0U | (((((x_0 & 1U) ^ y0_0) << 1U) | y0_0) << 6U)) | ((((((x_0 >> 1U) & 1U) ^ y1_0) << 1U) | y1_0) << 4U)) | ((((((x_0 >> 2U) & 1U) ^ y2_0) << 1U) | y2_0) << 2U)) | (((((x_0 >> 3U) & 1U) ^ y3_0) << 1U) | y3_0);
}

uint feistel16_0(uint x_1)
{
    uint R_0 = x_1 & 255U;
    uint t_0 = ((x_1 >> 8U) & 255U) ^ (((R_0 * 173U + 165U) ^ (R_0 >> 3U)) & 255U);
    uint t_1 = R_0 ^ (((t_0 * 197U + 90U) ^ (t_0 >> 4U)) & 255U);
    uint t_2 = t_0 ^ (((t_1 * 227U + 60U) ^ (t_1 >> 3U)) & 255U);
    return (t_2 << 8U) | (t_1 ^ (((t_2 * 251U + 195U) ^ (t_2 >> 4U)) & 255U));
}

vec4 set_ch4_0(vec4 v_1, uint ch_1, float val_0)
{
    if(ch_1 == 0U)
    {
        return vec4(val_0, v_1.y, v_1.z, v_1.w);
    }
    if(ch_1 == 1U)
    {
        return vec4(v_1.x, val_0, v_1.z, v_1.w);
    }
    if(ch_1 == 2U)
    {
        return vec4(v_1.x, v_1.y, val_0, v_1.w);
    }
    return vec4(v_1.x, v_1.y, v_1.z, val_0);
}

layout(local_size_x = 8, local_size_y = 8, local_size_z = 1) in;
void main()
{
    uint w_0 = u_bcn_0.dims_0.x;
    uint h_0 = u_bcn_0.dims_0.y;
    bool _S1;
    if((gl_GlobalInvocationID.x) >= w_0)
    {
        _S1 = true;
    }
    else
    {
        _S1 = (gl_GlobalInvocationID.y) >= h_0;
    }
    if(_S1)
    {
        return;
    }
    uint alphaSlot_0 = (u_bcn_0.dims_0.z) & 3U;
    ivec3 _S2 = ivec3(int(gl_GlobalInvocationID.x), int(gl_GlobalInvocationID.y), 0);
    vec4 v_2 = (texelFetch((srcExt_0), ((_S2)).xy, ((_S2)).z));
    float a_0 = clamp(pick_ch4_0(v_2, alphaSlot_0), 0.0, 1.0);
    float aScaled_0 = clamp(a_0 * alphaScale_0._data[uint(0)].x, 0.0, 1.0);
    float aScaled_1;
    if((alphaScale_0._data[uint(0)].w) > 0.5)
    {
        float cutoff_0;
        if((u_bcn_0.meta_0.x) > 0.0)
        {
            cutoff_0 = u_bcn_0.meta_0.x;
        }
        else
        {
            cutoff_0 = 0.5;
        }
        float _S3 = min(cutoff_0 + 0.033333335071802139, 1.0);
        float _S4 = max(cutoff_0 - 0.033333335071802139, 0.0);
        uint bCut_0 = uint(round(alphaScale_0._data[uint(1)].x));
        uint sCut_0 = uint(round(alphaScale_0._data[uint(1)].y));
        uint rem_0 = uint(round(alphaScale_0._data[uint(1)].z));
        uint _S5 = min(uint(floor(a_0 * 255.0 + 0.5)), 255U);
        if(_S5 > bCut_0)
        {
            aScaled_1 = max(aScaled_0, _S3);
        }
        else
        {
            if(_S5 < bCut_0)
            {
                aScaled_1 = min(aScaled_0, _S4);
            }
            else
            {
                uint s_0 = bayer8_0((gl_GlobalInvocationID.x) & 15U, (gl_GlobalInvocationID.y) & 15U);
                if(s_0 < sCut_0)
                {
                    aScaled_1 = _S3;
                }
                else
                {
                    if(s_0 > sCut_0)
                    {
                        _S1 = true;
                    }
                    else
                    {
                        _S1 = rem_0 == 0U;
                    }
                    if(_S1)
                    {
                        aScaled_1 = _S4;
                    }
                    else
                    {
                        uint _S6 = (gl_GlobalInvocationID.x) & 15U;
                        uint _S7 = feistel16_0((((gl_GlobalInvocationID.y) >> 4U) << 8U) | ((gl_GlobalInvocationID.x) >> 4U));
                        uint py_0 = (gl_GlobalInvocationID.y) & 15U;
                        uint rank_0 = 0U;
                        for(;;)
                        {
                            if(py_0 < h_0)
                            {
                            }
                            else
                            {
                                break;
                            }
                            uint _S8 = py_0 >> 4U;
                            uint px_0 = _S6;
                            uint rank_1 = rank_0;
                            for(;;)
                            {
                                if(px_0 < w_0)
                                {
                                }
                                else
                                {
                                    break;
                                }
                                if((feistel16_0((_S8 << 8U) | (px_0 >> 4U))) < _S7)
                                {
                                    ivec3 _S9 = ivec3(int(px_0), int(py_0), 0);
                                    uint rank_2;
                                    if((min(uint(floor(clamp(pick_ch4_0((texelFetch((srcExt_0), ((_S9)).xy, ((_S9)).z)), alphaSlot_0), 0.0, 1.0) * 255.0 + 0.5)), 255U)) == bCut_0)
                                    {
                                        rank_2 = rank_1 + 1U;
                                    }
                                    else
                                    {
                                        rank_2 = rank_1;
                                    }
                                    rank_1 = rank_2;
                                }
                                px_0 = px_0 + 16U;
                            }
                            py_0 = py_0 + 16U;
                            rank_0 = rank_1;
                        }
                        if(rank_0 < rem_0)
                        {
                            cutoff_0 = _S3;
                        }
                        else
                        {
                            cutoff_0 = _S4;
                        }
                        aScaled_1 = cutoff_0;
                    }
                }
            }
        }
    }
    else
    {
        aScaled_1 = aScaled_0;
    }
    imageStore((dstExt_0), (ivec2(gl_GlobalInvocationID.xy)), set_ch4_0(v_2, alphaSlot_0, aScaled_1));
    return;
}

